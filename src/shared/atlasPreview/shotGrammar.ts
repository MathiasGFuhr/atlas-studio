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

/** Câmera sempre em movimento e sempre à mesma distância: aproximar levava o vídeo a um close da boca. */
const CALM = ['Slow lateral drift', 'Slow floating Steadicam move', 'Very slow arc around the performer']
const STEADY = ['Subtle lateral slide', 'Short arc around the performer', 'Slow crane rise beside the performer']
const DRIVEN = ['Confident lateral slide', 'Confident arc around the performer', 'Confident crane rise beside the performer']
const PULSING = ['Living handheld with a clear rhythmic pulse', 'Quick lateral slide', 'Energetic arc around the performer']

/** Onde um arco esconderia a boca ou poria a mão de alguém na frente dela. */
const MOVES_FOR: Partial<Record<ShotAngle, string>> = {
  through: 'Slow lateral drift', turned: 'Subtle lateral slide', crowd: 'Living handheld with a gentle rhythmic pulse', edge: 'Slow floating Steadicam move', floor: 'Slow lateral drift at floor height',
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

export function singerShots(
  beats: readonly ShotBeat[],
  options: { seed: string; bpm: number | null; withBand: boolean; lightFromIdea: boolean; crowd?: boolean },
): SingerShot[] {
  const uses = new Map<ShotFunction, number>()
  const kinds = beats.map((beat) => TRIGGER_FUNCTION[beat.trigger ?? ''] ?? 'intimate')
  const angles = angleSequence(beats, kinds, options.seed, Boolean(options.crowd))
  return kinds.map((kind, i) => {
    const use = uses.get(kind) ?? 0
    uses.set(kind, use + 1)
    const pick = <T,>(pool: readonly T[], salt: string, at = use): T => pool[(seedHash(options.seed + salt) + at) % pool.length]!
    const angle = angles[i]!
    let framing = SHOT_ANGLES[angle].shot
    if (options.withBand && (kind === 'lift' || kind === 'peak')) framing += `, ${pick(BAND_CONTEXT, 'band')}`
    return {
      kind,
      purpose: PURPOSE[kind],
      angle,
      framing,
      movement: MOVES_FOR[angle] ?? pick(movements(kind, options.bpm), kind + ':movement'),
      // Uma luz por função em cada clipe: a cena muda junto com a música, sem piscar entre planos iguais.
      light: options.lightFromIdea || angle === 'backlight' ? '' : LIGHTS[seedHash(options.seed + 'light:' + kind) % LIGHTS.length]!,
    }
  })
}
