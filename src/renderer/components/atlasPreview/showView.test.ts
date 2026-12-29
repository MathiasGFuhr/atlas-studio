import { describe, expect, it, vi } from 'vitest'
import type { PreviewShow, PreviewShowView, ShowSong } from '@shared/atlasPreview/show'
import { applyVisualToAll, assembleWarning, pauseShow, showAction, songStatusText, songTone } from './showView'

const song = (id: string, over: Partial<ShowSong> = {}): ShowSong => ({ previewId: id, name: 'Música ' + id, duration: 200, state: 'approved', staleVisual: false, scenes: 40, readyVideos: 0, flags: [], unchecked: 0, pending: 0, started: true, canGenerate: true, ...over })
const proof = (status: 'running' | 'review' | 'approved' | 'failed') => ({ previewId: 'a', revision: 1, sceneIds: ['1'], status })
const make = (songs: ShowSong[], show: Partial<PreviewShow> = {}, over: Partial<PreviewShowView> = {}): PreviewShowView => {
  const missing = songs.filter((s) => s.state !== 'ready').map((s) => s.name)
  return { songs, missing, canAssemble: !missing.length, proofStale: false, visualMissing: [], show: { id: 's', name: 'Ao vivo', leadId: 'a', songs: songs.map((s) => s.previewId), directedOrder: ['a'], images: 'idle', videos: { status: 'idle', queue: [] }, notes: {}, ...show } as PreviewShow, ...over }
}
const review = { state: 'review' as const, canGenerate: false }, ready = { state: 'ready' as const, canGenerate: false }

describe('situação da música', () => {
  it.each([
    [song('b', { state: 'needs-voices' }), 'Falta conferir quem canta'],
    [song('b', { staleVisual: true }), 'Visual diferente do show'],
    [song('b', { ...ready, flags: [{ sceneId: '1', problem: 'hands', note: '' }] }), '1 vídeo para conferir'],
    [song('b', { ...ready, pending: 2 }), 'A IA está conferindo 2 vídeos'],
    [song('b', { state: 'videos', readyVideos: 3 }), 'Vídeos: 3 de 40'],
    [song('b', { state: 'waiting' }), 'Na fila'],
  ])('%#', (s, text) => { expect(songStatusText(s, make([s]).show)).toBe(text) })
  it('antes da ideia, a principal pede a ideia e as outras esperam', () => {
    const show = make([song('a')], { directedOrder: undefined }).show
    expect(songStatusText(song('a', { state: 'waiting' }), show)).toBe('Falta aprovar a ideia'); expect(songStatusText(song('b', { state: 'waiting' }), show)).toBe('Espera a ideia')
  })
})

describe('cor da situação', () => {
  it('vídeos pela metade não aparecem como prontos', () => {
    expect(songTone(song('b'))).toBe('ok'); expect(songTone(song('b', { readyVideos: 3 }))).toBe('idle'); expect(songTone(song('b', { staleVisual: true }))).toBe('wait')
  })
})

