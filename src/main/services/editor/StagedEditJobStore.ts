/**
 * Persistência da edição em etapas: um JSON atômico por projeto em
 * `%userData%/editor-staged-edits/` (mesmo padrão de `EditorConversationStore`).
 * Gravado a cada transição de etapa, permite retomar depois de fechar o Atlas.
 */

import fs from 'node:fs'
import path from 'node:path'
import type { StagedEditJob } from '../../../shared/editor/stagedEdit'
import { getUserDataPath } from '../../paths'

export class StagedEditJobStore {
  private readonly rootDirOverride?: string

  constructor(rootDir?: string) {
    this.rootDirOverride = rootDir ? path.resolve(rootDir) : undefined
  }

  private filePath(projectId: string): string {
    const root = this.rootDirOverride ?? path.resolve(getUserDataPath(), 'editor-staged-edits')
    const key = projectId.trim().replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 96) || 'default'
    return path.join(root, `${key}.json`)
  }

  get(projectId: string): StagedEditJob | null {
    try {
      const parsed = JSON.parse(fs.readFileSync(this.filePath(projectId), 'utf8')) as StagedEditJob
      if (parsed?.schemaVersion !== 1 || parsed.projectId !== projectId || !Array.isArray(parsed.stages)) return null
      return parsed
    } catch {
      return null
    }
  }

  save(job: StagedEditJob): StagedEditJob {
    const stamped: StagedEditJob = { ...job, updatedAt: new Date().toISOString() }
    const target = this.filePath(job.projectId)
    fs.mkdirSync(path.dirname(target), { recursive: true })
    const tmp = `${target}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`
    fs.writeFileSync(tmp, JSON.stringify(stamped, null, 2), 'utf8')
    try {
      fs.renameSync(tmp, target)
    } catch {
      fs.copyFileSync(tmp, target)
      fs.rmSync(tmp, { force: true })
    }
    return stamped
  }
}
