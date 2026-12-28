import type { ComfyBuiltInPreset } from '../comfyWorkflows'
import type { PreviewPresentation } from './presentations'
import type { PreviewVideoFile } from './videoProduction'

/** Aplauso ou silêncio no fim de cada música. A última também tem: assim a ordem muda sem refazer nada. */
export const SHOW_BREATH_SECONDS = 5
export const SHOW_MIN_SONGS = 2
export const SHOW_MAX_SONGS = 4
/** Clipe com história e solo contam uma música só. */
export const SHOW_PRESENTATIONS = ['show', 'dvd', 'studio', 'acoustic'] as const satisfies readonly PreviewPresentation[]
/** Full HD já existente no Atlas; os clipes comuns continuam no padrão. */
export const SHOW_PRESET: ComfyBuiltInPreset = 'ltx-2.3-hq-b'

/** Três cenas do refrão, vistas antes de gerar o resto. */
export interface ShowProof {
  previewId: string
  revision: number
  sceneIds: string[]
  status: 'running' | 'review' | 'approved' | 'failed'
  /** A cena do cantor no modo comum, para comparar. */
  compareSceneId?: string
  compareVideo?: PreviewVideoFile
  error?: string
}
export interface PreviewShow {
  schemaVersion: 1
  id: string
  name: string
  channelId: string | null
  secondaryChannelId: string | null
  /** Música que define palco, roupa e banda. Não muda com a ordem. */
  leadId: string
  /** Previews na ordem do show. */
  songs: string[]
  images: 'idle' | 'running' | 'paused'
  videos: { status: 'idle' | 'running' | 'paused'; queue: { previewId: string; revision: number }[] }
  preset: ComfyBuiltInPreset
  proof?: ShowProof
  /** Áudio de aplauso escolhido pela pessoa, dentro da pasta do show. */
  applausePath?: string
  /** Aviso por música. */
  notes: Record<string, string>
  /** Ordem usada para escrever as ideias: mudar depois não reescreve cenas. */
  directedOrder?: string[]
  editorProjectId?: string
  deliveryNumber: number
  createdAt: string
  updatedAt: string
}
export type ShowSongState = 'waiting' | 'needs-voices' | 'creating' | 'review' | 'approved' | 'videos' | 'ready' | 'problem'
export interface ShowSong {
  previewId: string
  name: string
  duration: number
  state: ShowSongState
  /** O visual desta música não é mais o da principal. */
  staleVisual: boolean
  note?: string
  scenes: number
  readyVideos: number
  /** Vídeos que a IA apontou e a pessoa ainda não resolveu. */
  flagged: number
}
export interface PreviewShowView {
  show: PreviewShow
  songs: ShowSong[]
  canAssemble: boolean
  /** Músicas que ainda faltam para montar. */
  missing: string[]
}

export const songLength = (p: { duration: number; songDuration?: number }) => p.songDuration ?? p.duration

export function songOffsets(durations: readonly number[]): number[] {
  let at = 0
  return durations.map((d) => { const start = at; at += d; return start })
}

export function moveSong(songs: readonly string[], from: number, to: number): string[] {
  if (from < 0 || to < 0 || from >= songs.length || to >= songs.length) return [...songs]
  const next = [...songs]
  next.splice(to, 0, ...next.splice(from, 1))
  return next
}

/** Próxima música que pode criar as imagens. A principal é iniciada pela aprovação da ideia, nunca por aqui. */
export function nextImageSong(leadReady: boolean, songs: readonly ShowSong[], leadId: string): string | null {
  if (!leadReady || songs.some((s) => s.state === 'creating')) return null
  return songs.find((s) => s.previewId !== leadId && s.state === 'waiting')?.previewId ?? null
}

export type ShowRole = 'opening' | 'intimate' | 'lift' | 'finale'
export function showRole(index: number, total: number): ShowRole {
  if (index === 0) return 'opening'
  if (index === total - 1) return 'finale'
  return index === 1 ? 'intimate' : 'lift'
}

const TARGET_LUFS = -14
const PEAK_LIMIT = -1
/** Ganho fixo por música, sem compressão. Se uma não alcança o alvo sem estourar, todas descem até ela. */
export function showGains(songs: readonly { lufs: number; truePeak: number }[]): number[] {
  const target = Math.min(TARGET_LUFS, ...songs.map((s) => s.lufs + PEAK_LIMIT - s.truePeak))
  return songs.map((s) => Math.round((target - s.lufs) * 100) / 100 + 0)
}
