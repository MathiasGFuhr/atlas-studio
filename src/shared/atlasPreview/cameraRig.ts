import type { StageCamera, StageEntity, StageLayout, Vec3 } from './contracts'
import { projectPoint } from './stageGeometry'

/** Altura do quadro 16:9 num sensor full frame, em mm. */
const SENSOR = 20.25
const RAD = Math.PI / 180
export const LENSES = [18, 24, 35, 50, 75] as const
export type CameraShot = 'stage' | 'full' | 'medium' | 'close'
export type CameraSide = 'front' | 'left' | 'right' | 'back'

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v))
const round = (v: number) => Math.round(v * 100) / 100
const place = (p: Vec3): Vec3 => ({ x: round(clamp(p.x, -100, 100)), y: round(clamp(p.y, -100, 100)), z: round(clamp(p.z, 0, 30)) })

export const lensMm = (fov: number) => Math.round(SENSOR / 2 / Math.tan((fov * RAD) / 2))
export const fovForLens = (mm: number) => clamp(Math.round((2 * Math.atan(SENSOR / 2 / mm)) / RAD * 10) / 10, 15, 110)
/** Abertura horizontal em graus, para desenhar o que a câmera enxerga na planta. */
export const horizontalFov = (fov: number) => (2 * Math.atan(Math.tan((fov * RAD) / 2) * (16 / 9))) / RAD

const offset = (c: Pick<StageCamera, 'position' | 'target'>) => ({ x: c.position.x - c.target.x, y: c.position.y - c.target.y, z: c.position.z - c.target.z })
/** Distância no chão entre a câmera e o ponto para onde ela olha. */
export const cameraDistance = (c: Pick<StageCamera, 'position' | 'target'>) => { const o = offset(c); return Math.hypot(o.x, o.y) }

/** Aproxima ou afasta sem mudar o lado nem a altura. */
export function setDistance(camera: StageCamera, distance: number): StageCamera {
  const o = offset(camera), now = Math.hypot(o.x, o.y)
  const [x, y] = now < 0.01 ? [0, -1] : [o.x / now, o.y / now]
  return { ...camera, position: place({ x: camera.target.x + x * distance, y: camera.target.y + y * distance, z: camera.position.z }) }
}
/** Gira a câmera em volta do ponto para onde ela olha. */
export function orbitCamera(camera: StageCamera, degrees: number, rise: number): StageCamera {
  const o = offset(camera), a = degrees * RAD
  return { ...camera, position: place({
    x: camera.target.x + o.x * Math.cos(a) - o.y * Math.sin(a), y: camera.target.y + o.x * Math.sin(a) + o.y * Math.cos(a), z: camera.position.z + rise,
  }) }
}
/** Vira a câmera sem tirá-la do lugar. */
export function panCamera(camera: StageCamera, yaw: number, pitch: number): StageCamera {
  const d = { x: -offset(camera).x, y: -offset(camera).y, z: -offset(camera).z }
  const length = Math.max(0.5, Math.hypot(d.x, d.y, d.z))
  const heading = Math.atan2(d.y, d.x) - yaw * RAD
  const tilt = clamp(Math.atan2(d.z, Math.hypot(d.x, d.y)) + pitch * RAD, -80 * RAD, 80 * RAD)
  // Olhando para baixo, o alvo para no chão.
  const reach = Math.sin(tilt) < 0 ? Math.min(length, camera.position.z / -Math.sin(tilt)) : length
  if (reach < 0.2) return camera
  const flat = Math.cos(tilt) * reach
  return { ...camera, target: place({ x: camera.position.x + Math.cos(heading) * flat, y: camera.position.y + Math.sin(heading) * flat, z: camera.position.z + Math.sin(tilt) * reach }) }
}

const performs = (e: StageEntity) => e.kind === 'singer' || e.kind === 'musician'
/** Quem a câmera está mostrando: o mais perto do ponto para onde ela olha. */
export function cameraSubject(layout: StageLayout, camera: StageCamera): StageEntity | undefined {
  const away = (e: StageEntity) => Math.hypot(e.position.x - camera.target.x, e.position.y - camera.target.y)
  const people = layout.entities.filter(performs)
  return [...(people.length ? people : layout.entities)].sort((a, b) => away(a) - away(b))[0]
}

