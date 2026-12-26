import { describe, expect, it } from 'vitest'
import { splitSpeechChunks, toSpeakableText } from './speakableText'

describe('toSpeakableText', () => {
  it('tira a marcação e mantém as palavras', () => {
    expect(toSpeakableText('## Refrão\n\n- **Plateia** com _luz_ quente\n- [x] Usar `cena 3`\n\n> Veja [o guia](https://a.com/x)')).toBe(
      'Refrão. Plateia com luz quente. Usar cena 3. Veja o guia.',
    )
  })

  it('não lê código, nem quando a cerca ficou aberta', () => {
    expect(toSpeakableText('Pronto.\n```ts\nconst a = 1\n```\nFim')).toBe('Pronto. Fim.')
    expect(toSpeakableText('Segue o ajuste:\n```json\n{"kind":"add_scene"')).toBe('Segue o ajuste:')
    expect(toSpeakableText('Rode `npm run build && x` agora')).toBe('Rode agora.')
  })

  it('não lê blocos de ação, JSON solto, HTML nem comentários', () => {
    expect(toSpeakableText('Criei a cena. {"actions":[{"kind":"add_scene","title":"a } b"}]} Confira.')).toBe('Criei a cena. Confira.')
    expect(toSpeakableText('Ok. [{"kind":"x"}] <actions>apagar tudo</actions> <b>Feito</b><!-- oculto -->')).toBe('Ok. Feito.')
    expect(toSpeakableText('Uso {luz azul} no palco')).toBe('Uso {luz azul} no palco.')
  })

  it('troca links e caminhos por palavras e remove emojis e linhas de tabela', () => {
    expect(toSpeakableText('🎬 Abra https://x.com/a?b=1 em C:\\clipes\\a.mp4')).toBe('Abra link em arquivo.')
    expect(toSpeakableText('| Cena | Tempo |\n| --- | --- |\n| Plateia | 0:12 |')).toBe('Cena, Tempo. Plateia, 0:12.')
    expect(toSpeakableText('---\n***')).toBe('')
    expect(toSpeakableText(null)).toBe('')
  })

  it('remove emojis compostos por inteiro, sem deixar caracteres invisíveis', () => {
    // Tom de pele, sequência com ZWJ, bandeira, keycap (o dígito permanece) e seletor de variação.
    expect(
      toSpeakableText(
        'Boa \u{1F44D}\u{1F3FD} equipe \u{1F469}\u{200D}\u{1F680} do Brasil \u{1F1E7}\u{1F1F7} na cena 1\u{FE0F}\u{20E3} \u{2764}\u{FE0F}',
      ),
    ).toBe('Boa equipe do Brasil na cena 1.')
    // Cada code point também é removido quando aparece isolado, fora de uma sequência.
    expect(toSpeakableText('a\u{200D}b\u{FE0F}c\u{20E3}d \u{1F3FD} \u{1F1E7}')).toBe('abcd.')
  })

  it('preserva multiplicação e nomes com sublinhado', () => {
    expect(toSpeakableText('Use 2 * 3 e lip_sync_final')).toBe('Use 2 * 3 e lip_sync_final.')
  })

  it('limita respostas longas no fim de uma frase', () => {
    const spoken = toSpeakableText('Esta é uma frase inteira. '.repeat(200), 300)
    expect(spoken.length).toBeLessThan(350)
    expect(spoken).toMatch(/inteira\. O restante está no texto da conversa\.$/)
  })
})

describe('fala em trechos', () => {
  it('divide sem perder palavras', () => {
    const text = `Primeira frase. ${'palavra '.repeat(80).trim()}. Última!`
    const chunks = splitSpeechChunks(text, 120)
    expect(chunks.every((chunk) => chunk.length <= 120)).toBe(true)
    expect(chunks.join(' ')).toBe(text)
    expect(splitSpeechChunks('')).toEqual([])
  })
})
