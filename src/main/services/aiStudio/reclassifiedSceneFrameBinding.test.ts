import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppDatabase } from '../../db/database'
import { createIsolatedTestDb, makeTinyPng } from './aiStudioTestDb'

let testDb: AppDatabase

vi.mock('../../db/database', () => ({
  getDb: () => testDb,
  initDatabase: async () => testDb,
}))

vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    getPath: () => os.tmpdir(),
    getAppPath: () => process.cwd(),
  },
}))

import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { projectRepository } from '../../repositories/projectRepository'
import { AiStudioProductionOrchestrator } from './AiStudioProductionOrchestrator'
import { bindLtxSceneInputs } from './ltxSceneInputBinding'

function writeTestWav(filePath: string, durationSec = 10, sampleRate = 16000) {
  const samples = Math.round(durationSec * sampleRate)
  const buf = Buffer.alloc(44 + samples * 2)
  buf.write('RIFF', 0)
  buf.writeUInt32LE(buf.length - 8, 4)
  buf.write('WAVEfmt ', 8)
  buf.writeUInt32LE(16, 16)
  buf.writeUInt16LE(1, 20)
  buf.writeUInt16LE(1, 22)
  buf.writeUInt32LE(sampleRate, 24)
  buf.writeUInt32LE(sampleRate * 2, 28)
  buf.writeUInt16LE(2, 32)
  buf.writeUInt16LE(16, 34)
  buf.write('data', 36)
  buf.writeUInt32LE(samples * 2, 40)
  for (let i = 0; i < samples; i += 1) {
    buf.writeInt16LE(((i % 100) - 50) * 100, 44 + i * 2)
  }
  fs.writeFileSync(filePath, buf)
}

