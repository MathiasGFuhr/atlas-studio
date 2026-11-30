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

import { AtlasToolsExecutor } from './AtlasToolsExecutor'
import {
  AiStudioProductionOrchestrator,
  normalizeWhisperLanguage,
  type LocalAudioTranscriberFn,
} from './AiStudioProductionOrchestrator'
import type { CreativeConceptGenerator } from './AiStudioCreativeConceptService'
import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { channelRepository } from '../../repositories/channelRepository'
import { musicRepository } from '../../repositories/musicRepository'
import { projectRepository } from '../../repositories/projectRepository'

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
  // Pequena senoide audível (para análise de energia/onsets real)
  for (let i = 0; i < numSamples; i += 1) {
    const amp = Math.round(Math.sin((2 * Math.PI * 220 * i) / sampleRate) * 6000)
    pcm.writeInt16LE(amp, i * 2)
  }
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  fs.writeFileSync(filePath, Buffer.concat([header, pcm]))
}

function makeStubCreativeConceptService(mode: 'ok' | 'fail' | 'only_two' = 'ok'): CreativeConceptGenerator {
  return {
    async generateResearchAndThreeConcepts(ctx, executor) {
      ctx.onProgress?.('generating_research')
      if (mode === 'fail') {
        throw new Error('Antigravity indisponível para teste de falha.')
      }
      const auth = { authenticatedUserId: ctx.ownerUserId, authVerified: true }
      await executor.execute(
        'save_research_sources',
        {
          projectId: ctx.projectId,
          runId: ctx.run.id,
          ownerUserId: ctx.ownerUserId,
          requestId: `test-res-${ctx.run.id}-${Date.now()}`,
          sources: [
            {
              title: 'StudioBinder — Intimate Motivated Lighting in Acoustic Music Videos',
              url: 'https://www.studiobinder.com/blog/motivated-lighting-definition-examples/',
              accessedAt: new Date().toISOString(),
              visuallyInspected: false,
              accessMode: 'metadata_or_article_verified',
              observation: 'Luz lateral quente com contraluz suave preservando textura orgânica.',
              originalAdaptation: 'Aplicar janela de luz natural sobre sala de ensaio intimista.',
            },
          ],
        },
        auth,
      )

      ctx.onProgress?.('generating_concepts')
      const count = mode === 'only_two' ? 2 : 3
      const formats = ['hybrid', 'acoustic', 'narrative'] as const
      for (let i = 0; i < count; i += 1) {
        const slotIndex = i + 1
        await executor.execute(
          'save_creative_concept',
          {
            projectId: ctx.projectId,
            runId: ctx.run.id,
            ownerUserId: ctx.ownerUserId,
            requestId: `test-concept-${ctx.run.id}-${slotIndex}-${Date.now()}`,
            slotIndex,
            title: `Proposta Original ${slotIndex} para ${ctx.projectName}`,
            artisticConcept: `Direção autoral distinta #${slotIndex} desenhada para a curva musical real.`,
            format: formats[i]!,
            musicalJustification: 'Acompanha a respiração do arranjo intimista e o crescendo do refrão final.',
            summaryScript:
              'Arco em três atos conectando vulnerabilidade inicial, acolhimento cotidiano e entrega vocal final.',
            locations: [`Locação inédita ${slotIndex}`],
            wardrobeLooks: [`Figurino novo autoral ${slotIndex}`],
            bandParticipation: 'Violão nylon, piano suave, violoncelo e percussão contida coerentes com a faixa.',
            microphoneRequirement: 'Microfone condensador discreto abaixo da linha da boca.',
            cinematographyLanguage: 'Lentes 35mm e 50mm com luz natural motivada e movimento orgânico.',
            artistMovementDirection: 'Cantor avança do canto da sala até o centro iluminado no clímax.',
            lipsyncStrategy: 'Medium Close-Up e Medium Shot com rosto e boca claramente visíveis.',
            brollStrategy: 'Cenas humanas complementares durante os respiros instrumentais.',
            editingStrategy: 'Cortes respirando nos fins de frase vocal e no solo de violoncelo.',
            technicalComplexity: 'Média',
            researchReferences: [],
            estimatedResources: {
              vocalScenes: 8,
              brollScenes: 8,
              estimatedFlowCredits: null,
              estimatedGpuMinutes: null,
            },
          },
          auth,
        )
      }

      const researchSources = aiStudioRepository.listResearchSources(ctx.run.id, ctx.ownerUserId)
      const concepts = aiStudioRepository.listConcepts(ctx.run.id)
      return { researchSources, concepts, originalityReports: [] }
    },
  }
}

