import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { getDb, requestDatabasePersistSoon } from '../../db/database'
import { getUserDataPath } from '../../paths'
import { projectRepository } from '../../repositories/projectRepository'
import { musicRepository } from '../../repositories/musicRepository'
import { channelRepository } from '../../repositories/channelRepository'
import { channelLinksRepository } from '../../repositories/channelLinksRepository'
import { quickPromptRepository } from '../../repositories/quickPromptRepository'
import { productionCenterRepository } from '../../repositories/productionCenterRepository'
import { flowImagesRegistry } from '../../repositories/flowImagesRegistry'
import { flowVideoRepository } from '../../repositories/flowVideoRepository'
import { flowVideoQueueService } from '../flow/video/FlowVideoQueueService'
import { resolveRemoteImageStatus } from '../atlasPreview/AtlasPreviewService'
import { readArtistCastForChannel } from '../liveDirector/LiveDirectorService'
import { logger } from '../logging/logger'
import { runFfmpeg } from '../audio/ffmpeg'
import { extractBinaryImageDimensions } from '../aiStudio/referenceTransportOptimizer'
import { localImageThumbUrl } from '../media/localImageUrl'
import { sharedPromptService } from '../quickPrompts/sharedPromptService'
import { sanitizeWindowsFolderName } from '../storage/projectFolders'
import { neuralReleaseMemories, runReleaseAi, verifyYoutubeExamples } from './releaseAi'
import type { NeuralChatRuntimeDeps } from '../neural/NeuralChatService'
import { findThumbnailLibraryPrompt, findTitleLibraryPrompt } from '../../../shared/libraryPromptLookup'
import { contentLanguagePromptBlock, resolveContentLanguage } from '../../../shared/shortsLanguage'
import type { ProductionArtworkKind } from '../../../shared/productionCenter'
import type { Project } from '../../../shared/types'
import { RELEASE_ART_SCHEMAS, RELEASE_ART_SIZE, RELEASE_DESCRIPTION_SCHEMA, RELEASE_RESEARCH_SCHEMA, RELEASE_TITLES_SCHEMA, RELEASE_TRANSLATION_SCHEMA, buildReleaseTranslationPrompt, withTranslations, buildReleaseArtPrompt, buildReleaseDescriptionPrompt, buildReleaseResearchPrompt, buildReleaseTitlesPrompt, composeReleaseDescription, extractDescriptionEditorialSnippet, isReleaseArtActive,
  matchReleaseTitle, normalizeReleaseArt, normalizeReleaseDescription, normalizeReleaseResearch, normalizeReleaseTitles, releaseImagePrompt, selectedReleaseTitle,
  type ReleaseArt, type ReleaseArtRequest, type ReleaseContext, type ReleaseReference, type ReleaseResearch, type ReleaseStage, type ReleaseTexts, type ReleaseTextsRequest, type ReleaseUseResult, type ReleaseView } from '../../../shared/releasePackage'

type State = { texts: ReleaseTexts | null; research: ReleaseResearch | null; rejectedTitles: string[]; rejectedDescriptions?: string[]; art: ReleaseArt[]; references: string[]; flowProjectId: string | null; flowBatchId: string | null }
const RESEARCH_TTL = 3 * 86_400_000
const KEY = 'release_package:v1:'
const IMAGE = /\.(png|jpe?g|webp)$/i
type Busy = { stage: ReleaseStage; kind: ProductionArtworkKind | null }
const busy = new Map<string, Busy>()
const dispatching = new Set<string>()
const isFile = (file: string | null | undefined): file is string => {
  try { return Boolean(file) && fs.statSync(file!).isFile() && fs.statSync(file!).size > 0 } catch { return false }
}
const errorText = (error: unknown) => error instanceof Error ? error.message : String(error)

