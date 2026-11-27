import { describe, expect, it } from 'vitest'
import type { MusicAnalysis, MusicCaption } from '../musicAnalysis'
import {
  buildMusicAiCutPrompt,
  buildMusicAiCutRequest,
  buildMusicCutResult,
  countPhraseCrossings,
  extractJsonFromText,
  insidePhrase,
  parseMusicAiCutResponse,
  phraseSpans,
  planMusicCutsByTime,
  planMusicCutsLocally,
  sanitizeCaptions,
} from './aiCutPlan'

const DURATION = 120

function analysis(): MusicAnalysis {
  const frame = 0.046
  const frames = Math.ceil(DURATION / frame)
  return {
    duration: DURATION,
    sampleRate: 16000,
    frameDuration: frame,
    energy: Array.from({ length: frames }, (_, i) => 0.1 + 0.05 * Math.sin(i / 40)),
    silence: [],
    onsets: [],
  }
}

/** Intro 0–12 (banda) · versos 12–50 · solo 50–66 (banda) · refrão 66–104 · final 104–120 (banda). */
function captions(): MusicCaption[] {
  const out: MusicCaption[] = []
  const verse = (from: number, to: number, label: string) => {
    for (let t = from; t < to - 0.5; t += 4.5) {
      out.push({ start: t, end: Math.min(to, t + 3.6), text: `${label} ${Math.round(t)}` })
    }
  }
  verse(12, 50, 'verso')
  verse(66, 104, 'refrão')
  return out
}

