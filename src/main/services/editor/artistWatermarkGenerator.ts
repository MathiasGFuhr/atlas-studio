import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { editorRepository } from '../../repositories/editorRepository'
import { runFfmpegResult } from '../audio/ffmpeg'
import { defaultMotionCompositionEngine } from '../creativeRuntime/MotionCompositionEngine'
import { logger } from '../logging/logger'
import {
  EDITOR_DEFAULT_CLIP_ANIMATION,
  type EditorAsset,
  type EditorTimeline,
  type EditorWatermark,
  type EditorWatermarkCorner,
} from '../../../shared/editor/types'
import { createEditorId } from '../../../shared/editor/timelineOps'
import {
  buildVideoWatermarkHtml, VIDEO_WATERMARK_HEIGHT, VIDEO_WATERMARK_WIDTH, watermarkDesignKey, type WatermarkDesign,
} from '../../../shared/editor/watermarkDesign'
import { renderLogoDataUrl, type ArtistLogo } from './artistLogoLibrary'
import { trimTransparentPng, readPngSize, watermarkFonts } from './watermarkRaster'

export const ARTIST_WATERMARK_WIDTH = 1200
export const ARTIST_WATERMARK_HEIGHT = 280
export const ARTIST_WATERMARK_STYLE_VERSION = 'v1'
/** Marca com o logotipo do artista e o nome da música. */
export const VIDEO_WATERMARK_STYLE_VERSION = 'v2'

/** Desenhos automáticos antigos (iniciais em caixinha, nome interno do projeto): são refeitos sozinhos. */
export const isLegacyGeneratedWatermark = (sourcePath: string) => /^artist-watermark-.+-v1-[0-9a-f]{10}\.png$/i.test(path.basename(sourcePath))

export interface GenerateArtistWatermarkOptions {
  artistName: string
  subtitle?: string | null
  /** Desenho próprio do vídeo; `subtitle` passa a ser o nome da música. Sem ele, usa a assinatura clássica. */
  design?: WatermarkDesign
  /** Logotipo do artista quando o desenho é `logo`. */
  logo?: ArtistLogo | null
  outputDir: string
  /** Em testes Vitest usa fallback leve sem abrir Chromium, exceto quando explicitamente solicitado. */
  preferChromiumInTests?: boolean
  runtimeHomeOverride?: string | null
}

export interface GeneratedArtistWatermarkResult {
  filePath: string
  width: number
  height: number
  artistName: string
  initials: string
  renderer: 'chromium_rgba' | 'ffmpeg_rgba' | 'cached'
  sha256: string
}

const NAME_CONNECTORS = new Set([
  'de',
  'da',
  'do',
  'das',
  'dos',
  'e',
  'y',
  'the',
  'of',
  'and',
  'banda',
  'ministerio',
  'ministério',
])

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function escapeDrawtext(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/:/g, '\\:')
    .replace(/'/g, "'\\''")
    .replace(/%/g, '\\%')
    .replace(/\r?\n/g, ' ')
}

function slugifyArtist(name: string): string {
  const base = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
  return base || 'artista'
}

/**
 * Extrai monograma editorial de 2 letras a partir do nome do artista/cantor,
 * ignorando conectores comuns ("Daniel de Jesus" -> "DJ", "Aline Barros" -> "AB").
 */
