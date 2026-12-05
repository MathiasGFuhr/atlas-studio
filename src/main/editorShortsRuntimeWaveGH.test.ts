import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { closeDatabase, initDatabase } from './db/database'
import {
  createEmptyTimeline,
  deleteClips,
  insertAssetClip,
  insertTextClip,
  moveClip,
  splitClip,
  trimClip,
  updateClip,
} from '../shared/editor/timelineOps'
import { buildEditorExportPlan } from '../shared/editor/exportPlan'
import { channelRepository } from './repositories/channelRepository'
import { editorRepository } from './repositories/editorRepository'
import { aiStudioRepository } from './repositories/aiStudioRepository'
import { CreativeRuntimeService } from './services/creativeRuntime/CreativeRuntimeService'
import { exportVideoClip } from './services/media/ffmpegVideo'

describe('Waves G & H — Shorts sem degradação silenciosa, Creative Runtime honesto, Editor lock/fontfile e integridade de canais', () => {
  let tempRoot = ''

  beforeEach(async () => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-wave-gh-'))
    process.env.ATLAS_WORKSPACE_ROOT = tempRoot
    await initDatabase(tempRoot)
  })

  afterEach(() => {
    try {
      closeDatabase()
    } catch {
      /* ignore */
    }
    delete process.env.ATLAS_WORKSPACE_ROOT
    fs.rmSync(tempRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 80 })
  })

  it('ATLAS-QA-023: exportVideoClip falha explicitamente quando legendas/filtro falham (sem degradação silenciosa)', async () => {
    const fakeVideo = path.join(tempRoot, 'corrupt-source.mp4')
    fs.writeFileSync(fakeVideo, 'not a valid mp4', 'utf8')
    const fakeSrt = path.join(tempRoot, 'subs.srt')
    fs.writeFileSync(fakeSrt, '1\n00:00:00,000 --> 00:00:01,000\nOi\n', 'utf8')
    const outPath = path.join(tempRoot, 'short-out.mp4')

    await expect(
      exportVideoClip({
        sourcePath: fakeVideo,
        outputPath: outPath,
        start: 0,
        end: 2,
        subtitlePath: fakeSrt,
      }),
    ).rejects.toThrow(/nenhuma degradação silenciosa foi aplicada/i)
    expect(fs.existsSync(outPath)).toBe(false)
  })

  it('ATLAS-QA-024: CreativeRuntimeService nunca relata RIFE/Real-ESRGAN/SAM2 como productionReady sem modelos reais instalados', () => {
    const runtimeHome = path.join(tempRoot, 'empty-runtime')
    const svc = new CreativeRuntimeService({ runtimeHomeOverride: runtimeHome })
    const snap = svc.getSnapshot({ skipExternalProbes: true, forceRefresh: true })

    for (const id of ['sam2-segmentation', 'real-esrgan', 'rife-interpolation']) {
      const item = snap.resources.find((r) => r.id === id)
      expect(item).toBeTruthy()
      expect(item!.maturity.productionReady).toBe(false)
      expect(item!.installState).not.toBe('ready')
    }
  })

  it('ATLAS-QA-025: timelineOps protege clipes com clip.locked=true contra move, trim, split, update e delete, e buildEditorExportPlan escapa fontfile Windows', () => {
    let tl = createEmptyTimeline('16:9', 30)
    const inserted = insertAssetClip(tl, { id: 'a-v1', kind: 'video', duration: 10 })
    tl = {
      ...inserted.timeline,
      clips: inserted.timeline.clips.map((c) => (c.id === inserted.clipId ? { ...c, locked: true } : c)),
    }

    expect(moveClip(tl, inserted.clipId, { start: 4 })).toBe(tl)
    expect(trimClip(tl, inserted.clipId, 'end', 5)).toBe(tl)
    expect(splitClip(tl, inserted.clipId, 4).rightId).toBeNull()
    expect(updateClip(tl, inserted.clipId, { opacity: 0.2 })).toBe(tl)
    expect(deleteClips(tl, [inserted.clipId]).clips).toHaveLength(1)

    const withText = insertTextClip(tl, 'title-quote', {
      start: 0.5,
      duration: 2,
      exactStart: true,
      title: 'Teste Windows',
    }).timeline
    const plan = buildEditorExportPlan({
      timeline: withText,
      assets: { 'a-v1': { path: 'C:\\v\\v1.mp4', kind: 'video', hasAudio: false } },
      width: 1280,
      height: 720,
      outputPath: 'out.mp4',
      defaultFontFile: 'C:\\Windows\\Fonts\\arial.ttf',
    })
    expect(plan.filterGraph).toContain("fontfile='C\\:/Windows/Fonts/arial.ttf'")
  })

  it('ATLAS-QA-026: channelRepository.remove limpa channel_id de editor_projects e perfis de artista órfãos', () => {
    const channel = channelRepository.create({ name: 'Cantor Temporário' })
    const edProj = editorRepository.createProject({
      name: 'Projeto Vinculado',
      aspect: '16:9',
      channelId: channel.id,
    })
    aiStudioRepository.upsertArtistProfile({
      channelId: channel.id,
      ownerUserId: 'local_default',
      stageName: 'Cantor Temporário',
    })
    expect(edProj.channelId).toBe(channel.id)
    expect(aiStudioRepository.getArtistProfileByChannel(channel.id, 'local_default')).not.toBeNull()

    expect(channelRepository.remove(channel.id)).toBe(true)
    const refreshed = editorRepository.getProject(edProj.id)
    expect(refreshed?.channelId).toBeNull()
    expect(aiStudioRepository.getArtistProfileByChannel(channel.id, 'local_default')).toBeNull()
  })
})
