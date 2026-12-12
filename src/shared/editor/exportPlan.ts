import { editorAnimationById } from './animationsCatalog'
import { clipFfmpegEffects } from './effectsCatalog'
import { buildParametricColorGradeFfmpegFilters } from '../creativeEngine/hyperframesAndExport'
import { resolveTextPresentation } from './textStyleResolve'
import {
  clipDuration,
  isEffectClip,
  isMotionTextClip,
  isPlaceholderClip,
  isTextClip,
  timelineDuration,
  MIN_CLIP_DURATION,
} from './timelineOps'
import type { EditorAssetKind, EditorClip, EditorClipAnimation, EditorTimeline } from './types'
import { watermarkMarginPx, watermarkOverlayXy, watermarkWidthPx } from './watermark'

export type EditorExportAssetInput = {
  path: string
  kind: EditorAssetKind
  hasAudio: boolean
  /** Indica canal alpha (ex.: WebM VP9 com transparência gerado pelo Creative Code Lab). */
  hasAlpha?: boolean
}

export type EditorMotionOverlayInput = {
  path: string
}

export type EditorExportPlan = {
  inputArgs: string[]
  filterGraph: string
  outputArgs: string[]
  duration: number
  visualClipCount: number
  audioClipCount: number
}

const AUDIO_RATE = 48000

function t(value: number): string {
  return Math.max(0, value).toFixed(3)
}

/** Filtros do FFmpeg sem suporte à flag de timeline (`enable=`). */
const NON_TIMELINE_FFMPEG_FILTERS = new Set(['crop', 'scale', 'zoompan'])

function filterNameOf(part: string): string {
  const eq = part.indexOf('=')
  return (eq === -1 ? part : part.slice(0, eq)).trim().toLowerCase()
}

function hasNonTimelineFilter(ffmpegChain: string): boolean {
  return ffmpegChain
    .split(',')
    .some((part) => NON_TIMELINE_FFMPEG_FILTERS.has(filterNameOf(part)))
}

/** Anexa `enable=between` a cada filtro compatível do span (cadeias com vírgula). */
function withTimeEnable(ffmpegChain: string, start: number, end: number): string {
  const enable = `enable='between(t,${t(start)},${t(end)})'`
  return ffmpegChain
    .split(',')
    .map((part) => {
      const trimmed = part.trim()
      if (!trimmed || trimmed.includes('enable=') || NON_TIMELINE_FFMPEG_FILTERS.has(filterNameOf(trimmed))) {
        return trimmed
      }
      return trimmed.includes('=') ? `${trimmed}:${enable}` : `${trimmed}=${enable}`
    })
    .filter(Boolean)
    .join(',')
}

/** Escapa texto para filtro `drawtext` do FFmpeg dentro de aspas simples (`text='...'`). */
function escapeDrawtext(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/:/g, '\\:')
    .replace(/'/g, "'\\''")
    .replace(/%/g, '\\%')
    .replace(/\r?\n/g, '\\n')
}

function sanitizeFfmpegColor(raw: string | null | undefined, fallback: string): string {
  const trimmed = (raw ?? '').trim()
  if (/^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/.test(trimmed)) {
    return trimmed.replace('#', '0x')
  }
  return fallback.replace('#', '0x')
}

function drawtextXy(
  align: 'left' | 'center' | 'right',
  xPercent: number,
  yPercent: number,
): { x: string; y: string } {
  const xExpr =
    align === 'left'
      ? `(w*${(xPercent / 100).toFixed(4)})`
      : align === 'right'
        ? `(w*${(xPercent / 100).toFixed(4)}-text_w)`
        : `(w*${(xPercent / 100).toFixed(4)}-text_w/2)`
  const yExpr = `(h*${(yPercent / 100).toFixed(4)}-text_h/2)`
  return { x: xExpr, y: yExpr }
}

