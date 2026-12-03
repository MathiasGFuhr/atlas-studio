/**
 * Fase 10 — Atlas Open Creative Engine Orchestrator (Autonomous Cinematic Intelligence).
 *
 * Unifica todas as 16 etapas do Ciclo Autônomo de Direção Cinematográfica:
 * 1. Compreender a música (Music Intelligence real)
 * 2. Consultar identidade e preferências do artista (Cinematic Memory)
 * 3. Diagnosticar padrões repetitivos em timelines anteriores
 * 4. Inspecionar mídias reais disponíveis (Media Intelligence FFmpeg + honestidade multimodal)
 * 5. Pesquisar referências cinematográficas sanitizadas
 * 6. Definir Direção Cinematográfica Original (11 dimensões sem templates fixos)
 * 7. Montar primeira versão (+ consulta opcional a Claude / Codex / Antigravity sem troca silenciosa)
 * 8. Identificar deficiências de continuidade, ritmo ou cobertura
 * 9. Pesquisar stock footage licenciado ou enfileirar expansão assíncrona Flow/ComfyUI (se autorizado)
 * 10. Desenvolver composições sob demanda no Creative Code Lab / HyperFrames alpha (editáveis)
 * 11. Renderizar prévias curtas proxy A/B/C
 * 12. Inspecionar prévias renderizadas
 * 13. Comparar alternativas no Laboratório de Montagem (9 critérios)
 * 14. Refinar a montagem vencedora em ciclo limitado + Self-Healing
 * 15. Executar Controle de Qualidade Profissional (17 critérios com inspeção real)
 * 16. Consolidar na timeline oficial do Editor nativo preservando master, offsets, locks e histórico
 *     + gravar assinatura na Memória Cinematográfica do artista.
 *
 * Totalmente isolado por produção (suporta 10+ produções simultâneas sem misturar assets,
 * contextos, timelines, sessões ou diretórios temporários).
 */

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { EditingDirectorAutonomyMode, EditingDirectorProvider } from '../../../shared/agents/claude'
import type {
  CreativeDirectorSessionSnapshot,
  OpenCreativeEnginePermissions,
  SelfHealingEventRecord,
} from '../../../shared/creativeEngine/sessionContracts'
import type { CreativeCodeLabRenderArtifact } from '../../../shared/creativeEngine/creativeCodeLab'
import { createProductionSandboxPolicy } from '../../../shared/creativeEngine/creativeCodeLab'
import {
  craftOriginalCinematicDirection,
  type ArtistRepetitionDiagnosis,
  type OriginalCinematicDirectionBrief,
} from '../../../shared/creativeEngine/cinematicMemory'
import type { CreativeToolkitSnapshot } from '../../../shared/creativeEngine/capabilityRegistry'
import type { CreativeMediaExpansionJobRecord } from '../../../shared/creativeEngine/mediaExpansionContracts'
import type {
  ProviderAdaptiveMediaPackage,
  RichMusicalEditingMap,
  TimelineVisualContinuityReport,
} from '../../../shared/creativeEngine/mediaAndMusicIntelligence'
import {
  buildOpenCreativeDirectorPrompt,
  type AutonomousRefinementCycleLog,
  type MontageComparisonReport,
  type ProfessionalQcScorecard,
} from '../../../shared/creativeEngine/montageLabAndDirector'
import type {
  CinematographicResearchReference,
  StockLicenseProvenanceRecord,
} from '../../../shared/creativeEngine/stockAndResearch'
import { applyEditorAiDirectorPlan, parseEditorAiDirectorPlan } from '../../../shared/editor/aiDirector'
import { mediaTimelineDuration } from '../../../shared/editor/timelineOps'
import type { EditorAsset, EditorTimeline } from '../../../shared/editor/types'
import { CinematographicResearchService } from './CinematographicResearchService'
import { CinematicMemoryStore } from './CinematicMemoryStore'
import { CreativeCodeLabRunner } from './CreativeCodeLabRunner'
import { CreativeMediaExpansionService } from './CreativeMediaExpansionService'
import { CreativeToolkitService } from './CreativeToolkitService'
import { HyperFramesRuntimeService } from './HyperFramesRuntimeService'
import { MediaIntelligenceService } from './MediaIntelligenceService'
import { MontageLabService } from './MontageLabService'
import { MusicIntelligenceDirectorService } from './MusicIntelligenceDirectorService'
import { StockFootageEngineService, type PersonalStockLibrary } from './StockFootageEngineService'

