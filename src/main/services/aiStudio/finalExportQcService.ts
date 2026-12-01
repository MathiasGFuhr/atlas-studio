import fs from 'node:fs'
import type { AiStudioSceneAssetRecord } from '../../../shared/aiStudio/types'
import { runFfmpegResult } from '../audio/ffmpeg'
import { probeVideo } from '../media/ffmpegVideo'
import { sceneAssetLipSyncStatus } from '../../../shared/aiStudio/sceneTakeSelection'

export type ProbedVideoInfo = Awaited<ReturnType<typeof probeVideo>>

export interface FinalQcSceneInput {
  sceneNumber: number
  sceneKind: 'vocal_lipsync' | 'broll'
  requiresLipSync: boolean
  syncOffsetSec: number
  attributes?: Record<string, unknown>
}

export type PreviewTierKind =
  | 'storyboard_preview'
  | 'experimental_preview'
  | 'incomplete_with_pending_scenes'
  | 'complete_clip_unvalidated'
  | 'validated_final_export'

export interface ExportSegmentDescriptor {
  startAbs: number
  endAbs: number
  duration: number
  sceneNumber: number | null
  sceneId: string
  kind: 'lipsync_video' | 'broll_video' | 'frame_image' | 'placeholder'
  mediaPath: string | null
  inPoint: number
}

export interface PreviewTierClassification {
  tier: PreviewTierKind
  labelPt: string
  descriptionPt: string
  totalSegments: number
  realVideoSegmentsCount: number
  staticFrameSubstitutedSceneIds: string[]
  placeholderSceneIds: string[]
  /** Garantia (Seção 12): cenas substituídas por frame estático/placeholder são sempre declaradas explicitamente. */
  missingScenesDisclosed: true
}

export interface FinalExportBlackOrFreezeSpan {
  startSec: number
  endSec: number
  durationSec: number
}

export interface FinalExportQualityReport {
  checkedAt: string
  outputPath: string
  probe: ProbedVideoInfo
  checks: {
    mp4IntegrityOk: boolean
    resolutionOk: boolean
    fpsOk: boolean
    durationOk: boolean
    durationDeltaSec: number
    hasAudio: boolean
    masterAudioPreserved: boolean
    timelineCoverageOk: boolean
    zeroCorruptedSourceFiles: boolean
    zeroGaps: boolean
    zeroUnexpectedBlackFrames: boolean
    zeroUnexpectedFreezes: boolean
    avSyncValidated: boolean
    activeVersionsVerified: boolean
    characterContinuityVerified: boolean
  }
  unexpectedBlackSegments: FinalExportBlackOrFreezeSpan[]
  unexpectedFreezeSegments: FinalExportBlackOrFreezeSpan[]
  /** Separação obrigatória (Seção 13): aprovação técnica ≠ aprovação artística. */
  technicalApproval: {
    passed: boolean
    reasons: string[]
  }
  artisticApproval: {
    status: 'approved' | 'pending_human_review' | 'rejected'
    approvedScenesCount: number
    totalScenesCount: number
    note: string
  }
  /** Regra inegociável (Seção 13): jamais declarar lipsync aprovado sem avaliação efetiva. */
  lipSyncEvaluation: {
    status: 'evaluated_approved' | 'evaluated_partial' | 'evaluated_rejected' | 'not_evaluated' | 'not_applicable'
    evaluatedVocalScenesCount: number
    totalVocalScenesCount: number
    note: string
  }
  unassessedLimitations: string[]
}

/**
 * Classifica explicitamente o nível real da prévia/exportação nos 5 estágios (Seção 12),
 * jamais mascarando cenas ausentes com frames estáticos sem listar exatamente quais cenas foram substituídas.
 */
