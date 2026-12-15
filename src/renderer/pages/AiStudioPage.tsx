import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { MUSIC_AI_STUDIO_PATH } from '@shared/workspaceCapabilities'
import { formatAiStudioUserFacingError } from '@shared/userFacingError'
import type {
  AiStudioIpcCreateRunInput,
  AiStudioIpcHubData,
  AiStudioIpcWorkspaceSnapshot,
} from '@shared/aiStudio/ipcTypes'
import { getAtlasApi } from '../lib/api'
import { StudioHubView } from '../components/aiStudio/studio/StudioHubView'
import { StudioWorkspaceShell } from '../components/aiStudio/studio/StudioWorkspaceShell'
import {
  HUB_NO_CHANNEL_GROUP_ID,
  isJobActiveStatus,
  mergeHubDataPreservingUnchangedRuns,
  mergeWorkspaceSnapshotPreservingUnchanged,
} from '../components/aiStudio/studio/studioDomain'
import { StudioCreationWizardModal } from '../components/aiStudio/studio/StudioCreationWizardModal'
import { AtlasButton, AtlasEmptyState, AtlasErrorState, AtlasLoadingState } from '../components/atlas'

export function AiStudioPage() {
  const api = getAtlasApi()
  const navigate = useNavigate()
  const { runId } = useParams<{ runId?: string }>()
  // "Novo → Nova produção" (barra superior) chega como ?nova=1 e abre o assistente sobre o Hub.
  const [searchParams, setSearchParams] = useSearchParams()
  const newProductionRequested = !runId && searchParams.get('nova') === '1'
  const selectedChannelParam = searchParams.get('cantor')
  const initialNewProductionChannelId =
    selectedChannelParam && selectedChannelParam !== HUB_NO_CHANNEL_GROUP_ID
      ? selectedChannelParam
      : null
  const closeNewProduction = useCallback(() => {
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        next.delete('nova')
        return next
      },
      { replace: true },
    )
  }, [setSearchParams])

  const [hub, setHub] = useState<AiStudioIpcHubData | null>(null)
  const [snapshot, setSnapshot] = useState<AiStudioIpcWorkspaceSnapshot | null>(null)
  const [loading, setLoading] = useState(true)
  const [toast, setToast] = useState<{ msg: string; tone: 'ok' | 'error' } | null>(null)
  /** Falha da leitura inicial (Hub ou workspace): vira tela de erro com "Tentar de novo", não um Hub vazio. */
  const [loadError, setLoadError] = useState<string | null>(null)
  const hubLoadedRef = useRef(false)
  const scrollContainerRef = useRef<HTMLDivElement>(null)
  const activeRunIdRef = useRef<string | undefined>(runId)
  activeRunIdRef.current = runId

  const notify = useCallback((msg: string, tone: 'ok' | 'error' = 'ok') => {
    const safeMsg = tone === 'error' ? formatAiStudioUserFacingError(msg) : msg
    setToast({ msg: safeMsg, tone })
  }, [])

  /** Impede que uma resposta IPC de uma produção anterior (desmontada) sobrescreva a produção atualmente aberta. */
  const handleSnapshotChange = useCallback((next: AiStudioIpcWorkspaceSnapshot) => {
    if (activeRunIdRef.current && next.run.id === activeRunIdRef.current) {
      setSnapshot((prev) => mergeWorkspaceSnapshotPreservingUnchanged(prev, next))
    }
  }, [])

  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(null), toast.tone === 'error' ? 9000 : 5000)
    return () => clearTimeout(t)
  }, [toast])

  const loadHubInFlightRef = useRef<Promise<void> | null>(null)
  const pendingHubRefreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const loadHub = useCallback(
    async (opts?: { silent?: boolean }) => {
      if (opts?.silent && loadHubInFlightRef.current) {
        return loadHubInFlightRef.current
      }
      if (!opts?.silent) {
        setLoading(true)
        setLoadError(null)
      }
      const job = (async () => {
        try {
          const data = await api.aiStudio.listHub()
          if (!activeRunIdRef.current) {
            setHub((prev) => mergeHubDataPreservingUnchangedRuns(prev, data))
          }
          hubLoadedRef.current = true
          setLoadError(null)
        } catch (err) {
          if (!opts?.silent) {
            const message = err instanceof Error ? err.message : String(err)
            // Já havia dados na tela: mantém o Hub e avisa. Primeira leitura: tela de erro (antes parecia "nenhuma produção").
            if (hubLoadedRef.current) notify(message, 'error')
            else setLoadError(message)
          }
        } finally {
          if (!opts?.silent) setLoading(false)
        }
      })()
      loadHubInFlightRef.current = job
      try {
        await job
      } finally {
        if (loadHubInFlightRef.current === job) {
          loadHubInFlightRef.current = null
        }
      }
    },
    [api, notify],
  )

  const scheduleCoalescedHubRefresh = useCallback(() => {
    if (pendingHubRefreshTimerRef.current) return
    pendingHubRefreshTimerRef.current = setTimeout(() => {
      pendingHubRefreshTimerRef.current = null
      if (!activeRunIdRef.current) {
        void loadHub({ silent: true })
      }
    }, 220)
  }, [loadHub])

  const loadRunInFlightRef = useRef<{ runId: string; promise: Promise<void> } | null>(null)
  const pendingEventRefreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const loadRun = useCallback(
    async (id: string, opts?: { silent?: boolean }) => {
      // Single-flight em polling silencioso por runId: evita empilhar chamadas IPC redundantes sem bloquear troca de projeto.
      if (opts?.silent && loadRunInFlightRef.current?.runId === id) {
        return loadRunInFlightRef.current.promise
      }
      if (!opts?.silent) {
        setLoading(true)
        setLoadError(null)
      }
      const job = (async () => {
        try {
          const fresh = await api.aiStudio.getWorkspace(id)
          if (activeRunIdRef.current === id) {
            // Polling sem mudança não re-renderiza a área de trabalho inteira.
            setSnapshot((prev) => mergeWorkspaceSnapshotPreservingUnchanged(prev, fresh))
          }
        } catch (err) {
          if (activeRunIdRef.current === id) {
            const message = err instanceof Error ? err.message : String(err)
            if (opts?.silent) {
              console.warn('[Atlas AI Studio] silent refresh failed:', message)
            } else {
              // Leitura inicial falhou: tela de erro com "Tentar de novo" (não um toast + tela vazia).
              setSnapshot(null)
              setLoadError(message)
            }
          }
        } finally {
          if (!opts?.silent && activeRunIdRef.current === id) setLoading(false)
        }
      })()
      loadRunInFlightRef.current = { runId: id, promise: job }
      try {
        await job
      } finally {
        if (loadRunInFlightRef.current?.promise === job) {
          loadRunInFlightRef.current = null
        }
      }
    },
    [api, notify],
  )

  const scheduleCoalescedRunRefresh = useCallback(
    (id: string) => {
      if (pendingEventRefreshTimerRef.current) return
      pendingEventRefreshTimerRef.current = setTimeout(() => {
        pendingEventRefreshTimerRef.current = null
        if (activeRunIdRef.current === id) {
          void loadRun(id, { silent: true })
        }
      }, 220)
    },
    [loadRun],
  )

  const syncRun = useCallback(
    async (id: string) => {
      setLoading(true)
      try {
        const synced = await api.aiStudio.syncWorkspace(id)
        if (activeRunIdRef.current === id) {
          setSnapshot(synced)
          if (synced.run.errorMessage) {
            notify(synced.run.errorMessage, 'error')
          } else {
            notify('Estado da produção sincronizado.')
          }
        }
      } catch (err) {
        if (activeRunIdRef.current === id) {
          notify(err instanceof Error ? err.message : String(err), 'error')
        }
      } finally {
        if (activeRunIdRef.current === id) {
          setLoading(false)
        }
      }
    },
    [api, notify],
  )

  useEffect(() => {
    if (runId) {
      setSnapshot((prev) => (prev && prev.run.id === runId ? prev : null))
      void loadRun(runId)
    } else {
      setSnapshot(null)
      void loadHub()
    }
  }, [runId, loadHub, loadRun])

  useEffect(() => {
    const offRun = api.aiStudio.onRunUpdated((ev) => {
      if (runId && ev.runId === runId) {
        scheduleCoalescedRunRefresh(runId)
      } else if (!runId) {
        scheduleCoalescedHubRefresh()
      }
    })
    const offJob = api.aiStudio.onAsyncJobUpdated((ev) => {
      if (runId && ev.runId === runId) {
        scheduleCoalescedRunRefresh(runId)
        if (ev.status === 'failed') {
          notify(ev.stageLabel || 'Falha durante a geração de mídia.', 'error')
        } else if (ev.status === 'completed') {
          notify(ev.stageLabel || 'Mídia gerada e incorporada à produção.')
        }
      } else if (!runId) {
        scheduleCoalescedHubRefresh()
      }
    })
    const offNotification =
      typeof api.aiStudio.onProductionNotification === 'function'
        ? api.aiStudio.onProductionNotification((ev) => {
            const isWarning =
              ev.kind === 'budget_limit_reached' || ev.kind === 'needs_attention'
            notify(`${ev.title}: ${ev.body}`, isWarning ? 'error' : 'ok')
            if (runId && ev.runId === runId) {
              scheduleCoalescedRunRefresh(runId)
            } else if (!runId) {
              scheduleCoalescedHubRefresh()
            }
          })
        : () => undefined
    return () => {
      offRun()
      offJob()
      offNotification()
      if (pendingEventRefreshTimerRef.current) {
        clearTimeout(pendingEventRefreshTimerRef.current)
        pendingEventRefreshTimerRef.current = null
      }
      if (pendingHubRefreshTimerRef.current) {
        clearTimeout(pendingHubRefreshTimerRef.current)
        pendingHubRefreshTimerRef.current = null
      }
    }
  }, [api, runId, scheduleCoalescedHubRefresh, scheduleCoalescedRunRefresh, notify])

  // Atualização contínua automática somente enquanto houver processamento ativo
  const hasActiveAsyncWork = Boolean(
    snapshot &&
      ((snapshot.activeOperations?.length ?? 0) > 0 ||
        snapshot.run.productionState === 'generating' ||
        snapshot.run.productionState === 'analyzing' ||
        snapshot.run.productionState === 'planning' ||
        snapshot.run.productionState === 'editing' ||
        Boolean(snapshot.storyboardPlanning?.active) ||
        snapshot.referenceBatch?.status === 'running' ||
        snapshot.sceneFrameBatch?.status === 'running' ||
        snapshot.comfySceneBatch?.status === 'running' ||
        snapshot.comfySceneBatch?.status === 'queued' ||
        snapshot.queueStatus.flow_image.running ||
        snapshot.queueStatus.flow_image.queued > 0 ||
        snapshot.queueStatus.flow_video.running ||
        snapshot.queueStatus.flow_video.queued > 0 ||
        snapshot.queueStatus.comfy_lipsync.running ||
        snapshot.queueStatus.comfy_lipsync.queued > 0 ||
        snapshot.asyncJobs.some((j) => isJobActiveStatus(j.status))),
  )

  const hasActiveHubWork = Boolean(
    !runId &&
      hub?.runs.some(
        (r) =>
          (r.activeOperations?.length ?? 0) > 0 ||
          r.activeJobsCount > 0 ||
          r.run.productionState === 'analyzing' ||
          r.run.productionState === 'planning' ||
          r.run.productionState === 'generating' ||
          r.run.productionState === 'editing',
      ),
  )

  useEffect(() => {
    if (!hasActiveHubWork) return
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return
      void loadHub({ silent: true })
    }, 6000)
    const onVisibilityChange = () => {
      if (typeof document !== 'undefined' && !document.hidden) {
        void loadHub({ silent: true })
      }
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibilityChange)
    }
    return () => {
      clearInterval(timer)
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibilityChange)
      }
    }
  }, [hasActiveHubWork, loadHub])

  useEffect(() => {
    if (!runId || !hasActiveAsyncWork) return
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return
      void loadRun(runId, { silent: true })
    }, 6000)
    const onVisibilityChange = () => {
      if (typeof document !== 'undefined' && !document.hidden) {
        void loadRun(runId, { silent: true })
      }
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibilityChange)
    }
    return () => {
      clearInterval(timer)
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibilityChange)
      }
    }
  }, [runId, hasActiveAsyncWork, loadRun])

  async function handleCreateRun(input: AiStudioIpcCreateRunInput) {
    const created = await api.aiStudio.createRun(input)
    setSnapshot(created)
    navigate(`${MUSIC_AI_STUDIO_PATH}/${created.run.id}`)
    const autoMusicStarted = created.activeOperations?.some((op) => op.kind === 'music_analysis')
    notify(
      autoMusicStarted
        ? `Produção "${created.project.name}" criada — análise musical iniciada automaticamente.`
        : `Produção "${created.project.name}" criada com sucesso.`,
    )
  }

  const toastBanner = toast ? (
    <div
      role="status"
      className={`fixed right-6 top-16 z-50 max-w-md rounded-xl border px-4 py-2.5 text-xs font-medium shadow-popover ${
        toast.tone === 'error'
          ? 'border-danger/45 bg-danger-subtle text-danger'
          : 'border-accent/40 bg-elevated text-text'
      }`}
    >
      {toast.msg}
    </div>
  ) : null

  const handleOpenRun = useCallback(
    (id: string) => {
      navigate(`${MUSIC_AI_STUDIO_PATH}/${id}`)
    },
    [navigate],
  )

  const handleRefreshHub = useCallback(() => {
    void loadHub()
  }, [loadHub])

  if (!runId) {
    return (
      <div
        data-testid="ai-studio-hub-scroll"
        className="h-full min-h-0 w-full min-w-0 overflow-x-hidden overflow-y-auto"
      >
        {toastBanner}
        {!hub && loadError ? (
          <AtlasErrorState
            className="min-h-full"
            title="Não foi possível carregar as produções"
            error={formatAiStudioUserFacingError(loadError)}
            details={loadError}
            onRetry={handleRefreshHub}
          />
        ) : !hub && loading ? (
          <AtlasLoadingState className="mx-auto max-w-[1600px]" label="Carregando suas produções…" rows={4} />
        ) : (
          <StudioHubView
            hub={hub}
            loading={loading}
            onRefresh={handleRefreshHub}
            onOpenRun={handleOpenRun}
            onCreateRun={handleCreateRun}
            onNotify={notify}
          />
        )}
        <StudioCreationWizardModal
          open={newProductionRequested && Boolean(hub)}
          hub={hub}
          initialChannelId={initialNewProductionChannelId}
          onClose={closeNewProduction}
          // handleCreateRun navega para a produção criada (a rota nova já não tem ?nova=1).
          onCreateRun={handleCreateRun}
          onNotify={notify}
        />
      </div>
    )
  }

  if (loading && !snapshot) {
    return <AtlasLoadingState className="mx-auto h-full max-w-[1600px]" label="Abrindo a produção…" rows={6} />
  }

  if (!snapshot) {
    const backToHub = (
      <AtlasButton variant="secondary" onClick={() => navigate(MUSIC_AI_STUDIO_PATH)}>
        Voltar para Clipe com IA
      </AtlasButton>
    )
    return (
      <div className="flex h-full min-h-0 w-full flex-col items-center justify-center p-8">
        {loadError ? (
          <>
            <AtlasErrorState
              title="Não foi possível abrir esta produção"
              error={formatAiStudioUserFacingError(loadError)}
              details={loadError}
              onRetry={() => void loadRun(runId)}
            />
            {backToHub}
          </>
        ) : (
          <AtlasEmptyState
            title="Produção não encontrada"
            description="Ela pode ter sido excluída ou pertencer a outro perfil do Atlas Studio."
            action={backToHub}
          />
        )}
      </div>
    )
  }

  return (
    <div
      ref={scrollContainerRef}
      data-testid="ai-studio-workspace-scroll"
      className="h-full min-h-0 w-full min-w-0 overflow-x-hidden overflow-y-auto"
    >
      {toastBanner}
      <StudioWorkspaceShell
        key={snapshot.run.id}
        snapshot={snapshot}
        loading={loading}
        onSnapshotChange={handleSnapshotChange}
        onSync={() => void syncRun(snapshot.run.id)}
        onNotify={notify}
        onScrollTop={() => {
          const el = scrollContainerRef.current
          if (el && el.scrollTop > 120) el.scrollTo({ top: 0, behavior: 'smooth' })
        }}
      />
    </div>
  )
}
