/**
 * Grade de batidas para a timeline do Editor.
 *
 * O `acousticEngine` avança as batidas com período inteiro em quadros de 32 ms, o que basta para o planejamento, mas
 * desliza ao longo da música. Aqui o corte precisa cair na batida: quadros de 10 ms e rastreamento por programação
 * dinâmica (Ellis, 2007), que acompanha pequenas variações de andamento. Tempos sempre no relógio do arquivo de áudio.
 */

export const BEAT_SAMPLE_RATE = 12_000
const HOP = 120
const HOP_SEC = HOP / BEAT_SAMPLE_RATE
const FFT_SIZE = 512
/** O fluxo atinge o pico quando o ataque entra na metade final da janela de Hann (calibrado em `beatGrid.test.ts`). */
const ONSET_OFFSET_SEC = 0.029
const TIGHTNESS = 100
/** Abaixo disto os ataques não se repetem no andamento encontrado: melhor não mostrar batida do que inventar. */
const MIN_PERIODICITY = 0.15
/** Um som contínuo deixa resíduo numérico abaixo de 0,15; música, mesmo gravada 30 dB mais baixa, passa de 2. */
const MIN_ONSET_SCALE = 1
const MIN_BAR_CONTRAST = 1.15

export type BeatGrid = {
  bpm: number
  beats: number[]
  /** Primeiro tempo de cada compasso; vazio quando a música não deixa claro qual é. */
  downbeats: number[]
}

/** Coeficientes da FFT pré-calculados: a análise roda no processo principal e precisa ser leve. */
function createFft(size: number) {
  const cos = new Float64Array(size / 2)
  const sin = new Float64Array(size / 2)
  for (let i = 0; i < size / 2; i += 1) {
    cos[i] = Math.cos((2 * Math.PI * i) / size)
    sin[i] = -Math.sin((2 * Math.PI * i) / size)
  }
  return (re: Float64Array, im: Float64Array) => {
    for (let i = 1, j = 0; i < size; i += 1) {
      let bit = size >> 1
      while (j & bit) {
        j ^= bit
        bit >>= 1
      }
      j ^= bit
      if (i < j) {
        const swap = re[i]!
        re[i] = re[j]!
        re[j] = swap
      }
    }
    for (let len = 2; len <= size; len <<= 1) {
      const half = len >> 1
      const step = size / len
      for (let i = 0; i < size; i += len) {
        for (let k = 0; k < half; k += 1) {
          const c = cos[k * step]!
          const s = sin[k * step]!
          const a = i + k
          const b = a + half
          const vr = re[b]! * c - im[b]! * s
          const vi = re[b]! * s + im[b]! * c
          re[b] = re[a]! - vr
          im[b] = im[a]! - vi
          re[a]! += vr
          im[a]! += vi
        }
      }
    }
  }
}

type Onsets = { full: Float64Array; low: Float64Array }

async function onsetEnvelopes(pcm: Float32Array, pause: () => Promise<void>): Promise<Onsets> {
  const frames = Math.max(0, Math.floor((pcm.length - FFT_SIZE) / HOP) + 1)
  const full = new Float64Array(frames)
  const low = new Float64Array(frames)
  const window = Float64Array.from({ length: FFT_SIZE }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / FFT_SIZE))
  const bins = FFT_SIZE / 2
  const lowBins = Math.ceil((160 * FFT_SIZE) / BEAT_SAMPLE_RATE)
  const fft = createFft(FFT_SIZE)
  const re = new Float64Array(FFT_SIZE)
  const im = new Float64Array(FFT_SIZE)
  let previous = new Float64Array(bins)
  let current = new Float64Array(bins)
  for (let frame = 0; frame < frames; frame += 1) {
    const at = frame * HOP
    for (let i = 0; i < FFT_SIZE; i += 1) re[i] = pcm[at + i]! * window[i]!
    im.fill(0)
    fft(re, im)
    let sum = 0
    let lowSum = 0
    for (let bin = 1; bin < bins; bin += 1) {
      const value = Math.log1p(10 * Math.hypot(re[bin]!, im[bin]!))
      current[bin] = value
      const rise = value - previous[bin]!
      if (frame > 0 && rise > 0) {
        sum += rise
        if (bin <= lowBins) lowSum += rise
      }
    }
    full[frame] = sum
    low[frame] = lowSum
    ;[previous, current] = [current, previous]
    if (frame % 400 === 399) await pause()
  }
  return { full, low }
}

