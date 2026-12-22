import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Clock,
  FolderOpen,
  Image as ImageIcon,
  Music,
  Play,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  User,
  UserCheck,
} from 'lucide-react'
import type {
  AiStudioIpcCreateRunInput,
  AiStudioIpcHubData,
} from '@shared/aiStudio/ipcTypes'
import { DEFAULT_AI_STUDIO_IMAGE_MODEL } from '@shared/aiStudio/flowImageModels'
import type {
  AiStudioAutonomyLevel,
  AiStudioProductionFormat,
  AiStudioProductionState,
} from '@shared/aiStudio/types'
import { getAtlasApi } from '../../lib/api'
import { useFlowAccountCapabilities } from '../../lib/flowAccountCapabilitiesStore'
import { fileDirname } from './studio/studioDomain'

const STATE_LABELS: Record<AiStudioProductionState, { label: string; tone: string }> = {
  draft: { label: 'Rascunho', tone: 'bg-slate-500/20 text-slate-300 border-slate-500/30' },
  analyzing: { label: 'Analisando áudio', tone: 'bg-sky-500/20 text-sky-300 border-sky-500/30' },
  concept_review: { label: 'Revisão de conceito', tone: 'bg-amber-500/20 text-amber-300 border-amber-500/30' },
  planning: { label: 'Planejamento', tone: 'bg-indigo-500/20 text-indigo-300 border-indigo-500/30' },
  reference_review: { label: 'Aprovação de referências', tone: 'bg-amber-500/20 text-amber-300 border-amber-500/30' },
  generating: { label: 'Gerando mídia', tone: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30' },
  quality_review: { label: 'Revisão de QC', tone: 'bg-violet-500/20 text-violet-300 border-violet-500/30' },
  editing: { label: 'Editando timeline', tone: 'bg-cyan-500/20 text-cyan-300 border-cyan-500/30' },
  ready_for_review: { label: 'Pronto para revisão', tone: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30' },
  exported: { label: 'Exportado', tone: 'bg-emerald-600/30 text-emerald-200 border-emerald-500/40' },
  paused: { label: 'Pausado', tone: 'bg-amber-500/20 text-amber-200 border-amber-500/40' },
  blocked: { label: 'Bloqueado', tone: 'bg-rose-500/20 text-rose-300 border-rose-500/40' },
  failed: { label: 'Falhou', tone: 'bg-rose-600/30 text-rose-200 border-rose-500/40' },
}

function formatDuration(sec: number | null): string {
  if (!sec || !Number.isFinite(sec)) return '—'
  const m = Math.floor(sec / 60)
  const s = Math.floor(sec % 60)
  return `${m}:${String(s).padStart(2, '0')}`
}

export function AiStudioProjectHub({
  hub,
  loading,
  onRefresh,
  onOpenRun,
  onCreateRun,
}: {
  hub: AiStudioIpcHubData | null
  loading: boolean
  onRefresh: () => void
  onOpenRun: (runId: string) => void
  onCreateRun: (input: AiStudioIpcCreateRunInput) => Promise<void>
}) {
  const api = getAtlasApi()
  const navigate = useNavigate()
  const [wizardOpen, setWizardOpen] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const [projectId, setProjectId] = useState<string>('')
  const [projectName, setProjectName] = useState('')
  const [channelId, setChannelId] = useState<string>('')
  const [audioFilePath, setAudioFilePath] = useState('')
  const [projectFolderPath, setProjectFolderPath] = useState('')
  const [isFolderCustomized, setIsFolderCustomized] = useState(false)
  const [officialLyrics, setOfficialLyrics] = useState('')
  const [sunoStyle, setSunoStyle] = useState('')
  const [userCreativeNotes, setUserCreativeNotes] = useState('')
  const [requestedFormat, setRequestedFormat] = useState<AiStudioProductionFormat>('hybrid')
  const [aspectRatio, setAspectRatio] = useState<'16:9' | '9:16'>('16:9')
  const [language, setLanguage] = useState('pt-BR')
  const [autonomyLevel, setAutonomyLevel] = useState<AiStudioAutonomyLevel>('concept_and_refs')
  const [lipsyncWorkflowPreset, setLipsyncWorkflowPreset] = useState<
    'ltx-2.3-hq-a' | 'ltx-2.3-hq-b' | 'ltx-2.3-hq-c' | 'ltx-2.3'
  >('ltx-2.3-hq-a')
  const [imageModel, setImageModel] = useState(
    hub?.defaultImageModel?.trim() || DEFAULT_AI_STUDIO_IMAGE_MODEL,
  )
  const [imageModelTouched, setImageModelTouched] = useState(false)

  const {
    loading: loadingFlowModels,
    imageModelsResponse: flowImageModels,
  } = useFlowAccountCapabilities({
    autoLoad: wizardOpen,
    selectedImageModelId: imageModel,
    defaultImageModel: hub?.defaultImageModel,
  })

  useEffect(() => {
    if (!imageModelTouched && hub?.defaultImageModel?.trim()) {
      setImageModel(hub.defaultImageModel.trim())
    }
  }, [hub?.defaultImageModel, imageModelTouched])

  async function pickAudio() {
    const file = await api.dialog.selectAudio({ projectId: projectId || null, defaultPath: projectFolderPath || undefined })
    if (file) {
      setAudioFilePath(file)
      if (!isFolderCustomized) {
        const dir = fileDirname(file)
        if (dir) setProjectFolderPath(dir)
      }
    }
  }

  async function pickFolder() {
    const dir = await api.dialog.selectFolder({
      title: 'Pasta de destino da produção',
      defaultPath: projectFolderPath || fileDirname(audioFilePath) || undefined,
    })
    if (dir) {
      setProjectFolderPath(dir)
      setIsFolderCustomized(true)
    }
  }

  function restoreAudioFolder() {
    const dir = fileDirname(audioFilePath)
    if (!dir) return
    setProjectFolderPath(dir)
    setIsFolderCustomized(false)
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    if (!projectId && !projectName.trim()) {
      setError('Selecione um projeto existente ou informe um nome para o novo clipe.')
      return
    }
    setSubmitting(true)
    try {
      await onCreateRun({
        projectId: projectId || null,
        projectName: projectName.trim() || undefined,
        channelId: channelId || null,
        audioFilePath: audioFilePath.trim() || null,
        projectFolderPath: (projectFolderPath.trim() || fileDirname(audioFilePath)) || null,
        projectFolderCustomized: isFolderCustomized,
        officialLyrics: officialLyrics.trim() || undefined,
        sunoStyle: sunoStyle.trim() || undefined,
        userCreativeNotes: userCreativeNotes.trim() || undefined,
        requestedFormat,
        aspectRatio,
        language,
        autonomyLevel,
        lipsyncWorkflowPreset,
        imageModel: imageModel.trim() || DEFAULT_AI_STUDIO_IMAGE_MODEL,
      })
      setWizardOpen(false)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-6 p-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-emerald-400">
            <Sparkles className="h-5 w-5" />
            <span className="text-xs font-semibold">Atlas AI Studio</span>
          </div>
          <h1 className="mt-1 text-2xl font-bold text-white">Clipe com IA</h1>
          <p className="mt-1 text-sm text-slate-400">
            Produção audiovisual musical assistida com análise real de áudio, conceitos comparáveis,
            referências travadas, Google Flow, ComfyUI LTX-2.3 e timeline nativa no Editor.
          </p>
          {hub?.activeProfile ? (
            <div className="mt-2 inline-flex flex-wrap items-center gap-2 rounded-lg border border-white/10 bg-white/[0.03] px-2.5 py-1 text-[11px] text-slate-300">
              <span
                className={`rounded-full px-2 py-0.5 font-semibold ${hub.activeProfile.isIsolated
                  ? 'bg-emerald-500/20 text-emerald-300'
                  : 'bg-sky-500/20 text-sky-300'
                  }`}
              >
                {hub.activeProfile.isIsolated ? 'Perfil Beta Isolado' : 'Perfil Produção'}
              </span>
              <span className="font-mono text-[10px] text-slate-400">
                {hub.activeProfile.databasePath}
              </span>
            </div>
          ) : null}
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            className="inline-flex items-center gap-2 rounded-xl border border-white/10 bg-white/[0.04] px-3.5 py-2 text-xs font-medium text-slate-200 hover:bg-white/[0.08] disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Atualizar
          </button>
          <button
            type="button"
            onClick={() => setWizardOpen((v) => !v)}
            className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 shadow-lg shadow-emerald-500/20 hover:bg-emerald-400"
          >
            <Plus className="h-4 w-4" />
            {wizardOpen ? 'Fechar formulário' : 'Nova produção'}
          </button>
        </div>
      </div>

      {wizardOpen ? (
        <form
          onSubmit={handleSubmit}
          className="rounded-2xl border border-emerald-500/25 bg-[#0c1419] p-5 shadow-xl"
        >
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-base font-semibold text-white">Iniciar nova produção de Clipe com IA</h2>
            <span className="text-xs text-slate-400">
              Modo manual e projetos existentes permanecem preservados.
            </span>
          </div>

          {error ? (
            <div className="mb-4 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-200">
              {error}
            </div>
          ) : null}

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            <label className="flex flex-col gap-1.5 text-xs text-slate-300">
              <span>Projeto musical existente (opcional)</span>
              <select
                value={projectId}
                onChange={(e) => setProjectId(e.target.value)}
                className="rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-sm text-white outline-none focus:border-emerald-500"
              >
                <option value="">+ Criar novo projeto musical</option>
                {(hub?.musicProjects ?? []).map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} {p.channelName ? `(${p.channelName})` : ''}
                  </option>
                ))}
              </select>
            </label>

            {!projectId ? (
              <label className="flex flex-col gap-1.5 text-xs text-slate-300">
                <span>Nome da música / produção *</span>
                <input
                  value={projectName}
                  onChange={(e) => setProjectName(e.target.value)}
                  placeholder="Ex.: Barulho Que Ele Fez"
                  className="rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-sm text-white outline-none focus:border-emerald-500"
                />
              </label>
            ) : null}

            <label className="flex flex-col gap-1.5 text-xs text-slate-300">
              <span>Artista / Canal</span>
              <div className="flex gap-2">
                <select
                  value={channelId}
                  onChange={(e) => setChannelId(e.target.value)}
                  className="min-w-0 flex-1 rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-sm text-white outline-none focus:border-emerald-500"
                >
                  <option value="">Selecionar depois</option>
                  {(hub?.artists ?? []).map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name} {a.hasPermanentIdentity ? '✓ Identidade permanente' : ''}
                    </option>
                  ))}
                </select>
                {channelId ? (
                  <button
                    type="button"
                    onClick={() => navigate(`/canais/${channelId}/identidade`)}
                    title="Abrir identidade visual permanente do artista"
                    className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-2 text-[11px] font-medium text-emerald-300 hover:bg-emerald-500/20"
                  >
                    <UserCheck className="h-3.5 w-3.5" />
                    Identidade
                  </button>
                ) : null}
              </div>
            </label>

            <div className="flex flex-col gap-1.5 text-xs text-slate-300">
              <span>Áudio master (WAV / MP3 — não destrutivo)</span>
              <div className="flex gap-2">
                <input
                  value={audioFilePath}
                  onChange={(e) => {
                    const next = e.target.value
                    setAudioFilePath(next)
                    if (!isFolderCustomized) {
                      const dir = fileDirname(next)
                      if (dir) setProjectFolderPath(dir)
                    }
                  }}
                  placeholder="Caminho do arquivo WAV/MP3"
                  className="min-w-0 flex-1 rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-xs text-white outline-none focus:border-emerald-500"
                />
                <button
                  type="button"
                  onClick={() => void pickAudio()}
                  className="rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-xs text-slate-200 hover:bg-white/10"
                >
                  Arquivo
                </button>
              </div>
            </div>

            <div className="flex flex-col gap-1.5 text-xs text-slate-300">
              <span>Pasta de destino da produção</span>
              <div className="flex gap-2">
                <input
                  value={projectFolderPath}
                  onChange={(e) => {
                    setProjectFolderPath(e.target.value)
                    setIsFolderCustomized(Boolean(e.target.value.trim()))
                  }}
                  placeholder="Definida automaticamente pela pasta do áudio"
                  className="min-w-0 flex-1 rounded-xl border border-white/10 bg-black/40 px-3 py-2 font-mono text-xs text-white outline-none focus:border-emerald-500"
                />
                <button
                  type="button"
                  onClick={() => void pickFolder()}
                  className="rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-xs text-slate-200 hover:bg-white/10"
                >
                  Personalizar pasta
                </button>
                {fileDirname(audioFilePath) && isFolderCustomized ? (
                  <button
                    type="button"
                    onClick={restoreAudioFolder}
                    className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300 hover:bg-emerald-500/20"
                  >
                    Restaurar pasta do áudio
                  </button>
                ) : null}
              </div>
            </div>

            <label className="flex flex-col gap-1.5 text-xs text-slate-300">
              <span>Formato visual</span>
              <select
                value={requestedFormat}
                onChange={(e) => setRequestedFormat(e.target.value as AiStudioProductionFormat)}
                className="rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-sm text-white outline-none focus:border-emerald-500"
              >
                <option value="hybrid">Híbrido (Performance + Narrativa)</option>
                <option value="cinematic">Cinematográfico / Narrativo</option>
                <option value="acoustic">Acústico / Intimista</option>
                <option value="live_show">Show ao Vivo</option>
                <option value="studio">Estúdio / Live Session</option>
                <option value="documentary">Documental</option>
              </select>
            </label>

            <label className="flex flex-col gap-1.5 text-xs text-slate-300">
              <span>Proporção & Idioma</span>
              <div className="flex gap-2">
                <select
                  value={aspectRatio}
                  onChange={(e) => setAspectRatio(e.target.value as '16:9' | '9:16')}
                  className="w-28 rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-sm text-white"
                >
                  <option value="16:9">16:9</option>
                  <option value="9:16">9:16</option>
                </select>
                <input
                  value={language}
                  onChange={(e) => setLanguage(e.target.value)}
                  className="min-w-0 flex-1 rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-sm text-white"
                />
              </div>
            </label>

            <label className="flex flex-col gap-1.5 text-xs text-slate-300">
              <span>Autonomia & Gates</span>
              <select
                value={autonomyLevel}
                onChange={(e) => setAutonomyLevel(e.target.value as AiStudioAutonomyLevel)}
                className="rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-sm text-white"
              >
                <option value="concept_and_refs">Guiado (conceito + referências)</option>
                <option value="autonomous_bounded">Autônomo com tetos financeiros</option>
                <option value="step_by_step">Passo a passo (manual assistido)</option>
              </select>
            </label>

            <label className="flex flex-col gap-1.5 text-xs text-slate-300">
              <span>Perfil Lipsync (por execução)</span>
              <select
                value={lipsyncWorkflowPreset}
                onChange={(e) => {
                  const v = e.target.value
                  setLipsyncWorkflowPreset(
                    v === 'ltx-2.3' || v === 'ltx-2.3-hq-b' || v === 'ltx-2.3-hq-c' ? v : 'ltx-2.3-hq-a',
                  )
                }}
                className="rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-sm text-white"
              >
                <option value="ltx-2.3-hq-a">LTX-2.3 High Quality HQ-A · 1600×896 (Padrão aprovado)</option>
                <option value="ltx-2.3-hq-b">LTX-2.3 HQ-B Cinematic · 1920×1088 (Full HD+)</option>
                <option value="ltx-2.3-hq-c">LTX-2.3 HQ-C Ultra Cinematic DEV · 1600×896 (Experimental · 30 steps)</option>
                <option value="ltx-2.3">LTX-2.3 Original · 1280×704 (Referência Positiva)</option>
              </select>
            </label>

            {(() => {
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
                (m) => m.id.toLowerCase() === imageModel.trim().toLowerCase(),
              )
              return (
                <label className="flex flex-col gap-1.5 text-xs text-slate-300">
                  <span className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1">
                      <ImageIcon className="h-3.5 w-3.5 text-emerald-400" />
                      Modelo de imagem (Google Flow)
                    </span>
                    {loadingFlowModels ? (
                      <span className="text-[10px] text-slate-400">Consultando FlowPilot...</span>
                    ) : flowImageModels?.discoveredLive ? (
                      <span className="text-[10px] text-emerald-300">FlowPilot ao vivo</span>
                    ) : null}
                  </span>
                  <select
                    data-testid="create-run-image-model"
                    value={imageModel}
                    onChange={(e) => {
                      setImageModelTouched(true)
                      setImageModel(e.target.value)
                    }}
                    className="rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-sm text-white outline-none focus:border-emerald-500"
                  >
                    {catalog.map((m) => (
                      <option
                        key={m.id}
                        value={m.id}
                        disabled={Boolean(flowImageModels?.discoveredLive && !m.availableInFlow)}
                      >
                        {m.label} —{' '}
                        {m.pricingStatus === 'confirmed_free'
                          ? '0 créd./img (gratuito confirmado)'
                          : m.pricingStatus === 'confirmed_paid' && m.estimatedCredits != null
                            ? `${m.estimatedCredits} créd./img`
                            : 'Custo desconhecido (verificar FlowPilot)'}
                        {flowImageModels?.discoveredLive && !m.availableInFlow
                          ? ' [Indisponível nesta conta]'
                          : ''}
                      </option>
                    ))}
                  </select>
                  {flowImageModels?.discoveredLive && selectedMeta && !selectedMeta.availableInFlow ? (
                    <span className="text-[10px] text-rose-300">
                      Indisponível na conta Google Flow atual — o Atlas não substitui automaticamente.
                    </span>
                  ) : selectedMeta?.description ? (
                    <span className="text-[10px] text-slate-400">{selectedMeta.description}</span>
                  ) : null}
                </label>
              )
            })()}
          </div>

          <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
            <label className="flex flex-col gap-1.5 text-xs text-slate-300">
              <span>Suno Style / Gênero & Referências musicais</span>
              <input
                value={sunoStyle}
                onChange={(e) => setSunoStyle(e.target.value)}
                placeholder="Ex.: Sertanejo acústico intimista, violão nylon, voz masculina grave..."
                className="rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-sm text-white outline-none focus:border-emerald-500"
              />
            </label>
            <label className="flex flex-col gap-1.5 text-xs text-slate-300">
              <span>Orientações criativas do diretor</span>
              <input
                value={userCreativeNotes}
                onChange={(e) => setUserCreativeNotes(e.target.value)}
                placeholder="Ex.: Clima naturalista de fim de tarde, sem brilho exagerado..."
                className="rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-sm text-white outline-none focus:border-emerald-500"
              />
            </label>
          </div>

          <label className="mt-4 flex flex-col gap-1.5 text-xs text-slate-300">
            <span>Letra oficial da música</span>
            <textarea
              rows={5}
              value={officialLyrics}
              onChange={(e) => setOfficialLyrics(e.target.value)}
              placeholder="Cole aqui a letra oficial para alinhamento preciso e divisão natural das cenas..."
              className="rounded-xl border border-white/10 bg-black/40 p-3 text-sm text-white outline-none focus:border-emerald-500"
            />
          </label>

          <div className="mt-5 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setWizardOpen(false)}
              className="rounded-xl border border-white/10 px-4 py-2 text-xs font-medium text-slate-300 hover:bg-white/5"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="rounded-xl bg-emerald-500 px-5 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
            >
              {submitting ? 'Criando produção...' : 'Criar e abrir estúdio'}
            </button>
          </div>
        </form>
      ) : null}

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {(hub?.runs ?? []).map((item) => {
          const badge = STATE_LABELS[item.run.productionState ?? 'draft'] ?? STATE_LABELS.draft
          return (
            <div
              key={item.run.id}
              className="flex flex-col justify-between rounded-2xl border border-white/10 bg-[#0b1216] p-5 transition hover:border-emerald-500/40"
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="text-base font-semibold text-white">{item.projectName}</h3>
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-400">
                      <span className="inline-flex items-center gap-1">
                        <User className="h-3.5 w-3.5" />
                        {item.artistName || 'Artista não vinculado'}
                      </span>
                      <span>·</span>
                      <span className="inline-flex items-center gap-1">
                        <Clock className="h-3.5 w-3.5" />
                        {formatDuration(item.trackDurationSec)}
                      </span>
                      {item.run.imageModel ? (
                        <>
                          <span>·</span>
                          <span className="inline-flex items-center gap-1 text-indigo-300">
                            <ImageIcon className="h-3 w-3" />
                            {item.run.imageModel}
                          </span>
                        </>
                      ) : null}
                    </div>
                  </div>
                  <span className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${badge.tone}`}>
                    {badge.label}
                  </span>
                </div>

                <div className="mt-4 grid grid-cols-3 gap-2 rounded-xl border border-white/5 bg-white/[0.02] p-3 text-center">
                  <div>
                    <div className="text-base font-semibold text-white">{item.conceptsCount}</div>
                    <div className="text-[11px] text-slate-400">Conceitos</div>
                  </div>
                  <div>
                    <div className="text-base font-semibold text-white">{item.scenesCount}</div>
                    <div className="text-[11px] text-slate-400">Cenas</div>
                  </div>
                  <div>
                    <div className="text-base font-semibold text-white">{item.assetsCount}</div>
                    <div className="text-[11px] text-slate-400">Mídias</div>
                  </div>
                </div>

                <div className="mt-3 rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-[11px] text-slate-300">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1 font-medium text-emerald-300">
                      <ShieldCheck className="h-3.5 w-3.5" />
                      Consumo da produção
                    </span>
                    <span className="tabular-nums text-slate-300">
                      {item.consumption?.flowCreditsConsumed ?? 0} créd ·{' '}
                      {item.consumption?.imagesGeneratedCount ?? 0} imgs ·{' '}
                      {item.consumption?.videosGeneratedCount ?? 0} víd
                      {(item.consumption?.runpodUsdConsumed ?? 0) > 0
                        ? ` · $${(item.consumption?.runpodUsdConsumed ?? 0).toFixed(2)}`
                        : ''}
                    </span>
                  </div>
                </div>
              </div>

              <div className="mt-4 flex items-center justify-between gap-2 border-t border-white/5 pt-3">
                <span className="truncate text-[11px] text-slate-500">
                  {item.run.lastCheckpointStep || 'Aguardando início'}
                </span>
                <div className="flex items-center gap-2">
                  {item.projectFolderPath ? (
                    <button
                      type="button"
                      onClick={() => void api.system.openPath(item.projectFolderPath!)}
                      title="Abrir pasta do projeto"
                      className="rounded-lg border border-white/10 p-1.5 text-slate-400 hover:bg-white/5 hover:text-white"
                    >
                      <FolderOpen className="h-3.5 w-3.5" />
                    </button>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => onOpenRun(item.run.id)}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500/15 px-3.5 py-1.5 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/25"
                  >
                    <Play className="h-3.5 w-3.5" />
                    Abrir produção
                  </button>
                </div>
              </div>
            </div>
          )
        })}

        {!loading && (hub?.runs.length ?? 0) === 0 ? (
          <div className="col-span-full flex flex-col items-center justify-center rounded-2xl border border-dashed border-white/15 bg-white/[0.02] p-12 text-center">
            <Music className="h-10 w-10 text-emerald-400/70" />
            <h3 className="mt-3 text-base font-semibold text-white">Nenhuma produção de Clipe com IA ainda</h3>
            <p className="mt-1 max-w-md text-xs text-slate-400">
              Clique em <strong>Nova produção</strong> para importar uma música, alinhar letra e iniciar
              conceitos, referências e geração sob controle de custos.
            </p>
          </div>
        ) : null}
      </div>
    </div>
  )
}
