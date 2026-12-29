import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import type { MusicSegment } from '../../../shared/musicAnalysis'
import {
  ANALYSIS_STAGES,
  ANALYSIS_STAGE_LABELS,
  MUSIC_INTELLIGENCE_ANALYSIS_VERSION,
  MUSIC_INTELLIGENCE_PROMPT_VERSION,
  MUSIC_INTELLIGENCE_SCHEMA_VERSION,
  computeSummaryFromSegments,
  defaultMusicAnalysisConfig,
  sampleToSec,
  type AudioMetadata,
  type IntelligentSegment,
  type MusicAnalysisConfig,
  type MusicAnalysisStage,
  type MusicIntelligenceProgressEvent,
  type MusicIntelligenceReport,
  type MusicSegmentSubtype,
  type MusicSegmentType,
} from '../../../shared/musicIntelligence/types'
import {
  runAcousticAnalysis,
  type AcousticAnalysisSnapshot,
} from '../../../shared/musicIntelligence/acousticEngine'
import {
  buildVocalAlignment,
  type RawWhisperWord,
  type VocalAlignmentResult,
} from '../../../shared/musicIntelligence/lyricAlignmentEngine'
import {
  ANTIGRAVITY_MUSICAL_JSON_SCHEMA,
  buildAntigravityEvidencePrompt,
  composeMusicalStudy,
  parseAntigravityMusicalResponse,
  type AntigravityMusicalResponse,
} from '../../../shared/musicIntelligence/musicalIntelligencePrompt'
import {
  collectCandidateBoundaries,
  optimizeSegmentation,
  reanalyzeSingleSegmentLocal,
} from '../../../shared/musicIntelligence/segmentationOptimizer'
import {
  enforceAndValidateSegments,
  mergeAdjacentSegmentsValidated,
  splitSegmentValidated,
} from '../../../shared/musicIntelligence/deterministicValidator'
import { resolveLipSyncRouting } from '../../../shared/musicIntelligence/lipSyncRouter'
import { extractJsonFromText } from '../../../shared/audio/aiCutPlan'
import { musicRepository } from '../../repositories/musicRepository'
import { projectRepository } from '../../repositories/projectRepository'
import { settingsRepository } from '../../repositories/settingsRepository'
import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import {
  formatAiStudioDirectorProviderLabel,
  resolveEffectiveStageDirector,
  type AiStudioPrimaryDirectorConfig,
} from '../../../shared/aiStudio/productionDirectorConfig'
import type { AiStudioStructuredStepRunner } from '../aiStudio/AiStudioStructuredAiRouter'
import { getUserDataPath } from '../../paths'
import { logger } from '../logging/logger'
import { runFfmpeg } from '../audio/ffmpeg'
import { transcribeLocalAudio } from '../shorts/transcribeLocal'
import {
  atlasAiProviderLabel,
  isFreeAtlasAiProvider,
  type AtlasAiProviderId,
} from '../../../shared/ai/providers'
import type { NeuralChatRuntimeDeps } from '../neural/NeuralChatService'
import { runReleaseAi } from '../production/releaseAi'
import type { AntigravityService } from '../antigravity/AntigravityService'
import { ingestAudioFile } from './AudioIngestionService'
import { separateAudioSources } from './SourceSeparationService'
import { musicIntelligenceRepository } from './MusicIntelligenceRepository'

/**
 * Orquestrador do Motor de Inteligência Musical (Fases 2 a 8).
 *
 * - Executa as 10 etapas reais de forma assíncrona, com eventos de progresso genuínos e cancelamento seguro.
 * - Mantém cache em 5 camadas independentes (acústica, stems, alinhamento, interpretação, segmentação):
 *   alterar `targetDurationMs` ou opções de otimização NÃO reexecuta FFmpeg, stems, Whisper nem Antigravity!
 * - Integra com `AntigravityService` enviando o áudio MP3 leve + evidências estruturadas + schema Zod,
 *   com fallback local transparente (nunca finge que o Antigravity executou).
 * - Valida 100% dos segmentos pelo validador determinístico antes de persistir ou aplicar na timeline.
 */

const activeControllers = new Map<string, { jobId: string; controller: AbortController }>()

function shortHash(value: unknown): string {
  return crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 20)
}

function readWhisperWordsIfAvailable(trackOriginalPath: string): RawWhisperWord[] {
  try {
    const jsonPath = path.join(path.dirname(trackOriginalPath), 'captions', 'faster-whisper.json')
    if (!fs.existsSync(jsonPath)) return []
    const parsed = JSON.parse(fs.readFileSync(jsonPath, 'utf8')) as { words?: unknown }
    if (!Array.isArray(parsed.words)) return []
    return parsed.words.filter(
      (w): w is RawWhisperWord =>
        Boolean(w) &&
        typeof w === 'object' &&
        typeof (w as RawWhisperWord).word === 'string' &&
        Number.isFinite(Number((w as RawWhisperWord).start)) &&
        Number.isFinite(Number((w as RawWhisperWord).end)),
    )
  } catch {
    return []
  }
}