describe('reclassificação de cena B-roll -> performance preserva vínculo de frame no LTX', () => {
  let tmpDir: string
  const owner = 'user-test-reclass'

  beforeEach(async () => {
    testDb = await createIsolatedTestDb()
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-reclass-frame-'))
  })

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  function seedProjectAndRun() {
    const projectDir = path.join(tmpDir, 'proj')
    fs.mkdirSync(path.join(projectDir, '06_Imagens'), { recursive: true })
    const wavPath = path.join(projectDir, 'master.wav')
    writeTestWav(wavPath, 15)
    const project = projectRepository.create({
      name: 'O Muro Caiu',
      description: 'Teste reclassificação',
      projectType: 'music',
      workspace: 'music',
      projectFolderPath: projectDir,
    })
    const trackId = 'track-master-1'
    const now = new Date().toISOString()
    testDb
      .prepare(
        `INSERT INTO music_tracks (
           id, project_id, name, original_path, preview_path, duration, cut_mode, cuts_json, captions_json, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(trackId, project.id, 'Master', wavPath, wavPath, 15, 'automatico', '[]', '[]', now, now)
    const run = aiStudioRepository.createRun({
      ownerUserId: owner,
      projectId: project.id,
      trackId,
      requestedFormat: 'hybrid',
      aspectRatio: '16:9',
      autonomyLevel: 'concept_and_refs',
    })
    const framePath = path.join(projectDir, '06_Imagens', 'B02_frame_v1.png')
    const png = makeTinyPng()
    fs.writeFileSync(framePath, png)
    const sha256 = crypto.createHash('sha256').update(png).digest('hex')
    return { projectDir, project, trackId, run, framePath, sha256, pngSize: png.length }
  }

  it('updateStoryboardSceneClassification sincroniza scene_id dos frames preservados na mesma operação', async () => {
    const { project, run, framePath, sha256, pngSize } = seedProjectAndRun()

    aiStudioRepository.saveStoryboardScenes({
      ownerUserId: owner,
      projectId: project.id,
      runId: run.id,
      scenes: [
        {
          sceneId: 'B02',
          sceneNumber: 2,
          sceneKind: 'broll',
          intervalClass: 'instrumental_or_gap',
          requiresLipSync: false,
          editStartSec: 2,
          editEndSec: 6,
          genStartSec: 2,
          genEndSec: 6,
          syncOffsetSec: 0,
          flowPrompt: 'banda tocando no estúdio',
          ltxPrompt: '',
          veoPrompt: 'banda',
          attributes: { sceneId: 'B02', category: 'NARRATIVE_BROLL' },
        },
      ],
    })
    const savedScene = aiStudioRepository.listStoryboardScenes(run.id, owner)[0]!
    const savedFrame = aiStudioRepository.saveSceneAsset({
      ownerUserId: owner,
      projectId: project.id,
      runId: run.id,
      sceneNumber: 2,
      sceneId: 'B02',
      assetRole: 'frame_image',
      version: 1,
      localPath: framePath,
      relativePath: '06_Imagens/B02_frame_v1.png',
      sha256,
      fileSize: pngSize,
      mimeType: 'image/png',
      provider: 'google_flow_flowpilot',
      modelUsed: 'nano-banana-pro',
      promptUsed: 'banda',
      approvalStatus: 'approved',
      qcReport: { decision: 'approved', overallScore: 95, artistDecharacterized: false, blocksLtx25: false },
    })

    aiStudioRepository.updateStoryboardSceneClassification({
      id: savedScene.id,
      sceneKind: 'vocal_lipsync',
      intervalClass: 'instrumental',
      requiresLipSync: false,
      genStartSec: 1.5,
      genEndSec: 6.5,
      syncOffsetSec: 0.5,
      ltxPrompt: 'instrumentistas tocando',
      veoPrompt: '',
      attributes: {
        sceneId: 'I04',
        previousMisclassifiedSceneId: 'B02',
        category: 'INSTRUMENTAL_PERFORMANCE',
        videoEngine: 'comfy_ltx25',
      },
    })

    const refreshedFrame = aiStudioRepository.getSceneAsset(savedFrame.id)!
    expect(refreshedFrame.sceneId).toBe('I04')
    expect(refreshedFrame.approvalStatus).toBe('approved')
    expect(refreshedFrame.sha256).toBe(sha256)

    const updatedScene = aiStudioRepository.listStoryboardScenes(run.id, owner)[0]!
    const binding = await bindLtxSceneInputs({
      run,
      rootDir: project.projectFolderPath!,
      scene: updatedScene,
      sceneId: 'I04',
      frame: refreshedFrame,
    })
    expect(binding.sceneId).toBe('I04')
    expect(binding.frameAssetId).toBe(savedFrame.id)
  })

  it('reconciliação repara produções legadas já reclassificadas (B02 -> I04) e libera preparePerformanceBatchPlan', async () => {
    const { project, run, framePath, sha256, pngSize } = seedProjectAndRun()

    // Simula estado legado exato no SQLite: cena já reclassificada para I04 com previousMisclassifiedSceneId=B02,
    // mas frame aprovado salvo ainda com scene_id = 'B02'.
    aiStudioRepository.saveStoryboardScenes({
      ownerUserId: owner,
      projectId: project.id,
      runId: run.id,
      scenes: [
        {
          sceneId: 'I04',
          sceneNumber: 2,
          sceneKind: 'vocal_lipsync',
          intervalClass: 'instrumental',
          requiresLipSync: false,
          editStartSec: 2,
          editEndSec: 6,
          genStartSec: 1.5,
          genEndSec: 6.5,
          syncOffsetSec: 0.5,
          flowPrompt: 'banda tocando no estúdio',
          ltxPrompt: 'banda tocando no estúdio',
          veoPrompt: '',
          attributes: {
            sceneId: 'I04',
            previousMisclassifiedSceneId: 'B02',
            category: 'INSTRUMENTAL_PERFORMANCE',
            videoEngine: 'comfy_ltx25',
          },
        },
      ],
    })
    const staleFrame = aiStudioRepository.saveSceneAsset({
      ownerUserId: owner,
      projectId: project.id,
      runId: run.id,
      sceneNumber: 2,
      sceneId: 'B02',
      assetRole: 'frame_image',
      version: 1,
      localPath: framePath,
      relativePath: '06_Imagens/B02_frame_v1.png',
      sha256,
      fileSize: pngSize,
      mimeType: 'image/png',
      provider: 'google_flow_flowpilot',
      modelUsed: 'nano-banana-pro',
      promptUsed: 'banda',
      approvalStatus: 'approved',
      qcReport: { decision: 'approved', overallScore: 95, artistDecharacterized: false, blocksLtx25: false },
    })

    const orchestrator = new AiStudioProductionOrchestrator()

    // Mesmo antes da reconciliação do workspace, preparePerformanceBatchPlan já aceita o frame preservado.
    const planBefore = await orchestrator.preparePerformanceBatchPlan(run.id, owner)
    expect(planBefore.blocked).toEqual([])
    expect(planBefore.ready.map((r) => r.sceneId)).toEqual(['I04'])

    // Ao abrir o workspace, a reconciliação corrige permanentemente o scene_id do frame no SQLite.
    orchestrator.getWorkspaceSnapshot(run.id, owner)
    const repairedFrame = aiStudioRepository.getSceneAsset(staleFrame.id)!
    expect(repairedFrame.sceneId).toBe('I04')
    expect(repairedFrame.approvalStatus).toBe('approved')
  })
})
