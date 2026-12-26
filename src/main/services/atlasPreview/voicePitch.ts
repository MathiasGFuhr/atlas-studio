import type { PreviewVoiceTurn } from '../../../shared/atlasPreview/voices'

const FRAME = 1024
const HOP_SEC = 0.02
/** Amostras espalhadas pelo trecho bastam para a mediana e não prendem o aplicativo. */
const MAX_FRAMES = 60
const MIN_FRAMES = 15
const MIN_HZ = 75
const MAX_HZ = 600

const hann = Float32Array.from({ length: FRAME }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (FRAME - 1)))

function correlation(frame: Float32Array, lag: number): number {
  let sum = 0
  for (let i = 0; i + lag < FRAME; i++) sum += frame[i]! * frame[i + lag]!
  return sum
}
const windowCorrelation = new Map<number, number>()
function windowShare(lag: number): number {
  let share = windowCorrelation.get(lag)
  if (share === undefined) windowCorrelation.set(lag, (share = correlation(hann, lag) / correlation(hann, 0)))
  return share
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b), mid = sorted.length >> 1
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2
}

function framePitch(samples: Float32Array, at: number, rate: number): number | null {
  const frame = new Float32Array(FRAME)
  for (let i = 0; i < FRAME; i++) frame[i] = samples[at + i]! * hann[i]!
  const energy = correlation(frame, 0)
  if (energy < 1e-3) return null
  const from = Math.floor(rate / MAX_HZ), to = Math.min(FRAME >> 1, Math.ceil(rate / MIN_HZ))
  const scores: number[] = []
  for (let lag = from - 1; lag <= to + 1; lag++) scores.push(correlation(frame, lag) / energy / windowShare(lag))
  const peaks = scores.flatMap((score, i) => (i > 0 && i < scores.length - 1 && score >= scores[i - 1]! && score > scores[i + 1]! ? [{ lag: from - 1 + i, score }] : []))
  const best = Math.max(0, ...peaks.map((p) => p.score))
  if (best <= 0.6) return null
  // O primeiro pico forte é a nota; os seguintes são repetições dela.
  return rate / peaks.find((p) => p.score >= best * 0.88)!.lag
}

/** Altura mediana da voz no trecho, em Hz, ou null quando não há voz clara. */
export function medianPitch(samples: Float32Array, rate: number, start: number, end: number): number | null {
  const first = Math.max(0, Math.round(start * rate)), last = Math.min(samples.length, Math.round(end * rate)) - FRAME
  if (last < first) return null
  const hop = Math.max(Math.round(rate * HOP_SEC), Math.ceil((last - first + 1) / MAX_FRAMES))
  const found: number[] = []
  for (let at = first; at <= last; at += hop) {
    const pitch = framePitch(samples, at, rate)
    if (pitch !== null) found.push(pitch)
  }
  return found.length < MIN_FRAMES ? null : median(found)
}

/** Compara cada trecho com a altura habitual das duas vozes. Só opina quando elas são bem diferentes. */
export function flagPitchDoubts(turns: PreviewVoiceTurn[], pitchOf: (turn: PreviewVoiceTurn) => number | null): { turns: PreviewVoiceTurn[]; checked: boolean } {
  const pitches = new Map(turns.map((turn) => [turn.id, turn.voice === 'both' || turn.voice === 'crowd' ? null : pitchOf(turn)]))
  const center = (voice: 'primary' | 'secondary') => {
    const anchors = turns.filter((t) => t.voice === voice && (t.spoken || t.end - t.start >= 4)).flatMap((t) => pitches.get(t.id) ?? [])
    return anchors.length < 2 ? null : median(anchors)
  }
  const primary = center('primary'), secondary = center('secondary')
  if (primary === null || secondary === null) return { turns, checked: false }
  const low = Math.min(primary, secondary), high = Math.max(primary, secondary)
  if (high / low < 1.35) return { turns, checked: false }
  const lowVoice = primary < secondary ? 'primary' : 'secondary'
  return {
    checked: true,
    turns: turns.map((turn) => {
      const pitch = pitches.get(turn.id) ?? null
      if (turn.doubt || turn.voice === 'both' || turn.voice === 'crowd' || pitch === null || turn.end - turn.start < 1) return turn
      // Cantor grave sobe muito no refrão: só estranha quando passa da voz aguda.
      const wrong = turn.voice === lowVoice ? pitch > high * 1.25 : pitch < Math.sqrt(low * high)
      return wrong ? { ...turn, doubt: 'A voz medida parece de outra pessoa.' } : turn
    }),
  }
}
