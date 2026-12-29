/**
 * Gramática dos planos cantados: a parte da música define a função da cena, e a função define
 * ângulo, movimento e luz. A semente do projeto evita que dois clipes saiam iguais.
 * Todos os planos vão da cintura para cima, com a boca legível, porque viram LipSync.
 */
import { HIDES_PARTNER, SHOT_ANGLES, shotSide, type ShotAngle } from './shotAngles'

export type ShotFunction = 'intimate' | 'turn' | 'lift' | 'peak' | 'rest'
/** `together`: os dois cantores no quadro, onde o perfil esconderia um deles. */
export interface ShotBeat { trigger?: string | null; together?: boolean }
export interface SingerShot { kind: ShotFunction; purpose: string; angle: ShotAngle; framing: string; movement: string; light: string }

const PURPOSE: Record<ShotFunction, string> = {
  intimate: 'aproximar: o verso conta a história',
  turn: 'virar a página: muda o ângulo antes de crescer',
  lift: 'abrir a emoção: o refrão cresce',
  peak: 'clímax: o momento mais forte do clipe',
  rest: 'respirar: segurar e deixar assentar',
}

const TRIGGER_FUNCTION: Record<string, ShotFunction> = {
  verse: 'intimate', intro: 'intimate', pre_chorus: 'turn', bridge: 'turn', buildup: 'turn',
  chorus: 'lift', climax: 'peak', outro: 'rest', pause: 'rest',
}

/** Ângulos de cada função. A câmera, a lente e o texto de cada um ficam em shotAngles.ts. */
const ANGLES: Record<ShotFunction, readonly ShotAngle[]> = {
  intimate: ['left', 'long', 'profile', 'right', 'edge', 'through', 'backlight', 'high'],
  turn: ['profile', 'right', 'long', 'turned', 'through', 'high'],
  lift: ['medium', 'left', 'low', 'right', 'crowd', 'floor', 'high'],
  peak: ['low', 'medium', 'long', 'floor', 'crowd', 'backlight'],
  rest: ['long', 'profile', 'left', 'turned', 'backlight', 'edge'],
}
/** O show abre com impacto e fecha com o cantor diante da plateia (nunca de costas para o público). */
const OPENERS: readonly ShotAngle[] = ['backlight', 'crowd', 'through']
const CLOSER: ShotAngle = 'crowd'
/** Plano de frente que cabe depois de qualquer outro. */
const NEUTRAL: readonly ShotAngle[] = ['long', 'medium', 'low']
const maxUses = (angle: ShotAngle) => (!SHOT_ANGLES[angle].special ? Infinity : angle === 'edge' ? 1 : 2)
const crosses = (a: ShotAngle, b: ShotAngle) => shotSide(a) !== shotSide(b) && shotSide(a) !== 'front' && shotSide(b) !== 'front'
/** Corte que um editor aceitaria: outro ângulo, sem cruzar o eixo e sem dois planos de impacto colados. */
const cuts = (a: ShotAngle | undefined, b: ShotAngle) => !a || (a !== b && !crosses(a, b) && !(SHOT_ANGLES[a].special && SHOT_ANGLES[b].special))

/** A sequência inteira de ângulos. `crowd`: show com plateia, que ganha as câmeras de show e um impacto a cada duas cenas. */
function angleSequence(beats: readonly ShotBeat[], kinds: readonly ShotFunction[], seed: string, crowd: boolean): ShotAngle[] {
  const list: ShotAngle[] = [], used = new Map<ShotAngle, number>()
  const count = (angle: ShotAngle) => used.get(angle) ?? 0
  const turnOf = (salt: string, length: number) => seedHash(seed + salt) % length
  const closes = (i: number) => crowd && i === beats.length - 1 && i > 0
  beats.forEach((beat, i) => {
    const previous = list[i - 1], kind = kinds[i]!
    // Em show com plateia, `turned` (foto reversa + rosto de frente) faz o gerador virar cantor e banda de costas para o público.
    const fits = (angle: ShotAngle) => (crowd || !SHOT_ANGLES[angle].audience) && !(crowd && angle === 'turned') && !(beat.together && HIDES_PARTNER.includes(angle)) && count(angle) < maxUses(angle) && cuts(previous, angle)
      // Um plano de impacto que volta logo perde a força.
      && !(SHOT_ANGLES[angle].special && list.slice(-3).includes(angle)) && !(angle === CLOSER && closes(beats.length - 1) && beats.length - 1 - i <= 3 && i < beats.length - 1)
      // A última cena já tem dono: a penúltima prepara o corte para ela, e uma vaga fica guardada.
      && !(closes(i + 1) && !cuts(angle, CLOSER)) && !(angle === CLOSER && closes(beats.length - 1) && i < beats.length - 1 && count(angle) + 1 >= maxUses(angle))
    const pool = i === 0 && crowd ? OPENERS : closes(i) ? [CLOSER] : ANGLES[kind]
    const from = turnOf(`${kind}:framing`, pool.length)
    const turned = [...pool.slice(from), ...pool.slice(0, from)].filter(fits)
    const clean = turned.filter((a) => !SHOT_ANGLES[a].special), special = turned.filter((a) => SHOT_ANGLES[a].special)
    const calm = i >= (crowd ? 1 : 2) && list.slice(crowd ? -1 : -2).every((a) => !SHOT_ANGLES[a].special)
    const wanted = (calm || (i === 0 && crowd) || closes(i)) && special.length ? special : clean.length ? clean : NEUTRAL.filter(fits)
    const angle = [...wanted].sort((a, b) => count(a) - count(b))[0] ?? NEUTRAL.find((a) => cuts(previous, a))!
    used.set(angle, count(angle) + 1)
    list.push(angle)
  })
  return list
}