export type {
  CreativeDirectorSessionSnapshot,
  OpenCreativeEnginePermissions,
  SelfHealingEventRecord,
}

export interface OpenCreativeEngineInput {
  projectId: string
  runId?: string | null
  projectName: string
  artistId: string
  artistName: string
  genreOrStyle: string
  estimatedBpm?: number | null
  lyricsSummary?: string
  conceptSummary?: string
  visualPalette?: string
  audioMasterPath?: string | null
  captions?: Array<{ start: number; end: number; text: string }>
  timeline: EditorTimeline
  assets: EditorAsset[]
  provider: EditingDirectorProvider
  autonomyMode: EditingDirectorAutonomyMode
  userInstruction?: string
  workRootDir?: string
  memoryRootDir?: string
  personalStockLibraries?: PersonalStockLibrary[]
  permissions?: Partial<OpenCreativeEnginePermissions>
  /** Hook opcional para executar o prompt aberto em Claude / Codex / Antigravity já autenticados. */
  invokeAiProvider?: (prompt: string) => Promise<{
    rawText: string
    modelUsed: string | null
    canonicalModel?: string | null
    costNote?: string | null
  }>
  /** Pula renderização de mídia pesada apenas quando solicitado explicitamente (padrão false = render real). */
  skipMediaRenderInFastMode?: boolean
}

const DEFAULT_PERMISSIONS: OpenCreativeEnginePermissions = {
  allowWebResearch: false, // Offline-safe por padrão até ser habilitado na produção
  allowStockFootageSearch: true,
  allowStockDownload: true,
  allowCreativeCodeLab: true,
  allowHyperFramesRender: true,
  allowFlowExpansion: false, // Nunca consome créditos sem autorização explícita
  allowComfyExpansion: false, // Nunca contrata GPU sem autorização explícita
  autonomousFullPostProduction: true,
  maxRefinementCycles: 2,
}

export class OpenCreativeEngineOrchestrator {
  private readonly sessionsByProject = new Map<string, CreativeDirectorSessionSnapshot>()
  private readonly toolkitService: CreativeToolkitService
  private readonly researchService: CinematographicResearchService
  private readonly stockService: StockFootageEngineService
  private readonly expansionService: CreativeMediaExpansionService
  private readonly codeLabRunner: CreativeCodeLabRunner
  private readonly hyperFramesService: HyperFramesRuntimeService
  private readonly mediaIntelService: MediaIntelligenceService
  private readonly musicIntelService: MusicIntelligenceDirectorService
  private readonly montageLabService: MontageLabService
  private readonly defaultMemoryRoot?: string

