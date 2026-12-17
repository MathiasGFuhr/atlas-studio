/**
 * Persistência atômica de sessões da Expansão Cinematográfica Autônoma.
 *
 * - Permite retomar a direção cinematográfica após reinício do Atlas Studio sem manter uma
 *   única sessão do Claude aberta durante gerações remotas longas no Google Flow.
 * - Mantém isolamento completo por produção (seguro para 10+ produções simultâneas).
 * - Reaproveita o SQLite existente (`ai_studio_production_queues` e `ai_studio_flow_project_bindings`)
 *   para fila e vínculos remotos; este store persiste apenas o estado rico da sessão de direção.
 */

import fs from 'node:fs'
import path from 'node:path'
import type {
  CinematicBrollExpansionRequestRecord,
  CinematicExpansionSessionState,
} from '../../../shared/creativeEngine/cinematicExpansion'
import { getUserDataPath } from '../../paths'

function safeKey(raw: string): string {
  return String(raw ?? '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 96) || 'default'
}

export class CinematicExpansionStore {
  private readonly rootDirOverride?: string

  constructor(rootDir?: string) {
    this.rootDirOverride = rootDir ? path.resolve(rootDir) : undefined
  }

  private resolveRootDir(): string {
    if (this.rootDirOverride) return this.rootDirOverride
    return path.resolve(getUserDataPath(), 'creative-engine', 'expansion-sessions')
  }

  private sessionFilePath(sessionId: string): string {
    return path.join(this.resolveRootDir(), `${safeKey(sessionId)}.json`)
  }

  saveSession(session: CinematicExpansionSessionState): CinematicExpansionSessionState {
    const dir = this.resolveRootDir()
    fs.mkdirSync(dir, { recursive: true })
    const stamped: CinematicExpansionSessionState = {
      ...session,
      updatedAt: new Date().toISOString(),
    }
    const target = this.sessionFilePath(stamped.sessionId)
    const tmp = `${target}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 6)}.tmp`
    fs.writeFileSync(tmp, JSON.stringify(stamped, null, 2), 'utf8')
    try {
      fs.renameSync(tmp, target)
    } catch {
      // Fallback seguro em caso de contenção momentânea no Windows
      fs.copyFileSync(tmp, target)
      try {
        fs.unlinkSync(tmp)
      } catch {
        /* ignore */
      }
    }
    return stamped
  }

  getSession(sessionId: string): CinematicExpansionSessionState | null {
    const file = this.sessionFilePath(sessionId)
    if (!fs.existsSync(file)) return null
    try {
      return JSON.parse(fs.readFileSync(file, 'utf8')) as CinematicExpansionSessionState
    } catch {
      return null
    }
  }

  listSessions(filter?: {
    editorProjectId?: string
    runId?: string
    productionId?: string
    activeOnly?: boolean
  }): CinematicExpansionSessionState[] {
    const dir = this.resolveRootDir()
    if (!fs.existsSync(dir)) return []
    const files = fs
      .readdirSync(dir)
      .filter((f) => f.endsWith('.json'))
    const sessions: CinematicExpansionSessionState[] = []
    for (const fname of files) {
      try {
        const parsed = JSON.parse(fs.readFileSync(path.join(dir, fname), 'utf8')) as CinematicExpansionSessionState
        if (!parsed?.sessionId) continue
        if (filter?.editorProjectId && parsed.editorProjectId !== filter.editorProjectId) continue
        if (filter?.runId && parsed.runId !== filter.runId) continue
        if (filter?.productionId && parsed.productionId !== filter.productionId) continue
        if (
          filter?.activeOnly &&
          (parsed.phase === 'completed' || parsed.phase === 'cancelled' || parsed.phase === 'failed')
        ) {
          continue
        }
        sessions.push(parsed)
      } catch {
        /* ignora arquivo corrompido isoladamente sem afetar outras produções */
      }
    }
    return sessions.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  }

  getLatestSessionForEditorProject(editorProjectId: string): CinematicExpansionSessionState | null {
    const list = this.listSessions({ editorProjectId })
    return list.find((s) => !(s.phase === 'cancelled' && s.requests.length === 0)) ?? list[0] ?? null
  }

  getLatestSessionForRun(runId: string): CinematicExpansionSessionState | null {
    const list = this.listSessions({ runId })
    return list[0] ?? null
  }

  listResumableSessionsOnBoot(): CinematicExpansionSessionState[] {
    return this.listSessions({ activeOnly: true }).filter(
      (s) =>
        s.phase !== 'paused' &&
        // P12-R09-04: planos assistidos não aprovados (`phase_a_planning`) jamais disparam Flow automaticamente no boot!
        s.phase !== 'phase_a_planning' &&
        !s.pausedAt &&
        !s.cancelledAt,
    )
  }

  updateRequestInSession(
    sessionId: string,
    expansionId: string,
    updater: (req: CinematicBrollExpansionRequestRecord) => CinematicBrollExpansionRequestRecord,
  ): CinematicExpansionSessionState | null {
    const session = this.getSession(sessionId)
    if (!session) return null
    const now = new Date().toISOString()
    let found = false
    const nextRequests = session.requests.map((r) => {
      if (r.expansionId !== expansionId) return r
      found = true
      return {
        ...updater(r),
        updatedAt: now,
      }
    })
    if (!found) return session
    const achievedApprovedCount = nextRequests.filter(
      (r) => r.status === 'approved' || r.status === 'imported_to_timeline',
    ).length
    const importedCount = nextRequests.filter((r) => r.status === 'imported_to_timeline').length
    const project = nextRequests.find((r) => r.expansionId === expansionId && r.remoteFlowProjectId)
    return this.saveSession({
      ...session,
      boundRemoteFlowProjectId: session.boundRemoteFlowProjectId ?? project?.remoteFlowProjectId ?? null,
      boundRemoteFlowProjectUrl: session.boundRemoteFlowProjectUrl ?? project?.remoteFlowProjectUrl ?? null,
      requests: nextRequests,
      achievedApprovedCount,
      importedCount,
      updatedAt: now,
    })
  }
}

export const defaultCinematicExpansionStore = new CinematicExpansionStore()
