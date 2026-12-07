import type {
  AiStudioDirectorProvider,
  AiStudioMultimodalTransport,
} from './productionDirectorConfig'
import type { VisualReferenceNodeKind, VisualReferenceRoleCategory } from './visualDependencyEngine'

export const VISUAL_BIBLE_P06_SCHEMA_VERSION = '2.0.0' as const

export type VisualReferenceTier =
  | 'permanent_existing'
  | 'indispensable_initial'
  | 'optional'
  | 'deferred_to_editor'

export interface VisualBibleInspectedImageRecord {
  assetRole:
    | 'singer_character_sheet'
    | 'band_consolidated_sheet'
    | 'musician_character_sheet'
    | 'instrument_reference'
    | 'microphone_reference'
  subjectName: string
  fileName: string
  localPath: string
  sha256: string
  sizeBytes: number
  dimensions: string | null
}

export interface VisualBibleSingerIdentityContract {
  stageName: string
  /** Identidade permanente imutável observada diretamente nas pranchas oficiais. */
  permanentIdentity: {
    facialStructure: string
    eyes: string
    hair: string
    beard: string
    bodyBuildAndProportions: string
    visibleTattoosAndLaterality: Array<{
      description: string
      anatomicalLocation: string
      anatomicalSide: 'left' | 'right' | 'center' | 'bilateral'
      neverMirror: true
      observedInPixels: boolean
    }>
    additionalObservedTraits: string[]
    neverMirrorRule: string
  }
  /** Identidade específica desta produção (figurino, acessórios, postura, iluminação, microfone). */
  productionIdentity: {
    postureAndStagePresence: string
    accessories: string[]
    lightingInteraction: string
    referenceClothingExcludedNote: string
  }
}

export interface VisualBibleMusicianIdentityContract {
  memberId: string
  name: string
  musicalRole: string
  officialInstrument: string
  observedPhysicalTraits: string
  observedInstrumentDetails: string
  observedHeadwearOrSignature: string
  permanentAssetRefIds: string[]
  permanentAssetFiles: string[]
  stagePositionSummary: string
  continuityRules: string[]
}

export interface VisualBibleWardrobeSpec {
  subjectRole: string
  subjectName: string
  pieces: string[]
  materials: string[]
  colors: string[]
  textures: string[]
  fitAndSilhouette: string
  footwear: string
  accessories: string[]
  collarAndTattooVisibility: string
  antiRepetitionAndRealismNote: string
}

export interface VisualBibleTheaterArchitectureSpec {
  venueTitle: string
  architecturalConcept: string
  stageDimensionsAndDepth: string
  prosceniumAndStageLip: string
  horseshoeSeatingGeometry: string
  balconyLevelsSpec: string
  verticalWoodPanelsSpec: string
  stageFloorSpec: string
  lightingRigAndFixtures: string
  aislesAndAccesses: string
  spatialContinuityInvariants: string[]
}

export interface VisualBibleStageCoordinateEntry {
  subjectName: string
  role: string
  instrument: string | null
  xFromAudienceLeftToRight: string
  yFromStageLipToBack: string
  facingOrientation: string
  instrumentOrientation: string | null
  relativeDistances: string
  movementAllowance: string
}

export interface VisualBibleStageSpatialMap {
  coordinateSystemDefinition: string
  audiencePovVsAnatomicalNote: string
  singerInitialPosition: VisualBibleStageCoordinateEntry
  singerAllowedMovementZone: string
  musicianPositions: VisualBibleStageCoordinateEntry[]
  drumKitAndBacklinePosition: string
  microphonesAndMonitorsLayout: string
  scenicPanelsAndLightingPositions: string
  stageToAudienceRelationship: string
}

export interface VisualBibleCameraPerspectiveSpec {
  cameraId: string
  label: string
  shotScale:
    | 'establishing_wide'
    | 'medium'
    | 'close_up'
    | 'front'
    | 'three_quarter'
    | 'lateral'
    | 'audience_proximity'
    | 'elevated'
    | 'band_complementary'
  cameraPositionInTheater: string
  opticalFeelAndFraming: string
  visibleBackgroundElements: string
  eligibleUsage: string
  continuityConstraints: string
}

export interface VisualBibleCameraMap {
  cinematographicLanguageSummary: string
  perspectives: VisualBibleCameraPerspectiveSpec[]
  spatialAxisAndEyelineRules: string[]
  anatomicalLateralityRules: string[]
  lipSyncFramingAndMicClearanceRule: string
}

