/**
 * Implementação modular das ferramentas MCP do Atlas Agent Workspace (Gates G2, G3 e G4):
 * - G2 (Contexto integral sob demanda sem truncamento silencioso):
 *   `get_production_context_manifest`, `get_editorial_reservations`,
 *   `get_storyboard_and_assets`, `get_full_lyrics_and_captions`, `get_timeline` paginado.
 * - G3 (Snapshots imutáveis e rollback/undo auditável):
 *   `timeline_list_snapshots`, `timeline_rollback`.
 * - G4 (Visão real via blocos MCP `{ type: 'image' }` e renderização de prévia por intervalo arbitrário):
 *   `extract_frames`, `create_contact_sheet`, `render_timeline_proxy`, `inspect_render`.
 */

import { auditProjectUniqueness } from '../editor/videoUniquenessSource'
import { getCinematicAttributions } from '../editor/cinematicDelivery'
import { bookendMasterDuration, resolveArtisticMetadata } from '../../../shared/creativeEngine/cinematicBookends'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import {
  TimelineRollbackInputSchema,
  clampTimelineToolReason,
  type McpImageContentBlock,
  type ToolResultEnvelope,
} from '../../../shared/aiStudio/contracts'
import {
  clipEnd,
  isPlaceholderClip,
  normalizeTimeline,
  timelineDuration,
} from '../../../shared/editor/timelineOps'
import type { EditorClip, EditorProject, EditorTimeline } from '../../../shared/editor/types'
import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { editorRepository } from '../../repositories/editorRepository'
import { musicRepository } from '../../repositories/musicRepository'
import { projectRepository } from '../../repositories/projectRepository'
import { getEditorRoot } from '../../paths'
import { runFfmpegResult } from '../audio/ffmpeg'
import { exportEditorProject } from '../editor/editorExport'
import { resolveAudiovisualFormat, type AudiovisualFormatContext } from '../../../shared/creativeEngine/audiovisualFormat'
import { auditEditorialOriginality } from '../../../shared/creativeEngine/editorialOriginality'
import { extractTimelineStructuralSignature } from '../../../shared/creativeEngine/editingAudit'
import { CinematicMemoryStore } from '../creativeEngine/CinematicMemoryStore'
import { validateContainedPath } from '../security/networkAndPathGuards'
import { buildProductionDossier, resolveLinkedProductionRun, resolveProductionFlowProject } from './productionDossier'

const MAX_MCP_IMAGES_TOTAL_BYTES = 2_600_000
const MAX_PROXY_RANGE_SEC = 30

function round3(n: number): number {
  return Math.round(n * 1000) / 1000
}

function sha256FileSafe(filePath: string): string | null {
  try {
    if (!fs.existsSync(filePath)) return null
    return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex')
  } catch {
    return null
  }
}

function resolveEditorAndProduction(rawInput: Record<string, unknown>, ownerUserId: string) {
  const projectId = String(rawInput.projectId ?? '').trim()
  const requestedEditorId = String(rawInput.editorProjectId ?? '').trim()
  const requestedRunId = String(rawInput.runId ?? '').trim()

  const musicProject = projectId ? projectRepository.get(projectId) : null
  let editorProject: EditorProject | null = null
  if (requestedEditorId) {
    editorProject = editorRepository.getProject(requestedEditorId)
  }
  if (!editorProject && projectId) {
    editorProject =
      editorRepository.findByMusicProjectId(projectId) ??
      editorRepository.getProject(projectId)
  }
  const effectiveMusicProjectId =
    musicProject?.id ?? editorProject?.musicProjectId ?? null
  const resolvedMusicProject =
    musicProject ?? (effectiveMusicProjectId ? projectRepository.get(effectiveMusicProjectId) : null)

  let activeRun = requestedRunId ? aiStudioRepository.getRun(requestedRunId) : null
  if (!activeRun && editorProject) {
    activeRun = resolveLinkedProductionRun(editorProject, ownerUserId)
  }
  if (!activeRun && effectiveMusicProjectId) {
    const runs = aiStudioRepository.listRunsByProject(effectiveMusicProjectId, ownerUserId)
    activeRun = runs[0] ?? null
  }
  const trackId =
    String(rawInput.trackId ?? '').trim() ||
    editorProject?.musicTrackId ||
    activeRun?.trackId ||
    (effectiveMusicProjectId ? musicRepository.list({ projectId: effectiveMusicProjectId })[0]?.id ?? '' : '')
  const track = trackId ? musicRepository.get(trackId) : null

  return {
    projectId,
    musicProject: resolvedMusicProject,
    editorProject,
    activeRun,
    track,
  }
}

function resolveProductionLyrics(ctx: ReturnType<typeof resolveEditorAndProduction>): string {
  const projectLyrics = ctx.musicProject?.songLyrics
  if (projectLyrics?.trim()) return projectLyrics
  const runLyrics = ctx.activeRun?.officialLyrics
  return runLyrics?.trim() ? runLyrics : ''
}

function allowedRootsForProduction(
  editorProject: EditorProject | null,
  projectFolderPath: string | null | undefined,
): string[] {
  const roots: string[] = []
  if (editorProject) {
    roots.push(path.join(getEditorRoot(), editorProject.id))
  }
  if (projectFolderPath?.trim()) {
    roots.push(path.resolve(projectFolderPath))
  }
  return roots
}

function loadRawEditorialReservations(
  activeRun: ReturnType<typeof aiStudioRepository.getRun>,
  projectFolderPath: string | null | undefined,
): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = []
  const seen = new Set<string>()
  const addList = (list: unknown) => {
    if (!Array.isArray(list)) return
    for (const item of list) {
      if (!item || typeof item !== 'object') continue
      const rec = item as Record<string, unknown>
      const id = String(rec.resId ?? rec.id ?? '').trim()
      if (!id || seen.has(id)) continue
      seen.add(id)
      out.push(rec)
    }
  }
  const cm = (activeRun?.productionConfig as Record<string, unknown> | null)?.coverageMap as
    | { editorialReservations?: unknown }
    | undefined
  addList(cm?.editorialReservations)
  if (out.length === 0 && projectFolderPath?.trim()) {
    const planPath = path.join(path.resolve(projectFolderPath), '08_Editor', 'editing-plan.json')
    if (fs.existsSync(planPath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(planPath, 'utf8')) as {
          coverageMapEditorialReservations?: unknown
        }
        addList(parsed.coverageMapEditorialReservations)
      } catch {
        /* ignore */
      }
    }
  }
  return out.sort((a, b) => Number(a.startSec ?? 0) - Number(b.startSec ?? 0))
}

function sliceTimelineForProxyRange(
  timeline: EditorTimeline,
  rangeStartSec: number,
  rangeEndSec: number,
  includeAudio: boolean,
): EditorTimeline {
  const trackById = new Map(timeline.tracks.map((t) => [t.id, t]))
  const slicedClips: EditorClip[] = []

  for (const clip of timeline.clips) {
    if (isPlaceholderClip(clip)) continue
    const track = trackById.get(clip.trackId)
    if (!track || track.hidden) continue
    if (!includeAudio && track.kind === 'audio') continue
    const cStart = clip.start
    const cEnd = clipEnd(clip)
    if (cEnd <= rangeStartSec + 0.02 || cStart >= rangeEndSec - 0.02) continue

    const clampedStart = Math.max(cStart, rangeStartSec)
    const clampedEnd = Math.min(cEnd, rangeEndSec)
    const deltaStart = clampedStart - cStart
    const visibleDur = clampedEnd - clampedStart
    if (visibleDur < 0.04) continue

    const nextIn = round3(clip.inPoint + deltaStart)
    const nextOut = round3(nextIn + visibleDur)
    slicedClips.push({
      ...structuredClone(clip),
      start: round3(clampedStart - rangeStartSec),
      inPoint: nextIn,
      outPoint: nextOut,
      fadeIn: deltaStart > 0.02 ? 0 : Math.min(clip.fadeIn, visibleDur / 2),
      fadeOut: clampedEnd < cEnd - 0.02 ? 0 : Math.min(clip.fadeOut, visibleDur / 2),
    })
  }

  return normalizeTimeline(
    {
      ...timeline,
      tracks: timeline.tracks.filter((t) => includeAudio || t.kind !== 'audio').map((t) => ({ ...t })),
      clips: slicedClips,
      watermarks: timeline.watermarks.map((w) => ({ ...w })),
    },
    timeline.aspect,
  )
}

