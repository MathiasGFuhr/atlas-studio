import fs from 'node:fs'
import path from 'node:path'
import {
  FLOW_COMPAT_REVISIONS,
  LATEST_FLOW_COMPAT_REVISION,
  REQUIRED_CAPABILITIES_FOR_IMAGE_GENERATION,
  SELFTEST_CHECK_TO_CAPABILITIES,
  isKnownFlowCompatRevision,
  rulesForRevision,
  type FlowCapabilityId,
  type FlowCompatRevision,
} from './flowCompatRegistry'

/**
 * Atlas Flow Compatibility Engine.
 *
 * Camada central que evolui (sem reconstruir) os mecanismos existentes: o hook ESM versionado, o `/selftest` do
 * FlowPilot e a interrupção segura do `FlowReferenceGenerationService`. Responsabilidades:
 *  - registro versionado de regras (ver `flowCompatRegistry.ts`) e identificação de capacidades disponíveis;
 *  - diagnóstico automático que SEPARA incompatibilidade real de problemas de sessão, navegação, carregamento e estado;
 *  - detecção de ambiguidade (nunca clicar quando há mais de um candidato);
 *  - validação OBRIGATÓRIA antes de ativar uma revisão, com histórico, rollback e telemetria persistentes;
 *  - interrupção segura persistente quando a incompatibilidade se repete;
 *  - brief estruturado para diagnóstico assistido pelo Antigravity (que nunca ativa nada sozinho).
 *
 * Nenhuma função aqui clica, submete geração ou altera controles financeiros.
 */

export interface FlowSelftestCheck {
  name: string
  passed: boolean
  detail?: string
}

export interface FlowSelftestLike {
  passed: boolean
  checks: FlowSelftestCheck[]
}

export type FlowCapabilityStatus = 'available' | 'unavailable' | 'unknown'

export interface FlowCapabilityReport {
  revision: string
  capabilities: Record<FlowCapabilityId, { status: FlowCapabilityStatus; evidence: string[] }>
  requiredMissing: FlowCapabilityId[]
  requiredUnknown: FlowCapabilityId[]
  allRequiredAvailable: boolean
}

const ALL_CAPABILITIES: FlowCapabilityId[] = [
  'session',
  'navigation',
  'prompt_entry',
  'agent_mode_control',
  'generation_submit',
  'settings_panel',
  'model_selection',
  'output_format',
  'output_count',
  'cost_quote',
  'reference_upload',
  'ingredient_selection',
  'results_download',
  'overlay_hygiene',
]

/** Constrói o relatório de capacidades a partir do `/selftest` (somente leitura). */
export function buildFlowCapabilityReport(
  selftest: FlowSelftestLike | null,
  revision: string,
): FlowCapabilityReport {
  const capabilities = Object.fromEntries(
    ALL_CAPABILITIES.map((id) => [id, { status: 'unknown' as FlowCapabilityStatus, evidence: [] as string[] }]),
  ) as FlowCapabilityReport['capabilities']

  for (const check of selftest?.checks ?? []) {
    for (const cap of SELFTEST_CHECK_TO_CAPABILITIES[check.name] ?? []) {
      const entry = capabilities[cap]
      entry.evidence.push(`${check.name}: ${check.passed ? 'ok' : `FALHOU${check.detail ? ` (${check.detail.split('\n')[0]})` : ''}`}`)
      if (!check.passed) entry.status = 'unavailable'
      else if (entry.status !== 'unavailable') entry.status = 'available'
    }
  }

  const requiredMissing = REQUIRED_CAPABILITIES_FOR_IMAGE_GENERATION.filter(
    (id) => capabilities[id].status === 'unavailable',
  )
  const requiredUnknown = REQUIRED_CAPABILITIES_FOR_IMAGE_GENERATION.filter(
    (id) => capabilities[id].status === 'unknown',
  )
  return {
    revision,
    capabilities,
    requiredMissing,
    requiredUnknown,
    allRequiredAvailable: requiredMissing.length === 0 && requiredUnknown.length === 0,
  }
}

export type FlowIncompatibilityCategory =
  | 'none'
  | 'session'
  | 'navigation'
  | 'page_loading'
  | 'composer_controls_unavailable'
  | 'selector_incompatibility'

export interface FlowFailureClassification {
  category: FlowIncompatibilityCategory
  failedChecks: string[]
  rationale: string
  /** `true` quando só um diagnóstico do DOM consegue distinguir seletor quebrado de estado da interface. */
  needsDomDiagnostic: boolean
}

