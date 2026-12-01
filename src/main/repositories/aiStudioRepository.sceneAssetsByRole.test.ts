import os from 'node:os'
import path from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppDatabase } from '../db/database'

let activeDb: AppDatabase | null = null

vi.mock('../db/database', () => ({
  getDb: () => {
    if (!activeDb) throw new Error('Test DB not initialized')
    return activeDb
  },
  flushDatabasePersist: () => undefined,
}))

vi.mock('../paths', () => ({
  getUserDataPath: () => os.tmpdir(),
  getDatabasePath: () => path.join(os.tmpdir(), 'atlas-scene-assets-role-test.db'),
}))

import { aiStudioRepository } from './aiStudioRepository'
import { createIsolatedTestDb } from '../services/aiStudio/aiStudioTestDb'

function save(runId: string, owner: string, sceneNumber: number, assetRole: string, version = 1) {
  return aiStudioRepository.saveSceneAsset({
    ownerUserId: owner,
    projectId: 'proj_1',
    runId,
    sceneNumber,
    sceneId: `S${sceneNumber}`,
    assetRole: assetRole as never,
    version,
    localPath: `C:/tmp/${runId}_${sceneNumber}_${assetRole}_${version}.png`,
    sha256: `sha_${runId}_${sceneNumber}_${assetRole}_${version}`,
    fileSize: 10,
    mimeType: 'image/png',
    provider: 'manual_import',
    sourceOrigins: [{ k: 'v' }],
  })
}

describe('aiStudioRepository.listSceneAssetsByRunAndRole', () => {
  beforeEach(async () => {
    activeDb = await createIsolatedTestDb()
  })

  it('filtra por run, dono, papel e cena no SQL com a mesma ordenação/mapeamento de listSceneAssetsByRun', () => {
    save('run_a', 'local_default', 2, 'frame_image', 2)
    save('run_a', 'local_default', 1, 'frame_image', 1)
    save('run_a', 'local_default', 2, 'frame_image', 1)
    save('run_a', 'local_default', 1, 'lipsync_video', 1)
    save('run_a', 'other_user', 1, 'frame_image', 1)
    save('run_b', 'local_default', 1, 'frame_image', 1)

    const all = aiStudioRepository.listSceneAssetsByRun('run_a', 'local_default')
    const expected = all.filter((a) => a.assetRole === ('frame_image' as never))
    const byRole = aiStudioRepository.listSceneAssetsByRunAndRole('run_a', 'local_default', 'frame_image' as never)
    expect(byRole).toEqual(expected)
    expect(byRole.map((a) => `${a.sceneNumber}:${a.version}`)).toEqual(['1:1', '2:1', '2:2'])

    const scene2 = aiStudioRepository.listSceneAssetsByRunAndRole('run_a', 'local_default', 'frame_image' as never, 2)
    expect(scene2.map((a) => a.version)).toEqual([1, 2])
    expect(scene2[0].sourceOrigins).toEqual([{ k: 'v' }])

    const multi = aiStudioRepository.listSceneAssetsByRunAndRole('run_a', 'local_default', ['frame_image', 'lipsync_video'] as never, 1)
    expect(multi.map((a) => a.assetRole).sort()).toEqual(['frame_image', 'lipsync_video'])

    expect(aiStudioRepository.listSceneAssetsByRunAndRole('run_a', 'other_user', 'frame_image' as never)).toHaveLength(1)
    expect(aiStudioRepository.listSceneAssetsByRunAndRole('run_a', 'local_default', [] as never)).toEqual([])
    expect(aiStudioRepository.listSceneAssetsByRunAndRole('run_zzz', 'local_default', 'frame_image' as never)).toEqual([])
  })
})
