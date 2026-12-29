import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { Monitor, Bot, Save, LogOut, Link as LinkIcon, RefreshCw, User, Sparkles, LogIn, ExternalLink, Compass, Clapperboard, Image as ImageIcon, FolderOpen, Film, Cpu, LibraryBig, Download, Activity, Video } from 'lucide-react'
import type { AiModelsSnapshot } from '@shared/aiModels/contracts'
import {
  ATLAS_AI_PROVIDER_FULL_LABELS,
  ATLAS_AI_PROVIDER_IDS,
  type AtlasAiProviderId,
} from '@shared/ai/providers'
import type { AntigravityStatus, AppSettings, ClaudeProviderStatus } from '@shared/types'
import {
  EDITING_DIRECTOR_AUTONOMY_LABELS,
  EDITING_DIRECTOR_PROVIDER_LABELS,
  type EditingDirectorAutonomyMode,
  type EditingDirectorProvider,
} from '@shared/agents/claude'
import { DEFAULT_AI_STUDIO_IMAGE_MODEL } from '@shared/aiStudio/flowImageModels'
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
import { DatabaseBackupCard } from '../components/settings/DatabaseBackupCard'
import { FlowConnectionSettings } from '../components/settings/FlowConnectionSettings'
import { FreeModelsCard } from '../components/settings/FreeModelsCard'
import { LocalEnvironmentCard } from '../components/settings/LocalEnvironmentCard'
import { StockMediaSettingsCard } from '../components/settings/StockMediaSettingsCard'
import { useAgentModels } from '../hooks/useAgentModels'
import { useAtlasAiProviders } from '../hooks/useAtlasAiProviders'
import { cn } from '../lib/utils'
import { SettingsTabPanel, SettingsTabs } from '../components/settings/SettingsTabs'
import { mergeSavedSettingsDraft, resolveSettingsTab, settingsDraftPatch, SETTINGS_TABS, type SettingsTabId } from '../lib/settingsNavigation'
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
  const [aiModelsSnapshot, setAiModelsSnapshot] = useState<AiModelsSnapshot | null>(null)
  const [claudeLoading, setClaudeLoading] = useState(true)
  const [claudeLoadError, setClaudeLoadError] = useState<string | null>(null)
  const [testingAgy, setTestingAgy] = useState(false)
  const [agyLinkOpen, setAgyLinkOpen] = useState(false)
  const [confirmAgyLogout, setConfirmAgyLogout] = useState(false)
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const location = useLocation()
  const activeTab = resolveSettingsTab(searchParams.get('secao'), location.hash)
  const [activeProvider, setActiveProvider] = useState<'codex' | 'antigravity' | 'claude'>('codex')
  const panelScrollRef = useRef<HTMLDivElement>(null)
  const selectedCategory = SETTINGS_TABS.find((tab) => tab.id === activeTab)!
  const [loadError, setLoadError] = useState(false)

  function selectTab(id: SettingsTabId) {
    if (id === activeTab) return
    const query = new URLSearchParams(searchParams)
    query.set('secao', id)
    navigate({ pathname: location.pathname, search: query.toString(), hash: '' })
  }

  const agentModels = useAgentModels()
  const atlasAi = useAtlasAiProviders()

  const {
    loading: loadingFlowModels,
    imageModelsResponse: flowImageModels,
    refresh: refreshFlowAccount,
  } = useFlowAccountCapabilities({
    autoLoad: activeTab === 'flow',
    selectedImageModelId: settings?.defaultAiStudioImageModel ?? DEFAULT_AI_STUDIO_IMAGE_MODEL,
    defaultImageModel: settings?.defaultAiStudioImageModel ?? DEFAULT_AI_STUDIO_IMAGE_MODEL,
  })

  useEffect(() => {
    let cancelled = false
    void (async () => {
      let claudeErr: string | null = null
      const [s, agy, claude, freeSnap] = await Promise.all([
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
        api.aiModels?.getSnapshot ? api.aiModels.getSnapshot().catch(() => null) : Promise.resolve(null),
      ])
      if (cancelled) return
      savedSettingsRef.current = { ...s }
      setSettings({ ...s })
      setAntigravity(agy)
      setClaudeStatus(claude)
      setAiModelsSnapshot(freeSnap)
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
      if (!cancelled) { setClaudeLoading(false); setLoadError(true) }
      pushError(error, 'Não foi possível carregar as configurações.')
    })
    return () => {
      cancelled = true
    }
  }, [api, pushError])

  useEffect(() => {
    if (activeTab !== 'editor' || !api.aiModels?.getSnapshot) return
    let cancelled = false
    void api.aiModels.getSnapshot().then((snap) => {
      if (!cancelled && snap) setAiModelsSnapshot(snap)
    }).catch(() => undefined)
    return () => { cancelled = true }
  }, [activeTab, api])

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

  useEffect(() => {
    if (panelScrollRef.current) panelScrollRef.current.scrollTop = 0
  }, [activeTab, activeProvider])

  function acceptSavedSettings(next: AppSettings, committedKeys: readonly (keyof AppSettings)[] = []) {
    const baseline = savedSettingsRef.current
    savedSettingsRef.current = { ...next }
    setSettings((current) => mergeSavedSettingsDraft(baseline, current, next, committedKeys))
    onSettingsSaved?.(next)
  }

  function acceptSavedPatch(patch: Partial<AppSettings>) {
    const baseline = savedSettingsRef.current
    if (!baseline) return
    acceptSavedSettings({ ...baseline, ...patch }, Object.keys(patch) as (keyof AppSettings)[])
  }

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

  async function handleTestAntigravity(pathOverride?: string) {
    setTestingAgy(true)
    try {
      const typedPath = (pathOverride ?? settings?.antigravityBinaryPath ?? '').trim()
      if (settings && typedPath) {
        const saved = await api.settings.update({ antigravityBinaryPath: typedPath })
        acceptSavedSettings(saved, ['antigravityBinaryPath'])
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
      const saved = await api.settings.update({ antigravityBinaryPath: file })
      acceptSavedSettings(saved, ['antigravityBinaryPath'])
      push('Caminho do Antigravity salvo.', 'success')
      const status = await handleTestAntigravity(file)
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
    const dirtyPatch = settingsDraftPatch(baseline, settings)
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
      acceptSavedSettings(next, Object.keys(dirtyPatch) as (keyof AppSettings)[])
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
    return <PageShell><p role="status" className="text-sm text-muted">{loadError ? 'Não foi possível carregar as configurações. Abra a página novamente para tentar.' : 'Carregando configurações…'}</p></PageShell>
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

  const dirty = Object.keys(settingsDraftPatch(savedSettingsRef.current, settings)).length > 0
  const icons = { geral: User, producao: FolderOpen, ia: Sparkles, editor: Film, flow: Video, lipsync: Cpu, 'bancos-de-midia': LibraryBig, atualizacoes: Download, diagnostico: Activity } as const
  const providerTabs = [
    { id: 'codex', label: 'Codex', status: statusLabel, connected: Boolean(codexAuth?.isConnected) },
    { id: 'antigravity', label: 'Antigravity', status: antigravity?.connected ? 'Pronto' : antigravity?.authState === 'authenticating' ? 'Entrando…' : antigravity?.authState === 'not_found' ? 'Não instalado' : antigravity?.authState === 'error' ? 'Erro' : antigravity?.authState === 'not_authenticated' ? 'Sem login' : 'Não verificado', connected: Boolean(antigravity?.connected) },
    { id: 'claude', label: 'Claude', status: claudeStatus?.connected ? 'Pronto' : claudeStatus?.authState === 'authenticating' ? 'Autenticando…' : claudeLoading ? 'Verificando…' : claudeStatus?.authState === 'not_found' ? 'Não instalado' : claudeLoadError || claudeStatus?.authState === 'error' ? 'Erro' : 'Sem login', connected: Boolean(claudeStatus?.connected) },
  ] as const

  async function discardChanges() {
    try {
      const fresh = await api.settings.get()
      savedSettingsRef.current = { ...fresh }
      setSettings({ ...fresh })
    } catch (err) {
      pushError(err, 'Não foi possível recarregar as configurações.')
    }
  }

  return (
    <PageShell scroll={false} className="flex min-h-0 flex-col">
      <header className="mb-4 flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-border-soft pb-4">
        <div className="min-w-0">
          <h1 className="font-display text-[28px] leading-tight text-text">Configurações</h1>
          <p className="mt-1 text-sm text-muted">Preferências do estúdio e integrações.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {dirty && <span role="status" className="mr-1 flex items-center gap-1.5 text-xs text-warning"><span aria-hidden className="h-1.5 w-1.5 rounded-full bg-warning" /> Alterações pendentes</span>}
          {dirty && <Button variant="secondary" disabled={saving} onClick={() => void discardChanges()}>Descartar</Button>}
          <Button icon={<Save className="h-4 w-4" />} disabled={saving || !dirty} onClick={() => void save()}>
            {saving ? 'Salvando…' : 'Salvar alterações'}
          </Button>
        </div>
      </header>
      <div className="@container min-h-0 min-w-0 flex-1">
        <div className="flex h-full min-h-0 flex-col gap-4 @min-[820px]:grid @min-[820px]:grid-cols-[200px_minmax(0,1fr)] @min-[820px]:gap-7 @min-[1050px]:grid-cols-[220px_minmax(0,1fr)]">
          <nav data-tour="page-actions" aria-label="Navegação das configurações" className="shrink-0 min-w-0 @min-[820px]:overflow-y-auto @min-[820px]:border-r @min-[820px]:border-border-soft @min-[820px]:pr-3">
            <SettingsTabs id="settings" label="Abas de configurações" items={SETTINGS_TABS.map((tab) => ({ ...tab, icon: icons[tab.id] }))} selected={activeTab} onSelect={selectTab} />
          </nav>
          <div ref={panelScrollRef} className="min-h-0 min-w-0 flex-1 overflow-y-auto overflow-x-hidden pr-1 pb-5">
            <div className="max-w-5xl">
              <div className="mb-5">
                <h2 className="text-xl font-semibold leading-tight tracking-tight text-ivory">{selectedCategory.title}</h2>
                <p className="mt-1.5 text-sm leading-relaxed text-muted">{selectedCategory.description}</p>
              </div>
            <SettingsTabPanel group="settings" id="geral" active={activeTab === 'geral'}>
              <div className="space-y-4">
        <SettingsCard title="Perfil" icon={User}>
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
                          acceptSavedSettings(next, ['accountPhotoPath', 'accountPhotoDataUrl'])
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
                          acceptSavedSettings(next, ['accountPhotoPath', 'accountPhotoDataUrl'])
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
                aria-label="Nome"
                value={settings.accountName}
                onChange={(e) => setSettings({ ...settings, accountName: e.target.value })}
              />
            }
          />
          <Row
            label="Função"
            control={
              <Input
                aria-label="Função"
                value={settings.accountRole}
                onChange={(e) => setSettings({ ...settings, accountRole: e.target.value })}
              />
            }
          />
          <Row
            label="E-mail"
            control={
              <Input
                aria-label="E-mail"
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
                    acceptSavedSettings(next, ['seenProductTours'])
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
            </SettingsTabPanel>
            <SettingsTabPanel group="settings" id="producao" active={activeTab === 'producao'}>
              <div className="space-y-4">
        <SettingsCard title="Pastas e idioma" icon={FolderOpen}>
          <Row
            label="Pasta padrão"
            control={
              <Input
                aria-label="Pasta padrão"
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
                    aria-label="Pastas dos projetos"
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
                        setSettings((current) => current ? { ...current, projectsRoot: folder } : current)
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
                aria-label="Idioma padrão"
                value={settings.defaultLanguage}
                onChange={(e) => setSettings({ ...settings, defaultLanguage: e.target.value })}
                options={['Alemão', 'Inglês', 'Português'].map((l) => ({ value: l, label: l }))}
              />
            }
          />
        </SettingsCard>
              </div>
            </SettingsTabPanel>
            <SettingsTabPanel group="settings" id="ia" active={activeTab === 'ia'}>
              <div className="space-y-4">
                <SettingsCard title="IA padrão do Atlas" icon={Sparkles}>
                  <p className="text-xs leading-relaxed text-muted">
                    Escolha qual IA o Atlas usa por padrão em todo o estúdio (títulos, descrições, thumbs, capas, coletâneas, Shorts, Editor, Atlas Preview, Neural, Live Director, AI Studio, prompts e cortes). Por padrão, o Atlas inicia com Antigravity; você sempre pode trocar na hora em cada tela se o limite de uma IA acabar.
                  </p>
                  <Row
                    label="IA padrão global"
                    control={
                      <Select
                        aria-label="IA padrão global do Atlas"
                        data-testid="default-atlas-ai-provider-select"
                        value={settings.defaultAtlasAiProvider ?? ''}
                        onChange={(event) => {
                          const raw = event.target.value
                          const next = (raw ? raw : null) as AtlasAiProviderId | null
                          void api.settings
                            .update(
                              next
                                ? { defaultAtlasAiProvider: next, defaultEditingDirectorProvider: next }
                                : { defaultAtlasAiProvider: null },
                            )
                            .then((saved) => {
                              acceptSavedSettings(
                                saved,
                                next
                                  ? ['defaultAtlasAiProvider', 'defaultEditingDirectorProvider']
                                  : ['defaultAtlasAiProvider'],
                              )
                              notifySettingsChanged()
                              push(
                                next
                                  ? `IA padrão do Atlas definida para ${ATLAS_AI_PROVIDER_FULL_LABELS[next]}.`
                                  : 'IA padrão do Atlas definida como Automático (prioriza Antigravity ou primeira conectada).',
                                'success',
                              )
                            })
                            .catch((error) => {
                              pushError(error, 'Não foi possível salvar a IA padrão do Atlas.')
                            })
                        }}
                        options={[
                          { value: '', label: 'Automático (primeira IA conectada)' },
                          ...ATLAS_AI_PROVIDER_IDS.map((id) => {
                            const info = atlasAi.providers.find((p) => p.id === id)
                            const ready = Boolean(info?.ready)
                            return {
                              value: id,
                              label: `${ATLAS_AI_PROVIDER_FULL_LABELS[id]}${ready ? ' (pronto)' : ' (indisponível)'}`,
                            }
                          }),
                        ]}
                      />
                    }
                  />
                </SettingsCard>
                <SettingsTabs id="settings-provider" label="Assistentes de IA" variant="providers" items={providerTabs} selected={activeProvider} onSelect={setActiveProvider} />
                <SettingsTabPanel group="settings-provider" id="codex" active={activeProvider === 'codex'}>
        <SettingsCard title="Codex" icon={Bot}>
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
                  acceptSavedPatch({ defaultCodexModel: snapshot.currentModel || model, codexModel: snapshot.currentModel || model })
                })
              }}
              onEffortChange={(effort) => {
                void agentModels.setReasoningEffort('codex', effort).then((snapshot) => {
                  acceptSavedPatch({ defaultCodexEffort: snapshot.currentReasoningEffort || effort })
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
                </SettingsTabPanel>
                <SettingsTabPanel group="settings-provider" id="antigravity" active={activeProvider === 'antigravity'}>
        <SettingsCard title="Antigravity" icon={Sparkles}>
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
                  acceptSavedPatch({ defaultAntigravityModel: snapshot.currentModel || model })
                })
              }}
              onEffortChange={(effort) => {
                void agentModels.setReasoningEffort('antigravity', effort).then((snapshot) => {
                  acceptSavedPatch({ defaultAntigravityEffort: snapshot.currentReasoningEffort || effort })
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
                </SettingsTabPanel>
                <SettingsTabPanel group="settings-provider" id="claude" active={activeProvider === 'claude'}>
        <ClaudeSettingsCard
          settings={settings}
          status={claudeStatus}
          statusLoading={claudeLoading}
          statusLoadError={claudeLoadError}
          modelSnapshot={agentModels.bundle.claude}
          modelLoading={agentModels.loading.claude}
          modelRefreshing={agentModels.refreshing === 'claude' || agentModels.refreshing === 'all'}
          onStatusChange={(next) => {
            setClaudeStatus(next)
            setClaudeLoadError(null)
            setClaudeLoading(false)
          }}
          onSettingsChange={(next, committedKeys) => {
            if (committedKeys) acceptSavedSettings(next, committedKeys)
            else setSettings(next)
          }}
          onRefreshModels={() => void agentModels.refresh('claude')}
          onModelChange={(model) => {
            void agentModels.setDefaultModel('claude', model).then((snapshot) => {
              acceptSavedPatch({ defaultClaudeModel: snapshot.currentModel || model })
            })
          }}
          onEffortChange={(effort) => {
            void agentModels.setReasoningEffort('claude', effort).then((snapshot) => {
              acceptSavedPatch({ defaultClaudeEffort: snapshot.currentReasoningEffort || effort })
            })
          }}
        />
                </SettingsTabPanel>
                <FreeModelsCard />
              </div>
            </SettingsTabPanel>
            <SettingsTabPanel group="settings" id="editor" active={activeTab === 'editor'}>
              <div className="space-y-4">
        <SettingsCard
          title="Diretor de Edição e Pós-Produção"
          icon={Clapperboard}
        >
          <p className="text-xs leading-relaxed text-muted">
            Funciona com <strong>Antigravity (Google)</strong>, <strong>Codex (OpenAI)</strong>,{' '}
            <strong>Claude (Anthropic)</strong>, <strong>Modelos gratuitos (rodízio automático)</strong> ou{' '}
            <strong>Edição manual local</strong>. Escolha o padrão para novas produções e para o Editor nativo (você
            também pode trocar individualmente em cada clipe).
          </p>
          <div className="flex flex-wrap gap-2 text-xs">
            {(
              [
                { id: 'antigravity', label: 'Antigravity', ready: Boolean(antigravity?.connected) },
                { id: 'codex', label: 'Codex', ready: Boolean(codexAuth?.isConnected) },
                { id: 'claude', label: 'Claude', ready: Boolean(claudeStatus?.connected) },
                {
                  id: 'free_auto',
                  label: 'Grátis (Automático)',
                  ready: Boolean(
                    aiModelsSnapshot?.enabled &&
                      aiModelsSnapshot.providers.some(
                        (p) => p.keyHint !== null && (p.status === 'connected' || p.status === 'key_saved') && p.usedToday < p.dailyLimit,
                      ),
                  ),
                },
                ...(aiModelsSnapshot?.providers ?? [])
                  .filter((p) => p.keyHint !== null)
                  .map((p) => ({
                    id: p.id,
                    label: `${p.name} (Grátis)`,
                    ready: Boolean(
                      aiModelsSnapshot?.enabled &&
                        (p.status === 'connected' || p.status === 'key_saved') &&
                        p.usedToday < p.dailyLimit,
                    ),
                  })),
              ]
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
                      acceptSavedSettings(saved, ['defaultEditingDirectorProvider'])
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
                  ['claude', 'codex', 'antigravity', 'free_auto', 'groq', 'google', 'cloudflare', 'mistral', 'openrouter', 'manual'] as EditingDirectorProvider[]
                ).map((provider) => {
                  const ready =
                    provider === 'manual'
                      ? true
                      : provider === 'antigravity'
                        ? Boolean(antigravity?.connected)
                        : provider === 'codex'
                          ? Boolean(codexAuth?.isConnected)
                          : provider === 'free_auto'
                            ? Boolean(
                                aiModelsSnapshot?.enabled &&
                                  aiModelsSnapshot.providers.some(
                                    (p) =>
                                      p.keyHint !== null &&
                                      (p.status === 'connected' || p.status === 'key_saved') &&
                                      p.usedToday < p.dailyLimit,
                                  ),
                              )
                            : provider === 'groq' || provider === 'cloudflare' || provider === 'google' || provider === 'mistral' || provider === 'openrouter'
                              ? Boolean(
                                  aiModelsSnapshot?.enabled &&
                                    aiModelsSnapshot.providers.some(
                                      (p) =>
                                        p.id === provider &&
                                        (p.status === 'connected' || p.status === 'key_saved') &&
                                        p.usedToday < p.dailyLimit,
                                    ),
                                )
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
                      acceptSavedSettings(saved, ['defaultEditingDirectorAutonomyMode'])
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
        <CreativeToolkitCard />
              </div>
            </SettingsTabPanel>
            <SettingsTabPanel group="settings" id="flow" active={activeTab === 'flow'}>
              <div className="space-y-4">
        <SettingsCard title="Atlas Flow — Conexão local" icon={LinkIcon}>
          <FlowConnectionSettings />
        </SettingsCard>
        <SettingsCard title="Modelo de imagens para produções do estúdio" icon={ImageIcon}>
          <p className="text-xs leading-relaxed text-muted">
            Modelo padrão de referências e frames iniciais das produções que usam o AI Studio.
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
            </SettingsTabPanel>
            <SettingsTabPanel group="settings" id="lipsync" active={activeTab === 'lipsync'}>
              <div className="space-y-4">
        <ComfySettingsCard />
              </div>
            </SettingsTabPanel>
            <SettingsTabPanel group="settings" id="bancos-de-midia" active={activeTab === 'bancos-de-midia'}>
              <div className="space-y-4">
        <StockMediaSettingsCard />
              </div>
            </SettingsTabPanel>
            <SettingsTabPanel group="settings" id="atualizacoes" active={activeTab === 'atualizacoes'}>
              <div className="space-y-4">
        <UpdatesSettingsCard
          settings={settings}
          onSettingsChange={(next, committedKeys) => {
            if (committedKeys) acceptSavedSettings(next, committedKeys)
            else setSettings(next)
          }}
        />
              </div>
            </SettingsTabPanel>
            <SettingsTabPanel group="settings" id="diagnostico" active={activeTab === 'diagnostico'}>
              <div className="space-y-4">
        <DatabaseBackupCard />
        <LocalEnvironmentCard />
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
                    acceptSavedSettings(next, ['developerDiagnosticsMode'])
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
            </SettingsTabPanel>
            </div>
          </div>
        </div>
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
      <div className="mb-4 flex items-center gap-3 border-b border-border-soft pb-3.5">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-elevated text-muted"><Icon aria-hidden className="h-[18px] w-[18px]" /></div>
        <h3 className="text-base font-semibold text-ivory">{title}</h3>
      </div>
      <div className="space-y-4">{children}</div>
    </Card>
  )
}

function Row({ label, control }: { label: string; control: ReactNode }) {
  return (
    <div className="grid grid-cols-1 items-start gap-2 md:grid-cols-[minmax(8rem,160px)_minmax(0,1fr)] md:items-center md:gap-4">
      <span className="text-sm text-muted">{label}</span>
      <div className="min-w-0">{control}</div>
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
