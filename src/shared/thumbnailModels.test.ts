import { describe, expect, it } from 'vitest'
import { dealThumbModels, thumbModel, thumbScene, THUMB_MODELS, type ThumbModel, type ThumbModelId } from './thumbnailModels'
import { framePhotos, THUMB_ZONES } from './thumbnailType'

const ids = (list: readonly ThumbModel[] | undefined) => (list ?? []).map(m => m.id)

describe('repertório de composições', () => {
  it('são muitas ideias, e o retrato de um lado com texto do outro é só uma delas', () => {
    expect(THUMB_MODELS.length).toBeGreaterThanOrEqual(18)
    expect(new Set(THUMB_MODELS.map(m => m.id)).size).toBe(THUMB_MODELS.length)
    expect(THUMB_MODELS.filter(m => m.crop === 'side')).toHaveLength(1)
    for (const m of THUMB_MODELS) for (const z of m.zones) expect(THUMB_ZONES).toHaveProperty(z)
  })
  it('o pedido ao gerador de fotos só afirma o que a imagem mostra', () => {
    for (const m of THUMB_MODELS) expect(m.shot).not.toMatch(/\b(no|not|without|avoid|never)\b/i)
  })
  it('dez músicas seguidas, de canais diferentes, nunca repetem a composição da música anterior', () => {
    let recent: ThumbModelId[] = ['side-portrait'], before: string[] = []
    const seen = new Set<string>()
    for (let song = 0; song < 10; song += 1) {
      const deal = dealThumbModels({ recent, seed: `musica-${song}`, frames: 20, hasBand: true })
      const chosen = (['performance', 'cinematic', 'editorial'] as const).map(p => ids(deal[p])[song % 3]!)
      for (const id of chosen) { expect(before).not.toContain(id); seen.add(id) }
      recent = [...recent, ...chosen as ThumbModelId[]]; before = chosen
    }
    expect(seen.size).toBeGreaterThanOrEqual(14)
  })
  it('músicas diferentes recebem mãos diferentes mesmo sem histórico', () => {
    const hands = new Set(Array.from({ length: 8 }, (_, i) => ids(dealThumbModels({ recent: [], seed: `m${i}`, frames: 20, hasBand: true }).editorial).join()))
    expect(hands.size).toBeGreaterThan(3)
  })
  it('só oferece montagem quando há quadros e banda quando há músicos', () => {
    const all = Array.from({ length: 12 }, (_, i) => dealThumbModels({ recent: [], seed: `x${i}`, frames: 0, hasBand: false }))
    const offered = new Set(all.flatMap(d => [...ids(d.performance), ...ids(d.editorial)]))
    for (const id of ['photo-wall', 'split', 'band-line']) expect(offered.has(id)).toBe(false)
  })
  it('outra versão da mesma proposta não recebe a composição que já existe', () => {
    const deal = dealThumbModels({ recent: [], seed: 's', frames: 9, hasBand: true, only: 'cinematic', except: ['object', 'through'] })
    expect(Object.keys(deal)).toEqual(['cinematic'])
    expect(ids(deal.cinematic)).not.toContain('object'); expect(ids(deal.cinematic)).not.toContain('through')
  })
  it('a mesma montagem em duas músicas sai com outra planta', () => {
    for (const id of ['poster', 'wall', 'split'] as const) expect(thumbScene(id, 0)).not.toEqual(thumbScene(id, 1))
    expect(thumbModel(undefined).id).toBe('side-portrait')
  })
})

describe('enquadramento por composição', () => {
  const photo = { width: 1376, height: 768 }, face = { x: 0.4, y: 0.1, w: 0.12, h: 0.25 }
  const frame = (model: ThumbModelId, extra: object = {}) => framePhotos({ model, variant: 0, faces: [face], extraFaces: [], ...extra }, [photo, photo, photo], 'bottom')
  it('plano aberto fica aberto; o close corta perto', () => {
    expect(frame('open-stage').panes[0]!.crop).toMatchObject({ w: expect.closeTo(0.992, 2) })
    expect(frame('extreme-close').panes[0]!.crop.w).toBeLessThan(0.62)
  })
  it('a montagem usa as outras fotos e devolve os rostos no lugar em que ficaram', () => {
    const wall = frame('photo-wall', { extraFaces: [[{ x: 0.4, y: 0.3, w: 0.1, h: 0.2 }], []] })
    expect(wall.panes.map(p => p.photo).sort()).toEqual([0, 1, 2])
    expect(wall.faces).toHaveLength(2)
    for (const f of wall.faces) { expect(f.x).toBeGreaterThan(0); expect(f.x + f.w).toBeLessThan(1) }
    // Quadro que sumiu do disco: a montagem sai com as fotos que restam.
    expect(framePhotos({ model: 'photo-wall', variant: 0, faces: [face], extraFaces: [] }, [photo], 'bottom').panes).toHaveLength(1)
  })
})