export interface VisualBibleAudiencePlan {
  mandatoryPresenceRule: string
  estimatedHeadcountRange: string
  spatialDistribution: string
  balconyOccupancy: string
  frontRowsAndAisles: string
  stageRelation: string
  audienceLighting: string
  behaviorDuringSpokenSections: string
  behaviorDuringChoruses: string
  diversityAndAntiDuplicationRules: string[]
  framingRequirementNote: string
  visualAudienceVsMasterAudioDistinction: string
}

export interface VisualBibleMicrophoneAndInstrumentsSpec {
  singerMicrophone: {
    hasOfficialPhotoRegistered: boolean
    modelAndFinish: string
    handlingStyle: string
    lipSyncClearanceRule: string
    consistencyRule: string
  }
  officialBandInstruments: Array<{
    musicianName: string
    instrumentName: string
    observedVisualDetails: string
    accessories: string
  }>
  unattributedStyleTimbresRule: string
}

export interface VisualBibleDomesticContinuityContract {
  deferredToEditor: true
  blocksInitialPerformances: false
  charactersSpec: string
  residenceGeometry: string
  tableAndEmptyChairSpec: string
  cellphoneAndPropsSpec: string
  lightingAndPaletteContrast: string
  permanentObjectsContinuity: string[]
  emotionalProgressionAcrossActs: string[]
  editorResolutionGuidance: string
}

export interface VisualBiblePlannedReferenceItem {
  refId: string
  bracketTag: string
  label: string
  tier: VisualReferenceTier
  nodeKind: VisualReferenceNodeKind
  roleCategory: VisualReferenceRoleCategory
  aspectRatio: '16:9' | '9:16' | '1:1'
  upstreamRefIds: string[]
  linkedPerformanceIds: string[]
  justification: string
  ingredientStrategyNote: string
  plannedPrompt: string
  plannedPromptPtSummary: string
  continuityRules: string[]
}

export interface VisualBibleReferenceStrategySummary {
  permanentExistingCount: number
  permanentCanonicalSheetsCount: number
  indispensableInitialRefs: VisualBiblePlannedReferenceItem[]
  optionalRefs: VisualBiblePlannedReferenceItem[]
  deferredToEditorRefs: VisualBiblePlannedReferenceItem[]
  p08PerformanceFirstFramesContract: {
    performanceCount: number
    performanceIds: string[]
    distinctFromVisualBibleRefsNote: string
  }
  ingredientHierarchyPolicyNote: string
  generationAuthorizationPlan: {
    indispensableNewImagesCount: number
    optionalNewImagesCount: number
    deferredEditorialImagesCount: number
    plannedModel: string
    flowModality: string
    estimatedCreditsPerImage: number | null
    estimatedCreditsTotal: number | null
    creditsEstimateNote: string
    externalGenerationStarted: false
    requiresExplicitOwnerAuthorization: true
    visualBibleFullyValidated: boolean
    validationStatusReason: string
  }
}

export interface VisualBibleHumanInterventionRecord {
  version: number
  appliedAt: string
  actor: 'owner'
  summary: string
  note: string | null
  editedSections: string[]
  aiBaseProviderPreserved: AiStudioDirectorProvider
  aiBaseModelPreserved: string | null
}

export interface VisualBibleProvenanceRecord {
  provider: AiStudioDirectorProvider
  requestedModel: string | null
  canonicalModel: string | null
  effort: string | null
  executedAt: string
  durationMs: number
  promptSha256: string
  rawResponseSha256: string
  promptChars: number
  rawResponseChars: number
  wasContextTruncated: boolean
  cacheKey: string
  cacheHit: boolean
  realVisionExecuted: boolean
  multimodalTransportUsed: AiStudioMultimodalTransport
  inspectedImages: VisualBibleInspectedImageRecord[]
  rawAudioSent: false
  webResearchExecuted: false
  atlasHardcodedVenueOverrideRemoved: true
  revisionsRequestedCount: number
  validationNotes: string[]
  humanEditsCount: number
  lastEditedAt: string | null
  humanInterventions: VisualBibleHumanInterventionRecord[]
  provenanceArtifactPath: string | null
}

export interface VisualBibleP06Dossier {
  schemaVersion: typeof VISUAL_BIBLE_P06_SCHEMA_VERSION
  version: number
  runId: string
  projectId: string
  approvedConceptId: string
  approvedConceptTitle: string
  coverageMapVersion: number | null
  visualConceptSummary: string
  materialsAndPalette: string[]
  lightingDirection: string
  singerIdentity: VisualBibleSingerIdentityContract
  musicianContracts: VisualBibleMusicianIdentityContract[]
  wardrobeSpecs: VisualBibleWardrobeSpec[]
  theaterArchitecture: VisualBibleTheaterArchitectureSpec
  stageSpatialMap: VisualBibleStageSpatialMap
  cameraMap: VisualBibleCameraMap
  audiencePlan: VisualBibleAudiencePlan
  microphoneAndInstruments: VisualBibleMicrophoneAndInstrumentsSpec
  domesticContinuity: VisualBibleDomesticContinuityContract
  referenceStrategy: VisualBibleReferenceStrategySummary
  continuityRules: string[]
  provenance: VisualBibleProvenanceRecord
  updatedAt: string
}

