import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({
  values: new Map<string, string>(), root: '', scenes: [] as Array<Record<string, any>>, add: vi.fn(), start: vi.fn(), ai: vi.fn(), verify: vi.fn(), register: vi.fn((i: { localPath: string }) => ({ id: 'ref:' + i.localPath })), cast: vi.fn(), options: vi.fn(), download: vi.fn(), approve: vi.fn(), imported: [] as Array<{ kind: string; name: string; sha256: string; data: Buffer }>, selected: vi.fn(), recentDescs: [] as string[], saveGenres: vi.fn(), evidence: {} as Record<string, unknown>,
}))
const t = vi.hoisted(() => ({ frames: [] as Array<{ path: string; track: string; title: string }>, visualRefs: [] as Array<{ key: string; name: string; role: string; path: string }>, direct: vi.fn(), review: vi.fn() }))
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
vi.mock('../atlasPreview/AtlasPreviewService', () => ({ resolveRemoteImageStatus: (scene: { status: string; jobs: unknown[] } | null, saved: boolean, sending: boolean) => !scene ? 'uncertain' : saved ? 'ready' : scene.status === 'failed' || (scene.status === 'draft' && !scene.jobs.length && !sending) ? 'failed' : 'queued' }))
vi.mock('../liveDirector/LiveDirectorService', () => ({ readArtistCastForChannel: m.cast }))
vi.mock('../media/localImageUrl', () => ({ localImageThumbUrl: (f: string) => 'atlas-media://' + f, localImageUrl: (f: string) => 'atlas-media://' + f }))
vi.mock('../quickPrompts/sharedPromptService', () => ({ sharedPromptService: { listShared: async () => ({ items: [] }) } }))
vi.mock('../../repositories/editorRepository', () => ({ editorRepository: { listProjects: () => [] } }))
vi.mock('./thumbnailFrames', () => ({ montageFrames: () => t.frames, montageVisualReferences: () => t.visualRefs, liveDirectorVisualReferences: () => [], chooseCandidateFrames: async (f: unknown) => f, videoFrames: async () => [] }))
vi.mock('./thumbnailComposer', () => ({ composeThumbnail: async ({ target }: { target: string }) => { fs.mkdirSync(path.dirname(target), { recursive: true }); fs.writeFileSync(target, 'jpg'); return { file: target, placement: {} } } }))
vi.mock('./thumbnailDirector', () => ({ thumbWorkDir: (root: string, id: string) => path.join(root, id), thumbFileExists: () => true, directThumbs: t.direct, reviewThumbs: t.review, rememberThumbFiles: () => {},
  ensureThumbGuide: async () => ({ photography: 'handheld', light: 'l', color: 'c', fonts: ['fine-serif'], principles: [] }),
  layoutThumbs: async (_s: unknown, _g: unknown, photos: Array<{ proposal: string; lettering: string }>) => Object.fromEntries(photos.map(p => [p.proposal, { text: p.lettering }])) }))
vi.mock('./releaseAi', () => ({ neuralReleaseMemories: async () => ({ block: 'gosta de títulos curtos', count: 1 }), runReleaseAi: m.ai, verifyYoutubeExamples: m.verify }))
vi.mock('./releaseEvidence', () => ({ readReleaseEvidence: () => ({ evidence: m.evidence, captionsLanguage: null }), forgetReleaseEvidence: vi.fn(), readChannelLearning: () => ({ approved: [{ title: 'Aprovado antes', edited: false }], rejected: [] }), saveArtistGenres: m.saveGenres }))
vi.mock('./youtubeSignals', () => ({ enrichYoutubeExamples: async (list: unknown) => list, downloadThumbnails: async () => ({ files: [], numbers: [] }), readOwnChannelResults: async () => ({ results: [], resultsNote: 'sem canal' }) }))
import { runFfmpeg } from '../audio/ffmpeg'
import { listReleaseNotifications } from './releaseNotifications'
import { applyReleaseArt, generateReleaseArt, generateReleaseTexts, getRelease, notifyReleaseFlowProjectChanged, selectReleaseTitle, setReleaseGenres } from './releasePackageService'

