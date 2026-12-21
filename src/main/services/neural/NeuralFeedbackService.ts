import { createHash } from 'node:crypto'
import type {
  NeuralDecisionFeedbackInput,
  NeuralDecisionFeedbackResult,
  NeuralFramingType,
  NeuralKnowledgeTier,
  NeuralMusicalTrigger,
  NeuralRecommendedEngine,
} from '../../../shared/neural/cinematography'
import { NEURAL_FRAMING_LABELS_PT, NEURAL_MUSICAL_TRIGGER_LABELS_PT } from '../../../shared/neural/cinematography'
import { getDb, requestDatabasePersistSoon } from '../../db/database'
import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { isNeuralEnabled, requireNeuralEnabled } from './NeuralAccessPolicy'
import { recordDecisionFeedbackMetric } from './NeuralCinematographyMetrics'

/**
 * Aprendizado por feedback e correções do diretor com diferenciação estrita em 5 camadas (Seção 6):
 * 1. general_cinematography — técnica geral
 * 2. user_preference — preferência recorrente do usuário (exige >= 3 sinais consistentes em >= 2 projetos)
 * 3. artist_identity — identidade visual específica de um cantor/banda (exige >= 3 sinais consistentes)
 * 4. project_rule — regra restrita ao projeto atual
 * 5. one_off_correction — correção pontual: registrada apenas para histórico/telemetria, NUNCA altera pesos globais
 *    e NUNCA vira regra permanente!
 *
 * Princípio de estabilidade:
 * - Uma única correção ou rejeição nunca distorce indiscriminadamente todo o sistema.
 * - Candidatas geradas por recorrência sempre aguardam confirmação humana explícita na biblioteca canônica.
 */

interface PersistedFeedbackEntry {
  at: string
  projectId: string
  channelId: string | null
  decision: 'approved' | 'rejected' | 'replaced'
  tier: NeuralKnowledgeTier
  memoryId: string | null
  framing: NeuralFramingType | null
  trigger: NeuralMusicalTrigger | null
  engine: NeuralRecommendedEngine | null
  instrument: string | null
  note: string | null
}

interface PersistedFeedbackLog {
  version: 1
  entries: PersistedFeedbackEntry[]
}

export interface PlanningFeedbackBiases {
  byMemory: Map<string, number>
  byFraming: Map<string, number>
}

const FEEDBACK_PREFIX = 'atlas_neural:v1:cinema:feedback:'
const MAX_FEEDBACK_ENTRIES = 300

function feedbackKey(owner: string): string {
  return FEEDBACK_PREFIX + encodeURIComponent(owner)
}

function readFeedbackLog(owner: string): PersistedFeedbackLog {
  try {
    const row = getDb().prepare('SELECT value FROM app_settings WHERE key = ?').get(feedbackKey(owner))
    if (typeof row?.value !== 'string') return { version: 1, entries: [] }
    const parsed = JSON.parse(row.value) as Partial<PersistedFeedbackLog>
    if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.entries)) {
      return { version: 1, entries: [] }
    }
    return { version: 1, entries: parsed.entries.slice(0, MAX_FEEDBACK_ENTRIES) }
  } catch {
    return { version: 1, entries: [] }
  }
}

function writeFeedbackLog(owner: string, log: PersistedFeedbackLog): void {
  const db = getDb()
  db.prepare(
    'INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
  ).run(feedbackKey(owner), JSON.stringify({ version: 1, entries: log.entries.slice(0, MAX_FEEDBACK_ENTRIES) }))
  if (!requestDatabasePersistSoon()) db.persist()
}

