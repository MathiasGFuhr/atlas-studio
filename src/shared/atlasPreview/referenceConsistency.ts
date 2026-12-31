import { dropClauses } from '../aiStudio/affirmativePrompt'
import type {
  PreviewAutomation,
  PreviewConceptIdea,
  PreviewProject,
  PreviewReferenceJob,
} from './contracts'
import { isPlaceReferenceKey } from './storyPlaces'

/**
 * Garante que referências substituídas no início da produção (Visual) nunca voltem
 * por versão antiga, ficha oficial, texto vencido da ideia inicial ou dependentes desatualizados.
 */

export const WARDROBE_LOCK_PROMPT =
  ' WARDROBE LOCK: dress the performer(s) strictly and exclusively in the exact garments, colors, fabrics, footwear and accessories shown in the attached look reference sheet(s); completely ignore any conflicting clothing, color palette or accessory wording from earlier concepts or text.'

/** Mapa de qualquer ID substituído (versão anterior ou foto oficial de origem) → versão ativa atual. */
export function activeReferenceReplacements(
  automation: PreviewAutomation | undefined,
  validIds?: ReadonlySet<string>,
): Map<string, string> {
  const map = new Map<string, string>()
  for (const job of automation?.references ?? []) {
    const activeId = job.referenceId
    if (!activeId) continue
    if (validIds && !validIds.has(activeId)) continue
    for (const oldId of job.historyReferenceIds ?? []) {
      if (oldId && oldId !== activeId) map.set(oldId, activeId)
    }
    for (const srcId of job.sourceIds ?? []) {
      if (srcId && srcId !== activeId && !map.has(srcId)) map.set(srcId, activeId)
    }
  }
  return map
}

/** Troca qualquer ID antigo ou ficha oficial já substituída pela referência ativa atual. */
export function replaceSupersededReferences(
  automation: PreviewAutomation | undefined,
  ids: readonly string[],
  validIds?: ReadonlySet<string>,
): string[] {
  const replacements = activeReferenceReplacements(automation, validIds)
  if (!replacements.size) return [...new Set(ids)]
  return [...new Set(ids.map((id) => replacements.get(id) ?? id))]
}

/** Conjunto de IDs que não devem mais aparecer para a IA nem entrar em novas cenas. */
export function supersededReferenceIds(
  automation: PreviewAutomation | undefined,
  validIds?: ReadonlySet<string>,
): Set<string> {
  return new Set(activeReferenceReplacements(automation, validIds).keys())
}

/** Indica se a referência já foi alterada/substituída após a primeira versão gerada. */
export function isReferenceOverridden(job: PreviewReferenceJob): boolean {
  if (job.customOverride) return true
  const others = (job.historyReferenceIds ?? []).filter((id) => id && id !== job.referenceId)
  return others.length > 0
}

/**
 * Informa se uma referência dependente (ex.: Palco completo, Plateia, Dupla) foi gerada
 * usando uma versão anterior de alguma dependência (direta ou transitivamente).
 */
export function isReferenceDependentStale(
  references: readonly PreviewReferenceJob[],
  job: PreviewReferenceJob,
  visited = new Set<string>(),
): boolean {
  if (!job.referenceId || !job.dependencies.length || visited.has(job.key)) return false
  visited.add(job.key)
  const parents = job.versionParents?.[job.referenceId]
  for (const depKey of job.dependencies) {
    const dep = references.find((r) => r.key === depKey)
    if (!dep) continue
    if (parents) {
      const builtFrom = parents[depKey]
      if (builtFrom && dep.referenceId && builtFrom !== dep.referenceId) return true
      if (builtFrom && !dep.referenceId) return true
    }
    if (isReferenceDependentStale(references, dep, visited)) return true
  }
  return false
}

/** Referências prontas cujas dependências já mudaram desde que elas foram geradas. */
export function staleDependentReferenceJobs(
  references: readonly PreviewReferenceJob[],
): PreviewReferenceJob[] {
  return references.filter(
    (job) => job.status === 'ready' && Boolean(job.referenceId) && isReferenceDependentStale(references, job),
  )
}

