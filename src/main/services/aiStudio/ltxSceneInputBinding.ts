import fs from 'node:fs'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { buildFfmpegExportArgs } from '../../../shared/audio/audioExport'
import { resolveRunMasterTrack } from '../../../shared/aiStudio/runMasterTrack'
import type { AiStudioRun, AiStudioSceneAssetRecord } from '../../../shared/aiStudio/types'
import { musicRepository } from '../../repositories/musicRepository'
import { runFfmpeg, runFfmpegResult } from '../audio/ffmpeg'
import { parseExperimentPcm16, verifyExperimentMixWindow } from './ltxExperimentMedia'
import { applyMusicStructureReview } from './musicStructureReview'

type Window = {
  editStartSec: number
  editEndSec: number
  genStartSec: number
  genEndSec: number
  syncOffsetSec: number
}

export type LtxSceneInputBinding = Window & {
  runId: string
  projectId: string
  trackId: string
  masterSha256: string
  sceneId: string
  sceneNumber: number
  frameAssetId: string
  frameVersion: number
  frameSha256: string
  audioSha256: string
  audioDurationSec: number
  sampleRate: number
  channels: number
  audioPath: string
  preparedNewAudio: boolean
}

export function ltxFileSha256(filePath: string): string {
  return createHash('sha256').update(fs.readFileSync(filePath)).digest('hex')
}

export function getRunMasterTrack(
  run: Pick<AiStudioRun, 'trackId' | 'projectId' | 'productionConfig'>,
  opts?: { raw?: boolean },
) {
  const track = resolveRunMasterTrack(run.trackId, musicRepository.list({ projectId: run.projectId }))
  return track && !opts?.raw ? applyMusicStructureReview(track, run.productionConfig?.musicStructureReview) : track
}

export function readLtxWavInfo(filePath: string) {
  const wav = fs.readFileSync(filePath)
  let sampleRate = 0
  let channels = 0
  let stride = 0
  let dataBytes = 0
  if (wav.toString('ascii', 0, 4) !== 'RIFF' || wav.toString('ascii', 8, 12) !== 'WAVE') {
    throw new Error('LTX_AUDIO_INVALID: cabeçalho RIFF/WAVE ausente.')
  }
  for (let offset = 12; offset + 8 <= wav.length;) {
    const size = wav.readUInt32LE(offset + 4)
    const start = offset + 8
    if (start + size > wav.length) throw new Error('LTX_AUDIO_INVALID: WAV truncado.')
    const kind = wav.toString('ascii', offset, offset + 4)
    if (kind === 'fmt ' && size >= 16) {
      channels = wav.readUInt16LE(start + 2)
      sampleRate = wav.readUInt32LE(start + 4)
      stride = wav.readUInt16LE(start + 12)
    }
    if (kind === 'data') dataBytes = size
    offset = start + size + (size % 2)
  }
  if (!sampleRate || !channels || !stride || !dataBytes || dataBytes % stride) {
    throw new Error('LTX_AUDIO_INVALID: metadados ou amostras WAV incompletos.')
  }
  return { sampleRate, channels, samples: dataBytes / stride, durationSec: dataBytes / stride / sampleRate }
}

export function validateLtxSceneWindow(w: Window): void {
  if (![w.genStartSec, w.genEndSec, w.editStartSec, w.editEndSec, w.syncOffsetSec].every(Number.isFinite) ||
      w.genStartSec < 0 || w.editStartSec < w.genStartSec ||
      w.genEndSec < w.editEndSec || w.editEndSec <= w.editStartSec ||
      Math.abs(w.editStartSec - w.genStartSec - w.syncOffsetSec) > 0.0011) {
    throw new Error('LTX_SCENE_WINDOW_INVALID: janela editorial, janela de geração ou offset inválido.')
  }
}

export function assertBoundLtxFiles(binding: LtxSceneInputBinding, imagePath: string, audioPath: string): void {
  if (path.resolve(audioPath) !== path.resolve(binding.audioPath) ||
      ltxFileSha256(audioPath) !== binding.audioSha256 ||
      ltxFileSha256(imagePath) !== binding.frameSha256) {
    throw new Error('LTX_INPUT_CHANGED: o frame ou WAV mudou após vincular a cena.')
  }
}

function registeredOrigin(asset: AiStudioSceneAssetRecord, role: string): { localPath: string; sha256: string } | null {
  const origins = asset.sourceOrigins.filter((o) => o.role === role && typeof o.localPath === 'string')
  if (origins.length !== 1) return null
  const origin = origins[0]!
  const localPath = origin.localPath as string
  if (!fs.existsSync(localPath)) return null
  const sha256 = ltxFileSha256(localPath)
  return typeof origin.sha256 === 'string' && origin.sha256 !== sha256 ? null : { localPath, sha256 }
}

