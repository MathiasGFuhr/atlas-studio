import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { projectRepository } from '../../repositories/projectRepository'
import { editorRepository } from '../../repositories/editorRepository'
import { musicRepository } from '../../repositories/musicRepository'
import { automationRunning, type PreviewProject } from '../../../shared/atlasPreview/contracts'
import { SHOW_MAX_SONGS, SHOW_MIN_SONGS, SHOW_PRESET, staleShowVisual, type PreviewShow, type PreviewShowView, type ShowSong, type ShowSongState } from '../../../shared/atlasPreview/show'
import type { PreviewVideoProduction } from '../../../shared/atlasPreview/videoProduction'
import { assertPreviewRemovable, automaticWorking, createPreview, deletePreview, getPreviewProjectDir, readPreviewPlan } from './AtlasPreviewService'
import { tryReadJsonDurable } from './durableJson'
import { getShowDir, readShow, writeShow } from './PreviewShowStore'
import { getPreviewConcept } from './previewConceptService'
import { readVideoFlags } from './previewVideoReview'
import { readPreviewVoices } from './previewVoiceStore'

export const readVideoState = (previewId: string) => tryReadJsonDurable<PreviewVideoProduction>(path.join(getPreviewProjectDir(previewId), 'video-production', 'state.json'))

/** Na dupla, cada música precisa dizer quem canta. Quem nunca pediu a escuta segue com os dois juntos. */
function voicesPending(show: PreviewShow, previewId: string): boolean {
  if (!show.secondaryChannelId) return false
  const voices = readPreviewVoices(getPreviewProjectDir(previewId), previewId)
  return voices.status !== 'idle' && (voices.status !== 'confirmed' || voices.secondaryChannelId !== show.secondaryChannelId)
}

function songState(show: PreviewShow, p: PreviewProject, video: PreviewVideoProduction | null): ShowSongState {
  const a = p.automation
  // Na principal, a ideia ainda é conversa da pessoa com a IA.
  if (!a && p.id !== show.leadId && getPreviewConcept(p.id).stage) return 'creating'
  if (!a) return show.notes[p.id] ? 'problem' : voicesPending(show, p.id) ? 'needs-voices' : 'waiting'
  if (a.status === 'failed') return 'problem'
  if (a.status === 'paused') return 'paused'
  if (automationRunning(a)) return automaticWorking(p.id) ? 'creating' : 'paused'
  if (p.approvedRevision !== p.revision) return 'review'
  if (!video || video.revision !== p.revision) return 'approved'
  if (video.status === 'running') return 'videos'
  if (video.status === 'failed' || video.status === 'uncertain') return 'problem'
  return video.scenes.filter((s) => s.status !== 'skipped').every((s) => s.status === 'ready') ? 'ready' : 'approved'
}

function showSong(show: PreviewShow, previewId: string, lead: PreviewProject | null): ShowSong | null {
  let p: PreviewProject
  try { p = readPreviewPlan(previewId) } catch { return null }
  const video = readVideoState(previewId)
  const scenes = video?.revision === p.revision ? video.scenes.filter((s) => s.status !== 'skipped') : []
  const state = songState(show, p, video)
  // Um aviso de antes não vale para a música que voltou a gerar ou já terminou.
  const note = (['videos', 'ready'].includes(state) ? undefined : show.notes[previewId]) ?? (p.automation?.status === 'failed' ? p.automation.error : video?.revision === p.revision ? video?.error : undefined)
  return {
    previewId, name: p.name, duration: p.duration, state, staleVisual: Boolean(lead && staleShowVisual(lead, p).length),
    ...(note ? { note } : {}), scenes: scenes.length || p.scenes.length, readyVideos: scenes.filter((s) => s.status === 'ready').length,
    canGenerate: p.approvedRevision === p.revision && !automationRunning(p.automation) && !(video?.status === 'running' || (video?.revision === p.revision && video.status === 'complete')),
    ...(scenes.length ? readVideoFlags(previewId) : { flags: [], unchecked: 0, pending: 0 }),
    started: Boolean(p.automation),
  }
}

function missingVisual(lead: PreviewProject | null): string[] {
  const a = lead?.automation
  if (a?.status !== 'review' || a.references.some((j) => ['queued', 'running'].includes(j.status))) return []
  return a.references.filter((j) => j.status !== 'ready' || !j.referenceId).map((j) => j.title)
}

