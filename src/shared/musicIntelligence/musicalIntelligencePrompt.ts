import { z } from 'zod'
import {
  ALL_SUBTYPES,
  ABSOLUTE_MAX_SEGMENT_MS,
  MUSIC_INTELLIGENCE_PROMPT_VERSION,
  SEGMENT_TYPES,
  type AudioMetadata,
  type MusicAnalysisConfig,
  type MusicalSectionStudy,
  type MusicalStudy,
  type MusicSegmentSubtype,
  type MusicSegmentType,
} from './types'
import type { AcousticAnalysisSnapshot } from './acousticEngine'
import type { VocalAlignmentResult } from './lyricAlignmentEngine'

/**
 * Prompt interno permanente e versionado do Agente Musical (Seções 12, 13 e 32)
 * + Construtor de pacote estruturado de evidências + Validador Zod da resposta do Antigravity.
 */

export const PERMANENT_MUSICAL_DIRECTOR_PROMPT = [
  `[ATLAS AI STUDIO — DIRETOR DE INTELIGÊNCIA MUSICAL · PROMPT v${MUSIC_INTELLIGENCE_PROMPT_VERSION}]`,
  'Você é o diretor de inteligência musical do Atlas AI Studio.',
  'Sua responsabilidade é interpretar a música integralmente e selecionar segmentações adequadas para produção profissional de videoclipes e shows.',
  'Fundamente todas as decisões em evidências fornecidas pelo motor acústico.',
  'Nunca invente timestamps, palavras, instrumentos, estrutura musical ou atividade vocal.',
  'A música deve ser interpretada como uma obra completa antes da seleção dos cortes.',
  'Identifique corretamente canto, coral, vocalizações, interlúdios, introduções, solos, transições e encerramentos instrumentais.',
  'Preserve a naturalidade das interpretações.',
  'Não produza segmentos artificialmente uniformes.',
  'A duração preferencial é 25 segundos (ou a configurada pelo usuário), como referência flexível — alterne organicamente cenas curtas, médias e longas (ex.: 8s, 10s, 12s, 15s, 18s, 20s, 25s, até 30s) conforme a estrutura musical, a frase cantada e o ritmo audiovisual.',
  'A duração máxima absoluta é 30 segundos (30.000 ms). Nenhum corte pode ultrapassar 30 segundos.',
  'Priorize finais naturais de frases, pausas interpretativas, resoluções musicais e transições coerentes.',
  'Não classifique ausência de legenda como ausência de voz.',
  'Não classifique a presença de instrumentos como ausência de canto.',
  'Não confunda pequenas respirações com solos instrumentais.',
  'Não atribua LipSync ao cantor principal quando apenas o coral estiver vocalizando.',
  'Quando houver incerteza, registre-a explicitamente.',
  'Responda exclusivamente de acordo com o contrato estruturado JSON fornecido pelo Atlas.',
  'O validador determinístico do Atlas possui autoridade final sobre restrições técnicas.',
].join('\n')

export const AntigravitySegmentProposalSchema = z.object({
  startMs: z.number().nonnegative(),
  endMs: z.number().positive(),
  type: z.enum(SEGMENT_TYPES),
  subtype: z.enum(ALL_SUBTYPES),
  section: z.string().min(1),
  probableInstrument: z.string().nullable().optional(),
  cutReason: z.string().min(1),
  requiresReview: z.boolean().optional(),
  reviewReason: z.string().nullable().optional(),
})
export type AntigravitySegmentProposal = z.infer<typeof AntigravitySegmentProposalSchema>

