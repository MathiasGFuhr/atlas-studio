import { describe, expect, it, vi } from 'vitest'
vi.mock('../../paths', () => ({ getUserDataPath: () => '' }))
vi.mock('../neural/NeuralChatService', () => ({ listNeuralChatProviders: (d: { ready: string[] }) => ['codex', 'claude', 'antigravity'].map(id => ({ id, label: id, ready: d.ready.includes(id) })) }))
vi.mock('../neural/NeuralAccessPolicy', () => ({ isNeuralEnabled: () => false }))
vi.mock('../neural/NeuralIdentity', () => ({ resolveNeuralOwner: async () => null }))
vi.mock('../neural/NeuralRetrievalService', () => ({ retrieveChatNeuralContext: vi.fn() }))
vi.mock('../security/ownerStationGate', () => ({ ownerStationGate: { assertAllowed: async () => { throw new Error('x') } } }))
vi.mock('../aiStudio/visionDerivativeHelper', () => ({ prepareVisionImageBatch: vi.fn() }))
import { neuralReleaseMemories, parseReleaseJson, runReleaseAi, verifyYoutubeExamples } from './releaseAi'

describe('IA do pacote de lançamento', () => {
  it('confere os vídeos no YouTube, usa o título real e descarta os inexistentes', async () => {
    const fetchImpl = vi.fn(async (url: unknown) => String(url).includes('aaaaaaaaaaa') ? new Response(JSON.stringify({ title: 'Título\nreal', author_name: 'Canal' })) : new Response('', { status: 404 }))
    expect(await verifyYoutubeExamples([{ id: 'aaaaaaaaaaa', why: 'w' }, { id: 'bbbbbbbbbbb', why: 'w' }], fetchImpl as typeof fetch)).toEqual([{ title: 'Título real', channel: 'Canal', url: 'https://www.youtube.com/watch?v=aaaaaaaaaaa', why: 'w' }])
  })
  it('a pesquisa exige um provedor que pesquisa; os textos aceitam qualquer um', async () => {
    const step = vi.fn(async () => ({ ok: true })), deps = { ready: ['antigravity'], antigravityService: { runAiStudioStructuredStep: step } } as never
    await expect(runReleaseAi(deps, { name: 'n', schema: {}, prompt: 'p', webSearch: true })).rejects.toThrow(/Conecte o Codex/)
    expect((await runReleaseAi(deps, { name: 'n', schema: {}, prompt: 'p' })).data).toEqual({ ok: true })
  })
  it('lê JSON cercado de texto e segue sem memórias quando o Neural está indisponível', async () => {
    expect(parseReleaseJson('```json\n{"a":1}\n```')).toEqual({ a: 1 })
    expect(() => parseReleaseJson('nada')).toThrow()
    expect(await neuralReleaseMemories('m', 't')).toEqual({ block: '', count: 0 })
  })
})
