/**
 * Benchmark comparativo isolado (PoC): Faster Whisper (motor atual) vs FFmpeg 8 filtro `whisper` (whisper.cpp).
 *
 * Uso:
 *   node scripts/poc-whisper-ffmpeg8-benchmark.mjs
 *
 * Restrições:
 * - Usa SOMENTE cópias isoladas em `C:\Projetos\AtlasStudio-Whisper8-PoC\`.
 * - NÃO modifica produções existentes, NÃO altera FFmpeg global/empacotado, NÃO usa GPU nem APIs pagas.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const esbuild = require('esbuild')

const POC_ROOT = process.env.ATLAS_WHISPER8_POC_DIR || 'C:\\Projetos\\AtlasStudio-Whisper8-PoC'
const FFMPEG8_EXE =
  process.env.ATLAS_FFMPEG8_EXE ||
  path.join(POC_ROOT, 'runtime', 'ffmpeg-8.1.1', 'ffmpeg-8.1.1-full_build', 'bin', 'ffmpeg.exe')
const MODELS_DIR = path.join(POC_ROOT, 'models')
const CORPUS_DIR = path.join(POC_ROOT, 'corpus')
const RESULTS_DIR = path.join(POC_ROOT, 'results')
const PYTHON_EXE =
  process.env.ATLAS_PYTHON_EXE ||
  'C:\\Users\\Mathias e Josi\\AppData\\Local\\Programs\\Python\\Python312\\python.exe'

const FASTER_WHISPER_BENCH_PY = String.raw`
import json, os, re, sys, wave
import av, numpy as np

_av_open = av.open
def _open_audio(*args, **kwargs):
    kwargs.pop("metadata_errors", None)
    return _av_open(*args, **kwargs)
av.open = _open_audio

from faster_whisper import WhisperModel

cfg = json.load(open(sys.argv[1], "r", encoding="utf-8"))
audio_path = cfg["audioPath"]
json_path = cfg["jsonPath"]
model_name = cfg["model"]
language = cfg.get("language") or "pt"
vocal_enhance = bool(cfg.get("vocalEnhance", False))

HALLUCINATION_RE = re.compile(
    r"(amara\.org|legendas?\s+pel[ao]|subtitles?\s+by|thanks?\s+for\s+watching|"
    r"obrigad[oa]\s+por\s+assistir|inscreva[-\s]?se|subscribe|www\.|"
    r"transcri[cç][aã]o\s+e\s+pela\s+comunidade|letra\s+de\s+m[uú]sica\s+cantada)",
    re.IGNORECASE,
)
NON_LYRIC_EXACT = {"musica", "música", "music", "instrumental", "aplausos", "applause", "silencio", "silêncio", "silence", "risos", "laughter", "legenda", "subtitle", "subtitles"}
PUNCT = " .,!?:;()[]{}*-" + chr(34) + chr(39) + chr(0x266A) + chr(0x266B)

def folded_token(token):
    return token.lower().strip(PUNCT)

def is_junk(text):
    raw = (text or "").strip()
    if not raw or HALLUCINATION_RE.search(raw):
        return True
    folded = folded_token(raw)
    if not folded or folded in NON_LYRIC_EXACT:
        return True
    if raw.startswith("[") and raw.endswith("]"):
        return True
    if raw.startswith("(") and raw.endswith(")") and folded in NON_LYRIC_EXACT:
        return True
    return False

def is_runaway_loop(words):
    if len(words) < 10:
        return False
    tokens = [folded_token(getattr(w, "word", "") or "") for w in words]
    tokens = [t for t in tokens if t]
    if len(tokens) < 10:
        return False
    if len(set(tokens)) <= 2:
        return True
    max_run = 1
    cur = 1
    for i in range(1, len(tokens)):
        if tokens[i] == tokens[i - 1]:
            cur += 1
            if cur > max_run: max_run = cur
        else:
            cur = 1
    return max_run >= 8

def keep_word(word):
    token = (getattr(word, "word", "") or "").strip()
    if not token: return False
    folded = folded_token(token)
    if not folded or HALLUCINATION_RE.search(token) or folded in NON_LYRIC_EXACT:
        return False
    prob = getattr(word, "probability", None)
    if prob is not None and float(prob) < 0.015:
        return False
    return True

def trim_leading(words_list):
    out = []
    for idx, w in enumerate(words_list):
        start, end = float(w["start"]), float(w["end"])
        tok = folded_token(w["word"])
        prev_end = float(out[-1]["end"]) if out else -999.0
        if (idx == 0 or start - prev_end >= 0.75) and len(tok) <= 3 and (end - start) > 0.65:
            start = max(start, end - 0.38)
        if end > start:
            out.append({"word": w["word"], "start": round(start, 3), "end": round(end, 3), "probability": w["probability"]})
    return out

def phrase_cues(words_list):
    cues, group = [], []
    def flush():
        if not group: return
        text = " ".join(w["word"] for w in group).strip()
        start, end = float(group[0]["start"]), float(group[-1]["end"])
        group.clear()
        if text and not is_junk(text) and end > start:
            cues.append({"start": round(start, 3), "end": round(end, 3), "text": text})
    for w in words_list:
        if group and (float(w["start"]) - float(group[-1]["end"]) >= 0.55 or float(w["end"]) - float(group[0]["start"]) >= 8.5):
            flush()
        group.append(w)
        if w["word"].endswith((",", ".", "?", "!", ";", ":")) and len(group) >= 3:
            flush()
    flush()
    return cues

threads = max(4, os.cpu_count() or 4)
model = WhisperModel(model_name, device="cpu", compute_type="int8", cpu_threads=threads)
segments, info = model.transcribe(
    audio_path,
    beam_size=5,
    best_of=5,
    patience=1.0,
    temperature=(0.0, 0.2, 0.4, 0.6, 0.8),
    condition_on_previous_text=False,
    language=language,
    word_timestamps=True,
    no_speech_threshold=0.95,
    log_prob_threshold=-1.8,
    compression_ratio_threshold=3.5,
    vad_filter=False,
)
all_words, fallback_cues = [], []
filtered_junk = 0
for segment in segments:
    seg_text = " ".join((getattr(segment, "text", "") or "").split())
    if not seg_text or is_junk(seg_text):
        filtered_junk += 1
        continue
    raw_words = [w for w in (getattr(segment, "words", None) or []) if keep_word(w)]
    if raw_words and is_runaway_loop(raw_words):
        filtered_junk += 1
        continue
    if raw_words:
        for w in raw_words:
            ws, we = float(w.start), float(w.end)
            if we > ws:
                all_words.append({"word": (getattr(w, "word", "") or "").strip(), "start": round(ws, 3), "end": round(we, 3), "probability": round(float(getattr(w, "probability", 0.75) or 0.75), 3)})
    else:
        ss, se = float(segment.start), float(segment.end)
        if se > ss and (se - ss) <= 15.0:
            fallback_cues.append({"start": round(ss, 3), "end": round(se, 3), "text": seg_text})

all_words.sort(key=lambda x: (x["start"], x["end"]))
all_words = trim_leading(all_words)
cues = phrase_cues(all_words) if all_words else fallback_cues
with open(json_path, "w", encoding="utf-8") as fh:
    json.dump({"language": getattr(info, "language", None), "model": model_name, "filteredJunk": filtered_junk, "segments": cues, "words": all_words}, fh, ensure_ascii=False)
`

async function loadTsHelpers() {
  const bundleDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-w8-poc-bundle-'))
  const entryPath = path.join(bundleDir, 'entry.ts')
  const outPath = path.join(bundleDir, 'bundle.mjs')
  const root = process.cwd().replace(/\\/g, '/')
  fs.writeFileSync(
    entryPath,
    `
    export * from '${root}/src/main/services/audio/whisperFfmpeg8Poc.ts'
    export { runAcousticAnalysis } from '${root}/src/shared/musicIntelligence/acousticEngine.ts'
    export { buildVocalAlignment } from '${root}/src/shared/musicIntelligence/lyricAlignmentEngine.ts'
    export { decodeWavPcmStereoAndMono } from '${root}/src/main/services/musicIntelligence/AudioIngestionService.ts'
    `,
    'utf8',
  )
  await esbuild.build({
    entryPoints: [entryPath],
    outfile: outPath,
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node20',
    logLevel: 'silent',
    plugins: [
      {
        name: 'electron-shim',
        setup(build) {
          build.onResolve({ filter: /^electron$/ }, () => ({ path: 'electron', namespace: 'shim' }))
          build.onLoad({ filter: /.*/, namespace: 'shim' }, () => ({
            contents: `export const app = { isPackaged: false, getPath: () => process.cwd() }; export default { app };`,
          }))
        },
      },
    ],
  })
  const mod = await import(pathToFileURL(outPath).href)
  return { mod, cleanup: () => fs.rmSync(bundleDir, { recursive: true, force: true }) }
}

