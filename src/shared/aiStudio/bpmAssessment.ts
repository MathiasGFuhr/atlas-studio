/**
 * Avaliação honesta de andamento (BPM) separando estimativa do detector acústico,
 * possíveis leituras de meio-tempo / dobro-tempo e intenção declarada no Style.
 *
 * Regras (P03 · Seção 9):
 * - Nunca substituir silenciosamente o BPM medido pelo BPM do Style.
 * - Nunca apresentar 133,9 BPM (ou qualquer estimativa com ambiguidade métrica) como certeza absoluta.
 */

export type AiStudioBpmConfidence = 'high' | 'medium' | 'ambiguous_tempo' | 'style_only' | 'unknown'

export type AiStudioBpmStatus =
  | 'aligned_with_style'
  | 'ambiguous_half_double_time'
  | 'measured_diverges_from_style'
  | 'measured_single'
  | 'style_only'
  | 'unknown'

export interface AiStudioBpmAssessment {
  estimatedBpm: number | null
  halfTimeCandidateBpm: number | null
  doubleTimeCandidateBpm: number | null
  styleDeclaredBpm: number | null
  status: AiStudioBpmStatus
  confidence: AiStudioBpmConfidence
  /** Rótulo principal honesto para a UI (ex.: "~67 / 133,9 BPM" quando ambíguo). */
  displayValue: string
  /** Subtítulo curto para a métrica na UI. */
  displayHint: string
  /** Explicação completa preservada para revisão humana e para o Editor. */
  summaryNote: string
}

export function parseStyleDeclaredBpm(text: string | null | undefined): number | null {
  if (!text) return null
  const match = /\b(\d{2,3}(?:[.,]\d)?)\s*bpm\b/i.exec(text)
  if (!match) return null
  const n = Number(match[1]!.replace(',', '.'))
  return Number.isFinite(n) && n >= 40 && n <= 240 ? Number(n.toFixed(1)) : null
}

function fmtBpm(v: number): string {
  return Number.isInteger(v) ? String(v) : v.toFixed(1).replace('.', ',')
}

