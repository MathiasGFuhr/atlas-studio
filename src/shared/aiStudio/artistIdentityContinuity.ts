import type {
  ArtistBandMember,
  ArtistEquipmentReference,
  ArtistFormationType,
  ArtistIdentityProfile,
  ArtistMusicalIdentity,
  ArtistProductionEvaluation,
  ArtistReferenceAssetRecord,
  ArtistReferenceOrigin,
  ArtistReferenceRole,
  ArtistTattooSpec,
  ArtistWardrobePreferences,
  VisualBibleDocument,
} from './types'
import { hasDistantOrBackLipSyncFraming, hasLipSyncAppropriateFraming } from './promptValidators'

export const PERMANENT_IDENTITY_ELEMENTS = [
  'Identidade facial (extraída da CharacterSheet / referências oficiais)',
  'Características corporais imutáveis',
  'Tatuagens e localizações anatômicas exatas',
  'Identidade dos músicos e instrumentos (extraídos da BandSheet / cadastro da banda)',
  'Instrumentos e microfones de referência oficiais',
] as const

export const VARIABLE_PRODUCTION_ELEMENTS = [
  'Cenário e arquitetura da produção',
  'Figurino do cantor nesta produção (criado pelo figurinista — roupas das referências NÃO são permanentes)',
  'Figurinos dos músicos nesta produção (criados pelo figurinista — roupas das referências NÃO são permanentes)',
  'Microfone personalizado (quando necessário na produção)',
  'Iluminação e paleta luminosa',
  'Posicionamento no palco / planta baixa',
  'Ângulos de câmera e lentes',
  'Acessórios pontuais',
  'Direção artística e narrativa da música',
] as const

export const SUGGESTED_CONSOLIDATED_SHEET_FILENAMES = {
  characterSheet: 'CharacterSheet.png',
  bandSheet: 'BandSheet.png',
} as const

export const REFERENCE_WARDROBE_POLICY = {
  wardrobeInReferenceSheetsIsPermanent: false as const,
  costumeDesignerMustCreateNewLooksPerProduction: true as const,
  preservePhysicalIdentityOnly: true as const,
  ruleSummary:
    'Os figurinos visíveis na CharacterSheet e na BandSheet são apenas vestimentas de referência fotográfica e NÃO são obrigatoriamente permanentes. O agente figurinista deve criar novos looks originais conforme cada produção, preservando 100% da identidade física (rosto, corpo, cabelo, barba e tatuagens) dos personagens.',
} as const

const CHARACTER_SHEET_FILENAME_RX = /character[_\s-]*sheet|prancha[_\s-]*identidade|turnaround/i

function normalizePathKey(filePath: string): string {
  return String(filePath ?? '')
    .trim()
    .replace(/\//g, '\\')
    .replace(/\\+/g, '\\')
    .toLowerCase()
}

function dedupeStrings(items: Array<string | null | undefined>): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of items) {
    const clean = String(raw ?? '').trim()
    if (!clean) continue
    const key = normalizePathKey(clean)
    if (seen.has(key)) continue
    seen.add(key)
    out.push(clean)
  }
  return out
}

function dedupeTextList(items: Array<string | null | undefined>): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of items) {
    const clean = String(raw ?? '').trim()
    if (!clean) continue
    const key = clean.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(clean)
  }
  return out
}

export function inferFormationType(
  explicit: ArtistFormationType | undefined,
  bandMembersCount: number,
): ArtistFormationType {
  if (explicit) return explicit
  if (bandMembersCount <= 0) return 'solo'
  if (bandMembersCount === 1) return 'duo'
  return 'band'
}

export function inferTattoosFromLegacyDistinctiveMarks(distinctiveMarks: string): ArtistTattooSpec[] {
  const clean = String(distinctiveMarks ?? '').trim()
  if (!clean) return []
  if (!/tatuag|tattoo|cruz|marca\s+permanente|cicatriz/i.test(clean)) return []

  const lower = clean.toLowerCase()
  let side: ArtistTattooSpec['anatomicalSide'] = 'center'
  if (/esquerd|left/.test(lower) && /direit|right/.test(lower)) side = 'bilateral'
  else if (/esquerd|left/.test(lower)) side = 'left'
  else if (/direit|right/.test(lower)) side = 'right'

  let location = 'Localização anatômica cadastrada'
  if (/pesco[çc]o|neck/.test(lower)) {
    location = side === 'left' ? 'Lado esquerdo do pescoço' : side === 'right' ? 'Lado direito do pescoço' : 'Pescoço'
  } else if (/antebra[çc]o|forearm/.test(lower)) {
    location =
      side === 'left'
        ? 'Antebraço esquerdo'
        : side === 'right'
          ? 'Antebraço direito'
          : side === 'bilateral'
            ? 'Ambos os antebraços'
            : 'Antebraço'
  } else if (/bra[çc]o|arm/.test(lower)) {
    location = side === 'left' ? 'Braço esquerdo' : side === 'right' ? 'Braço direito' : 'Braço'
  } else if (/m[aã]o|hand|pulso|wrist/.test(lower)) {
    location = side === 'left' ? 'Mão/pulso esquerdo' : side === 'right' ? 'Mão/pulso direito' : 'Mão/pulso'
  }

  return [
    {
      id: 'tattoo-legacy-1',
      description: clean,
      anatomicalLocation: location,
      anatomicalSide: side,
      visibilityNotes: 'Extraída automaticamente do registro permanente existente.',
      neverMirror: true,
      referenceImagePath: null,
    },
  ]
}

export function composeDistinctiveMarksSummary(
  explicitMarks: string,
  tattoos: ArtistTattooSpec[],
): string {
  const cleanMarks = String(explicitMarks ?? '').trim()
  if (cleanMarks) return cleanMarks
  if (tattoos.length === 0) return ''
  return tattoos
    .map((t) => {
      const sideLabel =
        t.anatomicalSide === 'left'
          ? 'lado anatômico esquerdo'
          : t.anatomicalSide === 'right'
            ? 'lado anatômico direito'
            : t.anatomicalSide === 'bilateral'
              ? 'ambos os lados'
              : 'centro'
      const mirrorRule = t.neverMirror ? ' (NUNCA espelhar)' : ''
      return `${t.description} — ${t.anatomicalLocation} (${sideLabel})${mirrorRule}`
    })
    .join(' | ')
}

export function normalizeBandMember(
  raw: ArtistBandMember,
  sharedGroupPhotoKeys: Set<string>,
): ArtistBandMember {
  const legacyPaths = dedupeStrings(raw.basePhotoPaths ?? [])
  const instrument = (raw.officialInstrument || raw.instrument || '').trim()

  const inferredSheet =
    raw.characterSheetPath?.trim() ||
    legacyPaths.find((p) => CHARACTER_SHEET_FILENAME_RX.test(p)) ||
    null

  const inferredPrimary =
    raw.primaryImagePath?.trim() ||
    raw.extractedFaceCropPath?.trim() ||
    legacyPaths.find(
      (p) =>
        (!inferredSheet || normalizePathKey(p) !== normalizePathKey(inferredSheet)) &&
        !sharedGroupPhotoKeys.has(normalizePathKey(p)),
    ) ||
    legacyPaths.find((p) => !inferredSheet || normalizePathKey(p) !== normalizePathKey(inferredSheet)) ||
    null

  const additionalReferencePaths = dedupeStrings([
    ...(raw.additionalReferencePaths ?? []),
    raw.extractedBodyInstrumentCropPath,
    ...legacyPaths.filter((p) => {
      const k = normalizePathKey(p)
      if (inferredPrimary && k === normalizePathKey(inferredPrimary)) return false
      if (inferredSheet && k === normalizePathKey(inferredSheet)) return false
      return true
    }),
  ])

  const syncedBasePhotos = dedupeStrings([
    inferredSheet,
    raw.extractedBodyInstrumentCropPath,
    inferredPrimary,
    raw.extractedFaceCropPath,
    ...additionalReferencePaths,
  ])

  const tattoos = (raw.tattoos ?? []).map((t) => ({
    ...t,
    neverMirror: t.neverMirror !== false,
  }))

  return {
    id: raw.id.trim(),
    name: raw.name.trim(),
    musicalRole: raw.musicalRole?.trim() || instrument || 'Músico',
    instrument,
    officialInstrument: instrument,
    instrumentReferenceImagePath: raw.instrumentReferenceImagePath?.trim() || null,
    primaryImagePath: inferredPrimary,
    characterSheetPath: inferredSheet,
    characterSheetLocked: raw.characterSheetLocked ?? Boolean(inferredSheet),
    extractedFaceCropPath: raw.extractedFaceCropPath?.trim() || null,
    extractedBodyInstrumentCropPath: raw.extractedBodyInstrumentCropPath?.trim() || null,
    sheetSlotIndex: raw.sheetSlotIndex ?? null,
    physicalCharacteristics: raw.physicalCharacteristics?.trim() ?? '',
    tattoos,
    wardrobePreferences: raw.wardrobePreferences?.trim() ?? '',
    basePhotoPaths: syncedBasePhotos,
    additionalReferencePaths,
    activeInDefaultLineup: raw.activeInDefaultLineup ?? true,
    notes: raw.notes?.trim() ?? '',
  }
}

