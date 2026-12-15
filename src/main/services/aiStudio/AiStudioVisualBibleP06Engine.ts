import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import {
  buildMandatoryUserCreativeDirectiveBlock,
  normalizeUserCreativeNotes,
} from '../../../shared/aiStudio/userCreativeDirectives'
import {
  PERMANENT_IDENTITY_ELEMENTS,
  REFERENCE_WARDROBE_POLICY,
  resolveBandConsolidatedSheetAsset,
  resolveMusicianCanonicalOfficialAsset,
  resolveSingerCanonicalOfficialAsset,
  VARIABLE_PRODUCTION_ELEMENTS,
} from '../../../shared/aiStudio/artistIdentityContinuity'
import type { CoverageMapRecord } from '../../../shared/aiStudio/coverageMap'
import type { AiStudioMusicalInterpretationRecord } from '../../../shared/aiStudio/musicInterpretation'
import { applyGlobalImageRealismPolicy } from '../../../shared/aiStudio/photographicRealismPolicy'
import { collectSoloBandMemberNames, textMentionsBandMember } from '../../../shared/aiStudio/bandLookPlanning'
import {
  AI_STUDIO_PROVIDER_CAPABILITIES,
  type AiStudioDirectorProvider,
  type AiStudioMultimodalTransport,
} from '../../../shared/aiStudio/productionDirectorConfig'
import type {
  AiStudioRun,
  ArtistBandMember,
  ArtistIdentityProfile,
  CreativeConceptProposal,
} from '../../../shared/aiStudio/types'
import {
  applyVisualBibleEditPatch,
  validateVisualBibleP06Dossier,
  VISUAL_BIBLE_P06_SCHEMA_VERSION,
  type VisualBibleEditPatch,
  type VisualBibleInspectedImageRecord,
  type VisualBibleP06Dossier,
  type VisualBiblePlannedReferenceItem,
  type VisualReferenceTier,
} from '../../../shared/aiStudio/visualBible'
import type {
  DynamicProductionGraphNodeSpec,
  VisualDependencyChainKind,
  VisualReferenceNodeKind,
  VisualReferenceRoleCategory,
} from '../../../shared/aiStudio/visualDependencyEngine'
import { writeAtomicJsonArtifact } from './projectWorkspaceLayout'

export const VISUAL_BIBLE_P06_PROMPT_VERSION = '2.2.0-p06-production-agnostic-rules'
export const MAX_VISUAL_BIBLE_P06_PROMPT_CHARS = 72_000

export interface PersistedVisualBibleP06Artifact {
  schemaVersion: typeof VISUAL_BIBLE_P06_SCHEMA_VERSION
  promptVersion: string
  cacheKey: string
  createdAt: string
  updatedAt: string
  prompt: string
  rawAiResponse: string
  revisionPromptsAndResponses: Array<{
    round: number
    diagnostics: string[]
    rawResponse: string
    durationMs: number
  }>
  versionHistory?: VisualBibleP06Dossier[]
  dossier: VisualBibleP06Dossier
}

export interface CanonicalArtistVisualBundle {
  inspectedImages: VisualBibleInspectedImageRecord[]
  imagePaths: string[]
  allowedImageRoots: string[]
  permanentRefIdsByRole: {
    singerPermId: string
    bandSheetPermId: string | null
    musicianPermIds: Array<{ member: ArtistBandMember; permId: string; assetPath: string }>
  }
  permanentExistingAssetsCount: number
}

function toSlug(raw: string, fallback: string): string {
  const slug = String(raw ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '')
  return slug || fallback
}

function readImageDimensions(filePath: string): string | null {
  try {
    const buf = fs.readFileSync(filePath)
    if (buf.length >= 24 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
      return `${buf.readUInt32BE(16)}x${buf.readUInt32BE(20)}`
    }
    if (buf.length >= 16 && buf[0] === 0xff && buf[1] === 0xd8) {
      let i = 2
      while (i < buf.length - 8) {
        if (buf[i] === 0xff && (buf[i + 1] === 0xc0 || buf[i + 1] === 0xc2)) {
          return `${buf.readUInt16BE(i + 7)}x${buf.readUInt16BE(i + 5)}`
        }
        if (buf[i] === 0xff && buf[i + 1] !== 0xff && buf[i + 1] !== 0x00 && buf[i + 1] !== 0xd8) {
          i += 2 + buf.readUInt16BE(i + 2)
        } else {
          i += 1
        }
      }
    }
    return null
  } catch {
    return null
  }
}

function sha256File(filePath: string): { sha256: string; sizeBytes: number } {
  const buf = fs.readFileSync(filePath)
  return {
    sha256: crypto.createHash('sha256').update(buf).digest('hex'),
    sizeBytes: buf.length,
  }
}

function countFilesRecursive(dir: string): number {
  if (!dir || !fs.existsSync(dir)) return 0
  let count = 0
  try {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) count += countFilesRecursive(full)
      else count += 1
    }
  } catch {
    /* ignore */
  }
  return count
}

function findCommonExistingRoot(pathsList: string[]): string[] {
  const dirs = Array.from(new Set(pathsList.map((p) => path.dirname(path.resolve(p)))))
  if (dirs.length === 0) return []
  // Sobe até o diretório de identidade do canal se identificável (ex.: artist-identity-imported ou artist-identity)
  const roots = new Set<string>()
  for (const d of dirs) {
    const parts = d.split(path.sep)
    const anchorIdx = parts.findIndex((seg) => /artist-identity-imported|artist-identity|channels/i.test(seg))
    if (anchorIdx >= 0) {
      const targetIdx = /channels/i.test(parts[anchorIdx]!) && anchorIdx + 1 < parts.length ? anchorIdx + 1 : anchorIdx
      roots.add(parts.slice(0, targetIdx + 1).join(path.sep))
    } else {
      roots.add(d)
    }
  }
  return Array.from(roots)
}

/**
 * Seleciona exclusivamente as pranchas canônicas oficiais (sem duplicar recortes nem enviar arquivos desnecessários)
 * para inspeção multimodal real da IA na P06.
 */
export function collectCanonicalArtistVisualReferences(
  profile: ArtistIdentityProfile,
): CanonicalArtistVisualBundle {
  const fileExists = (p: string) => Boolean(p?.trim()) && fs.existsSync(path.resolve(p.trim()))
  const artistSlug = toSlug(profile.stageName, 'cantor')
  const singerPermId = `perm-cantor-${artistSlug}`
  const seenPathKeys = new Set<string>()
  const inspectedImages: VisualBibleInspectedImageRecord[] = []

  const addImage = (
    assetRole: VisualBibleInspectedImageRecord['assetRole'],
    subjectName: string,
    rawPath: string | null | undefined,
  ) => {
    const clean = String(rawPath ?? '').trim()
    if (!clean) return
    const resolved = path.resolve(clean)
    if (!fs.existsSync(resolved)) return
    const key = resolved.toLowerCase()
    if (seenPathKeys.has(key)) return
    seenPathKeys.add(key)
    const { sha256, sizeBytes } = sha256File(resolved)
    inspectedImages.push({
      assetRole,
      subjectName,
      fileName: path.basename(resolved),
      localPath: resolved,
      sha256,
      sizeBytes,
      dimensions: readImageDimensions(resolved),
    })
  }

  // 1. CharacterSheet oficial do cantor principal
  const singerCanonical = resolveSingerCanonicalOfficialAsset(profile, fileExists)
  if (singerCanonical) {
    addImage('singer_character_sheet', profile.stageName, singerCanonical.localPath)
  }

  // 2. BandSheet consolidada oficial
  const bandSheet = resolveBandConsolidatedSheetAsset(profile, fileExists)
  const bandSheetPermId = bandSheet ? 'perm-banda-sheet' : null
  if (bandSheet) {
    addImage('band_consolidated_sheet', `Banda oficial de ${profile.stageName}`, bandSheet.localPath)
  }

  // 3. Pranchas individuais oficiais dos 5 músicos cadastrados
  const musicianPermIds: Array<{ member: ArtistBandMember; permId: string; assetPath: string }> = []
  for (let i = 0; i < (profile.bandMembers ?? []).length; i += 1) {
    const m = profile.bandMembers[i]!
    const mSlug = toSlug(m.name, `musico_${i + 1}`)
    const permId = `perm-musico-${mSlug}`
    const resolvedMusician = resolveMusicianCanonicalOfficialAsset(m, profile, fileExists)
    if (resolvedMusician) {
      const resolvedPath = path.resolve(resolvedMusician.localPath)
      musicianPermIds.push({ member: m, permId, assetPath: resolvedPath })
      // Prioriza prancha individual distinta da BandSheet consolidada
      addImage('musician_character_sheet', m.name, resolvedPath)
    }
  }

  // 4. Instrumentos e microfones oficiais cadastrados com imagem própria (se existentes)
  for (const inst of profile.referenceInstruments ?? []) {
    if (inst.referenceImagePath && fileExists(inst.referenceImagePath)) {
      addImage('instrument_reference', inst.name, inst.referenceImagePath)
    }
  }
  for (const mic of profile.referenceMicrophones ?? []) {
    if (mic.referenceImagePath && fileExists(mic.referenceImagePath)) {
      addImage('microphone_reference', mic.name, mic.referenceImagePath)
    }
  }

  const imagePaths = inspectedImages.map((img) => img.localPath)
  const allowedImageRoots = findCommonExistingRoot(imagePaths)
  const permanentExistingAssetsCount =
    allowedImageRoots.reduce((acc, r) => acc + countFilesRecursive(r), 0) || inspectedImages.length

  return {
    inspectedImages,
    imagePaths,
    allowedImageRoots,
    permanentRefIdsByRole: {
      singerPermId,
      bandSheetPermId,
      musicianPermIds,
    },
    permanentExistingAssetsCount,
  }
}

