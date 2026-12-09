import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppDatabase } from '../../db/database'
import { createIsolatedTestDb, makeTinyPng } from './aiStudioTestDb'

let activeDb: AppDatabase | null = null
let activeTempDir = ''

vi.mock('../../db/database', () => ({
  getDb: () => {
    if (!activeDb) throw new Error('Test DB not initialized')
    return activeDb
  },
  flushDatabasePersist: () => undefined,
}))

vi.mock('../../paths', () => ({
  getUserDataPath: () => activeTempDir || os.tmpdir(),
  getDatabasePath: () => path.join(activeTempDir || os.tmpdir(), 'atlas-p09-test.db'),
}))

import { projectRepository } from '../../repositories/projectRepository'
import { musicRepository } from '../../repositories/musicRepository'
import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { getBuiltInComfyWorkflow } from '../../../shared/comfy'
import { workflowRequiredClassTypes } from '../../../shared/runpodLtxCompat'
import {
  LTX_2_3_OFFICIAL_DOCKER_IMAGE,
  LTX_2_3_VERIFIED_MODEL_MANIFEST,
  buildLtx23ExecDownloadCommand,
  detectFatalComfyContainerLogError,
} from '../../../shared/aiStudio/ltx23Provisioning'
import {
  resolveLipsyncWorkflowProfile,
  resolveWorkflowFrameMath,
  verifyWorkflowCompilationPreservesFixedParameters,
} from '../../../shared/aiStudio/lipsyncWorkflowProfiles'
import { resolveLtxDispatchPrompt, ltxPromptProvenance } from '../../../shared/aiStudio/ltxDispatchPrompt'
import { ComfyClient } from '../comfy/ComfyClient'
import type { RunpodClientV2 } from '../comfy/runpod/RunpodClientV2'
import { runFfmpeg } from '../audio/ffmpeg'
import { ComfyLipsyncExecutionService } from './ComfyLipsyncExecutionService'
import { ComfyMultiProjectQueueCoordinator } from './ComfyMultiProjectQueueCoordinator'
import { AiStudioProductionOrchestrator } from './AiStudioProductionOrchestrator'
import { inspectAndProvisionLtxPod } from './Ltx23PodProvisioningService'
import { RunpodGpuTelemetryStore } from './RunpodGpuTelemetryStore'
import { RunpodPilotWatchdog } from './RunpodPilotWatchdog'
import { RunpodProductionBindingStore } from './RunpodProductionBindingStore'
import { RunpodTempPodRegistry } from './RunpodTempPodRegistry'
import { bindLtxSceneInputs, ltxFileSha256, readLtxWavInfo } from './ltxSceneInputBinding'
import { executeApprovedAudioCutPlan } from './audioCutExecutionService'

/** Gera um arquivo WAV PCM 16-bit estéreo 48 kHz real e válido sem dependências externas. */
function writeRealStereoWav(filePath: string, durationSec: number, sampleRate = 48000): void {
  const channels = 2
  const bitsPerSample = 16
  const bytesPerSample = bitsPerSample / 8
  const numSamples = Math.round(durationSec * sampleRate)
  const dataSize = numSamples * channels * bytesPerSample
  const buf = Buffer.alloc(44 + dataSize)
  buf.write('RIFF', 0)
  buf.writeUInt32LE(36 + dataSize, 4)
  buf.write('WAVE', 8)
  buf.write('fmt ', 12)
  buf.writeUInt32LE(16, 16)
  buf.writeUInt16LE(1, 20)
  buf.writeUInt16LE(channels, 22)
  buf.writeUInt32LE(sampleRate, 24)
  buf.writeUInt32LE(sampleRate * channels * bytesPerSample, 28)
  buf.writeUInt16LE(channels * bytesPerSample, 32)
  buf.writeUInt16LE(bitsPerSample, 34)
  buf.write('data', 36)
  buf.writeUInt32LE(dataSize, 40)
  // Sinal senoidal de 440 Hz (amplitude não nula para permitir detecção real de fade/alinhamento)
  for (let i = 0; i < numSamples; i += 1) {
    const val = Math.round(Math.sin((2 * Math.PI * 440 * i) / sampleRate) * 12000)
    const offset = 44 + i * 4
    buf.writeInt16LE(val, offset)
    buf.writeInt16LE(val, offset + 2)
  }
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  fs.writeFileSync(filePath, buf)
}

interface FakeComfyHttpServerHandle {
  baseUrl: string
  port: number
  uploads: string[]
  promptHistory: Array<{
    promptId: string
    startedAtMs: number
    finishedAtMs: number
    imageName: string | null
    audioName: string | null
  }>
  unauthorizedAttempts: number
  setSystemStatsMode: (mode: 'ok' | 'booting_503' | 'missing_nodes' | 'transient_401_then_ok') => void
  close: () => Promise<void>
}

/**
 * Servidor HTTP ComfyUI local real (`node:http`) para provas locais de isolamento Multi-GPU (T33/T34/T35).
 * Aceita conexões reais de `new ComfyClient(baseUrl, { authToken })`, valida Bearer/Basic auth por instância,
 * registra uploads e prompts com timestamps de início/fim, e devolve um MP4 real decodificável em `/view`.
 */
async function startFakeComfyHttpServer(opts: {
  label: string
  expectedPassword: string
  gpuName: string
  vramGb: number
  requiredClasses: string[]
  sampleMp4Buffer: Buffer
  renderDelayMs: number
  initialStatsMode?: 'ok' | 'booting_503' | 'missing_nodes' | 'transient_401_then_ok'
}): Promise<FakeComfyHttpServerHandle> {
  const uploads: string[] = []
  const promptHistory: FakeComfyHttpServerHandle['promptHistory'] = []
  const promptRecords = new Map<
    string,
    {
      startedAtMs: number
      readyAtMs: number
      finishedAtMs: number
      outputFilename: string
    }
  >()
  let statsMode: 'ok' | 'booting_503' | 'missing_nodes' | 'transient_401_then_ok' = opts.initialStatsMode ?? 'ok'
  let statsCallCount = 0
  let unauthorizedAttempts = 0
  let promptSeq = 0

  const installedByFolder = new Map<string, string[]>()
  for (const m of LTX_2_3_VERIFIED_MODEL_MANIFEST) {
    const arr = installedByFolder.get(m.folder) ?? []
    arr.push(m.filename)
    installedByFolder.set(m.folder, arr)
  }

  const checkAuth = (req: http.IncomingMessage): boolean => {
    const authHeader = String(req.headers.authorization ?? '').trim()
    const expectedBearer = `Bearer ${opts.expectedPassword}`
    const expectedBasic = `Basic ${Buffer.from(`comfy:${opts.expectedPassword}`).toString('base64')}`
    if (authHeader === expectedBearer || authHeader === expectedBasic) return true
    const urlObj = new URL(req.url ?? '/', 'http://127.0.0.1')
    if (urlObj.searchParams.get('token') === opts.expectedPassword) return true
    return false
  }

  const readBody = (req: http.IncomingMessage): Promise<Buffer> =>
    new Promise((resolve, reject) => {
      const chunks: Buffer[] = []
      req.on('data', (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)))
      req.on('end', () => resolve(Buffer.concat(chunks)))
      req.on('error', reject)
    })

  const server = http.createServer(async (req, res) => {
    const urlObj = new URL(req.url ?? '/', 'http://127.0.0.1')
    const pathname = urlObj.pathname

    if (pathname === '/system_stats') {
      statsCallCount += 1
      if (statsMode === 'booting_503') {
        res.writeHead(503, { 'Content-Type': 'text/plain' })
        res.end('ComfyUI starting up')
        return
      }
      if (statsMode === 'transient_401_then_ok' && statsCallCount <= 2) {
        res.writeHead(401, { 'Content-Type': 'text/plain', 'WWW-Authenticate': 'Bearer' })
        res.end('auth_proxy warming up')
        return
      }
    }

    if (!checkAuth(req)) {
      unauthorizedAttempts += 1
      res.writeHead(401, { 'Content-Type': 'application/json', 'WWW-Authenticate': 'Bearer' })
      res.end(JSON.stringify({ error: `Unauthorized on ${opts.label}` }))
      return
    }

    if (pathname === '/system_stats') {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(
        JSON.stringify({
          system: { comfyui_version: '0.44.0', pytorch_version: '2.7.0+cu128', python_version: '3.12' },
          devices: [
            {
              name: `cuda:0 ${opts.gpuName}`,
              vram_total: opts.vramGb * 1024 ** 3,
              vram_free: Math.max(1, opts.vramGb - 2) * 1024 ** 3,
            },
          ],
        }),
      )
      return
    }

    if (pathname === '/object_info') {
      const classes = statsMode === 'missing_nodes' ? ['LoadImage'] : opts.requiredClasses
      const payload = Object.fromEntries(classes.map((c) => [c, {}]))
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(payload))
      return
    }

    if (pathname === '/models') {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify([...installedByFolder.keys()]))
      return
    }

    if (pathname.startsWith('/models/')) {
      const folder = decodeURIComponent(pathname.slice('/models/'.length))
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(installedByFolder.get(folder) ?? []))
      return
    }

    if (pathname === '/upload/image' && req.method === 'POST') {
      const raw = await readBody(req)
      const text = raw.toString('latin1')
      const fnMatch = /filename="([^"]+)"/i.exec(text)
      const uploadedName = fnMatch?.[1] ?? `upload_${uploads.length + 1}`
      uploads.push(uploadedName)
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ name: uploadedName, subfolder: '', type: 'input' }))
      return
    }

    if (pathname === '/prompt' && req.method === 'POST') {
      const raw = await readBody(req)
      const parsed = JSON.parse(raw.toString('utf8')) as { prompt?: Record<string, { inputs?: Record<string, unknown> }> }
      promptSeq += 1
      const promptId = `${opts.label}-prompt-${promptSeq}`
      const startedAtMs = Date.now()
      const readyAtMs = startedAtMs + opts.renderDelayMs
      const outputFilename = `${opts.label}_out_${promptSeq}.mp4`
      let imageName: string | null = null
      let audioName: string | null = null
      for (const node of Object.values(parsed.prompt ?? {})) {
        if (typeof node?.inputs?.image === 'string') imageName = node.inputs.image
        if (typeof node?.inputs?.audio === 'string') audioName = node.inputs.audio
      }
      promptRecords.set(promptId, { startedAtMs, readyAtMs, finishedAtMs: 0, outputFilename })
      promptHistory.push({ promptId, startedAtMs, finishedAtMs: 0, imageName, audioName })
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ prompt_id: promptId }))
      return
    }

    if (pathname === '/queue') {
      const now = Date.now()
      const running: unknown[][] = []
      for (const [pid, rec] of promptRecords.entries()) {
        if (now < rec.readyAtMs) running.push([0, pid])
      }
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ queue_running: running, queue_pending: [] }))
      return
    }

    if (pathname.startsWith('/history/')) {
      const promptId = decodeURIComponent(pathname.slice('/history/'.length))
      const rec = promptRecords.get(promptId)
      if (!rec || Date.now() < rec.readyAtMs) {
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({}))
        return
      }
      if (!rec.finishedAtMs) {
        rec.finishedAtMs = Date.now()
        const entry = promptHistory.find((p) => p.promptId === promptId)
        if (entry) entry.finishedAtMs = rec.finishedAtMs
      }
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(
        JSON.stringify({
          [promptId]: {
            status: { status_str: 'success', completed: true },
            outputs: {
              '341': {
                videos: [{ filename: rec.outputFilename, subfolder: 'atlas', type: 'output' }],
              },
            },
          },
        }),
      )
      return
    }

    if (pathname === '/view') {
      res.writeHead(200, {
        'Content-Type': 'video/mp4',
        'Content-Length': String(opts.sampleMp4Buffer.length),
      })
      res.end(opts.sampleMp4Buffer)
      return
    }

    res.writeHead(404, { 'Content-Type': 'text/plain' })
    res.end('Not found')
  })

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
  const { port } = server.address() as AddressInfo

  return {
    baseUrl: `http://127.0.0.1:${port}`,
    port,
    uploads,
    promptHistory,
    get unauthorizedAttempts() {
      return unauthorizedAttempts
    },
    setSystemStatsMode: (m) => {
      statsMode = m
    },
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  }
}

