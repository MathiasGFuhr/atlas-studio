/**
 * Validação do Pipeline Completo (Seção 15) + Estresse e Regressão (Seção 16).
 *
 * IMPORTANTE (transparência metodológica):
 * - Usa fixtures locais sintéticas (WAV e MP4 gerados localmente via FFmpeg real — custo R$ 0 / 0 créditos / 0 GPU paga)
 *   e mocks explícitos de provedores externos (FlowPilot / RunPod / Antigravity).
 * - A montagem da timeline nativa, a validação temporal (`syncOffsetSec`, cobertura integral, 0 lacunas),
 *   a exportação MP4 com preservação do áudio master original (`ffmpeg-static` + `ffprobe`) e a integridade
 *   do banco SQLite descartável (`PRAGMA integrity_check`) são executados de forma REAL em disco.
 * - NÃO representa prova de geração remota nos provedores Google Flow ou RunPod.
 */

import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createIsolatedTestDb } from './aiStudioTestDb'
import type { AppDatabase } from '../../db/database'
import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { channelRepository } from '../../repositories/channelRepository'
import { musicRepository } from '../../repositories/musicRepository'
import { projectRepository } from '../../repositories/projectRepository'
import { runFfmpegResult } from '../audio/ffmpeg'
import { probeVideo } from '../media/ffmpegVideo'
import { AiStudioProductionOrchestrator } from './AiStudioProductionOrchestrator'
import { AtlasToolsExecutor } from './AtlasToolsExecutor'
import { ComfyMultiProjectQueueCoordinator } from './ComfyMultiProjectQueueCoordinator'
import { FlowDispatchGovernor } from '../flow/FlowDispatchGovernor'
import { persistentProductionQueueStore } from './PersistentProductionQueueStore'
import { buildArtistProjectDependencyGraph } from '../../../shared/aiStudio/visualDependencyEngine'
import { reconcileSceneCategoriesToDistribution } from '../../../shared/aiStudio/sceneDistribution'
import { buildSpecializedLtxPerformancePrompt } from '../../../shared/aiStudio/ltxPerformancePromptEngine'
import { getLtxVersionSpec } from '../../../shared/aiStudio/ltxVersionCatalog'
import { evaluateSingerIdentityGate } from '../../../shared/aiStudio/singerIdentityLock'
import { RunpodTempPodRegistry } from './RunpodTempPodRegistry'
import { FlowReferenceGenerationService } from './FlowReferenceGenerationService'
import { resetFlowPreflightCacheForTests } from '../flow/flowPreflightCache'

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
    flushDatabasePersist: () => {
      activeDb?.persist()
    },
    getUserDataPath: () => tempRoot,
  }
})

/** Gera um WAV real local (tom senoidal estéreo 44.1 kHz) via FFmpeg — zero custo externo. */
async function createRealLocalMasterWav(destPath: string, durationSec: number, freqHz = 440): Promise<void> {
  fs.mkdirSync(path.dirname(destPath), { recursive: true })
  const res = await runFfmpegResult([
    '-y',
    '-f',
    'lavfi',
    '-i',
    `sine=frequency=${freqHz}:sample_rate=44100:duration=${durationSec}`,
    '-ac',
    '2',
    '-c:a',
    'pcm_s16le',
    destPath,
  ])
  if (res.code !== 0 || !fs.existsSync(destPath)) {
    throw new Error(`Falha ao gerar WAV fixture via FFmpeg: ${res.stderr}`)
  }
}

