import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { MusicCaption } from '../../../shared/musicAnalysis'
import { roundTime } from '../../../shared/audio/time'
import {
  alignLyricsToAudioCues,
  parseSunoLyrics,
  type AlignedLyricLine,
  type LyricAlignmentReport,
  type RecognizedAudioWord,
} from '../../../shared/aiStudio/lyricAlignment'
import {
  auditMusicAnalysisQuality,
  type IndependentVocalRegion,
  type MusicQualityControlReport,
} from '../../../shared/aiStudio/musicQualityControl'
import { buildSrt } from '../../../shared/shortsExport'

/**
 * Prova de conceito isolada de transcrição musical local utilizando o filtro nativo `whisper`
 * do FFmpeg 8 (baseado em whisper.cpp).
 *
 * Restrições estritas desta PoC:
 * - NÃO substitui o motor de produção (`transcribeLocal.ts` / `MusicAnalysisPipelineService.ts`).
 * - NÃO altera o FFmpeg global nem o `ffmpeg-static` empacotado.
 * - NÃO modifica o pipeline de exportação.
 * - Executa sempre em CPU (`use_gpu=0`) em binário isolado informado explicitamente.
 */

export interface FfmpegWhisperSupportInfo {
  binaryPath: string
  exists: boolean
  versionLine: string | null
  majorVersion: number | null
  hasWhisperFilter: boolean
  supportedOptions: string[]
  rawHelp: string
}

export interface FfmpegWhisperRunOptions {
  ffmpegBinaryPath: string
  audioPath: string
  modelPath: string
  outputPath: string
  language?: string | null
  queueSec?: number
  format?: 'json' | 'srt' | 'text'
  maxLen?: number
  vadModelPath?: string | null
  vadThreshold?: number
  vadMinSpeechDurationSec?: number
  vadMinSilenceDurationSec?: number
  /** Pré-filtro nativo opcional do FFmpeg antes do whisper (ex.: banda vocal). */
  audioPreFilter?: string | null
  /** Sempre CPU por padrão nesta PoC (use_gpu=0). */
  useGpu?: boolean
  /** Limite opcional de threads do FFmpeg. */
  threads?: number
  timeoutMs?: number
}

export interface FfmpegWhisperRawSegment {
  startMs: number
  endMs: number
  startSec: number
  endSec: number
  text: string
}

export interface ParsedFfmpegWhisperOutput {
  rawSegments: FfmpegWhisperRawSegment[]
  cues: MusicCaption[]
  filteredJunkCount: number
  runawayLoopCount: number
  rawWordCount: number
  cleanWordCount: number
  malformedLineCount: number
}

export interface ProcessResourceMetrics {
  elapsedMs: number
  cpuTimeSec: number | null
  avgCpuUtilizationPct: number | null
  peakWorkingSetMB: number | null
  avgWorkingSetMB: number | null
  sampleCount: number
}

export interface FfmpegWhisperRunResult {
  exitCode: number | null
  filterGraph: string
  outputPath: string
  parsed: ParsedFfmpegWhisperOutput
  metrics: ProcessResourceMetrics
  stderrTail: string
}

export interface TranscriptEvaluationMetrics {
  engineLabel: string
  modelLabel: string
  audioVariant: 'master' | 'vocal_dsp' | 'vocal_stem'
  audioDurationSec: number
  // 1. Precisão da transcrição (texto bruto vs letra oficial)
  officialWordCount: number
  recognizedWordCount: number
  wer: number
  rawWordRecall: number
  rawWordPrecision: number
  rawWordF1: number
  // 2. Palavras omitidas e inventadas
  omittedWordCount: number
  omittedWordRatio: number
  inventedWordCount: number
  inventedWordRatio: number
  filteredJunkSegmentsCount: number
  // 3. Qualidade do alinhamento e das legendas (reutilizando motor oficial do Atlas)
  alignmentMode: 'word_level' | 'cue_level'
  hasWordTimestamps: boolean
  wordTimingGranularity: 'dtw_word_level' | 'segment_only' | 'bpe_proportional_subword'
  totalOfficialLines: number
  matchedLinesCount: number
  unmatchedLinesCount: number
  lowConfidenceLinesCount: number
  lyricsCoverageRatio: number
  averageConfidence: number
  qcPassed: boolean
  qcScore: number
  qcErrorIssuesCount: number
  qcWarningIssuesCount: number
  uncaptionedVocalWindowsCount: number
  srtCueCount: number
  avgCueDurationSec: number
  maxCueDurationSec: number
  overlapCount: number
  readabilityCpsAvg: number
  // 4. Precisão temporal (entrada vocal, encerramento e erro vs referência)
  firstCaptionStartSec: number | null
  lastCaptionEndSec: number | null
  firstAcousticVocalSec: number | null
  lastAcousticVocalSec: number | null
  vocalEntryErrorSec: number | null
  endingErrorSec: number | null
  comparedLinesCount: number
  phraseStartMaeSec: number | null
  phraseEndMaeSec: number | null
  phraseStartMedianErrSec: number | null
  phraseStartP90ErrSec: number | null
  phraseStartMaxErrSec: number | null
  // 5. Identificação de pausas instrumentais
  acousticInstrumentalRegionsCount: number
  acousticInstrumentalTotalSec: number
  spuriousCaptionInInstrumentalSec: number
  instrumentalCleanRatio: number
  instrumentalPauseRecall: number
  // 6. Desempenho e recursos
  elapsedMs: number
  realTimeFactor: number
  peakWorkingSetMB: number | null
  avgWorkingSetMB: number | null
  cpuTimeSec: number | null
  avgCpuUtilizationPct: number | null
}