async function createListeningProxyMp3(
  sourcePath: string,
  durationSec: number,
): Promise<{ dir: string; file: string } | null> {
  try {
    const dir = path.join(getUserDataPath(), 'antigravity', 'music-intel', `track-${randomUUID().slice(0, 8)}`)
    fs.mkdirSync(dir, { recursive: true })
    const file = path.join(dir, 'musica.mp3')
    await runFfmpeg(
      ['-y', '-i', sourcePath, '-vn', '-ac', '1', '-ar', '22050', '-b:a', '64k', '-t', String(Math.ceil(durationSec) + 1), file],
      180_000,
    )
    return fs.existsSync(file) ? { dir, file } : null
  } catch (error) {
    logger.warn('music_intelligence.proxy_failed', {
      message: error instanceof Error ? error.message : String(error),
    })
    return null
  }
}

/** Converte segmentos inteligentes (samples exatos) para `MusicSegment[]` da timeline existente sem perder metadados. */
export function intelligentSegmentsToTrackCuts(
  segments: IntelligentSegment[],
  sampleRate: number,
  usedAntigravity: boolean,
): MusicSegment[] {
  return segments.map((seg) => ({
    id: seg.id,
    start: sampleToSec(seg.startSample, sampleRate),
    end: sampleToSec(seg.endSample, sampleRate),
    label: seg.label,
    source: seg.manualOverride ? 'manual' : usedAntigravity ? 'antigravity' : 'auto',
    reason: seg.cutReason,
    confidence: seg.confidence.overall,
    kind: seg.type === 'BAND' ? 'banda' : 'canto',
    startSample: seg.startSample,
    endSample: seg.endSample,
    subtype: seg.subtype,
    section: seg.section,
    requiresReview: seg.requiresReview,
    forcedBoundary: seg.forcedBoundary,
    lipSyncEligible: seg.lipSync.eligible,
    lipSyncTarget: seg.lipSync.target,
    probableInstrument: seg.probableInstrument,
  }))
}

export function cancelMusicIntelligenceAnalysis(trackId: string): boolean {
  const active = activeControllers.get(trackId)
  if (!active) return false
  active.controller.abort()
  activeControllers.delete(trackId)
  return true
}