async function probeVideoViaFfmpeg(filePath: string): Promise<{
  durationSec: number | null
  width: number | null
  height: number | null
  fps: number | null
  videoCodec: string | null
  audioCodec: string | null
  audioSampleRate: number | null
}> {
  const res = await runFfmpegResult(['-hide_banner', '-i', filePath], {
    allowNonZero: true,
    timeoutMs: 20_000,
    label: 'FFmpeg · Probe de Mídia (Agent Workspace)',
  })
  const stderr = res.stderr || ''
  const durM = stderr.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/)
  const dur = durM ? Number(durM[1]) * 3600 + Number(durM[2]) * 60 + Number(durM[3]) : null
  const vM = stderr.match(
    /Stream #\d+:\d+.*?Video:\s*([a-zA-Z0-9_]+).*?,\s*(\d{2,4})x(\d{2,4})(?:\s|\[|,).*?(\d+(?:\.\d+)?)\s*fps/,
  )
  const aM = stderr.match(/Stream #\d+:\d+.*?Audio:\s*([a-zA-Z0-9_]+).*?,\s*(\d+)\s*Hz/i)
  return {
    durationSec: dur != null ? round3(dur) : null,
    width: vM ? Number(vM[2]) : null,
    height: vM ? Number(vM[3]) : null,
    fps: vM ? Number(vM[4]) : null,
    videoCodec: vM ? vM[1] : null,
    audioCodec: aM ? aM[1] : null,
    audioSampleRate: aM ? Number(aM[2]) : null,
  }
}

async function analyzeRenderTechnicalSignals(filePath: string): Promise<{
  decodeOk: boolean
  blackIntervals: Array<{ start: number; end: number; duration: number }>
  freezeIntervals: Array<{ start: number; end: number; duration: number }>
  meanVolumeDb: number | null
  maxVolumeDb: number | null
  hasAudioStream: boolean
}> {
  const probe = await probeVideoViaFfmpeg(filePath)
  const hasAudioStream = Boolean(probe.audioCodec)
  const vCheck = await runFfmpegResult(
    [
      '-hide_banner',
      '-xerror',
      '-i',
      filePath,
      '-vf',
      'blackdetect=d=0.25:pix_th=0.08,freezedetect=n=-55dB:d=1.2',
      ...(hasAudioStream ? ['-af', 'volumedetect'] : []),
      '-f',
      'null',
      '-',
    ],
    {
      allowNonZero: true,
      timeoutMs: 60_000,
      label: 'FFmpeg · Inspeção Técnica de Prévia (G4)',
    },
  )
  const stderr = vCheck.stderr || ''
  const blackIntervals: Array<{ start: number; end: number; duration: number }> = []
  for (const m of stderr.matchAll(
    /black_start:([0-9.]+)\s+black_end:([0-9.]+)\s+black_duration:([0-9.]+)/g,
  )) {
    blackIntervals.push({
      start: round3(Number(m[1])),
      end: round3(Number(m[2])),
      duration: round3(Number(m[3])),
    })
  }
  const freezeIntervals: Array<{ start: number; end: number; duration: number }> = []
  let openFreezeStart: number | null = null
  for (const line of stderr.split(/\r?\n/)) {
    const startM = line.match(/freeze_start:\s*([0-9.]+)/)
    if (startM) openFreezeStart = Number(startM[1])
    const endM = line.match(/freeze_end:\s*([0-9.]+).*?freeze_duration:\s*([0-9.]+)/)
    if (endM && openFreezeStart !== null) {
      freezeIntervals.push({
        start: round3(openFreezeStart),
        end: round3(Number(endM[1])),
        duration: round3(Number(endM[2])),
      })
      openFreezeStart = null
    }
  }
  const meanM = stderr.match(/mean_volume:\s*(-?[0-9.]+)\s*dB/i)
  const maxM = stderr.match(/max_volume:\s*(-?[0-9.]+)\s*dB/i)
  return {
    decodeOk: vCheck.code === 0,
    blackIntervals,
    freezeIntervals,
    meanVolumeDb: meanM ? Number(meanM[1]) : null,
    maxVolumeDb: maxM ? Number(maxM[1]) : null,
    hasAudioStream,
  }
}

function encodeJpegAsMcpImage(
  filePath: string,
  label: string,
  budgetRef: { remainingBytes: number },
): McpImageContentBlock | null {
  if (!fs.existsSync(filePath)) return null
  const buf = fs.readFileSync(filePath)
  if (buf.length === 0 || buf.length > budgetRef.remainingBytes) return null
  budgetRef.remainingBytes -= buf.length
  return {
    mimeType: 'image/jpeg',
    dataBase64: buf.toString('base64'),
    label,
  }
}

function resolveMediaSourceForVision(
  rawInput: Record<string, unknown>,
  ctx: ReturnType<typeof resolveEditorAndProduction>,
): { ok: true; sourcePath: string; sourceLabel: string } | { ok: false; code: string; message: string } {
  const assetId = String(rawInput.assetId ?? '').trim()
  const previewPath = String(rawInput.previewPath ?? rawInput.videoPath ?? rawInput.sourcePath ?? '').trim()

  if (assetId) {
    if (ctx.editorProject) {
      const edAsset = editorRepository.getAsset(assetId)
      if (edAsset && edAsset.projectId === ctx.editorProject.id) {
        if (!fs.existsSync(edAsset.sourcePath)) {
          return { ok: false, code: 'ASSET_FILE_MISSING', message: `Arquivo do asset "${assetId}" não encontrado em disco.` }
        }
        return { ok: true, sourcePath: edAsset.sourcePath, sourceLabel: edAsset.name }
      }
    }
    if (ctx.activeRun) {
      const scAsset = aiStudioRepository
        .listSceneAssetsByRun(ctx.activeRun.id, ctx.activeRun.ownerUserId)
        .find((a) => a.id === assetId)
      if (scAsset && scAsset.localPath && fs.existsSync(scAsset.localPath)) {
        return { ok: true, sourcePath: scAsset.localPath, sourceLabel: `${scAsset.sceneId}_v${scAsset.version}` }
      }
    }
    return {
      ok: false,
      code: 'ASSET_NOT_FOUND',
      message: `Asset "${assetId}" não pertence a este projeto ou não existe.`,
    }
  }

  if (previewPath) {
    const roots = allowedRootsForProduction(ctx.editorProject, ctx.musicProject?.projectFolderPath)
    if (roots.length === 0) {
      return { ok: false, code: 'NO_AUTHORIZED_ROOTS', message: 'Nenhuma raiz autorizada para validar previewPath.' }
    }
    const check = validateContainedPath(previewPath, roots)
    if (!check.allowed) {
      return {
        ok: false,
        code: 'PATH_FORBIDDEN',
        message: `previewPath bloqueado fora do diretório autorizado da produção: ${check.reason ?? 'acesso negado'}`,
      }
    }
    if (!fs.existsSync(check.resolvedPath)) {
      return { ok: false, code: 'PREVIEW_NOT_FOUND', message: `Prévia não encontrada: ${check.resolvedPath}` }
    }
    return { ok: true, sourcePath: check.resolvedPath, sourceLabel: path.basename(check.resolvedPath) }
  }

  return {
    ok: false,
    code: 'MISSING_MEDIA_TARGET',
    message: 'Informe assetId ou previewPath pertencente à produção.',
  }
}

export interface EditorDirectionContext {
  editorProjectId: string
  getAudiovisualFormat: () => AudiovisualFormatContext | undefined
  /** Sessão da IA do Editor com autonomia total: vale somente para a timeline de `editorProjectId`. */
  fullEditAuthority?: boolean
}