/** Fades e assinaturas visuais aproximando animações CapCut no export FFmpeg. */
function animationFadeFilters(
  animation: EditorClipAnimation | undefined,
  length: number,
  size?: { width: number; height: number },
): string {
  if (!animation || !(length > 0)) return ''
  const parts: string[] = []
  const inDef = editorAnimationById(animation.inId)
  const outDef = editorAnimationById(animation.outId)
  const comboDef = editorAnimationById(animation.comboId)
  const inDur = Math.min(Math.max(0, animation.inDuration || 0), length * 0.5)
  const outDur = Math.min(Math.max(0, animation.outDuration || 0), length * 0.5)

  if (inDef && inDur > 0) {
    if (inDef.id === 'in-flash-white') {
      parts.push(`eq=brightness=0.34:contrast=1.12:enable='between(t,0,${t(inDur * 0.7)})'`)
    } else if (inDef.id === 'in-blur') {
      parts.push(`gblur=sigma=3.5:enable='between(t,0,${t(inDur * 0.65)})'`)
    } else if (inDef.id === 'in-glitch') {
      parts.push(`rgbashift=rh=6:bh=-6:enable='between(t,0,${t(inDur * 0.7)})'`)
    }
    if (inDef.ffmpegHint !== 'none') {
      parts.push(`fade=t=in:st=0:d=${t(inDur)}:alpha=1`)
    }
  }

  if (comboDef) {
    if (comboDef.id === 'combo-shake' && size) {
      parts.push(
        `crop=iw*0.96:ih*0.96:(iw-ow)/2+sin(t*18)*8:(ih-oh)/2+cos(t*22)*6,scale=${size.width}:${size.height}:flags=lanczos`,
      )
    } else if (comboDef.id === 'combo-glow') {
      parts.push('eq=brightness=0.05:contrast=1.05:saturation=1.06')
    } else if (comboDef.id === 'combo-glitch') {
      parts.push(`rgbashift=rh=4:bh=-4:enable='gt(mod(t,1.5),1.15)'`)
    }
  }

  if (outDef && outDur > 0) {
    const outStart = Math.max(0, length - outDur)
    if (outDef.id === 'out-glitch') {
      parts.push(`rgbashift=rh=6:bh=-6:enable='between(t,${t(outStart)},${t(length)})'`)
    }
    if (outDef.ffmpegHint !== 'none') {
      parts.push(`fade=t=out:st=${t(outStart)}:d=${t(outDur)}:alpha=1`)
    }
  }
  return parts.length > 0 ? `,${parts.join(',')}` : ''
}

function transitionOutFilters(
  clip: EditorClip,
  length: number,
): string {
  if (clip.animation?.outId || !clip.transitionOut || !(clip.transitionOut.duration > 0)) return ''
  const transDur = Math.min(clip.transitionOut.duration, length * 0.5)
  if (transDur <= 0) return ''
  const st = Math.max(0, length - transDur)
  const id = clip.transitionOut.id
  const parts: string[] = []
  if (id === 'flash-fade' || id === 'overexposure') {
    parts.push(`eq=brightness=0.35:contrast=1.1:enable='between(t,${t(st)},${t(length)})'`)
  } else if (id === 'fade-grayscale') {
    parts.push(`hue=s=0:enable='between(t,${t(st)},${t(length)})'`)
  } else if (id === 'defocus') {
    parts.push(`gblur=sigma=5:enable='between(t,${t(st)},${t(length)})'`)
  } else if (
    id === 'glitch-displace' ||
    id === 'glitch-flicker' ||
    id === 'glitch-bands' ||
    id === 'glitch-memories' ||
    id === 'datamosh'
  ) {
    parts.push(`rgbashift=rh=8:bh=-8:enable='between(t,${t(st)},${t(length)})'`)
  } else if (id === 'film-burn' || id === 'bloom-dissolve' || id === 'lens-flare') {
    parts.push(`eq=brightness=0.18:saturation=1.22:enable='between(t,${t(st)},${t(length)})'`)
  }
  parts.push(`fade=t=out:st=${t(st)}:d=${t(transDur)}:alpha=1`)
  return `,${parts.join(',')}`
}

function visualClipFadeFilters(clip: EditorClip, length: number): string {
  if (!(length > 0)) return ''
  const parts: string[] = []
  const fadeIn = Math.min(Math.max(0, clip.fadeIn || 0), length * 0.5)
  const fadeOut = Math.min(Math.max(0, clip.fadeOut || 0), length * 0.5)
  if (fadeIn > 0 && !clip.animation?.inId) {
    parts.push(`fade=t=in:st=0:d=${t(fadeIn)}:alpha=1`)
  }
  if (fadeOut > 0 && !clip.animation?.outId && !clip.transitionOut) {
    parts.push(`fade=t=out:st=${t(Math.max(0, length - fadeOut))}:d=${t(fadeOut)}:alpha=1`)
  }
  return parts.length > 0 ? `,${parts.join(',')}` : ''
}

