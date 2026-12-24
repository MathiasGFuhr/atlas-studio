import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SPEECH_VOICE } from '@shared/voice/voiceSpeech'
import { createSpeechOutput, speechQueue } from './speechOutput'

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))
const players: Array<{ onended: (() => void) | null; pause: ReturnType<typeof vi.fn> }> = []

describe('fala da conversa por voz', () => {
  beforeEach(() => {
    players.length = 0
    vi.stubGlobal('Audio', class {
      onended = null
      onerror = null
      pause = vi.fn()
      play = async () => undefined
      constructor() { players.push(this as never) }
    })
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:x')
    vi.spyOn(URL, 'revokeObjectURL').mockReturnValue(undefined)
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('a primeira frase sai sozinha e nenhuma palavra se perde', () => {
    const text = 'Pronto! Troquei a luz da cena. Quer ver?'
    expect(speechQueue(text)[0]).toBe('Pronto!')
    expect(speechQueue(text).join(' ')).toBe(text)
    expect(speechQueue('')).toEqual([])
  })

  it('usa o Andrew, prepara a frase seguinte e toca na ordem', async () => {
    const synth = vi.fn(async () => new Uint8Array([1]))
    const done = createSpeechOutput(synth).speak('Um. Dois.')
    await flush()
    expect(synth.mock.calls).toEqual([[{ text: 'Um.', voice: DEFAULT_SPEECH_VOICE }], [{ text: 'Dois.', voice: DEFAULT_SPEECH_VOICE }]])
    expect(players).toHaveLength(1)
    players[0]!.onended!()
    await flush()
    players[1]!.onended!()
    expect(await done).toBe('done')
  })

  it('interrompe tocando ou ainda gerando, e avisa quando a voz falha', async () => {
    const output = createSpeechOutput(async () => new Uint8Array([1]))
    const playing = output.speak('Um. Dois.')
    await flush()
    output.cancel()
    expect(await playing).toBe('cancelled')
    expect(players[0]!.pause).toHaveBeenCalled()

    const slow = createSpeechOutput(() => new Promise(() => undefined))
    const waiting = slow.speak('Um.')
    slow.cancel()
    expect(await waiting).toBe('cancelled')

    expect(await createSpeechOutput(async () => { throw new Error('sem internet') }).speak('Um.')).toBe('failed')
  })
})
