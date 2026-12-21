import type {
  NeuralCinematographyKnowledge,
  NeuralCinematographyMetricsSnapshot,
  NeuralFramingType,
  NeuralKnowledgeTier,
  NeuralRecommendedEngine,
} from '../../../shared/neural/cinematography'
import { NEURAL_FRAMING_LABELS_PT } from '../../../shared/neural/cinematography'
import { getDb, requestDatabasePersistSoon } from '../../db/database'
import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { isNeuralEnabled, normalizeNeuralOwnerId, requireNeuralEnabled } from './NeuralAccessPolicy'
import { buildCinematographyLocalIndex } from './NeuralCinematographyIndex'
import { neuralMemoryCard } from './NeuralMemoryLibrary'

/**
 * Telemetria honesta e real do Diretor Cinematográfico do Atlas Neural.
 *
 * Invariante:
 * - Soma exclusivamente eventos observados e contagens de tokens reportadas pelo provedor.
 * - NUNCA inventa percentuais de economia ou estima tokens quando o provedor retorna null.
 */

interface PersistedCinematographyMetrics {
  version: 1
  imagesAnalyzedCount: number
  memoriesCreatedCount: number
  memoriesReusedCount: number
  duplicateAnalysesAvoidedCount: number
  similarAnalysesReusedCount: number
  externalAiRequestsCount: number
  reportedExternalTokens: {
    totalTokens: number
    inputTokens: number
    cachedInputTokens: number
    callsWithReportedTokens: number
    callsWithoutReportedTokens: number
  }
  decisionFeedback: {
    approved: number
    rejected: number
    replaced: number
    oneOffCorrections: number
  }
  framings: Record<string, { approvals: number; rejections: number; uses: number }>
  instruments: Record<string, number>
  engines: Record<string, number>
  recentDecisions: Array<{
    at: string
    decision: 'approved' | 'rejected' | 'replaced'
    tier: NeuralKnowledgeTier
    summary: string
  }>
}

const METRICS_PREFIX = 'atlas_neural:v1:cinema:metrics:'
const MAX_RECENT_DECISIONS = 30

function metricsKey(owner: string): string {
  return METRICS_PREFIX + encodeURIComponent(owner)
}

function emptyMetrics(): PersistedCinematographyMetrics {
  return {
    version: 1,
    imagesAnalyzedCount: 0,
    memoriesCreatedCount: 0,
    memoriesReusedCount: 0,
    duplicateAnalysesAvoidedCount: 0,
    similarAnalysesReusedCount: 0,
    externalAiRequestsCount: 0,
    reportedExternalTokens: {
      totalTokens: 0,
      inputTokens: 0,
      cachedInputTokens: 0,
      callsWithReportedTokens: 0,
      callsWithoutReportedTokens: 0,
    },
    decisionFeedback: {
      approved: 0,
      rejected: 0,
      replaced: 0,
      oneOffCorrections: 0,
    },
    framings: {},
    instruments: {},
    engines: {},
    recentDecisions: [],
  }
}