/** Remove a média local (1 s) para que refrões cheios não abafem os ataques das partes calmas. */
function normalizeOnsets(raw: Float64Array, minScale = 1e-6): Float64Array {
  const n = raw.length
  const prefix = new Float64Array(n + 1)
  for (let i = 0; i < n; i += 1) prefix[i + 1] = prefix[i]! + raw[i]!
  const out = new Float64Array(n)
  let energy = 0
  for (let i = 0; i < n; i += 1) {
    const from = Math.max(0, i - 50)
    const to = Math.min(n, i + 51)
    out[i] = Math.max(0, raw[i]! - (prefix[to]! - prefix[from]!) / (to - from))
    energy += out[i]! ** 2
  }
  const scale = Math.sqrt(energy / Math.max(1, n))
  if (scale < minScale) return new Float64Array(n)
  for (let i = 0; i < n; i += 1) out[i]! /= scale
  return out
}

function estimatePeriod(env: Float64Array): number | null {
  const minLag = Math.round(60 / (200 * HOP_SEC))
  const maxLag = Math.round(60 / (50 * HOP_SEC))
  if (env.length < maxLag * 4) return null
  const scores = new Float64Array(maxLag + 2)
  for (let lag = minLag - 1; lag <= maxLag + 1; lag += 1) {
    let sum = 0
    for (let i = lag; i < env.length; i += 1) sum += env[i]! * env[i - lag]!
    const octaves = Math.log2(60 / (lag * HOP_SEC) / 110)
    scores[lag] = (sum / (env.length - lag)) * Math.exp(-0.5 * (octaves / 0.9) ** 2)
  }
  let best = minLag
  for (let lag = minLag; lag <= maxLag; lag += 1) if (scores[lag]! > scores[best]!) best = lag
  return scores[best]! > 0 ? best : null
}

/** Quanto os ataques se repetem no andamento, de 0 a 1: mediana em janelas de 12 s, para tolerar bandas que aceleram. */
function beatPeriodicity(env: Float64Array, period: number): number {
  const size = Math.min(env.length, 1200)
  const spread = Math.max(1, Math.round(period * 0.06))
  const values: number[] = []
  for (let from = 0; from + size <= env.length; from += size) {
    let mean = 0
    let power = 0
    for (let i = from; i < from + size; i += 1) {
      mean += env[i]! / size
      power += env[i]! ** 2 / size
    }
    const variance = power - mean ** 2
    if (variance < 0.02) continue
    let best = 0
    for (let lag = period - spread; lag <= period + spread; lag += 1) {
      let sum = 0
      for (let i = from + lag; i < from + size; i += 1) sum += (env[i]! - mean) * (env[i - lag]! - mean)
      best = Math.max(best, sum / (size - lag) / variance)
    }
    values.push(best)
  }
  values.sort((x, y) => x - y)
  return values.length ? values[values.length >> 1]! : 0
}

function trackBeats(env: Float64Array, period: number): number[] {
  const n = env.length
  const score = new Float64Array(n)
  const back = new Int32Array(n).fill(-1)
  const near = Math.round(period / 2)
  const far = Math.round(period * 2)
  const penalty = Float64Array.from({ length: far + 1 }, (_, gap) => (gap > 0 ? -TIGHTNESS * Math.log(gap / period) ** 2 : 0))
  for (let i = 0; i < n; i += 1) {
    let best = 0
    for (let gap = near; gap <= far && gap <= i; gap += 1) {
      const value = score[i - gap]! + penalty[gap]!
      if (value > best) {
        best = value
        back[i] = i - gap
      }
    }
    score[i] = env[i]! + best
  }
  let last = Math.max(0, n - far)
  for (let i = last; i < n; i += 1) if (score[i]! > score[last]!) last = i
  const beats: number[] = []
  for (let i = last; i >= 0; i = back[i]!) beats.push(i)
  return beats.reverse()
}

