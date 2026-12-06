import crypto from 'node:crypto'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AppDatabase, Stmt } from '../../db/database'
import { createIsolatedTestDb } from './aiStudioTestDb'

const require = createRequire(import.meta.url)
const initSqlJs = require('sql.js') as typeof import('sql.js')

let activeDb: AppDatabase | null = null
let activePersistFile: string | null = null
let activeRawDb: import('sql.js').Database | null = null
let tempRoot = ''

function persistActiveFileNow(): void {
  if (!activeRawDb || !activePersistFile) return
  fs.mkdirSync(path.dirname(activePersistFile), { recursive: true })
  const data = Buffer.from(activeRawDb.export())
  const tmpPath = `${activePersistFile}.tmp`
  fs.writeFileSync(tmpPath, data)
  fs.renameSync(tmpPath, activePersistFile)
}

async function openFileBackedAppDb(dbPath: string): Promise<AppDatabase> {
  const SQL = await initSqlJs({
    locateFile: () => require.resolve('sql.js/dist/sql-wasm.wasm'),
  })
  const raw = fs.existsSync(dbPath)
    ? new SQL.Database(fs.readFileSync(dbPath))
    : new SQL.Database()
  activeRawDb = raw
  activePersistFile = dbPath
  return {
    exec(sql: string) {
      raw.run(sql)
      persistActiveFileNow()
    },
    prepare(sql: string): Stmt {
      return {
        run(...params: unknown[]) {
          raw.run(sql, params as never[])
          persistActiveFileNow()
        },
        get(...params: unknown[]) {
          const stmt = raw.prepare(sql)
          try {
            stmt.bind(params as never[])
            return stmt.step() ? (stmt.getAsObject() as Record<string, unknown>) : undefined
          } finally {
            stmt.free()
          }
        },
        all(...params: unknown[]) {
          const stmt = raw.prepare(sql)
          try {
            stmt.bind(params as never[])
            const rows: Record<string, unknown>[] = []
            while (stmt.step()) {
              rows.push(stmt.getAsObject() as Record<string, unknown>)
            }
            return rows
          } finally {
            stmt.free()
          }
        },
      }
    },
    persist: persistActiveFileNow,
  }
}

function closeFileBackedAppDb(): void {
  if (activeRawDb) {
    persistActiveFileNow()
    activeRawDb.close()
    activeRawDb = null
  }
  activePersistFile = null
  activeDb = null
}

vi.mock('../../db/database', async () => {
  const actual = await vi.importActual<typeof import('../../db/database')>('../../db/database')
  return {
    ...actual,
    getDb: () => {
      if (!activeDb) throw new Error('Test DB not initialized')
      return activeDb
    },
    flushDatabasePersist: () => {
      persistActiveFileNow()
      activeDb?.persist()
    },
  }
})

vi.mock('../../paths', () => ({
  getUserDataPath: () => tempRoot || os.tmpdir(),
  getDatabasePath: () => path.join(tempRoot || os.tmpdir(), 'atlas-pilot-import-test.db'),
  getMainDir: () => path.resolve(process.cwd(), 'dist-electron'),
}))

import {
  ATLAS_DEV_PILOT_BADGE_LABEL,
  ATLAS_DEV_PILOT_SHORT_LABEL,
  resolveAtlasRuntimeEnvironment,
} from '../../../shared/runtimeEnvironment'
import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { channelRepository } from '../../repositories/channelRepository'
import { auditArtistIdentityReadiness } from '../../../shared/aiStudio/artistIdentityContinuity'
import { importArtistIdentityControlled } from './pilotArtistIdentityImport'

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let i = 0; i < 256; i++) {
    let c = i
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
    table[i] = c >>> 0
  }
  return table
})()