function readPersistedMetrics(owner: string): PersistedCinematographyMetrics {
  try {
    const row = getDb().prepare('SELECT value FROM app_settings WHERE key = ?').get(metricsKey(owner))
    if (typeof row?.value !== 'string') return emptyMetrics()
    const parsed = JSON.parse(row.value) as Partial<PersistedCinematographyMetrics>
    if (!parsed || parsed.version !== 1) return emptyMetrics()
    const base = emptyMetrics()
    return {
      ...base,
      imagesAnalyzedCount: Number(parsed.imagesAnalyzedCount) || 0,
      memoriesCreatedCount: Number(parsed.memoriesCreatedCount) || 0,
      memoriesReusedCount: Number(parsed.memoriesReusedCount) || 0,
      duplicateAnalysesAvoidedCount: Number(parsed.duplicateAnalysesAvoidedCount) || 0,
      similarAnalysesReusedCount: Number(parsed.similarAnalysesReusedCount) || 0,
      externalAiRequestsCount: Number(parsed.externalAiRequestsCount) || 0,
      reportedExternalTokens: {
        totalTokens: Number(parsed.reportedExternalTokens?.totalTokens) || 0,
        inputTokens: Number(parsed.reportedExternalTokens?.inputTokens) || 0,
        cachedInputTokens: Number(parsed.reportedExternalTokens?.cachedInputTokens) || 0,
        callsWithReportedTokens: Number(parsed.reportedExternalTokens?.callsWithReportedTokens) || 0,
        callsWithoutReportedTokens: Number(parsed.reportedExternalTokens?.callsWithoutReportedTokens) || 0,
      },
      decisionFeedback: {
        approved: Number(parsed.decisionFeedback?.approved) || 0,
        rejected: Number(parsed.decisionFeedback?.rejected) || 0,
        replaced: Number(parsed.decisionFeedback?.replaced) || 0,
        oneOffCorrections: Number(parsed.decisionFeedback?.oneOffCorrections) || 0,
      },
      framings: parsed.framings && typeof parsed.framings === 'object' ? { ...parsed.framings } : {},
      instruments: parsed.instruments && typeof parsed.instruments === 'object' ? { ...parsed.instruments } : {},
      engines: parsed.engines && typeof parsed.engines === 'object' ? { ...parsed.engines } : {},
      recentDecisions: Array.isArray(parsed.recentDecisions)
        ? parsed.recentDecisions.slice(0, MAX_RECENT_DECISIONS)
        : [],
    }
  } catch {
    return emptyMetrics()
  }
}

function writePersistedMetrics(owner: string, next: PersistedCinematographyMetrics): void {
  const db = getDb()
  db.prepare(
    'INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
  ).run(metricsKey(owner), JSON.stringify(next))
  if (!requestDatabasePersistSoon()) db.persist()
}

export function recordVisualStudyExecutionMetric(
  owner: string,
  stats: {
    imagesAnalyzed: number
    exactCacheHits: number
    perceptualCacheHits: number
    externalCallsMade: number
    tokenUsage?: { totalTokens?: number | null; inputTokens?: number | null; cachedInputTokens?: number | null } | null
  },
): void {
  try {
    if (!isNeuralEnabled(owner)) return
    const m = readPersistedMetrics(owner)
    m.imagesAnalyzedCount += Math.max(0, Math.round(stats.imagesAnalyzed))
    m.duplicateAnalysesAvoidedCount += Math.max(0, Math.round(stats.exactCacheHits + stats.perceptualCacheHits))
    m.similarAnalysesReusedCount += Math.max(0, Math.round(stats.perceptualCacheHits))
    m.externalAiRequestsCount += Math.max(0, Math.round(stats.externalCallsMade))
    if (stats.externalCallsMade > 0) {
      const total = stats.tokenUsage?.totalTokens
      const input = stats.tokenUsage?.inputTokens
      const cached = stats.tokenUsage?.cachedInputTokens
      if (typeof total === 'number' && Number.isSafeInteger(total) && total >= 0) {
        m.reportedExternalTokens.totalTokens += total
        m.reportedExternalTokens.callsWithReportedTokens += stats.externalCallsMade
      } else {
        m.reportedExternalTokens.callsWithoutReportedTokens += stats.externalCallsMade
      }
      if (typeof input === 'number' && Number.isSafeInteger(input) && input >= 0) {
        m.reportedExternalTokens.inputTokens += input
      }
      if (typeof cached === 'number' && Number.isSafeInteger(cached) && cached >= 0) {
        m.reportedExternalTokens.cachedInputTokens += cached
      }
    }
    writePersistedMetrics(owner, m)
  } catch {
    /* telemetria opcional nunca bloqueia o fluxo */
  }
}

export function recordCinematographyMemoryCreatedMetric(
  owner: string,
  knowledge?: NeuralCinematographyKnowledge | null,
): void {
  try {
    if (!isNeuralEnabled(owner)) return
    const m = readPersistedMetrics(owner)
    m.memoriesCreatedCount += 1
    if (knowledge) {
      const frame = knowledge.observed.framing
      m.framings[frame] = m.framings[frame] ?? { approvals: 0, rejections: 0, uses: 0 }
      for (const inst of knowledge.observed.instrumentsVisible) {
        const key = inst.trim().toLowerCase()
        if (key) m.instruments[key] = (m.instruments[key] ?? 0) + 1
      }
      const eng = knowledge.inferred.recommendedEngine
      m.engines[eng] = (m.engines[eng] ?? 0) + 1
    }
    writePersistedMetrics(owner, m)
  } catch {
    /* noop */
  }
}

