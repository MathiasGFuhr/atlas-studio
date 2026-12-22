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
      expect(cut.end - cut.start).toBeGreaterThanOrEqual(15)
      expect(cut.end - cut.start).toBeLessThanOrEqual(25)
    }
    const lengths = new Set(cuts.map((cut) => Math.round(cut.end - cut.start)))
    expect(lengths.size).toBeGreaterThan(1)
    expect(cuts.some((cut) => cut.kind === 'banda')).toBe(true)
  })

  it('corte por tempo 20–30s sem legenda não fragmenta faixa de 4m35s em dezenas de cortes curtos', () => {
    // Reproduz o cenário real da faixa "A Mesa tem Saudade" (275.69s, sem legenda)
    // com oscilações frequentes de energia/ZCR que antes geravam 28 cortes (3.6s, 6.6s, 9.8s e até 36s).
    const longDuration = 275.69
    const sampleRate = 8000
    const totalSamples = Math.floor(longDuration * sampleRate)
    const samples = new Float32Array(totalSamples)
    for (let i = 0; i < totalSamples; i += 1) {
      const t = i / sampleRate
      // Intro/interlúdios com graves (banda) + picos curtos de alta frequência a cada ~6s (prato/caixa)
      // alternando com refrões densos (canto).
      const isChorus = (t >= 79 && t <= 104) || (t >= 120 && t <= 183) || (t >= 218 && t <= 243)
      const isTransientSpike = !isChorus && (t % 6.3) > 3.5 && (t % 6.3) < 4.1
      const freq = isChorus || isTransientSpike ? 1700 : 180
      samples[i] = Math.sin(2 * Math.PI * freq * t) * (isChorus ? 0.45 : 0.28)
    }
    const frame = 0.046
    const frames = Math.ceil(longDuration / frame)
    const energy = Array.from({ length: frames }, (_, idx) => {
      const t = idx * frame
      const isChorus = (t >= 79 && t <= 104) || (t >= 120 && t <= 183) || (t >= 218 && t <= 243)
      return isChorus ? 0.32 + 0.04 * Math.sin(t) : 0.18 + 0.05 * Math.sin(t * 0.7)
    })
    const longAnalysis: MusicAnalysis = {
      duration: longDuration,
      sampleRate,
      frameDuration: frame,
      energy,
      silence: [],
      onsets: [],
    }

    const request = buildMusicAiCutRequest({
      trackName: 'A Mesa tem Saudade',
      analysis: longAnalysis,
      captions: [],
      samples,
    })

    // Regiões da heurística não devem conter ilhas minúsculas (< 2.5s) de canto ou banda
    for (const region of request.regions) {
      expect(region.end - region.start).toBeGreaterThanOrEqual(2.5)
    }

    const cuts = planMusicCutsByTime(request, 20, 30)
    expect(cuts[0].start).toBe(0)
    expect(cuts[cuts.length - 1].end).toBeCloseTo(longDuration, 1)
    expect(cuts.length).toBeGreaterThanOrEqual(10)
    expect(cuts.length).toBeLessThanOrEqual(13)
    for (let i = 0; i < cuts.length; i += 1) {
      const len = cuts[i].end - cuts[i].start
      expect(len).toBeGreaterThanOrEqual(20)
      expect(len).toBeLessThanOrEqual(30)
      if (i > 0) expect(cuts[i].start).toBeCloseTo(cuts[i - 1].end, 2)
    }
  })

  it('corte por tempo 20–30s com legenda respeita o intervalo sem picotar em pausas curtas de banda e mantém solos próprios', () => {
    const longDuration = 275
    const frame = 0.046
    const frames = Math.ceil(longDuration / frame)
    const longAnalysis: MusicAnalysis = {
      duration: longDuration,
      sampleRate: 16000,
      frameDuration: frame,
      energy: Array.from({ length: frames }, (_, i) => 0.15 + 0.05 * Math.sin(i / 50)),
      silence: [],
      onsets: [],
    }
    const longCaptions: MusicCaption[] = []
    const addLines = (from: number, to: number, prefix: string) => {
      for (let t = from; t < to - 0.5; t += 4.2) {
        longCaptions.push({ start: t, end: Math.min(to, t + 3.4), text: `${prefix} ${Math.round(t)}` })
      }
    }
    // Intro 0–20.5 (banda), verso com pausas de 3.5–4s (20.5–54), refrão 36s (54–90),
    // solo 24s (90–114), bloco vocal longo (114–250), final 25s (250–275).
    addLines(20.5, 27.5, 'verso')
    addLines(31.0, 38.5, 'verso')
    addLines(42.5, 50.0, 'verso')
    addLines(54.0, 90.0, 'refrão')
    addLines(114.0, 250.0, 'final')

    const request = buildMusicAiCutRequest({
      trackName: 'Sertanejo Completo',
      analysis: longAnalysis,
      captions: longCaptions,
    })
    const cuts = planMusicCutsByTime(request, 20, 30)

    expect(cuts[0].start).toBe(0)
    expect(cuts[cuts.length - 1].end).toBeCloseTo(longDuration, 1)
    expect(countPhraseCrossings(cuts, request.captions)).toBe(0)
    expect(cuts.length).toBeGreaterThanOrEqual(10)
    expect(cuts.length).toBeLessThanOrEqual(13)
    for (const cut of cuts) {
      const len = cut.end - cut.start
      expect(len).toBeGreaterThanOrEqual(20)
      expect(len).toBeLessThanOrEqual(30)
    }
    // Intro (0–20.5), solo (90–114) e final (250–275) viram cortes próprios de banda dentro de 20–30s.
    expect(cuts[0].kind).toBe('banda')
    expect(cuts[cuts.length - 1].kind).toBe('banda')
    expect(cuts.some((cut) => cut.kind === 'banda' && cut.start >= 88 && cut.end <= 116)).toBe(true)
  })

  it('corte por tempo 20–30s não produz corte acima de 30s na zona morta (30–40s) nem em faixas curtas', () => {
    // Na fixture de 120s, versos e refrão têm 38s (zona morta de 20–30s): antes ficavam com 38s!
    const request = buildMusicAiCutRequest({ trackName: 'Teste', analysis: analysis(), captions: captions() })
    const cuts2030 = planMusicCutsByTime(request, 20, 30)
    expect(cuts2030[0].start).toBe(0)
    expect(cuts2030[cuts2030.length - 1].end).toBeCloseTo(DURATION, 1)
    expect(countPhraseCrossings(cuts2030, request.captions)).toBe(0)
    for (const cut of cuts2030) {
      expect(cut.end - cut.start).toBeGreaterThanOrEqual(20)
      expect(cut.end - cut.start).toBeLessThanOrEqual(30)
    }

    // Faixa de 35s com 20–30s: impossível ambos >= 20 e <= 30; divide equilibrado (~17.5s + ~17.5s), nunca > 30s.
    const shortAnalysis: MusicAnalysis = {
      duration: 35,
      sampleRate: 16000,
      frameDuration: 0.046,
      energy: Array.from({ length: Math.ceil(35 / 0.046) }, () => 0.2),
      silence: [],
      onsets: [],
    }
    const shortReq = buildMusicAiCutRequest({ trackName: 'Curta 35s', analysis: shortAnalysis, captions: [] })
    const shortCuts = planMusicCutsByTime(shortReq, 20, 30)
    expect(shortCuts).toHaveLength(2)
    for (const cut of shortCuts) {
      expect(cut.end - cut.start).toBeGreaterThanOrEqual(15)
      expect(cut.end - cut.start).toBeLessThanOrEqual(30)
    }

    // Faixa menor ou igual ao máximo (24s com 20–30s): 1 único corte inteiro.
    const singleAnalysis: MusicAnalysis = { ...shortAnalysis, duration: 24, energy: shortAnalysis.energy.slice(0, 522) }
    const singleReq = buildMusicAiCutRequest({ trackName: 'Curta 24s', analysis: singleAnalysis, captions: [] })
    const singleCuts = planMusicCutsByTime(singleReq, 20, 30)
    expect(singleCuts).toHaveLength(1)
    expect(singleCuts[0].start).toBe(0)
    expect(singleCuts[0].end).toBeCloseTo(24, 1)
  })

  it('corte por tempo preserva frase contínua excepcional (> max) mantendo os demais cortes dentro do intervalo', () => {
    const dur = 160
    const frame = 0.046
    const longAnalysis: MusicAnalysis = {
      duration: dur,
      sampleRate: 16000,
      frameDuration: frame,
      energy: Array.from({ length: Math.ceil(dur / frame) }, () => 0.2),
      silence: [],
      onsets: [],
    }
    const weirdCaptions: MusicCaption[] = [
      { start: 60, end: 95, text: 'frase unica gigantesca sem pausa nenhuma de 35 segundos' },
    ]
    const req = buildMusicAiCutRequest({ trackName: 'Frase Longa', analysis: longAnalysis, captions: weirdCaptions })
    const cuts = planMusicCutsByTime(req, 20, 30)
    expect(countPhraseCrossings(cuts, req.captions)).toBe(0)
    const oversized = cuts.filter((cut) => cut.end - cut.start > 30)
    expect(oversized).toHaveLength(1)
    for (const cut of cuts) {
      if (cut === oversized[0]) continue
      expect(cut.end - cut.start).toBeGreaterThanOrEqual(20)
      expect(cut.end - cut.start).toBeLessThanOrEqual(30)
    }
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
