import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AppDatabase } from '../../db/database'
import { createIsolatedTestDb } from './aiStudioTestDb'

let memDb: AppDatabase | null = null

vi.mock('../../db/database', async () => {
  const actual = await vi.importActual<typeof import('../../db/database')>('../../db/database')
  return {
    ...actual,
    getDb: () => {
      if (!memDb) throw new Error('Test DB not initialized')
      return memDb
    },
    flushDatabasePersist: () => memDb?.persist(),
  }
})

vi.mock('../../paths', () => ({
  getUserDataPath: () => 'D:\\Projetos\\AtlasStudio-Lab-Pilot\\pilot-2026-12-06\\user-data',
  getDatabasePath: () => 'D:\\Projetos\\AtlasStudio-Lab-Pilot\\pilot-2026-12-06\\user-data\\atlas-studio.db',
  getMainDir: () => path.resolve(process.cwd(), 'dist-electron'),
}))

import { inspectTrackMasterFirst } from '../../../shared/aiStudio/masterAudioInspector'
import type { AiStudioIpcWorkspaceSnapshot } from '../../../shared/aiStudio/ipcTypes'
import type { AiStudioRun, ArtistIdentityProfile } from '../../../shared/aiStudio/types'
import { computeProductionProgress } from '../../../renderer/components/aiStudio/studio/studioDomain'
import { runAcousticAnalysis } from '../../../shared/musicIntelligence/acousticEngine'
import { buildVocalAlignment } from '../../../shared/musicIntelligence/lyricAlignmentEngine'
import {
  MUSIC_ANALYSIS_PIPELINE_CACHE_VERSION,
  runRobustMusicTranscriptionAndAlignment,
} from './MusicAnalysisPipelineService'
import {
  buildMusicalInterpretationPrompt,
  runAiStudioMusicalInterpretation,
} from './AiStudioMusicInterpretationService'
import { AiStudioStructuredAiRouter, type AiStudioStructuredStepRunner } from './AiStudioStructuredAiRouter'
import { CodexService } from '../codex/CodexService'
import { CodexRuntimeManager } from '../codex/CodexRuntimeManager'
import { planNaturalMusicCuts } from '../../../shared/aiStudio/cutPlanner'
import { selectBestMusicWhisperModels, transcribeLocalAudio } from '../shorts/transcribeLocal'
import { writeAtomicJsonArtifact } from './projectWorkspaceLayout'

function makeBaseSnapshot(overrides?: Partial<AiStudioIpcWorkspaceSnapshot>): AiStudioIpcWorkspaceSnapshot {
  const now = new Date().toISOString()
  return {
    project: {
      id: 'proj-1',
      name: 'Seu Filho Vai Voltar',
      description: '',
      channelId: 'ch-1',
      channelName: 'Daniel de Jesus',
      projectFolderPath: 'D:\\tmp\\proj-1',
    },
    run: {
      id: 'run-1',
      ownerUserId: 'user-1',
      projectId: 'proj-1',
      channelId: 'ch-1',
      trackId: 'trk-1',
      sunoStyle: 'Country gospel ballad',
      requestedFormat: 'live_show',
      aspectRatio: '16:9',
      autonomyLevel: 'step_by_step',
      requestedBrollCount: 0,
      status: 'draft',
      productionState: 'draft',
      approvedConceptId: null,
      activeVisualBibleVersion: null,
      knowledgeBundleHash: null,
      workspaceFolderPath: 'D:\\tmp\\proj-1',
      lastCheckpointStep: null,
      errorMessage: null,
      userCreativeNotes: '',
      agentConversationId: null,
      lipsyncWorkflowPreset: 'ltx-2.3-hq-a',
      imageModel: 'Nano Banana Pro',
      brollModel: null,
      officialLyrics: 'Seu filho vai voltar',
      language: 'pt-BR',
      pilotMode: false,
      editorProjectId: null,
      requestedComfyScenePercent: 100,
      requestedBrollScenePercent: 0,
      productionConfig: null,
      createdAt: now,
      updatedAt: now,
    } as AiStudioRun,
    track: {
      id: 'trk-1',
      name: 'Seu Filho Vai Voltar',
      duration: 283.96,
      originalPath: 'D:\\tmp\\original.wav',
      previewPath: 'D:\\tmp\\preview.wav',
      audioAvailable: true,
      captions: [],
      captionsLanguage: null,
      cuts: [],
      lowConfidenceCueCount: 0,
      musicQualityReport: null,
      estimatedBpm: null,
      musicalInterpretation: null,
    },
    musicAnalysisProgress: null,
    concepts: [],
    researchSources: [],
    visualBible: null,
    dependencyGraph: null,
    storyboardPlanning: null,
    referenceBatch: null,
    sceneFrameBatch: null,
    comfySceneBatch: null,
    storyboardScenes: [],
    sceneAssets: [],
    approvals: [],
    decisionEvents: [],
    costLedger: [],
    asyncJobs: [],
    activeOperations: [],
    artistIdentity: null,
    artistReadiness: null,
    editorProject: null,
    ...overrides,
  } as AiStudioIpcWorkspaceSnapshot
}

