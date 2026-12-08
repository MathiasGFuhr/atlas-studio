import type { ArtistIdentityProfile, FlowReferenceIngredientType } from './types'
import type { SceneIngredientCategory } from './flowIngredientHierarchy'

export interface LoadedFlowIngredientForPrompt {
  refId: string
  alias: string
  label: string
  fileName: string
  ingredientType: FlowReferenceIngredientType
  mandatoryOfficialIdentity: boolean
}

export interface BindFlowScenePromptInput {
  rawPrompt: string
  loadedIngredients: LoadedFlowIngredientForPrompt[]
  sceneCategory: SceneIngredientCategory
  artistProfile?: ArtistIdentityProfile | null
}

export interface BindFlowScenePromptResult {
  boundPrompt: string
  usedAliases: string[]
  orphanAliasesRemoved: string[]
  aliasToIngredient: Record<
    string,
    {
      refId: string
      fileName: string
      label: string
      ingredientType: FlowReferenceIngredientType
      mandatoryOfficialIdentity: boolean
    }
  >
  allLoadedAliasesReferenced: boolean
  everyPromptAliasBackedByLoadedIngredient: boolean
}

const BINDING_HEADER_RX = /^VISUAL REFERENCE BINDING \([^)]*\):[^\n]*\n\n/i

