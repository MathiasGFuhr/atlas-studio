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
import { getDb, initDatabase } from '../db/database'
import { channelRepository } from '../repositories/channelRepository'
import { editorRepository } from '../repositories/editorRepository'
import { musicRepository } from '../repositories/musicRepository'
import { projectRepository } from '../repositories/projectRepository'
import { shortsRepository } from '../repositories/shortsRepository'
import { registerEditorHandlers } from './editorHandlers'

const ffmpeg = createRequire(import.meta.url)('ffmpeg-static') as string
const ai = vi.hoisted(() => ({ run: vi.fn() }))
vi.mock('../services/neural/NeuralChatService', async (load) => ({ ...(await load<object>()), listNeuralChatProviders: () => [{ id: 'codex', label: 'Codex', ready: true }] }))
const outro = vi.hoisted(() => ({ language: '' }))
vi.mock('../services/editor/cutOutroGenerator', async (load) => {
  const real = await load<typeof import('../services/editor/cutOutroGenerator')>()
  return { ...real, resolveEditorCutOutroContext: (...args: Parameters<typeof real.resolveEditorCutOutroContext>) => { const r = real.resolveEditorCutOutroContext(...args); outro.language = r.language ?? ''; return r } }
})
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-make-short-'))
const previous = process.env.ATLAS_WORKSPACE_ROOT

