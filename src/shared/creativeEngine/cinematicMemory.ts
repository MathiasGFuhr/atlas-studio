/**
 * Fase 8 — Atlas Cinematic Memory & Motor de Originalidade Cinematográfica.
 *
 * - Analisa timelines REAIS das produções anteriores de cada artista (nunca apenas descrições textuais).
 * - Diferencia explicitamente IDENTIDADE ARTÍSTICA (a preservar) de REPETIÇÃO EDITORIAL (a superar).
 * - Nunca obriga efeitos artificiais quando contenção e simplicidade forem a melhor solução artística.
 * - Desenvolve uma Direção Cinematográfica Original específica para cada música (11 dimensões da Seção 3).
 */

import type { EditorClipColorGrade, EditorTimeline } from '../editor/types'
import { extractTimelineStructuralSignature } from './editingAudit'
import type { RichMusicalEditingMap } from './mediaAndMusicIntelligence'
import type { TimelineStructuralSignature } from './types'

export interface ArtistApprovedPreference {
  id: string
  category: 'identity_anchor' | 'color' | 'pacing' | 'typography' | 'framing' | 'avoid'
  rule: string
  approvedAt: string
}

export interface ArtistCinematicMemoryEntry {
  entryId: string
  artistId: string
  artistName: string
  projectId: string
  projectName: string
  recordedAt: string
  narrativeStrategy: string
  paletteSummary: string
  colorGradeSample: EditorClipColorGrade | null
  typographyStyle: string
  externalStockCount: number
  customCompositionsCount: number
  signature: TimelineStructuralSignature
  userApproved: boolean
  userNotes?: string
}

export interface RepetitionPatternAlert {
  dimension: 'opening' | 'ending' | 'effects' | 'transitions' | 'titles' | 'pacing' | 'broll_ratio'
  occurrencesInRecentWindow: number
  windowSize: number
  repeatedToken: string
  recommendation: string
}

export interface ArtistRepetitionDiagnosis {
  artistId: string
  analyzedProductionsCount: number
  identityAnchorsToPreserve: string[]
  repetitionAlerts: RepetitionPatternAlert[]
  avoidRepeatingEffects: string[]
  avoidRepeatingTransitions: string[]
  avoidRepeatingTitleTemplates: string[]
  avoidRepeatingOpeningPatterns: string[]
  avoidRepeatingEndingPatterns: string[]
  simplicityPermitted: true
  summary: string
}

export interface OriginalCinematicDirectionBrief {
  briefId: string
  musicName: string
  artistName: string
  visualLanguage: string
  emotionalIntent: string
  narrativeStrategy: string
  editingRhythm: {
    cadenceDescription: string
    targetShotDurationSec: { min: number; max: number }
    restraintPreferred: boolean
    avoidMechanicalBeatCutting: true
  }
  photographicTreatment: {
    lookDescription: string
    baseColorGrade: EditorClipColorGrade
    climaxColorGrade: EditorClipColorGrade
    bridgeColorGrade: EditorClipColorGrade
  }
  cutBehavior: string
  continuityStrategy: string
  graphicElements: {
    approach: string
    useCustomCodeLab: boolean
    useHyperFramesAlpha: boolean
    typographyMood: 'editorial_minimal' | 'kinetic_expressive' | 'documentary_clean' | 'concert_bold'
    avoidTemplateIds: string[]
  }
  openingStrategy: {
    kind:
      | 'cold_open_vocal_intimacy'
      | 'atmospheric_landscape_slow_burn'
      | 'kinetic_stage_countdown'
      | 'documentary_title_card_over_motion'
      | 'visual_metaphor_double_exposure'
      | 'preserve_source_boundary'
    description: string
  }
  climaxConstruction: {
    kind:
      | 'sustained_emotional_close_hold'
      | 'multicam_progressive_acceleration'
      | 'parallel_narrative_convergence'
      | 'light_and_depth_swell'
    description: string
  }
  endingStrategy: {
    kind:
      | 'lingering_visual_silence_fade'
      | 'abrupt_dramatic_cut_to_black'
      | 'editorial_credits_roll_hyperframes'
      | 'echo_opening_visual_callback'
      | 'preserve_source_boundary'
    description: string
  }
  stockMediaNeeds: string[]
  flowExpansionOpportunities: string[]
  researchPrinciplesApplied: string[]
  memoryDifferentiationNotes: string[]
}

