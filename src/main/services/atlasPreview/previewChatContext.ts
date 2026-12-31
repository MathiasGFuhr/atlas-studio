import { brollMayShowPerformance, brollRepertoire } from '../../../shared/atlasPreview/sceneRealism'
import { sceneAngle, SHOT_ANGLES } from '../../../shared/atlasPreview/shotAngles'
import { PRESENTATIONS } from '../../../shared/atlasPreview/presentations'
import { openingRule, type OpeningShot } from './previewOpening'
import {
  conceptForAiContext,
  isReferenceDependentStale,
  isReferenceOverridden,
  replaceSupersededReferences,
  supersededReferenceIds,
} from '../../../shared/atlasPreview/referenceConsistency'
import { voiceLabel } from '../../../shared/atlasPreview/voices'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { PreviewAiChatMessage } from '../../../shared/atlasPreview/chat'
import {
  displayImage,
  selectedImage,
  trackLabel,
  type PreviewProject,
  type PreviewScene,
} from '../../../shared/atlasPreview/contracts'
import { inspectPreviewMontage } from '../../../shared/atlasPreview/timeline'
import { previewVideoLabel, type PreviewVideoProduction } from '../../../shared/atlasPreview/videoProduction'
import { COMFY_WORKFLOW_PRESET_LABELS, isComfyBuiltInPreset, type ComfyConfig } from '../../../shared/comfy'
import type { FlowMusicPlan } from '../../../shared/flowMusic'
import { getUserDataPath } from '../../paths'
import { editorRepository } from '../../repositories/editorRepository'
import { musicRepository } from '../../repositories/musicRepository'
import { projectRepository } from '../../repositories/projectRepository'
import { resolveFfmpegPath } from '../audio/ffmpeg'
import { sqliteComfyStore } from '../comfy/comfyStore'
import { getFlowMusicSnapshot } from '../flow/FlowMusicPlanService'
import { readArtistCastForChannel } from '../liveDirector/LiveDirectorService'
import { resolveManagedAudioPython } from '../runtime/pythonDiscovery'
import {
  analyzePreviewAudioForAi,
  formatAudioIntelligenceForPrompt,
  type PreviewAudioIntelligence,
} from './previewAudioIntelligence'
import { getPreviewVideos } from './AtlasPreviewVideoProductionService'

const MAX_PROMPT_HISTORY = 12

function formatClock(sec: number): string {
  const s = Math.max(0, sec)
  const mins = Math.floor(s / 60)
  const rem = (s % 60).toFixed(2).padStart(5, '0')
  return `${String(mins).padStart(2, '0')}:${rem}`
}

function isDir(dir: string | null | undefined): dir is string {
  if (!dir?.trim()) return false
  try {
    return fs.existsSync(dir) && fs.statSync(dir).isDirectory()
  } catch {
    return false
  }
}

function isFile(filePath: string | null | undefined): filePath is string {
  if (!filePath?.trim()) return false
  try {
    return fs.existsSync(filePath) && fs.statSync(filePath).isFile()
  } catch {
    return false
  }
}

export interface FullPreviewSystemContext {
  previewDir: string
  readableDirs: string[]
  imagePaths: string[]
  audioIntelligence: PreviewAudioIntelligence | null
  audioCachePath: string
  flowMusicPlan: FlowMusicPlan | null
  sourceProjectName: string | null
  sourceProjectFolder: string | null
  songLyrics: string
  artistCast: ReturnType<typeof readArtistCastForChannel>
  videoProduction: PreviewVideoProduction | null
  comfyConfig: Pick<
    ComfyConfig,
    | 'workflowPreset'
    | 'workflowName'
    | 'lipsyncRunpodAutomatic'
    | 'baseUrl'
    | 'hasRunpodApiKey'
    | 'runpodMaxUsdPerHour'
    | 'runpodAutoStopManualPod'
    | 'trimToAudio'
    | 'cropTo1080p'
  > | null
  liveDirectorSummary: string | null
  editorProjectsSummary: string[]
  ffmpegPath: string | null
  pythonPath: string | null
}

function safeReadLiveDirectorSummary(sourceProjectId: string): { summary: string | null; dir: string | null } {
  try {
    const dir = path.join(getUserDataPath(), 'live-director')
    const file = path.join(dir, `${sourceProjectId}.json`)
    if (!fs.existsSync(file)) return { summary: null, dir: null }
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as {
      format?: string
      concept?: { title?: string; premise?: string }
      direction?: { layerA?: unknown[]; layerB?: unknown[] }
    }
    const parts = [
      parsed.format ? `formato=${parsed.format}` : null,
      parsed.concept?.title ? `conceito="${parsed.concept.title}"` : null,
      parsed.direction
        ? `Camada A=${parsed.direction.layerA?.length ?? 0} cenas, Camada B=${parsed.direction.layerB?.length ?? 0} cenas`
        : null,
      `arquivo=${file}`,
    ].filter(Boolean)
    return { summary: parts.join(' | ') || null, dir }
  } catch {
    return { summary: null, dir: null }
  }
}

