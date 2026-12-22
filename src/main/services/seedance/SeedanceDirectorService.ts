import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { getUserDataPath } from '../../paths'
import { projectRepository } from '../../repositories/projectRepository'
import { flowVideoRepository } from '../../repositories/flowVideoRepository'
import { flowImagesRegistry } from '../../repositories/flowImagesRegistry'
import { flowVideoQueueService } from '../flow/video/FlowVideoQueueService'
import { readArtistCastForChannel } from '../liveDirector/LiveDirectorService'
import { runFfmpeg, runFfmpegResult } from '../audio/ffmpeg'
import { inspectTrackMasterFirst } from '../../../shared/aiStudio/masterAudioInspector'
import { runRobustMusicTranscriptionAndAlignment } from '../aiStudio/MusicAnalysisPipelineService'
import { planNaturalMusicCuts } from '../../../shared/aiStudio/cutPlanner'
import { isMusicQcBlocking } from '../../../shared/aiStudio/musicQualityControl'
import { createExactReferenceSelection } from '../../../shared/flowVideo'
import { bumpAtlasMediaCacheGeneration } from '../media/atlasMediaCacheSignal'
import {
  availableSeedanceRoles, directSeedanceScenes, directSeedanceShot, isDuo, partitionSeedanceWindows, profileSeedanceWindows, seedanceReferencePrompts, seedanceRoleLabel, seedanceVisualDirection, seedanceVocalistLabel,
  type SeedanceAnalyzeInput, type SeedanceArtContext, type SeedancePlan, type SeedanceRole, type SeedanceShot, type SeedanceUpdateConfigInput, type SeedanceVocalistFocus, type SeedanceWindow, type SeedanceWorkspace,
} from '../../../shared/seedance/director'

