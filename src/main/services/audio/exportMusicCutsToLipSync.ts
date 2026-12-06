import fs from 'node:fs'
import path from 'node:path'
import type { AudioExportFormat, Mp3Bitrate } from '../../../shared/audio/audioExport'
import { numberedExportName, sanitizeExportName } from '../../../shared/audio/audioCutService'
import type { LipSyncRef, LipSyncSubject } from '../../../shared/lipSyncRefs'
import type { MusicCaption, MusicCutKind, MusicSegment } from '../../../shared/musicAnalysis'
import { buildSrt, cuesForClip } from '../../../shared/shortsExport'
import { lipSyncRefRepository } from '../../repositories/lipSyncRefRepository'
import { musicRepository } from '../../repositories/musicRepository'
import { logger } from '../logging/logger'
import { exportMusicSegment } from './AudioExportService'
import { musicIntelligenceRepository } from '../musicIntelligence/MusicIntelligenceRepository'
import {
  exportSegmentsSampleExact,
  type PcmReconstructionCheck,
} from '../musicIntelligence/AudioSegmentExportValidator'

export type MusicCutLipSyncInput = {
  trackId: string
  /** Pasta escolhida pelo usuário para baixar os cortes. */
  directory?: string
  cuts?: Array<{
    id?: string
    start: number
    end: number
    label: string
    kind?: MusicCutKind
    subtype?: string
    requiresReview?: boolean
    lipSyncEligible?: boolean
    lipSyncTarget?: string | null
    startSample?: number
    endSample?: number
  }>
  format?: AudioExportFormat
  bitrate?: Mp3Bitrate
  subject?: LipSyncSubject
  /** Por padrão, trechos sinalizados para revisão (`requiresReview`) não são enviados automaticamente ao LipSync. */
  includeUnreviewed?: boolean
}

export type MusicCutLipSyncResult = {
  folder: string
  files: string[]
  refs: LipSyncRef[]
  /** Contagem detalhada de roteamento contextual (Seção 23). */
  routedVocalCount: number
  routedBandOrChoirCount: number
  skippedReviewSegments: Array<{ index: number; label: string; reason: string }>
  pcmReconstruction?: PcmReconstructionCheck
}

function lyricsForCut(captions: MusicCaption[], start: number, end: number): string {
  return cuesForClip(captions, start, end)
    .map((cue) => cue.text.trim())
    .filter(Boolean)
    .join('\n')
}

function writeCutSidecars(
  audioPath: string,
  captions: MusicCaption[],
  cut: { start: number; end: number },
  lyrics: string,
) {
  const relative = cuesForClip(captions, cut.start, cut.end).filter((cue) => cue.text.trim())
  const srt = buildSrt(relative)
  const stem = audioPath.replace(/\.[^.]+$/, '')
  if (srt.trim()) fs.writeFileSync(`${stem}.srt`, `${srt}\n`, 'utf8')
  if (lyrics.trim()) fs.writeFileSync(`${stem}.txt`, `${lyrics.trim()}\n`, 'utf8')
}

/**
 * Baixa os cortes na pasta escolhida (sem fades e com precisão de samples em WAV PCM quando disponível)
 * e cria um card contextual no LipSync (Cantor vs Banda/Coral), bloqueando envio automático de trechos
 * ambíguos (`requiresReview`) e sem jamais disparar gerações pagas automaticamente.
 */