export function normalizeArtistIdentityProfile(raw: ArtistIdentityProfile): ArtistIdentityProfile {
  const legacyBase = dedupeStrings(raw.basePhotoPaths ?? [])

  const permanentCharacterSheetPath =
    raw.permanentCharacterSheetPath !== undefined
      ? raw.permanentCharacterSheetPath?.trim() || null
      : legacyBase.find((p) => CHARACTER_SHEET_FILENAME_RX.test(p)) || null

  const primaryOfficialImagePath =
    raw.primaryOfficialImagePath !== undefined
      ? raw.primaryOfficialImagePath?.trim() || null
      : legacyBase.find(
          (p) =>
            !permanentCharacterSheetPath ||
            normalizePathKey(p) !== normalizePathKey(permanentCharacterSheetPath),
        ) ||
        legacyBase[0] ||
        null

  const facialReferencePaths = dedupeStrings(raw.facialReferencePaths ?? [])
  const bodyReferencePaths = dedupeStrings(raw.bodyReferencePaths ?? [])

  // Detecta fotos compartilhadas entre múltiplos integrantes como fotos de banda em conjunto
  const memberPhotoCounts = new Map<string, { count: number; sample: string }>()
  for (const m of raw.bandMembers ?? []) {
    for (const p of dedupeStrings([
      m.primaryImagePath,
      m.characterSheetPath,
      ...(m.basePhotoPaths ?? []),
      ...(m.additionalReferencePaths ?? []),
    ])) {
      const k = normalizePathKey(p)
      const prev = memberPhotoCounts.get(k)
      memberPhotoCounts.set(k, { count: (prev?.count ?? 0) + 1, sample: prev?.sample ?? p })
    }
  }
  const sharedGroupPhotoKeys = new Set<string>()
  const inferredGroupPhotos: string[] = []
  for (const [k, info] of memberPhotoCounts.entries()) {
    if (info.count >= 2) {
      sharedGroupPhotoKeys.add(k)
      inferredGroupPhotos.push(info.sample)
    }
  }
  const bandGroupReferencePaths = dedupeStrings([
    raw.permanentBandSheetPath,
    ...(raw.bandGroupReferencePaths ?? []),
    ...inferredGroupPhotos,
  ])

  const permanentBandSheetPath =
    raw.permanentBandSheetPath !== undefined
      ? raw.permanentBandSheetPath?.trim() || null
      : bandGroupReferencePaths[0] || null

  const bandMembers = (raw.bandMembers ?? []).map((m) => normalizeBandMember(m, sharedGroupPhotoKeys))

  const tattoos: ArtistTattooSpec[] =
    raw.tattoos && raw.tattoos.length > 0
      ? raw.tattoos.map((t) => ({ ...t, neverMirror: t.neverMirror !== false }))
      : inferTattoosFromLegacyDistinctiveMarks(raw.distinctiveMarks)

  const distinctiveMarks = composeDistinctiveMarksSummary(raw.distinctiveMarks, tattoos)

  const immutablePhysicalTraits =
    raw.immutablePhysicalTraits?.trim() ||
    [raw.facialIdentityNotes?.trim(), raw.bodyAndAgeNotes?.trim()].filter(Boolean).join(' ')

  const musicalIdentity: ArtistMusicalIdentity = {
    genres: dedupeTextList(raw.musicalIdentity?.genres ?? []),
    vocalProfile: raw.musicalIdentity?.vocalProfile?.trim() ?? '',
    artisticPersona: raw.musicalIdentity?.artisticPersona?.trim() ?? '',
    visualSignature: raw.musicalIdentity?.visualSignature?.trim() ?? '',
    avoidVisualElements: dedupeTextList(raw.musicalIdentity?.avoidVisualElements ?? []),
  }

  const wardrobePreferences: ArtistWardrobePreferences = {
    preferredStyles: dedupeTextList(raw.wardrobePreferences?.preferredStyles ?? []),
    preferredFabricsAndPalette: dedupeTextList(raw.wardrobePreferences?.preferredFabricsAndPalette ?? []),
    avoidStyles: dedupeTextList(raw.wardrobePreferences?.avoidStyles ?? []),
    notes: raw.wardrobePreferences?.notes?.trim() ?? '',
  }

  const referenceInstruments: ArtistEquipmentReference[] = (raw.referenceInstruments ?? []).map((eq) => ({
    ...eq,
    kind: 'instrument',
    name: eq.name.trim(),
    category: eq.category?.trim() || 'Instrumento',
    description: eq.description?.trim() ?? '',
    referenceImagePath: eq.referenceImagePath?.trim() || null,
  }))

  const referenceMicrophones: ArtistEquipmentReference[] = (raw.referenceMicrophones ?? []).map((eq) => ({
    ...eq,
    kind: 'microphone',
    name: eq.name.trim(),
    category: eq.category?.trim() || 'Microfone',
    description: eq.description?.trim() ?? '',
    referenceImagePath: eq.referenceImagePath?.trim() || null,
  }))

  const syncedBasePhotos = dedupeStrings([
    permanentCharacterSheetPath,
    primaryOfficialImagePath,
    ...facialReferencePaths,
    ...bodyReferencePaths,
    ...legacyBase.filter((p) => {
      const k = normalizePathKey(p)
      if (primaryOfficialImagePath && k === normalizePathKey(primaryOfficialImagePath)) return false
      if (permanentCharacterSheetPath && k === normalizePathKey(permanentCharacterSheetPath)) return false
      return true
    }),
  ])

  const productionEvaluations: ArtistProductionEvaluation[] = (raw.productionEvaluations ?? []).map((ev) => ({
    ...ev,
    productionTitle: ev.productionTitle.trim(),
    wardrobeSummary: ev.wardrobeSummary.trim(),
    notes: ev.notes.trim(),
  }))

  const formationType = inferFormationType(raw.formationType, bandMembers.length)
  const officialReferenceAssets = buildOfficialReferenceAssetsRegistry({
    existing: raw.officialReferenceAssets ?? [],
    primaryOfficialImagePath,
    permanentCharacterSheetPath,
    permanentBandSheetPath,
    facialReferencePaths,
    bodyReferencePaths,
    bandGroupReferencePaths,
    bandMembers,
    referenceInstruments,
    referenceMicrophones,
    tattoos,
    nowIso: raw.updatedAt || new Date().toISOString(),
  })

  return {
    ...raw,
    stageName: raw.stageName.trim(),
    formationType,
    primaryOfficialImagePath,
    permanentCharacterSheetPath,
    permanentCharacterSheetLocked:
      raw.permanentCharacterSheetLocked ?? Boolean(permanentCharacterSheetPath),
    permanentCharacterSheetHistory: raw.permanentCharacterSheetHistory ?? [],
    permanentBandSheetPath,
    permanentBandSheetLocked:
      raw.permanentBandSheetLocked ?? Boolean(permanentBandSheetPath),
    permanentBandSheetHistory: raw.permanentBandSheetHistory ?? [],
    characterSheetAnalysis: raw.characterSheetAnalysis ?? null,
    bandSheetAnalysis: raw.bandSheetAnalysis ?? null,
    referenceWardrobeIsPermanent: false,
    facialReferencePaths,
    bodyReferencePaths,
    bandGroupReferencePaths,
    facialIdentityNotes: raw.facialIdentityNotes?.trim() ?? '',
    bodyAndAgeNotes: raw.bodyAndAgeNotes?.trim() ?? '',
    immutablePhysicalTraits,
    distinctiveMarks,
    tattoos,
    musicalIdentity,
    wardrobePreferences,
    referenceInstruments,
    referenceMicrophones,
    officialReferenceAssets,
    productionEvaluations,
    basePhotoPaths: syncedBasePhotos,
    bandMembers,
    durablePreferences: dedupeTextList(raw.durablePreferences ?? []),
  }
}