/** Leitura de uma versão. O legado sem SHA só é recuperado com prova PCM do recorte registrado. */
export function resolveRenderedLtxInputs(
  asset: AiStudioSceneAssetRecord,
  scene: Window,
  masterPath: string | null,
): { audioPath: string; audioSha256: string; audioDurationSec: number; framePath: string | null; window: Window } | null {
  try {
    const origin = registeredOrigin(asset, 'generation_audio_wav')
    if (!origin) return null
    const report = asset.qcReport
    const proof = report?.dispatchProof as { binding?: Partial<LtxSceneInputBinding> } | undefined
    const performance = report?.performanceQc as { automatedMetrics?: { masterAlignment?: Record<string, unknown> } } | undefined
    const alignment = performance?.automatedMetrics?.masterAlignment
    const window: Window = {
      editStartSec: Number(proof?.binding?.editStartSec ?? alignment?.expectedEditStartSec ?? scene.editStartSec),
      editEndSec: Number(proof?.binding?.editEndSec ?? alignment?.expectedEditEndSec ?? scene.editEndSec),
      genStartSec: Number(proof?.binding?.genStartSec ?? alignment?.expectedGenStartSec ?? scene.genStartSec),
      genEndSec: Number(proof?.binding?.genEndSec ?? alignment?.expectedGenEndSec ?? scene.genEndSec),
      syncOffsetSec: Number(proof?.binding?.syncOffsetSec ?? alignment?.expectedSyncOffsetSec ?? scene.syncOffsetSec),
    }
    validateLtxSceneWindow(window)
    const wav = readLtxWavInfo(origin.localPath)
    const expectedSamples = Math.round(window.genEndSec * wav.sampleRate) - Math.round(window.genStartSec * wav.sampleRate)
    if (Math.abs(wav.samples - expectedSamples) > 1) return null
    const recordedHash = proof?.binding?.audioSha256 ?? asset.sourceOrigins.find((o) => o.role === 'generation_audio_wav')?.sha256
    if (recordedHash) {
      if (recordedHash !== origin.sha256) return null
    } else {
      if (!masterPath) return null
      verifyExperimentMixWindow(
        parseExperimentPcm16(fs.readFileSync(masterPath)), parseExperimentPcm16(fs.readFileSync(origin.localPath)),
        window.genStartSec, window.genEndSec,
      )
    }
    const frame = registeredOrigin(asset, 'initial_frame')
    return { audioPath: origin.localPath, audioSha256: origin.sha256, audioDurationSec: wav.durationSec, framePath: frame?.localPath ?? null, window }
  } catch {
    return null
  }
}

async function readSourceSampleRate(masterPath: string): Promise<number> {
  if (path.extname(masterPath).toLowerCase() === '.wav') return readLtxWavInfo(masterPath).sampleRate
  const probe = await runFfmpegResult(['-hide_banner', '-i', masterPath], { allowNonZero: true, timeoutMs: 30_000 })
  const parsed = /Stream #.*Audio: [^\r\n]*?[, ](\d+) Hz\b/i.exec(probe.stderr)
  if (!parsed) throw new Error('LTX_MASTER_INVALID: não foi possível medir a taxa de amostragem do master.')
  return Number(parsed[1])
}

export function resolvePreviousMisclassifiedSceneId(scene: {
  sceneNumber: number
  attributes?: Record<string, unknown>
}): string | null {
  const attrs = scene.attributes
  if (!attrs || !('previousMisclassifiedSceneId' in attrs)) return null
  if (typeof attrs.previousMisclassifiedSceneId === 'string') {
    const trimmed = attrs.previousMisclassifiedSceneId.trim()
    return trimmed || null
  }
  if (attrs.previousMisclassifiedSceneId === null) {
    return `S${String(scene.sceneNumber).padStart(2, '0')}`
  }
  return null
}

export function frameMatchesBoundSceneId(
  frame: Pick<AiStudioSceneAssetRecord, 'sceneId'>,
  sceneId: string,
  sceneAttributes?: Record<string, unknown> | null,
  sceneNumber?: number,
): boolean {
  const canonicalId = sceneId.trim()
  const frameId = frame.sceneId.trim()
  if (frameId === canonicalId) return true
  const prevId =
    sceneNumber != null
      ? resolvePreviousMisclassifiedSceneId({ sceneNumber, attributes: sceneAttributes ?? undefined })
      : typeof sceneAttributes?.previousMisclassifiedSceneId === 'string'
        ? sceneAttributes.previousMisclassifiedSceneId.trim() || null
        : null
  return Boolean(prevId && frameId === prevId)
}

export function isFrameBoundToScene(
  frame: Pick<AiStudioSceneAssetRecord, 'runId' | 'projectId' | 'sceneNumber' | 'assetRole' | 'sceneId'>,
  run: Pick<AiStudioRun, 'id' | 'projectId'>,
  scene: { sceneNumber: number; attributes?: Record<string, unknown> },
  sceneId: string,
): boolean {
  if (
    frame.runId !== run.id ||
    frame.projectId !== run.projectId ||
    frame.sceneNumber !== scene.sceneNumber ||
    frame.assetRole !== 'frame_image'
  ) {
    return false
  }
  return frameMatchesBoundSceneId(frame, sceneId, scene.attributes, scene.sceneNumber)
}