export function buildMemoryEntryFromTimeline(input: {
  artistId: string
  artistName: string
  projectId: string
  projectName: string
  timeline: EditorTimeline
  narrativeStrategy: string
  paletteSummary: string
  typographyStyle: string
  userApproved?: boolean
  userNotes?: string
}): ArtistCinematicMemoryEntry {
  const signature = extractTimelineStructuralSignature({
    projectId: input.projectId,
    projectName: input.projectName,
    timeline: input.timeline,
  })
  const firstGraded = input.timeline.clips.find((c) => c.colorGrade)?.colorGrade ?? null
  const externalStockCount = input.timeline.clips.filter(
    (c) => c.creativeMeta?.origin === 'stock_licensed',
  ).length
  const customCompositionsCount = input.timeline.clips.filter(
    (c) => c.creativeMeta?.origin === 'creative_code_lab' || c.creativeMeta?.origin === 'hyperframes',
  ).length

  return {
    entryId: `mem-${input.projectId}-${Date.now().toString(36)}`,
    artistId: input.artistId,
    artistName: input.artistName,
    projectId: input.projectId,
    projectName: input.projectName,
    recordedAt: new Date().toISOString(),
    narrativeStrategy: input.narrativeStrategy,
    paletteSummary: input.paletteSummary,
    colorGradeSample: firstGraded,
    typographyStyle: input.typographyStyle,
    externalStockCount,
    customCompositionsCount,
    signature,
    userApproved: Boolean(input.userApproved),
    userNotes: input.userNotes,
  }
}

/**
 * Examina as últimas produções reais do artista para detectar padrões repetitivos
 * preservando explicitamente âncoras de identidade aprovadas pelo usuário.
 */