function buildOfficialReferenceAssetsRegistry(params: {
  existing: ArtistReferenceAssetRecord[]
  primaryOfficialImagePath: string | null
  permanentCharacterSheetPath: string | null
  permanentBandSheetPath: string | null
  facialReferencePaths: string[]
  bodyReferencePaths: string[]
  bandGroupReferencePaths: string[]
  bandMembers: ArtistBandMember[]
  referenceInstruments: ArtistEquipmentReference[]
  referenceMicrophones: ArtistEquipmentReference[]
  tattoos: ArtistTattooSpec[]
  nowIso: string
}): ArtistReferenceAssetRecord[] {
  const byKey = new Map<string, ArtistReferenceAssetRecord>()
  for (const item of params.existing) {
    if (!item.localPath?.trim()) continue
    byKey.set(`${item.role}::${normalizePathKey(item.localPath)}::${item.memberId ?? ''}`, item)
  }

  const out: ArtistReferenceAssetRecord[] = []
  const pushAsset = (spec: {
    role: ArtistReferenceRole
    label: string
    localPath: string | null | undefined
    priorityRank: number
    lockedFromAutoReplace: boolean
    memberId?: string | null
    equipmentId?: string | null
  }) => {
    const clean = spec.localPath?.trim()
    if (!clean) return
    const key = `${spec.role}::${normalizePathKey(clean)}::${spec.memberId ?? ''}`
    const prev = byKey.get(key)
    out.push({
      id: prev?.id ?? `ref-${spec.role}-${out.length + 1}`,
      role: spec.role,
      label: spec.label,
      localPath: clean,
      sha256: prev?.sha256 ?? null,
      width: prev?.width ?? null,
      height: prev?.height ?? null,
      fileSize: prev?.fileSize ?? null,
      origin: prev?.origin ?? 'user_official',
      priorityRank: prev?.origin === 'ai_generated' ? spec.priorityRank + 100 : spec.priorityRank,
      lockedFromAutoReplace: spec.lockedFromAutoReplace,
      memberId: spec.memberId ?? null,
      equipmentId: spec.equipmentId ?? null,
      notes: prev?.notes,
      addedAt: prev?.addedAt ?? params.nowIso,
      replacedAt: prev?.replacedAt ?? null,
    })
  }

  pushAsset({
    role: 'character_sheet',
    label: 'CharacterSheet permanente oficial do artista',
    localPath: params.permanentCharacterSheetPath,
    priorityRank: 1,
    lockedFromAutoReplace: true,
  })
  pushAsset({
    role: 'primary_official',
    label: 'Imagem principal oficial do artista',
    localPath: params.primaryOfficialImagePath,
    priorityRank: 2,
    lockedFromAutoReplace: true,
  })
  pushAsset({
    role: 'band_sheet',
    label: 'BandSheet permanente oficial da banda',
    localPath: params.permanentBandSheetPath,
    priorityRank: 3,
    lockedFromAutoReplace: true,
  })
  params.facialReferencePaths.forEach((p, idx) =>
    pushAsset({
      role: 'facial',
      label: `Referência facial oficial #${idx + 1}`,
      localPath: p,
      priorityRank: 10 + idx,
      lockedFromAutoReplace: true,
    }),
  )
  params.bodyReferencePaths.forEach((p, idx) =>
    pushAsset({
      role: 'body',
      label: `Referência corporal oficial #${idx + 1}`,
      localPath: p,
      priorityRank: 20 + idx,
      lockedFromAutoReplace: true,
    }),
  )
  params.tattoos.forEach((t, idx) =>
    pushAsset({
      role: 'tattoo',
      label: `Referência de tatuagem — ${t.anatomicalLocation}`,
      localPath: t.referenceImagePath,
      priorityRank: 25 + idx,
      lockedFromAutoReplace: true,
    }),
  )
  params.bandGroupReferencePaths.forEach((p, idx) =>
    pushAsset({
      role: 'band_group',
      label: `Referência oficial da banda em conjunto #${idx + 1}`,
      localPath: p,
      priorityRank: 30 + idx,
      lockedFromAutoReplace: true,
    }),
  )
  for (const m of params.bandMembers) {
    // Hierarquia obrigatória para músicos: CharacterSheet individual completo > instrumento > foto principal > recortes
    pushAsset({
      role: 'musician_character_sheet',
      label: `CharacterSheet individual completo — ${m.name}`,
      localPath: m.characterSheetPath,
      priorityRank: 15,
      lockedFromAutoReplace: true,
      memberId: m.id,
    })
    if (m.instrumentReferenceImagePath) {
      pushAsset({
        role: 'instrument',
        label: `Instrumento oficial — ${m.name}: ${m.officialInstrument || m.instrument}`,
        localPath: m.instrumentReferenceImagePath,
        priorityRank: 24,
        lockedFromAutoReplace: true,
        memberId: m.id,
      })
    }
    pushAsset({
      role: 'musician_primary',
      label: `Imagem facial / principal — ${m.name} (${m.musicalRole || m.instrument})`,
      localPath: m.primaryImagePath,
      priorityRank: 35,
      lockedFromAutoReplace: true,
      memberId: m.id,
    })
    ;(m.additionalReferencePaths ?? []).forEach((p, idx) =>
      pushAsset({
        role: 'musician_additional',
        label: `Referência complementar #${idx + 1} — ${m.name}`,
        localPath: p,
        priorityRank: 40 + idx,
        lockedFromAutoReplace: true,
        memberId: m.id,
      }),
    )
  }
  for (const inst of params.referenceInstruments) {
    pushAsset({
      role: 'instrument',
      label: `Instrumento oficial — ${inst.name}`,
      localPath: inst.referenceImagePath,
      priorityRank: inst.isPrimary ? 45 : 55,
      lockedFromAutoReplace: true,
      equipmentId: inst.id,
    })
  }
  for (const mic of params.referenceMicrophones) {
    pushAsset({
      role: 'microphone',
      label: `Microfone oficial — ${mic.name}`,
      localPath: mic.referenceImagePath,
      priorityRank: mic.isPrimary ? 46 : 56,
      lockedFromAutoReplace: true,
      equipmentId: mic.id,
    })
  }

  return out.sort((a, b) => {
    // Regra absoluta: referências oficiais fornecidas pelo usuário SEMPRE têm prioridade sobre imagens geradas pela IA.
    if (a.origin !== b.origin) return a.origin === 'user_official' ? -1 : 1
    return a.priorityRank - b.priorityRank
  })
}

/**
 * Invariante de proteção: NUNCA substituir automaticamente o CharacterSheet permanente
 * do artista nem de qualquer músico da banda. Apenas substituição humana explícita
 * (`explicitUserCharacterSheetReplace: true`) pode alterá-lo, preservando o anterior no histórico.
 */
export function enforcePermanentCharacterSheetProtection(
  existing: ArtistIdentityProfile | null,
  incoming: ArtistIdentityProfile,
  options?: {
    explicitUserCharacterSheetReplace?: boolean
    explicitUserBandSheetReplace?: boolean
    actor?: 'user' | 'automated_pipeline'
  },
): {
  profile: ArtistIdentityProfile
  blockedAutoReplace: boolean
  reason?: string
} {
  if (!existing) {
    return { profile: normalizeArtistIdentityProfile(incoming), blockedAutoReplace: false }
  }
  const prevNorm = normalizeArtistIdentityProfile(existing)
  const nextNorm = normalizeArtistIdentityProfile(incoming)
  const allowReplace = options?.explicitUserCharacterSheetReplace === true && options?.actor !== 'automated_pipeline'
  const allowBandReplace =
    (options?.explicitUserBandSheetReplace === true || options?.explicitUserCharacterSheetReplace === true) &&
    options?.actor !== 'automated_pipeline'

  let blockedAutoReplace = false
  let reason: string | undefined

  const prevSheet = prevNorm.permanentCharacterSheetPath
  const nextSheet = nextNorm.permanentCharacterSheetPath
  const sheetChanged =
    Boolean(prevSheet) && normalizePathKey(prevSheet ?? '') !== normalizePathKey(nextSheet ?? '')

  if (sheetChanged && !allowReplace) {
    blockedAutoReplace = true
    reason =
      'CHARACTER_SHEET_AUTO_REPLACE_FORBIDDEN: O CharacterSheet permanente do artista não pode ser substituído automaticamente. Utilize a substituição explícita pela interface do usuário.'
    nextNorm.permanentCharacterSheetPath = prevSheet
    nextNorm.permanentCharacterSheetLocked = true
    nextNorm.basePhotoPaths = dedupeStrings([
      nextNorm.primaryOfficialImagePath,
      prevSheet,
      ...nextNorm.basePhotoPaths,
    ])
  } else if (sheetChanged && allowReplace && prevSheet) {
    const history = [...(prevNorm.permanentCharacterSheetHistory ?? [])]
    history.unshift({
      id: `cs-hist-${Date.now()}`,
      role: 'character_sheet',
      label: 'CharacterSheet permanente anterior (preservado)',
      localPath: prevSheet,
      origin: 'user_official',
      priorityRank: 2,
      lockedFromAutoReplace: true,
      addedAt: prevNorm.updatedAt,
      replacedAt: new Date().toISOString(),
    })
    nextNorm.permanentCharacterSheetHistory = history.slice(0, 20)
  }

  // Protege também a BandSheet permanente consolidada contra substituição automática
  const prevBandSheet = prevNorm.permanentBandSheetPath
  const nextBandSheet = nextNorm.permanentBandSheetPath
  const bandSheetChanged =
    Boolean(prevBandSheet) &&
    normalizePathKey(prevBandSheet ?? '') !== normalizePathKey(nextBandSheet ?? '')

  if (bandSheetChanged && !allowBandReplace) {
    blockedAutoReplace = true
    reason =
      reason ??
      'BAND_SHEET_AUTO_REPLACE_FORBIDDEN: A BandSheet permanente não pode ser substituída automaticamente. Utilize a substituição explícita pela interface do usuário.'
    nextNorm.permanentBandSheetPath = prevBandSheet
    nextNorm.permanentBandSheetLocked = true
    nextNorm.bandGroupReferencePaths = dedupeStrings([
      prevBandSheet,
      ...(nextNorm.bandGroupReferencePaths ?? []),
    ])
  } else if (bandSheetChanged && allowBandReplace && prevBandSheet) {
    const bHistory = [...(prevNorm.permanentBandSheetHistory ?? [])]
    bHistory.unshift({
      id: `bs-hist-${Date.now()}`,
      role: 'band_sheet',
      label: 'BandSheet permanente anterior (preservada)',
      localPath: prevBandSheet,
      origin: 'user_official',
      priorityRank: 3,
      lockedFromAutoReplace: true,
      addedAt: prevNorm.updatedAt,
      replacedAt: new Date().toISOString(),
    })
    nextNorm.permanentBandSheetHistory = bHistory.slice(0, 20)
  }

  // Protege também o CharacterSheet individual de cada músico
  const prevMembersById = new Map(prevNorm.bandMembers.map((m) => [m.id, m]))
  nextNorm.bandMembers = nextNorm.bandMembers.map((m) => {
    const prevMember = prevMembersById.get(m.id)
    if (!prevMember?.characterSheetPath) return m
    const changed =
      normalizePathKey(prevMember.characterSheetPath) !== normalizePathKey(m.characterSheetPath ?? '')
    if (changed && !allowReplace) {
      blockedAutoReplace = true
      reason =
        reason ??
        `MUSICIAN_CHARACTER_SHEET_AUTO_REPLACE_FORBIDDEN: O CharacterSheet permanente de "${m.name}" não pode ser substituído automaticamente.`
      return {
        ...m,
        characterSheetPath: prevMember.characterSheetPath,
        characterSheetLocked: true,
        basePhotoPaths: dedupeStrings([
          m.primaryImagePath,
          prevMember.characterSheetPath,
          ...(m.additionalReferencePaths ?? []),
        ]),
      }
    }
    return m
  })

  return {
    profile: normalizeArtistIdentityProfile(nextNorm),
    blockedAutoReplace,
    reason,
  }
}

