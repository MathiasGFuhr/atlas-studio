import {
  ABSOLUTE_MAX_SEGMENT_MS,
  ALL_SUBTYPES,
  IntelligentSegmentSchema,
  SEGMENT_TYPES,
  isBandSubtype,
  isVocalSubtype,
  maxSegmentSamples,
  sampleToMs,
  type IntelligentSegment,
  type MusicSegmentSubtype,
  type ValidationIssue,
  type ValidationResult,
} from './types'
import { resolveLipSyncRouting } from './lipSyncRouter'

/**
 * Motor de Validação Determinística (Seções 3, 15, 21 e 29).
 *
 * Autoridade final e absoluta sobre TODAS as restrições técnicas, independente do Antigravity
 * ou de edições manuais do usuário.
 *
 * Invariantes verificadas matematicamente em índices inteiros de samples:
 * 1. Ao menos 1 segmento para áudio válido.
 * 2. IDs únicos.
 * 3. Ordem estritamente cronológica.
 * 4. Primeiro segmento inicia exatamente no sample 0.
 * 5. Último segmento termina exatamente em `totalSamplesPerChannel`.
 * 6. Sem lacunas (`seg[i].startSample === seg[i-1].endSample`).
 * 7. Sem sobreposições (`seg[i].startSample >= seg[i-1].endSample`).
 * 8. Duração positiva (`endSample > startSample`).
 * 9. Nenhum segmento ultrapassa `maxSamples = floor(30_000 * sampleRate / 1000)` — ZERO tolerância acima de 30.000 ms!
 * 10. Consistência exata entre samples e milissegundos.
 * 11. Classificação, subclassificação e elegibilidade LipSync válidas e seguras.
 */

export interface ValidatorAudioContext {
  sampleRate: number
  totalSamplesPerChannel: number
  prepareLipSync?: boolean
}

