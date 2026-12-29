import { horizontalFov, panCamera, standCamera, type ShotRecipe } from './cameraRig'
import { normalizeStageName, stageDetailCameraName, type SceneDraft, type StageCamera, type StageEntity, type StageLayout } from './contracts'

export type ShotAngle = NonNullable<SceneDraft['angle']>
interface AngleInfo extends ShotRecipe {
  /** Como a pessoa e as IAs de texto o conhecem. */
  label: string
  /** Quanto a câmera sai da frente da pessoa; positivo é a esquerda de quem olha do público. */
  degrees: number
  /** Foto do palco completo tirada do mesmo lado. */
  photo: 'front' | 'left' | 'right' | 'rear'
  /** Entra nos prompts. A lente tem que ser a mesma de `lens`; não use " of ", que separa o plano da pessoa. */
  shot: string
  /** Ângulo de impacto: na sequência, fica sempre entre dois planos limpos de rosto. */
  special?: true
  /** Só existe com palco grande e plateia. */
  audience?: true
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
  high: {
    label: 'de cima, em grua', degrees: 18, lens: 50, seen: 0.46, aim: 0.85, height: 1.26, photo: 'front', special: true,
    shot: '50mm chest-up shot from a crane just above the head, looking gently down, chin and eyes lifted so the whole mouth stays visible',
  },
  through: {
    label: 'por trás de um primeiro plano', degrees: -42, lens: 75, seen: 0.42, aim: 0.86, height: 0.88, photo: 'right', special: true,
    shot: '75mm chest-up shot from the right side as seen from the front, looking past a large soft shape that fills one edge in the foreground, the whole face clear beside it',
  },
  floor: {
    label: 'quase do chão, olhando para cima', degrees: 8, lens: 35, seen: 0.64, aim: 0.76, height: 0.3, photo: 'front', special: true,
    shot: '35mm waist-up shot from straight ahead with the camera almost on the floor, looking up, a towering presence with the mouth clearly readable',
  },
  backlight: {
    label: 'contraluz', degrees: 22, lens: 75, seen: 0.46, aim: 0.84, height: 0.86, photo: 'front', special: true,
    shot: '75mm chest-up shot against one strong light behind, a glowing outline on hair and shoulders and a soft low light on the face that keeps eyes and lips readable',
  },
  turned: {
    label: 'de trás, com o rosto virado sobre o ombro', degrees: 136, lens: 50, seen: 0.46, aim: 0.85, height: 0.92, photo: 'rear', special: true,
    shot: '50mm chest-up shot from behind one shoulder, the head turned back over that shoulder toward the camera, the singing face in clear three-quarter view',
  },
  crowd: {
    label: 'do meio da plateia', degrees: 6, lens: 75, seen: 0.6, aim: 0.75, height: 0.44, photo: 'front', special: true, audience: true,
    shot: '75mm waist-up shot from down among the fans, looking slightly up between soft dark raised hands and phones along the bottom edge',
  },
  edge: {
    label: 'agachado na beira do palco', degrees: -34, lens: 50, seen: 0.56, aim: 0.56, height: 0.56, photo: 'right', special: true, audience: true,
    shot: '50mm waist-up shot at the height of the singer, who crouches low at the very front edge and sings to the first row, seen from the side',
  },
}
/** De que lado da pessoa a câmera está; só os lados de verdade contam para não cruzar o eixo. */
export const shotSide = (angle: ShotAngle): 'left' | 'right' | 'front' => (SHOT_ANGLES[angle].degrees > 40 ? 'left' : SHOT_ANGLES[angle].degrees < -40 ? 'right' : 'front')
/** Com os dois cantores no quadro, estes escondem um deles. */
export const HIDES_PARTNER: readonly ShotAngle[] = ['profile', 'through', 'turned', 'edge']
const BAND_ANGLES: readonly ShotAngle[] = ['left', 'detail', 'medium', 'right', 'low', 'long', 'profile']
/** O detalhe do instrumento esconde a boca: só a banda usa. */
/** Nesta ordem, uma volta inteira não cruza o eixo e quase sempre alterna impacto e plano limpo. */
export const SINGER_ANGLES: readonly ShotAngle[] = ['left', 'high', 'medium', 'right', 'through', 'long', 'floor', 'low', 'turned', 'profile', 'backlight']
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
  if (!scene.angle || (scene.track !== 'singer' && scene.track !== 'band') || !(anglesFor(scene.track).includes(scene.angle) || (scene.track === 'singer' && SHOT_ANGLES[scene.angle].audience))) return undefined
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

