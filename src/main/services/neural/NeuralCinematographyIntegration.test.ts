import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppDatabase } from '../../db/database'

let activeDb: AppDatabase
vi.mock('../../db/database', () => ({
  getDb: () => activeDb,
  requestDatabasePersistSoon: () => true,
  flushDatabasePersist: () => undefined,
}))

import { createIsolatedTestDb } from '../aiStudio/aiStudioTestDb'
import { projectRepository } from '../../repositories/projectRepository'
import { channelRepository } from '../../repositories/channelRepository'
import { setNeuralEnabled } from './NeuralAccessPolicy'
import { readCinematographyMetricsSnapshot } from './NeuralCinematographyMetrics'
import { studyVisualReferencesIncremental } from './NeuralCinematographyStudyService'
import { createStructuredCinematographyMemory } from './NeuralMemoryLibrary'
import { exportNeuralMemoriesToObsidian, importNeuralMemoriesFromObsidian } from './NeuralMemoryTransferService'
import { recordCinematographyDecisionFeedback } from './NeuralFeedbackService'
import {
  generateLiveDirectorDirection,
  refineLiveDirectorScene,
  saveLiveDirectorPlan,
  getLiveDirectorWorkspace,
  type LiveDirectorRuntimeDeps,
} from '../liveDirector/LiveDirectorService'
import type { FlowMusicPlan } from '../../../shared/flowMusic'

