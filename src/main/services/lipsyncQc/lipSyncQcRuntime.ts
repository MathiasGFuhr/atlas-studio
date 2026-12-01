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

function inspectHome(home: string, workerScript: string, ffmpegPath: string): LipSyncQcAvailability {
  const pythonPath = venvPython(home)
  const modelsDir = path.join(home, 'models')
  const missing: string[] = []
  const isUsableFile = (file: string) => {
    const stat = file && fs.statSync(file, { throwIfNoEntry: false })
    return stat && stat.isFile() && stat.size > 0
  }
  if (!isUsableFile(pythonPath)) missing.push(`python do venv (${pythonPath})`)
  for (const m of LIPSYNC_QC_REQUIRED_MODELS) if (!isUsableFile(path.join(modelsDir, m))) missing.push(m)
  if (!isUsableFile(workerScript)) missing.push('atlas_lipsync_qc.py')
  if (!isUsableFile(ffmpegPath)) missing.push('ffmpeg')
  return { available: missing.length === 0, home, pythonPath, modelsDir, workerScript, ffmpegPath, missing }
}

function inspectCandidates(homes = lipSyncQcHomeCandidates()): LipSyncQcAvailability[] {
  const workerScript = resolveLipSyncWorkerScript()
  const ffmpegPath = resolveFfmpegPath()
  return [...new Set(homes)].map((home) => inspectHome(home, workerScript, ffmpegPath))
}

/** Inspeção síncrona de arquivos. A execução também realiza um probe real do venv e verifica os hashes. */
export function checkLipSyncQcAvailability(): LipSyncQcAvailability {
  const candidates = inspectCandidates()
  return candidates.find((candidate) => candidate.available) ?? candidates[0]!
}