describe('corte automático com IA', () => {
  it('descarta alucinações do Whisper e marcas de música', () => {
    const cleaned = sanitizeCaptions(
      [
        { start: 0, end: 3, text: 'Legendas pela comunidade Amara.org' },
        { start: 3, end: 6, text: '♪' },
        { start: 6, end: 9, text: 'Eu te amo' },
      ],
      30,
    )
    expect(cleaned.map((cue) => cue.text)).toEqual(['Eu te amo'])
  })

  it('nunca gera pontos de corte dentro de uma frase', () => {
    const request = buildMusicAiCutRequest({ trackName: 'Teste', analysis: analysis(), captions: captions() })
    const spans = phraseSpans(request.captions)
    expect(request.points.length).toBeGreaterThan(5)
    for (const point of request.points) {
      expect(insidePhrase(point.time, spans)).toBe(false)
    }
    expect(request.regions.map((region) => region.kind)).toEqual(['banda', 'canto', 'banda', 'canto', 'banda'])
  })

  it('plano local cobre a faixa, separa a banda e não corta frases', () => {
    const request = buildMusicAiCutRequest({ trackName: 'Teste', analysis: analysis(), captions: captions() })
    const cuts = planMusicCutsLocally(request)
    expect(cuts[0].start).toBe(0)
    expect(cuts[cuts.length - 1].end).toBeCloseTo(DURATION, 1)
    for (let i = 1; i < cuts.length; i += 1) {
      expect(cuts[i].start).toBeCloseTo(cuts[i - 1].end, 1)
      expect(cuts[i].end - cuts[i].start).toBeGreaterThanOrEqual(3.5)
      expect(cuts[i].end - cuts[i].start).toBeLessThanOrEqual(30.5)
    }
    expect(countPhraseCrossings(cuts, request.captions)).toBe(0)
    expect(cuts[0].kind).toBe('banda')
    expect(cuts.some((cut) => cut.kind === 'banda' && cut.start >= 48 && cut.end <= 68)).toBe(true)
    expect(cuts[cuts.length - 1].kind).toBe('banda')
  })

  it('corrige fronteiras da IA que caem no meio da frase', () => {
    const request = buildMusicAiCutRequest({ trackName: 'Teste', analysis: analysis(), captions: captions() })
    const result = buildMusicCutResult(request, {
      notes: '',
      items: [
        { start: 0, end: 12.3, kind: 'banda', section: 'Intro', reason: 'intro' },
        { start: 12.3, end: 31.2, kind: 'canto', section: 'Verso 1', reason: 'verso' },
        { start: 31.2, end: 52.7, kind: 'canto', section: 'Verso 2', reason: 'verso' },
        { start: 52.7, end: 120, kind: 'banda', section: 'Solo', reason: 'solo' },
      ],
    })
    expect(result.usedAi).toBe(true)
    for (const cut of result.cuts) expect(cut.end - cut.start).toBeLessThanOrEqual(30.5)
    expect(countPhraseCrossings(result.cuts, request.captions)).toBe(0)
    expect(result.cuts[0].start).toBe(0)
    expect(result.cuts[result.cuts.length - 1].end).toBeCloseTo(DURATION, 1)
    // classificação segue a letra, não o palpite da IA
    const refrain = result.cuts.find((cut) => cut.start >= 66 && cut.end <= 104)
    if (refrain) expect(refrain.kind).toBe('canto')
  })

  it('usa o plano local quando a IA devolve lixo', () => {
    const request = buildMusicAiCutRequest({ trackName: 'Teste', analysis: analysis(), captions: captions() })
    const parsed = parseMusicAiCutResponse({ cuts: [{ start: 'x', end: 4 }] })
    const result = buildMusicCutResult(request, parsed, 'fallback')
    expect(result.usedAi).toBe(false)
    expect(result.cuts.length).toBeGreaterThan(0)
  })

  it('corte por tempo respeita o intervalo e protege frases', () => {
    const request = buildMusicAiCutRequest({ trackName: 'Teste', analysis: analysis(), captions: captions() })
    const cuts = planMusicCutsByTime(request, 15, 25)
    expect(cuts[0].start).toBe(0)
    expect(cuts[cuts.length - 1].end).toBeCloseTo(DURATION, 1)
    expect(countPhraseCrossings(cuts, request.captions)).toBe(0)
    for (const cut of cuts) {
      expect(cut.end - cut.start).toBeLessThanOrEqual(25.6)
      expect(cut.end - cut.start).toBeGreaterThanOrEqual(3.5)
    }
    const lengths = new Set(cuts.map((cut) => Math.round(cut.end - cut.start)))
    expect(lengths.size).toBeGreaterThan(1)
    expect(cuts.some((cut) => cut.kind === 'banda')).toBe(true)
  })

  it('entende respostas da IA em formatos alternativos', () => {
    const portuguese = parseMusicAiCutResponse({
      cortes: [
        { inicio: '0:00', fim: '0:12.5', tipo: 'Banda', parte: 'Intro', motivo: 'intro de violão' },
        { inicio: 12.5, fim: 31, tipo: 'canto', parte: 'Verso 1' },
      ],
      resumo: 'Balada acústica, voz masculina.',
    })
    expect(portuguese.items).toHaveLength(2)
    expect(portuguese.items[0]).toMatchObject({ start: 0, end: 12.5, kind: 'banda', section: 'Intro' })
    expect(portuguese.notes).toContain('Balada')

    const bareArray = parseMusicAiCutResponse([{ start: 0, end: 10 }, { start: 10, end: 20 }])
    expect(bareArray.items).toHaveLength(2)

    const startsOnly = parseMusicAiCutResponse({ cuts: [{ start: 0 }, { start: 14 }, { start: 40 }] })
    expect(startsOnly.items.map((item) => [item.start, item.end])).toEqual([
      [0, 14],
      [14, 40],
      [40, Number.POSITIVE_INFINITY],
    ])

    const empty = parseMusicAiCutResponse({ message: 'não consegui' })
    expect(empty.items).toHaveLength(0)
    expect(empty.debug).toContain('message')
  })

  it('extrai o JSON de respostas em texto livre', () => {
    const fenced = extractJsonFromText('Claro! Aqui está:\n```json\n{"cuts":[{"start":0,"end":8,"kind":"banda","section":"Intro"}],"notes":"ok {x}"}\n```\nPronto.')
    expect(parseMusicAiCutResponse(fenced).items).toHaveLength(1)
    const inline = extractJsonFromText('Resposta: {"note":"a"} e depois {"cuts":[{"start":1,"end":9}]} fim')
    expect(parseMusicAiCutResponse(inline).items).toHaveLength(1)
    expect(extractJsonFromText('sem json aqui')).toBeNull()
    expect(extractJsonFromText('')).toBeNull()
  })

  it('o prompt manda a IA ouvir o áudio quando ele existe', () => {
    const request = buildMusicAiCutRequest({ trackName: 'Teste', analysis: analysis(), captions: captions() })
    const withAudio = buildMusicAiCutPrompt(request, { audioPath: 'C:/tmp/musica.mp3' })
    expect(withAudio).toContain('C:/tmp/musica.mp3')
    expect(withAudio).toContain('read_file')
    expect(withAudio).toContain('OUVIR o arquivo de áudio')
    expect(buildMusicAiCutPrompt(request)).toContain('Você não recebeu o arquivo de áudio')
  })

  it('o prompt traz regras, letra e pontos seguros', () => {
    const request = buildMusicAiCutRequest({ trackName: 'Teste', analysis: analysis(), captions: captions() })
    const prompt = buildMusicAiCutPrompt(request)
    expect(prompt).toContain('NUNCA corte uma frase ao meio')
    expect(prompt).toContain('PONTOS DE CORTE SEGUROS')
    expect(prompt).toContain('verso 12')
  })
})
