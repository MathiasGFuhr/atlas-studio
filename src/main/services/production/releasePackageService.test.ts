import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({
  values: new Map<string, string>(), root: '', scenes: [] as Array<Record<string, any>>, add: vi.fn(), start: vi.fn(), ai: vi.fn(), verify: vi.fn(), register: vi.fn((i: { localPath: string }) => ({ id: 'ref:' + i.localPath })), cast: vi.fn(), options: vi.fn(), download: vi.fn(), approve: vi.fn(), imported: [] as Array<{ kind: string; name: string; sha256: string; data: Buffer }>, selected: vi.fn(),
}))
vi.mock('../../db/database', () => ({
  getDb: () => ({ prepare: (sql: string) => ({
    get: (k: string) => m.values.has(k) ? { value: m.values.get(k) } : undefined, run: (k: string, v: string) => m.values.set(k, v),
    all: () => sql.includes('thumbnail_path') ? [] : [...m.values].filter(([k]) => k.startsWith('release_package')).map(([key, value]) => ({ key, value })),
  }), persist: () => {} }), requestDatabasePersistSoon: () => true,
}))
vi.mock('../../paths', () => ({ getUserDataPath: () => m.root }))
vi.mock('../../repositories/projectRepository', () => ({ projectRepository: { get: (id: string) => id === 'flow' ? { id, workspace: 'flow' } : { id, name: 'Minha Música', channelId: 'c', songLyrics: 'Eu fico aqui' }, create: () => ({ id: 'flow' }) } }))
vi.mock('../../repositories/musicRepository', () => ({ musicRepository: { list: () => [] } }))
vi.mock('../../repositories/channelRepository', () => ({ channelRepository: { get: () => ({ id: 'c', name: 'Daniel', description: '' }), listRecentTitles: () => ['Antigo'] } }))
vi.mock('../../repositories/channelLinksRepository', () => ({ channelLinksRepository: { get: () => [{ name: 'Spotify', url: 'https://s.com/' }] } }))
vi.mock('../../repositories/quickPromptRepository', () => ({ quickPromptRepository: { list: () => [
  { id: '1', name: 'Titulos', text: 'MASTER ARCHITECTURE: ENGENHARIA DE TÍTULOS' }, { id: '2', name: 'DIREÇÃO MASTER THUMB', text: 'DIREÇÃO MASTER THUMBNAILS' }], listTabs: () => [] } }))
vi.mock('../../repositories/productionCenterRepository', () => ({ productionCenterRepository: { snapshot: () => ({ data: { publication: { title: '' } } }), mutate: m.selected,
  importArtworks: async (_id: string, kind: string, [file]: string[]) => { const data = fs.readFileSync(file!); m.imported.push({ kind, name: path.basename(file!), sha256: createHash('sha256').update(data).digest('hex'), data }); return { data: { artworks: [{ id: 'art-1', kind, sha256: m.imported.at(-1)!.sha256, exists: true }] } } } } }))
vi.mock('../../repositories/flowImagesRegistry', () => ({ flowImagesRegistry: { registerImage: m.register } }))
vi.mock('../../repositories/flowVideoRepository', () => ({ flowVideoRepository: { getBatch: () => ({ id: 'b', scenes: [...m.scenes] }), getScene: (id: string) => m.scenes.find(s => s.id === id) ?? null } }))
vi.mock('../flow/video/FlowVideoQueueService', () => ({ flowVideoQueueService: { createBatch: () => ({ id: 'b' }), addScene: m.add, startBatch: m.start, getAssetDownloadOptions: m.options, downloadProjectAssets: m.download, approveSceneImage: m.approve } }))
vi.mock('../atlasPreview/AtlasPreviewService', () => ({ resolveRemoteImageStatus: (scene: { status: string } | null, saved: boolean) => !scene ? 'uncertain' : saved ? 'ready' : scene.status === 'failed' ? 'failed' : 'queued' }))
vi.mock('../liveDirector/LiveDirectorService', () => ({ readArtistCastForChannel: m.cast }))
vi.mock('../media/localImageUrl', () => ({ localImageThumbUrl: (f: string) => 'atlas-media://' + f }))
vi.mock('../quickPrompts/sharedPromptService', () => ({ sharedPromptService: { listShared: async () => ({ items: [] }) } }))
vi.mock('./releaseAi', () => ({ neuralReleaseMemories: async () => ({ block: 'gosta de títulos curtos', count: 1 }), runReleaseAi: m.ai, verifyYoutubeExamples: m.verify }))
import { runFfmpeg } from '../audio/ffmpeg'
import { applyReleaseArt, generateReleaseArt, generateReleaseTexts, getRelease } from './releasePackageService'

