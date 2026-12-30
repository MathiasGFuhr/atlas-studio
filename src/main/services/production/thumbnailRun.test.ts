import { beforeEach, describe, expect, it, vi } from 'vitest'
import { THUMB_CHECKS, type ThumbDirection, type ThumbProposal, type ThumbReview } from '../../../shared/thumbnailEngine'
import type { ReleaseArt } from '../../../shared/releasePackage'

const m = vi.hoisted(() => ({ direct: vi.fn(), layout: vi.fn(), review: vi.fn(), compose: vi.fn(), remember: vi.fn() }))
vi.mock('./thumbnailDirector', () => ({
  ensureThumbGuide: async () => ({ photography: 'p', light: 'l', color: 'c', fonts: ['fine-serif'], principles: ['x'] }),
  directThumbs: m.direct, layoutThumbs: m.layout, reviewThumbs: m.review, rememberThumbFiles: m.remember, thumbFileExists: () => true,
}))
vi.mock('./thumbnailComposer', () => ({ composeThumbnail: m.compose }))
import { finishThumbs, startThumbs, type ThumbArt, type ThumbPorts } from './thumbnailRun'

const clip = (proposal: ThumbProposal, frame: string): ThumbDirection => ({ proposal, model: 'photo-wall', extras: ['e1'], concept: 'c-' + frame, photo: { source: 'clip', frame }, lettering: 'Fica', letteringReason: '' })
const flow = (proposal: ThumbProposal): ThumbDirection => ({ proposal, model: 'side-portrait', extras: [], concept: 'novo', photo: { source: 'flow', prompt: 'portrait', frames: ['f1'] }, lettering: '', letteringReason: '' })
const ok: ThumbReview = { approved: true, failed: [], note: '', provider: 'Codex', checkedAt: '' }
const bad = (id: keyof typeof THUMB_CHECKS, note = 'defeito'): ThumbReview => ({ ...ok, approved: false, failed: [id], note })
let arts: ReleaseArt[], sent: string[][], ports: ThumbPorts
/** O Flow devolve a foto na próxima leitura. */
const deliver = () => { for (const a of arts) if (a.thumb?.step === 'photo' && a.status === 'queued') { a.thumb = { ...a.thumb, step: 'finish', photo: 'flow.jpg' }; a.status = 'running' } }
const reviewAll = (by: (p: ThumbProposal) => ThumbReview) => m.review.mockImplementation(async (_s: unknown, _g: unknown, list: Array<{ proposal: ThumbProposal }>) => Object.fromEntries(list.map(t => [t.proposal, by(t.proposal)])))
const run = async () => { await startThumbs(ports, {}); await finishThumbs(ports, {}, async () => deliver()) }
const by = (style: ThumbProposal) => arts.find(a => a.style === style) as ThumbArt

beforeEach(() => {
  arts = []; sent = []
  ports = {
    arts: () => arts, insert: list => { arts = [...list, ...arts] }, used: () => [],
    update: (id, patch) => { arts = arts.map(a => a.id === id ? { ...a, ...patch } : a) },
    send: async ids => { sent.push(ids); arts = arts.map(a => ids.includes(a.id) ? { ...a, status: 'queued', flowSceneId: 's' } : a) },
    subject: async () => ({ songKey: 'k', channelId: 'c', songName: 'S', artistName: 'A', title: '', context: '', genres: [], lyrics: '', characterSheet: null, bandSheet: null, frames: [], dir: 'd' }),
  }
  m.direct.mockReset().mockImplementation(async (_s, _g, _d, o: { only?: ThumbProposal }) => o.only ? [clip(o.only, 'f9')] : [clip('performance', 'f1'), clip('cinematic', 'f2'), flow('editorial')])
  m.layout.mockReset().mockImplementation(async (_s, _g, photos: Array<{ proposal: string; lettering: string }>) => Object.fromEntries(photos.map(p => [p.proposal, { text: p.lettering }])))
  m.remember.mockReset(); m.compose.mockReset().mockImplementation(async ({ target }: { target: string }) => ({ file: target, placement: {} }))
  m.review.mockReset(); reviewAll(() => ok)
})