export function validateSegmentsDeterministic(
  segments: IntelligentSegment[],
  audio: ValidatorAudioContext,
): ValidationResult {
  const errors: ValidationIssue[] = []
  const warnings: ValidationIssue[] = []
  const { sampleRate, totalSamplesPerChannel } = audio
  const maxSamples = maxSegmentSamples(sampleRate, ABSOLUTE_MAX_SEGMENT_MS)

  if (totalSamplesPerChannel <= 0 || sampleRate <= 0) {
    errors.push({
      code: 'INVALID_AUDIO_METADATA',
      severity: 'error',
      segmentId: null,
      message: 'Metadados de áudio inválidos (sampleRate ou totalSamplesPerChannel <= 0).',
    })
  }

  if (segments.length === 0 && totalSamplesPerChannel > 0) {
    errors.push({
      code: 'EMPTY_SEGMENTS',
      severity: 'error',
      segmentId: null,
      message: 'Nenhum segmento gerado para um áudio válido.',
    })
  }

  const seenIds = new Set<string>()
  let hasGaps = false
  let hasOverlaps = false
  let allWithinLimit = true
  let maxObservedDurationMs = 0
  let minObservedDurationMs = segments.length > 0 ? Number.POSITIVE_INFINITY : 0
  let forcedBoundaryCount = 0
  let reviewRequiredCount = 0
  let lipSyncEligibleCount = 0

  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i]!
    const parsed = IntelligentSegmentSchema.safeParse(seg)
    if (!parsed.success) {
      errors.push({
        code: 'SCHEMA_VIOLATION',
        severity: 'error',
        segmentId: seg?.id ?? null,
        message: `Segmento ${i + 1} viola o contrato estruturado.`,
      })
    }

    if (seenIds.has(seg.id)) {
      errors.push({
        code: 'DUPLICATE_SEGMENT_ID',
        severity: 'error',
        segmentId: seg.id,
        message: `ID duplicado: ${seg.id}.`,
      })
    }
    seenIds.add(seg.id)

    if (!Number.isInteger(seg.startSample) || !Number.isInteger(seg.endSample)) {
      errors.push({
        code: 'NON_INTEGER_SAMPLES',
        severity: 'error',
        segmentId: seg.id,
        message: `Segmento ${seg.index} possui índices de samples não inteiros.`,
      })
    }

    if (seg.startSample < 0 || seg.endSample > totalSamplesPerChannel) {
      errors.push({
        code: 'OUT_OF_BOUNDS',
        severity: 'error',
        segmentId: seg.id,
        message: `Segmento ${seg.index} extrapola os limites [0, ${totalSamplesPerChannel}] do áudio.`,
      })
    }

    const durSamples = seg.endSample - seg.startSample
    if (durSamples <= 0) {
      errors.push({
        code: 'NON_POSITIVE_DURATION',
        severity: 'error',
        segmentId: seg.id,
        message: `Segmento ${seg.index} tem duração não positiva (${durSamples} samples).`,
      })
    }

    const expectedStartMs = sampleToMs(seg.startSample, sampleRate)
    const expectedEndMs = sampleToMs(seg.endSample, sampleRate)
    const expectedDurMs = Math.max(0, expectedEndMs - expectedStartMs)
    const exactDurMs = (durSamples * 1000) / Math.max(1, sampleRate)

    if (durSamples > maxSamples || seg.durationMs > ABSOLUTE_MAX_SEGMENT_MS || exactDurMs > ABSOLUTE_MAX_SEGMENT_MS) {
      allWithinLimit = false
      errors.push({
        code: 'EXCEEDS_MAX_30S_LIMIT',
        severity: 'error',
        segmentId: seg.id,
        message: `Segmento ${seg.index} ultrapassa o limite absoluto de 30.000 ms (${Math.round(exactDurMs)} ms).`,
      })
    }

    if (
      Math.abs(seg.startMs - expectedStartMs) > 2 ||
      Math.abs(seg.endMs - expectedEndMs) > 2 ||
      Math.abs(seg.durationMs - expectedDurMs) > 2
    ) {
      errors.push({
        code: 'SAMPLE_MS_MISMATCH',
        severity: 'error',
        segmentId: seg.id,
        message: `Segmento ${seg.index} apresenta divergência entre índices de samples e timestamps em ms.`,
      })
    }

    if (i === 0 && seg.startSample !== 0) {
      hasGaps = true
      errors.push({
        code: 'FIRST_SEGMENT_NOT_AT_ZERO',
        severity: 'error',
        segmentId: seg.id,
        message: `Primeiro segmento começa no sample ${seg.startSample} em vez de 0.`,
      })
    }

    if (i > 0) {
      const prev = segments[i - 1]!
      if (seg.startSample < prev.endSample) {
        hasOverlaps = true
        errors.push({
          code: 'SEGMENT_OVERLAP',
          severity: 'error',
          segmentId: seg.id,
          message: `Sobreposição entre segmento ${prev.index} (fim=${prev.endSample}) e ${seg.index} (início=${seg.startSample}).`,
        })
      } else if (seg.startSample > prev.endSample) {
        hasGaps = true
        errors.push({
          code: 'SEGMENT_GAP',
          severity: 'error',
          segmentId: seg.id,
          message: `Lacuna de ${seg.startSample - prev.endSample} samples entre segmento ${prev.index} e ${seg.index}.`,
        })
      }
    }

    if (i === segments.length - 1 && seg.endSample !== totalSamplesPerChannel) {
      hasGaps = true
      errors.push({
        code: 'LAST_SEGMENT_INCOMPLETE',
        severity: 'error',
        segmentId: seg.id,
        message: `Último segmento termina no sample ${seg.endSample}, mas o áudio tem ${totalSamplesPerChannel} samples.`,
      })
    }

    if (!(SEGMENT_TYPES as readonly string[]).includes(seg.type)) {
      errors.push({
        code: 'INVALID_TYPE',
        severity: 'error',
        segmentId: seg.id,
        message: `Classificação inválida no segmento ${seg.index}.`,
      })
    }
    if (!(ALL_SUBTYPES as readonly string[]).includes(seg.subtype)) {
      errors.push({
        code: 'INVALID_SUBTYPE',
        severity: 'error',
        segmentId: seg.id,
        message: `Subclassificação inválida no segmento ${seg.index}.`,
      })
    } else if (
      (seg.type === 'VOCAL' && !isVocalSubtype(seg.subtype)) ||
      (seg.type === 'BAND' && !isBandSubtype(seg.subtype))
    ) {
      errors.push({
        code: 'TYPE_SUBTYPE_MISMATCH',
        severity: 'error',
        segmentId: seg.id,
        message: `Incompatibilidade entre tipo ${seg.type} e subtipo ${seg.subtype} no segmento ${seg.index}.`,
      })
    }

    // Segurança de LipSync: nunca permite encaminhamento automático para Banda, Coral isolado ou trecho ambíguo
    if (seg.lipSync.eligible) {
      if (seg.type === 'BAND' || seg.subtype === 'CHOIR_ONLY' || seg.subtype === 'BACKING_VOCALS' || seg.requiresReview) {
        errors.push({
          code: 'UNSAFE_LIPSYNC_ROUTING',
          severity: 'error',
          segmentId: seg.id,
          message: `Segmento ${seg.index} (${seg.type}/${seg.subtype}, review=${seg.requiresReview}) não pode ser elegível automaticamente para LipSync do cantor principal.`,
        })
      }
      lipSyncEligibleCount += 1
    }

    if (seg.forcedBoundary) {
      forcedBoundaryCount += 1
      warnings.push({
        code: 'FORCED_BOUNDARY',
        severity: 'warning',
        segmentId: seg.id,
        message: seg.forcedBoundaryReason || `Segmento ${seg.index} exigiu corte técnico pelo limite de 30s.`,
      })
    }
    if (seg.requiresReview) {
      reviewRequiredCount += 1
      warnings.push({
        code: 'REQUIRES_REVIEW',
        severity: 'warning',
        segmentId: seg.id,
        message: seg.reviewReasons[0] || `Segmento ${seg.index} sinalizado para revisão humana.`,
      })
    }

    if (seg.durationMs > maxObservedDurationMs) maxObservedDurationMs = seg.durationMs
    if (seg.durationMs < minObservedDurationMs) minObservedDurationMs = seg.durationMs
  }

  const fullCoverage =
    segments.length > 0 &&
    !hasGaps &&
    !hasOverlaps &&
    segments[0]!.startSample === 0 &&
    segments[segments.length - 1]!.endSample === totalSamplesPerChannel

  const status: ValidationResult['status'] =
    errors.length > 0 ? 'INVALID' : warnings.length > 0 ? 'VALID_WITH_WARNINGS' : 'VALID'

  return {
    status,
    fullCoverage,
    hasGaps,
    hasOverlaps,
    allSegmentsWithinLimit: allWithinLimit,
    maxObservedDurationMs,
    minObservedDurationMs: Number.isFinite(minObservedDurationMs) ? minObservedDurationMs : 0,
    forcedBoundaryCount,
    reviewRequiredCount,
    lipSyncEligibleCount,
    warnings,
    errors,
  }
}

