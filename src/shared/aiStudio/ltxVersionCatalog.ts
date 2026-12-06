/**
 * Catálogo operacional de presets LTX validados e aprovados no Atlas Studio.
 *
 * Somente os presets efetivamente validados e aprovados em avaliação humana ficam disponíveis:
 * - `ltx-2.3-hq-a`: LTX-2.3 High Quality HQ-A (1600×896 · padrão recomendado)
 * - `ltx-2.3`: LTX-2.3 Original (1280×704 · referência positiva de lipsync)
 *
 * O LTX-2.5 foi removido da operação após validação controlada de lipsync. Produções legadas
 * criadas anteriormente continuam abrindo sem perda de mídias e usam LTX-2.3 para gerações futuras.
 */

import { getBuiltInComfyWorkflowTemplate } from '../comfyWorkflows'
import {
  LTX_2_3_DEFAULT_TEMP_GPU_PRIORITY,
  LTX_2_3_OFFICIAL_DOCKER_IMAGE,
  LTX_2_3_PERSISTENT_VOLUME_NAME,
  LTX_2_3_VERIFIED_MODEL_MANIFEST,
  type LtxVerifiedModelAsset,
} from './ltx23Provisioning'
import type { LtxSupportedVersion } from './ltxPerformancePromptEngine'

export type LtxOperationalPresetId = LtxSupportedVersion

export interface LtxCutDurationBounds {
  minSec: number
  recommendedMinSec: number
  recommendedMaxSec: number
  defaultTargetSec: number
  /** Limite máximo declarado no catálogo do workflow (validação audiovisual real ocorre em P09/P10). */
  catalogMaxSec?: number
  /** Alias mantido por compatibilidade com contratos existentes; corresponde ao limite declarado no catálogo. */
  maxValidatedSec: number
  /** Limite máximo já comprovado em renderização audiovisual real do piloto (nulo até P09/P10). */
  realRenderValidatedMaxSec?: number | null
  limitBasis?: 'catalog_declared_pending_real_render' | 'real_render_validated'
  note: string
}

export interface LtxVersionCatalogEntry {
  preset: LtxSupportedVersion
  label: string
  shortLabel: string
  description: string
  resolutionLabel: string
  minimumVramGb: number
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
  cutDurationBounds: LtxCutDurationBounds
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
  const modelsTotalGib = sumGib(LTX_2_3_VERIFIED_MODEL_MANIFEST)

  if (preset === 'ltx-2.3') {
    const templateOk = hasValidBuiltInTemplate('ltx-2.3')
    const operational = templateOk && LTX_2_3_VERIFIED_MODEL_MANIFEST.length > 0 && Boolean(LTX_2_3_OFFICIAL_DOCKER_IMAGE)
    return {
      preset: 'ltx-2.3',
      label: 'LTX-2.3 Original (1280×704)',
      shortLabel: 'LTX-2.3 Original',
      description:
        'Workflow nativo LTX-2.3 22B Dev FP8 (1280×704) validado como referência positiva de lipsync perfeito. Mais leve e rápido (5 modelos públicos, sem HF_TOKEN).',
      resolutionLabel: '1280×704',
      minimumVramGb: 24,
      operational,
      operationalReason: operational ? null : 'Template ou manifesto oficial LTX-2.3 Original indisponível.',
      isDefault: false,
      workflowFile: 'ltx-2.3-ia2v.api.json',
      dockerImage: LTX_2_3_OFFICIAL_DOCKER_IMAGE,
      modelsCount: LTX_2_3_VERIFIED_MODEL_MANIFEST.length,
      modelsTotalGib,
      requiresGatedHfToken: false,
      minimumStorageGb: 70,
      recommendedStorageGb: 80,
      supportsNetworkVolume: true,
      defaultVolumeName: LTX_2_3_PERSISTENT_VOLUME_NAME,
      compatibleGpus: LTX_2_3_DEFAULT_TEMP_GPU_PRIORITY,
      defaultFps: 24,
      durationRuleLabel: 'floor(áudio) + 1 s (corte exato no áudio + syncOffsetSec)',
      cutDurationBounds: {
        minSec: 4,
        recommendedMinSec: 6,
        recommendedMaxSec: 20,
        defaultTargetSec: 14,
        catalogMaxSec: 30,
        maxValidatedSec: 30,
        realRenderValidatedMaxSec: null,
        limitBasis: 'catalog_declared_pending_real_render',
        note: 'LTX-2.3 Original (1280×704): faixa declarada no catálogo de 4 s a 30 s (qualidade audiovisual em cortes longos sujeita à validação real em P09/P10).',
      },
      audioConfigSummary: 'WAV 44.1/48 kHz recortado com margem acústica + alinhamento por syncOffsetSec',
      promptEngineeringProfile: 'Performance vocal/instrumental LTX-2.3 v2 (articulação labial fiel sem cortes bruscos)',
      estimatedProvisioningMinutes: 6,
      estimatedRenderMinutesPerScene: 2,
      noSilentFallback: true,
    }
  }

