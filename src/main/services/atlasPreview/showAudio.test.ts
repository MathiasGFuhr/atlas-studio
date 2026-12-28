import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync, spawnSync } from 'node:child_process'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0
vi.mock('../audio/ffmpeg', () => {
  const run = async (args: string[]) => { const r = spawnSync('ffmpeg', args, { encoding: 'utf8' }); if (r.status !== 0) throw new Error(r.stderr); return { code: 0, stdout: r.stdout, stderr: r.stderr } }
  return { runFfmpegResult: run, runFfmpeg: async (args: string[]) => { await run(args) } }
})
import { buildSongWithBreath, measureLoudness, renderApplause } from './showAudio'

const RATE = 48_000
const peak = (v: Float32Array | number[]) => { let m = 0; for (const x of v) m = Math.max(m, Math.abs(x)); return m }

describe('aplauso criado pelo Atlas', () => {
  it('é sempre o mesmo para a mesma semente e muda com outra', () => {
    const a = renderApplause(6.5, 7), b = renderApplause(6.5, 7)
    expect(Buffer.from(a.left.buffer).equals(Buffer.from(b.left.buffer))).toBe(true)
    expect(Buffer.from(renderApplause(6.5, 8).left.buffer).equals(Buffer.from(a.left.buffer))).toBe(false)
  })
  it('tem a duração pedida, pico controlado e termina em silêncio', () => {
    const a = renderApplause(6.5, 7)
    expect(a.left.length).toBe(6.5 * RATE)
    expect(Math.max(peak(a.left), peak(a.right))).toBeCloseTo(0.5, 2)
    expect(peak(a.left.slice(-480))).toBeLessThan(0.02)
  })
})

describe.skipIf(!hasFfmpeg)('música com respiro', () => {
  let dir = '', tone = ''
  const samples = (file: string, from: number, seconds: number) => {
    const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-f', 'f32le', '-ac', '1', '-ar', String(RATE), '-'], { maxBuffer: 64 * 1024 * 1024 })
    const all = new Float32Array(raw.buffer, raw.byteOffset, Math.floor(raw.byteLength / 4))
    return { all, part: all.slice(Math.round(from * RATE), Math.round((from + seconds) * RATE)) }
  }
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-show-audio-')); tone = path.join(dir, 'tom.wav')
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=10:sample_rate=48000', '-ac', '2', tone])
  })
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

  it('a música fica intacta desde o zero e o arquivo ganha 5 segundos', async () => {
    const target = path.join(dir, 'master.wav')
    await buildSongWithBreath({ source: tone, songDuration: 10, applause: true, gainDb: 0, target, seed: 3 })
    const before = samples(tone, 0, 8), after = samples(target, 0, 8)
    expect(Math.abs(after.all.length / RATE - 15)).toBeLessThan(0.02)
    let worst = 0
    for (let i = 0; i < before.part.length; i += 1) worst = Math.max(worst, Math.abs(before.part[i]! - after.part[i]!))
    expect(worst).toBeLessThan(0.01)
    expect(peak(samples(target, 11, 2).part)).toBeGreaterThan(0.05)
  })
  it('sem plateia o respiro é silêncio', async () => {
    const target = path.join(dir, 'silencio.wav')
    await buildSongWithBreath({ source: tone, songDuration: 10, applause: false, gainDb: 0, target, seed: 3 })
    expect(peak(samples(target, 10.1, 4.8).part)).toBe(0)
  })
  it('usa o aplauso da pessoa e o ganho pedido', async () => {
    const own = path.join(dir, 'meu.wav'), target = path.join(dir, 'com-o-meu.wav')
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=900:duration=2:sample_rate=48000', own])
    await buildSongWithBreath({ source: tone, songDuration: 10, applause: true, applauseFile: own, gainDb: -6, target, seed: 3 })
    expect(peak(samples(target, 2, 2).part)).toBeCloseTo(peak(samples(tone, 2, 2).part) * 0.501, 2)
    // Aplauso mais curto que o respiro repete até o fim.
    expect(peak(samples(target, 12.6, .5).part)).toBeGreaterThan(0.02)
    expect(samples(target, 0, 1).all.length / RATE).toBeCloseTo(15, 1)
  })
  it('mede o volume', async () => {
    const { lufs, truePeak } = await measureLoudness(tone)
    expect(lufs).toBeLessThan(-10); expect(lufs).toBeGreaterThan(-30)
    expect(truePeak).toBeLessThan(0)
  })
})