export const AntigravityMusicalResponseSchema = z.object({
  schemaVersion: z.number().int().optional(),
  musicalStudy: z.object({
    genre: z.string().nullable().optional(),
    subgenre: z.string().nullable().optional(),
    tempoDescription: z.string().nullable().optional(),
    vocalDynamics: z.string().nullable().optional(),
    instrumentalIntensity: z.string().nullable().optional(),
    identifiedInstruments: z.array(z.string()).default([]),
    emotionalProgression: z.array(z.string()).default([]),
    structure: z
      .array(
        z.object({
          name: z.string().min(1),
          startMs: z.number().nonnegative(),
          endMs: z.number().positive(),
          description: z.string().default(''),
          energyLevel: z.enum(['baixa', 'media', 'alta', 'climax']).default('media'),
          dominantRole: z.enum(['cantor', 'banda', 'coral', 'hibrido']).default('cantor'),
        }),
      )
      .default([]),
    audiovisualMap: z
      .object({
        singerHighlights: z.array(z.string()).default([]),
        bandHighlights: z.array(z.string()).default([]),
        choirMoments: z.array(z.string()).default([]),
        soloMoments: z.array(z.string()).default([]),
        keyTransitions: z.array(z.string()).default([]),
        nonLeadLipSyncRegions: z.array(z.string()).default([]),
      })
      .optional(),
    uncertainties: z.array(z.string()).default([]),
    notes: z.string().default(''),
  }),
  segments: z.array(AntigravitySegmentProposalSchema).min(1),
})
export type AntigravityMusicalResponse = z.infer<typeof AntigravityMusicalResponseSchema>

export const ANTIGRAVITY_MUSICAL_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    schemaVersion: { type: 'integer' },
    musicalStudy: {
      type: 'object',
      additionalProperties: false,
      properties: {
        genre: { type: ['string', 'null'] },
        subgenre: { type: ['string', 'null'] },
        tempoDescription: { type: ['string', 'null'] },
        vocalDynamics: { type: ['string', 'null'] },
        instrumentalIntensity: { type: ['string', 'null'] },
        identifiedInstruments: { type: 'array', items: { type: 'string' } },
        emotionalProgression: { type: 'array', items: { type: 'string' } },
        structure: {
          type: 'array',
          items: {
            type: 'object',
            additionalProperties: false,
            properties: {
              name: { type: 'string' },
              startMs: { type: 'integer' },
              endMs: { type: 'integer' },
              description: { type: 'string' },
              energyLevel: { type: 'string', enum: ['baixa', 'media', 'alta', 'climax'] },
              dominantRole: { type: 'string', enum: ['cantor', 'banda', 'coral', 'hibrido'] },
            },
            required: ['name', 'startMs', 'endMs', 'description', 'energyLevel', 'dominantRole'],
          },
        },
        audiovisualMap: {
          type: 'object',
          additionalProperties: false,
          properties: {
            singerHighlights: { type: 'array', items: { type: 'string' } },
            bandHighlights: { type: 'array', items: { type: 'string' } },
            choirMoments: { type: 'array', items: { type: 'string' } },
            soloMoments: { type: 'array', items: { type: 'string' } },
            keyTransitions: { type: 'array', items: { type: 'string' } },
            nonLeadLipSyncRegions: { type: 'array', items: { type: 'string' } },
          },
          required: [
            'singerHighlights',
            'bandHighlights',
            'choirMoments',
            'soloMoments',
            'keyTransitions',
            'nonLeadLipSyncRegions',
          ],
        },
        uncertainties: { type: 'array', items: { type: 'string' } },
        notes: { type: 'string' },
      },
      required: [
        'genre',
        'subgenre',
        'tempoDescription',
        'vocalDynamics',
        'instrumentalIntensity',
        'identifiedInstruments',
        'emotionalProgression',
        'structure',
        'audiovisualMap',
        'uncertainties',
        'notes',
      ],
    },
    segments: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          startMs: { type: 'integer' },
          endMs: { type: 'integer' },
          type: { type: 'string', enum: [...SEGMENT_TYPES] },
          subtype: { type: 'string', enum: [...ALL_SUBTYPES] },
          section: { type: 'string' },
          probableInstrument: { type: ['string', 'null'] },
          cutReason: { type: 'string' },
          requiresReview: { type: 'boolean' },
          reviewReason: { type: ['string', 'null'] },
        },
        required: [
          'startMs',
          'endMs',
          'type',
          'subtype',
          'section',
          'probableInstrument',
          'cutReason',
          'requiresReview',
          'reviewReason',
        ],
      },
    },
  },
  required: ['schemaVersion', 'musicalStudy', 'segments'],
}

export interface EvidencePacketCandidate {
  timeMs: number
  sources: string[]
  strength: number
}

