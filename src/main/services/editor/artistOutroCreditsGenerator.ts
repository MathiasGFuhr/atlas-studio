import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { editorRepository } from '../../repositories/editorRepository'
import { runFfmpegResult } from '../audio/ffmpeg'
import { defaultMotionCompositionEngine } from '../creativeRuntime/MotionCompositionEngine'
import { logger } from '../logging/logger'
import { findForbiddenAtlasVideoBranding } from '../../../shared/editor/brandPolicy'
import { computeArtistInitials } from './artistWatermarkGenerator'
import {
  EDITOR_DEFAULT_CLIP_ANIMATION,
  type EditorAsset,
  type EditorClip,
  type EditorTimeline,
  type EditorTrack,
} from '../../../shared/editor/types'
import { createEditorId } from '../../../shared/editor/timelineOps'

export const CLOSING_CREDITS_STYLE_VERSION = 'v2'
export const CLOSING_CREDITS_DEFAULT_DURATION_SEC = 12.6
export const CLOSING_CREDITS_TRACK_NAME = 'Overlay Gráfico · Code Lab'
export const CLOSING_CREDITS_SLOT_ID = 'closing-credits-outro'

export interface ClosingCreditEntry {
  role: string
  names: string
}

export interface BandMemberCreditInput {
  name: string
  instrument?: string | null
  role?: string | null
}

export interface GenerateClosingCreditsOptions {
  artistName: string
  songTitle: string
  finalMessage: string
  finalSubMessage?: string | null
  credits: ClosingCreditEntry[]
  year?: number
  productionLabel?: string | null
  outputDir: string
  width?: number
  height?: number
  fps?: number
  durationSec?: number
  /** Em testes Vitest usa fallback leve sem abrir Chromium, exceto quando explicitamente solicitado. */
  preferChromiumInTests?: boolean
  runtimeHomeOverride?: string | null
  projectIdForSandbox?: string
  /**
   * Por cima da cena final própria do clipe: só frase final e créditos, sem o emblema e sem a
   * cortina preta fixos (a última imagem é a cena única criada pela IA para esta música).
   */
  overClosingScene?: boolean
}

export interface GeneratedClosingCreditsResult {
  filePath: string
  width: number
  height: number
  fps: number
  durationSec: number
  artistName: string
  songTitle: string
  initials: string
  renderer: 'chromium_plates_webm_alpha' | 'ffmpeg_webm_alpha' | 'cached'
  sha256: string
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function slugify(name: string): string {
  const base = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 36)
  return base || 'encerramento'
}

/**
 * Normaliza descrições longas de instrumentos ("Bateria acústica de madeira escura com peles...")
 * em rótulos curtos e elegantes de ficha técnica de show/DVD ("Bateria", "Violão", "Guitarra", etc.).
 */
export function normalizeInstrumentCreditRole(rawInstrument: string | null | undefined): string {
  const lower = (rawInstrument ?? '').trim().toLowerCase()
  if (!lower) return 'Banda'
  if (/viol[aã]o|acoustic guitar/.test(lower)) return 'Violão'
  if (/guitarra|telecaster|stratocaster|les paul|electric guitar/.test(lower)) return 'Guitarra'
  if (/bateria|drums|percuss/.test(lower)) return 'Bateria'
  if (/baixo|bass/.test(lower)) return 'Baixo'
  if (/teclado|piano|synth|keyboard|hammond/.test(lower)) return 'Teclados'
  if (/violino|cello|violoncelo|cordas|strings/.test(lower)) return 'Cordas'
  if (/sax|trompete|metais|brass|flauta/.test(lower)) return 'Sopros'
  if (/backing|coral|voz|vocal/.test(lower)) return 'Vocais'
  const firstWord = rawInstrument!.trim().split(/\s+/)[0] ?? 'Banda'
  return firstWord.charAt(0).toUpperCase() + firstWord.slice(1, 22)
}

function pluralizeCreditRole(role: string, count: number): string {
  if (count <= 1) return role
  const lower = role.toLowerCase()
  if (lower === 'violão') return 'Violões'
  if (lower === 'guitarra') return 'Guitarras'
  if (lower === 'baixo') return 'Baixos'
  if (lower === 'bateria') return 'Bateria & Percussão'
  if (lower.endsWith('s')) return role
  return `${role}s`
}

/**
 * Monta uma ficha técnica equilibrada (até 6 entradas) a partir do artista principal,
 * dos integrantes reais cadastrados em `artist_profiles` (agrupando instrumentos iguais)
 * e do crédito de direção/produção.
 */