export function showView(show: PreviewShow): PreviewShowView {
  let lead: PreviewProject | null = null
  try { lead = readPreviewPlan(show.leadId) } catch { /* a música principal aparece como ausente na lista */ }
  const songs = show.songs.flatMap((id) => showSong(show, id, lead) ?? [])
  const missing = songs.filter((s) => s.state !== 'ready').map((s) => s.name)
  let proofStale = false
  if (show.proof && show.proof.status !== 'approved') {
    try { const p = readPreviewPlan(show.proof.previewId); proofStale = p.revision !== show.proof.revision || p.approvedRevision !== p.revision } catch { proofStale = true }
  }
  // O projeto pode ter sido apagado no Editor.
  const { editorProjectId, ...rest } = show
  const shown = editorProjectId && !editorRepository.getProject(editorProjectId) ? rest : show
  return { show: shown, songs, missing, proofStale, visualMissing: missingVisual(lead), canAssemble: !missing.length && songs.length === show.songs.length }
}
export const getShow = (id: string): PreviewShowView => showView(readShow(id))

export async function createShow(input: { name: string; songs: { projectId: string; trackId: string }[]; secondaryChannelId: string | null }): Promise<PreviewShowView> {
  if (input.songs.length < SHOW_MIN_SONGS || input.songs.length > SHOW_MAX_SONGS) throw new Error('Um show tem de 2 a 4 músicas.')
  if (new Set(input.songs.map((s) => s.trackId)).size !== input.songs.length) throw new Error('Esta música já está no show.')
  const sources = input.songs.map((s) => projectRepository.get(s.projectId))
  if (sources.some((s) => !s)) throw new Error('Uma das músicas não existe mais. Atualize a lista.')
  const channelId = sources[0]!.channelId ?? null
  if (!channelId) throw new Error('Escolha músicas de um cantor cadastrado.')
  if (sources.some((s) => (s!.channelId ?? null) !== channelId)) throw new Error('Todas as músicas do show precisam ser do mesmo cantor.')
  const id = randomUUID(), previews = input.songs.map(() => randomUUID()), at = new Date().toISOString()
  try {
    for (const [i, song] of input.songs.entries()) {
      try {
        await createPreview({ ...song, mode: 'automatic', importLive: false, secondaryChannelId: input.secondaryChannelId, show: { id, previewId: previews[i]! } })
      } catch (error) {
        const name = musicRepository.get(song.trackId)?.name ?? `música ${i + 1}`
        throw new Error(`O show não foi criado por causa de "${name}": ${error instanceof Error ? error.message : String(error)}`)
      }
    }
    return showView(writeShow({
      schemaVersion: 1, id, name: input.name.trim().slice(0, 120) || `Show · ${sources[0]!.channelName ?? 'ao vivo'}`,
      channelId, secondaryChannelId: input.secondaryChannelId, leadId: previews[0]!, songs: previews,
      images: 'idle', videos: { status: 'idle', queue: [] }, preset: SHOW_PRESET, notes: {}, deliveryNumber: 1, createdAt: at, updatedAt: at,
    }))
  } catch (error) {
    // Pastas criadas agora, com cópias: a música original não é tocada.
    for (const dir of [...previews.map(getPreviewProjectDir), getShowDir(id)]) fs.rmSync(dir, { recursive: true, force: true })
    throw error
  }
}

export function reorderShow(id: string, songs: string[]): PreviewShowView {
  const show = readShow(id)
  if (songs.length !== show.songs.length || new Set(songs).size !== songs.length || songs.some((s) => !show.songs.includes(s))) throw new Error('A lista precisa ter as mesmas músicas do show.')
  show.songs = songs
  return showView(writeShow(show))
}

/** Confere todas antes de mandar a primeira para a Lixeira. Os projetos musicais ficam. */
export async function deleteShow(id: string, trash: (dir: string) => Promise<void>): Promise<void> {
  const show = readShow(id)
  if (show.images === 'running' || show.videos.status === 'running' || show.proof?.status === 'running') throw new Error('Pause o show antes de excluir.')
  const songs = show.songs.filter((song) => { try { readPreviewPlan(song); return true } catch { return false /* já saiu numa tentativa anterior */ } })
  for (const song of songs) assertPreviewRemovable(song, undefined, true)
  for (const song of songs) await deletePreview(song, trash, undefined, true)
  await trash(getShowDir(id))
}
