/**
 * FFmpeg & FFprobe Structured Composition Engine (Fase 3 — Seção 15).
 *
 * - Reaproveita `resolveFfmpegPath()` (`ffmpeg-static 6.1.1`) como padrão estável e seguro.
 * - Detecta e utiliza `ffprobe.exe` (do runtime complementar FFmpeg 8) quando disponível,
 *   com fallback transparente para `parseFfmpegProbe` sobre `ffmpeg-static`.
 * - Compila APENAS contratos estruturados seguros (zero shell livre / zero command injection).
 * - Preserva resolução, frame rate, pixel format, alpha VP9 (`-c:v libvpx-vp9` antes de `-i`)
 *   e áudio master original sem degradação.
 */

import fs from 'node:fs'
import path from 'node:path'
import type {
  StructuredColorGradeParams,
  StructuredFfmpegOperation,
  TechnicalMediaProbe,
} from '../../../shared/creativeRuntime/motionAndComposition'
import type { CreativeSandboxPolicy } from '../../../shared/creativeRuntime/sandboxAndDeps'
import { resolveFfmpegPath, runFfmpegResult } from '../audio/ffmpeg'
import { parseFfmpegProbe } from '../media/ffmpegParse'
import { silentProcessManager } from '../process/SilentProcessManager'
import { CreativeRuntimeService, defaultCreativeRuntimeService } from './CreativeRuntimeService'
import { CreativeSandboxService, defaultCreativeSandboxService } from './CreativeSandboxService'

const ALLOWED_XFADE_TRANSITIONS = new Set([
  'fade',
  'fadeblack',
  'fadewhite',
  'distance',
  'wipeleft',
  'wiperight',
  'wipeup',
  'wipedown',
  'slideleft',
  'slideright',
  'circlecrop',
  'rectcrop',
  'circleopen',
  'circleclose',
  'dissolve',
  'pixelize',
  'diagtl',
  'diagtr',
  'hlslice',
  'hrslice',
  'radial',
  'smoothleft',
  'smoothright',
  'zoomin',
])

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v))
}