const HALLUCINATION_RE =
  /(amara\.org|legendas?\s+pel[ao]|subtitles?\s+by|thanks?\s+for\s+watching|obrigad[oa]\s+por\s+assistir|inscreva[-\s]?se|subscribe|www\.|transcri[cç][aã]o\s+e\s+pela\s+comunidade|letra\s+de\s+m[uú]sica\s+cantada)/i

const NON_LYRIC_EXACT = new Set([
  'musica',
  'música',
  'music',
  'instrumental',
  'aplausos',
  'applause',
  'silencio',
  'silêncio',
  'silence',
  'risos',
  'laughter',
  'legenda',
  'subtitle',
  'subtitles',
  'som',
  'canto',
  'singing',
])

export function normalizeLyricTokens(text: string): string[] {
  return String(text ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean)
}

function isJunkWhisperText(rawText: string): boolean {
  const raw = rawText.trim()
  if (!raw) return true
  if (HALLUCINATION_RE.test(raw)) return true
  if ((raw.startsWith('[') && raw.endsWith(']')) || (raw.startsWith('(') && raw.endsWith(')'))) {
    const inner = normalizeLyricTokens(raw.slice(1, -1))
    if (inner.length === 0 || inner.every((t) => NON_LYRIC_EXACT.has(t))) return true
  }
  const tokens = normalizeLyricTokens(raw)
  if (tokens.length === 0) return true
  if (tokens.every((t) => NON_LYRIC_EXACT.has(t))) return true
  return false
}

function isRunawayLoopText(rawText: string): boolean {
  const tokens = normalizeLyricTokens(rawText)
  if (tokens.length < 10) return false
  const unique = new Set(tokens)
  if (unique.size <= 2 && tokens.length >= 10) return true
  let maxRun = 1
  let cur = 1
  for (let i = 1; i < tokens.length; i += 1) {
    if (tokens[i] === tokens[i - 1]) {
      cur += 1
      if (cur > maxRun) maxRun = cur
    } else {
      cur = 1
    }
  }
  return maxRun >= 8
}

/**
 * Escapa caminhos Windows/POSIX para uso dentro de expressões `-af "whisper=..."` do FFmpeg.
 * No Windows, `C:\pasta\modelo.bin` precisa virar `C\:/pasta/modelo.bin` dentro de aspas simples.
 */
