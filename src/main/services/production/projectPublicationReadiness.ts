import { getDb } from '../../db/database'
import type { ProjectPublicationReadiness } from '../../../shared/projectClipState'
import type { ProductionCenterData } from '../../../shared/productionCenter'
import type { ReleaseArt, ReleaseTexts } from '../../../shared/releasePackage'
import { hasProjectFolderThumbnail, isReadableProjectImage } from './projectCatalogCovers'

const PRODUCTION_CENTER_PREFIX = 'production_center:v1:'
const RELEASE_PACKAGE_PREFIX = 'release_package:v1:'

type ProjectRow = {
  id: string
  folder_path: string | null
  video_status: string | null
  video_title: string | null
  video_thumbnail_path: string | null
}

type SettingRow = {
  key: string
  value: string
}

type ReleasePackagePartial = {
  texts?: Pick<ReleaseTexts, 'titles'> | null
  art?: Array<Pick<ReleaseArt, 'kind' | 'status' | 'filePath'>>
}

function parseJson<T>(raw: string | undefined): T | null {
  if (!raw) return null
  try {
    return JSON.parse(raw) as T
  } catch {
    return null
  }
}

function readInboxDoneProjectIds(): Set<string> {
  try {
    const rows = getDb()
      .prepare("SELECT project_id FROM music_inbox WHERE status = 'done'")
      .all() as Array<{ project_id: string }>
    return new Set(rows.map((r) => r.project_id))
  } catch {
    return new Set()
  }
}

/**
 * Lê, sem efeitos colaterais, se cada projeto musical já tem título e thumbnail definidos.
 * A varredura rasa da pasta do projeto só roda para vídeos prontos ou agendados sem thumb no banco.
 */
export function readProjectsPublicationReadiness(
  exportedIds: ReadonlySet<string>,
): Record<string, ProjectPublicationReadiness> {
  const db = getDb()
  const projects = db
    .prepare(
      `SELECT p.id, p.folder_path,
        v.status AS video_status,
        v.title AS video_title,
        v.thumbnail_path AS video_thumbnail_path
      FROM projects p
      LEFT JOIN channel_videos v
        ON v.project_id = p.id AND COALESCE(v.publication_kind, 'video') <> 'short'
      WHERE p.project_type = 'music' AND COALESCE(p.workspace, 'music') != 'flow'`,
    )
    .all() as ProjectRow[]

  if (!projects.length) return {}

  const settingsRows = db
    .prepare('SELECT key, value FROM app_settings WHERE key LIKE ? OR key LIKE ?')
    .all(PRODUCTION_CENTER_PREFIX + '%', RELEASE_PACKAGE_PREFIX + '%') as SettingRow[]

  const productionById = new Map<string, ProductionCenterData>()
  const releaseById = new Map<string, ReleasePackagePartial>()
  for (const row of settingsRows) {
    if (row.key.startsWith(PRODUCTION_CENTER_PREFIX)) {
      const parsed = parseJson<ProductionCenterData>(row.value)
      if (parsed) productionById.set(row.key.slice(PRODUCTION_CENTER_PREFIX.length), parsed)
    } else if (row.key.startsWith(RELEASE_PACKAGE_PREFIX)) {
      const parsed = parseJson<ReleasePackagePartial>(row.value)
      if (parsed) releaseById.set(row.key.slice(RELEASE_PACKAGE_PREFIX.length), parsed)
    }
  }

  const inboxDoneIds = readInboxDoneProjectIds()
  const result: Record<string, ProjectPublicationReadiness> = {}

  for (const project of projects) {
    if (project.video_status === 'publicado') {
      result[project.id] = { hasTitle: true, hasThumbnail: true }
      continue
    }

    const center = productionById.get(project.id)
    const release = releaseById.get(project.id)

    const hasTitle = Boolean(
      project.video_title?.trim() ||
        center?.publication?.title?.trim() ||
        (Array.isArray(release?.texts?.titles) && release.texts.titles.some((t) => Boolean(t?.title?.trim()))),
    )

    const artworks = Array.isArray(center?.artworks) ? center.artworks : []
    const primaryThumb = center?.primaryThumbnailId
      ? artworks.find((a) => a.kind === 'thumbnail' && a.id === center.primaryThumbnailId)
      : null
    let hasThumbnail = Boolean(
      isReadableProjectImage(project.video_thumbnail_path) ||
        (primaryThumb && isReadableProjectImage(primaryThumb.filePath)) ||
        artworks.some((a) => a.kind === 'thumbnail' && isReadableProjectImage(a.filePath)),
    )

    const needsFolderCheck =
      !hasThumbnail &&
      Boolean(project.folder_path?.trim()) &&
      (exportedIds.has(project.id) || inboxDoneIds.has(project.id) || project.video_status === 'agendando')

    if (needsFolderCheck) {
      hasThumbnail = hasProjectFolderThumbnail(project.folder_path)
    }

    const hasThumbCandidates =
      !hasThumbnail &&
      Array.isArray(release?.art) &&
      release.art.some((a) => a.kind === 'thumbnail' && a.status === 'ready' && isReadableProjectImage(a.filePath))

    result[project.id] = hasThumbCandidates
      ? { hasTitle, hasThumbnail, hasThumbCandidates: true }
      : { hasTitle, hasThumbnail }
  }

  return result
}
