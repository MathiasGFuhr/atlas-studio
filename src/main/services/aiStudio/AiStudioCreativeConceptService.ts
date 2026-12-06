import {
  auditCreativeOriginality,
  isGenericHomepageUrl,
  type OriginalityAuditReport,
} from '../../../shared/aiStudio/originalityComparator'
import { buildCinematographicBlueprint } from '../../../shared/aiStudio/cinematographicDirector'
import {
  PERMANENT_IDENTITY_ELEMENTS,
  REFERENCE_WARDROBE_POLICY,
  VARIABLE_PRODUCTION_ELEMENTS,
} from '../../../shared/aiStudio/artistIdentityContinuity'
import type {
  AiStudioProductionFormat,
  AiStudioRun,
  ArtistIdentityProfile,
  CreativeConceptProposal,
  ResearchReferenceRecord,
} from '../../../shared/aiStudio/types'
import { AntigravityService } from '../antigravity/AntigravityService'
import { resolveEffectiveStageDirector } from '../../../shared/aiStudio/productionDirectorConfig'
import {
  AiStudioStructuredAiRouter,
  type AiStudioStructuredStepRunner,
} from './AiStudioStructuredAiRouter'
import {
  AiTurnPausedError,
  isAiTurnPausedError,
  type AiTurnPhase,
  type AiTurnProgressEvent,
} from '../agents/aiTurnTracker'
import {
  PERMANENT_ARTIST_IDENTITY_CONTINUITY_DIRECTIVE,
  PERMANENT_INSTRUMENTAL_LTX25_DIRECTIVE,
  PERMANENT_LIPSYNC_FRAMING_DIRECTIVE,
  PERMANENT_PHOTOREALISTIC_CLEAN_ATMOSPHERE_DIRECTIVE,
} from './AiStudioSpecialistOrchestrator'
import type { AtlasToolsExecutor } from './AtlasToolsExecutor'
import type { MusicCaption } from '../../../shared/musicAnalysis'
import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { projectRepository } from '../../repositories/projectRepository'

export interface CreativeGenerationProgressDetail {
  phase?: AiTurnPhase
  stageLabel?: string
  conversationId?: string | null
  attempt?: number
  maxAttempts?: number
  confirmedStillProcessing?: boolean
}

export interface CreativeGenerationContext {
  ownerUserId: string
  projectId: string
  projectName: string
  projectDescription: string
  channelId: string | null
  channelName: string | null
  run: AiStudioRun
  durationSec: number
  officialLyrics: string
  alignedCaptions: MusicCaption[]
  cutsCount: number
  measuredAudioSummary: {
    durationSec: number
    firstVocalEntrySec: number | null
    lastVocalExitSec: number | null
    majorSilenceWindows: Array<{ start: number; end: number; duration: number }>
    energyArc15sWindows: Array<{ startSec: number; endSec: number; avgRms: number; peakRms: number }>
    detectedOnsetsCount: number
  }
  artistProfile: ArtistIdentityProfile | null
  existingResearchSources: ResearchReferenceRecord[]
  signal?: AbortSignal
  onProgress?: (
    stage: 'generating_research' | 'generating_concepts' | 'auditing_originality',
    detail?: CreativeGenerationProgressDetail,
  ) => void
}

export interface CreativeGenerationResult {
  researchSources: ResearchReferenceRecord[]
  concepts: CreativeConceptProposal[]
  originalityReports: Array<{ slotIndex: number; report: OriginalityAuditReport }>
}

export interface CreativeConceptGenerator {
  generateResearchAndThreeConcepts(
    ctx: CreativeGenerationContext,
    executor: AtlasToolsExecutor,
  ): Promise<CreativeGenerationResult>
}

const VALID_CONCEPT_FORMATS = [
  'live_show',
  'studio',
  'acoustic',
  'narrative',
  'cinematic',
  'hybrid',
  'documentary',
] as const

type ValidConceptFormat = (typeof VALID_CONCEPT_FORMATS)[number]

const RESEARCH_SOURCES_JSON_SCHEMA = {
  type: 'object',
  properties: {
    sources: {
      type: 'array',
      minItems: 5,
      maxItems: 10,
      items: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          url: { type: 'string' },
          observation: { type: 'string' },
          originalAdaptation: { type: 'string' },
        },
        required: ['title', 'url', 'observation', 'originalAdaptation'],
      },
    },
  },
  required: ['sources'],
}

const THREE_CONCEPTS_JSON_SCHEMA = {
  type: 'object',
  properties: {
    concepts: {
      type: 'array',
      minItems: 3,
      maxItems: 3,
      items: {
        type: 'object',
        properties: {
          slotIndex: { type: 'integer', minimum: 1, maximum: 3 },
          title: { type: 'string' },
          artisticConcept: { type: 'string' },
          format: { type: 'string', enum: [...VALID_CONCEPT_FORMATS] },
          musicalJustification: { type: 'string' },
          summaryScript: { type: 'string' },
          locations: { type: 'array', items: { type: 'string' }, minItems: 1 },
          wardrobeLooks: { type: 'array', items: { type: 'string' }, minItems: 1 },
          bandParticipation: { type: 'string' },
          microphoneRequirement: { type: 'string' },
          cinematographyLanguage: { type: 'string' },
          artistMovementDirection: { type: 'string' },
          lipsyncStrategy: { type: 'string' },
          brollStrategy: { type: 'string' },
          editingStrategy: { type: 'string' },
          technicalComplexity: { type: 'string' },
          estimatedVocalScenes: { type: 'integer', minimum: 1, maximum: 60 },
          estimatedBrollScenes: { type: 'integer', minimum: 1, maximum: 60 },
        },
        required: [
          'slotIndex',
          'title',
          'artisticConcept',
          'format',
          'musicalJustification',
          'summaryScript',
          'locations',
          'wardrobeLooks',
          'bandParticipation',
          'microphoneRequirement',
          'cinematographyLanguage',
          'artistMovementDirection',
          'lipsyncStrategy',
          'brollStrategy',
          'editingStrategy',
          'technicalComplexity',
          'estimatedVocalScenes',
          'estimatedBrollScenes',
        ],
      },
    },
  },
  required: ['concepts'],
}