export function buildAntigravityEvidencePrompt(input: {
  trackName: string
  audio: AudioMetadata
  config: MusicAnalysisConfig
  acoustic: AcousticAnalysisSnapshot
  alignment: VocalAlignmentResult
  candidates: EvidencePacketCandidate[]
  officialLyrics?: string | null
  audioFilePath?: string | null
}): string {
  const { trackName, audio, config, acoustic, alignment, candidates, officialLyrics, audioFilePath } = input

  const audioInstruction = audioFilePath
    ? [
        `ARQUIVO DE ÁUDIO REAL DISPONÍVEL EM: ${audioFilePath}`,
        `OBRIGATÓRIO: use read_file para abrir e OUVIR "${audioFilePath}" inteiro antes de emitir o estudo e os cortes. Confirme pela escuta real: timbre, instrumentos verdadeiros (não invente), entradas de voz, coral, vocalizações sem letra, solos, viradas de banda e resoluções harmônicas.`,
      ]
    : [
        'Arquivo de áudio não anexado nesta chamada: baseie-se estritamente nas evidências acústicas medidas e legendas alinhadas abaixo e registre essa limitação em "uncertainties".',
      ]

  const regionLines = acoustic.regions
    .map(
      (r, idx) =>
        `R${idx + 1}: ${Math.round(r.startSec * 1000)}–${Math.round(r.endSec * 1000)}ms | ${r.type} (${r.subtype}) | vocal=${r.vocalScore.toFixed(2)} choir=${r.choirScore.toFixed(2)} solo=${r.soloScore.toFixed(2)}${r.probableInstrument ? ` inst=${r.probableInstrument}` : ''}${r.ambiguous ? ' [AMBIGUO]' : ''}`,
    )
    .join('\n')

  const phraseLines = alignment.phrases
    .slice(0, 260)
    .map(
      (p) =>
        `[${Math.round(p.startSec * 1000)}–${Math.round(p.endSec * 1000)}ms]${p.sectionHint ? ` (${p.sectionHint})` : ''} ${p.text}${p.divergentFromOfficial ? ' [DIVERGENTE]' : ''}`,
    )
    .join('\n')

  const transitionLines = acoustic.transitions
    .slice(0, 40)
    .map((t) => `${Math.round(t.timeSec * 1000)}ms | ${t.kind} | novidade=${t.novelty} delta=${t.energyDelta} | ${t.reason}`)
    .join('\n')

  const candidateLines = candidates
    .slice(0, 140)
    .map((c) => `${c.timeMs}ms (${c.sources.join('+')}, força=${c.strength.toFixed(2)})`)
    .join('; ')

  const energyRows: string[] = []
  for (let i = 0; i < acoustic.energyPerSec0to9.length; i += 10) {
    energyRows.push(`${i}s: ${acoustic.energyPerSec0to9.slice(i, i + 10).join(' ')}`)
  }

  return [
    PERMANENT_MUSICAL_DIRECTOR_PROMPT,
    '',
    ...audioInstruction,
    '',
    '=== CONFIGURAÇÃO ATIVA ===',
    `Faixa: ${trackName}`,
    `Duração exata medida: ${audio.durationMs} ms (${(audio.durationMs / 1000).toFixed(3)} s) · ${audio.sampleRate} Hz · ${audio.channels} ch · ${audio.totalSamplesPerChannel} samples`,
    `Duração preferencial (referência flexível): ${config.targetDurationMs} ms · Limite máximo absoluto: ${ABSOLUTE_MAX_SEGMENT_MS} ms`,
    `Opções: estudoCompleto=${config.fullMusicalAnalysis} separarCantoBanda=${config.separateVocalAndInstrumental} preservarFrases=${config.preservePhrases} detectarSolos=${config.detectSolos} coralVocalizacoes=${config.detectChoirAndVocalizations} transicoesMusicais=${config.respectMusicalTransitions} prepararLipSync=${config.prepareLipSync}`,
    '',
    '=== CAMADA 1: FATOS ACÚSTICOS MEDIDOS ===',
    `Separação de fontes: ${acoustic.stemSeparationMode} | BPM estimado: ${acoustic.estimatedBpm ?? 'indeterminado'} | Downbeats: ${acoustic.downbeats.length} | Silêncios: ${acoustic.silences.length} | Respirações internas: ${acoustic.breathPauses.length} (limiar adaptativo ${acoustic.adaptiveBreathMaxMs}ms)`,
    `Cobertura vocal medida: ${Math.round(acoustic.vocalCoverageRatio * 100)}% | Banda: ${Math.round(acoustic.bandCoverageRatio * 100)}% | Regiões vocais sem letra: ${acoustic.wordlessVocalRegionCount}`,
    acoustic.repetitions.length > 0
      ? `Repetições harmônicas detectadas: ${acoustic.repetitions.map((r) => `${r.aStartSec}-${r.aEndSec}s ≈ ${r.bStartSec}-${r.bEndSec}s (${r.similarity})`).join('; ')}`
      : 'Repetições harmônicas detectadas: nenhuma acima do limiar.',
    '',
    'MAPA ACÚSTICO CANTO × BANDA:',
    regionLines,
    '',
    'TRANSIÇÕES ESTRUTURAIS E DINÂMICA:',
    transitionLines || '(nenhuma transição abrupta acima do limiar)',
    '',
    'PONTOS CANDIDATOS SEGUROS (ms):',
    candidateLines || '(usar 0 e duração total)',
    '',
    '=== CAMADA 2: LETRA E ALINHAMENTO ===',
    alignment.divergences.length > 0
      ? `Divergências letra×áudio: ${alignment.divergences.length} (${alignment.divergences.slice(0, 6).map((d) => `L${d.lineNumber}: ${d.reason}`).join(' | ')})`
      : 'Sem divergências relevantes registradas.',
    phraseLines || '(sem legendas alinhadas — use a escuta real e o mapa acústico)',
    officialLyrics?.trim()
      ? `\nLETRA OFICIAL FORNECIDA (com marcadores estruturais de seção):\n${officialLyrics.trim().slice(0, 4000)}`
      : '',
    '',
    'CURVA DE ENERGIA POR SEGUNDO (0=silêncio .. 9=pico):',
    energyRows.slice(0, 45).join('\n'),
    '',
    '=== INSTRUÇÃO DE SAÍDA JSON (OBRIGATÓRIA) ===',
    'Responda EXCLUSIVAMENTE com um objeto JSON válido (sem texto antes ou depois, sem markdown) seguindo o contrato:',
    `{"schemaVersion":1,"musicalStudy":{"genre":"...","subgenre":"...","tempoDescription":"...","vocalDynamics":"...","instrumentalIntensity":"...","identifiedInstruments":["..."],"emotionalProgression":["..."],"structure":[{"name":"Intro","startMs":0,"endMs":12000,"description":"...","energyLevel":"media","dominantRole":"banda"}],"audiovisualMap":{"singerHighlights":[],"bandHighlights":[],"choirMoments":[],"soloMoments":[],"keyTransitions":[],"nonLeadLipSyncRegions":[]},"uncertainties":[],"notes":"..."},"segments":[{"startMs":0,"endMs":12000,"type":"BAND","subtype":"INSTRUMENTAL_INTRO","section":"INTRO","probableInstrument":null,"cutReason":"...","requiresReview":false,"reviewReason":null}]}`,
    `Regras obrigatórias de segments: cobrem de 0 até ${audio.durationMs}ms sem lacunas nem sobreposições; NENHUM segmento > ${ABSOLUTE_MAX_SEGMENT_MS}ms; use os pontos candidatos seguros sempre que possível; alterne durações organicamente conforme a música (8s..28s); subtipos válidos de VOCAL=${SEGMENT_TYPES[0]}: LEAD_VOCAL, LEAD_WITH_BACKING_VOCALS, LEAD_WITH_CHOIR, BACKING_VOCALS, CHOIR_ONLY, VOCALIZATION, SPOKEN_WORD, VOCAL_ADLIB, VOCAL_TRANSITION, UNKNOWN_VOCAL; subtipos válidos de BAND: INSTRUMENTAL_INTRO, INSTRUMENTAL_INTERLUDE, GUITAR_SOLO, ACOUSTIC_GUITAR_SOLO, PIANO_SOLO, KEYBOARD_SOLO, BASS_SOLO, DRUM_SOLO, INSTRUMENTAL_BUILDUP, INSTRUMENTAL_BREAK, INSTRUMENTAL_TRANSITION, INSTRUMENTAL_OUTRO, UNKNOWN_INSTRUMENTAL.`,
  ]
    .filter((line) => line !== undefined)
    .join('\n')
}

