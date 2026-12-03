import {
  EDITING_DIRECTOR_PROVIDER_LABELS,
  normalizeEditingDirectorAutonomyMode,
  normalizeEditingDirectorProvider,
  resolveEditingDirectorSelection,
  sanitizeClaudeDiagnosticText,
  type EditingDirectorReadinessMap,
} from '../../../shared/agents/claude'
import {
  applyEditorAiDirectorPlan,
  buildEditorAiDirectorPrompt,
  buildLocalDeterministicAiPlan,
  EDITOR_AI_DIRECTOR_PLAN_SCHEMA,
  parseEditorAiDirectorPlan,
  type EditorAiDirectorMusicContext,
  type EditorAiDirectorRequest,
  type EditorAiDirectorResult,
  type EditorAiDirectorSceneContext,
  type EditorUpgradeFramesResult,
} from '../../../shared/editor/aiDirector'
import type { CreativeToolkitSnapshot } from '../../../shared/creativeEngine/capabilityRegistry'
import {
  defaultOpenCreativeEngineOrchestrator,
  type CreativeDirectorSessionSnapshot,
  type OpenCreativeEnginePermissions,
} from '../creativeEngine/OpenCreativeEngineOrchestrator'
import {
  autoUpgradeImageClipsToVideos,
  type SceneUpgradeHint,
} from '../../../shared/editor/autoVideoUpgrade'
import type { EditorProject } from '../../../shared/editor/types'
import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { editorRepository } from '../../repositories/editorRepository'
import { settingsRepository } from '../../repositories/settingsRepository'
import type { AntigravityService } from '../antigravity/AntigravityService'
import type { ClaudeService } from '../claude/ClaudeService'
import type { CodexService } from '../codex/CodexService'
import { logger } from '../logging/logger'

export interface EditorAiDirectorDeps {
  claudeService?: Pick<ClaudeService, 'getStatus' | 'healthCheck' | 'runAuthorizedPrompt'> | null
  codexService?: (Pick<CodexService, 'getStatus' | 'runChatPrompt'> & {
    healthCheck?: CodexService['healthCheck']
  }) | null
  antigravityService?: (Pick<AntigravityService, 'getStatus' | 'runMediaStructuredPrompt'> & {
    healthCheck?: AntigravityService['healthCheck']
  }) | null
}

/**
 * Coleta dicas de `syncOffsetSec` / `sceneId` da produção AI Studio vinculada (quando houver),
 * sem jamais falhar caso o projeto do Editor seja independente.
 */
export function buildSceneHintsForEditorProject(project: EditorProject): Map<string, SceneUpgradeHint> {
  const hints = new Map<string, SceneUpgradeHint>()
  try {
    const runs = aiStudioRepository.listAllRuns()
    const run =
      runs.find((r) => r.editorProjectId === project.id) ??
      (project.musicProjectId ? runs.find((r) => r.projectId === project.musicProjectId) : null)
    if (!run) return hints

    const scenes = aiStudioRepository.listStoryboardScenes(run.id, run.ownerUserId)
    for (const sc of scenes) {
      const attrs = (sc.attributes ?? {}) as Record<string, unknown>
      const sceneId = String(attrs.sceneId || `S${String(sc.sceneNumber).padStart(2, '0')}`).trim()
      const key = sceneId.toUpperCase()
      const hint: SceneUpgradeHint = {
        runId: run.id,
        sceneId,
        sceneNumber: sc.sceneNumber,
        syncOffsetSec: sc.sceneKind === 'broll' ? 0 : Math.max(0, sc.syncOffsetSec || 0),
        expectedDurationSec: Math.max(0.1, sc.editEndSec - sc.editStartSec),
      }
      hints.set(key, hint)
      hints.set(`#${sc.sceneNumber < 100 ? String(sc.sceneNumber).padStart(2, '0') : sc.sceneNumber}`, hint)
    }
  } catch {
    /* projeto independente ou banco sem tabelas AI Studio preenchidas */
  }
  return hints
}

