import { describe, expect, it } from 'vitest'
import {
  composeVoiceAndText,
  extFromVoiceMimeType,
  formatVoiceDuration,
  sanitizeVoiceAudioMeta,
  selectFastVoiceWhisperModel,
  voiceAudioToMediaUrl,
} from './voiceInput'

describe('voiceInput helpers', () => {
  it('formata duração em m:ss corretamente', () => {
    expect(formatVoiceDuration(0)).toBe('0:00')
    expect(formatVoiceDuration(-5)).toBe('0:00')
    expect(formatVoiceDuration(undefined)).toBe('0:00')
    expect(formatVoiceDuration(7.2)).toBe('0:07')
    expect(formatVoiceDuration(65)).toBe('1:05')
    expect(formatVoiceDuration(184.6)).toBe('3:05')
  })

  it('combina texto digitado com transcrição de áudio sem duplicação', () => {
    expect(composeVoiceAndText('', 'Troca a cena 3')).toBe('Troca a cena 3')
    expect(composeVoiceAndText('Sobre a cena 3:', '')).toBe('Sobre a cena 3:')
    expect(composeVoiceAndText('Sobre a cena 3:', 'deixa mais quente')).toBe('Sobre a cena 3: deixa mais quente')
    expect(composeVoiceAndText('Linha 1\nLinha 2', 'e adiciona plateia')).toBe('Linha 1\nLinha 2\ne adiciona plateia')
    expect(composeVoiceAndText('Troca a cena 3', 'Troca a cena 3')).toBe('Troca a cena 3')
  })

  it('sanitiza metadados de áudio de voz respeitando validação de caminho', () => {
    const allowed = (p: string) => p.startsWith('/safe/voice-notes/')
    expect(
      sanitizeVoiceAudioMeta(
        { path: '/safe/voice-notes/voice-1.webm', durationSec: 5.456, mimeType: 'audio/webm' },
        allowed,
      ),
    ).toEqual({
      path: '/safe/voice-notes/voice-1.webm',
      durationSec: 5.46,
      mimeType: 'audio/webm',
    })
    expect(
      sanitizeVoiceAudioMeta({ path: '/etc/passwd', durationSec: 3 }, allowed),
    ).toBeUndefined()
    expect(
      sanitizeVoiceAudioMeta({ path: '/safe/voice-notes/voice-1.webm', durationSec: -1 }, allowed),
    ).toBeUndefined()
    expect(sanitizeVoiceAudioMeta(null, allowed)).toBeUndefined()
  })

  it('seleciona o modelo Whisper mais rápido já em cache', () => {
    expect(selectFastVoiceWhisperModel(['medium', 'turbo'])).toBe('turbo')
    expect(selectFastVoiceWhisperModel(['medium', 'small', 'turbo'])).toBe('small')
    expect(selectFastVoiceWhisperModel(['base', 'medium'])).toBe('base')
    expect(selectFastVoiceWhisperModel([])).toBe('small')
  })

  it('mapeia extensões e gera URL atlas-media segura', () => {
    expect(extFromVoiceMimeType('audio/webm;codecs=opus')).toBe('.webm')
    expect(extFromVoiceMimeType('audio/ogg;codecs=opus')).toBe('.ogg')
    expect(extFromVoiceMimeType('audio/mp4')).toBe('.m4a')
    expect(extFromVoiceMimeType('audio/wav')).toBe('.wav')
    expect(voiceAudioToMediaUrl('C:\\voice\\a 1.webm')).toBe(
      'atlas-media://local/?p=C%3A%5Cvoice%5Ca%201.webm',
    )
  })
})
