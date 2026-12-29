/**
 * Atlas Studio — Creative Runtime & Professional Toolkit (Fase 1)
 * Contratos centrais de manifestos de recursos criativos, políticas de licença,
 * avaliação de ferramentas desconhecidas e descoberta dinâmica de runtime.
 */

export type CreativeResourceCategory =
  | 'library'
  | 'executable'
  | 'composition_engine'
  | 'ai_model'
  | 'mcp_server'
  | 'adapter'
  | 'dependency'
  | 'execution_env'
  | 'creative_script'
  | 'render_output'
  | 'external_asset'
  | 'temp_workspace'
  | 'typography_resource'

/** Estados oficiais expostos também na UI Creative Toolkit (Seção 29). */
export type CreativeResourceState =
  | 'available'
  | 'preparing'
  | 'validating'
  | 'ready'
  | 'update_available'
  | 'unavailable_in_env'

export type CreativeValidationState =
  | 'unvalidated'
  | 'validating'
  | 'validated'
  | 'failed'
  | 'stale'

export type CreativeLicensePolicyStatus =
  | 'approved_commercial'
  | 'approved_child_process'
  | 'conditional_attribution'
  | 'restricted_non_commercial'
  | 'forbidden'

export type CreativeRuntimeBoundary =
  | 'in_process'
  | 'child_process'
  | 'isolated_venv'
  | 'isolated_node_env'
  | 'electron_sandbox'
  | 'remote_gpu'
  | 'asset'

export type CreativeResourcePermission =
  | 'read_project_assets'
  | 'write_production_outputs'
  | 'read_runtime_cache'
  | 'write_runtime_cache'
  | 'spawn_isolated_worker'
  | 'network_download_verified'
  | 'network_readonly_api'
  | 'paid_flow_credits'
  | 'paid_runpod_gpu'
  | 'timeline_patch_via_mcp'

export interface CreativeResourceRequirements {
  os: Array<'win32' | 'darwin' | 'linux'>
  minRamGb: number
  minVramGb?: number
  gpuPreferred?: boolean
  gpuRequired?: boolean
  estimatedDiskMb: number
  runtimeBoundary: CreativeRuntimeBoundary
  pythonVersion?: string
  nodeVersion?: string
}

export interface CreativeResourceCompatibility {
  windows: boolean
  electronCompatible: boolean
  headlessCapable: boolean
  multiProjectShareable: boolean
  localCpuCapable: boolean
  notes: string
}

export interface CreativeOperationalCost {
  kind: 'free_local' | 'free_api' | 'metered_credits' | 'metered_gpu_usd'
  requiresExplicitAuthorization: boolean
  maxUsdPerHour?: number | null
  note: string
}

/**
 * Manifesto completo obrigatório para cada recurso gerenciado pelo Atlas Creative Runtime (Seção 3).
 */
export interface CreativeResourceManifest {
  id: string
  name: string
  category: CreativeResourceCategory
  version: string
  installedVersion: string | null
  officialOrigin: string
  license: string
  licensePolicy: CreativeLicensePolicyStatus
  capabilities: string[]
  requirements: CreativeResourceRequirements
  dependencies: string[]
  compatibility: CreativeResourceCompatibility
  installState: CreativeResourceState
  validationState: CreativeValidationState
  permissions: CreativeResourcePermission[]
  operationalCost: CreativeOperationalCost
  /** Distinção rigorosa exigida para relatório e governança (Seção 33). */
  maturity: {
    installed: boolean
    integrated: boolean
    validated: boolean
    productionReady: boolean
  }
  installedPath: string | null
  installedSizeBytes: number | null
  sha256: string | null
  lastValidatedAt: string | null
  lastValidationDetail: string | null
  updateAvailable: boolean
  latestKnownVersion: string | null
  installableOnDemand: boolean
  reusesExistingAtlasComponent?: string | null
}

export interface CreativeRuntimeHardwareProfile {
  platform: string
  arch: string
  cpuModel: string
  cpuCores: number
  ramTotalGb: number
  ramFreeGb: number
  gpuName: string | null
  gpuVramMb: number | null
  gpuDriverVersion: string | null
  runtimeDriveFreeGb: number | null
  nodeVersion: string
  pythonAvailable: boolean
  pythonVersion: string | null
  uvAvailable: boolean
  chromiumAvailable: boolean
  chromiumPath: string | null
  blenderAvailable: boolean
  blenderPath: string | null
}