describe('Atlas Neural — Diretor Cinematográfico (integração ponta a ponta)', () => {
  let tmpDir: string

  beforeEach(async () => {
    activeDb = await createIsolatedTestDb()
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-neural-e2e-'))
  })

  afterEach(() => {
    if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  it('integra estudo visual incremental -> biblioteca canônica -> Obsidian -> Live Director (Camada A + B) -> feedback -> métricas reais, respeitando opt-in OFF/ON', async () => {
    const channel = channelRepository.create({ name: 'Artur Live', description: 'Show ao vivo', color: '#d95a38' })
    const project = projectRepository.create({
      name: 'Noite de Estreia',
      projectType: 'music',
      channelId: channel.id,
      projectFolderPath: tmpDir,
    })

    // 1. Com Neural DESLIGADO (opt-in OFF por padrão), Live Director gera normalmente sem tocar memórias nem gravar métricas
    const musicPlan: FlowMusicPlan = {
      id: 'plan-e2e-1',
      projectId: project.id,
      trackId: 'track-e2e-1',
      trackName: 'Noite de Estreia.wav',
      durationSec: 42,
      bpm: 118,
      language: 'pt',
      maxCutSec: 20,
      sourceFingerprint: 'fp-e2e-1',
      createdAt: '2026-12-21T10:00:00.000Z',
      modelUsed: 'test',
      detail: 'test',
      cuts: [
        {
          sceneNumber: 1, label: 'Corte 1', section: 'Verso 1', intervalClass: 'lead_vocal', requiresLipSync: true,
          editStart: 0, editEnd: 12, editDuration: 12, editStartSec: 0, editEndSec: 12, editDurationSec: 12,
          genStart: 0, genEnd: 12, genDuration: 12, genStartSec: 0, genEndSec: 12, genDurationSec: 12,
          availablePreMarginSec: 0, availablePostMarginSec: 0, appliedPreMarginSec: 0, appliedPostMarginSec: 0, syncOffsetSec: 0,
          editorialLyricExcerpt: 'Abertura cantada no palco iluminado', lyricExcerpt: 'Abertura cantada no palco iluminado',
          generationMarginLyrics: { preMarginWindowSec: [0, 0], preMarginLyricBleed: '', postMarginWindowSec: [12, 12], postMarginLyricBleed: '' },
          confidence: 0.95, reason: 'verso',
        },
        {
          sceneNumber: 2, label: 'Corte 2', section: 'Virada de bateria', intervalClass: 'instrumental', requiresLipSync: false,
          editStart: 12, editEnd: 15.5, editDuration: 3.5, editStartSec: 12, editEndSec: 15.5, editDurationSec: 3.5,
          genStart: 12, genEnd: 15.5, genDuration: 3.5, genStartSec: 12, genEndSec: 15.5, genDurationSec: 3.5,
          availablePreMarginSec: 0, availablePostMarginSec: 0, appliedPreMarginSec: 0, appliedPostMarginSec: 0, syncOffsetSec: 0,
          editorialLyricExcerpt: '', lyricExcerpt: '',
          generationMarginLyrics: { preMarginWindowSec: [12, 12], preMarginLyricBleed: '', postMarginWindowSec: [15.5, 15.5], postMarginLyricBleed: '' },
          confidence: 0.95, reason: 'virada',
        },
        {
          sceneNumber: 3, label: 'Corte 3', section: 'Refrão', intervalClass: 'lead_vocal', requiresLipSync: true,
          editStart: 15.5, editEnd: 36, editDuration: 20.5, editStartSec: 15.5, editEndSec: 36, editDurationSec: 20.5,
          genStart: 15.5, genEnd: 36, genDuration: 20.5, genStartSec: 15.5, genEndSec: 36, genDurationSec: 20.5,
          availablePreMarginSec: 0, availablePostMarginSec: 0, appliedPreMarginSec: 0, appliedPostMarginSec: 0, syncOffsetSec: 0,
          editorialLyricExcerpt: 'Refrão poderoso com a plateia inteira', lyricExcerpt: 'Refrão poderoso com a plateia inteira',
          generationMarginLyrics: { preMarginWindowSec: [15.5, 15.5], preMarginLyricBleed: '', postMarginWindowSec: [36, 36], postMarginLyricBleed: '' },
          confidence: 0.95, reason: 'refrao',
        },
        {
          sceneNumber: 4, label: 'Corte 4', section: 'Encerramento', intervalClass: 'instrumental', requiresLipSync: false,
          editStart: 36, editEnd: 42, editDuration: 6, editStartSec: 36, editEndSec: 42, editDurationSec: 6,
          genStart: 36, genEnd: 42, genDuration: 6, genStartSec: 36, genEndSec: 42, genDurationSec: 6,
          availablePreMarginSec: 0, availablePostMarginSec: 0, appliedPreMarginSec: 0, appliedPostMarginSec: 0, syncOffsetSec: 0,
          editorialLyricExcerpt: '', lyricExcerpt: '',
          generationMarginLyrics: { preMarginWindowSec: [36, 36], preMarginLyricBleed: '', postMarginWindowSec: [42, 42], postMarginLyricBleed: '' },
          confidence: 0.95, reason: 'outro',
        },
      ],
    }

    const ws0 = await getLiveDirectorWorkspace(project.id, { getUserDataDir: () => tmpDir, resolveOwner: async () => 'owner-e2e' })
    saveLiveDirectorPlan(
      project.id,
      {
        ...ws0.plan,
        channelId: channel.id,
        trackId: 'track-e2e-1',
        durationSec: 42,
        bpm: 118,
        instrumentalAudio: { status: 'ready', path: path.join(tmpDir, 'no_vocals.wav') },
        concept: {
          title: 'Show no Teatro de Madeira',
          venue: 'Teatro acústico de madeira com treliças quentes',
          atmosphere: 'Intimista e crescente',
          wardrobeSummary: 'Jaqueta preta, microfone prateado em pedestal fixo',
          bandLineup: 'Bateria ao fundo, guitarra esquerda, baixo direita',
          lightingPalette: 'Âmbar quente com contraluces azul-petróleo',
          hasBand: true,
          micRig: 'stand_fixed',
          singerInstrument: 'none',
          userBrief: 'Show orgânico real',
        },
      },
      { getUserDataDir: () => tmpDir },
    )

    const aiPromptsSeen: string[] = []
    const codexDirectionMock = vi.fn().mockImplementation(async (prompt: string) => {
      aiPromptsSeen.push(prompt)
      return JSON.stringify({
        showArcSummary: 'Arco crescente do teatro.',
        stageBlockingSummary: 'Cantor centro, bateria fundo, guitarra esquerda, baixo direita.',
        ltxReferenceSheet: {
          leftSinger: 'Lead singer in black jacket behind fixed silver microphone',
          topRightBand: 'Live drummer, guitarist, bassist actively playing',
          bottomRightStage: 'Warm wooden acoustic theater stage',
          audioLine: 'Acoustic rock ballad around 118 BPM',
        },
        cameraRig: [
          { id: 'CAM 1', name: 'Frontal Média', lensAndFraming: '50mm medium shot', angleAndBackground: 'Front stage view' },
          { id: 'CAM 2', name: 'Close 3/4 Esquerda', lensAndFraming: '85mm 3/4 left', angleAndBackground: 'Left 3/4 angle' },
          { id: 'CAM 5', name: 'Plano Geral', lensAndFraming: '28mm wide', angleAndBackground: 'Wide theater stage' },
        ],
        layerA: musicPlan.cuts.map((c) => ({
          cutNumber: c.sceneNumber,
          cameraId: c.requiresLipSync ? 'CAM 1' : 'CAM 5',
          framing: c.requiresLipSync ? 'Medium close-up' : 'Wide stage',
          cameraAngle: 'Eye-level',
          cameraMotion: 'Smooth push-in',
          performerAction: 'Cantor performa no centro com banda ativa',
          stageState: 'Centro do palco no pedestal fixo',
          lightingCue: 'Âmbar quente',
          referenceIds: [],
          imagePrompt: 'Photorealistic medium shot of the lead singer performing center stage with the band behind.',
          videoPrompt: 'Single continuous live concert shot of the lead singer singing with natural jaw and lip movement while the band plays.',
        })),
        layerB: [
          {
            startSec: 12,
            endSec: 15.5,
            kind: 'instrument_close',
            title: 'Virada do baterista',
            actionDescription: 'Baterista cravando pratos em diagonal traseira',
            cameraMotion: 'Aproximação suave',
            stageStateSync: 'Bateria ao fundo iluminada em contraluz',
            lightingCueSync: 'Contraluz âmbar',
            engine: 'comfy_music_broll',
            referenceIds: [],
            imagePrompt: 'Rear diagonal medium shot behind the official drummer hitting cymbals and snare on the wooden stage.',
            videoPrompt: 'Single continuous live concert shot from behind the drummer playing drums on beat with closed silent lips.',
          },
        ],
      })
    })

    const deps: LiveDirectorRuntimeDeps = {
      getUserDataDir: () => tmpDir,
      readMusicPlan: () => musicPlan,
      resolveOwner: async () => 'owner-e2e',
      codexService: { runChatPrompt: codexDirectionMock },
      runtimeManager: { getStatus: () => ({ connected: true, authenticated: true, message: 'Conectado' } as never) },
    }

    // Execução com Neural OFF -> prompt NÃO inclui bloco DIREÇÃO CINEMATOGRÁFICA LOCAL
    await generateLiveDirectorDirection({ projectId: project.id, trackId: 'track-e2e-1', provider: 'codex' }, deps)
    expect(aiPromptsSeen[0]).not.toContain('DIREÇÃO CINEMATOGRÁFICA LOCAL')
    expect(readCinematographyMetricsSnapshot('owner-e2e', 'owner-e2e').enabled).toBe(false)

    // 2. Ativa Neural para esta conta + estuda 1 imagem real (e reenvia duplicata -> 0 tokens!)
    setNeuralEnabled('owner-e2e', { expectedAccountId: 'owner-e2e', enabled: true })
    const refPhoto = path.join(tmpDir, 'drummer-live.jpg')
    const refPhotoCopy = path.join(tmpDir, 'drummer-live-copy.jpg')
    const buf = Buffer.alloc(720)
    for (let i = 0; i < buf.length; i += 1) buf[i] = Math.floor((i % 72) * 3.1)
    fs.writeFileSync(refPhoto, buf)
    fs.writeFileSync(refPhotoCopy, buf)

    const visionStudyMock = vi.fn().mockImplementation(async (_p, _cwd, _dirs, opts) => {
      opts?.onTokenUsage?.({ totalTokens: 650, inputTokens: 500, cachedInputTokens: 50 })
      return JSON.stringify({
        summary: 'Técnica traseira em diagonal do baterista extraída.',
        analyses: [
          {
            imageIndex: 1,
            title: 'Baterista diagonal traseira · ComfyUI',
            category: 'Banda',
            techniqueSummary: 'Plano médio traseiro em diagonal atrás do baterista nas viradas de bateria.',
            observed: {
              framing: 'rear_diagonal',
              framingLabel: 'Plano médio traseiro em diagonal',
              cameraPosition: 'Atrás do baterista em diagonal',
              cameraHeight: 'high',
              cameraAngle: 'rear_three_quarter',
              composition: 'Pratos em primeiro plano, palco iluminado à frente',
              depthOfField: 'medium',
              subjectsAndActions: 'Baterista atacando pratos e caixa',
              artistAudienceInteraction: 'Palco aberto à frente',
              lightingAndAtmosphere: 'Contraluz recortando pratos',
              observedEnergy: 'high',
              emotionalTone: ['energetic'],
              instrumentsVisible: ['drums'],
            },
            inferred: {
              musicalTriggers: ['drum_fill', 'instrumental'],
              energyRange: ['medium', 'high'],
              suggestedCameraMotion: 'Aproximação suave',
              suggestedDurationMinSec: 2,
              suggestedDurationMaxSec: 4,
              applicationLayer: 'layerB_comfy_instrumental',
              recommendedEngine: 'comfy_audio2',
              musicalGenres: ['all'],
              continuityConstraints: ['Manter baterista, kit, cenário e iluminação oficiais do projeto.'],
            },
          },
        ],
      })
    })

    const study1 = await studyVisualReferencesIncremental(
      'owner-e2e',
      { expectedAccountId: 'owner-e2e', scope: 'user', targetId: null, provider: 'codex', imagePaths: [refPhoto] },
      {
        codexService: { runChatPrompt: visionStudyMock },
        runtimeManager: { getStatus: () => ({ connected: true, authenticated: true, message: 'Conectado' } as never) },
        resolveOwner: async () => 'owner-e2e',
      },
    )
    const study2 = await studyVisualReferencesIncremental(
      'owner-e2e',
      { expectedAccountId: 'owner-e2e', scope: 'user', targetId: null, provider: 'codex', imagePaths: [refPhotoCopy] },
      {
        codexService: { runChatPrompt: visionStudyMock },
        runtimeManager: { getStatus: () => ({ connected: true, authenticated: true, message: 'Conectado' } as never) },
        resolveOwner: async () => 'owner-e2e',
      },
    )
    expect(visionStudyMock).toHaveBeenCalledTimes(1)
    expect(study2.stats.exactCacheHits).toBe(1)

    // 3. Salva e confirma na biblioteca canônica + exporta para Vault Obsidian
    createStructuredCinematographyMemory('owner-e2e', {
      expectedAccountId: 'owner-e2e',
      scope: 'user',
      targetId: null,
      title: study1.proposals[0]!.title,
      category: study1.proposals[0]!.category,
      knowledge: study1.proposals[0]!.knowledge,
      confirmImmediately: true,
    })

    const obsidianDir = path.join(tmpDir, 'vault')
    const obsidianOut = exportNeuralMemoriesToObsidian('owner-e2e', {
      expectedAccountId: 'owner-e2e',
      scope: 'user',
      targetId: null,
      vaultFolderPath: obsidianDir,
    })
    expect(obsidianOut.exportedCount).toBe(1)
    expect(fs.existsSync(obsidianOut.writtenFiles[0]!)).toBe(true)
    const reimport = importNeuralMemoriesFromObsidian('owner-e2e', {
      expectedAccountId: 'owner-e2e',
      scope: 'user',
      targetId: null,
      markdownNotes: obsidianOut.notes,
    })
    expect(reimport.duplicates + reimport.conflicts).toBe(1)

    // 4. Agora gera direção no Live Director com Neural ATIVO -> injeta resumo compacto local + reutiliza memória do baterista!
    const directed = await generateLiveDirectorDirection({ projectId: project.id, trackId: 'track-e2e-1', provider: 'codex' }, deps)
    expect(aiPromptsSeen[1]).toContain('DIREÇÃO CINEMATOGRÁFICA LOCAL')
    expect(aiPromptsSeen[1]).toContain('Baterista diagonal traseira · ComfyUI')

    // 5. Ajuste cirúrgico em cena da Camada B registra correção pontual (sem poluir globalmente) + aprovação explícita
    const sceneBId = directed.plan.direction!.layerB[0]!.id
    const refineMock = vi.fn().mockResolvedValue(
      JSON.stringify({
        title: 'Virada do baterista ajustada',
        actionDescription: 'Baterista cravando prato com luz lateral',
        cameraMotion: 'Aproximação leve',
        stageStateSync: 'Bateria no fundo',
        lightingCueSync: 'Âmbar lateral',
        engine: 'comfy_music_broll',
        referenceIds: [],
        imagePrompt: 'Rear diagonal shot behind drummer hitting cymbals on stage.',
        videoPrompt: 'Single continuous shot behind drummer hitting cymbals on beat with closed silent lips.',
      }),
    )
    await refineLiveDirectorScene(
      { projectId: project.id, layer: 'B', sceneId: sceneBId, instruction: 'Deixar a aproximação um pouco mais lenta neste trecho específico.', provider: 'codex' },
      { ...deps, codexService: { runChatPrompt: refineMock } },
    )
    recordCinematographyDecisionFeedback('owner-e2e', {
      expectedAccountId: 'owner-e2e',
      projectId: project.id,
      channelId: channel.id,
      decision: 'approved',
      tier: 'artist_identity',
      framing: 'rear_diagonal',
      trigger: 'drum_fill',
    })

    // 6. Verifica telemetria real consolidada (sem números inventados)
    const metrics = readCinematographyMetricsSnapshot('owner-e2e', 'owner-e2e')
    expect(metrics.enabled).toBe(true)
    expect(metrics.imagesAnalyzedCount).toBe(1)
    expect(metrics.memoriesCreatedCount).toBe(1)
    expect(metrics.memoriesReusedCount).toBeGreaterThanOrEqual(1)
    expect(metrics.duplicateAnalysesAvoidedCount).toBe(1)
    expect(metrics.externalAiRequestsCount).toBe(2) // 1 estudo visual + 1 direção Live Director
    expect(metrics.reportedExternalTokens.totalTokens).toBe(650)
    expect(metrics.decisionFeedback.approved).toBe(1)
    expect(metrics.decisionFeedback.replaced).toBe(1)
    expect(metrics.decisionFeedback.oneOffCorrections).toBe(1)
  })
})
