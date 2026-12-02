import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  buildFfmpegWhisperFilterGraph,
  computeWordEditStats,
  deriveAcousticInstrumentalRegions,
  escapeFfmpegFilterPath,
  evaluateTranscriptAgainstReference,
  inspectFfmpegWhisperSupport,
  normalizeLyricTokens,
  parseFfmpegWhisperNdjson,
} from './whisperFfmpeg8Poc'

describe('whisperFfmpeg8Poc — PoC isolada FFmpeg 8 + whisper.cpp', () => {
  it('escapa corretamente caminhos Windows/POSIX para uso dentro do filtro -af whisper', () => {
    const escaped = escapeFfmpegFilterPath('C:\\Projetos\\AtlasStudio-Whisper8-PoC\\models\\ggml-small-q5_1.bin')
    expect(escaped).toBe('C\\:/Projetos/AtlasStudio-Whisper8-PoC/models/ggml-small-q5_1.bin')
  })

  it('monta grafo -af whisper com CPU-only (use_gpu=0), idioma normalizado, VAD opcional e pré-filtro', () => {
    const graphBasic = buildFfmpegWhisperFilterGraph({
      modelPath: 'C:\\models\\ggml-base.bin',
      outputPath: 'C:\\out\\res.json',
      language: 'pt-BR',
      queueSec: 20,
      format: 'json',
      useGpu: false,
    })
    expect(graphBasic).toContain("model='C\\:/models/ggml-base.bin'")
    expect(graphBasic).toContain('language=pt')
    expect(graphBasic).toContain('queue=20')
    expect(graphBasic).toContain('use_gpu=0')
    expect(graphBasic).toContain("destination='C\\:/out/res.json'")
    expect(graphBasic).toContain('format=json')
    expect(graphBasic).not.toContain('vad_model=')

    const graphVad = buildFfmpegWhisperFilterGraph({
      modelPath: 'C:\\models\\ggml-small-q5_1.bin',
      outputPath: 'C:\\out\\res-vad.json',
      language: 'pt',
      queueSec: 20,
      vadModelPath: 'C:\\models\\ggml-silero-v5.1.2.bin',
      vadThreshold: 0.45,
      vadMinSpeechDurationSec: 0.15,
      vadMinSilenceDurationSec: 0.6,
      audioPreFilter: 'highpass=f=90,lowpass=f=7200',
      useGpu: false,
    })
    expect(graphVad.startsWith('highpass=f=90,lowpass=f=7200,whisper=')).toBe(true)
    expect(graphVad).toContain("vad_model='C\\:/models/ggml-silero-v5.1.2.bin'")
    expect(graphVad).toContain('vad_threshold=0.45')
    expect(graphVad).toContain('vad_min_speech_duration=0.15')
    expect(graphVad).toContain('vad_min_silence_duration=0.6')
  })

  it('faz parse de NDJSON do FFmpeg 8 preservando acentuação PT-BR e filtrando alucinações/loops', () => {
    const raw = [
      '{"start":0,"end":14900,"text":"[música]"}',
      '{"start":14932,"end":22500,"text":"Foi Teu sangue que nos trouxe perto"}',
      '{"start":22500,"end":27300,"text":"Foi Tua cruz que nos fez irmãos"}',
      '{"start":28000,"end":32000,"text":"Legendas pela comunidade Amara.org"}',
      '{"start":33000,"end":45000,"text":"oh oh oh oh oh oh oh oh oh oh oh oh"}',
      'linha-invalida-nao-json',
    ].join('\n')

    const parsed = parseFfmpegWhisperNdjson(raw)
    expect(parsed.rawSegments).toHaveLength(5)
    expect(parsed.malformedLineCount).toBe(1)
    expect(parsed.filteredJunkCount).toBe(3)
    expect(parsed.runawayLoopCount).toBe(1)
    expect(parsed.cues).toEqual([
      { start: 14.932, end: 22.5, text: 'Foi Teu sangue que nos trouxe perto' },
      { start: 22.5, end: 27.3, text: 'Foi Tua cruz que nos fez irmãos' },
    ])
  })

  it('calcula WER, palavras omitidas, palavras inventadas e regiões instrumentais com precisão', () => {
    const ref = normalizeLyricTokens('Foi Teu sangue que nos trouxe perto')
    const hyp = normalizeLyricTokens('Foi teu sangue que mostrou perto agora')
    const stats = computeWordEditStats(ref, hyp)
    expect(stats.exactMatches).toBe(5)
    expect(stats.substitutions).toBe(1) // nos->mostrou ou trouxe->mostrou
    expect(stats.deletions).toBe(1)
    expect(stats.insertions).toBe(1) // agora
    expect(stats.wer).toBeCloseTo(3 / 7, 3)

    const inst = deriveAcousticInstrumentalRegions(
      [
        { startSec: 15.0, endSec: 45.0, vocalScore: 0.85 },
        { startSec: 55.0, endSec: 80.0, vocalScore: 0.82 },
      ],
      100.0,
      3.0,
    )
    expect(inst).toEqual([
      { startSec: 0, endSec: 15 },
      { startSec: 45, endSec: 55 },
      { startSec: 80, endSec: 100 },
    ])
  })

  it('avalia transcrição contra letra oficial, atividade vocal acústica e referência temporal reaproveitando alinhador e QC do Atlas', () => {
    const lyrics = `[Intro]

[Chorus]
Foi Teu sangue que nos trouxe perto
Foi Tua cruz que nos fez irmãos`

    const acousticVocals = [{ startSec: 19.5, endSec: 27.5, vocalScore: 0.88 }]

    const refEval = evaluateTranscriptAgainstReference({
      engineLabel: 'faster-whisper',
      modelLabel: 'turbo',
      audioVariant: 'vocal_dsp',
      audioDurationSec: 40,
      officialLyrics: lyrics,
      recognizedCues: [
        { start: 19.56, end: 22.64, text: 'Foi Teu sangue que nos trouxe perto' },
        { start: 22.7, end: 27.3, text: 'Foi Tua cruz que nos fez irmãos' },
      ],
      recognizedWords: [
        { word: 'Foi', start: 19.56, end: 19.9, probability: 0.9 },
        { word: 'Teu', start: 19.9, end: 20.1, probability: 0.9 },
        { word: 'sangue', start: 20.1, end: 20.9, probability: 0.98 },
        { word: 'que', start: 20.9, end: 21.2, probability: 0.95 },
        { word: 'nos', start: 21.2, end: 21.7, probability: 0.97 },
        { word: 'trouxe', start: 21.7, end: 22.1, probability: 0.96 },
        { word: 'perto', start: 22.1, end: 22.64, probability: 0.99 },
        { word: 'Foi', start: 22.7, end: 23.6, probability: 0.9 },
        { word: 'Tua', start: 23.6, end: 24.0, probability: 0.91 },
        { word: 'cruz', start: 24.0, end: 24.8, probability: 0.98 },
        { word: 'que', start: 24.8, end: 25.1, probability: 0.95 },
        { word: 'nos', start: 25.1, end: 25.6, probability: 0.96 },
        { word: 'fez', start: 25.6, end: 26.2, probability: 0.94 },
        { word: 'irmãos', start: 26.2, end: 27.3, probability: 0.99 },
      ],
      wordTimingGranularity: 'dtw_word_level',
      acousticVocalRegions: acousticVocals,
      metrics: {
        elapsedMs: 12000,
        cpuTimeSec: 36,
        avgCpuUtilizationPct: 75,
        peakWorkingSetMB: 1200,
        avgWorkingSetMB: 1100,
        sampleCount: 40,
      },
    })

    expect(refEval.summary.alignmentMode).toBe('word_level')
    expect(refEval.summary.wer).toBe(0)
    expect(refEval.summary.lyricsCoverageRatio).toBe(1)
    expect(refEval.summary.vocalEntryErrorSec).toBeLessThan(0.2)
    expect(refEval.summary.spuriousCaptionInInstrumentalSec).toBe(0)

    const ffmpegEval = evaluateTranscriptAgainstReference({
      engineLabel: 'ffmpeg8-whisper',
      modelLabel: 'ggml-base',
      audioVariant: 'master',
      audioDurationSec: 40,
      officialLyrics: lyrics,
      recognizedCues: [
        { start: 14.93, end: 27.5, text: 'Foi teu sangue que nos trouxe perto Foi tua cruz que nos fez irmãos' },
      ],
      wordTimingGranularity: 'segment_only',
      filteredJunkSegmentsCount: 1,
      acousticVocalRegions: acousticVocals,
      referenceAlignedLines: refEval.alignment.lines,
      metrics: {
        elapsedMs: 5000,
        cpuTimeSec: 18,
        avgCpuUtilizationPct: 90,
        peakWorkingSetMB: 320,
        avgWorkingSetMB: 290,
        sampleCount: 20,
      },
    })

    expect(ffmpegEval.summary.alignmentMode).toBe('cue_level')
    expect(ffmpegEval.summary.hasWordTimestamps).toBe(false)
    expect(ffmpegEval.summary.spuriousCaptionInInstrumentalSec).toBeGreaterThan(4.0)
    expect(ffmpegEval.summary.phraseStartMaeSec).toBeGreaterThan(2.0)
    expect(ffmpegEval.srt).toContain('00:00:')
  })

  it('mantém o FFmpeg empacotado/produção intacto e reporta ausência de suporte para binário inexistente', async () => {
    const missing = await inspectFfmpegWhisperSupport('C:\\nao-existe\\ffmpeg.exe')
    expect(missing.exists).toBe(false)
    expect(missing.hasWhisperFilter).toBe(false)

    // Garante que o arquivo de produção ffmpeg.ts e transcribeLocal.ts não foram alterados para usar a PoC
    const prodFfmpeg = fs.readFileSync(path.resolve(__dirname, 'ffmpeg.ts'), 'utf8')
    const prodTranscribe = fs.readFileSync(
      path.resolve(__dirname, '..', 'shorts', 'transcribeLocal.ts'),
      'utf8',
    )
    expect(prodFfmpeg).not.toContain('whisperFfmpeg8Poc')
    expect(prodTranscribe).not.toContain('whisperFfmpeg8Poc')
  })
})
