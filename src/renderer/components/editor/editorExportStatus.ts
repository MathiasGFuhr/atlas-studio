import type { EditorExportJob } from '@shared/editor/exportJob'
import type { EditorProject } from '@shared/editor/types'

export type EditorExportStatus = {
  exported: boolean
  outputPath: string | null
  exportedAt: string | null
}

export function exportFileName(filePath: string | null | undefined): string {
  const cleaned = String(filePath ?? '').trim().replace(/[\\/]+$/, '')
  if (!cleaned) return ''
  const parts = cleaned.split(/[\\/]/)
  return parts[parts.length - 1] || cleaned
}

export function formatExportTimestamp(iso: string | null | undefined): string {
  const raw = String(iso ?? '').trim()
  if (!raw) return ''
  const date = new Date(raw)
  if (Number.isNaN(date.getTime())) return ''
  const day = String(date.getDate()).padStart(2, '0')
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const hours = String(date.getHours()).padStart(2, '0')
  const minutes = String(date.getMinutes()).padStart(2, '0')
  return `${day}/${month} às ${hours}:${minutes}`
}

export function initialEditorExportStatus(
  project: Pick<EditorProject, 'lastExportPath' | 'lastExportExists' | 'lastExportAt'>,
): EditorExportStatus {
  const outputPath = project.lastExportPath?.trim() || null
  const exported = Boolean(outputPath && project.lastExportExists === true)
  return {
    exported,
    outputPath: exported ? outputPath : null,
    exportedAt: exported ? (project.lastExportAt ?? null) : null,
  }
}

export function mergeLiveEditorExportStatus(
  current: EditorExportStatus,
  job: EditorExportJob | null | undefined,
): EditorExportStatus {
  if (job?.status === 'done' && job.mode === 'single' && !job.isRange && job.outputPath?.trim()) {
    return {
      exported: true,
      outputPath: job.outputPath.trim(),
      exportedAt: new Date(job.updatedAt).toISOString(),
    }
  }
  return current
}
