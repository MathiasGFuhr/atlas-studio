import { describe, expect, it, vi } from 'vitest'
import { VOICE_NO_SPEECH_MESSAGE, type VoiceTranscribeResult } from '@shared/voice/voiceInput'
import type { MicFrame } from './micCapture'
import type { SpeechOutcome } from './speechOutput'
import { VoiceConversationController, type VoiceConversationReply } from './VoiceConversationController'

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

function setup() {
  const mics: Array<{ frame: (f: MicFrame) => void; ended: () => void; enabled: boolean; closed: boolean }> = []
  const spoken: string[] = []
  let endSpeech: ((outcome: SpeechOutcome) => void) | null = null
  const transcribe = vi.fn(async (): Promise<VoiceTranscribeResult> => ({
    text: 'Troca a cena 3', language: 'pt', durationSec: 1, audioPath: 'C:/v/voice-1.wav',
    mimeType: 'audio/wav', modelUsed: 'small', deviceUsed: 'cpu', elapsedMs: 1,
  }))
  const send = vi.fn(async (): Promise<VoiceConversationReply> => ({ text: '**Troquei** a cena.' }))
  const deps = {
    status: vi.fn(async () => ({
      ready: true, pythonAvailable: true, fasterWhisperAvailable: true, cachedModels: [], recommendedModel: 'small',
      detail: null as string | null,
    })),
    transcribe,
    deleteClip: vi.fn(async () => true),
    send,
    approvalPending: vi.fn(() => false),
    openMic: vi.fn(async (h: { onFrame: (f: MicFrame) => void; onEnded: () => void }) => {
      const mic = { frame: h.onFrame, ended: h.onEnded, enabled: true, closed: false }
      mics.push(mic)
      return { setEnabled: (v: boolean) => { mic.enabled = v }, close: () => { mic.closed = true } }
    }),
    speech: {
      speak: (text: string) => {
        spoken.push(text)
        return new Promise<SpeechOutcome>((resolve) => { endSpeech = resolve })
      },
      cancel: vi.fn(() => { endSpeech?.('cancelled'); endSpeech = null }),
    },
  }
  const controller = new VoiceConversationController(deps)
  const feed = (level: number, ms: number) => {
    for (let t = 0; t < ms; t += 64) mics.at(-1)!.frame({ samples: new Float32Array(1024), level, ms: 64 })
  }
  const say = async () => {
    feed(0.004, 640)
    feed(0.12, 960)
    feed(0.004, 1400)
    await flush()
  }
  return { controller, deps, mics, spoken, feed, say, phase: () => controller.getState().phase, finishSpeech: async (o: SpeechOutcome = 'done') => { endSpeech?.(o); await flush() } }
}