  constructor(deps: {
    toolkitService?: CreativeToolkitService
    researchService?: CinematographicResearchService
    stockService?: StockFootageEngineService
    expansionService?: CreativeMediaExpansionService
    codeLabRunner?: CreativeCodeLabRunner
    hyperFramesService?: HyperFramesRuntimeService
    mediaIntelService?: MediaIntelligenceService
    musicIntelService?: MusicIntelligenceDirectorService
    montageLabService?: MontageLabService
    memoryRootDir?: string
  } = {}) {
    this.toolkitService = deps.toolkitService ?? new CreativeToolkitService({ skipBinaryProbes: true })
    this.researchService = deps.researchService ?? new CinematographicResearchService()
    this.stockService = deps.stockService ?? new StockFootageEngineService()
    this.expansionService = deps.expansionService ?? new CreativeMediaExpansionService()
    this.codeLabRunner = deps.codeLabRunner ?? new CreativeCodeLabRunner()
    this.hyperFramesService = deps.hyperFramesService ?? new HyperFramesRuntimeService(this.codeLabRunner)
    this.mediaIntelService = deps.mediaIntelService ?? new MediaIntelligenceService()
    this.musicIntelService = deps.musicIntelService ?? new MusicIntelligenceDirectorService()
    this.montageLabService = deps.montageLabService ?? new MontageLabService()
    this.defaultMemoryRoot = deps.memoryRootDir
  }

  getSessionForProject(projectId: string): CreativeDirectorSessionSnapshot | null {
    return this.sessionsByProject.get(projectId) ?? null
  }

  listActiveSessions(): CreativeDirectorSessionSnapshot[] {
    return Array.from(this.sessionsByProject.values())
  }

  getToolkitSnapshot(): CreativeToolkitSnapshot {
    return this.toolkitService.getSnapshot()
  }

  /**
   * Executa o ciclo completo de 16 etapas do Open Creative Engine de forma isolada
   * para uma produção (seguro para 10+ produções concorrentes simultâneas).
   */
  async directProduction(input: OpenCreativeEngineInput): Promise<CreativeDirectorSessionSnapshot> {
    const startedAt = new Date().toISOString()
    const perms: OpenCreativeEnginePermissions = { ...DEFAULT_PERMISSIONS, ...(input.permissions ?? {}) }
    const selfHealingEvents: SelfHealingEventRecord[] = []
    const creativeDecisions: string[] = []
    const improvementsApplied: string[] = []
    const addedEditorAssets: CreativeDirectorSessionSnapshot['addedEditorAssets'] = []

    // Diretório de trabalho 100% isolado por produção (evita colisão em multiprojeto simultâneo!)
    const safeProjectSlug = input.projectId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48) || 'proj'
    const isolatedProjectDir = path.resolve(
      input.workRootDir ?? path.join(os.tmpdir(), 'atlas-open-creative-engine'),
      `${safeProjectSlug}_${Date.now().toString(36)}`,
    )
    fs.mkdirSync(isolatedProjectDir, { recursive: true })

    const runSelfHealed = async <T>(
      step: string,
      fn: () => Promise<T>,
      fallback: () => T,
      recoveryAction: string,
    ): Promise<T> => {
      try {
        return await fn()
      } catch (err) {
        selfHealingEvents.push({
          step,
          errorRecovered: err instanceof Error ? err.message : String(err),
          recoveryAction,
          recoveredAt: new Date().toISOString(),
        })
        return fallback()
      }
    }

    // Etapa 1: Compreender a música real (Music Intelligence)
    const totalDur = Math.max(1, mediaTimelineDuration(input.timeline))
    const { map: musicalMap } = await runSelfHealed(
      'music_intelligence',
      () =>
        this.musicIntelService.analyzeAudioForDirection({
          audioPath: input.audioMasterPath ?? null,
          durationSec: totalDur,
          estimatedBpm: input.estimatedBpm ?? null,
          musicalCuts: input.timeline.musicalCuts,
          captions: input.captions,
          genreHint: input.genreOrStyle,
        }),
      () => ({
        acoustic: null,
        map: {
          durationSec: totalDur,
          estimatedBpm: input.estimatedBpm ?? null,
          overallEnergyProfile: 'narrative_dynamic' as const,
          beatCount: 0,
          downbeatTimesSec: [],
          breathPauseTimesSec: [],
          sections: [],
          dynamicEvents: [],
          antiMechanicalBeatCutPolicy: 'A música orienta a linguagem cinematográfica.',
        },
      }),
      'Fallback para mapa musical derivado dos marcadores da timeline.',
    )

