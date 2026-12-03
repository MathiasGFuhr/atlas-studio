import {
  isClaudeCanonicalModelId,
  resolveClaudeModelReference,
} from '../../../shared/agents/claude'
import type {
  AgentModelAvailability,
  AgentModelDiscoveryStatus,
  AgentModelInfo,
  AgentModelSource,
  AgentProviderId,
  AgentReasoningEffort,
} from '../../../shared/agents/types'
import { settingsRepository } from '../../repositories/settingsRepository'
import type { ClaudeService } from '../claude/ClaudeService'
import type { AgentModelProvider } from './AgentModelProvider'

/**
 * Adaptador do provedor Claude para o `AgentModelCatalog` unificado do Atlas Studio.
 *
 * - Em modo `anthropic_api`: descobre modelos dinamicamente via `GET /v1/models` (somente leitura, sem custo).
 * - Em modo `claude_cli`: expõe os aliases oficiais suportados pelo Claude Code CLI (`opus`, `sonnet`, `haiku`
 *   + aliases reais de `claude --help`) e preserva qualquer identificador explícito configurado sem marcá-lo
 *   falsamente como indisponível (o CLI não possui subcomando de listagem remota de modelos).
 * - Em falha parcial/total de descoberta: devolve `configuredModelStatus: 'unknown'` (jamais `'unavailable'`).
 * - Níveis de esforço de raciocínio extraídos diretamente de `claude --help` (`--effort`) ou API oficial validada.
 */
export class ClaudeModelProvider implements AgentModelProvider {
  readonly id: AgentProviderId = 'claude'

  constructor(private readonly claudeService: ClaudeService) {}

  async getStatus() {
    const status = this.claudeService.getStatus()
    return {
      version: status.cliVersion ?? (status.activeModality === 'anthropic_api' ? 'anthropic-api' : null),
      connected: status.connected,
      account:
        status.activeModality === 'claude_cli'
          ? status.cliAuth.subscriptionType || status.cliAuth.planTier || status.cliAuth.authMethod || 'Claude Code CLI'
          : status.activeModality === 'anthropic_api'
            ? status.apiKeyMaskedHint || 'Anthropic API'
            : null,
    }
  }

  async getVersion() {
    return this.claudeService.getVersion()
  }

  async getAuthFingerprint() {
    return this.claudeService.getAuthFingerprint()
  }

  async getCurrentModel() {
    const settings = this.readSettings()
    return settings.defaultClaudeModel?.trim() || 'opus'
  }