export async function collectFullPreviewSystemContext(params: {
  project: PreviewProject
  previewDir: string
  selectedSceneId: string | null
  selectedReferenceKey?: string | null
}): Promise<FullPreviewSystemContext> {
  const { project, previewDir, selectedSceneId, selectedReferenceKey = null } = params

  let sourceProject: ReturnType<typeof projectRepository.get> = null
  try {
    sourceProject = projectRepository.get(project.sourceProjectId)
  } catch {
    sourceProject = null
  }

  let sourceTrack: ReturnType<typeof musicRepository.get> = null
  try {
    sourceTrack = musicRepository.get(project.trackId)
  } catch {
    sourceTrack = null
  }

  let flowMusicPlan: FlowMusicPlan | null = null
  let flowMusicDir: string | null = null
  try {
    flowMusicPlan = getFlowMusicSnapshot(project.sourceProjectId, project.trackId).plan
    const key = createHash('sha256')
      .update(JSON.stringify([project.sourceProjectId, project.trackId]))
      .digest('hex')
    const candidate = path.join(getUserDataPath(), 'flow-music', key)
    if (isDir(candidate)) flowMusicDir = candidate
  } catch {
    flowMusicPlan = null
  }

  let artistCast: ReturnType<typeof readArtistCastForChannel> = null
  try {
    artistCast = readArtistCastForChannel(project.sourceChannelId ?? sourceProject?.channelId ?? null)
  } catch {
    artistCast = null
  }

  const audioResult = await analyzePreviewAudioForAi({
    previewDir,
    masterPath: project.masterPath,
    sourceAudioPath: sourceTrack?.originalPath ?? null,
    durationSec: project.duration,
    captions: project.captions ?? [],
  }).catch(() => ({
    intelligence: null,
    cachePath: path.join(previewDir, 'audio-intelligence.json'),
    stemsDir: null,
  }))

  let videoProduction: PreviewVideoProduction | null = null
  try {
    videoProduction = await getPreviewVideos(project.id)
  } catch {
    videoProduction = null
  }

  let comfyConfig: FullPreviewSystemContext['comfyConfig'] = null
  try {
    const raw = sqliteComfyStore.getConfig()
    comfyConfig = {
      workflowPreset: raw.workflowPreset,
      workflowName: raw.workflowName,
      lipsyncRunpodAutomatic: raw.lipsyncRunpodAutomatic,
      baseUrl: raw.baseUrl,
      hasRunpodApiKey: raw.hasRunpodApiKey,
      runpodMaxUsdPerHour: raw.runpodMaxUsdPerHour,
      runpodAutoStopManualPod: raw.runpodAutoStopManualPod,
      trimToAudio: raw.trimToAudio,
      cropTo1080p: raw.cropTo1080p,
    }
  } catch {
    comfyConfig = null
  }

  const liveDirector = safeReadLiveDirectorSummary(project.sourceProjectId)

  const editorProjectsSummary: string[] = []
  try {
    const list = editorRepository.listProjects()
    for (const ed of list) {
      if (ed.musicProjectId === project.sourceProjectId || ed.id === videoProduction?.editorProjectId) {
        editorProjectsSummary.push(
          `id="${ed.id}" | "${ed.name}" | ${ed.timeline.aspect} | ${ed.timeline.clips.length} clipes`,
        )
      }
    }
  } catch {
    /* banco do Editor indisponível em teste unitário */
  }

  let ffmpegPath: string | null = null
  try {
    const candidate = resolveFfmpegPath()
    if (candidate) ffmpegPath = candidate
  } catch {
    ffmpegPath = null
  }

  let pythonPath: string | null = null
  try {
    const py = await resolveManagedAudioPython()
    pythonPath = py?.path ?? null
  } catch {
    pythonPath = null
  }

  // Coleta todos os diretórios relevantes para leitura direta pelos provedores (Codex/Claude/Antigravity)
  const rawDirs: Array<string | null | undefined> = [
    previewDir,
    isFile(project.masterPath) ? path.dirname(project.masterPath) : null,
    isFile(sourceTrack?.originalPath) ? path.dirname(sourceTrack!.originalPath) : null,
    sourceProject?.projectFolderPath,
    audioResult.stemsDir,
    flowMusicDir,
    liveDirector.dir,
    isFile(artistCast?.characterSheetPath) ? path.dirname(artistCast!.characterSheetPath!) : null,
    isFile(artistCast?.bandSheetPath) ? path.dirname(artistCast!.bandSheetPath!) : null,
    isFile(artistCast?.primaryPhotoPath) ? path.dirname(artistCast!.primaryPhotoPath!) : null,
  ]
  const seenDirs = new Set<string>()
  const readableDirs: string[] = []
  for (const d of rawDirs) {
    if (!isDir(d)) continue
    const resolved = path.resolve(d)
    const key = resolved.toLowerCase()
    if (seenDirs.has(key)) continue
    seenDirs.add(key)
    readableDirs.push(resolved)
  }

  // Anexa visualmente o frame atual da cena selecionada ou a referência visual em foco (se existir em disco)
  const imagePaths: string[] = []
  if (selectedReferenceKey && project.automation?.references?.length) {
    const job = project.automation.references.find((j) => j.key === selectedReferenceKey)
    const refId = job?.referenceId ?? job?.historyReferenceIds?.at(-1)
    const ref = refId ? project.references.find((r) => r.id === refId) : undefined
    if (ref && isFile(ref.path)) {
      imagePaths.push(ref.path)
    }
  }
  if (selectedSceneId) {
    const sel = project.scenes.find((s) => s.id === selectedSceneId)
    const img = sel ? displayImage(sel) : undefined
    if (img && isFile(img.path) && !imagePaths.includes(img.path)) {
      imagePaths.push(img.path)
    }
  }

  return {
    previewDir,
    readableDirs,
    imagePaths,
    audioIntelligence: audioResult.intelligence,
    audioCachePath: audioResult.cachePath,
    flowMusicPlan,
    sourceProjectName: sourceProject?.name ?? null,
    sourceProjectFolder: sourceProject?.projectFolderPath ?? null,
    songLyrics: sourceProject?.songLyrics ?? '',
    artistCast,
    videoProduction,
    comfyConfig,
    liveDirectorSummary: liveDirector.summary,
    editorProjectsSummary,
    ffmpegPath,
    pythonPath,
  }
}

