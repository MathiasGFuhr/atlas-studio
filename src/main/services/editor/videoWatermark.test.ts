import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppDatabase } from '../../db/database'
import { createIsolatedTestDb } from '../aiStudio/aiStudioTestDb'

let activeDb: AppDatabase | null = null
let tempRoot = ''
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
vi.mock('../audio/ffmpeg', () => ({
  runFfmpegResult: async (args: string[]) => { fs.writeFileSync(args.at(-1)!, Buffer.alloc(1024, 1)); return { code: 0, stderr: '', stdout: '' } },
}))

import { editorRepository } from '../../repositories/editorRepository'
import { createEmptyTimeline, makeTrack } from '../../../shared/editor/timelineOps'
import { EDITOR_DEFAULT_CLIP_ANIMATION, type EditorTimeline } from '../../../shared/editor/types'
import { ensureEditorWatermark, needsDesignedWatermark } from './editorDeliveryStorage'
import { applyDesignedWatermark, keepFreshAutomaticWatermark, reserveWatermarkDesign } from './videoWatermark'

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

  it('cada vídeo ganha um desenho diferente e a IA pode redesenhar o dela com volta garantida', async () => {
    const project = editorRepository.createProject({ name: 'Rio', aspect: '16:9' })
    await ensureEditorWatermark(editorRepository.updateProject(project.id, { timeline: withVideo() })!)
    expect(reserveWatermarkDesign('outro-video')).not.toEqual(reserveWatermarkDesign(project.id))

    const before = editorRepository.getProject(project.id)!
    const applied = await applyDesignedWatermark(project.id, { requestId: 'r1', choice: { layout: 'vinyl', accent: '#336699' }, corner: 'bottom-right' })
    const after = editorRepository.getProject(project.id)!
    expect(applied.design).toMatchObject({ layout: 'vinyl', accent: '#336699' })
    expect(after.timeline.watermarks).toHaveLength(1)
    expect(after.timeline.watermarks[0]).toMatchObject({ id: before.timeline.watermarks[0]!.id, corner: 'bottom-right' })
    expect(editorRepository.listTimelineSnapshots(project.id)[0]!.label).toContain('marca d’água')
  })
})