export interface ArtistReferenceCandidate {
  role: ArtistReferenceRole
  label: string
  localPath: string
  origin: ArtistReferenceOrigin
  priorityRank: number
  memberId?: string | null
  equipmentId?: string | null
}

/**
 * Ordena referências do artista garantindo prioridade absoluta para imagens oficiais fornecidas
 * pelo usuário antes de qualquer imagem criada por IA.
 */
export function resolvePrioritizedArtistReferences(
  profile: ArtistIdentityProfile,
  options?: {
    includeCharacterSheet?: boolean
    includeBandMemberIds?: string[]
    includeInstruments?: boolean
    includeMicrophones?: boolean
    aiGeneratedFallbackPaths?: string[]
  },
): ArtistReferenceCandidate[] {
  const norm = normalizeArtistIdentityProfile(profile)
  const includeSheet = options?.includeCharacterSheet !== false
  const memberFilter = options?.includeBandMemberIds
    ? new Set(options.includeBandMemberIds.map((id) => id.trim()))
    : null

  const out: ArtistReferenceCandidate[] = []
  const seen = new Set<string>()
  const push = (item: ArtistReferenceCandidate) => {
    const k = normalizePathKey(item.localPath)
    if (!k || seen.has(k)) return
    seen.add(k)
    out.push(item)
  }

  for (const asset of norm.officialReferenceAssets ?? []) {
    if (asset.role === 'character_sheet' && !includeSheet) continue
    if (
      (asset.role === 'musician_primary' ||
        asset.role === 'musician_character_sheet' ||
        asset.role === 'musician_additional') &&
      memberFilter &&
      (!asset.memberId || !memberFilter.has(asset.memberId))
    ) {
      continue
    }
    if (asset.role === 'instrument' && options?.includeInstruments === false) continue
    if (asset.role === 'microphone' && options?.includeMicrophones === false) continue

    push({
      role: asset.role,
      label: asset.label,
      localPath: asset.localPath,
      origin: asset.origin,
      priorityRank: asset.priorityRank,
      memberId: asset.memberId,
      equipmentId: asset.equipmentId,
    })
  }

  for (const [idx, aiPath] of (options?.aiGeneratedFallbackPaths ?? []).entries()) {
    push({
      role: 'facial',
      label: `Fallback gerado por IA #${idx + 1}`,
      localPath: aiPath,
      origin: 'ai_generated',
      priorityRank: 500 + idx,
    })
  }

  return out.sort((a, b) => {
    if (a.origin !== b.origin) return a.origin === 'user_official' ? -1 : 1
    return a.priorityRank - b.priorityRank
  })
}

export interface CanonicalOfficialAssetResolution {
  localPath: string
  ingredientType:
    | 'singer_character_sheet'
    | 'singer_primary_official'
    | 'singer_face_reinforcement'
    | 'musician_character_sheet'
    | 'musician_body_instrument_crop'
    | 'musician_face_reinforcement'
    | 'band_sheet_consolidated'
  label: string
  isFullSheet: boolean
  selectionReason: string
}

/**
 * Resolve o ativo oficial prioritário do cantor (hierarquia obrigatória):
 * 1. CharacterSheet oficial completo do cantor (`permanentCharacterSheetPath`)
 * 2. Imagem principal oficial (`primaryOfficialImagePath`) — apenas fallback sem CharacterSheet
 * 3. Recorte facial / basePhotoPaths — último recurso
 */
export function resolveSingerCanonicalOfficialAsset(
  profile: ArtistIdentityProfile,
  fileExistsFn: (localPath: string) => boolean = () => true,
): CanonicalOfficialAssetResolution | null {
  const norm = normalizeArtistIdentityProfile(profile)
  if (norm.permanentCharacterSheetPath && fileExistsFn(norm.permanentCharacterSheetPath)) {
    return {
      localPath: norm.permanentCharacterSheetPath,
      ingredientType: 'singer_character_sheet',
      label: `CharacterSheet Oficial Completo — ${norm.stageName}`,
      isFullSheet: true,
      selectionReason: 'CharacterSheet oficial completo do cantor (prioridade obrigatória #1).',
    }
  }
  if (norm.primaryOfficialImagePath && fileExistsFn(norm.primaryOfficialImagePath)) {
    return {
      localPath: norm.primaryOfficialImagePath,
      ingredientType: 'singer_primary_official',
      label: `Imagem Principal Oficial — ${norm.stageName}`,
      isFullSheet: false,
      selectionReason: 'Fallback oficial do cantor (CharacterSheet completo não cadastrado).',
    }
  }
  const extractedFace = norm.characterSheetAnalysis?.crops.find(
    (c) =>
      (c.semanticCategory === 'face_front' || c.kind === 'singer_face_closeup') &&
      Boolean(c.cropPath) &&
      fileExistsFn(c.cropPath),
  )?.cropPath
  if (extractedFace) {
    return {
      localPath: extractedFace,
      ingredientType: 'singer_face_reinforcement',
      label: `Recorte Facial Oficial — ${norm.stageName}`,
      isFullSheet: false,
      selectionReason: 'Recorte facial oficial do cantor (fallback sem prancha completa).',
    }
  }
  const baseFallback = (norm.basePhotoPaths ?? []).find((p) => Boolean(p?.trim()) && fileExistsFn(p))
  if (baseFallback) {
    return {
      localPath: baseFallback,
      ingredientType: 'singer_primary_official',
      label: `Referência Base Oficial — ${norm.stageName}`,
      isFullSheet: false,
      selectionReason: 'Foto base oficial do cantor (fallback sem CharacterSheet).',
    }
  }
  return null
}

/**
 * Resolve o ativo oficial prioritário de um músico individual (hierarquia obrigatória):
 * 1. CharacterSheet individual completo (`member.characterSheetPath`) — PRIORIDADE ABSOLUTA
 * 2. Recorte corpo + instrumento (`member.extractedBodyInstrumentCropPath`) — fallback preservando corpo/instrumento
 * 3. Imagem principal / recorte facial (`member.primaryImagePath` / `member.extractedFaceCropPath`) — apenas quando NÃO há CharacterSheet individual
 * 4. BandSheet consolidada (`profile.permanentBandSheetPath`) — último fallback
 */
export function resolveMusicianCanonicalOfficialAsset(
  member: ArtistBandMember,
  profile: ArtistIdentityProfile,
  fileExistsFn: (localPath: string) => boolean = () => true,
): CanonicalOfficialAssetResolution | null {
  const norm = normalizeArtistIdentityProfile(profile)
  const normMember = norm.bandMembers.find((m) => m.id === member.id) ?? member

  if (normMember.characterSheetPath && fileExistsFn(normMember.characterSheetPath)) {
    return {
      localPath: normMember.characterSheetPath,
      ingredientType: 'musician_character_sheet',
      label: `CharacterSheet Individual Completo — ${normMember.name}`,
      isFullSheet: true,
      selectionReason:
        'CharacterSheet individual completo do músico (prioridade obrigatória #1: preserva rosto, corpo, cabelo, barba, tatuagens e instrumento oficial).',
    }
  }
  if (
    normMember.extractedBodyInstrumentCropPath &&
    fileExistsFn(normMember.extractedBodyInstrumentCropPath)
  ) {
    return {
      localPath: normMember.extractedBodyInstrumentCropPath,
      ingredientType: 'musician_body_instrument_crop',
      label: `Corpo e Instrumento Oficial — ${normMember.name}`,
      isFullSheet: false,
      selectionReason:
        'Recorte corpo+instrumento extraído da BandSheet (fallback porque não há CharacterSheet individual cadastrado).',
    }
  }
  if (normMember.primaryImagePath && fileExistsFn(normMember.primaryImagePath)) {
    return {
      localPath: normMember.primaryImagePath,
      ingredientType: 'musician_face_reinforcement',
      label: `Referência Facial / Principal — ${normMember.name}`,
      isFullSheet: false,
      selectionReason:
        'Imagem facial/principal individual (fallback porque não há CharacterSheet individual cadastrado).',
    }
  }
  if (normMember.extractedFaceCropPath && fileExistsFn(normMember.extractedFaceCropPath)) {
    return {
      localPath: normMember.extractedFaceCropPath,
      ingredientType: 'musician_face_reinforcement',
      label: `Recorte Facial Extraído — ${normMember.name}`,
      isFullSheet: false,
      selectionReason:
        'Recorte facial extraído da BandSheet (fallback porque não há CharacterSheet individual cadastrado).',
    }
  }
  const baseFallback = (normMember.basePhotoPaths ?? []).find((p) => Boolean(p?.trim()) && fileExistsFn(p))
  if (baseFallback) {
    return {
      localPath: baseFallback,
      ingredientType: 'musician_face_reinforcement',
      label: `Referência Base — ${normMember.name}`,
      isFullSheet: false,
      selectionReason: 'Referência base individual do músico (fallback).',
    }
  }
  if (norm.permanentBandSheetPath && fileExistsFn(norm.permanentBandSheetPath)) {
    return {
      localPath: norm.permanentBandSheetPath,
      ingredientType: 'band_sheet_consolidated',
      label: `BandSheet Oficial Consolidada — ${norm.stageName}`,
      isFullSheet: true,
      selectionReason: 'BandSheet consolidada usada como último fallback para o músico.',
    }
  }
  return null
}