/** Nos momentos grandes o cantor aparece dentro da banda, não sozinho no vazio. */
const BAND_CONTEXT = ['band soft in the background behind the shoulders', 'one musician of the band softly visible beside them', 'band and stage lights in soft bokeh behind']

/** Câmera viva, cinematográfica e realista para cantor/cantora: inclui dolly-in e pull-back controlados, sem órbita/arco em volta do rosto. */
const CALM = [
  'Slow controlled dolly-in gliding forward a few centimeters during the phrase',
  'Gentle handheld camera breathing organically with the slow vocal phrase',
  'Smooth vertical crane descent settling softly to eye level',
  'Measured dolly-out easing back a few centimeters as the phrase breathes',
  'Fluid Steadicam float gliding gently forward with subtle vertical poise',
  'Slow vertical crane rise lifting from chest height to eye level',
  'Restrained straight slider glide along the front plane',
]
const STEADY = [
  'Measured dolly-in easing forward a few centimeters as the tension builds',
  'Organic handheld camera breathing naturally with the rhythm',
  'Smooth vertical crane rise lifting cleanly from chest to eye level',
  'Gentle pull-back opening a few centimeters around the singer',
  'Fluid Steadicam push-and-lift floating smoothly into the line',
  'Poised vertical crane descent settling gently with the phrase',
  'Subtle straight slider track across the front plane',
]
const DRIVEN = [
  'Confident controlled push-in tightening a few centimeters on the vocal swell',
  'Measured pull-back opening subtly as the chorus lifts',
  'Confident live-concert handheld camera riding the groove',
  'Confident vertical crane lift rising smoothly with the chorus energy',
  'Fluid Steadicam push-and-lift carrying the chorus momentum forward',
  'Responsive handheld shoulder-rig sway leaning into the beat',
  'Controlled vertical crane descent settling firmly into the phrasing',
]
const PULSING = [
  'Dynamic controlled push-in leaning a few centimeters into the chorus peak',
  'Living handheld camera with energetic live-concert pulse on the beat',
  'Confident pull-back opening cleanly as the peak explodes',
  'Energetic vertical crane lift rising smoothly with the vocal power',
  'Responsive handheld shoulder-rig sway pulsing tightly with the music',
  'Dynamic Steadicam forward-lift riding the chorus rhythm',
  'Decisive vertical crane descent dropping cleanly to eye level on the accent',
]

/** Movimentos adequados aos ângulos especiais: vivos e cinematográficos, sem órbita ao redor do rosto. */
const MOVES_FOR: Partial<Record<ShotAngle, string>> = {
  through: 'Slow controlled dolly-in gliding a few centimeters past the soft foreground edge',
  turned: 'Smooth vertical crane rise lifting gently while keeping the face clear over the shoulder',
  crowd: 'Living handheld camera pulsing organically with the crowd energy',
  edge: 'Fluid Steadicam glide easing softly forward along the stage front',
  floor: 'Confident vertical crane lift rising smoothly from low floor height',
}

type BandMoveEntry = { family: string; calm: string; driven: string }
/** Repertório cinematográfico e realista para a banda: dolly-in/out controlados, grua vertical, handheld ao vivo, Steadicam diagonal, tilt heroico e trilho reto. */
const BAND_MOVE_FAMILIES: readonly BandMoveEntry[] = [
  { family: 'push', calm: 'Slow controlled dolly-in pushing gently toward the working hands and instrument', driven: 'Confident controlled push-in driving toward the hands as the riff intensifies' },
  { family: 'rise', calm: 'Smooth vertical crane rise sweeping from the instrument up to the musician focused face', driven: 'Dynamic vertical crane lift surging from the working hands up to the player expression' },
  { family: 'handheld', calm: 'Intimate live-concert handheld camera breathing closely with the pocket groove', driven: 'Energetic live-concert handheld camera pulsing tightly with the beat and accents' },
  { family: 'pull', calm: 'Measured dolly-out easing back from the instrument to reveal the upper-body groove', driven: 'Confident pull-back opening from the working hands to the musician full stage energy' },
  { family: 'lower', calm: 'Poised vertical crane descent gliding from the musician expression down to the hands', driven: 'Decisive crane drop sweeping cleanly from the player gaze onto the striking hands' },
  { family: 'diagonal', calm: 'Fluid diagonal Steadicam sweep pushing subtly forward across the instrument', driven: 'Dynamic diagonal Steadicam push-sweep surging across the instrument with live momentum' },
  { family: 'tilt', calm: 'Low-angle camera gliding gently forward while tilting up into the musical phrase', driven: 'Heroic low-angle upward tilt pushing subtly forward as the musician leans into the accent' },
  { family: 'slide', calm: 'Clean straight slider track gliding smoothly along the instrument with subtle forward poise', driven: 'Crisp straight slider push-track moving decisively along the instrument on the beat' },
]

