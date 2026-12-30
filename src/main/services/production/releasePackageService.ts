import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { getDb, requestDatabasePersistSoon } from '../../db/database'
import { getUserDataPath } from '../../paths'
import { projectRepository } from '../../repositories/projectRepository'
import { channelRepository } from '../../repositories/channelRepository'
import { channelLinksRepository } from '../../repositories/channelLinksRepository'
import { quickPromptRepository } from '../../repositories/quickPromptRepository'
import { productionCenterRepository } from '../../repositories/productionCenterRepository'
import { editorRepository } from '../../repositories/editorRepository'
import { flowImagesRegistry } from '../../repositories/flowImagesRegistry'
import { flowVideoRepository } from '../../repositories/flowVideoRepository'
import { flowVideoQueueService } from '../flow/video/FlowVideoQueueService'
import { resolveRemoteImageStatus } from '../atlasPreview/AtlasPreviewService'
import { readArtistCastForChannel } from '../liveDirector/LiveDirectorService'
import { logger } from '../logging/logger'
import { runFfmpeg } from '../audio/ffmpeg'
import { extractBinaryImageDimensions } from '../aiStudio/referenceTransportOptimizer'
import { localImageThumbUrl, localImageUrl } from '../media/localImageUrl'
import { sharedPromptService } from '../quickPrompts/sharedPromptService'
import { sanitizeWindowsFolderName } from '../storage/projectFolders'
import { neuralReleaseMemories, runReleaseAi } from './releaseAi'
import { recordReleaseNotification } from './releaseNotifications'
import { thumbWorkDir, type ThumbSubject } from './thumbnailDirector'
import { chooseCandidateFrames, liveDirectorVisualReferences, montageFrames, montageVisualReferences, videoFrames } from './thumbnailFrames'
import { finishThumbs, startThumbs, type ThumbPorts } from './thumbnailRun'
import { forgetReleaseEvidence, readChannelLearning, readReleaseEvidence, saveArtistGenres } from './releaseEvidence'
import { buildProfile, researchIsFresh, researchReferences, writeDescription, writeTitles, type StrategyInput } from './releaseStrategist'
import { readOwnChannelResults } from './youtubeSignals'
import type { NeuralChatRuntimeDeps } from '../neural/NeuralChatService'
import type { AtlasAiProviderId } from '../../../shared/ai/providers'
import { findThumbnailLibraryPrompt, findTitleLibraryPrompt } from '../../../shared/libraryPromptLookup'
import { contentLanguagePromptBlock, resolveContentLanguage } from '../../../shared/shortsLanguage'
import type { ProductionArtworkKind } from '../../../shared/productionCenter'
import type { Project } from '../../../shared/types'
import { thumbModel } from '../../../shared/thumbnailModels'
import { isThumbProposal, MAX_THUMB_FLOW_REFS, selectThumbVisualRefs, thumbStateView, type ThumbProposal, type ThumbVisualRef, type ThumbVisualRole } from '../../../shared/thumbnailEngine'
import { RELEASE_COVER_SCHEMA, RELEASE_ART_SIZE, RELEASE_TRANSLATION_SCHEMA, buildReleaseTranslationPrompt, withTranslations, artistBlock, buildReleaseCoverPrompt, composeReleaseDescription, extractDescriptionEditorialSnippet, isReleaseArtActive,
  matchReleaseTitle, normalizeReleaseCovers, releaseCoverImagePrompt, releaseThumbStyleLabel, selectedReleaseTitle,
  type ReleaseArt, type ReleaseArtRequest, type ReleaseReference, type ReleaseResearch, type ReleaseStage, type ReleaseTexts, type ReleaseTextsRequest, type ReleaseUseResult, type ReleaseView } from '../../../shared/releasePackage'
import { EMPTY_RELEASE_LEARNING, type ReleaseLearning, type ReleaseProfile } from '../../../shared/releaseStrategy'