/**
 * Resolve a BandSheet oficial consolidada da banda (obrigatória para gerações coletivas de banda).
 */
export function resolveBandConsolidatedSheetAsset(
  profile: ArtistIdentityProfile,
  fileExistsFn: (localPath: string) => boolean = () => true,
): CanonicalOfficialAssetResolution | null {
  const norm = normalizeArtistIdentityProfile(profile)
  if (norm.permanentBandSheetPath && fileExistsFn(norm.permanentBandSheetPath)) {
    return {
      localPath: norm.permanentBandSheetPath,
      ingredientType: 'band_sheet_consolidated',
      label: `BandSheet Oficial Consolidada — ${norm.stageName}`,
      isFullSheet: true,
      selectionReason: 'BandSheet oficial consolidada da banda (identidade coletiva obrigatória #1).',
    }
  }
  const groupFallback = (norm.bandGroupReferencePaths ?? []).find((p) => Boolean(p?.trim()) && fileExistsFn(p))
  if (groupFallback) {
    return {
      localPath: groupFallback,
      ingredientType: 'band_sheet_consolidated',
      label: `Referência Coletiva da Banda — ${norm.stageName}`,
      isFullSheet: true,
      selectionReason: 'Foto coletiva oficial da banda (fallback de BandSheet).',
    }
  }
  return null
}

export interface ArtistReadinessItem {
  code:
    | 'ARTIST_PROFILE_MISSING'
    | 'PRIMARY_OFFICIAL_IMAGE_MISSING'
    | 'PRIMARY_OFFICIAL_IMAGE_NOT_FOUND_ON_DISK'
    | 'CHARACTER_SHEET_MISSING'
    | 'CHARACTER_SHEET_NOT_FOUND_ON_DISK'
    | 'MUSICIAN_REFERENCE_MISSING'
    | 'MUSICIAN_REFERENCE_NOT_FOUND_ON_DISK'
    | 'TATTOO_ANATOMICAL_LOCATION_INCOMPLETE'
    | 'FACIAL_IDENTITY_NOTES_EMPTY'
  severity: 'error' | 'warning'
  message: string
  memberId?: string
  filePath?: string
}

export interface ArtistIdentityReadinessReport {
  readyForPaidGeneration: boolean
  hasPermanentProfile: boolean
  hasPrimaryOfficialImage: boolean
  hasPermanentCharacterSheet: boolean
  hasPermanentBandSheet: boolean
  bandMembersCount: number
  bandMembersWithReferenceCount: number
  officialReferencesCount: number
  items: ArtistReadinessItem[]
}

export function auditArtistIdentityReadiness(
  profile: ArtistIdentityProfile | null,
  fileExistsFn: (localPath: string) => boolean = () => true,
): ArtistIdentityReadinessReport {
  if (!profile) {
    return {
      readyForPaidGeneration: false,
      hasPermanentProfile: false,
      hasPrimaryOfficialImage: false,
      hasPermanentCharacterSheet: false,
      hasPermanentBandSheet: false,
      bandMembersCount: 0,
      bandMembersWithReferenceCount: 0,
      officialReferencesCount: 0,
      items: [
        {
          code: 'ARTIST_PROFILE_MISSING',
          severity: 'error',
          message:
            'O artista selecionado ainda não possui cadastro de identidade visual permanente. Envie a prancha do cantor (CharacterSheet) na área de Identidade Visual antes de iniciar gerações pagas.',
        },
      ],
    }
  }

  const norm = normalizeArtistIdentityProfile(profile)
  const items: ArtistReadinessItem[] = []

  const hasSheet = Boolean(norm.permanentCharacterSheetPath)
  const sheetExists = hasSheet && fileExistsFn(norm.permanentCharacterSheetPath!)
  const hasPrimary = Boolean(norm.primaryOfficialImagePath)
  const primaryExists = hasPrimary && fileExistsFn(norm.primaryOfficialImagePath!)
  const hasBandSheet = Boolean(norm.permanentBandSheetPath)
  const bandSheetExists = hasBandSheet && fileExistsFn(norm.permanentBandSheetPath!)

  // Padrão definitivo: CharacterSheet consolidada por si só já satisfaz a identidade visual do cantor (sem exigir foto individual separada!)
  if (!hasSheet && !hasPrimary) {
    items.push({
      code: 'PRIMARY_OFFICIAL_IMAGE_MISSING',
      severity: 'error',
      message: `Envie a prancha consolidada do cantor (CharacterSheet) ou a foto oficial principal de "${norm.stageName}" antes de gerar.`,
    })
  } else {
    if (hasPrimary && !primaryExists && !sheetExists) {
      items.push({
        code: 'PRIMARY_OFFICIAL_IMAGE_NOT_FOUND_ON_DISK',
        severity: 'error',
        message: `A imagem principal oficial de "${norm.stageName}" não foi encontrada no disco (${norm.primaryOfficialImagePath}).`,
        filePath: norm.primaryOfficialImagePath!,
      })
    }
    if (hasSheet && !sheetExists) {
      items.push({
        code: 'CHARACTER_SHEET_NOT_FOUND_ON_DISK',
        severity: 'error',
        message: `O CharacterSheet permanente de "${norm.stageName}" não foi encontrado no disco (${norm.permanentCharacterSheetPath}).`,
        filePath: norm.permanentCharacterSheetPath!,
      })
    } else if (!hasSheet) {
      items.push({
        code: 'CHARACTER_SHEET_MISSING',
        severity: 'warning',
        message: `Recomendado cadastrar a prancha consolidada do cantor (CharacterSheet) para "${norm.stageName}" para extração automática de ângulos e recortes faciais.`,
      })
    }
  }

  if (!norm.facialIdentityNotes.trim() && !norm.immutablePhysicalTraits?.trim()) {
    items.push({
      code: 'FACIAL_IDENTITY_NOTES_EMPTY',
      severity: 'warning',
      message: `Características físicas imutáveis / notas faciais de "${norm.stageName}" estão vazias.`,
    })
  }

  for (const tattoo of norm.tattoos ?? []) {
    if (!tattoo.anatomicalLocation.trim()) {
      items.push({
        code: 'TATTOO_ANATOMICAL_LOCATION_INCOMPLETE',
        severity: 'warning',
        message: `Tatuagem "${tattoo.description}" está sem localização anatômica exata.`,
      })
    }
  }

  const validGroupPhoto =
    bandSheetExists || (norm.bandGroupReferencePaths ?? []).some((p) => fileExistsFn(p))
  let bandMembersWithReferenceCount = 0
  for (const member of norm.bandMembers) {
    const memberPaths = dedupeStrings([
      member.extractedFaceCropPath,
      member.primaryImagePath,
      member.characterSheetPath,
      member.extractedBodyInstrumentCropPath,
      ...(member.additionalReferencePaths ?? []),
      ...member.basePhotoPaths,
    ])
    const existingMemberPath = memberPaths.find((p) => fileExistsFn(p))
    if (existingMemberPath || validGroupPhoto) {
      bandMembersWithReferenceCount += 1
    } else if (memberPaths.length > 0) {
      items.push({
        code: 'MUSICIAN_REFERENCE_NOT_FOUND_ON_DISK',
        severity: 'warning',
        memberId: member.id,
        filePath: memberPaths[0],
        message: `Imagem de referência do músico "${member.name}" (${member.musicalRole || member.instrument}) não foi encontrada no disco.`,
      })
    } else {
      items.push({
        code: 'MUSICIAN_REFERENCE_MISSING',
        severity: 'warning',
        memberId: member.id,
        message: `Músico "${member.name}" (${member.musicalRole || member.instrument}) ainda não possui BandSheet consolidada nem foto individual.`,
      })
    }
  }

  const officialReferencesCount = (norm.officialReferenceAssets ?? []).filter(
    (a) => a.origin === 'user_official' && fileExistsFn(a.localPath),
  ).length

  return {
    readyForPaidGeneration: !items.some((i) => i.severity === 'error'),
    hasPermanentProfile: true,
    hasPrimaryOfficialImage: primaryExists || sheetExists,
    hasPermanentCharacterSheet: sheetExists,
    hasPermanentBandSheet: bandSheetExists,
    bandMembersCount: norm.bandMembers.length,
    bandMembersWithReferenceCount,
    officialReferencesCount,
    items,
  }
}