export async function exportMusicCutsToLipSync(
  input: MusicCutLipSyncInput,
): Promise<MusicCutLipSyncResult> {
  const track = musicRepository.get(input.trackId)
  if (!track) throw new Error('Música não encontrada')
  if (!track.projectId) {
    throw new Error('Vincule esta faixa a um projeto de música antes de enviar ao LipSync.')
  }
  const directory = input.directory?.trim()
  if (!directory) throw new Error('Escolha a pasta onde os cortes serão baixados.')
  if (!fs.existsSync(directory) || !fs.statSync(directory).isDirectory()) {
    throw new Error('A pasta escolhida não foi encontrada.')
  }

  const report = musicIntelligenceRepository.getReport(track.id)
  const reportSegById = new Map((report?.segments ?? []).map((s) => [s.id, s]))

  const rawCuts: MusicSegment[] =
    input.cuts && input.cuts.length > 0
      ? input.cuts.map((cut, index) => ({
          id: cut.id ?? `temp-${index}`,
          start: cut.start,
          end: cut.end,
          label: cut.label,
          source: 'manual' as const,
          kind: cut.kind,
          subtype: cut.subtype,
          requiresReview: cut.requiresReview,
          lipSyncEligible: cut.lipSyncEligible,
          lipSyncTarget: cut.lipSyncTarget,
          startSample: cut.startSample,
          endSample: cut.endSample,
        }))
      : track.cuts
  if (rawCuts.length === 0) throw new Error('Não há cortes para enviar ao LipSync.')

  // Para LipSync/ComfyUI, usa WAV PCM sem fades por padrão (respeitando formato se explicitamente MP3)
  const format: AudioExportFormat = input.format === 'mp3' ? 'mp3' : 'wav'
  const bitrate = input.bitrate === 192 || input.bitrate === 256 ? input.bitrate : 320
  const folder = path.resolve(directory)
  fs.mkdirSync(folder, { recursive: true })

  const skippedReviewSegments: Array<{ index: number; label: string; reason: string }> = []
  const eligiblePlan: Array<{
    orderIndex: number
    cut: MusicSegment
    subject: LipSyncSubject
    lyrics: string
    targetPath: string
    startSample?: number
    endSample?: number
  }> = []

  for (let index = 0; index < rawCuts.length; index += 1) {
    const cut = rawCuts[index]!
    const intel = reportSegById.get(cut.id)
    const requiresReview = intel?.requiresReview ?? cut.requiresReview ?? false

    // Proteção obrigatória (Seções 10, 18 e 23): trechos ambíguos aguardam revisão humana
    if (requiresReview && !input.includeUnreviewed) {
      skippedReviewSegments.push({
        index: index + 1,
        label: cut.label || `Trecho ${index + 1}`,
        reason: intel?.reviewReasons[0] ?? 'Trecho sinalizado para revisão antes do envio ao LipSync.',
      })
      continue
    }

    // Roteamento contextual: Banda, Coral isolado e Backing isolado -> fluxo banda/cena coletiva (nunca LipSync cantor principal)
    let subject: LipSyncSubject
    if (input.subject) {
      subject = input.subject
    } else if (intel) {
      subject = intel.lipSync.eligible && intel.lipSync.subject === 'singer' ? 'singer' : 'band'
    } else if (cut.kind === 'banda' || cut.subtype === 'CHOIR_ONLY' || cut.subtype === 'BACKING_VOCALS') {
      subject = 'band'
    } else {
      subject = 'singer'
    }

    const orderedLabel = `Trecho ${index + 1}`
    const filename = numberedExportName(index + 1, sanitizeExportName(orderedLabel, orderedLabel), format)
    const targetPath = path.join(folder, filename)
    const baseLyrics = (intel?.lyrics?.trim() || lyricsForCut(track.captions ?? [], cut.start, cut.end)).trim()
    const lyrics =
      intel?.lipSync.requiresChoirContext && intel.type === 'VOCAL'
        ? [baseLyrics, intel.subtype === 'CHOIR_ONLY' ? '[Coral em cena — sem LipSync solo]' : '[Cantor principal + coral em cena]']
            .filter(Boolean)
            .join('\n')
        : baseLyrics

    eligiblePlan.push({
      orderIndex: index + 1,
      cut,
      subject,
      lyrics,
      targetPath,
      startSample: intel?.startSample ?? cut.startSample,
      endSample: intel?.endSample ?? cut.endSample,
    })
  }

  if (eligiblePlan.length === 0) {
    throw new Error(
      skippedReviewSegments.length > 0
        ? `Todos os ${skippedReviewSegments.length} trecho(s) estão marcados para revisão. Revise-os na aba Cortes antes de enviar ao LipSync.`
        : 'Não há cortes elegíveis para enviar ao LipSync.',
    )
  }

  const allHaveSamples = Boolean(
    report?.audio.sampleRate &&
      eligiblePlan.every((item) => item.startSample != null && item.endSample != null && item.endSample > item.startSample),
  )

  let pcmReconstruction: PcmReconstructionCheck | undefined
  if (allHaveSamples && report) {
    const exported = await exportSegmentsSampleExact({
      originalPath: track.originalPath,
      format,
      bitrate,
      applyFade: false, // NUNCA aplicar fades nos arquivos destinados ao LipSync!
      verifyPcmReconstruction: format === 'wav' && eligiblePlan.length === report.segments.length,
      segments: eligiblePlan.map((item) => ({
        index: item.orderIndex,
        startSample: item.startSample!,
        endSample: item.endSample!,
        sampleRate: report.audio.sampleRate,
        targetPath: item.targetPath,
      })),
    })
    pcmReconstruction = exported.reconstruction
  } else {
    for (const item of eligiblePlan) {
      await exportMusicSegment({
        id: track.id,
        start: item.cut.start,
        end: item.cut.end,
        targetPath: item.targetPath,
        format,
        bitrate,
        applyFade: false, // NUNCA aplicar fades nos arquivos destinados ao LipSync!
      })
    }
  }

  const files: string[] = []
  const refs: LipSyncRef[] = []
  let routedVocalCount = 0
  let routedBandOrChoirCount = 0

  for (const item of eligiblePlan) {
    writeCutSidecars(item.targetPath, track.captions ?? [], item.cut, item.lyrics)
    const created = lipSyncRefRepository.create({
      projectId: track.projectId,
      label: `Trecho ${item.orderIndex}`,
      lyrics: item.lyrics,
      subject: item.subject,
    })
    const withAudio = await lipSyncRefRepository.setAudio(created.id, item.targetPath)
    if (!withAudio) throw new Error(`Não foi possível vincular o áudio do corte ${item.orderIndex}.`)
    files.push(item.targetPath)
    refs.push(withAudio)
    if (item.subject === 'singer') routedVocalCount += 1
    else routedBandOrChoirCount += 1
  }

  try {
    const { seedEditorForMusicProject } = await import('../editor/editorComfyIngest')
    await seedEditorForMusicProject(track.projectId, track.id)
  } catch (error) {
    logger.warn('editor.seed_after_lipsync_export_failed', {
      projectId: track.projectId,
      error: error instanceof Error ? error.message : String(error),
    })
  }

  return {
    folder,
    files,
    refs,
    routedVocalCount,
    routedBandOrChoirCount,
    skippedReviewSegments,
    pcmReconstruction,
  }
}
