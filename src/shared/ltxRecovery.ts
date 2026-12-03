/**
 * Fase 4 — recuperação quando a GPU original não está disponível.
 * Apenas planejamento/dry-run: propõe até 3 opções; não cria Pod.
 */

import type { RunpodGpuCatalogEntry, RunpodPodSummary } from './runpod'
import type { LtxEnvironmentPlan } from './ltxEnvironment'
import { assessLtxPodCompatibility } from './runpodLtxCompat'
import {
  DEFAULT_LTX_MAX_USD_PER_HOUR,
  isAllowedLtxGpuId,
  isRejectedLtxGpuId,
  resolveLtxPreferredGpuOrder,
} from './ltxControlledValidation'
import { scoreLtxComfyPod } from './ltxAutoDetect'

export type LtxGpuUnavailableReason =
  | 'pod_terminated'
  | 'gpu_not_in_catalog'
  | 'gpu_unavailable'
  | 'vram_insufficient'
  | 'over_budget'
  | 'start_not_allowed'
  | 'unknown'

export type LtxRecoveryOption = {
  priority: 1 | 2 | 3
  kind: 'reuse_existing_pod' | 'propose_new_pod_same_dc' | 'propose_new_pod_any_dc'
  gpuId: string
  memoryGb: number | null
  priceUsd: number | null
  availability: string | null
  dataCenterId: string | null
  /** Pod existente reutilizável (se kind = reuse). */
  existingPodId: string | null
  fitsBudget: boolean
  fitsVram: boolean
  preservesNetworkVolumeDc: boolean | null
  reasons: string[]
  /** Custo estimado só de compute; armazenamento é separado. */
  estimatedComputeUsdPerHour: number | null
}

export type LtxGpuRecoveryPlan = {
  dryRun: true
  mutationCalls: 0
  originalPodId: string | null
  originalGpuId: string | null
  unavailable: boolean
  reasons: LtxGpuUnavailableReason[]
  detail: string[]
  options: LtxRecoveryOption[]
  /** Sem API equivalente confirmada ao botão “Migrate Pod” do painel. */
  consoleMigrateCaveat: string
  paidActionsRequiringApproval: string[]
}

const PRICE_EPS = 0.0001

function priceFor(
  entry: RunpodGpuCatalogEntry,
  cloud: LtxEnvironmentPlan['preferredCloud'],
  maxUsd?: number | null,
): number | null {
  const secure =
    typeof entry.securePrice === 'number' && Number.isFinite(entry.securePrice) && entry.securePrice > 0
      ? entry.securePrice
      : null
  const community =
    typeof entry.communityPrice === 'number' && Number.isFinite(entry.communityPrice) && entry.communityPrice > 0
      ? entry.communityPrice
      : null
  const cap = maxUsd != null ? maxUsd + PRICE_EPS : null
  if (cloud === 'COMMUNITY') {
    if (community != null && (cap == null || community <= cap)) return community
    if (secure != null && (cap == null || secure <= cap)) return secure
    return community ?? secure
  }
  if (cloud === 'SECURE') {
    if (secure != null && (cap == null || secure <= cap)) return secure
    if (community != null && (cap == null || community <= cap)) return community
    return secure ?? community
  }
  if (secure != null && (cap == null || secure <= cap)) return secure
  if (community != null && (cap == null || community <= cap)) return community
  return secure ?? community
}

function availabilityLooksDown(value: string | null | undefined): boolean {
  if (!value) return false
  const normalized = value.toUpperCase()
  return (
    normalized === 'NONE' ||
    normalized === 'UNAVAILABLE' ||
    normalized === 'OUT_OF_STOCK' ||
    normalized === '0' ||
    normalized.includes('UNAVAIL')
  )
}

/**
 * Detecta se a GPU/Pod original não serve mais e propõe até 3 alternativas
 * dentro do teto de custo e VRAM mínima do plano.
 */
