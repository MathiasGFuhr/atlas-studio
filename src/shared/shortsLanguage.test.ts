import { describe, expect, it } from 'vitest'
import {
  detectSongLanguage,
  trustedTranscriptLanguage,
  contentLanguagePromptBlock,
  detectLanguageFromText,
  extractExplicitLanguage,
  normalizeLanguageCode,
  resolveContentLanguage,
} from './shortsLanguage'

describe('shortsLanguage', () => {
  it('normaliza nomes, códigos e rótulos de canal', () => {
    expect(normalizeLanguageCode('de')).toBe('de')
    expect(normalizeLanguageCode('German')).toBe('de')
    expect(normalizeLanguageCode('Alemão')).toBe('de')
    expect(normalizeLanguageCode('pt-br')).toBe('pt-BR')
    expect(normalizeLanguageCode('Português')).toBe('pt-BR')
    expect(normalizeLanguageCode('English')).toBe('en')
    expect(extractExplicitLanguage('Idioma: alemão.')).toBe('de')
    expect(extractExplicitLanguage('Language: German')).toBe('de')
    expect(extractExplicitLanguage('Canal de shows ao vivo na Alemanha')).toBeNull()
  })

  it('detecta alemão no filename/título mesmo sem transcrição', () => {
    const detected = detectLanguageFromText('Als „GEGEN DEN TAKT“ begann, erwachte das gan...')
    expect(detected.code).toBe('de')
    expect(detected.confidence).toBeGreaterThan(0.5)
  })

  it('CASO 1: Atlas PT-BR + vídeo alemão + canal alemão → alemão', () => {
    const resolved = resolveContentLanguage({
      channelLanguage: 'Idioma: alemão.',
      nicheLanguage: 'Português',
      filename: 'Als „GEGEN DEN TAKT“ begann, erwachte das gan.mp4',
      title: 'Als „GEGEN DEN TAKT“ begann',
    })
    expect(resolved.contentLanguage).toBe('de')
    expect(resolved.languageName).toBe('German')
    expect(resolved.languageSource).toBe('channel')
    expect(resolved.languageConfidence).toBeGreaterThanOrEqual(0.9)
  })

  it('CASO 2: Atlas PT-BR + transcript inglês → inglês', () => {
    const resolved = resolveContentLanguage({
      transcriptLanguage: 'en',
      transcriptText: 'The empire began to collapse after the final battle.',
      channelLanguage: 'Idioma: alemão.',
      nicheLanguage: 'Português',
    })
    expect(resolved.contentLanguage).toBe('en')
    expect(resolved.languageSource).toBe('transcript')
    expect(resolved.discrepancy).toBe(true)
  })

  it('a letra vence a etiqueta errada da legenda e as marcações em inglês não contam', () => {
    const english = 'You are holy, you are king, you are worthy of everything. You are faithful, you are true'
    expect(resolveContentLanguage({ transcriptLanguage: 'pt', transcriptText: english }).contentLanguage).toBe('en')
    expect(resolveContentLanguage({ transcriptLanguage: 'pt', lyricsText: english }).contentLanguage).toBe('en')
    expect(trustedTranscriptLanguage('ja', english)).toBe('ja')
    expect(trustedTranscriptLanguage('pt', 'Jesus, Jesus')).toBe('pt-BR')
    expect(detectSongLanguage('[Intro - Bright Mandolin Riff with the band and the crowd of the live show]')).toBeNull()
    expect(detectSongLanguage('[Verse 1 - Warm raspy voice of the singer]\nEu sou feito de barro, de terra e de chão, e cabo inteiro na palma da tua mão')).toBe('pt-BR')
  })

  it('CASO 3: vídeo português → português', () => {
    const resolved = resolveContentLanguage({
      transcriptText: 'O império começou a ruir depois da última batalha que você não esperava.',
      filename: 'roma-o-colapso.mp4',
    })
    expect(resolved.contentLanguage).toBe('pt-BR')
    expect(resolved.languageSource).toBe('transcript')
  })

  it('CASO 4: sem transcript, filename alemão + canal alemão → alemão', () => {
    const resolved = resolveContentLanguage({
      filename: 'Als „GEGEN DEN TAKT“ begann.mp4',
      title: 'Als „GEGEN DEN TAKT“ begann',
      channelLanguage: 'de',
      transcriptText: '',
      transcriptLanguage: null,
    })
    expect(resolved.contentLanguage).toBe('de')
    expect(['channel', 'filename']).toContain(resolved.languageSource)
  })

  it('CASO 5: override manual persiste e não é sobrescrito pela detecção', () => {
    const resolved = resolveContentLanguage({
      languageOverride: 'en',
      transcriptLanguage: 'de',
      channelLanguage: 'de',
      filename: 'Als „GEGEN DEN TAKT“ begann.mp4',
    })
    expect(resolved.contentLanguage).toBe('en')
    expect(resolved.languageSource).toBe('override')
    expect(resolved.languageConfidence).toBe(1)
    expect(resolved.detectedLanguage).toBe('de')
  })

  it('CASO 6: regenerar usa o contentLanguage atual', () => {
    const current = resolveContentLanguage({
      languageOverride: 'en',
      transcriptLanguage: 'de',
    })
    const prompt = contentLanguagePromptBlock(current)
    expect(prompt).toContain('contentLanguage: en')
    expect(prompt).toContain('languageName: English')
    expect(prompt).toContain('Generate all viewer-facing metadata in English.')
    expect(prompt).toContain('Do not translate to Portuguese.')
    expect(prompt).toContain('Do not use the UI language.')
  })

  it('não assume português só porque o nicho/UI está em Português', () => {
    const resolved = resolveContentLanguage({
      nicheLanguage: 'Português',
      filename: 'Als „GEGEN DEN TAKT“ begann, erwachte das ganze.mp4',
      title: 'Als „GEGEN DEN TAKT“ begann',
    })
    expect(resolved.contentLanguage).toBe('de')
    expect(resolved.languageSource).toBe('filename')
  })

  it('Automático limpa o override e volta à detecção', () => {
    const resolved = resolveContentLanguage({
      languageOverride: null,
      transcriptLanguage: 'de',
    })
    expect(resolved.contentLanguage).toBe('de')
    expect(resolved.languageSource).toBe('transcript')
  })

  it('nunca classifica títulos portugueses acentuados (ç, é, ê, ô, à) como francês ou italiano', () => {
    const cabeca = resolveContentLanguage({
      filename: 'Cabeça Erguida - Short 1.mp4',
      title: 'Cabeça Erguida',
    })
    expect(cabeca.contentLanguage).toBe('pt-BR')

    for (const sample of ['Você É Tudo', 'A Fé Que Move', 'Céu Aberto', 'Silêncio', 'Fôlego Profundo', 'À Mesa']) {
      const detected = detectLanguageFromText(sample)
      expect(detected.code).not.toBe('fr')
      expect(detected.code).not.toBe('it')
    }

    // Francês legítimo continua sendo detectado como francês
    const french = detectLanguageFromText('Le courage de garder la tête haute dans cette chanson avec nous')
    expect(french.code).toBe('fr')
  })

  it('usa lyricsText do projeto e channelHistoryText como desempate sem sobrepor música em inglês', () => {
    const fromLyrics = resolveContentLanguage({
      filename: 'Renascer.mp4',
      title: 'Renascer',
      lyricsText: 'Eu levanto a cabeça erguida porque Deus não me deixou sozinho na luta.',
    })
    expect(fromLyrics.contentLanguage).toBe('pt-BR')
    expect(fromLyrics.languageSource).toBe('project')

    const fromHistory = resolveContentLanguage({
      filename: 'Renascer.mp4',
      title: 'Renascer',
      channelHistoryText: 'Não Me Deixes Chamar Meu Nome Para Quem Está Cansado da Luta Deus Vai Agir',
    })
    expect(fromHistory.contentLanguage).toBe('pt-BR')
    expect(fromHistory.languageSource).toBe('channel')

    const englishSongOnPtChannel = resolveContentLanguage({
      filename: 'Faithful God.mp4',
      title: 'Faithful God',
      lyricsText: 'You are always faithful when the night is dark and I cannot see the road.',
      channelHistoryText: 'Não Me Deixes Chamar Meu Nome Para Quem Está Cansado da Luta',
    })
    expect(englishSongOnPtChannel.contentLanguage).toBe('en')
  })

  it('contentLanguagePromptBlock não proíbe português quando o idioma é pt-BR ou und', () => {
    const ptBlock = contentLanguagePromptBlock({ contentLanguage: 'pt-BR', languageName: 'Brazilian Portuguese' })
    expect(ptBlock).toContain('Generate all viewer-facing metadata in Brazilian Portuguese.')
    expect(ptBlock).not.toContain('Do not translate to Portuguese.')

    const undBlock = contentLanguagePromptBlock({ contentLanguage: 'und', languageName: 'the source material language' })
    expect(undBlock).not.toContain('Do not translate to Portuguese.')
    expect(undBlock).toContain('Brazilian Portuguese')
  })
})
