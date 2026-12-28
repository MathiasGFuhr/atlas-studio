import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { runFfmpeg, runFfmpegResult } from '../audio/ffmpeg'
import { SHOW_BREATH_SECONDS } from '../../../shared/atlasPreview/show'

const RATE = 48_000
/** O público começa a aplaudir quando a última nota ainda soa. */
const APPLAUSE_LEAD = 1.5
const CLAPPERS = 70
const ATTACK = 0.8
const RELEASE = 1.8
const PEAK = 0.5

/** Sorteio com semente: o mesmo show tem sempre o mesmo aplauso. */
function random(seed: number): () => number {
  let a = (seed >>> 0) + 0x6d2b79f5
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Soma de palmas de muita gente, cada uma com ritmo, timbre, distância e lugar próprios, numa sala. */
export function renderApplause(seconds: number, seed: number, sampleRate = RATE): { left: Float32Array<ArrayBuffer>; right: Float32Array<ArrayBuffer> } {
  const length = Math.round(seconds * sampleRate), next = random(seed)
  const dry = [new Float32Array(length), new Float32Array(length)] as const
  for (let person = 0; person < CLAPPERS; person += 1) {
    const rate = 3 + next() * 1.8, tone = 900 + next() * 1300, pan = next(), near = 0.25 + next() ** 2 * 0.75
    const stop = seconds - next() * RELEASE * 0.7
    for (let at = next() * ATTACK; at < stop; at += (1 / rate) * (0.88 + next() * 0.24)) {
      const start = Math.round(at * sampleRate), size = Math.round((0.008 + next() * 0.006) * sampleRate)
      const force = near * (0.7 + next() * 0.3)
      // Ressonador de dois polos: dá à palma o "corpo" da mão em concha.
      const w = (2 * Math.PI * tone * (0.94 + next() * 0.12)) / sampleRate, r = 0.93
      const a1 = 2 * r * Math.cos(w), a2 = -r * r
      let y1 = 0, y2 = 0
      for (let i = 0; i < size * 3 && start + i < length; i += 1) {
        const x = i < size ? (next() * 2 - 1) * Math.exp((-5 * i) / size) : 0
        const y = x + a1 * y1 + a2 * y2
        y2 = y1; y1 = y
        dry[0][start + i]! += y * force * Math.cos((pan * Math.PI) / 2)
        dry[1][start + i]! += y * force * Math.sin((pan * Math.PI) / 2)
      }
    }
  }
  const out = dry.map((channel) => {
    const wet = Float32Array.from(channel)
    for (let tap = 0; tap < 48; tap += 1) {
      const delay = 0.011 + next() * 0.42, gain = 0.32 * Math.exp(-delay * 6) * (next() < 0.5 ? -1 : 1), offset = Math.round(delay * sampleRate)
      for (let i = offset; i < length; i += 1) wet[i]! += channel[i - offset]! * gain
    }
    return wet
  }) as [Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>]
  let max = 0
  for (const channel of out) for (let i = 0; i < length; i += 1) {
    const t = i / sampleRate
    const envelope = Math.min(1, t / ATTACK) * Math.min(1, Math.max(0, (seconds - 0.02 - t) / RELEASE)) ** 1.5
    channel[i]! *= envelope
    max = Math.max(max, Math.abs(channel[i]!))
  }
  for (const channel of out) for (let i = 0; i < length; i += 1) channel[i]! *= PEAK / (max || 1)
  return { left: out[0], right: out[1] }
}

export function writeStereoWav(file: string, { left, right }: { left: Float32Array; right: Float32Array }, sampleRate = RATE): void {
  const data = Buffer.alloc(left.length * 4)
  for (let i = 0; i < left.length; i += 1) {
    data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, left[i]!)) * 32767), i * 4)
    data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, right[i]!)) * 32767), i * 4 + 2)
  }
  const head = Buffer.alloc(44)
  head.write('RIFF', 0); head.writeUInt32LE(36 + data.length, 4); head.write('WAVEfmt ', 8)
  head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(2, 22)
  head.writeUInt32LE(sampleRate, 24); head.writeUInt32LE(sampleRate * 4, 28); head.writeUInt16LE(4, 32); head.writeUInt16LE(16, 34)
  head.write('data', 36); head.writeUInt32LE(data.length, 40)
  fs.writeFileSync(file, Buffer.concat([head, data]))
}

/** A música fica onde estava, no zero: a boca do cantor depende disso. Só o fim ganha o respiro. */
export async function buildSongWithBreath(input: {
  source: string; songDuration: number; applause: boolean; applauseFile?: string; gainDb: number; target: string; seed: number
}): Promise<void> {
  const total = input.songDuration + SHOW_BREATH_SECONDS
  const applauseSeconds = SHOW_BREATH_SECONDS + Math.min(APPLAUSE_LEAD, input.songDuration)
  const temporary = path.join(path.dirname(input.target), `aplauso-${randomUUID()}.wav`)
  fs.mkdirSync(path.dirname(input.target), { recursive: true })
  const format = `aresample=${RATE},aformat=sample_fmts=fltp:channel_layouts=stereo`
  const song = `[0:a]${format},volume=${input.gainDb}dB,apad,atrim=0:${total.toFixed(6)}`
  // Sem `latency`, o limitador atrasaria a música inteira em 5 ms.
  const finish = `alimiter=limit=0.95:level=false:latency=1,atrim=0:${total.toFixed(6)}`
  const output = ['-map', '[out]', '-vn', '-c:a', 'pcm_s16le', '-ar', String(RATE), '-ac', '2', input.target]
  const args = ['-y', '-i', input.source]
  try {
    if (!input.applause) {
      await runFfmpeg([...args, '-filter_complex', `${song},${finish}[out]`, ...output])
      return
    }
    if (!input.applauseFile) writeStereoWav(temporary, renderApplause(applauseSeconds, input.seed))
    const delay = Math.round((total - applauseSeconds) * 1000)
    const crowd = `[1:a]${format},atrim=0:${applauseSeconds.toFixed(6)},${input.applauseFile ? `afade=t=in:d=${ATTACK},afade=t=out:st=${(applauseSeconds - RELEASE).toFixed(3)}:d=${RELEASE},` : ''}adelay=${delay}:all=1[crowd]`
    await runFfmpeg([
      ...args, ...(input.applauseFile ? ['-stream_loop', '-1', '-i', input.applauseFile] : ['-i', temporary]),
      '-filter_complex', `${song}[song];${crowd};[song][crowd]amix=inputs=2:duration=first:normalize=0,${finish}[out]`, ...output,
    ])
  } finally {
    fs.rmSync(temporary, { force: true })
  }
}

/** Volume percebido e pico real da faixa, pela norma usada nas plataformas de vídeo. */
export async function measureLoudness(file: string): Promise<{ lufs: number; truePeak: number }> {
  const { stderr: log } = await runFfmpegResult(['-hide_banner', '-nostats', '-i', file, '-vn', '-af', 'ebur128=peak=true', '-f', 'null', '-'])
  const summary = log.slice(log.lastIndexOf('Summary:'))
  const lufs = Number(/I:\s*(-?[\d.]+)\s*LUFS/.exec(summary)?.[1]), truePeak = Number(/Peak:\s*(-?[\d.]+)\s*dBFS/.exec(summary)?.[1])
  if (!Number.isFinite(lufs) || !Number.isFinite(truePeak)) throw new Error('Não foi possível medir o volume da música.')
  return { lufs, truePeak }
}
