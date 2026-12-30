import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { PreviewProject } from '../../../shared/atlasPreview/contracts'
import type { PreviewShow, PreviewShowView } from '../../../shared/atlasPreview/show'
import type { PreviewVideoProduction } from '../../../shared/atlasPreview/videoProduction'

/** A fila é testada sobre um estado em memória; cada serviço de baixo tem os próprios testes. */
const m = vi.hoisted(() => ({
  show: null as unknown as PreviewShow, plans: {} as Record<string, PreviewProject>, videos: {} as Record<string, PreviewVideoProduction>, voices: new Set<string>(),
  startSong: vi.fn(), pauseAuto: vi.fn(), resumeAuto: vi.fn(), prepare: vi.fn(), control: vi.fn(), adopt: vi.fn(), compareStart: vi.fn(), get: vi.fn(), compareRead: vi.fn(), comparePause: vi.fn(), compareResume: vi.fn(), working: new Set<string>(), pausing: new Set<string>(), settled: null as null | ((id: string) => void), gone: false, warn: vi.fn(), unreviewed: vi.fn(), review: vi.fn(),
}))
vi.mock('./PreviewShowStore', () => ({
  hasShow: () => !m.gone, readShow: () => structuredClone(m.show), writeShow: (s: PreviewShow) => { m.show = structuredClone(s); return s }, listShows: () => [structuredClone(m.show)], showOfPreview: () => structuredClone(m.show),
}))
vi.mock('./PreviewShowService', () => ({ readVideoState: (id: string) => m.videos[id] ?? null, showView: (show: PreviewShow): PreviewShowView => ({ show, canAssemble: false, missing: [], songs: show.songs.map((id) => {
  const a = m.plans[id]!.automation, v = m.videos[id]
  const state = !a ? (show.notes[id] ? 'problem' : m.voices.has(id) ? 'needs-voices' : 'waiting') : a.status === 'failed' ? 'problem' : a.status === 'paused' ? 'paused' : a.status !== 'review' ? 'creating' : v?.status === 'complete' ? 'ready' : 'approved'
  return { previewId: id, name: id, duration: 10, state, staleVisual: false, scenes: 0, readyVideos: 0, flags: [], unchecked: 0, pending: 0, started: Boolean(a) }
}) }) }))
vi.mock('./AtlasPreviewService', () => ({ readPreviewPlan: (id: string) => structuredClone(m.plans[id]), pauseAutomaticPreview: m.pauseAuto, resumeAutomaticPreview: m.resumeAuto, automaticWorking: (id: string) => m.working.has(id), automaticPausing: (id: string) => m.pausing.has(id) }))
vi.mock('../logging/logger', () => ({ logger: { warn: m.warn } }))
vi.mock('./AtlasPreviewVideoProductionService', () => ({ preparePreviewVideos: m.prepare, controlPreviewVideos: m.control, adoptShowPreset: m.adopt, onShowVideosSettled: (fn: (id: string) => void) => { m.settled = fn }, getPreviewVideos: m.get }))
vi.mock('./showVisual', () => ({ startShowSong: m.startSong, showVisualReady: (p: PreviewProject) => p.automation?.phase === 'frames' }))
vi.mock('./previewVideoReview', () => ({ unreviewedVideos: m.unreviewed, reviewShowVideos: m.review }))
vi.mock('./showProof', async (original) => ({ ...(await original<object>()), startComparison: m.compareStart, readComparison: m.compareRead, pauseComparison: m.comparePause, resumeComparison: m.compareResume, songRefrain: () => ({ start: 10, end: 20 }) }))
vi.mock('../comfy', () => ({ comfyQueueService: {} }))
vi.mock('../comfy/comfyStore', () => ({ sqliteComfyStore: {} }))
vi.mock('../editor/editorMedia', () => ({ probeEditorMedia: vi.fn() }))
vi.mock('../flow/FlowMusicPlanService', () => ({ getFlowMusicSnapshot: () => ({ plan: null }) }))

import { advanceShow, approveShowProof, pauseShowImages, pauseShowVideos, restoreShows, resumeShowImages, setShowRunnerDeps, startShowProof, startShowVideos } from './showRunner'

