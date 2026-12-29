import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({
  values: new Map<string, string>(), root: '', scenes: [] as Array<Record<string, any>>, add: vi.fn(), start: vi.fn(), ai: vi.fn(), verify: vi.fn(), register: vi.fn((i: { localPath: string }) => ({ id: 'ref:' + i.localPath })), cast: vi.fn(), options: vi.fn(), download: vi.fn(), approve: vi.fn(), imported: [] as Array<{ kind: string; name: string; sha256: string; data: Buffer }>, selected: vi.fn(), recentDescs: [] as string[],
}))
vi.mock('../../db/database', () => ({
  getDb: () => ({ prepare: (sql: string) => ({
    get: (k: string) => m.values.has(k) ? { value: m.values.get(k) } : undefined, run: (k: string, v: string) => m.values.set(k, v),
    all: () => sql.includes('thumbnail_path') ? [] : [...m.values].filter(([k]) => k.startsWith('release_package')).map(([key, value]) => ({ key, value })),
  }), persist: () => {} }), requestDatabasePersistSoon: () => true,
}))
vi.mock('../../paths', () => ({ getUserDataPath: () => m.root }))
vi.mock('../../repositories/projectRepository', () => ({ projectRepository: { get: (id: string) => id === 'flow' ? { id, workspace: 'flow' } : { id, name: 'Minha Música', description: 'Notas da música', channelId: 'c', songLyrics: 'Eu fico aqui' }, create: () => ({ id: 'flow' }) } }))
vi.mock('../../repositories/musicRepository', () => ({ musicRepository: { list: () => [] } }))
vi.mock('../../repositories/channelRepository', () => ({ channelRepository: { get: () => ({ id: 'c', name: 'Daniel', description: 'Canal de louvor autoral' }), listRecentTitles: () => ['Antigo'], listRecentDescriptions: () => m.recentDescs } }))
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
import { applyReleaseArt, generateReleaseArt, generateReleaseTexts, getRelease, selectReleaseTitle } from './releasePackageService'

const deps = {}, consent = { confirmedPaidRun: true, uploadConsent: true }
const thumbs = { ...consent, scope: 'thumbnail' as const }, coversOnly = { ...consent, scope: 'cover' as const }
const dir = { concept: 'c', lettering: 'FICA', typography: 't', palette: 'p', prompt: 'x' }
const thumbReply = { musical: [dir, dir], conceptual: [dir, dir] }
const covers = { portrait: dir, scene: dir, symbol: dir }
const example = { title: 'Real', channel: 'Canal', url: 'https://www.youtube.com/watch?v=a', why: 'w' }
beforeEach(() => {
  m.root = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-release-test-'))
  const photo = path.join(m.root, 'artist.png'); fs.writeFileSync(photo, 'x')
  m.values.clear(); m.scenes = []; m.recentDescs = ['Abertura publicada antes no canal.\n\nOUÇA NAS PLATAFORMAS\nSpotify: https://s.com/']
  m.cast.mockReset().mockReturnValue({ stageName: 'Daniel de Jesus', primaryPhotoPath: photo, characterSheetPath: null, bandSheetPath: null, formationType: 'solo' })
  m.add.mockReset().mockImplementation((_b: string, input: object) => { m.scenes.push({ id: 's' + m.scenes.length, projectId: 'flow', status: 'draft', jobs: [], assets: [], ...input }); return { scenes: [...m.scenes] } })
  m.start.mockReset().mockImplementation(async () => { for (const s of m.scenes) if (s.status === 'draft') { s.status = 'queued'; s.jobs = [{}] } })
  m.verify.mockReset().mockResolvedValue([example, example, example])
  m.ai.mockReset().mockImplementation(async (_d: unknown, r: { name: string }) => ({ provider: 'Codex', data: r.name === 'release-research'
    ? { examples: [], patterns: ['curto'], avoid: ['clichê'], descriptionPatterns: ['abertura humana direta'], descriptionAvoid: ['resumo em terceira pessoa'] }
    : r.name === 'release-texts'
      ? { titles: [{ title: 'Título forte', angle: 'a', reason: 'r' }] }
      : r.name === 'release-description'
        ? { hook: 'Texto', about: 'História', invite: '', hashtags: ['#fe'], tags: ['fé'] }
        : { ...thumbReply, covers } }))
  m.options.mockReset().mockResolvedValue({ items: [{ choices: [{ quality: 'saved', label: '' }] }] }); m.download.mockReset(); m.approve.mockReset()
})
afterEach(() => fs.rmSync(m.root, { recursive: true, force: true }))

