import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import type { PreviewProject } from '../../../shared/atlasPreview/contracts'
import { buildPreviewVideoPrompt, type PreviewVideoFile, type PreviewVideoScene } from '../../../shared/atlasPreview/videoProduction'
import { SHOW_COMMON_PRESET } from '../../../shared/atlasPreview/show'
import { comfyDurationSeconds } from '../../../shared/lipSyncRefs'
import { runFfmpeg } from '../audio/ffmpeg'
import { comfyQueueService } from '../comfy'
import { sqliteComfyStore } from '../comfy/comfyStore'
import { probeEditorMedia } from '../editor/editorMedia'
import { getFlowMusicSnapshot } from '../flow/FlowMusicPlanService'
import { toAtlasMediaUrl } from '../media/localImageUrl'
import { getPreviewProjectDir } from './AtlasPreviewService'

type Span = { start: number; end: number }

/** Uma cena do cantor, uma da banda e uma da plateia, as mais dentro do refrão; sem refrão conhecido, as do meio da música. */
export function proofScenes(scenes: readonly PreviewVideoScene[], refrain: Span | null): string[] {
  const visible = scenes.filter((s) => s.status !== 'skipped')
  const end = Math.max(0, ...visible.map((s) => s.end)), target = refrain ?? { start: end / 2, end: end / 2 }
  const center = (target.start + target.end) / 2
  const inside = (s: PreviewVideoScene) => Math.max(0, Math.min(s.end, target.end) - Math.max(s.start, target.start))
  const away = (s: PreviewVideoScene) => Math.abs((s.start + s.end) / 2 - center)
  return (['singer', 'band', 'audience'] as const).flatMap((track) => {
    const best = visible.filter((s) => s.track === track).sort((a, b) => inside(b) - inside(a) || away(a) - away(b))[0]
    return best ? [best.sceneId] : []
  })
}

/** Primeiro refrão da análise que a música já tem. */
export function songRefrain(p: Pick<PreviewProject, 'sourceProjectId' | 'trackId'>): Span | null {
  const cuts = getFlowMusicSnapshot(p.sourceProjectId, p.trackId).plan?.cuts ?? []
  const first = cuts.findIndex((c) => /refr|chorus/i.test(c.section ?? ''))
  if (first < 0) return null
  let last = first
  while (cuts[last + 1]?.section === cuts[first]!.section) last += 1
  return { start: cuts[first]!.editStartSec, end: cuts[last]!.editEndSec }
}

const folder = (previewId: string) => path.join(getPreviewProjectDir(previewId), 'video-production', 'comparacao')

/** A mesma cena do cantor no modo dos clipes comuns, em um lote só dela. Devolve o ID do lote. */
export async function startComparison(p: PreviewProject, scene: PreviewVideoScene): Promise<string> {
  const dir = path.join(folder(p.id), randomUUID())
  fs.mkdirSync(dir, { recursive: true })
  await comfyQueueService.refreshServer()
  const audio = path.join(dir, 'audio.wav'), seconds = scene.end - scene.start
  await runFfmpeg(['-y', '-ss', scene.start.toFixed(6), '-i', p.masterPath, '-t', seconds.toFixed(6), '-vn', '-c:a', 'pcm_s16le', audio])
  return comfyQueueService.startBatch({
    projectId: null, outputDir: dir, reuseExistingOutputs: false, preset: SHOW_COMMON_PRESET,
    scenes: [{
      refId: scene.sceneId, sceneNumber: scene.number, imagePath: scene.framePath, audioPath: audio,
      prompt: buildPreviewVideoPrompt(p, p.scenes.find((s) => s.id === scene.sceneId)!, SHOW_COMMON_PRESET),
      duration: comfyDurationSeconds(seconds, Math.max(1, sqliteComfyStore.getConfig().durationPadding))!,
    }],
  }).batch.id
}

export const pauseComparison = (batchId: string) => comfyQueueService.pause(batchId)
export const resumeComparison = (batchId: string) => comfyQueueService.resume(batchId)

/** `null` enquanto o vídeo não fica pronto. */
export async function readComparison(previewId: string, batchId: string): Promise<PreviewVideoFile | null> {
  const view = comfyQueueService.view(batchId), job = view?.jobs[0]
  if (!view || !job) throw new Error('A comparação não foi encontrada na fila.')
  if (job.status === 'error' || job.status === 'canceled') throw new Error(job.error ?? 'A comparação foi interrompida.')
  // Fila parada não termina sozinha: a prova segue sem comparação.
  if (job.status !== 'done' && view.batch.status === 'paused') throw new Error(view.batch.lastError ?? 'A comparação foi pausada.')
  if (job.status !== 'done' || !job.outputPath) return null
  const target = path.join(folder(previewId), randomUUID() + path.extname(job.outputPath))
  const probe = await probeEditorMedia(job.outputPath)
  fs.copyFileSync(job.outputPath, target)
  return { path: target, url: toAtlasMediaUrl(target), duration: probe.duration, width: probe.width, height: probe.height, fps: probe.fps }
}