/**
 * Corrige deterministicamente quaisquer violações (ex.: trechos > 30s, lacunas, sobreposições,
 * inconsistências de tipo/subtipo ou elegibilidade LipSync) e valida o resultado final.
 */
export function enforceAndValidateSegments(
  inputSegments: IntelligentSegment[],
  audio: ValidatorAudioContext,
  findLowestImpactSplitSample?: (startSample: number, endSample: number, maxSamples: number) => {
    splitSample: number
    reason: string
  },
): { segments: IntelligentSegment[]; validation: ValidationResult } {
  const { sampleRate, totalSamplesPerChannel } = audio
  const maxSamples = maxSegmentSamples(sampleRate, ABSOLUTE_MAX_SEGMENT_MS)

  if (totalSamplesPerChannel <= 0 || sampleRate <= 0) {
    return {
      segments: [],
      validation: validateSegmentsDeterministic([], audio),
    }
  }

  // 1) Ordena e recorta aos limites físicos do áudio
  let working = [...inputSegments]
    .filter((s) => Number.isFinite(s.startSample) && Number.isFinite(s.endSample))
    .map((s) => ({
      ...s,
      startSample: Math.max(0, Math.min(totalSamplesPerChannel, Math.round(s.startSample))),
      endSample: Math.max(0, Math.min(totalSamplesPerChannel, Math.round(s.endSample))),
    }))
    .filter((s) => s.endSample > s.startSample)
    .sort((a, b) => a.startSample - b.startSample || a.endSample - b.endSample)

  if (working.length === 0) {
    working = [
      {
        id: 'segment-001',
        index: 1,
        startSample: 0,
        endSample: totalSamplesPerChannel,
        startMs: 0,
        endMs: sampleToMs(totalSamplesPerChannel, sampleRate),
        durationMs: sampleToMs(totalSamplesPerChannel, sampleRate),
        type: 'BAND',
        subtype: 'UNKNOWN_INSTRUMENTAL',
        section: 'INSTRUMENTAL',
        label: 'Trecho 1 · Instrumental',
        lyrics: '',
        probableInstrument: null,
        confidence: {
          overall: 0.5,
          vocalPresence: 0,
          vocalAbsence: 1,
          instrumentalClassification: 0.5,
          lyricAlignment: null,
          soloIdentification: null,
          boundaryPrecision: 1,
          performerClassification: 0.5,
          calibratedAsProbability: false,
        },
        classificationEvidence: ['Cobertura integral garantida pelo validador determinístico'],
        boundaryEvidence: ['Limites exatos do arquivo original'],
        cutReason: 'Segmento único cobrindo o áudio integral.',
        requiresReview: false,
        reviewReasons: [],
        forcedBoundary: false,
        forcedBoundaryReason: null,
        manualOverride: false,
        autoClassificationSnapshot: null,
        lipSync: resolveLipSyncRouting({
          type: 'BAND',
          subtype: 'UNKNOWN_INSTRUMENTAL',
          requiresReview: false,
          prepareLipSync: audio.prepareLipSync,
        }),
      },
    ]
  }

  // 2) Elimina lacunas e sobreposições garantindo partição contínua [0, totalSamplesPerChannel]
  working[0]!.startSample = 0
  const contiguous: IntelligentSegment[] = [working[0]!]
  for (let i = 1; i < working.length; i += 1) {
    const prev = contiguous[contiguous.length - 1]!
    const cur = { ...working[i]! }
    cur.startSample = prev.endSample
    if (cur.endSample <= cur.startSample) continue
    contiguous.push(cur)
  }
  contiguous[contiguous.length - 1]!.endSample = totalSamplesPerChannel

  // 3) Divide deterministicamente qualquer segmento que ultrapasse maxSamples (30.000 ms exatos)
  const withinLimit: IntelligentSegment[] = []
  for (const seg of contiguous) {
    let cursor = seg.startSample
    let part = 0
    while (seg.endSample - cursor > maxSamples) {
      const remaining = seg.endSample - cursor
      const pieces = Math.ceil(remaining / maxSamples)
      const balancedTarget = Math.min(maxSamples, Math.floor(remaining / pieces))
      let splitSample = cursor + balancedTarget
      let splitReason = 'Corte obrigatório pelo limite absoluto de 30 segundos (ponto técnico de menor impacto).'
      if (findLowestImpactSplitSample) {
        const picked = findLowestImpactSplitSample(cursor, seg.endSample, maxSamples)
        if (picked.splitSample > cursor && picked.splitSample < seg.endSample && picked.splitSample - cursor <= maxSamples) {
          splitSample = Math.round(picked.splitSample)
          splitReason = picked.reason
        }
      }
      // Garantia absoluta de nunca ultrapassar maxSamples
      if (splitSample - cursor > maxSamples) splitSample = cursor + maxSamples
      if (splitSample <= cursor) splitSample = Math.min(seg.endSample, cursor + maxSamples)

      part += 1
      withinLimit.push({
        ...seg,
        startSample: cursor,
        endSample: splitSample,
        forcedBoundary: true,
        forcedBoundaryReason: splitReason,
        cutReason: `${seg.cutReason} (${splitReason})`.trim(),
        boundaryEvidence: [...(seg.boundaryEvidence ?? []), 'Divisão determinística pelo limite máximo de 30s'],
      })
      cursor = splitSample
      if (part > 1000) break
    }
    if (seg.endSample > cursor) {
      withinLimit.push({
        ...seg,
        startSample: cursor,
        endSample: seg.endSample,
      })
    }
  }

  // 4) Normaliza IDs únicos, índices, ms derivados de samples, consistência tipo/subtipo e LipSync seguro
  const finalSegments: IntelligentSegment[] = withinLimit.map((seg, idx) => {
    const startMs = sampleToMs(seg.startSample, sampleRate)
    const endMs = sampleToMs(seg.endSample, sampleRate)
    const durationMs = Math.max(1, endMs - startMs)
    let subtype: MusicSegmentSubtype = seg.subtype
    if (seg.type === 'VOCAL' && !isVocalSubtype(subtype)) subtype = 'UNKNOWN_VOCAL'
    if (seg.type === 'BAND' && !isBandSubtype(subtype)) subtype = 'UNKNOWN_INSTRUMENTAL'
    const requiresReview = Boolean(seg.requiresReview || subtype === 'UNKNOWN_VOCAL')
    const lipSync = resolveLipSyncRouting({
      type: seg.type,
      subtype,
      requiresReview,
      prepareLipSync: audio.prepareLipSync,
      performerConfidence: seg.confidence.performerClassification,
    })
    return {
      ...seg,
      id: `segment-${String(idx + 1).padStart(3, '0')}`,
      index: idx + 1,
      startMs,
      endMs,
      durationMs,
      subtype,
      requiresReview,
      lipSync,
    }
  })

  const validation = validateSegmentsDeterministic(finalSegments, audio)
  return { segments: finalSegments, validation }
}