describe('produção das thumbs', () => {
  it('usa quadros do clipe sem custo e envia ao Flow só a fotografia nova', async () => {
    await run()
    expect(sent).toEqual([[by('editorial').id]])
    expect(arts.map(a => [a.style, a.status, a.thumb!.step, a.thumb!.review!.approved])).toEqual([['performance', 'ready', 'done', true], ['cinematic', 'ready', 'done', true], ['editorial', 'ready', 'done', true]])
    expect(m.review).toHaveBeenCalledTimes(1)
    expect(by('performance').prompt).toBe('')
    // A composição e os outros quadros acompanham a thumb até a montagem, e a imagem pronta entra na memória.
    expect(m.layout.mock.calls[0]![2][0]).toMatchObject({ model: 'photo-wall', extras: ['e1'] })
    expect(m.compose.mock.calls[0]![0]).toMatchObject({ photo: 'f1', extras: ['e1'] })
    expect(m.remember.mock.calls[0]![1]).toHaveLength(3)
    expect(by('editorial').prompt).toContain('portrait')
  })
  it('defeito de texto refaz só a tipografia sobre a mesma foto', async () => {
    m.review.mockReset(); let round = 0
    m.review.mockImplementation(async (_s, _g, list: Array<{ proposal: ThumbProposal }>) => { round += 1; return Object.fromEntries(list.map(t => [t.proposal, round === 1 && t.proposal === 'performance' ? bad('text', 'texto apagado') : ok])) })
    await run()
    expect(m.direct).toHaveBeenCalledTimes(1)
    expect(m.layout.mock.calls[1]![2]).toEqual([expect.objectContaining({ proposal: 'performance', photo: 'f1', problem: 'texto apagado' })])
    expect(by('performance').thumb).toMatchObject({ step: 'done', fixes: 1, review: { approved: true } })
  })
  it('foto sem lugar para a manchete não passa, mesmo aprovada pela revisão, e é trocada', async () => {
    m.compose.mockImplementation(async ({ photo, target }: { photo: string; target: string }) => ({ file: target, placement: photo === 'f1' ? null : {} }))
    await run()
    expect(m.direct.mock.calls[1]![3]).toMatchObject({ only: 'performance', problem: expect.stringContaining('espaço para a manchete') })
    expect(by('performance')).toMatchObject({ status: 'ready', lettering: 'Fica', thumb: { fixes: 1, photo: 'f9', review: { approved: true } } })
  })
  it('produção antiga gravada sem texto ganha o nome da música', async () => {
    m.direct.mockImplementation(async () => [{ ...clip('performance', 'f1'), lettering: '' }])
    await run()
    expect(m.layout.mock.calls[0]![2]).toEqual([expect.objectContaining({ lettering: 'S' })])
    expect(by('performance').lettering).toBe('S')
  })
  it('foto reprovada troca a fotografia uma única vez e para, com o motivo visível', async () => {
    reviewAll(p => p === 'editorial' ? bad('not_ad', 'parece anúncio') : ok)
    m.direct.mockImplementation(async (_s, _g, _d, o: { only?: ThumbProposal }) => o.only ? [flow(o.only)] : [clip('performance', 'f1'), clip('cinematic', 'f2'), flow('editorial')])
    await run()
    expect(sent).toHaveLength(2)
    expect(m.direct.mock.calls[1]![3]).toMatchObject({ only: 'editorial', problem: 'parece anúncio', usedFrames: ['f1', 'f2'] })
    expect(by('editorial')).toMatchObject({ status: 'ready', thumb: { step: 'done', fixes: 1, review: { approved: false, note: 'parece anúncio' } } })
  })
  it('sem resposta da revisão a thumb não é apresentada como pronta, e continuar depois não gasta outra foto', async () => {
    m.review.mockReset().mockRejectedValue(new Error('IA fora do ar.'))
    await run()
    for (const a of arts) { expect(a.status).toBe('failed'); expect(a.thumb).toMatchObject({ step: 'finish' }); expect(a.error).toContain('A fotografia foi mantida') }
    reviewAll(() => ok)
    for (const a of arts) ports.update(a.id, { status: 'running' })
    await finishThumbs(ports, {}, async () => {})
    expect(arts.every(a => a.status === 'ready')).toBe(true)
    expect(sent).toHaveLength(1)
  })
  it('se o Flow falha em uma foto, as outras seguem até o fim', async () => {
    await startThumbs(ports, {})
    await finishThumbs(ports, {}, async () => { ports.update(by('editorial').id, { status: 'failed', error: 'Flow recusou' }) })
    expect(arts.map(a => [a.style, a.status])).toEqual([['performance', 'ready'], ['cinematic', 'ready'], ['editorial', 'failed']])
  })
  it('outra versão de uma proposta conhece as que estão em vigor e não repete quadro', async () => {
    await run()
    await startThumbs(ports, {}, { only: 'performance' })
    expect(m.direct.mock.calls.at(-1)![3]).toMatchObject({ only: 'performance', others: ['c-f2', 'novo'], usedFrames: ['f1', 'f2'], usedModels: ['photo-wall', 'photo-wall', 'side-portrait'] })
  })
  it('alinha o prompt e as referências do Visual escolhidas pela direção, travando sempre o Look do clipe', async () => {
    const visualRefs = [
      { key: 'singer', name: 'Look · Maggie', role: 'singer' as const, path: 'look-clipe.png' },
      { key: 'band', name: 'BandSheet · figurino e instrumentos', role: 'band' as const, path: 'band-clipe.png' },
      { key: 'stage', name: 'Palco / cenário vazio', role: 'stage' as const, path: 'palco-clipe.png' },
      { key: 'object-1', name: 'Copo de uísque', role: 'object' as const, path: 'copo.png' },
    ]
    ports.subject = async () => ({
      songKey: 'k', channelId: 'c', songName: 'S', artistName: 'A', title: '', context: '', genres: [], lyrics: '',
      characterSheet: 'look-clipe.png', bandSheet: 'band-clipe.png', visualRefs, frames: [], dir: 'd',
    })
    m.direct.mockReset().mockResolvedValue([
      { proposal: 'performance', model: 'side-portrait', extras: [], concept: 'show', photo: { source: 'flow', prompt: 'stage live', frames: [], visuals: ['band-clipe.png', 'palco-clipe.png'] }, lettering: '', letteringReason: '' },
      { proposal: 'cinematic', model: 'side-portrait', extras: [], concept: 'cena', photo: { source: 'flow', prompt: 'quiet moment', frames: [], visuals: ['palco-clipe.png', 'copo.png'] }, lettering: '', letteringReason: '' },
      { proposal: 'editorial', model: 'side-portrait', extras: [], concept: 'retrato', photo: { source: 'flow', prompt: 'portrait', frames: [] }, lettering: '', letteringReason: '' },
    ])
    await startThumbs(ports, {})
    expect(by('performance').thumb.visuals).toEqual(['look-clipe.png', 'band-clipe.png', 'palco-clipe.png'])
    expect(by('performance').prompt).toContain('band reference sheet')
    expect(by('performance').prompt).toContain('physical setting')
    expect(by('cinematic').thumb.visuals).toEqual(['look-clipe.png', 'palco-clipe.png', 'copo.png'])
    expect(by('cinematic').prompt).not.toContain('band reference sheet')
    expect(by('cinematic').prompt).toContain('exact props')
    expect(by('editorial').thumb.visuals).toEqual(['look-clipe.png', 'band-clipe.png', 'palco-clipe.png'])
  })
})
