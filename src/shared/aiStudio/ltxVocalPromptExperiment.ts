/**
 * Experimento controlado de prompts de performance LTX-2.5 (seção 7 do Atlas LipSync QC).
 *
 * NÃO está ligado à produção. Gera as variantes A/B/C para um teste com a MESMA imagem, seed e áudio, cujo
 * resultado é medido pelo Atlas LipSync QC. A letra só entra em produção (variante C) se o teste provar benefício;
 * as regras atuais do storyboard continuam proibindo a letra no `ltxPrompt`. Flow, Veo e cenas instrumentais
 * não são afetados.
 *
 * O prompt atual é preservado no início (mantém a trava de identidade do cantor, que precisa vir primeiro).
 */

export type LtxDeliveryKind = 'singing' | 'speech' | 'vocalise' | 'duet' | 'instrumental'

export type LtxVocalPromptVariantId = 'A_current' | 'B_performance_specialized' | 'C_specialized_with_lyrics'

export interface VocalInterval {
  startSec: number
  endSec: number
}

export interface LtxVocalPromptExperimentInput {
  currentPrompt: string
  deliveryKind: LtxDeliveryKind
  /** Intervalos de voz na linha do tempo do vídeo gerado (0 = início do WAV de geração). */
  vocalIntervals: VocalInterval[]
  sceneDurationSec: number
  lyricExcerpt?: string | null
  /** Dueto: quem canta nesta cena (o outro permanece com a boca em repouso). */
  leadPerformerName?: string | null
  partnerPerformerName?: string | null
}

export interface LtxVocalPromptVariant {
  id: LtxVocalPromptVariantId
  prompt: string
  /** Bloco acrescentado ao prompt atual (vazio na variante A). */
  addedBlock: string
}

/** Frases genéricas de articulação que diluem a instrução de canto (auditoria de "Abba, Pai"). */
const GENERIC_ARTICULATION = [
  /\b[A-Z][a-z]+'s lips articulate naturally( with [^,.;]+)?[,;]?\s*/g,
  /\blips articulate naturally( with [^,.;]+)?[,;]?\s*/gi,
]

function fmt(sec: number): string {
  return `${(Math.round(sec * 10) / 10).toFixed(1)}s`
}

export function describeVocalTimeline(intervals: VocalInterval[], durationSec: number): { phrases: string; pauses: string } {
  const sorted = [...intervals].filter((i) => i.endSec > i.startSec).sort((a, b) => a.startSec - b.startSec)
  const phrases = sorted.map((i) => `${fmt(i.startSec)}–${fmt(i.endSec)}`).join(', ')
  const gaps: string[] = []
  let cursor = 0
  for (const i of sorted) {
    if (i.startSec - cursor >= 0.4) gaps.push(`${fmt(cursor)}–${fmt(i.startSec)}`)
    cursor = Math.max(cursor, i.endSec)
  }
  if (durationSec - cursor >= 0.4) gaps.push(`${fmt(cursor)}–${fmt(durationSec)}`)
  return { phrases, pauses: gaps.join(', ') }
}

function sanitizeLyric(lyric: string): string {
  return lyric.replace(/[[\]{}"]/g, '').replace(/\s*\/\s*/g, ' / ').replace(/\s+/g, ' ').trim()
}

export function buildPerformanceBlock(input: LtxVocalPromptExperimentInput, withLyrics: boolean): string {
  const { phrases, pauses } = describeVocalTimeline(input.vocalIntervals, input.sceneDurationSec)
  const pauseLine = pauses ? ` During the vocal rests at ${pauses} his lips settle closed and he breathes in visibly.` : ''
  const lyric = withLyrics && input.lyricExcerpt?.trim() ? sanitizeLyric(input.lyricExcerpt) : ''
  switch (input.deliveryKind) {
    case 'singing':
      return [
        `Vocal performance comes first: he is actively singing the lead vocal on camera during ${phrases || 'the whole shot'}, mouth clearly opening and closing on every syllable in exact time with the audio.`,
        'Jaw drops and lips round on open vowels, lips press together on m, b and p, teeth and tongue are visible on bright vowels; sustained notes hold an open, steady mouth shape with natural vibrato in the throat and jaw.',
        pauseLine.trim(),
        lyric ? `The words he sings are: ${lyric}.` : '',
        'Head and shoulders move with the phrasing, but the mouth never stays shut while the voice is sounding.',
      ]
        .filter(Boolean)
        .join(' ')
    case 'speech':
      return [
        `He is speaking the line on camera during ${phrases || 'the whole shot'}, with conversational lip and jaw movement precisely matched to each syllable of the audio.`,
        pauseLine.trim(),
        lyric ? `The words he says are: ${lyric}.` : '',
      ]
        .filter(Boolean)
        .join(' ')
    case 'vocalise':
      return [
        `He sings a wordless vocalise (oh / ah melisma) during ${phrases || 'the whole shot'}: mouth open in a rounded vowel shape that widens and narrows with each pitch change, jaw following the melodic runs.`,
        pauseLine.trim(),
      ]
        .filter(Boolean)
        .join(' ')
    case 'duet': {
      const lead = input.leadPerformerName?.trim() || 'the lead singer'
      const partner = input.partnerPerformerName?.trim() || 'the other singer'
      return [
        `${lead} is the one singing during ${phrases || 'the whole shot'}, mouth articulating every syllable in exact time with the audio; ${partner} listens with lips closed and only reacts with expression.`,
        pauseLine.trim(),
        lyric ? `The words ${lead} sings are: ${lyric}.` : '',
      ]
        .filter(Boolean)
        .join(' ')
    }
    case 'instrumental':
      return 'No one sings in this shot: every performer keeps the mouth closed and relaxed; the motion is in the hands, arms and instrument, locked to the rhythm of the audio.'
  }
}

export function buildLtxVocalPromptVariants(input: LtxVocalPromptExperimentInput): LtxVocalPromptVariant[] {
  const base = input.currentPrompt.trim()
  let cleaned = base
  for (const rx of GENERIC_ARTICULATION) cleaned = cleaned.replace(rx, '')
  cleaned = cleaned.replace(/\s{2,}/g, ' ').trim()
  const b = buildPerformanceBlock(input, false)
  const c = buildPerformanceBlock(input, true)
  const variants: LtxVocalPromptVariant[] = [
    { id: 'A_current', prompt: base, addedBlock: '' },
    { id: 'B_performance_specialized', prompt: `${cleaned} ${b}`.trim(), addedBlock: b },
  ]
  // Letra só faz sentido onde há voz cantada/falada; nunca em instrumental.
  if (input.deliveryKind !== 'instrumental' && input.deliveryKind !== 'vocalise' && input.lyricExcerpt?.trim()) {
    variants.push({ id: 'C_specialized_with_lyrics', prompt: `${cleaned} ${c}`.trim(), addedBlock: c })
  }
  return variants
}
