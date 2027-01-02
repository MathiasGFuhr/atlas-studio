/**
 * Contratos compartilhados do Remotion Video Engine no Atlas Studio Editor.
 *
 * Mantém a validação de limites, auditoria de segurança TSX (sandbox sem Node/rede externa),
 * contratos de renderização, bindings seguros de mídias do projeto e metadados de versões
 * editáveis 100% puros (sem dependência de Electron), reutilizáveis em Main, Preload,
 * Renderer e testes Vitest.
 */

import { findForbiddenAtlasBrandingInCode, formatAtlasBrandingForbiddenMessage } from '../editor/brandPolicy'

export const REMOTION_PINNED_VERSION = '4.0.552'

export const REMOTION_CORE_PACKAGES = [
  `remotion@${REMOTION_PINNED_VERSION}`,
  `@remotion/bundler@${REMOTION_PINNED_VERSION}`,
  `@remotion/renderer@${REMOTION_PINNED_VERSION}`,
] as const

export const REMOTION_ECOSYSTEM_PACKAGES = [
  `@remotion/transitions@${REMOTION_PINNED_VERSION}`,
  `@remotion/shapes@${REMOTION_PINNED_VERSION}`,
  `@remotion/paths@${REMOTION_PINNED_VERSION}`,
  `@remotion/noise@${REMOTION_PINNED_VERSION}`,
  `@remotion/motion-blur@${REMOTION_PINNED_VERSION}`,
  `@remotion/media-utils@${REMOTION_PINNED_VERSION}`,
  `@remotion/captions@${REMOTION_PINNED_VERSION}`,
  `@remotion/layout-utils@${REMOTION_PINNED_VERSION}`,
  `@remotion/google-fonts@${REMOTION_PINNED_VERSION}`,
] as const

export const REMOTION_PEER_PACKAGES = [
  'react@19.1.1',
  'react-dom@19.1.1',
  'typescript@5.9.2',
  '@types/react@19.1.12',
] as const

export const REMOTION_ALL_INSTALL_PACKAGES = [
  ...REMOTION_CORE_PACKAGES,
  ...REMOTION_ECOSYSTEM_PACKAGES,
  ...REMOTION_PEER_PACKAGES,
] as const

export const REMOTION_ALLOWED_IMPORT_PREFIXES = [
  'remotion',
  '@remotion/',
  'react',
  'react-dom',
  './',
] as const

export type RemotionOutputFormat = 'mp4_h264' | 'webm_vp9_alpha' | 'mov_prores4444'

export type RemotionCompositionRole = 'title_overlay' | 'effect_overlay' | 'full_frame'

export interface RemotionMediaBinding {
  /** Nome amigável (ex.: "clipA", "cantor", "fundo", "musica") exposto em `props.atlas.media[alias]`. */
  alias: string
  /** ID de um asset do projeto no Editor (`editor_assets.id`), resolvido com segurança pelo backend. */
  assetId?: string
  /** Caminho explícito dentro das raízes autorizadas do projeto (validado por path containment). */
  filePath?: string
}

export interface RemotionStagedMediaInfo {
  alias: string
  publicRelPath: string
  assetId: string | null
  kind: 'video' | 'image' | 'audio' | 'unknown'
  originalName: string
}

export interface RemotionAtlasInjectedProps {
  meta: {
    compositionId: string
    title: string
    width: number
    height: number
    fps: number
    durationSec: number
    durationInFrames: number
    version: number
  }
  /** Mapa `alias -> caminho relativo em public/` pronto para `staticFile(atlas.media.clipA)`. */
  media: Record<string, string>
  captions: Array<{ startSec: number; endSec: number; text: string }>
  beats: {
    bpm: number | null
    beatTimesSec: number[]
    downbeatTimesSec: number[]
    sections: Array<{ startSec: number; endSec: number; label: string }>
  }
  fonts: string[]
}