export function computeArtistInitials(artistName: string): string {
  const cleaned = artistName
    .replace(/[^\p{L}\p{N}\s'-]/gu, ' ')
    .trim()
  if (!cleaned) return 'AS'
  const words = cleaned.split(/\s+/).filter(Boolean)
  const significant = words.filter((w) => !NAME_CONNECTORS.has(w.toLowerCase()))
  const pool = significant.length > 0 ? significant : words
  if (pool.length === 1) {
    return pool[0]!.slice(0, 2).toUpperCase()
  }
  const first = pool[0]!.charAt(0)
  const last = pool[pool.length - 1]!.charAt(0)
  return `${first}${last}`.toUpperCase()
}

/**
 * Monta HTML/SVG editorial de assinatura do artista sobre fundo 100% transparente (1200×280)
 * com emblema circular champanhe-ouro, divisória hairline, tipografia serifada e sombra ambiente
 * suave para legibilidade sobre sombras escuras ou luz forte de palco.
 */
export function buildArtistWatermarkHtml(input: {
  artistName: string
  subtitle?: string | null
}): { html: string; artistLabel: string; initials: string } {
  const artistLabel = input.artistName.trim().replace(/\s+/g, ' ').slice(0, 48) || 'Atlas Studio'
  const initials = computeArtistInitials(artistLabel)
  const subtitleLabel = (input.subtitle ?? 'OFICIAL').trim().slice(0, 28)

  // Escala responsiva para nomes longos sem quebrar linha nem cortar bordas
  const nameFontPx =
    artistLabel.length <= 16 ? 48 : artistLabel.length <= 24 ? 40 : artistLabel.length <= 32 ? 34 : 28

  const safeName = escapeHtml(artistLabel.toUpperCase())
  const safeInitials = escapeHtml(initials)
  const safeSubtitle = escapeHtml(subtitleLabel.toUpperCase())

  const html = `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8" />
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    width: ${ARTIST_WATERMARK_WIDTH}px;
    height: ${ARTIST_WATERMARK_HEIGHT}px;
    background: transparent !important;
    overflow: hidden;
    display: flex;
    align-items: center;
    justify-content: flex-end;
    padding: 0 28px;
    -webkit-font-smoothing: antialiased;
  }
  .lockup {
    display: inline-flex;
    align-items: center;
    gap: 28px;
    filter:
      drop-shadow(0 2px 5px rgba(0, 0, 0, 0.88))
      drop-shadow(0 6px 18px rgba(0, 0, 0, 0.52));
  }
  .crest {
    width: 112px;
    height: 112px;
    flex: 0 0 112px;
  }
  .divider {
    width: 2px;
    height: 86px;
    background: linear-gradient(
      180deg,
      rgba(232, 200, 138, 0) 0%,
      rgba(232, 200, 138, 0.85) 22%,
      rgba(232, 200, 138, 0.85) 78%,
      rgba(232, 200, 138, 0) 100%
    );
    flex: 0 0 2px;
  }
  .wordmark {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    justify-content: center;
    gap: 10px;
  }
  .artist-name {
    font-family: serif;
    font-size: ${nameFontPx}px;
    font-weight: 500;
    line-height: 1.05;
    letter-spacing: 0.14em;
    color: #FAF6EE;
    white-space: nowrap;
  }
  .subtitle-row {
    display: inline-flex;
    align-items: center;
    gap: 12px;
  }
  .subtitle-bar {
    width: 28px;
    height: 1.5px;
    background: rgba(232, 200, 138, 0.9);
  }
  .subtitle-text {
    font-family: "Archivo", "Segoe UI", sans-serif;
    font-size: 18px;
    font-weight: 600;
    letter-spacing: 0.38em;
    color: #E8C88A;
    white-space: nowrap;
  }
</style>
</head>
<body>
  <div class="lockup">
    <svg class="crest" viewBox="0 0 112 112" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <defs>
        <linearGradient id="goldRing" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="#F3DFB4" stop-opacity="0.95" />
          <stop offset="55%" stop-color="#D9B16B" stop-opacity="0.9" />
          <stop offset="100%" stop-color="#FAF0D8" stop-opacity="0.88" />
        </linearGradient>
      </defs>
      <circle cx="56" cy="56" r="50" fill="rgba(16, 12, 9, 0.28)" stroke="url(#goldRing)" stroke-width="2.2" />
      <circle cx="56" cy="56" r="43" fill="none" stroke="#E8C88A" stroke-opacity="0.42" stroke-width="1" />
      <polygon points="56,3 59,7 56,11 53,7" fill="#E8C88A" fill-opacity="0.9" />
      <polygon points="56,101 59,105 56,109 53,105" fill="#E8C88A" fill-opacity="0.9" />
      <text
        x="56"
        y="66"
        text-anchor="middle"
        font-family="Instrument Serif, serif"
        font-size="38"
        font-weight="500"
        letter-spacing="2"
        fill="#FAF6EE"
      >${safeInitials}</text>
    </svg>
    <div class="divider"></div>
    <div class="wordmark">
      <div class="artist-name">${safeName}</div>
      ${
        safeSubtitle
          ? `<div class="subtitle-row"><span class="subtitle-bar"></span><span class="subtitle-text">${safeSubtitle}</span></div>`
          : ''
      }
    </div>
  </div>
  <script>
    window.__atlasRenderReady = true;
    window.__atlasSeekTo = function() {};
  </script>
</body>
</html>`

  return { html, artistLabel, initials }
}

function resolveWindowsSerifFont(): string | null {
  const candidates =
    process.platform === 'win32'
      ? [
          path.join(process.env.WINDIR || 'C:\\Windows', 'Fonts', 'georgia.ttf'),
          path.join(process.env.WINDIR || 'C:\\Windows', 'Fonts', 'times.ttf'),
          path.join(process.env.WINDIR || 'C:\\Windows', 'Fonts', 'segoeui.ttf'),
        ]
      : [
          '/usr/share/fonts/truetype/dejavu/DejaVuSerif.ttf',
          '/System/Library/Fonts/Supplemental/Georgia.ttf',
        ]
  for (const c of candidates) {
    if (fs.existsSync(c)) return c
  }
  return null
}

async function renderFallbackWatermarkViaFfmpeg(input: {
  artistLabel: string
  subtitleLabel: string
  destPath: string
}): Promise<void> {
  const fontFile = resolveWindowsSerifFont()
  const fontArg = fontFile
    ? `:fontfile='${fontFile.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'")}'`
    : ''
  const nameEsc = escapeDrawtext(input.artistLabel.toUpperCase())
  const subEsc = escapeDrawtext(input.subtitleLabel.toUpperCase())
  const filterParts = [
    `drawtext=text='${nameEsc}'${fontArg}:fontsize=48:fontcolor=0xFAF6EE:shadowcolor=0x000000@0.85:shadowx=2:shadowy=3:x=w-tw-36:y=82`,
  ]
  if (subEsc) {
    filterParts.push(
      `drawtext=text='${subEsc}'${fontArg}:fontsize=20:fontcolor=0xE8C88A:shadowcolor=0x000000@0.85:shadowx=1:shadowy=2:x=w-tw-36:y=152`,
    )
  }
  const vf = `format=rgba,${filterParts.join(',')}`
  const res = await runFfmpegResult(
    [
      '-y',
      '-hide_banner',
      '-loglevel',
      'error',
      '-f',
      'lavfi',
      '-i',
      `color=c=black@0.0:s=${ARTIST_WATERMARK_WIDTH}x${ARTIST_WATERMARK_HEIGHT}:d=0.1,format=rgba`,
      '-vf',
      vf,
      '-frames:v',
      '1',
      input.destPath,
    ],
    { timeoutMs: 20_000 },
  )
  if (res.code !== 0 || !fs.existsSync(input.destPath) || fs.statSync(input.destPath).size < 256) {
    throw new Error(`FFmpeg watermark fallback falhou: ${res.stderr.slice(-300)}`)
  }
}

/**
 * Gera (ou reaproveita do cache determinístico) um arquivo PNG RGBA transparente
 * de alta definição com a marca d'água profissional de assinatura do artista/cantor.
 */
export async function generateArtistSignatureWatermarkPng(
  options: GenerateArtistWatermarkOptions,
): Promise<GeneratedArtistWatermarkResult> {
  const artistName = options.artistName.trim().replace(/\s+/g, ' ') || 'Atlas Studio'
  const subtitle = options.subtitle === undefined ? 'OFICIAL' : options.subtitle
  const classic = buildArtistWatermarkHtml({ artistName, subtitle })
  const { artistLabel, initials } = classic
  const { design, logo } = options
  const style = design ? VIDEO_WATERMARK_STYLE_VERSION : ARTIST_WATERMARK_STYLE_VERSION
  const canvas = design
    ? { width: VIDEO_WATERMARK_WIDTH, height: VIDEO_WATERMARK_HEIGHT }
    : { width: ARTIST_WATERMARK_WIDTH, height: ARTIST_WATERMARK_HEIGHT }

  fs.mkdirSync(options.outputDir, { recursive: true })
  const slug = slugifyArtist(artistLabel)
  const hashSuffix = crypto
    .createHash('sha256')
    .update(`${style}|${artistLabel}|${subtitle ?? ''}${design ? `|${watermarkDesignKey(design)}` : ''}${logo ? `|${fs.statSync(logo.file).mtimeMs}` : ''}`)
    .digest('hex')
    .slice(0, 10)
  const destPath = path.resolve(
    options.outputDir,
    `artist-watermark-${slug}-${style}-${hashSuffix}.png`,
  )

  const sizeOf = (file: string) => readPngSize(file) ?? { width: ARTIST_WATERMARK_WIDTH, height: ARTIST_WATERMARK_HEIGHT }

  if (fs.existsSync(destPath) && fs.statSync(destPath).size > 512) {
    const sha256 = crypto.createHash('sha256').update(fs.readFileSync(destPath)).digest('hex')
    return {
      filePath: destPath,
      ...sizeOf(destPath),
      artistName: artistLabel,
      initials,
      renderer: 'cached',
      sha256,
    }
  }

  const useChromium =
    process.env.VITEST !== 'true' || options.preferChromiumInTests === true

  if (useChromium) {
    try {
      const html = design
        ? buildVideoWatermarkHtml({
            artistName: artistLabel, songTitle: subtitle, design,
            logoUrl: logo ? await renderLogoDataUrl(logo) : null,
          })
        : classic.html
      const artifact = await defaultMotionCompositionEngine.renderComposition(
        {
          compositionId: `wm_${slug}_${hashSuffix}`,
          engine: 'hyperframes_html',
          title: `Marca d'água · ${artistLabel}`,
          ...canvas,
          fps: 1,
          durationSec: 1,
          transparentBackground: true,
          outputFormat: 'png_sequence',
          htmlSource: html,
          ...(design ? { fonts: watermarkFonts(options.runtimeHomeOverride) } : {}),
          parameters: {},
          version: 1,
          projectId: `watermark_${slug}`,
          runId: 'artist_watermark',
          artisticRationale: `Assinatura profissional de canto para ${artistLabel}`,
        },
        {
          runtimeHomeOverride: options.runtimeHomeOverride,
          maxRenderTimeoutMs: 25_000,
        },
      )
      const sourcePng =
        artifact.previewFramePath && fs.existsSync(artifact.previewFramePath)
          ? artifact.previewFramePath
          : path.join(artifact.outputPath, 'frame_00000.png')
      if (fs.existsSync(sourcePng) && fs.statSync(sourcePng).size > 512) {
        const tmpDest = `${destPath}.${process.pid}.${Date.now()}.tmp`
        if (design) await trimTransparentPng(sourcePng, tmpDest)
        else fs.copyFileSync(sourcePng, tmpDest)
        fs.renameSync(tmpDest, destPath)
        const sha256 = crypto.createHash('sha256').update(fs.readFileSync(destPath)).digest('hex')
        return {
          filePath: destPath,
          ...sizeOf(destPath),
          artistName: artistLabel,
          initials,
          renderer: 'chromium_rgba',
          sha256,
        }
      }
    } catch (err) {
      logger.warn('editor.artist_watermark.chromium_fallback', {
        artistName: artistLabel,
        error: err instanceof Error ? err.message : String(err),
      })
    }
  }

  // Com o nome de versão antigo, a marca de emergência é refeita na próxima vez que o vídeo abrir.
  const plainPath = destPath.replace(`-${style}-`, `-${ARTIST_WATERMARK_STYLE_VERSION}-`)
  await renderFallbackWatermarkViaFfmpeg({
    artistLabel,
    subtitleLabel: subtitle ?? '',
    destPath: plainPath,
  })
  const sha256 = crypto.createHash('sha256').update(fs.readFileSync(plainPath)).digest('hex')
  return {
    filePath: plainPath,
    ...sizeOf(plainPath),
    artistName: artistLabel,
    initials,
    renderer: 'ffmpeg_rgba',
    sha256,
  }
}

/**
 * Garante o asset PNG transparente da marca d'água profissional do artista na biblioteca
 * do projeto do Editor e devolve um objeto `EditorWatermark` pronto para a timeline.
 */
export async function ensureArtistSignatureWatermarkAsset(input: {
  editorProjectId: string
  artistName: string
  subtitle?: string | null
  design?: WatermarkDesign
  logo?: ArtistLogo | null
  outputDir: string
  corner?: EditorWatermarkCorner
  scale?: number
  opacity?: number
  margin?: number
  preferChromiumInTests?: boolean
  runtimeHomeOverride?: string | null
}): Promise<{ asset: EditorAsset; watermark: EditorWatermark; generated: GeneratedArtistWatermarkResult }> {
  const generated = await generateArtistSignatureWatermarkPng({
    artistName: input.artistName,
    subtitle: input.subtitle,
    design: input.design,
    logo: input.logo,
    outputDir: input.outputDir,
    preferChromiumInTests: input.preferChromiumInTests,
    runtimeHomeOverride: input.runtimeHomeOverride,
  })

  const existing = editorRepository.findAssetBySource(input.editorProjectId, generated.filePath)
  const asset =
    existing ??
    editorRepository.createAsset({
      projectId: input.editorProjectId,
      kind: 'image',
      origin: 'file',
      name: `Marca d'água · ${generated.artistName}`,
      sourcePath: generated.filePath,
      duration: 5,
      width: generated.width,
      height: generated.height,
      fps: 24,
      hasAudio: false,
    })

  const watermark: EditorWatermark = {
    id: createEditorId(),
    assetId: asset.id,
    corner: input.corner ?? 'top-right',
    scale: input.scale ?? 0.165,
    opacity: input.opacity ?? 0.84,
    margin: input.margin ?? 0.03,
    animation: {
      ...EDITOR_DEFAULT_CLIP_ANIMATION,
      inId: 'in-fade',
      outId: 'out-fade',
      inDuration: 0.8,
      outDuration: 3.2,
    },
  }

  return { asset, watermark, generated }
}

/**
 * Anexa a marca d'água profissional do artista à timeline somente quando ainda não há
 * marca d'água configurada (preserva customizações manuais existentes).
 */
export function attachDefaultArtistWatermarkIfAbsent(
  timeline: EditorTimeline,
  watermark: EditorWatermark | null,
): EditorTimeline {
  if (!watermark) return timeline
  if (timeline.watermarks.length > 0) return timeline
  return {
    ...timeline,
    watermarks: [watermark],
  }
}
