/**
 * Atlas Studio — Política Global Compartilhada de Realismo Fotográfico Natural
 * e Cinematografia Profissional (Imagens de Referência, Frames Iniciais, Veo 3 B-rolls,
 * Expansão Cinematográfica, QC Visual e Pós-Produção).
 *
 * Princípios centrais:
 * - Padrão global: REALISMO FOTOGRÁFICO NATURAL com iluminação fisicamente plausível,
 *   atmosfera limpa, texturas autênticas, exposição equilibrada e identidade visual própria.
 * - Elimina a inclusão automática e indiscriminada de partículas flutuantes, poeira decorativa,
 *   raios volumétricos exagerados, névoa/haze artificial, faíscas, brasas soltas, bloom e flares.
 * - Preserva integralmente fenômenos naturais fisicamente justificados pelo contexto da cena
 *   (chuva em tempestade, neve no inverno, fumaça/brasas de fogueira real, poeira de veículo em
 *   estrada de terra, névoa natural de montanha/vale/costa, fumaça de palco explicitamente prevista).
 * - Idempotente: nunca duplica diretrizes equivalentes nem gera instruções conflitantes.
 * - Nunca injeta parâmetros de negative prompt (`Negative prompt:`, `--no`) incompatíveis com o Flow.
 */

export const GLOBAL_IMAGE_PHOTOREALISM_DIRECTIVE =
  'Natural photorealistic cinematography with physically accurate lighting, authentic materials, realistic shadows, balanced exposure, clean atmosphere and professional photographic composition. The environment must appear genuinely photographed, without artificial floating particles, airborne dust, decorative sparkles, glowing embers, added haze, artificial fog or exaggerated volumetric light beams. Preserve natural environmental characteristics and avoid unnecessary atmospheric embellishments.'

export const GLOBAL_VEO3_ANIMATION_REALISM_DIRECTIVE =
  'Create an authentic live-action cinematic shot with natural, physically plausible motion, realistic environmental behavior and consistent lighting. Maintain a clean and clear atmosphere. Preserve the original environment, composition, materials and visual identity. Do not introduce artificial airborne particles, floating dust, glowing embers, sparkles, decorative debris, added fog, artificial smoke, exaggerated light rays or atmospheric overlays. Animate only elements that naturally belong to the scene. Avoid artificial visual embellishments. The result must resemble professionally captured real-world footage.'

export const PERMANENT_PHOTOREALISTIC_CLEAN_ATMOSPHERE_DIRECTIVE =
  'PADRÃO GLOBAL DE REALISMO FOTOGRÁFICO NATURAL: Toda produção deve apresentar aparência de filmagem real realizada com câmera profissional — iluminação fisicamente plausível, atmosfera limpa e natural, texturas autênticas, sombras reais, profundidade de campo coerente e identidade visual própria para cada música. PROIBIDO incluir automaticamente partículas flutuantes (floating particles), poeira suspensa decorativa (airborne dust / dust motes), brasas soltas (floating embers), faíscas/brilhos (sparkles / magical particles), névoa/haze/fumaça artificial sem origem física, raios volumétricos exagerados (volumetric shafts / god rays), flares artificiais, glow onírico ou bloom excessivo como sinônimo de qualidade cinematográfica. Fenômenos naturais reais (chuva em tempestade, neve no inverno, fumaça de fogueira real, poeira levantada por veículo em estrada de terra, névoa natural de montanha/litoral ou fumaça de palco explicitamente prevista no conceito) só são permitidos quando fisicamente motivados pelo cenário e pela narrativa.'

export type JustifiedNaturalPhenomenon =
  | 'rain_storm'
  | 'winter_snow'
  | 'real_fire_smoke_embers'
  | 'vehicle_dirt_road_dust'
  | 'natural_mountain_or_coastal_fog'
  | 'explicit_stage_smoke'

export interface RealismPolicyInput {
  prompt: string
  artisticContext?: string | null
  explicitArtisticExceptions?: string[]
}

export interface AppliedRealismPolicyResult {
  prompt: string
  originalPrompt: string
  strippedExpressions: string[]
  justifiedPhenomena: JustifiedNaturalPhenomenon[]
  directiveApplied: boolean
  alreadyHadEquivalentDirective: boolean
  changed: boolean
}

export interface AtmosphericPromptAuditIssue {
  code:
    | 'UNSOLICITED_ATMOSPHERIC_CLICHE'
    | 'CONFLICTING_ATMOSPHERIC_INSTRUCTION'
    | 'DUPLICATE_REALISM_DIRECTIVE'
    | 'UNSUPPORTED_NEGATIVE_PROMPT_SYNTAX'
  severity: 'error' | 'warning'
  matched: string
  message: string
}

export interface AtmosphericPromptAuditReport {
  clean: boolean
  justifiedPhenomena: JustifiedNaturalPhenomenon[]
  issues: AtmosphericPromptAuditIssue[]
  hasRealismDirective: boolean
  directiveOccurrences: number
}

export const UNSOLICITED_POST_PRODUCTION_ATMOSPHERIC_EFFECT_IDS = [
  'bits-particles',
  'godray',
  'mist',
  'bloom',
  'glow',
  'bits-aurora',
  'dream',
] as const

export const UNSOLICITED_POST_PRODUCTION_ATMOSPHERIC_TRANSITION_IDS = [
  'bloom-dissolve',
  'smoke',
  'heat-haze',
  'lens-flare',
  'dreamy-zoom',
] as const

export const UNSOLICITED_POST_PRODUCTION_ATMOSPHERIC_ANIMATION_IDS = [
  'combo-glow',
  'out-smoke',
] as const

const PROTECTED_HEADER_PREFIXES = [
  /^VISUAL REFERENCE BINDING \([^)]*\):[^\n]*\n\n/i,
  /^OFFICIAL SINGER IDENTITY LOCK[^\n]*\n\n?/i,
  /^OFFICIAL MUSICIAN IDENTITY LOCK[^\n]*\n\n?/i,
]

/**
 * Remove cláusulas negadas ("without ...", "do not introduce ...", "no ...", "avoid ...", "zero ...")
 * apenas para análise/auditoria de termos positivos — evita falsos positivos na própria diretriz de realismo.
 */
const NEGATED_ATMOSPHERIC_CLAUSE_RX =
  /\b(?:do\s+not\s+(?:introduce|add|include|use|generate|create)|never\s+(?:introduce|add|include|use)|without|avoid(?:ing)?|free\s+of|devoid\s+of|no(?=\s+(?:artificial|fake|synthetic|decorative|floating|ambient|airborne|excessive|heavy|thick|dense|visible|stray|unmotivated|golden|warm|volumetric|cinematic|stage|digital|added|extra|background|foreground|dust|haze|fog|mist|smoke|particles?|motes?|glitter|sparkles?|sparks?|rays?|shafts?|beams?|bloom|glow|halo|flare|bokeh|grain|noise|artifacts?|rain|snow|steam|clouds?)\b)|zero|sem|nada\s+de|n[aã]o\s+(?:incluir|introduzir|adicionar|usar|gerar|criar)|evit(?:ar|ando)|livre\s+de|isento\s+de|aus[eê]ncia\s+de)\s+[^.;!\n]+/gi

