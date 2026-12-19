import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { cutForScene, sceneNumberFromAsset } from '../../../shared/editor/syncToMusic'
import {
  alignAudioSegmentByVerifiedPeaks,
  refineOffsetNearApprox,
  scaleNumberedSegmentsToMusic,
} from '../../../shared/editor/audioAlign'
import {
  pickPreferredAudioPath,
  sceneNumberFromAudioFileName,
} from '../../../shared/editor/numberedAudio'
import type { EditorAsset } from '../../../shared/editor/types'
import type { MusicSegment } from '../../../shared/musicAnalysis'
import { probeAudioDuration } from '../audio/audioProbe'
import { runFfmpegResult } from '../audio/ffmpeg'
import { logger } from '../logging/logger'

const ALIGN_SAMPLE_RATE = 4000

export type EditorAudioAlignPlacement = {
  assetId: string
  start: number
  /** Duração do áudio do trecho na música — usada para cortar o excedente do vídeo. */
  duration: number
  score: number
  sceneNumber: number | null
  needlePath: string
}

export type EditorAudioAlignResult = {
  placements: EditorAudioAlignPlacement[]
  skipped: Array<{ assetId: string; reason: string }>
  musicAssetId: string
}

async function decodeMonoPcm(sourcePath: string, sampleRate = ALIGN_SAMPLE_RATE): Promise<Int16Array> {
  const resolved = path.resolve(sourcePath)
  if (!fs.existsSync(resolved)) throw new Error(`Arquivo não encontrado: ${resolved}`)
  const temp = path.join(os.tmpdir(), `atlas-align-${randomUUID()}.pcm`)
  try {
    await runFfmpegResult(
      [
        '-y',
        '-i',
        resolved,
        '-vn',
        '-ac',
        '1',
        '-ar',
        String(sampleRate),
        '-f',
        's16le',
        '-c:a',
        'pcm_s16le',
        temp,
      ],
      {
        timeoutMs: 5 * 60_000,
        timeoutMessage: 'O FFmpeg demorou demais para ler o áudio do alinhamento.',
        failMessage: 'Não foi possível ler o áudio para alinhar.',
      },
    )
    const buffer = fs.readFileSync(temp)
    const samples = new Int16Array(Math.floor(buffer.length / 2))
    for (let i = 0; i < samples.length; i += 1) {
      samples[i] = buffer.readInt16LE(i * 2)
    }
    return samples
  } finally {
    fs.rmSync(temp, { force: true })
  }
}

const musicPcmCache = new Map<string, { mtimeMs: number; pcm: Int16Array }>()

/**
 * Refina o início de UM trecho pelo áudio real (usado na entrada automática do vídeo no Editor).
 * Devolve null se não achar com confiança — aí vale o ponto original.
 */
export async function refineStartWithSegmentAudio(input: {
  musicPath: string
  segmentAudioPath: string
  approxStart?: number
  windowSeconds?: number
}): Promise<{ start: number; duration: number; deltaSeconds: number } | null> {
  try {
    const musicPath = path.resolve(input.musicPath)
    const mtimeMs = fs.statSync(musicPath).mtimeMs
    let cached = musicPcmCache.get(musicPath)
    if (!cached || cached.mtimeMs !== mtimeMs) {
      cached = { mtimeMs, pcm: await decodeMonoPcm(musicPath) }
      musicPcmCache.clear()
      musicPcmCache.set(musicPath, cached)
    }
    const needle = await decodeMonoPcm(input.segmentAudioPath)
    const refined = input.approxStart == null
      ? alignAudioSegmentByVerifiedPeaks({ haystack: cached.pcm, needle, sampleRate: ALIGN_SAMPLE_RATE })
      : refineOffsetNearApprox({
          haystack: cached.pcm, needle, sampleRate: ALIGN_SAMPLE_RATE,
          approxSeconds: input.approxStart, windowSeconds: input.windowSeconds ?? 3,
        })
    if (!refined.ok) {
      logger.info('editor.audio_align.refine_skipped', { reason: refined.reason })
      return null
    }
    const duration = needle.length / ALIGN_SAMPLE_RATE
    return {
      start: refined.offset,
      duration: Math.max(0.1, duration),
      deltaSeconds: refined.offset - (input.approxStart ?? refined.offset),
    }
  } catch (error) {
    logger.warn('editor.audio_align.refine_failed', {
      error: error instanceof Error ? error.message : String(error),
    })
    return null
  }
}
function listNumberedAudioInDir(dir: string, sceneNumber: number): string | null {
  if (!dir || !fs.existsSync(dir)) return null
  let entries: string[] = []
  try {
    entries = fs.readdirSync(dir)
  } catch {
    return null
  }
  const matches = entries
    .filter((entry) => sceneNumberFromAudioFileName(entry) === sceneNumber)
    .map((entry) => path.join(dir, entry))
  return pickPreferredAudioPath(matches)
}

