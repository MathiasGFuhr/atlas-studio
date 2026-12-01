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
import { musicRepository } from '../../repositories/musicRepository'
import { runFfmpegResult } from '../audio/ffmpeg'
import { classifyPreviewTier, runFinalExportQualityGate } from './finalExportQcService'
import { AiStudioProductionOrchestrator } from './AiStudioProductionOrchestrator'
import { AtlasToolsExecutor } from './AtlasToolsExecutor'

async function makeWav(destPath: string, durationSec: number) {
  fs.mkdirSync(path.dirname(destPath), { recursive: true })
  const r = await runFfmpegResult([
    '-y',
    '-f',
    'lavfi',
    '-i',
    `sine=frequency=440:sample_rate=44100:duration=${durationSec}`,
    '-ac',
    '2',
    '-c:a',
    'pcm_s16le',
    destPath,
  ])
  if (r.code !== 0) throw new Error(r.stderr)
}

async function makeMovingMp4(destPath: string, durationSec: number, filter = 'testsrc') {
  fs.mkdirSync(path.dirname(destPath), { recursive: true })
  const r = await runFfmpegResult([
    '-y',
    '-f',
    'lavfi',
    '-i',
    `${filter}=duration=${durationSec}:size=320x180:rate=24`,
    '-c:v',
    'libx264',
    '-pix_fmt',
    'yuv420p',
    '-an',
    destPath,
  ])
  if (r.code !== 0) throw new Error(r.stderr)
}

async function makeSolidMp4(destPath: string, durationSec: number, color: string) {
  fs.mkdirSync(path.dirname(destPath), { recursive: true })
  const r = await runFfmpegResult([
    '-y',
    '-f',
    'lavfi',
    '-i',
    `color=c=${color}:s=320x180:r=24:d=${durationSec}`,
    '-c:v',
    'libx264',
    '-pix_fmt',
    'yuv420p',
    '-an',
    destPath,
  ])
  if (r.code !== 0) throw new Error(r.stderr)
}

