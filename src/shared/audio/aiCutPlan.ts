import type {
  MusicAnalysis,
  MusicCaption,
  MusicCutKind,
  MusicSegment,
  MusicSegmentSource,
} from '../musicAnalysis'
import { detectSectionBoundaries } from './audioAnalysisService'
import { makeSegment } from './audioCutService'
import { clampTime, roundTime } from './time'
import { vocalRegionsFromAnalysis } from './vocalAutoCut'

/**
 * Corte automático com IA (Antigravity).
 *
 * O Atlas extrai os FATOS (letra com tempo, mapa canto × banda, pontos de corte seguros,
 * curva de energia). A IA só decide a edição, escolhendo entre pontos seguros. Depois,
 * `refineMusicCuts` valida tudo: nenhuma fronteira cai no meio de uma frase, a faixa é
 * coberta por inteiro e a classificação canto × banda segue os fatos da letra.
 */

export const BAND_MIN_GAP = 2.5
export const MIN_CUT_SEC = 3.5
/** Nenhum corte do Antigravity (nem o plano local) passa disso. */
export const MAX_CUT_SEC = 30
const SNAP_TOLERANCE = 3.5
const PHRASE_MARGIN = 0.12
const PHRASE_JOIN_GAP = 0
const MAX_PROMPT_LYRIC_LINES = 400

export type CutPointKind = 'pausa' | 'fim_canto' | 'entrada_canto' | 'secao' | 'silencio'

export interface CutPoint {
  id: string
  time: number
  kind: CutPointKind
  /** 0..1 — quanto este ponto é um bom lugar de corte. */
  strength: number
  note: string
}

export interface MusicVocalRegion {
  start: number
  end: number
  kind: MusicCutKind
}

export interface MusicAiCutRequest {
  /** Faixa no Atlas. O processo principal usa para enviar o áudio à IA. */
  trackId?: string
  trackName: string
  duration: number
  captions: MusicCaption[]
  lyricsSource: 'legenda' | 'audio'
  regions: MusicVocalRegion[]
  points: CutPoint[]
  /** Energia relativa por segundo (0 a 9). */
  energyProfile: number[]
}

export interface MusicAiCutItem {
  start: number
  end: number
  kind: MusicCutKind
  section: string
  reason: string
}

export interface MusicAiCutResult {
  usedAi: boolean
  message: string
  error?: string
  notes?: string
  cuts: MusicSegment[]
}

export const MUSIC_AI_CUT_FAIL_MESSAGE = 'O Antigravity não devolveu cortes válidos para esta faixa.'

export const MUSIC_AI_CUT_SCHEMA = {
  type: 'object',
  properties: {
    cuts: {
      type: 'array',
      description: 'Cortes consecutivos que cobrem a faixa inteira, em ordem de tempo.',
      items: {
        type: 'object',
        properties: {
          start: { type: 'number', description: 'Início em segundos (0 ou, de preferência, um ponto seguro da lista).' },
          end: { type: 'number', description: 'Fim em segundos (a duração total ou, de preferência, um ponto seguro da lista). O corte NÃO pode durar mais de 30 segundos (end - start <= 30).' },
          kind: { type: 'string', enum: ['canto', 'banda'], description: 'canto = cantor em cena; banda = sem cantor.' },
          section: {
            type: 'string',
            description: 'Parte da música: Intro, Verso 1, Pré-refrão, Refrão, Ponte, Solo, Interlúdio, Final…',
          },
          reason: { type: 'string', description: 'Motivo editorial curto, em português.' },
        },
        required: ['start', 'end', 'kind', 'section'],
      },
    },
    notes: {
      type: 'string',
      description:
        'Resumo do que você OUVIU e ENTENDEU: estilo, instrumentos, quem canta, tema da letra e a estrutura (ex.: intro de violão até 12s, refrão repetido 3x).',
    },
  },
  required: ['cuts'],
}

// ───────────────────────────── letra / frases ─────────────────────────────

const NOT_LYRICS = /amara\.org|legendas? (pela|por)|subtitles? by|thanks for watching|obrigad[oa] por assistir|inscreva-se|www\./i

function isRealLyric(text: string): boolean {
  const cleaned = text
    .replace(/[♪♫♬♩[\]()*_-]/g, ' ')
    .replace(/\b(m[uú]sica|music|instrumental|aplausos|applause)\b/gi, ' ')
    .trim()
  return cleaned.length > 0 && !NOT_LYRICS.test(text)
}

/** Remove alucinações do Whisper em trechos instrumentais e normaliza tempos. */
export function sanitizeCaptions(captions: MusicCaption[], duration: number): MusicCaption[] {
  const rows = captions
    .map((cue) => ({
      start: Number(cue.start),
      end: Number(cue.end),
      text: String(cue.text ?? '').trim(),
    }))
    .filter(
      (cue) =>
        Number.isFinite(cue.start) &&
        Number.isFinite(cue.end) &&
        cue.end > cue.start &&
        cue.start < duration &&
        isRealLyric(cue.text),
    )
    .sort((a, b) => a.start - b.start || a.end - b.end)

  const out: MusicCaption[] = []
  let repeats = 0
  for (const cue of rows) {
    const prev = out[out.length - 1]
    if (prev && prev.text.toLowerCase() === cue.text.toLowerCase()) {
      repeats += 1
      if (repeats >= 3 && cue.start - prev.end > 4) continue
    } else {
      repeats = 0
    }
    out.push({
      start: roundTime(Math.max(0, cue.start), 2),
      end: roundTime(Math.min(duration, cue.end), 2),
      text: cue.text,
    })
  }
  return out
}

export interface PhraseSpan {
  start: number
  end: number
}

/** Frases contínuas: legendas coladas viram um único bloco que não pode ser cortado por dentro. */
export function phraseSpans(captions: MusicCaption[]): PhraseSpan[] {
  const spans: PhraseSpan[] = []
  for (const cue of [...captions].sort((a, b) => a.start - b.start)) {
    const prev = spans[spans.length - 1]
    if (prev && cue.start - prev.end < PHRASE_JOIN_GAP) {
      prev.end = Math.max(prev.end, cue.end)
    } else {
      spans.push({ start: cue.start, end: cue.end })
    }
  }
  return spans
}