    // Etapas 2 & 3: Consultar identidade do artista e diagnosticar repetições em timelines anteriores
    const memoryStore = new CinematicMemoryStore(input.memoryRootDir ?? this.defaultMemoryRoot)
    const memoryDiagnosis = memoryStore.diagnoseForNewProduction(input.artistId, 5)
    creativeDecisions.push(memoryDiagnosis.summary)

    // Etapa 4: Inspecionar mídias reais disponíveis (Media Intelligence FFmpeg)
    const mediaInspect = await runSelfHealed(
      'media_intelligence',
      () =>
        this.mediaIntelService.inspectTimelineAndPackage({
          timeline: input.timeline,
          assets: input.assets,
          outputDir: path.join(isolatedProjectDir, 'inspection'),
          provider: input.provider,
          maxClipsToInspect: 16,
        }),
      () => ({
        clipMetrics: [],
        continuity: {
          analyzedClipsCount: 0,
          realMediaInspectedCount: 0,
          continuityScore: 85,
          issues: [],
          visualRepetitionRate: 0,
        },
        providerPackage: {
          provider: input.provider,
          supportsDirectVideoInput: false,
          supportsImageFramesInput: input.provider !== 'manual',
          aiWatchedRawVideoDirectly: false,
          deliveryMode: 'metadata_only_uninspected' as const,
          epistemicDisclosure: 'Fallback de metadados após recuperação Self-Healing.',
          attachedImagePaths: [],
          structuredClipSummaries: [],
        },
      }),
      'Continuou com continuidade base após falha pontual na sonda de mídia.',
    )

    // Etapa 5: Pesquisa cinematográfica orientada pela música (sanitizada contra prompt injection)
    const researchReport = await runSelfHealed(
      'cinematographic_research',
      () =>
        this.researchService.researchForProduction(
          {
            topic: input.projectName,
            musicalStyle: input.genreOrStyle,
            emotionalIntent: input.conceptSummary || input.genreOrStyle,
            editingChallenge: memoryDiagnosis.repetitionAlerts[0]?.recommendation,
          },
          {
            maxReferences: 3,
            persistDir: isolatedProjectDir,
            offlineOnly: !perms.allowWebResearch,
          },
        ),
      () => ({
        searchedAt: new Date().toISOString(),
        queries: [],
        references: [],
        synthesizedPrinciples: [],
        onlineSourcesQueried: false,
        limitations: ['Pesquisa recuperada em modo local.'],
      }),
      'Fallback para princípios cinematográficos locais sanitizados.',
    )

    // Etapa 6: Desenvolver Direção Cinematográfica Original (11 dimensões, sem receita fixa)
    const brief = craftOriginalCinematicDirection({
      musicName: input.projectName,
      artistName: input.artistName,
      genreOrStyle: input.genreOrStyle,
      lyricsSummary: input.lyricsSummary,
      conceptSummary: input.conceptSummary,
      visualPalette: input.visualPalette,
      musicalMap,
      memoryDiagnosis,
      researchPrinciples: researchReport.synthesizedPrinciples,
    })
    creativeDecisions.push(
      `Direção concebida: ${brief.visualLanguage} (abertura=${brief.openingStrategy.kind}, clímax=${brief.climaxConstruction.kind}, encerramento=${brief.endingStrategy.kind}).`,
    )

    const toolkitSnapshot = this.toolkitService.getSnapshot()

    // Etapa 7: Montar prompt aberto e consultar provedor externo quando fornecido (sem troca silenciosa!)
    const openDirectorPrompt = buildOpenCreativeDirectorPrompt({
      projectName: input.projectName,
      provider: input.provider,
      brief,
      musicalMap,
      mediaPackage: mediaInspect.providerPackage,
      continuity: mediaInspect.continuity,
      memoryDiagnosis,
      toolkitSnapshot,
      userInstruction: input.userInstruction,
      timeline: input.timeline,
    })