  async listModels(): Promise<{
    models: AgentModelInfo[]
    source: AgentModelSource
    error?: string | null
    discoveryStatus?: AgentModelDiscoveryStatus
    configuredModelStatus?: AgentModelAvailability
    configuredModelCanonicalId?: string | null
    officialFallback?: string | null
    officialFallbackMessage?: string | null
  }> {
    let status = this.claudeService.getStatus()
    const shouldHealthCheck =
      status.authState === 'initializing' ||
      (status.authState === 'error' && !status.connected) ||
      (status.cliInstalled && !status.cliVersion && status.authState !== 'authenticating')

    if (shouldHealthCheck) {
      const allowApiProbe =
        status.configuredMode === 'anthropic_api' ||
        (!status.cliInstalled && status.apiConfigured)
      status = await this.claudeService.healthCheck({ probeApiModels: allowApiProbe })
    }

    const configured = await this.getCurrentModel()
    const observedResolutions = this.claudeService.getObservedModelResolutions()

    // 1. Modalidade Anthropic API oficial (somente quando explicitamente ativa/selecionada)
    if (
      status.activeModality === 'anthropic_api' ||
      (status.apiConfigured && status.configuredMode === 'anthropic_api')
    ) {
      const apiRes = await this.claudeService.fetchApiModels()
      if (apiRes.ok && apiRes.models.length > 0) {
        const resolved = resolveClaudeModelReference({
          requestedModel: configured,
          availableModels: apiRes.models,
          source: 'api',
          discoveryStatus: 'complete',
          observedResolutions,
        })
        return {
          models: apiRes.models,
          source: 'api',
          discoveryStatus: 'complete',
          configuredModelStatus: resolved.status,
          configuredModelCanonicalId: resolved.canonicalId,
          error: null,
        }
      }

      const cached = this.claudeService.getCachedApiModels()
      if (cached.length > 0) {
        const resolved = resolveClaudeModelReference({
          requestedModel: configured,
          availableModels: cached,
          source: 'cache',
          discoveryStatus: 'partial',
          observedResolutions,
        })
        return {
          models: cached,
          source: 'cache',
          discoveryStatus: 'partial',
          configuredModelStatus: resolved.status === 'unavailable' ? 'unknown' : resolved.status,
          configuredModelCanonicalId: resolved.canonicalId,
          error: apiRes.error,
        }
      }

      return {
        models: [],
        source: 'none',
        discoveryStatus: 'failed',
        configuredModelStatus: 'unknown',
        configuredModelCanonicalId: isClaudeCanonicalModelId(configured) ? configured : null,
        error: apiRes.error || 'Não foi possível consultar o catálogo de modelos na API da Anthropic.',
      }
    }

    // 2. Modalidade Claude Code CLI local (aliases oficiais + resoluções canônicas observadas)
    if (status.cliInstalled) {
      const models = this.claudeService.getCliAliasModels()
      const helpProbeOk = this.claudeService.wasLastHelpProbeOk()
      const resolved = resolveClaudeModelReference({
        requestedModel: configured,
        availableModels: models,
        source: 'catalog',
        discoveryStatus: helpProbeOk ? 'complete' : 'partial',
        observedResolutions,
      })

      if (configured && !models.some((m) => m.id.toLowerCase() === configured.toLowerCase())) {
        models.unshift({
          id: configured,
          label: isClaudeCanonicalModelId(configured)
            ? `${configured} (ID explícito — verificado na execução)`
            : `${configured} (Configurado — não verificável offline)`,
          inputModalities: ['text', 'image'],
          availability: 'unknown',
          canonicalId: isClaudeCanonicalModelId(configured) ? configured : null,
          isAlias: false,
        })
      }

      const partialError =
        status.authState === 'error'
          ? status.diagnosticError || status.message
          : !helpProbeOk && status.diagnostics.some((d) => d.step === 'help' && !d.ok)
            ? 'Leitura de `claude --help` falhou parcialmente; aliases oficiais preservados.'
            : null

      return {
        models,
        source: 'catalog',
        discoveryStatus: helpProbeOk && status.authState !== 'error' ? 'complete' : 'partial',
        configuredModelStatus: resolved.status,
        configuredModelCanonicalId: resolved.canonicalId,
        error: partialError,
      }
    }

    // 3. Sem CLI instalado nem API ativa: nunca marca o modelo configurado como indisponível
    return {
      models: [],
      source: 'none',
      discoveryStatus: 'failed',
      configuredModelStatus: 'unknown',
      configuredModelCanonicalId: isClaudeCanonicalModelId(configured) ? configured : null,
      error: status.diagnosticError || status.message || 'Claude não instalado ou não autenticado.',
    }
  }

  async setDefaultModel(model: string) {
    const id = model.trim()
    if (!id) throw new Error('Modelo Claude inválido.')
    settingsRepository.update({ defaultClaudeModel: id })
  }

  async listReasoningEfforts(_modelId?: string | null): Promise<AgentReasoningEffort[]> {
    const status = this.claudeService.getStatus()
    return status.reasoningEfforts
  }

  async getCurrentReasoningEffort() {
    const settings = this.readSettings()
    return settings.defaultClaudeEffort?.trim() || 'high'
  }

  async setReasoningEffort(effort: string) {
    const id = effort.trim()
    if (!id) throw new Error('Nível de esforço inválido.')
    settingsRepository.update({ defaultClaudeEffort: id })
  }

  private readSettings() {
    try {
      return settingsRepository.get()
    } catch {
      return { defaultClaudeModel: 'opus', defaultClaudeEffort: 'high' }
    }
  }
}
