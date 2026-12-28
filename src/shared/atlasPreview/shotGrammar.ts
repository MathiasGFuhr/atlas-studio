/**
 * Gramática dos planos cantados: a parte da música define a função da cena, e a função define
 * ângulo, movimento e luz. A semente do projeto evita que dois clipes saiam iguais.
 * Todos os planos vão da cintura para cima, com a boca legível, porque viram LipSync.
 */
import { SHOT_ANGLES, type ShotAngle } from './shotAngles'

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
  intimate: ['left', 'long', 'profile', 'right'],
  turn: ['profile', 'right', 'long'],
  lift: ['medium', 'left', 'low', 'right'],
  peak: ['low', 'medium', 'long'],
  rest: ['long', 'profile', 'left'],
}

/** Nos momentos grandes o cantor aparece dentro da banda, não sozinho no vazio. */
const BAND_CONTEXT = ['band soft in the background behind the shoulders', 'one musician of the band softly visible beside them', 'band and stage lights in soft bokeh behind']

/** Câmera sempre em movimento e sempre à mesma distância: aproximar levava o vídeo a um close da boca. */
const CALM = ['Slow lateral drift', 'Slow floating Steadicam move', 'Very slow arc around the performer']
const STEADY = ['Subtle lateral slide', 'Short arc around the performer', 'Slow crane rise beside the performer']
const DRIVEN = ['Confident lateral slide', 'Confident arc around the performer', 'Confident crane rise beside the performer']
const PULSING = ['Living handheld with a clear rhythmic pulse', 'Quick lateral slide', 'Energetic arc around the performer']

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
  options: { seed: string; bpm: number | null; withBand: boolean; lightFromIdea: boolean },
): SingerShot[] {
  const uses = new Map<ShotFunction, number>()
  let previous: ShotAngle | undefined
  return beats.map((beat) => {
    const kind = TRIGGER_FUNCTION[beat.trigger ?? ''] ?? 'intimate'
    const use = uses.get(kind) ?? 0
    uses.set(kind, use + 1)
    const pick = <T,>(pool: readonly T[], salt: string, at = use): T => pool[(seedHash(options.seed + salt) + at) % pool.length]!
    const pool = beat.together ? ANGLES[kind].filter((a) => a !== 'profile') : ANGLES[kind]
    let angle = pick(pool, kind + ':framing')
    if (angle === previous) angle = pick(pool, kind + ':framing', use + 1)
    previous = angle
    let framing = SHOT_ANGLES[angle].shot
    if (options.withBand && (kind === 'lift' || kind === 'peak')) framing += `, ${pick(BAND_CONTEXT, 'band')}`
    return {
      kind,
      purpose: PURPOSE[kind],
      angle,
      framing,
      movement: pick(movements(kind, options.bpm), kind + ':movement'),
      // Uma luz por função em cada clipe: a cena muda junto com a música, sem piscar entre planos iguais.
      light: options.lightFromIdea ? '' : LIGHTS[seedHash(options.seed + 'light:' + kind) % LIGHTS.length]!,
    }
  })
}