export const ART_DIRECTION_BIBLE_P06_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    visualConceptSummary: { type: 'string' },
    materialsAndPalette: { type: 'array', items: { type: 'string' }, minItems: 4, maxItems: 14 },
    lightingDirection: { type: 'string' },
    plausibleOpticsAndFramings: { type: 'array', items: { type: 'string' }, minItems: 4, maxItems: 12 },
    singerIdentity: {
      type: 'object',
      additionalProperties: false,
      properties: {
        permanentIdentity: {
          type: 'object',
          additionalProperties: false,
          properties: {
            facialStructure: { type: 'string' },
            eyes: { type: 'string' },
            hair: { type: 'string' },
            beard: { type: 'string' },
            bodyBuildAndProportions: { type: 'string' },
            visibleTattoosAndLaterality: {
              type: 'array',
              minItems: 1,
              items: {
                type: 'object',
                additionalProperties: false,
                properties: {
                  description: { type: 'string' },
                  anatomicalLocation: { type: 'string' },
                  anatomicalSide: { type: 'string', enum: ['left', 'right', 'center', 'bilateral'] },
                  observedInPixels: { type: 'boolean' },
                },
                required: ['description', 'anatomicalLocation', 'anatomicalSide', 'observedInPixels'],
              },
            },
            additionalObservedTraits: { type: 'array', items: { type: 'string' } },
            neverMirrorRule: { type: 'string' },
          },
          required: [
            'facialStructure',
            'eyes',
            'hair',
            'beard',
            'bodyBuildAndProportions',
            'visibleTattoosAndLaterality',
            'additionalObservedTraits',
            'neverMirrorRule',
          ],
        },
        productionIdentity: {
          type: 'object',
          additionalProperties: false,
          properties: {
            postureAndStagePresence: { type: 'string' },
            accessories: { type: 'array', items: { type: 'string' } },
            lightingInteraction: { type: 'string' },
            referenceClothingExcludedNote: { type: 'string' },
          },
          required: [
            'postureAndStagePresence',
            'accessories',
            'lightingInteraction',
            'referenceClothingExcludedNote',
          ],
        },
      },
      required: ['permanentIdentity', 'productionIdentity'],
    },
    musicianContracts: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          name: { type: 'string' },
          musicalRole: { type: 'string' },
          officialInstrument: { type: 'string' },
          observedPhysicalTraits: { type: 'string' },
          observedInstrumentDetails: { type: 'string' },
          observedHeadwearOrSignature: { type: 'string' },
          stagePositionSummary: { type: 'string' },
          continuityRules: { type: 'array', items: { type: 'string' }, minItems: 2 },
        },
        required: [
          'name',
          'musicalRole',
          'officialInstrument',
          'observedPhysicalTraits',
          'observedInstrumentDetails',
          'observedHeadwearOrSignature',
          'stagePositionSummary',
          'continuityRules',
        ],
      },
    },
    wardrobeSpecs: {
      type: 'array',
      minItems: 1,
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          subjectRole: { type: 'string' },
          subjectName: { type: 'string' },
          pieces: { type: 'array', items: { type: 'string' }, minItems: 2 },
          materials: { type: 'array', items: { type: 'string' }, minItems: 2 },
          colors: { type: 'array', items: { type: 'string' }, minItems: 2 },
          textures: { type: 'array', items: { type: 'string' }, minItems: 1 },
          fitAndSilhouette: { type: 'string' },
          footwear: { type: 'string' },
          accessories: { type: 'array', items: { type: 'string' } },
          collarAndTattooVisibility: { type: 'string' },
          antiRepetitionAndRealismNote: { type: 'string' },
        },
        required: [
          'subjectRole',
          'subjectName',
          'pieces',
          'materials',
          'colors',
          'textures',
          'fitAndSilhouette',
          'footwear',
          'accessories',
          'collarAndTattooVisibility',
          'antiRepetitionAndRealismNote',
        ],
      },
    },
    theaterArchitecture: {
      type: 'object',
      additionalProperties: false,
      properties: {
        venueTitle: { type: 'string' },
        architecturalConcept: { type: 'string' },
        stageDimensionsAndDepth: { type: 'string' },
        prosceniumAndStageLip: { type: 'string' },
        horseshoeSeatingGeometry: { type: 'string' },
        balconyLevelsSpec: { type: 'string' },
        verticalWoodPanelsSpec: { type: 'string' },
        stageFloorSpec: { type: 'string' },
        lightingRigAndFixtures: { type: 'string' },
        aislesAndAccesses: { type: 'string' },
        spatialContinuityInvariants: { type: 'array', items: { type: 'string' }, minItems: 4 },
      },
      required: [
        'venueTitle',
        'architecturalConcept',
        'stageDimensionsAndDepth',
        'prosceniumAndStageLip',
        'horseshoeSeatingGeometry',
        'balconyLevelsSpec',
        'verticalWoodPanelsSpec',
        'stageFloorSpec',
        'lightingRigAndFixtures',
        'aislesAndAccesses',
        'spatialContinuityInvariants',
      ],
    },
    stageSpatialMap: {
      type: 'object',
      additionalProperties: false,
      properties: {
        coordinateSystemDefinition: { type: 'string' },
        audiencePovVsAnatomicalNote: { type: 'string' },
        singerInitialPosition: {
          type: 'object',
          additionalProperties: false,
          properties: {
            subjectName: { type: 'string' },
            role: { type: 'string' },
            instrument: { type: ['string', 'null'] },
            xFromAudienceLeftToRight: { type: 'string' },
            yFromStageLipToBack: { type: 'string' },
            facingOrientation: { type: 'string' },
            instrumentOrientation: { type: ['string', 'null'] },
            relativeDistances: { type: 'string' },
            movementAllowance: { type: 'string' },
          },
          required: [
            'subjectName',
            'role',
            'instrument',
            'xFromAudienceLeftToRight',
            'yFromStageLipToBack',
            'facingOrientation',
            'instrumentOrientation',
            'relativeDistances',
            'movementAllowance',
          ],
        },
        singerAllowedMovementZone: { type: 'string' },
        musicianPositions: {
          type: 'array',
          items: {
            type: 'object',
            additionalProperties: false,
            properties: {
              subjectName: { type: 'string' },
              role: { type: 'string' },
              instrument: { type: ['string', 'null'] },
              xFromAudienceLeftToRight: { type: 'string' },
              yFromStageLipToBack: { type: 'string' },
              facingOrientation: { type: 'string' },
              instrumentOrientation: { type: ['string', 'null'] },
              relativeDistances: { type: 'string' },
              movementAllowance: { type: 'string' },
            },
            required: [
              'subjectName',
              'role',
              'instrument',
              'xFromAudienceLeftToRight',
              'yFromStageLipToBack',
              'facingOrientation',
              'instrumentOrientation',
              'relativeDistances',
              'movementAllowance',
            ],
          },
        },
        drumKitAndBacklinePosition: { type: 'string' },
        microphonesAndMonitorsLayout: { type: 'string' },
        scenicPanelsAndLightingPositions: { type: 'string' },
        stageToAudienceRelationship: { type: 'string' },
      },
      required: [
        'coordinateSystemDefinition',
        'audiencePovVsAnatomicalNote',
        'singerInitialPosition',
        'singerAllowedMovementZone',
        'musicianPositions',
        'drumKitAndBacklinePosition',
        'microphonesAndMonitorsLayout',
        'scenicPanelsAndLightingPositions',
        'stageToAudienceRelationship',
      ],
    },
    cameraMap: {
      type: 'object',
      additionalProperties: false,
      properties: {
        cinematographicLanguageSummary: { type: 'string' },
        perspectives: {
          type: 'array',
          minItems: 4,
          items: {
            type: 'object',
            additionalProperties: false,
            properties: {
              cameraId: { type: 'string' },
              label: { type: 'string' },
              shotScale: {
                type: 'string',
                enum: [
                  'establishing_wide',
                  'medium',
                  'close_up',
                  'front',
                  'three_quarter',
                  'lateral',
                  'audience_proximity',
                  'elevated',
                  'band_complementary',
                ],
              },
              cameraPositionInTheater: { type: 'string' },
              opticalFeelAndFraming: { type: 'string' },
              visibleBackgroundElements: { type: 'string' },
              eligibleUsage: { type: 'string' },
              continuityConstraints: { type: 'string' },
            },
            required: [
              'cameraId',
              'label',
              'shotScale',
              'cameraPositionInTheater',
              'opticalFeelAndFraming',
              'visibleBackgroundElements',
              'eligibleUsage',
              'continuityConstraints',
            ],
          },
        },
        spatialAxisAndEyelineRules: { type: 'array', items: { type: 'string' }, minItems: 3 },
        anatomicalLateralityRules: { type: 'array', items: { type: 'string' }, minItems: 2 },
        lipSyncFramingAndMicClearanceRule: { type: 'string' },
      },
      required: [
        'cinematographicLanguageSummary',
        'perspectives',
        'spatialAxisAndEyelineRules',
        'anatomicalLateralityRules',
        'lipSyncFramingAndMicClearanceRule',
      ],
    },
    audiencePlan: {
      type: 'object',
      additionalProperties: false,
      properties: {
        mandatoryPresenceRule: { type: 'string' },
        estimatedHeadcountRange: { type: 'string' },
        spatialDistribution: { type: 'string' },
        balconyOccupancy: { type: 'string' },
        frontRowsAndAisles: { type: 'string' },
        stageRelation: { type: 'string' },
        audienceLighting: { type: 'string' },
        behaviorDuringSpokenSections: { type: 'string' },
        behaviorDuringChoruses: { type: 'string' },
        diversityAndAntiDuplicationRules: { type: 'array', items: { type: 'string' }, minItems: 3 },
        framingRequirementNote: { type: 'string' },
        visualAudienceVsMasterAudioDistinction: { type: 'string' },
      },
      required: [
        'mandatoryPresenceRule',
        'estimatedHeadcountRange',
        'spatialDistribution',
        'balconyOccupancy',
        'frontRowsAndAisles',
        'stageRelation',
        'audienceLighting',
        'behaviorDuringSpokenSections',
        'behaviorDuringChoruses',
        'diversityAndAntiDuplicationRules',
        'framingRequirementNote',
        'visualAudienceVsMasterAudioDistinction',
      ],
    },
    microphoneAndInstruments: {
      type: 'object',
      additionalProperties: false,
      properties: {
        singerMicrophone: {
          type: 'object',
          additionalProperties: false,
          properties: {
            modelAndFinish: { type: 'string' },
            handlingStyle: { type: 'string' },
            lipSyncClearanceRule: { type: 'string' },
            consistencyRule: { type: 'string' },
          },
          required: ['modelAndFinish', 'handlingStyle', 'lipSyncClearanceRule', 'consistencyRule'],
        },
        officialBandInstruments: {
          type: 'array',
          items: {
            type: 'object',
            additionalProperties: false,
            properties: {
              musicianName: { type: 'string' },
              instrumentName: { type: 'string' },
              observedVisualDetails: { type: 'string' },
              accessories: { type: 'string' },
            },
            required: ['musicianName', 'instrumentName', 'observedVisualDetails', 'accessories'],
          },
        },
        unattributedStyleTimbresRule: { type: 'string' },
      },
      required: ['singerMicrophone', 'officialBandInstruments', 'unattributedStyleTimbresRule'],
    },
    domesticContinuity: {
      type: 'object',
      additionalProperties: false,
      properties: {
        charactersSpec: { type: 'string' },
        residenceGeometry: { type: 'string' },
        tableAndEmptyChairSpec: { type: 'string' },
        cellphoneAndPropsSpec: { type: 'string' },
        lightingAndPaletteContrast: { type: 'string' },
        permanentObjectsContinuity: { type: 'array', items: { type: 'string' }, minItems: 3 },
        emotionalProgressionAcrossActs: { type: 'array', items: { type: 'string' }, minItems: 3 },
        editorResolutionGuidance: { type: 'string' },
      },
      required: [
        'charactersSpec',
        'residenceGeometry',
        'tableAndEmptyChairSpec',
        'cellphoneAndPropsSpec',
        'lightingAndPaletteContrast',
        'permanentObjectsContinuity',
        'emotionalProgressionAcrossActs',
        'editorResolutionGuidance',
      ],
    },
    plannedReferences: {
      type: 'array',
      minItems: 3,
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          refId: { type: 'string' },
          bracketTag: { type: 'string' },
          label: { type: 'string' },
          tier: {
            type: 'string',
            enum: ['indispensable_initial', 'optional', 'deferred_to_editor'],
          },
          nodeKind: {
            type: 'string',
            enum: [
              'singer_wardrobe',
              'singer_character_sheet',
              'musician_wardrobe',
              'band_ensemble',
              'primary_architecture',
              'complementary_architecture',
              'stage_master_composition',
              'narrative_character_identity',
              'narrative_character_wardrobe',
              'vehicle_or_prop',
            ],
          },
          roleCategory: {
            type: 'string',
            enum: [
              'singer_look',
              'singer_sheet',
              'band_member_look',
              'band_ensemble',
              'microphone',
              'scenario_primary',
              'scenario_perspective',
              'stage_wide_shot',
              'complementary_ref',
            ],
          },
          aspectRatio: { type: 'string', enum: ['16:9', '9:16', '1:1'] },
          upstreamRefIds: { type: 'array', items: { type: 'string' } },
          linkedPerformanceIds: { type: 'array', items: { type: 'string' } },
          justification: { type: 'string' },
          ingredientStrategyNote: { type: 'string' },
          plannedPrompt: { type: 'string' },
          plannedPromptPtSummary: { type: 'string' },
          continuityRules: { type: 'array', items: { type: 'string' }, minItems: 2 },
        },
        required: [
          'refId',
          'bracketTag',
          'label',
          'tier',
          'nodeKind',
          'roleCategory',
          'aspectRatio',
          'upstreamRefIds',
          'linkedPerformanceIds',
          'justification',
          'ingredientStrategyNote',
          'plannedPrompt',
          'plannedPromptPtSummary',
          'continuityRules',
        ],
      },
    },
    continuityRules: { type: 'array', items: { type: 'string' }, minItems: 6 },
  },
  required: [
    'visualConceptSummary',
    'materialsAndPalette',
    'lightingDirection',
    'plausibleOpticsAndFramings',
    'singerIdentity',
    'musicianContracts',
    'wardrobeSpecs',
    'theaterArchitecture',
    'stageSpatialMap',
    'cameraMap',
    'audiencePlan',
    'microphoneAndInstruments',
    'domesticContinuity',
    'plannedReferences',
    'continuityRules',
  ],
} as const