export function buildProductionCreditsList(input: {
  artistName: string
  bandMembers?: BandMemberCreditInput[] | null
  productionCredit?: string | null
}): ClosingCreditEntry[] {
  const artist = input.artistName.trim() || 'Artista'
  const rawProduction = (input.productionCredit ?? '').trim()
  const production = rawProduction && !findForbiddenAtlasVideoBranding(rawProduction) ? rawProduction : ''
  const entries: ClosingCreditEntry[] = [{ role: 'Voz Principal', names: artist }]

  const grouped = new Map<string, string[]>()
  for (const member of input.bandMembers ?? []) {
    const name = member?.name?.trim()
    if (!name) continue
    const role = normalizeInstrumentCreditRole(member.instrument || member.role)
    const list = grouped.get(role) ?? []
    if (!list.includes(name)) list.push(name)
    grouped.set(role, list)
  }

  for (const [role, names] of grouped.entries()) {
    if (entries.length >= 5) break
    entries.push({
      role: pluralizeCreditRole(role, names.length),
      names: names.join(' · '),
    })
  }

  if (entries.length === 1) {
    entries.push({ role: 'Produção Musical', names: artist })
    if (production) {
      entries.push({ role: 'Direção Audiovisual', names: production })
    }
  } else if (production) {
    entries.push({ role: 'Direção & Produção', names: production })
  }

  return entries.slice(0, 6)
}

/**
 * Gera uma mensagem final padrão poética e coerente caso a produção ainda não tenha
 * definido uma frase personalizada.
 */
export function buildDefaultFinalMessage(input: {
  songTitle: string
  conceptTitle?: string | null
}): { finalMessage: string; finalSubMessage: string } {
  const concept = (input.conceptTitle ?? '').trim()
  if (/cadeira\s+[àa]\s+mesa/i.test(concept)) {
    return {
      finalMessage: 'A cadeira à mesa continua preparada.',
      finalSubMessage: 'Para cada família que ora e espera — nunca desista.',
    }
  }
  const cleanTitle = input.songTitle.trim() || 'Esta Canção'
  return {
    finalMessage: `Que “${cleanTitle}” permaneça viva em cada coração.`,
    finalSubMessage: 'Obrigado por assistir e compartilhar esta história.',
  }
}

export interface ClosingCreditsPlatesHtml {
  act1MessageHtml: string
  act2CreditsHtml: string
  act3SignatureHtml: string
  artistLabel: string
  songLabel: string
  initials: string
}

/**
 * Monta as 3 pranchas editoriais nativas em 1920×1080 RGBA transparente (renderizadas em 1 quadro
 * cada pelo Chromium Headless em ~2 s e compostas pelo FFmpeg em WebM VP9 Alpha 24 fps com
 * transições cinematográficas e cortina final para preto puro).
 */
