import type { AtlasMotionProperties } from './atlasMotion/types'
import type { ShortDirection, ShortReframe } from './shortDirection'
import type {
  EditorClipAiSlotMeta,
  EditorHyperFramesSlotContract,
  EditorMusicalCutMarker,
} from './progressiveEdit'

export type EditorAspect = '9:16' | '16:9' | '1:1'

export const EDITOR_ASPECTS: EditorAspect[] = ['16:9', '9:16', '1:1']

export const EDITOR_DEFAULT_ASPECT: EditorAspect = '16:9'

export const EDITOR_ASPECT_LABEL: Record<EditorAspect, string> = {
  '9:16': 'Vertical 9:16',
  '16:9': 'Horizontal 16:9',
  '1:1': 'Quadrado 1:1',
}

export type EditorAssetKind = 'video' | 'audio' | 'image'

export type EditorAssetOrigin = 'file' | 'lipsync'

/** Pasta `lipsync` no caminho → origem lipsync (mesmo se o import veio pelo diálogo genérico). */
export function inferEditorAssetOrigin(
  filePath: string,
  preferred: EditorAssetOrigin = 'file',
): EditorAssetOrigin {
  if (preferred === 'lipsync') return 'lipsync'
  const normalized = String(filePath ?? '')
    .replace(/\\/g, '/')
    .toLowerCase()
  if (/(^|\/)lipsync(\/|$)/.test(normalized)) return 'lipsync'
  return 'file'
}

export type EditorProxyStatus = 'none' | 'pending' | 'ready' | 'failed'

export type EditorAsset = {
  id: string
  projectId: string
  kind: EditorAssetKind
  origin: EditorAssetOrigin
  name: string
  sourcePath: string
  duration: number
  width: number
  height: number
  fps: number
  hasAudio: boolean
  proxyStatus: EditorProxyStatus
  proxyPath: string | null
  /** Tira horizontal de miniaturas cobrindo a duração inteira da fonte. */
  thumbsPath: string | null
  thumbsCount: number
  thumbsTileWidth: number
  waveformPath: string | null
  /** false quando o arquivo original sumiu do disco. Calculado na leitura. */
  available?: boolean
  /** URLs atlas-media. Calculadas na leitura. */
  url?: string | null
  proxyUrl?: string | null
  thumbsUrl?: string | null
  /** Frame único em alta resolução para cards. */
  coverUrl?: string | null
  /**
   * Canal alfa real detectado por ffprobe (pix_fmt/alpha_mode) na importação.
   * `undefined` = ainda não sondado (legado): consumidores podem cair no heurístico por caminho.
   */
  hasAlpha?: boolean
  /**
   * Composição-fonte recuperável (Creative Code Lab / Blender / HyperFrames): permite reabrir e
   * re-renderizar a mídia gerada por código. Ausente para mídia comum.
   */
  creativeSource?: EditorAssetCreativeSource | null
  createdAt: string
}

export type EditorAssetCreativeSource = {
  engine: 'hyperframes_html' | 'gsap_svg_lottie' | 'three_webgl_shaders' | 'blender_python' | 'ffmpeg_recipe'
  /** Diretório versionado da composição (`<id>_vN`). */
  compositionDir: string | null
  htmlPath: string | null
  manifestPath: string | null
  parametersPath: string | null
  recipeId: string | null
  version: number | null
}

export type EditorClipFit = 'contain' | 'cover'

export type EditorClipRole = 'media' | 'effect' | 'text'

export type EditorTextAlign = 'left' | 'center' | 'right'

/** Overrides de tipografia (null/omit = herda do modelo). */
export type EditorTextStyleOverride = {
  fontFamily?: string | null
  /** Tamanho em % da altura do frame (ex.: 6 = 6%). */
  fontSizePercent?: number | null
  fontWeight?: number | string | null
  color?: string | null
  letterSpacing?: string | null
  textTransform?: 'none' | 'uppercase' | 'lowercase' | null
  /** `null` remove sombra do modelo. */
  textShadow?: string | null
}