const auto = (status: string, phase = 'frames') => ({ status, phase, references: [], sceneReferences: {}, config: {} }) as never
const video = (id: string, status: PreviewVideoProduction['status'], error?: string): PreviewVideoProduction => ({
  previewId: id, revision: 1, status, deliveryNumber: 1, ...(error ? { error } : {}),
  scenes: (['singer', 'band', 'audience', 'singer'] as const).map((track, i) => ({ sceneId: `${track}${i}`, number: i + 1, title: track, track, engine: track === 'audience' ? 'flow' : 'comfy', start: i * 5, end: i * 5 + 5, framePath: '', prompt: '', fingerprint: '', status: status === 'complete' ? 'ready' : 'waiting' })),
})
const steps = async (n = 1) => { for (let i = 0; i < n; i++) await advanceShow('show') }

beforeEach(() => {
  vi.resetAllMocks(); m.voices.clear(); m.working.clear(); m.pausing.clear(); m.gone = false; m.videos = {}
  m.show = { schemaVersion: 1, id: 'show', name: 'Ao vivo', channelId: 'c', secondaryChannelId: null, leadId: 'a', songs: ['a', 'b', 'c'], directedOrder: ['a', 'b', 'c'], images: 'running', videos: { status: 'idle', queue: [] }, preset: 'ltx-2.3-hq-b', notes: {}, deliveryNumber: 1, createdAt: '', updatedAt: '' }
  m.plans = Object.fromEntries(['a', 'b', 'c'].map((id) => [id, { id, name: 'Música ' + id, revision: 1, approvedRevision: null, scenes: [] } as unknown as PreviewProject]))
  m.plans.a!.automation = auto('review')
  m.startSong.mockImplementation(async (_: string, id: string) => { m.plans[id]!.automation = auto('analyzing', 'analyzing') })
  m.pauseAuto.mockImplementation((id: string) => { m.plans[id]!.automation!.status = 'paused' })
  m.resumeAuto.mockImplementation((id: string) => { m.plans[id]!.automation!.status = 'frames' })
  m.unreviewed.mockReturnValue([])
  m.get.mockImplementation(async (id: string) => m.videos[id] ?? null)
  m.prepare.mockImplementation(async (id: string) => (m.videos[id] ??= video(id, 'prepared')))
  m.control.mockImplementation(async (id: string, _r: number, action: string) => { m.videos[id]!.status = action === 'pause' ? 'paused' : 'running'; return m.videos[id] })
})

describe('imagens, uma música por vez', () => {
  it('uma falha não segura a próxima, e o motivo fica na música', async () => {
    m.startSong.mockRejectedValueOnce(new Error('Conecte uma IA.'))
    await steps()
    expect(m.show.notes).toEqual({ b: 'Conecte uma IA.' })
    await steps(3)
    expect(m.startSong.mock.calls.map((c) => c[1])).toEqual(['b', 'c'])
    m.plans.c!.automation = auto('review'); await steps()
    expect(m.show.images).toBe('idle')
  })
  it('música sem "quem canta" conferido espera, e começa quando a pessoa confere', async () => {
    m.voices.add('b')
    await steps(); expect(m.startSong.mock.calls.map((c) => c[1])).toEqual(['c'])
    m.plans.c!.automation = auto('review'); await steps(); expect(m.show.images).toBe('running')
    m.voices.clear(); await steps(); expect(m.startSong.mock.calls.map((c) => c[1])).toEqual(['c', 'b'])
  })
  it('espera o visual e a música anterior', async () => {
    m.plans.a!.automation = auto('references', 'references'); await steps()
    m.plans.a!.automation = auto('frames'); await steps()
    expect(m.startSong).not.toHaveBeenCalled()
  })
  it('pausar para a música em andamento e nenhuma outra começa; continuar exige confirmação', async () => {
    await steps(); pauseShowImages('show'); await steps(2)
    expect(m.pauseAuto).toHaveBeenCalledWith('b', 1); expect(m.startSong).toHaveBeenCalledTimes(1); expect(m.show.images).toBe('paused')
    expect(() => resumeShowImages('show', false, true)).toThrow(/Confirme/)
    resumeShowImages('show', true, true)
    expect(m.resumeAuto).toHaveBeenCalledWith('b', 1, true, true); expect(m.show.images).toBe('running')
  })
  it('continuar logo depois de pausar espera a etapa terminar e retoma a mesma música', async () => {
    await steps(); m.working.add('b')
    pauseShowImages('show'); resumeShowImages('show', true, true); await steps(2)
    expect(m.resumeAuto).not.toHaveBeenCalled(); expect(m.startSong).toHaveBeenCalledTimes(1); expect(m.show.notes).toEqual({})
    m.working.clear(); await steps()
    expect(m.resumeAuto.mock.calls).toEqual([['b', 1, true, true]]); expect(m.startSong).toHaveBeenCalledTimes(1)
  })
  it('vale também enquanto a IA ainda escreve; pausar de novo desiste da retomada', async () => {
    await steps(); m.working.add('b'); m.pausing.add('b'); m.pauseAuto.mockImplementation(() => {})
    pauseShowImages('show'); resumeShowImages('show', true, true); await steps()
    m.plans.b!.automation!.status = 'paused'; m.working.clear(); m.pausing.clear(); await steps()
    expect(m.resumeAuto).toHaveBeenCalledTimes(1)
    m.working.add('b'); m.plans.b!.automation!.status = 'paused'; m.resumeAuto.mockClear()
    m.show.images = 'paused'; resumeShowImages('show', true, true); pauseShowImages('show'); m.working.clear(); m.show.images = 'running'; await steps()
    expect(m.resumeAuto).not.toHaveBeenCalled()
  })
})