/** Procura no histórico da referência dependente uma versão gerada exatamente com as dependências ativas agora. */
export function findMatchingHistoricalDependentVersion(
  references: readonly PreviewReferenceJob[],
  job: PreviewReferenceJob,
  validIds?: ReadonlySet<string>,
): string | null {
  if (!job.dependencies.length || !job.versionParents) return null
  const activeDeps: Record<string, string> = {}
  for (const depKey of job.dependencies) {
    const dep = references.find((r) => r.key === depKey)
    if (!dep?.referenceId || isReferenceDependentStale(references, dep)) return null
    activeDeps[depKey] = dep.referenceId
  }
  const candidates = [...(job.historyReferenceIds ?? []), ...(job.referenceId ? [job.referenceId] : [])].reverse()
  for (const refId of candidates) {
    if (!refId || (validIds && !validIds.has(refId))) continue
    const parents = job.versionParents[refId]
    if (!parents) continue
    if (job.dependencies.every((k) => parents[k] === activeDeps[k])) return refId
  }
  return null
}

/**
 * Grava, em dependentes de projetos antigos sem `versionParents`, que a imagem atual deles
 * nasceu da versão `oldUpstreamId` antes de trocarmos `upstreamKey`.
 */
export function backfillDependentParentsBeforeChange(
  references: readonly PreviewReferenceJob[],
  upstreamKey: string,
  oldUpstreamId: string | undefined,
): void {
  if (!oldUpstreamId) return
  for (const job of references) {
    if (!job.referenceId || !job.dependencies.includes(upstreamKey)) continue
    job.versionParents = job.versionParents ?? {}
    if (!job.versionParents[job.referenceId]) {
      const snapshot: Record<string, string> = {}
      for (const depKey of job.dependencies) {
        const depId = depKey === upstreamKey ? oldUpstreamId : references.find((r) => r.key === depKey)?.referenceId
        if (depId) snapshot[depKey] = depId
      }
      job.versionParents[job.referenceId] = snapshot
    } else if (!job.versionParents[job.referenceId][upstreamKey]) {
      job.versionParents[job.referenceId][upstreamKey] = oldUpstreamId
    }
  }
}

/** Limpa na ideia aprovada os campos textuais que já foram substituídos por uma nova referência visual. */
export function clearSupersededConceptFields(
  concept: PreviewConceptIdea | undefined,
  changedKey: string,
): void {
  if (!concept) return
  if (changedKey === 'singer') {
    concept.wardrobeSinger = ''
    concept.palette = ''
  } else if (changedKey === 'singer2') {
    concept.wardrobeSecond = ''
    concept.palette = ''
  } else if (changedKey === 'duo') {
    concept.wardrobeSinger = ''
    concept.wardrobeSecond = ''
    concept.palette = ''
  } else if (changedKey === 'band') {
    concept.wardrobeBand = ''
    concept.palette = ''
  } else if (changedKey === 'stage') {
    concept.scenery = ''
    concept.lighting = ''
    concept.palette = ''
    if (concept.places?.[0]) concept.places[0] = { ...concept.places[0], look: '' }
  } else if (isPlaceReferenceKey(changedKey)) {
    const at = Number(changedKey.slice('place-'.length)) - 1
    if (concept.places?.[at]) concept.places[at] = { ...concept.places[at], look: '' }
  } else if (changedKey === 'audience') {
    concept.audience = ''
  } else if (changedKey === 'microphone') {
    concept.props = ''
  } else if (/^object-(\d+)$/.test(changedKey) && concept.objects?.length) {
    const idx = Number(changedKey.slice('object-'.length)) - 1
    if (idx >= 0 && concept.objects[idx]) {
      concept.objects[idx] = { ...concept.objects[idx]!, look: '' }
    }
  }
}

/**
 * Devolve a ideia do clipe sanitizada para o Chat IA, omitindo descrições de figurino
 * (que já pertencem às fotos de look) e qualquer campo cuja referência visual foi trocada.
 */
