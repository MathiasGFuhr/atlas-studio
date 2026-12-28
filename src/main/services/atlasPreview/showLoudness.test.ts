import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync, spawnSync } from 'node:child_process'
import { expect, it, vi } from 'vitest'

vi.mock('../audio/ffmpeg', () => ({
  runFfmpegResult: async (args: string[]) => { const r = spawnSync('ffmpeg', args, { encoding: 'utf8' }); if (r.status !== 0) throw new Error(r.stderr); return { code: 0, stdout: r.stdout, stderr: r.stderr } },
}))
import { measureLoudness } from './showLoudness'

it.skipIf(spawnSync('ffmpeg', ['-version']).status !== 0)('a música 6 dB mais baixa mede 6 a menos', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-show-volume-'))
  try {
    const tone = (name: string, gain: number) => { const f = path.join(dir, name); execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', `sine=frequency=440:duration=5:sample_rate=48000,volume=${gain}dB`, f]); return f }
    const loud = await measureLoudness(tone('a.wav', 0)), quiet = await measureLoudness(tone('b.wav', -6))
    expect(loud.lufs - quiet.lufs).toBeCloseTo(6, 0)
    expect(loud.truePeak - quiet.truePeak).toBeCloseTo(6, 0)
    await expect(measureLoudness(path.join(dir, 'nada.wav'))).rejects.toThrow()
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})