export async function bindLtxSceneInputs(input: {
  run: AiStudioRun
  rootDir: string
  scene: Window & { sceneNumber: number; attributes?: Record<string, unknown> }
  sceneId: string
  frame: AiStudioSceneAssetRecord
}): Promise<LtxSceneInputBinding> {
  const { run, scene, frame } = input
  const track = getRunMasterTrack(run)
  if (!track || !fs.existsSync(track.originalPath)) {
    throw new Error('LTX_MASTER_NOT_BOUND: a faixa vinculada ao run ou seu master não foi encontrada.')
  }
  if (!isFrameBoundToScene(frame, run, scene, input.sceneId)) {
    throw new Error('LTX_FRAME_NOT_BOUND: o frame não pertence a essa versão da cena.')
  }
  validateLtxSceneWindow(scene)
  const frameSha256 = ltxFileSha256(frame.localPath)
  if (frame.sha256 !== frameSha256) {
    throw new Error('LTX_FRAME_CHANGED: o SHA-256 do frame diverge do ativo aprovado.')
  }
  const masterSha256 = ltxFileSha256(track.originalPath)
  const window = {
    editStartSec: scene.editStartSec,
    editEndSec: scene.editEndSec,
    genStartSec: scene.genStartSec,
    genEndSec: scene.genEndSec,
    syncOffsetSec: scene.syncOffsetSec,
  }
  const cutIdentity = {
    schemaVersion: 1,
    runId: run.id,
    projectId: run.projectId,
    trackId: track.id,
    masterSha256,
    sceneId: input.sceneId,
    sceneNumber: scene.sceneNumber,
    ...window,
  }
  const cutKey = createHash('sha256').update(JSON.stringify(cutIdentity)).digest('hex')
  const dir = path.join(input.rootDir, '01_Audio', 'ltx-bound')
  const manifestPath = path.join(dir, `${cutKey}.json`)
  fs.mkdirSync(dir, { recursive: true })
  let audioPath: string | undefined
  let audioSha256: string | undefined
  try {
    const previous = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as { key?: string; wavSha256?: string }
    if (previous.key === cutKey && /^[a-f0-9]{64}$/.test(previous.wavSha256 ?? '')) {
      const candidate = path.join(dir, `${cutKey}-${previous.wavSha256}.wav`)
      if (ltxFileSha256(candidate) === previous.wavSha256) {
        audioPath = candidate
        audioSha256 = previous.wavSha256
      }
    }
  } catch {
    // Um WAV legado ou um manifesto incompleto nunca é reaproveitado.
  }
  const ensureExpectedSamples = (file: string) => {
    const wav = readLtxWavInfo(file)
    const expected = Math.round(scene.genEndSec * wav.sampleRate) - Math.round(scene.genStartSec * wav.sampleRate)
    if (wav.samples !== expected) {
      throw new Error('LTX_AUDIO_WINDOW_MISMATCH: o WAV medido não cobre a janela de geração em amostras.')
    }
    return wav
  }
  const preparedNewAudio = !audioPath || !audioSha256
  if (!audioPath || !audioSha256) {
    const sampleRate = await readSourceSampleRate(track.originalPath)
    const tmp = path.join(dir, `${cutKey}-${randomUUID()}.tmp.wav`)
    const tmpManifest = `${tmp}.json`
    try {
      await runFfmpeg(buildFfmpegExportArgs({
        sourcePath: track.originalPath, targetPath: tmp, format: 'wav', applyFade: false,
        start: scene.genStartSec, end: scene.genEndSec, sampleRate,
        startSample: Math.round(scene.genStartSec * sampleRate),
        endSample: Math.round(scene.genEndSec * sampleRate),
      }))
      ensureExpectedSamples(tmp)
      if (ltxFileSha256(track.originalPath) !== masterSha256) {
        throw new Error('LTX_MASTER_CHANGED: o master foi alterado durante o recorte.')
      }
      audioSha256 = ltxFileSha256(tmp)
      audioPath = path.join(dir, `${cutKey}-${audioSha256}.wav`)
      fs.renameSync(tmp, audioPath)
      fs.writeFileSync(tmpManifest, JSON.stringify({ ...cutIdentity, key: cutKey, wavSha256: audioSha256 }))
      fs.renameSync(tmpManifest, manifestPath)
    } finally {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp)
      if (fs.existsSync(tmpManifest)) fs.unlinkSync(tmpManifest)
    }
  }
  const wav = ensureExpectedSamples(audioPath)
  return {
    ...cutIdentity,
    frameAssetId: frame.id,
    frameVersion: frame.version,
    frameSha256,
    audioSha256,
    audioDurationSec: wav.durationSec,
    sampleRate: wav.sampleRate,
    channels: wav.channels,
    audioPath,
    preparedNewAudio,
  }
}