export function conceptForAiContext(project: PreviewProject): Partial<PreviewConceptIdea> | null {
  const concept = project.automation?.config.concept
  if (!concept) return null
  const refs = project.automation?.references ?? []
  const byKey = (k: string) => refs.find((r) => r.key === k)
  const hasReadyOrOverridden = (k: string) => {
    const j = byKey(k)
    return Boolean(j && (j.referenceId || isReferenceOverridden(j)))
  }
  const overridden = (k: string) => {
    const j = byKey(k)
    return Boolean(j && isReferenceOverridden(j))
  }

  const out: Partial<PreviewConceptIdea> = structuredClone(concept)
  // Uma vez que o look do cantor/banda existe como imagem, o texto antigo de roupa nunca deve voltar.
  if (hasReadyOrOverridden('singer') || hasReadyOrOverridden('duo')) delete out.wardrobeSinger
  if (hasReadyOrOverridden('singer2') || hasReadyOrOverridden('duo')) delete out.wardrobeSecond
  if (hasReadyOrOverridden('band')) delete out.wardrobeBand
  if (overridden('singer') || overridden('singer2') || overridden('duo') || overridden('band')) {
    delete out.palette
  }
  if (overridden('stage')) {
    delete out.scenery
    delete out.lighting
    delete out.palette
  }
  if (out.places?.length) out.places = out.places.map((place, i) => (overridden(i ? `place-${i + 1}` : 'stage') ? { ...place, look: '' } : place))
  if (overridden('audience')) delete out.audience
  if (overridden('microphone')) delete out.props
  if (out.objects?.length) {
    out.objects = out.objects.map((obj, idx) =>
      overridden(`object-${idx + 1}`) ? { ...obj, look: '' } : obj,
    )
  }
  return out
}

const KNOWN_CLAUSE_BOUNDARY =
  '(?=\\s+(?:Set and scenery:|Place of this shot:|Video format:|Leave these story objects|It is a real place|Match the exact|The attached place photo|No concert audience|People watching|Lighting:|Color palette:|Mood:|Preserve the same world|Approved outfit for this performer|Wardrobe notes:|Approved band outfits|Approved objects and props:|Approved audience direction:|Exact description:|Do NOT copy|One clean organized|Clean organized board|Front and side product views|No performers|Wide establishing|Reverse wide|Master wide|Match the attached|Match the time|No audience|Audience only|Camera language:|Direction for this moment|STRICT NON-VOCAL|AUDIENCE SINGING|LipSync framing|ACTING SHOT|OPENING FRAME|REALISM:|LOCATION LOCK|WARDROBE LOCK|\\nDirector revision note:|\\nOVERRIDE PREVIOUS)|$)'

function stripNamedClause(text: string, label: string): string {
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const re = new RegExp(`\\s*${escaped}:\\s*[\\s\\S]*?${KNOWN_CLAUSE_BOUNDARY}`, 'g')
  return text.replace(re, '')
}

function cleanupPromptPunctuation(text: string): string {
  return text
    // Remove cabeçalho vazio se todas as subcláusulas de `APPROVED CLIP IDEA` foram limpas
    .replace(
      /\s*APPROVED CLIP IDEA, follow it faithfully:\s*(?=(?:Preserve the same world|Match the |No audience|Audience only|Camera language:|Direction for this moment|REALISM:|LOCATION LOCK|WARDROBE LOCK|\n|$))/g,
      ' ',
    )
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\s+\./g, '.')
    .trim()
}

/**
 * Remove do prompt de uma referência (ou de suas dependentes) as descrições da ideia inicial
 * que conflitam com a referência substituída.
 */
export function stripConceptClausesForReferenceChange(
  prompt: string,
  changedKey: string,
): string {
  let out = prompt
  if (changedKey === 'singer' || changedKey === 'singer2' || changedKey === 'duo') {
    out = stripNamedClause(out, 'Approved outfit for this performer, reproduce exactly')
    out = stripNamedClause(out, 'Wardrobe notes')
    out = stripNamedClause(out, 'Color palette')
  } else if (changedKey === 'band') {
    out = stripNamedClause(out, 'Approved band outfits, reproduce exactly')
    out = stripNamedClause(out, 'Color palette')
  } else if (changedKey === 'stage') {
    out = stripNamedClause(out, 'Set and scenery')
    out = stripNamedClause(out, 'Lighting')
    out = stripNamedClause(out, 'Color palette')
  } else if (isPlaceReferenceKey(changedKey)) {
    out = stripNamedClause(out, 'Place of this shot')
  } else if (changedKey === 'audience') {
    out = stripNamedClause(out, 'Approved audience direction')
  } else if (changedKey === 'microphone') {
    out = stripNamedClause(out, 'Approved objects and props')
  } else if (/^object-\d+$/.test(changedKey)) {
    out = stripNamedClause(out, 'Exact description')
  }
  return cleanupPromptPunctuation(out)
}

const OVERRIDE_MARKER = '\nOVERRIDE PREVIOUS REFERENCE:'
const REVISION_MARKER = '\nDirector revision note:'

