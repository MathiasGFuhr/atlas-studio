import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { Lock, Plus } from 'lucide-react'
import type { StageCamera, StageLayout } from '../../../../shared/atlasPreview/contracts'
import { cameraDistance, fovForLens, horizontalFov, lensMm, orbitCamera, panCamera } from '../../../../shared/atlasPreview/cameraRig'
import { guideColor, projectEntities } from '../../../../shared/atlasPreview/stageGeometry'
import type { StageScene } from './stageScene'

const meters = (v: number) => v.toFixed(1).replace('.', ',')

/** Carrega o 3D só quando o palco abre. Sem placa de vídeo, o visor cai no desenho simples. */
function useStageScene() {
  const [scene, setScene] = useState<StageScene | null>(null), [failed, setFailed] = useState(false)
  useEffect(() => {
    let alive = true, made: StageScene | null = null
    import('./stageScene').then(({ createStageScene }) => {
      if (!alive) return
      made = createStageScene(() => { if (alive) { setFailed(true); setScene(null) } })
      setScene(made)
    }).catch(() => { if (alive) setFailed(true) })
    return () => { alive = false; made?.dispose() }
  }, [])
  return { scene, failed }
}

function SimpleView({ layout, camera }: { layout: StageLayout; camera: StageCamera }) {
  return <svg className="ap-cam-picture" viewBox="0 0 320 180" aria-hidden="true"><rect width="320" height="180" fill="#0d0b0b" /><path d="M0 100H320V180H0Z" fill="#2c1d15" />
    {projectEntities(layout, camera).map(({ entity, base, top, size }) => <g key={entity.id} fill={guideColor(layout, entity)}>
      <circle cx={top.x * 320} cy={top.y * 180 + size * 18} r={size * 16} /><rect x={base.x * 320 - size * 24} y={top.y * 180 + size * 36} width={size * 48} height={size * 142} rx={size * 16} />
    </g>)}</svg>
}