const deps = {}, consent = { confirmedPaidRun: true, uploadConsent: true }
const thumbs = { ...consent, scope: 'thumbnail' as const }, coversOnly = { ...consent, scope: 'cover' as const }
const dir = { concept: 'c', lettering: 'FICA', typography: 't', palette: 'p', prompt: 'x' }
const covers = { portrait: dir, scene: dir, symbol: dir }
const example = { title: 'Real', channel: 'Canal', url: 'https://www.youtube.com/watch?v=a', why: 'w' }
const approve = { verdict: 'approve', scores: Object.fromEntries(['fidelity', 'musical', 'identity', 'references', 'clarity', 'originality', 'language', 'discovery'].map(id => [id, 8])), unsupported: [], problems: [], why: 'ok' }
/** Etapas de análise e revisão, com a resposta de quando está tudo certo. */
const strategist: Record<string, unknown> = {
  'release-profile': { genre: 'Gospel', genreConfidence: 'high', narrative: 'Ele fica.', searchQueries: ['louvor autoral'] },
  'release-fit': { references: [1, 2, 3].map(number => ({ number, fit: 'same', reason: 'gospel' })) },
  'release-review': { reviews: [1, 2, 3, 4, 5].map(number => ({ number, ...approve })), best: { number: 1, reason: 'mais fiel' } },
  'release-description-review': approve,
}
const clipPhoto = (proposal: string, at: number) => ({ proposal, model: 'side-portrait', extras: [], concept: 'c-' + proposal, photo: { source: 'clip', frame: t.frames[at]!.path }, lettering: 'FICO AQUI', letteringReason: 'r' })
const newPhoto = (proposal: string) => ({ proposal, model: 'side-portrait', extras: [], concept: 'c-' + proposal, photo: { source: 'flow', prompt: 'A portrait', frames: [t.frames[2]!.path] }, lettering: '', letteringReason: 'r' })
/** O Flow entrega o que estiver na fila. */
const deliver = (file = 'flow.png') => { const out = path.join(m.root, file); fs.writeFileSync(out, 'img'); for (const s of m.scenes) if (!s.assets.length) { s.status = 'completed'; s.assets = [{ kind: 'generated_image', approvalStatus: 'pending', filePath: out }] } return out }
/** Passa o tempo da espera pelo Flow e deixa a composição e a revisão terminarem. */
const settle = async () => { for (let i = 0; i < 4; i += 1) await vi.advanceTimersByTimeAsync(5000) }
const savedArt = (id: string) => JSON.parse(m.values.get('release_package:v1:' + id)!).art as Array<Record<string, any>>
beforeEach(() => {
  m.root = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-release-test-'))
  const photo = path.join(m.root, 'artist.png'); fs.writeFileSync(photo, 'x')
  m.evidence = { lyrics: { text: 'Eu fico aqui', origin: 'official', source: 'letra cadastrada no projeto' }, genres: ['Gospel'], styles: [], vocal: '', persona: '', instruments: [], clip: '', credits: [] }; m.saveGenres.mockReset()
  m.values.clear(); m.scenes = []; m.recentDescs = ['Abertura publicada antes no canal.\n\nOUÇA NAS PLATAFORMAS\nSpotify: https://s.com/']
  m.cast.mockReset().mockReturnValue({ stageName: 'Daniel de Jesus', primaryPhotoPath: photo, characterSheetPath: null, bandSheetPath: null, formationType: 'solo' })
  m.add.mockReset().mockImplementation((_b: string, input: object) => { m.scenes.push({ id: 's' + m.scenes.length, projectId: 'flow', status: 'draft', jobs: [], assets: [], ...input }); return { scenes: [...m.scenes] } })
  m.start.mockReset().mockImplementation(async () => { for (const s of m.scenes) if (s.status === 'draft') { s.status = 'queued'; s.jobs = [{}] } })
  m.verify.mockReset().mockResolvedValue([1, 2, 3].map(n => ({ ...example, url: example.url + n })))
  m.ai.mockReset().mockImplementation(async (_d: unknown, r: { name: string }) => ({ provider: 'Codex', data: r.name === 'release-research'
    ? { examples: [], patterns: ['curto'], avoid: ['clichê'], descriptionPatterns: ['abertura humana direta'], descriptionAvoid: ['resumo em terceira pessoa'] }
    : r.name === 'release-texts'
      ? { titles: [
          { strategy: 'identity', title: 'Título forte', angle: 'a', reason: 'r' },
          { strategy: 'curiosity', title: 'Por Que Eu Fico Aqui', angle: 'b', reason: 'r2' },
          { strategy: 'emotion', title: 'Caminho Aberto na Estrada', angle: 'c', reason: 'r3' },
        ] }
      : r.name === 'release-description'
        ? { hook: 'Minha Música, de Daniel de Jesus', about: 'História gospel', invite: 'Fica com a gente no canal', hashtags: ['#fe'], tags: ['fé'] }
        : strategist[r.name] ?? { covers } }))
  const frame = (n: number) => { const file = path.join(m.root, `frame-${n}.jpg`); fs.writeFileSync(file, 'f'); return file }
  const clipLook = path.join(m.root, 'look-clipe.png'); fs.writeFileSync(clipLook, 'l')
  t.frames = [1, 2, 3].map(n => ({ path: frame(n), track: 'singer', title: '' }))
  t.visualRefs = [{ key: 'singer', name: 'Look · Daniel de Jesus', role: 'singer', path: clipLook }]
  t.direct.mockReset().mockImplementation(async (_s: unknown, _g: unknown, _d: unknown, o: { only?: string }) => [clipPhoto('performance', 0), clipPhoto('cinematic', 1), newPhoto('editorial')].filter(d => !o.only || d.proposal === o.only))
  t.review.mockReset().mockImplementation(async (_s: unknown, _g: unknown, list: Array<{ proposal: string }>) => Object.fromEntries(list.map(x => [x.proposal, { approved: true, failed: [], note: '', provider: 'Codex', checkedAt: '' }])))
  m.options.mockReset().mockResolvedValue({ items: [{ choices: [{ quality: 'saved', label: '' }] }] }); m.download.mockReset(); m.approve.mockReset()
})
afterEach(() => { vi.useRealTimers(); fs.rmSync(m.root, { recursive: true, force: true }) })

