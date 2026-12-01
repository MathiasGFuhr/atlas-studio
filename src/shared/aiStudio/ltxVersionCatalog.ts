/**
 * Catálogo operacional de versões LTX suportadas por produção (LTX-2.3 e LTX-2.5 — Seção 11).
 *
 * Substitui a antiga regra global "somente LTX-2.5": cada produção escolhe individualmente
 * entre `ltx-2.3` e `ltx-2.5`, preservando workflow, manifestos de modelos, imagem Docker,
 * GPUs compatíveis, armazenamento, prompt engineering, configuração de áudio e cotação próprios,
 * SEM fallback silencioso entre versões e SEM alterar produções existentes.
 */

import { getBuiltInComfyWorkflowTemplate } from '../comfyWorkflows'
import {
  LTX_2_3_DEFAULT_TEMP_GPU_PRIORITY,
  LTX_2_3_OFFICIAL_DOCKER_IMAGE,
  LTX_2_3_VERIFIED_MODEL_MANIFEST,
  LTX_2_5_ALLOWED_GPU_PRIORITY,
  LTX_2_5_OFFICIAL_DOCKER_IMAGE,
  LTX_2_5_PERSISTENT_VOLUME_NAME,
  LTX_2_5_VERIFIED_MODEL_MANIFEST,
  type LtxVerifiedModelAsset,
} from './ltx23Provisioning'
import type { LtxSupportedVersion } from './ltxPerformancePromptEngine'

export interface LtxVersionCatalogEntry {
  preset: LtxSupportedVersion
  label: string
  shortLabel: string
  description: string
  operational: boolean
  operationalReason: string | null
  isDefault: boolean
  workflowFile: string
  dockerImage: string
  modelsCount: number
  modelsTotalGib: number
  requiresGatedHfToken: boolean
  minimumStorageGb: number
  recommendedStorageGb: number
  supportsNetworkVolume: boolean
  defaultVolumeName: string
  compatibleGpus: readonly string[]
  defaultFps: number
  durationRuleLabel: string
  audioConfigSummary: string
  promptEngineeringProfile: string
  estimatedProvisioningMinutes: number
  estimatedRenderMinutesPerScene: number
  noSilentFallback: true
}

function sumGib(manifest: readonly LtxVerifiedModelAsset[]): number {
  const bytes = manifest.reduce((acc, item) => acc + item.expectedSizeBytes, 0)
  return Number((bytes / 1024 ** 3).toFixed(2))
}

function hasValidBuiltInTemplate(preset: LtxSupportedVersion): boolean {
  try {
    const tpl = getBuiltInComfyWorkflowTemplate(preset)
    return Boolean(tpl?.workflow && typeof tpl.workflow === 'object' && Object.keys(tpl.workflow).length >= 5)
  } catch {
    return false
  }
}

