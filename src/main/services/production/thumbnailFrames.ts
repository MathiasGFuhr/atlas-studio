/** Imagens que alimentam a direção das thumbs: referências do Visual, quadros do videoclipe, folhas de contato e thumbnails do nicho. */
import fs from 'node:fs'
import path from 'node:path'
import { runFfmpeg } from '../audio/ffmpeg'
import { probeVideo } from '../media/ffmpegVideo'
import { findLookalikeFrames } from '../atlasPreview/previewImageReview'
import { tryReadJsonDurable } from '../atlasPreview/durableJson'
import { displayImage, type PreviewReference, type PreviewReferenceJob, type PreviewScene } from '../../../shared/atlasPreview/contracts'
import { pickThumbFrames, THUMB_FRAMES_PER_SHEET, type ThumbFrame, type ThumbFrameTrack, type ThumbReference, type ThumbVisualRef, type ThumbVisualRole } from '../../../shared/thumbnailEngine'
import type { LiveDirectorProjectPlan, LiveDirectorReferenceRole } from '../../../shared/liveDirector/contracts'
import { youtubeVideoId } from '../../../shared/releasePackage'
import { thumbnailFontFile } from './thumbnailComposer'

const VIDEO_FRAMES = 24
const isFile = (file: string | null | undefined): file is string => { try { return Boolean(file) && fs.statSync(file!).isFile() && fs.statSync(file!).size > 0 } catch { return false } }
const TRACKS: readonly ThumbFrameTrack[] = ['singer', 'band', 'broll', 'audience']
const ROLE_ORDER: Record<ThumbVisualRole, number> = { singer: 0, band: 1, stage: 2, object: 3, audience: 4, camera: 5, manual: 6 }
const SINGER_KEY_ORDER: Record<string, number> = { singer: 0, singer2: 1, duo: 2 }
const CAMERA_KEY_ORDER: Record<string, number> = { front: 0, left: 1, right: 2, rear: 3 }
const normalizedPath = (file: string) => path.resolve(file).toLowerCase()
/** Fichas oficiais copiadas do canal na criação do projeto Preview (nunca são o Look criado para o vídeo). */
const isChannelOfficialRefName = (name: string) => /^(?:CharacterSheet|Identidade)\s*·/i.test(name.trim()) || name.trim() === 'BandSheet'

function sortVisualRefs(refs: ThumbVisualRef[]): ThumbVisualRef[] {
  return refs.sort((a, b) =>
    ROLE_ORDER[a.role] - ROLE_ORDER[b.role]
    || (a.role === 'singer' ? (SINGER_KEY_ORDER[a.key] ?? 9) - (SINGER_KEY_ORDER[b.key] ?? 9) : 0)
    || (a.role === 'camera' ? (CAMERA_KEY_ORDER[a.key] ?? 9) - (CAMERA_KEY_ORDER[b.key] ?? 9) : 0),
  )
}

function previewVisualRole(jobOrRef: { key?: string; role: PreviewReference['role']; name?: string }): ThumbVisualRole {
  if (jobOrRef.key === 'audience' || (jobOrRef.role === 'stage' && /^plateia\b/i.test(jobOrRef.name ?? ''))) return 'audience'
  return jobOrRef.role
}

type MontageVisualPlan = {
  sourceProjectId?: string
  updatedAt?: string
  references?: PreviewReference[]
  automation?: { references?: PreviewReferenceJob[] }
}

function extractPlanVisualRefs(plan: MontageVisualPlan, excludedPaths?: ReadonlySet<string>): ThumbVisualRef[] {
  const references = plan.references ?? []
  const byId = new Map(references.map(r => [r.id, r]))
  const jobs = plan.automation?.references ?? []
  const seen = new Set<string>()
  const out: ThumbVisualRef[] = []
  const push = (item: ThumbVisualRef) => {
    if (!isFile(item.path)) return
    const key = normalizedPath(item.path)
    if (seen.has(key) || excludedPaths?.has(key)) return
    seen.add(key)
    out.push(item)
  }
  if (jobs.length) {
    const officialSourceIds = new Set(jobs.flatMap(j => j.sourceIds ?? []))
    for (const job of jobs) {
      if (!job.referenceId || officialSourceIds.has(job.referenceId)) continue
      const ref = byId.get(job.referenceId)
      if (!ref) continue
      const name = (job.title || ref.name || '').trim()
      push({ key: job.key, name: name || 'Referência do clipe', role: previewVisualRole({ key: job.key, role: job.role, name }), path: ref.path })
    }
    return sortVisualRefs(out)
  }
  for (const ref of references) {
    if (isChannelOfficialRefName(ref.name)) continue
    push({ key: ref.id, name: ref.name.trim() || 'Referência do clipe', role: previewVisualRole({ role: ref.role, name: ref.name }), path: ref.path })
  }
  return sortVisualRefs(out)
}