    let workingTimeline = input.timeline
    let modelUsed: string | null = input.provider === 'manual' ? 'open-creative-engine-local' : null

    if (input.provider !== 'manual' && input.invokeAiProvider) {
      const aiOutcome = await runSelfHealed(
        `ai_provider_${input.provider}`,
        async () => {
          const res = await input.invokeAiProvider!(openDirectorPrompt)
          modelUsed = res.canonicalModel || res.modelUsed
          const parsed = parseEditorAiDirectorPlan(res.rawText)
          if (!parsed) {
            throw new Error(`Resposta fora do formato JSON válido de ${input.provider}.`)
          }
          const applied = applyEditorAiDirectorPlan(workingTimeline, input.assets, parsed)
          if (applied.appliedOperationsCount > 0) {
            workingTimeline = applied.timeline
            creativeDecisions.push(
              `Plano autoral de ${input.provider} (${modelUsed ?? input.provider}) integrado com ${applied.appliedOperationsCount} ajuste(s).`,
            )
          }
          return true
        },
        () => false,
        `Self-Healing preservou a direção cinematográfica aberta para ${input.provider} sem trocar silenciosamente de provedor.`,
      )
      void aiOutcome
    }

    // Etapa 9: Stock Footage Engine (apenas quando a narrativa realmente pede e dentro das permissões)
    const stockProvenance: StockLicenseProvenanceRecord[] = []
    let stockInsertAsset: Parameters<MontageLabService['runMontageExperiment']>[0]['stockInsertAsset'] = null

    if (perms.allowStockFootageSearch && brief.stockMediaNeeds.length > 0) {
      const localStockSvc = new StockFootageEngineService()
      for (const lib of input.personalStockLibraries ?? []) {
        localStockSvc.registerPersonalLibrary(lib)
      }
      const query = brief.stockMediaNeeds[0]!
      const found = await runSelfHealed(
        'stock_footage_search',
        () =>
          localStockSvc.search({
            query,
            mediaKind: 'video',
            sources: input.personalStockLibraries?.length ? ['personal_library'] : ['personal_library'],
            preferredAspect: input.timeline.aspect,
            limitPerSource: 3,
          }),
        () => ({ candidates: [], rejectedCount: 0, sourceDiagnostics: [] }),
        'Prosseguiu sem mídia externa após falha na pesquisa de acervo.',
      )
      if (perms.allowStockDownload && found.candidates.length > 0) {
        const chosen = found.candidates[0]!.candidate
        const acquired = await runSelfHealed(
          'stock_footage_acquire',
          () =>
            localStockSvc.acquireLicensedCandidate({
              candidate: chosen,
              destinationDir: isolatedProjectDir,
              narrativePurpose: `Apoio narrativo licenciado para "${input.projectName}" (${query}).`,
              targetPaletteHint: brief.photographicTreatment.lookDescription,
            }),
          () => null,
          'Manteve apenas mídias da produção após falha na aquisição de stock.',
        )
        if (acquired) {
          const assetId = `stock_${acquired.provenance.provenanceId}`
          stockProvenance.push(acquired.provenance)
          addedEditorAssets.push({
            assetId,
            name: `${chosen.title} (Stock ${chosen.origin})`,
            sourcePath: acquired.localFilePath,
            kind: chosen.mediaKind,
            duration: chosen.durationSec ?? 4,
            width: chosen.width,
            height: chosen.height,
            fps: 24,
            hasAlpha: false,
          })
          stockInsertAsset = {
            assetId,
            durationSec: Math.min(4, Math.max(1.5, totalDur * 0.2)),
            startSec: Math.min(Math.max(0, totalDur * 0.45), Math.max(0, totalDur - 2)),
            provenanceId: acquired.provenance.provenanceId,
            colorGrade: acquired.recommendedColorGrade,
          }
          creativeDecisions.push(
            `Mídia licenciada "${chosen.title}" (${chosen.origin} · ${chosen.license}) validada e incorporada com proveniência.`,
          )
        }
      }
    }

