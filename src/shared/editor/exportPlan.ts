import { editorAnimationById } from './animationsCatalog'
import { transitionMixFilters, transitionPairs, withoutOwnEntrance } from './transitionLooks'
import { clipFfmpegEffects } from './effectsCatalog'
import { buildParametricColorGradeFfmpegFilters } from '../creativeEngine/hyperframesAndExport'
import { resolveTextPresentation } from './textStyleResolve'
import { reframeVisualFilter } from './shortDirection'
import { SHORT_CAPTION_LINE_HEIGHT } from '../shortCaptions'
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
import type { CutEndingOutroRenderPlan } from '../shortsCutOutro'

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

/**
 * Pedaço da exportação, para timelines com muitas cenas. O tempo dentro do grafo continua absoluto, então
 * legendas, efeitos e transições caem exatamente no mesmo quadro da exportação inteira.
 */
export type EditorExportPart =
  | { kind: 'video'; start: number; end: number }
  | { kind: 'audio'; clipIds: ReadonlySet<string> }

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
    .replace(/\\/g, '\\\\\\\\')
    .replace(/:/g, '\\:')
    // Duas leituras (grafo e opções) antes do drawtext: com um nível só, o texto inteiro sumia sem erro.
    .replace(/'/g, "'\\\\\\''")
    .replace(/%/g, '\\\\%')
    .replace(/\r\n/g, '\n')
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
  /** Segundos já pulados na fonte quando o clipe começa antes do pedaço exportado. */
  skipped = 0,
): string {
  const { width: w, height: h } = size
  // lanczos melhora o upscale quando a fonte é menor que a resolução de export.
  const fit =
    clip.fit === 'cover'
      ? reframeVisualFilter(clip.reframe, w, h, clipDuration(clip), fps, skipped)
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
  const resume = skipped > 0 ? `,setpts=PTS-STARTPTS+${t(skipped)}/TB` : ''
  // `settb=AVTB`: na base de 1 quadro do `fps`, um início quebrado era truncado e a imagem adiantava.
  const place = skipped > 0 ? `setpts=PTS+${t(clip.start)}/TB` : `setpts=PTS-STARTPTS+${t(clip.start)}/TB`
  return `[${inputIndex}:v]fps=${fps},settb=AVTB${resume},${fit}${effects},${transform},tpad=stop_mode=clone:stop_duration=0.12${anim}${transFade}${clipFades},${place}[${label}]`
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
  /** Encerramento automático (fade de música + fade de imagem + cartão único para o canal) em Shorts e cortes. */
  endingOutro?: CutEndingOutroRenderPlan | null
  /** Letra e frase de abertura animadas do Short, já no tempo da timeline. */
  textOverlay?: { assPath: string; fontsDir: string | null } | null
  part?: EditorExportPart | null
}): EditorExportPlan {
  const {
    timeline,
    assets,
    motionOverlays,
    width,
    height,
    maxQuality = false,
    transparentBackground = false,
    defaultFontFile = null,
    drawtextFontFiles = {},
    endingOutro = null,
    part = null,
  } = input
  const videoOnly = part ? part.kind === 'video' : (input.videoOnly ?? false)
  const audioOnly = part?.kind === 'audio'
  const duration = timelineDuration(timeline)
  const from = part?.kind === 'video' ? part.start : 0
  const to = part?.kind === 'video' ? Math.min(part.end, duration) : duration
  const inPart = (start: number, end: number) => end > from && start < to
  if (duration < MIN_CLIP_DURATION) throw new Error('A timeline está vazia.')
  const fps = timeline.fps
  const size = { width, height }

  const bgSource = transparentBackground
    ? `color=c=black@0.0:s=${width}x${height}:r=${fps}:d=${t(to - from)},format=rgba`
    : `color=c=black:s=${width}x${height}:r=${fps}:d=${t(to - from)}`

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
  const skippedByClip = new Map<string, number>()

  const addInput = (clip: EditorClip, asset: EditorExportAssetInput) => {
    // Clipe longo que começou bem antes do pedaço: abre perto do ponto certo em vez de decodificar tudo.
    const before = part?.kind === 'video' ? from - clip.start - 1 : 0
    const skipped = before > 1 ? Math.floor(before * fps) / fps : 0
    if (skipped > 0) skippedByClip.set(clip.id, skipped)
    const length = clipDuration(clip) - skipped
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
      inputArgs.push('-ss', t(clip.inPoint + skipped), '-t', t(length), '-i', asset.path)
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
    if (part?.kind === 'video' && (asset.kind === 'audio' || !inPart(clip.start, clip.start + clipDuration(clip) + 0.2))) continue
    if (part?.kind === 'audio' && !part.clipIds.has(clip.id)) continue
    addInput(clip, asset)
  }

  const filters: string[] = []

  // Composição: da faixa de vídeo de baixo para a de cima.
  const videoTracks = timeline.tracks.filter((track) => track.kind === 'video' && !track.hidden).reverse()
  let base = '0:v'
  if (from > 0) {
    filters.push(`[0:v]setpts=PTS+${t(from)}/TB[vbase]`)
    base = 'vbase'
  }
  let visualCount = 0
  const mixByClip = new Map(
    transitionPairs(timeline)
      .filter((pair) => [pair.from, pair.to].every((clip) => assets[clip.assetId] && assets[clip.assetId]!.kind !== 'audio'))
      .map((pair) => [pair.from.id, pair]),
  )
  const entersByMix = new Set([...mixByClip.values()].map((pair) => pair.to.id))
  for (const track of audioOnly ? [] : videoTracks) {
    const clips = ordered.filter((clip) => clip.trackId === track.id && inputByClip.has(clip.id))
    for (const clip of clips) {
      const asset = assets[clip.assetId]
      if (!asset || asset.kind === 'audio') continue
      const label = `v${visualCount}`
      const out = `o${visualCount}`
      const pair = mixByClip.get(clip.id)
      const shown = entersByMix.has(clip.id) ? withoutOwnEntrance(clip) : clip
      filters.push(visualFilter(pair ? { ...shown, transitionOut: null } : shown, inputByClip.get(clip.id)!, label, size, fps, skippedByClip.get(clip.id)))
      const end = clip.start + clipDuration(clip)
      // Meia tela não cobre o que está embaixo: a troca precisa cair no mesmo quadro nas duas metades.
      const from = clip.reframe ? clip.start - 0.0005 : clip.start
      const until = clip.reframe?.panel ? end - 0.5 / fps : end
      filters.push(
        `[${base}][${label}]overlay=format=auto:eof_action=pass:enable='between(t,${t(from)},${t(until)})'[${out}]`,
      )
      base = out
      visualCount += 1
      if (!pair || !inPart(pair.start, pair.end)) continue

      // Troca real: o fim deste clipe e a entrada do próximo se misturam num trecho próprio por cima do corte.
      // O próximo clipe usa o que existe antes do corte dele; se não houver, segura o primeiro quadro.
      const mixId = `t${visualCount}`
      const lead = Math.min(pair.duration, Math.max(0, pair.to.inPoint))
      const held = pair.duration - lead
      const still = { start: 0, fadeIn: 0, fadeOut: 0, transitionOut: null }
      const phased = (source: EditorClip, offset: number): Partial<EditorClip> =>
        source.reframe ? { reframe: { ...source.reframe, hit: undefined, phase: { offset, length: clipDuration(source) } } } : {}
      const tail: EditorClip = { ...clip, ...still, ...phased(clip, clipDuration(clip) - pair.duration), id: `${clip.id}:tail`, animation: { ...clip.animation, inId: null, outId: null }, inPoint: clip.outPoint - pair.duration }
      const headLength = Math.max(lead, 2 / fps)
      const headIn = pair.to.inPoint - lead
      const head: EditorClip = { ...withoutOwnEntrance(pair.to), ...still, ...phased(pair.to, -lead), id: `${pair.to.id}:head`, inPoint: headIn, outPoint: headIn + headLength }
      for (const [side, source] of [['a', tail], ['b', head]] as const) {
        const index = nextInput
        addInput({ ...source, start: from }, assets[source.assetId]!)
        const raw = side === 'b' && held > 0.001 ? `${mixId}raw` : `${mixId}${side}`
        filters.push(visualFilter(source, index, raw, size, fps))
        if (raw !== `${mixId}${side}`) filters.push(`[${raw}]tpad=start_mode=clone:start_duration=${t(held)}[${mixId}${side}]`)
      }
      filters.push(...transitionMixFilters({ id: clip.transitionOut!.id, a: `${mixId}a`, b: `${mixId}b`, out: `${mixId}m`, duration: pair.duration, fps, width, height }))
      filters.push(`[${mixId}m]settb=AVTB,setpts=PTS-STARTPTS+${t(pair.start)}/TB[${mixId}s]`)
      filters.push(`[${base}][${mixId}s]overlay=format=auto:eof_action=pass:enable='between(t,${t(pair.start)},${t(pair.end)})'[${mixId}o]`)
      base = `${mixId}o`
    }
  }

  // Spans de efeito (faixas effect): de baixo para cima, com enable between.
  const effectTracks = timeline.tracks.filter((track) => track.kind === 'effect' && !track.hidden).reverse()
  let effectSpanCount = 0
  for (const track of audioOnly ? [] : effectTracks) {
    const spans = ordered.filter((clip) => clip.trackId === track.id && isEffectClip(clip) && inPart(clip.start, clip.start + clipDuration(clip)))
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
  for (const watermark of audioOnly ? [] : timeline.watermarks) {
    const watermarkAsset = assets[watermark.assetId]
    if (!watermarkAsset || watermarkAsset.kind !== 'image') continue
    const wmIndex = nextInput
    inputArgs.push('-loop', '1', '-framerate', String(fps), '-t', t(to - from), '-i', watermarkAsset.path)
    nextInput += 1
    const wmW = watermarkWidthPx({ width }, watermark)
    const margin = watermarkMarginPx({ width, height }, watermark)
    const { x, y } = watermarkOverlayXy(watermark.corner, String(margin))
    const opacity = watermark.opacity.toFixed(3)
    const wmAnim = animationFadeFilters(watermark.animation, duration)
    const wmLabel = `wm${watermarkCount}`
    const wmOut = `wmout${watermarkCount}`
    filters.push(
      `[${wmIndex}:v]${from > 0 ? `setpts=PTS+${t(from)}/TB,` : ''}scale=${wmW}:-1:flags=lanczos,format=rgba,colorchannelmixer=aa=${opacity}${wmAnim}[${wmLabel}]`,
    )
    filters.push(`[${base}][${wmLabel}]overlay=x=${x}:y=${y}:format=auto[${wmOut}]`)
    base = wmOut
    watermarkCount += 1
  }

  // Textos (faixas text): camadas AtlasMotion RGBA + drawtext de baixo para cima.
  const textTracks = timeline.tracks.filter((track) => track.kind === 'text' && !track.hidden).reverse()
  let textSpanCount = 0
  let motionSpanCount = 0
  for (const track of audioOnly ? [] : textTracks) {
    const spans = ordered.filter((clip) => clip.trackId === track.id && isTextClip(clip) && clip.text && inPart(clip.start, clip.start + clipDuration(clip)))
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
      if (content.shortCaption) {
        const boldFile = (family: string) => {
          const key = family.split(',')[0]!.replace(/["']/g, '').trim().toLowerCase()
          return drawtextFontFiles[`${key} bold`] ? `${key} bold` : family
        }
        const block = (text: string, style: { fontSizePercent: number; color: string; fontFamily: string }, fallback: string) =>
          text.split('\n').filter((line) => line.trim()).map((line) => ({
            line, font: Math.max(8, Math.round((style.fontSizePercent / 100) * height)),
            color: sanitizeFfmpegColor(style.color, fallback), family: boldFile(style.fontFamily),
          }))
        const rows = [
          ...block(presentation.title, presentation.titleStyle, '#ffffff'),
          ...(presentation.subtitleStyle ? block(presentation.subtitle, presentation.subtitleStyle, '#dddddd') : []),
        ]
        const total = rows.reduce((sum, row) => sum + row.font * SHORT_CAPTION_LINE_HEIGHT, 0)
        let top = (presentation.yPercent / 100) * height - total / 2
        const rise = clip.fadeIn > 0 ? `clip((t-${t(clip.start)})/${t(clip.fadeIn)},0,1)` : '1'
        const fall = clip.fadeOut > 0 ? `clip((${t(end)}-t)/${t(clip.fadeOut)},0,1)` : '1'
        const drawn = rows.map((row) => {
          // Linha de base fixa: letras com ou sem perna não fazem a linha subir ou descer.
          const baseline = Math.round(top + row.font * 0.95)
          top += row.font * SHORT_CAPTION_LINE_HEIGHT
          return `drawtext=text='${escapeDrawtext(row.line)}'${fontfileArg(row.family)}:fontsize=${row.font}:fontcolor=${row.color}` +
            `:borderw=${Math.max(2, Math.round(row.font * 0.06))}:bordercolor=black@0.82:shadowcolor=black@0.5:shadowx=0:shadowy=${Math.max(1, Math.round(row.font * 0.04))}` +
            `:x=(w-text_w)/2:y=${baseline}-ascent:alpha='${clip.opacity}*min(${rise},${fall})':${enable}`
        })
        if (drawn.length === 0) continue
        const out = `tx${textSpanCount}`
        filters.push(`[${base}]${drawn.join(',')}[${out}]`)
        base = out
        textSpanCount += 1
        continue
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

  if (input.textOverlay && !audioOnly) {
    const file = (value: string) => value.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'")
    const { assPath, fontsDir } = input.textOverlay
    filters.push(`[${base}]ass=filename='${file(assPath)}'${fontsDir ? `:fontsdir='${file(fontsDir)}'` : ''}[vass]`)
    base = 'vass'
  }

  if (endingOutro && !transparentBackground && !audioOnly) {
    const { timing, overlayImagePath } = endingOutro
    const fadeOutBase = 'voutro_fade'
    filters.push(
      `[${base}]fade=t=out:st=${t(timing.videoFadeStartSec)}:d=${t(timing.videoFadeDurationSec)}:color=black[${fadeOutBase}]`,
    )
    base = fadeOutBase
    if (overlayImagePath && inPart(timing.cardStartSec, timing.cardEndSec)) {
      const outroIndex = nextInput
      inputArgs.push(
        '-loop',
        '1',
        '-framerate',
        String(fps),
        '-t',
        t(timing.cardDurationSec),
        '-i',
        overlayImagePath,
      )
      nextInput += 1
      const fadeOutLocal = Math.max(0, timing.cardDurationSec - timing.cardFadeOutSec)
      filters.push(
        `[${outroIndex}:v]fps=${fps},scale=${width}:${height}:flags=lanczos,format=rgba,fade=t=in:st=0:d=${t(timing.cardFadeInSec)}:alpha=1,fade=t=out:st=${t(fadeOutLocal)}:d=${t(timing.cardFadeOutSec)}:alpha=1,setpts=PTS-STARTPTS+${t(timing.cardStartSec)}/TB[voutro_card]`,
      )
      filters.push(
        `[${base}][voutro_card]overlay=x=0:y=0:format=auto:eof_action=pass:enable='between(t,${t(timing.cardStartSec)},${t(timing.cardEndSec)})'[voutro_done]`,
      )
      base = 'voutro_done'
    }
  }

  if (!audioOnly) filters.push(`[${base}]${from > 0 ? `setpts=PTS-${t(from)}/TB,` : ''}format=${transparentBackground ? 'yuva444p10le' : 'yuv420p'}[vout]`)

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
    const audioOutroFade = endingOutro && !audioOnly
      ? `,afade=t=out:st=${t(endingOutro.timing.audioFadeStartSec)}:d=${t(endingOutro.timing.audioFadeDurationSec)}:curve=hsin`
      : ''
    if (audioLabels.length > 0) {
      const mixInputs = ['asil', ...audioLabels].map((label) => `[${label}]`).join('')
      filters.push(
        `${mixInputs}amix=inputs=${audioLabels.length + 1}:duration=first:dropout_transition=0:normalize=0${audioOnly ? '' : ',alimiter=limit=0.95:level=false'},atrim=0:${t(duration)}${audioOutroFade}[aout]`,
      )
    } else {
      filters.push('[asil]anull[aout]')
    }
  }

  const outputArgs = audioOnly
    ? ['-map', '[aout]', '-vn', '-c:a', 'pcm_f32le', '-ar', String(AUDIO_RATE), '-t', t(duration), input.outputPath]
    : transparentBackground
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
        t(to - from),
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
        t(to - from),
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
