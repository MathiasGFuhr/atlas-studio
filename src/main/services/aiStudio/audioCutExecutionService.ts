import fs from 'node:fs'
import path from 'node:path'
import type { AudioExportFormat, Mp3Bitrate } from '../../../shared/audio/audioExport'
import type { PlannedMusicCut } from '../../../shared/aiStudio/cutPlanner'
import { musicRepository } from '../../repositories/musicRepository'
import { readLtxWavInfo } from './ltxSceneInputBinding'
import {
  ensureAiStudioProjectLayout,
  resolveSafeProjectPath,
  toProjectRelativePath,
  writeAtomicJsonArtifact,
} from './projectWorkspaceLayout'

export interface ExecutedAudioCutRecord extends PlannedMusicCut {
  relativeAudioPath: string | null
}

/**
 * Executa um plano de cortes aprovado gravando a janela de geração (`genStart..genEnd`)
 * em `01_Audio/` e registrando o manifesto com `editStart`, `editEnd` e `syncOffsetSec`
 * para que o ComfyUI LTX e o Editor nativo mantenham sincronismo labial exato.
 */
export async function executeApprovedAudioCutPlan(input: {
  projectRootDir: string
  trackId: string
  cuts: PlannedMusicCut[]
  format?: AudioExportFormat
  bitrate?: Mp3Bitrate
  exportSegmentFn?: (
    trackId: string,
    start: number,
    end: number,
    targetPath: string,
    format: AudioExportFormat,
    bitrate: Mp3Bitrate,
  ) => Promise<string>
}): Promise<{
  manifestRelativePath: string
  manifestSha256: string
  cuts: ExecutedAudioCutRecord[]
}> {
  const layout = ensureAiStudioProjectLayout(input.projectRootDir)
  // Padrão para LipSync (BUG-P09-AUDIOCUT-01): WAV PCM sem perdas e sem fade, com corte exato em amostras quando master for WAV.
  const format: AudioExportFormat = input.format ?? 'wav'
  const bitrate: Mp3Bitrate = input.bitrate === 192 || input.bitrate === 256 ? input.bitrate : 320
  let sourceSampleRate: number | undefined
  if (!input.exportSegmentFn && format === 'wav') {
    try {
      const track = musicRepository.get(input.trackId)
      if (track?.originalPath && fs.existsSync(track.originalPath) && path.extname(track.originalPath).toLowerCase() === '.wav') {
        sourceSampleRate = readLtxWavInfo(track.originalPath).sampleRate
      }
    } catch {
      /* fallback para recorte sem fade via start/end */
    }
  }
  const exporter =
    input.exportSegmentFn ??
    ((id, start, end, target, fmt, br) =>
      musicRepository.exportSegment(id, start, end, target, fmt, br, {
        applyFade: false,
        ...(sourceSampleRate
          ? {
              sampleRate: sourceSampleRate,
              startSample: Math.round(start * sourceSampleRate),
              endSample: Math.round(end * sourceSampleRate),
            }
          : {}),
      }))

  const executed: ExecutedAudioCutRecord[] = []
  for (const cut of input.cuts) {
    const padNum = String(cut.sceneNumber).padStart(2, '0')
    const fileName = `${padNum}_scene_${padNum}_gen.${format}`
    const targetPath = resolveSafeProjectPath(layout.rootDir, path.join('01_Audio', fileName))
    await exporter(input.trackId, cut.genStart, cut.genEnd, targetPath, format, bitrate)
    executed.push({
      ...cut,
      relativeAudioPath: toProjectRelativePath(layout.rootDir, targetPath),
    })
  }

  const manifest = writeAtomicJsonArtifact(layout.rootDir, '01_Audio', 'cuts-manifest.json', {
    trackId: input.trackId,
    format,
    generatedAt: new Date().toISOString(),
    cuts: executed,
  })

  return {
    manifestRelativePath: manifest.relativePath,
    manifestSha256: manifest.sha256,
    cuts: executed,
  }
}