/**
 * Coleta o contexto musical, criativo, de Bíblia Visual e de cenas do storyboard vinculado
 * para que o Diretor IA edite com visão completa do videoclipe (seções, emoção, letra, gênero e paleta).
 */
export function buildMusicContextForEditorProject(project: EditorProject): EditorAiDirectorMusicContext {
  const context: EditorAiDirectorMusicContext = {
    musicName: project.musicName ?? project.name,
    artistName: project.channelName ?? null,
    sceneByKey: {},
  }
  try {
    const runs = typeof aiStudioRepository.listAllRuns === 'function' ? aiStudioRepository.listAllRuns() : []
    const run =
      runs.find((r) => r.editorProjectId === project.id) ??
      (project.musicProjectId ? runs.find((r) => r.projectId === project.musicProjectId) : null)
    if (!run) return context

    const styleParts = [run.sunoStyle, run.requestedFormat].filter((v) => typeof v === 'string' && v.trim())
    if (styleParts.length > 0) context.genreOrStyle = styleParts.join(' · ')

    if (typeof aiStudioRepository.listConcepts === 'function') {
      const concepts = aiStudioRepository.listConcepts(run.id)
      const selected =
        (run.approvedConceptId ? concepts.find((c) => c.id === run.approvedConceptId) : null) ??
        concepts[0] ??
        null
      if (selected) {
        context.conceptTitle = selected.title
        context.conceptSummary = [selected.cinematographyLanguage, selected.editingStrategy, selected.summaryScript]
          .filter((s) => typeof s === 'string' && s.trim())
          .join(' | ')
      }
    }

    if (typeof aiStudioRepository.getLatestVisualBible === 'function') {
      const bible = aiStudioRepository.getLatestVisualBible(run.id)
      if (bible) {
        const paletteParts = [
          ...(Array.isArray(bible.materialsAndPalette) ? bible.materialsAndPalette.slice(0, 4) : []),
          bible.lightingDirection,
        ].filter((s) => typeof s === 'string' && s.trim())
        if (paletteParts.length > 0) {
          context.visualPalette = paletteParts.join(' · ')
        }
        if (!context.conceptSummary && bible.visualConceptSummary) {
          context.conceptSummary = bible.visualConceptSummary
        }
      }
    }

    if (typeof aiStudioRepository.listStoryboardScenes === 'function') {
      const scenes = aiStudioRepository.listStoryboardScenes(run.id, run.ownerUserId)
      const sceneByKey: Record<string, EditorAiDirectorSceneContext> = {}
      for (const sc of scenes) {
        const attrs = (sc.attributes ?? {}) as Record<string, unknown>
        const sceneId = String(attrs.sceneId || `S${String(sc.sceneNumber).padStart(2, '0')}`).trim()
        const sceneKind: 'vocal' | 'instrumental' | 'broll' =
          sc.sceneKind === 'broll'
            ? 'broll'
            : sc.requiresLipSync === false
              ? 'instrumental'
              : 'vocal'
        const meta: EditorAiDirectorSceneContext = {
          sceneNumber: sc.sceneNumber,
          sceneId,
          sceneKind,
          musicalSection: typeof attrs.musicalSection === 'string' ? attrs.musicalSection : null,
          emotionalIntensity: typeof attrs.emotionalIntensity === 'string' ? attrs.emotionalIntensity : null,
          framing: typeof attrs.framing === 'string' ? attrs.framing : null,
          cameraMotion: typeof attrs.cameraMotion === 'string' ? attrs.cameraMotion : null,
          lyricsExcerpt:
            typeof attrs.lyricsExcerpt === 'string' && attrs.lyricsExcerpt.trim()
              ? attrs.lyricsExcerpt
              : typeof attrs.lyricLine === 'string' && attrs.lyricLine.trim()
                ? attrs.lyricLine
                : typeof attrs.lyrics === 'string' && attrs.lyrics.trim()
                  ? attrs.lyrics
                  : null,
          editorialTransitionNote:
            typeof attrs.editorialTransitionNote === 'string' ? attrs.editorialTransitionNote : null,
        }
        sceneByKey[sceneId.toUpperCase()] = meta
        sceneByKey[`#${String(sc.sceneNumber).padStart(2, '0')}`] = meta
        sceneByKey[`#${sc.sceneNumber}`] = meta
      }
      context.sceneByKey = sceneByKey
    }
  } catch {
    /* projeto independente ou tabelas opcionais ausentes */
  }
  return context
}

