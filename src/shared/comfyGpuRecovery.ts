/**
 * Recuperação quando a GPU do Pod original não está disponível.
 *
 * Docs oficiais RunPod (2026):
 * - "Automatically migrate your Pod data" = console/UI (beta). Network volumes
 *   não são copiados — o Pod novo anexa o mesmo volume.
 * - REST API v2: actions = start|stop|restart|terminate; create = POST /v2/pods.
 *   Não há action/endpoint REST documentado de migrate.
 * - GraphQL: deprecated; manage-pods documenta podResumeZeroGpu, não migrate.
 *
 * Estratégia Atlas = equivalente com Network Volume via API oficial:
 * reutilizar Pod existente OU criar Pod novo no DC do volume (sem reinstalar modelos).
 */

import type { RunpodPodSummary } from './runpod'
import type { LtxRecoveryOption } from './ltxRecovery'
import { isAllowedLtxGpuId } from './ltxControlledValidation'

/** Nota técnica (logs/docs). Na UI preferir textos curtos do painel. */
export const RUNPOD_CONSOLE_MIGRATE_NOTE =
  'Equivalente ao migrate do console RunPod: Pod novo com a mesma GPU + Network Volume (modelos preservados).'

export const RECOVERY_USER_SUMMARY =
  'A GPU deste Pod está ocupada em outra máquina. Escolha como continuar — seus modelos no volume são mantidos.'

function shortGpuLabel(gpuId: string): string {
  if (/PRO 4500/i.test(gpuId) && /Server Edition/i.test(gpuId)) return 'PRO 4500 SE'
  if (/PRO 4500/i.test(gpuId)) return 'PRO 4500'
  return gpuId.replace(/^NVIDIA\s+/i, '')
}

export type ComfyGpuRecoveryOptionKind =
  | 'reuse_existing_pod'
  | 'create_pod_with_network_volume'
  | 'create_pod_other_datacenter'

export type ComfyGpuRecoveryOption = {
  id: string
  kind: ComfyGpuRecoveryOptionKind
  label: string
  gpuId: string
  dataCenterId: string | null
  estimatedCostPerHr: number | null
  existingPodId: string | null
  networkVolumeId: string | null
  mountPath: string | null
  image: string | null
  fitsBudget: boolean
  preservesModelsOnVolume: boolean
  willStopOriginalIfRunning: boolean
  reasons: string[]
}

export type ComfyGpuRecoveryPreview = {
  consoleMigrateAvailableViaOfficialRest: false
  consoleMigrateNote: string
  originalPod: RunpodPodSummary | null
  volumeDataCenterId: string | null
  networkVolumeId: string | null
  options: ComfyGpuRecoveryOption[]
  recommendedOptionId: string | null
  message: string
  /** Old pod is RUNNING — criar novo sem stop deixaria 2 GPUs cobrando. */
  originalCurrentlyBilling: boolean
}

export type ComfyGpuRecoveryConfirmRequest = {
  optionId: string
  confirmedCostPerHr: number | null
  dryRun: boolean
  acceptBilling: boolean
  /** Obrigatório se originalCurrentlyBilling e kind=create. */
  acceptStopOriginalIfRunning: boolean
}

