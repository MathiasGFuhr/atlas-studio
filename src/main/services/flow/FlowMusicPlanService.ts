import fs from 'node:fs'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { projectRepository } from '../../repositories/projectRepository'
import { musicRepository } from '../../repositories/musicRepository'
import { getUserDataPath } from '../../paths'
import { inspectTrackMasterFirst } from '../../../shared/aiStudio/masterAudioInspector'
import { planNaturalMusicCuts } from '../../../shared/aiStudio/cutPlanner'
import { isMusicQcBlocking } from '../../../shared/aiStudio/musicQualityControl'
import { runRobustMusicTranscriptionAndAlignment } from '../aiStudio/MusicAnalysisPipelineService'
import { probeAudioDuration } from '../audio/audioProbe'
import { applyEditorClassification } from '../../../shared/aiStudio/editorClassification'
import { filterHallucinatedPreviewCaptions } from '../../../shared/atlasPreview/captions'
import type { FlowMusicPlan, FlowMusicRequest, FlowMusicSnapshot } from '../../../shared/flowMusic'

const FLOW_MUSIC_PLAN_VERSION = 2
const jobs = new Map<string, FlowMusicSnapshot>()
const exporting = new Set<string>()
function context(projectId: string, trackId: string) {
  const project = projectRepository.get(projectId)
  const track = musicRepository.get(trackId)
  if (!project || !track || track.projectId !== projectId) throw new Error('Selecione uma música deste projeto.')
  const stat = fs.statSync(track.originalPath)
  if (!stat.isFile()) throw new Error('O áudio original não está disponível.')
  const key = createHash('sha256').update(JSON.stringify([projectId, trackId])).digest('hex')
  const sourceFingerprint = createHash('sha256').update(JSON.stringify([FLOW_MUSIC_PLAN_VERSION, track.originalPath, stat.size, stat.mtimeMs, project.songLyrics])).digest('hex')
  const root = path.join(getUserDataPath(), 'flow-music', key)
  return { project, track, key, root, sourceFingerprint }
}
/** O arquivo guarda a análise do áudio; a escolha do editor é aplicada a cada leitura, sem analisar de novo. */
export function classifiedMusicPlan(plan: FlowMusicPlan, trackId: string): FlowMusicPlan {
  const cuts = applyEditorClassification(plan.cuts, musicRepository.get(trackId)?.cuts ?? [])
  return cuts === plan.cuts ? plan : { ...plan, cuts }
}
function stored(ctx: ReturnType<typeof context>): FlowMusicPlan | null {
  try {
    const plan = JSON.parse(fs.readFileSync(path.join(ctx.root, 'plan.json'), 'utf8')) as FlowMusicPlan
    return plan.sourceFingerprint === ctx.sourceFingerprint && plan.projectId === ctx.project.id && plan.trackId === ctx.track.id ? classifiedMusicPlan(plan, ctx.track.id) : null
  } catch { return null }
}
export function getFlowMusicSnapshot(projectId: string, trackId: string): FlowMusicSnapshot {
  const ctx = context(projectId, trackId)
  const job = jobs.get(ctx.key)
  return { plan: stored(ctx), running: job?.running ?? false, progress: job?.progress ?? null, percent: job?.percent ?? null, error: job?.error ?? null }
}
export async function analyzeFlowMusic(input: FlowMusicRequest): Promise<FlowMusicPlan> {
  const ctx = context(input.projectId, input.trackId)
  if (jobs.get(ctx.key)?.running || exporting.has(ctx.key)) throw new Error('Já existe uma operação para esta música.')
  if (![4, 6, 8].includes(input.maxCutSec) || !['pt', 'en', 'es', 'de', 'fr', 'auto'].includes(input.language)) throw new Error('Configuração de análise inválida.')
  const cached = stored(ctx)
  if (cached?.language === input.language && cached.maxCutSec === input.maxCutSec) return cached
  const update = (progress: string, percent: number | null = null) => jobs.set(ctx.key, { plan: null, running: true, progress, percent, error: null })
  update('Medindo o áudio original')
  try {
    fs.mkdirSync(ctx.root, { recursive: true })
    const probed = await probeAudioDuration(ctx.track.originalPath)
    if (!probed || probed <= 0) throw new Error('Não foi possível medir a duração do áudio original.')
    const inspection = inspectTrackMasterFirst({ originalPath: ctx.track.originalPath, previewPath: ctx.track.previewPath, dbDurationSec: 0 })
    const duration = inspection.isMeasuredMasterPcm ? inspection.masterDurationSec : probed
    const analysis = await runRobustMusicTranscriptionAndAlignment({
      projectId: input.projectId, trackId: input.trackId, audioPath: ctx.track.originalPath,
      masterDurationSec: duration, officialLyrics: ctx.project.songLyrics ?? '', language: input.language,
      captionsDir: path.join(ctx.root, 'captions'), workspaceRootDir: ctx.root,
      onProgress: p => update(p.label, p.percent),
    })
    update('Calculando cortes naturais')
    const acoustic = analysis.acousticSnapshot
    // For compressed masters, prefer the complete decoded acoustic snapshot to a potentially shorter preview.
    const measured = !inspection.isMeasuredMasterPcm && acoustic && Math.abs(acoustic.durationSec - duration) < 0.25
      ? { duration, sampleRate: acoustic.sampleRate, energy: acoustic.rmsEnvelope, frameDuration: acoustic.frameDurationSec,
          silence: acoustic.silences.map(s => ({ start: s.startSec, end: s.endSec })), onsets: acoustic.onsets.map(o => o.timeSec) }
      : { ...inspection.analysis, duration }
    const rawCaptions = analysis.alignment.captions.length ? analysis.alignment.captions : analysis.cues
    const cleanedCaptions = filterHallucinatedPreviewCaptions(rawCaptions, duration)
    const result = planNaturalMusicCuts({
      analysis: measured, masterDurationSec: duration,
      captions: cleanedCaptions,
      alignedLines: analysis.alignment.lines, acousticVocalRegions: analysis.acousticVocalRegions, samples: inspection.isMeasuredMasterPcm ? inspection.samples : null,
      minCutSec: Math.min(3, input.maxCutSec - 1), targetCutSec: input.maxCutSec - 1, maxCutSec: input.maxCutSec,
      cutDurationMode: 'custom', generationMarginSec: 0,
    })
    if (!result.cuts.length || result.coverageGapSec > 0.005) throw new Error('A análise não produziu cortes com cobertura integral.')
    if (context(input.projectId, input.trackId).sourceFingerprint !== ctx.sourceFingerprint) throw new Error('O áudio ou a letra mudou durante a análise. Analise novamente.')
    const plan: FlowMusicPlan = {
      id: randomUUID(), projectId: input.projectId, trackId: input.trackId, trackName: ctx.track.name,
      durationSec: duration, cuts: result.cuts, captions: cleanedCaptions, bpm: analysis.estimatedBpm, language: input.language,
      maxCutSec: input.maxCutSec, sourceFingerprint: ctx.sourceFingerprint, createdAt: new Date().toISOString(),
      modelUsed: analysis.modelUsed, detail: analysis.detail,
      ...(inspection.isMeasuredMasterPcm ? { sampleRate: inspection.masterSampleRateHz } : {}),
      qcWarning: isMusicQcBlocking(analysis.qualityReport) ? 'O alinhamento da letra não passou na verificação de qualidade. Confira o áudio e todos os trechos antes de preparar cenas.' : null,
    }
    const temp = path.join(ctx.root, `plan-${plan.id}.tmp`)
    fs.writeFileSync(temp, JSON.stringify(plan, null, 2))
    fs.renameSync(temp, path.join(ctx.root, 'plan.json'))
    jobs.delete(ctx.key)
    return classifiedMusicPlan(plan, ctx.track.id)
  } catch (err) {
    jobs.set(ctx.key, { plan: null, running: false, progress: null, percent: null, error: err instanceof Error ? err.message : 'Falha na análise.' })
    throw err
  }
}

