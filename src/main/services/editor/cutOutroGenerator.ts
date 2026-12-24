import { randomInt, randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { getDb, requestDatabasePersistSoon } from '../../db/database'
import { channelRepository } from '../../repositories/channelRepository'
import { musicRepository } from '../../repositories/musicRepository'
import { projectRepository } from '../../repositories/projectRepository'
import {
  appendCutOutroHistory,
  aspectFromDimensions,
  buildCutOutroCardHtml,
  computeCutOutroTiming,
  resolveTemplatePalette,
  selectFreshCutOutroSpec,
  type CutEndingOutroRenderPlan,
  type CutOutroHistoryEntry,
  type CutOutroSpec,
  type CutOutroTiming,
} from '../../../shared/shortsCutOutro'
import { contentLanguageLabel, detectSongLanguage, normalizeLanguageCode, resolveContentLanguage, trustedTranscriptLanguage } from '../../../shared/shortsLanguage'
import type { EditorProject, EditorSongLanguage, EditorTimeline } from '../../../shared/editor/types'
import type { ShortOutroDirection } from '../../../shared/editor/shortDirection'
import { buildShortOutroHtml } from '../../../shared/editor/shortOutroCard'
import { isTextClip } from '../../../shared/editor/timelineOps'
import { runFfmpegResult } from '../audio/ffmpeg'
import { defaultMotionCompositionEngine } from '../creativeRuntime/MotionCompositionEngine'
import { logger } from '../logging/logger'

const HISTORY_SETTINGS_KEY = 'shorts_cut_outro_history:v1'
const MAX_HISTORY_ENTRIES = 80

let memoryFallbackHistory: CutOutroHistoryEntry[] = []

export function resetCutOutroMemoryHistoryForTests(): void {
  memoryFallbackHistory = []
}

function parseHistoryJson(raw: string | null | undefined): CutOutroHistoryEntry[] {
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (item): item is CutOutroHistoryEntry =>
        Boolean(item) &&
        typeof item === 'object' &&
        typeof (item as CutOutroHistoryEntry).templateId === 'string' &&
        typeof (item as CutOutroHistoryEntry).fullSongId === 'string' &&
        typeof (item as CutOutroHistoryEntry).subscribeId === 'string',
    )
  } catch {
    return []
  }
}

export function readCutOutroHistory(): CutOutroHistoryEntry[] {
  try {
    const row = getDb()
      .prepare('SELECT value FROM app_settings WHERE key = ?')
      .get(HISTORY_SETTINGS_KEY) as { value?: string } | undefined
    const entries = parseHistoryJson(row?.value)
    memoryFallbackHistory = entries
    return entries
  } catch {
    return [...memoryFallbackHistory]
  }
}

export function writeCutOutroHistory(entries: readonly CutOutroHistoryEntry[]): void {
  const trimmed = entries.slice(-MAX_HISTORY_ENTRIES)
  memoryFallbackHistory = [...trimmed]
  try {
    getDb()
      .prepare(
        'INSERT INTO app_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value',
      )
      .run(HISTORY_SETTINGS_KEY, JSON.stringify(trimmed))
    if (!requestDatabasePersistSoon()) getDb().persist()
  } catch {
    /* Em testes unitários sem SQLite inicializado, o histórico em memória mantém antirrepetição. */
  }
}

export interface CutOutroMetadataContext {
  channelId?: string | null
  projectId?: string | null
  artistName?: string | null
  songTitle?: string | null
  language?: string | null
  /** De onde veio o idioma; `null` quando é só um palpite e o usuário precisa escolher. */
  languageSource?: EditorSongLanguage['source']
  /** Encerramento escrito para um único Short; sem ele, vale a coleção de cartões. */
  directed?: { outro: ShortOutroDirection; imagePath: string | null } | null
}