export async function runMusicIntelligenceAnalysis(input: {
  trackId: string
  config?: Partial<MusicAnalysisConfig>
  antigravity: AntigravityService
  /** Roteador multi-provedor opcional (Claude/Codex/Antigravity) para respeitar a IA principal da produção. */
  structuredAiRouter?: AiStudioStructuredStepRunner | null
  /** Sobrescrita opcional de configuração de IA da produção vinculada. */
  primaryAiDirector?: AiStudioPrimaryDirectorConfig | null
  /** IA explicitamente escolhida pelo usuário no Editor de Música (Codex, Claude, Antigravity ou Modelos gratuitos). */
  provider?: AtlasAiProviderId | null
  /** Dependências multi-IA usadas quando o usuário escolhe Modelos gratuitos (ou provedor direto). */
  aiDeps?: NeuralChatRuntimeDeps | null
  /** Quando true, pula reexecução de IA se já houver interpretação em cache e foca em reotimizar cortes. */
  optimizeOnly?: boolean
  /** Quando true, ignora cache de interpretação para forçar nova análise completa da IA. */
  forceRefreshInterpretation?: boolean
  /** Aplica automaticamente à timeline da faixa após validação (padrão true). */
  applyToTimeline?: boolean
  onProgress?: (event: MusicIntelligenceProgressEvent) => void
}): Promise<MusicIntelligenceReport> {
  const track = musicRepository.get(input.trackId)
  if (!track) throw new Error('Música não encontrada.')
  const sourcePath = [track.originalPath, track.previewPath].find((p) => p && fs.existsSync(p))
  if (!sourcePath) throw new Error('Arquivo de áudio original não encontrado.')

  // Cancela execução anterior desta mesma faixa para evitar concorrência duplicada
  cancelMusicIntelligenceAnalysis(track.id)
  const controller = new AbortController()
  const jobId = `mint-${randomUUID().slice(0, 10)}`
  const startedAt = new Date().toISOString()
  activeControllers.set(track.id, { jobId, controller })

  const config = defaultMusicAnalysisConfig(input.config)
  const timingsMs: Record<string, number> = {}
  const cacheHits = {
    acoustic: false,
    stems: false,
    alignment: false,
    interpretation: false,
    segmentation: false,
  }

  const emit = (stage: MusicAnalysisStage, detail?: string, percent: number | null = null) => {
    const stageIndex = ANALYSIS_STAGES.indexOf(stage) + 1
    input.onProgress?.({
      jobId,
      trackId: track.id,
      stage,
      stageIndex,
      stageCount: ANALYSIS_STAGES.length,
      label: ANALYSIS_STAGE_LABELS[stage],
      detail,
      percent,
      indeterminate: percent == null,
      startedAt,
    })
  }

  const checkAbort = () => {
    if (controller.signal.aborted) {
      throw new Error('Análise cancelada pelo usuário.')
    }
  }

  const project = track.projectId ? projectRepository.get(track.projectId) : null
  const officialLyrics = (project?.songLyrics ?? '').trim()
  const existingReport = musicIntelligenceRepository.getReport(track.id)

  try {
    // ── Etapa 1: Preparando áudio ──
    const t1 = Date.now()
    emit('preparing_audio', 'Inspecionando metadados originais e decodificando PCM canônico...', 8)
    const ingested = await ingestAudioFile({
      sourcePath,
      keepCanonicalWav: false,
      signal: controller.signal,
    })
    timingsMs.preparing_audio = Date.now() - t1
    checkAbort()

    // ── Etapa 2: Separando fontes ──
    const t2 = Date.now()
    emit('separating_sources', 'Verificando cache de stems e separação vocal/instrumental...', null)
    const stems = await separateAudioSources({
      sourcePath,
      audioHash: ingested.audioHash,
      channels: ingested.metadata.channels,
      analysisSampleRate: ingested.analysisSampleRate,
      signal: controller.signal,
    })
    cacheHits.stems = stems.cacheHit
    timingsMs.separating_sources = Date.now() - t2
    checkAbort()

    // ── Etapa 3 & 4: Alinhamento de letra + legendas ──
    let currentCaptions = track.captions ?? []
    if (currentCaptions.length === 0 && config.autoTranscribeIfMissing && !input.optimizeOnly) {
      emit('aligning_lyrics', 'Gerando legendas com timestamps de palavras (Whisper local)...', null)
      const outputDir = path.join(path.dirname(sourcePath), 'captions')
      const transcribed = await transcribeLocalAudio(sourcePath, outputDir, {
        language: track.captionsLanguage || 'pt',
        model: 'medium',
      })
      checkAbort()
      if (transcribed.cues.length > 0) {
        currentCaptions = transcribed.cues
        musicRepository.saveCaptions(track.id, transcribed.cues, transcribed.language ?? track.captionsLanguage ?? null)
      }
    }

    const t4 = Date.now()
    emit('aligning_lyrics', 'Alinhando letra oficial, legendas e palavras ao áudio...', 35)
    const whisperWords = readWhisperWordsIfAvailable(sourcePath)
    const alignKey = shortHash({
      audioHash: ingested.audioHash,
      captions: currentCaptions,
      officialLyrics,
      wordsCount: whisperWords.length,
      v: MUSIC_INTELLIGENCE_ANALYSIS_VERSION,
    })
    let alignment = musicIntelligenceRepository.getCache<VocalAlignmentResult>('alignment', alignKey)
    if (alignment) {
      cacheHits.alignment = true
    } else {
      alignment = buildVocalAlignment({
        durationSec: ingested.metadata.totalSamplesPerChannel / ingested.metadata.sampleRate,
        sampleRate: ingested.metadata.sampleRate,
        totalSamples: ingested.metadata.totalSamplesPerChannel,
        captions: currentCaptions,
        officialLyrics,
        whisperWords,
      })
      await musicIntelligenceRepository.setCache(
        'alignment',
        alignKey,
        ingested.audioHash,
        MUSIC_INTELLIGENCE_ANALYSIS_VERSION,
        alignment,
      )
    }
    timingsMs.aligning_lyrics = Date.now() - t4
    checkAbort()

    // ── Etapas 3, 5 e 6: Análise acústica, atividade vocal, ritmo, estrutura, solos e transições ──
    const tAcoustic = Date.now()
    emit('detecting_vocals', 'Calculando atividade vocal musical, harmônicos e coral/vocalizações...', 48)
    const acousticKey = shortHash({
      audioHash: ingested.audioHash,
      stemMode: stems.mode,
      alignKey,
      v: MUSIC_INTELLIGENCE_ANALYSIS_VERSION,
    })
    let acoustic = musicIntelligenceRepository.getCache<AcousticAnalysisSnapshot>('acoustic', acousticKey)
    if (acoustic) {
      cacheHits.acoustic = true
      emit('analyzing_structure', 'Análise acústica e estrutura reaproveitadas do cache.', 62)
      emit('detecting_solos_transitions', 'Solos e transições reaproveitados do cache.', 68)
    } else {
      acoustic = runAcousticAnalysis({
        pcm: {
          sampleRate: ingested.metadata.sampleRate,
          channels: ingested.metadata.channels,
          totalSamplesPerChannel: ingested.metadata.totalSamplesPerChannel,
          mono: ingested.monoAnalysis,
          left: ingested.leftAnalysis,
          right: ingested.rightAnalysis,
          analysisSampleRate: ingested.analysisSampleRate,
          vocalStem: stems.vocalStem,
          accompanimentStem: stems.accompanimentStem,
          stemSeparationMode: stems.mode,
        },
        alignment,
      })
      emit('analyzing_structure', `BPM estimado: ${acoustic.estimatedBpm ?? '—'} · ${acoustic.transitions.length} transições estruturais`, 60)
      emit(
        'detecting_solos_transitions',
        `${acoustic.regions.filter((r) => r.soloScore >= 0.45).length} possível(is) solo(s) · ${acoustic.wordlessVocalRegionCount} vocalização(ões)/coral`,
        68,
      )
      await musicIntelligenceRepository.setCache(
        'acoustic',
        acousticKey,
        ingested.audioHash,
        MUSIC_INTELLIGENCE_ANALYSIS_VERSION,
        acoustic,
      )
    }
    timingsMs.acoustic_and_structure = Date.now() - tAcoustic
    checkAbort()

    // ── Etapa 7: Estudando a música com a IA selecionada da produção (sem fallback silencioso) ──
    const tAi = Date.now()
    const baseCandidates = collectCandidateBoundaries({ acoustic, alignment, config })
    let linkedPrimaryDirector: AiStudioPrimaryDirectorConfig | null = input.primaryAiDirector ?? null
    if (!linkedPrimaryDirector && track.projectId) {
      try {
        const runs = aiStudioRepository.listRunsByProject(track.projectId)
        const activeRun = runs[0] ?? null
        if (activeRun?.productionConfig?.primaryAiDirector) {
          linkedPrimaryDirector = activeRun.productionConfig.primaryAiDirector
        }
      } catch {
        /* faixa independente sem run AI Studio */
      }
    }
    const explicitFreeProvider = input.provider && isFreeAtlasAiProvider(input.provider) ? input.provider : null
    const explicitAssistantProvider =
      input.provider && !isFreeAtlasAiProvider(input.provider) ? input.provider : null
    const stageDirector = explicitAssistantProvider
      ? {
          provider: explicitAssistantProvider,
          model: null,
          effort: null,
          isLegacyRun: false,
          source: 'explicit' as const,
        }
      : resolveEffectiveStageDirector(
          linkedPrimaryDirector ? { primaryAiDirector: linkedPrimaryDirector } : null,
          'music_interpretation',
        )
    const effectiveProviderId: AtlasAiProviderId = explicitFreeProvider ?? stageDirector.provider
    const directorLabel = explicitFreeProvider
      ? atlasAiProviderLabel(explicitFreeProvider)
      : formatAiStudioDirectorProviderLabel(stageDirector.provider)
    const configuredModel =
      effectiveProviderId === 'antigravity'
        ? stageDirector.model || settingsRepository.get().defaultAntigravityModel?.trim() || 'default'
        : stageDirector.model || effectiveProviderId
    const interpKey = shortHash({
      audioHash: ingested.audioHash,
      acousticKey,
      promptVersion: MUSIC_INTELLIGENCE_PROMPT_VERSION,
      provider: effectiveProviderId,
      model: configuredModel,
      fullMusicalAnalysis: config.fullMusicalAnalysis,
    })

    let aiResponse: AntigravityMusicalResponse | null = null
    let usedAntigravity = false
    let effectiveModelLabel: string | null = null
    let fallbackNotice: string | null = null
    const extraStudyLimitations: string[] = []

    const cachedAi = !input.forceRefreshInterpretation
      ? musicIntelligenceRepository.getCache<AntigravityMusicalResponse>('interpretation', interpKey)
      : null

    if (cachedAi) {
      aiResponse = cachedAi
      usedAntigravity = true
      effectiveModelLabel = `${effectiveProviderId}:${configuredModel}`
      cacheHits.interpretation = true
      emit('studying_with_antigravity', `Estudo musical (${directorLabel}) reaproveitado do cache.`, 76)
    } else if (input.optimizeOnly) {
      fallbackNotice = `Reotimização rápida executada sobre o cache local (sem nova chamada ao ${directorLabel}).`
      emit('studying_with_antigravity', fallbackNotice, 76)
    } else if (!config.fullMusicalAnalysis) {
      fallbackNotice = 'Estudo completo desativado nas opções — segmentação baseada no motor acústico local.'
      emit('studying_with_antigravity', fallbackNotice, 76)
    } else if (explicitFreeProvider) {
      if (!input.aiDeps) {
        fallbackNotice = `${directorLabel} não está vinculado a esta sessão. Aplicado motor acústico determinístico local.`
        emit('studying_with_antigravity', fallbackNotice, 76)
      } else {
        try {
          emit(
            'studying_with_antigravity',
            `${directorLabel} interpretando evidências acústicas, estrutura musical e letra alinhada...`,
            null,
          )
          const prompt = buildAntigravityEvidencePrompt({
            trackName: track.name,
            audio: ingested.metadata,
            config,
            acoustic,
            alignment,
            candidates: baseCandidates.map((c) => ({
              timeMs: c.timeMs,
              sources: c.sources,
              strength: c.strength,
            })),
            officialLyrics,
            audioFilePath: null,
          })
          const reply = await runReleaseAi(input.aiDeps, {
            name: 'music-intelligence',
            schema: ANTIGRAVITY_MUSICAL_JSON_SCHEMA,
            prompt,
            provider: explicitFreeProvider,
            taskId: 'atlas.music',
          })
          checkAbort()
          const parsed = parseAntigravityMusicalResponse(reply.data, ingested.metadata.durationMs)
          if (parsed.ok) {
            aiResponse = parsed.data
            usedAntigravity = true
            effectiveModelLabel = `${explicitFreeProvider}:${reply.provider}`
            extraStudyLimitations.push(
              `Interpretação conduzida por ${reply.provider} sobre evidências acústicas determinísticas + letra alinhada.`,
            )
            await musicIntelligenceRepository.setCache(
              'interpretation',
              interpKey,
              ingested.audioHash,
              MUSIC_INTELLIGENCE_PROMPT_VERSION,
              parsed.data,
            )
            emit('studying_with_antigravity', `Estudo musical (${reply.provider}) concluído.`, 78)
          } else {
            fallbackNotice = `${reply.provider} respondeu fora do formato esperado (${parsed.error}). Aplicado motor acústico local.`
            emit('studying_with_antigravity', fallbackNotice, 76)
          }
        } catch (error) {
          fallbackNotice = `Falha em ${directorLabel}: ${error instanceof Error ? error.message : String(error)}. Aplicado motor acústico local.`
          emit('studying_with_antigravity', fallbackNotice, 76)
        }
      }
    } else if (stageDirector.provider !== 'antigravity') {
      // Roteamento explícito para Claude ou Codex via evidências acústicas + letra oficial (sem fallback silencioso para Antigravity)
      if (!input.structuredAiRouter) {
        fallbackNotice = `${directorLabel} selecionado para esta produção não está vinculado ao roteador de análise musical (fallback silencioso para Antigravity bloqueado). Aplicado motor acústico determinístico local.`
        emit('studying_with_antigravity', fallbackNotice, 76)
      } else {
        try {
          emit(
            'studying_with_antigravity',
            `${directorLabel} interpretando evidências acústicas, estrutura musical e letra alinhada...`,
            null,
          )
          const prompt = buildAntigravityEvidencePrompt({
            trackName: track.name,
            audio: ingested.metadata,
            config,
            acoustic,
            alignment,
            candidates: baseCandidates.map((c) => ({
              timeMs: c.timeMs,
              sources: c.sources,
              strength: c.strength,
            })),
            officialLyrics,
            audioFilePath: null,
          })
          const outcome = await input.structuredAiRouter.runStructuredStep({
            provider: stageDirector.provider,
            stageId: 'music_interpretation',
            model: stageDirector.model,
            effort: stageDirector.effort ?? 'low',
            schemaFile: 'music-intelligence-interpretation-schema.json',
            schema: ANTIGRAVITY_MUSICAL_JSON_SCHEMA,
            prompt,
            invalidMessage: `${directorLabel} retornou interpretação musical fora do contrato JSON esperado.`,
            timeoutMs: 180_000,
            printTimeout: '3m',
            signal: controller.signal,
          })
          checkAbort()
          const parsed = parseAntigravityMusicalResponse(outcome.data, ingested.metadata.durationMs)
          if (parsed.ok) {
            aiResponse = parsed.data
            usedAntigravity = true
            effectiveModelLabel = `${outcome.provenance.provider}:${outcome.provenance.canonicalModel || outcome.provenance.requestedModel || configuredModel}`
            extraStudyLimitations.push(
              `Interpretação conduzida por ${directorLabel} sobre evidências acústicas determinísticas + letra alinhada (provedor sem ingestão nativa de arquivo MP3 no CLI; sem troca silenciosa para Antigravity).`,
            )
            await musicIntelligenceRepository.setCache(
              'interpretation',
              interpKey,
              ingested.audioHash,
              MUSIC_INTELLIGENCE_PROMPT_VERSION,
              parsed.data,
            )
          } else {
            fallbackNotice = `${directorLabel} respondeu fora do contrato esperado (${parsed.error}). Aplicado motor acústico local determinístico sem troca silenciosa de provedor.`
            logger.warn('music_intelligence.routed_ai_parse_failed', {
              provider: stageDirector.provider,
              error: parsed.error,
            })
          }
        } catch (error) {
          if (controller.signal.aborted) throw error
          const msg = error instanceof Error ? error.message : String(error)
          fallbackNotice = `Falha ao consultar ${directorLabel} (${msg}). Aplicado motor acústico local determinístico sem troca silenciosa de provedor.`
          logger.warn('music_intelligence.routed_ai_failed', {
            provider: stageDirector.provider,
            message: msg,
          })
        }
      }
    } else {
      emit('studying_with_antigravity', 'Verificando conexão e enviando música + evidências ao Antigravity...', null)
      let agyStatus = input.antigravity.getStatus()
      if (!agyStatus.authenticated) {
        agyStatus = await input.antigravity.healthCheck()
      }
      checkAbort()

      if (!agyStatus.runtimePath || !agyStatus.authenticated) {
        fallbackNotice =
          'Antigravity não está conectado. Segmentação produzida apenas pelo motor acústico local (sem estudo contextual da IA).'
      } else {
        const proxy = await createListeningProxyMp3(sourcePath, ingested.metadata.durationMs / 1000)
        try {
          emit(
            'studying_with_antigravity',
            proxy
              ? 'Antigravity ouvindo a música e elaborando o estudo musical completo...'
              : 'Antigravity interpretando evidências acústicas e letra alinhada...',
            null,
          )
          const prompt = buildAntigravityEvidencePrompt({
            trackName: track.name,
            audio: ingested.metadata,
            config,
            acoustic,
            alignment,
            candidates: baseCandidates.map((c) => ({
              timeMs: c.timeMs,
              sources: c.sources,
              strength: c.strength,
            })),
            officialLyrics,
            audioFilePath: proxy?.file ?? null,
          })

          const rawText = await input.antigravity.runMusicalIntelligencePrompt({
            prompt,
            audioDir: proxy?.dir ?? null,
          })
          checkAbort()

          const extracted = extractJsonFromText(rawText)
          const parsed = parseAntigravityMusicalResponse(extracted, ingested.metadata.durationMs)
          if (parsed.ok) {
            aiResponse = parsed.data
            usedAntigravity = true
            effectiveModelLabel = `antigravity:${configuredModel}`
            await musicIntelligenceRepository.setCache(
              'interpretation',
              interpKey,
              ingested.audioHash,
              MUSIC_INTELLIGENCE_PROMPT_VERSION,
              parsed.data,
            )
          } else {
            fallbackNotice = `Antigravity respondeu fora do contrato esperado (${parsed.error}). Aplicado motor acústico local com validação determinística.`
            logger.warn('music_intelligence.antigravity_parse_failed', { error: parsed.error })
          }
        } catch (error) {
          if (controller.signal.aborted) throw error
          const msg = error instanceof Error ? error.message : String(error)
          fallbackNotice = `Falha ao consultar o Antigravity (${msg}). Aplicado motor acústico local com validação determinística.`
          logger.warn('music_intelligence.antigravity_failed', { message: msg })
        } finally {
          if (proxy) {
            try {
              fs.rmSync(proxy.dir, { recursive: true, force: true })
            } catch {
              /* ignore */
            }
          }
        }
      }
    }
    timingsMs.studying_with_antigravity = Date.now() - tAi
    checkAbort()

    // ── Etapa 8: Otimizando pontos de corte (DP dinâmico) ──
    const tOpt = Date.now()
    emit('optimizing_cuts', `Otimizando ritmo audiovisual (alvo flexível ${Math.round(config.targetDurationMs / 1000)}s · máximo 30s)...`, 84)
    const manualSegments =
      config.preserveManualEdits && existingReport?.audioHash === ingested.audioHash
        ? existingReport.segments.filter((s) => s.manualOverride)
        : []

    const optimized = optimizeSegmentation({
      acoustic,
      alignment,
      config,
      aiProposals: aiResponse?.segments ?? null,
      existingManualSegments: manualSegments,
    })
    timingsMs.optimizing_cuts = Date.now() - tOpt
    checkAbort()

    // ── Etapa 9: Validando segmentos deterministicamente ──
    const tVal = Date.now()
    emit('validating_segments', 'Verificando invariantes em samples (≤ 30.000 ms, 0 lacunas, 0 sobreposições)...', 92)
    const { segments, validation } = optimized
    if (validation.status === 'INVALID') {
      throw new Error(
        `Validação determinística falhou: ${validation.errors.map((e) => e.message).join(' | ')}`,
      )
    }
    timingsMs.validating_segments = Date.now() - tVal

    // ── Etapa 10: Persistindo estudo musical, timeline e roteamento LipSync ──
    const tFinal = Date.now()
    emit('preparing_timeline_lipsync', 'Salvando estudo musical e preparando timeline e roteamento LipSync...', 97)
    const musicalStudy = composeMusicalStudy({
      acoustic,
      alignment,
      aiResponse,
      antigravityModel: usedAntigravity ? (effectiveModelLabel ?? configuredModel) : null,
      extraLimitations: [
        ...extraStudyLimitations,
        ...(fallbackNotice ? [fallbackNotice] : []),
      ],
    })

    const now = new Date().toISOString()
    const report: MusicIntelligenceReport = {
      schemaVersion: MUSIC_INTELLIGENCE_SCHEMA_VERSION,
      analysisVersion: MUSIC_INTELLIGENCE_ANALYSIS_VERSION,
      reportId: `rep-${randomUUID().slice(0, 12)}`,
      trackId: track.id,
      projectId: track.projectId ?? null,
      audioHash: ingested.audioHash,
      createdAt: now,
      updatedAt: now,
      usedAntigravity,
      fallbackNotice,
      cacheHits,
      timingsMs,
      audio: ingested.metadata,
      configuration: config,
      musicalStudy,
      segments,
      summary: computeSummaryFromSegments(segments, ingested.metadata.durationMs),
      validation,
    }

    await musicIntelligenceRepository.saveReport(report, { pushToHistory: true })

    if (input.applyToTimeline !== false) {
      const cuts = intelligentSegmentsToTrackCuts(segments, ingested.metadata.sampleRate, usedAntigravity)
      musicRepository.update(track.id, {
        duration: sampleToSec(ingested.metadata.totalSamplesPerChannel, ingested.metadata.sampleRate),
        cutMode: 'automatico',
        cuts,
        selectedId: cuts[0]?.id ?? null,
        appliedPreset: null,
      })
    }
    timingsMs.preparing_timeline_lipsync = Date.now() - tFinal
    emit('preparing_timeline_lipsync', 'Análise musical concluída e validada.', 100)

    logger.info('music_intelligence.completed', {
      jobId,
      trackId: track.id,
      projectId: track.projectId ?? null,
      usedAntigravity,
      segments: segments.length,
      reviewCount: validation.reviewRequiredCount,
      forcedCount: validation.forcedBoundaryCount,
      lipSyncEligible: validation.lipSyncEligibleCount,
      cacheHits,
    })

    return report
  } finally {
    const current = activeControllers.get(track.id)
    if (current?.jobId === jobId) {
      activeControllers.delete(track.id)
    }
  }
}