function escapeFilterPath(filePath: string): string {
  return path
    .resolve(filePath)
    .replace(/\\/g, '/')
    .replace(/:/g, '\\:')
    .replace(/'/g, "\\'")
}

export function buildParametricColorGradeFilter(grade: StructuredColorGradeParams): string {
  const filters: string[] = []
  const eqParts: string[] = []

  if (typeof grade.contrast === 'number' && Number.isFinite(grade.contrast)) {
    eqParts.push(`contrast=${clamp(grade.contrast, 0.5, 1.8).toFixed(3)}`)
  }
  if (typeof grade.brightness === 'number' && Number.isFinite(grade.brightness)) {
    eqParts.push(`brightness=${clamp(grade.brightness, -0.4, 0.4).toFixed(3)}`)
  }
  if (typeof grade.saturation === 'number' && Number.isFinite(grade.saturation)) {
    eqParts.push(`saturation=${clamp(grade.saturation, 0, 2.2).toFixed(3)}`)
  }
  if (typeof grade.gamma === 'number' && Number.isFinite(grade.gamma)) {
    eqParts.push(`gamma=${clamp(grade.gamma, 0.5, 1.8).toFixed(3)}`)
  }
  if (eqParts.length > 0) {
    filters.push(`eq=${eqParts.join(':')}`)
  }

  if (typeof grade.exposure === 'number' && Number.isFinite(grade.exposure) && Math.abs(grade.exposure) > 0.005) {
    filters.push(`exposure=exposure=${clamp(grade.exposure, -1.5, 1.5).toFixed(3)}`)
  }

  if (typeof grade.temperatureKelvin === 'number' && Number.isFinite(grade.temperatureKelvin)) {
    const k = clamp(grade.temperatureKelvin, 3200, 9500)
    if (Math.abs(k - 6500) >= 50) {
      filters.push(`colortemperature=temperature=${Math.round(k)}`)
    }
  }

  if (grade.shadowsRgb || grade.highlightsRgb) {
    const cbParts: string[] = []
    if (grade.shadowsRgb) {
      cbParts.push(`rs=${clamp(grade.shadowsRgb.r, -0.3, 0.3).toFixed(3)}`)
      cbParts.push(`gs=${clamp(grade.shadowsRgb.g, -0.3, 0.3).toFixed(3)}`)
      cbParts.push(`bs=${clamp(grade.shadowsRgb.b, -0.3, 0.3).toFixed(3)}`)
    }
    if (grade.highlightsRgb) {
      cbParts.push(`rh=${clamp(grade.highlightsRgb.r, -0.3, 0.3).toFixed(3)}`)
      cbParts.push(`gh=${clamp(grade.highlightsRgb.g, -0.3, 0.3).toFixed(3)}`)
      cbParts.push(`bh=${clamp(grade.highlightsRgb.b, -0.3, 0.3).toFixed(3)}`)
    }
    if (cbParts.length > 0) filters.push(`colorbalance=${cbParts.join(':')}`)
  }

  if (grade.lut3dPath && fs.existsSync(grade.lut3dPath)) {
    filters.push(`lut3d=file='${escapeFilterPath(grade.lut3dPath)}'`)
  }

  return filters.length > 0 ? filters.join(',') : 'null'
}

/**
 * Compila uma operação estruturada em argumentos seguros para `ffmpeg.exe` (sem shell).
 */
export function buildStructuredFfmpegArgs(op: StructuredFfmpegOperation): {
  args: string[]
  inputPaths: string[]
  outputPaths: string[]
} {
  switch (op.kind) {
    case 'alpha_overlay': {
      const start = Math.max(0, op.startSec)
      const end = Math.max(start + 0.05, op.endSec)
      const args: string[] = ['-y', '-hide_banner', '-i', path.resolve(op.baseVideoPath)]
      // Regra empírica do Atlas (PoC HyperFrames): `-c:v libvpx-vp9` ANTES de `-i` para preservar alpha!
      if (op.overlayIsWebmVp9Alpha) {
        args.push('-c:v', 'libvpx-vp9')
      }
      args.push('-i', path.resolve(op.overlayPath))
      const filterComplex = [
        `[0:v]scale=${op.width}:${op.height}:force_original_aspect_ratio=decrease,pad=${op.width}:${op.height}:(ow-iw)/2:(oh-ih)/2,fps=${op.fps},format=yuva420p[base]`,
        `[1:v]scale=${op.width}:${op.height},fps=${op.fps},format=yuva420p,setpts=PTS+${start.toFixed(3)}/TB[ov]`,
        `[base][ov]overlay=0:0:enable='between(t,${start.toFixed(3)},${end.toFixed(3)})':eof_action=pass,format=yuv420p[vout]`,
      ].join(';')
      args.push(
        '-filter_complex',
        filterComplex,
        '-map',
        '[vout]',
        ...(op.preserveBaseAudio !== false ? ['-map', '0:a?', '-c:a', 'copy'] : ['-an']),
        '-c:v',
        'libx264',
        '-preset',
        'medium',
        '-crf',
        '18',
        '-pix_fmt',
        'yuv420p',
        '-movflags',
        '+faststart',
        path.resolve(op.outputPath),
      )
      return {
        args,
        inputPaths: [op.baseVideoPath, op.overlayPath],
        outputPaths: [op.outputPath],
      }
    }

    case 'behind_subject_composite': {
      // Camada 1: vídeo base (fundo + sujeito)
      // Camada 2: tipografia / efeito gráfico com alpha por cima do fundo
      // Camada 3: vídeo base recortado pela máscara alfa do sujeito (`alphamerge`) por cima da tipografia!
      const args: string[] = [
        '-y',
        '-hide_banner',
        '-i',
        path.resolve(op.baseVideoPath),
        '-i',
        path.resolve(op.subjectMaskVideoPath),
      ]
      if (op.midgroundIsWebmVp9Alpha) {
        args.push('-c:v', 'libvpx-vp9')
      }
      args.push('-i', path.resolve(op.midgroundOverlayPath))

      const filterComplex = [
        `[0:v]scale=${op.width}:${op.height},fps=${op.fps},format=rgba,split=2[bg][fg_rgb]`,
        `[1:v]scale=${op.width}:${op.height},fps=${op.fps},format=gray[fg_alpha]`,
        `[fg_rgb][fg_alpha]alphamerge[fg_cutout]`,
        `[2:v]scale=${op.width}:${op.height},fps=${op.fps},format=rgba[mid_text]`,
        `[bg][mid_text]overlay=0:0:shortest=1[bg_plus_text]`,
        `[bg_plus_text][fg_cutout]overlay=0:0:shortest=1,format=yuv420p[vout]`,
      ].join(';')

      args.push(
        '-filter_complex',
        filterComplex,
        '-map',
        '[vout]',
        ...(op.preserveBaseAudio !== false ? ['-map', '0:a?', '-c:a', 'copy'] : ['-an']),
        '-c:v',
        'libx264',
        '-preset',
        'medium',
        '-crf',
        '18',
        '-pix_fmt',
        'yuv420p',
        '-movflags',
        '+faststart',
        path.resolve(op.outputPath),
      )
      return {
        args,
        inputPaths: [op.baseVideoPath, op.subjectMaskVideoPath, op.midgroundOverlayPath],
        outputPaths: [op.outputPath],
      }
    }

    case 'chroma_key_composite': {
      const hex = /^0x[0-9a-f]{6}$/i.test(op.keyColorHex)
        ? op.keyColorHex
        : /^#[0-9a-f]{6}$/i.test(op.keyColorHex)
          ? `0x${op.keyColorHex.slice(1)}`
          : '0x00ff00'
      const sim = clamp(op.similarity, 0.01, 0.7).toFixed(3)
      const blend = clamp(op.blend, 0, 0.5).toFixed(3)
      const filterComplex = [
        `[0:v]scale=${op.width}:${op.height},fps=${op.fps},format=rgba[bg]`,
        `[1:v]scale=${op.width}:${op.height},fps=${op.fps},colorkey=${hex}:${sim}:${blend},format=rgba[fg]`,
        `[bg][fg]overlay=0:0:shortest=1,format=yuv420p[vout]`,
      ].join(';')
      const args = [
        '-y',
        '-hide_banner',
        '-i',
        path.resolve(op.backgroundVideoPath),
        '-i',
        path.resolve(op.foregroundVideoPath),
        '-filter_complex',
        filterComplex,
        '-map',
        '[vout]',
        '-map',
        '0:a?',
        '-c:a',
        'copy',
        '-c:v',
        'libx264',
        '-preset',
        'medium',
        '-crf',
        '18',
        '-pix_fmt',
        'yuv420p',
        path.resolve(op.outputPath),
      ]
      return {
        args,
        inputPaths: [op.backgroundVideoPath, op.foregroundVideoPath],
        outputPaths: [op.outputPath],
      }
    }

    case 'parametric_color_grade': {
      const vf = buildParametricColorGradeFilter(op.grade)
      const args = [
        '-y',
        '-hide_banner',
        '-i',
        path.resolve(op.inputVideoPath),
        '-vf',
        vf,
        '-c:v',
        'libx264',
        '-preset',
        'medium',
        '-crf',
        '18',
        '-pix_fmt',
        'yuv420p',
        ...(op.preserveAudio !== false ? ['-c:a', 'copy'] : ['-an']),
        path.resolve(op.outputPath),
      ]
      return {
        args,
        inputPaths: [op.inputVideoPath, ...(op.grade.lut3dPath ? [op.grade.lut3dPath] : [])],
        outputPaths: [op.outputPath],
      }
    }

    case 'xfade_transition': {
      const transition = ALLOWED_XFADE_TRANSITIONS.has(op.transition) ? op.transition : 'fade'
      const dur = clamp(op.durationSec, 0.1, 3.0)
      const offset = Math.max(0.05, op.offsetSec)
      const filterComplex = [
        `[0:v]scale=${op.width}:${op.height}:force_original_aspect_ratio=decrease,pad=${op.width}:${op.height}:(ow-iw)/2:(oh-ih)/2,fps=${op.fps},format=yuv420p,settb=AVTB[v0]`,
        `[1:v]scale=${op.width}:${op.height}:force_original_aspect_ratio=decrease,pad=${op.width}:${op.height}:(ow-iw)/2:(oh-ih)/2,fps=${op.fps},format=yuv420p,settb=AVTB[v1]`,
        `[v0][v1]xfade=transition=${transition}:duration=${dur.toFixed(3)}:offset=${offset.toFixed(3)},format=yuv420p[vout]`,
      ].join(';')
      const args = [
        '-y',
        '-hide_banner',
        '-i',
        path.resolve(op.clipAPath),
        '-i',
        path.resolve(op.clipBPath),
        '-filter_complex',
        filterComplex,
        '-map',
        '[vout]',
        '-an',
        '-c:v',
        'libx264',
        '-preset',
        'medium',
        '-crf',
        '18',
        '-pix_fmt',
        'yuv420p',
        path.resolve(op.outputPath),
      ]
      return {
        args,
        inputPaths: [op.clipAPath, op.clipBPath],
        outputPaths: [op.outputPath],
      }
    }

    case 'mux_preserve_master_audio': {
      const args = ['-y', '-hide_banner', '-i', path.resolve(op.videoPath)]
      if (typeof op.audioOffsetSec === 'number' && op.audioOffsetSec > 0) {
        args.push('-ss', op.audioOffsetSec.toFixed(3))
      }
      args.push('-i', path.resolve(op.masterAudioPath))
      if (typeof op.durationSec === 'number' && op.durationSec > 0) {
        args.push('-t', op.durationSec.toFixed(3))
      }
      const outExt = path.extname(op.outputPath).toLowerCase()
      const audioCodecArgs = outExt === '.mov' ? ['-c:a', 'pcm_s16le'] : ['-c:a', 'aac', '-b:a', '320k']
      args.push(
        '-map',
        '0:v:0',
        '-map',
        '1:a:0',
        '-c:v',
        'copy',
        ...audioCodecArgs,
        '-shortest',
        '-movflags',
        '+faststart',
        path.resolve(op.outputPath),
      )
      return {
        args,
        inputPaths: [op.videoPath, op.masterAudioPath],
        outputPaths: [op.outputPath],
      }
    }

    case 'extract_contact_sheet': {
      const cols = clamp(Math.round(op.columns), 1, 8)
      const rows = clamp(Math.round(op.rows), 1, 8)
      const w = clamp(Math.round(op.tileWidth), 120, 640)
      const args = [
        '-y',
        '-hide_banner',
        '-i',
        path.resolve(op.videoPath),
        '-vf',
        `fps=1,scale=${w}:-1,tile=${cols}x${rows}`,
        '-frames:v',
        '1',
        path.resolve(op.outputImagePath),
      ]
      return {
        args,
        inputPaths: [op.videoPath],
        outputPaths: [op.outputImagePath],
      }
    }

    case 'encode_png_sequence': {
      const fps = clamp(Math.round(op.fps), 1, 120)
      const args = [
        '-y',
        '-hide_banner',
        '-framerate',
        String(fps),
        '-i',
        path.resolve(op.framePatternPath),
      ]
      if (op.outputFormat === 'webm_vp9_alpha') {
        args.push(
          '-c:v',
          'libvpx-vp9',
          '-pix_fmt',
          'yuva420p',
          '-auto-alt-ref',
          '0',
          '-row-mt',
          '1',
          '-b:v',
          '0',
          '-crf',
          '24',
          '-deadline',
          'good',
          '-cpu-used',
          '4',
          path.resolve(op.outputPath),
        )
      } else if (op.outputFormat === 'mov_prores4444') {
        args.push(
          '-c:v',
          'prores_ks',
          '-profile:v',
          '4',
          '-pix_fmt',
          'yuva444p10le',
          path.resolve(op.outputPath),
        )
      } else {
        args.push(
          '-c:v',
          'libx264',
          '-preset',
          'medium',
          '-crf',
          '18',
          '-pix_fmt',
          'yuv420p',
          '-movflags',
          '+faststart',
          path.resolve(op.outputPath),
        )
      }
      return {
        args,
        inputPaths: [path.dirname(op.framePatternPath)],
        outputPaths: [op.outputPath],
      }
    }
  }
}

export class FfmpegCompositionEngine {
  constructor(
    private readonly runtimeService: CreativeRuntimeService = defaultCreativeRuntimeService,
    private readonly sandboxService: CreativeSandboxService = defaultCreativeSandboxService,
  ) {}

  resolveFfprobePath(): string | null {
    const snap = this.runtimeService.getSnapshot({ skipExternalProbes: true })
    const ff8 = snap.resources.find((r) => r.id === 'ffmpeg-8-full')?.installedPath
    if (ff8) {
      const probe = path.join(path.dirname(ff8), process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe')
      if (fs.existsSync(probe)) return probe
    }
    return null
  }

  /**
   * Inspeciona tecnicamente um arquivo de mídia usando `ffprobe.exe` (FFmpeg 8) se disponível,
   * ou fallback determinístico sobre `ffmpeg-static`.
   */
  async probeMedia(filePath: string): Promise<TechnicalMediaProbe> {
    const resolved = path.resolve(filePath)
    if (!fs.existsSync(resolved)) {
      throw new Error(`Arquivo de mídia não encontrado: ${resolved}`)
    }
    const stat = fs.statSync(resolved)
    const ffprobe = this.resolveFfprobePath()

    if (ffprobe) {
      const res = await silentProcessManager.runManaged({
        command: ffprobe,
        args: ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', resolved],
        timeoutMs: 20_000,
        category: 'ffmpeg',
        label: `FFprobe · ${path.basename(resolved)}`,
        agentOrService: 'FfmpegCompositionEngine',
        trackInMonitor: false,
      })
      if (res.code === 0 && res.stdout.trim()) {
        try {
          const json = JSON.parse(res.stdout) as {
            format?: { format_name?: string; duration?: string; bit_rate?: string }
            streams?: Array<{
              codec_type?: string
              codec_name?: string
              width?: number
              height?: number
              pix_fmt?: string
              avg_frame_rate?: string
              r_frame_rate?: string
              sample_rate?: string
              channels?: number
              color_space?: string
            }>
          }
          const vStream = json.streams?.find((s) => s.codec_type === 'video')
          const aStream = json.streams?.find((s) => s.codec_type === 'audio')
          const parseFps = (raw?: string): number => {
            if (!raw) return 0
            const [num, den] = raw.split('/').map(Number)
            if (Number.isFinite(num) && Number.isFinite(den) && den > 0) {
              return Math.round((num / den) * 1000) / 1000
            }
            return 0
          }
          const pixFmt = vStream?.pix_fmt ?? null
          const hasAlpha = Boolean(pixFmt && /(yuva|rgba|bgra|argb|abgr|pal8)/i.test(pixFmt))
          const parsedDuration = Number(json.format?.duration ?? 0)
          return {
            filePath: resolved,
            formatName: json.format?.format_name ?? null,
            durationSec: Number.isFinite(parsedDuration) ? Math.round(parsedDuration * 1000) / 1000 : 0,
            width: vStream?.width ?? 0,
            height: vStream?.height ?? 0,
            fps: parseFps(vStream?.avg_frame_rate) || parseFps(vStream?.r_frame_rate) || 0,
            pixFmt,
            hasAlpha,
            videoCodec: vStream?.codec_name ?? null,
            audioCodec: aStream?.codec_name ?? null,
            hasAudio: Boolean(aStream),
            sampleRate: aStream?.sample_rate ? Number(aStream.sample_rate) : null,
            channels: aStream?.channels ?? null,
            bitRate: json.format?.bit_rate ? Number(json.format.bit_rate) : null,
            colorSpace: vStream?.color_space ?? null,
            fileSizeBytes: stat.size,
            probeEngine: 'ffprobe_8',
          }
        } catch {
          /* fallback para ffmpeg-static parse */
        }
      }
    }

    const ffRes = await runFfmpegResult(['-hide_banner', '-i', resolved], {
      timeoutMs: 25_000,
      allowNonZero: true,
    })
    const combined = `${ffRes.stderr}\n${ffRes.stdout}`
    const parsed = parseFfmpegProbe(combined, resolved)
    const pixMatch = /Video:\s*[^,]+,\s*([a-z0-9_]+)/i.exec(combined)
    const pixFmt = pixMatch?.[1] ?? null
    return {
      filePath: resolved,
      formatName: path.extname(resolved).replace(/^\./, '').toLowerCase() || null,
      durationSec: parsed.duration,
      width: parsed.width,
      height: parsed.height,
      fps: parsed.fps,
      pixFmt,
      hasAlpha: Boolean(pixFmt && /(yuva|rgba|bgra|argb)/i.test(pixFmt)),
      videoCodec: null,
      audioCodec: null,
      hasAudio: parsed.hasAudio,
      sampleRate: null,
      channels: null,
      bitRate: null,
      colorSpace: null,
      fileSizeBytes: stat.size,
      probeEngine: 'ffmpeg_static_parse',
    }
  }

  async execute(
    op: StructuredFfmpegOperation,
    opts: { policy?: CreativeSandboxPolicy; timeoutMs?: number; signal?: AbortSignal } = {},
  ): Promise<{ ok: boolean; outputPath: string; elapsedMs: number; stderrTail: string }> {
    const compiled = buildStructuredFfmpegArgs(op)
    const outPath = compiled.outputPaths[0]!
    fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true })
    const ffmpegBin = resolveFfmpegPath()

    if (opts.policy) {
      const res = await this.sandboxService.runSandboxedWorker({
        command: ffmpegBin,
        args: compiled.args,
        policy: opts.policy,
        inputPaths: compiled.inputPaths,
        outputPaths: compiled.outputPaths,
        label: `FFmpeg Creative · ${op.kind}`,
        category: 'ffmpeg',
        timeoutMs: opts.timeoutMs ?? 180_000,
        signal: opts.signal,
      })
      if (res.blockedReason) {
        throw new Error(`FFMPEG_SANDBOX_BLOCKED: ${res.blockedReason}`)
      }
      if (!res.ok) {
        throw new Error(`FFmpeg ${op.kind} falhou (código ${res.code}): ${res.stderr.slice(-500)}`)
      }
      return {
        ok: true,
        outputPath: path.resolve(outPath),
        elapsedMs: res.elapsedMs,
        stderrTail: res.stderr.slice(-400),
      }
    }

    const startedAt = Date.now()
    const res = await runFfmpegResult(compiled.args, {
      timeoutMs: opts.timeoutMs ?? 180_000,
      label: `FFmpeg Creative · ${op.kind}`,
    })
    return {
      ok: true,
      outputPath: path.resolve(outPath),
      elapsedMs: Date.now() - startedAt,
      stderrTail: res.stderr.slice(-400),
    }
  }
}

export const defaultFfmpegCompositionEngine = new FfmpegCompositionEngine()
