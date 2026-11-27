import {
  ABSOLUTE_MAX_SEGMENT_MS,
  SUBTYPE_LABELS_PT,
  maxSegmentSamples,
  msToSample,
  sampleToMs,
  secToSample,
  type IntelligentSegment,
  type MusicAnalysisConfig,
  type MusicSegmentSubtype,
  type MusicSegmentType,
  type SegmentConfidence,
  type ValidationResult,
} from './types'
import type { AcousticAnalysisSnapshot, VocalActivityRegion } from './acousticEngine'
import type { VocalAlignmentResult } from './lyricAlignmentEngine'
import type { AntigravitySegmentProposal } from './musicalIntelligencePrompt'
import { resolveLipSyncRouting } from './lipSyncRouter'
import { enforceAndValidateSegments } from './deterministicValidator'

/**
 * Otimizador Profissional de Segmentação Dinâmica por Programação Dinâmica (Seções 3, 14, 15, 16
 * e Diretriz de Segmentação Dinâmica e Ritmo Audiovisual).
 *
 * Princípios centrais:
 * - Opera em índices inteiros de samples (`startSample`, `endSample`).
 * - NUNCA ultrapassa `maxSamples` (30.000 ms exatos).
 * - NÃO força cortes uniformes de 25s: permite organicamente cenas de 7s, 10s, 12s, 15s, 18s, 20s, 25s até 30s,
 *   seguindo estrutura musical, finais de frase, entradas/saídas de banda, solos e transições.
 * - `targetDurationMs` (padrão 25.000 ms) funciona apenas como âncora flexível para blocos longos contínuos.
 * - Respeita integralmente a hierarquia de decisão da Seção 15 e cada flag de `MusicAnalysisConfig`.
 */

export type CandidateSource =
  | 'audio_start'
  | 'audio_end'
  | 'vocal_entry'
  | 'vocal_exit'
  | 'phrase_boundary'
  | 'word_boundary'
  | 'breath_pause'
  | 'silence_valley'
  | 'structural_transition'
  | 'downbeat'
  | 'solo_boundary'
  | 'antigravity_proposal'
  | 'manual_lock'
  | 'technical_fallback'

export interface CandidateBoundary {
  sample: number
  timeMs: number
  sources: CandidateSource[]
  strength: number
  note: string
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0))
}

function round3(v: number): number {
  return Math.round(v * 1000) / 1000
}