function visualFilter(
  clip: EditorClip,
  inputIndex: number,
  label: string,
  size: { width: number; height: number },
  fps: number,
): string {
  const { width: w, height: h } = size
  // lanczos melhora o upscale quando a fonte é menor que a resolução de export.
  const fit =
    clip.fit === 'cover'
      ? `scale=${w}:${h}:force_original_aspect_ratio=increase:flags=lanczos,crop=${w}:${h},format=rgba`
      : `scale=${w}:${h}:force_original_aspect_ratio=decrease:flags=lanczos,format=rgba,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2:color=black@0`
  const scale = Number.isFinite(clip.scale) ? clip.scale : 1
  const opacity = Number.isFinite(clip.opacity) ? clip.opacity : 1
  const scaledW = Math.max(2, Math.round(w * scale))
  const scaledH = Math.max(2, Math.round(h * scale))
  // Zoom a partir do centro + opacidade, sempre devolvendo o frame final w×h.
  const transform =
    scale === 1 && opacity >= 0.999
      ? 'setsar=1'
      : `scale=${scaledW}:${scaledH}:flags=lanczos,pad=${Math.max(scaledW, w)}:${Math.max(scaledH, h)}:(ow-iw)/2:(oh-ih)/2:color=black@0,crop=${w}:${h},format=rgba,colorchannelmixer=aa=${opacity.toFixed(3)},setsar=1`
  const effectChain = [
    ...buildParametricColorGradeFfmpegFilters(clip.colorGrade),
    ...clipFfmpegEffects(clip.effects),
  ]
  const effectChainStr = effectChain.join(',')
  const effects =
    effectChain.length > 0
      ? hasNonTimelineFilter(effectChainStr)
        ? `,${effectChainStr},scale=${w}:${h}:flags=lanczos`
        : `,${effectChainStr}`
      : ''
  const length = clipDuration(clip)
  const anim = animationFadeFilters(clip.animation, length, size)
  const transFade = transitionOutFilters(clip, length)
  const clipFades = visualClipFadeFilters(clip, length)
  // BUG-P13-03: tpad clona até 0,12 s no final do stream do clipe (cortado exatamente em `clip.end` pelo
  // `enable=between(t,start,end)` do overlay), evitando flash preto de 1 frame por EOF precoce em cortes
  // com duração não múltipla exata do frame rate (ex.: 6,76 s a 24 fps = 162,24 frames).
  return `[${inputIndex}:v]fps=${fps},${fit}${effects},${transform},tpad=stop_mode=clone:stop_duration=0.12${anim}${transFade}${clipFades},setpts=PTS-STARTPTS+${t(clip.start)}/TB[${label}]`
}

/**
 * Converte a timeline em argumentos do FFmpeg. Entrada 0 é o fundo preto e entrada 1 o
 * silêncio de base; cada clipe vira uma entrada já recortada com -ss/-t.
 */
