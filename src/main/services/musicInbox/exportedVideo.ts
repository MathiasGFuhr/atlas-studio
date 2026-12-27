import fs from 'node:fs'
import path from 'node:path'

export type ExportedVideoDeps = {
  previewRoot: string
  listEditorProjects: () => Array<{ id: string; musicProjectId?: string | null; lastExportPath?: string | null }>
}

function readJson(file: string): Record<string, unknown> | null {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>
  } catch {
    return null
  }
}

/**
 * O projeto tem vídeo final exportado em disco? Vale a edição ligada ao projeto e a edição
 * que o Atlas Preview cria à parte para as montagens feitas a partir dele.
 */
export function hasFinalExport(projectId: string, deps: ExportedVideoDeps): boolean {
  const exported = deps.listEditorProjects().filter((e) => e.lastExportPath && fs.existsSync(e.lastExportPath))
  if (exported.some((e) => e.musicProjectId === projectId)) return true
  if (!exported.length || !fs.existsSync(deps.previewRoot)) return false
  const exportedIds = new Set(exported.map((e) => e.id))
  return fs.readdirSync(deps.previewRoot, { withFileTypes: true }).some((entry) => {
    if (!entry.isDirectory()) return false
    const dir = path.join(deps.previewRoot, entry.name)
    const editorProjectId = readJson(path.join(dir, 'video-production', 'state.json'))?.editorProjectId
    if (typeof editorProjectId !== 'string' || !exportedIds.has(editorProjectId)) return false
    return readJson(path.join(dir, 'plan.json'))?.sourceProjectId === projectId
  })
}