describe('vídeos, uma música por vez', () => {
  beforeEach(() => {
    m.show.images = 'idle'; m.show.proof = { previewId: 'a', revision: 1, sceneIds: [], status: 'approved' }
    for (const id of ['a', 'b']) Object.assign(m.plans[id]!, { automation: auto('review'), approvedRevision: 1 })
    m.plans.c!.automation = auto('review')
  })
  it('exige confirmação e prova aprovada', async () => {
    await expect(startShowVideos('show', false)).rejects.toThrow(/Autorize/)
    m.show.proof!.status = 'review'
    await expect(startShowVideos('show', true)).rejects.toThrow('Veja a prova antes de gerar o show.')
    expect(m.control).not.toHaveBeenCalled()
  })
  it('gera só as aprovadas, a segunda depois que a primeira termina', async () => {
    await startShowVideos('show', true); await steps(3)
    expect(m.control.mock.calls.map((c) => [c[0], c[2]])).toEqual([['a', 'start']])
    m.videos.a = video('a', 'complete'); await steps(2)
    expect(m.control.mock.calls.map((c) => c[0])).toEqual(['a', 'b'])
    m.videos.b = video('b', 'complete'); await steps(2)
    expect(m.show.videos).toEqual({ status: 'idle', queue: [] })
  })
  it('música mudada depois da confirmação não gera; as outras seguem, com aviso', async () => {
    await startShowVideos('show', true); m.plans.a!.revision = 2
    await steps(3)
    expect(m.control.mock.calls.map((c) => c[0])).toEqual(['b'])
    expect(m.show.notes.a).toBe('Mudou depois da confirmação. Aprove e gere de novo.')
  })
  it('falha em uma música vira aviso e a próxima começa', async () => {
    await startShowVideos('show', true); await steps()
    m.videos.a = video('a', 'paused', 'GPU sem saldo'); await steps(2)
    expect(m.show.notes.a).toBe('GPU sem saldo'); expect(m.control.mock.calls.map((c) => c[0])).toEqual(['a', 'b'])
  })
  it('pausar a música em andamento pausa o show inteiro', async () => {
    await startShowVideos('show', true); await steps()
    m.videos.a = video('a', 'paused'); await steps(2)
    expect(m.show.videos).toMatchObject({ status: 'paused', queue: [{ previewId: 'a', revision: 1 }, { previewId: 'b', revision: 1 }] })
    expect(m.control).toHaveBeenCalledTimes(1)
  })
  it('o botão de pausa para o provedor e guarda a fila', async () => {
    await startShowVideos('show', true); await steps(); await pauseShowVideos('show'); await steps(2)
    expect(m.control.mock.calls.map((c) => [c[0], c[2]])).toEqual([['a', 'start'], ['a', 'pause']])
    expect(m.show.videos.queue).toHaveLength(2)
  })
  it('gera a música inteira: o que falta e o que falhou', async () => {
    m.videos.a = video('a', 'failed'); m.videos.a.scenes[0]!.status = 'ready'; m.videos.a.scenes[1]!.status = 'failed'; m.videos.a.scenes[2]!.status = 'waiting'; m.videos.a.scenes[3]!.status = 'skipped'
    await startShowVideos('show', true); await steps()
    expect(m.control.mock.calls[0]).toEqual(['a', 1, 'start', true, undefined, ['band1', 'audience2']])
  })
  it('espera outra música que está refazendo um vídeo, sem perder a fila', async () => {
    m.videos.c = video('c', 'running')
    await startShowVideos('show', true); await steps(3)
    expect(m.control).not.toHaveBeenCalled(); expect(m.show.videos.queue).toHaveLength(2)
    m.videos.c = video('c', 'complete'); await steps()
    expect(m.control.mock.calls.map((c) => c[0])).toEqual(['a'])
  })
  it('refazer pela aba da música atualiza o aviso antigo dela', () => {
    setShowRunnerDeps({}); m.show.notes = { a: '3 vídeos falharam. Abra a música para tentar de novo.', b: 'Conecte uma IA.' }
    m.videos.a = video('a', 'failed'); m.videos.a.scenes[0]!.status = 'failed'; m.settled!('a')
    expect(m.show.notes.a).toBe('1 vídeo falhou. Abra a música para tentar de novo.')
    m.videos.a = video('a', 'complete'); m.settled!('a')
    expect(m.show.notes).toEqual({ b: 'Conecte uma IA.' })
  })
  it('um erro passageiro não abandona o show; show excluído deixa de ser acompanhado', async () => {
    vi.useFakeTimers()
    try {
      // Módulo novo: o relógio dele nasce aqui, e não em um teste anterior.
      vi.resetModules(); const runner = await import('./showRunner')
      await runner.startShowVideos('show', true)
      m.get.mockRejectedValueOnce(new Error('arquivo ocupado')).mockRejectedValueOnce(new Error('arquivo ocupado'))
      await vi.advanceTimersByTimeAsync(9000)
      expect(m.control.mock.calls.map((c) => c[0])).toEqual(['a']); expect(m.warn).toHaveBeenCalledTimes(1)
      m.gone = true; m.get.mockReset().mockRejectedValue(new Error('Show não encontrado.')); await vi.advanceTimersByTimeAsync(4000)
      m.get.mockClear(); await vi.advanceTimersByTimeAsync(8000); expect(m.get).not.toHaveBeenCalled()
    } finally { vi.useRealTimers() }
  })
  it('ao reabrir, a produção de cada música e a comparação da prova também param', async () => {
    m.show.videos = { status: 'running', queue: [{ previewId: 'b', revision: 1 }], current: 'a' }; Object.assign(m.show.proof!, { status: 'running', compareBatch: 'lote' })
    m.videos.a = video('a', 'running'); m.videos.b = video('b', 'complete')
    await restoreShows()
    expect(m.get.mock.calls.map((c) => c[0])).toEqual(['a']); expect(m.comparePause).toHaveBeenCalledWith('lote')
    m.show.videos = { status: 'idle', queue: [] }; m.show.proof!.status = 'approved'; m.get.mockClear()
    // Um vídeo refeito fora da fila também ficou no meio.
    await restoreShows(); expect(m.get.mock.calls.map((c) => c[0])).toEqual(['a'])
  })
  it('ao reabrir, tudo volta pausado e nada é enviado', () => {
    m.show.images = 'running'; m.show.videos = { status: 'running', queue: [{ previewId: 'b', revision: 1 }], current: 'a' }; m.show.proof!.status = 'running'
    restoreShows()
    expect(m.show).toMatchObject({ images: 'paused', videos: { status: 'paused' }, proof: { status: 'failed' } })
    for (const fn of [m.control, m.startSong, m.resumeAuto, m.compareStart]) expect(fn).not.toHaveBeenCalled()
  })
})