function singerMoveFamily(move: string): string {
  if (/dolly-in|push-in|push-and-lift|forward-lift/i.test(move)) return /steadicam/i.test(move) ? 'float' : 'push'
  if (/dolly-out|pull-back/i.test(move)) return 'pull'
  if (/crane descent|jib drop/i.test(move)) return 'lower'
  if (/crane|lift|rise/i.test(move)) return 'rise'
  if (/shoulder-rig|sway/i.test(move)) return 'sway'
  if (/handheld/i.test(move)) return 'handheld'
  if (/steadicam|float/i.test(move)) return 'float'
  return 'slide'
}

const LIGHTS = [
  'warm practical backlight tracing the hair',
  'soft side key with gentle shadow on the far cheek',
  'cool ambient fill against a warm rim light',
  'low golden frontal glow',
  'hard top light with deep, clean shadows',
]

export function seedHash(text: string): number {
  let h = 2166136261
  for (let i = 0; i < text.length; i += 1) h = Math.imul(h ^ text.charCodeAt(i), 16777619)
  return h >>> 0
}

function movements(kind: ShotFunction, bpm: number | null): string[] {
  const fast = (bpm ?? 0) >= 118
  if (kind === 'rest') return CALM
  if (kind === 'intimate') return fast ? STEADY : CALM
  if (kind === 'turn') return STEADY
  return fast ? PULSING : DRIVEN
}

/** Movimentos de câmera variados para a banda: nunca repete a mesma família em cenas vizinhas. */
export function bandMovements(
  beats: readonly { trigger?: string | null }[],
  options: { seed: string; bpm: number | null },
): string[] {
  const fast = (options.bpm ?? 0) >= 118
  const used = new Map<string, number>()
  let previous = ''
  const offset = seedHash(options.seed + ':band-moves') % BAND_MOVE_FAMILIES.length
  const rotated = [...BAND_MOVE_FAMILIES.slice(offset), ...BAND_MOVE_FAMILIES.slice(0, offset)]
  return beats.map((beat) => {
    const kind = TRIGGER_FUNCTION[beat.trigger ?? ''] ?? 'turn'
    const energetic = fast || kind === 'lift' || kind === 'peak'
    const choice = [...rotated]
      .filter((entry) => entry.family !== previous)
      .sort((a, b) => (used.get(a.family) ?? 0) - (used.get(b.family) ?? 0))[0] ?? rotated[0]!
    previous = choice.family
    used.set(choice.family, (used.get(choice.family) ?? 0) + 1)
    return energetic ? choice.driven : choice.calm
  })
}

export function singerShots(
  beats: readonly ShotBeat[],
  options: { seed: string; bpm: number | null; withBand: boolean; lightFromIdea: boolean; crowd?: boolean },
): SingerShot[] {
  const uses = new Map<ShotFunction, number>()
  const moveUses = new Map<string, number>()
  let prevMoveFamily = ''
  const kinds = beats.map((beat) => TRIGGER_FUNCTION[beat.trigger ?? ''] ?? 'intimate')
  const angles = angleSequence(beats, kinds, options.seed, Boolean(options.crowd))
  return kinds.map((kind, i) => {
    const use = uses.get(kind) ?? 0
    uses.set(kind, use + 1)
    const pick = <T,>(pool: readonly T[], salt: string, at = use): T => pool[(seedHash(options.seed + salt) + at) % pool.length]!
    const angle = angles[i]!
    let framing = SHOT_ANGLES[angle].shot
    if (options.withBand && (kind === 'lift' || kind === 'peak')) framing += `, ${pick(BAND_CONTEXT, 'band')}`
    const pool = movements(kind, options.bpm)
    const start = (seedHash(options.seed + kind + ':movement') + use) % pool.length
    const rotated = [...pool.slice(start), ...pool.slice(0, start)]
    const preferred = MOVES_FOR[angle]
    const movement = preferred && singerMoveFamily(preferred) !== prevMoveFamily
      ? preferred
      : [...rotated]
        .filter((m) => singerMoveFamily(m) !== prevMoveFamily)
        .sort((a, b) => (moveUses.get(singerMoveFamily(a)) ?? 0) - (moveUses.get(singerMoveFamily(b)) ?? 0))[0]
      ?? rotated[0]!
    const family = singerMoveFamily(movement)
    prevMoveFamily = family
    moveUses.set(family, (moveUses.get(family) ?? 0) + 1)
    return {
      kind,
      purpose: PURPOSE[kind],
      angle,
      framing,
      movement,
      // Uma luz por função em cada clipe: a cena muda junto com a música, sem piscar entre planos iguais.
      light: options.lightFromIdea || angle === 'backlight' ? '' : LIGHTS[seedHash(options.seed + 'light:' + kind) % LIGHTS.length]!,
    }
  })
}
