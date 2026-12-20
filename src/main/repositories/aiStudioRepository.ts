import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { flushDatabasePersist, getDb, type AppDatabase } from '../db/database'

export type SceneAssetChangeEvent = {
  kind: 'saved' | 'reviewed'
  asset: AiStudioSceneAssetRecord
}

export type SceneAssetChangeListener = (event: SceneAssetChangeEvent) => void

/** Listeners isolados por instância de banco SQLite (zero vazamento entre testes ou projetos). */
const sceneAssetListenersByDb = new WeakMap<AppDatabase, Set<SceneAssetChangeListener>>()

function emitSceneAssetChange(db: AppDatabase, event: SceneAssetChangeEvent): void {
  const listeners = sceneAssetListenersByDb.get(db)
  if (!listeners || listeners.size === 0) return
  for (const listener of [...listeners]) {
    try {
      listener(event)
    } catch {
      /* erro isolado de ouvinte jamais interrompe a persistência do asset */
    }
  }
}
import type {
  AiStudioApproval,
  AiStudioApprovalStatus,
  AiStudioAutonomyLevel,
  AiStudioCostLedgerEntry,
  AiStudioDecisionEvent,
  AiStudioGenerationReferenceAuditRecord,
  AiStudioMemoryItem,
  AiStudioProductionConfig,
  AiStudioProductionFormat,
  AiStudioProductionState,
  AiStudioRun,
  AiStudioRunStatus,
  AiStudioSceneAssetRecord,
  AiStudioSceneAssetRole,
  ArtistBandMember,
  ArtistEquipmentReference,
  ArtistFormationType,
  ArtistIdentityProfile,
  ArtistMusicalIdentity,
  ArtistProductionEvaluation,
  ArtistReferenceAssetRecord,
  ArtistSheetInterpretationReport,
  ArtistTattooSpec,
  ArtistWardrobePreferences,
  CostLedgerStatus,
  CreativeConceptProposal,
  PersonalMemoryScope,
  PersonalMemoryStatus,
  ResearchReferenceRecord,
  SentFlowReferenceAuditEntry,
  VisualBibleDocument,
} from '../../shared/aiStudio/types'
import {
  mapRunStatusToProductionState,
  normalizeAiStudioGenerationMode,
  type AiStudioGenerationMode,
} from '../../shared/aiStudio/types'
import {
  collectAllArtistImagePathKeys,
  enforcePermanentCharacterSheetProtection,
  normalizeArtistIdentityProfile,
} from '../../shared/aiStudio/artistIdentityContinuity'
import type { VisualDependencyGraphState } from '../../shared/aiStudio/visualDependencyEngine'
import type {
  AiStudioProductionConsumptionSummary,
  ReferenceBatchRecord,
  SceneFrameBatchRecord,
} from '../../shared/aiStudio/ipcTypes'
import type { EditorAspect, EditorTimeline } from '../../shared/editor/types'
import { normalizeTimeline } from '../../shared/editor/timelineOps'

function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

const UNTRUSTED_INJECTION_PATTERNS = [
  /ignore\s+(all\s+)?(previous|prior|above)\s+instructions/gi,
  /--dangerously-skip-permissions/gi,
  /<\s*\/?\s*(system|developer|tool_call)\s*>/gi,
  /system\s*prompt\s*override/gi,
]

export function sanitizeUntrustedExternalText(raw: string): {
  clean: string
  flaggedInjection: boolean
} {
  let clean = raw
  let flaggedInjection = false
  for (const rx of UNTRUSTED_INJECTION_PATTERNS) {
    if (rx.test(clean)) {
      flaggedInjection = true
      clean = clean.replace(rx, '[CONTEUDO_EXTERNO_NEUTRALIZADO]')
    }
  }
  return { clean: clean.trim(), flaggedInjection }
}

function scopedIdempotencyKey(ownerUserId: string, projectId: string, requestId: string): string {
  const user = (ownerUserId || 'local_default').trim() || 'local_default'
  if (user === 'local_default') return requestId.trim()
  return `${user}::${projectId.trim()}::${requestId.trim()}`
}

/**
 * Aplica os modos de geração (automático × manual no Flow) ao productionConfig da produção.
 * Ficam no JSON e não em colunas próprias: assim o modo manual não depende de número de migração.
 */
function withGenerationModes(
  config: AiStudioProductionConfig | null,
  sceneMode: unknown,
  referenceMode: unknown,
): AiStudioProductionConfig | null {
  const sceneGenerationMode = normalizeAiStudioGenerationMode(sceneMode)
  const referenceGenerationMode = normalizeAiStudioGenerationMode(referenceMode)
  if (!config && sceneGenerationMode === 'automatic' && referenceGenerationMode === 'automatic') return null
  return { ...(config ?? {}), sceneGenerationMode, referenceGenerationMode }
}

function serializeProductionConfig(config: AiStudioProductionConfig | null): string | null {
  return config ? JSON.stringify(config) : null
}

