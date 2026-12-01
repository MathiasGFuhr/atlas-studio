import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppDatabase } from '../../db/database'
import { createIsolatedTestDb } from './aiStudioTestDb'

let activeDb: AppDatabase | null = null
let tempRoot = ''

vi.mock('../../db/database', async () => {
  const actual = await vi.importActual<typeof import('../../db/database')>('../../db/database')
  return {
    ...actual,
    getDb: () => {
      if (!activeDb) throw new Error('Test DB not initialized')
      return activeDb
    },
    flushDatabasePersist: () => activeDb?.persist(),
    getUserDataPath: () => tempRoot,
  }
})

import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { channelRepository } from '../../repositories/channelRepository'
import { projectRepository } from '../../repositories/projectRepository'
import { AiStudioProductionOrchestrator } from './AiStudioProductionOrchestrator'
import { AtlasToolsExecutor } from './AtlasToolsExecutor'

describe('Exclusão segura de produção (deleteProductionRun)', () => {
  beforeEach(async () => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-del-run-'))
    activeDb = await createIsolatedTestDb()
  })

  afterEach(() => {
    activeDb = null
    try {
      fs.rmSync(tempRoot, { recursive: true, force: true })
    } catch {
      /* ignore */
    }
  })

  it('remove produção em cascata do SQLite preservando identidade permanente do artista e mantendo arquivos em disco por padrão', async () => {
    const owner = 'user-del-1'
    const artistDir = path.join(tempRoot, 'identidades', 'cantor-1')
    const prodDir = path.join(tempRoot, 'producoes', 'clipe-para-deletar')
    fs.mkdirSync(artistDir, { recursive: true })
    fs.mkdirSync(prodDir, { recursive: true })
    const sheetPath = path.join(artistDir, 'sheet.png')
    fs.writeFileSync(sheetPath, 'PNG-PERMANENT-SHEET')
    const localMedia = path.join(prodDir, 'frame.png')
    fs.writeFileSync(localMedia, 'LOCAL-FRAME')

    const ch = channelRepository.create({
      name: 'Cantor Preservado',
      description: 'Identidade permanente',
      channelType: 'music',
      color: '#10b981',
    })
    aiStudioRepository.upsertArtistProfile({
      ownerUserId: owner,
      channelId: ch.id,
      stageName: 'Cantor Preservado',
      formationType: 'solo',
      primaryOfficialImagePath: sheetPath,
      permanentCharacterSheetPath: sheetPath,
      facialIdentityNotes: 'Traços permanentes',
    })

    const orchestrator = new AiStudioProductionOrchestrator({ executor: new AtlasToolsExecutor() })
    const created = await orchestrator.createProductionRun({
      ownerUserId: owner,
      projectName: 'Clipe Temporário',
      channelId: ch.id,
      projectFolderPath: prodDir,
    })
    aiStudioRepository.saveStoryboardScenes({
      ownerUserId: owner,
      projectId: created.run.projectId,
      runId: created.run.id,
      scenes: [
        {
          sceneId: 'V01',
          sceneNumber: 1,
          sceneKind: 'vocal_lipsync',
          intervalClass: 'lead_vocal',
          requiresLipSync: true,
          editStartSec: 0,
          editEndSec: 5,
          genStartSec: 0,
          genEndSec: 5,
          syncOffsetSec: 0,
          flowPrompt: 'p1',
          ltxPrompt: 'l1',
          veoPrompt: '',
        },
      ],
    })

    const res = await orchestrator.deleteProductionRun(created.run.id, owner)
    expect(res.deleted).toBe(true)
    expect(res.deletedLinkedProject).toBe(true)
    expect(res.trashedDiskFolder).toBe(false)
    expect(res.preservedArtistIdentity).toBe(true)

    // Produção e cenas removidas do SQLite
    expect(aiStudioRepository.getRun(created.run.id)).toBeNull()
    expect(aiStudioRepository.listStoryboardScenes(created.run.id, owner)).toHaveLength(0)
    expect(projectRepository.get(created.run.projectId)).toBeNull()
    expect(orchestrator.listHubData(owner).runs).toHaveLength(0)

    // Identidade permanente do artista e pasta em disco preservadas!
    expect(aiStudioRepository.getArtistProfileByChannel(ch.id, owner)?.permanentCharacterSheetPath).toBe(sheetPath)
    expect(fs.existsSync(sheetPath)).toBe(true)
    expect(fs.existsSync(localMedia)).toBe(true)
  })

  it('envia pasta local para Lixeira apenas quando solicitado explicitamente e bloqueia se a pasta contiver identidade permanente do artista', async () => {
    const owner = 'user-del-2'
    const safeProdDir = path.join(tempRoot, 'producoes', 'clipe-lixeira')
    const dangerousDir = path.join(tempRoot, 'producoes', 'clipe-com-sheet')
    fs.mkdirSync(safeProdDir, { recursive: true })
    fs.mkdirSync(dangerousDir, { recursive: true })

    const sheetInsideProd = path.join(dangerousDir, 'sheet.png')
    fs.writeFileSync(sheetInsideProd, 'PERMANENT-SHEET')

    const ch = channelRepository.create({
      name: 'Cantor Lixeira',
      description: 'Teste guarda',
      channelType: 'music',
      color: '#3b82f6',
    })
    aiStudioRepository.upsertArtistProfile({
      ownerUserId: owner,
      channelId: ch.id,
      stageName: 'Cantor Lixeira',
      formationType: 'solo',
      primaryOfficialImagePath: sheetInsideProd,
      permanentCharacterSheetPath: sheetInsideProd,
    })

    const orchestrator = new AiStudioProductionOrchestrator({ executor: new AtlasToolsExecutor() })
    const trashedPaths: string[] = []
    const trashMock = async (p: string) => {
      trashedPaths.push(p)
    }

    // 1. Pasta segura → enviada para Lixeira via trashFolder
    const safeRun = await orchestrator.createProductionRun({
      ownerUserId: owner,
      projectName: 'Clipe Seguro',
      channelId: ch.id,
      projectFolderPath: safeProdDir,
    })
    const safeRes = await orchestrator.deleteProductionRun(safeRun.run.id, owner, {
      deleteDiskFolder: true,
      trashFolder: trashMock,
    })
    expect(safeRes.trashedDiskFolder).toBe(true)
    expect(trashedPaths).toEqual([path.resolve(safeProdDir)])

    // 2. Pasta que contém CharacterSheet permanente → guarda bloqueia envio para Lixeira!
    const unsafeRun = await orchestrator.createProductionRun({
      ownerUserId: owner,
      projectName: 'Clipe Com Sheet',
      channelId: ch.id,
      projectFolderPath: dangerousDir,
    })
    const unsafeRes = await orchestrator.deleteProductionRun(unsafeRun.run.id, owner, {
      deleteDiskFolder: true,
      trashFolder: trashMock,
    })
    expect(unsafeRes.deleted).toBe(true)
    expect(unsafeRes.trashedDiskFolder).toBe(false)
    expect(trashedPaths).toHaveLength(1) // Não enviou dangerousDir para a Lixeira!
    expect(fs.existsSync(sheetInsideProd)).toBe(true)
  })
})
