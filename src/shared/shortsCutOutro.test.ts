import { describe, expect, it } from 'vitest'
import {
  CUT_OUTRO_TEMPLATES,
  appendCutOutroHistory,
  aspectFromDimensions,
  buildCutOutroCardHtml,
  computeCutOutroTiming,
  normalizeOutroLanguage,
  sanitizeOutroArtistName,
  sanitizeOutroDisplayTitle,
  selectFreshCutOutroSpec,
  type CutOutroHistoryEntry,
} from './shortsCutOutro'

describe('shortsCutOutro', () => {
  it('calcula tempos de fade (imagem + áudio) e cartão final seguros para todas as durações', () => {
    expect(computeCutOutroTiming(0.2)).toBeNull()
    expect(computeCutOutroTiming(Number.NaN)).toBeNull()

    for (const dur of [2, 6, 15, 30, 60, 120]) {
      const timing = computeCutOutroTiming(dur)
      expect(timing).not.toBeNull()
      expect(timing!.totalDurationSec).toBeCloseTo(dur, 2)
      expect(timing!.videoFadeStartSec).toBeGreaterThanOrEqual(0)
      expect(timing!.videoFadeDurationSec).toBeGreaterThan(0.15)
      expect(timing!.videoFadeStartSec + timing!.videoFadeDurationSec).toBeLessThanOrEqual(dur + 0.001)
      expect(timing!.audioFadeStartSec).toBeGreaterThanOrEqual(0)
      expect(timing!.audioFadeDurationSec).toBeGreaterThan(0.15)
      expect(timing!.audioFadeStartSec + timing!.audioFadeDurationSec).toBeLessThanOrEqual(dur + 0.002)
      expect(timing!.cardStartSec).toBeGreaterThanOrEqual(0)
      expect(timing!.cardEndSec).toBeLessThanOrEqual(dur)
      expect(timing!.cardEndSec).toBeGreaterThan(timing!.cardStartSec)
      expect(timing!.cardFadeInSec + timing!.cardFadeOutSec).toBeLessThan(timing!.cardDurationSec)
    }

    const thirty = computeCutOutroTiming(30)!
    expect(thirty.videoFadeDurationSec).toBeGreaterThanOrEqual(2.0)
    expect(thirty.audioFadeDurationSec).toBeGreaterThanOrEqual(3.0)
    expect(thirty.cardDurationSec).toBeGreaterThanOrEqual(3.0)
  })

  it('nunca repete visual, frases de música completa, pedido de inscrição ou badge em exportações seguidas do mesmo projeto', () => {
    let history: CutOutroHistoryEntry[] = []
    const templates = new Set<string>()
    const fullSongIds = new Set<string>()
    const fullSongTexts = new Set<string>()
    const subscribeIds = new Set<string>()
    const subscribeTexts = new Set<string>()
    const badgeIds = new Set<string>()
    const iconIds = new Set<string>()
    const combos = new Set<string>()

    for (let i = 0; i < 6; i += 1) {
      const spec = selectFreshCutOutroSpec({
        aspect: i % 2 === 0 ? '9:16' : '16:9',
        language: 'pt-BR',
        artistName: 'Daniel de Jesus',
        songTitle: 'Seu Filho Vai Voltar',
        channelId: 'ch-1',
        projectId: 'proj-1',
        history,
        randomIndex: (max) => i % Math.max(1, max),
      })
      templates.add(spec.templateId)
      fullSongIds.add(spec.fullSongId)
      fullSongTexts.add(spec.fullSongText)
      subscribeIds.add(spec.subscribeId)
      subscribeTexts.add(spec.subscribeText)
      badgeIds.add(spec.badgeId)
      iconIds.add(spec.iconId)
      combos.add(spec.comboSignature)

      history = appendCutOutroHistory(history, spec, {
        channelId: 'ch-1',
        projectId: 'proj-1',
        now: 1000 + i,
      })
    }

    expect(templates.size).toBe(6)
    expect(fullSongIds.size).toBe(6)
    expect(fullSongTexts.size).toBe(6)
    expect(subscribeIds.size).toBe(6)
    expect(subscribeTexts.size).toBe(6)
    expect(badgeIds.size).toBe(6)
    expect(iconIds.size).toBe(6)
    expect(combos.size).toBe(6)
  })

  it('evita repetições em 16 exportações consecutivas no mesmo canal (Shorts + cortes 16:9)', () => {
    let history: CutOutroHistoryEntry[] = []
    const combos = new Set<string>()
    let prevTemplate = ''
    let prevFullSong = ''
    let prevSubscribe = ''

    for (let i = 0; i < 16; i += 1) {
      const spec = selectFreshCutOutroSpec({
        aspect: i % 3 === 0 ? '16:9' : '9:16',
        language: 'pt-BR',
        artistName: 'Aline Costa',
        songTitle: `Canção ${i + 1}`,
        channelId: 'ch-canal',
        projectId: `proj-${Math.floor(i / 3)}`,
        history,
        randomIndex: (max) => (i * 7) % Math.max(1, max),
      })
      expect(spec.templateId).not.toBe(prevTemplate)
      expect(spec.fullSongId).not.toBe(prevFullSong)
      expect(spec.subscribeId).not.toBe(prevSubscribe)
      expect(combos.has(spec.comboSignature)).toBe(false)
      combos.add(spec.comboSignature)
      prevTemplate = spec.templateId
      prevFullSong = spec.fullSongId
      prevSubscribe = spec.subscribeId
      history = appendCutOutroHistory(history, spec, {
        channelId: 'ch-canal',
        projectId: `proj-${Math.floor(i / 3)}`,
      })
    }
    expect(combos.size).toBe(16)
  })

  it('sanitiza nomes técnicos para não vazar nome de arquivo bruto no vídeo final', () => {
    expect(sanitizeOutroDisplayTitle('VID_20261222_FINAL.mp4')).toBeNull()
    expect(sanitizeOutroDisplayTitle('clip-01.mp4')).toBeNull()
    expect(sanitizeOutroDisplayTitle('Seu Filho Vai Voltar - trecho 00m15s-00m45s.mp4')).toBe(
      'Seu Filho Vai Voltar',
    )
    expect(sanitizeOutroArtistName('Daniel de Jesus')).toBe('Daniel de Jesus')
    expect(sanitizeOutroArtistName('projeto_01')).toBeNull()
    expect(normalizeOutroLanguage('en-US')).toBe('en')
    expect(normalizeOutroLanguage('de')).toBe('de')
    expect(normalizeOutroLanguage('es-ES')).toBe('es')
    expect(normalizeOutroLanguage('pt')).toBe('pt-BR')
    expect(aspectFromDimensions(1080, 1920)).toBe('9:16')
    expect(aspectFromDimensions(1920, 1080)).toBe('16:9')
  })

  it('gera HTML transparente escapado e adaptado para 9:16 e 16:9 em todos os 8 templates', () => {
    for (const templateId of CUT_OUTRO_TEMPLATES) {
      const spec = selectFreshCutOutroSpec({
        aspect: '9:16',
        language: 'pt-BR',
        artistName: 'Banda <Luz & Som>',
        songTitle: 'Noite "Clara"',
        history: [],
      })
      const forced = { ...spec, templateId }
      const html916 = buildCutOutroCardHtml(forced, { width: 1080, height: 1920 })
      const html169 = buildCutOutroCardHtml({ ...forced, aspect: '16:9' }, { width: 1920, height: 1080 })

      expect(html916).toContain('width: 1080px;')
      expect(html916).toContain('height: 1920px;')
      expect(html916).toContain('background: transparent !important;')
      expect(html916).not.toContain('<Luz')
      expect(html916).toContain(forced.badgeText)

      expect(html169).toContain('width: 1920px;')
      expect(html169).toContain('height: 1080px;')
      expect(html169).toContain(forced.badgeText)
    }
  })

  it('respeita o idioma do conteúdo (inglês, espanhol, alemão)', () => {
    const enSpec = selectFreshCutOutroSpec({ aspect: '9:16', language: 'en', history: [] })
    expect(enSpec.language).toBe('en')
    expect(enSpec.fullSongText).toMatch(/channel|full|song|video|live|track/i)
    expect(enSpec.subscribeText).toMatch(/subscribe/i)

    const esSpec = selectFreshCutOutroSpec({ aspect: '16:9', language: 'es', history: [] })
    expect(esSpec.language).toBe('es')
    expect(esSpec.subscribeText).toMatch(/suscr[ií]b/i)

    const deSpec = selectFreshCutOutroSpec({ aspect: '9:16', language: 'de', history: [] })
    expect(deSpec.language).toBe('de')
    expect(deSpec.subscribeText).toMatch(/abonnier/i)
  })
})