  const templateOk = hasValidBuiltInTemplate('ltx-2.3-hq-a')
  const operational = templateOk && LTX_2_3_VERIFIED_MODEL_MANIFEST.length > 0 && Boolean(LTX_2_3_OFFICIAL_DOCKER_IMAGE)
  return {
    preset: 'ltx-2.3-hq-a',
    label: 'LTX-2.3 High Quality HQ-A (1600×896 · Recomendado)',
    shortLabel: 'LTX-2.3 HQ-A',
    description:
      'Preset independente LTX-2.3 em alta definição (1600×896, Dev FP8 + LoRAs, Euler, CFG 1, 8+3 steps, VAEDecodeTiled). LipSync validado com máxima nitidez facial (5 modelos públicos, sem HF_TOKEN).',
    resolutionLabel: '1600×896',
    minimumVramGb: 32,
    operational,
    operationalReason: operational ? null : 'Template ou manifesto oficial LTX-2.3 HQ-A indisponível.',
    isDefault: true,
    workflowFile: 'ltx-2.3-hq-a-ia2v.api.json',
    dockerImage: LTX_2_3_OFFICIAL_DOCKER_IMAGE,
    modelsCount: LTX_2_3_VERIFIED_MODEL_MANIFEST.length,
    modelsTotalGib,
    requiresGatedHfToken: false,
    minimumStorageGb: 70,
    recommendedStorageGb: 80,
    supportsNetworkVolume: true,
    defaultVolumeName: LTX_2_3_PERSISTENT_VOLUME_NAME,
    compatibleGpus: LTX_2_3_DEFAULT_TEMP_GPU_PRIORITY,
    defaultFps: 24,
    durationRuleLabel: 'floor(áudio) + 1 s (corte exato no áudio + syncOffsetSec)',
    cutDurationBounds: {
      minSec: 4,
      recommendedMinSec: 6,
      recommendedMaxSec: 18,
      defaultTargetSec: 12,
      catalogMaxSec: 24,
      maxValidatedSec: 24,
      realRenderValidatedMaxSec: null,
      limitBasis: 'catalog_declared_pending_real_render',
      note: 'LTX-2.3 HQ-A (1600×896): faixa declarada no catálogo de 4 s a 24 s (qualidade audiovisual em cortes longos sujeita à validação real em P09/P10).',
    },
    audioConfigSummary: 'WAV 44.1/48 kHz recortado com margem acústica + alinhamento por syncOffsetSec',
    promptEngineeringProfile: 'Performance vocal/instrumental LTX-2.3 HQ-A v2 (articulação labial fiel + alta definição facial)',
    estimatedProvisioningMinutes: 6,
    estimatedRenderMinutesPerScene: 3,
    noSilentFallback: true,
  }
}

