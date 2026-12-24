/**
 * Fase 7 — Serviço de Music Intelligence Avançada para o Diretor Criativo.
 *
 * Reaproveita o motor acústico real em TypeScript (`acousticEngine.ts`), legendas Whisper
 * já existentes (nunca retranscrevendo) e decodificação PCM via `ffmpeg-static` para
 * construir o `RichMusicalEditingMap` que orienta ritmo, atmosfera, pausas e clímax.
 */

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import {
  buildRichMusicalEditingMap,
  type RichMusicalEditingMap,
} from '../../../shared/creativeEngine/mediaAndMusicIntelligence'
import { runAcousticAnalysis, type AcousticAnalysisSnapshot } from '../../../shared/musicIntelligence/acousticEngine'
import type { VocalAlignmentResult } from '../../../shared/musicIntelligence/lyricAlignmentEngine'
import { strongBeatsOnTimeline, type BeatWindow } from '../../../shared/musicIntelligence/beatGrid'
import { runFfmpegResult } from '../audio/ffmpeg'
import { measureMusicBeats } from '../audio/musicBeats'

const ANALYSIS_SAMPLE_RATE = 16000

type AudioTimelineWindow = BeatWindow

async function decodeAudioToMonoFloat32(audioPath: string, window?: AudioTimelineWindow): Promise<{ mono: Float32Array; sampleRate: number }> {
  const tempRaw = path.join(os.tmpdir(), `atlas-music-intel-${randomUUID()}.f32`)
  try {
    await runFfmpegResult(
      [
        '-y',
        '-hide_banner',
        ...(window ? ['-ss', String(window.inPointSec), '-t', String(window.durationSec)] : []),
        '-i',
        path.resolve(audioPath),
        '-vn',
        ...(window && window.timelineStartSec > 0 ? ['-af', `adelay=${Math.round(window.timelineStartSec * 1000)}:all=1`] : []),
        '-ac',
        '1',
        '-ar',
        String(ANALYSIS_SAMPLE_RATE),
        '-f',
        'f32le',
        '-c:a',
        'pcm_f32le',
        tempRaw,
      ],
      { timeoutMs: 60_000, label: 'MusicIntel · Decode PCM' },
    )
    const buf = fs.readFileSync(tempRaw)
    const sampleCount = Math.floor(buf.byteLength / 4)
    const mono = new Float32Array(sampleCount)
    for (let i = 0; i < sampleCount; i += 1) {
      mono[i] = buf.readFloatLE(i * 4)
    }
    return { mono, sampleRate: ANALYSIS_SAMPLE_RATE }
  } finally {
    fs.rmSync(tempRaw, { force: true })
  }
}

function makeMinimalAlignmentFromCaptions(
  captions: Array<{ start: number; end: number; text: string }>,
  sampleRate: number,
): VocalAlignmentResult {
  const phrases = captions
    .filter((c) => c.end > c.start && c.text.trim())
    .map((c, idx) => ({
      id: `p-${idx + 1}`,
      text: c.text.trim(),
      recognizedText: c.text.trim(),
      sectionHint: null,
      startSec: c.start,
      endSec: c.end,
      startSample: Math.max(0, Math.round(c.start * sampleRate)),
      endSample: Math.max(0, Math.round(c.end * sampleRate)),
      confidence: 0.9,
      words: [],
      isVocalizationCue: false,
      divergentFromOfficial: false,
      divergenceReason: null,
    }))

  return {
    hasOfficialLyrics: phrases.length > 0,
    hasRecognizedCaptions: phrases.length > 0,
    hasWordTimestamps: false,
    phrases,
    words: [],
    alignedLines: [],
    divergences: [],
    structuralHintsFromLyrics: [],
    averageConfidence: phrases.length > 0 ? 0.9 : 0,
    lowConfidenceCount: 0,
    unmatchedOfficialLineCount: 0,
  }
}

export class MusicIntelligenceDirectorService {
  async analyzeAudioForDirection(input: {
    audioPath?: string | null
    audioWindow?: AudioTimelineWindow
    /** Onde a música está na timeline, só para posicionar as batidas; na falta, vale `audioWindow` ou o arquivo inteiro em 0 s. */
    beatWindows?: BeatWindow[]
    existingAcoustic?: AcousticAnalysisSnapshot | null
    durationSec: number
    estimatedBpm?: number | null
    musicalCuts?: Array<{ timeSec: number; label: string; kind: string }>
    captions?: Array<{ start: number; end: number; text: string }>
    genreHint?: string
  }): Promise<{ acoustic: AcousticAnalysisSnapshot | null; map: RichMusicalEditingMap }> {
    let acoustic: AcousticAnalysisSnapshot | null = input.existingAcoustic ?? null

    if (!acoustic && input.audioPath && fs.existsSync(input.audioPath)) {
      try {
        const decoded = await decodeAudioToMonoFloat32(input.audioPath, input.audioWindow)
        const alignment = makeMinimalAlignmentFromCaptions(input.captions ?? [], decoded.sampleRate)
        acoustic = runAcousticAnalysis({
          pcm: {
            sampleRate: decoded.sampleRate,
            channels: 1,
            totalSamplesPerChannel: decoded.mono.length,
            mono: decoded.mono,
            analysisSampleRate: decoded.sampleRate,
            stemSeparationMode: 'mono_spectral_dsp',
          },
          alignment,
        })
      } catch {
        acoustic = null
      }
    }

    const map = buildRichMusicalEditingMap({
      acoustic,
      durationSec: input.durationSec,
      estimatedBpm: input.estimatedBpm,
      musicalCuts: input.musicalCuts,
      captions: input.captions,
      genreHint: input.genreHint,
    })

    // Só os tempos fortes mudam de fonte: seções, energia, BPM e estilo continuam vindo do mapa acima. A grade do
    // `acousticEngine` desliza ao longo da música e fica como reserva quando não há batida clara ou a medição falha.
    if (acoustic && input.audioPath) {
      const grid = await measureMusicBeats(input.audioPath).catch(() => null)
      if (grid) {
        const windows = input.beatWindows?.length ? input.beatWindows
          : [input.audioWindow ?? { inPointSec: 0, durationSec: Number.POSITIVE_INFINITY, timelineStartSec: 0 }]
        map.downbeatTimesSec = strongBeatsOnTimeline(grid, windows)
      }
    }

    return { acoustic, map }
  }
}