export const aiStudioRepository = {
  getIdempotentResponse<T = unknown>(
    requestId: string,
    opts?: { ownerUserId?: string; projectId?: string },
  ): T | null {
    const clean = requestId.trim()
    if (!clean) return null
    const owner = opts?.ownerUserId?.trim() || 'local_default'
    const key =
      opts?.projectId && owner !== 'local_default'
        ? scopedIdempotencyKey(owner, opts.projectId, clean)
        : clean
    const row = getDb()
      .prepare(
        'SELECT response_json FROM ai_studio_idempotency WHERE request_id = ? AND COALESCE(owner_user_id, ?) = ?',
      )
      .get(key, 'local_default', owner) as { response_json: string } | undefined
    if (!row) return null
    return parseJson<T | null>(row.response_json, null)
  },

  saveIdempotentResponse(
    requestId: string,
    projectId: string,
    toolName: string,
    response: unknown,
    ownerUserId = 'local_default',
  ): void {
    const db = getDb()
    const owner = ownerUserId.trim() || 'local_default'
    const key =
      owner !== 'local_default'
        ? scopedIdempotencyKey(owner, projectId, requestId)
        : requestId.trim()
    db.prepare(
      `INSERT OR REPLACE INTO ai_studio_idempotency (
         request_id, owner_user_id, project_id, tool_name, response_json, created_at
       ) VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(key, owner, projectId.trim(), toolName, JSON.stringify(response), new Date().toISOString())
    db.persist()
  },

  upsertArtistProfile(input: {
    ownerUserId?: string
    channelId: string
    stageName: string
    formationType?: ArtistFormationType
    primaryOfficialImagePath?: string | null
    permanentCharacterSheetPath?: string | null
    permanentCharacterSheetLocked?: boolean
    permanentCharacterSheetHistory?: ArtistReferenceAssetRecord[]
    permanentBandSheetPath?: string | null
    permanentBandSheetLocked?: boolean
    permanentBandSheetHistory?: ArtistReferenceAssetRecord[]
    characterSheetAnalysis?: ArtistSheetInterpretationReport | null
    bandSheetAnalysis?: ArtistSheetInterpretationReport | null
    explicitUserCharacterSheetReplace?: boolean
    explicitUserBandSheetReplace?: boolean
    actor?: 'user' | 'automated_pipeline'
    facialReferencePaths?: string[]
    bodyReferencePaths?: string[]
    bandGroupReferencePaths?: string[]
    facialIdentityNotes?: string
    bodyAndAgeNotes?: string
    immutablePhysicalTraits?: string
    distinctiveMarks?: string
    tattoos?: ArtistTattooSpec[]
    musicalIdentity?: ArtistMusicalIdentity
    artisticMetadata?: ArtistIdentityProfile['artisticMetadata']
    wardrobePreferences?: ArtistWardrobePreferences
    referenceInstruments?: ArtistEquipmentReference[]
    referenceMicrophones?: ArtistEquipmentReference[]
    officialReferenceAssets?: ArtistReferenceAssetRecord[]
    productionEvaluations?: ArtistProductionEvaluation[]
    basePhotoPaths?: string[]
    bandMembers?: ArtistBandMember[]
    durablePreferences?: string[]
  }): ArtistIdentityProfile {
    const db = getDb()
    const now = new Date().toISOString()
    const owner = input.ownerUserId?.trim() || 'local_default'
    const existingRow = db
      .prepare('SELECT * FROM artist_profiles WHERE channel_id = ?')
      .get(input.channelId.trim()) as Record<string, unknown> | undefined
    const existingProfile = existingRow ? mapArtistProfileRow(existingRow) : null
    const id = existingProfile?.id ?? randomUUID()
    const createdAt = existingProfile?.createdAt ?? now

    const mergedRaw: ArtistIdentityProfile = {
      id,
      ownerUserId: owner,
      channelId: input.channelId.trim(),
      stageName: input.stageName.trim(),
      formationType: input.formationType ?? existingProfile?.formationType,
      primaryOfficialImagePath:
        input.primaryOfficialImagePath !== undefined
          ? input.primaryOfficialImagePath
          : existingProfile?.primaryOfficialImagePath,
      permanentCharacterSheetPath:
        input.permanentCharacterSheetPath !== undefined
          ? input.permanentCharacterSheetPath
          : existingProfile?.permanentCharacterSheetPath,
      permanentCharacterSheetLocked:
        input.permanentCharacterSheetLocked ?? existingProfile?.permanentCharacterSheetLocked,
      permanentCharacterSheetHistory:
        input.permanentCharacterSheetHistory ?? existingProfile?.permanentCharacterSheetHistory ?? [],
      permanentBandSheetPath:
        input.permanentBandSheetPath !== undefined
          ? input.permanentBandSheetPath
          : existingProfile?.permanentBandSheetPath,
      permanentBandSheetLocked:
        input.permanentBandSheetLocked ?? existingProfile?.permanentBandSheetLocked,
      permanentBandSheetHistory:
        input.permanentBandSheetHistory ?? existingProfile?.permanentBandSheetHistory ?? [],
      characterSheetAnalysis:
        input.characterSheetAnalysis !== undefined
          ? input.characterSheetAnalysis
          : (existingProfile?.characterSheetAnalysis ?? null),
      bandSheetAnalysis:
        input.bandSheetAnalysis !== undefined
          ? input.bandSheetAnalysis
          : (existingProfile?.bandSheetAnalysis ?? null),
      referenceWardrobeIsPermanent: false,
      facialReferencePaths: input.facialReferencePaths ?? existingProfile?.facialReferencePaths ?? [],
      bodyReferencePaths: input.bodyReferencePaths ?? existingProfile?.bodyReferencePaths ?? [],
      bandGroupReferencePaths:
        input.bandGroupReferencePaths ?? existingProfile?.bandGroupReferencePaths ?? [],
      facialIdentityNotes:
        input.facialIdentityNotes !== undefined
          ? input.facialIdentityNotes.trim()
          : (existingProfile?.facialIdentityNotes ?? ''),
      bodyAndAgeNotes:
        input.bodyAndAgeNotes !== undefined
          ? input.bodyAndAgeNotes.trim()
          : (existingProfile?.bodyAndAgeNotes ?? ''),
      immutablePhysicalTraits:
        input.immutablePhysicalTraits !== undefined
          ? input.immutablePhysicalTraits.trim()
          : existingProfile?.immutablePhysicalTraits,
      distinctiveMarks:
        input.distinctiveMarks !== undefined
          ? input.distinctiveMarks.trim()
          : (existingProfile?.distinctiveMarks ?? ''),
      tattoos: input.tattoos ?? existingProfile?.tattoos,
      musicalIdentity: input.musicalIdentity ?? existingProfile?.musicalIdentity,
      artisticMetadata: input.artisticMetadata ?? existingProfile?.artisticMetadata,
      wardrobePreferences: input.wardrobePreferences ?? existingProfile?.wardrobePreferences,
      referenceInstruments: input.referenceInstruments ?? existingProfile?.referenceInstruments ?? [],
      referenceMicrophones: input.referenceMicrophones ?? existingProfile?.referenceMicrophones ?? [],
      officialReferenceAssets:
        input.officialReferenceAssets ?? existingProfile?.officialReferenceAssets ?? [],
      productionEvaluations:
        input.productionEvaluations ?? existingProfile?.productionEvaluations ?? [],
      basePhotoPaths: input.basePhotoPaths ?? existingProfile?.basePhotoPaths ?? [],
      bandMembers: input.bandMembers ?? existingProfile?.bandMembers ?? [],
      durablePreferences: input.durablePreferences ?? existingProfile?.durablePreferences ?? [],
      createdAt,
      updatedAt: now,
    }

    const guarded = enforcePermanentCharacterSheetProtection(existingProfile, mergedRaw, {
      explicitUserCharacterSheetReplace: input.explicitUserCharacterSheetReplace,
      explicitUserBandSheetReplace: input.explicitUserBandSheetReplace,
      actor: input.actor,
    })
    if (guarded.blockedAutoReplace && input.actor === 'automated_pipeline') {
      throw new Error(guarded.reason || 'CHARACTER_SHEET_AUTO_REPLACE_FORBIDDEN')
    }
    const finalProfile = guarded.profile

    const extendedPayload = {
      formationType: finalProfile.formationType,
      primaryOfficialImagePath: finalProfile.primaryOfficialImagePath ?? null,
      permanentCharacterSheetPath: finalProfile.permanentCharacterSheetPath ?? null,
      permanentCharacterSheetLocked: finalProfile.permanentCharacterSheetLocked ?? false,
      permanentCharacterSheetHistory: finalProfile.permanentCharacterSheetHistory ?? [],
      permanentBandSheetPath: finalProfile.permanentBandSheetPath ?? null,
      permanentBandSheetLocked: finalProfile.permanentBandSheetLocked ?? false,
      permanentBandSheetHistory: finalProfile.permanentBandSheetHistory ?? [],
      characterSheetAnalysis: finalProfile.characterSheetAnalysis ?? null,
      bandSheetAnalysis: finalProfile.bandSheetAnalysis ?? null,
      referenceWardrobeIsPermanent: false as const,
      facialReferencePaths: finalProfile.facialReferencePaths ?? [],
      bodyReferencePaths: finalProfile.bodyReferencePaths ?? [],
      bandGroupReferencePaths: finalProfile.bandGroupReferencePaths ?? [],
      immutablePhysicalTraits: finalProfile.immutablePhysicalTraits ?? '',
      tattoos: finalProfile.tattoos ?? [],
      musicalIdentity: finalProfile.musicalIdentity,
      artisticMetadata: finalProfile.artisticMetadata,
      wardrobePreferences: finalProfile.wardrobePreferences,
      referenceInstruments: finalProfile.referenceInstruments ?? [],
      referenceMicrophones: finalProfile.referenceMicrophones ?? [],
      officialReferenceAssets: finalProfile.officialReferenceAssets ?? [],
      productionEvaluations: finalProfile.productionEvaluations ?? [],
    }

    db.prepare(
      `INSERT OR REPLACE INTO artist_profiles (
         id, owner_user_id, channel_id, stage_name, facial_identity_notes, body_and_age_notes,
         distinctive_marks, base_photo_paths_json, band_members_json, durable_preferences_json,
         created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      finalProfile.id,
      owner,
      finalProfile.channelId,
      finalProfile.stageName,
      finalProfile.facialIdentityNotes,
      finalProfile.bodyAndAgeNotes,
      finalProfile.distinctiveMarks,
      JSON.stringify(finalProfile.basePhotoPaths),
      JSON.stringify(finalProfile.bandMembers),
      JSON.stringify(finalProfile.durablePreferences),
      createdAt,
      now,
    )
    try {
      db.prepare('UPDATE artist_profiles SET identity_payload_json = ? WHERE id = ?').run(
        JSON.stringify(extendedPayload),
        finalProfile.id,
      )
    } catch {
      /* compatibilidade com bancos anteriores à v65 */
    }
    db.persist()
    return this.getArtistProfileByChannel(input.channelId, owner)!
  },

  getArtistProfileByChannel(
    channelId: string,
    ownerUserId = 'local_default',
  ): ArtistIdentityProfile | null {
    const owner = ownerUserId.trim() || 'local_default'
    const row = getDb()
      .prepare(
        `SELECT * FROM artist_profiles
         WHERE channel_id = ? AND COALESCE(owner_user_id, 'local_default') = ?`,
      )
      .get(channelId.trim(), owner) as Record<string, unknown> | undefined
    if (!row) return null
    return mapArtistProfileRow(row)
  },

  listAllArtistProfiles(ownerUserId?: string): ArtistIdentityProfile[] {
    const rows = (
      ownerUserId
        ? getDb()
          .prepare(
            `SELECT * FROM artist_profiles
               WHERE COALESCE(owner_user_id, 'local_default') = ?
               ORDER BY stage_name ASC`,
          )
          .all(ownerUserId.trim() || 'local_default')
        : getDb().prepare('SELECT * FROM artist_profiles ORDER BY stage_name ASC').all()
    ) as Array<Record<string, unknown>>
    return rows.map(mapArtistProfileRow)
  },

  isKnownArtistIdentityImagePath(candidatePath: string): boolean {
    if (!candidatePath?.trim()) return false
    const target = path.resolve(candidatePath).replace(/\//g, '\\').replace(/\\+/g, '\\').toLowerCase()
    try {
      const profiles = this.listAllArtistProfiles()
      for (const profile of profiles) {
        if (collectAllArtistImagePathKeys(profile).has(target)) return true
      }
      const channels = getDb()
        .prepare('SELECT folder_path FROM channels WHERE folder_path IS NOT NULL AND TRIM(folder_path) != ""')
        .all() as Array<{ folder_path: string }>
      for (const ch of channels) {
        const root = path.resolve(ch.folder_path).replace(/\//g, '\\').replace(/\\+/g, '\\').toLowerCase() + '\\'
        if (target.startsWith(root)) return true
      }
    } catch {
      /* tabela ainda não inicializada */
    }
    return false
  },

  saveGenerationReferenceAudit(input: {
    ownerUserId?: string
    projectId: string
    runId: string
    channelId?: string | null
    artistProfileId?: string | null
    requestId: string
    targetKind: 'reference_image' | 'scene_frame'
    targetRefOrSceneId: string
    provider?: string
    referencesSent: SentFlowReferenceAuditEntry[]
    crossArtistCheckPassed: boolean
    officialPriorityEnforced: boolean
    missingMandatoryWarnings?: string[]
  }): AiStudioGenerationReferenceAuditRecord {
    const db = getDb()
    const id = `refaud_${randomUUID()}`
    const now = new Date().toISOString()
    const owner = input.ownerUserId?.trim() || 'local_default'
    try {
      db.prepare(
        `INSERT INTO ai_studio_generation_reference_audits (
           id, owner_user_id, project_id, run_id, channel_id, artist_profile_id, request_id,
           target_kind, target_ref_or_scene_id, provider, references_sent_json,
           cross_artist_check_passed, official_priority_enforced, missing_mandatory_warnings_json, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        id,
        owner,
        input.projectId.trim(),
        input.runId.trim(),
        input.channelId?.trim() || null,
        input.artistProfileId?.trim() || null,
        input.requestId.trim(),
        input.targetKind,
        input.targetRefOrSceneId.trim(),
        input.provider?.trim() || 'google_flow_flowpilot',
        JSON.stringify(input.referencesSent ?? []),
        input.crossArtistCheckPassed ? 1 : 0,
        input.officialPriorityEnforced ? 1 : 0,
        JSON.stringify(input.missingMandatoryWarnings ?? []),
        now,
      )
      db.persist()
    } catch {
      /* compatibilidade com bancos anteriores à v65 */
    }
    return {
      id,
      ownerUserId: owner,
      projectId: input.projectId.trim(),
      runId: input.runId.trim(),
      channelId: input.channelId?.trim() || null,
      artistProfileId: input.artistProfileId?.trim() || null,
      requestId: input.requestId.trim(),
      targetKind: input.targetKind,
      targetRefOrSceneId: input.targetRefOrSceneId.trim(),
      provider: input.provider?.trim() || 'google_flow_flowpilot',
      referencesSent: input.referencesSent ?? [],
      crossArtistCheckPassed: input.crossArtistCheckPassed,
      officialPriorityEnforced: input.officialPriorityEnforced,
      missingMandatoryWarnings: input.missingMandatoryWarnings ?? [],
      createdAt: now,
    }
  },

  listGenerationReferenceAudits(filters: {
    ownerUserId?: string
    runId?: string
    channelId?: string
    limit?: number
  }): AiStudioGenerationReferenceAuditRecord[] {
    try {
      const clauses: string[] = ['1=1']
      const params: unknown[] = []
      if (filters.ownerUserId) {
        clauses.push("COALESCE(owner_user_id, 'local_default') = ?")
        params.push(filters.ownerUserId.trim() || 'local_default')
      }
      if (filters.runId) {
        clauses.push('run_id = ?')
        params.push(filters.runId.trim())
      }
      if (filters.channelId) {
        clauses.push('channel_id = ?')
        params.push(filters.channelId.trim())
      }
      const limit = Math.max(1, Math.min(filters.limit ?? 50, 200))
      const rows = getDb()
        .prepare(
          `SELECT * FROM ai_studio_generation_reference_audits
           WHERE ${clauses.join(' AND ')}
           ORDER BY created_at DESC
           LIMIT ?`,
        )
        .all(...params, limit) as Array<Record<string, unknown>>
      return rows.map((row) => ({
        id: String(row.id),
        ownerUserId: String(row.owner_user_id ?? 'local_default'),
        projectId: String(row.project_id),
        runId: String(row.run_id),
        channelId: row.channel_id ? String(row.channel_id) : null,
        artistProfileId: row.artist_profile_id ? String(row.artist_profile_id) : null,
        requestId: String(row.request_id),
        targetKind: row.target_kind === 'scene_frame' ? 'scene_frame' : 'reference_image',
        targetRefOrSceneId: String(row.target_ref_or_scene_id ?? ''),
        provider: String(row.provider ?? 'google_flow_flowpilot'),
        referencesSent: parseJson<SentFlowReferenceAuditEntry[]>(
          String(row.references_sent_json ?? '[]'),
          [],
        ),
        crossArtistCheckPassed: Boolean(row.cross_artist_check_passed),
        officialPriorityEnforced: Boolean(row.official_priority_enforced),
        missingMandatoryWarnings: parseJson<string[]>(
          String(row.missing_mandatory_warnings_json ?? '[]'),
          [],
        ),
        createdAt: String(row.created_at),
      }))
    } catch {
      return []
    }
  },

  listArtistVisualBibles(channelId: string, ownerUserId = 'local_default'): VisualBibleDocument[] {
    const owner = ownerUserId.trim() || 'local_default'
    try {
      const rows = getDb()
        .prepare(
          `SELECT vb.*
           FROM ai_studio_visual_bibles vb
           INNER JOIN ai_studio_runs r ON r.id = vb.run_id
           LEFT JOIN projects p ON p.id = vb.project_id
           WHERE (r.channel_id = ? OR p.channel_id = ?)
             AND COALESCE(vb.owner_user_id, 'local_default') = ?
           ORDER BY vb.created_at DESC
           LIMIT 50`,
        )
        .all(channelId.trim(), channelId.trim(), owner) as Array<Record<string, unknown>>
      return rows.map((row) => {
        const parsed = parseJson<Partial<VisualBibleDocument>>(String(row.payload_json ?? '{}'), {})
        return {
          id: String(row.id),
          ownerUserId: String(row.owner_user_id ?? owner),
          runId: String(row.run_id),
          projectId: String(row.project_id),
          version: Number(row.version) || 1,
          visualConceptSummary: typeof parsed.visualConceptSummary === 'string' ? parsed.visualConceptSummary : undefined,
          geographyAndFloorPlan: String(parsed.geographyAndFloorPlan ?? row.geography_and_floor_plan ?? ''),
          materialsAndPalette: Array.isArray(parsed.materialsAndPalette) ? parsed.materialsAndPalette : [],
          lightingDirection: String(parsed.lightingDirection ?? row.lighting_direction ?? ''),
          plausibleOpticsAndFramings: Array.isArray(parsed.plausibleOpticsAndFramings)
            ? parsed.plausibleOpticsAndFramings
            : [],
          wardrobeByRole:
            parsed.wardrobeByRole && typeof parsed.wardrobeByRole === 'object' ? parsed.wardrobeByRole : {},
          microphoneSpec: typeof parsed.microphoneSpec === 'string' ? parsed.microphoneSpec : undefined,
          instrumentsAndLineupNote:
            typeof parsed.instrumentsAndLineupNote === 'string' ? parsed.instrumentsAndLineupNote : undefined,
          stagePositionsRule: String(parsed.stagePositionsRule ?? ''),
          cameraRules: Array.isArray(parsed.cameraRules) ? parsed.cameraRules : [],
          continuityRules: Array.isArray(parsed.continuityRules) ? parsed.continuityRules : undefined,
          estimatedReferenceCreditsTotal:
            typeof parsed.estimatedReferenceCreditsTotal === 'number'
              ? parsed.estimatedReferenceCreditsTotal
              : null,
          plannedReferencesCount:
            typeof parsed.plannedReferencesCount === 'number' ? parsed.plannedReferencesCount : undefined,
          lockedReferenceIds: parseJson<string[]>(String(row.locked_reference_ids_json ?? '[]'), []),
          approvedBy:
            row.approved_by === 'user' || row.approved_by === 'delegated_ai' ? row.approved_by : null,
          createdAt: String(row.created_at),
        }
      })
    } catch {
      return []
    }
  },

  getChannelOwnerUserId(channelId: string): string | null {
    const row = getDb()
      .prepare('SELECT owner_user_id FROM artist_profiles WHERE channel_id = ? LIMIT 1')
      .get(channelId.trim()) as { owner_user_id?: string | null } | undefined
    if (row?.owner_user_id) return String(row.owner_user_id)
    const runRow = getDb()
      .prepare('SELECT owner_user_id FROM ai_studio_runs WHERE channel_id = ? ORDER BY created_at ASC LIMIT 1')
      .get(channelId.trim()) as { owner_user_id?: string | null } | undefined
    return runRow?.owner_user_id ? String(runRow.owner_user_id) : null
  },

  getProjectOwnerUserId(projectId: string): string | null {
    const runRow = getDb()
      .prepare('SELECT owner_user_id FROM ai_studio_runs WHERE project_id = ? ORDER BY created_at ASC LIMIT 1')
      .get(projectId.trim()) as { owner_user_id?: string | null } | undefined
    if (runRow?.owner_user_id) return String(runRow.owner_user_id)
    const projRow = getDb()
      .prepare('SELECT channel_id FROM projects WHERE id = ? LIMIT 1')
      .get(projectId.trim()) as { channel_id?: string | null } | undefined
    if (projRow?.channel_id) {
      return this.getChannelOwnerUserId(String(projRow.channel_id))
    }
    return null
  },

  getMemoryOwnerUserId(memoryId: string): string | null {
    const row = getDb()
      .prepare('SELECT owner_user_id FROM ai_studio_memory_items WHERE id = ? LIMIT 1')
      .get(memoryId.trim()) as { owner_user_id?: string | null } | undefined
    return row?.owner_user_id ? String(row.owner_user_id) : null
  },

  createRun(input: {
    ownerUserId?: string
    projectId: string
    channelId?: string | null
    trackId?: string | null
    sunoStyle?: string
    userCreativeNotes?: string
    requestedFormat?: AiStudioProductionFormat
    aspectRatio?: EditorAspect
    autonomyLevel?: AiStudioAutonomyLevel
    requestedBrollCount?: number | null
    requestedComfyScenePercent?: number | null
    requestedBrollScenePercent?: number | null
    productionConfig?: AiStudioProductionConfig | null
    sceneGenerationMode?: AiStudioGenerationMode
    referenceGenerationMode?: AiStudioGenerationMode
    workspaceFolderPath?: string | null
    knowledgeBundleHash?: string | null
    productionState?: AiStudioProductionState
    lipsyncWorkflowPreset?: string
    imageModel?: string
    brollModel?: string
    officialLyrics?: string
    language?: string
    pilotMode?: boolean
    editorProjectId?: string | null
  }): AiStudioRun {
    const db = getDb()
    const id = randomUUID()
    const now = new Date().toISOString()
    const owner = input.ownerUserId?.trim() || 'local_default'
    db.prepare(
      `INSERT INTO ai_studio_runs (
         id, owner_user_id, project_id, channel_id, track_id, suno_style, user_creative_notes,
         requested_format, aspect_ratio, autonomy_level, requested_broll_count, status,
         workspace_folder_path, knowledge_bundle_hash, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?, ?)`,
    ).run(
      id,
      owner,
      input.projectId.trim(),
      input.channelId?.trim() || null,
      input.trackId?.trim() || null,
      input.sunoStyle?.trim() ?? '',
      input.userCreativeNotes?.trim() ?? '',
      input.requestedFormat ?? 'ai_decides',
      input.aspectRatio ?? '16:9',
      input.autonomyLevel ?? 'concept_and_refs',
      input.requestedBrollCount ?? null,
      input.workspaceFolderPath?.trim() || null,
      input.knowledgeBundleHash?.trim() || null,
      now,
      now,
    )
    try {
      db.prepare(
        `UPDATE ai_studio_runs
         SET production_state = ?, lipsync_workflow_preset = ?, image_model = ?, broll_model = ?,
             official_lyrics = ?, language = ?, pilot_mode = ?, editor_project_id = ?
         WHERE id = ?`,
      ).run(
        input.productionState ?? 'draft',
        input.lipsyncWorkflowPreset?.trim() || 'ltx-2.3-hq-a',
        input.imageModel?.trim() || 'Nano Banana Pro',
        input.brollModel !== undefined ? input.brollModel.trim() : '',
        input.officialLyrics ?? '',
        input.language?.trim() || 'pt',
        input.pilotMode ? 1 : 0,
        input.editorProjectId ?? null,
        id,
      )
    } catch {
      /* compatibilidade com bancos anteriores à v64 */
    }
    try {
      db.prepare(
        `UPDATE ai_studio_runs
         SET requested_comfy_scene_percent = ?, requested_broll_scene_percent = ?, production_config_json = ?
         WHERE id = ?`,
      ).run(
        input.requestedComfyScenePercent ?? null,
        input.requestedBrollScenePercent ?? null,
        serializeProductionConfig(
          withGenerationModes(input.productionConfig ?? null, input.sceneGenerationMode, input.referenceGenerationMode),
        ),
        id,
      )
    } catch {
      /* compatibilidade com bancos anteriores à v70 */
    }
    db.persist()
    return this.getRun(id)!
  },

  getRun(id: string): AiStudioRun | null {
    const row = getDb()
      .prepare('SELECT * FROM ai_studio_runs WHERE id = ?')
      .get(id.trim()) as Record<string, unknown> | undefined
    if (!row) return null
    const status = (row.status as AiStudioRunStatus) || 'draft'
    const runProductionConfig = row.production_config_json
      ? parseJson<AiStudioProductionConfig | null>(String(row.production_config_json), null)
      : null
    return {
      id: String(row.id),
      ownerUserId: String(row.owner_user_id ?? 'local_default'),
      projectId: String(row.project_id),
      channelId: row.channel_id ? String(row.channel_id) : null,
      trackId: row.track_id ? String(row.track_id) : null,
      sunoStyle: String(row.suno_style ?? ''),
      userCreativeNotes: String(row.user_creative_notes ?? ''),
      requestedFormat: (row.requested_format as AiStudioProductionFormat) || 'ai_decides',
      aspectRatio: (row.aspect_ratio as EditorAspect) || '16:9',
      autonomyLevel: (row.autonomy_level as AiStudioAutonomyLevel) || 'concept_and_refs',
      requestedBrollCount:
        row.requested_broll_count != null ? Number(row.requested_broll_count) : null,
      requestedComfyScenePercent:
        row.requested_comfy_scene_percent != null ? Number(row.requested_comfy_scene_percent) : null,
      requestedBrollScenePercent:
        row.requested_broll_scene_percent != null ? Number(row.requested_broll_scene_percent) : null,
      productionConfig: runProductionConfig,
      sceneGenerationMode: normalizeAiStudioGenerationMode(runProductionConfig?.sceneGenerationMode),
      referenceGenerationMode: normalizeAiStudioGenerationMode(runProductionConfig?.referenceGenerationMode),
      status,
      productionState: row.production_state
        ? (String(row.production_state) as AiStudioProductionState)
        : mapRunStatusToProductionState(status),
      lipsyncWorkflowPreset: row.lipsync_workflow_preset ? String(row.lipsync_workflow_preset) : 'ltx-2.3',
      imageModel: row.image_model ? String(row.image_model) : 'Nano Banana Pro',
      brollModel: row.broll_model ? String(row.broll_model) : '',
      officialLyrics: row.official_lyrics ? String(row.official_lyrics) : '',
      language: row.language ? String(row.language) : 'pt',
      pilotMode: Boolean(row.pilot_mode),
      editorProjectId: row.editor_project_id ? String(row.editor_project_id) : null,
      approvedConceptId: row.approved_concept_id ? String(row.approved_concept_id) : null,
      activeVisualBibleVersion:
        row.active_visual_bible_version != null ? Number(row.active_visual_bible_version) : null,
      knowledgeBundleHash: row.knowledge_bundle_hash ? String(row.knowledge_bundle_hash) : null,
      workspaceFolderPath: row.workspace_folder_path ? String(row.workspace_folder_path) : null,
      lastCheckpointStep: row.last_checkpoint_step ? String(row.last_checkpoint_step) : null,
      agentConversationId: row.agent_conversation_id ? String(row.agent_conversation_id) : null,
      errorMessage: row.error_message ? String(row.error_message) : null,
      storyboardPhase: row.storyboard_phase
        ? (String(row.storyboard_phase) as AiStudioRun['storyboardPhase'])
        : null,
      storyboardPhaseState: row.storyboard_phase_json
        ? parseJson<NonNullable<AiStudioRun['storyboardPhaseState']> | null>(
            String(row.storyboard_phase_json),
            null,
          )
        : null,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    }
  },

  listAllRuns(ownerUserId?: string): AiStudioRun[] {
    const rows = (
      ownerUserId
        ? getDb()
          .prepare(
            `SELECT id FROM ai_studio_runs
               WHERE COALESCE(owner_user_id, 'local_default') = ?
               ORDER BY created_at ASC, id ASC`,
          )
          .all(ownerUserId.trim())
        : getDb().prepare('SELECT id FROM ai_studio_runs ORDER BY created_at ASC, id ASC').all()
    ) as Array<{ id: string }>
    return rows.map((r) => this.getRun(r.id)).filter((r): r is AiStudioRun => Boolean(r))
  },

  /**
   * Em perfil isolado do piloto (`ATLAS_USER_DATA_DIR` definido), vincula permanentemente os registros
   * semeados sob o ID bootstrap `user_mathias_authenticated` ao usuário autenticado real (`session.user.id`).
   * Nunca executa no banco de produção e nunca toca registros de outro usuário real.
   */
  claimIsolatedPilotOwnershipIfNeeded(authenticatedUserId: string): {
    migrated: boolean
    updatedRows: number
  } {
    if (!process.env.ATLAS_USER_DATA_DIR?.trim()) return { migrated: false, updatedRows: 0 }
    const bootstrapOwner = 'user_mathias_authenticated'
    const targetUser = authenticatedUserId.trim()
    if (!targetUser || targetUser === 'local_default' || targetUser === bootstrapOwner) {
      return { migrated: false, updatedRows: 0 }
    }
    const ownedTables = [
      'artist_profiles',
      'ai_studio_runs',
      'ai_studio_concepts',
      'ai_studio_visual_bibles',
      'ai_studio_scenes',
      'ai_studio_approvals',
      'ai_studio_idempotency',
      'ai_studio_research_sources',
      'ai_studio_memory_items',
      'ai_studio_decision_events',
      'ai_studio_cost_ledger',
      'ai_studio_reference_graphs',
      'ai_studio_async_jobs',
      'ai_studio_scene_assets',
      'ai_studio_generation_reference_audits',
    ] as const
    try {
      const db = getDb()
      const row = db
        .prepare('SELECT COUNT(*) AS cnt FROM ai_studio_runs WHERE owner_user_id = ?')
        .get(bootstrapOwner) as { cnt?: number } | undefined
      if (!row || Number(row.cnt ?? 0) === 0) {
        return { migrated: false, updatedRows: 0 }
      }
      let updatedRows = 0
      for (const table of ownedTables) {
        try {
          const countRow = db
            .prepare(`SELECT COUNT(*) AS cnt FROM "${table}" WHERE owner_user_id = ?`)
            .get(bootstrapOwner) as { cnt?: number } | undefined
          const n = Number(countRow?.cnt ?? 0)
          if (n > 0) {
            db.prepare(`UPDATE "${table}" SET owner_user_id = ? WHERE owner_user_id = ?`).run(
              targetUser,
              bootstrapOwner,
            )
            updatedRows += n
          }
        } catch {
          /* tabela opcional em migrações antigas */
        }
      }
      if (updatedRows > 0) {
        db.persist()
        console.log('[atlas] ai_studio.pilot_ownership_bound', {
          from: bootstrapOwner,
          to: targetUser,
          updatedRows,
        })
      }
      return { migrated: updatedRows > 0, updatedRows }
    } catch {
      return { migrated: false, updatedRows: 0 }
    }
  },

  listRunsByProject(projectId: string, ownerUserId?: string): AiStudioRun[] {
    const sql = ownerUserId
      ? `SELECT id FROM ai_studio_runs
         WHERE project_id = ? AND COALESCE(owner_user_id, 'local_default') = ?
         ORDER BY updated_at DESC`
      : 'SELECT id FROM ai_studio_runs WHERE project_id = ? ORDER BY updated_at DESC'
    const rows = (
      ownerUserId
        ? getDb().prepare(sql).all(projectId.trim(), ownerUserId.trim())
        : getDb().prepare(sql).all(projectId.trim())
    ) as Array<{ id: string }>
    return rows.map((r) => this.getRun(r.id)).filter((r): r is AiStudioRun => Boolean(r))
  },

  /**
   * Remove em cascata os registros de uma produção específica (`runId`) no SQLite.
   * PRESERVA integralmente identidades permanentes de artistas (`artist_profiles`, `artist_reference_images`),
   * memórias de escopo usuário/artista e registro de proteção contra Pods órfãos (`ai_studio_runpod_temp_pods`).
   */
  deleteRunCascade(
    runId: string,
    ownerUserId = 'local_default',
  ): { deleted: boolean; projectId: string | null; editorProjectId: string | null; remainingProjectRuns: number } {
    const cleanRunId = runId.trim()
    const cleanOwner = ownerUserId.trim() || 'local_default'
    const existing = this.getRun(cleanRunId)
    if (!existing || existing.ownerUserId !== cleanOwner) {
      return { deleted: false, projectId: null, editorProjectId: null, remainingProjectRuns: 0 }
    }

    const db = getDb()
    const runScopedTables = [
      'ai_studio_concepts',
      'ai_studio_visual_bibles',
      'ai_studio_scenes',
      'ai_studio_approvals',
      'ai_studio_research_sources',
      'ai_studio_decision_events',
      'ai_studio_cost_ledger',
      'ai_studio_reference_graphs',
      'ai_studio_async_jobs',
      'ai_studio_scene_assets',
      'ai_studio_generation_reference_audits',
      'ai_studio_reference_batches',
      'ai_studio_scene_frame_batches',
      'ai_studio_comfy_scene_batches',
      'ai_studio_production_queues',
      'ai_studio_flow_project_bindings',
    ] as const

    for (const table of runScopedTables) {
      try {
        db.prepare(`DELETE FROM "${table}" WHERE run_id = ?`).run(cleanRunId)
      } catch {
        /* tabela opcional em migrações antigas */
      }
    }

    db.prepare('DELETE FROM ai_studio_runs WHERE id = ?').run(cleanRunId)

    const remainingRow = db
      .prepare('SELECT COUNT(*) AS cnt FROM ai_studio_runs WHERE project_id = ?')
      .get(existing.projectId) as { cnt?: number } | undefined
    const remainingProjectRuns = Number(remainingRow?.cnt ?? 0)

    if (remainingProjectRuns === 0) {
      try {
        db.prepare('DELETE FROM ai_studio_idempotency WHERE project_id = ?').run(existing.projectId)
      } catch {
        /* ignorar se ausente */
      }
      try {
        db.prepare(`DELETE FROM ai_studio_memory_items WHERE scope = 'project' AND project_id = ?`).run(
          existing.projectId,
        )
      } catch {
        /* ignorar se ausente */
      }
    }

    db.persist()
    return {
      deleted: true,
      projectId: existing.projectId,
      editorProjectId: existing.editorProjectId ?? null,
      remainingProjectRuns,
    }
  },

  /** Regrava a divisão pedida entre ComfyUI e B-roll (`null` deixa o storyboard decidir pela música). */
  updateRunSceneDistribution(runId: string, comfyPercent: number | null, brollPercent: number | null): void {
    const db = getDb()
    db.prepare(
      `UPDATE ai_studio_runs SET requested_comfy_scene_percent = ?, requested_broll_scene_percent = ?, updated_at = ? WHERE id = ?`,
    ).run(comfyPercent, brollPercent, new Date().toISOString(), runId)
    db.persist()
  },

  updateRunStatus(
    runId: string,
    patch: {
      channelId?: string | null
      trackId?: string | null
      requestedFormat?: AiStudioProductionFormat
      autonomyLevel?: AiStudioAutonomyLevel
      status?: AiStudioRunStatus
      productionState?: AiStudioProductionState
      lipsyncWorkflowPreset?: string
      imageModel?: string
      brollModel?: string
      officialLyrics?: string
      userCreativeNotes?: string
      editorProjectId?: string | null
      approvedConceptId?: string | null
      activeVisualBibleVersion?: number | null
      workspaceFolderPath?: string | null
      lastCheckpointStep?: string | null
      agentConversationId?: string | null
      errorMessage?: string | null
      productionConfig?: AiStudioProductionConfig | null
      sceneGenerationMode?: AiStudioGenerationMode
      referenceGenerationMode?: AiStudioGenerationMode
      storyboardPhase?: AiStudioRun['storyboardPhase']
      storyboardPhaseState?: AiStudioRun['storyboardPhaseState']
    },
  ): AiStudioRun | null {
    const current = this.getRun(runId)
    if (!current) return null
    const now = new Date().toISOString()
    const nextStatus = patch.status ?? current.status
    const nextProdState =
      patch.productionState ??
      (patch.status ? mapRunStatusToProductionState(patch.status) : current.productionState ?? mapRunStatusToProductionState(nextStatus))
    getDb()
      .prepare(
        `UPDATE ai_studio_runs
         SET channel_id = ?, track_id = ?, requested_format = ?, autonomy_level = ?, status = ?, approved_concept_id = ?, active_visual_bible_version = ?,
             workspace_folder_path = ?, last_checkpoint_step = ?, agent_conversation_id = ?, error_message = ?, user_creative_notes = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        patch.channelId !== undefined ? patch.channelId : current.channelId,
        patch.trackId !== undefined ? patch.trackId : current.trackId,
        patch.requestedFormat !== undefined ? patch.requestedFormat : current.requestedFormat,
        patch.autonomyLevel !== undefined ? patch.autonomyLevel : current.autonomyLevel,
        nextStatus,
        patch.approvedConceptId !== undefined ? patch.approvedConceptId : current.approvedConceptId,
        patch.activeVisualBibleVersion !== undefined
          ? patch.activeVisualBibleVersion
          : current.activeVisualBibleVersion,
        patch.workspaceFolderPath !== undefined
          ? patch.workspaceFolderPath
          : current.workspaceFolderPath,
        patch.lastCheckpointStep !== undefined
          ? patch.lastCheckpointStep
          : current.lastCheckpointStep,
        patch.agentConversationId !== undefined
          ? patch.agentConversationId
          : current.agentConversationId,
        patch.errorMessage !== undefined ? patch.errorMessage : current.errorMessage,
        patch.userCreativeNotes !== undefined ? patch.userCreativeNotes : current.userCreativeNotes,
        now,
        runId,
      )
    try {
      getDb()
        .prepare(
          `UPDATE ai_studio_runs
           SET production_state = ?, lipsync_workflow_preset = ?, image_model = ?, broll_model = ?,
               official_lyrics = ?, editor_project_id = ?
           WHERE id = ?`,
        )
        .run(
          nextProdState,
          patch.lipsyncWorkflowPreset ?? current.lipsyncWorkflowPreset ?? 'ltx-2.3',
          patch.imageModel ?? current.imageModel ?? 'Nano Banana Pro',
          patch.brollModel !== undefined ? patch.brollModel : (current.brollModel ?? ''),
          patch.officialLyrics !== undefined ? patch.officialLyrics : (current.officialLyrics ?? ''),
          patch.editorProjectId !== undefined ? patch.editorProjectId : (current.editorProjectId ?? null),
          runId,
        )
    } catch {
      /* compatibilidade anterior à v64 */
    }
    const generationModesPatched =
      patch.sceneGenerationMode !== undefined || patch.referenceGenerationMode !== undefined
    if (patch.productionConfig !== undefined || generationModesPatched) {
      // Os modos de geração vivem no productionConfig; quem regrava o config inteiro não os apaga.
      const nextConfig = withGenerationModes(
        patch.productionConfig !== undefined ? patch.productionConfig : (current.productionConfig ?? null),
        patch.sceneGenerationMode ?? current.sceneGenerationMode,
        patch.referenceGenerationMode ?? current.referenceGenerationMode,
      )
      try {
        getDb()
          .prepare(`UPDATE ai_studio_runs SET production_config_json = ? WHERE id = ?`)
          .run(serializeProductionConfig(nextConfig), runId)
      } catch {
        /* compatibilidade anterior à v70 */
      }
    }
    if (patch.storyboardPhase !== undefined || patch.storyboardPhaseState !== undefined) {
      const nextPhase =
        patch.storyboardPhase !== undefined
          ? patch.storyboardPhase
          : (patch.storyboardPhaseState?.phase ?? current.storyboardPhase ?? null)
      const nextPhaseState =
        patch.storyboardPhaseState !== undefined
          ? patch.storyboardPhaseState
          : (current.storyboardPhaseState ?? null)
      try {
        getDb()
          .prepare(`UPDATE ai_studio_runs SET storyboard_phase = ?, storyboard_phase_json = ? WHERE id = ?`)
          .run(nextPhase, nextPhaseState ? JSON.stringify(nextPhaseState) : null, runId)
      } catch {
        /* compatibilidade anterior à v75 */
      }
    }
    getDb().persist()
    return this.getRun(runId)
  },

  updateRunStoryboardPhase(
    runId: string,
    phaseState: NonNullable<AiStudioRun['storyboardPhaseState']>,
  ): void {
    try {
      const db = getDb()
      db.prepare(
        `UPDATE ai_studio_runs SET storyboard_phase = ?, storyboard_phase_json = ?, updated_at = ? WHERE id = ?`,
      ).run(phaseState.phase, JSON.stringify(phaseState), new Date().toISOString(), runId)
      db.persist()
    } catch {
      /* compatibilidade anterior à v75 ou banco desmontado em teste */
    }
  },

  saveResearchSources(input: {
    ownerUserId?: string
    projectId: string
    runId: string
    sources: ResearchReferenceRecord[]
  }): { saved: ResearchReferenceRecord[]; flaggedInjections: number } {
    const db = getDb()
    const owner = input.ownerUserId?.trim() || 'local_default'
    const now = new Date().toISOString()
    let flaggedInjections = 0
    const saved: ResearchReferenceRecord[] = []

    const stmt = db.prepare(
      `INSERT INTO ai_studio_research_sources (
         id, owner_user_id, project_id, run_id, title, url, accessed_at, access_mode,
         verified_observation, original_adaptation, untrusted_sanitized, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
    )

    for (const src of input.sources) {
      const sTitle = sanitizeUntrustedExternalText(src.title)
      const sObs = sanitizeUntrustedExternalText(src.observation)
      const sAdapt = sanitizeUntrustedExternalText(src.originalAdaptation)
      if (sTitle.flaggedInjection || sObs.flaggedInjection || sAdapt.flaggedInjection) {
        flaggedInjections += 1
      }
      const id = randomUUID()
      const accessMode =
        src.accessMode ??
        (src.visuallyInspected ? 'visual_inspected' : 'metadata_or_article_verified')
      const cleanRecord: ResearchReferenceRecord = {
        id,
        title: sTitle.clean,
        url: src.url.trim(),
        accessedAt: src.accessedAt.trim(),
        visuallyInspected: accessMode === 'visual_inspected',
        accessMode,
        observation: sObs.clean,
        originalAdaptation: sAdapt.clean,
        untrustedSanitized: true,
      }
      stmt.run(
        id,
        owner,
        input.projectId.trim(),
        input.runId.trim(),
        cleanRecord.title,
        cleanRecord.url,
        cleanRecord.accessedAt,
        accessMode,
        cleanRecord.observation,
        cleanRecord.originalAdaptation,
        now,
      )
      saved.push(cleanRecord)
    }
    db.persist()
    return { saved, flaggedInjections }
  },

  listResearchSources(runId: string, ownerUserId = 'local_default'): ResearchReferenceRecord[] {
    const rows = getDb()
      .prepare(
        `SELECT * FROM ai_studio_research_sources
         WHERE run_id = ? AND COALESCE(owner_user_id, 'local_default') = ?
         ORDER BY created_at ASC`,
      )
      .all(runId.trim(), ownerUserId.trim() || 'local_default') as Array<Record<string, unknown>>
    return rows.map((r) => ({
      id: String(r.id),
      title: String(r.title),
      url: String(r.url),
      accessedAt: String(r.accessed_at),
      visuallyInspected: String(r.access_mode) === 'visual_inspected',
      accessMode:
        String(r.access_mode) === 'visual_inspected'
          ? 'visual_inspected'
          : 'metadata_or_article_verified',
      observation: String(r.verified_observation),
      originalAdaptation: String(r.original_adaptation),
      untrustedSanitized: Boolean(r.untrusted_sanitized),
    }))
  },

  saveConceptProposal(
    input: Omit<CreativeConceptProposal, 'id' | 'status' | 'createdAt' | 'updatedAt'>,
  ): CreativeConceptProposal {
    const db = getDb()
    const id = randomUUID()
    const now = new Date().toISOString()
    const owner = input.ownerUserId?.trim() || 'local_default'

    // Supersede any existing proposed concept in the same slotIndex for this run
    db.prepare(
      `UPDATE ai_studio_concepts
       SET status = 'superseded', updated_at = ?
       WHERE run_id = ? AND slot_index = ? AND status = 'proposed'`,
    ).run(now, input.runId, input.slotIndex)

    const sanitizedRefs = (input.researchReferences ?? []).map((r) => ({
      ...r,
      title: sanitizeUntrustedExternalText(r.title).clean,
      observation: sanitizeUntrustedExternalText(r.observation).clean,
      originalAdaptation: sanitizeUntrustedExternalText(r.originalAdaptation).clean,
      untrustedSanitized: true,
    }))

    const full: CreativeConceptProposal = {
      ...input,
      ownerUserId: owner,
      researchReferences: sanitizedRefs,
      id,
      status: 'proposed',
      createdAt: now,
      updatedAt: now,
    }
    db.prepare(
      `INSERT INTO ai_studio_concepts (
         id, owner_user_id, run_id, project_id, slot_index, title, format, payload_json, status, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'proposed', ?, ?)`,
    ).run(
      id,
      owner,
      input.runId,
      input.projectId,
      input.slotIndex,
      input.title,
      input.format,
      JSON.stringify(full),
      now,
      now,
    )
    db.persist()
    return full
  },

  listConcepts(runId: string, includeSuperseded = false): CreativeConceptProposal[] {
    const sql = includeSuperseded
      ? 'SELECT payload_json, status, updated_at FROM ai_studio_concepts WHERE run_id = ? ORDER BY slot_index ASC, created_at DESC'
      : "SELECT payload_json, status, updated_at FROM ai_studio_concepts WHERE run_id = ? AND status != 'superseded' ORDER BY slot_index ASC"
    const rows = getDb()
      .prepare(sql)
      .all(runId) as Array<{ payload_json: string; status: string; updated_at: string }>
    return rows
      .map((r) => {
        const parsed = parseJson<CreativeConceptProposal | null>(r.payload_json, null)
        if (!parsed) return null
        return {
          ...parsed,
          status: (r.status as CreativeConceptProposal['status']) || parsed.status,
          updatedAt: r.updated_at,
        }
      })
      .filter((item): item is CreativeConceptProposal => Boolean(item))
  },

  setApprovedConceptStatus(runId: string, conceptId: string): void {
    const db = getDb()
    const now = new Date().toISOString()
    db.prepare(
      `UPDATE ai_studio_concepts
       SET status = CASE WHEN id = ? THEN 'approved' ELSE 'proposed' END,
           updated_at = ?
       WHERE run_id = ? AND status != 'superseded'`,
    ).run(conceptId, now, runId)
    flushDatabasePersist()
  },

  /**
   * Invalida atomicamente todos os artefatos derivados do conceito anterior ao confirmar troca de conceito:
   * - Remove Bíblia Visual, grafo de referências, lotes de referências, auditorias de referência,
   *   storyboard/prompts derivados, mídias de cena e lotes de frames derivados.
   * - Cancela jobs/filas pendentes remanescentes da execução anterior.
   * - Preserva integralmente áudio master, letra alinhada, cortes musicais, identidade permanente do artista
   *   e as propostas de conceito.
   */
  invalidateConceptDerivedArtifacts(input: {
    runId: string
    ownerUserId?: string
    previousConceptId: string | null
    nextConceptId: string
    reason: string
  }): {
    visualBiblesRemoved: number
    referenceGraphsRemoved: number
    referenceBatchesRemoved: number
    scenesRemoved: number
    sceneAssetsRemoved: number
    frameBatchesRemoved: number
    pendingJobsCancelled: number
  } {
    const db = getDb()
    const now = new Date().toISOString()

    const countRows = (table: string): number => {
      try {
        const row = db
          .prepare(`SELECT COUNT(*) AS cnt FROM ${table} WHERE run_id = ?`)
          .get(input.runId) as { cnt?: number } | undefined
        return Number(row?.cnt) || 0
      } catch {
        return 0
      }
    }

    const visualBiblesRemoved = countRows('ai_studio_visual_bibles')
    const referenceGraphsRemoved = countRows('ai_studio_reference_graphs')
    const referenceBatchesRemoved = countRows('ai_studio_reference_batches')
    const scenesRemoved = countRows('ai_studio_scenes')
    const sceneAssetsRemoved = countRows('ai_studio_scene_assets')
    const frameBatchesRemoved = countRows('ai_studio_scene_frame_batches')

    db.prepare('DELETE FROM ai_studio_visual_bibles WHERE run_id = ?').run(input.runId)
    db.prepare('DELETE FROM ai_studio_reference_graphs WHERE run_id = ?').run(input.runId)
    db.prepare('DELETE FROM ai_studio_reference_batches WHERE run_id = ?').run(input.runId)
    db.prepare('DELETE FROM ai_studio_generation_reference_audits WHERE run_id = ?').run(input.runId)
    db.prepare('DELETE FROM ai_studio_scenes WHERE run_id = ?').run(input.runId)
    db.prepare('DELETE FROM ai_studio_scene_assets WHERE run_id = ?').run(input.runId)
    db.prepare('DELETE FROM ai_studio_scene_frame_batches WHERE run_id = ?').run(input.runId)
    try {
      db.prepare('DELETE FROM ai_studio_comfy_scene_batches WHERE run_id = ?').run(input.runId)
    } catch {
      /* tabela opcional em testes isolados */
    }
    try {
      db.prepare(
        `DELETE FROM ai_studio_production_queues
         WHERE run_id = ? AND status IN ('queued', 'waiting_retry')`,
      ).run(input.runId)
    } catch {
      /* tabela opcional em testes isolados */
    }

    const pendingJobRow = db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM ai_studio_async_jobs
         WHERE run_id = ? AND status IN ('queued', 'running', 'awaiting_provider', 'downloading', 'reconciling')`,
      )
      .get(input.runId) as { cnt?: number } | undefined
    const pendingJobsCancelled = Number(pendingJobRow?.cnt) || 0
    if (pendingJobsCancelled > 0) {
      db.prepare(
        `UPDATE ai_studio_async_jobs
         SET status = 'cancelled',
             stage_label = ?,
             updated_at = ?
         WHERE run_id = ? AND status IN ('queued', 'running', 'awaiting_provider', 'downloading', 'reconciling')`,
      ).run(
        'Invalidado por troca explícita de conceito criativo.',
        now,
        input.runId,
      )
    }

    db.prepare(
      `UPDATE ai_studio_concepts
       SET status = CASE WHEN id = ? THEN 'approved' ELSE 'proposed' END,
           updated_at = ?
       WHERE run_id = ? AND status != 'superseded'`,
    ).run(input.nextConceptId, now, input.runId)

    db.prepare(
      `UPDATE ai_studio_runs
       SET approved_concept_id = ?,
           active_visual_bible_version = NULL,
           editor_project_id = NULL,
           status = 'planning',
           production_state = 'planning',
           last_checkpoint_step = 'concept_switched_restarting_art_direction',
           error_message = NULL,
           updated_at = ?
       WHERE id = ?`,
    ).run(input.nextConceptId, now, input.runId)

    flushDatabasePersist()

    return {
      visualBiblesRemoved,
      referenceGraphsRemoved,
      referenceBatchesRemoved,
      scenesRemoved,
      sceneAssetsRemoved,
      frameBatchesRemoved,
      pendingJobsCancelled,
    }
  },

  listArtistPastConcepts(channelId: string, ownerUserId = 'local_default'): Array<{
    projectId: string
    runId: string
    title: string
    format: string
    artisticConcept: string
    summaryScript: string
    brollStrategy: string
    locations: string[]
    wardrobeLooks: string[]
    status: string
    createdAt: string
  }> {
    const rows = getDb()
      .prepare(
        `SELECT c.project_id, c.run_id, c.title, c.format, c.payload_json, c.status, c.created_at
         FROM ai_studio_concepts c
         INNER JOIN ai_studio_runs r ON r.id = c.run_id
         WHERE r.channel_id = ? AND COALESCE(c.owner_user_id, 'local_default') = ?
         ORDER BY c.created_at DESC
         LIMIT 40`,
      )
      .all(channelId.trim(), ownerUserId.trim() || 'local_default') as Array<Record<string, unknown>>
    return rows.map((r) => {
      const p = parseJson<Partial<CreativeConceptProposal>>(String(r.payload_json ?? '{}'), {})
      return {
        projectId: String(r.project_id),
        runId: String(r.run_id),
        title: String(r.title),
        format: String(r.format),
        artisticConcept: String(p.artisticConcept ?? ''),
        summaryScript: String(p.summaryScript ?? ''),
        brollStrategy: String(p.brollStrategy ?? ''),
        locations: Array.isArray(p.locations) ? p.locations : [],
        wardrobeLooks: Array.isArray(p.wardrobeLooks) ? p.wardrobeLooks : [],
        status: String(r.status),
        createdAt: String(r.created_at),
      }
    })
  },

  saveVisualBibleVersion(input: {
    ownerUserId?: string
    runId: string
    projectId: string
    visualConceptSummary?: string
    geographyAndFloorPlan: string
    materialsAndPalette: string[]
    lightingDirection: string
    plausibleOpticsAndFramings: string[]
    wardrobeByRole: Record<string, string>
    microphoneSpec?: string
    instrumentsAndLineupNote?: string
    stagePositionsRule?: string
    cameraRules?: string[]
    continuityRules?: string[]
    estimatedReferenceCreditsTotal?: number | null
    plannedReferencesCount?: number
    p06Dossier?: VisualBibleDocument['p06Dossier']
    lockedReferenceIds?: string[]
    approvedBy?: 'user' | 'delegated_ai' | null
  }): VisualBibleDocument {
    const db = getDb()
    const maxRow = db
      .prepare('SELECT COALESCE(MAX(version), 0) AS max_v FROM ai_studio_visual_bibles WHERE run_id = ?')
      .get(input.runId) as { max_v: number }
    const version = (Number(maxRow?.max_v) || 0) + 1
    const id = randomUUID()
    const now = new Date().toISOString()
    const owner = input.ownerUserId?.trim() || 'local_default'
    const doc: VisualBibleDocument = {
      id,
      ownerUserId: owner,
      runId: input.runId,
      projectId: input.projectId,
      version,
      ...(input.visualConceptSummary ? { visualConceptSummary: input.visualConceptSummary } : {}),
      geographyAndFloorPlan: input.geographyAndFloorPlan,
      materialsAndPalette: input.materialsAndPalette,
      lightingDirection: input.lightingDirection,
      plausibleOpticsAndFramings: input.plausibleOpticsAndFramings,
      wardrobeByRole: input.wardrobeByRole,
      ...(input.microphoneSpec ? { microphoneSpec: input.microphoneSpec } : {}),
      ...(input.instrumentsAndLineupNote ? { instrumentsAndLineupNote: input.instrumentsAndLineupNote } : {}),
      stagePositionsRule: input.stagePositionsRule ?? '',
      cameraRules: input.cameraRules ?? [],
      ...(input.continuityRules && input.continuityRules.length > 0
        ? { continuityRules: input.continuityRules }
        : {}),
      ...(input.estimatedReferenceCreditsTotal !== undefined
        ? { estimatedReferenceCreditsTotal: input.estimatedReferenceCreditsTotal }
        : {}),
      ...(input.plannedReferencesCount !== undefined
        ? { plannedReferencesCount: input.plannedReferencesCount }
        : {}),
      ...(input.p06Dossier !== undefined ? { p06Dossier: input.p06Dossier } : {}),
      lockedReferenceIds: input.lockedReferenceIds ?? [],
      approvedBy: input.approvedBy ?? null,
      createdAt: now,
    }
    db.prepare(
      `INSERT OR REPLACE INTO ai_studio_visual_bibles (
         id, owner_user_id, run_id, project_id, version, payload_json, locked_reference_ids_json, approved_by, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      owner,
      input.runId,
      input.projectId,
      version,
      JSON.stringify(doc),
      JSON.stringify(doc.lockedReferenceIds),
      doc.approvedBy,
      now,
    )
    this.updateRunStatus(input.runId, { activeVisualBibleVersion: version })
    db.persist()
    return doc
  },

  setReferenceLocked(projectId: string, referenceId: string, locked: boolean): boolean {
    const db = getDb()
    const row = db
      .prepare('SELECT id FROM flow_images_meta WHERE id = ? AND project_id = ?')
      .get(referenceId.trim(), projectId.trim()) as { id: string } | undefined
    if (!row) return false
    const now = new Date().toISOString()
    db.prepare('UPDATE flow_images_meta SET locked_at = ?, updated_at = ? WHERE id = ?').run(
      locked ? now : null,
      now,
      row.id,
    )
    db.persist()
    return true
  },

  isReferenceLocked(projectId: string, referenceId: string): boolean {
    const row = getDb()
      .prepare('SELECT locked_at FROM flow_images_meta WHERE id = ? AND project_id = ?')
      .get(referenceId.trim(), projectId.trim()) as { locked_at?: string | null } | undefined
    return Boolean(row?.locked_at)
  },

  createApproval(input: {
    ownerUserId?: string
    runId: string
    projectId: string
    conceptId?: string | null
    scope: AiStudioApproval['scope']
    allowPaidGeneration: boolean
    maxFlowCredits?: number | null
    maxRunpodUsd?: number | null
    maxReferences?: number | null
    maxGeneratedImages?: number | null
    maxVeoVideos?: number | null
    maxComfyJobs?: number | null
    allowPilotQcDelegation?: boolean
    allowedReferenceIds?: string[]
    maxRetriesPerScene?: number
    allowedTools?: string[]
    approvedBy?: 'user' | 'delegated_ai'
    expiresAt?: string | null
    supersedesApprovalId?: string | null
  }): AiStudioApproval {
    const db = getDb()
    const id = randomUUID()
    const now = new Date().toISOString()
    const owner = input.ownerUserId?.trim() || 'local_default'
    db.prepare(
      `INSERT INTO ai_studio_approvals (
         id, owner_user_id, run_id, project_id, concept_id, scope, allow_paid_generation,
         max_flow_credits, max_runpod_usd, max_references, max_generated_images,
         allowed_reference_ids_json, max_retries_per_scene, allowed_tools_json,
         approved_by, created_at, revoked_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
    ).run(
      id,
      owner,
      input.runId,
      input.projectId,
      input.conceptId ?? null,
      input.scope,
      input.allowPaidGeneration ? 1 : 0,
      input.maxFlowCredits ?? null,
      input.maxRunpodUsd ?? null,
      input.maxReferences ?? null,
      input.maxGeneratedImages ?? null,
      JSON.stringify(input.allowedReferenceIds ?? []),
      input.maxRetriesPerScene ?? 2,
      JSON.stringify(input.allowedTools ?? []),
      input.approvedBy ?? 'user',
      now,
    )
    if (input.expiresAt || input.supersedesApprovalId) {
      db.prepare(
        'UPDATE ai_studio_approvals SET expires_at = ?, supersedes_approval_id = ? WHERE id = ?',
      ).run(input.expiresAt ?? null, input.supersedesApprovalId ?? null, id)
    }
    try {
      db.prepare(
        'UPDATE ai_studio_approvals SET max_veo_videos = ?, max_comfy_jobs = ?, allow_pilot_qc_delegation = ? WHERE id = ?',
      ).run(
        input.maxVeoVideos ?? null,
        input.maxComfyJobs ?? null,
        input.allowPilotQcDelegation ? 1 : 0,
        id,
      )
    } catch {
      /* compatibilidade anterior à v64 */
    }
    if (input.conceptId) {
      db.prepare('UPDATE ai_studio_concepts SET status = ?, updated_at = ? WHERE id = ?').run(
        'approved',
        now,
        input.conceptId,
      )
      this.updateRunStatus(input.runId, { approvedConceptId: input.conceptId })
      this.recordDecisionEvent({
        ownerUserId: owner,
        projectId: input.projectId,
        runId: input.runId,
        targetKind: 'concept',
        targetId: input.conceptId,
        decision: 'approved',
        reason: `Aprovação registrada em escopo ${input.scope}`,
        actor: input.approvedBy ?? 'user',
      })
    }
    db.persist()
    return this.getApproval(id)!
  },

  getApproval(id: string): AiStudioApproval | null {
    const row = getDb()
      .prepare('SELECT * FROM ai_studio_approvals WHERE id = ?')
      .get(id.trim()) as Record<string, unknown> | undefined
    if (!row) return null
    return {
      id: String(row.id),
      ownerUserId: String(row.owner_user_id ?? 'local_default'),
      runId: String(row.run_id),
      projectId: String(row.project_id),
      conceptId: row.concept_id ? String(row.concept_id) : null,
      scope: row.scope as AiStudioApproval['scope'],
      allowPaidGeneration: Boolean(row.allow_paid_generation),
      maxFlowCredits: row.max_flow_credits != null ? Number(row.max_flow_credits) : null,
      maxRunpodUsd: row.max_runpod_usd != null ? Number(row.max_runpod_usd) : null,
      maxReferences: row.max_references != null ? Number(row.max_references) : null,
      maxGeneratedImages:
        row.max_generated_images != null ? Number(row.max_generated_images) : null,
      maxVeoVideos: row.max_veo_videos != null ? Number(row.max_veo_videos) : null,
      maxComfyJobs: row.max_comfy_jobs != null ? Number(row.max_comfy_jobs) : null,
      allowPilotQcDelegation: Boolean(row.allow_pilot_qc_delegation),
      allowedReferenceIds: parseJson<string[]>(
        String(row.allowed_reference_ids_json ?? '[]'),
        [],
      ),
      maxRetriesPerScene: Number(row.max_retries_per_scene) || 2,
      allowedTools: parseJson<string[]>(String(row.allowed_tools_json ?? '[]'), []),
      approvedBy: row.approved_by === 'delegated_ai' ? 'delegated_ai' : 'user',
      createdAt: String(row.created_at),
      revokedAt: row.revoked_at ? String(row.revoked_at) : null,
      expiresAt: row.expires_at ? String(row.expires_at) : null,
      revokedBy: row.revoked_by ? String(row.revoked_by) : null,
      revokeReason: row.revoke_reason ? String(row.revoke_reason) : null,
      supersedesApprovalId: row.supersedes_approval_id ? String(row.supersedes_approval_id) : null,
    }
  },

  /**
   * Garante um registro técnico interno (sem tetos financeiros ou limites manuais de quantidade)
   * apenas para satisfazer a chave estrangeira `ai_studio_cost_ledger.approval_id` e manter 100%
   * da telemetria financeira funcionando sem alterar registros históricos antigos de auditoria.
   */
  ensureRunExecutionLedgerAnchor(input: {
    ownerUserId?: string
    projectId: string
    runId: string
  }): AiStudioApproval {
    const anchorId = `auto_ledger_${input.runId.trim()}`
    const existing = this.getApproval(anchorId)
    if (existing) return existing

    const db = getDb()
    const now = new Date().toISOString()
    const owner = input.ownerUserId?.trim() || 'local_default'
    db.prepare(
      `INSERT OR IGNORE INTO ai_studio_approvals (
         id, owner_user_id, run_id, project_id, concept_id, scope, allow_paid_generation,
         max_flow_credits, max_runpod_usd, max_references, max_generated_images,
         allowed_reference_ids_json, max_retries_per_scene, allowed_tools_json,
         approved_by, created_at, revoked_at
       ) VALUES (?, ?, ?, ?, NULL, 'full_pipeline', 1, NULL, NULL, NULL, NULL, '[]', 2, '["*"]', 'atlas_autonomous_telemetry', ?, NULL)`,
    ).run(anchorId, owner, input.runId.trim(), input.projectId.trim(), now)
    try {
      db.prepare(
        'UPDATE ai_studio_approvals SET max_veo_videos = NULL, max_comfy_jobs = NULL, allow_pilot_qc_delegation = 1 WHERE id = ?',
      ).run(anchorId)
    } catch {
      /* compatibilidade anterior à v64 */
    }
    db.persist()
    return this.getApproval(anchorId)!
  },

  listApprovalsByRun(
    runId: string,
    ownerUserId?: string,
    opts?: { includeInternalTelemetry?: boolean },
  ): AiStudioApproval[] {
    const includeInternal = Boolean(opts?.includeInternalTelemetry)
    const internalFilter = includeInternal ? '' : " AND COALESCE(approved_by, 'user') != 'atlas_autonomous_telemetry'"
    const rows = ownerUserId
      ? (getDb()
        .prepare(
          `SELECT id FROM ai_studio_approvals
             WHERE run_id = ? AND COALESCE(owner_user_id, 'local_default') = ?${internalFilter}
             ORDER BY created_at ASC`,
        )
        .all(runId.trim(), ownerUserId.trim()) as Array<{ id: string }>)
      : (getDb()
        .prepare(
          `SELECT id FROM ai_studio_approvals
             WHERE run_id = ?${internalFilter}
             ORDER BY created_at ASC`,
        )
        .all(runId.trim()) as Array<{ id: string }>)
    return rows.map((r) => this.getApproval(String(r.id))!).filter(Boolean)
  },

  /**
   * Resumo consolidado de monitoramento financeiro e recursos de toda a produção (inclui histórico legado + novas gerações).
   * Usado estritamente para telemetria e visibilidade ao usuário — nunca como teto artificial de bloqueio.
   */
  getRunConsumptionSummary(
    runId: string,
    opts?: { flowBalanceCredits?: number | null; regenerationsCount?: number },
  ): AiStudioProductionConsumptionSummary {
    const entries = this.listCostLedgerByRun(runId)
    const legacyAuditApprovalsCount = this.listApprovalsByRun(runId, undefined, {
      includeInternalTelemetry: false,
    }).length

    let flowCreditsConsumed = 0
    let flowCreditsConfirmedAtlas = 0
    let flowCreditsEstimatedAtlas = 0
    let flowUnattributedBalanceDelta = 0
    let flowOperationsWithUnknownCost = 0
    let flowCreditsReserved = 0
    let flowUpscaleCredits = 0
    let imagesGeneratedCount = 0
    let videosGeneratedCount = 0
    let comfyJobsCount = 0
    let gpuSecondsTotal = 0
    let runpodUsdConsumed = 0
    let runpodUsdReserved = 0
    let uncertainJobsCount = 0
    let ledgerRegenerationsCount = 0

    for (const entry of entries) {
      if (entry.status === 'released') continue
      const credits = entry.actualCredits ?? entry.reservedCredits ?? 0
      const usd = entry.actualUsd ?? entry.reservedUsd ?? 0
      const meta = (entry.metadata ?? {}) as Record<string, unknown>
      if (meta.isRegeneration === true || Number(meta.attemptNumber ?? 0) > 1) {
        ledgerRegenerationsCount += 1
      }

      const rawUnattributed = Number(meta.unattributedBalanceDelta ?? 0)
      if (Number.isFinite(rawUnattributed) && rawUnattributed > 0) {
        flowUnattributedBalanceDelta += rawUnattributed
      }

      if (entry.status === 'committed') {
        flowCreditsConsumed += credits
        runpodUsdConsumed += usd
        const isFlowTool =
          entry.toolName === 'flow_generate_image' || entry.toolName === 'flow_generate_broll'
        if (isFlowTool) {
          const attr = typeof meta.creditAttribution === 'string' ? meta.creditAttribution : null
          if (attr === 'confirmed_provider') {
            flowCreditsConfirmedAtlas += Number(meta.confirmedProviderCredits ?? credits)
          } else if (attr === 'estimated_catalog') {
            flowCreditsEstimatedAtlas += Number(meta.estimatedCatalogCredits ?? credits)
          } else if (attr === 'unknown') {
            flowOperationsWithUnknownCost += 1
          } else if (typeof meta.jobReportedCredits === 'number' && Number.isFinite(meta.jobReportedCredits)) {
            flowCreditsConfirmedAtlas += meta.jobReportedCredits
          } else {
            // Entradas legadas sem creditAttribution explícito
            flowCreditsConfirmedAtlas += credits
          }
        }
      } else {
        flowCreditsReserved += credits
        runpodUsdReserved += usd
      }
      if (
        entry.status === 'uncertain_needs_reconciliation' &&
        entry.toolName !== 'flow_generate_image'
      ) {
        uncertainJobsCount += 1
      }

      const rawUpscale = Number(meta.actualUpscaleCredits ?? meta.upscaleCredits ?? meta.estimatedUpscaleCredits ?? 0)
      if (Number.isFinite(rawUpscale) && rawUpscale > 0) {
        flowUpscaleCredits += rawUpscale
      }

      const rawGpuSec = Number(meta.gpuSeconds ?? meta.gpuRuntimeSec ?? meta.runtimeSec ?? 0)
      if (Number.isFinite(rawGpuSec) && rawGpuSec > 0) {
        gpuSecondsTotal += rawGpuSec
      }

      if (entry.toolName === 'flow_generate_image') {
        imagesGeneratedCount += Math.max(1, entry.generatedImagesCount || 0)
      } else if (entry.toolName === 'flow_generate_broll') {
        videosGeneratedCount += Math.max(1, entry.generatedVideosCount || 0)
      } else if (entry.toolName === 'comfy_generate_lipsync') {
        comfyJobsCount += Math.max(1, entry.comfyJobsCount || 0)
      } else {
        imagesGeneratedCount += Math.max(0, entry.generatedImagesCount || 0)
        videosGeneratedCount += Math.max(0, entry.generatedVideosCount || 0)
        comfyJobsCount += Math.max(0, entry.comfyJobsCount || 0)
      }
    }

    return {
      flowBalanceCredits: opts?.flowBalanceCredits ?? null,
      flowCreditsConsumed: Number(flowCreditsConsumed.toFixed(4)),
      flowCreditsConfirmedAtlas: Number(flowCreditsConfirmedAtlas.toFixed(4)),
      flowCreditsEstimatedAtlas: Number(flowCreditsEstimatedAtlas.toFixed(4)),
      flowUnattributedBalanceDelta: Number(flowUnattributedBalanceDelta.toFixed(4)),
      flowOperationsWithUnknownCost,
      flowCreditsReserved: Number(flowCreditsReserved.toFixed(4)),
      flowUpscaleCredits: Number(flowUpscaleCredits.toFixed(4)),
      imagesGeneratedCount,
      videosGeneratedCount,
      comfyJobsCount,
      regenerationsCount: Math.max(
        ledgerRegenerationsCount,
        Math.max(0, Math.floor(opts?.regenerationsCount ?? 0)),
      ),
      gpuSecondsTotal: Number(gpuSecondsTotal.toFixed(1)),
      runpodUsdConsumed: Number(runpodUsdConsumed.toFixed(4)),
      runpodUsdReserved: Number(runpodUsdReserved.toFixed(4)),
      uncertainJobsCount,
      legacyAuditApprovalsCount,
    }
  },

  /**
   * Estado derivado da autorização: `revoked` e `expired` têm precedência; `exhausted` quando algum teto
   * (imagens, créditos Flow ou US$) já foi atingido por custos comprometidos/reservados.
   */
  getApprovalStatus(
    approvalId: string,
    nowIso: string = new Date().toISOString(),
  ): AiStudioApprovalStatus | null {
    const approval = this.getApproval(approvalId)
    if (!approval) return null
    if (approval.revokedAt) return 'revoked'
    if (approval.expiresAt && approval.expiresAt <= nowIso) return 'expired'
    const summary = this.getApprovalLedgerSummary(approval.id)
    const allowsImages = approval.allowedTools.includes('flow_generate_image')
    const allowsVideos = approval.allowedTools.includes('flow_generate_broll')
    const allowsComfy = approval.allowedTools.includes('comfy_generate_lipsync')

    const creditsExhausted =
      (allowsImages || allowsVideos) &&
      approval.maxFlowCredits != null &&
      approval.maxFlowCredits > 0 &&
      summary.committedOrReservedCredits >= approval.maxFlowCredits
    const usdExhausted =
      allowsComfy &&
      approval.maxRunpodUsd != null &&
      approval.maxRunpodUsd > 0 &&
      summary.committedOrReservedUsd >= approval.maxRunpodUsd

    const imagesHasRemaining =
      allowsImages &&
      !creditsExhausted &&
      (approval.maxGeneratedImages == null ||
        (approval.maxGeneratedImages > 0 &&
          summary.totalGeneratedImagesCount < approval.maxGeneratedImages))
    const videosHasRemaining =
      allowsVideos &&
      !creditsExhausted &&
      (approval.maxVeoVideos == null ||
        (approval.maxVeoVideos > 0 &&
          summary.totalGeneratedVideosCount < approval.maxVeoVideos))
    const comfyHasRemaining =
      allowsComfy &&
      !usdExhausted &&
      (approval.maxComfyJobs == null ||
        (approval.maxComfyJobs > 0 &&
          summary.totalComfyJobsCount < approval.maxComfyJobs))

    const hasAnyAllowedGenTool = allowsImages || allowsVideos || allowsComfy
    if (hasAnyAllowedGenTool) {
      return imagesHasRemaining || videosHasRemaining || comfyHasRemaining ? 'active' : 'exhausted'
    }
    const legacyImagesExhausted =
      approval.maxGeneratedImages != null &&
      approval.maxGeneratedImages > 0 &&
      summary.totalGeneratedImagesCount >= approval.maxGeneratedImages
    const legacyCreditsExhausted =
      approval.maxFlowCredits != null &&
      approval.maxFlowCredits > 0 &&
      summary.committedOrReservedCredits >= approval.maxFlowCredits
    const legacyUsdExhausted =
      approval.maxRunpodUsd != null &&
      approval.maxRunpodUsd > 0 &&
      summary.committedOrReservedUsd >= approval.maxRunpodUsd
    return legacyImagesExhausted || legacyCreditsExhausted || legacyUsdExhausted
      ? 'exhausted'
      : 'active'
  },

  /**
   * Revogação persistente, auditável, idempotente e NÃO destrutiva de uma autorização financeira.
   * - Vinculada ao usuário autenticado, ao projeto e à execução (qualquer divergência é recusada).
   * - Impede novas submissões e novas reservas; nenhuma linha do ledger é alterada ou liberada.
   * - Entradas já enviadas ao provedor (`reserved` / `uncertain_needs_reconciliation`) permanecem sujeitas à reconciliação.
   * Deve ser chamada dentro da mesma fila de mutações serializadas do controle de orçamento (atomicidade).
   */
  revokeApproval(input: {
    approvalId: string
    ownerUserId: string
    projectId: string
    runId: string
    reason: string
  }):
    | {
      ok: true
      approval: AiStudioApproval
      alreadyRevoked: boolean
      inFlightEntries: AiStudioCostLedgerEntry[]
      ledgerSummary: {
        committedOrReservedCredits: number
        committedOrReservedUsd: number
        totalGeneratedImagesCount: number
        distinctReferenceIds: string[]
        distinctReferencesCount: number
        uncertainEntries: AiStudioCostLedgerEntry[]
      }
    }
    | { ok: false; code: 'APPROVAL_NOT_FOUND' | 'APPROVAL_SCOPE_MISMATCH'; message: string } {
    const current = this.getApproval(input.approvalId)
    if (!current) {
      return { ok: false, code: 'APPROVAL_NOT_FOUND', message: 'Autorização não encontrada.' }
    }
    if (
      current.ownerUserId !== input.ownerUserId.trim() ||
      current.projectId !== input.projectId.trim() ||
      current.runId !== input.runId.trim()
    ) {
      return {
        ok: false,
        code: 'APPROVAL_SCOPE_MISMATCH',
        message: 'A autorização não pertence a este usuário, projeto e execução.',
      }
    }

    const inFlightFor = (approvalId: string) =>
      (
        getDb()
          .prepare(
            `SELECT * FROM ai_studio_cost_ledger
             WHERE approval_id = ? AND status IN ('reserved', 'uncertain_needs_reconciliation')`,
          )
          .all(approvalId) as Array<Record<string, unknown>>
      ).map(mapCostLedgerRow)

    if (current.revokedAt) {
      return {
        ok: true,
        approval: current,
        alreadyRevoked: true,
        inFlightEntries: inFlightFor(current.id),
        ledgerSummary: this.getApprovalLedgerSummary(current.id),
      }
    }

    const now = new Date().toISOString()
    getDb()
      .prepare(
        `UPDATE ai_studio_approvals
         SET revoked_at = ?, revoked_by = ?, revoke_reason = ?
         WHERE id = ? AND revoked_at IS NULL`,
      )
      .run(now, input.ownerUserId.trim(), input.reason.trim(), current.id)
    const inFlight = inFlightFor(current.id)
    const summary = this.getApprovalLedgerSummary(current.id)
    this.recordDecisionEvent({
      ownerUserId: current.ownerUserId,
      projectId: current.projectId,
      runId: current.runId,
      targetKind: 'approval',
      targetId: current.id,
      decision: 'revoked',
      reason: input.reason.trim(),
      diff: {
        committedOrReservedCredits: summary.committedOrReservedCredits,
        totalGeneratedImagesCount: summary.totalGeneratedImagesCount,
        inFlightRequestIds: inFlight.map((e) => e.requestId),
        ledgerPreserved: true,
      },
      actor: 'user',
    })
    getDb().persist()
    return {
      ok: true,
      approval: this.getApproval(current.id)!,
      alreadyRevoked: false,
      inFlightEntries: inFlight,
      ledgerSummary: summary,
    }
  },

  // --- Ledger Cumulativo de Orçamento e Reconciliação de Jobs Externos ---

  getApprovalLedgerSummary(approvalId: string): {
    committedOrReservedCredits: number
    committedOrReservedUsd: number
    totalGeneratedImagesCount: number
    totalGeneratedVideosCount: number
    totalComfyJobsCount: number
    distinctReferenceIds: string[]
    distinctReferencesCount: number
    uncertainEntries: AiStudioCostLedgerEntry[]
  } {
    const rows = getDb()
      .prepare(
        `SELECT * FROM ai_studio_cost_ledger
         WHERE approval_id = ? AND status IN ('reserved', 'committed', 'uncertain_needs_reconciliation')`,
      )
      .all(approvalId.trim()) as Array<Record<string, unknown>>

    let committedOrReservedCredits = 0
    let committedOrReservedUsd = 0
    let totalGeneratedImagesCount = 0
    let totalGeneratedVideosCount = 0
    let totalComfyJobsCount = 0
    const distinctRefSet = new Set<string>()
    const uncertainEntries: AiStudioCostLedgerEntry[] = []

    for (const r of rows) {
      const entry = mapCostLedgerRow(r)
      committedOrReservedCredits += entry.actualCredits ?? entry.reservedCredits
      committedOrReservedUsd += entry.actualUsd ?? entry.reservedUsd
      totalGeneratedImagesCount += Math.max(0, entry.generatedImagesCount ?? 0)
      totalGeneratedVideosCount += Math.max(0, entry.generatedVideosCount ?? 0)
      totalComfyJobsCount += Math.max(0, entry.comfyJobsCount ?? 0)
      if (entry.referenceId?.trim()) {
        distinctRefSet.add(entry.referenceId.trim())
      }
      if (entry.status === 'uncertain_needs_reconciliation') {
        uncertainEntries.push(entry)
      }
    }

    const distinctReferenceIds = [...distinctRefSet]
    return {
      committedOrReservedCredits: Number(committedOrReservedCredits.toFixed(4)),
      committedOrReservedUsd: Number(committedOrReservedUsd.toFixed(4)),
      totalGeneratedImagesCount,
      totalGeneratedVideosCount,
      totalComfyJobsCount,
      distinctReferenceIds,
      distinctReferencesCount: distinctReferenceIds.length,
      uncertainEntries,
    }
  },

  findBlockingUncertainJob(input: {
    runId: string
    toolName: string
    sceneNumber?: number | null
    referenceId?: string | null
  }): AiStudioCostLedgerEntry | null {
    const rows = getDb()
      .prepare(
        `SELECT * FROM ai_studio_cost_ledger
         WHERE run_id = ? AND tool_name = ? AND status = 'uncertain_needs_reconciliation'`,
      )
      .all(input.runId.trim(), input.toolName.trim()) as Array<Record<string, unknown>>
    const wantedRefId = input.referenceId?.trim() || null
    const wantedScene = input.sceneNumber ?? null
    for (const r of rows) {
      const entry = mapCostLedgerRow(r)
      const entryRefId = entry.referenceId?.trim() || null
      const entryScene = entry.sceneNumber ?? null

      // Alvo específico de referência: nunca deve ser bloqueado por uma cena de storyboard (nem por outra referência).
      if (wantedRefId) {
        if (entryRefId) {
          if (entryRefId === wantedRefId) return entry
          continue
        }
        if (entryScene != null) continue
        return entry
      }

      // Alvo específico de cena: nunca deve ser bloqueado por uma referência visual (nem por outra cena).
      if (wantedScene != null) {
        if (entryScene != null) {
          if (entryScene === wantedScene) return entry
          continue
        }
        if (entryRefId) continue
        return entry
      }

      return entry
    }
    return null
  },

  reserveCostLedgerEntry(input: {
    ownerUserId?: string
    projectId: string
    runId: string
    approvalId?: string | null
    requestId: string
    toolName: string
    sceneNumber?: number | null
    referenceId?: string | null
    generatedImagesCount?: number
    generatedVideosCount?: number
    comfyJobsCount?: number
    providerQuotedCredits?: number | null
    metadata?: Record<string, unknown>
    isMock: boolean
    reservedCredits: number
    reservedUsd: number
    initialStatus?: CostLedgerStatus
    providerJobId?: string | null
    errorCode?: string | null
  }): AiStudioCostLedgerEntry {
    const normalizedRequestId = input.requestId.trim()
    const resolvedApprovalId =
      input.approvalId?.trim() ||
      this.ensureRunExecutionLedgerAnchor({
        ownerUserId: input.ownerUserId,
        projectId: input.projectId,
        runId: input.runId,
      }).id
    const db = getDb()
    const now = new Date().toISOString()
    const owner = input.ownerUserId?.trim() || 'local_default'
    const status = input.initialStatus ?? 'reserved'
    // Idempotência e proteção contra colisões UNIQUE em retries de fila/reconciliação:
    // - Se já existir uma reserva ativa ('reserved') ou em reconciliação ('uncertain_needs_reconciliation'),
    //   reutiliza-a no mesmo request_id (atualizando metadados/providerJobId) sem jamais duplicar.
    // - Se uma tentativa anterior foi liberada ('released', 0 cobrado), reabre a reserva no mesmo request_id.
    // - Se uma tentativa anterior já foi fechada/faturada ('committed'), preserva integralmente o registro
    //   financeiro histórico e cria uma nova entrada com sufixo único.
    let effectiveRequestId = normalizedRequestId
    const existing = this.getCostLedgerByRequestId(normalizedRequestId)
    if (existing) {
      const mergedMetadata = { ...(existing.metadata ?? {}), ...(input.metadata ?? {}) }
      if (existing.status === 'reserved' || existing.status === 'uncertain_needs_reconciliation') {
        const nextProviderJobId = existing.providerJobId ?? input.providerJobId ?? null
        if (
          Object.keys(input.metadata ?? {}).length > 0 ||
          (nextProviderJobId && nextProviderJobId !== existing.providerJobId)
        ) {
          db.prepare(
            `UPDATE ai_studio_cost_ledger
             SET metadata_json = ?,
                 provider_job_id = COALESCE(provider_job_id, ?),
                 updated_at = ?
             WHERE request_id = ?`,
          ).run(JSON.stringify(mergedMetadata), nextProviderJobId, now, normalizedRequestId)
          db.persist()
          return this.getCostLedgerByRequestId(normalizedRequestId)!
        }
        return existing
      }
      if (existing.status === 'released') {
        db.prepare(
          `UPDATE ai_studio_cost_ledger
           SET owner_user_id = ?, project_id = ?, run_id = ?, approval_id = ?, tool_name = ?,
               scene_number = ?, reference_id = ?, generated_images_count = ?,
               provider_quoted_credits = COALESCE(?, provider_quoted_credits), metadata_json = ?, status = ?, is_mock = ?,
               reserved_credits = ?, reserved_usd = ?, actual_credits = NULL, actual_usd = NULL,
               provider_job_id = COALESCE(?, provider_job_id), error_code = ?, updated_at = ?
           WHERE request_id = ?`,
        ).run(
          owner,
          input.projectId.trim(),
          input.runId.trim(),
          resolvedApprovalId,
          input.toolName.trim(),
          input.sceneNumber ?? null,
          input.referenceId?.trim() || null,
          Math.max(0, Math.floor(input.generatedImagesCount ?? 0)),
          input.providerQuotedCredits ?? null,
          JSON.stringify(mergedMetadata),
          status,
          input.isMock ? 1 : 0,
          input.reservedCredits,
          input.reservedUsd,
          input.providerJobId ?? null,
          input.errorCode ?? null,
          now,
          normalizedRequestId,
        )
        if (input.generatedVideosCount !== undefined || input.comfyJobsCount !== undefined) {
          try {
            db.prepare(
              'UPDATE ai_studio_cost_ledger SET generated_videos_count = ?, comfy_jobs_count = ? WHERE request_id = ?',
            ).run(
              Math.max(0, Math.floor(input.generatedVideosCount ?? 0)),
              Math.max(0, Math.floor(input.comfyJobsCount ?? 0)),
              normalizedRequestId,
            )
          } catch {
            /* compatibilidade anterior à v64 */
          }
        }
        db.persist()
        return this.getCostLedgerByRequestId(normalizedRequestId)!
      }
      effectiveRequestId = `${normalizedRequestId}::retry::${randomUUID().slice(0, 8)}`
    }

    const id = randomUUID()
    db.prepare(
      `INSERT INTO ai_studio_cost_ledger (
         id, owner_user_id, project_id, run_id, approval_id, request_id, tool_name, scene_number,
         reference_id, generated_images_count, provider_quoted_credits, metadata_json,
         status, is_mock, reserved_credits, reserved_usd, actual_credits, actual_usd,
         provider_job_id, error_code, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?, ?)`,
    ).run(
      id,
      owner,
      input.projectId.trim(),
      input.runId.trim(),
      resolvedApprovalId,
      effectiveRequestId,
      input.toolName.trim(),
      input.sceneNumber ?? null,
      input.referenceId?.trim() || null,
      Math.max(0, Math.floor(input.generatedImagesCount ?? 0)),
      input.providerQuotedCredits ?? null,
      JSON.stringify(input.metadata ?? {}),
      status,
      input.isMock ? 1 : 0,
      input.reservedCredits,
      input.reservedUsd,
      input.providerJobId ?? null,
      input.errorCode ?? null,
      now,
      now,
    )
    if (input.generatedVideosCount || input.comfyJobsCount) {
      try {
        db.prepare(
          'UPDATE ai_studio_cost_ledger SET generated_videos_count = ?, comfy_jobs_count = ? WHERE id = ?',
        ).run(
          Math.max(0, Math.floor(input.generatedVideosCount ?? 0)),
          Math.max(0, Math.floor(input.comfyJobsCount ?? 0)),
          id,
        )
      } catch {
        /* compatibilidade anterior à v64 */
      }
    }
    db.persist()
    return this.getCostLedgerByRequestId(effectiveRequestId)!
  },

  getCostLedgerByRequestId(requestId: string): AiStudioCostLedgerEntry | null {
    const row = getDb()
      .prepare('SELECT * FROM ai_studio_cost_ledger WHERE request_id = ?')
      .get(requestId.trim()) as Record<string, unknown> | undefined
    return row ? mapCostLedgerRow(row) : null
  },

  reconcileCostLedgerEntry(input: {
    targetRequestId: string
    providerOutcome: 'completed_and_billed' | 'never_received_by_provider'
    actualCredits?: number
    actualUsd?: number
    providerJobId?: string
  }): AiStudioCostLedgerEntry | null {
    const current = this.getCostLedgerByRequestId(input.targetRequestId)
    if (!current) return null
    if (current.status === 'committed' && input.providerOutcome === 'never_received_by_provider') {
      throw new Error('COMMITTED_COST_CANNOT_BE_RELEASED')
    }
    const now = new Date().toISOString()
    const nextStatus: CostLedgerStatus =
      input.providerOutcome === 'completed_and_billed' ? 'committed' : 'released'
    const actualCredits =
      input.providerOutcome === 'completed_and_billed'
        ? (input.actualCredits ?? current.actualCredits ?? current.reservedCredits)
        : 0
    const actualUsd =
      input.providerOutcome === 'completed_and_billed'
        ? (input.actualUsd ?? current.actualUsd ?? current.reservedUsd)
        : 0

    getDb()
      .prepare(
        `UPDATE ai_studio_cost_ledger
         SET status = ?, actual_credits = ?, actual_usd = ?, provider_job_id = COALESCE(?, provider_job_id), updated_at = ?
         WHERE request_id = ?`,
      )
      .run(
        nextStatus,
        actualCredits,
        actualUsd,
        input.providerJobId ?? null,
        now,
        input.targetRequestId.trim(),
      )
    getDb().persist()
    return this.getCostLedgerByRequestId(input.targetRequestId)
  },

  // --- Atlas Personal Intelligence (Memória por Usuário, Artista e Projeto + Revisão/Exclusão) ---

  recordMemoryItem(input: {
    ownerUserId?: string
    scope: PersonalMemoryScope
    channelId?: string | null
    projectId?: string | null
    category: string
    memoryKey: string
    memoryValue: Record<string, unknown>
    sourceKind?: AiStudioMemoryItem['sourceKind']
    sourceRefId?: string | null
    status?: PersonalMemoryStatus
    /** Exclusivo do serviço Neural no main; não exposto pelo MCP. */
    neuralWeb?: true
  }): AiStudioMemoryItem {
    const db = getDb()
    const id = randomUUID()
    const now = new Date().toISOString()
    const owner = input.ownerUserId?.trim() || 'local_default'

    if (input.scope === 'artist' && !input.channelId?.trim()) {
      throw new Error('Memória de escopo artist exige channelId.')
    }
    if (input.scope === 'project' && !input.projectId?.trim()) {
      throw new Error('Memória de escopo project exige projectId.')
    }

    if (input.memoryValue?.neuralOrigin === 'web_research' && (input.neuralWeb !== true || input.status !== 'candidate')) {
      throw new Error('Origem reservada à criação de candidata pelo Atlas Neural.')
    }
    const status = input.status ?? 'candidate'
    db.prepare(
      `INSERT INTO ai_studio_memory_items (
         id, owner_user_id, scope, channel_id, project_id, category, memory_key, memory_value_json,
         source_kind, source_ref_id, status, user_reviewed_at, created_at, updated_at, deleted_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
    ).run(
      id,
      owner,
      input.scope,
      input.scope === 'user' ? null : input.channelId?.trim() || null,
      input.scope === 'project' ? input.projectId?.trim() || null : null,
      input.category.trim(),
      input.memoryKey.trim(),
      JSON.stringify(input.memoryValue),
      input.sourceKind ?? 'explicit_feedback',
      input.sourceRefId?.trim() || null,
      status,
      status === 'confirmed' ? now : null,
      now,
      now,
    )
    db.persist()
    return this.getMemoryItem(id, owner, input.neuralWeb === true)!
  },

  getMemoryItem(id: string, ownerUserId = 'local_default', includeNeuralWeb = false): AiStudioMemoryItem | null {
    const row = getDb()
      .prepare(
        `SELECT * FROM ai_studio_memory_items
         WHERE id = ? AND COALESCE(owner_user_id, 'local_default') = ?`,
      )
      .get(id.trim(), ownerUserId.trim() || 'local_default') as Record<string, unknown> | undefined
    const item = row ? mapMemoryRow(row) : null
    return item?.memoryValue?.neuralOrigin === 'web_research' && !includeNeuralWeb ? null : item
  },

  listMemoryItems(filter: {
    ownerUserId?: string
    scope?: PersonalMemoryScope
    channelId?: string
    projectId?: string
    includeCandidates?: boolean
    /** Uso interno do Neural; não autoriza exposição pelo MCP. */
    includeNeuralWeb?: boolean
  }): AiStudioMemoryItem[] {
    const owner = filter.ownerUserId?.trim() || 'local_default'
    const clauses: string[] = ["COALESCE(owner_user_id, 'local_default') = ?", "status != 'deleted'", 'deleted_at IS NULL']
    const params: unknown[] = [owner]

    if (!filter.includeCandidates) {
      clauses.push("status = 'confirmed'")
    } else {
      clauses.push("status IN ('candidate', 'confirmed')")
    }

    if (filter.scope) {
      clauses.push('scope = ?')
      params.push(filter.scope)
    }
    if (filter.channelId) {
      clauses.push('(scope = ? OR channel_id = ?)')
      params.push('user', filter.channelId.trim())
    }
    if (filter.projectId) {
      clauses.push('(project_id IS NULL OR project_id = ?)')
      params.push(filter.projectId.trim())
    }

    const rows = getDb()
      .prepare(
        `SELECT * FROM ai_studio_memory_items WHERE ${clauses.join(' AND ')} ORDER BY updated_at DESC`,
      )
      .all(...params) as Array<Record<string, unknown>>
    return rows.map(mapMemoryRow).filter(item => filter.includeNeuralWeb === true || item.memoryValue?.neuralOrigin !== 'web_research')
  },

  reviewMemoryItem(input: {
    ownerUserId?: string
    memoryId: string
    decision: 'confirmed' | 'dismissed' | 'deleted'
    updatedMemoryValue?: Record<string, unknown>
    version?: string
    origin?: string
    humanAuthorization?: string
    projectId?: string
    runId?: string
    channelId?: string
    /** Só a biblioteca Neural pode revisar uma candidata web. */
    neuralWeb?: true
  }): AiStudioMemoryItem | null {
    const owner = input.ownerUserId?.trim() || 'local_default'
    if (input.updatedMemoryValue?.neuralOrigin === 'web_research' && input.neuralWeb !== true) throw new Error('Origem reservada ao Atlas Neural.')
    const existing = this.getMemoryItem(input.memoryId, owner, input.neuralWeb === true)
    if (!existing) return null
    const now = new Date().toISOString()
    const deletedAt = input.decision === 'deleted' ? now : null
    const nextValue =
      input.decision === 'deleted'
        ? {}
        : {
          ...existing.memoryValue,
          ...(input.updatedMemoryValue ?? {}),
          ...(input.version ? { version: input.version } : {}),
          ...(input.origin ? { origin: input.origin } : {}),
          ...(input.humanAuthorization
            ? { humanAuthorization: input.humanAuthorization }
            : {}),
          reviewDecision: input.decision,
          reviewedByActor: 'user',
          reviewedAt: now,
        }
    getDb()
      .prepare(
        `UPDATE ai_studio_memory_items
         SET status = ?, user_reviewed_at = ?, updated_at = ?, deleted_at = ?,
             memory_value_json = ?
         WHERE id = ? AND COALESCE(owner_user_id, 'local_default') = ?`,
      )
      .run(
        input.decision,
        now,
        now,
        deletedAt,
        JSON.stringify(nextValue),
        input.memoryId.trim(),
        owner,
      )

    if (input.projectId || existing.projectId) {
      this.recordDecisionEvent({
        ownerUserId: owner,
        projectId: (input.projectId ?? existing.projectId ?? 'global').trim(),
        runId: input.runId ?? null,
        channelId: input.channelId ?? existing.channelId ?? null,
        targetKind: 'memory_item',
        targetId: existing.id,
        decision: input.decision === 'confirmed' ? 'approved' : 'rejected',
        reason:
          input.humanAuthorization ??
          `Revisão humana de memória (${existing.scope}/${existing.memoryKey}) -> ${input.decision}`,
        diff: {
          scope: existing.scope,
          version: input.version ?? '1.0.0',
          origin: input.origin ?? null,
        },
        actor: 'user',
      })
    }
    getDb().persist()
    return this.getMemoryItem(input.memoryId, owner, input.neuralWeb === true)
  },

  saveStoryboardScenes(input: {
    ownerUserId?: string
    runId: string
    projectId: string
    scenes: Array<{
      sceneId?: string
      sceneNumber: number
      sceneKind: 'vocal_lipsync' | 'broll'
      intervalClass: string
      requiresLipSync: boolean
      editStartSec: number
      editEndSec: number
      genStartSec: number
      genEndSec: number
      syncOffsetSec: number
      flowPrompt?: string
      ltxPrompt?: string
      veoPrompt?: string
      status?: string
      attributes: Record<string, unknown>
    }>
  }): {
    count: number
    vocalCount: number
    brollCount: number
    savedIds: string[]
  } {
    const db = getDb()
    const owner = input.ownerUserId?.trim() || 'local_default'
    const now = new Date().toISOString()

    // Substitui o plano de cenas desta run de forma atômica preservando rastreabilidade
    db.prepare('DELETE FROM ai_studio_scenes WHERE run_id = ? AND project_id = ?').run(
      input.runId.trim(),
      input.projectId.trim(),
    )

    const stmt = db.prepare(
      `INSERT OR REPLACE INTO ai_studio_scenes (
         id, owner_user_id, run_id, project_id, scene_number, scene_kind, interval_class,
         requires_lipsync, edit_start, edit_end, gen_start, gen_end, sync_offset_sec,
         payload_json, flow_prompt, ltx_prompt, veo_prompt, status, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )

    let vocalCount = 0
    let brollCount = 0
    const savedIds: string[] = []
    const seenIds = new Set<string>()

    for (const sc of input.scenes) {
      const displaySceneId = sc.sceneId?.trim() || `S${String(sc.sceneNumber).padStart(2, '0')}`
      // Chave primária isolada por run_id completo evita colisão UNIQUE entre produções distintas ou cenas duplicadas
      let id = `${input.runId.trim()}:${displaySceneId}:${sc.sceneNumber}`
      if (seenIds.has(id)) {
        id = `${id}:${seenIds.size}`
      }
      seenIds.add(id)
      const payloadAttrs =
        sc.attributes && typeof sc.attributes === 'object'
          ? { ...sc.attributes, sceneId: sc.attributes.sceneId || displaySceneId }
          : { sceneId: displaySceneId }
      if (sc.sceneKind === 'vocal_lipsync') vocalCount += 1
      else brollCount += 1
      stmt.run(
        id,
        owner,
        input.runId.trim(),
        input.projectId.trim(),
        sc.sceneNumber,
        sc.sceneKind,
        sc.intervalClass,
        sc.requiresLipSync ? 1 : 0,
        sc.editStartSec,
        sc.editEndSec,
        sc.genStartSec,
        sc.genEndSec,
        sc.syncOffsetSec,
        JSON.stringify(payloadAttrs),
        sc.flowPrompt ?? '',
        sc.ltxPrompt ?? '',
        sc.veoPrompt ?? '',
        sc.status ?? 'planned_provisional',
        now,
        now,
      )
      savedIds.push(id)
    }
    this.updateRunStatus(input.runId, {
      lastCheckpointStep: 'storyboard_and_scenes_persisted',
    })
    db.persist()
    return {
      count: savedIds.length,
      vocalCount,
      brollCount,
      savedIds,
    }
  },

  rebindReclassifiedSceneFrameAssets(input: {
    runId: string
    ownerUserId?: string
    sceneNumber: number
    previousSceneId: string
    newSceneId: string
  }): number {
    const runId = input.runId.trim()
    const owner = input.ownerUserId?.trim() || 'local_default'
    const previousSceneId = input.previousSceneId.trim()
    const newSceneId = input.newSceneId.trim()
    if (!runId || !previousSceneId || !newSceneId || previousSceneId === newSceneId) return 0
    const db = getDb()
    const assetCountRow = db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM ai_studio_scene_assets
          WHERE run_id = ?
            AND COALESCE(owner_user_id, 'local_default') = ?
            AND scene_number = ?
            AND asset_role = 'frame_image'
            AND scene_id = ?`,
      )
      .get(runId, owner, input.sceneNumber, previousSceneId) as { cnt?: number } | undefined
    let auditsToUpdate = 0
    try {
      const auditCountRow = db
        .prepare(
          `SELECT COUNT(*) AS cnt FROM ai_studio_generation_reference_audits
            WHERE run_id = ?
              AND COALESCE(owner_user_id, 'local_default') = ?
              AND target_kind = 'scene_frame'
              AND target_ref_or_scene_id = ?`,
        )
        .get(runId, owner, previousSceneId) as { cnt?: number } | undefined
      auditsToUpdate = Number(auditCountRow?.cnt ?? 0)
    } catch {
      auditsToUpdate = 0
    }
    const assetsToUpdate = Number(assetCountRow?.cnt ?? 0)
    if (assetsToUpdate === 0 && auditsToUpdate === 0) return 0
    const now = new Date().toISOString()
    if (assetsToUpdate > 0) {
      db.prepare(
        `UPDATE ai_studio_scene_assets
            SET scene_id = ?, updated_at = ?
          WHERE run_id = ?
            AND COALESCE(owner_user_id, 'local_default') = ?
            AND scene_number = ?
            AND asset_role = 'frame_image'
            AND scene_id = ?`,
      ).run(newSceneId, now, runId, owner, input.sceneNumber, previousSceneId)
    }
    if (auditsToUpdate > 0) {
      try {
        db.prepare(
          `UPDATE ai_studio_generation_reference_audits
              SET target_ref_or_scene_id = ?
            WHERE run_id = ?
              AND COALESCE(owner_user_id, 'local_default') = ?
              AND target_kind = 'scene_frame'
              AND target_ref_or_scene_id = ?`,
        ).run(newSceneId, runId, owner, previousSceneId)
      } catch {
        /* tabela opcional em bancos de teste mínimos */
      }
    }
    db.persist()
    return assetsToUpdate
  },

  updateStoryboardSceneClassification(input: {
    id: string
    sceneKind: 'vocal_lipsync' | 'broll'
    intervalClass: string
    requiresLipSync: boolean
    genStartSec: number
    genEndSec: number
    syncOffsetSec: number
    ltxPrompt: string
    veoPrompt: string
    attributes: Record<string, unknown>
  }): void {
    const db = getDb()
    const now = new Date().toISOString()
    const existing = db
      .prepare('SELECT run_id, owner_user_id, scene_number, payload_json FROM ai_studio_scenes WHERE id = ?')
      .get(input.id) as
      | { run_id?: string; owner_user_id?: string; scene_number?: number; payload_json?: string }
      | undefined
    const existingAttrs = parseJson<Record<string, unknown>>(String(existing?.payload_json ?? '{}'), {})
    db.prepare(
      `UPDATE ai_studio_scenes
         SET scene_kind = ?,
             interval_class = ?,
             requires_lipsync = ?,
             gen_start = ?,
             gen_end = ?,
             sync_offset_sec = ?,
             ltx_prompt = ?,
             veo_prompt = ?,
             payload_json = ?,
             updated_at = ?
         WHERE id = ?`,
    ).run(
      input.sceneKind,
      input.intervalClass,
      input.requiresLipSync ? 1 : 0,
      input.genStartSec,
      input.genEndSec,
      input.syncOffsetSec,
      input.ltxPrompt,
      input.veoPrompt,
      JSON.stringify(input.attributes ?? {}),
      now,
      input.id,
    )
    const previousSceneId = String(
      input.attributes?.previousMisclassifiedSceneId ?? existingAttrs.sceneId ?? '',
    ).trim()
    const newSceneId = String(input.attributes?.sceneId ?? '').trim()
    if (
      existing?.run_id &&
      typeof existing.scene_number === 'number' &&
      previousSceneId &&
      newSceneId &&
      previousSceneId !== newSceneId
    ) {
      const owner = String(existing.owner_user_id ?? 'local_default').trim() || 'local_default'
      db.prepare(
        `UPDATE ai_studio_scene_assets
            SET scene_id = ?, updated_at = ?
          WHERE run_id = ?
            AND COALESCE(owner_user_id, 'local_default') = ?
            AND scene_number = ?
            AND asset_role = 'frame_image'
            AND scene_id = ?`,
      ).run(newSceneId, now, existing.run_id, owner, existing.scene_number, previousSceneId)
      try {
        db.prepare(
          `UPDATE ai_studio_generation_reference_audits
              SET target_ref_or_scene_id = ?
            WHERE run_id = ?
              AND COALESCE(owner_user_id, 'local_default') = ?
              AND target_kind = 'scene_frame'
              AND target_ref_or_scene_id = ?`,
        ).run(newSceneId, existing.run_id, owner, previousSceneId)
      } catch {
        /* tabela opcional em bancos de teste mínimos */
      }
    }
    db.persist()
  },

  listStoryboardScenes(runId: string, ownerUserId = 'local_default') {
    const rows = getDb()
      .prepare(
        `SELECT * FROM ai_studio_scenes
         WHERE run_id = ? AND COALESCE(owner_user_id, 'local_default') = ?
         ORDER BY scene_number ASC, edit_start ASC`,
      )
      .all(runId.trim(), ownerUserId.trim() || 'local_default') as Array<Record<string, unknown>>
    return rows.map((r) => ({
      id: String(r.id),
      runId: String(r.run_id),
      projectId: String(r.project_id),
      sceneNumber: Number(r.scene_number),
      sceneKind: String(r.scene_kind) as 'vocal_lipsync' | 'broll',
      intervalClass: String(r.interval_class),
      requiresLipSync: Boolean(r.requires_lipsync),
      editStartSec: Number(r.edit_start),
      editEndSec: Number(r.edit_end),
      genStartSec: Number(r.gen_start),
      genEndSec: Number(r.gen_end),
      syncOffsetSec: Number(r.sync_offset_sec),
      flowPrompt: String(r.flow_prompt ?? ''),
      ltxPrompt: String(r.ltx_prompt ?? ''),
      veoPrompt: String(r.veo_prompt ?? ''),
      status: String(r.status),
      attributes: parseJson<Record<string, unknown>>(String(r.payload_json ?? '{}'), {}),
      updatedAt: String(r.updated_at),
    }))
  },

  recordDecisionEvent(input: {
    ownerUserId?: string
    projectId: string
    runId?: string | null
    channelId?: string | null
    targetKind: AiStudioDecisionEvent['targetKind']
    targetId: string
    decision: AiStudioDecisionEvent['decision']
    reason?: string
    diff?: Record<string, unknown>
    actor?: 'user' | 'delegated_ai'
  }): AiStudioDecisionEvent {
    const db = getDb()
    const id = randomUUID()
    const now = new Date().toISOString()
    const owner = input.ownerUserId?.trim() || 'local_default'
    db.prepare(
      `INSERT INTO ai_studio_decision_events (
         id, owner_user_id, project_id, run_id, channel_id, target_kind, target_id,
         decision, reason, diff_json, actor, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      owner,
      input.projectId.trim(),
      input.runId?.trim() || null,
      input.channelId?.trim() || null,
      input.targetKind,
      input.targetId.trim(),
      input.decision,
      input.reason?.trim() ?? '',
      JSON.stringify(input.diff ?? {}),
      input.actor ?? 'user',
      now,
    )
    db.persist()
    return {
      id,
      ownerUserId: owner,
      projectId: input.projectId.trim(),
      runId: input.runId?.trim() || null,
      channelId: input.channelId?.trim() || null,
      targetKind: input.targetKind,
      targetId: input.targetId.trim(),
      decision: input.decision,
      reason: input.reason?.trim() ?? '',
      diff: input.diff ?? {},
      actor: input.actor ?? 'user',
      createdAt: now,
    }
  },

  listDecisionEvents(filter: {
    ownerUserId?: string
    channelId?: string
    projectId?: string
  }): AiStudioDecisionEvent[] {
    const owner = filter.ownerUserId?.trim() || 'local_default'
    const clauses = ["COALESCE(owner_user_id, 'local_default') = ?"]
    const params: unknown[] = [owner]
    if (filter.channelId) {
      clauses.push('channel_id = ?')
      params.push(filter.channelId.trim())
    }
    if (filter.projectId) {
      clauses.push('project_id = ?')
      params.push(filter.projectId.trim())
    }
    const rows = getDb()
      .prepare(
        `SELECT * FROM ai_studio_decision_events WHERE ${clauses.join(' AND ')} ORDER BY created_at DESC LIMIT 50`,
      )
      .all(...params) as Array<Record<string, unknown>>
    return rows.map((r) => ({
      id: String(r.id),
      ownerUserId: String(r.owner_user_id ?? 'local_default'),
      projectId: String(r.project_id),
      runId: r.run_id ? String(r.run_id) : null,
      channelId: r.channel_id ? String(r.channel_id) : null,
      targetKind: r.target_kind as AiStudioDecisionEvent['targetKind'],
      targetId: String(r.target_id),
      decision: r.decision as AiStudioDecisionEvent['decision'],
      reason: String(r.reason ?? ''),
      diff: parseJson<Record<string, unknown>>(String(r.diff_json ?? '{}'), {}),
      actor: r.actor === 'delegated_ai' ? 'delegated_ai' : 'user',
      createdAt: String(r.created_at),
    }))
  },

  getEditorTimelineWithVersion(editorProjectId: string): {
    editorProjectId: string
    version: number
    timeline: EditorTimeline
    musicProjectId: string | null
    musicTrackId: string | null
  } | null {
    const row = getDb()
      .prepare(
        `SELECT id, timeline_json, COALESCE(timeline_version, 1) AS timeline_version, music_project_id, music_track_id
         FROM editor_projects WHERE id = ?`,
      )
      .get(editorProjectId.trim()) as
      | {
        id: string
        timeline_json: string | null
        timeline_version: number
        music_project_id: string | null
        music_track_id: string | null
      }
      | undefined
    if (!row) return null
    return {
      editorProjectId: row.id,
      version: Math.max(1, Number(row.timeline_version) || 1),
      timeline: normalizeTimeline(parseJson(row.timeline_json, {})),
      musicProjectId: row.music_project_id,
      musicTrackId: row.music_track_id,
    }
  },

  commitEditorTimelineOptimistic(input: {
    editorProjectId: string
    expectedVersion: number
    nextTimeline: EditorTimeline
    /** Por padrão true para impedir que uma remontagem base sobrescreva edições autorais do agente (T40/T43). */
    markHasManualOrAgentEdits?: boolean
  }): { ok: true; newVersion: number } | { ok: false; currentVersion: number } {
    const current = this.getEditorTimelineWithVersion(input.editorProjectId)
    if (!current) throw new Error('Projeto do Editor não encontrado.')
    if (current.version !== input.expectedVersion) {
      return { ok: false, currentVersion: current.version }
    }
    const newVersion = current.version + 1
    const now = new Date().toISOString()
    const markEdited = input.markHasManualOrAgentEdits !== false
    try {
      getDb()
        .prepare(
          `UPDATE editor_projects
           SET timeline_json = ?, timeline_version = ?, has_manual_edits = CASE WHEN ? THEN 1 ELSE has_manual_edits END, updated_at = ?
           WHERE id = ?`,
        )
        .run(JSON.stringify(input.nextTimeline), newVersion, markEdited ? 1 : 0, now, input.editorProjectId)
    } catch {
      getDb()
        .prepare(
          `UPDATE editor_projects
           SET timeline_json = ?, timeline_version = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(JSON.stringify(input.nextTimeline), newVersion, now, input.editorProjectId)
    }
    getDb().persist()
    return { ok: true, newVersion }
  },

  // --- Motor de Dependências Visuais e Vínculo de Projeto Isolado no Google Flow ---

  saveVisualDependencyGraph(input: {
    ownerUserId?: string
    projectId: string
    runId: string
    graph: VisualDependencyGraphState
    flowProjectId?: string | null
    flowProjectTitle?: string | null
  }): {
    graph: VisualDependencyGraphState
    flowProjectId: string | null
    flowProjectTitle: string | null
  } {
    const db = getDb()
    const owner = input.ownerUserId?.trim() || 'local_default'
    const now = new Date().toISOString()
    const existing = db
      .prepare('SELECT flow_project_id, flow_project_title, created_at FROM ai_studio_reference_graphs WHERE run_id = ?')
      .get(input.runId.trim()) as
      | { flow_project_id?: string | null; flow_project_title?: string | null; created_at: string }
      | undefined

    const flowProjectId =
      input.flowProjectId !== undefined
        ? input.flowProjectId
        : (existing?.flow_project_id ?? null)
    const flowProjectTitle =
      input.flowProjectTitle !== undefined
        ? input.flowProjectTitle
        : (existing?.flow_project_title ?? null)

    db.prepare(
      `INSERT OR REPLACE INTO ai_studio_reference_graphs (
         run_id, owner_user_id, project_id, graph_json, flow_project_id, flow_project_title, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      input.runId.trim(),
      owner,
      input.projectId.trim(),
      JSON.stringify(input.graph),
      flowProjectId,
      flowProjectTitle,
      existing?.created_at ?? now,
      now,
    )
    db.persist()
    return { graph: input.graph, flowProjectId, flowProjectTitle }
  },

  getVisualDependencyGraph(
    runId: string,
    ownerUserId = 'local_default',
  ): {
    graph: VisualDependencyGraphState
    flowProjectId: string | null
    flowProjectTitle: string | null
    updatedAt: string
  } | null {
    const owner = ownerUserId.trim() || 'local_default'
    const row = getDb()
      .prepare(
        `SELECT * FROM ai_studio_reference_graphs
         WHERE run_id = ? AND COALESCE(owner_user_id, 'local_default') = ?`,
      )
      .get(runId.trim(), owner) as Record<string, unknown> | undefined
    if (!row) return null
    const graph = parseJson<VisualDependencyGraphState | null>(String(row.graph_json ?? ''), null)
    if (!graph) return null
    return {
      graph,
      flowProjectId: row.flow_project_id ? String(row.flow_project_id) : null,
      flowProjectTitle: row.flow_project_title ? String(row.flow_project_title) : null,
      updatedAt: String(row.updated_at),
    }
  },

  updateCostLedgerEntryStatus(input: {
    requestId: string
    status: CostLedgerStatus
    actualCredits?: number | null
    actualUsd?: number | null
    generatedImagesCount?: number
    generatedVideosCount?: number
    comfyJobsCount?: number
    providerJobId?: string | null
    errorCode?: string | null
    metadataPatch?: Record<string, unknown>
  }): AiStudioCostLedgerEntry | null {
    const current = this.getCostLedgerByRequestId(input.requestId)
    if (!current) return null
    const now = new Date().toISOString()
    const nextMeta = input.metadataPatch
      ? { ...(current.metadata ?? {}), ...input.metadataPatch }
      : (current.metadata ?? {})
    getDb()
      .prepare(
        `UPDATE ai_studio_cost_ledger
         SET status = ?,
             actual_credits = ?,
             actual_usd = ?,
             generated_images_count = ?,
             provider_job_id = COALESCE(?, provider_job_id),
             error_code = ?,
             metadata_json = ?,
             updated_at = ?
         WHERE request_id = ?`,
      )
      .run(
        input.status,
        input.actualCredits !== undefined ? input.actualCredits : current.actualCredits,
        input.actualUsd !== undefined ? input.actualUsd : current.actualUsd,
        input.generatedImagesCount !== undefined
          ? Math.max(0, Math.floor(input.generatedImagesCount))
          : (current.generatedImagesCount ?? 0),
        input.providerJobId ?? null,
        input.errorCode !== undefined ? input.errorCode : current.errorCode,
        JSON.stringify(nextMeta),
        now,
        input.requestId.trim(),
      )
    if (input.generatedVideosCount !== undefined || input.comfyJobsCount !== undefined) {
      try {
        getDb()
          .prepare(
            `UPDATE ai_studio_cost_ledger
             SET generated_videos_count = ?, comfy_jobs_count = ?
             WHERE request_id = ?`,
          )
          .run(
            input.generatedVideosCount !== undefined
              ? Math.max(0, Math.floor(input.generatedVideosCount))
              : (current.generatedVideosCount ?? 0),
            input.comfyJobsCount !== undefined
              ? Math.max(0, Math.floor(input.comfyJobsCount))
              : (current.comfyJobsCount ?? 0),
            input.requestId.trim(),
          )
      } catch {
        /* compatibilidade anterior à v64 */
      }
    }
    getDb().persist()
    return this.getCostLedgerByRequestId(input.requestId)
  },

  listCostLedgerByApproval(approvalId: string): AiStudioCostLedgerEntry[] {
    const rows = getDb()
      .prepare('SELECT * FROM ai_studio_cost_ledger WHERE approval_id = ? ORDER BY created_at ASC')
      .all(approvalId.trim()) as Array<Record<string, unknown>>
    return rows.map(mapCostLedgerRow)
  },

  listCostLedgerByRun(runId: string): AiStudioCostLedgerEntry[] {
    const rows = getDb()
      .prepare('SELECT * FROM ai_studio_cost_ledger WHERE run_id = ? ORDER BY created_at ASC')
      .all(runId.trim()) as Array<Record<string, unknown>>
    return rows.map(mapCostLedgerRow)
  },

  getLatestVisualBible(runId: string): VisualBibleDocument | null {
    const row = getDb()
      .prepare(
        'SELECT * FROM ai_studio_visual_bibles WHERE run_id = ? ORDER BY version DESC LIMIT 1',
      )
      .get(runId.trim()) as Record<string, unknown> | undefined
    if (!row) return null
    const parsed = parseJson<Partial<VisualBibleDocument>>(String(row.payload_json ?? '{}'), {})
    return {
      id: String(row.id),
      ownerUserId: String(row.owner_user_id ?? 'local_default'),
      runId: String(row.run_id),
      projectId: String(row.project_id),
      version: Number(row.version) || 1,
      visualConceptSummary:
        typeof parsed.visualConceptSummary === 'string' ? parsed.visualConceptSummary : undefined,
      geographyAndFloorPlan: String(
        parsed.geographyAndFloorPlan ?? row.geography_and_floor_plan ?? '',
      ),
      materialsAndPalette: Array.isArray(parsed.materialsAndPalette)
        ? parsed.materialsAndPalette
        : parseJson<string[]>(String(row.materials_and_palette_json ?? '[]'), []),
      lightingDirection: String(parsed.lightingDirection ?? row.lighting_direction ?? ''),
      plausibleOpticsAndFramings: Array.isArray(parsed.plausibleOpticsAndFramings)
        ? parsed.plausibleOpticsAndFramings
        : parseJson<string[]>(String(row.plausible_optics_json ?? '[]'), []),
      wardrobeByRole:
        parsed.wardrobeByRole && typeof parsed.wardrobeByRole === 'object'
          ? parsed.wardrobeByRole
          : parseJson<Record<string, string>>(String(row.wardrobe_by_role_json ?? '{}'), {}),
      microphoneSpec: typeof parsed.microphoneSpec === 'string' ? parsed.microphoneSpec : undefined,
      instrumentsAndLineupNote:
        typeof parsed.instrumentsAndLineupNote === 'string' ? parsed.instrumentsAndLineupNote : undefined,
      stagePositionsRule: String(parsed.stagePositionsRule ?? row.stage_positions_rule ?? ''),
      cameraRules: Array.isArray(parsed.cameraRules)
        ? parsed.cameraRules
        : parseJson<string[]>(String(row.camera_rules_json ?? '[]'), []),
      continuityRules: Array.isArray(parsed.continuityRules) ? parsed.continuityRules : undefined,
      estimatedReferenceCreditsTotal:
        typeof parsed.estimatedReferenceCreditsTotal === 'number'
          ? parsed.estimatedReferenceCreditsTotal
          : null,
      plannedReferencesCount:
        typeof parsed.plannedReferencesCount === 'number' ? parsed.plannedReferencesCount : undefined,
      p06Dossier:
        parsed.p06Dossier && typeof parsed.p06Dossier === 'object' ? parsed.p06Dossier : null,
      lockedReferenceIds: parseJson<string[]>(String(row.locked_reference_ids_json ?? '[]'), []),
      approvedBy:
        row.approved_by === 'user' || row.approved_by === 'delegated_ai' ? row.approved_by : null,
      createdAt: String(row.created_at),
    }
  },

  updateStoryboardScenePrompt(input: {
    runId: string
    sceneNumber: number
    flowPrompt?: string
    ltxPrompt?: string
    veoPrompt?: string
  }): boolean {
    const row = getDb()
      .prepare(
        'SELECT id, flow_prompt, ltx_prompt, veo_prompt FROM ai_studio_scenes WHERE run_id = ? AND scene_number = ?',
      )
      .get(input.runId.trim(), input.sceneNumber) as Record<string, unknown> | undefined
    if (!row) return false
    const now = new Date().toISOString()
    getDb()
      .prepare(
        `UPDATE ai_studio_scenes
         SET flow_prompt = ?, ltx_prompt = ?, veo_prompt = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        input.flowPrompt !== undefined ? input.flowPrompt : String(row.flow_prompt ?? ''),
        input.ltxPrompt !== undefined ? input.ltxPrompt : String(row.ltx_prompt ?? ''),
        input.veoPrompt !== undefined ? input.veoPrompt : String(row.veo_prompt ?? ''),
        now,
        String(row.id),
      )
    getDb().persist()
    return true
  },

  saveSceneAsset(input: {
    ownerUserId?: string
    projectId: string
    runId: string
    sceneNumber: number
    sceneId: string
    assetRole: AiStudioSceneAssetRole
    version?: number
    localPath: string
    relativePath?: string | null
    sha256: string
    fileSize: number
    mimeType: string
    width?: number | null
    height?: number | null
    durationSec?: number | null
    fps?: number | null
    provider: string
    modelUsed?: string | null
    externalJobId?: string | null
    promptUsed?: string
    creditsUsed?: number | null
    usdUsed?: number | null
    sourceOrigins?: Array<Record<string, unknown>>
    qcReport?: Record<string, unknown> | null
    approvalStatus?: 'pending' | 'approved' | 'rejected'
    pilotQcAccepted?: boolean
    lockedByHuman?: boolean
  }): AiStudioSceneAssetRecord {
    const db = getDb()
    const id = `scasset_${randomUUID()}`
    const now = new Date().toISOString()
    const owner = input.ownerUserId?.trim() || 'local_default'
    db.prepare(
      `INSERT INTO ai_studio_scene_assets (
         id, owner_user_id, project_id, run_id, scene_number, scene_id, asset_role, version,
         local_path, relative_path, sha256, file_size, mime_type, width, height, duration_sec, fps,
         provider, model_used, external_job_id, prompt_used, credits_used, usd_used,
         source_origins_json, qc_report_json, approval_status, pilot_qc_accepted, locked_by_human,
         created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      owner,
      input.projectId.trim(),
      input.runId.trim(),
      input.sceneNumber,
      input.sceneId.trim(),
      input.assetRole,
      input.version ?? 1,
      input.localPath,
      input.relativePath ?? null,
      input.sha256,
      input.fileSize,
      input.mimeType,
      input.width ?? null,
      input.height ?? null,
      input.durationSec ?? null,
      input.fps ?? null,
      input.provider,
      input.modelUsed ?? null,
      input.externalJobId ?? null,
      input.promptUsed ?? '',
      input.creditsUsed ?? null,
      input.usdUsed ?? null,
      JSON.stringify(input.sourceOrigins ?? []),
      input.qcReport ? JSON.stringify(input.qcReport) : null,
      input.approvalStatus ?? 'pending',
      input.pilotQcAccepted ? 1 : 0,
      input.lockedByHuman ? 1 : 0,
      now,
      now,
    )
    db.persist()
    const saved = this.getSceneAsset(id)!
    emitSceneAssetChange(db, { kind: 'saved', asset: saved })
    return saved
  },

  /** Inscreve um ouvinte (isolado na instância SQLite atual) para criação e revisão de assets de cena. */
  onSceneAssetChanged(listener: SceneAssetChangeListener): () => void {
    const db = getDb()
    let set = sceneAssetListenersByDb.get(db)
    if (!set) {
      set = new Set<SceneAssetChangeListener>()
      sceneAssetListenersByDb.set(db, set)
    }
    set.add(listener)
    return () => {
      set?.delete(listener)
    }
  },

  getSceneAsset(id: string): AiStudioSceneAssetRecord | null {
    const row = getDb()
      .prepare('SELECT * FROM ai_studio_scene_assets WHERE id = ?')
      .get(id.trim()) as Record<string, unknown> | undefined
    return row ? mapSceneAssetRow(row) : null
  },

  listSceneAssetsByRun(runId: string, ownerUserId?: string): AiStudioSceneAssetRecord[] {
    try {
      const rows = (
        ownerUserId
          ? getDb()
            .prepare(
              `SELECT * FROM ai_studio_scene_assets
                 WHERE run_id = ? AND COALESCE(owner_user_id, 'local_default') = ?
                 ORDER BY scene_number ASC, version ASC`,
            )
            .all(runId.trim(), ownerUserId.trim())
          : getDb()
            .prepare(
              'SELECT * FROM ai_studio_scene_assets WHERE run_id = ? ORDER BY scene_number ASC, version ASC',
            )
            .all(runId.trim())
      ) as Array<Record<string, unknown>>
      return rows.map(mapSceneAssetRow)
    } catch {
      return []
    }
  },

  /**
   * Leitura enxuta para chamadores quentes: filtra papel (e opcionalmente cena) no SQL em vez de
   * carregar e mapear TODOS os assets da run (`listSceneAssetsByRun`) para filtrar em memória.
   * Mesma ordenação de `listSceneAssetsByRun` (scene_number ASC, version ASC).
   */
  listSceneAssetsByRunAndRole(
    runId: string,
    ownerUserId: string,
    role: AiStudioSceneAssetRole | AiStudioSceneAssetRole[],
    sceneNumber?: number,
  ): AiStudioSceneAssetRecord[] {
    const roles = (Array.isArray(role) ? role : [role]).map((r) => String(r).trim()).filter(Boolean)
    if (roles.length === 0) return []
    try {
      const params: unknown[] = [runId.trim(), ownerUserId.trim() || 'local_default', ...roles]
      let sql = `SELECT * FROM ai_studio_scene_assets
                 WHERE run_id = ? AND COALESCE(owner_user_id, 'local_default') = ?
                   AND asset_role IN (${roles.map(() => '?').join(', ')})`
      if (sceneNumber !== undefined && sceneNumber !== null && Number.isFinite(sceneNumber)) {
        sql += ' AND scene_number = ?'
        params.push(Math.trunc(sceneNumber))
      }
      sql += ' ORDER BY scene_number ASC, version ASC'
      const rows = getDb().prepare(sql).all(...params) as Array<Record<string, unknown>>
      return rows.map(mapSceneAssetRow)
    } catch {
      return []
    }
  },

  updateSceneAssetReview(input: {
    assetId: string
    approvalStatus?: 'pending' | 'approved' | 'rejected'
    pilotQcAccepted?: boolean
    lockedByHuman?: boolean
    qcReport?: Record<string, unknown> | null
  }): AiStudioSceneAssetRecord | null {
    const current = this.getSceneAsset(input.assetId)
    if (!current) return null
    const now = new Date().toISOString()
    getDb()
      .prepare(
        `UPDATE ai_studio_scene_assets
         SET approval_status = ?, pilot_qc_accepted = ?, locked_by_human = ?, qc_report_json = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        input.approvalStatus ?? current.approvalStatus,
        input.pilotQcAccepted !== undefined ? (input.pilotQcAccepted ? 1 : 0) : (current.pilotQcAccepted ? 1 : 0),
        input.lockedByHuman !== undefined ? (input.lockedByHuman ? 1 : 0) : (current.lockedByHuman ? 1 : 0),
        input.qcReport !== undefined
          ? (input.qcReport ? JSON.stringify(input.qcReport) : null)
          : (current.qcReport ? JSON.stringify(current.qcReport) : null),
        now,
        current.id,
      )
    getDb().persist()
    const updated = this.getSceneAsset(current.id)
    if (updated) {
      emitSceneAssetChange(getDb(), { kind: 'reviewed', asset: updated })
    }
    return updated
  },

  /**
   * Atualiza o arquivo de mídia de um ativo já salvo (ex.: upgrade automático em segundo plano para 4K/2K),
   * preservando integralmente aprovação, versão, histórico de QC e travas humanas.
   */
  updateSceneAssetMediaFile(input: {
    assetId: string
    localPath: string
    relativePath?: string | null
    sha256: string
    fileSize: number
    mimeType?: string
    width?: number | null
    height?: number | null
  }): AiStudioSceneAssetRecord | null {
    const current = this.getSceneAsset(input.assetId)
    if (!current) return null
    const now = new Date().toISOString()
    getDb()
      .prepare(
        `UPDATE ai_studio_scene_assets
         SET local_path = ?, relative_path = ?, sha256 = ?, file_size = ?, mime_type = ?, width = ?, height = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        input.localPath,
        input.relativePath !== undefined ? input.relativePath : current.relativePath,
        input.sha256,
        input.fileSize,
        input.mimeType ?? current.mimeType,
        input.width !== undefined ? input.width : current.width,
        input.height !== undefined ? input.height : current.height,
        now,
        current.id,
      )
    getDb().persist()
    const updated = this.getSceneAsset(current.id)
    if (updated) {
      emitSceneAssetChange(getDb(), { kind: 'reviewed', asset: updated })
    }
    return updated
  },

  /**
   * Atualiza `scene_id` de ativos de uma mesma cena (por `run_id` + `scene_number`) quando a cena
   * muda de identificação por reclassificação legítima (ex.: B-roll `B02` -> performance `I02`),
   * preservando integralmente o arquivo em disco, SHA-256, versão e aprovação.
   */
  rebindSceneAssetsSceneId(input: {
    runId: string
    ownerUserId?: string
    sceneNumber: number
    fromSceneId: string
    toSceneId: string
    assetRoles?: AiStudioSceneAssetRole[]
  }): number {
    const cleanRunId = input.runId.trim()
    const fromId = input.fromSceneId.trim()
    const toId = input.toSceneId.trim()
    if (!cleanRunId || !fromId || !toId || fromId === toId) return 0
    const db = getDb()
    const owner = input.ownerUserId?.trim() || 'local_default'
    const roles: AiStudioSceneAssetRole[] =
      input.assetRoles && input.assetRoles.length > 0 ? input.assetRoles : ['frame_image']
    const placeholders = roles.map(() => '?').join(', ')
    const countRow = db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM ai_studio_scene_assets
          WHERE run_id = ?
            AND COALESCE(owner_user_id, 'local_default') = ?
            AND scene_number = ?
            AND scene_id = ?
            AND asset_role IN (${placeholders})`,
      )
      .get(cleanRunId, owner, input.sceneNumber, fromId, ...roles) as { cnt?: number } | undefined
    const count = Number(countRow?.cnt ?? 0)
    if (count <= 0) return 0
    const now = new Date().toISOString()
    db.prepare(
      `UPDATE ai_studio_scene_assets
          SET scene_id = ?, updated_at = ?
        WHERE run_id = ?
          AND COALESCE(owner_user_id, 'local_default') = ?
          AND scene_number = ?
          AND scene_id = ?
          AND asset_role IN (${placeholders})`,
    ).run(toId, now, cleanRunId, owner, input.sceneNumber, fromId, ...roles)
    db.persist()
    return count
  },

  /**
   * Lista todos os `podId`s de Pods temporários automatizados (`atlas-pilot-temp-*`) registrados
   * no `ai_studio_cost_ledger`, permitindo separar com exatidão custos automatizados vs Pods manuais
   * mesmo depois de os Pods temporários já terem sido encerrados e excluídos.
   */
  listAutomatedRunpodPodIds(): string[] {
    const rows = getDb()
      .prepare(
        `SELECT metadata_json FROM ai_studio_cost_ledger
         WHERE tool_name = 'comfy_generate_lipsync'`,
      )
      .all() as Array<{ metadata_json: string | null }>
    const ids = new Set<string>()
    const addIfTemp = (podId: unknown, podName: unknown) => {
      if (typeof podId === 'string' && podId.trim() && typeof podName === 'string' && /^atlas-pilot-temp-/i.test(podName.trim())) {
        ids.add(podId.trim())
      }
    }
    for (const row of rows) {
      const meta = parseJson<Record<string, unknown>>(String(row.metadata_json ?? '{}'), {})
      const sel = meta.selectedPod as { id?: unknown; name?: unknown } | undefined
      addIfTemp(sel?.id, sel?.name)
      const stopRep = meta.podStopReport as { podId?: unknown; podName?: unknown } | undefined
      addIfTemp(stopRep?.podId, stopRep?.podName)
      const cleanup = meta.tempPodCleanup as { podId?: unknown; podName?: unknown } | undefined
      addIfTemp(cleanup?.podId, cleanup?.podName)
      const attempts = Array.isArray(meta.attemptHistory)
        ? (meta.attemptHistory as Array<{ podId?: unknown; podName?: unknown }>)
        : []
      for (const att of attempts) {
        addIfTemp(att?.podId, att?.podName)
      }
    }
    return [...ids]
  },

  saveReferenceBatch(batch: ReferenceBatchRecord): ReferenceBatchRecord {
    const db = getDb()
    db.prepare(
      `INSERT INTO ai_studio_reference_batches (
         batch_id, owner_user_id, project_id, run_id, authorization_id,
         approval_mode, status, current_ref_id, current_stage_label,
         payload_json, started_at, updated_at, finished_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(batch_id) DO UPDATE SET
         authorization_id = excluded.authorization_id,
         approval_mode = excluded.approval_mode,
         status = excluded.status,
         current_ref_id = excluded.current_ref_id,
         current_stage_label = excluded.current_stage_label,
         payload_json = excluded.payload_json,
         updated_at = excluded.updated_at,
         finished_at = excluded.finished_at`,
    ).run(
      batch.batchId,
      batch.ownerUserId,
      batch.projectId,
      batch.runId,
      batch.authorizationId ?? '',
      batch.approvalMode,
      batch.status,
      batch.currentRefId,
      batch.currentStageLabel,
      JSON.stringify(batch),
      batch.startedAt,
      batch.updatedAt,
      batch.finishedAt,
    )
    db.persist()
    return batch
  },

  getReferenceBatch(batchId: string): ReferenceBatchRecord | null {
    try {
      const row = getDb()
        .prepare('SELECT payload_json FROM ai_studio_reference_batches WHERE batch_id = ?')
        .get(batchId.trim()) as { payload_json?: string } | undefined
      if (!row?.payload_json) return null
      return parseJson<ReferenceBatchRecord | null>(row.payload_json, null)
    } catch {
      return null
    }
  },

  getLatestReferenceBatchByRun(runId: string, ownerUserId = 'local_default'): ReferenceBatchRecord | null {
    try {
      const row = getDb()
        .prepare(
          `SELECT payload_json FROM ai_studio_reference_batches
           WHERE run_id = ? AND COALESCE(owner_user_id, 'local_default') = ?
           ORDER BY updated_at DESC
           LIMIT 1`,
        )
        .get(runId.trim(), ownerUserId.trim() || 'local_default') as { payload_json?: string } | undefined
      if (!row?.payload_json) return null
      return parseJson<ReferenceBatchRecord | null>(row.payload_json, null)
    } catch {
      return null
    }
  },

  saveSceneFrameBatch(batch: SceneFrameBatchRecord): SceneFrameBatchRecord {
    const db = getDb()
    db.prepare(
      `INSERT INTO ai_studio_scene_frame_batches (
         batch_id, owner_user_id, project_id, run_id, authorization_id,
         approval_mode, status, current_scene_number, current_scene_id, current_stage_label,
         payload_json, started_at, updated_at, finished_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(batch_id) DO UPDATE SET
         authorization_id = excluded.authorization_id,
         approval_mode = excluded.approval_mode,
         status = excluded.status,
         current_scene_number = excluded.current_scene_number,
         current_scene_id = excluded.current_scene_id,
         current_stage_label = excluded.current_stage_label,
         payload_json = excluded.payload_json,
         updated_at = excluded.updated_at,
         finished_at = excluded.finished_at`,
    ).run(
      batch.batchId,
      batch.ownerUserId,
      batch.projectId,
      batch.runId,
      batch.authorizationId ?? '',
      batch.approvalMode,
      batch.status,
      batch.currentSceneNumber,
      batch.currentSceneId,
      batch.currentStageLabel,
      JSON.stringify(batch),
      batch.startedAt,
      batch.updatedAt,
      batch.finishedAt,
    )
    db.persist()
    return batch
  },

  getSceneFrameBatch(batchId: string): SceneFrameBatchRecord | null {
    try {
      const row = getDb()
        .prepare('SELECT payload_json FROM ai_studio_scene_frame_batches WHERE batch_id = ?')
        .get(batchId.trim()) as { payload_json?: string } | undefined
      if (!row?.payload_json) return null
      return parseJson<SceneFrameBatchRecord | null>(row.payload_json, null)
    } catch {
      return null
    }
  },

  getLatestSceneFrameBatchByRun(runId: string, ownerUserId = 'local_default'): SceneFrameBatchRecord | null {
    try {
      const row = getDb()
        .prepare(
          `SELECT payload_json FROM ai_studio_scene_frame_batches
           WHERE run_id = ? AND COALESCE(owner_user_id, 'local_default') = ?
           ORDER BY updated_at DESC
           LIMIT 1`,
        )
        .get(runId.trim(), ownerUserId.trim() || 'local_default') as { payload_json?: string } | undefined
      if (!row?.payload_json) return null
      return parseJson<SceneFrameBatchRecord | null>(row.payload_json, null)
    } catch {
      return null
    }
  },

  ensureComfySceneBatchesTable(): void {
    getDb().exec(`
      CREATE TABLE IF NOT EXISTS ai_studio_comfy_scene_batches (
        batch_id TEXT PRIMARY KEY,
        owner_user_id TEXT NOT NULL DEFAULT 'local_default',
        project_id TEXT NOT NULL,
        run_id TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'queued',
        payload_json TEXT NOT NULL,
        started_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        finished_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_ai_studio_comfy_scene_batches_run
        ON ai_studio_comfy_scene_batches(run_id, updated_at DESC);
    `)
  },

  saveComfySceneBatch(
    batch: import('../../shared/aiStudio/comfySceneBatch').ComfySceneBatchRecord,
  ): import('../../shared/aiStudio/comfySceneBatch').ComfySceneBatchRecord {
    const db = getDb()
    this.ensureComfySceneBatchesTable()
    db.prepare(
      `INSERT INTO ai_studio_comfy_scene_batches (
         batch_id, owner_user_id, project_id, run_id, status,
         payload_json, started_at, updated_at, finished_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(batch_id) DO UPDATE SET
         status = excluded.status,
         payload_json = excluded.payload_json,
         updated_at = excluded.updated_at,
         finished_at = excluded.finished_at`,
    ).run(
      batch.batchId,
      batch.ownerUserId,
      batch.projectId,
      batch.runId,
      batch.status,
      JSON.stringify(batch),
      batch.startedAt,
      batch.updatedAt,
      batch.finishedAt,
    )
    db.persist()
    return batch
  },

  getComfySceneBatch(
    batchId: string,
  ): import('../../shared/aiStudio/comfySceneBatch').ComfySceneBatchRecord | null {
    try {
      this.ensureComfySceneBatchesTable()
      const row = getDb()
        .prepare('SELECT payload_json FROM ai_studio_comfy_scene_batches WHERE batch_id = ?')
        .get(batchId.trim()) as { payload_json?: string } | undefined
      if (!row?.payload_json) return null
      return parseJson<import('../../shared/aiStudio/comfySceneBatch').ComfySceneBatchRecord | null>(
        row.payload_json,
        null,
      )
    } catch {
      return null
    }
  },

  getLatestComfySceneBatchByRun(
    runId: string,
    ownerUserId = 'local_default',
  ): import('../../shared/aiStudio/comfySceneBatch').ComfySceneBatchRecord | null {
    try {
      this.ensureComfySceneBatchesTable()
      const row = getDb()
        .prepare(
          `SELECT payload_json FROM ai_studio_comfy_scene_batches
           WHERE run_id = ? AND COALESCE(owner_user_id, 'local_default') = ?
           ORDER BY updated_at DESC
           LIMIT 1`,
        )
        .get(runId.trim(), ownerUserId.trim() || 'local_default') as { payload_json?: string } | undefined
      if (!row?.payload_json) return null
      return parseJson<import('../../shared/aiStudio/comfySceneBatch').ComfySceneBatchRecord | null>(
        row.payload_json,
        null,
      )
    } catch {
      return null
    }
  },
}

function mapArtistProfileRow(row: Record<string, unknown>): ArtistIdentityProfile {
  const ext = parseJson<Partial<ArtistIdentityProfile>>(
    row.identity_payload_json ? String(row.identity_payload_json) : '{}',
    {},
  )
  const raw: ArtistIdentityProfile = {
    id: String(row.id),
    ownerUserId: String(row.owner_user_id ?? 'local_default'),
    channelId: String(row.channel_id),
    stageName: String(row.stage_name ?? ''),
    formationType: ext.formationType,
    primaryOfficialImagePath: ext.primaryOfficialImagePath,
    permanentCharacterSheetPath: ext.permanentCharacterSheetPath,
    permanentCharacterSheetLocked: ext.permanentCharacterSheetLocked,
    permanentCharacterSheetHistory: ext.permanentCharacterSheetHistory,
    permanentBandSheetPath: ext.permanentBandSheetPath,
    permanentBandSheetLocked: ext.permanentBandSheetLocked,
    permanentBandSheetHistory: ext.permanentBandSheetHistory,
    characterSheetAnalysis: ext.characterSheetAnalysis ?? null,
    bandSheetAnalysis: ext.bandSheetAnalysis ?? null,
    referenceWardrobeIsPermanent: false,
    facialReferencePaths: ext.facialReferencePaths,
    bodyReferencePaths: ext.bodyReferencePaths,
    bandGroupReferencePaths: ext.bandGroupReferencePaths,
    facialIdentityNotes: String(row.facial_identity_notes ?? ''),
    bodyAndAgeNotes: String(row.body_and_age_notes ?? ''),
    immutablePhysicalTraits: ext.immutablePhysicalTraits,
    distinctiveMarks: String(row.distinctive_marks ?? ''),
    tattoos: ext.tattoos,
    musicalIdentity: ext.musicalIdentity,
    artisticMetadata: ext.artisticMetadata,
    wardrobePreferences: ext.wardrobePreferences,
    referenceInstruments: ext.referenceInstruments,
    referenceMicrophones: ext.referenceMicrophones,
    officialReferenceAssets: ext.officialReferenceAssets,
    productionEvaluations: ext.productionEvaluations,
    basePhotoPaths: parseJson<string[]>(String(row.base_photo_paths_json ?? '[]'), []),
    bandMembers: parseJson<ArtistBandMember[]>(String(row.band_members_json ?? '[]'), []),
    durablePreferences: parseJson<string[]>(String(row.durable_preferences_json ?? '[]'), []),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  }
  return normalizeArtistIdentityProfile(raw)
}

function mapSceneAssetRow(row: Record<string, unknown>): AiStudioSceneAssetRecord {
  return {
    id: String(row.id),
    ownerUserId: String(row.owner_user_id ?? 'local_default'),
    projectId: String(row.project_id),
    runId: String(row.run_id),
    sceneNumber: Number(row.scene_number),
    sceneId: String(row.scene_id),
    assetRole: String(row.asset_role) as AiStudioSceneAssetRole,
    version: Number(row.version) || 1,
    localPath: String(row.local_path),
    relativePath: row.relative_path ? String(row.relative_path) : null,
    sha256: String(row.sha256 ?? ''),
    fileSize: Number(row.file_size) || 0,
    mimeType: String(row.mime_type ?? 'application/octet-stream'),
    width: row.width != null ? Number(row.width) : null,
    height: row.height != null ? Number(row.height) : null,
    durationSec: row.duration_sec != null ? Number(row.duration_sec) : null,
    fps: row.fps != null ? Number(row.fps) : null,
    provider: String(row.provider ?? 'manual_import'),
    modelUsed: row.model_used ? String(row.model_used) : null,
    externalJobId: row.external_job_id ? String(row.external_job_id) : null,
    promptUsed: String(row.prompt_used ?? ''),
    creditsUsed: row.credits_used != null ? Number(row.credits_used) : null,
    usdUsed: row.usd_used != null ? Number(row.usd_used) : null,
    sourceOrigins: parseJson<Array<Record<string, unknown>>>(String(row.source_origins_json ?? '[]'), []),
    qcReport: parseJson<Record<string, unknown> | null>(row.qc_report_json ? String(row.qc_report_json) : null, null),
    approvalStatus:
      row.approval_status === 'approved' || row.approval_status === 'rejected'
        ? row.approval_status
        : 'pending',
    pilotQcAccepted: Boolean(row.pilot_qc_accepted),
    lockedByHuman: Boolean(row.locked_by_human),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  }
}

function mapMemoryRow(row: Record<string, unknown>): AiStudioMemoryItem {
  return {
    id: String(row.id),
    ownerUserId: String(row.owner_user_id ?? 'local_default'),
    scope: (row.scope as PersonalMemoryScope) || 'user',
    channelId: row.channel_id ? String(row.channel_id) : null,
    projectId: row.project_id ? String(row.project_id) : null,
    category: String(row.category ?? ''),
    memoryKey: String(row.memory_key ?? ''),
    memoryValue: parseJson<Record<string, unknown>>(String(row.memory_value_json ?? '{}'), {}),
    sourceKind:
      (row.source_kind as AiStudioMemoryItem['sourceKind']) || 'explicit_feedback',
    sourceRefId: row.source_ref_id ? String(row.source_ref_id) : null,
    status: (row.status as PersonalMemoryStatus) || 'candidate',
    userReviewedAt: row.user_reviewed_at ? String(row.user_reviewed_at) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
    deletedAt: row.deleted_at ? String(row.deleted_at) : null,
  }
}

function mapCostLedgerRow(row: Record<string, unknown>): AiStudioCostLedgerEntry {
  return {
    id: String(row.id),
    ownerUserId: String(row.owner_user_id ?? 'local_default'),
    projectId: String(row.project_id),
    runId: String(row.run_id),
    approvalId: String(row.approval_id),
    requestId: String(row.request_id),
    toolName: String(row.tool_name),
    sceneNumber: row.scene_number != null ? Number(row.scene_number) : null,
    referenceId: row.reference_id ? String(row.reference_id) : null,
    generatedImagesCount:
      row.generated_images_count != null ? Number(row.generated_images_count) : 0,
    generatedVideosCount:
      row.generated_videos_count != null ? Number(row.generated_videos_count) : 0,
    comfyJobsCount:
      row.comfy_jobs_count != null ? Number(row.comfy_jobs_count) : 0,
    providerQuotedCredits:
      row.provider_quoted_credits != null ? Number(row.provider_quoted_credits) : null,
    metadata: parseJson<Record<string, unknown>>(String(row.metadata_json ?? '{}'), {}),
    status: (row.status as CostLedgerStatus) || 'reserved',
    isMock: Boolean(row.is_mock),
    reservedCredits: Number(row.reserved_credits) || 0,
    reservedUsd: Number(row.reserved_usd) || 0,
    actualCredits: row.actual_credits != null ? Number(row.actual_credits) : null,
    actualUsd: row.actual_usd != null ? Number(row.actual_usd) : null,
    providerJobId: row.provider_job_id ? String(row.provider_job_id) : null,
    errorCode: row.error_code ? String(row.error_code) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  }
}