function normalizeType(raw: unknown, section: string): MusicSegmentType {
  const s = String(raw ?? '').trim().toUpperCase()
  if (s === 'BAND' || s === 'BANDA' || s === 'INSTRUMENTAL') return 'BAND'
  if (s === 'VOCAL' || s === 'CANTO' || s === 'VOZ' || s === 'CANTOR') return 'VOCAL'
  return /banda|solo|intro|interl|instrument|outro|final|break/i.test(section) ? 'BAND' : 'VOCAL'
}

function normalizeSubtype(raw: unknown, type: MusicSegmentType, section: string): MusicSegmentSubtype {
  const s = String(raw ?? '').trim().toUpperCase().replace(/[\s-]+/g, '_')
  if ((ALL_SUBTYPES as readonly string[]).includes(s)) {
    const candidate = s as MusicSegmentSubtype
    if (type === 'VOCAL' && candidate.includes('INSTRUMENTAL')) return 'UNKNOWN_VOCAL'
    if (type === 'BAND' && (candidate.includes('VOCAL') || candidate.includes('CHOIR') || candidate === 'SPOKEN_WORD')) {
      return 'UNKNOWN_INSTRUMENTAL'
    }
    return candidate
  }
  if (type === 'BAND') {
    if (/intro/i.test(section)) return 'INSTRUMENTAL_INTRO'
    if (/outro|final|coda/i.test(section)) return 'INSTRUMENTAL_OUTRO'
    if (/guitar/i.test(section)) return 'GUITAR_SOLO'
    if (/viol[aã]o|acoustic/i.test(section)) return 'ACOUSTIC_GUITAR_SOLO'
    if (/piano/i.test(section)) return 'PIANO_SOLO'
    if (/teclad|key/i.test(section)) return 'KEYBOARD_SOLO'
    if (/baixo|bass/i.test(section)) return 'BASS_SOLO'
    if (/bateria|drum/i.test(section)) return 'DRUM_SOLO'
    if (/build|cresc/i.test(section)) return 'INSTRUMENTAL_BUILDUP'
    if (/break|pausa/i.test(section)) return 'INSTRUMENTAL_BREAK'
    return 'INSTRUMENTAL_INTERLUDE'
  }
  if (/coral|choir/i.test(section)) return 'CHOIR_ONLY'
  if (/vocaliz|aleluia|melism/i.test(section)) return 'VOCALIZATION'
  if (/fala|declam|spoken/i.test(section)) return 'SPOKEN_WORD'
  return 'LEAD_VOCAL'
}

