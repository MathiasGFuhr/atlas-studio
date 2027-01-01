import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppDatabase } from '../../db/database'
import { createIsolatedTestDb } from '../aiStudio/aiStudioTestDb'

let activeDb: AppDatabase | null = null
let tempRoot = ''
const drawing = vi.hoisted(() => ({ fails: false }))
vi.mock('../../db/database', async () => ({
  ...(await vi.importActual<typeof import('../../db/database')>('../../db/database')),
  getDb: () => activeDb!,
  requestDatabasePersistSoon: () => true,
  flushDatabasePersist: () => activeDb?.persist(),
}))
vi.mock('../../paths', () => ({
  getUserDataPath: () => tempRoot, getWorkspaceRoot: () => tempRoot,
  getDatabasePath: () => path.join(tempRoot, 'atlas-studio.db'), getEditorRoot: () => path.join(tempRoot, 'editor'),
}))
// O desenho em Chromium é conferido à parte; aqui interessa quando a marca é criada e aplicada.
vi.mock('./artistWatermarkGenerator', async () => {
  const actual = await vi.importActual<typeof import('./artistWatermarkGenerator')>('./artistWatermarkGenerator')
  const { editorRepository: repository } = await import('../../repositories/editorRepository')
  return {
    ...actual,
    ensureArtistSignatureWatermarkAsset: async (input: Parameters<typeof actual.ensureArtistSignatureWatermarkAsset>[0]) => {
      const built = await actual.ensureArtistSignatureWatermarkAsset(input)
      if (drawing.fails) return built
      const sourcePath = built.generated.filePath.replace('-v1-', '-v2-')
      fs.copyFileSync(built.generated.filePath, sourcePath)
      const asset = repository.findAssetBySource(input.editorProjectId, sourcePath) ?? repository.createAsset({ ...built.asset, projectId: input.editorProjectId, sourcePath })
      return { ...built, asset, watermark: { ...built.watermark, assetId: asset.id } }
    },
  }
})
vi.mock('../audio/ffmpeg', () => ({
  runFfmpegResult: async (args: string[]) => {
    const out = args.at(-1)!, pixels = Buffer.alloc(480 * 160 * 4)
    for (let i = 0; i < 480 * 160; i += 1) if (i % 480 > 40 && i % 480 < 440 && i > 480 * 40 && i < 480 * 120 && i % 3) pixels.fill(255, i * 4, i * 4 + 4)
    fs.writeFileSync(out, out.endsWith('.rgba') ? pixels : Buffer.alloc(1024, 1))
    return { code: 0, stderr: '', stdout: '' }
  },
}))

import { channelRepository } from '../../repositories/channelRepository'
import { editorRepository } from '../../repositories/editorRepository'
import { createEmptyTimeline, makeTrack } from '../../../shared/editor/timelineOps'
import { EDITOR_DEFAULT_CLIP_ANIMATION, type EditorTimeline } from '../../../shared/editor/types'
import { ensureEditorWatermark, needsDesignedWatermark } from './editorDeliveryStorage'
import { applyDesignedWatermark, buildVideoWatermark, keepFreshAutomaticWatermark, legacyWatermark, watermarkLabels } from './videoWatermark'

const withVideo = (): EditorTimeline => {
  const track = makeTrack('video', 'Vídeo')
  return { ...createEmptyTimeline('16:9'), tracks: [track], clips: [{
    id: 'c1', assetId: 'v', trackId: track.id, role: 'media', start: 0, inPoint: 0, outPoint: 8, sourceDuration: 8, effectId: null, text: null, volume: 0,
    muted: true, fadeIn: 0, fadeOut: 0, opacity: 1, fit: 'cover', scale: 1, effects: [], animation: { ...EDITOR_DEFAULT_CLIP_ANIMATION },
  }] }
}

