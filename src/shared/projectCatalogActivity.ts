/** Read-only activity of the existing local generation queues, keyed by music project ID. */
export type ProjectActivityKind = 'lipsync' | 'images' | 'videos'
export type ProjectActivityCounts = { running: number; queued: number }
export type ProjectCatalogActivity = Partial<Record<ProjectActivityKind, ProjectActivityCounts>>
export type ProjectCatalogActivities = Record<string, ProjectCatalogActivity>
export const PROJECT_ACTIVITY_KINDS: readonly ProjectActivityKind[] = ['lipsync', 'images', 'videos']
export const PROJECT_ACTIVITY_LABELS: Record<ProjectActivityKind, { running: string; queued: string }> = {
  lipsync: { running: 'Gerando LipSync', queued: 'LipSync na fila' },
  images: { running: 'Criando imagens', queued: 'Imagens na fila' },
  videos: { running: 'Criando vídeos', queued: 'Vídeos na fila' },
}
