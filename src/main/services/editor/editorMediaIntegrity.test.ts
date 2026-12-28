import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createEmptyTimeline, insertAssetClip } from '../../../shared/editor/timelineOps'
import { toUserFacingError } from '../../../shared/userFacingError'
import type { EditorTimeline } from '../../../shared/editor/types'
import { runFfmpegResult } from '../audio/ffmpeg'

const repository = vi.hoisted(() => ({ getProject: vi.fn(), listAssets: vi.fn(), setLastExport: vi.fn() }))
vi.mock('../../repositories/editorRepository', () => ({ editorRepository: repository }))
import { exportEditorClipCuts, exportEditorProject } from './editorExport'
import { assertEditorMediaReadable } from './editorMediaIntegrity'

const SCENE_23 = '23-a638841a-a3e3-4c6a-9d7b-7458067008e5.mp4'
let root: string
let good: string
/** O caso real: o PC caiu e o disco guardou só o começo do arquivo; o resto virou zeros. */
let lost: string
/** Índice no começo do arquivo: o cabeçalho abre normalmente, mas não há imagem. */
let hollow: string

const keepHead = (source: string, target: string, bytes: number) => {
  const data = fs.readFileSync(source)
  data.fill(0, bytes)
  fs.writeFileSync(target, data)
}
const make = async (args: string[], target: string) => {
  const ff = await runFfmpegResult(['-y', ...args, target], { timeoutMs: 60_000 })
  expect(ff.code, ff.stderr).toBe(0)
  return target
}
const video = (name: string, extra: string[] = []) =>
  make(['-f', 'lavfi', '-i', 'testsrc=s=160x90:r=24:d=2', '-an', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', ...extra], path.join(root, name))

beforeAll(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-editor-integrity-'))
  good = await video('boa.mp4')
  lost = path.join(root, SCENE_23)
  keepHead(good, lost, 48)
  const fast = await video('rapida.mp4', ['-movflags', '+faststart'])
  hollow = path.join(root, 'oca.mp4')
  keepHead(fast, hollow, fs.readFileSync(fast).indexOf('mdat') + 4)
}, 60_000)
afterAll(() => fs.rmSync(root, { recursive: true, force: true }))
beforeEach(() => repository.setLastExport.mockReset())

const asset = (id: string, sourcePath: string, kind: 'video' | 'audio' | 'image' = 'video') => ({
  id, name: path.basename(sourcePath), kind, sourcePath, hasAudio: false,
})
/** `boa` em 0 s e a mídia testada em 70,426 s, como na montagem que falhou. */
function mountWith(source: string): EditorTimeline {
  let timeline = insertAssetClip(createEmptyTimeline('16:9'), { id: 'ok', kind: 'video', duration: 2 }).timeline
  timeline = insertAssetClip(timeline, { id: 'bad', kind: 'video', duration: 2 }).timeline
  timeline = { ...timeline, clips: timeline.clips.map((clip) => (clip.assetId === 'bad' ? { ...clip, start: 70.426 } : clip)) }
  repository.getProject.mockReturnValue({ id: 'editor-1', timeline })
  repository.listAssets.mockReturnValue([asset('ok', good), asset('bad', source)])
  return timeline
}

describe('Mídia corrompida na exportação', () => {
  it('diz qual cena está corrompida e onde ela fica, sem erro técnico nem arquivo pela metade', async () => {
    mountWith(lost)
    const outputDir = fs.mkdtempSync(path.join(root, 'saida-'))
    const failure = await exportEditorProject({
      projectId: 'editor-1', outputPath: path.join(outputDir, 'final.mp4'), resolution: 720, onProgress: () => undefined,
    }).then(() => null, (error: Error) => error)
    expect(failure?.message).toContain('cena 23 (1:10)')
    expect(failure?.message).not.toMatch(/moov|a638841a/)
    expect(toUserFacingError(failure)).toBe(failure?.message)
    expect(fs.readdirSync(outputDir)).toEqual([])
    expect(repository.setLastExport).not.toHaveBeenCalled()
  }, 60_000)

  it('avisa também ao exportar as cenas cortadas, antes de gravar a primeira', async () => {
    mountWith(lost)
    const outputDir = fs.mkdtempSync(path.join(root, 'cortes-'))
    await expect(exportEditorClipCuts({ projectId: 'editor-1', outputDir, onProgress: () => undefined })).rejects.toThrow('cena 23 (1:10)')
    expect(fs.readdirSync(outputDir)).toEqual([])
  }, 60_000)

  it('pega o vídeo que abre, mas não tem imagem', async () => {
    await expect(assertEditorMediaReadable([asset('bad', hollow)], [])).rejects.toThrow('oca.mp4')
  }, 60_000)

  it('aceita vídeo, áudio e imagem em bom estado', async () => {
    const sound = await make(['-f', 'lavfi', '-i', 'sine=frequency=440:duration=1'], path.join(root, 'musica.wav'))
    const photo = await make(['-f', 'lavfi', '-i', 'color=c=red:s=64x64:d=1', '-frames:v', '1'], path.join(root, 'foto.png'))
    await expect(
      assertEditorMediaReadable([asset('v', good), asset('a', sound, 'audio'), asset('i', photo, 'image')], []),
    ).resolves.toBeUndefined()
  }, 60_000)

  it('lista várias em ordem da timeline e cabe no aviso da tela', async () => {
    const names = ['31.mp4', '7.mp4', 'um nome de arquivo muito comprido que ocuparia o aviso inteiro sozinho.mp4', '9.mp4', '12.mp4']
    const assets = names.map((name, i) => asset(`m${i}`, path.join(root, name)))
    const clips = assets.map(({ id }, i) => ({ assetId: id, start: 100 - i * 10 }))
    const failure = await assertEditorMediaReadable(assets, clips, async () => 'corrupted').then(() => null, (error: Error) => error)
    expect(failure?.message).toMatch(/^5 mídias corrompidas: cena 12 \(1:00\), cena 9 \(1:10\), .+ e mais 2\./)
    expect(toUserFacingError(failure)).toBe(failure?.message)
  })

  it('não acusa a mídia quando a própria checagem não termina', async () => {
    await expect(
      assertEditorMediaReadable([asset('v', good)], [], async () => { throw new Error('tempo esgotado') }),
    ).resolves.toBeUndefined()
  })
})
