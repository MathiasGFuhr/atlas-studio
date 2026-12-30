import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runFfmpeg } from '../audio/ffmpeg'
import { extractBinaryImageDimensions } from '../aiStudio/referenceTransportOptimizer'
import { frameSheets, liveDirectorVisualReferences, montageFrames, montageVisualReferences, referenceThumbs } from './thumbnailFrames'

let root = ''
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-thumb-frames-')) })
afterEach(() => fs.rmSync(root, { recursive: true, force: true }))
const image = (name: string) => { const file = path.join(root, name); fs.writeFileSync(file, 'x'); return file }
const plan = (id: string, sourceProjectId: string, updatedAt: string, scenes: object[], extra: object = {}) => {
  fs.mkdirSync(path.join(root, 'previews', id), { recursive: true })
  fs.writeFileSync(path.join(root, 'previews', id, 'plan.json'), JSON.stringify({ sourceProjectId, updatedAt, scenes, ...extra }))
}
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
  it('extrai somente as referências geradas no Visual do clipe e ignora fichas do canal, versões antigas e rascunhos vazios', () => {
    const channelSheet = image('channel-sheet.png')
    const oldLook = image('look-v1.png')
    const look = image('look-v2.png')
    const band = image('band-clipe.png')
    const stage = image('palco-clipe.png')
    const audience = image('plateia-clipe.png')
    const prop = image('copo.png')
    const front = image('frontal.png')
    plan('completa', 'm', '2026-12-20', [], {
      references: [
        { id: 'src-channel', name: 'CharacterSheet · Maggie', role: 'singer', path: channelSheet },
        { id: 'ref-look-v1', name: 'Look · Maggie', role: 'singer', path: oldLook },
        { id: 'ref-look-v2', name: 'Look · Maggie', role: 'singer', path: look },
        { id: 'ref-band', name: 'BandSheet · figurino e instrumentos', role: 'band', path: band },
        { id: 'ref-stage', name: 'Palco / cenário vazio', role: 'stage', path: stage },
        { id: 'ref-aud', name: 'Plateia · vista do palco', role: 'stage', path: audience },
        { id: 'ref-prop', name: 'Copo de uísque', role: 'object', path: prop },
        { id: 'ref-front', name: 'Palco completo · frontal', role: 'camera', path: front },
      ],
      automation: {
        references: [
          { key: 'stage', title: 'Palco / cenário vazio', role: 'stage', sourceIds: [], referenceId: 'ref-stage', status: 'ready' },
          { key: 'singer', title: 'Look · Maggie', role: 'singer', sourceIds: ['src-channel'], referenceId: 'ref-look-v2', historyReferenceIds: ['ref-look-v1'], status: 'ready' },
          { key: 'audience', title: 'Plateia · vista do palco', role: 'stage', sourceIds: [], referenceId: 'ref-aud', status: 'ready' },
          { key: 'band', title: 'BandSheet · figurino e instrumentos', role: 'band', sourceIds: [], referenceId: 'ref-band', status: 'ready' },
          { key: 'object-whiskey', title: 'Copo de uísque', role: 'object', sourceIds: [], referenceId: 'ref-prop', status: 'ready' },
          { key: 'front', title: 'Palco completo · frontal', role: 'camera', sourceIds: [], referenceId: 'ref-front', status: 'ready' },
          { key: 'missing', title: 'Em fila', role: 'object', sourceIds: ['src-channel'], status: 'queued' },
        ],
      },
    })
    // Rascunho mais recente mas sem referências geradas não pode apagar o Visual da montagem pronta.
    plan('rascunho', 'm', '2026-12-29', [], {
      references: [{ id: 'only-channel', name: 'CharacterSheet · Maggie', role: 'singer', path: channelSheet }],
      automation: { references: [{ key: 'singer', title: 'Look · Maggie', role: 'singer', sourceIds: ['only-channel'], status: 'waiting' }] },
    })

    const refs = montageVisualReferences(path.join(root, 'previews'), 'm', new Set([path.resolve(channelSheet).toLowerCase()]))
    expect(refs).toEqual([
      { key: 'singer', name: 'Look · Maggie', role: 'singer', path: look },
      { key: 'band', name: 'BandSheet · figurino e instrumentos', role: 'band', path: band },
      { key: 'stage', name: 'Palco / cenário vazio', role: 'stage', path: stage },
      { key: 'object-whiskey', name: 'Copo de uísque', role: 'object', path: prop },
      { key: 'audience', name: 'Plateia · vista do palco', role: 'audience', path: audience },
      { key: 'front', name: 'Palco completo · frontal', role: 'camera', path: front },
    ])
  })
  it('em montagem manual ou Live Director ignora fichas oficiais do canal e aproveita referências próprias do clipe', () => {
    const channelSheet = image('canal-oficial.png')
    const clipLook = image('manual-look.png')
    const clipStage = image('manual-stage.png')
    plan('manual', 'm2', '2026-12-28', [], {
      references: [
        { id: 'c1', name: 'CharacterSheet · Maggie', role: 'singer', path: channelSheet },
        { id: 'c2', name: 'BandSheet', role: 'band', path: channelSheet },
        { id: 'l1', name: 'Look · Maggie', role: 'singer', path: clipLook },
        { id: 's1', name: 'Bar na estrada', role: 'stage', path: clipStage },
      ],
    })
    expect(montageVisualReferences(path.join(root, 'previews'), 'm2')).toEqual([
      { key: 'l1', name: 'Look · Maggie', role: 'singer', path: clipLook },
      { key: 's1', name: 'Bar na estrada', role: 'stage', path: clipStage },
    ])

    const ldDir = path.join(root, 'live-director')
    fs.mkdirSync(ldDir, { recursive: true })
    fs.writeFileSync(path.join(ldDir, 'm3.json'), JSON.stringify({
      schemaVersion: 1,
      projectId: 'm3',
      references: [
        { id: 'r0', role: 'singer', label: 'Foto do canal', filePath: channelSheet, source: 'artist_existing', approved: true },
        { id: 'r1', role: 'venue', label: 'Teatro escuro', filePath: clipStage, source: 'flow_generated', approved: true },
        { id: 'r2', role: 'singer', label: 'Look do show', filePath: clipLook, source: 'flow_generated', approved: true },
      ],
    }))
    expect(liveDirectorVisualReferences(ldDir, 'm3')).toEqual([
      { key: 'r2', name: 'Look do show', role: 'singer', path: clipLook },
      { key: 'r1', name: 'Teatro escuro', role: 'stage', path: clipStage },
    ])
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