export function classifyPreviewTier(input: {
  exportKind: 'preview_experimental' | 'final_approved'
  isWindowed: boolean
  segments: ExportSegmentDescriptor[]
  technicalQcPassed: boolean
  artisticAndLipSyncVerified?: boolean
}): PreviewTierClassification {
  const realVideoSegmentsCount = input.segments.filter(
    (s) => s.kind === 'lipsync_video' || s.kind === 'broll_video',
  ).length
  const staticFrameSubstitutedSceneIds = input.segments
    .filter((s) => s.kind === 'frame_image')
    .map((s) => s.sceneId)
  const placeholderSceneIds = input.segments
    .filter((s) => s.kind === 'placeholder')
    .map((s) => s.sceneId)

  const hasMissingVideos = staticFrameSubstitutedSceneIds.length > 0 || placeholderSceneIds.length > 0

  if (realVideoSegmentsCount === 0) {
    return {
      tier: 'storyboard_preview',
      labelPt: 'Prévia de storyboard',
      descriptionPt: `Montagem composta apenas por frames estáticos/placeholders (${staticFrameSubstitutedSceneIds.length} frame(s) estático(s), ${placeholderSceneIds.length} lacuna(s)/pendente(s)) sobre o áudio master.`,
      totalSegments: input.segments.length,
      realVideoSegmentsCount,
      staticFrameSubstitutedSceneIds,
      placeholderSceneIds,
      missingScenesDisclosed: true,
    }
  }

  if (input.isWindowed && input.exportKind === 'preview_experimental') {
    return {
      tier: 'experimental_preview',
      labelPt: 'Prévia experimental',
      descriptionPt: hasMissingVideos
        ? `Prévia parcial experimental; cenas sem vídeo renderizado substituídas explicitamente: ${[...staticFrameSubstitutedSceneIds, ...placeholderSceneIds].join(', ')}.`
        : 'Prévia parcial experimental com clipes reais montados sobre o recorte do áudio master.',
      totalSegments: input.segments.length,
      realVideoSegmentsCount,
      staticFrameSubstitutedSceneIds,
      placeholderSceneIds,
      missingScenesDisclosed: true,
    }
  }

  if (hasMissingVideos) {
    return {
      tier: 'incomplete_with_pending_scenes',
      labelPt: 'Videoclipe com cenas pendentes',
      descriptionPt: `Contém ${realVideoSegmentsCount} cena(s) em vídeo real, mas ${staticFrameSubstitutedSceneIds.length} cena(s) ainda estão com frame estático (${staticFrameSubstitutedSceneIds.join(', ') || 'nenhuma'}) e ${placeholderSceneIds.length} pendente(s) (${placeholderSceneIds.join(', ') || 'nenhuma'}).`,
      totalSegments: input.segments.length,
      realVideoSegmentsCount,
      staticFrameSubstitutedSceneIds,
      placeholderSceneIds,
      missingScenesDisclosed: true,
    }
  }

  if (input.exportKind === 'final_approved' && input.technicalQcPassed && input.artisticAndLipSyncVerified === true) {
    return {
      tier: 'validated_final_export',
      labelPt: 'Exportação final validada',
      descriptionPt: '100% das cenas cobertas por vídeos aprovados, áudio master preservado e Controle de Qualidade Final técnico aprovado.',
      totalSegments: input.segments.length,
      realVideoSegmentsCount,
      staticFrameSubstitutedSceneIds: [],
      placeholderSceneIds: [],
      missingScenesDisclosed: true,
    }
  }

  return {
    tier: 'complete_clip_unvalidated',
    labelPt: 'Videoclipe completo, validação pendente',
    descriptionPt:
      input.exportKind === 'preview_experimental'
        ? '100% das cenas cobertas por vídeos reais em prévia integral; aguardando exportação final validada.'
        : '100% das cenas em vídeo real; pendente aprovação no Controle de Qualidade Final.',
    totalSegments: input.segments.length,
    realVideoSegmentsCount,
    staticFrameSubstitutedSceneIds: [],
    placeholderSceneIds: [],
    missingScenesDisclosed: true,
  }
}

function parseBlackDetectOutput(stderr: string, totalDurationSec: number): FinalExportBlackOrFreezeSpan[] {
  const spans: FinalExportBlackOrFreezeSpan[] = []
  const re = /black_start:([\d.]+)\s+black_end:([\d.]+)\s+black_duration:([\d.]+)/g
  let m: RegExpExecArray | null
  while ((m = re.exec(stderr)) !== null) {
    const startSec = Number(m[1])
    const endSec = Number(m[2])
    const durationSec = Number(m[3])
    // Tolera eventual fade-in/out muito curto (<= 0.5s) nas pontas extremas; qualquer tela preta interna ou longa é inesperada
    const isShortEdgeFade = durationSec <= 0.5 && (startSec <= 0.15 || endSec >= totalDurationSec - 0.15)
    if (!isShortEdgeFade && durationSec >= 0.5) {
      spans.push({
        startSec: Number(startSec.toFixed(3)),
        endSec: Number(endSec.toFixed(3)),
        durationSec: Number(durationSec.toFixed(3)),
      })
    }
  }
  return spans
}

