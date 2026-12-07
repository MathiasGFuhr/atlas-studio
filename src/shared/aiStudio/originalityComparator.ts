export interface OriginalityCorpusInput {
  previousConcepts?: Array<{ id?: string; title: string; summaryScript?: string; artisticConcept?: string }>
  previousLocations?: string[]
  previousWardrobes?: string[]
  previousScripts?: string[]
  previousBrolls?: string[]
  rejectedScenes?: string[]
  includeKnowledgeDocExemplars?: boolean
}

export interface CandidateCreativeMaterial {
  title: string
  format: string
  artisticConcept?: string
  summaryScript: string
  locations: string[]
  wardrobeLooks: string[]
  bandParticipation?: string
  artistMovementDirection: string
  brollStrategy?: string
  researchReferences?: Array<{
    title: string
    url: string
    accessMode?: string
    visuallyInspected?: boolean
    observation?: string
    originalAdaptation?: string
  }>
  sunoStyle?: string
  registeredBandMembers?: Array<{ name: string; instrument: string }>
  webResearchAuthorized?: boolean
}

export interface OriginalityCollision {
  corpus:
    | 'previous_concepts'
    | 'previous_locations'
    | 'previous_wardrobes'
    | 'previous_scripts'
    | 'previous_brolls'
    | 'rejected_scenes'
    | 'knowledge_doc_exemplars'
  severity: 'error' | 'warning'
  matchedReference: string
  sharedSemanticClusters: string[]
  lexicalOverlapScore: number
  explanation: string
}

export interface OriginalityAuditReport {
  approved: boolean
  semanticScore: number
  isAuxiliaryIndicator: boolean
  epistemicNote: string
  collisions: OriginalityCollision[]
  researchAudit: {
    totalSources: number
    audiovisualProductionSourcesEstimate: number
    genericHomepageUrls: string[]
    passedMinimumDepth: boolean
  }
  instrumentalLineupAudit: {
    detectedStyleInstruments: string[]
    missingEligibleBandMembers: string[]
    passedLineupCheck: boolean
  }
  singerAgencyAudit: {
    hasActiveDisplacementOrProgression: boolean
    artisticallyJustifiedStillness?: boolean
    isOverlyStatic: boolean
    notes: string
  }
}

/**
 * Exemplos ilustrativos históricos de manuais ou conversas anteriores que NÃO podem ser
 * reutilizados pela IA como soluções criativas recorrentes em novas músicas.
 */
export const DEFAULT_KNOWLEDGE_EXEMPLAR_CORPUS: string[] = [
  'marceneiro idoso que repara silenciosamente a cadeira de criança na oficina de carpintaria antes do amanhecer',
  'antiga estação ferroviária restaurada de tijolos aparentes e vigas de aço rebitado',
  'oficina de bicicletas de bairro com porta de aço e pai acamado no quarto sob abajur',
  'antiga estufa botânica conservatório de vidro fosco e ferro verde-musgo oxidado',
  'costureira de bairro preparando marmita ao amanhecer e adormecendo na poltrona do ateliê de costura',
  'estrada rural de terra batida ao amanhecer com cerca de pasto enevoada e camisa de lã carvão',
  'celeiro rústico restaurado de madeira de demolição',
]

const SEMANTIC_CLUSTERS: Record<string, RegExp[]> = {
  archetype_sacred_cathedral: [/\bcatedral\b/i, /\bvitral\b/i, /\bnave de pedra\b/i, /\brecital sacro\b/i],
  archetype_rail_station_hangar: [
    /\besta[cç][aã]o ferrovi[aá]ria\b/i,
    /\bferrovi[aá]ri[ao]\b/i,
    /\bvigas de a[cç]o rebitado\b/i,
    /\btrilhos?\b/i,
    /\bceleiro restaurado\b/i,
  ],
  archetype_glass_greenhouse: [
    /\bestufa bot[aâ]nica\b/i,
    /\bestufa de vidro\b/i,
    /\bconservat[oó]rio de inverno\b/i,
    /\bferro verde[- ]musgo\b/i,
  ],
  archetype_tree_deck_sunglasses: [
    /\bdeck de madeira\b/i,
    /\bsob [aá]rvore\b/i,
    /\b[oó]culos escuros\b/i,
  ],
  archetype_four_open_landscapes: [
    /\bquatro paisagens\b/i,
    /\bcampo de trigo\b/i,
    /\bmargem de lago\b/i,
  ],
  archetype_circular_amber_or_blue_led_stage: [
    /\baudit[oó]rio circular\b/i,
    /\ban[eé]is de luz\b/i,
    /\bteto suspenso azul\b/i,
    /\bpainel de led azul\b/i,
  ],
  archetype_carpentry_or_bike_or_sewing_shop: [
    /\boficina de bicicletas?\b/i,
    /\bmarceneiro\b/i,
    /\bcarpintaria\b/i,
    /\bateli[eê].*costura\b/i,
    /\bcostureira\b/i,
  ],
  archetype_bedridden_bedroom_care: [/\bpai acamado\b/i, /\bacamad[oa]\b/i],
  banned_trivial_microtasks: [
    /\bservir [aá]gua em copo\b/i,
    /\bcortina (mexendo|balan[cç]ando) no vento\b/i,
    /\barrumar cabos\b/i,
    /\benrolar cabos\b/i,
    /\bpassagem de som\b/i,
    /\bcamarim\b/i,
    /\bguardar pastas?\b/i,
  ],
  wardrobe_teal_three_piece_suit: [/\bterno de tr[eê]s pe[cç]as\b/i, /\bterno.*azul[- ]petr[oó]leo\b/i],
  wardrobe_plain_black_shirt: [/\bcamisa preta fosca\b/i],
  wardrobe_tabaco_suede_henley: [/\bcamur[cç]a.*tabaco\b/i],
}