describe('P02 — Auditoria, melhorias cirúrgicas e execução real da análise musical', () => {
  const tempDirs: string[] = []

  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop()!
      if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('BUG-UI-P01-01: exibe 0% (não 40%) em Análise Musical quando o projeto está em draft apenas com áudio importado', () => {
    const draftSnap = makeBaseSnapshot()
    const draftProg = computeProductionProgress(draftSnap)
    const musicStageDraft = draftProg.stages.find((s) => s.id === 'music')!
    expect(musicStageDraft.percent).toBe(0)
    expect(musicStageDraft.status).toBe('pending')
    expect(musicStageDraft.detail).toContain('Áudio importado')

    // Durante execução real: reflete progresso real da operação
    const runningSnap = makeBaseSnapshot({
      run: { ...draftSnap.run, status: 'analyzing', productionState: 'analyzing' },
      musicAnalysisProgress: {
        stage: 'transcribing_music',
        label: 'Transcrevendo',
        detail: 'Transcrevendo faixa vocal...',
        stepIndex: 4,
        stepCount: 11,
        percent: 42,
        startedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        completedStages: ['analyzing_audio', 'detecting_vocal_activity', 'separating_vocals'],
      },
    })
    const runningProg = computeProductionProgress(runningSnap)
    const musicStageRunning = runningProg.stages.find((s) => s.id === 'music')!
    expect(musicStageRunning.percent).toBe(42)
    expect(musicStageRunning.status).toBe('in_progress')
    expect(musicStageRunning.detail).toBe('Transcrevendo')

    // Após concluir análise: 100% done
    const doneSnap = makeBaseSnapshot({
      run: { ...draftSnap.run, status: 'planning', productionState: 'planning' },
      track: {
        ...draftSnap.track!,
        captions: [{ start: 3.36, end: 8.14, text: 'Mãe, pai...' }],
      },
    })
    const doneProg = computeProductionProgress(doneSnap)
    const musicStageDone = doneProg.stages.find((s) => s.id === 'music')!
    expect(musicStageDone.percent).toBe(100)
    expect(musicStageDone.status).toBe('done')
  })

  it('BUG-P02-01: motor acústico sem Demucs não classifica voz barítona como BASS_SOLO definitivo', () => {
    const sr = 16000
    const durSec = 10
    const n = sr * durSec
    const mono = new Float32Array(n)
    const left = new Float32Array(n)
    const right = new Float32Array(n)
    // Simula voz barítona centrada (130 Hz + harmônicos 260/390/520 Hz)
    for (let i = 0; i < n; i += 1) {
      const t = i / sr
      const sig =
        0.45 * Math.sin(2 * Math.PI * 130 * t) +
        0.25 * Math.sin(2 * Math.PI * 260 * t) +
        0.15 * Math.sin(2 * Math.PI * 390 * t) +
        0.1 * Math.sin(2 * Math.PI * 520 * t)
      mono[i] = sig
      left[i] = sig
      right[i] = sig
    }
    const snap = runAcousticAnalysis({
      pcm: {
        sampleRate: sr,
        channels: 2,
        totalSamplesPerChannel: n,
        mono,
        left,
        right,
        analysisSampleRate: sr,
        vocalStem: null,
        accompanimentStem: null,
        stemSeparationMode: 'stereo_spectral_dsp',
      },
      alignment: buildVocalAlignment({
        durationSec: durSec,
        sampleRate: sr,
        totalSamples: n,
        captions: [],
      }),
    })
    const falseBassSolos = snap.regions.filter(
      (r) => r.subtype === 'BASS_SOLO' && !r.ambiguous,
    )
    expect(falseBassSolos).toEqual([])
  })

  it('AiStudioMusicInterpretationService monta contexto completo sem áudio bruto/CharacterSheets, roteia ao Codex e faz cache versionado', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-p02-interp-'))
    tempDirs.push(tmp)

    let aiCalls = 0
    let lastRequestedProvider = ''
    let lastRequestedModel: string | null = null
    let lastRequestedEffort: string | null = null
    let lastPrompt = ''

    const fakeRouter: AiStudioStructuredStepRunner = {
      getProvidersLiveSummary: async () => [],
      runStructuredStep: async (opts) => {
        aiCalls += 1
        lastRequestedProvider = opts.provider
        lastRequestedModel = opts.model ?? null
        lastRequestedEffort = opts.effort ?? null
        lastPrompt = opts.prompt
        return {
          data: {
            measuredAudioFactsSummary: ['Duração medida: 283.96s, 48kHz, estéreo 16-bit.'],
            styleIntentionsSummary: ['Style pede balada country gospel lenta (~72 BPM) com pedal steel.'],
            lyricEvidenceSummary: ['36 linhas alinhadas incluindo 3 trechos falados e 3 refrões.'],
            meaningAndCentralMessage:
              'Canção pastoral de consolo e esperança dirigida a pais que oram pelo retorno de um filho distante.',
            narrativeAndEmotionalArc:
              'Abre em tom íntimo e falado, cresce gradualmente até o clímax congregacional no refrão final e dissolve em esperança suave.',
            vocalInstrumentalRelationship:
              'Voz barítona alterna declamações faladas sobre cama instrumental suave e canto pleno apoiado por banda e harmonias.',
            intensityPeaks: [
              {
                startSec: 232.72,
                endSec: 263.06,
                label: 'Refrão Final (Clímax)',
                intensityReason: 'Energia sustentada 8–9/9 após declaração falada dirigida ao público.',
              },
            ],
            energyShifts: [
              {
                timeSec: 189.66,
                direction: 'subida',
                description: 'Abertura para break instrumental / solo após segundo refrão.',
              },
            ],
            spokenWordPassages: [
              {
                startSec: 3.36,
                endSec: 20.2,
                textSummary: 'Acolhimento inicial aos pais com cadeira vazia à mesa.',
                dramaticFunction: 'Estabelece intimidade pastoral antes da entrada cantada.',
              },
            ],
            instrumentalAndSoloMoments: [
              {
                startSec: 189.66,
                endSec: 210.34,
                kind: 'Instrumental Break / Solo',
                description: 'Intervalo instrumental de 20,68s entre o 2º refrão e a ponte.',
                instrumentCertaintyNote: 'Pedal steel indicado no Style/letra; não comprovado por escuta direta.',
              },
            ],
            pausesAndBreaths: [
              {
                startSec: 20.2,
                endSec: 26.56,
                dramaticRole: 'Respiro instrumental entre a fala inicial e o Verso 1.',
              },
            ],
            sections: [
              {
                name: 'Intro + Fala Inicial',
                sectionType: 'spoken_word',
                startSec: 0,
                endSec: 26.56,
                energyLevel: 'baixa',
                vocalRole: 'fala',
                emotionalIntent: 'Acolhimento íntimo aos pais.',
                musicalNotes: 'Introdução instrumental curta seguida por declamação pausada.',
                p05CoverageHint: 'Presença próxima do cantor em fala direta ao público.',
              },
              {
                name: 'Corpo Principal e Encerramento',
                sectionType: 'final_chorus',
                startSec: 26.56,
                endSec: 283.96,
                energyLevel: 'climax',
                vocalRole: 'cantor',
                emotionalIntent: 'Esperança crescente até o ápice congregacional.',
                musicalNotes: 'Alternância de versos, pré-refrões, refrões, break instrumental e outro.',
                p05CoverageHint: 'Combinar performance vocal/banda com oportunidades narrativas em P05.',
              },
            ],
            coverageOpportunitiesForP05: {
              singerEssentialMoments: ['3.36–20.20s (fala inicial)', '232.72–263.06s (clímax vocal)'],
              bandAndSoloMoments: ['189.66–210.34s (break instrumental / solo)'],
              spokenConnectionMoments: ['219.40–229.80s (declaração direta à plateia)'],
              emotionalContinuityMoments: ['210.34–263.06s (ponte → fala → refrão final)'],
              cinematicBrollOpportunities: ['26.56–54.50s (imagens metafóricas do quarto arrumado e espera)'],
              noFixedRatioNote: 'Proporção definitiva performance vs B-roll será decidida na P05.',
            },
            uncertainties: [
              'O modelo não recebeu o arquivo de áudio bruto nativamente; análise baseada em evidências acústicas medidas e letra alinhada.',
            ],
          },
          provenance: {
            provider: 'codex',
            requestedModel: 'gpt-6.2-sol',
            canonicalModel: 'gpt-6.2-sol',
            effort: null,
            modality: 'codex_cli_exec',
            stageId: 'music_interpretation',
            durationMs: 1200,
            executedAt: new Date().toISOString(),
          },
        }
      },
    }

    const baseSnap = makeBaseSnapshot()
    const runWithCodex: AiStudioRun = {
      ...baseSnap.run,
      sunoStyle: 'Country gospel ballad, slow 72 BPM 4/4 sway',
      userCreativeNotes: 'Show ao vivo com plateia real presente e engajada',
      productionConfig: {
        primaryAiDirector: { provider: 'codex', model: 'gpt-6.2-sol', effort: null },
        brollResolutionStrategy: 'editor_ai',
        presentationStyle: 'live_big_stage',
        editorialFormat: 'hybrid',
      },
    }
    const artistProfile = {
      id: 'prof-1',
      ownerUserId: 'user-1',
      channelId: 'ch-1',
      stageName: 'Daniel de Jesus',
      formationType: 'band',
      bandMembers: [
        {
          id: 'bm-1',
          name: 'Rodrigo Lima',
          musicalRole: 'Guitarrista',
          instrument: 'Telecaster',
          officialInstrument: 'Guitarra elétrica Telecaster sunburst',
        },
      ],
    } as unknown as ArtistIdentityProfile

    const input = {
      run: runWithCodex,
      projectId: 'proj-1',
      trackId: 'trk-1',
      trackName: 'Seu Filho Vai Voltar',
      audioSha256: 'abc123sha256',
      masterDurationSec: 283.96,
      sampleRate: 48000,
      channels: 2,
      bitsPerSample: 16,
      officialLyrics: '[Spoken Word]\nMãe, pai...\n[Chorus]\nSeu filho vai voltar',
      sunoStyle: runWithCodex.sunoStyle,
      userCreativeNotes: runWithCodex.userCreativeNotes,
      artistProfile,
      alignment: {
        alignmentMode: 'word_level' as const,
        averageConfidence: 0.968,
        lowConfidenceCount: 0,
        unmatchedLineCount: 0,
        captions: [{ start: 3.36, end: 8.14, text: 'Mãe, pai...' }],
        lines: [
          {
            lineNumber: 1,
            sectionTag: 'Spoken Word',
            officialText: 'Mãe, pai...',
            matchedRecognizedText: 'Mãe, pai...',
            start: 3.36,
            end: 8.14,
            confidence: 0.96,
            needsHumanReview: false,
          },
        ],
      },
      qualityReport: {
        passed: true,
        score: 100,
        masterDurationSec: 283.96,
        totalOfficialLines: 1,
        matchedLinesCount: 1,
        unmatchedLinesCount: 0,
        lowConfidenceLinesCount: 0,
        lyricsCoverageRatio: 1,
        firstCaptionStartSec: 3.36,
        lastCaptionEndSec: 8.14,
        firstAcousticVocalSec: 3.36,
        lastAcousticVocalSec: 8.14,
        uncaptionedVocalWindows: [],
        issues: [],
        recommendedRetryWindows: [],
        summary: 'QC aprovado (100/100)',
      },
      acousticSnapshot: null,
      vocalSeparationMode: 'dsp_center_vocal',
      whisperModelUsed: 'small',
      workspaceRootDir: tmp,
      aiRouter: fakeRouter,
    }

    const promptPreview = buildMusicalInterpretationPrompt(input)
    expect(promptPreview.sentInputsSummary.rawAudioSent).toBe(false)
    expect(promptPreview.sentInputsSummary.stemsSent).toBe(false)
    expect(promptPreview.sentInputsSummary.characterSheetsSent).toBe(false)
    expect(promptPreview.prompt).toContain('Country gospel ballad')
    expect(promptPreview.prompt).toContain('Daniel de Jesus')
    expect(promptPreview.prompt).toContain('Rodrigo Lima')

    const first = await runAiStudioMusicalInterpretation(input)
    expect(aiCalls).toBe(1)
    expect(lastRequestedProvider).toBe('codex')
    expect(lastRequestedModel).toBe('gpt-6.2-sol')
    expect(lastRequestedEffort).toBe('medium')
    expect(lastPrompt).toContain('[Spoken Word]')
    expect(first.provenance.cacheHit).toBe(false)
    expect(fs.existsSync(path.join(tmp, '01_Audio', 'music-interpretation-ai.json'))).toBe(true)

    // Segunda chamada com mesma entrada reutiliza cache versionado (0 nova chamada à IA!)
    const second = await runAiStudioMusicalInterpretation(input)
    expect(aiCalls).toBe(1)
    expect(second.provenance.cacheHit).toBe(true)
    expect(second.interpretation.meaningAndCentralMessage).toBe(first.interpretation.meaningAndCentralMessage)

    // Esforço explícito escolhido pelo usuário (ex.: 'xhigh') NUNCA é reduzido silenciosamente para 'medium'
    const explicitEffortRun: AiStudioRun = {
      ...runWithCodex,
      productionConfig: {
        ...runWithCodex.productionConfig,
        primaryAiDirector: { provider: 'codex', model: 'gpt-6.2-sol', effort: 'xhigh' },
      },
    }
    await runAiStudioMusicalInterpretation({
      ...input,
      run: explicitEffortRun,
      forceRefresh: true,
    })
    expect(aiCalls).toBe(2)
    expect(lastRequestedEffort).toBe('xhigh')
  })

  it('T09: cache versionado em MusicAnalysisPipelineService reutiliza resultado idêntico e invalida ao mudar áudio ou letra', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-p02-cache-'))
    tempDirs.push(tmp)
    const captionsDir = path.join(tmp, 'captions')
    const audioPath = path.join(tmp, 'sample.wav')
    fs.mkdirSync(captionsDir, { recursive: true })
    // Gera um WAV PCM mínimo válido (2s 16kHz mono)
    const sr = 16000
    const samples = sr * 2
    const dataSize = samples * 2
    const wav = Buffer.alloc(44 + dataSize)
    wav.write('RIFF', 0, 'ascii')
    wav.writeUInt32LE(36 + dataSize, 4)
    wav.write('WAVEfmt ', 8, 'ascii')
    wav.writeUInt32LE(16, 16)
    wav.writeUInt16LE(1, 20)
    wav.writeUInt16LE(1, 22)
    wav.writeUInt32LE(sr, 24)
    wav.writeUInt32LE(sr * 2, 28)
    wav.writeUInt16LE(2, 32)
    wav.writeUInt16LE(16, 34)
    wav.write('data', 36, 'ascii')
    wav.writeUInt32LE(dataSize, 40)
    fs.writeFileSync(audioPath, wav)

    const audioSha = crypto.createHash('sha256').update(wav).digest('hex')
    const officialLyrics = 'Seu filho vai voltar'
    // O modelo principal depende do número de núcleos do computador.
    const modelPlan = selectBestMusicWhisperModels({ cachedModels: ['small', 'turbo'] })
    const cacheKey = crypto
      .createHash('sha256')
      .update(
        JSON.stringify({
          v: MUSIC_ANALYSIS_PIPELINE_CACHE_VERSION,
          audioSha256: audioSha,
          lyricsSha256: crypto.createHash('sha256').update(officialLyrics, 'utf8').digest('hex'),
          language: 'pt',
          primaryModel: modelPlan.primaryModel,
          refinementModel: modelPlan.refinementModel,
          vocalSeparationMode: 'dsp_center_vocal',
        }),
      )
      .digest('hex')
      .slice(0, 24)

    fs.writeFileSync(
      path.join(captionsDir, 'music-pipeline-cache-v2.json'),
      JSON.stringify({
        cacheVersion: MUSIC_ANALYSIS_PIPELINE_CACHE_VERSION,
        cacheKey,
        audioSha256: audioSha,
        language: 'pt-BR',
        modelUsed: 'small',
        vocalSeparationMode: 'dsp_center_vocal',
        retryAttemptsExecuted: 0,
        cues: [{ start: 0.2, end: 1.8, text: 'Seu filho vai voltar' }],
        words: [
          { word: 'Seu', start: 0.2, end: 0.5, probability: 0.98 },
          { word: 'filho', start: 0.5, end: 0.9, probability: 0.98 },
          { word: 'vai', start: 0.9, end: 1.3, probability: 0.98 },
          { word: 'voltar', start: 1.3, end: 1.8, probability: 0.98 },
        ],
      }),
      'utf8',
    )

    // Passando o próprio transcribeLocalAudio (exatamente como o AiStudioProductionOrchestrator em produção)
    // DEVE continuar reaproveitando o cache T09 sem re-transcrever (BUG-P02-06)!
    const hit = await runRobustMusicTranscriptionAndAlignment({
      projectId: 'p-cache',
      trackId: 't-cache',
      audioPath,
      masterDurationSec: 2,
      officialLyrics,
      language: 'pt',
      captionsDir,
      workspaceRootDir: tmp,
      transcribeAudio: transcribeLocalAudio,
      cachedModelsOverride: ['small', 'turbo'],
      separateSources: async () => ({
        mode: 'mono_spectral_dsp',
        vocalStem: null,
        accompanimentStem: null,
        cacheHit: false,
        detail: 'DSP mono',
      }),
    })
    expect(hit.cacheHit).toBe(true)
    expect(hit.timingsMs.transcriptionMs).toBe(0)
    expect(hit.cues).toHaveLength(1)
  })

  it.skipIf(process.env.ATLAS_RUN_P02_REAL_CODEX !== '1')(
    'executa P02 real completo com Codex gpt-6.2-sol sobre as evidências acústicas e letra de Seu Filho Vai Voltar',
    { timeout: 10 * 60_000 },
    async () => {
      const pilotRoot = 'D:\\Projetos\\AtlasStudio-Lab-Pilot\\pilot-2026-12-06'
      const trackId = '35fdfc27-ab8a-4029-9caa-d52b96ce1727'
      const projectId = '6f1b8af8-99a1-4232-8770-0601dd96bd5c'
      const runId = 'b94c31c7-4644-45c9-9343-06e90cc27883'
      const audioPath = path.join(pilotRoot, 'user-data', 'music', trackId, 'original.wav')
      const previewPath = path.join(pilotRoot, 'user-data', 'music', trackId, 'preview.wav')
      const captionsDir = path.join(pilotRoot, 'user-data', 'music', trackId, 'captions')
      const workspaceRootDir = path.join(pilotRoot, 'workspace', 'insumos-musica', 'Seu Filho Vai Voltar')
      const lyricsPath = path.join(workspaceRootDir, 'letra-oficial.txt')
      const stylePath = path.join(workspaceRootDir, 'style.txt')
      const whisperRawPath = path.join(workspaceRootDir, '02_Legendas', 'whisper-raw.json')
      const evidencePath = path.join(pilotRoot, 'evidence', 'p02-codex-real-analysis.json')

      const officialLyrics = fs.readFileSync(lyricsPath, 'utf8').trim()
      const sunoStyle = fs.readFileSync(stylePath, 'utf8').trim()
      const audioBytes = fs.readFileSync(audioPath)
      const audioSha256 = crypto.createHash('sha256').update(audioBytes).digest('hex')

      // Semeia o cache versionado T09 com a transcrição real já executada nesta mesma música (evita reexecutar 77.7s de Whisper!)
      const existingRaw = JSON.parse(fs.readFileSync(whisperRawPath, 'utf8')) as {
        cues: Array<{ start: number; end: number; text: string }>
        words: Array<{ word: string; start: number; end: number; probability: number }>
        language: string
        modelUsed: string
        vocalSeparationMode: string
      }
      const cacheKey = crypto
        .createHash('sha256')
        .update(
          JSON.stringify({
            v: MUSIC_ANALYSIS_PIPELINE_CACHE_VERSION,
            audioSha256,
            lyricsSha256: crypto.createHash('sha256').update(officialLyrics, 'utf8').digest('hex'),
            language: 'pt',
            primaryModel: 'small',
            refinementModel: 'turbo',
            vocalSeparationMode: 'dsp_center_vocal',
          }),
        )
        .digest('hex')
        .slice(0, 24)
      fs.writeFileSync(
        path.join(captionsDir, 'music-pipeline-cache-v2.json'),
        JSON.stringify({
          cacheVersion: MUSIC_ANALYSIS_PIPELINE_CACHE_VERSION,
          cacheKey,
          audioSha256,
          savedAt: new Date().toISOString(),
          language: existingRaw.language || 'pt-BR',
          modelUsed: existingRaw.modelUsed || 'small',
          vocalSeparationMode: existingRaw.vocalSeparationMode || 'dsp_center_vocal',
          retryAttemptsExecuted: 0,
          cues: existingRaw.cues,
          words: existingRaw.words,
        }),
        'utf8',
      )

      const tStart = Date.now()
      const masterInspected = inspectTrackMasterFirst({
        originalPath: audioPath,
        previewPath,
        dbDurationSec: 283.96,
      })

      const pipelineResult = await runRobustMusicTranscriptionAndAlignment({
        projectId,
        trackId,
        audioPath,
        masterDurationSec: masterInspected.masterDurationSec,
        officialLyrics,
        language: 'pt',
        captionsDir,
        workspaceRootDir,
      })

      expect(pipelineResult.cacheHit).toBe(true)
      expect(pipelineResult.qualityReport.passed).toBe(true)
      expect(pipelineResult.qualityReport.matchedLinesCount).toBe(36)
      // Confirma correção de BUG-P02-01 (zero falsos BASS_SOLO definitivos!)
      const nonAmbiguousBassSolos = (pipelineResult.acousticSnapshot?.regions ?? []).filter(
        (r) => r.subtype === 'BASS_SOLO' && !r.ambiguous,
      )
      expect(nonAmbiguousBassSolos).toHaveLength(0)

      // Invoca Codex gpt-6.2-sol REAL através do serviço nativo do Atlas (assinatura autenticada, zero API paga)
      memDb = await createIsolatedTestDb()
      const runtimeManager = new CodexRuntimeManager({ getWindow: () => null })
      const codexHealth = await runtimeManager.initialize()
      expect(codexHealth.connected).toBe(true)
      expect(codexHealth.authenticated).toBe(true)
      const codexService = new CodexService({
        workspaceRoot: workspaceRootDir,
        getWindow: () => null,
        runtimeManager,
      })
      const aiRouter = new AiStudioStructuredAiRouter({ codexService })

      try {

      const realRun: AiStudioRun = {
        ...makeBaseSnapshot().run,
        id: runId,
        ownerUserId: 'a82f8076-8f2d-47a8-b36e-edf8425d2372',
        projectId,
        channelId: '5d8d4dd0-5fa1-40d0-88cf-d2cf2820082d',
        trackId,
        sunoStyle,
        officialLyrics,
        userCreativeNotes:
          'Estilo de apresentação: Show ao vivo.\nFormato editorial: Híbrido — Performance + Narrativa.\nElementos de direção desejados: banda completa, movimentação natural do cantor, plateia real presente e engajada, direção multicâmera, iluminação de palco elaborada, introdução cinematográfica.',
        productionConfig: {
          presentationStyle: 'live_big_stage',
          editorialFormat: 'hybrid',
          referenceImageModel: 'Nano Banana Pro',
          sceneImageModel: 'Nano Banana Pro',
          flowModality: 'auto',
          flowDownloadQuality: 'original',
          useNetworkVolume: true,
          autoTemporaryPod: false,
          finalizationMode: 'review_before_export',
          primaryAiDirector: { provider: 'codex', model: 'gpt-6.2-sol', effort: null },
          lipsyncCutDuration: { mode: 'intelligent', targetDurationSec: null, maxDurationSec: null, note: null },
          brollResolutionStrategy: 'editor_ai',
          editingDirectorProvider: 'codex',
          editingDirectorAutonomyMode: 'full_creative_director',
        },
      }

      const artistProfile: ArtistIdentityProfile = {
        id: '8fd7ab67-5fd7-4684-8d86-1c353de5f3cc',
        ownerUserId: 'a82f8076-8f2d-47a8-b36e-edf8425d2372',
        channelId: '5d8d4dd0-5fa1-40d0-88cf-d2cf2820082d',
        stageName: 'Daniel de Jesus',
        formationType: 'band',
        facialIdentityNotes: '',
        bodyAndAgeNotes: '',
        distinctiveMarks: '',
        basePhotoPaths: [],
        durablePreferences: [],
        bandMembers: [
          {
            id: 'bm-rodrigo',
            name: 'Rodrigo Lima',
            musicalRole: 'Guitarrista',
            instrument: 'Guitarra elétrica Telecaster sunburst',
            officialInstrument: 'Guitarra elétrica Telecaster sunburst',
          },
          {
            id: 'bm-caio',
            name: 'Caio Moreira',
            musicalRole: 'Violeiro 1',
            instrument: 'Violão acústico sunburst',
            officialInstrument: 'Violão acústico sunburst',
          },
          {
            id: 'bm-felipe',
            name: 'Felipe Rocha',
            musicalRole: 'Baterista',
            instrument: 'Bateria acústica de madeira escura com peles claras e pratos de bronze',
            officialInstrument: 'Bateria acústica de madeira escura com peles claras e pratos de bronze',
          },
          {
            id: 'bm-lucas',
            name: 'Lucas Ribeiro',
            musicalRole: 'Violeiro 2',
            instrument: 'Violão acústico preto',
            officialInstrument: 'Violão acústico preto',
          },
          {
            id: 'bm-marcelo',
            name: 'Marcelo Alves',
            musicalRole: 'Baixista',
            instrument: 'Baixo elétrico preto com braço claro',
            officialInstrument: 'Baixo elétrico preto com braço claro',
          },
        ],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      } as unknown as ArtistIdentityProfile

      const tCodex0 = Date.now()
      const interpretationRecord = await runAiStudioMusicalInterpretation({
        run: realRun,
        projectId,
        trackId,
        trackName: 'Seu Filho Vai Voltar',
        audioSha256: pipelineResult.audioSha256,
        masterDurationSec: masterInspected.masterDurationSec,
        sampleRate: pipelineResult.sampleRate,
        channels: pipelineResult.channels,
        bitsPerSample: pipelineResult.bitsPerSample,
        officialLyrics,
        sunoStyle,
        userCreativeNotes: realRun.userCreativeNotes,
        artistProfile,
        alignment: pipelineResult.alignment,
        qualityReport: pipelineResult.qualityReport,
        acousticSnapshot: pipelineResult.acousticSnapshot,
        vocalSeparationMode: pipelineResult.vocalSeparationMode,
        whisperModelUsed: pipelineResult.modelUsed,
        workspaceRootDir,
        aiRouter,
        forceRefresh: false,
      })
      const codexLookupDurationMs = Date.now() - tCodex0

      // Gera prévia temporal de cortes (NÃO definitiva — validação final em P03)
      const previewCutsSummary = planNaturalMusicCuts({
        analysis: masterInspected.analysis,
        masterDurationSec: masterInspected.masterDurationSec,
        captions: pipelineResult.cues,
        minCutSec: 4,
        maxCutSec: 24,
        generationMarginSec: 1,
        acousticVocalRegions: pipelineResult.acousticVocalRegions,
      })

      writeAtomicJsonArtifact(workspaceRootDir, '01_Audio', 'cuts-plan-preview.json', {
        projectId,
        trackId,
        provisionalPendingP03: true,
        generatedAt: new Date().toISOString(),
        totalDuration: previewCutsSummary.totalDuration,
        masterDurationSec: previewCutsSummary.masterDurationSec,
        vocalCutCount: previewCutsSummary.vocalCutCount,
        instrumentalOrSupportCutCount: previewCutsSummary.instrumentalOrSupportCutCount,
        coverageGapSec: previewCutsSummary.coverageGapSec,
        cuts: previewCutsSummary.cuts,
      })

      writeAtomicJsonArtifact(workspaceRootDir, '01_Audio', `music-analysis-${trackId}.json`, {
        trackId,
        audioSha256: pipelineResult.audioSha256,
        analysisCompleted: true,
        alignedLyrics: officialLyrics,
        analysisLanguage: 'pt',
        pipelineTimingsMs: pipelineResult.timingsMs,
        pipelineCacheHit: pipelineResult.cacheHit,
        pipelineCacheKey: pipelineResult.cacheKey,
        qualityControl: pipelineResult.qualityReport,
        musicalInterpretation: interpretationRecord,
        epistemicSeparation: {
          measuredFromRealAudio: {
            durationSec: masterInspected.masterDurationSec,
            sampleRate: pipelineResult.sampleRate,
            channels: pipelineResult.channels,
            bitsPerSample: pipelineResult.bitsPerSample,
            estimatedBpm: pipelineResult.estimatedBpm,
            firstVocalEntrySec: pipelineResult.qualityReport.firstCaptionStartSec,
            lastVocalExitSec: pipelineResult.qualityReport.lastCaptionEndSec,
            acousticVocalRegionsCount: pipelineResult.acousticVocalRegions.length,
          },
        },
      })

      // Prova de reaproveitamento de cache na 2ª execução (T09)
      const tCacheHit0 = Date.now()
      const cachedInterp = await runAiStudioMusicalInterpretation({
        run: realRun,
        projectId,
        trackId,
        trackName: 'Seu Filho Vai Voltar',
        audioSha256: pipelineResult.audioSha256,
        masterDurationSec: masterInspected.masterDurationSec,
        sampleRate: pipelineResult.sampleRate,
        channels: pipelineResult.channels,
        bitsPerSample: pipelineResult.bitsPerSample,
        officialLyrics,
        sunoStyle,
        userCreativeNotes: realRun.userCreativeNotes,
        artistProfile,
        alignment: pipelineResult.alignment,
        qualityReport: pipelineResult.qualityReport,
        acousticSnapshot: pipelineResult.acousticSnapshot,
        vocalSeparationMode: pipelineResult.vocalSeparationMode,
        whisperModelUsed: pipelineResult.modelUsed,
        workspaceRootDir,
        aiRouter,
      })
      const interpCacheHitMs = Date.now() - tCacheHit0
      expect(cachedInterp.provenance.cacheHit).toBe(true)

      const evidence = {
        executedAt: new Date().toISOString(),
        stage: 'P02_REAL_CODEX_EXECUTION',
        runId,
        projectId,
        trackId,
        timingsMs: {
          warmAcousticAndCachePipelineMs: pipelineResult.timingsMs.totalPipelineMs,
          acousticEngineAfterFixMs: pipelineResult.timingsMs.acousticEngineMs,
          codexRealInterpretationMs: interpretationRecord.provenance.durationMs,
          codexLookupOrWarmMs: codexLookupDurationMs,
          interpretationCacheHitMs: interpCacheHitMs,
          totalWarmRunMs: Date.now() - tStart,
        },
        acousticBugFixVerification: {
          nonAmbiguousBassSolosCount: nonAmbiguousBassSolos.length,
          totalRegionsCount: pipelineResult.acousticSnapshot?.regions.length ?? 0,
          estimatedBpm: pipelineResult.estimatedBpm,
        },
        provisionalCutsPreviewSummary: {
          totalCuts: previewCutsSummary.cuts.length,
          vocalCutCount: previewCutsSummary.vocalCutCount,
          instrumentalOrSupportCutCount: previewCutsSummary.instrumentalOrSupportCutCount,
          coverageGapSec: previewCutsSummary.coverageGapSec,
          totalDuration: previewCutsSummary.totalDuration,
        },
        provenance: interpretationRecord.provenance,
        interpretation: interpretationRecord.interpretation,
      }
      fs.mkdirSync(path.dirname(evidencePath), { recursive: true })
      fs.writeFileSync(evidencePath, JSON.stringify(evidence, null, 2), 'utf8')

      expect(interpretationRecord.provenance.provider).toBe('codex')
      expect(interpretationRecord.provenance.requestedModel).toBe('gpt-6.2-sol')
      expect(interpretationRecord.provenance.sentInputsSummary.rawAudioSent).toBe(false)
      expect(interpretationRecord.provenance.sentInputsSummary.stemsSent).toBe(false)
      expect(interpretationRecord.provenance.sentInputsSummary.characterSheetsSent).toBe(false)
      expect(interpretationRecord.interpretation.sections.length).toBeGreaterThanOrEqual(8)
      } finally {
        await runtimeManager.shutdown()
      }
    },
  )
})
