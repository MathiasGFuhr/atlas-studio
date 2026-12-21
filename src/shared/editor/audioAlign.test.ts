import { describe, expect, it } from 'vitest'
import {
  alignAudioSegment,
  alignAudioSegmentByVerifiedPeaks,
  buildEnergyEnvelope,
  bestEnvelopeMatch,
  cutMatchesSegmentAudio,
  refineOffsetNearApprox,
  scaleNumberedSegmentsToMusic,
} from './audioAlign'

function patterned(
  sampleRate: number,
  pattern: Array<{ seconds: number; amp: number; freq?: number }>,
): Int16Array {
  const parts: Int16Array[] = []
  for (const step of pattern) {
    const samples = new Int16Array(Math.round(sampleRate * step.seconds))
    const freq = step.freq ?? 220
    for (let i = 0; i < samples.length; i += 1) {
      samples[i] = Math.round(Math.sin((2 * Math.PI * freq * i) / sampleRate) * step.amp)
    }
    parts.push(samples)
  }
  const total = parts.reduce((sum, part) => sum + part.length, 0)
  const out = new Int16Array(total)
  let offset = 0
  for (const part of parts) {
    out.set(part, offset)
    offset += part.length
  }
  return out
}

describe('audioAlign', () => {
  const sampleRate = 4000

  it('monta envelope com picos por segundo', () => {
    const samples = patterned(sampleRate, [{ seconds: 2, amp: 12000 }])
    const envelope = buildEnergyEnvelope(samples, sampleRate, 20)
    expect(envelope.length).toBeGreaterThanOrEqual(40)
    expect(envelope.length).toBeLessThanOrEqual(41)
  })

  it('acha o trecho pelo mesmo áudio dentro da música', () => {
    const intro = patterned(sampleRate, [
      { seconds: 0.4, amp: 2000 },
      { seconds: 0.4, amp: 14000 },
      { seconds: 0.4, amp: 1000 },
    ])
    const target = patterned(sampleRate, [
      { seconds: 0.25, amp: 16000, freq: 440 },
      { seconds: 0.15, amp: 0 },
      { seconds: 0.25, amp: 9000, freq: 330 },
      { seconds: 0.15, amp: 0 },
    ])
    const outro = patterned(sampleRate, [
      { seconds: 0.5, amp: 5000 },
      { seconds: 0.5, amp: 11000 },
      { seconds: 0.5, amp: 3000 },
    ])
    const merged = new Int16Array(intro.length + target.length + outro.length)
    merged.set(intro, 0)
    merged.set(target, intro.length)
    merged.set(outro, intro.length + target.length)
    const result = alignAudioSegment({
      haystack: merged,
      needle: target,
      sampleRate,
      peaksPerSecond: 20,
      minScore: 0.4,
      minMargin: 0.02,
      minPcmScore: 0.4,
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.offset).toBeGreaterThan(1.1)
    expect(result.offset).toBeLessThan(1.35)
  })

  it('falha quando o trecho não existe na música', () => {
    const song = patterned(sampleRate, [
      { seconds: 1, amp: 8000, freq: 200 },
      { seconds: 1, amp: 2000, freq: 200 },
      { seconds: 1, amp: 12000, freq: 200 },
    ])
    const foreign = patterned(sampleRate, [
      { seconds: 0.2, amp: 16000, freq: 900 },
      { seconds: 0.2, amp: 0 },
      { seconds: 0.2, amp: 16000, freq: 900 },
      { seconds: 0.2, amp: 0 },
    ])
    const result = alignAudioSegment({
      haystack: song,
      needle: foreign,
      sampleRate,
      peaksPerSecond: 20,
      minScore: 0.85,
      minMargin: 0.08,
      minPcmScore: 0.85,
    })
    expect(result.ok).toBe(false)
  })

  it('bestEnvelopeMatch devolve o índice certo e a 2ª pontuação', () => {
    const haystack = new Float64Array([0, 0.1, 0.2, 0.8, 0.9, 0.7, 0.1, 0])
    const needle = new Float64Array([0.8, 0.9, 0.7])
    const match = bestEnvelopeMatch(haystack, needle)
    expect(match?.index).toBe(3)
    expect(match?.score ?? 0).toBeGreaterThan(0.95)
    expect(match?.secondScore ?? 0).toBeGreaterThanOrEqual(0)
  })

  it('cutMatchesSegmentAudio confia no corte só quando a duração bate com o áudio do trecho', () => {
    expect(cutMatchesSegmentAudio({ cutStart: 30, cutEnd: 45, audioDuration: 15.05 })).toBe(true)
    expect(cutMatchesSegmentAudio({ cutStart: 30, cutEnd: 45, audioDuration: 22 })).toBe(false)
    expect(cutMatchesSegmentAudio({ cutStart: 30, cutEnd: 45, audioDuration: null })).toBe(true)
    expect(cutMatchesSegmentAudio({ cutStart: 45, cutEnd: 30, audioDuration: 15 })).toBe(false)
  })

  it('refineOffsetNearApprox corrige um corte deslocado pelo áudio real do trecho', () => {
    const sr = 4000
    const total = sr * 60
    const song = new Int16Array(total)
    let seed = 12345
    const rnd = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0
      return seed / 0xffffffff - 0.5
    }
    for (let i = 0; i < total; i += 1) {
      const t = i / sr
      const env = 0.15 + 0.85 * Math.abs(Math.sin(t * 1.7) * Math.sin(t * 0.43 + 1))
      song[i] = Math.round((rnd() * 2 * 0.6 + Math.sin(2 * Math.PI * 180 * t) * 0.4) * env * 20000)
    }
    const trueStart = 23.37
    const a = Math.round(trueStart * sr)
    const needle = song.slice(a, a + 15 * sr)
    const result = refineOffsetNearApprox({
      haystack: song,
      needle,
      sampleRate: sr,
      approxSeconds: trueStart + 1.4, // corte errado em 1,4 s
      windowSeconds: 3,
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(Math.abs(result.offset - trueStart)).toBeLessThan(0.01)
  })

  it('scaleNumberedSegmentsToMusic remove o padding acumulado', () => {
    const scaled = scaleNumberedSegmentsToMusic({
      musicDuration: 10,
      segments: [
        { scene: 1, path: '1.mp3', duration: 4.2 },
        { scene: 2, path: '2.mp3', duration: 3.2 },
        { scene: 3, path: '3.mp3', duration: 3.2 },
      ],
    })
    expect(scaled).toHaveLength(3)
    expect(scaled[0].start).toBe(0)
    expect(scaled[0].duration + scaled[1].duration + scaled[2].duration).toBeCloseTo(10, 5)
    expect(scaled[2].start + scaled[2].duration).toBeCloseTo(10, 5)
    expect(scaled[0].duration).toBeLessThan(4.2)
  })

  it('não estica o último trecho quando apenas parte da música foi cortada', () => {
    const segments = scaleNumberedSegmentsToMusic({
      musicDuration: 180,
      segments: [{ scene: 1, path: '1.mp3', duration: 4.25 }, { scene: 2, path: '2.mp3', duration: 7.5 }],
    })
    expect(segments.map(({ start, duration }) => ({ start, duration }))).toEqual([
      { start: 0, duration: 4.25 }, { start: 4.25, duration: 7.5 },
    ])
  })

  it('não aceita um envelope de batidas igual quando a forma de onda não corresponde', () => {
    const pattern = [
      { seconds: 0.6, amp: 6000 }, { seconds: 0.7, amp: 15000 },
      { seconds: 0.8, amp: 3000 }, { seconds: 0.5, amp: 11000 },
    ]
    const song = patterned(sampleRate, [
      { seconds: 1, amp: 1000, freq: 200 },
      ...pattern.map(p => ({ ...p, freq: 200 })),
      { seconds: 1, amp: 5000, freq: 200 },
    ])
    const foreign = patterned(sampleRate, pattern.map(p => ({ ...p, freq: 731 })))
    expect(refineOffsetNearApprox({ haystack: song, needle: foreign, sampleRate, approxSeconds: 1, windowSeconds: 0.5 }).ok).toBe(false)
  })

  it('não presume que um áudio da mesma duração é a música original', () => {
    const song = patterned(sampleRate, [{ seconds: 2, amp: 10000, freq: 200 }])
    const foreign = patterned(sampleRate, [{ seconds: 2, amp: 10000, freq: 731 }])
    expect(alignAudioSegment({ haystack: song, needle: foreign, sampleRate }).ok).toBe(false)
    expect(alignAudioSegment({ haystack: song, needle: song, sampleRate })).toEqual({ ok: true, offset: 0, score: 1 })
  })
})


describe('busca global por candidatos comprovados', () => {
  it('acha um ponto distante e rejeita duas ocorrências reais iguais', () => {
    const rate = 4000
    const song = new Int16Array(rate * 16)
    let seed = 412589
    for (let i = 0; i < song.length; i++) {
      seed = (seed * 1664525 + 1013904223) >>> 0
      const t = i / rate
      song[i] = Math.round((seed / 0xffffffff - 0.5) * 30000 * (0.15 + 0.85 * Math.abs(Math.sin(t * 2.1) * Math.sin(t * 0.7 + 1))))
    }
    const needle = song.slice(7 * rate, 9 * rate)
    const found = alignAudioSegmentByVerifiedPeaks({ haystack: song, needle, sampleRate: rate })
    expect(found.ok).toBe(true)
    if (found.ok) expect(found.offset).toBeCloseTo(7, 2)
    song.set(needle, 2 * rate)
    expect(alignAudioSegmentByVerifiedPeaks({ haystack: song, needle, sampleRate: rate }).ok).toBe(false)
  })

  it('alinha áudio com fase invertida, ruído de ambiente e deslocamento de fase (como vídeos do Dreamina/AAC)', () => {
    const rate = 8000
    const seconds = 40
    const song = new Int16Array(rate * seconds)
    // Música rica com melodia, acordes e batida variável em múltiplas bandas
    for (let i = 0; i < song.length; i++) {
      const t = i / rate
      const beat = Math.exp(-((t % 0.5) * 9))
      const chordFreq = 180 + 70 * Math.floor((t / 2.5) % 5)
      const melodyFreq = 520 + 280 * Math.sin(t * 0.85) + 120 * Math.cos(t * 2.1)
      const hiFreq = 1800 + 600 * Math.sin(t * 1.4)
      const v =
        beat * Math.sin(2 * Math.PI * 110 * t) * 0.45 +
        Math.sin(2 * Math.PI * chordFreq * t) * (0.25 + 0.15 * Math.sin(t * 3.1)) +
        Math.sin(2 * Math.PI * melodyFreq * t) * (0.25 + 0.2 * Math.max(0, Math.sin(t * 1.7))) +
        Math.sin(2 * Math.PI * hiFreq * t) * (0.12 * beat)
      song[i] = Math.max(-32000, Math.min(32000, Math.round(v * 20000)))
    }

    // Cria versão alterada em 17.45s (9s): fase invertida + filtro passa-alta leve + ruído ambiente (PCM ~ 0!)
    const trueStart = 17.45
    const clipSec = 9
    const startSample = Math.round(trueStart * rate)
    const needle = new Int16Array(clipSec * rate)
    let seed = 987654
    let prev = 0
    for (let i = 0; i < needle.length; i++) {
      seed = (seed * 1664525 + 1013904223) >>> 0
      const noise = (seed / 0xffffffff - 0.5) * 2800
      const raw = -song[startSample + i] // polaridade invertida!
      const hp = raw - 0.65 * prev // altera fase e EQ!
      prev = raw
      needle[i] = Math.max(-32000, Math.min(32000, Math.round(hp * 0.75 + noise)))
    }

    const found = alignAudioSegmentByVerifiedPeaks({ haystack: song, needle, sampleRate: rate })
    expect(found.ok).toBe(true)
    if (found.ok) {
      expect(Math.abs(found.offset - trueStart)).toBeLessThan(0.012)
    }
  })

  it('trava ataques em < 15 ms mesmo quando a fase da onda é completamente re-sintetizada (vocoder neural Dreamina/LTX)', () => {
    const rate = 8000
    const seconds = 32
    const song = new Int16Array(rate * seconds)
    // Padrão musical rico com ataques percussivos bem definidos e harmonia variável
    for (let i = 0; i < song.length; i++) {
      const t = i / rate
      const kick = Math.exp(-((t % 0.5) * 18))
      const snare = t % 1.0 >= 0.25 ? Math.exp(-(((t - 0.25) % 1.0) * 24)) : 0
      const chord = 190 + 65 * Math.floor((t / 2) % 5)
      const lead = 500 + 260 * Math.sin(t * 0.95)
      const val =
        kick * Math.sin(2 * Math.PI * 110 * t) * 0.45 +
        snare * Math.sin(2 * Math.PI * 1450 * t) * 0.35 +
        Math.sin(2 * Math.PI * chord * t) * 0.25 +
        Math.sin(2 * Math.PI * lead * t) * (0.2 + 0.15 * Math.sin(t * 2.2))
      song[i] = Math.max(-32000, Math.min(32000, Math.round(val * 20000)))
    }

    // Re-sintetiza o trecho em 12.634s (8s) com fases completamente aleatórias por portadora
    // (PCM = 0 e GCC-PHAT = 0 — testa diretamente o refino Onset Flux 500 Hz / 2 ms!)
    const trueStart = 12.634
    const clipSec = 8
    const needle = new Int16Array(clipSec * rate)
    for (let i = 0; i < needle.length; i++) {
      const t = trueStart + i / rate
      const kick = Math.exp(-((t % 0.5) * 18))
      const snare = t % 1.0 >= 0.25 ? Math.exp(-(((t - 0.25) % 1.0) * 24)) : 0
      const chord = 190 + 65 * Math.floor((t / 2) % 5)
      const lead = 500 + 260 * Math.sin(t * 0.95)
      // Fases deslocadas aleatoriamente + leve desvio de afinação (sem coerência de fase com `song`)
      const val =
        kick * Math.sin(2 * Math.PI * 113 * t + 1.9) * 0.45 +
        snare * Math.sin(2 * Math.PI * 1485 * t + 4.1) * 0.35 +
        Math.sin(2 * Math.PI * (chord + 4) * t + 2.7) * 0.25 +
        Math.sin(2 * Math.PI * (lead + 7) * t + 0.8) * (0.2 + 0.15 * Math.sin(t * 2.2))
      needle[i] = Math.max(-32000, Math.min(32000, Math.round(val * 19000)))
    }

    const found = alignAudioSegmentByVerifiedPeaks({ haystack: song, needle, sampleRate: rate })
    expect(found.ok).toBe(true)
    if (found.ok) {
      expect(Math.abs(found.offset - trueStart)).toBeLessThan(0.015)
    }
  })

  it('rejeita áudio de música diferente mesmo no modo espectral', () => {
    const rate = 8000
    const song = new Int16Array(rate * 30)
    const other = new Int16Array(rate * 8)
    let seedA = 111
    let seedB = 999999
    for (let i = 0; i < song.length; i++) {
      seedA = (seedA * 1664525 + 1013904223) >>> 0
      const t = i / rate
      song[i] = Math.round(
        (Math.sin(2 * Math.PI * (220 + 90 * Math.sin(t * 1.1)) * t) * 0.6 + (seedA / 0xffffffff - 0.5) * 0.4) *
          18000,
      )
    }
    for (let i = 0; i < other.length; i++) {
      seedB = (seedB * 1664525 + 1013904223) >>> 0
      const t = i / rate
      other[i] = Math.round(
        (Math.sin(2 * Math.PI * (610 + 180 * Math.cos(t * 2.9)) * t) * 0.6 + (seedB / 0xffffffff - 0.5) * 0.4) *
          18000,
      )
    }
    const found = alignAudioSegmentByVerifiedPeaks({ haystack: song, needle: other, sampleRate: rate })
    expect(found.ok).toBe(false)
  })
})
