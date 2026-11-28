import fs from 'node:fs'
import path from 'node:path'
import type { ComfyApiWorkflow } from '../../../shared/comfy'
import {
  LTX_2_3_BOOTSTRAP_LOG_PATH,
  LTX_2_5_BOOTSTRAP_LOG_PATH,
  buildLtx23ExecDownloadCommand,
  findVerifiedLtxAssetByFilename,
  getVerifiedLtxModelManifest,
  isVerifiedLtxModelUrl,
  type LtxVerifiedModelAsset,
} from '../../../shared/aiStudio/ltx23Provisioning'
import { ComfyUnreachableError, type ComfyClient } from '../comfy/ComfyClient'
import type { RunpodPodExecResult } from '../comfy/runpod/RunpodClientV2'
import { resolveHuggingFaceSignedUrl } from '../comfy/ltx25AutoProvisioner'
import { inspectComfyPodReadOnly, type ComfyPodInventoryResult } from '../comfy/runpod/comfyPodInventory'

export type PodLtx23InventoryCacheEntry = {
  podId: string
  preset?: 'ltx-2.5' | 'ltx-2.3'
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
  preset?: 'ltx-2.5' | 'ltx-2.3'
  failureCode?:
    | 'COMFY_UNREACHABLE'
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
  missingModelsAfter: string[]
  missingClassTypes: string[]
  cudaProbe?: string | null
  bootstrapLogTail?: string | null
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
  preset?: 'ltx-2.5' | 'ltx-2.3'
  baseUrl: string
  workflow: ComfyApiWorkflow
  client: Ltx23ProvisionClient
  hfToken?: string
  fetchFn?: typeof fetch
  pollIntervalMs?: number
  timeoutMs?: number
  bootstrapManagedByContainer?: boolean
  execInPod?: (command: string[], env?: Record<string, string>) => Promise<RunpodPodExecResult | null>
  checkBudgetOk?: () => { ok: boolean; message?: string }
  onProgress?: (update: {
    stageLabel: string
    progressPercent: number
    presentCount: number
    totalRequired: number
    missingNames: string[]
  }) => void | Promise<void>
}

/**
 * Inspeciona completamente o Pod ComfyUI para o workflow LTX selecionado (`ltx-2.5` padrão ou
 * `ltx-2.3` histórico): valida nós nativos/custom nodes, reutiliza 100% dos modelos já instalados
 * e baixa apenas os ausentes de fontes oficiais verificadas (`Lightricks/*` / `Comfy-Org/*`),
 * usando `HF_TOKEN` para os modelos gated do LTX-2.5 sem jamais expor credenciais.
 */