export function insidePhrase(time: number, spans: PhraseSpan[], margin = PHRASE_MARGIN): boolean {
  return spans.some((span) => time > span.start + margin && time < span.end - margin)
}

function nearestOutsidePhrase(time: number, spans: PhraseSpan[], duration: number): number {
  let t = time
  for (let guard = 0; guard < 8; guard += 1) {
    const span = spans.find((item) => t > item.start + PHRASE_MARGIN && t < item.end - PHRASE_MARGIN)
    if (!span) break
    const before = span.start - 0.05
    const after = span.end + 0.05
    t = Math.abs(t - before) <= Math.abs(after - t) ? before : after
  }
  return roundTime(clampTime(t, 0, duration), 2)
}

function voiceRatio(start: number, end: number, spans: PhraseSpan[]): number {
  const length = end - start
  if (length <= 0) return 0
  let covered = 0
  for (const span of spans) {
    covered += Math.max(0, Math.min(end, span.end) - Math.max(start, span.start))
  }
  return Math.min(1, covered / length)
}

// ───────────────────────────── mapa canto × banda ─────────────────────────────

export function buildVocalMap(
  spans: PhraseSpan[],
  duration: number,
  analysis?: MusicAnalysis | null,
  samples?: Float32Array | null,
): MusicVocalRegion[] {
  if (duration <= 0) return []
  if (spans.length > 0) {
    const blocks: PhraseSpan[] = []
    for (const span of spans) {
      const prev = blocks[blocks.length - 1]
      if (prev && span.start - prev.end < BAND_MIN_GAP) prev.end = Math.max(prev.end, span.end)
      else blocks.push({ ...span })
    }
    if (blocks[0].start < BAND_MIN_GAP) blocks[0].start = 0
    const last = blocks[blocks.length - 1]
    if (duration - last.end < BAND_MIN_GAP) last.end = duration

    const regions: MusicVocalRegion[] = []
    let cursor = 0
    for (const block of blocks) {
      if (block.start - cursor > 0.05) {
        regions.push({ start: roundTime(cursor, 2), end: roundTime(block.start, 2), kind: 'banda' })
      }
      regions.push({ start: roundTime(block.start, 2), end: roundTime(block.end, 2), kind: 'canto' })
      cursor = block.end
    }
    if (duration - cursor > 0.05) {
      regions.push({ start: roundTime(cursor, 2), end: roundTime(duration, 2), kind: 'banda' })
    }
    return regions
  }

  if (!analysis) return [{ start: 0, end: roundTime(duration, 2), kind: 'banda' }]
  const heuristic = vocalRegionsFromAnalysis(analysis, samples)
  const mapped: MusicVocalRegion[] = heuristic.map((region) => ({
    start: region.start,
    end: region.end,
    kind: region.kind === 'vocal' ? 'canto' : 'banda',
  }))
  return smoothHeuristicRegions(mapped, duration)
}

/**
 * Remove oscilações curtas (< BAND_MIN_GAP) da heurística de áudio em ambos os sentidos
 * (picos breves de prato/caixa virando "canto" no meio da banda e pausas breves no meio do canto).
 */
function smoothHeuristicRegions(mapped: MusicVocalRegion[], duration: number): MusicVocalRegion[] {
  const merged: MusicVocalRegion[] = []
  for (const item of mapped) {
    if (item.end - item.start <= 0.01) continue
    const prev = merged[merged.length - 1]
    if (prev && prev.kind === item.kind) prev.end = Math.max(prev.end, item.end)
    else merged.push({ ...item })
  }
  if (merged.length === 0) return [{ start: 0, end: roundTime(duration, 2), kind: 'banda' }]

  while (merged.length > 1) {
    let shortestIdx = -1
    let shortestLen = Number.POSITIVE_INFINITY
    for (let i = 0; i < merged.length; i += 1) {
      const len = merged[i].end - merged[i].start
      if (len < BAND_MIN_GAP && len < shortestLen) {
        shortestLen = len
        shortestIdx = i
      }
    }
    if (shortestIdx < 0) break

    const current = merged[shortestIdx]
    const prev = shortestIdx > 0 ? merged[shortestIdx - 1] : null
    const next = shortestIdx < merged.length - 1 ? merged[shortestIdx + 1] : null
    if (prev && next && prev.kind === next.kind) {
      prev.end = next.end
      merged.splice(shortestIdx, 2)
    } else if (prev && next) {
      if (prev.end - prev.start >= next.end - next.start) {
        prev.end = current.end
      } else {
        next.start = current.start
      }
      merged.splice(shortestIdx, 1)
    } else if (prev) {
      prev.end = current.end
      merged.splice(shortestIdx, 1)
    } else if (next) {
      next.start = current.start
      merged.splice(shortestIdx, 1)
    } else {
      break
    }
  }

  merged[0].start = 0
  merged[merged.length - 1].end = roundTime(duration, 2)
  return merged
}

// ───────────────────────────── pontos de corte seguros ─────────────────────────────

type RawPoint = Omit<CutPoint, 'id'>

function valleyTime(analysis: MusicAnalysis | null | undefined, from: number, to: number): number {
  const mid = (from + to) / 2
  if (!analysis || analysis.energy.length === 0) return mid
  const frame = analysis.frameDuration || 0.046
  const lo = Math.max(0, Math.floor(from / frame))
  const hi = Math.min(analysis.energy.length - 1, Math.ceil(to / frame))
  if (hi <= lo) return mid
  let best = lo
  let bestValue = Number.POSITIVE_INFINITY
  for (let i = lo; i <= hi; i += 1) {
    const value =
      ((analysis.energy[i - 1] ?? analysis.energy[i]) + analysis.energy[i] + (analysis.energy[i + 1] ?? analysis.energy[i])) / 3
    if (value < bestValue) {
      bestValue = value
      best = i
    }
  }
  return clampTime(best * frame + frame / 2, from, to)
}