const progress = new Map<string, string>()
const mutation = new Set<string>()
const audioExtensions = new Set(['.mp3', '.wav', '.flac', '.m4a', '.aac', '.ogg', '.opus', '.aiff', '.aif', '.wma'])
const imageExtensions = new Set(['.png', '.jpg', '.jpeg', '.webp'])
const videoExtensions = new Set(['.mp4', '.mov', '.webm', '.m4v'])
export function seedanceRoot() { return path.join(getUserDataPath(), 'seedance-director') }
function projectRoot(projectId: string) {
  if (!/^[a-zA-Z0-9_-]{1,96}$/.test(projectId)) throw new Error('Projeto inválido.')
  const project = projectRepository.get(projectId)
  if (!project || project.workspace === 'flow') throw new Error('Selecione um projeto musical válido.')
  return path.join(seedanceRoot(), projectId)
}
function isSafeProjectFolder(dirPath: string | null | undefined): dirPath is string {
  if (typeof dirPath !== 'string' || !dirPath.trim()) return false
  const resolved = path.resolve(dirPath)
  if (!fs.existsSync(resolved)) return false
  try { if (!fs.statSync(resolved).isDirectory()) return false } catch { return false }
  const parsed = path.parse(resolved)
  if (resolved.toLowerCase() === parsed.root.toLowerCase()) return false
  const genericRoots = new Set(
    [os.homedir(), path.join(os.homedir(), 'Downloads'), path.join(os.homedir(), 'Desktop'), path.join(os.homedir(), 'Documents')]
      .map(p => path.resolve(p).toLowerCase()),
  )
  return !genericRoots.has(resolved.toLowerCase())
}
function linkProjectFolderFromAudio(projectId: string, audioPath: string): string | null {
  const project = projectRepository.get(projectId)
  if (!project) return null
  const sourceFolder = path.resolve(path.dirname(path.resolve(audioPath)))
  if (isSafeProjectFolder(sourceFolder)) {
    const currentFolder = project.projectFolderPath?.trim()
    const currentResolved = currentFolder ? path.resolve(currentFolder) : null
    const conflict = projectRepository.getByFolderPath?.(sourceFolder, { excludeId: project.id, musicOnly: true })
    if (!conflict && (!currentResolved || currentResolved.toLowerCase() !== sourceFolder.toLowerCase())) {
      projectRepository.update?.(project.id, { projectFolderPath: sourceFolder })
    }
    return sourceFolder
  }
  return isSafeProjectFolder(project.projectFolderPath) ? path.resolve(project.projectFolderPath) : null
}
function allocateSeedancePlanDirectory(projectId: string, planId: string, projectFolder: string | null): string {
  if (projectFolder && isSafeProjectFolder(projectFolder)) {
    const base = path.join(projectFolder, 'Seedance')
    if (!fs.existsSync(path.join(base, 'plano.json'))) return base
    for (let rev = 2; rev < 1000; rev += 1) {
      const candidate = path.join(base, `revisao-${rev}`)
      if (!fs.existsSync(path.join(candidate, 'plano.json'))) return candidate
    }
    return path.join(base, `revisao-${planId.slice(0, 8)}`)
  }
  return path.join(projectRoot(projectId), planId)
}
function writeActivePointer(projectId: string, plan: SeedancePlan) {
  const root = projectRoot(projectId)
  fs.mkdirSync(root, { recursive: true })
  atomicWrite(path.join(root, 'active.json'), JSON.stringify({ id: plan.id, directory: plan.directory }, null, 2))
  if (path.resolve(plan.directory).toLowerCase().startsWith(path.resolve(root).toLowerCase() + path.sep)) {
    atomicWrite(path.join(root, 'active.txt'), plan.id)
  }
  bumpAtlasMediaCacheGeneration()
}
function readPlan(projectId: string): SeedancePlan | null {
  const root = projectRoot(projectId)
  try {
    const activeJsonPath = path.join(root, 'active.json')
    if (fs.existsSync(activeJsonPath)) {
      const pointer = JSON.parse(fs.readFileSync(activeJsonPath, 'utf8')) as { id?: string; directory?: string }
      if (typeof pointer.id === 'string' && /^[a-f0-9-]{36}$/.test(pointer.id) && typeof pointer.directory === 'string' && pointer.directory.trim()) {
        const directory = path.resolve(pointer.directory)
        const planFile = path.join(directory, 'plano.json')
        if (fs.existsSync(planFile)) {
          const plan = JSON.parse(fs.readFileSync(planFile, 'utf8')) as SeedancePlan
          if (plan.projectId === projectId && plan.id === pointer.id && path.resolve(plan.directory) === directory) return plan
        }
      }
    }
    const id = fs.readFileSync(path.join(root, 'active.txt'), 'utf8').trim()
    if (!/^[a-f0-9-]{36}$/.test(id)) return null
    const directory = path.join(root, id)
    const plan = JSON.parse(fs.readFileSync(path.join(directory, 'plano.json'), 'utf8')) as SeedancePlan
    return plan.projectId === projectId && plan.id === id && path.resolve(plan.directory) === path.resolve(directory) ? plan : null
  } catch { return null }
}
function atomicWrite(target: string, value: string) {
  const tmp = `${target}.${randomUUID()}.tmp`
  try {
    fs.writeFileSync(tmp, value, 'utf8')
    fs.renameSync(tmp, target)
  } finally { if (fs.existsSync(tmp)) fs.rmSync(tmp) }
}
function savePlan(plan: SeedancePlan) {
  fs.mkdirSync(plan.directory, { recursive: true })
  atomicWrite(path.join(plan.directory, 'plano.json'), JSON.stringify(plan, null, 2))
  const refMap = new Map(plan.references.map(r => [r.role, r.filePath]))
  const roteiro = plan.scenes.map(scene => {
    const refLines = scene.references.map((role, index) => `@Image${index+1}: ${refMap.get(role) || seedanceRoleLabel(role, plan.artContext) + ' (pendente)'}`)
    const vocalTag = scene.vocalist ? ` · ${seedanceVocalistLabel(scene.vocalist, plan.artContext)}` : ''
    return `CENA ${scene.id} — ${scene.startSec.toFixed(3)}s–${scene.endSec.toFixed(3)}s | gerar ${scene.generationSec}s${vocalTag}\n${refLines.join('\n')}\n@Audio1: ${scene.audioPath}\n\n${scene.prompt}`
  }).join('\n\n--------------------\n\n')
  atomicWrite(path.join(plan.directory, 'PROMPTS_SEEDANCE.txt'), roteiro)
  atomicWrite(path.join(plan.directory, 'DIRECAO_VISUAL.txt'), seedanceVisualDirection(plan.artContext))
}
function requirePlan(projectId: string) {
  const plan = readPlan(projectId)
  if (!plan) throw new Error('Envie e analise uma música primeiro.')
  return plan
}
function ensureFile(filePath: string, extensions: Set<string>) {
  const ext = path.extname(filePath).toLowerCase()
  if (!extensions.has(ext) || !fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    throw new Error('Selecione um arquivo de mídia válido e acessível.')
  }
  return ext
}
async function verifyImage(filePath: string) {
  ensureFile(filePath, imageExtensions)
  if (fs.statSync(filePath).size > 50 * 1024 * 1024) throw new Error('A imagem excede 50 MB.')
  await runFfmpeg(['-nostdin', '-v', 'error', '-xerror', '-i', filePath, '-map', '0:v:0', '-frames:v', '1', '-f', 'null', '-'], 30000)
}
function copyMedia(source: string, dir: string, name: string, extensions: Set<string>) {
  const ext = ensureFile(source, extensions)
  fs.mkdirSync(dir, { recursive: true })
  const dest = path.join(dir, `${name}-${randomUUID().slice(0, 8)}${ext}`)
  fs.copyFileSync(source, dest, fs.constants.COPYFILE_EXCL)
  return dest
}
function copyIfInside(filePath: string | null, oldDir: string, newDir: string): string | null {
  if (!filePath || !fs.existsSync(filePath)) return filePath
  const rel = path.relative(oldDir, filePath)
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return filePath
  const target = path.join(newDir, rel)
  fs.mkdirSync(path.dirname(target), { recursive: true })
  if (!fs.existsSync(target)) fs.copyFileSync(filePath, target)
  return target
}
function migrateLegacyPlanIntoProjectFolder(plan: SeedancePlan, projectFolder: string | null) {
  if (!projectFolder || !isSafeProjectFolder(projectFolder)) return
  const oldDir = path.resolve(plan.directory)
  const legacyRoot = path.resolve(seedanceRoot()).toLowerCase() + path.sep
  if (!oldDir.toLowerCase().startsWith(legacyRoot)) return
  const newDir = allocateSeedancePlanDirectory(plan.projectId, plan.id, projectFolder)
  if (path.resolve(newDir).toLowerCase() === oldDir.toLowerCase()) return
  fs.mkdirSync(newDir, { recursive: true })
  plan.masterPath = copyIfInside(plan.masterPath, oldDir, newDir) ?? plan.masterPath
  for (const ref of plan.references) {
    ref.sourcePath = copyIfInside(ref.sourcePath, oldDir, newDir)
    ref.filePath = copyIfInside(ref.filePath, oldDir, newDir)
  }
  for (const scene of plan.scenes) {
    scene.audioPath = copyIfInside(scene.audioPath, oldDir, newDir) ?? scene.audioPath
    scene.videoPath = copyIfInside(scene.videoPath, oldDir, newDir)
  }
  plan.directory = newDir
  plan.projectFolderPath = projectFolder
}
function assertNoActiveReferenceJobs(plan: SeedancePlan | null, message: string) {
  if (!plan?.flowBatchId) return
  const batch = flowVideoRepository.getBatch(plan.flowBatchId)
  if (batch?.scenes.some(s => s.jobs.some(j => j.status === 'queued' || j.status === 'running' || j.reconciliationRequired))) {
    throw new Error(message)
  }
}
function buildArtContextForProject(
  project: { id: string; name: string; channelId: string | null; channelName?: string | null },
  productionKey: string,
  options: { audience?: boolean; withBand?: boolean; duo?: boolean; format?: 'show' | 'clip' | 'acoustic'; brief: string; secondaryChannelId?: string | null },
): {
  context: SeedanceArtContext
  displayArtist: string
  cast: ReturnType<typeof readArtistCastForChannel>
  secondaryCast: ReturnType<typeof readArtistCastForChannel>
} {
  const duo = Boolean(options.duo)
  const secondaryChannelId = duo && options.secondaryChannelId && options.secondaryChannelId !== project.channelId ? options.secondaryChannelId : null
  const cast = readArtistCastForChannel(project.channelId)
  const secondaryCast = secondaryChannelId ? readArtistCastForChannel(secondaryChannelId) : null
  const primaryArtist = cast?.stageName ?? project.channelName ?? project.name
  const secondaryArtist = secondaryCast?.stageName ?? ''
  const context: SeedanceArtContext = {
    audience: options.audience ?? true,
    withBand: options.withBand ?? true,
    duo,
    format: options.format ?? 'show',
    ...(secondaryChannelId ? { secondaryChannelId } : {}),
    productionKey,
    artist: primaryArtist,
    ...(secondaryArtist ? { secondaryArtist } : {}),
    brief: options.brief,
    identity: [cast?.immutableTraits, cast?.distinctiveMarks, cast?.wardrobeNotes, cast?.singerSheetSummary].filter(Boolean).join('; '),
    ...(secondaryCast ? { secondaryIdentity: [secondaryCast.immutableTraits, secondaryCast.distinctiveMarks, secondaryCast.wardrobeNotes, secondaryCast.singerSheetSummary].filter(Boolean).join('; ') } : {}),
    band: cast?.bandMembers.map(m => `${m.name}: ${m.instrument} ${m.appearanceNotes ?? ''}`).join('; ') ?? '',
    equipment: [cast?.officialEquipmentNotes, secondaryCast?.officialEquipmentNotes].filter(Boolean).join(' | '),
    musicalStyle: [cast?.musicalStyleNotes, secondaryCast?.musicalStyleNotes].filter(Boolean).join(' · '),
  }
  const displayArtist = duo && secondaryArtist ? `${primaryArtist} & ${secondaryArtist}` : primaryArtist
  return { context, displayArtist, cast, secondaryCast }
}
function resolveCastSourceForRole(
  role: SeedanceRole,
  cast: ReturnType<typeof readArtistCastForChannel>,
  secondaryCast: ReturnType<typeof readArtistCastForChannel>,
): string | null {
  if (role === 'singer') return cast?.characterSheetPath ?? cast?.primaryPhotoPath ?? null
  if (role === 'co_singer') return secondaryCast?.characterSheetPath ?? secondaryCast?.primaryPhotoPath ?? null
  if (role === 'band') return cast?.bandSheetPath ?? null
  return null
}
function copyValidSourceSheet(source: string | null, directory: string, role: SeedanceRole): string | null {
  if (!source || !fs.existsSync(source) || !imageExtensions.has(path.extname(source).toLowerCase())) return null
  return copyMedia(source, path.join(directory, 'referencias'), `${role}-original`, imageExtensions)
}
async function exclusive<T>(projectId: string, run: () => Promise<T>) {
  if (mutation.has(projectId)) throw new Error('Já existe uma operação Seedance neste projeto.')
  mutation.add(projectId)
  try { return await run() } finally { mutation.delete(projectId) }
}
export function getSeedanceWorkspace(projectId: string): SeedanceWorkspace {
  const plan = readPlan(projectId)
  return {
    plan, progress: progress.get(projectId) ?? null,
    references: (plan?.references ?? []).map(ref => {
      const scene = ref.sceneId ? flowVideoRepository.getScene(ref.sceneId) : null
      const validScene = scene && scene.batchId === plan?.flowBatchId && scene.projectId === plan?.flowProjectId ? scene : null
      const asset = validScene?.assets.filter(a => a.kind === 'generated_image' && a.approvalStatus === 'pending' && !a.isMock && fs.existsSync(a.filePath)).at(-1)
      const approved = ref.filePath && fs.existsSync(ref.filePath)
      return { ...ref, filePath: approved ? ref.filePath : null, previewPath: asset?.filePath ?? null, assetId: asset?.id ?? null,
        status: validScene && ['queued', 'generating_image'].includes(validScene.status) ? validScene.status : asset ? 'waiting_image_approval' : approved ? 'approved' : validScene?.status ?? 'pending', error: validScene?.errorMessage ?? (validScene?.assets.some(a => a.isMock) ? 'O Flow está em modo simulado. Conecte a conta real ou importe a referência.' : null) }
    }),
  }
}
export async function analyzeSeedanceMusic(input: SeedanceAnalyzeInput): Promise<SeedanceWorkspace> {
  return exclusive(input.projectId, async () => {
    projectRoot(input.projectId)
    const project = projectRepository.get(input.projectId)!
    const existing = readPlan(input.projectId)
    assertNoActiveReferenceJobs(existing, 'Aguarde as referências em andamento antes de preparar outra música.')
    ensureFile(input.audioPath, audioExtensions)
    const sourceAudioPath = path.resolve(input.audioPath)
    const projectFolder = linkProjectFolderFromAudio(input.projectId, sourceAudioPath)
    const id = randomUUID()
    const directory = allocateSeedancePlanDirectory(input.projectId, id, projectFolder)
    const createdDirectory = !fs.existsSync(directory)
    fs.mkdirSync(directory, { recursive: true })
    try {
      progress.set(input.projectId, 'Preparando master e medindo áudio')
      const original = copyMedia(sourceAudioPath, directory, 'original', audioExtensions)
      const masterPath = path.join(directory, 'master.wav')
      await runFfmpeg(['-nostdin', '-y', '-i', original, '-map', '0:a:0', '-vn', '-ac', '2', '-ar', '48000', '-c:a', 'pcm_s16le', masterPath])
      const inspection = inspectTrackMasterFirst({ originalPath: masterPath, previewPath: masterPath, dbDurationSec: 0 })
      const durationSec = inspection.masterDurationSec
      if (!inspection.isMeasuredMasterPcm || durationSec <= 0 || durationSec > 3600) throw new Error('Não foi possível medir o master ou a faixa excede uma hora.')
      let analysis: Awaited<ReturnType<typeof runRobustMusicTranscriptionAndAlignment>> | null = null
      let warning: string | null = null
      try {
        analysis = await runRobustMusicTranscriptionAndAlignment({
          projectId: input.projectId, trackId: id, audioPath: masterPath, masterDurationSec: durationSec,
          officialLyrics: project.songLyrics || '', language: input.language,
          captionsDir: path.join(directory, 'legendas'), workspaceRootDir: path.join(directory, 'analysis'),
          onProgress: p => progress.set(input.projectId, p.label),
        })
        if (isMusicQcBlocking(analysis.qualityReport)) warning = 'Confira a identificação vocal e as frases: a análise da letra precisa de revisão.'
      } catch {
        warning = 'Transcrição local indisponível; cortes calculados pelo áudio. Confira os trechos vocais antes de gerar.'
      }
      progress.set(input.projectId, 'Planejando tomadas Seedance')
      const natural = planNaturalMusicCuts({
        analysis: { ...inspection.analysis, duration: durationSec }, masterDurationSec: durationSec,
        captions: analysis?.alignment.captions.length ? analysis.alignment.captions : analysis?.cues ?? [],
        alignedLines: analysis?.alignment.lines ?? [], acousticVocalRegions: analysis?.acousticVocalRegions ?? [],
        samples: inspection.samples, minCutSec: 8, targetCutSec: 12, maxCutSec: 15, cutDurationMode: 'custom', generationMarginSec: 0,
      }).cuts
      const windows = profileSeedanceWindows(partitionSeedanceWindows(durationSec, natural.map(c => ({
        startSec: c.editStartSec, endSec: c.editEndSec, vocal: c.requiresLipSync || c.intervalClass === 'lead_vocal' || c.intervalClass === 'spoken',
        lyric: c.lyricExcerpt, section: c.section ?? c.label,
      }))), inspection.analysis)
      const title = path.basename(sourceAudioPath, path.extname(sourceAudioPath))
      const { context, displayArtist, cast, secondaryCast } = buildArtContextForProject(project, `${project.id}:${title}`, input)
      const referencePrompts = seedanceReferencePrompts(context)
      const references = availableSeedanceRoles(context).map(role => ({
        role,
        prompt: referencePrompts[role],
        sourcePath: copyValidSourceSheet(resolveCastSourceForRole(role, cast, secondaryCast), directory, role),
        filePath: null,
        sceneId: null,
      }))
      const scenes: SeedancePlan['scenes'] = []
      const cutsDir = path.join(directory, 'cortes')
      fs.mkdirSync(cutsDir, { recursive: true })
      for (const scene of directSeedanceScenes(windows, context)) {
        progress.set(input.projectId, `Exportando corte ${scene.id} de ${windows.length}`)
        const audioPath = path.join(cutsDir, `${scene.id}.wav`)
        await runFfmpeg(['-nostdin', '-y', '-i', masterPath, '-af', `atrim=start_sample=${Math.round(scene.startSec * 48000)}:end_sample=${Math.round(scene.endSec * 48000)},asetpts=PTS-STARTPTS`, '-c:a', 'pcm_s16le', audioPath])
        scenes.push({ ...scene, audioPath, videoPath: null })
      }
      const plan: SeedancePlan = {
        id, projectId: input.projectId, title, artist: displayArtist, brief: input.brief, artContext: context,
        durationSec, bpm: analysis?.estimatedBpm ?? null, analysisWarning: warning,
        masterPath, sourceAudioPath, projectFolderPath: projectFolder, directory, references, scenes,
        flowProjectId: null, flowBatchId: null, createdAt: new Date().toISOString(),
      }
      savePlan(plan)
      writeActivePointer(input.projectId, plan)
      return { ...getSeedanceWorkspace(input.projectId), progress: null }
    } catch (err) {
      if (createdDirectory) fs.rmSync(directory, { recursive: true, force: true })
      throw err
    } finally { progress.delete(input.projectId) }
  })
}
export async function updateSeedanceConfig(input: SeedanceUpdateConfigInput): Promise<SeedanceWorkspace> {
  return exclusive(input.projectId, async () => {
    const plan = requirePlan(input.projectId)
    const project = projectRepository.get(input.projectId)!
    assertNoActiveReferenceJobs(plan, 'Aguarde as referências em andamento antes de alterar a configuração.')
    const linkedFolder = isSafeProjectFolder(project.projectFolderPath) ? path.resolve(project.projectFolderPath) : null
    migrateLegacyPlanIntoProjectFolder(plan, linkedFolder)
    const prevContext = plan.artContext
    const productionKey = prevContext.productionKey || `${project.id}:${plan.title}`
    const { context, displayArtist, cast, secondaryCast } = buildArtContextForProject(project, productionKey, input)
    const referencePrompts = seedanceReferencePrompts(context)
    const prevRefMap = new Map(plan.references.map(r => [r.role, r]))
    const prevSecondary = prevContext.secondaryChannelId ?? null
    const nextSecondary = context.secondaryChannelId ?? null
    const secondaryChanged = prevSecondary !== nextSecondary || !prevRefMap.has('co_singer')

    plan.brief = input.brief
    plan.artist = displayArtist
    plan.artContext = context
    plan.references = availableSeedanceRoles(context).map(role => {
      const prev = prevRefMap.get(role)
      const castSource = resolveCastSourceForRole(role, cast, secondaryCast)
      if (role === 'co_singer' && secondaryChanged) {
        return {
          role,
          prompt: referencePrompts[role],
          sourcePath: copyValidSourceSheet(castSource, plan.directory, role),
          filePath: null,
          sceneId: null,
        }
      }
      const existingSource = prev?.sourcePath && fs.existsSync(prev.sourcePath) ? prev.sourcePath : null
      const sourcePath = existingSource ?? copyValidSourceSheet(castSource, plan.directory, role)
      const existingFile = prev?.filePath && fs.existsSync(prev.filePath) ? prev.filePath : null
      return {
        role,
        prompt: referencePrompts[role],
        sourcePath,
        filePath: existingFile,
        sceneId: prev?.sceneId ?? null,
      }
    })

    const structuralChanged =
      (prevContext.format ?? 'show') !== (context.format ?? 'show') ||
      (prevContext.audience !== false) !== (context.audience !== false) ||
      (prevContext.withBand !== false) !== (context.withBand !== false) ||
      isDuo(prevContext) !== isDuo(context) ||
      prevSecondary !== nextSecondary

    const windows: SeedanceWindow[] = plan.scenes.map(s => ({
      startSec: s.startSec, endSec: s.endSec, vocal: s.vocal, lyric: s.lyric, section: s.section,
      ...(s.energy ? { energy: s.energy } : {}),
      ...(s.trend ? { trend: s.trend } : {}),
      ...(s.accentSec ? { accentSec: s.accentSec } : {}),
    }))
    const directed = directSeedanceScenes(windows, context)
    plan.scenes = directed.map((nextScene, index) => {
      const old = plan.scenes[index]!
      const keepVideo = !structuralChanged && old.shot === nextScene.shot && old.vocalist === nextScene.vocalist && old.prompt === nextScene.prompt
      return {
        ...nextScene,
        audioPath: old.audioPath,
        videoPath: keepVideo ? old.videoPath : null,
      }
    })
    savePlan(plan)
    writeActivePointer(input.projectId, plan)
    return getSeedanceWorkspace(input.projectId)
  })
}
function invalidateAudienceWhenStageChanges(plan: SeedancePlan) {
  const audience = plan.references.find(r => r.role === 'audience')
  if (!audience) return
  const prior = audience.sceneId ? flowVideoRepository.getScene(audience.sceneId) : null
  if (prior?.jobs.some(j => j.status === 'queued' || j.status === 'running' || j.reconciliationRequired)) {
    throw new Error('Aguarde a geração da plateia antes de substituir o cenário.')
  }
  // Keep old files on disk, but don't silently pair an old auditorium with a changed stage.
  audience.filePath = null
  audience.sceneId = null
}