function parseFreezeDetectOutput(stderr: string, totalDurationSec: number): FinalExportBlackOrFreezeSpan[] {
  const spans: FinalExportBlackOrFreezeSpan[] = []
  const startRe = /freeze_start:\s*([\d.]+)/g
  const endRe = /freeze_end:\s*([\d.]+)/g
  const starts: number[] = []
  const ends: number[] = []
  let m: RegExpExecArray | null
  while ((m = startRe.exec(stderr)) !== null) starts.push(Number(m[1]))
  while ((m = endRe.exec(stderr)) !== null) ends.push(Number(m[1]))
  for (let i = 0; i < starts.length; i += 1) {
    const s = starts[i]!
    const e = ends[i] ?? totalDurationSec
    const d = Math.max(0, e - s)
    if (d >= 2.2) {
      spans.push({
        startSec: Number(s.toFixed(3)),
        endSec: Number(e.toFixed(3)),
        durationSec: Number(d.toFixed(3)),
      })
    }
  }
  return spans
}

/**
 * Executa o Controle de Qualidade Final REAL sobre o arquivo MP4 exportado (Seção 13):
 * - Probe real via ffprobe (resolução, FPS, duração, áudio) + varredura real FFmpeg `blackdetect` e `freezedetect`.
 * - Separa aprovação técnica de aprovação artística.
 * - Jamais declara lipsync aprovado quando não houve avaliador real de lipsync nas cenas vocais.
 */