export function buildCutPoints(args: {
  duration: number
  spans: PhraseSpan[]
  regions: MusicVocalRegion[]
  analysis?: MusicAnalysis | null
}): CutPoint[] {
  const { duration, spans, regions, analysis } = args
  const raw: RawPoint[] = []

  for (let i = 0; i < spans.length - 1; i += 1) {
    const cur = spans[i]
    const next = spans[i + 1]
    const gap = next.start - cur.end
    if (gap >= BAND_MIN_GAP) {
      raw.push({
        time: cur.end + Math.min(0.4, gap * 0.12),
        kind: 'fim_canto',
        strength: 1,
        note: `fim do canto — começa banda de ${gap.toFixed(1)}s`,
      })
      raw.push({
        time: next.start - Math.min(0.5, gap * 0.12),
        kind: 'entrada_canto',
        strength: 1,
        note: 'a banda termina e o cantor volta',
      })
    } else if (gap >= PHRASE_JOIN_GAP) {
      raw.push({
        time: valleyTime(analysis, cur.end + gap * 0.15, next.start - gap * 0.15),
        kind: 'pausa',
        strength: clampTime(0.25 + gap / 2, 0.25, 0.95),
        note: `pausa de ${gap.toFixed(1)}s entre frases`,
      })
    }
  }

  if (spans.length > 0) {
    const first = spans[0]
    const last = spans[spans.length - 1]
    if (first.start >= BAND_MIN_GAP) {
      raw.push({
        time: first.start - Math.min(0.5, first.start * 0.12),
        kind: 'entrada_canto',
        strength: 1,
        note: 'entra o cantor depois da intro',
      })
    }
    if (duration - last.end >= BAND_MIN_GAP) {
      raw.push({
        time: last.end + Math.min(0.4, (duration - last.end) * 0.12),
        kind: 'fim_canto',
        strength: 1,
        note: 'o cantor termina e a banda fecha a faixa',
      })
    }
  }

  if (analysis) {
    const sections = detectSectionBoundaries(analysis, 40)
    for (const section of sections) {
      const region = regions.find((item) => section.time >= item.start && section.time <= item.end)
      const inBand = region?.kind === 'banda' && region.end - region.start >= 12
      const noLyrics = spans.length === 0
      if (!inBand && !noLyrics) continue
      if (region && (section.time - region.start < 4 || region.end - section.time < 4) && !noLyrics) continue
      raw.push({
        time: section.time,
        kind: 'secao',
        strength: clampTime(section.score * 0.6, 0.3, 0.6),
        note: section.reason,
      })
    }
    for (const gap of analysis.silence) {
      if (gap.end - gap.start < 0.3) continue
      const region = regions.find((item) => gap.start >= item.start && gap.end <= item.end)
      if (spans.length > 0 && region?.kind !== 'banda') continue
      raw.push({
        time: (gap.start + gap.end) / 2,
        kind: 'silencio',
        strength: clampTime(0.4 + (gap.end - gap.start) / 3, 0.4, 0.8),
        note: `silêncio de ${(gap.end - gap.start).toFixed(1)}s`,
      })
    }
  }
  if (spans.length === 0) {
    for (let i = 1; i < regions.length; i += 1) {
      raw.push({
        time: regions[i].start,
        kind: regions[i].kind === 'canto' ? 'entrada_canto' : 'fim_canto',
        strength: 0.7,
        note: regions[i].kind === 'canto' ? 'provável entrada de voz (estimada pelo áudio)' : 'provável fim da voz (estimada pelo áudio)',
      })
    }
  }

  const sorted = raw
    .filter((point) => Number.isFinite(point.time) && point.time > 1 && point.time < duration - 1)
    .filter((point) => !insidePhrase(point.time, spans))
    .sort((a, b) => a.time - b.time)
  const unique: RawPoint[] = []
  for (const point of sorted) {
    const prev = unique[unique.length - 1]
    if (prev && point.time - prev.time < 0.3) {
      if (point.strength > prev.strength) unique[unique.length - 1] = point
      continue
    }
    unique.push(point)
  }
  return unique.map((point, index) => ({
    ...point,
    id: `p${index + 1}`,
    time: roundTime(point.time, 2),
    strength: roundTime(point.strength, 2),
  }))
}

export function buildEnergyProfile(analysis: MusicAnalysis): number[] {
  const frame = analysis.frameDuration || 0.046
  const seconds = Math.max(1, Math.ceil(analysis.duration))
  const sums = new Array<number>(seconds).fill(0)
  const counts = new Array<number>(seconds).fill(0)
  analysis.energy.forEach((value, index) => {
    const bucket = Math.min(seconds - 1, Math.floor((index * frame)))
    sums[bucket] += value
    counts[bucket] += 1
  })
  const means = sums.map((sum, i) => (counts[i] > 0 ? sum / counts[i] : 0))
  const sorted = [...means].sort((a, b) => a - b)
  const p95 = sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * 0.95))] || 1
  return means.map((value) => Math.max(0, Math.min(9, Math.round((value / Math.max(p95, 1e-6)) * 9))))
}

export function buildMusicAiCutRequest(args: {
  trackId?: string
  trackName: string
  analysis: MusicAnalysis
  captions: MusicCaption[]
  samples?: Float32Array | null
}): MusicAiCutRequest {
  const duration = roundTime(args.analysis.duration, 2)
  const captions = sanitizeCaptions(args.captions, duration)
  const spans = phraseSpans(captions)
  const regions = buildVocalMap(spans, duration, args.analysis, args.samples)
  const points = buildCutPoints({ duration, spans, regions, analysis: args.analysis })
  return {
    trackId: args.trackId,
    trackName: args.trackName,
    duration,
    captions,
    lyricsSource: captions.length > 0 ? 'legenda' : 'audio',
    regions,
    points,
    energyProfile: buildEnergyProfile(args.analysis),
  }
}

// ───────────────────────────── prompt ─────────────────────────────

function fmt(seconds: number): string {
  const m = Math.floor(seconds / 60)
  const s = seconds - m * 60
  return `${m}:${s.toFixed(1).padStart(4, '0')}`
}

const PROMPT_CHAR_LIMIT = 28_000

export function buildMusicAiCutPrompt(request: MusicAiCutRequest, options: { audioPath?: string | null } = {}): string {
  const audioPath = options.audioPath ?? null
  const full = composeMusicAiCutPrompt(request, { energy: true, notes: true, audioPath })
  if (full.length <= PROMPT_CHAR_LIMIT) return full
  const noEnergy = composeMusicAiCutPrompt(request, { energy: false, notes: true, audioPath })
  if (noEnergy.length <= PROMPT_CHAR_LIMIT) return noEnergy
  return composeMusicAiCutPrompt(request, { energy: false, notes: false, audioPath })
}

