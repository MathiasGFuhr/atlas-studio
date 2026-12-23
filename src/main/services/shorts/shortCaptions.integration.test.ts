import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { afterAll, describe, expect, it } from 'vitest'
import { centerShortWatermark, SHORT_NAME_WATERMARK_SCALE } from '../../../shared/editor/automaticShorts'
import { buildEditorExportPlan } from '../../../shared/editor/exportPlan'
import { createEmptyTimeline, extractShortTimelineByRange, insertTextClip, makeWatermark } from '../../../shared/editor/timelineOps'
import { buildShortCaptionAss, fitShortCaptions, layoutShortCaption } from '../../../shared/shortCaptions'
import { resolveDefaultDrawtextFontFile, resolveDrawtextFontFiles } from '../editor/editorExport'
import { exportVideoClip } from '../media/ffmpegVideo'
import { ensureShortNameWatermark } from './shortNameWatermark'

const ffmpeg = createRequire(import.meta.url)('ffmpeg-static') as string
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-short-'))
const keep = process.env.ATLAS_SHORT_FRAMES
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }))

const W = 1080, H = 1920
const LYRICS = [
  'Pois quem firmou meus passos nunca deixa de guardar',
  'Amor',
  "Gota d'água: 100% de mim",
  'MESMO QUANDO TUDO MUDOU MINHA MÃE MANTEVE O MESMO MURMÚRIO',
]

/** Retângulo ocupado por pixels claros. */
function bounds(video: string, name: string) {
  if (keep) execFileSync(ffmpeg, ['-y', '-v', 'error', '-ss', '0.5', '-i', video, '-frames:v', '1', path.join(keep, `${name}.png`)])
  const raw = execFileSync(ffmpeg, ['-v', 'error', '-ss', '0.5', '-i', video, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], { maxBuffer: W * H * 2 })
  let left = W, right = 0, top = H, bottom = 0
  for (let i = 0; i < raw.length; i += 1) if (raw[i]! > 200) {
    const x = i % W, y = Math.floor(i / W)
    left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y)
  }
  return { left: left / W, right: right / W, top: top / H, bottom: bottom / H }
}
function expectInsideSafeArea(box: ReturnType<typeof bounds>) {
  expect(box.right).toBeGreaterThan(box.left)
  expect(box.left).toBeGreaterThan(0.07)
  expect(box.right).toBeLessThan(0.93)
  // Abaixo da marca central e acima do título e dos botões do YouTube.
  expect(box.top).toBeGreaterThan(0.54)
  expect(box.bottom).toBeLessThan(0.78)
}