export function collectAllArtistImagePathKeys(profile: ArtistIdentityProfile): Set<string> {
  const norm = normalizeArtistIdentityProfile(profile)
  const keys = new Set<string>()
  const add = (p?: string | null) => {
    const k = normalizePathKey(p ?? '')
    if (k) keys.add(k)
  }
  add(norm.primaryOfficialImagePath)
  add(norm.permanentCharacterSheetPath)
  add(norm.permanentBandSheetPath)
  for (const c of norm.characterSheetAnalysis?.crops ?? []) add(c.cropPath)
  for (const c of norm.bandSheetAnalysis?.crops ?? []) add(c.cropPath)
  for (const p of norm.basePhotoPaths) add(p)
  for (const p of norm.facialReferencePaths ?? []) add(p)
  for (const p of norm.bodyReferencePaths ?? []) add(p)
  for (const p of norm.bandGroupReferencePaths ?? []) add(p)
  for (const h of norm.permanentCharacterSheetHistory ?? []) add(h.localPath)
  for (const h of norm.permanentBandSheetHistory ?? []) add(h.localPath)
  for (const a of norm.officialReferenceAssets ?? []) add(a.localPath)
  for (const t of norm.tattoos ?? []) add(t.referenceImagePath)
  for (const eq of norm.referenceInstruments ?? []) add(eq.referenceImagePath)
  for (const eq of norm.referenceMicrophones ?? []) add(eq.referenceImagePath)
  for (const m of norm.bandMembers) {
    add(m.primaryImagePath)
    add(m.characterSheetPath)
    add(m.extractedFaceCropPath)
    add(m.extractedBodyInstrumentCropPath)
    add(m.instrumentReferenceImagePath)
    for (const p of m.basePhotoPaths) add(p)
    for (const p of m.additionalReferencePaths ?? []) add(p)
    for (const t of m.tattoos ?? []) add(t.referenceImagePath)
  }
  return keys
}

export interface ArtistGenerationBindingValidationResult {
  allowed: boolean
  errorCode?:
    | 'ARTIST_NOT_LINKED_TO_PROJECT'
    | 'MANDATORY_ARTIST_REFERENCE_MISSING'
    | 'CROSS_ARTIST_REFERENCE_CONTAMINATION_BLOCKED'
    | 'FLOW_REAL_INGREDIENTS_REQUIRED'
  message: string
  missingReferences: string[]
  contaminatedPaths: Array<{ path: string; foreignChannelId: string; foreignArtistName: string }>
  warnings: string[]
  resolvedOfficialReferencePaths: string[]
}

/**
 * Validação obrigatória pré-geração (Seção 5):
 * 1. Consulta automaticamente o cadastro do artista selecionado.
 * 2. Bloqueia mistura de referências entre artistas diferentes (`CROSS_ARTIST_REFERENCE_CONTAMINATION_BLOCKED`).
 * 3. Valida presença física das referências obrigatórias ANTES de iniciar qualquer geração paga.
 * 4. Confirma que imagens reais (ingredientes) estão vinculadas ao Google Flow quando a geração envolve o cantor ou músicos.
 */
export function validateArtistBindingForImageGeneration(input: {
  selectedChannelId: string | null
  selectedArtistProfile: ArtistIdentityProfile | null
  otherArtistProfiles: ArtistIdentityProfile[]
  targetKind: 'reference_image' | 'scene_frame'
  targetNodeKind?: string
  requiresSingerIdentity: boolean
  requiresBandIdentity?: boolean
  candidateIngredientPaths: string[]
  promptText?: string
  fileExistsFn?: (localPath: string) => boolean
}): ArtistGenerationBindingValidationResult {
  const fileExists = input.fileExistsFn ?? (() => true)
  const warnings: string[] = []
  const missingReferences: string[] = []
  const contaminatedPaths: Array<{ path: string; foreignChannelId: string; foreignArtistName: string }> = []

  // 1. Verificar contaminação cruzada entre artistas diferentes (SEMPRE executa, mesmo em cenas sem o cantor!)
  const selectedOwnPaths = input.selectedArtistProfile
    ? collectAllArtistImagePathKeys(input.selectedArtistProfile)
    : new Set<string>()

  const foreignLookup = new Map<string, { channelId: string; stageName: string }>()
  for (const foreign of input.otherArtistProfiles) {
    if (input.selectedChannelId && foreign.channelId === input.selectedChannelId) continue
    for (const key of collectAllArtistImagePathKeys(foreign)) {
      if (!selectedOwnPaths.has(key)) {
        foreignLookup.set(key, { channelId: foreign.channelId, stageName: foreign.stageName })
      }
    }
  }

  for (const candidatePath of input.candidateIngredientPaths) {
    const key = normalizePathKey(candidatePath)
    const foreign = foreignLookup.get(key)
    if (foreign) {
      contaminatedPaths.push({
        path: candidatePath,
        foreignChannelId: foreign.channelId,
        foreignArtistName: foreign.stageName,
      })
    }
  }

  // Verifica também se o prompt menciona explicitamente outro artista cadastrado (evita mistura inadvertida)
  const promptLower = (input.promptText ?? '').toLowerCase()
  if (promptLower && input.selectedArtistProfile) {
    const selectedNameLower = input.selectedArtistProfile.stageName.trim().toLowerCase()
    for (const foreign of input.otherArtistProfiles) {
      if (foreign.channelId === input.selectedArtistProfile.channelId) continue
      const fName = foreign.stageName.trim().toLowerCase()
      if (fName.length >= 5 && fName !== selectedNameLower && promptLower.includes(fName)) {
        contaminatedPaths.push({
          path: `prompt:${foreign.stageName}`,
          foreignChannelId: foreign.channelId,
          foreignArtistName: foreign.stageName,
        })
      }
    }
  }

  if (contaminatedPaths.length > 0) {
    const detail = contaminatedPaths
      .map((c) => `"${c.path}" pertence ao artista "${c.foreignArtistName}" (${c.foreignChannelId})`)
      .join('; ')
    return {
      allowed: false,
      errorCode: 'CROSS_ARTIST_REFERENCE_CONTAMINATION_BLOCKED',
      message: `Mistura de referências entre artistas diferentes bloqueada antes da geração paga: ${detail}.`,
      missingReferences: [],
      contaminatedPaths,
      warnings,
      resolvedOfficialReferencePaths: [],
    }
  }

  const requiresIdentity = input.requiresSingerIdentity || Boolean(input.requiresBandIdentity)
  if (!requiresIdentity) {
    return {
      allowed: true,
      message: 'Geração não envolve identidade do cantor/banda; validação cruzada aprovada.',
      missingReferences: [],
      contaminatedPaths: [],
      warnings,
      resolvedOfficialReferencePaths: input.selectedArtistProfile
        ? resolvePrioritizedArtistReferences(input.selectedArtistProfile).map((r) => r.localPath)
        : [],
    }
  }

  if (!input.selectedChannelId) {
    return {
      allowed: false,
      errorCode: 'ARTIST_NOT_LINKED_TO_PROJECT',
      message:
        'Nenhum artista está vinculado a este projeto. Selecione um artista cadastrado antes de iniciar gerações pagas.',
      missingReferences: ['Artista vinculado ao projeto'],
      contaminatedPaths: [],
      warnings,
      resolvedOfficialReferencePaths: [],
    }
  }

  const readiness = auditArtistIdentityReadiness(input.selectedArtistProfile, fileExists)
  if (!input.selectedArtistProfile) {
    return {
      allowed: false,
      errorCode: 'MANDATORY_ARTIST_REFERENCE_MISSING',
      message: readiness.items[0]?.message || 'Cadastro permanente do artista ausente.',
      missingReferences: ['Cadastro de identidade visual permanente do artista'],
      contaminatedPaths: [],
      warnings,
      resolvedOfficialReferencePaths: [],
    }
  }

  const norm = normalizeArtistIdentityProfile(input.selectedArtistProfile)
  if (input.requiresSingerIdentity) {
    const hasPrimaryOnDisk =
      Boolean(norm.primaryOfficialImagePath) && fileExists(norm.primaryOfficialImagePath!)
    const hasSheetOnDisk =
      Boolean(norm.permanentCharacterSheetPath) && fileExists(norm.permanentCharacterSheetPath!)
    if (!hasPrimaryOnDisk && !hasSheetOnDisk) {
      missingReferences.push(
        `Prancha do cantor (CharacterSheet) ou imagem oficial principal de "${norm.stageName}"`,
      )
    }
    if (!norm.permanentCharacterSheetPath) {
      warnings.push(
        `CharacterSheet permanente oficial de "${norm.stageName}" ainda não cadastrado (recomenda-se cadastrar na área do artista).`,
      )
    } else if (!hasSheetOnDisk) {
      missingReferences.push(
        `CharacterSheet permanente de "${norm.stageName}" ausente em disco (${norm.permanentCharacterSheetPath})`,
      )
    }
  }

  if (input.requiresBandIdentity) {
    const hasAnyBandRef =
      (Boolean(norm.permanentBandSheetPath) && fileExists(norm.permanentBandSheetPath!)) ||
      (norm.bandGroupReferencePaths ?? []).some((p) => fileExists(p)) ||
      norm.bandMembers.some((m) =>
        dedupeStrings([
          m.extractedFaceCropPath,
          m.primaryImagePath,
          m.characterSheetPath,
          m.extractedBodyInstrumentCropPath,
          ...m.basePhotoPaths,
        ]).some((p) => fileExists(p)),
      )
    if (!hasAnyBandRef) {
      missingReferences.push(
        `Prancha da banda (BandSheet) ou referência oficial dos músicos de "${norm.stageName}"`,
      )
    }
  }

  if (missingReferences.length > 0) {
    return {
      allowed: false,
      errorCode: 'MANDATORY_ARTIST_REFERENCE_MISSING',
      message: `Geração paga bloqueada: faltam referências obrigatórias do artista "${norm.stageName}": ${missingReferences.join('; ')}. Adicione-as na área de Identidade Visual do Artista antes de continuar.`,
      missingReferences,
      contaminatedPaths: [],
      warnings,
      resolvedOfficialReferencePaths: [],
    }
  }

  const existingIngredients = input.candidateIngredientPaths.filter((p) => Boolean(p?.trim()) && fileExists(p))
  if (existingIngredients.length === 0) {
    return {
      allowed: false,
      errorCode: 'FLOW_REAL_INGREDIENTS_REQUIRED',
      message: `Geração paga bloqueada: nenhuma imagem oficial ou derivada real do artista "${norm.stageName}" foi vinculada como ingrediente no Google Flow. Não é permitido depender apenas de descrição textual.`,
      missingReferences: ['Ingrediente real de imagem vinculado ao Google Flow'],
      contaminatedPaths: [],
      warnings,
      resolvedOfficialReferencePaths: resolvePrioritizedArtistReferences(norm).map((r) => r.localPath),
    }
  }

  return {
    allowed: true,
    message: `Vinculação obrigatória validada para "${norm.stageName}" com ${existingIngredients.length} ingrediente(s) real(is) e zero contaminação cruzada.`,
    missingReferences: [],
    contaminatedPaths: [],
    warnings,
    resolvedOfficialReferencePaths: resolvePrioritizedArtistReferences(norm).map((r) => r.localPath),
  }
}

