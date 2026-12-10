import fs from 'node:fs'
import path from 'node:path'
import type { ComfyApiWorkflow } from '../../../shared/comfy'
import {
  LTX_2_3_BOOTSTRAP_LOG_PATH,
  LTX_2_3_GLOBAL_VOLUME_MOUNT_PATH,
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
  getEffectiveWorkflowMinimumVramGb,
  getRuntimeMinimumVramGib,
  getWorkflowMinimumVramGb,
  isRtxPro4500ServerEdition,
  resolveGpuHardwareProfile,
  type RunpodDownloadProgressSnapshot,
  type RunpodModelDownloadFileProgress,
  type RunpodPreparationPhase,
  type RunpodStorageUsageSnapshot,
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
    | 'DOWNLOAD_STALLED'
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
  storageUsage?: RunpodStorageUsageSnapshot | null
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
  /** Tipo/nome da GPU reportado pela API do RunPod (preserva distinção `RTX PRO 4500 SE` quando `nvidia-smi` omite `Server Edition`). */
  expectedGpuType?: string | null
  /** ID do Network Volume compartilhado montado no Pod (quando aplicável): serializa downloads no mesmo storage. */
  networkVolumeId?: string | null
  /** Capacidade nominal (GB) do Network Volume montado (necessária em MooseFS onde `df` reporta o cluster inteiro). */
  networkVolumeSizeGb?: number | null
  /** ID do RunPod Global Volume montado no Pod (cache frio de .safetensors copiado 1× para o SSD NVMe local). */
  globalVolumeId?: string | null
  /** Ponto de montagem do Global Volume no container (padrão `/workspace-global`). */
  globalVolumeMountPath?: string | null
  baseUrl: string
  workflow: ComfyApiWorkflow
  client: Ltx23ProvisionClient
  hfToken?: string
  fetchFn?: typeof fetch
  pollIntervalMs?: number
  timeoutMs?: number
  /** Limite máximo de estagnação (zero bytes novos com modelos ausentes) antes de abortar (padrão 4 min). */
  stallTimeoutMs?: number
  bootstrapManagedByContainer?: boolean
  /** Permite instalar automaticamente dependências Python ausentes (ex.: av, soundfile, safetensors) em Pods sem storage. */
  allowAutoDependencyInstall?: boolean
  execInPod?: (
    command: string[],
    env?: Record<string, string>,
    timeoutSeconds?: number,
  ) => Promise<RunpodPodExecResult | null>
  abortSignal?: AbortSignal
  checkBudgetOk?: () => { ok: boolean; message?: string }
  onPreparationPhase?: (phase: RunpodPreparationPhase, message: string) => void | Promise<void>
  onDownloadProgress?: (snapshot: RunpodDownloadProgressSnapshot) => void | Promise<void>
  onStorageTelemetry?: (update: {
    storageUsage: RunpodStorageUsageSnapshot | null
    presentModels: string[]
    missingModels: string[]
  }) => void | Promise<void>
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
  fileSizesOnDisk: Map<
    string,
    { finalBytes: number; partBytes: number; headerValid: boolean | null; sha256Valid: boolean | null }
  >
  active: boolean
  speedBytesPerSec: number | null
  stalled?: boolean
}): RunpodDownloadProgressSnapshot {
  const files: RunpodModelDownloadFileProgress[] = []
  let totalBytes = 0
  let downloadedBytes = 0
  let completedFiles = 0
  let reusedFiles = 0
  let currentFile: string | null = null
  let allRemainingVerifying = true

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
      const pct = Math.min(99, Math.floor((observedBytes / expected) * 100))
      const isVerifying = observedBytes === expected
      if (!isVerifying) allRemainingVerifying = false
      const isDownloading = params.active && (observedBytes > 0 || currentFile == null)
      if (isDownloading && !currentFile) currentFile = asset.filename
      files.push({
        id: asset.id,
        filename: asset.filename,
        folder: asset.folder,
        status: isDownloading ? (isVerifying ? 'verifying' : 'downloading') : 'pending',
        expectedBytes: expected,
        downloadedBytes: observedBytes,
        percent: pct,
      })
    }
  }

  const allCompleted = completedFiles >= params.manifest.length
  const rawPercent = totalBytes > 0 ? Math.floor((downloadedBytes / totalBytes) * 100) : 100
  const percent = allCompleted ? 100 : Math.min(99, rawPercent)
  const remainingBytes = Math.max(0, totalBytes - downloadedBytes)
  const effectiveSpeed =
    params.active && !params.stalled && !allRemainingVerifying && params.speedBytesPerSec != null && params.speedBytesPerSec > 0
      ? params.speedBytesPerSec
      : null
  const etaSeconds =
    effectiveSpeed != null && remainingBytes > 0
      ? Math.ceil(remainingBytes / effectiveSpeed)
      : null

  return {
    active: params.active,
    totalFiles: params.manifest.length,
    completedFiles,
    reusedFiles,
    downloadedBytes,
    totalBytes,
    percent,
    speedBytesPerSec: effectiveSpeed,
    etaSeconds,
    stalled: Boolean(params.active && (params.stalled || (allRemainingVerifying && !allCompleted))),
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

  const sharedVolumeKey = input.networkVolumeId || input.globalVolumeId || null
  const run = (
    sharedVolumeKey
      ? withSharedVolumeWriteLock(sharedVolumeKey, preset, () => runInspectAndProvisionLtxPod(input, preset))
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
  const rawGlobalMount =
    input.globalVolumeMountPath?.trim() || (input.globalVolumeId ? LTX_2_3_GLOBAL_VOLUME_MOUNT_PATH : '')
  const globalMountPath =
    rawGlobalMount && /^\/[a-zA-Z0-9/_-]+$/.test(rawGlobalMount) ? rawGlobalMount.replace(/\/+$/, '') : null
  const bootstrapLogPath =
    (input.networkVolumeId || globalMountPath) && podTag
      ? `/tmp/atlas-ltx23-bootstrap-${podTag}.log`
      : LTX_2_3_BOOTSTRAP_LOG_PATH

  await input.onPreparationPhase?.(
    'validating_environment',
    `Validando CUDA, drivers, arquitetura da GPU, VRAM (≥ ${minVramGb} GB) e ambiente ComfyUI…`,
  )

  // Quando Global Volume está montado (/workspace-global/models):
  // 1) JAMAIS cria symlinks para /workspace-global — o Global Volume é object-storage FUSE e faz o ComfyUI
  //    travar em 0% GPU durante mmap/Dynamic VRAM + patches de LoRA. Remove eventuais symlinks legados para FUSE.
  // 2) Apenas sonda metadados (stat -L -c%s) para saber quais modelos já existem no cache frio do Global Volume
  //    e serão copiados sequencialmente para o SSD NVMe local pelo downloader paralelo com progresso real.
  const cachedInGlobalVolume = new Set<string>()
  if (globalMountPath && input.execInPod) {
    try {
      const checkSpecs = manifest.map((m) => `${m.folder}/${m.filename}|${m.expectedSizeBytes}`).join(' ')
      const gvRes = await input
        .execInPod(
          [
            'sh',
            '-c',
            `M=""; for d in /workspace/runpod-slim/ComfyUI/models /workspace/ComfyUI/models /ComfyUI/models /opt/ComfyUI/models; do [ -d "$d" ] && M="$d" && break; done; ` +
              `G="${globalMountPath}/models"; ` +
              `if [ -n "$M" ]; then for spec in ${checkSpecs}; do rel=\${spec%|*}; exp=\${spec#*|}; g="$G/$rel"; f="$M/$rel"; ` +
              `if [ -L "$f" ]; then tgt=$(readlink -f "$f" 2>/dev/null || true); case "$tgt" in "${globalMountPath}"/*|"") rm -f "$f" && echo "UNLINKED_GV:$(basename "$rel")";; esac; fi; ` +
              `if [ -f "$g" ]; then sz=$(stat -L -c%s "$g" 2>/dev/null || echo 0); if [ "$sz" -eq "$exp" ]; then echo "CACHED_GV:$(basename "$rel")"; fi; fi; done; fi`,
          ],
          undefined,
          15,
        )
        .catch(() => null)
      const gvOut = String(gvRes?.stdout ?? '')
      for (const m of gvOut.matchAll(/^CACHED_GV:([^\r\n]+)$/gm)) {
        if (m[1]?.trim()) cachedInGlobalVolume.add(m[1].trim())
      }
    } catch {
      /* best-effort — se falhar, o provisioner baixa/copia normalmente */
    }
  }

  let inventory = await inspectComfyPodReadOnly(input.baseUrl, input.workflow, {
    createClient: () => input.client,
  })

  // Sondagem real de CUDA/driver/compute_cap/PyTorch + espaço livre em /workspace + tamanho real dos arquivos/partes + log
  let cudaProbe: string | null = null
  let torchProbeLine: string | null = null
  let execFreeBytes: number | null = null
  let storageUsage: RunpodStorageUsageSnapshot | null = null
  let bootstrapLogTail: string | null = null
  let partialDownloadSummary: string | null = null
  let lastDiskProbeSucceededAtMs: number | null = null
  const fileSizesOnDisk = new Map<
    string,
    { finalBytes: number; partBytes: number; headerValid: boolean | null; sha256Valid: boolean | null }
  >()
  const probeFilesArg = manifest.map((m) => `${m.folder}/${m.filename}`).join(' ')

  const probeContainerRuntime = async (
    includeHeaderCheck = false,
    includeDuUsage = false,
  ) => {
    if (!input.execInPod) return
    try {
      const manifestCheckArgs = manifest
        .map((m) => `${m.folder}/${m.filename}|${m.expectedSizeBytes}`)
        .join(' ')
      const headerCheckSnippet = includeHeaderCheck
        ? `; python3 -c "import json,os,struct,sys; root=sys.argv[1]; gm=sys.argv[2]; specs=sys.argv[3:];\ndef check(spec):\n  rel,exp_s=spec.split('|'); exp=int(exp_s); p=root+'/'+rel; bn=os.path.basename(rel)\n  if not os.path.exists(p):\n    print('HDR:'+bn+'=ABSENT'); return\n  if gm and os.path.islink(p) and os.path.realpath(p).startswith(gm+'/'):\n    print('HDR:'+bn+'=BAD'); return\n  sz=os.stat(p).st_size\n  if sz!=exp:\n    print('HDR:'+bn+'=BAD'); return\n  try:\n    with open(p,'rb') as fp:\n      n=struct.unpack('<Q',fp.read(8))[0]\n      if not (2<=n<100000000): print('HDR:'+bn+'=BAD'); return\n      h=json.loads(fp.read(n).decode('utf-8'))\n      mx=max((v['data_offsets'][1] for k,v in h.items() if k!='__metadata__'),default=-1)\n      if mx<=0 or 8+n+mx!=sz: print('HDR:'+bn+'=BAD'); return\n    print('HDR:'+bn+'=OK')\n  except Exception:\n    print('HDR:'+bn+'=BAD')\n[check(s) for s in specs]" "$M" "${globalMountPath ?? ''}" ${manifestCheckArgs} 2>/dev/null || true`
        : ''
      const duSnippet =
        includeDuUsage || Boolean(input.networkVolumeId)
          ? `echo "DU_WS:$(du -sB1 /workspace 2>/dev/null | awk '{print $1}')"; `
          : ''
      const fszGuard = globalMountPath
        ? `if [ -L "$f" ]; then tgt=$(readlink -f "$f" 2>/dev/null || true); case "$tgt" in "${globalMountPath}"/*) sz=0;; *) sz=$(stat -L -c%s "$f" 2>/dev/null || echo 0);; esac; else sz=$(stat -L -c%s "$f" 2>/dev/null || echo 0); fi`
        : `sz=$(stat -L -c%s "$f" 2>/dev/null || echo 0)`
      const res = await input.execInPod(
        [
          'sh',
          '-c',
          `echo "CUDA:$(nvidia-smi --query-gpu=name,driver_version,memory.total,compute_cap --format=csv,noheader 2>/dev/null | head -n 1)"; ` +
            `echo "TORCH:$(python3 -c "import importlib.util,torch; cc=torch.cuda.get_device_capability(0) if torch.cuda.is_available() else None; miss=[m for m in ['av','soundfile','safetensors','einops'] if importlib.util.find_spec(m) is None]; c=torch.version.cuda or 'none'; cs=(str(cc[0])+'.'+str(cc[1])) if cc else 'none'; ms=','.join(miss) if miss else 'none'; print('torch='+str(torch.__version__)+' cuda='+str(c)+' avail='+('1' if torch.cuda.is_available() else '0')+' cc='+cs+' miss='+ms)" 2>/dev/null || true)"; ` +
            `echo "DF:$(df -B1 /workspace 2>/dev/null | tail -n 1 | awk '{print $4}')"; ` +
            `echo "DF_INFO:$(df -B1 /workspace 2>/dev/null | tail -n 1 | awk '{print $1"|"$2"|"$3"|"$4}')"; ` +
            duSnippet +
            `M=""; for d in /workspace/runpod-slim/ComfyUI/models /workspace/ComfyUI/models /ComfyUI/models /opt/ComfyUI/models; do [ -d "$d" ] && M="$d" && break; done; ` +
            `if [ -n "$M" ]; then for rel in ${probeFilesArg}; do f="$M/$rel"; b=$(basename "$rel"); ${fszGuard}; psz=$(for pf in "$f.part" "$f".*.part "/tmp/atlas_gv_stage/$b.part" "/tmp/atlas_gv_stage/$b".*.part; do [ -f "$pf" ] && stat -L -c%s "$pf" 2>/dev/null; done | sort -nr | head -n 1); psz=\${psz:-0}; echo "FSZ:$b=$sz:$psz"; done${headerCheckSnippet}; fi; ` +
            `echo "PARTS:$(ls -lh /workspace/runpod-slim/ComfyUI/models/*/*.part /workspace/ComfyUI/models/*/*.part /tmp/atlas_gv_stage/*.part 2>/dev/null | awk '{print $9"="$5}' | tr '\\n' ' ')"; ` +
            `echo "LOG_START"; tail -n 15 ${bootstrapLogPath} ${LTX_2_3_BOOTSTRAP_LOG_PATH} 2>/dev/null || true`,
        ],
        undefined,
        20,
      )
      const out = String(res?.stdout ?? '')
      if (out.trim()) lastDiskProbeSucceededAtMs = Date.now()
      const cudaLine = out.match(/^CUDA:(.*)$/m)?.[1]?.trim()
      if (cudaLine) cudaProbe = cudaLine
      const torchLine = out.match(/^TORCH:(.*)$/m)?.[1]?.trim()
      if (torchLine) torchProbeLine = torchLine

      const duMatch = out.match(/^DU_WS:(\d+)/m)?.[1]
      const duUsedBytes = duMatch && Number.isFinite(Number(duMatch)) ? Number(duMatch) : null
      const dfInfoMatch = out.match(/^DF_INFO:([^|\r\n]+)\|(\d+)\|(\d+)\|(\d+)$/m)
      const dfLine = out.match(/^DF:(\d+)/m)?.[1]

      const volQuotaBytes =
        input.networkVolumeSizeGb != null && Number.isFinite(input.networkVolumeSizeGb) && input.networkVolumeSizeGb > 0
          ? Math.round(input.networkVolumeSizeGb * 1024 ** 3)
          : null

      if (dfInfoMatch) {
        const fsName = dfInfoMatch[1] ?? ''
        const dfTotal = Number(dfInfoMatch[2]) || 0
        const dfUsed = Number(dfInfoMatch[3]) || 0
        const dfAvail = Number(dfInfoMatch[4]) || 0
        const isClusterFs = /^mfs#|nfs|gluster|ceph/i.test(fsName) || dfTotal > 4 * 1024 ** 4
        if (isClusterFs && volQuotaBytes != null && duUsedBytes != null) {
          const free = Math.max(0, volQuotaBytes - duUsedBytes)
          execFreeBytes = free
          storageUsage = {
            mountPath: '/workspace',
            totalBytes: volQuotaBytes,
            usedBytes: duUsedBytes,
            freeBytes: free,
            percentUsed: Math.min(100, Number(((duUsedBytes / volQuotaBytes) * 100).toFixed(1))),
            source: 'volume_quota_du',
          }
        } else if (!isClusterFs && dfTotal > 0) {
          execFreeBytes = dfAvail
          storageUsage = {
            mountPath: '/workspace',
            totalBytes: dfTotal,
            usedBytes: dfUsed,
            freeBytes: dfAvail,
            percentUsed: Math.min(100, Number(((dfUsed / dfTotal) * 100).toFixed(1))),
            source: 'df_partition',
          }
        } else if (volQuotaBytes != null && duUsedBytes != null) {
          const free = Math.max(0, volQuotaBytes - duUsedBytes)
          execFreeBytes = free
          storageUsage = {
            mountPath: '/workspace',
            totalBytes: volQuotaBytes,
            usedBytes: duUsedBytes,
            freeBytes: free,
            percentUsed: Math.min(100, Number(((duUsedBytes / volQuotaBytes) * 100).toFixed(1))),
            source: 'volume_quota_du',
          }
        } else if (dfAvail > 0) {
          execFreeBytes = dfAvail
        }
      } else if (volQuotaBytes != null && duUsedBytes != null) {
        const free = Math.max(0, volQuotaBytes - duUsedBytes)
        execFreeBytes = free
        storageUsage = {
          mountPath: '/workspace',
          totalBytes: volQuotaBytes,
          usedBytes: duUsedBytes,
          freeBytes: free,
          percentUsed: Math.min(100, Number(((duUsedBytes / volQuotaBytes) * 100).toFixed(1))),
          source: 'volume_quota_du',
        }
      } else if (dfLine && Number.isFinite(Number(dfLine))) {
        execFreeBytes = Number(dfLine)
      }

      const headerValidity = new Map<string, boolean>()
      for (const m of out.matchAll(/^HDR:([^=\r\n]+)=(OK|BAD|ABSENT)$/gm)) {
        if (m[2] === 'OK') headerValidity.set(m[1]!, true)
        else if (m[2] === 'BAD') headerValidity.set(m[1]!, false)
      }
      const sha256Validity = new Map<string, boolean>()
      for (const m of out.matchAll(/^SHA:([^=\r\n]+)=(OK|BAD)$/gm)) {
        sha256Validity.set(m[1]!, m[2] === 'OK')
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
          sha256Valid: sha256Validity.has(fname) ? sha256Validity.get(fname)! : (prev?.sha256Valid ?? null),
        })
      }

      const partsLine = out.match(/^PARTS:(.*)$/m)?.[1]?.trim()
      partialDownloadSummary = partsLine
        ? partsLine
            .split(/\s+/)
            .filter(Boolean)
            .map((tok) => {
              const [p, sz] = tok.split('=')
              const base = (p ?? '').split('/').pop()?.replace(/(?:\.[a-zA-Z0-9_-]+)?\.part$/, '') ?? ''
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
  /**
   * Executa validação SHA-256 em segundo plano no container (respeitando o teto de 25s do
   * `/v2/pods/{id}/exec` da RunPod) para arquivos que já passaram na validação de tamanho exato
   * e estrutura safetensors e ainda não tiveram SHA-256 confirmado nesta passagem.
   */
  const verifyModelsSha256ViaExec = async (assetsToCheck: readonly LtxVerifiedModelAsset[], forceRecheck = false) => {
    if (!input.execInPod) return
    const candidates = assetsToCheck.filter((a) => {
      if (!a.expectedSha256) return false
      const disk = fileSizesOnDisk.get(a.filename)
      if (!disk || disk.finalBytes !== a.expectedSizeBytes || disk.headerValid === false) return false
      if (!forceRecheck && disk.sha256Valid !== null) return false
      return true
    })
    if (candidates.length === 0) return
    try {
      const tag = `atlas_sha_${podTag || 'pod'}_${Date.now().toString(36)}`
      const outPath = `/tmp/${tag}.out`
      const donePath = `/tmp/${tag}.done`
      const checks = candidates
        .map(
          (a) =>
            `(f="$M/${a.folder}/${a.filename}"; if [ -f "$f" ]; then h=$(sha256sum "$f" 2>/dev/null | awk '{print $1}'); if [ "$h" = "${a.expectedSha256}" ]; then echo "SHA:${a.filename}=OK"; else echo "SHA:${a.filename}=BAD"; fi; fi)`,
        )
        .join(' & ')
      const script =
        `M=""; for d in /workspace/runpod-slim/ComfyUI/models /workspace/ComfyUI/models /ComfyUI/models /opt/ComfyUI/models; do [ -d "$d" ] && M="$d" && break; done; ` +
        `if [ -n "$M" ] && command -v sha256sum >/dev/null 2>&1; then { ${checks}; wait; } > ${outPath} 2>/dev/null; fi; echo 0 > ${donePath}`
      const b64 = Buffer.from(script, 'utf8').toString('base64')
      const launch = await input.execInPod(
        [
          'sh',
          '-c',
          `rm -f ${outPath} ${donePath} && printf '%s' '${b64}' | base64 -d > /tmp/${tag}.sh && nohup sh /tmp/${tag}.sh >/dev/null 2>&1 </dev/null & echo SHA_JOB_LAUNCHED`,
        ],
        undefined,
        20,
      )
      const launchOut = String(launch?.stdout ?? '')
      if (!launchOut.includes('SHA_JOB_LAUNCHED')) {
        // Mock ou container que já retornou linhas SHA diretamente
        for (const m of launchOut.matchAll(/^SHA:([^=\r\n]+)=(OK|BAD)$/gm)) {
          const prev = fileSizesOnDisk.get(m[1]!)
          if (prev) fileSizesOnDisk.set(m[1]!, { ...prev, sha256Valid: m[2] === 'OK' })
        }
        return
      }
      const shaPollIntervalMs = Math.min(3_000, Math.max(200, input.pollIntervalMs ?? 2_000))
      const shaDeadline = Date.now() + 240_000
      while (Date.now() < shaDeadline) {
        if (input.abortSignal?.aborted) break
        await new Promise((r) => setTimeout(r, shaPollIntervalMs))
        const pollRes = await input.execInPod(
          [
            'sh',
            '-c',
            `if [ -f ${donePath} ]; then echo SHA_JOB_DONE; cat ${outPath} 2>/dev/null; rm -f /tmp/${tag}.sh ${outPath} ${donePath} 2>/dev/null || true; else echo SHA_JOB_RUNNING; fi`,
          ],
          undefined,
          15,
        )
        const pOut = String(pollRes?.stdout ?? '')
        if (pOut.includes('SHA_JOB_DONE')) {
          for (const m of pOut.matchAll(/^SHA:([^=\r\n]+)=(OK|BAD)$/gm)) {
            const prev = fileSizesOnDisk.get(m[1]!)
            if (prev) fileSizesOnDisk.set(m[1]!, { ...prev, sha256Valid: m[2] === 'OK' })
          }
          break
        }
      }
    } catch {
      /* validação SHA-256 via execPod falhou transitoriamente; mantém checagem de tamanho exato + safetensors */
    }
  }

  await probeContainerRuntime(true, true)
  // Todos os modelos pré-existentes aceitos aqui residem no SSD local ou Network Volume POSIX (jamais symlinks FUSE
  // do Global Volume); valida SHA-256 nos arquivos locais já presentes quando aplicável.
  await verifyModelsSha256ViaExec(manifest, false)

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
  const expectedHw = input.expectedGpuType
    ? resolveGpuHardwareProfile(input.expectedGpuType, input.expectedGpuType, null)
    : null
  const runtimeLooksLikeRtxPro4500 = Boolean(runtimeGpuName && /rtx\s*pro\s*4500/i.test(runtimeGpuName))
  const isAuthorizedSePod =
    isRtxPro4500ServerEdition(runtimeGpuName) ||
    (Boolean(expectedHw?.hqAAuthorized32GbException) && (!runtimeGpuName || runtimeLooksLikeRtxPro4500))
  const runtimeHw = runtimeGpuName
    ? resolveGpuHardwareProfile(
        isAuthorizedSePod && !isRtxPro4500ServerEdition(runtimeGpuName)
          ? (input.expectedGpuType ?? runtimeGpuName)
          : runtimeGpuName,
        runtimeGpuName,
        runtimeVramGb,
      )
    : expectedHw
  const effectiveMinVramGb = getEffectiveWorkflowMinimumVramGb(preset, runtimeHw)
  const minRuntimeVramGib = getRuntimeMinimumVramGib(preset, runtimeHw)
  if (runtimeVramGb != null && runtimeVramGb < minRuntimeVramGib) {
    runtimeIssues.push(
      `VRAM física detectada (${runtimeVramGb.toFixed(1)} GB) abaixo do mínimo obrigatório de ${effectiveMinVramGb} GB para ${presetLabel} (qualidade não será rebaixada).`,
    )
  }
  if (runtimeHw) {
    const tech = assessGpuTechnicalEligibility(runtimeHw, {
      workflowPreset: preset,
      minVramGb: runtimeVramGb != null ? Math.floor(minRuntimeVramGib) : effectiveMinVramGb,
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
  // do preset ativo, incluindo verificação estrita de integridade: tamanho EXATO em bytes (jamais aceita
  // 99,5% como completo), estrutura safetensors válida (JSON + data_offsets) e SHA-256 quando disponível.
  const missingNonVerified: string[] = []
  const missingVerifiedAssets: LtxVerifiedModelAsset[] = []
  const reusedModels: string[] = []
  const corruptedModelsReplaced: string[] = []

  const isAssetIntegrityIntactOnDisk = (asset: LtxVerifiedModelAsset): boolean => {
    const disk = fileSizesOnDisk.get(asset.filename)
    if (!disk) {
      // Sem execInPod, confia na listagem HTTP do ComfyUI; com execInPod e probe já realizado,
      // ausência no mapa indica arquivo não encontrado/não verificado em disco (fail-closed).
      return !input.execInPod || fileSizesOnDisk.size === 0
    }
    if (disk.finalBytes !== asset.expectedSizeBytes) return false
    if (disk.headerValid === false) return false
    if (asset.expectedSha256 && disk.sha256Valid === false) return false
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

  await input.onStorageTelemetry?.({
    storageUsage,
    presentModels: [...reusedModels],
    missingModels: missingVerifiedAssets.map((m) => m.filename),
  })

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
      storageUsage,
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
  // Desconta o espaço atualmente ocupado por arquivos corrompidos/truncados que serão substituídos.
  const reclaimableCorruptedBytes = corruptedModelsReplaced.reduce((sum, fn) => {
    const disk = fileSizesOnDisk.get(fn)
    return sum + (disk?.finalBytes ?? 0)
  }, 0)
  let diskSpace = await checkPodDiskSpace(input.client, missingVerifiedAssets)
  // Todos os modelos ausentes são materializados integralmente no SSD NVMe local do Pod (inclusive quando copiados
  // do Global Volume, evitando leitura direta via FUSE que trava o ComfyUI em Dynamic VRAM).
  const effectiveRequiredDiskBytes = diskSpace.requiredMissingBytes
  if (diskSpace.freeBytes == null && execFreeBytes != null && !input.bootstrapManagedByContainer) {
    const effectiveFreeBytes = execFreeBytes + reclaimableCorruptedBytes
    const needed = effectiveRequiredDiskBytes + DISK_SAFETY_MARGIN_BYTES
    diskSpace =
      effectiveFreeBytes < needed
        ? {
            ...diskSpace,
            status: 'insufficient',
            freeBytes: effectiveFreeBytes,
            message: `Espaço em disco insuficiente em /workspace: livre ${formatGib(effectiveFreeBytes)}, necessário ${formatGib(needed)}.`,
          }
        : {
            ...diskSpace,
            status: 'sufficient',
            freeBytes: effectiveFreeBytes,
            message: globalMountPath
              ? `Espaço em SSD local NVMe verificado (${formatGib(effectiveFreeBytes)} livres para materializar ${formatGib(effectiveRequiredDiskBytes)} de modelos LTX-2.3).`
              : `Espaço em disco verificado em /workspace: ${formatGib(effectiveFreeBytes)} livres para ${formatGib(diskSpace.requiredMissingBytes)} ausentes.`,
          }
  } else if (execFreeBytes != null && input.bootstrapManagedByContainer) {
    const effectiveFreeBytes = execFreeBytes + reclaimableCorruptedBytes
    const needed = effectiveRequiredDiskBytes + DISK_SAFETY_MARGIN_BYTES
    diskSpace =
      diskSpace.requiredMissingBytes > 0 && effectiveFreeBytes < needed
        ? {
            ...diskSpace,
            status: 'insufficient',
            freeBytes: effectiveFreeBytes,
            message: `Espaço em disco insuficiente em /workspace mesmo com bootstrap ativo: livre ${formatGib(effectiveFreeBytes)}, necessário ${formatGib(needed)}.`,
          }
        : {
            ...diskSpace,
            status: 'sufficient',
            freeBytes: effectiveFreeBytes,
            message: `Bootstrap ativo em /workspace (${formatGib(effectiveFreeBytes)} livres no momento).`,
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
  let lastSpeedSampleAtMs = lastDiskProbeSucceededAtMs ?? downloadStartedAtMs
  let lastSpeedSampleBytes = 0
  let lastByteProgressAtMs = downloadStartedAtMs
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
  const cachedMissingCount = missingVerifiedAssets.filter((m) => cachedInGlobalVolume.has(m.filename)).length
  const remoteDownloadCount = missingVerifiedAssets.length - cachedMissingCount
  await input.onPreparationPhase?.(
    'downloading_models',
    cachedMissingCount > 0
      ? `Copiando ${cachedMissingCount} modelo(s) do Global Volume para SSD local NVMe${remoteDownloadCount > 0 ? ` e baixando ${remoteDownloadCount} ausente(s)` : ''} (${reusedModels.length}/${totalRequired} já no SSD local)…`
      : `Baixando ${missingVerifiedAssets.length} modelo(s) ${presetLabel} verificados (${reusedModels.length}/${totalRequired} já reutilizados)…`,
  )
  await input.onDownloadProgress?.(initialDlProgress)

  let bootstrapActive =
    Boolean(input.bootstrapManagedByContainer) &&
    Boolean(bootstrapLogTail && /BOOTSTRAP_START|EXEC_DOWNLOAD_START/i.test(bootstrapLogTail)) &&
    !(bootstrapLogTail && /BOOTSTRAP_FAILED/i.test(bootstrapLogTail))

  if (!bootstrapActive && input.execInPod) {
    try {
      const dlScript = buildLtx23ExecDownloadCommand(missingVerifiedAssets, {
        sharedVolumeLock: Boolean(input.networkVolumeId) && !globalMountPath,
        globalVolumeMountPath: globalMountPath,
        podId: input.podId,
      })
      const dlScriptB64 = Buffer.from(dlScript, 'utf8').toString('base64')
      const dlScriptFile = '/tmp/atlas_ltx_dl.sh'
      const singleShotLaunchCmd =
        `printf '%s' '${dlScriptB64}' | base64 -d > ${dlScriptFile} && ` +
        `if command -v setsid >/dev/null 2>&1; then setsid bash ${dlScriptFile} >/dev/null 2>&1 </dev/null & ` +
        `else nohup bash ${dlScriptFile} >/dev/null 2>&1 </dev/null & fi; echo STARTED`
      // RunPod /v2/pods/{id}/exec impõe limite rígido de 4096 chars por argumento e timeoutSeconds <= 25.
      const needsChunkedUpload = singleShotLaunchCmd.length > 3_950
      for (let attempt = 1; attempt <= 2; attempt += 1) {
        let launchRes: RunpodPodExecResult | null = null
        if (needsChunkedUpload) {
          const b64File = '/tmp/atlas_ltx_dl_payload.b64'
          await input.execInPod(['bash', '-c', `: > ${b64File}`], undefined, 15)
          let chunkOk = true
          for (let off = 0; off < dlScriptB64.length; off += 2_400) {
            const slice = dlScriptB64.slice(off, off + 2_400)
            const cRes = await input.execInPod(['bash', '-c', `printf '%s' '${slice}' >> ${b64File}`], undefined, 15)
            if (!cRes || (cRes.exitCode != null && cRes.exitCode !== 0)) {
              chunkOk = false
              break
            }
          }
          if (chunkOk) {
            launchRes = await input.execInPod(
              [
                'bash',
                '-c',
                `base64 -d ${b64File} > ${dlScriptFile} && rm -f ${b64File} && ` +
                  `if command -v setsid >/dev/null 2>&1; then setsid bash ${dlScriptFile} >/dev/null 2>&1 </dev/null & ` +
                  `else nohup bash ${dlScriptFile} >/dev/null 2>&1 </dev/null & fi; echo STARTED`,
              ],
              hfToken ? { HF_TOKEN: hfToken } : undefined,
              20,
            )
          }
        } else {
          launchRes = await input.execInPod(
            ['bash', '-c', singleShotLaunchCmd],
            hfToken ? { HF_TOKEN: hfToken } : undefined,
            20,
          )
        }
        if (launchRes && (launchRes.exitCode === 0 || String(launchRes.stdout ?? '').includes('STARTED'))) {
          bootstrapActive = true
          // Limpa o estado anterior dos arquivos que estão sendo substituídos para exigir nova confirmação pós-download
          for (const fn of corruptedModelsReplaced) {
            const prev = fileSizesOnDisk.get(fn)
            if (prev) {
              fileSizesOnDisk.set(fn, { ...prev, headerValid: null, sha256Valid: null })
            }
          }
          await input.onProgress?.({
            stageLabel:
              cachedMissingCount > 0
                ? `Copiando ${cachedMissingCount} modelo(s) do Global Volume para SSD local NVMe${remoteDownloadCount > 0 ? ` + baixando ${remoteDownloadCount}` : ''} (${reusedModels.length}/${totalRequired} já locais)`
                : `Baixando ${missingVerifiedAssets.length} modelo(s) ${presetLabel} verificados em paralelo via RunPod (${reusedModels.length}/${totalRequired} reutilizados)`,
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
  const DEFAULT_PROVISION_TIMEOUT_MS = 18 * 60_000
  const effectiveTimeoutMs =
    input.timeoutMs != null && Number.isFinite(input.timeoutMs) && input.timeoutMs > 0
      ? input.timeoutMs
      : DEFAULT_PROVISION_TIMEOUT_MS
  const deadline = Date.now() + effectiveTimeoutMs
  const stallTimeoutMs =
    input.stallTimeoutMs != null
      ? input.stallTimeoutMs
      : 4 * 60_000
  let consecutiveErrors = 0
  let consecutiveIdleWithMissing = 0
  let pollCount = 0
  let lastMissing = missingVerifiedAssets

  while (Date.now() <= deadline) {
    if (input.abortSignal?.aborted) {
      throw new Error('RUNPOD_WAIT_ABORTED: download de modelos cancelado pelo usuário.')
    }
    await new Promise<void>((resolve, reject) => {
      if (input.abortSignal?.aborted) {
        reject(new Error('RUNPOD_WAIT_ABORTED: download de modelos cancelado pelo usuário.'))
        return
      }
      const onAbort = () => {
        clearTimeout(timer)
        reject(new Error('RUNPOD_WAIT_ABORTED: download de modelos cancelado pelo usuário.'))
      }
      const timer = setTimeout(() => {
        input.abortSignal?.removeEventListener('abort', onAbort)
        resolve()
      }, pollMs)
      input.abortSignal?.addEventListener('abort', onAbort, { once: true })
    })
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

    if (bootstrapActive) {
      await probeContainerRuntime(corruptedModelsReplaced.length > 0, pollCount % 3 === 0)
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
          storageUsage,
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

      const nowMs = lastDiskProbeSucceededAtMs ?? Date.now()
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
          const instantSpeed = deltaBytes / elapsedSec
          measuredSpeedBytesPerSec =
            measuredSpeedBytesPerSec != null && measuredSpeedBytesPerSec > 0
              ? Math.round(measuredSpeedBytesPerSec * 0.65 + instantSpeed * 0.35)
              : Math.round(instantSpeed)
          lastByteProgressAtMs = nowMs
          lastSpeedSampleAtMs = nowMs
          lastSpeedSampleBytes = currentDlSnap.downloadedBytes
        } else if (Date.now() - lastByteProgressAtMs >= 20_000) {
          // Sem novos bytes por >= 20s: limpa velocidade/ETA obsoletos (ex.: verificando integridade ou estagnado)
          measuredSpeedBytesPerSec = null
        }
      }
      const isStalled =
        effectiveMissing.length > 0 &&
        Date.now() - lastByteProgressAtMs >= 20_000 &&
        measuredSpeedBytesPerSec == null
      if (
        effectiveMissing.length > 0 &&
        Number.isFinite(stallTimeoutMs) &&
        stallTimeoutMs > 0 &&
        Date.now() - lastByteProgressAtMs >= stallTimeoutMs
      ) {
        return {
          ok: false,
          preset,
          failureCode: 'DOWNLOAD_STALLED',
          message: `Download dos modelos ${presetLabel} estagnado sem progresso de bytes por ${Math.round((Date.now() - lastByteProgressAtMs) / 1_000)}s (limite ${Math.round(stallTimeoutMs / 1_000)}s). Ainda ausentes: ${effectiveMissing.map((m) => m.filename).join(', ')}.`,
          inventory,
          diskSpace,
          reusedModels,
          downloadedModels: missingVerifiedAssets
            .filter((m) => !effectiveMissing.some((l) => l.filename === m.filename))
            .map((m) => m.filename),
          corruptedModelsReplaced,
          missingModelsAfter: effectiveMissing.map((m) => m.filename),
          missingClassTypes: [],
          cudaProbe,
          bootstrapLogTail,
          runtimeValidation,
          storageUsage,
          installedDependencies,
        }
      }
      const dlSnapWithSpeed = buildDownloadProgressSnapshot({
        manifest,
        reusedSet,
        presentSet: presentFilenames,
        fileSizesOnDisk,
        active: effectiveMissing.length > 0 || managerStillDownloading,
        speedBytesPerSec: measuredSpeedBytesPerSec,
        stalled: isStalled,
      })
      await input.onDownloadProgress?.(dlSnapWithSpeed)
      await input.onStorageTelemetry?.({
        storageUsage,
        presentModels: [...presentFilenames],
        missingModels: effectiveMissing.map((m) => m.filename),
      })

      const pct = Math.min(34, 28 + Math.round((dlSnapWithSpeed.percent / 100) * 6))
      const partInfo = partialDownloadSummary ? ` · em curso: ${partialDownloadSummary}` : ''
      const queueInfo = managerQueue
        ? ` · fila Manager ${managerQueue.doneCount}/${Math.max(managerQueue.totalCount, missingVerifiedAssets.length)}${managerStillDownloading ? ' (gravando em disco)' : ''}`
        : ''
      await input.onProgress?.({
        stageLabel: `${cachedMissingCount > 0 ? 'Preparando' : 'Baixando'} modelos ${presetLabel} no SSD local (${presentFilenames.size}/${totalRequired} prontos · ${dlSnapWithSpeed.percent}%${effectiveMissing.length > 0 ? ` · falta ${effectiveMissing[0]!.filename}` : ''}${queueInfo}${partInfo})`,
        progressPercent: pct,
        presentCount: presentFilenames.size,
        totalRequired,
        missingNames: effectiveMissing.map((m) => m.filename),
      })
      if (effectiveMissing.length === 0 && !managerStillDownloading) {
        if (bootstrapActive || input.execInPod) {
          await probeContainerRuntime(true, true)
          // Valida SHA-256 apenas dos modelos recém-baixados/substituídos; em Global Volume com exec-download,
          // cópias locais já passaram em tamanho exato + safetensors (e downloads HF já passaram em SHA-256).
          const assetsToVerifyAfterDownload =
            missingVerifiedAssets.length > 0 ? missingVerifiedAssets : manifest
          if (!(globalMountPath && bootstrapActive)) {
            await verifyModelsSha256ViaExec(assetsToVerifyAfterDownload, true)
          }
          const postIntegrityBroken = assetsToVerifyAfterDownload.filter((a) => !isAssetIntegrityIntactOnDisk(a))
          if (postIntegrityBroken.length > 0) {
            return {
              ok: false,
              preset,
              failureCode: 'MANAGER_DOWNLOAD_UNAVAILABLE',
              message: `Verificação pós-download reprovou integridade (tamanho exato, estrutura safetensors ou SHA-256) em: ${postIntegrityBroken.map((m) => m.filename).join(', ')}.`,
              inventory,
              diskSpace,
              reusedModels,
              downloadedModels: [],
              corruptedModelsReplaced,
              missingModelsAfter: postIntegrityBroken.map((m) => m.filename),
              missingClassTypes: [],
              cudaProbe,
              bootstrapLogTail,
              runtimeValidation,
              storageUsage,
              installedDependencies,
            }
          }
        }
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
        await input.onStorageTelemetry?.({
          storageUsage,
          presentModels: manifest.map((m) => m.filename),
          missingModels: [],
        })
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
          storageUsage,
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
