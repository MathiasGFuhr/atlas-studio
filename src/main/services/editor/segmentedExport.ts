import fs from 'node:fs'
import path from 'node:path'
import { runFfmpegResult } from '../audio/ffmpeg'
import { parseFfmpegProgressTime } from '../media/ffmpegParse'
import { buildEditorExportPlan, type EditorExportPlan } from '../../../shared/editor/exportPlan'
import { clipDuration, isEffectClip, isTextClip, timelineDuration } from '../../../shared/editor/timelineOps'
import type { EditorTimeline } from '../../../shared/editor/types'

/** O Windows recusa comandos com mais de ~32 mil letras, e centenas de vídeos abertos juntos esgotam a memória. */
const MAX_INPUT_CHARS = 24_000
const MAX_INPUTS = 120
const CLIPS_PER_PART = 40
const AUDIO_CLIPS_PER_PART = 60
/** Acima disso o grafo vai para arquivo: a linha de comando do Windows tem limite de ~32k. */
const INLINE_FILTER_LIMIT = 6000

export function exportNeedsParts(plan: Pick<EditorExportPlan, 'inputArgs'>): boolean {
  const inputs = plan.inputArgs.filter((arg) => arg === '-i').length
  return inputs > MAX_INPUTS || plan.inputArgs.reduce((sum, arg) => sum + arg.length + 3, 0) > MAX_INPUT_CHARS
}

/** Divide a timeline em pedaços com poucas cenas, sempre em limites exatos de quadro. */
export function planVideoParts(timeline: EditorTimeline, clipsPerPart = CLIPS_PER_PART): Array<{ start: number; end: number }> {
  const duration = timelineDuration(timeline)
  const frame = (value: number) => Math.round(value * timeline.fps) / timeline.fps
  const starts = timeline.clips.filter((clip) => !isEffectClip(clip)).map((clip) => clip.start).sort((a, b) => a - b)
  const parts: Array<{ start: number; end: number }> = []
  let start = 0
  for (let i = clipsPerPart; i < starts.length; i += clipsPerPart) {
    const cut = frame(starts[i]!)
    if (cut - start < 1 || duration - cut < 1) continue
    parts.push({ start, end: cut })
    start = cut
  }
  parts.push({ start, end: duration })
  return parts
}

export function ffmpegArgsForPlan(plan: EditorExportPlan, workDir: string, name = 'graph'): string[] {
  const args = ['-y', '-hide_banner', ...plan.inputArgs]
  if (plan.filterGraph.length > INLINE_FILTER_LIMIT) {
    fs.mkdirSync(workDir, { recursive: true })
    const scriptPath = path.join(workDir, `${name}.txt`)
    fs.writeFileSync(scriptPath, plan.filterGraph, 'utf8')
    args.push('-filter_complex_script', scriptPath)
  } else {
    args.push('-filter_complex', plan.filterGraph)
  }
  return [...args, ...plan.outputArgs]
}

type PlanInput = Parameters<typeof buildEditorExportPlan>[0]

/** Exporta em pedaços e junta sem recodificar a imagem; o resultado é um arquivo único. */
export async function exportInParts(input: {
  plan: Omit<PlanInput, 'part'>
  workDir: string
  clipsPerPart?: number
  onProgress: (fraction: number) => void
}): Promise<void> {
  const { plan: base, workDir } = input
  const { timeline, assets, transparentBackground = false, videoOnly = false } = base
  const duration = timelineDuration(timeline)
  const ext = path.extname(base.outputPath)
  const parts = planVideoParts(timeline, input.clipsPerPart)
  const files: string[] = []
  for (const [index, part] of parts.entries()) {
    const file = path.join(workDir, `parte-${String(index).padStart(3, '0')}${ext}`)
    const plan = buildEditorExportPlan({ ...base, outputPath: file, part: { kind: 'video', ...part } })
    const seconds = part.end - part.start
    await runFfmpegResult(ffmpegArgsForPlan(plan, workDir, `parte-${index}`), {
      timeoutMs: Math.max(15 * 60_000, Math.round(seconds * 30_000)),
      timeoutMessage: `O FFmpeg demorou demais na parte ${index + 1} de ${parts.length}.`,
      failMessage: `Falha ao exportar a parte ${index + 1} de ${parts.length}.`,
      onStderr: (chunk) => {
        const at = parseFfmpegProgressTime(chunk)
        if (at != null) input.onProgress(((part.start + Math.min(at, seconds)) / duration) * 0.94)
      },
    })
    files.push(file)
  }

  const list = path.join(workDir, 'partes.txt')
  fs.writeFileSync(list, files.map((file) => `file '${path.basename(file)}'`).join('\n'), 'utf8')
  const args = ['-y', '-hide_banner', '-f', 'concat', '-safe', '0', '-i', list]

  if (!videoOnly) {
    const trackById = new Map(timeline.tracks.map((track) => [track.id, track]))
    const audible = timeline.clips.filter((clip) => {
      const asset = assets[clip.assetId]
      const track = trackById.get(clip.trackId)
      return asset?.hasAudio && asset.kind !== 'image' && track && !track.muted && !clip.muted && clip.volume > 0 &&
        clipDuration(clip) > 0 && !isEffectClip(clip) && !isTextClip(clip)
    })
    const mixes: string[] = []
    for (let i = 0; i === 0 || i < audible.length; i += AUDIO_CLIPS_PER_PART) {
      const file = path.join(workDir, `som-${mixes.length}.wav`)
      const plan = buildEditorExportPlan({
        ...base, outputPath: file, part: { kind: 'audio', clipIds: new Set(audible.slice(i, i + AUDIO_CLIPS_PER_PART).map((clip) => clip.id)) },
      })
      await runFfmpegResult(ffmpegArgsForPlan(plan, workDir, `som-${mixes.length}`), {
        timeoutMs: Math.max(15 * 60_000, Math.round(duration * 5_000)),
        timeoutMessage: 'O FFmpeg demorou demais para mixar o som.',
        failMessage: 'Falha ao mixar o som do vídeo.',
      })
      mixes.push(file)
    }
    for (const file of mixes) args.push('-i', file)
    const outro = base.endingOutro?.timing
    const fade = outro ? `,afade=t=out:st=${outro.audioFadeStartSec.toFixed(3)}:d=${outro.audioFadeDurationSec.toFixed(3)}:curve=hsin` : ''
    args.push(
      '-filter_complex',
      `${mixes.map((_, i) => `[${i + 1}:a]`).join('')}amix=inputs=${mixes.length}:duration=longest:dropout_transition=0:normalize=0,alimiter=limit=0.95:level=false,atrim=0:${duration.toFixed(3)}${fade}[aout]`,
      '-map', '0:v', '-map', '[aout]',
      ...(transparentBackground ? ['-c:a', 'pcm_s16le'] : ['-c:a', 'aac', '-b:a', '192k']), '-ar', '48000',
    )
  } else {
    args.push('-map', '0:v')
  }
  args.push('-c:v', 'copy', ...(transparentBackground ? [] : ['-movflags', '+faststart']), base.outputPath)
  await runFfmpegResult(args, {
    timeoutMs: 15 * 60_000,
    timeoutMessage: 'O FFmpeg demorou demais para juntar as partes do vídeo.',
    failMessage: 'Falha ao juntar as partes do vídeo.',
  })
  input.onProgress(1)
}