const songLanguageKey = (projectId: string) => `editor_song_language:${projectId}`
function readChosenLanguage(projectId: string): string | null {
  try {
    const row = getDb().prepare('SELECT value FROM app_settings WHERE key = ?').get(songLanguageKey(projectId)) as { value?: string } | undefined
    return normalizeLanguageCode(row?.value)
  } catch {
    return null
  }
}
/** Idioma dos textos dos Shorts escolhido pelo usuário para esta montagem. */
export function chooseEditorSongLanguage(projectId: string, language: string): void {
  const code = normalizeLanguageCode(language)
  if (!code) throw new Error('Idioma inválido.')
  getDb().prepare('INSERT INTO app_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(songLanguageKey(projectId), code)
  if (!requestDatabasePersistSoon()) getDb().persist()
}
export function editorSongLanguage(project: EditorProject): EditorSongLanguage {
  const { language, languageSource } = resolveEditorCutOutroContext(project, project.timeline)
  return languageSource && language ? { code: language, label: contentLanguageLabel(language), source: languageSource } : { code: null, label: '', source: null }
}
export function assertSongLanguageKnown(context: CutOutroMetadataContext): void {
  if (!context.languageSource) throw new Error('O Atlas não achou a letra desta música para saber o idioma. Escolha o idioma antes de fazer o Short.')
}

/**
 * Resolve contexto editorial (cantor, música e idioma real) para o encerramento de Shorts
 * e cortes 16:9 exportados pelo Editor sem exigir chamadas externas.
 */
export function resolveEditorCutOutroContext(
  project: EditorProject,
  timeline?: EditorTimeline | null,
): CutOutroMetadataContext {
  let track: ReturnType<typeof musicRepository.get> = null
  try {
    if (project.musicTrackId && typeof musicRepository.get === 'function') {
      track = musicRepository.get(project.musicTrackId)
    }
  } catch {
    track = null
  }

  const musicProjectId = project.musicProjectId ?? track?.projectId ?? null
  let musicProject: ReturnType<typeof projectRepository.get> = null
  try {
    if (musicProjectId && typeof projectRepository.get === 'function') {
      musicProject = projectRepository.get(musicProjectId)
    }
  } catch {
    musicProject = null
  }

  if (!track && musicProjectId) {
    try {
      if (typeof musicRepository.list === 'function') {
        const tracks = musicRepository.list({ projectId: musicProjectId })
        track = tracks.find((t) => t.captionsLanguage || t.captions?.length) ?? tracks[0] ?? null
      }
    } catch {
      /* ignore */
    }
  }

  const channelId = musicProject?.channelId ?? project.channelId ?? track?.channelId ?? null
  let channel: ReturnType<typeof channelRepository.get> = null
  try {
    if (channelId && typeof channelRepository.get === 'function') {
      channel = channelRepository.get(channelId)
    }
  } catch {
    channel = null
  }

  // A letra inteira da montagem salva: o trecho de um Short tem poucos versos e já pode levar textos da IA.
  const timelineTextSample = (project.timeline?.clips?.some(isTextClip) ? project.timeline.clips : timeline?.clips ?? [])
    .filter((clip) => isTextClip(clip) && clip.text)
    .map((clip) => [clip.text?.title, clip.text?.subtitle].filter(Boolean).join(' '))
    .filter(Boolean)
    .slice(0, 60)
    .join(' ')

  const trackCaptionsText = (track?.captions ?? [])
    .slice(0, 60)
    .map((cue) => cue.text.trim())
    .filter(Boolean)
    .join(' ')

  const songTitle = (track?.name || musicProject?.name || project.name || '').trim() || null
  const artistName = channel?.name?.trim() || null

  let channelHistoryText = ''
  try {
    if (channel?.id && typeof channelRepository.listRecentTitles === 'function') {
      channelHistoryText = channelRepository.listRecentTitles(channel.id, { limit: 10 }).join(' ')
    }
  } catch {
    /* ignore */
  }

  const resolvedLang = resolveContentLanguage({
    transcriptLanguage: track?.captionsLanguage ?? null,
    transcriptText: trackCaptionsText || timelineTextSample,
    lyricsText: musicProject?.songLyrics?.trim() || '',
    channelLanguage: channel?.language || (channel?.description ?? null),
    projectLanguage: musicProject?.description ?? null,
    title: songTitle ?? '',
    channelHistoryText,
  })

  const chosen = readChosenLanguage(project.id)
  const registered = normalizeLanguageCode(channel?.language)
  const lyrics = [musicProject?.songLyrics, trackCaptionsText, timelineTextSample]
  const sung = lyrics.map(detectSongLanguage).find(Boolean) ?? null
  // Etiqueta sem letra que a confirme não basta: "pt" é o padrão de vários fluxos.
  const labeled = trustedTranscriptLanguage(track?.captionsLanguage, ...lyrics)
  const known = chosen ?? registered ?? (sung && labeled ? labeled : sung)

  return {
    channelId,
    projectId: musicProjectId ?? project.id,
    artistName,
    songTitle,
    // Escolha do usuário, depois o cadastro do canal, depois a letra. O resto é palpite e não vale para Shorts.
    language: known || resolvedLang.contentLanguage || 'pt-BR',
    languageSource: chosen ? 'chosen' : registered ? 'channel' : known ? 'lyrics' : null,
  }
}

export interface GenerateCutOutroOverlayInput extends CutOutroMetadataContext {
  width: number
  height: number
  durationSec: number
  workDir: string
  /** Em Vitest usa fallback leve FFmpeg sem abrir Chromium, exceto quando explicitamente solicitado. */
  preferChromiumInTests?: boolean
  runtimeHomeOverride?: string | null
}

export interface GeneratedCutOutroOverlay extends CutEndingOutroRenderPlan {
  spec: CutOutroSpec
  timing: CutOutroTiming
  overlayImagePath: string
  renderer: 'chromium_rgba' | 'ffmpeg_rgba'
}

function resolveFontFile(serif: boolean): string | null {
  const candidates =
    process.platform === 'win32'
      ? serif
        ? [
            path.join(process.env.WINDIR || 'C:\\Windows', 'Fonts', 'georgia.ttf'),
            path.join(process.env.WINDIR || 'C:\\Windows', 'Fonts', 'times.ttf'),
            path.join(process.env.WINDIR || 'C:\\Windows', 'Fonts', 'segoeui.ttf'),
          ]
        : [
            path.join(process.env.WINDIR || 'C:\\Windows', 'Fonts', 'segoeuib.ttf'),
            path.join(process.env.WINDIR || 'C:\\Windows', 'Fonts', 'segoeui.ttf'),
            path.join(process.env.WINDIR || 'C:\\Windows', 'Fonts', 'arialbd.ttf'),
            path.join(process.env.WINDIR || 'C:\\Windows', 'Fonts', 'arial.ttf'),
          ]
      : serif
        ? [
            '/usr/share/fonts/truetype/dejavu/DejaVuSerif.ttf',
            '/System/Library/Fonts/Supplemental/Georgia.ttf',
          ]
        : [
            '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
            '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
            '/System/Library/Fonts/Supplemental/Arial.ttf',
          ]
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate
  }
  return null
}

