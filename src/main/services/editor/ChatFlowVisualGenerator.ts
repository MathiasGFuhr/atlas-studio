/**
 * Integração criativa com o Flow a partir do chat do editor (AI Director 2.0).
 *
 * Interpreta pedidos de criação de imagens/cenas/B-rolls escritos pelo usuário, resolve as
 * referências aprovadas da produção via ProjectReferenceResolver (Fase 02) + grafo canônico e
 * despacha as gerações NO MOTOR EXISTENTE (`CinematicExpansionOrchestrator` → `FlowExpansionQueueBridge`
 * → fila persistente `flow_video`/`flow_image` → FlowPilot). Nenhum motor paralelo é criado:
 * os arquivos reais de referência seguem o mesmo caminho auditado das expansões cinematográficas
 * (`selectFlowIngredientsWithHierarchy` decide os ingredientes; o provedor decide o transporte).
 *
 * Governança de custo:
 * - `ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS=1` bloqueia o disparo remoto (mesma política das
 *   expansões MCP); nesta etapa o serviço opera em `planOnly` por padrão (sem crédito consumido).
 * - A modalidade da produção nunca é escalada: `free_only` da produção prevalece.
 * - `expansion_request_flow_broll` permanece bloqueada pela política financeira da sessão MCP
 *   (01.4); este canal é o caminho autorável do usuário direto, sem alterar essa política.
 */

import fs from 'node:fs'
import path from 'node:path'
import { getUserDataPath } from '../../paths'
import type { DirectorProposedExpansionScene } from '../../../shared/creativeEngine/cinematicExpansion'
import type { ProjectReferenceResolution } from '../../../shared/aiStudio/projectReferenceResolver'
import type { EditorTimeline } from '../../../shared/editor/types'
import { logger } from '../logging/logger'
import { defaultCinematicExpansionOrchestrator } from '../creativeEngine/CinematicExpansionOrchestrator'
import { resolveEditorProjectReferences } from './EditorAiDirectorService'
import { editorRepository } from '../../repositories/editorRepository'
import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { persistentProductionQueueStore } from '../aiStudio/PersistentProductionQueueStore'
import { buildRichMusicalEditingMap } from '../../../shared/creativeEngine/mediaAndMusicIntelligence'
import {
  DEFAULT_PRODUCTION_CREATIVE_FREEDOM,
  type ProductionCreativeFreedomPermissions,
} from '../../../shared/creativeEngine/sessionContracts'
import { resolveRunSceneImageModel } from '../../../shared/aiStudio/types'

/** Pedido de criação interpretado do texto livre do usuário (sem receita criativa fixa). */
export interface ChatVisualRequest {
  /** Texto original do usuário (preservado no registro). */
  userText: string
  /** Quantas cenas o usuário pediu (null = decidir pela inteligência musical). */
  requestedCount: number | null
  /** Se o pedido menciona identidade do cantor/cena com o artista. */
  requiresSingerIdentity: boolean
  /** Se o pedido menciona banda/elenco. */
  requiresBandIdentity: boolean
  /** Se o pedido menciona cenário/local/palco. */
  requiresScenario: boolean
  /** Prompts/ideias extraídas do texto (o usuário é soberano; nada é inventado aqui). */
  proposals: DirectorProposedExpansionScene[]
}

export interface ChatFlowDispatchResult {
  ok: boolean
  /** Sessão de expansão criada/reutilizada (mesmo store das expansões cinematográficas). */
  sessionId: string | null
  /** Referência(s) aprovada(s) resolvida(s) e verificadas em disco (Fase 02). */
  references: Array<{ refId: string; path: string; label?: string }>
  /** Planejamento registrado (planOnly nesta etapa: sem consumo de crédito). */
  plannedCount: number
  planOnly: boolean
  /** Franquia/política aplicada (nunca escala modalidade da produção). */
  modalityPolicy: 'auto' | 'free_only' | 'allow_paid'
  error: string | null
}