export async function inspectAndProvisionLtxPod(
  input: InspectAndProvisionLtxPodInput,
): Promise<Ltx23ProvisioningResult> {
  const preset: 'ltx-2.5' | 'ltx-2.3' = input.preset ?? 'ltx-2.5'
  const presetLabel = preset.toUpperCase()
  const manifest = getVerifiedLtxModelManifest(preset)
  const bootstrapLogPath = preset === 'ltx-2.5' ? LTX_2_5_BOOTSTRAP_LOG_PATH : LTX_2_3_BOOTSTRAP_LOG_PATH

  const inventory = await inspectComfyPodReadOnly(input.baseUrl, input.workflow, {
    createClient: () => input.client,
  })

  // Sondagem real de CUDA + espaço livre em /workspace + progresso .part + log do bootstrap
  let cudaProbe: string | null = null
  let execFreeBytes: number | null = null
  let bootstrapLogTail: string | null = null
  let partialDownloadSummary: string | null = null
  const probeContainerRuntime = async () => {
    if (!input.execInPod) return
    try {
      const res = await input.execInPod([
        'sh',
        '-c',
        `echo "CUDA:$(nvidia-smi --query-gpu=name,driver_version,memory.total --format=csv,noheader 2>/dev/null | head -n 1)"; echo "DF:$(df -B1 /workspace 2>/dev/null | tail -n 1 | awk '{print $4}')"; echo "PARTS:$(ls -lh /workspace/runpod-slim/ComfyUI/models/*/*.part /workspace/ComfyUI/models/*/*.part 2>/dev/null | awk '{print $9\"=\"$5}' | tr '\n' ' ')"; echo "LOG_START"; tail -n 15 ${bootstrapLogPath} ${LTX_2_3_BOOTSTRAP_LOG_PATH} 2>/dev/null || true`,
      ])
      const out = String(res?.stdout ?? '')
      const cudaLine = out.match(/^CUDA:(.*)$/m)?.[1]?.trim()
      if (cudaLine) cudaProbe = cudaLine
      const dfLine = out.match(/^DF:(\d+)/m)?.[1]
      if (dfLine && Number.isFinite(Number(dfLine))) execFreeBytes = Number(dfLine)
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
  await probeContainerRuntime()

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

  // 1. Verifica todos os nós exigidos pelo workflow (sem instalar código de fonte não verificada e sem fallback para LTX-2.3)
  const missingClassTypes = inventory.classTypes.requiredMissing
  if (missingClassTypes.length > 0) {
    return {
      ok: false,
      preset,
      failureCode: 'MISSING_CUSTOM_NODES',
      message: `Nós obrigatórios do ${presetLabel} ausentes neste ComfyUI (${inventory.system.comfyuiVersion ?? 'versão n/d'}): ${missingClassTypes.join(', ')}.${preset === 'ltx-2.5' ? ' O LTX-2.5 requer ComfyUI 0.45.0+ (sem fallback silencioso para LTX-2.3).' : ''}`,
      inventory,
      diskSpace: {
        status: 'not_exposed_by_comfy_http',
        freeBytes: null,
        requiredMissingBytes: 0,
        safetyMarginBytes: DISK_SAFETY_MARGIN_BYTES,
        message: `Provisionamento ${presetLabel} interrompido por nós ausentes no workflow.`,
      },
      reusedModels: inventory.models.filter((m) => m.present === true).map((m) => m.expectedFileName),
      downloadedModels: [],
      missingModelsAfter: inventory.models.filter((m) => m.present !== true).map((m) => m.expectedFileName),
      missingClassTypes,
    }
  }

  // 2. Verifica todos os modelos referenciados no workflow + TODOS os modelos oficiais do manifesto
  // do preset ativo (ex.: garante os 6/6 modelos LTX-2.5, inclusive `gemma4_e2b_it_int8_convrot.safetensors`
  // usado pelo CLIPLoader mesmo com Prompt Enhance desativado, mantendo paridade absoluta entre
  // modelos enfileirados e modelos aguardados).
  const missingNonVerified: string[] = []
  const missingVerifiedAssets: LtxVerifiedModelAsset[] = []
  const reusedModels: string[] = []

  for (const row of inventory.models) {
    if (row.present === true) {
      if (!reusedModels.includes(row.expectedFileName)) reusedModels.push(row.expectedFileName)
      continue
    }
    const verified = findVerifiedLtxAssetByFilename(row.expectedFileName, preset)
    if (!verified || !isVerifiedLtxModelUrl(verified.url)) {
      missingNonVerified.push(row.expectedFileName)
    } else if (!missingVerifiedAssets.some((a) => a.filename === verified.filename)) {
      missingVerifiedAssets.push(verified)
    }
  }

  const manifestPresence = await listPresentVerifiedModels(input.client, manifest)
  for (const presentAsset of manifestPresence.present) {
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
        freeBytes: null,
        requiredMissingBytes: 0,
        safetyMarginBytes: DISK_SAFETY_MARGIN_BYTES,
        message: 'Bloqueado por política de fontes verificadas.',
      },
      reusedModels,
      downloadedModels: [],
      missingModelsAfter: [...missingNonVerified, ...missingVerifiedAssets.map((m) => m.filename)],
      missingClassTypes: [],
    }
  }

  // 3. Reutilização total quando todos os modelos já existem (ex.: Network Volume persistente ou sessão aquecida)
  if (missingVerifiedAssets.length === 0) {
    const diskSpace = await checkPodDiskSpace(input.client, [])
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
      message: `Todos os ${reusedModels.length} modelos ${presetLabel} e nós do workflow já estão instalados e serão reutilizados.`,
      inventory,
      diskSpace,
      reusedModels,
      downloadedModels: [],
      missingModelsAfter: [],
      missingClassTypes: [],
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

  // 5. Prioriza download verificado via RunPod execInPod (2 fluxos paralelos + checagem de bytes),
  // mantendo ComfyUI-Manager 4.2+ como fallback quando execInPod não estiver disponível.
  const totalRequired = manifest.length
  const fetchFn = input.fetchFn ?? fetch
  let bootstrapActive =
    Boolean(input.bootstrapManagedByContainer) &&
    Boolean(bootstrapLogTail && /BOOTSTRAP_START|EXEC_DOWNLOAD_START/i.test(bootstrapLogTail)) &&
    !(bootstrapLogTail && /BOOTSTRAP_FAILED/i.test(bootstrapLogTail))

  if (!bootstrapActive && input.execInPod) {
    try {
      const dlScript = buildLtx23ExecDownloadCommand(missingVerifiedAssets)
      const dlScriptB64 = Buffer.from(dlScript, 'utf8').toString('base64')
      const launchCmd =
        `printf '%s' '${dlScriptB64}' | base64 -d > /tmp/atlas_ltx_dl.sh && ` +
        'if command -v setsid >/dev/null 2>&1; then setsid bash /tmp/atlas_ltx_dl.sh >/dev/null 2>&1 </dev/null & ' +
        'else nohup bash /tmp/atlas_ltx_dl.sh >/dev/null 2>&1 </dev/null & fi; echo STARTED'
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
  const deadline = Date.now() + (input.timeoutMs ?? 24 * 60_000)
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

    if (bootstrapActive && pollCount % 3 === 0) {
      await probeContainerRuntime()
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
          missingModelsAfter: lastMissing.map((m) => m.filename),
          missingClassTypes: [],
          cudaProbe,
          bootstrapLogTail: currentLogTail,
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
      lastMissing = state.missing
      const pct = Math.min(34, 28 + Math.round((state.present.length / Math.max(1, totalRequired)) * 6))
      const partInfo = partialDownloadSummary ? ` · em curso: ${partialDownloadSummary}` : ''
      const queueInfo = managerQueue
        ? ` · fila Manager ${managerQueue.doneCount}/${Math.max(managerQueue.totalCount, missingVerifiedAssets.length)}${managerStillDownloading ? ' (gravando em disco)' : ''}`
        : ''
      await input.onProgress?.({
        stageLabel: `Baixando modelos ${presetLabel} verificados (${state.present.length}/${totalRequired} prontos${state.missing.length > 0 ? ` · falta ${state.missing[0]!.filename}` : ''}${queueInfo}${partInfo})`,
        progressPercent: pct,
        presentCount: state.present.length,
        totalRequired,
        missingNames: state.missing.map((m) => m.filename),
      })
      if (state.missing.length === 0 && !managerStillDownloading) {
        if (bootstrapActive) await probeContainerRuntime()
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
          missingModelsAfter: [],
          missingClassTypes: [],
          cudaProbe,
          bootstrapLogTail,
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

export function podInventoryCacheKey(podId: string, preset?: 'ltx-2.5' | 'ltx-2.3'): string {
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
