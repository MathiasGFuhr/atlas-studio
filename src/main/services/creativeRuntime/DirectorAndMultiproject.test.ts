import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { CreativeRuntimeService } from './CreativeRuntimeService'
import { CreativeJobQueueService } from './CreativeJobQueueService'
import { TypographyAndResourcesService } from './TypographyAndResourcesService'
import { FfmpegCompositionEngine } from './FfmpegCompositionEngine'
import { MotionCompositionEngine } from './MotionCompositionEngine'
import { VisionAndMusicWorkerService } from './VisionAndMusicWorkerService'
import {
  DirectorExperimentationService,
  MAX_EXPERIMENT_REFINEMENT_CYCLES,
} from './DirectorExperimentationService'
import { MultiProjectCreativeScheduler } from './MultiProjectCreativeScheduler'

const tempDirs: string[] = []
function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    try {
      fs.rmSync(tempDirs.pop()!, { recursive: true, force: true, maxRetries: 5, retryDelay: 120 })
    } catch {
      /* ignore */
    }
  }
})

describe('Fases 10 e 11 — Originalidade Cinematográfica, Experimentação A/B e Autonomia Multiprojeto (12+ Produções)', () => {
  it('adapta direção cinematográfica a cada música sem repetir fontes/aberturas nem usar ferramentas sem intenção', () => {
    const runtimeHome = makeTempDir('atlas-phase10-dir-')
    const runtime = new CreativeRuntimeService({ runtimeHomeOverride: runtimeHome })
    const typo = new TypographyAndResourcesService(runtime)
    const director = new DirectorExperimentationService(runtime, typo)

    const planA = director.planArtisticDirection(
      {
        productionId: 'prod-balada-1',
        artistId: 'artist-alpha',
        songTitle: 'Casa dos Avós',
        musicalStyle: 'gospel acustico',
        lyricsSummary: 'Saudade da varanda de madeira e da voz dos avós',
        emotionalIntent: 'intimista saudade poetico',
        bpm: 74,
        dynamicRange: 'intimate_minimal',
        hasRealFootageNeed: true,
      },
      { runtimeHomeOverride: runtimeHome },
    )

    expect(planA.cinematicApproach).toBe('intimate_editorial_stock')
    expect(planA.selectedToolIds).toContain('stock-footage-engine')
    // Não força 3D nem segmentação desnecessária em música intimista
    expect(planA.explicitlySkippedTools.some((t) => t.toolId === 'three-webgl-shaders')).toBe(true)
    expect(planA.explicitlySkippedTools.some((t) => t.toolId === 'sam2-segmentation')).toBe(true)

    // Registra memória cinematográfica da música 1
    director.recordArtistMemory(
      'artist-alpha',
      {
        productionId: planA.productionId,
        songTitle: planA.songTitle,
        openingStyle: planA.openingStrategy,
        endingStyle: planA.endingStrategy,
        primaryFontFamily: planA.recommendedFontFamily,
        dominantColorPalette: 'amber-warm-natural',
        usedTools: planA.selectedToolIds,
        meanShotDurationSec: 4.5,
        recordedAt: new Date().toISOString(),
      },
      runtimeHome,
    )

    // Música 2 do mesmo artista com intenção épica -> fonte e abertura completamente diferentes!
    const planB = director.planArtisticDirection(
      {
        productionId: 'prod-epico-2',
        artistId: 'artist-alpha',
        songTitle: 'O Muro Caiu',
        musicalStyle: 'gospel epico show',
        lyricsSummary: 'Vitória monumental no palco com coral e luzes',
        emotionalIntent: 'epico grandioso impacto',
        bpm: 126,
        dynamicRange: 'epic_explosive',
        hasDepthOr3dMotivation: true,
        hasBehindSingerTypographyMotivation: true,
      },
      { runtimeHomeOverride: runtimeHome },
    )

    expect(planB.recommendedFontFamily).not.toBe(planA.recommendedFontFamily)
    expect(planB.openingStrategy).not.toBe(planA.openingStrategy)
    expect(planB.selectedToolIds).toContain('sam2-segmentation')
    expect(planB.selectedToolIds).toContain('depth-anything-v2-small')
    expect(planB.selectedToolIds).toContain('three-webgl-shaders')
  })

  it('executa comparação A/B real de duas variantes renderizadas, inspeciona e impõe limite anti-loop', async () => {
    const runtimeHome = makeTempDir('atlas-phase10-ab-')
    const runtime = new CreativeRuntimeService({ runtimeHomeOverride: runtimeHome })
    const ffmpeg = new FfmpegCompositionEngine(runtime)
    const motion = new MotionCompositionEngine(runtime, ffmpeg)
    const vision = new VisionAndMusicWorkerService(runtime)
    const director = new DirectorExperimentationService(
      runtime,
      new TypographyAndResourcesService(runtime),
      ffmpeg,
      vision,
    )

    const varA = await motion.renderComposition(
      {
        compositionId: 'ab-opening-a',
        engine: 'hyperframes_html',
        title: 'Abertura A Minimalista',
        width: 480,
        height: 270,
        fps: 8,
        durationSec: 0.4,
        transparentBackground: false,
        outputFormat: 'mp4_h264',
        htmlSource:
          '<div style="width:480px;height:270px;background:#0d1218;display:flex;align-items:center;justify-content:center;color:#e6c788;font-size:36px;font-family:Georgia">CASA DOS AVÓS</div><script>window.__ATLAS_SEEK__=()=>{};</script>',
        parameters: {},
        version: 1,
        projectId: 'proj-ab',
      },
      { runtimeHomeOverride: runtimeHome },
    )

    const varB = await motion.renderComposition(
      {
        compositionId: 'ab-opening-b',
        engine: 'hyperframes_html',
        title: 'Abertura B Editorial',
        width: 480,
        height: 270,
        fps: 8,
        durationSec: 0.4,
        transparentBackground: false,
        outputFormat: 'mp4_h264',
        htmlSource:
          '<div style="width:480px;height:270px;background:linear-gradient(135deg,#172029,#070b0f);display:flex;flex-direction:column;align-items:center;justify-content:center;color:#fff3d1;font-family:Georgia"><div style="font-size:13px;letter-spacing:6px;color:#d8b46e">ATLAS FILMS</div><div style="font-size:38px;margin-top:8px">CASA DOS AVÓS</div></div><script>window.__ATLAS_SEEK__=()=>{};</script>',
        parameters: {},
        version: 1,
        projectId: 'proj-ab',
      },
      { runtimeHomeOverride: runtimeHome },
    )

    const abResult = await director.evaluateSequenceExperimentAB({
      experimentId: 'exp-open-01',
      sequenceName: 'Abertura Principal',
      projectId: 'proj-ab',
      variants: [
        {
          variantId: 'A',
          label: 'Minimalista',
          approachSummary: 'Título central limpo',
          previewMediaPath: varA.outputPath,
          artisticScores: { impact: 74, continuity: 80, realism: 85, rhythm: 78, originality: 70, emotion: 76, musicFit: 80 },
        },
        {
          variantId: 'B',
          label: 'Editorial Atmosférica',
          approachSummary: 'Hierarquia cinematográfica com assinatura',
          previewMediaPath: varB.outputPath,
          artisticScores: { impact: 90, continuity: 88, realism: 88, rhythm: 86, originality: 92, emotion: 91, musicFit: 93 },
        },
      ],
      runtimeHomeOverride: runtimeHome,
    })

    expect(abResult.selectedWinnerVariantId).toBe('B')
    expect(abResult.evaluations.every((e) => e.technicalInspected)).toBe(true)
    expect(abResult.undoSnapshotPreserved).toBe(true)

    // Impede loops infinitos acima do limite de ciclos
    await expect(
      director.evaluateSequenceExperimentAB({
        experimentId: 'exp-open-01',
        sequenceName: 'Abertura Principal',
        projectId: 'proj-ab',
        variants: [],
        cycleNumber: MAX_EXPERIMENT_REFINEMENT_CYCLES + 1,
        runtimeHomeOverride: runtimeHome,
      }),
    ).rejects.toThrow(/EXPERIMENT_CYCLE_LIMIT_REACHED/)
  }, 60_000)

  it('executa 12 produções independentes simultâneas sem limite artificial, isola falhas em 2 produções e recupera órfãos', async () => {
    const runtimeHome = makeTempDir('atlas-phase11-multi-')
    const runtime = new CreativeRuntimeService({ runtimeHomeOverride: runtimeHome })
    const jobs = new CreativeJobQueueService(runtime)
    const scheduler = new MultiProjectCreativeScheduler(runtime, jobs)

    const budget = scheduler.computeDynamicBudget()
    expect(budget.maxConcurrentProductions).toBe('unlimited')
    expect(budget.maxConcurrentHeavyCpu).toBeGreaterThanOrEqual(1)

    // Dispara 12 produções simultâneas; produções #4 e #9 falham intencionalmente sem derrubar as outras 10!
    const outcomes = await Promise.all(
      Array.from({ length: 12 }, (_, idx) => {
        const num = idx + 1
        return scheduler.scheduleTask(
          {
            projectId: `prod-multi-${num}`,
            runId: `run-${num}`,
            toolId: num % 2 === 0 ? 'hyperframes' : 'opencv-vision',
            label: `Composição produção #${num}`,
            workload: num % 3 === 0 ? 'cpu_vision_render' : 'light_io',
            execute: async ({ workspaceDir, reportProgress }) => {
              reportProgress(50, 'Processando')
              await new Promise((r) => setTimeout(r, 15))
              if (num === 4 || num === 9) {
                throw new Error(`Falha isolada na produção #${num}`)
              }
              const marker = path.join(workspaceDir, `ok_${num}.txt`)
              fs.writeFileSync(marker, `prod-${num}`, 'utf8')
              return { result: { num, marker }, outputArtifactPaths: [marker] }
            },
          },
          { runtimeHomeOverride: runtimeHome },
        )
      }),
    )

    const succeeded = outcomes.filter((o) => o.ok)
    const failed = outcomes.filter((o) => !o.ok)
    expect(succeeded).toHaveLength(10)
    expect(failed).toHaveLength(2)

    // Verifica isolamento total de workspaces
    const uniqueWorkspaces = new Set(outcomes.map((o) => o.workspaceDir))
    expect(uniqueWorkspaces.size).toBe(12)
    for (const okItem of succeeded) {
      expect(okItem.result && fs.existsSync(okItem.result.marker)).toBe(true)
    }

    // Verifica autorrecuperação de job órfão
    const orphan = jobs.createJob({
      projectId: 'prod-recovery',
      runId: 'run-crash',
      toolId: 'depth-anything-v2-small',
      label: 'Job interrompido simulado',
      runtimeHomeOverride: runtimeHome,
    })
    jobs.updateJob(orphan.jobId, { status: 'running', progressPercent: 30 }, runtimeHome)
    const recovered = scheduler.recoverInterruptedOnBoot(runtimeHome)
    expect(recovered.some((j) => j.jobId === orphan.jobId && j.status === 'interrupted')).toBe(true)
  })
})