export interface RemotionRenderRequest {
  compositionId: string
  projectId: string
  editorProjectId?: string
  runId?: string
  title: string
  /** Código React/TSX do componente principal (export default ou export const Main / Composition). */
  tsxSource: string
  /** Arquivos auxiliares opcionais dentro de `src/` (ex.: `{ "SceneA.tsx": "...", "theme.ts": "..." }`). */
  extraFiles?: Record<string, string>
  /** Props JSON passadas ao componente principal (`inputProps`), enriquecidas com `props.atlas`. */
  inputProps?: Record<string, unknown>
  /** Mídias reais do projeto disponibilizadas via `staticFile(props.atlas.media.<alias>)`. */
  mediaBindings?: RemotionMediaBinding[]
  /** Injeta legendas sincronizadas, batidas e seções musicais do projeto em `props.atlas` (padrão true). */
  includeProjectTiming?: boolean
  width?: number
  height?: number
  fps?: number
  durationSec: number
  transparentBackground?: boolean
  compositionRole?: RemotionCompositionRole
  outputFormat?: RemotionOutputFormat
  /** Inclui áudio na saída (padrão true para `mp4_h264` opaco, false para overlays transparentes). */
  includeAudio?: boolean
  version?: number
  previewOnly?: boolean
  artisticRationale?: string
  autoImportToEditor?: boolean
  placeOnTimeline?: {
    trackName?: string
    startSec: number
    durationSec?: number
    replaceClipId?: string | null
  } | null
  runtimeHomeOverride?: string | null
}

export interface RemotionCompositionManifest {
  compositionId: string
  version: number
  title: string
  projectId: string
  editorProjectId: string | null
  runId: string
  engine: 'remotion_react_tsx'
  outputPath: string
  sourceProjectDir: string
  manifestPath: string
  tsxPath: string
  inputPropsPath: string
  previewFramePath: string | null
  previewStripPath: string | null
  width: number
  height: number
  fps: number
  frameCount: number
  durationSec: number
  hasAlpha: boolean
  outputFormat: RemotionOutputFormat
  compositionRole: RemotionCompositionRole
  fileSizeBytes: number
  sha256: string
  renderElapsedMs: number
  remotionVersion: string | null
  mediaBindings: RemotionStagedMediaInfo[]
  extraFileNames: string[]
  artisticRationale: string | null
  editorAssetId: string | null
  renderedAt: string
  editable: true
}

export interface RemotionCompositionSummary {
  compositionId: string
  latestVersion: number
  versions: number[]
  title: string
  width: number
  height: number
  fps: number
  durationSec: number
  hasAlpha: boolean
  outputFormat: RemotionOutputFormat
  compositionRole: RemotionCompositionRole
  outputPath: string
  outputExists: boolean
  previewFramePath: string | null
  previewUrl: string | null
  editorAssetId: string | null
  renderedAt: string
  renderElapsedMs: number
  mediaCount: number
}

export interface RemotionCompositionDetail {
  manifest: RemotionCompositionManifest
  tsxSource: string
  extraFiles: Record<string, string>
  inputProps: Record<string, unknown>
  previewUrl: string | null
  versions: number[]
}

export interface RemotionRenderResult {
  ok: boolean
  manifest: RemotionCompositionManifest | null
  inspection: {
    probedWidth: number
    probedHeight: number
    probedDurationSec: number
    hasAlpha: boolean
    nonBlankVerified: boolean
  } | null
  titleAlphaQuality?: {
    verified: boolean
    clean: boolean
    visible: boolean
    framesInspected: number
    worstFrame: number | null
    alphaCoverage: number
    denseCoverage: number
    reason: string | null
  }
  editorAssetId: string | null
  placedClipId: string | null
  error?: string
}

export const REMOTION_RENDER_LIMITS = {
  minDimension: 64,
  maxWidth: 3840,
  maxHeight: 2160,
  minFps: 1,
  maxFps: 60,
  minDurationSec: 0.2,
  maxDurationSec: 900,
  maxFrameCount: 36_000,
  maxRenderTimeoutMs: 1_200_000,
  maxTsxChars: 1_000_000,
  maxExtraFiles: 40,
  maxMediaBindings: 120,
} as const