async function runFasterWhisperMeasured(helpers, opts) {
  fs.mkdirSync(path.dirname(opts.jsonPath), { recursive: true })
  const pyScript = path.join(path.dirname(opts.jsonPath), 'bench_fw.py')
  const cfgPath = path.join(path.dirname(opts.jsonPath), `${opts.tag}-cfg.json`)
  fs.writeFileSync(pyScript, FASTER_WHISPER_BENCH_PY.trimStart(), 'utf8')
  fs.writeFileSync(
    cfgPath,
    JSON.stringify({
      audioPath: opts.audioPath,
      jsonPath: opts.jsonPath,
      model: opts.model,
      language: 'pt',
      vocalEnhance: false,
    }),
    'utf8',
  )
  const run = await helpers.runProcessWithResourceMetrics(PYTHON_EXE, [pyScript, cfgPath], {
    timeoutMs: 25 * 60_000,
  })
  const payload = fs.existsSync(opts.jsonPath)
    ? JSON.parse(fs.readFileSync(opts.jsonPath, 'utf8'))
    : { segments: [], words: [], filteredJunk: 0 }
  return {
    exitCode: run.code,
    cues: payload.segments || [],
    words: payload.words || [],
    filteredJunkCount: Number(payload.filteredJunk || 0),
    metrics: run.metrics,
    stderrTail: run.stderr.trim().slice(-500),
  }
}