export function planLtxGpuRecovery(input: {
  plan: LtxEnvironmentPlan
  preferredPodId: string | null
  pods: RunpodPodSummary[]
  catalog: RunpodGpuCatalogEntry[]
}): LtxGpuRecoveryPlan {
  const consoleMigrateCaveat =
    'Docs oficiais: “Automatically migrate your Pod data” é console/UI (beta). REST v2 não documenta migrate (actions: start|stop|restart|terminate; create: POST /v2/pods). Com Network Volume, o equivalente oficial é criar/reutilizar Pod no mesmo DC anexando o volume — sem recopiar modelos.'

  const preferredId = input.preferredPodId?.trim() || null
  const original =
    (preferredId ? input.pods.find((pod) => pod.id === preferredId) : null) ??
    input.pods.find((pod) => /comfy|ltx/i.test(`${pod.name} ${pod.image ?? ''}`)) ??
    null

  const originalGpuId = original?.gpuType ?? input.plan.primaryGpuId
  const reasons: LtxGpuUnavailableReason[] = []
  const detail: string[] = []

  if (!original) {
    reasons.push('unknown')
    detail.push('Pod preferido/LTX não encontrado na lista atual da conta.')
  } else {
    const status = String(original.status || '').toUpperCase()
    if (status === 'TERMINATED') {
      reasons.push('pod_terminated')
      detail.push(`Pod ${original.id} está TERMINATED — não pode ser reiniciado.`)
    }
    const compat = assessLtxPodCompatibility(original, input.catalog)
    if (!compat.startAllowedByApi && status !== 'RUNNING' && status !== 'PROVISIONING' && status !== 'STARTING') {
      reasons.push('start_not_allowed')
      detail.push(`Start não permitido no status ${status || 'desconhecido'}.`)
    }
    if (compat.vramGb != null && compat.vramGb < input.plan.minVramGb) {
      reasons.push('vram_insufficient')
      detail.push(`VRAM ${compat.vramGb} GB < mínimo ${input.plan.minVramGb} GB.`)
    }
  }

  if (originalGpuId) {
    const catalogHit = input.catalog.find((gpu) => gpu.id === originalGpuId || gpu.name === originalGpuId)
    if (!catalogHit) {
      reasons.push('gpu_not_in_catalog')
      detail.push(`GPU ${originalGpuId} ausente no catálogo atual.`)
    } else if (availabilityLooksDown(catalogHit.availability)) {
      reasons.push('gpu_unavailable')
      detail.push(`Catálogo reporta disponibilidade ${catalogHit.availability} para ${originalGpuId}.`)
    }
    const price = catalogHit ? priceFor(catalogHit, input.plan.preferredCloud) : null
    if (
      input.plan.maxUsdPerHour != null &&
      price != null &&
      price > input.plan.maxUsdPerHour
    ) {
      reasons.push('over_budget')
      detail.push(`Preço atual US$ ${price}/h acima do teto US$ ${input.plan.maxUsdPerHour}/h.`)
    }
  }

  const unavailable = reasons.length > 0
  const preferredDc =
    input.plan.preferredDataCenterId || original?.dataCenterId || null
  const maxUsd = input.plan.maxUsdPerHour ?? DEFAULT_LTX_MAX_USD_PER_HOUR
  const minVram = input.plan.minVramGb

  const options: LtxRecoveryOption[] = []

  // 1) Reutilizar/religar Pods existentes compatíveis (incluindo RTX 6000 Ada, L40S, PRO 4500, etc., ≤ $1.11/h).
  const reusable = input.pods
    .filter((pod) => !pod.gpuType || isAllowedLtxGpuId(pod.gpuType))
    .map((pod) => {
      const compat = assessLtxPodCompatibility(pod, input.catalog)
      const catalogHit = input.catalog.find(
        (gpu) =>
          gpu.id.toLowerCase() === (pod.gpuType ?? '').toLowerCase() ||
          gpu.name.toLowerCase() === (pod.gpuType ?? '').toLowerCase(),
      )
      const effectiveCost =
        pod.costPerHr != null && pod.costPerHr > 0
          ? pod.costPerHr
          : catalogHit
            ? priceFor(catalogHit, input.plan.preferredCloud, maxUsd)
            : null
      return { pod, compat, effectiveCost }
    })
    .filter(({ compat, pod, effectiveCost }) => {
      if (compat.level === 'block' && !compat.canStart && String(pod.status).toUpperCase() !== 'RUNNING') {
        return false
      }
      if (compat.vramGb != null && compat.vramGb < minVram) return false
      if (maxUsd != null && effectiveCost != null && effectiveCost > maxUsd + PRICE_EPS) return false
      return compat.hasComfyPort && (compat.canStart || String(pod.status).toUpperCase() === 'RUNNING')
    })
    .sort((a, b) => {
      const scoreDiff =
        scoreLtxComfyPod(b.pod, {
          volumeDc: preferredDc,
          preferredId: input.preferredPodId,
        }) -
        scoreLtxComfyPod(a.pod, {
          volumeDc: preferredDc,
          preferredId: input.preferredPodId,
        })
      if (scoreDiff !== 0) return scoreDiff
      return (a.effectiveCost ?? 999) - (b.effectiveCost ?? 999)
    })

  for (const { pod, compat, effectiveCost } of reusable.slice(0, 4)) {
    const isOriginal = pod.id === original?.id
    options.push({
      priority: Math.min(3, options.length + 1) as 1 | 2 | 3,
      kind: 'reuse_existing_pod',
      gpuId: pod.gpuType ?? '(desconhecida)',
      memoryGb: compat.vramGb,
      priceUsd: effectiveCost,
      availability: String(pod.status),
      dataCenterId: pod.dataCenterId,
      existingPodId: pod.id,
      fitsBudget: maxUsd == null || effectiveCost == null ? true : effectiveCost <= maxUsd + PRICE_EPS,
      fitsVram: compat.vramGb == null ? true : compat.vramGb >= minVram,
      preservesNetworkVolumeDc:
        preferredDc && pod.dataCenterId ? pod.dataCenterId === preferredDc : null,
      reasons: [
        isOriginal
          ? `Religar o mesmo Pod (${pod.name}) — como “Start” no console RunPod.`
          : `Reutilizar Pod existente ${pod.id} (${pod.name}) — sem criar recurso novo.`,
        ...(compat.warnings.length ? compat.warnings : []),
      ],
      estimatedComputeUsdPerHour: effectiveCost,
    })
  }

  // 2) GPUs compatíveis no catálogo (≤ US$ 1,11/h, VRAM suficiente): inclui a GPU original,
  //    a ordem preferencial E qualquer outra placa NVIDIA elegível disponível no catálogo.
  const preferredOrder = [
    originalGpuId && isAllowedLtxGpuId(originalGpuId) ? originalGpuId : null,
    ...resolveLtxPreferredGpuOrder(input.plan),
  ].filter((id, index, all): id is string => Boolean(id) && all.indexOf(id) === index)

  const orderedCatalog: RunpodGpuCatalogEntry[] = []
  const addedCatalogIds = new Set<string>()
  for (const id of preferredOrder) {
    const hit = input.catalog.find((gpu) => gpu.id === id || gpu.name === id)
    if (hit && !addedCatalogIds.has(hit.id)) {
      addedCatalogIds.add(hit.id)
      orderedCatalog.push(hit)
    } else if (!hit && id === originalGpuId && !addedCatalogIds.has(id)) {
      addedCatalogIds.add(id)
      orderedCatalog.push({
        id,
        name: id,
        memoryGb: original?.gpuMemoryGb ?? null,
        securePrice: original?.costPerHr ?? null,
        communityPrice: null,
        availability: 'LOW',
      })
    }
  }
  const extraCatalog = [...input.catalog]
    .filter((gpu) => !addedCatalogIds.has(gpu.id) && isAllowedLtxGpuId(gpu.id))
    .sort((a, b) => {
      const aDown = availabilityLooksDown(a.availability) ? 1 : 0
      const bDown = availabilityLooksDown(b.availability) ? 1 : 0
      if (aDown !== bDown) return aDown - bDown
      const vramDiff = (b.memoryGb ?? 0) - (a.memoryGb ?? 0)
      if (vramDiff !== 0) return vramDiff
      return (priceFor(a, input.plan.preferredCloud, maxUsd) ?? 999) - (priceFor(b, input.plan.preferredCloud, maxUsd) ?? 999)
    })
  for (const gpu of extraCatalog) {
    addedCatalogIds.add(gpu.id)
    orderedCatalog.push(gpu)
  }

  const seenCreateGpu = new Set<string>()
  for (const gpu of orderedCatalog) {
    if (options.length >= 12) break
    if (seenCreateGpu.has(gpu.id)) continue
    if (isRejectedLtxGpuId(gpu.id)) continue
    const price = priceFor(gpu, input.plan.preferredCloud, maxUsd) ?? (gpu.id === originalGpuId ? original?.costPerHr ?? null : null)
    if (maxUsd != null && price != null && price > maxUsd + PRICE_EPS) continue
    if (gpu.memoryGb != null && gpu.memoryGb < minVram) continue
    if (availabilityLooksDown(gpu.availability) && gpu.id !== originalGpuId) continue
    seenCreateGpu.add(gpu.id)
    const sameDc = Boolean(preferredDc)
    const identicalToOriginal = Boolean(originalGpuId && gpu.id === originalGpuId)
    options.push({
      priority: Math.min(3, options.length + 1) as 1 | 2 | 3,
      kind: sameDc ? 'propose_new_pod_same_dc' : 'propose_new_pod_any_dc',
      gpuId: gpu.id,
      memoryGb: gpu.memoryGb,
      priceUsd: price,
      availability: gpu.availability,
      dataCenterId: preferredDc,
      existingPodId: null,
      fitsBudget: maxUsd == null || price == null ? true : price <= maxUsd + PRICE_EPS,
      fitsVram: gpu.memoryGb == null ? true : gpu.memoryGb >= minVram,
      preservesNetworkVolumeDc: preferredDc ? true : null,
      reasons: [
        identicalToOriginal
          ? 'Equivalente ao “Automatically migrate your Pod data” do console: novo Pod com a mesma GPU.'
          : `GPU compatível disponível ≤ US$ ${(maxUsd ?? DEFAULT_LTX_MAX_USD_PER_HOUR).toFixed(2)}/h.`,
        preferredDc
          ? `DC ${preferredDc} para anexar o Network Volume (o volume não é copiado — anexa o mesmo).`
          : 'Qualquer datacenter disponível na conta RunPod.',
      ],
      estimatedComputeUsdPerHour: price,
    })
  }

  const paidActionsRequiringApproval: string[] = []
  if (options.some((opt) => opt.kind !== 'reuse_existing_pod')) {
    paidActionsRequiringApproval.push(
      'Criar Pod novo com GPU compatível (compute horário) — bloqueado até autorização.',
    )
  }
  if (input.plan.storageStrategy === 'network_volume' && !input.plan.networkVolumeId) {
    paidActionsRequiringApproval.push(
      'Criar Network Volume no datacenter alvo (armazenamento contínuo) — bloqueado até autorização.',
    )
  }
  paidActionsRequiringApproval.push(
    'Copiar modelos para volume / build&push de imagem Docker — só após aprovação e inventário confirmado.',
  )

  return {
    dryRun: true,
    mutationCalls: 0,
    originalPodId: original?.id ?? preferredId,
    originalGpuId,
    unavailable,
    reasons: [...new Set(reasons)],
    detail,
    options: options.slice(0, 12).map((opt, index) => ({
      ...opt,
      priority: Math.min(3, index + 1) as 1 | 2 | 3,
    })),
    consoleMigrateCaveat,
    paidActionsRequiringApproval,
  }
}