export function buildEditorExportPlan(input: {
  timeline: EditorTimeline
  assets: Record<string, EditorExportAssetInput | undefined>
  motionOverlays?: Record<string, EditorMotionOverlayInput | undefined>
  width: number
  height: number
  outputPath: string
  videoOnly?: boolean
  maxQuality?: boolean
  transparentBackground?: boolean
  /** Caminho de fonte TrueType local (ex.: C:/Windows/Fonts/arial.ttf) para drawtext estável no Windows sem fontconfig. */
  defaultFontFile?: string | null
  drawtextFontFiles?: Readonly<Record<string, string>>
}): EditorExportPlan {
  const {
    timeline,
    assets,
    motionOverlays,
    width,
    height,
    videoOnly = false,
    maxQuality = false,
    transparentBackground = false,
    defaultFontFile = null,
    drawtextFontFiles = {},
  } = input
  const duration = timelineDuration(timeline)
  if (duration < MIN_CLIP_DURATION) throw new Error('A timeline está vazia.')
  const fps = timeline.fps
  const size = { width, height }

  const bgSource = transparentBackground
    ? `color=c=black@0.0:s=${width}x${height}:r=${fps}:d=${t(duration)},format=rgba`
    : `color=c=black:s=${width}x${height}:r=${fps}:d=${t(duration)}`

  const inputArgs: string[] = [
    '-f',
    'lavfi',
    '-i',
    bgSource,
    '-f',
    'lavfi',
    '-i',
    `anullsrc=r=${AUDIO_RATE}:cl=stereo`,
  ]
  let nextInput = 2
  const inputByClip = new Map<string, number>()

  const addInput = (clip: EditorClip, asset: EditorExportAssetInput) => {
    const length = clipDuration(clip)
    if (asset.kind === 'image') {
      inputArgs.push('-loop', '1', '-framerate', String(fps), '-t', t(length), '-i', asset.path)
    } else {
      const isWebmAlpha =
        /\.webm$/i.test(asset.path) &&
        Boolean(
          asset.hasAlpha ||
            clip.creativeMeta?.hasAlpha ||
            clip.creativeMeta?.origin === 'creative_code_lab' ||
            /alpha|hyperframes|codelab|code_lab|compositions|creative-runtime|creativeruntime/i.test(asset.path),
        )
      if (isWebmAlpha) {
        inputArgs.push('-c:v', 'libvpx-vp9')
      }
      inputArgs.push('-ss', t(clip.inPoint), '-t', t(length), '-i', asset.path)
    }
    inputByClip.set(clip.id, nextInput)
    nextInput += 1
  }

  const trackById = new Map(timeline.tracks.map((track) => [track.id, track]))
  const ordered = [...timeline.clips].sort((a, b) => a.start - b.start)
  for (const clip of ordered) {
    if (isEffectClip(clip) || isTextClip(clip) || isPlaceholderClip(clip)) continue
    const asset = assets[clip.assetId]
    if (!asset || !trackById.has(clip.trackId)) continue
    addInput(clip, asset)
  }

  const filters: string[] = []

  // Composição: da faixa de vídeo de baixo para a de cima.
  const videoTracks = timeline.tracks.filter((track) => track.kind === 'video' && !track.hidden).reverse()
  let base = '0:v'
  let visualCount = 0
  for (const track of videoTracks) {
    const clips = ordered.filter((clip) => clip.trackId === track.id && inputByClip.has(clip.id))
    for (const clip of clips) {
      const asset = assets[clip.assetId]
      if (!asset || asset.kind === 'audio') continue
      const label = `v${visualCount}`
      const out = `o${visualCount}`
      filters.push(visualFilter(clip, inputByClip.get(clip.id)!, label, size, fps))
      const end = clip.start + clipDuration(clip)
      filters.push(
        `[${base}][${label}]overlay=format=auto:eof_action=pass:enable='between(t,${t(clip.start)},${t(end)})'[${out}]`,
      )
      base = out
      visualCount += 1
    }
  }

  // Spans de efeito (faixas effect): de baixo para cima, com enable between.
  const effectTracks = timeline.tracks.filter((track) => track.kind === 'effect' && !track.hidden).reverse()
  let effectSpanCount = 0
  for (const track of effectTracks) {
    const spans = ordered.filter((clip) => clip.trackId === track.id && isEffectClip(clip))
    for (const clip of spans) {
      const chain = clipFfmpegEffects(clip.effects)
      if (chain.length === 0) continue
      const chainStr = chain.join(',')
      const end = clip.start + clipDuration(clip)
      const out = `fx${effectSpanCount}`
      if (hasNonTimelineFilter(chainStr)) {
        const orig = `fxo${effectSpanCount}`
        const src = `fxs${effectSpanCount}`
        const processed = `fxp${effectSpanCount}`
        const gatedChain = withTimeEnable(chainStr, clip.start, end)
        filters.push(`[${base}]split[${orig}][${src}]`)
        filters.push(`[${src}]${gatedChain},scale=${width}:${height}:flags=lanczos[${processed}]`)
        filters.push(
          `[${orig}][${processed}]overlay=x=0:y=0:format=auto:eof_action=pass:enable='between(t,${t(clip.start)},${t(end)})'[${out}]`,
        )
      } else {
        const labeled = withTimeEnable(chainStr, clip.start, end)
        filters.push(`[${base}]${labeled}[${out}]`)
      }
      base = out
      effectSpanCount += 1
    }
  }

  let watermarkCount = 0
  for (const watermark of timeline.watermarks) {
    const watermarkAsset = assets[watermark.assetId]
    if (!watermarkAsset || watermarkAsset.kind !== 'image') continue
    const wmIndex = nextInput
    inputArgs.push('-loop', '1', '-framerate', String(fps), '-t', t(duration), '-i', watermarkAsset.path)
    nextInput += 1
    const wmW = watermarkWidthPx({ width }, watermark)
    const margin = watermarkMarginPx({ width, height }, watermark)
    const { x, y } = watermarkOverlayXy(watermark.corner, String(margin))
    const opacity = watermark.opacity.toFixed(3)
    const wmAnim = animationFadeFilters(watermark.animation, duration)
    const wmLabel = `wm${watermarkCount}`
    const wmOut = `wmout${watermarkCount}`
    filters.push(
      `[${wmIndex}:v]scale=${wmW}:-1:flags=lanczos,format=rgba,colorchannelmixer=aa=${opacity}${wmAnim}[${wmLabel}]`,
    )
    filters.push(`[${base}][${wmLabel}]overlay=x=${x}:y=${y}:format=auto[${wmOut}]`)
    base = wmOut
    watermarkCount += 1
  }

  // Textos (faixas text): camadas AtlasMotion RGBA + drawtext de baixo para cima.
  const textTracks = timeline.tracks.filter((track) => track.kind === 'text' && !track.hidden).reverse()
  let textSpanCount = 0
  let motionSpanCount = 0
  for (const track of textTracks) {
    const spans = ordered.filter((clip) => clip.trackId === track.id && isTextClip(clip) && clip.text)
    for (const clip of spans) {
      const end = clip.start + clipDuration(clip)
      if (isMotionTextClip(clip)) {
        const motionOverlay = motionOverlays?.[clip.id]
        if (!motionOverlay?.path) continue
        const ovIndex = nextInput
        inputArgs.push('-i', motionOverlay.path)
        nextInput += 1
        const mtLabel = `mt${motionSpanCount}`
        const out = `tx${textSpanCount}`
        filters.push(
          `[${ovIndex}:v]fps=${fps},format=rgba,setpts=PTS-STARTPTS+${t(clip.start)}/TB[${mtLabel}]`,
        )
        filters.push(
          `[${base}][${mtLabel}]overlay=x=0:y=0:format=auto:eof_action=pass:enable='between(t,${t(clip.start)},${t(end)})'[${out}]`,
        )
        base = out
        motionSpanCount += 1
        textSpanCount += 1
        continue
      }

      const content = clip.text!
      const presentation = resolveTextPresentation(content)
      if (!presentation) continue
      const enable = `enable='between(t,${t(clip.start)},${t(end)})'`
      const fontfileArg = (family: string) => {
        const key = family.split(',')[0]!.replace(/["']/g, '').trim().toLowerCase()
        const file = drawtextFontFiles[key] ?? defaultFontFile
        return file?.trim() ? `:fontfile='${file.trim().replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'")}'` : ''
      }
      const { x, y } = drawtextXy(presentation.align, presentation.xPercent, presentation.yPercent)
      const cinematic = content.cinematicMotion
      const progress = `clip((t-${t(clip.start)})/${t(clipDuration(clip))},0,1)`
      const travelY = cinematic ? `+h*${(cinematic.travelPercent / 100).toFixed(4)}*(${progress}-0.5)` : ''
      const rise = clip.fadeIn > 0 ? `clip((t-${t(clip.start)})/${t(clip.fadeIn)},0,1)` : '1'
      const fall = clip.fadeOut > 0 ? `clip((${t(end)}-t)/${t(clip.fadeOut)},0,1)` : '1'
      const alpha = cinematic ? `:alpha='${clip.opacity}*min(${rise},${fall})'` : ''
      const titleY = cinematic ? `'${y}${travelY}'` : y
      const lines: string[] = []
      if (presentation.title.trim()) {
        const fontsize = Math.max(8, Math.round((presentation.titleStyle.fontSizePercent / 100) * height))
        const fontcolor = sanitizeFfmpegColor(presentation.titleStyle.color, '#ffffff')
        lines.push(
          `drawtext=text='${escapeDrawtext(presentation.title)}'${fontfileArg(presentation.titleStyle.fontFamily)}:fontsize=${fontsize}:fontcolor=${fontcolor}:x=${x}:y=${titleY}${alpha}:${enable}`,
        )
      }
      if (presentation.subtitle.trim() && presentation.subtitleStyle) {
        const fontsize = Math.max(8, Math.round((presentation.subtitleStyle.fontSizePercent / 100) * height))
        const fontcolor = sanitizeFfmpegColor(presentation.subtitleStyle.color, '#dddddd')
        const subY = `(h*${(presentation.yPercent / 100).toFixed(4)}+text_h*0.7)`
        const subX =
          presentation.align === 'left'
            ? `(w*${(presentation.xPercent / 100).toFixed(4)})`
            : presentation.align === 'right'
              ? `(w*${(presentation.xPercent / 100).toFixed(4)}-text_w)`
              : `(w*${(presentation.xPercent / 100).toFixed(4)}-text_w/2)`
        lines.push(
          `drawtext=text='${escapeDrawtext(presentation.subtitle)}'${fontfileArg(presentation.subtitleStyle.fontFamily)}:fontsize=${fontsize}:fontcolor=${fontcolor}:x=${subX}:y=${subY}:${enable}`,
        )
      }
      if (lines.length === 0) continue
      const out = `tx${textSpanCount}`
      filters.push(`[${base}]${lines.join(',')}[${out}]`)
      base = out
      textSpanCount += 1
    }
  }

  filters.push(`[${base}]format=${transparentBackground ? 'yuva444p10le' : 'yuv420p'}[vout]`)

  const audioLabels: string[] = []
  if (!videoOnly) {
    for (const clip of ordered) {
      const track = trackById.get(clip.trackId)
      const asset = assets[clip.assetId]
      const index = inputByClip.get(clip.id)
      if (!track || !asset || index == null) continue
      if (track.muted || clip.muted || clip.volume <= 0) continue
      if (asset.kind === 'image' || !asset.hasAudio) continue
      const label = `a${audioLabels.length}`
      const delayMs = Math.round(clip.start * 1000)
      const length = clipDuration(clip)
      const fadeIn = Math.max(0, Math.min(clip.fadeIn || 0, length))
      const fadeOut = Math.max(0, Math.min(clip.fadeOut || 0, length))
      const fades: string[] = []
      if (fadeIn > 0) fades.push(`afade=t=in:st=0:d=${t(fadeIn)}`)
      if (fadeOut > 0) fades.push(`afade=t=out:st=${t(Math.max(0, length - fadeOut))}:d=${t(fadeOut)}`)
      const fadeChain = fades.length > 0 ? `,${fades.join(',')}` : ''
      filters.push(
        `[${index}:a]aresample=${AUDIO_RATE},aformat=sample_fmts=fltp:channel_layouts=stereo,asetpts=PTS-STARTPTS,volume=${clip.volume.toFixed(3)}${fadeChain},adelay=${delayMs}:all=1[${label}]`,
      )
      audioLabels.push(label)
    }
    filters.push(`[1:a]atrim=0:${t(duration)},asetpts=PTS-STARTPTS[asil]`)
    if (audioLabels.length > 0) {
      const mixInputs = ['asil', ...audioLabels].map((label) => `[${label}]`).join('')
      filters.push(
        `${mixInputs}amix=inputs=${audioLabels.length + 1}:duration=first:dropout_transition=0:normalize=0,atrim=0:${t(duration)}[aout]`,
      )
    } else {
      filters.push('[asil]anull[aout]')
    }
  }

  const outputArgs = transparentBackground
    ? [
        '-map',
        '[vout]',
        ...(videoOnly ? ['-an'] : ['-map', '[aout]']),
        '-c:v',
        'prores_ks',
        '-profile:v',
        '4',
        '-bits_per_mb',
        '8000',
        '-vendor',
        'apl0',
        '-pix_fmt',
        'yuva444p10le',
        '-alpha_bits',
        '16',
        '-r',
        String(fps),
        ...(videoOnly ? [] : ['-c:a', 'pcm_s16le', '-ar', String(AUDIO_RATE)]),
        '-t',
        t(duration),
        input.outputPath,
      ]
    : [
        '-map',
        '[vout]',
        ...(videoOnly ? ['-an'] : ['-map', '[aout]']),
        '-c:v',
        'libx264',
        '-preset',
        maxQuality ? 'slow' : 'veryfast',
        '-crf',
        maxQuality ? '14' : '20',
        '-pix_fmt',
        'yuv420p',
        '-r',
        String(fps),
        ...(videoOnly ? [] : ['-c:a', 'aac', '-b:a', '192k', '-ar', String(AUDIO_RATE)]),
        '-movflags',
        '+faststart',
        '-t',
        t(duration),
        input.outputPath,
      ]

  return {
    inputArgs,
    filterGraph: filters.join(';'),
    outputArgs,
    duration,
    visualClipCount: visualCount,
    audioClipCount: audioLabels.length,
  }
}