export function escapeFfmpegFilterPath(rawPath: string): string {
  const posix = path.resolve(rawPath).replace(/\\/g, '/')
  return posix.replace(/'/g, "\\'").replace(/:/g, '\\:')
}

/**
 * Constrói o grafo `-af` do filtro nativo `whisper` do FFmpeg 8 conforme documentação oficial
 * (`https://ffmpeg.org/ffmpeg-filters.html#whisper`).
 */
export function buildFfmpegWhisperFilterGraph(opts: {
  modelPath: string
  outputPath: string
  language?: string | null
  queueSec?: number
  format?: 'json' | 'srt' | 'text'
  maxLen?: number
  vadModelPath?: string | null
  vadThreshold?: number
  vadMinSpeechDurationSec?: number
  vadMinSilenceDurationSec?: number
  audioPreFilter?: string | null
  useGpu?: boolean
}): string {
  const parts: string[] = [`model='${escapeFfmpegFilterPath(opts.modelPath)}'`]
  const lang = (opts.language ?? 'auto').trim()
  if (lang) {
    const normalizedLang = lang.toLowerCase().startsWith('pt')
      ? 'pt'
      : lang.toLowerCase().startsWith('en')
        ? 'en'
        : lang.toLowerCase().startsWith('es')
          ? 'es'
          : lang
    parts.push(`language=${normalizedLang}`)
  }
  if (typeof opts.queueSec === 'number' && Number.isFinite(opts.queueSec) && opts.queueSec > 0) {
    parts.push(`queue=${opts.queueSec}`)
  }
  parts.push(`use_gpu=${opts.useGpu ? 1 : 0}`)
  parts.push(`destination='${escapeFfmpegFilterPath(opts.outputPath)}'`)
  parts.push(`format=${opts.format ?? 'json'}`)
  if (typeof opts.maxLen === 'number' && Number.isFinite(opts.maxLen) && opts.maxLen > 0) {
    parts.push(`max_len=${Math.floor(opts.maxLen)}`)
  }
  if (opts.vadModelPath?.trim()) {
    parts.push(`vad_model='${escapeFfmpegFilterPath(opts.vadModelPath)}'`)
    if (typeof opts.vadThreshold === 'number' && Number.isFinite(opts.vadThreshold)) {
      parts.push(`vad_threshold=${opts.vadThreshold}`)
    }
    if (
      typeof opts.vadMinSpeechDurationSec === 'number' &&
      Number.isFinite(opts.vadMinSpeechDurationSec)
    ) {
      parts.push(`vad_min_speech_duration=${opts.vadMinSpeechDurationSec}`)
    }
    if (
      typeof opts.vadMinSilenceDurationSec === 'number' &&
      Number.isFinite(opts.vadMinSilenceDurationSec)
    ) {
      parts.push(`vad_min_silence_duration=${opts.vadMinSilenceDurationSec}`)
    }
  }
  const whisperFilter = `whisper=${parts.join(':')}`
  const pre = opts.audioPreFilter?.trim()
  return pre ? `${pre},${whisperFilter}` : whisperFilter
}

/**
 * Faz parse do formato NDJSON emitido pelo filtro `whisper` do FFmpeg 8 (`format=json`),
 * onde cada linha contém `{"start":<ms>,"end":<ms>,"text":"..."}`.
 */
export function parseFfmpegWhisperNdjson(raw: string): ParsedFfmpegWhisperOutput {
  const lines = String(raw ?? '').split(/\r?\n/)
  const rawSegments: FfmpegWhisperRawSegment[] = []
  const cues: MusicCaption[] = []
  let filteredJunkCount = 0
  let runawayLoopCount = 0
  let rawWordCount = 0
  let cleanWordCount = 0
  let malformedLineCount = 0

  for (const line of lines) {
    const trimmed = line.trim()
    if (!trimmed) continue
    let parsed: Record<string, unknown>
    try {
      parsed = JSON.parse(trimmed) as Record<string, unknown>
    } catch {
      malformedLineCount += 1
      continue
    }
    const startMs = Number(parsed.start)
    const endMs = Number(parsed.end)
    const text = String(parsed.text ?? '').replace(/\s+/g, ' ').trim()
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || !text) {
      malformedLineCount += 1
      continue
    }
    const startSec = roundTime(Math.max(0, startMs / 1000), 3)
    const endSec = roundTime(Math.max(startSec, endMs / 1000), 3)
    rawSegments.push({ startMs, endMs, startSec, endSec, text })
    rawWordCount += normalizeLyricTokens(text).length

    if (isJunkWhisperText(text)) {
      filteredJunkCount += 1
      continue
    }
    if (isRunawayLoopText(text)) {
      runawayLoopCount += 1
      filteredJunkCount += 1
      continue
    }
    if (endSec <= startSec) {
      continue
    }
    const cleanTokens = normalizeLyricTokens(text)
    cleanWordCount += cleanTokens.length
    cues.push({ start: startSec, end: endSec, text })
  }

  cues.sort((a, b) => a.start - b.start || a.end - b.end)
  return {
    rawSegments,
    cues,
    filteredJunkCount,
    runawayLoopCount,
    rawWordCount,
    cleanWordCount,
    malformedLineCount,
  }
}

/**
 * Inspeciona um binário FFmpeg isolado quanto à versão e suporte real ao filtro `whisper`.
 */
export async function inspectFfmpegWhisperSupport(
  ffmpegBinaryPath: string,
): Promise<FfmpegWhisperSupportInfo> {
  if (!ffmpegBinaryPath || !fs.existsSync(ffmpegBinaryPath)) {
    return {
      binaryPath: ffmpegBinaryPath,
      exists: false,
      versionLine: null,
      majorVersion: null,
      hasWhisperFilter: false,
      supportedOptions: [],
      rawHelp: '',
    }
  }

  const runSimple = (args: string[]) =>
    new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve) => {
      const child = spawn(ffmpegBinaryPath, args, {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      })
      let stdout = ''
      let stderr = ''
      child.stdout?.on('data', (b: Buffer) => {
        stdout += b.toString('utf8')
      })
      child.stderr?.on('data', (b: Buffer) => {
        stderr += b.toString('utf8')
      })
      child.on('error', () => resolve({ code: 1, stdout, stderr }))
      child.on('close', (code) => resolve({ code, stdout, stderr }))
    })

  const ver = await runSimple(['-version'])
  const firstLine = (ver.stdout.split(/\r?\n/)[0] ?? '').trim() || null
  const majorMatch = firstLine?.match(/ffmpeg version\s+(?:n)?(\d+)\./i)
  const majorVersion = majorMatch ? Number(majorMatch[1]) : null

  const help = await runSimple(['-hide_banner', '-h', 'filter=whisper'])
  const rawHelp = `${help.stdout}\n${help.stderr}`.trim()
  const hasWhisperFilter =
    help.code === 0 && /Filter whisper/i.test(rawHelp) && !/Unknown filter/i.test(rawHelp)
  const supportedOptions: string[] = []
  if (hasWhisperFilter) {
    for (const line of rawHelp.split(/\r?\n/)) {
      const m = /^\s{2,4}([a-z_][a-z0-9_]*)\s+<[^>]+>/i.exec(line)
      if (m?.[1]) supportedOptions.push(m[1])
    }
  }

  return {
    binaryPath: ffmpegBinaryPath,
    exists: true,
    versionLine: firstLine,
    majorVersion,
    hasWhisperFilter,
    supportedOptions,
    rawHelp,
  }
}