function pngChunk(type: string, data: Buffer): Buffer {
  const typeBuf = Buffer.from(type, 'ascii')
  const lenBuf = Buffer.alloc(4)
  lenBuf.writeUInt32BE(data.length, 0)
  const crcInput = Buffer.concat([typeBuf, data])
  let crc = 0xffffffff
  for (let i = 0; i < crcInput.length; i++) {
    crc = CRC_TABLE[(crc ^ crcInput[i]!) & 0xff]! ^ (crc >>> 8)
  }
  const crcBuf = Buffer.alloc(4)
  crcBuf.writeUInt32BE((crc ^ 0xffffffff) >>> 0, 0)
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf])
}

function makeRealDecodablePng(width = 16, height = 16, r = 53, g = 229, b = 139): Buffer {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 2 // RGB
  const rawScanlines = Buffer.alloc((1 + width * 3) * height)
  for (let y = 0; y < height; y++) {
    const rowStart = y * (1 + width * 3)
    rawScanlines[rowStart] = 0
    for (let x = 0; x < width; x++) {
      const px = rowStart + 1 + x * 3
      rawScanlines[px] = r
      rawScanlines[px + 1] = g
      rawScanlines[px + 2] = b
    }
  }
  const idat = zlib.deflateSync(rawScanlines)
  return Buffer.concat([sig, pngChunk('IHDR', ihdr), pngChunk('IDAT', idat), pngChunk('IEND', Buffer.alloc(0))])
}

function sha256(filePath: string): string {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex')
}

