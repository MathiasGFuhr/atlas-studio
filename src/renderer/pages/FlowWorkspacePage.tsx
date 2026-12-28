import { Profiler, Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { productionPath } from '@shared/productionCenter'
import { isFlowPerfEnabled, recordFlowPerfEvent } from '@shared/flowPerf'
import type { FlowBridgeStatus, FlowProjectSnapshot } from '@shared/flowStudio'
import type {
  FlowProjectCardSummary,
  FlowProviderCapabilities,
  FlowVideoWorkspaceSnapshot,
} from '@shared/flowVideo'
import type { Project } from '@shared/types'
import { useToast } from '../components/Toast'
import type { FlowEditorRailTab } from '../components/flow/FlowLeftRail'
import { montageOfFlowProject, previewClipPath } from '../lib/clipPaths'
import { ProjectGallery } from '../components/flow/ProjectGallery'
import { getAtlasApi } from '../lib/api'

const FlowWorkspaceShell = lazy(() =>
  import('../components/flow/FlowWorkspaceShell').then((m) => ({
    default: m.FlowWorkspaceShell,
  })),
)
const NewProjectModal = lazy(() =>
  import('../components/flow/NewProjectModal').then((m) => ({
    default: m.NewProjectModal,
  })),
)
const FlowProviderConfigModal = lazy(() =>
  import('../components/flow/FlowProviderConfigModal').then((m) => ({
    default: m.FlowProviderConfigModal,
  })),
)
const FlowExtensionModal = lazy(() =>
  import('../components/flow/FlowExtensionModal').then((m) => ({
    default: m.FlowExtensionModal,
  })),
)

const LOAD_TIMEOUT_MS = 12_000

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error(message)), ms)
    promise.then(
      (val) => {
        window.clearTimeout(timer)
        resolve(val)
      },
      (err) => {
        window.clearTimeout(timer)
        reject(err)
      },
    )
  })
}

function readInitialRailTab(searchParams: URLSearchParams): FlowEditorRailTab {
  const aba = searchParams.get('aba')
  if (
    aba === 'preparation' ||
    aba === 'images' ||
    aba === 'videos' ||
    aba === 'references' ||
    aba === 'downloads' ||
    aba === 'library' ||
    aba === 'trash'
  ) {
    return aba
  }
  return 'videos'
}

/**
 * Atlas Flow: estúdio de geração de imagens, vídeos e configuração de conexão local.
 * Oculto desde 28/12/2026: nenhuma rota monta esta tela. O serviço segue ativo para o resto do Atlas.
 */