export function validateRemotionRenderBounds(input: {
  width: number
  height: number
  fps: number
  durationSec: number
}): {
  width: number
  height: number
  fps: number
  durationSec: number
  frameCount: number
} {
  const width = Math.round(Number(input.width))
  const height = Math.round(Number(input.height))
  const fps = Math.round(Number(input.fps))
  const durationSec = Number(input.durationSec)

  if (!Number.isFinite(width) || width < REMOTION_RENDER_LIMITS.minDimension || width > REMOTION_RENDER_LIMITS.maxWidth) {
    throw new Error(
      `REMOTION_LIMIT_EXCEEDED: width (${input.width}) fora dos limites seguros (${REMOTION_RENDER_LIMITS.minDimension}..${REMOTION_RENDER_LIMITS.maxWidth}).`,
    )
  }
  if (!Number.isFinite(height) || height < REMOTION_RENDER_LIMITS.minDimension || height > REMOTION_RENDER_LIMITS.maxHeight) {
    throw new Error(
      `REMOTION_LIMIT_EXCEEDED: height (${input.height}) fora dos limites seguros (${REMOTION_RENDER_LIMITS.minDimension}..${REMOTION_RENDER_LIMITS.maxHeight}).`,
    )
  }
  if (!Number.isFinite(fps) || fps < REMOTION_RENDER_LIMITS.minFps || fps > REMOTION_RENDER_LIMITS.maxFps) {
    throw new Error(
      `REMOTION_LIMIT_EXCEEDED: fps (${input.fps}) fora dos limites seguros (${REMOTION_RENDER_LIMITS.minFps}..${REMOTION_RENDER_LIMITS.maxFps}).`,
    )
  }
  if (
    !Number.isFinite(durationSec) ||
    durationSec < REMOTION_RENDER_LIMITS.minDurationSec ||
    durationSec > REMOTION_RENDER_LIMITS.maxDurationSec
  ) {
    throw new Error(
      `REMOTION_LIMIT_EXCEEDED: durationSec (${input.durationSec}) fora dos limites seguros (${REMOTION_RENDER_LIMITS.minDurationSec}..${REMOTION_RENDER_LIMITS.maxDurationSec}s).`,
    )
  }
  const evenWidth = width % 2 === 0 ? width : width + 1
  const evenHeight = height % 2 === 0 ? height : height + 1
  const frameCount = Math.max(1, Math.round(durationSec * fps))
  if (frameCount > REMOTION_RENDER_LIMITS.maxFrameCount) {
    throw new Error(
      `REMOTION_LIMIT_EXCEEDED: total de frames (${frameCount}) excede o limite de segurança (${REMOTION_RENDER_LIMITS.maxFrameCount}).`,
    )
  }
  return { width: evenWidth, height: evenHeight, fps, durationSec, frameCount }
}