export function buildClosingCreditsPlatesHtml(input: {
  artistName: string
  songTitle: string
  finalMessage: string
  finalSubMessage?: string | null
  credits: ClosingCreditEntry[]
  year?: number
  productionLabel?: string | null
  width?: number
  height?: number
}): ClosingCreditsPlatesHtml {
  const width = Math.max(640, Math.round(input.width ?? 1920))
  const height = Math.max(360, Math.round(input.height ?? 1080))
  const artistLabel = input.artistName.trim().replace(/\s+/g, ' ').slice(0, 48) || 'Artista'
  const songLabel = input.songTitle.trim().replace(/\s+/g, ' ').slice(0, 64) || 'Produção Original'
  const initials = computeArtistInitials(artistLabel)
  const mainQuote = input.finalMessage.trim().replace(/\s+/g, ' ').slice(0, 140)
  const subQuote = (input.finalSubMessage ?? '').trim().replace(/\s+/g, ' ').slice(0, 140)
  const year = input.year ?? new Date().getFullYear()
  const rawProductionLabel = (input.productionLabel ?? '').trim().slice(0, 40)
  const productionLabel = rawProductionLabel && !findForbiddenAtlasVideoBranding(rawProductionLabel) ? rawProductionLabel : ''
  const credits = (
    input.credits.length > 0 ? input.credits : buildProductionCreditsList({ artistName: artistLabel })
  ).slice(0, 6)

  const scale = width / 1920
  const px = (n: number) => `${Math.max(1, Math.round(n * scale))}px`
  const quoteFontSize = mainQuote.length <= 44 ? px(58) : mainQuote.length <= 68 ? px(48) : px(40)
  const titleFontSize = songLabel.length <= 28 ? px(46) : px(36)

  const commonCss = `
    html, body {
      margin: 0;
      padding: 0;
      width: ${width}px;
      height: ${height}px;
      background: transparent !important;
      overflow: hidden;
    }
    .plate {
      position: relative;
      width: ${width}px;
      height: ${height}px;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      text-align: center;
      padding: ${px(90)} ${px(150)};
      box-sizing: border-box;
      -webkit-font-smoothing: antialiased;
      text-rendering: geometricPrecision;
    }
    .eyebrow {
      font-family: "Archivo", "Segoe UI", sans-serif;
      font-size: ${px(14)};
      font-weight: 500;
      letter-spacing: 0.44em;
      text-indent: 0.44em;
      text-transform: uppercase;
      color: rgba(226, 190, 121, 0.9);
      text-shadow: 0 ${px(2)} ${px(12)} rgba(0, 0, 0, 0.85);
    }
    .gold-rule {
      height: ${px(2)};
      background: linear-gradient(90deg, rgba(226, 190, 121, 0), rgba(226, 190, 121, 0.94), rgba(226, 190, 121, 0));
      box-shadow: 0 0 ${px(14)} rgba(226, 190, 121, 0.36);
    }
  `

  const readyScript = `<script>window.__ATLAS_SEEK__ = function () {}; window.__atlasRenderReady = true;</script>`

  // PRANCHA 1 — Mensagem Final Poética sobre véu radial suave (deixando palco e plateia visíveis atrás)
  const act1MessageHtml = `
<style>
  ${commonCss}
  .plate-msg {
    background: radial-gradient(ellipse 74% 66% at 50% 52%, rgba(8, 6, 5, 0.74) 0%, rgba(7, 5, 4, 0.46) 62%, rgba(5, 4, 3, 0.62) 100%);
  }
  .rule-1 { width: ${px(96)}; margin: ${px(24)} 0 ${px(28)} 0; }
  .quote-main {
    max-width: ${px(1240)};
    font-family: serif;
    font-style: italic;
    font-weight: 400;
    font-size: ${quoteFontSize};
    line-height: 1.24;
    letter-spacing: 0.012em;
    color: #F8F2E7;
    text-shadow: 0 ${px(4)} ${px(26)} rgba(0, 0, 0, 0.92), 0 ${px(1)} ${px(4)} rgba(0, 0, 0, 0.95);
  }
  .quote-sub {
    margin-top: ${px(24)};
    max-width: ${px(980)};
    font-family: "Archivo", "Segoe UI", sans-serif;
    font-weight: 400;
    font-size: ${px(22)};
    line-height: 1.48;
    letter-spacing: 0.085em;
    color: #E2BE79;
    text-shadow: 0 ${px(2)} ${px(14)} rgba(0, 0, 0, 0.9);
  }
</style>
<div class="plate plate-msg">
  <div class="eyebrow">MENSAGEM FINAL</div>
  <div class="gold-rule rule-1"></div>
  <div class="quote-main">“${escapeHtml(mainQuote)}”</div>
  ${subQuote ? `<div class="quote-sub">${escapeHtml(subQuote)}</div>` : ''}
</div>
${readyScript}
`.trim()

  // PRANCHA 2 — Ficha Técnica editorial simétrica em 2 colunas sobre vinheta teatral
  const creditItemsHtml = credits
    .map(
      (item) => `
        <div class="credit-item">
          <div class="credit-role">${escapeHtml(item.role.toUpperCase())}</div>
          <div class="credit-names">${escapeHtml(item.names)}</div>
        </div>`,
    )
    .join('')

  const act2CreditsHtml = `
<style>
  ${commonCss}
  .plate-credits {
    background: radial-gradient(ellipse 72% 72% at 50% 50%, rgba(8, 6, 5, 0.87) 0%, rgba(7, 5, 4, 0.74) 64%, rgba(4, 3, 2, 0.86) 100%);
  }
  .credits-title {
    margin-top: ${px(14)};
    font-family: serif;
    font-weight: 400;
    font-size: ${titleFontSize};
    letter-spacing: 0.04em;
    color: #F8F2E7;
    text-shadow: 0 ${px(3)} ${px(20)} rgba(0, 0, 0, 0.9);
  }
  .rule-2 { width: ${px(144)}; margin: ${px(22)} 0 ${px(34)} 0; }
  .credits-grid {
    width: 100%;
    max-width: ${px(980)};
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    column-gap: ${px(96)};
    row-gap: ${px(34)};
  }
  .credit-item {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: ${px(8)};
  }
  .credit-role {
    font-family: "Archivo", "Segoe UI", sans-serif;
    font-size: ${px(13)};
    font-weight: 600;
    letter-spacing: 0.32em;
    text-indent: 0.32em;
    color: rgba(226, 190, 121, 0.9);
    text-shadow: 0 ${px(1)} ${px(8)} rgba(0, 0, 0, 0.88);
  }
  .credit-names {
    font-family: serif;
    font-size: ${px(27)};
    font-weight: 400;
    letter-spacing: 0.03em;
    color: #F8F2E7;
    text-shadow: 0 ${px(2)} ${px(14)} rgba(0, 0, 0, 0.9);
  }
</style>
<div class="plate plate-credits">
  <div class="eyebrow">FICHA TÉCNICA</div>
  <div class="credits-title">${escapeHtml(songLabel)}</div>
  <div class="gold-rule rule-2"></div>
  <div class="credits-grid">${creditItemsHtml}</div>
</div>
${readyScript}
`.trim()

  // PRANCHA 3 — Emblema circular do artista + assinatura de encerramento (fundo transparente sobre cortina escura no FFmpeg)
  const crestSize = Math.round(104 * scale)
  const act3SignatureHtml = `
<style>
  ${commonCss}
  .plate-sign {
    background: transparent !important;
  }
  .crest-wrap {
    display: flex;
    align-items: center;
    justify-content: center;
    margin-bottom: ${px(26)};
    filter: drop-shadow(0 ${px(4)} ${px(18)} rgba(0, 0, 0, 0.85));
  }
  .final-artist {
    font-family: serif;
    font-weight: 500;
    font-size: ${px(46)};
    letter-spacing: 0.22em;
    text-indent: 0.22em;
    text-transform: uppercase;
    color: #F8F2E7;
    text-shadow: 0 ${px(3)} ${px(20)} rgba(0, 0, 0, 0.95);
  }
  .rule-3 { width: ${px(82)}; margin: ${px(22)} 0 ${px(22)} 0; }
  .final-meta {
    font-family: "Archivo", "Segoe UI", sans-serif;
    font-size: ${px(15)};
    font-weight: 500;
    letter-spacing: 0.34em;
    text-indent: 0.34em;
    text-transform: uppercase;
    color: #E2BE79;
  }
  .final-studio {
    margin-top: ${px(18)};
    font-family: "Archivo", "Segoe UI", sans-serif;
    font-size: ${px(12)};
    font-weight: 400;
    letter-spacing: 0.38em;
    text-indent: 0.38em;
    text-transform: uppercase;
    color: rgba(248, 242, 231, 0.58);
  }
</style>
<div class="plate plate-sign">
  <div class="crest-wrap">
    <svg width="${crestSize}" height="${crestSize}" viewBox="0 0 104 104" fill="none" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="outroGold" x1="10" y1="8" x2="94" y2="96" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#F6E0AC" />
          <stop offset="50%" stop-color="#D7AF67" />
          <stop offset="100%" stop-color="#9A7234" />
        </linearGradient>
        <radialGradient id="outroInner" cx="50%" cy="40%" r="60%">
          <stop offset="0%" stop-color="rgba(26, 20, 14, 0.88)" />
          <stop offset="100%" stop-color="rgba(9, 7, 5, 0.96)" />
        </radialGradient>
      </defs>
      <circle cx="52" cy="52" r="48" fill="url(#outroInner)" stroke="url(#outroGold)" stroke-width="2" />
      <circle cx="52" cy="52" r="40.5" fill="none" stroke="rgba(246, 224, 172, 0.44)" stroke-width="0.9" />
      <text x="52" y="61" text-anchor="middle" fill="#F8E9C4" font-family="serif" font-size="31" font-weight="600" letter-spacing="2.4">${escapeHtml(initials)}</text>
    </svg>
  </div>
  <div class="final-artist">${escapeHtml(artistLabel)}</div>
  <div class="gold-rule rule-3"></div>
  <div class="final-meta">${escapeHtml(songLabel.toUpperCase())} · ${year}</div>
  <div class="final-studio">${productionLabel ? `PRODUÇÃO ORIGINAL · ${escapeHtml(productionLabel.toUpperCase())}` : 'PRODUÇÃO ORIGINAL'}</div>
</div>
${readyScript}
`.trim()

  return {
    act1MessageHtml,
    act2CreditsHtml,
    act3SignatureHtml,
    artistLabel,
    songLabel,
    initials,
  }
}

