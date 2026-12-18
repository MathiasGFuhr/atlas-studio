import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { cutForScene, sceneNumberFromAsset } from '../../../shared/editor/syncToMusic'
import {
  alignAudioSegment,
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
      ? alignAudioSegment({ haystack: cached.pcm, needle, sampleRate: ALIGN_SAMPLE_RATE })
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

function placementFromCut(input: {
  assetId: string
  sceneNumber: number
  cuts: MusicSegment[]
  needlePath: string
}): EditorAudioAlignPlacement | null {
  const cut = cutForScene(input.cuts, input.sceneNumber)
  if (!cut || !Number.isFinite(cut.start)) return null
  return {
    assetId: input.assetId,
    start: Math.max(0, cut.start),
    duration: Math.max(0.1, cut.end - cut.start),
    score: 1,
    sceneNumber: input.sceneNumber,
    needlePath: input.needlePath,
  }
}

async function resolveCumulativeMap(dirs: string[], musicPath: string): Promise<CumulativeMap | null> {
  for (const dir of dirs) {
    const cumulative = await buildCumulativeStartsFromNumberedAudio(dir, musicPath)
    if (cumulative) return cumulative
  }
  return null
}

/**
 * Para cada vídeo, posiciona no tempo certo da música:
 * 1) corte N da faixa vinculada (caminho confiável para vídeos do Lipsync);
 * 2) 1.mp3…N.mp3 em sequência (estimativa se não houver corte cadastrado);
 * 3) match PCM do áudio do trecho — se falhar e houver corte, usa o corte.
 */
export async function alignEditorVideosToMusic(input: {
  assets: EditorAsset[]
  videoAssetIds: string[]
  timelineAudioAssetIds: string[]
  preferredMusicAssetId?: string | null
  /** Cortes da faixa vinculada ao projeto do Editor (`Trecho N` → start/end). */
  cuts?: MusicSegment[]
}): Promise<EditorAudioAlignResult> {
  const music = pickMusicAsset(input.assets, input.timelineAudioAssetIds, input.preferredMusicAssetId)
  if (!music) {
    throw new Error('Coloque a música (áudio) na timeline para sincronizar os vídeos.')
  }

  const videos = input.videoAssetIds
    .map((id) => input.assets.find((asset) => asset.id === id))
    .filter((asset): asset is EditorAsset => Boolean(asset && asset.kind === 'video'))

  if (videos.length === 0) {
    return { placements: [], skipped: [], musicAssetId: music.id }
  }

  const cuts = Array.isArray(input.cuts) ? input.cuts : []
  const searchDirs = candidateSegmentAudioDirs({ musicAsset: music, videoAssets: videos })
  const cumulative = await resolveCumulativeMap(searchDirs, music.sourcePath)
  const placements: EditorAudioAlignPlacement[] = []
  const skipped: Array<{ assetId: string; reason: string }> = []

  const needPcm = videos.filter((video) => {
    const scene = sceneNumberFromAsset(video)
    if (cumulative && scene != null && cumulative.has(scene)) return false
    if (scene != null && cutForScene(cuts, scene)) return false
    return true
  })

  let haystack: Int16Array | null = null
  const pcmCache = new Map<string, Int16Array>()
  // A música é sempre decodificada: serve para achar o ponto real do áudio de cada trecho.
  if (needPcm.length > 0 || videos.some((video) => sceneNumberFromAsset(video) != null)) {
    try {
      haystack = await decodeMonoPcm(music.sourcePath)
    } catch (error) {
      if (needPcm.length > 0) throw error
      logger.warn('editor.audio_align.music_decode_failed', {
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }
  const pcmIds = new Set<string>()
  const numberedIds = new Set<string>()

  let mode: 'music-cuts' | 'pcm-match' | 'mixed' = 'pcm-match'
  let usedCuts = false
  let usedPcm = false

  for (const video of videos) {
    const sceneNumber = sceneNumberFromAsset(video)

    if (sceneNumber != null) {
      const fromCut = placementFromCut({
        assetId: video.id, sceneNumber, cuts,
        needlePath: resolveSegmentAudioPath({ videoAsset: video, musicAsset: music }) ?? music.sourcePath,
      })
      if (fromCut) {
        placements.push(fromCut)
        usedCuts = true
        continue
      }
    }

    if (cumulative && sceneNumber != null && cumulative.has(sceneNumber)) {
      const entry = cumulative.get(sceneNumber)!
      placements.push({
        assetId: video.id,
        start: entry.start,
        duration: entry.duration,
        score: 1,
        sceneNumber,
        needlePath: entry.path,
      })
      numberedIds.add(video.id)
      continue
    }

    const companion = resolveSegmentAudioPath({ videoAsset: video, musicAsset: music })
    const needlePath = companion || video.sourcePath
    try {
      if (!haystack) throw new Error('Música não decodificada para alinhamento.')
      let needle = pcmCache.get(needlePath)
      if (!needle) {
        needle = await decodeMonoPcm(needlePath)
        pcmCache.set(needlePath, needle)
      }
      const aligned = alignAudioSegment({
        haystack,
        needle,
        sampleRate: ALIGN_SAMPLE_RATE,
      })
      if (!aligned.ok) {
        if (sceneNumber != null) {
          const fromCut = placementFromCut({
            assetId: video.id,
            sceneNumber,
            cuts,
            needlePath: music.sourcePath,
          })
          if (fromCut) {
            placements.push(fromCut)
            usedCuts = true
            continue
          }
        }
        skipped.push({ assetId: video.id, reason: aligned.reason })
        continue
      }
      const needleDuration = needle.length / ALIGN_SAMPLE_RATE
      placements.push({
        assetId: video.id,
        start: aligned.offset,
        duration: Math.max(0.1, needleDuration),
        score: aligned.score,
        sceneNumber,
        needlePath,
      })
      usedPcm = true
      pcmIds.add(video.id)
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      if (sceneNumber != null) {
        const fromCut = placementFromCut({
          assetId: video.id,
          sceneNumber,
          cuts,
          needlePath: music.sourcePath,
        })
        if (fromCut) {
          placements.push(fromCut)
          usedCuts = true
          continue
        }
      }
      logger.warn('editor.audio_align.failed', { assetId: video.id, needlePath, error: reason })
      skipped.push({ assetId: video.id, reason })
    }
  }

  // Refina cada posição pelo ÁUDIO REAL do trecho (o mesmo que está no vídeo de lipsync):
  // corte/soma de mp3 podem estar deslocados; a correlação com a música é o ponto exato.
  const refinedIds = new Set<string>()
  if (haystack) {
    for (let index = 0; index < placements.length; index += 1) {
      const placement = placements[index]
      if (pcmIds.has(placement.assetId)) continue
      const video = videos.find((item) => item.id === placement.assetId)
      if (!video) continue
      const entry = placement.sceneNumber != null ? cumulative?.get(placement.sceneNumber) : undefined
      const needlePaths = [...new Set([
        video.hasAudio ? video.sourcePath : null,
        resolveSegmentAudioPath({ videoAsset: video, musicAsset: music }), entry?.path,
      ].filter((item): item is string => !!item))]
      for (const needlePath of needlePaths) {
        try {
          let needle = pcmCache.get(needlePath)
          if (!needle) {
            needle = await decodeMonoPcm(needlePath)
            pcmCache.set(needlePath, needle)
          }
          const nearby = refineOffsetNearApprox({
            haystack,
            needle,
            sampleRate: ALIGN_SAMPLE_RATE,
            approxSeconds: placement.start,
            windowSeconds: numberedIds.has(placement.assetId) ? 10 : 3,
          })
          const refined = !nearby.ok && numberedIds.has(placement.assetId)
            ? alignAudioSegment({ haystack, needle, sampleRate: ALIGN_SAMPLE_RATE })
            : nearby
          if (!refined.ok) {
            logger.info('editor.audio_align.refine_skipped', {
              scene: placement.sceneNumber,
              reason: refined.reason,
            })
            continue
          }
          const audioDuration = needle.length / ALIGN_SAMPLE_RATE
          logger.info('editor.audio_align.refined', {
            scene: placement.sceneNumber,
            from: placement.start,
            to: refined.offset,
            deltaSeconds: refined.offset - placement.start,
            envelopeScore: 'envelopeScore' in refined ? refined.envelopeScore : refined.score,
            pcmScore: 'pcmScore' in refined ? refined.pcmScore : refined.score,
          })
          placements[index] = {
            ...placement,
            start: refined.offset,
            duration: Math.max(0.1, numberedIds.has(placement.assetId) ? audioDuration : Math.min(placement.duration, audioDuration)),
            score: 'envelopeScore' in refined ? refined.envelopeScore : refined.score,
            needlePath,
          }
          refinedIds.add(placement.assetId)
          break
        } catch (error) {
          logger.warn('editor.audio_align.refine_failed', {
            scene: placement.sceneNumber,
            error: error instanceof Error ? error.message : String(error),
          })
        }
      }
    }
  }
  // A soma de arquivos é só uma estimativa. Sem corte cadastrado ou confirmação
  // PCM, não apresentar um trecho possivelmente deslocado como sincronizado.
  for (let index = placements.length - 1; index >= 0; index--) {
    const item = placements[index]
    if (numberedIds.has(item.assetId) && !refinedIds.has(item.assetId)) {
      skipped.push({ assetId: item.assetId, reason: 'Não foi possível confirmar o trecho pelo áudio; confira os cortes da música.' })
      placements.splice(index, 1)
    }
  }
  if (refinedIds.size > 0) usedPcm = true
  const modes = [usedCuts, usedPcm].filter(Boolean).length
  if (modes > 1) mode = 'mixed'
  else if (usedCuts) mode = 'music-cuts'
  else mode = 'pcm-match'

  placements.sort((a, b) => a.start - b.start || (a.sceneNumber ?? 0) - (b.sceneNumber ?? 0))

  // Não preencher buracos entre cenas selecionadas: cada vídeo cobre só o seu trecho.
  const musicDuration = (await probeAudioDuration(music.sourcePath)) ?? music.duration
  for (let index = placements.length - 1; index >= 0; index--) {
    const placement = placements[index]
    const duration = Math.min(placement.duration, musicDuration - placement.start)
    if (duration < 0.1) {
      skipped.push({ assetId: placement.assetId, reason: 'Trecho fora da duração da música.' })
      placements.splice(index, 1)
    } else placements[index] = { ...placement, duration }
  }

  // Nunca deixa um clipe passar do início do próximo (sobreposição na mesma faixa).
  for (let index = 0; index + 1 < placements.length; index += 1) {
    const gap = placements[index + 1].start - placements[index].start
    if (gap > 0 && placements[index].duration > gap) {
      placements[index] = { ...placements[index], duration: Math.max(0.1, gap) }
    }
  }

  logger.info('editor.audio_align.done', {
    musicAssetId: music.id,
    mode,
    placed: placements.length,
    skipped: skipped.length,
    musicDuration,
    cuts: cuts.length,
  })
  return { placements, skipped, musicAssetId: music.id }
}
