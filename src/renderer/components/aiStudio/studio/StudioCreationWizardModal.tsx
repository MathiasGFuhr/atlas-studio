import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Cpu,
  FileAudio,
  FileText,
  FolderOpen,
  Music2,
  Palette,
  RefreshCw,
  ShieldCheck,
  Sliders,
  Sparkles,
  UserCheck,
} from 'lucide-react'
import type { AiStudioIpcCreateRunInput, AiStudioIpcHubData } from '@shared/aiStudio/ipcTypes'
import type { AiStudioAutonomyLevel } from '@shared/aiStudio/types'
import { getAtlasApi } from '../../../lib/api'
import { useFlowAccountCapabilities } from '../../../lib/flowAccountCapabilitiesStore'
import { StudioButton, StudioModal, StudioStatusBadge } from './studioDesign'
import {
  ARTISTIC_DIRECTION_PRESETS,
  EDITORIAL_FORMAT_OPTIONS,
  buildCreateRunPayload,
  fileBasename,
  formatLtxPresetFullLabel,
  formatLtxPresetShortLabel,
  loadCreationDefaults,
  saveCreationDefaults,
  translateAutonomyLevel,
  type ArtisticDirectionPresetOption,
  type EditorialFormatChoice,
  type StageDirectionOptions,
} from './studioDomain'

type WizardStep = 0 | 1 | 2 | 3

const WIZARD_STEPS: Array<{ id: WizardStep; title: string; short: string }> = [
  { id: 0, title: 'Música e artista', short: '1. Música' },
  { id: 1, title: 'Direção artística', short: '2. Direção' },
  { id: 2, title: 'IA e provedores', short: '3. Provedores' },
  { id: 3, title: 'Automação e resumo', short: '4. Resumo' },
]