export function buildVisualBibleP06Prompt(input: {
  projectName: string
  run: AiStudioRun
  approvedConcept: CreativeConceptProposal
  artistProfile: ArtistIdentityProfile
  visualBundle: CanonicalArtistVisualBundle
  coverageMap?: CoverageMapRecord | null
  musicalInterpretation?: AiStudioMusicalInterpretationRecord | null
  durationSec: number
  antiRepetitionBlock: string
}): string {
  const { approvedConcept, artistProfile, visualBundle, coverageMap, musicalInterpretation } = input

  const attachedImagesLegend =
    visualBundle.inspectedImages.length > 0
      ? visualBundle.inspectedImages
          .map(
            (img, idx) =>
              `Imagem ${idx + 1}: [${img.assetRole}] ${img.subjectName} — arquivo="${img.fileName}" (${img.dimensions ?? 'dimensão original'}, ${Math.round(img.sizeBytes / 1024)} KB)`,
          )
          .join('\n')
      : '(Nenhuma imagem anexada)'

  const permanentRefIdsLegend = [
    `- Cantor principal permanente: \`${visualBundle.permanentRefIdsByRole.singerPermId}\` (CharacterSheet completo de ${artistProfile.stageName})`,
    ...(visualBundle.permanentRefIdsByRole.bandSheetPermId
      ? [`- BandSheet consolidada permanente: \`${visualBundle.permanentRefIdsByRole.bandSheetPermId}\``]
      : []),
    ...visualBundle.permanentRefIdsByRole.musicianPermIds.map(
      (m) => `- Músico oficial permanente: \`${m.permId}\` (${m.member.name} — ${m.member.officialInstrument || m.member.instrument || m.member.musicalRole})`,
    ),
  ].join('\n')

  const dossierBlock = approvedConcept.creativeDossier
    ? JSON.stringify(approvedConcept.creativeDossier, null, 2)
    : JSON.stringify(
        {
          artisticConcept: approvedConcept.artisticConcept,
          summaryScript: approvedConcept.summaryScript,
          locations: approvedConcept.locations,
          wardrobeLooks: approvedConcept.wardrobeLooks,
          bandAndMicSetup: approvedConcept.bandAndMicSetup,
          cinematographyLanguage: approvedConcept.cinematographyLanguage,
          artistMovementDirection: approvedConcept.artistMovementDirection,
          editingStrategy: approvedConcept.editingStrategy,
        },
        null,
        2,
      )

  const coverageBlock = coverageMap
    ? [
        `Mapa de Cobertura Aprovado: v${coverageMap.version} (${coverageMap.performanceUnits.length} performances iniciais ComfyUI LTX-2.3 HQ-A + ${coverageMap.editorialReservations.length} reservas editoriais em ${coverageMap.timelineSlots.length} faixas, 0,00–${coverageMap.masterDurationSec.toFixed(2)}s)`,
        `Resumo de performances iniciais (${coverageMap.performanceUnits.length} jobs — são os alvos diretos das referências indispensáveis desta P06; os ${coverageMap.performanceUnits.length} first-frames serão gerados na P08):`,
        ...coverageMap.performanceUnits.map(
          (p) =>
            `  - ${p.perfId} [${p.category}/${p.deliveryMode}] ${p.editStartSec.toFixed(2)}–${p.editEndSec.toFixed(2)}s (${p.label}) | participantes=[${p.participants.join(', ')}] | instrumentos=[${p.instruments.join(', ')}] | câmera: ${p.cameraDirection}`,
        ),
        `Resumo das reservas editoriais (${coverageMap.editorialReservations.length} reservas P11/P12 — referências exclusivas dessas cenas/B-rolls entram em tier="deferred_to_editor" SEM bloquear P07/P08):`,
        ...coverageMap.editorialReservations.map(
          (r) =>
            `  - ${r.resId} [${r.category}/${r.visualSubType}] ${r.startSec.toFixed(2)}–${r.endSec.toFixed(2)}s (${r.label}): ${r.desiredVisualContent}`,
        ),
      ].join('\n')
    : '(Mapa de Cobertura P05 não fornecido)'

  const musicContextBlock = musicalInterpretation?.interpretation
    ? [
        `Style: ${input.run.sunoStyle || 'não informado'}`,
        `Mensagem central (P02): ${musicalInterpretation.interpretation.meaningAndCentralMessage}`,
        `Arco narrativo e emocional (P02): ${musicalInterpretation.interpretation.narrativeAndEmotionalArc}`,
        `Seções musicais (${musicalInterpretation.interpretation.sections.length}): ${musicalInterpretation.interpretation.sections.map((s) => `${s.name} (${s.startSec.toFixed(1)}–${s.endSec.toFixed(1)}s)`).join(' · ')}`,
      ].join('\n')
    : `Style: ${input.run.sunoStyle || 'não informado'} | Duração: ${input.durationSec.toFixed(2)} s`

  // Regras 4–11 montadas só com dados desta produção (conceito, perfil, Mapa de Cobertura, formato): nenhum
  // nome, local ou número de outra produção pode vazar para o prompt.
  const singerName = artistProfile.stageName || 'o artista principal'
  const bandMembers = artistProfile.bandMembers ?? []
  const hasBand = bandMembers.length > 0
  const bandNamesList = bandMembers.map((m) => m.name).join(', ')
  const castLabel = hasBand
    ? `${singerName} e cada um dos ${bandMembers.length} músicos oficiais (${bandNamesList})`
    : `${singerName} (artista solo, sem banda cadastrada)`
  const conceptLocations = (approvedConcept.locations ?? []).map((l) => String(l ?? '').trim()).filter(Boolean)
  const locationsLabel = conceptLocations.length
    ? conceptLocations.map((l) => `"${l}"`).join(', ')
    : 'os locais descritos no dossiê do conceito aprovado'
  const formatLabel = `formato do conceito: ${approvedConcept.format}; formato solicitado: ${input.run.requestedFormat}; proporção: ${input.run.aspectRatio}`
  const audienceRequired = approvedConcept.format === 'live_show' || input.run.requestedFormat === 'live_show'
  const performanceCount = coverageMap?.performanceUnits.length ?? null
  const firstFramesLabel =
    performanceCount != null
      ? `os ${performanceCount} first-frames iniciais de performance`
      : 'os first-frames iniciais de performance'
  const editorialReservations = coverageMap?.editorialReservations ?? []
  const editorialReservationsLabel = editorialReservations.length
    ? editorialReservations
        .slice(0, 8)
        .map((r) => `${r.resId} — ${r.label}`)
        .join('; ') + (editorialReservations.length > 8 ? `; +${editorialReservations.length - 8}` : '')
    : ''
  const registeredMarks = String(artistProfile.distinctiveMarks ?? '').trim()
  const hasOfficialMic = (artistProfile.referenceMicrophones ?? []).length > 0
  const conceptMicSetup = String(approvedConcept.bandAndMicSetup ?? '').trim()
  const userDirectiveBlock = buildMandatoryUserCreativeDirectiveBlock(
    input.run.userCreativeNotes,
    'visual_bible',
  )

  const rawPrompt = [
    'Você é o Diretor de Arte, Figurinista, Cenógrafo, Diretor de Fotografia e Supervisor de Continuidade Visual do Atlas AI Studio (Etapa P06 — Bíblia Visual Autoral).',
    'Você está recebendo diretamente as PRANCHAS VISUAIS OFICIAIS anexadas nesta chamada multimodal. OBSERVE-AS NOS PIXELS — não dependa apenas das descrições textuais.',
    '',
    ...(userDirectiveBlock ? [userDirectiveBlock, ''] : []),
    '=== IMAGENS OFICIAIS ANEXADAS PARA INSPEÇÃO VISUAL REAL ===',
    attachedImagesLegend,
    '',
    '=== IDs PERMANENTES OFICIAIS DISPONÍVEIS NO GRAFO (REAPROVEITE COMO upstreamRefIds; NUNCA REGENERAR) ===',
    permanentRefIdsLegend,
    `Total de mídias permanentes já importadas e válidas no perfil do artista: ${visualBundle.permanentExistingAssetsCount} arquivos (originais intocados).`,
    `Microfone oficial cadastrado com foto: ${(artistProfile.referenceMicrophones ?? []).length > 0 ? 'SIM' : 'NÃO (especificar microfone preto de mão, sem fio, consistente durante toda a apresentação)'}.`,
    '',
    '=== DIRETRIZES INEGOCIÁVEIS DE IDENTIDADE, REALISMO E AUTORIA ===',
    `1. INSPEÇÃO VISUAL REAL: Em \`singerIdentity.permanentIdentity\` e \`musicianContracts\`, registre características REALMENTE OBSERVADAS nos pixels das pranchas anexadas (estrutura facial, cor dos olhos, comprimento/cor/textura do cabelo, barba, porte físico, TODAS as tatuagens visíveis com lado anatômico exato${registeredMarks ? ` — confronte com as marcas cadastradas no perfil: ${registeredMarks} —` : ''}, headwear como chapéu/boné e detalhes reais dos instrumentos). NUNCA invente tatuagens ausentes; NUNCA espelhe imagens.`,
    `2. SEPARAÇÃO PERMANENTE × PRODUÇÃO: ${REFERENCE_WARDROBE_POLICY.ruleSummary} Imutáveis: ${PERMANENT_IDENTITY_ELEMENTS.join(', ')}. Variáveis criadas agora: ${VARIABLE_PRODUCTION_ELEMENTS.join(', ')}.`,
    `3. BANDA EXCLUSIVAMENTE OFICIAL: Inclua EXATAMENTE os ${(artistProfile.bandMembers ?? []).length} músicos oficialmente cadastrados (${(artistProfile.bandMembers ?? []).map((m) => `\`${m.name}\``).join(', ') || 'nenhum — artista solo'}) com seus instrumentos oficiais exatos. NUNCA troque instrumentos entre integrantes, NUNCA altere idade aparente/rosto/porte e NUNCA invente músicos extras para timbres citados apenas no Style (piano, pedal steel, contrabaixo acústico etc.).`,
    `4. FIGURINOS INÉDITOS DA PRODUÇÃO: Crie especificações ricas e fotograficamente executáveis para ${castLabel} a partir do conceito aprovado "${approvedConcept.title}" (peças, materiais, cores, texturas, caimento, calçados, acessórios, gola e visibilidade exata das tatuagens e marcas permanentes observadas, zero logotipos/textos, sem repetir roupas das pranchas permanentes).`,
    `5. ARQUITETURA FIEL AO CONCEITO APROVADO: Desenvolva a arquitetura real do(s) local(is) definido(s) no conceito (${locationsLabel}; ${formatLabel}): área de performance, piso, paredes/fundo, fontes e rig de iluminação, acessos, profundidade e, quando o conceito prevê público, onde ele fica — com dimensões relativas e invariantes espaciais que impeçam a IA de reinventar o cenário entre câmeras. Descreva só o que o conceito aprovado sustenta; PROIBIDO trocar o tipo de local aprovado por outro ou por um cenário genérico.`,
    `6. MAPA ESPACIAL COM COORDENADAS: Defina sistema de coordenadas explícito (orientação vista da câmera/público × orientação anatômica dos artistas), posição inicial de ${singerName} e área permitida de movimentação natural (apresentação viva e não estática, dentro do mesmo espaço físico), ${hasBand ? `posições dos ${bandMembers.length} músicos (${bandNamesList}) e de seus instrumentos, ` : ''}microfones, monitores, elementos fixos do cenário, iluminação e relação área de performance × ${audienceRequired ? 'público' : 'câmera'}.`,
    `7. MAPA DE CÂMERAS (SEM NÚMERO FIXO): Defina o conjunto cinematográfico coerente com o conceito e composto para a proporção ${input.run.aspectRatio} (geral, médios, close-ups, frontais, 3/4, laterais, elevadas${audienceRequired ? ', próximas do público' : ''}${hasBand ? ', complementares da banda' : ''}), preservando eixo espacial, continuidade de olhares, lateralidade anatômica e enquadramento LipSync com boca legível (microfone abaixo dos lábios).`,
    audienceRequired
      ? '8. PLATEIA REALISTA E HONESTA: O formato aprovado é show ao vivo, então a plateia é obrigatória, distribuída conforme a arquitetura do local aprovado, com reações naturais não sincronizadas artificialmente, diversidade sem pessoas duplicadas, e distinção explícita entre plateia visual gerada e ambiência sonora efetivamente presente no master (zero som artificial).'
      : '8. PÚBLICO SÓ SE O CONCEITO PREVIR: Inclua plateia/figurantes apenas se o conceito aprovado os descrever, distribuídos conforme a arquitetura do local aprovado, com reações naturais e diversidade sem pessoas duplicadas; caso contrário, registre em `audiencePlan` que não há público em cena e NÃO o invente. Distinga sempre o público visual gerado da ambiência sonora efetivamente presente no master (zero som artificial).',
    `9. MICROFONE E INSTRUMENTOS: ${hasOfficialMic ? 'Use o microfone oficial cadastrado no perfil' : conceptMicSetup ? `Siga o microfone definido no conceito aprovado (${conceptMicSetup}); se ele não especificar o modelo, use microfone preto, de mão, sem fio` : 'Microfone preto, de mão, sem fio'}, constante do início ao fim; ${hasBand ? 'instrumentos oficiais fiéis aos detalhes observados nas pranchas.' : 'instrumentos só se o próprio artista toca algum no conceito aprovado, fiéis aos detalhes observados nas pranchas.'}`,
    editorialReservations.length
      ? `10. NARRATIVA EDITORIAL RESERVADA AO EDITOR: Para as ${editorialReservations.length} reservas editoriais do Mapa de Cobertura (${editorialReservationsLabel}), especifique em \`domesticContinuity\` a continuidade completa dos personagens, locais, objetos, iluminação, geometria e progressão emocional que o conceito aprovado define para essas cenas — sem inventar personagens ou locais ausentes do conceito —, mantendo-as explicitamente reservadas ao Editor (P11/P12) SEM bloquear as performances iniciais.`
      : '10. NARRATIVA EDITORIAL RESERVADA AO EDITOR: Se o conceito aprovado tiver cenas fora das performances, especifique em `domesticContinuity` a continuidade de personagens, locais, objetos, iluminação e progressão emocional que ele define, reservada ao Editor (P11/P12) SEM bloquear as performances iniciais; se não tiver, declare isso e NÃO invente narrativa paralela.',
    '11. GRAFO INTELIGENTE DE REFERÊNCIAS (`plannedReferences` — SEM QUANTIDADE FIXA!): Classifique cada referência nova proposta em `tier`:',
    '    - LOOKS DA BANDA (regra fixa): planeje UM único `band_ensemble` (`[banda]`) com a banda inteira no look inédito desta produção, criado SOMENTE a partir da BandSheet oficial (`upstreamRefIds` = BandSheet consolidada; NUNCA a partir de looks individuais). Look individual (`musician_wardrobe`) SÓ para o integrante que aparece SOZINHO (sem o resto da banda) em alguma performance do Mapa de Cobertura, com `upstreamRefIds` = `[banda]` + ficha oficial dele, vestindo exatamente a mesma roupa do look da banda. Integrante que nunca aparece sozinho NÃO ganha look individual.',
    `    - \`indispensable_initial\`: APENAS referências novas estritamente necessárias antes de gerar ${firstFramesLabel} na P08 (ex.: novo figurino de ${singerName} + prancha multi-ângulo no look da produção, cenário principal do conceito e perspectivas realmente exigidas pelas performances do Mapa de Cobertura, microfone se necessário${hasBand ? ', look individual de integrante que aparece sozinho em alguma performance' : ''}, plano de estabelecimento do local).`,
    '    - `optional`: referências úteis que enriquecem a produção sem bloquear P07/P08 (ex.: perspectivas extras do local aprovado, detalhes de objetos ou texturas do conceito não exigidos diretamente pelas performances iniciais).',
    `    - \`deferred_to_editor\`: referências exclusivas das cenas reservadas ao Editor na P11/P12${editorialReservations.length ? ` (${editorialReservationsLabel})` : ''} ou B-rolls de ambiente/público resolvidos pelo Editor.`,
    `    - NÃO confunda referências da Bíblia Visual (P06) com ${firstFramesLabel} (que pertencem à P08!).`,
    `    - ESTRATÉGIA DE INGREDIENTES GOOGLE FLOW: Cada nó deve declarar apenas os \`upstreamRefIds\` relevantes (tipicamente 1 a 4 ingredientes, respeitando limite real do Google Flow — NUNCA despejar todas as ${visualBundle.permanentExistingAssetsCount} mídias do perfil!). Priorize o CharacterSheet completo (\`${visualBundle.permanentRefIdsByRole.singerPermId}\`) para nós individuais de ${singerName}${hasBand ? ' e a BandSheet consolidada + fichas `perm-musico-...` para banda/músicos' : ''}.`,
    '    - PROMPTS EM INGLÊS (`plannedPrompt`, 80–125 palavras cinematográficas ricas, realismo fotográfico 35mm limpo, SEM partículas/poeira/haze/raios volumétricos artificiais, SEM texto/legendas sobrepostas) + resumo curto em português (`plannedPromptPtSummary`) + justificativa direta (`justification`).',
    '12. CONCISÃO TÉCNICA DOS METADADOS (VELOCIDADE SEM PERDA ARTÍSTICA): Mantenha `plannedPrompt` rico e completo (80–125 palavras em inglês), mas redija todos os campos descritivos em português (arquitetura, mapa espacial, câmeras, público, contratos dos músicos, narrativa editorial e regras de continuidade) de forma densa e direta (1 a 2 frases curtas por campo, sem redundância entre seções).',
    '',
    '=== CONCEITO APROVADO (OPÇÃO SELECIONADA + DOSSIÊ P04 INTEGRAL) ===',
    `Título: "${approvedConcept.title}" | Formato: ${approvedConcept.format} | Proporção: ${input.run.aspectRatio} | Modelo de imagem planejado: ${input.run.imageModel || 'Nano Banana Pro'}`,
    dossierBlock,
    '',
    '=== MAPA INTELIGENTE DE COBERTURA APROVADO (P05 v2) ===',
    coverageBlock,
    '',
    '=== CONTEXTO MUSICAL (P02 — SEM ÁUDIO BRUTO) ===',
    musicContextBlock,
    '',
    '=== CADASTRO TEXTUAL COMPLEMENTAR DO ARTISTA ===',
    `Artista: ${artistProfile.stageName} | Formação: ${artistProfile.formationType || (hasBand ? 'band' : 'solo')}`,
    `Traços cadastrados: ${artistProfile.immutablePhysicalTraits || artistProfile.facialIdentityNotes || ''}`,
    `Marcas/Tatuagens cadastradas: ${artistProfile.distinctiveMarks || ''}`,
    `Músicos cadastrados: ${(artistProfile.bandMembers ?? []).map((m) => `${m.name} (${m.musicalRole || ''} · ${m.officialInstrument || m.instrument || ''})`).join(' ; ')}`,
    '',
    '=== PRODUÇÕES ANTERIORES (ANTI-REPETIÇÃO) ===',
    input.antiRepetitionBlock,
    '',
    'IMPORTANTE: NÃO invoque ferramentas nem execute comandos. Baseie-se nas imagens oficiais anexadas e neste contexto completo. Retorne EXCLUSIVAMENTE JSON válido conforme o schema solicitado.',
  ].join('\n')

  return rawPrompt.length > MAX_VISUAL_BIBLE_P06_PROMPT_CHARS
    ? rawPrompt.slice(0, MAX_VISUAL_BIBLE_P06_PROMPT_CHARS)
    : rawPrompt
}

