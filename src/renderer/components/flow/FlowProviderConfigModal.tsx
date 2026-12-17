import { useEffect, useRef, useState } from 'react'
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Coins,
  Cpu,
  ExternalLink,
  FolderOpen,
  LogIn,
  Play,
  Plug,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Square,
} from 'lucide-react'
import type {
  FlowPilotDoctorReport,
  FlowPilotSelftestReport,
  FlowProviderCapabilities,
  FlowProviderConfigSummary,
  FlowProviderId,
} from '@shared/flowVideo'
import { Button } from '../Button'
import { Modal } from '../Modal'
import { useToast } from '../Toast'
import { getAtlasApi } from '../../lib/api'

function parseMcpArgs(value: string): string[] {
  if (!value.trim()) return []
  const args: unknown = JSON.parse(value)
  if (!Array.isArray(args) || args.some((arg) => typeof arg !== 'string')) {
    throw new Error('Informe os argumentos MCP como uma lista JSON de textos.')
  }
  return args
}

export function FlowProviderConfigModal({
  open,
  config,
  capabilities,
  onClose,
  onUpdated,
}: {
  open: boolean
  config: FlowProviderConfigSummary | null
  capabilities: FlowProviderCapabilities | null
  onClose: () => void
  onUpdated: (next: { config: FlowProviderConfigSummary; capabilities: FlowProviderCapabilities }) => void
}) {
  const api = getAtlasApi()
  const { push, pushError } = useToast()

  const [activeProviderId, setActiveProviderId] = useState<FlowProviderId>('flowpilot')
  const [mcpCommand, setMcpCommand] = useState('')
  const [mcpArgsText, setMcpArgsText] = useState('')
  const [localHttpUrl, setLocalHttpUrl] = useState('http://127.0.0.1:47825')
  const [flowpilotHttpUrl, setFlowpilotHttpUrl] = useState('http://127.0.0.1:47820')
  const [authToken, setAuthToken] = useState('')
  const [clearToken, setClearToken] = useState(false)
  const [autoStartFlowPilot, setAutoStartFlowPilot] = useState(true)
  const [flowpilotInstallDir, setFlowpilotInstallDir] = useState<string>('')
  const [saving, setSaving] = useState(false)
  const [startingService, setStartingService] = useState(false)
  const [stoppingService, setStoppingService] = useState(false)
  const [openingLogin, setOpeningLogin] = useState(false)
  const [loginHintMessage, setLoginHintMessage] = useState<string | null>(null)
  const [runningDoctor, setRunningDoctor] = useState(false)
  const [runningSelftest, setRunningSelftest] = useState(false)
  const [doctorReport, setDoctorReport] = useState<FlowPilotDoctorReport | null>(null)
  const [selftestReport, setSelftestReport] = useState<FlowPilotSelftestReport | null>(null)

  const wasOpenRef = useRef(false)

  useEffect(() => {
    if (!open) {
      wasOpenRef.current = false
      return
    }
    if (!config) return
    const justOpened = !wasOpenRef.current
    wasOpenRef.current = true
    if (justOpened) {
      setActiveProviderId(config.activeProviderId)
      setMcpCommand(config.mcpCommand)
      setMcpArgsText(JSON.stringify(config.mcpArgs))
      setLocalHttpUrl(config.localHttpUrl || '')
      setAuthToken('')
      setClearToken(false)
      setLoginHintMessage(null)
      setDoctorReport(null)
      setSelftestReport(null)
    }
    setFlowpilotHttpUrl(config.flowpilotHttpUrl || 'http://127.0.0.1:47820')
    setAutoStartFlowPilot(config.autoStartFlowPilot ?? true)
    setFlowpilotInstallDir(config.flowpilotInstallDir ?? config.flowpilotDetectedDir ?? '')
  }, [open, config])

  async function save(overrideProvider?: FlowProviderId) {
    setSaving(true)
    try {
      const targetProvider = overrideProvider ?? activeProviderId
      const patch: {
        activeProviderId: FlowProviderId
        mcpCommand: string
        mcpArgs: string[]
        localHttpUrl: string
        flowpilotHttpUrl: string
        authToken?: string | null
        autoStartFlowPilot: boolean
        flowpilotInstallDir?: string | null
      } = {
        activeProviderId: targetProvider,
        mcpCommand: mcpCommand.trim(),
        mcpArgs: parseMcpArgs(mcpArgsText),
        localHttpUrl: localHttpUrl.trim(),
        flowpilotHttpUrl: flowpilotHttpUrl.trim() || 'http://127.0.0.1:47820',
        autoStartFlowPilot,
        flowpilotInstallDir: flowpilotInstallDir.trim() || null,
      }
      if (clearToken) {
        patch.authToken = null
      } else if (authToken.trim()) {
        patch.authToken = authToken.trim()
      }
      const next = await api.flowVideo.updateProviderConfig(patch)
      onUpdated(next)
      setAuthToken('')
      setClearToken(false)
      push(
        targetProvider === 'mock'
          ? 'Modo Simulado (Desenvolvimento) ativado. Nenhum crédito real será consumido.'
          : next.capabilities.connected
            ? 'Conexão local do Flow validada e capacidades descobertas.'
            : 'Configuração salva. Clique em "Iniciar e conectar FlowPilot" se o serviço estiver desligado.',
        targetProvider === 'mock' || next.capabilities.connected ? 'success' : undefined,
      )
    } catch (error) {
      pushError(error, 'Não foi possível salvar a configuração do provedor Flow.')
    } finally {
      setSaving(false)
    }
  }

  async function handleStartFlowPilot() {
    setStartingService(true)
    try {
      const trimmedDir = flowpilotInstallDir.trim()
      if (
        activeProviderId !== config?.activeProviderId ||
        (trimmedDir || null) !== (config?.flowpilotInstallDir ?? null) ||
        (flowpilotHttpUrl.trim() || 'http://127.0.0.1:47820') !== config?.flowpilotHttpUrl
      ) {
        await api.flowVideo.updateProviderConfig({
          activeProviderId: activeProviderId === 'atlas_flow' ? 'atlas_flow' : 'flowpilot',
          flowpilotHttpUrl: flowpilotHttpUrl.trim() || 'http://127.0.0.1:47820',
          flowpilotInstallDir: trimmedDir || null,
          autoStartFlowPilot,
        })
      }
      const res = await api.flowVideo.startFlowPilot()
      onUpdated({ config: res.config, capabilities: res.capabilities })
      if (res.error) {
        pushError(new Error(res.error), 'Não foi possível iniciar o FlowPilot.')
      } else if (res.capabilities.connected && res.capabilities.authenticated) {
        push('FlowPilot iniciado e conectado ao Google Flow!', 'success')
      } else if (res.capabilities.connected) {
        push('FlowPilot ativo! Clique em "Abrir login Google" se precisar autenticar sua conta.', 'success')
      }
    } catch (error) {
      pushError(error, 'Falha ao iniciar o serviço FlowPilot.')
    } finally {
      setStartingService(false)
    }
  }

  async function handleStopFlowPilot() {
    setStoppingService(true)
    try {
      const res = await api.flowVideo.stopFlowPilot()
      const freshCfg = await api.flowVideo.getProviderConfig()
      onUpdated({ config: freshCfg, capabilities: res.capabilities })
      push(res.stopped ? 'Serviço FlowPilot encerrado.' : 'FlowPilot já estava parado.', 'success')
    } catch (error) {
      pushError(error, 'Falha ao encerrar o FlowPilot.')
    } finally {
      setStoppingService(false)
    }
  }

  async function handleRestartFlowPilot() {
    setStartingService(true)
    try {
      await api.flowVideo.stopFlowPilot()
      const res = await api.flowVideo.startFlowPilot()
      onUpdated({ config: res.config, capabilities: res.capabilities })
      if (res.error) {
        pushError(new Error(res.error), 'Não foi possível reiniciar o FlowPilot.')
      } else {
        push('Serviço FlowPilot reiniciado com sucesso.', 'success')
      }
    } catch (error) {
      pushError(error, 'Falha ao reiniciar o FlowPilot.')
    } finally {
      setStartingService(false)
    }
  }

  async function handleOpenGoogleLogin() {
    setOpeningLogin(true)
    try {
      const res = await api.flowVideo.openFlowLogin()
      setLoginHintMessage(res.message)
      if (res.launched) {
        push('Chrome aberto no Google Flow. Após entrar, clique em Verificar sessão.', 'success')
      } else {
        pushError(new Error(res.message), 'Não foi possível abrir a janela de login.')
      }
    } catch (error) {
      pushError(error, 'Falha ao abrir o Google Flow para login.')
    } finally {
      setOpeningLogin(false)
    }
  }

  async function handlePickFlowPilotFolder() {
    const selected = await api.dialog.selectFolder({
      title: 'Selecionar pasta de instalação do FlowPilot',
      defaultPath: flowpilotInstallDir || undefined,
    })
    if (!selected) return
    setFlowpilotInstallDir(selected)
    try {
      const next = await api.flowVideo.updateProviderConfig({
        flowpilotInstallDir: selected,
        autoStartFlowPilot,
      })
      onUpdated(next)
      push('Pasta do FlowPilot atualizada.', 'success')
    } catch (error) {
      pushError(error, 'Não foi possível salvar a pasta selecionada.')
    }
  }

  async function handleRunDoctor() {
    setRunningDoctor(true)
    try {
      const rep = await api.flowVideo.runDoctor()
      setDoctorReport(rep)
      const caps = await api.flowVideo.getCapabilities()
      if (config) onUpdated({ config, capabilities: caps })
      push(rep.signedIn ? 'Doctor OK: sessão Google autenticada.' : rep.message, rep.signedIn ? 'success' : undefined)
    } catch (error) {
      pushError(error, 'Falha ao executar Doctor do FlowPilot (custo zero).')
    } finally {
      setRunningDoctor(false)
    }
  }

  async function handleRunSelftest() {
    setRunningSelftest(true)
    try {
      const rep = await api.flowVideo.runSelftest()
      setSelftestReport(rep)
      push(
        rep.passed
          ? 'Selftest OK: controles do Google Flow validados (sem geração).'
          : rep.message || 'Selftest identificou avisos nos seletores do Flow.',
        rep.passed ? 'success' : undefined,
      )
    } catch (error) {
      pushError(error, 'Falha ao executar Selftest do FlowPilot.')
    } finally {
      setRunningSelftest(false)
    }
  }

  if (!config) {
    return (
      <Modal open={open} title="Conexão Atlas Flow" onClose={onClose} size="lg">
        <p className="text-sm text-muted">Carregando configuração da conexão… Se não carregar, feche e tente novamente.</p>
      </Modal>
    )
  }

  return (
    <Modal
      open={open}
      title="Conexão Atlas Flow"
      size="lg"
      onClose={onClose}
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2 w-full">
          <Button
            type="button"
            variant="ghost"
            icon={<RefreshCw className="h-3.5 w-3.5" />}
            disabled={saving}
            onClick={() => void save()}
          >
            Testar e redescobrir capacidades
          </Button>
          <div className="flex items-center gap-2">
            <Button type="button" variant="secondary" onClick={onClose}>
              Fechar
            </Button>
            <Button type="button" variant="primary" disabled={saving} onClick={() => void save()}>
              {saving ? 'Aplicando…' : 'Salvar conexão'}
            </Button>
          </div>
        </div>
      }
    >
      <div className="space-y-4 text-sm">
        {/* Seleção da conexão local */}
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <button
            type="button"
            onClick={() => setActiveProviderId('atlas_flow')}
            aria-pressed={activeProviderId === 'atlas_flow'}
            className={`flex flex-col gap-1 rounded-xl border p-3 text-left transition ${
              activeProviderId === 'atlas_flow'
                ? 'border-accent bg-accent/10 text-text'
                : 'border-border-soft bg-bg/40 text-muted hover:border-border'
            }`}
          >
            <div className="flex items-center gap-2 text-xs font-semibold">
              <Cpu className="h-3.5 w-3.5 text-muted" />
              Atlas Flow MCP
            </div>
            <p className="text-xs text-muted">
              Conector interno com sessão FlowPilot existente. Sem API paga ou instalação de MCP externo.
            </p>
          </button>

          <button
            type="button"
            onClick={() => setActiveProviderId('flowpilot')}
            aria-pressed={activeProviderId === 'flowpilot'}
            className={`flex flex-col gap-1 rounded-xl border p-3 text-left transition ${
              activeProviderId === 'flowpilot'
                ? 'border-accent bg-accent/10 text-text'
                : 'border-border-soft bg-bg/40 text-muted hover:border-border'
            }`}
          >
            <div className="flex items-center gap-2 text-xs font-semibold">
              <Sparkles className="h-3.5 w-3.5 text-muted" />
              FlowPilot Real (HTTP Local)
            </div>
            <p className="text-xs text-muted">
              Conexão HTTP direta com o serviço local FlowPilot. Sem extensão Chrome.
            </p>
          </button>

          <button
            type="button"
            onClick={() => setActiveProviderId('mcp')}
            aria-pressed={activeProviderId === 'mcp'}
            className={`flex flex-col gap-1 rounded-xl border p-3 text-left transition ${
              activeProviderId === 'mcp'
                ? 'border-accent bg-accent/10 text-text'
                : 'border-border-soft bg-topbar/60 text-muted hover:border-border'
            }`}
          >
            <div className="flex items-center gap-2 text-xs font-semibold">
              <Plug className="h-3.5 w-3.5 text-info" />
              MCP stdio / HTTP Genérico
            </div>
            <p className="text-xs text-muted">
              Conexão persistente com servidor MCP externo ou controlador HTTP local compatível.
            </p>
          </button>

          <button
            type="button"
            onClick={() => setActiveProviderId('mock')}
            aria-pressed={activeProviderId === 'mock'}
            className={`flex flex-col gap-1 rounded-xl border p-3 text-left transition ${
              activeProviderId === 'mock'
                ? 'border-caution/60 bg-caution/10 text-text'
                : 'border-border-soft bg-topbar/60 text-muted hover:border-border'
            }`}
          >
            <div className="flex items-center gap-2 text-xs font-semibold text-caution">
              <Cpu className="h-3.5 w-3.5" />
              Modo Simulado (Dev)
            </div>
            <p className="text-xs text-muted">
              Protótipos locais rotulados sem uso do Google Flow nem gasto de créditos.
            </p>
          </button>
        </div>

        {/* Diagnóstico da sessão atual */}
        {capabilities && (
          <div
            className={`rounded-xl border p-3 ${
              capabilities.isMock
                ? 'border-caution/40 bg-caution/10'
                : capabilities.connected && capabilities.authenticated
                  ? 'border-accent/35 bg-accent/10'
                  : 'border-danger/35 bg-danger/10'
            }`}
          >
            <div className="flex items-start gap-2.5">
              {capabilities.isMock ? (
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-caution" />
              ) : capabilities.connected && capabilities.authenticated ? (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" />
              ) : (
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-danger" />
              )}
              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-semibold text-ivory">{capabilities.providerLabel}</p>
                  {capabilities.flowPilotVersion && (
                    <span className="rounded border border-border-soft bg-topbar px-1.5 py-0.5 font-mono text-xs text-muted">
                      v{capabilities.flowPilotVersion}
                    </span>
                  )}
                </div>
                <p className="text-xs text-muted">
                  {capabilities.error || capabilities.authHint || 'Sessão conectada.'}
                </p>
                {!capabilities.isMock && (activeProviderId === 'flowpilot' || activeProviderId === 'atlas_flow') && (!capabilities.connected || !capabilities.authenticated) && (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    {!capabilities.connected ? (
                      <Button
                        type="button"
                        variant="primary"
                        icon={<Play className="h-3.5 w-3.5" />}
                        disabled={startingService}
                        onClick={() => void handleStartFlowPilot()}
                      >
                        {startingService ? 'Iniciando FlowPilot…' : 'Iniciar e conectar FlowPilot'}
                      </Button>
                    ) : (
                      <>
                        <Button
                          type="button"
                          variant="primary"
                          icon={<LogIn className="h-3.5 w-3.5" />}
                          disabled={openingLogin}
                          onClick={() => void handleOpenGoogleLogin()}
                        >
                          {openingLogin ? 'Abrindo Chrome…' : 'Abrir login Google (Chrome)'}
                        </Button>
                        <Button
                          type="button"
                          variant="secondary"
                          icon={<RefreshCw className="h-3.5 w-3.5" />}
                          disabled={runningDoctor}
                          onClick={() => void handleRunDoctor()}
                        >
                          {runningDoctor ? 'Verificando…' : 'Verificar sessão agora'}
                        </Button>
                      </>
                    )}
                  </div>
                )}
                <div className="flex flex-wrap gap-1.5 pt-0.5 text-xs text-muted">
                  <span className="rounded-md border border-border-soft bg-topbar/80 px-2 py-0.5">
                    Vídeo direto: {capabilities.directVideo.supported ? 'Sim' : 'Não'}
                  </span>
                  <span className="rounded-md border border-border-soft bg-topbar/80 px-2 py-0.5">
                    Imagem: {capabilities.image.supported ? `Sim (até x${capabilities.image.maxVariants})` : 'Não'}
                  </span>
                  <span className="rounded-md border border-border-soft bg-topbar/80 px-2 py-0.5">
                    Animar imagem: {capabilities.imageToVideo.supported ? 'Sim' : 'Não'}
                  </span>
                  <span className="rounded-md border border-border-soft bg-topbar/80 px-2 py-0.5">
                    Cancelar: {capabilities.supportsQueuedCancelOnly ? 'Apenas na fila' : capabilities.supportsCancelJob ? 'Sim' : 'Não'}
                  </span>
                  {capabilities.requiresUploadRightsConsent && (
                    <span className="inline-flex items-center gap-1 rounded-md border border-accent/30 bg-accent/12 px-2 py-0.5 text-accent">
                      <ShieldCheck className="h-3 w-3" />
                      acceptUploadRights={String(Boolean(capabilities.acceptUploadRights))} (seguro)
                    </span>
                  )}
                </div>

                {capabilities.credits && (
                  <div className="flex flex-wrap items-center gap-3 rounded-lg border border-border-soft bg-topbar/80 px-2.5 py-1.5 text-xs text-muted">
                    <span className="inline-flex items-center gap-1 text-text font-medium">
                      <Coins className="h-3.5 w-3.5 text-muted" />
                      Créditos FlowPilot:
                    </span>
                    <span>Gasto mês: <strong className="text-text">{capabilities.credits.monthTotal}</strong></span>
                    <span>Limite/job: <strong className="text-text">{capabilities.credits.maxCreditsPerJob}</strong></span>
                    <span>Restante mensal: <strong className="text-text">{capabilities.credits.remaining}</strong></span>
                    {capabilities.credits.flowBalance && (
                      <span>Saldo Flow: <strong className="text-accent">{capabilities.credits.flowBalance.credits}</strong></span>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Configuração específica do FlowPilot */}
        {(activeProviderId === 'flowpilot' || activeProviderId === 'atlas_flow') && (
          <div className="space-y-3 rounded-xl border border-border-soft bg-card/50 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-semibold text-muted">
                Serviço FlowPilot Local (Integrado)
              </p>
              <div className="flex flex-wrap items-center gap-1.5">
                {!capabilities?.connected ? (
                  <Button
                    type="button"
                    variant="primary"
                    icon={<Play className="h-3.5 w-3.5" />}
                    disabled={startingService}
                    onClick={() => void handleStartFlowPilot()}
                  >
                    {startingService ? 'Iniciando…' : 'Iniciar serviço'}
                  </Button>
                ) : (
                  <>
                    <Button
                      type="button"
                      variant="secondary"
                      icon={<RefreshCw className="h-3.5 w-3.5" />}
                      disabled={startingService || stoppingService}
                      onClick={() => void handleRestartFlowPilot()}
                    >
                      {startingService ? 'Reiniciando…' : 'Reiniciar'}
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      icon={<Square className="h-3 w-3" />}
                      disabled={stoppingService || startingService}
                      onClick={() => void handleStopFlowPilot()}
                    >
                      {stoppingService ? 'Parando…' : 'Parar'}
                    </Button>
                  </>
                )}
                <Button
                  type="button"
                  variant="secondary"
                  icon={<Activity className="h-3.5 w-3.5" />}
                  disabled={runningDoctor}
                  onClick={() => void handleRunDoctor()}
                >
                  {runningDoctor ? 'Verificando…' : 'Doctor (custo zero)'}
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  disabled={runningSelftest}
                  onClick={() => void handleRunSelftest()}
                >
                  {runningSelftest ? 'Testando…' : 'Selftest (custo zero)'}
                </Button>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-soft bg-bg/40 px-3 py-2">
              <label className="flex cursor-pointer items-center gap-2 text-xs text-text">
                <input
                  type="checkbox"
                  checked={autoStartFlowPilot}
                  onChange={(e) => {
                    const checked = e.target.checked
                    setAutoStartFlowPilot(checked)
                    void api.flowVideo
                      .updateProviderConfig({ autoStartFlowPilot: checked })
                      .then(onUpdated)
                      .catch(() => undefined)
                  }}
                  className="accent-accent"
                />
                <span>Iniciar FlowPilot automaticamente ao abrir o Atlas Flow (sem usar terminal)</span>
              </label>
            </div>

            <div>
              <div className="mb-1 flex items-center justify-between gap-2">
                <label className="text-xs font-medium text-muted">
                  Pasta do FlowPilot local
                </label>
                <button
                  type="button"
                  onClick={() => void handlePickFlowPilotFolder()}
                  className="inline-flex items-center gap-1 text-xs font-medium text-accent hover:underline"
                >
                  <FolderOpen className="h-3 w-3" />
                  Selecionar pasta…
                </button>
              </div>
              <input
                value={flowpilotInstallDir}
                onChange={(e) => setFlowpilotInstallDir(e.target.value)}
                placeholder="Detectado automaticamente (ex: C:\Projetos\FlowPilot)"
                className="w-full rounded-lg border border-border bg-input px-3 py-1.5 font-mono text-xs text-text outline-none focus:border-accent"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-muted">
                URL HTTP local do FlowPilot (estritamente loopback)
              </label>
              <input
                value={flowpilotHttpUrl}
                onChange={(e) => setFlowpilotHttpUrl(e.target.value)}
                placeholder="http://127.0.0.1:47820"
                className="w-full rounded-lg border border-border bg-input px-3 py-1.5 font-mono text-xs text-text outline-none focus:border-accent"
              />
            </div>

            <div className="space-y-1 rounded-lg border border-border-soft bg-topbar/75 px-3 py-2 text-xs text-muted">
              <p>
                <strong>Token Bearer:</strong>{' '}
                {config?.tokenSource === 'saved'
                  ? `Token personalizado criptografado no Atlas (${config.tokenHint})`
                  : config?.tokenSource === 'flowpilot_file'
                    ? `Detectado automaticamente em disco (${config.tokenHint})`
                    : 'Ainda não encontrado'}
              </p>
              <p className="truncate font-mono text-xs text-muted-2" title={config?.flowpilotTokenPath}>
                Arquivo esperado: {config?.flowpilotTokenPath}
              </p>
            </div>

            <div>
              <div className="mb-1 flex items-center justify-between">
                <label className="text-xs font-medium text-muted">
                  Token manual (opcional — sobrescreve o arquivo local se informado)
                </label>
                {config?.tokenSource === 'saved' && (
                  <button
                    type="button"
                    onClick={() => setClearToken((v) => !v)}
                    className="text-xs text-caution hover:underline"
                  >
                    {clearToken ? 'Manter token salvo' : 'Limpar token salvo (usar arquivo)'}
                  </button>
                )}
              </div>
              <input
                type="password"
                value={authToken}
                onChange={(e) => setAuthToken(e.target.value)}
                placeholder="Deixe vazio para ler %APPDATA%\\FlowPilot\\token automaticamente"
                className="w-full rounded-lg border border-border bg-input px-3 py-1.5 font-mono text-xs text-text outline-none focus:border-accent"
              />
            </div>

            <div className="space-y-2 rounded-lg border border-caution/30 bg-caution/10 p-3 text-xs text-muted">
              <p className="font-semibold text-caution">Autenticação Google direta (sem terminal)</p>
              <p>
                O Atlas nunca solicita ou armazena sua senha Google. Se a sessão ainda não estiver autenticada no Google Flow, clique abaixo para abrir o Chrome com o perfil dedicado do FlowPilot, faça login normalmente e depois clique em <strong className="text-text">Verificar sessão</strong>.
              </p>
              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                <Button
                  type="button"
                  variant="secondary"
                  icon={<LogIn className="h-3.5 w-3.5" />}
                  disabled={openingLogin}
                  onClick={() => void handleOpenGoogleLogin()}
                >
                  {openingLogin ? 'Abrindo Chrome…' : 'Abrir login Google (Chrome)'}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  icon={<RefreshCw className="h-3.5 w-3.5" />}
                  disabled={runningDoctor}
                  onClick={() => void handleRunDoctor()}
                >
                  {runningDoctor ? 'Verificando…' : 'Verificar sessão agora'}
                </Button>
                <button
                  type="button"
                  onClick={() => void api.system.openPath('https://flow.google.com/?hl=en')}
                  className="inline-flex items-center gap-1 text-xs text-accent hover:underline"
                >
                  <ExternalLink className="h-3 w-3" />
                  Abrir site do Google Flow
                </button>
              </div>
              {loginHintMessage && (
                <p className="rounded-md bg-topbar/80 px-2.5 py-1.5 text-xs text-text">
                  {loginHintMessage}
                </p>
              )}
            </div>

            {doctorReport && (
              <div className="space-y-1 rounded-lg border border-border-soft bg-topbar/80 p-2.5 text-xs">
                <p className="font-semibold text-ivory">
                  Resultado Doctor: {doctorReport.signedIn ? 'Autenticado no Flow' : 'Login pendente'} · Chrome:{' '}
                  {doctorReport.chromeRunning ? 'ativo' : 'parado'} · acceptUploadRights={String(Boolean(doctorReport.acceptUploadRights))}
                </p>
                <p className="text-muted">{doctorReport.message}</p>
              </div>
            )}

            {selftestReport && (
              <div className="space-y-1 rounded-lg border border-border-soft bg-topbar/80 p-2.5 text-xs">
                <p className="font-semibold text-ivory">
                  Resultado Selftest: {selftestReport.passed ? 'Aprovado' : 'Com falhas'}
                </p>
                {selftestReport.message && <p className="text-muted">{selftestReport.message}</p>}
                {selftestReport.checks.length > 0 && (
                  <ul className="space-y-0.5 text-muted">
                    {selftestReport.checks.map((c, idx) => (
                      <li key={idx}>
                        {c.passed ? '✓' : '✕'} {c.name}
                        {c.detail ? ` — ${c.detail}` : ''}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>
        )}

        {/* Configuração MCP / HTTP genérico */}
        {activeProviderId === 'mcp' && (
          <div className="space-y-3 rounded-xl border border-border-soft bg-card/50 p-3.5">
            <p className="text-xs font-semibold text-muted">
              Configuração Local MCP / HTTP (Loopback Genérico)
            </p>
            <div>
              <label className="mb-1 block text-xs font-medium text-muted">
                Comando MCP stdio (opcional — tem prioridade sobre HTTP)
              </label>
              <input
                value={mcpCommand}
                onChange={(e) => setMcpCommand(e.target.value)}
                placeholder="ex: node ou C:\caminho\flow-mcp-server.exe"
                className="w-full rounded-lg border border-border bg-input px-3 py-1.5 font-mono text-xs text-text outline-none focus:border-accent"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-muted">Argumentos MCP (lista JSON)</label>
              <input
                value={mcpArgsText}
                onChange={(e) => setMcpArgsText(e.target.value)}
                placeholder={JSON.stringify(['C:\\caminho\\server.js', '--stdio'])}
                className="w-full rounded-lg border border-border bg-input px-3 py-1.5 font-mono text-xs text-text outline-none focus:border-accent"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-muted">
                Endpoint HTTP local (apenas 127.0.0.1 / localhost)
              </label>
              <input
                value={localHttpUrl}
                onChange={(e) => setLocalHttpUrl(e.target.value)}
                placeholder="http://127.0.0.1:47825"
                className="w-full rounded-lg border border-border bg-input px-3 py-1.5 font-mono text-xs text-text outline-none focus:border-accent"
              />
            </div>
            <div>
              <div className="mb-1 flex items-center justify-between">
                <label className="text-xs font-medium text-muted">
                  Token local (criptografado no backend · nunca exibido)
                </label>
                {config?.hasToken && (
                  <button
                    type="button"
                    onClick={() => setClearToken((v) => !v)}
                    className="text-xs text-caution hover:underline"
                  >
                    {clearToken ? 'Manter token atual' : `Token salvo (${config.tokenHint}) · Limpar`}
                  </button>
                )}
              </div>
              <input
                type="password"
                value={authToken}
                onChange={(e) => setAuthToken(e.target.value)}
                placeholder={config?.hasToken ? 'Deixe em branco para manter o salvo' : 'Token opcional'}
                className="w-full rounded-lg border border-border bg-input px-3 py-1.5 font-mono text-xs text-text outline-none focus:border-accent"
              />
            </div>
          </div>
        )}
      </div>
    </Modal>
  )
}