/**
 * Renderiza uma única prancha HTML RGBA (1 quadro nativo) via MotionCompositionEngine Chromium Headless.
 */
async function renderSinglePlatePng(input: {
  plateId: string
  title: string
  html: string
  width: number
  height: number
  renderDir: string
  outPngPath: string
  projectIdForSandbox: string
  runtimeHomeOverride?: string | null
}): Promise<boolean> {
  const artifact = await defaultMotionCompositionEngine.renderComposition(
    {
      compositionId: input.plateId,
      projectId: input.projectIdForSandbox,
      engine: 'hyperframes_html',
      title: input.title,
      width: input.width,
      height: input.height,
      fps: 10,
      durationSec: 0.1,
      transparentBackground: true,
      outputFormat: 'png_sequence',
      htmlSource: input.html,
      parameters: {},
      version: 1,
    },
    {
      runtimeHomeOverride: input.runtimeHomeOverride ?? null,
      outputDirOverride: input.renderDir,
      maxRenderTimeoutMs: 45_000,
    },
  )

  const candidates = [
    artifact.previewFramePath,
    artifact.outputPath && artifact.outputPath.endsWith('.png') ? artifact.outputPath : null,
    path.join(artifact.sourceProjectDir, 'frames', 'frame_000001.png'),
    path.join(input.renderDir, 'frames', 'frame_000001.png'),
  ].filter((p): p is string => Boolean(p))

  for (const src of candidates) {
    if (fs.existsSync(src) && fs.statSync(src).size > 512) {
      fs.copyFileSync(src, input.outPngPath)
      return true
    }
  }
  return false
}

/**
 * Compõe as 3 pranchas nativas 1920×1080 RGBA em um vídeo WebM VP9 Alpha 24 fps
 * com cross-fades suaves e cortina final para preto absoluto (#000000).
 */