export function handleGetProductionContextManifest(
  requestId: string,
  rawInput: Record<string, unknown>,
  ownerUserId: string,
  editorDirectionContext?: EditorDirectionContext,
): ToolResultEnvelope {
  const ctx = resolveEditorAndProduction(rawInput, ownerUserId)
  if (!ctx.musicProject && !ctx.editorProject) {
    return {
      status: 'fatal_error',
      requestId,
      error: { code: 'PROJECT_NOT_FOUND', message: 'Projeto não encontrado.' },
    }
  }

  const concepts = ctx.activeRun ? aiStudioRepository.listConcepts(ctx.activeRun.id) : []
  const approvedConcept =
    concepts.find((c) => c.status === 'approved') ??
    concepts.find((c) => c.id === ctx.activeRun?.approvedConceptId) ??
    concepts[0] ??
    null
  const scenes = ctx.activeRun
    ? aiStudioRepository.listStoryboardScenes(ctx.activeRun.id, ctx.activeRun.ownerUserId)
    : []
  const sceneAssets = ctx.activeRun
    ? aiStudioRepository.listSceneAssetsByRun(ctx.activeRun.id, ctx.activeRun.ownerUserId)
    : []
  const bible = ctx.activeRun ? aiStudioRepository.getLatestVisualBible(ctx.activeRun.id) : null
  const reservations = loadRawEditorialReservations(ctx.activeRun, ctx.musicProject?.projectFolderPath)
  const edAssets = ctx.editorProject ? editorRepository.listAssets(ctx.editorProject.id) : []
  const versioned = ctx.editorProject
    ? aiStudioRepository.getEditorTimelineWithVersion(ctx.editorProject.id)
    : null
  const snapshots = ctx.editorProject ? editorRepository.listTimelineSnapshots(ctx.editorProject.id) : []
  const unresolvedPlaceholders = (versioned?.timeline.clips ?? []).filter(isPlaceholderClip)

  const masterPath = ctx.track?.originalPath ?? null
  const masterAvailable = Boolean(masterPath && fs.existsSync(masterPath))
  const lyrics = resolveProductionLyrics(ctx)
  const scopedFormat = editorDirectionContext && editorDirectionContext.editorProjectId === ctx.editorProject?.id
    ? editorDirectionContext.getAudiovisualFormat()
    : undefined
  const audiovisualFormat = scopedFormat ?? resolveAudiovisualFormat({
    selection: {
      requestedFormat: ctx.activeRun?.requestedFormat,
      presentationStyle: ctx.activeRun?.productionConfig?.presentationStyle,
      editorialFormat: ctx.activeRun?.productionConfig?.editorialFormat,
      productionNotes: ctx.activeRun?.userCreativeNotes,
      approvedConceptFormat: approvedConcept && (approvedConcept.status === 'approved' || approvedConcept.id === ctx.activeRun?.approvedConceptId)
        ? approvedConcept.format : null,
    },
    hasLyrics: Boolean(lyrics || ctx.track?.captions?.length),
    visualAssets: edAssets.filter((asset) => asset.kind === 'video' && asset.available !== false).length,
  })

  return {
    status: 'ok',
    requestId,
    data: {
      manifestVersion: '1.0',
      audiovisualFormat,
      artisticMetadata: versioned ? resolveArtisticMetadata(versioned.timeline, {
        song: ctx.editorProject?.musicName, artist: ctx.editorProject?.channelName,
        artistMetadata: ctx.editorProject?.channelId ? aiStudioRepository.getArtistProfileByChannel(ctx.editorProject.channelId, ownerUserId)?.artisticMetadata : undefined,
      }) : null,
      cinematicBookends: versioned?.timeline.cinematicBookends ?? null,
      requiredAttributions: versioned && ctx.editorProject ? getCinematicAttributions(ctx.editorProject.id, versioned.timeline, edAssets) : '',
      bookendMasterDurationSec: versioned ? bookendMasterDuration(versioned.timeline) : null,
      project: ctx.musicProject
        ? {
            id: ctx.musicProject.id,
            name: ctx.musicProject.name,
            description: ctx.musicProject.description,
            channelId: ctx.musicProject.channelId,
            projectFolderPath: ctx.musicProject.projectFolderPath,
          }
        : null,
      run: ctx.activeRun
        ? {
            id: ctx.activeRun.id,
            status: ctx.activeRun.status,
            productionState: ctx.activeRun.productionState,
            aspectRatio: ctx.activeRun.aspectRatio,
            format: ctx.activeRun.requestedFormat,
            autonomyLevel: ctx.activeRun.autonomyLevel,
            primaryAiProvider:
              (ctx.activeRun.productionConfig as Record<string, unknown> | null)?.primaryAiProvider ?? null,
          }
        : null,
      masterAudio: masterAvailable
        ? {
            status: 'available',
            trackId: ctx.track!.id,
            path: masterPath,
            durationSec: ctx.track!.duration,
            sha256: sha256FileSafe(masterPath!),
          }
        : { status: ctx.musicProject ? 'missing' : 'not_applicable' },
      flowProject: resolveProductionFlowProject(ctx.activeRun, ctx.editorProject),
      concepts: concepts.map((c) => ({
        id: c.id,
        slotIndex: c.slotIndex,
        title: c.title,
        format: c.format,
        status: c.status,
        approved: c.status === 'approved' || c.id === ctx.activeRun?.approvedConceptId,
        summary: (c.artisticConcept || c.summaryScript || '').trim().slice(0, 400) || null,
      })),
      referenceImages: buildProductionDossier(ctx.activeRun, ctx.editorProject).referenceImages.map((r) => ({
        refId: r.refId,
        label: r.label,
        category: r.category,
        approved: r.approved,
        fileAvailable: r.fileAvailable,
        usableAsStartFrame: r.usableAsStartFrame,
        localPath: r.path,
      })),
      approvedConcept: approvedConcept
        ? {
            status: 'available',
            id: approvedConcept.id,
            slotIndex: approvedConcept.slotIndex,
            title: approvedConcept.title,
            format: approvedConcept.format,
            approvalStatus: approvedConcept.status,
            artisticConcept: approvedConcept.artisticConcept,
            summaryScript: approvedConcept.summaryScript,
            cinematographyLanguage: approvedConcept.cinematographyLanguage,
            editingStrategy: approvedConcept.editingStrategy,
          }
        : { status: 'missing' },
      coverageMap: {
        status: reservations.length > 0 ? 'available' : 'not_applicable',
        totalReservations: reservations.length,
        unresolvedPlaceholdersOnTimeline: unresolvedPlaceholders.length,
      },
      visualBible: bible
        ? {
            status: 'available',
            id: bible.id,
            version: bible.version,
            referencesCount: bible.lockedReferenceIds.length,
            plannedReferencesCount: bible.plannedReferencesCount ?? bible.lockedReferenceIds.length,
          }
        : { status: 'missing' },
      storyboard: {
        status: scenes.length > 0 ? 'available' : 'missing',
        totalScenes: scenes.length,
        vocalScenesCount: scenes.filter((s) => s.sceneKind !== 'broll' && s.requiresLipSync).length,
        instrumentalScenesCount: scenes.filter((s) => s.sceneKind !== 'broll' && !s.requiresLipSync).length,
        brollScenesCount: scenes.filter((s) => s.sceneKind === 'broll').length,
        generatedSceneAssetsCount: sceneAssets.length,
        generatedVideosCount: sceneAssets.filter((a) => a.assetRole !== 'frame_image' && a.approvalStatus !== 'rejected').length,
      },
      lyricsAndMusic: ctx.track
        ? {
            status: 'available',
            trackId: ctx.track.id,
            lyricsChars: lyrics.length,
            hasStyle: Boolean(ctx.activeRun?.sunoStyle?.trim()),
            captionsCount: ctx.track.captions?.length ?? 0,
            cutsCount: ctx.track.cuts?.length ?? 0,
          }
        : { status: 'missing' },
      timeline: ctx.editorProject && versioned
        ? {
            status: 'available',
            editorProjectId: ctx.editorProject.id,
            name: ctx.editorProject.name,
            version: versioned.version,
            durationSec: timelineDuration(versioned.timeline),
            tracksCount: versioned.timeline.tracks.length,
            clipsCount: versioned.timeline.clips.length,
            editorAssetsCount: edAssets.length,
            hasManualEdits: Boolean(ctx.editorProject.hasManualEdits),
            hasAiOriginalSnapshot: Boolean(ctx.editorProject.hasAiOriginalSnapshot),
            unresolvedPlaceholdersCount: unresolvedPlaceholders.length,
            snapshotsCount: snapshots.length,
          }
        : { status: 'missing' },
      onDemandTools: [
        'get_timeline',
        'get_editorial_reservations',
        'get_storyboard_and_assets',
        'get_full_lyrics_and_captions',
        'timeline_apply_patch',
        'timeline_list_snapshots',
        'timeline_rollback',
        'timeline_validate',
        'extract_frames',
        'create_contact_sheet',
        'render_timeline_proxy',
        'inspect_render',
      ],
    },
  }
}

interface EditorialReservationStatusOverride {
  resId: string
  status: 'pending' | 'blocked_needs_decision' | 'alternative_requested' | 'resolved'
  reason: string
  suggestedAlternative: string | null
  updatedAt: string
  updatedBy: string
}

function getReservationOverridesPath(editorProjectId: string): string {
  return path.join(getEditorRoot(), editorProjectId, 'editorial-reservation-overrides.json')
}

function loadReservationOverrides(editorProjectId: string | null | undefined): Record<string, EditorialReservationStatusOverride> {
  if (!editorProjectId) return {}
  const filePath = getReservationOverridesPath(editorProjectId)
  if (!fs.existsSync(filePath)) return {}
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as {
      overrides?: Record<string, EditorialReservationStatusOverride>
    }
    return parsed?.overrides && typeof parsed.overrides === 'object' ? parsed.overrides : {}
  } catch {
    return {}
  }
}

function saveReservationOverrides(
  editorProjectId: string,
  overrides: Record<string, EditorialReservationStatusOverride>,
): string {
  const filePath = getReservationOverridesPath(editorProjectId)
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  const tmpPath = `${filePath}.${crypto.randomBytes(4).toString('hex')}.tmp`
  fs.writeFileSync(
    tmpPath,
    JSON.stringify({ schemaVersion: '1.0', editorProjectId, updatedAt: new Date().toISOString(), overrides }, null, 2),
    'utf8',
  )
  fs.renameSync(tmpPath, filePath)
  return filePath
}