describe('Pacote de lançamento', () => {
  it('pesquisa títulos e descrições no YouTube, faz chamada dedicada para descrição com memória e inclui os links do cantor', async () => {
    const stages: unknown[] = [], reply = m.ai.getMockImplementation()!
    m.ai.mockImplementation(async (d: unknown, r: { name: string }) => { stages.push([r.name, getRelease('m').stage]); return reply(d, r) })
    const view = await generateReleaseTexts('m', deps)
    expect(stages).toEqual([['release-research', 'research'], ['release-texts', 'texts'], ['release-description', 'description']])
    expect(m.ai.mock.calls.map(c => [c[1].name, Boolean(c[1].webSearch)])).toEqual([['release-research', true], ['release-texts', false], ['release-description', false]])
    const titlesPrompt = m.ai.mock.calls[1]![1].prompt as string
    for (const part of ['ENGENHARIA DE TÍTULOS', '"Real" (Canal)', 'curto', 'gosta de títulos curtos', 'Antigo', 'Eu fico aqui']) expect(titlesPrompt).toContain(part)
    const descPrompt = m.ai.mock.calls[2]![1].prompt as string
    for (const part of ['Título forte', 'abertura humana direta', 'resumo em terceira pessoa', 'Canal de louvor autoral', 'Notas da música', 'Abertura publicada antes no canal.', 'Eu fico aqui']) expect(descPrompt).toContain(part)
    expect(descPrompt).not.toContain('https://s.com/')
    expect(view.texts?.description).toBe('Texto\n\nSOBRE A MÚSICA\nHistória\n\nOUÇA NAS PLATAFORMAS\nSpotify: https://s.com/\n\nLETRA\nEu fico aqui\n\n#fe')
    expect(view.stage).toBeNull()
    // A pesquisa recente com padrões de descrição é reaproveitada; títulos e descrições descartados entram na memória.
    await generateReleaseTexts('m', deps)
    expect(m.ai).toHaveBeenCalledTimes(5)
    expect(m.ai.mock.calls[3]![1].prompt).toContain('Título forte')
    expect(m.ai.mock.calls[4]![1].prompt).toContain('Texto História')
  })
  it('permite gerar só outra descrição preservando os títulos e refaz pesquisas antigas sem padrões de descrição', async () => {
    await generateReleaseTexts('m', deps)
    const saved = JSON.parse(m.values.get('release_package:v1:m')!)
    delete saved.research.descriptionPatterns
    m.values.set('release_package:v1:m', JSON.stringify(saved))
    m.ai.mockClear()
    const reply = m.ai.getMockImplementation()!
    m.ai.mockImplementation(async (d: unknown, r: { name: string }) => r.name === 'release-description'
      ? { provider: 'Codex', data: { hook: 'Nova abertura', about: 'Novo texto humano', invite: '', hashtags: ['#fe'], tags: ['fé'] } }
      : reply(d, r))
    const next = await generateReleaseTexts('m', deps, { scope: 'description', title: 'Título escolhido na tela' })
    expect(m.ai.mock.calls.map(c => c[1].name)).toEqual(['release-research', 'release-description'])
    expect(m.ai.mock.calls[1]![1].prompt).toContain('Título escolhido na tela')
    expect(m.ai.mock.calls[1]![1].prompt).toContain('Texto História')
    expect(next.texts?.titles.map(t => t.title)).toEqual(['Título forte'])
    expect(next.texts?.description).toContain('Nova abertura')
    expect(next.texts?.description).toContain('Novo texto humano')
    // Outra música do mesmo cantor recebe a descrição gerada aqui como memória antirrepetição.
    m.ai.mockClear()
    await generateReleaseTexts('outra', deps)
    expect(m.ai.mock.calls[2]![1].prompt).toContain('Nova abertura Novo texto humano')
  })
  it('traduz os títulos já escritos sem pesquisar nem trocar título e descrição', async () => {
    await expect(generateReleaseTexts('m', deps, { scope: 'translation' })).rejects.toThrow(/títulos/)
    const before = (await generateReleaseTexts('m', deps)).texts!
    expect(before.titles[0]!.translation).toBeUndefined()
    m.ai.mockClear().mockResolvedValue({ provider: 'Claude', data: { translations: ['Não leve meu bom humor'] } })
    const after = (await generateReleaseTexts('m', deps, { scope: 'translation' })).texts!
    expect(m.ai.mock.calls.map(c => [c[1].name, Boolean(c[1].webSearch)])).toEqual([['release-translation', false]])
    expect(m.ai.mock.calls[0]![1].prompt).toContain('Título forte')
    expect(after).toEqual({ ...before, titles: [{ ...before.titles[0], translation: 'Não leve meu bom humor' }] })
    m.ai.mockResolvedValue({ provider: 'Claude', data: { translations: [] } })
    await expect(generateReleaseTexts('m', deps, { scope: 'translation' })).rejects.toThrow(/tradução/)
    expect(getRelease('m').texts).toEqual(after)
  })
  it('salva o título escolhido pelo usuário, mantém em recargas, descrição e tradução e reseta ao gerar novos títulos', async () => {
    await expect(Promise.resolve().then(() => selectReleaseTitle('m', 'Qualquer'))).rejects.toThrow(/Gere os títulos/)
    const defaultImpl = m.ai.getMockImplementation()!
    let titleBatch = 0
    m.ai.mockImplementation(async (d: unknown, r: { name: string }) => {
      if (r.name === 'release-texts') {
        titleBatch++
        return {
          provider: 'Codex',
          data: {
            titles: titleBatch === 1
              ? [
                  { title: 'Primeira Opção', angle: 'a', reason: 'r1' },
                  { title: 'Segunda Opção', angle: 'b', reason: 'r2' },
                  { title: 'Terceira Opção', angle: 'c', reason: 'r3' },
                ]
              : [
                  { title: 'Novo Título 1', angle: 'a', reason: 'r1' },
                  { title: 'Novo Título 2', angle: 'b', reason: 'r2' },
                ],
          },
        }
      }
      if (r.name === 'release-translation') {
        return { provider: 'Claude', data: { translations: ['First', 'Second', 'Third'] } }
      }
      return defaultImpl(d, r)
    })

    const initial = await generateReleaseTexts('m', deps)
    expect(initial.texts?.selectedTitle).toBeUndefined()

    // Fallback para projetos antigos: se a publicação já salvou a segunda opção, ela já vem marcada.
    m.values.set('production_center:v1:m', JSON.stringify({ publication: { title: 'Segunda Opção' } }))
    expect(getRelease('m').texts?.selectedTitle).toBe('Segunda Opção')

    // Escolha explícita do usuário persiste e prevalece mesmo se voltar para a primeira opção.
    const pickedThird = selectReleaseTitle('m', 'Terceira Opção')
    expect(pickedThird.texts?.selectedTitle).toBe('Terceira Opção')
    expect(getRelease('m').texts?.selectedTitle).toBe('Terceira Opção')

    // Traduzir títulos e gerar outra descrição preservam o título marcado (e usam ele na descrição).
    const translated = await generateReleaseTexts('m', deps, { scope: 'translation' })
    expect(translated.texts?.selectedTitle).toBe('Terceira Opção')
    m.ai.mockClear()
    const newDesc = await generateReleaseTexts('m', deps, { scope: 'description' })
    expect(newDesc.texts?.selectedTitle).toBe('Terceira Opção')
    expect(m.ai.mock.calls[0]![1].prompt).toContain('Terceira Opção')

    // Escolher explicitamente a primeira opção sobrepõe o fallback salvo na publicação.
    expect(selectReleaseTitle('m', 'Primeira Opção').texts?.selectedTitle).toBe('Primeira Opção')
    expect(getRelease('m').texts?.selectedTitle).toBe('Primeira Opção')

    // Título inexistente nas sugestões atuais é recusado sem perder o atual.
    expect(() => selectReleaseTitle('m', 'Inexistente')).toThrow(/não está nas sugestões/)
    expect(getRelease('m').texts?.selectedTitle).toBe('Primeira Opção')

    // Buscar outros títulos limpa a seleção antiga para a nova lista começar limpa.
    const regenerated = await generateReleaseTexts('m', deps)
    expect(regenerated.texts?.titles.map(t => t.title)).toEqual(['Novo Título 1', 'Novo Título 2'])
    expect(regenerated.texts?.selectedTitle).toBeUndefined()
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
  it('o pedido de thumb gera só 4 thumbs (2 musicais + 2 conceituais) e o de capa gera só capas, com as referências exatas', async () => {
    const first = await generateReleaseArt('m', thumbs, deps)
    expect(m.add.mock.calls.map(c => c[1].settings.aspectRatio)).toEqual(['16:9', '16:9', '16:9', '16:9'])
    expect(m.add.mock.calls[0]![1].refOverrides).toMatchObject({ selectionMode: 'exact', includeIds: ['ref:' + path.join(m.root, 'artist.png')] })
    expect(m.ai.mock.calls[0]![1].schema.required).toEqual(['musical', 'conceptual'])
    expect(first.art.map(a => [a.kind, a.style, a.status])).toEqual([
      ['thumbnail', 'musical', 'queued'],
      ['thumbnail', 'musical', 'queued'],
      ['thumbnail', 'conceptual', 'queued'],
      ['thumbnail', 'conceptual', 'queued'],
    ])
    // As capas não esperam as thumbs que ainda estão no Flow, nem mexem nelas.
    const both = await generateReleaseArt('m', coversOnly, deps)
    expect(m.add.mock.calls.slice(4).map(c => c[1].settings.aspectRatio)).toEqual(['1:1', '1:1', '1:1'])
    // A capa de símbolo não mostra pessoas: enviar o rosto faria o Flow colocar o artista nela.
    expect(m.add.mock.calls.slice(4).map(c => c[1].refOverrides.includeIds.length)).toEqual([1, 1, 0])
    expect(m.ai.mock.calls[1]![1].schema.required).toEqual(['covers'])
    expect(both.art.filter(a => a.kind === 'thumbnail').map(a => a.id)).toEqual(first.art.map(a => a.id))
    expect(both.art.filter(a => a.kind === 'cover').map(a => a.model)).toEqual(['portrait', 'scene', 'symbol'])
    expect(m.start).toHaveBeenCalledTimes(2)
  })
  it('para banda, envia a ficha da banda e os integrantes para a IA e anexa a banda nas 2 thumbs musicais (preservando só o cantor nas 2 conceituais)', async () => {
    const artistPhoto = path.join(m.root, 'artist.png')
    const bandSheet = path.join(m.root, 'band.png'); fs.writeFileSync(bandSheet, 'b')
    m.cast.mockReturnValue({
      stageName: 'Stonehound',
      primaryPhotoPath: artistPhoto,
      characterSheetPath: null,
      bandSheetPath: bandSheet,
      formationType: 'band',
      bandMembers: [
        { name: 'Luke', instrument: 'Guitarra elétrica', appearanceNotes: 'jaqueta jeans' },
        { name: 'Sam', instrument: 'Bateria' },
      ],
      bandSheetSummary: 'Guitarrista em pé à esquerda e baterista à direita',
      musicalStyleNotes: 'Southern rock clássico',
      officialEquipmentNotes: 'Les Paul sunburst e bateria vintage',
    })
    const view = await generateReleaseArt('m', thumbs, deps)
    expect(m.ai.mock.calls[0]![1].images).toContain(bandSheet)
    const aiPrompt = m.ai.mock.calls[0]![1].prompt as string
    for (const part of ['Luke (Guitarra elétrica — jaqueta jeans)', 'Sam (Bateria)', 'Guitarrista em pé à esquerda', 'Southern rock clássico', 'FICHA DA BANDA']) {
      expect(aiPrompt).toContain(part)
    }
    // As 2 musicais recebem cantor + banda e instrução explícita da ficha da banda; as 2 conceituais recebem só o cantor.
    expect(m.add.mock.calls.slice(0, 2).map(c => c[1].refOverrides.includeIds)).toEqual([
      ['ref:' + artistPhoto, 'ref:' + bandSheet],
      ['ref:' + artistPhoto, 'ref:' + bandSheet],
    ])
    expect(m.add.mock.calls.slice(2, 4).map(c => c[1].refOverrides.includeIds)).toEqual([
      ['ref:' + artistPhoto],
      ['ref:' + artistPhoto],
    ])
    expect(m.add.mock.calls[0]![1].imagePrompt).toContain('attached band reference sheet')
    expect(m.add.mock.calls[2]![1].imagePrompt).not.toContain('attached band reference sheet')
    // Gerar outra versão de uma thumb musical pronta mantém o estilo musical e continua enviando a ficha da banda.
    const out = path.join(m.root, 'ready.png'); fs.writeFileSync(out, 'img')
    m.scenes[0]!.status = 'completed'; m.scenes[0]!.assets = [{ kind: 'generated_image', approvalStatus: 'pending', filePath: out }]
    const retried = await generateReleaseArt('m', { ...consent, retryId: view.art[0]!.id }, deps)
    expect(retried.art[1]!.style).toBe('musical')
    expect(m.add.mock.calls[4]![1].refOverrides.includeIds).toEqual(['ref:' + artistPhoto, 'ref:' + bandSheet])
    expect(m.add.mock.calls[4]![1].imagePrompt).toContain('attached band reference sheet')
  })
  it('não duplica envios ativos do mesmo tipo e recusa pedido sem tipo', async () => {
    const { art } = await generateReleaseArt('m', thumbs, deps)
    await expect(generateReleaseArt('m', thumbs, deps)).rejects.toThrow(/Há thumbs ainda em geração/)
    await expect(generateReleaseArt('m', { ...consent, retryId: art[0]!.id }, deps)).rejects.toThrow(/ainda pode estar/)
    await generateReleaseArt('m', coversOnly, deps)
    await expect(generateReleaseArt('m', coversOnly, deps)).rejects.toThrow(/Há capas ainda em geração/)
    await expect(generateReleaseArt('m', consent, deps)).rejects.toThrow(/thumbs ou capas/)
    expect(m.add).toHaveBeenCalledTimes(7)
  })
  it('gerar novas thumbs preserva as capas, mesmo as que falharam', async () => {
    const covers = (await generateReleaseArt('m', coversOnly, deps)).art.map(a => a.id)
    for (const s of m.scenes) s.status = 'failed'
    const view = await generateReleaseArt('m', thumbs, deps)
    expect(view.art.filter(a => a.kind === 'cover').map(a => a.id)).toEqual(covers)
  })
  it('informa qual tipo está sendo preparado, para só o cartão dele mostrar o andamento', async () => {
    const seen: unknown[] = [], reply = m.ai.getMockImplementation()!
    m.ai.mockImplementation(async (...args: unknown[]) => { const { stage, stageKind } = getRelease('m'); seen.push([stage, stageKind]); return reply(...args) })
    await generateReleaseArt('m', thumbs, deps)
    await generateReleaseArt('m', coversOnly, deps)
    expect(seen).toEqual([['direction', 'thumbnail'], ['direction', 'cover']])
    expect(getRelease('m').stageKind).toBeNull()
  })
  it('envia todas as thumbs direto ao Flow sem bloqueio, mesmo quando o letreiro repete palavras do título ou passa de 4 palavras', async () => {
    m.ai.mockResolvedValue({ provider: 'Codex', data: { musical: [{ ...dir, lettering: 'PORTA ABERTA' }, dir], conceptual: [{ ...dir, lettering: 'UMA FRASE MUITO LONGA DEMAIS' }, dir] } })
    const view = await generateReleaseArt('m', { ...thumbs, title: 'A Porta Que Você Deixou' }, deps)
    expect(m.ai.mock.calls[0]![1].prompt).toContain('TÍTULO DO VÍDEO: A Porta Que Você Deixou')
    expect(m.add).toHaveBeenCalledTimes(4)
    expect(view.art.map(a => a.status)).toEqual(['queued', 'queued', 'queued', 'queued'])
  })
  it('ainda permite gerar manualmente uma thumb legada salva como held', async () => {
    const legacyId = 'legacy-held-thumb'
    m.values.set('release_package:v1:m', JSON.stringify({
      texts: null, research: null, rejectedTitles: [], rejectedDescriptions: [], references: [], flowProjectId: null, flowBatchId: null,
      art: [{ ...dir, id: legacyId, kind: 'thumbnail', lettering: 'PORTA ABERTA', flowSceneId: null, status: 'held', createdAt: '2026-12-28T00:00:00.000Z' }],
    }))
    expect(getRelease('m').art[0]!.status).toBe('held')
    const next = await generateReleaseArt('m', { ...consent, retryId: legacyId }, deps)
    expect(m.add).toHaveBeenCalledTimes(1)
    expect(next.art[0]!.status).toBe('queued')
  })
  it('mostra a imagem pronta, mantém a original ao gerar outra e avisa as próximas músicas do que já foi usado', async () => {
    const { art } = await generateReleaseArt('m', thumbs, deps), file = path.join(m.root, 'out.png')
    fs.writeFileSync(file, 'img')
    for (const s of m.scenes) { s.status = 'completed'; s.assets = [{ kind: 'generated_image', approvalStatus: 'pending', filePath: file }] }
    expect(getRelease('m').art.every(a => a.status === 'ready' && a.previewUrl)).toBe(true)
    const next = await generateReleaseArt('m', { ...consent, retryId: art[0]!.id }, deps)
    expect(next.art).toHaveLength(5)
    expect(next.art.filter(a => a.status === 'ready')).toHaveLength(4)
    await generateReleaseArt('outra', thumbs, deps)
    expect(m.ai.mock.calls.at(-1)![1].prompt).toContain('[musical] c | paleta: p | letreiro: t')
  })
  it.each([['1376x768', 'thumbnail', 1280, 720], ['1024x1024', 'cover', 3000, 3000]] as const)('finaliza WebP %s do Flow na medida de publicação e define como principal', async (size, scope, width, height) => {
    const { art } = await generateReleaseArt('m', { ...consent, scope }, deps), file = path.join(m.root, 'out.webp')
    await runFfmpeg(['-y', '-f', 'lavfi', '-i', 'testsrc=s=' + size, '-frames:v', '1', file])
    m.scenes[0]!.status = 'completed'; m.scenes[0]!.assets = [{ kind: 'generated_image', approvalStatus: 'pending', filePath: file }]
    const result = await applyReleaseArt('m', art[0]!.id)
    expect(result.sourceEdge).toBe(Number(size.split('x')[1]))
    const saved = m.imported.at(-1)!, sof = saved.data.findIndex((b, i) => b === 0xff && [0xc0, 0xc2].includes(saved.data[i + 1]!))
    expect([saved.data.readUInt16BE(sof + 7), saved.data.readUInt16BE(sof + 5)]).toEqual([width, height])
    expect(m.selected).toHaveBeenCalledWith('m', { kind: 'select_artwork', id: 'art-1' })
  })
  it('busca a capa em alta no Flow, marca a escolhida e usa a cópia salva quando a alta não vem', async () => {
    const { art } = await generateReleaseArt('m', coversOnly, deps), file = path.join(m.root, 'out.png'), high = path.join(m.root, '4.png')
    await runFfmpeg(['-y', '-f', 'lavfi', '-i', 'testsrc=s=1024x1024', '-frames:v', '1', file])
    await runFfmpeg(['-y', '-f', 'lavfi', '-i', 'testsrc=s=2048x2048', '-frames:v', '1', high])
    m.scenes[0]!.status = 'completed'; m.scenes[0]!.assets = [{ id: 'asset', kind: 'generated_image', approvalStatus: 'pending', filePath: file }]
    m.options.mockResolvedValue({ items: [{ choices: [{ quality: 'saved', label: '' }, { quality: '2k', label: '', remoteQuality: '2k', requiresCreditConfirmation: false }, { quality: '4k', label: '', remoteQuality: '4k', requiresCreditConfirmation: true }] }] })
    m.download.mockResolvedValue({ exportedFiles: [high] })
    expect((await applyReleaseArt('m', art[0]!.id)).sourceEdge).toBe(2048)
    expect(m.approve).toHaveBeenCalledWith('s0', 'asset')
    // 4K com possível custo nunca é pedido sem confirmação.
    expect(m.download).toHaveBeenCalledWith(expect.objectContaining({ assetIds: ['asset'], imageQuality: '2k' }))
    expect(getRelease('m').art[0]!.artworkId).toBe('art-1')
    m.download.mockRejectedValue(new Error('Flow fechado'))
    expect((await applyReleaseArt('m', art[0]!.id)).sourceEdge).toBe(1024)
  })
  it('falha antes do envio libera nova tentativa; envio incerto não', async () => {
    m.start.mockRejectedValueOnce(new Error('Flow desconectado'))
    await expect(generateReleaseArt('m', thumbs, deps)).rejects.toThrow('Flow desconectado')
    const saved = () => JSON.parse(m.values.get('release_package:v1:m')!).art as Array<{ status: string }>
    expect(saved().every(a => a.status === 'failed')).toBe(true)
    m.values.clear(); m.scenes = []
    m.start.mockImplementationOnce(async () => { for (const s of m.scenes) { s.status = 'generating_image'; s.jobs = [{}] } throw new Error('caiu') })
    await expect(generateReleaseArt('m', thumbs, deps)).rejects.toThrow('caiu')
    expect(saved().every(a => a.status === 'uncertain')).toBe(true)
  })
})
