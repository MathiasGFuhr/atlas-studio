import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({ root: '', gone: false, project: {} as Record<string, unknown>, snapshot: vi.fn(), analyze: vi.fn(), stem: vi.fn(), pitch: vi.fn(), proxy: vi.fn(), listen: vi.fn(), connected: true }))
const plan = () => { if (m.gone) throw new Error('Preview não encontrado.'); return m.project }
vi.mock('./AtlasPreviewService', () => ({ getPreviewProjectDir: (id: string) => path.join(m.root, id), readPreviewPlan: () => plan(), syncPreview: () => plan() }))
vi.mock('../flow/FlowMusicPlanService', () => ({ getFlowMusicSnapshot: m.snapshot, analyzeFlowMusic: m.analyze }))
vi.mock('../liveDirector/LiveDirectorService', () => ({ readArtistCastForChannel: (id: string) => ({ c1: { stageName: 'Daniel de Jesus' }, c2: { stageName: 'Livia Serafim' }, c3: { stageName: 'Artur' } } as Record<string, unknown>)[id] ?? null }))
vi.mock('../audio/AntigravityMusicCutPlanner', () => ({ createAudioProxy: m.proxy }))
vi.mock('../musicIntelligence/AudioIngestionService', () => ({ sha256File: async () => 'hash', decodeWavPcmStereoAndMono: () => ({ mono: new Float32Array(10), analysisSampleRate: 16000 }) }))
vi.mock('../musicIntelligence/SourceSeparationService', () => ({ ensureVocalStemFile: m.stem }))
vi.mock('./voicePitch', async (original) => ({ ...(await original<typeof import('./voicePitch')>()), medianPitch: m.pitch }))
vi.mock('../logging/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }))

import { allTogether, cancelPreviewVoices, getPreviewVoices, listenPreviewVoices, savePreviewVoices, startManualVoices } from './previewVoiceService'

const deps = { antigravityService: { getStatus: () => ({ connected: m.connected }), listenToMusic: m.listen } } as unknown as Parameters<typeof listenPreviewVoices>[2]
const answer = JSON.stringify({ ouviu_audio: true, trechos: [
  { start: 0, end: 5, quem: 'Daniel', tipo: 'canto', texto: 'Na estrada', confianca: 0.95 }, { start: 6, end: 11, quem: 'Livia', tipo: 'canto', texto: 'Eu voltei', confianca: 0.95 },
  { start: 20, end: 25, quem: 'Daniel', confianca: 0.95 }, { start: 26, end: 31, quem: 'Livia', confianca: 0.95 }, { start: 40, end: 43, quem: 'Livia', confianca: 0.95 },
] })
const settled = (status: string) => vi.waitFor(() => { const v = getPreviewVoices('p'); expect(v.status).toBe(status); return v })
/** Escuta que só termina quando o teste manda, ou quando é cancelada. */
function held() {
  let finish!: (text: string) => void
  m.listen.mockImplementationOnce(({ signal }: { signal: AbortSignal }) => new Promise<string>((resolve, reject) => {
    finish = resolve
    signal.addEventListener('abort', () => reject(new Error('cancelada')))
  }))
  return (text = answer) => finish(text)
}
const started = (times = 1) => vi.waitFor(() => expect(m.listen).toHaveBeenCalledTimes(times))
const proxies = () => fs.readdirSync(m.root).filter((f) => f.startsWith('mp3-'))

beforeEach(() => {
  vi.resetAllMocks()
  m.root = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-voices-')); m.gone = false; m.connected = true
  fs.mkdirSync(path.join(m.root, 'p')); fs.writeFileSync(path.join(m.root, 'vocals.wav'), 'x')
  m.project = { id: 'p', name: 'Volta', sourceProjectId: 's', trackId: 't', sourceChannelId: 'c1', masterPath: 'master.wav', duration: 60, captions: [{ start: 1, end: 5, text: 'Na estrada' }] }
  m.snapshot.mockReturnValue({ plan: {}, running: false })
  m.stem.mockResolvedValue({ available: true, vocalPath: path.join(m.root, 'vocals.wav') })
  m.pitch.mockImplementation((_s: unknown, _r: number, start: number) => (start === 0 || start === 20 ? 115 : start === 40 ? 120 : 260))
  m.proxy.mockImplementation(async () => { const dir = fs.mkdtempSync(path.join(m.root, 'mp3-')); fs.writeFileSync(path.join(dir, 'musica.mp3'), 'x'); return { dir, file: path.join(dir, 'musica.mp3') } })
  m.listen.mockResolvedValue(answer)
})
afterEach(async () => {
  vi.useRealTimers()
  try { cancelPreviewVoices('p') } catch { /* montagem excluída no teste */ }
  await new Promise((r) => setTimeout(r, 20))
  fs.rmSync(m.root, { recursive: true, force: true })
})

describe('escuta de quem canta', () => {
  it('ouve, confere e deixa a lista para revisão', async () => {
    expect(listenPreviewVoices('p', 'c2', deps).status).toBe('listening')
    const v = await settled('review')
    expect(v).toMatchObject({ source: 'antigravity', secondaryChannelId: 'c2', pitchChecked: true, error: null })
    expect(v.turns.map((t) => t.voice)).toEqual(['primary', 'secondary', 'primary', 'secondary', 'secondary'])
    expect(v.turns.map((t) => t.doubt)).toEqual([null, null, null, null, 'A voz medida parece de outra pessoa.'])
    const { prompt } = m.listen.mock.calls[0][0]
    for (const part of ['Daniel de Jesus', 'Livia Serafim', 'musica.mp3', 'Na estrada']) expect(prompt).toContain(part)
    expect(proxies()).toEqual([])
  })
  it('no solo, ouve onde só a plateia canta, sem conferir pela altura da voz', async () => {
    m.listen.mockResolvedValue(JSON.stringify({ ouviu_audio: true, trechos: [{ start: 0, end: 20, quem: 'Daniel', confianca: 0.95 }, { start: 20, end: 26, quem: 'Plateia', confianca: 0.95 }] }))
    listenPreviewVoices('p', null, deps)
    const v = await settled('review')
    expect(v).toMatchObject({ secondaryChannelId: null, turns: [{ voice: 'primary' }, { voice: 'crowd' }] })
    expect(m.stem).not.toHaveBeenCalled()
    const { prompt } = m.listen.mock.calls[0][0]
    expect(prompt).toContain('Quem canta é Daniel de Jesus')
    expect(prompt).toContain('SÓ o público canta')
    expect(prompt).not.toContain('dueto')
    expect(savePreviewVoices({ previewId: 'p', turns: v.turns, confirmed: true }).status).toBe('confirmed')
    expect((await startManualVoices('p', null)).turns).toMatchObject([{ voice: 'primary' }])
  })
  it('prepara os versos com tempos antes de ouvir uma música nova', async () => {
    m.snapshot.mockReturnValue({ plan: null, running: false }); m.analyze.mockResolvedValue({})
    listenPreviewVoices('p', 'c2', deps)
    await settled('review')
    expect(m.analyze.mock.invocationCallOrder[0]).toBeLessThan(m.listen.mock.invocationCallOrder[0])
  })
  it('não inicia uma segunda escuta em paralelo', async () => {
    const finish = held()
    listenPreviewVoices('p', 'c2', deps); await started()
    expect(listenPreviewVoices('p', 'c2', deps).status).toBe('listening')
    finish(); await settled('review')
    expect(m.listen).toHaveBeenCalledTimes(1)
  })
  it('arquivo com "listening" sem escuta ativa vira falha', () => {
    fs.writeFileSync(path.join(m.root, 'p', 'voices.json'), JSON.stringify({ previewId: 'p', secondaryChannelId: 'c2', status: 'listening', source: null, pitchChecked: false, turns: [], error: null }))
    expect(getPreviewVoices('p')).toMatchObject({ status: 'failed', error: 'A escuta foi interrompida. Tente de novo.' })
  })
  it('cancelar interrompe, volta ao começo e apaga o MP3', async () => {
    held(); listenPreviewVoices('p', 'c2', deps); await started()
    expect(cancelPreviewVoices('p').status).toBe('idle')
    expect(m.listen.mock.calls[0][0].signal.aborted).toBe(true)
    await vi.waitFor(() => expect(proxies()).toEqual([]))
    expect(getPreviewVoices('p').status).toBe('idle')
  })
  it('cancelar uma nova escuta devolve a lista confirmada', async () => {
    listenPreviewVoices('p', 'c2', deps); const v = await settled('review')
    savePreviewVoices({ previewId: 'p', turns: v.turns, confirmed: true })
    held(); listenPreviewVoices('p', 'c2', deps); await started(2)
    expect(cancelPreviewVoices('p')).toMatchObject({ status: 'confirmed', turns: [{ voice: 'primary' }, {}, {}, {}, {}] })
  })
  it('resposta depois da montagem excluída não recria a pasta', async () => {
    const finish = held(); listenPreviewVoices('p', 'c2', deps); await started()
    m.gone = true; fs.rmSync(path.join(m.root, 'p'), { recursive: true }); finish()
    await vi.waitFor(() => expect(proxies()).toEqual([])); await new Promise((r) => setTimeout(r, 30))
    expect(fs.existsSync(path.join(m.root, 'p'))).toBe(false)
  })
  it('trocar o segundo cantor descarta a escuta da dupla anterior', async () => {
    held(); listenPreviewVoices('p', 'c2', deps); await started()
    listenPreviewVoices('p', 'c3', deps)
    expect(m.listen.mock.calls[0][0].signal.aborted).toBe(true)
    expect((await settled('review')).secondaryChannelId).toBe('c3')
  })
  it('sem voz isolada, a lista vale sem conferência', async () => {
    m.stem.mockResolvedValue({ available: false, vocalPath: null })
    listenPreviewVoices('p', 'c2', deps)
    const v = await settled('review')
    expect(v.pitchChecked).toBe(false)
    expect(v.turns.every((t) => t.doubt === null)).toBe(true)
  })
  it('falha guarda a mensagem; se já havia lista, ela continua valendo', async () => {
    m.listen.mockRejectedValueOnce(new Error('Sem conexão'))
    listenPreviewVoices('p', 'c2', deps)
    expect((await settled('failed')).error).toBe('Sem conexão')
    listenPreviewVoices('p', 'c2', deps); await settled('review')
    m.listen.mockRejectedValueOnce(new Error('Sem conexão'))
    listenPreviewVoices('p', 'c2', deps)
    const v = await settled('review')
    expect(v.error).toBe('Sem conexão'); expect(v.turns).toHaveLength(5)
    expect(proxies()).toEqual([])
  })
  it('avisa quando a IA não ouviu, respondeu outra coisa ou não está conectada', async () => {
    m.listen.mockResolvedValueOnce('{"ouviu_audio":false,"trechos":[]}')
    listenPreviewVoices('p', 'c2', deps)
    expect((await settled('failed')).error).toBe('O Antigravity não conseguiu ouvir esta música.')
    m.listen.mockResolvedValueOnce('não sei')
    listenPreviewVoices('p', 'c2', deps)
    await vi.waitFor(() => expect(getPreviewVoices('p').error).toBe('A IA não devolveu quem canta. Tente de novo ou marque à mão.'))
    m.connected = false
    expect(listenPreviewVoices('p', 'c2', deps)).toMatchObject({ status: 'failed', error: 'Entre com o Google em Configurações para o Atlas ouvir a música, ou marque à mão.' })
  })
  it('para depois de 15 minutos', async () => {
    vi.useFakeTimers()
    held(); listenPreviewVoices('p', 'c2', deps)
    await vi.advanceTimersByTimeAsync(14 * 60_000)
    expect(getPreviewVoices('p').status).toBe('listening')
    await vi.advanceTimersByTimeAsync(2 * 60_000)
    expect(getPreviewVoices('p')).toMatchObject({ status: 'failed', error: 'A escuta demorou demais. Tente de novo ou marque à mão.' })
  })
})

describe('marcar à mão', () => {
  it('começa pelos versos da legenda e, sem legenda, pela música inteira', async () => {
    expect((await startManualVoices('p', 'c2')).turns).toMatchObject([{ start: 1, end: 5, voice: 'both' }])
    m.project = { ...m.project, captions: undefined }
    expect(await startManualVoices('p', 'c2')).toMatchObject({ status: 'review', source: 'manual', turns: [{ start: 0, end: 60, voice: 'both' }] })
  })
  it('os dois juntos fica confirmado sem trechos', () => {
    expect(allTogether('p', 'c2')).toMatchObject({ status: 'confirmed', turns: [], secondaryChannelId: 'c2' })
  })
  it('confirmar guarda em ordem e tira as dúvidas', () => {
    allTogether('p', 'c2')
    const turn = { voice: 'primary' as const, spoken: false, text: '', doubt: 'x' }
    const v = savePreviewVoices({ previewId: 'p', confirmed: true, turns: [{ ...turn, id: 'b', start: 9, end: 12 }, { ...turn, id: 'a', start: 1, end: 4 }] })
    expect(v.turns.map((t) => [t.id, t.doubt])).toEqual([['a', null], ['b', null]])
    expect(getPreviewVoices('p').status).toBe('confirmed')
    expect(() => savePreviewVoices({ previewId: 'p', confirmed: true, turns: [{ ...turn, id: 'b', start: 9, end: 80 }] })).toThrow('fora da música')
  })
  it('durante a escuta e depois de criar as imagens, nada muda', async () => {
    held(); listenPreviewVoices('p', 'c2', deps); await started()
    expect(() => savePreviewVoices({ previewId: 'p', confirmed: true, turns: [] })).toThrow('ainda está ouvindo')
    cancelPreviewVoices('p')
    m.project = { ...m.project, automation: { status: 'frames' } }
    const locked = 'A criação das imagens já começou. Quem canta não muda mais.'
    expect(() => savePreviewVoices({ previewId: 'p', confirmed: true, turns: [] })).toThrow(locked)
    expect(() => listenPreviewVoices('p', 'c2', deps)).toThrow(locked)
    expect(() => allTogether('p', 'c2')).toThrow(locked)
    await expect(startManualVoices('p', 'c2')).rejects.toThrow(locked)
  })
  it('recusa o mesmo cantor duas vezes e cantor sem cadastro', () => {
    expect(() => listenPreviewVoices('p', 'c1', deps)).toThrow('Escolha um segundo cantor diferente do primeiro.')
    expect(() => allTogether('p', 'nada')).toThrow('Cadastre o segundo cantor em Canais antes de criar a dupla.')
  })
})
