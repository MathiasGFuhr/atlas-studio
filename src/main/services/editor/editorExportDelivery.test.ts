import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createEmptyTimeline, insertAssetClip } from '../../../shared/editor/timelineOps'
import { ensureEditorExportDirectory } from '../storage/editorExportStorage'
import { runFfmpegResult } from '../audio/ffmpeg'

const repository = vi.hoisted(() => ({ getProject: vi.fn(), listAssets: vi.fn() }))
vi.mock('../../repositories/editorRepository', () => ({ editorRepository: repository }))
import { exportEditorClipCuts } from './editorExport'

let root: string
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-editor-delivery-'))
  repository.getProject.mockReset()
  repository.listAssets.mockReset()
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
})