describe('próxima ação do show', () => {
  it.each([
    ['imagens pausadas', make([song('a'), song('b', { state: 'paused', canGenerate: false })], { images: 'paused' }), 'images', 'Continuar'],
    ['música que não começou por um erro', make([song('a'), song('b', { state: 'problem', started: false, canGenerate: false })]), 'images', 'Continuar'],
    ['vídeos pausados', make([song('a'), song('b')], { videos: { status: 'paused', queue: [] }, proof: proof('approved') }), 'continue', 'Continuar os vídeos'],
    ['primeira aprovada, sem prova', make([song('a'), song('b', review)]), 'proof', 'Gerar a prova'],
    ['prova que falhou', make([song('a'), song('b')], { proof: proof('failed') }), 'proof', 'Tentar a prova de novo'],
    ['prova pronta', make([song('a'), song('b')], { proof: proof('review') }), 'see-proof', 'Ver a prova'],
    ['prova de cenas que mudaram', make([song('a'), song('b')], { proof: proof('review') }, { proofStale: true }), 'proof', 'Gerar a prova'],
    ['2 de 3 aprovadas', make([song('a'), song('b'), song('c', review)], { proof: proof('approved') }), 'videos', 'Gerar as 2 aprovadas'],
    ['todas aprovadas', make([song('a'), song('b')], { proof: proof('approved') }), 'videos', 'Gerar todas'],
    ['todas prontas', make([song('a', ready), song('b', ready)], { proof: proof('approved') }), 'assemble', 'Montar o show'],
    ['já montado', make([song('a', ready), song('b', ready)], { proof: proof('approved'), editorProjectId: 'e' }), 'open', 'Abrir no Editor'],
  ])('%s', (_name, view, kind, label) => { expect(showAction(view)).toMatchObject({ kind, label }) })
  it('sem o que fazer, diz o motivo', () => {
    expect(showAction(make([song('a', ready), song('b', review)], { proof: proof('approved') }))).toMatchObject({ kind: null, reason: 'Falta terminar: Música b.' })
    expect(showAction(make([song('a', review), song('b', review)]))).toMatchObject({ kind: null, reason: 'Aprove as cenas de uma música para gerar a prova.' })
    expect(showAction(make([song('a')], { proof: proof('running') }))).toMatchObject({ kind: null, reason: 'Gerando a prova.' })
    expect(showAction(make([song('a')], { proof: proof('approved'), videos: { status: 'running', queue: [] } }))).toMatchObject({ kind: null, reason: 'Gerando os vídeos, uma música por vez.' })
    expect(showAction(make([song('a', { state: 'waiting', canGenerate: false })], { directedOrder: undefined }))).toMatchObject({ kind: null, reason: 'Comece pela ideia, em "Música a".' })
  })
})

describe('montar antes de conferir', () => {
  it('avisa quantos vídeos faltam conferir ou têm apontamento, e fica quieto sem nenhum', () => {
    expect(assembleWarning([song('a', ready), song('b', ready)])).toBeNull()
    expect(assembleWarning([song('a', { ...ready, pending: 3 }), song('b', { ...ready, pending: 1, flags: [{ sceneId: '1', problem: 'hands', note: '' }] })])).toBe('A IA ainda está conferindo 4 vídeos e 1 vídeo tem defeito apontado.')
    expect(assembleWarning([song('a', { ...ready, unchecked: 1 })])).toBe('1 vídeo não foi conferido pela IA.')
  })
})

describe('pedidos para o show inteiro', () => {
  it('pausar para as imagens e os vídeos que estiverem rodando', async () => {
    const api = { pauseImages: vi.fn(async () => 'imagens'), pauseVideos: vi.fn(async () => 'vídeos') } as never as Parameters<typeof pauseShow>[0]
    const pause = async (show: Partial<PreviewShow>) => { vi.clearAllMocks(); await pauseShow(api, make([song('a')], show).show); return [vi.mocked(api.pauseImages).mock.calls.length, vi.mocked(api.pauseVideos).mock.calls.length] }
    expect(await pause({ images: 'running', videos: { status: 'running', queue: [] } })).toEqual([1, 1])
    expect(await pause({ images: 'running' })).toEqual([1, 0]); expect(await pause({ videos: { status: 'running', queue: [] } })).toEqual([0, 1]); expect(await pause({ images: 'running', proof: proof('running') })).toEqual([1, 1])
  })
  it('uma música ocupada não impede as outras de receber o visual', async () => {
    const apply = vi.fn(async (id: string) => { if (id === 'a') throw new Error('Espere as imagens desta música terminarem.') })
    await expect(applyVisualToAll([song('a'), song('b')], apply)).rejects.toThrow('Faltou "Música a": Espere as imagens desta música terminarem.')
    expect(apply.mock.calls.map((c) => c[0])).toEqual(['a', 'b'])
    await expect(applyVisualToAll([song('b')], apply)).resolves.toBeUndefined()
  })
})