/** Constrói o grafo de candidatos a partir de todas as evidências acústicas, linguísticas e editoriais. */
export function collectCandidateBoundaries(input: {
  acoustic: AcousticAnalysisSnapshot
  alignment: VocalAlignmentResult
  config: MusicAnalysisConfig
  aiProposals?: AntigravitySegmentProposal[] | null
  lockedBoundarySamples?: number[]
}): CandidateBoundary[] {
  const { acoustic, alignment, config, aiProposals, lockedBoundarySamples } = input
  const sr = acoustic.sampleRate
  const total = acoustic.totalSamplesPerChannel
  if (total <= 0 || sr <= 0) return []

  const raw: Array<{ sample: number; source: CandidateSource; strength: number; note: string }> = [
    { sample: 0, source: 'audio_start', strength: 1, note: 'Início do áudio' },
    { sample: total, source: 'audio_end', strength: 1, note: 'Fim do áudio' },
  ]

  // 1) Fronteiras canto × banda e solos (evidência de mais alta prioridade quando habilitada)
  if (config.separateVocalAndInstrumental) {
    for (let i = 1; i < acoustic.regions.length; i += 1) {
      const prev = acoustic.regions[i - 1]!
      const cur = acoustic.regions[i]!
      const isSoloEdge = config.detectSolos && (prev.soloScore >= 0.45 || cur.soloScore >= 0.45)
      raw.push({
        sample: cur.startSample,
        source: isSoloEdge ? 'solo_boundary' : cur.type === 'VOCAL' ? 'vocal_entry' : 'vocal_exit',
        strength: 0.98,
        note: isSoloEdge
          ? 'Fronteira de solo instrumental'
          : cur.type === 'VOCAL'
            ? 'Entrada vocal após trecho instrumental'
            : 'Saída vocal / início de trecho da banda',
      })
    }
  }

  // 2) Fronteiras de frases alinhadas (e pausas entre frases)
  for (let i = 0; i < alignment.phrases.length; i += 1) {
    const p = alignment.phrases[i]!
    const next = alignment.phrases[i + 1]
    if (next) {
      const gapSamples = next.startSample - p.endSample
      const gapMs = sampleToMs(Math.max(0, gapSamples), sr)
      if (gapMs >= 40) {
        const mid = Math.round(p.endSample + gapSamples * 0.5)
        const strength = clamp01(0.55 + Math.min(0.4, gapMs / 1800))
        raw.push({
          sample: mid,
          source: 'phrase_boundary',
          strength,
          note: `Final natural de frase (pausa ${gapMs}ms)`,
        })
      } else {
        raw.push({
          sample: p.endSample,
          source: 'phrase_boundary',
          strength: 0.52,
          note: 'Transição direta entre duas frases',
        })
      }
    } else if (p.endSample < total - Math.round(sr * 0.25)) {
      raw.push({
        sample: Math.min(total, p.endSample + Math.round(sr * 0.12)),
        source: 'phrase_boundary',
        strength: 0.9,
        note: 'Fim da última frase cantada',
      })
    }
    if (i === 0 && p.startSample > Math.round(sr * 0.25)) {
      raw.push({
        sample: Math.max(0, p.startSample - Math.round(sr * 0.12)),
        source: 'phrase_boundary',
        strength: 0.9,
        note: 'Início da primeira frase cantada',
      })
    }
  }

  // 3) Finais de palavras (candidatos secundários usados apenas quando necessário para evitar cortar palavra em frase > 30s)
  for (let i = 0; i < alignment.words.length - 1; i += 1) {
    const w = alignment.words[i]!
    const nextW = alignment.words[i + 1]!
    const gap = nextW.startSample - w.endSample
    if (gap >= Math.round(sr * 0.08)) {
      raw.push({
        sample: Math.round(w.endSample + gap * 0.5),
        source: 'word_boundary',
        strength: 0.36,
        note: `Fim de palavra ("${w.word}")`,
      })
    }
  }

  // 4) Respirações internas e vales de silêncio
  for (const b of acoustic.breathPauses) {
    raw.push({
      sample: Math.round((b.startSample + b.endSample) / 2),
      source: 'breath_pause',
      strength: clamp01(0.48 + b.durationMs / 4000),
      note: `Pausa respiratória (${b.durationMs}ms)`,
    })
  }
  for (const s of acoustic.silences) {
    raw.push({
      sample: Math.round((s.startSample + s.endSample) / 2),
      source: 'silence_valley',
      strength: 0.85,
      note: 'Vale de silêncio acústico',
    })
  }

  // 5) Transições estruturais e downbeats (quando habilitados)
  if (config.respectMusicalTransitions) {
    for (const t of acoustic.transitions) {
      raw.push({
        sample: t.sample,
        source: 'structural_transition',
        strength: clamp01(0.5 + t.novelty * 0.45),
        note: t.reason,
      })
    }
    for (const db of acoustic.downbeats) {
      raw.push({
        sample: db.sample,
        source: 'downbeat',
        strength: clamp01(0.32 + db.strength * 0.3),
        note: 'Tempo forte (downbeat)',
      })
    }
  }

  // 6) Propostas editoriais do Antigravity (peso editorial forte, ainda sujeito à validação determinística)
  if (aiProposals && aiProposals.length > 0) {
    for (const prop of aiProposals) {
      const s = msToSample(prop.startMs, sr, total)
      const e = msToSample(prop.endMs, sr, total)
      if (s > 0 && s < total) {
        raw.push({
          sample: s,
          source: 'antigravity_proposal',
          strength: 0.88,
          note: `Fronteira sugerida pelo Antigravity (${prop.section})`,
        })
      }
      if (e > 0 && e < total) {
        raw.push({
          sample: e,
          source: 'antigravity_proposal',
          strength: 0.88,
          note: `Fim sugerido pelo Antigravity (${prop.section})`,
        })
      }
    }
  }

  // 7) Fronteiras travadas por edições manuais do usuário
  for (const locked of lockedBoundarySamples ?? []) {
    if (locked > 0 && locked < total) {
      raw.push({
        sample: Math.round(locked),
        source: 'manual_lock',
        strength: 1,
        note: 'Fronteira preservada de edição manual do usuário',
      })
    }
  }

  // Agrupa candidatos muito próximos (< 220 ms) preservando todas as fontes e a melhor posição
  const mergeRadiusSamples = Math.round(sr * 0.22)
  const sorted = raw
    .filter((c) => Number.isFinite(c.sample) && c.sample >= 0 && c.sample <= total)
    .sort((a, b) => a.sample - b.sample || b.strength - a.strength)

  const merged: CandidateBoundary[] = []
  for (const item of sorted) {
    const prev = merged[merged.length - 1]
    const mustKeepSeparate =
      item.sample === 0 ||
      item.sample === total ||
      item.source === 'manual_lock' ||
      (prev && (prev.sample === 0 || prev.sample === total || prev.sources.includes('manual_lock')))
    if (prev && !mustKeepSeparate && Math.abs(item.sample - prev.sample) <= mergeRadiusSamples) {
      if (!prev.sources.includes(item.source)) prev.sources.push(item.source)
      if (item.strength > prev.strength) {
        prev.sample = item.sample
        prev.timeMs = sampleToMs(item.sample, sr)
        prev.strength = item.strength
        prev.note = item.note
      }
      continue
    }
    merged.push({
      sample: item.sample,
      timeMs: sampleToMs(item.sample, sr),
      sources: [item.source],
      strength: round3(item.strength),
      note: item.note,
    })
  }

  // 8) Garantia de factibilidade técnica: se houver qualquer vão > 22s sem candidato, insere vales RMS de menor impacto
  const maxSafeGap = Math.round(sr * 22)
  const withFallbacks: CandidateBoundary[] = [merged[0]!]
  for (let i = 1; i < merged.length; i += 1) {
    const prev = withFallbacks[withFallbacks.length - 1]!
    const cur = merged[i]!
    const gap = cur.sample - prev.sample
    if (gap > maxSafeGap) {
      const steps = Math.ceil(gap / Math.round(sr * 18))
      const stepSamples = Math.floor(gap / steps)
      for (let k = 1; k < steps; k += 1) {
        const center = prev.sample + stepSamples * k
        const bestSample = findLowestEnergySampleNear(acoustic, center, Math.round(sr * 2.5))
        if (bestSample > withFallbacks[withFallbacks.length - 1]!.sample + Math.round(sr * 1) && bestSample < cur.sample - Math.round(sr * 1)) {
          withFallbacks.push({
            sample: bestSample,
            timeMs: sampleToMs(bestSample, sr),
            sources: ['technical_fallback'],
            strength: 0.15,
            note: 'Ponto técnico de menor energia acústica (garantia do limite de 30s)',
          })
        }
      }
    }
    withFallbacks.push(cur)
  }

  return withFallbacks
}