export function stripNegatedAtmosphericClauses(text: string): string {
  return String(text ?? '')
    .replace(NEGATED_ATMOSPHERIC_CLAUSE_RX, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Detecta fenômenos naturais fisicamente motivados e justificados pelo contexto da cena (Seção 7).
 * Nunca libera partículas decorativas genéricas em ambientes internos ou cenas comuns.
 */
export function detectJustifiedNaturalPhenomena(input: {
  prompt?: string | null
  artisticContext?: string | null
  explicitArtisticExceptions?: string[]
}): JustifiedNaturalPhenomenon[] {
  const promptPositive = stripNegatedAtmosphericClauses(String(input.prompt ?? ''))
  const contextPositive = stripNegatedAtmosphericClauses(String(input.artisticContext ?? ''))
  const exceptionsText = (input.explicitArtisticExceptions ?? []).join(' ')
  const combined = `${promptPositive}\n${contextPositive}\n${exceptionsText}`
  const found: JustifiedNaturalPhenomenon[] = []
  const add = (p: JustifiedNaturalPhenomenon) => {
    if (!found.includes(p)) found.push(p)
  }

  // 1. Chuva em tempestade / cena chuvosa real (ignora estruturas de proteção como "rain cover" e respeita proibições explícitas de chuva/umidade como "completely dry" / "zero moisture")
  const rawCombinedForNegation = `${String(input.prompt ?? '')}\n${String(input.artisticContext ?? '')}`
  const rainExplicitlyForbidden =
    /\b(?:no\s+rain|without\s+rain|zero\s+rain|zero\s+moisture|zero\s+puddles?|completely\s+dry|bone[-\s]?dry|100%\s+sec[oa]|completamente\s+sec[oa]|piso\s+sec[oa]|p[aá]tio\s+(?:completamente\s+)?sec[oa]|sem\s+chuva|nada\s+de\s+chuva|sem\s+umidade|sem\s+po[cç]as?)\b/i.test(
      rawCombinedForNegation,
    )
  const combinedWithoutRainProtection = combined.replace(
    /\b(?:rain\s*(?:cover|canopy|roof|shelter|shield|guard|barrier|gutter|drain|jacket|coat|boots?|protection|proof)|cobertura\s+(?:contra|de)\s+chuva|prote[cç][aã]o\s+contra\s+chuva|abrigo\s+(?:contra|da)\s+chuva|calha\s+de\s+chuva|capa\s+de\s+chuva)\b/gi,
    ' ',
  )
  if (
    !rainExplicitlyForbidden &&
    /\b(rain|rainy|raining|raindrops?|rainstorm|downpour|thunderstorm|stormy|drizzle|rain[-\s]?streaked|chuva|chuvosa?|tempestade|garoa|pingos\s+de\s+chuva)\b/i.test(
      combinedWithoutRainProtection,
    )
  ) {
    add('rain_storm')
  }

  // 2. Neve em paisagem de inverno (ignora metáforas musicais como "snowy cinematic strings" e respeita proibições explícitas como "nada de neve" / "no snow")
  const snowExplicitlyForbidden = /\b(?:no\s+snow|without\s+snow|nada\s+de\s+neve|sem\s+neve)\b/i.test(
    rawCombinedForNegation,
  )
  const combinedWithoutMusicalSnowMetaphor = combined.replace(
    /\bsnowy\s+(?:cinematic\s+)?(?:strings|synth|pads?|bells?|chords?|melody|arrangement|orchestra|chimes?)\b/gi,
    ' ',
  )
  if (
    !snowExplicitlyForbidden &&
    /\b(snow|snowing|snowfall|snowflakes?|blizzard|winter\s+storm|snowy|neve|nevando|nevasca|inverno\s+com\s+neve)\b/i.test(
      combinedWithoutMusicalSnowMetaphor,
    )
  ) {
    add('winter_snow')
  }

  // 3. Fumaça / brasas reais de fogueira, lareira ou fogo físico visível
  if (
    /\b(campfire|bonfire|fireplace|wood\s+fire|hearth\s+fire|hearth\s+niche|brazier|burning\s+logs?|burning\s+wood|firepit|fire\s+pit|fogueira|lareira|braseiro|lenha\s+queimando|chama\s+real)\b/i.test(
      combined,
    )
  ) {
    add('real_fire_smoke_embers')
  }

  // 4. Poeira fisicamente levantada por veículo / rodas / cavalos em estrada de terra
  if (
    /\b((?:car|truck|vehicle|jeep|pickup|motorcycle|wheels?|tires?|hooves|horse|ve[ií]culo|carro|caminh[aã]o|moto|rodas?|pneus?)[^.;\n]{0,60}(?:dust|poeira)|(?:dust|poeira)\s+(?:kicked\s+up|stirred\s+up|rising\s+from|trail(?:ing)?\s+behind|levantada)\s+(?:by\s+)?(?:a\s+|the\s+)?(?:car|truck|vehicle|wheels?|tires?|dirt\s+road|gravel\s+road|ve[ií]culo|carro|estrada\s+de\s+terra)|(?:dirt|gravel|unpaved)\s+road\s+dust|poeira\s+(?:na|da)\s+estrada\s+de\s+terra)\b/i.test(
      combined,
    )
  ) {
    add('vehicle_dirt_road_dust')
  }

  // 5. Névoa natural em montanha / vale / serra / floresta / lago / costa ao amanhecer
  const hasNaturalOutdoorFogSetting =
    /\b(mountain|mountains|highland|ridge|valley|peak|cliff|forest|pine\s+forest|lake|river|ocean|sea|coast|coastal|shore|cliffside|hillside|meadow|montanha|montanhas|serra|vale|floresta|lago|rio|mar|litoral|costa)\b/i.test(
      combined,
    )
  const mentionsNaturalMistOrFog =
    /\b(morning\s+(?:fog|mist)|natural\s+(?:fog|mist)|mountain\s+(?:fog|mist)|valley\s+(?:fog|mist)|coastal\s+(?:fog|mist)|sea\s+mist|low\s+lying\s+(?:fog|mist)|n[eé]voa\s+natural|neblina\s+natural|n[eé]voa\s+(?:na|da|sobre\s+a)\s+(?:montanha|serra|vale|lago|mar|floresta)|neblina\s+(?:na|da|sobre))\b/i.test(
      combined,
    )
  const hasIndoorRoomCue = /\b(studio|soundstage|warehouse|silo|room|interior|hall|bedroom|office|est[uú]dio|galp[aã]o|sala|quarto)\b/i.test(
    promptPositive,
  )
  if (
    mentionsNaturalMistOrFog ||
    (hasNaturalOutdoorFogSetting &&
      !hasIndoorRoomCue &&
      /\b(mist|misty|fog|foggy|n[eé]voa|neblina)\b/i.test(combined))
  ) {
    add('natural_mountain_or_coastal_fog')
  }

  // 6. Fumaça / haze de palco EXPLICITAMENTE prevista na direção artística (não por padrão em todo show!)
  const explicitStageSource = `${contextPositive}\n${exceptionsText}`
  if (
    /\b(stage\s+smoke|stage\s+fog|concert\s+stage\s+(?:smoke|fog|haze)|theatrical\s+stage\s+(?:smoke|haze)|explicit(?:ly)?\s+(?:planned|requested|specified)\s+stage\s+(?:smoke|haze|fog)|fuma[cç]a\s+de\s+palco|haze\s+de\s+palco\s+(?:previst|explicit|autorizad|solicitad)|m[aá]quina\s+de\s+fuma[cç]a)\b/i.test(
      explicitStageSource,
    ) ||
    /\b(stage\s+smoke|theatrical\s+stage\s+(?:smoke|fog)|fuma[cç]a\s+de\s+palco)\b/i.test(exceptionsText)
  ) {
    add('explicit_stage_smoke')
  }

  return found
}

interface AtmosphericClichéRule {
  id: string
  regex: RegExp
  replacement: string
  /** Se algum destes fenômenos naturais estiver justificado na cena, preserva a expressão. */
  allowWhen?: JustifiedNaturalPhenomenon[]
}

const ATMOSPHERIC_CLICHE_RULES: AtmosphericClichéRule[] = [
  // Expressões longas de partículas / poeira suspensa / raios volumétricos em inglês (observadas em produções reais)
  {
    id: 'illuminating_dust_motes_clause',
    regex:
      /,?\s*(?:illuminating|revealing|catching|highlighting)\s+(?:delicate\s+|fine\s+|subtle\s+|tiny\s+|golden\s+)?(?:suspended\s+|floating\s+|airborne\s+|drifting\s+)?(?:mineral\s+)?(?:dust\s+motes?|dust\s+particles?|particles?)(?:\s+(?:in|through|within)\s+(?:light\s+|subtle\s+|soft\s+|gentle\s+|warm\s+|organic\s+)?(?:atmospheric\s+)?(?:haze|fog|mist|air|light\s+beams?|sunbeams?))?/gi,
    replacement: '',
    allowWhen: ['vehicle_dirt_road_dust'],
  },
  {
    id: 'dust_motes_drift_sentence_prefix',
    regex:
      /\b(?:delicate\s+|fine\s+|subtle\s+|golden\s+|tiny\s+|warm\s+|mineral\s+|suspended\s+|floating\s+|airborne\s+)*(?:mineral\s+)?(?:dust\s+motes?|dust\s+particles?|floating\s+particles?|airborne\s+particles?|cinematic\s+particles?|atmospheric\s+particles?|glowing\s+particles?|magical\s+particles?|sparkles?)\s+(?:drift|float|dance|swirl|hang|shimmer|suspend|glide)(?:s|ing)?(?:\s+(?:lazily|gently|softly|slowly|languidly|lightly|quietly))?(?:\s+(?:through|in|across|within)\s+[^.,;!\n]+)?(?:,\s*(?:catching|reflecting)\s+[^.,;!\n]+)?\s*(?:(?:as|while)\s+)?/gi,
    replacement: '',
    allowWhen: ['vehicle_dirt_road_dust'],
  },
  {
    id: 'volumetric_shafts_sentence',
    regex:
      /\b(?:thick\s+|heavy\s+|dramatic\s+|monumental\s+|diagonal\s+|exaggerated\s+|excessive\s+|intense\s+|warm\s+|golden(?:[-\s]?amber)?\s+|amber\s+|soft\s+)*(?:volumetric\s+(?:light\s+)?(?:shafts?|beams?|rays?|lighting)|god\s*rays?|sunbeams?)(?:\s+of\s+[^.,;!\n]{1,60})?\s+(?:slice|slash|cut|pour|descend|beam|stream|pierce)(?:s|ing)?\s+(?:downward\s+|diagonally\s+|across\s+|through\s+)+[^.,;!\n]{1,90}(?:haze|dust|motes?|particles?|fog|mist|air|smoke)/gi,
    replacement: 'Motivated directional natural lighting illuminates the space cleanly',
  },
  {
    id: 'volumetric_beams_phrase',
    regex:
      /\b(?:thick\s+|heavy\s+|diagonal\s+|dramatic\s+|exaggerated\s+|excessive\s+|intense\s+)?(?:volumetric\s+(?:light\s+)?(?:beams?|rays?|shafts?|lighting)|exaggerated\s+god\s*rays?|god\s*rays?|exaggerated\s+light\s+rays?|sunbeams?\s+cutting\s+through\s+(?:dust|haze|mist|fog))\b/gi,
    replacement: 'natural directional lighting',
  },
  {
    id: 'through_haze_or_dust_tail',
    regex:
      /\b(?:through|across|in|within)\s+(?:fine\s+|light\s+|subtle\s+|soft\s+|gentle\s+|drifting\s+|delicate\s+|suspended\s+|warm\s+|golden\s+|artificial\s+|added\s+|cinematic\s+|organic\s+)*(?:(?:suspended\s+|airborne\s+|floating\s+)?(?:atmospheric\s+)?dust(?:\s+(?:motes?|particles?))?(?:\s+and\s+(?:organic\s+|atmospheric\s+)?haze)?|(?:organic\s+|atmospheric\s+|cinematic\s+|artificial\s+|added\s+)?haze)\b/gi,
    replacement: 'through clean air',
    allowWhen: ['explicit_stage_smoke', 'natural_mountain_or_coastal_fog', 'vehicle_dirt_road_dust'],
  },
  {
    id: 'floating_particles_generic',
    regex:
      /\b(?:(?:floating|drifting|suspended|airborne)\s+(?:mineral\s+)?dust\s+(?:motes?|particles?)|floating\s+particles?|airborne\s+dust(?:\s+particles?)?|cinematic\s+particles?|atmospheric\s+particles?|glowing\s+particles?|magical\s+particles?|shimmering\s+particles?|luminous\s+particles?|floating\s+debris|golden\s+dust(?:\s+motes?)?|dust\s+motes?|suspended\s+(?:mineral\s+)?dust(?:\s+motes?|\s+particles?)?|part[ií]culas\s+(?:flutuantes|suspensas|leves\s+no\s+ar|luminosas|m[aá]gicas|atmosf[eé]ricas|cinematogr[aá]ficas)|poeira\s+(?:flutuante|suspensa|iluminada|decorativa|no\s+ar))\b/gi,
    replacement: '',
    allowWhen: ['vehicle_dirt_road_dust'],
  },
  {
    id: 'floating_embers_unjustified',
    regex:
      /\b(?:floating\s+embers?|drifting\s+embers?|glowing\s+embers?|falling\s+embers?|flying\s+embers?|brasas\s+flutuantes|brasas\s+suspensas)\b/gi,
    replacement: '',
    allowWhen: ['real_fire_smoke_embers'],
  },
  {
    id: 'sparkles_and_glitter',
    regex:
      /\b(?:decorative\s+sparkles?|magical\s+sparkles?|floating\s+sparks?|sparkles?|glittering\s+particles?|shimmering\s+motes?|fa[ií]scas\s+decorativas|brilhos\s+flutuantes)\b/gi,
    replacement: '',
    allowWhen: ['real_fire_smoke_embers'],
  },
  {
    id: 'artificial_haze_or_fog',
    regex:
      /\b(?:artificial\s+haze|added\s+haze|subtle\s+atmospheric\s+haze|light\s+organic\s+(?:atmospheric\s+)?haze|drifting\s+organic\s+haze|organic\s+(?:atmospheric\s+)?haze|cinematic\s+haze|amber\s+haze|atmospheric\s+haze|artificial\s+fog|added\s+fog|cinematic\s+fog|n[eé]voa\s+artificial|haze\s+artificial|haze\s+discreto|neblina\s+artificial)\b/gi,
    replacement: 'clean natural air',
    allowWhen: ['natural_mountain_or_coastal_fog', 'explicit_stage_smoke'],
  },
  {
    id: 'artificial_smoke_unjustified',
    regex: /\b(?:artificial\s+smoke|added\s+smoke|decorative\s+smoke|fuma[cç]a\s+artificial)\b/gi,
    replacement: '',
    allowWhen: ['real_fire_smoke_embers', 'explicit_stage_smoke'],
  },
  {
    id: 'atmospheric_overlays_and_fantasy',
    regex:
      /\b(?:atmospheric\s+overlays?|dreamlike\s+glow|ethereal\s+glow|magical\s+glow|fantasy\s+atmosphere|excessive\s+bloom|heavy\s+bloom|cinematic\s+bloom|artificial\s+lens\s+flares?|excessive\s+lens\s+flares?|exaggerated\s+lens\s+flares?|sobreposi[cç][oõ]es?\s+atmosf[eé]ricas?|atmosfera\s+de\s+fantasia|brilho\s+on[ií]rico|raios\s+volum[eé]tricos(?:\s+exagerados)?|feixes\s+(?:sutis\s+)?de\s+luz\s+cortando\s+part[ií]culas[^.,;!\n]*)\b/gi,
    replacement: '',
  },
  {
    id: 'pure_atmospheric_broll_prefix',
    regex: /\bPure\s+atmospheric\s+(?:architectural\s+|cinematic\s+)?B-roll\b/gi,
    replacement: 'Authentic live-action cinematic B-roll',
  },
  {
    id: 'unsupported_negative_prompt_block',
    regex: /\s*(?:negative\s*prompt\s*:[^\n]*|--no\s+[^\n,.;]+)/gi,
    replacement: '',
  },
]

function splitProtectedPrefix(raw: string): { prefix: string; body: string } {
  let prefix = ''
  let body = String(raw ?? '').trim()
  let matched = true
  while (matched) {
    matched = false
    for (const rx of PROTECTED_HEADER_PREFIXES) {
      const m = rx.exec(body)
      if (m && m.index === 0) {
        prefix += m[0]
        body = body.slice(m[0].length)
        matched = true
        break
      }
    }
  }
  return { prefix, body }
}

/**
 * Divide o texto em segmentos preservando cláusulas negadas intactas, para que a sanitização
 * jamais apague ou altere restrições como "without artificial floating particles" ou
 * "Do not introduce artificial airborne particles".
 */
function transformPositiveSegmentsOnly(
  text: string,
  transform: (segment: string) => string,
): string {
  const negatedClauseRx = new RegExp(NEGATED_ATMOSPHERIC_CLAUSE_RX.source, 'gi')
  let cursor = 0
  let out = ''
  let match: RegExpExecArray | null
  while ((match = negatedClauseRx.exec(text)) !== null) {
    const posSeg = text.slice(cursor, match.index)
    out += transform(posSeg)
    out += match[0]
    cursor = match.index + match[0].length
  }
  out += transform(text.slice(cursor))
  return out
}

function tidySanitizedPunctuation(text: string): string {
  return text
    .replace(/\(\s*\)/g, '')
    .replace(/,\s*,+/g, ',')
    .replace(/,\s+(?:and|or)\s*([.!?])/gi, '$1')
    .replace(/\b(?:and|with|through|in)\s*([.,;!?])/gi, '$1')
    .replace(/\s+([,.;:!?])/g, '$1')
    .replace(/,\s*\./g, '.')
    .replace(/\.\s*\./g, '.')
    .replace(/;\s*;/g, ';')
    .replace(/\bthrough\s+clean\s+air\s+through\s+clean\s+air\b/gi, 'through clean air')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/^\s*[,;.]+\s*/g, '')
    .trim()
}

function sanitizePositiveBody(
  body: string,
  justified: JustifiedNaturalPhenomenon[],
): { cleaned: string; stripped: string[] } {
  const justifiedSet = new Set(justified)
  const stripped: string[] = []

  const cleaned = transformPositiveSegmentsOnly(body, (seg) => {
    let next = seg
    for (const rule of ATMOSPHERIC_CLICHE_RULES) {
      if (rule.allowWhen && rule.allowWhen.some((p) => justifiedSet.has(p))) {
        continue
      }
      next = next.replace(rule.regex, (matched) => {
        const token = matched.trim()
        if (token && !stripped.includes(token)) {
          stripped.push(token)
        }
        return rule.replacement
      })
    }
    return next
  })

  return {
    cleaned: tidySanitizedPunctuation(cleaned),
    stripped,
  }
}

export function hasEquivalentImageRealismDirective(prompt: string): boolean {
  const p = String(prompt ?? '')
  if (p.includes('The environment must appear genuinely photographed, without artificial floating particles')) {
    return true
  }
  const hasCleanAtmos = /\b(clean\s+atmosphere|clean\s+and\s+clear\s+atmosphere|clean\s+natural\s+atmosphere)\b/i.test(p)
  const hasNoParticles =
    /\b(?:without|no|avoid(?:ing)?|do\s+not\s+(?:introduce|add))\b[^.\n]{0,120}\b(?:artificial\s+)?(?:floating\s+particles|airborne\s+dust|decorative\s+sparkles|volumetric\s+light\s+beams)\b/i.test(
      p,
    )
  return hasCleanAtmos && hasNoParticles
}

export function hasEquivalentVeo3RealismDirective(prompt: string): boolean {
  const p = String(prompt ?? '')
  if (p.includes('Do not introduce artificial airborne particles, floating dust')) {
    return true
  }
  const hasLiveActionOrCleanAtmos =
    /\b(maintain\s+a\s+clean\s+and\s+clear\s+atmosphere|clean\s+and\s+clear\s+atmosphere|clean\s+natural\s+atmosphere|professionally\s+captured\s+real-world\s+footage)\b/i.test(
      p,
    )
  const hasNoParticles =
    /\b(?:do\s+not\s+(?:introduce|add)|without|avoid(?:ing)?|no)\b[^.\n]{0,140}\b(?:artificial\s+)?(?:airborne\s+particles|floating\s+particles|floating\s+dust|exaggerated\s+light\s+rays|atmospheric\s+overlays)\b/i.test(
      p,
    )
  return hasLiveActionOrCleanAtmos && hasNoParticles
}

function buildContextualImageDirective(justified: JustifiedNaturalPhenomenon[]): string {
  if (justified.length === 0) {
    return GLOBAL_IMAGE_PHOTOREALISM_DIRECTIVE
  }
  const set = new Set(justified)
  const forbiddenItems: string[] = ['artificial floating particles']
  if (!set.has('vehicle_dirt_road_dust')) forbiddenItems.push('airborne dust')
  forbiddenItems.push('decorative sparkles')
  if (!set.has('real_fire_smoke_embers')) forbiddenItems.push('glowing embers')
  if (!set.has('natural_mountain_or_coastal_fog') && !set.has('explicit_stage_smoke')) {
    forbiddenItems.push('added haze', 'artificial fog')
  }
  forbiddenItems.push('exaggerated volumetric light beams')

  const last = forbiddenItems.pop()!
  const forbiddenClause = `${forbiddenItems.join(', ')} or ${last}`

  const preservationNotes: string[] = []
  if (set.has('rain_storm')) preservationNotes.push('keep only the physically plausible natural rain')
  if (set.has('winter_snow')) preservationNotes.push('keep only the physically plausible natural snowfall')
  if (set.has('real_fire_smoke_embers')) preservationNotes.push('keep smoke or sparks strictly grounded in the real fire source')
  if (set.has('vehicle_dirt_road_dust')) preservationNotes.push('keep dust strictly kicked up physically by the vehicle on the dirt road')
  if (set.has('natural_mountain_or_coastal_fog')) preservationNotes.push('keep only the natural outdoor mist coherent with the terrain')
  if (set.has('explicit_stage_smoke')) preservationNotes.push('keep only the explicitly planned subtle stage haze')

  const naturalClause =
    preservationNotes.length > 0
      ? `Preserve natural environmental characteristics (${preservationNotes.join('; ')}) and avoid unnecessary atmospheric embellishments.`
      : 'Preserve natural environmental characteristics and avoid unnecessary atmospheric embellishments.'

  return `Natural photorealistic cinematography with physically accurate lighting, authentic materials, realistic shadows, balanced exposure, clean atmosphere and professional photographic composition. The environment must appear genuinely photographed, without ${forbiddenClause}. ${naturalClause}`
}

function buildContextualVeo3Directive(justified: JustifiedNaturalPhenomenon[]): string {
  if (justified.length === 0) {
    return GLOBAL_VEO3_ANIMATION_REALISM_DIRECTIVE
  }
  const set = new Set(justified)
  const forbiddenItems: string[] = ['artificial airborne particles']
  if (!set.has('vehicle_dirt_road_dust')) forbiddenItems.push('floating dust')
  if (!set.has('real_fire_smoke_embers')) forbiddenItems.push('glowing embers')
  forbiddenItems.push('sparkles', 'decorative debris')
  if (!set.has('natural_mountain_or_coastal_fog') && !set.has('explicit_stage_smoke')) {
    forbiddenItems.push('added fog')
  }
  if (!set.has('real_fire_smoke_embers') && !set.has('explicit_stage_smoke')) {
    forbiddenItems.push('artificial smoke')
  }
  forbiddenItems.push('exaggerated light rays', 'atmospheric overlays')

  const last = forbiddenItems.pop()!
  const forbiddenClause = `${forbiddenItems.join(', ')} or ${last}`

  const atmosphereLine =
    set.has('natural_mountain_or_coastal_fog') || set.has('explicit_stage_smoke')
      ? 'Maintain natural, physically grounded air clarity consistent with the scene setting.'
      : 'Maintain a clean and clear atmosphere.'

  const naturalAllowance: string[] = []
  if (set.has('rain_storm')) naturalAllowance.push('natural rain')
  if (set.has('winter_snow')) naturalAllowance.push('natural winter snowfall')
  if (set.has('real_fire_smoke_embers')) naturalAllowance.push('real fire flame and smoke from the physical fire source')
  if (set.has('vehicle_dirt_road_dust')) naturalAllowance.push('dust physically kicked up by the moving vehicle on the dirt road')
  if (set.has('natural_mountain_or_coastal_fog')) naturalAllowance.push('natural mountain or coastal mist')
  if (set.has('explicit_stage_smoke')) naturalAllowance.push('explicitly directed subtle stage haze')

  const animateClause =
    naturalAllowance.length > 0
      ? `Animate only elements that naturally belong to the scene (including ${naturalAllowance.join(', ')} with physically plausible behavior).`
      : 'Animate only elements that naturally belong to the scene.'

  return `Create an authentic live-action cinematic shot with natural, physically plausible motion, realistic environmental behavior and consistent lighting. ${atmosphereLine} Preserve the original environment, composition, materials and visual identity. Do not introduce ${forbiddenClause}. ${animateClause} Avoid artificial visual embellishments. The result must resemble professionally captured real-world footage.`
}

function appendSentenceCleanly(base: string, sentence: string): string {
  const cleanBase = base.trim()
  if (!cleanBase) return sentence.trim()
  const needsPeriod = !/[.!?]$/.test(cleanBase)
  return `${cleanBase}${needsPeriod ? '.' : ''} ${sentence.trim()}`
}

/**
 * Aplica a diretriz global de realismo fotográfico natural para prompts de IMAGEM
 * (referências visuais, frames iniciais de cena, frames de expansão e gerações manuais/assistidas).
 *
 * - Remove expressões atmosféricas automáticas não justificadas (Seção 4).
 * - Preserva fenômenos naturais fisicamente motivados (Seção 7) sem gerar instruções conflitantes.
 * - Preserva headers `VISUAL REFERENCE BINDING`, `OFFICIAL SINGER/MUSICIAN IDENTITY LOCK` e tags `[alias]`.
 * - Idempotente: não duplica a diretriz se o prompt já possuir restrições equivalentes.
 */
export function applyGlobalImageRealismPolicy(
  input: RealismPolicyInput,
): AppliedRealismPolicyResult {
  const originalPrompt = String(input.prompt ?? '').trim()
  if (!originalPrompt) {
    return {
      prompt: '',
      originalPrompt: '',
      strippedExpressions: [],
      justifiedPhenomena: [],
      directiveApplied: false,
      alreadyHadEquivalentDirective: false,
      changed: false,
    }
  }

  const justifiedPhenomena = detectJustifiedNaturalPhenomena(input)
  const { prefix, body } = splitProtectedPrefix(originalPrompt)
  const { cleaned, stripped } = sanitizePositiveBody(body, justifiedPhenomena)
  const rebuilt = `${prefix}${cleaned}`.trim()
  const alreadyHadEquivalentDirective = hasEquivalentImageRealismDirective(rebuilt)

  const finalPrompt = alreadyHadEquivalentDirective
    ? rebuilt
    : appendSentenceCleanly(rebuilt, buildContextualImageDirective(justifiedPhenomena))

  return {
    prompt: finalPrompt,
    originalPrompt,
    strippedExpressions: stripped,
    justifiedPhenomena,
    directiveApplied: !alreadyHadEquivalentDirective,
    alreadyHadEquivalentDirective,
    changed: finalPrompt !== originalPrompt,
  }
}

/**
 * Aplica a diretriz global de realismo live-action para prompts de ANIMAÇÃO VEO 3
 * (B-rolls iniciais, complementares, expansão cinematográfica do Editor, regenerações e produções manuais).
 *
 * - Remove expressões atmosféricas automáticas não justificadas (Seção 4).
 * - Preserva fenômenos naturais fisicamente motivados (Seção 7) sem conflitos.
 * - Idempotente: nunca duplica diretrizes equivalentes.
 * - Nunca injeta parâmetros negativos incompatíveis com o Google Flow.
 */
/**
 * Limite seguro de caracteres para prompts finais submetidos ao Google Flow Veo.
 * Em 124 gerações reais auditadas, 100% dos vídeos concluídos ficaram abaixo de ~1.500 chars;
 * prompts gigantes (>2.500–3.500 chars) causam rejeição silenciosa ou hang no composer do Flow.
 */
export const MAX_VEO3_SUBMITTED_PROMPT_CHARS = 1_650

export function enforceVeo3PromptBudget(
  prompt: string,
  maxChars = MAX_VEO3_SUBMITTED_PROMPT_CHARS,
): string {
  const raw = String(prompt ?? '').trim()
  if (!raw || raw.length <= maxChars) return raw

  const { prefix, body } = splitProtectedPrefix(raw)
  const directiveMarker = 'Create an authentic live-action cinematic shot with natural, physically plausible motion'
  const dirIdx = body.lastIndexOf(directiveMarker)
  const directiveTail = dirIdx > 0 ? body.slice(dirIdx).trim() : ''
  const sceneBody = (dirIdx > 0 ? body.slice(0, dirIdx) : body).replace(/\s+/g, ' ').trim()

  const reservedLen = prefix.length + (directiveTail ? directiveTail.length + 2 : 0)
  const bodyBudget = Math.max(180, maxChars - reservedLen)
  let compactBody = sceneBody
  if (compactBody.length > bodyBudget) {
    const slice = compactBody.slice(0, Math.max(1, bodyBudget - 1))
    const lastSentence = Math.max(slice.lastIndexOf('. '), slice.lastIndexOf('; '))
    if (lastSentence >= Math.floor(bodyBudget * 0.5)) {
      compactBody = slice.slice(0, lastSentence + 1).trim()
    } else {
      const lastComma = slice.lastIndexOf(', ')
      if (lastComma >= Math.floor(bodyBudget * 0.65)) {
        compactBody = slice.slice(0, lastComma).trim()
      } else {
        compactBody = slice.replace(/\s+\S*$/, '').trim() || slice.trim()
      }
      compactBody = compactBody.replace(/[,;:\s]+$/, '').trim()
      if (compactBody && !/[.!?]$/.test(compactBody) && compactBody.length < bodyBudget) compactBody += '.'
    }
  }
  const rebuilt = `${prefix}${compactBody}`.trim()
  return directiveTail ? appendSentenceCleanly(rebuilt, directiveTail) : rebuilt
}

export function applyGlobalVeo3RealismPolicy(
  input: RealismPolicyInput,
): AppliedRealismPolicyResult {
  const originalPrompt = String(input.prompt ?? '').trim()
  if (!originalPrompt) {
    return {
      prompt: '',
      originalPrompt: '',
      strippedExpressions: [],
      justifiedPhenomena: [],
      directiveApplied: false,
      alreadyHadEquivalentDirective: false,
      changed: false,
    }
  }

  const justifiedPhenomena = detectJustifiedNaturalPhenomena(input)
  const { prefix, body } = splitProtectedPrefix(originalPrompt)
  const { cleaned, stripped } = sanitizePositiveBody(body, justifiedPhenomena)
  const rebuilt = `${prefix}${cleaned}`.trim()
  const alreadyHadEquivalentDirective = hasEquivalentVeo3RealismDirective(rebuilt)

  const assembledPrompt = alreadyHadEquivalentDirective
    ? rebuilt
    : appendSentenceCleanly(rebuilt, buildContextualVeo3Directive(justifiedPhenomena))
  const finalPrompt = enforceVeo3PromptBudget(assembledPrompt)

  return {
    prompt: finalPrompt,
    originalPrompt,
    strippedExpressions: stripped,
    justifiedPhenomena,
    directiveApplied: !alreadyHadEquivalentDirective,
    alreadyHadEquivalentDirective,
    changed: finalPrompt !== originalPrompt,
  }
}

/**
 * Audita um prompt final (imagem ou Veo 3) verificando:
 * 1. Ausência de clichês atmosféricos automáticos não justificados;
 * 2. Ausência de instruções conflitantes (ex.: pedir névoa e proibir névoa no mesmo prompt);
 * 3. Ausência de duplicação da diretriz global;
 * 4. Ausência de sintaxe de negative prompt não suportada pelo Flow.
 */
export function auditPromptAtmosphericRealism(input: {
  prompt: string
  target: 'image' | 'veo3'
  artisticContext?: string | null
  explicitArtisticExceptions?: string[]
}): AtmosphericPromptAuditReport {
  const raw = String(input.prompt ?? '')
  const justifiedPhenomena = detectJustifiedNaturalPhenomena({
    prompt: raw,
    artisticContext: input.artisticContext,
    explicitArtisticExceptions: input.explicitArtisticExceptions,
  })
  const justifiedSet = new Set(justifiedPhenomena)
  const positiveOnly = stripNegatedAtmosphericClauses(raw)
  const issues: AtmosphericPromptAuditIssue[] = []

  // 1. Negative prompt syntax unsupported by Google Flow
  const negMatch = raw.match(/\b(negative\s*prompt\s*:|--no\s+\S+)/i)
  if (negMatch) {
    issues.push({
      code: 'UNSUPPORTED_NEGATIVE_PROMPT_SYNTAX',
      severity: 'error',
      matched: negMatch[0],
      message: `Sintaxe de negative prompt não suportada pelo Google Flow: "${negMatch[0]}".`,
    })
  }

  // 2. Unsolicited atmospheric clichés in positive text
  const clichéChecks: Array<{
    regex: RegExp
    label: string
    allowWhen?: JustifiedNaturalPhenomenon[]
  }> = [
    {
      regex:
        /\b(floating\s+(?:dust\s+)?particles?|airborne\s+dust|cinematic\s+particles?|atmospheric\s+particles?|glowing\s+particles?|magical\s+particles?|dust\s+motes?|floating\s+debris|part[ií]culas\s+(?:flutuantes|suspensas|leves\s+no\s+ar)|poeira\s+(?:flutuante|suspensa|iluminada))\b/i,
      label: 'partículas flutuantes / poeira decorativa',
      allowWhen: ['vehicle_dirt_road_dust'],
    },
    {
      regex: /\b(floating\s+embers?|drifting\s+embers?|glowing\s+embers?|sparkles?|magical\s+glow)\b/i,
      label: 'brasas flutuantes / faíscas decorativas',
      allowWhen: ['real_fire_smoke_embers'],
    },
    {
      regex:
        /\b(artificial\s+haze|added\s+haze|atmospheric\s+haze|organic\s+haze|cinematic\s+haze|artificial\s+fog|added\s+fog|haze\s+discreto)\b/i,
      label: 'névoa / haze artificial',
      allowWhen: ['natural_mountain_or_coastal_fog', 'explicit_stage_smoke'],
    },
    {
      regex: /\b(artificial\s+smoke|added\s+smoke|fuma[cç]a\s+artificial)\b/i,
      label: 'fumaça artificial sem origem física',
      allowWhen: ['real_fire_smoke_embers', 'explicit_stage_smoke'],
    },
    {
      regex:
        /\b(excessive\s+volumetric\s+lighting|volumetric\s+(?:light\s+)?(?:shafts?|beams?|rays?)|exaggerated\s+god\s*rays?|god\s*rays?|exaggerated\s+light\s+rays?|raios\s+volum[eé]tricos)\b/i,
      label: 'raios volumétricos / god rays exagerados',
    },
    {
      regex:
        /\b(atmospheric\s+overlays?|dreamlike\s+glow|artificial\s+lens\s+flares?|excessive\s+bloom|fantasy\s+atmosphere)\b/i,
      label: 'glow / bloom / flare / overlay atmosférico artificial',
    },
  ]

  for (const check of clichéChecks) {
    if (check.allowWhen && check.allowWhen.some((p) => justifiedSet.has(p))) continue
    const m = positiveOnly.match(check.regex)
    if (m) {
      issues.push({
        code: 'UNSOLICITED_ATMOSPHERIC_CLICHE',
        severity: 'warning',
        matched: m[0],
        message: `Expressão atmosférica não solicitada detectada (${check.label}): "${m[0]}".`,
      })
    }
  }

  // 3. Conflicting atmospheric instructions (asks for a phenomenon AND explicitly forbids that exact phenomenon)
  const conflictChecks: Array<{ pos: RegExp; neg: RegExp; label: string }> = [
    {
      pos: /(?<![-\w])(fog|mist|n[eé]voa|neblina)(?!\s*-\s*(?:blue|gray|grey|green|white|pink|silver|tone|tinted|colored|coloured|washed|linen|wool|cotton|fabric|shirt|sweater|jacket|coat|knit|dress))\b/i,
      neg: /\b(?:without|do\s+not\s+introduce|no)\b[^.\n]{0,160}\b(?:added\s+fog|artificial\s+fog|added\s+haze)\b/i,
      label: 'névoa/fog',
    },
    {
      pos: /\b(campfire\s+smoke|fireplace\s+smoke|stage\s+smoke|wood\s+smoke)\b/i,
      neg: /\b(?:without|do\s+not\s+introduce|no)\b[^.\n]{0,160}\b(?:artificial\s+smoke|added\s+smoke)\b/i,
      label: 'fumaça',
    },
    {
      pos: /\b(volumetric\s+(?:beams?|shafts?|rays?)|god\s*rays?)\b/i,
      neg: /\b(?:without|do\s+not\s+introduce|no)\b[^.\n]{0,180}\b(?:exaggerated\s+volumetric\s+light\s+beams|exaggerated\s+light\s+rays)\b/i,
      label: 'raios volumétricos',
    },
  ]
  for (const c of conflictChecks) {
    const posMatch = positiveOnly.match(c.pos)
    if (posMatch && c.neg.test(raw)) {
      issues.push({
        code: 'CONFLICTING_ATMOSPHERIC_INSTRUCTION',
        severity: 'error',
        matched: posMatch[0],
        message: `Instrução atmosférica conflitante detectada (${c.label}): o prompt solicita "${posMatch[0]}" enquanto também proíbe o mesmo elemento.`,
      })
    }
  }

  // 4. Duplicate realism directive detection
  const imageMatches = raw.match(/The environment must appear genuinely photographed/gi) ?? []
  const veoMatches = raw.match(/Create an authentic live-action cinematic shot with natural, physically plausible motion/gi) ?? []
  const directiveOccurrences = input.target === 'image' ? imageMatches.length : veoMatches.length
  const hasRealismDirective =
    input.target === 'image'
      ? hasEquivalentImageRealismDirective(raw)
      : hasEquivalentVeo3RealismDirective(raw)

  if (directiveOccurrences > 1 || (imageMatches.length + veoMatches.length > 1 && input.target === 'veo3' && veoMatches.length > 1)) {
    issues.push({
      code: 'DUPLICATE_REALISM_DIRECTIVE',
      severity: 'error',
      matched: `${directiveOccurrences}x`,
      message: `Diretriz de realismo duplicada ${directiveOccurrences} vezes no mesmo prompt.`,
    })
  }

  return {
    clean: issues.length === 0,
    justifiedPhenomena,
    issues,
    hasRealismDirective,
    directiveOccurrences,
  }
}

export interface AtmosphericVisualQcCheckResult {
  hasArtificialAtmosphericDefect: boolean
  detectedCategories: Array<
    | 'unsolicited_floating_particles'
    | 'excessive_decorative_dust'
    | 'unplanned_artificial_fog_or_haze'
    | 'sourceless_smoke'
    | 'exaggerated_volumetric_rays'
    | 'incompatible_atmospheric_effect'
    | 'artificial_ai_effect_look'
  >
  justifiedPhenomena: JustifiedNaturalPhenomenon[]
  summary: string
}

/**
 * Classifica defeitos atmosféricos artificiais em relatórios de QC visual de imagem ou vídeo,
 * respeitando fenômenos naturais fisicamente previstos na cena (Seção 9).
 */
export function detectArtificialAtmosphericDefectInQc(
  qcTexts: string[],
  context?: { prompt?: string | null; artisticContext?: string | null; explicitArtisticExceptions?: string[] },
): AtmosphericVisualQcCheckResult {
  const hay = qcTexts.filter(Boolean).join(' \n ')
  const justified = detectJustifiedNaturalPhenomena(context ?? {})
  const justifiedSet = new Set(justified)
  const categories: AtmosphericVisualQcCheckResult['detectedCategories'] = []
  const push = (cat: AtmosphericVisualQcCheckResult['detectedCategories'][number]) => {
    if (!categories.includes(cat)) categories.push(cat)
  }

  if (
    /\b(part[ií]culas?\s+(?:flutuantes?|artificiais?|suspensas?|decorativas?|luminosas?|n[aã]o\s+solicitadas?)|floating\s+particles?|glowing\s+particles?|sparkles?\s+artificiais?|fa[ií]scas?\s+(?:artificiais?|decorativas?|soltas?)|brasas?\s+flutuantes?)\b/i.test(
      hay,
    ) &&
    !justifiedSet.has('real_fire_smoke_embers')
  ) {
    push('unsolicited_floating_particles')
  }

  if (
    /\b(poeira\s+(?:decorativa|excessiva|flutuante|suspensa|artificial)|floating\s+dust|excessive\s+dust|airborne\s+dust|dust\s+motes?)\b/i.test(
      hay,
    ) &&
    !justifiedSet.has('vehicle_dirt_road_dust')
  ) {
    push('excessive_decorative_dust')
  }

  if (
    /\b(n[eé]voa\s+(?:artificial|n[aã]o\s+prevista|excessiva|indevida)|haze\s+(?:artificial|excessiv|n[aã]o\s+previst)|artificial\s+(?:fog|haze)|added\s+(?:fog|haze)|unplanned\s+(?:fog|haze))\b/i.test(
      hay,
    ) &&
    !justifiedSet.has('natural_mountain_or_coastal_fog') &&
    !justifiedSet.has('explicit_stage_smoke')
  ) {
    push('unplanned_artificial_fog_or_haze')
  }

  if (
    /\b(fuma[cç]a\s+(?:sem\s+origem|artificial|indevida|n[aã]o\s+prevista)|smoke\s+without\s+(?:a\s+)?(?:physical\s+)?source|artificial\s+smoke)\b/i.test(
      hay,
    ) &&
    !justifiedSet.has('real_fire_smoke_embers') &&
    !justifiedSet.has('explicit_stage_smoke')
  ) {
    push('sourceless_smoke')
  }

  if (
    /\b(raios?\s+volum[eé]tric\w*|feixes?\s+(?:de\s+luz\s+)?(?:artificiais?|exagerados?|volum[eé]tricos?)|god\s*rays?|volumetric\s+(?:beams?|shafts?|rays?|lighting)\s*(?:exaggerated|excessive|artificial)?)\b/i.test(
      hay,
    )
  ) {
    push('exaggerated_volumetric_rays')
  }

  if (
    /\b(efeitos?\s+atmosf[eé]ricos?\s+(?:incompat[ií]ve|excessiv|artificia|indevid)|sobreposi[cç][aã]o\s+atmosf[eé]rica|atmospheric\s+overlay|lens\s+flare\s+artificial|bloom\s+excessiv|glow\s+artificial)\b/i.test(
      hay,
    )
  ) {
    push('incompatible_atmospheric_effect')
  }

  if (
    /\b(apar[eê]ncia\s+artificial|cara\s+de\s+ia|aspecto\s+sint[eé]tico|ai[-\s]?generated\s+look|over[-\s]?processed\s+effects)\b/i.test(
      hay,
    ) &&
    categories.length > 0
  ) {
    push('artificial_ai_effect_look')
  }

  return {
    hasArtificialAtmosphericDefect: categories.length > 0,
    detectedCategories: categories,
    justifiedPhenomena: justified,
    summary:
      categories.length > 0
        ? `Defeito atmosférico artificial detectado no QC (${categories.join(', ')}).`
        : 'Atmosfera limpa e compatível com a intenção artística da cena.',
  }
}

export interface BrollAestheticRepetitionReport {
  repetitive: boolean
  analyzedCount: number
  repeatedMotifs: Array<{ motif: string; sceneIds: string[]; ratio: number }>
  recommendation: string
}

/**
 * Avalia repetição estética atmosférica entre diferentes B-rolls de uma produção (Seções 8 e 9):
 * detecta convergência repetitiva na mesma fórmula (ex.: âmbar + poeira + haze + raios volumétricos).
 */
export function evaluateBrollAestheticRepetition(
  brolls: Array<{
    sceneId: string
    prompt: string
    lightingSummary?: string | null
    qcSummary?: string | null
  }>,
): BrollAestheticRepetitionReport {
  if (brolls.length < 3) {
    return {
      repetitive: false,
      analyzedCount: brolls.length,
      repeatedMotifs: [],
      recommendation: 'Amostra insuficiente para diagnosticar repetição estética entre B-rolls.',
    }
  }

  const motifs: Array<{ id: string; regex: RegExp }> = [
    { id: 'amber_3000k_template', regex: /\b(3000k|amber\s+(?:light|glow|fresnel|beam|haze)|[aâ]mbar\s+quente)\b/i },
    { id: 'floating_dust_particles', regex: /\b(dust\s+motes?|floating\s+particles?|airborne\s+dust|part[ií]culas|poeira\s+suspensa)\b/i },
    { id: 'volumetric_rays', regex: /\b(volumetric|god\s*rays?|shafts?\s+of\s+.*light|feixes?\s+de\s+luz)\b/i },
    { id: 'haze_or_fog', regex: /\b(organic\s+haze|atmospheric\s+haze|cinematic\s+haze|n[eé]voa\s+atmosf[eé]rica|haze)\b/i },
  ]

  const repeatedMotifs: BrollAestheticRepetitionReport['repeatedMotifs'] = []
  for (const m of motifs) {
    const matchingScenes = brolls
      .filter((b) => {
        const text = stripNegatedAtmosphericClauses(
          `${b.prompt} ${b.lightingSummary ?? ''} ${b.qcSummary ?? ''}`,
        )
        return m.regex.test(text)
      })
      .map((b) => b.sceneId)
    const ratio = matchingScenes.length / brolls.length
    if (matchingScenes.length >= 3 && ratio >= 0.6) {
      repeatedMotifs.push({
        motif: m.id,
        sceneIds: matchingScenes,
        ratio: Math.round(ratio * 100) / 100,
      })
    }
  }

  const repetitive = repeatedMotifs.length > 0
  return {
    repetitive,
    analyzedCount: brolls.length,
    repeatedMotifs,
    recommendation: repetitive
      ? `Repetição estética detectada em ${repeatedMotifs.map((r) => `${r.motif} (${r.sceneIds.join(', ')})`).join('; ')} — variar lentes, direção de luz natural, composição e manter atmosfera limpa.`
      : 'Boa diversidade fotográfica e estética entre os B-rolls analisados.',
  }
}

/**
 * Audita se uma timeline de pós-produção introduziu efeitos atmosféricos artificiais
 * (partículas, godrays, bloom, glow, névoa, flares) sem necessidade artística explícita (Seção 11).
 */
export function auditPostProductionAtmosphericOveruse(input: {
  effectIds: string[]
  transitionIds?: string[]
  animationIds?: string[]
  artisticContext?: string | null
  userInstruction?: string | null
}): {
  hasUnsolicitedAtmosphericPostFx: boolean
  flaggedEffects: string[]
  flaggedTransitions: string[]
  flaggedAnimations: string[]
} {
  const explicitRequestText = `${input.artisticContext ?? ''} ${input.userInstruction ?? ''}`
  const allowsParticles = /\b(part[ií]culas?|particles?|bits-particles|confete|neve|chuva\s+visual)\b/i.test(
    explicitRequestText,
  )
  const allowsGodray = /\b(godray|raios?\s+de\s+luz|feixes?\s+de\s+palco)\b/i.test(explicitRequestText)
  const allowsBloomOrGlow = /\b(bloom|glow|halo|brilho\s+on[ií]rico|sonho|dreamlike)\b/i.test(explicitRequestText)
  const allowsMistOrSmoke = /\b(mist|n[eé]voa|neblina|fuma[cç]a|smoke|heat-haze)\b/i.test(explicitRequestText)
  const allowsFlare = /\b(lens-flare|flare\s+de\s+lente|anamorphic\s+flare)\b/i.test(explicitRequestText)

  const flaggedEffects = [...new Set(input.effectIds)].filter((id) => {
    if (id === 'bits-particles') return !allowsParticles
    if (id === 'godray') return !allowsGodray
    if (id === 'bloom' || id === 'glow' || id === 'dream' || id === 'bits-aurora') return !allowsBloomOrGlow
    if (id === 'mist') return !allowsMistOrSmoke
    return false
  })

  const flaggedTransitions = [...new Set(input.transitionIds ?? [])].filter((id) => {
    if (id === 'bloom-dissolve' || id === 'dreamy-zoom') return !allowsBloomOrGlow
    if (id === 'smoke' || id === 'heat-haze') return !allowsMistOrSmoke
    if (id === 'lens-flare') return !allowsFlare
    return false
  })

  const flaggedAnimations = [...new Set(input.animationIds ?? [])].filter((id) => {
    if (id === 'combo-glow') return !allowsBloomOrGlow
    if (id === 'out-smoke') return !allowsMistOrSmoke
    return false
  })

  return {
    hasUnsolicitedAtmosphericPostFx:
      flaggedEffects.length > 0 || flaggedTransitions.length > 0 || flaggedAnimations.length > 0,
    flaggedEffects,
    flaggedTransitions,
    flaggedAnimations,
  }
}