/**
 * Executa um processo filho medindo tempo de relógio, CPU total (kernel+user) e pico real de RAM
 * (`PeakWorkingSet64`) via handle nativo do processo no Windows (sem interferir em outros processos).
 */
export async function runProcessWithResourceMetrics(
  command: string,
  args: string[],
  opts: { cwd?: string; timeoutMs?: number } = {},
): Promise<{
  code: number | null
  stdout: string
  stderr: string
  metrics: ProcessResourceMetrics
}> {
  const startedAt = Date.now()
  const timeoutMs = opts.timeoutMs ?? 20 * 60_000
  const logicalCpus = Math.max(1, os.cpus()?.length || 4)

  return new Promise((resolve) => {
    const child = spawn(command, args, {
      cwd: opts.cwd,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    })

    let stdout = ''
    let stderr = ''
    let settled = false
    let monitorStdout = ''

    const monitorChild =
      process.platform === 'win32' && child.pid
        ? spawn(
            'powershell.exe',
            [
              '-NoProfile',
              '-NonInteractive',
              '-WindowStyle',
              'Hidden',
              '-Command',
              `$ErrorActionPreference='SilentlyContinue'; try { $p = [System.Diagnostics.Process]::GetProcessById(${child.pid}); $peak = 0L; $sum = 0.0; $n = 0; $cpu = 0.0; while (-not $p.HasExited) { $p.Refresh(); if ($p.PeakWorkingSet64 -gt $peak) { $peak = $p.PeakWorkingSet64 }; if ($p.WorkingSet64 -gt $peak) { $peak = $p.WorkingSet64 }; $sum += $p.WorkingSet64; $n++; try { $c = $p.TotalProcessorTime.TotalSeconds; if ($c -gt $cpu) { $cpu = $c } } catch {}; Start-Sleep -Milliseconds 150 }; try { $p.Refresh(); if ($p.PeakWorkingSet64 -gt $peak) { $peak = $p.PeakWorkingSet64 }; $c = $p.TotalProcessorTime.TotalSeconds; if ($c -gt $cpu) { $cpu = $c } } catch {}; Write-Output (ConvertTo-Json @{ peakMB = [math]::Round($peak / 1MB, 2); avgMB = if ($n -gt 0) { [math]::Round(($sum / $n) / 1MB, 2) } else { $null }; cpuSec = [math]::Round($cpu, 3); samples = $n } -Compress) } catch { Write-Output '{}' }`,
            ],
            { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] },
          )
        : null

    const monitorDone = new Promise<void>((resMon) => {
      if (!monitorChild) {
        resMon()
        return
      }
      monitorChild.stdout?.on('data', (b: Buffer) => {
        monitorStdout += b.toString('utf8')
      })
      monitorChild.on('close', () => resMon())
      monitorChild.on('error', () => resMon())
    })

    const timer = setTimeout(() => {
      if (settled) return
      try {
        child.kill('SIGKILL')
      } catch {
        /* ignore */
      }
    }, timeoutMs)

    child.stdout?.on('data', (b: Buffer) => {
      stdout = (stdout + b.toString('utf8')).slice(-256 * 1024)
    })
    child.stderr?.on('data', (b: Buffer) => {
      stderr = (stderr + b.toString('utf8')).slice(-256 * 1024)
    })

    const finalize = async (code: number | null) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      const elapsedMs = Math.max(1, Date.now() - startedAt)
      await Promise.race([monitorDone, new Promise((r) => setTimeout(r, 2_000))])
      let peakWorkingSetMB: number | null = null
      let avgWorkingSetMB: number | null = null
      let cpuTimeSec: number | null = null
      let sampleCount = 0
      try {
        const lastLine = monitorStdout
          .trim()
          .split(/\r?\n/)
          .filter(Boolean)
          .pop()
        if (lastLine) {
          const parsed = JSON.parse(lastLine) as {
            peakMB?: number | null
            avgMB?: number | null
            cpuSec?: number | null
            samples?: number
          }
          if (typeof parsed.peakMB === 'number' && parsed.peakMB > 0) peakWorkingSetMB = parsed.peakMB
          if (typeof parsed.avgMB === 'number' && parsed.avgMB > 0) avgWorkingSetMB = parsed.avgMB
          if (typeof parsed.cpuSec === 'number' && parsed.cpuSec >= 0) cpuTimeSec = parsed.cpuSec
          if (typeof parsed.samples === 'number') sampleCount = parsed.samples
        }
      } catch {
        /* ignore parse error */
      }
      const avgCpuUtilizationPct =
        cpuTimeSec != null
          ? roundTime(Math.min(100, (cpuTimeSec / (elapsedMs / 1000) / logicalCpus) * 100), 1)
          : null

      resolve({
        code,
        stdout,
        stderr,
        metrics: {
          elapsedMs,
          cpuTimeSec,
          avgCpuUtilizationPct,
          peakWorkingSetMB,
          avgWorkingSetMB,
          sampleCount,
        },
      })
    }

    child.on('error', () => {
      void finalize(1)
    })
    child.on('close', (code) => {
      void finalize(code)
    })
  })
}

