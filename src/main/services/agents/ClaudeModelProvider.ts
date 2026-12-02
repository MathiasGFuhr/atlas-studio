import type {
  AgentModelInfo,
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
 * - Em modo `claude_cli`: expõe os aliases oficiais suportados pelo Claude Code CLI (`opus`, `sonnet`, `haiku`, etc.)
 *   + qualquer modelo personalizado já configurado pelo usuário, sem inventar snapshots inexistentes.
 * - Níveis de esforço de raciocínio extraídos diretamente de `claude --help` (`--effort`) ou capacidades oficiais da API.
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
          ? status.cliAuth.email || status.cliAuth.subscriptionType || 'Claude Code CLI'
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
    source: 'app-server' | 'cli' | 'api' | 'catalog' | 'config' | 'none'
    error?: string | null
    officialFallback?: string | null
    officialFallbackMessage?: string | null
  }> {
    let status = this.claudeService.getStatus()
    if (status.authState === 'initializing') {
      status = await this.claudeService.healthCheck({ probeApiModels: true })
    }

    const configured = await this.getCurrentModel()

    if (status.activeModality === 'anthropic_api' || (status.apiConfigured && status.configuredMode === 'anthropic_api')) {
      const apiRes = await this.claudeService.fetchApiModels()
      if (apiRes.ok && apiRes.models.length > 0) {
        return {
          models: apiRes.models,
          source: 'api',
          error: null,
        }
      }
      if (this.claudeService.getCachedApiModels().length > 0) {
        return {
          models: this.claudeService.getCachedApiModels(),
          source: 'api',
          error: null,
        }
      }
      return {
        models: [],
        source: 'none',
        error: apiRes.error || 'Não foi possível carregar os modelos na API da Anthropic.',
      }
    }

    if (status.cliInstalled) {
      const models = this.claudeService.getCliAliasModels()
      if (configured && !models.some((m) => m.id === configured)) {
        models.unshift({
          id: configured,
          label: `${configured} (Configurado)`,
          inputModalities: ['text', 'image'],
        })
      }
      return {
        models,
        source: 'catalog',
        error: null,
      }
    }

    if (configured) {
      return {
        models: [{ id: configured, label: configured, inputModalities: ['text', 'image'] }],
        source: 'config',
        error: null,
      }
    }

    return {
      models: [],
      source: 'none',
      error: status.message || 'Claude não instalado ou não autenticado.',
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