/**
 * Aplica uma nota de revisão do diretor em um job de referência descartando descrições
 * conflitantes da versão anterior para que a nova geração não herde roupa/detalhes antigos.
 */
export function applyReferenceRevisionNote(
  prompt: string,
  key: string,
  adjustment: string,
): string {
  const note = adjustment.trim()
  let base = prompt
  const overrideAt = base.indexOf(OVERRIDE_MARKER)
  if (overrideAt >= 0) base = base.slice(0, overrideAt).trimEnd()
  const revisionAt = base.indexOf(REVISION_MARKER)
  if (revisionAt >= 0) base = base.slice(0, revisionAt).trimEnd()
  base = stripConceptClausesForReferenceChange(base, key)
  const overrideInstruction =
    key === 'singer' || key === 'singer2' || key === 'duo' || key === 'band'
      ? 'discard and completely ignore any garment, color, fabric, footwear, pin or accessory from the initial concept or previous reference version; follow ONLY the Director revision note below for the new outfit while keeping immutable face, hair, age and body identity from the attached official sheet.'
      : 'discard and completely ignore any conflicting detail from the initial concept or previous reference version; follow ONLY the Director revision note below.'
  return `${base}${OVERRIDE_MARKER} ${overrideInstruction}${REVISION_MARKER} ${note}`.slice(0, 8000)
}

/**
 * Remove do `imagePrompt` de cenas já escritas as cláusulas da ideia inicial que conflitam
 * com as referências trocadas (ex.: `Color palette:` com a cor da roupa antiga ou `Set and scenery:` do palco antigo).
 */
export function stripStaleConceptFromScenePrompt(
  imagePrompt: string,
  changedKeys: readonly string[],
): string {
  let out = imagePrompt
  for (const key of changedKeys) {
    out = stripConceptClausesForReferenceChange(out, key)
  }
  return out
}

const GARMENT_NOUN =
  '(?:pullovers?|sweaters?|sweatshirts?|hoodies?|jackets?(?!\\s+height)|overcoats?|trench\\s+coats?|raincoats?|coats?|blazers?|suits?|tuxedos?|waistcoats?|vests?|cardigans?|overshirts?|undershirts?|t-?shirts?|shirts?|polos?|blouses?|tunics?|dresses?|gowns?|jumpsuits?|overalls|trousers|pants|jeans|skirts?|shorts|sneakers|boots|shoes|loafers|heels|sandals|beanies?|fedoras?|scarves|scarf|neckties?|bowties?|brooch(?:es)?|lapel\\s+pins?|lapels?|ceramic\\s+pins?|enamel\\s+pins?|floral\\s+pins?|flower\\s+pins?|cloaks?|capes?|mantles?|ponchos?|kimonos?|jerseys?|tank\\s+tops?|crop\\s+tops?|turtlenecks?|mock[- ]?necks?|stand[- ]?collars?|crewnecks?|quarter[- ]?zips?|knitwear|outfits?|wardrobe|attire|garments?|costumes?|clothing|apparel|footwear|pul[oô]ver(?:es)?|su[eé]ter(?:es)?|moletom|moletons|jaquetas?|casacos?|sobretudos?|ternos?|coletes?|camisas?|camisetas?|blusas?|t[uú]nicas?|vestidos?|macac[oõ]es|macac[aã]o|cal[cç]as?|saias?|t[eê]nis|sapatos?|broches?|figurinos?|roupas?|vestimentas?|trajes?|cal[cç]ados?|mantos?)'

const EXPLICIT_WEARING_CLAUSE =
  `\\b(?:wears?|wearing|dressed\\s+in|clad\\s+in|sporting\\s+(?:a|an|the|his|her|their)\\s+(?:[\\w-]+\\s+){0,3}${GARMENT_NOUN}|vestindo|usando\\s+(?:um|uma|o|a|os|as)\\s+(?:[\\w-]+\\s+){0,3}${GARMENT_NOUN})\\b`

const IDENTITY_SHEET_CLAUSE =
  '\\b(?:official\\s+(?:face|facial|identity|sheet|band\\s+reference|reference|look)|facial\\s+(?:features?|identity)|skin\\s+texture|mustaches?|moustaches?|forelocks?|front\\s+streaks?|apparent\\s+age|distinctive\\s+marks?|stage\\s+wardrobe|wardrobe\\s+reference|sole\\s+wardrobe|character\\s+sheet|band\\s*sheet|look\\s*·\\s*\\S+|wardrobe\\s+lock|approved\\s+(?:outfit|wardrobe|look))\\b'