const STOPWORDS = new Set([
  'para',
  'como',
  'mais',
  'pelo',
  'pela',
  'com',
  'sem',
  'uma',
  'uns',
  'umas',
  'dos',
  'das',
  'nos',
  'nas',
  'que',
  'por',
  'sobre',
  'entre',
  'enquanto',
  'onde',
  'quando',
  'muito',
  'pouco',
  'toda',
  'todo',
  'todos',
  'todas',
  'este',
  'esta',
  'esse',
  'essa',
  'isso',
  'dele',
  'dela',
  'plano',
  'corte',
  'cena',
  'luz',
  'natural',
  'fosco',
  'fosca',
])

function normalizeText(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export function extractSemanticClusters(text: string): string[] {
  const matched: string[] = []
  for (const [clusterId, patterns] of Object.entries(SEMANTIC_CLUSTERS)) {
    if (patterns.some((rx) => rx.test(text))) {
      matched.push(clusterId)
    }
  }
  return matched
}

/**
 * Remove cláusulas explícitas de negação ("sem catedral", "proibido repetir deck", "zero oficina")
 * antes de extrair clusters do candidato, para não punir declarações de exclusão!
 */
function stripExplicitExclusionClauses(text: string): string {
  return text
    .replace(/\((?:sem|zero|proibid[oa]|nao repetir|exceto)[^)]*\)/gi, ' ')
    .replace(/\b(?:sem|zero|proibid[oa] repetir|nunca usar)\s+[^.;,\n]+/gi, ' ')
}

function extractContentTokens(text: string): Set<string> {
  const norm = normalizeText(text)
  const tokens = norm
    .split(' ')
    .filter((t) => t.length >= 4 && !STOPWORDS.has(t))
    .map((t) => t.slice(0, 7)) // radical aproximado PT/EN
  return new Set(tokens)
}

function jaccardSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0
  let inter = 0
  for (const item of a) {
    if (b.has(item)) inter += 1
  }
  const union = a.size + b.size - inter
  return union > 0 ? Number((inter / union).toFixed(3)) : 0
}

export function isGenericHomepageUrl(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl.trim())
    const cleanPath = u.pathname.replace(/\/+$/, '')
    return cleanPath === '' && !u.search
  } catch {
    return true
  }
}