function composeMusicAiCutPrompt(
  request: MusicAiCutRequest,
  include: { energy: boolean; notes: boolean; audioPath: string | null },
): string {
  const lyrics = request.captions.slice(0, MAX_PROMPT_LYRIC_LINES)
  const lyricLines =
    lyrics.length > 0
      ? lyrics.map((cue) => `[${cue.start.toFixed(2)}–${cue.end.toFixed(2)}] ${cue.text}`).join('\n')
      : '(letra indisponível — o canto foi estimado só pelo áudio)'
  const regionLines = request.regions
    .map((region) => `${region.start.toFixed(2)}–${region.end.toFixed(2)}s  ${region.kind === 'banda' ? 'BANDA (sem cantor)' : 'CANTO'}`)
    .join('\n')
  const pointLines = request.points
    .map((point) => `${point.id} | ${point.time.toFixed(2)}s | ${point.kind} | força ${point.strength.toFixed(2)}${include.notes ? ` | ${point.note}` : ''}`)
    .join('\n')
  const energyLines: string[] = []
  for (let i = 0; i < request.energyProfile.length; i += 10) {
    energyLines.push(`${fmt(i)}  ${request.energyProfile.slice(i, i + 10).join(' ')}`)
  }

  return [
    'Você é um editor musical profissional. Vai dividir uma música em cortes para produção de videoclipe (cada corte vira uma cena com LipSync do cantor ou imagem da banda).',
    ...(include.audioPath
      ? [
          `O ÁUDIO DA MÚSICA está em: ${include.audioPath}`,
          `OBRIGATÓRIO ANTES DE DECIDIR QUALQUER CORTE: use a ferramenta read_file para abrir e OUVIR o arquivo de áudio "${include.audioPath}" inteiro, do começo ao fim. Identifique pela escuta real quem canta, os instrumentos, as entradas e saídas da voz, as viradas de bateria/banda, os solos, o clima de cada parte e o final. Leia também a letra inteira para entender a história e o sentido de cada estrofe, e confirme pela escuta o mapa de canto × banda abaixo (ele vem da transcrição e pode ter pequenas imprecisões de tempo).`,
        ]
      : [
          'Você não recebeu o arquivo de áudio: trabalhe com a letra com tempos, o mapa de canto × banda e a curva de energia abaixo, e deixe isso claro em "notes".',
        ]),
    'Abaixo estão a letra com tempos, o mapa de canto × banda, os PONTOS DE CORTE SEGUROS e a curva de energia calculados pelo Atlas. Você é o editor: decide a edição com o que ouviu + entendeu da letra. Responda apenas no schema JSON pedido, em português do Brasil.',
    '',
    `Faixa: ${request.trackName}`,
    `Duração total: ${request.duration.toFixed(2)}s`,
    request.lyricsSource === 'legenda'
      ? 'Origem do mapa canto × banda: letra transcrita (confiável).'
      : 'ATENÇÃO: não há letra. O mapa canto × banda foi estimado só pelo áudio e pode errar; seja conservador e prefira pontos de força alta.',
    '',
    'REGRAS INEGOCIÁVEIS',
    '1. Os cortes cobrem a faixa INTEIRA, em ordem, sem buracos e sem sobreposição: o primeiro começa em 0, cada corte começa onde o anterior termina e o último termina em ' + request.duration.toFixed(2) + '.',
    '2. Use como fronteira, sempre que possível, o tempo exato de um ponto da lista PONTOS DE CORTE SEGUROS. Se pela escuta você perceber um ponto melhor (fim de compasso, respiro, virada), use-o: o Atlas ajusta para a pausa de frase mais próxima. Nunca escolha um tempo no meio de uma palavra ou de uma frase cantada.',
    '3. NUNCA corte uma frase ao meio. Cada verso cantado (linha da letra) fica inteiro dentro de um único corte. Um corte não pode começar nem terminar no meio de uma palavra ou de uma frase.',
    '4. Onde não há cantor (intro, interlúdio, solo, ponte instrumental, final) crie um corte próprio de BANDA (kind="banda"). Não misture um trecho longo de banda com canto no mesmo corte. A banda deve entrar e sair alinhada aos pontos fim_canto / entrada_canto.',
    '5. Entenda a letra: cada corte fecha uma ideia completa (um verso, uma estrofe, o refrão inteiro). Não separe uma pergunta da sua resposta nem uma estrofe no meio. Respeite a estrutura musical: intro, verso, pré-refrão, refrão, ponte, solo, final, com começo e fim naturais (respiração, virada de compasso, mudança de energia).',
    '6. Duração: NENHUM corte pode passar de 30 segundos (limite absoluto; cortes maiores são recusados e divididos). Em geral 8 a 25 segundos. Evite menos de 5s (só admita em intro/final curto de banda). Se um bloco de canto ou de banda for maior que 30s, divida-o em dois ou mais cortes, sempre em pontos seguros. Refrões repetidos devem ter cortes consistentes entre si.',
    '7. Dê preferência a pontos de força alta (próxima de 1.0). Pontos de força baixa só se for necessário para respeitar a duração.',
    '8. kind="canto" quando o cantor canta no corte; kind="banda" quando só a banda toca. "section" diz a parte da música (Intro, Verso 1, Refrão, Solo…).',
    '9. "reason" é uma justificativa editorial curta (ex.: "refrão completo, termina na pausa antes do solo"). Em "notes" resuma o que você ouviu e entendeu da música.',
    '',
    'MAPA CANTO × BANDA',
    regionLines,
    '',
    'LETRA COM TEMPOS (segundos)',
    lyricLines,
    '',
    'PONTOS DE CORTE SEGUROS (id | tempo | tipo | força | observação)',
    pointLines || '(nenhum — use apenas 0 e o fim, dividindo só se necessário)',
    '',
    ...(include.energy
      ? [
          'CURVA DE ENERGIA (0 = silêncio, 9 = mais forte; um valor por segundo, 10 por linha; a linha começa no tempo indicado)',
          energyLines.join('\n'),
        ]
      : []),
  ].join('\n')
}