const SHOTS = {
  full: { lens: 35, seen: 1.25, aim: 0.5 },
  medium: { lens: 50, seen: 0.62, aim: 0.76 },
  close: { lens: 75, seen: 0.36, aim: 0.88 },
} as const
const SIDES: Record<CameraSide, number> = { front: 0, left: 50, right: -50, back: 180 }
const DODGES = [0, 15, -15, 30, -30, 45, -45, 60, -60]

export interface ShotRecipe {
  lens: number
  /** Parte da altura da pessoa que cabe no quadro, e o ponto do corpo no centro dele. */
  seen: number
  aim: number
  /** Altura da câmera, em partes da altura da pessoa. Ausente: a do ponto filmado. */
  height?: number
}
/** Põe a câmera na direção pedida (radianos), desviando de quem ficaria entre ela e a pessoa. */
export function standCamera(layout: StageLayout, camera: StageCamera, subject: Pick<StageEntity, 'position' | 'height'>, recipe: ShotRecipe, facing: number, shown: readonly string[]): StageCamera {
  const fov = fovForLens(recipe.lens), distance = Math.max(0.8, (subject.height * recipe.seen) / (2 * Math.tan((fov * RAD) / 2)))
  const target = place({ ...subject.position, z: subject.position.z + subject.height * recipe.aim })
  const z = recipe.height === undefined ? target.z + 0.04 : subject.position.z + subject.height * recipe.height
  const at = (dodge: number): Vec3 => ({ x: target.x + Math.sin(facing + dodge * RAD) * distance, y: target.y + Math.cos(facing + dodge * RAD) * distance, z })
  const clear = (p: Vec3) => layout.entities.filter(performs).every((e) => {
    if (shown.includes(e.id)) return true
    const dx = p.x - target.x, dy = p.y - target.y
    const t = clamp(((e.position.x - target.x) * dx + (e.position.y - target.y) * dy) / (dx * dx + dy * dy), 0, 1)
    return Math.hypot(e.position.x - target.x - dx * t, e.position.y - target.y - dy * t) > 0.5
  })
  return { ...camera, target, fov, position: place(at(DODGES.find((d) => clear(at(d))) ?? 0)) }
}

/** Enquadra como um operador faria: lente e distância do plano, desviando de quem está na frente. Sem `side`, mantém o lado atual. */
export function frameShot(layout: StageLayout, camera: StageCamera, subject: StageEntity | undefined, shot: CameraShot, side?: CameraSide): StageCamera {
  const people = layout.entities.filter(performs)
  if (shot === 'stage' || !subject) {
    const group = people.length ? people : layout.entities
    if (!group.length) return camera
    const mid = (axis: 'x' | 'y') => (Math.min(...group.map((e) => e.position[axis])) + Math.max(...group.map((e) => e.position[axis]))) / 2
    const target = place({ x: mid('x'), y: mid('y'), z: 1.2 })
    const angle = side ? (180 + SIDES[side]) * RAD : Math.atan2(camera.position.x - target.x, camera.position.y - target.y)
    const at = (d: number): StageCamera => ({ ...camera, target, fov: fovForLens(24), position: place({ x: target.x + Math.sin(angle) * d, y: target.y + Math.cos(angle) * d, z: 1.7 }) })
    const fits = (c: StageCamera) => group.every((e) => [0, e.height].every((h) => {
      const p = projectPoint({ ...e.position, z: e.position.z + h }, c)
      return p && p.x > 0.07 && p.x < 0.93 && p.y > 0.05 && p.y < 0.95
    }))
    let distance = 3
    while (distance < 60 && !fits(at(distance))) distance += 0.5
    return at(distance)
  }
  const away = { x: camera.position.x - subject.position.x, y: camera.position.y - subject.position.y }
  const facing = side || Math.hypot(away.x, away.y) < 0.1 ? (subject.rotation + SIDES[side ?? 'front']) * RAD : Math.atan2(away.x, away.y)
  return standCamera(layout, camera, subject, SHOTS[shot], facing, [subject.id])
}

export const sameFraming = (a: StageCamera, b: StageCamera) => a.fov === b.fov && (['x', 'y', 'z'] as const).every((k) => Math.abs(a.position[k] - b.position[k]) < 0.03 && Math.abs(a.target[k] - b.target[k]) < 0.03)