export function computeVisualBibleP06CacheKey(input: {
  runId: string
  approvedConceptId: string
  coverageMapVersion: number | null
  coverageMapHash: string | null
  provider: AiStudioDirectorProvider
  model: string | null
  effort: string | null
  inspectedImageSha256s: string[]
  imageModel: string
  userCreativeNotes?: string | null
}): string {
  const normalizedNotes = normalizeUserCreativeNotes(input.userCreativeNotes)
  return crypto
    .createHash('sha256')
    .update(
      JSON.stringify({
        promptVersion: VISUAL_BIBLE_P06_PROMPT_VERSION,
        runId: input.runId,
        approvedConceptId: input.approvedConceptId,
        coverageMapVersion: input.coverageMapVersion,
        coverageMapHash: input.coverageMapHash,
        provider: input.provider,
        model: input.model,
        effort: input.effort,
        inspectedImageSha256s: input.inspectedImageSha256s,
        imageModel: input.imageModel,
        ...(normalizedNotes ? { userCreativeNotes: normalizedNotes } : {}),
      }),
    )
    .digest('hex')
    .slice(0, 24)
}

export function readPersistedVisualBibleArtifact(
  workspaceRootDir: string | null | undefined,
): PersistedVisualBibleP06Artifact | null {
  if (!workspaceRootDir?.trim()) return null
  const filePath = path.join(path.resolve(workspaceRootDir), '04_Referencias', 'visual-bible-ai.json')
  if (!fs.existsSync(filePath)) return null
  try {
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf8')) as PersistedVisualBibleP06Artifact
    if (raw && raw.dossier && raw.cacheKey) return raw
    return null
  } catch {
    return null
  }
}

export function writePersistedVisualBibleArtifact(
  workspaceRootDir: string,
  artifact: PersistedVisualBibleP06Artifact,
): string {
  const res = writeAtomicJsonArtifact(
    path.resolve(workspaceRootDir),
    '04_Referencias',
    'visual-bible-ai.json',
    artifact,
  )
  return res.absolutePath
}

function inferChainKind(nodeKind: VisualReferenceNodeKind): VisualDependencyChainKind {
  if (nodeKind === 'singer_wardrobe' || nodeKind === 'singer_character_sheet' || nodeKind === 'permanent_singer_identity') {
    return 'singer_chain'
  }
  if (nodeKind === 'musician_wardrobe' || nodeKind === 'band_ensemble' || nodeKind === 'permanent_band_identity') {
    return 'band_chain'
  }
  if (nodeKind === 'narrative_character_identity' || nodeKind === 'narrative_character_wardrobe') {
    return 'narrative_character_chain'
  }
  if (nodeKind === 'vehicle_or_prop') {
    return 'vehicles_and_props_chain'
  }
  return 'architecture_chain'
}

/** Look de um integrante a partir dos `wardrobeSpecs` da IA (peças, cores, materiais), em inglês para o prompt. */
function describeBandMemberWardrobe(
  specs: Array<Record<string, unknown>>,
  memberName: string,
  allMemberNames: string[],
): string {
  const spec = specs.find((sp) => textMentionsBandMember(String(sp.subjectName ?? ''), memberName, allMemberNames))
  if (!spec) return 'new outfit coherent with the production concept'
  const list = (v: unknown) => (Array.isArray(v) ? v.map((x) => String(x ?? '').trim()).filter(Boolean) : [])
  const parts = [
    list(spec.pieces).join(', '),
    list(spec.colors).length ? `colors ${list(spec.colors).join(', ')}` : '',
    list(spec.materials).length ? `materials ${list(spec.materials).join(', ')}` : '',
    String(spec.footwear ?? '').trim(),
  ].filter(Boolean)
  return parts.join('; ') || 'new outfit coherent with the production concept'
}