export function FlowWorkspacePage() {
  const api = getAtlasApi()
  const [searchParams, setSearchParams] = useSearchParams()
  const navigate = useNavigate()
  const { push, pushError } = useToast()

  const activeProjectId = searchParams.get('projeto')?.trim() || ''
  const railTab = readInitialRailTab(searchParams)
  const activeIdRef = useRef(activeProjectId)
  activeIdRef.current = activeProjectId
  const referenceSignatureRef = useRef('')
  const referenceReloadSeq = useRef(0)

  const [summaries, setSummaries] = useState<FlowProjectCardSummary[]>([])
  const [allProjects, setAllProjects] = useState<Project[]>([])
  const [loadingProjects, setLoadingProjects] = useState(true)
  const [projectsError, setProjectsError] = useState<string | null>(null)

  const [capabilities, setCapabilities] = useState<FlowProviderCapabilities | null>(null)
  const [providerConfig, setProviderConfig] = useState<
    import('@shared/flowVideo').FlowProviderConfigSummary | null
  >(null)
  const [bridgeStatus, setBridgeStatus] = useState<FlowBridgeStatus | null>(null)

  const [workspace, setWorkspace] = useState<FlowVideoWorkspaceSnapshot | null>(null)
  const [loadingWorkspace, setLoadingWorkspace] = useState(false)
  const [workspaceError, setWorkspaceError] = useState<string | null>(null)
  const [snapshot, setSnapshot] = useState<FlowProjectSnapshot | null>(null)

  const [newProjectOpen, setNewProjectOpen] = useState(false)
  const [providerModalOpen, setProviderModalOpen] = useState(false)
  const [extensionModalOpen, setExtensionModalOpen] = useState(false)
  const [connectingFlowPilot, setConnectingFlowPilot] = useState(false)

  useEffect(() => {
    if (searchParams.get('configurar') !== '1') return
    setProviderModalOpen(true)
    const next = new URLSearchParams(searchParams)
    next.delete('configurar')
    setSearchParams(next, { replace: true })
  }, [searchParams, setSearchParams])

  // A configuração deve carregar independentemente da galeria e dos projetos.
  useEffect(() => {
    if (!providerModalOpen) return
    let active = true
    void api.flowVideo.getProviderConfig().then((cfg) => {
      if (active) setProviderConfig(cfg)
    }).catch((error) => {
      if (active) pushError(error, 'Não foi possível carregar a conexão Atlas Flow.')
    })
    return () => { active = false }
  }, [api, providerModalOpen, pushError])

  const loadProjectsHome = useCallback(
    async (opts: { silent?: boolean; skipSummary?: boolean } = {}) => {
      const t0 = performance.now()
      if (!opts.silent && !opts.skipSummary) setLoadingProjects(true)
      setProjectsError(null)
      try {
        if (opts.skipSummary) {
          const [list, cfg] = await Promise.all([
            api.projects.list({ projectType: 'music', workspace: 'flow' }),
            api.flowVideo.getProviderConfig().catch(() => null),
          ])
          setAllProjects(list)
          if (cfg) setProviderConfig(cfg)
        } else {
          const [cards, list, cfg] = await withTimeout(
            Promise.all([
              api.flowVideo.listProjectSummaries(),
              api.projects.list({ projectType: 'music', workspace: 'flow' }),
              api.flowVideo.getProviderConfig().catch(() => null),
            ]),
            LOAD_TIMEOUT_MS,
            'Tempo esgotado ao carregar projetos do Atlas Flow.',
          )
          setSummaries(cards)
          setAllProjects(list)
          if (cfg) setProviderConfig(cfg)
        }
        if (isFlowPerfEnabled()) {
          recordFlowPerfEvent('renderer:loadProjectsHome', performance.now() - t0, {
            skipSummary: Boolean(opts.skipSummary),
          })
        }
      } catch (err) {
        setProjectsError(
          err instanceof Error ? err.message : 'Não foi possível carregar os projetos.',
        )
      } finally {
        if (!opts.skipSummary) setLoadingProjects(false)
      }

      // Descoberta de capacidades / status em segundo plano sem travar a galeria
      void api.flowVideo
        .getCapabilities()
        .then((caps) => {
          if (!caps) return
          setCapabilities(caps)
          setWorkspace((curr) => (curr ? { ...curr, capabilities: caps } : curr))
        })
        .catch(() => undefined)
      void api.flowStudio
        .getStatus()
        .then((bridge) => {
          if (bridge) setBridgeStatus(bridge)
        })
        .catch(() => undefined)
    },
    [api],
  )

  const loadEditorProject = useCallback(
    async (projectId: string) => {
      if (!projectId) {
        setWorkspace(null)
        setSnapshot(null)
        return
      }
      const t0 = performance.now()
      setLoadingWorkspace(true)
      setWorkspaceError(null)
      try {
        const [ws, snap] = await withTimeout(
          (async () => {
            const snapshot = await api.flowStudio.setActiveProject(projectId)
            const workspace = await api.flowVideo.getWorkspace({ projectId })
            return [workspace, snapshot] as const
          })(),
          LOAD_TIMEOUT_MS,
          'Tempo esgotado ao carregar o projeto no Atlas Flow.',
        )
        if (activeIdRef.current !== projectId) return
        if (!ws) {
          setWorkspaceError('Projeto não encontrado.')
          setWorkspace(null)
        } else {
          setWorkspace((curr) => {
            if (
              curr &&
              curr.projectId === ws.projectId &&
              curr.capabilities.connected &&
              !ws.capabilities.connected &&
              curr.capabilities.providerId === ws.capabilities.providerId
            ) {
              return { ...ws, capabilities: curr.capabilities }
            }
            return ws
          })
          setCapabilities((curr) =>
            curr &&
            curr.connected &&
            !ws.capabilities.connected &&
            curr.providerId === ws.capabilities.providerId
              ? curr
              : ws.capabilities,
          )
        }
        setSnapshot(snap)
        if (isFlowPerfEnabled()) {
          recordFlowPerfEvent('renderer:loadEditorProject', performance.now() - t0, {
            batches: ws?.batches.length ?? 0,
            scenes: ws?.activeBatch?.scenes.length ?? 0,
          })
        }
      } catch (err) {
        if (activeIdRef.current === projectId) setWorkspaceError(
          err instanceof Error ? err.message : 'Falha ao carregar o workspace do projeto.',
        )
      } finally {
        if (activeIdRef.current === projectId) setLoadingWorkspace(false)
      }
    },
    [api],
  )

  useEffect(() => {
    void loadProjectsHome({ skipSummary: Boolean(activeProjectId) })
    // Run once on initial mount; subsequent switches handle home/editor refreshes cleanly.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadProjectsHome])

  useEffect(() => {
    if (!activeProjectId) {
      setWorkspace(null)
      setSnapshot(null)
      setWorkspaceError(null)
      return
    }
    void loadEditorProject(activeProjectId)
  }, [activeProjectId, loadEditorProject])

  useEffect(() => {
    const unsubStatus = api.flowStudio.onStatusChanged((next) => setBridgeStatus(next))
    const unsubSnap = api.flowStudio.onSnapshotChanged((next) => {
      if (activeIdRef.current !== next.projectId) return
      setSnapshot(next)
      const signature = JSON.stringify([next.projectId, next.autoApproveFolderReferences, next.tags.map(t => [t.normalizedName, t.imagePaths])])
      if (signature === referenceSignatureRef.current) return
      referenceSignatureRef.current = signature
      const seq = ++referenceReloadSeq.current
      // Atualiza somente as referências: preserva o lote aberto e não refaz sondagens do Flow.
      void api.flowVideo.syncImages(next.projectId).then(images => {
        if (seq !== referenceReloadSeq.current || activeIdRef.current !== next.projectId) return
        setWorkspace(curr => curr?.projectId === next.projectId ? { ...curr, images } : curr)
      }).catch(() => undefined)
    })
    const unsubDl = api.flowStudio.onDownloadIngested((res) => {
      if (res.ok) {
        push(`Cena ${res.sceneNumber} salva em 4K (${res.sceneNumber}.png).`, 'success')
      }
    })
    const unsubVideo = api.flowVideo.onWorkspaceChanged((next) => {
      if (activeIdRef.current !== next.projectId) return
      setWorkspace((curr) => (!curr || curr.projectId === next.projectId ? next : curr))
      setCapabilities(next.capabilities)
    })
    return () => {
      unsubStatus()
      unsubSnap()
      unsubDl()
      unsubVideo()
    }
  }, [api, push])

  function openProjectInEditor(projectId: string, tab: FlowEditorRailTab = 'videos') {
    setSearchParams({ projeto: projectId, aba: tab })
  }

  /** Clique na galeria: o projeto de uma montagem volta para o Atlas Preview. */
  async function openGalleryProject(projectId: string) {
    // Sem esta leitura, o projeto continua abrindo no Flow.
    const states = await Promise.resolve(api.projects.clipStates?.()).catch(() => undefined)
    const montage = states ? montageOfFlowProject(states, projectId) : null
    if (montage) {
      const source = await api.projects.get(montage.sourceProjectId).catch(() => null)
      if (source) {
        navigate(previewClipPath(source, montage.previewId))
        return
      }
    }
    openProjectInEditor(projectId, railTab === 'preparation' ? 'preparation' : 'videos')
  }

  function backToProjectsHome() {
    const origin=searchParams.get('producao')
    if(origin){navigate(productionPath(origin));return}
    setSearchParams({})
    void loadProjectsHome({ silent: summaries.length > 0 })
  }

  function selectRailTab(tab: FlowEditorRailTab) {
    if (!activeProjectId) return
    setSearchParams((previous) => {
      const next = new URLSearchParams(previous)
      next.set('projeto', activeProjectId)
      next.set('aba', tab)
      return next
    }, { replace: true })
  }

  async function handleRenameProject(projectId: string, nextName: string) {
    try {
      await api.projects.update(projectId, { name: nextName })
      await loadProjectsHome()
      push('Projeto renomeado.', 'success')
    } catch (err) {
      pushError(err, 'Não foi possível renomear o projeto.')
    }
  }

  async function handleDuplicateProject(projectId: string) {
    try {
      const created = await api.flowVideo.duplicateFlowProject(projectId)
      if (created) {
        await loadProjectsHome()
        push(`Projeto duplicado: ${created.name}`, 'success')
      }
    } catch (err) {
      pushError(err, 'Não foi possível duplicar o projeto.')
    }
  }

  async function handleTogglePauseProject(project: FlowProjectCardSummary) {
    const nextStatus = project.flowStatus === 'paused' ? 'active' : 'paused'
    try {
      await api.projects.update(project.projectId, { flowStatus: nextStatus })
      await loadProjectsHome()
      push(nextStatus === 'paused' ? 'Projeto pausado.' : 'Projeto retomado.', 'success')
    } catch (err) {
      pushError(err, 'Não foi possível alterar o estado do projeto.')
    }
  }

  async function handleDeleteProject(project: FlowProjectCardSummary) {
    try {
      await api.projects.remove(project.projectId, { alsoRemovePublication: true })
      await loadProjectsHome()
      push('Projeto excluído.', 'success')
    } catch (err) {
      pushError(err, 'Não foi possível excluir o projeto.')
    }
  }

  async function handleQuickConnectFlowPilot() {
    setConnectingFlowPilot(true)
    try {
      const res = await api.flowVideo.startFlowPilot()
      setCapabilities(res.capabilities)
      setProviderConfig(res.config)
      if (activeProjectId) {
        await loadEditorProject(activeProjectId)
      }
      if (res.error) {
        pushError(new Error(res.error), 'Não foi possível iniciar o FlowPilot.')
        setProviderModalOpen(true)
      } else if (res.capabilities.connected && res.capabilities.authenticated) {
        push('FlowPilot conectado e autenticado!', 'success')
      } else if (res.capabilities.connected) {
        push('FlowPilot conectado! Falta fazer login no Google Flow.', 'success')
        setProviderModalOpen(true)
      } else {
        pushError(
          new Error(
            res.capabilities.error ||
              res.capabilities.authHint ||
              'Não foi possível validar a sessão do Google Flow.',
          ),
          'FlowPilot iniciado, mas sessão pendente.',
        )
        setProviderModalOpen(true)
      }
    } catch (err) {
      pushError(err, 'Falha ao iniciar o FlowPilot local.')
      setProviderModalOpen(true)
    } finally {
      setConnectingFlowPilot(false)
    }
  }

  async function handleQuickOpenFlowLogin() {
    try {
      const res = await api.flowVideo.openFlowLogin()
      if (res.launched) {
        push('Chrome aberto no Google Flow. Após concluir o login, clique em Verificar.', 'success')
      } else {
        pushError(new Error(res.message), 'Não foi possível abrir o login Google.')
        setProviderModalOpen(true)
      }
    } catch (err) {
      pushError(err, 'Falha ao abrir janela de login do Google Flow.')
    }
  }

  return (
    <Profiler
      id="FlowWorkspacePage"
      onRender={(_id, phase, actualDuration) => {
        if (isFlowPerfEnabled() && actualDuration > 8) {
          recordFlowPerfEvent(`react:FlowWorkspacePage:${phase}`, actualDuration)
        }
      }}
    >
      <div className="h-full min-h-0 w-full overflow-hidden bg-bg">
        {!activeProjectId ? (
          <ProjectGallery
            projects={summaries}
            loading={loadingProjects}
            error={projectsError}
            capabilities={capabilities}
            onRetry={() => void loadProjectsHome()}
            onNewProject={() => setNewProjectOpen(true)}
            onOpenProject={(pid) => void openGalleryProject(pid)}
            onRenameProject={handleRenameProject}
            onDuplicateProject={handleDuplicateProject}
            onTogglePauseProject={handleTogglePauseProject}
            onDeleteProject={handleDeleteProject}
            onOpenProviderConfig={() => setProviderModalOpen(true)}
            onConnectFlowPilot={handleQuickConnectFlowPilot}
            onOpenFlowLogin={handleQuickOpenFlowLogin}
            connectingFlowPilot={connectingFlowPilot}
          />
        ) : (
          <Suspense
            fallback={
              <div className="flex h-full items-center justify-center bg-bg">
                <div className="h-7 w-7 animate-spin rounded-full border-2 border-border-strong border-t-accent" />
              </div>
            }
          >
            <FlowWorkspaceShell
              key={activeProjectId}
              projectId={activeProjectId}
              workspace={workspace}
              loading={loadingWorkspace}
              error={workspaceError}
              snapshot={snapshot}
              bridgeStatus={bridgeStatus}
              allProjects={allProjects}
              railTab={railTab}
              onSelectRailTab={selectRailTab}
              onBackToProjects={backToProjectsHome}
              onRetryLoad={() => void loadEditorProject(activeProjectId)}
              onWorkspaceChange={setWorkspace}
              onSnapshotChange={setSnapshot}
              onRefreshAll={async () => {
                await loadEditorProject(activeProjectId)
              }}
              onOpenProviderModal={() => setProviderModalOpen(true)}
              onOpenExtensionModal={() => setExtensionModalOpen(true)}
              onConnectFlowPilot={handleQuickConnectFlowPilot}
              onOpenFlowLogin={handleQuickOpenFlowLogin}
              connectingFlowPilot={connectingFlowPilot}
            />
          </Suspense>
        )}

        {newProjectOpen && (
          <Suspense fallback={null}>
            <NewProjectModal
              open={newProjectOpen}
              capabilities={capabilities}
              onClose={() => setNewProjectOpen(false)}
              onCreated={(created) => {
                void loadProjectsHome()
                openProjectInEditor(created.id, railTab === 'preparation' ? 'preparation' : 'videos')
              }}
            />
          </Suspense>
        )}

        {providerModalOpen && (
          <Suspense fallback={null}>
            <FlowProviderConfigModal
              open={providerModalOpen}
              config={providerConfig ?? workspace?.providerConfig ?? null}
              capabilities={capabilities}
              onClose={() => setProviderModalOpen(false)}
              onUpdated={(next) => {
                setCapabilities(next.capabilities)
                setProviderConfig(next.config)
                if (activeProjectId) {
                  void loadEditorProject(activeProjectId)
                } else {
                  void loadProjectsHome()
                }
              }}
            />
          </Suspense>
        )}

        {extensionModalOpen && (
          <Suspense fallback={null}>
            <FlowExtensionModal
              open={extensionModalOpen}
              status={bridgeStatus}
              onClose={() => setExtensionModalOpen(false)}
              onStatusChange={setBridgeStatus}
            />
          </Suspense>
        )}
      </div>
    </Profiler>
  )
}