describe('Pacote de lançamento', () => {
  it('pesquisa títulos e descrições no YouTube, faz chamada dedicada para descrição com memória e inclui os links do cantor', async () => {
    const stages: unknown[] = [], reply = m.ai.getMockImplementation()!
    m.ai.mockImplementation(async (d: unknown, r: { name: string }) => { stages.push([r.name, getRelease('m').stage]); return reply(d, r) })
    const view = await generateReleaseTexts('m', deps)
    // Uma proposta só: as outras quatro estratégias são pedidas de novo até o limite de reescritas.
    expect(stages.slice(0, 6)).toEqual([['release-profile', 'profile'], ['release-research', 'research'], ['release-fit', 'research'], ['release-texts', 'texts'], ['release-audience', 'review'], ['release-review', 'review']])
    expect(stages.slice(-2)).toEqual([['release-description', 'description'], ['release-description-review', 'review']])
    expect(m.ai.mock.calls.filter(c => c[1].webSearch).map(c => c[1].name)).toEqual(['release-research'])
    const promptOf = (name: string) => m.ai.mock.calls.filter(c => c[1].name === name)[0]![1].prompt as string
    const titlesPrompt = promptOf('release-texts')
    for (const part of ['ENGENHARIA DE TÍTULOS', '"Real" (Canal)', 'curto', 'gosta de títulos curtos', 'Antigo', 'Eu fico aqui', 'Aprovado antes']) expect(titlesPrompt).toContain(part)
    const descPrompt = promptOf('release-description')
    for (const part of ['Título forte', 'abertura humana direta', 'resumo em terceira pessoa', 'Canal de louvor autoral', 'Notas da música', 'Abertura publicada antes no canal.', 'Eu fico aqui']) expect(descPrompt).toContain(part)
    expect(descPrompt).not.toContain('https://s.com/')
    expect(view.texts?.description).toBe('Minha Música, de Daniel de Jesus\n\nSOBRE A MÚSICA\nHistória gospel\n\nOUÇA NAS PLATAFORMAS\nSpotify: https://s.com/\n\nLETRA\nEu fico aqui\n\nFica com a gente no canal\n\n#fe')
    expect(view.texts).toMatchObject({ recommended: { title: 'Título forte', reason: 'mais fiel' }, descriptionTitle: 'Título forte', descriptionReview: { approved: true, problems: [] } })
    expect(view.texts?.titles).toHaveLength(3)
    expect(view.texts?.limitations?.join(' ')).toContain('Só 3 de 5 títulos')
    expect(view).toMatchObject({ profile: { genre: 'Gospel', genreOrigin: 'registered' }, lyricsSource: { origin: 'official' }, learning: { resultsNote: 'sem canal' } })
    expect(view.stage).toBeNull()
    // A pesquisa recente com padrões de descrição é reaproveitada; títulos e descrições descartados entram na memória.
    m.ai.mockClear()
    m.ai.mockImplementation(async (d: unknown, r: { name: string }) => r.name === 'release-texts' ? { provider: 'Codex', data: { titles: [
      { strategy: 'identity', title: 'Outra ideia', angle: 'a', reason: 'r' },
      { strategy: 'curiosity', title: 'Quem Espera na Porta', angle: 'b', reason: 'r2' },
      { strategy: 'emotion', title: 'A Casa Continua Aberta', angle: 'c', reason: 'r3' },
    ] } } : reply(d, r))
    await generateReleaseTexts('m', deps)
    expect(m.ai.mock.calls.map(c => c[1].name)).not.toContain('release-research')
    expect(m.ai.mock.calls.map(c => c[1].name)).not.toContain('release-profile')
    expect(promptOf('release-texts')).toContain('Título forte')
    expect(promptOf('release-description')).toContain('Minha Música, de Daniel de Jesus História gospel')
  })
  it('permite gerar só outra descrição preservando os títulos e refaz pesquisas antigas sem padrões de descrição', async () => {
    await generateReleaseTexts('m', deps)
    const saved = JSON.parse(m.values.get('release_package:v1:m')!)
    delete saved.research.descriptionPatterns
    m.values.set('release_package:v1:m', JSON.stringify(saved))
    m.ai.mockClear()
    const reply = m.ai.getMockImplementation()!
    m.ai.mockImplementation(async (d: unknown, r: { name: string }) => r.name === 'release-description'
      ? { provider: 'Codex', data: { hook: 'Nova abertura', about: 'Novo texto humano: Minha Música, gospel de Daniel de Jesus', invite: 'Fica com a gente', hashtags: ['#fe'], tags: ['fé'] } }
      : reply(d, r))
    const next = await generateReleaseTexts('m', deps, { scope: 'description', title: 'Título escolhido na tela' })
    expect(m.ai.mock.calls.map(c => c[1].name)).toEqual(['release-research', 'release-fit', 'release-description', 'release-description-review'])
    expect(m.ai.mock.calls[2]![1].prompt).toContain('Título escolhido na tela')
    expect(m.ai.mock.calls[2]![1].prompt).toContain('Daniel de Jesus História gospel')
    expect(next.texts).toMatchObject({ descriptionTitle: 'Título escolhido na tela', recommended: { title: 'Título forte' } })
    expect(next.texts?.titles.map(t => t.title)).toEqual(['Título forte', 'Por Que Eu Fico Aqui', 'Caminho Aberto na Estrada'])
    expect(next.texts?.description).toContain('Nova abertura')
    expect(next.texts?.description).toContain('Novo texto humano')
    // Outra música do mesmo cantor recebe a descrição gerada aqui como memória antirrepetição.
    m.ai.mockClear()
    await generateReleaseTexts('outra', deps)
    expect(m.ai.mock.calls.find(c => c[1].name === 'release-description')![1].prompt).toContain('Nova abertura Novo texto humano')
  })
  it('traduz os títulos já escritos sem pesquisar nem trocar título e descrição', async () => {
    await expect(generateReleaseTexts('m', deps, { scope: 'translation' })).rejects.toThrow(/títulos/)
    const before = (await generateReleaseTexts('m', deps)).texts!
    expect(before.titles[0]!.translation).toBeUndefined()
    m.ai.mockClear().mockResolvedValue({ provider: 'Claude', data: { translations: ['Não leve meu bom humor', 'Por que eu fico', 'Eu fico com você'] } })
    const after = (await generateReleaseTexts('m', deps, { scope: 'translation' })).texts!
    expect(m.ai.mock.calls.map(c => [c[1].name, Boolean(c[1].webSearch)])).toEqual([['release-translation', false]])
    expect(m.ai.mock.calls[0]![1].prompt).toContain('Título forte')
    expect(after).toEqual({
      ...before,
      titles: [
        { ...before.titles[0], translation: 'Não leve meu bom humor' },
        { ...before.titles[1], translation: 'Por que eu fico' },
        { ...before.titles[2], translation: 'Eu fico com você' },
      ],
    })
    m.ai.mockResolvedValue({ provider: 'Claude', data: { translations: [] } })
    await expect(generateReleaseTexts('m', deps, { scope: 'translation' })).rejects.toThrow(/tradução/)
    expect(getRelease('m').texts).toEqual(after)
  })
  it('salva o título escolhido pelo usuário, mantém em recargas, descrição e tradução e reseta ao gerar novos títulos', async () => {
    await expect(Promise.resolve().then(() => selectReleaseTitle('m', 'Qualquer'))).rejects.toThrow(/Gere os títulos/)
    const defaultImpl = m.ai.getMockImplementation()!
    let titleBatch = 0
    m.ai.mockImplementation(async (d: unknown, r: { name: string; prompt: string }) => {
      if (r.name === 'release-texts') {
        // As reescritas da mesma rodada repetem as propostas; só um pedido novo traz outras.
        if (!r.prompt.includes('JÁ APROVADOS NESTA RODADA')) titleBatch++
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
                  { title: 'Outra Porta Aberta', angle: 'a', reason: 'r1' },
                  { title: 'Manhã Chegando', angle: 'b', reason: 'r2' },
                  { title: 'Voz na Madrugada', angle: 'c', reason: 'r3' },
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
    expect(regenerated.texts?.titles.map(t => t.title)).toEqual(['Outra Porta Aberta', 'Manhã Chegando', 'Voz na Madrugada'])
    expect(regenerated.texts?.selectedTitle).toBeUndefined()
  })
  it('não escreve títulos quando a pesquisa não traz vídeos reais e preserva o que já existia', async () => {
    m.verify.mockResolvedValue([])
    await expect(generateReleaseTexts('m', deps)).rejects.toThrow(/não encontrou vídeos/)
    expect(m.ai.mock.calls.map(c => c[1].name)).toEqual(['release-profile', 'release-research', 'release-research'])
    expect(getRelease('m').texts).toBeNull()
    m.verify.mockResolvedValue([1, 2, 3].map(n => ({ ...example, url: example.url + n })))
    const kept = (await generateReleaseTexts('m', deps)).texts
    m.values.set('release_package:v1:m', JSON.stringify({ ...JSON.parse(m.values.get('release_package:v1:m')!), research: null }))
    m.verify.mockResolvedValue([])
    await expect(generateReleaseTexts('m', deps)).rejects.toThrow(/Nada foi alterado/)
    expect(getRelease('m').texts).toEqual(kept)
  })
  it('sem letra, avisa na entrega; créditos cadastrados entram na descrição', async () => {
    m.evidence = { ...m.evidence, lyrics: null, credits: ['Produção: Atlas Records'] }
    const view = await generateReleaseTexts('m', deps)
    expect(view.lyricsSource).toBeNull()
    expect(view.texts?.limitations?.[0]).toContain('Sem letra')
    expect(view.texts?.description).toContain('CRÉDITOS\nProdução: Atlas Records')
  })
  it('salva o gênero do artista pelo pacote e recusa entrada inválida', () => {
    setReleaseGenres('m', ['Sertanejo Gospel'])
    expect(m.saveGenres).toHaveBeenCalledWith('c', 'Daniel de Jesus', ['Sertanejo Gospel'])
    expect(() => setReleaseGenres('m', [1] as never)).toThrow(/gêneros em texto/)
  })
  it('exige confirmação e referência antes de qualquer envio', async () => {
    await expect(generateReleaseArt('m', { confirmedPaidRun: false, uploadConsent: true }, deps)).rejects.toThrow(/Confirme a geração/)
    await expect(generateReleaseArt('m', { confirmedPaidRun: true, uploadConsent: false }, deps)).rejects.toThrow(/direito de uso/)
    // Sem referências do Visual do clipe, thumbs recusam mesmo quando o canal tem foto cadastrada; capas continuam usando o canal.
    t.visualRefs = []
    expect(getRelease('m').thumbReferences).toEqual([])
    expect(getRelease('m').references).toHaveLength(1)
    await expect(generateReleaseArt('m', thumbs, deps)).rejects.toThrow(/Visual/i)
    m.cast.mockReturnValue(null)
    await expect(generateReleaseArt('m', coversOnly, deps)).rejects.toThrow(/foto de referência/)
    expect(m.ai).not.toHaveBeenCalled(); expect(m.start).not.toHaveBeenCalled()
  })
  it('thumbs usam quadros e o Look do Visual do clipe (nunca a foto do canal), enviam ao Flow só a fotografia nova e chegam compostas e revisadas', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] })
    const first = await generateReleaseArt('t1', { ...thumbs, title: 'A Porta' }, deps)
    expect(first.thumbReferences.map(r => [r.source, r.path])).toEqual([['clip', path.join(m.root, 'look-clipe.png')]])
    expect(first.references.map(r => [r.source, r.path])).toEqual([['artist', path.join(m.root, 'artist.png')]])
    expect(first.art.map(a => [a.style, a.status, a.thumb!.source])).toEqual([['performance', 'running', 'clip'], ['cinematic', 'running', 'clip'], ['editorial', 'queued', 'flow']])
    expect(m.add).toHaveBeenCalledTimes(1)
    const sent = m.add.mock.calls[0]![1]
    expect(sent.settings).toMatchObject({ aspectRatio: '16:9', imageVariants: 1 })
    expect(sent.refOverrides.includeIds).toEqual(['ref:' + path.join(m.root, 'look-clipe.png'), 'ref:' + t.frames[2]!.path])
    expect(sent.refOverrides.includeIds).not.toContain('ref:' + path.join(m.root, 'artist.png'))
    expect(sent.imagePrompt).toContain('without lettering'); expect(sent.imagePrompt).not.toMatch(/reading exactly/)
    // O prompt master da biblioteca pede campanha e letreiro dominante; ele vale só para as capas.
    expect(t.direct.mock.calls[0]![0]).toMatchObject({ title: 'A Porta', genres: ['Gospel'], lyrics: 'Eu fico aqui', characterSheet: path.join(m.root, 'look-clipe.png') })
    expect(t.direct.mock.calls[0]![0].context).not.toContain('DIREÇÃO MASTER')
    deliver(); await settle()
    const done = getRelease('t1')
    expect(done.art.map(a => [a.status, a.thumb!.step, a.thumb!.review!.approved, Boolean(a.previewUrl)])).toEqual(Array(3).fill(['ready', 'done', true, true]))
    expect(JSON.stringify(done.art)).not.toContain('frame-')
    expect(m.add).toHaveBeenCalledTimes(1)
  })
  it('capas têm pedido próprio, com as referências exatas, e não mexem nas thumbs', async () => {
    const first = await generateReleaseArt('t2', thumbs, deps)
    const both = await generateReleaseArt('t2', coversOnly, deps)
    expect(m.add.mock.calls.slice(1).map(c => c[1].settings.aspectRatio)).toEqual(['1:1', '1:1', '1:1'])
    // A capa de símbolo não mostra pessoas: enviar o rosto faria o Flow colocar o artista nela.
    expect(m.add.mock.calls.slice(1).map(c => c[1].refOverrides.includeIds)).toEqual([['ref:' + path.join(m.root, 'artist.png')], ['ref:' + path.join(m.root, 'artist.png')], []])
    expect(m.ai.mock.calls.at(-1)![1].schema.required).toEqual(['covers'])
    expect(m.ai.mock.calls.at(-1)![1].prompt).toContain('DIREÇÃO MASTER THUMBNAILS')
    expect(both.art.filter(a => a.kind === 'thumbnail').map(a => a.id)).toEqual(first.art.map(a => a.id))
    expect(both.art.filter(a => a.kind === 'cover').map(a => a.model)).toEqual(['portrait', 'scene', 'symbol'])
  })
  it('para banda, as thumbs usam o Look, BandSheet e cenário do Visual do clipe (nunca as fichas do canal) e respeitam o que cada proposta precisa', async () => {
    const channelArtist = path.join(m.root, 'artist.png'), channelBand = path.join(m.root, 'band-canal.png'); fs.writeFileSync(channelBand, 'cb')
    const clipLook = path.join(m.root, 'look-maggie.png'), clipBand = path.join(m.root, 'band-clipe.png'), clipStage = path.join(m.root, 'palco-clipe.png'), clipProp = path.join(m.root, 'copo.png')
    for (const file of [clipLook, clipBand, clipStage, clipProp]) fs.writeFileSync(file, 'x')
    m.cast.mockReturnValue({ stageName: 'Stonehound', primaryPhotoPath: channelArtist, characterSheetPath: null, bandSheetPath: channelBand, formationType: 'band',
      bandMembers: [{ name: 'Luke', instrument: 'Guitarra elétrica', appearanceNotes: 'jaqueta jeans' }, { name: 'Sam', instrument: 'Bateria' }],
      bandSheetSummary: 'Guitarrista em pé à esquerda e baterista à direita', musicalStyleNotes: 'Southern rock clássico', officialEquipmentNotes: 'Les Paul sunburst e bateria vintage' })
    t.visualRefs = [
      { key: 'singer', name: 'Look · Stonehound', role: 'singer', path: clipLook },
      { key: 'band', name: 'BandSheet · figurino e instrumentos', role: 'band', path: clipBand },
      { key: 'stage', name: 'Palco / cenário vazio', role: 'stage', path: clipStage },
      { key: 'object-1', name: 'Copo de uísque', role: 'object', path: clipProp },
    ]
    t.direct.mockImplementation(async () => [
      { proposal: 'performance', model: 'side-portrait', extras: [], concept: 'c-perf', photo: { source: 'flow', prompt: 'Live shot', frames: [t.frames[2]!.path], visuals: [clipBand, clipStage] }, lettering: '', letteringReason: 'r' },
      { proposal: 'cinematic', model: 'side-portrait', extras: [], concept: 'c-cin', photo: { source: 'flow', prompt: 'Story shot', frames: [t.frames[2]!.path], visuals: [clipStage, clipProp] }, lettering: '', letteringReason: 'r' },
      { proposal: 'editorial', model: 'side-portrait', extras: [], concept: 'c-ed', photo: { source: 'flow', prompt: 'Portrait', frames: [t.frames[2]!.path] }, lettering: '', letteringReason: 'r' },
    ])
    await generateReleaseArt('t3', thumbs, deps)
    expect(t.direct.mock.calls[0]![0]).toMatchObject({ bandSheet: clipBand, characterSheet: clipLook, visualRefs: t.visualRefs })
    for (const part of ['Luke (Guitarra elétrica — jaqueta jeans)', 'Sam (Bateria)', 'Guitarrista em pé à esquerda', 'Southern rock clássico', 'Les Paul sunburst']) expect(t.direct.mock.calls[0]![0].context).toContain(part)
    const frame = 'ref:' + t.frames[2]!.path
    expect(m.add.mock.calls.map(c => c[1].refOverrides.includeIds)).toEqual([
      ['ref:' + clipLook, 'ref:' + clipBand, 'ref:' + clipStage, frame],
      ['ref:' + clipLook, 'ref:' + clipStage, 'ref:' + clipProp, frame],
      ['ref:' + clipLook, 'ref:' + clipBand, 'ref:' + clipStage, frame],
    ])
    // Nenhuma imagem do canal pode aparecer nos anexos de thumb.
    for (const call of m.add.mock.calls) {
      expect(call[1].refOverrides.includeIds).not.toContain('ref:' + channelArtist)
      expect(call[1].refOverrides.includeIds).not.toContain('ref:' + channelBand)
    }
    expect(m.add.mock.calls.map(c => c[1].imagePrompt.includes('band reference sheet'))).toEqual([true, false, true])
  })
  it('outra versão entra ao lado da thumb pronta, na mesma proposta e sem gastar quando o clipe tem a foto', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] })
    const { art } = await generateReleaseArt('t4', thumbs, deps)
    deliver(); await settle()
    const next = await generateReleaseArt('t4', { ...consent, retryId: art[0]!.id }, deps)
    expect(next.art.map(a => a.style)).toEqual(['performance', 'performance', 'cinematic', 'editorial'])
    expect(t.direct.mock.calls.at(-1)![3]).toMatchObject({ only: 'performance', others: ['c-cinematic', 'c-editorial'] })
    await settle()
    expect(getRelease('t4').art.every(a => a.status === 'ready')).toBe(true)
    expect(m.add).toHaveBeenCalledTimes(1)
    // As próximas músicas sabem o que já foi usado.
    await generateReleaseArt('t5', thumbs, deps)
    expect(t.direct.mock.calls.at(-1)![3].used).toContain('[performance] c-performance | paleta: c | letreiro: FICO AQUI')
  })
  it('thumb antiga retida é refeita pelo motor novo, sem o letreiro desenhado pela IA de imagem', async () => {
    m.values.set('release_package:v1:t6', JSON.stringify({ texts: null, research: null, rejectedTitles: [], references: [], flowProjectId: null, flowBatchId: null,
      art: [{ ...dir, id: 'legacy', kind: 'thumbnail', style: 'musical', lettering: 'PORTA ABERTA', flowSceneId: null, status: 'held', createdAt: '2026-12-28T00:00:00.000Z' }] }))
    expect(getRelease('t6').art[0]!.status).toBe('held')
    const next = await generateReleaseArt('t6', { ...consent, retryId: 'legacy' }, deps)
    expect(next.art.map(a => [a.style, a.thumb?.source])).toEqual([['performance', 'clip']])
    expect(m.add).not.toHaveBeenCalled()
  })
  it('reabrir o Atlas retoma a composição sem pedir outra foto', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] })
    const photo = t.frames[0]!.path
    m.values.set('release_package:v1:t7', JSON.stringify({ texts: null, research: null, rejectedTitles: [], references: [], flowProjectId: null, flowBatchId: null,
      art: [{ ...dir, id: 'a', kind: 'thumbnail', style: 'performance', flowSceneId: null, status: 'running', createdAt: '2026-12-29T00:00:00.000Z', thumb: { source: 'clip', step: 'finish', photo, frames: [photo], lettering: '', letteringReason: '', fixes: 0 } }] }))
    getRelease('t7'); await settle()
    expect(savedArt('t7')[0]!.status).toBe('running')
    getRelease('t7', deps); await settle()
    expect(getRelease('t7').art[0]).toMatchObject({ status: 'ready', thumb: { step: 'done' } })
    expect(m.add).not.toHaveBeenCalled()
  })
  it('não duplica envios ativos do mesmo tipo e recusa pedido sem tipo', async () => {
    const { art } = await generateReleaseArt('m', thumbs, deps)
    await expect(generateReleaseArt('m', thumbs, deps)).rejects.toThrow(/Há thumbs ainda em geração/)
    await expect(generateReleaseArt('m', { ...consent, retryId: art[2]!.id }, deps)).rejects.toThrow(/ainda pode estar/)
    await generateReleaseArt('m', coversOnly, deps)
    await expect(generateReleaseArt('m', coversOnly, deps)).rejects.toThrow(/Há capas ainda em geração/)
    await expect(generateReleaseArt('m', consent, deps)).rejects.toThrow(/thumbs ou capas/)
    expect(m.add).toHaveBeenCalledTimes(4)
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
    t.direct.mockImplementation(async () => { const { stage, stageKind } = getRelease('m'); seen.push([stage, stageKind]); return [clipPhoto('performance', 0)] })
    await generateReleaseArt('m', thumbs, deps)
    await generateReleaseArt('m', coversOnly, deps)
    expect(seen).toEqual([['direction', 'thumbnail'], ['direction', 'cover']])
    expect(getRelease('m').stageKind).toBeNull()
  })
  it.each([['1376x768', 'thumbnail', 1280, 720], ['1024x1024', 'cover', 3000, 3000]] as const)('finaliza WebP %s do Flow na medida de publicação e define como principal', async (size, scope, width, height) => {
    const file = path.join(m.root, 'out.webp')
    if (scope === 'thumbnail') m.values.set('release_package:v1:m', JSON.stringify({ references: [], art: [{ ...dir, id: 'pronta', kind: 'thumbnail', flowSceneId: null, status: 'ready', filePath: file, createdAt: '2026-12-28T00:00:00.000Z' }] }))
    const { art } = scope === 'cover' ? await generateReleaseArt('m', coversOnly, deps) : { art: [{ id: 'pronta' }] }
    await runFfmpeg(['-y', '-f', 'lavfi', '-i', 'testsrc=s=' + size, '-frames:v', '1', file])
    if (scope === 'cover') { m.scenes[0]!.status = 'completed'; m.scenes[0]!.assets = [{ kind: 'generated_image', approvalStatus: 'pending', filePath: file }] }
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
  it('falha antes do envio libera nova tentativa; envio incerto não; as thumbs do clipe saem do mesmo jeito', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] })
    m.start.mockRejectedValueOnce(new Error('Flow desconectado'))
    await expect(generateReleaseArt('t8', thumbs, deps)).rejects.toThrow('Flow desconectado')
    await settle()
    expect(savedArt('t8').map(a => a.status)).toEqual(['ready', 'ready', 'failed'])
    // Tentar de novo repete o pedido já escrito, sem outra direção.
    const failed = savedArt('t8')[2]!
    await generateReleaseArt('t8', { ...consent, retryId: failed.id }, deps)
    expect(t.direct).toHaveBeenCalledTimes(1)
    expect(m.add.mock.calls[1]![1].imagePrompt).toBe(failed.prompt)
    m.scenes = []
    m.start.mockImplementationOnce(async () => { for (const s of m.scenes) { s.status = 'generating_image'; s.jobs = [{}] } throw new Error('caiu') })
    await expect(generateReleaseArt('t9', coversOnly, deps)).rejects.toThrow('caiu')
    expect(savedArt('t9').every(a => a.status === 'uncertain')).toBe(true)
  })

  it('notifica quando títulos/descrição, thumbs e capas ficam prontos sem duplicar nem notificar artes antigas já prontas', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] })
    // 1) Títulos e descrição
    await generateReleaseTexts('n1', deps)
    expect(listReleaseNotifications()).toEqual([
      expect.objectContaining({ projectId: 'n1', projectName: 'Minha Música', itemKind: 'titles' }),
    ])

    // 2) Nova descrição
    await generateReleaseTexts('n1', deps, { scope: 'description' })
    expect(listReleaseNotifications().map(n => n.itemKind)).toContain('description')

    // 3) Thumbs: dispara uma única notificação ao concluir o lote inteiro (3 prontas)
    await generateReleaseArt('n1', thumbs, deps)
    deliver('thumb-flow.png')
    await settle()
    const thumbNotifs = listReleaseNotifications().filter(n => n.itemKind === 'thumbnail')
    expect(thumbNotifs).toHaveLength(1)
    expect(thumbNotifs[0]).toMatchObject({ projectId: 'n1', readyCount: 3, totalCount: 3 })

    // 4) Capas: ao concluir no Flow em segundo plano (notifyReleaseFlowProjectChanged), notifica sem precisar abrir a tela
    m.scenes = []
    await generateReleaseArt('n2', coversOnly, deps)
    expect(listReleaseNotifications().filter(n => n.projectId === 'n2')).toHaveLength(0)
    deliver('cover-flow.png')
    notifyReleaseFlowProjectChanged('flow')
    const coverNotifs = listReleaseNotifications().filter(n => n.projectId === 'n2' && n.itemKind === 'cover')
    expect(coverNotifs).toHaveLength(1)
    expect(coverNotifs[0]).toMatchObject({ projectId: 'n2', readyCount: 3, totalCount: 3 })

    // 5) Reabrir getRelease num projeto antigo já pronto não gera notificação duplicada nem fantasma
    const oldFile = path.join(m.root, 'old-cover.png')
    fs.writeFileSync(oldFile, 'old')
    m.values.set('release_package:v1:old-proj', JSON.stringify({
      texts: null, research: null, rejectedTitles: [], references: [], flowProjectId: 'flow', flowBatchId: 'b',
      art: [{ id: 'old-1', kind: 'cover', status: 'ready', filePath: oldFile, group: '2026-12-01T10:00:00Z', createdAt: '2026-12-01T10:00:00Z', concept: 'c', typography: '', palette: '', prompt: '' }],
    }))
    const beforeCount = listReleaseNotifications().length
    getRelease('old-proj')
    getRelease('n2')
    expect(listReleaseNotifications()).toHaveLength(beforeCount)
  })
})