    // Etapa 10: Composições programáveis sob demanda no Creative Code Lab / HyperFrames alpha
    const customCompositions: CreativeCodeLabRenderArtifact[] = []
    let customCompositionAsset: Parameters<MontageLabService['runMontageExperiment']>[0]['customCompositionAsset'] = null

    if (
      perms.allowCreativeCodeLab &&
      brief.graphicElements.useCustomCodeLab &&
      !input.skipMediaRenderInFastMode
    ) {
      const policy = createProductionSandboxPolicy({
        productionId: input.projectId,
        authorizedInputDirs: [isolatedProjectDir],
        isolatedWorkDir: path.join(isolatedProjectDir, 'codelab_work'),
        authorizedOutputDir: path.join(isolatedProjectDir, 'codelab_out'),
      })
      fs.mkdirSync(policy.isolatedWorkDir, { recursive: true })
      fs.mkdirSync(policy.authorizedOutputDir, { recursive: true })

      const isShow = brief.climaxConstruction.kind === 'multicam_progressive_acceleration'
      const recipeKind = isShow ? 'audio_reactive_graphics' : 'authorial_transition'
      const artifact = await runSelfHealed(
        'creative_code_lab_render',
        () =>
          this.codeLabRunner.renderRecipe({
            recipe: {
              recipeId: `${safeProjectSlug.slice(0, 18)}_${recipeKind}`,
              name: isShow ? `Pulso de Palco · ${input.projectName}` : `Transição Autoral · ${input.projectName}`,
              kind: recipeKind,
              artisticIntent: brief.graphicElements.approach,
              durationSec: 1.2,
              width: 640,
              height: 360,
              fps: 15,
              requiresAlpha: true,
              parameters: {
                title: input.projectName,
                subtitle: input.artistName,
                accentColor: isShow ? '#35BF9B' : '#D8B46E',
              },
              autoApplyToFutureProductions: false,
            },
            policy,
            mode: 'preview_proxy',
          }),
        () => null,
        'Composição programável pulada após recuperação segura do sandbox.',
      )

      if (artifact) {
        customCompositions.push(artifact)
        const compAssetId = `codelab_${artifact.recipeId}`
        addedEditorAssets.push({
          assetId: compAssetId,
          name: `${artifact.name} (Code Lab Alpha)`,
          sourcePath: artifact.outputPath,
          kind: 'video',
          duration: artifact.durationSec,
          width: artifact.width,
          height: artifact.height,
          fps: artifact.fps,
          hasAlpha: artifact.hasAlpha,
        })
        customCompositionAsset = {
          assetId: compAssetId,
          durationSec: artifact.durationSec,
          startSec: Math.min(Math.max(0.2, totalDur * 0.5), Math.max(0, totalDur - artifact.durationSec)),
          hasAlpha: artifact.hasAlpha,
          recipeId: artifact.recipeId,
          sourceProjectDir: path.dirname(artifact.sourceHtmlPath),
        }
        creativeDecisions.push(
          `Efeito sob demanda "${artifact.name}" renderizado em WebM VP9 alpha e inspecionado (fonte editável preservada).`,
        )
      }
    }

    // Etapas 11, 12 & 13: Laboratório de Montagem — prévia curta real A/B/C, inspeção e comparação
    const allAssetsForPreview: EditorAsset[] = [
      ...input.assets,
      ...addedEditorAssets.map((a) => ({
        id: a.assetId,
        projectId: input.projectId,
        kind: a.kind,
        origin: 'file' as const,
        name: a.name,
        sourcePath: a.sourcePath,
        duration: a.duration,
        width: a.width,
        height: a.height,
        fps: a.fps,
        hasAudio: false,
        proxyStatus: 'none' as const,
        proxyPath: null,
        thumbsPath: null,
        thumbsCount: 0,
        thumbsTileWidth: 0,
        waveformPath: null,
        createdAt: startedAt,
      })),
    ]