export async function exportFlowMusicCuts(projectId: string, trackId: string, planId: string): Promise<string> {
  const ctx = context(projectId, trackId)
  const plan = stored(ctx)
  if (!plan || plan.id !== planId) throw new Error('Analise a música novamente antes de exportar.')
  if (jobs.get(ctx.key)?.running || exporting.has(ctx.key)) throw new Error('Já existe uma operação para esta música.')
  if (!ctx.project.projectFolderPath || !fs.existsSync(ctx.project.projectFolderPath)) throw new Error('Defina a pasta do projeto primeiro.')
  exporting.add(ctx.key)
  const base = path.join(ctx.project.projectFolderPath, 'cortes')
  let staging: string | null = null
  try {
    fs.mkdirSync(base, { recursive: true })
    staging = fs.mkdtempSync(path.join(base, '.atlas-cortes-'))
    for (const cut of plan.cuts) {
      if (context(projectId, trackId).sourceFingerprint !== ctx.sourceFingerprint) throw new Error('O áudio ou a letra mudou durante a exportação.')
      const sr = plan.sampleRate
      await musicRepository.exportSegment(trackId, cut.editStartSec, cut.editEndSec, path.join(staging, `${cut.sceneNumber}.wav`), 'wav', 320, {
        applyFade: false, ...(sr ? { startSample: Math.round(cut.editStartSec * sr), endSample: Math.round(cut.editEndSec * sr), sampleRate: sr } : {}),
      })
    }
    if (context(projectId, trackId).sourceFingerprint !== ctx.sourceFingerprint) throw new Error('O áudio mudou durante a exportação.')
    fs.writeFileSync(path.join(staging, 'plano.json'), JSON.stringify(plan, null, 2))
    const target = path.join(base, `lote-${plan.id}-${randomUUID().slice(0, 8)}`)
    fs.renameSync(staging, target)
    staging = null
    return target
  } finally {
    if (staging) fs.rmSync(staging, { recursive: true, force: true })
    exporting.delete(ctx.key)
  }
}
