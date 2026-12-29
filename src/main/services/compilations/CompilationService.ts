import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { getDb } from '../../db/database'
import { getUserDataPath } from '../../paths'
import { channelRepository } from '../../repositories/channelRepository'
import { channelLinksRepository } from '../../repositories/channelLinksRepository'
import { compilationRepository, type StoredCompilation } from '../../repositories/compilationRepository'
import { editorRepository } from '../../repositories/editorRepository'
import { flowImagesRegistry } from '../../repositories/flowImagesRegistry'
import { flowVideoRepository } from '../../repositories/flowVideoRepository'
import { musicRepository } from '../../repositories/musicRepository'
import { projectRepository } from '../../repositories/projectRepository'
import { quickPromptRepository } from '../../repositories/quickPromptRepository'
import { flowVideoQueueService } from '../flow/video/FlowVideoQueueService'
import { resolveRemoteImageStatus } from '../atlasPreview/AtlasPreviewService'
import { readArtistCastForChannel } from '../liveDirector/LiveDirectorService'
import { resolveProjectCoverFilePath } from '../production/projectCatalogCovers'
import { neuralReleaseMemories, runReleaseAi } from '../production/releaseAi'
import { sharedPromptService } from '../quickPrompts/sharedPromptService'
import { extractBinaryImageDimensions } from '../aiStudio/referenceTransportOptimizer'
import { runFfmpeg } from '../audio/ffmpeg'
import { enqueueAssetProcessing } from '../editor/editorMedia'
import { logger } from '../logging/logger'
import { localImageThumbUrl, localImageUrl } from '../media/localImageUrl'
import { importChannelImage } from '../storage/channelMedia'
import { sanitizeWindowsFolderName } from '../storage/projectFolders'
import type { NeuralChatRuntimeDeps } from '../neural/NeuralChatService'
import type { AtlasAiProviderId } from '../../../shared/ai/providers'
import { findThumbnailLibraryPrompt } from '../../../shared/libraryPromptLookup'
import { extractDescriptionEditorialSnippet, isReleaseArtActive, RELEASE_ART_SIZE } from '../../../shared/releasePackage'
import {
  COMPILATION_DEFAULT_FADE_SEC,
  COMPILATION_DEFAULT_MAX_OVERLAP,
  COMPILATION_DEFAULT_TRACK_COUNT,
  COMPILATION_DEFAULT_TRACK_GAP_SEC,
  COMPILATION_TEXTS_SCHEMA,
  COMPILATION_THUMBS_SCHEMA,
  buildCompilationTextsPrompt,
  buildCompilationThumbFlowPrompt,
  buildCompilationThumbsPrompt,
  composeCompilationDescription,
  computeCompilationCadence,
  computeCompilationTrackTimestamps,
  getCompilationVisualPreset,
  isCompilationFocusChannel,
  selectCompilationTracks,
  type CompilationHistoryEntry,
  type CompilationRecord,
  type CompilationSelectionPlan,
  type CompilationStatus,
  type CompilationThumbArt,
  type CompilationTrackCandidate,
  type CompilationTrackItem,
  type CompilationVisualMode,
  type CompilationVisualPresetId,
  type CompilationWorkspace,
} from '../../../shared/compilations'
import {
  createEditorId,
  createEmptyTimeline,
  makeTrack,
  normalizeTimeline,
  textAssetId,
} from '../../../shared/editor/timelineOps'
import { EDITOR_DEFAULT_CLIP_ANIMATION, type EditorClip } from '../../../shared/editor/types'
import type { Channel, ChannelVideoStatus } from '../../../shared/types'

const IMAGE_EXT_REGEX = /\.(png|jpe?g|webp|gif)$/i
const MAX_LOCAL_IMAGE_BYTES = 50 * 1024 * 1024

type BusyEntry = { compilationId: string; stage: 'texts' | 'thumbs' | 'editor' }
let activeBusy: BusyEntry | null = null
const dispatchingIds = new Set<string>()

