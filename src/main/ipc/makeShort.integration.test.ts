import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

const handlers = vi.hoisted(() => new Map<string, (...args: unknown[]) => unknown>())
vi.mock('electron', async (load) => ({
  ...(await load<object>().catch(() => ({}))),
  app: { getPath: () => process.env.ATLAS_WORKSPACE_ROOT ?? '.', getAppPath: () => process.cwd(), isPackaged: false, getVersion: () => '0', on: () => undefined },
  dialog: {}, shell: {}, BrowserWindow: class {},
  ipcMain: { handle: (name: string, fn: (...args: unknown[]) => unknown) => handlers.set(name, fn), on: () => undefined },
}))

import { IPC } from '../../shared/types'
import { insertAssetClip, insertTextClip, createEmptyTimeline } from '../../shared/editor/timelineOps'
import { initDatabase } from '../db/database'
import { channelRepository } from '../repositories/channelRepository'
import { editorRepository } from '../repositories/editorRepository'
import { registerEditorHandlers } from './editorHandlers'

const ffmpeg = createRequire(import.meta.url)('ffmpeg-static') as string
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-make-short-'))
const previous = process.env.ATLAS_WORKSPACE_ROOT

beforeAll(async () => {
  process.env.ATLAS_WORKSPACE_ROOT = root
  await initDatabase(root)
  registerEditorHandlers(() => null)
})
afterAll(() => {
  if (previous === undefined) delete process.env.ATLAS_WORKSPACE_ROOT
  else process.env.ATLAS_WORKSPACE_ROOT = previous
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 4, retryDelay: 80 })
})

function setup(channelId: string | null) {
  const source = path.join(root, 'cena.mp4')
  if (!fs.existsSync(source)) execFileSync(ffmpeg, ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'gradients=s=1280x720:c0=0x35506b:c1=0xb98a5a:d=6:r=24', '-pix_fmt', 'yuv420p', source])
  const project = editorRepository.createProject({ name: `Short ${channelId ?? 'sem canal'}`, channelId })
  const asset = editorRepository.createAsset({ projectId: project.id, kind: 'video', origin: 'file', name: 'cena', sourcePath: source, duration: 6, width: 1280, height: 720, fps: 24, hasAudio: false })
  let timeline = insertAssetClip(createEmptyTimeline('16:9'), asset, { start: 0 }).timeline
  timeline = insertTextClip(timeline, 'classic-minimal', { start: 0, duration: 6, exactStart: true, title: 'Pois quem firmou meus passos nunca deixa de guardar', subtitle: '' }).timeline
  return editorRepository.updateProject(project.id, { timeline })!
}

describe('Fazer Shorts, do projeto ao arquivo', () => {
  it('sai com o nome do cantor sem pasta de marca cadastrada e preserva o vídeo horizontal', async () => {
    const folder = path.join(root, 'canal'); fs.mkdirSync(folder)
    const channel = channelRepository.create({ name: 'Daniel de Jesus', channelType: 'music', folderPath: folder } as never)
    const project = setup(channel.id)
    const result = (await handlers.get(IPC.editor.makeShort)!({}, { projectId: project.id, startSec: 1, endSec: 5, resolution: 1080, includeClosingOutro: false })) as { outputPath: string }
    expect(fs.statSync(result.outputPath).size).toBeGreaterThan(5000)
    expect(editorRepository.listAssets(project.id).map((a) => a.name)).toContain('Marca do Short · Daniel de Jesus')
    expect(editorRepository.getProject(project.id)!.timeline).toEqual(project.timeline)
    const frame = path.join(process.env.ATLAS_SHORT_FRAMES ?? root, 'fazer-shorts.png')
    execFileSync(ffmpeg, ['-y', '-v', 'error', '-ss', '2', '-i', result.outputPath, '-frames:v', '1', frame])
    expect(fs.statSync(frame).size).toBeGreaterThan(5000)
  }, 90_000)

  it('sem cantor definido, avisa em vez de gerar um Short sem marca', async () => {
    const project = setup(null)
    await expect(handlers.get(IPC.editor.makeShort)!({}, { projectId: project.id, startSec: 1, endSec: 3 })).rejects.toThrow('Escolha o cantor')
  })
})