export function resolveLipSyncQcHome(): string {
  return checkLipSyncQcAvailability().home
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

interface LipSyncWorkerProbe {
  schemaVersion: number
  workerVersion: string
  pythonVersion: string
  onnxRuntimeVersion: string
  mediaPipeVersion: string
  opencvVersion: string
  numpyVersion: string
}

export interface LipSyncQcRuntime {
  environment: LipSyncQcAvailability
  workerVersion: string
  /** Hash do worker, FFmpeg, modelos efetivamente instalados e versões do venv. */
  fingerprint: string
}

const fileHashes = new Map<string, { identity: string; hash: Promise<string> }>()
const runtimeProbes = new Map<string, { expiresAt: number; probe: Promise<LipSyncQcRuntime> }>()

function fileIdentity(filename: string): string {
  const stat = fs.statSync(filename, { bigint: true })
  return `${stat.ino}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}`
}

async function verifiedFileHash(filename: string): Promise<string> {
  const identity = fileIdentity(filename)
  const cached = fileHashes.get(filename)
  if (cached?.identity === identity) return cached.hash
  const hash = sha256File(filename).then((value) => {
    if (identity !== fileIdentity(filename)) throw new Error(`Arquivo modificado durante a leitura: ${path.basename(filename)}`)
    return value
  })
  fileHashes.set(filename, { identity, hash })
  try {
    return await hash
  } catch (err) {
    if (fileHashes.get(filename)?.hash === hash) fileHashes.delete(filename)
    throw err
  }
}

async function probeRuntime(environment: LipSyncQcAvailability): Promise<LipSyncQcRuntime> {
  const result = await silentProcessManager.runManaged({
    command: environment.pythonPath,
    args: ['-I', environment.workerScript, '--probe'],
    timeoutMs: 30_000,
    category: 'python',
    label: 'Python · Verificação LipSync QC',
    agentOrService: 'Atlas LipSync QC',
    trackInMonitor: true,
    maxCaptureChars: 8_000,
  })
  if (result.timedOut || result.cancelled || result.code !== 0) {
    throw new Error(`Python/ONNX Runtime/MediaPipe indisponível (código ${result.code}): ${result.stderr.trim().slice(-600)}`)
  }
  const probe = JSON.parse(result.stdout.trim().split(/\r?\n/).at(-1) ?? '') as Partial<LipSyncWorkerProbe>
  if (
    probe.schemaVersion !== 1 || !probe.workerVersion?.startsWith('atlas-lipsync-qc-worker/') ||
    !probe.pythonVersion || !probe.onnxRuntimeVersion || !probe.mediaPipeVersion || !probe.opencvVersion || !probe.numpyVersion
  ) throw new Error('Worker de avaliação incompatível com o protocolo de verificação.')

  const modelPaths = LIPSYNC_QC_REQUIRED_MODELS.map((file) => path.join(environment.modelsDir, file))
  const modelHashes = []
  // Os pesos podem totalizar mais de 1 GB. Reutiliza a verificação apenas enquanto o arquivo versionado permanecer igual.
  for (const filename of modelPaths) modelHashes.push(await verifiedFileHash(filename))
  const manifest = JSON.parse(fs.readFileSync(modelPaths[3]!, 'utf8')) as {
    models?: { audio?: { sha256?: string }; visual?: { sha256?: string } }
  }
  if (manifest.models?.audio?.sha256 !== modelHashes[1] || manifest.models?.visual?.sha256 !== modelHashes[2]) {
    throw new Error('Pesos ONNX divergentes do manifesto instalado.')
  }
  const workerSha256 = await verifiedFileHash(environment.workerScript)
  const ffmpegSha256 = await verifiedFileHash(environment.ffmpegPath)
  return {
    environment,
    workerVersion: probe.workerVersion,
    fingerprint: crypto.createHash('sha256').update(JSON.stringify({ probe, workerSha256, ffmpegSha256, modelHashes })).digest('hex'),
  }
}

/** Uma instalação incompleta ou incompatível não esconde a próxima candidata válida. */
export async function resolveLipSyncQcRuntime(): Promise<LipSyncQcRuntime> {
  const failures = []
  for (const candidate of inspectCandidates()) {
    if (!candidate.available) {
      failures.push(`${candidate.home}: faltam ${candidate.missing.join(', ')}`)
      continue
    }
    try {
      const files = [
        candidate.pythonPath, candidate.workerScript, candidate.ffmpegPath,
        ...LIPSYNC_QC_REQUIRED_MODELS.map((file) => path.join(candidate.modelsDir, file)),
      ]
      const identity = files.map((file) => `${file}:${fileIdentity(file)}`).join('\n')
      const prior = runtimeProbes.get(identity)
      if (prior && prior.expiresAt > Date.now()) return await prior.probe
      if (prior) runtimeProbes.delete(identity)
      const probe = probeRuntime(candidate)
      // Atualizações no site-packages podem ocorrer sem mexer no python.exe ou nos pesos.
      runtimeProbes.set(identity, { expiresAt: Date.now() + 5 * 60_000, probe })
      try {
        return await probe
      } catch (err) {
        runtimeProbes.delete(identity)
        throw err
      }
    } catch (err) {
      failures.push(`${candidate.home}: ${err instanceof Error ? err.message : String(err)}`)
    }
  }
  throw new Error(`Avaliador indisponível. ${failures.join(' | ')}`)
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
  audioOverrideSource?: 'mix' | 'vocal'
}

export type LipSyncWorkerRunner = (
  request: LipSyncWorkerRequest,
  opts: { workDir: string; timeoutMs?: number; signal?: AbortSignal; runtime?: LipSyncQcRuntime },
) => Promise<LipSyncWorkerOutput>

/** Executa o worker Python uma vez. Nunca lança: falhas viram `status: 'evaluator_failed'`. */
export const runLipSyncWorker: LipSyncWorkerRunner = async (request, opts) => {
  let workerVersion = 'atlas-lipsync-qc-worker/unknown'
  const failed = (error: string): LipSyncWorkerOutput => ({
    schemaVersion: 1,
    workerVersion,
    status: 'evaluator_failed',
    error,
  })
  const id = crypto.randomUUID().slice(0, 8)
  const reqPath = path.join(opts.workDir, `lipsync-qc-${id}.req.json`)
  const outPath = path.join(opts.workDir, `lipsync-qc-${id}.out.json`)
  try {
    const runtime = opts.runtime ?? await resolveLipSyncQcRuntime()
    const env = runtime.environment
    workerVersion = runtime.workerVersion
    fs.mkdirSync(opts.workDir, { recursive: true })
    fs.writeFileSync(reqPath, JSON.stringify({
      ...request,
      ffmpegPath: env.ffmpegPath,
      modelsDir: env.modelsDir,
      threads: request.threads ?? 2,
    }), 'utf8')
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
    const output = JSON.parse(fs.readFileSync(outPath, 'utf8')) as LipSyncWorkerOutput
    if (output.schemaVersion !== 1 || output.workerVersion !== runtime.workerVersion) {
      return failed('A versão da saída do worker diverge da verificada na inicialização.')
    }
    return output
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
