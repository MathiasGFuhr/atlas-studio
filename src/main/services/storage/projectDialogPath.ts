import fs from 'node:fs'
import path from 'node:path'
import type { SelectFolderOptions } from '../../../shared/types'
import { channelRepository } from '../../repositories/channelRepository'
import { projectRepository } from '../../repositories/projectRepository'
import { resolveEnvironmentRoot, resolveProjectsRoot } from './projectFolders'

type ProjectDialogLocation = {
  folderPath?: string | null
  fallbackPaths?: Array<string | null | undefined>
}
type ProjectLocationLookup = (projectId: string) => ProjectDialogLocation | null

/** Fresh check when a picker opens: disks and linked folders can move or disconnect. */
export function firstExistingDialogDirectory(candidates: Array<string | null | undefined>): string | undefined {
  for (const candidate of candidates) {
    if (typeof candidate !== 'string') continue
    const dir = candidate.trim()
    if (!dir || !path.isAbsolute(dir)) continue
    try {
      if (fs.statSync(dir).isDirectory()) return path.resolve(dir)
    } catch {
      // Missing, inaccessible or disconnected volumes are not passed to Electron.
    }
  }
  return undefined
}

function lookupProjectLocation(projectId: string): ProjectDialogLocation | null {
  const project = projectRepository.get(projectId)
  if (!project) return null
  return {
    folderPath: project.projectFolderPath,
    fallbackPaths: [
      project.channelId ? channelRepository.get(project.channelId)?.folderPath : null,
      resolveEnvironmentRoot(project.projectType),
      resolveProjectsRoot(),
    ],
  }
}

/**
 * The caller names the project its picker belongs to, not whichever project was opened last.
 * Always resolve the latest persisted folder. A supplied defaultPath is only a fallback;
 * selecting files never changes the project's folder association.
 */
export function resolveProjectDialogPath(
  options?: SelectFolderOptions,
  lookup: ProjectLocationLookup = lookupProjectLocation,
): string | undefined {
  const projectId = typeof options?.projectId === 'string' ? options.projectId.trim() : ''
  const project = projectId ? lookup(projectId) : null
  return firstExistingDialogDirectory([
    project?.folderPath,
    options?.defaultPath,
    ...(project?.fallbackPaths ?? []),
  ])
}
