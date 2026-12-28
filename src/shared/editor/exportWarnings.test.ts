import { describe, expect, it } from 'vitest'
import { describeExportWarnings, exportWarnings } from './exportWarnings'
import type { EditorClip, EditorTimeline } from './types'

const clip = (id: string, trackId: string, start: number, length: number, patch: Partial<EditorClip> = {}): EditorClip =>
  ({ id, trackId, assetId: id, start, inPoint: 0, outPoint: length, role: 'media', ...patch }) as EditorClip
const timeline = (clips: EditorClip[], hidden = false): EditorTimeline => ({
  aspect: '16:9', fps: 30, watermarks: [], clips,
  tracks: [
    { id: 'v', kind: 'video', name: 'Cantor', muted: true, locked: false, hidden },
    { id: 'a', kind: 'audio', name: 'Música', muted: false, locked: true, hidden: false },
  ],
})

describe('avisos antes de exportar', () => {
  it('aponta os trechos que sairiam sem imagem, inclusive o final da música', () => {
    const t = timeline([clip('m', 'a', 0, 12), clip('1', 'v', 0, 8), clip('2', 'v', 9, 2)])
    expect(exportWarnings(t).gaps).toEqual([{ start: 8, end: 9 }, { start: 11, end: 12 }])
  })

  it('ignora folga de um quadro, título sobre fundo preto e olha só o trecho pedido', () => {
    const t = timeline([clip('m', 'a', 0, 12), clip('t', 'v', 0, 2, { role: 'text' }), clip('1', 'v', 2, 4), clip('2', 'v', 6.034, 2.966)])
    expect(exportWarnings(t).gaps).toEqual([{ start: 9, end: 12 }])
    expect(exportWarnings(t, { start: 1, end: 7 }).gaps).toEqual([])
  })

  it('faixa escondida não conta como imagem', () => {
    expect(exportWarnings(timeline([clip('m', 'a', 0, 5), clip('1', 'v', 0, 5)], true)).gaps).toEqual([{ start: 0, end: 5 }])
  })

  it('avisa canto fora de sincronia e resume tudo em frases curtas', () => {
    const t = timeline([clip('m', 'a', 0, 70), clip('1', 'v', 0, 61), clip('2', 'v', 65, 5, { syncAnchorSec: 63 })])
    const found = exportWarnings(t)
    expect(found.outOfSync).toEqual([{ clipId: '2', start: 65, drift: 2 }])
    expect(describeExportWarnings(found)).toEqual([
      '1 trecho sem imagem (tela preta): 1:01–1:05.',
      '1 clipe de canto fora de sincronia: 1:05.',
    ])
    expect(describeExportWarnings({ gaps: [], outOfSync: [] })).toEqual([])
  })
})
