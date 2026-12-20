import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import ForceGraph3D, { type ForceGraphMethods, type NodeObject, type LinkObject } from 'react-force-graph-3d'
import type { NeuralGraphSnapshot } from '../../../shared/neural/contracts'
import { cameraForBrainNode, createBrainGraph, escapeGraphLabel, graphEndpointId, NEURAL_GRAPH_COLORS, type BrainNode, type BrainLink } from './neuralGraph3DModel'

type Methods = ForceGraphMethods<NodeObject<BrainNode>, LinkObject<BrainNode, BrainLink>>
const button = 'rounded-lg border border-border px-3 py-2 text-body-sm text-text hover:bg-hover disabled:opacity-50'

export default function NeuralBrain3D({ graph, selected, onSelect, onUnavailable }: {
  graph: NeuralGraphSnapshot; selected: string; onSelect: (id: string) => void; onUnavailable: () => void
}) {
  const data = useMemo(() => createBrainGraph(graph), [graph])
  const viewport = useRef<HTMLDivElement>(null)
  const force = useRef<Methods | undefined>(undefined)
  const [size, setSize] = useState({ width: 0, height: 0 })
  const [reducedMotion, setReducedMotion] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches)
  const hasFitted = useRef(false)

  useEffect(() => {
    const el = viewport.current
    if (!el) return
    const measure = () => {
      const { width, height } = el.getBoundingClientRect()
      const next = { width: Math.floor(width), height: Math.floor(height) }
      setSize(prev => prev.width === next.width && prev.height === next.height ? prev : next)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    const lost = (event: Event) => { event.preventDefault(); onUnavailable() }
    el.addEventListener('webglcontextlost', lost, true)
    return () => {
      observer.disconnect()
      el.removeEventListener('webglcontextlost', lost, true)
    }
  }, [onUnavailable])

  useEffect(() => {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)')
    const change = () => setReducedMotion(media.matches)
    media.addEventListener('change', change)
    return () => media.removeEventListener('change', change)
  }, [])

  const ready = size.width > 0 && size.height > 0
  useEffect(() => {
    const el = viewport.current
    if (!ready || !el) return
    let visible = true
    const update = () => {
      if (visible && !document.hidden) force.current?.resumeAnimation()
      else force.current?.pauseAnimation()
    }
    const observer = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; update() })
    observer.observe(el)
    document.addEventListener('visibilitychange', update)
    update()
    return () => {
      observer.disconnect()
      document.removeEventListener('visibilitychange', update)
    }
  }, [ready])

  const fit = useCallback(() => {
    if (!force.current) return
    force.current.zoomToFit(reducedMotion ? 0 : 350, 35)
  }, [reducedMotion])
  const initialFit = useCallback(() => {
    if (hasFitted.current || !force.current) return
    hasFitted.current = true
    fit()
  }, [fit])
  const focusSelected = () => {
    const node = data.nodes.find(n => n.id === selected)
    if (!node) return
    const { position, lookAt } = cameraForBrainNode(node)
    force.current?.cameraPosition(position, lookAt, reducedMotion ? 0 : 450)
  }
  const highlighted = (link: LinkObject<BrainNode, BrainLink>) =>
    graphEndpointId(link.source) === selected || graphEndpointId(link.target) === selected

  return <>
    <div ref={viewport} role="img" aria-label="Grafo tridimensional de conexões. Use também a lista de nós abaixo."
      className="relative aspect-[1000/620] min-h-[320px] w-full overflow-hidden">
      {ready && <ForceGraph3D<BrainNode, BrainLink>
        ref={force} graphData={data} width={size.width} height={size.height}
        backgroundColor="#101a29" showNavInfo={false} nodeRelSize={4.5}
        nodeVal={node => node.kind === 'root' ? 18 : node.kind === 'confirmed' || node.kind === 'candidate' ? 2 : 7}
        nodeColor={node => node.id === selected ? '#ffffff' : NEURAL_GRAPH_COLORS[node.kind]}
        nodeLabel={node => escapeGraphLabel(node.label)} nodeOpacity={1} nodeResolution={12}
        linkColor={link => highlighted(link) ? '#7ee2d5' : link.kind === 'ownership' ? '#536c9b' : '#2a5661'}
        linkWidth={link => highlighted(link) ? 1.5 : 0.5} linkOpacity={0.8} linkResolution={5}
        onNodeClick={node => onSelect(node.id)} enableNodeDrag={false}
        warmupTicks={0} cooldownTicks={reducedMotion ? 0 : 120}
        cooldownTime={reducedMotion ? 0 : 2500} onEngineStop={initialFit}
      />}
    </div>
    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border bg-card px-3 py-2">
      <p className="text-body-sm text-muted">Arraste para girar, use a roda para aproximar.</p>
      <div className="flex flex-wrap gap-2">
        <button className={button} type="button" disabled={!ready} onClick={fit}>Centralizar</button>
        <button className={button} type="button" disabled={!ready} onClick={focusSelected}>Focar seleção</button>
      </div>
    </div>
  </>
}