describe('Marca d’água automática', () => {
  beforeEach(async () => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-wm-'))
    activeDb = await createIsolatedTestDb(path.join(tempRoot, 'test.db'))
  })
  afterEach(() => { activeDb = null; fs.rmSync(tempRoot, { recursive: true, force: true }) })

  it('cria a marca quando o vídeo chega, sem pedir, e espera enquanto o projeto está vazio', async () => {
    const empty = editorRepository.createProject({ name: 'Paper Moon', aspect: '16:9' })
    expect(needsDesignedWatermark(empty)).toBe(false)
    expect((await ensureEditorWatermark(empty)).timeline.watermarks).toHaveLength(0)

    const ready = editorRepository.updateProject(empty.id, { timeline: withVideo() })!
    expect(needsDesignedWatermark(ready)).toBe(true)
    const [first, second] = await Promise.all([ensureEditorWatermark(ready), ensureEditorWatermark(ready)])
    expect(first.timeline.watermarks).toHaveLength(1)
    expect(second.timeline.watermarks).toEqual(first.timeline.watermarks)
    const mark = editorRepository.listAssets(ready.id).find((a) => a.id === first.timeline.watermarks[0]!.assetId)!
    expect(fs.existsSync(mark.sourcePath)).toBe(true)
  })

  it('um salvamento atrasado da tela não apaga a marca recém-criada', async () => {
    const project = editorRepository.createProject({ name: 'Rio', aspect: '16:9' })
    const stale = withVideo()
    const marked = await ensureEditorWatermark(editorRepository.updateProject(project.id, { timeline: stale })!)
    expect(keepFreshAutomaticWatermark(project.id, stale).watermarks.map((w) => w.id)).toEqual(marked.timeline.watermarks.map((w) => w.id))
    vi.useFakeTimers({ now: Date.now() + 6_000 })
    try { expect(keepFreshAutomaticWatermark(project.id, stale)).toBe(stale) } finally { vi.useRealTimers() }
  })

  it('não devolve a marca que o usuário removeu', async () => {
    const project = editorRepository.createProject({ name: 'Rio', aspect: '16:9' })
    const marked = await ensureEditorWatermark(editorRepository.updateProject(project.id, { timeline: withVideo() })!)
    const removed = editorRepository.updateProject(project.id, { timeline: { ...marked.timeline, watermarks: [] } })!
    expect(needsDesignedWatermark(removed)).toBe(false)
    expect((await ensureEditorWatermark(removed)).timeline.watermarks).toHaveLength(0)
  })

  const artistWithLogos = (...files: string[]) => {
    const folder = path.join(tempRoot, 'Maggie', "marca d'agua")
    fs.mkdirSync(folder, { recursive: true })
    for (const file of files) fs.writeFileSync(path.join(folder, file), 'png')
    return channelRepository.create({ name: 'Maggie Holloway', folderPath: path.dirname(folder) } as Parameters<typeof channelRepository.create>[0])
  }

  it('usa o logotipo que está na pasta do artista e alterna entre os vídeos dele', async () => {
    const artist = artistWithLogos('a.png', 'b.png')
    const make = (name: string) => buildVideoWatermark(editorRepository.createProject({ name, aspect: '16:9', channelId: artist.id }))
    const [first, second] = [await make('Rio'), await make('Mar')]
    expect([first.design.logo, second.design.logo].sort()).toEqual(['a.png', 'b.png'])
  })

  it('o nome interno do projeto nunca vira nome da música', () => {
    const artist = artistWithLogos('a.png')
    const project = editorRepository.createProject({ name: "Atlas Preview · Don't Let Go First · ea46d22b R37 V1", aspect: '16:9', channelId: artist.id })
    expect(watermarkLabels(project)).toEqual({ artistName: 'Maggie Holloway', songTitle: "Don't Let Go First" })
  })

  it('troca sozinho a marca genérica antiga, no mesmo lugar e com volta, e não mexe em imagem do usuário', async () => {
    const project = editorRepository.createProject({ name: 'Rio', aspect: '16:9' })
    const add = (file: string) => editorRepository.createAsset({
      projectId: project.id, kind: 'image', origin: 'file', name: file, sourcePath: path.join(tempRoot, file), duration: 5, width: 1200, height: 280, fps: 24, hasAudio: false,
    })
    const old = add('artist-watermark-maggie-holloway-v1-eef7e67415.png'), own = add('meu logo.png')
    const { watermark } = await buildVideoWatermark(project)
    const marks = [{ ...watermark, id: 'velha', assetId: old.id, corner: 'bottom-left' as const }, { ...watermark, id: 'minha', assetId: own.id }]
    const before = editorRepository.updateProject(project.id, { timeline: { ...withVideo(), watermarks: marks } })!
    expect(needsDesignedWatermark(before)).toBe(true)
    const after = await ensureEditorWatermark(before)
    expect(after.timeline.watermarks[0]).toMatchObject({ id: 'velha', corner: 'bottom-left' })
    expect(after.timeline.watermarks[0]!.assetId).not.toBe(old.id)
    expect(after.timeline.watermarks[1]!.assetId).toBe(own.id)
    expect(legacyWatermark(before)).not.toBeNull()
    expect(editorRepository.listTimelineSnapshots(project.id)[0]!.label).toContain('marca d’água')
    // A tela ainda aberta com a marca antiga não a traz de volta.
    expect(keepFreshAutomaticWatermark(project.id, before.timeline).watermarks[0]!.assetId).toBe(after.timeline.watermarks[0]!.assetId)
  })

  it('se o desenho novo falhar, a marca que já estava lá continua', async () => {
    const project = editorRepository.createProject({ name: 'Rio', aspect: '16:9' })
    const old = editorRepository.createAsset({
      projectId: project.id, kind: 'image', origin: 'file', name: 'antiga', sourcePath: path.join(tempRoot, 'artist-watermark-rio-v1-eef7e67415.png'), duration: 5, width: 1200, height: 280, fps: 24, hasAudio: false,
    })
    drawing.fails = true
    const { watermark } = await buildVideoWatermark(project)
    const before = editorRepository.updateProject(project.id, { timeline: { ...withVideo(), watermarks: [{ ...watermark, assetId: old.id }] } })!
    try { expect((await ensureEditorWatermark(before)).timeline.watermarks[0]!.assetId).toBe(old.id) } finally { drawing.fails = false }
    // Não insiste a cada salvamento; tenta de novo na próxima vez que o app abrir.
    expect(needsDesignedWatermark(before)).toBe(false)
  })

  it('a IA pode refazer a marca com volta garantida', async () => {
    const project = editorRepository.createProject({ name: 'Rio', aspect: '16:9' })
    await ensureEditorWatermark(editorRepository.updateProject(project.id, { timeline: withVideo() })!)
    const before = editorRepository.getProject(project.id)!
    const applied = await applyDesignedWatermark(project.id, { requestId: 'r1', layout: 'masthead', corner: 'bottom-right' })
    const after = editorRepository.getProject(project.id)!
    expect(applied.design).toEqual({ layout: 'masthead' })
    expect(after.timeline.watermarks).toHaveLength(1)
    expect(after.timeline.watermarks[0]).toMatchObject({ id: before.timeline.watermarks[0]!.id, corner: 'bottom-right' })
    expect(editorRepository.listTimelineSnapshots(project.id)[0]!.label).toContain('marca d’água')
  })
})
