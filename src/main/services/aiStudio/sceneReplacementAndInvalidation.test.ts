import crypto from 'node:crypto'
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
import { editorRepository } from '../../repositories/editorRepository'
import { musicRepository } from '../../repositories/musicRepository'
import { buildArtistProjectDependencyGraph } from '../../../shared/aiStudio/visualDependencyEngine'
import { AiStudioProductionOrchestrator } from './AiStudioProductionOrchestrator'
import { AtlasToolsExecutor } from './AtlasToolsExecutor'

function writeDummyFile(filePath: string, content: string): { filePath: string; sha256: string; size: number } {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  const buf = Buffer.from(content)
  fs.writeFileSync(filePath, buf)
  return {
    filePath,
    sha256: crypto.createHash('sha256').update(buf).digest('hex'),
    size: buf.length,
  }
}

function writeMinimalRealWav(filePath: string, durationSec = 12): string {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  const sampleRate = 8000
  const channels = 1
  const bitsPerSample = 16
  const dataBytes = Math.round(sampleRate * channels * (bitsPerSample / 8) * durationSec)
  const hdr = Buffer.alloc(44)
  hdr.write('RIFF', 0)
  hdr.writeUInt32LE(36 + dataBytes, 4)
  hdr.write('WAVE', 8)
  hdr.write('fmt ', 12)
  hdr.writeUInt32LE(16, 16)
  hdr.writeUInt16LE(1, 20)
  hdr.writeUInt16LE(channels, 22)
  hdr.writeUInt32LE(sampleRate, 24)
  hdr.writeUInt32LE(sampleRate * channels * (bitsPerSample / 8), 28)
  hdr.writeUInt16LE(channels * (bitsPerSample / 8), 32)
  hdr.writeUInt16LE(bitsPerSample, 34)
  hdr.write('data', 36)
  hdr.writeUInt32LE(dataBytes, 40)
  fs.writeFileSync(filePath, Buffer.concat([hdr, Buffer.alloc(dataBytes)]))
  return filePath
}

