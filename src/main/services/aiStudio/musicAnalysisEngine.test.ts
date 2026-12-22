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

import { analyzeMusic } from '../../../shared/musicAnalysis'
import {
  alignLyricsToAudioCues,
  parseSunoLyrics,
  stripInlineLyricTags,
  type RecognizedAudioWord,
} from '../../../shared/aiStudio/lyricAlignment'
import { auditMusicAnalysisQuality, isMusicQcBlocking } from '../../../shared/aiStudio/musicQualityControl'
import { planNaturalMusicCuts } from '../../../shared/aiStudio/cutPlanner'
import { runRobustMusicTranscriptionAndAlignment } from './MusicAnalysisPipelineService'
import { AtlasToolsExecutor } from './AtlasToolsExecutor'
import {
  AiStudioProductionOrchestrator,
  type LocalAudioTranscriberFn,
} from './AiStudioProductionOrchestrator'
import type { CreativeConceptGenerator } from './AiStudioCreativeConceptService'

function writeTestWav(filePath: string, durationSec: number, sampleRate = 8000): void {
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
    const t = i / sampleRate
    // Energia harmônica estável para simular faixa musical real
    const amp = Math.round(
      (Math.sin(2 * Math.PI * 220 * t) * 0.55 + Math.sin(2 * Math.PI * 440 * t) * 0.35) * 9000,
    )
    pcm.writeInt16LE(amp, i * 2)
  }
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  fs.writeFileSync(filePath, Buffer.concat([header, pcm]))
}

function makeWordsFromSentence(text: string, start: number, end: number): RecognizedAudioWord[] {
  const tokens = text.split(/\s+/).filter(Boolean)
  if (tokens.length === 0) return []
  const dur = Math.max(0.2, end - start)
  const step = dur / tokens.length
  return tokens.map((word, idx) => ({
    word,
    start: Number((start + idx * step).toFixed(2)),
    end: Number((start + (idx + 1) * step).toFixed(2)),
    probability: 0.92,
  }))
}

const noopCreativeService: CreativeConceptGenerator = {
  async generateResearchAndThreeConcepts() {
    throw new Error('Não deveria chamar direção criativa quando QC musical reprova.')
  },
}