export function diagnoseArtistRepetition(input: {
  artistId: string
  history: readonly ArtistCinematicMemoryEntry[]
  approvedPreferences?: readonly ArtistApprovedPreference[]
  recentWindow?: number
}): ArtistRepetitionDiagnosis {
  const windowSize = Math.max(2, Math.min(10, input.recentWindow ?? 5))
  const recent = [...input.history]
    .sort((a, b) => b.recordedAt.localeCompare(a.recordedAt))
    .slice(0, windowSize)

  const identityAnchorsToPreserve = (input.approvedPreferences ?? [])
    .filter((p) => p.category !== 'avoid')
    .map((p) => `[${p.category}] ${p.rule}`)

  if (recent.length < 2) {
    return {
      artistId: input.artistId,
      analyzedProductionsCount: recent.length,
      identityAnchorsToPreserve,
      repetitionAlerts: [],
      avoidRepeatingEffects: [],
      avoidRepeatingTransitions: [],
      avoidRepeatingTitleTemplates: [],
      avoidRepeatingOpeningPatterns: [],
      avoidRepeatingEndingPatterns: [],
      simplicityPermitted: true,
      summary:
        recent.length === 0
          ? 'Primeira produção registrada para este artista na Memória Cinematográfica.'
          : 'Apenas 1 produção anterior registrada; ainda sem padrão repetitivo consolidado.',
    }
  }

  const countOccurrences = (lists: string[][]): Map<string, number> => {
    const map = new Map<string, number>()
    for (const list of lists) {
      for (const item of new Set(list.filter(Boolean))) {
        map.set(item, (map.get(item) ?? 0) + 1)
      }
    }
    return map
  }

  const threshold = Math.max(2, Math.ceil(recent.length * 0.6))
  const alerts: RepetitionPatternAlert[] = []

  const openingCounts = countOccurrences(recent.map((e) => [e.signature.openingPattern]))
  const avoidRepeatingOpeningPatterns: string[] = []
  for (const [pattern, count] of openingCounts) {
    if (count >= threshold) {
      avoidRepeatingOpeningPatterns.push(pattern)
      alerts.push({
        dimension: 'opening',
        occurrencesInRecentWindow: count,
        windowSize: recent.length,
        repeatedToken: pattern,
        recommendation: `Abertura "${pattern}" repetida em ${count}/${recent.length} clipes — desenvolver estratégia de abertura diferente quando artisticamente adequado.`,
      })
    }
  }

  const endingCounts = countOccurrences(recent.map((e) => [e.signature.endingPattern]))
  const avoidRepeatingEndingPatterns: string[] = []
  for (const [pattern, count] of endingCounts) {
    if (count >= threshold) {
      avoidRepeatingEndingPatterns.push(pattern)
      alerts.push({
        dimension: 'ending',
        occurrencesInRecentWindow: count,
        windowSize: recent.length,
        repeatedToken: pattern,
        recommendation: `Encerramento "${pattern}" repetido em ${count}/${recent.length} clipes — variar o desfecho visual.`,
      })
    }
  }

  const effectCounts = countOccurrences(
    recent.map((e) => [...e.signature.globalEffectIds, ...e.signature.spanEffectIds, ...e.signature.clipEffectIds]),
  )
  const avoidRepeatingEffects: string[] = []
  for (const [fx, count] of effectCounts) {
    if (count >= threshold) {
      avoidRepeatingEffects.push(fx)
      alerts.push({
        dimension: 'effects',
        occurrencesInRecentWindow: count,
        windowSize: recent.length,
        repeatedToken: fx,
        recommendation: `Efeito "${fx}" usado em ${count}/${recent.length} clipes — substituir por tratamento fotográfico paramétrico autoral ou contenção limpa.`,
      })
    }
  }

  const transCounts = countOccurrences(recent.map((e) => e.signature.transitionIds))
  const avoidRepeatingTransitions: string[] = []
  for (const [tr, count] of transCounts) {
    if (count >= threshold) {
      avoidRepeatingTransitions.push(tr)
      alerts.push({
        dimension: 'transitions',
        occurrencesInRecentWindow: count,
        windowSize: recent.length,
        repeatedToken: tr,
        recommendation: `Transição "${tr}" repetida em ${count}/${recent.length} clipes — priorizar corte seco motivado ou transição criada sob medida.`,
      })
    }
  }

  const titleCounts = countOccurrences(recent.map((e) => e.signature.titleTemplateIds))
  const avoidRepeatingTitleTemplates: string[] = []
  for (const [tpl, count] of titleCounts) {
    if (count >= threshold) {
      avoidRepeatingTitleTemplates.push(tpl)
      alerts.push({
        dimension: 'titles',
        occurrencesInRecentWindow: count,
        windowSize: recent.length,
        repeatedToken: tpl,
        recommendation: `Template tipográfico "${tpl}" repetido em ${count}/${recent.length} clipes — alternar linguagem gráfica ou composição HyperFrames.`,
      })
    }
  }

  const shotMeans = recent.map((e) => e.signature.meanShotDurationSec)
  const spread = Math.max(...shotMeans) - Math.min(...shotMeans)
  if (recent.length >= 3 && spread < 0.7) {
    alerts.push({
      dimension: 'pacing',
      occurrencesInRecentWindow: recent.length,
      windowSize: recent.length,
      repeatedToken: `meanShot~${shotMeans[0]!.toFixed(1)}s`,
      recommendation: `Duração média dos planos quase idêntica nos últimos ${recent.length} clipes (variação ${spread.toFixed(2)}s) — moldar ritmo à respiração específica desta nova música.`,
    })
  }

  return {
    artistId: input.artistId,
    analyzedProductionsCount: recent.length,
    identityAnchorsToPreserve,
    repetitionAlerts: alerts,
    avoidRepeatingEffects,
    avoidRepeatingTransitions,
    avoidRepeatingTitleTemplates,
    avoidRepeatingOpeningPatterns,
    avoidRepeatingEndingPatterns,
    simplicityPermitted: true,
    summary:
      alerts.length > 0
        ? `Detectados ${alerts.length} padrão(ões) repetitivo(s) nos últimos ${recent.length} clipes do artista; direção ajustada para originalidade preservando identidade.`
        : `Histórico de ${recent.length} clipes apresenta boa diversidade; manter liberdade autoral.`,
  }
}