export async function composePlatesToWebmAlpha(input: {
  plate1Png: string
  plate2Png: string
  /** Ausente quando as pranchas vão por cima da cena final: sem cortina preta nem emblema. */
  plate3Png: string | null
  outputPath: string
  width: number
  height: number
  fps: number
  durationSec: number
}): Promise<void> {
  const D = Number(input.durationSec.toFixed(3))
  const fmt = (v: number) => Math.max(0, v).toFixed(3)

  // Cronograma proporcional aos 3 atos (para D = 12.60s):
  //   Ato 1 (Mensagem final): 0.00 -> 5.35s (fade-in 0.85s, hold 3.65s, fade-out 0.85s)
  //   Ato 2 (Ficha Técnica):  5.60 -> 9.85s (fade-in 0.75s, hold 2.75s, fade-out 0.75s)
  //   Cortina escura final:   9.60 -> D     (fade-in 1.00s até opacidade 100% preto)
  //   Ato 3 (Assinatura DJ):  9.95 -> D-0.15s (fade-in 0.65s, hold, fade-out 0.75s para preto puro)
  const a1Start = 0
  const a1Dur = Number((D * 0.425).toFixed(3))
  const a1Fade = Math.min(0.85, a1Dur * 0.22)

  const a2Start = Number((D * 0.445).toFixed(3))
  const a2End = Number((D * 0.785).toFixed(3))
  const a2Dur = Number((a2End - a2Start).toFixed(3))
  const a2Fade = Math.min(0.75, a2Dur * 0.22)

  const darkStart = Number((D * 0.76).toFixed(3))
  const darkDur = Number((D - darkStart).toFixed(3))
  const darkFadeIn = Math.min(1.0, darkDur * 0.35)

  const a3Start = Number((D * 0.79).toFixed(3))
  const a3End = Number((D - 0.12).toFixed(3))
  const a3Dur = Number(Math.max(1.2, a3End - a3Start).toFixed(3))
  const a3FadeIn = Math.min(0.65, a3Dur * 0.26)
  const a3FadeOut = Math.min(0.75, a3Dur * 0.3)

  if (!input.plate3Png) {
    // Por cima da cena final: frase (≈ primeira metade) e créditos até o fim, sem escurecer a imagem.
    const m1Dur = Number((D * 0.48).toFixed(3))
    const m1Fade = Math.min(0.8, m1Dur * 0.22)
    const m2Start = Number((D * 0.5).toFixed(3))
    const m2Dur = Number((D - m2Start - 0.05).toFixed(3))
    const m2Fade = Math.min(0.7, m2Dur * 0.22)
    const sceneFilter = [
      `color=c=black@0.0:s=${input.width}x${input.height}:r=${input.fps}:d=${fmt(D)},format=rgba[base]`,
      `[0:v]format=rgba,fade=t=in:st=0:d=${fmt(m1Fade)}:alpha=1,fade=t=out:st=${fmt(m1Dur - m1Fade)}:d=${fmt(m1Fade)}:alpha=1[p1]`,
      `[1:v]format=rgba,fade=t=in:st=0:d=${fmt(m2Fade)}:alpha=1,fade=t=out:st=${fmt(m2Dur - m2Fade)}:d=${fmt(m2Fade)}:alpha=1,setpts=PTS+${fmt(m2Start)}/TB[p2]`,
      `[base][p1]overlay=0:0:eof_action=pass:format=auto[s1]`,
      `[s1][p2]overlay=0:0:eof_action=pass:format=auto,format=yuva420p[outv]`,
    ].join(';')
    const tmpScene = `${input.outputPath}.tmp.webm`
    const sceneArgs = [
      '-y',
      '-loop', '1', '-framerate', String(input.fps), '-t', fmt(m1Dur), '-i', input.plate1Png,
      '-loop', '1', '-framerate', String(input.fps), '-t', fmt(m2Dur), '-i', input.plate2Png,
      '-filter_complex', sceneFilter,
      '-map', '[outv]',
      '-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p', '-auto-alt-ref', '0',
      '-deadline', 'good', '-cpu-used', '4', '-b:v', '0', '-crf', '24', '-an',
      tmpScene,
    ]
    const sceneRes = await runFfmpegResult(sceneArgs, { timeoutMs: 180_000 })
    if (sceneRes.code !== 0 || !fs.existsSync(tmpScene)) {
      throw new Error(`Falha ao compor WebM VP9 Alpha dos créditos sobre a cena final: ${sceneRes.stderr.slice(-400)}`)
    }
    fs.renameSync(tmpScene, input.outputPath)
    return
  }

  const filterComplex = [
    `color=c=black@0.0:s=${input.width}x${input.height}:r=${input.fps}:d=${fmt(D)},format=rgba[base]`,
    `[0:v]format=rgba,fade=t=in:st=0:d=${fmt(a1Fade)}:alpha=1,fade=t=out:st=${fmt(a1Dur - a1Fade)}:d=${fmt(a1Fade)}:alpha=1,setpts=PTS+${fmt(a1Start)}/TB[p1]`,
    `[1:v]format=rgba,fade=t=in:st=0:d=${fmt(a2Fade)}:alpha=1,fade=t=out:st=${fmt(a2Dur - a2Fade)}:d=${fmt(a2Fade)}:alpha=1,setpts=PTS+${fmt(a2Start)}/TB[p2]`,
    `color=c=0x060504@1.0:s=${input.width}x${input.height}:r=${input.fps}:d=${fmt(darkDur)},format=rgba,fade=t=in:st=0:d=${fmt(darkFadeIn)}:alpha=1,setpts=PTS+${fmt(darkStart)}/TB[dark]`,
    `[2:v]format=rgba,fade=t=in:st=0:d=${fmt(a3FadeIn)}:alpha=1,fade=t=out:st=${fmt(a3Dur - a3FadeOut)}:d=${fmt(a3FadeOut)}:alpha=1,setpts=PTS+${fmt(a3Start)}/TB[p3]`,
    `[base][p1]overlay=0:0:eof_action=pass:format=auto[s1]`,
    `[s1][p2]overlay=0:0:eof_action=pass:format=auto[s2]`,
    `[s2][dark]overlay=0:0:eof_action=pass:format=auto[s3]`,
    `[s3][p3]overlay=0:0:eof_action=pass:format=auto,format=yuva420p[outv]`,
  ].join(';')

  const tmpOut = `${input.outputPath}.tmp.webm`
  const args = [
    '-y',
    '-loop',
    '1',
    '-framerate',
    String(input.fps),
    '-t',
    fmt(a1Dur),
    '-i',
    input.plate1Png,
    '-loop',
    '1',
    '-framerate',
    String(input.fps),
    '-t',
    fmt(a2Dur),
    '-i',
    input.plate2Png,
    '-loop',
    '1',
    '-framerate',
    String(input.fps),
    '-t',
    fmt(a3Dur),
    '-i',
    input.plate3Png,
    '-filter_complex',
    filterComplex,
    '-map',
    '[outv]',
    '-c:v',
    'libvpx-vp9',
    '-pix_fmt',
    'yuva420p',
    '-auto-alt-ref',
    '0',
    '-deadline',
    'good',
    '-cpu-used',
    '4',
    '-b:v',
    '0',
    '-crf',
    '24',
    '-an',
    tmpOut,
  ]

  const res = await runFfmpegResult(args, { timeoutMs: 180_000 })
  if (res.code !== 0 || !fs.existsSync(tmpOut)) {
    throw new Error(`Falha ao compor WebM VP9 Alpha das pranchas de encerramento: ${res.stderr.slice(-400)}`)
  }
  fs.renameSync(tmpOut, input.outputPath)
}