export interface CreativeRuntimePaths {
  rootDir: string
  envsDir: string
  pythonVisionEnvDir: string
  nodeMotionEnvDir: string
  remotionEnvDir: string
  cacheDir: string
  uvCacheDir: string
  npmCacheDir: string
  modelsDir: string
  assetsDir: string
  fontsDir: string
  lutsDir: string
  texturesDir: string
  toolsDir: string
  registryDir: string
  registryStateFile: string
  jobsDir: string
  workspacesDir: string
  demosDir: string
}

export interface CreativeRuntimeDiscoveryQuery {
  category?: CreativeResourceCategory
  capability?: string
  onlyReady?: boolean
  onlyInstalled?: boolean
  freeOnly?: boolean
  includeUnavailable?: boolean
}

export interface CreativeRuntimeSummary {
  totalResources: number
  installedCount: number
  integratedCount: number
  validatedCount: number
  productionReadyCount: number
  readyCount: number
  availableToPrepareCount: number
  unavailableCount: number
  totalInstalledBytes: number
}

export interface CreativeRuntimeSnapshot {
  schemaVersion: 1
  generatedAt: string
  runtimeHome: string
  paths: CreativeRuntimePaths
  hardware: CreativeRuntimeHardwareProfile
  resources: CreativeResourceManifest[]
  summary: CreativeRuntimeSummary
}

export interface UnknownToolEvaluationInput {
  name: string
  version: string
  officialOrigin: string
  license: string
  runtimeBoundary: CreativeRuntimeBoundary
  dependencies: string[]
  requestedPermissions: CreativeResourcePermission[]
  capabilities: string[]
  requiresAdminPrivileges?: boolean
  modifiesGlobalPath?: boolean
  usesRemoteTelemetry?: boolean
}

export interface UnknownToolEvaluationResult {
  approvedForAutoGrant: false
  eligibleForUserApproval: boolean
  licensePolicy: CreativeLicensePolicyStatus
  riskLevel: 'low' | 'medium' | 'high' | 'blocked'
  blockers: string[]
  warnings: string[]
  requiredUserChecks: string[]
}

const FORBIDDEN_TOOL_PATTERNS: Array<{ rx: RegExp; reason: string }> = [
  { rx: /\bessentia\b/i, reason: 'Essentia usa GNU AGPLv3, incompatível com uso comercial no Atlas Studio.' },
  { rx: /\bexecute_ffmpeg\b/i, reason: 'Execução arbitrária de linha de comando FFmpeg não é permitida.' },
  { rx: /\byoutube[-_ ]?(dl|rip|downloader)\b|\byt-dlp\b/i, reason: 'Download não licenciado de plataformas de terceiros é proibido.' },
]

/**
 * Avalia estritamente a política de licença comercial conforme fronteira de execução.
 * - MIT, Apache-2.0, BSD, ISC, CC0, SIL OFL, Public Domain, Pexels/Pixabay, GSAP Standard -> aprovadas.
 * - GPLv3 -> aprovada APENAS como processo filho isolado (`child_process` ou `remote_gpu`), nunca linkada in-process.
 * - LGPLv3 -> evitada no instalador principal; só condicional em processo isolado.
 * - AGPLv3 / CC-BY-NC / Non-Commercial -> BLOQUEADAS para produção comercial.
 */
export function evaluateLicensePolicy(
  license: string,
  boundary: CreativeRuntimeBoundary,
): CreativeLicensePolicyStatus {
  const raw = String(license ?? '').trim()
  if (!raw) return 'forbidden'
  const lower = raw.toLowerCase()

  if (/\bagpl\b|gnu\s+agpl|affero/i.test(lower)) {
    return 'forbidden'
  }
  if (/cc-?by-?nc|non[- ]?commercial|nc-?4\.0|nc-?3\.0|academic\s+only|research\s+only/i.test(lower)) {
    return 'restricted_non_commercial'
  }
  if (/\bremotion\b/i.test(lower)) {
    return boundary === 'isolated_node_env' || boundary === 'child_process'
      ? 'approved_commercial'
      : 'conditional_attribution'
  }
  if (/\blgpl\b/i.test(lower)) {
    return boundary === 'child_process' || boundary === 'isolated_venv' || boundary === 'remote_gpu'
      ? 'approved_child_process'
      : 'forbidden'
  }
  if (/\bgpl\b/i.test(lower)) {
    return boundary === 'child_process' || boundary === 'remote_gpu'
      ? 'approved_child_process'
      : 'forbidden'
  }
  if (/cc-?by(?!-?nc)|attribution/i.test(lower)) {
    return 'conditional_attribution'
  }
  if (
    /\bmit\b|\bapache[- ]?2(\.0)?\b|\bbsd\b|\bisc\b|\bpsf\b|\bcc0\b|public\s+domain|\bsil\s+ofl\b|\bofl[- ]?1\.1\b|pexels|pixabay|gsap\s+standard|atlas\s+studio|proprietary|google\s+flow\s+official/i.test(
      lower,
    )
  ) {
    return 'approved_commercial'
  }
  return 'restricted_non_commercial'
}