/**
 * Executa a troca automática local de imagens provisórias (`Frame Real`) por vídeos reais
 * já presentes na biblioteca do projeto do Editor (0 créditos de IA).
 */
export function upgradeProjectFrameImagesToVideos(
  projectId: string,
  opts: { persist?: boolean; timelineOverride?: EditorProject['timeline'] } = {},
): EditorUpgradeFramesResult | null {
  const project = editorRepository.getProject(projectId)
  if (!project) return null
  const assets = editorRepository.listAssets(project.id)
  const baseTimeline = opts.timelineOverride ?? project.timeline
  const sceneHints = buildSceneHintsForEditorProject(project)
  const upgraded = autoUpgradeImageClipsToVideos(baseTimeline, assets, { sceneHints })

  if (upgraded.upgradedCount > 0 && opts.persist !== false) {
    editorRepository.updateProject(project.id, { timeline: upgraded.timeline })
    logger.info('editor.auto_upgrade_images_to_videos', {
      projectId: project.id,
      upgradedCount: upgraded.upgradedCount,
      scenes: upgraded.upgraded.map((u) => u.sceneKey),
    })
  }

  return {
    upgradedCount: upgraded.upgradedCount,
    upgraded: upgraded.upgraded.map((u) => ({
      clipId: u.clipId,
      sceneKey: u.sceneKey,
      previousAssetName: u.previousAssetName,
      nextAssetName: u.nextAssetName,
    })),
    timeline: upgraded.timeline,
  }
}

export class EditorAiDirectorService {
  private readonly deps: EditorAiDirectorDeps

  constructor(deps: EditorAiDirectorDeps) {
    this.deps = deps
  }

  private async readProviderReadiness(): Promise<EditingDirectorReadinessMap> {
    let claudeStatus = this.deps.claudeService?.getStatus() ?? null
    if (claudeStatus && claudeStatus.authState === 'initializing' && this.deps.claudeService) {
      try {
        claudeStatus = await this.deps.claudeService.healthCheck({ probeApiModels: false })
      } catch {
        /* mantém status atual */
      }
    }
    let codexStatus = this.deps.codexService?.getStatus() ?? null
    if (
      codexStatus &&
      codexStatus.authState === 'initializing' &&
      typeof this.deps.codexService?.healthCheck === 'function'
    ) {
      try {
        codexStatus = await this.deps.codexService.healthCheck()
      } catch {
        /* mantém status atual */
      }
    }
    let agyStatus = this.deps.antigravityService?.getStatus() ?? null
    if (
      agyStatus &&
      agyStatus.authState === 'initializing' &&
      typeof this.deps.antigravityService?.healthCheck === 'function'
    ) {
      try {
        agyStatus = await this.deps.antigravityService.healthCheck()
      } catch {
        /* mantém status atual */
      }
    }

    return {
      claude: {
        ready: Boolean(claudeStatus?.connected && claudeStatus?.authenticated !== false),
        detail:
          claudeStatus?.diagnosticError ||
          claudeStatus?.message ||
          'Claude não conectado. Configure em Configurações.',
      },
      codex: {
        ready: Boolean(codexStatus?.connected && codexStatus?.authenticated !== false),
        detail: codexStatus?.message || 'Codex não conectado. Configure em Configurações.',
      },
      antigravity: {
        ready: Boolean(agyStatus?.connected && agyStatus?.authenticated !== false),
        detail: agyStatus?.message || 'Antigravity não conectado. Configure em Configurações.',
      },
    }
  }