function normalizeP06PlannedRefsAndSpecs(input: {
  rawPlannedRefs: Array<Record<string, unknown>>
  visualBundle: CanonicalArtistVisualBundle
  artistProfile: ArtistIdentityProfile
  projectId: string
  channelId: string | null
  aspectRatio: '16:9' | '9:16'
  plannedModel: string
  plannedUnitCredits: number | null
  artDirectionContext: string
  /** Performances do Mapa de Cobertura (P05): definem quais integrantes aparecem sozinhos. */
  performanceUnits?: Array<{ perfId?: string; participants?: string[] | null }>
  /** `wardrobeSpecs` crus da IA, para descrever o look de cada integrante nos prompts sintetizados. */
  rawWardrobeSpecs?: Array<Record<string, unknown>>
}): {
  plannedItems: VisualBiblePlannedReferenceItem[]
  nodeSpecs: DynamicProductionGraphNodeSpec[]
} {
  const { visualBundle, artistProfile, projectId, channelId, aspectRatio, plannedModel, plannedUnitCredits } = input
  const artistSlug = toSlug(artistProfile.stageName, 'cantor')
  const singerPermId = visualBundle.permanentRefIdsByRole.singerPermId
  const singerEntityKey = `person:${channelId || projectId}:${artistSlug}`

  const nodeSpecs: DynamicProductionGraphNodeSpec[] = []
  const validIds = new Set<string>()

  // 1. Raízes permanentes oficiais (status = permanent_registered, 0 geração, originais intocados)
  const singerImg = visualBundle.inspectedImages.find((i) => i.assetRole === 'singer_character_sheet')
  if (singerImg) {
    validIds.add(singerPermId)
    nodeSpecs.push({
      refId: singerPermId,
      bracketTag: null,
      label: `Identidade Permanente Oficial — ${artistProfile.stageName} (CharacterSheet)`,
      chainKind: 'singer_chain',
      nodeKind: 'permanent_singer_identity',
      roleCategory: 'permanent_identity',
      entityKey: singerEntityKey,
      upstreamRefIds: [],
      referenceTier: 'permanent_existing',
      justification: 'Prancha permanente oficial do cantor principal — fonte imutável de rosto, cabelo, barba e tatuagens.',
      permanentFile: {
        localPath: singerImg.localPath,
        sha256: singerImg.sha256,
        fileSize: singerImg.sizeBytes,
        mimeType: singerImg.fileName.endsWith('.png') ? 'image/png' : 'image/jpeg',
      },
    })
  }

  const bandImg = visualBundle.inspectedImages.find((i) => i.assetRole === 'band_consolidated_sheet')
  if (bandImg && visualBundle.permanentRefIdsByRole.bandSheetPermId) {
    validIds.add(visualBundle.permanentRefIdsByRole.bandSheetPermId)
    nodeSpecs.push({
      refId: visualBundle.permanentRefIdsByRole.bandSheetPermId,
      bracketTag: null,
      label: `Identidade Permanente Oficial — Banda de ${artistProfile.stageName} (BandSheet Consolidada)`,
      chainKind: 'band_chain',
      nodeKind: 'permanent_band_identity',
      roleCategory: 'permanent_band_sheet',
      entityKey: `ensemble:${channelId || projectId}:banda`,
      upstreamRefIds: [],
      referenceTier: 'permanent_existing',
      justification: 'Prancha coletiva oficial dos 5 músicos cadastrados e seus instrumentos originais.',
      permanentFile: {
        localPath: bandImg.localPath,
        sha256: bandImg.sha256,
        fileSize: bandImg.sizeBytes,
        mimeType: bandImg.fileName.endsWith('.png') ? 'image/png' : 'image/jpeg',
      },
    })
  }

  const musicianPermIdByNormName = new Map<string, { permId: string; entityKey: string }>()
  for (const m of visualBundle.permanentRefIdsByRole.musicianPermIds) {
    const mSlug = toSlug(m.member.name, m.member.id)
    const entityKey = `person:${channelId || projectId}:member:${m.member.id || mSlug}`
    musicianPermIdByNormName.set(
      m.member.name.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''),
      { permId: m.permId, entityKey },
    )
    if (!fs.existsSync(m.assetPath)) continue
    const { sha256, sizeBytes } = sha256File(m.assetPath)
    validIds.add(m.permId)
    nodeSpecs.push({
      refId: m.permId,
      bracketTag: null,
      label: `Identidade Permanente Oficial — ${m.member.name} (${m.member.officialInstrument || m.member.musicalRole || 'Músico'})`,
      chainKind: 'band_chain',
      nodeKind: 'permanent_band_identity',
      roleCategory: 'permanent_identity',
      entityKey,
      upstreamRefIds: [],
      referenceTier: 'permanent_existing',
      justification: `Ficha permanente oficial individual de ${m.member.name} e instrumento oficial.`,
      permanentFile: {
        localPath: m.assetPath,
        sha256,
        fileSize: sizeBytes,
        mimeType: m.assetPath.toLowerCase().endsWith('.png') ? 'image/png' : 'image/jpeg',
      },
    })
  }

  // 2. Pré-registra IDs das referências geráveis planejadas pela IA
  const normalizedItems: VisualBiblePlannedReferenceItem[] = []
  const seenRefIds = new Set<string>(validIds)
  const rawToNormalizedRefId = new Map<string, string>()
  for (let i = 0; i < input.rawPlannedRefs.length; i += 1) {
    const r = input.rawPlannedRefs[i]!
    const rawRefId = String(r.refId ?? '').trim()
    let refId = toSlug(rawRefId, `ref_p06_${i + 1}`).replace(/_/g, '-')
    if (!refId.startsWith('ref-')) refId = `ref-${refId}`
    while (seenRefIds.has(refId)) refId = `${refId}-${i + 1}`
    seenRefIds.add(refId)
    if (rawRefId && !rawToNormalizedRefId.has(rawRefId)) {
      rawToNormalizedRefId.set(rawRefId, refId)
    }

    const rawTier = String(r.tier ?? 'indispensable_initial')
    const tier: VisualReferenceTier =
      rawTier === 'optional' || rawTier === 'deferred_to_editor' ? rawTier : 'indispensable_initial'
    const nodeKind = String(r.nodeKind ?? 'complementary_architecture') as VisualReferenceNodeKind
    const roleCategory = String(r.roleCategory ?? 'complementary_ref') as VisualReferenceRoleCategory
    const rawAr = String(r.aspectRatio ?? aspectRatio)
    const ar: '16:9' | '9:16' | '1:1' = rawAr === '1:1' || rawAr === '9:16' ? rawAr : '16:9'
    const rawTag = String(r.bracketTag ?? '').trim()
    const bracketTag = rawTag.startsWith('[') && rawTag.endsWith(']') ? rawTag : `[${refId.replace(/^ref-/, '').replace(/-/g, '_')}]`

    const rawPromptText = String(r.plannedPrompt ?? '').trim()
    const realism = rawPromptText
      ? applyGlobalImageRealismPolicy({
          prompt: rawPromptText,
          artisticContext: input.artDirectionContext,
        })
      : { prompt: '' }

    normalizedItems.push({
      refId,
      bracketTag,
      label: String(r.label ?? refId).trim(),
      tier,
      nodeKind,
      roleCategory,
      aspectRatio: ar,
      upstreamRefIds: Array.isArray(r.upstreamRefIds)
        ? r.upstreamRefIds.map((u) => String(u ?? '').trim()).filter(Boolean)
        : [],
      linkedPerformanceIds: Array.isArray(r.linkedPerformanceIds)
        ? r.linkedPerformanceIds.map((p) => String(p ?? '').trim()).filter(Boolean)
        : [],
      justification: String(r.justification ?? '').trim(),
      ingredientStrategyNote: String(r.ingredientStrategyNote ?? '').trim(),
      plannedPrompt: realism.prompt,
      plannedPromptPtSummary: String(r.plannedPromptPtSummary ?? '').trim(),
      continuityRules: Array.isArray(r.continuityRules)
        ? r.continuityRules.map((c) => String(c ?? '').trim()).filter(Boolean)
        : [],
    })
  }

  for (const item of normalizedItems) {
    item.upstreamRefIds = item.upstreamRefIds.map((u) =>
      validIds.has(u) ? u : (rawToNormalizedRefId.get(u) ?? u),
    )
  }

  // 2b. Banda: UM look coletivo por produção, criado só a partir da BandSheet oficial. O look individual de um
  // integrante só entra quando alguma performance o mostra sem o resto da banda, e herda a roupa do look coletivo.
  const bandMemberNames = (artistProfile.bandMembers ?? []).map((m) => (m.name ?? '').trim()).filter(Boolean)
  const earlyBandSheetPermId =
    visualBundle.permanentRefIdsByRole.bandSheetPermId &&
    validIds.has(visualBundle.permanentRefIdsByRole.bandSheetPermId)
      ? visualBundle.permanentRefIdsByRole.bandSheetPermId
      : null
  const hasOfficialBand =
    bandMemberNames.length > 0 && (Boolean(earlyBandSheetPermId) || musicianPermIdByNormName.size > 0)
  let bandEnsembleRefId: string | null = null
  if (hasOfficialBand) {
    const soloMembers = collectSoloBandMemberNames(input.performanceUnits ?? [], bandMemberNames)
    const memberOf = (item: VisualBiblePlannedReferenceItem): string | null =>
      bandMemberNames.find((n) =>
        textMentionsBandMember(`${item.label} ${item.refId.replace(/-/g, ' ')}`, n, bandMemberNames),
      ) ?? null
    const uniqueRefId = (base: string): string => {
      let id = base
      for (let k = 2; seenRefIds.has(id); k += 1) id = `${base}-${k}`
      seenRefIds.add(id)
      return id
    }
    const realismPrompt = (prompt: string): string =>
      applyGlobalImageRealismPolicy({ prompt, artisticContext: input.artDirectionContext }).prompt

    let ensemble =
      normalizedItems.find((x) => x.nodeKind === 'band_ensemble' && x.tier === 'indispensable_initial') ??
      normalizedItems.find((x) => x.nodeKind === 'band_ensemble') ??
      null
    if (!ensemble) {
      const lineup = (artistProfile.bandMembers ?? [])
        .map((m) => `${m.name} (${m.officialInstrument || m.instrument || m.musicalRole || 'musician'})`)
        .join(', ')
      const looks = bandMemberNames
        .map((n) => `${n}: ${describeBandMemberWardrobe(input.rawWardrobeSpecs ?? [], n, bandMemberNames)}`)
        .join('; ')
      ensemble = {
        refId: uniqueRefId('ref-banda-look-producao'),
        bracketTag: '[banda]',
        label: `Banda — look da produção (${bandMemberNames.length} integrantes)`,
        tier: 'indispensable_initial',
        nodeKind: 'band_ensemble',
        roleCategory: 'band_ensemble',
        aspectRatio,
        upstreamRefIds: [],
        linkedPerformanceIds: [],
        justification:
          'Look coletivo da banda nesta produção, criado só a partir da BandSheet oficial: base de roupa para todas as cenas com a banda e para os looks individuais.',
        ingredientStrategyNote: 'Anexar apenas a BandSheet oficial consolidada.',
        plannedPrompt: realismPrompt(
          `Full-length group photograph of the official band of ${artistProfile.stageName} standing together on a clean neutral set, each musician holding their own official instrument: ${lineup}. Keep every face, body, age, hair, beard and tattoo exactly as in the official BandSheet, without mirroring. Dress the band ONLY in the new wardrobe created for this production (${looks}); never reuse the clothes shown in the BandSheet. Natural even light, photographic realism, 35mm, no text or logos.`,
        ),
        plannedPromptPtSummary: `A banda inteira junta, com os instrumentos oficiais, já vestida com os looks novos desta produção. Gerar só a partir da BandSheet oficial.`,
        continuityRules: [
          'Rostos, corpos, cabelos, barbas e tatuagens idênticos à BandSheet oficial, sem espelhar.',
          'Roupas novas desta produção: nunca repetir as roupas da BandSheet.',
        ],
      }
      normalizedItems.push(ensemble)
    }
    ensemble.tier = 'indispensable_initial'
    bandEnsembleRefId = ensemble.refId

    const covered = new Set<string>()
    for (const item of normalizedItems) {
      if (item.nodeKind !== 'musician_wardrobe') continue
      const member = memberOf(item)
      const isSolo = Boolean(member && soloMembers.has(member))
      // Integrante que nunca aparece sozinho fica catalogado no dossiê, sem gerar imagem.
      item.tier = isSolo ? 'indispensable_initial' : 'optional'
      if (isSolo && member) covered.add(member)
    }
    for (const name of soloMembers) {
      if (covered.has(name)) continue
      const member = (artistProfile.bandMembers ?? []).find((m) => m.name === name)
      const instrument = member?.officialInstrument || member?.instrument || member?.musicalRole || 'instrument'
      const slug = toSlug(name, 'musico')
      normalizedItems.push({
        refId: uniqueRefId(`ref-banda-look-${slug.replace(/_/g, '-')}`),
        bracketTag: `[${slug}]`,
        label: `${name} — look individual da produção`,
        tier: 'indispensable_initial',
        nodeKind: 'musician_wardrobe',
        roleCategory: 'band_member_look',
        aspectRatio: '1:1',
        upstreamRefIds: [],
        linkedPerformanceIds: (input.performanceUnits ?? [])
          .filter((u) => (u.participants ?? []).some((p) => textMentionsBandMember(p, name, bandMemberNames)))
          .map((u) => u.perfId ?? '')
          .filter(Boolean),
        justification: `${name} aparece sozinho em pelo menos uma performance: precisa de referência individual com a mesma roupa do look da banda.`,
        ingredientStrategyNote: 'Anexar o look da banda aprovado [banda] e a ficha oficial do integrante.',
        plannedPrompt: realismPrompt(
          `Three-quarter portrait of ${name}, ${member?.musicalRole || 'musician'} of the official band of ${artistProfile.stageName}, playing ${instrument}. Wear EXACTLY the same production outfit this musician wears in the approved band look [banda]: same pieces, colors, materials and accessories. Keep face, body, age, hair, beard and tattoos identical to the official character sheet, without mirroring, and keep the official instrument. Natural light, photographic realism, 35mm, no text or logos.`,
        ),
        plannedPromptPtSummary: `${name} sozinho tocando ${instrument}, com a mesma roupa do look da banda.`,
        continuityRules: [
          'Mesma roupa do look da banda aprovado: peças, cores e materiais idênticos.',
          'Rosto, corpo, tatuagens e instrumento fiéis à ficha oficial, sem espelhar.',
        ],
      })
    }
  }

  const allPlannedIds = new Set(normalizedItems.map((x) => x.refId))
  const indispensableIds = new Set(
    normalizedItems.filter((x) => x.tier === 'indispensable_initial').map((x) => x.refId),
  )

  // 3. Sanitiza upstreamRefIds e garante conformidade estrita com EXPECTED_ALLOWED_PARENTS do DAG
  const ALLOWED_PARENTS_BY_KIND: Record<VisualReferenceNodeKind, VisualReferenceNodeKind[]> = {
    permanent_singer_identity: [],
    singer_wardrobe: ['permanent_singer_identity'],
    singer_character_sheet: ['permanent_singer_identity', 'singer_wardrobe'],
    permanent_band_identity: [],
    // Look individual deriva do look coletivo da banda; o coletivo nasce só da BandSheet oficial.
    musician_wardrobe: ['permanent_band_identity', 'band_ensemble'],
    band_ensemble: ['permanent_band_identity'],
    primary_architecture: [],
    complementary_architecture: ['primary_architecture'],
    stage_master_composition: [
      'permanent_singer_identity',
      'singer_wardrobe',
      'singer_character_sheet',
      'permanent_band_identity',
      'musician_wardrobe',
      'band_ensemble',
      'primary_architecture',
      'complementary_architecture',
      'vehicle_or_prop',
    ],
    narrative_character_identity: [],
    narrative_character_wardrobe: ['narrative_character_identity'],
    vehicle_or_prop: ['vehicle_or_prop'],
  }

  const availablePermanentBandIds = nodeSpecs
    .filter((s) => s.nodeKind === 'permanent_band_identity')
    .map((s) => s.refId)
  const bandSheetPermId =
    visualBundle.permanentRefIdsByRole.bandSheetPermId &&
    validIds.has(visualBundle.permanentRefIdsByRole.bandSheetPermId)
      ? visualBundle.permanentRefIdsByRole.bandSheetPermId
      : null

  // Fase 1: resolve TODAS as promoções/conversões de `nodeKind` ANTES de montar `nodeKindById`
  // e sanitizar arestas — evitando mutação tardia no meio do loop que deixava arestas ilegais
  // (ex.: `stage_master_composition` dependendo de outro `stage_master_composition`).
  const initialPrimaryArchId =
    normalizedItems.find((x) => x.tier === 'indispensable_initial' && x.nodeKind === 'primary_architecture')
      ?.refId ?? null
  if (!initialPrimaryArchId) {
    const firstComp = normalizedItems.find(
      (x) => x.tier === 'indispensable_initial' && x.nodeKind === 'complementary_architecture',
    )
    if (firstComp) {
      firstComp.nodeKind = 'primary_architecture'
      firstComp.roleCategory = 'scenario_primary'
    }
  }
  const effectivePrimaryArchId =
    normalizedItems.find((x) => x.tier === 'indispensable_initial' && x.nodeKind === 'primary_architecture')
      ?.refId ?? null
  if (!effectivePrimaryArchId) {
    for (const item of normalizedItems) {
      if (item.nodeKind === 'complementary_architecture') {
        item.nodeKind = 'primary_architecture'
      }
    }
  }

  // Se houver singer_character_sheet sem singer_wardrobe em indispensable_initial, converte para singer_wardrobe
  const initialSingerWardrobeId =
    normalizedItems.find((x) => x.tier === 'indispensable_initial' && x.nodeKind === 'singer_wardrobe')?.refId ?? null
  if (!initialSingerWardrobeId) {
    const firstSheet = normalizedItems.find(
      (x) => x.tier === 'indispensable_initial' && x.nodeKind === 'singer_character_sheet',
    )
    if (firstSheet) {
      firstSheet.nodeKind = 'singer_wardrobe'
      firstSheet.roleCategory = 'singer_look'
    }
  }
  const effectiveSingerWardrobeId =
    normalizedItems.find((x) => x.tier === 'indispensable_initial' && x.nodeKind === 'singer_wardrobe')?.refId ??
    null
  const indispensableMusicianWardrobeIds = normalizedItems
    .filter((x) => x.tier === 'indispensable_initial' && x.nodeKind === 'musician_wardrobe')
    .map((x) => x.refId)

  // `band_ensemble` permanece `band_ensemble` sempre que houver looks individuais (`musician_wardrobe`)
  // OU identidade permanente oficial da banda (`permanent_band_identity`). Só recua para
  // `stage_master_composition` quando não há nenhum dos dois — e já nesta Fase 1, antes de construir `nodeKindById`.
  if (
    indispensableMusicianWardrobeIds.length === 0 &&
    availablePermanentBandIds.length === 0 &&
    effectivePrimaryArchId
  ) {
    for (const item of normalizedItems) {
      if (item.tier === 'indispensable_initial' && item.nodeKind === 'band_ensemble') {
        item.nodeKind = 'stage_master_composition'
      }
    }
  }

  // Se houver narrative_character_wardrobe sem narrative_character_identity em indispensable_initial, promove o primeiro
  const hasIndispensableNarrIdentity = normalizedItems.some(
    (x) => x.tier === 'indispensable_initial' && x.nodeKind === 'narrative_character_identity',
  )
  if (!hasIndispensableNarrIdentity) {
    const firstNarrWardrobe = normalizedItems.find(
      (x) => x.tier === 'indispensable_initial' && x.nodeKind === 'narrative_character_wardrobe',
    )
    if (firstNarrWardrobe) {
      firstNarrWardrobe.nodeKind = 'narrative_character_identity'
    }
  }
  const effectiveNarrIdentityId =
    normalizedItems.find((x) => x.tier === 'indispensable_initial' && x.nodeKind === 'narrative_character_identity')
      ?.refId ?? null

  // Fase 2: mapa completo e definitivo de nodeKind (permanentes + planejadas) para filtrar arestas inválidas
  const nodeKindById = new Map<string, VisualReferenceNodeKind>()
  for (const s of nodeSpecs) nodeKindById.set(s.refId, s.nodeKind)
  for (const item of normalizedItems) nodeKindById.set(item.refId, item.nodeKind)

  for (const item of normalizedItems) {
    const allowedParentPool = item.tier === 'indispensable_initial' ? indispensableIds : allPlannedIds
    const allowedKinds = ALLOWED_PARENTS_BY_KIND[item.nodeKind] ?? []
    const cleanUpstreams = new Set<string>()
    for (const rawUp of item.upstreamRefIds) {
      if (rawUp === item.refId) continue
      if (!(validIds.has(rawUp) || allowedParentPool.has(rawUp))) continue
      const pKind = nodeKindById.get(rawUp)
      if (pKind && allowedKinds.includes(pKind)) {
        cleanUpstreams.add(rawUp)
      }
    }

    let entityKey = `${item.nodeKind}:${projectId}:${item.refId}`
    if (item.nodeKind === 'singer_wardrobe') {
      entityKey = singerEntityKey
      if (validIds.has(singerPermId)) cleanUpstreams.add(singerPermId)
    } else if (item.nodeKind === 'singer_character_sheet') {
      entityKey = singerEntityKey
      if (validIds.has(singerPermId)) cleanUpstreams.add(singerPermId)
      if (effectiveSingerWardrobeId && effectiveSingerWardrobeId !== item.refId) {
        cleanUpstreams.add(effectiveSingerWardrobeId)
      }
    } else if (item.nodeKind === 'musician_wardrobe') {
      const hay = `${item.refId} ${item.label}`.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      let matchedPerm: string | null = null
      for (const [mName, info] of musicianPermIdByNormName.entries()) {
        const firstToken = mName.split(/\s+/)[0] ?? mName
        if (hay.includes(mName) || (firstToken.length >= 3 && hay.includes(firstToken))) {
          if (validIds.has(info.permId)) {
            entityKey = info.entityKey
            cleanUpstreams.add(info.permId)
            matchedPerm = info.permId
          }
          break
        }
      }
      if (!matchedPerm) {
        if (bandSheetPermId) {
          cleanUpstreams.add(bandSheetPermId)
        } else if (availablePermanentBandIds.length > 0) {
          cleanUpstreams.add(availablePermanentBandIds[0]!)
        }
      }
      // Mesma roupa do look coletivo aprovado desta produção.
      if (bandEnsembleRefId && bandEnsembleRefId !== item.refId) cleanUpstreams.add(bandEnsembleRefId)
    } else if (item.nodeKind === 'band_ensemble') {
      if (bandSheetPermId) {
        entityKey = `ensemble:${channelId || projectId}:banda`
        cleanUpstreams.add(bandSheetPermId)
      } else {
        entityKey = `ensemble:${channelId || projectId}:${item.refId}`
      }
      // O look coletivo nasce só da identidade oficial (BandSheet ou fichas individuais), nunca dos looks individuais.
      for (const up of [...cleanUpstreams]) {
        if (nodeKindById.get(up) === 'musician_wardrobe') cleanUpstreams.delete(up)
      }
      if (!bandSheetPermId) {
        const hasAnyPermBand = [...cleanUpstreams].some(
          (id) => nodeKindById.get(id) === 'permanent_band_identity',
        )
        if (!hasAnyPermBand) {
          for (const pid of availablePermanentBandIds) cleanUpstreams.add(pid)
        }
      }
    } else if (item.nodeKind === 'primary_architecture') {
      entityKey =
        item.refId === effectivePrimaryArchId
          ? `architecture:${projectId}:principal`
          : `architecture:${projectId}:${item.refId}`
      cleanUpstreams.clear()
    } else if (item.nodeKind === 'complementary_architecture') {
      entityKey = `architecture:${projectId}:principal`
      cleanUpstreams.clear()
      if (effectivePrimaryArchId && item.refId !== effectivePrimaryArchId) {
        cleanUpstreams.add(effectivePrimaryArchId)
      }
    } else if (item.nodeKind === 'stage_master_composition') {
      entityKey = `stage_composition:${projectId}:${item.refId}`
      if (effectivePrimaryArchId) cleanUpstreams.add(effectivePrimaryArchId)
      if (bandEnsembleRefId) cleanUpstreams.add(bandEnsembleRefId)
      const hasSinger = [...cleanUpstreams].some((id) => {
        const k = nodeKindById.get(id)
        return k === 'singer_wardrobe' || k === 'singer_character_sheet' || k === 'permanent_singer_identity'
      })
      if (!hasSinger) {
        if (effectiveSingerWardrobeId) cleanUpstreams.add(effectiveSingerWardrobeId)
        else if (validIds.has(singerPermId)) cleanUpstreams.add(singerPermId)
      }
    } else if (item.nodeKind === 'narrative_character_wardrobe') {
      const hasNarrId = [...cleanUpstreams].some(
        (id) => nodeKindById.get(id) === 'narrative_character_identity',
      )
      if (!hasNarrId && effectiveNarrIdentityId && effectiveNarrIdentityId !== item.refId) {
        cleanUpstreams.add(effectiveNarrIdentityId)
      }
    } else if (item.nodeKind === 'vehicle_or_prop') {
      // Microfone/prop não deve depender de nós de pessoa ou arquitetura
      for (const up of [...cleanUpstreams]) {
        if (nodeKindById.get(up) !== 'vehicle_or_prop') cleanUpstreams.delete(up)
      }
    }

    // Evita ciclos ou referências futuras inexistentes mantendo ordem válida
    item.upstreamRefIds = Array.from(cleanUpstreams)

    // Somente Tier B (indispensable_initial) entra como nó gerável ativo no grafo inicial de produção;
    // Tier C (optional) e Tier D (deferred_to_editor) ficam catalogados integralmente no dossiê P06
    // e nos artefatos JSON para o Editor/usuário sem jamais bloquear P07/P08 ou disparar gerações antecipadas.
    if (item.tier === 'indispensable_initial') {
      nodeSpecs.push({
        refId: item.refId,
        bracketTag: item.bracketTag,
        label: item.label,
        chainKind: inferChainKind(item.nodeKind),
        nodeKind: item.nodeKind,
        roleCategory: item.roleCategory,
        entityKey,
        upstreamRefIds: item.upstreamRefIds,
        plannedPrompt: item.plannedPrompt,
        plannedPromptPtSummary: item.plannedPromptPtSummary,
        continuityRules: item.continuityRules,
        aspectRatio: item.aspectRatio,
        plannedModel,
        estimatedCredits: plannedUnitCredits,
        referenceTier: item.tier,
        justification: item.justification,
        linkedPerformanceIds: item.linkedPerformanceIds,
        deferredToEditor: false,
      })
    }
  }

  // Fase 3: guarda final defensiva sobre `nodeSpecs` usando os `nodeKind` definitivos + quebra de ciclos
  const finalNodeKindById = new Map<string, VisualReferenceNodeKind>()
  const specById = new Map<string, DynamicProductionGraphNodeSpec>()
  for (const s of nodeSpecs) {
    finalNodeKindById.set(s.refId, s.nodeKind)
    specById.set(s.refId, s)
  }
  const itemById = new Map<string, VisualBiblePlannedReferenceItem>()
  for (const item of normalizedItems) itemById.set(item.refId, item)

  for (const spec of nodeSpecs) {
    if (spec.permanentFile) continue
    const allowedKinds = ALLOWED_PARENTS_BY_KIND[spec.nodeKind] ?? []
    const deduped: string[] = []
    const seen = new Set<string>()
    for (const up of spec.upstreamRefIds) {
      if (up === spec.refId || seen.has(up)) continue
      const pKind = finalNodeKindById.get(up)
      if (!pKind || !allowedKinds.includes(pKind)) continue
      seen.add(up)
      deduped.push(up)
    }
    spec.upstreamRefIds = deduped
  }

  const visitState = new Map<string, 0 | 1 | 2>()
  const breakCyclesFrom = (refId: string): void => {
    visitState.set(refId, 1)
    const spec = specById.get(refId)
    if (spec && !spec.permanentFile) {
      const safeParents: string[] = []
      for (const up of spec.upstreamRefIds) {
        const st = visitState.get(up) ?? 0
        if (st === 1) continue
        safeParents.push(up)
        if (st === 0) breakCyclesFrom(up)
      }
      spec.upstreamRefIds = safeParents
      const item = itemById.get(refId)
      if (item) item.upstreamRefIds = [...safeParents]
    }
    visitState.set(refId, 2)
  }
  for (const spec of nodeSpecs) {
    if ((visitState.get(spec.refId) ?? 0) === 0) breakCyclesFrom(spec.refId)
  }

  return { plannedItems: normalizedItems, nodeSpecs }
}

