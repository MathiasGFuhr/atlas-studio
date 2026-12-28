import { horizontalFov, panCamera, standCamera, type ShotRecipe } from './cameraRig'
import { normalizeStageName, stageDetailCameraName, type SceneDraft, type StageCamera, type StageEntity, type StageLayout } from './contracts'

export type ShotAngle = NonNullable<SceneDraft['angle']>
interface AngleInfo extends ShotRecipe {
  /** Como a pessoa e as IAs de texto o conhecem. */
  label: string
  /** Quanto a câmera sai da frente da pessoa; positivo é a esquerda de quem olha do público. */
  degrees: number
  /** Foto do palco completo tirada do mesmo lado. */
  photo: 'front' | 'left' | 'right'
  /** Entra nos prompts. A lente tem que ser a mesma de `lens`; não use " of ", que separa o plano da pessoa. */
  shot: string
}

/**
 * As câmeras de uma gravação de verdade, em volta de quem se apresenta. Antes havia uma só por pessoa, quase de
 * frente e com lente aberta: todas as cenas saíam iguais, com a banda em fila atrás, mesmo com outro texto.
 */
export const SHOT_ANGLES: Record<ShotAngle, AngleInfo> = {
  long: {
    label: 'frontal com lente longa', degrees: 12, lens: 75, seen: 0.38, aim: 0.87, height: 0.92, photo: 'front',
    shot: '75mm chest-up close-up from out in front, slightly off-axis at eye level, background compressed and melted into blur',
  },
  left: {
    label: 'três quartos pela esquerda', degrees: 48, lens: 75, seen: 0.38, aim: 0.87, height: 0.92, photo: 'left',
    shot: 'three-quarter 75mm chest-up close-up with the camera well to the left as seen from the front, at eye level, far cheek falling into shadow',
  },
  right: {
    label: 'três quartos pela direita', degrees: -48, lens: 75, seen: 0.4, aim: 0.86, height: 0.82, photo: 'right',
    shot: 'three-quarter 75mm chest-up close-up with the camera well to the right as seen from the front, slightly below eye level',
  },
  profile: {
    label: 'quase de perfil', degrees: 70, lens: 75, seen: 0.38, aim: 0.87, height: 0.9, photo: 'left',
    shot: 'near-profile 75mm chest-up close-up from the left side, clean side line on the face against a dark blurred background, lips readable',
  },
  medium: {
    label: 'médio, da cintura para cima', degrees: -24, lens: 50, seen: 0.62, aim: 0.74, height: 0.82, photo: 'front',
    shot: '50mm waist-up medium shot from slightly right, hands and body language in frame, clear depth between subject and background',
  },
  low: {
    label: 'baixo, da cintura para cima', degrees: 30, lens: 35, seen: 0.62, aim: 0.74, height: 0.56, photo: 'left',
    shot: '35mm waist-up shot from a low camera at waist height, slightly left, looking gently up, lights and architecture rising behind',
  },
  detail: {
    label: 'detalhe das mãos no instrumento', degrees: -40, lens: 75, seen: 0.42, aim: 0.62, height: 0.68, photo: 'right',
    shot: '75mm close detail from the right side at instrument height, both hands working the instrument, natural hand size, everything else soft',
  },
}
const BAND_ANGLES: readonly ShotAngle[] = ['left', 'detail', 'medium', 'right', 'low', 'long', 'profile']
/** O detalhe do instrumento esconde a boca: só a banda usa. */
export const SINGER_ANGLES: readonly ShotAngle[] = ['left', 'medium', 'long', 'right', 'low', 'profile']
const anglesFor = (track: 'singer' | 'band') => (track === 'singer' ? SINGER_ANGLES : BAND_ANGLES)

type AngleScene = Pick<SceneDraft, 'track' | 'cameraId'> & Partial<Pick<SceneDraft, 'angle' | 'voice' | 'title' | 'imagePrompt'>>
const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v))

/** Câmera de detalhe que o Atlas cria para cada pessoa do mapa. */
export function detailCamera(e: Pick<StageEntity, 'name' | 'position'>): Pick<StageCamera, 'name' | 'position' | 'target' | 'fov'> {
  return {
    name: stageDetailCameraName(e.name),
    position: { x: clamp(e.position.x + 0.7, -100, 100), y: clamp(e.position.y - 2.5, -100, 100), z: 1.55 },
    target: { x: clamp(e.position.x, -100, 100), y: clamp(e.position.y, -100, 100), z: clamp(e.position.z + 1.35, 0, 30) },
    fov: 28,
  }
}