export function StudioCreationWizardModal({
  open,
  hub,
  onClose,
  onCreateRun,
  onNotify,
}: {
  open: boolean
  hub: AiStudioIpcHubData | null
  onClose: () => void
  onCreateRun: (input: AiStudioIpcCreateRunInput) => Promise<void>
  onNotify: (msg: string, tone?: 'ok' | 'error') => void
}) {
  const api = getAtlasApi()
  const navigate = useNavigate()
  const savedDefaults = useMemo(() => loadCreationDefaults(), [])

  const [step, setStep] = useState<WizardStep>(0)
  const [submitting, setSubmitting] = useState(false)

  // Etapa A — Música e artista
  const [projectId, setProjectId] = useState<string>('')
  const [projectName, setProjectName] = useState('')
  const [channelId, setChannelId] = useState<string>('')
  const [audioFilePath, setAudioFilePath] = useState<string>('')
  const [officialLyrics, setOfficialLyrics] = useState('')
  const [sunoStyle, setSunoStyle] = useState('')
  const [projectFolderPath, setProjectFolderPath] = useState<string>('')

  // Etapa B — Direção artística e distribuição de cenas
  const [presentationStyle, setPresentationStyle] = useState<ArtisticDirectionPresetOption['id']>(
    savedDefaults.presentationStyle,
  )
  const [editorialFormat, setEditorialFormat] = useState<EditorialFormatChoice>(
    savedDefaults.editorialFormat,
  )
  const [comfyScenePercent, setComfyScenePercent] = useState<number>(savedDefaults.comfyScenePercent)
  const [stageOptions, setStageOptions] = useState<StageDirectionOptions>(savedDefaults.stageOptions)
  const [aspectRatio, setAspectRatio] = useState<'16:9' | '9:16'>(savedDefaults.aspectRatio)
  const [customNotes, setCustomNotes] = useState('')

  // Etapa C — IA e provedores
  const [aiOrchestrator, setAiOrchestrator] = useState<'antigravity' | 'codex'>(
    savedDefaults.aiOrchestrator,
  )
  const [imageModel, setImageModel] = useState<string>(
    hub?.defaultImageModel || savedDefaults.imageModel,
  )
  const [brollModel, setBrollModel] = useState<string>(savedDefaults.brollModel)
  const [flowModality, setFlowModality] = useState<'auto' | 'free_only' | 'allow_paid'>(
    savedDefaults.flowModality,
  )
  const [flowDownloadQuality, setFlowDownloadQuality] = useState<'original' | '1080p' | '4k'>(
    savedDefaults.flowDownloadQuality,
  )
  const [lipsyncWorkflowPreset, setLipsyncWorkflowPreset] = useState<'ltx-2.3-hq-a' | 'ltx-2.3'>(
    savedDefaults.lipsyncWorkflowPreset,
  )
  const [useNetworkVolume, setUseNetworkVolume] = useState<boolean>(savedDefaults.useNetworkVolume)
  const [autoTemporaryPod, setAutoTemporaryPod] = useState<boolean>(savedDefaults.autoTemporaryPod)
  const [preferredGpuId, setPreferredGpuId] = useState<string>(savedDefaults.preferredGpuId)
  const [agentProviders, setAgentProviders] = useState<{
    antigravityReady: boolean
    antigravityNote: string
    codexReady: boolean
    codexNote: string
  }>({
    antigravityReady: false,
    antigravityNote: 'Verificando conexão...',
    codexReady: false,
    codexNote: 'Verificando conexão...',
  })

  // Etapa D — Automação
  const [autonomyLevel, setAutonomyLevel] = useState<AiStudioAutonomyLevel>(
    savedDefaults.autonomyLevel,
  )
  const [saveAsDefault, setSaveAsDefault] = useState(false)

  const {
    capabilities,
    loading: loadingFlow,
    imageModelsResponse,
    refresh: refreshFlow,
  } = useFlowAccountCapabilities({
    autoLoad: open,
    selectedImageModelId: imageModel,
    defaultImageModel: hub?.defaultImageModel,
  })

  // Consulta status real de Antigravity e Codex ao abrir o assistente
  useEffect(() => {
    if (!open) return
    let cancelled = false
    void (async () => {
      try {
        const [ag, cx] = await Promise.all([
          api.antigravity.status().catch(() => null),
          api.codex.status().catch(() => null),
        ])
        if (cancelled) return
        const agReady = Boolean(ag && ag.connected && ag.authenticated)
        const cxReady = Boolean(cx && cx.connected && cx.authenticated)
        setAgentProviders({
          antigravityReady: agReady,
          antigravityNote: agReady
            ? 'Conectado e operacional para análise, direção e QC visual.'
            : 'Conecte sua conta Google/Antigravity nas Configurações do Atlas.',
          codexReady: cxReady,
          codexNote: cxReady
            ? 'Conectado no Atlas (integração direta na orquestração de clipes em desenvolvimento).'
            : 'Não conectado nas Configurações do Atlas.',
        })
      } catch {
        /* fallback silencioso */
      }
    })()
    return () => {
      cancelled = true
    }
  }, [open, api])

  // Seleciona automaticamente o primeiro modelo disponível quando a conta Flow responde
  const availableImageModels = useMemo(
    () => imageModelsResponse.models.filter((m) => m.availableInFlow),
    [imageModelsResponse.models],
  )
  const availableVideoModels = useMemo(
    () => (capabilities?.videoModels ?? []).filter((m) => m.availableInAccount),
    [capabilities?.videoModels],
  )

  useEffect(() => {
    if (availableImageModels.length === 0) return
    const exists = availableImageModels.some((m) => m.id === imageModel)
    if (!exists) {
      const preferred =
        availableImageModels.find((m) => m.id === hub?.defaultImageModel) ??
        availableImageModels[0]!
      setImageModel(preferred.id)
    }
  }, [availableImageModels, imageModel, hub?.defaultImageModel])

  useEffect(() => {
    if (availableVideoModels.length === 0) return
    const exists = availableVideoModels.some((m) => m.id === brollModel)
    if (!exists) {
      const freeFirst =
        availableVideoModels.find((m) => m.pricingStatus === 'confirmed_free') ??
        availableVideoModels.find((m) => m.isLowerPriority) ??
        availableVideoModels[0]!
      setBrollModel(freeFirst.id)
    }
  }, [availableVideoModels, brollModel])

  const selectedArtist = useMemo(
    () => hub?.artists.find((a) => a.id === channelId) ?? null,
    [hub?.artists, channelId],
  )
  const selectedPreset = useMemo(
    () =>
      ARTISTIC_DIRECTION_PRESETS.find((p) => p.id === presentationStyle) ??
      ARTISTIC_DIRECTION_PRESETS[0]!,
    [presentationStyle],
  )
  const selectedImageOption = useMemo(
    () => availableImageModels.find((m) => m.id === imageModel) ?? null,
    [availableImageModels, imageModel],
  )
  const selectedVideoOption = useMemo(
    () => availableVideoModels.find((m) => m.id === brollModel) ?? null,
    [availableVideoModels, brollModel],
  )

  const operationalLtxVersions = useMemo(
    () => (hub?.ltxVersions ?? []).filter((v) => v.operational),
    [hub?.ltxVersions],
  )
  const selectedLtxVersion = useMemo(
    () =>
      operationalLtxVersions.find((v) => v.preset === lipsyncWorkflowPreset) ??
      operationalLtxVersions[0] ??
      null,
    [operationalLtxVersions, lipsyncWorkflowPreset],
  )
  const brollScenePercent = 100 - comfyScenePercent

  const hasPaidSelection =
    selectedImageOption?.pricingStatus === 'confirmed_paid' ||
    selectedVideoOption?.pricingStatus === 'confirmed_paid' ||
    flowDownloadQuality !== 'original'

  const canAdvanceStep0 = Boolean(projectId || projectName.trim())

  async function handlePickAudio() {
    const picked = await api.dialog.selectAudio()
    if (!picked) return
    setAudioFilePath(picked)
    if (!projectId && !projectName.trim()) {
      const base = fileBasename(picked).replace(/\.[^.]+$/, '')
      setProjectName(base)
    }
  }

  async function handleImportLyrics() {
    const doc = await api.dialog.selectTextDocument()
    if (doc?.text) {
      setOfficialLyrics(doc.text)
      onNotify(`Letra carregada de "${doc.fileName || fileBasename(doc.path)}".`)
    }
  }

  async function handlePickFolder() {
    const folder = await api.dialog.selectFolder()
    if (folder) setProjectFolderPath(folder)
  }

  async function handleSubmit() {
    if (!canAdvanceStep0) {
      setStep(0)
      onNotify('Informe o nome da produção ou selecione um projeto existente.', 'error')
      return
    }
    setSubmitting(true)
    try {
      if (saveAsDefault) {
        saveCreationDefaults({
          presentationStyle,
          editorialFormat,
          stageOptions,
          aspectRatio,
          aiOrchestrator,
          imageModel,
          brollModel,
          flowModality,
          flowDownloadQuality,
          lipsyncWorkflowPreset,
          comfyScenePercent,
          useNetworkVolume,
          autoTemporaryPod,
          preferredGpuId,
          autonomyLevel,
        })
      }

      const payload = buildCreateRunPayload({
        projectId: projectId || null,
        projectName,
        channelId: channelId || null,
        audioFilePath: audioFilePath || null,
        officialLyrics,
        sunoStyle,
        projectFolderPath: projectFolderPath || null,
        presentationStyle,
        editorialFormat,
        stageOptions,
        customNotes,
        aspectRatio,
        imageModel,
        brollModel,
        lipsyncWorkflowPreset,
        comfyScenePercent,
        flowModality,
        flowDownloadQuality,
        useNetworkVolume,
        autoTemporaryPod,
        preferredGpuId: preferredGpuId || null,
        autonomyLevel,
      })

      await onCreateRun(payload)
      setStep(0)
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <StudioModal
      open={open}
      onClose={onClose}
      maxWidth="max-w-4xl"
      testId="studio-creation-wizard"
      title="Nova produção — Clipe com IA"
      subtitle="Configure música, direção artística, provedores e nível de automação em 4 etapas."
      footer={
        <>
          <div className="text-[11px] text-muted">
            Etapa {step + 1} de {WIZARD_STEPS.length}: {WIZARD_STEPS[step]!.title}
          </div>
          <div className="flex items-center gap-2">
            {step > 0 ? (
              <StudioButton variant="subtle" onClick={() => setStep((s) => (s - 1) as WizardStep)}>
                <ChevronLeft className="h-3.5 w-3.5" />
                Voltar
              </StudioButton>
            ) : (
              <StudioButton variant="ghost" onClick={onClose}>
                Cancelar
              </StudioButton>
            )}

            {step < 3 ? (
              <StudioButton
                variant="primary"
                disabled={step === 0 && !canAdvanceStep0}
                onClick={() => setStep((s) => (s + 1) as WizardStep)}
              >
                Continuar
                <ChevronRight className="h-3.5 w-3.5" />
              </StudioButton>
            ) : (
              <StudioButton
                variant="primary"
                loading={submitting}
                disabled={!canAdvanceStep0}
                testId="btn-confirm-create-production"
                onClick={() => void handleSubmit()}
              >
                <Sparkles className="h-3.5 w-3.5" />
                Criar produção
              </StudioButton>
            )}
          </div>
        </>
      }
    >
      {/* Barra de etapas */}
      <div className="mb-5 grid grid-cols-4 gap-2">
        {WIZARD_STEPS.map((st) => {
          const active = st.id === step
          const done = st.id < step
          return (
            <button
              key={st.id}
              type="button"
              onClick={() => {
                if (st.id <= step || canAdvanceStep0) setStep(st.id)
              }}
              className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-left text-xs transition-colors ${
                active
                  ? 'border-accent/60 bg-accent-subtle/50 text-text font-semibold'
                  : done
                    ? 'border-border-soft bg-elevated/70 text-success'
                    : 'border-border-soft bg-input/60 text-muted hover:text-text'
              }`}
            >
              <span
                className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold tabular-nums ${
                  active
                    ? 'bg-accent text-on-accent'
                    : done
                      ? 'bg-success/20 text-success'
                      : 'bg-elevated text-muted'
                }`}
              >
                {done ? <Check className="h-3 w-3" /> : st.id + 1}
              </span>
              <span className="truncate">{st.title}</span>
            </button>
          )
        })}
      </div>

      {/* ETAPA A — Música e artista */}
      {step === 0 ? (
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-text">
                Nome da produção *
              </label>
              <input
                type="text"
                value={projectName}
                disabled={Boolean(projectId)}
                onChange={(e) => setProjectName(e.target.value)}
                placeholder="Ex.: Abba, Pai — Clipe Oficial"
                className="h-9 w-full rounded-lg border border-border-soft bg-input px-3 text-xs text-text disabled:opacity-50 focus:border-accent"
              />
              {(hub?.musicProjects.length ?? 0) > 0 ? (
                <div className="mt-2">
                  <label className="mb-1 block text-[11px] text-muted">
                    Ou vincular a um projeto musical existente:
                  </label>
                  <select
                    value={projectId}
                    onChange={(e) => {
                      const nextId = e.target.value
                      setProjectId(nextId)
                      const found = hub?.musicProjects.find((p) => p.id === nextId)
                      if (found) {
                        setProjectName(found.name)
                        if (found.channelId) setChannelId(found.channelId)
                      }
                    }}
                    className="h-8 w-full rounded-lg border border-border-soft bg-input px-2.5 text-xs text-text focus:border-accent"
                  >
                    <option value="">Criar novo projeto automaticamente</option>
                    {hub?.musicProjects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} {p.channelName ? `(${p.channelName})` : ''}
                      </option>
                    ))}
                  </select>
                </div>
              ) : null}
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-text">Artista ou canal</label>
              <select
                value={channelId}
                onChange={(e) => setChannelId(e.target.value)}
                className="h-9 w-full rounded-lg border border-border-soft bg-input px-3 text-xs text-text focus:border-accent"
              >
                <option value="">Selecionar artista...</option>
                {(hub?.artists ?? []).map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} {a.hasPermanentIdentity ? '· Identidade cadastrada' : ''}
                  </option>
                ))}
              </select>
              {selectedArtist ? (
                <div className="mt-2 flex items-center justify-between gap-2 rounded-lg border border-border-soft bg-elevated/50 px-3 py-2 text-[11px]">
                  <span className="flex items-center gap-1.5 text-muted">
                    <UserCheck
                      className={`h-3.5 w-3.5 ${
                        selectedArtist.hasPermanentIdentity ? 'text-success' : 'text-warning'
                      }`}
                    />
                    {selectedArtist.hasPermanentIdentity
                      ? 'Identidade visual permanente pronta para uso.'
                      : 'Cadastre CharacterSheet ou foto oficial para preservar identidade.'}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      onClose()
                      navigate(`/canais/${selectedArtist.id}/identidade`)
                    }}
                    className="shrink-0 font-medium text-accent hover:underline"
                  >
                    Abrir identidade
                  </button>
                </div>
              ) : null}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-text">Áudio master</label>
              <div className="flex items-center gap-2">
                <div className="flex h-9 min-w-0 flex-1 items-center gap-2 rounded-lg border border-border-soft bg-input px-3 text-xs text-muted">
                  <FileAudio className="h-3.5 w-3.5 shrink-0 text-accent" />
                  <span className="truncate">
                    {audioFilePath ? fileBasename(audioFilePath) : 'Nenhum áudio selecionado'}
                  </span>
                </div>
                <StudioButton variant="secondary" size="md" onClick={() => void handlePickAudio()}>
                  Selecionar WAV/MP3
                </StudioButton>
              </div>
              {audioFilePath ? (
                <p className="mt-1 truncate text-[10px] text-muted-2" title={audioFilePath}>
                  {audioFilePath}
                </p>
              ) : null}
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-text">
                Suno Style ou gênero musical
              </label>
              <input
                type="text"
                value={sunoStyle}
                onChange={(e) => setSunoStyle(e.target.value)}
                placeholder="Ex.: Worship acústico contemporâneo, 72 BPM, piano, violão e voz emotiva"
                className="h-9 w-full rounded-lg border border-border-soft bg-input px-3 text-xs text-text focus:border-accent"
              />
            </div>
          </div>

          <div>
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <label className="text-xs font-medium text-text">Letra oficial da música</label>
              <StudioButton variant="ghost" size="xs" onClick={() => void handleImportLyrics()}>
                <FileText className="h-3.5 w-3.5" />
                Importar arquivo .txt
              </StudioButton>
            </div>
            <textarea
              rows={5}
              value={officialLyrics}
              onChange={(e) => setOfficialLyrics(e.target.value)}
              placeholder="Cole a letra oficial (com marcações de verso, refrão e ponte, se houver) para alinhamento preciso com o áudio..."
              className="w-full rounded-lg border border-border-soft bg-input p-3 text-xs leading-relaxed text-text focus:border-accent"
            />
          </div>

          <div className="rounded-lg border border-border-soft bg-elevated/40 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-xs font-medium text-text">Pasta de destino dos arquivos</div>
                <div className="mt-0.5 truncate text-[11px] text-muted">
                  {projectFolderPath
                    ? projectFolderPath
                    : 'Automática — criada dentro da pasta raiz de projetos do Atlas Studio.'}
                </div>
              </div>
              <div className="flex items-center gap-2">
                {projectFolderPath ? (
                  <StudioButton variant="ghost" size="xs" onClick={() => setProjectFolderPath('')}>
                    Usar automática
                  </StudioButton>
                ) : null}
                <StudioButton variant="secondary" size="xs" onClick={() => void handlePickFolder()}>
                  <FolderOpen className="h-3.5 w-3.5" />
                  Personalizar pasta
                </StudioButton>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {/* ETAPA B — Direção artística */}
      {step === 1 ? (
        <div className="space-y-5">
          <div>
            <div className="mb-2 flex items-center gap-2">
              <Palette className="h-4 w-4 text-accent" />
              <h3 className="text-xs font-semibold text-text">Estilo de apresentação</h3>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {ARTISTIC_DIRECTION_PRESETS.map((preset) => {
                const active = preset.id === presentationStyle
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => setPresentationStyle(preset.id)}
                    className={`flex flex-col rounded-xl border p-3 text-left transition-colors ${
                      active
                        ? 'border-accent bg-accent-subtle/45'
                        : 'border-border-soft bg-input/60 hover:border-border hover:bg-elevated/60'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-text">{preset.label}</span>
                      {active ? <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-accent" /> : null}
                    </div>
                    <p className="mt-1 text-[11px] leading-relaxed text-muted">{preset.description}</p>
                  </button>
                )
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <div className="md:col-span-2">
              <div className="mb-2 text-xs font-semibold text-text">Formato editorial</div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                {EDITORIAL_FORMAT_OPTIONS.map((opt) => {
                  const active = opt.id === editorialFormat
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setEditorialFormat(opt.id)}
                      className={`rounded-xl border p-3 text-left transition-colors ${
                        active
                          ? 'border-accent bg-accent-subtle/45'
                          : 'border-border-soft bg-input/60 hover:border-border'
                      }`}
                    >
                      <div className="text-xs font-semibold text-text">{opt.label}</div>
                      <p className="mt-1 text-[11px] leading-snug text-muted">{opt.description}</p>
                    </button>
                  )
                })}
              </div>
            </div>

            <div>
              <div className="mb-2 text-xs font-semibold text-text">Proporção do vídeo</div>
              <div className="grid grid-cols-2 gap-2">
                {(
                  [
                    ['16:9', '16:9', 'Horizontal (YouTube / DVD)'],
                    ['9:16', '9:16', 'Vertical (Reels / Shorts)'],
                  ] as const
                ).map(([val, title, sub]) => (
                  <button
                    key={val}
                    type="button"
                    onClick={() => setAspectRatio(val)}
                    className={`rounded-xl border p-3 text-left transition-colors ${
                      aspectRatio === val
                        ? 'border-accent bg-accent-subtle/45'
                        : 'border-border-soft bg-input/60 hover:border-border'
                    }`}
                  >
                    <div className="text-xs font-semibold tabular-nums text-text">{title}</div>
                    <div className="mt-0.5 text-[10px] text-muted">{sub}</div>
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Distribuição personalizada de cenas por QUANTIDADE DE CENAS (0%..100%, soma sempre 100%) */}
          <div
            data-testid="scene-distribution-control"
            className="rounded-xl border border-border-soft bg-elevated/45 p-4"
          >
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Sliders className="h-4 w-4 text-accent" />
                <h3 className="text-xs font-semibold text-text">
                  Distribuição de cenas (por quantidade de cenas)
                </h3>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {([100, 80, 60, 50, 0] as const).map((pct) => (
                  <button
                    key={pct}
                    type="button"
                    onClick={() => setComfyScenePercent(pct)}
                    className={`rounded-md border px-2 py-0.5 text-[10px] font-medium tabular-nums transition-colors ${
                      comfyScenePercent === pct
                        ? 'border-accent bg-accent-subtle text-accent'
                        : 'border-border-soft bg-input/60 text-muted hover:text-text'
                    }`}
                  >
                    {pct}% / {100 - pct}%
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div className="rounded-lg border border-border-soft bg-input/60 px-3 py-2">
                <div className="text-[10px] text-muted">
                  LipSync + Banda — ComfyUI ({formatLtxPresetShortLabel(lipsyncWorkflowPreset)})
                </div>
                <div className="mt-0.5 text-sm font-semibold tabular-nums text-accent">
                  {comfyScenePercent}% das cenas
                </div>
              </div>
              <div className="rounded-lg border border-border-soft bg-input/60 px-3 py-2 text-right">
                <div className="text-[10px] text-muted">B-roll — Google Flow / Veo</div>
                <div className="mt-0.5 text-sm font-semibold tabular-nums text-warning">
                  {brollScenePercent}% das cenas
                </div>
              </div>
            </div>

            <div className="mt-3">
              <input
                type="range"
                min={0}
                max={100}
                step={5}
                value={comfyScenePercent}
                aria-label="Percentual de cenas ComfyUI LipSync + Banda"
                onChange={(e) => setComfyScenePercent(Number(e.target.value))}
                className="w-full accent-accent"
              />
            </div>

            <p className="mt-1.5 text-[11px] leading-relaxed text-muted">
              A proporção é calculada sobre a <strong className="text-text">quantidade total de cenas</strong> identificada automaticamente na análise musical (ex.: 40 cenas em 60%/40% → 24 ComfyUI / 16 B-roll). A divisão interna entre cantor e banda é automática e o Atlas nunca força canto em trechos instrumentais.
            </p>
          </div>

          {selectedPreset.supportsStageOptions ? (
            <div className="rounded-xl border border-border-soft bg-elevated/40 p-3.5">
              <div className="mb-2.5 text-xs font-semibold text-text">
                Elementos de direção de palco e câmera
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {(
                  [
                    ['fullBand', 'Banda completa em cena'],
                    ['singerMovement', 'Movimentação do cantor'],
                    ['audience', 'Plateia opcional visível'],
                    ['multicam', 'Direção multicâmera'],
                    ['stageLighting', 'Iluminação cênica de palco'],
                    ['cinematicIntro', 'Introdução cinematográfica'],
                  ] as Array<[keyof StageDirectionOptions, string]>
                ).map(([key, label]) => (
                  <label
                    key={key}
                    className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-border-soft bg-input/60 px-3 py-2 text-xs text-text hover:border-border"
                  >
                    <input
                      type="checkbox"
                      checked={stageOptions[key]}
                      onChange={(e) =>
                        setStageOptions((prev) => ({ ...prev, [key]: e.target.checked }))
                      }
                      className="h-3.5 w-3.5 rounded accent-accent"
                    />
                    <span>{label}</span>
                  </label>
                ))}
              </div>
            </div>
          ) : null}

          <div>
            <label className="mb-1.5 block text-xs font-medium text-text">
              Observações adicionais para os agentes criativos (opcional)
            </label>
            <textarea
              rows={3}
              value={customNotes}
              onChange={(e) => setCustomNotes(e.target.value)}
              placeholder="Ex.: Paleta quente amadeirada, sem efeitos artificiais excessivos, evitar roupas brancas no refrão..."
              className="w-full rounded-lg border border-border-soft bg-input p-3 text-xs text-text focus:border-accent"
            />
          </div>
        </div>
      ) : null}

      {/* ETAPA C — Inteligência artificial e provedores */}
      {step === 2 ? (
        <div className="space-y-4">
          {/* Orquestrador de IA */}
          <div className="rounded-xl border border-border-soft bg-elevated/40 p-4">
            <div className="mb-2.5 flex items-center gap-2">
              <Cpu className="h-4 w-4 text-accent" />
              <h3 className="text-xs font-semibold text-text">Motor de inteligência criativa</h3>
            </div>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => setAiOrchestrator('antigravity')}
                className={`rounded-xl border p-3 text-left transition-colors ${
                  aiOrchestrator === 'antigravity'
                    ? 'border-accent bg-accent-subtle/40'
                    : 'border-border-soft bg-input/60 hover:border-border'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-text">Antigravity (Google)</span>
                  <StudioStatusBadge
                    compact
                    label={agentProviders.antigravityReady ? 'Conectado' : 'Offline'}
                    tone={agentProviders.antigravityReady ? 'success' : 'warning'}
                  />
                </div>
                <p className="mt-1 text-[11px] text-muted">{agentProviders.antigravityNote}</p>
              </button>

              <button
                type="button"
                disabled
                title="Orquestração de Clipe com IA via Codex ainda em desenvolvimento"
                className="cursor-not-allowed rounded-xl border border-border-soft bg-input/40 p-3 text-left opacity-65"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-text">Codex (OpenAI)</span>
                  <StudioStatusBadge
                    compact
                    label={agentProviders.codexReady ? 'Em integração' : 'Indisponível'}
                    tone="neutral"
                  />
                </div>
                <p className="mt-1 text-[11px] text-muted">{agentProviders.codexNote}</p>
              </button>
            </div>
          </div>

          {/* Google Flow — Descoberta dinâmica de conta e modelos */}
          <div className="rounded-xl border border-border-soft bg-elevated/40 p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-semibold text-text">Google Flow — Imagens e B-roll</h3>
                <p className="mt-0.5 text-[11px] text-muted">
                  {capabilities?.connected && capabilities.authenticated
                    ? `Conta conectada (${capabilities.accountLabel}) · Saldo: ${
                        capabilities.flowBalanceCredits != null
                          ? `${capabilities.flowBalanceCredits} créditos`
                          : 'não informado'
                      }`
                    : 'FlowPilot desconectado ou aguardando autenticação no navegador.'}
                </p>
              </div>
              <StudioButton
                variant="subtle"
                size="xs"
                loading={loadingFlow}
                onClick={() => void refreshFlow({ forceRefresh: true })}
              >
                <RefreshCw className="h-3 w-3" />
                Revalidar conta
              </StudioButton>
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div>
                <label className="mb-1.5 block text-xs font-medium text-text">
                  Modelo de geração de imagens (Referências e Frames)
                </label>
                <select
                  data-testid="create-run-image-model"
                  value={imageModel}
                  onChange={(e) => setImageModel(e.target.value)}
                  className="h-9 w-full rounded-lg border border-border-soft bg-input px-3 text-xs text-text focus:border-accent"
                >
                  {availableImageModels.length > 0 ? (
                    availableImageModels.map((m) => {
                      const costLabel =
                        m.pricingStatus === 'confirmed_free'
                          ? 'Gratuito (0 créd.)'
                          : m.pricingStatus === 'confirmed_paid' && m.credits != null
                            ? `Pago (${m.credits} créd./img)`
                            : 'Custo não verificado'
                      return (
                        <option key={m.id} value={m.id}>
                          {m.label} — {costLabel}
                        </option>
                      )
                    })
                  ) : (
                    <option value={imageModel}>{imageModel} (verificação pendente)</option>
                  )}
                </select>
                {selectedImageOption?.pricingStatus === 'confirmed_paid' ? (
                  <div className="mt-1.5 flex items-center gap-1.5 text-[11px] text-warning">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                    Operação paga: {selectedImageOption.credits} créditos por imagem gerada.
                  </div>
                ) : selectedImageOption?.pricingStatus === 'confirmed_free' ? (
                  <div className="mt-1.5 text-[11px] text-success">
                    Confirmado sem custo de créditos na conta conectada.
                  </div>
                ) : null}
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-medium text-text">
                  Modelo de vídeos B-roll (Veo / Lower Priority)
                </label>
                <select
                  value={brollModel}
                  onChange={(e) => setBrollModel(e.target.value)}
                  disabled={availableVideoModels.length === 0}
                  className="h-9 w-full rounded-lg border border-border-soft bg-input px-3 text-xs text-text disabled:opacity-55 focus:border-accent"
                >
                  {availableVideoModels.length > 0 ? (
                    availableVideoModels.map((m) => {
                      const tag = m.isLowerPriority ? ' · Lower Priority' : ''
                      const cost =
                        m.pricingStatus === 'confirmed_free'
                          ? 'Gratuito (0 créd.)'
                          : m.pricingStatus === 'confirmed_paid' && m.minCredits != null
                            ? m.minCredits === m.maxCredits
                              ? `Pago (${m.minCredits} créd.)`
                              : `Pago (${m.minCredits}–${m.maxCredits} créd.)`
                            : 'Custo não verificado'
                      return (
                        <option key={m.id} value={m.id}>
                          {m.label}
                          {tag} — {cost}
                        </option>
                      )
                    })
                  ) : (
                    <option value="">
                      Conecte o Google Flow para descobrir modelos de vídeo disponíveis
                    </option>
                  )}
                </select>
                {capabilities?.benefits.lowerPriorityAvailable ? (
                  <div className="mt-1.5 text-[11px] text-success">
                    Modalidade Lower Priority detectada na sua conta.
                  </div>
                ) : null}
              </div>
            </div>

            {/* Modalidade de custo do Google Flow */}
            <div className="mt-4">
              <div className="mb-1.5 text-xs font-medium text-text">Modalidade de geração no Google Flow</div>
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    ['auto', 'Automática da conta', 'Usa a modalidade confirmada do modelo escolhido'],
                    ['free_only', 'Somente gratuita (0 créd.)', 'Pausa se o modelo passar a cobrar créditos'],
                    ['allow_paid', 'Permitir paga', 'Autoriza modelos pagos conforme tarifa da conta'],
                  ] as const
                ).map(([mod, title, desc]) => {
                  const active = flowModality === mod
                  return (
                    <button
                      key={mod}
                      type="button"
                      onClick={() => setFlowModality(mod)}
                      className={`rounded-lg border p-2.5 text-left transition-colors ${
                        active
                          ? 'border-accent bg-accent-subtle/40'
                          : 'border-border-soft bg-input/60 hover:border-border'
                      }`}
                    >
                      <div className="text-xs font-semibold text-text">{title}</div>
                      <div className="mt-0.5 text-[10px] text-muted">{desc}</div>
                    </button>
                  )
                })}
              </div>
            </div>

            {/* Qualidade de download */}
            <div className="mt-4">
              <div className="mb-1.5 text-xs font-medium text-text">Qualidade de download dos vídeos</div>
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    ['original', '720p Original', 'Sem custo adicional de upscale'],
                    ['1080p', '1080p Full HD', 'Upscale sujeito a tarifa da conta'],
                    ['4k', '4K Ultra HD', 'Upscale sujeito a tarifa da conta'],
                  ] as const
                ).map(([q, title, desc]) => {
                  const active = flowDownloadQuality === q
                  return (
                    <button
                      key={q}
                      type="button"
                      onClick={() => setFlowDownloadQuality(q)}
                      className={`rounded-lg border p-2.5 text-left transition-colors ${
                        active
                          ? 'border-accent bg-accent-subtle/40'
                          : 'border-border-soft bg-input/60 hover:border-border'
                      }`}
                    >
                      <div className="text-xs font-semibold text-text">{title}</div>
                      <div className="mt-0.5 text-[10px] text-muted">{desc}</div>
                    </button>
                  )
                })}
              </div>
            </div>
          </div>

          {/* ComfyUI LTX-2.3 — Seleção individual de preset validado por produção */}
          <div className="rounded-xl border border-border-soft bg-elevated/40 p-4">
            <div className="mb-2 flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-text">
                ComfyUI LTX-2.3 — Performance Vocal e Banda
              </h3>
              <StudioStatusBadge
                compact
                label={`${formatLtxPresetShortLabel(lipsyncWorkflowPreset)} (sem fallback)`}
                tone="info"
              />
            </div>
            <p className="mb-3 text-[11px] text-muted">
              Escolha o preset LTX-2.3 desta produção. Apenas workflows validados e aprovados ficam disponíveis — você também poderá alternar o preset para futuras gerações desta produção sem apagar mídias anteriores.
            </p>

            <div className="mb-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
              {(operationalLtxVersions.length > 0
                ? operationalLtxVersions
                : [
                    {
                      preset: 'ltx-2.3-hq-a' as const,
                      label: 'LTX-2.3 High Quality HQ-A',
                      shortLabel: 'LTX-2.3 HQ-A',
                      description:
                        '1600×896 (VAE Decode Tiled) · 22B Dev FP8 + LoRAs · alta definição facial e lipsync aprovado · 5 modelos públicos (~40,0 GiB).',
                      modelsTotalGib: 40.01,
                      requiresGatedHfToken: false,
                      compatibleGpus: [
                        'NVIDIA RTX PRO 4500 Blackwell',
                        'NVIDIA RTX PRO 4500 Blackwell Server Edition',
                        'NVIDIA RTX 6000 Ada Generation',
                      ],
                      isDefault: true,
                    },
                    {
                      preset: 'ltx-2.3' as const,
                      label: 'LTX-2.3 Original',
                      shortLabel: 'LTX-2.3 Original',
                      description:
                        '1280×704 · referência positiva de lipsync · 22B Dev FP8 + LoRAs · 5 modelos públicos (~40,0 GiB).',
                      modelsTotalGib: 40.01,
                      requiresGatedHfToken: false,
                      compatibleGpus: [
                        'NVIDIA RTX PRO 4500 Blackwell',
                        'NVIDIA RTX PRO 4500 Blackwell Server Edition',
                        'NVIDIA RTX 6000 Ada Generation',
                      ],
                      isDefault: false,
                    },
                  ]
              ).map((ver) => {
                const active = lipsyncWorkflowPreset === ver.preset
                return (
                  <button
                    key={ver.preset}
                    type="button"
                    data-testid={`select-ltx-${ver.preset}`}
                    onClick={() => setLipsyncWorkflowPreset(ver.preset)}
                    className={`rounded-xl border p-3 text-left transition-colors ${
                      active
                        ? 'border-accent bg-accent-subtle/45'
                        : 'border-border-soft bg-input/60 hover:border-border'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-text">{ver.label}</span>
                      <StudioStatusBadge
                        compact
                        label={ver.isDefault ? 'Padrão · Aprovado' : 'Referência Positiva'}
                        tone={active ? 'active' : 'neutral'}
                      />
                    </div>
                    <p className="mt-1 text-[11px] leading-snug text-muted">{ver.description}</p>
                    <div className="mt-1.5 text-[10px] text-muted-2">
                      {ver.modelsTotalGib} GiB · Modelos públicos (sem HF_TOKEN obrigatório)
                    </div>
                  </button>
                )
              })}
            </div>

            <div className="mb-3">
              <label className="mb-1 block text-xs font-medium text-text">
                GPU preferencial (RunPod, opcional)
              </label>
              <select
                value={preferredGpuId}
                onChange={(e) => setPreferredGpuId(e.target.value)}
                className="h-9 w-full rounded-lg border border-border-soft bg-input px-3 text-xs text-text focus:border-accent"
              >
                <option value="">Automática (melhor GPU compatível disponível)</option>
                {(
                  selectedLtxVersion?.compatibleGpus ?? [
                    'NVIDIA RTX PRO 4500 Blackwell',
                    'NVIDIA RTX PRO 4500 Blackwell Server Edition',
                    'NVIDIA RTX 6000 Ada Generation',
                  ]
                ).map((gpu) => (
                  <option key={gpu} value={gpu}>
                    {gpu}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-border-soft bg-input/60 p-3 text-xs">
                <input
                  type="checkbox"
                  checked={useNetworkVolume}
                  onChange={(e) => setUseNetworkVolume(e.target.checked)}
                  className="mt-0.5 h-3.5 w-3.5 rounded accent-accent"
                />
                <span>
                  <span className="block font-medium text-text">Utilizar Network Volume persistente</span>
                  <span className="block text-[11px] text-muted">
                    Mantém checkpoints LTX-2.3 armazenados no RunPod para inicialização rápida ({formatLtxPresetShortLabel(lipsyncWorkflowPreset)}).
                  </span>
                </span>
              </label>
              <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-border-soft bg-input/60 p-3 text-xs">
                <input
                  type="checkbox"
                  checked={autoTemporaryPod}
                  onChange={(e) => setAutoTemporaryPod(e.target.checked)}
                  className="mt-0.5 h-3.5 w-3.5 rounded accent-accent"
                />
                <span>
                  <span className="block font-medium text-text">Gerenciamento automático de Pod temporário</span>
                  <span className="block text-[11px] text-muted">
                    Sobe GPU sob demanda após autorização e encerra automaticamente ao finalizar.
                  </span>
                </span>
              </label>
            </div>
          </div>
        </div>
      ) : null}

      {/* ETAPA D — Automação e resumo */}
      {step === 3 ? (
        <div className="space-y-4">
          <div>
            <div className="mb-2 flex items-center gap-2">
              <Sliders className="h-4 w-4 text-accent" />
              <h3 className="text-xs font-semibold text-text">Modo de automação</h3>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => setAutonomyLevel('concept_and_refs')}
                className={`rounded-xl border p-4 text-left transition-colors ${
                  autonomyLevel !== 'autonomous_bounded'
                    ? 'border-accent bg-accent-subtle/45'
                    : 'border-border-soft bg-input/60 hover:border-border'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-text">Modo Guiado</span>
                  <StudioStatusBadge compact label="Recomendado" tone="active" />
                </div>
                <p className="mt-1.5 text-[11px] leading-relaxed text-muted">
                  Você revisa e aprova o conceito criativo, as referências visuais e os marcos principais antes de avançar.
                </p>
              </button>

              <button
                type="button"
                onClick={() => setAutonomyLevel('autonomous_bounded')}
                className={`rounded-xl border p-4 text-left transition-colors ${
                  autonomyLevel === 'autonomous_bounded'
                    ? 'border-accent bg-accent-subtle/45'
                    : 'border-border-soft bg-input/60 hover:border-border'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-text">Modo Autônomo</span>
                  <StudioStatusBadge compact label="Contínuo" tone="info" />
                </div>
                <p className="mt-1.5 text-[11px] leading-relaxed text-muted">
                  A IA executa etapas continuamente com controle de qualidade multimodal, acionando você apenas em erros ou decisões críticas.
                </p>
              </button>
            </div>
          </div>

          {/* Resumo final */}
          <div className="rounded-xl border border-border-soft bg-elevated/45 p-4">
            <div className="mb-3 flex items-center gap-2 text-xs font-semibold text-text">
              <ShieldCheck className="h-4 w-4 text-accent" />
              Resumo da produção
            </div>
            <dl className="grid grid-cols-1 gap-x-6 gap-y-2.5 text-xs sm:grid-cols-2">
              <div>
                <dt className="text-[11px] text-muted">Música / Produção</dt>
                <dd className="font-medium text-text">{projectName || 'Projeto existente'}</dd>
              </div>
              <div>
                <dt className="text-[11px] text-muted">Artista</dt>
                <dd className="font-medium text-text">{selectedArtist?.name || 'Não vinculado'}</dd>
              </div>
              <div>
                <dt className="text-[11px] text-muted">Áudio master</dt>
                <dd className="truncate font-medium text-text">
                  {audioFilePath ? fileBasename(audioFilePath) : 'Será importado depois'}
                </dd>
              </div>
              <div>
                <dt className="text-[11px] text-muted">Direção artística</dt>
                <dd className="font-medium text-text">
                  {selectedPreset.label} ·{' '}
                  {EDITORIAL_FORMAT_OPTIONS.find((e) => e.id === editorialFormat)?.label}
                </dd>
              </div>
              <div>
                <dt className="text-[11px] text-muted">Modelo de imagem</dt>
                <dd className="font-medium text-text">{imageModel || 'Padrão da conta'}</dd>
              </div>
              <div>
                <dt className="text-[11px] text-muted">Vídeo B-roll / Performance</dt>
                <dd className="font-medium text-text">
                  {brollModel || 'Automático Veo'} · ComfyUI {formatLtxPresetFullLabel(lipsyncWorkflowPreset)}
                </dd>
              </div>
              <div>
                <dt className="text-[11px] text-muted">Distribuição de cenas</dt>
                <dd className="font-medium tabular-nums text-text">
                  {comfyScenePercent}% ComfyUI (LipSync + Banda) · {brollScenePercent}% B-roll (Flow/Veo)
                </dd>
              </div>
              <div>
                <dt className="text-[11px] text-muted">Proporção, qualidade e modalidade</dt>
                <dd className="font-medium text-text">
                  {aspectRatio} ·{' '}
                  {flowDownloadQuality === 'original' ? '720p Original' : flowDownloadQuality.toUpperCase()} ·{' '}
                  {flowModality === 'free_only'
                    ? 'Flow gratuito'
                    : flowModality === 'allow_paid'
                      ? 'Flow pago autorizado'
                      : 'Flow automático'}
                </dd>
              </div>
              <div>
                <dt className="text-[11px] text-muted">Automação</dt>
                <dd className="font-medium text-text">{translateAutonomyLevel(autonomyLevel)}</dd>
              </div>
            </dl>

            {hasPaidSelection ? (
              <div className="mt-3 flex items-start gap-2 rounded-lg border border-warning/35 bg-warning-subtle/60 px-3 py-2 text-[11px] text-warning">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>
                  A configuração atual inclui recursos pagos na conta Google Flow ou upscale. Nenhum crédito será consumido na criação do projeto — o consumo ocorre somente ao disparar gerações.
                </span>
              </div>
            ) : (
              <div className="mt-3 flex items-center gap-2 rounded-lg border border-border-soft bg-input/60 px-3 py-2 text-[11px] text-muted">
                <Music2 className="h-3.5 w-3.5 text-accent" />
                Criar a produção organiza as pastas e o projeto sem consumir créditos nem iniciar GPUs.
              </div>
            )}
          </div>

          <label className="flex cursor-pointer items-center gap-2.5 text-xs text-muted hover:text-text">
            <input
              type="checkbox"
              checked={saveAsDefault}
              onChange={(e) => setSaveAsDefault(e.target.checked)}
              className="h-3.5 w-3.5 rounded accent-accent"
            />
            <span>Salvar estas preferências de direção, provedores e automação como padrão para futuras produções</span>
          </label>
        </div>
      ) : null}
    </StudioModal>
  )
}