const deps = {}, consent = { confirmedPaidRun: true, uploadConsent: true }
const dir = { concept: 'c', lettering: 'FICA', typography: 't', palette: 'p', prompt: 'x' }
const covers = { portrait: dir, scene: dir, symbol: dir }
const example = { title: 'Real', channel: 'Canal', url: 'https://www.youtube.com/watch?v=a', why: 'w' }
beforeEach(() => {
  m.root = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-release-test-'))
  const photo = path.join(m.root, 'artist.png'); fs.writeFileSync(photo, 'x')
  m.values.clear(); m.scenes = []
  m.cast.mockReset().mockReturnValue({ stageName: 'Daniel de Jesus', primaryPhotoPath: photo, characterSheetPath: null, bandSheetPath: null, formationType: 'solo' })
  m.add.mockReset().mockImplementation((_b: string, input: object) => { m.scenes.push({ id: 's' + m.scenes.length, projectId: 'flow', status: 'draft', jobs: [], assets: [], ...input }); return { scenes: [...m.scenes] } })
  m.start.mockReset().mockImplementation(async () => { for (const s of m.scenes) if (s.status === 'draft') { s.status = 'queued'; s.jobs = [{}] } })
  m.verify.mockReset().mockResolvedValue([example, example, example])
  m.ai.mockReset().mockImplementation(async (_d: unknown, r: { name: string }) => ({ provider: 'Codex', data: r.name === 'release-research' ? { examples: [], patterns: ['curto'], avoid: ['clichê'] }
    : r.name === 'release-texts' ? { titles: [{ title: 'Título forte', angle: 'a', reason: 'r' }], hook: 'Texto', about: 'História', invite: 'E você?', hashtags: ['#fe'], tags: ['fé'] } : { thumbnails: [dir, dir, dir], covers } }))
  m.options.mockReset().mockResolvedValue({ items: [{ choices: [{ quality: 'saved', label: '' }] }] }); m.download.mockReset(); m.approve.mockReset()
})
afterEach(() => fs.rmSync(m.root, { recursive: true, force: true }))