export async function importSeedanceReference(projectId: string, role: SeedanceRole, filePath: string, asSource: boolean) {
  return exclusive(projectId, async () => {
    const plan = requirePlan(projectId)
    const ref = plan.references.find(r => r.role === role)
    if (!ref) throw new Error('Esta referência não pertence à configuração de produção.')
    const scene = ref.sceneId ? flowVideoRepository.getScene(ref.sceneId) : null
    if (scene?.jobs.some(j => j.status === 'queued' || j.status === 'running' || j.reconciliationRequired)) throw new Error('Aguarde a geração desta referência.')
    await verifyImage(filePath)
    if (role === 'stage' && !asSource) invalidateAudienceWhenStageChanges(plan)
    const saved = copyMedia(filePath, path.join(plan.directory, 'referencias'), role + (asSource ? '-original' : ''), imageExtensions)
    if (asSource) ref.sourcePath = saved
    else ref.filePath = saved
    savePlan(plan)
    return getSeedanceWorkspace(projectId)
  })
}
/** Only still-image reference generation uses the existing Flow engine. The video pipeline remains manual Seedance. */
export async function generateSeedanceReference(projectId: string, role: SeedanceRole) {
  return exclusive(projectId, async () => {
    const plan = requirePlan(projectId)
    const ref = plan.references.find(r => r.role === role)
    if (!ref) throw new Error('Esta referência não pertence à configuração de produção.')
    if ((role === 'singer' || role === 'co_singer' || role === 'band') && !ref.sourcePath) throw new Error('Anexe primeiro a ficha oficial do artista/banda para preservar a identidade.')
    const stagePath = plan.references.find(r => r.role === 'stage')?.filePath
    if (role === 'audience' && !stagePath) throw new Error('Aprove o cenário antes de gerar a plateia.')
    const prior = ref.sceneId ? flowVideoRepository.getScene(ref.sceneId) : null
    if (prior?.jobs.some(j => j.status === 'queued' || j.status === 'running' || j.reconciliationRequired)) throw new Error('A geração anterior está em andamento ou precisa de reconciliação no Flow.')
    if (!plan.flowProjectId) {
      const flowProject = projectRepository.create({ name: `Seedance · ${plan.artist} · ${plan.title}`, projectType: 'music', workspace: 'flow' })
      plan.flowProjectId = flowProject.id
      savePlan(plan)
    }
    if (!plan.flowBatchId) {
      const batch = flowVideoQueueService.createBatch({ projectId: plan.flowProjectId, title: 'Seedance · Referências', mode: 'image_only', concurrency: 3, approvalPolicy: 'manual', flowProjectMode: 'automatic' })
      plan.flowBatchId = batch.id
      savePlan(plan)
    }
    const inputs = [ref.sourcePath, role === 'audience' ? stagePath : null].filter((p): p is string => Boolean(p))
    for (const input of inputs) await verifyImage(input)
    const items = inputs.map(localPath => flowImagesRegistry.registerImage({
      projectId: plan.flowProjectId!, localPath, name: `Seedance ${role} · referência autorizada`,
      type: role === 'singer' || role === 'co_singer' ? 'cantor' : role === 'band' ? 'banda' : 'cenario',
      origin: 'flow_tag', approvalStatus: 'approved', reusable: true, uploadRightsConsented: true,
    }))
    const previousIds = new Set(flowVideoRepository.getBatch(plan.flowBatchId)?.scenes.map(s => s.id))
    const updated = flowVideoQueueService.addScene(plan.flowBatchId, {
      mode: 'image_only', imagePrompt: ref.prompt, refOverrides: { ...createExactReferenceSelection(items), editorReferenceLock: true },
      settings: { aspectRatio: '16:9', imageVariants: 1, maxCreditsPerJob: 0 },
    })
    const scene = updated?.scenes.find(s => !previousIds.has(s.id))
    if (!scene) throw new Error('Não foi possível preparar a referência.')
    ref.sceneId = scene.id
    savePlan(plan)
    await flowVideoQueueService.startBatch(plan.flowBatchId, { onlySceneIds: [scene.id], confirmedPaidRun: true, editorZeroCreditOnly: true })
    return getSeedanceWorkspace(projectId)
  })
}
export async function approveSeedanceReference(projectId: string, role: SeedanceRole, assetId: string) {
  return exclusive(projectId, async () => {
    const plan = requirePlan(projectId)
    const ref = plan.references.find(r => r.role === role)
    if (!ref) throw new Error('Esta referência não pertence à configuração de produção.')
    const scene = ref.sceneId ? flowVideoRepository.getScene(ref.sceneId) : null
    if (!scene || scene.batchId !== plan.flowBatchId || scene.projectId !== plan.flowProjectId) throw new Error('Referência inválida.')
    const asset = scene.assets.find(a => a.id === assetId && a.kind === 'generated_image' && !a.isMock && a.approvalStatus !== 'rejected')
    if (!asset) throw new Error('Imagem ainda não disponível.')
    await verifyImage(asset.filePath)
    if (role === 'stage') invalidateAudienceWhenStageChanges(plan)
    const saved = copyMedia(asset.filePath, path.join(plan.directory, 'referencias'), role, imageExtensions)
    await flowVideoQueueService.approveSceneImage(scene.id, asset.id)
    ref.filePath = saved
    savePlan(plan)
    return getSeedanceWorkspace(projectId)
  })
}
export async function importSeedanceVideo(projectId: string, sceneId: string, filePath: string) {
  return exclusive(projectId, async () => {
    const plan = requirePlan(projectId)
    const scene = plan.scenes.find(s => s.id === sceneId)
    if (!scene) throw new Error('Cena não pertence a este projeto.')
    ensureFile(filePath, videoExtensions)
    const probe = await runFfmpegResult(['-hide_banner', '-i', filePath], { allowNonZero: true, timeoutMs: 30000 })
    if (!/Stream #.*Video:/i.test(probe.stderr)) throw new Error('Arquivo não contém vídeo válido.')
    scene.videoPath = copyMedia(filePath, path.join(plan.directory, 'videos'), scene.id, videoExtensions)
    savePlan(plan)
    return getSeedanceWorkspace(projectId)
  })
}

export async function updateSeedanceScene(projectId: string, sceneId: string, patch: { shot?: SeedanceShot; vocalist?: SeedanceVocalistFocus; prompt?: string }) {
  return exclusive(projectId, async () => {
    const plan = requirePlan(projectId)
    const scene = plan.scenes.find(s => s.id === sceneId)
    if (!scene) throw new Error('Cena não pertence a este projeto.')
    if (patch.vocalist && !isDuo(plan.artContext)) throw new Error('Foco vocal individual só está disponível em produções com dupla.')
    const targetShot = patch.shot ?? scene.shot
    if (patch.vocalist && targetShot !== 'vocal') throw new Error('O foco vocal se aplica somente a tomadas de performance vocal.')
    const shotChanged = Boolean(patch.shot && patch.shot !== scene.shot)
    const vocalistChanged = Boolean(patch.vocalist && patch.vocalist !== scene.vocalist)
    if (shotChanged || vocalistChanged) {
      const targetVocalist = isDuo(plan.artContext) && targetShot === 'vocal' ? (patch.vocalist ?? scene.vocalist ?? 'both') : undefined
      const next = directSeedanceShot(scene, plan.artContext, targetShot, Number(scene.id) - 1, scene.id, targetVocalist)
      delete scene.vocalist
      Object.assign(scene, next)
      scene.videoPath = null // prior version remains in videos/; this direction needs a new take
    }
    if (patch.prompt !== undefined && patch.prompt.trim() !== scene.prompt) {
      scene.prompt = patch.prompt.trim()
      scene.videoPath = null
    }
    savePlan(plan)
    return getSeedanceWorkspace(projectId)
  })
}