function findLowestEnergySampleNear(
  acoustic: AcousticAnalysisSnapshot,
  centerSample: number,
  radiusSamples: number,
): number {
  const sr = acoustic.sampleRate
  const hopSec = acoustic.frameDurationSec || 0.023
  const loSample = Math.max(0, centerSample - radiusSamples)
  const hiSample = Math.min(acoustic.totalSamplesPerChannel, centerSample + radiusSamples)
  if (acoustic.rmsEnvelope.length === 0) return centerSample

  const loFrame = Math.max(0, Math.floor((loSample / sr) / hopSec))
  const hiFrame = Math.min(acoustic.rmsEnvelope.length - 1, Math.ceil((hiSample / sr) / hopSec))
  let bestFrame = Math.round(((centerSample / sr) / hopSec))
  let bestCost = Number.POSITIVE_INFINITY

  for (let f = loFrame; f <= hiFrame; f += 1) {
    const rms = acoustic.rmsEnvelope[f] ?? 0
    const harm = acoustic.harmonicityCurve[f] ?? 0
    // Evita cortar em pico de energia ou nota sustentada (alta harmonicidade)
    const cost = rms * 2 + harm * 0.4
    if (cost < bestCost) {
      bestCost = cost
      bestFrame = f
    }
  }
  return Math.max(loSample, Math.min(hiSample, secToSample(bestFrame * hopSec, sr, acoustic.totalSamplesPerChannel)))
}

function insideAnyWord(sample: number, alignment: VocalAlignmentResult, marginSamples: number): boolean {
  return alignment.words.some((w) => sample > w.startSample + marginSamples && sample < w.endSample - marginSamples)
}

function insideAnyPhrase(sample: number, alignment: VocalAlignmentResult, marginSamples: number): boolean {
  return alignment.phrases.some((p) => sample > p.startSample + marginSamples && sample < p.endSample - marginSamples)
}

function insideAnySustainedNote(sample: number, acoustic: AcousticAnalysisSnapshot, marginSamples: number): boolean {
  return acoustic.sustainedNotes.some((n) => sample > n.startSample + marginSamples && sample < n.endSample - marginSamples)
}

function insideAnySolo(sample: number, acoustic: AcousticAnalysisSnapshot, marginSamples: number): boolean {
  return acoustic.regions.some(
    (r) => r.soloScore >= 0.45 && sample > r.startSample + marginSamples && sample < r.endSample - marginSamples,
  )
}

function vocalAndBandSamplesInSpan(
  startSample: number,
  endSample: number,
  regions: VocalActivityRegion[],
): { vocalSamples: number; bandSamples: number; dominantRegion: VocalActivityRegion | null } {
  let vocalSamples = 0
  let bandSamples = 0
  let dominantRegion: VocalActivityRegion | null = null
  let bestOverlap = -1
  for (const r of regions) {
    const overlap = Math.min(endSample, r.endSample) - Math.max(startSample, r.startSample)
    if (overlap <= 0) continue
    if (r.type === 'VOCAL') vocalSamples += overlap
    else bandSamples += overlap
    if (overlap > bestOverlap) {
      bestOverlap = overlap
      dominantRegion = r
    }
  }
  return { vocalSamples, bandSamples, dominantRegion }
}