/**
 * Executa uma transcrição isolada usando o filtro `whisper` do FFmpeg 8 em CPU (`use_gpu=0`).
 */
export async function transcribeWithFfmpeg8Whisper(
  opts: FfmpegWhisperRunOptions,
): Promise<FfmpegWhisperRunResult> {
  fs.mkdirSync(path.dirname(opts.outputPath), { recursive: true })
  if (fs.existsSync(opts.outputPath)) {
    fs.rmSync(opts.outputPath, { force: true })
  }
  const filterGraph = buildFfmpegWhisperFilterGraph({
    modelPath: opts.modelPath,
    outputPath: opts.outputPath,
    language: opts.language ?? 'pt',
    queueSec: opts.queueSec ?? 15,
    format: opts.format ?? 'json',
    maxLen: opts.maxLen,
    vadModelPath: opts.vadModelPath ?? null,
    vadThreshold: opts.vadThreshold,
    vadMinSpeechDurationSec: opts.vadMinSpeechDurationSec,
    vadMinSilenceDurationSec: opts.vadMinSilenceDurationSec,
    audioPreFilter: opts.audioPreFilter ?? null,
    useGpu: opts.useGpu ?? false,
  })
  const args = ['-hide_banner', '-loglevel', 'warning', '-y']
  if (opts.threads && opts.threads > 0) {
    args.push('-threads', String(Math.floor(opts.threads)))
  }
  args.push('-i', opts.audioPath, '-vn', '-af', filterGraph, '-f', 'null', '-')

  const run = await runProcessWithResourceMetrics(opts.ffmpegBinaryPath, args, {
    timeoutMs: opts.timeoutMs ?? 20 * 60_000,
  })
  const rawContent = fs.existsSync(opts.outputPath) ? fs.readFileSync(opts.outputPath, 'utf8') : ''
  const parsed = parseFfmpegWhisperNdjson(rawContent)
  return {
    exitCode: run.code,
    filterGraph,
    outputPath: opts.outputPath,
    parsed,
    metrics: run.metrics,
    stderrTail: run.stderr.trim().slice(-800),
  }
}

/**
 * Calcula distância de edição em nível de palavra (Levenshtein clássico) para WER,
 * palavras omitidas (deleções + substituições) e palavras inventadas (inserções).
 */
export function computeWordEditStats(
  referenceTokens: string[],
  hypothesisTokens: string[],
): {
  wer: number
  substitutions: number
  deletions: number
  insertions: number
  exactMatches: number
  omittedCount: number
  inventedCount: number
  recall: number
  precision: number
  f1: number
} {
  const n = referenceTokens.length
  const m = hypothesisTokens.length
  if (n === 0 && m === 0) {
    return {
      wer: 0,
      substitutions: 0,
      deletions: 0,
      insertions: 0,
      exactMatches: 0,
      omittedCount: 0,
      inventedCount: 0,
      recall: 1,
      precision: 1,
      f1: 1,
    }
  }
  if (n === 0) {
    return {
      wer: 1,
      substitutions: 0,
      deletions: 0,
      insertions: m,
      exactMatches: 0,
      omittedCount: 0,
      inventedCount: m,
      recall: 0,
      precision: 0,
      f1: 0,
    }
  }

  const stride = m + 1
  const dp = new Int32Array((n + 1) * stride)
  const matches = new Int32Array((n + 1) * stride)
  // 0=match, 1=sub, 2=del, 3=ins
  const op = new Uint8Array((n + 1) * stride)

  for (let i = 1; i <= n; i += 1) {
    dp[i * stride] = i
    op[i * stride] = 2
  }
  for (let j = 1; j <= m; j += 1) {
    dp[j] = j
    op[j] = 3
  }

  for (let i = 1; i <= n; i += 1) {
    const refTok = referenceTokens[i - 1]!
    const row = i * stride
    const prev = (i - 1) * stride
    for (let j = 1; j <= m; j += 1) {
      const hypTok = hypothesisTokens[j - 1]!
      const isEq = refTok === hypTok
      let best = dp[prev + j - 1]! + (isEq ? 0 : 1)
      let bestMatches = matches[prev + j - 1]! + (isEq ? 1 : 0)
      let bestOp = isEq ? 0 : 1

      const delCost = dp[prev + j]! + 1
      const delMatches = matches[prev + j]!
      if (delCost < best || (delCost === best && delMatches > bestMatches)) {
        best = delCost
        bestMatches = delMatches
        bestOp = 2
      }
      const insCost = dp[row + j - 1]! + 1
      const insMatches = matches[row + j - 1]!
      if (insCost < best || (insCost === best && insMatches > bestMatches)) {
        best = insCost
        bestMatches = insMatches
        bestOp = 3
      }
      dp[row + j] = best
      matches[row + j] = bestMatches
      op[row + j] = bestOp
    }
  }

  let i = n
  let j = m
  let exactMatches = 0
  let substitutions = 0
  let deletions = 0
  let insertions = 0
  while (i > 0 || j > 0) {
    const code = op[i * stride + j]!
    if (i > 0 && j > 0 && (code === 0 || code === 1)) {
      if (code === 0) exactMatches += 1
      else substitutions += 1
      i -= 1
      j -= 1
    } else if (i > 0 && (j === 0 || code === 2)) {
      deletions += 1
      i -= 1
    } else {
      insertions += 1
      j -= 1
    }
  }

  const dist = substitutions + deletions + insertions
  const wer = roundTime(dist / Math.max(1, n), 4)
  const recall = roundTime(exactMatches / Math.max(1, n), 4)
  const precision = m > 0 ? roundTime(exactMatches / m, 4) : 0
  const f1 = recall + precision > 0 ? roundTime((2 * recall * precision) / (recall + precision), 4) : 0

  return {
    wer,
    substitutions,
    deletions,
    insertions,
    exactMatches,
    omittedCount: deletions + substitutions,
    inventedCount: insertions,
    recall,
    precision,
    f1,
  }
}