export interface ContinuityAuditIssue {
  sceneNumber: number
  rule:
    | 'facial_identity'
    | 'tattoos_no_mirroring'
    | 'production_wardrobe'
    | 'instruments'
    | 'microphone'
    | 'scenario_architecture'
    | 'spatial_positioning'
    | 'lipsync_framing'
  severity: 'error' | 'warning'
  code: string
  message: string
}

export interface ContinuityAuditSceneInput {
  sceneNumber: number
  sceneKind: 'vocal_lipsync' | 'broll'
  requiresLipSync: boolean
  performanceMode?: 'vocal_lipsync' | 'instrumental_performance' | 'broll'
  framing: string
  location?: string
  wardrobe?: string
  singerPosition?: string
  charactersPosition?: string
  presentCharacters?: string[]
  initialState?: string
  finalState?: string
  flowPrompt?: string
  ltxPrompt?: string
  veoPrompt?: string
}

export interface VisualContinuityAuditResult {
  passed: boolean
  rulesEvaluated: number
  issues: ContinuityAuditIssue[]
}

const MIRROR_FLIP_PATTERN =
  /\b(mirror(?:ed|ing)?\s+(?:image|frame|shot|view|horizontally)|flipped\s+horizontally|horizontal\s+flip|espelhad[oa]|espelhar\s+horizontalmente|invertid[oa]\s+horizontalmente)\b/i
const NEGATED_MIRROR_PATTERN =
  /\b(no|without|never|not|unmirrored|sem|nunca|n[aã]o|proibid[oa])\s+(?:horizontal\s+)?(?:mirror(?:ed|ing)?|flip(?:ped)?|espelh\w+|invert\w+)/gi
const MIC_OBSTRUCTS_MOUTH_PATTERN =
  /\b(microphone\s+(?:covering|blocking|obscuring|hiding|directly\s+in\s+front\s+of)\s+(?:the\s+)?(?:mouth|lips|face)|microfone\s+(?:cobrindo|tampando|obstruindo)\s+(?:a\s+)?boca)\b/i

function stripNegatedMirrorPhrases(text: string): string {
  return String(text ?? '').replace(NEGATED_MIRROR_PATTERN, ' ')
}

function extractInstrumentFamily(text: string): Set<string> {
  const lower = text.toLowerCase()
  const families = new Set<string>()
  if (/\b(bateria|baterista|drums?|drummer|snare|hi[-\s]?hat|cymbals?|drumsticks?|baquetas)\b/.test(lower)) {
    families.add('drums')
  }
  if (/\b(baixo|baixista|bass\s+guitar|electric\s+bass)\b/.test(lower)) {
    families.add('bass')
  }
  if (/\b(viol[aã]o|acoustic\s+guitar|nylon\s+guitar|viola\s+caipira)\b/.test(lower)) {
    families.add('acoustic_guitar')
  }
  if (/\b(guitarra|telecaster|stratocaster|les\s+paul|electric\s+guitar)\b/.test(lower)) {
    families.add('electric_guitar')
  }
  if (/\b(teclado|piano|keyboard|synth|synthesizer|grand\s+piano)\b/.test(lower)) {
    families.add('keys')
  }
  if (/\b(violino|violin|cello|violoncelo|fiddle)\b/.test(lower)) {
    families.add('strings')
  }
  return families
}

/**
 * Motor determinístico de Continuidade Visual (Seção 6):
 * Valida obrigatoriamente:
 * 1. Identidade facial (sem vazamento de outros artistas)
 * 2. Tatuagens sem espelhamento e lateralidade anatômica preservada
 * 3. Figurinos consistentes dentro da mesma produção
 * 4. Instrumentos corretos conforme cadastro da banda/artista
 * 5. Microfone correto e sem obstrução da boca em LipSync
 * 6. Arquitetura do cenário coerente com a Bíblia Visual
 * 7. Posicionamento espacial do cantor e dos músicos consistente
 * 8. Enquadramento de LipSync priorizando Medium Shot e Medium Close-Up com rosto/boca visíveis
 */
