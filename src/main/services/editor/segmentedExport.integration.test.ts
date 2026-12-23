import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { buildEditorExportPlan } from '../../../shared/editor/exportPlan'
import { createEmptyTimeline, insertTextClip } from '../../../shared/editor/timelineOps'
import type { EditorClip, EditorTimeline } from '../../../shared/editor/types'
import { exportInParts, exportNeedsParts, ffmpegArgsForPlan, planVideoParts } from './segmentedExport'

const ffmpeg = createRequire(import.meta.url)('ffmpeg-static') as string
vi.mock('../../paths', () => ({ getUserDataPath: () => os.tmpdir(), getMainDir: () => process.cwd() }))

let dir = ''
let source = ''
const looks = ['heart', 'slide-left', 'fade', 'glitch-displace', 'chessboard', 'flash-fade']

function timelineOf(count: number, seconds: number, withText = true): EditorTimeline {
  let timeline = createEmptyTimeline('16:9')
  timeline.fps = 24
  if (withText) timeline = insertTextClip(timeline, 'classic-bold', { start: seconds * 1.5, duration: seconds * 3, exactStart: true, title: 'Letra' }).timeline
  const track = timeline.tracks.find((item) => item.kind === 'video')!
  const clips = Array.from({ length: count }, (_, i): EditorClip => ({
    id: `c${i}`, assetId: 'a', trackId: track.id, start: i * seconds, inPoint: i % 5, outPoint: (i % 5) + seconds, sourceDuration: 8,
    volume: 1, muted: false, fit: 'cover', scale: 1, opacity: 1, fadeIn: 0, fadeOut: 0, effects: [],
    animation: { inId: null, outId: null, comboId: null, inDuration: 0, outDuration: 0 }, role: 'media', effectId: null, text: null,
    transitionOut: i % 2 === 0 ? { id: looks[(i / 2) % looks.length]!, duration: 0.4 } : null,
  } as EditorClip))
  return { ...timeline, clips: [...timeline.clips, ...clips] }
}

const planFor = (timeline: EditorTimeline, name: string) => ({
  timeline, assets: { a: { path: source, kind: 'video' as const, hasAudio: true } }, width: 320, height: 180, outputPath: path.join(dir, name),
  defaultFontFile: 'C:/Windows/Fonts/arial.ttf',
})
const frames = (file: string) => Number(/frame=\s*(\d+)/g[Symbol.matchAll](spawnSync(ffmpeg, ['-i', file, '-map', '0:v', '-f', 'null', '-'], { encoding: 'utf8' }).stderr).toArray().at(-1)?.[1])

describe('exportação em partes no FFmpeg real', () => {
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-partes-'))
    source = path.join(dir, 'fonte.mp4')
    execFileSync(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=24:d=8', '-f', 'lavfi', '-i', 'sine=f=440:d=8', '-g', '12', '-shortest', source])
  })
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }))

  it('sai igual à exportação inteira, quadro a quadro', async () => {
    const timeline = timelineOf(12, 1.25)
    expect(planVideoParts(timeline, 4)).toHaveLength(4)
    const whole = planFor(timeline, 'inteiro.mp4')
    execFileSync(ffmpeg, ffmpegArgsForPlan(buildEditorExportPlan(whole), dir), { stdio: 'pipe' })
    const parts = planFor(timeline, 'partes.mp4')
    await exportInParts({ plan: parts, workDir: dir, clipsPerPart: 4, onProgress: () => undefined })
    expect(frames(parts.outputPath)).toBe(360)
    expect(frames(whole.outputPath)).toBe(360)
    const log = path.join(dir, 'psnr.txt').replace(/\\/g, '/').replace(':', '\\:')
    execFileSync(ffmpeg, ['-v', 'error', '-i', whole.outputPath, '-i', parts.outputPath, '-lavfi', `[0:v]settb=1/24,setpts=N[a];[1:v]settb=1/24,setpts=N[b];[a][b]psnr=stats_file='${log}'`, '-f', 'null', '-'])
    const psnr = fs.readFileSync(path.join(dir, 'psnr.txt'), 'utf8').trim().split('\n').map((line) => Number(/psnr_avg:(\S+)/.exec(line)?.[1] ?? 0))
    const low = psnr.map((value, i) => [i, value]).filter(([, value]) => value! < 24)
    expect(low).toEqual([])
  }, 90_000)

  it('exporta 300 cenas, que antes estouravam o limite do Windows', async () => {
    const long = path.join(dir, `${'pasta com nome comprido '.repeat(5)}.mp4`)
    fs.copyFileSync(source, long)
    const input = { ...planFor(timelineOf(300, 0.5, false), 'longo.mp4'), assets: { a: { path: long, kind: 'video' as const, hasAudio: true } } }
    const plan = buildEditorExportPlan(input)
    expect(exportNeedsParts(plan)).toBe(true)
    expect(plan.inputArgs.join(' ').length).toBeGreaterThan(32_767)
    await exportInParts({ plan: input, workDir: dir, onProgress: () => undefined })
    expect(frames(input.outputPath)).toBe(3600)
  }, 170_000)
})