describe('legenda do Short no FFmpeg real', () => {
  it.each(LYRICS.flatMap((text) => ['Segoe UI', 'Verdana'].map((font) => [text, font] as const)))('Editor: "%s" em %s cabe inteira', (text, font) => {
    const horizontal = insertTextClip(createEmptyTimeline('16:9'), 'classic-minimal', { start: 0, duration: 1, exactStart: true, title: text, subtitle: '' }).timeline
    horizontal.clips[0]!.text = { ...horizontal.clips[0]!.text!, yPercent: 90, titleStyle: { fontSizePercent: 3.4, fontFamily: font, color: '#ffffff' } }
    const before = structuredClone(horizontal)
    const short = fitShortCaptions(extractShortTimelineByRange(horizontal, 0, 1)!)
    expect(horizontal).toEqual(before)
    expect(short.clips[0]!.text!.title.replace(/\n/g, ' ')).toBe(text)
    const out = path.join(dir, `e-${LYRICS.indexOf(text)}-${font}.mp4`)
    const plan = buildEditorExportPlan({ timeline: short, assets: {}, width: W, height: H, outputPath: out, defaultFontFile: resolveDefaultDrawtextFontFile(), drawtextFontFiles: resolveDrawtextFontFiles() })
    execFileSync(ffmpeg, ['-y', '-v', 'error', ...plan.inputArgs, '-filter_complex', plan.filterGraph, ...plan.outputArgs], { stdio: ['ignore', 'ignore', 'pipe'] })
    expectInsideSafeArea(bounds(out, `editor-${LYRICS.indexOf(text)}-${font}`))
  }, 60_000)

  it('Estúdio: nome do cantor no centro e legenda abaixo, sem se tocarem', async () => {
    const source = path.join(dir, 'fonte.mp4')
    execFileSync(ffmpeg, ['-y', '-v', 'error', '-f', 'lavfi', '-i', `color=c=0x303030:s=${W}x${H}:d=1.2:r=24`, '-pix_fmt', 'yuv420p', source])
    const mark = await ensureShortNameWatermark('Daniel de Jesus', dir)
    expect((await ensureShortNameWatermark('Daniel de Jesus', dir)).filePath).toBe(mark.filePath)
    const ass = path.join(dir, 'captions.ass')
    fs.writeFileSync(ass, buildShortCaptionAss([{ start: 0, end: 1.2, text: LYRICS[0]! }], { width: W, height: H }), 'utf8')
    const render = (name: string, subtitlePath: string | null, opacity: number) => {
      const outputPath = path.join(dir, `${name}.mp4`)
      return exportVideoClip({ sourcePath: source, outputPath, start: 0, end: 1.2, subtitlePath, hasAudio: false, outputWidth: W, outputHeight: H,
        logo: { enabled: true, imagePath: mark.filePath, position: 'center', x: 0.5, y: 0.5, opacity, scale: SHORT_NAME_WATERMARK_SCALE } }).then(() => bounds(outputPath, name))
    }
    const [caption, name] = [await render('estudio', ass, 0.3), await render('marca', null, 1)]
    expectInsideSafeArea(caption)
    expect((name.left + name.right) / 2).toBeCloseTo(0.5, 1)
    expect((name.top + name.bottom) / 2).toBeCloseTo(0.5, 1)
    expect(name.right - name.left).toBeGreaterThan(0.4)
    expect(name.bottom).toBeLessThan(caption.top)
  }, 60_000)

  it('nome longo vira duas linhas e continua dentro da marca', async () => {
    const mark = await ensureShortNameWatermark("Maria Aparecida d'Ávila Conceição Santos", dir)
    expect(mark.height).toBeGreaterThan(200)
    if (keep) fs.copyFileSync(mark.filePath, path.join(keep, 'nome-longo.png'))
  })
})

describe('regras do Short', () => {
  it('nunca perde palavra, mesmo num texto enorme', () => {
    const text = Array.from({ length: 40 }, (_, i) => `palavra${i}`).join(' ')
    const { lines, fontPx } = layoutShortCaption(text, { width: W, height: H })
    expect(lines.join(' ')).toBe(text)
    expect(lines.length).toBeLessThanOrEqual(3)
    expect(fontPx).toBeGreaterThan(0)
  })
  it('não mexe em título no alto nem em vídeo horizontal', () => {
    const base = insertTextClip(createEmptyTimeline('16:9'), 'classic-minimal', { start: 0, duration: 1, exactStart: true, title: 'Oi' }).timeline
    expect(fitShortCaptions(base)).toBe(base)
    base.clips[0]!.text!.yPercent = 20
    expect(fitShortCaptions({ ...base, aspect: '9:16' }).clips[0]!.text!.yPercent).toBe(20)
  })
  it('texto do centro sai de cima da marca, sem encontrar a legenda', () => {
    const add = (timeline: ReturnType<typeof createEmptyTimeline>, yPercent: number, start: number) => {
      const next = insertTextClip(timeline, 'classic-minimal', { start, duration: 1, exactStart: true, title: `t${yPercent}` }).timeline
      next.clips.at(-1)!.text!.yPercent = yPercent
      return next
    }
    const ys = (timeline: ReturnType<typeof createEmptyTimeline>) => Object.fromEntries(fitShortCaptions(timeline).clips.map((c) => [c.text!.title, c.text!.yPercent]))
    expect(ys(add(createEmptyTimeline('9:16'), 50, 0))).toEqual({ t50: 67 })
    expect(ys(add(add(createEmptyTimeline('9:16'), 90, 0), 50, 0))).toEqual({ t90: 67, t50: 32 })
  })
  it('a marca com o nome usa a largura própria', () => {
    expect(centerShortWatermark(createEmptyTimeline('9:16'), makeWatermark('a'), SHORT_NAME_WATERMARK_SCALE).watermarks[0]).toMatchObject({ corner: 'center', opacity: 0.3, scale: 0.62 })
  })
})
