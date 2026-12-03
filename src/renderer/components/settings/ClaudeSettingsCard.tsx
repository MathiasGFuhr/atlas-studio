import { useState, type ReactNode } from 'react'
import {
  AlertTriangle,
  Clapperboard,
  ExternalLink,
  Info,
  KeyRound,
  LogIn,
  LogOut,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  XCircle,
} from 'lucide-react'
import type { AgentModelSnapshot } from '@shared/agents/types'
import {
  EDITING_DIRECTOR_AUTONOMY_LABELS,
  EDITING_DIRECTOR_PROVIDER_LABELS,
  sanitizeClaudeDiagnosticText,
  type ClaudeIntegrationMode,
  type ClaudeProviderStatus,
  type EditingDirectorAutonomyMode,
  type EditingDirectorProvider,
} from '@shared/agents/claude'
import { toUserFacingError } from '@shared/userFacingError'
import type { AppSettings } from '@shared/types'
import { getAtlasApi } from '../../lib/api'
import { cn } from '../../lib/utils'
import { Button } from '../Button'
import { Card } from '../Card'
import { Input } from '../Input'
import { ConfirmDialog } from '../Modal'
import { Select } from '../Select'
import { useToast } from '../Toast'
import { AgentIntegrationModels } from './AgentIntegrationModels'

function formatPlanBadge(subscriptionType: string | null, planTier: string | null): string | null {
  const raw = (subscriptionType || planTier || '').trim()
  if (!raw) return null
  if (/^pro$/i.test(raw)) return 'Claude Pro'
  if (/^max$/i.test(raw)) return 'Claude Max'
  if (/^team$/i.test(raw)) return 'Claude Team'
  if (/^enterprise$/i.test(raw)) return 'Claude Enterprise'
  if (/^free$/i.test(raw)) return 'Claude Free'
  return `Plano ${raw}`
}

