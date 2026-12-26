/**
 * Gramática dos planos cantados: a parte da música define a função da cena, e a função define
 * enquadramento, movimento e luz. A semente do projeto evita que dois clipes saiam iguais.
 * Todos os planos mantêm rosto e boca de perto, porque viram LipSync.
 */
export type ShotFunction = 'intimate' | 'turn' | 'lift' | 'peak' | 'rest'
export interface ShotBeat { trigger?: string | null }
export interface SingerShot { kind: ShotFunction; purpose: string; framing: string; movement: string; light: string }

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

const FRAMINGS: Record<ShotFunction, string[]> = {
  intimate: [
    '85mm close-up of the face at eye level',
    '70mm chest-up close-up, shoulders relaxed',
    '75mm three-quarter close portrait',
    '100mm tight close-up of eyes and mouth, microphone below the chin',
  ],
  turn: [
    'near-profile 85mm close-up, mouth clearly readable against the background',
    '75mm close-up slightly over the microphone, eyes lifting to the lens',
    'three-quarter 65mm chest-up with strong foreground depth',
  ],
  lift: [
    '50mm chest-up from slightly below, open posture',
    '65mm medium close-up, chest-up, hands alive at the edge of frame',
    'three-quarter 50mm chest-up with the depth of the set behind',
  ],
  peak: [
    'low-angle 40mm chest-up, head lifted, full voice',
    '85mm extreme close-up of the face at full intensity',
    'three-quarter low 50mm chest-up leaning into the microphone',
  ],
  rest: [
    '85mm still close-up, eyes softening',
    '70mm chest-up close-up with generous air above',
    'profile 75mm close-up held quietly',
  ],
}

/** Nos momentos grandes o cantor aparece dentro da banda, não sozinho no vazio. */
const BAND_CONTEXT = ['band soft in the background behind the shoulders', 'one musician of the band softly visible beside them', 'band and stage lights in soft bokeh behind']

const CALM = ['Gentle camera hold', 'Very slow dolly-in', 'Slow lateral drift']
const STEADY = ['Subtle lateral slide', 'Slow dolly-in', 'Soft rack focus from the microphone to the eyes']
const DRIVEN = ['Confident push-in', 'Short arc staying in front of the face', 'Steady rise from chin level to eye level']
const PULSING = ['Living handheld with a clear rhythmic pulse', 'Fast decisive push-in', 'Energetic arc staying in front of the face']

const LIGHTS = [
  'warm practical backlight tracing the hair',
  'soft side key with gentle shadow on the far cheek',
  'cool ambient fill against a warm rim light',
  'low golden frontal glow',
  'hard top light with deep, clean shadows',
]

function hash(text: string): number {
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
  let previous = ''
  return beats.map((beat) => {
    const kind = TRIGGER_FUNCTION[beat.trigger ?? ''] ?? 'intimate'
    const use = uses.get(kind) ?? 0
    uses.set(kind, use + 1)
    const pick = <T,>(pool: readonly T[], salt: string, at = use): T => pool[(hash(options.seed + salt) + at) % pool.length]!
    const pool = FRAMINGS[kind]
    let framing = pick(pool, kind + ':framing')
    if (options.withBand && (kind === 'lift' || kind === 'peak')) framing += `, ${pick(BAND_CONTEXT, 'band')}`
    if (framing === previous) framing = pick(pool, kind + ':framing', use + 1)
    previous = framing
    return {
      kind,
      purpose: PURPOSE[kind],
      framing,
      movement: pick(movements(kind, options.bpm), kind + ':movement'),
      // Uma luz por função em cada clipe: a cena muda junto com a música, sem piscar entre planos iguais.
      light: options.lightFromIdea ? '' : LIGHTS[hash(options.seed + 'light:' + kind) % LIGHTS.length]!,
    }
  })
}