function pick(row: Record<string, unknown>, keys: string[]): unknown {
  for (const key of keys) {
    if (row[key] !== undefined && row[key] !== null && row[key] !== '') return row[key]
  }
  return undefined
}

/** Aceita número, "12.5", "0:12", "01:12.30". */
function parseTimeValue(value: unknown): number {
  if (typeof value === 'number') return value
  if (typeof value !== 'string') return Number.NaN
  const text = value.trim().replace(',', '.').replace(/s$/i, '')
  const clock = text.match(/^(\d+):(\d+(?:\.\d+)?)$/)
  if (clock) return Number(clock[1]) * 60 + Number(clock[2])
  return Number(text)
}

const LIST_KEYS = ['cuts', 'cortes', 'segments', 'segmentos', 'trechos', 'clips', 'sections', 'secoes', 'seções', 'selected']

function findCutList(raw: unknown): unknown[] {
  if (Array.isArray(raw)) return raw
  if (!raw || typeof raw !== 'object') return []
  const row = raw as Record<string, unknown>
  for (const key of LIST_KEYS) {
    if (Array.isArray(row[key])) return row[key] as unknown[]
  }
  for (const value of Object.values(row)) {
    if (Array.isArray(value) && value.some((entry) => entry && typeof entry === 'object')) return value
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      const nested = findCutList(value)
      if (nested.length > 0) return nested
    }
  }
  return []
}

export function describeAiPayload(raw: unknown): string {
  if (Array.isArray(raw)) return `lista com ${raw.length} itens`
  if (!raw || typeof raw !== 'object') return typeof raw
  const keys = Object.keys(raw as Record<string, unknown>)
  return keys.length > 0 ? `objeto com as chaves: ${keys.slice(0, 8).join(', ')}` : 'objeto vazio'
}