function peakAround(env: Float64Array, frame: number): number {
  return Math.max(env[frame - 1] ?? 0, env[frame] ?? 0, env[frame + 1] ?? 0)
}

/** Compasso de 4 ou 3 tempos, decidido pelos graves; sem destaque claro, não há primeiro tempo confiável. */
function findDownbeats(beats: number[], low: Float64Array): number[] {
  if (beats.length < 16) return []
  const strength = beats.map((frame) => peakAround(low, frame))
  const mean = strength.reduce((a, b) => a + b, 0) / strength.length
  if (mean <= 0) return []
  let best = { contrast: 0, size: 4, phase: 0 }
  for (const size of [4, 3]) {
    for (let phase = 0; phase < size; phase += 1) {
      const values = strength.filter((_, i) => i % size === phase)
      const contrast = values.reduce((a, b) => a + b, 0) / values.length / mean
      // 4/4 é a hipótese padrão: 3/4 só vence com vantagem nítida.
      if (contrast > best.contrast * (size === 3 ? 1.1 : 1)) best = { contrast, size, phase }
    }
  }
  if (best.contrast < MIN_BAR_CONTRAST) return []
  return beats.filter((_, i) => i % best.size === best.phase)
}

/** `pcm`: mono em `BEAT_SAMPLE_RATE`. `pause` devolve o controle ao event loop durante a análise. */
export async function analyzeBeatGrid(pcm: Float32Array, pause: () => Promise<void> = async () => {}): Promise<BeatGrid | null> {
  const onsets = await onsetEnvelopes(pcm, pause)
  const env = normalizeOnsets(onsets.full, MIN_ONSET_SCALE)
  const period = estimatePeriod(env)
  if (period == null) return null
  await pause()
  const tracked = trackBeats(env, period)

  // Introdução e final sem ataques não têm batida audível; a programação dinâmica continuaria a grade no silêncio.
  let first = 0
  let last = tracked.length - 1
  while (first <= last && peakAround(env, tracked[first]!) < 0.5) first += 1
  while (last >= first && peakAround(env, tracked[last]!) < 0.5) last -= 1
  const beats = tracked.slice(first, last + 1)
  if (beats.length < 8) return null

  if (beatPeriodicity(env, period) < MIN_PERIODICITY) return null

  const toSec = (frame: number) => Math.round((frame * HOP_SEC + ONSET_OFFSET_SEC) * 1000) / 1000
  const downbeats = findDownbeats(beats, normalizeOnsets(onsets.low))
  return {
    bpm: Math.round((60 * (beats.length - 1)) / ((beats[beats.length - 1]! - beats[0]!) * HOP_SEC) * 10) / 10,
    beats: beats.map(toSec),
    downbeats: downbeats.map(toSec),
  }
}

export type BeatWindow = { inPointSec: number; durationSec: number; timelineStartSec: number }

/**
 * Tempos fortes na posição da timeline, para a direção da IA. Quando o compasso não ficou claro, usa uma a cada quatro
 * batidas: a densidade é a mesma e todo ponto continua sobre uma batida real, só não se sabe se é a primeira do compasso.
 */
export function strongBeatsOnTimeline(grid: BeatGrid, windows: BeatWindow[]): number[] {
  const strong = grid.downbeats.length ? grid.downbeats : grid.beats.filter((_, i) => i % 4 === 0)
  const times = windows.flatMap((window) =>
    strong
      .filter((time) => time >= window.inPointSec && time <= window.inPointSec + window.durationSec)
      .map((time) => Math.round((time - window.inPointSec + window.timelineStartSec) * 1000) / 1000),
  )
  return [...new Set(times)].sort((a, b) => a - b)
}