/** Aplica manualmente uma alteração (classificação, subtipo, divisão, união ou bounds) passando pelo validador. */
export async function mutateIntelligentReport(input: {
  trackId: string
  action:
    | { kind: 'update_classification'; segmentId: string; type: MusicSegmentType; subtype: MusicSegmentSubtype; label?: string; markReviewed?: boolean }
    | { kind: 'restore_auto_classification'; segmentId: string }
    | { kind: 'merge_next'; segmentIndex: number }
    | { kind: 'split'; segmentId: string; splitSample: number }
    | { kind: 'reanalyze_segment'; segmentId: string }
    | { kind: 'apply_to_timeline' }
}): Promise<MusicIntelligenceReport> {
  const report = musicIntelligenceRepository.getReport(input.trackId)
  if (!report) throw new Error('Nenhum estudo musical salvo para esta faixa.')

  const audioCtx = {
    sampleRate: report.audio.sampleRate,
    totalSamplesPerChannel: report.audio.totalSamplesPerChannel,
    prepareLipSync: report.configuration.prepareLipSync,
  }

  let nextSegments = report.segments
  let nextValidation = report.validation

  if (input.action.kind === 'apply_to_timeline') {
    const cuts = intelligentSegmentsToTrackCuts(report.segments, report.audio.sampleRate, report.usedAntigravity)
    musicRepository.update(report.trackId, {
      cuts,
      selectedId: cuts[0]?.id ?? null,
    })
    return report
  }

  if (input.action.kind === 'update_classification') {
    const { segmentId, type, subtype, label, markReviewed } = input.action
    const updated = report.segments.map((seg) => {
      if (seg.id !== segmentId) return seg
      const requiresReview = markReviewed ? false : seg.requiresReview && type === seg.type && subtype === seg.subtype
      return {
        ...seg,
        type,
        subtype,
        label: label?.trim() || seg.label,
        requiresReview,
        reviewReasons: requiresReview ? seg.reviewReasons : [],
        manualOverride: true,
        lipSync: resolveLipSyncRouting({
          type,
          subtype,
          requiresReview,
          prepareLipSync: report.configuration.prepareLipSync,
          performerConfidence: 0.95,
        }),
      }
    })
    const enforced = enforceAndValidateSegments(updated, audioCtx)
    nextSegments = enforced.segments
    nextValidation = enforced.validation
  } else if (input.action.kind === 'restore_auto_classification') {
    const { segmentId } = input.action
    const updated = report.segments.map((seg) => {
      if (seg.id !== segmentId || !seg.autoClassificationSnapshot) return seg
      const snap = seg.autoClassificationSnapshot
      return {
        ...seg,
        type: snap.type,
        subtype: snap.subtype,
        section: snap.section,
        label: snap.label,
        manualOverride: false,
        lipSync: resolveLipSyncRouting({
          type: snap.type,
          subtype: snap.subtype,
          requiresReview: seg.requiresReview,
          prepareLipSync: report.configuration.prepareLipSync,
          performerConfidence: seg.confidence.performerClassification,
        }),
      }
    })
    const enforced = enforceAndValidateSegments(updated, audioCtx)
    nextSegments = enforced.segments
    nextValidation = enforced.validation
  } else if (input.action.kind === 'merge_next') {
    const merged = mergeAdjacentSegmentsValidated(report.segments, input.action.segmentIndex, audioCtx)
    if (!merged.ok) throw new Error(merged.error)
    nextSegments = merged.segments
    nextValidation = merged.validation
  } else if (input.action.kind === 'split') {
    const split = splitSegmentValidated(report.segments, input.action.segmentId, input.action.splitSample, audioCtx)
    if (!split.ok) throw new Error(split.error)
    nextSegments = split.segments
    nextValidation = split.validation
  } else if (input.action.kind === 'reanalyze_segment') {
    const track = musicRepository.get(input.trackId)
    if (!track) throw new Error('Música não encontrada.')
    const sourcePath = [track.originalPath, track.previewPath].find((p) => p && fs.existsSync(p))
    if (!sourcePath) throw new Error('Arquivo de áudio original não encontrado.')
    const ingested = await ingestAudioFile({ sourcePath })
    const project = track.projectId ? projectRepository.get(track.projectId) : null
    const alignment = buildVocalAlignment({
      durationSec: ingested.metadata.totalSamplesPerChannel / ingested.metadata.sampleRate,
      sampleRate: ingested.metadata.sampleRate,
      totalSamples: ingested.metadata.totalSamplesPerChannel,
      captions: track.captions ?? [],
      officialLyrics: project?.songLyrics ?? '',
      whisperWords: readWhisperWordsIfAvailable(sourcePath),
    })
    const acoustic = runAcousticAnalysis({
      pcm: {
        sampleRate: ingested.metadata.sampleRate,
        channels: ingested.metadata.channels,
        totalSamplesPerChannel: ingested.metadata.totalSamplesPerChannel,
        mono: ingested.monoAnalysis,
        left: ingested.leftAnalysis,
        right: ingested.rightAnalysis,
        analysisSampleRate: ingested.analysisSampleRate,
        stemSeparationMode: ingested.metadata.channels >= 2 ? 'stereo_spectral_dsp' : 'mono_spectral_dsp',
      },
      alignment,
    })
    const refreshed = reanalyzeSingleSegmentLocal({
      segments: report.segments,
      segmentId: input.action.segmentId,
      acoustic,
      alignment,
      config: report.configuration,
    })
    if (!refreshed) throw new Error('Segmento não encontrado para reanálise.')
    nextSegments = refreshed.segments
    nextValidation = refreshed.validation
  }

  const nextReport: MusicIntelligenceReport = {
    ...report,
    segments: nextSegments,
    summary: computeSummaryFromSegments(nextSegments, report.audio.durationMs),
    validation: nextValidation,
    updatedAt: new Date().toISOString(),
  }
  await musicIntelligenceRepository.saveReport(nextReport, { pushToHistory: false })

  const cuts = intelligentSegmentsToTrackCuts(nextSegments, report.audio.sampleRate, report.usedAntigravity)
  musicRepository.update(report.trackId, {
    cuts,
    selectedId: cuts[0]?.id ?? null,
  })
  return nextReport
}
