/**
 * Persistência atômica das Sessões Autônomas do Atlas AI Director.
 *
 * - Garante que prompt original, IA selecionada, modelo canônico, permissões,
 *   telemetria MCP, decisões criativas, estado operacional e resultados sobrevivam
 *   ao fechamento do painel, troca de telas e reinício completo do Atlas Studio.
 * - Isolamento absoluto por projeto (suporta múltiplas produções concorrentes sem colisão).
 */

import fs from 'node:fs'
import path from 'node:path'
import {
  normalizeCreativeDirectorSessionSnapshot,
  type CreativeDirectorSessionSnapshot,
} from '../../../shared/creativeEngine/sessionContracts'
import { getUserDataPath } from '../../paths'

function safeProjectKey(raw: string): string {
  return String(raw ?? '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 96) || 'default'
}

export class CreativeDirectorSessionStore {
  private readonly rootDirOverride?: string

  constructor(rootDir?: string) {
    this.rootDirOverride = rootDir ? path.resolve(rootDir) : undefined
  }

  private resolveRootDir(): string {
    if (this.rootDirOverride) return this.rootDirOverride
    return path.resolve(getUserDataPath(), 'creative-engine', 'director-sessions')
  }

  private projectFilePath(projectId: string): string {
    return path.join(this.resolveRootDir(), `${safeProjectKey(projectId)}.json`)
  }

  saveSession(snapshot: CreativeDirectorSessionSnapshot): CreativeDirectorSessionSnapshot {
    const dir = this.resolveRootDir()
    fs.mkdirSync(dir, { recursive: true })
    const stamped: CreativeDirectorSessionSnapshot = normalizeCreativeDirectorSessionSnapshot({
      ...snapshot,
      updatedAt: new Date().toISOString(),
    })
    const target = this.projectFilePath(stamped.projectId)
    const tmp = `${target}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 6)}.tmp`
    fs.writeFileSync(tmp, JSON.stringify(stamped, null, 2), 'utf8')
    try {
      fs.renameSync(tmp, target)
    } catch {
      fs.copyFileSync(tmp, target)
      try {
        fs.unlinkSync(tmp)
      } catch {
        /* ignore */
      }
    }
    return stamped
  }

  getLatestSessionForProject(projectId: string): CreativeDirectorSessionSnapshot | null {
    const file = this.projectFilePath(projectId)
    if (!fs.existsSync(file)) return null
    try {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as CreativeDirectorSessionSnapshot
      return parsed?.sessionId ? normalizeCreativeDirectorSessionSnapshot(parsed) : null
    } catch {
      return null
    }
  }

  listSessions(opts: { activeOnly?: boolean } = {}): CreativeDirectorSessionSnapshot[] {
    const dir = this.resolveRootDir()
    if (!fs.existsSync(dir)) return []
    const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json'))
    const sessions: CreativeDirectorSessionSnapshot[] = []
    for (const fname of files) {
      try {
        const parsed = JSON.parse(
          fs.readFileSync(path.join(dir, fname), 'utf8'),
        ) as CreativeDirectorSessionSnapshot
        if (!parsed?.sessionId) continue
        if (
          opts.activeOnly &&
          (parsed.status === 'completed' || parsed.status === 'cancelled' || parsed.status === 'failed')
        ) {
          continue
        }
        sessions.push(normalizeCreativeDirectorSessionSnapshot(parsed))
      } catch {
        /* ignora arquivo corrompido isoladamente */
      }
    }
    return sessions.sort((a, b) => (b.updatedAt ?? b.startedAt).localeCompare(a.updatedAt ?? a.startedAt))
  }

  listResumableSessionsOnBoot(): CreativeDirectorSessionSnapshot[] {
    return this.listSessions({ activeOnly: true }).filter(
      (s) => !s.pausedByUser && !s.cancelledByUser && s.status === 'running',
    )
  }
}

export const defaultCreativeDirectorSessionStore = new CreativeDirectorSessionStore()

