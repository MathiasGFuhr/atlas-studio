import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { app } from 'electron'
import type { LipSyncWorkerOutput } from '../../../shared/aiStudio/lipSyncQc'
import { resolveFfmpegPath } from '../audio/ffmpeg'
import { silentProcessManager } from '../process/SilentProcessManager'

/**
 * Ambiente local do Atlas LipSync QC.
 *
 * Instalado fora do userData de produção (compartilhado entre Beta e produção, sem relação com banco): `venv\`
 * (mediapipe, onnxruntime, numpy) e `models\` (face_landmarker.task, stable_syncnet_{audio,visual}.onnx + manifesto).
 * Sobrescrevível por `ATLAS_LIPSYNC_QC_HOME`.
 *
 * Local preferido: `%USERPROFILE%\.atlas-studio\lipsync-qc`. `%LOCALAPPDATA%` fica como alternativa, mas pode ser
 * virtualizado: um instalador rodando dentro de um app empacotado (MSIX) grava no armazenamento do pacote, invisível
 * para o Atlas aberto fora dele — o avaliador aparecia como "não instalado" no Beta real.
 */

export const LIPSYNC_QC_REQUIRED_MODELS = [
  'face_landmarker.task',
  'stable_syncnet_audio.onnx',
  'stable_syncnet_visual.onnx',
  'stable_syncnet_manifest.json',
] as const

function venvPython(home: string): string {
  return process.platform === 'win32' ? path.join(home, 'venv', 'Scripts', 'python.exe') : path.join(home, 'venv', 'bin', 'python')
}

export function lipSyncQcHomeCandidates(): string[] {
  const env = process.env.ATLAS_LIPSYNC_QC_HOME?.trim()
  if (env) return [path.resolve(env)]
  const local = process.env.LOCALAPPDATA?.trim() || path.join(os.homedir(), 'AppData', 'Local')
  return [path.join(os.homedir(), '.atlas-studio', 'lipsync-qc'), path.join(local, 'AtlasStudio', 'lipsync-qc')]
}

/** Primeiro local candidato com o Python do venv presente; senão o preferido (para a mensagem de "não instalado"). */
export function resolveLipSyncQcHome(): string {
  const candidates = lipSyncQcHomeCandidates()
  return candidates.find((home) => fs.existsSync(venvPython(home))) ?? candidates[0]!
}

export function resolveLipSyncWorkerScript(): string {
  const candidates = [
    ...(app?.isPackaged ? [path.join(process.resourcesPath ?? '', 'lipsync-qc', 'atlas_lipsync_qc.py')] : []),
    path.join(process.cwd(), 'resources', 'lipsync-qc', 'atlas_lipsync_qc.py'),
    ...(typeof app?.getAppPath === 'function' ? [path.join(app.getAppPath(), 'resources', 'lipsync-qc', 'atlas_lipsync_qc.py')] : []),
  ]
  return candidates.find((c) => fs.existsSync(c)) ?? candidates[candidates.length - 1]!
}

export interface LipSyncQcAvailability {
  available: boolean
  home: string
  pythonPath: string
  modelsDir: string
  workerScript: string
  ffmpegPath: string
  missing: string[]
}

export function checkLipSyncQcAvailability(): LipSyncQcAvailability {
  const home = resolveLipSyncQcHome()
  const pythonPath =
    venvPython(home)
  const modelsDir = path.join(home, 'models')
  const workerScript = resolveLipSyncWorkerScript()
  const ffmpegPath = resolveFfmpegPath()
  const missing: string[] = []
  if (!fs.existsSync(pythonPath)) missing.push(`python do venv (${pythonPath})`)
  for (const m of LIPSYNC_QC_REQUIRED_MODELS) if (!fs.existsSync(path.join(modelsDir, m))) missing.push(m)
  if (!fs.existsSync(workerScript)) missing.push('atlas_lipsync_qc.py')
  if (!ffmpegPath || !fs.existsSync(ffmpegPath)) missing.push('ffmpeg')
  return { available: missing.length === 0, home, pythonPath, modelsDir, workerScript, ffmpegPath, missing }
}

export function sha256File(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256')
    fs.createReadStream(filePath)
      .on('data', (c) => h.update(c))
      .on('error', reject)
      .on('end', () => resolve(h.digest('hex')))
  })
}

export interface LipSyncWorkerRequest {
  videoPath: string
  referenceAudioPath: string
  referenceAudioOffsetSec?: number
  vocalStemPath?: string | null
  analysisStartSec?: number | null
  analysisEndSec?: number | null
  evidenceDir?: string | null
  threads?: number
}

export type LipSyncWorkerRunner = (
  request: LipSyncWorkerRequest,
  opts: { workDir: string; timeoutMs?: number; signal?: AbortSignal },
) => Promise<LipSyncWorkerOutput>

/** Executa o worker Python uma vez. Nunca lança: falhas viram `status: 'evaluator_failed'`. */
export const runLipSyncWorker: LipSyncWorkerRunner = async (request, opts) => {
  const env = checkLipSyncQcAvailability()
  const failed = (error: string): LipSyncWorkerOutput => ({
    schemaVersion: 1,
    workerVersion: 'atlas-lipsync-qc-worker/unknown',
    status: 'evaluator_failed',
    error,
  })
  if (!env.available) return failed(`Avaliador não instalado: falta ${env.missing.join(', ')}`)
  fs.mkdirSync(opts.workDir, { recursive: true })
  const id = crypto.randomUUID().slice(0, 8)
  const reqPath = path.join(opts.workDir, `lipsync-qc-${id}.req.json`)
  const outPath = path.join(opts.workDir, `lipsync-qc-${id}.out.json`)
  fs.writeFileSync(
    reqPath,
    JSON.stringify({
      ...request,
      ffmpegPath: env.ffmpegPath,
      modelsDir: env.modelsDir,
      threads: request.threads ?? 2,
    }),
    'utf8',
  )
  try {
    const res = await silentProcessManager.runManaged({
      command: env.pythonPath,
      args: ['-I', env.workerScript, '--request', reqPath, '--output', outPath],
      timeoutMs: opts.timeoutMs ?? 15 * 60_000,
      signal: opts.signal,
      category: 'python',
      label: 'Python · LipSync QC',
      agentOrService: 'Atlas LipSync QC',
      trackInMonitor: true,
      maxCaptureChars: 32_000,
    })
    if (res.timedOut) return failed('Tempo limite do avaliador excedido.')
    if (res.cancelled) return failed('Avaliação cancelada.')
    if (!fs.existsSync(outPath)) return failed(`Worker encerrou sem saída (código ${res.code}): ${res.stderr.slice(-400)}`)
    return JSON.parse(fs.readFileSync(outPath, 'utf8')) as LipSyncWorkerOutput
  } catch (err) {
    return failed(err instanceof Error ? err.message : String(err))
  } finally {
    for (const p of [reqPath, outPath]) {
      try {
        fs.unlinkSync(p)
      } catch {
        /* ignore */
      }
    }
  }
}