/** Conteúdo de um clipe de texto (modelo CapCut-like). */
export type EditorTextContent = {
  templateId: string
  title: string
  subtitle: string
  /** Moção tipográfica (React Bits / Remotion Bits / GSAP SplitText). */
  motionId: string | null
  /** Posição X em % do frame; null = modelo. */
  xPercent: number | null
  /** Posição Y em % do frame; null = modelo. */
  yPercent: number | null
  /** Alinhamento; null = modelo. */
  align: EditorTextAlign | null
  /** Estilo do título; null = só modelo. */
  titleStyle: EditorTextStyleOverride | null
  /** Estilo do subtítulo; null = só modelo. */
  subtitleStyle: EditorTextStyleOverride | null
  /** Força placa ligada/desligada; null = modelo. */
  showPlate: boolean | null
  /** Propriedades do motor determinístico AtlasMotion (quando o modelo pertence à biblioteca de 338+ títulos). */
  motion?: AtlasMotionProperties | null
  cinematicMotion?: { travelPercent: number }
  /** Só na timeline temporária do Short: linhas centralizadas uma a uma, em negrito e com contorno. */
  shortCaption?: boolean
}

export type EditorClipEffect = {
  id: string
  /** Intensidade 0.1–2 (1 = padrão). */
  intensity: number
}

/** Correção de cor paramétrica editável por clipe (compilada nativamente para FFmpeg e preview). */
export type EditorClipColorGrade = {
  /** Exposição em stops (-1.5..+1.5). */
  exposure?: number
  /** Contraste multiplicativo (0.5..1.8). */
  contrast?: number
  /** Saturação multiplicativa (0..2.2). */
  saturation?: number
  /** Temperatura de cor em Kelvin (3200..9500; 6500 = neutro). */
  temperature?: number
  /** Brilho aditivo (-0.4..+0.4). */
  brightness?: number
  /** Gamma geral (0.5..1.8). */
  gamma?: number
  /** Balanço de sombras (R/G/B em -0.3..+0.3). */
  shadows?: { r: number; g: number; b: number }
  /** Balanço de altas luzes (R/G/B em -0.3..+0.3). */
  highlights?: { r: number; g: number; b: number }
  /** Caminho local autorizado de LUT `.cube` (opcional). */
  lutPath?: string | null
  /** Nome artístico do tratamento fotográfico criado pelo Diretor. */
  lookName?: string | null
}

/** Referência editável a composição gerada no Creative Code Lab ou HyperFrames. */
export type EditorClipCreativeMeta = {
  origin: 'native' | 'stock_licensed' | 'flow_expansion' | 'comfy_expansion' | 'creative_code_lab' | 'hyperframes'
  recipeId?: string | null
  sourceProjectDir?: string | null
  parameters?: Record<string, string | number | boolean> | null
  provenanceId?: string | null
  hasAlpha?: boolean
}

/** Animações CapCut-like: entrada / saída / combinação. */
export type EditorClipAnimation = {
  inId: string | null
  outId: string | null
  comboId: string | null
  /** Duração da entrada (s). */
  inDuration: number
  /** Duração da saída (s). */
  outDuration: number
}

export const EDITOR_DEFAULT_CLIP_ANIMATION: EditorClipAnimation = {
  inId: null,
  outId: null,
  comboId: null,
  inDuration: 0.6,
  outDuration: 0.6,
}

export type EditorClipTransition = {
  id: string
  /** Duração em segundos. */
  duration: number
}

export type EditorClip = {
  id: string
  assetId: string
  trackId: string
  /** Posição na timeline (s). */
  start: number
  /** Corte inicial dentro da fonte (s). */
  inPoint: number
  /** Corte final dentro da fonte (s). */
  outPoint: number
  /** Duração da fonte; null para imagens/efeitos (podem esticar à vontade). */
  sourceDuration: number | null
  /** 0..2 (100% = 1). */
  volume: number
  muted: boolean
  fit: EditorClipFit
  /** Escala visual (1 = 100%). */
  scale: number
  /** Opacidade visual (0–1). */
  opacity: number
  /** Fade de entrada em segundos. */
  fadeIn: number
  /** Fade de saída em segundos. */
  fadeOut: number
  /** Efeitos visuais aplicados neste clipe de mídia. */
  effects: EditorClipEffect[]
  /** Correção de cor paramétrica não-destrutiva (Open Creative Engine). */
  colorGrade?: EditorClipColorGrade | null
  /** Metadados de proveniência e editabilidade de composições/mídias criativas. */
  creativeMeta?: EditorClipCreativeMeta | null
  /** Animações de entrada/saída/combinação (vídeo/imagem/texto). */
  animation: EditorClipAnimation
  /** Transição de saída entre este clipe e o próximo na faixa. */
  transitionOut?: EditorClipTransition | null
  /** `effect` = bloco de efeito; `text` = modelo de texto. */
  role: EditorClipRole
  /** Id do catálogo quando `role === 'effect'`. */
  effectId: string | null
  /** Preenchido quando `role === 'text'`. */
  text: EditorTextContent | null
  /** Protege o clipe individualmente contra alterações automáticas da IA. */
  locked?: boolean
  /** `start - inPoint` em que um take de canto bate com a música; mover o clipe para fora disso tira o sincronismo. */
  syncAnchorSec?: number
  /** Metadados da cena na edição automática progressiva (estado, origem, fingerprint e sincronia). */
  aiSlot?: EditorClipAiSlotMeta | null
  /** Só na montagem temporária do Short: recorte seguindo o assunto e movimento de câmera. */
  reframe?: ShortReframe
}