/** O que cerca a câmera nos ângulos novos, conforme o clipe. */
export function angleSurroundings(angle: ShotAngle | undefined, story: boolean, band: boolean, crowd: boolean): string {
  switch (angle) {
    case 'through': return story ? 'The foreground shape truly belongs to this place: a door frame, a plant or a window edge.'
      : band ? 'The foreground shape is equipment of the band beside the singer: the edge of a cymbal, a guitar neck or a keyboard, dark and out of focus.'
        : 'The foreground shape is something that already belongs to this set, dark and out of focus.'
    case 'floor': return story ? 'Sky, trees or walls of the place rise behind the singer.' : 'The lights and structure of the set tower behind the singer.'
    case 'backlight': return story ? 'The light behind is real for this place: a window, the low sun or a street lamp.' : 'The light behind is a real spotlight of the set, caught by a thin haze.'
    case 'turned': return `${story ? '' : 'The microphone is in the hand of the singer, off its stand, just below the chin with the mouth free. '}${crowd && !story ? 'TRUE REAR OVER-THE-SHOULDER VIEW: the camera is strictly behind the singer\'s back looking past one shoulder; the body and every band member still face the audience ahead (NEVER facing the camera with their backs to the crowd), and beyond the singer the packed crowd and its lights glow far out of focus.' : 'Beyond the singer, the depth of the same place falls out of focus.'}`
    case 'crowd': return 'The camera stands among the audience, and the singer is up on the stage facing the crowd. The hands and phones are only soft dark shapes in the lower quarter of the picture and never cross the face, the neck or the microphone; behind the singer and band there is only the rear stage backdrop and lights, never any crowd or seats behind their backs.'
    case 'edge': return 'This place at the front edge replaces the marked microphone position: the singer stays on the stage floor facing forward toward the first row, holding the microphone in one hand just below the chin, mouth free. Reaching hands and faces of the first row stay soft in one lower corner, below the stage level and below the face; behind the singer and band there is only the stage backdrop, never any crowd behind them.'
    default: return ''
  }
}

/** Vai no envio de toda imagem de cantor e de banda, escrita pela IA, pelo Chat ou à mão. */
export function cameraPrompt(track: SceneDraft['track'], angle: ShotAngle | undefined, story: boolean, band: boolean, crowd = false): string {
  if (track !== 'singer' && track !== 'band') return ''
  return [
    '\nCAMERA OPERATOR:',
    angle ? `${SHOT_ANGLES[angle].shot}. This camera side, height, lens and shot size replace any other camera position described above.` : '',
    track === 'singer' ? angleSurroundings(angle, story, band, crowd) : '',
    'Framed like a frame from a professionally filmed music production: true perspective for the lens, subject on a third with looking room, natural headroom, nothing enlarged or stretched near the lens.',
    'Shallow depth of field: only the subject is sharp, and the background is clearly out of focus and darker than the subject.',
    band ? 'Any musician behind is a soft, partial figure, overlapped by the subject or cut by the edge of the frame, turned to their own instrument: never lined up in a row, never evenly spaced, never sharp and never looking at the camera.' : '',
    track === 'singer' ? 'The singer is caught in the middle of a sung word, with breath and effort in the face and weight in the body, eyes away from the lens unless the shot asks for it: not a posed portrait, not a still face staring at the camera.' : 'The player is caught in the middle of playing, eyes on the instrument or the other players: not a posed portrait.',
    story ? '' : 'The attached full-stage and set photos give only the place, people and positions: never copy their distance, frontal view or deep focus.',
  ].filter(Boolean).join(' ')
}
