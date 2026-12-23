export const MIC_SAMPLE_RATE = 16_000
const FRAME_SIZE = 1024

export interface MicFrame {
  samples: Float32Array
  /** Nível RMS de 0 a 1. */
  level: number
  ms: number
}

export interface MicCapture {
  setEnabled: (enabled: boolean) => void
  close: () => void
}

/** Abre o microfone com cancelamento de eco e entrega quadros mono de 16 kHz (64 ms). */
export async function openMicCapture(handlers: {
  onFrame: (frame: MicFrame) => void
  onEnded: () => void
}): Promise<MicCapture> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    throw new Error('O microfone não está disponível neste ambiente.')
  }
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
  })
  let context: AudioContext | null = null
  let closed = false
  const close = () => {
    if (closed) return
    closed = true
    for (const track of stream.getTracks()) {
      track.onended = null
      track.stop()
    }
    void context?.close().catch(() => undefined)
  }
  try {
    context = new AudioContext({ sampleRate: MIC_SAMPLE_RATE })
    await context.resume()
    const source = context.createMediaStreamSource(stream)
    // ScriptProcessor dispensa um módulo separado de worklet, que a CSP e o file:// do app empacotado dificultam.
    const processor = context.createScriptProcessor(FRAME_SIZE, 1, 1)
    processor.onaudioprocess = (event) => {
      if (closed) return
      const samples = new Float32Array(event.inputBuffer.getChannelData(0))
      let sum = 0
      for (const sample of samples) sum += sample * sample
      handlers.onFrame({
        samples,
        level: Math.sqrt(sum / samples.length),
        ms: (samples.length / event.inputBuffer.sampleRate) * 1000,
      })
    }
    source.connect(processor)
    // A saída fica em silêncio; a ligação só mantém o processador ativo.
    processor.connect(context.destination)
    for (const track of stream.getAudioTracks()) {
      track.onended = () => {
        if (!closed) handlers.onEnded()
      }
    }
  } catch (err) {
    close()
    throw err
  }
  return {
    setEnabled: (enabled) => {
      for (const track of stream.getAudioTracks()) track.enabled = enabled
    },
    close,
  }
}