const COUNT_RE = /(\d+)\s*(?:cena|planos|imagens|shots|takes|b-?rolls?|videos?|clipes?)/i
const SINGER_RE = /\b(cantor|cantora|artista|voz|vocal|character\s*sheet|prancha)\b/i
const BAND_RE = /\b(banda|banda completa|músicos?|musicista|elenco|ensemble)\b/i
const SCENARIO_RE = /\b(cen[áa]rio|palco|local|ambienta[çc][aã]o|arquitetura|cityscape|rua|est[úu]dio)\b/i

/**
 * Interpreta um pedido livre do usuário em propostas estruturadas de expansão.
 * Função pura e determinística — a interpretação criativa fina continua sendo do AI Director;
 * aqui apenas convertemos a intenção textual em propostas que o motor existente consome.
 */
export function interpretChatVisualRequest(userText: string): ChatVisualRequest {
  const text = String(userText ?? '').trim()
  const countMatch = text.match(COUNT_RE)
  const requestedCount = countMatch ? Math.max(1, Math.min(30, Number(countMatch[1]))) : null
  const proposals: DirectorProposedExpansionScene[] = []
  if (text) {
    proposals.push({
      artisticPurpose: text.slice(0, 400),
      category: 'authorial',
      creativeRationale: 'Pedido direto do usuário pelo chat do editor (Integração Criativa com Flow).',
      musicalSection: 'chat',
      suggestedTimestampSec: 0,
      desiredTimelineDurationSec: 8,
      videoPrompt: text.slice(0, 1200),
      imagePrompt: text.slice(0, 1200),
      requiresIdentityContinuity: SINGER_RE.test(text),
      preserveStageMap: SCENARIO_RE.test(text),
      requiredReferenceIds: [],
      insertionStrategy: 'new_broll_layer',
    })
  }
  return {
    userText: text,
    requestedCount,
    requiresSingerIdentity: SINGER_RE.test(text),
    requiresBandIdentity: BAND_RE.test(text),
    requiresScenario: SCENARIO_RE.test(text),
    proposals,
  }
}

/** Resolve as referências aprovadas da produção vinculada (Fase 02) para uso no dispatch. */
export function resolveApprovedReferencesForDispatch(projectId: string): Array<{ refId: string; path: string; label?: string }> {
  try {
    const project = editorRepository.getProject(projectId)
    if (!project) return []
    const resolution: ProjectReferenceResolution | null = resolveEditorProjectReferences(project)
    if (!resolution) return []
    const refs: Array<{ refId: string; path: string; label?: string }> = []
    const seen = new Set<string>()
    for (const entry of resolution.entries) {
      if (!entry.path || seen.has(entry.path)) continue
      seen.add(entry.path)
      refs.push({ refId: entry.refId, path: entry.path, label: entry.label })
    }
    return refs
  } catch {
    return []
  }
}

/**
 * Despacha um pedido de criação visual do chat para o motor de expansão existente.
 *
 * nesta etapa: `planOnly = true` por padrão — planeja, valida deduplicação, resolve referências
 * aprovadas e persiste a sessão SEM consumir créditos (validação com fixtures/mocks pedida pelo
 * usuário). O disparo remoto real permanece sob a política de franquia Google AI Ultra existente.
 */
