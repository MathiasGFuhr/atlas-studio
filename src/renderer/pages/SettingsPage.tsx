import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { MUSIC_FLOW_CONFIG_PATH } from '@shared/workspaceCapabilities'
import { Monitor, Bot, Save, LogOut, Link as LinkIcon, RefreshCw, User, Sparkles, LogIn, LayoutGrid, ExternalLink, Compass, Clapperboard, Image as ImageIcon } from 'lucide-react'
import type { AntigravityStatus, AppSettings, ClaudeProviderStatus } from '@shared/types'
import {
  EDITING_DIRECTOR_AUTONOMY_LABELS,
  EDITING_DIRECTOR_PROVIDER_LABELS,
  type EditingDirectorAutonomyMode,
  type EditingDirectorProvider,
} from '@shared/agents/claude'
import { DEFAULT_AI_STUDIO_IMAGE_MODEL } from '@shared/aiStudio/flowImageModels'
import { PageHeader } from '../components/PageHeader'
import { PageShell } from '../components/PageShell'
import { Card } from '../components/Card'
import { Button } from '../components/Button'
import { Input } from '../components/Input'
import { Select } from '../components/Select'
import { ConfirmDialog } from '../components/Modal'
import { AntigravityLinkModal } from '../components/AntigravityLinkModal'
import { UpdatesSettingsCard } from '../components/UpdatesSettingsCard'
import { InternalProcessMonitorList } from '../components/InternalProcessMonitor'
import { getAtlasApi } from '../lib/api'
import { useFlowAccountCapabilities } from '../lib/flowAccountCapabilitiesStore'
import { useToast } from '../components/Toast'
import type { CodexAuth } from '../hooks/useCodexAuth'
import { notifySettingsChanged } from '../lib/settingsEvents'
import { AgentIntegrationModels } from '../components/settings/AgentIntegrationModels'
import { ClaudeSettingsCard } from '../components/settings/ClaudeSettingsCard'
import { ComfySettingsCard } from '../components/settings/ComfySettingsCard'
import { CreativeToolkitCard } from '../components/settings/CreativeToolkitCard'
import { StockMediaSettingsCard } from '../components/settings/StockMediaSettingsCard'
import { useAgentModels } from '../hooks/useAgentModels'
import { cn } from '../lib/utils'
import { requestProductTourReplay } from '../lib/productTourEvents'
import { FIRST_EXPERIENCE_REPLAY_EVENT } from '../lib/firstExperience'