type State = { texts: ReleaseTexts | null; research: ReleaseResearch | null; rejectedTitles: string[]; rejectedDescriptions?: string[]; art: ReleaseArt[]; references: string[]; flowProjectId: string | null; flowBatchId: string | null; profile?: ReleaseProfile | null; learning?: ReleaseLearning; researchLimitations?: string[]; thumbProvider?: AtlasAiProviderId | null }
const KEY = 'release_package:v1:'
/** Nome da referência que traz os músicos nas capas; nas thumbs valem as referências criadas no Visual do clipe. */
const BAND_SHEET = 'Ficha da banda'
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
  const { evidence, captionsLanguage } = readReleaseEvidence(project)
  return resolveContentLanguage({
    transcriptLanguage: captionsLanguage, transcriptText: evidence.lyrics?.origin === 'transcribed' ? evidence.lyrics.text : '', lyricsText: evidence.lyrics?.origin === 'official' ? evidence.lyrics.text : '',
    title: project.name.trim(), channelLanguage: channelLanguageOf(project.channelId), channelHistoryText: recentTitles.join(' '),
  })
}
async function context(project: Project): Promise<StrategyInput & { memoriesUsed: number }> {
  const { cast, artistName, songName } = names(project)
  if (!artistName) throw new Error('Vincule o cantor em Editar projeto antes de gerar.')
  const channel = project.channelId ? channelRepository.get(project.channelId) : null
  const { evidence } = readReleaseEvidence(project), recentTitles = recentTitlesOf(project), recentDescriptions = recentDescriptionsOf(project), language = languageOf(project, recentTitles)
  const memories = await neuralReleaseMemories(project.id, `títulos, descrições, thumbnails e capas para ${songName}, de ${artistName}`)
  const isBand = cast?.formationType === 'band'
  const bandMembersLine = isBand && cast?.bandMembers?.length
    ? 'Integrantes cadastrados: ' + cast.bandMembers.map(m => `${m.name} (${m.instrument}${m.appearanceNotes ? ` — ${m.appearanceNotes}` : ''})`).join('; ')
    : ''
  const bandNotes = isBand
    ? [bandMembersLine, cast?.bandSheetSummary ? `Visual da ficha da banda: ${cast.bandSheetSummary}` : ''].filter(Boolean).join('\n')
    : ''
  return {
    songName, artistName, evidence, lyrics: evidence.lyrics?.text ?? '', recentTitles, recentDescriptions,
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

const previewUrlOf = (file: string) => localImageThumbUrl(file, 320) ?? localImageUrl(file)

/** Referências do artista (canal + manuais), usadas nas capas SomVibe. */
function references(project: Project, state: State): ReleaseReference[] {
  const cast = readArtistCastForChannel(project.channelId)
  const artist = [[cast?.characterSheetPath, 'Ficha do artista'], [cast?.primaryPhotoPath, 'Foto oficial'], [cast?.formationType === 'band' ? cast.bandSheetPath : null, BAND_SHEET]] as const
  const seen = new Set<string>(), result: ReleaseReference[] = []
  const add = (file: string | null | undefined, name: string, source: ReleaseReference['source']) => {
    if (!isFile(file) || seen.has(path.resolve(file).toLowerCase())) return
    seen.add(path.resolve(file).toLowerCase())
    result.push({ path: file, name, source, url: previewUrlOf(file) })
  }
  for (const [file, name] of artist) add(file, name, 'artist')
  for (const file of state.references) add(file, path.basename(file), 'manual')
  return result
}

function channelPhotoPaths(project: Project): Set<string> {
  const cast = readArtistCastForChannel(project.channelId)
  const files = [cast?.characterSheetPath, cast?.primaryPhotoPath, cast?.bandSheetPath].filter(isFile)
  return new Set(files.map(file => path.resolve(file).toLowerCase()))
}

function aiStudioNodeRole(node: { chainKind?: unknown; roleCategory?: unknown; nodeKind?: unknown }): ThumbVisualRole {
  const chain = String(node.chainKind ?? ''), cat = String(node.roleCategory ?? ''), kind = String(node.nodeKind ?? '')
  if (chain === 'singer' || /singer|look|vocal|character/.test(`${cat} ${kind}`)) return 'singer'
  if (chain === 'band' || /band|musician/.test(`${cat} ${kind}`)) return 'band'
  if (/audience|crowd/.test(`${cat} ${kind}`)) return 'audience'
  if (chain === 'scenario' || /stage|venue|scenario|location/.test(`${cat} ${kind}`)) return 'stage'
  return 'object'
}

/** Referências geradas no Clipe com IA (AI Studio), excluindo identidades permanentes do canal. */
function aiStudioVisualReferences(projectId: string, excludedPaths: ReadonlySet<string>): ThumbVisualRef[] {
  try {
    const row = getDb().prepare(
      `SELECT g.graph_json FROM ai_studio_reference_graphs g
       JOIN ai_studio_runs r ON r.id = g.run_id
       WHERE r.project_id = ? ORDER BY g.updated_at DESC LIMIT 1`,
    ).get(projectId) as { graph_json?: string } | undefined
    if (!row?.graph_json) return []
    const parsed = JSON.parse(row.graph_json) as { nodes?: Record<string, Record<string, unknown>> }
    const nodes = Object.values(parsed.nodes ?? {})
    const sorted = nodes.sort((a, b) => Number(Boolean(b.lockedForProduction || b.visuallyApprovedByHuman || b.status === 'approved')) - Number(Boolean(a.lockedForProduction || a.visuallyApprovedByHuman || a.status === 'approved')))
    const order: Record<ThumbVisualRole, number> = { singer: 0, band: 1, stage: 2, object: 3, audience: 4, camera: 5, manual: 6 }
    const seen = new Set<string>(), out: ThumbVisualRef[] = []
    for (const node of sorted) {
      const kind = String(node.nodeKind ?? ''), status = String(node.status ?? ''), tier = String(node.referenceTier ?? '')
      if (kind === 'permanent_singer_identity' || kind === 'permanent_band_identity' || status === 'permanent_registered' || tier === 'permanent_existing') continue
      const file = typeof node.currentLocalPath === 'string' ? node.currentLocalPath : null
      if (!isFile(file)) continue
      const key = path.resolve(file).toLowerCase()
      if (seen.has(key) || excludedPaths.has(key)) continue
      seen.add(key)
      out.push({ key: String(node.refId ?? key), name: String(node.label ?? '').trim() || 'Referência do clipe', role: aiStudioNodeRole(node), path: file })
    }
    return out.sort((a, b) => order[a.role] - order[b.role])
  } catch {
    return []
  }
}

/** Referências visuais criadas para este clipe (Atlas Preview → Live Director → Clipe com IA) + manuais. Nunca puxa fotos do canal. */
function clipVisualRefs(project: Project, state: State): ThumbVisualRef[] {
  const excluded = channelPhotoPaths(project)
  const fromPreview = montageVisualReferences(path.join(getUserDataPath(), 'atlas-preview'), project.id, excluded)
  const fromClip = fromPreview.length
    ? fromPreview
    : (() => {
        const fromLive = liveDirectorVisualReferences(path.join(getUserDataPath(), 'live-director'), project.id, excluded)
        return fromLive.length ? fromLive : aiStudioVisualReferences(project.id, excluded)
      })()
  const seen = new Set(fromClip.map(r => path.resolve(r.path).toLowerCase()))
  const manuals: ThumbVisualRef[] = []
  for (const [i, file] of state.references.entries()) {
    if (!isFile(file)) continue
    const key = path.resolve(file).toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    manuals.push({ key: `manual-${i + 1}`, name: path.basename(file), role: 'manual', path: file })
  }
  return [...fromClip, ...manuals]
}

/** Referências exibidas e usadas exclusivamente na geração de thumbs. */
function thumbReferences(project: Project, state: State): ReleaseReference[] {
  return clipVisualRefs(project, state).map(ref => ({
    path: ref.path,
    name: ref.name,
    role: ref.role,
    source: ref.role === 'manual' ? 'manual' : 'clip',
    url: previewUrlOf(ref.path),
  }))
}

function isArtStillActive(art: ReleaseArt): boolean {
  if (art.kind === 'thumbnail' && art.thumb) {
    return art.thumb.step !== 'done' && isReleaseArtActive(art.status)
  }
  return isReleaseArtActive(art.status)
}

function notifyCompletedArtGroups(
  id: string,
  kind: 'thumbnail' | 'cover',
  state: State,
  candidateGroups: ReadonlySet<string>,
): void {
  if (!candidateGroups.size) return
  const project = projectRepository.get(id)
  if (!project || project.workspace === 'flow') return
  for (const group of candidateGroups) {
    const groupArts = state.art.filter(a => a.kind === kind && a.group === group)
    if (!groupArts.length) continue
    if (groupArts.some(isArtStillActive)) continue
    const ready = groupArts.filter(a => a.status === 'ready' && isFile(a.filePath))
    if (!ready.length) continue
    const readySig = createHash('sha1').update(ready.map(a => a.id).sort().join(',')).digest('hex').slice(0, 10)
    recordReleaseNotification({
      id: `release-ready:${id}:${kind}:${group}:${readySig}`,
      projectId: id,
      projectName: project.name,
      channelName: project.channelName ?? null,
      itemKind: kind,
      readyCount: ready.length,
      totalCount: groupArts.length,
    })
  }
}

function sync(id: string): State {
  const state = read(id)
  let changed = false
  const changedCoverGroups = new Set<string>()
  for (const art of state.art) {
    // Depois da fotografia, a thumb segue por conta do Atlas: o Flow não muda mais o andamento dela.
    if (art.thumb && art.thumb.step !== 'photo') continue
    if (art.status === 'held' || !art.flowSceneId || (art.status === 'ready' && isFile(art.filePath))) continue
    const scene = flowVideoRepository.getScene(art.flowSceneId)
    const own = scene && scene.projectId === state.flowProjectId ? scene : null
    const asset = own?.assets.find(a => a.kind === 'generated_image' && a.approvalStatus !== 'rejected' && isFile(a.filePath))
    if (art.thumb && asset) {
      art.thumb = { ...art.thumb, step: 'finish', photo: asset.filePath }; art.status = 'running'; delete art.error
      changed = true
      continue
    }
    const status = resolveRemoteImageStatus(own, Boolean(asset), dispatching.has(id), true, art.status)
    // "ready" só vale com o arquivo no disco.
    const next = status === 'ready' && !asset ? 'uncertain' : status
    if (next === art.status && art.filePath === asset?.filePath) continue
    const wasActive = isReleaseArtActive(art.status)
    art.status = next
    if (asset) art.filePath = asset.filePath
    if (next === 'failed' || next === 'uncertain') art.error = own?.errorMessage ?? art.error
    else delete art.error
    changed = true
    if (art.kind === 'cover' && wasActive && !isReleaseArtActive(next) && art.group) {
      changedCoverGroups.add(art.group)
    }
  }
  if (changed) save(id, state)
  if (changedCoverGroups.size > 0) notifyCompletedArtGroups(id, 'cover', state, changedCoverGroups)
  return state
}

/** Sincroniza capas de pacotes de lançamento quando o Flow conclui uma imagem em segundo plano. */
export function notifyReleaseFlowProjectChanged(flowProjectId: string): void {
  const cleanFlowId = flowProjectId?.trim()
  if (!cleanFlowId) return
  try {
    const rows = getDb().prepare('SELECT key, value FROM app_settings WHERE key LIKE ?').all(KEY + '%') as Array<{ key: string; value: string }>
    for (const row of rows) {
      const musicId = row.key.slice(KEY.length)
      if (!musicId) continue
      try {
        const parsed = JSON.parse(row.value) as Partial<State>
        if (parsed.flowProjectId !== cleanFlowId) continue
        if (!(parsed.art ?? []).some(a => a.kind === 'cover' && isReleaseArtActive(a.status))) continue
        sync(musicId)
      } catch {
        /* pacote isolado inválido não interrompe os demais */
      }
    }
  } catch {
    /* banco indisponível no encerramento */
  }
}

let flowWatcherInstalled = false
export function startReleaseFlowNotifications(): void {
  if (flowWatcherInstalled) return
  if (typeof flowVideoQueueService.subscribeProjectChanges !== 'function') return
  flowWatcherInstalled = true
  flowVideoQueueService.subscribeProjectChanges(notifyReleaseFlowProjectChanged)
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
/** Com `deps`, retoma as thumbs que ficaram no meio do caminho, como depois de reabrir o Atlas. */
export function getRelease(id: string, deps?: NeuralChatRuntimeDeps): ReleaseView {
  const current = view(id, busy.get(id) ?? null)
  if (deps && current.art.some(a => a.thumb && a.thumb.step !== 'done' && isReleaseArtActive(a.status))) finishInBackground(id, deps, undefined, read(id).thumbProvider)
  return current
}
function view(id: string, now: Busy | null): ReleaseView {
  const project = requireProject(id), state = sync(id), { artistName, songName } = names(project), { evidence } = readReleaseEvidence(project), links = channelLinksRepository.get(project.channelId)
  const resolvedTexts = state.texts ? (() => {
    const { selectedTitle: storedSelected, ...rest } = state.texts
    const matched = matchReleaseTitle(rest.titles, storedSelected) ?? matchReleaseTitle(rest.titles, savedPublicationTitleOf(project))
    return {
      ...rest,
      ...(matched ? { selectedTitle: matched.title } : {}),
      // A letra publicada é só a cadastrada; a transcrição automática pode ter erros.
      description: composeReleaseDescription(rest, { artistName, links, lyrics: project.songLyrics?.trim() ?? '', credits: evidence.credits, language: rest.language ?? languageOf(project, recentTitlesOf(project)).contentLanguage }),
    }
  })() : null
  return {
    projectId: id, stage: now?.stage ?? null, stageKind: now?.kind ?? null, research: state.research, songName, artistName, links, hasLyrics: Boolean(evidence.lyrics),
    profile: state.profile ?? null, genres: evidence.genres, lyricsSource: evidence.lyrics ? { origin: evidence.lyrics.origin, source: evidence.lyrics.source } : null, learning: state.learning ?? EMPTY_RELEASE_LEARNING, references: references(project, state), thumbReferences: thumbReferences(project, state),
    texts: resolvedTexts,
    art: state.art.map(({ filePath, prompt: _prompt, thumb, ...art }) => ({ ...art, ...(thumb ? { thumb: thumbStateView(thumb) } : {}), previewUrl: isFile(filePath) ? localImageThumbUrl(filePath, 640) : null })),
  }
}

/** Entende a música e só então pesquisa. Perfil e pesquisa salvos valem enquanto os dados da música não mudarem. */
async function strategy(id: string, input: StrategyInput, deps: NeuralChatRuntimeDeps, provider?: AtlasAiProviderId | null): Promise<{ profile: ReleaseProfile; research: ReleaseResearch; limitations: string[] }> {
  const saved = read(id), profile = await buildProfile(input, saved.profile ?? null, deps, provider)
  if (profile !== saved.profile) save(id, { ...read(id), profile })
  if (researchIsFresh(saved.research, profile.key)) return { profile, research: saved.research, limitations: saved.researchLimitations ?? [] }
  busy.set(id, { stage: 'research', kind: null })
  const found = await researchReferences(input, profile, deps, provider)
  save(id, { ...read(id), research: found.research, researchLimitations: found.limitations })
  return { profile, ...found }
}
async function learningOf(project: Project): Promise<ReleaseLearning> {
  const url = project.channelId ? channelRepository.get(project.channelId)?.youtubeUrl ?? '' : ''
  return { ...readChannelLearning(project), ...await readOwnChannelResults(url) }
}
function collectRejectedDescriptions(before: State): string[] {
  const current = before.texts ? extractDescriptionEditorialSnippet([before.texts.description, before.texts.about].filter(Boolean).join('\n\n')) : ''
  return [...new Set([current, ...(before.rejectedDescriptions ?? [])].filter(Boolean))].slice(0, 6)
}
export function generateReleaseTexts(id: string, deps: NeuralChatRuntimeDeps, request?: ReleaseTextsRequest): Promise<ReleaseView> {
  const provider = request?.provider ?? null
  if (request?.scope === 'translation') return exclusive(id, { stage: 'translation', kind: null }, async () => {
    const project = requireProject(id)
    const titles = read(id).texts?.titles
    if (!titles?.length) throw new Error('Gere os títulos antes de traduzir.')
    const { data } = await runReleaseAi(deps, { name: 'release-translation', schema: RELEASE_TRANSLATION_SCHEMA, prompt: buildReleaseTranslationPrompt(titles), ...(provider ? { provider } : {}) })
    const translated = withTranslations(titles, data), latest = read(id)
    save(id, { ...latest, texts: { ...latest.texts!, titles: translated } })
    const nowIso = new Date().toISOString()
    recordReleaseNotification({
      id: `release-ready:${id}:translation:${nowIso}`,
      projectId: id,
      projectName: project.name,
      channelName: project.channelName ?? null,
      itemKind: 'translation',
      createdAt: nowIso,
    })
    return view(id, null)
  })
  return exclusive(id, { stage: 'profile', kind: null }, async () => {
    const project = requireProject(id), before = read(id), progress = (stage: ReleaseStage) => { busy.set(id, { stage, kind: null }) }
    const descriptionOnly = request?.scope === 'description' && Boolean(before.texts?.titles.length)
    forgetReleaseEvidence(id)
    const master = descriptionOnly ? '' : await masterPrompt(id, 'title')
    const learning = await learningOf(project), input: StrategyInput & { memoriesUsed: number } = { ...await context(project), learning }
    const { profile, research, limitations } = await strategy(id, input, deps, provider)
    const rejectedDescriptions = collectRejectedDescriptions(before)
    const rejectedTitles = descriptionOnly ? before.rejectedTitles : [...new Set([...(before.texts?.titles.map(t => t.title) ?? []), ...before.rejectedTitles])].slice(0, 30)
    const written = descriptionOnly ? null : await writeTitles(input, profile, research, master, rejectedTitles, deps, progress, provider)
    const titles = written?.titles ?? before.texts!.titles
    // Só vale o título pedido na tela quando ele não acabou de ser trocado por propostas novas.
    const activeTitle = (typeof request?.title === 'string' ? request.title.trim().slice(0, 250) : '')
      || (descriptionOnly ? productionCenterRepository.snapshot(id).data.publication.title || selectedReleaseTitle(before.texts, savedPublicationTitleOf(project))?.title : '')
      || written?.recommended.title || titles[0]!.title
    const description = await writeDescription(input, profile, research, { title: activeTitle, rejectedDescriptions }, deps, progress, provider)
    const latest = read(id), recommended = written?.recommended ?? before.texts?.recommended
    const keptSelected = descriptionOnly ? matchReleaseTitle(titles, latest.texts?.selectedTitle)?.title : undefined
    const texts: ReleaseTexts = {
      titles,
      ...(keptSelected ? { selectedTitle: keptSelected } : {}),
      ...(recommended ? { recommended } : {}),
      ...description.parts, descriptionTitle: activeTitle, descriptionReview: description.review,
      limitations: [...new Set([
        ...(input.evidence?.lyrics ? [] : ['Sem letra: os textos falam do som e do artista, sem contar a história da música.']),
        ...limitations, ...(written?.limitations ?? []), ...description.limitations,
      ])],
      language: input.language, provider: description.provider, memoriesUsed: input.memoriesUsed, generatedAt: new Date().toISOString(),
    }
    save(id, { ...latest, texts, learning, rejectedTitles, rejectedDescriptions })
    const itemKind = descriptionOnly ? 'description' : 'titles'
    recordReleaseNotification({
      id: `release-ready:${id}:${itemKind}:${texts.generatedAt}`,
      projectId: id,
      projectName: project.name,
      channelName: project.channelName ?? null,
      itemKind,
      createdAt: texts.generatedAt,
    })
    return view(id, null)
  })
}

/** Gênero informado pelo usuário: vira fato no cadastro do artista e refaz perfil e pesquisa na próxima geração. */
export function setReleaseGenres(id: string, genres: string[]): ReleaseView {
  const project = requireProject(id)
  if (busy.has(id)) throw new Error('Espere a geração atual terminar antes de mudar o gênero.')
  if (!project.channelId) throw new Error('Vincule o cantor em Editar projeto antes de informar o gênero.')
  if (!Array.isArray(genres) || genres.some(g => typeof g !== 'string')) throw new Error('Informe os gêneros em texto.')
  saveArtistGenres(project.channelId, names(project).artistName, genres)
  return getRelease(id)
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
const flowRefType = (role: ThumbVisualRole): 'banda' | 'cantor' | 'cenario' | 'objeto' =>
  role === 'band' ? 'banda' : role === 'singer' || role === 'manual' ? 'cantor' : role === 'object' ? 'objeto' : 'cenario'

async function dispatch(project: Project, targets: string[]): Promise<void> {
  const id = project.id
  dispatching.add(id)
  try {
    const state = read(id), batchId = ensureBatch(project, state), coverRefs = references(project, state), visualRefs = clipVisualRefs(project, state), { artistName } = names(project), created: string[] = []
    const register = (localPath: string, name: string, type: 'banda' | 'cantor' | 'cenario' | 'objeto') =>
      flowImagesRegistry.registerImage({ projectId: state.flowProjectId!, localPath, name, type, origin: 'project_folder', approvalStatus: 'approved', reusable: true, uploadRightsConsented: true }).id
    const registeredCoverRefs = coverRefs.map(r => ({ ref: r, id: register(r.path, r.name, r.name === BAND_SHEET ? 'banda' : 'cantor') }))
    const allCoverRefIds = [...new Set(registeredCoverRefs.map(item => item.id))]
    /** Look criado para este clipe + cenário, banda e objetos escolhidos para a proposta + quadros do clipe. Nunca puxa fotos do canal. */
    const thumbRefIds = (art: ReleaseArt) => {
      const frames = (art.thumb?.frames ?? []).filter(isFile).slice(0, 2)
      const proposal = isThumbProposal(art.style) ? art.style : 'editorial'
      const chosenVisuals = selectThumbVisualRefs(visualRefs, proposal, art.thumb?.visuals, Math.max(1, MAX_THUMB_FLOW_REFS - frames.length), thumbModel(art.thumb?.model).empty)
      return [...new Set([
        ...chosenVisuals.map(ref => register(ref.path, ref.name, flowRefType(ref.role))),
        ...frames.map((file, i) => register(file, `Quadro do clipe ${i + 1}`, 'cenario')),
      ])]
    }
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
        const includeIds = art.thumb ? thumbRefIds(art) : art.model === 'symbol' ? [] : allCoverRefIds
        const scene = flowVideoQueueService.addScene(batchId, { mode: 'image_only', surface: 'images', imagePrompt: art.thumb ? art.prompt : releaseCoverImagePrompt(art, artistName), videoPrompt: '',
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
      return (state.art ?? []).map(a => ({ same: other?.channelId === project.channelId, at: a.createdAt, line: `${a.style ? `[${releaseThumbStyleLabel(a.style).toLowerCase()}] ` : ''}${a.concept} | paleta: ${a.palette} | letreiro: ${a.typography || a.lettering || 'sem texto'}`.slice(0, 500) }))
    } catch { return [] }
  }).sort((a, b) => Number(b.same) - Number(a.same) || b.at.localeCompare(a.at)).slice(0, 20).map(d => d.line)
}
function recentThumbs(project: Project): string[] {
  if (!project.channelId) return []
  const rows = getDb().prepare("SELECT thumbnail_path FROM channel_videos WHERE channel_id = ? AND COALESCE(publication_kind,'video') <> 'short' AND thumbnail_path <> '' ORDER BY scheduled_date DESC LIMIT 20").all(project.channelId) as Array<{ thumbnail_path: string }>
  return rows.map(r => r.thumbnail_path).filter(isFile).slice(0, 6)
}
const publicationTitle = (id: string, project: Project, requested?: unknown): string =>
  (typeof requested === 'string' ? requested.trim().slice(0, 250) : '') || productionCenterRepository.snapshot(id).data.publication.title || selectedReleaseTitle(read(id).texts, savedPublicationTitleOf(project))?.title || ''

/** Imagens do próprio clipe: as cenas da montagem ou, sem ela, momentos do vídeo exportado. */
async function clipFrames(project: Project, dir: string) {
  const montage = montageFrames(path.join(getUserDataPath(), 'atlas-preview'), project.id)
  if (montage.length) return chooseCandidateFrames(montage)
  const video = editorRepository.listProjects().find(e => e.musicProjectId === project.id && isFile(e.lastExportPath))?.lastExportPath
  if (!video) return []
  return chooseCandidateFrames(await videoFrames(video, path.join(dir, 'quadros')).catch(error => { logger.warn('thumbs.video_frames_failed', { projectId: project.id, error: errorText(error) }); return [] }))
}
async function thumbSubject(project: Project, title: string): Promise<ThumbSubject> {
  const input = await context(project), state = read(project.id), visualRefs = clipVisualRefs(project, state), dir = thumbWorkDir(getUserDataPath(), project.id)
  return {
    songKey: project.id, channelId: project.channelId ?? null, songName: input.songName, artistName: input.artistName, title, dir,
    context: artistBlock({ ...input, profile: state.profile ?? null }), genres: input.evidence?.genres ?? [], lyrics: input.lyrics,
    characterSheet: visualRefs.find(r => r.role === 'singer')?.path ?? visualRefs.find(r => r.role === 'manual')?.path ?? null,
    bandSheet: visualRefs.find(r => r.role === 'band')?.path ?? null,
    visualRefs,
    frames: await clipFrames(project, dir),
  }
}
function thumbPorts(project: Project, title: string): ThumbPorts {
  const id = project.id
  let subject: Promise<ThumbSubject> | null = null
  return {
    arts: () => sync(id).art.filter(a => a.kind === 'thumbnail'),
    insert: (fresh, after) => {
      const latest = read(id), original = after ? latest.art.find(a => a.id === after) : undefined
      // Só uma thumb pronta fica ao lado da versão nova; a que não saiu é substituída.
      const art = original
        ? latest.art.flatMap(a => a !== original ? [a] : a.status === 'ready' ? [a, ...fresh] : fresh)
        : [...fresh, ...latest.art.filter(a => a.status === 'ready' || a.kind !== 'thumbnail')]
      save(id, { ...latest, art: art.slice(0, 60) })
    },
    update: (artId, patch) => {
      const latest = read(id)
      // Projeto apagado no meio do caminho: não recriar o registro dele.
      if (latest.art.some(a => a.id === artId)) save(id, { ...latest, art: latest.art.map(a => a.id === artId ? { ...a, ...patch } : a) })
    },
    send: ids => dispatch(project, ids),
    subject: () => subject ??= thumbSubject(project, title),
    used: () => usedDirections(project),
  }
}
const finishing = new Set<string>()
/** Composição e revisão seguem depois da resposta à tela, uma produção por música. */
function finishInBackground(id: string, deps: NeuralChatRuntimeDeps, requestedTitle?: string, provider?: AtlasAiProviderId | null): void {
  if (finishing.has(id)) return
  finishing.add(id)
  const trackedGroups = new Set(
    read(id).art
      .filter(a => a.kind === 'thumbnail' && isArtStillActive(a))
      .map(a => a.group)
      .filter((g): g is string => Boolean(g)),
  )
  void (async () => {
    const project = requireProject(id)
    await finishThumbs(thumbPorts(project, publicationTitle(id, project, requestedTitle)), deps, undefined, provider)
    if (trackedGroups.size > 0) {
      notifyCompletedArtGroups(id, 'thumbnail', sync(id), trackedGroups)
    }
  })()
    .catch(error => logger.warn('thumbs.background_failed', { projectId: id, error: errorText(error) }))
    .finally(() => finishing.delete(id))
}
/** Três propostas novas, ou outra versão de uma. As que já têm foto seguem mesmo se o envio de outra ao Flow falhar. */
async function createThumbs(project: Project, deps: NeuralChatRuntimeDeps, title?: string, retry?: ReleaseArt, provider?: AtlasAiProviderId | null): Promise<void> {
  const id = project.id, ports = thumbPorts(project, publicationTitle(id, project, title))
  if (provider !== undefined) {
    const latest = read(id)
    save(id, { ...latest, thumbProvider: provider })
  }
  try {
    if (retry?.thumb && retry.status !== 'ready') {
      // A direção já existe: com a foto salva, falta só compor e revisar; sem ela, repete o mesmo pedido ao Flow.
      if (retry.thumb.step === 'photo') await dispatch(project, [retry.id])
      else ports.update(retry.id, { status: 'running', error: undefined })
      return
    }
    // Thumbs antigas ganham a nova versão pela estratégia mais próxima.
    const only: ThumbProposal | undefined = !retry ? undefined : isThumbProposal(retry.style) ? retry.style : retry.style === 'musical' ? 'performance' : 'cinematic'
    busy.set(id, { stage: 'direction', kind: 'thumbnail' })
    await startThumbs(ports, deps, { only, after: retry?.id, provider, onSending: () => { busy.set(id, { stage: 'sending', kind: 'thumbnail' }) } })
  } finally { finishInBackground(id, deps, title, provider ?? read(id).thumbProvider) }
}
export function generateReleaseArt(id: string, request: ReleaseArtRequest, deps: NeuralChatRuntimeDeps): Promise<ReleaseView> {
  const retried = request?.retryId ? read(id).art.find(a => a.id === request.retryId) : undefined
  const provider = request?.provider ?? null
  return exclusive(id, { stage: request?.retryId ? 'sending' : 'direction', kind: retried?.kind ?? request?.scope ?? null }, async () => {
    if (request?.confirmedPaidRun !== true) throw new Error('Confirme a geração no Google Flow antes de continuar.')
    if (request.uploadConsent !== true) throw new Error('Confirme o direito de uso das referências do artista.')
    const project = requireProject(id), state = sync(id)
    if (request.retryId) {
      const art = state.art.find(a => a.id === request.retryId)
      if (!art) throw new Error('Arte não encontrada.')
      if (art.kind === 'thumbnail' && !thumbReferences(project, state).length) throw new Error('Este clipe ainda não tem referências geradas na etapa Visual. Gere o visual do clipe ou adicione uma referência manual.')
      if (art.kind === 'cover' && !references(project, state).length) throw new Error('Este cantor não tem ficha nem foto oficial. Adicione uma foto de referência.')
      if (isReleaseArtActive(art.status) || art.status === 'uncertain') throw new Error('Esta imagem ainda pode estar em geração no Flow. Confira antes de gerar outra.')
      if (art.kind === 'thumbnail') { await createThumbs(project, deps, request.title, art, provider); return view(id, null) }
      // Uma imagem pronta é mantida; a nova tentativa entra ao lado.
      const target: ReleaseArt = art.status === 'ready' ? { ...art, id: randomUUID(), flowSceneId: null, status: 'queued', filePath: undefined, artworkId: undefined, createdAt: new Date().toISOString() } : art
      if (target !== art) { state.art.splice(state.art.indexOf(art) + 1, 0, { ...target, status: 'failed' }); save(id, state) }
      await dispatch(project, [target.id])
      return view(id, null)
    }
    const scope = request.scope
    if (scope !== 'thumbnail' && scope !== 'cover') throw new Error('Escolha gerar thumbs ou capas.')
    if (scope === 'thumbnail' && !thumbReferences(project, state).length) throw new Error('Este clipe ainda não tem referências geradas na etapa Visual. Gere o visual do clipe ou adicione uma referência manual.')
    if (scope === 'cover' && !references(project, state).length) throw new Error('Este cantor não tem ficha nem foto oficial. Adicione uma foto de referência.')
    if (state.art.some(a => a.kind === scope && (isReleaseArtActive(a.status) || a.status === 'uncertain'))) throw new Error(`Há ${scope === 'cover' ? 'capas' : 'thumbs'} ainda em geração. Aguarde ou gere de novo a que ficou sem confirmação.`)
    if (scope === 'thumbnail') { await createThumbs(project, deps, request.title, undefined, provider); return view(id, null) }
    const master = await masterPrompt(id, 'thumb'), input = await context(project), thumbs = recentThumbs(project)
    const { data } = await runReleaseAi(deps, {
      name: 'release-covers', schema: RELEASE_COVER_SCHEMA, images: thumbs,
      prompt: buildReleaseCoverPrompt(input, master, { title: publicationTitle(id, project, request.title), used: usedDirections(project), hasRecentThumbs: thumbs.length > 0 }),
      ...(provider ? { provider } : {}),
    })
    busy.set(id, { stage: 'sending', kind: scope })
    const createdAt = new Date().toISOString()
    const fresh: ReleaseArt[] = normalizeReleaseCovers(data, input.songName).map(a => ({ ...a, id: randomUUID(), group: createdAt, flowSceneId: null, status: 'failed', createdAt }))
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
