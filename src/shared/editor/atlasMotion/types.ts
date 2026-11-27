export const ATLAS_MOTION_ENGINE_VERSION = '1.10.0'
export const ATLAS_MOTION_CATALOG_SCHEMA_VERSION = 1
export const ATLAS_MOTION_PRESET_FORMAT = 'atlas-motion'
export const ATLAS_MOTION_PRESET_VERSION = 5

export type AtlasMotionGenre = 'Gospel' | 'Country' | 'Rock' | 'Geral'

export const ATLAS_MOTION_GENRES: AtlasMotionGenre[] = ['Gospel', 'Country', 'Rock', 'Geral']

export type AtlasMotionKind = 'Abertura' | 'Encerramento' | 'Créditos'

export const ATLAS_MOTION_KINDS: AtlasMotionKind[] = ['Abertura', 'Encerramento', 'Créditos']

export const ATLAS_MOTION_KIND_LABEL: Record<AtlasMotionKind, string> = {
  Abertura: 'Aberturas',
  Encerramento: 'Encerramentos',
  Créditos: 'Créditos',
}

/** Interface estrutural compatível com HTMLCanvasElement / OffscreenCanvas sem exigir lib DOM no main process. */
export interface MotionCanvasLike {
  width: number
  height: number
  getContext(contextId: '2d', options?: { willReadFrequently?: boolean }): MotionCanvas2DContext | null
}

/** Interface estrutural mínima de CanvasRenderingContext2D usada pelo AtlasMotion. */
export interface MotionCanvas2DContext {
  readonly canvas: { width: number; height: number }
  globalAlpha: number
  globalCompositeOperation: string
  fillStyle: unknown
  strokeStyle: unknown
  lineWidth: number
  lineCap: string
  lineJoin: string
  font: string
  textAlign: string
  textBaseline: string
  filter: string
  save(): void
  restore(): void
  setTransform(a: number, b: number, c: number, d: number, e: number, f: number): void
  transform(a: number, b: number, c: number, d: number, e: number, f: number): void
  scale(x: number, y: number): void
  rotate(angle: number): void
  translate(x: number, y: number): void
  clearRect(x: number, y: number, w: number, h: number): void
  fillRect(x: number, y: number, w: number, h: number): void
  strokeRect(x: number, y: number, w: number, h: number): void
  beginPath(): void
  closePath(): void
  moveTo(x: number, y: number): void
  lineTo(x: number, y: number): void
  arc(x: number, y: number, radius: number, startAngle: number, endAngle: number, counterclockwise?: boolean): void
  ellipse(
    x: number,
    y: number,
    radiusX: number,
    radiusY: number,
    rotation: number,
    startAngle: number,
    endAngle: number,
    counterclockwise?: boolean,
  ): void
  rect(x: number, y: number, w: number, h: number): void
  clip(fillRule?: string): void
  fill(pathOrRule?: unknown, fillRule?: string): void
  stroke(path?: unknown): void
  setLineDash(segments: number[]): void
  fillText(text: string, x: number, y: number, maxWidth?: number): void
  strokeText(text: string, x: number, y: number, maxWidth?: number): void
  measureText(text: string): { width: number }
  drawImage(image: unknown, ...args: number[]): void
  getImageData(sx: number, sy: number, sw: number, sh: number): { data: Uint8ClampedArray; width: number; height: number }
  createLinearGradient(x0: number, y0: number, x1: number, y1: number): {
    addColorStop(offset: number, color: string): void
  }
  createRadialGradient(x0: number, y0: number, r0: number, x1: number, y1: number, r1: number): {
    addColorStop(offset: number, color: string): void
  }
}

export type AtlasMotionMediaSource = unknown

/** Propriedades completas e determinísticas de um modelo AtlasMotion. */
export type AtlasMotionProperties = {
  title: string
  artist: string
  credit: string
  detail: string
  titleColor: string
  artistColor: string
  creditColor: string
  accent: string
  font: string
  scale: number
  x: number
  y: number
  opacity: number
  duration: number
  /** Quando `false`, oculta elementos gráficos mantendo os textos. Padrão: `true`. */
  showGraphics: boolean
  /** Multiplicador de opacidade para elementos gráficos (0–1). Padrão: `1`. */
  graphicsOpacity: number
  /** Nos modelos que suportam preenchimento por mídia (ex.: V725), usa o vídeo de fundo. */
  useBackdropMedia: boolean
}

export type AtlasMotionRenderProps = Partial<AtlasMotionProperties> & {
  media?: AtlasMotionMediaSource
}

export type AtlasMotionModelOptions = Partial<AtlasMotionProperties>

export type AtlasMotionModelMeta = {
  id: string
  name: string
  genre: AtlasMotionGenre
  category: string
  kind: AtlasMotionKind
  description: string
  collection: string
  motionFamily: string
  options: AtlasMotionModelOptions
  original?: boolean
  featured?: boolean
  surface?: string
  layoutKey?: string
  designKey?: string
  thumbTitle?: string
  packId?: string
  version?: string
}

export type AtlasMotionTextOptions = {
  color?: string
  family?: string
  size?: number
  weight?: number | string
  italic?: boolean
  track?: number
  max?: number
  maxLines?: number
  leading?: number
  align?: 'left' | 'center' | 'right'
  stroke?: boolean
  strokeWidth?: number
  alpha?: number
  rot?: number
  sx?: number
  sy?: number
  blur?: number
  dx?: number
  dy?: number
}

export type AtlasMotionRenderEnv = {
  c: MotionCanvas2DContext
  p: AtlasMotionProperties & { media?: AtlasMotionMediaSource }
  t: number
  T: (s: string, x: number, y: number, o?: AtlasMotionTextOptions) => void
  A: (x: number, y: number, o?: AtlasMotionTextOptions) => void
  C: (x: number, y: number, o?: AtlasMotionTextOptions) => void
  in: (a?: number, b?: number) => number
  out: (a?: number, b?: number) => number
}

export type AtlasMotionModel = AtlasMotionModelMeta & {
  render: (env: AtlasMotionRenderEnv) => void
}

export type AtlasMotionPackManifest = {
  packId: string
  version: string
  label: string
  modelIds: readonly string[]
  load: (engine: unknown) => Promise<void>
}

export type AtlasMotionSavedPreset = {
  id: string
  name: string
  templateId: string
  properties: AtlasMotionProperties
  createdAt: string
  updatedAt: string
}

export type AtlasMotionPresetFile = {
  format: typeof ATLAS_MOTION_PRESET_FORMAT
  version: 3 | 4 | 5
  name?: string
  templateId: string
  properties: Partial<AtlasMotionProperties>
}
