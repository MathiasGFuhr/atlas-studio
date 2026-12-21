import { parseDateKey } from '@shared/channelVideos'
import type {
  ProductionArtworkView,
  ProductionCenterSnapshot,
  ProductionPublicationDraft,
} from '@shared/productionCenter'
import type { ChannelVideoStatus, Project } from '@shared/types'

export type EditorPublicationFormValues = {
  title: string
  description: string
  scheduledDate: string
}

export type EditorPublicationSummary = {
  musicProjectId: string | null
  scheduledVideoId: string | null
  scheduledDate: string
  status: ChannelVideoStatus | null
  dirty: boolean
  hasThumbnail: boolean
}

export function resolveEditorPublicationForm(
  snapshot: ProductionCenterSnapshot | null,
  musicProject: Project | null,
): EditorPublicationFormValues {
  const pub = snapshot?.data.publication
  return {
    title: pub?.title || musicProject?.scheduledVideoTitle || '',
    description: pub?.description || musicProject?.scheduledVideoDescription || '',
    scheduledDate: musicProject?.scheduledDate || '',
  }
}

export function buildEditorPublicationDraft(
  existing: ProductionPublicationDraft | null | undefined,
  values: Pick<EditorPublicationFormValues, 'title' | 'description'>,
): ProductionPublicationDraft {
  return {
    title: values.title,
    description: values.description,
    tags: existing?.tags ?? '',
    notes: existing?.notes ?? '',
  }
}

export function hasUnsavedPublicationEdits(
  current: EditorPublicationFormValues,
  saved: EditorPublicationFormValues,
): boolean {
  return (
    current.title !== saved.title ||
    current.description !== saved.description ||
    current.scheduledDate !== saved.scheduledDate
  )
}

export function resolvePrimaryThumbnailArtwork(
  snapshot: ProductionCenterSnapshot | null,
): ProductionArtworkView | null {
  if (!snapshot) return null
  const primaryId = snapshot.data.primaryThumbnailId
  if (!primaryId) return null
  const artwork = snapshot.data.artworks.find((item) => item.kind === 'thumbnail' && item.id === primaryId)
  return artwork && artwork.exists ? artwork : null
}

export function formatCompactScheduledDate(dateKey: string | null | undefined): string {
  const parsed = parseDateKey(dateKey ?? '')
  if (!parsed) return ''
  const day = String(parsed.getDate()).padStart(2, '0')
  const month = String(parsed.getMonth() + 1).padStart(2, '0')
  return `${day}/${month}`
}