export function buildComfyGpuRecoveryPreview(input: {
  originalPod: RunpodPodSummary | null
  volumeDataCenterId: string | null
  networkVolumeId: string | null
  mountPath: string | null
  image: string | null
  maxUsdPerHour: number | null
  recoveryOptions: LtxRecoveryOption[]
  availableGpuIdsInVolumeDc: string[]
  availableDataCentersByGpu?: Record<string, string[]>
}): ComfyGpuRecoveryPreview {
  const originalCurrentlyBilling = String(input.originalPod?.status || '').toUpperCase() === 'RUNNING'
  const options: ComfyGpuRecoveryOption[] = []
  const createCandidates: ComfyGpuRecoveryOption[] = []
  const otherDcCandidates: ComfyGpuRecoveryOption[] = []
  const dcGpuSet = new Set(input.availableGpuIdsInVolumeDc.map((id) => id.trim().toLowerCase()))
  const hasVolumeDcCatalog = dcGpuSet.size > 0
  const isListedInVolumeDc = (gpuId: string) =>
    !hasVolumeDcCatalog || dcGpuSet.has(gpuId.trim().toLowerCase())

  for (const opt of input.recoveryOptions) {
    if (opt.kind === 'reuse_existing_pod' && opt.existingPodId) {
      if (!isAllowedLtxGpuId(opt.gpuId)) continue
      const nameFromReason = opt.reasons
        .map((line) => /Reutilizar Pod existente \S+ \((.+)\)/.exec(line)?.[1])
        .find(Boolean)
      const friendlyName = nameFromReason || opt.existingPodId.slice(0, 10)
      options.push({
        id: `reuse:${opt.existingPodId}`,
        kind: 'reuse_existing_pod',
        label: `Usar Pod existente · ${friendlyName}`,
        gpuId: opt.gpuId,
        dataCenterId: opt.dataCenterId,
        estimatedCostPerHr: opt.estimatedComputeUsdPerHour,
        existingPodId: opt.existingPodId,
        networkVolumeId: input.networkVolumeId,
        mountPath: input.mountPath,
        image: input.image,
        fitsBudget: opt.fitsBudget,
        preservesModelsOnVolume: Boolean(opt.preservesNetworkVolumeDc),
        willStopOriginalIfRunning: false,
        reasons: [`Conecta/liga o Pod existente (${shortGpuLabel(opt.gpuId)}) sem criar outro.`],
      })
      continue
    }

    if (opt.kind === 'propose_new_pod_same_dc' || opt.kind === 'propose_new_pod_any_dc') {
      if (!isAllowedLtxGpuId(opt.gpuId)) continue
      if (!input.image?.trim()) continue
      const listedInDc = isListedInVolumeDc(opt.gpuId)
      const isServerEdition = /Server Edition/i.test(opt.gpuId)
      const altDcs =
        input.availableDataCentersByGpu?.[opt.gpuId] ??
        input.availableDataCentersByGpu?.[opt.gpuId.toLowerCase()] ??
        []
      const identicalGpu =
        Boolean(input.originalPod?.gpuType) && input.originalPod!.gpuType === opt.gpuId

      if (hasVolumeDcCatalog && !listedInDc && isServerEdition && altDcs.length === 0) {
        continue
      }

      if (input.networkVolumeId && input.volumeDataCenterId && (listedInDc || identicalGpu)) {
        createCandidates.push({
          id: `create:${opt.gpuId}`,
          kind: 'create_pod_with_network_volume',
          label: identicalGpu
            ? `Criar Pod novo · mesma GPU (${shortGpuLabel(opt.gpuId)})`
            : `Criar Pod novo · ${shortGpuLabel(opt.gpuId)}`,
          gpuId: opt.gpuId,
          dataCenterId: input.volumeDataCenterId,
          estimatedCostPerHr: opt.estimatedComputeUsdPerHour,
          existingPodId: null,
          networkVolumeId: input.networkVolumeId,
          mountPath: input.mountPath || '/runpod-volume',
          image: input.image,
          fitsBudget: opt.fitsBudget,
          preservesModelsOnVolume: true,
          willStopOriginalIfRunning: originalCurrentlyBilling,
          reasons: [
            identicalGpu
              ? 'Igual ao “migrate” do RunPod: mesma placa e modelos no volume.'
              : `Placa disponível no storage (${input.volumeDataCenterId}); modelos no volume são mantidos.`,
            listedInDc
              ? 'Não apaga o Pod antigo.'
              : 'Pode falhar se não houver vaga agora — tente outra GPU disponível ≤ US$ 1,11/h.',
            ...(originalCurrentlyBilling
              ? ['Se o Pod antigo estiver ligado, pediremos para pará-lo depois (evita cobrar 2 GPUs).']
              : []),
          ],
        })
      } else {
        const chosenDc = altDcs[0] ?? null
        otherDcCandidates.push({
          id: `create-other:${opt.gpuId}`,
          kind: 'create_pod_other_datacenter',
          label: `Criar Pod novo (≤ $1.11/h) · ${shortGpuLabel(opt.gpuId)}${chosenDc ? ` (${chosenDc})` : ''}`,
          gpuId: opt.gpuId,
          dataCenterId: chosenDc,
          estimatedCostPerHr: opt.estimatedComputeUsdPerHour,
          existingPodId: null,
          networkVolumeId: null,
          mountPath: input.mountPath || '/workspace',
          image: input.image,
          fitsBudget: opt.fitsBudget,
          preservesModelsOnVolume: false,
          willStopOriginalIfRunning: originalCurrentlyBilling,
          reasons: [
            `GPU compatível ≤ US$ ${(input.maxUsdPerHour ?? 1.11).toFixed(2)}/h em outro datacenter${chosenDc ? ` (${chosenDc})` : ' automático'}.`,
            'Usa disco temporário sem alterar seu Network Volume nem apagar o Pod antigo.',
          ],
        })
      }
    }
  }

  // Preferir: listada no DC do storage → GPU idêntica ao original → menor custo.
  createCandidates.sort((a, b) => {
    const aListed = isListedInVolumeDc(a.gpuId) ? 0 : 1
    const bListed = isListedInVolumeDc(b.gpuId) ? 0 : 1
    if (aListed !== bListed) return aListed - bListed
    const orig = input.originalPod?.gpuType
    const aIdent = orig && a.gpuId === orig ? 0 : 1
    const bIdent = orig && b.gpuId === orig ? 0 : 1
    if (aIdent !== bIdent) return aIdent - bIdent
    return (a.estimatedCostPerHr ?? 99) - (b.estimatedCostPerHr ?? 99)
  })
  otherDcCandidates.sort((a, b) => (a.estimatedCostPerHr ?? 99) - (b.estimatedCostPerHr ?? 99))

  for (const cand of createCandidates.slice(0, 6)) {
    options.push(cand)
  }
  for (const cand of otherDcCandidates.slice(0, 6)) {
    options.push(cand)
  }

  const recommended =
    options.find((opt) => opt.kind === 'reuse_existing_pod') ??
    options.find((opt) => opt.kind === 'create_pod_with_network_volume') ??
    options[0] ??
    null

  const reuseCount = options.filter((opt) => opt.kind === 'reuse_existing_pod').length

  return {
    consoleMigrateAvailableViaOfficialRest: false,
    consoleMigrateNote: RUNPOD_CONSOLE_MIGRATE_NOTE,
    originalPod: input.originalPod,
    volumeDataCenterId: input.volumeDataCenterId,
    networkVolumeId: input.networkVolumeId,
    options,
    recommendedOptionId: recommended?.id ?? null,
    message: options.length
      ? reuseCount > 0
        ? 'Há Pod compatível pronto na conta. Conecte/religue esse ou escolha outra GPU disponível ≤ US$ 1,11/h.'
        : RECOVERY_USER_SUMMARY
      : 'Sem GPU disponível ≤ US$ 1,11/h no momento. Atualize o catálogo ou tente novamente em instantes.',
    originalCurrentlyBilling,
  }
}