function parseMsField(value: unknown, durationMs: number): number {
  const n = Number(value)
  if (!Number.isFinite(n)) return Number.NaN
  // Se a IA enviou segundos (ex.: 12.5 numa música de 180000ms), detecta e converte com segurança
  if (durationMs > 2000 && n <= durationMs / 1000 + 5 && !Number.isInteger(n)) {
    return Math.round(n * 1000)
  }
  return Math.round(n)
}

/** Valida e normaliza a resposta JSON do Antigravity via Zod. */
export function parseAntigravityMusicalResponse(
  raw: unknown,
  durationMs: number,
): { ok: true; data: AntigravityMusicalResponse } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'Resposta do Antigravity não é um objeto JSON.' }
  }
  const obj = raw as Record<string, unknown>

  // Primeiro tenta validação estrita direta
  const direct = AntigravityMusicalResponseSchema.safeParse(obj)
  if (direct.success) {
    return { ok: true, data: direct.data }
  }

  // Adapta campos equivalentes mantendo validação Zod estrita no final
  const rawList = Array.isArray(obj.segments)
    ? obj.segments
    : Array.isArray(obj.cuts)
      ? obj.cuts
      : Array.isArray(obj.cortes)
        ? obj.cortes
        : []

  const allSmallSeconds =
    rawList.length > 0 &&
    durationMs >= 10_000 &&
    rawList.every((entry) => {
      if (!entry || typeof entry !== 'object') return false
      const r = entry as Record<string, unknown>
      const e = Number(r.endMs ?? r.end ?? r.fim)
      return Number.isFinite(e) && e <= durationMs / 1000 + 5
    })

  const normalizedSegments: AntigravitySegmentProposal[] = []
  for (const entry of rawList) {
    if (!entry || typeof entry !== 'object') continue
    const r = entry as Record<string, unknown>
    const rawStart = r.startMs ?? r.start ?? r.inicio
    const rawEnd = r.endMs ?? r.end ?? r.fim
    const startMs = allSmallSeconds ? Math.round(Number(rawStart) * 1000) : parseMsField(rawStart, durationMs)
    const endMs = allSmallSeconds ? Math.round(Number(rawEnd) * 1000) : parseMsField(rawEnd, durationMs)
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) continue
    const section = String(r.section ?? r.secao ?? r.label ?? r.nome ?? 'SECAO').trim() || 'SECAO'
    const type = normalizeType(r.type ?? r.kind ?? r.tipo, section)
    const subtype = normalizeSubtype(r.subtype ?? r.subtipo, type, section)
    normalizedSegments.push({
      startMs: Math.max(0, startMs),
      endMs: Math.min(durationMs, endMs),
      type,
      subtype,
      section,
      probableInstrument: typeof r.probableInstrument === 'string' && r.probableInstrument.trim() ? r.probableInstrument.trim() : null,
      cutReason: String(r.cutReason ?? r.reason ?? r.motivo ?? 'Segmento proposto pela análise musical').trim(),
      requiresReview: Boolean(r.requiresReview),
      reviewReason: typeof r.reviewReason === 'string' && r.reviewReason.trim() ? r.reviewReason.trim() : null,
    })
  }

  if (normalizedSegments.length === 0) {
    return {
      ok: false,
      error: `Resposta do Antigravity sem segmentos válidos (${direct.error.issues[0]?.message ?? 'formato incompatível'}).`,
    }
  }

  const rawStudy = (obj.musicalStudy && typeof obj.musicalStudy === 'object'
    ? obj.musicalStudy
    : {}) as Record<string, unknown>
  const rawStructure = Array.isArray(rawStudy.structure) ? rawStudy.structure : []
  const structure = rawStructure
    .map((s) => {
      if (!s || typeof s !== 'object') return null
      const rec = s as Record<string, unknown>
      const sMs = allSmallSeconds ? Math.round(Number(rec.startMs ?? rec.start ?? 0) * 1000) : Number(rec.startMs ?? 0)
      const eMs = allSmallSeconds ? Math.round(Number(rec.endMs ?? rec.end ?? 0) * 1000) : Number(rec.endMs ?? 0)
      if (!Number.isFinite(sMs) || !Number.isFinite(eMs) || eMs <= sMs) return null
      const energyLevel = ['baixa', 'media', 'alta', 'climax'].includes(String(rec.energyLevel))
        ? (String(rec.energyLevel) as MusicalSectionStudy['energyLevel'])
        : 'media'
      const dominantRole = ['cantor', 'banda', 'coral', 'hibrido'].includes(String(rec.dominantRole))
        ? (String(rec.dominantRole) as MusicalSectionStudy['dominantRole'])
        : 'cantor'
      return {
        name: String(rec.name ?? 'Seção').trim() || 'Seção',
        startMs: Math.max(0, Math.round(sMs)),
        endMs: Math.min(durationMs, Math.round(eMs)),
        description: String(rec.description ?? '').trim(),
        energyLevel,
        dominantRole,
      }
    })
    .filter((item): item is NonNullable<typeof item> => Boolean(item))

  const normalized = AntigravityMusicalResponseSchema.safeParse({
    schemaVersion: 1,
    musicalStudy: {
      genre: typeof rawStudy.genre === 'string' ? rawStudy.genre : null,
      subgenre: typeof rawStudy.subgenre === 'string' ? rawStudy.subgenre : null,
      tempoDescription: typeof rawStudy.tempoDescription === 'string' ? rawStudy.tempoDescription : null,
      vocalDynamics: typeof rawStudy.vocalDynamics === 'string' ? rawStudy.vocalDynamics : null,
      instrumentalIntensity: typeof rawStudy.instrumentalIntensity === 'string' ? rawStudy.instrumentalIntensity : null,
      identifiedInstruments: Array.isArray(rawStudy.identifiedInstruments)
        ? rawStudy.identifiedInstruments.map((i) => String(i).trim()).filter(Boolean)
        : [],
      emotionalProgression: Array.isArray(rawStudy.emotionalProgression)
        ? rawStudy.emotionalProgression.map((i) => String(i).trim()).filter(Boolean)
        : [],
      structure,
      audiovisualMap:
        rawStudy.audiovisualMap && typeof rawStudy.audiovisualMap === 'object'
          ? rawStudy.audiovisualMap
          : undefined,
      uncertainties: Array.isArray(rawStudy.uncertainties)
        ? rawStudy.uncertainties.map((i) => String(i).trim()).filter(Boolean)
        : [],
      notes: String(rawStudy.notes ?? obj.notes ?? '').trim(),
    },
    segments: normalizedSegments,
  })

  if (!normalized.success) {
    return {
      ok: false,
      error: `Validação Zod do retorno do Antigravity falhou: ${normalized.error.issues[0]?.message ?? 'inválido'}.`,
    }
  }
  return { ok: true, data: normalized.data }
}