async function waitFor(predicate: () => boolean, timeoutMs = 15_000): Promise<void> {
  const start = Date.now()
  while (!predicate()) {
    if (Date.now() - start > timeoutMs) throw new Error(`waitFor timeout after ${timeoutMs}ms`)
    await new Promise((r) => setTimeout(r, 20))
  }
}

function makeV2Pod(opts: {
  id: string
  name: string
  gpuId: string
  vramGb: number
  cost: number
  dataCenterId: string
  comfyUrl?: string
  networkVolumeId?: string | null
  status?: string
}) {
  return {
    id: opts.id,
    name: opts.name,
    status: opts.status ?? 'RUNNING',
    ports: ['8188/http'],
    gpu: { id: opts.gpuId, count: 1, memory: opts.vramGb },
    cost: opts.cost,
    dataCenterId: opts.dataCenterId,
    networkVolumeId: opts.networkVolumeId ?? undefined,
    image: LTX_2_3_OFFICIAL_DOCKER_IMAGE,
    ...(opts.comfyUrl ? { comfyProxyUrl: opts.comfyUrl } : {}),
  }
}

function resolveProxyToLocalUrl(baseUrl: string, urlByPodId: Map<string, string>, fallbackUrl?: string): string {
  const m = /^https?:\/\/([^/]+)-8188\.proxy\.runpod\.net/i.exec(baseUrl.trim())
  if (m && urlByPodId.has(m[1]!)) return urlByPodId.get(m[1]!)!
  return fallbackUrl ?? baseUrl
}

function seedProjectRunWithTrack(tmpDir: string, tag: string, durationSec = 40) {
  const owner = 'user-p09-test'
  const projDir = path.join(tmpDir, `proj-${tag}`)
  fs.mkdirSync(projDir, { recursive: true })
  const masterWavPath = path.join(projDir, 'master.wav')
  writeRealStereoWav(masterWavPath, durationSec, 48000)

  const project = projectRepository.create({
    name: `Produção ${tag}`,
    description: `Piloto P09 ${tag}`,
    projectType: 'music',
    projectFolderPath: projDir,
    workspace: 'music',
  })
  const trackId = `trk-${tag}-${Date.now()}`
  const nowIso = new Date().toISOString()
  activeDb!
    .prepare(
      `INSERT INTO music_tracks
        (id, project_id, channel_id, name, original_path, preview_path, duration, cut_mode, cuts_json, created_at, updated_at)
       VALUES (?, ?, NULL, ?, ?, ?, ?, 'automatico', '[]', ?, ?)`,
    )
    .run(trackId, project.id, `Master ${tag}`, masterWavPath, masterWavPath, durationSec, nowIso, nowIso)
  const track = musicRepository.get(trackId)!
  const run = aiStudioRepository.createRun({
    ownerUserId: owner,
    projectId: project.id,
    trackId: track.id,
    title: `Run ${tag}`,
    lipsyncWorkflowPreset: 'ltx-2.3-hq-a',
  })
  const framePath = path.join(projDir, '06_Frames_Iniciais', 'V01_v1.png')
  fs.mkdirSync(path.dirname(framePath), { recursive: true })
  fs.writeFileSync(framePath, makeTinyPng(1376, 768))
  const wavPath = path.join(projDir, '01_Audio', 'V01_5s.wav')
  writeRealStereoWav(wavPath, 5.0, 48000)
  return { owner, project, track, run, projDir, masterWavPath, framePath, wavPath }
}