  async run(request: EditorAiDirectorRequest): Promise<EditorAiDirectorResult> {
    const providerRequested = normalizeEditingDirectorProvider(request.provider, 'manual')
    const autonomyMode = normalizeEditingDirectorAutonomyMode(request.autonomyMode, 'assisted')
    const project = editorRepository.getProject(String(request.projectId ?? '').trim())

    if (!project) {
      return {
        ok: false,
        providerRequested,
        providerUsed: null,
        modelUsed: null,
        canonicalModel: null,
        costNote: null,
        silentSwitchBlocked: false,
        summary: '',
        editorialNotes: [],
        upgradedImagesCount: 0,
        appliedOperationsCount: 0,
        ignoredOperationsCount: 0,
        operations: [],
        nextTimeline: null,
        appliedToProject: false,
        error: 'Projeto do Editor não encontrado.',
      }
    }

    const readiness = await this.readProviderReadiness()
    const selection = resolveEditingDirectorSelection({
      selectedProvider: providerRequested,
      autonomyMode: providerRequested === 'manual' ? 'manual' : autonomyMode,
      readiness,
    })

    // Regra inegociável: NUNCA troca silenciosamente para outro provedor quando a IA escolhida está indisponível.
    if (!selection.ready || !selection.effectiveProvider) {
      return {
        ok: false,
        providerRequested,
        providerUsed: null,
        modelUsed: null,
        canonicalModel: null,
        costNote: null,
        silentSwitchBlocked: selection.silentSwitchBlocked,
        summary: '',
        editorialNotes: [],
        upgradedImagesCount: 0,
        appliedOperationsCount: 0,
        ignoredOperationsCount: 0,
        operations: [],
        nextTimeline: null,
        appliedToProject: false,
        error: selection.reason,
      }
    }

    const providerUsed = selection.effectiveProvider
    const assets = editorRepository.listAssets(project.id)
    const baseTimeline = request.timeline ?? project.timeline
    const sceneHints = buildSceneHintsForEditorProject(project)
    const musicContext = buildMusicContextForEditorProject(project)

    try {
      let plan = null as ReturnType<typeof parseEditorAiDirectorPlan>
      let modelUsed: string | null = request.model?.trim() || null
      let canonicalModel: string | null = null
      let costNote: string | null = null

      if (providerUsed === 'manual') {
        plan = buildLocalDeterministicAiPlan({
          projectName: project.name,
          timeline: baseTimeline,
          assets,
          preset: request.preset,
          instruction: request.instruction,
          musicContext,
        })
        modelUsed = 'local-deterministic'
        costNote = 'Execução 100% local no Atlas (sem chamadas ou consumo de IA externa).'
      } else {
        const prompt = buildEditorAiDirectorPrompt({
          projectName: project.name,
          timeline: baseTimeline,
          assets,
          preset: request.preset,
          instruction: request.instruction,
          autonomyMode,
          musicContext,
        })

        if (providerUsed === 'claude') {
          if (!this.deps.claudeService) {
            throw new Error('Serviço Claude indisponível no processo principal.')
          }
          const claudeRes = await this.deps.claudeService.runAuthorizedPrompt({
            prompt,
            model: modelUsed,
            timeoutMs: 210_000,
            explicitUserAuthorization: true,
          })
          modelUsed = claudeRes.requestedModel
          canonicalModel = claudeRes.canonicalModel
          costNote = claudeRes.costNote
          plan = parseEditorAiDirectorPlan(claudeRes.text)
        } else if (providerUsed === 'codex') {
          if (!this.deps.codexService) {
            throw new Error('Serviço Codex indisponível no processo principal.')
          }
          const settings = settingsRepository.get()
          modelUsed = modelUsed || settings.defaultCodexModel || settings.codexModel || 'codex'
          const rawText = await this.deps.codexService.runChatPrompt(
            prompt,
            undefined,
            undefined,
            { model: request.model?.trim() || null },
          )
          costNote = 'Execução via Codex CLI local autenticado.'
          plan = parseEditorAiDirectorPlan(rawText)
        } else if (providerUsed === 'antigravity') {
          if (!this.deps.antigravityService) {
            throw new Error('Serviço Antigravity indisponível no processo principal.')
          }
          const settings = settingsRepository.get()
          modelUsed = modelUsed || settings.defaultAntigravityModel || 'antigravity'
          const structured = await this.deps.antigravityService.runMediaStructuredPrompt({
            schemaFile: 'editor-ai-director-schema.json',
            schema: EDITOR_AI_DIRECTOR_PLAN_SCHEMA,
            prompt,
            invalidMessage: 'O Antigravity retornou um plano de edição fora do formato JSON esperado.',
            timeoutMs: 180_000,
            printTimeout: '3m',
            model: request.model?.trim() || null,
          })
          costNote = 'Execução via Antigravity CLI (Google) autenticado.'
          plan = parseEditorAiDirectorPlan(structured)
        }
      }

      if (!plan) {
        throw new Error(
          `${EDITING_DIRECTOR_PROVIDER_LABELS[providerUsed]} não retornou um plano JSON válido de edição. Tente novamente ou refine a instrução.`,
        )
      }

      // Garante troca automática de imagens provisórias por vídeos mesmo se a IA omitir a operação
      const hasUpgradeOp = plan.operations.some((op) => op.type === 'upgrade_images_to_videos')
      const normalizedPlan = hasUpgradeOp
        ? plan
        : {
            ...plan,
            operations: [
              {
                type: 'upgrade_images_to_videos' as const,
                reason: 'Substituir automaticamente imagens provisórias pelos vídeos correspondentes.',
              },
              ...plan.operations,
            ],
          }

      const applied = applyEditorAiDirectorPlan(baseTimeline, assets, normalizedPlan, { sceneHints })
      const shouldPersist =
        request.applyImmediately === true ||
        autonomyMode === 'autonomous_direction' ||
        autonomyMode === 'full_creative_director'

      let appliedToProject = false
      if (shouldPersist && applied.timeline !== baseTimeline) {
        editorRepository.updateProject(project.id, { timeline: applied.timeline })
        appliedToProject = true
      }

      logger.info('editor.ai_director.completed', {
        projectId: project.id,
        provider: providerUsed,
        model: modelUsed,
        canonicalModel,
        upgradedImagesCount: applied.upgradedImagesCount,
        appliedOperationsCount: applied.appliedOperationsCount,
        ignoredOperationsCount: applied.ignoredOperationsCount,
        appliedToProject,
      })

      return {
        ok: true,
        providerRequested,
        providerUsed,
        modelUsed,
        canonicalModel,
        costNote,
        silentSwitchBlocked: false,
        summary: plan.summary,
        editorialNotes: plan.editorialNotes,
        upgradedImagesCount: applied.upgradedImagesCount,
        appliedOperationsCount: applied.appliedOperationsCount,
        ignoredOperationsCount: applied.ignoredOperationsCount,
        operations: applied.appliedOperations,
        nextTimeline: applied.timeline,
        appliedToProject,
        error: null,
      }
    } catch (error) {
      const safeError = sanitizeClaudeDiagnosticText(
        error instanceof Error ? error.message : String(error),
        300,
      )
      logger.warn('editor.ai_director.failed', {
        projectId: project.id,
        provider: providerUsed,
        error: safeError,
      })
      return {
        ok: false,
        providerRequested,
        providerUsed,
        modelUsed: request.model?.trim() || null,
        canonicalModel: null,
        costNote: null,
        silentSwitchBlocked: false,
        summary: '',
        editorialNotes: [],
        upgradedImagesCount: 0,
        appliedOperationsCount: 0,
        ignoredOperationsCount: 0,
        operations: [],
        nextTimeline: null,
        appliedToProject: false,
        error: safeError,
      }
    }
  }