function overlapSeconds(aStart: number, aEnd: number, bStart: number, bEnd: number): number {
  return Math.max(0, Math.min(aEnd, bEnd) - Math.max(aStart, bStart))
}

function percentile(sortedAsc: number[], p: number): number | null {
  if (sortedAsc.length === 0) return null
  const idx = Math.min(sortedAsc.length - 1, Math.max(0, Math.floor((sortedAsc.length - 1) * p)))
  return roundTime(sortedAsc[idx]!, 3)
}

/**
 * Deriva regiões instrumentais puras (>= minGapSec) como complemento das regiões vocais acústicas.
 */
export function deriveAcousticInstrumentalRegions(
  acousticVocalRegions: IndependentVocalRegion[],
  durationSec: number,
  minGapSec = 3.0,
): Array<{ startSec: number; endSec: number }> {
  const vocals = [...acousticVocalRegions]
    .filter((r) => r.endSec > r.startSec && r.vocalScore >= 0.56)
    .sort((a, b) => a.startSec - b.startSec)
  const merged: Array<{ startSec: number; endSec: number }> = []
  for (const v of vocals) {
    const prev = merged[merged.length - 1]
    if (prev && v.startSec <= prev.endSec + 0.5) {
      prev.endSec = Math.max(prev.endSec, v.endSec)
    } else {
      merged.push({ startSec: Math.max(0, v.startSec), endSec: Math.min(durationSec, v.endSec) })
    }
  }

  const gaps: Array<{ startSec: number; endSec: number }> = []
  let cursor = 0
  for (const v of merged) {
    if (v.startSec - cursor >= minGapSec) {
      gaps.push({ startSec: roundTime(cursor, 3), endSec: roundTime(v.startSec, 3) })
    }
    cursor = Math.max(cursor, v.endSec)
  }
  if (durationSec - cursor >= minGapSec) {
    gaps.push({ startSec: roundTime(cursor, 3), endSec: roundTime(durationSec, 3) })
  }
  return gaps
}

/**
 * Avalia objetivamente uma transcrição contra a letra oficial, atividade vocal acústica
 * independente e (opcionalmente) uma linha do tempo de referência com timestamps de palavra,
 * reutilizando exatamente `alignLyricsToAudioCues`, `auditMusicAnalysisQuality` e `buildSrt`.
 */