describe('P09 — Preparação local de LipSync e resiliência Multi-GPU (T11, T12, T13, T32, T33, T34, T35)', () => {
  let sharedFixtureDir = ''
  let sampleMp4Buffer: Buffer
  let tmpDir = ''
  let requiredClasses: string[] = []
  let telemetryStore: RunpodGpuTelemetryStore
  let bindingStore: RunpodProductionBindingStore
  let registry: RunpodTempPodRegistry
  const openServers: FakeComfyHttpServerHandle[] = []

  beforeAll(async () => {
    sharedFixtureDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-p09-mp4-'))
    const sampleMp4Path = path.join(sharedFixtureDir, 'sample.mp4')
    await runFfmpeg([
      '-y',
      '-f', 'lavfi', '-i', 'color=c=0x1e293b:s=320x180:d=1:r=24',
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1:sample_rate=48000',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest',
      sampleMp4Path,
    ])
    sampleMp4Buffer = fs.readFileSync(sampleMp4Path)
  }, 30_000)

  afterAll(() => {
    if (sharedFixtureDir) fs.rmSync(sharedFixtureDir, { recursive: true, force: true })
  })

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-p09-run-'))
    activeTempDir = tmpDir
    activeDb = await createIsolatedTestDb()
    requiredClasses = workflowRequiredClassTypes(getBuiltInComfyWorkflow('ltx-2.3-hq-a').workflow)
    telemetryStore = new RunpodGpuTelemetryStore()
    bindingStore = new RunpodProductionBindingStore()
    registry = new RunpodTempPodRegistry()
  })

  afterEach(async () => {
    while (openServers.length > 0) {
      const srv = openServers.pop()!
      await srv.close()
    }
    vi.restoreAllMocks()
    activeDb = null
    activeTempDir = ''
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  // =========================================================================
  // T11, T12, T13, T32 — Preparo local WAV, 8k+1, limites de duração,
  // OBS-P07-LTX-COMPACT-01, lockedByHuman e audioCutExecutionService (0 GPU)
  // =========================================================================
  it('T11/T12/T13/T32: prepara WAVs exatos sem fade, valida 8k+1 e teto de duração, respeita lockedByHuman e corrige OBS-P07-LTX-COMPACT-01 sem GPU', async () => {
    const p = seedProjectRunWithTrack(tmpDir, 'PREP', 45)
    const masterHashBefore = ltxFileSha256(p.masterWavPath)

    musicRepository.saveCaptions(
      p.track.id,
      [
        { start: 3.0, end: 18.0, text: 'Fala de acolhimento no palco iluminado' },
        { start: 27.38, end: 32.0, text: 'Refrao de promessa com voz ativa' },
      ],
      'pt',
    )

    // Cena 1: V01 longa (18.24s -> 19s workflow, acima do recomendado 18s mas dentro do catálogo 24s)
    // Cena 2: I01 instrumental com handle de 0.50s invadindo a legenda em 27.38s + frame v4 travado manualmente vs v5 mais novo
    // Cena 3: V03 inválida (> 24s catálogo) para provar bloqueio sem GPU
    aiStudioRepository.saveStoryboardScenes({
      runId: p.run.id,
      ownerUserId: p.owner,
      projectId: p.project.id,
      scenes: [
        {
          sceneNumber: 1,
          sceneKind: 'vocal_lipsync',
          intervalClass: 'lead_vocal',
          requiresLipSync: true,
          editStartSec: 3.24,
          editEndSec: 20.48,
          genStartSec: 2.74,
          genEndSec: 20.98,
          syncOffsetSec: 0.5,
          flowPrompt: 'Medium close-up of Daniel singing on stage.',
          ltxPrompt:
            'Daniel stands under warm smoked-oak theater stage lights wearing his dark burgundy polo shirt, holding the wireless microphone below his lip line.',
          attributes: {
            sceneId: 'V01',
            category: 'VOCAL_PERFORMANCE',
            framing: 'Plano médio fechado do peito para cima',
            cameraAngle: 'Altura dos olhos, ângulo frontal suave',
            lighting: 'Luz quente teatral com recorte âmbar',
            cameraMotion: 'Câmera estável em tripé sem movimentos bruscos',
            emotionalExpression: 'Acolhedor, sereno e emocionado',
            instruments: ['Bateria acústica'],
          },
        },
        {
          sceneNumber: 2,
          sceneKind: 'vocal_lipsync',
          intervalClass: 'instrumental',
          requiresLipSync: false,
          editStartSec: 22.72,
          editEndSec: 27.38,
          genStartSec: 22.22,
          genEndSec: 27.88,
          syncOffsetSec: 0.5,
          flowPrompt: 'Wide shot of the live band playing on the dark wooden theater stage.',
          ltxPrompt: 'The five official band musicians perform in tight rhythmic pocket on the theater stage.',
          attributes: {
            sceneId: 'I01',
            category: 'INSTRUMENTAL_PERFORMANCE',
            instruments: ['Bateria acústica'],
          },
        },
        {
          sceneNumber: 3,
          sceneKind: 'vocal_lipsync',
          intervalClass: 'lead_vocal',
          requiresLipSync: true,
          editStartSec: 5.0,
          editEndSec: 31.0,
          genStartSec: 4.5,
          genEndSec: 31.5,
          syncOffsetSec: 0.5,
          flowPrompt: 'Long shot',
          ltxPrompt: 'Long vocal take exceeding 24s.',
          attributes: { sceneId: 'V03', category: 'VOCAL_PERFORMANCE' },
        },
      ],
    })

    // Frames aprovados: para I01 (#2), v4 tem lockedByHuman=true e v5 (mais recente) não!
    const v1Path = path.join(p.projDir, '06_Frames_Iniciais', 'V01_v1.png')
    const i1v4Path = path.join(p.projDir, '06_Frames_Iniciais', 'I01_v4.png')
    const i1v5Path = path.join(p.projDir, '06_Frames_Iniciais', 'I01_v5.png')
    const v3Path = path.join(p.projDir, '06_Frames_Iniciais', 'V03_v1.png')
    fs.writeFileSync(i1v4Path, makeTinyPng(1376, 768))
    fs.writeFileSync(i1v5Path, makeTinyPng(1376, 768))
    fs.writeFileSync(v3Path, makeTinyPng(1376, 768))

    const saveFrame = (
      sceneNumber: number,
      sceneId: string,
      version: number,
      localPath: string,
      lockedByHuman = false,
      qcReport: Record<string, unknown> | null = null,
    ) =>
      aiStudioRepository.saveSceneAsset({
        ownerUserId: p.owner,
        projectId: p.project.id,
        runId: p.run.id,
        sceneNumber,
        sceneId,
        assetRole: 'frame_image',
        version,
        localPath,
        sha256: ltxFileSha256(localPath),
        fileSize: fs.statSync(localPath).size,
        mimeType: 'image/png',
        width: 1376,
        height: 768,
        provider: 'google_flow',
        approvalStatus: 'approved',
        lockedByHuman,
        qcReport,
      })

    // V01 v1 travado pelo proprietário sobrescreve QC automático anterior (BUG-P09-08)!
    saveFrame(1, 'V01', 1, v1Path, true, { decision: 'rejected', qcState: 'rejected', blocksLtx25: true, overallScore: 82 })
    const i1v4Asset = saveFrame(2, 'I01', 4, i1v4Path, true)
    saveFrame(2, 'I01', 5, i1v5Path, false)
    saveFrame(3, 'V03', 1, v3Path, false)

    const orchestrator = new AiStudioProductionOrchestrator()
    const plan = await orchestrator.preparePerformanceBatchPlan(p.run.id, p.owner)

    // V01 e I01 prontos; V03 (27s) bloqueada pela 2ª guarda do catálogo (24s) sem contratar GPU!
    expect(plan.ready.map((r) => r.sceneId)).toEqual(['V01', 'I01'])
    expect(plan.blocked).toHaveLength(1)
    expect(plan.blocked[0]?.sceneId).toBe('V03')
    expect(plan.blocked[0]?.reason).toContain('LTX_DURATION_EXCEEDS_WORKFLOW_LIMIT')
    expect(plan.preparedAudioCount).toBe(3)
    expect(plan.warnings?.some((w) => w.sceneId === 'V01' && w.code === 'LTX_DURATION_ABOVE_RECOMMENDED_VRAM_RISK')).toBe(true)
    expect(plan.warnings?.some((w) => w.sceneId === 'I01' && w.code === 'INSTRUMENTAL_HANDLE_VOCAL_BLEED')).toBe(true)

    // Master permanece bit-a-bit intacto
    expect(ltxFileSha256(p.masterWavPath)).toBe(masterHashBefore)

    // Valida 8k+1, parâmetros fixos do workflow e binding exact-sample em V01 + precedência lockedByHuman em I01
    const scenes = aiStudioRepository.listStoryboardScenes(p.run.id, p.owner)
    const i01Scene = scenes.find((s) => s.sceneNumber === 2)!
    const i01Binding = await bindLtxSceneInputs({
      run: p.run,
      rootDir: p.projDir,
      scene: i01Scene,
      sceneId: 'I01',
      frame: i1v4Asset,
    })
    expect(i01Binding.frameVersion).toBe(4)
    expect(i01Binding.sampleRate).toBe(48000)
    expect(i01Binding.channels).toBe(2)
    expect(Math.abs(i01Binding.audioDurationSec - 5.66)).toBeLessThan(0.002)

    const profile = resolveLipsyncWorkflowProfile({ preset: 'ltx-2.3-hq-a' })
    const math19 = resolveWorkflowFrameMath(profile, 19)
    expect(math19.resolved).toBe(true)
    expect(math19.satisfies8nPlus1Rule).toBe(true)
    expect(math19.computedFrames).toBe(457)
    const fixed = verifyWorkflowCompilationPreservesFixedParameters(profile, {
      imageName: 'v01.png',
      audioName: 'v01.wav',
      prompt: 'Clean prompt',
      duration: 19,
      seed: 12345,
      outputPrefix: 'atlas_v01',
      enhancePrompt: false,
    })
    expect(fixed.fixedParametersPreserved).toBe(true)

    // OBS-P07-LTX-COMPACT-01: compilação idempotente, sem PT-BR vazado, e I01 com vocalActivity='confirmed_pause'
    const trackFresh = musicRepository.get(p.track.id)!
    const v01Scene = scenes.find((s) => s.sceneNumber === 1)!
    const firstCompile = resolveLtxDispatchPrompt({
      scene: v01Scene,
      workflowPreset: 'ltx-2.3-hq-a',
      captions: trackFresh.captions ?? [],
    })
    // Recompilar o prompt já compilado SEM ltxPromptProvenance (simulando o bug histórico de dupla compilação)
    const secondCompile = resolveLtxDispatchPrompt({
      scene: { ...v01Scene, ltxPrompt: firstCompile.prompt, attributes: { ...v01Scene.attributes } },
      workflowPreset: 'ltx-2.3-hq-a',
      captions: trackFresh.captions ?? [],
    })
    expect(secondCompile.prompt).toBe(firstCompile.prompt)
    expect(secondCompile.prompt.match(/Identity and appearance:/g)).toHaveLength(1)
    expect(secondCompile.prompt.match(/Environment:/g)).toHaveLength(1)
    expect(secondCompile.prompt.match(/Camera:/g)).toHaveLength(1)
    expect(secondCompile.prompt.match(/Continuity:/g)).toHaveLength(1)
    expect(secondCompile.prompt).not.toMatch(/Plano médio|Luz quente|Acolhedor|tripé/i)

    const i01Compiled = resolveLtxDispatchPrompt({
      scene: i01Scene,
      workflowPreset: 'ltx-2.3-hq-a',
      captions: trackFresh.captions ?? [],
    })
    expect(i01Compiled.mode).toBe('drums')
    expect(i01Compiled.vocalActivity).toBe('confirmed_pause')
    expect(i01Compiled.prompt).toContain('DRUMS INSTRUMENTAL PRIORITY (acoustic drum kit)')
    expect(i01Compiled.prompt).not.toMatch(/Bateria acústica/i)
    expect(ltxPromptProvenance(i01Compiled).vocalActivity).toBe('confirmed_pause')

    // BUG-P03-05 (T12): 2ª guarda no ComfyLipsyncExecutionService bloqueia duração > maxDurationSec ANTES da GPU
    const service = new ComfyLipsyncExecutionService({
      getRunpodApiKey: () => 'rp-never-called',
      createRunpodClient: () => {
        throw new Error('GPU MUST NOT BE CALLED ON INVALID DURATION')
      },
    })
    const overCustom = await service.executeLipsyncGeneration({
      requestId: 'req-over-custom',
      ownerUserId: p.owner,
      projectId: p.project.id,
      runId: p.run.id,
      sceneNumber: 1,
      sceneId: 'V01',
      prompt: firstCompile.prompt,
      imagePath: v1Path,
      audioPath: p.wavPath,
      audioDurationSec: 15.2,
      maxDurationSec: 12,
      workflowSelection: { preset: 'ltx-2.3-hq-a' },
      allowTemporaryPodCreation: true,
    })
    expect(overCustom.status).toBe('fatal_error')
    expect(overCustom.error?.code).toBe('LTX_DURATION_EXCEEDS_WORKFLOW_LIMIT')

    // BUG-P09-AUDIOCUT-01: executeApprovedAudioCutPlan gera WAV PCM sem fade por padrão
    const cutExec = await executeApprovedAudioCutPlan({
      projectRootDir: p.projDir,
      trackId: p.track.id,
      cuts: [
        {
          sceneNumber: 1,
          label: 'V01',
          editStart: 3.24,
          editEnd: 8.24,
          genStart: 2.74,
          genEnd: 8.74,
          syncOffsetSec: 0.5,
          durationEdit: 5.0,
          durationGen: 6.0,
        },
      ],
    })
    expect(cutExec.cuts[0]?.relativeAudioPath).toMatch(/\.wav$/i)
    const exportedWav = path.join(p.projDir, cutExec.cuts[0]!.relativeAudioPath!)
    const exportedInfo = readLtxWavInfo(exportedWav)
    expect(exportedInfo.sampleRate).toBe(48000)
    expect(exportedInfo.samples).toBe(Math.round(8.74 * 48000) - Math.round(2.74 * 48000))
    // Sem fade: primeiros samples do tom contínuo 440 Hz não são zerados!
    const rawWav = fs.readFileSync(exportedWav)
    let maxEarlyAmp = 0
    for (let s = 10; s < 100; s += 1) {
      maxEarlyAmp = Math.max(maxEarlyAmp, Math.abs(rawWav.readInt16LE(44 + s * 4)))
    }
    expect(maxEarlyAmp).toBeGreaterThan(5000)
  })

  // =========================================================================
  // T33 — DOIS servidores HTTP ComfyUI reais independentes + ComfyClient real
  // + SQLite real + progresso sobreposto + podId antecipado + zero mistura
  // =========================================================================
  it('T33: 2 servidores HTTP ComfyUI locais independentes com ComfyClient real executam A e B em sobreposição sem contaminação', async () => {
    const pA = seedProjectRunWithTrack(tmpDir, 'HTTP_A', 20)
    const pB = seedProjectRunWithTrack(tmpDir, 'HTTP_B', 20)

    const tokenByPodId = new Map<string, string>()
    const urlByPodId = new Map<string, string>()
    let httpPodSeq = 0
    const createdPods: Array<{ id: string; name: string; runTag: string; url: string }> = []
    const terminatedPods: string[] = []
    const serverByPodId = new Map<string, FakeComfyHttpServerHandle>()

    const observedEarlyPodIds = new Map<string, string[]>()
    const observedPhases = new Map<string, Array<{ preparing: number; rendering: number }>>()

    const fakeRp = {
      listPods: async () =>
        createdPods
          .filter((p) => !terminatedPods.includes(p.id))
          .map((p) =>
            makeV2Pod({
              id: p.id,
              name: p.name,
              gpuId: 'NVIDIA L40S',
              vramGb: 48,
              cost: 0.78,
              dataCenterId: 'US-TX-3',
              comfyUrl: p.url,
            }),
          ),
      listNetworkVolumes: async () => [],
      listGpuTypes: async () => [
        { id: 'NVIDIA L40S', name: 'NVIDIA L40S', memory: 48, price: { secure: 0.78, community: 0.74 }, availability: 'HIGH' },
      ],
      listDataCenters: async () => [
        { id: 'US-TX-3', region: 'US', gpuAvailability: [{ id: 'NVIDIA L40S', availability: 'HIGH' }] },
      ],
      createPod: async (req: { name: string; env?: Record<string, string> }) => {
        httpPodSeq += 1
        const idx = httpPodSeq
        const id = `pod-http-${idx}`
        const password = req.env?.COMFYUI_PASSWORD ?? `fallback-pw-${idx}`
        // Sobe servidor HTTP ComfyUI REAL e independente com a senha exclusiva gerada para este Pod!
        const srv = await startFakeComfyHttpServer({
          label: id,
          expectedPassword: password,
          gpuName: 'NVIDIA L40S',
          vramGb: 48,
          requiredClasses,
          sampleMp4Buffer,
          renderDelayMs: 320,
          // Testa também 401 transitório durante os 2 primeiros ticks de boot do auth_proxy
          initialStatsMode: idx === 1 ? 'transient_401_then_ok' : 'ok',
        })
        openServers.push(srv)
        serverByPodId.set(id, srv)
        tokenByPodId.set(id, password)
        urlByPodId.set(id, srv.baseUrl)
        createdPods.push({ id, name: req.name, runTag: req.name, url: srv.baseUrl })
        return makeV2Pod({
          id,
          name: req.name,
          gpuId: 'NVIDIA L40S',
          vramGb: 48,
          cost: 0.78,
          dataCenterId: 'US-TX-3',
          comfyUrl: srv.baseUrl,
        })
      },
      getPod: async (podId: string) =>
        makeV2Pod({
          id: podId,
          name: `pod-${podId}`,
          gpuId: 'NVIDIA L40S',
          vramGb: 48,
          cost: 0.78,
          dataCenterId: 'US-TX-3',
          comfyUrl: urlByPodId.get(podId),
          status: terminatedPods.includes(podId) ? 'TERMINATED' : 'RUNNING',
        }),
      stopPod: async (podId: string) => ({ id: podId, status: 'EXITED' }),
      terminatePod: async (podId: string) => {
        terminatedPods.push(podId)
        return { id: podId, status: 'TERMINATED' }
      },
      listPodBilling: async () => ({ items: [] }),
    } as unknown as RunpodClientV2

    // USA REAL `new ComfyClient(baseUrl, { authToken })` sobre HTTP local real!
    const service = new ComfyLipsyncExecutionService({
      getRunpodApiKey: () => 'rp-local-http-test',
      telemetryStore,
      bindingStore,
      tempPodRegistry: registry,
      watchdog: new RunpodPilotWatchdog({ verifyIntervalMs: 5 }),
      createRunpodClient: () => fakeRp,
      createComfyClient: (baseUrl, authToken) =>
        new ComfyClient(resolveProxyToLocalUrl(baseUrl, urlByPodId), { authToken }),
      bootPollIntervalMs: 15,
      pollIntervalMs: 25,
      provisionPollIntervalMs: 15,
      provisionTimeoutMs: 10_000,
    })

    const coordinator = new ComfyMultiProjectQueueCoordinator({
      runner: {
        executeLipsyncBatch: (inp) => service.executeLipsyncBatch({ ...inp, requireBoundInputs: false }),
        teardownRetainedSession: (sess, opts) => service.teardownRetainedSession(sess, opts),
      },
      tempPodRegistry: registry,
      bindingStore,
      callbacks: {
        onComfySceneBatchUpdated: (batch) => {
          if (batch.podId) {
            const list = observedEarlyPodIds.get(batch.runId) ?? []
            if (!list.includes(batch.podId)) list.push(batch.podId)
            observedEarlyPodIds.set(batch.runId, list)
          }
          const ph = observedPhases.get(batch.runId) ?? []
          ph.push({ preparing: batch.preparingCount ?? 0, rendering: batch.renderingCount ?? 0 })
          observedPhases.set(batch.runId, ph)
        },
      },
    })

    coordinator.enqueueProjectBatch({
      ownerUserId: pA.owner,
      projectId: pA.project.id,
      runId: pA.run.id,
      projectName: pA.project.name,
      workflowPreset: 'ltx-2.3-hq-a',
      allowTemporaryPodCreation: true,
      useNetworkVolume: false,
      authorization: { confirmedPaidGpuCost: true, confirmedAtIso: new Date().toISOString() },
      scenes: [
        { requestId: 'http-a-1', sceneNumber: 1, sceneId: 'V01', prompt: 'Project A vocal 1', imagePath: pA.framePath, audioPath: pA.wavPath, audioDurationSec: 5 },
      ],
    })
    coordinator.enqueueProjectBatch({
      ownerUserId: pB.owner,
      projectId: pB.project.id,
      runId: pB.run.id,
      projectName: pB.project.name,
      workflowPreset: 'ltx-2.3-hq-a',
      allowTemporaryPodCreation: true,
      useNetworkVolume: false,
      authorization: { confirmedPaidGpuCost: true, confirmedAtIso: new Date().toISOString() },
      scenes: [
        { requestId: 'http-b-1', sceneNumber: 1, sceneId: 'V01', prompt: 'Project B vocal 1', imagePath: pB.framePath, audioPath: pB.wavPath, audioDurationSec: 5 },
      ],
    })

    await waitFor(
      () => !coordinator.isRunning() && coordinator.getSnapshot().items.every((i) => i.status === 'completed'),
      20_000,
    )

    // 2 Pods independentes, 2 endpoints HTTP distintos, 2 senhas distintas
    expect(createdPods).toHaveLength(2)
    expect(new Set(createdPods.map((c) => c.url)).size).toBe(2)
    expect(new Set([...tokenByPodId.values()]).size).toBe(2)

    const srv1 = serverByPodId.get('pod-http-1')!
    const srv2 = serverByPodId.get('pod-http-2')!
    expect(srv1.promptHistory).toHaveLength(1)
    expect(srv2.promptHistory).toHaveLength(1)
    expect(srv1.unauthorizedAttempts).toBe(0)
    expect(srv2.unauthorizedAttempts).toBe(0)

    // Comprova sobreposição temporal real dos 2 renders HTTP!
    const p1 = srv1.promptHistory[0]!
    const p2 = srv2.promptHistory[0]!
    const overlapStart = Math.max(p1.startedAtMs, p2.startedAtMs)
    const overlapEnd = Math.min(p1.finishedAtMs, p2.finishedAtMs)
    expect(overlapEnd - overlapStart).toBeGreaterThan(0)

    // Comprova que `podId` foi emitido cedo e `preparingCount` foi separado de `renderingCount`
    expect(observedEarlyPodIds.get(pA.run.id)?.length).toBe(1)
    expect(observedEarlyPodIds.get(pB.run.id)?.length).toBe(1)
    expect(observedEarlyPodIds.get(pA.run.id)?.[0]).not.toBe(observedEarlyPodIds.get(pB.run.id)?.[0])
    expect(observedPhases.get(pA.run.id)?.some((x) => x.preparing === 1 && x.rendering === 0)).toBe(true)
    expect(observedPhases.get(pA.run.id)?.some((x) => x.rendering === 1)).toBe(true)

    // Isolamento de arquivos em disco: cada vídeo salvo exclusivamente na pasta do seu projeto
    const assetsA = aiStudioRepository.listSceneAssetsByRun(pA.run.id, pA.owner).filter((a) => a.assetRole === 'lipsync_video')
    const assetsB = aiStudioRepository.listSceneAssetsByRun(pB.run.id, pB.owner).filter((a) => a.assetRole === 'lipsync_video')
    expect(assetsA).toHaveLength(1)
    expect(assetsB).toHaveLength(1)
    expect(path.resolve(assetsA[0]!.localPath).startsWith(path.resolve(pA.projDir))).toBe(true)
    expect(path.resolve(assetsB[0]!.localPath).startsWith(path.resolve(pB.projDir))).toBe(true)
    expect(fs.existsSync(assetsA[0]!.localPath)).toBe(true)
    expect(fs.existsSync(assetsB[0]!.localPath)).toBe(true)

    // Zero Pods abertos / ociosos após conclusão
    expect(terminatedPods.sort()).toEqual(['pod-http-1', 'pod-http-2'])
    expect(registry.listOpen()).toHaveLength(0)
  }, 25_000)

  // =========================================================================
  // T34 — Isolamento de falhas: Worker A boot-timeout / circuit breaker / OOM
  // / download stalled / pausado no boot enquanto Worker B conclui sem impacto
  // =========================================================================
  it('T34: Worker A com boot timeout + circuit breaker e pausa durante boot não interrompem Worker B; detecta OOM/SQLite lock e download stall', async () => {
    // 1) Verifica detecção imediata de erros fatais de container (INC-GPU-01 L5-A/L6)
    expect(detectFatalComfyContainerLogError(['sqlite3.OperationalError: database is locked'])).toContain('database is locked')
    expect(detectFatalComfyContainerLogError(['torch.OutOfMemoryError: CUDA out of memory. Tried to allocate 2.00 GiB'])).toContain('CUDA out of memory')
    expect(detectFatalComfyContainerLogError(['OSError: [Errno 98] Address already in use'])).toContain('Address already in use')
    expect(detectFatalComfyContainerLogError(["ModuleNotFoundError: No module named 'soundfile'"])).toContain('ModuleNotFoundError')

    // Verifica reciclagem de trava órfã (>15 min) no script de download compartilhado
    const sharedCmd = buildLtx23ExecDownloadCommand(LTX_2_3_VERIFIED_MODEL_MANIFEST, {
      sharedVolumeLock: true,
      podId: 'pod-stale-1',
    })
    expect(sharedCmd).toContain('STALE_LOCK_CLEARED')
    expect(sharedCmd).toContain('WAITING_SHARED_VOLUME_LOCK')

    // 2) Verifica aborto por DOWNLOAD_STALLED quando bytes ficam parados sem progresso
    const workflow = getBuiltInComfyWorkflow('ltx-2.3-hq-a').workflow
    const stalledClient = {
      systemStatsRaw: async () => ({
        system: { comfyui_version: '0.44.0', pytorch_version: '2.7.0+cu128', python_version: '3.12' },
        devices: [{ name: 'NVIDIA L40S', vram_total: 48 * 1024 ** 3, vram_free: 44 * 1024 ** 3 }],
      }),
      listObjectInfoClassTypes: async () => requiredClasses,
      listModelFolders: async () => ['checkpoints', 'loras', 'text_encoders', 'latent_upscale_models'],
      listModels: async () => [],
      queueManagerModelInstall: async () => undefined,
      startManagerQueue: async () => undefined,
      getManagerQueueStatus: async () => ({ isProcessing: true, inProgressCount: 1, doneCount: 0, totalCount: 5 }),
    } as unknown as ComfyClient
    const stallRes = await inspectAndProvisionLtxPod({
      preset: 'ltx-2.3-hq-a',
      podId: 'pod-stall-test',
      baseUrl: 'http://127.0.0.1:1',
      workflow,
      client: stalledClient,
      pollIntervalMs: 15,
      timeoutMs: 5_000,
      stallTimeoutMs: 60,
    })
    expect(stallRes.ok).toBe(false)
    expect(stallRes.failureCode).toBe('DOWNLOAD_STALLED')

    // 3) Worker A trava em 503 no boot (2 Pods consecutivos -> circuit breaker), enquanto Worker B conclui em servidor HTTP real!
    const pA = seedProjectRunWithTrack(tmpDir, 'FAIL_A', 20)
    const pB = seedProjectRunWithTrack(tmpDir, 'OK_B', 20)

    const brokenSrv = await startFakeComfyHttpServer({
      label: 'broken-a',
      expectedPassword: 'unused',
      gpuName: 'NVIDIA L40S',
      vramGb: 48,
      requiredClasses,
      sampleMp4Buffer,
      renderDelayMs: 50,
      initialStatsMode: 'booting_503',
    })
    openServers.push(brokenSrv)

    const healthyServers = new Map<string, FakeComfyHttpServerHandle>()
    const urlByPodIdT34 = new Map<string, string>()
    let podSeq = 0
    const createdForA: string[] = []
    const createdForB: string[] = []
    const terminatedPods: string[] = []

    const fakeRp = {
      listPods: async () => [],
      listNetworkVolumes: async () => [],
      listGpuTypes: async () => [
        { id: 'NVIDIA L40S', name: 'NVIDIA L40S', memory: 48, price: { secure: 0.78, community: 0.74 }, availability: 'HIGH' },
        { id: 'NVIDIA RTX 6000 Ada Generation', name: 'RTX 6000 Ada', memory: 48, price: { secure: 0.89, community: 0.85 }, availability: 'HIGH' },
        { id: 'NVIDIA RTX PRO 4500 Blackwell', name: 'RTX PRO 4500', memory: 32, price: { secure: 0.72, community: 0.70 }, availability: 'HIGH' },
      ],
      listDataCenters: async () => [
        {
          id: 'US-TX-3',
          region: 'US',
          gpuAvailability: [
            { id: 'NVIDIA L40S', availability: 'HIGH' },
            { id: 'NVIDIA RTX 6000 Ada Generation', availability: 'HIGH' },
            { id: 'NVIDIA RTX PRO 4500 Blackwell', availability: 'HIGH' },
          ],
        },
      ],
      createPod: async (req: { name: string; gpu: { id: string }; env?: Record<string, string> }) => {
        podSeq += 1
        const id = `pod-t34-${podSeq}`
        const isRunA = req.name.includes(pA.run.id.replace(/[^a-zA-Z0-9]/g, '').slice(0, 6))
        if (isRunA) {
          createdForA.push(id)
          urlByPodIdT34.set(id, brokenSrv.baseUrl)
          return makeV2Pod({ id, name: req.name, gpuId: req.gpu.id, vramGb: 48, cost: 0.78, dataCenterId: 'US-TX-3', comfyUrl: brokenSrv.baseUrl })
        }
        createdForB.push(id)
        const srvB = await startFakeComfyHttpServer({
          label: id,
          expectedPassword: req.env?.COMFYUI_PASSWORD ?? 'pw',
          gpuName: req.gpu.id,
          vramGb: 48,
          requiredClasses,
          sampleMp4Buffer,
          renderDelayMs: 120,
        })
        openServers.push(srvB)
        healthyServers.set(id, srvB)
        urlByPodIdT34.set(id, srvB.baseUrl)
        return makeV2Pod({ id, name: req.name, gpuId: req.gpu.id, vramGb: 48, cost: 0.78, dataCenterId: 'US-TX-3', comfyUrl: srvB.baseUrl })
      },
      getPod: async (podId: string) =>
        makeV2Pod({
          id: podId,
          name: `pod-${podId}`,
          gpuId: 'NVIDIA L40S',
          vramGb: 48,
          cost: 0.78,
          dataCenterId: 'US-TX-3',
          comfyUrl: healthyServers.get(podId)?.baseUrl ?? brokenSrv.baseUrl,
          status: terminatedPods.includes(podId) ? 'TERMINATED' : 'RUNNING',
        }),
      stopPod: async (podId: string) => ({ id: podId, status: 'EXITED' }),
      terminatePod: async (podId: string) => {
        terminatedPods.push(podId)
        return { id: podId, status: 'TERMINATED' }
      },
      listPodBilling: async () => ({ items: [] }),
    } as unknown as RunpodClientV2

    const service = new ComfyLipsyncExecutionService({
      getRunpodApiKey: () => 'rp-t34-key',
      telemetryStore,
      bindingStore,
      tempPodRegistry: registry,
      watchdog: new RunpodPilotWatchdog({ verifyIntervalMs: 5 }),
      createRunpodClient: () => fakeRp,
      createComfyClient: (baseUrl, authToken) =>
        new ComfyClient(resolveProxyToLocalUrl(baseUrl, urlByPodIdT34, brokenSrv.baseUrl), { authToken }),
      bootTimeoutMs: 120,
      bootPollIntervalMs: 20,
      pollIntervalMs: 20,
      provisionPollIntervalMs: 15,
    })

    const coordinator = new ComfyMultiProjectQueueCoordinator({
      runner: {
        executeLipsyncBatch: (inp) => service.executeLipsyncBatch({ ...inp, requireBoundInputs: false }),
        teardownRetainedSession: (sess, opts) => service.teardownRetainedSession(sess, opts),
      },
      tempPodRegistry: registry,
      bindingStore,
    })

    coordinator.enqueueProjectBatch({
      ownerUserId: pA.owner,
      projectId: pA.project.id,
      runId: pA.run.id,
      projectName: pA.project.name,
      workflowPreset: 'ltx-2.3-hq-a',
      allowTemporaryPodCreation: true,
      useNetworkVolume: false,
      authorization: { confirmedPaidGpuCost: true, confirmedAtIso: new Date().toISOString() },
      scenes: [{ requestId: 't34-a-1', sceneNumber: 1, sceneId: 'V01', prompt: 'A1', imagePath: pA.framePath, audioPath: pA.wavPath, audioDurationSec: 5 }],
    })
    coordinator.enqueueProjectBatch({
      ownerUserId: pB.owner,
      projectId: pB.project.id,
      runId: pB.run.id,
      projectName: pB.project.name,
      workflowPreset: 'ltx-2.3-hq-a',
      allowTemporaryPodCreation: true,
      useNetworkVolume: false,
      authorization: { confirmedPaidGpuCost: true, confirmedAtIso: new Date().toISOString() },
      scenes: [{ requestId: 't34-b-1', sceneNumber: 1, sceneId: 'V01', prompt: 'B1', imagePath: pB.framePath, audioPath: pB.wavPath, audioDurationSec: 5 }],
    })

    await waitFor(
      () =>
        !coordinator.isRunning() &&
        coordinator.getSnapshot().items.every((i) => i.status === 'completed' || i.status === 'failed'),
      20_000,
    )

    const snap = coordinator.getSnapshot()
    const itemA = snap.items.find((i) => i.runId === pA.run.id)!
    const itemB = snap.items.find((i) => i.runId === pB.run.id)!

    // Worker A para no circuit breaker após 2 boot timeouts consecutivos (sem loop infinito); Worker B conclui!
    expect(itemB.status).toBe('completed')
    expect(itemA.status).toBe('failed')
    expect(createdForA.length).toBeLessThanOrEqual(2)
    expect(createdForB).toHaveLength(1)
    expect(registry.listOpen()).toHaveLength(0)

    // 4) Pausa durante o boot aborta imediatamente Worker C sem esperar timeout longo!
    const pC = seedProjectRunWithTrack(tmpDir, 'PAUSE_BOOT', 20)
    let podCCreated = false
    const slowBootService = new ComfyLipsyncExecutionService({
      getRunpodApiKey: () => 'rp-pause-key',
      telemetryStore,
      bindingStore,
      tempPodRegistry: registry,
      watchdog: new RunpodPilotWatchdog({ verifyIntervalMs: 5 }),
      createRunpodClient: () =>
        ({
          ...fakeRp,
          createPod: async (req: { name: string; gpu: { id: string } }) => {
            podCCreated = true
            return makeV2Pod({ id: 'pod-pause-c1', name: req.name, gpuId: req.gpu.id, vramGb: 48, cost: 0.78, dataCenterId: 'US-TX-3', comfyUrl: brokenSrv.baseUrl })
          },
        }) as unknown as RunpodClientV2,
      createComfyClient: (_baseUrl, authToken) => new ComfyClient(brokenSrv.baseUrl, { authToken }),
      bootTimeoutMs: 60_000, // 60s — se pauseRun não abortar, o teste falharia por timeout!
      bootPollIntervalMs: 25,
    })
    const pauseCoordinator = new ComfyMultiProjectQueueCoordinator({
      runner: {
        executeLipsyncBatch: (inp) => slowBootService.executeLipsyncBatch({ ...inp, requireBoundInputs: false }),
        teardownRetainedSession: (sess, opts) => slowBootService.teardownRetainedSession(sess, opts),
      },
      tempPodRegistry: registry,
      bindingStore,
    })
    pauseCoordinator.enqueueProjectBatch({
      ownerUserId: pC.owner,
      projectId: pC.project.id,
      runId: pC.run.id,
      projectName: pC.project.name,
      workflowPreset: 'ltx-2.3-hq-a',
      allowTemporaryPodCreation: true,
      useNetworkVolume: false,
      authorization: { confirmedPaidGpuCost: true, confirmedAtIso: new Date().toISOString() },
      scenes: [{ requestId: 't34-c-1', sceneNumber: 1, sceneId: 'V01', prompt: 'C1', imagePath: pC.framePath, audioPath: pC.wavPath, audioDurationSec: 5 }],
    })
    await waitFor(() => podCCreated, 5_000)
    const pauseStarted = Date.now()
    pauseCoordinator.pauseRun(pC.run.id)
    await waitFor(() => !pauseCoordinator.isRunning(), 5_000)
    expect(Date.now() - pauseStarted).toBeLessThan(3_000)
    expect(terminatedPods).toContain('pod-pause-c1')
    expect(registry.listOpen()).toHaveLength(0)
  }, 25_000)

  // =========================================================================
  // T35 — Guarda de volume compartilhado, barreira Images-First, teto de orçamento,
  // nós ausentes, abort durante createPod e contabilidade honesta de custo (0 Pods ociosos)
  // =========================================================================
  it('T35: bloqueia volume compartilhado concorrente, barreira fechada, orçamento excedido, nós ausentes e preserva custo honesto sem Pods ociosos', async () => {
    // 1) Barreira Images-First bloqueada em B + maxConcurrentPods + blockedReason visível
    const pA = seedProjectRunWithTrack(tmpDir, 'T35_A', 20)
    const pB = seedProjectRunWithTrack(tmpDir, 'T35_B', 20)
    const srvA = await startFakeComfyHttpServer({
      label: 't35-a',
      expectedPassword: 'pw-a',
      gpuName: 'NVIDIA L40S',
      vramGb: 48,
      requiredClasses,
      sampleMp4Buffer,
      renderDelayMs: 60,
    })
    openServers.push(srvA)

    const terminated: string[] = []
    let createdCount = 0
    const makeRpForSrv = (srv: FakeComfyHttpServerHandle, volId: string | null) =>
      ({
        listPods: async () => [],
        listNetworkVolumes: async () =>
          volId ? [{ id: volId, name: 'AtlasStudio-LTX23', size: 150, dataCenter: 'US-TX-3' }] : [],
        listGpuTypes: async () => [
          { id: 'NVIDIA L40S', name: 'NVIDIA L40S', memory: 48, price: { secure: 0.78, community: 0.74 }, availability: 'HIGH' },
        ],
        listDataCenters: async () => [
          { id: 'US-TX-3', region: 'US', gpuAvailability: [{ id: 'NVIDIA L40S', availability: 'HIGH' }] },
        ],
        createPod: async (req: { name: string; env?: Record<string, string> }) => {
          createdCount += 1
          const id = `pod-t35-${createdCount}`
          // Atualiza a senha esperada criando um server ou usando override no ComfyClient
          return makeV2Pod({
            id,
            name: req.name,
            gpuId: 'NVIDIA L40S',
            vramGb: 48,
            cost: 0.78,
            dataCenterId: 'US-TX-3',
            comfyUrl: srv.baseUrl,
            networkVolumeId: volId,
          })
        },
        getPod: async (podId: string) =>
          makeV2Pod({
            id: podId,
            name: `pod-${podId}`,
            gpuId: 'NVIDIA L40S',
            vramGb: 48,
            cost: 0.78,
            dataCenterId: 'US-TX-3',
            comfyUrl: srv.baseUrl,
            status: terminated.includes(podId) ? 'TERMINATED' : 'RUNNING',
          }),
        stopPod: async (podId: string) => ({ id: podId, status: 'EXITED' }),
        terminatePod: async (podId: string) => {
          terminated.push(podId)
          return { id: podId, status: 'TERMINATED' }
        },
        listPodBilling: async () => ({ items: [] }),
      }) as unknown as RunpodClientV2

    const serviceA = new ComfyLipsyncExecutionService({
      getRunpodApiKey: () => 'rp-t35',
      telemetryStore,
      bindingStore,
      tempPodRegistry: registry,
      watchdog: new RunpodPilotWatchdog({ verifyIntervalMs: 5 }),
      createRunpodClient: () => makeRpForSrv(srvA, null),
      createComfyClient: () => new ComfyClient(srvA.baseUrl, { authToken: 'Bearer pw-a' }),
      bootPollIntervalMs: 10,
      pollIntervalMs: 15,
      provisionPollIntervalMs: 10,
    })

    const coordinator = new ComfyMultiProjectQueueCoordinator({
      runner: {
        executeLipsyncBatch: (inp) => serviceA.executeLipsyncBatch({ ...inp, requireBoundInputs: false }),
        teardownRetainedSession: (sess, opts) => serviceA.teardownRetainedSession(sess, opts),
      },
      tempPodRegistry: registry,
      bindingStore,
      maxConcurrentPods: 1,
      callbacks: {
        canProvisionForRun: (runId) =>
          runId === pB.run.id
            ? { allowed: false, reason: 'Barreira Images-First: faltam 3 frames obrigatórios aprovados.' }
            : { allowed: true },
      },
    })

    coordinator.enqueueProjectBatch({
      ownerUserId: pA.owner,
      projectId: pA.project.id,
      runId: pA.run.id,
      projectName: pA.project.name,
      workflowPreset: 'ltx-2.3-hq-a',
      allowTemporaryPodCreation: true,
      useNetworkVolume: false,
      authorization: { confirmedPaidGpuCost: true, confirmedAtIso: new Date().toISOString() },
      scenes: [{ requestId: 't35-a1', sceneNumber: 1, sceneId: 'V01', prompt: 'A1', imagePath: pA.framePath, audioPath: pA.wavPath, audioDurationSec: 5 }],
    })
    coordinator.enqueueProjectBatch({
      ownerUserId: pB.owner,
      projectId: pB.project.id,
      runId: pB.run.id,
      projectName: pB.project.name,
      workflowPreset: 'ltx-2.3-hq-a',
      allowTemporaryPodCreation: true,
      useNetworkVolume: false,
      authorization: { confirmedPaidGpuCost: true, confirmedAtIso: new Date().toISOString() },
      scenes: [{ requestId: 't35-b1', sceneNumber: 1, sceneId: 'V01', prompt: 'B1', imagePath: pB.framePath, audioPath: pB.wavPath, audioDurationSec: 5 }],
    })

    await waitFor(
      () => !coordinator.isRunning() && coordinator.getSnapshot().items.find((i) => i.runId === pA.run.id)?.status === 'completed',
      15_000,
    )
    const snapGate = coordinator.getSnapshot()
    expect(createdCount).toBe(1) // Nenhum Pod criado para B bloqueado!
    const blockedB = snapGate.items.find((i) => i.runId === pB.run.id)!
    expect(blockedB.status).toBe('queued')
    expect(blockedB.blockedReason).toContain('Barreira Images-First')

    // 2) Guarda de contensão de Network Volume compartilhado (`INC-GPU-01 L6-A`): sem troca silenciosa para efêmero!
    const pVolBusy = seedProjectRunWithTrack(tmpDir, 'VOL_BUSY', 20)
    bindingStore.upsertBinding({
      runId: pA.run.id,
      ownerUserId: pA.owner,
      projectId: pA.project.id,
      projectName: pA.project.name,
      workflowPreset: 'ltx-2.3-hq-a',
      podId: 'pod-owner-a',
      storageMode: 'network_volume',
      storageVolumeId: 'c05obl06ss',
      storageVolumeName: 'AtlasStudio-LTX23',
      environmentState: 'rendering',
      preparationPhase: 'ready',
    })
    const countBeforeContention = createdCount
    const strictVolService = new ComfyLipsyncExecutionService({
      getRunpodApiKey: () => 'rp-t35',
      telemetryStore,
      bindingStore,
      tempPodRegistry: registry,
      watchdog: new RunpodPilotWatchdog({ verifyIntervalMs: 5 }),
      createRunpodClient: () => makeRpForSrv(srvA, 'c05obl06ss'),
      allowConcurrentSharedNetworkVolumeMount: false,
      preventSilentStorageFallback: true,
    })
    const contentionRes = await strictVolService.executeLipsyncGeneration({
      requestId: 't35-vol-contention',
      ownerUserId: pVolBusy.owner,
      projectId: pVolBusy.project.id,
      runId: pVolBusy.run.id,
      sceneNumber: 1,
      sceneId: 'V01',
      prompt: 'Blocked by shared volume',
      imagePath: pVolBusy.framePath,
      audioPath: pVolBusy.wavPath,
      audioDurationSec: 5,
      workflowSelection: { preset: 'ltx-2.3-hq-a' },
      allowTemporaryPodCreation: true,
      useNetworkVolume: true,
      networkVolumeId: 'c05obl06ss',
    })
    expect(contentionRes.status).not.toBe('ok')
    expect(contentionRes.error?.message).toContain('SHARED_NETWORK_VOLUME_IN_USE_BY_ANOTHER_POD')
    expect(createdCount).toBe(countBeforeContention) // ZERO Pod criado, ZERO fallback silencioso!

    // 3) MISSING_CUSTOM_NODES encerra o Pod imediatamente (zero GPU ociosa)
    const missingNodeSrv = await startFakeComfyHttpServer({
      label: 'missing-nodes',
      expectedPassword: 'pw-m',
      gpuName: 'NVIDIA L40S',
      vramGb: 48,
      requiredClasses,
      sampleMp4Buffer,
      renderDelayMs: 50,
      initialStatsMode: 'missing_nodes',
    })
    openServers.push(missingNodeSrv)
    const pMissing = seedProjectRunWithTrack(tmpDir, 'MISSING_NODES', 20)
    const missingSvc = new ComfyLipsyncExecutionService({
      getRunpodApiKey: () => 'rp-t35',
      telemetryStore,
      bindingStore,
      tempPodRegistry: registry,
      watchdog: new RunpodPilotWatchdog({ verifyIntervalMs: 5 }),
      createRunpodClient: () => makeRpForSrv(missingNodeSrv, null),
      createComfyClient: () => new ComfyClient(missingNodeSrv.baseUrl, { authToken: 'Bearer pw-m' }),
      bootPollIntervalMs: 10,
      provisionPollIntervalMs: 10,
    })
    const missingRes = await missingSvc.executeLipsyncGeneration({
      requestId: 't35-missing-nodes',
      ownerUserId: pMissing.owner,
      projectId: pMissing.project.id,
      runId: pMissing.run.id,
      sceneNumber: 1,
      sceneId: 'V01',
      prompt: 'Missing nodes check',
      imagePath: pMissing.framePath,
      audioPath: pMissing.wavPath,
      audioDurationSec: 5,
      workflowSelection: { preset: 'ltx-2.3-hq-a' },
      allowTemporaryPodCreation: true,
      useNetworkVolume: false,
    })
    expect(missingRes.status).not.toBe('ok')
    expect(missingRes.error?.message).toContain('MISSING_CUSTOM_NODES')
    expect(registry.listOpen()).toHaveLength(0)

    // 4) Abort durante createPod: grava pod_id, encerra Pod e NÃO deixa linha fantasma em `creating` (INC-GPU-01 L3-B)
    const pAbort = seedProjectRunWithTrack(tmpDir, 'ABORT_CREATE', 20)
    const abortCtrl = new AbortController()
    const abortSvc = new ComfyLipsyncExecutionService({
      getRunpodApiKey: () => 'rp-t35',
      telemetryStore,
      bindingStore,
      tempPodRegistry: registry,
      watchdog: new RunpodPilotWatchdog({ verifyIntervalMs: 5 }),
      createRunpodClient: () =>
        ({
          ...makeRpForSrv(srvA, null),
          createPod: async (req: { name: string }) => {
            abortCtrl.abort()
            return makeV2Pod({ id: 'pod-abort-during-create', name: req.name, gpuId: 'NVIDIA L40S', vramGb: 48, cost: 0.78, dataCenterId: 'US-TX-3' })
          },
        }) as unknown as RunpodClientV2,
    })
    const abortRes = await abortSvc.executeLipsyncGeneration({
      requestId: 't35-abort-create',
      ownerUserId: pAbort.owner,
      projectId: pAbort.project.id,
      runId: pAbort.run.id,
      sceneNumber: 1,
      sceneId: 'V01',
      prompt: 'Abort create check',
      imagePath: pAbort.framePath,
      audioPath: pAbort.wavPath,
      audioDurationSec: 5,
      workflowSelection: { preset: 'ltx-2.3-hq-a' },
      allowTemporaryPodCreation: true,
      useNetworkVolume: false,
      abortSignal: abortCtrl.signal,
    })
    expect(abortRes.status).not.toBe('ok')
    expect(terminated).toContain('pod-abort-during-create')
    expect(registry.listOpen()).toHaveLength(0)
    expect(registry.getByPodId('pod-abort-during-create')?.state).toBe('terminated')

    // 5) Contabilidade honesta (`markFinished` calcula estimated_usd > 0 mesmo sem heartbeat) + teto explícito + `finalizeRun`
    let fakeClock = Date.parse('2026-12-09T10:00:00.000Z')
    const timedRegistry = new RunpodTempPodRegistry(() => fakeClock)
    const pCost = seedProjectRunWithTrack(tmpDir, 'COST_HONEST', 20)
    timedRegistry.recordCreating({
      podName: 'atlas-pilot-temp-ltx23-cost-1',
      ownerUserId: pCost.owner,
      projectId: pCost.project.id,
      runId: pCost.run.id,
      batchRequestId: 'batch-cost-1',
      gpuType: 'NVIDIA L40S',
      costPerHr: 1.0,
      maxLifetimeMinutes: 180,
    })
    timedRegistry.markRunning('atlas-pilot-temp-ltx23-cost-1', { podId: 'pod-cost-1', costPerHr: 1.0 })
    // Avança 30 minutos SEM nunca chamar heartbeat() (exatamente o cenário de boot travado do INC-GPU-01!)
    fakeClock += 30 * 60_000
    timedRegistry.markFinished('pod-cost-1', { verified: true, detail: 'Timeout no boot após 30 min.' })
    const finishedPod = timedRegistry.getByPodId('pod-cost-1')!
    expect(finishedPod.estimatedUsd).toBeCloseTo(0.5, 3)

    // Orçamento explícito excedido bloqueia novo despacho no orquestrador (`BUDGET_LIMIT_REACHED`)
    const orchestrator = new AiStudioProductionOrchestrator()
    await orchestrator.authorizeProductionBudget(pCost.run.id, pCost.owner, {
      approvedMaxRunpodUsd: 0.4,
      note: 'Teto explícito para teste T35',
    })
    aiStudioRepository.saveStoryboardScenes({
      runId: pCost.run.id,
      ownerUserId: pCost.owner,
      projectId: pCost.project.id,
      scenes: [
        {
          sceneNumber: 1,
          sceneKind: 'vocal_lipsync',
          intervalClass: 'lead_vocal',
          requiresLipSync: true,
          editStartSec: 1.0,
          editEndSec: 5.0,
          genStartSec: 0.5,
          genEndSec: 5.5,
          syncOffsetSec: 0.5,
          flowPrompt: 'Singer',
          ltxPrompt: 'Singer vocal',
          attributes: { sceneId: 'V01', category: 'VOCAL_PERFORMANCE' },
        },
      ],
    })
    aiStudioRepository.saveSceneAsset({
      ownerUserId: pCost.owner,
      projectId: pCost.project.id,
      runId: pCost.run.id,
      sceneNumber: 1,
      sceneId: 'V01',
      assetRole: 'frame_image',
      version: 1,
      localPath: pCost.framePath,
      sha256: ltxFileSha256(pCost.framePath),
      fileSize: fs.statSync(pCost.framePath).size,
      mimeType: 'image/png',
      width: 1376,
      height: 768,
      provider: 'google_flow',
      approvalStatus: 'approved',
    })
    await expect(
      orchestrator.enqueueLipsyncBatch(pCost.run.id, pCost.owner, {
        sceneNumbers: [1],
        allowTemporaryPodCreation: true,
        confirmPaidGpuCost: true,
        estimatedCostUsd: 0.25,
      }),
    ).rejects.toThrow(/BUDGET_LIMIT_REACHED/i)

    // finalizeRun preserva custo real de uptime do Pod em vez de zerar reserva como $0.00!
    const anchor = aiStudioRepository.ensureRunExecutionLedgerAnchor({
      ownerUserId: pCost.owner,
      projectId: pCost.project.id,
      runId: pCost.run.id,
    })
    aiStudioRepository.reserveCostLedgerEntry({
      requestId: 'req-cost-ledger-1',
      ownerUserId: pCost.owner,
      projectId: pCost.project.id,
      runId: pCost.run.id,
      approvalId: anchor.id,
      toolName: 'comfy_generate_lipsync',
      isMock: false,
      reservedCredits: 0,
      reservedUsd: 0.5,
    })
    orchestrator.finalizeRun(pCost.run.id, pCost.owner)
    const ledgerAfter = aiStudioRepository.listCostLedgerByRun(pCost.run.id)
    const costEntry = ledgerAfter.find((e) => e.requestId === 'req-cost-ledger-1')!
    expect(costEntry.status).toBe('committed')
    expect(costEntry.actualUsd).toBeCloseTo(0.5, 3)
    expect(costEntry.errorCode).toBe('RUN_MANUALLY_FINALIZED_WITH_POD_UPTIME_COST')
  }, 25_000)

  it('BUG-P10-LEDGER-01: concorrência maxConcurrency >= 2 no mesmo Pod não duplica actualUsd no ledger', async () => {
    const p = seedProjectRunWithTrack(tmpDir, 'P10_LEDGER', 20)
    const registry = new RunpodTempPodRegistry()
    const bindingStore = new RunpodProductionBindingStore()
    const telemetryStore = new RunpodGpuTelemetryStore()
    const watchdog = new RunpodPilotWatchdog({ verifyIntervalMs: 5 })
    const podId = 'pod-p10-ledger-1'
    const podCostPerHr = 1.09
    let podAlive = false
    let srvUrl = ''
    let srvPassword = ''

    const fakeRp = {
      listPods: async () =>
        podAlive
          ? [makeV2Pod({ id: podId, name: 'atlas-pilot-temp-ltx23-ledger', gpuId: 'NVIDIA RTX 6000 Ada Generation', vramGb: 48, cost: podCostPerHr, dataCenterId: 'US-KS-2', comfyUrl: srvUrl })]
          : [],
      listGpuTypes: async () => [
        { id: 'NVIDIA RTX 6000 Ada Generation', name: 'NVIDIA RTX 6000 Ada Generation', memory: 48, price: { secure: podCostPerHr, community: 0.74 }, availability: 'HIGH' },
      ],
      listNetworkVolumes: async () => [],
      listDataCenters: async () => [
        { id: 'US-KS-2', region: 'US', gpuAvailability: [{ id: 'NVIDIA RTX 6000 Ada Generation', availability: 'HIGH' }] },
      ],
      createPod: async (body: { name: string; env?: Record<string, string> }) => {
        srvPassword = body.env?.COMFYUI_PASSWORD ?? 'pw-p10-ledger'
        const srv = await startFakeComfyHttpServer({
          label: podId,
          expectedPassword: srvPassword,
          gpuName: 'NVIDIA RTX 6000 Ada Generation',
          vramGb: 48,
          requiredClasses,
          sampleMp4Buffer,
          renderDelayMs: 140,
        })
        openServers.push(srv)
        srvUrl = srv.baseUrl
        podAlive = true
        return makeV2Pod({
          id: podId,
          name: body.name,
          gpuId: 'NVIDIA RTX 6000 Ada Generation',
          vramGb: 48,
          cost: podCostPerHr,
          dataCenterId: 'US-KS-2',
          comfyUrl: srvUrl,
        })
      },
      getPod: async () =>
        makeV2Pod({
          id: podId,
          name: 'atlas-pilot-temp-ltx23-ledger',
          status: podAlive ? 'RUNNING' : 'TERMINATED',
          gpuId: 'NVIDIA RTX 6000 Ada Generation',
          vramGb: 48,
          cost: podCostPerHr,
          dataCenterId: 'US-KS-2',
          comfyUrl: srvUrl,
        }),
      stopPod: async () => {
        podAlive = false
        return makeV2Pod({ id: podId, name: 'atlas-pilot-temp-ltx23-ledger', status: 'EXITED', gpuId: 'NVIDIA RTX 6000 Ada Generation', vramGb: 48, cost: podCostPerHr, dataCenterId: 'US-KS-2' })
      },
      terminatePod: async () => {
        podAlive = false
        return makeV2Pod({ id: podId, name: 'atlas-pilot-temp-ltx23-ledger', status: 'TERMINATED', gpuId: 'NVIDIA RTX 6000 Ada Generation', vramGb: 48, cost: podCostPerHr, dataCenterId: 'US-KS-2' })
      },
      listPodBilling: async () => ({ records: [] }),
    } as unknown as RunpodClientV2

    const service = new ComfyLipsyncExecutionService({
      getRunpodApiKey: () => 'rp-p10-ledger',
      telemetryStore,
      bindingStore,
      tempPodRegistry: registry,
      watchdog,
      skipProvisioning: true,
      createRunpodClient: () => fakeRp,
      createComfyClient: (_baseUrl, authToken) => new ComfyClient(srvUrl, { authToken }),
      bootPollIntervalMs: 10,
      pollIntervalMs: 15,
      provisionPollIntervalMs: 10,
    })

    const batchRes = await service.executeLipsyncBatch({
      batchRequestId: 'p10-ledger-batch-1',
      ownerUserId: p.owner,
      projectId: p.project.id,
      runId: p.run.id,
      requireBoundInputs: false,
      allowTemporaryPodCreation: true,
      terminateTemporaryPodOnFinish: true,
      useNetworkVolume: false,
      maxConcurrency: 3,
      performanceMultimodalReviewer: null,
      lipSyncQcEnqueue: null,
      scenes: [
        { requestId: 'p10-l1', sceneNumber: 1, sceneId: 'V01', prompt: 'V01', imagePath: p.framePath, audioPath: p.wavPath, audioDurationSec: 5 },
        { requestId: 'p10-l2', sceneNumber: 2, sceneId: 'V02', prompt: 'V02', imagePath: p.framePath, audioPath: p.wavPath, audioDurationSec: 5 },
        { requestId: 'p10-l3', sceneNumber: 3, sceneId: 'V03', prompt: 'V03', imagePath: p.framePath, audioPath: p.wavPath, audioDurationSec: 5 },
      ],
    })

    expect(batchRes.status).toBe('ok')
    expect(batchRes.completedCount).toBe(3)
    const consumption = aiStudioRepository.getRunConsumptionSummary(p.run.id)
    const podLeaseUsd = batchRes.stopReport?.estimatedUsdAccrued ?? 0
    // Com high-water mark atômico, a soma no ledger NUNCA ultrapassa o custo real do Pod único (mesmo com 3 cenas simultâneas!)
    expect(podLeaseUsd).toBeGreaterThan(0)
    expect(consumption.runpodUsdConsumed).toBeLessThanOrEqual(podLeaseUsd + 0.001)
    expect(batchRes.totalEstimatedUsd).toBeLessThanOrEqual(podLeaseUsd + 0.001)
  }, 25_000)
})