/** Lista áudios de trecho na pasta (`1.mp3` ou `01 - Trecho 1.mp3`), ordenados. */
export function listNumberedAudioFiles(dir: string): Array<{ scene: number; path: string }> {
  if (!dir || !fs.existsSync(dir)) return []
  let entries: string[] = []
  try {
    entries = fs.readdirSync(dir)
  } catch {
    return []
  }
  const byScene = new Map<number, string[]>()
  for (const entry of entries) {
    const scene = sceneNumberFromAudioFileName(entry)
    if (scene == null) continue
    const list = byScene.get(scene) ?? []
    list.push(path.join(dir, entry))
    byScene.set(scene, list)
  }
  const unique: Array<{ scene: number; path: string }> = []
  for (const scene of [...byScene.keys()].sort((a, b) => a - b)) {
    const preferred = pickPreferredAudioPath(byScene.get(scene) ?? [])
    if (preferred) unique.push({ scene, path: preferred })
  }
  return unique
}

/**
 * Quando a pasta tem 1.mp3, 2.mp3… (cortes em sequência), monta starts/durações
 * encaixados na duração real da música — remove o padding que ia acumulando.
 */
export async function buildCumulativeStartsFromNumberedAudio(
  dir: string,
  musicPath: string,
): Promise<CumulativeMap | null> {
  const files = listNumberedAudioFiles(dir)
  if (files.length === 0) return null

  const segments: Array<{ scene: number; path: string; duration: number }> = []
  let expected = 1
  for (const file of files) {
    if (file.scene !== expected) {
      if (segments.length === 0 && file.scene > 1) return null
      break
    }
    const duration = await probeAudioDuration(file.path)
    if (duration == null || !(duration > 0)) return null
    segments.push({ scene: file.scene, path: file.path, duration })
    expected += 1
  }
  if (segments.length === 0) return null

  const musicDuration = await probeAudioDuration(musicPath)
  if (musicDuration == null || !(musicDuration > 0)) return null

  const scaled = scaleNumberedSegmentsToMusic({ segments, musicDuration })
  const rawDurations = new Map(segments.map((item) => [item.scene, item.duration]))
  const starts: CumulativeMap = new Map()
  for (const item of scaled) {
    starts.set(item.scene, {
      start: item.start,
      path: item.path,
      duration: item.duration,
      sourceDuration: rawDurations.get(item.scene) ?? item.duration,
    })
  }
  return starts.size > 0 ? starts : null
}

type CumulativeMap = Map<
  number,
  { start: number; path: string; duration: number; /** Duração real do N.mp3 (sem escala). */ sourceDuration?: number }
>

/** Pastas onde os N.mp3 dos cortes costumam estar (música, projeto, lipsync e pais). */
export function candidateSegmentAudioDirs(input: {
  musicAsset: Pick<EditorAsset, 'sourcePath'>
  videoAssets: Array<Pick<EditorAsset, 'sourcePath'>>
}): string[] {
  const dirs: string[] = []
  const musicDir = path.dirname(input.musicAsset.sourcePath)
  dirs.push(musicDir)
  dirs.push(path.join(musicDir, 'lipsync'))
  dirs.push(path.join(musicDir, 'video'))
  for (const video of input.videoAssets) {
    const videoDir = path.dirname(video.sourcePath)
    dirs.push(videoDir)
    dirs.push(path.dirname(videoDir))
    const base = path.basename(videoDir).toLowerCase()
    if (base === 'lipsync' || base === 'video') {
      dirs.push(path.dirname(videoDir))
    }
  }
  return [...new Set(dirs.map((dir) => path.resolve(dir)).filter(Boolean))]
}

/** Áudio do trecho N ao lado da música / do vídeo (1.mp3, 2.wav…). */
export function resolveSegmentAudioPath(input: {
  videoAsset: Pick<EditorAsset, 'name' | 'sourcePath'>
  musicAsset: Pick<EditorAsset, 'sourcePath'>
}): string | null {
  const scene = sceneNumberFromAsset(input.videoAsset)
  if (scene == null) return null
  const dirs = candidateSegmentAudioDirs({
    musicAsset: input.musicAsset,
    videoAssets: [input.videoAsset],
  })
  for (const dir of dirs) {
    const found = listNumberedAudioInDir(dir, scene)
    if (found) return found
  }
  return null
}

function pickMusicAsset(
  assets: EditorAsset[],
  timelineAudioAssetIds: string[],
  preferredMusicAssetId?: string | null,
): EditorAsset | null {
  const byId = new Map(assets.map((asset) => [asset.id, asset]))
  if (preferredMusicAssetId && timelineAudioAssetIds.includes(preferredMusicAssetId)) {
    const master = byId.get(preferredMusicAssetId)
    if (master?.kind === 'audio' && master.available !== false) return master
  }
  for (const id of timelineAudioAssetIds) {
    const asset = byId.get(id)
    if (asset && asset.kind === 'audio' && asset.available !== false) return asset
  }
  return null
}

/** Um corte/numeração só delimita a busca. O PCM precisa comprovar o ponto;
 * se a janela do corte estiver desatualizada, tenta buscar na música inteira.
 * Sem evidência não desloca vídeo nem apresenta sucesso falso. */