/**
 * Executa a otimização por Programação Dinâmica escolhendo a sequência ótima de fronteiras
 * dentro do limite absoluto de 30.000 ms, respeitando ritmo audiovisual dinâmico (não uniforme!).
 */
export function optimizeSegmentation(input: {
  acoustic: AcousticAnalysisSnapshot
  alignment: VocalAlignmentResult
  config: MusicAnalysisConfig
  aiProposals?: AntigravitySegmentProposal[] | null
  existingManualSegments?: IntelligentSegment[] | null
}): {
  segments: IntelligentSegment[]
  candidates: CandidateBoundary[]
  validation: ValidationResult
} {
  const { acoustic, alignment, config, aiProposals, existingManualSegments } = input
  const sr = acoustic.sampleRate
  const total = acoustic.totalSamplesPerChannel
  const maxSamples = maxSegmentSamples(sr, ABSOLUTE_MAX_SEGMENT_MS)

  if (total <= 0 || sr <= 0) {
    const validated = enforceAndValidateSegments([], {
      sampleRate: sr,
      totalSamplesPerChannel: total,
      prepareLipSync: config.prepareLipSync,
    })
    return { segments: validated.segments, candidates: [], validation: validated.validation }
  }

  // Se houver segmentos editados manualmente e preserveManualEdits estiver ativo, trava suas fronteiras
  const manualMap = new Map<string, IntelligentSegment>()
  const lockedBoundaries: number[] = []
  if (config.preserveManualEdits && existingManualSegments?.length) {
    for (const seg of existingManualSegments) {
      if (!seg.manualOverride) continue
      lockedBoundaries.push(seg.startSample, seg.endSample)
      manualMap.set(`${seg.startSample}:${seg.endSample}`, seg)
    }
  }

  const candidates = collectCandidateBoundaries({
    acoustic,
    alignment,
    config,
    aiProposals,
    lockedBoundarySamples: lockedBoundaries,
  })

  const wordMargin = Math.round(sr * 0.04)
  const phraseMargin = Math.round(sr * 0.14)
  const noteMargin = Math.round(sr * 0.12)
  const soloMargin = Math.round(sr * 0.8)

  // Penalidade intrínseca de cortar em cada nó candidato (independente do segmento)
  const nodeCutCost = candidates.map((c, idx) => {
    if (idx === 0 || idx === candidates.length - 1) return 0
    if (c.sources.includes('manual_lock')) return -12 // respeita fronteiras manuais preservadas

    let cost = 0
    if (config.preservePhrases && insideAnyWord(c.sample, alignment, wordMargin)) {
      cost += 80
    }
    if (config.preservePhrases && insideAnyPhrase(c.sample, alignment, phraseMargin)) {
      cost += 45
    }
    if (insideAnySustainedNote(c.sample, acoustic, noteMargin)) {
      cost += 30
    }
    if (config.detectSolos && insideAnySolo(c.sample, acoustic, soloMargin)) {
      cost += 22
    }

    // Evita interromper um buildup imediatamente antes de uma resolução/drop (< 2s antes)
    if (config.respectMusicalTransitions) {
      const imminentResolution = acoustic.transitions.some(
        (t) =>
          (t.kind === 'drop' || t.kind === 'resolution') &&
          t.sample > c.sample &&
          t.sample - c.sample < Math.round(sr * 2.2) &&
          !c.sources.includes('vocal_entry'),
      )
      if (imminentResolution) cost += 14
    }

    // Recompensas por fronteiras musicalmente excelentes
    if (c.sources.includes('vocal_entry') || c.sources.includes('vocal_exit') || c.sources.includes('solo_boundary')) {
      cost -= 14
    }
    if (c.sources.includes('phrase_boundary')) {
      cost -= 6 * c.strength
    }
    if (c.sources.includes('silence_valley')) {
      cost -= 5
    }
    if (config.respectMusicalTransitions && c.sources.includes('structural_transition')) {
      cost -= 5 * c.strength
    }
    if (config.respectMusicalTransitions && c.sources.includes('downbeat')) {
      cost -= 2 * c.strength
    }
    if (c.sources.includes('antigravity_proposal')) {
      cost -= 6.5
    }
    if (c.sources.length === 1 && c.sources[0] === 'technical_fallback') {
      cost += 12
    }
    return cost
  })

  // Programação Dinâmica: encontra o caminho de menor custo de 0 até N-1 com toda aresta <= maxSamples
  const n = candidates.length
  const dp = new Float64Array(n).fill(Number.POSITIVE_INFINITY)
  const prevIdx = new Int32Array(n).fill(-1)
  const prevDurMs = new Float64Array(n).fill(0)
  dp[0] = 0

  const targetSec = config.targetDurationMs / 1000
  const minSegmentSamples = Math.max(Math.round(sr * 1.5), 1)
  const aiSet = new Set(
    (aiProposals ?? []).map((p) => `${msToSample(p.startMs, sr, total)}:${msToSample(p.endMs, sr, total)}`),
  )

  for (let j = 1; j < n; j += 1) {
    const endSample = candidates[j]!.sample
    const cutPenaltyJ = nodeCutCost[j]!
    for (let i = j - 1; i >= 0; i -= 1) {
      const startSample = candidates[i]!.sample
      const durSamples = endSample - startSample
      if (durSamples > maxSamples) break // restrição rígida absoluta: NUNCA ultrapassa 30.000 ms!
      if (!Number.isFinite(dp[i]!)) continue

      // Permite trechos muito curtos apenas se forem o áudio inteiro ou travados manualmente
      const isManualExact = manualMap.has(`${startSample}:${endSample}`)
      if (durSamples < minSegmentSamples && !(i === 0 && j === n - 1) && !isManualExact) continue

      const durSec = durSamples / sr
      const { vocalSamples, bandSamples, dominantRegion } = vocalAndBandSamplesInSpan(
        startSample,
        endSample,
        acoustic.regions,
      )
      const vocalFrac = vocalSamples / Math.max(1, durSamples)
      const bandFrac = bandSamples / Math.max(1, durSamples)
      const isBandSeg = vocalFrac < 0.18

      let edgeCost = 1.6 // custo suave por segmento para evitar fragmentação desnecessária

      if (isManualExact) {
        edgeCost -= 25
      } else {
        // 1) Pureza canto × banda (Seção 15 prioridade 4: nunca misturar intro/solo/final longo com canto!)
        if (config.separateVocalAndInstrumental) {
          const minorSamples = Math.min(vocalSamples, bandSamples)
          const minorSec = minorSamples / sr
          if (minorSec >= 2.2 && Math.min(vocalFrac, bandFrac) >= 0.14) {
            edgeCost += 26 + minorSec * 3.5
          }
        }

        // 2) Ritmo Audiovisual Dinâmico (NÃO força 25s uniformes!)
        if (isBandSeg) {
          // Trechos instrumentais respeitam sua duração natural (intro 12s, solo 7s, outro 10s sem penalidade!)
          if (durSec < 3.2 && !(i === 0 || j === n - 1)) {
            edgeCost += (3.2 - durSec) * 4.5
          } else if (durSec > 28) {
            edgeCost += (durSec - 28) * 1.2
          }
        } else {
          // Cenas vocais: faixa ampla natural de 8s a 28s sem penalizar cenas de 8, 10, 12, 15, 18, 20, 25s!
          if (durSec < 4.5) {
            edgeCost += (4.5 - durSec) * 5.0
          } else if (durSec < 8.0) {
            edgeCost += (8.0 - durSec) * 0.9
          }
          // Âncora flexível muito suave em direção a `targetDurationMs` apenas para evitar escolhas arbitrárias
          const distFromTarget = Math.abs(durSec - targetSec) / Math.max(8, targetSec)
          edgeCost += distFromTarget * distFromTarget * 1.15

          // Penalidade anti-monotonia leve quando dois cortes vocais seguidos têm duração quase idêntica fora de uma proposta da IA
          if (i > 0 && prevDurMs[i]! > 0) {
            const prevSec = prevDurMs[i]! / 1000
            if (Math.abs(durSec - prevSec) < 1.2 && durSec >= 18) {
              edgeCost += 0.9
            }
          }
        }

        // Bônus se coincide diretamente com um segmento proposto pelo Antigravity (respeitando limites)
        if (aiSet.has(`${startSample}:${endSample}`)) {
          edgeCost -= 4.5
        }
        // Pequeno bônus quando cobre exatamente um solo inteiro sem dividi-lo
        if (
          config.detectSolos &&
          dominantRegion &&
          dominantRegion.soloScore >= 0.45 &&
          Math.abs(startSample - dominantRegion.startSample) <= Math.round(sr * 0.4) &&
          Math.abs(endSample - dominantRegion.endSample) <= Math.round(sr * 0.4)
        ) {
          edgeCost -= 10
        }
      }

      const totalCost = dp[i]! + edgeCost + cutPenaltyJ
      if (totalCost < dp[j]!) {
        dp[j] = totalCost
        prevIdx[j] = i
        prevDurMs[j] = durSec * 1000
      }
    }
  }

  // Reconstrói sequência de fronteiras
  const pathIndices: number[] = []
  if (Number.isFinite(dp[n - 1]!)) {
    let cur = n - 1
    while (cur >= 0) {
      pathIndices.push(cur)
      cur = prevIdx[cur]!
    }
    pathIndices.reverse()
  } else {
    // Fallback determinístico extremo se áudio for muito curto (< 1.5s) ou sem aresta válida
    pathIndices.push(0, n - 1)
  }

  // Constrói os segmentos detalhados com evidências, subtipos, confiança e LipSync
  const rawSegments: IntelligentSegment[] = []
  for (let p = 0; p < pathIndices.length - 1; p += 1) {
    const startCand = candidates[pathIndices[p]!]!
    const endCand = candidates[pathIndices[p + 1]!]!
    const startSample = startCand.sample
    const endSample = endCand.sample
    if (endSample <= startSample) continue

    const preserved = manualMap.get(`${startSample}:${endSample}`)
    if (preserved) {
      rawSegments.push({ ...preserved })
      continue
    }

    const segment = buildClassifiedSegment({
      index: rawSegments.length + 1,
      startSample,
      endSample,
      startCand,
      endCand,
      acoustic,
      alignment,
      config,
      aiProposals,
    })
    rawSegments.push(segment)
  }

  const validated = enforceAndValidateSegments(
    rawSegments,
    { sampleRate: sr, totalSamplesPerChannel: total, prepareLipSync: config.prepareLipSync },
    (s, e, limit) => {
      const target = Math.min(e - Math.round(sr * 2), s + Math.floor(limit * 0.85))
      const best = findLowestEnergySampleNear(acoustic, target, Math.round(sr * 3))
      return {
        splitSample: Math.min(s + limit, Math.max(s + Math.round(sr * 1), best)),
        reason: 'Corte técnico obrigatório pelo limite absoluto de 30s no ponto de menor impacto acústico.',
      }
    },
  )

  return {
    segments: validated.segments,
    candidates,
    validation: validated.validation,
  }
}

