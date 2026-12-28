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
    expect(ai.run.mock.calls.at(-1)![0]).toContain('- Let every bell answer')
    // Sem IA, avisa e ainda entrega.
    ai.run.mockRejectedValue(new Error('IA desconectada'))
    expect(await handlers.get(IPC.editor.directShorts)!({}, { projectId: project.id, timeline, count: 2 })).toMatchObject({ source: 'local', notice: 'IA desconectada' })
  }, 90_000)

  it('a IA remonta o trecho com cenas do clipe inteiro, na letra e no canto certos, e corrige o que viu no resultado', async () => {
    const folder = path.join(root, 'montagem'); fs.mkdirSync(folder)
    const channel = channelRepository.create({ name: 'Daniel de Jesus', channelType: 'music', folderPath: folder, language: 'pt-BR' } as never)
    const project = editorRepository.createProject({ name: 'Meus passos', channelId: channel.id })
    // Cinco cenas de cores diferentes, cada uma com um assunto claro na direita.
    const colors = ['0x802020', '0x208020', '0x202080', '0x808020', '0x208080']
    let timeline = createEmptyTimeline('16:9', 24)
    const assets = colors.map((color, i) => {
      const source = path.join(root, `cor-${i}.mp4`)
      execFileSync(ffmpeg, ['-y', '-v', 'error', '-f', 'lavfi', '-i', `color=${color}:s=640x360:d=5:r=24`, '-vf', 'drawbox=x=520:y=60:w=80:h=240:color=0xffffff:t=fill', '-pix_fmt', 'yuv420p', source])
      const asset = editorRepository.createAsset({ projectId: project.id, kind: 'video', origin: 'file', name: `cena ${i}`, sourcePath: source, duration: 5, width: 640, height: 360, fps: 24, hasAudio: false })
      timeline = insertAssetClip(timeline, asset, { start: i * 5 }).timeline
      return asset
    })
    timeline = insertTextClip(timeline, 'classic-minimal', { start: 6, duration: 6, exactStart: true, title: 'Pois quem firmou meus passos nunca deixa de guardar', subtitle: '' }).timeline
    timeline = { ...timeline, clips: timeline.clips.map((clip) => (clip.text ? { ...clip, text: { ...clip.text, yPercent: 82 } } : clip)) }
    const saved = editorRepository.updateProject(project.id, { timeline })!
    const outro = { scene: 2, layout: 'verse', accent: '#e8b765', font: 'sans', eyebrow: '', headline: 'Ele guarda você', subline: 'Ouça inteira no canal', button: 'Ouvir' }
    const none = { second: 0, secondFrom: 0, secondX: 0.5, secondY: 0.45 }
    ai.run.mockReset()
    ai.run.mockImplementation(async (prompt: string) => {
      if (prompt.includes('diretor que aprova')) return JSON.stringify({ fixes: [{ shot: 1, focusX: 0.875, focusY: 0.5, framing: 'wide', scene: 0, from: 0 }], lyricsPosition: 'low' })
      if (prompt.includes('montador premiado')) return JSON.stringify({
        singing: [2, 3],
        shots: [
          { at: 5, scene: 5, from: 1, framing: 'wide', focusX: 0.5, focusY: 0.5, move: 'push', hit: 'none', join: 'cut', ...none },
          { at: 6.5, scene: 2, from: 0, framing: 'medium', focusX: 0.87, focusY: 0.5, move: 'still', hit: 'flash', join: 'cut', ...none },
          { at: 8, scene: 1, from: 0, framing: 'wide', focusX: 0.87, focusY: 0.5, move: 'still', hit: 'none', join: 'whip', ...none, second: 4 },
          { at: 10, scene: 3, from: 0, framing: 'close', focusX: 0.87, focusY: 0.5, move: 'punch', hit: 'shake', join: 'whip', ...none },
        ],
        lyrics: { style: 'impact', position: 'low', emphasis: ['passos', 'guardar'] },
      })
      return JSON.stringify({ shorts: [{ start: 0, end: 3, idea: 'Passos firmes', hook: 'Ele não te soltou', look: 'rich', shots: [{ scene: 2, focusX: 0.87, focusY: 0.5, move: 'push' }], outro }] })
    })
    const range = { start: 5, end: 15 }
    const plan = (await handlers.get(IPC.editor.directShorts)!({}, { projectId: project.id, timeline, count: 1, range, notes: 'mais closes' })) as { shorts: Array<{ start: number; end: number; direction: object }> }
    expect(plan.shorts).toMatchObject([range])
    const made = (await handlers.get(IPC.editor.makeShort)!({}, { projectId: project.id, startSec: 5, endSec: 15, resolution: 720, preview: true, timeline, direction: plan.shorts[0].direction, notes: 'mais closes' })) as { preview: { id: string; url: string }; edit: object }
    expect(made.edit).toMatchObject({ source: 'ai', revised: true, notice: null })
    expect(ai.run.mock.calls.filter(([prompt]) => prompt.includes('mais closes'))).toHaveLength(2)
    expect(editorRepository.getProject(project.id)!.timeline).toEqual(saved.timeline)
    expect(assets).toHaveLength(5)

    const file = decodeURIComponent(new URL(made.preview.url).searchParams.get('p')!)
    const frames = process.env.ATLAS_SHORT_FRAMES ?? root
    for (const at of ['0.7', '1.55', '2.4', '3.9', '6', '8.8']) execFileSync(ffmpeg, ['-y', '-v', 'error', '-ss', at, '-i', file, '-frames:v', '1', '-vf', 'scale=360:-1', path.join(frames, `montagem-${at}.png`)])
    const pixel = (at: string, x: number, y: number) => [...execFileSync(ffmpeg, ['-v', 'error', '-ss', at, '-i', file, '-frames:v', '1', '-vf', `crop=16:16:${x}:${y},scale=1:1`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'])]
    // Abre com a quinta cena, que no clipe só aparece aos 20 s, e a revisão trouxe o assunto para o meio.
    expect(Math.min(...pixel('0.7', 340, 700))).toBeGreaterThan(170)
    const [r, g, b] = pixel('0.7', 40, 700)
    expect(Math.min(g!, b!)).toBeGreaterThan(r! + 40)
    // Aos 6,5 s da música, a segunda cena, no lugar dela.
    const sung = pixel('2.4', 40, 700)
    expect(sung[1]).toBeGreaterThan(Math.max(sung[0]!, sung[2]!) + 40)
    // Tela dividida: duas cenas ao mesmo tempo.
    const top = pixel('3.9', 40, 300), bottom = pixel('3.9', 40, 1150)
    expect(top[0]).toBeGreaterThan(top[1]! + 40)
    expect(bottom[1]).toBeGreaterThan(bottom[2]! + 40)

    // Aos 5 s a tela dividida acaba nas duas metades no mesmo quadro.
    for (const y of [300, 1150]) {
      const [red, green, blue] = pixel('5', 40, y)
      expect(blue).toBeGreaterThan(Math.max(red!, green!) + 40)
    }

    const done = (await handlers.get(IPC.editor.approveShort)!({}, made.preview.id)) as { outputPath: string }
    expect(path.basename(done.outputPath)).toBe('Pois quem firmou meus passos nunca deixa de guardar.mp4')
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
})
