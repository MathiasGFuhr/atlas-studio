import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppDatabase } from '../../db/database'
import type { MusicTrack } from '../../../shared/musicAnalysis'
import {
  defaultMusicAnalysisConfig,
  type MusicIntelligenceProgressEvent,
} from '../../../shared/musicIntelligence/types'
import { resolveLipSyncRouting } from '../../../shared/musicIntelligence/lipSyncRouter'
import { createIsolatedTestDb } from '../aiStudio/aiStudioTestDb'
import { ingestAudioFile } from './AudioIngestionService'
import {
  exportSegmentsSampleExact,
  verifyReconstructedPcmIntegrity,
} from './AudioSegmentExportValidator'

let testDb: AppDatabase
let tmpDir = ''
let mockTrack: MusicTrack | null = null
let updatedPatches: Array<{ id: string; patch: Partial<MusicTrack> }> = []

vi.mock('../../db/database', () => ({
  getDb: () => testDb,
}))

vi.mock('../../paths', () => ({
  getUserDataPath: () => tmpDir,
}))

vi.mock('../../repositories/musicRepository', () => ({
  musicRepository: {
    get: (id: string) => (mockTrack && mockTrack.id === id ? mockTrack : null),
    update: (id: string, patch: Partial<MusicTrack>) => {
      updatedPatches.push({ id, patch })
      if (mockTrack && mockTrack.id === id) {
        mockTrack = { ...mockTrack, ...patch }
        return mockTrack
      }
      return null
    },
  },
}))

vi.mock('../../repositories/projectRepository', () => ({
  projectRepository: {
    get: () => null,
  },
}))

vi.mock('../../repositories/settingsRepository', () => ({
  settingsRepository: {
    get: () => ({ defaultAntigravityModel: 'gemini-test' }),
  },
}))

/** Grava um WAV PCM 16-bit estéreo real em disco com seções claramente distintas (intro banda -> canto -> solo -> outro). */
function writeSyntheticSongWav(filePath: string, durationSec = 42, sampleRate = 16_000): void {
  const channels = 2
  const totalSamples = Math.round(durationSec * sampleRate)
  const dataBytes = totalSamples * channels * 2
  const buf = Buffer.alloc(44 + dataBytes)

  buf.write('RIFF', 0)
  buf.writeUInt32LE(36 + dataBytes, 4)
  buf.write('WAVE', 8)
  buf.write('fmt ', 12)
  buf.writeUInt32LE(16, 16)
  buf.writeUInt16LE(1, 20) // PCM
  buf.writeUInt16LE(channels, 22)
  buf.writeUInt32LE(sampleRate, 24)
  buf.writeUInt32LE(sampleRate * channels * 2, 28)
  buf.writeUInt16LE(channels * 2, 32)
  buf.writeUInt16LE(16, 34)
  buf.write('data', 36)
  buf.writeUInt32LE(dataBytes, 40)

  let offset = 44
  for (let i = 0; i < totalSamples; i += 1) {
    const t = i / sampleRate
    const isVocal = t >= 9 && t < 32
    let l = Math.sin(2 * Math.PI * 146.8 * t) * 0.12
    let r = Math.sin(2 * Math.PI * 220 * t + 0.9) * 0.12
    if (isVocal) {
      const f0 = 262 + 18 * Math.sin(2 * Math.PI * 0.7 * t)
      const voice =
        (0.45 * Math.sin(2 * Math.PI * f0 * t) +
          0.24 * Math.sin(2 * Math.PI * f0 * 2 * t) +
          0.14 * Math.sin(2 * Math.PI * f0 * 3 * t)) *
        0.55
      l += voice
      r += voice
    }
    const li = Math.max(-32767, Math.min(32767, Math.round(l * 32767)))
    const ri = Math.max(-32767, Math.min(32767, Math.round(r * 32767)))
    buf.writeInt16LE(li, offset)
    buf.writeInt16LE(ri, offset + 2)
    offset += 4
  }

  fs.writeFileSync(filePath, buf)
}