describe('Atlas AI Studio — Pipeline Real de Análise Musical, Alinhamento e 3 Conceitos (Regressão Abba, Pai)', () => {
  let tmpDir: string
  let executor: AtlasToolsExecutor
  const owner = 'user_mathias_abba_test'

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-abba-pipeline-'))
    tempRoot = tmpDir
    activeDb = await createIsolatedTestDb()
    executor = new AtlasToolsExecutor()
  })

  afterEach(() => {
    activeDb = null
    tempRoot = ''
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  it('normaliza códigos de idioma para ISO 639-1 compatível com faster-whisper (pt-BR -> pt)', () => {
    expect(normalizeWhisperLanguage('pt-BR')).toBe('pt')
    expect(normalizeWhisperLanguage('pt_BR')).toBe('pt')
    expect(normalizeWhisperLanguage('en-US')).toBe('en')
    expect(normalizeWhisperLanguage('es-ES')).toBe('es')
    expect(normalizeWhisperLanguage('de-DE')).toBe('de')
    expect(normalizeWhisperLanguage(undefined)).toBe('pt')
  })

  it('persiste duração real (> 0s) já na importação do áudio e vincula channelId + trackId na criação da produção', async () => {
    const channel = channelRepository.create({
      name: 'Daniel de Jesus',
      description: 'Artista principal',
      channelType: 'music',
    })
    const wavPath = path.join(tmpDir, 'abba_pai_master.wav')
    writeValidWav(wavPath, 18.5)

    const orchestrator = new AiStudioProductionOrchestrator({
      executor,
      creativeConceptService: makeStubCreativeConceptService('ok'),
    })

    const snap = await orchestrator.createProductionRun({
      ownerUserId: owner,
      projectName: 'Abba, Pai',
      channelId: channel.id,
      audioFilePath: wavPath,
      officialLyrics: '[Verse 1]\nSe me faltou um abraço, o Teu foi maior\nSe me faltou um colo, o Teu foi o melhor',
      sunoStyle: 'Brazilian intimate acoustic gospel, 68 BPM, nylon guitar, soft piano, cello',
      requestedFormat: 'hybrid',
      language: 'pt-BR',
    })

    expect(snap.run.channelId).toBe(channel.id)
    expect(snap.run.trackId).toBeTruthy()
    expect(snap.track).not.toBeNull()
    expect(snap.track!.audioAvailable).toBe(true)
    expect(snap.track!.duration).toBeGreaterThan(18.0)
    expect(snap.track!.duration).toBeLessThan(19.0)
    expect(snap.run.productionState).toBe('draft')
  })

  it('executa análise musical real, transcreve com idioma normalizado, persiste cues + cortes + pesquisa + 3 conceitos e só então avança para concept_review', async () => {
    const channel = channelRepository.create({
      name: 'Daniel de Jesus',
      description: 'Artista principal',
      channelType: 'music',
    })
    const wavPath = path.join(tmpDir, 'abba_pai_full.wav')
    writeValidWav(wavPath, 24.0)

    const capturedLanguages: Array<string | null | undefined> = []
    const stubTranscriber: LocalAudioTranscriberFn = async (_audioPath, _outDir, options) => {
      capturedLanguages.push(options?.language)
      return {
        source: 'whisper',
        language: 'pt',
        detail: null,
        cues: [
          { start: 2.1, end: 6.4, text: 'Se me faltou um abraço o Teu foi maior' },
          { start: 6.8, end: 11.2, text: 'Se me faltou um colo o Teu foi o melhor' },
          { start: 12.0, end: 17.5, text: 'Abba Pai eu descanso em Teu amor' },
        ],
      }
    }

    const orchestrator = new AiStudioProductionOrchestrator({
      executor,
      transcribeAudio: stubTranscriber,
      creativeConceptService: makeStubCreativeConceptService('ok'),
    })

    const created = await orchestrator.createProductionRun({
      ownerUserId: owner,
      projectName: 'Abba, Pai',
      channelId: channel.id,
      audioFilePath: wavPath,
      officialLyrics: [
        '[Intro]',
        '[Verse 1, soft]',
        'Se me faltou um abraço, o Teu foi maior,',
        'Se me faltou um colo, o Teu foi o melhor,',
        '[Chorus]',
        'Abba, Pai, eu descanso em Teu amor.',
      ].join('\n'),
      sunoStyle: 'Brazilian intimate acoustic gospel, 68 BPM, nylon-string guitar, soft piano, cello',
      requestedFormat: 'hybrid',
      language: 'pt-BR',
    })

    const result = await orchestrator.runMusicAnalysis(created.run.id, owner)

    expect(capturedLanguages).toEqual(['pt'])
    expect(result.snapshot.run.productionState).toBe('concept_review')
    expect(result.snapshot.run.errorMessage).toBeNull()
    expect(result.snapshot.track!.duration).toBeGreaterThan(23.5)
    expect(result.snapshot.track!.captions.length).toBe(3)
    expect(result.snapshot.track!.captions[0]!.text).toBe('Se me faltou um abraço, o Teu foi maior,')
    expect(result.snapshot.track!.cuts.length).toBeGreaterThan(0)
    expect(result.snapshot.researchSources.length).toBeGreaterThan(0)
    expect(result.snapshot.concepts.length).toBe(3)

    // Confirma persistência real no SQLite relendo do zero
    const reloaded = orchestrator.getWorkspaceSnapshot(created.run.id, owner)
    expect(reloaded.track!.duration).toBeGreaterThan(23.5)
    expect(reloaded.track!.captions.length).toBe(3)
    expect(reloaded.track!.cuts.length).toBeGreaterThan(0)
    expect(reloaded.concepts.length).toBe(3)
    expect(reloaded.researchSources.length).toBeGreaterThan(0)
  })

  it('NUNCA sinaliza sucesso nem avança para concept_review quando transcrição retorna 0 cues para música com letra', async () => {
    const wavPath = path.join(tmpDir, 'abba_sem_transcricao.wav')
    writeValidWav(wavPath, 15.0)

    const emptyTranscriber: LocalAudioTranscriberFn = async () => ({
      source: 'none',
      language: null,
      cues: [],
      detail: 'faster-whisper não detectou fala no teste.',
    })

    const orchestrator = new AiStudioProductionOrchestrator({
      executor,
      transcribeAudio: emptyTranscriber,
      creativeConceptService: makeStubCreativeConceptService('ok'),
    })

    const created = await orchestrator.createProductionRun({
      ownerUserId: owner,
      projectName: 'Abba, Pai',
      audioFilePath: wavPath,
      officialLyrics: '[Verse 1]\nSe me faltou um abraço, o Teu foi maior',
      language: 'pt-BR',
    })

    await expect(orchestrator.runMusicAnalysis(created.run.id, owner)).rejects.toThrow(/faster-whisper|0 trechos/i)

    const afterFail = orchestrator.getWorkspaceSnapshot(created.run.id, owner)
    expect(afterFail.run.productionState).toBe('failed')
    expect(afterFail.run.productionState).not.toBe('concept_review')
    expect(afterFail.run.errorMessage).toBeTruthy()
    expect(afterFail.track!.duration).toBeGreaterThan(14.5)
    expect(afterFail.concepts.length).toBe(0)
  })

  it('NUNCA avança para concept_review se agentes criativos falharem ou salvarem menos de 3 conceitos — mas preserva duração e cues já válidos e permite concluir depois', async () => {
    const wavPath = path.join(tmpDir, 'abba_concepts_retry.wav')
    writeValidWav(wavPath, 20.0)

    const stubTranscriber: LocalAudioTranscriberFn = async () => ({
      source: 'whisper',
      language: 'pt',
      detail: null,
      cues: [
        { start: 1.5, end: 5.5, text: 'Se me faltou um abraço o Teu foi maior' },
        { start: 6.0, end: 10.5, text: 'Abba Pai eu descanso em Teu amor' },
      ],
    })

    const failingOrchestrator = new AiStudioProductionOrchestrator({
      executor,
      transcribeAudio: stubTranscriber,
      creativeConceptService: makeStubCreativeConceptService('only_two'),
    })

    const created = await failingOrchestrator.createProductionRun({
      ownerUserId: owner,
      projectName: 'Abba, Pai',
      audioFilePath: wavPath,
      officialLyrics: 'Se me faltou um abraço, o Teu foi maior\nAbba, Pai, eu descanso em Teu amor',
      language: 'pt-BR',
    })

    await expect(failingOrchestrator.runMusicAnalysis(created.run.id, owner)).rejects.toThrow(/2 de 3 conceitos/i)

    const failedSnap = failingOrchestrator.getWorkspaceSnapshot(created.run.id, owner)
    expect(failedSnap.run.productionState).toBe('failed')
    expect(failedSnap.track!.duration).toBeGreaterThan(19.5)
    expect(failedSnap.track!.captions.length).toBe(2)
    expect(failedSnap.track!.cuts.length).toBeGreaterThan(0)

    // Agora com o serviço criativo saudável, gerar os 3 conceitos conclui sem perder áudio/cues
    const healthyOrchestrator = new AiStudioProductionOrchestrator({
      executor,
      transcribeAudio: stubTranscriber,
      creativeConceptService: makeStubCreativeConceptService('ok'),
    })
    const recovered = await healthyOrchestrator.generateCreativeConcepts(created.run.id, owner)
    expect(recovered.run.productionState).toBe('concept_review')
    expect(recovered.concepts.length).toBe(3)
    expect(recovered.track!.captions.length).toBe(2)
  })

  it('syncWorkspace repara projeto legado preso em concept_review com duration=0, track_id=null e 0 conceitos (cenário exato do Abba, Pai)', async () => {
    const channel = channelRepository.create({
      name: 'Daniel de Jesus',
      description: 'Artista principal',
      channelType: 'music',
    })
    const proj = projectRepository.create({
      name: 'Abba, Pai',
      description: 'Projeto legado',
      projectType: 'music',
      channelId: channel.id,
    })
    projectRepository.update(proj.id, {
      songLyrics: '[Verse 1]\nSe me faltou um abraço, o Teu foi maior',
    })

    const wavPath = path.join(tmpDir, 'abba_legacy.wav')
    writeValidWav(wavPath, 22.0)
    const imported = await musicRepository.importFromFile(wavPath, proj.id, channel.id)
    // Simula o bug antigo no SQLite: duration zerado e run preso em concept_review com channel_id/track_id null
    musicRepository.update(imported.id, { duration: 0 })
    const brokenRun = aiStudioRepository.createRun({
      ownerUserId: owner,
      projectId: proj.id,
      channelId: null,
      trackId: null,
      officialLyrics: '[Verse 1]\nSe me faltou um abraço, o Teu foi maior',
      language: 'pt-BR',
    })
    aiStudioRepository.updateRunStatus(brokenRun.id, {
      status: 'awaiting_approval',
      productionState: 'concept_review',
      lastCheckpointStep: 'music_analysis_completed',
    })

    const orchestrator = new AiStudioProductionOrchestrator({
      executor,
      creativeConceptService: makeStubCreativeConceptService('ok'),
    })

    const synced = await orchestrator.syncWorkspace(brokenRun.id, owner)
    expect(synced.run.channelId).toBe(channel.id)
    expect(synced.run.trackId).toBe(imported.id)
    expect(synced.track!.duration).toBeGreaterThan(21.5)
    expect(synced.run.productionState).toBe('draft')
    expect(synced.run.errorMessage).toMatch(/Etapa inconsistente corrigida/i)
  })
})