export function SettingsPage({
  onSettingsSaved,
  codexAuth,
  onRequestLink,
}: {
  onSettingsSaved?: (settings: AppSettings) => void
  codexAuth?: CodexAuth
  onRequestLink?: () => void
}) {
  const api = getAtlasApi()
  const { push, pushError } = useToast()
  const [settings, setSettings] = useState<AppSettings | null>(null)
  const savedSettingsRef = useRef<AppSettings | null>(null)
  const [saving, setSaving] = useState(false)
  const [confirmLogout, setConfirmLogout] = useState(false)
  const [confirmAtlasLogout, setConfirmAtlasLogout] = useState(false)
  const [testing, setTesting] = useState(false)
  const [antigravity, setAntigravity] = useState<AntigravityStatus | null>(null)
  const [claudeStatus, setClaudeStatus] = useState<ClaudeProviderStatus | null>(null)
  const [claudeLoading, setClaudeLoading] = useState(true)
  const [claudeLoadError, setClaudeLoadError] = useState<string | null>(null)
  const [testingAgy, setTestingAgy] = useState(false)
  const [agyLinkOpen, setAgyLinkOpen] = useState(false)
  const [confirmAgyLogout, setConfirmAgyLogout] = useState(false)
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const section = searchParams.get('secao')
  const updatesHighlight = section === 'atualizacoes'
  const aiHighlight = section === 'ia'
  const stockMediaHighlight = section === 'bancos-de-midia'
  const agentModels = useAgentModels()

  const {
    loading: loadingFlowModels,
    imageModelsResponse: flowImageModels,
    refresh: refreshFlowAccount,
  } = useFlowAccountCapabilities({
    selectedImageModelId: settings?.defaultAiStudioImageModel ?? DEFAULT_AI_STUDIO_IMAGE_MODEL,
    defaultImageModel: settings?.defaultAiStudioImageModel ?? DEFAULT_AI_STUDIO_IMAGE_MODEL,
  })

  useEffect(() => {
    let cancelled = false
    void (async () => {
      let claudeErr: string | null = null
      const [s, agy, claude] = await Promise.all([
        api.settings.get(),
        api.antigravity.status().catch(() => null),
        api.claude?.status
          ? api.claude.status().catch((err) => {
              claudeErr =
                err instanceof Error && err.message
                  ? err.message
                  : 'Falha ao consultar o estado do provedor Claude.'
              return null
            })
          : Promise.resolve(null),
      ])
      if (cancelled) return
      savedSettingsRef.current = s
      setSettings(s)
      setAntigravity(agy)
      setClaudeStatus(claude)
      setClaudeLoadError(claudeErr)
      setClaudeLoading(false)

      // Se a verificação inicial ainda estiver pendente, dispara checagem somente leitura para não ficar em loading infinito
      if (claude?.authState === 'initializing' && api.claude?.healthCheck) {
        setClaudeLoading(true)
        try {
          const checked = await api.claude.healthCheck()
          if (!cancelled) {
            setClaudeStatus(checked)
            setClaudeLoadError(null)
          }
        } catch (err) {
          if (!cancelled) {
            setClaudeLoadError(
              err instanceof Error && err.message
                ? err.message
                : 'Falha de comunicação IPC ao verificar o provedor Claude.',
            )
          }
        } finally {
          if (!cancelled) setClaudeLoading(false)
        }
      }
    })().catch((error) => {
      if (!cancelled) setClaudeLoading(false)
      pushError(error, 'Não foi possível carregar as configurações.')
    })
    return () => {
      cancelled = true
    }
  }, [api, pushError])

  async function refreshFlowImageModels() {
    try {
      const caps = await refreshFlowAccount({
        trigger: 'manual_refresh',
        forceRefresh: true,
        allowStaleWhileRevalidate: false,
      })
      if (caps?.discoveredLive && !caps.fromCache) {
        push(
          `Modelos do Google Flow atualizados via FlowPilot (${caps.imageModels.filter((m) => m.availableInAccount).length} disponíveis).`,
          'success',
        )
      } else {
        push(
          caps?.liveVerificationError || caps?.warning || 'FlowPilot indisponível no momento. Últimos dados preservados.',
          'default',
        )
      }
    } catch (error) {
      pushError(error, 'Não foi possível consultar os modelos no FlowPilot.')
    }
  }

  useEffect(() => {
    return api.antigravity.onAuthStateChanged((next) => {
      setAntigravity(next)
    })
  }, [api])

  useEffect(() => {
    if (!api.claude?.onAuthStateChanged) return
    return api.claude.onAuthStateChanged((next) => {
      setClaudeStatus(next)
      setClaudeLoadError(null)
      if (next.authState !== 'initializing') {
        setClaudeLoading(false)
      }
    })
  }, [api])

  const settingsLoaded = Boolean(settings)
  useEffect(() => {
    if (!settingsLoaded) return
    const target = stockMediaHighlight
      ? 'bancos-de-midia'
      : aiHighlight
        ? 'ia'
        : updatesHighlight
          ? 'atualizacoes'
          : null
    if (!target) return
    document.getElementById(target)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }, [aiHighlight, updatesHighlight, stockMediaHighlight, settingsLoaded])

  async function handleLogout() {
    setConfirmLogout(false)
    if (codexAuth) {
      try {
        await codexAuth.logout()
        push('Codex desvinculado.', 'default')
      } catch (error) {
        pushError(error, 'Não foi possível desvincular o Codex.')
      }
    }
  }

  async function handleTestConnection() {
    if (!codexAuth) return
    setTesting(true)
    try {
      await codexAuth.testConnection()
      const status = await api.codex.status()
      if (status.connected) {
        push('Codex pronto.', 'success')
      } else if (status.authState === 'not_found') {
        push('Codex não instalado.', 'error')
      } else {
        push('Codex encontrado, mas ainda não vinculado.', 'default')
      }
      await codexAuth.refresh()
      await agentModels.refresh('codex')
    } catch {
      push('Não foi possível testar a conexão.', 'error')
    } finally {
      setTesting(false)
    }
  }

  async function handleTestAntigravity() {
    setTestingAgy(true)
    try {
      const typedPath = settings?.antigravityBinaryPath?.trim() ?? ''
      if (settings && typedPath) {
        const saved = await api.settings.update({ antigravityBinaryPath: typedPath })
        setSettings(saved)
        onSettingsSaved?.(saved)
      }
      const status = await api.antigravity.healthCheck()
      setAntigravity(status)
      if (status.connected) {
        push('Antigravity conectado e pronto.', 'success')
      } else if (status.authState === 'not_found') {
        push('Antigravity CLI (`agy`) não encontrado. Instale o CLI ou selecione o agy.exe.', 'error')
      } else if (status.authState === 'not_authenticated') {
        push('CLI encontrado. Toque em Entrar com o Google.', 'default')
      } else if (status.authState === 'error') {
        push(status.message || 'O CLI encontrou um erro. Reinstale o agy.exe.', 'error')
      } else {
        push(status.message || 'Não foi possível conectar.', 'error')
      }
      return status
    } catch {
      push('Não foi possível testar o Antigravity.', 'error')
      return null
    } finally {
      setTestingAgy(false)
      void agentModels.refresh('antigravity')
    }
  }

  async function pickAntigravityBinary() {
    if (!settings) return
    try {
      const file = await api.dialog.selectExecutable()
      if (!file) return
      const next = { ...settings, antigravityBinaryPath: file }
      setSettings(next)
      const saved = await api.settings.update({ antigravityBinaryPath: file })
      savedSettingsRef.current = saved
      setSettings(saved)
      onSettingsSaved?.(saved)
      push('Caminho do Antigravity salvo.', 'success')
      const status = await handleTestAntigravity()
      if (status && status.authState === 'not_authenticated') setAgyLinkOpen(true)
    } catch (error) {
      pushError(error, 'Não foi possível salvar o caminho do Antigravity.')
    }
  }

  async function handleAntigravityLogout() {
    setConfirmAgyLogout(false)
    try {
      const next = await api.antigravity.logout()
      setAntigravity(next)
      push('Antigravity desvinculado.', 'default')
    } catch (error) {
      pushError(error, 'Não foi possível desvincular o Antigravity.')
    }
  }

  async function save() {
    if (!settings || saving) return
    const baseline = savedSettingsRef.current
    const dirtyPatch: Partial<AppSettings> = {}
    const keys = Object.keys(settings) as Array<keyof AppSettings>
    for (const key of keys) {
      if (key === 'notificationReadKeys') continue
      if (!baseline || JSON.stringify(settings[key]) !== JSON.stringify(baseline[key])) {
        ;(dirtyPatch as Record<string, unknown>)[key] = settings[key]
      }
    }
    const workspaceEdited =
      dirtyPatch.workspacePath !== undefined && typeof dirtyPatch.workspacePath === 'string'
    if (workspaceEdited && !dirtyPatch.workspacePath!.trim()) {
      push('Informe uma pasta de workspace válida antes de salvar.', 'error')
      return
    }
    setSaving(true)
    try {
      if (settings.accountName.trim() && (!baseline || settings.accountName !== baseline.accountName)) {
        await api.account.updateProfile(settings.accountName)
      }
      const next =
        Object.keys(dirtyPatch).length > 0
          ? await api.settings.update(dirtyPatch)
          : await api.settings.get()
      savedSettingsRef.current = next
      setSettings(next)
      onSettingsSaved?.(next)
      notifySettingsChanged()
      push('Alterações salvas.', 'success')
    } catch (error) {
      pushError(error, 'Não foi possível salvar as configurações.')
    } finally {
      setSaving(false)
    }
  }

  async function handleAtlasLogout() {
    setConfirmAtlasLogout(false)
    try {
      await api.account.signOut()
    } catch (error) {
      pushError(error, 'Não foi possível encerrar a sessão.')
    }
  }

  if (!settings) {
    return <div className="p-8 text-sm text-muted">Carregando configurações...</div>
  }

  const authState = codexAuth?.authState
  const statusLabel = codexAuth?.isConnected
    ? 'Pronto'
    : authState === 'not_found'
      ? 'Não instalado'
      : authState === 'authenticating'
        ? 'Vinculando...'
        : 'Não vinculado'

  const accountDisplay =
    codexAuth?.account?.loginType === 'api_key'
      ? 'API Key vinculada'
      : codexAuth?.isConnected || codexAuth?.account?.loginType === 'chatgpt'
        ? 'ChatGPT vinculada'
        : '—'

  const versionLabel = codexAuth?.status?.codexVersion ?? '—'

  return (
    <PageShell>
      <PageHeader
        breadcrumb="Atlas / Configurações"
        title="Configurações"
        subtitle="Ajuste o sistema para o seu fluxo de trabalho."
      />

      <div data-tour="page-actions" className="mb-6 grid grid-cols-1 gap-4 md:grid-cols-4">
        <StatusMini
          icon={Bot}
          title="Codex"
          value={statusLabel}
          ok={Boolean(codexAuth?.isConnected)}
        />
        <StatusMini
          icon={Sparkles}
          title="Antigravity"
          value={
            antigravity?.connected
              ? 'Pronto'
              : antigravity?.authState === 'authenticating'
                ? 'Entrando...'
                : antigravity?.authState === 'not_found'
                ? 'Não instalado'
                : antigravity?.authState === 'not_authenticated'
                  ? 'Sem login'
                  : '—'
          }
          ok={Boolean(antigravity?.connected)}
        />
        <StatusMini
          icon={Clapperboard}
          title="Claude"
          value={
            claudeStatus?.connected
              ? claudeStatus.activeModality === 'anthropic_api'
                ? 'Pronto (API)'
                : 'Pronto (CLI)'
              : claudeStatus?.authState === 'authenticating'
                ? 'Autenticando...'
                : claudeStatus?.authState === 'not_found'
                  ? 'Não instalado'
                  : claudeStatus?.authState === 'not_authenticated'
                    ? 'Sem login'
                    : claudeStatus?.authState === 'error' || Boolean(claudeLoadError)
                      ? 'Erro'
                      : claudeLoading || claudeStatus?.authState === 'initializing'
                        ? 'Verificando...'
                        : '—'
          }
          ok={Boolean(claudeStatus?.connected)}
        />
        <StatusMini icon={Monitor} title="Sistema" value="Estável" ok />
      </div>

      {/* Visual Renaissance (H7): seções navegáveis; infraestrutura em "Avançado", recolhido. */}
      <SettingsSectionNav advancedOpenByDefault={section === 'avancado'} />

      <SettingsSectionHeading id="geral" title="Geral" description="Sua conta, a introdução do Atlas e as áreas do estúdio." />
      <div className="mb-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
        <SettingsCard title="Áreas do Atlas" icon={LayoutGrid}>
          <p className="text-xs leading-relaxed text-muted">
            O Atlas está focado em Música: projetos, faixas, cortes, prompts, canais e Shorts.
          </p>
        </SettingsCard>
        <SettingsCard title="Introdução" icon={Compass}>
          <p className="text-xs leading-relaxed text-muted">
            A abertura e a introdução mostram o estúdio no primeiro acesso. Cada tela nova também tem um tutorial curto na primeira visita.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              icon={<Clapperboard className="h-4 w-4" />}
              onClick={() => window.dispatchEvent(new Event(FIRST_EXPERIENCE_REPLAY_EVENT))}
            >
              Rever a abertura
            </Button>
            <Button
              variant="secondary"
              icon={<Compass className="h-4 w-4" />}
              onClick={() => requestProductTourReplay()}
            >
              Rever a introdução
            </Button>
            <Button
              variant="ghost"
              onClick={() => {
                void api.settings
                  .update({ seenProductTours: [] })
                  .then((next) => {
                    setSettings(next)
                    onSettingsSaved?.(next)
                    push('Tutoriais das telas reativados.', 'success')
                  })
                  .catch((error) => pushError(error, 'Não foi possível reativar os tutoriais.'))
              }}
            >
              Repetir tutoriais das telas
            </Button>
          </div>
        </SettingsCard>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <SettingsCard title="Conta" icon={Bot}>
          <Row
            label="Foto"
            control={
              <div className="flex items-center gap-3">
                <div className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-full border border-border bg-hover">
                  {settings.accountPhotoDataUrl ? (
                    <img
                      src={settings.accountPhotoDataUrl}
                      alt="Foto de perfil"
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <User className="h-6 w-6 text-muted" />
                  )}
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="secondary"
                    className="h-9 px-3 text-xs"
                    onClick={() => {
                      void (async () => {
                        try {
                          const file = await api.dialog.selectImage()
                          if (!file) return
                          const next = await api.settings.setProfilePhoto(file)
                          setSettings(next)
                          onSettingsSaved?.(next)
                          push('Foto de perfil atualizada.', 'success')
                        } catch (error) {
                          pushError(error, 'Não foi possível usar esta imagem.')
                        }
                      })()
                    }}
                  >
                    Escolher foto
                  </Button>
                  {settings.accountPhotoPath ? (
                    <Button
                      variant="ghost"
                      className="h-9 px-3 text-xs"
                      onClick={() => {
                        void (async () => {
                          const next = await api.settings.clearProfilePhoto()
                          setSettings(next)
                          onSettingsSaved?.(next)
                          push('Foto de perfil removida.', 'default')
                        })()
                      }}
                    >
                      Remover
                    </Button>
                  ) : null}
                </div>
              </div>
            }
          />
          <Row
            label="Nome"
            control={
              <Input
                value={settings.accountName}
                onChange={(e) => setSettings({ ...settings, accountName: e.target.value })}
              />
            }
          />
          <Row
            label="Função"
            control={
              <Input
                value={settings.accountRole}
                onChange={(e) => setSettings({ ...settings, accountRole: e.target.value })}
              />
            }
          />
          <Row
            label="E-mail"
            control={
              <Input
                value={settings.accountEmail}
                readOnly
                className="opacity-80"
              />
            }
          />
          <div className="pt-1">
            <Button variant="secondary" className="h-9 px-3 text-xs" onClick={() => setConfirmAtlasLogout(true)}>
              Sair da conta
            </Button>
          </div>
        </SettingsCard>

      </div>

      <SettingsSectionHeading
        id="integracoes"
        title="Integrações de IA"
        description="Os assistentes que o Atlas usa para escrever, analisar e dirigir."
      />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <SettingsCard title="Codex" icon={Bot} id="ia" highlight={aiHighlight}>
          <KV
            label="Status"
            value={
              codexAuth?.isConnected
                ? '● Pronto'
                : authState === 'not_found'
                  ? 'Não instalado'
                  : '○ Não vinculado'
            }
            accent={codexAuth?.isConnected}
          />
          <KV label="Versão" value={versionLabel} />
          <KV label="Conta" value={accountDisplay} />
          {codexAuth?.isConnected && codexAuth.account?.email ? (
            <KV label="E-mail" value={codexAuth.account.email} />
          ) : null}
          <div className="mt-3">
            <AgentIntegrationModels
              provider="codex"
              snapshot={agentModels.bundle.codex}
              loading={agentModels.loading.codex}
              refreshing={agentModels.refreshing === 'codex' || agentModels.refreshing === 'all'}
              onRefresh={() => void agentModels.refresh('codex')}
              onModelChange={(model) => {
                void agentModels.setDefaultModel('codex', model).then((snapshot) => {
                  setSettings((current) =>
                    current
                      ? {
                          ...current,
                          defaultCodexModel: snapshot.currentModel || model,
                          codexModel: snapshot.currentModel || model,
                        }
                      : current,
                  )
                })
              }}
              onEffortChange={(effort) => {
                void agentModels.setReasoningEffort('codex', effort).then((snapshot) => {
                  setSettings((current) =>
                    current
                      ? { ...current, defaultCodexEffort: snapshot.currentReasoningEffort || effort }
                      : current,
                  )
                })
              }}
            />
          </div>
          <Row
            label="Auto-approval"
            control={
              <Select
                value={settings.autoApproval ? 'sim' : 'nao'}
                onChange={(e) =>
                  setSettings({ ...settings, autoApproval: e.target.value === 'sim' })
                }
                options={[
                  { value: 'nao', label: 'Desligado' },
                  { value: 'sim', label: 'Ligado' },
                ]}
              />
            }
          />
          <div className="mt-2 flex flex-wrap gap-2">
            {codexAuth?.isConnected ? (
              <Button
                variant="secondary"
                icon={<LogOut className="h-4 w-4" />}
                onClick={() => setConfirmLogout(true)}
              >
                Desvincular
              </Button>
            ) : authState === 'not_found' ? null : (
              <Button icon={<LinkIcon className="h-4 w-4" />} onClick={onRequestLink}>
                Vincular com ChatGPT
              </Button>
            )}
            <Button
              variant="secondary"
              icon={<RefreshCw className={`h-4 w-4 ${testing ? 'animate-spin' : ''}`} />}
              onClick={() => void handleTestConnection()}
              disabled={testing}
            >
              Reconectar
            </Button>
          </div>
        </SettingsCard>

        <SettingsCard title="Antigravity" icon={Sparkles} highlight={aiHighlight}>
          <KV
            label="Status"
            value={
              antigravity?.connected
                ? '● Pronto'
                : antigravity?.authState === 'not_found'
                  ? 'Não instalado'
                  : antigravity?.authState === 'not_authenticated'
                    ? 'Sem login'
                    : antigravity?.message || '—'
            }
            accent={Boolean(antigravity?.connected)}
          />
          <KV label="Versão" value={antigravity?.version || '—'} />
          <KV label="Conta" value={antigravity?.connected ? 'Google vinculada' : '—'} />
          <KV label="CLI" value={antigravity?.runtimePath || settings.antigravityBinaryPath || '—'} />
          <div className="mt-3">
            <AgentIntegrationModels
              provider="antigravity"
              snapshot={agentModels.bundle.antigravity}
              loading={agentModels.loading.antigravity}
              refreshing={
                agentModels.refreshing === 'antigravity' || agentModels.refreshing === 'all'
              }
              onRefresh={() => void agentModels.refresh('antigravity')}
              onModelChange={(model) => {
                void agentModels.setDefaultModel('antigravity', model).then((snapshot) => {
                  setSettings((current) =>
                    current
                      ? { ...current, defaultAntigravityModel: snapshot.currentModel || model }
                      : current,
                  )
                })
              }}
              onEffortChange={(effort) => {
                void agentModels.setReasoningEffort('antigravity', effort).then((snapshot) => {
                  setSettings((current) =>
                    current
                      ? {
                          ...current,
                          defaultAntigravityEffort: snapshot.currentReasoningEffort || effort,
                        }
                      : current,
                  )
                })
              }}
            />
          </div>
          <p className="text-xs leading-relaxed text-muted">
            {antigravity?.authState === 'not_found'
              ? 'O Atlas precisa do Antigravity CLI (`agy.exe`), não do aplicativo Antigravity. Instale o CLI e depois toque em Entrar com o Google.'
              : antigravity?.authState === 'error'
                ? 'O arquivo agy.exe foi encontrado, mas está danificado. Apague-o e instale o CLI de novo no PowerShell.'
                : 'Entre com sua conta Google no Antigravity para analisar a força dos títulos no calendário do canal.'}
          </p>
          {antigravity?.authState === 'not_found' || antigravity?.authState === 'error' ? (
            <details className="text-xs leading-relaxed text-muted-2">
              <summary className="cursor-pointer select-none text-muted hover:text-text">Como instalar pelo terminal</summary>
            <p className="mt-2">
              {antigravity.authState === 'error' ? (
                <>
                  No PowerShell:{' '}
                  <span className="font-mono text-text">
                    Remove-Item "$env:LOCALAPPDATA\agy\bin\agy.exe" -Force
                  </span>
                  <br />
                </>
              ) : null}
              Depois:{' '}
              <span className="font-mono text-text">irm https://antigravity.google/cli/install.ps1 | iex</span>
            </p>
            </details>
          ) : null}
          <Row
            label="Executável"
            control={
              <div className="flex gap-2">
                <Input
                  value={settings.antigravityBinaryPath}
                  onChange={(e) =>
                    setSettings({ ...settings, antigravityBinaryPath: e.target.value })
                  }
                  placeholder="Caminho do agy.exe"
                />
                <Button variant="secondary" className="h-11 shrink-0" onClick={() => void pickAntigravityBinary()}>
                  Arquivo
                </Button>
              </div>
            }
          />
          <div className="mt-2 flex flex-wrap gap-2">
            {antigravity?.connected ? (
              <Button
                variant="secondary"
                icon={<LogOut className="h-4 w-4" />}
                onClick={() => setConfirmAgyLogout(true)}
              >
                Desvincular Google
              </Button>
            ) : (
              <Button icon={<LogIn className="h-4 w-4" />} onClick={() => setAgyLinkOpen(true)}>
                Entrar com o Google
              </Button>
            )}
            {antigravity?.authState === 'not_found' || antigravity?.authState === 'error' ? (
              <Button
                variant="secondary"
                icon={<ExternalLink className="h-4 w-4" />}
                onClick={() => void api.system.openPath('https://antigravity.google/docs/cli/install/')}
              >
                Como instalar o CLI
              </Button>
            ) : null}
            <Button
              variant="secondary"
              icon={<RefreshCw className={`h-4 w-4 ${testingAgy ? 'animate-spin' : ''}`} />}
              onClick={() => void handleTestAntigravity()}
              disabled={testingAgy}
            >
              Testar conexão
            </Button>
          </div>
        </SettingsCard>

        <ClaudeSettingsCard
          settings={settings}
          status={claudeStatus}
          statusLoading={claudeLoading}
          statusLoadError={claudeLoadError}
          modelSnapshot={agentModels.bundle.claude}
          modelLoading={agentModels.loading.claude}
          modelRefreshing={agentModels.refreshing === 'claude' || agentModels.refreshing === 'all'}
          highlight={aiHighlight}
          onStatusChange={(next) => {
            setClaudeStatus(next)
            setClaudeLoadError(null)
            setClaudeLoading(false)
          }}
          onSettingsChange={(next) => {
            setSettings(next)
            onSettingsSaved?.(next)
          }}
          onRefreshModels={() => void agentModels.refresh('claude')}
          onModelChange={(model) => {
            void agentModels.setDefaultModel('claude', model).then((snapshot) => {
              setSettings((current) =>
                current
                  ? { ...current, defaultClaudeModel: snapshot.currentModel || model }
                  : current,
              )
            })
          }}
          onEffortChange={(effort) => {
            void agentModels.setReasoningEffort('claude', effort).then((snapshot) => {
              setSettings((current) =>
                current
                  ? { ...current, defaultClaudeEffort: snapshot.currentReasoningEffort || effort }
                  : current,
              )
            })
          }}
        />
        <SettingsCard
          title="Diretor de Edição e Pós-Produção"
          icon={Clapperboard}
          highlight={aiHighlight}
        >
          <p className="text-xs leading-relaxed text-muted">
            Funciona com <strong>Antigravity (Google)</strong>, <strong>Codex (OpenAI)</strong>,{' '}
            <strong>Claude (Anthropic)</strong> ou <strong>Edição manual local</strong>. Escolha o padrão para novas
            produções e para o Editor nativo (você também pode trocar individualmente em cada clipe).
          </p>
          <div className="flex flex-wrap gap-2 text-xs">
            {(
              [
                { id: 'antigravity', label: 'Antigravity', ready: Boolean(antigravity?.connected) },
                { id: 'codex', label: 'Codex', ready: Boolean(codexAuth?.isConnected) },
                { id: 'claude', label: 'Claude', ready: Boolean(claudeStatus?.connected) },
              ] as const
            ).map((item) => (
              <span
                key={item.id}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-medium',
                  item.ready
                    ? 'border-success/40 bg-success-subtle text-success'
                    : 'border-border-soft bg-elevated/40 text-muted',
                )}
              >
                <span
                  className={cn(
                    'h-1.5 w-1.5 rounded-full',
                    item.ready ? 'bg-success' : 'bg-muted-2',
                  )}
                />
                {item.label}: {item.ready ? 'Pronto' : 'Offline'}
              </span>
            ))}
          </div>
          <Row
            label="Diretor padrão"
            control={
              <Select
                data-testid="default-editing-director-provider-select"
                value={settings.defaultEditingDirectorProvider}
                onChange={(event) => {
                  const provider = event.target.value as EditingDirectorProvider
                  void api.settings
                    .update({ defaultEditingDirectorProvider: provider })
                    .then((saved) => {
                      setSettings(saved)
                      onSettingsSaved?.(saved)
                      notifySettingsChanged()
                      push(
                        `Diretor de edição padrão definido para ${EDITING_DIRECTOR_PROVIDER_LABELS[provider]}.`,
                        'success',
                      )
                    })
                    .catch((error) =>
                      pushError(error, 'Não foi possível atualizar o diretor de edição padrão.'),
                    )
                }}
                options={(
                  ['claude', 'codex', 'antigravity', 'manual'] as EditingDirectorProvider[]
                ).map((provider) => {
                  const ready =
                    provider === 'manual'
                      ? true
                      : provider === 'antigravity'
                        ? Boolean(antigravity?.connected)
                        : provider === 'codex'
                          ? Boolean(codexAuth?.isConnected)
                          : Boolean(claudeStatus?.connected)
                  return {
                    value: provider,
                    label:
                      provider === 'manual'
                        ? EDITING_DIRECTOR_PROVIDER_LABELS[provider]
                        : `${EDITING_DIRECTOR_PROVIDER_LABELS[provider]} · ${ready ? 'Pronto' : 'Offline'}`,
                  }
                })}
              />
            }
          />
          <Row
            label="Autonomia criativa"
            control={
              <Select
                data-testid="default-editing-director-autonomy-select"
                value={settings.defaultEditingDirectorAutonomyMode}
                onChange={(event) => {
                  const mode = event.target.value as EditingDirectorAutonomyMode
                  void api.settings
                    .update({ defaultEditingDirectorAutonomyMode: mode })
                    .then((saved) => {
                      setSettings(saved)
                      onSettingsSaved?.(saved)
                      notifySettingsChanged()
                      push(
                        `Autonomia padrão de direção atualizada para ${EDITING_DIRECTOR_AUTONOMY_LABELS[mode]}.`,
                        'success',
                      )
                    })
                    .catch((error) =>
                      pushError(error, 'Não foi possível atualizar a autonomia padrão de edição.'),
                    )
                }}
                options={(
                  [
                    'manual',
                    'assisted',
                    'autonomous_direction',
                    'full_creative_director',
                  ] as EditingDirectorAutonomyMode[]
                ).map((mode) => ({
                  value: mode,
                  label: EDITING_DIRECTOR_AUTONOMY_LABELS[mode],
                }))}
              />
            }
          />
          <p className="text-xs leading-relaxed text-muted">
            O provedor de edição é independente do provedor de planejamento. Se o diretor escolhido estiver
            indisponível, o Atlas avisa claramente e nunca troca o provedor silenciosamente.
          </p>
        </SettingsCard>
      </div>

      <SettingsSectionHeading
        id="producao"
        title="Produção"
        description="Onde os projetos ficam e o modelo padrão das imagens do Clipe com IA."
      />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <SettingsCard title="Projeto" icon={Monitor}>
          <Row
            label="Pasta padrão"
            control={
              <Input
                value={settings.workspacePath}
                onChange={(e) => setSettings({ ...settings, workspacePath: e.target.value })}
              />
            }
          />
          <Row
            label="Pastas dos projetos"
            control={
              <div className="space-y-1.5">
                <div className="flex gap-2">
                  <Input
                    value={settings.projectsRoot}
                    onChange={(e) => setSettings({ ...settings, projectsRoot: e.target.value })}
                    placeholder="Ex.: C:\Users\voce\Documents\Atlas Studio"
                  />
                  <Button
                    variant="secondary"
                    className="h-11 shrink-0"
                    onClick={() => {
                      void api.dialog.selectFolder().then((folder) => {
                        if (!folder) return
                        setSettings({ ...settings, projectsRoot: folder })
                      })
                    }}
                  >
                    Pasta
                  </Button>
                </div>
                <p className="text-xs text-muted-2">
                  O Atlas cria as pastas dos projetos em Musica/ dentro desta raiz.
                </p>
              </div>
            }
          />
          <Row
            label="Idioma padrão"
            control={
              <Select
                value={settings.defaultLanguage}
                onChange={(e) => setSettings({ ...settings, defaultLanguage: e.target.value })}
                options={['Alemão', 'Inglês', 'Português'].map((l) => ({ value: l, label: l }))}
              />
            }
          />
        </SettingsCard>

        <SettingsCard title="Atlas Flow — Conexão local" icon={LinkIcon}>
          <p className="text-xs leading-relaxed text-muted">Configure o conector do estúdio Atlas Flow para gerar imagens e vídeos.</p>
          <Button type="button" variant="secondary" icon={<LinkIcon className="h-3.5 w-3.5" />} onClick={() => navigate(MUSIC_FLOW_CONFIG_PATH)}>
            Configurar conexão Atlas Flow
          </Button>
        </SettingsCard>

        <SettingsCard title="Geração de Imagens — Google Flow (Clipe com IA)" icon={ImageIcon}>
          <p className="text-xs leading-relaxed text-muted">
            Define o modelo padrão aplicado às novas produções do Clipe com IA (referências visuais e frames iniciais).
            Você pode alterar o modelo individualmente em cada produção antes de iniciar a geração.
          </p>
          {(() => {
            const currentDefault =
              settings.defaultAiStudioImageModel?.trim() || DEFAULT_AI_STUDIO_IMAGE_MODEL
            const catalog = flowImageModels?.models ?? [
              {
                id: 'Nano Banana Pro',
                label: 'Nano Banana Pro',
                credits: null,
                estimatedCredits: null,
                creditsSource: 'unknown' as const,
                pricingStatus: 'unknown' as const,
                aspectRatios: ['16:9', '9:16', '1:1'],
                availableInFlow: false,
                discoveredFromFlowPilot: false,
              },
              {
                id: 'Nano Banana 2.1',
                label: 'Nano Banana 2.1',
                credits: null,
                estimatedCredits: null,
                creditsSource: 'unknown' as const,
                pricingStatus: 'unknown' as const,
                aspectRatios: ['16:9', '9:16', '1:1'],
                availableInFlow: false,
                discoveredFromFlowPilot: false,
              },
            ]
            const selectedMeta = catalog.find(
              (m) => m.id.toLowerCase() === currentDefault.toLowerCase(),
            )
            return (
              <>
                <Row
                  label="Modelo padrão"
                  control={
                    <div className="flex gap-2">
                      <Select
                        data-testid="settings-default-image-model"
                        value={currentDefault}
                        onChange={(e) =>
                          setSettings({
                            ...settings,
                            defaultAiStudioImageModel: e.target.value,
                          })
                        }
                        options={catalog.map((m) => ({
                          value: m.id,
                          label: `${m.label} — ${
                            m.pricingStatus === 'confirmed_free'
                              ? '0 créd./img (gratuito confirmado)'
                              : m.pricingStatus === 'confirmed_paid' && m.estimatedCredits != null
                                ? `${m.estimatedCredits} créd./img (FlowPilot)`
                                : 'Custo desconhecido (consultar FlowPilot)'
                          }${flowImageModels?.discoveredLive && !m.availableInFlow ? ' [Indisponível nesta conta]' : ''}`,
                        }))}
                      />
                      <Button
                        variant="secondary"
                        className="h-11 shrink-0"
                        icon={<RefreshCw className={`h-4 w-4 ${loadingFlowModels ? 'animate-spin' : ''}`} />}
                        onClick={() => void refreshFlowImageModels()}
                        disabled={loadingFlowModels}
                        title="Consultar modelos disponíveis diretamente no FlowPilot (somente leitura)"
                      >
                        Atualizar
                      </Button>
                    </div>
                  }
                />
                {selectedMeta?.description ? (
                  <p className="text-xs text-muted-2">{selectedMeta.description}</p>
                ) : null}
                <p className="text-xs text-muted-2">
                  {flowImageModels?.discoveredLive
                    ? `Descoberta real via FlowPilot: ${catalog.filter((m) => m.availableInFlow).map((m) => m.id).join(', ')}.`
                    : flowImageModels?.warning || 'Catálogo padrão (Nano Banana Pro e Nano Banana 2.1).'}
                  {' '}O Atlas nunca substitui o modelo automaticamente caso o escolhido esteja indisponível.
                </p>
                {selectedMeta && !selectedMeta.availableInFlow ? (
                  <p className="rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-xs text-danger">
                    O modelo "{selectedMeta.id}" não está disponível no Google Flow atual. Escolha um modelo
                    disponível para evitar bloqueio ao gerar.
                  </p>
                ) : null}
              </>
            )
          })()}
        </SettingsCard>
      </div>

      <div className="space-y-4">
        <SettingsSectionHeading id="sistema" title="Sistema" description="Versão do Atlas e atualizações." />
        <UpdatesSettingsCard
          settings={settings}
          highlight={updatesHighlight}
          onSettingsChange={(next) => {
            setSettings(next)
            onSettingsSaved?.(next)
          }}
        />

        <CreativeToolkitCard />

        <StockMediaSettingsCard highlight={stockMediaHighlight} />

        <SettingsSectionHeading
          id="avancado"
          title="Avançado"
          description="GPU na nuvem (RunPod/ComfyUI), credenciais técnicas e diagnóstico. Raramente precisa mudar."
        />
        <details id="avancado-detalhes" open={section === 'avancado'} className="group rounded-2xl border border-border-soft bg-card/40">
          <summary className="cursor-pointer select-none px-5 py-4 text-body font-medium text-muted hover:text-text">
            Mostrar configurações avançadas
          </summary>
          <div className="space-y-4 px-1 pb-1">
        <ComfySettingsCard />
        <SettingsCard
          icon={Monitor}
          title="Execução Silenciosa & Diagnóstico Técnico"
        >
          <p className="text-xs text-muted-2">
            Todos os processos internos (Antigravity, Codex, FlowPilot, MCP, FFmpeg, Whisper e OCR) executam em
            segundo plano sem abrir janelas de PowerShell ou CMD.
          </p>
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border-soft bg-surface px-3.5 py-3">
            <div className="min-w-0 flex-1">
              <div className="text-xs font-semibold text-ivory">
                Modo de diagnóstico para desenvolvedores (opcional)
              </div>
              <div className="mt-0.5 text-xs leading-relaxed text-muted">
                Desativado por padrão. Quando ativado, exibe PIDs, sondagens rápidas do sistema e expande
                automaticamente os logs técnicos (stdout/stderr) dentro da interface — sem abrir terminais externos.
              </div>
            </div>
            <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-text">
              <input
                type="checkbox"
                data-testid="toggle-developer-diagnostics-mode"
                checked={Boolean(settings.developerDiagnosticsMode)}
                onChange={async (e) => {
                  const enabled = e.target.checked
                  try {
                    const next = await api.settings.update({ developerDiagnosticsMode: enabled })
                    savedSettingsRef.current = next
                    setSettings(next)
                    onSettingsSaved?.(next)
                    notifySettingsChanged()
                    push(
                      enabled
                        ? 'Modo de diagnóstico para desenvolvedores ativado na interface.'
                        : 'Modo de diagnóstico para desenvolvedores desativado.',
                    )
                  } catch (error) {
                    pushError(error, 'Não foi possível atualizar o modo de diagnóstico.')
                  }
                }}
                className="h-4 w-4 rounded border-border accent-accent"
              />
              {settings.developerDiagnosticsMode ? 'Ativado' : 'Desativado'}
            </label>
          </div>

          <div className="mt-3">
            <InternalProcessMonitorList compact maxItems={12} />
          </div>
        </SettingsCard>
          </div>
        </details>
      </div>

      <div className="mt-5 flex justify-end gap-3">
        <Button
          variant="secondary"
          disabled={saving}
          onClick={() => {
            void api.settings
              .get()
              .then((fresh) => {
                savedSettingsRef.current = fresh
                setSettings(fresh)
              })
              .catch((err) => pushError(err, 'Não foi possível recarregar as configurações.'))
          }}
        >
          Cancelar
        </Button>
        <Button icon={<Save className="h-4 w-4" />} disabled={saving} onClick={() => void save()}>
          {saving ? 'Salvando...' : 'Salvar alterações'}
        </Button>
      </div>

      <ConfirmDialog
        open={confirmAtlasLogout}
        title="Sair da conta"
        message="Você volta para a tela de login. Os dados locais deste computador continuam aqui."
        confirmLabel="Sair"
        onConfirm={() => void handleAtlasLogout()}
        onClose={() => setConfirmAtlasLogout(false)}
      />

      <ConfirmDialog
        open={confirmLogout}
        title="Desvincular Codex"
        message="Tem certeza que deseja desvincular o Codex? Você precisará vincular novamente para gerar roteiros."
        confirmLabel="Desvincular"
        onConfirm={() => void handleLogout()}
        onClose={() => setConfirmLogout(false)}
      />

      <ConfirmDialog
        open={confirmAgyLogout}
        title="Desvincular Google"
        message="O Antigravity deixa de analisar títulos até você entrar de novo com o Google."
        confirmLabel="Desvincular"
        onConfirm={() => void handleAntigravityLogout()}
        onClose={() => setConfirmAgyLogout(false)}
      />

      <AntigravityLinkModal
        open={agyLinkOpen}
        status={antigravity}
        onClose={() => setAgyLinkOpen(false)}
        onStatus={setAntigravity}
      />
    </PageShell>
  )
}

