import crypto from 'node:crypto'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'

const require = createRequire(import.meta.url)
const initSqlJs = require('sql.js') as typeof import('sql.js')
import type {
  ArtistBandMember,
  ArtistEquipmentReference,
  ArtistFormationType,
  ArtistIdentityProfile,
  ArtistMusicalIdentity,
  ArtistReferenceAssetRecord,
  ArtistSheetInterpretationReport,
  ArtistTattooSpec,
  ArtistWardrobePreferences,
} from '../../../shared/aiStudio/types'
import { flushDatabasePersist, getDb } from '../../db/database'
import { channelRepository } from '../../repositories/channelRepository'
import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { isImageFileDecodable } from './imageDecodability'

export interface ImportedArtistMediaReceipt {
  sourcePath: string
  isolatedPath: string
  bytes: number
  sha256: string
  sha256MatchesSource: boolean
  decodable: boolean
  width: number | null
  height: number | null
}

export interface ControlledArtistImportResult {
  sourceDbPath: string
  sourceDbSha256Before: string
  sourceDbSha256After: string
  sourceDbUntouched: boolean
  channelId: string
  artistProfileId: string
  ownerUserId: string
  stageName: string
  formationType: ArtistFormationType | null
  isolatedArtistFolderPath: string
  isolatedMediaRootDir: string
  bandMembersCount: number
  tattoosCount: number
  durablePreferencesCount: number
  officialReferenceAssetsCount: number
  artistMemoryItemsImported: Array<{ id: string; category: string; memoryKey: string; status: string }>
  copiedMediaCount: number
  copiedMedia: ImportedArtistMediaReceipt[]
  zeroBetaPathsRemaining: boolean
  remainingExternalPaths: string[]
  targetDbCountsAfterImport: {
    channels: number
    artistProfiles: number
    artistMemories: number
    runs: number
    projects: number
    tracks: number
    editorProjects: number
    costLedger: number
    asyncJobs: number
    referenceBatches: number
    comfySceneBatches: number
    runpodTempPods: number
    comfyBatches: number
    comfyJobs: number
    flowVideoBatches: number
    flowVideoJobs: number
  }
}

function safeTableCount(tableName: string): number {
  try {
    const row = getDb()
      .prepare(`SELECT COUNT(*) AS cnt FROM "${tableName}"`)
      .get() as { cnt?: number } | undefined
    return Number(row?.cnt ?? 0)
  } catch {
    return 0
  }
}

function sha256File(absPath: string): { bytes: number; sha256: string } {
  const buf = fs.readFileSync(absPath)
  return {
    bytes: buf.length,
    sha256: crypto.createHash('sha256').update(buf).digest('hex'),
  }
}

function normalizePathKey(p: string): string {
  // Normaliza C:\Projetos ↔ D:\Projetos (junction Windows) e barras para deduplicação consistente
  return path.resolve(p).replace(/^[cC]:\\Projetos\\/, 'D:\\Projetos\\').toLowerCase()
}

function sanitizeSegment(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 80) || 'item'
}

function isWindowsAbsPath(value: string): boolean {
  return /^[a-zA-Z]:[\\/]/.test(value.trim())
}

function collectFilePaths(value: unknown, out: Set<string>): void {
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (isWindowsAbsPath(trimmed)) out.add(trimmed)
    return
  }
  if (Array.isArray(value)) {
    for (const item of value) collectFilePaths(item, out)
    return
  }
  if (value && typeof value === 'object') {
    for (const v of Object.values(value as Record<string, unknown>)) {
      collectFilePaths(v, out)
    }
  }
}

function rewriteFilePaths<T>(value: T, pathMap: Map<string, string>): T {
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (isWindowsAbsPath(trimmed)) {
      const mapped = pathMap.get(normalizePathKey(trimmed))
      if (mapped) return mapped as unknown as T
    }
    return value
  }
  if (Array.isArray(value)) {
    return value.map((item) => rewriteFilePaths(item, pathMap)) as unknown as T
  }
  if (value && typeof value === 'object') {
    const next: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      next[k] = rewriteFilePaths(v, pathMap)
    }
    return next as T
  }
  return value
}