function isReadableFile(filePath: string | null | undefined): filePath is string {
  if (!filePath?.trim()) return false
  try {
    const stat = fs.statSync(filePath)
    return stat.isFile() && stat.size > 0
  } catch {
    return false
  }
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function compilationDir(compilationId: string): string {
  const dir = path.join(getUserDataPath(), 'compilations', compilationId)
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

function resolveFocusChannel(channelId?: string | null): Channel | null {
  if (channelId?.trim()) {
    return channelRepository.get(channelId.trim())
  }
  const channels = channelRepository.list({ channelType: 'music' })
  return channels.find((channel) => isCompilationFocusChannel(channel.name)) ?? null
}

function toHistoryEntries(compilations: ReadonlyArray<StoredCompilation>): CompilationHistoryEntry[] {
  return compilations.map((item) => ({
    id: item.id,
    trackIds: item.tracks.map((track) => track.trackId),
    visualMode: item.visualMode,
    scheduledDate: item.scheduledDate,
    createdAt: item.createdAt,
    title: item.selectedTitle || item.name,
  }))
}

function resolveArtistReferences(channelId: string): Array<{ path: string; name: string; type: 'cantor' | 'banda' }> {
  const cast = readArtistCastForChannel(channelId)
  const channel = channelRepository.get(channelId)
  const raw: Array<[string | null | undefined, string, 'cantor' | 'banda']> = [
    [cast?.characterSheetPath, 'Ficha do artista', 'cantor'],
    [cast?.primaryPhotoPath, 'Foto oficial', 'cantor'],
    [cast?.formationType === 'band' ? cast.bandSheetPath : null, 'Ficha da banda', 'banda'],
    [channel?.avatarPath, 'Avatar do canal', 'cantor'],
  ]
  const seen = new Set<string>()
  const result: Array<{ path: string; name: string; type: 'cantor' | 'banda' }> = []
  for (const [filePath, name, type] of raw) {
    if (!isReadableFile(filePath) || !IMAGE_EXT_REGEX.test(filePath)) continue
    const key = path.resolve(filePath).toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    result.push({ path: filePath, name, type })
  }
  return result
}

function listCandidatesForChannel(
  channelId: string,
  history: ReadonlyArray<CompilationHistoryEntry>,
): CompilationTrackCandidate[] {
  const tracks = musicRepository.list({ channelId })
  const usageCount = new Map<string, number>()
  const lastUsedAt = new Map<string, string>()
  const lastCompilationId = new Map<string, string>()
  const previousSet = new Set(history[0]?.trackIds ?? [])

  for (const entry of history) {
    const usedDate = entry.scheduledDate || entry.createdAt
    for (const trackId of entry.trackIds) {
      usageCount.set(trackId, (usageCount.get(trackId) ?? 0) + 1)
      if (!lastUsedAt.has(trackId) || usedDate > lastUsedAt.get(trackId)!) {
        lastUsedAt.set(trackId, usedDate)
        lastCompilationId.set(trackId, entry.id)
      }
    }
  }

  const seenProjectIds = new Set<string>()
  const seenNormalizedTitles = new Set<string>()
  const candidates: CompilationTrackCandidate[] = []

  for (const track of tracks) {
    const audioPath = isReadableFile(track.originalPath)
      ? track.originalPath
      : isReadableFile(track.previewPath)
        ? track.previewPath
        : null
    if (!audioPath || !(track.duration > 0)) continue

    const project = track.projectId ? projectRepository.get(track.projectId) : null
    if (project && project.workspace === 'flow') continue

    // Evita duplicar a mesma música caso o mesmo projeto tenha reimportações antigas
    if (project?.id) {
      if (seenProjectIds.has(project.id)) continue
      seenProjectIds.add(project.id)
    }

    const title = (project?.name || track.name || '').trim()
    if (!title) continue
    const normalizedTitle = title.toLocaleLowerCase('pt-BR')
    if (!project?.id && seenNormalizedTitles.has(normalizedTitle)) continue
    seenNormalizedTitles.add(normalizedTitle)

    const defaultImagePath = project?.id ? resolveProjectCoverFilePath(project.id) : null
    candidates.push({
      trackId: track.id,
      projectId: project?.id ?? track.projectId ?? null,
      title,
      audioPath,
      durationSec: Number(track.duration.toFixed(3)),
      usageCount: usageCount.get(track.id) ?? 0,
      lastUsedAt: lastUsedAt.get(track.id) ?? null,
      lastCompilationId: lastCompilationId.get(track.id) ?? null,
      usedInPrevious: previousSet.has(track.id),
      defaultImagePath,
      defaultImageUrl: defaultImagePath ? localImageUrl(defaultImagePath) : null,
    })
  }

  return candidates.sort((a, b) => a.usageCount - b.usageCount || a.title.localeCompare(b.title, 'pt-BR'))
}

function syncFlowThumbs(compilation: StoredCompilation): StoredCompilation {
  const state = compilation.releaseState
  if (!state.thumbArts.length || !state.flowProjectId) return compilation
  let changed = false
  const nextArts = state.thumbArts.map((art) => {
    if (art.status === 'held' || !art.flowSceneId || (art.status === 'ready' && isReadableFile(art.filePath))) {
      return art
    }
    const scene = flowVideoRepository.getScene(art.flowSceneId)
    const own = scene && scene.projectId === state.flowProjectId ? scene : null
    const asset = own?.assets.find(
      (a) => a.kind === 'generated_image' && a.approvalStatus !== 'rejected' && isReadableFile(a.filePath),
    )
    const status = resolveRemoteImageStatus(own, Boolean(asset), dispatchingIds.has(compilation.id), true, art.status)
    const nextStatus = status === 'ready' && !asset ? 'uncertain' : status
    if (nextStatus === art.status && art.filePath === asset?.filePath) return art
    changed = true
    const updated: CompilationThumbArt = {
      ...art,
      status: nextStatus,
      filePath: asset?.filePath ?? art.filePath,
    }
    if (nextStatus === 'failed' || nextStatus === 'uncertain') {
      updated.error = own?.errorMessage ?? art.error
    } else {
      delete updated.error
    }
    return updated
  })

  if (!changed) return compilation
  return (
    compilationRepository.update(compilation.id, {
      releaseState: { ...state, thumbArts: nextArts },
    }) ?? compilation
  )
}

function presentCompilation(raw: StoredCompilation): CompilationRecord {
  const synced = syncFlowThumbs(raw)
  const editorProjectExists = Boolean(synced.editorProjectId && editorRepository.getProject(synced.editorProjectId))
  return {
    ...synced,
    tracks: synced.tracks.map((track) => ({
      ...track,
      imageUrl: isReadableFile(track.imagePath) ? localImageUrl(track.imagePath) : null,
    })),
    releaseState: {
      ...synced.releaseState,
      thumbArts: synced.releaseState.thumbArts.map((art) => ({
        ...art,
        previewUrl: isReadableFile(art.filePath)
          ? localImageThumbUrl(art.filePath, 640) ?? localImageUrl(art.filePath)
          : null,
      })),
    },
    selectedThumbUrl: isReadableFile(synced.selectedThumbPath) ? localImageUrl(synced.selectedThumbPath) : null,
    singleImageUrl: isReadableFile(synced.singleImagePath) ? localImageUrl(synced.singleImagePath) : null,
    editorProjectExists,
  }
}

async function withBusy<T>(compilationId: string, stage: BusyEntry['stage'], fn: () => Promise<T>): Promise<T> {
  if (activeBusy) {
    throw new Error('Já existe uma geração de coletânea em andamento. Aguarde terminar.')
  }
  activeBusy = { compilationId, stage }
  try {
    return await fn()
  } finally {
    activeBusy = null
  }
}

function requireCompilation(id: string): StoredCompilation {
  const item = compilationRepository.get(id)
  if (!item) throw new Error('Coletânea não encontrada.')
  return item
}

function resolveDefaultFallbackImage(compilation: StoredCompilation): string | null {
  if (isReadableFile(compilation.singleImagePath)) return compilation.singleImagePath
  if (isReadableFile(compilation.selectedThumbPath)) return compilation.selectedThumbPath
  for (const track of compilation.tracks) {
    if (isReadableFile(track.imagePath)) return track.imagePath
  }
  const refs = resolveArtistReferences(compilation.channelId)
  return refs[0]?.path ?? null
}

function ensureImageDimensions(filePath: string): { width: number; height: number } {
  try {
    const dims = extractBinaryImageDimensions(fs.readFileSync(filePath))
    if (dims.width && dims.height) {
      return { width: dims.width, height: dims.height }
    }
  } catch {
    /* fallback abaixo */
  }
  return { width: 1920, height: 1080 }
}

function normalizeTrackInputs(
  channelId: string,
  tracks: ReadonlyArray<{
    trackId: string
    projectId?: string | null
    title?: string
    audioPath?: string
    durationSec?: number
    imagePath?: string | null
  }>,
): Array<Omit<CompilationTrackItem, 'position' | 'startSec'>> {
  const candidatesById = new Map(
    listCandidatesForChannel(channelId, []).map((candidate) => [candidate.trackId, candidate]),
  )
  const seen = new Set<string>()
  const normalized: Array<Omit<CompilationTrackItem, 'position' | 'startSec'>> = []
  for (const item of tracks) {
    const trackId = String(item.trackId ?? '').trim()
    if (!trackId || seen.has(trackId)) continue
    seen.add(trackId)
    const candidate = candidatesById.get(trackId)
    const audioPath = isReadableFile(item.audioPath) ? item.audioPath : candidate?.audioPath ?? ''
    const durationSec =
      Number.isFinite(Number(item.durationSec)) && Number(item.durationSec) > 0
        ? Number(item.durationSec)
        : candidate?.durationSec ?? 0
    const title = String(item.title ?? '').trim() || candidate?.title || ''
    if (!audioPath || !(durationSec > 0) || !title) continue
    normalized.push({
      trackId,
      projectId: item.projectId !== undefined ? item.projectId : candidate?.projectId ?? null,
      title,
      audioPath,
      durationSec,
      imagePath:
        item.imagePath !== undefined
          ? item.imagePath?.trim() || null
          : candidate?.defaultImagePath ?? null,
    })
  }
  return normalized
}

export function getCompilationWorkspace(channelId?: string | null): CompilationWorkspace {
  const channel = resolveFocusChannel(channelId)
  if (!channel) {
    return {
      focusChannelId: null,
      focusChannelName: null,
      artistLinks: [],
      hasArtistReferences: false,
      candidates: [],
      compilations: [],
      cadence: computeCompilationCadence([]),
      busyCompilationId: activeBusy?.compilationId ?? null,
      busyStage: activeBusy?.stage ?? null,
    }
  }

  const rawCompilations = compilationRepository.listByChannel(channel.id)
  const history = toHistoryEntries(rawCompilations)
  const candidates = listCandidatesForChannel(channel.id, history)
  const videos = channelRepository.listVideos({ channelId: channel.id, excludeStatus: 'publicado' })
  const occupiedDates = new Set(videos.map((v) => v.scheduledDate).filter(Boolean))
  const cadence = computeCompilationCadence(history, { occupiedDates })

  return {
    focusChannelId: channel.id,
    focusChannelName: channel.name,
    artistLinks: channelLinksRepository.get(channel.id),
    hasArtistReferences: resolveArtistReferences(channel.id).length > 0,
    candidates,
    compilations: rawCompilations.map(presentCompilation),
    cadence,
    busyCompilationId: activeBusy?.compilationId ?? null,
    busyStage: activeBusy?.stage ?? null,
  }
}

export function previewCompilationSelection(input: {
  channelId?: string | null
  count?: number
  maxOverlapWithPrevious?: number
  pinnedTrackIds?: string[]
  excludedTrackIds?: string[]
  trackGapSec?: number
  seed?: number
  excludeCompilationId?: string | null
}): CompilationSelectionPlan {
  const channel = resolveFocusChannel(input.channelId)
  if (!channel) {
    throw new Error('Canal Daniel de Jesus não encontrado no Atlas. Cadastre ou selecione o canal primeiro.')
  }
  const all = compilationRepository
    .listByChannel(channel.id)
    .filter((item) => !input.excludeCompilationId || item.id !== input.excludeCompilationId)
  const history = toHistoryEntries(all)
  const candidates = listCandidatesForChannel(channel.id, history)
  return selectCompilationTracks({
    candidates,
    history,
    count: input.count ?? COMPILATION_DEFAULT_TRACK_COUNT,
    maxOverlapWithPrevious: input.maxOverlapWithPrevious ?? COMPILATION_DEFAULT_MAX_OVERLAP,
    pinnedTrackIds: input.pinnedTrackIds,
    excludedTrackIds: input.excludedTrackIds,
    trackGapSec: input.trackGapSec ?? COMPILATION_DEFAULT_TRACK_GAP_SEC,
    seed: input.seed,
  })
}

export function createCompilation(input: {
  channelId?: string | null
  name?: string
  count?: number
  maxOverlapWithPrevious?: number
  visualMode?: CompilationVisualMode
  visualPreset?: CompilationVisualPresetId
  showTrackTitles?: boolean
  trackGapSec?: number
  fadeSec?: number
  tracks?: Array<{
    trackId: string
    projectId?: string | null
    title?: string
    audioPath?: string
    durationSec?: number
    imagePath?: string | null
  }>
  scheduledDate?: string | null
  singleImagePath?: string | null
  notes?: string
}): CompilationRecord {
  const channel = resolveFocusChannel(input.channelId)
  if (!channel) {
    throw new Error('Canal Daniel de Jesus não encontrado no Atlas.')
  }
  const existing = compilationRepository.listByChannel(channel.id)
  const history = toHistoryEntries(existing)
  const videos = channelRepository.listVideos({ channelId: channel.id, excludeStatus: 'publicado' })
  const occupiedDates = new Set(videos.map((v) => v.scheduledDate).filter(Boolean))
  const cadence = computeCompilationCadence(history, { occupiedDates })

  const trackGapSec = input.trackGapSec ?? COMPILATION_DEFAULT_TRACK_GAP_SEC
  const fadeSec = input.fadeSec ?? COMPILATION_DEFAULT_FADE_SEC

  let chosenTracks: Array<Omit<CompilationTrackItem, 'position' | 'startSec'>>
  if (input.tracks?.length) {
    chosenTracks = normalizeTrackInputs(channel.id, input.tracks)
  } else {
    const plan = previewCompilationSelection({
      channelId: channel.id,
      count: input.count ?? COMPILATION_DEFAULT_TRACK_COUNT,
      maxOverlapWithPrevious: input.maxOverlapWithPrevious ?? COMPILATION_DEFAULT_MAX_OVERLAP,
      trackGapSec,
    })
    chosenTracks = plan.tracks
  }

  if (chosenTracks.length === 0) {
    throw new Error('Nenhuma música com áudio válido encontrada para este cantor.')
  }

  const computed = computeCompilationTrackTimestamps(chosenTracks, trackGapSec)
  const number = existing.length + 1
  const visualMode = input.visualMode ?? cadence.recommendedVisualMode
  const defaultTitle = input.name?.trim() || `Coletânea ${channel.name} #${number} (${computed.tracks.length} Músicas)`
  const links = channelLinksRepository.get(channel.id)
  const defaultDescription = composeCompilationDescription({
    hook: `Seleção especial com ${computed.tracks.length} músicas de ${channel.name} para ouvir em sequência.`,
    tracks: computed.tracks,
    totalDurationSec: computed.totalDurationSec,
    artistName: channel.name,
    links,
  })

  const refs = resolveArtistReferences(channel.id)
  const initialSingleImage =
    isReadableFile(input.singleImagePath)
      ? input.singleImagePath
      : computed.tracks.find((t) => isReadableFile(t.imagePath))?.imagePath ?? refs[0]?.path ?? null

  const created = compilationRepository.create({
    channelId: channel.id,
    name: defaultTitle,
    status: 'draft',
    visualMode,
    visualPreset: input.visualPreset ?? 'cinema_breathing',
    showTrackTitles: input.showTrackTitles !== false,
    trackGapSec,
    fadeSec,
    tracks: chosenTracks,
    selectedTitle: defaultTitle,
    description: defaultDescription,
    scheduledDate: input.scheduledDate?.trim() || cadence.nextDueDate,
    singleImagePath: initialSingleImage,
    notes: input.notes ?? '',
  })
  return presentCompilation(created)
}

export function updateCompilation(
  id: string,
  patch: Partial<{
    name: string
    status: CompilationStatus
    visualMode: CompilationVisualMode
    visualPreset: CompilationVisualPresetId
    showTrackTitles: boolean
    trackGapSec: number
    fadeSec: number
    tracks: Array<{
      trackId: string
      projectId?: string | null
      title?: string
      audioPath?: string
      durationSec?: number
      imagePath?: string | null
    }>
    selectedTitle: string
    description: string
    hashtags: string
    tags: string
    scheduledDate: string | null
    notes: string
    singleImagePath: string | null
    selectedThumbPath: string | null
    rebuildDescriptionChapters: boolean
  }>,
): CompilationRecord {
  const current = requireCompilation(id)
  const nextTracks = patch.tracks ? normalizeTrackInputs(current.channelId, patch.tracks) : current.tracks
  const nextGap = patch.trackGapSec ?? current.trackGapSec
  const computed = computeCompilationTrackTimestamps(nextTracks, nextGap)

  let nextDescription = patch.description
  if (patch.rebuildDescriptionChapters) {
    const channel = channelRepository.get(current.channelId)
    const links = channelLinksRepository.get(current.channelId)
    nextDescription = composeCompilationDescription({
      hook:
        current.releaseState.hook ||
        `Seleção especial com ${computed.tracks.length} músicas de ${channel?.name || current.channelName} para ouvir em sequência.`,
      about: current.releaseState.about,
      invite: current.releaseState.invite,
      hashtags: current.releaseState.hashtags,
      tracks: computed.tracks,
      totalDurationSec: computed.totalDurationSec,
      artistName: channel?.name || current.channelName,
      links,
    })
  }

  const updated = compilationRepository.update(id, {
    ...(patch.name !== undefined ? { name: patch.name } : {}),
    ...(patch.status !== undefined ? { status: patch.status } : {}),
    ...(patch.visualMode !== undefined ? { visualMode: patch.visualMode } : {}),
    ...(patch.visualPreset !== undefined ? { visualPreset: patch.visualPreset } : {}),
    ...(patch.showTrackTitles !== undefined ? { showTrackTitles: patch.showTrackTitles } : {}),
    ...(patch.trackGapSec !== undefined ? { trackGapSec: patch.trackGapSec } : {}),
    ...(patch.fadeSec !== undefined ? { fadeSec: patch.fadeSec } : {}),
    ...(patch.tracks !== undefined ? { tracks: nextTracks } : {}),
    ...(patch.selectedTitle !== undefined ? { selectedTitle: patch.selectedTitle } : {}),
    ...(nextDescription !== undefined ? { description: nextDescription } : {}),
    ...(patch.hashtags !== undefined ? { hashtags: patch.hashtags } : {}),
    ...(patch.tags !== undefined ? { tags: patch.tags } : {}),
    ...(patch.scheduledDate !== undefined ? { scheduledDate: patch.scheduledDate } : {}),
    ...(patch.notes !== undefined ? { notes: patch.notes } : {}),
    ...(patch.singleImagePath !== undefined ? { singleImagePath: patch.singleImagePath } : {}),
    ...(patch.selectedThumbPath !== undefined ? { selectedThumbPath: patch.selectedThumbPath } : {}),
  })
  if (!updated) throw new Error('Coletânea não encontrada.')
  return presentCompilation(updated)
}

export function deleteCompilation(id: string): boolean {
  const current = compilationRepository.get(id)
  if (!current) return false
  const removed = compilationRepository.remove(id)
  if (removed) {
    try {
      const dir = path.join(getUserDataPath(), 'compilations', id)
      if (fs.existsSync(dir)) {
        fs.rmSync(dir, { recursive: true, force: true })
      }
    } catch (error) {
      logger.warn('compilations.cleanup_dir_failed', { id, error: errorText(error) })
    }
  }
  return removed
}

function collectRecentChannelTitles(channelId: string, excludeCompilationId: string): string[] {
  const fromVideos = channelRepository.listRecentTitles(channelId, { limit: 15 })
  const fromCompilations = compilationRepository
    .listByChannel(channelId)
    .filter((c) => c.id !== excludeCompilationId)
    .map((c) => (c.selectedTitle || c.name).trim())
    .filter(Boolean)
  return [...new Set([...fromCompilations, ...fromVideos])].slice(0, 22)
}

function collectRecentChannelDescriptions(channelId: string, excludeCompilationId: string): string[] {
  const fromVideos = channelRepository.listRecentDescriptions(channelId, { limit: 6 })
  const fromCompilations = compilationRepository
    .listByChannel(channelId)
    .filter((c) => c.id !== excludeCompilationId)
    .map((c) => extractDescriptionEditorialSnippet(c.description))
    .filter(Boolean)
  return [...new Set([...fromCompilations, ...fromVideos.map(extractDescriptionEditorialSnippet).filter(Boolean)])].slice(0, 8)
}

export async function generateCompilationTexts(
  id: string,
  deps: NeuralChatRuntimeDeps,
  options: { provider?: AtlasAiProviderId | null } = {},
): Promise<CompilationRecord> {
  return withBusy(id, 'texts', async () => {
    const compilation = requireCompilation(id)
    if (!compilation.tracks.length) {
      throw new Error('Adicione ao menos uma música antes de gerar título e descrição.')
    }
    const channel = channelRepository.get(compilation.channelId)
    const artistName = channel?.name || compilation.channelName || 'Daniel de Jesus'
    const links = channelLinksRepository.get(compilation.channelId)
    const memories = await neuralReleaseMemories(
      compilation.tracks[0]?.projectId ?? compilation.id,
      `títulos e descrições de coletâneas musicais para ${artistName}`,
    )

    const rejectedTitles = [
      ...new Set([
        ...compilation.releaseState.titles.map((t) => t.title),
        ...compilation.releaseState.rejectedTitles,
      ]),
    ].slice(0, 25)

    const currentSnippet = extractDescriptionEditorialSnippet(
      [compilation.releaseState.hook, compilation.releaseState.about].filter(Boolean).join('\n\n'),
    )
    const rejectedDescriptions = [
      ...new Set([currentSnippet, ...compilation.releaseState.rejectedDescriptions].filter(Boolean)),
    ].slice(0, 8)

    const prompt = buildCompilationTextsPrompt({
      artistName,
      channelDescription: channel?.description ?? '',
      tracks: compilation.tracks,
      totalDurationSec: compilation.totalDurationSec,
      recentTitles: collectRecentChannelTitles(compilation.channelId, compilation.id),
      recentDescriptions: collectRecentChannelDescriptions(compilation.channelId, compilation.id),
      rejectedTitles,
      rejectedDescriptions,
      neuralBlock: memories.block,
    })

    const { data, provider } = await runReleaseAi(deps, {
      name: 'compilation-texts',
      schema: COMPILATION_TEXTS_SCHEMA,
      prompt,
      ...(options.provider ? { provider: options.provider } : {}),
    })

    const rawTitles = Array.isArray(data.titles) ? data.titles : []
    const titles = rawTitles
      .flatMap((entry) => {
        if (!entry || typeof entry !== 'object') return []
        const item = entry as Record<string, unknown>
        const title = String(item.title ?? '').replace(/\s+/g, ' ').trim().slice(0, 120)
        if (!title) return []
        return [
          {
            title,
            angle: String(item.angle ?? '').replace(/\s+/g, ' ').trim().slice(0, 60) || 'Coletânea',
            reason: String(item.reason ?? '').replace(/\s+/g, ' ').trim().slice(0, 220),
          },
        ]
      })
      .slice(0, 6)

    if (!titles.length) {
      throw new Error('A IA não retornou títulos válidos. Tente novamente.')
    }

    const hook = String(data.hook ?? '').trim().slice(0, 320)
    const about = String(data.about ?? '').trim().slice(0, 2400)
    const invite = String(data.invite ?? '').trim().slice(0, 220)
    const hashtags = (Array.isArray(data.hashtags) ? data.hashtags : [])
      .map((tag) => String(tag ?? '').replace(/^#+/, '').replace(/\s+/g, '').trim())
      .filter(Boolean)
      .slice(0, 6)
    const tags = (Array.isArray(data.tags) ? data.tags : [])
      .map((tag) => String(tag ?? '').replace(/\s+/g, ' ').trim())
      .filter(Boolean)
      .slice(0, 20)

    const composedDescription = composeCompilationDescription({
      hook,
      about,
      invite,
      hashtags,
      tracks: compilation.tracks,
      totalDurationSec: compilation.totalDurationSec,
      artistName,
      links,
    })

    const nextReleaseState = {
      ...compilation.releaseState,
      titles,
      hook,
      about,
      invite,
      hashtags,
      tags,
      provider,
      generatedAt: new Date().toISOString(),
      rejectedTitles,
      rejectedDescriptions,
    }

    const updated = compilationRepository.update(id, {
      selectedTitle: titles[0]!.title,
      name: titles[0]!.title,
      description: composedDescription,
      hashtags: hashtags.map((h) => `#${h}`).join(' '),
      tags: tags.join(', '),
      releaseState: nextReleaseState,
    })
    return presentCompilation(updated!)
  })
}

function ensureCompilationFlowBatch(compilation: StoredCompilation): { flowProjectId: string; flowBatchId: string } {
  const state = { ...compilation.releaseState }
  if (!state.flowProjectId || !projectRepository.get(state.flowProjectId)) {
    const folder = compilationDir(compilation.id)
    state.flowProjectId = projectRepository.create({
      name: `Coletânea · ${compilation.name}`,
      projectType: 'music',
      workspace: 'flow',
      projectFolderPath: folder,
    }).id
    state.flowBatchId = null
    compilationRepository.update(compilation.id, { releaseState: state })
  }
  if (!state.flowBatchId || !flowVideoRepository.getBatch(state.flowBatchId)) {
    state.flowBatchId = flowVideoQueueService.createBatch({
      projectId: state.flowProjectId,
      title: 'Thumbs da coletânea',
      mode: 'image_only',
      approvalPolicy: 'manual',
      batchWaitPolicy: 'continue_others',
      concurrency: 3,
      flowProjectMode: 'create_new',
      flowProjectTitle: `Coletânea · ${compilation.name.slice(0, 48)} · ${compilation.id.slice(0, 8)}`,
    }).id
    compilationRepository.update(compilation.id, { releaseState: state })
  }
  return { flowProjectId: state.flowProjectId, flowBatchId: state.flowBatchId }
}

async function dispatchCompilationThumbs(compilationId: string, targetArtIds: string[]): Promise<void> {
  if (!targetArtIds.length) return
  dispatchingIds.add(compilationId)
  try {
    const current = requireCompilation(compilationId)
    const { flowProjectId, flowBatchId } = ensureCompilationFlowBatch(current)
    const refs = resolveArtistReferences(current.channelId)
    const channel = channelRepository.get(current.channelId)
    const artistName = channel?.name || current.channelName || 'Daniel de Jesus'
    const refIds = refs.map(
      (r) =>
        flowImagesRegistry.registerImage({
          projectId: flowProjectId,
          localPath: r.path,
          name: r.name,
          type: r.type,
          origin: 'project_folder',
          approvalStatus: 'approved',
          reusable: true,
          uploadRightsConsented: true,
        }).id,
    )

    const latest = requireCompilation(compilationId)
    const arts = [...latest.releaseState.thumbArts]
    const createdSceneIds: string[] = []
    try {
      for (const art of arts) {
        if (!targetArtIds.includes(art.id)) continue
        const before = new Set(flowVideoRepository.getBatch(flowBatchId)?.scenes.map((s) => s.id))
        const scene = flowVideoQueueService
          .addScene(flowBatchId, {
            mode: 'image_only',
            surface: 'images',
            imagePrompt: buildCompilationThumbFlowPrompt(art, artistName),
            videoPrompt: '',
            refOverrides: { selectionMode: 'exact', includeIds: [...new Set(refIds)], excludeIds: [] },
            settings: { aspectRatio: '16:9', imageVariants: 1 },
          })
          ?.scenes.find((s) => !before.has(s.id))
        if (!scene) throw new Error('Falha ao reservar a thumbnail no Google Flow.')
        art.flowSceneId = scene.id
        art.status = 'queued'
        delete art.error
        delete art.filePath
        createdSceneIds.push(scene.id)
        compilationRepository.update(compilationId, {
          releaseState: { ...latest.releaseState, flowProjectId, flowBatchId, thumbArts: arts },
        })
      }
      await flowVideoQueueService.startBatch(flowBatchId, {
        onlySceneIds: createdSceneIds,
        confirmedPaidRun: true,
        bulk: createdSceneIds.length > 1,
      })
    } catch (error) {
      for (const art of arts) {
        if (!targetArtIds.includes(art.id)) continue
        const scene =
          art.flowSceneId && createdSceneIds.includes(art.flowSceneId)
            ? flowVideoRepository.getScene(art.flowSceneId)
            : null
        const sent = scene && scene.status !== 'failed' && !(scene.status === 'draft' && !scene.jobs.length)
        art.status = sent ? 'uncertain' : 'failed'
        art.error = errorText(error)
      }
      compilationRepository.update(compilationId, {
        releaseState: { ...latest.releaseState, flowProjectId, flowBatchId, thumbArts: arts },
      })
      throw error
    }
  } finally {
    dispatchingIds.delete(compilationId)
  }
}

export async function generateCompilationThumbs(
  id: string,
  request: { retryArtId?: string; provider?: AtlasAiProviderId | null; confirmedPaidRun: boolean; uploadConsent: boolean },
  deps: NeuralChatRuntimeDeps,
): Promise<CompilationRecord> {
  return withBusy(id, 'thumbs', async () => {
    if (request?.confirmedPaidRun !== true) {
      throw new Error('Confirme a geração no Google Flow antes de continuar.')
    }
    if (request?.uploadConsent !== true) {
      throw new Error('Confirme o direito de uso das referências do artista.')
    }

    const compilation = syncFlowThumbs(requireCompilation(id))
    const refs = resolveArtistReferences(compilation.channelId)
    if (!refs.length) {
      throw new Error('Este cantor ainda não tem foto ou ficha oficial cadastrada. Cadastre uma imagem em Identidade do Artista ou Canais.')
    }

    if (request.retryArtId) {
      const existing = compilation.releaseState.thumbArts.find((a) => a.id === request.retryArtId)
      if (!existing) throw new Error('Thumbnail não encontrada.')
      if (isReleaseArtActive(existing.status) || existing.status === 'uncertain') {
        throw new Error('Esta imagem ainda pode estar em geração no Flow. Confira antes de reenviar.')
      }
      const nextArts = [...compilation.releaseState.thumbArts]
      const idx = nextArts.findIndex((a) => a.id === existing.id)
      let targetId = existing.id
      if (existing.status === 'ready') {
        const clone: CompilationThumbArt = {
          ...existing,
          id: randomUUID(),
          flowSceneId: null,
          status: 'failed',
          filePath: undefined,
          createdAt: new Date().toISOString(),
        }
        nextArts.splice(idx + 1, 0, clone)
        targetId = clone.id
      }
      compilationRepository.update(id, {
        releaseState: { ...compilation.releaseState, thumbArts: nextArts },
      })
      await dispatchCompilationThumbs(id, [targetId])
      return presentCompilation(requireCompilation(id))
    }

    if (compilation.releaseState.thumbArts.some((a) => isReleaseArtActive(a.status) || a.status === 'uncertain')) {
      throw new Error('Já existem thumbnails desta coletânea em geração no Flow.')
    }

    const channel = channelRepository.get(compilation.channelId)
    const artistName = channel?.name || compilation.channelName || 'Daniel de Jesus'
    const cast = readArtistCastForChannel(compilation.channelId)
    const artistNotes = [cast?.immutableTraits, cast?.distinctiveMarks, cast?.wardrobeNotes].filter(Boolean).join('\n')

    const usedDirections = compilationRepository
      .listByChannel(compilation.channelId)
      .flatMap((c) => c.releaseState.thumbArts)
      .map((a) => `${a.concept} | paleta: ${a.palette} | letreiro: ${a.lettering}`.slice(0, 320))
      .slice(0, 15)

    const recentThumbsRows = getDb()
      .prepare(
        "SELECT thumbnail_path FROM channel_videos WHERE channel_id = ? AND COALESCE(publication_kind,'video') <> 'short' AND thumbnail_path <> '' ORDER BY scheduled_date DESC LIMIT 12",
      )
      .all(compilation.channelId) as Array<{ thumbnail_path: string }>
    const recentThumbs = recentThumbsRows.map((r) => r.thumbnail_path).filter(isReadableFile).slice(0, 6)

    const localPrompts = quickPromptRepository.list()
    const tabs = quickPromptRepository.listTabs()
    const shared = (await sharedPromptService.listShared().catch(() => null))?.items ?? []
    const master = findThumbnailLibraryPrompt(localPrompts, tabs, shared)?.text ?? ''

    const title = compilation.selectedTitle || compilation.name
    const prompt = buildCompilationThumbsPrompt({
      artistName,
      compilationTitle: title,
      tracks: compilation.tracks,
      totalDurationSec: compilation.totalDurationSec,
      artistNotes,
      usedDirections,
      hasRecentThumbs: recentThumbs.length > 0,
      masterPrompt: master,
    })

    const { data } = await runReleaseAi(deps, {
      name: 'compilation-thumbs',
      schema: COMPILATION_THUMBS_SCHEMA,
      images: recentThumbs,
      prompt,
      ...(request.provider ? { provider: request.provider } : {}),
    })

    const rawList = Array.isArray(data.thumbnails) ? data.thumbnails : []
    const createdAt = new Date().toISOString()
    const fresh: CompilationThumbArt[] = rawList
      .flatMap((entry) => {
        if (!entry || typeof entry !== 'object') return []
        const item = entry as Record<string, unknown>
        const imagePrompt = String(item.prompt ?? '').trim()
        if (!imagePrompt) return []
        const lettering = String(item.lettering ?? '').replace(/\s+/g, ' ').trim().slice(0, 50)
        return [
          {
            id: randomUUID(),
            concept: String(item.concept ?? '').trim().slice(0, 200) || 'Proposta visual para coletânea',
            lettering,
            typography: String(item.typography ?? '').trim().slice(0, 200),
            palette: String(item.palette ?? '').trim().slice(0, 160),
            prompt: imagePrompt,
            flowSceneId: null,
            status: 'failed' as const,
            createdAt,
          },
        ]
      })
      .slice(0, 3)

    if (!fresh.length) {
      throw new Error('A IA não gerou direções válidas de thumbnail. Tente novamente.')
    }

    const latest = requireCompilation(id)
    const nextArts = [...fresh, ...latest.releaseState.thumbArts.filter((a) => a.status === 'ready')].slice(0, 24)
    compilationRepository.update(id, {
      releaseState: { ...latest.releaseState, thumbArts: nextArts },
    })

    await dispatchCompilationThumbs(
      id,
      fresh.map((a) => a.id),
    )

    return presentCompilation(requireCompilation(id))
  })
}

export async function applyCompilationThumb(
  id: string,
  artId: string,
  options: { alsoUseAsSingleImage?: boolean } = {},
): Promise<CompilationRecord> {
  const compilation = syncFlowThumbs(requireCompilation(id))
  const art = compilation.releaseState.thumbArts.find((a) => a.id === artId)
  if (!art || !isReadableFile(art.filePath)) {
    throw new Error('A imagem desta thumbnail ainda não está disponível.')
  }

  const destDir = compilationDir(id)
  const stem = sanitizeWindowsFolderName(compilation.selectedTitle || compilation.name || 'coletanea').slice(0, 60)
  const thumbFile = path.join(destDir, `${stem}-thumb-${Date.now()}.jpg`)
  const { width, height, maxBytes } = RELEASE_ART_SIZE.thumbnail

  for (const quality of ['2', '4', '7', '12']) {
    await runFfmpeg([
      '-y',
      '-i',
      art.filePath,
      '-frames:v',
      '1',
      '-vf',
      `scale=${width}:${height}:force_original_aspect_ratio=increase:flags=lanczos,crop=${width}:${height}`,
      '-q:v',
      quality,
      thumbFile,
    ])
    if (fs.statSync(thumbFile).size <= maxBytes) break
  }

  let singleImagePath = compilation.singleImagePath
  if (options.alsoUseAsSingleImage) {
    const bgFile = path.join(destDir, `${stem}-bg-${Date.now()}.jpg`)
    await runFfmpeg([
      '-y',
      '-i',
      art.filePath,
      '-frames:v',
      '1',
      '-vf',
      'scale=1920:1080:force_original_aspect_ratio=increase:flags=lanczos,crop=1920:1080',
      '-q:v',
      '2',
      bgFile,
    ])
    singleImagePath = bgFile
  }

  const updated = compilationRepository.update(id, {
    selectedThumbPath: thumbFile,
    singleImagePath,
  })
  return presentCompilation(updated!)
}

export function importCompilationImage(
  id: string,
  input: { target: 'thumb' | 'single_image' | 'track_image'; filePath: string; trackId?: string },
): CompilationRecord {
  const compilation = requireCompilation(id)
  const resolved = path.resolve(input.filePath)
  if (!isReadableFile(resolved) || !IMAGE_EXT_REGEX.test(resolved)) {
    throw new Error('Selecione uma imagem válida (PNG, JPG, WebP ou GIF).')
  }
  const size = fs.statSync(resolved).size
  if (size > MAX_LOCAL_IMAGE_BYTES) {
    throw new Error('A imagem excede o limite de 50 MB.')
  }

  const ext = path.extname(resolved).toLowerCase()
  const destDir = compilationDir(id)
  const dest = path.join(destDir, `${input.target}-${Date.now()}-${randomUUID().slice(0, 6)}${ext}`)
  fs.copyFileSync(resolved, dest)

  if (input.target === 'thumb') {
    const updated = compilationRepository.update(id, { selectedThumbPath: dest })
    return presentCompilation(updated!)
  }
  if (input.target === 'single_image') {
    const updated = compilationRepository.update(id, { singleImagePath: dest })
    return presentCompilation(updated!)
  }

  const trackId = input.trackId?.trim()
  if (!trackId) throw new Error('Informe qual música receberá esta imagem.')
  const nextTracks = compilation.tracks.map((track) =>
    track.trackId === trackId ? { ...track, imagePath: dest } : track,
  )
  const updated = compilationRepository.update(id, { tracks: nextTracks })
  return presentCompilation(updated!)
}

export async function buildCompilationEditorProject(
  id: string,
  options: { recreate?: boolean } = {},
): Promise<{ compilation: CompilationRecord; editorProjectId: string }> {
  return withBusy(id, 'editor', async () => {
    const compilation = requireCompilation(id)
    if (!compilation.tracks.length) {
      throw new Error('Selecione ao menos uma música antes de montar no Editor.')
    }

    if (
      !options.recreate &&
      compilation.editorProjectId &&
      editorRepository.getProject(compilation.editorProjectId)
    ) {
      return {
        compilation: presentCompilation(compilation),
        editorProjectId: compilation.editorProjectId,
      }
    }

    const fallbackImage = resolveDefaultFallbackImage(compilation)
    if (compilation.visualMode === 'single_image' && !fallbackImage) {
      throw new Error('Escolha ou gere uma imagem fixa antes de montar o projeto no Editor.')
    }

    if (compilation.visualMode === 'per_track_image') {
      const missingAll = compilation.tracks.every((t) => !isReadableFile(t.imagePath)) && !fallbackImage
      if (missingAll) {
        throw new Error('Nenhuma música possui imagem disponível. Importe ou gere ao menos uma imagem antes de montar no Editor.')
      }
    }

    const projectName = (compilation.selectedTitle || compilation.name || 'Coletânea').trim()
    const editorProject = editorRepository.createProject({
      name: projectName,
      aspect: '16:9',
      channelId: compilation.channelId,
    })

    const createdAssetIds: string[] = []
    const ensureAsset = (input: {
      kind: 'audio' | 'image'
      name: string
      sourcePath: string
      duration: number
      width: number
      height: number
    }) => {
      const resolved = path.resolve(input.sourcePath)
      const existing = editorRepository.findAssetBySource(editorProject.id, resolved)
      if (existing) return existing
      const created = editorRepository.createAsset({
        projectId: editorProject.id,
        kind: input.kind,
        origin: 'file',
        name: input.name,
        sourcePath: resolved,
        duration: input.duration,
        width: input.width,
        height: input.height,
        fps: 0,
        hasAudio: input.kind === 'audio',
      })
      createdAssetIds.push(created.id)
      return created
    }

    const timeline = createEmptyTimeline('16:9')
    const videoTrack = timeline.tracks.find((t) => t.kind === 'video') ?? makeTrack('video', 'Vídeo 1')
    const audioTrack = timeline.tracks.find((t) => t.kind === 'audio') ?? makeTrack('audio', 'Áudio 1')
    if (!timeline.tracks.includes(videoTrack)) timeline.tracks.unshift(videoTrack)
    if (!timeline.tracks.includes(audioTrack)) timeline.tracks.push(audioTrack)

    const textTrack = compilation.showTrackTitles ? makeTrack('text', 'Texto 1') : null
    if (textTrack) timeline.tracks.push(textTrack)

    const preset = getCompilationVisualPreset(compilation.visualPreset)
    const clipEffects = preset.effectIds.map((effectId) => ({ id: effectId, intensity: 1 }))
    const fadeSec = Math.max(0, Math.min(4, compilation.fadeSec))
    const clips: EditorClip[] = []

    const computed = computeCompilationTrackTimestamps(compilation.tracks, compilation.trackGapSec)
    const totalDuration = Math.max(1, computed.totalDurationSec)
    const channel = channelRepository.get(compilation.channelId)
    const artistName = channel?.name || compilation.channelName || 'Daniel de Jesus'

    // 1. Sequenciar todos os áudios em Áudio 1
    for (const track of computed.tracks) {
      if (!isReadableFile(track.audioPath)) {
        throw new Error(`Áudio não encontrado no disco para "${track.title}".`)
      }
      const audioAsset = ensureAsset({
        kind: 'audio',
        name: track.title,
        sourcePath: track.audioPath,
        duration: track.durationSec,
        width: 0,
        height: 0,
      })
      const effectiveFade = Math.min(fadeSec, Math.max(0, track.durationSec / 4))
      clips.push({
        id: createEditorId(),
        assetId: audioAsset.id,
        trackId: audioTrack.id,
        start: track.startSec,
        inPoint: 0,
        outPoint: track.durationSec,
        sourceDuration: track.durationSec,
        volume: 1,
        muted: false,
        fit: 'cover',
        scale: 1,
        opacity: 1,
        fadeIn: effectiveFade,
        fadeOut: effectiveFade,
        effects: [],
        animation: { ...EDITOR_DEFAULT_CLIP_ANIMATION },
        role: 'media',
        effectId: null,
        text: null,
      })
    }

    // 2. Montar faixa de vídeo: imagem única ou uma imagem por música
    if (compilation.visualMode === 'single_image') {
      const dims = ensureImageDimensions(fallbackImage!)
      const imageAsset = ensureAsset({
        kind: 'image',
        name: path.basename(fallbackImage!),
        sourcePath: fallbackImage!,
        duration: 0,
        width: dims.width,
        height: dims.height,
      })
      clips.push({
        id: createEditorId(),
        assetId: imageAsset.id,
        trackId: videoTrack.id,
        start: 0,
        inPoint: 0,
        outPoint: totalDuration,
        sourceDuration: null,
        volume: 1,
        muted: false,
        fit: 'cover',
        scale: 1,
        opacity: 1,
        fadeIn: Math.min(1.2, totalDuration / 4),
        fadeOut: Math.min(1.6, totalDuration / 4),
        effects: clipEffects,
        colorGrade: preset.colorGrade,
        animation: { ...EDITOR_DEFAULT_CLIP_ANIMATION },
        role: 'media',
        effectId: null,
        text: null,
      })
    } else {
      for (let i = 0; i < computed.tracks.length; i += 1) {
        const track = computed.tracks[i]!
        const nextTrack = computed.tracks[i + 1]
        const imagePath = isReadableFile(track.imagePath) ? track.imagePath : fallbackImage!
        const dims = ensureImageDimensions(imagePath)
        const imageAsset = ensureAsset({
          kind: 'image',
          name: `${String(i + 1).padStart(2, '0')} · ${track.title}`,
          sourcePath: imagePath,
          duration: 0,
          width: dims.width,
          height: dims.height,
        })
        const segmentEnd = nextTrack ? nextTrack.startSec : totalDuration
        const segmentDuration = Math.max(0.5, Number((segmentEnd - track.startSec).toFixed(3)))
        clips.push({
          id: createEditorId(),
          assetId: imageAsset.id,
          trackId: videoTrack.id,
          start: track.startSec,
          inPoint: 0,
          outPoint: segmentDuration,
          sourceDuration: null,
          volume: 1,
          muted: false,
          fit: 'cover',
          scale: 1,
          opacity: 1,
          fadeIn: i === 0 ? Math.min(1.2, segmentDuration / 4) : 0,
          fadeOut: i === computed.tracks.length - 1 ? Math.min(1.6, segmentDuration / 4) : 0,
          effects: clipEffects,
          colorGrade: preset.colorGrade,
          animation: { ...EDITOR_DEFAULT_CLIP_ANIMATION },
          transitionOut:
            i < computed.tracks.length - 1
              ? { id: preset.transitionId, duration: preset.transitionDuration }
              : null,
          role: 'media',
          effectId: null,
          text: null,
        })
      }
    }

    // 3. Letreiro discreto indicando qual música está tocando (opcional e 100% editável no Editor)
    if (textTrack) {
      for (let i = 0; i < computed.tracks.length; i += 1) {
        const track = computed.tracks[i]!
        const labelDuration = Math.min(8, Math.max(3, track.durationSec - 1.5))
        if (labelDuration < 2) continue
        const labelStart = Number((track.startSec + Math.min(0.8, track.durationSec * 0.1)).toFixed(3))
        clips.push({
          id: createEditorId(),
          assetId: textAssetId('lt-soft'),
          trackId: textTrack.id,
          start: labelStart,
          inPoint: 0,
          outPoint: Number(labelDuration.toFixed(3)),
          sourceDuration: null,
          volume: 1,
          muted: false,
          fit: 'cover',
          scale: 1,
          opacity: 1,
          fadeIn: 0,
          fadeOut: 0,
          effects: [],
          animation: {
            inId: 'in-fade',
            outId: 'out-fade',
            comboId: null,
            inDuration: 0.7,
            outDuration: 0.7,
          },
          role: 'text',
          effectId: null,
          text: {
            templateId: 'lt-soft',
            title: `${String(i + 1).padStart(2, '0')} · ${track.title}`,
            subtitle: artistName,
            motionId: null,
            xPercent: 8,
            yPercent: 84,
            align: 'left',
            titleStyle: null,
            subtitleStyle: null,
            showPlate: true,
          },
        })
      }
    }

    const normalizedTimeline = normalizeTimeline({ ...timeline, clips }, '16:9')
    editorRepository.updateProject(editorProject.id, {
      name: projectName,
      timeline: normalizedTimeline,
    })

    if (process.env.VITEST !== 'true') {
      for (const assetId of createdAssetIds) {
        try {
          enqueueAssetProcessing(assetId)
        } catch {
          /* processamento de waveform/capa é oportunista */
        }
      }
    }

    const nextStatus: CompilationStatus = compilation.status === 'draft' ? 'ready' : compilation.status
    const updated = compilationRepository.update(id, {
      editorProjectId: editorProject.id,
      status: nextStatus,
    })

    return {
      compilation: presentCompilation(updated!),
      editorProjectId: editorProject.id,
    }
  })
}

export function scheduleCompilationInCalendar(
  id: string,
  input: { scheduledDate: string; status?: ChannelVideoStatus },
): CompilationRecord {
  const compilation = requireCompilation(id)
  const scheduledDate = input.scheduledDate.trim()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(scheduledDate)) {
    throw new Error('Informe uma data válida no formato AAAA-MM-DD.')
  }
  const title = (compilation.selectedTitle || compilation.name).trim()
  if (!title) {
    throw new Error('Defina um título para a coletânea antes de agendar.')
  }
  const videoStatus: ChannelVideoStatus = input.status ?? 'agendando'

  let thumbnailPath = ''
  if (isReadableFile(compilation.selectedThumbPath)) {
    try {
      thumbnailPath = importChannelImage(
        compilation.selectedThumbPath,
        compilation.channelId,
        `coletanea-${compilation.id.slice(0, 8)}`,
      )
    } catch {
      thumbnailPath = compilation.selectedThumbPath
    }
  }

  let scheduledVideoId = compilation.scheduledVideoId
  const existingVideo = scheduledVideoId ? channelRepository.getVideo(scheduledVideoId) : null
  if (existingVideo) {
    channelRepository.updateVideo(existingVideo.id, {
      title,
      description: compilation.description,
      scheduledDate,
      status: videoStatus,
      ...(thumbnailPath ? { thumbnailPath } : {}),
    })
  } else {
    const createdVideo = channelRepository.createVideo({
      channelId: compilation.channelId,
      title,
      description: compilation.description,
      thumbnailPath,
      scheduledDate,
      status: videoStatus,
      publicationKind: 'video',
    })
    scheduledVideoId = createdVideo.id
  }

  const nextStatus: CompilationStatus = videoStatus === 'publicado' ? 'published' : 'scheduled'
  const updated = compilationRepository.update(id, {
    scheduledVideoId,
    scheduledDate,
    status: nextStatus,
  })
  return presentCompilation(updated!)
}

export function clearCompilationTestTempState(): void {
  activeBusy = null
  dispatchingIds.clear()
}

export function getCompilationExportDir(id: string): string {
  const compilation = requireCompilation(id)
  const channel = channelRepository.get(compilation.channelId)
  if (channel?.folderPath && fs.existsSync(channel.folderPath)) {
    const target = path.join(channel.folderPath, 'Coletâneas')
    fs.mkdirSync(target, { recursive: true })
    return target
  }
  return path.join(os.homedir(), 'Videos')
}
