import { useCallback, useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import {
  ArrowLeft,
  Clapperboard,
  Compass,
  Film,
  Images,
  Loader2,
  RefreshCw,
  Sparkles,
} from 'lucide-react'
import { MUSIC_AI_STUDIO_PATH } from '@shared/workspaceCapabilities'
import type {
  AiStudioIpcCreateRunInput,
  AiStudioIpcHubData,
  AiStudioIpcWorkspaceSnapshot,
} from '@shared/aiStudio/ipcTypes'
import { getAtlasApi } from '../lib/api'
import { AiStudioProjectHub } from '../components/aiStudio/AiStudioProjectHub'
import { AiStudioDirectionTab } from '../components/aiStudio/AiStudioDirectionTab'
import { AiStudioReferencesTab } from '../components/aiStudio/AiStudioReferencesTab'
import { AiStudioScenesJobsTab } from '../components/aiStudio/AiStudioScenesJobsTab'
import { AiStudioDeliverySettingsTab } from '../components/aiStudio/AiStudioDeliverySettingsTab'

type StudioTab = 'direction' | 'references' | 'scenes' | 'delivery'

const WORKFLOW_STEPS = [
  { id: 'draft', label: '1. Projeto' },
  { id: 'analyzing', label: '2. Análise' },
  { id: 'concept_review', label: '3. Conceito' },
  { id: 'reference_review', label: '4. Referências' },
  { id: 'generating', label: '5. Cenas & Mídia' },
  { id: 'ready_for_review', label: '6. Editor & Entrega' },
]

export function AiStudioPage() {
  const api = getAtlasApi()
  const navigate = useNavigate()
  const { runId } = useParams<{ runId?: string }>()

  const [hub, setHub] = useState<AiStudioIpcHubData | null>(null)
  const [snapshot, setSnapshot] = useState<AiStudioIpcWorkspaceSnapshot | null>(null)
  const [activeTab, setActiveTab] = useState<StudioTab>('direction')
  const [loading, setLoading] = useState(true)
  const [toast, setToast] = useState<{ msg: string; tone: 'ok' | 'error' } | null>(null)

  const notify = useCallback((msg: string, tone: 'ok' | 'error' = 'ok') => {
    setToast({ msg, tone })
  }, [])

  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(null), 5000)
    return () => clearTimeout(t)
  }, [toast])

  const loadHub = useCallback(async () => {
    setLoading(true)
    try {
      setHub(await api.aiStudio.listHub())
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setLoading(false)
    }
  }, [api, notify])

  const loadRun = useCallback(
    async (id: string) => {
      setLoading(true)
      try {
        setSnapshot(await api.aiStudio.getWorkspace(id))
      } catch (err) {
        notify(err instanceof Error ? err.message : String(err), 'error')
        setSnapshot(null)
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
        void loadRun(runId)
      } else if (!runId) {
        void loadHub()
      }
    })
    const offJob = api.aiStudio.onAsyncJobUpdated((ev) => {
      if (runId && ev.runId === runId) {
        void loadRun(runId)
      }
    })
    return () => {
      offRun()
      offJob()
    }
  }, [api, runId, loadHub, loadRun])

  async function handleCreateRun(input: AiStudioIpcCreateRunInput) {
    const created = await api.aiStudio.createRun(input)
    setSnapshot(created)
    navigate(`${MUSIC_AI_STUDIO_PATH}/${created.run.id}`)
    notify(`Produção "${created.project.name}" criada no Atlas AI Studio.`)
  }

  if (!runId) {
    return (
      <div className="min-h-full">
        {toast ? (
          <div
            className={`fixed right-6 top-16 z-50 rounded-xl border px-4 py-2.5 text-xs font-medium shadow-xl ${
              toast.tone === 'error'
                ? 'border-rose-500/40 bg-rose-950/95 text-rose-100'
                : 'border-emerald-500/40 bg-emerald-950/95 text-emerald-100'
            }`}
          >
            {toast.msg}
          </div>
        ) : null}
        <AiStudioProjectHub
          hub={hub}
          loading={loading}
          onRefresh={() => void loadHub()}
          onOpenRun={(id) => navigate(`${MUSIC_AI_STUDIO_PATH}/${id}`)}
          onCreateRun={handleCreateRun}
        />
      </div>
    )
  }

  if (loading && !snapshot) {
    return (
      <div className="flex h-96 flex-col items-center justify-center gap-3 text-xs text-slate-400">
        <Loader2 className="h-6 w-6 animate-spin text-emerald-400" />
        Carregando estúdio de produção...
      </div>
    )
  }

  if (!snapshot) {
    return (
      <div className="mx-auto max-w-2xl p-8 text-center">
        <p className="text-sm text-slate-300">Produção não encontrada ou inacessível.</p>
        <button
          type="button"
          onClick={() => navigate(MUSIC_AI_STUDIO_PATH)}
          className="mt-4 rounded-xl bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950"
        >
          Voltar ao hub Clipe com IA
        </button>
      </div>
    )
  }

  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-5 p-6">
      {toast ? (
        <div
          className={`fixed right-6 top-16 z-50 rounded-xl border px-4 py-2.5 text-xs font-medium shadow-xl ${
            toast.tone === 'error'
              ? 'border-rose-500/40 bg-rose-950/95 text-rose-100'
              : 'border-emerald-500/40 bg-emerald-950/95 text-emerald-100'
          }`}
        >
          {toast.msg}
        </div>
      ) : null}

      {/* Cabeçalho do Workspace */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-white/10 bg-[#0b1216] p-4">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => navigate(MUSIC_AI_STUDIO_PATH)}
            className="rounded-xl border border-white/10 bg-white/5 p-2 text-slate-300 hover:bg-white/10 hover:text-white"
            title="Voltar para lista de produções"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
          <div>
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-emerald-400" />
              <h1 className="text-lg font-bold text-white">{snapshot.project.name}</h1>
              <span className="rounded-full border border-emerald-500/30 bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-medium text-emerald-300">
                {snapshot.run.productionState}
              </span>
            </div>
            <div className="mt-0.5 text-xs text-slate-400">
              {snapshot.project.channelName || 'Artista'} · {snapshot.run.requestedFormat} ·{' '}
              {snapshot.run.aspectRatio} · Checkpoint: {snapshot.run.lastCheckpointStep || 'início'}
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={() => void loadRun(snapshot.run.id)}
          className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/5 px-3 py-1.5 text-xs text-slate-200 hover:bg-white/10"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Sincronizar
        </button>
      </div>

      {/* Barra de Progresso das Etapas */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        {WORKFLOW_STEPS.map((st) => {
          const active = snapshot.run.productionState === st.id
          return (
            <div
              key={st.id}
              className={`rounded-xl border px-3 py-2 text-center text-[11px] font-medium ${
                active
                  ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-200'
                  : 'border-white/5 bg-white/[0.02] text-slate-400'
              }`}
            >
              {st.label}
            </div>
          )
        })}
      </div>

      {/* Abas Principais */}
      <div className="flex flex-wrap gap-2 border-b border-white/10 pb-3">
        {(
          [
            ['direction', 'Análise, Conceitos & Direção', Compass],
            ['references', `Referências (${Object.keys(snapshot.dependencyGraph?.graph.nodes ?? {}).length})`, Images],
            ['scenes', `Cenas, Prompts & Jobs (${snapshot.storyboardScenes.length})`, Clapperboard],
            ['delivery', 'Editor, Entrega & Provedores', Film],
          ] as const
        ).map(([id, label, Icon]) => (
          <button
            key={id}
            type="button"
            onClick={() => setActiveTab(id)}
            className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold transition ${
              activeTab === id
                ? 'bg-emerald-500 text-slate-950 shadow-md shadow-emerald-500/20'
                : 'border border-white/10 bg-white/[0.03] text-slate-300 hover:bg-white/[0.07]'
            }`}
          >
            <Icon className="h-3.5 w-3.5" />
            {label}
          </button>
        ))}
      </div>

      {/* Conteúdo da Aba Ativa */}
      {activeTab === 'direction' ? (
        <AiStudioDirectionTab
          snapshot={snapshot}
          onSnapshotChange={setSnapshot}
          onNotify={notify}
        />
      ) : null}

      {activeTab === 'references' ? (
        <AiStudioReferencesTab
          snapshot={snapshot}
          onSnapshotChange={setSnapshot}
          onNotify={notify}
        />
      ) : null}

      {activeTab === 'scenes' ? (
        <AiStudioScenesJobsTab
          snapshot={snapshot}
          onSnapshotChange={setSnapshot}
          onNotify={notify}
        />
      ) : null}

      {activeTab === 'delivery' ? (
        <AiStudioDeliverySettingsTab
          snapshot={snapshot}
          onSnapshotChange={setSnapshot}
          onNotify={notify}
        />
      ) : null}
    </div>
  )
}