function deriveRelativeDestPath(sourcePath: string, channelId: string): string {
  const norm = sourcePath.replace(/\\/g, '/')
  const markerIdentity = `/channels/${channelId}/artist-identity/`
  const idxIdentity = norm.toLowerCase().indexOf(markerIdentity.toLowerCase())
  if (idxIdentity >= 0) {
    const rel = norm.slice(idxIdentity + markerIdentity.length)
    return path.join('artist-identity', ...rel.split('/').filter(Boolean))
  }
  const idxArtistFolder = norm.toLowerCase().indexOf('/artist-daniel-de-jesus/')
  if (idxArtistFolder >= 0) {
    const rel = norm.slice(idxArtistFolder + '/artist-daniel-de-jesus/'.length)
    return path.join('master-sheets', ...rel.split('/').filter(Boolean))
  }
  const hash = crypto.createHash('sha1').update(norm.toLowerCase()).digest('hex').slice(0, 8)
  return path.join('extra-media', `${hash}-${sanitizeSegment(path.basename(sourcePath))}`)
}

function queryRows(
  sqlDb: import('sql.js').Database,
  sql: string,
  params: (string | number | null)[] = [],
): Array<Record<string, unknown>> {
  const stmt = sqlDb.prepare(sql)
  try {
    if (params.length > 0) stmt.bind(params)
    const rows: Array<Record<string, unknown>> = []
    while (stmt.step()) {
      rows.push(stmt.getAsObject() as Record<string, unknown>)
    }
    return rows
  } finally {
    stmt.free()
  }
}

/**
 * Importa EXCLUSIVAMENTE a identidade artística de um artista (canal + perfil permanente +
 * mídias copiadas isoladamente + memórias escopadas `scope='artist'`) de um banco de origem
 * lido SOMENTE EM MEMÓRIA (nunca abre o banco de origem para escrita) para o banco ativo
 * isolado do Atlas Dev através dos repositórios oficiais (`channelRepository` + `aiStudioRepository`).
 *
 * NUNCA importa: produções antigas (`ai_studio_runs`), projetos (`projects`), faixas (`music_tracks`),
 * projetos do Editor, filas/lotes, jobs, sessões MCP, tokens, credenciais, ledger financeiro,
 * Pods RunPod ou configurações globais do ambiente de origem.
 */