async function main() {
  fs.mkdirSync(RESULTS_DIR, { recursive: true })
  const { mod: helpers, cleanup } = await loadTsHelpers()
  try {
    const ffmpegInfo = await helpers.inspectFfmpegWhisperSupport(FFMPEG8_EXE)
    console.log('FFMPEG8_SUPPORT:', JSON.stringify({
      versionLine: ffmpegInfo.versionLine,
      majorVersion: ffmpegInfo.majorVersion,
      hasWhisperFilter: ffmpegInfo.hasWhisperFilter,
      supportedOptions: ffmpegInfo.supportedOptions,
    }))
    if (!ffmpegInfo.hasWhisperFilter) {
      throw new Error(`FFmpeg em ${FFMPEG8_EXE} não tem suporte ao filtro whisper`)
    }

    const songs = [
      { slug: 'o-muro-caiu', fullMatrix: true },
      { slug: 'belem-foi-so-o-comeco', fullMatrix: false },
      { slug: 'festa-no-ceu', fullMatrix: false },
    ]

    const allResults = []
    const songMetadata = {}
    const reportPath = path.join(RESULTS_DIR, 'benchmark-report.json')
    const saveReport = () => {
      fs.writeFileSync(
        reportPath,
        JSON.stringify(
          {
            generatedAt: new Date().toISOString(),
            host: {
              cpuModel: os.cpus()?.[0]?.model ?? 'unknown',
              logicalCpus: os.cpus()?.length ?? 0,
              totalRamGB: Math.round((os.totalmem() / 1024 ** 3) * 10) / 10,
            },
            ffmpeg8: {
              versionLine: ffmpegInfo.versionLine,
              majorVersion: ffmpegInfo.majorVersion,
              supportedOptions: ffmpegInfo.supportedOptions,
            },
            songs: songMetadata,
            results: allResults,
          },
          null,
          2,
        ),
        'utf8',
      )
    }

    for (const song of songs) {
      const songDir = path.join(CORPUS_DIR, song.slug)
      const meta = JSON.parse(fs.readFileSync(path.join(songDir, 'meta.json'), 'utf8'))
      const lyrics = fs.readFileSync(path.join(songDir, 'lyrics.txt'), 'utf8')
      const masterWav = path.join(songDir, 'master.wav')
      const vocalDspWav = path.join(songDir, 'vocal_dsp.wav')
      const songOutDir = path.join(RESULTS_DIR, song.slug)
      fs.mkdirSync(songOutDir, { recursive: true })

      // Detecção vocal acústica independente (mesma engine de produção do Atlas)
      const dec = helpers.decodeWavPcmStereoAndMono(fs.readFileSync(masterWav), 16000)
      const acoustic = helpers.runAcousticAnalysis({
        pcm: {
          sampleRate: dec.sampleRate,
          channels: dec.channels,
          totalSamplesPerChannel: dec.totalSamplesPerChannel,
          mono: dec.mono,
          left: dec.left,
          right: dec.right,
          analysisSampleRate: dec.analysisSampleRate,
          vocalStem: null,
          accompanimentStem: null,
          stemSeparationMode: dec.channels >= 2 ? 'stereo_spectral_dsp' : 'mono_spectral_dsp',
        },
        alignment: helpers.buildVocalAlignment({
          durationSec: meta.durationSec,
          sampleRate: dec.sampleRate,
          totalSamples: dec.totalSamplesPerChannel,
          captions: [],
        }),
      })
      const acousticVocalRegions = acoustic.regions
        .filter((r) => r.type === 'VOCAL' && r.endSec > r.startSec)
        .map((r) => ({
          startSec: r.startSec,
          endSec: r.endSec,
          vocalScore: r.vocalScore,
          bandScore: r.bandScore,
          subtype: r.subtype,
          hasWordlessVocal: r.hasWordlessVocal,
        }))

      songMetadata[song.slug] = {
        ...meta,
        estimatedBpm: acoustic.estimatedBpm,
        acousticVocalRegionsCount: acousticVocalRegions.length,
        firstAcousticVocalSec: acousticVocalRegions.find((r) => r.vocalScore >= 0.56)?.startSec ?? null,
      }
      console.log(`\n=== SONG: ${meta.name} (${meta.durationSec.toFixed(1)}s, BPM=${acoustic.estimatedBpm}, firstVocal=${songMetadata[song.slug].firstAcousticVocalSec}s) ===`)

      // 1. Referência temporal de alta precisão: faster-whisper turbo (CPU int8) em vocal_dsp
      console.log('  [RUN] faster-whisper | turbo | vocal_dsp (referência temporal DTW)...')
      const fwTurboRef = await runFasterWhisperMeasured(helpers, {
        audioPath: vocalDspWav,
        jsonPath: path.join(songOutDir, 'fw-turbo-vocal_dsp.json'),
        model: 'turbo',
        tag: 'fw-turbo-vocal_dsp',
      })
      const fwTurboEvalInit = helpers.evaluateTranscriptAgainstReference({
        engineLabel: 'faster-whisper',
        modelLabel: 'large-v3-turbo (int8)',
        audioVariant: 'vocal_dsp',
        audioDurationSec: meta.durationSec,
        officialLyrics: lyrics,
        recognizedCues: fwTurboRef.cues,
        recognizedWords: fwTurboRef.words,
        wordTimingGranularity: 'dtw_word_level',
        filteredJunkSegmentsCount: fwTurboRef.filteredJunkCount,
        acousticVocalRegions,
        referenceAlignedLines: null,
        metrics: fwTurboRef.metrics,
      })
      const refAlignedLines = fwTurboEvalInit.alignment.lines
      const fwTurboEval = helpers.evaluateTranscriptAgainstReference({
        engineLabel: 'faster-whisper',
        modelLabel: 'large-v3-turbo (int8)',
        audioVariant: 'vocal_dsp',
        audioDurationSec: meta.durationSec,
        officialLyrics: lyrics,
        recognizedCues: fwTurboRef.cues,
        recognizedWords: fwTurboRef.words,
        wordTimingGranularity: 'dtw_word_level',
        filteredJunkSegmentsCount: fwTurboRef.filteredJunkCount,
        acousticVocalRegions,
        referenceAlignedLines: refAlignedLines,
        metrics: fwTurboRef.metrics,
      })
      fs.writeFileSync(path.join(songOutDir, 'fw-turbo-vocal_dsp.srt'), fwTurboEval.srt, 'utf8')
      allResults.push({ song: song.slug, songName: meta.name, configId: 'fw-turbo-vocal_dsp', ...fwTurboEval.summary })
      saveReport()
      console.log(`    -> WER=${(fwTurboEval.summary.wer*100).toFixed(1)}% cov=${(fwTurboEval.summary.lyricsCoverageRatio*100).toFixed(0)}% qc=${fwTurboEval.summary.qcScore} instClean=${(fwTurboEval.summary.instrumentalCleanRatio*100).toFixed(0)}% time=${(fwTurboEval.summary.elapsedMs/1000).toFixed(1)}s ram=${fwTurboEval.summary.peakWorkingSetMB}MB cpu=${fwTurboEval.summary.avgCpuUtilizationPct}%`)

      const runs =
        song.slug === 'o-muro-caiu'
          ? [
              { kind: 'fw', id: 'fw-small-vocal_dsp', model: 'small', modelLabel: 'small (int8)', audioVariant: 'vocal_dsp', audioPath: vocalDspWav },
              { kind: 'fw', id: 'fw-small-master', model: 'small', modelLabel: 'small (int8)', audioVariant: 'master', audioPath: masterWav },
              { kind: 'ff8', id: 'ff8-base-q30-master', modelFile: 'ggml-base.bin', modelLabel: 'ggml-base (q30)', audioVariant: 'master', audioPath: masterWav, queueSec: 30, vad: false },
              { kind: 'ff8', id: 'ff8-base-q30-vocal_dsp', modelFile: 'ggml-base.bin', modelLabel: 'ggml-base (q30)', audioVariant: 'vocal_dsp', audioPath: vocalDspWav, queueSec: 30, vad: false },
              { kind: 'ff8', id: 'ff8-small-q5-q30-master', modelFile: 'ggml-small-q5_1.bin', modelLabel: 'ggml-small-q5_1 (q30)', audioVariant: 'master', audioPath: masterWav, queueSec: 30, vad: false },
              { kind: 'ff8', id: 'ff8-small-q5-q30-vocal_dsp', modelFile: 'ggml-small-q5_1.bin', modelLabel: 'ggml-small-q5_1 (q30)', audioVariant: 'vocal_dsp', audioPath: vocalDspWav, queueSec: 30, vad: false },
              { kind: 'ff8', id: 'ff8-small-q5-vad15-vocal_dsp', modelFile: 'ggml-small-q5_1.bin', modelLabel: 'ggml-small-q5_1 + SileroVAD(1.5s)', audioVariant: 'vocal_dsp', audioPath: vocalDspWav, queueSec: 30, vad: true, vadMinSilenceSec: 1.5 },
              { kind: 'ff8', id: 'ff8-turbo-q5-q30-vocal_dsp', modelFile: 'ggml-large-v3-turbo-q5_0.bin', modelLabel: 'ggml-large-v3-turbo-q5_0 (q30)', audioVariant: 'vocal_dsp', audioPath: vocalDspWav, queueSec: 30, vad: false },
              { kind: 'ff8', id: 'ff8-turbo-q5-ffbandpass-master', modelFile: 'ggml-large-v3-turbo-q5_0.bin', modelLabel: 'ggml-large-v3-turbo-q5_0 + FFmpegBandpass', audioVariant: 'master', audioPath: masterWav, queueSec: 30, vad: false, preFilter: 'pan=mono|c0=0.5*c0+0.5*c1,highpass=f=90,lowpass=f=7200' },
              // Reavalia execuções q20 já concluídas contra a referência DTW
              { kind: 'cached_ff8', id: 'ff8-base-master', ndjsonPath: path.join(songOutDir, 'ff8-base-master.ndjson'), modelLabel: 'ggml-base (q20)', audioVariant: 'master', cachedMetrics: { elapsedMs: 35900, peakWorkingSetMB: 344.78, avgWorkingSetMB: 320, cpuTimeSec: 57.422, avgCpuUtilizationPct: 40, sampleCount: 150 } },
              { kind: 'cached_ff8', id: 'ff8-medium-q5-vocal_dsp', ndjsonPath: path.join(songOutDir, 'ff8-medium-q5-vocal_dsp.ndjson'), modelLabel: 'ggml-medium-q5_0 (q20)', audioVariant: 'vocal_dsp', cachedMetrics: { elapsedMs: 425700, peakWorkingSetMB: 1163.87, avgWorkingSetMB: 1080, cpuTimeSec: null, avgCpuUtilizationPct: null, sampleCount: 0 } },
              { kind: 'cached_ff8', id: 'ff8-small-q5-vad-vocal_dsp', ndjsonPath: path.join(songOutDir, 'ff8-small-q5-vad-vocal_dsp.ndjson'), modelLabel: 'ggml-small-q5_1 + SileroVAD(0.5s)', audioVariant: 'vocal_dsp', cachedMetrics: { elapsedMs: 501600, peakWorkingSetMB: 515.79, avgWorkingSetMB: 490, cpuTimeSec: null, avgCpuUtilizationPct: null, sampleCount: 0 } },
            ]
          : song.slug === 'belem-foi-so-o-comeco'
            ? [
                { kind: 'fw', id: 'fw-small-vocal_dsp', model: 'small', modelLabel: 'small (int8)', audioVariant: 'vocal_dsp', audioPath: vocalDspWav },
                { kind: 'ff8', id: 'ff8-base-q30-vocal_dsp', modelFile: 'ggml-base.bin', modelLabel: 'ggml-base (q30)', audioVariant: 'vocal_dsp', audioPath: vocalDspWav, queueSec: 30, vad: false },
                { kind: 'ff8', id: 'ff8-small-q5-q30-master', modelFile: 'ggml-small-q5_1.bin', modelLabel: 'ggml-small-q5_1 (q30)', audioVariant: 'master', audioPath: masterWav, queueSec: 30, vad: false },
                { kind: 'ff8', id: 'ff8-small-q5-q30-vocal_dsp', modelFile: 'ggml-small-q5_1.bin', modelLabel: 'ggml-small-q5_1 (q30)', audioVariant: 'vocal_dsp', audioPath: vocalDspWav, queueSec: 30, vad: false },
                { kind: 'ff8', id: 'ff8-turbo-q5-q30-vocal_dsp', modelFile: 'ggml-large-v3-turbo-q5_0.bin', modelLabel: 'ggml-large-v3-turbo-q5_0 (q30)', audioVariant: 'vocal_dsp', audioPath: vocalDspWav, queueSec: 30, vad: false },
              ]
            : [
                { kind: 'fw', id: 'fw-small-vocal_dsp', model: 'small', modelLabel: 'small (int8)', audioVariant: 'vocal_dsp', audioPath: vocalDspWav },
                { kind: 'ff8', id: 'ff8-base-q30-vocal_dsp', modelFile: 'ggml-base.bin', modelLabel: 'ggml-base (q30)', audioVariant: 'vocal_dsp', audioPath: vocalDspWav, queueSec: 30, vad: false },
                { kind: 'ff8', id: 'ff8-small-q5-q30-master', modelFile: 'ggml-small-q5_1.bin', modelLabel: 'ggml-small-q5_1 (q30)', audioVariant: 'master', audioPath: masterWav, queueSec: 30, vad: false },
                { kind: 'ff8', id: 'ff8-small-q5-q30-vocal_dsp', modelFile: 'ggml-small-q5_1.bin', modelLabel: 'ggml-small-q5_1 (q30)', audioVariant: 'vocal_dsp', audioPath: vocalDspWav, queueSec: 30, vad: false },
                { kind: 'ff8', id: 'ff8-turbo-q5-q30-vocal_dsp', modelFile: 'ggml-large-v3-turbo-q5_0.bin', modelLabel: 'ggml-large-v3-turbo-q5_0 (q30)', audioVariant: 'vocal_dsp', audioPath: vocalDspWav, queueSec: 30, vad: false },
              ]

      for (const r of runs) {
        console.log(`  [RUN] ${r.id}...`)
        if (r.kind === 'cached_ff8') {
          if (!fs.existsSync(r.ndjsonPath)) continue
          const parsed = helpers.parseFfmpegWhisperNdjson(fs.readFileSync(r.ndjsonPath, 'utf8'))
          const ev = helpers.evaluateTranscriptAgainstReference({
            engineLabel: 'ffmpeg8-whisper',
            modelLabel: r.modelLabel,
            audioVariant: r.audioVariant,
            audioDurationSec: meta.durationSec,
            officialLyrics: lyrics,
            recognizedCues: parsed.cues,
            recognizedWords: undefined,
            wordTimingGranularity: 'segment_only',
            filteredJunkSegmentsCount: parsed.filteredJunkCount,
            acousticVocalRegions,
            referenceAlignedLines: refAlignedLines,
            metrics: r.cachedMetrics,
          })
          allResults.push({
            song: song.slug,
            songName: meta.name,
            configId: r.id,
            exitCode: 0,
            rawSegmentsCount: parsed.rawSegments.length,
            cleanCuesCount: parsed.cues.length,
            ...ev.summary,
          })
          saveReport()
          console.log(`    -> [cached] WER=${(ev.summary.wer*100).toFixed(1)}% cov=${(ev.summary.lyricsCoverageRatio*100).toFixed(0)}% qc=${ev.summary.qcScore} mae=${ev.summary.phraseStartMaeSec}s instClean=${(ev.summary.instrumentalCleanRatio*100).toFixed(0)}% time=${(ev.summary.elapsedMs/1000).toFixed(1)}s ram=${ev.summary.peakWorkingSetMB}MB`)
          continue
        }
        if (r.kind === 'fw') {
          const out = await runFasterWhisperMeasured(helpers, {
            audioPath: r.audioPath,
            jsonPath: path.join(songOutDir, `${r.id}.json`),
            model: r.model,
            tag: r.id,
          })
          const ev = helpers.evaluateTranscriptAgainstReference({
            engineLabel: 'faster-whisper',
            modelLabel: r.modelLabel,
            audioVariant: r.audioVariant,
            audioDurationSec: meta.durationSec,
            officialLyrics: lyrics,
            recognizedCues: out.cues,
            recognizedWords: out.words,
            wordTimingGranularity: 'dtw_word_level',
            filteredJunkSegmentsCount: out.filteredJunkCount,
            acousticVocalRegions,
            referenceAlignedLines: refAlignedLines,
            metrics: out.metrics,
          })
          fs.writeFileSync(path.join(songOutDir, `${r.id}.srt`), ev.srt, 'utf8')
          allResults.push({ song: song.slug, songName: meta.name, configId: r.id, ...ev.summary })
          saveReport()
          console.log(`    -> WER=${(ev.summary.wer*100).toFixed(1)}% cov=${(ev.summary.lyricsCoverageRatio*100).toFixed(0)}% qc=${ev.summary.qcScore} mae=${ev.summary.phraseStartMaeSec}s instClean=${(ev.summary.instrumentalCleanRatio*100).toFixed(0)}% time=${(ev.summary.elapsedMs/1000).toFixed(1)}s ram=${ev.summary.peakWorkingSetMB}MB cpu=${ev.summary.avgCpuUtilizationPct}%`)
        } else {
          const out = await helpers.transcribeWithFfmpeg8Whisper({
            ffmpegBinaryPath: FFMPEG8_EXE,
            audioPath: r.audioPath,
            modelPath: path.join(MODELS_DIR, r.modelFile),
            outputPath: path.join(songOutDir, `${r.id}.ndjson`),
            language: 'pt',
            queueSec: r.queueSec,
            format: 'json',
            vadModelPath: r.vad ? path.join(MODELS_DIR, 'ggml-silero-v5.1.2.bin') : null,
            vadThreshold: r.vad ? 0.4 : undefined,
            vadMinSpeechDurationSec: r.vad ? 0.15 : undefined,
            vadMinSilenceDurationSec: r.vad ? (r.vadMinSilenceSec ?? 0.5) : undefined,
            audioPreFilter: r.preFilter || null,
            useGpu: false,
          })
          const ev = helpers.evaluateTranscriptAgainstReference({
            engineLabel: 'ffmpeg8-whisper',
            modelLabel: r.modelLabel,
            audioVariant: r.audioVariant,
            audioDurationSec: meta.durationSec,
            officialLyrics: lyrics,
            recognizedCues: out.parsed.cues,
            recognizedWords: undefined,
            wordTimingGranularity: 'segment_only',
            filteredJunkSegmentsCount: out.parsed.filteredJunkCount,
            acousticVocalRegions,
            referenceAlignedLines: refAlignedLines,
            metrics: out.metrics,
          })
          fs.writeFileSync(path.join(songOutDir, `${r.id}.srt`), ev.srt, 'utf8')
          allResults.push({
            song: song.slug,
            songName: meta.name,
            configId: r.id,
            exitCode: out.exitCode,
            rawSegmentsCount: out.parsed.rawSegments.length,
            cleanCuesCount: out.parsed.cues.length,
            ...ev.summary,
          })
          saveReport()
          console.log(`    -> WER=${(ev.summary.wer*100).toFixed(1)}% cov=${(ev.summary.lyricsCoverageRatio*100).toFixed(0)}% qc=${ev.summary.qcScore} mae=${ev.summary.phraseStartMaeSec}s instClean=${(ev.summary.instrumentalCleanRatio*100).toFixed(0)}% time=${(ev.summary.elapsedMs/1000).toFixed(1)}s ram=${ev.summary.peakWorkingSetMB}MB cpu=${ev.summary.avgCpuUtilizationPct}%`)
        }
      }
    }

    saveReport()
    console.log(`\nREPORT_SAVED=${reportPath} (${allResults.length} runs)`)
  } finally {
    cleanup()
  }
}

main().catch((err) => {
  console.error('BENCHMARK_FATAL:', err)
  process.exit(1)
})