export function recordCinematographyMemoriesReusedMetric(
  owner: string,
  reused: Array<{ framing?: NeuralFramingType | null; engine?: NeuralRecommendedEngine | null; instruments?: string[] }>,
): void {
  try {
    if (!reused.length || !isNeuralEnabled(owner)) return
    const m = readPersistedMetrics(owner)
    m.memoriesReusedCount += reused.length
    for (const item of reused) {
      if (item.framing) {
        const prev = m.framings[item.framing] ?? { approvals: 0, rejections: 0, uses: 0 }
        prev.uses += 1
        m.framings[item.framing] = prev
      }
      if (item.engine) {
        m.engines[item.engine] = (m.engines[item.engine] ?? 0) + 1
      }
      for (const inst of item.instruments ?? []) {
        const key = inst.trim().toLowerCase()
        if (key) m.instruments[key] = (m.instruments[key] ?? 0) + 1
      }
    }
    writePersistedMetrics(owner, m)
  } catch {
    /* noop */
  }
}

export function recordExternalPlanningCallMetric(
  owner: string,
  tokenUsage?: { totalTokens?: number | null; inputTokens?: number | null; cachedInputTokens?: number | null } | null,
): void {
  try {
    if (!isNeuralEnabled(owner)) return
    const m = readPersistedMetrics(owner)
    m.externalAiRequestsCount += 1
    if (typeof tokenUsage?.totalTokens === 'number' && Number.isSafeInteger(tokenUsage.totalTokens) && tokenUsage.totalTokens >= 0) {
      m.reportedExternalTokens.totalTokens += tokenUsage.totalTokens
      m.reportedExternalTokens.callsWithReportedTokens += 1
    } else {
      m.reportedExternalTokens.callsWithoutReportedTokens += 1
    }
    if (typeof tokenUsage?.inputTokens === 'number' && Number.isSafeInteger(tokenUsage.inputTokens) && tokenUsage.inputTokens >= 0) {
      m.reportedExternalTokens.inputTokens += tokenUsage.inputTokens
    }
    if (
      typeof tokenUsage?.cachedInputTokens === 'number' &&
      Number.isSafeInteger(tokenUsage.cachedInputTokens) &&
      tokenUsage.cachedInputTokens >= 0
    ) {
      m.reportedExternalTokens.cachedInputTokens += tokenUsage.cachedInputTokens
    }
    writePersistedMetrics(owner, m)
  } catch {
    /* noop */
  }
}

export function recordDecisionFeedbackMetric(
  owner: string,
  event: {
    decision: 'approved' | 'rejected' | 'replaced'
    tier: NeuralKnowledgeTier
    framing?: NeuralFramingType | null
    summary: string
  },
): void {
  try {
    if (!isNeuralEnabled(owner)) return
    const m = readPersistedMetrics(owner)
    if (event.decision === 'approved') m.decisionFeedback.approved += 1
    else if (event.decision === 'rejected') m.decisionFeedback.rejected += 1
    else m.decisionFeedback.replaced += 1
    if (event.tier === 'one_off_correction') {
      m.decisionFeedback.oneOffCorrections += 1
    }
    if (event.framing) {
      const prev = m.framings[event.framing] ?? { approvals: 0, rejections: 0, uses: 0 }
      if (event.decision === 'approved') prev.approvals += 1
      else prev.rejections += 1
      m.framings[event.framing] = prev
    }
    m.recentDecisions = [
      {
        at: new Date().toISOString(),
        decision: event.decision,
        tier: event.tier,
        summary: event.summary.slice(0, 180),
      },
      ...m.recentDecisions,
    ].slice(0, MAX_RECENT_DECISIONS)
    writePersistedMetrics(owner, m)
  } catch {
    /* noop */
  }
}