export function CameraMonitors({ layout, view, frozen, busy, grid, onGrid, onView, onAdd, onCamera }: {
  layout: StageLayout; view: string; frozen: (id: string) => boolean; busy: boolean; grid: boolean
  onGrid: (on: boolean) => void; onView: (id: string) => void; onAdd: () => void
  /** `step` junta o gesto inteiro num só "desfazer". */
  onCamera: (camera: StageCamera, step: string) => void
}) {
  const { scene, failed } = useStageScene()
  const camera = layout.cameras.find((c) => c.id === view) ?? layout.cameras[0]
  const locked = busy || frozen(camera.id)
  const screen = useRef<HTMLCanvasElement>(null), frame = useRef<HTMLDivElement>(null), thumbs = useRef(new Map<string, HTMLCanvasElement>())
  const [width, setWidth] = useState(0)
  const drag = useRef<{ id: number; x: number; y: number; from: StageCamera; orbit: boolean; step: string } | null>(null)

  useEffect(() => {
    const element = frame.current
    if (!element) return
    const observer = new ResizeObserver(([entry]) => setWidth(Math.round(entry.contentRect.width)))
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  useEffect(() => { scene?.setLayout(layout) }, [scene, layout.entities, layout.width, layout.depth]) // eslint-disable-line react-hooks/exhaustive-deps -- as câmeras não aparecem na cena
  useEffect(() => {
    if (!scene || !width) return
    const id = requestAnimationFrame(() => {
      const canvas = screen.current
      if (!canvas) return
      const w = Math.min(1920, Math.round(width * Math.min(2, window.devicePixelRatio || 1))), h = Math.round((w * 9) / 16)
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h }
      scene.render(camera, canvas)
    })
    return () => cancelAnimationFrame(id)
  }, [scene, width, camera, layout.entities, layout.width, layout.depth])
  // Uma miniatura por quadro, depois que a pessoa para de mexer: o visor continua fluido.
  useEffect(() => {
    if (!scene) return
    let id = 0
    const queue = [...layout.cameras]
    const next = () => { const c = queue.shift(), canvas = c && thumbs.current.get(c.id); if (c && canvas) scene.render(c, canvas); if (queue.length) id = requestAnimationFrame(next) }
    const wait = setTimeout(() => { id = requestAnimationFrame(next) }, 140)
    return () => { clearTimeout(wait); cancelAnimationFrame(id) }
  }, [scene, layout])

  const zoom = (factor: number, step: string) => { if (!locked) onCamera({ ...camera, fov: fovForLens(Math.min(76, Math.max(10, (lensMm(camera.fov) || 24) * factor))) }, step) }
  const zoomRef = useRef(zoom); zoomRef.current = zoom
  useEffect(() => {
    const element = frame.current
    if (!element) return
    // Sem clicar no visor antes, a roda só rola a janela: ninguém muda a lente sem querer.
    const wheel = (e: WheelEvent) => { if (document.activeElement !== element || element.dataset.locked === 'true') return; e.preventDefault(); zoomRef.current(e.deltaY < 0 ? 1.08 : 1 / 1.08, 'wheel') }
    element.addEventListener('wheel', wheel, { passive: false })
    return () => element.removeEventListener('wheel', wheel)
  }, [])
  function begin(e: PointerEvent<HTMLDivElement>) {
    if (locked || (e.button !== 0 && e.button !== 2)) return
    drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, from: camera, orbit: e.button === 2 || e.shiftKey, step: 'drag' + e.timeStamp }
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  function move(e: PointerEvent<HTMLDivElement>) {
    const d = drag.current
    if (!d || d.id !== e.pointerId || !width) return
    const dx = (e.clientX - d.x) / width, dy = (e.clientY - d.y) / (width * 9 / 16)
    // A imagem acompanha o cursor, como arrastar uma foto.
    onCamera(d.orbit ? orbitCamera(d.from, -dx * 180, dy * 3) : panCamera(d.from, -dx * horizontalFov(d.from.fov), dy * d.from.fov), d.step)
  }
  function keys(e: KeyboardEvent<HTMLDivElement>) {
    const way = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] } as Record<string, [number, number]>)[e.key]
    if (locked || (!way && e.key !== '+' && e.key !== '=' && e.key !== '-')) return
    e.preventDefault()
    if (way) onCamera(e.shiftKey ? orbitCamera(camera, way[0] * 5, way[1] * 0.1) : panCamera(camera, way[0] * 2, way[1] * 2), 'keys')
    else zoom(e.key === '-' ? 1 / 1.08 : 1.08, 'keys')
  }

  return <div className="ap-cams">
    <div ref={frame} className="ap-cam-screen" data-locked={locked} tabIndex={0} role="group" aria-label={`Visor da câmera ${camera.name}. Setas viram a câmera, Shift com as setas gira em volta e mais ou menos muda a lente.`}
      onPointerDown={begin} onPointerMove={move} onPointerUp={() => { drag.current = null }} onPointerCancel={() => { drag.current = null }} onContextMenu={(e) => e.preventDefault()} onKeyDown={keys}>
      {failed ? <SimpleView layout={layout} camera={camera} /> : <canvas ref={screen} className="ap-cam-picture" />}
      {!scene && !failed && <p className="ap-cam-loading" role="status">Montando o palco…</p>}
      {grid && <svg className="ap-cam-grid" viewBox="0 0 96 54" preserveAspectRatio="none" aria-hidden="true"><path d="M32 0V54M64 0V54M0 18H96M0 36H96" /></svg>}
      <div className="ap-cam-hud"><strong>{camera.name}{frozen(camera.id) && <Lock size={13} aria-label="Travada" />}</strong><span>{lensMm(camera.fov)} mm</span><span>{meters(cameraDistance(camera))} m de distância</span><span>{meters(camera.position.z)} m de altura</span></div>
    </div>
    <div className="ap-cam-help"><p>{locked ? (busy ? 'O palco fica só para consulta enquanto o Atlas trabalha.' : 'Câmera travada. Destrave para mexer.') : 'Arraste para virar. Shift e arraste para girar em volta. Clique e role para mudar a lente.'}</p>
      <label className="ap-check"><input type="checkbox" checked={grid} onChange={(e) => onGrid(e.target.checked)} /> Linhas de composição</label></div>
    <div className="ap-cam-strip" role="group" aria-label="Câmeras">
      {layout.cameras.map((c, i) => <button key={c.id} type="button" className="ap-cam-tile" aria-pressed={c.id === camera.id} title={c.name} onClick={() => onView(c.id)}>
        <span className="ap-cam-thumb">{failed ? <SimpleView layout={layout} camera={c} /> : <canvas width={320} height={180} ref={(el) => { if (el) thumbs.current.set(c.id, el); else thumbs.current.delete(c.id) }} />}</span>
        <span className="ap-cam-name"><b>{i + 1}</b><span>{c.name.replace(/^CAM\s*\d+\s*·\s*/i, '')}</span>{frozen(c.id) && <Lock size={12} aria-label="Travada" />}</span>
      </button>)}
      <button type="button" className="ap-cam-add" disabled={busy || layout.cameras.length >= 32} onClick={onAdd}><Plus size={18} /> Nova câmera</button>
    </div>
  </div>
}