export function evaluateTranscriptAgainstReference(input: {
  engineLabel: string
  modelLabel: string
  audioVariant: 'master' | 'vocal_dsp' | 'vocal_stem'
  audioDurationSec: number
  officialLyrics: string
  recognizedCues: MusicCaption[]
  recognizedWords?: RecognizedAudioWord[]
  wordTimingGranularity: 'dtw_word_level' | 'segment_only' | 'bpe_proportional_subword'
  filteredJunkSegmentsCount?: number
  acousticVocalRegions: IndependentVocalRegion[]
  referenceAlignedLines?: AlignedLyricLine[] | null
  metrics: ProcessResourceMetrics
}): {
  summary: TranscriptEvaluationMetrics
  alignment: LyricAlignmentReport
  qc: MusicQualityControlReport
  srt: string
} {
  const officialLines = parseSunoLyrics(input.officialLyrics).filter((l) => !l.isInstrumentalMarker)
  const officialTokens = normalizeLyricTokens(officialLines.map((l) => l.text).join(' '))
  const recognizedText =
    input.recognizedWords && input.recognizedWords.length > 0
      ? input.recognizedWords.map((w) => w.word).join(' ')
      : input.recognizedCues.map((c) => c.text).join(' ')
  const recognizedTokens = normalizeLyricTokens(recognizedText)
  const wordStats = computeWordEditStats(officialTokens, recognizedTokens)

  const alignment = alignLyricsToAudioCues({
    officialLyrics: input.officialLyrics,
    recognizedCues: input.recognizedCues,
    recognizedWords:
      input.recognizedWords && input.recognizedWords.length > 0 ? input.recognizedWords : undefined,
  })
  const finalCaptions = alignment.captions.length > 0 ? alignment.captions : input.recognizedCues
  const qc = auditMusicAnalysisQuality({
    masterDurationSec: input.audioDurationSec,
    officialLyrics: input.officialLyrics,
    alignment,
    captions: finalCaptions,
    acousticVocalRegions: input.acousticVocalRegions,
    modelUsed: `${input.engineLabel}:${input.modelLabel}`,
    vocalSeparationMode: input.audioVariant,
  })
  const srt = finalCaptions.length > 0 ? buildSrt(finalCaptions) : ''

  // Métricas de qualidade das legendas geradas
  let overlapCount = 0
  let durSum = 0
  let maxCueDurationSec = 0
  let cpsSum = 0
  let cpsCount = 0
  const sortedCaps = [...finalCaptions].sort((a, b) => a.start - b.start || a.end - b.end)
  for (let i = 0; i < sortedCaps.length; i += 1) {
    const c = sortedCaps[i]!
    const dur = Math.max(0.05, c.end - c.start)
    durSum += dur
    if (dur > maxCueDurationSec) maxCueDurationSec = dur
    if (c.text.trim().length > 0) {
      cpsSum += c.text.trim().length / dur
      cpsCount += 1
    }
    if (i > 0 && c.start < sortedCaps[i - 1]!.end - 0.08) {
      overlapCount += 1
    }
  }

  // Comparação temporal frase-a-frase contra a linha de referência (quando fornecida)
  const startErrs: number[] = []
  const endErrs: number[] = []
  if (input.referenceAlignedLines && input.referenceAlignedLines.length > 0) {
    const refByLine = new Map<number, AlignedLyricLine>()
    for (const rl of input.referenceAlignedLines) {
      if (rl.start != null && rl.end != null) refByLine.set(rl.lineNumber, rl)
    }
    for (const al of alignment.lines) {
      if (al.start == null || al.end == null) continue
      const ref = refByLine.get(al.lineNumber)
      if (!ref || ref.start == null || ref.end == null) continue
      startErrs.push(Math.abs(al.start - ref.start))
      endErrs.push(Math.abs(al.end - ref.end))
    }
  }
  const sortedStartErrs = [...startErrs].sort((a, b) => a - b)

  // Identificação de pausas instrumentais (>= 3.5s):
  // Quando existe linha de referência DTW verificada, usa as pausas reais entre versos cantados
  // (intro, solos/interlúdios e encerramento); caso contrário usa o complemento das regiões vocais acústicas.
  const instrumentalGaps =
    input.referenceAlignedLines && input.referenceAlignedLines.some((l) => l.start != null && l.end != null)
      ? (() => {
          const sung = input.referenceAlignedLines
            .filter((l) => l.start != null && l.end != null && l.end > l.start)
            .map((l) => ({ startSec: l.start!, endSec: l.end!, vocalScore: 0.95 }))
          return deriveAcousticInstrumentalRegions(sung, input.audioDurationSec, 3.5)
        })()
      : deriveAcousticInstrumentalRegions(
          input.acousticVocalRegions,
          input.audioDurationSec,
          3.0,
        )
  const acousticInstrumentalTotalSec = roundTime(
    instrumentalGaps.reduce((acc, g) => acc + (g.endSec - g.startSec), 0),
    2,
  )
  let spuriousCaptionInInstrumentalSec = 0
  let cleanGapsCount = 0
  for (const gap of instrumentalGaps) {
    let overlapInGap = 0
    for (const c of input.recognizedCues) {
      overlapInGap += overlapSeconds(gap.startSec, gap.endSec, c.start, c.end)
    }
    const capped = Math.min(gap.endSec - gap.startSec, overlapInGap)
    spuriousCaptionInInstrumentalSec += capped
    if (capped / Math.max(0.1, gap.endSec - gap.startSec) <= 0.3) {
      cleanGapsCount += 1
    }
  }
  spuriousCaptionInInstrumentalSec = roundTime(spuriousCaptionInInstrumentalSec, 2)
  const instrumentalCleanRatio =
    acousticInstrumentalTotalSec > 0
      ? roundTime(Math.max(0, 1 - spuriousCaptionInInstrumentalSec / acousticInstrumentalTotalSec), 4)
      : 1
  const instrumentalPauseRecall =
    instrumentalGaps.length > 0 ? roundTime(cleanGapsCount / instrumentalGaps.length, 4) : 1

  const vocalEntryErrorSec =
    qc.firstCaptionStartSec != null && qc.firstAcousticVocalSec != null
      ? roundTime(Math.abs(qc.firstCaptionStartSec - qc.firstAcousticVocalSec), 3)
      : null
  const endingErrorSec =
    qc.lastCaptionEndSec != null && qc.lastAcousticVocalSec != null
      ? roundTime(Math.abs(qc.lastCaptionEndSec - qc.lastAcousticVocalSec), 3)
      : null

  const summary: TranscriptEvaluationMetrics = {
    engineLabel: input.engineLabel,
    modelLabel: input.modelLabel,
    audioVariant: input.audioVariant,
    audioDurationSec: roundTime(input.audioDurationSec, 2),
    officialWordCount: officialTokens.length,
    recognizedWordCount: recognizedTokens.length,
    wer: wordStats.wer,
    rawWordRecall: wordStats.recall,
    rawWordPrecision: wordStats.precision,
    rawWordF1: wordStats.f1,
    omittedWordCount: wordStats.omittedCount,
    omittedWordRatio: roundTime(wordStats.omittedCount / Math.max(1, officialTokens.length), 4),
    inventedWordCount: wordStats.inventedCount,
    inventedWordRatio: roundTime(
      wordStats.inventedCount / Math.max(1, recognizedTokens.length),
      4,
    ),
    filteredJunkSegmentsCount: input.filteredJunkSegmentsCount ?? 0,
    alignmentMode: alignment.alignmentMode ?? 'cue_level',
    hasWordTimestamps: Boolean(input.recognizedWords && input.recognizedWords.length > 0),
    wordTimingGranularity: input.wordTimingGranularity,
    totalOfficialLines: qc.totalOfficialLines,
    matchedLinesCount: qc.matchedLinesCount,
    unmatchedLinesCount: qc.unmatchedLinesCount,
    lowConfidenceLinesCount: qc.lowConfidenceLinesCount,
    lyricsCoverageRatio: qc.lyricsCoverageRatio,
    averageConfidence: alignment.averageConfidence,
    qcPassed: qc.passed,
    qcScore: qc.score,
    qcErrorIssuesCount: qc.issues.filter((i) => i.severity === 'error').length,
    qcWarningIssuesCount: qc.issues.filter((i) => i.severity === 'warning').length,
    uncaptionedVocalWindowsCount: qc.uncaptionedVocalWindows.length,
    srtCueCount: sortedCaps.length,
    avgCueDurationSec: sortedCaps.length > 0 ? roundTime(durSum / sortedCaps.length, 2) : 0,
    maxCueDurationSec: roundTime(maxCueDurationSec, 2),
    overlapCount,
    readabilityCpsAvg: cpsCount > 0 ? roundTime(cpsSum / cpsCount, 1) : 0,
    firstCaptionStartSec: qc.firstCaptionStartSec,
    lastCaptionEndSec: qc.lastCaptionEndSec,
    firstAcousticVocalSec: qc.firstAcousticVocalSec,
    lastAcousticVocalSec: qc.lastAcousticVocalSec,
    vocalEntryErrorSec,
    endingErrorSec,
    comparedLinesCount: startErrs.length,
    phraseStartMaeSec:
      startErrs.length > 0
        ? roundTime(startErrs.reduce((a, b) => a + b, 0) / startErrs.length, 3)
        : null,
    phraseEndMaeSec:
      endErrs.length > 0
        ? roundTime(endErrs.reduce((a, b) => a + b, 0) / endErrs.length, 3)
        : null,
    phraseStartMedianErrSec: percentile(sortedStartErrs, 0.5),
    phraseStartP90ErrSec: percentile(sortedStartErrs, 0.9),
    phraseStartMaxErrSec:
      sortedStartErrs.length > 0 ? roundTime(sortedStartErrs[sortedStartErrs.length - 1]!, 3) : null,
    acousticInstrumentalRegionsCount: instrumentalGaps.length,
    acousticInstrumentalTotalSec,
    spuriousCaptionInInstrumentalSec,
    instrumentalCleanRatio,
    instrumentalPauseRecall,
    elapsedMs: input.metrics.elapsedMs,
    realTimeFactor: roundTime(
      input.metrics.elapsedMs / 1000 / Math.max(0.1, input.audioDurationSec),
      3,
    ),
    peakWorkingSetMB: input.metrics.peakWorkingSetMB,
    avgWorkingSetMB: input.metrics.avgWorkingSetMB,
    cpuTimeSec: input.metrics.cpuTimeSec,
    avgCpuUtilizationPct: input.metrics.avgCpuUtilizationPct,
  }

  return { summary, alignment, qc, srt }
}
