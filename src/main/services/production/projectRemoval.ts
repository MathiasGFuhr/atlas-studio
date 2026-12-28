import fs from 'node:fs'
import path from 'node:path'
import { shell } from 'electron'
import { MUSIC_PROJECT_HAS_PUBLICATION_ERROR, type Project, type ProjectRemovalItem, type RemoveProjectOptions } from '../../../shared/types'
import { getUserDataPath } from '../../paths'
import { channelRepository } from '../../repositories/channelRepository'
import { editorRepository } from '../../repositories/editorRepository'
import { musicRepository } from '../../repositories/musicRepository'
import { readProductionFlowLink } from '../../repositories/productionCenterRepository'
import { projectRepository } from '../../repositories/projectRepository'
import { assertPreviewRemovable, deletePreview, editorsUsingPreview, listPreviewSources } from '../atlasPreview/AtlasPreviewService'
import { assertPreviewConceptIdle } from '../atlasPreview/previewConceptService'
import { cancelPreviewVoices } from '../atlasPreview/previewVoiceService'
import { removeEditorProjectFiles } from '../editor/editorMedia'
import { logger } from '../logging/logger'
import { removeProject } from '../videos/musicVideoProjectService'
import { assertNoActiveGeneration } from '../videos/projectActiveGeneration'
import { releaseFlowProjectId } from './releasePackageService'

const toTrash = (dir: string) => shell.trashItem(dir)
const trackDir = (id: string) => path.join(getUserDataPath(), 'music', id)
const attempt = <T>(read: () => T): T | null => { try { return read() } catch { return null } }

/** Tudo o que o Atlas criou a partir deste projeto e que apareceria sozinho em outra tela. */
function derivedFrom(project: Project) {
  if (project.workspace === 'flow') return { previews: [], flows: [], editors: [], tracks: [] }
  const previews = listPreviewSources(project.id)
  const flowIds = new Set([attempt(() => readProductionFlowLink(project.id)), attempt(() => releaseFlowProjectId(project.id))])
  const flows = [...flowIds].flatMap((id) => {
    const flow = id ? projectRepository.get(id) : null
    return flow?.workspace === 'flow' && !previews.some((p) => p.flowProjectId === flow.id) ? [flow] : []
  })
  // Edição que usa os vídeos da montagem mas pertence a outro projeto não entra: a exclusão é recusada.
  const using = new Set(previews.flatMap((p) => editorsUsingPreview(p.id)).filter((e) => !e.musicProjectId).map((e) => e.id))
  const editors = editorRepository.listProjects().filter((e) => e.musicProjectId === project.id || using.has(e.id))
  return { previews, flows, editors, tracks: musicRepository.list({ projectId: project.id }) }
}

/** O que sai junto, para a confirmação dizer antes. */
export function describeProjectRemoval(id: string): ProjectRemovalItem[] {
  const project = projectRepository.get(id)
  if (!project) return []
  const { previews, flows, editors, tracks } = derivedFrom(project)
  return ([['Atlas Preview', previews], ['Atlas Flow', flows], ['Editor', editors], ['Faixas', tracks]] as const)
    .filter(([, items]) => items.length)
    .map(([label, items]) => ({ label, value: items.map((item) => item.name).join(', ') }))
}

/** A pasta da faixa vai para a Lixeira. Se outra edição ainda toca esse áudio, a faixa fica. */
async function removeTrack(id: string): Promise<void> {
  const dir = trackDir(id), base = path.resolve(dir).toLowerCase() + path.sep
  if (editorRepository.listProjects().some((e) => editorRepository.listAssets(e.id).some((a) => path.resolve(a.sourcePath).toLowerCase().startsWith(base)))) return
  try {
    if (fs.existsSync(dir)) await toTrash(dir)
    musicRepository.remove(id)
  } catch (error) {
    logger.warn('project_removal.track_kept', { trackId: id, error: String(error) })
  }
}

/**
 * Exclui o projeto e tudo o que saiu dele. As travas são conferidas antes de apagar qualquer coisa,
 * e o que depende da Lixeira vai primeiro: se ela recusar, o projeto continua no Atlas.
 */
export async function removeProjectEverywhere(id: string, options: RemoveProjectOptions = {}): Promise<boolean> {
  const project = projectRepository.get(id)
  if (!project) return false
  const { previews, flows, editors, tracks } = derivedFrom(project)
  const removedEditors = new Set(editors.map((e) => e.id))
  if (channelRepository.getVideoByProjectId(id) && !options.alsoRemovePublication) throw new Error(MUSIC_PROJECT_HAS_PUBLICATION_ERROR)
  for (const projectId of [id, ...flows.map((f) => f.id)]) assertNoActiveGeneration(projectId)
  for (const preview of previews) {
    assertPreviewConceptIdle(preview.id)
    assertPreviewRemovable(preview.id, removedEditors)
  }

  for (const preview of previews) {
    cancelPreviewVoices(preview.id)
    await deletePreview(preview.id, toTrash, removedEditors)
  }
  for (const editor of editors) {
    editorRepository.removeProject(editor.id)
    removeEditorProjectFiles(editor.id)
  }
  for (const flow of flows) removeProject(flow.id, { alsoRemovePublication: true })
  const removed = removeProject(id, options)
  for (const track of tracks) await removeTrack(track.id)
  return removed
}

/**
 * Tira as montagens que sobraram de projetos excluídos antes desta regra.
 * A faixa ainda existir, sem projeto, é a prova da exclusão: um banco restaurado de um backup antigo não tem nenhum dos dois.
 */
export async function sweepDeletedProjectPreviews(): Promise<number> {
  let removed = 0
  for (const preview of listPreviewSources()) {
    try {
      const track = musicRepository.get(preview.trackId)
      if (projectRepository.get(preview.sourceProjectId) || !track || track.projectId) continue
      assertPreviewConceptIdle(preview.id)
      await deletePreview(preview.id, toTrash)
      await removeTrack(track.id)
      removed++
      logger.info('project_removal.leftover_preview_removed', { previewId: preview.id })
    } catch (error) {
      logger.warn('project_removal.leftover_preview_kept', { previewId: preview.id, error: String(error) })
    }
  }
  return removed
}