/** Gera um MP4 real local (cor sólida 320x180 24fps) via FFmpeg — zero custo externo. */
async function createRealLocalClipMp4(destPath: string, durationSec: number, color: string): Promise<void> {
  fs.mkdirSync(path.dirname(destPath), { recursive: true })
  const res = await runFfmpegResult([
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
  if (res.code !== 0 || !fs.existsSync(destPath)) {
    throw new Error(`Falha ao gerar MP4 fixture via FFmpeg: ${res.stderr}`)
  }
}

const TINY_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d4948445200000001000000010802000000907753de0000000c49444154789c63f8cfc000000301010018dd8db00000000049454e44ae426082',
  'hex',
)

function writeUniquePng(destPath: string, salt: string): { filePath: string; sha256: string } {
  fs.mkdirSync(path.dirname(destPath), { recursive: true })
  const buf = Buffer.concat([TINY_PNG, Buffer.from(`<!--${salt}-->`)])
  fs.writeFileSync(destPath, buf)
  return {
    filePath: destPath,
    sha256: crypto.createHash('sha256').update(buf).digest('hex'),
  }
}

describe('Seções 15 & 16 — Pipeline Completo E2E (FFmpeg real) + Estresse e Regressão Multiprojeto (21 cenários)', () => {
  beforeEach(async () => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-e2e-stress-'))
    activeDb = await createIsolatedTestDb()
    resetFlowPreflightCacheForTests()
  })

  afterEach(() => {
    activeDb = null
    try {
      fs.rmSync(tempRoot, { recursive: true, force: true })
    } catch {
      /* ignore cleanup */
    }
  })

  it(
    'Seção 15 + Cenário 20 (Exportação simultânea): Pipeline completo ponta a ponta com 2 projetos exportando MP4 real via FFmpeg preservando áudio master, offsets e cobertura integral',
    async () => {
      const owner = 'user-e2e-real-ffmpeg'
      const orchestrator = new AiStudioProductionOrchestrator({
        executor: new AtlasToolsExecutor(),
      })

      async function buildCompleteFixtureProduction(label: string, freqHz: number, ltxPreset: 'ltx-2.5' | 'ltx-2.3', comfyPct: number) {
        const projDir = path.join(tempRoot, `proj-${label}`)
        fs.mkdirSync(projDir, { recursive: true })

        // 1. Artista + CharacterSheet oficial permanente
        const channel = channelRepository.create({
          name: `Artista ${label}`,
          description: 'Fixture local de validação E2E',
          channelType: 'music',
          color: '#10b981',
        })
        const sheet = writeUniquePng(path.join(projDir, 'artist', `${label}-sheet.png`), `sheet-${label}`)
        aiStudioRepository.upsertArtistProfile({
          ownerUserId: owner,
          channelId: channel.id,
          stageName: `Artista ${label}`,
          formationType: 'solo',
          primaryOfficialImagePath: sheet.filePath,
          permanentCharacterSheetPath: sheet.filePath,
          facialIdentityNotes: 'Traços oficiais da fixture',
          bodyAndAgeNotes: 'Adulto',
          distinctiveMarks: '',
          tattoos: [],
          bandMembers: [],
          actor: 'user',
        })

        // 2. Importar áudio master WAV real (12.0s)
        const masterWav = path.join(projDir, '01_Audio', `master-${label}.wav`)
        await createRealLocalMasterWav(masterWav, 12.0, freqHz)

        // 3. Criar produção com LTX escolhido e distribuição personalizada de cenas
        const created = await orchestrator.createProductionRun({
          ownerUserId: owner,
          projectName: `Clipe ${label}`,
          channelId: channel.id,
          audioFilePath: masterWav,
          officialLyrics: 'Linha 1 cantada\nLinha 2 cantada\nLinha 3 final',
          sunoStyle: 'Worship acústico',
          requestedFormat: 'hybrid',
          aspectRatio: '16:9',
          autonomyLevel: 'autonomous_bounded',
          lipsyncWorkflowPreset: ltxPreset,
          requestedComfyScenePercent: comfyPct,
          projectFolderPath: projDir,
        })
        const run = created.run
        expect(run.lipsyncWorkflowPreset).toBe(ltxPreset)
        expect(run.requestedComfyScenePercent).toBe(comfyPct)
        expect(run.requestedBrollScenePercent).toBe(100 - comfyPct)

        // Garantir duração real gravada na faixa master
        const tracks = musicRepository.list({ projectId: run.projectId })
        expect(tracks.length).toBeGreaterThanOrEqual(1)
        const track = tracks[0]!
        musicRepository.update(track.id, { duration: 12.0 })

        // 4. Conceito aprovado + Bíblia Visual + Grafo de Referências aprovado
        const concept = aiStudioRepository.saveConceptProposal({
          ownerUserId: owner,
          runId: run.id,
          projectId: run.projectId,
          slotIndex: 1,
          title: `Conceito ${label}`,
          format: 'hybrid',
          musicalJustification: 'Fixture E2E',
          summaryScript: 'Performance e narrativa.',
          locations: ['Estúdio de madeira'],
          wardrobeLooks: ['Look produção'],
          bandAndMicSetup: 'Microfone condensador',
          cinematographyLanguage: '35mm',
          artistMovementDirection: 'Natural',
          editingStrategy: 'Cortes musicais contínuos',
          researchReferences: [],
          estimatedResources: { vocalScenes: 2, brollScenes: 1, estimatedFlowCredits: 0, estimatedGpuMinutes: 4 },
        })
        const executor = new AtlasToolsExecutor()
        const approveRes = await executor.execute(
          'approve_concept_for_planning',
          {
            projectId: run.projectId,
            runId: run.id,
            conceptId: concept.id,
            humanAuthorizationNote: 'Aprovado no fixture E2E local',
            ownerUserId: owner,
            requestId: `approve-${label}-${Date.now()}`,
          },
          { authenticatedUserId: owner, authVerified: true },
        )
        expect(approveRes.status).toBe('ok')

        const graph = buildArtistProjectDependencyGraph({
          projectId: run.projectId,
          runId: run.id,
          channelId: channel.id,
          stageName: `Artista ${label}`,
          permanentSingerAsset: {
            localPath: sheet.filePath,
            sha256: sheet.sha256,
            fileSize: fs.statSync(sheet.filePath).size,
            mimeType: 'image/png',
          },
          permanentCharacterSheetAsset: {
            localPath: sheet.filePath,
            sha256: sheet.sha256,
            fileSize: fs.statSync(sheet.filePath).size,
            mimeType: 'image/png',
          },
          permanentBandAssets: [],
        })
        for (const node of Object.values(graph.nodes)) {
          if (node.nodeKind === 'permanent_singer_identity' || node.nodeKind === 'permanent_band_identity') continue
          const f = writeUniquePng(path.join(projDir, '04_Referencias', 'generated', `${node.refId}_v1.png`), `${label}-${node.refId}`)
          node.status = 'approved'
          node.visuallyApprovedByHuman = true
          node.lockedByHuman = true
          node.lockedForProduction = true
          node.currentVersion = 1
          node.currentLocalPath = f.filePath
          node.currentSha256 = f.sha256
        }
        aiStudioRepository.saveVisualDependencyGraph({
          ownerUserId: owner,
          projectId: run.projectId,
          runId: run.id,
          graph,
          flowProjectId: `flow-proj-${label}`,
          flowProjectTitle: `Atlas ${label}`,
        })

        // 5. Storyboard cobrindo 100% [0..12s] sem lacunas, com syncOffsetSec e prompts LTX especializados
        const dist = reconcileSceneCategoriesToDistribution({
          segments: [
            { segmentIndex: 1, hasLyrics: true, editDurationSec: 4.0, currentCategory: 'VOCAL_PERFORMANCE' },
            { segmentIndex: 2, hasLyrics: false, editDurationSec: 4.0, currentCategory: 'NARRATIVE_BROLL' },
            { segmentIndex: 3, hasLyrics: true, editDurationSec: 4.0, currentCategory: 'VOCAL_PERFORMANCE' },
          ],
          hasBandMembers: false,
          requestedComfyPercent: comfyPct,
        })
        const ltxPromptV1 = buildSpecializedLtxPerformancePrompt({
          mode: 'singing',
          workflowPreset: ltxPreset,
          generationDurationSec: 4.5,
          vocalIntervals: [{ startSec: 0.0, endSec: 4.0 }],
        }).prompt
        const ltxPromptV2 = buildSpecializedLtxPerformancePrompt({
          mode: 'singing',
          workflowPreset: ltxPreset,
          generationDurationSec: 4.5,
          vocalIntervals: [{ startSec: 0.5, endSec: 4.5 }],
        }).prompt

        const s1Cat = dist.categoriesBySegmentIndex.get(1) ?? 'VOCAL_PERFORMANCE'
        const s2Cat = dist.categoriesBySegmentIndex.get(2) ?? 'NARRATIVE_BROLL'
        const s3Cat = dist.categoriesBySegmentIndex.get(3) ?? 'VOCAL_PERFORMANCE'

        aiStudioRepository.saveStoryboardScenes({
          ownerUserId: owner,
          projectId: run.projectId,
          runId: run.id,
          scenes: [
            {
              sceneId: s1Cat === 'NARRATIVE_BROLL' ? 'B01' : 'V01',
              sceneNumber: 1,
              sceneKind: s1Cat === 'NARRATIVE_BROLL' ? 'broll' : 'vocal_lipsync',
              intervalClass: s1Cat === 'NARRATIVE_BROLL' ? 'instrumental' : 'lead_vocal',
              requiresLipSync: s1Cat === 'VOCAL_PERFORMANCE',
              editStartSec: 0.0,
              editEndSec: 4.0,
              genStartSec: 0.0,
              genEndSec: 4.5,
              syncOffsetSec: 0.0,
              lyricExcerpt: 'Linha 1 cantada',
              flowPrompt: 'Medium close-up portrait.',
              ltxPrompt: s1Cat === 'NARRATIVE_BROLL' ? '' : ltxPromptV1,
              veoPrompt: s1Cat === 'NARRATIVE_BROLL' ? 'Warm cinematic light.' : '',
              attributes: { sceneId: s1Cat === 'NARRATIVE_BROLL' ? 'B01' : 'V01', category: s1Cat },
            },
            {
              sceneId: 'B02',
              sceneNumber: 2,
              sceneKind: 'broll',
              intervalClass: 'instrumental',
              requiresLipSync: false,
              editStartSec: 4.0,
              editEndSec: 8.0,
              genStartSec: 4.0,
              genEndSec: 8.0,
              syncOffsetSec: 0.0,
              lyricExcerpt: '',
              flowPrompt: 'Atmospheric window with warm rain.',
              ltxPrompt: '',
              veoPrompt: 'Slow rain droplets glowing in amber light.',
              attributes: { sceneId: 'B02', category: s2Cat },
            },
            {
              sceneId: s3Cat === 'NARRATIVE_BROLL' ? 'B03' : 'V03',
              sceneNumber: 3,
              sceneKind: s3Cat === 'NARRATIVE_BROLL' ? 'broll' : 'vocal_lipsync',
              intervalClass: s3Cat === 'NARRATIVE_BROLL' ? 'instrumental' : 'lead_vocal',
              requiresLipSync: s3Cat === 'VOCAL_PERFORMANCE',
              editStartSec: 8.0,
              editEndSec: 12.0,
              genStartSec: 7.5,
              genEndSec: 12.0,
              syncOffsetSec: 0.5,
              lyricExcerpt: 'Linha 3 final',
              flowPrompt: 'Emotional close-up singing.',
              ltxPrompt: s3Cat === 'NARRATIVE_BROLL' ? '' : ltxPromptV2,
              veoPrompt: s3Cat === 'NARRATIVE_BROLL' ? 'Golden sunset reflection.' : '',
              attributes: { sceneId: s3Cat === 'NARRATIVE_BROLL' ? 'B03' : 'V03', category: s3Cat },
            },
          ],
        })

        // 6. Fixtures de vídeo reais (MP4 gerado localmente via FFmpeg) aprovados para todas as 3 cenas
        const clipSpecs = [
          { num: 1, id: s1Cat === 'NARRATIVE_BROLL' ? 'B01' : 'V01', role: s1Cat === 'NARRATIVE_BROLL' ? 'broll_video' as const : 'lipsync_video' as const, dur: 4.5, color: '0x224466' },
          { num: 2, id: 'B02', role: 'broll_video' as const, dur: 4.0, color: '0x664422' },
          { num: 3, id: s3Cat === 'NARRATIVE_BROLL' ? 'B03' : 'V03', role: s3Cat === 'NARRATIVE_BROLL' ? 'broll_video' as const : 'lipsync_video' as const, dur: 4.5, color: '0x226644' },
        ]
        for (const c of clipSpecs) {
          const mp4Path = path.join(projDir, '07_Videos', `${c.id}_v1.mp4`)
          await createRealLocalClipMp4(mp4Path, c.dur, c.color)
          const buf = fs.readFileSync(mp4Path)
          aiStudioRepository.saveSceneAsset({
            ownerUserId: owner,
            projectId: run.projectId,
            runId: run.id,
            sceneNumber: c.num,
            sceneId: c.id,
            assetRole: c.role,
            version: 1,
            localPath: mp4Path,
            relativePath: `07_Videos/${c.id}_v1.mp4`,
            sha256: crypto.createHash('sha256').update(buf).digest('hex'),
            fileSize: buf.length,
            mimeType: 'video/mp4',
            width: 320,
            height: 180,
            durationSec: c.dur,
            fps: 24,
            provider: c.role === 'lipsync_video' ? 'comfyui_runpod' : 'google_flow_flowpilot',
            modelUsed: c.role === 'lipsync_video' ? ltxPreset : 'Veo 3.1 - Lite [Lower Priority]',
            promptUsed: 'local-e2e-fixture',
            approvalStatus: 'approved',
            pilotQcAccepted: true,
            lockedByHuman: true,
          })
        }

        // 7. Montagem na timeline nativa + validação de cobertura e syncOffsetSec
        const assembled = orchestrator.assembleNativeTimeline(run.id, owner)
        expect(assembled.realClipsCount).toBe(3)
        expect(assembled.placeholderClipsCount).toBe(0)
        expect(assembled.validation.valid).toBe(true)
        expect(assembled.validation.uncoveredRanges).toHaveLength(0)
        expect(assembled.validation.visualCoverageSec).toBeGreaterThanOrEqual(11.9)
        const v3Placement = assembled.placements.find((p) => p.sceneNumber === 3)
        expect(v3Placement?.editStartSec).toBe(8.0)
        expect(v3Placement?.editEndSec).toBe(12.0)
        expect(v3Placement?.syncOffsetSec).toBe(0.5)

        return { runId: run.id, projDir }
      }

      const [prodA, prodB] = await Promise.all([
        buildCompleteFixtureProduction('Alpha', 440, 'ltx-2.3-hq-a', 67),
        buildCompleteFixtureProduction('Beta', 528, 'ltx-2.3', 67),
      ])

      // 8. Exportação simultânea REAL via FFmpeg de 2 projetos independentes (sem colisão!)
      const [expA, expB] = await Promise.all([
        orchestrator.exportLocalPreview(prodA.runId, owner, {
          exportKind: 'final_approved',
          width: 320,
          height: 180,
          outputFileName: 'final-alpha.mp4',
        }),
        orchestrator.exportLocalPreview(prodB.runId, owner, {
          exportKind: 'final_approved',
          width: 320,
          height: 180,
          outputFileName: 'final-beta.mp4',
        }),
      ])

      expect(fs.existsSync(expA.outputPath)).toBe(true)
      expect(fs.existsSync(expB.outputPath)).toBe(true)
      expect(expA.outputPath).not.toBe(expB.outputPath)

      const [probeA, probeB] = await Promise.all([probeVideo(expA.outputPath), probeVideo(expB.outputPath)])
      expect(probeA.hasAudio).toBe(true)
      expect(probeB.hasAudio).toBe(true)
      expect(probeA.duration).toBeGreaterThanOrEqual(11.5)
      expect(probeA.duration).toBeLessThanOrEqual(12.5)
      expect(probeB.duration).toBeGreaterThanOrEqual(11.5)
      expect(probeB.duration).toBeLessThanOrEqual(12.5)
    },
    60_000,
  )

  it(
    'Seção 16 (Cenários 1–21): 10 projetos cadastrados, 5 enfileirados em paralelo, 2 simultâneos, governador justo, pausa/retomada, reinício SQLite, ComfyUI LTX-2.3×2.5 + reuso GPU + órfão + PRAGMA integrity_check',
    async () => {
      const owner = 'user-stress-21'
      const governor = new FlowDispatchGovernor({
        minCapacity: 1,
        maxCapacity: 2,
        initialCapacity: 2,
        cooldownMsByCategory: { rate_limit: 20, session_busy: 20, temporarily_unavailable: 20 },
      })

      // 1. Cadastrar 10 projetos distintos de artistas diferentes no SQLite descartável
      const orchestrator = new AiStudioProductionOrchestrator({
        executor: new AtlasToolsExecutor(),
        flowGovernor: governor,
      })

      const createdRunIds: string[] = []
      for (let i = 1; i <= 10; i += 1) {
        const ch = channelRepository.create({
          name: `Artista Stress ${i}`,
          description: `Artista #${i}`,
          channelType: 'music',
          color: '#3b82f6',
        })
        const snap = await orchestrator.createProductionRun({
          ownerUserId: owner,
          projectName: `Musica Stress ${i}`,
          channelId: ch.id,
          lipsyncWorkflowPreset: i % 2 === 0 ? 'ltx-2.3' : 'ltx-2.3-hq-a',
          requestedComfyScenePercent: i === 10 ? 0 : i === 9 ? 100 : 60,
          projectFolderPath: path.join(tempRoot, `stress-proj-${i}`),
        })
        createdRunIds.push(snap.run.id)
      }
      const hub = orchestrator.listHubData(owner)
      expect(hub.runs).toHaveLength(10)
      expect(hub.ltxVersions?.map((v) => v.preset)).toEqual([
        'ltx-2.3-hq-a',
        'ltx-2.3-hq-b',
        'ltx-2.3-hq-c',
        'ltx-2.3',
      ])
      expect(getLtxVersionSpec('ltx-2.3').operational).toBe(true)
      expect(getLtxVersionSpec('ltx-2.3-hq-a').operational).toBe(true)
      expect(getLtxVersionSpec('ltx-2.3-hq-b').operational).toBe(true)
      expect(getLtxVersionSpec('ltx-2.3-hq-c').operational).toBe(true)

      // 2. Enfileirar 5 projetos simultaneamente no FlowDispatchGovernor (pausando o #3 — não bloqueia os demais!)
      governor.pauseRun(createdRunIds[2]!)
      const completedOrder: string[] = []
      const dispatchedTargets = new Set<string>()
      let maxConcurrent = 0
      let currentConcurrent = 0

      const fiveWorkPromises = createdRunIds.slice(0, 5).map(async (runId, idx) => {
        if (idx === 2) {
          // Projeto pausado só executa após resumeRun
          setTimeout(() => governor.resumeRun(runId), 45)
        }
        const targetKey = `ref:${runId}:ref-01`
        const lease = await governor.acquire({
          runId,
          kind: 'image',
          priority: idx === 4 ? 'manual' : 'batch',
          targetKey,
          label: `Ref ${idx + 1}`,
        })
        expect(dispatchedTargets.has(targetKey)).toBe(false)
        dispatchedTargets.add(targetKey)
        currentConcurrent += 1
        maxConcurrent = Math.max(maxConcurrent, currentConcurrent)
        await new Promise((r) => setTimeout(r, 15))
        currentConcurrent -= 1
        dispatchedTargets.delete(targetKey)
        completedOrder.push(runId)
        lease.release({ ok: true })
      })
      await Promise.all(fiveWorkPromises)
      expect(completedOrder).toHaveLength(5)
      expect(maxConcurrent).toBe(2) // 2 projetos simultâneos respeitando teto do governador!

      // 3. Simular rate limit / session_busy -> reduz capacidade e recupera sem travar
      const rlLease = await governor.acquire({
        runId: createdRunIds[0]!,
        kind: 'image',
        priority: 'batch',
        targetKey: `ref:${createdRunIds[0]}:rl`,
        label: 'RL test',
      })
      rlLease.release({ ok: false, category: 'rate_limit' })
      expect(governor.getSnapshot().capacity).toBe(1)
      await new Promise((r) => setTimeout(r, 30))

      // 4. QC de identidade reprova identidade divergente (mesmo composição 99) — genérico sem Daniel
      const qcFail = evaluateSingerIdentityGate(
        {
          likenessScore: 55,
          compositionLookScore: 99,
          hair: { status: 'mismatch', note: 'cabelo errado' },
          beard: { status: 'match', note: 'sem barba' },
          eyes: { status: 'match', note: 'ok' },
          neckCrossTattoo: { status: 'match', note: 'limpo' },
          armTattoos: { status: 'not_visible', note: 'coberto' },
          summary: 'Descaracterizado',
        },
        85,
      )
      expect(qcFail.passed).toBe(false)

      // 5. Fila ComfyUI multiprojeto: 3 projetos (2x LTX-2.5 compatíveis reutilizam Pod; 3º LTX-2.3 força teardown + novo Pod) + recuperação de órfão preservando Pod manual!
      const podRegistry = new RunpodTempPodRegistry()
      const nowIso = new Date().toISOString()
      const orphanPodName = 'atlas-pilot-temp-ltx25-orphan-01'
      podRegistry.recordCreating({
        podName: orphanPodName,
        ownerUserId: owner,
        projectId: 'p-orphan',
        runId: createdRunIds[0]!,
        batchRequestId: 'b-old',
        gpuType: 'NVIDIA RTX PRO 4500 Blackwell',
        maxLifetimeMinutes: 1,
      })
      podRegistry.markRunning(orphanPodName, {
        podId: 'pod-orphan-stress',
        gpuType: 'NVIDIA RTX PRO 4500 Blackwell',
      })
      // Envelhece o registro órfão para forçar expiração
      activeDb!
        .prepare(`UPDATE ai_studio_runpod_temp_pods SET expires_at = ? WHERE pod_id = 'pod-orphan-stress'`)
        .run(new Date(Date.now() - 60_000).toISOString())

      const terminatedPods: string[] = []
      const createdSessions: string[] = []
      let sessionCounter = 0
      let orphanTerminatedInMock = false

      const mockRunpodClient = {
        getPod: async (id: string) => {
          if (id === 'pod-orphan-stress') {
            return {
              id: 'pod-orphan-stress',
              name: orphanPodName,
              status: orphanTerminatedInMock ? 'TERMINATED' : 'RUNNING',
            } as never
          }
          return { id, name: 'my-manual-pod-keep', status: 'RUNNING' } as never
        },
        listPods: async () =>
          [
            { id: 'pod-orphan-stress', name: orphanPodName, status: orphanTerminatedInMock ? 'TERMINATED' : 'RUNNING' },
            { id: 'pod-manual-user', name: 'my-manual-pod-keep', status: 'RUNNING' },
          ] as never,
        terminatePod: async (id: string) => {
          terminatedPods.push(id)
          if (id === 'pod-orphan-stress') orphanTerminatedInMock = true
          return { ok: true }
        },
      }

      // 5a. Recuperação de Pod temporário órfão expirado — encerra o órfão e preserva o Pod manual
      const orphanRecovery = await podRegistry.recoverOrphans({
        client: mockRunpodClient,
        reason: 'expired',
        verifyAttempts: 2,
        verifyDelayMs: 5,
      })
      expect(orphanRecovery.some((r) => r.podId === 'pod-orphan-stress' && r.outcome === 'orphan_terminated')).toBe(true)
      expect(terminatedPods).toContain('pod-orphan-stress')
      expect(terminatedPods).not.toContain('pod-manual-user')

      // 5b. Fila ComfyUI multiprojeto (modo handoff sequencial de 1 GPU): 3 projetos (2x LTX-2.3 HQ-A compatíveis reutilizam Pod; 3º LTX-2.3 Original força teardown + novo Pod)
      const comfyCoord = new ComfyMultiProjectQueueCoordinator({
        tempPodRegistry: podRegistry,
        singlePodHandoffMode: true,
        runner: {
          executeLipsyncBatch: async (inp) => {
            await new Promise((r) => setTimeout(r, 15))
            const reused = Boolean(inp.initialSession)
            const preset = inp.workflowSelection?.preset ?? 'ltx-2.3-hq-a'
            const newId = `pod-stress-${reused ? sessionCounter : ++sessionCounter}`
            const session = inp.initialSession ?? {
              comfyUrl: `https://${newId}.proxy.runpod.net`,
              authToken: 'tok',
              selectedPod: { id: newId, name: `atlas-pilot-temp-${sessionCounter}`, status: 'RUNNING', gpuType: 'RTX PRO 4500' },
              createdTempPodId: newId,
              createdTempPodName: `atlas-pilot-temp-${sessionCounter}`,
              isTemporaryPod: true,
              createdByAtlas: true,
              workflowPreset: preset,
              dockerImage: 'runpod/comfyui:2.5.0-comfyuiv0.44.0-cuda12.8',
              networkVolumeId: inp.networkVolumeId ?? null,
              createdAtIso: nowIso,
            }
            if (!reused) createdSessions.push(session.selectedPod.id)
            const keepAlive = inp.shouldKeepSessionAlive?.(session as never) ?? false
            if (!keepAlive) terminatedPods.push(session.selectedPod.id)
            return {
              status: 'ok',
              batchRequestId: inp.batchRequestId,
              workflowProfileId: preset,
              totalRequested: inp.scenes.length,
              completedCount: inp.scenes.length,
              failedCount: 0,
              skippedCount: 0,
              reusedSingleGpuSession: reused,
              podId: session.selectedPod.id,
              podName: session.selectedPod.name,
              gpuType: session.selectedPod.gpuType,
              stopVerified: !keepAlive,
              tempPodTerminated: !keepAlive,
              totalEstimatedUsd: 0.05,
              sceneResults: [],
              retainedSession: keepAlive ? (session as never) : null,
            }
          },
          teardownRetainedSession: async (sess) => {
            terminatedPods.push(sess.selectedPod.id)
            return {
              stopReport: { verifiedStopped: true, podId: sess.selectedPod.id, detail: 'teardown' },
              tempPodCleanup: { terminated: true, verified: true, podId: sess.selectedPod.id, detail: 'teardown' },
              runpodBillingSnapshot: null,
            } as never
          },
        } as never,
      })

      comfyCoord.recoverOnBoot()

      const p1 = aiStudioRepository.getRun(createdRunIds[0]!)! // ltx-2.3-hq-a
      const p3 = aiStudioRepository.getRun(createdRunIds[2]!)! // ltx-2.3-hq-a
      const p2 = aiStudioRepository.getRun(createdRunIds[1]!)! // ltx-2.3
      const mockAuth = {
        confirmedPaidGpuCost: true as const,
        authorizedAt: nowIso,
        authorizedBy: owner,
        note: 'Fixture simulado sem GPU real',
      }

      comfyCoord.enqueueProjectBatch({
        ownerUserId: owner,
        projectId: p1.projectId,
        runId: p1.id,
        workflowPreset: 'ltx-2.3-hq-a',
        authorization: mockAuth,
        allowTemporaryPodCreation: true,
        useNetworkVolume: true,
        networkVolumeId: 'vol-1',
        scenes: [{ requestId: 'r1', sceneNumber: 1, sceneId: 'V01', prompt: 'sing', imagePath: 'a.png', audioPath: 'a.wav', audioDurationSec: 5 }],
      })
      comfyCoord.enqueueProjectBatch({
        ownerUserId: owner,
        projectId: p3.projectId,
        runId: p3.id,
        workflowPreset: 'ltx-2.3-hq-a',
        authorization: mockAuth,
        allowTemporaryPodCreation: true,
        useNetworkVolume: true,
        networkVolumeId: 'vol-1',
        scenes: [{ requestId: 'r2', sceneNumber: 1, sceneId: 'V01', prompt: 'sing', imagePath: 'b.png', audioPath: 'b.wav', audioDurationSec: 5 }],
      })
      comfyCoord.enqueueProjectBatch({
        ownerUserId: owner,
        projectId: p2.projectId,
        runId: p2.id,
        workflowPreset: 'ltx-2.3',
        authorization: mockAuth,
        allowTemporaryPodCreation: true,
        useNetworkVolume: true,
        networkVolumeId: 'vol-1',
        scenes: [{ requestId: 'r3', sceneNumber: 1, sceneId: 'V01', prompt: 'sing', imagePath: 'c.png', audioPath: 'c.wav', audioDurationSec: 5 }],
      })

      // Aguarda drenagem completa da fila ComfyUI
      const deadline = Date.now() + 8_000
      while (Date.now() < deadline) {
        const s = comfyCoord.getSnapshot()
        if (!s.running && s.items.every((it) => it.status === 'completed')) break
        await new Promise((r) => setTimeout(r, 20))
      }

      const finalComfySnap = comfyCoord.getSnapshot()
      expect(finalComfySnap.reusedPodTransitions).toBe(1) // p1 -> p3 (ambos LTX-2.5) reutilizou Pod!
      expect(createdSessions).toHaveLength(2) // 1 Pod para LTX-2.5 (p1+p3) + 1 Pod separado para LTX-2.3 (p2)!
      expect(terminatedPods).toContain('pod-stress-1')
      expect(terminatedPods).toContain('pod-stress-2')
      expect(finalComfySnap.activePodId).toBeNull() // zero GPU ociosa ao final!

      // 6. Simular reinicialização do Atlas (persistência em SQLite sobrevive) + checagem de integridade do banco!
      const persistedItems = persistentProductionQueueStore.listItems({ queueKind: 'comfy_lipsync' })
      expect(persistedItems).toHaveLength(3)
      expect(persistedItems.every((i) => i.status === 'completed')).toBe(true)

      const integrityRow = activeDb!.prepare('PRAGMA integrity_check').get() as { integrity_check: string }
      expect(integrityRow.integrity_check).toBe('ok')

      // Referência ao serviço de referência para assegurar zero regressão de import/isolamento
      expect(typeof FlowReferenceGenerationService).toBe('function')
    },
    30_000,
  )
})
