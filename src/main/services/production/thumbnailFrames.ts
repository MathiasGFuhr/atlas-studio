/** Imagens que alimentam a direção das thumbs: quadros do videoclipe, folhas de contato e thumbnails do nicho. */
import fs from 'node:fs'
import path from 'node:path'
import { runFfmpeg } from '../audio/ffmpeg'
import { probeVideo } from '../media/ffmpegVideo'
import { findLookalikeFrames } from '../atlasPreview/previewImageReview'
import { tryReadJsonDurable } from '../atlasPreview/durableJson'
import { displayImage, type PreviewScene } from '../../../shared/atlasPreview/contracts'
import { pickThumbFrames, THUMB_FRAMES_PER_SHEET, type ThumbFrame, type ThumbFrameTrack, type ThumbReference } from '../../../shared/thumbnailEngine'
import { youtubeVideoId } from '../../../shared/releasePackage'
import { thumbnailFontFile } from './thumbnailComposer'

const VIDEO_FRAMES = 24
const isFile = (file: string | null | undefined): file is string => { try { return Boolean(file) && fs.statSync(file!).size > 0 } catch { return false } }
const TRACKS: readonly ThumbFrameTrack[] = ['singer', 'band', 'broll', 'audience']

/** Imagem em uso de cada cena da montagem mais recente desta música. */
export function montageFrames(previewRoot: string, projectId: string): ThumbFrame[] {
  let newest: { updatedAt: string; scenes: PreviewScene[] } | null = null
  let folders: fs.Dirent[] = []
  try { folders = fs.readdirSync(previewRoot, { withFileTypes: true }) } catch { return [] }
  for (const folder of folders) {
    if (!folder.isDirectory()) continue
    const plan = tryReadJsonDurable<{ sourceProjectId?: string; updatedAt?: string; scenes?: PreviewScene[] }>(path.join(previewRoot, folder.name, 'plan.json'))
    if (plan?.sourceProjectId !== projectId || !plan.scenes?.some(s => s.images?.length)) continue
    if (!newest || String(plan.updatedAt ?? '') >= newest.updatedAt) newest = { updatedAt: String(plan.updatedAt ?? ''), scenes: plan.scenes }
  }
  return (newest?.scenes ?? []).flatMap(scene => {
    const file = scene.images?.length ? displayImage(scene)?.path : undefined
    return isFile(file) ? [{ path: file, track: TRACKS.find(t => t === scene.track) ?? 'broll', title: String(scene.title ?? '').replace(/\s+/g, ' ').slice(0, 90) }] : []
  })
}

/** Quadros espalhados pelo vídeo pronto, para projetos sem montagem no Atlas. */
export async function videoFrames(video: string, dir: string): Promise<ThumbFrame[]> {
  const { duration } = await probeVideo(video)
  if (!duration || duration < 4) return []
  fs.mkdirSync(dir, { recursive: true })
  const frames: ThumbFrame[] = []
  for (let i = 0; i < VIDEO_FRAMES; i += 1) {
    const at = duration * (0.04 + 0.92 * i / (VIDEO_FRAMES - 1)), file = path.join(dir, `quadro-${String(i + 1).padStart(2, '0')}.jpg`)
    await runFfmpeg(['-y', '-v', 'error', '-ss', at.toFixed(2), '-i', video, '-frames:v', '1', '-q:v', '2', file], 30_000).catch(() => undefined)
    if (isFile(file)) frames.push({ path: file, track: 'video', title: `aos ${Math.round(at)} s` })
  }
  return frames
}

/** Tira planos repetidos e limita a quantidade, mantendo cantor, banda e história representados. */
export async function chooseCandidateFrames(frames: readonly ThumbFrame[]): Promise<ThumbFrame[]> {
  if (frames.length < 2) return [...frames]
  const { pairs, unreadable } = await findLookalikeFrames(frames.map(f => ({ sceneId: f.path, title: f.title, path: f.path })))
  const dropped = new Set(unreadable)
  for (const { sceneIds: [first, second] } of pairs) if (!dropped.has(first)) dropped.add(second)
  return pickThumbFrames(frames.filter(f => !dropped.has(f.path)))
}

const filterPath = (file: string) => file.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'")
/** Folha com as imagens numeradas no canto, para a IA comparar muitas em poucos anexos. */
export async function contactSheet(files: readonly string[], out: string, options: { cols: number; width: number; height: number; firstNumber?: number }): Promise<string> {
  const { cols, width, height } = options, font = filterPath(thumbnailFontFile('archivo/Archivo-Variable.ttf'))
  const cells = files.map((_, i) => {
    const label = options.firstNumber === undefined ? '' : `,drawtext=fontfile='${font}':text='${options.firstNumber + i}':x=7:y=6:fontsize=22:fontcolor=white:box=1:boxcolor=black@0.75:boxborderw=5`
    return `[${i}:v]scale=${width}:${height}:force_original_aspect_ratio=increase:flags=lanczos,crop=${width}:${height},setsar=1,format=yuv420p${label}[c${i}]`
  })
  const layout = files.map((_, i) => `${(i % cols) * width}_${Math.floor(i / cols) * height}`).join('|')
  const graph = files.length === 1 ? cells[0]!.replace('[c0]', '[out]') : `${cells.join(';')};${files.map((_, i) => `[c${i}]`).join('')}xstack=inputs=${files.length}:layout=${layout}:fill=black[out]`
  fs.mkdirSync(path.dirname(out), { recursive: true })
  await runFfmpeg(['-y', '-v', 'error', ...files.flatMap(f => ['-i', f]), '-filter_complex', graph, '-map', '[out]', '-frames:v', '1', '-q:v', '3', out], 60_000)
  return out
}
export async function frameSheets(frames: readonly ThumbFrame[], dir: string): Promise<string[]> {
  const starts = Array.from({ length: Math.ceil(frames.length / THUMB_FRAMES_PER_SHEET) }, (_, i) => i * THUMB_FRAMES_PER_SHEET)
  return Promise.all(starts.map((at, i) => contactSheet(frames.slice(at, at + THUMB_FRAMES_PER_SHEET).map(f => f.path), path.join(dir, `quadros-${i + 1}.jpg`), { cols: 3, width: 320, height: 180, firstNumber: at + 1 })))
}

const MAX_THUMB_BYTES = 3_000_000
/** Baixa só a miniatura pública de cada vídeo já conferido no YouTube, para estudo interno. */
export async function referenceThumbs(references: readonly ThumbReference[], dir: string, fetchImpl: typeof fetch = fetch): Promise<Array<{ reference: ThumbReference; file: string }>> {
  fs.mkdirSync(dir, { recursive: true })
  const found = await Promise.all(references.map(async reference => {
    const id = youtubeVideoId(reference.url)
    if (!id) return null
    try {
      const response = await fetchImpl(`https://i.ytimg.com/vi/${id}/hqdefault.jpg`, { credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(8000) })
      const data = response.ok ? Buffer.from(await response.arrayBuffer()) : null
      if (!data || data.length < 2000 || data.length > MAX_THUMB_BYTES || data[0] !== 0xff || data[1] !== 0xd8) return null
      const file = path.join(dir, `${id}.jpg`)
      fs.writeFileSync(file, data)
      return { reference, file }
    } catch { return null }
  }))
  return found.filter((f): f is NonNullable<typeof f> => f !== null)
}
