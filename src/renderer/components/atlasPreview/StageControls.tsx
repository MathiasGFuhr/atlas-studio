import { useState, type ReactNode } from 'react'
import type { PreviewReference, StageCamera, StageEntity, StageLayout, Vec3 } from '../../../shared/atlasPreview/contracts'
import { STAGE_NAME_MAX_LENGTH } from '../../../shared/atlasPreview/contracts'
import { cameraDistance, cameraSubject, fovForLens, frameShot, LENSES, lensMm, sameFraming, setDistance, type CameraShot, type CameraSide } from '../../../shared/atlasPreview/cameraRig'
import { Field, NumberInput, ReferencePicker } from './controls'

const SHOTS: [CameraShot, string][] = [['stage', 'Palco inteiro'], ['full', 'Corpo inteiro'], ['medium', 'Médio'], ['close', 'Close']]
const SIDES: [CameraSide, string][] = [['left', 'Esquerda'], ['front', 'Frente'], ['right', 'Direita'], ['back', 'Atrás']]

function Choices<T extends string | number>({ label, items, active, onPick }: { label: string; items: readonly (readonly [T, string])[]; active: (value: T) => boolean; onPick: (value: T) => void }) {
  return <div className="ap-choice"><span id={'ap-choice-' + label.replace(/\W/g, '')}>{label}</span><div className="ap-voice-pick" role="group" aria-label={label}>{items.map(([value, text]) => <button key={value} type="button" aria-pressed={active(value)} onClick={() => onPick(value)}>{text}</button>)}</div></div>
}
function Dial({ label, value, unit, min, max, step, digits = 1, onChange }: { label: string; value: number; unit: string; min: number; max: number; step: number; digits?: number; onChange: (v: number) => void }) {
  return <label className="ap-dial"><span>{label}</span><output>{value.toFixed(digits).replace('.', ',')} {unit}</output><input type="range" min={min} max={Math.max(max, value)} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} /></label>
}
function Coordinates({ label, value, onChange }: { label: string; value: Vec3; onChange: (v: Vec3) => void }) {
  return <div><div className="ap-caption">{label}</div><div className="ap-coordinates">{([['x', 'Lado'], ['y', 'Fundo'], ['z', 'Altura']] as const).map(([axis, name]) => <Field key={axis} label={name}><NumberInput step=".1" value={value[axis]} onCommit={(n) => onChange({ ...value, [axis]: n })} /></Field>)}</div></div>
}
const Exact = ({ children }: { children: ReactNode }) => <details className="ap-fold"><summary>Ajuste exato</summary><div className="ap-fieldset">{children}</div></details>

export function CameraControls({ layout, camera, references, onChange }: { layout: StageLayout; camera: StageCamera; references: PreviewReference[]; onChange: (camera: StageCamera, step?: string) => void }) {
  const people = layout.entities.filter((e) => e.kind !== 'prop')
  const [who, setWho] = useState(() => cameraSubject(layout, camera)?.id ?? '')
  const subject = layout.entities.find((e) => e.id === who) ?? cameraSubject(layout, camera)
  const [shot, setShot] = useState<CameraShot>(() => SHOTS.find(([s]) => sameFraming(frameShot(layout, camera, subject, s), camera))?.[0] ?? 'medium')
  const framed = (s: CameraShot, side?: CameraSide) => frameShot(layout, camera, subject, s, side)
  const move = (position: Partial<Vec3>, step: string) => onChange({ ...camera, position: { ...camera.position, ...position } }, step)
  return <>
    <Field label="Mostrar"><select value={subject?.id ?? ''} disabled={!people.length} onChange={(e) => {
      const next = layout.entities.find((x) => x.id === e.target.value), plan = shot === 'stage' ? 'medium' : shot
      setWho(e.target.value); setShot(plan); onChange(frameShot(layout, camera, next, plan, 'front'))
    }}>{people.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</select></Field>
    <Choices label="Plano" items={SHOTS} active={(s) => sameFraming(framed(s), camera)} onPick={(s) => { setShot(s); onChange(framed(s)) }} />
    <Choices label="De onde filma" items={SIDES} active={(side) => sameFraming(framed(shot, side), camera)} onPick={(side) => onChange(framed(shot, side))} />
    <Choices label="Lente" items={LENSES.map((mm) => [mm, `${mm} mm`] as const)} active={(mm) => lensMm(camera.fov) === mm} onPick={(mm) => onChange({ ...camera, fov: fovForLens(mm) })} />
    <Dial label="Distância" unit="m" min={0.5} max={16} step={0.1} value={cameraDistance(camera)} onChange={(v) => onChange(setDistance(camera, v), 'distance')} />
    <Dial label="Altura da câmera" unit="m" min={0.1} max={6} step={0.05} value={camera.position.z} onChange={(z) => move({ z }, 'height')} />
    <Exact>
      <Coordinates label="Posição (m)" value={camera.position} onChange={(position) => onChange({ ...camera, position }, 'position')} />
      <Coordinates label="Para onde olha (m)" value={camera.target} onChange={(target) => onChange({ ...camera, target }, 'target')} />
      <Field label="Campo de visão vertical (°)"><NumberInput min="15" max="110" value={camera.fov} onCommit={(fov) => onChange({ ...camera, fov }, 'fov')} /></Field>
      <Field label="Foto de referência desta câmera"><select value={camera.photoRefId ?? ''} onChange={(e) => onChange({ ...camera, photoRefId: e.target.value || null })}><option value="">Nenhuma</option>{references.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></Field>
    </Exact>
  </>
}

export function EntityControls({ entity, references, onChange }: { entity: StageEntity; references: PreviewReference[]; onChange: (patch: Partial<StageEntity>, step?: string) => void }) {
  const turn = ((entity.rotation % 360) + 360) % 360
  return <>
    <Choices label="Virado para" items={[[180, 'Plateia'], [90, 'Direita'], [0, 'Fundo'], [270, 'Esquerda']] as const} active={(r) => turn === r} onPick={(rotation) => onChange({ rotation })} />
    <Dial label="Giro" unit="°" digits={0} min={0} max={359} step={1} value={turn} onChange={(rotation) => onChange({ rotation }, 'turn')} />
    <Dial label="Tamanho" unit="m" digits={2} min={0.3} max={2.2} step={0.01} value={entity.height} onChange={(height) => onChange({ height }, 'size')} />
    <Exact><Coordinates label="Posição (m)" value={entity.position} onChange={(position) => onChange({ position }, 'position')} /></Exact>
    <ReferencePicker references={references} selected={entity.referenceIds} onChange={(referenceIds) => onChange({ referenceIds })} />
  </>
}
export const NameField = ({ value, onChange }: { value: string; onChange: (name: string) => void }) => <Field label="Nome"><input maxLength={STAGE_NAME_MAX_LENGTH} value={value} onChange={(e) => onChange(e.target.value)} /></Field>