function deriveMusicGroundedStockNeeds(
  corpus: string,
  isIntimateSacred: boolean,
  isLiveShow: boolean,
): string[] {
  const needs: string[] = []
  if (/natal|bel[eé]m|estrela|manjedoura|festa no c[eé]u|noite santa|christmas|starlight/i.test(corpus)) {
    needs.push('starry night sky timelapse', 'warm christmas lights bokeh night', 'candle flame dark room')
  } else if (/muro|batalha|vit[oó]ria|fogo|poder|tempestade|guerra|clama/i.test(corpus)) {
    needs.push('dramatic storm clouds sky timelapse', 'golden sunlight breaking through dark clouds', 'ancient stone wall sunlight')
  } else if (/estrada|viagem|caminho|carta|mem[oó]ria|saudade|volta/i.test(corpus)) {
    needs.push('golden hour horizon road landscape', 'estrada amanhecer luz natural')
  } else if (/mar|oceano|onda|chuva|[aá]gua|rio/i.test(corpus)) {
    needs.push('calm ocean waves golden hour', 'rain drops window warm light')
  } else if (!isIntimateSacred && !isLiveShow) {
    needs.push('cinematic twilight sky clouds motion', 'warm golden light atmospheric silhouette')
  }
  return needs.slice(0, 3)
}

/**
 * Desenvolve uma Direção Cinematográfica Original a partir da obra real (música, letra,
 * conceito, Bíblia Visual, pesquisa e memória do artista), fugindo de presets genéricos.
 */
