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
import { isJobActiveStatus } from '../components/aiStudio/studio/studioDomain'
import { StudioCreationWizardModal } from '../components/aiStudio/studio/StudioCreationWizardModal'
import { AtlasButton, AtlasEmptyState, AtlasErrorState, AtlasLoadingState } from '../components/atlas'

export function AiStudioPage() {
  const api = getAtlasApi()
  const navigate = useNavigate()
  const { runId } = useParams<{ runId?: string }>()
  // "Novo → Nova produção" (barra superior) chega como ?nova=1 e abre o assistente sobre o Hub.
  const [searchParams, setSearchParams] = useSearchParams()
  const newProductionRequested = !runId && searchParams.get('nova') === '1'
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

  const notify = useCallback((msg: string, tone: 'ok' | 'error' = 'ok') => {
    const safeMsg = tone === 'error' ? formatAiStudioUserFacingError(msg) : msg
    setToast({ msg: safeMsg, tone })
  }, [])

  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(null), toast.tone === 'error' ? 9000 : 5000)
    return () => clearTimeout(t)
  }, [toast])

  const loadHub = useCallback(async () => {
    setLoading(true)
    try {
      setHub(await api.aiStudio.listHub())
      hubLoadedRef.current = true
      setLoadError(null)
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      // Já havia dados na tela: mantém o Hub e avisa. Primeira leitura: tela de erro (antes parecia "nenhuma produção").
      if (hubLoadedRef.current) notify(message, 'error')
      else setLoadError(message)
    } finally {
      setLoading(false)
    }
  }, [api, notify])

  const loadRunInFlightRef = useRef<Promise<void> | null>(null)
  const pendingEventRefreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const loadRun = useCallback(
    async (id: string, opts?: { silent?: boolean }) => {
      // Single-flight em polling silencioso: evita empilhar chamadas IPC redundantes durante picos de carga.
      if (opts?.silent && loadRunInFlightRef.current) {
        return loadRunInFlightRef.current
      }
      if (!opts?.silent) {
        setLoading(true)
        setLoadError(null)
      }
      const job = (async () => {
        try {
          setSnapshot(await api.aiStudio.getWorkspace(id))
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err)
          if (opts?.silent) {
            notify(message, 'error')
          } else {
            setSnapshot(null)
            setLoadError(message)
          }
        } finally {
          if (!opts?.silent) setLoading(false)
        }
      })()
      loadRunInFlightRef.current = job
      try {
        await job
      } finally {
        if (loadRunInFlightRef.current === job) {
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
        void loadRun(id, { silent: true })
      }, 220)
    },
    [loadRun],
  )

  const syncRun = useCallback(
    async (id: string) => {
      setLoading(true)
      try {
        const synced = await api.aiStudio.syncWorkspace(id)
        setSnapshot(synced)
        if (synced.run.errorMessage) {
          notify(synced.run.errorMessage, 'error')
        } else {
          notify('Estado da produção sincronizado.')
        }
      } catch (err) {
        notify(err instanceof Error ? err.message : String(err), 'error')
      } finally {
        setLoading(false)
      }
    },
    [api, notify],
  )

  useEffect(() => {
    if (runId) {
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
        void loadHub()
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
      }
    })
    return () => {
      offRun()
      offJob()
      if (pendingEventRefreshTimerRef.current) {
        clearTimeout(pendingEventRefreshTimerRef.current)
        pendingEventRefreshTimerRef.current = null
      }
    }
  }, [api, runId, loadHub, scheduleCoalescedRunRefresh, notify])

  // Atualização contínua automática somente enquanto houver processamento ativo
  const hasActiveAsyncWork = Boolean(
    snapshot &&
      (snapshot.run.productionState === 'generating' ||
        snapshot.run.productionState === 'analyzing' ||
        snapshot.run.productionState === 'planning' ||
        Boolean(snapshot.storyboardPlanning?.active) ||
        snapshot.referenceBatch?.status === 'running' ||
        snapshot.sceneFrameBatch?.status === 'running' ||
        snapshot.queueStatus.flow_image.running ||
        snapshot.queueStatus.flow_image.queued > 0 ||
        snapshot.queueStatus.flow_video.running ||
        snapshot.queueStatus.flow_video.queued > 0 ||
        snapshot.queueStatus.comfy_lipsync.running ||
        snapshot.queueStatus.comfy_lipsync.queued > 0 ||
        snapshot.asyncJobs.some((j) => isJobActiveStatus(j.status))),
  )

  useEffect(() => {
    if (!runId || !hasActiveAsyncWork) return
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return
      void loadRun(runId, { silent: true })
    }, 3000)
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
    notify(`Produção "${created.project.name}" criada com sucesso.`)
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
            onRetry={() => void loadHub()}
          />
        ) : !hub && loading ? (
          <AtlasLoadingState className="mx-auto max-w-[1600px]" label="Carregando suas produções…" rows={4} />
        ) : (
          <StudioHubView
            hub={hub}
            loading={loading}
            onRefresh={() => void loadHub()}
            onOpenRun={(id) => navigate(`${MUSIC_AI_STUDIO_PATH}/${id}`)}
            onCreateRun={handleCreateRun}
            onNotify={notify}
          />
        )}
        <StudioCreationWizardModal
          open={newProductionRequested && Boolean(hub)}
          hub={hub}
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
        snapshot={snapshot}
        loading={loading}
        onSnapshotChange={setSnapshot}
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
