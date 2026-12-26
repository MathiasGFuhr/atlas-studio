import { describe, expect, it } from 'vitest'
import { PreviewVoiceSaveInputSchema, describeVoices, mentionsSinger, voiceFromText, normalizeVoiceTurns, splitCutsByCrowd, splitVoiceTurn, turnsFromCaptions, usableVoiceTurns, voiceAt, voiceTakes, type PreviewTurnVoice, type PreviewVoiceTurn } from './voices'

const names = { primary: 'Daniel de Jesus', secondary: 'Lívia Serafim' }
let n = 0
const t = (start: number, end: number, voice: PreviewTurnVoice): PreviewVoiceTurn => ({ id: `t${++n}`, start, end, voice, spoken: false, text: '', doubt: null })
const spans = (turns: { start: number; end: number }[]) => turns.map((x) => [x.start, x.end])

describe('resposta da IA que ouviu a música', () => {
  it('reconhece os nomes sem depender de acento, caixa ou sobrenome', () => {
    const turns = normalizeVoiceTurns([
      { start: 1, end: 4, quem: 'livia', tipo: 'canto', texto: 'a', confianca: 0.99 },
      { start: 5, end: 9, quem: 'DANIEL DE JESUS', tipo: 'fala', texto: 'b', confianca: 0.9 },
      { start: 10, end: 14, quem: 'Juntos', texto: 'c', confianca: 0.9 },
      { start: 15, end: 19, quem: 'Daniel e Lívia', texto: 'd', confianca: 0.9 },
    ], names, 60)
    expect(turns.map((x) => x.voice)).toEqual(['secondary', 'primary', 'both', 'both'])
    expect(turns.map((x) => x.spoken)).toEqual([false, true, false, false])
    expect(turns.every((x) => x.doubt === null)).toBe(true)
    expect(new Set(turns.map((x) => x.id)).size).toBe(4)
  })
  it('primeiro nome igual nos dois cantores não decide sozinho', () => {
    const same = { primary: 'João Lima', secondary: 'João Souza' }
    const turns = normalizeVoiceTurns([{ start: 1, end: 4, quem: 'João' }, { start: 5, end: 9, quem: 'João Souza' }], same, 60)
    expect(turns[0].doubt).toBe('A IA não identificou a voz.')
    expect(turns[1].voice).toBe('secondary')
  })
  it('põe em ordem, corta o que passa da música e tira a sobreposição', () => {
    expect(spans(normalizeVoiceTurns([{ start: 50, end: 90, quem: 'Daniel' }, { start: 10, end: 20, quem: 'Livia' }, { start: 18, end: 25, quem: 'Daniel' }], names, 60))).toEqual([[10, 18], [18, 25], [50, 60]])
  })
  it('duas vozes no mesmo tempo viram Juntos e pedem conferência', () => {
    const same = normalizeVoiceTurns([{ start: 10, end: 20, quem: 'Daniel', texto: 'a' }, { start: 10, end: 20, quem: 'Livia', texto: 'b' }], names, 60)
    expect(same).toMatchObject([{ start: 10, end: 20, voice: 'both' }])
    expect(same[0].doubt).toBeTruthy()
    const partial = normalizeVoiceTurns([{ start: 10, end: 20, quem: 'Daniel' }, { start: 15, end: 25, quem: 'Livia' }], names, 60)
    expect(partial.map((x) => [x.start, x.end, x.voice])).toEqual([[10, 15, 'primary'], [15, 20, 'both'], [20, 25, 'secondary']])
  })
  it('trecho dentro de outro não apaga o resto do verso', () => {
    const turns = normalizeVoiceTurns([{ start: 10, end: 30, quem: 'Daniel' }, { start: 15, end: 18, quem: 'Livia' }], names, 60)
    expect(turns.map((x) => [x.start, x.end, x.voice])).toEqual([[10, 15, 'primary'], [15, 18, 'both'], [18, 30, 'primary']])
    expect(turns[1].doubt).toBeTruthy()
    expect(turns[2].doubt).toBeTruthy()
    expect(new Set(turns.map((x) => x.id)).size).toBe(3)
    expect(spans(normalizeVoiceTurns([{ start: 10, end: 30, quem: 'Daniel' }, { start: 15, end: 18, quem: 'Daniel' }], names, 60)).at(-1)![1]).toBe(30)
  })
  it('marca dúvida quando a IA não teve certeza ou não reconheceu', () => {
    const turns = normalizeVoiceTurns([{ start: 1, end: 4, quem: '???' }, { start: 5, end: 9, quem: 'Livia', confianca: 0.6 }], names, 60)
    expect(turns[0]).toMatchObject({ voice: 'both', doubt: 'A IA não identificou a voz.' })
    expect(turns[1]).toMatchObject({ voice: 'secondary', doubt: 'A IA não teve certeza.' })
  })
  it('sem nenhum trecho aproveitável, avisa', () => {
    const message = 'A IA não devolveu quem canta. Tente de novo ou marque à mão.'
    expect(() => normalizeVoiceTurns([], names, 60)).toThrow(message)
    expect(() => normalizeVoiceTurns('x', names, 60)).toThrow(message)
    expect(() => normalizeVoiceTurns([{ start: 70, end: 80, quem: 'Daniel' }, { start: 'a', end: 4 }, null], names, 60)).toThrow(message)
  })
})