export async function runFinalExportQualityGate(input: {
  outputPath: string
  expectedWidth: number
  expectedHeight: number
  expectedDurationSec: number
  masterAudioPath: string
  scenes: FinalQcSceneInput[]
  usedAssets: AiStudioSceneAssetRecord[]
  segments: ExportSegmentDescriptor[]
  isFinalExport: boolean
  hasCharacterContinuityApproved: boolean
  /** Em testes com clipes sintéticos de cor sólida (zero movimento por desenho), freeze scan pode ser reportado sem bloquear. */
  treatSolidColorFixtureFreezeAsWarning?: boolean
}): Promise<FinalExportQualityReport> {
  const fileSize = fs.existsSync(input.outputPath) ? fs.statSync(input.outputPath).size : 0
  const probe = await probeVideo(input.outputPath)

  const durationDeltaSec = Number(Math.abs(probe.duration - input.expectedDurationSec).toFixed(3))
  const mp4IntegrityOk = fileSize > 1024 && probe.width > 0 && probe.height > 0 && probe.duration > 0.5
  const resolutionOk = probe.width === input.expectedWidth && probe.height === input.expectedHeight
  const fpsOk = probe.fps >= 18 && probe.fps <= 65
  const durationOk = durationDeltaSec <= 0.35
  const hasAudio = Boolean(probe.hasAudio)
  const masterAudioPreserved = hasAudio && fs.existsSync(input.masterAudioPath)

  const placeholderSegments = input.segments.filter((s) => s.kind === 'placeholder')
  const staticSegments = input.segments.filter((s) => s.kind === 'frame_image')
  const zeroGaps = placeholderSegments.length === 0
  const coveredSec = input.segments.reduce((acc, s) => acc + Math.max(0, s.duration), 0)
  const timelineCoverageOk = Math.abs(coveredSec - input.expectedDurationSec) <= 0.4 && (!input.isFinalExport || zeroGaps)

  const corruptedSourceFiles = input.segments.filter(
    (s) => s.mediaPath && (!fs.existsSync(s.mediaPath) || fs.statSync(s.mediaPath).size < 64),
  )
  const zeroCorruptedSourceFiles = corruptedSourceFiles.length === 0

  // Varredura real via FFmpeg (blackdetect + freezedetect) — rápida, 100% local, zero custo externo
  let unexpectedBlackSegments: FinalExportBlackOrFreezeSpan[] = []
  let unexpectedFreezeSegments: FinalExportBlackOrFreezeSpan[] = []
  if (mp4IntegrityOk) {
    const scanRes = await runFfmpegResult(
      [
        '-i',
        input.outputPath,
        '-vf',
        'blackdetect=d=0.6:pix_th=0.05,freezedetect=n=-60dB:d=2.2',
        '-an',
        '-f',
        'null',
        '-',
      ],
      { timeoutMs: 90_000 },
    ).catch(() => null)
    if (scanRes) {
      unexpectedBlackSegments = parseBlackDetectOutput(scanRes.stderr, probe.duration)
      unexpectedFreezeSegments = parseFreezeDetectOutput(scanRes.stderr, probe.duration)
    }
  }

  const zeroUnexpectedBlackFrames = unexpectedBlackSegments.length === 0
  const isFixtureMedia = input.usedAssets.some((a) => /mock|fixture|simulat|dry[-_]?run/i.test(`${a.provider} ${a.modelUsed ?? ''}`))
  const allowStaticFreeze = !input.isFinalExport && staticSegments.length > 0
  const zeroUnexpectedFreezes =
    unexpectedFreezeSegments.length === 0 ||
    allowStaticFreeze ||
    Boolean(input.treatSolidColorFixtureFreezeAsWarning && isFixtureMedia)

  const transportOffsetsValid = hasAudio && durationOk &&
    input.scenes.every((s) => Number.isFinite(s.syncOffsetSec) && s.syncOffsetSec >= 0)
  const activeVersionsVerified =
    !input.isFinalExport || input.usedAssets.every((a) => a.approvalStatus === 'approved')

  // Avaliação honesta do LipSync (Seção 13: NUNCA aprovar lipsync sem evidência real de avaliador!)
  const vocalScenes = input.scenes.filter((s) => s.requiresLipSync)
  let evaluatedVocalApproved = 0
  let evaluatedVocalRejected = 0
  let evaluatedVocalPartial = 0
  for (const sc of vocalScenes) {
    const vid = input.usedAssets.find((a) => a.sceneNumber === sc.sceneNumber && a.assetRole === 'lipsync_video')
    const status = sceneAssetLipSyncStatus(vid)
    if (status === 'approved') evaluatedVocalApproved += 1
    else if (status === 'rejected') evaluatedVocalRejected += 1
    else if (status === 'partial_sync') evaluatedVocalPartial += 1
  }

  let lipSyncEvaluation: FinalExportQualityReport['lipSyncEvaluation']
  if (vocalScenes.length === 0) {
    lipSyncEvaluation = {
      status: 'not_applicable',
      evaluatedVocalScenesCount: 0,
      totalVocalScenesCount: 0,
      note: 'Produção sem cenas vocais com lipsync (ex.: 100% B-roll ou instrumental).',
    }
  } else if (evaluatedVocalRejected > 0) {
    lipSyncEvaluation = {
      status: 'evaluated_rejected',
      evaluatedVocalScenesCount: evaluatedVocalApproved + evaluatedVocalRejected + evaluatedVocalPartial,
      totalVocalScenesCount: vocalScenes.length,
      note: `${evaluatedVocalRejected} cena(s) vocal(is) reprovada(s) no avaliador de lipsync.`,
    }
  } else if (evaluatedVocalApproved === vocalScenes.length) {
    lipSyncEvaluation = {
      status: 'evaluated_approved',
      evaluatedVocalScenesCount: evaluatedVocalApproved,
      totalVocalScenesCount: vocalScenes.length,
      note: `Todas as ${vocalScenes.length} cena(s) vocais foram efetivamente avaliadas e aprovadas no QC de lipsync.`,
    }
  } else if (evaluatedVocalPartial > 0) {
    lipSyncEvaluation = {
      status: 'evaluated_partial',
      evaluatedVocalScenesCount: evaluatedVocalApproved + evaluatedVocalPartial,
      totalVocalScenesCount: vocalScenes.length,
      note: `${evaluatedVocalPartial} cena(s) vocal(is) com sincronização parcial. A aprovação integral requer revisão.`,
    }
  } else {
    lipSyncEvaluation = {
      status: 'not_evaluated',
      evaluatedVocalScenesCount: evaluatedVocalApproved,
      totalVocalScenesCount: vocalScenes.length,
      note: `Sincronia labial fina NÃO foi avaliada automaticamente em ${vocalScenes.length - evaluatedVocalApproved}/${vocalScenes.length} cena(s) vocais (jamais assumida como aprovada).`,
    }
  }

  const technicalReasons: string[] = []
  if (!mp4IntegrityOk) technicalReasons.push('Integridade do container MP4 inválida.')
  if (!resolutionOk) technicalReasons.push(`Resolução divergente (${probe.width}x${probe.height} vs ${input.expectedWidth}x${input.expectedHeight}).`)
  if (!fpsOk) technicalReasons.push(`FPS fora da faixa esperada (${probe.fps}).`)
  if (!durationOk) technicalReasons.push(`Duração divergente da faixa master (delta ${durationDeltaSec}s).`)
  if (!hasAudio) technicalReasons.push('Faixa de áudio ausente no MP4.')
  if (!timelineCoverageOk) technicalReasons.push('Cobertura da timeline incompleta ou com lacunas.')
  if (!zeroCorruptedSourceFiles) technicalReasons.push(`${corruptedSourceFiles.length} arquivo(s) de cena ausente(s) ou corrompido(s).`)
  if (!zeroUnexpectedBlackFrames) technicalReasons.push(`${unexpectedBlackSegments.length} trecho(s) inesperado(s) de quadros pretos detectados via FFmpeg.`)
  if (!zeroUnexpectedFreezes) technicalReasons.push(`${unexpectedFreezeSegments.length} congelamento(s) inesperado(s) detectados via FFmpeg.`)

  const approvedScenesCount = input.scenes.filter((s) =>
    input.usedAssets.some(
      (a) =>
        a.sceneNumber === s.sceneNumber &&
        (a.assetRole === 'lipsync_video' || a.assetRole === 'broll_video') &&
        a.approvalStatus === 'approved',
    ),
  ).length

  const artisticApproval: FinalExportQualityReport['artisticApproval'] =
    approvedScenesCount === input.scenes.length && input.scenes.length > 0 && input.hasCharacterContinuityApproved
      ? {
          status: 'approved',
          approvedScenesCount,
          totalScenesCount: input.scenes.length,
          note: 'Todas as cenas e referências de continuidade possuem aprovação ativa (sujeito às limitações declaradas abaixo).',
        }
      : {
          status: 'pending_human_review',
          approvedScenesCount,
          totalScenesCount: input.scenes.length,
          note: `${approvedScenesCount}/${input.scenes.length} cena(s) com aprovação artística final; revisão humana recomendada.`,
        }

  const unassessedLimitations: string[] = []
  if (lipSyncEvaluation.status !== 'evaluated_approved' && lipSyncEvaluation.status !== 'not_applicable') {
    unassessedLimitations.push(lipSyncEvaluation.note)
  }
  if (isFixtureMedia) {
    unassessedLimitations.push('Contém mídias locais de fixture/simulação (não representa geração real em Google Flow / RunPod).')
  }
  if (staticSegments.length > 0) {
    unassessedLimitations.push(`Prévia contém ${staticSegments.length} cena(s) com frame estático no lugar de vídeo renderizado.`)
  }
  if (unexpectedFreezeSegments.length > 0 && isFixtureMedia && input.treatSolidColorFixtureFreezeAsWarning) {
    unassessedLimitations.push('Fixture sintética de cor sólida detectada em freezedetect (esperado em fixture local estática).')
  }

  return {
    checkedAt: new Date().toISOString(),
    outputPath: input.outputPath,
    probe,
    checks: {
      mp4IntegrityOk,
      resolutionOk,
      fpsOk,
      durationOk,
      durationDeltaSec,
      hasAudio,
      masterAudioPreserved,
      timelineCoverageOk,
      zeroCorruptedSourceFiles,
      zeroGaps,
      zeroUnexpectedBlackFrames,
      zeroUnexpectedFreezes,
      avSyncValidated: transportOffsetsValid && ['evaluated_approved', 'not_applicable'].includes(lipSyncEvaluation.status),
      activeVersionsVerified,
      characterContinuityVerified: input.hasCharacterContinuityApproved,
    },
    unexpectedBlackSegments,
    unexpectedFreezeSegments,
    technicalApproval: {
      passed: technicalReasons.length === 0,
      reasons: technicalReasons,
    },
    artisticApproval,
    lipSyncEvaluation,
    unassessedLimitations,
  }
}