export type EditorTrackKind = 'video' | 'audio' | 'effect' | 'text'

export const EDITOR_DEFAULT_EFFECT_DURATION = 3
export const EDITOR_DEFAULT_TEXT_DURATION = 4

export type EditorTrack = {
  id: string
  kind: EditorTrackKind
  name: string
  muted: boolean
  locked: boolean
  hidden: boolean
}

export type EditorWatermarkCorner = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right' | 'center'

export const EDITOR_WATERMARK_CORNERS: EditorWatermarkCorner[] = [
  'top-left',
  'top-right',
  'bottom-left',
  'bottom-right',
  'center',
]

export const EDITOR_WATERMARK_CORNER_LABEL: Record<EditorWatermarkCorner, string> = {
  'top-left': 'Canto superior esquerdo',
  'top-right': 'Canto superior direito',
  'bottom-left': 'Canto inferior esquerdo',
  'bottom-right': 'Canto inferior direito',
  center: 'Centro',
}

export type EditorWatermark = {
  id: string
  assetId: string
  corner: EditorWatermarkCorner
  /** Fração da largura do frame (0.05–0.45). */
  scale: number
  /** 0–1 */
  opacity: number
  /** Margem como fração do menor lado do frame. */
  margin: number
  /** Animação no tempo do projeto (entrada no início, saída no fim). */
  animation: EditorClipAnimation
}

/** Quantas marcas d'água o editor permite ao mesmo tempo. */
export const EDITOR_MAX_WATERMARKS = 2

export const EDITOR_DEFAULT_WATERMARK: Omit<EditorWatermark, 'id' | 'assetId'> = {
  corner: 'top-right',
  scale: 0.18,
  opacity: 0.9,
  /** ~1% do menor lado — bem perto da borda. */
  margin: 0.01,
  animation: { ...EDITOR_DEFAULT_CLIP_ANIMATION },
}

/**
 * `tracks` segue a ordem de exibição (de cima para baixo). Entre faixas de vídeo,
 * a primeira da lista fica por cima na composição.
 */
export type EditorTimeline = {
  aspect: EditorAspect
  fps: number
  tracks: EditorTrack[]
  clips: EditorClip[]
  /** Uma ou mais marcas (máx. `EDITOR_MAX_WATERMARKS`). */
  watermarks: EditorWatermark[]
  /** Cortes musicais e entradas de seção (reutilizados do Whisper + análise acústica sem retranscrever). */
  musicalCuts?: EditorMusicalCutMarker[]
  /** Contrato preparatório de composições HyperFrames (títulos, lower thirds, legendas animadas, vinhetas, encerramento). */
  hyperFramesSlots?: EditorHyperFramesSlotContract[]
  artisticMetadata?: import('../creativeEngine/cinematicBookends').ArtisticMetadata
  cinematicBookends?: import('../creativeEngine/cinematicBookends').AppliedCinematicBookends
}

export type EditorProject = {
  id: string
  name: string
  timeline: EditorTimeline
  /** Projeto de música/Lipsync vinculado (vídeos do Comfy caem aqui). */
  musicProjectId: string | null
  /** Faixa cujos cortes guiam a sincronização automática. */
  musicTrackId: string | null
  /** Cantor/canal dono deste projeto de edição. */
  channelId: string | null
  /** Nome do cantor (calculado na leitura). */
  channelName?: string | null
  /** Nome da faixa de música vinculada (sugestão de título). */
  musicName?: string | null
  /** Duração total da timeline. Calculada na leitura. */
  duration: number
  /** Miniatura do primeiro clipe visual. Calculada na leitura. */
  coverUrl?: string | null
  lastExportPath: string | null
  /** True quando `lastExportPath` existe e não está vazio no disco (calculado na leitura). */
  lastExportExists?: boolean
  /** ISO timestamp da última modificação do arquivo exportado no disco (calculado na leitura). */
  lastExportAt?: string | null
  /** Revisão otimista monotônica da timeline (`timeline_version`, incrementada a cada commit). */
  timelineVersion?: number
  /** True quando o usuário editou manualmente a timeline após a montagem da IA. */
  hasManualEdits?: boolean
  /** True quando a montagem original da IA está preservada para restauração. */
  hasAiOriginalSnapshot?: boolean
  /** ISO timestamp da montagem original da IA. */
  aiOriginalAssembledAt?: string | null
  /** ID da execução AI Studio vinculada a este projeto do Editor (calculado na leitura). */
  aiStudioRunId?: string | null
  /** Diretor de edição configurado na produção AI Studio vinculada (calculado na leitura). */
  editingDirectorProvider?: import('../agents/claude').EditingDirectorProvider | null
  /** Nível de autonomia criativa configurado na produção AI Studio vinculada (calculado na leitura). */
  editingDirectorAutonomyMode?: import('../agents/claude').EditingDirectorAutonomyMode | null
  createdAt: string
  updatedAt: string
}