describe('trechos usados nas cenas', () => {
  it('troca muito rápida no refrão vira Juntos e verso longo fica separado', () => {
    expect(voiceTakes([t(29.6, 43.3, 'primary'), t(45, 59.5, 'secondary'), t(60.2, 61.4, 'primary'), t(61.4, 63.9, 'both')]))
      .toEqual([{ start: 29.6, end: 43.3, voice: 'primary' }, { start: 45, end: 59.5, voice: 'secondary' }, { start: 60.2, end: 63.9, voice: 'both' }])
  })
  it('trecho curto isolado continua de quem cantou', () => {
    expect(voiceTakes([t(7, 7.8, 'primary'), t(12, 16, 'secondary')])).toEqual([{ start: 7, end: 7.8, voice: 'primary' }, { start: 12, end: 16, voice: 'secondary' }])
  })
  it('versos seguidos da mesma voz viram um trecho', () => {
    expect(voiceTakes([t(10, 14, 'primary'), t(14.5, 19, 'primary')])).toEqual([{ start: 10, end: 19, voice: 'primary' }])
  })
  it('vale quem canta por mais tempo; sem lista, os dois', () => {
    expect(voiceAt([], 0, 5)).toBe('both')
    const takes = voiceTakes([t(0, 10, 'primary'), t(12, 20, 'secondary')])
    expect(voiceAt(takes, 8, 14)).toBe('primary')
    expect(voiceAt(takes, 9, 15)).toBe('secondary')
    expect(voiceAt(takes, 30, 35)).toBe('both')
  })
})

it('descreve quem canta em uma linha por trecho', () => {
  expect(describeVoices([t(29.6, 43.3, 'primary'), t(45, 59.5, 'secondary'), t(70, 79, 'both')], { primary: 'Daniel', secondary: 'Livia' })).toBe('29.6-43.3s Daniel\n45.0-59.5s Livia\n70.0-79.0s Juntos')
})

describe('plateia que canta', () => {
  it('separa só a plateia de cantor com a plateia, no solo e na dupla', () => {
    const raw = [{ start: 0, end: 5, quem: 'Daniel' }, { start: 5, end: 9, quem: 'Plateia' }, { start: 10, end: 14, quem: 'Daniel e Plateia' }, { start: 15, end: 19, quem: 'Juntos' }]
    expect(normalizeVoiceTurns(raw, names, 60).map((x) => [x.voice, !!x.withCrowd])).toEqual([['primary', false], ['crowd', false], ['primary', true], ['both', false]])
    expect(normalizeVoiceTurns(raw, { primary: 'Daniel de Jesus', secondary: '' }, 60).map((x) => x.voice)).toEqual(['primary', 'crowd', 'primary', 'primary'])
  })
  it('público por cima do cantor não vira Juntos', () => {
    const turns = normalizeVoiceTurns([{ start: 0, end: 20, quem: 'Daniel' }, { start: 8, end: 12, quem: 'Plateia' }], names, 60)
    expect(turns.map((x) => [x.start, x.end, x.voice, !!x.withCrowd])).toEqual([[0, 8, 'primary', false], [8, 12, 'primary', true], [12, 20, 'primary', false]])
  })
  it('resposta curta do público continua dele; menor que isso fica com o cantor', () => {
    expect(voiceTakes([t(0, 8, 'primary'), t(8, 10, 'crowd'), t(10, 18, 'primary')]).map((x) => x.voice)).toEqual(['primary', 'crowd', 'primary'])
    expect(voiceTakes([t(0, 8, 'primary'), t(8, 9, 'crowd'), t(9, 18, 'primary')])).toEqual([{ start: 0, end: 18, voice: 'primary' }])
  })
  it('corta exatamente onde a plateia entra e sai', () => {
    const cuts = [{ editStartSec: 0, editEndSec: 8 }, { editStartSec: 8, editEndSec: 16 }]
    expect(splitCutsByCrowd(cuts, [{ start: 5, end: 12, voice: 'crowd' }]).map((c) => [c.editStartSec, c.editEndSec, c.crowd])).toEqual([[0, 5, false], [5, 8, true], [8, 12, true], [12, 16, false]])
    expect(splitCutsByCrowd(cuts, [{ start: 0, end: 16, voice: 'primary' }]).map((c) => c.crowd)).toEqual([false, false])
  })
  it('plateia com dúvida e sem conferência continua com o cantor', () => {
    const turns = [{ ...t(5, 9, 'crowd'), doubt: 'x' }, t(10, 14, 'crowd')]
    expect(usableVoiceTurns({ turns, status: 'review', secondaryChannelId: null }).map((x) => x.voice)).toEqual(['primary', 'crowd'])
    expect(usableVoiceTurns({ turns, status: 'confirmed', secondaryChannelId: null }).map((x) => x.voice)).toEqual(['crowd', 'crowd'])
  })
})