export function buildVisualBibleP06FromRawAi(input: {
  raw: Record<string, unknown>
  run: AiStudioRun
  projectId: string
  channelId: string | null
  approvedConcept: CreativeConceptProposal
  artistProfile: ArtistIdentityProfile
  visualBundle: CanonicalArtistVisualBundle
  coverageMap?: CoverageMapRecord | null
  plannedModel: string
  plannedUnitCredits: number | null
  provider: AiStudioDirectorProvider
  requestedModel: string | null
  canonicalModel: string | null
  effort: string | null
  durationMs: number
  prompt: string
  rawResponseText: string
  cacheKey: string
  cacheHit: boolean
  realVisionExecuted: boolean
  multimodalTransportUsed: AiStudioMultimodalTransport
  revisionsRequestedCount: number
  validationNotes: string[]
  artifactPath: string | null
}): {
  dossier: VisualBibleP06Dossier
  nodeSpecs: DynamicProductionGraphNodeSpec[]
} {
  const nowIso = new Date().toISOString()
  const raw = input.raw
  const aspectRatio: '16:9' | '9:16' = input.run.aspectRatio === '9:16' ? '9:16' : '16:9'

  const rawSinger = (raw.singerIdentity ?? {}) as Record<string, unknown>
  const rawSingerPerm = (rawSinger.permanentIdentity ?? {}) as Record<string, unknown>
  const rawSingerProd = (rawSinger.productionIdentity ?? {}) as Record<string, unknown>

  const rawMusicians = Array.isArray(raw.musicianContracts)
    ? (raw.musicianContracts as Array<Record<string, unknown>>)
    : []
  const musicianContracts = rawMusicians.map((mc) => {
    const mName = String(mc.name ?? '').trim()
    const normM = mName.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    const matched = input.visualBundle.permanentRefIdsByRole.musicianPermIds.find((entry) => {
      const en = entry.member.name.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      return en === normM || en.includes(normM) || normM.includes(en)
    })
    return {
      memberId: matched?.member.id ?? toSlug(mName, 'musico'),
      name: matched?.member.name ?? mName,
      musicalRole: String(mc.musicalRole ?? matched?.member.musicalRole ?? '').trim(),
      officialInstrument: String(
        mc.officialInstrument ?? matched?.member.officialInstrument ?? matched?.member.instrument ?? '',
      ).trim(),
      observedPhysicalTraits: String(mc.observedPhysicalTraits ?? '').trim(),
      observedInstrumentDetails: String(mc.observedInstrumentDetails ?? '').trim(),
      observedHeadwearOrSignature: String(mc.observedHeadwearOrSignature ?? '').trim(),
      permanentAssetRefIds: [
        ...(matched ? [matched.permId] : []),
        ...(input.visualBundle.permanentRefIdsByRole.bandSheetPermId
          ? [input.visualBundle.permanentRefIdsByRole.bandSheetPermId]
          : []),
      ],
      permanentAssetFiles: [
        ...(matched ? [path.basename(matched.assetPath)] : []),
        ...(input.visualBundle.inspectedImages
          .filter((i) => i.assetRole === 'band_consolidated_sheet')
          .map((i) => i.fileName)),
      ],
      stagePositionSummary: String(mc.stagePositionSummary ?? '').trim(),
      continuityRules: Array.isArray(mc.continuityRules)
        ? mc.continuityRules.map((x) => String(x ?? '').trim()).filter(Boolean)
        : [],
    }
  })

  const rawTheater = (raw.theaterArchitecture ?? {}) as Record<string, unknown>
  const rawStage = (raw.stageSpatialMap ?? {}) as Record<string, unknown>
  const rawCamera = (raw.cameraMap ?? {}) as Record<string, unknown>
  const rawAudience = (raw.audiencePlan ?? {}) as Record<string, unknown>
  const rawMicInst = (raw.microphoneAndInstruments ?? {}) as Record<string, unknown>
  const rawMic = (rawMicInst.singerMicrophone ?? {}) as Record<string, unknown>
  const rawDom = (raw.domesticContinuity ?? {}) as Record<string, unknown>

  const artDirectionContext = [
    input.approvedConcept.title,
    input.approvedConcept.artisticConcept,
    String(raw.visualConceptSummary ?? ''),
    String(rawTheater.architecturalConcept ?? ''),
    String(raw.lightingDirection ?? ''),
  ]
    .filter(Boolean)
    .join(' | ')

  const { plannedItems, nodeSpecs } = normalizeP06PlannedRefsAndSpecs({
    rawPlannedRefs: Array.isArray(raw.plannedReferences)
      ? (raw.plannedReferences as Array<Record<string, unknown>>)
      : [],
    visualBundle: input.visualBundle,
    artistProfile: input.artistProfile,
    projectId: input.projectId,
    channelId: input.channelId,
    aspectRatio,
    plannedModel: input.plannedModel,
    plannedUnitCredits: input.plannedUnitCredits,
    artDirectionContext,
    performanceUnits: input.coverageMap?.performanceUnits ?? [],
    rawWardrobeSpecs: Array.isArray(raw.wardrobeSpecs) ? (raw.wardrobeSpecs as Array<Record<string, unknown>>) : [],
  })

  const indispensableInitialRefs = plannedItems.filter((r) => r.tier === 'indispensable_initial')
  const optionalRefs = plannedItems.filter((r) => r.tier === 'optional')
  const deferredToEditorRefs = plannedItems.filter((r) => r.tier === 'deferred_to_editor')
  const perfIds = (input.coverageMap?.performanceUnits ?? []).map((p) => p.perfId)
  const estTotal =
    typeof input.plannedUnitCredits === 'number'
      ? input.plannedUnitCredits * indispensableInitialRefs.length
      : null

  const dossier: VisualBibleP06Dossier = {
    schemaVersion: VISUAL_BIBLE_P06_SCHEMA_VERSION,
    version: 1,
    runId: input.run.id,
    projectId: input.projectId,
    approvedConceptId: input.approvedConcept.id,
    approvedConceptTitle: input.approvedConcept.title,
    coverageMapVersion: input.coverageMap?.version ?? null,
    visualConceptSummary: String(raw.visualConceptSummary ?? '').trim(),
    materialsAndPalette: Array.isArray(raw.materialsAndPalette)
      ? raw.materialsAndPalette.map((x) => String(x ?? '').trim()).filter(Boolean)
      : [],
    lightingDirection: String(raw.lightingDirection ?? '').trim(),
    singerIdentity: {
      stageName: input.artistProfile.stageName,
      permanentIdentity: {
        facialStructure: String(rawSingerPerm.facialStructure ?? '').trim(),
        eyes: String(rawSingerPerm.eyes ?? '').trim(),
        hair: String(rawSingerPerm.hair ?? '').trim(),
        beard: String(rawSingerPerm.beard ?? '').trim(),
        bodyBuildAndProportions: String(rawSingerPerm.bodyBuildAndProportions ?? '').trim(),
        visibleTattoosAndLaterality: Array.isArray(rawSingerPerm.visibleTattoosAndLaterality)
          ? (rawSingerPerm.visibleTattoosAndLaterality as Array<Record<string, unknown>>).map((t) => ({
              description: String(t.description ?? '').trim(),
              anatomicalLocation: String(t.anatomicalLocation ?? '').trim(),
              anatomicalSide: (['left', 'right', 'center', 'bilateral'].includes(String(t.anatomicalSide))
                ? String(t.anatomicalSide)
                : 'left') as 'left' | 'right' | 'center' | 'bilateral',
              neverMirror: true as const,
              observedInPixels: Boolean(t.observedInPixels),
            }))
          : [],
        additionalObservedTraits: Array.isArray(rawSingerPerm.additionalObservedTraits)
          ? rawSingerPerm.additionalObservedTraits.map((x) => String(x ?? '').trim()).filter(Boolean)
          : [],
        neverMirrorRule: String(rawSingerPerm.neverMirrorRule ?? '').trim(),
      },
      productionIdentity: {
        postureAndStagePresence: String(rawSingerProd.postureAndStagePresence ?? '').trim(),
        accessories: Array.isArray(rawSingerProd.accessories)
          ? rawSingerProd.accessories.map((x) => String(x ?? '').trim()).filter(Boolean)
          : [],
        lightingInteraction: String(rawSingerProd.lightingInteraction ?? '').trim(),
        referenceClothingExcludedNote: String(rawSingerProd.referenceClothingExcludedNote ?? '').trim(),
      },
    },
    musicianContracts,
    wardrobeSpecs: Array.isArray(raw.wardrobeSpecs)
      ? (raw.wardrobeSpecs as Array<Record<string, unknown>>).map((w) => ({
          subjectRole: String(w.subjectRole ?? '').trim(),
          subjectName: String(w.subjectName ?? '').trim(),
          pieces: Array.isArray(w.pieces) ? w.pieces.map(String) : [],
          materials: Array.isArray(w.materials) ? w.materials.map(String) : [],
          colors: Array.isArray(w.colors) ? w.colors.map(String) : [],
          textures: Array.isArray(w.textures) ? w.textures.map(String) : [],
          fitAndSilhouette: String(w.fitAndSilhouette ?? '').trim(),
          footwear: String(w.footwear ?? '').trim(),
          accessories: Array.isArray(w.accessories) ? w.accessories.map(String) : [],
          collarAndTattooVisibility: String(w.collarAndTattooVisibility ?? '').trim(),
          antiRepetitionAndRealismNote: String(w.antiRepetitionAndRealismNote ?? '').trim(),
        }))
      : [],
    theaterArchitecture: {
      venueTitle: String(rawTheater.venueTitle ?? '').trim(),
      architecturalConcept: String(rawTheater.architecturalConcept ?? '').trim(),
      stageDimensionsAndDepth: String(rawTheater.stageDimensionsAndDepth ?? '').trim(),
      prosceniumAndStageLip: String(rawTheater.prosceniumAndStageLip ?? '').trim(),
      horseshoeSeatingGeometry: String(rawTheater.horseshoeSeatingGeometry ?? '').trim(),
      balconyLevelsSpec: String(rawTheater.balconyLevelsSpec ?? '').trim(),
      verticalWoodPanelsSpec: String(rawTheater.verticalWoodPanelsSpec ?? '').trim(),
      stageFloorSpec: String(rawTheater.stageFloorSpec ?? '').trim(),
      lightingRigAndFixtures: String(rawTheater.lightingRigAndFixtures ?? '').trim(),
      aislesAndAccesses: String(rawTheater.aislesAndAccesses ?? '').trim(),
      spatialContinuityInvariants: Array.isArray(rawTheater.spatialContinuityInvariants)
        ? rawTheater.spatialContinuityInvariants.map(String)
        : [],
    },
    stageSpatialMap: {
      coordinateSystemDefinition: String(rawStage.coordinateSystemDefinition ?? '').trim(),
      audiencePovVsAnatomicalNote: String(rawStage.audiencePovVsAnatomicalNote ?? '').trim(),
      singerInitialPosition: (rawStage.singerInitialPosition ?? {
        subjectName: input.artistProfile.stageName,
        role: 'Cantor principal',
        instrument: 'Microfone vocal',
        xFromAudienceLeftToRight: '0.0 (centro)',
        yFromStageLipToBack: 'Frente',
        facingOrientation: 'Plateia',
        instrumentOrientation: null,
        relativeDistances: 'Centro frontal',
        movementAllowance: 'Livre na zona frontal',
      }) as VisualBibleP06Dossier['stageSpatialMap']['singerInitialPosition'],
      singerAllowedMovementZone: String(rawStage.singerAllowedMovementZone ?? '').trim(),
      musicianPositions: Array.isArray(rawStage.musicianPositions)
        ? (rawStage.musicianPositions as VisualBibleP06Dossier['stageSpatialMap']['musicianPositions'])
        : [],
      drumKitAndBacklinePosition: String(rawStage.drumKitAndBacklinePosition ?? '').trim(),
      microphonesAndMonitorsLayout: String(rawStage.microphonesAndMonitorsLayout ?? '').trim(),
      scenicPanelsAndLightingPositions: String(rawStage.scenicPanelsAndLightingPositions ?? '').trim(),
      stageToAudienceRelationship: String(rawStage.stageToAudienceRelationship ?? '').trim(),
    },
    cameraMap: {
      cinematographicLanguageSummary: String(rawCamera.cinematographicLanguageSummary ?? '').trim(),
      perspectives: Array.isArray(rawCamera.perspectives)
        ? (rawCamera.perspectives as VisualBibleP06Dossier['cameraMap']['perspectives'])
        : [],
      spatialAxisAndEyelineRules: Array.isArray(rawCamera.spatialAxisAndEyelineRules)
        ? rawCamera.spatialAxisAndEyelineRules.map(String)
        : [],
      anatomicalLateralityRules: Array.isArray(rawCamera.anatomicalLateralityRules)
        ? rawCamera.anatomicalLateralityRules.map(String)
        : [],
      lipSyncFramingAndMicClearanceRule: String(rawCamera.lipSyncFramingAndMicClearanceRule ?? '').trim(),
    },
    audiencePlan: {
      mandatoryPresenceRule: String(rawAudience.mandatoryPresenceRule ?? '').trim(),
      estimatedHeadcountRange: String(rawAudience.estimatedHeadcountRange ?? '').trim(),
      spatialDistribution: String(rawAudience.spatialDistribution ?? '').trim(),
      balconyOccupancy: String(rawAudience.balconyOccupancy ?? '').trim(),
      frontRowsAndAisles: String(rawAudience.frontRowsAndAisles ?? '').trim(),
      stageRelation: String(rawAudience.stageRelation ?? '').trim(),
      audienceLighting: String(rawAudience.audienceLighting ?? '').trim(),
      behaviorDuringSpokenSections: String(rawAudience.behaviorDuringSpokenSections ?? '').trim(),
      behaviorDuringChoruses: String(rawAudience.behaviorDuringChoruses ?? '').trim(),
      diversityAndAntiDuplicationRules: Array.isArray(rawAudience.diversityAndAntiDuplicationRules)
        ? rawAudience.diversityAndAntiDuplicationRules.map(String)
        : [],
      framingRequirementNote: String(rawAudience.framingRequirementNote ?? '').trim(),
      visualAudienceVsMasterAudioDistinction: String(
        rawAudience.visualAudienceVsMasterAudioDistinction ?? '',
      ).trim(),
    },
    microphoneAndInstruments: {
      singerMicrophone: {
        hasOfficialPhotoRegistered: (input.artistProfile.referenceMicrophones ?? []).length > 0,
        modelAndFinish: String(rawMic.modelAndFinish ?? '').trim(),
        handlingStyle: String(rawMic.handlingStyle ?? '').trim(),
        lipSyncClearanceRule: String(rawMic.lipSyncClearanceRule ?? '').trim(),
        consistencyRule: String(rawMic.consistencyRule ?? '').trim(),
      },
      officialBandInstruments: Array.isArray(rawMicInst.officialBandInstruments)
        ? (rawMicInst.officialBandInstruments as VisualBibleP06Dossier['microphoneAndInstruments']['officialBandInstruments'])
        : [],
      unattributedStyleTimbresRule: String(rawMicInst.unattributedStyleTimbresRule ?? '').trim(),
    },
    domesticContinuity: {
      deferredToEditor: true,
      blocksInitialPerformances: false,
      charactersSpec: String(rawDom.charactersSpec ?? '').trim(),
      residenceGeometry: String(rawDom.residenceGeometry ?? '').trim(),
      tableAndEmptyChairSpec: String(rawDom.tableAndEmptyChairSpec ?? '').trim(),
      cellphoneAndPropsSpec: String(rawDom.cellphoneAndPropsSpec ?? '').trim(),
      lightingAndPaletteContrast: String(rawDom.lightingAndPaletteContrast ?? '').trim(),
      permanentObjectsContinuity: Array.isArray(rawDom.permanentObjectsContinuity)
        ? rawDom.permanentObjectsContinuity.map(String)
        : [],
      emotionalProgressionAcrossActs: Array.isArray(rawDom.emotionalProgressionAcrossActs)
        ? rawDom.emotionalProgressionAcrossActs.map(String)
        : [],
      editorResolutionGuidance: String(rawDom.editorResolutionGuidance ?? '').trim(),
    },
    referenceStrategy: {
      permanentExistingCount: input.visualBundle.permanentExistingAssetsCount,
      permanentCanonicalSheetsCount: input.visualBundle.inspectedImages.length,
      indispensableInitialRefs,
      optionalRefs,
      deferredToEditorRefs,
      p08PerformanceFirstFramesContract: {
        performanceCount: perfIds.length,
        performanceIds: perfIds,
        distinctFromVisualBibleRefsNote:
          `Os ${perfIds.length} first-frames de performance pertencem exclusivamente à P08 e consomem as referências aprovadas desta P06 (Permanentes + Indispensáveis) como ingredientes — não são duplicados aqui.`,
      },
      ingredientHierarchyPolicyNote:
        'Para imagens individuais do cantor priorizar o CharacterSheet oficial completo; para cenas coletivas usar BandSheet + fichas dos integrantes presentes. Recortes faciais são reforço complementar, nunca substituto indiscriminado. Limite operacional do Google Flow respeitado por seleção hierárquica (jamais despejar todas as mídias do perfil).',
      generationAuthorizationPlan: {
        indispensableNewImagesCount: indispensableInitialRefs.length,
        optionalNewImagesCount: optionalRefs.length,
        deferredEditorialImagesCount: deferredToEditorRefs.length,
        plannedModel: input.plannedModel,
        flowModality: input.run.productionConfig?.flowModality ?? 'auto',
        estimatedCreditsPerImage: input.plannedUnitCredits,
        estimatedCreditsTotal: estTotal,
        creditsEstimateNote:
          estTotal === null
            ? 'Custo unitário exato depende da consulta viva ao FlowPilot no momento da autorização (nunca inventamos estimativa fixa de créditos).'
            : `Estimativa baseada no valor unitário confirmado (${input.plannedUnitCredits} créd./img × ${indispensableInitialRefs.length} indispensáveis).`,
        externalGenerationStarted: false,
        requiresExplicitOwnerAuthorization: true,
        visualBibleFullyValidated: indispensableInitialRefs.length === 0,
        validationStatusReason:
          indispensableInitialRefs.length > 0
            ? `Planejamento e inspeção visual concluídos; a Bíblia Visual só poderá ser declarada integralmente validada após autorização, geração e aprovação visual das ${indispensableInitialRefs.length} referência(s) nova(s) indispensável(is) no Google Flow.`
            : 'Nenhuma referência nova indispensável pendente.',
      },
    },
    continuityRules: Array.isArray(raw.continuityRules)
      ? raw.continuityRules.map(String)
      : [],
    provenance: {
      provider: input.provider,
      requestedModel: input.requestedModel,
      canonicalModel: input.canonicalModel,
      effort: input.effort,
      executedAt: nowIso,
      durationMs: input.durationMs,
      promptSha256: crypto.createHash('sha256').update(input.prompt).digest('hex'),
      rawResponseSha256: crypto.createHash('sha256').update(input.rawResponseText).digest('hex'),
      promptChars: input.prompt.length,
      rawResponseChars: input.rawResponseText.length,
      wasContextTruncated: input.prompt.length >= MAX_VISUAL_BIBLE_P06_PROMPT_CHARS,
      cacheKey: input.cacheKey,
      cacheHit: input.cacheHit,
      realVisionExecuted: input.realVisionExecuted,
      multimodalTransportUsed:
        input.multimodalTransportUsed ??
        AI_STUDIO_PROVIDER_CAPABILITIES[input.provider].multimodalTransport,
      inspectedImages: input.visualBundle.inspectedImages,
      rawAudioSent: false,
      webResearchExecuted: false,
      atlasHardcodedVenueOverrideRemoved: true,
      revisionsRequestedCount: input.revisionsRequestedCount,
      validationNotes: input.validationNotes,
      humanEditsCount: 0,
      lastEditedAt: null,
      humanInterventions: [],
      provenanceArtifactPath: input.artifactPath,
    },
    updatedAt: nowIso,
  }

  return { dossier, nodeSpecs }
}

