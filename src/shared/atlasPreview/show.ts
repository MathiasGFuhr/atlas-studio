import type { ComfyBuiltInPreset } from '../comfyWorkflows'
import type { PreviewProject } from './contracts'
import type { PreviewPresentation } from './presentations'
import type { PreviewVideoFile } from './videoProduction'

/** Entre uma música e outra a imagem apaga e acende, e o som desce e sobe. As músicas não se sobrepõem. */
export const SHOW_FADE = { imageOut: 1, imageIn: 1, soundOut: 2, soundIn: 0.5 }
export const SHOW_MIN_SONGS = 2
export const SHOW_MAX_SONGS = 4
/** Clipe com história e solo contam uma música só. */
export const SHOW_PRESENTATIONS = ['show', 'dvd', 'studio', 'acoustic'] as const satisfies readonly PreviewPresentation[]
/** Full HD já existente no Atlas; os clipes comuns continuam no padrão. */
export const SHOW_PRESET: ComfyBuiltInPreset = 'ltx-2.3-hq-b'
/** O modo dos clipes comuns, para comparar na prova. */
export const SHOW_COMMON_PRESET: ComfyBuiltInPreset = 'ltx-2.3-hq-a'

/** Três cenas do refrão, vistas antes de gerar o resto. */
export interface ShowProof {
  previewId: string
  revision: number
  sceneIds: string[]
  status: 'running' | 'review' | 'approved' | 'failed'
  /** A cena do cantor no modo comum, para comparar. */
  compareSceneId?: string
  compareVideo?: PreviewVideoFile
  /** Lote da comparação já enviado: nunca é repetido. */
  compareBatch?: string
  compareError?: string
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
  videos: { status: 'idle' | 'running' | 'paused'; queue: { previewId: string; revision: number }[]; current?: string }
  preset: ComfyBuiltInPreset
  /** Modelo de vídeo escolhido no Google Flow para as cenas Flow do show. */
  videoModel?: string | null
  proof?: ShowProof
  /** Aviso por música. */
  notes: Record<string, string>
  /** Ordem usada para escrever as ideias: mudar depois não reescreve cenas. */
  directedOrder?: string[]
  editorProjectId?: string
  deliveryNumber: number
  createdAt: string
  updatedAt: string
}
/** O que a IA aponta nos vídeos prontos; refazer é sempre escolha da pessoa. */
export const VIDEO_PROBLEMS = {
  face: 'Rosto muda no vídeo',
  hands: 'Mãos com defeito',
  instrument: 'Instrumento com defeito',
  mouth: 'Boca com defeito',
  outfit: 'Roupa muda no vídeo',
  place: 'Cenário muda no vídeo',
  morph: 'Algo surge ou se deforma',
  frozen: 'Vídeo parado',
} as const
export type VideoProblem = keyof typeof VIDEO_PROBLEMS
export interface VideoFlag { sceneId: string; problem: VideoProblem; note: string }

export type ShowSongState = 'waiting' | 'needs-voices' | 'creating' | 'paused' | 'review' | 'approved' | 'videos' | 'ready' | 'problem'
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
  /** Aprovada e ainda sem todos os vídeos. */
  canGenerate: boolean
  /** Vídeos que a IA apontou e a pessoa ainda não resolveu. */
  flags: VideoFlag[]
  /** Vídeos que a IA não conseguiu conferir. */
  unchecked: number
  /** Vídeos prontos que a IA ainda vai conferir. */
  pending: number
  /** O show já começou a criar as cenas desta música. */
  started: boolean
}
export interface PreviewShowView {
  show: PreviewShow
  songs: ShowSong[]
  canAssemble: boolean
  /** Músicas que ainda faltam para montar. */
  missing: string[]
  /** As cenas da prova mudaram depois dela. */
  proofStale: boolean
  /** Imagens do visual que faltam porque a criação da principal foi encerrada antes: as outras músicas esperam por elas. */
  visualMissing: string[]
}

/** Itens do visual em que esta música ficou com uma versão antiga. */
export function staleShowVisual(lead: PreviewProject, song: PreviewProject): string[] {
  const used = song.automation?.showVisual
  if (!used || !lead.automation) return []
  return lead.automation.references.filter((j) => j.status === 'ready' && j.referenceId && used[j.key] !== undefined && used[j.key] !== j.referenceId).map((j) => j.key)
}

export function songOffsets(durations: readonly number[]): number[] {
  let at = 0
  return durations.map((d) => { const start = at; at += d; return start })
}

export function moveSong<T>(songs: readonly T[], from: number, to: number): T[] {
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

const SHOW_PARTS: Record<ShowRole, string> = {
  opening: 'é a abertura do show. Começa no escuro, com silhuetas e uma única luz, e explode em luz na entrada da banda. Câmera em movimento, plateia de pé desde o começo.',
  intimate: 'é o momento íntimo. Pouca luz, uma cor quente, planos próximos de rosto e mãos, câmera calma, plateia quieta e emocionada.',
  lift: 'levanta o show de novo. A luz cresce a cada refrão, a plateia canta junto e bate palmas, a banda aparece mais, câmera solta.',
  finale: 'é o encerramento e o maior momento do show. A luz mais aberta de todas, o maior número de planos do palco inteiro com a plateia, braços no alto, e uma última imagem que fecha a noite.',
}
/** Papel da música no show, escrito para a IA que cria a ideia. */
export const showPart = (index: number, total: number) => `Música ${index + 1} de ${total}: ${SHOW_PARTS[showRole(index, total)]}`

const TARGET_LUFS = -14
const PEAK_LIMIT = -1
/** O volume de um clipe do Editor vai até 2 vezes. */
const MAX_BOOST = 6
/** Ganho fixo por música, sem compressão. Se uma não alcança o alvo sem estourar, todas descem até ela. */
export function showGains(songs: readonly { lufs: number; truePeak: number }[]): number[] {
  const target = Math.min(TARGET_LUFS, ...songs.map((s) => s.lufs + Math.min(MAX_BOOST, PEAK_LIMIT - s.truePeak)))
  return songs.map((s) => Math.round((target - s.lufs) * 100) / 100 + 0)
}