/** Referências criadas na etapa Visual da montagem mais recente desta música (excluindo fichas do canal e versões antigas). */
export function montageVisualReferences(previewRoot: string, projectId: string, excludedPaths?: ReadonlySet<string>): ThumbVisualRef[] {
  let newest: { updatedAt: string; refs: ThumbVisualRef[] } | null = null
  let folders: fs.Dirent[] = []
  try { folders = fs.readdirSync(previewRoot, { withFileTypes: true }) } catch { return [] }
  for (const folder of folders) {
    if (!folder.isDirectory()) continue
    const plan = tryReadJsonDurable<MontageVisualPlan>(path.join(previewRoot, folder.name, 'plan.json'))
    if (plan?.sourceProjectId !== projectId) continue
    const refs = extractPlanVisualRefs(plan, excludedPaths)
    if (!refs.length) continue
    const updatedAt = String(plan.updatedAt ?? '')
    if (!newest || updatedAt >= newest.updatedAt) newest = { updatedAt, refs }
  }
  return newest?.refs ?? []
}

function liveDirectorVisualRole(role: LiveDirectorReferenceRole): ThumbVisualRole {
  if (role === 'singer' || role === 'co_singer') return 'singer'
  if (role === 'band') return 'band'
  if (role === 'venue' || role === 'stage') return 'stage'
  if (role === 'audience') return 'audience'
  return 'object'
}

/** Referências geradas ou enviadas para o show no Live Director (nunca usa `artist_existing` do canal). */
export function liveDirectorVisualReferences(liveDirectorRoot: string, projectId: string, excludedPaths?: ReadonlySet<string>): ThumbVisualRef[] {
  if (!/^[a-zA-Z0-9_-]{1,96}$/.test(projectId.trim())) return []
  const plan = tryReadJsonDurable<Partial<LiveDirectorProjectPlan>>(path.join(liveDirectorRoot, `${projectId.trim()}.json`))
  if (!plan || plan.schemaVersion !== 1 || plan.projectId !== projectId || !Array.isArray(plan.references)) return []
  const seen = new Set<string>()
  const sorted = [...plan.references].sort((a, b) => Number(Boolean(b.approved)) - Number(Boolean(a.approved)))
  const out: ThumbVisualRef[] = []
  for (const ref of sorted) {
    if (!ref || ref.source === 'artist_existing' || !isFile(ref.filePath)) continue
    const key = normalizedPath(ref.filePath)
    if (seen.has(key) || excludedPaths?.has(key)) continue
    seen.add(key)
    out.push({ key: ref.id, name: (ref.label || '').trim() || 'Referência do clipe', role: liveDirectorVisualRole(ref.role), path: ref.filePath })
  }
  return sortVisualRefs(out)
}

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
    const file = path.join(dir, `${id}.jpg`)
    // A mesma régua serve a várias etapas: a miniatura já baixada não é pedida de novo.
    if (isFile(file)) return { reference, file }
    try {
      const response = await fetchImpl(`https://i.ytimg.com/vi/${id}/hqdefault.jpg`, { credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(8000) })
      const data = response.ok ? Buffer.from(await response.arrayBuffer()) : null
      if (!data || data.length < 2000 || data.length > MAX_THUMB_BYTES || data[0] !== 0xff || data[1] !== 0xd8) return null
      fs.writeFileSync(file, data)
      return { reference, file }
    } catch { return null }
  }))
  return found.filter((f): f is NonNullable<typeof f> => f !== null)
}