export async function dispatchChatVisualRequest(input: {
  projectId: string
  userText: string
  /** Força o disparo remoto real (requer autorização explícita do usuário + franquia). */
  liveDispatch?: boolean
  planOnly?: boolean
  /** Permissões efetivas de liberdade criativa resolvidas pelo Editor (quando não há run vinculado). */
  creativeFreedom?: Partial<ProductionCreativeFreedomPermissions> | null
}): Promise<ChatFlowDispatchResult> {
  const project = editorRepository.getProject(input.projectId)
  if (!project) {
    return { ok: false, sessionId: null, references: [], plannedCount: 0, planOnly: true, modalityPolicy: 'auto', error: 'Projeto do Editor não encontrado.' }
  }
  const interpretation = interpretChatVisualRequest(input.userText)
  if (!interpretation.userText) {
    return { ok: false, sessionId: null, references: [], plannedCount: 0, planOnly: true, modalityPolicy: 'auto', error: 'Pedido vazio.' }
  }

  const forbidPaid = process.env.ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS === '1'
  const planOnly = input.planOnly === true || forbidPaid || input.liveDispatch !== true

  // Referências aprovadas da produção (Fase 02 + grafo canônico), verificadas em disco.
  const references = resolveApprovedReferencesForDispatch(input.projectId)

  // runId + vínculo Flow da produção (mecanismos existentes; nunca escala modalidade).
  let runId: string | null = project.aiStudioRunId ?? null
  let explicitFlowProjectId: string | null = null
  let selectedVideoModel = 'Veo 3.1 - Lite [Lower Priority]'
  let selectedImageModel: string | null = null
  let persistedFreedom: Partial<ProductionCreativeFreedomPermissions> | null = null
  try {
    const runs = typeof aiStudioRepository.listAllRuns === 'function' ? aiStudioRepository.listAllRuns() : []
    const linked =
      runs.find((r) => r.id === project.aiStudioRunId) ??
      runs.find((r) => r.editorProjectId === project.id) ??
      (project.musicProjectId ? runs.find((r) => r.projectId === project.musicProjectId) : null)
    if (linked) {
      runId = linked.id
      const binding = persistentProductionQueueStore.getFlowProjectBinding(linked.id)
      if (binding?.flowProjectId?.trim()) explicitFlowProjectId = binding.flowProjectId.trim()
      if (linked.brollModel?.trim()) selectedVideoModel = linked.brollModel.trim()
      const resolvedImg = resolveRunSceneImageModel(linked)
      if (resolvedImg) selectedImageModel = resolvedImg
      if (linked.productionConfig?.creativeFreedom) {
        persistedFreedom = linked.productionConfig.creativeFreedom
      }
    }
  } catch {
    /* banco indisponível em testes */
  }

  let modalityPolicy: 'auto' | 'free_only' | 'allow_paid' = 'auto'
  try {
    if (runId && typeof aiStudioRepository.getRun === 'function') {
      const linkedRun = aiStudioRepository.getRun(runId)
      const cfg = (linkedRun?.productionConfig ?? {}) as Record<string, unknown>
      const rawMod = String(cfg.flowModality ?? cfg.flowModalityPolicy ?? '').trim().toLowerCase()
      if (rawMod === 'free_only' || rawMod === 'free') modalityPolicy = 'free_only'
      else if (rawMod === 'allow_paid') modalityPolicy = 'allow_paid'
      if (!persistedFreedom && linkedRun?.productionConfig?.creativeFreedom) {
        persistedFreedom = linkedRun.productionConfig.creativeFreedom
      }
      if (linkedRun?.brollModel?.trim()) selectedVideoModel = linkedRun.brollModel.trim()
      const resolvedImg = resolveRunSceneImageModel(linkedRun)
      if (resolvedImg) selectedImageModel = resolvedImg
    }
  } catch {
    /* mantém auto */
  }

  const assets = editorRepository.listAssets(project.id)
  const timeline: EditorTimeline = project.timeline
  const musicalMap = buildRichMusicalEditingMap({
    durationSec: Math.max(30, ...timeline.clips.map((c) => c.start + (c.outPoint - c.inPoint))),
    estimatedBpm: null,
    genreHint: project.name,
  })

  const outputRootDir = path.join(getUserDataPath(), 'editor', 'expansion-chat')
  fs.mkdirSync(outputRootDir, { recursive: true })

  const freedom: ProductionCreativeFreedomPermissions = {
    ...DEFAULT_PRODUCTION_CREATIVE_FREEDOM,
    ...(persistedFreedom ?? {}),
    ...(input.creativeFreedom ?? {}),
  }

  try {
    const session = await defaultCinematicExpansionOrchestrator.planAndLaunchExpansion({
      productionId: project.musicProjectId || project.id,
      runId,
      editorProjectId: project.id,
      ownerUserId: 'local_default',
      projectName: project.musicName || project.name,
      artistId: project.channelId || project.channelName || 'default_artist',
      artistName: project.channelName || 'Atlas Studio',
      genreOrStyle: project.name,
      visualPalette: undefined,
      stageMapSummary: null,
      artistRules: [],
      approvedReferencePaths: references,
      explicitFlowProjectId,
      providerUsed: 'chat_visual_request',
      modelUsed: null,
      timeline,
      assets,
      musicalMap,
      continuity: {
        analyzedClipsCount: timeline.clips.length,
        realMediaInspectedCount: 0,
        continuityScore: 85,
        issues: [],
        visualRepetitionRate: 0.3,
      },
      brief: {
        briefId: `chat-vis-${Date.now().toString(36)}`,
        musicName: project.musicName || project.name,
        artistName: project.channelName || 'Atlas Studio',
        visualLanguage: 'Pedido criativo direto do usuário pelo chat do editor.',
        emotionalIntent: interpretation.userText.slice(0, 300),
        narrativeStrategy: 'Integração criativa com Flow: propostas do usuário atravessam o motor de expansão existente.',
        editingRhythm: {
          cadenceDescription: 'Decidido pela IA dentro do motor de expansão.',
          targetShotDurationSec: { min: 2, max: 10 },
          restraintPreferred: false,
          avoidMechanicalBeatCutting: true,
        },
        photographicTreatment: {
          lookDescription: '',
          baseColorGrade: { exposure: 0, contrast: 1, saturation: 1, temperature: 5600 },
          climaxColorGrade: { exposure: 0, contrast: 1, saturation: 1, temperature: 5600 },
          bridgeColorGrade: { exposure: 0, contrast: 1, saturation: 1, temperature: 5600 },
        },
        cutBehavior: '',
        continuityStrategy: '',
        graphicElements: {
          approach: '',
          useCustomCodeLab: false,
          useHyperFramesAlpha: false,
          typographyMood: 'editorial_minimal',
          avoidTemplateIds: [],
        },
        openingStrategy: { kind: 'atmospheric_landscape_slow_burn', description: '' },
        climaxConstruction: { kind: 'parallel_narrative_convergence', description: '' },
        endingStrategy: { kind: 'lingering_visual_silence_fade', description: '' },
        stockMediaNeeds: [],
        flowExpansionOpportunities: [],
        researchPrinciplesApplied: [],
        memoryDifferentiationNotes: [],
      },
      memoryDiagnosis: {
        artistId: project.channelId || 'default_artist',
        analyzedProductionsCount: 0,
        identityAnchorsToPreserve: [],
        avoidRepeatingEffects: [],
        avoidRepeatingTransitions: [],
        avoidRepeatingTitleTemplates: [],
        avoidRepeatingOpeningPatterns: [],
        avoidRepeatingEndingPatterns: [],
        repetitionAlerts: [],
        simplicityPermitted: true,
        summary: '',
      },
      directorProposals: interpretation.proposals,
      allowFlowNewImages: Boolean(freedom.allowFlowNewImages ?? freedom.allowFlowComplementaryScenes),
      allowFlowBrollVideos: Boolean(freedom.allowFlowComplementaryScenes || planOnly),
      allowComfyPerformances: false,
      quantityMode: interpretation.requestedCount ? 'custom' : freedom.brollExpansionQuantityMode ?? 'intelligent',
      customCount: interpretation.requestedCount ?? freedom.brollExpansionCustomCount ?? null,
      selectedVideoModel,
      selectedImageModel,
      flowModalityPolicy: modalityPolicy,
      outputRootDir,
      planOnly,
      autoInsertIntoTimeline: false,
    })

    logger.info('editor.chat_flow_visual_dispatched', {
      projectId: project.id,
      sessionId: session.sessionId,
      plannedCount: session.requests.length,
      planOnly,
      modalityPolicy,
      referencesResolved: references.length,
      forbidPaid,
    })

    return {
      ok: true,
      sessionId: session.sessionId,
      references: references.map((r) => ({ refId: r.refId, path: r.path, label: r.label })),
      plannedCount: session.requests.length,
      planOnly,
      modalityPolicy,
      error: null,
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    logger.warn('editor.chat_flow_visual_dispatch_failed', { projectId: project.id, error: message })
    return { ok: false, sessionId: null, references: [], plannedCount: 0, planOnly: true, modalityPolicy, error: message }
  }
}