/** Valida tentativa manual de unir dois segmentos adjacentes — nunca permite ultrapassar 30.000 ms! */
export function mergeAdjacentSegmentsValidated(
  segments: IntelligentSegment[],
  leftIndex: number,
  audio: ValidatorAudioContext,
): { ok: true; segments: IntelligentSegment[]; validation: ValidationResult } | { ok: false; error: string } {
  if (leftIndex < 0 || leftIndex >= segments.length - 1) {
    return { ok: false, error: 'Selecione um segmento que tenha um vizinho seguinte para unir.' }
  }
  const left = segments[leftIndex]!
  const right = segments[leftIndex + 1]!
  const maxSamples = maxSegmentSamples(audio.sampleRate, ABSOLUTE_MAX_SEGMENT_MS)
  const mergedSamples = right.endSample - left.startSample
  if (mergedSamples > maxSamples) {
    const mergedSec = (mergedSamples / audio.sampleRate).toFixed(1)
    return {
      ok: false,
      error: `Não é possível unir os trechos ${left.index} e ${right.index}: o resultado teria ${mergedSec}s, acima do limite máximo absoluto de 30s.`,
    }
  }

  const mergedType = left.type === 'VOCAL' || right.type === 'VOCAL' ? 'VOCAL' : 'BAND'
  const mergedSubtype = mergedType === left.type ? left.subtype : right.subtype
  const mergedLyrics = [left.lyrics.trim(), right.lyrics.trim()].filter(Boolean).join('\n')
  const merged: IntelligentSegment = {
    ...left,
    endSample: right.endSample,
    type: mergedType,
    subtype: mergedSubtype,
    lyrics: mergedLyrics,
    cutReason: `União manual dos trechos ${left.index} e ${right.index}.`,
    manualOverride: true,
    forcedBoundary: false,
    forcedBoundaryReason: null,
  }

  const next = [...segments.slice(0, leftIndex), merged, ...segments.slice(leftIndex + 2)]
  const { segments: validated, validation } = enforceAndValidateSegments(next, audio)
  return { ok: true, segments: validated, validation }
}

