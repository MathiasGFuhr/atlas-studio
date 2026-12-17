import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppDatabase } from '../../db/database'
import { createIsolatedTestDb } from './aiStudioTestDb'

let activeDb: AppDatabase | null = null
let tempRoot = ''

vi.mock('../../db/database', () => ({
  getDb: () => {
    if (!activeDb) throw new Error('Test DB not initialized')
    return activeDb
  },
  flushDatabasePersist: () => undefined,
}))

vi.mock('../../paths', () => ({
  getUserDataPath: () => tempRoot || os.tmpdir(),
  getDatabasePath: () => path.join(tempRoot || os.tmpdir(), 'atlas-test.db'),
}))

vi.mock('../../repositories/settingsRepository', () => ({
  settingsRepository: {
    get: () => ({
      antigravityBinaryPath: path.join(tempRoot || os.tmpdir(), 'agy.exe'),
      defaultAntigravityModel: 'gemini-4-hydrogen-high',
      defaultAntigravityEffort: 'medium',
    }),
    update: vi.fn(),
  },
}))

import { AtlasToolsExecutor } from './AtlasToolsExecutor'
import {
  AiStudioProductionOrchestrator,
  type LocalAudioTranscriberFn,
} from './AiStudioProductionOrchestrator'
import {
  AiStudioCreativeConceptService,
  type CreativeConceptGenerator,
} from './AiStudioCreativeConceptService'
import { AntigravityService } from '../antigravity/AntigravityService'
import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { channelRepository } from '../../repositories/channelRepository'

function writeValidWav(filePath: string, durationSec: number, sampleRate = 8000): void {
  const numSamples = Math.round(sampleRate * durationSec)
  const dataSize = numSamples * 2
  const header = Buffer.alloc(44)
  header.write('RIFF', 0)
  header.writeUInt32LE(36 + dataSize, 4)
  header.write('WAVE', 8)
  header.write('fmt ', 12)
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20)
  header.writeUInt16LE(1, 22)
  header.writeUInt32LE(sampleRate, 24)
  header.writeUInt32LE(sampleRate * 2, 28)
  header.writeUInt16LE(2, 32)
  header.writeUInt16LE(16, 34)
  header.write('data', 36)
  header.writeUInt32LE(dataSize, 40)
  const pcm = Buffer.alloc(dataSize)
  for (let i = 0; i < numSamples; i += 1) {
    const amp = Math.round(Math.sin((2 * Math.PI * 220 * i) / sampleRate) * 6000)
    pcm.writeInt16LE(amp, i * 2)
  }
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  fs.writeFileSync(filePath, Buffer.concat([header, pcm]))
}