function maybePromoteRecurringPatternCandidate(
  owner: string,
  entry: PersistedFeedbackEntry,
  allEntries: PersistedFeedbackEntry[],
): string | null {
  // Correções pontuais e decisões de projeto único nunca viram regra global automaticamente.
  if (entry.tier === 'one_off_correction' || entry.tier === 'project_rule') return null
  if (!entry.framing) return null

  const scope: 'user' | 'artist' =
    entry.tier === 'artist_identity' && entry.channelId ? 'artist' : 'user'

  const matching = allEntries.filter(
    (item) =>
      item.tier !== 'one_off_correction' &&
      item.framing === entry.framing &&
      (scope === 'user' || item.channelId === entry.channelId),
  )

  const approvals = matching.filter((m) => m.decision === 'approved')
  const negatives = matching.filter((m) => m.decision === 'rejected' || m.decision === 'replaced')

  // Exige consistência real sem contradição forte: >= 3 ocorrências concordantes
  // e, para preferência global de usuário, pelo menos 2 projetos distintos.
  let direction: 'prefer' | 'avoid' | null = null
  if (approvals.length >= 3 && negatives.length === 0) {
    const distinctProjects = new Set(approvals.map((a) => a.projectId))
    if (scope === 'artist' || distinctProjects.size >= 2) direction = 'prefer'
  } else if (negatives.length >= 3 && approvals.length === 0) {
    const distinctProjects = new Set(negatives.map((a) => a.projectId))
    if (scope === 'artist' || distinctProjects.size >= 2) direction = 'avoid'
  }
  if (!direction) return null

  const framingLabel = NEURAL_FRAMING_LABELS_PT[entry.framing] ?? entry.framing
  const triggerLabel = entry.trigger ? NEURAL_MUSICAL_TRIGGER_LABELS_PT[entry.trigger] ?? entry.trigger : null
  const patternKey = createHash('sha256')
    .update(`${scope}:${entry.channelId ?? ''}:${direction}:${entry.framing}`)
    .digest('hex')
    .slice(0, 16)
  const sourceRefId = `neural_cinema_feedback_v1:${patternKey}`

  // Nunca recria candidata já proposta/rejeitada/confirmada anteriormente
  const existing = getDb()
    .prepare(
      `SELECT id FROM ai_studio_memory_items
       WHERE owner_user_id = ? AND source_ref_id = ? LIMIT 1`,
    )
    .get(owner, sourceRefId)
  if (existing) return null

  const title =
    direction === 'prefer'
      ? `Preferência recorrente: ${framingLabel}`
      : `Evitar recorrência: ${framingLabel}`
  const text =
    direction === 'prefer'
      ? `Padrão recorrente observado em decisões reais (${approvals.length} aprovações consistentes): priorizar "${framingLabel}"${triggerLabel ? ` em momentos de ${triggerLabel}` : ''} quando coerente com a música e sem perder variedade.`
      : `Padrão recorrente observado em correções reais (${negatives.length} rejeições/substituições consistentes): reduzir o uso de "${framingLabel}"${triggerLabel ? ` em momentos de ${triggerLabel}` : ''} e buscar enquadramentos alternativos.`

  const created = aiStudioRepository.recordMemoryItem({
    ownerUserId: owner,
    scope,
    channelId: scope === 'artist' ? entry.channelId : null,
    projectId: null,
    category: direction === 'avoid' ? 'Erro evitado' : 'Preferências',
    memoryKey: title.slice(0, 180),
    memoryValue: {
      rule: text,
      neuralOrigin: 'manual_correction',
    },
    sourceKind: 'explicit_feedback',
    sourceRefId,
    status: 'candidate',
  })
  return created.id
}