/**
 * Fallback leve via FFmpeg (usado em Vitest headless ou quando Chromium está indisponível)
 * produzindo um WebM VP9 alpha válido com fade para preto.
 */
async function renderFallbackClosingCreditsWebm(input: {
  outputPath: string
  width: number
  height: number
  fps: number
  durationSec: number
  /** Por cima da cena final o fundo fica transparente o tempo todo (sem escurecer a cena). */
  transparentOnly?: boolean
}): Promise<void> {
  const dur = Math.max(2, Number(input.durationSec.toFixed(2)))
  const fadeStart = Math.max(0.5, Number((dur * 0.75).toFixed(2)))
  const fadeDur = Math.max(0.4, Number((dur - fadeStart).toFixed(2)))
  const args = [
    '-y',
    '-f',
    'lavfi',
    '-i',
    `color=c=black@0.0:s=${input.width}x${input.height}:r=${input.fps}:d=${dur}`,
    '-vf',
    input.transparentOnly ? 'format=yuva420p' : `format=yuva420p,fade=t=in:st=${fadeStart}:d=${fadeDur}:alpha=1`,
    '-c:v',
    'libvpx-vp9',
    '-pix_fmt',
    'yuva420p',
    '-auto-alt-ref',
    '0',
    '-b:v',
    '0',
    '-crf',
    '30',
    '-an',
    input.outputPath,
  ]
  const res = await runFfmpegResult(args, { timeoutMs: 90_000 })
  if (res.code !== 0 || !fs.existsSync(input.outputPath)) {
    throw new Error(`Falha ao renderizar WebM fallback de encerramento: ${res.stderr.slice(-300)}`)
  }
}

/**
 * Gera (ou reutiliza do cache determinístico) o vídeo WebM VP9 Alpha cinematográfico de encerramento
 * (mensagem final + ficha técnica + assinatura do artista + fade para preto).
 */