function requireProject(id: string): Project {
  const project = projectRepository.get(id)
  if (!project || project.workspace === 'flow') throw new Error('Projeto musical não encontrado.')
  return project
}
function read(id: string): State {
  const row = getDb().prepare('SELECT value FROM app_settings WHERE key = ?').get(KEY + id) as { value: string } | undefined
  return { texts: null, research: null, rejectedTitles: [], rejectedDescriptions: [], art: [], references: [], flowProjectId: null, flowBatchId: null, ...(row ? JSON.parse(row.value) as Partial<State> : {}) }
}
function save(id: string, state: State): void {
  getDb().prepare('INSERT INTO app_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(KEY + id, JSON.stringify(state))
  if (!requestDatabasePersistSoon()) getDb().persist()
}
/** Projeto Flow das artes de lançamento desta música, se já foi criado. */
export const releaseFlowProjectId = (id: string): string | null => read(id).flowProjectId
async function exclusive<T>(id: string, now: Busy, task: () => Promise<T>): Promise<T> {
  if (busy.has(id)) throw new Error('Já existe uma geração em andamento para esta música.')
  busy.set(id, now)
  try { return await task() } finally { busy.delete(id) }
}

function channelLanguageOf(channelId: string | null | undefined): string | null {
  const channel = channelId ? channelRepository.get(channelId) : null
  return channel?.language || (channel?.description ?? null)
}
function lyricsOf(project: Project): { lyrics: string; captionsLanguage: string | null } {
  const tracks = musicRepository.list({ projectId: project.id })
  const captioned = tracks.find(t => t.captions?.length)
  return { lyrics: project.songLyrics?.trim() || captioned?.captions.map(c => c.text.trim()).filter(Boolean).join('\n') || '', captionsLanguage: captioned?.captionsLanguage ?? null }
}
function names(project: Project) {
  const cast = readArtistCastForChannel(project.channelId)
  const artistName = cast?.stageName || (project.channelId ? channelRepository.get(project.channelId)?.name : null) || project.channelName || ''
  return { cast, artistName, songName: project.name.trim() }
}
const recentTitlesOf = (project: Project) => project.channelId ? channelRepository.listRecentTitles(project.channelId, { limit: 15 }) : []
/** Descrições recentes do mesmo canal (vídeos salvos + pacotes gerados em outras músicas) para evitar fórmulas repetidas. */
function recentDescriptionsOf(project: Project): string[] {
  if (!project.channelId) return []
  const seen = new Set<string>(), list: string[] = []
  const push = (raw: string | null | undefined) => {
    const snippet = raw ? extractDescriptionEditorialSnippet(raw) : ''
    const key = snippet.toLocaleLowerCase()
    if (!snippet || seen.has(key)) return
    seen.add(key); list.push(snippet)
  }
  const fromVideos = typeof channelRepository.listRecentDescriptions === 'function'
    ? channelRepository.listRecentDescriptions(project.channelId, { excludeProjectId: project.id, limit: 8 })
    : []
  for (const desc of fromVideos) push(desc)
  const rows = getDb().prepare('SELECT key, value FROM app_settings WHERE key LIKE ?').all(KEY + '%') as Array<{ key: string; value: string }>
  const fromPackages = rows.flatMap(row => {
    const otherId = row.key.slice(KEY.length)
    if (!otherId || otherId === project.id) return []
    try {
      const other = projectRepository.get(otherId), state = JSON.parse(row.value) as Partial<State>
      if (other?.channelId !== project.channelId || !state.texts) return []
      return [{ at: state.texts.generatedAt ?? '', text: [state.texts.description, state.texts.about].filter(Boolean).join('\n\n') }]
    } catch { return [] }
  }).sort((a, b) => b.at.localeCompare(a.at))
  for (const item of fromPackages) push(item.text)
  return list.slice(0, 6)
}
function languageOf(project: Project, recentTitles: readonly string[]) {
  const { lyrics, captionsLanguage } = lyricsOf(project)
  return resolveContentLanguage({
    transcriptLanguage: captionsLanguage, transcriptText: project.songLyrics?.trim() ? '' : lyrics, lyricsText: project.songLyrics?.trim() ?? '',
    title: project.name.trim(), channelLanguage: channelLanguageOf(project.channelId), channelHistoryText: recentTitles.join(' '),
  })
}
async function context(project: Project): Promise<ReleaseContext & { memoriesUsed: number; language: string }> {
  const { cast, artistName, songName } = names(project)
  if (!artistName) throw new Error('Vincule o cantor em Editar projeto antes de gerar.')
  const channel = project.channelId ? channelRepository.get(project.channelId) : null
  const { lyrics } = lyricsOf(project), recentTitles = recentTitlesOf(project), recentDescriptions = recentDescriptionsOf(project), language = languageOf(project, recentTitles)
  const memories = await neuralReleaseMemories(project.id, `títulos, descrições, thumbnails e capas para ${songName}, de ${artistName}`)
  const isBand = cast?.formationType === 'band'
  const bandMembersLine = isBand && cast?.bandMembers?.length
    ? 'Integrantes cadastrados: ' + cast.bandMembers.map(m => `${m.name} (${m.instrument}${m.appearanceNotes ? ` — ${m.appearanceNotes}` : ''})`).join('; ')
    : ''
  const bandNotes = isBand
    ? [bandMembersLine, cast?.bandSheetSummary ? `Visual da ficha da banda: ${cast.bandSheetSummary}` : ''].filter(Boolean).join('\n')
    : ''
  return {
    songName, artistName, lyrics, recentTitles, recentDescriptions,
    channelDescription: channel?.description?.trim() ?? '',
    projectDescription: project.description?.trim() ?? '',
    formationType: cast?.formationType,
    hasBandSheet: Boolean(isBand && isFile(cast?.bandSheetPath)),
    neuralBlock: memories.block, memoriesUsed: memories.count, languageBlock: contentLanguagePromptBlock(language), language: language.contentLanguage,
    artistNotes: [cast?.immutableTraits, cast?.distinctiveMarks, cast?.wardrobeNotes].filter(Boolean).join('\n'),
    musicalStyleNotes: cast?.musicalStyleNotes?.trim() ?? '',
    equipmentNotes: cast?.officialEquipmentNotes?.trim() ?? '',
    bandNotes,
  }
}
/** Sempre o prompt vivo da biblioteca. Sem ele a geração para, em vez de usar uma regra inventada. */
async function masterPrompt(projectId: string, kind: 'title' | 'thumb'): Promise<string> {
  const local = quickPromptRepository.list({ projectId }), tabs = quickPromptRepository.listTabs()
  const find = (shared: Parameters<typeof findTitleLibraryPrompt>[1] = []) => kind === 'title' ? findTitleLibraryPrompt(local, shared) : findThumbnailLibraryPrompt(local, tabs, shared)
  const found = find() ?? find((await sharedPromptService.listShared().catch(() => null))?.items ?? [])
  if (!found) throw new Error(kind === 'title' ? 'O prompt master de títulos não está na biblioteca de Prompts. Cadastre-o com o nome "Titulos".' : 'O prompt master de thumbnails não está na biblioteca de Prompts (aba "prompt Thumb").')
  return found.text
}

function references(project: Project, state: State): ReleaseReference[] {
  const cast = readArtistCastForChannel(project.channelId)
  const artist = [[cast?.characterSheetPath, 'Ficha do artista'], [cast?.primaryPhotoPath, 'Foto oficial'], [cast?.formationType === 'band' ? cast.bandSheetPath : null, 'Ficha da banda']] as const
  const seen = new Set<string>(), result: ReleaseReference[] = []
  const add = (file: string | null | undefined, name: string, source: ReleaseReference['source']) => {
    if (!isFile(file) || seen.has(path.resolve(file).toLowerCase())) return
    seen.add(path.resolve(file).toLowerCase())
    result.push({ path: file, name, source, url: localImageThumbUrl(file, 320) })
  }
  for (const [file, name] of artist) add(file, name, 'artist')
  for (const file of state.references) add(file, path.basename(file), 'manual')
  return result
}

function sync(id: string): State {
  const state = read(id)
  let changed = false
  for (const art of state.art) {
    if (art.status === 'held' || !art.flowSceneId || (art.status === 'ready' && isFile(art.filePath))) continue
    const scene = flowVideoRepository.getScene(art.flowSceneId)
    const own = scene && scene.projectId === state.flowProjectId ? scene : null
    const asset = own?.assets.find(a => a.kind === 'generated_image' && a.approvalStatus !== 'rejected' && isFile(a.filePath))
    const status = resolveRemoteImageStatus(own, Boolean(asset), dispatching.has(id), true, art.status)
    // "ready" só vale com o arquivo no disco.
    const next = status === 'ready' && !asset ? 'uncertain' : status
    if (next === art.status && art.filePath === asset?.filePath) continue
    art.status = next
    if (asset) art.filePath = asset.filePath
    if (next === 'failed' || next === 'uncertain') art.error = own?.errorMessage ?? art.error
    else delete art.error
    changed = true
  }
  if (changed) save(id, state)
  return state
}
function savedPublicationTitleOf(project: Project): string {
  try {
    const row = getDb().prepare('SELECT value FROM app_settings WHERE key = ?').get('production_center:v1:' + project.id) as { value: string } | undefined
    const parsed = row ? JSON.parse(row.value) as { publication?: { title?: unknown } } : null
    const draft = typeof parsed?.publication?.title === 'string' ? parsed.publication.title.trim() : ''
    if (draft) return draft
  } catch { /* configuração antiga inválida não interfere no pacote */ }
  return project.scheduledVideoTitle?.trim() ?? ''
}
export const getRelease = (id: string): ReleaseView => view(id, busy.get(id) ?? null)
function view(id: string, now: Busy | null): ReleaseView {
  const project = requireProject(id), state = sync(id), { artistName, songName } = names(project), links = channelLinksRepository.get(project.channelId)
  const resolvedTexts = state.texts ? (() => {
    const { selectedTitle: storedSelected, ...rest } = state.texts
    const matched = matchReleaseTitle(rest.titles, storedSelected) ?? matchReleaseTitle(rest.titles, savedPublicationTitleOf(project))
    return {
      ...rest,
      ...(matched ? { selectedTitle: matched.title } : {}),
      // A letra publicada é só a cadastrada; a transcrição automática pode ter erros.
      description: composeReleaseDescription(rest, { artistName, links, lyrics: project.songLyrics?.trim() ?? '', language: rest.language ?? languageOf(project, recentTitlesOf(project)).contentLanguage }),
    }
  })() : null
  return {
    projectId: id, stage: now?.stage ?? null, stageKind: now?.kind ?? null, research: state.research, songName, artistName, links, hasLyrics: Boolean(lyricsOf(project).lyrics), references: references(project, state),
    texts: resolvedTexts,
    art: state.art.map(({ filePath, prompt: _prompt, ...art }) => ({ ...art, previewUrl: isFile(filePath) ? localImageThumbUrl(filePath, 640) : null })),
  }
}

/** Pesquisa real no YouTube antes de escrever: cobre títulos e descrições reais do nicho. */
async function research(id: string, input: ReleaseContext, deps: NeuralChatRuntimeDeps): Promise<ReleaseResearch> {
  const saved = read(id).research
  // Pesquisas antigas sem padrões de descrição são refeitas para trazer referências reais de descrições do nicho.
  if (saved && Date.now() - Date.parse(saved.checkedAt) < RESEARCH_TTL && (saved.descriptionPatterns?.length ?? 0) > 0) return saved
  const { data, provider } = await runReleaseAi(deps, { name: 'release-research', schema: RELEASE_RESEARCH_SCHEMA, prompt: buildReleaseResearchPrompt(input), webSearch: true })
  const found = normalizeReleaseResearch(data), examples = await verifyYoutubeExamples(found.candidates)
  if (examples.length < 3 || !found.patterns.length) throw new Error('A pesquisa não encontrou vídeos suficientes que existam no YouTube. Tente novamente.')
  const result: ReleaseResearch = {
    examples, patterns: found.patterns, avoid: found.avoid,
    descriptionPatterns: found.descriptionPatterns, descriptionAvoid: found.descriptionAvoid,
    provider, checkedAt: new Date().toISOString(),
  }
  save(id, { ...read(id), research: result })
  return result
}
function collectRejectedDescriptions(before: State): string[] {
  const current = before.texts ? extractDescriptionEditorialSnippet([before.texts.description, before.texts.about].filter(Boolean).join('\n\n')) : ''
  return [...new Set([current, ...(before.rejectedDescriptions ?? [])].filter(Boolean))].slice(0, 6)
}
export function generateReleaseTexts(id: string, deps: NeuralChatRuntimeDeps, request?: ReleaseTextsRequest): Promise<ReleaseView> {
  if (request?.scope === 'translation') return exclusive(id, { stage: 'translation', kind: null }, async () => {
    requireProject(id)
    const titles = read(id).texts?.titles
    if (!titles?.length) throw new Error('Gere os títulos antes de traduzir.')
    const { data } = await runReleaseAi(deps, { name: 'release-translation', schema: RELEASE_TRANSLATION_SCHEMA, prompt: buildReleaseTranslationPrompt(titles) })
    const translated = withTranslations(titles, data), latest = read(id)
    save(id, { ...latest, texts: { ...latest.texts!, titles: translated } })
    return view(id, null)
  })
  return exclusive(id, { stage: 'research', kind: null }, async () => {
    const project = requireProject(id), before = read(id)
    const descriptionOnly = request?.scope === 'description' && Boolean(before.texts?.titles.length)
    const master = descriptionOnly ? '' : await masterPrompt(id, 'title')
    const input = await context(project), found = await research(id, input, deps)
    const rejectedDescriptions = collectRejectedDescriptions(before)
    let titles = before.texts?.titles ?? []
    let rejectedTitles = before.rejectedTitles
    let provider = before.texts?.provider ?? found.provider
    if (!descriptionOnly) {
      busy.set(id, { stage: 'texts', kind: null })
      rejectedTitles = [...new Set([...(before.texts?.titles.map(t => t.title) ?? []), ...before.rejectedTitles])].slice(0, 30)
      const titlesResult = await runReleaseAi(deps, { name: 'release-texts', schema: RELEASE_TITLES_SCHEMA, prompt: buildReleaseTitlesPrompt(input, master, found, rejectedTitles) })
      titles = normalizeReleaseTitles(titlesResult.data)
      provider = titlesResult.provider
    }
    busy.set(id, { stage: 'description', kind: null })
    const activeTitle = (typeof request?.title === 'string' ? request.title.trim().slice(0, 250) : '')
      || (descriptionOnly ? productionCenterRepository.snapshot(id).data.publication.title || selectedReleaseTitle(before.texts, savedPublicationTitleOf(project))?.title : '')
      || titles[0]?.title || ''
    const descResult = await runReleaseAi(deps, {
      name: 'release-description', schema: RELEASE_DESCRIPTION_SCHEMA,
      prompt: buildReleaseDescriptionPrompt(input, found, { title: activeTitle, rejectedDescriptions }),
    })
    const descriptionParts = normalizeReleaseDescription(descResult.data)
    const latest = read(id)
    const keptSelected = descriptionOnly ? matchReleaseTitle(titles, latest.texts?.selectedTitle)?.title : undefined
    const texts: ReleaseTexts = {
      titles,
      ...(keptSelected ? { selectedTitle: keptSelected } : {}),
      ...descriptionParts,
      language: input.language, provider: descResult.provider || provider, memoriesUsed: input.memoriesUsed, generatedAt: new Date().toISOString(),
    }
    save(id, { ...latest, texts, rejectedTitles, rejectedDescriptions })
    return view(id, null)
  })
}

export function selectReleaseTitle(id: string, title: string): ReleaseView {
  requireProject(id)
  const state = read(id)
  if (!state.texts?.titles.length) throw new Error('Gere os títulos antes de escolher um.')
  const matched = matchReleaseTitle(state.texts.titles, title)
  if (!matched) throw new Error('O título escolhido não está nas sugestões atuais.')
  if (state.texts.selectedTitle !== matched.title) {
    save(id, { ...state, texts: { ...state.texts, selectedTitle: matched.title } })
  }
  return getRelease(id)
}

export function setReleaseReferences(id: string, paths: string[]): ReleaseView {
  requireProject(id)
  if (!Array.isArray(paths) || paths.length > 6 || paths.some(p => typeof p !== 'string' || !path.isAbsolute(p) || !IMAGE.test(p) || !isFile(p))) throw new Error('Selecione até 6 imagens PNG, JPG ou WebP.')
  save(id, { ...read(id), references: paths })
  return getRelease(id)
}

/** Projeto Flow próprio do pacote: as artes e referências nunca se misturam às cenas do clipe. */
function ensureBatch(project: Project, state: State): string {
  if (!state.flowProjectId || !projectRepository.get(state.flowProjectId)) {
    const folder = path.join(getUserDataPath(), 'release-packages', project.id)
    fs.mkdirSync(folder, { recursive: true })
    state.flowProjectId = projectRepository.create({ name: 'Lançamento · ' + project.name, projectType: 'music', workspace: 'flow', projectFolderPath: folder }).id
    state.flowBatchId = null
    save(project.id, state)
  }
  if (!state.flowBatchId || !flowVideoRepository.getBatch(state.flowBatchId)) {
    state.flowBatchId = flowVideoQueueService.createBatch({ projectId: state.flowProjectId, title: 'Thumb e capa', mode: 'image_only', approvalPolicy: 'manual', batchWaitPolicy: 'continue_others',
      concurrency: 3, flowProjectMode: 'create_new', flowProjectTitle: 'Lançamento · ' + project.name + ' · ' + project.id.slice(0, 8) }).id
    save(project.id, state)
  }
  return state.flowBatchId
}
async function dispatch(project: Project, targets: string[]): Promise<void> {
  const id = project.id
  dispatching.add(id)
  try {
    const state = read(id), batchId = ensureBatch(project, state), refs = references(project, state), { cast, artistName } = names(project), created: string[] = []
    const hasBandSheet = refs.some(r => r.name === 'Ficha da banda')
    const hasBand = cast?.formationType === 'band' || Boolean(cast?.bandMembers?.length) || hasBandSheet
    const registeredRefs = refs.map(r => ({
      ref: r,
      id: flowImagesRegistry.registerImage({ projectId: state.flowProjectId!, localPath: r.path, name: r.name, type: r.name === 'Ficha da banda' ? 'banda' : 'cantor', origin: 'project_folder', approvalStatus: 'approved', reusable: true, uploadRightsConsented: true }).id,
    }))
    const allRefIds = [...new Set(registeredRefs.map(item => item.id))]
    const singerOnlyRefIds = [...new Set(registeredRefs.filter(item => item.ref.name !== 'Ficha da banda').map(item => item.id))]
    const saveArtState = () => {
      const latest = read(id)
      const byId = new Map(state.art.filter(a => targets.includes(a.id)).map(a => [a.id, a]))
      save(id, {
        ...latest,
        flowProjectId: state.flowProjectId ?? latest.flowProjectId,
        flowBatchId: state.flowBatchId ?? latest.flowBatchId,
        art: latest.art.map(a => byId.get(a.id) ?? a),
      })
    }
    try {
      for (const art of state.art.filter(a => targets.includes(a.id))) {
        const before = new Set(flowVideoRepository.getBatch(batchId)?.scenes.map(s => s.id))
        const includeIds = art.model === 'symbol'
          ? []
          : art.kind === 'thumbnail' && art.style === 'conceptual' && singerOnlyRefIds.length > 0
            ? singerOnlyRefIds
            : allRefIds
        const scene = flowVideoQueueService.addScene(batchId, { mode: 'image_only', surface: 'images', imagePrompt: releaseImagePrompt(art, artistName, { hasBand, hasBandSheet }), videoPrompt: '',
          refOverrides: { selectionMode: 'exact', includeIds, excludeIds: [] }, settings: { aspectRatio: art.kind === 'cover' ? '1:1' : '16:9', imageVariants: 1 } })?.scenes.find(s => !before.has(s.id))
        if (!scene) throw new Error('Falha ao reservar a imagem no Flow.')
        art.flowSceneId = scene.id; art.status = 'queued'; delete art.error; delete art.filePath
        created.push(scene.id); saveArtState()
      }
      await flowVideoQueueService.startBatch(batchId, { onlySceneIds: created, confirmedPaidRun: true, bulk: created.length > 1 })
    } catch (error) {
      // Só libera nova tentativa quando é certo que nada foi enviado; o resto fica para conferência.
      for (const art of state.art.filter(a => targets.includes(a.id))) {
        const scene = art.flowSceneId && created.includes(art.flowSceneId) ? flowVideoRepository.getScene(art.flowSceneId) : null
        const sent = scene && scene.status !== 'failed' && !(scene.status === 'draft' && !scene.jobs.length)
        art.status = sent ? 'uncertain' : 'failed'; art.error = errorText(error)
      }
      saveArtState()
      throw error
    }
  } finally { dispatching.delete(id) }
}
/** O que já foi usado nas outras músicas, começando pelo mesmo cantor, para nenhuma arte se repetir. */
function usedDirections(project: Project): string[] {
  const rows = getDb().prepare('SELECT key, value FROM app_settings WHERE key LIKE ?').all(KEY + '%') as Array<{ key: string; value: string }>
  return rows.flatMap(row => {
    try {
      const other = projectRepository.get(row.key.slice(KEY.length)), state = JSON.parse(row.value) as Partial<State>
      return (state.art ?? []).map(a => ({ same: other?.channelId === project.channelId, at: a.createdAt, line: `${a.style === 'musical' ? '[musical] ' : a.style === 'conceptual' ? '[conceitual] ' : ''}${a.concept} | paleta: ${a.palette} | letreiro: ${a.typography}`.slice(0, 500) }))
    } catch { return [] }
  }).sort((a, b) => Number(b.same) - Number(a.same) || b.at.localeCompare(a.at)).slice(0, 20).map(d => d.line)
}
function recentThumbs(project: Project): string[] {
  if (!project.channelId) return []
  const rows = getDb().prepare("SELECT thumbnail_path FROM channel_videos WHERE channel_id = ? AND COALESCE(publication_kind,'video') <> 'short' AND thumbnail_path <> '' ORDER BY scheduled_date DESC LIMIT 20").all(project.channelId) as Array<{ thumbnail_path: string }>
  return rows.map(r => r.thumbnail_path).filter(isFile).slice(0, 6)
}
export function generateReleaseArt(id: string, request: ReleaseArtRequest, deps: NeuralChatRuntimeDeps): Promise<ReleaseView> {
  const retried = request?.retryId ? read(id).art.find(a => a.id === request.retryId) : undefined
  return exclusive(id, { stage: request?.retryId ? 'sending' : 'direction', kind: retried?.kind ?? request?.scope ?? null }, async () => {
    if (request?.confirmedPaidRun !== true) throw new Error('Confirme a geração no Google Flow antes de continuar.')
    if (request.uploadConsent !== true) throw new Error('Confirme o direito de uso das referências do artista.')
    const project = requireProject(id), state = sync(id)
    if (!references(project, state).length) throw new Error('Este cantor não tem ficha nem foto oficial. Adicione uma foto de referência.')
    if (request.retryId) {
      const art = state.art.find(a => a.id === request.retryId)
      if (!art) throw new Error('Arte não encontrada.')
      if (isReleaseArtActive(art.status) || art.status === 'uncertain') throw new Error('Esta imagem ainda pode estar em geração no Flow. Confira antes de gerar outra.')
      // Uma imagem pronta é mantida; a nova tentativa entra ao lado.
      const target: ReleaseArt = art.status === 'ready' ? { ...art, id: randomUUID(), flowSceneId: null, status: 'queued', filePath: undefined, artworkId: undefined, createdAt: new Date().toISOString() } : art
      if (target !== art) { state.art.splice(state.art.indexOf(art) + 1, 0, { ...target, status: 'failed' }); save(id, state) }
      await dispatch(project, [target.id])
      return view(id, null)
    }
    const scope = request.scope
    if (scope !== 'thumbnail' && scope !== 'cover') throw new Error('Escolha gerar thumbs ou capas.')
    if (state.art.some(a => a.kind === scope && (isReleaseArtActive(a.status) || a.status === 'uncertain'))) throw new Error(`Há ${scope === 'cover' ? 'capas' : 'thumbs'} ainda em geração. Aguarde ou gere de novo a que ficou sem confirmação.`)
    const master = await masterPrompt(id, 'thumb'), input = await context(project), thumbs = recentThumbs(project)
    const title = (typeof request.title === 'string' ? request.title.trim().slice(0, 250) : '') || productionCenterRepository.snapshot(id).data.publication.title || selectedReleaseTitle(state.texts, savedPublicationTitleOf(project))?.title || ''
    const bandSheet = scope === 'thumbnail' ? references(project, state).find(r => r.name === 'Ficha da banda')?.path ?? null : null
    const { data } = await runReleaseAi(deps, {
      name: scope === 'cover' ? 'release-covers' : 'release-thumbs',
      schema: RELEASE_ART_SCHEMAS[scope],
      images: bandSheet ? [...thumbs, bandSheet] : thumbs,
      prompt: buildReleaseArtPrompt(input, master, {
        title, used: usedDirections(project), hasRecentThumbs: thumbs.length > 0,
        recentThumbsCount: thumbs.length, hasBandSheetImage: Boolean(bandSheet), scope,
      }),
    })
    busy.set(id, { stage: 'sending', kind: scope })
    const createdAt = new Date().toISOString()
    const fresh: ReleaseArt[] = normalizeReleaseArt(data, input.songName, scope).map(a => ({ ...a, id: randomUUID(), group: createdAt, flowSceneId: null, status: 'failed', createdAt }))
    const latest = read(id)
    save(id, { ...latest, art: [...fresh, ...latest.art.filter(a => a.status === 'ready' || a.kind !== scope)].slice(0, 60) })
    await dispatch(project, fresh.map(a => a.id))
    return view(id, null)
  })
}

/** Menor lado da imagem, ou null quando o arquivo não informa a medida. */
function shortEdge(file: string): number | null {
  try { const { width, height } = extractBinaryImageDimensions(fs.readFileSync(file)); return width && height ? Math.min(width, height) : null } catch { return null }
}
/** O Flow entrega a prévia em cerca de 1K. Para a capa, busca a versão ampliada sem custo; se ela não vier, segue com a cópia salva. */
async function sharpestCover(art: ReleaseArt): Promise<string> {
  const saved = art.filePath!
  if ((shortEdge(saved) ?? 0) >= RELEASE_ART_SIZE.cover.width) return saved
  try {
    const asset = art.flowSceneId ? flowVideoRepository.getScene(art.flowSceneId)?.assets.find(a => a.kind === 'generated_image' && a.approvalStatus !== 'rejected' && isFile(a.filePath)) : null
    if (!asset) return saved
    const choices = (await flowVideoQueueService.getAssetDownloadOptions([asset.id])).items[0]?.choices ?? []
    const quality = (['4k', '2k'] as const).find(q => choices.some(c => c.quality === q && !c.requiresCreditConfirmation))
    if (!quality) return saved
    await flowVideoQueueService.approveSceneImage(art.flowSceneId!, asset.id)
    const file = (await flowVideoQueueService.downloadProjectAssets({ assetIds: [asset.id], imageQuality: quality, videoQuality: 'saved', replaceExisting: true })).exportedFiles[0]
    return isFile(file) ? file : saved
  } catch (error) {
    logger.warn('release.cover_upscale_failed', { artId: art.id, error: errorText(error) })
    return saved
  }
}

/** Finaliza na medida de publicação, grava na biblioteca do projeto (Materiais/Thumbnails ou SomVibe) e define como principal. */
export async function applyReleaseArt(id: string, artId: string): Promise<ReleaseUseResult> {
  const project = requireProject(id), art = sync(id).art.find(a => a.id === artId)
  if (!art || !isFile(art.filePath)) throw new Error('A imagem desta arte não está disponível.')
  const { width, height, maxBytes } = RELEASE_ART_SIZE[art.kind]
  const source = art.kind === 'cover' ? await sharpestCover(art) : art.filePath
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-release-'))
  try {
    const file = path.join(folder, `${sanitizeWindowsFolderName(project.name)} - ${art.kind === 'thumbnail' ? 'thumb' : 'capa'}.jpg`)
    // FFmpeg e não nativeImage: o Flow também entrega WebP. Corte central mínimo, só para a proporção exata.
    for (const quality of ['2', '4', '7', '12']) {
      await runFfmpeg(['-y', '-i', source, '-frames:v', '1', '-vf', `scale=${width}:${height}:force_original_aspect_ratio=increase:flags=lanczos,crop=${width}:${height}`, '-q:v', quality, file])
      if (fs.statSync(file).size <= maxBytes) break
    }
    const data = fs.readFileSync(file)
    if (data.length > maxBytes) throw new Error('A arte passou do limite de tamanho da plataforma.')
    const imported = await productionCenterRepository.importArtworks(id, art.kind, [file]), sha256 = createHash('sha256').update(data).digest('hex')
    const saved = imported.data.artworks.find(a => a.kind === art.kind && a.sha256 === sha256 && a.exists)
    if (!saved) throw new Error('A arte não entrou na biblioteca do projeto.')
    const snapshot = productionCenterRepository.mutate(id, { kind: 'select_artwork', id: saved.id }), latest = read(id)
    save(id, { ...latest, art: latest.art.map(a => a.id === artId ? { ...a, artworkId: saved.id } : a) })
    return { snapshot, sourceEdge: shortEdge(source) }
  } finally { fs.rmSync(folder, { recursive: true, force: true }) }
}
