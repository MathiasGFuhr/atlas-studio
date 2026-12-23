import { useCallback, useEffect, useRef, useState } from 'react'
import {
  VOICE_MAX_DURATION_SEC,
  type VoiceTranscribeResult,
} from '@shared/voice/voiceInput'
import { getAtlasApi } from '../lib/api'
import { stopActiveVoiceConversation } from '../lib/voice/activeConversation'
import { friendlyMicError } from '../lib/voice/micErrors'

export type VoiceRecorderStatus = 'idle' | 'requesting' | 'recording' | 'transcribing'

const BAR_COUNT = 10
const IDLE_BARS = Array.from({ length: BAR_COUNT }, () => 0.14)

function pickSupportedMimeType(): string {
  if (typeof MediaRecorder === 'undefined') return ''
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/ogg;codecs=opus',
    'audio/mp4',
  ]
  for (const mime of candidates) {
    try {
      if (MediaRecorder.isTypeSupported(mime)) return mime
    } catch {
      /* ignora */
    }
  }
  return ''
}

export interface UseVoiceRecorderOptions {
  language?: string | null
  persistAudio?: boolean
}

export function useVoiceRecorder(options: UseVoiceRecorderOptions = {}) {
  const { language = 'pt', persistAudio = true } = options
  const [status, setStatus] = useState<VoiceRecorderStatus>('idle')
  const [elapsedSec, setElapsedSec] = useState(0)
  const [levels, setLevels] = useState<number[]>(IDLE_BARS)
  const [error, setError] = useState<string | null>(null)

  const streamRef = useRef<MediaStream | null>(null)
  const recorderRef = useRef<MediaRecorder | null>(null)
  const chunksRef = useRef<Blob[]>([])
  const audioCtxRef = useRef<AudioContext | null>(null)
  const analyserRef = useRef<AnalyserNode | null>(null)
  const rafRef = useRef<number | null>(null)
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const startedAtRef = useRef<number>(0)
  const stoppedAtRef = useRef<number | null>(null)
  const mimeRef = useRef<string>('audio/webm')
  const statusRef = useRef<VoiceRecorderStatus>('idle')
  const mountedRef = useRef(true)

  statusRef.current = status

  const cleanupMedia = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current)
      rafRef.current = null
    }
    if (timerRef.current !== null) {
      clearInterval(timerRef.current)
      timerRef.current = null
    }
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => undefined)
      audioCtxRef.current = null
      analyserRef.current = null
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        try {
          track.stop()
        } catch {
          /* já encerrado */
        }
      }
      streamRef.current = null
    }
    recorderRef.current = null
    if (mountedRef.current) {
      setLevels(IDLE_BARS)
    }
  }, [])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      const rec = recorderRef.current
      if (rec && rec.state !== 'inactive') {
        try {
          rec.ondataavailable = null
          rec.onstop = null
          rec.stop()
        } catch {
          /* ignora */
        }
      }
      cleanupMedia()
    }
  }, [cleanupMedia])

  const clearError = useCallback(() => setError(null), [])

  const cancelRecording = useCallback(() => {
    const rec = recorderRef.current
    if (rec && rec.state !== 'inactive') {
      rec.ondataavailable = null
      rec.onstop = null
      try {
        rec.stop()
      } catch {
        /* ignora */
      }
    }
    chunksRef.current = []
    cleanupMedia()
    statusRef.current = 'idle'
    if (mountedRef.current) {
      setElapsedSec(0)
      setStatus('idle')
      setError(null)
    }
  }, [cleanupMedia])

  const stopAndTranscribe = useCallback(async (): Promise<VoiceTranscribeResult | null> => {
    const rec = recorderRef.current
    if (!rec || statusRef.current !== 'recording') return null

    const recordedDuration = Math.max(0, ((stoppedAtRef.current ?? Date.now()) - startedAtRef.current) / 1000)

    const blob = await new Promise<Blob | null>((resolve) => {
      const finalize = () => {
        const mime = rec.mimeType || mimeRef.current || 'audio/webm'
        const merged = chunksRef.current.length > 0 ? new Blob(chunksRef.current, { type: mime }) : null
        chunksRef.current = []
        resolve(merged)
      }
      if (rec.state === 'inactive') {
        finalize()
        return
      }
      rec.onstop = finalize
      try {
        rec.requestData()
      } catch {
        /* nem todos os codecs precisam de requestData antes de stop */
      }
      try {
        rec.stop()
      } catch {
        finalize()
      }
    })

    cleanupMedia()

    if (!mountedRef.current) return null

    if (!blob || blob.size < 100 || recordedDuration < 0.35) {
      statusRef.current = 'idle'
      setStatus('idle')
      setElapsedSec(0)
      setError('Áudio muito curto. Fale por pelo menos 1 segundo e tente novamente.')
      return null
    }

    statusRef.current = 'transcribing'
    setStatus('transcribing')
    setError(null)

    try {
      const arrayBuf = await blob.arrayBuffer()
      const audioBytes = new Uint8Array(arrayBuf)
      const result = await getAtlasApi().voice.transcribe({
        audioBytes,
        mimeType: blob.type || mimeRef.current || 'audio/webm',
        durationSec: Math.round(recordedDuration * 100) / 100,
        language,
        persistAudio,
      })
      if (!mountedRef.current) return null
      statusRef.current = 'idle'
      setStatus('idle')
      setElapsedSec(0)
      return result
    } catch (err) {
      if (!mountedRef.current) return null
      statusRef.current = 'idle'
      setStatus('idle')
      setElapsedSec(0)
      setError(friendlyMicError(err))
      return null
    }
  }, [cleanupMedia, language, persistAudio])

  const startRecording = useCallback(async (): Promise<boolean> => {
    if (statusRef.current !== 'idle') return false
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setError('Gravação de áudio pelo microfone não está disponível neste ambiente.')
      return false
    }

    stopActiveVoiceConversation()
    setError(null)
    statusRef.current = 'requesting'
    setStatus('requesting')
    setElapsedSec(0)
    chunksRef.current = []

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      })

      if (!mountedRef.current || (statusRef.current as VoiceRecorderStatus) !== 'requesting') {
        for (const t of stream.getTracks()) t.stop()
        return false
      }

      streamRef.current = stream
      const mimeType = pickSupportedMimeType()
      mimeRef.current = mimeType || 'audio/webm'

      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream)
      recorderRef.current = recorder
      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) {
          chunksRef.current.push(event.data)
        }
      }

      // Medidor leve de nível sonoro em tempo real
      try {
        const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
        if (AudioCtx) {
          const ctx = new AudioCtx()
          const source = ctx.createMediaStreamSource(stream)
          const analyser = ctx.createAnalyser()
          analyser.fftSize = 64
          analyser.smoothingTimeConstant = 0.72
          source.connect(analyser)
          audioCtxRef.current = ctx
          analyserRef.current = analyser

          const freqData = new Uint8Array(analyser.frequencyBinCount)
          let lastPaint = 0
          const tick = (now: number) => {
            if (!analyserRef.current || statusRef.current !== 'recording') return
            if (now - lastPaint >= 55) {
              lastPaint = now
              analyserRef.current.getByteFrequencyData(freqData)
              const nextBars: number[] = []
              const span = Math.max(1, Math.floor(Math.min(freqData.length, 24) / BAR_COUNT))
              for (let i = 0; i < BAR_COUNT; i += 1) {
                let sum = 0
                for (let j = 0; j < span; j += 1) {
                  sum += freqData[Math.min(freqData.length - 1, i * span + j)] ?? 0
                }
                const avg = sum / (span * 255)
                nextBars.push(Math.max(0.14, Math.min(1, avg * 1.65)))
              }
              setLevels(nextBars)
            }
            rafRef.current = requestAnimationFrame(tick)
          }
          rafRef.current = requestAnimationFrame(tick)
        }
      } catch {
        /* fallback visual silencioso caso AudioContext falhe */
      }

      startedAtRef.current = Date.now()
      stoppedAtRef.current = null
      recorder.start(250)
      statusRef.current = 'recording'
      setStatus('recording')

      timerRef.current = setInterval(() => {
        const sec = (Date.now() - startedAtRef.current) / 1000
        if (!mountedRef.current) return
        setElapsedSec(sec)
        if (sec >= VOICE_MAX_DURATION_SEC && statusRef.current === 'recording') {
          if (timerRef.current) {
            clearInterval(timerRef.current)
            timerRef.current = null
          }
          // No limite a gravação para e o microfone é liberado; o áudio fica pronto para transcrever ou enviar.
          stoppedAtRef.current = Date.now()
          setElapsedSec(VOICE_MAX_DURATION_SEC)
          setLevels(IDLE_BARS)
          if (recorder.state !== 'inactive') recorder.stop()
          for (const track of stream.getTracks()) track.stop()
        }
      }, 250)

      return true
    } catch (err) {
      cleanupMedia()
      statusRef.current = 'idle'
      if (mountedRef.current) {
        setStatus('idle')
        setElapsedSec(0)
        setError(friendlyMicError(err))
      }
      return false
    }
  }, [cleanupMedia])

  return {
    status,
    isActive: status !== 'idle',
    isRecording: status === 'recording',
    isTranscribing: status === 'transcribing',
    elapsedSec,
    levels,
    error,
    clearError,
    startRecording,
    cancelRecording,
    stopAndTranscribe,
  }
}