export type EditorProjectPatch = {
  /** Testemunho opt-in de gesto manual; apenas para observação pós-commit, nunca concede autorização. */
  neuralManualBaseHash?: string
  name?: string
  timeline?: EditorTimeline
  /** Quando informado, bloqueia escrita concorrente se a versão atual divergir (`TIMELINE_VERSION_CONFLICT`). */
  expectedVersion?: number
  musicProjectId?: string | null
  musicTrackId?: string | null
  channelId?: string | null
}

/** Evento quando o processo principal atualiza o projeto do Editor (ComfyUI, Flow ou montagem progressiva). */
export type EditorProjectChangedEvent = {
  projectId: string
  reason: 'comfy-ingest' | 'progressive-sync' | 'storyboard-init' | 'qc-update' | 'agent-patch' | 'agent-rollback'
  sceneNumber: number | null
  message: string
}

/** Lado curto do quadro (ex.: 1080 em 1920×1080). */
export type EditorExportResolution = 720 | 1080 | 1440 | 2160

export const EDITOR_EXPORT_RESOLUTIONS: EditorExportResolution[] = [720, 1080, 1440, 2160]

export const EDITOR_EXPORT_RESOLUTION_LABEL: Record<EditorExportResolution, string> = {
  720: 'HD',
  1080: 'Full HD',
  1440: '2K',
  2160: '4K',
}

export function isEditorExportResolution(value: unknown): value is EditorExportResolution {
  return value === 720 || value === 1080 || value === 1440 || value === 2160
}

export type EditorExportFormat = 'mp4' | 'mov-alpha'

export type EditorCinematicExportVariant = 'opening' | 'ending' | 'credits' | 'youtube' | 'composition'

export type EditorExportRequest = {
  cinematicVariant?: EditorCinematicExportVariant
  projectId: string
  resolution: EditorExportResolution
  videoOnly?: boolean
  maxQuality?: boolean
  format?: EditorExportFormat
  /** Intervalo opcional [startSec, endSec] (em segundos) para exportar apenas um trecho sem mutar a timeline. */
  startSec?: number
  endSec?: number
  /** Proporção de saída opcional (ex.: '16:9' ao exportar trecho horizontal). */
  aspect?: EditorAspect
  /** Em exportações de trecho (ex.: corte 16:9), aplica fade de áudio/imagem e cartão final único. Padrão: true. */
  includeClosingOutro?: boolean
  /** Compatibilidade com automações/MCP: somente o nome do arquivo é aproveitado; o destino é Exportação do projeto. */
  outputPath?: string
}

export type EditorExportClipsRequest = {
  projectId: string
  clipIds?: string[]
  stripAudio?: boolean
  maxQuality?: boolean
}

export type EditorExportClipsResult = {
  directory: string
  files: string[]
}

export type EditorMakeShortRequest = {
  projectId: string
  clipIds?: string[]
  startSec?: number
  endSec?: number
  resolution?: EditorExportResolution
  /** Aplica fade final de música/imagem + chamada única para o canal. Padrão: true. */
  includeClosingOutro?: boolean
  /** Gera uma prévia para o usuário assistir; o arquivo só vai para a pasta Shorts em `approveShort`. */
  preview?: boolean
  /** Montagem do momento do pedido; sem ela, vale a salva no projeto. */
  timeline?: EditorTimeline
  /** Direção própria deste Short: com ela, a IA refaz a montagem em vez de recortar o trecho. */
  direction?: ShortDirection
  /** Pedido do usuário para a montagem. */
  notes?: string
}

/** Idioma dos textos dos Shorts. `source` nulo: não deu para saber e o usuário precisa escolher. */
export type EditorSongLanguage = { code: string | null; label: string; source: 'chosen' | 'channel' | 'lyrics' | null }