describe('VoiceConversationController', () => {
  it('ouve, transcreve, envia à IA do chat, lê a resposta e volta a ouvir com o mesmo microfone', async () => {
    const t = setup()
    await t.controller.start()
    expect(t.phase()).toBe('listening')
    await t.say()
    expect(t.deps.send).toHaveBeenCalledWith('Troca a cena 3', { path: 'C:/v/voice-1.wav', durationSec: 1, mimeType: 'audio/wav' })
    expect(t.phase()).toBe('speaking')
    expect(t.spoken).toEqual(['Troquei a cena.'])
    await t.finishSpeech()
    expect(t.phase()).toBe('listening')
    await t.say()
    expect(t.deps.send).toHaveBeenCalledTimes(2)
    expect(t.mics).toHaveLength(1)
  })

  it('não transcreve o que o microfone capta enquanto a IA fala', async () => {
    const t = setup()
    await t.controller.start()
    await t.say()
    t.feed(0.08, 5000)
    await t.finishSpeech()
    t.feed(0.08, 192)
    t.feed(0.004, 2000)
    await flush()
    expect(t.deps.transcribe).toHaveBeenCalledTimes(1)
  })

  it('falar por cima interrompe a IA e a nova fala é enviada', async () => {
    const t = setup()
    await t.controller.start()
    await t.say()
    t.feed(0.01, 1280)
    t.feed(0.2, 640)
    expect(t.phase()).toBe('listening')
    expect(t.deps.speech.cancel).toHaveBeenCalled()
    t.feed(0.004, 1400)
    await flush()
    expect(t.deps.send).toHaveBeenCalledTimes(2)
  })

  it('descarta a transcrição quando ela é só o eco da resposta', async () => {
    const t = setup()
    t.deps.send.mockResolvedValue({ text: 'Criei uma cena de plateia no refrão.' })
    await t.controller.start()
    await t.say()
    t.feed(0.01, 1280)
    t.deps.transcribe.mockResolvedValueOnce({ ...(await t.deps.transcribe()), text: 'cena de plateia no refrão' })
    t.feed(0.2, 640)
    t.feed(0.004, 1400)
    await flush()
    expect(t.deps.send).toHaveBeenCalledTimes(1)
    expect(t.deps.deleteClip).toHaveBeenCalledTimes(1)
    expect(t.phase()).toBe('listening')
  })

  it('botão interrompe a leitura e volta a ouvir', async () => {
    const t = setup()
    await t.controller.start()
    await t.say()
    t.controller.interrupt()
    await flush()
    expect(t.phase()).toBe('listening')
  })

  it('um "sim" falado não chega à IA quando há confirmação por clique', async () => {
    const t = setup()
    t.deps.approvalPending.mockReturnValue(true)
    t.deps.transcribe.mockResolvedValueOnce({ ...(await t.deps.transcribe()), text: 'Sim, pode gerar.' })
    await t.controller.start()
    await t.say()
    expect(t.deps.send).not.toHaveBeenCalled()
    expect(t.spoken[0]).toContain('não aprovo por voz')
    expect(t.deps.deleteClip).toHaveBeenCalled()
    await t.finishSpeech()
    await t.say()
    expect(t.deps.send).toHaveBeenCalledTimes(1)
  })

  it('encerrar solta o microfone e descarta a resposta que chega depois', async () => {
    const t = setup()
    let answer: (r: VoiceConversationReply) => void = () => undefined
    t.deps.send.mockImplementation(() => new Promise((resolve) => { answer = resolve }))
    await t.controller.start()
    await t.say()
    expect(t.phase()).toBe('thinking')
    t.controller.stop()
    expect(t.mics[0]!.closed).toBe(true)
    answer({ text: 'Tarde demais' })
    await flush()
    expect(t.phase()).toBe('off')
    expect(t.spoken).toEqual([])
  })

  it('encerrar enquanto o Windows abre o microfone não deixa o microfone aberto', async () => {
    const t = setup()
    const starting = t.controller.start()
    await Promise.resolve()
    t.controller.stop()
    await starting
    expect(t.phase()).toBe('off')
    expect(t.mics.every((mic) => mic.closed)).toBe(true)
  })

  it('silenciado não escuta; ao ativar, começa do zero', async () => {
    const t = setup()
    await t.controller.start()
    t.feed(0.12, 640)
    t.controller.setMuted(true)
    expect(t.mics[0]!.enabled).toBe(false)
    await t.say()
    expect(t.deps.transcribe).not.toHaveBeenCalled()
    t.controller.setMuted(false)
    await t.say()
    expect(t.deps.transcribe).toHaveBeenCalledTimes(1)
  })

  it('falha de envio solta o microfone e tentar de novo reenvia a mesma fala', async () => {
    const t = setup()
    t.deps.send.mockRejectedValueOnce(new Error("Error invoking remote method 'x': Error: Sem conexão"))
    await t.controller.start()
    await t.say()
    expect(t.controller.getState()).toMatchObject({ phase: 'error', error: 'Sem conexão' })
    expect(t.mics[0]!.closed).toBe(true)
    void t.controller.retry()
    await flush()
    expect(t.deps.transcribe).toHaveBeenCalledTimes(1)
    expect(t.deps.send).toHaveBeenLastCalledWith('Troca a cena 3', expect.anything())
  })

  it('silêncio não vira erro; motor ausente e microfone desconectado viram', async () => {
    const t = setup()
    t.deps.transcribe.mockRejectedValueOnce(new Error(VOICE_NO_SPEECH_MESSAGE))
    await t.controller.start()
    await t.say()
    expect(t.controller.getState()).toMatchObject({ phase: 'listening', notice: 'Não entendi. Pode repetir?' })
    t.mics[0]!.ended()
    expect(t.phase()).toBe('error')
    t.deps.status.mockResolvedValueOnce({ ...(await t.deps.status()), ready: false, detail: 'Prepare o motor' })
    await t.controller.start()
    expect(t.controller.getState().error).toBe('Prepare o motor')
    expect(t.mics).toHaveLength(1)
  })

  it('sem voz instalada, avisa e continua ouvindo', async () => {
    const t = setup()
    await t.controller.start()
    await t.say()
    await t.finishSpeech('failed')
    expect(t.controller.getState()).toMatchObject({ phase: 'listening', notice: expect.stringContaining('no texto') })
  })

  it('abrir a conversa em outro chat encerra a anterior', async () => {
    const a = setup()
    const b = setup()
    await a.controller.start()
    await b.controller.start()
    expect(a.phase()).toBe('off')
    expect(a.mics[0]!.closed).toBe(true)
    expect(b.phase()).toBe('listening')
    b.controller.stop()
  })
})