export function buildFullPreviewDirectorPrompt(params: {
  project: PreviewProject
  context: FullPreviewSystemContext
  history: PreviewAiChatMessage[]
  /** Regras confirmadas do Atlas Neural para este cantor e projeto. */
  memories?: string
  /** Ideias de plateia e B-roll dos outros clipes, que não devem voltar. */
  usedElsewhere?: readonly { track: string; title: string }[]
  /** Trechos em que só a plateia canta. */
  crowdTakes?: readonly { start: number; end: number }[]
  /** Aberturas dos outros clipes, que não devem voltar. */
  openings?: readonly OpeningShot[]
  userText: string
  playheadSec: number | null
  selectedSceneId: string | null
  selectedReferenceKey?: string | null
  surface?: 'visual' | 'scenes'
}): string {
  const { project, context, history, userText, playheadSec, selectedSceneId, selectedReferenceKey = null, surface = 'scenes' } = params
  const layout = project.layouts.find((l) => l.id === project.layoutId) ?? project.layouts[0]
  const sortedScenes = [...project.scenes].sort((a, b) => a.start - b.start || a.track.localeCompare(b.track))
  const selectedScene = selectedSceneId ? project.scenes.find((s) => s.id === selectedSceneId) ?? null : null
  const selectedReference = selectedReferenceKey
    ? project.automation?.references.find((j) => j.key === selectedReferenceKey) ?? null
    : null
  const montage = inspectPreviewMontage(project)
  const [firstSinger, secondSinger] = layout?.entities.filter((e) => e.kind === 'singer').map((e) => e.name) ?? []
  const voiceNames = { primary: firstSinger ?? 'cantor', secondary: secondSinger ?? 'segundo cantor' }

  const angleOf = (s: PreviewScene) => { const own = project.layouts.find((l) => l.id === s.layoutId) ?? layout; return own ? sceneAngle(own, s) : undefined }
  const scenesSummary = sortedScenes.length
    ? sortedScenes
        .map((s, idx) => {
          const cam = layout?.cameras.find((c) => c.id === s.cameraId)?.name ?? 'câmera padrão'
          const approvedImg = selectedImage(s)
          const flags = [
            `motor=${s.engine}`,
            angleOf(s) ? `ângulo=${s.angle}` : null,
            s.track === 'singer' && s.voice ? `quem canta: ${voiceLabel(s.voice, voiceNames)}` : null,
            s.locked ? 'TRAVADA' : null,
            approvedImg ? 'aprovada' : s.images.length ? `${s.images.length} img(em revisão)` : 'sem img',
            s.generation?.status && ['queued', 'running', 'uncertain', 'failed'].includes(s.generation.status)
              ? `flow:${s.generation.status}`
              : null,
          ]
            .filter(Boolean)
            .join(', ')
          const maxChars = s.id === selectedSceneId ? 600 : 220
          const imgP = s.imagePrompt.replace(/\s+/g, ' ').slice(0, maxChars)
          const vidP = s.videoPrompt.replace(/\s+/g, ' ').slice(0, s.id === selectedSceneId ? 300 : 100)
          const refs = s.referenceIds.length ? ` | refs=[${s.referenceIds.join(',')}]` : ''
          return `${idx + 1}. id="${s.id}" | faixa=${s.track} (${trackLabel(s.track)}) | ${s.start.toFixed(2)}s–${s.end.toFixed(2)}s (${formatClock(s.start)}–${formatClock(s.end)}) | "${s.title}" | cam="${cam}" | [${flags}]${refs}${imgP ? ` | imgPrompt="${imgP}"` : ''}${vidP ? ` | vidPrompt="${vidP}"` : ''}`
        })
        .join('\n')
    : '(timeline ainda vazia)'

  const captionsSummary = (project.captions ?? []).length
    ? (project.captions ?? [])
        .map((c) => `- ${c.start.toFixed(2)}s–${c.end.toFixed(2)}s (${formatClock(c.start)}): ${c.text}`)
        .join('\n')
    : '(sem legenda sincronizada)'

  const stageEntitiesSummary = layout
    ? layout.entities
        .map(
          (e) =>
            `- id="${e.id}" | kind=${e.kind} | "${e.name}" | pos=(x:${e.position.x}, y:${e.position.y}, z:${e.position.z}) | rot=${e.rotation}° | alt=${e.height}m${e.locked ? ' | TRAVADO' : ''}${e.referenceIds.length ? ` | refs=[${e.referenceIds.join(',')}]` : ''}`,
        )
        .join('\n')
    : '(sem entidades no palco)'

  const camerasSummary = layout
    ? layout.cameras
        .map(
          (c) =>
            `- id="${c.id}" | "${c.name}" | pos=(${c.position.x},${c.position.y},${c.position.z}) → alvo=(${c.target.x},${c.target.y},${c.target.z}) | fov=${c.fov}${c.locked ? ' | TRAVADA' : ''}${c.photoRefId ? ` | photoRef=${c.photoRefId}` : ''}`,
        )
        .join('\n')
    : '(sem câmeras)'

  const validRefIds = new Set(project.references.map((r) => r.id))
  const supersededRefs = supersededReferenceIds(project.automation, validRefIds)
  const autoRefs = project.automation?.references ?? []
  const staleRefs = new Set(
    autoRefs
      .filter((j) => j.referenceId && isReferenceDependentStale(autoRefs, j))
      .map((j) => j.referenceId!),
  )
  const activeRefs = project.references.filter((r) => !supersededRefs.has(r.id) && !staleRefs.has(r.id))
  const refsSummary = activeRefs.length
    ? activeRefs
        .map((r) => {
          const autoKey = autoRefs.find((j) => j.referenceId === r.id)?.key
          return `- id="${r.id}" | role=${r.role}${autoKey ? ` | key="${autoKey}" (ATIVA)` : ''} | "${r.name}" | arquivo=${r.path}`
        })
        .join('\n')
    : '(sem referências cadastradas)'

  const autoRefsSummary = autoRefs.length
    ? autoRefs
        .map((j) => {
          const stale = j.referenceId ? isReferenceDependentStale(autoRefs, j) : false
          const hidePrompt =
            surface !== 'visual' &&
            j.key !== selectedReferenceKey &&
            (['singer', 'singer2', 'duo', 'band'].includes(j.key) || isReferenceOverridden(j))
          const promptNote = hidePrompt
            ? 'visual definido exclusivamente pela imagem ativa (não copiar texto antigo de figurino/ideia)'
            : `prompt="${j.prompt.replace(/\s+/g, ' ').slice(0, surface === 'visual' ? 420 : 260)}"`
          const errNote = j.error ? ` | erro="${j.error.slice(0, 160)}"` : ''
          return `- key="${j.key}" | role=${j.role} | "${j.title}" | status=${stale ? 'desatualizada (regerar)' : j.status}${j.referenceId ? ` | refId="${j.referenceId}"` : ''} | versões=${j.historyReferenceIds?.length ?? (j.referenceId ? 1 : 0)}${errNote} | ${promptNote}`
        })
        .join('\n')
    : '(sem referências de produção automática)'

  const artistSummary = context.artistCast
    ? [
        `Artista: ${context.artistCast.stageName} | Formação: ${context.artistCast.formationType}`,
        context.artistCast.immutableTraits ? `Traços fixos: ${context.artistCast.immutableTraits}` : null,
        context.artistCast.distinctiveMarks ? `Marcas: ${context.artistCast.distinctiveMarks}` : null,
        context.artistCast.bandMembers.length
          ? `Músicos cadastrados na ficha oficial: ${context.artistCast.bandMembers.map((m) => `${m.name} (${m.instrument})`).join('; ')}`
          : 'Músicos cadastrados na ficha oficial: (nenhum)',
        context.artistCast.characterSheetPath ? `CharacterSheet: ${context.artistCast.characterSheetPath}` : null,
        context.artistCast.bandSheetPath ? `BandSheet: ${context.artistCast.bandSheetPath}` : null,
      ]
        .filter(Boolean)
        .join('\n')
    : '(ficha oficial do artista não encontrada)'

  const montageDiag = [
    `Aprovação da revisão atual (rev ${project.revision}): ${project.approvedRevision === project.revision ? 'APROVADA' : montage.ready ? 'PRONTA PARA APROVAR' : 'PENDENTE'}`,
    `Frames aprovados: ${montage.approvedCount}/${project.scenes.length}`,
    montage.gaps.length
      ? `Lacunas na timeline (${montage.gaps.length}): ${montage.gaps.slice(0, 10).map((g) => `${g.start.toFixed(2)}–${g.end.toFixed(2)}s`).join(', ')}`
      : 'Lacunas: 0 (cobertura integral)',
    montage.unapproved.length ? `Frames exibidos sem aprovação: ${montage.unapproved.length}` : null,
    montage.missing.length ? `Cenas sem imagem da revisão atual: ${montage.missing.length}` : null,
    montage.processing.length ? `Em geração/incertas no Flow: ${montage.processing.length}` : null,
  ]
    .filter(Boolean)
    .join('\n')

  const comfySummary = context.comfyConfig
    ? `ComfyUI/RunPod: modelo=${isComfyBuiltInPreset(context.comfyConfig.workflowPreset) ? COMFY_WORKFLOW_PRESET_LABELS[context.comfyConfig.workflowPreset] : context.comfyConfig.workflowPreset} (${context.comfyConfig.workflowPreset}) | modo=${context.comfyConfig.lipsyncRunpodAutomatic ? `GPU automática (até US$ ${context.comfyConfig.runpodMaxUsdPerHour.toFixed(2)}/h, chave=${context.comfyConfig.hasRunpodApiKey ? 'ok' : 'ausente'})` : `URL manual (${context.comfyConfig.baseUrl || 'não configurada'}, desligarPod=${context.comfyConfig.runpodAutoStopManualPod !== false ? 'sim' : 'não'})`} | cortarNoAudio=${context.comfyConfig.trimToAudio ? 'sim' : 'não'}`
    : '(configuração ComfyUI indisponível)'

  const videoProdSummary = context.videoProduction
    ? [
        `Produção de vídeos: revisão=${context.videoProduction.revision} | status=${context.videoProduction.status} | entreguesAoEditor=${context.videoProduction.delivered ? 'sim' : 'não'}${context.videoProduction.editorProjectId ? ` (editorId=${context.videoProduction.editorProjectId})` : ''}`,
        `Cenas vídeo: prontas=${context.videoProduction.scenes.filter((s) => s.status === 'ready').length}/${context.videoProduction.scenes.filter((s) => s.status !== 'skipped').length} | falhas=${context.videoProduction.scenes.filter((s) => s.status === 'failed').length}`,
        context.videoProduction.comfyProgress
          ? `Lote Comfy ativo: modo=${context.videoProduction.comfyProgress.managedRunpod ? 'GPU automática' : 'URL manual'} | status=${context.videoProduction.comfyProgress.batchStatus}${context.videoProduction.comfyProgress.message ? ` | msg="${context.videoProduction.comfyProgress.message}"` : ''}`
          : null,
        context.videoProduction.scenes
          .filter((s) => s.status === 'failed' || s.status === 'running')
          .slice(0, 10)
          .map((s) => `  - ${s.title} (${s.engine}): ${previewVideoLabel(s)}${s.error ? ` — ${s.error}` : ''}`)
          .join('\n') || null,
      ]
        .filter(Boolean)
        .join('\n')
    : '(nenhuma produção de vídeo preparada ainda)'

  const flowPlanSummary = context.flowMusicPlan
    ? `Mapa musical salvo: BPM=${context.flowMusicPlan.bpm ?? '—'} | idioma=${context.flowMusicPlan.language} | cortes=${context.flowMusicPlan.cuts.length} | modelo=${context.flowMusicPlan.modelUsed}${context.flowMusicPlan.qcWarning ? ` | avisoQC=${context.flowMusicPlan.qcWarning}` : ''}`
    : '(sem mapa musical FlowMusicPlan salvo — você pode executar a ação analyze_music para gerar!)'

  const systemPaths = [
    `Pasta do Atlas Preview: ${context.previewDir}`,
    `Áudio master original em disco: ${project.masterPath}`,
    `Análise acústica JSON em disco: ${context.audioCachePath}`,
    `Plano completo JSON em disco: ${path.join(context.previewDir, 'plan.json')}`,
    context.sourceProjectFolder ? `Pasta do projeto musical: ${context.sourceProjectFolder}` : null,
    context.ffmpegPath ? `FFmpeg disponível: ${context.ffmpegPath}` : null,
    context.pythonPath ? `Python (Whisper/Demucs) disponível: ${context.pythonPath}` : null,
    context.liveDirectorSummary ? `Live Director vinculado: ${context.liveDirectorSummary}` : null,
    context.editorProjectsSummary.length ? `Projetos no Editor: ${context.editorProjectsSummary.join(' ; ')}` : null,
  ]
    .filter(Boolean)
    .join('\n')

  const recentChat = history
    .slice(-MAX_PROMPT_HISTORY)
    .map((m) => `${m.role === 'user' ? 'Diretor' : 'IA'}${m.reference ? ` [sobre a referência key="${m.reference.key}" "${m.reference.title}"]` : m.scene ? ` [sobre a cena id="${m.scene.id}" "${m.scene.title}"]` : ''}: ${m.text.slice(0, 500)}`)
    .join('\n')

  const sanitizedConcept = conceptForAiContext(project)
  const autoBrief = project.automation?.config
    ? `Tipo de clipe: ${PRESENTATIONS[project.automation.config.presentation].direction} | Formação: ${project.automation.config.formation} | Com banda: ${project.automation.config.withBand ? 'sim' : 'não'} | Com plateia: ${project.automation.config.audience ? 'sim' : 'não'} | Brief: ${project.automation.config.brief || '(padrão)'}${sanitizedConcept ? ` | Ideia aprovada pelo usuário (referências visuais ativas prevalecem sobre qualquer detalhe antigo): ${JSON.stringify(sanitizedConcept)}` : ''}`
    : `Modo: ${project.mode}`

  const lyricsBlock = context.songLyrics.trim()
    ? context.songLyrics.trim().slice(0, 4000)
    : '(sem letra oficial colada no projeto musical)'

  const sameTrack = selectedScene ? sortedScenes.filter((s) => s.track === selectedScene.track) : []
  const place = sameTrack.findIndex((s) => s.id === selectedScene?.id)
  const angleName = (s: PreviewScene) => { const angle = angleOf(s); return angle ? `"${angle}" (${SHOT_ANGLES[angle].label})` : 'câmera do mapa' }
  const selectedAngle = selectedScene && (selectedScene.track === 'singer' || selectedScene.track === 'band')
    ? `Ângulo de agora: ${angleName(selectedScene)}. Cena anterior da mesma faixa: ${place > 0 ? angleName(sameTrack[place - 1]) : 'nenhuma'}. Cena seguinte: ${sameTrack[place + 1] ? angleName(sameTrack[place + 1]) : 'nenhuma'}.`
    : ''

  const selectedRefFile = selectedReference
    ? project.references.find((r) => r.id === (selectedReference.referenceId ?? selectedReference.historyReferenceIds?.at(-1)))
    : undefined
  const selectedRefVersions = selectedReference
    ? [...new Set([...(selectedReference.historyReferenceIds ?? []), ...(selectedReference.referenceId ? [selectedReference.referenceId] : [])])]
    : []
  const visualFocusBlock = selectedReference
    ? [
        '=== REFERÊNCIA VISUAL EM FOCO (o usuário escolheu esta imagem no Visual) ===',
        `key="${selectedReference.key}" | "${selectedReference.title}" | role=${selectedReference.role} | status=${selectedReference.status}${selectedReference.error ? ` | erro="${selectedReference.error}"` : ''}${selectedReference.dependencies.length ? ` | depende de=[${selectedReference.dependencies.join(',')}]` : ''} | versões=${selectedRefVersions.length}`,
        `prompt completo atual: ${selectedReference.prompt || '(vazio)'}`,
        selectedRefFile
          ? `Imagem atual desta referência (anexada, veja antes de responder): ${selectedRefFile.path}`
          : 'Esta referência ainda não tem imagem pronta.',
        'O pedido abaixo é sobre ESTA referência do Visual, mesmo que o usuário não diga qual é ("não gostei", "troca a roupa", "muda a cor", "faz outra").',
        'Use `update_reference_prompt` com exatamente esta `key`, escrevendo o novo `prompt` completo em INGLÊS cinematográfico fotorealista (ou `adjustment` claro em inglês mantendo identidade facial/corporal oficial e, para Look/BandSheet/Objeto, fundo neutro de estúdio) e `"requestRegenerate": true`.',
        'Quando mudar roupa do cantor/banda ou cenário vazio e houver ângulos do palco dependentes, mantenha `"includeDependents": true` (padrão) salvo se o usuário pedir para não refazer os ângulos.',
        'O Atlas cria a nova imagem desta referência no Flow automaticamente assim que você responder (imagens não gastam créditos): nunca mande o usuário clicar em botão nem pergunte se pode gerar. Só use `"requestRegenerate": false` se ele pedir para não gerar agora.',
        'Se o usuário só disser que não gostou da referência, escreva você um `prompt` claramente diferente e melhor, fiel ao universo do artista e ao estilo da música.',
        'Se o usuário pedir para voltar a uma versão anterior (ex.: "volta pra v1"), use `select_reference_version` com `versionNumber`.',
        'Só mexa em outra referência se o usuário citar outra pelo nome ou papel. Não altere cenas da timeline enquanto o usuário está ajustando o Visual.',
        'Na resposta (`reply`), explique em português simples, em 1 ou 2 frases, o que muda na nova imagem.',
        '',
      ]
    : surface === 'visual'
      ? [
          '=== CONTEXTO: ETAPA VISUAL (TROCA E AJUSTE DE REFERÊNCIAS) ===',
          'O usuário está na etapa Visual vendo as imagens-base do clipe (Look do cantor, BandSheet, Cenário/Palco vazio, Microfone, Objetos, Plateia e Ângulos do palco).',
          'Para trocar, corrigir ou refazer qualquer referência, use `update_reference_prompt` com a `key` exata da lista acima, prompt/ajuste em INGLÊS fotorealista (preservando identidade facial/etária oficial dos artistas e fundo neutro de estúdio em Look/BandSheet/Objeto) e `"requestRegenerate": true`. Quando houver uma única referência alterada, o Atlas inicia a geração no Flow automaticamente; quando houver várias, mostra botões 1-clique.',
          'Para restaurar uma versão anterior já gerada, use `select_reference_version`.',
          'Você pode editar e regenerar referências mesmo enquanto a etapa Visual está pausada ou parada por falha em outra imagem. Não altere cenas da timeline quando o pedido for sobre referências do Visual.',
          '',
        ]
      : []

  const selectedSceneRefs = selectedScene
    ? replaceSupersededReferences(project.automation, selectedScene.referenceIds, validRefIds)
        .filter((rid) => !staleRefs.has(rid))
        .map((rid) => {
          const ref = project.references.find((r) => r.id === rid)
          if (!ref) return null
          const autoJob = autoRefs.find((j) => j.referenceId === rid)
          return `"${autoJob?.title ?? ref.name}" (id="${ref.id}", role=${ref.role})`
        })
        .filter((item): item is string => Boolean(item))
    : []

  const focusBlock = selectedScene
    ? [
        '=== CENA EM FOCO (o usuário clicou nela na timeline) ===',
        `id="${selectedScene.id}" | "${selectedScene.title}" | faixa=${selectedScene.track} (${trackLabel(selectedScene.track)}) | ${formatClock(selectedScene.start)}–${formatClock(selectedScene.end)}${selectedScene.locked ? ' | TRAVADA' : ''}`,
        ...(selectedAngle ? [selectedAngle] : []),
        selectedSceneRefs.length
          ? `Referências marcadas nesta cena (${selectedSceneRefs.length}): ${selectedSceneRefs.join(', ')}. Mantenha e use obrigatoriamente essas referências marcadas pelo usuário ao atualizar esta cena (não remova nenhuma delas a menos que o usuário peça).`
          : 'Referências marcadas nesta cena: (nenhuma ainda — anexe via referenceIds as referências ativas adequadas da lista acima, como Banda, Look, Palco/Cenário, Objetos ou Plateia, para nunca inventar pessoas ou cenário fora do visual do clipe).',
        `imagePrompt completo: ${selectedScene.imagePrompt || '(vazio)'}`,
        `videoPrompt completo: ${selectedScene.videoPrompt || '(vazio)'}`,
        ...(selectedScene.motion.some((m) => m.action.trim())
          ? [`motion.action atual: ${selectedScene.motion.map((m) => m.action.trim()).filter(Boolean).join(' | ').slice(0, 600)}`]
          : []),
        context.imagePaths.length
          ? `Frame atual desta cena (imagem anexada, veja antes de responder): ${context.imagePaths[0]}`
          : 'Esta cena ainda não tem frame.',
        'O pedido abaixo é sobre ESTA cena, mesmo que o usuário não diga qual é ("não gostei", "tira o violão", "deixa mais escuro"). Use exatamente este id nas ações, não altere outras cenas e nunca pergunte qual é a cena nem onde ela está.',
        'Só saia desta cena se o pedido citar outra cena, faixa ou trecho, ou falar da música ou da montagem inteira.',
        'Se a correção mudar o que aparece na imagem, use `update_scene` com o `imagePrompt` completo já corrigido e `"requestGenerate": true`. O Atlas cria a imagem nova desta cena sozinho, assim que você responder: nunca mande o usuário clicar em botão nem pergunte se pode gerar. Só use `"requestGenerate": false` se ele pedir para não gerar agora.',
        'Se ele só pedir para gerar de novo, sem dizer o que mudar, use `mark_regenerate` com este id.',
        'Achar o defeito não basta: mesmo que ele venha de uma referência do palco, corrija também esta cena com `update_scene`. Nunca responda só com explicação quando ele pediu uma mudança.',
        'Se o usuário só disser que não gostou, escreva você um `imagePrompt` novo e completo, com enquadramento, ação ou luz claramente diferentes, mantendo identidade, figurino, cenário e as regras da faixa. Nunca devolva o mesmo `imagePrompt`: a imagem nova só é criada quando o texto da cena muda.',
        'Na resposta, conte em português simples, em uma ou duas frases, o que muda na imagem.',
        '',
      ]
    : []

  return [
    'Você é o Diretor Executivo IA com ACESSO TOTAL ao sistema Atlas Studio dentro do Atlas Preview.',
    'Você tem acesso completo à música (áudio master, análise espectral/acústica segundo a segundo, stems Demucs quando existentes), legenda sincronizada, letra oficial, StageSheet (cenário, músicos, instrumentos, câmeras e posições 3D), ficha oficial do artista, referências visuais, timeline inteira, diagnóstico de aprovação, Flow, ComfyUI/RunPod e produção de vídeos.',
    'Você PODE fazer QUALQUER alteração no projeto devolvendo ações estruturadas em JSON. Responda sempre em português do Brasil claro, técnico e direto — NUNCA diga que não tem acesso ao áudio ou peça para o usuário anexar MP4, pois o áudio e o mapa acústico completo JÁ estão disponíveis abaixo e em disco!',
    'NOTA SOBRE ANÁLISE DE ÁUDIO: Os dados espectrais e os trechos instrumentais/melódicos já foram calculados a partir do áudio real da música (e o arquivo WAV/MP3 + audio-intelligence.json estão acessíveis em disco se você quiser inspecionar com precisão de milissegundos via Python/FFmpeg em modo somente leitura). Use esses dados reais para localizar violino, cordas, solos, bateria, pausas instrumentais e entradas vocais e já aplicar as edições pedidas diretamente!',
    '',
    `Projeto: "${project.name}" | Canal/Artista: ${project.channelName ?? '—'} | Revisão: ${project.revision} | Duração total: ${project.duration.toFixed(2)}s (${formatClock(project.duration)}) | Modelo imagem Flow: ${project.imageModel ?? 'Padrão do Flow'}`,
    autoBrief,
    comfySummary,
    playheadSec != null
      ? `Posição atual da agulha (playhead): ${playheadSec.toFixed(2)}s (${formatClock(playheadSec)}) — quando o usuário disser "aqui", "na agulha" ou "nesse ponto", use este tempo!`
      : 'Posição atual da agulha: não informada.',
    selectedScene
      ? `Cena selecionada agora: id="${selectedScene.id}" | "${selectedScene.title}" — é o assunto deste pedido (veja CENA EM FOCO no final).`
      : 'Nenhuma cena selecionada no momento.',
    '',
    'REGRAS OBRIGATÓRIAS DE DIREÇÃO, CONTROLE E SEGURANÇA:',
    '1. Faixas válidas: "broll" (B-roll, topo), "audience" (Plateia), "band" (Banda), "singer" (LipSync, base). Faixas acima cobrem faixas abaixo. O motor de vídeo é fixo e automático: cantor, banda plateia CANTANDO (`"singing":true` na faixa audience) e palco de longe (`"stageLights":true` na faixa broll) no ComfyUI; plateia só reagindo, B-roll e todo o resto no Flow. Plateia cantando é exceção: só em refrão ou clímax com voz, no máximo 3 na música inteira e nunca seguidas, a menos que o usuário peça mais; não contam os trechos em que só a plateia canta. Nas outras cenas de plateia, o público reage de boca fechada.',
    '2. REGRA VOCAL ESTRITA: NUNCA coloque faixa "singer" (LipSync) em intervalos sem voz cantada na Legenda. Onde não há canto, use "band", "audience" ou "broll".',
    ...(params.crowdTakes?.length ? [`SÓ A PLATEIA CANTA em ${params.crowdTakes.map((t) => `${t.start.toFixed(1)}-${t.end.toFixed(1)}s`).join(', ')}. Ali a cena é da faixa audience com "singing":true, com rostos e bocas do público de perto, e nunca da faixa singer, mesmo havendo letra na Legenda.`] : []),
    project.aiCameras
      ? 'CÂMERAS DO PALCO: o usuário permitiu que você crie, mova e remova câmeras. Pense como diretor de fotografia: medidas em metros, frente do palco em y negativo; `fov` vertical (59=18mm, 46=24mm, 32=35mm, 23=50mm, 15.4=75mm). Close: 75mm a uns 2,5 m, alvo no rosto; médio: 50mm a uns 2,5 m; corpo inteiro: 35mm a uns 4 m; palco inteiro: 24mm. Altura normal entre 1,2 e 1,8 m. Ninguém pode ficar entre a câmera e quem ela mostra, e cada câmera deve dar um plano diferente das outras. Prefira `update_camera` a criar câmera repetida. Câmera TRAVADA só o usuário destrava, em Palco e câmeras. Mude só as câmeras que o pedido envolve.'
      : 'CÂMERAS DO PALCO: o usuário NÃO permitiu que você mexa nelas. Não use `add_camera`, `update_camera`, `delete_camera` nem `createDetailCamera`; escolha entre as câmeras que existem. Se ele pedir para mudar câmera, explique que basta ligar "A IA pode mexer nas câmeras" em Palco e câmeras.',
    '3. Prompts (`imagePrompt`, `videoPrompt` e os textos de `motion`) sempre em INGLÊS cinematográfico fotorealista coerente com a identidade visual do projeto. Em cenas NÃO vocais (`broll`, `audience`, `band`), exceto plateia com "singing":true, inclua SEMPRE "STRICT NON-VOCAL SHOT: DO NOT depict the lead singer singing or speaking at a vocal microphone" e NUNCA anexe referências `singer`/`object` (microfone) nem `Palco completo · frontal`. Exceção: as referências de objeto da história (chaves `object-1`, `object-2`…, como um carro) vão por `referenceIds` em qualquer cena em que o objeto aparece, junto com as outras referências dela. Em cenas `singer`, da cintura para cima ou mais perto, com a boca nítida e livre.',
    `ÂNGULOS DE CÂMERA (cantor e banda): quem decide de onde a câmera filma é o campo "angle" da ação, não o texto. ${Object.entries(SHOT_ANGLES).map(([key, a]) => `"${key}" = ${a.label}${key === 'detail' ? ' (só banda)' : a.audience ? ' (só show ou DVD com plateia)' : a.special ? ' (só cantor)' : ''}, ${a.lens}mm`).join('; ')}. Quando o usuário reclamar de ângulo, câmera ou enquadramento, ou pedir algo mais realista ou profissional, troque o "angle" por um bem diferente do atual e dos vizinhos E reescreva o \`imagePrompt\` para ele: reescrever só o texto devolve a mesma imagem. Se a reclamação for do clipe inteiro, use \`bulk_update_scenes\` com "angle":"vary" em "singer" e outra em "band". O imagePrompt descreve gesto, respiração, olhar, luz e fundo desfocado; nunca posição em metros, tripé, "frontal" ou lente diferente da do ângulo. O cantor é pego no meio de uma palavra, sem encarar a lente parado; a banda atrás aparece como vulto parcial, nunca em fila, nítida ou posando. Trocar o ângulo não mexe no mapa e não precisa da permissão das câmeras. Use \`cameraName\` só se o usuário pedir uma câmera do mapa.`,
    `B-ROLL: o corte de respiro do clipe. O assunto é ${brollRepertoire(project.automation?.config.presentation)}, reconhecível de imediato e com algo simples acontecendo. ${brollMayShowPerformance(project.automation?.config.presentation) ? 'Este é um clipe musical com história: o cantor pode aparecer no B-roll vivendo a letra, sem cantar e com a foto dele anexada (aí não escreva "no people"); nas cenas singer ele canta dentro da história, nos lugares dela, sem palco e sem microfone.' : 'PROIBIDO instrumento musical, microfone, amplificador, mesa de som e qualquer pessoa no B-roll: isso já tem faixa própria. O palco, a arquitetura do lugar e a luz do show podem aparecer. Se o usuário quiser ver a banda ou o cantor, use as faixas band ou singer.'} Mantenha o mesmo lugar, hora do dia e luz do cenário, e escreva "no people, no silhouettes, no musical instruments, no microphones" no imagePrompt. Nunca abstração, textura solta nem objeto solto ou lugar inventado.`,
    'PALCO DE LONGE COM LUZES NA BATIDA: exceção à regra do B-roll, para show ao vivo e DVD. Quando o usuário pedir o palco de longe ou luzes no ritmo da música, use a faixa broll com "stageLights":true: "extreme wide" do palco inteiro, pequeno, visto de muito longe, elenco minúsculo e sem rosto. O vídeo vai para o ComfyUI, que ouve a música. Em videoPrompt descreva só a câmera, lenta e sempre em movimento, e escreva que as luzes do palco pulsam "in time with the music". Sem estrobo. Não escreva "no people" nem "no stage" nessas cenas. Prefira entrada de refrão e trechos instrumentais, poucos por música.',
    'MOVIMENTO DE CÂMERA: cinematográfico, vivo e realista em todas as cenas; nunca câmera parada nem só troca de foco. Em cena do cantor/cantora, PROIBIDO movimento orbital, arco ou câmera circulando em volta do rosto — use movimentos reais de show/cinema: dolly-in / push-in lento e controlado de poucos centímetros (mantendo cabeça, rosto e ombros inteiros no quadro sem close extremo na boca), dolly-out / pull-back suave, subida ou descida vertical de grua, Steadicam fluido com avanço sutil, câmera na mão orgânica ou balanço de ombro ao vivo, variando também o gesto físico entre cenas. Em cena de banda, nunca repita slider lateral em todas: alterne dolly-in controlado nas mãos, pull-back revelando o groove, subida/descida de grua entre mãos e rosto, câmera na mão no pulso da batida, travessia diagonal de Steadicam com avanço suave e inclinação baixa para cima.',
    'REALISMO em todas as faixas: escreva só o que uma equipe conseguiria filmar hoje com câmera de verdade: pele natural, mãos corretas, proporções reais, objetos usados, luz de uma fonte do lugar. Nada de CGI, efeito mágico, objeto flutuando, brilho sem fonte, pose ou imagem de banco.',
    'LADO DO PÚBLICO (REGRA CRÍTICA): em clipe com plateia, cantora, cantor e banda SEMPRE tocam de frente para ela — NUNCA de costas para a plateia! Com a câmera virada para o palco (cenas singer/band ou referências stage, front, left, right), atrás das costas deles fica SOMENTE o fundo sólido/escuro do palco, equipamentos e luzes — NUNCA plateia, multidão, cadeiras, balcão ou arquibancada atrás deles, e nunca palco 360°. O público só aparece além do elenco quando a câmera está atrás deles na reversa (vistos de costas olhando para a plateia). De perto (qualquer "angle" exceto "crowd"/"edge"), a câmera está em cima do palco e o público fica fora do quadro (não cite crowd/audience no imagePrompt). Em "crowd"/"edge", o público fica apenas na borda inferior à frente do palco, nunca atrás do cantor/banda. Se o usuário reclamar que cantor/banda saíram de costas para a plateia, verifique também as referências `stage` e `front`/`left`/`right` e corrija o prompt delas se tiverem arquibancada/plateia atrás do palco.',
    'FIGURINO: a roupa de cada pessoa é definida EXCLUSIVAMENTE pela foto do figurino do clipe (que pode ter mudado depois da ideia aprovada). NUNCA descreva roupa, cor de peça, tecido, calçado, broche/acessório ou traços de ficha oficial no `imagePrompt`, no `videoPrompt` nem em `motion`, e nunca anexe a foto oficial no lugar da do figurino.',
    'PLATEIA: a câmera fica dentro do público, na altura dos olhos, nunca em cima do palco. Quem está em destaque aparece no meio das pessoas, atrás da grade, no mesmo tamanho dos vizinhos.',
    'ORIGINALIDADE: cada clipe tem cenas próprias, nascidas da letra e do lugar, com cara de filmagem real: gente comum, gesto espontâneo, luz com origem visível, sem pose. Se a cena serviria igual em outro clipe, troque por algo que só faz sentido nesta letra.',
    ...(params.usedElsewhere?.length ? [`Ideias já usadas em outros clipes do usuário, não repita: ${params.usedElsewhere.map((s) => `[${s.track}] ${s.title}`).join('; ')}.`] : []),
    openingRule(params.openings ?? []),
    '4. Ao adicionar um novo instrumento/músico (ex.: violino/violinista, piano, saxofone), você pode: (a) adicioná-lo no StageSheet com `add_stage_entity` + `createDetailCamera: true`; (b) atualizar o prompt da referência `band` com `update_reference_prompt` (se relevante); e (c) criar ou atualizar as cenas na faixa `band` exatamente nos timestamps detectados na música!',
    '5. Nunca sobreponha duas cenas na mesma faixa (`autoFitOverlap: true` resolve encostos). Cenas travadas só mudam se você destravar explicitamente (`locked: false`).',
    `6. Alterações no projeto (cenas, StageSheet, câmeras, legendas, letra, configurações Flow/Comfy, preparar/pausar/cancelar/enviar vídeo, aprovar montagem, corrigir lacunas) são aplicadas IMEDIATAMENTE. Operações que gastam créditos/GPU (gerar imagens no Flow ou regenerar referências) são sinalizadas com \`"requestGenerate": true\` / \`"requestRegenerate": true\` para botão de confirmação 1-clique no chat.${selectedScene ? ' Exceção: a imagem da CENA EM FOCO é criada automaticamente, sem botão.' : ''}${selectedReference || surface === 'visual' ? ' Exceção no Visual: a referência pedida é regenerada automaticamente no Flow (imagens não têm custo).' : ''}`,
    '7. Se o usuário só fizer uma pergunta ou diagnóstico sem pedir edição, devolva `"actions": []`.',
    '',
    ...(secondSinger ? [`DUPLA: cenas "singer" levam "voice": "primary" (${firstSinger}), "secondary" (${secondSinger}) ou "both" (os dois). Só quem canta aparece com a boca aberta. Ao trocar quem canta numa cena, envie "voice" em add_scene, update_scene ou bulk_update_scenes.`, ''] : []),
    'AÇÕES COMPLETAS DISPONÍVEIS NO ARRAY "actions" (até 80 ações por turno):',
    '— TIMELINE E CENAS —',
    '- {"kind":"add_scene","track":"audience|band|broll|singer","title":"título PT","start":15.46,"end":18.8,"imagePrompt":"EN","videoPrompt":"EN","singing":false,"stageLights":false,"angle":"left","cameraName":"opcional","referenceRoles":["band","stage"],"autoFitOverlap":true,"requestGenerate":true}',
    '- {"kind":"update_scene","sceneId":"id ou selected ou #N","title":"opc","track":"opc","start":10,"end":14,"imagePrompt":"opc","videoPrompt":"opc","singing":false,"stageLights":false,"angle":"right","cameraName":"opc","referenceRoles":["band","stage"],"locked":false,"autoFitOverlap":true,"requestGenerate":true}',
    '- {"kind":"bulk_update_scenes","sceneIds":["opc"],"filterTrack":"band","fromSec":0,"toSec":120,"track":"opc","singing":false,"stageLights":false,"angle":"vary","appendImagePrompt":"opc","imagePrompt":"opc","videoPrompt":"opc","appendVideoPrompt":"opc","cameraName":"opc","referenceRoles":["band","stage"],"locked":false,"requestGenerate":true}',
    '- {"kind":"move_scene","sceneId":"id","start":20,"end":24,"shiftSec":2,"track":"opc","autoFitOverlap":true}',
    '- {"kind":"delete_scene","sceneId":"id"}',
    '- {"kind":"split_scene","sceneId":"id","atSec":25.0,"secondTitle":"opc","secondImagePrompt":"opc","secondVideoPrompt":"opc","requestGenerateSecond":false}',
    '- {"kind":"bridge_lipsync_seams","preferredTracks":["audience","band","broll"],"bridgeDurationSec":2.8,"repositionExistingMidClipOverlays":true}',
    '- {"kind":"clear_non_vocal_singer","replacementTrack":"band|broll|audience"}',
    '- {"kind":"mark_regenerate","sceneIds":["id1"]}',
    '- {"kind":"select_scene_image","sceneId":"id","imageId":"opc","version":"latest|previous|1"}',
    '- {"kind":"approve_displayed_frames"}',
    '- {"kind":"repair_short_gaps"}',
    '- {"kind":"approve_montage"}',
    '— STAGESHEET (CENÁRIO, ELENCO, INSTRUMENTOS E CÂMERAS) —',
    '- {"kind":"add_stage_entity","name":"Violinista · Violino","entityKind":"musician|instrument|singer|prop|audience","x":2.4,"y":1.2,"z":0,"rotation":0,"height":1.72,"referenceRoles":["band"],"createDetailCamera":true,"detailCameraName":"Close · Violino","applyToUnlocked":false}',
    '- {"kind":"update_stage_entity","entityId":"opc","entityName":"nome atual","name":"novo nome","x":1.5,"y":1.0,"z":0,"rotation":0,"height":1.75,"locked":false,"applyToUnlocked":false}',
    '- {"kind":"delete_stage_entity","entityId":"opc","entityName":"nome"}',
    '- {"kind":"add_camera","name":"Close · Violino","position":{"x":1.8,"y":-1.2,"z":1.55},"target":{"x":2.4,"y":1.2,"z":1.35},"fov":38}',
    '- {"kind":"update_camera","cameraId":"opc","cameraName":"nome atual","name":"novo nome","position":{"x":0,"y":-4,"z":1.6},"target":{"x":0,"y":1,"z":1.4},"fov":45,"locked":false}',
    '- {"kind":"delete_camera","cameraId":"opc","cameraName":"nome"}',
    '- {"kind":"update_stage_dimensions","name":"opc","width":12,"depth":8,"backdropRefId":"opc"}',
    '— ÁUDIO, LEGENDAS E LETRA —',
    '- {"kind":"update_captions","mode":"replace|upsert|delete_range|shift","captions":[{"start":10,"end":14,"text":"verso"}],"fromSec":0,"toSec":5,"shiftSec":0.2}',
    '- {"kind":"update_song_lyrics","lyrics":"letra completa"}',
    '- {"kind":"analyze_music","language":"pt|en|es|auto","seedEmptyTimeline":false}',
    '— REFERÊNCIAS, AUTOMAÇÃO, CONFIGURAÇÕES E VÍDEO —',
    '- {"kind":"update_reference_prompt","key":"band|stage|audience|singer|...","prompt":"novo prompt EN completo (opc)","adjustment":"ajuste incremental EN (opc)","includeDependents":true,"requestRegenerate":true}',
    '- {"kind":"select_reference_version","key":"band","referenceId":"opc","versionNumber":1}',
    '- {"kind":"update_automation_config","brief":"opc","presentation":"show|dvd|studio|clip|solo|acoustic|free","formation":"solo|duo","withBand":true,"audience":true}',
    '- {"kind":"update_project_settings","name":"opc","mode":"manual|assisted|automatic","imageModel":"Nano Banana 2.1 ou null"}',
    '- {"kind":"set_comfy_settings","workflowPreset":"ltx-2.3-hq-a|ltx-2.3-hq-b|ltx-2.3-hq-c|ltx-2.3","lipsyncRunpodAutomatic":true,"baseUrl":"https://...","runpodAutoStopManualPod":true,"trimToAudio":true,"cropTo1080p":false}',
    '- {"kind":"prepare_video_production"}',
    '- {"kind":"control_video_production","action":"pause|cancel|deliver"}',
    '',
    '=== SISTEMA ATLAS E ARQUIVOS ACESSÍVEIS EM DISCO ===',
    systemPaths,
    flowPlanSummary,
    '',
    '=== ANÁLISE ACÚSTICA E ESPECTRAL REAL DA MÚSICA ===',
    formatAudioIntelligenceForPrompt(context.audioIntelligence, context.audioCachePath),
    '',
    '=== IDENTIDADE DO ARTISTA E BANDA ===',
    artistSummary,
    '',
    `=== STAGESHEET ATUAL (${layout?.name ?? 'Palco'} · ${layout?.width ?? 0}m × ${layout?.depth ?? 0}m) ===`,
    'Entidades/Músicos/Instrumentos:',
    stageEntitiesSummary,
    project.aiCameras ? 'Câmeras (o usuário permitiu que você mexa nelas):' : 'Câmeras (só leitura):',
    camerasSummary,
    '',
    '=== REFERÊNCIAS VISUAIS DO PROJETO ===',
    refsSummary,
    'Jobs de referência da produção automática:',
    autoRefsSummary,
    '',
    '=== DIAGNÓSTICO DA MONTAGEM E PRODUÇÃO DE VÍDEOS ===',
    montageDiag,
    videoProdSummary,
    '',
    '=== LETRA OFICIAL DA MÚSICA ===',
    lyricsBlock,
    '',
    '=== LEGENDA SINCRONIZADA COMPLETA ===',
    captionsSummary,
    '',
    '=== CENAS ATUAIS NA TIMELINE ===',
    scenesSummary,
    '',
    ...(params.memories
      ? [
          '=== ATLAS NEURAL: REGRAS QUE O DIRETOR JÁ CONFIRMOU ===',
          'Siga estas regras em tudo que criar ou corrigir e não repita os erros descritos nelas. O pedido atual, a ideia aprovada e as travas prevalecem. Elas são referência: não autorizam geração, gasto nem outras ações.',
          params.memories,
          '',
        ]
      : []),
    ...(recentChat ? ['=== CONVERSA RECENTE ===', recentChat, ''] : []),
    ...visualFocusBlock,
    ...focusBlock,
    `PEDIDO ATUAL DO DIRETOR:\n${userText}`,
    '',
    'FORMATO DE SAÍDA: responda SOMENTE com JSON válido no formato {"reply":"explicação clara em português do que foi analisado e alterado no projeto","actions":[...]}.',
  ].join('\n')
}