function escapeFfmpegPath(filePath: string): string {
  return filePath.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'")
}

function wrapLinesForDrawtext(text: string, maxCharsPerLine: number, maxLines = 2): string[] {
  const words = text.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean)
  if (words.length === 0) return []
  const lines: string[] = []
  let current = ''
  for (let i = 0; i < words.length; i += 1) {
    const word = words[i]!
    const next = current ? `${current} ${word}` : word
    if (next.length <= maxCharsPerLine || !current) {
      current = next
      continue
    }
    lines.push(current)
    current = word
    if (lines.length === maxLines - 1) {
      const rest = [current, ...words.slice(i + 1)].join(' ')
      lines.push(rest.length > maxCharsPerLine + 6 ? `${rest.slice(0, maxCharsPerLine + 3)}…` : rest)
      return lines
    }
  }
  if (current) lines.push(current)
  return lines.slice(0, maxLines)
}

function hexToFfmpegColor(hex: string, alpha?: number): string {
  const clean = hex.replace('#', '').trim()
  const base = /^[0-9a-fA-F]{6}$/.test(clean) ? `0x${clean}` : '0xFAF6EE'
  return typeof alpha === 'number' ? `${base}@${alpha.toFixed(2)}` : base
}

async function renderFallbackCutOutroPngViaFfmpeg(input: {
  spec: CutOutroSpec
  width: number
  height: number
  workDir: string
  outputPath: string
}): Promise<void> {
  const { spec, width, height, workDir, outputPath } = input
  const palette = resolveTemplatePalette(spec)
  const isPortrait = height > width * 1.1
  const unit = isPortrait ? width / 1080 : height / 1080
  const s = (n: number) => Math.max(1, Math.round(n * unit))

  const serifFont = resolveFontFile(palette.headlineFont === 'serif')
  const sansFont = resolveFontFile(false)
  const headFontArg = serifFont ? `:fontfile='${escapeFfmpegPath(serifFont)}'` : ''
  const sansFontArg = sansFont ? `:fontfile='${escapeFfmpegPath(sansFont)}'` : headFontArg

  const txtDir = path.join(workDir, `outro-txt-${randomUUID().slice(0, 6)}`)
  fs.mkdirSync(txtDir, { recursive: true })
  const writeTxt = (name: string, content: string): string => {
    const file = path.join(txtDir, `${name}.txt`)
    fs.writeFileSync(file, content, 'utf8')
    return escapeFfmpegPath(file)
  }

  const centerY = isPortrait ? Math.round(height * 0.43) : Math.round(height * 0.5)
  const maxHeadlineChars = isPortrait ? 25 : 36
  const maxSubChars = isPortrait ? 34 : 48
  const headlineLines = wrapLinesForDrawtext(spec.fullSongText, maxHeadlineChars, 2)
  const subLines = wrapLinesForDrawtext(spec.subscribeText, maxSubChars, 2)

  const eyebrowSize = s(isPortrait ? 20 : 18)
  const headlineSize = s(
    isPortrait
      ? spec.fullSongText.length > 38
        ? 44
        : 52
      : spec.fullSongText.length > 42
        ? 46
        : 54,
  )
  const subSize = s(isPortrait ? 28 : 26)
  const badgeSize = s(isPortrait ? 21 : 19)

  const boxW = Math.round(width * (isPortrait ? 0.84 : 0.72))
  const boxH = Math.round(height * (isPortrait ? 0.34 : 0.54))
  const boxX = Math.round((width - boxW) / 2)
  const boxY = Math.round(centerY - boxH / 2)

  const pillW = Math.min(Math.round(boxW * 0.84), Math.max(s(320), Math.round(spec.badgeText.length * badgeSize * 0.72 + s(76))))
  const pillH = s(64)
  const pillX = Math.round((width - pillW) / 2)
  const pillY = Math.round(boxY + boxH - pillH - s(40))

  const ruleW = s(110)
  const ruleH = Math.max(2, s(4))
  const ruleX = Math.round((width - ruleW) / 2)
  const eyebrowY = boxY + s(44)
  const ruleY = eyebrowY + eyebrowSize + s(18)

  const textFilters: string[] = []

  const eyebrowFile = writeTxt('eyebrow', spec.eyebrowText)
  textFilters.push(
    `drawtext=textfile='${eyebrowFile}'${sansFontArg}:fontsize=${eyebrowSize}:fontcolor=${hexToFfmpegColor(palette.accentHex)}:x=(w-text_w)/2:y=${eyebrowY}`,
  )

  const headStartY = ruleY + s(30)
  const headLineStep = Math.round(headlineSize * 1.24)
  headlineLines.forEach((line, idx) => {
    const lineFile = writeTxt(`head-${idx}`, line)
    textFilters.push(
      `drawtext=textfile='${lineFile}'${headFontArg}:fontsize=${headlineSize}:fontcolor=0xFAF6EE:shadowcolor=0x000000@0.85:shadowx=2:shadowy=3:x=(w-text_w)/2:y=${headStartY + idx * headLineStep}`,
    )
  })

  const subStartY = headStartY + headlineLines.length * headLineStep + s(24)
  const subLineStep = Math.round(subSize * 1.32)
  subLines.forEach((line, idx) => {
    const lineFile = writeTxt(`sub-${idx}`, line)
    textFilters.push(
      `drawtext=textfile='${lineFile}'${sansFontArg}:fontsize=${subSize}:fontcolor=${hexToFfmpegColor(palette.accentSoftHex)}:shadowcolor=0x000000@0.8:shadowx=1:shadowy=2:x=(w-text_w)/2:y=${subStartY + idx * subLineStep}`,
    )
  })

  const badgeFile = writeTxt('badge', spec.badgeText)
  textFilters.push(
    `drawtext=textfile='${badgeFile}'${sansFontArg}:fontsize=${badgeSize}:fontcolor=${hexToFfmpegColor(palette.pillTextHex)}:x=(w-text_w)/2:y=${Math.round(pillY + (pillH - badgeSize) / 2)}`,
  )

  const borderPad = Math.max(2, s(2))
  const graph = [
    `[0:v]format=rgba[bg]`,
    `[1:v]format=rgba[border]`,
    `[2:v]format=rgba[card]`,
    `[3:v]format=rgba[rule]`,
    `[4:v]format=rgba[pill]`,
    `[bg][border]overlay=${boxX - borderPad}:${boxY - borderPad}:format=auto[s1]`,
    `[s1][card]overlay=${boxX}:${boxY}:format=auto[s2]`,
    `[s2][rule]overlay=${ruleX}:${ruleY}:format=auto[s3]`,
    `[s3][pill]overlay=${pillX}:${pillY}:format=auto,${textFilters.join(',')}[out]`,
  ].join(';')

  const res = await runFfmpegResult(
    [
      '-y',
      '-hide_banner',
      '-loglevel',
      'error',
      '-f',
      'lavfi',
      '-i',
      `color=c=black@0.0:s=${width}x${height}:d=0.1`,
      '-f',
      'lavfi',
      '-i',
      `color=c=${hexToFfmpegColor(palette.accentHex, 0.55)}:s=${boxW + borderPad * 2}x${boxH + borderPad * 2}:d=0.1`,
      '-f',
      'lavfi',
      '-i',
      `color=c=${hexToFfmpegColor(palette.cardBgHex, 0.90)}:s=${boxW}x${boxH}:d=0.1`,
      '-f',
      'lavfi',
      '-i',
      `color=c=${hexToFfmpegColor(palette.accentHex, 0.95)}:s=${ruleW}x${ruleH}:d=0.1`,
      '-f',
      'lavfi',
      '-i',
      `color=c=${hexToFfmpegColor(palette.pillBgHex, 0.98)}:s=${pillW}x${pillH}:d=0.1`,
      '-filter_complex',
      graph,
      '-map',
      '[out]',
      '-frames:v',
      '1',
      outputPath,
    ],
    { timeoutMs: 30_000 },
  )

  if (res.code !== 0 || !fs.existsSync(outputPath) || fs.statSync(outputPath).size < 256) {
    throw new Error(`Falha ao renderizar cartão final via FFmpeg: ${res.stderr.slice(-300)}`)
  }
}