export async function generateClosingCreditsWebm(
  opts: GenerateClosingCreditsOptions,
): Promise<GeneratedClosingCreditsResult> {
  const width = Math.max(640, Math.round(opts.width ?? 1920))
  const height = Math.max(360, Math.round(opts.height ?? 1080))
  const fps = Math.max(12, Math.min(30, Math.round(opts.fps ?? 24)))
  const overScene = opts.overClosingScene === true
  const durationSec = Math.max(
    overScene ? 4 : 6,
    Math.min(18, Number((opts.durationSec ?? CLOSING_CREDITS_DEFAULT_DURATION_SEC).toFixed(2))),
  )
  const year = opts.year ?? new Date().getFullYear()
  const rawProd = (opts.productionLabel ?? '').trim()
  const productionLabel = rawProd && !findForbiddenAtlasVideoBranding(rawProd) ? rawProd : null

  const plates = buildClosingCreditsPlatesHtml({
    artistName: opts.artistName,
    songTitle: opts.songTitle,
    finalMessage: opts.finalMessage,
    finalSubMessage: opts.finalSubMessage,
    credits: opts.credits,
    year,
    productionLabel,
    width,
    height,
  })

  fs.mkdirSync(opts.outputDir, { recursive: true })
  const signatureHash = crypto
    .createHash('sha256')
    .update(
      JSON.stringify({
        v: CLOSING_CREDITS_STYLE_VERSION,
        variant: overScene ? 'over_closing_scene' : 'full_outro',
        artistLabel: plates.artistLabel,
        songLabel: plates.songLabel,
        finalMessage: opts.finalMessage,
        finalSubMessage: opts.finalSubMessage ?? null,
        credits: opts.credits,
        year,
        productionLabel,
        width,
        height,
        fps,
        durationSec,
      }),
    )
    .digest('hex')
    .slice(0, 12)

  // Inclui "alpha" no nome e fica em `compositions/` para detecção garantida de canal alpha em exportPlan/editorExport.
  const fileName = `closing-credits-${slugify(plates.songLabel)}-alpha-${CLOSING_CREDITS_STYLE_VERSION}${overScene ? '-scene' : ''}-${signatureHash}.webm`
  const finalPath = path.join(opts.outputDir, fileName)

  if (fs.existsSync(finalPath) && fs.statSync(finalPath).size > 2048) {
    const sha256 = crypto.createHash('sha256').update(fs.readFileSync(finalPath)).digest('hex')
    return {
      filePath: finalPath,
      width,
      height,
      fps,
      durationSec,
      artistName: plates.artistLabel,
      songTitle: plates.songLabel,
      initials: plates.initials,
      renderer: 'cached',
      sha256,
    }
  }

  const isVitest = process.env.VITEST === 'true'
  let renderer: GeneratedClosingCreditsResult['renderer'] = 'ffmpeg_webm_alpha'

  if (!isVitest || opts.preferChromiumInTests) {
    const workDir = path.join(opts.outputDir, `_outro_plates_${signatureHash}`)
    try {
      fs.mkdirSync(workDir, { recursive: true })
      const p1Path = path.join(workDir, 'plate1-message.png')
      const p2Path = path.join(workDir, 'plate2-credits.png')
      const p3Path = path.join(workDir, 'plate3-signature.png')
      const sandboxPid = opts.projectIdForSandbox || 'closing-credits-outro'

      const ok1 = await renderSinglePlatePng({
        plateId: `closing-p1-${signatureHash}`,
        title: `Encerramento Ato 1 · ${plates.songLabel}`,
        html: plates.act1MessageHtml,
        width,
        height,
        renderDir: path.join(workDir, 'r1'),
        outPngPath: p1Path,
        projectIdForSandbox: sandboxPid,
        runtimeHomeOverride: opts.runtimeHomeOverride,
      })
      const ok2 =
        ok1 &&
        (await renderSinglePlatePng({
          plateId: `closing-p2-${signatureHash}`,
          title: `Encerramento Ato 2 · ${plates.songLabel}`,
          html: plates.act2CreditsHtml,
          width,
          height,
          renderDir: path.join(workDir, 'r2'),
          outPngPath: p2Path,
          projectIdForSandbox: sandboxPid,
          runtimeHomeOverride: opts.runtimeHomeOverride,
        }))
      const ok3 =
        ok2 &&
        (overScene ||
          (await renderSinglePlatePng({
          plateId: `closing-p3-${signatureHash}`,
          title: `Encerramento Ato 3 · ${plates.songLabel}`,
          html: plates.act3SignatureHtml,
          width,
          height,
          renderDir: path.join(workDir, 'r3'),
          outPngPath: p3Path,
          projectIdForSandbox: sandboxPid,
          runtimeHomeOverride: opts.runtimeHomeOverride,
        })))

      if (ok1 && ok2 && ok3) {
        await composePlatesToWebmAlpha({
          plate1Png: p1Path,
          plate2Png: p2Path,
          plate3Png: overScene ? null : p3Path,
          outputPath: finalPath,
          width,
          height,
          fps,
          durationSec,
        })
        renderer = 'chromium_plates_webm_alpha'
      }
    } catch (err) {
      logger.warn('editor.closing_credits.chromium_fallback', {
        songTitle: plates.songLabel,
        error: err instanceof Error ? err.message : String(err),
      })
    } finally {
      try {
        fs.rmSync(workDir, { recursive: true, force: true })
      } catch {
        /* melhor esforço */
      }
    }
  }

  if (!fs.existsSync(finalPath) || fs.statSync(finalPath).size <= 2048) {
    await renderFallbackClosingCreditsWebm({
      outputPath: finalPath,
      width,
      height,
      fps,
      durationSec,
      transparentOnly: overScene,
    })
    renderer = 'ffmpeg_webm_alpha'
  }

  const sha256 = crypto.createHash('sha256').update(fs.readFileSync(finalPath)).digest('hex')
  return {
    filePath: finalPath,
    width,
    height,
    fps,
    durationSec,
    artistName: plates.artistLabel,
    songTitle: plates.songLabel,
    initials: plates.initials,
    renderer,
    sha256,
  }
}

/**
 * Garante o asset WebM VP9 Alpha de encerramento no `editorRepository` e devolve o clipe pronto
 * para posicionamento no final da timeline (editável e substituível pelo usuário).
 */