function StatusMini({
  icon: Icon,
  title,
  value,
  ok,
}: {
  icon: typeof Bot
  title: string
  value: string
  ok?: boolean
}) {
  return (
    <Card className="flex flex-col items-center gap-2 py-5 text-center">
      <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-elevated text-text">
        <Icon className="h-4.5 w-4.5" />
      </div>
      <div className="text-sm font-medium text-ivory">{title}</div>
      <div className="inline-flex items-center gap-2 text-xs text-muted">
        <span className={`h-1.5 w-1.5 rounded-full ${ok ? 'bg-success' : 'bg-danger'}`} />
        {value}
      </div>
    </Card>
  )
}

const SETTINGS_SECTIONS: Array<{ id: string; label: string }> = [
  { id: 'geral', label: 'Geral' },
  { id: 'integracoes', label: 'Integrações de IA' },
  { id: 'producao', label: 'Produção' },
  { id: 'sistema', label: 'Sistema' },
  { id: 'avancado', label: 'Avançado' },
]

/** Barra de seções fixa no topo da página. "Avançado" também abre o bloco recolhido. */
function SettingsSectionNav({ advancedOpenByDefault }: { advancedOpenByDefault: boolean }) {
  useEffect(() => {
    if (!advancedOpenByDefault) return
    document.getElementById('avancado')?.scrollIntoView({ block: 'start' })
  }, [advancedOpenByDefault])
  return (
    <nav
      aria-label="Seções das configurações"
      className="sticky top-0 z-10 -mx-1 mb-6 flex flex-wrap gap-2 border-b border-border-soft/70 bg-bg px-1 py-2.5"
    >
      {SETTINGS_SECTIONS.map((item) => (
        <button
          key={item.id}
          type="button"
          onClick={() => {
            if (item.id === 'avancado') {
              const details = document.getElementById('avancado-detalhes') as HTMLDetailsElement | null
              if (details) details.open = true
            }
            document.getElementById(item.id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
          }}
          className="inline-flex h-8.5 items-center rounded-full border border-border-soft bg-card px-3.5 text-xs font-medium text-muted transition-colors hover:border-border-strong hover:text-ivory"
        >
          {item.label}
        </button>
      ))}
    </nav>
  )
}

function SettingsSectionHeading({ id, title, description }: { id: string; title: string; description?: string }) {
  return (
    <div id={id} className="mb-3.5 mt-8 scroll-mt-24 first-of-type:mt-0">
      <h2 className="font-display text-[1.45rem] leading-tight tracking-[-0.015em] text-ivory">{title}</h2>
      {description ? <p className="mt-1 text-sm text-muted">{description}</p> : null}
    </div>
  )
}

function SettingsCard({
  title,
  icon: Icon,
  children,
  id,
  highlight,
}: {
  title: string
  icon: typeof Bot
  children: ReactNode
  id?: string
  highlight?: boolean
}) {
  return (
    <Card id={id} className={cn(id && 'scroll-mt-4', highlight && 'ring-1 ring-accent/40')}>
      <div className="mb-4 flex items-center gap-2">
        <Icon className="h-4 w-4 text-muted" />
        <h3 className="text-sm font-semibold text-ivory">{title}</h3>
      </div>
      <div className="space-y-3">{children}</div>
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
    <div className="flex items-center justify-between border-b border-border-soft py-2 text-sm last:border-0">
      <span className="text-muted">{label}</span>
      <span
        className={`max-w-[60%] truncate text-right ${accent ? 'font-medium text-success' : 'font-medium text-text'}`}
      >
        {value}
      </span>
    </div>
  )
}