/**
 * Seleciona um encerramento inédito (antirrepetição persistente) e gera o PNG RGBA transparente
 * pronto para composição sobre o fade final de imagem e música.
 */
export async function generateCutOutroOverlay(
  input: GenerateCutOutroOverlayInput,
): Promise<GeneratedCutOutroOverlay | null> {
  const timing = computeCutOutroTiming(input.durationSec)
  if (!timing) return null

  const width = Math.max(320, Math.round(input.width))
  const height = Math.max(320, Math.round(input.height))
  const aspect = aspectFromDimensions(width, height)

  const history = readCutOutroHistory()
  const directed = input.directed ?? null
  const base = selectFreshCutOutroSpec({
    aspect,
    language: input.language,
    artistName: input.artistName,
    songTitle: input.songTitle,
    channelId: input.channelId ?? null,
    projectId: input.projectId ?? null,
    history,
    randomIndex: (max) => (max <= 1 ? 0 : randomInt(max)),
  })

  // Textos que a direção deixou vazios são completados no idioma do canal.
  const outro = directed ? { ...directed.outro, subline: directed.outro.subline || base.subscribeText, button: directed.outro.button || base.badgeText } : null
  const spec: CutOutroSpec = outro
    ? {
        ...base,
        id: `direcao-${randomUUID().slice(0, 8)}`,
        eyebrowId: 'ia', eyebrowText: outro.eyebrow || base.eyebrowText,
        fullSongId: `ia:${outro.headline}`, fullSongText: outro.headline,
        subscribeText: outro.subline, badgeText: outro.button,
        comboSignature: `${outro.layout}|${outro.headline}`,
      }
    : base

  // Registra imediatamente antes do render para que lotes consecutivos nunca repitam o mesmo card.
  writeCutOutroHistory(
    appendCutOutroHistory(history, spec, {
      channelId: input.channelId ?? null,
      projectId: input.projectId ?? null,
    }),
  )

  fs.mkdirSync(input.workDir, { recursive: true })
  const overlayImagePath = path.join(
    input.workDir,
    `cut-outro-${spec.templateId}-${randomUUID().slice(0, 8)}.png`,
  )

  const image = directed?.imagePath && fs.existsSync(directed.imagePath) ? `data:image/jpeg;base64,${fs.readFileSync(directed.imagePath).toString('base64')}` : null
  const signature = [base.artistLabel, base.songLabel].filter(Boolean).join(' · ')
  const html = outro
    ? buildShortOutroHtml({ outro, imageDataUrl: image, language: spec.language, signature, width, height })
    : buildCutOutroCardHtml(spec, { width, height })
  const useChromium = process.env.VITEST !== 'true' || input.preferChromiumInTests === true
  let renderer: GeneratedCutOutroOverlay['renderer'] = 'ffmpeg_rgba'

  if (useChromium) {
    const chromiumDir = path.join(input.workDir, `outro-chromium-${randomUUID().slice(0, 6)}`)
    try {
      fs.mkdirSync(chromiumDir, { recursive: true })
      const artifact = await defaultMotionCompositionEngine.renderComposition(
        {
          compositionId: `cut_outro_${spec.templateId}_${randomUUID().slice(0, 6)}`,
          projectId: input.projectId || 'cut_outro',
          runId: 'cut_outro',
          engine: 'hyperframes_html',
          title: `Encerramento · ${spec.templateId}`,
          width,
          height,
          fps: 10,
          durationSec: 0.1,
          transparentBackground: true,
          outputFormat: 'png_sequence',
          htmlSource: html,
          parameters: {},
          version: 1,
        },
        {
          runtimeHomeOverride: input.runtimeHomeOverride ?? null,
          outputDirOverride: chromiumDir,
          maxRenderTimeoutMs: 25_000,
        },
      )

      const candidates = [
        artifact.previewFramePath,
        artifact.outputPath && artifact.outputPath.endsWith('.png') ? artifact.outputPath : null,
        path.join(artifact.sourceProjectDir, 'frames', 'frame_00000.png'),
        path.join(artifact.sourceProjectDir, 'frames', 'frame_000001.png'),
        path.join(chromiumDir, 'frames', 'frame_00000.png'),
        path.join(chromiumDir, 'frames', 'frame_000001.png'),
      ].filter((candidate): candidate is string => Boolean(candidate))

      const src = candidates.find((file) => fs.existsSync(file) && fs.statSync(file).size > 512)
      if (src) {
        fs.copyFileSync(src, overlayImagePath)
        renderer = 'chromium_rgba'
      }
    } catch (error) {
      logger.warn('editor.cut_outro.chromium_fallback', {
        templateId: spec.templateId,
        aspect,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }

  if (!fs.existsSync(overlayImagePath) || fs.statSync(overlayImagePath).size < 256) {
    await renderFallbackCutOutroPngViaFfmpeg({
      spec,
      width,
      height,
      workDir: input.workDir,
      outputPath: overlayImagePath,
    })
    renderer = 'ffmpeg_rgba'
  }

  logger.info('editor.cut_outro.generated', {
    templateId: spec.templateId,
    fullSongId: spec.fullSongId,
    subscribeId: spec.subscribeId,
    badgeId: spec.badgeId,
    aspect,
    language: spec.language,
    renderer,
  })

  return {
    spec,
    timing,
    overlayImagePath,
    renderer,
  }
}
