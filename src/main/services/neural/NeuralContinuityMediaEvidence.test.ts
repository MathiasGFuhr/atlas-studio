import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { captureNeuralContinuityMedia } from './NeuralContinuityMediaEvidence'

describe('Neural Continuity — evidência física local limitada', () => {
  let dir: string, root: string, source: string
  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'neural-media-'))
    root = path.join(dir, 'editor')
    await fs.mkdir(path.join(root, 'project'), { recursive: true })
    source = path.join(root, 'project', 'scene.mp4')
    await fs.writeFile(source, 'take A')
  })
  afterEach(async () => { await fs.rm(dir, { recursive: true, force: true }) })
  const asset = (source_path: string, id = 'asset') => ({id, source_path, kind: 'video'})
  const capture = (assets = [asset(source)], check: () => boolean | Promise<boolean> = () => true) =>
    captureNeuralContinuityMedia(root, 'project', assets, check)

  it('captura todos os bytes e detecta alteração de mesmo tamanho, sem persistir caminho', async () => {
    const first = await capture()
    expect(first).toMatchObject({ status: 'captured', assetCount: 1, digest: expect.stringMatching(/^[a-f0-9]{64}$/) })
    expect(JSON.stringify(first)).not.toContain(source)
    expect(await capture()).toEqual(first)
    await fs.writeFile(source, 'take B')
    const next = await capture()
    expect(next.status).toBe('captured')
    expect(next.digest).not.toBe(first.digest)
    await fs.unlink(source)
    expect(await capture()).toEqual({ status: 'unavailable', assetCount: 1 })
  })
  it('recusa inventário parcial, arquivo fora do projeto, duplicado ou incompatível', async () => {
    const other = path.join(dir, 'outside.mp4')
    await fs.writeFile(other, 'other')
    expect(await capture([asset(source), asset(other, 'other')])).toEqual({ status: 'unavailable', assetCount: 2 })
    expect((await capture([asset(source), asset(source)])).status).toBe('unavailable')
    expect((await capture([{...asset(source),kind:'audio'}])).status).toBe('unavailable')
    expect(await capture([])).toEqual({ status: 'empty', assetCount: 0 })
    await fs.truncate(source, 64 * 1024 * 1024 + 1)
    expect((await capture()).status).toBe('unavailable')
  })
  it('recusa hardlink e (onde suportado) symlink', async () => {
    const other = path.join(dir, 'outside.mp4')
    await fs.writeFile(other, 'outside')
    await fs.unlink(source)
    await fs.link(other, source)
    expect((await capture()).status).toBe('unavailable')
    await fs.unlink(source)
    if (process.platform !== 'win32') {
      await fs.symlink(other, source)
      expect((await capture()).status).toBe('unavailable')
    }
  })
  it('interrompe captura concorrente ou revogada sem publicar digest parcial', async () => {
    let release!: () => void
    const wait = new Promise<void>(resolve => { release = resolve })
    const first = capture([asset(source)], async () => { await wait; return false })
    expect(await capture()).toEqual({status:'unavailable',assetCount:1})
    release()
    expect(await first).toEqual({status:'unavailable',assetCount:1})
    expect((await capture()).status).toBe('captured')
  })
  it('invalida arquivo substituído no meio da captura ou autorização', async () => {
    const check = vi.fn(async () => {
      if (check.mock.calls.length === 4) await fs.writeFile(source, 'changed')
      return true
    })
    expect((await capture([asset(source)], check)).status).toBe('unavailable')
  })
})