export interface VisualBibleValidationIssue {
  severity: 'error' | 'warning'
  code: string
  targetId?: string | null
  message: string
}

export interface VisualBibleValidationReport {
  valid: boolean
  errorCount: number
  warningCount: number
  issues: VisualBibleValidationIssue[]
}

export interface VisualBibleEditPatch {
  visualConceptSummary?: string
  lightingDirection?: string
  materialsAndPalette?: string[]
  wardrobeUpdates?: Array<{
    subjectName: string
    pieces?: string[]
    materials?: string[]
    colors?: string[]
    textures?: string[]
    fitAndSilhouette?: string
    footwear?: string
    accessories?: string[]
    collarAndTattooVisibility?: string
  }>
  theaterArchitecture?: Partial<VisualBibleTheaterArchitectureSpec>
  stageSpatialMap?: Partial<
    Pick<
      VisualBibleStageSpatialMap,
      | 'coordinateSystemDefinition'
      | 'singerAllowedMovementZone'
      | 'drumKitAndBacklinePosition'
      | 'microphonesAndMonitorsLayout'
      | 'scenicPanelsAndLightingPositions'
      | 'stageToAudienceRelationship'
    >
  >
  cameraMap?: Partial<
    Pick<
      VisualBibleCameraMap,
      'cinematographicLanguageSummary' | 'lipSyncFramingAndMicClearanceRule'
    >
  >
  audiencePlan?: Partial<VisualBibleAudiencePlan>
  domesticContinuity?: Partial<
    Omit<VisualBibleDomesticContinuityContract, 'deferredToEditor' | 'blocksInitialPerformances'>
  >
  continuityRules?: string[]
  humanEditNote?: string | null
}