export function craftOriginalCinematicDirection(input: {
  musicName: string
  artistName: string
  genreOrStyle: string
  lyricsSummary?: string
  conceptSummary?: string
  visualPalette?: string
  musicalMap: RichMusicalEditingMap
  memoryDiagnosis: ArtistRepetitionDiagnosis
  researchPrinciples?: string[]
  audiovisualFormat?: import('./audiovisualFormat').AudiovisualFormatContext
}): OriginalCinematicDirectionBrief {
  const corpus = [
    input.musicName,
    input.genreOrStyle,
    input.lyricsSummary ?? '',
    input.conceptSummary ?? '',
    input.visualPalette ?? '',
  ]
    .join(' ')
    .toLowerCase()

  const bpm = input.musicalMap.estimatedBpm ?? 0
  const hasExplicitStageConcertCue =
    /\b(show|palco|arena|ao vivo|concert|plateia|est[aá]dio|turn[eê])\b/i.test(corpus)
  const hasNarrativeOrAcousticCue =
    /\b(narrativ|estrada|carta|mem[oó]ria|hist[oó]ri|document|curta|viagem|fam[ií]lia|bel[eé]m|manjedoura|deserto|profecia|bluegrass|ac[uú]stic|muro|natal|sino)\b/i.test(corpus)
  const hasCelebratoryOrUpbeatCue =
    bpm >= 104 ||
    /\b(upbeat|swing|groove|festa|celebra[cç][aã]o|alegria|dan[cç]a|vit[oó]ria|coro poderoso|brass)\b/i.test(corpus)
  const hasExplicitIntimateCue =
    input.musicalMap.overallEnergyProfile === 'intimate_contemplative' ||
    /\b(reverent|intimista|altar|ora[cç][aã]o|sil[eê]ncio|balada lenta|contemplativ)\b/i.test(corpus)

  // Só classifica como show de arena quando há evidência explícita de concerto/palco ou perfil anthemic sem caráter narrativo/acústico.
  const format = input.audiovisualFormat
  const lenses = new Set(format?.lenses ?? [])
  const isLiveShow = format
    ? lenses.has('live') && format.qcWeights.naturalness !== 3 && !lenses.has('documentary')
    : (hasExplicitStageConcertCue ||
      (input.musicalMap.overallEnergyProfile === 'high_energy_anthemic' && !hasNarrativeOrAcousticCue)) &&
    !/\b(sil[eê]ncio no altar|ora[cç][aã]o silenciosa|balada lenta)\b/i.test(corpus)
  const isIntimateSacred = !isLiveShow && (lenses.has('acoustic') || lenses.has('studio') ||
    (lenses.has('live') && format?.qcWeights.naturalness === 3) || ((!format?.primary || format.source === 'production_evidence') && !hasCelebratoryOrUpbeatCue && hasExplicitIntimateCue))
  const isNarrativeDoc = !isLiveShow && !isIntimateSacred && (format
    ? lenses.has('narrative') || lenses.has('cinematic')
    : hasNarrativeOrAcousticCue)

  // Seleciona abertura, clímax e encerramento evitando repetir os padrões recentes da memória do artista!
  const repeatedOpenings = input.memoryDiagnosis.avoidRepeatingOpeningPatterns.join(' ')
  const repeatedEndings = input.memoryDiagnosis.avoidRepeatingEndingPatterns.join(' ')

  let openingStrategy: OriginalCinematicDirectionBrief['openingStrategy']
  if (isIntimateSacred) {
    openingStrategy = repeatedOpenings.includes('fade_from_black')
      ? {
          kind: 'cold_open_vocal_intimacy',
          description:
            'Cold open direto em respiração e olhar íntimo em luz natural, atrasando o título discreto para depois da primeira frase musical.',
        }
      : {
          kind: 'atmospheric_landscape_slow_burn',
          description:
            'Abertura contemplativa em plano longo silencioso saindo da sombra para luz natural equilibrada, valorizando a presença sem efeitos artificiais.',
        }
  } else if (isLiveShow) {
    openingStrategy = repeatedOpenings.includes('motion:')
      ? {
          kind: 'kinetic_stage_countdown',
          description:
            'Use o primeiro gesto musical legível para apresentar a relação espacial entre o intérprete e os músicos disponíveis.',
        }
      : {
          kind: 'kinetic_stage_countdown',
          description:
            'Abertura de espetáculo ao vivo unindo energia de palco, iluminação cênica motivada real e tipografia cinética integrada à entrada da banda.',
        }
  } else if (isNarrativeDoc) {
    openingStrategy = repeatedOpenings.includes('fade_from_black')
      ? {
          kind: 'visual_metaphor_double_exposure',
          description:
            'Abertura autoral com dupla exposição sutil (Creative Code Lab) entre fotografia/paisagem documental e o intérprete.',
        }
      : {
          kind: 'documentary_title_card_over_motion',
          description:
            'Abertura de curta-metragem com filmagem atmosférica licenciada e título editorial limpo em HyperFrames alpha.',
        }
  } else {
    openingStrategy = {
      kind: 'documentary_title_card_over_motion',
      description: 'Abertura autoral guiada pelo motivo melódico inicial sem repetir fórmulas anteriores.',
    }
  }

  let climaxConstruction: OriginalCinematicDirectionBrief['climaxConstruction']
  if (isIntimateSacred) {
    climaxConstruction = {
      kind: 'sustained_emotional_close_hold',
      description:
        'Em vez de acelerar cortes no clímax, sustentar um plano fechado expressivo com elevação luminosa sutil e corte cirúrgico apenas na respiração vocal.',
    }
  } else if (isLiveShow) {
    climaxConstruction = {
      kind: 'multicam_progressive_acceleration',
      description:
        'Ajuste a cobertura e a cadência às mudanças reais da execução. Use ângulos documentados de palco e banda e reações do mesmo evento quando disponíveis.',
    }
  } else {
    climaxConstruction = {
      kind: 'parallel_narrative_convergence',
      description:
        'Montagem paralela convergindo arco narrativo (B-roll + stock documental) com a interpretação vocal no pico dramático.',
    }
  }

  let endingStrategy: OriginalCinematicDirectionBrief['endingStrategy']
  if (isIntimateSacred) {
    endingStrategy = repeatedEndings.includes('fade_to_black')
      ? {
          kind: 'echo_opening_visual_callback',
          description:
            'Encerramento em rima visual retornando ao enquadramento íntimo de abertura com resolução silenciosa limpa.',
        }
      : {
          kind: 'lingering_visual_silence_fade',
          description:
            'Sustentar o último acorde em plano sereno com dissipação orgânica e assinatura discreta sem créditos pesados.',
        }
  } else if (isLiveShow) {
    endingStrategy = {
      kind: 'abrupt_dramatic_cut_to_black',
      description:
        'Corte dramático seco no impacto final do prato/acorde seguido de encerramento editorial curto de palco.',
    }
  } else {
    endingStrategy = {
      kind: 'editorial_credits_roll_hyperframes',
      description:
        'Encerramento cinematográfico de curta-metragem com créditos autorais em HyperFrames sobre atmosfera residual.',
    }
  }

  if (lenses.has('documentary') || lenses.has('album')) {
    openingStrategy = { kind: 'preserve_source_boundary', description: 'Preserve a abertura disponível enquanto a ordem, a procedência e os limites da sequência são verificados.' }
    endingStrategy = { kind: 'preserve_source_boundary', description: 'Preserve a cauda captada e os limites existentes até comparar a saída com a faixa ou o registro adjacente.' }
  }

  // Tratamento fotográfico paramétrico autoral (cada obra ganha sua própria curva de cor real!)
  const photographicTreatment = isIntimateSacred
    ? {
        lookDescription: 'Luz natural quente de película íntima: contraste orgânico suave, pele fiel e baixas luzes aveludadas sem neon.',
        baseColorGrade: {
          exposure: -0.04,
          contrast: 1.05,
          saturation: 0.9,
          temperature: 5600,
          shadows: { r: 0.02, g: 0.01, b: -0.02 },
          lookName: 'Intimate Natural Warmth',
        },
        climaxColorGrade: {
          exposure: 0.08,
          contrast: 1.08,
          saturation: 0.98,
          temperature: 5400,
          highlights: { r: 0.04, g: 0.02, b: -0.01 },
          lookName: 'Intimate Golden Lift',
        },
        bridgeColorGrade: {
          exposure: -0.1,
          contrast: 1.02,
          saturation: 0.84,
          temperature: 6100,
          lookName: 'Intimate Quiet Breath',
        },
      }
    : isLiveShow
      ? {
          lookDescription: 'Fotografia de show de arena: alto contraste limpo, resposta vibrante nos refrões e separação palco/plateia.',
          baseColorGrade: {
            exposure: 0.02,
            contrast: 1.18,
            saturation: 1.14,
            temperature: 6900,
            shadows: { r: -0.02, g: 0, b: 0.04 },
            lookName: 'Arena Stage Contrast',
          },
          climaxColorGrade: {
            exposure: 0.14,
            contrast: 1.24,
            saturation: 1.25,
            temperature: 5900,
            highlights: { r: 0.05, g: 0.03, b: 0.01 },
            lookName: 'Arena Climax Flare',
          },
          bridgeColorGrade: {
            exposure: -0.08,
            contrast: 1.15,
            saturation: 0.92,
            temperature: 7600,
            lookName: 'Arena Blue Spotlight',
          },
        }
      : {
          lookDescription: 'Estética cinematográfica narrativa 35mm: micro-contraste equilibrado, matizes terrosos e evolução tonal por ato.',
          baseColorGrade: {
            exposure: 0,
            contrast: 1.11,
            saturation: 0.93,
            temperature: 6200,
            shadows: { r: -0.01, g: 0.01, b: 0.02 },
            lookName: 'Narrative 35mm Filmic',
          },
          climaxColorGrade: {
            exposure: 0.06,
            contrast: 1.16,
            saturation: 1.06,
            temperature: 5700,
            lookName: 'Narrative Emotional Peak',
          },
          bridgeColorGrade: {
            exposure: -0.06,
            contrast: 1.07,
            saturation: 0.8,
            temperature: 7100,
            lookName: 'Narrative Memory Cool',
          },
        }

  const restraintPreferred = isIntimateSacred

  return {
    briefId: `dir-${Date.now().toString(36)}`,
    musicName: input.musicName,
    artistName: input.artistName,
    visualLanguage: format?.primary ? `${format.primary} — ${format.direction[0] ?? 'linguagem definida no briefing'}` : isIntimateSacred
      ? 'Cinema contemplativo intimista — planos sustentados, luz motivada, zero pirotecnia gratuita.'
      : isLiveShow
        ? 'Espetáculo multicâmera dinâmico — energia crescente, impacto visual controlado e presença de palco.'
        : 'Curta-metragem narrativo emocional — fusão de performance, simbolismo visual, arquivo licenciado e atmosfera.',
    emotionalIntent: isIntimateSacred
      ? 'Reverência, proximidade humana e entrega sincera.'
      : isLiveShow
        ? 'Catarse coletiva, força rítmica e celebração expansiva.'
        : 'Nostalgia, jornada emocional e transformação narrativa.',
    narrativeStrategy: isIntimateSacred
      ? 'Acompanhar a interpretação vocal como fio condutor absoluto, usando respiros visuais mínimos.'
      : isLiveShow
        ? 'Construir escalada progressiva de energia entre versos contidos, refrões amplos e explosão final.'
        : 'Intercalar história visual em paralelo à letra com metáforas concretas e transições motivadas.',
    editingRhythm: {
      cadenceDescription: isIntimateSacred
        ? 'Planos longos (5–11s), cortes secos discretos em respirações naturais.'
        : isLiveShow
          ? 'Cadência elástica: versos médios (2.5–5s) acelerando para cortes ágeis (1.4–3.2s) nos refrões e clímax.'
          : 'Ritmo narrativo orgânico (3.5–7.5s) acompanhando as frases musicais e viradas dramáticas.',
      targetShotDurationSec: isIntimateSacred
        ? { min: 5.0, max: 11.0 }
        : isLiveShow
          ? { min: 1.4, max: 4.5 }
          : { min: 3.5, max: 7.5 },
      restraintPreferred,
      avoidMechanicalBeatCutting: true,
    },
    photographicTreatment,
    cutBehavior: isIntimateSacred
      ? 'Cortes secos limpos e orgânicos; proibido flash/shake/glitch; dissolve apenas se motivado por passagem de tempo.'
      : isLiveShow
        ? 'Cortes secos precisos em LipSync, punch-in multicâmera em takes longos e transições cinéticas apenas em viradas de ato.'
        : 'Match cuts de movimento/luz entre performance e B-roll, com transição autoral desenhada sob medida na virada da ponte.',
    continuityStrategy:
      'Auditar luminância e temperatura de cor entre planos adjacentes via Media Intelligence, compensando saltos com colorGrade paramétrico.',
    graphicElements: {
      approach: isIntimateSacred
        ? 'Minimalismo tipográfico silencioso: apenas título discreto e encerramento sereno sem overlays invasivos.'
        : isLiveShow
          ? 'Embalagem de show vibrante com destaque cinético pontual nos refrões e visualizador reativo sutil quando pertinente.'
          : 'Tipografia editorial de cinema em HyperFrames alpha + composição programável pontual para transição narrativa.',
      useCustomCodeLab: !isIntimateSacred,
      useHyperFramesAlpha: true,
      typographyMood: isIntimateSacred
        ? 'editorial_minimal'
        : isLiveShow
          ? 'concert_bold'
          : 'documentary_clean',
      avoidTemplateIds: [...input.memoryDiagnosis.avoidRepeatingTitleTemplates],
    },
    openingStrategy,
    climaxConstruction,
    endingStrategy,
    stockMediaNeeds: format?.requireDeliberateExpansion ? [] : deriveMusicGroundedStockNeeds(corpus, isIntimateSacred, isLiveShow),
    flowExpansionOpportunities: format?.requireDeliberateExpansion ? [] : isNarrativeDoc
      ? ['Cena narrativa cinematográfica conectando simbolismo da letra e atmosfera da obra']
      : isLiveShow
        ? ['Plano cinematográfico complementar ampliando celebração, atmosfera e dinamismo do refrão']
        : [],
    researchPrinciplesApplied: (input.researchPrinciples ?? []).slice(0, 4),
    memoryDifferentiationNotes: input.memoryDiagnosis.repetitionAlerts.map((a) => a.recommendation),
  }
}