export function handleGetEditorialReservations(
  requestId: string,
  rawInput: Record<string, unknown>,
  ownerUserId: string,
): ToolResultEnvelope {
  const ctx = resolveEditorAndProduction(rawInput, ownerUserId)
  const rawList = loadRawEditorialReservations(ctx.activeRun, ctx.musicProject?.projectFolderPath)
  const overrides = loadReservationOverrides(ctx.editorProject?.id)
  const timeline = ctx.editorProject?.timeline ?? null
  const trackKindById = new Map((timeline?.tracks ?? []).map((t) => [t.id, t.kind]))
  const realVideoSpans = (timeline?.clips ?? [])
    .filter((c) => c.role === 'media' && trackKindById.get(c.trackId) === 'video' && !isPlaceholderClip(c))
    .map((c) => ({ start: c.start, end: clipEnd(c), clipId: c.id }))

  const enriched = rawList.map((r) => {
    const resId = String(r.resId ?? r.id ?? '')
    const startSec = round3(Number(r.startSec ?? 0))
    const endSec = round3(Number(r.endSec ?? 0))
    const placeholders = (timeline?.clips ?? [])
      .filter(
        (c) =>
          isPlaceholderClip(c) &&
          (c.aiSlot?.editorialReservationId === resId || c.aiSlot?.sceneId === resId),
      )
      .map((c) => ({ clipId: c.id, start: c.start, end: clipEnd(c) }))
    const overlappingReal = realVideoSpans.filter((s) => s.end > startSec + 0.05 && s.start < endSec - 0.05)
    const coveredSec = overlappingReal.reduce(
      (acc, s) => acc + Math.max(0, Math.min(endSec, s.end) - Math.max(startSec, s.start)),
      0,
    )
    const dur = Math.max(0.01, endSec - startSec)
    const coverageRatio = Math.min(1, round3(coveredSec / dur))
    const override = overrides[resId] ?? null
    const baseCoverageStatus =
      coverageRatio >= 0.95 && placeholders.length === 0
        ? 'covered'
        : placeholders.length > 0
          ? 'placeholder_pending'
          : 'uncovered'
    const coverageStatus =
      override?.status === 'blocked_needs_decision'
        ? 'blocked_needs_decision'
        : override?.status === 'alternative_requested'
          ? 'alternative_requested'
          : baseCoverageStatus
    return {
      resId,
      label: String(r.label ?? resId),
      category: String(r.category ?? 'editorial_deferred'),
      startSec,
      endSec,
      durationSec: round3(endSec - startSec),
      narrativeIntent: r.narrativeIntent ?? null,
      emotionalFunction: r.emotionalFunction ?? null,
      desiredVisualContent: r.desiredVisualContent ?? null,
      continuityBefore: r.continuityBefore ?? null,
      continuityAfter: r.continuityAfter ?? null,
      mediaResolutionMode: r.mediaResolutionMode ?? null,
      needsHumanReview:
        Boolean(r.needsHumanReview) ||
        override?.status === 'blocked_needs_decision' ||
        override?.status === 'alternative_requested',
      reviewReason: override?.reason ?? r.reviewReason ?? null,
      suggestedAlternative: override?.suggestedAlternative ?? null,
      reservationStatusOverride: override,
      coverageStatus,
      coverageRatio,
      placeholderClips: placeholders,
    }
  })

  const onlyUncovered = rawInput.onlyUncovered === true
  const filtered = onlyUncovered ? enriched.filter((x) => x.coverageStatus !== 'covered') : enriched
  const offset = Math.max(0, Math.floor(Number(rawInput.offset ?? 0) || 0))
  const limit = Math.max(1, Math.min(200, Math.floor(Number(rawInput.limit ?? 50) || 50)))
  const page = filtered.slice(offset, offset + limit)

  return {
    status: 'ok',
    requestId,
    data: {
      total: enriched.length,
      filteredTotal: filtered.length,
      offset,
      limit,
      hasMore: offset + page.length < filtered.length,
      items: page,
    },
  }
}

export function handleUpdateEditorialReservationStatus(
  requestId: string,
  rawInput: Record<string, unknown>,
  ownerUserId: string,
): ToolResultEnvelope {
  const ctx = resolveEditorAndProduction(rawInput, ownerUserId)
  if (!ctx.editorProject) {
    return {
      status: 'fatal_error',
      requestId,
      error: {
        code: 'EDITOR_PROJECT_NOT_FOUND',
        message: 'Projeto do Editor não encontrado para registrar o estado da reserva editorial.',
      },
    }
  }
  const resId = String(rawInput.resId ?? '').trim()
  const rawStatus = String(rawInput.status ?? '').trim()
  const reason = String(rawInput.reason ?? '').trim()
  const suggestedAlternative =
    typeof rawInput.suggestedAlternative === 'string' && rawInput.suggestedAlternative.trim()
      ? rawInput.suggestedAlternative.trim()
      : null
  const validStatuses = new Set(['pending', 'blocked_needs_decision', 'alternative_requested', 'resolved'])
  if (!resId || !validStatuses.has(rawStatus) || reason.length < 3) {
    return {
      status: 'fatal_error',
      requestId,
      error: {
        code: 'INVALID_RESERVATION_STATUS_INPUT',
        message: 'Informe resId, status válido (pending|blocked_needs_decision|alternative_requested|resolved) e reason descritivo.',
      },
    }
  }

  const rawList = loadRawEditorialReservations(ctx.activeRun, ctx.musicProject?.projectFolderPath)
  const matchesReservation =
    rawList.some((r) => String(r.resId ?? r.id ?? '').trim() === resId) ||
    ctx.editorProject.timeline.clips.some(
      (c) => isPlaceholderClip(c) && (c.aiSlot?.editorialReservationId === resId || c.aiSlot?.sceneId === resId),
    )
  if (!matchesReservation) {
    return {
      status: 'fatal_error',
      requestId,
      error: {
        code: 'RESERVATION_NOT_FOUND',
        message: `Reserva editorial "${resId}" não encontrada no mapa de cobertura nem nos placeholders da timeline.`,
      },
    }
  }

  const status = rawStatus as EditorialReservationStatusOverride['status']
  const overrides = loadReservationOverrides(ctx.editorProject.id)
  const record: EditorialReservationStatusOverride = {
    resId,
    status,
    reason,
    suggestedAlternative,
    updatedAt: new Date().toISOString(),
    updatedBy: ownerUserId,
  }
  overrides[resId] = record
  const overridesPath = saveReservationOverrides(ctx.editorProject.id, overrides)

  // Atualiza explicitamente a anotação `qcNote` dos placeholders correspondentes sem remover nem mascarar a lacuna!
  const updatedClips = ctx.editorProject.timeline.clips.map((c) => {
    if (!isPlaceholderClip(c)) return c
    if (c.aiSlot?.editorialReservationId !== resId && c.aiSlot?.sceneId !== resId) return c
    return {
      ...c,
      aiSlot: c.aiSlot
        ? {
            ...c.aiSlot,
            qcNote: `[${status}] ${reason}${suggestedAlternative ? ` · Alternativa sugerida: ${suggestedAlternative}` : ''}`,
          }
        : undefined,
    }
  })
  editorRepository.updateProject(ctx.editorProject.id, {
    timeline: {
      ...ctx.editorProject.timeline,
      clips: updatedClips,
    },
  })

  return {
    status: 'ok',
    requestId,
    data: {
      editorProjectId: ctx.editorProject.id,
      resId,
      override: record,
      overridesPath,
      placeholderPreserved: true,
      note: 'Estado editorial registrado de forma explícita e auditável sem fabricar mídia nem ocultar lacuna.',
    },
  }
}

