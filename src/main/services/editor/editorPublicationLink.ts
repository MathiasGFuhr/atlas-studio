import { getDb } from '../../db/database'
import { channelRepository } from '../../repositories/channelRepository'
import { editorRepository } from '../../repositories/editorRepository'
import { productionCenterRepository } from '../../repositories/productionCenterRepository'
import { projectRepository } from '../../repositories/projectRepository'
import { folderExists } from '../storage/projectFolders'
import { previewSourceMusic } from './editorDeliveryStorage'
import type { EditorProject } from '../../../shared/editor/types'
import type { Project } from '../../../shared/types'

const EXPORT_PREFIX = 'editor_delivery_folder:v1:'

function readSavedEditorDeliveryFolder(editorProjectId: string): string | null {
  try {
    const row = getDb()
      .prepare('SELECT value FROM app_settings WHERE key = ?')
      .get(EXPORT_PREFIX + editorProjectId) as { value: string } | undefined
    const value = row?.value?.trim() || null
    return value && folderExists(value) ? value : null
  } catch {
    return null
  }
}

/**
 * Ensures an editor montage is linked to one music project so its publication draft,
 * automatic thumbnail sync, and calendar schedule stay unified across Editor,
 * ProductionCenter (Aba Publicação), and ChannelCalendarPage without creating
 * a duplicate empty editor project.
 */
export function ensurePublicationProjectForEditor(
  editorProjectId: string,
  preferredChannelId?: string | null,
): { editorProject: EditorProject; musicProject: Project; createdMusicProject: boolean } {
  const editor = editorRepository.getProject(String(editorProjectId ?? '').trim())
  if (!editor) throw new Error('Projeto de edição não encontrado.')

  const requestedChannelId = preferredChannelId?.trim() || null
  if (requestedChannelId) {
    const channel = channelRepository.get(requestedChannelId)
    if (!channel) throw new Error('Cantor não encontrado.')
  }

  if (editor.musicProjectId) {
    let existing = projectRepository.get(editor.musicProjectId)
    if (existing && existing.workspace !== 'flow') {
      const targetChannelId = existing.channelId || requestedChannelId || editor.channelId || null
      if (!existing.channelId && targetChannelId) {
        existing = projectRepository.update(existing.id, { channelId: targetChannelId }) ?? existing
      }
      const nextEditor =
        !editor.channelId && targetChannelId
          ? (editorRepository.updateProject(editor.id, { channelId: targetChannelId }) ?? editor)
          : editor
      return { editorProject: nextEditor, musicProject: existing, createdMusicProject: false }
    }
  }

  const channelId = requestedChannelId || editor.channelId || null
  if (!channelId) {
    throw new Error('Escolha um cantor para vincular a publicação ao calendário.')
  }
  const channel = channelRepository.get(channelId)
  if (!channel) throw new Error('Cantor não encontrado.')

  const previewFolder = previewSourceMusic(editor)?.projectFolderPath
  const savedFolder = previewFolder && folderExists(previewFolder) ? previewFolder : readSavedEditorDeliveryFolder(editor.id)
  let musicProject: Project | null = null
  let createdMusicProject = false

  if (savedFolder) {
    const byFolder = projectRepository.getByFolderPath(savedFolder, { musicOnly: true })
    if (byFolder && (!byFolder.channelId || byFolder.channelId === channel.id)) {
      const otherEditor = editorRepository.findByMusicProjectId(byFolder.id)
      if (!otherEditor || otherEditor.id === editor.id) {
        musicProject = byFolder.channelId
          ? byFolder
          : (projectRepository.update(byFolder.id, { channelId: channel.id }) ?? byFolder)
      }
    }
  }

  if (!musicProject) {
    musicProject = projectRepository.create({
      name: editor.name.trim() || 'Nova música',
      projectType: 'music',
      channelId: channel.id,
      projectFolderPath: savedFolder,
      workspace: 'music',
    })
    createdMusicProject = true
  }

  const updatedEditor =
    editorRepository.updateProject(editor.id, {
      musicProjectId: musicProject.id,
      channelId: channel.id,
    }) ?? editor

  try {
    productionCenterRepository.mutate(musicProject.id, {
      kind: 'choose_editor',
      editorProjectId: updatedEditor.id,
    })
  } catch {
    /* vínculo principal na central é opcional e idempotente */
  }

  return { editorProject: updatedEditor, musicProject, createdMusicProject }
}