/** Com `range`, dirige um único Short naquele trecho. */
export type EditorDirectShortsRequest = { projectId: string; timeline: EditorTimeline; count: 1 | 2 | 3; range?: { start: number; end: number }; notes?: string }

export type EditorMakeShortResult = {
  outputPath: string
  publication: { jobId: string; clipId: string; channelId: string | null } | null
  publicationError?: string
  /** Presente quando o Short aguarda aprovação. */
  preview?: { id: string; url: string }
  /** Idioma dos textos deste Short. */
  outroLanguage?: { label: string }
  /** Montagem própria do Short. `notice`: por que a IA não montou. */
  edit?: { source: 'ai' | 'local'; shots: number; revised: boolean; notice: string | null }
}

export type EditorExportKind = 'video' | 'clips' | 'short'

export type EditorExportProgress = {
  projectId: string
  kind?: EditorExportKind
  stage: 'rendering' | 'done' | 'failed'
  percent: number | null
  message: string
  outputPath?: string | null
}

export type EditorLipsyncVideo = {
  path: string
  name: string
  size: number
  modifiedAt: string
}

export type EditorLipsyncGroup = {
  projectId: string
  projectName: string
  folder: string
  videos: EditorLipsyncVideo[]
}

/** Resultado do alinhamento vídeo↔música pelo mesmo áudio do trecho. */
export type EditorAudioAlignPlacement = {
  assetId: string
  start: number
  /** Duração do trecho na música (ex.: duração do N.mp3) — o clipe deve ser cortado nisso. */
  duration: number
  /** Segundos de pré-roll no início do vídeo antes do 0:00 da música (para aparar no inPoint). */
  sourceTrimStart?: number
  score: number
  sceneNumber: number | null
  needlePath: string
}

export type EditorAudioAlignResult = {
  placements: EditorAudioAlignPlacement[]
  skipped: Array<{ assetId: string; reason: string }>
  musicAssetId: string
}

export type EditorWaveform = {
  peaksPerSecond: number
  peaks: number[]
}

export const EDITOR_VIDEO_EXTENSIONS = ['mp4', 'mov', 'm4v', 'webm', 'mkv', 'avi']
export const EDITOR_AUDIO_EXTENSIONS = ['mp3', 'wav', 'm4a', 'aac', 'flac', 'ogg']
export const EDITOR_IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'webp']

export const EDITOR_DEFAULT_IMAGE_DURATION = 5

export function editorAssetKindFromPath(filePath: string): EditorAssetKind | null {
  const match = /\.([a-z0-9]+)$/i.exec(filePath.trim())
  const ext = match?.[1]?.toLowerCase()
  if (!ext) return null
  if (EDITOR_VIDEO_EXTENSIONS.includes(ext)) return 'video'
  if (EDITOR_AUDIO_EXTENSIONS.includes(ext)) return 'audio'
  if (EDITOR_IMAGE_EXTENSIONS.includes(ext)) return 'image'
  return null
}

/** Lado longo correspondente a cada resolução (16:9 / 9:16). */
const EDITOR_EXPORT_LONG_SIDE: Record<EditorExportResolution, number> = {
  720: 1280,
  1080: 1920,
  1440: 2560,
  2160: 3840,
}

export function editorOutputSize(
  aspect: EditorAspect,
  resolution: EditorExportResolution,
): { width: number; height: number } {
  const short = resolution
  const long = EDITOR_EXPORT_LONG_SIDE[resolution]
  if (aspect === '9:16') return { width: short, height: long }
  if (aspect === '16:9') return { width: long, height: short }
  return { width: short, height: short }
}

export function aspectRatioValue(aspect: EditorAspect): number {
  if (aspect === '9:16') return 9 / 16
  if (aspect === '16:9') return 16 / 9
  return 1
}

export function formatTimecode(seconds: number, fps = 30): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0)
  const totalFrames = Math.floor(safe * fps + 1e-6)
  const frames = totalFrames % fps
  const totalSeconds = Math.floor(totalFrames / fps)
  const s = totalSeconds % 60
  const m = Math.floor(totalSeconds / 60) % 60
  const h = Math.floor(totalSeconds / 3600)
  const pad = (value: number) => String(value).padStart(2, '0')
  const base = `${pad(m)}:${pad(s)}:${pad(frames)}`
  return h > 0 ? `${h}:${base}` : base
}

export function formatDuration(seconds: number): string {
  const safe = Math.max(0, Math.round(Number.isFinite(seconds) ? seconds : 0))
  const m = Math.floor(safe / 60)
  const s = safe % 60
  return `${m}:${String(s).padStart(2, '0')}`
}