export async function ensureClosingCreditsOverlayAsset(input: {
  editorProjectId: string
  artistName: string
  songTitle: string
  finalMessage: string
  finalSubMessage?: string | null
  credits: ClosingCreditEntry[]
  outputDir: string
  masterDurationSec: number
  durationSec?: number
  year?: number
  productionLabel?: string | null
  width?: number
  height?: number
  fps?: number
  preferChromiumInTests?: boolean
  runtimeHomeOverride?: string | null
  projectIdForSandbox?: string
  /** Créditos por cima da cena final própria (duração = duração da cena; sem emblema nem fundo preto). */
  overClosingScene?: boolean
}): Promise<{
  asset: EditorAsset
  generated: GeneratedClosingCreditsResult
  startSec: number
  durationSec: number
}> {
  const safeMaster = Math.max(8, input.masterDurationSec)
  const targetDuration =
    input.overClosingScene && input.durationSec != null
      ? input.durationSec
      : Math.min(
          input.durationSec ?? CLOSING_CREDITS_DEFAULT_DURATION_SEC,
          Math.max(6, Number((safeMaster * 0.12).toFixed(2))),
        )
  const generated = await generateClosingCreditsWebm({
    artistName: input.artistName,
    songTitle: input.songTitle,
    finalMessage: input.finalMessage,
    finalSubMessage: input.finalSubMessage,
    credits: input.credits,
    outputDir: input.outputDir,
    year: input.year,
    productionLabel: input.productionLabel,
    width: input.width,
    height: input.height,
    fps: input.fps,
    durationSec: targetDuration,
    preferChromiumInTests: input.preferChromiumInTests,
    runtimeHomeOverride: input.runtimeHomeOverride,
    projectIdForSandbox: input.projectIdForSandbox,
    overClosingScene: input.overClosingScene,
  })

  const existing = editorRepository.findAssetBySource(input.editorProjectId, generated.filePath)
  const asset =
    existing ??
    editorRepository.createAsset({
      projectId: input.editorProjectId,
      kind: 'video',
      origin: 'file',
      name: `Encerramento & Créditos · ${generated.songTitle}`,
      sourcePath: generated.filePath,
      duration: generated.durationSec,
      width: generated.width,
      height: generated.height,
      fps: generated.fps,
      hasAudio: false,
    })

  const startSec = Number(Math.max(0, safeMaster - generated.durationSec).toFixed(3))
  return {
    asset,
    generated,
    startSec,
    durationSec: generated.durationSec,
  }
}

/**
 * Anexa o overlay editável de encerramento & créditos no topo da timeline (faixa
 * `Overlay Gráfico · Code Lab`) somente quando ainda não existe clipe de encerramento
 * no terço final (ou substitui quando `replaceExisting: true`).
 */
export function attachClosingCreditsOverlayClip(
  timeline: EditorTimeline,
  input: {
    assetId: string
    startSec: number
    durationSec: number
    songTitle: string
    sourcePath: string
    replaceExisting?: boolean
  },
): EditorTimeline {
  const isClosingOverlayClip = (clip: EditorClip): boolean => {
    if (clip.creativeMeta?.recipeId === CLOSING_CREDITS_SLOT_ID) return true
    if (clip.aiSlot?.sceneId === CLOSING_CREDITS_SLOT_ID) return true
    return false
  }

  const hasExisting = timeline.clips.some(isClosingOverlayClip)
  if (hasExisting && !input.replaceExisting) {
    return timeline
  }

  // Encontra ou cria a faixa `Overlay Gráfico · Code Lab` no topo (índice 0, maior z-index de render).
  const foundTrack = timeline.tracks.find(
    (t) => t.kind === 'video' && !t.locked && /overlay\s+gr[aá]fico|code\s+lab/i.test(t.name),
  )
  let overlayTrack: EditorTrack
  let nextTracks = timeline.tracks
  if (foundTrack) {
    overlayTrack = foundTrack
  } else {
    overlayTrack = {
      id: createEditorId(),
      name: CLOSING_CREDITS_TRACK_NAME,
      kind: 'video',
      muted: true,
      hidden: false,
      locked: false,
    }
    nextTracks = [overlayTrack, ...timeline.tracks]
  }

  const baseClips = input.replaceExisting
    ? timeline.clips.filter((c) => !isClosingOverlayClip(c))
    : timeline.clips

  const clip: EditorClip = {
    id: createEditorId(),
    assetId: input.assetId,
    trackId: overlayTrack.id,
    start: Number(Math.max(0, input.startSec).toFixed(3)),
    inPoint: 0,
    outPoint: Number(input.durationSec.toFixed(3)),
    sourceDuration: Number(input.durationSec.toFixed(3)),
    volume: 0,
    muted: true,
    fit: 'cover',
    scale: 1,
    opacity: 1,
    fadeIn: 0,
    fadeOut: 0,
    effects: [],
    animation: { ...EDITOR_DEFAULT_CLIP_ANIMATION },
    role: 'media',
    effectId: null,
    text: null,
    locked: false,
    creativeMeta: {
      origin: 'creative_code_lab',
      recipeId: CLOSING_CREDITS_SLOT_ID,
      sourceProjectDir: path.dirname(input.sourcePath),
      hasAlpha: true,
      parameters: {
        songTitle: input.songTitle,
        styleVersion: CLOSING_CREDITS_STYLE_VERSION,
      },
    },
  }

  return {
    ...timeline,
    tracks: nextTracks,
    clips: [...baseClips, clip],
  }
}