export function auditVisualContinuity(input: {
  artistProfile: ArtistIdentityProfile | null
  otherArtistProfiles?: ArtistIdentityProfile[]
  visualBible?: VisualBibleDocument | null
  productionCustomMicrophone?: string | null
  scenes: ContinuityAuditSceneInput[]
}): VisualContinuityAuditResult {
  const issues: ContinuityAuditIssue[] = []
  const normArtist = input.artistProfile ? normalizeArtistIdentityProfile(input.artistProfile) : null
  const tattoos = normArtist?.tattoos ?? []
  const hasNonMirrorMarks =
    tattoos.some((t) => t.neverMirror) || Boolean(normArtist?.distinctiveMarks?.trim())

  const seenWardrobesByLocation = new Map<string, { wardrobe: string; firstScene: number }>()
  let prevScene: ContinuityAuditSceneInput | null = null

  for (const scene of input.scenes) {
    const combinedPrompt = [scene.flowPrompt, scene.ltxPrompt, scene.veoPrompt]
      .filter(Boolean)
      .join(' \n ')
    const combinedLower = combinedPrompt.toLowerCase()
    const isVocalLipSync = scene.requiresLipSync && scene.performanceMode !== 'instrumental_performance'

    // 1. Identidade facial (anti-vazamento entre artistas)
    if (normArtist && input.otherArtistProfiles?.length) {
      const ownLower = normArtist.stageName.toLowerCase()
      for (const other of input.otherArtistProfiles) {
        if (other.channelId === normArtist.channelId) continue
        const otherName = other.stageName.trim().toLowerCase()
        if (otherName.length >= 5 && otherName !== ownLower && combinedLower.includes(otherName)) {
          issues.push({
            sceneNumber: scene.sceneNumber,
            rule: 'facial_identity',
            severity: 'error',
            code: 'CONTINUITY_CROSS_ARTIST_NAME_LEAK',
            message: `Cena #${scene.sceneNumber} menciona outro artista cadastrado ("${other.stageName}") em vez de "${normArtist.stageName}".`,
          })
        }
      }
    }

    // 2. Tatuagens sem espelhamento e lateralidade anatômica
    if (hasNonMirrorMarks && combinedPrompt.trim()) {
      const cleanedMirrorText = stripNegatedMirrorPhrases(combinedPrompt)
      if (MIRROR_FLIP_PATTERN.test(cleanedMirrorText)) {
        issues.push({
          sceneNumber: scene.sceneNumber,
          rule: 'tattoos_no_mirroring',
          severity: 'error',
          code: 'CONTINUITY_MIRRORING_FORBIDDEN_WITH_TATTOO',
          message: `Cena #${scene.sceneNumber} contém instrução de espelhamento horizontal, proibido quando há tatuagens/marcas permanentes cadastradas.`,
        })
      }

      for (const tattoo of tattoos) {
        if (tattoo.anatomicalSide === 'left') {
          const isNeck = /pesco[çc]o|neck/i.test(tattoo.anatomicalLocation)
          if (
            isNeck &&
            /\b(tattoo|cross|cruz)\b.{0,35}\b(right\s+side\s+of\s+(?:the\s+)?neck|lado\s+direito\s+do\s+pesco[çc]o)\b/i.test(
              combinedLower,
            )
          ) {
            issues.push({
              sceneNumber: scene.sceneNumber,
              rule: 'tattoos_no_mirroring',
              severity: 'error',
              code: 'CONTINUITY_TATTOO_LATERALITY_CONFLICT',
              message: `Cena #${scene.sceneNumber} inverteu a lateralidade da tatuagem "${tattoo.description}" (cadastrada no lado anatômico esquerdo: ${tattoo.anatomicalLocation}).`,
            })
          }
        } else if (tattoo.anatomicalSide === 'right') {
          const isNeck = /pesco[çc]o|neck/i.test(tattoo.anatomicalLocation)
          if (
            isNeck &&
            /\b(tattoo|cross|cruz)\b.{0,35}\b(left\s+side\s+of\s+(?:the\s+)?neck|lado\s+esquerdo\s+do\s+pesco[çc]o)\b/i.test(
              combinedLower,
            )
          ) {
            issues.push({
              sceneNumber: scene.sceneNumber,
              rule: 'tattoos_no_mirroring',
              severity: 'error',
              code: 'CONTINUITY_TATTOO_LATERALITY_CONFLICT',
              message: `Cena #${scene.sceneNumber} inverteu a lateralidade da tatuagem "${tattoo.description}" (cadastrada no lado anatômico direito: ${tattoo.anatomicalLocation}).`,
            })
          }
        }
      }
    }

    // 3. Figurinos dentro da mesma produção
    const wardrobeStr = (scene.wardrobe ?? '').trim()
    const locationKey = (scene.location ?? '').trim().toLowerCase()
    if (wardrobeStr && locationKey) {
      const prevW = seenWardrobesByLocation.get(locationKey)
      if (!prevW) {
        seenWardrobesByLocation.set(locationKey, { wardrobe: wardrobeStr, firstScene: scene.sceneNumber })
      } else if (
        prevW.wardrobe.toLowerCase() !== wardrobeStr.toLowerCase() &&
        !wardrobeStr.toLowerCase().includes(prevW.wardrobe.toLowerCase().slice(0, 16))
      ) {
        issues.push({
          sceneNumber: scene.sceneNumber,
          rule: 'production_wardrobe',
          severity: 'warning',
          code: 'CONTINUITY_WARDROBE_DRIFT',
          message: `Cena #${scene.sceneNumber} altera o figurino na mesma locação ("${scene.location}") em relação à cena #${prevW.firstScene}. Verifique se a troca de figurino é intencional na Bíblia Visual.`,
        })
      }
    }

    // 4. Instrumentos corretos por músico da banda
    if (normArtist && normArtist.bandMembers.length > 0 && combinedPrompt.trim()) {
      for (const member of normArtist.bandMembers) {
        const memberNameLower = member.name.trim().toLowerCase()
        if (memberNameLower.length < 3) continue
        const mentionedInScene =
          combinedLower.includes(memberNameLower) ||
          (scene.presentCharacters ?? []).some((c) => c.toLowerCase().includes(memberNameLower))
        if (!mentionedInScene) continue

        const expectedFamilies = extractInstrumentFamily(
          `${member.officialInstrument || member.instrument} ${member.musicalRole || ''}`,
        )
        if (expectedFamilies.size === 0) continue

        // Checa apenas se o prompt é focado especificamente nesse músico (ex.: cena solo instrumental ou 1 integrante citado)
        const otherMembersMentioned = normArtist.bandMembers.some(
          (o) => o.id !== member.id && o.name.trim().length >= 3 && combinedLower.includes(o.name.trim().toLowerCase()),
        )
        if (!otherMembersMentioned) {
          const promptFamilies = extractInstrumentFamily(combinedPrompt)
          if (promptFamilies.size > 0) {
            const matchesExpected = [...expectedFamilies].some((f) => promptFamilies.has(f))
            if (!matchesExpected) {
              issues.push({
                sceneNumber: scene.sceneNumber,
                rule: 'instruments',
                severity: 'error',
                code: 'CONTINUITY_INSTRUMENT_MISMATCH',
                message: `Cena #${scene.sceneNumber} atribui instrumento divergente ao músico "${member.name}" (instrumento oficial cadastrado: ${member.officialInstrument || member.instrument}).`,
              })
            }
          }
        }
      }
    }

    // 5. Microfone correto e sem obstrução labial em LipSync
    if (isVocalLipSync && MIC_OBSTRUCTS_MOUTH_PATTERN.test(combinedPrompt)) {
      issues.push({
        sceneNumber: scene.sceneNumber,
        rule: 'microphone',
        severity: 'error',
        code: 'CONTINUITY_MICROPHONE_OBSTRUCTS_MOUTH',
        message: `Cena #${scene.sceneNumber} posiciona o microfone obstruindo a boca durante LipSync; mantenha lábios e rosto completamente visíveis.`,
      })
    }
    const primaryMic =
      input.productionCustomMicrophone?.trim() ||
      normArtist?.referenceMicrophones?.find((m) => m.isPrimary)?.name ||
      normArtist?.referenceMicrophones?.[0]?.name ||
      ''
    if (
      primaryMic &&
      /\b(wireless\s+headset|lapel\s+mic|lapela)\b/i.test(combinedLower) &&
      !/headset|lapel|lapela/i.test(primaryMic)
    ) {
      issues.push({
        sceneNumber: scene.sceneNumber,
        rule: 'microphone',
        severity: 'warning',
        code: 'CONTINUITY_MICROPHONE_CONFLICT',
        message: `Cena #${scene.sceneNumber} sugere microfone divergente da referência oficial/produção ("${primaryMic}").`,
      })
    }

    // 6. Arquitetura do cenário (alinhada à Bíblia Visual quando presente)
    if (input.visualBible?.geographyAndFloorPlan?.trim() && !scene.location?.trim()) {
      issues.push({
        sceneNumber: scene.sceneNumber,
        rule: 'scenario_architecture',
        severity: 'warning',
        code: 'CONTINUITY_SCENE_LOCATION_UNDECLARED',
        message: `Cena #${scene.sceneNumber} não declara setor/locação da arquitetura definida na Bíblia Visual.`,
      })
    }

    // 7. Posicionamento espacial do cantor e dos músicos
    if (
      prevScene &&
      prevScene.location &&
      scene.location &&
      prevScene.location.trim().toLowerCase() === scene.location.trim().toLowerCase() &&
      prevScene.singerPosition &&
      scene.singerPosition
    ) {
      const prevLeft = /\besquerd|stage\s+left|frame\s+left\b/i.test(prevScene.singerPosition)
      const prevRight = /\bdireit|stage\s+right|frame\s+right\b/i.test(prevScene.singerPosition)
      const curLeft = /\besquerd|stage\s+left|frame\s+left\b/i.test(scene.singerPosition)
      const curRight = /\bdireit|stage\s+right|frame\s+right\b/i.test(scene.singerPosition)
      const hasWalkOrMove = /\b(caminh|anda|desloc|move|walk|step|cross)\b/i.test(
        `${prevScene.finalState ?? ''} ${scene.initialState ?? ''}`,
      )
      if (((prevLeft && curRight) || (prevRight && curLeft)) && !hasWalkOrMove) {
        issues.push({
          sceneNumber: scene.sceneNumber,
          rule: 'spatial_positioning',
          severity: 'warning',
          code: 'CONTINUITY_SPATIAL_POSITION_JUMP',
          message: `Cena #${scene.sceneNumber} inverte o posicionamento espacial do cantor em relação à cena #${prevScene.sceneNumber} na mesma locação sem transição de deslocamento registrada.`,
        })
      }
    }

    // 8. Enquadramento LipSync (priorizar Medium Shot e Medium Close-Up, rosto e boca visíveis)
    if (isVocalLipSync) {
      const framingBlob = `${scene.framing} ${scene.flowPrompt ?? ''}`.trim()
      if (hasDistantOrBackLipSyncFraming(scene.framing) || hasDistantOrBackLipSyncFraming(scene.flowPrompt ?? '')) {
        issues.push({
          sceneNumber: scene.sceneNumber,
          rule: 'lipsync_framing',
          severity: 'error',
          code: 'CONTINUITY_LIPSYNC_FRAMING_DISTANT',
          message: `Cena de LipSync #${scene.sceneNumber} usa plano distante/costas; priorize Medium Shot ou Medium Close-Up com rosto e boca claramente visíveis.`,
        })
      } else if (framingBlob && !hasLipSyncAppropriateFraming(framingBlob)) {
        issues.push({
          sceneNumber: scene.sceneNumber,
          rule: 'lipsync_framing',
          severity: 'warning',
          code: 'CONTINUITY_LIPSYNC_FRAMING_UNSPECIFIED',
          message: `Cena de LipSync #${scene.sceneNumber} deve especificar Medium Shot ou Medium Close-Up com rosto e boca claramente visíveis.`,
        })
      }
    }

    prevScene = scene
  }

  return {
    passed: !issues.some((i) => i.severity === 'error'),
    rulesEvaluated: 8,
    issues,
  }
}