/** Quem a cena filma. Vazio quando a câmera do mapa foi mudada ou escolhida por alguém: ela manda. */
function subjects(layout: StageLayout, scene: AngleScene): StageEntity[] {
  const camera = layout.cameras.find((c) => c.id === scene.cameraId)
  const owner = camera && layout.entities.find((e) => stageDetailCameraName(e.name) === camera.name)
  if (!camera) return []
  if (owner) {
    const made = detailCamera(owner), near = (a: number, b: number) => Math.abs(a - b) < 0.02
    const untouched = near(camera.fov, made.fov) && (['x', 'y', 'z'] as const).every((k) => near(camera.position[k], made.position[k]) && near(camera.target[k], made.target[k]))
    if (!untouched) return []
  }
  if (scene.track === 'band') {
    if (owner) return owner.kind === 'musician' ? [owner] : []
    // Câmera geral do mapa: o músico é o primeiro que o texto cita.
    const text = `${scene.title ?? ''} ${scene.imagePrompt ?? ''}`.toLowerCase()
    const cited = layout.entities.filter((e) => e.kind === 'musician').map((e) => ({ e, name: e.name.split(/[·(—]/)[0].trim().toLowerCase() }))
      .map(({ e, name }) => ({ e, at: name.length > 2 ? text.indexOf(name) : -1 })).filter((x) => x.at >= 0).sort((a, b) => a.at - b.at)
    return cited.length ? [cited[0].e] : []
  }
  const singers = layout.entities.filter((e) => e.kind === 'singer')
  if (singers.length < 2) return singers
  if (scene.voice === 'primary' || scene.voice === 'secondary') return [singers[scene.voice === 'primary' ? 0 : 1]]
  return owner?.kind === 'singer' ? [owner] : singers.slice(0, 2)
}

/** O ângulo que vale nesta cena, ou undefined quando ela usa a câmera do mapa. */
export function sceneAngle(layout: StageLayout, scene: AngleScene): ShotAngle | undefined {
  if (!scene.angle || (scene.track !== 'singer' && scene.track !== 'band') || !anglesFor(scene.track).includes(scene.angle)) return undefined
  return subjects(layout, scene).length ? scene.angle : undefined
}

/** A câmera que filma a cena: a do ângulo escolhido, calculada em volta da pessoa, ou a do mapa. */
export function sceneCamera(layout: StageLayout, scene: AngleScene): StageCamera | undefined {
  const camera = layout.cameras.find((c) => c.id === scene.cameraId), angle = sceneAngle(layout, scene)
  if (!camera || !angle) return camera
  const people = subjects(layout, scene), info = SHOT_ANGLES[angle], [first] = people, last = people.at(-1)!
  const mid = (axis: 'x' | 'y' | 'z') => (first.position[axis] + last.position[axis]) / 2
  const height = Math.max(first.height, last.height)
  // Dois no quadro: abre o bastante para caberem lado a lado, com folga nos ombros.
  const spread = people.length > 1 ? Math.hypot(first.position.x - last.position.x, first.position.y - last.position.y) + 0.9 : 0
  const seen = Math.max(info.seen, (spread * 9) / 16 / height)
  const facing = ((first.rotation + info.degrees) * Math.PI) / 180
  const shot = standCamera(layout, camera, { position: { x: mid('x'), y: mid('y'), z: mid('z') }, height }, { ...info, seen }, facing, people.map((e) => e.id))
  // Fora do centro, com espaço para onde a pessoa olha.
  const framed = people.length > 1 ? shot : panCamera(shot, Math.sign(info.degrees) * horizontalFov(shot.fov) * 0.1, 0)
  return { ...framed, name: normalizeStageName(`${info.label} · ${people.map((e) => e.name).join(' e ')}`), photoRefId: null }
}

/** Sequência de ângulos sem repetir em cenas vizinhas. */
export const spreadAngles = (track: 'singer' | 'band', count: number, seed = 0): ShotAngle[] => {
  const pool = anglesFor(track)
  return Array.from({ length: count }, (_, i) => pool[(seed + i) % pool.length])
}

/** Ângulo para uma cena nova, diferente dos das vizinhas na mesma faixa. */
export function freshAngle(scenes: readonly Pick<SceneDraft, 'track' | 'start' | 'angle'>[], track: 'singer' | 'band', start: number): ShotAngle {
  const same = scenes.filter((s) => s.track === track).sort((a, b) => a.start - b.start)
  const near = [same.filter((s) => s.start < start).at(-1)?.angle, same.find((s) => s.start > start)?.angle]
  return spreadAngles(track, anglesFor(track).length, same.length).find((a) => !near.includes(a))!
}

/** Vai no envio de toda imagem de cantor e de banda, escrita pela IA, pelo Chat ou à mão. */
export function cameraPrompt(track: SceneDraft['track'], angle: ShotAngle | undefined, story: boolean, band: boolean): string {
  if (track !== 'singer' && track !== 'band') return ''
  return [
    '\nCAMERA OPERATOR:',
    angle ? `${SHOT_ANGLES[angle].shot}. This camera side, height, lens and shot size replace any other camera position described above.` : '',
    'Framed like a frame from a professionally filmed music production: true perspective for the lens, subject on a third with looking room, natural headroom, nothing enlarged or stretched near the lens.',
    'Shallow depth of field: only the subject is sharp, and the background is clearly out of focus and darker than the subject.',
    band ? 'Any musician behind is a soft, partial figure, overlapped by the subject or cut by the edge of the frame, turned to their own instrument: never lined up in a row, never evenly spaced, never sharp and never looking at the camera.' : '',
    track === 'singer' ? 'The singer is caught in the middle of a sung word, with breath and effort in the face and weight in the body, eyes away from the lens unless the shot asks for it: not a posed portrait, not a still face staring at the camera.' : 'The player is caught in the middle of playing, eyes on the instrument or the other players: not a posed portrait.',
    story ? '' : 'The attached full-stage and set photos give only the place, people and positions: never copy their distance, frontal view or deep focus.',
  ].filter(Boolean).join(' ')
}