/** Sentença inteira dedicada a vestir roupa ou descrever ficha/traços fixos de identidade (nunca pertence a vídeo I2V). */
const FULL_WARDROBE_OR_IDENTITY_SENTENCE = new RegExp(
  [
    `^(?:(?:he|she|they|the\\s+(?:lead\\s+)?(?:singer|vocalist|performer|musician|guitarist|bassist|drummer)|[A-Z][\\w'’-]+(?:\\s+[A-Z][\\w'’-]+)?)\\s+(?:is\\s+|are\\s+)?(?:wears?|wearing|dressed\\s+in|clad\\s+in|sporting)\\b)`,
    `^(?:(?:match|preserve|keep|maintain|reproduce|follow|use)\\b[^.!?]*\\b(?:official\\s+(?:face|facial|identity|sheet|band\\s+reference|reference|look)|facial\\s+(?:features?|identity)|skin\\s+texture|mustaches?|moustaches?|forelocks?|front\\s+streaks?|apparent\\s+age|mature\\s+(?:face|facial|build|features?)|distinctive\\s+marks?|stage\\s+wardrobe|wardrobe\\s+reference|sole\\s+wardrobe|character\\s+sheet|band\\s*sheet|look\\s*·|attached\\s+(?:look|sheet|reference)|approved\\s+(?:outfit|wardrobe|look)|${GARMENT_NOUN})\\b)`,
    `^(?:wardrobe\\s+lock|wardrobe\\s+notes?|approved\\s+(?:band\\s+)?outfits?)\\b`,
  ].join('|'),
  'i',
)

const FULL_WARDROBE_CLAUSE = new RegExp(
  [
    EXPLICIT_WEARING_CLAUSE,
    `\\b${GARMENT_NOUN}\\b`,
    `\\b(?:fitted\\s+cuffs?|short\\s+(?:stand|mock)\\s+collar|high[- ]?collar|ribbed\\s+silk|ceramic\\s+(?:brooch|pin)|white\\s+ceramic\\s+pin)\\b`,
    IDENTITY_SHEET_CLAUSE,
  ].join('|'),
  'i',
)

const PROPS_SAFE_WARDROBE_CLAUSE = new RegExp(
  [
    EXPLICIT_WEARING_CLAUSE,
    `\\b(?:outfits?|wardrobe|attire|garments?|costumes?|clothing|apparel|figurinos?|roupas?|vestimentas?|trajes?)\\b`,
    IDENTITY_SHEET_CLAUSE,
  ].join('|'),
  'i',
)

/**
 * Remove descrições de roupa, acessórios de figurino e instruções de ficha de identidade que pertencem
 * apenas à geração de imagem. Em vídeos I2V (ComfyUI/Flow), o frame inicial já define rosto e roupa;
 * repetir ou contradizer o figurino em texto faz o modelo cortar e trocar de look no meio da cena.
 */
export function stripWardrobeAndIdentityDescriptions(
  text: string,
  options: { preserveProps?: boolean } = {},
): string {
  const trimmed = text.trim()
  if (!trimmed) return ''
  const clauseRule = options.preserveProps ? PROPS_SAFE_WARDROBE_CLAUSE : FULL_WARDROBE_CLAUSE
  const kept: string[] = []
  for (const rawSentence of trimmed.split(/(?<=[.!?])\s+|\n+/)) {
    const sentence = rawSentence.trim()
    if (!sentence) continue
    if (FULL_WARDROBE_OR_IDENTITY_SENTENCE.test(sentence)) continue
    if (!clauseRule.test(sentence)) {
      kept.push(sentence)
      continue
    }
    const cleaned = dropClauses(sentence, clauseRule).trim()
    if (cleaned) kept.push(cleaned)
  }
  return kept
    .join(' ')
    .replace(/\s{2,}/g, ' ')
    .trim()
}

/** Indica se o texto contém descrição de figurino ou ficha de identidade que conflita com vídeos I2V. */
export function hasWardrobeOrIdentityDescription(text: string): boolean {
  const trimmed = text.trim()
  if (!trimmed) return false
  return stripWardrobeAndIdentityDescriptions(trimmed) !== trimmed
}