export function recordCinematographyDecisionFeedback(
  authenticatedOwner: unknown,
  input: NeuralDecisionFeedbackInput,
): NeuralDecisionFeedbackResult {
  const owner = requireNeuralEnabled(authenticatedOwner, input.expectedAccountId)
  const entry: PersistedFeedbackEntry = {
    at: new Date().toISOString(),
    projectId: input.projectId.trim().slice(0, 128),
    channelId: input.channelId?.trim() || null,
    decision: input.decision,
    tier: input.tier,
    memoryId: input.memoryId?.trim() || null,
    framing: input.framing ?? null,
    trigger: input.trigger ?? null,
    engine: input.engine ?? null,
    instrument: input.instrument?.trim().toLowerCase() || null,
    note: input.note?.trim().slice(0, 400) || null,
  }

  const log = readFeedbackLog(owner)
  const nextEntries = [entry, ...log.entries].slice(0, MAX_FEEDBACK_ENTRIES)
  writeFeedbackLog(owner, { version: 1, entries: nextEntries })

  const framingLabel = entry.framing ? NEURAL_FRAMING_LABELS_PT[entry.framing] ?? entry.framing : 'decisão cinematográfica'
  const summary = `${entry.decision === 'approved' ? 'Aprovado' : entry.decision === 'replaced' ? 'Substituído' : 'Rejeitado'}: ${framingLabel}${entry.note ? ` — ${entry.note.slice(0, 90)}` : ''}`

  recordDecisionFeedbackMetric(owner, {
    decision: entry.decision,
    tier: entry.tier,
    framing: entry.framing,
    summary,
  })

  const promotedCandidateId = maybePromoteRecurringPatternCandidate(owner, entry, nextEntries)

  const message =
    entry.tier === 'one_off_correction'
      ? 'Correção pontual registrada apenas para este momento; não altera regras permanentes.'
      : promotedCandidateId
        ? 'Feedback registrado e padrão recorrente proposto como memória candidata para sua revisão.'
        : 'Feedback registrado no histórico do Atlas Neural com peso amortecido.'

  return {
    recorded: true,
    tier: entry.tier,
    promotedCandidateId,
    message,
  }
}

/**
 * Calcula vieses conservadores e amortecidos para o planejador cinematográfico local:
 * - Ignora 100% `one_off_correction` para outros projetos;
 * - Uma única rejeição nunca zera ou bloqueia globalmente um enquadramento;
 * - Respeita isolamento entre projetos e artistas.
 */
export function readFeedbackBiasesForPlanning(
  owner: string,
  projectId: string,
  channelId: string | null,
): PlanningFeedbackBiases {
  const byMemory = new Map<string, number>()
  const byFraming = new Map<string, number>()
  if (!isNeuralEnabled(owner)) return { byMemory, byFraming }

  const log = readFeedbackLog(owner)
  const memoryScores = new Map<string, { pos: number; neg: number }>()
  const framingScores = new Map<string, { pos: number; neg: number }>()

  for (const item of log.entries) {
    if (item.tier === 'one_off_correction') {
      // Correção pontual nunca vaza para outro projeto e nunca altera pesos globais
      continue
    }
    if (item.tier === 'project_rule' && item.projectId !== projectId) continue
    if (item.tier === 'artist_identity' && (!channelId || item.channelId !== channelId)) continue

    const scopeMultiplier =
      item.projectId === projectId
        ? 1.0
        : item.tier === 'artist_identity' && channelId && item.channelId === channelId
          ? 0.85
          : 0.65

    const delta = item.decision === 'approved' ? 1 : -1

    if (item.memoryId) {
      const cur = memoryScores.get(item.memoryId) ?? { pos: 0, neg: 0 }
      if (delta > 0) cur.pos += scopeMultiplier
      else cur.neg += scopeMultiplier
      memoryScores.set(item.memoryId, cur)
    }
    if (item.framing) {
      const cur = framingScores.get(item.framing) ?? { pos: 0, neg: 0 }
      if (delta > 0) cur.pos += scopeMultiplier
      else cur.neg += scopeMultiplier
      framingScores.set(item.framing, cur)
    }
  }

  for (const [id, s] of memoryScores.entries()) {
    // Amortecimento: 1 única rejeição gera só -0.08; múltiplos sinais consistentes saturam em ±0.24
    const net = (s.pos - s.neg) * 0.08
    const clamped = Math.max(-0.24, Math.min(0.24, net))
    if (Math.abs(clamped) >= 0.01) byMemory.set(id, Number(clamped.toFixed(3)))
  }
  for (const [framing, s] of framingScores.entries()) {
    const net = (s.pos - s.neg) * 0.06
    const clamped = Math.max(-0.18, Math.min(0.18, net))
    if (Math.abs(clamped) >= 0.01) byFraming.set(framing, Number(clamped.toFixed(3)))
  }

  return { byMemory, byFraming }
}
