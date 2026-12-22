import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createEmptyTimeline, extractTimelineRange, insertAssetClip } from '../../../shared/editor/timelineOps'
import { ensureEditorExportDirectory } from '../storage/editorExportStorage'
import { runFfmpegResult } from '../audio/ffmpeg'
import { parseFfmpegProbe } from '../media/ffmpegParse'

const repository = vi.hoisted(() => ({ getProject: vi.fn(), listAssets: vi.fn(), setLastExport: vi.fn() }))
vi.mock('../../repositories/editorRepository', () => ({ editorRepository: repository }))
import { exportEditorClipCuts, exportEditorProject } from './editorExport'

let root: string
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-editor-delivery-'))
  repository.getProject.mockReset()
  repository.listAssets.mockReset()
  repository.setLastExport.mockReset()
})
afterEach(() => fs.rmSync(root, { recursive: true, force: true }))

describe('Exportação das cenas cortadas', () => {
  it('grava a cena em Exportação, preserva a versão existente e não cria subpastas por cena', async () => {
    const source = path.join(root, 'source.mp4')
    const ff = await runFfmpegResult([
      '-y', '-f', 'lavfi', '-i', 'color=c=red:s=160x90:r=24:d=2',
      '-an', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', source,
    ], { timeoutMs: 60_000 })
    expect(ff.code, ff.stderr).toBe(0)
    const timeline = insertAssetClip(createEmptyTimeline('16:9'), { id: 'v1', kind: 'video', duration: 2 }).timeline
    repository.getProject.mockReturnValue({ id: 'editor-1', timeline })
    repository.listAssets.mockReturnValue([{ id: 'v1', name: 'source.mp4', kind: 'video', sourcePath: source, hasAudio: false }])
    const outputDir = ensureEditorExportDirectory(root)
    const old = path.join(outputDir, '01 - source.mp4')
    fs.writeFileSync(old, 'versão anterior')
    const exported = await exportEditorClipCuts({ projectId: 'editor-1', outputDir, onProgress: () => undefined })
    expect(exported.directory).toBe(outputDir)
    expect(exported.files).toEqual([path.join(outputDir, '01 - source - v2.mp4')])
    expect(fs.statSync(exported.files[0]!).size).toBeGreaterThan(256)
    expect(fs.readFileSync(old, 'utf8')).toBe('versão anterior')
    expect(fs.readdirSync(outputDir).sort()).toEqual(['01 - source - v2.mp4','01 - source.mp4'].sort())
  }, 60_000)

  it('exporta apenas o trecho selecionado em 16:9 com duração e dimensões exatas sem marcar vídeo completo', async () => {
    const source = path.join(root, 'song-video.mp4')
    const ff = await runFfmpegResult([
      '-y',
      '-f', 'lavfi', '-i', 'color=c=blue:s=320x180:r=24:d=4',
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=4',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-ar', '48000', '-ac', '2',
      source,
    ], { timeoutMs: 60_000 })
    expect(ff.code, ff.stderr).toBe(0)

    const fullTimeline = insertAssetClip(createEmptyTimeline('16:9', 24), {
      id: 'v1',
      kind: 'video',
      duration: 4,
    }).timeline
    const rangeTimeline = extractTimelineRange(fullTimeline, 1, 3, { aspect: '16:9' })
    expect(rangeTimeline).not.toBeNull()

    repository.getProject.mockReturnValue({ id: 'editor-1', timeline: fullTimeline })
    repository.listAssets.mockReturnValue([
      { id: 'v1', name: 'song-video.mp4', kind: 'video', sourcePath: source, hasAudio: true },
    ])

    const outputDir = ensureEditorExportDirectory(root)
    const outputPath = path.join(outputDir, 'Musica - trecho 00m01s-00m03s.mp4')
    const exported = await exportEditorProject({
      projectId: 'editor-1',
      outputPath,
      resolution: 720,
      timelineOverride: rangeTimeline!,
      skipSetLastExport: true,
      onProgress: () => undefined,
    })

    expect(exported).toBe(outputPath)
    expect(fs.existsSync(outputPath)).toBe(true)
    expect(repository.setLastExport).not.toHaveBeenCalled()

    const probe = await runFfmpegResult(['-hide_banner', '-i', outputPath], {
      allowNonZero: true,
      timeoutMs: 30_000,
    })
    const info = parseFfmpegProbe(probe.stderr, outputPath)
    expect(info.width).toBe(1280)
    expect(info.height).toBe(720)
    expect(info.aspectRatio).toBe('16:9')
    expect(info.hasAudio).toBe(true)
    expect(info.duration).toBeGreaterThanOrEqual(1.85)
    expect(info.duration).toBeLessThanOrEqual(2.25)
  }, 60_000)
})