describe('nome do cantor num texto em inglês', () => {
  it('compara palavras inteiras, sem depender de acento', () => {
    for (const other of ['Ed Lima', 'Ana Castro', 'Sol']) expect(mentionsSinger('Focused portrait, banana leaves behind, solid wood and a sol glow', other, 'Daniel')).toBe(false)
    expect(mentionsSinger('Tight portrait of Livia at the microphone', 'Lívia Serafim', 'Daniel')).toBe(true)
  })
  it('título antes do nome não conta como nome', () => {
    expect(mentionsSinger('MC Livia singing beside him', 'MC Livia', 'MC Daniel')).toBe(true)
    expect(mentionsSinger('MC Daniel singing', 'MC Livia', 'MC Daniel')).toBe(false)
  })
  it('primeiro nome igual só vale com o nome completo', () => {
    expect(mentionsSinger('João at the microphone', 'João Souza', 'João Lima')).toBe(false)
    expect(mentionsSinger('João Souza at the microphone', 'João Souza', 'João Lima')).toBe(true)
    expect(mentionsSinger('João Pedro at the microphone', 'João', 'João Pedro')).toBe(false)
  })
  it('texto novo da cena diz quem canta; na dúvida, fica como estava', () => {
    expect(voiceFromText('Livia alone at the microphone', names, 'primary')).toBe('secondary')
    expect(voiceFromText('Daniel alone', names, 'both')).toBe('primary')
    expect(voiceFromText('Only Daniel sings; Livia is out of frame', names, 'primary')).toBe('primary')
    expect(voiceFromText('Warmer light', names, 'secondary')).toBe('secondary')
  })
})

describe('ajuste à mão', () => {
  it('divide no ponto da música e mantém quem canta', () => {
    const turn = t(10, 20, 'primary')
    const cut = splitVoiceTurn([turn], turn.id, 14)
    expect(spans(cut)).toEqual([[10, 14], [14, 20]])
    expect(cut.map((x) => x.voice)).toEqual(['primary', 'primary'])
    expect(cut[0].id).not.toBe(cut[1].id)
    expect(new Set(splitVoiceTurn(cut, turn.id, 12).map((x) => x.id)).size).toBe(3)
    expect(splitVoiceTurn([turn], turn.id, 10.2)).toHaveLength(1)
  })
  it('a legenda vira lista para marcar à mão', () => {
    expect(turnsFromCaptions([{ start: 1, end: 4, text: 'Na estrada' }])).toMatchObject([{ start: 1, end: 4, voice: 'both', text: 'Na estrada', doubt: null }])
  })
  it('só aceita trecho com começo antes do fim', () => {
    expect(PreviewVoiceSaveInputSchema.safeParse({ previewId: 'p', confirmed: true, turns: [t(1, 4, 'both')] }).success).toBe(true)
    expect(PreviewVoiceSaveInputSchema.safeParse({ previewId: 'p', confirmed: true, turns: [t(4, 4, 'both')] }).success).toBe(false)
    expect(PreviewVoiceSaveInputSchema.safeParse({ previewId: 'p', confirmed: true, turns: Array.from({ length: 401 }, () => t(1, 4, 'both')) }).success).toBe(false)
  })
})