describe('P01 — Identificação visual de ambiente + importação controlada de artista', () => {
  afterEach(() => {
    closeFileBackedAppDb()
    if (tempRoot && fs.existsSync(tempRoot)) {
      fs.rmSync(tempRoot, { recursive: true, force: true })
    }
    tempRoot = ''
  })

  it('exibe ATLAS STUDIO — DEV | PILOTO apenas em ambiente Dev Piloto e nunca em Produção ou Beta normal', () => {
    const prod = resolveAtlasRuntimeEnvironment(
      { ATLAS_PILOT_ENVIRONMENT: 'dev_pilot', ATLAS_USER_DATA_DIR: 'D:\\tmp' },
      true,
    )
    expect(prod.kind).toBe('production')
    expect(prod.isDevPilot).toBe(false)
    expect(prod.badgeLabel).toBeNull()
    expect(prod.windowTitlePrefix).toBe('Atlas Studio')

    const betaNormal = resolveAtlasRuntimeEnvironment(
      { ATLAS_USER_DATA_DIR: 'D:\\Projetos\\AtlasStudio-Piloto\\user-data' },
      false,
    )
    expect(betaNormal.kind).toBe('beta_isolated')
    expect(betaNormal.isDevPilot).toBe(false)
    expect(betaNormal.badgeLabel).toBeNull()
    expect(betaNormal.windowTitlePrefix).toBe('Atlas Studio · BETA PILOTO ISOLADO')

    const devLocal = resolveAtlasRuntimeEnvironment({}, false)
    expect(devLocal.kind).toBe('dev_local')
    expect(devLocal.isDevPilot).toBe(false)
    expect(devLocal.badgeLabel).toBeNull()
    expect(devLocal.windowTitlePrefix).toBe('Atlas Studio')

    const vitestIsolated = resolveAtlasRuntimeEnvironment(
      {
        ATLAS_ISOLATED_TEST_INSTANCE: '1',
        ATLAS_USER_DATA_DIR: 'D:\\tmp\\vitest',
        VITEST: 'true',
      },
      false,
    )
    expect(vitestIsolated.isDevPilot).toBe(false)
    expect(vitestIsolated.badgeLabel).toBeNull()

    const devPilotExplicit = resolveAtlasRuntimeEnvironment(
      {
        ATLAS_PILOT_ENVIRONMENT: 'dev_pilot',
        ATLAS_USER_DATA_DIR: 'D:\\Projetos\\AtlasStudio-Lab-Pilot\\pilot-2026-12-06\\user-data',
      },
      false,
    )
    expect(devPilotExplicit.kind).toBe('dev_pilot')
    expect(devPilotExplicit.isDevPilot).toBe(true)
    expect(devPilotExplicit.isIsolatedBeta).toBe(false)
    expect(devPilotExplicit.badgeLabel).toBe(ATLAS_DEV_PILOT_BADGE_LABEL)
    expect(devPilotExplicit.shortBadgeLabel).toBe(ATLAS_DEV_PILOT_SHORT_LABEL)
    expect(devPilotExplicit.windowTitlePrefix).toBe(ATLAS_DEV_PILOT_BADGE_LABEL)

    const devPilotImplicit = resolveAtlasRuntimeEnvironment(
      {
        ATLAS_ISOLATED_TEST_INSTANCE: '1',
        ATLAS_USER_DATA_DIR: 'D:\\Projetos\\AtlasStudio-Lab-Pilot\\pilot-2026-12-06\\user-data',
      },
      false,
    )
    expect(devPilotImplicit.kind).toBe('dev_pilot')
    expect(devPilotImplicit.isDevPilot).toBe(true)
    expect(devPilotImplicit.badgeLabel).toBe(ATLAS_DEV_PILOT_BADGE_LABEL)
  })

  it('importa exclusivamente identidade artística com cópia isolada, zero alteração na origem e persistência após fechar/reabrir', async () => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-p01-artist-import-'))
    const betaDir = path.join(tempRoot, 'fake-beta')
    const betaMediaDir = path.join(betaDir, 'artist-daniel-de-jesus')
    const betaChannelMediaDir = path.join(betaDir, 'user-data', 'channels', 'ch-daniel-src', 'artist-identity')
    const targetUserDataDir = path.join(tempRoot, 'pilot-user-data')
    fs.mkdirSync(betaMediaDir, { recursive: true })
    fs.mkdirSync(betaChannelMediaDir, { recursive: true })
    fs.mkdirSync(targetUserDataDir, { recursive: true })

    const charSheetSrc = path.join(betaMediaDir, 'character-sheet.png')
    const bandSheetSrc = path.join(betaMediaDir, 'band-sheet.png')
    const primarySrc = path.join(betaMediaDir, 'primary.png')
    const musicianSrc = path.join(betaChannelMediaDir, 'musician-rodrigo.png')
    fs.writeFileSync(charSheetSrc, makeRealDecodablePng(32, 32, 200, 160, 120))
    fs.writeFileSync(bandSheetSrc, makeRealDecodablePng(64, 32, 120, 180, 220))
    fs.writeFileSync(primarySrc, makeRealDecodablePng(24, 24, 90, 210, 140))
    fs.writeFileSync(musicianSrc, makeRealDecodablePng(20, 20, 140, 140, 200))

    // Cria banco de origem sintético contendo artista + produção antiga + projeto + ledger + job
    const sourceDbPath = path.join(betaDir, 'user-data', 'atlas-studio.db')
    const templateMem = await createIsolatedTestDb()
    // Exporta schema completo criando DB real via openFileBackedAppDb depois de clonar schema
    activeDb = templateMem
    const ownerId = 'user-real-owner-uuid'
    const now = new Date().toISOString()
    templateMem
      .prepare(
        `INSERT INTO channels (id, name, description, avatar_path, niche_id, youtube_url, color, channel_type, active, folder_path, created_at, updated_at)
         VALUES (?, ?, ?, ?, NULL, '', '#35e58b', 'music', 1, ?, ?, ?)`,
      )
      .run('ch-daniel-src', 'Daniel de Jesus', 'Artista gospel sertanejo', primarySrc, betaMediaDir, now, now)

    aiStudioRepository.upsertArtistProfile({
      ownerUserId: ownerId,
      channelId: 'ch-daniel-src',
      stageName: 'Daniel de Jesus',
      formationType: 'band',
      primaryOfficialImagePath: primarySrc,
      permanentCharacterSheetPath: charSheetSrc,
      permanentCharacterSheetLocked: true,
      permanentBandSheetPath: bandSheetSrc,
      permanentBandSheetLocked: true,
      facialIdentityNotes: 'Rosto preservado',
      bodyAndAgeNotes: 'Porte médio',
      distinctiveMarks: 'Tatuagem discreta no pescoço',
      tattoos: [
        {
          id: 'tat-1',
          location: 'pescoço lado direito',
          description: 'Escrita fina',
          mandatoryVisibility: 'preserve_if_visible',
        },
      ],
      bandMembers: [
        {
          id: 'mb-1',
          name: 'Rodrigo Lima',
          role: 'guitarra',
          instrument: 'Telecaster',
          stagePosition: 'esquerda',
          primaryPhotoPath: musicianSrc,
          characterSheetPath: musicianSrc,
          appearanceNotes: 'Jaqueta escura',
          wardrobeLock: 'Palco ao vivo',
          isRequiredInWideShots: true,
        },
      ],
      referenceMicrophones: [
        {
          id: 'mic-1',
          name: 'Shure SM58 sem fio',
          category: 'microphone',
          description: 'Microfone preto fosco com globo metálico',
          mandatory: true,
        },
      ],
      durablePreferences: ['Manter identidade fiel do cantor'],
      productionEvaluations: [
        {
          id: 'old-beta-eval',
          runId: 'old-beta-run',
          projectId: 'old-beta-project',
          productionTitle: 'A Morte Vencida (Beta)',
          wardrobeSummary: 'Terno escuro de palco',
          rating: 5,
          notes: 'Produção antiga que não deve ser copiada',
          createdAt: now,
        },
      ],
      explicitUserCharacterSheetReplace: true,
      explicitUserBandSheetReplace: true,
      actor: 'user',
    })

    aiStudioRepository.recordMemoryItem({
      ownerUserId: ownerId,
      scope: 'artist',
      channelId: 'ch-daniel-src',
      category: 'continuity',
      memoryKey: 'neck-tattoo',
      memoryValue: { note: 'Preservar tatuagem do pescoço' },
      sourceKind: 'explicit_feedback',
      status: 'confirmed',
    })
    aiStudioRepository.recordMemoryItem({
      ownerUserId: ownerId,
      scope: 'project',
      channelId: 'ch-daniel-src',
      projectId: 'old-beta-project',
      category: 'style',
      memoryKey: 'old-project-only-memory',
      memoryValue: { note: 'NUNCA importar memória de projeto antigo' },
      sourceKind: 'explicit_feedback',
      status: 'confirmed',
    })

    // Cria o banco sintético de origem em disco contendo artista + memórias + registros antigos do Beta
    // (runs, projects, ledger, jobs, pods) que JAMAIS podem ser importados para o ambiente piloto.
    const SQL = await initSqlJs({
      locateFile: () => require.resolve('sql.js/dist/sql-wasm.wasm'),
    })
    const srcRaw = new SQL.Database()
    srcRaw.run(`
      CREATE TABLE channels (id TEXT PRIMARY KEY, name TEXT, description TEXT, avatar_path TEXT, niche_id TEXT, youtube_url TEXT, color TEXT, channel_type TEXT, active INTEGER, folder_path TEXT, created_at TEXT, updated_at TEXT);
      CREATE TABLE artist_profiles (id TEXT PRIMARY KEY, owner_user_id TEXT, channel_id TEXT, stage_name TEXT, facial_identity_notes TEXT, body_and_age_notes TEXT, distinctive_marks TEXT, base_photo_paths_json TEXT, band_members_json TEXT, durable_preferences_json TEXT, identity_payload_json TEXT, created_at TEXT, updated_at TEXT);
      CREATE TABLE ai_studio_memory_items (id TEXT PRIMARY KEY, owner_user_id TEXT, scope TEXT, channel_id TEXT, project_id TEXT, category TEXT, memory_key TEXT, memory_value_json TEXT, source_kind TEXT, status TEXT, deleted_at TEXT, created_at TEXT, updated_at TEXT);
      CREATE TABLE projects (id TEXT PRIMARY KEY, name TEXT, channel_id TEXT, created_at TEXT);
      CREATE TABLE ai_studio_runs (id TEXT PRIMARY KEY, owner_user_id TEXT, project_id TEXT, channel_id TEXT, status TEXT, created_at TEXT);
      CREATE TABLE ai_studio_cost_ledger (id TEXT PRIMARY KEY, run_id TEXT, estimated_usd REAL, created_at TEXT);
      CREATE TABLE ai_studio_runpod_temp_pods (id TEXT PRIMARY KEY, run_id TEXT, pod_id TEXT, created_at TEXT);
    `)
    const chRow = templateMem.prepare('SELECT * FROM channels WHERE id = ?').get('ch-daniel-src')!
    srcRaw.run(
      'INSERT INTO channels VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [
        chRow.id, chRow.name, chRow.description, chRow.avatar_path, chRow.niche_id,
        chRow.youtube_url, chRow.color, chRow.channel_type, chRow.active, chRow.folder_path,
        chRow.created_at, chRow.updated_at,
      ] as never[],
    )
    const profRow = templateMem.prepare('SELECT * FROM artist_profiles WHERE channel_id = ?').get('ch-daniel-src')!
    srcRaw.run(
      'INSERT INTO artist_profiles VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [
        profRow.id, profRow.owner_user_id, profRow.channel_id, profRow.stage_name,
        profRow.facial_identity_notes, profRow.body_and_age_notes, profRow.distinctive_marks,
        profRow.base_photo_paths_json, profRow.band_members_json, profRow.durable_preferences_json,
        profRow.identity_payload_json, profRow.created_at, profRow.updated_at,
      ] as never[],
    )
    for (const mem of templateMem.prepare('SELECT * FROM ai_studio_memory_items').all()) {
      srcRaw.run(
        'INSERT INTO ai_studio_memory_items VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [
          mem.id, mem.owner_user_id, mem.scope, mem.channel_id, mem.project_id,
          mem.category, mem.memory_key, mem.memory_value_json, mem.source_kind,
          mem.status, mem.deleted_at, mem.created_at, mem.updated_at,
        ] as never[],
      )
    }
    srcRaw.run("INSERT INTO projects VALUES ('old-beta-project', 'A Morte Vencida', 'ch-daniel-src', ?)", [now])
    srcRaw.run("INSERT INTO ai_studio_runs VALUES ('old-beta-run', ?, 'old-beta-project', 'ch-daniel-src', 'completed', ?)", [ownerId, now])
    srcRaw.run("INSERT INTO ai_studio_cost_ledger VALUES ('old-cost-1', 'old-beta-run', 1.5, ?)", [now])
    srcRaw.run("INSERT INTO ai_studio_runpod_temp_pods VALUES ('old-pod-1', 'old-beta-run', 'pod-xyz', ?)", [now])
    fs.writeFileSync(sourceDbPath, Buffer.from(srcRaw.export()))
    srcRaw.close()

    // Cria banco alvo LIMPO em disco (file-backed) com migrações completas
    const targetDbPath = path.join(targetUserDataDir, 'atlas-studio.db')
    const cleanTargetMem = await createIsolatedTestDb()
    // Exporta template migrado vazio para o arquivo alvo
    const rawClean = new SQL.Database()
    // Copia estrutura via SQLite master de cleanTargetMem
    const ddlRows = cleanTargetMem
      .prepare("SELECT sql FROM sqlite_master WHERE type IN ('table','index') AND sql IS NOT NULL AND name NOT LIKE 'sqlite_%'")
      .all()
    for (const r of ddlRows) {
      rawClean.run(String(r.sql))
    }
    fs.writeFileSync(targetDbPath, Buffer.from(rawClean.export()))
    rawClean.close()

    // Abre o banco alvo real em disco e executa importação controlada
    activeDb = await openFileBackedAppDb(targetDbPath)

    const result = await importArtistIdentityControlled({
      sourceDbPath,
      targetUserDataDir,
      artistMatch: { stageName: 'Daniel de Jesus' },
    })

    expect(result.sourceDbUntouched).toBe(true)
    expect(result.sourceDbSha256Before).toBe(result.sourceDbSha256After)
    expect(result.zeroBetaPathsRemaining).toBe(true)
    expect(result.remainingExternalPaths).toEqual([])
    expect(result.copiedMediaCount).toBe(4)
    expect(result.copiedMedia.every((m) => m.sha256MatchesSource && m.decodable)).toBe(true)
    expect(result.bandMembersCount).toBe(1)
    expect(result.tattoosCount).toBe(1)
    expect(result.durablePreferencesCount).toBe(1)
    expect(result.artistMemoryItemsImported).toHaveLength(1)
    expect(result.artistMemoryItemsImported[0]!.memoryKey).toBe('neck-tattoo')

    // Isolamento total: zero produções, projetos, faixas, editor, ledger, jobs ou pods
    expect(result.targetDbCountsAfterImport).toMatchObject({
      channels: 1,
      artistProfiles: 1,
      artistMemories: 1,
      runs: 0,
      projects: 0,
      tracks: 0,
      editorProjects: 0,
      costLedger: 0,
      asyncJobs: 0,
      referenceBatches: 0,
      comfySceneBatches: 0,
      runpodTempPods: 0,
    })

    // Altera cópia isolada e prova que o arquivo original da origem permanece 100% intacto
    const origCharHash = sha256(charSheetSrc)
    const copiedChar = result.copiedMedia.find((m) => m.sourcePath === charSheetSrc)!
    fs.appendFileSync(copiedChar.isolatedPath, Buffer.from([0x00]))
    expect(sha256(charSheetSrc)).toBe(origCharHash)

    // Fecha e REABRE o banco alvo do disco para provar persistência real
    closeFileBackedAppDb()
    activeDb = await openFileBackedAppDb(targetDbPath)

    const reopenedChannels = channelRepository.list({ channelType: 'music' })
    expect(reopenedChannels).toHaveLength(1)
    expect(reopenedChannels[0]!.name).toBe('Daniel de Jesus')

    const reopenedProfile = aiStudioRepository.getArtistProfileByChannel(reopenedChannels[0]!.id, ownerId)
    expect(reopenedProfile).not.toBeNull()
    expect(reopenedProfile!.stageName).toBe('Daniel de Jesus')
    expect(reopenedProfile!.formationType).toBe('band')
    expect(reopenedProfile!.bandMembers).toHaveLength(1)
    expect(reopenedProfile!.bandMembers[0]!.instrument).toBe('Telecaster')
    expect(reopenedProfile!.referenceMicrophones).toHaveLength(1)
    expect(reopenedProfile!.productionEvaluations).toEqual([])
    expect(reopenedProfile!.permanentCharacterSheetPath).toContain(result.isolatedMediaRootDir)
    expect(reopenedProfile!.permanentBandSheetPath).toContain(result.isolatedMediaRootDir)
  })

  it.skipIf(process.env.ATLAS_RUN_PILOT_ARTIST_IMPORT !== '1')(
    'executa a importação controlada real do Daniel de Jesus (Beta -> Piloto Isolado Dev) e gera recibo auditável',
    async () => {
      const sourceDbPath = 'D:\\Projetos\\AtlasStudio-Piloto\\user-data\\atlas-studio.db'
      const pilotRoot = 'D:\\Projetos\\AtlasStudio-Lab-Pilot\\pilot-2026-12-06'
      const targetUserDataDir = path.join(pilotRoot, 'user-data')
      const targetDbPath = path.join(targetUserDataDir, 'atlas-studio.db')
      const evidencePath = path.join(pilotRoot, 'evidence', 'p01-daniel-artist-import.json')

      activeDb = await openFileBackedAppDb(targetDbPath)
      const importResult = await importArtistIdentityControlled({
        sourceDbPath,
        targetUserDataDir,
        artistMatch: { channelId: 'ch-daniel-de-jesus-poc35' },
      })

      // Fecha e reabre o SQLite real do piloto para comprovar persistência pós-reabertura
      closeFileBackedAppDb()
      activeDb = await openFileBackedAppDb(targetDbPath)

      const integrityRow = activeDb.prepare('PRAGMA integrity_check').get()
      const fkRows = activeDb.prepare('PRAGMA foreign_key_check').all()
      const reopenedChannel = channelRepository
        .list({ channelType: 'music' })
        .find((c) => c.name.toLowerCase() === 'daniel de jesus')
      expect(reopenedChannel).toBeDefined()

      const reopenedProfile = aiStudioRepository.getArtistProfileByChannel(
        reopenedChannel!.id,
        importResult.ownerUserId,
      )
      expect(reopenedProfile).not.toBeNull()
      const readiness = auditArtistIdentityReadiness(reopenedProfile, (p) => fs.existsSync(p))
      const missingMandatoryCount = readiness.items.filter((i) => i.severity === 'error').length

      expect(importResult.sourceDbUntouched).toBe(true)
      expect(importResult.zeroBetaPathsRemaining).toBe(true)
      expect(importResult.targetDbCountsAfterImport.runs).toBe(0)
      expect(importResult.targetDbCountsAfterImport.projects).toBe(0)
      expect(importResult.targetDbCountsAfterImport.tracks).toBe(0)
      expect(importResult.targetDbCountsAfterImport.editorProjects).toBe(0)
      expect(importResult.targetDbCountsAfterImport.costLedger).toBe(0)
      expect(importResult.targetDbCountsAfterImport.asyncJobs).toBe(0)
      expect(importResult.targetDbCountsAfterImport.runpodTempPods).toBe(0)
      expect(readiness.readyForPaidGeneration).toBe(true)
      expect(missingMandatoryCount).toBe(0)

      const receipt = {
        executedAt: new Date().toISOString(),
        stage: 'P01_FINAL_PREPARATION',
        importResult,
        reopenVerification: {
          sqliteIntegrityCheck: Object.values(integrityRow ?? {})[0] ?? 'unknown',
          sqliteForeignKeyViolations: fkRows.length,
          channelId: reopenedChannel!.id,
          channelName: reopenedChannel!.name,
          channelFolderPath: reopenedChannel!.folderPath,
          artistProfileId: reopenedProfile!.id,
          ownerUserId: reopenedProfile!.ownerUserId,
          stageName: reopenedProfile!.stageName,
          formationType: reopenedProfile!.formationType,
          hasPrimaryOfficialImage: readiness.hasPrimaryOfficialImage,
          hasPermanentCharacterSheet: readiness.hasPermanentCharacterSheet,
          hasPermanentBandSheet: readiness.hasPermanentBandSheet,
          readyForPaidGeneration: readiness.readyForPaidGeneration,
          missingMandatoryCount,
          bandMembers: reopenedProfile!.bandMembers.map((m) => ({
            id: m.id,
            name: m.name,
            musicalRole: m.musicalRole ?? m.role ?? '',
            instrument: m.instrument,
            officialInstrument: m.officialInstrument ?? m.instrument,
            hasPrimaryImage: Boolean(m.primaryImagePath && fs.existsSync(m.primaryImagePath)),
            hasCharacterSheet: Boolean(m.characterSheetPath && fs.existsSync(m.characterSheetPath)),
            hasExtractedFaceCrop: Boolean(
              m.extractedFaceCropPath && fs.existsSync(m.extractedFaceCropPath),
            ),
            hasExtractedBodyInstrumentCrop: Boolean(
              m.extractedBodyInstrumentCropPath && fs.existsSync(m.extractedBodyInstrumentCropPath),
            ),
          })),
          instrumentsCount: reopenedProfile!.referenceInstruments?.length ?? 0,
          microphonesCount: reopenedProfile!.referenceMicrophones?.length ?? 0,
          tattoosCount: reopenedProfile!.tattoos?.length ?? 0,
          durablePreferencesCount: reopenedProfile!.durablePreferences.length,
          productionEvaluationsCount: reopenedProfile!.productionEvaluations?.length ?? 0,
        },
      }
      fs.mkdirSync(path.dirname(evidencePath), { recursive: true })
      fs.writeFileSync(evidencePath, JSON.stringify(receipt, null, 2), 'utf8')
    },
  )
})