describe('Seções 11, 12 & 13 — Relatório Final Persistido, Prévia 5 Níveis e QC Final Real via FFmpeg', () => {
  beforeEach(async () => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-wp4-'))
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

  it('Seção 12: diferencia explicitamente os 5 níveis de prévia e declara cenas substituídas por frame estático sem mascarar', () => {
    const sb = classifyPreviewTier({
      exportKind: 'preview_experimental',
      isWindowed: false,
      technicalQcPassed: true,
      segments: [
        { startAbs: 0, endAbs: 4, duration: 4, sceneNumber: 1, sceneId: 'V01', kind: 'frame_image', mediaPath: 'f1.png', inPoint: 0 },
      ],
    })
    expect(sb.tier).toBe('storyboard_preview')
    expect(sb.staticFrameSubstitutedSceneIds).toEqual(['V01'])
    expect(sb.missingScenesDisclosed).toBe(true)

    const partial = classifyPreviewTier({
      exportKind: 'preview_experimental',
      isWindowed: false,
      technicalQcPassed: true,
      segments: [
        { startAbs: 0, endAbs: 4, duration: 4, sceneNumber: 1, sceneId: 'V01', kind: 'lipsync_video', mediaPath: 'v1.mp4', inPoint: 0 },
        { startAbs: 4, endAbs: 8, duration: 4, sceneNumber: 2, sceneId: 'B02', kind: 'frame_image', mediaPath: 'f2.png', inPoint: 0 },
      ],
    })
    expect(partial.tier).toBe('incomplete_with_pending_scenes')
    expect(partial.staticFrameSubstitutedSceneIds).toEqual(['B02'])

    const completeUnvalidated = classifyPreviewTier({
      exportKind: 'final_approved',
      isWindowed: false,
      technicalQcPassed: true,
      artisticAndLipSyncVerified: false,
      segments: [
        { startAbs: 0, endAbs: 4, duration: 4, sceneNumber: 1, sceneId: 'V01', kind: 'lipsync_video', mediaPath: 'v1.mp4', inPoint: 0 },
        { startAbs: 4, endAbs: 8, duration: 4, sceneNumber: 2, sceneId: 'B02', kind: 'broll_video', mediaPath: 'v2.mp4', inPoint: 0 },
      ],
    })
    expect(completeUnvalidated.tier).toBe('complete_clip_unvalidated')

    const validated = classifyPreviewTier({
      exportKind: 'final_approved',
      isWindowed: false,
      technicalQcPassed: true,
      artisticAndLipSyncVerified: true,
      segments: [
        { startAbs: 0, endAbs: 4, duration: 4, sceneNumber: 1, sceneId: 'V01', kind: 'lipsync_video', mediaPath: 'v1.mp4', inPoint: 0 },
        { startAbs: 4, endAbs: 8, duration: 4, sceneNumber: 2, sceneId: 'B02', kind: 'broll_video', mediaPath: 'v2.mp4', inPoint: 0 },
      ],
    })
    expect(validated.tier).toBe('validated_final_export')
    expect(validated.staticFrameSubstitutedSceneIds).toHaveLength(0)
  })

  it(
    'Seções 11 & 13: executa QC final real via FFmpeg (detectando tela preta real quando presente), separa aprovação técnica de artística, não mente sobre lipsync não avaliado e persiste PRODUCTION_FINAL_REPORT.json',
    async () => {
      const owner = 'user-wp4'
      const projDir = path.join(tempRoot, 'proj-wp4')
      const wavPath = path.join(projDir, '01_Audio', 'master.wav')
      await makeWav(wavPath, 8.0)

      const ch = channelRepository.create({
        name: 'Artista Relatório',
        description: 'Teste WP4',
        channelType: 'music',
        color: '#22c55e',
      })
      const orchestrator = new AiStudioProductionOrchestrator({ executor: new AtlasToolsExecutor() })
      const created = await orchestrator.createProductionRun({
        ownerUserId: owner,
        projectName: 'Clipe Relatório Final',
        channelId: ch.id,
        audioFilePath: wavPath,
        lipsyncWorkflowPreset: 'ltx-2.3-hq-a',
        projectFolderPath: projDir,
      })
      const run = created.run
      const track = musicRepository.list({ projectId: run.projectId })[0]!
      musicRepository.update(track.id, { duration: 8.0 })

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
            genEndSec: 4,
            syncOffsetSec: 0,
            flowPrompt: 'p1',
            ltxPrompt: 'l1',
            veoPrompt: '',
            attributes: { sceneId: 'V01', category: 'VOCAL_PERFORMANCE' },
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
            flowPrompt: 'p2',
            ltxPrompt: '',
            veoPrompt: 'v2',
            attributes: { sceneId: 'B02', category: 'NARRATIVE_BROLL' },
          },
        ],
      })

      const v1Path = path.join(projDir, '07_Videos', 'V01_v1.mp4')
      const b2Path = path.join(projDir, '07_Videos', 'B02_v1.mp4')
      await Promise.all([makeMovingMp4(v1Path, 4.0, 'testsrc'), makeMovingMp4(b2Path, 4.0, 'testsrc2')])

      for (const item of [
        { num: 1, id: 'V01', role: 'lipsync_video' as const, p: v1Path, prov: 'comfyui_runpod', mod: 'ltx-2.5' },
        { num: 2, id: 'B02', role: 'broll_video' as const, p: b2Path, prov: 'google_flow_flowpilot', mod: 'Veo 3.1' },
      ]) {
        const b = fs.readFileSync(item.p)
        aiStudioRepository.saveSceneAsset({
          ownerUserId: owner,
          projectId: run.projectId,
          runId: run.id,
          sceneNumber: item.num,
          sceneId: item.id,
          assetRole: item.role,
          version: 1,
          localPath: item.p,
          relativePath: `07_Videos/${path.basename(item.p)}`,
          sha256: crypto.createHash('sha256').update(b).digest('hex'),
          fileSize: b.length,
          mimeType: 'video/mp4',
          width: 320,
          height: 180,
          durationSec: 4.0,
          fps: 24,
          provider: item.prov,
          modelUsed: item.mod,
          promptUsed: 'fixture',
          approvalStatus: 'approved',
          pilotQcAccepted: true,
          lockedByHuman: true,
        })
      }

      const exported = await orchestrator.exportLocalPreview(run.id, owner, {
        exportKind: 'final_approved',
        width: 320,
        height: 180,
        outputFileName: 'clipe-wp4-final.mp4',
      })

      // Sem avaliação de lipsync para V01, nunca classifica como "validated_final_export" — fica em "complete_clip_unvalidated".
      expect(exported.previewClassification.tier).toBe('complete_clip_unvalidated')
      expect(exported.finalQcReport.checks.mp4IntegrityOk).toBe(true)
      expect(exported.finalQcReport.checks.masterAudioPreserved).toBe(true)
      expect(exported.finalQcReport.checks.zeroUnexpectedBlackFrames).toBe(true)
      expect(exported.finalQcReport.lipSyncEvaluation.status).toBe('not_evaluated')
      expect(exported.finalQcReport.unassessedLimitations.some((l) => l.includes('Sincronia labial'))).toBe(true)

      // Relatório final persistido em disco e legível via API do orquestrador
      const persistedReport = orchestrator.getProductionFinalReport(run.id, owner)
      expect(persistedReport).toBeTruthy()
      expect(persistedReport?.artistName).toBe('Artista Relatório')
      expect(persistedReport?.songTitle).toBe('Clipe Relatório Final')
      expect(persistedReport?.scenes.total).toBe(2)
      expect(persistedReport?.scenes.vocalPerformances).toBe(1)
      expect(persistedReport?.scenes.broll).toBe(1)
      expect(persistedReport?.costs.flowCreditsConsumed).toBe(0)
      expect(persistedReport?.costs.runpodUsdConsumed).toBe(0)
      expect(persistedReport?.qcSummary.lipSyncStatus).toBe('not_evaluated')
      expect(persistedReport?.finalMp4.outputPath).toBe(exported.outputPath)

      // Prova negativa real do FFmpeg blackdetect + freezedetect: gera vídeo preto (2s) e vídeo congelado (3.2s) e confirma detecção real!
      const blackMp4 = path.join(tempRoot, 'black-defect.mp4')
      await makeSolidMp4(blackMp4, 2.0, 'black')
      const blackQc = await runFinalExportQualityGate({
        outputPath: blackMp4,
        expectedWidth: 320,
        expectedHeight: 180,
        expectedDurationSec: 2.0,
        masterAudioPath: wavPath,
        scenes: [],
        usedAssets: [],
        segments: [{ startAbs: 0, endAbs: 2, duration: 2, sceneNumber: 1, sceneId: 'V01', kind: 'broll_video', mediaPath: blackMp4, inPoint: 0 }],
        isFinalExport: true,
        hasCharacterContinuityApproved: true,
      })
      expect(blackQc.checks.zeroUnexpectedBlackFrames).toBe(false)
      expect(blackQc.unexpectedBlackSegments.length).toBeGreaterThanOrEqual(1)
      expect(blackQc.technicalApproval.passed).toBe(false)

      const frozenMp4 = path.join(tempRoot, 'frozen-defect.mp4')
      await makeSolidMp4(frozenMp4, 3.2, '0x4477aa')
      const frozenQc = await runFinalExportQualityGate({
        outputPath: frozenMp4,
        expectedWidth: 320,
        expectedHeight: 180,
        expectedDurationSec: 3.2,
        masterAudioPath: wavPath,
        scenes: [],
        usedAssets: [],
        segments: [{ startAbs: 0, endAbs: 3.2, duration: 3.2, sceneNumber: 1, sceneId: 'V01', kind: 'broll_video', mediaPath: frozenMp4, inPoint: 0 }],
        isFinalExport: true,
        hasCharacterContinuityApproved: true,
      })
      expect(frozenQc.checks.zeroUnexpectedFreezes).toBe(false)
      expect(frozenQc.unexpectedFreezeSegments.length).toBeGreaterThanOrEqual(1)
      expect(frozenQc.technicalApproval.passed).toBe(false)
    },
    45_000,
  )
})