describe('conferência', () => {
  it('confere os vídeos novos quando a música para de gerar, sem refazer nada sozinha', async () => {
    m.show.images = 'idle'; m.videos.a = video('a', 'running')
    const pending: Record<string, string[]> = { a: ['singer0'], b: [] }
    m.unreviewed.mockImplementation((id: string) => pending[id] ?? []); m.review.mockImplementation(async (id: string) => { pending[id] = []; return [] })
    await steps(); expect(m.review).not.toHaveBeenCalled()
    m.videos.a = video('a', 'complete'); await steps(2)
    expect(m.review.mock.calls.map((c) => [c[0], c[1]])).toEqual([['a', ['singer0']]]); expect(m.control).not.toHaveBeenCalled()
  })
})

describe('prova', () => {
  beforeEach(() => { m.show.images = 'idle'; Object.assign(m.plans.a!, { approvedRevision: 1 }) })
  const done = (ids: string[]) => { const v = video('a', 'paused'); for (const s of v.scenes) if (ids.includes(s.sceneId)) s.status = 'ready'; m.videos.a = v }
  it('gera cantor, banda e plateia do refrão, compara o cantor e espera a pessoa', async () => {
    await expect(startShowProof('show', false)).rejects.toThrow(/Autorize/)
    await startShowProof('show', true)
    const ids = ['singer3', 'band1', 'audience2']
    expect(m.control).toHaveBeenCalledWith('a', 1, 'start', true, undefined, expect.arrayContaining(ids))
    await steps(); expect(m.compareStart).not.toHaveBeenCalled()
    done(ids); m.compareStart.mockResolvedValue('lote'); m.compareRead.mockResolvedValue(null)
    await steps(3)
    expect(m.compareStart).toHaveBeenCalledTimes(1); expect(m.show.proof!.status).toBe('running')
    m.compareRead.mockResolvedValue({ path: 'x', url: 'comum', duration: 5, width: 1600, height: 896, fps: 25 }); await steps(2)
    expect(m.show.proof).toMatchObject({ status: 'review', compareSceneId: 'singer3', compareVideo: { url: 'comum' } })
    await approveShowProof('show', 'ltx-2.3-hq-a')
    expect(m.show).toMatchObject({ preset: 'ltx-2.3-hq-a', proof: { status: 'approved' } })
    expect(m.adopt).toHaveBeenCalledWith('a', { sceneId: 'singer3', video: expect.objectContaining({ url: 'comum' }) })
  })
  it('comparação que falha não impede ver a prova', async () => {
    await startShowProof('show', true); done(['singer3', 'band1', 'audience2'])
    m.compareStart.mockRejectedValue(new Error('sem placa')); await steps(2)
    expect(m.show.proof).toMatchObject({ status: 'review', compareError: 'sem placa' })
  })
  it('falha na prova mostra o motivo, e o modo comum dispensa a comparação', async () => {
    await startShowProof('show', true); m.videos.a = video('a', 'paused', 'Nenhuma GPU de 48 GB livre'); await steps()
    expect(m.show.proof).toMatchObject({ status: 'failed', error: 'Nenhuma GPU de 48 GB livre' })
    await startShowProof('show', true, 'ltx-2.3-hq-a'); done(['singer3', 'band1', 'audience2']); await steps(2)
    expect(m.show).toMatchObject({ preset: 'ltx-2.3-hq-a', proof: { status: 'review' } }); expect(m.compareStart).not.toHaveBeenCalled()
  })
  it('pausar durante a prova para a placa; continuar aproveita a comparação já enviada', async () => {
    await startShowProof('show', true); done(['singer3', 'band1', 'audience2']); m.compareStart.mockResolvedValue('lote'); await steps()
    m.videos.a!.status = 'running'
    await pauseShowVideos('show')
    expect(m.comparePause).toHaveBeenCalledWith('lote'); expect(m.control).toHaveBeenLastCalledWith('a', 1, 'pause', false)
    expect(m.show.proof).toMatchObject({ status: 'failed', error: 'A prova foi pausada.' })
    m.videos.a!.status = 'paused'
    await startShowProof('show', true)
    expect(m.compareResume).toHaveBeenCalledWith('lote'); expect(m.show.proof).toMatchObject({ status: 'running', compareBatch: 'lote' })
  })
  it('pausar enquanto a comparação é enviada guarda o lote e o para', async () => {
    await startShowProof('show', true); done(['singer3', 'band1', 'audience2'])
    let sent!: (id: string) => void
    m.compareStart.mockReturnValue(new Promise<string>((resolve) => { sent = resolve }))
    const step = steps(); await vi.waitFor(() => expect(m.compareStart).toHaveBeenCalled())
    await pauseShowVideos('show'); sent('lote'); await step
    expect(m.show.proof).toMatchObject({ status: 'failed', compareBatch: 'lote' }); expect(m.comparePause).toHaveBeenCalledWith('lote')
    await startShowProof('show', true); expect(m.compareResume).toHaveBeenCalledWith('lote')
  })
  it('do modo comum dá para voltar ao Full HD, e o vídeo comum já feito vira a comparação', async () => {
    await startShowProof('show', true, 'ltx-2.3-hq-a'); done(['singer3', 'band1', 'audience2'])
    Object.assign(m.videos.a!, { comfyPreset: 'ltx-2.3-hq-a' }); m.videos.a!.scenes[3]!.video = { url: 'comum' } as never
    await steps(); expect(m.show.proof!.status).toBe('review')
    m.prepare.mockImplementation(async (id: string) => (m.videos[id] = video(id, 'prepared')))
    await startShowProof('show', true, 'ltx-2.3-hq-b')
    expect(m.show).toMatchObject({ preset: 'ltx-2.3-hq-b', proof: { status: 'running', compareVideo: { url: 'comum' } } })
    done(['singer3', 'band1', 'audience2']); await steps()
    expect(m.show.proof!.status).toBe('review'); expect(m.compareStart).not.toHaveBeenCalled()
  })
  it('trocar de qualidade encerra o lote preso da anterior, e não liga a comparação à toa', async () => {
    await startShowProof('show', true); done(['singer3', 'band1', 'audience2']); m.compareStart.mockResolvedValue('lote'); await steps(); await pauseShowVideos('show')
    m.videos.a = { ...video('a', 'paused', 'Nenhuma GPU de 48 GB livre'), batch: { id: 'preso', engine: 'comfy', sceneIds: [] } as never }
    m.control.mockClear()
    await startShowProof('show', true, 'ltx-2.3-hq-a')
    expect(m.control.mock.calls.map((c) => c[2])).toEqual(['cancel', 'start']); expect(m.compareResume).not.toHaveBeenCalled()
  })
  it('se a qualidade nova não pode começar, a anterior continua valendo', async () => {
    m.prepare.mockRejectedValueOnce(new Error('Selecione o workflow.'))
    await expect(startShowProof('show', true, 'ltx-2.3-hq-a')).rejects.toThrow('Selecione o workflow.')
    expect(m.show.preset).toBe('ltx-2.3-hq-b')
  })
  it('sem música aprovada não há prova', async () => {
    m.plans.a!.approvedRevision = null
    await expect(startShowProof('show', true)).rejects.toThrow('Aprove as cenas de uma música para gerar a prova.')
  })
  it('guarda o modelo de vídeo do Flow escolhido ao iniciar a prova e os vídeos do show', async () => {
    await startShowProof('show', true, 'ltx-2.3-hq-b', 'Veo 3.1 - Fast')
    expect(m.show.videoModel).toBe('Veo 3.1 - Fast')
    done(['singer3', 'band1', 'audience2'])
    m.compareStart.mockResolvedValue('lote')
    m.compareRead.mockResolvedValue({ path: 'x', url: 'ok', duration: 5, width: 1600, height: 896, fps: 25 })
    await steps(3)
    await approveShowProof('show', 'ltx-2.3-hq-b')
    await startShowVideos('show', true, 'Veo 3.1 - Quality')
    expect(m.show.videoModel).toBe('Veo 3.1 - Quality')
  })
})