export function readCinematographyMetricsSnapshot(
  authenticatedOwner: unknown,
  expectedAccountId: string,
): NeuralCinematographyMetricsSnapshot {
  const normalized = normalizeNeuralOwnerId(authenticatedOwner)
  if (!normalized || normalized !== expectedAccountId || !isNeuralEnabled(normalized)) {
    return {
      enabled: false,
      imagesAnalyzedCount: 0,
      memoriesCreatedCount: 0,
      memoriesReusedCount: 0,
      duplicateAnalysesAvoidedCount: 0,
      similarAnalysesReusedCount: 0,
      externalAiRequestsCount: 0,
      reportedExternalTokens: {
        totalTokens: 0,
        inputTokens: 0,
        cachedInputTokens: 0,
        callsWithReportedTokens: 0,
        callsWithoutReportedTokens: 0,
      },
      decisionFeedback: {
        approved: 0,
        rejected: 0,
        replaced: 0,
        oneOffCorrections: 0,
        approvalRate: null,
      },
      indexCoverage: {
        structuredMemoriesConfirmed: 0,
        structuredMemoriesCandidate: 0,
        instrumentsIndexed: [],
        framingsIndexed: [],
        contextsIndexed: [],
      },
      preferenceEvolution: {
        topFramings: [],
        topInstruments: [],
        topEngines: [],
        recentDecisions: [],
      },
      honestyNote: 'Atlas Neural desativado. Nenhuma métrica é coletada enquanto desligado.',
    }
  }
  const owner = requireNeuralEnabled(authenticatedOwner, expectedAccountId)
  const m = readPersistedMetrics(owner)

  const allItems = aiStudioRepository.listMemoryItems({
    ownerUserId: owner,
    includeCandidates: true,
    includeNeuralWeb: true,
  })
  const cards = allItems
    .filter((item) => !item.deletedAt && (item.status === 'confirmed' || item.status === 'candidate'))
    .map(neuralMemoryCard)
  const confirmedStructured = cards.filter((c) => c.status === 'confirmed' && Boolean(c.cinematography))
  const candidateStructured = cards.filter((c) => c.status === 'candidate' && Boolean(c.cinematography))
  const index = buildCinematographyLocalIndex(cards.filter((c) => c.status === 'confirmed'))

  const totalDecisions = m.decisionFeedback.approved + m.decisionFeedback.rejected + m.decisionFeedback.replaced
  const approvalRate =
    totalDecisions > 0 ? Number((m.decisionFeedback.approved / totalDecisions).toFixed(3)) : null

  const topFramings = Object.entries(m.framings)
    .map(([key, v]) => ({
      key,
      label: NEURAL_FRAMING_LABELS_PT[key as NeuralFramingType] ?? key,
      approvals: v.approvals,
      rejections: v.rejections,
      uses: v.uses,
    }))
    .sort((a, b) => b.approvals + b.uses - (a.approvals + a.uses))
    .slice(0, 8)

  const topInstruments = Object.entries(m.instruments)
    .map(([key, count]) => ({ key, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 8)

  const topEngines = Object.entries(m.engines)
    .map(([key, count]) => ({ key, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 4)

  return {
    enabled: true,
    imagesAnalyzedCount: m.imagesAnalyzedCount,
    memoriesCreatedCount: m.memoriesCreatedCount,
    memoriesReusedCount: m.memoriesReusedCount,
    duplicateAnalysesAvoidedCount: m.duplicateAnalysesAvoidedCount,
    similarAnalysesReusedCount: m.similarAnalysesReusedCount,
    externalAiRequestsCount: m.externalAiRequestsCount,
    reportedExternalTokens: m.reportedExternalTokens,
    decisionFeedback: {
      ...m.decisionFeedback,
      approvalRate,
    },
    indexCoverage: {
      structuredMemoriesConfirmed: confirmedStructured.length,
      structuredMemoriesCandidate: candidateStructured.length,
      instrumentsIndexed: [...index.byInstrument.keys()].sort(),
      framingsIndexed: [...index.byFraming.keys()].sort(),
      contextsIndexed: [...index.byMusicalContext.keys()].sort(),
    },
    preferenceEvolution: {
      topFramings,
      topInstruments,
      topEngines,
      recentDecisions: m.recentDecisions,
    },
    honestyNote:
      'Contagens reais persistidas localmente. Tokens externos exibem apenas valores efetivamente reportados pelo provedor; nenhuma economia estimada ou simulada é inventada.',
  }
}