/**
 * Aplica edição localizada à Bíblia Visual P06 e persiste v+1 preservando v1 original recuperável.
 */
export function applyAndPersistVisualBibleP06Edit(input: {
  current: VisualBibleP06Dossier
  patch: VisualBibleEditPatch
  workspaceRootDir?: string | null
  registeredBandMemberNames: string[]
  conceptText?: string
}): VisualBibleP06Dossier {
  const next = applyVisualBibleEditPatch(input.current, input.patch)
  const check = validateVisualBibleP06Dossier({
    dossier: next,
    registeredBandMemberNames: input.registeredBandMemberNames,
    conceptText: input.conceptText,
  })
  if (!check.valid) {
    const errs = check.issues
      .filter((i) => i.severity === 'error')
      .map((i) => `[${i.code}] ${i.message}`)
      .join(' | ')
    throw new Error(`VISUAL_BIBLE_EDIT_INVALID: A edição violou regras de continuidade (${errs}).`)
  }
  if (input.workspaceRootDir) {
    const resolvedRoot = path.resolve(input.workspaceRootDir)
    const existing = readPersistedVisualBibleArtifact(resolvedRoot)
    const prevHistory = Array.isArray(existing?.versionHistory) ? existing.versionHistory : []
    const hasCurr = prevHistory.some((v) => v.version === input.current.version)
    const nextHistory = hasCurr ? prevHistory : [...prevHistory, input.current]

    const snapName = `visual-bible-v${input.current.version}.json`
    const snapPath = path.join(resolvedRoot, '04_Referencias', snapName)
    if (!fs.existsSync(snapPath)) {
      writeAtomicJsonArtifact(resolvedRoot, '04_Referencias', snapName, {
        schemaVersion: VISUAL_BIBLE_P06_SCHEMA_VERSION,
        promptVersion: existing?.promptVersion ?? VISUAL_BIBLE_P06_PROMPT_VERSION,
        cacheKey: existing?.cacheKey ?? input.current.provenance.cacheKey,
        preservedAt: next.updatedAt,
        supersededByVersion: next.version,
        dossier: input.current,
      })
    }

    writePersistedVisualBibleArtifact(resolvedRoot, {
      schemaVersion: VISUAL_BIBLE_P06_SCHEMA_VERSION,
      promptVersion: existing?.promptVersion ?? VISUAL_BIBLE_P06_PROMPT_VERSION,
      cacheKey: existing?.cacheKey ?? next.provenance.cacheKey,
      createdAt: existing?.createdAt ?? next.provenance.executedAt,
      updatedAt: next.updatedAt,
      prompt: existing?.prompt ?? '',
      rawAiResponse: existing?.rawAiResponse ?? '',
      revisionPromptsAndResponses: existing?.revisionPromptsAndResponses ?? [],
      versionHistory: nextHistory,
      dossier: next,
    })
  }
  return next
}