describe('Seções 6 & 7 — Substituição Inteligente de Versões + Auto-Sync de Timeline + Invalidação Localizada por Hash', () => {
  beforeEach(async () => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-sec67-'))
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

  it('compara versões, promove v2 e faz rollback para v1 atualizando a timeline automaticamente sem perder versões, áudio ou offsets; e aplica invalidação localizada cirúrgica', async () => {
    const owner = 'user-sec67'
    const projDir = path.join(tempRoot, 'proj-sec67')
    const wavPath = writeMinimalRealWav(path.join(projDir, '01_Audio', 'master.wav'), 12)
    const sheet = writeDummyFile(path.join(projDir, 'artist', 'sheet.png'), 'PNG-SHEET')

    const ch = channelRepository.create({
      name: 'Cantor Sec67',
      description: 'Artista teste',
      channelType: 'music',
      color: '#10b981',
    })
    aiStudioRepository.upsertArtistProfile({
      ownerUserId: owner,
      channelId: ch.id,
      stageName: 'Cantor Sec67',
      formationType: 'solo',
      primaryOfficialImagePath: sheet.filePath,
      permanentCharacterSheetPath: sheet.filePath,
      facialIdentityNotes: 'Traços oficiais',
    })

    const orchestrator = new AiStudioProductionOrchestrator({ executor: new AtlasToolsExecutor() })
    const created = await orchestrator.createProductionRun({
      ownerUserId: owner,
      projectName: 'Clipe Sec67',
      channelId: ch.id,
      audioFilePath: wavPath,
      projectFolderPath: projDir,
    })
    const run = created.run
    const track = musicRepository.list({ projectId: run.projectId })[0]!
    musicRepository.update(track.id, { duration: 12.0 })

    const graph = buildArtistProjectDependencyGraph({
      projectId: run.projectId,
      runId: run.id,
      channelId: ch.id,
      stageName: 'Cantor Sec67',
      permanentSingerAsset: { localPath: sheet.filePath, sha256: sheet.sha256, fileSize: sheet.size, mimeType: 'image/png' },
      permanentCharacterSheetAsset: { localPath: sheet.filePath, sha256: sheet.sha256, fileSize: sheet.size, mimeType: 'image/png' },
      permanentBandAssets: [],
    })
    aiStudioRepository.saveVisualDependencyGraph({
      ownerUserId: owner,
      projectId: run.projectId,
      runId: run.id,
      graph,
      flowProjectId: 'flow-sec67',
      flowProjectTitle: 'Sec67',
    })

    aiStudioRepository.saveStoryboardScenes({
      ownerUserId: owner,
      projectId: run.projectId,
      runId: run.id,
      scenes: [
        {
          sceneId: 'V01',
          sceneNumber: 1,
          sceneKind: 'vocal_lipsync',
          intervalClass: 'lead_vocal',
          requiresLipSync: true,
          editStartSec: 0,
          editEndSec: 4,
          genStartSec: 0,
          genEndSec: 4.5,
          syncOffsetSec: 0,
          flowPrompt: 'Close portrait V01',
          ltxPrompt: 'Singing V01 original',
          veoPrompt: '',
          attributes: { sceneId: 'V01', category: 'VOCAL_PERFORMANCE', referenceIds: ['ref-01-cantor'], participants: ['Cantor Sec67'] },
        },
        {
          sceneId: 'B02',
          sceneNumber: 2,
          sceneKind: 'broll',
          intervalClass: 'instrumental',
          requiresLipSync: false,
          editStartSec: 4,
          editEndSec: 8,
          genStartSec: 4,
          genEndSec: 8,
          syncOffsetSec: 0,
          flowPrompt: 'Rain on glass B02',
          ltxPrompt: '',
          veoPrompt: 'Gentle rain droplets B02',
          attributes: { sceneId: 'B02', category: 'NARRATIVE_BROLL', referenceIds: ['ref-cenario-principal'], participants: [] },
        },
        {
          sceneId: 'V03',
          sceneNumber: 3,
          sceneKind: 'vocal_lipsync',
          intervalClass: 'lead_vocal',
          requiresLipSync: true,
          editStartSec: 8,
          editEndSec: 12,
          genStartSec: 7.5,
          genEndSec: 12,
          syncOffsetSec: 0.5,
          flowPrompt: 'Medium close-up V03',
          ltxPrompt: 'Singing V03 final',
          veoPrompt: '',
          attributes: { sceneId: 'V03', category: 'VOCAL_PERFORMANCE', referenceIds: ['ref-01-cantor'], participants: ['Cantor Sec67'] },
        },
      ],
    })

    const f1v1 = writeDummyFile(path.join(projDir, '06_Imagens', 'V01_v1.png'), 'FRAME-V01-V1')
    const f1v2 = writeDummyFile(path.join(projDir, '06_Imagens', 'V01_v2.png'), 'FRAME-V01-V2')
    const v3v1 = writeDummyFile(path.join(projDir, '07_Videos', 'V03_v1.mp4'), 'VIDEO-V03-V1')
    const v3v2 = writeDummyFile(path.join(projDir, '07_Videos', 'V03_v2.mp4'), 'VIDEO-V03-V2')

    const baseAssetMeta = {
      provider: 'google_flow_flowpilot',
      modelUsed: 'fixture',
      promptUsed: 'fixture prompt',
      creditsUsed: 0,
      usdUsed: 0,
      pilotQcAccepted: true,
    }
    const frame1V1 = aiStudioRepository.saveSceneAsset({
      ...baseAssetMeta,
      ownerUserId: owner,
      projectId: run.projectId,
      runId: run.id,
      sceneNumber: 1,
      sceneId: 'V01',
      assetRole: 'frame_image',
      version: 1,
      localPath: f1v1.filePath,
      relativePath: '06_Imagens/V01_v1.png',
      sha256: f1v1.sha256,
      fileSize: f1v1.size,
      mimeType: 'image/png',
      approvalStatus: 'approved',
      lockedByHuman: true,
    })
    const frame1V2 = aiStudioRepository.saveSceneAsset({
      ...baseAssetMeta,
      ownerUserId: owner,
      projectId: run.projectId,
      runId: run.id,
      sceneNumber: 1,
      sceneId: 'V01',
      assetRole: 'frame_image',
      version: 2,
      localPath: f1v2.filePath,
      relativePath: '06_Imagens/V01_v2.png',
      sha256: f1v2.sha256,
      fileSize: f1v2.size,
      mimeType: 'image/png',
      approvalStatus: 'pending',
    })

    const vid3V1 = aiStudioRepository.saveSceneAsset({
      ...baseAssetMeta,
      provider: 'comfyui_runpod',
      modelUsed: 'ltx-2.5',
      ownerUserId: owner,
      projectId: run.projectId,
      runId: run.id,
      sceneNumber: 3,
      sceneId: 'V03',
      assetRole: 'lipsync_video',
      version: 1,
      localPath: v3v1.filePath,
      relativePath: '07_Videos/V03_v1.mp4',
      sha256: v3v1.sha256,
      fileSize: v3v1.size,
      mimeType: 'video/mp4',
      durationSec: 4.5,
      approvalStatus: 'approved',
      lockedByHuman: true,
      qcReport: { technicalScore: 91, note: 'v1 ok' },
    })
    const vid3V2 = aiStudioRepository.saveSceneAsset({
      ...baseAssetMeta,
      provider: 'comfyui_runpod',
      modelUsed: 'ltx-2.5',
      ownerUserId: owner,
      projectId: run.projectId,
      runId: run.id,
      sceneNumber: 3,
      sceneId: 'V03',
      assetRole: 'lipsync_video',
      version: 2,
      localPath: v3v2.filePath,
      relativePath: '07_Videos/V03_v2.mp4',
      sha256: v3v2.sha256,
      fileSize: v3v2.size,
      mimeType: 'video/mp4',
      durationSec: 4.5,
      approvalStatus: 'pending',
      qcReport: { technicalScore: 96, note: 'v2 expressiva' },
    })

    // Monta timeline inicial (usando V03 v1)
    const initial = orchestrator.assembleNativeTimeline(run.id, owner)
    expect(initial.placements.find((p) => p.sceneNumber === 3)?.localPath).toBe(v3v1.filePath)

    // Lista versões de V03 para comparação
    const listed = orchestrator.listSceneAssetVersions(run.id, owner, 3, 'lipsync_video')
    expect(listed.versions).toHaveLength(2)
    expect(listed.activeAssetId).toBe(vid3V1.id)

    // Seleciona v2 → timeline atualizada automaticamente, preservando v1 e syncOffsetSec=0.5!
    const selV2 = orchestrator.selectSceneAssetVersion(run.id, owner, vid3V2.id)
    expect(selV2.timelineAutoUpdated).toBe(true)
    expect(selV2.preservedSiblingVersionsCount).toBe(1)
    const edAfterV2 = editorRepository.getProject(initial.editorProjectId)!
    const edAssetsV2 = editorRepository.listAssets(edAfterV2.id)
    expect(edAssetsV2.some((a) => a.sourcePath === v3v2.filePath)).toBe(true)
    expect(fs.existsSync(v3v1.filePath)).toBe(true) // v1 preservada em disco!

    // Rollback para v1 → volta a ficar ativa sem perder histórico de QC de v2!
    const selV1 = orchestrator.selectSceneAssetVersion(run.id, owner, vid3V1.id)
    expect(selV1.selectedVersion).toBe(1)
    expect(selV1.timelineAutoUpdated).toBe(true)
    const listedAfterRollback = orchestrator.listSceneAssetVersions(run.id, owner, 3, 'lipsync_video')
    expect(listedAfterRollback.activeAssetId).toBe(vid3V1.id)
    expect(listedAfterRollback.versions.find((v) => v.id === vid3V2.id)?.qcReport).toEqual({
      technicalScore: 96,
      note: 'v2 expressiva',
    })

    // Substituir frame inicial da cena 1 (v1 -> v2) invalida SOMENTE os vídeos dependentes da cena 1!
    const selFrame2 = orchestrator.selectSceneAssetVersion(run.id, owner, frame1V2.id)
    expect(selFrame2.invalidationPlan?.changeKind).toBe('frame_changed')
    expect(selFrame2.invalidationPlan?.invalidatedVideoSceneNumbers).toEqual([1])
    expect(selFrame2.invalidationPlan?.invalidatedFrameSceneNumbers).toEqual([])
    expect(selFrame2.invalidationPlan?.deletedFilesCount).toBe(0)
    expect(aiStudioRepository.getSceneAsset(frame1V1.id)).toBeTruthy()

    // Seção 7: alterar APENAS prompt de vídeo NÃO invalida frame!
    const videoPromptPlan = orchestrator.previewLocalizedInvalidation(run.id, owner, {
      kind: 'video_prompt_only',
      sceneNumber: 1,
      nextPrompt: 'Singing V01 with stronger emotional projection',
    })
    expect(videoPromptPlan.changed).toBe(true)
    expect(videoPromptPlan.invalidatedFrameSceneNumbers).toEqual([])
    expect(videoPromptPlan.invalidatedVideoSceneNumbers).toEqual([1])
    expect(videoPromptPlan.deletedFilesCount).toBe(0)

    // Seção 7: alterar figurino do cantor identifica SOMENTE referências e cenas do cantor (preserva B02!)
    const wardrobePlan = orchestrator.previewLocalizedInvalidation(run.id, owner, {
      kind: 'wardrobe_changed',
      targetRoleKey: 'cantor',
      nextWardrobeValue: 'Jaqueta de linho areia sobre camiseta grafite',
    })
    expect(wardrobePlan.changed).toBe(true)
    expect(wardrobePlan.invalidatedFrameSceneNumbers).toEqual([1, 3])
    expect(wardrobePlan.invalidatedFrameSceneNumbers).not.toContain(2)
    expect(wardrobePlan.preservedUnchangedCount).toBe(1)

    // Seção 7: alterar análise musical apenas no corte #2 preserva cortes #1 e #3 intactos!
    const musicPlan = orchestrator.previewLocalizedInvalidation(run.id, owner, {
      kind: 'music_analysis_changed',
      nextCuts: [
        { sceneNumber: 1, editStartSec: 0, editEndSec: 4, genStartSec: 0, genEndSec: 4.5, syncOffsetSec: 0, lyricExcerpt: '' },
        { sceneNumber: 2, editStartSec: 4, editEndSec: 8.4, genStartSec: 4, genEndSec: 8.4, syncOffsetSec: 0, lyricExcerpt: '' },
        { sceneNumber: 3, editStartSec: 8, editEndSec: 12, genStartSec: 7.5, genEndSec: 12, syncOffsetSec: 0.5, lyricExcerpt: '' },
      ],
    })
    expect(musicPlan.changed).toBe(true)
    expect(musicPlan.invalidatedAudioCutSceneNumbers).toEqual([2])
    expect(musicPlan.invalidatedVideoSceneNumbers).toEqual([2])
    expect(musicPlan.preservedUnchangedCount).toBe(2)
  })
})