const COMPOSER_DEPENDENT_CHECKS = new Set([
  'agent-mode-off',
  'selector:settingsTrigger',
  'settings-popover',
  'credit-line',
  'model-menu',
])

/** Diferencia sessão, navegação, carregamento e controles do composer; NÃO presume atualização do Google Flow. */
export function classifyFlowSelftest(selftest: FlowSelftestLike | null): FlowFailureClassification {
  if (!selftest) {
    return {
      category: 'page_loading',
      failedChecks: [],
      rationale: 'Autoteste indisponível (FlowPilot ocupado, fora do ar ou sem resposta); sem evidência de incompatibilidade.',
      needsDomDiagnostic: false,
    }
  }
  const failed = selftest.checks.filter((c) => !c.passed).map((c) => c.name)
  if (failed.length === 0) {
    return { category: 'none', failedChecks: [], rationale: 'Todas as verificações passaram.', needsDomDiagnostic: false }
  }
  if (failed.includes('signed-in')) {
    return {
      category: 'session',
      failedChecks: failed,
      rationale: 'Sessão do Google Flow não autenticada no perfil do FlowPilot; não é incompatibilidade de seletores.',
      needsDomDiagnostic: false,
    }
  }
  if (failed.includes('project')) {
    return {
      category: 'navigation',
      failedChecks: failed,
      rationale: 'Falha ao listar/abrir projeto; problema de navegação ou carregamento, não de seletores do composer.',
      needsDomDiagnostic: false,
    }
  }
  if (failed.includes('selector:promptBox') && failed.includes('selector:submitButton')) {
    return {
      category: 'page_loading',
      failedChecks: failed,
      rationale: 'Caixa de prompt e botão de geração ausentes juntos: página possivelmente não carregou; repetir antes de concluir.',
      needsDomDiagnostic: false,
    }
  }
  if (failed.every((name) => COMPOSER_DEPENDENT_CHECKS.has(name))) {
    return {
      category: 'composer_controls_unavailable',
      failedChecks: failed,
      rationale:
        'Prompt, geração e ingredientes OK, mas os controles do composer clássico (configurações/modelo/custo) não respondem. A causa pode ser seletor alterado OU o composer clássico oculto por estado da interface (ex.: modo agente); exige diagnóstico do DOM.',
      needsDomDiagnostic: true,
    }
  }
  return {
    category: 'selector_incompatibility',
    failedChecks: failed,
    rationale: `Seletores obrigatórios ausentes com a página carregada: ${failed.join(', ')}.`,
    needsDomDiagnostic: true,
  }
}

export interface FlowDomButtonLike {
  ariaLabel: string | null
  ariaPressed?: string | null
  text?: string
  chain?: string
}

export interface FlowDomInventoryLike {
  customTags: string[]
  promptBoxButtons: FlowDomButtonLike[]
}

export type ComposerDiagnosisCause =
  | 'agent_mode_on_selector_mismatch'
  | 'agent_mode_on'
  | 'classic_composer_present'
  | 'unknown'

export interface ComposerDiagnosis {
  cause: ComposerDiagnosisCause
  evidence: string[]
  /** O seletor da revisão anterior encontraria o interruptor? (`name: "Agent"` exato) */
  v5AgentToggleWouldMatch: boolean
  /** O seletor da revisão atual encontraria o interruptor? (estrutura OU nome semântico) */
  v6AgentToggleWouldMatch: boolean
  /** Quantidade de candidatos ao interruptor; > 1 é ambíguo e proíbe clique. */
  agentToggleCandidates: number
  ambiguous: boolean
}

/** Decide, com base em evidência estrutural do DOM, por que o composer clássico não está disponível. */
export function diagnoseComposerFromInventory(inv: FlowDomInventoryLike): ComposerDiagnosis {
  const evidence: string[] = []
  const hasAgentComposer = inv.customTags.includes('flow-creative-agent-prompt-box')
  const hasSwitchTag = inv.customTags.includes('flow-agent-mode-switch')
  const inSwitch = inv.promptBoxButtons.filter((b) => (b.chain ?? '').includes('flow-agent-mode-switch'))
  const byName = inv.promptBoxButtons.filter((b) => /^(?:flow\s+)?agent$/i.test((b.ariaLabel ?? '').trim()))
  const candidates = new Set([...inSwitch, ...byName])
  const v5Match = inv.promptBoxButtons.some((b) => b.ariaLabel === 'Agent')
  const v6Match = candidates.size > 0
  if (hasAgentComposer) evidence.push('Elemento flow-creative-agent-prompt-box presente (composer de agente).')
  if (hasSwitchTag) evidence.push('Elemento flow-agent-mode-switch presente.')
  for (const b of candidates) {
    evidence.push(`Botão do interruptor: aria-label="${b.ariaLabel}" aria-pressed="${b.ariaPressed ?? 'null'}".`)
  }
  const pressed = [...candidates].some((b) => b.ariaPressed === 'true')
  const ambiguous = candidates.size > 1

  let cause: ComposerDiagnosisCause = 'unknown'
  if (hasAgentComposer && pressed) {
    cause = v5Match ? 'agent_mode_on' : 'agent_mode_on_selector_mismatch'
  } else if (!hasAgentComposer && !pressed) {
    cause = 'classic_composer_present'
  }
  return {
    cause,
    evidence,
    v5AgentToggleWouldMatch: v5Match,
    v6AgentToggleWouldMatch: v6Match,
    agentToggleCandidates: candidates.size,
    ambiguous,
  }
}

