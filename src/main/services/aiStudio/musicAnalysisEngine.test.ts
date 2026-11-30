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
import { alignLyricsToAudioCues, type RecognizedAudioWord } from '../../../shared/aiStudio/lyricAlignment'
import { auditMusicAnalysisQuality } from '../../../shared/aiStudio/musicQualityControl'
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

    // Trecho 26..33s SEM legenda mas COM atividade vocal acústica forte (0.82) -> NÃO pode ser classificado como instrumental!
    const acousticVocalCut = plan.cuts.find((c) => c.editStartSec < 31 && c.editEndSec > 28 && c.editStartSec >= 25)
    expect(acousticVocalCut?.intervalClass).toBe('lead_vocal')
    expect(acousticVocalCut?.recommendedVideoEngine).toBe('comfy_ltx_lipsync')

    // Pausa real 33.5..40s -> B-roll (google_flow_veo)
    const pauseCut = plan.cuts.find((c) => c.intervalClass === 'silence_ambience')
    expect(pauseCut?.recommendedVideoEngine).toBe('google_flow_veo')
  })
})