/** Divide um segmento manualmente no sample informado, passando pelo validador determinístico. */
export function splitSegmentValidated(
  segments: IntelligentSegment[],
  segmentId: string,
  splitSample: number,
  audio: ValidatorAudioContext,
): { ok: true; segments: IntelligentSegment[]; validation: ValidationResult } | { ok: false; error: string } {
  const idx = segments.findIndex((s) => s.id === segmentId)
  if (idx < 0) return { ok: false, error: 'Segmento não encontrado.' }
  const target = segments[idx]!
  const minSamples = Math.max(1, Math.round(audio.sampleRate * 0.25))
  const clamped = Math.round(splitSample)
  if (clamped <= target.startSample + minSamples || clamped >= target.endSample - minSamples) {
    return { ok: false, error: 'Posicione o indicador dentro do segmento (longe das bordas) para dividir.' }
  }
  const left: IntelligentSegment = {
    ...target,
    endSample: clamped,
    manualOverride: true,
    cutReason: `Divisão manual do trecho ${target.index} (parte 1).`,
  }
  const right: IntelligentSegment = {
    ...target,
    startSample: clamped,
    manualOverride: true,
    cutReason: `Divisão manual do trecho ${target.index} (parte 2).`,
  }
  const next = [...segments.slice(0, idx), left, right, ...segments.slice(idx + 1)]
  const { segments: validated, validation } = enforceAndValidateSegments(next, audio)
  return { ok: true, segments: validated, validation }
}
