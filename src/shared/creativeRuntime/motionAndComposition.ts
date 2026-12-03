/**
 * Fase 3 — Contratos de Composição Programável (HyperFrames, GSAP, CSS/SVG, Lottie, Three.js/WebGL/GLSL)
 * e Operações Estruturadas de Composição FFmpeg 8 / FFprobe.
 */

export type CompositionEngineKind =
  | 'hyperframes_html'
  | 'gsap_svg_lottie'
  | 'three_webgl_shader'
  | 'ffmpeg_structured'

export type CompositionOutputFormat =
  | 'webm_vp9_alpha'
  | 'mp4_h264'
  | 'mov_prores4444'
  | 'png_sequence'

export interface LocalFontInjection {
  family: string
  filePath: string
  weight?: string
  style?: string
}

export interface ProgrammableCompositionSpec {
  compositionId: string
  engine: CompositionEngineKind
  title: string
  width: number
  height: number
  fps: number
  durationSec: number
  transparentBackground: boolean
  outputFormat: CompositionOutputFormat
  /**
   * HTML completo ou corpo da cena com função determinística `window.__ATLAS_SEEK__(frame, timeSec, progress)`.
   * Para `three_webgl_shader`, pode usar `window.THREE` injetado a partir do runtime isolado.
   */
  htmlSource: string
  parameters: Record<string, string | number | boolean>
  fonts?: LocalFontInjection[]
  /** Bibliotecas locais do Creative Runtime injetadas offline (zero CDN externo). */
  injectLibraries?: Array<'gsap' | 'three' | 'lottie'>
  /** Caminho opcional de arquivo JSON com features musicais (FFT/RMS/beats/onsets). */
  audioFeaturesJsonPath?: string | null
  version: number
  projectId: string
  runId?: string
  artisticRationale?: string
}

export interface RenderedCompositionArtifact {
  compositionId: string
  engine: CompositionEngineKind
  version: number
  outputPath: string
  sourceProjectDir: string
  manifestPath: string
  htmlPath: string
  parametersPath: string
  previewFramePath: string | null
  width: number
  height: number
  fps: number
  frameCount: number
  durationSec: number
  hasAlpha: boolean
  outputFormat: CompositionOutputFormat
  fileSizeBytes: number
  sha256: string
  renderElapsedMs: number
  editable: true
}

export interface TechnicalMediaProbe {
  filePath: string
  formatName: string | null
  durationSec: number
  width: number
  height: number
  fps: number
  pixFmt: string | null
  hasAlpha: boolean
  videoCodec: string | null
  audioCodec: string | null
  hasAudio: boolean
  sampleRate: number | null
  channels: number | null
  bitRate: number | null
  colorSpace: string | null
  fileSizeBytes: number
  probeEngine: 'ffprobe_8' | 'ffmpeg_static_parse'
}

export interface StructuredColorGradeParams {
  exposure?: number
  contrast?: number
  saturation?: number
  brightness?: number
  gamma?: number
  temperatureKelvin?: number
  shadowsRgb?: { r: number; g: number; b: number }
  highlightsRgb?: { r: number; g: number; b: number }
  lut3dPath?: string | null
}

export type StructuredFfmpegOperation =
  | {
      kind: 'alpha_overlay'
      baseVideoPath: string
      overlayPath: string
      overlayIsWebmVp9Alpha: boolean
      outputPath: string
      startSec: number
      endSec: number
      width: number
      height: number
      fps: number
      preserveBaseAudio?: boolean
    }
  | {
      kind: 'behind_subject_composite'
      /** Vídeo original (fundo + cantor). */
      baseVideoPath: string
      /** Vídeo ou sequência de máscara alfa do sujeito (branco = sujeito na frente, preto = fundo). */
      subjectMaskVideoPath: string
      /** Composição gráfica/tipografia com transparência que aparecerá ATRÁS do sujeito. */
      midgroundOverlayPath: string
      midgroundIsWebmVp9Alpha: boolean
      outputPath: string
      width: number
      height: number
      fps: number
      preserveBaseAudio?: boolean
    }
  | {
      kind: 'chroma_key_composite'
      backgroundVideoPath: string
      foregroundVideoPath: string
      outputPath: string
      keyColorHex: string
      similarity: number
      blend: number
      width: number
      height: number
      fps: number
    }
  | {
      kind: 'parametric_color_grade'
      inputVideoPath: string
      outputPath: string
      grade: StructuredColorGradeParams
      preserveAudio?: boolean
    }
  | {
      kind: 'xfade_transition'
      clipAPath: string
      clipBPath: string
      outputPath: string
      transition: string
      offsetSec: number
      durationSec: number
      width: number
      height: number
      fps: number
    }
  | {
      kind: 'mux_preserve_master_audio'
      videoPath: string
      masterAudioPath: string
      outputPath: string
      audioOffsetSec?: number
      durationSec?: number
    }
  | {
      kind: 'extract_contact_sheet'
      videoPath: string
      outputImagePath: string
      columns: number
      rows: number
      tileWidth: number
    }
  | {
      kind: 'encode_png_sequence'
      framePatternPath: string
      outputPath: string
      fps: number
      outputFormat: 'webm_vp9_alpha' | 'mp4_h264' | 'mov_prores4444'
    }
