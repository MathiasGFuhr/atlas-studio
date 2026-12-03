import fs from 'node:fs'
import path from 'node:path'
import type { ComfyApiWorkflow } from '../../../shared/comfy'
import {
  LTX_2_3_BOOTSTRAP_LOG_PATH,
  buildLtx23ExecDownloadCommand,
  findVerifiedLtxAssetByFilename,
  getVerifiedLtxModelManifest,
  isVerifiedLtxModelUrl,
  type LtxPresetRuntimeId,
  type LtxVerifiedModelAsset,
} from '../../../shared/aiStudio/ltx23Provisioning'
import { ComfyUnreachableError, type ComfyClient } from '../comfy/ComfyClient'
import type { RunpodPodExecResult } from '../comfy/runpod/RunpodClientV2'
import { resolveHuggingFaceSignedUrl } from '../comfy/ltx25AutoProvisioner'
import { inspectComfyPodReadOnly, type ComfyPodInventoryResult } from '../comfy/runpod/comfyPodInventory'
import {
  assessGpuTechnicalEligibility,
  getWorkflowMinimumVramGb,
  resolveGpuHardwareProfile,
  type RunpodDownloadProgressSnapshot,
  type RunpodModelDownloadFileProgress,
  type RunpodPreparationPhase,
} from '../../../shared/runpodGpuSelection'

export type PodRuntimeTechnicalValidation = {
  ok: boolean
  gpuName: string | null
  vramTotalGb: number | null
  driverVersion: string | null
  cudaVersion: string | null
  computeCapability: number | null
  pytorchVersion: string | null
  comfyuiVersion: string | null
  cudaAvailable: boolean | null
  issues: string[]
}

export type PodLtx23InventoryCacheEntry = {
  podId: string
  preset?: LtxPresetRuntimeId
  checkedAtIso: string
  gpuName: string | null
  vramTotalGb: number | null
  comfyuiVersion: string | null
  nodesOk: boolean
  missingClassTypes: string[]
  modelsPresentCount: number
  modelsRequiredCount: number
  allModelsReady: boolean
}

export type PodDiskSpaceReport = {
  status: 'sufficient' | 'insufficient' | 'not_exposed_by_comfy_http'
  freeBytes: number | null
  requiredMissingBytes: number
  safetyMarginBytes: number
  message: string
}

export type Ltx23ProvisioningResult = {
  ok: boolean
  preset?: LtxPresetRuntimeId
  failureCode?:
    | 'COMFY_UNREACHABLE'
    | 'INCOMPATIBLE_GPU_ENVIRONMENT'
    | 'MISSING_CUSTOM_NODES'
    | 'INSUFFICIENT_POD_DISK_SPACE'
    | 'UNVERIFIED_MODEL_SOURCE'
    | 'HF_TOKEN_REQUIRED_FOR_LTX25'
    | 'MANAGER_DOWNLOAD_UNAVAILABLE'
    | 'BUDGET_LIMIT_DURING_PROVISIONING'
    | 'DOWNLOAD_TIMEOUT'
  message: string
  inventory: ComfyPodInventoryResult
  diskSpace: PodDiskSpaceReport
  reusedModels: string[]
  downloadedModels: string[]
  corruptedModelsReplaced?: string[]
  missingModelsAfter: string[]
  missingClassTypes: string[]
  cudaProbe?: string | null
  bootstrapLogTail?: string | null
  runtimeValidation?: PodRuntimeTechnicalValidation
  downloadProgress?: RunpodDownloadProgressSnapshot | null
  installedDependencies?: string[]
  downloadDurationSec?: number | null
}

export type Ltx23ProvisionClient = Pick<
  ComfyClient,
  | 'systemStatsRaw'
  | 'listObjectInfoClassTypes'
  | 'listModelFolders'
  | 'listModels'
  | 'queueManagerModelInstall'
  | 'startManagerQueue'
> &
  Partial<Pick<ComfyClient, 'getOptionalJson' | 'getManagerQueueStatus'>>

const DISK_SAFETY_MARGIN_BYTES = 2 * 1024 ** 3 // 2 GiB