export async function resolveVideoAudioSync(
  input: { musicPath: string; sourcePaths: Array<string | null | undefined>; approxStart?: number; cutDuration?: number; windowSeconds?: number },
  refine: typeof refineStartWithSegmentAudio = refineStartWithSegmentAudio,
): Promise<{ start: number; duration: number; needlePath: string; score: number } | null> {
  for (const needlePath of [...new Set(input.sourcePaths.filter((item): item is string => !!item?.trim()))]) {
    let match = await refine({
      musicPath: input.musicPath, segmentAudioPath: needlePath,
      approxStart: input.approxStart, windowSeconds: input.windowSeconds ?? 3,
    })
    if (!match && input.approxStart != null) {
      match = await refine({ musicPath: input.musicPath, segmentAudioPath: needlePath })
    }
    if (!match) continue
    // Limita pelo corte apenas quando o início encontrado realmente corresponde ao corte.
    const matchesCut = input.approxStart != null && Math.abs(match.start - input.approxStart) <= 0.1
    const duration = matchesCut && input.cutDuration != null
      ? Math.min(match.duration, input.cutDuration) : match.duration
    return { start: match.start, duration, needlePath, score: 1 }
  }
  return null
}

async function resolveCumulativeMap(dirs: string[], musicPath: string): Promise<CumulativeMap | null> {
  for (const dir of dirs) {
    const cumulative = await buildCumulativeStartsFromNumberedAudio(dir, musicPath)
    if (cumulative) return cumulative
  }
  return null
}

/** Alinhamento manual usa a mesma confirmação PCM da entrada automática do LipSync. */
export async function alignEditorVideosToMusic(input: {
  assets: EditorAsset[]
  videoAssetIds: string[]
  timelineAudioAssetIds: string[]
  preferredMusicAssetId?: string | null
  cuts?: MusicSegment[]
  /** Histórico persistido do download, por ID do asset; não associa por nome. */
  jobSources?: Record<string, { sceneNumber: number; audioPath: string }>
}): Promise<EditorAudioAlignResult> {
  const music = pickMusicAsset(input.assets, input.timelineAudioAssetIds, input.preferredMusicAssetId)
  if (!music) throw new Error('Coloque a música principal na timeline para sincronizar os vídeos.')
  const videos = [...new Set(input.videoAssetIds)]
    .map(id => input.assets.find(asset => asset.id === id))
    .filter((asset): asset is EditorAsset => Boolean(asset && asset.kind === 'video'))
  if (!videos.length) return { placements: [], skipped: [], musicAssetId: music.id }
  const cuts = input.cuts ?? []
  // Numeração acumulada é apenas um ponto de busca para projetos legados sem corte.
  const cumulative = videos.some(video => {
    const scene = input.jobSources?.[video.id]?.sceneNumber ?? sceneNumberFromAsset(video)
    return scene != null && !cutForScene(cuts, scene)
  }) ? await resolveCumulativeMap(candidateSegmentAudioDirs({ musicAsset: music, videoAssets: videos }), music.sourcePath) : null
  const placements: EditorAudioAlignPlacement[] = []
  const skipped: EditorAudioAlignResult['skipped'] = []
  const musicDuration = (await probeAudioDuration(music.sourcePath)) ?? music.duration
  for (const video of videos) {
    const job = input.jobSources?.[video.id]
    const sceneNumber = job?.sceneNumber ?? sceneNumberFromAsset(video)
    const cut = sceneNumber != null ? cutForScene(cuts, sceneNumber) : null
    const entry = sceneNumber != null ? cumulative?.get(sceneNumber) : undefined
    const companion = resolveSegmentAudioPath({ videoAsset: video, musicAsset: music })
    const confirmed = await resolveVideoAudioSync({
      musicPath: music.sourcePath,
      // O áudio embutido prova a versão que de fato está no disco; o job preserva o áudio original.
      // Se há histórico, não substituir silenciosamente seu áudio por um corte numerado diferente.
      sourcePaths: [video.hasAudio ? video.sourcePath : null, job?.audioPath,
        ...(!job ? [companion, entry?.path] : [])],
      approxStart: cut?.start ?? entry?.start,
      cutDuration: cut ? cut.end - cut.start : undefined,
      windowSeconds: cut ? 3 : 10,
    })
    if (!confirmed) {
      skipped.push({ assetId: video.id, reason: 'Não foi possível confirmar o trecho pelo áudio; o vídeo não foi reposicionado.' })
      continue
    }
    const duration = Math.min(confirmed.duration, musicDuration - confirmed.start, video.duration)
    if (!(duration >= 0.1)) {
      skipped.push({ assetId: video.id, reason: 'Trecho fora da duração da música ou vídeo.' })
      continue
    }
    placements.push({ assetId: video.id, sceneNumber, ...confirmed, duration })
  }
  placements.sort((a,b) => a.start - b.start || (a.sceneNumber ?? 0) - (b.sceneNumber ?? 0))
  logger.info('editor.audio_align.done', { musicAssetId: music.id, placed: placements.length, skipped: skipped.length })
  return { placements, skipped, musicAssetId: music.id }
}