export function ClaudeSettingsCard({
  settings,
  status,
  statusLoading = false,
  statusLoadError = null,
  modelSnapshot,
  modelLoading,
  modelRefreshing,
  highlight,
  onStatusChange,
  onSettingsChange,
  onRefreshModels,
  onModelChange,
  onEffortChange,
}: {
  settings: AppSettings
  status: ClaudeProviderStatus | null
  statusLoading?: boolean
  statusLoadError?: string | null
  modelSnapshot: AgentModelSnapshot
  modelLoading: boolean
  modelRefreshing: boolean
  highlight?: boolean
  onStatusChange: (next: ClaudeProviderStatus) => void
  onSettingsChange: (next: AppSettings) => void
  onRefreshModels: () => void
  onModelChange: (model: string) => void
  onEffortChange: (effort: string) => void
}) {
  const api = getAtlasApi()
  const { push, pushError } = useToast()
  const [testing, setTesting] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const [startingLogin, setStartingLogin] = useState(false)
  const [savingKey, setSavingKey] = useState(false)
  const [apiKeyInput, setApiKeyInput] = useState('')
  const [confirmLogout, setConfirmLogout] = useState(false)
  const [confirmClearKey, setConfirmClearKey] = useState(false)

  const connected = Boolean(status?.connected)
  const isAuthenticating = status?.authState === 'authenticating'
  const effectiveError = actionError || statusLoadError || status?.diagnosticError || null

  const statusText = (() => {
    if (testing) return 'Verificando...'
    if (connected) {
      return status?.activeModality === 'anthropic_api'
        ? '● Pronto (Anthropic API)'
        : '● Pronto (Claude Code CLI)'
    }
    if (isAuthenticating) return 'Autenticando no navegador...'
    if (status?.authState === 'not_found') return 'Não instalado'
    if (status?.authState === 'not_authenticated') return 'Sem login'
    if (status?.authState === 'error' || Boolean(effectiveError)) return 'Erro na verificação'
    if (statusLoading || status?.authState === 'initializing') return 'Verificando...'
    return 'Indisponível'
  })()

  const accountSummary = (() => {
    if (!status) return '—'
    if (status.activeModality === 'claude_cli') {
      const plan = formatPlanBadge(status.cliAuth.subscriptionType, status.cliAuth.planTier)
      const parts = [plan, status.cliAuth.authMethod, status.cliAuth.apiProvider].filter(Boolean)
      return parts.length > 0 ? parts.join(' · ') : 'Claude Code CLI autenticado'
    }
    if (status.activeModality === 'anthropic_api') {
      return `Anthropic API (${status.apiKeyMaskedHint || 'chave salva'})`
    }
    if (status.cliInstalled && status.cliAuth.loggedIn) {
      const plan = formatPlanBadge(status.cliAuth.subscriptionType, status.cliAuth.planTier)
      return [plan, status.cliAuth.authMethod, status.cliAuth.apiProvider].filter(Boolean).join(' · ') || 'CLI autenticado'
    }
    if (status.apiConfigured) {
      return `API Key salva (${status.apiKeyMaskedHint || 'mascarada'})`
    }
    return '—'
  })()

  const authorizationSummary = (() => {
    if (!status) return '—'
    if (!status.authorization?.authenticationValid) {
      return status.authorization?.paidApiFallbackBlocked
        ? 'Sem sessão ativa · fallback pago bloqueado'
        : 'Não autenticado · nenhuma execução ativa'
    }
    const modalityLabel =
      status.authorization.modalityCategory === 'local_user_cli'
        ? 'CLI local (A)'
        : status.authorization.modalityCategory === 'embedded_api_or_sdk'
          ? 'API oficial (B)'
          : status.authorization.modalityCategory === 'external_cloud_provider'
            ? 'Provedor cloud (C)'
            : 'Inativo'
    return `Auth válida (${modalityLabel}) · inferência requer autorização explícita`
  })()

  async function handleTestConnection() {
    setTesting(true)
    setActionError(null)
    try {
      const typedPath = settings.claudeBinaryPath?.trim() ?? ''
      const saved = await api.settings.update({ claudeBinaryPath: typedPath })
      onSettingsChange(saved)

      const next = await api.claude.healthCheck()
      onStatusChange(next)
      if (next.connected) {
        push(
          next.activeModality === 'anthropic_api'
            ? 'Claude conectado via API oficial da Anthropic.'
            : `Claude Code CLI conectado${next.cliVersion ? ` (v${next.cliVersion})` : ''}.`,
          'success',
        )
      } else if (next.authState === 'not_found') {
        push('Claude Code CLI não encontrado. Instale o CLI ou configure sua API Key oficial.', 'default')
      } else if (next.authState === 'error') {
        const msg = next.diagnosticError || next.message || 'Erro ao verificar o provedor Claude.'
        setActionError(msg)
        push(msg, 'error')
      } else {
        push(next.message || 'Claude encontrado, mas ainda sem autenticação ativa.', 'default')
      }
      onRefreshModels()
    } catch (error) {
      const friendly = sanitizeClaudeDiagnosticText(
        toUserFacingError(error, 'Falha de comunicação IPC ao verificar o provedor Claude.'),
        240,
      )
      setActionError(friendly)
      pushError(error, friendly)
    } finally {
      setTesting(false)
    }
  }

  async function handlePickBinary() {
    const file = await api.dialog.selectExecutable()
    if (!file) return
    setActionError(null)
    try {
      const saved = await api.settings.update({ claudeBinaryPath: file })
      onSettingsChange(saved)
      push('Caminho do Claude CLI salvo.', 'success')
      const next = await api.claude.healthCheck()
      onStatusChange(next)
      onRefreshModels()
    } catch (error) {
      const friendly = sanitizeClaudeDiagnosticText(
        toUserFacingError(error, 'Não foi possível salvar o caminho do Claude CLI.'),
        240,
      )
      setActionError(friendly)
      pushError(error, friendly)
    }
  }

  async function handleModeChange(mode: ClaudeIntegrationMode) {
    setActionError(null)
    try {
      const next = await api.claude.setIntegrationMode(mode)
      onStatusChange(next)
      const refreshedSettings = await api.settings.get()
      onSettingsChange(refreshedSettings)
      onRefreshModels()
      push('Modalidade de integração do Claude atualizada.', 'success')
    } catch (error) {
      const friendly = sanitizeClaudeDiagnosticText(
        toUserFacingError(error, 'Não foi possível alterar a modalidade do Claude.'),
        240,
      )
      setActionError(friendly)
      pushError(error, friendly)
    }
  }

  async function handleStartLogin() {
    setStartingLogin(true)
    setActionError(null)
    try {
      const result = await api.claude.loginStart()
      if (result.alreadyAuthenticated) {
        push('Claude Code CLI já está autenticado nesta máquina.', 'success')
      } else if (result.started) {
        push(result.message, 'default')
      } else {
        setActionError(result.message)
        push(result.message, 'error')
      }
      const next = await api.claude.status()
      onStatusChange(next)
    } catch (error) {
      const friendly = sanitizeClaudeDiagnosticText(
        toUserFacingError(error, 'Não foi possível iniciar o login oficial do Claude Code CLI.'),
        240,
      )
      setActionError(friendly)
      pushError(error, friendly)
    } finally {
      setStartingLogin(false)
    }
  }

  async function handleCancelLogin() {
    try {
      await api.claude.loginCancel()
      const next = await api.claude.status()
      onStatusChange(next)
      push('Autenticação cancelada.', 'default')
    } catch (error) {
      pushError(error, 'Não foi possível cancelar o login.')
    }
  }

  async function handleLogoutCli() {
    setConfirmLogout(false)
    setActionError(null)
    try {
      const next = await api.claude.logout()
      onStatusChange(next)
      onRefreshModels()
      push('Sessão do Claude Code CLI desconectada.', 'default')
    } catch (error) {
      pushError(error, 'Não foi possível desconectar o Claude Code CLI.')
    }
  }

  async function handleSaveApiKey() {
    const trimmed = apiKeyInput.trim()
    if (!trimmed) {
      push('Informe uma chave API oficial da Anthropic (sk-ant-...).', 'error')
      return
    }
    setSavingKey(true)
    setActionError(null)
    try {
      const next = await api.claude.saveApiKey(trimmed)
      setApiKeyInput('')
      onStatusChange(next)
      onRefreshModels()
      if (next.apiValidated) {
        push('API Key da Anthropic validada e salva com proteção local.', 'success')
      } else if (next.activeModality === 'claude_cli') {
        push('API Key salva com proteção local. O Atlas mantém o Claude Code CLI como modalidade ativa sem cobrança por API.', 'success')
      } else {
        const msg = next.diagnosticError || next.message || 'API Key salva, mas não validada pela Anthropic.'
        setActionError(msg)
        push(msg, 'error')
      }
    } catch (error) {
      const friendly = sanitizeClaudeDiagnosticText(
        toUserFacingError(error, 'Não foi possível salvar a API Key da Anthropic.'),
        240,
      )
      setActionError(friendly)
      pushError(error, friendly)
    } finally {
      setSavingKey(false)
    }
  }

  async function handleClearApiKey() {
    setConfirmClearKey(false)
    setActionError(null)
    try {
      const next = await api.claude.clearApiKey()
      onStatusChange(next)
      onRefreshModels()
      push('API Key da Anthropic removida do Atlas.', 'default')
    } catch (error) {
      pushError(error, 'Não foi possível remover a API Key.')
    }
  }

  async function handleDefaultDirectorChange(provider: EditingDirectorProvider) {
    try {
      const saved = await api.settings.update({ defaultEditingDirectorProvider: provider })
      onSettingsChange(saved)
      push(`Diretor de edição padrão definido para ${EDITING_DIRECTOR_PROVIDER_LABELS[provider]}.`, 'success')
    } catch (error) {
      pushError(error, 'Não foi possível atualizar o diretor de edição padrão.')
    }
  }

  async function handleDefaultAutonomyChange(mode: EditingDirectorAutonomyMode) {
    try {
      const saved = await api.settings.update({ defaultEditingDirectorAutonomyMode: mode })
      onSettingsChange(saved)
      push(`Autonomia padrão de direção atualizada para ${EDITING_DIRECTOR_AUTONOMY_LABELS[mode]}.`, 'success')
    } catch (error) {
      pushError(error, 'Não foi possível atualizar a autonomia padrão de edição.')
    }
  }

  const effortLabels = status?.reasoningEfforts.map((item) => item.id).join(', ') || '—'
  const usageLimitsSummary = (() => {
    if (!status) return '—'
    const ul = status.usageLimits
    if (ul.reported) {
      const parts = [
        formatPlanBadge(ul.subscriptionType, ul.rateLimitTier),
        ul.requestsRemaining != null ? `${ul.requestsRemaining} req restantes` : null,
        ul.tokensRemaining != null ? `${ul.tokensRemaining} tokens restantes` : null,
        ul.resetAt ? `Renovação: ${ul.resetAt}` : null,
      ].filter(Boolean)
      return parts.length > 0 ? parts.join(' · ') : ul.note || 'Informado pelo provedor'
    }
    return ul.note || 'Não informado pelo provedor'
  })()

  const mcpSummary = (() => {
    if (!status) return '—'
    if (!status.mcp.supportsMcpConfig) {
      return status.cliInstalled
        ? 'Flags MCP não detectadas nesta leitura do CLI'
        : 'Requer Claude Code CLI com --mcp-config'
    }
    const parts = [
      status.mcp.supportsStrictMcpConfig ? '--mcp-config + --strict-mcp-config' : '--mcp-config',
      status.mcp.atlasMcpBundleReady ? 'Atlas MCP pronto' : null,
      status.mcp.mcpProbeOk
        ? `${status.mcp.configuredServers.length} servidor(es)`
        : status.mcp.mcpProbeWarning
          ? 'listagem parcial'
          : null,
    ].filter(Boolean)
    return parts.join(' · ')
  })()

  return (
    <Card
      data-testid="claude-settings-card"
      className={cn(highlight && 'ring-1 ring-accent/40')}
    >
      <div className="mb-4 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Clapperboard className="h-4 w-4 text-accent" />
          <h3 className="text-sm font-semibold text-text">Claude (AI Film Director)</h3>
        </div>
        <span
          className={cn(
            'rounded-full border px-2.5 py-0.5 text-xs font-medium',
            connected
              ? 'border-accent/40 bg-accent-subtle/50 text-accent'
              : 'border-border-soft bg-elevated text-muted',
          )}
        >
          {status?.activeModality === 'claude_cli'
            ? 'Claude Code CLI'
            : status?.activeModality === 'anthropic_api'
              ? 'Anthropic API'
              : 'Inativo'}
        </span>
      </div>

      <div className="space-y-3">
        <KV label="Status" value={statusText} accent={connected} />
        <KV label="Versão CLI" value={status?.cliVersion || '—'} />
        <KV label="Conta / Provedor" value={accountSummary} />
        <KV label="Autorização Atlas" value={authorizationSummary} />
        <KV label="CLI" value={status?.cliPath || settings.claudeBinaryPath || '—'} />
        <KV
          label="Multimodal"
          value="Texto + Visão (frames/contact sheets) · Sem áudio/vídeo nativo"
        />
        <KV label="MCP / Ferramentas" value={mcpSummary} />
        <KV label="Raciocínio" value={effortLabels} />
        <KV label="Limites de uso" value={usageLimitsSummary} />

        {effectiveError ? (
          <div
            data-testid="claude-diagnostic-error"
            className="flex items-start gap-2 rounded-xl border border-danger/40 bg-danger-subtle/40 px-3 py-2.5 text-xs text-danger"
          >
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{effectiveError}</span>
          </div>
        ) : null}

        {!effectiveError && status?.authorization?.paidApiFallbackBlocked ? (
          <div
            data-testid="claude-paid-fallback-blocked"
            className="flex items-start gap-2 rounded-xl border border-warning/40 bg-warning-subtle/40 px-3 py-2.5 text-xs text-warning"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{status.message}</span>
          </div>
        ) : null}

        {status?.mcp.mcpProbeWarning ? (
          <div
            data-testid="claude-mcp-warning"
            className="flex items-start gap-2 rounded-xl border border-border-soft bg-elevated/60 px-3 py-2 text-xs text-muted"
          >
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
            <span>{status.mcp.mcpProbeWarning}</span>
          </div>
        ) : null}

        {status?.cliAuth.envApiKeyOverrideRisk ? (
          <div className="flex items-start gap-2 rounded-xl border border-warning/40 bg-warning-subtle/40 px-3 py-2.5 text-xs text-warning">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              A variável de ambiente <span className="font-mono">ANTHROPIC_API_KEY</span> está definida no
              sistema. O Atlas isola essa variável ao sondar sua sessão pessoal do Claude Code CLI para evitar
              cobranças inesperadas por API.
            </span>
          </div>
        ) : null}

        <Row
          label="Modalidade oficial"
          control={
            <Select
              data-testid="claude-integration-mode-select"
              value={settings.claudeIntegrationMode}
              onChange={(event) => void handleModeChange(event.target.value as ClaudeIntegrationMode)}
              options={[
                { value: 'auto', label: 'Automático (CLI local; sem fallback pago)' },
                { value: 'claude_cli', label: 'Claude Code CLI (login pessoal local)' },
                { value: 'anthropic_api', label: 'Anthropic API Key oficial' },
              ]}
            />
          }
        />

        <div className="mt-2">
          <AgentIntegrationModels
            provider="claude"
            snapshot={modelSnapshot}
            loading={modelLoading}
            refreshing={modelRefreshing}
            onRefresh={onRefreshModels}
            onModelChange={onModelChange}
            onEffortChange={onEffortChange}
          />
        </div>

        <Row
          label="Executável CLI"
          control={
            <div className="flex gap-2">
              <Input
                value={settings.claudeBinaryPath}
                onChange={(event) =>
                  onSettingsChange({ ...settings, claudeBinaryPath: event.target.value })
                }
                placeholder="Caminho do claude.exe (opcional)"
              />
              <Button variant="secondary" className="h-11 shrink-0" onClick={() => void handlePickBinary()}>
                Arquivo
              </Button>
            </div>
          }
        />

        <div className="flex flex-wrap gap-2">
          {status?.cliAuth.loggedIn ? (
            <Button
              variant="secondary"
              icon={<LogOut className="h-4 w-4" />}
              onClick={() => setConfirmLogout(true)}
            >
              Desconectar CLI
            </Button>
          ) : isAuthenticating ? (
            <Button
              variant="secondary"
              icon={<XCircle className="h-4 w-4" />}
              onClick={() => void handleCancelLogin()}
            >
              Cancelar login
            </Button>
          ) : status?.cliInstalled ? (
            <Button
              icon={<LogIn className="h-4 w-4" />}
              onClick={() => void handleStartLogin()}
              disabled={startingLogin}
            >
              {startingLogin ? 'Abrindo login...' : 'Entrar via Claude Code'}
            </Button>
          ) : (
            <Button
              variant="secondary"
              icon={<ExternalLink className="h-4 w-4" />}
              onClick={() => void api.system.openPath('https://docs.anthropic.com/en/docs/claude-code/setup')}
            >
              Instalar Claude Code CLI
            </Button>
          )}
          <Button
            variant="secondary"
            icon={<RefreshCw className={`h-4 w-4 ${testing ? 'animate-spin' : ''}`} />}
            onClick={() => void handleTestConnection()}
            disabled={testing}
          >
            Verificar conexão
          </Button>
        </div>

        {/* Anthropic API Key oficial (cifrada com safeStorage / DPAPI) */}
        <div className="rounded-xl border border-border-soft bg-elevated/40 p-3.5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-text">
              <KeyRound className="h-4 w-4 text-accent" />
              <span>Anthropic API Key oficial (opcional)</span>
            </div>
            {status?.apiConfigured ? (
              <span className="inline-flex items-center gap-1 text-xs text-success">
                <ShieldCheck className="h-3.5 w-3.5" />
                {status.apiKeyStorageMode === 'encrypted' ? 'Cifrada (DPAPI)' : 'Salva'} ·{' '}
                {status.apiKeyMaskedHint}
              </span>
            ) : (
              <span className="text-xs text-muted">Não configurada</span>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            <div className="min-w-0 flex-1">
              <Input
                type="password"
                autoComplete="off"
                data-testid="claude-api-key-input"
                value={apiKeyInput}
                onChange={(event) => setApiKeyInput(event.target.value)}
                placeholder={
                  status?.apiConfigured
                    ? 'Cole outra chave sk-ant-... para substituir'
                    : 'sk-ant-api03-...'
                }
              />
            </div>
            <Button
              variant="secondary"
              className="h-11 shrink-0"
              disabled={savingKey || !apiKeyInput.trim()}
              onClick={() => void handleSaveApiKey()}
            >
              {savingKey ? 'Validando...' : 'Salvar chave'}
            </Button>
            {status?.apiConfigured ? (
              <Button
                variant="ghost"
                className="h-11 shrink-0"
                icon={<Trash2 className="h-4 w-4" />}
                onClick={() => setConfirmClearKey(true)}
              >
                Remover
              </Button>
            ) : null}
          </div>
          <p className="text-xs leading-relaxed text-muted">
            {status?.agentSdk.complianceNote ||
              'Conforme termos oficiais da Anthropic: (A) assinaturas Claude Pro/Max aplicam-se apenas ao Claude Code CLI original executado localmente; (B) integrações embarcadas via API ou Claude Agent SDK exigem API Key oficial; (C) provedores cloud oficiais (Bedrock/Vertex/Foundry) usam credenciais próprias.'}
          </p>
        </div>

        {/* Padrão de Direção de Edição por produção */}
        <div className="rounded-xl border border-border-soft bg-elevated/40 p-3.5 space-y-3">
          <div className="text-xs font-semibold text-text">
            Direção de Edição e Pós-Produção (padrão para novas produções)
          </div>
          <Row
            label="Diretor padrão"
            control={
              <Select
                data-testid="default-editing-director-provider-select"
                value={settings.defaultEditingDirectorProvider}
                onChange={(event) =>
                  void handleDefaultDirectorChange(event.target.value as EditingDirectorProvider)
                }
                options={(
                  ['claude', 'codex', 'antigravity', 'manual'] as EditingDirectorProvider[]
                ).map((provider) => ({
                  value: provider,
                  label: EDITING_DIRECTOR_PROVIDER_LABELS[provider],
                }))}
              />
            }
          />
          <Row
            label="Autonomia criativa"
            control={
              <Select
                data-testid="default-editing-director-autonomy-select"
                value={settings.defaultEditingDirectorAutonomyMode}
                onChange={(event) =>
                  void handleDefaultAutonomyChange(event.target.value as EditingDirectorAutonomyMode)
                }
                options={(
                  ['manual', 'assisted', 'autonomous_direction', 'full_creative_director'] as EditingDirectorAutonomyMode[]
                ).map((mode) => ({
                  value: mode,
                  label: EDITING_DIRECTOR_AUTONOMY_LABELS[mode],
                }))}
              />
            }
          />
          <p className="text-xs leading-relaxed text-muted">
            O provedor de edição é independente do provedor de planejamento. Se o diretor escolhido estiver
            indisponível, o Atlas avisa claramente e nunca troca o provedor silenciosamente. Valores{' '}
            <span className="font-mono">total_cost_usd</span> reportados pelo CLI são estimativas técnicas e não
            representam cobrança financeira avulsa em assinaturas Claude Pro/Max.
          </p>
        </div>
      </div>

      <ConfirmDialog
        open={confirmLogout}
        title="Desconectar Claude Code CLI"
        message="Encerra a sessão autenticada no Claude Code CLI local. Se houver uma API Key oficial salva, ela permanece intacta."
        confirmLabel="Desconectar"
        onConfirm={() => void handleLogoutCli()}
        onClose={() => setConfirmLogout(false)}
      />

      <ConfirmDialog
        open={confirmClearKey}
        title="Remover API Key da Anthropic"
        message="A chave cifrada será removida permanentemente do armazenamento local do Atlas."
        confirmLabel="Remover chave"
        onConfirm={() => void handleClearApiKey()}
        onClose={() => setConfirmClearKey(false)}
      />
    </Card>
  )
}

function Row({ label, control }: { label: string; control: ReactNode }) {
  return (
    <div className="grid grid-cols-1 items-start gap-2 sm:grid-cols-[minmax(8rem,140px)_minmax(0,1fr)] sm:items-center sm:gap-3">
      <span className="text-sm text-muted">{label}</span>
      <div>{control}</div>
    </div>
  )
}

function KV({ label, value, accent }: { label: string; value: string; accent?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-3 border-b border-border-soft py-2 text-sm last:border-0">
      <span className="shrink-0 text-muted">{label}</span>
      <span
        title={value}
        className={`max-w-[65%] truncate text-right ${
          accent ? 'font-medium text-accent' : 'font-medium text-text'
        }`}
      >
        {value}
      </span>
    </div>
  )
}