/**
 * Avalia uma ferramenta desconhecida antes de qualquer instalação ou permissão (Seção 4).
 * Invariante de segurança: `approvedForAutoGrant` é SEMPRE `false`.
 */
export function evaluateUnknownToolProposal(
  input: UnknownToolEvaluationInput,
): UnknownToolEvaluationResult {
  const blockers: string[] = []
  const warnings: string[] = []
  const requiredUserChecks: string[] = [
    'Confirmar origem oficial e integridade (hash SHA-256 ou versão fixada).',
    'Confirmar permissões solicitadas dentro do Creative Sandbox.',
  ]

  const corpus = `${input.name} ${input.officialOrigin} ${input.capabilities.join(' ')} ${input.dependencies.join(' ')}`
  for (const rule of FORBIDDEN_TOOL_PATTERNS) {
    if (rule.rx.test(corpus)) {
      blockers.push(rule.reason)
    }
  }

  let validOrigin = false
  try {
    const parsed = new URL(input.officialOrigin)
    validOrigin = parsed.protocol === 'https:'
  } catch {
    validOrigin = false
  }
  if (!validOrigin) {
    blockers.push('Origem oficial deve ser uma URL HTTPS verificável.')
  }

  if (!input.version.trim() || /^(latest|\*|main|master)$/i.test(input.version.trim())) {
    blockers.push('Versão deve ser explicitamente fixada (versões flutuantes como "latest" ou "*" são bloqueadas).')
  }

  const licensePolicy = evaluateLicensePolicy(input.license, input.runtimeBoundary)
  if (licensePolicy === 'forbidden' || licensePolicy === 'restricted_non_commercial') {
    blockers.push(`Licença "${input.license}" incompatível com produção comercial na fronteira "${input.runtimeBoundary}".`)
  } else if (licensePolicy === 'conditional_attribution') {
    warnings.push('Licença exige registro automático de atribuição nos créditos/proveniência da produção.')
  }

  if (input.requiresAdminPrivileges) {
    blockers.push('Ferramenta exige privilégios administrativos (proibido pelo Creative Runtime).')
  }
  if (input.modifiesGlobalPath) {
    blockers.push('Ferramenta altera o PATH global do sistema (proibido; usar ambiente isolado).')
  }
  if (input.usesRemoteTelemetry) {
    warnings.push('Ferramenta possui telemetria remota — exigir desativação explícita antes da execução.')
  }
  if (
    input.requestedPermissions.includes('paid_flow_credits') ||
    input.requestedPermissions.includes('paid_runpod_gpu')
  ) {
    requiredUserChecks.push('Autorização financeira explícita exigida antes de consumir créditos ou GPU.')
  }

  const riskLevel: UnknownToolEvaluationResult['riskLevel'] =
    blockers.length > 0
      ? 'blocked'
      : input.requestedPermissions.includes('network_download_verified') ||
          input.requestedPermissions.includes('spawn_isolated_worker')
        ? 'medium'
        : warnings.length > 0
          ? 'medium'
          : 'low'

  return {
    approvedForAutoGrant: false,
    eligibleForUserApproval: blockers.length === 0,
    licensePolicy,
    riskLevel,
    blockers,
    warnings,
    requiredUserChecks,
  }
}

export const RESOURCE_STATE_LABELS_PT: Record<CreativeResourceState, string> = {
  available: 'Disponível',
  preparing: 'Preparando',
  validating: 'Validando',
  ready: 'Pronta',
  update_available: 'Atualização disponível',
  unavailable_in_env: 'Indisponível neste ambiente',
}