function makeThreeValidConceptsPayload() {
  return {
    concepts: [
      {
        slotIndex: 1,
        title: 'Horizonte de Brasa e Corda',
        artisticConcept: 'Performance intimista em galpão de madeira rústica ao amanhecer com luz natural filtrada.',
        format: 'hybrid',
        musicalJustification: 'Acompanha a respiração do violão nylon no início e cresce junto com o refrão.',
        summaryScript: 'O cantor inicia sentado perto da janela de madeira, caminha até o centro iluminado e encontra a banda.',
        locations: ['Galpão de madeira clara ao amanhecer'],
        wardrobeLooks: ['Jaqueta leve de linho areia sobre camiseta off-white'],
        bandParticipation: 'Violão nylon, piano vertical e violoncelo acompanhando o arranjo real.',
        microphoneRequirement: 'Microfone condensador discreto posicionado abaixo da linha da boca.',
        cinematographyLanguage: 'Lentes 35mm e 50mm com luz lateral motivada e dolly suave.',
        artistMovementDirection: 'Cantor se ergue gradualmente e percorre o eixo central interagindo com a luz.',
        lipsyncStrategy: 'Medium Close-Up e Medium Shot preservando leitura labial limpa.',
        brollStrategy: 'Cenas de acolhimento familiar em pátio ensolarado nos respiros instrumentais.',
        editingStrategy: 'Cortes respirando no fim de cada verso e crescendo no refrão.',
        technicalComplexity: 'Média',
        estimatedVocalScenes: 8,
        estimatedBrollScenes: 6,
      },
      {
        slotIndex: 2,
        title: 'Mesa de Barro e Manhã',
        artisticConcept: 'Narrativa cotidiana em casa de pedra clara com performance acústica na varanda aberta.',
        format: 'narrative',
        musicalJustification: 'Conecta a letra sobre acolhimento com gestos humanos concretos sem melodrama.',
        summaryScript: 'Uma família prepara o café da manhã enquanto o cantor interpreta a canção na varanda ensolarada.',
        locations: ['Varanda térrea de pedra clara com quintal aberto'],
        wardrobeLooks: ['Camisa de algodão texturizado terracota clara'],
        bandParticipation: 'Formação acústica intimista coerente com o arranjo original.',
        microphoneRequirement: 'Microfone vintage discreto abaixo do queixo.',
        cinematographyLanguage: 'Luz matinal natural com movimento fluido em gimbal.',
        artistMovementDirection: 'Cantor caminha pela varanda apoiando-se na mureta durante o refrão.',
        lipsyncStrategy: 'Close-Up e Medium Close-Up frontais com boca totalmente desobstruída.',
        brollStrategy: 'Detalhes táteis de mãos, café recém-passado e reencontro na entrada.',
        editingStrategy: 'Ritmo contemplativo nos versos e montagem paralela no clímax.',
        technicalComplexity: 'Média',
        estimatedVocalScenes: 7,
        estimatedBrollScenes: 7,
      },
      {
        slotIndex: 3,
        title: 'Estúdio de Luz Âmbar',
        artisticConcept: 'Sessão ao vivo em estúdio contemporâneo de concreto quente com iluminação âmbar direcional.',
        format: 'studio',
        musicalJustification: 'Valoriza a clareza vocal e o diálogo dinâmico entre piano, cordas e voz.',
        summaryScript: 'A câmera gira lentamente em torno da sala de gravação revelando cada instrumento conforme entra.',
        locations: ['Sala principal de estúdio contemporâneo com painéis de cedro'],
        wardrobeLooks: ['Sobretudo leve oliva sobre malha creme'],
        bandParticipation: 'Banda completa distribuída em semicírculo orgânico.',
        microphoneRequirement: 'Microfone suspenso ajustado abaixo dos lábios.',
        cinematographyLanguage: 'Ótica anamórfica suave com contraluz âmbar contínuo.',
        artistMovementDirection: 'Cantor avança do microfone de pedestal para próximo do pianista na ponte.',
        lipsyncStrategy: 'Medium Shot e Medium Close-Up com ângulos 3/4 controlados.',
        brollStrategy: 'Planos fechados de arcos de violoncelo e mãos no teclado nos intervalos.',
        editingStrategy: 'Cortes precisos nas entradas rítmicas e respirações vocais.',
        technicalComplexity: 'Baixa',
        estimatedVocalScenes: 9,
        estimatedBrollScenes: 5,
      },
    ],
  }
}

function makeValidResearchPayload() {
  return {
    sources: [
      {
        title: 'StudioBinder — Motivated Lighting Techniques in Music Videos',
        url: 'https://www.studiobinder.com/blog/motivated-lighting-definition-examples/',
        observation: 'Uso de fontes práticas quentes com recorte suave em contraluz para retratos vocais.',
        originalAdaptation: 'Aplicar janelas laterais reais guiando a progressão emocional do cantor.',
      },
      {
        title: 'No Film School — Blocking Performers for Emotional Intimacy',
        url: 'https://nofilmschool.com/blocking-actors-camera-movement',
        observation: 'Bloqueio espacial progressivo que evita performance estática em planos médios.',
        originalAdaptation: 'Deslocar o cantor por três zonas de luz ao longo dos atos da música.',
      },
      {
        title: 'American Cinematographer — Warm Naturalistic Palettes',
        url: 'https://theasc.com/articles/naturalistic-lighting-music-film',
        observation: 'Paletas orgânicas quentes preservam textura de pele e profundidade em lentes 35mm.',
        originalAdaptation: 'Combinar madeira clara, linho e contraluz matinal coerentes com o timbre acústico.',
      },
    ],
  }
}