describe('Motor de Transcrição, Alinhamento, QC Musical e Classificação de Cortes (Regressão)', () => {
  let tmpDir: string

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-music-engine-'))
    tempRoot = tmpDir
    activeDb = await createIsolatedTestDb()
  })

  afterEach(() => {
    activeDb = null
    tempRoot = ''
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  it('não classifica faixa cheia (0.08-0.16 RMS) como silence_ambience, mas detecta silêncio real (0.002 RMS)', () => {
    const sampleRate = 8000
    const durationSec = 60
    const total = sampleRate * durationSec
    // Seno com amplitude A tem RMS = A / sqrt(2).
    const toneSample = (i: number, rms: number) => Math.sin((2 * Math.PI * 220 * i) / sampleRate) * rms * Math.SQRT2
    const loud = new Float32Array(total)
    for (let i = 0; i < total; i += 1) {
      // Intro cheia (0.09 RMS) e refrão (0.15 RMS) — nunca silêncio!
      loud[i] = toneSample(i, i < 20 * sampleRate ? 0.09 : 0.15)
    }
    const loudAnalysis = analyzeMusic(loud, sampleRate)
    expect(loudAnalysis.silence.length).toBe(0)

    // Agora insere pausa real de 3.2 segundos (20s..23.2s) com 0.002 RMS
    const withGap = new Float32Array(loud)
    for (let i = 20 * sampleRate; i < Math.round(23.2 * sampleRate); i += 1) {
      withGap[i] = toneSample(i, 0.002)
    }
    const gapAnalysis = analyzeMusic(withGap, sampleRate)
    expect(gapAnalysis.silence.length).toBeGreaterThanOrEqual(1)
    expect(gapAnalysis.silence[0]!.start).toBeGreaterThanOrEqual(19.5)
    expect(gapAnalysis.silence[0]!.end).toBeLessThanOrEqual(24.0)
  })

  it('alinha por palavra dividindo cue multi-verso, preservando refrões repetidos e corrigindo artigo inicial esticado', () => {
    const officialLyrics = [
      '[Opening chorus]',
      'A morte perdeu o trono',
      'Jesus ressuscitou!',
      'A morte perdeu o trono',
      'Só Jesus é Senhor!',
      '[Verse 1]',
      'Mostraste as mãos aos Teus',
      'E as marcas ainda estavam lá',
      '[Chorus]',
      'A morte perdeu o trono',
      'Jesus ressuscitou!',
    ].join('\n')

    // Simula exatamente os dois bugs reais do Whisper:
    // 1) Artigo inicial 'A' esticado pelo DTW de 14.64s até 16.04s antes de 'morte' (16.04s)
    // 2) Dois versos colados no mesmo cue (54.1s..59.2s)
    const words: RecognizedAudioWord[] = [
      { word: 'A', start: 14.64, end: 16.04, probability: 0.72 },
      { word: 'morte', start: 16.04, end: 16.52, probability: 0.96 },
      { word: 'perdeu', start: 16.54, end: 17.12, probability: 0.97 },
      { word: 'o', start: 17.14, end: 17.32, probability: 0.95 },
      { word: 'trono', start: 17.34, end: 18.25, probability: 0.98 },
      ...makeWordsFromSentence('Jesus ressuscitou', 18.7, 21.1),
      ...makeWordsFromSentence('A morte perdeu o trono', 21.8, 24.9),
      ...makeWordsFromSentence('Só Jesus é Senhor', 25.3, 28.4),
      ...makeWordsFromSentence('Mostraste as mãos aos teus e as marcas ainda estavam lá', 54.1, 59.2),
      ...makeWordsFromSentence('A morte perdeu o trono', 81.2, 84.3),
      ...makeWordsFromSentence('Jesus ressuscitou', 84.7, 87.2),
    ]

    const report = alignLyricsToAudioCues({
      officialLyrics,
      recognizedCues: [
        { start: 14.64, end: 21.1, text: 'A morte perdeu o trono, Jesus ressuscitou' },
        { start: 21.8, end: 28.4, text: 'A morte perdeu o trono, Só Jesus é Senhor' },
        { start: 54.1, end: 59.2, text: 'Mostraste as mãos aos teus e as marcas ainda estavam lá' },
        { start: 81.2, end: 87.2, text: 'A morte perdeu o trono, Jesus ressuscitou' },
      ],
      recognizedWords: words,
    })

    expect(report.alignmentMode).toBe('word_level')
    expect(report.lines.filter((l) => l.start != null).length).toBe(8)
    expect(report.unmatchedLineCount).toBe(0)
    // Artigo inicial esticado (14.64 -> 16.04s) foi aparado próximo a ~15.66s (universal, sem valor fixo)
    expect(report.captions[0]!.text).toBe('A morte perdeu o trono')
    expect(report.captions[0]!.start).toBeGreaterThan(15.3)
    expect(report.captions[0]!.start).toBeLessThanOrEqual(16.04)
    // Cue multi-verso foi dividido corretamente em 2 versos distintos sem sobreposição
    expect(report.captions[4]!.text).toBe('Mostraste as mãos aos Teus')
    expect(report.captions[5]!.text).toBe('E as marcas ainda estavam lá')
    expect(report.captions[4]!.end).toBeLessThanOrEqual(report.captions[5]!.start + 0.01)
    // Refrão repetido alinhado em ordem cronológica lá na frente (~81s)
    expect(report.captions[6]!.start).toBeGreaterThan(80.0)
    expect(report.captions[7]!.start).toBeGreaterThan(84.0)
    // Garantia de zero sobreposição em toda a sequência
    for (let i = 1; i < report.captions.length; i += 1) {
      expect(report.captions[i]!.start).toBeGreaterThanOrEqual(report.captions[i - 1]!.end - 0.01)
    }
  })

  it('nunca inventa timestamps para versos ausentes e o Agente de QC detecta abertura perdida + atividade vocal sem legenda', () => {
    const officialLyrics = [
      '[Opening chorus]',
      'A morte perdeu o trono',
      'Jesus ressuscitou!',
      'A morte perdeu o trono',
      'Só Jesus é Senhor!',
      '[Verse 1]',
      'Na sexta a cruz gritava dor',
      'O céu inteiro silenciou',
      'No terceiro dia a morte perdeu o seu poder',
      'A pedra rolou e o Rei voltou a viver',
    ].join('\n')

    // Simula o bug original: transcrição só começa em 47.26s, perdendo os 6 primeiros versos!
    const words: RecognizedAudioWord[] = [
      ...makeWordsFromSentence('No terceiro dia a morte perdeu o seu poder', 47.26, 51.0),
      ...makeWordsFromSentence('A pedra rolou e o Rei voltou a viver', 51.2, 54.0),
    ]
    const alignment = alignLyricsToAudioCues({
      officialLyrics,
      recognizedCues: [
        { start: 47.26, end: 51.0, text: 'No terceiro dia a morte perdeu o seu poder' },
        { start: 51.2, end: 54.0, text: 'A pedra rolou e o Rei voltou a viver' },
      ],
      recognizedWords: words,
    })

    // Não inventou timestamps para os 6 versos perdidos
    expect(alignment.lines.filter((l) => l.start != null).length).toBe(2)
    expect(alignment.unmatchedLineCount).toBe(6)
    expect(alignment.captions.length).toBe(2)

    const qc = auditMusicAnalysisQuality({
      masterDurationSec: 164.8,
      officialLyrics,
      alignment,
      captions: alignment.captions,
      acousticVocalRegions: [
        { startSec: 16.0, endSec: 29.0, vocalScore: 0.86 },
        { startSec: 36.0, endSec: 54.0, vocalScore: 0.84 },
      ],
    })

    expect(qc.passed).toBe(false)
    const codes = new Set(qc.issues.map((i) => i.code))
    expect(codes.has('MISSING_OPENING_LYRICS')).toBe(true)
    expect(codes.has('LOW_LYRICS_COVERAGE')).toBe(true)
    expect(codes.has('VOCAL_ACTIVITY_WITHOUT_CAPTIONS')).toBe(true)
    expect(codes.has('INTRO_VOCAL_MISMATCH')).toBe(true)
    expect(qc.recommendedRetryWindows.length).toBeGreaterThan(0)
    expect(qc.recommendedRetryWindows[0]!.startSec).toBeLessThan(18)
    expect(qc.recommendedRetryWindows[0]!.useVocalIsolation).toBe(true)
    expect(qc.recommendedRetryWindows[0]!.preferHighAccuracyModel).toBe(true)
  })

  it('repara automaticamente trechos perdidos na 2ª passada, gera SRT completo e preserva o áudio master intacto', async () => {
    const wavPath = path.join(tmpDir, 'master.wav')
    const captionsDir = path.join(tmpDir, '02_Legendas')
    writeTestWav(wavPath, 70.0)
    const masterBefore = fs.readFileSync(wavPath)

    const officialLyrics = [
      '[Opening chorus]',
      'A morte perdeu o trono',
      'Jesus ressuscitou!',
      'A morte perdeu o trono',
      'Só Jesus é Senhor!',
      '[Verse 1]',
      'No terceiro dia a morte perdeu o seu poder',
      'A pedra rolou e o Rei voltou a viver',
    ].join('\n')

    const callHistory: Array<{ model?: string; startSec?: number; endSec?: number }> = []
    const simulatedTranscriber: LocalAudioTranscriberFn = async (_audioPath, _outDir, options) => {
      callHistory.push({
        model: options?.model,
        startSec: options?.startSec,
        endSec: options?.endSec,
      })

      // Passada 1 (faixa inteira): simula perda do bloco inicial (0..47s)
      if (options?.startSec == null && callHistory.length === 1) {
        return {
          source: 'whisper',
          language: 'pt',
          modelUsed: options?.model || 'small',
          vocalEnhancementUsed: 'dsp_center_vocal',
          detail: null,
          cues: [
            { start: 47.26, end: 51.0, text: 'No terceiro dia a morte perdeu o seu poder' },
            { start: 51.2, end: 54.0, text: 'A pedra rolou e o Rei voltou a viver' },
          ],
          words: [
            ...makeWordsFromSentence('No terceiro dia a morte perdeu o seu poder', 47.26, 51.0),
            ...makeWordsFromSentence('A pedra rolou e o Rei voltou a viver', 51.2, 54.0),
          ],
        }
      }

      // Reparo: o pipeline retranscreve a faixa inteira com modelo mais preciso (sem janela), e o modelo
      // melhor recupera o bloco inicial aos ~16s mantendo os versos já ouvidos. Se um dia o reparo voltar a ser
      // por janela (startSec definido), só o trecho reparado volta e o pipeline precisa mesclar com a passada 1.
      const openingOnly = options?.startSec != null
      return {
        source: 'whisper',
        language: 'pt',
        modelUsed: options?.model || 'turbo',
        vocalEnhancementUsed: 'dsp_center_vocal',
        detail: null,
        cues: [
          { start: 15.8, end: 18.6, text: 'A morte perdeu o trono' },
          { start: 18.8, end: 21.2, text: 'Jesus ressuscitou' },
          { start: 21.8, end: 24.9, text: 'A morte perdeu o trono' },
          { start: 25.3, end: 28.4, text: 'Só Jesus é Senhor' },
          ...(openingOnly
            ? []
            : [
                { start: 47.26, end: 51.0, text: 'No terceiro dia a morte perdeu o seu poder' },
                { start: 51.2, end: 54.0, text: 'A pedra rolou e o Rei voltou a viver' },
              ]),
        ],
        words: [
          ...makeWordsFromSentence('A morte perdeu o trono', 15.8, 18.6),
          ...makeWordsFromSentence('Jesus ressuscitou', 18.8, 21.2),
          ...makeWordsFromSentence('A morte perdeu o trono', 21.8, 24.9),
          ...makeWordsFromSentence('Só Jesus é Senhor', 25.3, 28.4),
          ...(openingOnly
            ? []
            : [
                ...makeWordsFromSentence('No terceiro dia a morte perdeu o seu poder', 47.26, 51.0),
                ...makeWordsFromSentence('A pedra rolou e o Rei voltou a viver', 51.2, 54.0),
              ]),
        ],
      }
    }

    const stagesSeen: string[] = []
    const res = await runRobustMusicTranscriptionAndAlignment({
      projectId: 'project-test-repair',
      trackId: 'track-test-repair',
      audioPath: wavPath,
      captionsDir,
      workspaceRootDir: tmpDir,
      masterDurationSec: 70.0,
      officialLyrics,
      language: 'pt',
      transcribeAudio: simulatedTranscriber,
      cachedModelsOverride: ['small', 'turbo'],
      separateSources: async () => ({
        mode: 'mono_spectral_dsp',
        vocalStem: null,
        accompanimentStem: null,
        usedCache: false,
      }),
      onProgress: (p) => {
        if (!stagesSeen.includes(p.stage)) stagesSeen.push(p.stage)
      },
    })

    // Executou passada 1 + reparo automático direcionado na passada 2
    expect(callHistory.length).toBeGreaterThanOrEqual(2)
    expect(res.retryAttemptsExecuted).toBeGreaterThanOrEqual(1)
    expect(stagesSeen).toContain('repairing_inconsistent_segments')
    expect(res.qualityReport.matchedLinesCount).toBe(6)
    expect(res.qualityReport.unmatchedLinesCount).toBe(0)
    expect(res.alignment.unmatchedLineCount).toBe(0)
    expect(res.alignment.captions.length).toBe(6)
    expect(res.alignment.captions[0]!.text).toBe('A morte perdeu o trono')
    expect(res.alignment.captions[0]!.start).toBeGreaterThanOrEqual(15.5)
    expect(res.alignment.captions[0]!.start).toBeLessThanOrEqual(16.5)
    expect(res.qualityReport.passed).toBe(true)
    // SRT completo foi gravado automaticamente no disco
    expect(res.srtPath).toBeTruthy()
    expect(fs.existsSync(res.srtPath!)).toBe(true)
    const srtText = fs.readFileSync(res.srtPath!, 'utf8')
    // O SRT quebra versos longos em duas linhas; confere os 6 blocos e o texto integral de cada verso.
    expect(srtText.match(/-->/g)?.length).toBe(6)
    const srtFlat = srtText.replace(/\s+/g, ' ')
    expect(srtFlat).toContain('A morte perdeu o trono')
    expect(srtFlat).toContain('A pedra rolou e o Rei voltou a viver')
    // Áudio master 100% preservado byte-a-byte
    expect(Buffer.compare(fs.readFileSync(wavPath), masterBefore)).toBe(0)
  })

  it('bloqueia o avanço para direção criativa no orquestrador quando retentativas controladas não resolvem a perda de letra', async () => {
    const wavPath = path.join(tmpDir, 'broken_track.wav')
    writeTestWav(wavPath, 60.0)

    const partialBrokenTranscriber: LocalAudioTranscriberFn = async () => ({
      source: 'whisper',
      language: 'pt',
      modelUsed: 'small',
      detail: null,
      cues: [{ start: 47.0, end: 52.0, text: 'Último verso perdido sozinho' }],
      words: makeWordsFromSentence('Último verso perdido sozinho', 47.0, 52.0),
    })

    const executor = new AtlasToolsExecutor()
    const orchestrator = new AiStudioProductionOrchestrator({
      executor,
      transcribeAudio: partialBrokenTranscriber,
      creativeConceptService: noopCreativeService,
    })

    const created = await orchestrator.createProductionRun({
      ownerUserId: 'user-qc-gate-test',
      projectName: 'Teste Bloqueio QC',
      audioFilePath: wavPath,
      officialLyrics: [
        'Verso um completamente ausente da transcrição',
        'Verso dois completamente ausente da transcrição',
        'Verso três completamente ausente da transcrição',
        'Verso quatro completamente ausente da transcrição',
        'Verso cinco completamente ausente da transcrição',
        'Último verso perdido sozinho',
      ].join('\n'),
      language: 'pt-BR',
    })

    await expect(
      orchestrator.runMusicAnalysis(created.run.id, 'user-qc-gate-test'),
    ).rejects.toThrow(/Controle de qualidade musical bloqueou o avanço/i)

    const snap = orchestrator.getWorkspaceSnapshot(created.run.id, 'user-qc-gate-test')
    expect(snap.run.productionState).toBe('failed')
    expect(snap.concepts.length).toBe(0)
    expect(snap.track?.musicQualityReport?.passed).toBe(false)
    expect(snap.musicAnalysisProgress?.stage).toBe('failed')
  })

  it('segue com ressalvas (sem bloquear) quando a transcrição perde parte dos versos, mas a letra corresponde ao áudio', async () => {
    const wavPath = path.join(tmpDir, 'partial_track.wav')
    writeTestWav(wavPath, 60.0)

    // Metade da letra é reconhecida (ex.: vocal rápido/gritado/coro que o Whisper perde): 3/6 = 50%.
    const halfTranscriber: LocalAudioTranscriberFn = async () => {
      const heard: Array<[string, number, number]> = [
        ['A morte perdeu o trono', 8.0, 12.0],
        ['Jesus ressuscitou de novo', 14.0, 18.0],
        ['A pedra rolou e o Rei voltou', 20.0, 24.0],
      ]
      return {
        source: 'whisper',
        language: 'pt',
        modelUsed: 'small',
        detail: null,
        cues: heard.map(([text, start, end]) => ({ start, end, text })),
        words: heard.flatMap(([text, start, end]) => makeWordsFromSentence(text, start, end)),
      }
    }

    // A direção criativa é a etapa seguinte: chegar nela prova que o QC não travou a produção.
    let creativeDirectionReached = false
    const recordingCreativeService: CreativeConceptGenerator = {
      async generateResearchAndThreeConcepts() {
        creativeDirectionReached = true
        throw new Error('CREATIVE_STAGE_REACHED_IN_TEST')
      },
    }
    const orchestrator = new AiStudioProductionOrchestrator({
      executor: new AtlasToolsExecutor(),
      transcribeAudio: halfTranscriber,
      creativeConceptService: recordingCreativeService,
    })
    const created = await orchestrator.createProductionRun({
      ownerUserId: 'user-qc-gaps-test',
      projectName: 'Teste Ressalvas QC',
      audioFilePath: wavPath,
      officialLyrics: [
        'A morte perdeu o trono',
        'Jesus ressuscitou de novo',
        'A pedra rolou e o Rei voltou',
        'Gritamos juntos sem parar',
        'Coro da banda inteira agora',
        'Ninguém segura esse louvor',
      ].join('\n'),
      language: 'pt-BR',
    })

    const analyzed = await orchestrator.runMusicAnalysis(created.run.id, 'user-qc-gaps-test')
    expect(creativeDirectionReached).toBe(false)
    await orchestrator.confirmMusicStructure({
      runId: created.run.id,
      expectedRevision: analyzed.snapshot.musicStructureReview!.revision,
      edits: [],
    }, 'user-qc-gaps-test')
    await expect(orchestrator.generateCreativeConcepts(created.run.id, 'user-qc-gaps-test')).rejects.toThrow(/CREATIVE_STAGE_REACHED_IN_TEST/)
    expect(creativeDirectionReached).toBe(true)

    const snap = orchestrator.getWorkspaceSnapshot(created.run.id, 'user-qc-gaps-test')
    const qc = snap.track?.musicQualityReport
    expect(qc?.passed).toBe(false)
    expect(qc?.blocking).toBe(false)
    expect(isMusicQcBlocking(qc)).toBe(false)
    expect(qc?.summary).toMatch(/concluída com ressalvas/i)
    expect(snap.run.lastCheckpointStep).not.toBe('music_qc_failed')
    expect(snap.track?.cuts.length ?? 0).toBeGreaterThan(0)
    expect(snap.track?.captions.length ?? 0).toBe(3)
  })

  it('relatórios antigos sem o campo blocking são reavaliados: lacuna de legenda não bloqueia, timestamp quebrado bloqueia', () => {
    const gapIssue = { code: 'LOW_LYRICS_COVERAGE' as const, severity: 'error' as const, message: 'x' }
    expect(isMusicQcBlocking({ issues: [gapIssue], totalOfficialLines: 33, lyricsCoverageRatio: 0.52 })).toBe(false)
    expect(isMusicQcBlocking({ issues: [gapIssue], totalOfficialLines: 33, lyricsCoverageRatio: 0.1 })).toBe(true)
    expect(
      isMusicQcBlocking({
        issues: [{ code: 'NON_MONOTONIC_TIMESTAMPS', severity: 'error', message: 'x' }],
        totalOfficialLines: 33,
        lyricsCoverageRatio: 0.95,
      }),
    ).toBe(true)
  })

  it('classifica corretamente motores de vídeo (LipSync / Banda / B-roll) e não marca canto sem legenda como instrumental', () => {
    const plan = planNaturalMusicCuts({
      analysis: {
        duration: 40,
        sampleRate: 22050,
        energy: [],
        frameDuration: 0.046,
        // Pausa real 33.5..40s (o planejador não cria cortes < 5 s; uma pausa curta é absorvida pelo corte vizinho)
        silence: [{ start: 33.5, end: 40 }],
        onsets: [],
      },
      masterDurationSec: 40,
      // Apenas o trecho 16..26 tem legenda; 26..33 tem forte atividade vocal acústica (ex: vocalize/coro sem legenda)
      captions: [
        { start: 16.0, end: 20.5, text: 'A morte perdeu o trono' },
        { start: 20.8, end: 25.6, text: 'Jesus ressuscitou!' },
      ],
      acousticVocalRegions: [
        { startSec: 15.8, endSec: 25.8, vocalScore: 0.88 },
        { startSec: 26.2, endSec: 33.0, vocalScore: 0.82 },
      ],
    })

    expect(plan.cuts.length).toBeGreaterThanOrEqual(4)
    expect(plan.coverageGapSec).toBe(0)
    // Intro 0..~16s -> instrumental (banda)
    const intro = plan.cuts.find((c) => c.editStartSec < 2)
    expect(intro?.intervalClass).toBe('instrumental')
    expect(intro?.recommendedVideoEngine).toBe('comfy_ltx_band')

    // Canto legendado 16..25.6s -> vocal (LipSync)
    const sung = plan.cuts.find((c) => c.editStartSec >= 14 && c.editStartSec <= 18 && c.editEndSec >= 20)
    expect(sung?.intervalClass).toBe('lead_vocal')
    expect(sung?.requiresLipSync).toBe(true)
    expect(sung?.recommendedVideoEngine).toBe('comfy_ltx_lipsync')

    // Trecho 26..33s SEM legenda mas COM atividade vocal acústica forte (0.82) -> classificado como vocalização (NÃO instrumental!) com revisão humana sinalizada
    const acousticVocalCut = plan.cuts.find((c) => c.editStartSec < 31 && c.editEndSec > 28 && c.editStartSec >= 25)
    expect(acousticVocalCut?.intervalClass).toBe('vocalization')
    expect(acousticVocalCut?.needsHumanReview).toBe(true)
    expect(acousticVocalCut?.recommendedVideoEngine).toBe('comfy_ltx_band')

    // Pausa real 33.5..40s -> B-roll (google_flow_veo)
    const pauseCut = plan.cuts.find((c) => c.intervalClass === 'silence_ambience')
    expect(pauseCut?.recommendedVideoEngine).toBe('google_flow_veo')
  })

  it('remove tags inline [Spoken] e indicações cênicas entre parênteses sem descartar vocais cantados reais', () => {
    const rawLyrics = [
      '[Intro - Dark Stage, Crowd Murmuring]',
      '[Spoken - Announcer Voice, Echoing]',
      '[Spoken] Família, levanta!',
      '[Spoken] A noite de glória começou!',
      '(Guitar Solo)',
      '(Spoken - Whispering, Heavy Reverb)',
      '(Whispering) Antes de eu abrir a boca',
      '(Aleluia!)',
      'Santo é o Teu nome (Echoing)',
    ].join('\n')

    const parsed = parseSunoLyrics(rawLyrics)
    const vocalLines = parsed.filter((l) => !l.isInstrumentalMarker)

    expect(vocalLines.map((l) => l.text)).toEqual([
      'Família, levanta!',
      'A noite de glória começou!',
      'Antes de eu abrir a boca',
      '(Aleluia!)',
      'Santo é o Teu nome',
    ])
    expect(vocalLines[0]?.deliveryTags).toEqual(['Spoken'])
    expect(vocalLines[0]?.sectionTag).toBe('Spoken - Announcer Voice, Echoing')
    expect(vocalLines[2]?.deliveryTags).toEqual(['Whispering'])
    expect(vocalLines[4]?.deliveryTags).toEqual(['Echoing'])
    expect(stripInlineLyricTags('[Spoken] Família, levanta!')).toBe('Família, levanta!')
  })

  it('recupera abertura [Spoken - Announcer Voice, Echoing] com janela sem invadir o verso seguinte, mix bruto e vocabHint limpo', async () => {
    const wavPath = path.join(tmpDir, 'live_opening_spoken.wav')
    const captionsDir = path.join(tmpDir, '02_Legendas_spoken')
    writeTestWav(wavPath, 60.0)

    const officialLyrics = [
      '[Spoken - Announcer Voice, Echoing]',
      '[Spoken] Família, levanta!',
      '[Spoken] A noite de glória começou!',
      '[Verse 1]',
      'Antes de eu abrir a boca',
      'O céu já cantava o Teu nome',
      'Antes de eu dobrar o joelho',
      'Tu já eras digno de tudo',
      'Eu atravesso o escuro com a Tua luz',
      'Cada passo que eu dou é Tua mão me conduz',
      'Não trago nada além do que Tu me deste',
      'Mas trago o meu louvor e isso Tu mereces',
    ].join('\n')

    const repairCalls: Array<{
      startSec?: number | null
      endSec?: number | null
      vocalEnhance?: boolean
      vocabHint?: string | null
    }> = []

    const simulatedTranscriber: LocalAudioTranscriberFn = async (_audioPath, _outDir, options) => {
      if (options?.startSec == null) {
        // Passada 1 perde apenas a fala inicial com eco/plateia antes de 8.12s
        const baseCues = [
          { start: 8.12, end: 10.18, text: 'A noite de glória começou' },
          { start: 13.58, end: 15.78, text: 'Antes de eu abrir a boca' },
          { start: 15.8, end: 19.42, text: 'O céu já cantava o Teu nome' },
          { start: 19.5, end: 23.68, text: 'Antes de eu dobrar o joelho' },
          { start: 23.7, end: 26.06, text: 'Tu já eras digno de tudo' },
          { start: 28.0, end: 31.2, text: 'Eu atravesso o escuro com a Tua luz' },
          { start: 31.3, end: 34.5, text: 'Cada passo que eu dou é Tua mão me conduz' },
          { start: 34.6, end: 38.0, text: 'Não trago nada além do que Tu me deste' },
          { start: 38.2, end: 42.0, text: 'Mas trago o meu louvor e isso Tu mereces' },
        ]
        return {
          source: 'whisper',
          language: 'pt',
          modelUsed: options?.model || 'small',
          vocalEnhancementUsed: 'dsp_center_vocal',
          detail: null,
          cues: baseCues,
          words: baseCues.flatMap((c) => makeWordsFromSentence(c.text, c.start, c.end)),
        }
      }

      repairCalls.push({
        startSec: options.startSec,
        endSec: options.endSec,
        vocalEnhance: options.vocalEnhance,
        vocabHint: options.vocabHint,
      })

      // Recupera com precisão apenas quando usa mix bruto (sem máscara DSP) e janela sem invadir 8.12s
      if (options.vocalEnhance === false && (options.endSec ?? 99) <= 8.15) {
        return {
          source: 'whisper',
          language: 'pt',
          modelUsed: options.model || 'turbo',
          vocalEnhancementUsed: 'none',
          detail: null,
          cues: [{ start: 3.76, end: 6.1, text: 'Família, levanta!' }],
          words: makeWordsFromSentence('Família, levanta!', 3.76, 6.1),
        }
      }

      return {
        source: 'whisper',
        language: 'pt',
        modelUsed: options.model || 'turbo',
        vocalEnhancementUsed: 'dsp_center_vocal',
        detail: null,
        cues: [],
        words: [],
      }
    }

    const res = await runRobustMusicTranscriptionAndAlignment({
      projectId: 'project-spoken-recovery',
      trackId: 'track-spoken-recovery',
      audioPath: wavPath,
      captionsDir,
      workspaceRootDir: tmpDir,
      masterDurationSec: 60.0,
      officialLyrics,
      language: 'pt',
      transcribeAudio: simulatedTranscriber,
      cachedModelsOverride: ['small', 'turbo'],
      separateSources: async () => ({
        mode: 'mono_spectral_dsp',
        vocalStem: null,
        accompanimentStem: null,
        cacheHit: false,
        detail: 'test',
      }),
    })

    expect(repairCalls.length).toBeGreaterThanOrEqual(1)
    expect(repairCalls[0]?.vocalEnhance).toBe(false)
    expect(repairCalls[0]?.endSec).toBeLessThanOrEqual(8.12)
    expect(res.qualityReport.passed).toBe(true)
    expect(res.qualityReport.matchedLinesCount).toBe(10)
    expect(res.qualityReport.unmatchedLinesCount).toBe(0)
    // Legendas finais nunca vazam a tag literal "[Spoken]"
    expect(res.alignment.captions[0]?.text).toBe('Família, levanta!')
    expect(res.alignment.captions[1]?.text).toBe('A noite de glória começou!')
    expect(res.alignment.captions.every((c) => !c.text.includes('[Spoken]'))).toBe(true)
  })

  it('não bloqueia produção com 90%+ alinhado quando 1 única fala [Spoken] isolada na abertura foi omitida pelo áudio, mas segue bloqueando perdas maiores', () => {
    const officialLyrics = [
      '[Spoken - Announcer Voice, Echoing]',
      '[Spoken] Família, levanta!',
      '[Spoken] A noite de glória começou!',
      '[Verse 1]',
      'Antes de eu abrir a boca',
      'O céu já cantava o Teu nome',
      'Antes de eu dobrar o joelho',
      'Tu já eras digno de tudo',
      'Eu atravesso o escuro com a Tua luz',
      'Cada passo que eu dou é Tua mão me conduz',
      'Não trago nada além do que Tu me deste',
      'Mas trago o meu louvor e isso Tu mereces',
    ].join('\n')

    const heardLines = [
      { start: 8.12, end: 10.18, text: 'A noite de glória começou' },
      { start: 13.58, end: 15.78, text: 'Antes de eu abrir a boca' },
      { start: 15.8, end: 19.42, text: 'O céu já cantava o Teu nome' },
      { start: 19.5, end: 23.68, text: 'Antes de eu dobrar o joelho' },
      { start: 23.7, end: 26.06, text: 'Tu já eras digno de tudo' },
      { start: 28.0, end: 31.2, text: 'Eu atravesso o escuro com a Tua luz' },
      { start: 31.3, end: 34.5, text: 'Cada passo que eu dou é Tua mão me conduz' },
      { start: 34.6, end: 38.0, text: 'Não trago nada além do que Tu me deste' },
      { start: 38.2, end: 42.0, text: 'Mas trago o meu louvor e isso Tu mereces' },
    ]

    const alignment = alignLyricsToAudioCues({
      officialLyrics,
      recognizedCues: heardLines,
      recognizedWords: heardLines.flatMap((c) => makeWordsFromSentence(c.text, c.start, c.end)),
    })

    const qc = auditMusicAnalysisQuality({
      masterDurationSec: 60.0,
      officialLyrics,
      alignment,
      captions: alignment.captions,
      acousticVocalRegions: [
        { startSec: 2.9, endSec: 6.3, vocalScore: 0.65, hasWordlessVocal: true },
        { startSec: 8.0, endSec: 42.0, vocalScore: 0.85, hasWordlessVocal: false },
      ],
    })

    expect(qc.matchedLinesCount).toBe(9)
    expect(qc.totalOfficialLines).toBe(10)
    expect(qc.passed).toBe(true)
    const openingIssue = qc.issues.find((i) => i.code === 'MISSING_OPENING_LYRICS')
    expect(openingIssue?.severity).toBe('warning')
    // Ainda recomenda janela de tentativa para o pipeline tentar recuperar antes de aceitar o aviso
    expect(qc.recommendedRetryWindows.length).toBe(1)
    expect(qc.recommendedRetryWindows[0]?.endSec).toBeLessThanOrEqual(8.12)
    expect(qc.recommendedRetryWindows[0]?.preferRawMixFirst).toBe(true)
    expect(qc.recommendedRetryWindows[0]?.expectedLines).toEqual(['Família, levanta!'])
  })

  it('avança para a rodada 2 com vocabHint limpo (sem [Spoken]) mesmo quando a rodada 1 não encontra palavras novas', async () => {
    const wavPath = path.join(tmpDir, 'round2_fallback.wav')
    const captionsDir = path.join(tmpDir, '02_Legendas_r2')
    writeTestWav(wavPath, 60.0)

    const officialLyrics = [
      '[Verse 1]',
      '[Spoken] Família, levanta!',
      'A noite de glória começou!',
      'Antes de eu abrir a boca',
      'O céu já cantava o Teu nome',
      'Antes de eu dobrar o joelho',
      'Tu já eras digno de tudo',
    ].join('\n')

    const seenHints: Array<string | null | undefined> = []
    const simulatedTranscriber: LocalAudioTranscriberFn = async (_audioPath, _outDir, options) => {
      if (options?.startSec == null) {
        const baseCues = [
          { start: 8.12, end: 10.18, text: 'A noite de glória começou' },
          { start: 13.58, end: 15.78, text: 'Antes de eu abrir a boca' },
          { start: 15.8, end: 19.42, text: 'O céu já cantava o Teu nome' },
          { start: 19.5, end: 23.68, text: 'Antes de eu dobrar o joelho' },
          { start: 23.7, end: 26.06, text: 'Tu já eras digno de tudo' },
        ]
        return {
          source: 'whisper',
          language: 'pt',
          modelUsed: options?.model || 'small',
          vocalEnhancementUsed: 'dsp_center_vocal',
          detail: null,
          cues: baseCues,
          words: baseCues.flatMap((c) => makeWordsFromSentence(c.text, c.start, c.end)),
        }
      }

      seenHints.push(options.vocabHint)
      // Rodada 1 (sem vocabHint) falha; Rodada 2 (com vocabHint limpo) recupera!
      if (!options.vocabHint) {
        return {
          source: 'whisper',
          language: 'pt',
          modelUsed: options.model || 'turbo',
          vocalEnhancementUsed: 'none',
          detail: null,
          cues: [],
          words: [],
        }
      }
      return {
        source: 'whisper',
        language: 'pt',
        modelUsed: options.model || 'turbo',
        vocalEnhancementUsed: 'none',
        detail: null,
        cues: [{ start: 3.76, end: 6.1, text: 'Família, levanta!' }],
        words: makeWordsFromSentence('Família, levanta!', 3.76, 6.1),
      }
    }

    const res = await runRobustMusicTranscriptionAndAlignment({
      projectId: 'project-r2-hint',
      trackId: 'track-r2-hint',
      audioPath: wavPath,
      captionsDir,
      workspaceRootDir: tmpDir,
      masterDurationSec: 60.0,
      officialLyrics,
      language: 'pt',
      transcribeAudio: simulatedTranscriber,
      cachedModelsOverride: ['small', 'turbo'],
      separateSources: async () => ({
        mode: 'mono_spectral_dsp',
        vocalStem: null,
        accompanimentStem: null,
        cacheHit: false,
        detail: 'test',
      }),
    })

    expect(seenHints).toEqual([null, 'Família, levanta!'])
    expect(res.retryAttemptsExecuted).toBe(2)
    expect(res.qualityReport.passed).toBe(true)
    expect(res.qualityReport.matchedLinesCount).toBe(6)
    expect(res.alignment.captions[0]?.text).toBe('Família, levanta!')
  })

  it('entende coro/ad-lib entre parênteses na intro e verso colado após o fim físico do áudio sem emitir erros falsos', () => {
    const officialLyrics = [
      '[Intro - Deep Cello and Double Bass Drone, Low Male Choir Chanting]',
      '(Judá... Judá...)',
      '[Verse 1]',
      'Quando o deserto tenta calar a minha fé',
      'Eu ouço passos firmes vindo em minha direção',
      'Não é um sussurro fraco perdido no vento',
      'É o rugido santo que acalma o coração',
      '[Chorus 3 - Raw Gritty Belting, Full Male Choir Doubling]',
      'O Leão de Judá já venceu na cruz',
      'Toda treva cai diante da Sua luz',
      'Ele reina para sempre em glória e poder',
      'Raiz de',
    ].join('\n')

    const heardLines = [
      { start: 47.34, end: 51.8, text: 'Quando o deserto tenta calar a minha fé' },
      { start: 52.0, end: 56.9, text: 'Eu ouço passos firmes vindo em minha direção' },
      { start: 57.2, end: 61.8, text: 'Não é um sussurro fraco perdido no vento' },
      { start: 62.1, end: 67.4, text: 'É o rugido santo que acalma o coração' },
      { start: 215.2, end: 220.4, text: 'O Leão de Judá já venceu na cruz' },
      { start: 220.6, end: 225.7, text: 'Toda treva cai diante da Sua luz' },
      { start: 226.0, end: 231.06, text: 'Ele reina para sempre em glória e poder' },
    ]

    const alignment = alignLyricsToAudioCues({
      officialLyrics,
      recognizedCues: heardLines,
      recognizedWords: heardLines.flatMap((c) => makeWordsFromSentence(c.text, c.start, c.end)),
    })

    const qc = auditMusicAnalysisQuality({
      masterDurationSec: 231.16,
      officialLyrics,
      alignment,
      captions: alignment.captions,
      acousticVocalRegions: [
        { startSec: 47.2, endSec: 67.5, vocalScore: 0.9, hasWordlessVocal: false },
        { startSec: 215.0, endSec: 231.1, vocalScore: 0.92, hasWordlessVocal: false },
      ],
    })

    expect(qc.matchedLinesCount).toBe(7)
    expect(qc.totalOfficialLines).toBe(9)
    expect(qc.passed).toBe(true)
    expect(qc.issues.some((i) => i.code === 'MISSING_CLOSING_LYRICS')).toBe(false)
    expect(qc.issues.some((i) => i.code === 'LOW_LYRICS_COVERAGE')).toBe(false)
    expect(qc.recommendedRetryWindows).toHaveLength(1)
    expect(qc.recommendedRetryWindows[0]?.endSec).toBeLessThanOrEqual(47.34)
    expect(qc.recommendedRetryWindows[0]?.preferRawMixFirst).toBe(true)
    expect(qc.recommendedRetryWindows[0]?.expectedLines).toEqual(['(Judá... Judá...)'])
  })

  it('usa o áudio original (raw mix) na janela cirúrgica de coro grave na intro para recuperar versos atenuados pelo isolamento vocal', async () => {
    const wavPath = path.join(tmpDir, 'choir_raw_mix.wav')
    const captionsDir = path.join(tmpDir, '02_Legendas_choir')
    writeTestWav(wavPath, 75.0)

    const officialLyrics = [
      '[Intro - Low Male Choir Chanting]',
      '(Judá... Judá...)',
      '[Verse 1]',
      'Quando o deserto tenta calar a minha fé',
      'Eu ouço passos firmes vindo em minha direção',
      'Não é um sussurro fraco perdido no vento',
      'É o rugido santo que acalma o coração',
      'O Leão de Judá já venceu na cruz',
    ].join('\n')

    const seenRepairCalls: Array<{ audioPath: string; vocalEnhance: boolean | undefined; startSec: number | undefined }> = []
    const simulatedTranscriber: LocalAudioTranscriberFn = async (audioFilePath, _outDir, options) => {
      if (options?.startSec == null) {
        const baseCues = [
          { start: 18.0, end: 22.0, text: 'Quando o deserto tenta calar a minha fé' },
          { start: 22.4, end: 26.8, text: 'Eu ouço passos firmes vindo em minha direção' },
          { start: 27.1, end: 31.2, text: 'Não é um sussurro fraco perdido no vento' },
          { start: 31.5, end: 36.0, text: 'É o rugido santo que acalma o coração' },
          { start: 36.5, end: 41.2, text: 'O Leão de Judá já venceu na cruz' },
        ]
        return {
          source: 'whisper',
          language: 'pt',
          modelUsed: options?.model || 'small',
          vocalEnhancementUsed: 'dsp_center_vocal',
          detail: null,
          cues: baseCues,
          words: baseCues.flatMap((c) => makeWordsFromSentence(c.text, c.start, c.end)),
        }
      }

      seenRepairCalls.push({
        audioPath: audioFilePath,
        vocalEnhance: options.vocalEnhance,
        startSec: options.startSec,
      })

      // Somente recupera o coro quando transcrito sem máscara vocal (raw mix)
      if (options.vocalEnhance === false && audioFilePath === wavPath) {
        return {
          source: 'whisper',
          language: 'pt',
          modelUsed: options.model || 'turbo',
          vocalEnhancementUsed: 'none',
          detail: null,
          cues: [{ start: 6.2, end: 9.8, text: 'Judá Judá' }],
          words: makeWordsFromSentence('Judá Judá', 6.2, 9.8),
        }
      }
      return {
        source: 'whisper',
        language: 'pt',
        modelUsed: options.model || 'turbo',
        vocalEnhancementUsed: 'dsp_center_vocal',
        detail: null,
        cues: [],
        words: [],
      }
    }

    const res = await runRobustMusicTranscriptionAndAlignment({
      projectId: 'project-choir-raw',
      trackId: 'track-choir-raw',
      audioPath: wavPath,
      captionsDir,
      workspaceRootDir: tmpDir,
      masterDurationSec: 75.0,
      officialLyrics,
      language: 'pt',
      transcribeAudio: simulatedTranscriber,
      cachedModelsOverride: ['small', 'turbo'],
      separateSources: async () => ({
        mode: 'mono_spectral_dsp',
        vocalStem: null,
        accompanimentStem: null,
        cacheHit: false,
        detail: 'test',
      }),
    })

    expect(seenRepairCalls.length).toBeGreaterThanOrEqual(1)
    expect(seenRepairCalls[0]?.audioPath).toBe(wavPath)
    expect(seenRepairCalls[0]?.vocalEnhance).toBe(false)
    expect(res.qualityReport.passed).toBe(true)
    expect(res.qualityReport.matchedLinesCount).toBe(6)
    expect(res.qualityReport.unmatchedLinesCount).toBe(0)
    expect(res.qualityReport.issues).toHaveLength(0)
  })

  it('alinha stems Demucs em 44.1 kHz (14.7 kHz) contra master 48 kHz (16 kHz) sem deriva temporal', async () => {
    const { runAcousticAnalysis } = await import('../../../shared/musicIntelligence/acousticEngine')
    const { buildVocalAlignment } = await import('../../../shared/musicIntelligence/lyricAlignmentEngine')

    const durationSec = 60
    const masterSr = 16_000
    const demucsSr = 14_700 // 44100 / 3 (decimação inteira quando targetAnalysisSr = 16000)
    const masterLen = durationSec * masterSr
    const demucsLen = durationSec * demucsSr

    const mono = new Float32Array(masterLen)
    const vocalStem = new Float32Array(demucsLen)
    const accompStem = new Float32Array(demucsLen)

    for (let i = 0; i < masterLen; i += 1) {
      const t = i / masterSr
      const band = 0.08 * Math.sin(2 * Math.PI * 110 * t)
      const voice =
        t >= 22 && t <= 56
          ? 0.16 * Math.sin(2 * Math.PI * 260 * t) + 0.08 * Math.sin(2 * Math.PI * 520 * t)
          : 0
      mono[i] = band + voice
    }
    for (let i = 0; i < demucsLen; i += 1) {
      const t = i / demucsSr
      accompStem[i] = 0.08 * Math.sin(2 * Math.PI * 110 * t)
      vocalStem[i] =
        t >= 22 && t <= 56
          ? 0.16 * Math.sin(2 * Math.PI * 260 * t) + 0.08 * Math.sin(2 * Math.PI * 520 * t)
          : 0.002 * Math.sin(2 * Math.PI * 110 * t)
    }

    const snap = runAcousticAnalysis({
      pcm: {
        sampleRate: 48_000,
        channels: 2,
        totalSamplesPerChannel: durationSec * 48_000,
        mono,
        left: mono,
        right: mono,
        analysisSampleRate: masterSr,
        vocalStem,
        accompanimentStem: accompStem,
        stemSeparationMode: 'demucs_stems',
      },
      alignment: buildVocalAlignment({
        durationSec,
        sampleRate: 48_000,
        totalSamples: durationSec * 48_000,
        captions: [],
      }),
    })

    const vocalRegions = snap.regions.filter((r) => r.type === 'VOCAL')
    expect(vocalRegions.length).toBeGreaterThanOrEqual(1)
    // Sem deriva temporal (~8.1%): entrada vocal próxima de 22.0s e término próximo de 56.0s (não cortado em ~55s/zero!)
    expect(vocalRegions[0]!.startSec).toBeGreaterThanOrEqual(21.2)
    expect(vocalRegions[0]!.startSec).toBeLessThanOrEqual(22.8)
    expect(vocalRegions[vocalRegions.length - 1]!.endSec).toBeGreaterThanOrEqual(55.2)
    expect(vocalRegions[vocalRegions.length - 1]!.endSec).toBeLessThanOrEqual(56.8)
  })

  it('sem letra oficial, descarta alucinação do Whisper em silêncio Demucs e repara cirurgicamente abertura cantada perdida', async () => {
    const durationSec = 52
    const sr = 16_000
    const totalSamples = durationSec * sr
    const wavPath = path.join(tmpDir, 'sem-letra-abertura-perdida.wav')
    const captionsDir = path.join(tmpDir, '02_Legendas_sem_letra')

    // Cria WAV estéreo 16 kHz com intro instrumental (0..21.5s) e voz harmônica forte (21.5..46s)
    const dataSize = totalSamples * 4
    const header = Buffer.alloc(44)
    header.write('RIFF', 0)
    header.writeUInt32LE(36 + dataSize, 4)
    header.write('WAVE', 8)
    header.write('fmt ', 12)
    header.writeUInt32LE(16, 16)
    header.writeUInt16LE(1, 20)
    header.writeUInt16LE(2, 22)
    header.writeUInt32LE(sr, 24)
    header.writeUInt32LE(sr * 4, 28)
    header.writeUInt16LE(4, 32)
    header.writeUInt16LE(16, 34)
    header.write('data', 36)
    header.writeUInt32LE(dataSize, 40)
    const pcmBuf = Buffer.alloc(dataSize)
    const vocalStem = new Float32Array(totalSamples)
    const accompStem = new Float32Array(totalSamples)
    for (let i = 0; i < totalSamples; i += 1) {
      const t = i / sr
      const bandL = 0.08 * Math.sin(2 * Math.PI * 110 * t)
      const bandR = 0.08 * Math.sin(2 * Math.PI * 165 * t + 0.7)
      const voice =
        t >= 21.5 && t <= 46.0
          ? 0.18 * Math.sin(2 * Math.PI * 280 * t) + 0.09 * Math.sin(2 * Math.PI * 560 * t)
          : 0
      accompStem[i] = (bandL + bandR) * 0.5
      vocalStem[i] = voice + 0.002 * Math.sin(2 * Math.PI * 110 * t)
      const lVal = Math.max(-32767, Math.min(32767, Math.round((bandL + voice) * 32767)))
      const rVal = Math.max(-32767, Math.min(32767, Math.round((bandR + voice) * 32767)))
      pcmBuf.writeInt16LE(lVal, i * 4)
      pcmBuf.writeInt16LE(rVal, i * 4 + 2)
    }
    fs.writeFileSync(wavPath, Buffer.concat([header, pcmBuf]))

    const retryCalls: Array<{ language?: string | null; startSec?: number | null; endSec?: number | null }> = []
    const simulatedTranscriber: LocalAudioTranscriberFn = async (_audioPath, _outDir, options) => {
      if (options?.startSec == null) {
        // Passada 1 simula bug real: alucinação "Amém." em 9.04s e perda dos 10s iniciais cantados (21.5..31.4s)
        const cues = [
          { start: 9.04, end: 10.44, text: 'Amém.' },
          { start: 31.46, end: 39.6, text: 'As vezes só encosto a testa no volante desligado' },
          { start: 40.2, end: 46.0, text: 'Já tentei parecer forte pra ninguém notar o peso' },
        ]
        return {
          source: 'whisper',
          language: 'pt',
          modelUsed: options?.model || 'turbo',
          vocalEnhancementUsed: 'demucs',
          detail: null,
          cues,
          words: cues.flatMap((c) => makeWordsFromSentence(c.text, c.start, c.end)),
        }
      }

      retryCalls.push({
        language: options.language,
        startSec: options.startSec,
        endSec: options.endSec,
      })
      const recoveredCue = {
        start: 21.7,
        end: 30.88,
        text: 'Eu não tenho voz de anjo nem discurso decorado',
      }
      return {
        source: 'whisper',
        language: 'pt',
        modelUsed: options.model || 'turbo',
        vocalEnhancementUsed: 'demucs',
        detail: null,
        cues: [recoveredCue],
        words: makeWordsFromSentence(recoveredCue.text, recoveredCue.start, recoveredCue.end),
      }
    }

    const res = await runRobustMusicTranscriptionAndAlignment({
      projectId: 'project-no-lyrics',
      trackId: 'track-no-lyrics',
      audioPath: wavPath,
      captionsDir,
      workspaceRootDir: tmpDir,
      masterDurationSec: durationSec,
      officialLyrics: '',
      language: 'auto',
      transcribeAudio: simulatedTranscriber,
      cachedModelsOverride: ['turbo'],
      separateSources: async () => ({
        mode: 'demucs_stems',
        vocalStem,
        accompanimentStem: accompStem,
        cacheHit: true,
        detail: 'mock demucs stems',
      }),
    })

    // 1. Alucinação "Amém." em silêncio Demucs foi descartada antes do QC/cortes
    expect(res.cues.some((c) => /amém/i.test(c.text))).toBe(false)
    // 2. Reparo cirúrgico rodou automaticamente mesmo sem letra oficial, usando idioma detectado 'pt' e janela travada antes de 31.46s
    expect(retryCalls.length).toBeGreaterThanOrEqual(1)
    expect(retryCalls[0]?.language).toBe('pt')
    expect(retryCalls[0]?.startSec ?? 99).toBeLessThanOrEqual(22)
    expect(retryCalls[0]?.endSec ?? 99).toBeLessThanOrEqual(31.46)
    // 3. Abertura real recuperada e mesclada sem sobreposições
    expect(res.cues[0]?.text).toContain('Eu não tenho voz de anjo')
    expect(res.cues[0]?.start).toBeCloseTo(21.7, 1)
    expect(res.qualityReport.passed).toBe(true)

    // 4. Cortes naturais colocam 0..21.7s como instrumental e 21.7s+ como lead_vocal (LipSync)
    const cutPlan = planNaturalMusicCuts({
      analysis: {
        duration: durationSec,
        sampleRate: sr,
        energy: res.acousticSnapshot?.rmsEnvelope ?? [],
        frameDuration: res.acousticSnapshot?.frameDurationSec ?? 0.032,
        silence: (res.acousticSnapshot?.silences ?? []).map((s) => ({ start: s.startSec, end: s.endSec })),
        onsets: (res.acousticSnapshot?.onsets ?? []).map((o) => o.timeSec),
      },
      masterDurationSec: durationSec,
      captions: res.cues,
      alignedLines: res.alignment.lines,
      acousticVocalRegions: res.acousticVocalRegions,
      minCutSec: 3,
      targetCutSec: 7,
      maxCutSec: 8,
      cutDurationMode: 'custom',
      generationMarginSec: 0,
    })
    const introCuts = cutPlan.cuts.filter((c) => c.editEndSec <= 21.75)
    expect(introCuts.length).toBeGreaterThan(0)
    expect(introCuts.every((c) => !c.requiresLipSync)).toBe(true)
    const cutAt23s = cutPlan.cuts.find((c) => c.editStartSec <= 23.5 && c.editEndSec >= 23.5)
    expect(cutAt23s?.intervalClass).toBe('lead_vocal')
    expect(cutAt23s?.requiresLipSync).toBe(true)
    expect(cutAt23s?.editorialLyricExcerpt).toContain('Eu não tenho voz de anjo')
  })
})