    const montageExperiment = await this.montageLabService.runMontageExperiment({
      baseTimeline: workingTimeline,
      assets: allAssetsForPreview,
      brief,
      musicalMap,
      continuity: mediaInspect.continuity,
      memoryDiagnosis,
      workDir: isolatedProjectDir,
      renderRealPreviews: !input.skipMediaRenderInFastMode,
      previewDurationSec: Math.min(2.5, totalDur),
      customCompositionAsset,
      stockInsertAsset,
    })

    const winnerVariant =
      montageExperiment.comparedVariants.find((v) => v.variantId === montageExperiment.winnerVariantId) ??
      montageExperiment.comparedVariants[0]!
    creativeDecisions.push(montageExperiment.selectionRationale)

    const realInspectionPerformed =
      mediaInspect.continuity.realMediaInspectedCount > 0 ||
      montageExperiment.comparedVariants.some((v) => v.previewInspected) ||
      customCompositions.some((c) => c.inspection.inspected)

    // Etapas 14 & 15: Ciclo limitado de refinamento + Controle de Qualidade Profissional (17 critérios)
    const refined = this.montageLabService.runBoundedRefinementCycle({
      timeline: winnerVariant.timeline,
      assets: allAssetsForPreview,
      brief,
      continuity: mediaInspect.continuity,
      memoryDiagnosis,
      realInspectionPerformed,
      maxCycles: perms.maxRefinementCycles ?? 2,
    })

    for (const cycle of refined.cycles) {
      for (const act of cycle.actionsApplied) {
        improvementsApplied.push(`[Ciclo ${cycle.cycleNumber}] ${act}`)
      }
    }

    // Etapa 16: Grava assinatura real da timeline final na Memória Cinematográfica do artista
    memoryStore.recordProductionTimeline({
      artistId: input.artistId,
      artistName: input.artistName,
      projectId: input.projectId,
      projectName: input.projectName,
      timeline: refined.finalTimeline,
      narrativeStrategy: brief.narrativeStrategy,
      paletteSummary: brief.photographicTreatment.lookDescription,
      typographyStyle: brief.graphicElements.typographyMood,
      userApproved: false,
    })

    const expansionJobs = input.runId ? this.expansionService.listJobsForRun(input.runId) : []

    const snapshot: CreativeDirectorSessionSnapshot = {
      sessionId: `oce-${safeProjectSlug}-${Date.now().toString(36)}`,
      projectId: input.projectId,
      runId: input.runId ?? null,
      projectName: input.projectName,
      artistId: input.artistId,
      artistName: input.artistName,
      providerUsed: input.provider,
      modelUsed,
      autonomyMode: input.autonomyMode,
      autonomousModeCleanUi: perms.autonomousFullPostProduction && input.autonomyMode !== 'assisted',
      status: 'completed',
      startedAt,
      completedAt: new Date().toISOString(),
      brief,
      toolkitSnapshot,
      musicalMap,
      mediaPackage: mediaInspect.providerPackage,
      continuity: mediaInspect.continuity,
      memoryDiagnosis,
      researchReferences: researchReport.references,
      stockProvenance,
      expansionJobs,
      customCompositions,
      montageExperiment,
      refinementCycles: refined.cycles,
      qcScorecard: refined.finalQc,
      creativeDecisions,
      improvementsApplied,
      selfHealingEvents,
      openDirectorPrompt,
      finalTimeline: refined.finalTimeline,
      addedEditorAssets,
    }

    this.sessionsByProject.set(input.projectId, snapshot)
    return snapshot
  }
}

export const defaultOpenCreativeEngineOrchestrator = new OpenCreativeEngineOrchestrator()