export function handleGetStoryboardAndAssets(
  requestId: string,
  rawInput: Record<string, unknown>,
  ownerUserId: string,
): ToolResultEnvelope {
  const ctx = resolveEditorAndProduction(rawInput, ownerUserId)
  if (!ctx.activeRun) {
    return {
      status: 'ok',
      requestId,
      data: {
        status: 'not_applicable',
        totalScenes: 0,
        scenes: [],
        visualBible: null,
      },
    }
  }
  const allScenes = aiStudioRepository.listStoryboardScenes(ctx.activeRun.id, ctx.activeRun.ownerUserId)
  const allAssets = aiStudioRepository.listSceneAssetsByRun(ctx.activeRun.id, ctx.activeRun.ownerUserId)
  const filterNums = Array.isArray(rawInput.sceneNumbers)
    ? new Set(rawInput.sceneNumbers.map((n) => Number(n)).filter(Number.isFinite))
    : null
  const filtered = filterNums && filterNums.size > 0
    ? allScenes.filter((s) => filterNums.has(s.sceneNumber))
    : allScenes
  const offset = Math.max(0, Math.floor(Number(rawInput.offset ?? 0) || 0))
  const limit = Math.max(1, Math.min(100, Math.floor(Number(rawInput.limit ?? 50) || 50)))
  const page = filtered.slice(offset, offset + limit)

  const bible =
    rawInput.includeVisualBible !== false ? aiStudioRepository.getLatestVisualBible(ctx.activeRun.id) : null
  const dossier = buildProductionDossier(ctx.activeRun, ctx.editorProject)

  return {
    status: 'ok',
    requestId,
    data: {
      runId: ctx.activeRun.id,
      flowProject: dossier.flowProject,
      imageModel: ctx.activeRun.imageModel ?? null,
      videoModel: ctx.activeRun.brollModel ?? null,
      concepts: dossier.concepts,
      referenceImages: dossier.referenceImages.map((r) => ({
        refId: r.refId,
        label: r.label,
        category: r.category,
        approved: r.approved,
        exists: r.fileAvailable,
        usableAsStartFrame: r.usableAsStartFrame,
        localPath: r.path,
      })),
      totalScenes: allScenes.length,
      filteredTotal: filtered.length,
      offset,
      limit,
      hasMore: offset + page.length < filtered.length,
      scenes: page.map((s) => {
        const sceneAssets = allAssets
          .filter((a) => a.sceneNumber === s.sceneNumber)
          .sort((a, b) => b.version - a.version)
          .map((a) => ({
            id: a.id,
            assetRole: a.assetRole,
            version: a.version,
            approvalStatus: a.approvalStatus,
            lockedByHuman: Boolean(a.lockedByHuman),
            localPath: a.localPath,
            exists: Boolean(a.localPath && fs.existsSync(a.localPath)),
            width: a.width,
            height: a.height,
            durationSec: a.durationSec,
            fps: a.fps,
            sha256: a.sha256,
            provider: a.provider,
            modelUsed: a.modelUsed,
            promptUsed: a.promptUsed,
            qcReport: a.qcReport,
          }))
        return {
          sceneNumber: s.sceneNumber,
          sceneId: String(s.attributes?.sceneId ?? `S${s.sceneNumber}`),
          sceneKind: s.sceneKind,
          intervalClass: s.intervalClass,
          requiresLipSync: s.requiresLipSync,
          editStartSec: s.editStartSec,
          editEndSec: s.editEndSec,
          genStartSec: s.genStartSec,
          genEndSec: s.genEndSec,
          syncOffsetSec: s.syncOffsetSec,
          flowPrompt: s.flowPrompt,
          ltxPrompt: s.ltxPrompt,
          veoPrompt: s.veoPrompt,
          attributes: s.attributes,
          assets: sceneAssets,
        }
      }),
      visualBible: bible
        ? {
            id: bible.id,
            version: bible.version,
            visualConceptSummary: bible.visualConceptSummary ?? null,
            geographyAndFloorPlan: bible.geographyAndFloorPlan,
            materialsAndPalette: bible.materialsAndPalette,
            lightingDirection: bible.lightingDirection,
            stagePositionsRule: bible.stagePositionsRule,
            cameraRules: bible.cameraRules,
            lockedReferenceIds: bible.lockedReferenceIds,
          }
        : null,
    },
  }
}

export function handleGetFullLyricsAndCaptions(
  requestId: string,
  rawInput: Record<string, unknown>,
  ownerUserId: string,
): ToolResultEnvelope {
  const ctx = resolveEditorAndProduction(rawInput, ownerUserId)
  if (!ctx.track) {
    return {
      status: 'ok',
      requestId,
      data: {
        status: 'missing',
        lyrics: '',
        style: '',
        durationSec: 0,
        totalCaptions: 0,
        captions: [],
        cuts: [],
      },
    }
  }
  const allCaptions = ctx.track.captions ?? []
  const offset = Math.max(0, Math.floor(Number(rawInput.offset ?? 0) || 0))
  const limit = Math.max(1, Math.min(1000, Math.floor(Number(rawInput.limit ?? 500) || 500)))
  const page = allCaptions.slice(offset, offset + limit)
  return {
    status: 'ok',
    requestId,
    data: {
      trackId: ctx.track.id,
      durationSec: ctx.track.duration,
      originalPath: ctx.track.originalPath,
      lyrics: resolveProductionLyrics(ctx),
      style: ctx.activeRun?.sunoStyle ?? '',
      totalCaptions: allCaptions.length,
      captionsCount: allCaptions.length,
      truncated: false,
      offset,
      limit,
      hasMore: offset + page.length < allCaptions.length,
      captions: page,
      cuts: ctx.track.cuts ?? [],
    },
  }
}

export function handleGetTimelineEnhanced(
  requestId: string,
  rawInput: Record<string, unknown>,
  ownerUserId: string,
): ToolResultEnvelope {
  const ctx = resolveEditorAndProduction(rawInput, ownerUserId)
  if (!ctx.editorProject) {
    return {
      status: 'fatal_error',
      requestId,
      error: {
        code: 'EDITOR_PROJECT_NOT_FOUND',
        message: 'Nenhum projeto do Editor encontrado para este identificador.',
      },
    }
  }
  const versioned = aiStudioRepository.getEditorTimelineWithVersion(ctx.editorProject.id)!
  const assets = editorRepository.listAssets(ctx.editorProject.id)
  const snapshots = editorRepository.listTimelineSnapshots(ctx.editorProject.id)
  const trackFilter = String(rawInput.trackId ?? '').trim()
  const rangeStart = rawInput.rangeStartSec !== undefined ? Number(rawInput.rangeStartSec) : null
  const rangeEnd = rawInput.rangeEndSec !== undefined ? Number(rawInput.rangeEndSec) : null

  let clips = versioned.timeline.clips
  if (trackFilter) clips = clips.filter((c) => c.trackId === trackFilter)
  if (rangeStart !== null && Number.isFinite(rangeStart)) {
    clips = clips.filter((c) => clipEnd(c) > rangeStart)
  }
  if (rangeEnd !== null && Number.isFinite(rangeEnd)) {
    clips = clips.filter((c) => c.start < rangeEnd)
  }

  const totalClips = versioned.timeline.clips.length
  const filteredTotal = clips.length
  const compact = rawInput.detail === 'compact'
  const hasPagination = compact || rawInput.offset !== undefined || rawInput.limit !== undefined
  const offset = hasPagination ? Math.max(0, Math.floor(Number(rawInput.offset ?? 0) || 0)) : 0
  const limit = hasPagination
    ? Math.max(1, Math.min(compact ? 120 : 1000, Math.floor(Number(rawInput.limit ?? (compact ? 80 : 500)) || (compact ? 80 : 500))))
    : filteredTotal
  const pagedClips = hasPagination ? clips.slice(offset, offset + limit) : clips
  const scopedAssets = compact ? assets.filter(asset => pagedClips.some(clip => clip.assetId === asset.id)) : assets
  const unresolvedPlaceholders = (compact ? pagedClips : versioned.timeline.clips)
    .filter(isPlaceholderClip)
    .map((c) => ({
      clipId: c.id,
      assetId: c.assetId,
      reservationId: c.aiSlot?.editorialReservationId ?? c.aiSlot?.sceneId ?? null,
      start: c.start,
      end: clipEnd(c),
      note: c.aiSlot?.qcNote ?? null,
    }))

  return {
    status: 'ok',
    requestId,
    data: {
      editorProjectId: ctx.editorProject.id,
      version: versioned.version,
      hasManualEdits: Boolean(ctx.editorProject.hasManualEdits),
      hasAiOriginalSnapshot: Boolean(ctx.editorProject.hasAiOriginalSnapshot),
      totalClips,
      filteredTotal,
      offset,
      hasMore: offset + pagedClips.length < filteredTotal,
      unresolvedPlaceholders,
      snapshots: snapshots.slice(0, compact ? 3 : 25),
      ...(compact ? { detail: 'compact', totalAssets: assets.length,
        detailNote: 'Clipes e ativos apenas desta página. Consulte detail=full para estilo/metadados completos ou outros ativos.' } : {}),
      timeline: {
        ...versioned.timeline,
        clips: compact ? pagedClips.map(c => ({
          id: c.id, assetId: c.assetId, trackId: c.trackId, role: c.role,
          start: c.start, inPoint: c.inPoint, outPoint: c.outPoint, sourceDuration: c.sourceDuration,
          locked: c.locked, muted: c.muted, volume: c.volume, fit: c.fit, scale: c.scale, opacity: c.opacity,
          fadeIn: c.fadeIn, fadeOut: c.fadeOut, transitionOut: c.transitionOut,
          effectId: c.effectId, effects: c.effects?.map(e => e.id) ?? [],
          colorGrade: c.colorGrade, text: c.text ? { title: c.text.title, subtitle: c.text.subtitle, templateId: c.text.templateId } : null,
          aiSlot: c.aiSlot ? { sceneId: c.aiSlot.sceneId, syncOffsetSec: c.aiSlot.syncOffsetSec, editorialReservationId: c.aiSlot.editorialReservationId } : null,
        })) : pagedClips,
      },
      assets: scopedAssets.map((a) => ({
        id: a.id,
        name: a.name,
        kind: a.kind,
        origin: a.origin,
        sourcePath: a.sourcePath,
        available: fs.existsSync(a.sourcePath),
        duration: a.duration,
        width: a.width,
        height: a.height,
        fps: a.fps,
        hasAudio: a.hasAudio,
      })),
    },
  }
}