function buildClassifiedSegment(input: {
  index: number
  startSample: number
  endSample: number
  startCand: CandidateBoundary
  endCand: CandidateBoundary
  acoustic: AcousticAnalysisSnapshot
  alignment: VocalAlignmentResult
  config: MusicAnalysisConfig
  aiProposals?: AntigravitySegmentProposal[] | null
}): IntelligentSegment {
  const { index, startSample, endSample, startCand, endCand, acoustic, alignment, config, aiProposals } = input
  const sr = acoustic.sampleRate
  const startMs = sampleToMs(startSample, sr)
  const endMs = sampleToMs(endSample, sr)
  const durationMs = Math.max(1, endMs - startMs)
  const startSec = startSample / sr
  const endSec = endSample / sr

  // Frases alinhadas dentro deste segmento
  const phrasesInSeg = alignment.phrases.filter((p) => {
    const overlap = Math.min(endSample, p.endSample) - Math.max(startSample, p.startSample)
    const pLen = Math.max(1, p.endSample - p.startSample)
    return overlap / pLen >= 0.35 || overlap >= Math.round(sr * 0.45)
  })
  const lyrics = phrasesInSeg.map((p) => p.text).join('\n')

  // Sobreposição com regiões acústicas medidas
  const { vocalSamples, bandSamples, dominantRegion } = vocalAndBandSamplesInSpan(
    startSample,
    endSample,
    acoustic.regions,
  )
  const durSamples = Math.max(1, endSample - startSample)
  const vocalRatio = vocalSamples / durSamples
  const bandRatio = bandSamples / durSamples

  // Proposta do Antigravity com maior sobreposição
  let bestAi: AntigravitySegmentProposal | null = null
  let bestAiOverlap = 0
  for (const prop of aiProposals ?? []) {
    const overlap = Math.min(endMs, prop.endMs) - Math.max(startMs, prop.startMs)
    if (overlap > bestAiOverlap) {
      bestAiOverlap = overlap
      bestAi = prop
    }
  }
  const aiCoversWell = bestAi != null && bestAiOverlap >= durationMs * 0.45

  // Decide classificação principal (VOCAL vs BAND) fundamentada em evidências reais
  let type: MusicSegmentType
  if (phrasesInSeg.length > 0) {
    type = 'VOCAL'
  } else if (vocalRatio >= 0.28) {
    type = config.detectChoirAndVocalizations || dominantRegion?.hasLyrics ? 'VOCAL' : 'BAND'
  } else if (aiCoversWell && bestAi!.type === 'VOCAL' && (dominantRegion?.vocalScore ?? 0) >= 0.38) {
    type = 'VOCAL'
  } else {
    type = 'BAND'
  }

  // Decide subclassificação
  let subtype: MusicSegmentSubtype
  let probableInstrument: string | null = dominantRegion?.probableInstrument ?? null
  const evidence: string[] = [...(dominantRegion?.evidence ?? [])]
  const reviewReasons: string[] = [...(dominantRegion?.reviewReasons ?? [])]

  if (type === 'VOCAL') {
    if (aiCoversWell && bestAi!.type === 'VOCAL') {
      subtype = bestAi!.subtype
      // Protege contra classificar coral isolado como voz principal sem letra
      if (!phrasesInSeg.length && dominantRegion?.subtype === 'CHOIR_ONLY' && subtype === 'LEAD_VOCAL') {
        subtype = 'CHOIR_ONLY'
        reviewReasons.push('Evidência acústica sugere coral isolado; impedido envio automático ao LipSync do cantor principal.')
      }
    } else if (dominantRegion?.type === 'VOCAL') {
      subtype = dominantRegion.subtype
    } else {
      subtype = phrasesInSeg.length > 0 ? 'LEAD_VOCAL' : 'UNKNOWN_VOCAL'
    }
    if (phrasesInSeg.some((p) => p.divergentFromOfficial)) {
      reviewReasons.push('Letra parcialmente desalinhada em relação à letra oficial.')
    }
  } else {
    if (aiCoversWell && bestAi!.type === 'BAND') {
      subtype = bestAi!.subtype
      if (bestAi!.probableInstrument) probableInstrument = bestAi!.probableInstrument
    } else if (dominantRegion?.type === 'BAND') {
      subtype = dominantRegion.subtype
    } else if (startSample === 0) {
      subtype = 'INSTRUMENTAL_INTRO'
    } else if (endSample >= acoustic.totalSamplesPerChannel) {
      subtype = 'INSTRUMENTAL_OUTRO'
    } else {
      subtype = 'INSTRUMENTAL_INTERLUDE'
    }
    if (!config.detectSolos && subtype.endsWith('_SOLO')) {
      subtype = 'INSTRUMENTAL_INTERLUDE'
      probableInstrument = null
    }
  }

  const section =
    (aiCoversWell && bestAi!.section) ||
    phrasesInSeg.find((p) => p.sectionHint)?.sectionHint ||
    (subtype === 'INSTRUMENTAL_INTRO'
      ? 'INTRO'
      : subtype === 'INSTRUMENTAL_OUTRO'
        ? 'OUTRO'
        : subtype.endsWith('_SOLO')
          ? 'SOLO'
          : type === 'BAND'
            ? 'INTERLÚDIO'
            : 'CANTO')

  // Fronteira forçada (se precisou cortar em ponto técnico, no meio de frase ou nota sustentada)
  const wordMargin = Math.round(sr * 0.04)
  const phraseMargin = Math.round(sr * 0.14)
  const cutInsideWord =
    endSample < acoustic.totalSamplesPerChannel && insideAnyWord(endSample, alignment, wordMargin)
  const cutInsidePhrase =
    endSample < acoustic.totalSamplesPerChannel && insideAnyPhrase(endSample, alignment, phraseMargin)
  const isTechnical =
    (endCand.sources.length === 1 && endCand.sources[0] === 'technical_fallback') ||
    cutInsideWord ||
    cutInsidePhrase
  const forcedBoundary = Boolean(isTechnical && endSample < acoustic.totalSamplesPerChannel)
  const forcedBoundaryReason = forcedBoundary
    ? cutInsideWord || cutInsidePhrase
      ? 'Corte técnico obrigatório pelo limite de 30s dentro de frase contínua (escolhido ponto de menor impacto).'
      : 'Corte técnico em ponto de menor energia acústica para respeitar o limite máximo de 30s.'
    : null

  if (forcedBoundary && forcedBoundaryReason) {
    reviewReasons.push(forcedBoundaryReason)
  }
  if (aiCoversWell && bestAi!.requiresReview && bestAi!.reviewReason) {
    reviewReasons.push(bestAi!.reviewReason)
  }

  // Pontuações de confiança fundamentadas em evidências reais (NÃO probabilidades inventadas)
  const vocalPresence = round3(clamp01(dominantRegion ? dominantRegion.vocalScore : vocalRatio))
  const vocalAbsence = round3(clamp01(1 - vocalPresence))
  const lyricAlignmentConf =
    phrasesInSeg.length > 0
      ? round3(phrasesInSeg.reduce((sum, p) => sum + p.confidence, 0) / phrasesInSeg.length)
      : null
  const soloConf =
    type === 'BAND' && (dominantRegion?.soloScore ?? 0) > 0
      ? round3(dominantRegion!.soloScore)
      : null
  const boundaryPrecision = round3(
    clamp01((startCand.strength + endCand.strength) / 2 - (forcedBoundary ? 0.35 : 0)),
  )
  const instrumentalClassification = round3(
    clamp01(type === 'BAND' ? bandRatio * 0.65 + vocalAbsence * 0.35 : 1 - vocalRatio * 0.5),
  )
  const performerClassification = round3(
    clamp01(
      type === 'BAND'
        ? instrumentalClassification
        : subtype === 'LEAD_VOCAL' && phrasesInSeg.length > 0
          ? 0.55 + vocalPresence * 0.4
          : subtype === 'CHOIR_ONLY'
            ? (dominantRegion?.choirScore ?? 0.55)
            : subtype === 'UNKNOWN_VOCAL'
              ? 0.35
              : 0.45 + vocalPresence * 0.35,
    ),
  )
  const overall = round3(
    clamp01(
      type === 'VOCAL'
        ? vocalPresence * 0.4 +
            (lyricAlignmentConf ?? vocalPresence) * 0.25 +
            boundaryPrecision * 0.2 +
            performerClassification * 0.15
        : vocalAbsence * 0.45 + instrumentalClassification * 0.35 + boundaryPrecision * 0.2,
    ),
  )

  const confidence: SegmentConfidence = {
    overall,
    vocalPresence,
    vocalAbsence,
    instrumentalClassification,
    lyricAlignment: lyricAlignmentConf,
    soloIdentification: soloConf,
    boundaryPrecision,
    performerClassification,
    calibratedAsProbability: false,
  }

  const requiresReview = Boolean(
    dominantRegion?.ambiguous ||
      forcedBoundary ||
      subtype === 'UNKNOWN_VOCAL' ||
      (aiCoversWell && bestAi!.requiresReview) ||
      (type === 'VOCAL' && overall < 0.5) ||
      (type === 'BAND' && vocalPresence >= 0.46) ||
      (lyricAlignmentConf !== null && lyricAlignmentConf < 0.45),
  )

  const boundaryEvidence = [
    `Início (${startSec.toFixed(2)}s): ${startCand.note}`,
    `Fim (${endSec.toFixed(2)}s): ${endCand.note}`,
  ]
  const cutReason =
    (aiCoversWell && bestAi!.cutReason) ||
    `${SUBTYPE_LABELS_PT[subtype]} · ${endCand.note}`

  const shortTag = section.length <= 24 ? section : SUBTYPE_LABELS_PT[subtype]
  const label = `Trecho ${index} · ${shortTag}`

  const lipSync = resolveLipSyncRouting({
    type,
    subtype,
    requiresReview,
    prepareLipSync: config.prepareLipSync,
    performerConfidence: performerClassification,
  })

  return {
    id: `segment-${String(index).padStart(3, '0')}`,
    index,
    startSample,
    endSample,
    startMs,
    endMs,
    durationMs,
    type,
    subtype,
    section,
    label,
    lyrics,
    probableInstrument,
    confidence,
    classificationEvidence: Array.from(new Set(evidence)),
    boundaryEvidence,
    cutReason,
    requiresReview,
    reviewReasons: Array.from(new Set(reviewReasons)),
    forcedBoundary,
    forcedBoundaryReason,
    manualOverride: false,
    autoClassificationSnapshot: {
      type,
      subtype,
      section,
      label,
    },
    lipSync,
  }
}