beforeAll(async () => {
  process.env.ATLAS_WORKSPACE_ROOT = root
  await initDatabase(root)
  registerEditorHandlers(() => null, {}, { runtimeManager: { getStatus: () => ({ connected: true }) }, codexService: { runChatPrompt: ai.run } } as never)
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

  it('Short automático espera aprovação: recusado não chega à pasta, aprovado é exportado no idioma do canal', async () => {
    const folder = path.join(root, 'maggie'); fs.mkdirSync(folder)
    const channel = channelRepository.create({ name: 'Maggie Holloway', channelType: 'music', folderPath: folder, language: 'en' } as never)
    const project = setup(channel.id)
    type Result = { outputPath: string; publication: { jobId: string } | null; preview?: { id: string; url: string }; outroLanguage?: { label: string } }
    const request = { projectId: project.id, startSec: 1, endSec: 5, resolution: 1080, preview: true }
    const exported = () => fs.readdirSync(root, { recursive: true }).map(String).filter((f) => f.startsWith('maggie') && f.endsWith('.mp4')).length
    const refused = (await handlers.get(IPC.editor.makeShort)!({}, request)) as Result
    // A letra do projeto está em português; o cadastro do canal decide o final.
    expect(outro.language).toBe('en')
    expect(refused).toMatchObject({ outputPath: '', publication: null, outroLanguage: { label: 'Inglês' } })
    const file = decodeURIComponent(new URL(refused.preview!.url).searchParams.get('p')!)
    expect(fs.statSync(file).size).toBeGreaterThan(5000)
    await handlers.get(IPC.editor.discardShort)!({}, refused.preview!.id)
    expect(fs.existsSync(file)).toBe(false)
    expect(exported()).toBe(0)
    await expect(handlers.get(IPC.editor.approveShort)!({}, refused.preview!.id)).rejects.toThrow('Gere de novo')

    const liked = (await handlers.get(IPC.editor.makeShort)!({}, request)) as Result
    expect(exported()).toBe(0)
    const done = (await handlers.get(IPC.editor.approveShort)!({}, liked.preview!.id)) as Result
    expect(path.basename(done.outputPath)).toBe('Pois quem firmou meus passos nunca deixa de guardar.mp4')
    expect(fs.statSync(done.outputPath).size).toBeGreaterThan(5000)
    expect(exported()).toBe(1)
    expect(done.publication?.jobId).toBeTruthy()
  }, 90_000)

  it('a IA dirige o Short: enquadra a cena, abre com frase própria e assina com encerramento próprio', async () => {
    const folder = path.join(root, 'direcao'); fs.mkdirSync(folder)
    const channel = channelRepository.create({ name: 'Maggie Holloway', channelType: 'music', folderPath: folder, language: 'en' } as never)
    const source = path.join(root, 'lado.mp4')
    // O assunto claro fica na direita: um recorte central não o mostraria.
    execFileSync(ffmpeg, ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=0x203040:s=1280x720:d=20:r=24', '-vf', 'drawbox=x=960:y=160:w=200:h=400:color=0xffd9a0:t=fill', '-pix_fmt', 'yuv420p', source])
    const project = editorRepository.createProject({ name: 'Emmanuel', channelId: channel.id })
    const asset = editorRepository.createAsset({ projectId: project.id, kind: 'video', origin: 'file', name: 'lado', sourcePath: source, duration: 20, width: 1280, height: 720, fps: 24, hasAudio: false })
    const timeline = insertAssetClip(createEmptyTimeline('16:9'), asset, { start: 0 }).timeline
    editorRepository.updateProject(project.id, { timeline })
    ai.run.mockResolvedValue(JSON.stringify({ shorts: [{ start: 1, end: 18, idea: 'Luz que chega', hook: 'Heaven came close', look: 'warm', shots: [{ scene: 1, focusX: 0.83, focusY: 0.5, move: 'push' }], outro: { scene: 1, layout: 'poster', accent: '#e8b765', font: 'serif', eyebrow: 'Emmanuel', headline: 'Let every bell answer', subline: 'The whole song is waiting on the channel', button: 'Hear it all' } }] }))
    const plan = (await handlers.get(IPC.editor.directShorts)!({}, { projectId: project.id, timeline, count: 2 })) as { source: string; shorts: Array<{ start: number; end: number; direction: { hook: string; outro: { headline: string } } }> }
    expect(plan.source).toBe('ai')
    const [prompt, , , options] = ai.run.mock.calls[0]
    expect(prompt).toContain('Inglês')
    expect(options.imagePaths).toHaveLength(1)
    const short = plan.shorts[0]
    const made = (await handlers.get(IPC.editor.makeShort)!({}, { projectId: project.id, startSec: short.start, endSec: short.end, resolution: 1080, preview: true, timeline, direction: short.direction })) as { preview: { url: string } }
    const file = decodeURIComponent(new URL(made.preview.url).searchParams.get('p')!)
    const frames = process.env.ATLAS_SHORT_FRAMES ?? root
    for (const at of ['1.5', '8', '16']) execFileSync(ffmpeg, ['-y', '-v', 'error', '-ss', at, '-i', file, '-frames:v', '1', '-vf', 'scale=360:-1', path.join(frames, `direcao-${at}.png`)])
    const pixel = execFileSync(ffmpeg, ['-v', 'error', '-ss', '8', '-i', file, '-frames:v', '1', '-vf', 'crop=40:40:520:700,scale=1:1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'])
    expect(pixel[0]).toBeGreaterThan(180)
    // A mesma frase não volta a assinar outro Short do canal.
    const again = (await handlers.get(IPC.editor.directShorts)!({}, { projectId: project.id, timeline, count: 2 })) as typeof plan
    expect(again.shorts[0].direction.outro?.headline).not.toBe('Let every bell answer')
    expect(ai.run.mock.calls[1][0]).toContain('- Let every bell answer')
    // Sem IA, avisa e ainda entrega.
    ai.run.mockRejectedValue(new Error('IA desconectada'))
    expect(await handlers.get(IPC.editor.directShorts)!({}, { projectId: project.id, timeline, count: 2 })).toMatchObject({ source: 'local', notice: 'IA desconectada' })
  }, 90_000)

  it('canal sem idioma: usa o idioma cantado, ignora a etiqueta errada e pergunta quando não há letra', async () => {
    const folder = path.join(root, 'sem-idioma'); fs.mkdirSync(folder)
    const channel = channelRepository.create({ name: 'Maggie Holloway', channelType: 'music', folderPath: folder } as never)
    const music = projectRepository.create({ name: 'Reason for My Song', projectType: 'music', channelId: channel.id } as never)
    const now = new Date().toISOString(), track = { id: 'faixa-maggie' }
    getDb().prepare("INSERT INTO music_tracks(id,name,original_path,preview_path,duration,cuts_json,created_at,updated_at,project_id) VALUES(?,?,?,?,?,?,?,?,?)").run(track.id, 'Reason for My Song', path.join(root, 'a.wav'), '', 6, '[]', now, now, music.id)
    musicRepository.saveCaptions(track.id, [{ start: 0, end: 6, text: 'You are holy, you are king, you are worthy of everything. You are faithful, you are true' }] as never, 'pt')
    const base = setup(channel.id)
    const empty = { ...base.timeline, clips: base.timeline.clips.filter((c) => !c.text) }
    const project = editorRepository.updateProject(base.id, { timeline: empty, musicProjectId: music.id, musicTrackId: track.id } as never)!
    const language = (choice?: string) => handlers.get(IPC.editor.songLanguage)!({}, project.id, choice)
    expect(await language()).toMatchObject({ code: 'en', source: 'lyrics' })
    const made = (await handlers.get(IPC.editor.makeShort)!({}, { projectId: project.id, startSec: 1, endSec: 5, resolution: 1080, preview: true })) as { preview: { id: string }; outroLanguage: { label: string } }
    expect(made.outroLanguage.label).toBe('Inglês')
    const done = (await handlers.get(IPC.editor.approveShort)!({}, made.preview.id)) as { publication: { jobId: string } }
    expect(shortsRepository.get(done.publication.jobId)!.transcriptLanguage).toBe('en')

    musicRepository.saveCaptions(track.id, [], 'pt')
    expect(await language()).toEqual({ code: null, label: '', source: null })
    await expect(handlers.get(IPC.editor.makeShort)!({}, { projectId: project.id, startSec: 1, endSec: 5 })).rejects.toThrow('Escolha o idioma')
    await expect(handlers.get(IPC.editor.directShorts)!({}, { projectId: project.id, timeline: empty, count: 2 })).rejects.toThrow('Escolha o idioma')
    expect(await language('es')).toMatchObject({ code: 'es', source: 'chosen' })
    expect(await language()).toMatchObject({ code: 'es', source: 'chosen' })
  }, 90_000)

  it('sem cantor definido, avisa em vez de gerar um Short sem marca', async () => {
    const project = setup(null)
    await expect(handlers.get(IPC.editor.makeShort)!({}, { projectId: project.id, startSec: 1, endSec: 3 })).rejects.toThrow('Escolha o cantor')
  })

  it('Trecho 16:9 automático: dirige entre 45 e 90 s, gera prévia 16:9 e salva em Trechos 16x9 sem cadastrar como Short', async () => {
    const folder = path.join(root, 'trechos-16x9'); fs.mkdirSync(folder)
    const channel = channelRepository.create({ name: 'Daniel de Jesus', channelType: 'music', folderPath: folder, language: 'pt-BR' } as never)
    const source = path.join(root, 'clipe-60s.mp4')
    execFileSync(ffmpeg, ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=0x283848:s=640x360:d=60:r=24', '-pix_fmt', 'yuv420p', source])
    const project = editorRepository.createProject({ name: 'Clipe Horizontal', channelId: channel.id })
    const asset = editorRepository.createAsset({ projectId: project.id, kind: 'video', origin: 'file', name: 'clipe-60s', sourcePath: source, duration: 60, width: 640, height: 360, fps: 24, hasAudio: false })
    let timeline = insertAssetClip(createEmptyTimeline('16:9'), asset, { start: 0 }).timeline
    timeline = insertTextClip(timeline, 'classic-minimal', { start: 4, duration: 10, exactStart: true, title: 'A graça permanece firme sobre nós', subtitle: '' }).timeline
    editorRepository.updateProject(project.id, { timeline })

    ai.run.mockClear()
    ai.run.mockResolvedValue(JSON.stringify({
      shorts: [{
        start: 2, end: 50, idea: 'Refrão de grande impacto', hook: 'Ouça este refrão', look: 'warm', shots: [],
        outro: { scene: 1, layout: 'frame', accent: '#e8b765', font: 'serif', eyebrow: 'Clipe oficial', headline: 'Assista ao clipe inteiro', subline: 'Disponível no canal oficial', button: 'Ver completo' },
      }],
    }))

    const plan = (await handlers.get(IPC.editor.directShorts)!({}, { projectId: project.id, timeline, count: 2, aspect: '16:9' })) as {
      source: string
      shorts: Array<{ start: number; end: number; direction: Record<string, unknown> }>
    }
    expect(plan.source).toBe('ai')
    expect(plan.shorts).toHaveLength(1)
    expect(plan.shorts[0]!.end - plan.shorts[0]!.start).toBeGreaterThanOrEqual(45)
    expect(ai.run.mock.calls[0]![0]).toContain('16:9')
    expect(ai.run.mock.calls[0]![0]).toContain('45 a 90 s')

    const shortsBefore = shortsRepository.list().length
    const cut = plan.shorts[0]!
    const previewRes = (await handlers.get(IPC.editor.makeShort)!({}, {
      projectId: project.id,
      startSec: cut.start,
      endSec: cut.start + 4,
      aspect: '16:9',
      resolution: 720,
      preview: true,
      timeline,
      direction: cut.direction,
    })) as { outputPath: string; publication: unknown; preview?: { id: string; url: string }; outroLanguage?: { label: string } }
    expect(previewRes).toMatchObject({ outputPath: '', publication: null, outroLanguage: { label: 'Português' } })
    const previewFile = decodeURIComponent(new URL(previewRes.preview!.url).searchParams.get('p')!)
    expect(fs.statSync(previewFile).size).toBeGreaterThan(5000)

    // Confirma que a saída renderizada é realmente horizontal 16:9 (1280x720 em resolução 720p).
    const probeFrame = path.join(root, 'trecho-16x9-frame.png')
    execFileSync(ffmpeg, ['-y', '-v', 'error', '-ss', '1', '-i', previewFile, '-frames:v', '1', probeFrame])
    const pngHeader = fs.readFileSync(probeFrame)
    const width = pngHeader.readUInt32BE(16)
    const height = pngHeader.readUInt32BE(20)
    expect(width).toBe(1280)
    expect(height).toBe(720)

    const approved = (await handlers.get(IPC.editor.approveShort)!({}, previewRes.preview!.id)) as { outputPath: string; publication: unknown }
    expect(approved.publication).toBeNull()
    expect(path.basename(path.dirname(approved.outputPath))).toBe('Trechos 16x9')
    expect(path.basename(approved.outputPath)).toBe('A graça permanece firme sobre nós.mp4')
    expect(fs.existsSync(approved.outputPath)).toBe(true)
    expect(fs.existsSync(previewFile)).toBe(false)
    expect(shortsRepository.list().length).toBe(shortsBefore)
    expect(editorRepository.getProject(project.id)!.lastExportPath).toBeNull()
    expect(editorRepository.listAssets(project.id).map((a) => a.name)).not.toContain('Marca do Short · Daniel de Jesus')
  }, 90_000)
})