/** Ambiguidade: só é seguro agir quando há exatamente UM candidato semântico. */
export function isSelectorSafeToUse(candidateCount: number): { safe: boolean; reason: string } {
  if (candidateCount === 1) return { safe: true, reason: 'Exatamente um candidato.' }
  if (candidateCount === 0) return { safe: false, reason: 'Nenhum candidato encontrado; clique proibido.' }
  return { safe: false, reason: `${candidateCount} candidatos (ambíguo); clique proibido.` }
}

// ------------------------------------------------------------------------------------------------
// Validação obrigatória, histórico, rollback, bloqueio persistente e telemetria
// ------------------------------------------------------------------------------------------------

export interface FlowCompatValidationEvidence {
  revision: string
  validatedAt: string
  selftestPassed: boolean
  allRequiredCapabilitiesAvailable: boolean
  requiredMissing: string[]
  /** A validação NUNCA envia geração: deve ser literalmente `true`. */
  noGenerationSubmitted: boolean
  creditsSpent: number
  flowPilotVersion?: string | null
  appliedRules?: string[]
  unmatchedRules?: string[]
}

export type FlowCompatHistoryAction =
  | 'activated'
  | 'activation_rejected'
  | 'rolled_back'
  | 'blocked'
  | 'check_failed'
  | 'check_passed'

export interface FlowCompatHistoryEntry {
  at: string
  action: FlowCompatHistoryAction
  revision: string
  previousRevision?: string
  reason?: string
  category?: FlowIncompatibilityCategory
  failedChecks?: string[]
  evidence?: FlowCompatValidationEvidence
}

export interface FlowCompatState {
  schema: 1
  /** Revisão que o Atlas injeta no FlowPilot. Começa na linha de base validada (`selector-v5`). */
  activeRevision: FlowCompatRevision
  consecutiveFailures: number
  lastFailure: { at: string; category: FlowIncompatibilityCategory; failedChecks: string[]; revision: string } | null
  blocked: { since: string; reason: string; category: FlowIncompatibilityCategory; revision: string } | null
  history: FlowCompatHistoryEntry[]
}

export const FLOW_COMPAT_BASELINE_REVISION: FlowCompatRevision = 'selector-v5'
const BLOCKING_CATEGORIES: ReadonlySet<FlowIncompatibilityCategory> = new Set([
  'composer_controls_unavailable',
  'selector_incompatibility',
])
export const FLOW_COMPAT_BLOCK_AFTER_CONSECUTIVE_FAILURES = 2

export function validateActivationEvidence(
  evidence: FlowCompatValidationEvidence | null | undefined,
  revision: string,
): string[] {
  const problems: string[] = []
  if (!evidence) return ['Evidência de validação ausente.']
  if (evidence.revision !== revision) problems.push(`Evidência é da revisão "${evidence.revision}", não de "${revision}".`)
  if (!evidence.selftestPassed) problems.push('O autoteste de compatibilidade não passou.')
  if (!evidence.allRequiredCapabilitiesAvailable || evidence.requiredMissing.length > 0) {
    problems.push(`Capacidades obrigatórias indisponíveis: ${evidence.requiredMissing.join(', ') || 'não comprovadas'}.`)
  }
  if (evidence.noGenerationSubmitted !== true) problems.push('A validação precisa provar que nenhuma geração foi submetida.')
  if (evidence.creditsSpent !== 0) problems.push('A validação não pode consumir créditos.')
  if ((evidence.unmatchedRules ?? []).length > 0) {
    problems.push(`Regras do hook não casaram: ${(evidence.unmatchedRules ?? []).join(', ')}.`)
  }
  return problems
}

