/**
 * Projetos a fazer: música baixada na subpasta "A fazer" do cantor vira um projeto
 * que só aparece em Projetos depois de ficar pronto.
 */
export const INBOX_FOLDER_NAME = 'A fazer'
export const DONE_FOLDER_NAME = 'Prontos'

export const INBOX_AUDIO_EXTENSIONS = ['.mp3', '.wav', '.m4a', '.aac', '.ogg', '.flac', '.wma', '.aiff'] as const

/** `dismissed`: tirada da lista pelo usuário; o arquivo fica na pasta e não volta a ser importado. */
export type MusicInboxStatus = 'todo' | 'done' | 'dismissed'

export type MusicInboxItem = {
  id: string
  channelId: string
  channelName: string
  name: string
  projectId: string
  trackId: string
  duration: number
  status: MusicInboxStatus
  filePath: string
  fileMissing: boolean
  createdAt: string
  doneAt: string | null
}

export type MusicInboxFolder = {
  channelId: string
  channelName: string
  /** null: cantor sem pasta vinculada (ou pasta que não existe mais). */
  inboxPath: string | null
}

export type MusicInboxSnapshot = {
  items: MusicInboxItem[]
  folders: MusicInboxFolder[]
  /** Arquivos que não puderam ser importados na última leitura. */
  errors: string[]
}

/** Projetos que ainda não sobem para o catálogo de Projetos. */
export function pendingInboxProjectIds(items: Pick<MusicInboxItem, 'projectId' | 'status'>[]): Set<string> {
  return new Set(items.filter((item) => item.status !== 'done').map((item) => item.projectId))
}