const REMOTION_FORBIDDEN_CODE_PATTERNS: Array<{ rx: RegExp; reason: string }> = [
  {
    rx: /\brequire\s*\(\s*['"](?:node:)?(child_process|fs|fs\/promises|os|net|tls|http|https|http2|dgram|dns|worker_threads|vm|cluster|inspector|module|path)['"]\s*\)/i,
    reason: 'Módulos privilegiados Node.js são proibidos em composições Remotion.',
  },
  {
    rx: /\bfrom\s+['"]node:[^'"]+['"]|\bimport\s*\(\s*['"]node:[^'"]+['"]\s*\)/i,
    reason: 'Imports `node:*` são proibidos em composições Remotion.',
  },
  {
    rx: /\bprocess\.(env|exit|kill|binding|dlopen|cwd|chdir|mainModule)\b/i,
    reason: 'Acesso a `process.*` privilegiado é proibido em composições Remotion.',
  },
  {
    rx: /\bipcRenderer\b|\belectron\b/i,
    reason: 'Acesso direto a Electron/IPC é proibido em composições Remotion.',
  },
  {
    rx: /\beval\s*\(|\bnew\s+Function\s*\(/i,
    reason: 'Execução dinâmica via eval/Function é proibida em composições Remotion.',
  },
  {
    rx: /\bfetch\s*\(\s*['"`]https?:\/\/|\bXMLHttpRequest\b|\bWebSocket\s*\(/i,
    reason: 'Requisições de rede externas são proibidas em composições Remotion sandboxed.',
  },
  {
    rx: /\bdocument\.cookie\b|\blocalStorage\b|\bsessionStorage\b/i,
    reason: 'Acesso a cookies/storage do navegador é proibido em composições Remotion.',
  },
  {
    rx: /@import\s+url\(\s*['"]?https?:\/\/|<script[^>]+src=['"]https?:\/\//i,
    reason: 'Importação de scripts ou CSS remotos externos é proibida em composições Remotion.',
  },
]

const IMPORT_SPECIFIER_RE =
  /(?:^|[\s;])(?:import|export)\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]|import\s*\(\s*['"]([^'"]+)['"]\s*\)/gm

function isAllowedRemotionImport(specifier: string): boolean {
  const s = specifier.trim()
  if (!s) return false
  if (s === 'remotion' || s === 'react' || s === 'react-dom' || s === 'react/jsx-runtime') return true
  if (s.startsWith('@remotion/')) return true
  if (s.startsWith('./') && !s.includes('..') && !s.includes('\\')) return true
  return false
}

export function isValidRemotionExtraFileName(fileName: string): boolean {
  const trimmed = String(fileName ?? '').trim()
  if (!trimmed || trimmed.length > 96) return false
  if (trimmed.includes('..') || trimmed.includes('/') || trimmed.includes('\\') || trimmed.includes('\0')) return false
  if (/^(index|Root)\.(ts|tsx|js|jsx)$/i.test(trimmed)) return false
  return /^[A-Za-z0-9][A-Za-z0-9._-]*\.(ts|tsx|css|json)$/i.test(trimmed)
}

export function auditRemotionTsxSafety(
  tsxSource: string,
  extraFiles?: Record<string, string> | null,
): { safe: boolean; violations: string[] } {
  const violations: string[] = []
  const mainCode = String(tsxSource ?? '')
  if (!mainCode.trim()) {
    return { safe: false, violations: ['Código TSX da composição Remotion está vazio.'] }
  }

  let totalChars = mainCode.length
  const filesToAudit: Array<{ name: string; code: string }> = [{ name: 'Composition.tsx', code: mainCode }]

  if (extraFiles && typeof extraFiles === 'object') {
    const entries = Object.entries(extraFiles)
    if (entries.length > REMOTION_RENDER_LIMITS.maxExtraFiles) {
      violations.push(`Número de arquivos auxiliares excede o limite (${REMOTION_RENDER_LIMITS.maxExtraFiles}).`)
    }
    for (const [name, content] of entries) {
      if (!isValidRemotionExtraFileName(name)) {
        violations.push(`Nome de arquivo auxiliar inválido ou fora de src/: "${name}".`)
        continue
      }
      const code = String(content ?? '')
      totalChars += code.length
      filesToAudit.push({ name, code })
    }
  }

  if (totalChars > REMOTION_RENDER_LIMITS.maxTsxChars) {
    violations.push(`Tamanho total do código TSX excede o limite de segurança (${REMOTION_RENDER_LIMITS.maxTsxChars} caracteres).`)
  }

  for (const file of filesToAudit) {
    for (const rule of REMOTION_FORBIDDEN_CODE_PATTERNS) {
      if (rule.rx.test(file.code)) {
        violations.push(`[${file.name}] ${rule.reason}`)
      }
    }
    const atlasBrand = findForbiddenAtlasBrandingInCode(file.code, 'tsx')
    if (atlasBrand) {
      violations.push(`[${file.name}] ${formatAtlasBrandingForbiddenMessage(atlasBrand)}`)
    }
    if (file.name.endsWith('.ts') || file.name.endsWith('.tsx')) {
      IMPORT_SPECIFIER_RE.lastIndex = 0
      let match: RegExpExecArray | null
      while ((match = IMPORT_SPECIFIER_RE.exec(file.code)) !== null) {
        const spec = match[1] || match[2] || ''
        if (spec && !isAllowedRemotionImport(spec)) {
          violations.push(
            `[${file.name}] Import "${spec}" não é permitido no sandbox Remotion (use remotion, @remotion/*, react ou arquivos locais "./*").`,
          )
        }
      }
    }
  }

  return { safe: violations.length === 0, violations }
}

export const DEFAULT_REMOTION_STARTER_TSX = `import React from 'react'
import { AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion'

type Props = {
  headline?: string
  subtitle?: string
  accentColor?: string
}

export default function Main({
  headline = 'Título da Música',
  subtitle = 'Nome do Artista',
  accentColor = '#ff5a36',
}: Props) {
  const frame = useCurrentFrame()
  const { fps, durationInFrames } = useVideoConfig()

  const enter = spring({ frame, fps, config: { damping: 20, stiffness: 120 } })
  const exit = interpolate(frame, [durationInFrames - 18, durationInFrames], [1, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  })
  const opacity = enter * exit
  const translateY = interpolate(enter, [0, 1], [32, 0])

  return (
    <AbsoluteFill
      style={{
        justifyContent: 'center',
        alignItems: 'center',
        fontFamily: 'Archivo, Segoe UI, sans-serif',
      }}
    >
      <div
        style={{
          opacity,
          transform: \`translateY(\${translateY}px)\`,
          textAlign: 'center',
          padding: '0 80px',
        }}
      >
        <div
          style={{
            fontSize: 82,
            fontWeight: 700,
            letterSpacing: '-0.03em',
            color: '#faf6f4',
            textShadow: '0 4px 18px rgba(0, 0, 0, 0.55)',
          }}
        >
          {headline}
        </div>
        <div
          style={{
            marginTop: 18,
            fontSize: 30,
            fontWeight: 500,
            color: accentColor,
            textShadow: '0 2px 12px rgba(0, 0, 0, 0.5)',
          }}
        >
          {subtitle}
        </div>
      </div>
    </AbsoluteFill>
  )
}
`