function escapeRegExp(raw: string): string {
  return raw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function toSlug(raw: string): string {
  return String(raw ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '')
}

function extractAllBracketAliases(text: string): string[] {
  const out: string[] = []
  const rx = /\[([a-zA-Z0-9_-]{2,64})\]/g
  let m: RegExpExecArray | null
  while ((m = rx.exec(text)) !== null) {
    out.push(`[${m[1]}]`)
  }
  return out
}

function describeIngredientRoleEn(
  item: LoadedFlowIngredientForPrompt,
  stageName: string,
): string {
  const cleanLabel = item.label.replace(/\s+/g, ' ').trim()
  switch (item.ingredientType) {
    case 'singer_character_sheet':
    case 'singer_primary_official':
      return `${item.alias} = OFFICIAL permanent identity of ${stageName}, highest priority over every other reference (exact face, eyes, hairline, hair length, beard, skin tone, and unmirrored tattoos)`
    case 'singer_face_reinforcement':
      return `${item.alias} = complementary facial reinforcement of ${stageName}`
    case 'singer_production_look':
      return `${item.alias} = production WARDROBE ONLY for ${stageName} (clothing, styling, palette; never his face, hair, beard or body — those come only from the official identity)`
    case 'singer_production_sheet':
      return `${item.alias} = multi-angle WARDROBE continuity sheet of ${stageName} (clothing only; his identity always comes from the official CharacterSheet)`
    case 'band_sheet_consolidated':
      return `${item.alias} = official permanent BandSheet for FACES, HAIR, BEARDS, AND OFFICIAL INSTRUMENTS ONLY (NEVER copy legacy black tank tops or casual outfits from this permanent sheet — band clothing MUST follow the approved production stage/look references)`
    case 'band_ensemble_production':
      return `${item.alias} = approved harmonized band wearing the new production wardrobe`
    case 'musician_character_sheet':
    case 'musician_body_instrument_crop':
      return `${item.alias} = official permanent physical identity and instrument (${cleanLabel})`
    case 'musician_face_reinforcement':
      return `${item.alias} = complementary facial reference (${cleanLabel})`
    case 'musician_production_look':
      return `${item.alias} = approved production wardrobe look (${cleanLabel})`
    case 'stage_wide_master':
      return `${item.alias} = approved production stage reference locking architecture, spatial layout, and musicians' approved production wardrobe (follow THIS scene's requested camera distance, crop, and oblique angle rather than repeating the master's wide frontal framing)`
    case 'scenario_primary':
      return `${item.alias} = approved primary architectural setting, materials, and lighting`
    case 'scenario_perspective':
      return `${item.alias} = approved camera perspective and architectural continuity (${cleanLabel})`
    case 'official_instrument':
      return `${item.alias} = official instrument design and finish (${cleanLabel})`
    case 'official_microphone':
      return `${item.alias} = official approved microphone (${cleanLabel})`
    case 'production_microphone_or_prop':
      return `${item.alias} = approved production prop/microphone (${cleanLabel})`
    default:
      return `${item.alias} = approved visual continuity reference (${cleanLabel})`
  }
}

/**
 * Vincula deterministicamente um prompt do Google Flow aos aliases reais (`[cantor]`,
 * `[cantor_character_sheet]`, `[microfone]`, `[cenario_persp_1]`, `[plano_geral_palco]`,
 * `[banda]`, etc.) dos ingredientes efetivamente carregados e validados para envio.
 *
 * Garantias universais (para qualquer artista e produção):
 * - Nunca depende apenas do nome textual do artista (ex.: "Daniel de Jesus").
 * - Remove/descolcheta qualquer alias órfão que não corresponda a um ingrediente realmente anexado.
 * - Garante correspondência 1-para-1: todo `[alias]` no prompt final corresponde a um ingrediente
 *   realmente carregado no Flow, e todo ingrediente carregado é explicitamente referenciado no prompt.
 * - Idempotente (pode ser executado com segurança sobre prompts novos ou já planejados no storyboard).
 * - Nunca injeta termos de negative prompt proibidos pelo Google Flow.
 */
export function bindFlowScenePromptWithLoadedAliases(
  input: BindFlowScenePromptInput,
): BindFlowScenePromptResult {
  const stageName = input.artistProfile?.stageName?.trim() || 'the lead singer'
  const loadedByLower = new Map<string, LoadedFlowIngredientForPrompt>()
  const aliasToIngredient: BindFlowScenePromptResult['aliasToIngredient'] = {}

  for (const item of input.loadedIngredients) {
    const key = item.alias.toLowerCase()
    loadedByLower.set(key, item)
    aliasToIngredient[item.alias] = {
      refId: item.refId,
      fileName: item.fileName,
      label: item.label,
      ingredientType: item.ingredientType,
      mandatoryOfficialIdentity: item.mandatoryOfficialIdentity,
    }
  }

  // Remove cabeçalho de binding anterior para garantir idempotência absoluta
  let body = String(input.rawPrompt ?? '')
    .trim()
    .replace(BINDING_HEADER_RX, '')
    .trim()

  // 1. Remover colchetes de aliases órfãos (que não estejam efetivamente carregados no Flow)
  const orphanAliasesRemoved: string[] = []
  body = body.replace(/\[([a-zA-Z0-9_-]{2,64})\]/g, (full, inner: string) => {
    const key = `[${inner}]`.toLowerCase()
    const matched = loadedByLower.get(key)
    if (matched) {
      return matched.alias
    }
    orphanAliasesRemoved.push(full)
    return inner.replace(/_/g, ' ')
  })

  if (input.loadedIngredients.length === 0) {
    return {
      boundPrompt: body,
      usedAliases: [],
      orphanAliasesRemoved,
      aliasToIngredient,
      allLoadedAliasesReferenced: true,
      everyPromptAliasBackedByLoadedIngredient: true,
    }
  }

  // 2. Ancoragem inline ao lado de menções textuais (cantor, músicos, banda, microfone)
  const singerAliases = input.loadedIngredients
    .filter(
      (i) =>
        i.ingredientType === 'singer_character_sheet' ||
        i.ingredientType === 'singer_primary_official' ||
        i.ingredientType === 'singer_production_look' ||
        i.ingredientType === 'singer_production_sheet',
    )
    .map((i) => i.alias)

  if (singerAliases.length > 0 && input.artistProfile?.stageName?.trim()) {
    const hasAnySingerAliasInBody = singerAliases.some((a) =>
      body.toLowerCase().includes(a.toLowerCase()),
    )
    if (!hasAnySingerAliasInBody) {
      const nameRx = new RegExp(`\\b(${escapeRegExp(input.artistProfile.stageName.trim())})\\b`, 'i')
      if (nameRx.test(body)) {
        body = body.replace(nameRx, `$1 (${singerAliases.join(', ')})`)
      }
    }
  }

  for (const member of input.artistProfile?.bandMembers ?? []) {
    const mName = member.name?.trim()
    if (!mName) continue
    const mSlug = toSlug(mName)
    if (!mSlug) continue
    const memberAliases = input.loadedIngredients
      .filter(
        (i) =>
          (i.ingredientType === 'musician_character_sheet' ||
            i.ingredientType === 'musician_body_instrument_crop' ||
            i.ingredientType === 'musician_production_look' ||
            i.ingredientType === 'official_instrument') &&
          (toSlug(i.refId).includes(mSlug) ||
            toSlug(i.alias).includes(mSlug) ||
            toSlug(i.label).includes(mSlug)),
      )
      .map((i) => i.alias)

    if (memberAliases.length > 0) {
      const hasMemberAlias = memberAliases.some((a) =>
        body.toLowerCase().includes(a.toLowerCase()),
      )
      if (!hasMemberAlias) {
        const mRx = new RegExp(`\\b(${escapeRegExp(mName)})\\b`, 'i')
        if (mRx.test(body)) {
          body = body.replace(mRx, `$1 (${memberAliases.join(', ')})`)
        }
      }
    }
  }

  const micIngredient = input.loadedIngredients.find(
    (i) =>
      i.ingredientType === 'official_microphone' ||
      (i.ingredientType === 'production_microphone_or_prop' &&
        /microfone|microphone|condenser/i.test(`${i.refId} ${i.alias} ${i.label}`)),
  )
  if (micIngredient && !body.toLowerCase().includes(micIngredient.alias.toLowerCase())) {
    const micRx = /\b(studio\s+condenser\s+microphone|condenser\s+microphone|microphone)\b/i
    if (micRx.test(body)) {
      body = body.replace(micRx, `$1 (${micIngredient.alias})`)
    }
  }

  const bandAliases = input.loadedIngredients
    .filter(
      (i) =>
        i.ingredientType === 'band_ensemble_production' ||
        i.ingredientType === 'band_sheet_consolidated',
    )
    .map((i) => i.alias)
  if (bandAliases.length > 0) {
    const hasBandAlias = bandAliases.some((a) => body.toLowerCase().includes(a.toLowerCase()))
    if (!hasBandAlias) {
      const bandRx = /\b(band\s+members?|backing\s+band|acoustic\s+band|full\s+band|band)\b/i
      if (bandRx.test(body)) {
        body = body.replace(bandRx, `$1 (${bandAliases.join(', ')})`)
      }
    }
  }

  // 3. Bloco de ancoragem explícita cobrindo 100% dos ingredientes anexados no Google Flow
  const roleEntries = input.loadedIngredients.map((item) =>
    describeIngredientRoleEn(item, stageName),
  )
  const categoryConstraint =
    input.sceneCategory === 'broll'
      ? 'preserve exact architectural, lighting, and visual continuity from every attached reference'
      : 'preserve 100% physical facial identity, hair, beard, unmirrored tattoos, approved production wardrobe, official instruments, spatial layout, and setting from every attached reference'

  const header = `VISUAL REFERENCE BINDING (${categoryConstraint}): ${roleEntries.join('; ')}.`
  const boundPrompt = `${header}\n\n${body}`

  // 4. Autoverificação estrita 1-para-1
  const extractedAliases = extractAllBracketAliases(boundPrompt)
  const uniqueUsed: string[] = []
  const seenUsed = new Set<string>()
  for (const a of extractedAliases) {
    const low = a.toLowerCase()
    if (!seenUsed.has(low)) {
      seenUsed.add(low)
      uniqueUsed.push(a)
    }
  }

  const everyPromptAliasBackedByLoadedIngredient = uniqueUsed.every((a) =>
    loadedByLower.has(a.toLowerCase()),
  )
  const allLoadedAliasesReferenced = input.loadedIngredients.every((item) =>
    seenUsed.has(item.alias.toLowerCase()),
  )

  return {
    boundPrompt,
    usedAliases: uniqueUsed,
    orphanAliasesRemoved,
    aliasToIngredient,
    allLoadedAliasesReferenced,
    everyPromptAliasBackedByLoadedIngredient,
  }
}