export async function importArtistIdentityControlled(options: {
  sourceDbPath: string
  targetUserDataDir: string
  artistMatch: { channelId?: string; stageName?: string }
  ownerUserIdOverride?: string | null
}): Promise<ControlledArtistImportResult> {
  const resolvedSourceDb = path.resolve(options.sourceDbPath)
  if (!fs.existsSync(resolvedSourceDb)) {
    throw new Error(`Banco de origem não encontrado: ${resolvedSourceDb}`)
  }

  const sourceHashBefore = sha256File(resolvedSourceDb).sha256
  const SQL = await initSqlJs({
    locateFile: () => require.resolve('sql.js/dist/sql-wasm.wasm'),
  })
  const sourceBytes = fs.readFileSync(resolvedSourceDb)
  const sourceDb = new SQL.Database(sourceBytes)

  try {
    const channelRows = options.artistMatch.channelId
      ? queryRows(sourceDb, 'SELECT * FROM channels WHERE id = ?', [options.artistMatch.channelId])
      : queryRows(sourceDb, 'SELECT * FROM channels WHERE LOWER(name) = LOWER(?)', [
          options.artistMatch.stageName ?? '',
        ])

    if (channelRows.length === 0) {
      throw new Error('Artista/canal não encontrado no banco de origem.')
    }
    const srcChannel = channelRows[0]!
    const srcChannelId = String(srcChannel.id)

    const profileRows = queryRows(sourceDb, 'SELECT * FROM artist_profiles WHERE channel_id = ?', [
      srcChannelId,
    ])
    if (profileRows.length === 0) {
      throw new Error(`Perfil permanente de identidade não encontrado para o canal "${srcChannelId}".`)
    }
    const srcProfile = profileRows[0]!

    // Somente memórias confirmadas de escopo `artist` deste canal (zero memórias de projetos antigos)
    const artistMemoryRows = queryRows(
      sourceDb,
      "SELECT * FROM ai_studio_memory_items WHERE scope = 'artist' AND channel_id = ? AND deleted_at IS NULL AND status = 'confirmed'",
      [srcChannelId],
    )

    const ownerUserId =
      options.ownerUserIdOverride?.trim() || String(srcProfile.owner_user_id || 'local_default')
    const basePhotoPathsRaw = JSON.parse(String(srcProfile.base_photo_paths_json || '[]')) as string[]
    const bandMembersRaw = JSON.parse(
      String(srcProfile.band_members_json || '[]'),
    ) as ArtistBandMember[]
    const durablePreferencesRaw = JSON.parse(
      String(srcProfile.durable_preferences_json || '[]'),
    ) as string[]
    const payloadRaw = JSON.parse(String(srcProfile.identity_payload_json || '{}')) as Record<
      string,
      unknown
    >

    // Remove qualquer histórico de avaliações de produções antigas do Beta
    payloadRaw.productionEvaluations = []

    // Coleta todos os arquivos referenciados pela identidade do artista
    const allReferencedPaths = new Set<string>()
    collectFilePaths(basePhotoPathsRaw, allReferencedPaths)
    collectFilePaths(bandMembersRaw, allReferencedPaths)
    collectFilePaths(payloadRaw, allReferencedPaths)
    if (typeof srcChannel.avatar_path === 'string' && isWindowsAbsPath(srcChannel.avatar_path)) {
      allReferencedPaths.add(srcChannel.avatar_path.trim())
    }

    const isolatedMediaRootDir = path.resolve(
      options.targetUserDataDir,
      'channels',
      sanitizeSegment(srcChannelId),
      'artist-identity-imported',
    )
    const isolatedArtistFolderPath = path.join(isolatedMediaRootDir, 'master-sheets')
    fs.mkdirSync(isolatedArtistFolderPath, { recursive: true })

    // Copia cada mídia para o workspace isolado com validação SHA-256 + decodificação real de pixels
    const pathMap = new Map<string, string>()
    const copiedMedia: ImportedArtistMediaReceipt[] = []
    const seenNormKeys = new Set<string>()

    for (const origRaw of allReferencedPaths) {
      const normKey = normalizePathKey(origRaw)
      if (seenNormKeys.has(normKey)) continue
      seenNormKeys.add(normKey)

      const resolvedOrig = path.resolve(origRaw)
      if (!fs.existsSync(resolvedOrig) || !fs.statSync(resolvedOrig).isFile()) {
        throw new Error(`Mídia permanente obrigatória ausente no disco de origem: ${origRaw}`)
      }

      const relDest = deriveRelativeDestPath(resolvedOrig, srcChannelId)
      const destPath = path.resolve(isolatedMediaRootDir, relDest)
      fs.mkdirSync(path.dirname(destPath), { recursive: true })
      fs.copyFileSync(resolvedOrig, destPath)

      const srcDigest = sha256File(resolvedOrig)
      const destDigest = sha256File(destPath)
      const sha256MatchesSource =
        srcDigest.sha256 === destDigest.sha256 && srcDigest.bytes === destDigest.bytes
      if (!sha256MatchesSource) {
        throw new Error(`Falha de integridade SHA-256 ao copiar mídia isolada: ${destPath}`)
      }

      const decodableRes = isImageFileDecodable(destPath)
      if (!decodableRes.decodable) {
        throw new Error(
          `Mídia copiada falhou na validação real de decodificação: ${destPath} (${decodableRes.reason ?? 'unknown'})`,
        )
      }

      pathMap.set(normKey, destPath)
      copiedMedia.push({
        sourcePath: origRaw,
        isolatedPath: destPath,
        bytes: destDigest.bytes,
        sha256: destDigest.sha256,
        sha256MatchesSource,
        decodable: decodableRes.decodable,
        width: decodableRes.width ?? null,
        height: decodableRes.height ?? null,
      })
    }

    // Reescreve 100% dos caminhos para apontar exclusivamente às cópias isoladas do piloto
    const rewrittenBasePhotos = rewriteFilePaths(basePhotoPathsRaw, pathMap)
    const rewrittenBandMembers = rewriteFilePaths(bandMembersRaw, pathMap)
    const rewrittenPayload = rewriteFilePaths(payloadRaw, pathMap)
    const rewrittenAvatarPath =
      typeof srcChannel.avatar_path === 'string' && srcChannel.avatar_path.trim()
        ? rewriteFilePaths(srcChannel.avatar_path.trim(), pathMap)
        : ''

    // Verifica que ZERO caminhos remanescentes apontam para fora do diretório isolado do piloto
    const remainingPathsCheck = new Set<string>()
    collectFilePaths(rewrittenBasePhotos, remainingPathsCheck)
    collectFilePaths(rewrittenBandMembers, remainingPathsCheck)
    collectFilePaths(rewrittenPayload, remainingPathsCheck)
    if (rewrittenAvatarPath && isWindowsAbsPath(rewrittenAvatarPath)) {
      remainingPathsCheck.add(rewrittenAvatarPath)
    }
    const isolatedRootLower = isolatedMediaRootDir.toLowerCase()
    const remainingExternalPaths = [...remainingPathsCheck].filter(
      (p) => !path.resolve(p).toLowerCase().startsWith(isolatedRootLower),
    )
    if (remainingExternalPaths.length > 0) {
      throw new Error(
        `ISOLATION_VIOLATION: Caminhos externos permaneceram após reescrita: ${remainingExternalPaths.join(', ')}`,
      )
    }

    // Persiste o canal/artista através do channelRepository oficial (sem alterar projetos/runs)
    const existingChannels = channelRepository.list({ channelType: 'music' })
    const existingByName = existingChannels.find(
      (c) => c.name.trim().toLowerCase() === String(srcChannel.name || '').trim().toLowerCase(),
    )
    let targetChannel = existingByName ?? null
    if (!targetChannel) {
      targetChannel = channelRepository.create({
        name: String(srcChannel.name || srcProfile.stage_name || 'Artista').trim(),
        description: String(srcChannel.description || ''),
        avatarPath: rewrittenAvatarPath,
        nicheId: null,
        youtubeUrl: String(srcChannel.youtube_url || ''),
        color: String(srcChannel.color || '#35e58b'),
        channelType: 'music',
        active: Boolean(srcChannel.active ?? 1),
        folderPath: isolatedArtistFolderPath,
      })
    } else {
      channelRepository.update(targetChannel.id, {
        description: String(srcChannel.description || targetChannel.description),
        avatarPath: rewrittenAvatarPath,
        color: String(srcChannel.color || targetChannel.color || '#35e58b'),
        folderPath: isolatedArtistFolderPath,
      })
      targetChannel = channelRepository.get(targetChannel.id)!
    }

    // Persiste o perfil completo de identidade artística através do aiStudioRepository oficial
    const savedProfile: ArtistIdentityProfile = aiStudioRepository.upsertArtistProfile({
      ownerUserId,
      channelId: targetChannel.id,
      stageName: String(srcProfile.stage_name || targetChannel.name).trim(),
      formationType: (rewrittenPayload.formationType as ArtistFormationType | undefined) ?? undefined,
      primaryOfficialImagePath:
        (rewrittenPayload.primaryOfficialImagePath as string | null | undefined) ?? null,
      permanentCharacterSheetPath:
        (rewrittenPayload.permanentCharacterSheetPath as string | null | undefined) ?? null,
      permanentCharacterSheetLocked: Boolean(rewrittenPayload.permanentCharacterSheetLocked),
      permanentCharacterSheetHistory:
        (rewrittenPayload.permanentCharacterSheetHistory as ArtistReferenceAssetRecord[] | undefined) ??
        [],
      permanentBandSheetPath:
        (rewrittenPayload.permanentBandSheetPath as string | null | undefined) ?? null,
      permanentBandSheetLocked: Boolean(rewrittenPayload.permanentBandSheetLocked),
      permanentBandSheetHistory:
        (rewrittenPayload.permanentBandSheetHistory as ArtistReferenceAssetRecord[] | undefined) ??
        [],
      characterSheetAnalysis:
        (rewrittenPayload.characterSheetAnalysis as ArtistSheetInterpretationReport | null | undefined) ??
        null,
      bandSheetAnalysis:
        (rewrittenPayload.bandSheetAnalysis as ArtistSheetInterpretationReport | null | undefined) ??
        null,
      explicitUserCharacterSheetReplace: true,
      explicitUserBandSheetReplace: true,
      actor: 'user',
      facialReferencePaths:
        (rewrittenPayload.facialReferencePaths as string[] | undefined) ?? [],
      bodyReferencePaths: (rewrittenPayload.bodyReferencePaths as string[] | undefined) ?? [],
      bandGroupReferencePaths:
        (rewrittenPayload.bandGroupReferencePaths as string[] | undefined) ?? [],
      facialIdentityNotes: String(srcProfile.facial_identity_notes || ''),
      bodyAndAgeNotes: String(srcProfile.body_and_age_notes || ''),
      immutablePhysicalTraits:
        typeof rewrittenPayload.immutablePhysicalTraits === 'string'
          ? rewrittenPayload.immutablePhysicalTraits
          : undefined,
      distinctiveMarks: String(srcProfile.distinctive_marks || ''),
      tattoos: (rewrittenPayload.tattoos as ArtistTattooSpec[] | undefined) ?? [],
      musicalIdentity:
        (rewrittenPayload.musicalIdentity as ArtistMusicalIdentity | undefined) ?? undefined,
      wardrobePreferences:
        (rewrittenPayload.wardrobePreferences as ArtistWardrobePreferences | undefined) ?? undefined,
      referenceInstruments:
        (rewrittenPayload.referenceInstruments as ArtistEquipmentReference[] | undefined) ?? [],
      referenceMicrophones:
        (rewrittenPayload.referenceMicrophones as ArtistEquipmentReference[] | undefined) ?? [],
      officialReferenceAssets:
        (rewrittenPayload.officialReferenceAssets as ArtistReferenceAssetRecord[] | undefined) ?? [],
      productionEvaluations: [],
      basePhotoPaths: rewrittenBasePhotos,
      bandMembers: rewrittenBandMembers,
      durablePreferences: durablePreferencesRaw,
    })

    // Persiste somente as memórias confirmadas de escopo `artist` deste canal (idempotente por memoryKey)
    const existingMemories = aiStudioRepository.listMemoryItems({
      ownerUserId,
      scope: 'artist',
      channelId: targetChannel.id,
      includeCandidates: true,
    })
    const importedMemories: Array<{ id: string; category: string; memoryKey: string; status: string }> = []
    for (const row of artistMemoryRows) {
      const memKey = String(row.memory_key || '').trim()
      const category = String(row.category || 'continuity').trim()
      if (!memKey) continue
      const existing = existingMemories.find((m) => m.memoryKey === memKey)
      if (existing) {
        importedMemories.push({
          id: existing.id,
          category: existing.category,
          memoryKey: existing.memoryKey,
          status: existing.status,
        })
        continue
      }
      const val = JSON.parse(String(row.memory_value_json || '{}')) as Record<string, unknown>
      const saved = aiStudioRepository.recordMemoryItem({
        ownerUserId,
        scope: 'artist',
        channelId: targetChannel.id,
        category,
        memoryKey: memKey,
        memoryValue: val,
        sourceKind: 'explicit_feedback',
        status: 'confirmed',
      })
      importedMemories.push({
        id: saved.id,
        category: saved.category,
        memoryKey: saved.memoryKey,
        status: saved.status,
      })
    }

    flushDatabasePersist()

    const sourceHashAfter = sha256File(resolvedSourceDb).sha256

    return {
      sourceDbPath: resolvedSourceDb,
      sourceDbSha256Before: sourceHashBefore,
      sourceDbSha256After: sourceHashAfter,
      sourceDbUntouched: sourceHashBefore === sourceHashAfter,
      channelId: targetChannel.id,
      artistProfileId: savedProfile.id,
      ownerUserId,
      stageName: savedProfile.stageName,
      formationType: savedProfile.formationType ?? null,
      isolatedArtistFolderPath,
      isolatedMediaRootDir,
      bandMembersCount: savedProfile.bandMembers.length,
      tattoosCount: savedProfile.tattoos?.length ?? 0,
      durablePreferencesCount: savedProfile.durablePreferences.length,
      officialReferenceAssetsCount: savedProfile.officialReferenceAssets?.length ?? 0,
      artistMemoryItemsImported: importedMemories,
      copiedMediaCount: copiedMedia.length,
      copiedMedia,
      zeroBetaPathsRemaining: remainingExternalPaths.length === 0,
      remainingExternalPaths,
      targetDbCountsAfterImport: {
        channels: safeTableCount('channels'),
        artistProfiles: aiStudioRepository.listAllArtistProfiles(ownerUserId).length,
        artistMemories: safeTableCount('ai_studio_memory_items'),
        runs: safeTableCount('ai_studio_runs'),
        projects: safeTableCount('projects'),
        tracks: safeTableCount('music_tracks'),
        editorProjects: safeTableCount('editor_projects'),
        costLedger: safeTableCount('ai_studio_cost_ledger'),
        asyncJobs: safeTableCount('ai_studio_async_jobs'),
        referenceBatches: safeTableCount('ai_studio_reference_batches'),
        comfySceneBatches: safeTableCount('ai_studio_comfy_scene_batches'),
        runpodTempPods: safeTableCount('ai_studio_runpod_temp_pods'),
        comfyBatches: safeTableCount('comfy_batches'),
        comfyJobs: safeTableCount('comfy_jobs'),
        flowVideoBatches: safeTableCount('flow_video_batches'),
        flowVideoJobs: safeTableCount('flow_video_jobs'),
      },
    }
  } finally {
    sourceDb.close()
  }
}