  getCreativeToolkitSnapshot(): CreativeToolkitSnapshot {
    return defaultOpenCreativeEngineOrchestrator.getToolkitSnapshot()
  }

  getCreativeSessionSnapshot(projectId: string): CreativeDirectorSessionSnapshot | null {
    return defaultOpenCreativeEngineOrchestrator.getSessionForProject(String(projectId ?? '').trim())
  }

  /**
   * Executa o Atlas Open Creative Engine (direção cinematográfica aberta, memória por artista,
   * Media/Music Intelligence, pesquisa, Stock Footage, Creative Code Lab, Laboratório de Montagem
   * e QC de 17 critérios) preservando rigorosamente a seleção de provedor sem troca silenciosa.
   */
  async runOpenCreativeDirector(request: {
    projectId: string
    timeline?: EditorProject['timeline']
    provider: EditorAiDirectorRequest['provider']
    autonomyMode: EditorAiDirectorRequest['autonomyMode']
    instruction?: string
    model?: string | null
    applyImmediately?: boolean
    permissions?: Partial<OpenCreativeEnginePermissions>
  }): Promise<{
    ok: boolean
    silentSwitchBlocked: boolean
    session: CreativeDirectorSessionSnapshot | null
    appliedToProject: boolean
    error: string | null
  }> {
    const providerRequested = normalizeEditingDirectorProvider(request.provider, 'manual')
    const autonomyMode = normalizeEditingDirectorAutonomyMode(request.autonomyMode, 'autonomous_direction')
    const project = editorRepository.getProject(String(request.projectId ?? '').trim())
    if (!project) {
      return {
        ok: false,
        silentSwitchBlocked: false,
        session: null,
        appliedToProject: false,
        error: 'Projeto do Editor não encontrado.',
      }
    }

    const readiness = await this.readProviderReadiness()
    const selection = resolveEditingDirectorSelection({
      selectedProvider: providerRequested,
      autonomyMode: providerRequested === 'manual' ? 'manual' : autonomyMode,
      readiness,
    })

    if (!selection.ready || !selection.effectiveProvider) {
      return {
        ok: false,
        silentSwitchBlocked: selection.silentSwitchBlocked,
        session: null,
        appliedToProject: false,
        error: selection.reason,
      }
    }

    const providerUsed = selection.effectiveProvider
    const assets = editorRepository.listAssets(project.id)
    const baseTimeline = request.timeline ?? project.timeline
    const musicContext = buildMusicContextForEditorProject(project)
    const audioAsset = assets.find((a) => a.kind === 'audio')

    const invokeAiProvider =
      providerUsed === 'manual'
        ? undefined
        : async (prompt: string) => {
            if (providerUsed === 'claude' && this.deps.claudeService) {
              const res = await this.deps.claudeService.runAuthorizedPrompt({
                prompt,
                model: request.model?.trim() || null,
                timeoutMs: 210_000,
                explicitUserAuthorization: true,
              })
              return {
                rawText: res.text,
                modelUsed: res.requestedModel,
                canonicalModel: res.canonicalModel,
                costNote: res.costNote,
              }
            }
            if (providerUsed === 'codex' && this.deps.codexService) {
              const settings = settingsRepository.get()
              const rawText = await this.deps.codexService.runChatPrompt(prompt, undefined, undefined, {
                model: request.model?.trim() || null,
              })
              return {
                rawText,
                modelUsed: request.model?.trim() || settings.defaultCodexModel || 'codex',
                costNote: 'Codex CLI autenticado.',
              }
            }
            if (providerUsed === 'antigravity' && this.deps.antigravityService) {
              const settings = settingsRepository.get()
              const structured = await this.deps.antigravityService.runMediaStructuredPrompt({
                schemaFile: 'editor-open-creative-director-schema.json',
                schema: EDITOR_AI_DIRECTOR_PLAN_SCHEMA,
                prompt,
                invalidMessage: 'O Antigravity retornou um plano fora do formato JSON.',
                timeoutMs: 180_000,
                printTimeout: '3m',
                model: request.model?.trim() || null,
              })
              return {
                rawText: JSON.stringify(structured),
                modelUsed: request.model?.trim() || settings.defaultAntigravityModel || 'antigravity',
                costNote: 'Antigravity CLI autenticado.',
              }
            }
            throw new Error(`Provedor ${providerUsed} indisponível no processo principal.`)
          }

    try {
      const session = await defaultOpenCreativeEngineOrchestrator.directProduction({
        projectId: project.id,
        runId: project.aiStudioRunId ?? null,
        projectName: musicContext.musicName || project.name,
        artistId: project.channelId || project.channelName || 'default_artist',
        artistName: musicContext.artistName || project.channelName || 'Atlas Studio',
        genreOrStyle: musicContext.genreOrStyle || project.name,
        estimatedBpm: musicContext.estimatedBpm ?? null,
        conceptSummary: musicContext.conceptSummary ?? undefined,
        visualPalette: musicContext.visualPalette ?? undefined,
        audioMasterPath: audioAsset?.sourcePath ?? null,
        timeline: baseTimeline,
        assets,
        provider: providerUsed,
        autonomyMode,
        userInstruction: request.instruction,
        permissions: request.permissions,
        invokeAiProvider,
      })

      // Importa eventuais assets gerados (Creative Code Lab / Stock) no projeto oficial do Editor
      const assetIdRemap = new Map<string, string>()
      for (const added of session.addedEditorAssets) {
        try {
          const existing = editorRepository.findAssetBySource(project.id, added.sourcePath)
          const saved =
            existing ??
            editorRepository.createAsset({
              projectId: project.id,
              kind: added.kind,
              origin: 'file',
              name: added.name,
              sourcePath: added.sourcePath,
              duration: added.duration,
              width: added.width,
              height: added.height,
              fps: added.fps,
              hasAudio: false,
            })
          assetIdRemap.set(added.assetId, saved.id)
        } catch {
          /* mantém referência original se repositório estiver mockado em testes */
        }
      }

      const persistedTimeline =
        assetIdRemap.size > 0
          ? {
              ...session.finalTimeline,
              clips: session.finalTimeline.clips.map((c) =>
                assetIdRemap.has(c.assetId) ? { ...c, assetId: assetIdRemap.get(c.assetId)! } : c,
              ),
            }
          : session.finalTimeline

      const finalSession: CreativeDirectorSessionSnapshot = {
        ...session,
        finalTimeline: persistedTimeline,
      }

      const shouldPersist =
        request.applyImmediately === true ||
        autonomyMode === 'autonomous_direction' ||
        autonomyMode === 'full_creative_director'

      let appliedToProject = false
      if (shouldPersist) {
        editorRepository.updateProject(project.id, { timeline: persistedTimeline })
        appliedToProject = true
      }

      logger.info('editor.open_creative_director.completed', {
        projectId: project.id,
        provider: providerUsed,
        winnerVariant: finalSession.montageExperiment.winnerVariantId,
        qcApproved: finalSession.qcScorecard.approved,
        qcScore: finalSession.qcScorecard.overallScore,
        appliedToProject,
      })

      return {
        ok: true,
        silentSwitchBlocked: false,
        session: finalSession,
        appliedToProject,
        error: null,
      }
    } catch (error) {
      return {
        ok: false,
        silentSwitchBlocked: false,
        session: null,
        appliedToProject: false,
        error: sanitizeClaudeDiagnosticText(error instanceof Error ? error.message : String(error), 300),
      }
    }
  }
}