/** Lista exclusivamente os presets LTX-2.3 validados e aprovados. */
export function listLtxVersionCatalog(): LtxVersionCatalogEntry[] {
  return [getLtxVersionSpec('ltx-2.3-hq-a'), getLtxVersionSpec('ltx-2.3')]
}

/** Lista apenas presets operacionalmente integrados (para exibição como selecionáveis na UI). */
export function listOperationalLtxVersions(): LtxVersionCatalogEntry[] {
  return listLtxVersionCatalog().filter((entry) => entry.operational)
}

/** Indica se um valor persistido em produção histórica pertence ao LTX-2.5 já removido do sistema. */
export function isLegacyRemovedLtx25Preset(raw: string | null | undefined): boolean {
  if (raw == null) return false
  const clean = String(raw).trim().toLowerCase()
  return (
    clean === 'ltx-2.5' ||
    clean === 'ltx25' ||
    clean === 'ltx_25' ||
    clean === '2.5' ||
    /^ltx[-_]?2[._]?5[_-][a-z0-9_-]+$/.test(clean)
  )
}

/**
 * Valida explicitamente a escolha LTX de uma nova produção ou troca de preset.
 * Aceita exclusivamente os presets aprovados (`ltx-2.3-hq-a` e `ltx-2.3`).
 */
export function assertSupportedLtxPreset(raw: string | null | undefined): LtxSupportedVersion {
  if (raw == null || String(raw).trim() === '') return 'ltx-2.3-hq-a'
  const clean = String(raw).trim().toLowerCase()
  let resolved: LtxSupportedVersion | null = null

  if (
    clean === 'ltx-2.3-hq-a' ||
    clean === 'ltx23-hq-a' ||
    clean === 'ltx_23_hq_a' ||
    clean === 'ltx-2.3-hqa' ||
    clean === 'ltx23-hqa' ||
    clean === 'ltx_23_hqa' ||
    clean === '2.3-hq-a' ||
    clean === 'hq-a' ||
    clean === 'hqa'
  ) {
    resolved = 'ltx-2.3-hq-a'
  } else if (
    clean === 'ltx-2.3' ||
    clean === 'ltx23' ||
    clean === 'ltx_23' ||
    clean === '2.3' ||
    clean === 'ltx-2.3-original' ||
    /^ltx[-_]?2[._]?3[_-][a-z0-9_-]+$/.test(clean)
  ) {
    resolved = 'ltx-2.3'
  } else if (isLegacyRemovedLtx25Preset(clean)) {
    throw new Error(
      'LTX_VERSION_REMOVED: O LTX-2.5 foi removido do Atlas Studio após validação de lipsync. Escolha "ltx-2.3-hq-a" (LTX-2.3 High Quality HQ-A) ou "ltx-2.3" (LTX-2.3 Original).',
    )
  }

  if (resolved) {
    const spec = getLtxVersionSpec(resolved)
    if (!spec.operational) {
      throw new Error(`LTX_VERSION_UNAVAILABLE: O preset "${resolved}" não está operacional (${spec.operationalReason ?? 'integração ausente'}).`)
    }
    return resolved
  }

  throw new Error(
    `LTX_VERSION_INVALID: Preset LTX "${String(raw)}" não suportado. Escolha explicitamente "ltx-2.3-hq-a" ou "ltx-2.3".`,
  )
}

/**
 * Resolve o preset operacional de uma produção já existente no banco SQLite sem quebrar
 * produções históricas salvas anteriormente com `ltx-2.5` (preserva 100% das mídias antigas
 * e direciona futuras gerações para `ltx-2.3-hq-a` até que o usuário escolha outro preset LTX-2.3).
 */
export function resolveProductionLtxPreset(raw: string | null | undefined): LtxSupportedVersion {
  if (isLegacyRemovedLtx25Preset(raw)) return 'ltx-2.3-hq-a'
  return assertSupportedLtxPreset(raw)
}