function makeReadyAntigravity(): AntigravityService {
  const agy = new AntigravityService()
  vi.spyOn(agy, 'initialize').mockResolvedValue({
    connected: true,
    authenticated: true,
    authState: 'connected',
    version: '1.5.22',
    runtimePath: path.join(tempRoot, 'agy.exe'),
    message: 'Conectado',
    lastCheckedAt: new Date().toISOString(),
  })
  return agy
}

function makeStubTranscriber() {
  return vi.fn<LocalAudioTranscriberFn>(async () => ({
    source: 'whisper',
    language: 'pt',
    detail: null,
    cues: [
      { start: 1.5, end: 5.5, text: 'Se me faltou um abraço o Teu foi maior' },
      { start: 6.0, end: 10.5, text: 'Abba Pai eu descanso em Teu amor' },
    ],
  }))
}

describe('Atlas Studio — Acompanhamento e Recuperação de Timeout na Direção Criativa', () => {
  let tmpDir: string
  let executor: AtlasToolsExecutor
  const owner = 'user_mathias_recovery_test'

  async function confirmStructure(orchestrator: AiStudioProductionOrchestrator, runId: string) {
    const snapshot = orchestrator.getWorkspaceSnapshot(runId, owner)
    await orchestrator.confirmMusicStructure({
      runId,
      expectedRevision: snapshot.musicStructureReview!.revision,
      edits: [],
    }, owner)
  }

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-concepts-recovery-'))
    tempRoot = tmpDir
    fs.writeFileSync(path.join(tmpDir, 'agy.exe'), 'fake-agy', 'utf8')
    activeDb = await createIsolatedTestDb()
    executor = new AtlasToolsExecutor()
  })

  afterEach(() => {
    activeDb = null
    tempRoot = ''
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  it('resposta demorada confirma estado ativo (ai_still_processing) na interface sem erro prematuro e conclui normalmente', async () => {
    const channel = channelRepository.create({
      name: 'Daniel de Jesus',
      description: 'Artista principal',
      channelType: 'music',
    })
    const wavPath = path.join(tmpDir, 'slow_song.wav')
    writeValidWav(wavPath, 16.0)
    const transcribe = makeStubTranscriber()

    const observedSnapshots: Array<{
      stage: string | null
      stageLabel: string | null
      productionState: string
      errorMessage: string | null
    }> = []

    let releaseSlowConcepts!: () => void
    const slowBarrier = new Promise<void>((resolve) => {
      releaseSlowConcepts = resolve
    })

    const slowService: CreativeConceptGenerator = {
      async generateResearchAndThreeConcepts(ctx, exec) {
        ctx.onProgress?.('generating_concepts', {
          phase: 'still_processing',
          stageLabel: 'A IA continua processando os conceitos criativos — aguardando resposta completa...',
          conversationId: 'conv-live-slow',
          confirmedStillProcessing: true,
        })
        await slowBarrier
        const auth = { authenticatedUserId: ctx.ownerUserId, authVerified: true }
        const concepts = makeThreeValidConceptsPayload().concepts
        for (const c of concepts) {
          await exec.execute(
            'save_creative_concept',
            {
              projectId: ctx.projectId,
              runId: ctx.run.id,
              ownerUserId: ctx.ownerUserId,
              requestId: `slow-${ctx.run.id}-${c.slotIndex}`,
              ...c,
              bandAndMicSetup: `${c.bandParticipation} | ${c.microphoneRequirement}`,
              researchReferences: [],
              estimatedResources: {
                vocalScenes: c.estimatedVocalScenes,
                brollScenes: c.estimatedBrollScenes,
                estimatedFlowCredits: null,
                estimatedGpuMinutes: null,
              },
            },
            auth,
          )
        }
        return {
          researchSources: [],
          concepts: aiStudioRepository.listConcepts(ctx.run.id),
          originalityReports: [],
        }
      },
    }

    const orchestrator = new AiStudioProductionOrchestrator({
      executor,
      transcribeAudio: transcribe,
      creativeConceptService: slowService,
      callbacks: {
        onRunUpdated: ({ runId }) => {
          const snap = orchestrator.getWorkspaceSnapshot(runId, owner)
          const op = snap.activeOperations.find((o) => o.kind === 'creative_concepts')
          if (op) {
            observedSnapshots.push({
              stage: op.stage,
              stageLabel: op.stageLabel,
              productionState: snap.run.productionState,
              errorMessage: snap.run.errorMessage,
            })
          }
        },
      },
    })

    const created = await orchestrator.createProductionRun({
      ownerUserId: owner,
      projectName: 'Canção Demorada',
      channelId: channel.id,
      audioFilePath: wavPath,
      officialLyrics: 'Se me faltou um abraço, o Teu foi maior\nAbba, Pai, eu descanso em Teu amor',
      language: 'pt-BR',
    })

    await orchestrator.runMusicAnalysis(created.run.id, owner)
    await confirmStructure(orchestrator, created.run.id)
    const conceptsPromise = orchestrator.generateCreativeConcepts(created.run.id, owner)
    await vi.waitFor(
      () => {
        expect(observedSnapshots.some((s) => s.stage === 'ai_still_processing')).toBe(true)
      },
      { timeout: 10_000 },
    )

    // Enquanto a IA ainda está trabalhando: operação ativa confirmada, ZERO erro prematuro
    const duringSnap = orchestrator.getWorkspaceSnapshot(created.run.id, owner)
    const activeOp = duringSnap.activeOperations.find((o) => o.kind === 'creative_concepts')
    expect(activeOp?.stage).toBe('ai_still_processing')
    expect(activeOp?.stageLabel).toMatch(/IA continua processando/i)
    expect(duringSnap.run.productionState).toBe('analyzing')
    expect(duringSnap.run.errorMessage).toBeNull()
    expect(duringSnap.run.agentConversationId).toBe('conv-live-slow')

    releaseSlowConcepts()
    const done = await conceptsPromise
    expect(done.run.productionState).toBe('concept_review')
    expect(done.run.errorMessage).toBeNull()
    expect(done.concepts).toHaveLength(3)
    expect(transcribe).toHaveBeenCalledTimes(1)
  })

  it('recupera automaticamente de print timeout (resposta parcial) via --resume preservando a análise musical e avançando o pipeline', async () => {
    const channel = channelRepository.create({
      name: 'Daniel de Jesus',
      description: 'Artista principal',
      channelType: 'music',
    })
    const wavPath = path.join(tmpDir, 'partial_recover.wav')
    writeValidWav(wavPath, 18.0)
    const transcribe = makeStubTranscriber()
    const notifications: Array<{ kind: string; title: string }> = []

    const agy = makeReadyAntigravity()
    const agyCalls: Array<{ args: string[]; cwd?: string }> = []
    let activeCalls = 0
    let maxConcurrent = 0

    vi.spyOn(agy as unknown as { runAgy: (...a: unknown[]) => unknown }, 'runAgy').mockImplementation(
      async (_binary: unknown, args: unknown, _timeoutMs: unknown, cwd: unknown) => {
        activeCalls += 1
        maxConcurrent = Math.max(maxConcurrent, activeCalls)
        const argList = args as string[]
        agyCalls.push({ args: argList, cwd: cwd as string | undefined })
        const joined = argList.join(' ')
        try {
          // Estágio 1 (Pesquisa): 1ª chamada sofre print timeout de 3m0s com resposta parcial -> 2ª recupera via --resume
          if (joined.includes('research-sources-schema')) {
            if (!argList.includes('--resume')) {
              return {
                code: 3,
                stdout: JSON.stringify({
                  conversation_id: 'conv-research-1',
                  status: 'ERROR',
                  finished_reason: 'print_timeout',
                  error: 'print timeout after 3m0s with the turn still in progress; the response is partial.',
                  structured_output: { sources: [{ title: 'Parcial' }] },
                }),
                stderr: '[agy] print timeout after 3m0s with the turn still in progress; the response is partial.',
              }
            }
            return {
              code: 0,
              stdout: JSON.stringify({
                type: 'result',
                conversation_id: 'conv-research-1',
                status: 'SUCCESS',
                structured_output: makeValidResearchPayload(),
              }),
              stderr: '',
            }
          }

          // Estágio 2 (3 Conceitos): 1ª chamada devolve resposta parcial com apenas 2 conceitos -> 2ª recupera via --resume com 3 completos
          if (!argList.includes('--resume')) {
            return {
              code: 0,
              stdout: JSON.stringify({
                type: 'result',
                conversation_id: 'conv-concepts-1',
                status: 'SUCCESS',
                structured_output: {
                  concepts: makeThreeValidConceptsPayload().concepts.slice(0, 2),
                },
              }),
              stderr: '',
            }
          }
          return {
            code: 0,
            stdout: JSON.stringify({
              type: 'result',
              conversation_id: 'conv-concepts-1',
              status: 'SUCCESS',
              structured_output: makeThreeValidConceptsPayload(),
            }),
            stderr: '',
          }
        } finally {
          activeCalls -= 1
        }
      },
    )

    const conceptService = new AiStudioCreativeConceptService(agy)
    const orchestrator = new AiStudioProductionOrchestrator({
      executor,
      transcribeAudio: transcribe,
      creativeConceptService: conceptService,
      callbacks: {
        onProductionNotification: (ev) => notifications.push({ kind: ev.kind, title: ev.title }),
      },
    })

    const created = await orchestrator.createProductionRun({
      ownerUserId: owner,
      projectName: 'Abba Recuperado',
      channelId: channel.id,
      audioFilePath: wavPath,
      officialLyrics: 'Se me faltou um abraço, o Teu foi maior\nAbba, Pai, eu descanso em Teu amor',
      language: 'pt-BR',
    })

    await orchestrator.runMusicAnalysis(created.run.id, owner)
    await confirmStructure(orchestrator, created.run.id)
    const res = await orchestrator.generateCreativeConcepts(created.run.id, owner)

    expect(maxConcurrent).toBe(1)
    // Pesquisa: 1 parcial + 1 resume; Conceitos: 1 parcial (2 conceitos) + 1 resume (3 conceitos)
    expect(agyCalls).toHaveLength(4)
    expect(agyCalls[1]!.args).toContain('--resume')
    expect(agyCalls[1]!.args).toContain('conv-research-1')
    expect(agyCalls[1]!.cwd).toBe(agyCalls[0]!.cwd)
    expect(agyCalls[3]!.args).toContain('--resume')
    expect(agyCalls[3]!.args).toContain('conv-concepts-1')
    expect(agyCalls[3]!.cwd).toBe(agyCalls[2]!.cwd)

    // Análise musical executada apenas 1 vez e preservada integralmente
    expect(transcribe).toHaveBeenCalledTimes(1)
    expect(res.track!.duration).toBeGreaterThan(17.5)
    expect(res.track!.captions).toHaveLength(2)
    expect(res.track!.cuts.length).toBeGreaterThan(0)
    // Pipeline continuou automaticamente após recuperar os 3 conceitos válidos
    expect(res.concepts).toHaveLength(3)
    expect(res.researchSources.length).toBeGreaterThanOrEqual(3)
    expect(res.run.productionState).toBe('concept_review')
    expect(res.run.errorMessage).toBeNull()
    expect(notifications.some((n) => n.kind === 'concept_ready')).toBe(true)
  })

  it('impede solicitações duplicadas e executa retentativa controlada em provedor externo somente após encerramento da anterior', async () => {
    const channel = channelRepository.create({
      name: 'Daniel de Jesus',
      description: 'Artista principal',
      channelType: 'music',
    })
    const wavPath = path.join(tmpDir, 'external_retry.wav')
    writeValidWav(wavPath, 16.0)
    const transcribe = makeStubTranscriber()

    let attemptCount = 0
    let activeCount = 0
    let maxConcurrent = 0
    const externalProvider: CreativeConceptGenerator = {
      async generateResearchAndThreeConcepts(ctx, exec) {
        activeCount += 1
        maxConcurrent = Math.max(maxConcurrent, activeCount)
        attemptCount += 1
        try {
          await new Promise((r) => setTimeout(r, 20))
          if (attemptCount === 1) {
            throw new Error(
              'print timeout after 3m0s with the turn still in progress; the response is partial.',
            )
          }
          const auth = { authenticatedUserId: ctx.ownerUserId, authVerified: true }
          for (const c of makeThreeValidConceptsPayload().concepts) {
            await exec.execute(
              'save_creative_concept',
              {
                projectId: ctx.projectId,
                runId: ctx.run.id,
                ownerUserId: ctx.ownerUserId,
                requestId: `ext-${ctx.run.id}-${c.slotIndex}`,
                ...c,
                bandAndMicSetup: `${c.bandParticipation} | ${c.microphoneRequirement}`,
                researchReferences: [],
                estimatedResources: {
                  vocalScenes: c.estimatedVocalScenes,
                  brollScenes: c.estimatedBrollScenes,
                  estimatedFlowCredits: null,
                  estimatedGpuMinutes: null,
                },
              },
              auth,
            )
          }
          return {
            researchSources: [],
            concepts: aiStudioRepository.listConcepts(ctx.run.id),
            originalityReports: [],
          }
        } finally {
          activeCount -= 1
        }
      },
    }

    const orchestrator = new AiStudioProductionOrchestrator({
      executor,
      transcribeAudio: transcribe,
      creativeConceptService: externalProvider,
      creativeConceptsRecovery: { maxRetries: 1, retryDelayMs: 10 },
    })

    const created = await orchestrator.createProductionRun({
      ownerUserId: owner,
      projectName: 'Provedor Externo',
      channelId: channel.id,
      audioFilePath: wavPath,
      officialLyrics: 'Se me faltou um abraço, o Teu foi maior\nAbba, Pai, eu descanso em Teu amor',
      autonomyLevel: 'step_by_step',
      language: 'pt-BR',
    })

    // Conclui análise musical no modo manual primeiro
    await orchestrator.runMusicAnalysis(created.run.id, owner)
    await confirmStructure(orchestrator, created.run.id)
    expect(transcribe).toHaveBeenCalledTimes(1)

    // Dispara duas solicitações simultâneas de conceitos -> deve deduplicar e retentar apenas 1 vez sequencialmente
    const [snap1, snap2] = await Promise.all([
      orchestrator.generateCreativeConcepts(created.run.id, owner),
      orchestrator.generateCreativeConcepts(created.run.id, owner),
    ])

    expect(maxConcurrent).toBe(1)
    expect(attemptCount).toBe(2)
    expect(transcribe).toHaveBeenCalledTimes(1)
    expect(snap1.concepts).toHaveLength(3)
    expect(snap2.concepts).toHaveLength(3)
    expect(snap1.run.productionState).toBe('concept_review')
  })

  it('falha definitiva preserva a análise musical concluída e permite retomar exclusivamente os conceitos depois', async () => {
    const channel = channelRepository.create({
      name: 'Daniel de Jesus',
      description: 'Artista principal',
      channelType: 'music',
    })
    const wavPath = path.join(tmpDir, 'definitive_fail.wav')
    writeValidWav(wavPath, 16.0)
    const transcribe = makeStubTranscriber()

    let shouldFail = true
    const agy = makeReadyAntigravity()
    vi.spyOn(agy as unknown as { runAgy: (...a: unknown[]) => unknown }, 'runAgy').mockImplementation(
      async (_binary: unknown, args: unknown) => {
        if (shouldFail) {
          return {
            code: 3,
            stdout: JSON.stringify({
              conversation_id: 'conv-always-partial',
              status: 'ERROR',
              finished_reason: 'print_timeout',
              error: 'print timeout after 3m0s with the turn still in progress; the response is partial.',
            }),
            stderr: '[agy] print timeout after 3m0s with the turn still in progress; the response is partial.',
          }
        }
        const joined = (args as string[]).join(' ')
        if (joined.includes('research-sources-schema')) {
          return {
            code: 0,
            stdout: JSON.stringify({
              type: 'result',
              conversation_id: 'conv-ok-res',
              status: 'SUCCESS',
              structured_output: makeValidResearchPayload(),
            }),
            stderr: '',
          }
        }
        return {
          code: 0,
          stdout: JSON.stringify({
            type: 'result',
            conversation_id: 'conv-ok-con',
            status: 'SUCCESS',
            structured_output: makeThreeValidConceptsPayload(),
          }),
          stderr: '',
        }
      },
    )

    const orchestrator = new AiStudioProductionOrchestrator({
      executor,
      transcribeAudio: transcribe,
      creativeConceptService: new AiStudioCreativeConceptService(agy),
    })

    const created = await orchestrator.createProductionRun({
      ownerUserId: owner,
      projectName: 'Falha Definitiva',
      channelId: channel.id,
      audioFilePath: wavPath,
      officialLyrics: 'Se me faltou um abraço, o Teu foi maior\nAbba, Pai, eu descanso em Teu amor',
      language: 'pt-BR',
    })

    await orchestrator.runMusicAnalysis(created.run.id, owner)
    await confirmStructure(orchestrator, created.run.id)
    await expect(orchestrator.generateCreativeConcepts(created.run.id, owner)).rejects.toThrow(
      /print timeout after 3m0s/i,
    )

    // Análise musical preservada, produção NÃO avançou para concept_review
    const failedSnap = orchestrator.getWorkspaceSnapshot(created.run.id, owner)
    expect(failedSnap.run.productionState).toBe('failed')
    expect(failedSnap.run.lastCheckpointStep).toBe('music_analysis_ok_concepts_failed')
    expect(failedSnap.run.errorMessage).toMatch(/análise musical .* foi preservada/i)
    expect(failedSnap.track!.duration).toBeGreaterThan(15.5)
    expect(failedSnap.track!.captions).toHaveLength(2)
    expect(failedSnap.track!.cuts.length).toBeGreaterThan(0)
    expect(failedSnap.concepts).toHaveLength(0)

    // Agora a IA volta a operar -> retomar exclusivamente conceitos NÃO refaz a análise musical
    shouldFail = false
    const recovered = await orchestrator.generateCreativeConcepts(created.run.id, owner)
    expect(transcribe).toHaveBeenCalledTimes(1)
    expect(recovered.run.productionState).toBe('concept_review')
    expect(recovered.run.errorMessage).toBeNull()
    expect(recovered.concepts).toHaveLength(3)
    expect(recovered.track!.captions).toHaveLength(2)
  })

  it('respeita pausa explícita do usuário na produção A enquanto a produção B continua normalmente, e retoma A apenas nos conceitos', async () => {
    const channel = channelRepository.create({
      name: 'Daniel de Jesus',
      description: 'Artista principal',
      channelType: 'music',
    })
    const wavA = path.join(tmpDir, 'prod_a.wav')
    const wavB = path.join(tmpDir, 'prod_b.wav')
    writeValidWav(wavA, 14.0)
    writeValidWav(wavB, 14.0)
    const transcribe = makeStubTranscriber()

    let startedA!: () => void
    const aStartedPromise = new Promise<void>((resolve) => {
      startedA = resolve
    })
    let aCalls = 0
    let bCalls = 0

    const multiRunConceptService: CreativeConceptGenerator = {
      async generateResearchAndThreeConcepts(ctx, exec) {
        const isA = ctx.projectName === 'Produção A'
        if (isA) {
          aCalls += 1
          if (aCalls === 1) {
            ctx.onProgress?.('generating_concepts', {
              phase: 'still_processing',
              stageLabel: 'A IA continua processando os conceitos de A...',
              confirmedStillProcessing: true,
            })
            startedA()
            await new Promise<void>((resolve, reject) => {
              if (ctx.signal?.aborted) {
                reject(new Error('Produção pausada pelo usuário.'))
                return
              }
              const onAbort = () => reject(new Error('Produção pausada pelo usuário.'))
              ctx.signal?.addEventListener('abort', onAbort, { once: true })
            })
          }
        } else {
          bCalls += 1
          await new Promise((r) => setTimeout(r, 25))
        }

        const auth = { authenticatedUserId: ctx.ownerUserId, authVerified: true }
        for (const c of makeThreeValidConceptsPayload().concepts) {
          await exec.execute(
            'save_creative_concept',
            {
              projectId: ctx.projectId,
              runId: ctx.run.id,
              ownerUserId: ctx.ownerUserId,
              requestId: `multi-${ctx.run.id}-${c.slotIndex}`,
              ...c,
              bandAndMicSetup: `${c.bandParticipation} | ${c.microphoneRequirement}`,
              researchReferences: [],
              estimatedResources: {
                vocalScenes: c.estimatedVocalScenes,
                brollScenes: c.estimatedBrollScenes,
                estimatedFlowCredits: null,
                estimatedGpuMinutes: null,
              },
            },
            auth,
          )
        }
        return {
          researchSources: [],
          concepts: aiStudioRepository.listConcepts(ctx.run.id),
          originalityReports: [],
        }
      },
    }

    const orchestrator = new AiStudioProductionOrchestrator({
      executor,
      transcribeAudio: transcribe,
      creativeConceptService: multiRunConceptService,
    })

    const runA = await orchestrator.createProductionRun({
      ownerUserId: owner,
      projectName: 'Produção A',
      channelId: channel.id,
      audioFilePath: wavA,
      officialLyrics: 'Se me faltou um abraço, o Teu foi maior\nAbba, Pai, eu descanso em Teu amor',
      autonomyLevel: 'concept_and_refs',
      language: 'pt-BR',
    })
    const runB = await orchestrator.createProductionRun({
      ownerUserId: owner,
      projectName: 'Produção B',
      channelId: channel.id,
      audioFilePath: wavB,
      officialLyrics: 'Se me faltou um abraço, o Teu foi maior\nAbba, Pai, eu descanso em Teu amor',
      autonomyLevel: 'concept_and_refs',
      language: 'pt-BR',
    })

    const processAfterConfirmation = async (runId: string) => {
      await orchestrator.runMusicAnalysis(runId, owner)
      await confirmStructure(orchestrator, runId)
      return orchestrator.generateCreativeConcepts(runId, owner)
    }
    const promiseA = processAfterConfirmation(runA.run.id)
    const promiseB = processAfterConfirmation(runB.run.id)

    await aStartedPromise
    // Usuário pausa explicitamente a Produção A
    orchestrator.pauseRun(runA.run.id, owner)

    await expect(promiseA).rejects.toThrow(/pausada/i)
    const doneB = await promiseB

    // Produção B concluiu normalmente sem qualquer interferência da pausa em A
    expect(doneB.run.productionState).toBe('concept_review')
    expect(doneB.concepts).toHaveLength(3)
    expect(bCalls).toBe(1)

    // Produção A ficou pausada (NÃO failed) e manteve análise musical salva
    const pausedA = orchestrator.getWorkspaceSnapshot(runA.run.id, owner)
    expect(pausedA.run.productionState).toBe('paused')
    expect(pausedA.run.lastCheckpointStep).toBe('paused_by_user')
    expect(pausedA.run.errorMessage).toBeNull()
    expect(pausedA.concepts).toHaveLength(0)
    expect(pausedA.track!.captions).toHaveLength(2)

    const transcribeCallsBeforeResume = transcribe.mock.calls.length
    expect(transcribeCallsBeforeResume).toBe(2)

    // Retomar Produção A -> pula análise musical já concluída e retoma EXCLUSIVAMENTE os conceitos
    orchestrator.resumeRun(runA.run.id, owner)
    await vi.waitFor(
      () => {
        const snap = orchestrator.getWorkspaceSnapshot(runA.run.id, owner)
        expect(snap.run.productionState).toBe('concept_review')
        expect(snap.concepts).toHaveLength(3)
      },
      { timeout: 10_000 },
    )
    expect(transcribe).toHaveBeenCalledTimes(transcribeCallsBeforeResume)
    expect(aCalls).toBe(2)
  })
})
