import { useEffect, useState } from 'react'
import { toLocalAtlasMediaUrl } from '../AiStudioMediaPreview'

const SAMPLE_RATE = 8000
const PEAKS = 900
const cache = new Map<string, number[]>()

/**
 * Picos reais do áudio master. Decodifica em 8 kHz mono (suficiente para desenho e leve em memória)
 * e guarda por arquivo. Sem áudio legível devolve `null`: a partitura nunca inventa uma forma de onda.
 */
export function useScoreWaveform(filePath: string | null | undefined): {
  peaks: number[] | null
  status: 'idle' | 'loading' | 'ready' | 'unavailable'
} {
  const [state, setState] = useState<{ path: string | null; peaks: number[] | null; failed: boolean }>({
    path: null,
    peaks: null,
    failed: false,
  })

  useEffect(() => {
    if (!filePath || cache.has(filePath)) return
    const controller = new AbortController()
    let cancelled = false

    void (async () => {
      try {
        const response = await fetch(toLocalAtlasMediaUrl(filePath), { signal: controller.signal })
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        const buffer = await response.arrayBuffer()
        const context = new OfflineAudioContext(1, 1, SAMPLE_RATE)
        const audio = await context.decodeAudioData(buffer)
        if (cancelled) return
        const samples = audio.getChannelData(0)
        const size = Math.max(1, Math.floor(samples.length / PEAKS))
        const peaks: number[] = []
        let loudest = 0.001
        for (let i = 0; i < PEAKS; i += 1) {
          let sum = 0
          const from = i * size
          const to = Math.min(samples.length, from + size)
          for (let j = from; j < to; j += 1) sum += samples[j]! * samples[j]!
          const rms = Math.sqrt(sum / Math.max(1, to - from))
          peaks.push(rms)
          if (rms > loudest) loudest = rms
        }
        const normalized = peaks.map((v) => v / loudest)
        cache.set(filePath, normalized)
        setState({ path: filePath, peaks: normalized, failed: false })
      } catch {
        if (!cancelled) setState({ path: filePath, peaks: null, failed: true })
      }
    })()

    return () => {
      cancelled = true
      controller.abort()
    }
  }, [filePath])

  if (!filePath) return { peaks: null, status: 'idle' }
  const cached = cache.get(filePath)
  if (cached) return { peaks: cached, status: 'ready' }
  if (state.path === filePath && state.failed) return { peaks: null, status: 'unavailable' }
  return { peaks: null, status: 'loading' }
}
