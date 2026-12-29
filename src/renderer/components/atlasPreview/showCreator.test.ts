import { describe, expect, it } from 'vitest'
import type { PreviewCatalogItem } from '@shared/atlasPreview/contracts'
import type { PreviewShowView } from '@shared/atlasPreview/show'
import { groupShows, moveSong, showCardProgress, showCreatorProblem, songsOfSinger } from './showCreator'

const item = (id: string, showId?: string) => ({ id, name: 'Música ' + id, duration: 100, updatedAt: `2026-12-0${id}`, channelName: 'Daniel', approvedRevision: null, ...(showId ? { showId } : {}) }) as PreviewCatalogItem
const view = (id: string, songs: string[]) => ({ show: { id, name: 'Ao vivo', leadId: songs[0], songs }, songs: songs.map((s, i) => ({ previewId: s, name: 'Música ' + s, duration: 100, state: i ? 'approved' : 'ready' })) }) as unknown as PreviewShowView

describe('criar show', () => {
  it('diz por que o botão está apagado', () => {
    const songs = [{ trackId: '1' }, { trackId: '2' }]
    expect(showCreatorProblem({ singerId: '', secondId: null, songs })).toBe('Escolha o cantor.')
    expect(showCreatorProblem({ singerId: 'c', secondId: '', songs })).toBe('Escolha o segundo cantor.')
    expect(showCreatorProblem({ singerId: 'c', secondId: null, songs: songs.slice(1) })).toBe('Adicione pelo menos 2 músicas.')
    expect(showCreatorProblem({ singerId: 'c', secondId: null, songs })).toBeNull()
  })
  it('oferece só músicas do cantor que ainda não entraram', () => {
    const source = (id: string, channelId: string | null) => ({ id, name: id, channelId, channelName: null, tracks: [{ id: 't' + id, name: 'Faixa ' + id, duration: 10 }] })
    expect(songsOfSinger([source('1', 'c'), source('2', 'c'), source('3', 'x'), source('4', null)], 'c', ['t1']).map((s) => s.trackId)).toEqual(['t2'])
  })
  it('sobe e desce sem sair da lista', () => {
    expect(moveSong(['a', 'b', 'c'], 0, 1)).toEqual(['b', 'a', 'c']); expect(moveSong(['a', 'b'], 0, -1)).toEqual(['a', 'b'])
  })
})

describe('catálogo', () => {
  it('junta as músicas do show em um cartão e não mexe no clipe comum', () => {
    const clip = item('4'), cards = groupShows([item('1', 's'), clip, item('2', 's'), item('3', 's')], [view('s', ['1', '2', '3'])])
    expect(cards).toHaveLength(2)
    expect(cards[0]).toMatchObject({ kind: 'show', updatedAt: '2026-12-03' }); expect(cards[1]).toEqual({ kind: 'clip', preview: clip })
  })
  it('show que não abriu deixa as músicas visíveis', () => {
    expect(groupShows([item('1', 's'), item('2', 's')], []).map((c) => c.kind)).toEqual(['clip', 'clip'])
  })
  it('conta as músicas prontas', () => { expect(showCardProgress(view('s', ['1', '2']))).toBe('1 de 2 músicas prontas') })
})