export class FlowCompatStore {
  private readonly dir: string
  private readonly stateFile: string
  private readonly telemetryFile: string

  constructor(dir: string) {
    this.dir = dir
    this.stateFile = path.join(dir, 'state.json')
    this.telemetryFile = path.join(dir, 'telemetry.jsonl')
  }

  getDir(): string {
    return this.dir
  }

  private freshState(): FlowCompatState {
    return {
      schema: 1,
      activeRevision: FLOW_COMPAT_BASELINE_REVISION,
      consecutiveFailures: 0,
      lastFailure: null,
      blocked: null,
      history: [],
    }
  }

  load(): FlowCompatState {
    try {
      const parsed = JSON.parse(fs.readFileSync(this.stateFile, 'utf8')) as Partial<FlowCompatState>
      if (parsed.schema === 1 && parsed.activeRevision && isKnownFlowCompatRevision(parsed.activeRevision)) {
        return { ...this.freshState(), ...parsed } as FlowCompatState
      }
    } catch {
      /* estado ausente ou ilegível => linha de base */
    }
    return this.freshState()
  }

  private save(state: FlowCompatState): void {
    fs.mkdirSync(this.dir, { recursive: true })
    const tmp = `${this.stateFile}.${process.pid}.tmp`
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf8')
    fs.renameSync(tmp, this.stateFile)
  }

  appendTelemetry(event: Record<string, unknown>): void {
    try {
      fs.mkdirSync(this.dir, { recursive: true })
      fs.appendFileSync(this.telemetryFile, `${JSON.stringify({ at: new Date().toISOString(), ...event })}\n`, 'utf8')
    } catch {
      /* telemetria nunca interrompe o fluxo */
    }
  }

  getActiveRevision(): FlowCompatRevision {
    return this.load().activeRevision
  }

  isBlocked(): FlowCompatState['blocked'] {
    return this.load().blocked
  }

  /** Registra o resultado de uma checagem de compatibilidade; bloqueia de forma persistente após falhas repetidas. */
  recordCheck(input: {
    compatible: boolean
    category: FlowIncompatibilityCategory
    failedChecks: string[]
    revision: string
    nowIso?: string
  }): FlowCompatState {
    const now = input.nowIso ?? new Date().toISOString()
    const state = this.load()
    if (input.compatible) {
      state.consecutiveFailures = 0
      state.lastFailure = null
      state.history.push({ at: now, action: 'check_passed', revision: input.revision })
    } else {
      state.consecutiveFailures += 1
      state.lastFailure = { at: now, category: input.category, failedChecks: input.failedChecks, revision: input.revision }
      state.history.push({
        at: now,
        action: 'check_failed',
        revision: input.revision,
        category: input.category,
        failedChecks: input.failedChecks,
      })
      if (
        !state.blocked &&
        BLOCKING_CATEGORIES.has(input.category) &&
        state.consecutiveFailures >= FLOW_COMPAT_BLOCK_AFTER_CONSECUTIVE_FAILURES
      ) {
        state.blocked = {
          since: now,
          reason: `Incompatibilidade persistente (${input.category}): ${input.failedChecks.join(', ')}`,
          category: input.category,
          revision: input.revision,
        }
        state.history.push({ at: now, action: 'blocked', revision: input.revision, category: input.category, reason: state.blocked.reason })
      }
    }
    this.save(state)
    this.appendTelemetry({ type: 'compat_check', ...input })
    return state
  }

  /** Ativa uma revisão SOMENTE com evidência de validação completa (autoteste, capacidades, zero geração, zero crédito). */
  activateRevision(revision: string, evidence: FlowCompatValidationEvidence): FlowCompatState {
    if (!isKnownFlowCompatRevision(revision)) {
      throw new Error(`REVISION_UNKNOWN: "${revision}" não existe no registro versionado.`)
    }
    const state = this.load()
    const problems = validateActivationEvidence(evidence, revision)
    const now = new Date().toISOString()
    if (problems.length > 0) {
      state.history.push({ at: now, action: 'activation_rejected', revision, reason: problems.join(' | '), evidence })
      this.save(state)
      this.appendTelemetry({ type: 'activation_rejected', revision, problems })
      throw new Error(`REVISION_VALIDATION_REQUIRED: ${problems.join(' ')}`)
    }
    const previous = state.activeRevision
    state.activeRevision = revision
    state.consecutiveFailures = 0
    state.lastFailure = null
    state.blocked = null
    state.history.push({ at: now, action: 'activated', revision, previousRevision: previous, evidence })
    this.save(state)
    this.appendTelemetry({ type: 'revision_activated', revision, previous })
    return state
  }