export function buildBpmAssessment(input: {
  estimatedBpm?: number | null
  sunoStyle?: string | null
  userCreativeNotes?: string | null
}): AiStudioBpmAssessment {
  const est =
    typeof input.estimatedBpm === 'number' && Number.isFinite(input.estimatedBpm) && input.estimatedBpm > 0
      ? Number(input.estimatedBpm.toFixed(1))
      : null
  const styleBpm =
    parseStyleDeclaredBpm(input.sunoStyle) ?? parseStyleDeclaredBpm(input.userCreativeNotes)

  const halfTime = est != null && est >= 115 ? Number((est / 2).toFixed(1)) : null
  const doubleTime = est != null && est <= 85 ? Number((est * 2).toFixed(1)) : null

  if (est == null && styleBpm == null) {
    return {
      estimatedBpm: null,
      halfTimeCandidateBpm: null,
      doubleTimeCandidateBpm: null,
      styleDeclaredBpm: null,
      status: 'unknown',
      confidence: 'unknown',
      displayValue: '—',
      displayHint: 'Andamento não determinado',
      summaryNote: 'Nenhuma medição acústica de BPM disponível e nenhum BPM informado no Style.',
    }
  }

  if (est == null && styleBpm != null) {
    return {
      estimatedBpm: null,
      halfTimeCandidateBpm: null,
      doubleTimeCandidateBpm: styleBpm <= 85 ? Number((styleBpm * 2).toFixed(1)) : null,
      styleDeclaredBpm: styleBpm,
      status: 'style_only',
      confidence: 'style_only',
      displayValue: `${fmtBpm(styleBpm)} BPM`,
      displayHint: 'Declarado no Style (não medido)',
      summaryNote: `BPM informado no Style (${fmtBpm(styleBpm)} BPM); sem medição acústica confirmada.`,
    }
  }

  // Caso clássico de ambiguidade meio-tempo / dobro-tempo (ex.: detector 133,9 BPM, meio-tempo ~67 BPM, Style 72 BPM)
  const halfCloseToStyle =
    halfTime != null && styleBpm != null && Math.abs(halfTime - styleBpm) <= Math.max(8, styleBpm * 0.14)
  const doubleCloseToStyle =
    doubleTime != null && styleBpm != null && Math.abs(doubleTime - styleBpm) <= Math.max(12, styleBpm * 0.14)
  const directCloseToStyle =
    est != null && styleBpm != null && Math.abs(est - styleBpm) <= Math.max(5, styleBpm * 0.08)

  if (halfCloseToStyle && halfTime != null && est != null && styleBpm != null) {
    return {
      estimatedBpm: est,
      halfTimeCandidateBpm: halfTime,
      doubleTimeCandidateBpm: null,
      styleDeclaredBpm: styleBpm,
      status: 'ambiguous_half_double_time',
      confidence: 'ambiguous_tempo',
      displayValue: `~${fmtBpm(halfTime)} / ${fmtBpm(est)} BPM`,
      displayHint: `Ambíguo · Style ${fmtBpm(styleBpm)} BPM`,
      summaryNote: `Detector acústico estimou ${fmtBpm(est)} BPM (possível dobro-tempo); meio-tempo equivalente em ~${fmtBpm(halfTime)} BPM; Style declara ${fmtBpm(styleBpm)} BPM. Não tratar ${fmtBpm(est)} BPM nem ${fmtBpm(styleBpm)} BPM como certeza absoluta sem conferência rítmica.`,
    }
  }

  if (doubleCloseToStyle && doubleTime != null && est != null && styleBpm != null) {
    return {
      estimatedBpm: est,
      halfTimeCandidateBpm: null,
      doubleTimeCandidateBpm: doubleTime,
      styleDeclaredBpm: styleBpm,
      status: 'ambiguous_half_double_time',
      confidence: 'ambiguous_tempo',
      displayValue: `${fmtBpm(est)} / ~${fmtBpm(doubleTime)} BPM`,
      displayHint: `Ambíguo · Style ${fmtBpm(styleBpm)} BPM`,
      summaryNote: `Detector acústico estimou ${fmtBpm(est)} BPM (possível meio-tempo); dobro-tempo equivalente em ~${fmtBpm(doubleTime)} BPM; Style declara ${fmtBpm(styleBpm)} BPM.`,
    }
  }

  if (directCloseToStyle && est != null && styleBpm != null) {
    return {
      estimatedBpm: est,
      halfTimeCandidateBpm: halfTime,
      doubleTimeCandidateBpm: doubleTime,
      styleDeclaredBpm: styleBpm,
      status: 'aligned_with_style',
      confidence: 'high',
      displayValue: `${fmtBpm(est)} BPM`,
      displayHint: `Medido · Style ${fmtBpm(styleBpm)} BPM`,
      summaryNote: `BPM medido (${fmtBpm(est)} BPM) coerente com a intenção do Style (${fmtBpm(styleBpm)} BPM).`,
    }
  }

  if (est != null && halfTime != null) {
    return {
      estimatedBpm: est,
      halfTimeCandidateBpm: halfTime,
      doubleTimeCandidateBpm: null,
      styleDeclaredBpm: styleBpm,
      status: 'ambiguous_half_double_time',
      confidence: 'ambiguous_tempo',
      displayValue: `${fmtBpm(est)} BPM (~${fmtBpm(halfTime)})`,
      displayHint:
        styleBpm != null
          ? `Possível meio-tempo · Style ${fmtBpm(styleBpm)}`
          : `Possível meio-tempo (~${fmtBpm(halfTime)} BPM)`,
      summaryNote:
        styleBpm != null
          ? `Detector acústico estimou ${fmtBpm(est)} BPM (meio-tempo ~${fmtBpm(halfTime)} BPM); Style declara ${fmtBpm(styleBpm)} BPM.`
          : `Detector acústico estimou ${fmtBpm(est)} BPM, sujeito a leitura de meio-tempo em ~${fmtBpm(halfTime)} BPM.`,
    }
  }

  if (est != null && styleBpm != null) {
    return {
      estimatedBpm: est,
      halfTimeCandidateBpm: halfTime,
      doubleTimeCandidateBpm: doubleTime,
      styleDeclaredBpm: styleBpm,
      status: 'measured_diverges_from_style',
      confidence: 'medium',
      displayValue: `${fmtBpm(est)} BPM`,
      displayHint: `Medido · Style ${fmtBpm(styleBpm)} BPM`,
      summaryNote: `Detector acústico estimou ${fmtBpm(est)} BPM, divergindo da intenção informada no Style (${fmtBpm(styleBpm)} BPM).`,
    }
  }

  return {
    estimatedBpm: est,
    halfTimeCandidateBpm: halfTime,
    doubleTimeCandidateBpm: doubleTime,
    styleDeclaredBpm: null,
    status: 'measured_single',
    confidence: 'medium',
    displayValue: `${fmtBpm(est!)} BPM`,
    displayHint:
      doubleTime != null ? `Estimado (dobro ~${fmtBpm(doubleTime)})` : 'Estimado no áudio',
    summaryNote: `Detector acústico estimou ${fmtBpm(est!)} BPM.`,
  }
}