export function auditCreativeOriginality(
  candidate: CandidateCreativeMaterial,
  corpus: OriginalityCorpusInput,
): OriginalityAuditReport {
  const collisions: OriginalityCollision[] = []

  const positiveCandidateFull = stripExplicitExclusionClauses(
    [
      candidate.title,
      candidate.artisticConcept ?? '',
      candidate.summaryScript,
      candidate.locations.join(' ; '),
      candidate.wardrobeLooks.join(' ; '),
      candidate.brollStrategy ?? '',
    ].join('\n'),
  )
  const positiveCandidateLocations = stripExplicitExclusionClauses(candidate.locations.join(' ; '))
  const positiveCandidateWardrobe = stripExplicitExclusionClauses(candidate.wardrobeLooks.join(' ; '))
  const positiveCandidateBrolls = stripExplicitExclusionClauses(
    `${candidate.summaryScript}\n${candidate.brollStrategy ?? ''}`,
  )

  const checkAgainstList = (
    candidateSlice: string,
    items: string[],
    corpusName: OriginalityCollision['corpus'],
    lexicalThreshold = 0.34,
  ) => {
    const candClusters = extractSemanticClusters(candidateSlice)
    const candTokens = extractContentTokens(candidateSlice)

    for (const ref of items) {
      if (!ref?.trim()) continue
      const refClusters = extractSemanticClusters(ref)
      const shared = candClusters.filter((c) => refClusters.includes(c))
      const lex = jaccardSimilarity(candTokens, extractContentTokens(ref))

      if (shared.length > 0 || lex >= lexicalThreshold) {
        const isHardError =
          shared.length > 0 || corpusName === 'rejected_scenes' || lex >= lexicalThreshold + 0.12
        collisions.push({
          corpus: corpusName,
          severity: isHardError ? 'error' : 'warning',
          matchedReference: ref.slice(0, 180),
          sharedSemanticClusters: shared,
          lexicalOverlapScore: lex,
          explanation:
            shared.length > 0
              ? `Colisão estrutural/semântica detectada (${shared.join(', ')}) com item do acervo "${corpusName}".`
              : `Elevada similaridade estrutural/lexical (${lex}) com item anterior de "${corpusName}".`,
        })
      }
    }
  }

  checkAgainstList(
    positiveCandidateFull,
    (corpus.previousConcepts ?? []).map(
      (c) => `${c.title} — ${c.artisticConcept ?? ''} ${c.summaryScript ?? ''}`,
    ),
    'previous_concepts',
    0.36,
  )
  checkAgainstList(positiveCandidateLocations, corpus.previousLocations ?? [], 'previous_locations', 0.32)
  checkAgainstList(positiveCandidateWardrobe, corpus.previousWardrobes ?? [], 'previous_wardrobes', 0.38)
  checkAgainstList(positiveCandidateFull, corpus.previousScripts ?? [], 'previous_scripts', 0.36)
  checkAgainstList(positiveCandidateBrolls, corpus.previousBrolls ?? [], 'previous_brolls', 0.35)
  checkAgainstList(positiveCandidateBrolls, corpus.rejectedScenes ?? [], 'rejected_scenes', 0.28)

  if (corpus.includeKnowledgeDocExemplars !== false) {
    checkAgainstList(
      positiveCandidateFull,
      DEFAULT_KNOWLEDGE_EXEMPLAR_CORPUS,
      'knowledge_doc_exemplars',
      0.32,
    )
  }

  // --- Auditoria de Profundidade da Pesquisa (URLs específicas + videoclipes reais) ---
  const refs = candidate.researchReferences ?? []
  const genericHomepageUrls = refs.map((r) => r.url).filter((u) => isGenericHomepageUrl(u))
  const audiovisualProductionSourcesEstimate = refs.filter((r) =>
    /music video|videoclipe|official video|directed by|dire[cç][aã]o|clipe|session|live|stapleton|cash|bryan|daigle|lake|mumford|johnson|song|film/i.test(
      `${r.title} ${r.observation ?? ''} ${r.url}`,
    ),
  ).length
  const passedMinimumDepth =
    candidate.webResearchAuthorized === false
      ? genericHomepageUrls.length === 0
      : refs.length >= 5 &&
        genericHomepageUrls.length === 0 &&
        audiovisualProductionSourcesEstimate >= 3

  // --- Auditoria da Formação Instrumental vs. Banda Cadastrada ---
  const styleNorm = normalizeText(candidate.sunoStyle ?? '')
  const detectedStyleInstruments: string[] = []
  const instrumentMatchers: Array<{ key: string; styleRx: RegExp; memberRx: RegExp }> = [
    {
      key: 'violao_acustico',
      styleRx: /\bacoustic guitar\b|\bfingerpick|\bviolao\b/,
      memberRx: /\bviolao\b|\bacoustic\b/,
    },
    {
      key: 'guitarra_pedal_steel_cordas',
      styleRx: /\bpedal steel\b|\belectric guitar\b|\bswells\b|\bguitarra\b/,
      memberRx: /\bguitarra\b|\bcordas\b|\bpedal\b/,
    },
    {
      key: 'bateria_brushes_caixa',
      styleRx: /\bbrushed snare\b|\bdrum|\bsnare\b|\bpercuss|\bbateria\b|\bvassourinha/,
      memberRx: /\bbateria\b|\bvassourinha|\bbrush/,
    },
    {
      key: 'piano_violino_texturas',
      styleRx: /\bpiano\b|\bviolin|\bstrings\b|\bfiddle\b|\bcello\b/,
      memberRx: /\bviolino\b|\bpiano\b|\btextura/,
    },
    {
      key: 'baixo_acustico_eletrico',
      styleRx: /\bupright bass\b|\bbass\b|\bcontrabaixo\b|\bbaixo\b/,
      memberRx: /\bbaixo\b|\bbass\b/,
    },
  ]

  for (const m of instrumentMatchers) {
    if (m.styleRx.test(styleNorm)) {
      detectedStyleInstruments.push(m.key)
    }
  }

  const missingEligibleBandMembers: string[] = []
  const requiresBandCheck = ['hybrid', 'acoustic', 'live_show', 'studio'].includes(candidate.format)
  if (requiresBandCheck && (candidate.registeredBandMembers ?? []).length > 0 && detectedStyleInstruments.length > 0) {
    const rawBandCombined = `${candidate.bandParticipation ?? ''} ; ${candidate.wardrobeLooks.join(' ; ')} ; ${candidate.summaryScript}`
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
    const bandText = normalizeText(rawBandCombined)
    for (const member of candidate.registeredBandMembers ?? []) {
      const memInstNorm = normalizeText(member.instrument)
      const memNameNorm = normalizeText(member.name)
      const isInstrumentInSong = instrumentMatchers.some(
        (im) => detectedStyleInstruments.includes(im.key) && im.memberRx.test(memInstNorm),
      )
      if (!isInstrumentInSong) continue

      const explicitlyExcluded = new RegExp(
        `\\b${memNameNorm}\\b[^.;\\n]{0,45}\\b(nao particip|ausente|remov|fora)`,
        'i',
      ).test(rawBandCombined)
      const mentionedPositively = bandText.includes(memNameNorm) && !explicitlyExcluded
      if (!mentionedPositively) {
        missingEligibleBandMembers.push(`${member.name} (${member.instrument})`)
      }
    }
  }

  // --- Auditoria de Participação Contextualizada do Cantor (permite contemplação/postura sentada quando justificada artisticamente!) ---
  const moveNorm = normalizeText(
    `${candidate.artistMovementDirection} ${candidate.artisticConcept ?? ''} ${candidate.summaryScript}`,
  )
  const hasDisplacementVerbs =
    /\bcaminh|\bdesloc|\batravess|\bpercorr|\baproxim|\btransit|\btracking\b|\bpassos?\b|\blevant/.test(
      moveNorm,
    )
  const artisticallyJustifiedStillness =
    /\bcontemplativ|\bintimist|\boracao\b|\brecolhid|\bacustic[oa] intim|\bconfessional\b|\bjustificad/.test(
      moveNorm,
    ) && !/\bimovel durante tod|\bestatic[oa] durante tod|\bsentado do inicio ao fim\b/.test(moveNorm)

  const explicitArbitraryPetrification =
    /\bimovel durante tod|\bestatic[oa] durante tod|\bsentado do inicio ao fim\b/.test(moveNorm)
  const staticOnlyTrap =
    explicitArbitraryPetrification || (!hasDisplacementVerbs && !artisticallyJustifiedStillness)

  const errorCollisions = collisions.filter((c) => c.severity === 'error')
  const penalty =
    errorCollisions.length * 0.25 +
    (collisions.length - errorCollisions.length) * 0.08 +
    (missingEligibleBandMembers.length > 0 ? 0.2 : 0) +
    (staticOnlyTrap ? 0.15 : 0)
  const semanticScore = Math.max(0, Number((1 - penalty).toFixed(2)))

  return {
    approved:
      errorCollisions.length === 0 &&
      missingEligibleBandMembers.length === 0 &&
      !staticOnlyTrap,
    semanticScore,
    isAuxiliaryIndicator: true,
    epistemicNote:
      'A pontuação do comparador semântico é um indicador heurístico auxiliar, não prova absoluta de originalidade artística.',
    collisions,
    researchAudit: {
      totalSources: refs.length,
      audiovisualProductionSourcesEstimate,
      genericHomepageUrls,
      passedMinimumDepth,
    },
    instrumentalLineupAudit: {
      detectedStyleInstruments,
      missingEligibleBandMembers,
      passedLineupCheck: missingEligibleBandMembers.length === 0,
    },
    singerAgencyAudit: {
      hasActiveDisplacementOrProgression: hasDisplacementVerbs,
      artisticallyJustifiedStillness,
      isOverlyStatic: staticOnlyTrap,
      notes: staticOnlyTrap
        ? 'Movimentação do cantor aparenta imobilidade não justificada; projete deslocamentos contextualizados ou explicite a justificativa artística contemplativa.'
        : hasDisplacementVerbs
          ? 'Participação ativa e deslocamentos contextualizados verificados.'
          : 'Performance contemplativa/ancorada artisticamente justificada verificada.',
    },
  }
}