function clampText(raw: string, maxChars: number): string {
  const clean = String(raw ?? '').trim()
  if (clean.length <= maxChars) return clean
  return `${clean.slice(0, Math.max(0, maxChars - 18)).trim()} [... truncado]`
}

function normalizeValidSpecificUrl(rawUrl: string): string | null {
  const trimmed = String(rawUrl ?? '').trim()
  if (!trimmed) return null
  const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`
  try {
    const parsed = new URL(candidate)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
    if (isGenericHomepageUrl(parsed.href)) return null
    return parsed.href
  } catch {
    return null
  }
}

function normalizeFormat(raw: unknown, fallback: AiStudioProductionFormat): ValidConceptFormat {
  const val = String(raw ?? '').trim().toLowerCase()
  if ((VALID_CONCEPT_FORMATS as readonly string[]).includes(val)) {
    return val as ValidConceptFormat
  }
  if (fallback !== 'ai_decides' && (VALID_CONCEPT_FORMATS as readonly string[]).includes(fallback)) {
    return fallback as ValidConceptFormat
  }
  return 'hybrid'
}

function sanitizeStringArray(raw: unknown, fallbackItem: string): string[] {
  if (!Array.isArray(raw)) return [fallbackItem]
  const items = raw
    .map((item) => String(item ?? '').trim())
    .filter((item) => item.length > 0)
    .slice(0, 8)
  return items.length > 0 ? items : [fallbackItem]
}

function formatSec(sec: number | null): string {
  if (sec == null || !Number.isFinite(sec)) return 'n/d'
  const m = Math.floor(sec / 60)
  const s = Math.floor(sec % 60)
  return `${m}:${String(s).padStart(2, '0')} (${sec.toFixed(1)}s)`
}

function buildCompactArtistSummary(profile: ArtistIdentityProfile | null, channelName: string | null): string {
  if (!profile) {
    return `Artista: ${channelName || 'Artista principal'}. Sem perfil de identidade permanente cadastrado ainda.`
  }
  const bandLines =
    profile.bandMembers.length > 0
      ? profile.bandMembers
          .map(
            (m) =>
              `- ${m.name} (${m.musicalRole || m.instrument || 'músico'}, instrumento oficial: ${m.officialInstrument || m.instrument || 'a definir'})`,
          )
          .join('\n')
      : '- Sem integrantes fixos cadastrados (avaliar formação coerente com o arranjo da faixa).'
  const instruments =
    (profile.referenceInstruments ?? []).map((i) => i.name).join(', ') || 'conforme arranjo musical'
  const mics =
    (profile.referenceMicrophones ?? []).map((m) => m.name).join(', ') || 'microfone discreto adequado à estética'
  const avoid = (profile.musicalIdentity?.avoidVisualElements ?? []).join('; ') || 'nenhum bloqueio extra'
  const wardrobePrefs = (profile.wardrobePreferences?.preferredStyles ?? []).join(', ') || 'elegância orgânica contemporânea'
  const wardrobeAvoid = (profile.wardrobePreferences?.avoidStyles ?? []).join(', ') || 'excessos artificiais'
  const tattoos =
    (profile.tattoos ?? [])
      .map((t) => `${t.description} (${t.anatomicalLocation}/${t.anatomicalSide}, nunca espelhar)`)
      .join('; ') || profile.distinctiveMarks || 'preservar identidade física das pranchas oficiais'

  return [
    `Artista: ${profile.stageName} (formação: ${profile.formationType || 'band'})`,
    `Identidade musical: gêneros=[${(profile.musicalIdentity?.genres ?? []).join(', ')}]; persona="${clampText(profile.musicalIdentity?.artisticPersona || '', 240)}"; assinatura visual="${clampText(profile.musicalIdentity?.visualSignature || '', 240)}"`,
    `Características imutáveis / tatuagens: ${clampText(profile.immutablePhysicalTraits || profile.facialIdentityNotes || '', 240)} | Tatuagens: ${clampText(tattoos, 220)}`,
    `Preferências de figurino: ${clampText(wardrobePrefs, 180)} | Evitar: ${clampText(wardrobeAvoid, 160)}`,
    `REGRA DE FIGURINO: ${REFERENCE_WARDROBE_POLICY}`,
    `Instrumentos de referência: ${clampText(instruments, 180)} | Microfones: ${clampText(mics, 180)}`,
    `Evitar visualmente: ${clampText(avoid, 180)}`,
    `Banda cadastrada:\n${bandLines}`,
  ].join('\n')
}

function buildCompactHistoryBlock(channelId: string | null, projectId: string, ownerUserId: string): {
  promptBlock: string
  corpus: {
    previousConcepts: Array<{ title: string; artisticConcept?: string; summaryScript?: string }>
    previousLocations: string[]
    previousWardrobes: string[]
    previousScripts: string[]
    previousBrolls: string[]
    rejectedScenes: string[]
    includeKnowledgeDocExemplars: boolean
  }
} {
  const catalogProjects = channelId
    ? projectRepository
        .list({ projectType: 'music' })
        .filter((p) => p.channelId === channelId && p.id !== projectId)
    : []
  const pastConcepts = channelId
    ? aiStudioRepository.listArtistPastConcepts(channelId, ownerUserId).filter((c) => c.projectId !== projectId)
    : []
  const rejectedEvents = channelId
    ? aiStudioRepository
        .listDecisionEvents({ ownerUserId, channelId })
        .filter((e) => e.decision === 'rejected')
    : []
  const memories = [
    ...aiStudioRepository.listMemoryItems({ ownerUserId, scope: 'user', includeCandidates: false }),
    ...(channelId
      ? aiStudioRepository.listMemoryItems({
          ownerUserId,
          scope: 'artist',
          channelId,
          includeCandidates: false,
        })
      : []),
  ]

  const pastLines: string[] = []
  for (const p of catalogProjects.slice(0, 6)) {
    pastLines.push(`- Projeto anterior "${p.name}": ${clampText(p.description, 160)}`)
  }
  for (const c of pastConcepts.slice(0, 8)) {
    pastLines.push(
      `- Conceito anterior "${c.title}" (${c.format}): locações=[${c.locations.join(', ')}]; figurinos=[${c.wardrobeLooks.join(', ')}]`,
    )
  }
  if (memories.length > 0) {
    pastLines.push(
      `- Preferências confirmadas: ${memories
        .slice(0, 6)
        .map((m) => `${m.memoryKey}=${JSON.stringify(m.memoryValue)}`)
        .join(' | ')}`,
    )
  }

  return {
    promptBlock:
      pastLines.length > 0
        ? clampText(pastLines.join('\n'), 2200)
        : 'Nenhum clipe anterior registrado no histórico do artista.',
    corpus: {
      previousConcepts: pastConcepts.map((c) => ({
        title: c.title,
        artisticConcept: c.artisticConcept,
        summaryScript: c.summaryScript,
      })),
      previousLocations: [
        ...catalogProjects.map((p) => `${p.name}: ${p.description}`),
        ...pastConcepts.flatMap((c) => c.locations),
      ],
      previousWardrobes: [
        ...catalogProjects.map((p) => p.description),
        ...pastConcepts.flatMap((c) => c.wardrobeLooks),
      ],
      previousScripts: [
        ...catalogProjects.map((p) => p.description),
        ...pastConcepts.map((c) => c.summaryScript).filter(Boolean),
      ],
      previousBrolls: pastConcepts.map((c) => c.brollStrategy).filter(Boolean),
      rejectedScenes: rejectedEvents.map((e) => e.reason),
      includeKnowledgeDocExemplars: true,
    },
  }
}

function buildAudioAndLyricsBrief(ctx: CreativeGenerationContext): string {
  const arcSummary = ctx.measuredAudioSummary.energyArc15sWindows
    .slice(0, 22)
    .map((w) => `${Math.round(w.startSec)}-${Math.round(w.endSec)}s:rms=${w.avgRms.toFixed(3)}`)
    .join(' | ')
  const silenceSummary =
    ctx.measuredAudioSummary.majorSilenceWindows
      .slice(0, 8)
      .map((s) => `${s.start.toFixed(1)}-${s.end.toFixed(1)}s (${s.duration.toFixed(1)}s)`)
      .join(', ') || 'nenhum silêncio longo (>1.2s)'
  const cuesSample = ctx.alignedCaptions
    .slice(0, 24)
    .map((c) => `[${c.start.toFixed(1)}s-${c.end.toFixed(1)}s] ${c.text}`)
    .join('\n')

  return [
    `Música: "${ctx.projectName}" | Idioma: ${ctx.run.language || 'pt-BR'} | Proporção: ${ctx.run.aspectRatio} | Formato solicitado: ${ctx.run.requestedFormat}`,
    `Duração real medida do áudio master: ${formatSec(ctx.measuredAudioSummary.durationSec)} | Entrada vocal: ${formatSec(ctx.measuredAudioSummary.firstVocalEntrySec)} | Saída vocal: ${formatSec(ctx.measuredAudioSummary.lastVocalExitSec)} | Cortes naturais planejados: ${ctx.cutsCount} | Onsets: ${ctx.measuredAudioSummary.detectedOnsetsCount}`,
    `Janelas de respiro/silêncio: ${silenceSummary}`,
    `Curva de energia (15s): ${clampText(arcSummary, 700)}`,
    `Estilo musical (Suno / arranjo): ${clampText(ctx.run.sunoStyle || 'não informado', 900)}`,
    `Notas criativas do usuário: ${clampText(ctx.run.userCreativeNotes || 'sem restrições extras', 700)}`,
    `Letra oficial:\n${clampText(ctx.officialLyrics || '(instrumental / sem letra informada)', 2600)}`,
    cuesSample ? `Amostra de cues alinhados no tempo real:\n${clampText(cuesSample, 1800)}` : '',
  ]
    .filter(Boolean)
    .join('\n\n')
}

interface RawConceptItem {
  slotIndex?: number
  title?: string
  artisticConcept?: string
  format?: string
  musicalJustification?: string
  summaryScript?: string
  locations?: unknown
  wardrobeLooks?: unknown
  bandParticipation?: string
  microphoneRequirement?: string
  cinematographyLanguage?: string
  artistMovementDirection?: string
  lipsyncStrategy?: string
  brollStrategy?: string
  editingStrategy?: string
  technicalComplexity?: string
  estimatedVocalScenes?: number
  estimatedBrollScenes?: number
}

/**
 * Orquestra os agentes especialistas de Pesquisa Audiovisual (`research`) e
 * Direção Criativa (`creative_direction`) usando a IA selecionada para a produção
 * (`claude`, `codex` ou `antigravity`), sem consumir créditos de Google Flow, Veo 3 ou RunPod.
 */
export class AiStudioCreativeConceptService implements CreativeConceptGenerator {
  private readonly agy: AntigravityService | null
  private readonly aiRouter: AiStudioStructuredStepRunner

  constructor(agy?: AntigravityService, aiRouter?: AiStudioStructuredStepRunner | null) {
    this.agy = agy ?? null
    this.aiRouter =
      aiRouter ??
      new AiStudioStructuredAiRouter({
        antigravityService: this.agy ?? new AntigravityService(),
      })
  }

  async generateResearchAndThreeConcepts(
    ctx: CreativeGenerationContext,
    executor: AtlasToolsExecutor,
  ): Promise<CreativeGenerationResult> {
    if (ctx.signal?.aborted) {
      throw new AiTurnPausedError()
    }
    const stageDirector = resolveEffectiveStageDirector(ctx.run.productionConfig, 'creative_direction')
    if (ctx.signal?.aborted) {
      throw new AiTurnPausedError()
    }

    const forwardAiStatus = (
      stage: 'generating_research' | 'generating_concepts' | 'auditing_originality',
      ev: AiTurnProgressEvent,
    ) => {
      if (ev.phase === 'completed' || ev.phase === 'failed' || ev.phase === 'paused') return
      ctx.onProgress?.(stage, {
        phase: ev.phase,
        stageLabel: ev.message,
        conversationId: ev.conversationId ?? null,
        attempt: ev.attempt,
        maxAttempts: ev.maxAttempts,
        confirmedStillProcessing: ev.confirmedStillProcessing,
      })
    }

    const extractValidResearchSources = (
      rawResearch: Record<string, unknown>,
      accessedAt: string,
    ): Array<{
      title: string
      url: string
      accessedAt: string
      visuallyInspected: boolean
      accessMode: 'metadata_or_article_verified'
      observation: string
      originalAdaptation: string
    }> => {
      const rawList = Array.isArray(rawResearch.sources) ? rawResearch.sources : []
      const validSources: Array<{
        title: string
        url: string
        accessedAt: string
        visuallyInspected: boolean
        accessMode: 'metadata_or_article_verified'
        observation: string
        originalAdaptation: string
      }> = []

      for (const item of rawList) {
        if (!item || typeof item !== 'object') continue
        const rec = item as Record<string, unknown>
        const title = String(rec.title ?? '').trim()
        const url = normalizeValidSpecificUrl(String(rec.url ?? ''))
        const observation = String(rec.observation ?? '').trim()
        const originalAdaptation = String(rec.originalAdaptation ?? '').trim()
        if (title.length < 3 || !url || observation.length < 10 || originalAdaptation.length < 10) continue
        validSources.push({
          title,
          url,
          accessedAt,
          visuallyInspected: false,
          accessMode: 'metadata_or_article_verified',
          observation,
          originalAdaptation,
        })
      }
      return validSources
    }

    const validateRawConceptsComplete = (
      raw: Record<string, unknown>,
    ): { valid: true; items: RawConceptItem[] } | { valid: false; reason: string } => {
      const arr = Array.isArray(raw.concepts) ? (raw.concepts as RawConceptItem[]) : []
      if (arr.length < 3) {
        return {
          valid: false,
          reason: `O agente de direção criativa retornou apenas ${arr.length} conceito(s) (obrigatório gerar 3 conceitos comparáveis completos).`,
        }
      }
      const topThree = arr.slice(0, 3)
      for (let idx = 0; idx < 3; idx += 1) {
        const item = topThree[idx]
        const slotIndex = idx + 1
        const title = String(item?.title ?? '').trim()
        const musicalJustification = String(item?.musicalJustification ?? '').trim()
        const summaryScript = String(item?.summaryScript ?? '').trim()
        if (title.length < 2 || musicalJustification.length < 10 || summaryScript.length < 10) {
          return {
            valid: false,
            reason: `Conceito da Opção ${slotIndex} veio incompleto do agente de direção criativa (resposta parcial não pode ser aceita).`,
          }
        }
      }
      return { valid: true, items: topThree }
    }

    const authContext = { authenticatedUserId: ctx.ownerUserId, authVerified: true }
    const artistSummary = buildCompactArtistSummary(ctx.artistProfile, ctx.channelName)
    const history = buildCompactHistoryBlock(ctx.channelId, ctx.projectId, ctx.ownerUserId)
    const audioBrief = buildAudioAndLyricsBrief(ctx)

    // Estágio 1: Agente Especialista de Pesquisa Audiovisual (`research`)
    let researchSources = ctx.existingResearchSources
    if (researchSources.length < 3) {
      ctx.onProgress?.('generating_research', {
        phase: 'running',
        stageLabel: 'Pesquisando referências cinematográficas e audiovisuais...',
        confirmedStillProcessing: true,
      })
      const researchPrompt = [
        'Você é o Especialista 1 — Pesquisa Cinematográfica e Audiovisual do Atlas AI Studio.',
        'Sua tarefa é produzir de 6 a 8 referências reais, específicas e verificáveis (videoclipes musicais relevantes ao gênero/atmosfera, artigos técnicos de direção de fotografia, iluminação motivada, direção de performance ou edição musical) para embasar a direção criativa desta música.',
        'REGRAS OBRIGATÓRIAS:',
        '- Responda em Português do Brasil.',
        '- Cada `url` deve ser uma URL HTTPS específica de artigo, página de obra, IMDB, StudioBinder, No Film School, American Cinematographer ou canal/vídeo específico (PROIBIDO usar homepage genérica como https://youtube.com/ ou https://imdb.com/).',
        '- Em `observation`, descreva tecnicamente o que torna aquela obra/artigo relevante (luz, câmera, ritmo, encenação, paleta).',
        '- Em `originalAdaptation`, explique como adaptar o princípio cinematográfico de forma 100% original para esta música, sem copiar cenários nem clichês.',
        '- NÃO repetir locações ou conceitos já usados nos projetos anteriores deste artista.',
        '',
        '=== DADOS REAIS DA MÚSICA ===',
        audioBrief,
        '',
        '=== ARTISTA ===',
        artistSummary,
        '',
        '=== HISTÓRICO ANTI-REPETIÇÃO DO ARTISTA ===',
        history.promptBlock,
        '',
        'Retorne EXCLUSIVAMENTE JSON válido no schema solicitado.',
      ].join('\n')

      const rawResearchOutcome = await this.aiRouter.runStructuredStep({
        provider: stageDirector.provider,
        stageId: 'creative_direction',
        model: stageDirector.model,
        effort: stageDirector.effort ?? 'medium',
        schemaFile: 'ai-studio-research-sources-schema.json',
        schema: RESEARCH_SOURCES_JSON_SCHEMA,
        prompt: clampText(researchPrompt, 15_500),
        invalidMessage: 'O agente de pesquisa não retornou fontes válidas em JSON estruturado.',
        timeoutMs: 210_000,
        printTimeout: '3m',
        requestKey: `creative_research:${ctx.run.id}`,
        signal: ctx.signal,
        trackLiveness: true,
        onStatus: (ev) => forwardAiStatus('generating_research', ev),
        validateResult: (raw) => {
          const valid = extractValidResearchSources(raw, new Date().toISOString())
          if (valid.length < 3) {
            return {
              valid: false,
              reason: `O agente de pesquisa retornou apenas ${valid.length} fonte(s) válida(s) com URL específica (mínimo 3).`,
              recoverable: true,
            }
          }
          return { valid: true }
        },
      })
      const rawResearch = rawResearchOutcome.data

      if (ctx.signal?.aborted) {
        throw new AiTurnPausedError()
      }

      const validSources = extractValidResearchSources(rawResearch, new Date().toISOString())
      if (validSources.length < 3) {
        throw new Error(
          `O agente de pesquisa retornou apenas ${validSources.length} fonte(s) válida(s) com URL específica (mínimo 3). Tente novamente.`,
        )
      }

      const saveRes = await executor.execute(
        'save_research_sources',
        {
          projectId: ctx.projectId,
          runId: ctx.run.id,
          ownerUserId: ctx.ownerUserId,
          requestId: `auto-research-${ctx.run.id}-${Date.now()}`,
          sources: validSources,
        },
        authContext,
      )
      if (saveRes.status !== 'ok') {
        throw new Error(saveRes.error?.message || 'Falha ao persistir fontes da pesquisa audiovisual.')
      }
      researchSources = aiStudioRepository.listResearchSources(ctx.run.id, ctx.ownerUserId)
    }

    if (ctx.signal?.aborted) {
      throw new AiTurnPausedError()
    }

    // Estágio 2: Agente Especialista de Direção Criativa (`creative_direction`) -> 3 Conceitos Comparáveis
    ctx.onProgress?.('generating_concepts', {
      phase: 'running',
      stageLabel: 'Elaborando os 3 conceitos criativos autorais sincronizados à música...',
      confirmedStillProcessing: true,
    })
    const researchBlock = researchSources
      .slice(0, 8)
      .map(
        (s, idx) =>
          `${idx + 1}. ${s.title} (${s.url})\n   Observação: ${clampText(s.observation, 180)}\n   Adaptação: ${clampText(s.originalAdaptation, 180)}`,
      )
      .join('\n')

    const cinematographicBlueprint = buildCinematographicBlueprint({
      projectName: ctx.projectName,
      officialLyrics: ctx.officialLyrics,
      sunoStyle: ctx.run.sunoStyle,
      userCreativeNotes: ctx.run.userCreativeNotes,
      requestedFormat: ctx.run.requestedFormat,
      presentationStyle: ctx.run.productionConfig?.presentationStyle ?? null,
      durationSec: ctx.durationSec,
      energyArc15sWindows: ctx.measuredAudioSummary.energyArc15sWindows,
      detectedOnsetsCount: ctx.measuredAudioSummary.detectedOnsetsCount,
      artistProfile: ctx.artistProfile,
      artistHistory: history.corpus.previousConcepts.map((c) => ({
        title: c.title,
        artisticConcept: c.artisticConcept,
        summaryScript: c.summaryScript,
        locations: history.corpus.previousLocations,
        wardrobeLooks: history.corpus.previousWardrobes,
      })),
    })

    const buildConceptsPrompt = (collisionRepairNotes?: string) =>
      [
        'Você é o Especialista 3 — Diretor Cinematográfico e Roteirista do Atlas AI Studio.',
        'Sua tarefa é criar EXATAMENTE 3 conceitos criativos substancialmente distintos e comparáveis (slotIndex 1, 2 e 3) para o videoclipe desta música, todos em Português do Brasil, prontos para aprovação humana.',
        '',
        '=== ASSINATURA CINEMATOGRÁFICA AUTORAL DESTA PRODUÇÃO ===',
        cinematographicBlueprint.promptDirectiveBlock,
        '',
        'REGRAS PERMANENTES OBRIGATÓRIAS:',
        `- ${PERMANENT_ARTIST_IDENTITY_CONTINUITY_DIRECTIVE}`,
        `- ${PERMANENT_LIPSYNC_FRAMING_DIRECTIVE}`,
        `- ${PERMANENT_INSTRUMENTAL_LTX25_DIRECTIVE}`,
        `- ${PERMANENT_PHOTOREALISTIC_CLEAN_ATMOSPHERE_DIRECTIVE}`,
        `- Elementos permanentes (imutáveis): ${PERMANENT_IDENTITY_ELEMENTS.join(', ')}.`,
        `- Elementos variáveis por produção (crie propostas inéditas): ${VARIABLE_PRODUCTION_ELEMENTS.join(', ')}.`,
        '- As 3 propostas devem ter universos visuais, locações, figurinos, paletas de cor, iluminação e abordagens cinematográficas REALMENTE diferentes entre si (ex.: Slot 1 no formato solicitado pelo usuário; Slot 2 e Slot 3 explorando formatos/abordagens complementares coerentes com a música, como hybrid, narrative, acoustic, cinematic, studio ou documentary). NÃO repita a mesma fórmula de iluminação âmbar + poeira suspensa + raios de luz + névoa entre os conceitos.',
        '- PROIBIDO repetir qualquer cenário, enredo ou figurino do histórico do artista abaixo ou clichês banidos (catedral de pedra/vitral, estação ferroviária, estufa botânica de vidro, deck sob árvore com óculos escuros, campo de trigo/lago, palco de LED azul, oficina de bicicletas/marcenaria/costura, pai acamado, bastidores técnicos, passagem de som, enrolar cabos, terno azul-petróleo 3 peças, camisa preta fosca lisa, camurça tabaco).',
        '- Cada conceito deve dar agência física clara ao cantor em `artistMovementDirection` (deslocamento, respiração cênica, interação com o espaço/instrumento/luz — nunca estático ou parado o clipe inteiro).',
        '- `bandParticipation` deve respeitar os instrumentos reais presentes na faixa (`sunoStyle`) e os músicos cadastrados (ou justificar organicamente a formação acústica/solo/banda). Quando o artista tiver banda cadastrada, NUNCA proponha palco vazio ou instrumentos cênicos parados sem os músicos tocando: solos/passagens instrumentais devem mostrar a banda ou o integrante tocando aquela parte da música, e cenas vocais com palco/instrumentos ao fundo devem ter a banda tocando atrás do cantor.',
        '- REGRA OBRIGATÓRIA PARA `live_show` / SHOW GOSPEL / ESTÁDIO / ARENA: Sempre que um conceito usar formato `live_show` ou ambientar a performance em estádio, arena, auditório ou show gospel ao vivo, é PROIBIDO ABSOLUTO propor estádio vazio, arquibancadas desertas ou palco em campo vazio! Exija obrigatoriamente plateia real numerosa adorando (mãos levantadas, rostos emocionados, luzes na arquibancada), iluminação real de grande show gospel (holofotes, refletores de palco, contra-luz quente, iluminação sobre o público) e direcione os B-rolls para cenas reais de plateia adorando e iluminação de show gospel.',
        '- `estimatedVocalScenes` e `estimatedBrollScenes` devem ser coerentes com a duração real medida da faixa e os cortes naturais planejados.',
        '',
        '=== DADOS REAIS DA MÚSICA ===',
        audioBrief,
        '',
        '=== IDENTIDADE PERMANENTE DO ARTISTA ===',
        artistSummary,
        '',
        '=== HISTÓRICO ANTI-REPETIÇÃO (PROIBIDO REPETIR) ===',
        history.promptBlock,
        '',
        '=== REFERÊNCIAS PESQUISADAS ===',
        clampText(researchBlock, 2200),
        collisionRepairNotes
          ? `\n=== CORREÇÕES OBRIGATÓRIAS DE ORIGINALIDADE (REVISÃO AUTOMÁTICA) ===\n${collisionRepairNotes}`
          : '',
        '',
        'Retorne EXCLUSIVAMENTE JSON válido com exatamente 3 conceitos em `concepts` (slotIndex 1, 2 e 3).',
      ]
        .filter(Boolean)
        .join('\n')

    const parseThreeConcepts = (raw: Record<string, unknown>): RawConceptItem[] => {
      const checked = validateRawConceptsComplete(raw)
      if (!checked.valid) {
        throw new Error(checked.reason)
      }
      return checked.items
    }

    let rawConceptsObj = (
      await this.aiRouter.runStructuredStep({
        provider: stageDirector.provider,
        stageId: 'creative_direction',
        model: stageDirector.model,
        effort: stageDirector.effort ?? 'medium',
        schemaFile: 'ai-studio-three-concepts-schema.json',
        schema: THREE_CONCEPTS_JSON_SCHEMA,
        prompt: clampText(buildConceptsPrompt(), 16_500),
        invalidMessage: 'O agente de direção criativa não retornou os 3 conceitos em JSON estruturado.',
        timeoutMs: 260_000,
        printTimeout: '4m',
        requestKey: `creative_concepts:${ctx.run.id}`,
        signal: ctx.signal,
        trackLiveness: true,
        onStatus: (ev) => forwardAiStatus('generating_concepts', ev),
        validateResult: (raw) => {
          const checked = validateRawConceptsComplete(raw)
          return checked.valid ? { valid: true } : { valid: false, reason: checked.reason, recoverable: true }
        },
      })
    ).data
    if (ctx.signal?.aborted) {
      throw new AiTurnPausedError()
    }
    let candidateItems = parseThreeConcepts(rawConceptsObj)

    // Estágio 3: Auditoria de Originalidade Semântica + 1 passe de refinamento se houver colisão grave
    ctx.onProgress?.('auditing_originality', {
      phase: 'running',
      stageLabel: 'Auditando originalidade semântica dos 3 conceitos...',
      confirmedStillProcessing: true,
    })
    const evaluateCandidates = (items: RawConceptItem[]) => {
      const refsForAudit = researchSources.slice(0, 4).map((s) => ({
        title: s.title,
        url: s.url,
        accessMode: s.accessMode,
        visuallyInspected: s.visuallyInspected,
        observation: s.observation,
        originalAdaptation: s.originalAdaptation,
      }))
      const registeredBand = (ctx.artistProfile?.bandMembers ?? []).map((m) => ({
        name: m.name,
        instrument: m.officialInstrument || m.instrument || m.musicalRole || '',
      }))
      return items.map((item, idx) => {
        const slotIndex = idx + 1
        const format = normalizeFormat(item.format, ctx.run.requestedFormat)
        const report = auditCreativeOriginality(
          {
            title: String(item.title ?? `Conceito ${slotIndex}`).trim(),
            format,
            artisticConcept: String(item.artisticConcept ?? '').trim(),
            summaryScript: String(item.summaryScript ?? '').trim(),
            locations: sanitizeStringArray(item.locations, 'Locação orgânica inédita'),
            wardrobeLooks: sanitizeStringArray(item.wardrobeLooks, 'Figurino autoral da produção'),
            bandParticipation: String(item.bandParticipation ?? '').trim(),
            artistMovementDirection: String(item.artistMovementDirection ?? '').trim(),
            brollStrategy: String(item.brollStrategy ?? '').trim(),
            researchReferences: refsForAudit,
            sunoStyle: ctx.run.sunoStyle,
            registeredBandMembers: registeredBand,
          },
          history.corpus,
        )
        return { slotIndex, report }
      })
    }

    let auditResults = evaluateCandidates(candidateItems)
    const hardCollisions = auditResults.flatMap((r) =>
      r.report.collisions
        .filter((c) => c.severity === 'error')
        .map((c) => `Slot ${r.slotIndex}: ${c.explanation}`),
    )

    if (hardCollisions.length > 0 && !ctx.signal?.aborted) {
      const repairNotes = hardCollisions.slice(0, 8).join('\n- ')
      try {
        rawConceptsObj = (
          await this.aiRouter.runStructuredStep({
            provider: stageDirector.provider,
            stageId: 'creative_direction',
            model: stageDirector.model,
            effort: stageDirector.effort ?? 'medium',
            schemaFile: 'ai-studio-three-concepts-schema.json',
            schema: THREE_CONCEPTS_JSON_SCHEMA,
            prompt: clampText(buildConceptsPrompt(`Substitua integralmente os elementos com colisão:\n- ${repairNotes}`), 16_500),
            invalidMessage: 'Falha ao refinar conceitos após auditoria de originalidade.',
            timeoutMs: 240_000,
            printTimeout: '4m',
            requestKey: `creative_concepts_repair:${ctx.run.id}`,
            signal: ctx.signal,
            trackLiveness: true,
            maxResumeAttempts: 1,
            maxFreshRetries: 0,
            onStatus: (ev) => forwardAiStatus('auditing_originality', ev),
            validateResult: (raw) => {
              const checked = validateRawConceptsComplete(raw)
              return checked.valid ? { valid: true } : { valid: false, reason: checked.reason, recoverable: true }
            },
          })
        ).data
        candidateItems = parseThreeConcepts(rawConceptsObj)
        auditResults = evaluateCandidates(candidateItems)
      } catch (err) {
        if (ctx.signal?.aborted || isAiTurnPausedError(err)) {
          throw err
        }
        /* mantém candidatos já estruturados e completos se o refinamento opcional falhar */
      }
    }

    if (ctx.signal?.aborted) {
      throw new AiTurnPausedError()
    }

    // Estágio 4: Pré-validação atômica dos 3 conceitos antes de persistir qualquer slot
    for (let idx = 0; idx < 3; idx += 1) {
      const item = candidateItems[idx]!
      const slotIndex = idx + 1
      const title = String(item.title ?? '').trim()
      const musicalJustification = String(item.musicalJustification ?? '').trim()
      const summaryScript = String(item.summaryScript ?? '').trim()
      if (title.length < 2 || musicalJustification.length < 10 || summaryScript.length < 10) {
        throw new Error(
          `Conceito da Opção ${slotIndex} veio incompleto do agente de direção criativa. Tente gerar novamente.`,
        )
      }
    }

    // Persistir os 3 conceitos via AtlasToolsExecutor (`save_creative_concept`)
    const refsForConcept = researchSources.slice(0, 4).map((s) => ({
      title: s.title,
      url: s.url,
      accessedAt: s.accessedAt,
      visuallyInspected: s.visuallyInspected,
      accessMode: s.accessMode,
      observation: s.observation,
      originalAdaptation: s.originalAdaptation,
    }))

    const defaultVocalScenes = Math.max(6, Math.min(24, Math.round(ctx.durationSec / 18)))
    const defaultBrollScenes = Math.max(6, Math.min(24, Math.round(ctx.durationSec / 16)))

    for (let idx = 0; idx < 3; idx += 1) {
      const item = candidateItems[idx]!
      const slotIndex = idx + 1
      const title = String(item.title ?? '').trim()
      const musicalJustification = String(item.musicalJustification ?? '').trim()
      const summaryScript = String(item.summaryScript ?? '').trim()

      const format = normalizeFormat(item.format, ctx.run.requestedFormat)
      const bandParticipation =
        String(item.bandParticipation ?? '').trim() ||
        'Formação coerente com a instrumentação real medida da faixa.'
      const microphoneRequirement =
        String(item.microphoneRequirement ?? '').trim() ||
        'Microfone discreto posicionado abaixo da linha da boca preservando leitura labial clara.'

      const saveConceptRes = await executor.execute(
        'save_creative_concept',
        {
          projectId: ctx.projectId,
          runId: ctx.run.id,
          ownerUserId: ctx.ownerUserId,
          requestId: `auto-concept-${ctx.run.id}-slot-${slotIndex}-${Date.now()}`,
          slotIndex,
          title: clampText(title, 195),
          artisticConcept: String(item.artisticConcept ?? '').trim() || summaryScript,
          format,
          musicalJustification,
          summaryScript,
          locations: sanitizeStringArray(item.locations, 'Locação principal original'),
          wardrobeLooks: sanitizeStringArray(item.wardrobeLooks, 'Figurino autoral criado para esta produção'),
          bandParticipation,
          microphoneRequirement,
          bandAndMicSetup: `Banda: ${bandParticipation} | Microfone: ${microphoneRequirement}`,
          cinematographyLanguage:
            String(item.cinematographyLanguage ?? '').trim() ||
            'Iluminação motivada, lentes cinematográficas e câmera com movimento orgânico.',
          artistMovementDirection:
            String(item.artistMovementDirection ?? '').trim() ||
            'Progressão física orgânica do cantor pelo espaço ao longo dos atos da música.',
          lipsyncStrategy:
            String(item.lipsyncStrategy ?? '').trim() ||
            'Priorizar Medium Close-Up e Medium Shot com rosto e boca claramente visíveis, sem perfil extremo ou obstrução por microfone.',
          brollStrategy:
            String(item.brollStrategy ?? '').trim() ||
            'B-rolls cinematográficos complementares nos intervalos instrumentais e transições emocionais.',
          editingStrategy:
            String(item.editingStrategy ?? '').trim() ||
            'Montagem respeitando frases musicais, respirações naturais e crescendos da curva de energia.',
          technicalComplexity:
            String(item.technicalComplexity ?? '').trim() ||
            'Média — executável com referências permanentes do artista, Google Flow e ComfyUI LTX-2.5.',
          researchReferences: refsForConcept,
          estimatedResources: {
            vocalScenes:
              typeof item.estimatedVocalScenes === 'number' &&
              Number.isFinite(item.estimatedVocalScenes) &&
              item.estimatedVocalScenes > 0
                ? Math.round(item.estimatedVocalScenes)
                : defaultVocalScenes,
            brollScenes:
              typeof item.estimatedBrollScenes === 'number' &&
              Number.isFinite(item.estimatedBrollScenes) &&
              item.estimatedBrollScenes > 0
                ? Math.round(item.estimatedBrollScenes)
                : defaultBrollScenes,
            estimatedFlowCredits: null,
            estimatedGpuMinutes: null,
          },
        },
        authContext,
      )

      if (saveConceptRes.status !== 'ok') {
        throw new Error(
          saveConceptRes.error?.message || `Falha ao persistir o conceito criativo (Opção ${slotIndex}).`,
        )
      }
    }

    const persistedConcepts = aiStudioRepository.listConcepts(ctx.run.id)
    if (persistedConcepts.length < 3) {
      throw new Error(
        `Foram persistidos apenas ${persistedConcepts.length} de 3 conceitos criativos obrigatórios.`,
      )
    }

    return {
      researchSources: aiStudioRepository.listResearchSources(ctx.run.id, ctx.ownerUserId),
      concepts: persistedConcepts,
      originalityReports: auditResults,
    }
  }
}

export const defaultAiStudioCreativeConceptService = new AiStudioCreativeConceptService()