export function getLtxVersionSpec(preset: LtxSupportedVersion): LtxVersionCatalogEntry {
  if (preset === 'ltx-2.3') {
    const templateOk = hasValidBuiltInTemplate('ltx-2.3')
    const modelsTotalGib = sumGib(LTX_2_3_VERIFIED_MODEL_MANIFEST)
    const operational = templateOk && LTX_2_3_VERIFIED_MODEL_MANIFEST.length > 0 && Boolean(LTX_2_3_OFFICIAL_DOCKER_IMAGE)
    return {
      preset: 'ltx-2.3',
      label: 'LTX-2.3 IA2V (22B Dev FP8 + LoRAs)',
      shortLabel: 'LTX-2.3',
      description: 'Workflow IA2V 22B Dev FP8 com LoRAs destilados e modelos públicos (sem HF_TOKEN gated).',
      operational,
      operationalReason: operational ? null : 'Template ou manifesto oficial LTX-2.3 indisponível.',
      isDefault: false,
      workflowFile: 'ltx-2.3-ia2v.api.json',
      dockerImage: LTX_2_3_OFFICIAL_DOCKER_IMAGE,
      modelsCount: LTX_2_3_VERIFIED_MODEL_MANIFEST.length,
      modelsTotalGib,
      requiresGatedHfToken: LTX_2_3_VERIFIED_MODEL_MANIFEST.some((m) => m.gated),
      minimumStorageGb: 70,
      recommendedStorageGb: 80,
      supportsNetworkVolume: true,
      defaultVolumeName: 'AtlasStudio-LTX23',
      compatibleGpus: LTX_2_3_DEFAULT_TEMP_GPU_PRIORITY,
      defaultFps: 24,
      durationRuleLabel: 'floor(áudio) + 1 s (corte exato no áudio + syncOffsetSec)',
      audioConfigSummary: 'WAV 44.1/48 kHz recortado com margem acústica + alinhamento por syncOffsetSec',
      promptEngineeringProfile: 'Performance vocal/instrumental LTX-2.3 (articulação contínua frontal/3/4 sem cortes bruscos)',
      estimatedProvisioningMinutes: 12,
      estimatedRenderMinutesPerScene: 4,
      noSilentFallback: true,
    }
  }

  const templateOk = hasValidBuiltInTemplate('ltx-2.5')
  const modelsTotalGib = sumGib(LTX_2_5_VERIFIED_MODEL_MANIFEST)
  const operational = templateOk && LTX_2_5_VERIFIED_MODEL_MANIFEST.length > 0 && Boolean(LTX_2_5_OFFICIAL_DOCKER_IMAGE)
  return {
    preset: 'ltx-2.5',
    label: 'LTX-2.5 IA2V (22B Distilled INT8 — Padrão)',
    shortLabel: 'LTX-2.5',
    description: 'Workflow oficial IA2V LTX-2.5 22B INT8 com Gemma 4 12B/E2B e upscaler espacial x2 (requer HF_TOKEN autorizado).',
    operational,
    operationalReason: operational ? null : 'Template ou manifesto oficial LTX-2.5 indisponível.',
    isDefault: true,
    workflowFile: 'ltx-2.5-ia2v.api.json',
    dockerImage: LTX_2_5_OFFICIAL_DOCKER_IMAGE,
    modelsCount: LTX_2_5_VERIFIED_MODEL_MANIFEST.length,
    modelsTotalGib,
    requiresGatedHfToken: LTX_2_5_VERIFIED_MODEL_MANIFEST.some((m) => m.gated),
    minimumStorageGb: 70,
    recommendedStorageGb: 80,
    supportsNetworkVolume: true,
    defaultVolumeName: LTX_2_5_PERSISTENT_VOLUME_NAME,
    compatibleGpus: LTX_2_5_ALLOWED_GPU_PRIORITY,
    defaultFps: 24,
    durationRuleLabel: 'floor(áudio) + 1 s (corte exato no áudio + syncOffsetSec)',
    audioConfigSummary: 'WAV recortado com margem acústica + Audio VAE BF16 + alinhamento por syncOffsetSec',
    promptEngineeringProfile: 'Performance vocal/instrumental LTX-2.5 (articulação labial/mandibular frame-accurate + coerência temporal)',
    estimatedProvisioningMinutes: 12,
    estimatedRenderMinutesPerScene: 4,
    noSilentFallback: true,
  }
}

/** Lista todas as versões LTX verificadas e sinaliza quais estão efetivamente operacionais. */
export function listLtxVersionCatalog(): LtxVersionCatalogEntry[] {
  return [getLtxVersionSpec('ltx-2.5'), getLtxVersionSpec('ltx-2.3')]
}

/** Lista apenas versões operacionalmente integradas (para exibição como selecionáveis na UI). */
export function listOperationalLtxVersions(): LtxVersionCatalogEntry[] {
  return listLtxVersionCatalog().filter((entry) => entry.operational)
}

/**
 * Valida explicitamente a escolha LTX de uma nova produção (sem fallback silencioso para outra versão).
 * Aceita também slugs legados inequívocos da própria versão (ex.: `ltx23_rtx_pro_4500` → `ltx-2.3`),
 * preservando retrocompatibilidade sem jamais trocar 2.3 por 2.5 ou vice-versa.
 */
export function assertSupportedLtxPreset(raw: string | null | undefined): LtxSupportedVersion {
  if (raw == null || String(raw).trim() === '') return 'ltx-2.5'
  const clean = String(raw).trim().toLowerCase()
  let resolved: LtxSupportedVersion | null = null
  if (clean === 'ltx-2.3' || clean === 'ltx23' || clean === 'ltx_23' || clean === '2.3' || /^ltx[-_]?2[._]?3[_-][a-z0-9_-]+$/.test(clean)) {
    resolved = 'ltx-2.3'
  } else if (clean === 'ltx-2.5' || clean === 'ltx25' || clean === 'ltx_25' || clean === '2.5' || /^ltx[-_]?2[._]?5[_-][a-z0-9_-]+$/.test(clean)) {
    resolved = 'ltx-2.5'
  }
  if (resolved) {
    const spec = getLtxVersionSpec(resolved)
    if (!spec.operational) {
      throw new Error(`LTX_VERSION_UNAVAILABLE: A versão "${resolved}" não está operacional (${spec.operationalReason ?? 'integração ausente'}).`)
    }
    return resolved
  }
  throw new Error(
    `LTX_VERSION_INVALID: Versão LTX "${String(raw)}" não suportada. Escolha explicitamente "ltx-2.3" ou "ltx-2.5" (sem fallback silencioso).`,
  )
}
