import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync, spawnSync } from 'node:child_process'
import { describe, expect, it, vi } from 'vitest'

vi.mock('../audio/ffmpeg', () => ({ runFfmpegResult: async (args: string[]) => { const r = spawnSync('ffmpeg', args, { encoding: 'utf8' }); return { code: r.status, stdout: r.stdout, stderr: r.stderr } } }))
import { colorFix, videoColorFix } from './showColor'

const base = { luma: 0.4, saturation: 0.3, red: 0.45, blue: 0.35 }
describe('cor do vídeo igual à imagem aprovada', () => {
  it('cor igual ou quase igual não ganha ajuste', () => {
    expect(colorFix(base, base)).toBeNull()
    expect(colorFix(base, { luma: 0.405, saturation: 0.302, red: 0.452, blue: 0.351 })).toBeNull()
  })
  it('vídeo mais escuro clareia; mais lavado ganha cor; mais azul esquenta', () => {
    const dark = colorFix(base, { ...base, luma: 0.34, red: 0.3825, blue: 0.2975 })!
    expect(dark.exposure).toBeGreaterThan(0); expect(dark.exposure).toBeLessThanOrEqual(0.35)
    expect(dark).not.toHaveProperty('temperature')
    expect(colorFix(base, { ...base, saturation: 0.27 })!.saturation).toBeCloseTo(1.11, 2)
    expect(colorFix(base, { ...base, red: 0.42, blue: 0.38 })!.temperature).toBeLessThan(6500)
  })
  it('diferença enorme respeita os limites', () => {
    expect(colorFix(base, { luma: 0.05, saturation: 0.01, red: 0.02, blue: 0.09 })).toEqual({ exposure: 0.35, saturation: 1.15, temperature: 5900 })
  })
  it.skipIf(spawnSync('ffmpeg', ['-version']).status !== 0)('mede o começo do vídeo de verdade', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-cor-'))
    try {
      const make = (color: string, file: string, extra: string[]) => { const f = path.join(dir, file); execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', `color=c=${color}:s=160x90:d=1:r=10`, ...extra, f]); return f }
      const image = make('0x8a6a50', 'a.png', ['-frames:v', '1'])
      expect((await videoColorFix(image, make('0x6a5140', 'v.mp4', ['-pix_fmt', 'yuv420p'])))!.exposure).toBeGreaterThan(0.2)
      expect(await videoColorFix(image, make('0x8a6a50', 'igual.mp4', ['-pix_fmt', 'yuv420p']))).toBeNull()
    } finally { fs.rmSync(dir, { recursive: true, force: true }) }
  })
})