function formatGib(bytes: number): string {
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`
}

/** Tenta ler espaço em disco livre caso o Pod exponha via endpoint de stats ou ComfyUI-Manager. */
async function checkPodDiskSpace(
  client: Ltx23ProvisionClient,
  missingAssets: LtxVerifiedModelAsset[],
): Promise<PodDiskSpaceReport> {
  const requiredMissingBytes = missingAssets.reduce((sum, item) => sum + item.expectedSizeBytes, 0)
  if (requiredMissingBytes === 0) {
    return {
      status: 'sufficient',
      freeBytes: null,
      requiredMissingBytes: 0,
      safetyMarginBytes: 0,
      message: 'Nenhum download necessário — 100% dos modelos já instalados serão reutilizados.',
    }
  }

  let freeBytes: number | null = null
  if (client.getOptionalJson) {
    const candidateRoutes = ['/api/v2/manager/system_info', '/manager/system_info']
    for (const route of candidateRoutes) {
      try {
        const info = await client.getOptionalJson<Record<string, unknown>>(route, 6_000)
        const disk = (info?.disk ?? info?.storage ?? info) as Record<string, unknown> | undefined
        const rawFree =
          Number(disk?.free_bytes ?? disk?.freeBytes ?? disk?.available_bytes ?? disk?.free ?? NaN)
        if (Number.isFinite(rawFree) && rawFree > 0) {
          freeBytes = rawFree
          break
        }
      } catch {
        /* endpoint opcional ausente na maioria dos Pods */
      }
    }
  }

  if (freeBytes != null) {
    const needed = requiredMissingBytes + DISK_SAFETY_MARGIN_BYTES
    if (freeBytes < needed) {
      return {
        status: 'insufficient',
        freeBytes,
        requiredMissingBytes,
        safetyMarginBytes: DISK_SAFETY_MARGIN_BYTES,
        message: `Espaço em disco insuficiente no Pod: livre ${formatGib(freeBytes)}, necessário ${formatGib(needed)} (${formatGib(requiredMissingBytes)} de modelos + 2,00 GB de margem).`,
      }
    }
    return {
      status: 'sufficient',
      freeBytes,
      requiredMissingBytes,
      safetyMarginBytes: DISK_SAFETY_MARGIN_BYTES,
      message: `Espaço em disco confirmado: ${formatGib(freeBytes)} livres para ${formatGib(requiredMissingBytes)} de modelos ausentes.`,
    }
  }

  return {
    status: 'not_exposed_by_comfy_http',
    freeBytes: null,
    requiredMissingBytes,
    safetyMarginBytes: DISK_SAFETY_MARGIN_BYTES,
    message: `API HTTP do ComfyUI não expõe espaço livre em disco; download estimado de ${formatGib(requiredMissingBytes)} monitorado com watchdog financeiro.`,
  }
}

async function listPresentVerifiedModels(
  client: Pick<ComfyClient, 'listModels'>,
  requiredAssets: readonly LtxVerifiedModelAsset[],
): Promise<{ present: LtxVerifiedModelAsset[]; missing: LtxVerifiedModelAsset[] }> {
  const folders = [...new Set(requiredAssets.map((a) => a.folder))]
  const listedByFolder = new Map<string, string[]>()
  for (const folder of folders) {
    listedByFolder.set(folder, await client.listModels(folder))
  }
  const present: LtxVerifiedModelAsset[] = []
  const missing: LtxVerifiedModelAsset[] = []
  for (const asset of requiredAssets) {
    const listed = listedByFolder.get(asset.folder) ?? []
    const found = listed.some(
      (entry) =>
        entry === asset.filename ||
        entry.endsWith(`/${asset.filename}`) ||
        entry.endsWith(`\\${asset.filename}`),
    )
    if (found) present.push(asset)
    else missing.push(asset)
  }
  return { present, missing }
}

export type InspectAndProvisionLtxPodInput = {
  preset?: LtxPresetRuntimeId
  podId?: string | null
  /** ID do Network Volume compartilhado montado no Pod (quando aplicável): serializa downloads no mesmo storage. */
  networkVolumeId?: string | null
  baseUrl: string
  workflow: ComfyApiWorkflow
  client: Ltx23ProvisionClient
  hfToken?: string
  fetchFn?: typeof fetch
  pollIntervalMs?: number
  timeoutMs?: number
  bootstrapManagedByContainer?: boolean
  /** Permite instalar automaticamente dependências Python ausentes (ex.: av, soundfile, safetensors) em Pods sem storage. */
  allowAutoDependencyInstall?: boolean
  execInPod?: (command: string[], env?: Record<string, string>) => Promise<RunpodPodExecResult | null>
  checkBudgetOk?: () => { ok: boolean; message?: string }
  onPreparationPhase?: (phase: RunpodPreparationPhase, message: string) => void | Promise<void>
  onDownloadProgress?: (snapshot: RunpodDownloadProgressSnapshot) => void | Promise<void>
  onProgress?: (update: {
    stageLabel: string
    progressPercent: number
    presentCount: number
    totalRequired: number
    missingNames: string[]
  }) => void | Promise<void>
}

/** Deduplicação single-flight por Pod+preset: impede downloads duplicados na mesma sessão. */
const inFlightProvisionByPodKey = new Map<string, Promise<Ltx23ProvisioningResult>>()
/**
 * Serialização cooperativa por Network Volume + preset: quando múltiplos Pods montam o mesmo
 * storage simultaneamente e algum modelo precisa ser baixado/reparado, apenas um Pod escreve
 * no volume por vez; os demais aguardam e reutilizam os arquivos verificados sem colisão.
 */
const inFlightVolumeWriteLockByKey = new Map<string, Promise<void>>()

async function withSharedVolumeWriteLock<T>(
  networkVolumeId: string | null | undefined,
  preset: LtxPresetRuntimeId,
  fn: () => Promise<T>,
): Promise<T> {
  const cleanVol = String(networkVolumeId ?? '').trim()
  if (!cleanVol) return fn()
  const lockKey = `vol:${cleanVol.toLowerCase()}::${preset}`
  const prev = inFlightVolumeWriteLockByKey.get(lockKey) ?? Promise.resolve()
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const chained = prev.then(() => gate)
  inFlightVolumeWriteLockByKey.set(lockKey, chained)
  await prev
  try {
    return await fn()
  } finally {
    release()
    if (inFlightVolumeWriteLockByKey.get(lockKey) === chained) {
      inFlightVolumeWriteLockByKey.delete(lockKey)
    }
  }
}

function parseNvidiaSmiLine(line: string | null): {
  gpuName: string | null
  driverVersion: string | null
  memoryTotalGb: number | null
  computeCapability: number | null
} {
  if (!line) return { gpuName: null, driverVersion: null, memoryTotalGb: null, computeCapability: null }
  const parts = line.split(',').map((p) => p.trim())
  const gpuName = parts[0] || null
  const driverVersion = parts[1] || null
  const memRaw = parts[2] ?? ''
  const memMibMatch = memRaw.match(/([\d.]+)/)
  const memoryTotalGb = memMibMatch
    ? Number((Number(memMibMatch[1]) / (/gb|gib/i.test(memRaw) ? 1 : 1024)).toFixed(2))
    : null
  const ccVal = parts[3] ? Number(parts[3]) : NaN
  const computeCapability = Number.isFinite(ccVal) && ccVal > 0 ? ccVal : null
  return { gpuName, driverVersion, memoryTotalGb, computeCapability }
}

function parseTorchProbeLine(line: string | null): {
  pytorchVersion: string | null
  cudaVersion: string | null
  cudaAvailable: boolean | null
  computeCapability: number | null
  missingPythonDeps: string[]
} {
  if (!line) {
    return {
      pytorchVersion: null,
      cudaVersion: null,
      cudaAvailable: null,
      computeCapability: null,
      missingPythonDeps: [],
    }
  }
  const fields = Object.fromEntries(
    line
      .split(/\s+/)
      .map((tok) => tok.split('='))
      .filter((pair) => pair.length === 2),
  ) as Record<string, string>
  const ccNum = fields.cc ? Number(fields.cc) : NaN
  return {
    pytorchVersion: fields.torch && fields.torch !== 'none' ? fields.torch : null,
    cudaVersion: fields.cuda && fields.cuda !== 'none' ? fields.cuda : null,
    cudaAvailable:
      fields.avail === '1' || fields.avail === 'True'
        ? true
        : fields.avail === '0' || fields.avail === 'False'
          ? false
          : null,
    computeCapability: Number.isFinite(ccNum) && ccNum > 0 ? ccNum : null,
    missingPythonDeps:
      fields.miss && fields.miss !== 'none'
        ? fields.miss.split(',').map((s) => s.trim()).filter(Boolean)
        : [],
  }
}

function buildDownloadProgressSnapshot(params: {
  manifest: readonly LtxVerifiedModelAsset[]
  reusedSet: Set<string>
  presentSet: Set<string>
  fileSizesOnDisk: Map<string, { finalBytes: number; partBytes: number; headerValid: boolean | null }>
  active: boolean
  speedBytesPerSec: number | null
}): RunpodDownloadProgressSnapshot {
  const files: RunpodModelDownloadFileProgress[] = []
  let totalBytes = 0
  let downloadedBytes = 0
  let completedFiles = 0
  let reusedFiles = 0
  let currentFile: string | null = null

  for (const asset of params.manifest) {
    const expected = Math.max(1, asset.expectedSizeBytes)
    totalBytes += expected
    const disk = params.fileSizesOnDisk.get(asset.filename)
    const isReused = params.reusedSet.has(asset.filename)
    const isPresent = params.presentSet.has(asset.filename)

    if (isReused && isPresent) {
      reusedFiles += 1
      completedFiles += 1
      downloadedBytes += expected
      files.push({
        id: asset.id,
        filename: asset.filename,
        folder: asset.folder,
        status: 'reused',
        expectedBytes: expected,
        downloadedBytes: expected,
        percent: 100,
      })
    } else if (isPresent) {
      completedFiles += 1
      downloadedBytes += expected
      files.push({
        id: asset.id,
        filename: asset.filename,
        folder: asset.folder,
        status: 'verified',
        expectedBytes: expected,
        downloadedBytes: expected,
        percent: 100,
      })
    } else {
      const observedBytes = Math.min(expected, Math.max(disk?.finalBytes ?? 0, disk?.partBytes ?? 0))
      downloadedBytes += observedBytes
      const pct = Math.min(99, Math.round((observedBytes / expected) * 100))
      const isDownloading = params.active && (observedBytes > 0 || currentFile == null)
      if (isDownloading && !currentFile) currentFile = asset.filename
      files.push({
        id: asset.id,
        filename: asset.filename,
        folder: asset.folder,
        status: isDownloading ? (pct >= 99 ? 'verifying' : 'downloading') : 'pending',
        expectedBytes: expected,
        downloadedBytes: observedBytes,
        percent: pct,
      })
    }
  }

  const percent = totalBytes > 0 ? Math.min(100, Math.round((downloadedBytes / totalBytes) * 100)) : 100
  const remainingBytes = Math.max(0, totalBytes - downloadedBytes)
  const etaSeconds =
    params.active && params.speedBytesPerSec != null && params.speedBytesPerSec > 0 && remainingBytes > 0
      ? Math.ceil(remainingBytes / params.speedBytesPerSec)
      : null

  return {
    active: params.active,
    totalFiles: params.manifest.length,
    completedFiles,
    reusedFiles,
    downloadedBytes,
    totalBytes,
    percent,
    speedBytesPerSec: params.speedBytesPerSec,
    etaSeconds,
    currentFile,
    files,
  }
}

/**
 * Inspeciona completamente o Pod ComfyUI para o workflow LTX-2.3 selecionado (`ltx-2.3-hq-a` ou `ltx-2.3`):
 * valida CUDA, driver, arquitetura, VRAM real e nós nativos; verifica integridade de modelos já montados
 * (Network Volume ou sessão aquecida); instala dependências ausentes quando aplicável; baixa apenas os
 * modelos ausentes/corrompidos de fontes oficiais verificadas (`Lightricks/*` / `Comfy-Org/*`) sem
 * duplicação na mesma sessão e publicando progresso real em bytes.
 */
export async function inspectAndProvisionLtxPod(
  input: InspectAndProvisionLtxPodInput,
): Promise<Ltx23ProvisioningResult> {
  const preset: LtxPresetRuntimeId = input.preset ?? 'ltx-2.3-hq-a'
  const dedupeKey = `${(input.podId || input.baseUrl).trim().toLowerCase()}::${preset}`
  const existingInFlight = inFlightProvisionByPodKey.get(dedupeKey)
  if (existingInFlight) {
    return existingInFlight
  }

  const run = (
    input.networkVolumeId
      ? withSharedVolumeWriteLock(input.networkVolumeId, preset, () => runInspectAndProvisionLtxPod(input, preset))
      : runInspectAndProvisionLtxPod(input, preset)
  ).finally(() => {
    if (inFlightProvisionByPodKey.get(dedupeKey) === run) {
      inFlightProvisionByPodKey.delete(dedupeKey)
    }
  })
  inFlightProvisionByPodKey.set(dedupeKey, run)
  return run
}

async function runInspectAndProvisionLtxPod(
  input: InspectAndProvisionLtxPodInput,
  preset: LtxPresetRuntimeId,
): Promise<Ltx23ProvisioningResult> {
  const presetLabel = preset.toUpperCase()
  const manifest = getVerifiedLtxModelManifest(preset)
  const minVramGb = getWorkflowMinimumVramGb(preset)
  const podTag = (input.podId ?? '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 12)
  const bootstrapLogPath =
    input.networkVolumeId && podTag
      ? `/tmp/atlas-ltx23-bootstrap-${podTag}.log`
      : LTX_2_3_BOOTSTRAP_LOG_PATH

  await input.onPreparationPhase?.(
    'validating_environment',
    `Validando CUDA, drivers, arquitetura da GPU, VRAM (≥ ${minVramGb} GB) e ambiente ComfyUI…`,
  )

  let inventory = await inspectComfyPodReadOnly(input.baseUrl, input.workflow, {
    createClient: () => input.client,
  })

  // Sondagem real de CUDA/driver/compute_cap/PyTorch + espaço livre em /workspace + tamanho real dos arquivos/partes + log
  let cudaProbe: string | null = null
  let torchProbeLine: string | null = null
  let execFreeBytes: number | null = null
  let bootstrapLogTail: string | null = null
  let partialDownloadSummary: string | null = null
  const fileSizesOnDisk = new Map<string, { finalBytes: number; partBytes: number; headerValid: boolean | null }>()
  const probeFilesArg = manifest.map((m) => `${m.folder}/${m.filename}`).join(' ')

  const probeContainerRuntime = async (includeHeaderCheck = false) => {
    if (!input.execInPod) return
    try {
      const headerCheckSnippet = includeHeaderCheck
        ? `; python3 -c "import os,struct,sys; root=sys.argv[1]; files=sys.argv[2:]; [print('HDR:'+os.path.basename(f)+'='+('OK' if (os.path.exists(root+'/'+f) and os.stat(root+'/'+f).st_size>=16 and (lambda fp: (lambda n: 2<=n<100000000 and fp.read(1)==b'{')(struct.unpack('<Q',fp.read(8))[0]))(open(root+'/'+f,'rb'))) else ('ABSENT' if not os.path.exists(root+'/'+f) else 'BAD'))) for f in files]" "$M" ${probeFilesArg} 2>/dev/null || true`
        : ''
      const res = await input.execInPod([
        'sh',
        '-c',
        `echo "CUDA:$(nvidia-smi --query-gpu=name,driver_version,memory.total,compute_cap --format=csv,noheader 2>/dev/null | head -n 1)"; ` +
          `echo "TORCH:$(python3 -c "import importlib.util,torch; cc=torch.cuda.get_device_capability(0) if torch.cuda.is_available() else None; miss=[m for m in ['av','soundfile','safetensors','einops'] if importlib.util.find_spec(m) is None]; c=torch.version.cuda or 'none'; cs=(str(cc[0])+'.'+str(cc[1])) if cc else 'none'; ms=','.join(miss) if miss else 'none'; print('torch='+str(torch.__version__)+' cuda='+str(c)+' avail='+('1' if torch.cuda.is_available() else '0')+' cc='+cs+' miss='+ms)" 2>/dev/null || true)"; ` +
          `echo "DF:$(df -B1 /workspace 2>/dev/null | tail -n 1 | awk '{print $4}')"; ` +
          `M=""; for d in /workspace/runpod-slim/ComfyUI/models /workspace/ComfyUI/models /ComfyUI/models /opt/ComfyUI/models; do [ -d "$d" ] && M="$d" && break; done; ` +
          `if [ -n "$M" ]; then for rel in ${probeFilesArg}; do f="$M/$rel"; b=$(basename "$rel"); sz=$(stat -c%s "$f" 2>/dev/null || echo 0); psz=$(stat -c%s "$f.part" 2>/dev/null || echo 0); echo "FSZ:$b=$sz:$psz"; done${headerCheckSnippet}; fi; ` +
          `echo "PARTS:$(ls -lh /workspace/runpod-slim/ComfyUI/models/*/*.part /workspace/ComfyUI/models/*/*.part 2>/dev/null | awk '{print $9"="$5}' | tr '\\n' ' ')"; ` +
          `echo "LOG_START"; tail -n 15 ${bootstrapLogPath} ${LTX_2_3_BOOTSTRAP_LOG_PATH} 2>/dev/null || true`,
      ])
      const out = String(res?.stdout ?? '')
      const cudaLine = out.match(/^CUDA:(.*)$/m)?.[1]?.trim()
      if (cudaLine) cudaProbe = cudaLine
      const torchLine = out.match(/^TORCH:(.*)$/m)?.[1]?.trim()
      if (torchLine) torchProbeLine = torchLine
      const dfLine = out.match(/^DF:(\d+)/m)?.[1]
      if (dfLine && Number.isFinite(Number(dfLine))) execFreeBytes = Number(dfLine)

      const headerValidity = new Map<string, boolean>()
      for (const m of out.matchAll(/^HDR:([^=\r\n]+)=(OK|BAD|ABSENT)$/gm)) {
        if (m[2] === 'OK') headerValidity.set(m[1]!, true)
        else if (m[2] === 'BAD') headerValidity.set(m[1]!, false)
      }
      for (const m of out.matchAll(/^FSZ:([^=\r\n]+)=(\d+):(\d+)$/gm)) {
        const fname = m[1]!
        const finalBytes = Number(m[2]) || 0
        const partBytes = Number(m[3]) || 0
        const prev = fileSizesOnDisk.get(fname)
        fileSizesOnDisk.set(fname, {
          finalBytes,
          partBytes,
          headerValid: headerValidity.has(fname) ? headerValidity.get(fname)! : (prev?.headerValid ?? null),
        })
      }

      const partsLine = out.match(/^PARTS:(.*)$/m)?.[1]?.trim()
      partialDownloadSummary = partsLine
        ? partsLine
            .split(/\s+/)
            .filter(Boolean)
            .map((tok) => {
              const [p, sz] = tok.split('=')
              const base = (p ?? '').split('/').pop()?.replace(/\.part$/, '') ?? ''
              return base && sz ? `${base.slice(0, 26)}:${sz}` : ''
            })
            .filter(Boolean)
            .join(', ')
        : null
      const logIdx = out.indexOf('LOG_START')
      if (logIdx >= 0) bootstrapLogTail = out.slice(logIdx + 9).trim()
    } catch {
      /* execPod opcional — fallback gracioso via HTTP ComfyUI */
    }
  }
  await probeContainerRuntime(true)

  if (!inventory.accessible) {
    return {
      ok: false,
      preset,
      failureCode: 'COMFY_UNREACHABLE',
      message: `ComfyUI inacessível durante inspeção em ${input.baseUrl}.`,
      inventory,
      diskSpace: {
        status: 'not_exposed_by_comfy_http',
        freeBytes: null,
        requiredMissingBytes: 0,
        safetyMarginBytes: DISK_SAFETY_MARGIN_BYTES,
        message: 'Inspeção de disco não executada (ComfyUI inacessível).',
      },
      reusedModels: [],
      downloadedModels: [],
      missingModelsAfter: [],
      missingClassTypes: [],
    }
  }

  // 0. Validação técnica em runtime: CUDA, driver, arquitetura, compute capability e VRAM física real
  const smi = parseNvidiaSmiLine(cudaProbe)
  const torchInfo = parseTorchProbeLine(torchProbeLine)
  const runtimeGpuName = inventory.system.gpuName ?? smi.gpuName
  const runtimeVramGb = inventory.system.vramTotalGb ?? smi.memoryTotalGb
  const runtimeCc = torchInfo.computeCapability ?? smi.computeCapability
  const runtimeIssues: string[] = []

  if (torchInfo.cudaAvailable === false) {
    runtimeIssues.push('PyTorch reportou torch.cuda.is_available() == False neste Pod.')
  }
  if (runtimeCc != null && runtimeCc < 8.0) {
    runtimeIssues.push(`Compute capability CUDA ${runtimeCc.toFixed(1)} abaixo do mínimo 8.0 exigido pelo LTX-2.3 FP8/BF16.`)
  }
  // 32 GB nominais equivalem a ~31.3–31.8 GiB reais; margem de 0.93 rejeita rigorosamente 24 GB (~23.6 GiB) para HQ-A
  if (runtimeVramGb != null && runtimeVramGb < minVramGb * 0.93) {
    runtimeIssues.push(
      `VRAM física detectada (${runtimeVramGb.toFixed(1)} GB) abaixo do mínimo obrigatório de ${minVramGb} GB para ${presetLabel} (qualidade não será rebaixada).`,
    )
  }
  if (runtimeGpuName) {
    const hw = resolveGpuHardwareProfile(runtimeGpuName, runtimeGpuName, runtimeVramGb)
    const tech = assessGpuTechnicalEligibility(hw, {
      workflowPreset: preset,
      minVramGb: runtimeVramGb != null ? Math.floor(minVramGb * 0.93) : minVramGb,
    })
    if (!tech.eligible && tech.reason) {
      runtimeIssues.push(tech.reason)
    }
  }

  const runtimeValidation: PodRuntimeTechnicalValidation = {
    ok: runtimeIssues.length === 0,
    gpuName: runtimeGpuName,
    vramTotalGb: runtimeVramGb,
    driverVersion: smi.driverVersion,
    cudaVersion: torchInfo.cudaVersion,
    computeCapability: runtimeCc,
    pytorchVersion: torchInfo.pytorchVersion ?? inventory.system.pytorchVersion,
    comfyuiVersion: inventory.system.comfyuiVersion,
    cudaAvailable: torchInfo.cudaAvailable,
    issues: runtimeIssues,
  }

  if (!runtimeValidation.ok) {
    return {
      ok: false,
      preset,
      failureCode: 'INCOMPATIBLE_GPU_ENVIRONMENT',
      message: `Ambiente GPU/CUDA incompatível com ${presetLabel}: ${runtimeIssues.join(' ')}`,
      inventory,
      diskSpace: {
        status: 'not_exposed_by_comfy_http',
        freeBytes: execFreeBytes,
        requiredMissingBytes: 0,
        safetyMarginBytes: DISK_SAFETY_MARGIN_BYTES,
        message: 'Provisionamento abortado na validação técnica de GPU/CUDA/VRAM.',
      },
      reusedModels: [],
      downloadedModels: [],
      missingModelsAfter: [],
      missingClassTypes: inventory.classTypes.requiredMissing,
      cudaProbe,
      bootstrapLogTail,
      runtimeValidation,
    }
  }

  // 0b. Instalação automática de dependências Python ausentes (ex.: av, soundfile, safetensors, einops) em Pods sem storage
  const installedDependencies: string[] = []
  if (input.allowAutoDependencyInstall && input.execInPod && torchInfo.missingPythonDeps.length > 0) {
    const safePackages = torchInfo.missingPythonDeps.filter((pkg) => /^[a-zA-Z0-9_-]+$/.test(pkg))
    if (safePackages.length > 0) {
      await input.onPreparationPhase?.(
        'installing_dependencies',
        `Instalando dependências Python ausentes (${safePackages.join(', ')})…`,
      )
      const pipRes = await input
        .execInPod([
          'sh',
          '-c',
          `python3 -m pip install --no-input --quiet ${safePackages.join(' ')} && echo DEPS_OK`,
        ])
        .catch(() => null)
      if (pipRes && (pipRes.exitCode === 0 || String(pipRes.stdout ?? '').includes('DEPS_OK'))) {
        installedDependencies.push(...safePackages)
      }
    }
  }

  // 1. Verifica todos os nós exigidos pelo workflow (sem instalar código de fonte não verificada e sem fallback de qualidade)
  let missingClassTypes = inventory.classTypes.requiredMissing
  if (missingClassTypes.length > 0 && input.allowAutoDependencyInstall && input.execInPod) {
    // Revalida /object_info após eventual instalação de dependências Python (alguns nós falham ao importar sem `av`/`soundfile`)
    if (installedDependencies.length > 0) {
      inventory = await inspectComfyPodReadOnly(input.baseUrl, input.workflow, {
        createClient: () => input.client,
      })
      missingClassTypes = inventory.classTypes.requiredMissing
    }
  }
  if (missingClassTypes.length > 0) {
    return {
      ok: false,
      preset,
      failureCode: 'MISSING_CUSTOM_NODES',
      message: `Nós obrigatórios do ${presetLabel} ausentes neste ComfyUI (${inventory.system.comfyuiVersion ?? 'versão n/d'}): ${missingClassTypes.join(', ')}. O ${presetLabel} requer ComfyUI 0.44.0+ com nós nativos LTX-2.3.`,
      inventory,
      diskSpace: {
        status: 'not_exposed_by_comfy_http',
        freeBytes: execFreeBytes,
        requiredMissingBytes: 0,
        safetyMarginBytes: DISK_SAFETY_MARGIN_BYTES,
        message: `Provisionamento ${presetLabel} interrompido por nós ausentes no workflow.`,
      },
      reusedModels: inventory.models.filter((m) => m.present === true).map((m) => m.expectedFileName),
      downloadedModels: [],
      missingModelsAfter: inventory.models.filter((m) => m.present !== true).map((m) => m.expectedFileName),
      missingClassTypes,
      cudaProbe,
      bootstrapLogTail,
      runtimeValidation,
      installedDependencies,
    }
  }

  // 2. Verifica todos os modelos referenciados no workflow + TODOS os modelos oficiais do manifesto
  // do preset ativo, incluindo verificação de integridade (tamanho >= 99% e cabeçalho safetensors quando
  // execInPod está disponível — garante integridade de volumes montados antes de reutilizar).
  const missingNonVerified: string[] = []
  const missingVerifiedAssets: LtxVerifiedModelAsset[] = []
  const reusedModels: string[] = []
  const corruptedModelsReplaced: string[] = []

  const isAssetIntegrityIntactOnDisk = (asset: LtxVerifiedModelAsset): boolean => {
    const disk = fileSizesOnDisk.get(asset.filename)
    if (!disk) return true // sem execInPod -> confia na listagem HTTP do ComfyUI
    const minValidBytes = Math.floor(asset.expectedSizeBytes * 0.99)
    if (disk.finalBytes < minValidBytes) return false
    if (disk.headerValid === false) return false
    return true
  }

  for (const row of inventory.models) {
    const verified = findVerifiedLtxAssetByFilename(row.expectedFileName, preset)
    if (row.present === true) {
      if (verified && !isAssetIntegrityIntactOnDisk(verified)) {
        if (!corruptedModelsReplaced.includes(verified.filename)) corruptedModelsReplaced.push(verified.filename)
        if (!missingVerifiedAssets.some((a) => a.filename === verified.filename)) {
          missingVerifiedAssets.push(verified)
        }
        continue
      }
      if (!reusedModels.includes(row.expectedFileName)) reusedModels.push(row.expectedFileName)
      continue
    }
    if (!verified || !isVerifiedLtxModelUrl(verified.url)) {
      missingNonVerified.push(row.expectedFileName)
    } else if (!missingVerifiedAssets.some((a) => a.filename === verified.filename)) {
      missingVerifiedAssets.push(verified)
    }
  }

  const manifestPresence = await listPresentVerifiedModels(input.client, manifest)
  for (const presentAsset of manifestPresence.present) {
    if (!isAssetIntegrityIntactOnDisk(presentAsset)) {
      if (!corruptedModelsReplaced.includes(presentAsset.filename)) {
        corruptedModelsReplaced.push(presentAsset.filename)
      }
      if (!missingVerifiedAssets.some((a) => a.filename === presentAsset.filename)) {
        missingVerifiedAssets.push(presentAsset)
      }
      continue
    }
    if (!reusedModels.includes(presentAsset.filename)) {
      reusedModels.push(presentAsset.filename)
    }
  }
  for (const missingAsset of manifestPresence.missing) {
    if (!isVerifiedLtxModelUrl(missingAsset.url)) {
      if (!missingNonVerified.includes(missingAsset.filename)) {
        missingNonVerified.push(missingAsset.filename)
      }
    } else if (!missingVerifiedAssets.some((a) => a.filename === missingAsset.filename)) {
      missingVerifiedAssets.push(missingAsset)
    }
  }

  if (missingNonVerified.length > 0) {
    return {
      ok: false,
      preset,
      failureCode: 'UNVERIFIED_MODEL_SOURCE',
      message: `Modelo(s) ausente(s) sem fonte oficial verificada no manifesto ${presetLabel}: ${missingNonVerified.join(', ')}.`,
      inventory,
      diskSpace: {
        status: 'not_exposed_by_comfy_http',
        freeBytes: execFreeBytes,
        requiredMissingBytes: 0,
        safetyMarginBytes: DISK_SAFETY_MARGIN_BYTES,
        message: 'Bloqueado por política de fontes verificadas.',
      },
      reusedModels,
      downloadedModels: [],
      corruptedModelsReplaced,
      missingModelsAfter: [...missingNonVerified, ...missingVerifiedAssets.map((m) => m.filename)],
      missingClassTypes: [],
      cudaProbe,
      bootstrapLogTail,
      runtimeValidation,
      installedDependencies,
    }
  }

  const reusedSet = new Set(reusedModels)

  // 3. Reutilização total quando todos os modelos já existem e tiveram integridade verificada
  if (missingVerifiedAssets.length === 0) {
    const diskSpace = await checkPodDiskSpace(input.client, [])
    const readyDlProgress = buildDownloadProgressSnapshot({
      manifest,
      reusedSet,
      presentSet: new Set(manifest.map((m) => m.filename)),
      fileSizesOnDisk,
      active: false,
      speedBytesPerSec: null,
    })
    await input.onDownloadProgress?.(readyDlProgress)
    await input.onPreparationPhase?.(
      'ready',
      `Pod pronto: ${reusedModels.length}/${manifest.length} modelos ${presetLabel} íntegros e reutilizados sem novo download.`,
    )
    await input.onProgress?.({
      stageLabel: `Pod pronto: ${reusedModels.length}/${inventory.models.length} modelos ${presetLabel} e todos os nós verificados`,
      progressPercent: 34,
      presentCount: reusedModels.length,
      totalRequired: inventory.models.length,
      missingNames: [],
    })
    return {
      ok: true,
      preset,
      message: `Todos os ${reusedModels.length} modelos ${presetLabel} e nós do workflow já estão instalados, validados e serão reutilizados.`,
      inventory,
      diskSpace,
      reusedModels,
      downloadedModels: [],
      corruptedModelsReplaced: [],
      missingModelsAfter: [],
      missingClassTypes: [],
      cudaProbe,
      bootstrapLogTail,
      runtimeValidation,
      downloadProgress: readyDlProgress,
      installedDependencies,
      downloadDurationSec: 0,
    }
  }

  // 3b. Para modelos gated (Lightricks/LTX-2.5), exige HF_TOKEN cadastrado ANTES de tentar download
  const hfToken = (input.hfToken ?? '').trim()
  if (!hfToken && missingVerifiedAssets.some((m) => m.gated)) {
    return {
      ok: false,
      preset,
      failureCode: 'HF_TOKEN_REQUIRED_FOR_LTX25',
      message: `Faltam ${missingVerifiedAssets.length} modelo(s) ${presetLabel} gated (Lightricks/LTX-2.5) e nenhum HF_TOKEN está cadastrado nas Configurações do ComfyUI.`,
      inventory,
      diskSpace: await checkPodDiskSpace(input.client, missingVerifiedAssets),
      reusedModels,
      downloadedModels: [],
      missingModelsAfter: missingVerifiedAssets.map((m) => m.filename),
      missingClassTypes: [],
      cudaProbe,
      bootstrapLogTail,
    }
  }

  // 4. Verifica espaço em disco antes de iniciar downloads (combinando execInPod real + HTTP)
  let diskSpace = await checkPodDiskSpace(input.client, missingVerifiedAssets)
  if (diskSpace.freeBytes == null && execFreeBytes != null && !input.bootstrapManagedByContainer) {
    const needed = diskSpace.requiredMissingBytes + DISK_SAFETY_MARGIN_BYTES
    diskSpace =
      execFreeBytes < needed
        ? {
            ...diskSpace,
            status: 'insufficient',
            freeBytes: execFreeBytes,
            message: `Espaço em disco insuficiente em /workspace: livre ${formatGib(execFreeBytes)}, necessário ${formatGib(needed)}.`,
          }
        : {
            ...diskSpace,
            status: 'sufficient',
            freeBytes: execFreeBytes,
            message: `Espaço em disco verificado em /workspace: ${formatGib(execFreeBytes)} livres para ${formatGib(diskSpace.requiredMissingBytes)} ausentes.`,
          }
  } else if (execFreeBytes != null && input.bootstrapManagedByContainer) {
    diskSpace = {
      ...diskSpace,
      status: 'sufficient',
      freeBytes: execFreeBytes,
      message: `Bootstrap ativo em /workspace (${formatGib(execFreeBytes)} livres no momento).`,
    }
  }
  if (diskSpace.status === 'insufficient') {
    return {
      ok: false,
      preset,
      failureCode: 'INSUFFICIENT_POD_DISK_SPACE',
      message: diskSpace.message,
      inventory,
      diskSpace,
      reusedModels,
      downloadedModels: [],
      missingModelsAfter: missingVerifiedAssets.map((m) => m.filename),
      missingClassTypes: [],
      cudaProbe,
      bootstrapLogTail,
    }
  }

  const budgetBefore = input.checkBudgetOk?.()
  if (budgetBefore && !budgetBefore.ok) {
    return {
      ok: false,
      preset,
      failureCode: 'BUDGET_LIMIT_DURING_PROVISIONING',
      message: budgetBefore.message || 'Orçamento RunPod insuficiente para baixar os modelos ausentes.',
      inventory,
      diskSpace,
      reusedModels,
      downloadedModels: [],
      missingModelsAfter: missingVerifiedAssets.map((m) => m.filename),
      missingClassTypes: [],
      cudaProbe,
      bootstrapLogTail,
    }
  }

  // 5. Prioriza download verificado via RunPod execInPod (2 fluxos paralelos + trava contra duplicidade + checagem de integridade),
  // mantendo ComfyUI-Manager 4.2+ como fallback quando execInPod não estiver disponível.
  const totalRequired = manifest.length
  const fetchFn = input.fetchFn ?? fetch
  const downloadStartedAtMs = Date.now()
  let lastSpeedSampleAtMs = downloadStartedAtMs
  let lastSpeedSampleBytes = 0
  let measuredSpeedBytesPerSec: number | null = null

  const initialDlProgress = buildDownloadProgressSnapshot({
    manifest,
    reusedSet,
    presentSet: reusedSet,
    fileSizesOnDisk,
    active: true,
    speedBytesPerSec: null,
  })
  lastSpeedSampleBytes = initialDlProgress.downloadedBytes
  await input.onPreparationPhase?.(
    'downloading_models',
    `Baixando ${missingVerifiedAssets.length} modelo(s) ${presetLabel} verificados (${reusedModels.length}/${totalRequired} já reutilizados)…`,
  )
  await input.onDownloadProgress?.(initialDlProgress)

  let bootstrapActive =
    Boolean(input.bootstrapManagedByContainer) &&
    Boolean(bootstrapLogTail && /BOOTSTRAP_START|EXEC_DOWNLOAD_START/i.test(bootstrapLogTail)) &&
    !(bootstrapLogTail && /BOOTSTRAP_FAILED/i.test(bootstrapLogTail))

  if (!bootstrapActive && input.execInPod) {
    try {
      const dlScript = buildLtx23ExecDownloadCommand(missingVerifiedAssets, {
        sharedVolumeLock: Boolean(input.networkVolumeId),
        podId: input.podId,
      })
      const dlScriptB64 = Buffer.from(dlScript, 'utf8').toString('base64')
      const dlScriptFile = '/tmp/atlas_ltx_dl.sh'
      const launchCmd =
        `printf '%s' '${dlScriptB64}' | base64 -d > ${dlScriptFile} && ` +
        `if command -v setsid >/dev/null 2>&1; then setsid bash ${dlScriptFile} >/dev/null 2>&1 </dev/null & ` +
        `else nohup bash ${dlScriptFile} >/dev/null 2>&1 </dev/null & fi; echo STARTED`
      for (let attempt = 1; attempt <= 2; attempt += 1) {
        const launchRes = await input.execInPod(
          ['bash', '-c', launchCmd],
          hfToken ? { HF_TOKEN: hfToken } : undefined,
        )
        if (launchRes && (launchRes.exitCode === 0 || String(launchRes.stdout ?? '').includes('STARTED'))) {
          bootstrapActive = true
          await input.onProgress?.({
            stageLabel: `Baixando ${missingVerifiedAssets.length} modelo(s) ${presetLabel} verificados em paralelo via RunPod (${reusedModels.length}/${totalRequired} reutilizados)`,
            progressPercent: 28,
            presentCount: reusedModels.length,
            totalRequired,
            missingNames: missingVerifiedAssets.map((m) => m.filename),
          })
          break
        }
        if (attempt === 1) {
          await new Promise((r) => setTimeout(r, 1_500))
        }
      }
    } catch {
      /* fallback para ComfyUI-Manager abaixo */
    }
  }

  if (!bootstrapActive) {
    await input.onProgress?.({
      stageLabel: `Provisionando ${missingVerifiedAssets.length} modelo(s) ${presetLabel} verificados (${reusedModels.length}/${totalRequired} reutilizados)`,
      progressPercent: 28,
      presentCount: reusedModels.length,
      totalRequired,
      missingNames: missingVerifiedAssets.map((m) => m.filename),
    })

    try {
      for (const asset of missingVerifiedAssets) {
        // Modelos gated (Lightricks/LTX-2.5) exigem URL assinada gerada com HF_TOKEN sem expor credenciais;
        // modelos públicos (Comfy-Org/*) usam diretamente https://huggingface.co/... para streaming no Manager 4.2+.
        const downloadUrl =
          asset.gated && hfToken
            ? await resolveHuggingFaceSignedUrl(asset.url, hfToken, fetchFn)
            : asset.url
        await input.client.queueManagerModelInstall({
          name: asset.name,
          type: asset.folder,
          base: presetLabel,
          save_path: asset.folder,
          description: `${presetLabel} official verified model (${asset.verifiedSource})`,
          reference: `https://huggingface.co/${asset.hfRepo}`,
          filename: asset.filename,
          url: downloadUrl,
        })
      }
      await input.client.startManagerQueue()
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      return {
        ok: false,
        preset,
        failureCode: 'MANAGER_DOWNLOAD_UNAVAILABLE',
        message: `Não foi possível baixar automaticamente os modelos ${presetLabel} ausentes neste Pod (${msg}).`,
        inventory,
        diskSpace,
        reusedModels,
        downloadedModels: [],
        missingModelsAfter: missingVerifiedAssets.map((m) => m.filename),
        missingClassTypes: [],
        cudaProbe,
        bootstrapLogTail,
      }
    }
  }

  // 6. Aguarda conclusão dos downloads monitorando modelos presentes + integridade + orçamento cumulativo
  const pollMs = input.pollIntervalMs ?? 5_000
  const deadline =
    input.timeoutMs != null && Number.isFinite(input.timeoutMs) && input.timeoutMs > 0
      ? Date.now() + input.timeoutMs
      : Number.POSITIVE_INFINITY
  let consecutiveErrors = 0
  let consecutiveIdleWithMissing = 0
  let pollCount = 0
  let lastMissing = missingVerifiedAssets

  while (Date.now() <= deadline) {
    await new Promise((r) => setTimeout(r, pollMs))
    pollCount += 1
    const budgetCheck = input.checkBudgetOk?.()
    if (budgetCheck && !budgetCheck.ok) {
      return {
        ok: false,
        preset,
        failureCode: 'BUDGET_LIMIT_DURING_PROVISIONING',
        message: budgetCheck.message || `Teto financeiro RunPod atingido durante download dos modelos ${presetLabel}.`,
        inventory,
        diskSpace,
        reusedModels,
        downloadedModels: missingVerifiedAssets
          .filter((m) => !lastMissing.some((l) => l.filename === m.filename))
          .map((m) => m.filename),
        missingModelsAfter: lastMissing.map((m) => m.filename),
        missingClassTypes: [],
        cudaProbe,
        bootstrapLogTail,
      }
    }

    if (bootstrapActive && (pollCount === 1 || pollCount % 2 === 0)) {
      await probeContainerRuntime(corruptedModelsReplaced.length > 0)
      const currentLogTail = bootstrapLogTail as string | null
      if (currentLogTail && /BOOTSTRAP_FAILED/i.test(currentLogTail)) {
        return {
          ok: false,
          preset,
          failureCode: 'MANAGER_DOWNLOAD_UNAVAILABLE',
          message: `Bootstrap ${presetLabel} reportou falha no container: ${currentLogTail.slice(-300)}`,
          inventory,
          diskSpace,
          reusedModels,
          downloadedModels: [],
          corruptedModelsReplaced,
          missingModelsAfter: lastMissing.map((m) => m.filename),
          missingClassTypes: [],
          cudaProbe,
          bootstrapLogTail: currentLogTail,
          runtimeValidation,
          installedDependencies,
        }
      }
    }

    try {
      const state = await listPresentVerifiedModels(input.client, manifest)
      const managerQueue = !bootstrapActive ? await input.client.getManagerQueueStatus?.().catch(() => null) : null
      const managerStillDownloading = Boolean(
        managerQueue && (managerQueue.isProcessing || managerQueue.inProgressCount > 0 || managerQueue.totalCount > 0),
      )
      consecutiveErrors = 0
      // Se um arquivo estava listado como corrompido, só considera pronto após integridade/tamanho confirmados
      const presentFilenames = new Set(
        state.present
          .filter((a) => !corruptedModelsReplaced.includes(a.filename) || isAssetIntegrityIntactOnDisk(a))
          .map((a) => a.filename),
      )
      const effectiveMissing = manifest.filter((a) => !presentFilenames.has(a.filename))
      lastMissing = effectiveMissing

      const nowMs = Date.now()
      const currentDlSnap = buildDownloadProgressSnapshot({
        manifest,
        reusedSet,
        presentSet: presentFilenames,
        fileSizesOnDisk,
        active: effectiveMissing.length > 0 || managerStillDownloading,
        speedBytesPerSec: measuredSpeedBytesPerSec,
      })
      const elapsedSec = (nowMs - lastSpeedSampleAtMs) / 1000
      if (elapsedSec >= 1) {
        const deltaBytes = currentDlSnap.downloadedBytes - lastSpeedSampleBytes
        if (deltaBytes > 0) {
          measuredSpeedBytesPerSec = Math.round(deltaBytes / elapsedSec)
        }
        lastSpeedSampleAtMs = nowMs
        lastSpeedSampleBytes = currentDlSnap.downloadedBytes
      }
      const dlSnapWithSpeed = buildDownloadProgressSnapshot({
        manifest,
        reusedSet,
        presentSet: presentFilenames,
        fileSizesOnDisk,
        active: effectiveMissing.length > 0 || managerStillDownloading,
        speedBytesPerSec: measuredSpeedBytesPerSec,
      })
      await input.onDownloadProgress?.(dlSnapWithSpeed)

      const pct = Math.min(34, 28 + Math.round((dlSnapWithSpeed.percent / 100) * 6))
      const partInfo = partialDownloadSummary ? ` · em curso: ${partialDownloadSummary}` : ''
      const queueInfo = managerQueue
        ? ` · fila Manager ${managerQueue.doneCount}/${Math.max(managerQueue.totalCount, missingVerifiedAssets.length)}${managerStillDownloading ? ' (gravando em disco)' : ''}`
        : ''
      await input.onProgress?.({
        stageLabel: `Baixando modelos ${presetLabel} verificados (${presentFilenames.size}/${totalRequired} prontos · ${dlSnapWithSpeed.percent}%${effectiveMissing.length > 0 ? ` · falta ${effectiveMissing[0]!.filename}` : ''}${queueInfo}${partInfo})`,
        progressPercent: pct,
        presentCount: presentFilenames.size,
        totalRequired,
        missingNames: effectiveMissing.map((m) => m.filename),
      })
      if (effectiveMissing.length === 0 && !managerStillDownloading) {
        if (bootstrapActive) await probeContainerRuntime(true)
        const finalDlSnap = buildDownloadProgressSnapshot({
          manifest,
          reusedSet,
          presentSet: new Set(manifest.map((m) => m.filename)),
          fileSizesOnDisk,
          active: false,
          speedBytesPerSec: null,
        })
        const downloadDurationSec = Number(((Date.now() - downloadStartedAtMs) / 1000).toFixed(1))
        await input.onDownloadProgress?.(finalDlSnap)
        await input.onPreparationPhase?.(
          'ready',
          `Ambiente ComfyUI validado: ${reusedModels.length} reutilizado(s) + ${missingVerifiedAssets.length} modelo(s) baixado(s) e verificados.`,
        )
        return {
          ok: true,
          preset,
          message: `Provisionamento ${presetLabel} concluído: ${reusedModels.length} reutilizado(s) + ${missingVerifiedAssets.length} baixado(s) e validados de fontes oficiais.`,
          inventory: {
            ...inventory,
            models: inventory.models.map((m) => ({ ...m, present: true })),
          },
          diskSpace,
          reusedModels,
          downloadedModels: missingVerifiedAssets.map((m) => m.filename),
          corruptedModelsReplaced,
          missingModelsAfter: [],
          missingClassTypes: [],
          cudaProbe,
          bootstrapLogTail,
          runtimeValidation,
          downloadProgress: finalDlSnap,
          installedDependencies,
          downloadDurationSec,
        }
      }
      // Fail-fast: se a fila do ComfyUI-Manager já terminou/ociosa por 4 sondagens seguidas mas ainda
      // faltam arquivos obrigatórios, aborta imediatamente para não desperdiçar GPU aguardando fila vazia.
      if (!bootstrapActive && managerQueue && !managerStillDownloading && state.missing.length > 0) {
        consecutiveIdleWithMissing += 1
        if (consecutiveIdleWithMissing >= 4) {
          return {
            ok: false,
            preset,
            failureCode: 'MANAGER_DOWNLOAD_UNAVAILABLE',
            message: `Fila do ComfyUI-Manager concluiu (${managerQueue.doneCount}/${Math.max(managerQueue.totalCount, missingVerifiedAssets.length)}), mas ainda faltam modelo(s) ${presetLabel}: ${state.missing.map((m) => m.filename).join(', ')}. Abortado imediatamente para economizar GPU.`,
            inventory,
            diskSpace,
            reusedModels,
            downloadedModels: missingVerifiedAssets
              .filter((m) => !state.missing.some((l) => l.filename === m.filename))
              .map((m) => m.filename),
            missingModelsAfter: state.missing.map((m) => m.filename),
            missingClassTypes: [],
            cudaProbe,
            bootstrapLogTail,
          }
        }
      } else {
        consecutiveIdleWithMissing = 0
      }
    } catch (err) {
      if (err instanceof ComfyUnreachableError && consecutiveErrors < 12) {
        consecutiveErrors += 1
        continue
      }
      throw err
    }
  }

  return {
    ok: false,
    preset,
    failureCode: 'DOWNLOAD_TIMEOUT',
    message: `Tempo limite excedido aguardando download dos modelos ${presetLabel}. Ainda ausentes: ${lastMissing.map((m) => m.filename).join(', ')}.`,
    inventory,
    diskSpace,
    reusedModels,
    downloadedModels: missingVerifiedAssets
      .filter((m) => !lastMissing.some((l) => l.filename === m.filename))
      .map((m) => m.filename),
    missingModelsAfter: lastMissing.map((m) => m.filename),
    missingClassTypes: [],
    cudaProbe,
    bootstrapLogTail,
  }
}

/** Alias de retrocompatibilidade para testes históricos PoC-4C (`ltx-2.3`). */
export async function inspectAndProvisionLtx23Pod(
  input: InspectAndProvisionLtxPodInput,
): Promise<Ltx23ProvisioningResult> {
  return inspectAndProvisionLtxPod({ preset: 'ltx-2.3', ...input })
}

const CACHE_FILE_NAME = 'pod-ltx23-inventory-cache.json'

export function podInventoryCacheKey(podId: string, preset?: LtxPresetRuntimeId): string {
  return preset ? `${podId}:${preset}` : podId
}

export function readPodLtx23InventoryCache(projectRootDir: string): Record<string, PodLtx23InventoryCacheEntry> {
  try {
    const filePath = path.join(projectRootDir, '10_Controle', CACHE_FILE_NAME)
    if (!fs.existsSync(filePath)) return {}
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'))
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, PodLtx23InventoryCacheEntry>) : {}
  } catch {
    return {}
  }
}

export function writePodLtx23InventoryCacheEntry(
  projectRootDir: string,
  entry: PodLtx23InventoryCacheEntry,
): void {
  try {
    const dir = path.join(projectRootDir, '10_Controle')
    fs.mkdirSync(dir, { recursive: true })
    const filePath = path.join(dir, CACHE_FILE_NAME)
    const current = readPodLtx23InventoryCache(projectRootDir)
    const key = entry.preset ? podInventoryCacheKey(entry.podId, entry.preset) : entry.podId
    current[key] = entry
    if (!entry.preset || entry.preset === 'ltx-2.3') {
      current[entry.podId] = entry
    }
    const tmp = `${filePath}.tmp`
    fs.writeFileSync(tmp, JSON.stringify(current, null, 2), 'utf8')
    fs.renameSync(tmp, filePath)
  } catch {
    /* cache best-effort — nunca bloqueia execução */
  }
}
