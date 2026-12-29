import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runFfmpeg } from '../audio/ffmpeg'
import { extractBinaryImageDimensions } from '../aiStudio/referenceTransportOptimizer'
import { frameSheets, montageFrames, referenceThumbs } from './thumbnailFrames'

let root = ''
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-thumb-frames-')) })
afterEach(() => fs.rmSync(root, { recursive: true, force: true }))
const image = (name: string) => { const file = path.join(root, name); fs.writeFileSync(file, 'x'); return file }
const plan = (id: string, sourceProjectId: string, updatedAt: string, scenes: object[]) => { fs.mkdirSync(path.join(root, 'previews', id), { recursive: true }); fs.writeFileSync(path.join(root, 'previews', id, 'plan.json'), JSON.stringify({ sourceProjectId, updatedAt, scenes })) }
const scene = (file: string, track = 'singer') => ({ title: 'Refrão', track, images: [{ id: 'i', path: file }], activeImageId: 'i' })

describe('quadros para as thumbs', () => {
  it('usa a montagem mais recente desta música e ignora as outras e as imagens que sumiram', () => {
    const old = image('old.jpg'), current = image('new.jpg')
    plan('a', 'm', '2026-12-01', [scene(old)])
    plan('b', 'm', '2026-12-20', [scene(current, 'band'), scene(path.join(root, 'sumiu.jpg'))])
    plan('c', 'outra', '2026-12-25', [scene(old)])
    expect(montageFrames(path.join(root, 'previews'), 'm')).toEqual([{ path: current, track: 'band', title: 'Refrão' }])
    expect(montageFrames(path.join(root, 'nao-existe'), 'm')).toEqual([])
  })
  it('monta folhas numeradas de até 12 quadros', async () => {
    const file = path.join(root, 'quadro.jpg')
    await runFfmpeg(['-y', '-f', 'lavfi', '-i', 'testsrc=s=640x360', '-frames:v', '1', file])
    const sheets = await frameSheets(Array.from({ length: 13 }, () => ({ path: file, track: 'singer' as const, title: '' })), path.join(root, 'folhas'))
    expect(sheets).toHaveLength(2)
    expect(extractBinaryImageDimensions(fs.readFileSync(sheets[0]!))).toMatchObject({ width: 960, height: 720 })
  })
  it('só guarda miniatura JPEG de vídeo do YouTube e segue sem as que falham', async () => {
    const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(3000)])
    const fetchImpl = vi.fn(async (url: string) => url.includes('aaaaaaaaaaa') ? new Response(jpeg) : new Response('<html>', { status: 200 }))
    const reference = (id: string) => ({ title: id, channel: 'c', url: `https://www.youtube.com/watch?v=${id}`, why: '' })
    const found = await referenceThumbs([reference('aaaaaaaaaaa'), reference('bbbbbbbbbbb'), { title: 'x', channel: 'c', url: 'https://example.com/x.jpg', why: '' }], path.join(root, 'refs'), fetchImpl as unknown as typeof fetch)
    expect(found.map(f => f.reference.title)).toEqual(['aaaaaaaaaaa'])
    expect(fetchImpl.mock.calls.every(([url]) => url.startsWith('https://i.ytimg.com/vi/'))).toBe(true)
  })
})