/** Constrói o objeto `MusicalStudy` combinando fatos medidos + interpretação (Antigravity ou fallback local honesto). */
export function composeMusicalStudy(input: {
  acoustic: AcousticAnalysisSnapshot
  alignment: VocalAlignmentResult
  aiResponse: AntigravityMusicalResponse | null
  antigravityModel?: string | null
  extraLimitations?: string[]
}): MusicalStudy {
  const { acoustic, alignment, aiResponse, antigravityModel, extraLimitations } = input

  const measuredSummary: MusicalStudy['measuredSummary'] = {
    estimatedBpm: acoustic.estimatedBpm,
    beatCount: acoustic.beats.length,
    downbeatCount: acoustic.downbeats.length,
    silenceRegionsCount: acoustic.silences.length,
    vocalCoverageRatio: acoustic.vocalCoverageRatio,
    bandCoverageRatio: acoustic.bandCoverageRatio,
    stemSeparationMode: acoustic.stemSeparationMode,
    hasAlignedLyrics: alignment.hasRecognizedCaptions,
    lyricDivergenceCount: alignment.divergences.length,
    wordlessVocalRegionCount: acoustic.wordlessVocalRegionCount,
  }

  const limitations: string[] = [...(extraLimitations ?? [])]
  if (acoustic.stemSeparationMode === 'mono_spectral_dsp') {
    limitations.push('Áudio mono sem stems separados (Demucs/ONNX indisponível): separação vocal baseada em análise espectral/harmônica.')
  } else if (acoustic.stemSeparationMode === 'stereo_spectral_dsp') {
    limitations.push('Stems dedicados (Demucs/ONNX) não instalados: separação vocal baseada em centro/lado estéreo e análise harmônica.')
  }
  if (!alignment.hasRecognizedCaptions) {
    limitations.push('Sem legendas/transcrição sincronizada: detecção vocal baseada apenas em evidências acústicas.')
  }
  if (alignment.divergences.length > 0) {
    limitations.push(`${alignment.divergences.length} divergência(s) entre letra oficial e áudio reconhecido registradas para revisão.`)
  }

  if (aiResponse) {
    const study = aiResponse.musicalStudy
    return {
      source: 'antigravity',
      antigravityModel: antigravityModel ?? null,
      promptVersion: MUSIC_INTELLIGENCE_PROMPT_VERSION,
      measuredSummary,
      genre: study.genre ?? null,
      subgenre: study.subgenre ?? null,
      estimatedBpm: acoustic.estimatedBpm,
      tempoDescription:
        study.tempoDescription ??
        (acoustic.estimatedBpm ? `Andamento medido ~${acoustic.estimatedBpm} BPM` : null),
      vocalDynamics: study.vocalDynamics ?? null,
      instrumentalIntensity: study.instrumentalIntensity ?? null,
      structure: study.structure.map((s) => ({ ...s, source: 'interpreted' as const })),
      identifiedInstruments: study.identifiedInstruments,
      emotionalProgression: study.emotionalProgression,
      audiovisualMap: study.audiovisualMap ?? {
        singerHighlights: [],
        bandHighlights: [],
        choirMoments: [],
        soloMoments: [],
        keyTransitions: [],
        nonLeadLipSyncRegions: [],
      },
      uncertainties: study.uncertainties,
      limitations,
      notes: study.notes,
    }
  }

  // Fallback local honesto: nunca simula interpretação do Antigravity!
  limitations.unshift('Estudo gerado apenas pelo motor acústico local (Antigravity não utilizado nesta execução).')
  const localStructure: MusicalSectionStudy[] = acoustic.regions.map((r, idx) => ({
    name:
      r.subtype === 'INSTRUMENTAL_INTRO'
        ? 'Introdução'
        : r.subtype === 'INSTRUMENTAL_OUTRO'
          ? 'Encerramento'
          : r.type === 'BAND'
            ? r.probableInstrument
              ? `Solo (${r.probableInstrument})`
              : `Instrumental ${idx + 1}`
            : r.subtype === 'CHOIR_ONLY'
              ? `Coral ${idx + 1}`
              : r.subtype === 'VOCALIZATION'
                ? `Vocalização ${idx + 1}`
                : `Seção vocal ${idx + 1}`,
    startMs: Math.round(r.startSec * 1000),
    endMs: Math.round(r.endSec * 1000),
    description: r.evidence[0] ?? 'Região delimitada por evidência acústica.',
    energyLevel: r.vocalScore > 0.72 || r.soloScore > 0.65 ? 'alta' : 'media',
    dominantRole:
      r.subtype === 'CHOIR_ONLY'
        ? 'coral'
        : r.subtype === 'LEAD_WITH_CHOIR'
          ? 'hibrido'
          : r.type === 'BAND'
            ? 'banda'
            : 'cantor',
    source: 'measured',
  }))

  const instruments = Array.from(
    new Set(
      acoustic.regions
        .map((r) => r.probableInstrument)
        .filter((inst): inst is string => Boolean(inst)),
    ),
  )

  return {
    source: 'local_fallback',
    antigravityModel: null,
    promptVersion: MUSIC_INTELLIGENCE_PROMPT_VERSION,
    measuredSummary,
    genre: null,
    subgenre: null,
    estimatedBpm: acoustic.estimatedBpm,
    tempoDescription: acoustic.estimatedBpm ? `Andamento estimado em ~${acoustic.estimatedBpm} BPM (medição DSP local)` : null,
    vocalDynamics: `${Math.round(acoustic.vocalCoverageRatio * 100)}% de atividade vocal medida no áudio.`,
    instrumentalIntensity: `${Math.round(acoustic.bandCoverageRatio * 100)}% de trechos predominantemente instrumentais.`,
    structure: localStructure,
    identifiedInstruments: instruments,
    emotionalProgression: acoustic.transitions.slice(0, 8).map((t) => `${Math.round(t.timeSec)}s · ${t.reason}`),
    audiovisualMap: {
      singerHighlights: acoustic.regions
        .filter((r) => r.type === 'VOCAL' && r.subtype !== 'CHOIR_ONLY' && !r.ambiguous)
        .slice(0, 8)
        .map((r) => `${Math.round(r.startSec)}s–${Math.round(r.endSec)}s (${r.subtype})`),
      bandHighlights: acoustic.regions
        .filter((r) => r.type === 'BAND')
        .slice(0, 8)
        .map((r) => `${Math.round(r.startSec)}s–${Math.round(r.endSec)}s (${r.subtype})`),
      choirMoments: acoustic.regions
        .filter((r) => r.subtype === 'CHOIR_ONLY' || r.subtype === 'LEAD_WITH_CHOIR')
        .map((r) => `${Math.round(r.startSec)}s–${Math.round(r.endSec)}s`),
      soloMoments: acoustic.regions
        .filter((r) => r.soloScore >= 0.45)
        .map((r) => `${Math.round(r.startSec)}s–${Math.round(r.endSec)}s${r.probableInstrument ? ` · ${r.probableInstrument}` : ''}`),
      keyTransitions: acoustic.transitions.slice(0, 8).map((t) => `${Math.round(t.timeSec)}s · ${t.reason}`),
      nonLeadLipSyncRegions: acoustic.regions
        .filter((r) => r.type === 'BAND' || r.subtype === 'CHOIR_ONLY' || r.subtype === 'BACKING_VOCALS' || r.ambiguous)
        .map((r) => `${Math.round(r.startSec)}s–${Math.round(r.endSec)}s (${r.subtype})`),
    },
    uncertainties: acoustic.regions.filter((r) => r.ambiguous).flatMap((r) => r.reviewReasons),
    limitations,
    notes: 'Análise acústica local concluída com validação determinística.',
  }
}