/**
 * Reanalisa um único segmento preservando integralmente todos os demais segmentos (inclusive edições manuais).
 */
export function reanalyzeSingleSegmentLocal(input: {
  segments: IntelligentSegment[]
  segmentId: string
  acoustic: AcousticAnalysisSnapshot
  alignment: VocalAlignmentResult
  config: MusicAnalysisConfig
  aiProposals?: AntigravitySegmentProposal[] | null
}): { segments: IntelligentSegment[]; validation: ValidationResult } | null {
  const idx = input.segments.findIndex((s) => s.id === input.segmentId)
  if (idx < 0) return null
  const target = input.segments[idx]!
  const sr = input.acoustic.sampleRate

  const refreshed = buildClassifiedSegment({
    index: target.index,
    startSample: target.startSample,
    endSample: target.endSample,
    startCand: {
      sample: target.startSample,
      timeMs: sampleToMs(target.startSample, sr),
      sources: ['manual_lock'],
      strength: 0.9,
      note: 'Início do trecho reanalisado',
    },
    endCand: {
      sample: target.endSample,
      timeMs: sampleToMs(target.endSample, sr),
      sources: ['manual_lock'],
      strength: 0.9,
      note: 'Fim do trecho reanalisado',
    },
    acoustic: input.acoustic,
    alignment: input.alignment,
    config: input.config,
    aiProposals: input.aiProposals,
  })

  const next = input.segments.map((s, i) => (i === idx ? refreshed : s))
  return enforceAndValidateSegments(next, {
    sampleRate: sr,
    totalSamplesPerChannel: input.acoustic.totalSamplesPerChannel,
    prepareLipSync: input.config.prepareLipSync,
  })
}