describe('Pacote de lançamento', () => {
  it('pesquisa no YouTube antes de escrever, usa prompt master e memórias, e inclui os links do cantor', async () => {
    const view = await generateReleaseTexts('m', deps)
    expect(m.ai.mock.calls.map(c => [c[1].name, Boolean(c[1].webSearch)])).toEqual([['release-research', true], ['release-texts', false]])
    const prompt = m.ai.mock.calls[1]![1].prompt as string
    for (const part of ['ENGENHARIA DE TÍTULOS', '"Real" (Canal)', 'curto', 'gosta de títulos curtos', 'Antigo', 'Eu fico aqui']) expect(prompt).toContain(part)
    expect(view.texts?.description).toBe('Texto\n\nSOBRE A MÚSICA\nHistória\n\nOUÇA NAS PLATAFORMAS\nSpotify: https://s.com/\n\nLETRA\nEu fico aqui\n\nE você?\n\n#fe')
    expect(view.stage).toBeNull()
    // A pesquisa recente é reaproveitada e os títulos descartados não voltam.
    await generateReleaseTexts('m', deps)
    expect(m.ai).toHaveBeenCalledTimes(3)
    expect(m.ai.mock.calls[2]![1].prompt).toContain('Título forte')
  })
  it('não escreve títulos quando a pesquisa não traz vídeos reais', async () => {
    m.verify.mockResolvedValue([example])
    await expect(generateReleaseTexts('m', deps)).rejects.toThrow(/não encontrou vídeos/)
    expect(m.ai).toHaveBeenCalledTimes(1)
    expect(getRelease('m').texts).toBeNull()
  })
  it('exige confirmação e referência antes de qualquer envio', async () => {
    await expect(generateReleaseArt('m', { confirmedPaidRun: false, uploadConsent: true }, deps)).rejects.toThrow(/Confirme a geração/)
    await expect(generateReleaseArt('m', { confirmedPaidRun: true, uploadConsent: false }, deps)).rejects.toThrow(/direito de uso/)
    m.cast.mockReturnValue(null)
    await expect(generateReleaseArt('m', consent, deps)).rejects.toThrow(/foto de referência/)
    expect(m.ai).not.toHaveBeenCalled(); expect(m.start).not.toHaveBeenCalled()
  })
  it('envia três thumbs 16:9 e três capas 1:1 com as referências exatas e não duplica envios ativos', async () => {
    const view = await generateReleaseArt('m', consent, deps)
    expect(m.add.mock.calls.map(c => c[1].settings.aspectRatio)).toEqual(['16:9', '16:9', '16:9', '1:1', '1:1', '1:1'])
    expect(m.add.mock.calls[0]![1].refOverrides).toMatchObject({ selectionMode: 'exact', includeIds: ['ref:' + path.join(m.root, 'artist.png')] })
    // A capa de símbolo não mostra pessoas: enviar o rosto faria o Flow colocar o artista nela.
    expect(m.add.mock.calls.map(c => c[1].refOverrides.includeIds.length)).toEqual([1, 1, 1, 1, 1, 0])
    expect(m.start).toHaveBeenCalledTimes(1)
    expect(view.art.every(a => a.status === 'queued')).toBe(true)
    await expect(generateReleaseArt('m', consent, deps)).rejects.toThrow(/ainda em geração/)
    await expect(generateReleaseArt('m', { ...consent, retryId: view.art[0]!.id }, deps)).rejects.toThrow(/ainda pode estar/)
  })
  it('segura antes do Flow só a thumb que repete o título da tela e envia quando o usuário confirma', async () => {
    m.ai.mockResolvedValue({ provider: 'Codex', data: { thumbnails: [{ ...dir, lettering: 'PORTA ABERTA' }, dir, dir], covers } })
    const view = await generateReleaseArt('m', { ...consent, title: 'A Porta Que Você Deixou' }, deps)
    expect(m.ai.mock.calls[0]![1].prompt).toContain('TÍTULO DO VÍDEO: A Porta Que Você Deixou')
    expect(m.add).toHaveBeenCalledTimes(5)
    expect(view.art.map(a => a.status)).toEqual(['held', 'queued', 'queued', 'queued', 'queued', 'queued'])
    for (const s of m.scenes) { s.status = 'failed' }
    const next = await generateReleaseArt('m', { ...consent, retryId: view.art[0]!.id }, deps)
    expect(m.add).toHaveBeenCalledTimes(6)
    expect(next.art[0]!.status).toBe('queued')
  })
  it('mostra a imagem pronta, mantém a original ao gerar outra e avisa as próximas músicas do que já foi usado', async () => {
    const { art } = await generateReleaseArt('m', consent, deps), file = path.join(m.root, 'out.png')
    fs.writeFileSync(file, 'img')
    for (const s of m.scenes) { s.status = 'completed'; s.assets = [{ kind: 'generated_image', approvalStatus: 'pending', filePath: file }] }
    expect(getRelease('m').art.every(a => a.status === 'ready' && a.previewUrl)).toBe(true)
    const next = await generateReleaseArt('m', { ...consent, retryId: art[0]!.id }, deps)
    expect(next.art).toHaveLength(7)
    expect(next.art.filter(a => a.status === 'ready')).toHaveLength(6)
    await generateReleaseArt('outra', consent, deps)
    expect(m.ai.mock.calls.at(-1)![1].prompt).toContain('c | paleta: p | letreiro: t')
  })
  it.each([['1376x768', 0, 1280, 720], ['1024x1024', 3, 3000, 3000]] as const)('finaliza WebP %s do Flow na medida de publicação e define como principal', async (size, index, width, height) => {
    const { art } = await generateReleaseArt('m', consent, deps), file = path.join(m.root, 'out.webp')
    await runFfmpeg(['-y', '-f', 'lavfi', '-i', 'testsrc=s=' + size, '-frames:v', '1', file])
    m.scenes[index]!.status = 'completed'; m.scenes[index]!.assets = [{ kind: 'generated_image', approvalStatus: 'pending', filePath: file }]
    const result = await applyReleaseArt('m', art[index]!.id)
    expect(result.sourceEdge).toBe(Number(size.split('x')[1]))
    const saved = m.imported.at(-1)!, sof = saved.data.findIndex((b, i) => b === 0xff && [0xc0, 0xc2].includes(saved.data[i + 1]!))
    expect([saved.data.readUInt16BE(sof + 7), saved.data.readUInt16BE(sof + 5)]).toEqual([width, height])
    expect(m.selected).toHaveBeenCalledWith('m', { kind: 'select_artwork', id: 'art-1' })
  })
  it('gera só as três capas, preserva as thumbs e não espera por elas', async () => {
    const first = await generateReleaseArt('m', consent, deps), thumbs = first.art.filter(a => a.kind === 'thumbnail').map(a => a.id)
    await expect(generateReleaseArt('m', { ...consent, scope: 'cover' }, deps)).rejects.toThrow(/ainda em geração/)
    for (const s of m.scenes.slice(3)) s.status = 'failed'
    m.ai.mockResolvedValue({ provider: 'Codex', data: { covers } })
    const view = await generateReleaseArt('m', { ...consent, scope: 'cover' }, deps)
    expect(m.ai.mock.calls.at(-1)![1].schema.required).toEqual(['covers'])
    expect(m.add).toHaveBeenCalledTimes(9)
    expect(view.art.filter(a => a.kind === 'thumbnail').map(a => a.id)).toEqual(thumbs)
    expect(view.art.filter(a => a.kind === 'cover').map(a => a.model)).toEqual(['portrait', 'scene', 'symbol'])
  })
  it('busca a capa em alta no Flow, marca a escolhida e usa a cópia salva quando a alta não vem', async () => {
    const { art } = await generateReleaseArt('m', consent, deps), file = path.join(m.root, 'out.png'), high = path.join(m.root, '4.png')
    await runFfmpeg(['-y', '-f', 'lavfi', '-i', 'testsrc=s=1024x1024', '-frames:v', '1', file])
    await runFfmpeg(['-y', '-f', 'lavfi', '-i', 'testsrc=s=2048x2048', '-frames:v', '1', high])
    m.scenes[3]!.status = 'completed'; m.scenes[3]!.assets = [{ id: 'asset', kind: 'generated_image', approvalStatus: 'pending', filePath: file }]
    m.options.mockResolvedValue({ items: [{ choices: [{ quality: 'saved', label: '' }, { quality: '2k', label: '', remoteQuality: '2k', requiresCreditConfirmation: false }, { quality: '4k', label: '', remoteQuality: '4k', requiresCreditConfirmation: true }] }] })
    m.download.mockResolvedValue({ exportedFiles: [high] })
    expect((await applyReleaseArt('m', art[3]!.id)).sourceEdge).toBe(2048)
    expect(m.approve).toHaveBeenCalledWith('s3', 'asset')
    // 4K com possível custo nunca é pedido sem confirmação.
    expect(m.download).toHaveBeenCalledWith(expect.objectContaining({ assetIds: ['asset'], imageQuality: '2k' }))
    expect(getRelease('m').art[3]!.artworkId).toBe('art-1')
    m.download.mockRejectedValue(new Error('Flow fechado'))
    expect((await applyReleaseArt('m', art[3]!.id)).sourceEdge).toBe(1024)
  })
  it('falha antes do envio libera nova tentativa; envio incerto não', async () => {
    m.start.mockRejectedValueOnce(new Error('Flow desconectado'))
    await expect(generateReleaseArt('m', consent, deps)).rejects.toThrow('Flow desconectado')
    const saved = () => JSON.parse(m.values.get('release_package:v1:m')!).art as Array<{ status: string }>
    expect(saved().every(a => a.status === 'failed')).toBe(true)
    m.values.clear(); m.scenes = []
    m.start.mockImplementationOnce(async () => { for (const s of m.scenes) { s.status = 'generating_image'; s.jobs = [{}] } throw new Error('caiu') })
    await expect(generateReleaseArt('m', consent, deps)).rejects.toThrow('caiu')
    expect(saved().every(a => a.status === 'uncertain')).toBe(true)
  })
})