  /** Rollback para qualquer revisão conhecida (ex.: voltar a `selector-v5`), registrado no histórico. */
  rollbackTo(revision: string, reason: string): FlowCompatState {
    if (!isKnownFlowCompatRevision(revision)) {
      throw new Error(`REVISION_UNKNOWN: "${revision}" não existe no registro versionado.`)
    }
    if (reason.trim().length < 5) throw new Error('ROLLBACK_REASON_REQUIRED: informe o motivo do rollback.')
    const state = this.load()
    const previous = state.activeRevision
    state.activeRevision = revision
    state.consecutiveFailures = 0
    state.lastFailure = null
    state.blocked = null
    state.history.push({
      at: new Date().toISOString(),
      action: 'rolled_back',
      revision,
      previousRevision: previous,
      reason: reason.trim(),
    })
    this.save(state)
    this.appendTelemetry({ type: 'revision_rolled_back', revision, previous, reason })
    return state
  }
}

/** Brief estruturado para o diagnóstico assistido pelo Antigravity. O agente PROPÕE; a ativação exige validação. */
export function buildAntigravityCompatBrief(input: {
  generatedAtIso: string
  activeRevision: string
  classification: FlowFailureClassification
  capabilityReport: FlowCapabilityReport
  composerDiagnosis?: ComposerDiagnosis | null
  selftestChecks: FlowSelftestCheck[]
}): string {
  const rules = rulesForRevision((isKnownFlowCompatRevision(input.activeRevision) ? input.activeRevision : LATEST_FLOW_COMPAT_REVISION))
  const lines: string[] = []
  lines.push('# Diagnóstico de compatibilidade do Google Flow (assistido pelo Antigravity)')
  lines.push('')
  lines.push(`Gerado em ${input.generatedAtIso} · revisão ativa: \`${input.activeRevision}\``)
  lines.push('')
  lines.push('## Classificação automática')
  lines.push(`- Categoria: **${input.classification.category}**`)
  lines.push(`- Verificações com falha: ${input.classification.failedChecks.join(', ') || 'nenhuma'}`)
  lines.push(`- Justificativa: ${input.classification.rationale}`)
  if (input.composerDiagnosis) {
    lines.push('')
    lines.push('## Diagnóstico do DOM')
    lines.push(`- Causa: **${input.composerDiagnosis.cause}**`)
    lines.push(`- Seletor v5 do interruptor casaria: ${input.composerDiagnosis.v5AgentToggleWouldMatch ? 'sim' : 'não'}; v6: ${input.composerDiagnosis.v6AgentToggleWouldMatch ? 'sim' : 'não'}`)
    lines.push(`- Candidatos ao interruptor: ${input.composerDiagnosis.agentToggleCandidates}${input.composerDiagnosis.ambiguous ? ' (AMBÍGUO)' : ''}`)
    for (const e of input.composerDiagnosis.evidence) lines.push(`- ${e}`)
  }
  lines.push('')
  lines.push('## Capacidades obrigatórias')
  lines.push(`- Ausentes: ${input.capabilityReport.requiredMissing.join(', ') || 'nenhuma'}`)
  lines.push(`- Não comprovadas: ${input.capabilityReport.requiredUnknown.join(', ') || 'nenhuma'}`)
  lines.push('')
  lines.push('## Verificações do autoteste')
  for (const c of input.selftestChecks) lines.push(`- ${c.passed ? 'OK' : 'FALHA'} ${c.name}${c.detail ? ` — ${c.detail.split('\n')[0]}` : ''}`)
  lines.push('')
  lines.push('## Regras ativas na revisão')
  for (const r of rules) lines.push(`- \`${r.ruleId}\` (${r.introducedIn}): ${r.description}`)
  lines.push('')
  lines.push('## Restrições obrigatórias para qualquer correção proposta')
  lines.push('- Nenhum clique especulativo; só agir com exatamente 1 candidato semântico.')
  lines.push('- Nunca clicar em "Start generation", nunca submeter prompt, nunca alterar controles financeiros.')
  lines.push('- Não presumir atualização do Google Flow sem evidência (distinguir sessão, navegação, carregamento e estado da interface).')
  lines.push('- A correção só é ativada após `validate` (autoteste verde, capacidades obrigatórias, zero geração, zero crédito); manter rollback disponível.')
  return lines.join('\n')
}

export { FLOW_COMPAT_REVISIONS }