function normalizeCmp(s: string): string {
  return String(s ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
}

/**
 * Valida objetivamente a Bíblia Visual P06 contra regras técnicas de identidade, banda,
 * coerência espacial, separação editorial e integridade do grafo (sem impor escolhas estéticas).
 */
export function validateVisualBibleP06Dossier(input: {
  dossier: VisualBibleP06Dossier
  registeredBandMemberNames: string[]
  conceptText?: string
}): VisualBibleValidationReport {
  const issues: VisualBibleValidationIssue[] = []
  const { dossier } = input

  // 1. Identidade permanente do cantor + lateralidade anatômica da cruz
  const neckCross = dossier.singerIdentity.permanentIdentity.visibleTattoosAndLaterality.find((t) =>
    /cruz|cross/i.test(t.description) && /pesco[cç]o|neck/i.test(t.anatomicalLocation),
  )
  if (!neckCross) {
    issues.push({
      severity: 'error',
      code: 'SINGER_NECK_TATTOO_MISSING',
      message: 'A Bíblia Visual deve registrar explicitamente a cruz permanente no lado anatômico esquerdo do pescoço.',
    })
  } else if (neckCross.anatomicalSide !== 'left') {
    issues.push({
      severity: 'error',
      code: 'SINGER_NECK_TATTOO_SIDE_INVALID',
      message: `Lateralidade incorreta da cruz do pescoço ("${neckCross.anatomicalSide}"); obrigatório "left".`,
    })
  }

  // 2. Músicos estritamente alinhados aos integrantes oficiais cadastrados (zero músicos inventados)
  const regNorm = input.registeredBandMemberNames.map(normalizeCmp)
  for (const mc of dossier.musicianContracts) {
    const n = normalizeCmp(mc.name)
    if (!regNorm.some((r) => r === n || r.includes(n) || n.includes(r))) {
      issues.push({
        severity: 'error',
        code: 'INVENTED_BAND_MEMBER',
        targetId: mc.name,
        message: `Integrante "${mc.name}" não existe no cadastro oficial da BandSheet.`,
      })
    }
  }
  for (const reqName of input.registeredBandMemberNames) {
    const rn = normalizeCmp(reqName)
    const present = dossier.musicianContracts.some((mc) => {
      const mn = normalizeCmp(mc.name)
      return mn === rn || mn.includes(rn) || rn.includes(mn)
    })
    if (!present) {
      issues.push({
        severity: 'error',
        code: 'MISSING_REGISTERED_BAND_MEMBER',
        targetId: reqName,
        message: `Integrante oficial "${reqName}" ausente nos contratos individuais de identidade da banda.`,
      })
    }
  }

  // 3. Preservação do conceito aprovado (não transformar teatro em estádio gospel genérico)
  const conceptNorm = normalizeCmp(input.conceptText ?? '')
  const conceptIsTheater = /teatro|ferradura|balc[oõ]es/.test(conceptNorm) && !/estadio|stadium|arena/.test(conceptNorm)
  if (conceptIsTheater) {
    const archNorm = normalizeCmp(
      `${dossier.theaterArchitecture.venueTitle} ${dossier.theaterArchitecture.architecturalConcept} ${dossier.theaterArchitecture.horseshoeSeatingGeometry}`,
    )
    if (/\b(estadio|stadium|arquibancada de estadio|gramado)\b/.test(archNorm)) {
      issues.push({
        severity: 'error',
        code: 'VENUE_CONCEPT_DRIFT_STADIUM',
        message: 'A arquitetura da Bíblia Visual desviou o teatro em ferradura aprovado para estádio/gramado.',
      })
    }
  }

  // 4. Mapa do palco deve conter coordenadas de todos os 5 músicos + zona de movimentação do cantor
  if (!dossier.stageSpatialMap.singerAllowedMovementZone?.trim()) {
    issues.push({
      severity: 'error',
      code: 'STAGE_MOVEMENT_ZONE_MISSING',
      message: 'Mapa espacial do palco deve especificar a área permitida de movimentação do cantor.',
    })
  }
  if (dossier.stageSpatialMap.musicianPositions.length < input.registeredBandMemberNames.length) {
    issues.push({
      severity: 'error',
      code: 'STAGE_MAP_INCOMPLETE_BAND',
      message: `Mapa do palco tem ${dossier.stageSpatialMap.musicianPositions.length} músico(s), mas há ${input.registeredBandMemberNames.length} integrantes cadastrados.`,
    })
  }

  // 5. Continuidade doméstica explicitamente reservada ao Editor (não bloqueante)
  if (!dossier.domesticContinuity.deferredToEditor || dossier.domesticContinuity.blocksInitialPerformances) {
    issues.push({
      severity: 'error',
      code: 'DOMESTIC_CONTINUITY_MUST_NOT_BLOCK',
      message: 'A narrativa doméstica deve permanecer reservada ao Editor sem bloquear performances iniciais.',
    })
  }

  // 6. Referências indispensáveis devem ter prompt cinematográfico real e justificativa
  if (dossier.referenceStrategy.indispensableInitialRefs.length === 0) {
    issues.push({
      severity: 'warning',
      code: 'NO_INDISPENSABLE_NEW_REFS',
      message: 'Nenhuma referência nova indispensável planejada para o figurino inédito e teatro da produção.',
    })
  }
  for (const ref of dossier.referenceStrategy.indispensableInitialRefs) {
    if (!ref.plannedPrompt || ref.plannedPrompt.trim().length < 50) {
      issues.push({
        severity: 'error',
        code: 'REF_PROMPT_TOO_SHORT',
        targetId: ref.refId,
        message: `Referência indispensável "${ref.refId}" está sem prompt cinematográfico detalhado (>= 50 chars).`,
      })
    }
    if (!ref.justification || ref.justification.trim().length < 10) {
      issues.push({
        severity: 'error',
        code: 'REF_JUSTIFICATION_MISSING',
        targetId: ref.refId,
        message: `Referência indispensável "${ref.refId}" precisa justificar sua necessidade.`,
      })
    }
  }

  // 7. Aviso honesto se visão real não foi executada
  if (!dossier.provenance.realVisionExecuted) {
    issues.push({
      severity: 'warning',
      code: 'REAL_VISION_NOT_EXECUTED',
      message: 'Inspeção visual real multimodal não executada nesta sessão — identidade não verificada por pixels.',
    })
  }

  const errorCount = issues.filter((i) => i.severity === 'error').length
  const warningCount = issues.filter((i) => i.severity === 'warning').length
  return {
    valid: errorCount === 0,
    errorCount,
    warningCount,
    issues,
  }
}

/**
 * Aplica ajustes localizados à Bíblia Visual (v+1) sem reiniciar a produção,
 * preservando integralmente a autoria base da IA e registrando explicitamente a intervenção humana.
 */
export function applyVisualBibleEditPatch(
  current: VisualBibleP06Dossier,
  patch: VisualBibleEditPatch,
): VisualBibleP06Dossier {
  const nowIso = new Date().toISOString()
  const editedSections: string[] = []

  const nextSummary =
    patch.visualConceptSummary !== undefined
      ? (editedSections.push('visualConceptSummary'), patch.visualConceptSummary.trim())
      : current.visualConceptSummary
  const nextLighting =
    patch.lightingDirection !== undefined
      ? (editedSections.push('lightingDirection'), patch.lightingDirection.trim())
      : current.lightingDirection
  const nextPalette =
    patch.materialsAndPalette !== undefined
      ? (editedSections.push('materialsAndPalette'), patch.materialsAndPalette)
      : current.materialsAndPalette

  let nextWardrobes = current.wardrobeSpecs
  if (patch.wardrobeUpdates && patch.wardrobeUpdates.length > 0) {
    editedSections.push('wardrobeSpecs')
    const byName = new Map(patch.wardrobeUpdates.map((w) => [normalizeCmp(w.subjectName), w]))
    nextWardrobes = current.wardrobeSpecs.map((w) => {
      const upd = byName.get(normalizeCmp(w.subjectName))
      if (!upd) return w
      return {
        ...w,
        ...(upd.pieces !== undefined ? { pieces: upd.pieces } : {}),
        ...(upd.materials !== undefined ? { materials: upd.materials } : {}),
        ...(upd.colors !== undefined ? { colors: upd.colors } : {}),
        ...(upd.textures !== undefined ? { textures: upd.textures } : {}),
        ...(upd.fitAndSilhouette !== undefined ? { fitAndSilhouette: upd.fitAndSilhouette } : {}),
        ...(upd.footwear !== undefined ? { footwear: upd.footwear } : {}),
        ...(upd.accessories !== undefined ? { accessories: upd.accessories } : {}),
        ...(upd.collarAndTattooVisibility !== undefined
          ? { collarAndTattooVisibility: upd.collarAndTattooVisibility }
          : {}),
      }
    })
  }

  const nextTheater = patch.theaterArchitecture
    ? (editedSections.push('theaterArchitecture'),
      { ...current.theaterArchitecture, ...patch.theaterArchitecture })
    : current.theaterArchitecture
  const nextStage = patch.stageSpatialMap
    ? (editedSections.push('stageSpatialMap'),
      { ...current.stageSpatialMap, ...patch.stageSpatialMap })
    : current.stageSpatialMap
  const nextCamera = patch.cameraMap
    ? (editedSections.push('cameraMap'), { ...current.cameraMap, ...patch.cameraMap })
    : current.cameraMap
  const nextAudience = patch.audiencePlan
    ? (editedSections.push('audiencePlan'), { ...current.audiencePlan, ...patch.audiencePlan })
    : current.audiencePlan
  const nextDomestic = patch.domesticContinuity
    ? (editedSections.push('domesticContinuity'),
      {
        ...current.domesticContinuity,
        ...patch.domesticContinuity,
        deferredToEditor: true as const,
        blocksInitialPerformances: false as const,
      })
    : current.domesticContinuity
  const nextContinuityRules =
    patch.continuityRules !== undefined
      ? (editedSections.push('continuityRules'), patch.continuityRules)
      : current.continuityRules

  const nextVersion = current.version + 1
  const intervention: VisualBibleHumanInterventionRecord = {
    version: nextVersion,
    appliedAt: nowIso,
    actor: 'owner',
    summary:
      patch.humanEditNote?.trim() ||
      `Ajuste localizado na Bíblia Visual v${nextVersion} (${editedSections.join(', ') || 'revisão'}).`,
    note: patch.humanEditNote?.trim() || null,
    editedSections,
    aiBaseProviderPreserved: current.provenance.provider,
    aiBaseModelPreserved: current.provenance.canonicalModel,
  }

  return {
    ...current,
    version: nextVersion,
    visualConceptSummary: nextSummary,
    lightingDirection: nextLighting,
    materialsAndPalette: nextPalette,
    wardrobeSpecs: nextWardrobes,
    theaterArchitecture: nextTheater,
    stageSpatialMap: nextStage,
    cameraMap: nextCamera,
    audiencePlan: nextAudience,
    domesticContinuity: nextDomestic,
    continuityRules: nextContinuityRules,
    provenance: {
      ...current.provenance,
      humanEditsCount: current.provenance.humanEditsCount + 1,
      lastEditedAt: nowIso,
      humanInterventions: [...current.provenance.humanInterventions, intervention],
      validationNotes: [
        ...current.provenance.validationNotes,
        `Ajuste manual do proprietário (v${nextVersion}): ${intervention.summary}`,
      ],
    },
    updatedAt: nowIso,
  }
}
