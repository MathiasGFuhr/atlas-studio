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
 * Projetos com vídeo final exportado em disco: vale a edição ligada ao projeto e a edição
 * que o Atlas Preview cria à parte para as montagens feitas a partir dele.
 */
export function exportedProjectIds(deps: ExportedVideoDeps): Set<string> {
  const exported = deps.listEditorProjects().filter((e) => e.lastExportPath && fs.existsSync(e.lastExportPath))
  const ids = new Set(exported.flatMap((e) => (e.musicProjectId ? [e.musicProjectId] : [])))
  if (!exported.length || !fs.existsSync(deps.previewRoot)) return ids
  const exportedIds = new Set(exported.map((e) => e.id))
  for (const entry of fs.readdirSync(deps.previewRoot, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    const dir = path.join(deps.previewRoot, entry.name)
    const editorProjectId = readJson(path.join(dir, 'video-production', 'state.json'))?.editorProjectId
    if (typeof editorProjectId !== 'string' || !exportedIds.has(editorProjectId)) continue
    const source = readJson(path.join(dir, 'plan.json'))?.sourceProjectId
    if (typeof source === 'string') ids.add(source)
  }
  return ids
}

export function hasFinalExport(projectId: string, deps: ExportedVideoDeps): boolean {
  return exportedProjectIds(deps).has(projectId)
}