export function handleTimelineListSnapshots(
  requestId: string,
  rawInput: Record<string, unknown>,
  ownerUserId: string,
): ToolResultEnvelope {
  const ctx = resolveEditorAndProduction(rawInput, ownerUserId)
  if (!ctx.editorProject) {
    return {
      status: 'fatal_error',
      requestId,
      error: { code: 'EDITOR_PROJECT_NOT_FOUND', message: 'Projeto do Editor não encontrado.' },
    }
  }
  const versioned = aiStudioRepository.getEditorTimelineWithVersion(ctx.editorProject.id)!
  return {
    status: 'ok',
    requestId,
    data: {
      editorProjectId: ctx.editorProject.id,
      currentVersion: versioned.version,
      hasAiOriginalSnapshot: Boolean(ctx.editorProject.hasAiOriginalSnapshot),
      snapshots: editorRepository.listTimelineSnapshots(ctx.editorProject.id),
    },
  }
}

export function handleTimelineRollback(rawInput: unknown): ToolResultEnvelope {
  const input = TimelineRollbackInputSchema.parse(clampTimelineToolReason(rawInput))
  const cached = aiStudioRepository.getIdempotentResponse<ToolResultEnvelope>(input.requestId, {
    ownerUserId: input.ownerUserId,
    projectId: input.projectId,
  })
  if (cached) return cached

  const versioned = aiStudioRepository.getEditorTimelineWithVersion(input.editorProjectId)
  if (!versioned) {
    return {
      status: 'fatal_error',
      requestId: input.requestId,
      error: { code: 'EDITOR_PROJECT_NOT_FOUND', message: 'Projeto do Editor não encontrado.' },
    }
  }
  if (versioned.version !== input.expectedVersion) {
    return {
      status: 'conflict',
      requestId: input.requestId,
      error: {
        code: 'TIMELINE_VERSION_CONFLICT',
        message: `Revisão atual (${versioned.version}) diverge da esperada (${input.expectedVersion}).`,
      },
      data: { currentVersion: versioned.version },
    }
  }

  const targetKey = input.targetSnapshotId ?? input.targetVersion
  if (targetKey === undefined) {
    return {
      status: 'fatal_error',
      requestId: input.requestId,
      error: {
        code: 'MISSING_ROLLBACK_TARGET',
        message: 'Informe targetSnapshotId ou targetVersion para rollback.',
      },
    }
  }
  const snap = editorRepository.loadTimelineSnapshot(input.editorProjectId, targetKey)
  if (!snap) {
    return {
      status: 'fatal_error',
      requestId: input.requestId,
      error: {
        code: 'SNAPSHOT_NOT_FOUND',
        message: `Snapshot "${String(targetKey)}" não encontrado para este projeto do Editor.`,
      },
    }
  }

  // Salva o estado atual antes do rollback para permitir refazer (undo reversível)
  const preRollbackSnap = editorRepository.saveTimelineSnapshot({
    projectId: input.editorProjectId,
    version: versioned.version,
    timeline: versioned.timeline,
    label: `Pré-rollback para ${snap.snapshotId}: ${input.reason}`,
    requestId: input.requestId,
    actor: 'agent',
  })

  const committed = aiStudioRepository.commitEditorTimelineOptimistic({
    editorProjectId: input.editorProjectId,
    expectedVersion: input.expectedVersion,
    nextTimeline: snap.timeline,
  })
  if (!committed.ok) {
    return {
      status: 'conflict',
      requestId: input.requestId,
      error: {
        code: 'TIMELINE_VERSION_CONFLICT',
        message: `Conflito concorrente durante rollback (versão atual ${committed.currentVersion}).`,
      },
    }
  }

  const response: ToolResultEnvelope = {
    status: 'ok',
    requestId: input.requestId,
    data: {
      editorProjectId: input.editorProjectId,
      previousVersion: versioned.version,
      newVersion: committed.newVersion,
      restoredFromSnapshotId: snap.snapshotId,
      restoredFromVersion: snap.version,
      preRollbackSnapshotId: preRollbackSnap.snapshotId,
      clipsCount: snap.timeline.clips.length,
    },
  }
  aiStudioRepository.saveIdempotentResponse(
    input.requestId,
    input.projectId,
    'timeline_rollback',
    response,
    input.ownerUserId,
  )
  return response
}

/**
 * Imagem parada não tem linha do tempo: com `-ss` (até `-ss 0`) o FFmpeg sai com código 0 sem
 * gravar nada nos JPEGs do Flow.
 */
function seekArgsFor(sourcePath: string, sec: number): string[] {
  return /\.(jpe?g|png|webp|bmp|tiff?)$/i.test(sourcePath) ? [] : ['-ss', String(sec)]
}

export async function handleExtractFrames(
  requestId: string,
  rawInput: Record<string, unknown>,
  ownerUserId: string,
): Promise<ToolResultEnvelope> {
  const ctx = resolveEditorAndProduction(rawInput, ownerUserId)
  const resolved = resolveMediaSourceForVision(rawInput, ctx)
  if (!resolved.ok) {
    return { status: 'fatal_error', requestId, error: { code: resolved.code, message: resolved.message } }
  }
  const rawTimesInput = Array.isArray(rawInput.timesSec)
    ? rawInput.timesSec
    : Array.isArray(rawInput.timestampsSec)
      ? rawInput.timestampsSec
      : []
  const rawTimes = rawTimesInput
    .map((t) => Number(t))
    .filter((t) => Number.isFinite(t) && t >= 0)
  if (rawTimes.length === 0) {
    return {
      status: 'fatal_error',
      requestId,
      error: { code: 'INVALID_TIMES', message: 'Informe ao menos um timecode numérico válido em timesSec.' },
    }
  }
  const probe = await probeVideoViaFfmpeg(resolved.sourcePath)
  const maxDur = probe.durationSec ?? 3600
  const maxWidth = Math.max(320, Math.min(1280, Math.floor(Number(rawInput.maxWidth ?? 640) || 640)))
  const selectedTimes = rawTimes.slice(0, 6)
  for (const t of selectedTimes) {
    if (probe.durationSec && t > probe.durationSec + 0.1) {
      return {
        status: 'fatal_error',
        requestId,
        error: {
          code: 'TIME_OUT_OF_RANGE',
          message: `Timecode ${t.toFixed(2)}s excede a duração real da mídia (${probe.durationSec.toFixed(2)}s).`,
        },
      }
    }
  }

  const outBase = ctx.editorProject
    ? path.join(getEditorRoot(), ctx.editorProject.id, 'agent-vision', 'frames')
    : path.join(path.dirname(resolved.sourcePath), '.atlas-vision-frames')
  fs.mkdirSync(outBase, { recursive: true })

  const budget = { remainingBytes: MAX_MCP_IMAGES_TOTAL_BYTES }
  const frames: Array<Record<string, unknown>> = []
  const mcpImages: McpImageContentBlock[] = []
  const tag = crypto.randomUUID().slice(0, 8)

  for (let i = 0; i < selectedTimes.length; i += 1) {
    const ts = round3(Math.min(Math.max(0, selectedTimes[i]!), Math.max(0, maxDur - 0.04)))
    const outFile = path.join(outBase, `frame_${tag}_${i}_${Math.round(ts * 1000)}ms.jpg`)
    const res = await runFfmpegResult(
      [
        '-y',
        '-v',
        'error',
        ...seekArgsFor(resolved.sourcePath, ts),
        '-i',
        resolved.sourcePath,
        '-frames:v',
        '1',
        '-vf',
        `scale='min(${maxWidth},iw)':-2`,
        '-q:v',
        '4',
        outFile,
      ],
      { timeoutMs: 30_000, label: 'FFmpeg · Extração de Frame (G4)' },
    )
    if (res.code !== 0 || !fs.existsSync(outFile) || fs.statSync(outFile).size === 0) {
      return {
        status: 'fatal_error',
        requestId,
        error: {
          code: 'FRAME_EXTRACTION_FAILED',
          message: `Falha ao extrair quadro em ${ts.toFixed(2)}s: ${res.stderr.slice(0, 200)}`,
        },
      }
    }
    const sha256 = sha256FileSafe(outFile)
    const sizeBytes = fs.statSync(outFile).size
    const imgBlock = encodeJpegAsMcpImage(outFile, `${resolved.sourceLabel} @ ${ts.toFixed(2)}s`, budget)
    if (imgBlock) mcpImages.push(imgBlock)
    frames.push({
      index: i,
      timeSec: ts,
      filePath: outFile,
      sizeBytes,
      sha256,
      attachedAsMcpImage: Boolean(imgBlock),
    })
  }

  return {
    status: 'ok',
    requestId,
    data: {
      sourceLabel: resolved.sourceLabel,
      sourcePath: resolved.sourcePath,
      sourceDurationSec: probe.durationSec,
      sourceWidth: probe.width,
      sourceHeight: probe.height,
      deliveryMode: 'mcp_image_and_workspace_file',
      frames,
    },
    mcpImages,
  }
}