export function parseMusicAiCutResponse(raw: unknown): { items: MusicAiCutItem[]; notes: string; debug: string } {
  const root = (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>
  const list = findCutList(raw)
  const parsed: Array<{ start: number; end: number; kind: string; section: string; reason: string }> = []
  for (const entry of list) {
    if (!entry || typeof entry !== 'object') continue
    const item = entry as Record<string, unknown>
    const start = parseTimeValue(pick(item, ['start', 'begin', 'from', 'inicio', 'início', 'start_time', 'startTime', 'start_sec']))
    let end = parseTimeValue(pick(item, ['end', 'stop', 'to', 'fim', 'end_time', 'endTime', 'end_sec']))
    if (!Number.isFinite(end)) {
      const length = parseTimeValue(pick(item, ['duration', 'duracao', 'duração', 'length']))
      if (Number.isFinite(start) && Number.isFinite(length)) end = start + length
    }
    if (!Number.isFinite(start)) continue
    parsed.push({
      start,
      end,
      kind: String(pick(item, ['kind', 'type', 'tipo', 'categoria']) ?? '').toLowerCase(),
      section: String(pick(item, ['section', 'secao', 'seção', 'parte', 'label', 'nome', 'name', 'title', 'titulo']) ?? '').trim(),
      reason: String(pick(item, ['reason', 'motivo', 'justificativa', 'why', 'descricao', 'descrição']) ?? '').trim(),
    })
  }
  parsed.sort((a, b) => a.start - b.start)
  const items: MusicAiCutItem[] = []
  parsed.forEach((entry, index) => {
    // Sem fim informado: o corte vai até o início do próximo.
    const end = Number.isFinite(entry.end) ? entry.end : (parsed[index + 1]?.start ?? Number.POSITIVE_INFINITY)
    if (!(end > entry.start)) return
    const kind: MusicCutKind =
      entry.kind === 'banda' || entry.kind === 'band' || entry.kind === 'instrumental'
        ? 'banda'
        : entry.kind === 'canto' || entry.kind === 'vocal' || entry.kind === 'voz' || entry.kind === 'cantor'
          ? 'canto'
          : /banda|solo|intro|interl|instrument|final/i.test(entry.section)
            ? 'banda'
            : 'canto'
    items.push({ start: entry.start, end, kind, section: entry.section, reason: entry.reason })
  })
  const notes = String(pick(root, ['notes', 'notas', 'observacoes', 'observações', 'summary', 'resumo']) ?? '').trim()
  return { items, notes, debug: describeAiPayload(raw) }
}

// ───────────────────────────── validação / refinamento ─────────────────────────────

function pointStrengthAt(time: number, points: CutPoint[]): number {
  let best = 0.4
  let bestDist = 0.35
  for (const point of points) {
    const dist = Math.abs(point.time - time)
    if (dist <= bestDist) {
      bestDist = dist
      best = point.strength
    }
  }
  return best
}

function snapBoundary(time: number, points: CutPoint[], spans: PhraseSpan[], duration: number): number {
  let best: CutPoint | null = null
  let bestScore = Number.POSITIVE_INFINITY
  for (const point of points) {
    const dist = Math.abs(point.time - time)
    if (dist > SNAP_TOLERANCE) continue
    const score = dist - point.strength
    if (score < bestScore) {
      bestScore = score
      best = point
    }
  }
  if (best) return best.time
  if (!insidePhrase(time, spans)) return roundTime(clampTime(time, 0, duration), 2)
  let wide: CutPoint | null = null
  let wideDist = 10
  for (const point of points) {
    const dist = Math.abs(point.time - time)
    if (dist < wideDist) {
      wideDist = dist
      wide = point
    }
  }
  return wide ? wide.time : nearestOutsidePhrase(time, spans, duration)
}

function pieceBoundary(target: number, tolerance: number, points: CutPoint[], spans: PhraseSpan[], duration: number): number {
  let best: CutPoint | null = null
  let bestScore = Number.POSITIVE_INFINITY
  for (const point of points) {
    const dist = Math.abs(point.time - target)
    if (dist > tolerance) continue
    const score = dist - point.strength * tolerance * 0.5
    if (score < bestScore) {
      bestScore = score
      best = point
    }
  }
  if (best) return best.time
  return nearestOutsidePhrase(target, spans, duration)
}

export function countPhraseCrossings(cuts: Array<Pick<MusicSegment, 'start' | 'end'>>, captions: MusicCaption[]): number {
  const spans = phraseSpans(captions)
  const sorted = [...cuts].sort((a, b) => a.start - b.start)
  let crossings = 0
  for (let i = 1; i < sorted.length; i += 1) {
    if (insidePhrase(sorted[i].start, spans, 0.05)) crossings += 1
  }
  return crossings
}

export function refineMusicCuts(
  items: MusicAiCutItem[],
  request: MusicAiCutRequest,
  options: { source: MusicSegmentSource; minCut?: number; maxCut?: number },
): MusicSegment[] {
  const duration = request.duration
  if (duration <= 0) return []
  const minCut = options.minCut ?? MIN_CUT_SEC
  const maxCut = options.maxCut ?? MAX_CUT_SEC
  const spans = phraseSpans(sanitizeCaptions(request.captions, duration))
  const hasLyrics = spans.length > 0
  const points = request.points

  // 1) fronteiras propostas, já encaixadas nos pontos seguros
  const proposed = new Set<number>()
  for (const item of items) {
    proposed.add(item.start)
    proposed.add(item.end)
  }
  let bounds = [...proposed]
    .filter((time) => Number.isFinite(time) && time > 0.05 && time < duration - 0.05)
    .map((time) => snapBoundary(time, points, spans, duration))
    .filter((time) => time > 0.05 && time < duration - 0.05)
    .sort((a, b) => a - b)
  bounds = bounds.filter((time, index) => index === 0 || time - bounds[index - 1] >= 0.5)

  // 2) une trechos curtos demais, removendo a fronteira mais fraca
  const edges = [0, ...bounds, duration]
  for (let guard = 0; guard < 500; guard += 1) {
    let shortest = -1
    let shortestLen = Number.POSITIVE_INFINITY
    for (let i = 0; i < edges.length - 1; i += 1) {
      const len = edges[i + 1] - edges[i]
      if (len < minCut && len < shortestLen) {
        shortest = i
        shortestLen = len
      }
    }
    if (shortest < 0 || edges.length <= 2) break
    const leftEdge = edges[shortest]
    const rightEdge = edges[shortest + 1]
    let remove: number
    if (shortest === 0) remove = shortest + 1
    else if (shortest === edges.length - 2) remove = shortest
    else {
      const leftStrength = pointStrengthAt(leftEdge, points)
      const rightStrength = pointStrengthAt(rightEdge, points)
      remove = leftStrength <= rightStrength ? shortest : shortest + 1
    }
    edges.splice(remove, 1)
  }

  // 3) divide trechos longos demais nos melhores pontos seguros
  const finalEdges: number[] = [edges[0]]
  for (let i = 0; i < edges.length - 1; i += 1) {
    const start = edges[i]
    const end = edges[i + 1]
    const len = end - start
    if (len > maxCut) {
      const pieces = Math.ceil(len / (maxCut * 0.8))
      const step = len / pieces
      let cursor = start
      for (let p = 1; p < pieces; p += 1) {
        const target = start + step * p
        const tolerance = Math.min(step * 0.4, Math.max(0.5, (maxCut - step) / 2 - 0.2))
        const cut = pieceBoundary(target, tolerance, points, spans, duration)
        if (cut - cursor >= minCut && end - cut >= minCut) {
          finalEdges.push(cut)
          cursor = cut
        }
      }
    }
    finalEdges.push(end)
  }

  // 4) monta os cortes: canto × banda pelos fatos, nome pela IA
  const segments: MusicSegment[] = []
  for (let i = 0; i < finalEdges.length - 1; i += 1) {
    const start = roundTime(finalEdges[i], 2)
    const end = roundTime(finalEdges[i + 1], 2)
    if (end - start < 0.1) continue
    let source: MusicAiCutItem | null = null
    let sourceOverlap = 0
    for (const item of items) {
      const overlap = Math.min(end, item.end) - Math.max(start, item.start)
      if (overlap > sourceOverlap) {
        sourceOverlap = overlap
        source = item
      }
    }
    let kind: MusicCutKind
    if (hasLyrics) {
      kind = voiceRatio(start, end, spans) >= 0.15 ? 'canto' : 'banda'
    } else if (source) {
      kind = source.kind
    } else {
      const region = request.regions.find((item) => (start + end) / 2 >= item.start && (start + end) / 2 <= item.end)
      kind = region?.kind ?? 'canto'
    }
    const aiAgrees = Boolean(source && source.kind === kind)
    const index = segments.length + 1
    const fallbackName = kind === 'banda' ? 'Banda' : 'Canto'
    const section = (aiAgrees && source?.section ? source.section : fallbackName).slice(0, 32)
    const segment = makeSegment(start, end, index, options.source, {
      label: `Trecho ${index} · ${section}`,
      reason:
        aiAgrees && source?.reason
          ? source.reason
          : kind === 'banda'
            ? 'Trecho só da banda (sem cantor)'
            : 'Trecho com o cantor',
      confidence: options.source === 'antigravity' ? 0.92 : 0.72,
    })
    segments.push({ ...segment, kind })
  }
  if (segments.length > 0) {
    segments[0] = { ...segments[0], start: 0 }
    segments[segments.length - 1] = { ...segments[segments.length - 1], end: roundTime(duration, 2) }
  }
  return segments
}

/** Plano sem IA: estrutura da letra + pontos seguros. Mesmas garantias de frase inteira. */
export function planMusicCutsLocally(request: MusicAiCutRequest): MusicSegment[] {
  const regions = request.regions
  const items: MusicAiCutItem[] = regions.map((region, index) => ({
    start: region.start,
    end: region.end,
    kind: region.kind,
    section:
      region.kind === 'banda'
        ? index === 0
          ? 'Intro (banda)'
          : index === regions.length - 1
            ? 'Final (banda)'
            : 'Banda'
        : 'Canto',
    reason: '',
  }))
  return refineMusicCuts(items, request, { source: 'auto' })
}

export function buildMusicCutResult(
  request: MusicAiCutRequest,
  ai: { items: MusicAiCutItem[]; notes: string } | null,
  fallbackMessage?: string,
  error?: string,
): MusicAiCutResult {
  if (ai && ai.items.length > 0) {
    const cuts = refineMusicCuts(ai.items, request, { source: 'antigravity' })
    if (cuts.length > 0) {
      const band = cuts.filter((cut) => cut.kind === 'banda').length
      return {
        usedAi: true,
        message: `Antigravity criou ${cuts.length} cortes (${cuts.length - band} de canto e ${band} de banda), sem cortar frases.`,
        notes: ai.notes || undefined,
        cuts,
      }
    }
  }
  return {
    usedAi: false,
    message: fallbackMessage ?? 'Cortes criados pela análise local, sem cortar frases.',
    error,
    cuts: planMusicCutsLocally(request),
  }
}

// ───────────────────────────── corte por tempo (sem IA) ─────────────────────────────

const TIME_CUT_MIN_FLOOR = 3
const SAFE_PHRASE_CHECK_MARGIN = 0.04

interface TimeCutNode {
  t: number
  strength: number
}

function energyAtTime(energyProfile: number[], time: number): number {
  if (energyProfile.length === 0) return 5
  const idx = Math.max(0, Math.min(energyProfile.length - 1, Math.floor(time)))
  return energyProfile[idx] ?? 5
}

function buildTimeCutNodes(
  request: MusicAiCutRequest,
  spans: PhraseSpan[],
  duration: number,
  minSec: number,
  maxSec: number,
): TimeCutNode[] {
  const hasLyrics = spans.length > 0
  const isSafe = (t: number) => !insidePhrase(t, spans, SAFE_PHRASE_CHECK_MARGIN)

  const raw: TimeCutNode[] = [
    { t: 0, strength: 1 },
    { t: duration, strength: 1 },
  ]

  for (const point of request.points) {
    if (!Number.isFinite(point.time) || point.time <= 0.5 || point.time >= duration - 0.5) continue
    if (!isSafe(point.time)) continue
    raw.push({ t: roundTime(point.time, 2), strength: clampTime(point.strength, 0.25, 1) })
  }

  for (let i = 1; i < request.regions.length; i += 1) {
    const t = roundTime(request.regions[i].start, 2)
    if (t <= 0.5 || t >= duration - 0.5) continue
    if (!isSafe(t)) continue
    raw.push({ t, strength: hasLyrics ? 0.95 : 0.65 })
  }

  const dedupe = (list: TimeCutNode[], minGap: number): TimeCutNode[] => {
    const sorted = [...list].sort((a, b) => a.t - b.t || b.strength - a.strength)
    const out: TimeCutNode[] = []
    for (const node of sorted) {
      const prev = out[out.length - 1]
      if (prev && node.t - prev.t < minGap) {
        if (prev.t > 0 && node.t < duration && node.strength > prev.strength) {
          out[out.length - 1] = node
        }
        continue
      }
      out.push(node)
    }
    if (out[0].t !== 0) out.unshift({ t: 0, strength: 1 })
    if (out[out.length - 1].t !== duration) out.push({ t: duration, strength: 1 })
    return out
  }

  const base = dedupe(raw, 0.35)
  const rangeSpan = Math.max(1, maxSec - minSec)
  const gapStep = rangeSpan < 3 ? Math.max(0.5, rangeSpan / 3) : clampTime(rangeSpan / 4, 1.0, 2.5)
  const enriched: TimeCutNode[] = [...base]

  // Preenche lacunas sem pontos musicais (ex.: sem legenda ou solos longos) com vales de energia
  // fora de qualquer frase cantada, garantindo que o DP sempre encontre cortes dentro de [min, max].
  for (let i = 0; i < base.length - 1; i += 1) {
    const left = base[i].t
    const right = base[i + 1].t
    if (right - left <= gapStep * 1.4) continue
    for (let probe = left + gapStep; probe < right - 0.5; probe += gapStep) {
      const winLo = Math.max(left + 0.45, probe - gapStep * 0.4)
      const winHi = Math.min(right - 0.45, probe + gapStep * 0.4)
      const probeTime = roundTime(probe, 2)
      let bestTime: number | null = isSafe(probeTime) ? probeTime : null
      let bestEnergy = bestTime !== null ? energyAtTime(request.energyProfile, bestTime) : Number.POSITIVE_INFINITY
      if (request.energyProfile.length > 0) {
        const secStart = Math.ceil(winLo)
        const secEnd = Math.floor(winHi)
        for (let sec = secStart; sec <= secEnd; sec += 1) {
          if (!isSafe(sec)) continue
          const e = energyAtTime(request.energyProfile, sec)
          if (bestTime === null || e < bestEnergy) {
            bestEnergy = e
            bestTime = sec
          }
        }
      }
      if (bestTime === null) continue
      const energyNorm = clampTime((Number.isFinite(bestEnergy) ? bestEnergy : 5) / 9, 0, 1)
      const strength = roundTime(0.12 + (1 - energyNorm) * 0.22, 3)
      enriched.push({ t: bestTime, strength })
    }
  }

  return dedupe(enriched, 0.35)
}

function bandDurationUpTo(time: number, regions: MusicVocalRegion[]): number {
  let acc = 0
  for (const region of regions) {
    if (region.kind !== 'banda' || region.start >= time) continue
    acc += Math.max(0, Math.min(time, region.end) - region.start)
  }
  return acc
}

function solveGlobalTimeCuts(args: {
  nodes: TimeCutNode[]
  regions: MusicVocalRegion[]
  minSec: number
  maxSec: number
  hasLyrics: boolean
  duration: number
}): number[] {
  const { nodes, regions, minSec, maxSec, hasLyrics, duration } = args
  const n = nodes.length
  if (n <= 2) return []

  const bandPrefix = nodes.map((node) => bandDurationUpTo(node.t, regions))
  const target = (minSec + maxSec) / 2
  const halfSpan = Math.max(0.5, (maxSec - minSec) / 2)
  const purityWeight = hasLyrics ? 0.85 : 0.25

  const runDp = (lo: number, hi: number): number[] | null => {
    const cost = new Array<number>(n).fill(Number.POSITIVE_INFINITY)
    const prev = new Array<number>(n).fill(-1)
    cost[0] = 0

    let leftPtr = 0
    for (let j = 1; j < n; j += 1) {
      const tj = nodes[j].t
      while (leftPtr < j && tj - nodes[leftPtr].t > hi + 1e-6) {
        leftPtr += 1
      }
      const boundaryTerm = j < n - 1 ? (0.5 - nodes[j].strength) * 0.8 : 0

      for (let i = leftPtr; i < j; i += 1) {
        const baseCost = cost[i]
        if (baseCost === Number.POSITIVE_INFINITY) continue
        const d = tj - nodes[i].t
        if (d < lo - 1e-6) break

        let rangePenalty = 0
        if (d < minSec) {
          const under = (minSec - d) / minSec
          rangePenalty = 12 * under * under + 2.5 * under
        } else if (d > maxSec) {
          const over = (d - maxSec) / maxSec
          rangePenalty = 40 * over * over + 8 * over
        }

        const clampedDev = clampTime((d - target) / halfSpan, -1.5, 1.5)
        const durationCost = clampedDev * clampedDev * 0.45

        const bandSec = bandPrefix[j] - bandPrefix[i]
        const cantoSec = Math.max(0, d - bandSec)
        const minor = Math.min(bandSec, cantoSec)
        const purityCost = minor >= BAND_MIN_GAP ? (minor / d) * purityWeight : 0

        const total = baseCost + rangePenalty + durationCost + boundaryTerm + purityCost
        if (total < cost[j]) {
          cost[j] = total
          prev[j] = i
        }
      }
    }

    if (cost[n - 1] === Number.POSITIVE_INFINITY) return null
    const bounds: number[] = []
    for (let k = prev[n - 1]; k > 0; k = prev[k]) bounds.push(nodes[k].t)
    return bounds.reverse()
  }

  return (
    runDp(minSec, maxSec) ??
    runDp(Math.max(TIME_CUT_MIN_FLOOR, minSec * 0.75), maxSec) ??
    runDp(Math.max(TIME_CUT_MIN_FLOOR, minSec * 0.5), maxSec) ??
    runDp(TIME_CUT_MIN_FLOOR, maxSec) ??
    runDp(TIME_CUT_MIN_FLOOR, maxSec * 1.35) ??
    runDp(TIME_CUT_MIN_FLOOR, duration) ??
    []
  )
}

/**
 * Corte por tempo para quem não usa o Antigravity: o usuário define o mínimo e o máximo e o Atlas
 * escolhe, entre os pontos seguros, a combinação de cortes que respeita rigorosamente o intervalo
 * pedido — priorizando pausas de frase, transições canto × banda e vales de energia.
 */
export function planMusicCutsByTime(request: MusicAiCutRequest, minSec: number, maxSec: number): MusicSegment[] {
  const duration = roundTime(request.duration, 2)
  if (duration <= 0) return []
  const min = Math.max(TIME_CUT_MIN_FLOOR, Number(minSec) || MIN_CUT_SEC)
  const max = Math.max(min + 1, Number(maxSec) || min + 1)
  const spans = phraseSpans(sanitizeCaptions(request.captions, duration))
  const hasLyrics = spans.length > 0

  const innerBounds =
    duration <= max
      ? []
      : solveGlobalTimeCuts({
          nodes: buildTimeCutNodes(request, spans, duration, min, max),
          regions: request.regions,
          minSec: min,
          maxSec: max,
          hasLyrics,
          duration,
        })

  const edges = [0, ...innerBounds, duration]
  const segments: MusicSegment[] = []
  for (let i = 0; i < edges.length - 1; i += 1) {
    const start = roundTime(edges[i], 2)
    const end = roundTime(edges[i + 1], 2)
    if (end - start < 0.1) continue

    let kind: MusicCutKind
    if (hasLyrics) {
      kind = voiceRatio(start, end, spans) >= 0.15 ? 'canto' : 'banda'
    } else {
      const bandSec = bandDurationUpTo(end, request.regions) - bandDurationUpTo(start, request.regions)
      const cantoSec = Math.max(0, end - start - bandSec)
      kind = cantoSec >= (end - start) * 0.35 ? 'canto' : 'banda'
    }

    const index = segments.length + 1
    const isFirst = i === 0
    const isLast = i === edges.length - 2
    const section =
      kind === 'banda'
        ? isFirst
          ? 'Intro (banda)'
          : isLast
            ? 'Final (banda)'
            : 'Banda'
        : 'Canto'

    const segment = makeSegment(start, end, index, 'auto', {
      label: `Trecho ${index} · ${section}`,
      reason:
        kind === 'banda'
          ? 'Trecho só da banda (sem cantor)'
          : 'Trecho com o cantor',
      confidence: hasLyrics ? 0.85 : 0.72,
    })
    segments.push({ ...segment, kind })
  }

  if (segments.length > 0) {
    segments[0] = { ...segments[0], start: 0 }
    segments[segments.length - 1] = { ...segments[segments.length - 1], end: duration }
  }
  return segments
}

/** Pega o JSON de uma resposta em texto livre (com ou sem cercas de markdown, com texto em volta). */
export function extractJsonFromText(text: string): unknown {
  const source = String(text ?? '').trim()
  if (!source) return null
  const candidates: string[] = []
  const fence = /```(?:json|JSON)?\s*([\s\S]*?)```/g
  let match: RegExpExecArray | null
  while ((match = fence.exec(source)) !== null) candidates.push(match[1].trim())
  candidates.push(source)

  const results: unknown[] = []
  for (const candidate of candidates) {
    try {
      results.push(JSON.parse(candidate))
      continue
    } catch {
      /* tenta varredura balanceada */
    }
    for (let start = 0; start < candidate.length; start += 1) {
      const open = candidate[start]
      if (open !== '{' && open !== '[') continue
      const close = open === '{' ? '}' : ']'
      let depth = 0
      let inString = false
      let escaped = false
      for (let i = start; i < candidate.length; i += 1) {
        const ch = candidate[i]
        if (inString) {
          if (escaped) escaped = false
          else if (ch === '\\') escaped = true
          else if (ch === '"') inString = false
          continue
        }
        if (ch === '"') inString = true
        else if (ch === open) depth += 1
        else if (ch === close) {
          depth -= 1
          if (depth === 0) {
            try {
              results.push(JSON.parse(candidate.slice(start, i + 1)))
            } catch {
              /* ignora trecho que não é JSON */
            }
            break
          }
        }
      }
    }
  }
  return results.find((item) => findCutList(item).length > 0) ?? results[0] ?? null
}
