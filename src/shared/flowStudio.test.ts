import { describe, expect, it } from 'vitest'
import {
  cleanPromptForFlow,
  extractPromptTags,
  normalizeFlowTagName,
  pickNextSceneToDispatch,
  resolveSceneOutputFileName,
  resolveSceneReferences,
  type FlowReferenceTag,
} from './flowStudio'

describe('flowStudio shared helpers', () => {
  it('normaliza tags com acentos, colchetes e espaços', () => {
    expect(normalizeFlowTagName('[Cenário]')).toBe('cenario')
    expect(normalizeFlowTagName('  [Cantor Principal] ')).toBe('cantor_principal')
    expect(normalizeFlowTagName('microfone')).toBe('microfone')
  })

  it('extrai tags únicas preservando ordem e ignorando timestamps', () => {
    const prompt =
      'Close-up [00:12] de [Cantor] segurando [microfone] no [Cenário] com [banda] e [cantor] ao fundo'
    expect(extractPromptTags(prompt)).toEqual(['cantor', 'microfone', 'cenario', 'banda'])
  })

  it('limpa linha cabeçalho de refs e remove colchetes inline usando aliases opcionais', () => {
    const prompt = `Refs: [cantor] [cenario] [microfone]
Close-up cinematográfico de [cantor] cantando no [microfone] em [cenario] iluminado.`

    const cleaned = cleanPromptForFlow(prompt, {
      cantor: 'the lead singer',
    })
    expect(cleaned).toBe(
      'Close-up cinematográfico de the lead singer cantando no microfone em cenario iluminado.',
    )

    // Formato real do documento de direção: `[cenario] [banda] [cantor] [microfone]. Match all...`
    const realScene =
      '[cenario] [banda] [cantor] [microfone]. Match all four attached visual references. /closeup /highangle — Horizontal 16:9 close-up.'
    expect(extractPromptTags(realScene)).toEqual(['cenario', 'banda', 'cantor', 'microfone'])
    expect(cleanPromptForFlow(realScene)).toBe(
      'Match all four attached visual references. /closeup /highangle — Horizontal 16:9 close-up.',
    )

    // Sentença só de tags no meio da frase: `not a collage. [cantor] [banda] [cenario]. The exact...`
    const midSentence =
      'Create one individual 16:9 production still, not a collage. [cantor] [banda] [cenario] [mic]. The exact male singer.'
    expect(extractPromptTags(midSentence)).toEqual(['cantor', 'banda', 'cenario', 'microfone'])
    expect(cleanPromptForFlow(midSentence)).toBe(
      'Create one individual 16:9 production still, not a collage. The exact male singer.',
    )
  })

  it('resolve imagens de referência sem duplicar e sinaliza tags sem foto', () => {
    const tags = new Map<string, FlowReferenceTag>([
      [
        'cantor',
        {
          id: 't1',
          projectId: 'p1',
          name: 'cantor',
          normalizedName: 'cantor',
          alias: '',
          imagePaths: ['D:\\refs\\cantor.png'],
          createdAt: '',
          updatedAt: '',
        },
      ],
      [
        'cenario',
        {
          id: 't2',
          projectId: 'p1',
          name: 'cenario',
          normalizedName: 'cenario',
          alias: '',
          imagePaths: [],
          createdAt: '',
          updatedAt: '',
        },
      ],
    ])

    const resolved = resolveSceneReferences({
      tagNames: ['cantor', 'cenario', 'microfone'],
      extraImagePaths: ['D:\\refs\\cantor.png', 'D:\\refs\\extra.jpg'],
      tagsByNormalizedName: tags,
    })

    expect(resolved.referenceImagePaths).toEqual(['D:\\refs\\cantor.png', 'D:\\refs\\extra.jpg'])
    expect(resolved.missingTags).toEqual(['cenario', 'microfone'])
    expect(resolved.referenceCacheKey).toBe('d:\\refs\\cantor.png|d:\\refs\\extra.jpg')
  })

  it('gera nomes numerados 1.png, 2.jpg, 3.webp para raiz do projeto', () => {
    expect(resolveSceneOutputFileName(1, 'image/png')).toBe('1.png')
    expect(resolveSceneOutputFileName(2, 'image/jpeg')).toBe('2.jpg')
    expect(resolveSceneOutputFileName(16, 'photo.webp')).toBe('16.webp')
  })

  it('controla janela deslizante de 3 prompts simultâneos + cooldown', () => {
    const scenes = [
      { sceneNumber: 1, status: 'generating' as const },
      { sceneNumber: 2, status: 'generating' as const },
      { sceneNumber: 3, status: 'pending' as const },
      { sceneNumber: 4, status: 'pending' as const },
    ]

    // Capacidade cheia (3 rodando) -> aguarda
    expect(
      pickNextSceneToDispatch({
        scenes,
        inFlightCount: 3,
        maxConcurrency: 3,
        lastDispatchAt: 0,
        dispatchDelayMs: 4000,
        now: 10_000,
      }).reason,
    ).toBe('capacity')

    // Em cooldown -> aguarda restante
    const cooldown = pickNextSceneToDispatch({
      scenes,
      inFlightCount: 2,
      maxConcurrency: 3,
      lastDispatchAt: 8_000,
      dispatchDelayMs: 4000,
      now: 10_000,
    })
    expect(cooldown.reason).toBe('cooldown')
    expect(cooldown.waitMs).toBe(2000)

    // Terminou 1 (inFlightCount = 2) e passou delay -> libera cena 3
    const ready = pickNextSceneToDispatch({
      scenes,
      inFlightCount: 2,
      maxConcurrency: 3,
      lastDispatchAt: 5_000,
      dispatchDelayMs: 4000,
      now: 10_000,
    })
    expect(ready.reason).toBe('ready')
    expect(ready.scene?.sceneNumber).toBe(3)
  })
})