export async function handleCreateContactSheet(
  requestId: string,
  rawInput: Record<string, unknown>,
  ownerUserId: string,
): Promise<ToolResultEnvelope> {
  const ctx = resolveEditorAndProduction(rawInput, ownerUserId)
  const dossier =
    rawInput.storyboardFrames === true || rawInput.productionReferences === true
      ? buildProductionDossier(ctx.activeRun, ctx.editorProject)
      : null
  const storyboardImages =
    rawInput.storyboardFrames === true
      ? dossier!.images.filter((image) => image.fileAvailable)
      : null
  const referenceImages =
    !storyboardImages && rawInput.productionReferences === true
      ? dossier!.referenceImages.filter((ref) => ref.fileAvailable)
      : null
  const galleryOffset = Math.max(0, Math.floor(Number(rawInput.offset ?? 0) || 0))
  const storyboardPage = storyboardImages?.slice(galleryOffset, galleryOffset + 9) ?? null
  const referencePage = referenceImages?.slice(galleryOffset, galleryOffset + 9) ?? null
  if (storyboardPage?.length === 0) {
    return {
      status: 'fatal_error',
      requestId,
      error: { code: 'NO_STORYBOARD_FRAMES', message: 'Não há imagens de cena disponíveis nesta produção a partir deste offset.' },
    }
  }
  if (referencePage?.length === 0) {
    return {
      status: 'fatal_error',
      requestId,
      error: { code: 'NO_PRODUCTION_REFERENCES', message: 'Não há imagens de referência da Bíblia Visual disponíveis nesta produção a partir deste offset.' },
    }
  }
  const galleryPaths = storyboardPage
    ? storyboardPage.map((img) => img.path)
    : referencePage
      ? referencePage.map((ref) => ref.path)
      : null
  const resolved = storyboardPage
    ? { ok: true as const, sourcePath: storyboardPage[0]!.path, sourceLabel: 'Imagens do storyboard' }
    : referencePage
      ? { ok: true as const, sourcePath: referencePage[0]!.path, sourceLabel: 'Referências da Bíblia Visual' }
      : resolveMediaSourceForVision(rawInput, ctx)
  if (!resolved.ok) {
    return { status: 'fatal_error', requestId, error: { code: resolved.code, message: resolved.message } }
  }
  const probe = galleryPaths ? null : await probeVideoViaFfmpeg(resolved.sourcePath)
  const totalDur = Math.max(0.2, probe?.durationSec ?? 5)
  const rStart = Math.max(0, Number(rawInput.rangeStartSec ?? 0.04) || 0.04)
  const rEnd = Math.min(totalDur, Number(rawInput.rangeEndSec ?? Math.max(rStart + 0.1, totalDur - 0.1)) || totalDur)
  const frameCount = galleryPaths?.length ?? Math.max(2, Math.min(9, Math.floor(Number(rawInput.frameCount ?? 6) || 6)))

  const outBase = ctx.editorProject
    ? path.join(getEditorRoot(), ctx.editorProject.id, 'agent-vision', 'sheets')
    : path.join(path.dirname(resolved.sourcePath), '.atlas-vision-sheets')
  fs.mkdirSync(outBase, { recursive: true })
  const tag = crypto.randomUUID().slice(0, 8)
  const tempFrames: string[] = []
  const sampledTimes: number[] = []
  const step = frameCount > 1 ? Math.max(0.02, (rEnd - rStart) / (frameCount - 1)) : 0

  try {
    for (let i = 0; i < frameCount; i += 1) {
      const ts = galleryPaths ? 0 : round3(Math.min(Math.max(0, rStart + step * i), Math.max(0, totalDur - 0.04)))
      sampledTimes.push(ts)
      const fPath = path.join(outBase, `_tmp_${tag}_${i}.jpg`)
      const framePath = galleryPaths?.[i] ?? resolved.sourcePath
      const res = await runFfmpegResult(
        [
          '-y',
          '-v',
          'error',
          ...seekArgsFor(framePath, ts),
          '-i',
          framePath,
          '-frames:v',
          '1',
          '-vf',
          'scale=426:240:force_original_aspect_ratio=decrease,pad=426:240:(ow-iw)/2:(oh-ih)/2',
          '-q:v',
          '4',
          fPath,
        ],
        { timeoutMs: 25_000, label: 'FFmpeg · Amostra Contact Sheet (G4)' },
      )
      if (res.code !== 0 || !fs.existsSync(fPath)) {
        throw new Error(`Falha ao extrair quadro ${i} em ${ts.toFixed(2)}s`)
      }
      tempFrames.push(fPath)
    }

    const sheetPath = path.join(outBase, `sheet_${tag}_${frameCount}f.jpg`)
    const cols = frameCount === 1 ? 1 : frameCount <= 4 ? 2 : 3
    const rows = Math.ceil(frameCount / cols)
    // Pad with last frame if grid has trailing empty slot
    while (tempFrames.length < cols * rows) {
      tempFrames.push(tempFrames[tempFrames.length - 1]!)
    }
    if (cols === 1 && rows === 1) {
      fs.copyFileSync(tempFrames[0]!, sheetPath)
    } else {
      const inputs = tempFrames.flatMap((p) => ['-i', p])
      const rowFilters: string[] = []
      for (let r = 0; r < rows; r += 1) {
        const rowInputs = Array.from({ length: cols }, (_, c) => `[${r * cols + c}:v]`).join('')
        rowFilters.push(`${rowInputs}hstack=inputs=${cols}[row${r}]`)
      }
      const vstack =
        rows > 1
          ? `${Array.from({ length: rows }, (_, r) => `[row${r}]`).join('')}vstack=inputs=${rows}[out]`
          : `${rowFilters.pop()!.replace(/\[row0\]$/, '[out]')}`
      const filterComplex = rows > 1 ? [...rowFilters, vstack].join(';') : vstack

      const stitch = await runFfmpegResult(
        ['-y', '-v', 'error', ...inputs, '-filter_complex', filterComplex, '-map', '[out]', '-q:v', '4', sheetPath],
        { timeoutMs: 30_000, label: 'FFmpeg · Composição Contact Sheet (G4)' },
      )
      if (stitch.code !== 0 || !fs.existsSync(sheetPath)) {
        throw new Error(`Falha ao montar folha de contato: ${stitch.stderr.slice(0, 200)}`)
      }
    }

    const budget = { remainingBytes: MAX_MCP_IMAGES_TOTAL_BYTES }
    const imgBlock = encodeJpegAsMcpImage(sheetPath, `Contact sheet ${resolved.sourceLabel}`, budget)
    return {
      status: 'ok',
      requestId,
      data: {
        sourceLabel: resolved.sourceLabel,
        sourcePath: resolved.sourcePath,
        contactSheetPath: sheetPath,
        sha256: sha256FileSafe(sheetPath),
        sizeBytes: fs.statSync(sheetPath).size,
        sampledTimesSec: sampledTimes,
        ...(storyboardPage && storyboardImages
          ? {
              // Ordem de leitura da folha: esquerda → direita, cima → baixo.
              cells: storyboardPage.map((img, i) => ({
                position: i + 1,
                refId: img.refId,
                assetId: img.assetId,
                sceneNumber: img.sceneNumber,
                section: img.section,
                approved: img.approved,
                hasVideo: img.hasVideo,
              })),
              offset: galleryOffset,
              totalImages: storyboardImages.length,
              hasMore: galleryOffset + storyboardPage.length < storyboardImages.length,
            }
          : referencePage && referenceImages
            ? {
                cells: referencePage.map((ref, i) => ({
                  position: i + 1,
                  refId: ref.refId,
                  label: ref.label,
                  category: ref.category,
                  approved: ref.approved,
                  usableAsStartFrame: ref.usableAsStartFrame,
                })),
                offset: galleryOffset,
                totalImages: referenceImages.length,
                hasMore: galleryOffset + referencePage.length < referenceImages.length,
              }
            : {}),
        grid: `${cols}x${rows}`,
        deliveryMode: 'mcp_image_and_workspace_file',
        attachedAsMcpImage: Boolean(imgBlock),
      },
      mcpImages: imgBlock ? [imgBlock] : [],
    }
  } finally {
    const uniq = new Set(tempFrames)
    for (const f of uniq) {
      try {
        if (f.includes(`_tmp_${tag}_`)) fs.rmSync(f, { force: true })
      } catch {
        /* ignore */
      }
    }
  }
}

export function handleAuditTimelineOriginality(
  requestId: string,
  rawInput: Record<string, unknown>,
  ownerUserId: string,
): ToolResultEnvelope {
  const ctx = resolveEditorAndProduction(rawInput, ownerUserId)
  const project = ctx.editorProject
  const linkedRuns = project?.musicProjectId
    ? aiStudioRepository.listAllRuns().filter((run) => run.projectId === project.musicProjectId)
    : []
  if (!project || (linkedRuns.length > 0 && !linkedRuns.some((run) => run.ownerUserId === ownerUserId))) {
    return { status: 'fatal_error', requestId, error: { code: 'EDITOR_ORIGINALITY_PROJECT_UNAVAILABLE', message: 'Produção editorial indisponível para esta sessão.' } }
  }
  const artistId = project.channelId || project.channelName
  const history = artistId ? new CinematicMemoryStore().getComparisonHistory(artistId, project.id) : []
  const report = auditEditorialOriginality(extractTimelineStructuralSignature({
    projectId: project.id, projectName: project.name, timeline: project.timeline,
  }), history.map((entry) => entry.signature))
  const uniqueness = auditProjectUniqueness(project, ownerUserId)
  return { status: 'ok', requestId, data: {
    ...report,
    allVideos: uniqueness,
    ...(uniqueness.unique ? {} : { suggestion: 'Refaça os itens de allVideos.collisions com uma solução própria desta música e audite de novo. Só mantenha o que o usuário pediu ou o que é identidade do artista.' }),
    revision: project.timelineVersion ?? null,
    scope: 'bordas da timeline comparadas com o artista; abertura, encerramento, títulos, fontes, cor, composições e combinações comparadas com todos os vídeos',
    limitation: 'A comparação estrutural aponta semelhanças. A avaliação semântica e perceptual exige observação editorial.',
  } }
}