describe('Pipeline Real do Motor de Inteligência Musical (FFmpeg + PCM + SQLite + Cache + Orquestrador)', () => {
  let wavPath = ''

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-music-intel-test-'))
    wavPath = path.join(tmpDir, 'faixa-teste.wav')
    writeSyntheticSongWav(wavPath, 42, 16_000)

    // Banco SQLite em memória totalmente migrado (incluindo Migration v63: music-intelligence-engine)
    testDb = await createIsolatedTestDb()
  })

  beforeEach(() => {
    updatedPatches = []
    mockTrack = {
      id: 'trk-integration-1',
      name: 'Hino de Teste',
      projectId: 'prj-1',
      channelId: null,
      channelName: null,
      originalPath: wavPath,
      duration: 42,
      cutMode: 'manual',
      cuts: [],
      selectedId: null,
      appliedPreset: null,
      captions: [
        { start: 9.0, end: 20.0, text: 'Primeira frase cantada inteira com emoção' },
        { start: 20.5, end: 32.0, text: 'Segunda frase cantada fecha o refrão' },
      ],
      captionsLanguage: 'pt',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    }
  })

  afterAll(() => {
    if (tmpDir && fs.existsSync(tmpDir)) {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  it('ingere WAV real preservando o original, calcula SHA-256 e exporta com reconstrução PCM exata (0 samples perdidos)', async () => {
    const statBefore = fs.statSync(wavPath)
    const ingested = await ingestAudioFile({ sourcePath: wavPath })
    try {
      expect(ingested.audioHash).toMatch(/^[a-f0-9]{64}$/)
      expect(ingested.metadata.sampleRate).toBe(16_000)
      expect(ingested.metadata.channels).toBe(2)
      expect(ingested.metadata.totalSamplesPerChannel).toBe(42 * 16_000)
      expect(ingested.metadata.durationMs).toBe(42_000)
      expect(fs.statSync(wavPath).size).toBe(statBefore.size)

      // Exporta 3 segmentos contíguos sem fades (exigência LipSync) usando FFmpeg real
      const exportDir = path.join(tmpDir, 'export-exact')
      const boundaries = [0, 9 * 16_000, 32 * 16_000, 42 * 16_000]
      const exported = await exportSegmentsSampleExact({
        originalPath: wavPath,
        format: 'wav',
        applyFade: false,
        verifyPcmReconstruction: true,
        segments: [0, 1, 2].map((i) => ({
          index: i + 1,
          startSample: boundaries[i]!,
          endSample: boundaries[i + 1]!,
          sampleRate: 16_000,
          targetPath: path.join(exportDir, `corte-${i + 1}.wav`),
        })),
      })

      expect(exported.files.length).toBe(3)
      expect(exported.reconstruction.checked).toBe(true)
      expect(exported.reconstruction.exactMatch).toBe(true)
      expect(exported.reconstruction.sampleDelta).toBe(0)
      expect(exported.reconstruction.maxAbsSampleDiff).toBeLessThanOrEqual(1)
      expect(exported.reconstruction.originalSamples).toBe(42 * 16_000)
      expect(exported.reconstruction.reconstructedSamples).toBe(42 * 16_000)

      // Verifica diretamente o validador de reconstrução
      const directCheck = verifyReconstructedPcmIntegrity(wavPath, exported.files)
      expect(directCheck.exactMatch).toBe(true)
    } finally {
      ingested.cleanup()
    }
  }, 30_000)

  it('executa orquestrador completo (10 etapas, cache em camadas, histórico e restauração) com Antigravity simulado e fallback local honesto', async () => {
    const {
      runMusicIntelligenceAnalysis,
      mutateIntelligentReport,
    } = await import('./MusicIntelligenceOrchestrator')
    const { musicIntelligenceRepository } = await import('./MusicIntelligenceRepository')

    const seenStages: string[] = []
    let agyCalls = 0
    const mockAntigravity = {
      getStatus: () => ({
        connected: true,
        authenticated: true,
        authState: 'connected',
        runtimePath: 'mock-agy',
      }),
      healthCheck: async () => ({
        connected: true,
        authenticated: true,
        authState: 'connected',
        runtimePath: 'mock-agy',
      }),
      runMusicalIntelligencePrompt: async () => {
        agyCalls += 1
        return JSON.stringify({
          schemaVersion: 1,
          musicalStudy: {
            genre: 'Gospel',
            subgenre: 'Worship',
            tempoDescription: 'Moderado',
            vocalDynamics: 'Voz central definida entre 9s e 32s',
            instrumentalIntensity: 'Base constante com introdução e encerramento',
            identifiedInstruments: ['base harmônica'],
            emotionalProgression: ['Introdução', 'Canto', 'Encerramento'],
            structure: [
              { name: 'Intro', startMs: 0, endMs: 9000, description: 'Banda', energyLevel: 'baixa', dominantRole: 'banda' },
              { name: 'Verso / Refrão', startMs: 9000, endMs: 32000, description: 'Canto', energyLevel: 'alta', dominantRole: 'cantor' },
              { name: 'Outro', startMs: 32000, endMs: 42000, description: 'Banda', energyLevel: 'baixa', dominantRole: 'banda' },
            ],
            uncertainties: [],
            notes: 'Análise completa de teste.',
          },
          segments: [
            { startMs: 0, endMs: 9000, type: 'BAND', subtype: 'INSTRUMENTAL_INTRO', section: 'Intro', cutReason: 'Introdução instrumental' },
            { startMs: 9000, endMs: 32000, type: 'VOCAL', subtype: 'LEAD_VOCAL', section: 'Verso / Refrão', cutReason: 'Bloco vocal completo' },
            { startMs: 32000, endMs: 42000, type: 'BAND', subtype: 'INSTRUMENTAL_OUTRO', section: 'Outro', cutReason: 'Encerramento instrumental' },
          ],
        })
      },
    }

    // 1ª execução: popula camadas do cache e salva relatório no SQLite
    const report1 = await runMusicIntelligenceAnalysis({
      trackId: 'trk-integration-1',
      config: defaultMusicAnalysisConfig({ targetDurationMs: 25_000 }),
      antigravity: mockAntigravity as never,
      onProgress: (ev: MusicIntelligenceProgressEvent) => {
        if (!seenStages.includes(ev.stage)) seenStages.push(ev.stage)
      },
    })

    expect(report1.usedAntigravity).toBe(true)
    expect(agyCalls).toBe(1)
    expect(seenStages).toEqual([
      'preparing_audio',
      'separating_sources',
      'aligning_lyrics',
      'detecting_vocals',
      'analyzing_structure',
      'detecting_solos_transitions',
      'studying_with_antigravity',
      'optimizing_cuts',
      'validating_segments',
      'preparing_timeline_lipsync',
    ])
    expect(report1.validation.status).not.toBe('INVALID')
    expect(report1.validation.maxObservedDurationMs).toBeLessThanOrEqual(30_000)
    expect(updatedPatches.length).toBeGreaterThan(0)

    // 2ª execução alterando apenas `targetDurationMs` (25s -> 18s): DEVE acertar cache de acústica, alinhamento e interpretação (0 novas chamadas ao Antigravity!)
    const report2 = await runMusicIntelligenceAnalysis({
      trackId: 'trk-integration-1',
      config: defaultMusicAnalysisConfig({ targetDurationMs: 18_000 }),
      antigravity: mockAntigravity as never,
    })

    expect(agyCalls).toBe(1)
    expect(report2.cacheHits.acoustic).toBe(true)
    expect(report2.cacheHits.alignment).toBe(true)
    expect(report2.cacheHits.interpretation).toBe(true)
    expect(musicIntelligenceRepository.getReportHistory('trk-integration-1').length).toBeGreaterThanOrEqual(1)

    // Restaura versão anterior a partir do histórico persistido
    const restored = await musicIntelligenceRepository.restorePreviousReport('trk-integration-1')
    expect(restored?.reportId).toBe(report1.reportId)

    // Mutação validada: alterar classificação de segmento + restaurar classificação automática
    const targetSeg = report1.segments[0]!
    const mutated = await mutateIntelligentReport({
      trackId: 'trk-integration-1',
      action: {
        kind: 'update_classification',
        segmentId: targetSeg.id,
        type: 'VOCAL',
        subtype: 'CHOIR_ONLY',
      },
    })
    const updatedSeg = mutated.segments.find((s) => s.id === targetSeg.id)!
    expect(updatedSeg.manualOverride).toBe(true)
    expect(updatedSeg.subtype).toBe('CHOIR_ONLY')
    expect(updatedSeg.lipSync.eligible).toBe(false) // CHOIR_ONLY nunca entra em LipSync solo!

    const reverted = await mutateIntelligentReport({
      trackId: 'trk-integration-1',
      action: { kind: 'restore_auto_classification', segmentId: targetSeg.id },
    })
    expect(reverted.segments.find((s) => s.id === targetSeg.id)?.manualOverride).toBe(false)

    // 3ª execução com Antigravity desconectado + forceRefreshInterpretation -> fallback local honesto (`usedAntigravity: false`)
    const disconnectedAgy = {
      getStatus: () => ({ connected: false, authenticated: false, authState: 'not_authenticated', runtimePath: null }),
      healthCheck: async () => ({ connected: false, authenticated: false, authState: 'not_authenticated', runtimePath: null }),
      runMusicalIntelligencePrompt: async () => {
        throw new Error('should not be called when disconnected')
      },
    }
    const fallbackReport = await runMusicIntelligenceAnalysis({
      trackId: 'trk-integration-1',
      config: defaultMusicAnalysisConfig(),
      forceRefreshInterpretation: true,
      antigravity: disconnectedAgy as never,
    })
    expect(fallbackReport.usedAntigravity).toBe(false)
    expect(fallbackReport.musicalStudy.source).toBe('local_fallback')
    expect(fallbackReport.fallbackNotice).toBeTruthy()
    expect(fallbackReport.validation.allSegmentsWithinLimit).toBe(true)
  }, 30_000)

  it('falha com clareza para arquivo corrompido ou ausente, suporta cancelamento seguro e respeita roteamento LipSync', async () => {
    await expect(ingestAudioFile({ sourcePath: path.join(tmpDir, 'nao-existe.wav') })).rejects.toThrow()

    const corruptPath = path.join(tmpDir, 'corrompido.wav')
    fs.writeFileSync(corruptPath, Buffer.from('not a valid wav file'))
    await expect(ingestAudioFile({ sourcePath: corruptPath })).rejects.toThrow()

    // Cancelamento seguro via AbortController durante ingestão
    const aborted = new AbortController()
    aborted.abort()
    await expect(ingestAudioFile({ sourcePath: wavPath, signal: aborted.signal })).rejects.toThrow(/cancelad/i)

    // Regras de roteamento LipSync contextual
    expect(
      resolveLipSyncRouting({ type: 'VOCAL', subtype: 'LEAD_VOCAL', requiresReview: false, prepareLipSync: true }),
    ).toMatchObject({ eligible: true, target: 'LEAD_SINGER' })
    expect(
      resolveLipSyncRouting({ type: 'VOCAL', subtype: 'LEAD_VOCAL', requiresReview: true, prepareLipSync: true }),
    ).toMatchObject({ eligible: false, target: 'REQUIRES_REVIEW' })
    expect(
      resolveLipSyncRouting({ type: 'VOCAL', subtype: 'CHOIR_ONLY', requiresReview: false, prepareLipSync: true }),
    ).toMatchObject({ eligible: false, target: 'CHOIR_SCENE' })
    expect(
      resolveLipSyncRouting({ type: 'BAND', subtype: 'GUITAR_SOLO', requiresReview: false, prepareLipSync: true }),
    ).toMatchObject({ eligible: false, target: 'BAND_INSTRUMENTAL' })
  })
})