/** Reutiliza somente a análise técnica de bytes idênticos da mesma prévia; os quadros de
 * inspeção continuam novos e a prova de revisão continua exigida pelo broker. */
const previewTechnicalCache = new Map<string, Promise<{
  probe: Awaited<ReturnType<typeof probeVideoViaFfmpeg>>
  tech: Awaited<ReturnType<typeof analyzeRenderTechnicalSignals>>
}>>()
async function getCachedPreviewTechnicalSignals(file: string, sha: string | null) {
  const key = sha ? path.resolve(file) + ':' + sha : null
  if (key && previewTechnicalCache.has(key)) return previewTechnicalCache.get(key)!
  const pending = Promise.all([probeVideoViaFfmpeg(file), analyzeRenderTechnicalSignals(file)])
    .then(([probe, tech]) => ({ probe, tech }))
  if (key) {
    previewTechnicalCache.set(key, pending)
    while (previewTechnicalCache.size > 32) previewTechnicalCache.delete(previewTechnicalCache.keys().next().value!)
    void pending.then(() => {
      if (sha256FileSafe(file) !== sha) previewTechnicalCache.delete(key)
    }).catch(() => previewTechnicalCache.delete(key))
  }
  return pending
}

export async function handleRenderTimelineProxy(
  requestId: string,
  rawInput: Record<string, unknown>,
  ownerUserId: string,
): Promise<ToolResultEnvelope> {
  const ctx = resolveEditorAndProduction(rawInput, ownerUserId)
  if (!ctx.editorProject) {
    return {
      status: 'fatal_error',
      requestId,
      error: { code: 'EDITOR_PROJECT_NOT_FOUND', message: 'Projeto do Editor não encontrado.' },
    }
  }
  const versioned = aiStudioRepository.getEditorTimelineWithVersion(ctx.editorProject.id)!
  const totalDur = timelineDuration(versioned.timeline)
  const rangeStartSec = round3(Math.max(0, Number(rawInput.rangeStartSec ?? 0)))
  const rawEnd = Number(rawInput.rangeEndSec ?? Math.min(totalDur, rangeStartSec + 8))
  const rangeEndSec = round3(Math.min(totalDur, rawEnd))
  if (!Number.isFinite(rangeStartSec) || !Number.isFinite(rangeEndSec) || rangeEndSec <= rangeStartSec + 0.15) {
    return {
      status: 'fatal_error',
      requestId,
      error: {
        code: 'INVALID_RANGE',
        message: `Intervalo inválido [${rangeStartSec}s..${rangeEndSec}s] para timeline de ${totalDur.toFixed(2)}s.`,
      },
    }
  }
  if (rangeEndSec - rangeStartSec > MAX_PROXY_RANGE_SEC + 0.05) {
    return {
      status: 'fatal_error',
      requestId,
      error: {
        code: 'RANGE_TOO_LONG',
        message: `Prévia por chamada limitada a ${MAX_PROXY_RANGE_SEC}s (solicitado ${(rangeEndSec - rangeStartSec).toFixed(2)}s). Divida em múltiplos intervalos.`,
      },
    }
  }

  const includeAudio = rawInput.includeAudio !== false
  const resolution = rawInput.resolution === 1080 ? 1080 : 720
  const sliced = sliceTimelineForProxyRange(versioned.timeline, rangeStartSec, rangeEndSec, includeAudio)
  if (sliced.clips.length === 0) {
    return {
      status: 'fatal_error',
      requestId,
      error: {
        code: 'EMPTY_RANGE',
        message: `Nenhum clipe renderizável no intervalo [${rangeStartSec.toFixed(2)}s..${rangeEndSec.toFixed(2)}s].`,
      },
    }
  }

  const previewsDir = path.join(getEditorRoot(), ctx.editorProject.id, 'agent-vision', 'previews')
  fs.mkdirSync(previewsDir, { recursive: true })
  const tag = crypto.randomUUID().slice(0, 8)
  const previewPath = path.join(
    previewsDir,
    `proxy_rev${versioned.version}_${Math.round(rangeStartSec * 10)}_${Math.round(rangeEndSec * 10)}_${tag}.mp4`,
  )

  await exportEditorProject({
    projectId: ctx.editorProject.id,
    outputPath: previewPath,
    resolution,
    timelineOverride: sliced,
    skipSetLastExport: true,
    videoOnly: !includeAudio,
    allowPlaceholdersForPreview: true,
    onProgress: () => undefined,
  })

  const previewSha256 = sha256FileSafe(previewPath)
  const [technical, sheetRes] = await Promise.all([
    getCachedPreviewTechnicalSignals(previewPath, previewSha256),
    rawInput.includeContactSheet === false ? Promise.resolve(null) : handleCreateContactSheet(
      `${requestId}-sheet`,
      {
        projectId: ctx.projectId || ctx.editorProject.id,
        editorProjectId: ctx.editorProject.id,
        previewPath,
        frameCount: Math.max(2, Math.min(6, Number(rawInput.contactSheetFrames ?? 6) || 6)),
      },
      ownerUserId,
    ),
  ])

  const { probe, tech } = technical
  const sheetData = (sheetRes?.data ?? {}) as Record<string, unknown>
  return {
    status: 'ok',
    requestId,
    data: {
      editorProjectId: ctx.editorProject.id,
      renderedRevision: versioned.version,
      rangeStartSec,
      rangeEndSec,
      expectedDurationSec: round3(rangeEndSec - rangeStartSec),
      previewPath,
      previewSha256,
      fileSizeBytes: fs.existsSync(previewPath) ? fs.statSync(previewPath).size : 0,
      probe,
      technicalSignals: tech,
      contactSheetPath: sheetData.contactSheetPath ?? null,
      contactSheetSampledTimesSec: sheetData.sampledTimesSec ?? [],
      inspectionScopeNote: rawInput.includeContactSheet === false ? 'Prévia real com métricas técnicas. Use inspect_render para obter quadros uma única vez.' : 'Evidência técnica + folha de contato amostrada + arquivo MP4 real; aprovação artística exige observação do agente e aceite humano.',
    },
    mcpImages: sheetRes?.mcpImages ?? [],
  }
}

export async function handleInspectRender(
  requestId: string,
  rawInput: Record<string, unknown>,
  ownerUserId: string,
): Promise<ToolResultEnvelope> {
  const ctx = resolveEditorAndProduction(rawInput, ownerUserId)
  const resolved = resolveMediaSourceForVision(rawInput, ctx)
  if (!resolved.ok) {
    return { status: 'fatal_error', requestId, error: { code: resolved.code, message: resolved.message } }
  }
  const previewSha256 = sha256FileSafe(resolved.sourcePath)
  const { probe, tech } = await getCachedPreviewTechnicalSignals(resolved.sourcePath, previewSha256)
  const hasExplicitTimes = Array.isArray(rawInput.timesSec) && rawInput.timesSec.length > 0
  const visualRes = hasExplicitTimes
    ? await handleExtractFrames(`${requestId}-frames`, { ...rawInput, previewPath: resolved.sourcePath }, ownerUserId)
    : await handleCreateContactSheet(`${requestId}-sheet`, { ...rawInput, frameCount: rawInput.frameCount ?? 9, previewPath: resolved.sourcePath }, ownerUserId)

  const visual = visualRes.data as { sampledTimesSec?: number[]; frames?: Array<{ attachedAsMcpImage?: boolean; timeSec: number }> } | undefined
  const inspectedTimesSec = visual?.sampledTimesSec ?? visual?.frames?.filter((frame) => frame.attachedAsMcpImage === true).map((frame) => frame.timeSec) ?? []
  return {
    status: visualRes.status === 'ok' ? 'ok' : visualRes.status,
    requestId,
    data: {
      editorProjectId: ctx.editorProject?.id ?? null,
      inspectedTimesSec,
      previewPath: resolved.sourcePath,
      previewSha256,
      probe,
      technicalSignals: tech,
      visualEvidence: visualRes.data ?? null,
      artisticApprovalNote:
        'Telemetria técnica e quadros reais retornados; este relatório não fabrica aprovação artística.',
    },
    mcpImages: visualRes.mcpImages ?? [],
    error: visualRes.error,
  }
}
