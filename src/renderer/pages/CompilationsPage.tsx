import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Calendar,
  Check,
  Clapperboard,
  Copy,
  Disc3,
  Film,
  Image as ImageIcon,
  Images,
  Loader2,
  Music2,
  Plus,
  RefreshCw,
  Shuffle,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react'
import {
  COMPILATION_DEFAULT_MAX_OVERLAP,
  COMPILATION_DEFAULT_TRACK_COUNT,
  COMPILATION_MAX_TRACKS,
  COMPILATION_MIN_TRACKS,
  COMPILATION_VISUAL_PRESETS,
  checkCompilationThumbPair,
  formatCompilationTimestamp,
  type CompilationRecord,
  type CompilationSelectionPlan,
  type CompilationTrackItem,
  type CompilationVisualMode,
  type CompilationVisualPresetId,
  type CompilationWorkspace,
} from '@shared/compilations'
import { isReleaseArtActive, mobileTitleCut } from '@shared/releasePackage'
import type { ChannelVideoStatus } from '@shared/types'
import { PageShell } from '../components/PageShell'
import { AtlasAiSelect } from '../components/AtlasAiSelect'
import { Button } from '../components/Button'
import { useToast } from '../components/Toast'
import { useAtlasAiProviders } from '../hooks/useAtlasAiProviders'
import { useConfirm } from '../hooks/useConfirm'
import { getAtlasApi } from '../lib/api'
import { cn } from '../lib/utils'

type WorkspaceTab = 'tracks' | 'editor' | 'publication'

const STATUS_LABELS: Record<CompilationRecord['status'], string> = {
  draft: 'Rascunho',
  ready: 'No Editor',
  scheduled: 'Agendada',
  published: 'Publicada',
}

function formatDateBr(iso: string | null | undefined): string {
  if (!iso) return '—'
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso.trim())
  if (!match) return iso
  return `${match[3]}/${match[2]}/${match[1]}`
}

function formatDurationLabel(totalSec: number): string {
  const safe = Math.max(0, Math.round(totalSec))
  const hours = Math.floor(safe / 3600)
  const mins = Math.floor((safe % 3600) / 60)
  const secs = safe % 60
  if (hours > 0) return `${hours}h ${String(mins).padStart(2, '0')}min`
  return `${mins}min ${String(secs).padStart(2, '0')}s`
}

export function CompilationsPage() {
  const api = getAtlasApi()
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const { push, pushError } = useToast()
  const { ask, dialog: confirmDialog } = useConfirm()

  const requestedChannelId = params.get('canal')
  const [workspace, setWorkspace] = useState<CompilationWorkspace | null>(null)
  const [loading, setLoading] = useState(true)
  const [selectedId, setSelectedId] = useState<string | null>(params.get('id'))
  const [creatingMode, setCreatingMode] = useState(false)
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('tracks')

  // Estado do criador de nova coletânea
  const [draftCount, setDraftCount] = useState(COMPILATION_DEFAULT_TRACK_COUNT)
  const [draftMaxOverlap, setDraftMaxOverlap] = useState(COMPILATION_DEFAULT_MAX_OVERLAP)
  const [draftVisualMode, setDraftVisualMode] = useState<CompilationVisualMode>('single_image')
  const [draftVisualPreset, setDraftVisualPreset] = useState<CompilationVisualPresetId>('cinema_breathing')
  const [draftShowTrackTitles, setDraftShowTrackTitles] = useState(true)
  const [draftSeed, setDraftSeed] = useState(() => Date.now())
  const [draftExcludedIds, setDraftExcludedIds] = useState<string[]>([])
  const [draftPlan, setDraftPlan] = useState<CompilationSelectionPlan | null>(null)
  const [loadingPreview, setLoadingPreview] = useState(false)
  const [creating, setCreating] = useState(false)

  // Estado editável da coletânea ativa
  const [titleInput, setTitleInput] = useState('')
  const [descriptionInput, setDescriptionInput] = useState('')
  const [hashtagsInput, setHashtagsInput] = useState('')
  const [tagsInput, setTagsInput] = useState('')
  const [scheduleDateInput, setScheduleDateInput] = useState('')
  const [scheduleStatusInput, setScheduleStatusInput] = useState<ChannelVideoStatus>('agendando')
  const [useThumbAsBg, setUseThumbAsBg] = useState(true)
  const [addTrackId, setAddTrackId] = useState('')

  // Ações em andamento
  const [savingMeta, setSavingMeta] = useState(false)
  const [generatingTexts, setGeneratingTexts] = useState(false)
  const [generatingThumbs, setGeneratingThumbs] = useState(false)
  const [buildingEditor, setBuildingEditor] = useState(false)
  const [scheduling, setScheduling] = useState(false)
  const [applyingThumbId, setApplyingThumbId] = useState<string | null>(null)
  const initializedSelectionRef = useRef(false)
  const textsAi = useAtlasAiProviders({ scopeKey: 'compilations-texts' })
  const thumbsAi = useAtlasAiProviders({ scopeKey: 'compilations-thumbs', requireVision: true })

  const loadWorkspace = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true)
      try {
        const data = await api.compilations.getWorkspace(requestedChannelId)
        setWorkspace(data)
        if (!initializedSelectionRef.current) {
          initializedSelectionRef.current = true
          setDraftVisualMode(data.cadence.recommendedVisualMode)
          if (data.compilations.length > 0) {
            const urlId = params.get('id')
            const found = urlId ? data.compilations.find((c) => c.id === urlId) : data.compilations[0]
            setSelectedId(found?.id ?? data.compilations[0]!.id)
            setCreatingMode(false)
          } else {
            setSelectedId(null)
            setCreatingMode(true)
          }
        }
      } catch (error) {
        if (!silent) pushError(error, 'Não foi possível carregar as coletâneas.')
      } finally {
        if (!silent) setLoading(false)
      }
    },
    [api, params, pushError, requestedChannelId],
  )

  useEffect(() => {
    void loadWorkspace(false)
  }, [loadWorkspace])

  const selected = useMemo(
    () => workspace?.compilations.find((item) => item.id === selectedId) ?? null,
    [workspace, selectedId],
  )

  // Sincroniza campos editáveis quando muda a coletânea selecionada
  useEffect(() => {
    if (!selected) return
    setTitleInput(selected.selectedTitle || selected.name)
    setDescriptionInput(selected.description)
    setHashtagsInput(selected.hashtags)
    setTagsInput(selected.tags)
    setScheduleDateInput(selected.scheduledDate || workspace?.cadence.nextDueDate || '')
    setScheduleStatusInput(selected.status === 'published' ? 'publicado' : 'agendando')
  }, [selected?.id, selected?.updatedAt, workspace?.cadence.nextDueDate])

  // Polling discreto apenas quando houver thumbs da coletânea em fila/gerando no Flow
  const hasActiveFlowThumbs = Boolean(
    selected?.releaseState.thumbArts.some((art) => isReleaseArtActive(art.status)),
  )
  useEffect(() => {
    if (!hasActiveFlowThumbs) return
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void loadWorkspace(true)
      }
    }, 4000)
    return () => window.clearInterval(timer)
  }, [hasActiveFlowThumbs, loadWorkspace])

  // Atualiza prévia do sorteio no modo de criação
  useEffect(() => {
    if (!creatingMode || !workspace?.focusChannelId) return
    let cancelled = false
    setLoadingPreview(true)
    void api.compilations
      .previewSelection({
        channelId: workspace.focusChannelId,
        count: draftCount,
        maxOverlapWithPrevious: draftMaxOverlap,
        excludedTrackIds: draftExcludedIds,
        seed: draftSeed,
      })
      .then((plan) => {
        if (!cancelled) setDraftPlan(plan)
      })
      .catch((error) => {
        if (!cancelled) pushError(error, 'Não foi possível sortear as músicas.')
      })
      .finally(() => {
        if (!cancelled) setLoadingPreview(false)
      })
    return () => {
      cancelled = true
    }
  }, [api, creatingMode, workspace?.focusChannelId, draftCount, draftMaxOverlap, draftExcludedIds, draftSeed, pushError])

  function applyUpdatedCompilation(updated: CompilationRecord) {
    setWorkspace((prev) => {
      if (!prev) return prev
      const exists = prev.compilations.some((c) => c.id === updated.id)
      const compilations = exists
        ? prev.compilations.map((c) => (c.id === updated.id ? updated : c))
        : [updated, ...prev.compilations]
      return { ...prev, compilations }
    })
  }

  function openNewComposer() {
    setDraftVisualMode(workspace?.cadence.recommendedVisualMode ?? 'single_image')
    setDraftExcludedIds([])
    setDraftSeed(Date.now())
    setCreatingMode(true)
  }

  function selectCompilation(id: string) {
    setCreatingMode(false)
    setSelectedId(id)
    const nextParams = new URLSearchParams(params)
    nextParams.set('id', id)
    setParams(nextParams, { replace: true })
  }

  async function handleCreateCompilation() {
    if (!workspace?.focusChannelId || !draftPlan?.tracks.length || creating) return
    setCreating(true)
    try {
      const created = await api.compilations.create({
        channelId: workspace.focusChannelId,
        count: draftCount,
        maxOverlapWithPrevious: draftMaxOverlap,
        visualMode: draftVisualMode,
        visualPreset: draftVisualPreset,
        showTrackTitles: draftShowTrackTitles,
        tracks: draftPlan.tracks.map((t) => ({
          trackId: t.trackId,
          projectId: t.projectId,
          title: t.title,
          audioPath: t.audioPath,
          durationSec: t.durationSec,
          imagePath: t.imagePath,
        })),
        scheduledDate: workspace.cadence.nextDueDate,
      })
      setCreatingMode(false)
      setSelectedId(created.id)
      setActiveTab('tracks')
      await loadWorkspace(true)
      push('Coletânea criada com sequência inédita.', 'success')
    } catch (error) {
      pushError(error, 'Não foi possível criar a coletânea.')
    } finally {
      setCreating(false)
    }
  }

  async function savePatch(
    patch: Parameters<typeof api.compilations.update>[1],
    toastMessage?: string,
  ) {
    if (!selected) return
    setSavingMeta(true)
    try {
      const updated = await api.compilations.update(selected.id, patch)
      applyUpdatedCompilation(updated)
      if (toastMessage) push(toastMessage, 'success')
    } catch (error) {
      pushError(error, 'Não foi possível salvar a coletânea.')
    } finally {
      setSavingMeta(false)
    }
  }

  async function handleReshuffleActive() {
    if (!selected || !workspace?.focusChannelId) return
    try {
      const plan = await api.compilations.previewSelection({
        channelId: workspace.focusChannelId,
        count: Math.max(COMPILATION_MIN_TRACKS, Math.min(COMPILATION_MAX_TRACKS, selected.tracks.length || 7)),
        maxOverlapWithPrevious: COMPILATION_DEFAULT_MAX_OVERLAP,
        seed: Date.now(),
        excludeCompilationId: selected.id,
      })
      await savePatch(
        {
          tracks: plan.tracks.map((t) => ({
            trackId: t.trackId,
            projectId: t.projectId,
            title: t.title,
            audioPath: t.audioPath,
            durationSec: t.durationSec,
            imagePath: t.imagePath,
          })),
          rebuildDescriptionChapters: true,
        },
        'Nova sequência inédita aplicada e capítulos atualizados.',
      )
    } catch (error) {
      pushError(error, 'Não foi possível sortear nova sequência.')
    }
  }

  async function moveTrack(index: number, delta: -1 | 1) {
    if (!selected) return
    const nextIndex = index + delta
    if (nextIndex < 0 || nextIndex >= selected.tracks.length) return
    const reordered = [...selected.tracks]
    const [moved] = reordered.splice(index, 1)
    reordered.splice(nextIndex, 0, moved!)
    await savePatch({
      tracks: reordered.map(stripTrackForSave),
      rebuildDescriptionChapters: true,
    })
  }

  async function removeTrackAt(index: number) {
    if (!selected || selected.tracks.length <= 1) {
      push('A coletânea precisa manter ao menos uma música.', 'error')
      return
    }
    const next = selected.tracks.filter((_, idx) => idx !== index)
    await savePatch({
      tracks: next.map(stripTrackForSave),
      rebuildDescriptionChapters: true,
    })
  }

  async function addCandidateTrack() {
    if (!selected || !addTrackId || !workspace) return
    const candidate = workspace.candidates.find((c) => c.trackId === addTrackId)
    if (!candidate) return
    if (selected.tracks.some((t) => t.trackId === candidate.trackId)) {
      push('Esta música já está nesta coletânea.', 'error')
      return
    }
    const next = [
      ...selected.tracks.map(stripTrackForSave),
      {
        trackId: candidate.trackId,
        projectId: candidate.projectId,
        title: candidate.title,
        audioPath: candidate.audioPath,
        durationSec: candidate.durationSec,
        imagePath: candidate.defaultImagePath,
      },
    ]
    setAddTrackId('')
    await savePatch({ tracks: next, rebuildDescriptionChapters: true }, `"${candidate.title}" adicionada.`)
  }

  async function handlePickImage(target: 'thumb' | 'single_image' | 'track_image', trackId?: string) {
    if (!selected) return
    try {
      const updated = await api.compilations.pickImage({ id: selected.id, target, trackId })
      if (!updated) return
      applyUpdatedCompilation(updated)
      push('Imagem atualizada.', 'success')
    } catch (error) {
      pushError(error, 'Não foi possível importar a imagem.')
    }
  }

  async function handleGenerateTexts() {
    if (!selected || generatingTexts) return
    setGeneratingTexts(true)
    try {
      const updated = await api.compilations.generateTexts(
        textsAi.provider ? { id: selected.id, provider: textsAi.provider } : selected.id,
      )
      applyUpdatedCompilation(updated)
      push('Títulos, descrição com capítulos e tags gerados.', 'success')
    } catch (error) {
      pushError(error, 'Não foi possível gerar os textos com IA.')
    } finally {
      setGeneratingTexts(false)
    }
  }

  async function requestGenerateThumbs(retryArtId?: string) {
    if (!selected || generatingThumbs) return
    setGeneratingThumbs(true)
    try {
      const updated = await api.compilations.generateThumbs({
        id: selected.id,
        retryArtId,
        ...(thumbsAi.provider ? { provider: thumbsAi.provider } : {}),
        confirmedPaidRun: true,
        uploadConsent: true,
      })
      applyUpdatedCompilation(updated)
      push('Thumbnails enviadas para geração no Flow.', 'success')
    } catch (error) {
      pushError(error, 'Falha ao gerar thumbnails no Flow.')
    } finally {
      setGeneratingThumbs(false)
    }
  }

  async function handleApplyThumb(artId: string) {
    if (!selected || applyingThumbId) return
    setApplyingThumbId(artId)
    try {
      const updated = await api.compilations.applyThumb({
        id: selected.id,
        artId,
        alsoUseAsSingleImage: useThumbAsBg,
      })
      applyUpdatedCompilation(updated)
      push(
        useThumbAsBg
          ? 'Thumbnail principal e imagem de fundo do Editor definidas.'
          : 'Thumbnail principal definida (1280 × 720).',
        'success',
      )
    } catch (error) {
      pushError(error, 'Não foi possível aplicar esta thumbnail.')
    } finally {
      setApplyingThumbId(null)
    }
  }

  async function handleBuildAndOpenEditor(recreate = false) {
    if (!selected || buildingEditor) return
    if (recreate && selected.editorProjectExists) {
      ask({
        title: 'Criar nova montagem no Editor?',
        message:
          'O projeto anterior no Editor será mantido intacto e uma nova timeline atualizada será montada com a sequência e o estilo visual atuais desta coletânea.',
        confirmLabel: 'Remontar e abrir',
        onConfirm: async () => {
          await executeBuildEditor(true)
        },
      })
      return
    }
    await executeBuildEditor(recreate)
  }

  async function executeBuildEditor(recreate: boolean) {
    if (!selected) return
    setBuildingEditor(true)
    try {
      const result = await api.compilations.buildEditorProject({ id: selected.id, recreate })
      applyUpdatedCompilation(result.compilation)
      push('Timeline montada no Editor. Abrindo...', 'success')
      navigate(`/editor/${result.editorProjectId}`)
    } catch (error) {
      pushError(error, 'Não foi possível montar o projeto no Editor.')
    } finally {
      setBuildingEditor(false)
    }
  }

  async function handleScheduleInCalendar() {
    if (!selected || scheduling) return
    if (!scheduleDateInput) {
      push('Escolha a data de publicação no calendário.', 'error')
      return
    }
    setScheduling(true)
    try {
      const saved = await api.compilations.update(selected.id, {
        selectedTitle: titleInput.trim() || selected.name,
        name: titleInput.trim() || selected.name,
        description: descriptionInput,
        hashtags: hashtagsInput,
        tags: tagsInput,
      })
      applyUpdatedCompilation(saved)
      const scheduled = await api.compilations.scheduleInCalendar({
        id: selected.id,
        scheduledDate: scheduleDateInput,
        status: scheduleStatusInput,
      })
      applyUpdatedCompilation(scheduled)
      await loadWorkspace(true)
      push(`Coletânea agendada para ${formatDateBr(scheduleDateInput)} no calendário.`, 'success')
    } catch (error) {
      pushError(error, 'Não foi possível agendar no calendário.')
    } finally {
      setScheduling(false)
    }
  }

  function handleDeleteSelected() {
    if (!selected) return
    ask({
      title: 'Excluir coletânea do histórico?',
      message: `“${selected.selectedTitle || selected.name}” será removida do histórico de coletâneas. As músicas cadastradas e projetos no Editor não são apagados.`,
      confirmLabel: 'Excluir coletânea',
      tone: 'danger',
      onConfirm: async () => {
        try {
          await api.compilations.remove(selected.id)
          push('Coletânea removida.', 'success')
          const refreshed = await api.compilations.getWorkspace(requestedChannelId)
          setWorkspace(refreshed)
          if (refreshed.compilations.length > 0) {
            setSelectedId(refreshed.compilations[0]!.id)
            setCreatingMode(false)
          } else {
            setSelectedId(null)
            setCreatingMode(true)
          }
        } catch (error) {
          pushError(error, 'Não foi possível excluir a coletânea.')
        }
      },
    })
  }

  async function copyDescription() {
    try {
      await navigator.clipboard.writeText(descriptionInput)
      push('Descrição copiada para a área de transferência.', 'success')
    } catch {
      push('Não foi possível copiar a descrição.', 'error')
    }
  }

  const availableToAdd = useMemo(() => {
    if (!workspace || !selected) return []
    const inUse = new Set(selected.tracks.map((t) => t.trackId))
    return workspace.candidates.filter((c) => !inUse.has(c.trackId))
  }, [workspace, selected])

  const heroImageUrl = useMemo(() => {
    if (!selected) return null
    if (selected.visualMode === 'single_image') {
      return selected.singleImageUrl || selected.selectedThumbUrl || selected.tracks.find((t) => t.imageUrl)?.imageUrl || null
    }
    return selected.selectedThumbUrl || selected.tracks.find((t) => t.imageUrl)?.imageUrl || selected.singleImageUrl || null
  }, [selected])

  const titleMobileCut = useMemo(() => mobileTitleCut(titleInput), [titleInput])

  if (loading) {
    return (
      <PageShell>
        <div className="flex items-center gap-2 py-12 text-sm text-muted" role="status">
          <Loader2 className="h-4 w-4 animate-spin text-accent" aria-hidden="true" />
          Carregando coletâneas...
        </div>
      </PageShell>
    )
  }

  if (!workspace?.focusChannelId) {
    return (
      <PageShell>
        <div className="mx-auto max-w-2xl space-y-4 py-8">
          <Link to="/musica" className="inline-flex items-center gap-1.5 text-sm text-muted hover:text-text">
            <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Voltar aos projetos
          </Link>
          <div className="rounded-2xl border border-border-soft bg-card p-6">
            <h1 className="font-display text-xl font-bold text-text">Canal Daniel de Jesus não encontrado</h1>
            <p className="mt-2 text-sm text-muted">
              O módulo de coletâneas está focado no canal Daniel de Jesus. Cadastre o canal em Canais ou abra-o pela galeria de Projetos.
            </p>
            <div className="mt-4">
              <Button variant="secondary" onClick={() => navigate('/canais')}>
                Ir para Canais
              </Button>
            </div>
          </div>
        </div>
      </PageShell>
    )
  }

  const cadence = workspace.cadence
  const cadenceText = cadence.isDueNow
    ? cadence.lastCompilationDate
      ? `Quinzena vencida · sugerida para ${formatDateBr(cadence.nextDueDate)}`
      : `Pronta para a primeira coletânea · ${formatDateBr(cadence.nextDueDate)}`
    : `Próxima em ${cadence.daysUntilNext} ${cadence.daysUntilNext === 1 ? 'dia' : 'dias'} · ${formatDateBr(cadence.nextDueDate)}`

  return (
    <PageShell>
      <div className="relative isolate mx-auto max-w-[1440px] space-y-5">
        {/* Luz ambiente derivada da imagem ativa (DESIGN.md) */}
        {heroImageUrl && !creatingMode && (
          <div aria-hidden="true" className="pointer-events-none fixed inset-0 -z-10 overflow-hidden opacity-25">
            <img
              src={heroImageUrl}
              alt=""
              className="h-[52vh] w-full scale-110 object-cover blur-[90px] saturate-125"
            />
            <div className="absolute inset-0 bg-gradient-to-b from-bg/40 via-bg/85 to-bg" />
          </div>
        )}

        {/* Cabeçalho enxuto */}
        <header className="flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-0 space-y-1">
            <Link
              to={`/musica?cantor=${encodeURIComponent(workspace.focusChannelId)}`}
              className="inline-flex items-center gap-1.5 text-sm text-muted transition-colors hover:text-text"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              {workspace.focusChannelName}
            </Link>
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="font-display text-2xl font-bold tracking-[-0.02em] text-text">
                Coletâneas · {workspace.focusChannelName}
              </h1>
              <span
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium tabular-nums',
                  cadence.isDueNow
                    ? 'bg-warning-subtle text-warning'
                    : 'bg-elevated text-muted',
                )}
              >
                <Calendar className="h-3.5 w-3.5" aria-hidden="true" />
                {cadenceText}
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-elevated px-3 py-1 text-xs text-muted">
                {cadence.recommendedVisualMode === 'single_image' ? (
                  <ImageIcon className="h-3.5 w-3.5 text-info" aria-hidden="true" />
                ) : (
                  <Images className="h-3.5 w-3.5 text-info" aria-hidden="true" />
                )}
                Próximo visual: {cadence.recommendedVisualMode === 'single_image' ? 'Imagem única' : 'Imagem por música'}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              icon={<Calendar className="h-4 w-4" />}
              onClick={() => navigate(`/canais/${workspace.focusChannelId}`)}
            >
              Calendário
            </Button>
            <Button
              icon={<Plus className="h-4 w-4" />}
              disabled={workspace.candidates.length === 0}
              onClick={openNewComposer}
            >
              Nova coletânea
            </Button>
          </div>
        </header>

        {/* Grade assimétrica: trilho de histórico + bancada principal */}
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-[310px_minmax(0,1fr)]">
          {/* Trilho lateral: acervo + histórico de coletâneas */}
          <aside className="space-y-4">
            <section className="rounded-2xl border border-border-soft bg-card p-4">
              <div className="flex items-baseline justify-between gap-2 pb-3">
                <h2 className="font-display text-sm font-semibold text-text">Histórico quinzenal</h2>
                <span className="text-xs tabular-nums text-muted">
                  {workspace.compilations.length} {workspace.compilations.length === 1 ? 'vídeo' : 'vídeos'} · {workspace.candidates.length} músicas
                </span>
              </div>

              {workspace.compilations.length === 0 ? (
                <p className="py-4 text-sm text-muted">
                  Nenhuma coletânea criada ainda. Gere a primeira ao lado para iniciar a rotação sem repetições.
                </p>
              ) : (
                <ul className="divide-y divide-border-soft">
                  {workspace.compilations.map((item) => {
                    const active = !creatingMode && item.id === selected?.id
                    const thumb = item.selectedThumbUrl || item.singleImageUrl || item.tracks.find((t) => t.imageUrl)?.imageUrl
                    return (
                      <li key={item.id} className="py-2 first:pt-0 last:pb-0">
                        <button
                          type="button"
                          onClick={() => selectCompilation(item.id)}
                          className={cn(
                            'flex w-full items-center gap-3 rounded-xl p-2 text-left transition-colors',
                            active ? 'bg-elevated text-text' : 'hover:bg-hover/60',
                          )}
                        >
                          <div className="relative h-12 w-20 shrink-0 overflow-hidden rounded-lg bg-night">
                            {thumb ? (
                              <img src={thumb} alt="" className="h-full w-full object-cover" />
                            ) : (
                              <div className="flex h-full w-full items-center justify-center text-muted-2">
                                <Disc3 className="h-5 w-5" aria-hidden="true" />
                              </div>
                            )}
                          </div>
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-medium text-text">
                              {item.selectedTitle || item.name}
                            </p>
                            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs tabular-nums text-muted">
                              <span>{item.tracks.length} faixas</span>
                              <span>·</span>
                              <span>{formatDurationLabel(item.totalDurationSec)}</span>
                            </div>
                            <div className="mt-1 flex items-center gap-2 text-xs">
                              <span
                                className={cn(
                                  'font-medium',
                                  item.status === 'scheduled' || item.status === 'published'
                                    ? 'text-success'
                                    : item.status === 'ready'
                                      ? 'text-info'
                                      : 'text-muted-2',
                                )}
                              >
                                {STATUS_LABELS[item.status]}
                              </span>
                              <span className="text-muted-2">·</span>
                              <span className="text-muted-2">
                                {item.visualMode === 'single_image' ? 'Imagem única' : 'Por música'}
                              </span>
                            </div>
                          </div>
                        </button>
                      </li>
                    )
                  })}
                </ul>
              )}
            </section>
          </aside>

          {/* Bancada principal */}
          <section className="min-w-0 space-y-5">
            {creatingMode ? (
              <div className="rounded-2xl border border-border-soft bg-card p-6 space-y-6">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <h2 className="font-display text-xl font-bold text-text">Montar nova coletânea quinzenal</h2>
                    <p className="mt-1 text-sm text-muted">
                      O sorteio evita repetir músicas no mesmo vídeo, bloqueia sequências e pares já usados e limita o reaproveitamento.
                    </p>
                  </div>
                  {workspace.compilations.length > 0 && (
                    <Button variant="ghost" onClick={() => setCreatingMode(false)}>
                      Cancelar
                    </Button>
                  )}
                </div>

                {workspace.candidates.length === 0 ? (
                  <div className="flex flex-col items-center gap-3 py-10 text-center">
                    <Music2 className="h-8 w-8 text-muted-2" aria-hidden="true" />
                    <p className="text-sm font-medium text-text">Nenhuma música com áudio cadastrada para {workspace.focusChannelName}.</p>
                    <p className="max-w-md text-sm text-muted">
                      Importe músicas em Projetos → {workspace.focusChannelName} e elas aparecerão aqui automaticamente para o sorteio.
                    </p>
                  </div>
                ) : (
                  <>
                    {/* Controles do sorteio */}
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                      <div className="space-y-1.5">
                        <label htmlFor="comp-count" className="block text-sm font-medium text-text">
                          Quantidade de músicas <span className="tabular-nums text-accent">{draftCount}</span>
                        </label>
                        <input
                          id="comp-count"
                          type="range"
                          min={COMPILATION_MIN_TRACKS}
                          max={COMPILATION_MAX_TRACKS}
                          value={draftCount}
                          onChange={(e) => setDraftCount(Number(e.target.value))}
                          className="w-full accent-accent"
                        />
                        <div className="flex justify-between text-xs tabular-nums text-muted-2">
                          <span>5 músicas</span>
                          <span>10 músicas</span>
                        </div>
                      </div>

                      <div className="space-y-1.5">
                        <span className="block text-sm font-medium text-text">Reaproveitamento máx. da anterior</span>
                        <div className="flex gap-2">
                          {[0, 1, 2].map((limit) => (
                            <button
                              key={limit}
                              type="button"
                              onClick={() => setDraftMaxOverlap(limit)}
                              className={cn(
                                'flex-1 rounded-lg px-3 py-2 text-sm font-medium tabular-nums transition-colors',
                                draftMaxOverlap === limit
                                  ? 'bg-accent text-on-accent'
                                  : 'bg-elevated text-muted hover:bg-hover hover:text-text',
                              )}
                            >
                              {limit === 0 ? 'Zero' : `Até ${limit}`}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="space-y-1.5">
                        <span className="block text-sm font-medium text-text">Estilo visual (alternância sugerida)</span>
                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={() => setDraftVisualMode('single_image')}
                            className={cn(
                              'flex-1 rounded-lg px-3 py-2 text-sm font-medium transition-colors',
                              draftVisualMode === 'single_image'
                                ? 'bg-accent text-on-accent'
                                : 'bg-elevated text-muted hover:bg-hover hover:text-text',
                            )}
                          >
                            Imagem única
                          </button>
                          <button
                            type="button"
                            onClick={() => setDraftVisualMode('per_track_image')}
                            className={cn(
                              'flex-1 rounded-lg px-3 py-2 text-sm font-medium transition-colors',
                              draftVisualMode === 'per_track_image'
                                ? 'bg-accent text-on-accent'
                                : 'bg-elevated text-muted hover:bg-hover hover:text-text',
                            )}
                          >
                            Por música
                          </button>
                        </div>
                      </div>
                    </div>

                    {/* Preset de animação/filtro + letreiro */}
                    <div className="flex flex-wrap items-center justify-between gap-4 border-t border-border-soft pt-4">
                      <div className="flex flex-wrap items-center gap-2">
                        {COMPILATION_VISUAL_PRESETS.map((preset) => (
                          <button
                            key={preset.id}
                            type="button"
                            onClick={() => setDraftVisualPreset(preset.id)}
                            className={cn(
                              'rounded-lg px-3 py-1.5 text-xs font-medium transition-colors',
                              draftVisualPreset === preset.id
                                ? 'bg-elevated text-text ring-1 ring-accent'
                                : 'bg-input text-muted hover:bg-hover hover:text-text',
                            )}
                          >
                            {preset.label}
                          </button>
                        ))}
                      </div>
                      <label className="inline-flex cursor-pointer items-center gap-2 text-sm text-muted hover:text-text">
                        <input
                          type="checkbox"
                          checked={draftShowTrackTitles}
                          onChange={(e) => setDraftShowTrackTitles(e.target.checked)}
                          className="h-4 w-4 accent-accent"
                        />
                        Mostrar nome da música na tela
                      </label>
                    </div>

                    {/* Diagnóstico e prévia da sequência sorteada */}
                    <div className="space-y-3 border-t border-border-soft pt-4">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex flex-wrap items-center gap-3 text-sm tabular-nums">
                          {draftPlan && (
                            <>
                              <span className="font-semibold text-text">
                                {draftPlan.tracks.length} músicas · {formatDurationLabel(draftPlan.totalDurationSec)}
                              </span>
                              <span className="text-success">{draftPlan.diagnostics.freshCount} inéditas</span>
                              <span className="text-muted">
                                {draftPlan.diagnostics.reusedFromPreviousCount} da anterior
                              </span>
                              <span className="text-muted">
                                {draftPlan.diagnostics.repeatedPairsCount} pares repetidos
                              </span>
                            </>
                          )}
                        </div>
                        <div className="flex items-center gap-2">
                          {draftExcludedIds.length > 0 && (
                            <Button variant="ghost" onClick={() => setDraftExcludedIds([])}>
                              Restaurar excluídas ({draftExcludedIds.length})
                            </Button>
                          )}
                          <Button
                            variant="secondary"
                            icon={<Shuffle className="h-4 w-4" />}
                            disabled={loadingPreview}
                            onClick={() => setDraftSeed((prev) => prev + 1)}
                          >
                            Sortear outra sequência
                          </Button>
                        </div>
                      </div>

                      {draftPlan?.diagnostics.warnings.map((warning) => (
                        <p key={warning} className="rounded-xl bg-warning-subtle px-3.5 py-2 text-xs text-warning">
                          {warning}
                        </p>
                      ))}

                      {loadingPreview ? (
                        <div className="flex items-center gap-2 py-6 text-sm text-muted">
                          <Loader2 className="h-4 w-4 animate-spin text-accent" aria-hidden="true" />
                          Calculando sequência sem repetições...
                        </div>
                      ) : draftPlan ? (
                        <ol className="divide-y divide-border-soft">
                          {draftPlan.tracks.map((track, idx) => {
                            const cand = workspace.candidates.find((c) => c.trackId === track.trackId)
                            return (
                              <li key={track.trackId} className="flex items-center gap-3 py-2.5">
                                <span className="w-14 shrink-0 text-xs font-medium tabular-nums text-muted-2">
                                  {formatCompilationTimestamp(track.startSec, draftPlan.totalDurationSec >= 3600)}
                                </span>
                                <span className="w-6 shrink-0 text-xs tabular-nums text-muted-2">
                                  {String(idx + 1).padStart(2, '0')}
                                </span>
                                {track.imageUrl && (
                                  <img
                                    src={track.imageUrl}
                                    alt=""
                                    className="h-8 w-14 shrink-0 rounded object-cover"
                                  />
                                )}
                                <div className="min-w-0 flex-1">
                                  <p className="truncate text-sm font-medium text-text">{track.title}</p>
                                  <p className="text-xs text-muted">
                                    {cand?.usageCount === 0
                                      ? 'Inédita em coletâneas'
                                      : cand?.usedInPrevious
                                        ? `Entrou na anterior (${cand.usageCount}× no total)`
                                        : `Usada ${cand?.usageCount ?? 0}× em coletâneas antigas`}
                                  </p>
                                </div>
                                <span className="text-xs tabular-nums text-muted">
                                  {formatCompilationTimestamp(track.durationSec)}
                                </span>
                                <button
                                  type="button"
                                  title="Trocar esta música"
                                  onClick={() => setDraftExcludedIds((prev) => [...prev, track.trackId])}
                                  className="rounded-lg px-2 py-1 text-xs text-muted transition-colors hover:bg-hover hover:text-text"
                                >
                                  Trocar
                                </button>
                              </li>
                            )
                          })}
                        </ol>
                      ) : null}
                    </div>

                    <div className="flex justify-end gap-2 border-t border-border-soft pt-4">
                      <Button
                        icon={<Check className="h-4 w-4" />}
                        disabled={creating || !draftPlan?.tracks.length}
                        onClick={() => void handleCreateCompilation()}
                      >
                        {creating ? 'Criando coletânea...' : 'Criar coletânea e configurar'}
                      </Button>
                    </div>
                  </>
                )}
              </div>
            ) : selected ? (
              <>
                {/* Palco visual 16:9 + barra de ações */}
                <div className="overflow-hidden rounded-2xl border border-border-soft bg-card">
                  <div className="grid grid-cols-1 gap-0 md:grid-cols-[360px_minmax(0,1fr)]">
                    <div className="relative aspect-video w-full bg-night md:aspect-auto md:min-h-[210px]">
                      {heroImageUrl ? (
                        <img
                          src={heroImageUrl}
                          alt={selected.selectedTitle || selected.name}
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <div className="flex h-full min-h-[200px] w-full flex-col items-center justify-center gap-2 text-muted-2">
                          <Film className="h-8 w-8" aria-hidden="true" />
                          <span className="text-xs">Sem imagem definida ainda</span>
                        </div>
                      )}
                      <div className="absolute bottom-2.5 left-2.5 flex items-center gap-1.5 rounded-full bg-night/85 px-2.5 py-1 text-xs font-medium tabular-nums text-text">
                        <span>{selected.tracks.length} músicas</span>
                        <span>·</span>
                        <span>{formatDurationLabel(selected.totalDurationSec)}</span>
                      </div>
                    </div>

                    <div className="flex flex-col justify-between gap-4 p-5">
                      <div className="space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs font-medium text-muted">
                            {STATUS_LABELS[selected.status]} ·{' '}
                            {selected.visualMode === 'single_image' ? 'Imagem única fixa' : 'Uma imagem por música'}
                            {selected.scheduledDate ? ` · Agenda ${formatDateBr(selected.scheduledDate)}` : ''}
                          </span>
                          <button
                            type="button"
                            onClick={handleDeleteSelected}
                            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs text-muted transition-colors hover:bg-danger/12 hover:text-danger"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            Excluir
                          </button>
                        </div>
                        <h2 className="font-display text-lg font-bold leading-snug text-text">
                          {selected.selectedTitle || selected.name}
                        </h2>
                        <p className="line-clamp-2 text-sm text-muted">
                          {selected.tracks.map((t) => t.title).join(' · ')}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <Button
                          icon={buildingEditor ? <Loader2 className="h-4 w-4 animate-spin" /> : <Clapperboard className="h-4 w-4" />}
                          disabled={buildingEditor}
                          onClick={() => void handleBuildAndOpenEditor(false)}
                        >
                          {selected.editorProjectExists ? 'Abrir no Editor' : 'Montar e abrir no Editor'}
                        </Button>
                        {selected.editorProjectExists && (
                          <Button
                            variant="secondary"
                            icon={<RefreshCw className="h-4 w-4" />}
                            disabled={buildingEditor}
                            onClick={() => void handleBuildAndOpenEditor(true)}
                          >
                            Remontar timeline
                          </Button>
                        )}
                        <Button
                          variant="secondary"
                          icon={generatingTexts ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                          disabled={generatingTexts}
                          onClick={() => {
                            setActiveTab('publication')
                            void handleGenerateTexts()
                          }}
                        >
                          {generatingTexts ? 'Gerando textos...' : 'Gerar título e descrição'}
                        </Button>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Abas de trabalho */}
                <div className="flex items-center gap-1 border-b border-border-soft" role="tablist">
                  {(
                    [
                      ['tracks', 'Faixas e sequência'],
                      ['editor', 'Editor e visual'],
                      ['publication', 'Título, descrição e thumb'],
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      role="tab"
                      aria-selected={activeTab === id}
                      onClick={() => setActiveTab(id)}
                      className={cn(
                        'relative px-4 py-2.5 text-sm font-medium transition-colors',
                        activeTab === id ? 'text-text' : 'text-muted hover:text-text',
                      )}
                    >
                      {label}
                      {activeTab === id && (
                        <span className="absolute inset-x-2 bottom-0 h-0.5 rounded-full bg-accent" />
                      )}
                    </button>
                  ))}
                </div>

                {/* ABA 1: FAIXAS E SEQUÊNCIA */}
                {activeTab === 'tracks' && (
                  <div className="rounded-2xl border border-border-soft bg-card p-5 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <select
                          aria-label="Adicionar música do acervo"
                          value={addTrackId}
                          onChange={(e) => setAddTrackId(e.target.value)}
                          className="h-9 rounded-lg border border-border bg-input px-3 text-sm text-text focus:border-accent/60 focus:outline-none"
                        >
                          <option value="">Adicionar música do acervo...</option>
                          {availableToAdd.map((cand) => (
                            <option key={cand.trackId} value={cand.trackId}>
                              {cand.title} ({cand.usageCount === 0 ? 'inédita' : `${cand.usageCount}×`})
                            </option>
                          ))}
                        </select>
                        <Button variant="secondary" disabled={!addTrackId || savingMeta} onClick={() => void addCandidateTrack()}>
                          Adicionar
                        </Button>
                      </div>
                      <Button
                        variant="secondary"
                        icon={<Shuffle className="h-4 w-4" />}
                        disabled={savingMeta}
                        onClick={() => void handleReshuffleActive()}
                      >
                        Sortear nova sequência
                      </Button>
                    </div>

                    <ol className="divide-y divide-border-soft">
                      {selected.tracks.map((track, idx) => (
                        <li key={track.trackId} className="flex flex-wrap items-center gap-3 py-3">
                          <span className="w-14 shrink-0 text-xs font-medium tabular-nums text-accent">
                            {formatCompilationTimestamp(track.startSec, selected.totalDurationSec >= 3600)}
                          </span>
                          <span className="w-6 shrink-0 text-xs tabular-nums text-muted-2">
                            {String(idx + 1).padStart(2, '0')}
                          </span>
                          {selected.visualMode === 'per_track_image' && (
                            <button
                              type="button"
                              title="Trocar imagem desta música"
                              onClick={() => void handlePickImage('track_image', track.trackId)}
                              className="group relative h-10 w-16 shrink-0 overflow-hidden rounded-lg bg-night ring-1 ring-border-soft hover:ring-accent"
                            >
                              {track.imageUrl ? (
                                <img src={track.imageUrl} alt="" className="h-full w-full object-cover" />
                              ) : (
                                <div className="flex h-full w-full items-center justify-center text-muted-2">
                                  <Upload className="h-4 w-4" aria-hidden="true" />
                                </div>
                              )}
                            </button>
                          )}
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-medium text-text">{track.title}</p>
                            <p className="text-xs tabular-nums text-muted">
                              Duração {formatCompilationTimestamp(track.durationSec)}
                              {selected.visualMode === 'per_track_image' && !track.imageUrl ? ' · Sem imagem própria (usará a imagem padrão)' : ''}
                            </p>
                          </div>
                          <div className="flex items-center gap-1">
                            {selected.visualMode === 'per_track_image' && (
                              <Button
                                variant="ghost"
                                icon={<ImageIcon className="h-3.5 w-3.5" />}
                                onClick={() => void handlePickImage('track_image', track.trackId)}
                              >
                                Imagem
                              </Button>
                            )}
                            <button
                              type="button"
                              aria-label="Subir música"
                              disabled={idx === 0 || savingMeta}
                              onClick={() => void moveTrack(idx, -1)}
                              className="rounded-lg p-1.5 text-muted hover:bg-hover hover:text-text disabled:opacity-35"
                            >
                              <ArrowUp className="h-4 w-4" />
                            </button>
                            <button
                              type="button"
                              aria-label="Descer música"
                              disabled={idx === selected.tracks.length - 1 || savingMeta}
                              onClick={() => void moveTrack(idx, 1)}
                              className="rounded-lg p-1.5 text-muted hover:bg-hover hover:text-text disabled:opacity-35"
                            >
                              <ArrowDown className="h-4 w-4" />
                            </button>
                            <button
                              type="button"
                              aria-label="Remover música"
                              disabled={savingMeta}
                              onClick={() => void removeTrackAt(idx)}
                              className="rounded-lg p-1.5 text-muted hover:bg-danger/12 hover:text-danger disabled:opacity-35"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </div>
                        </li>
                      ))}
                    </ol>
                  </div>
                )}

                {/* ABA 2: EDITOR E VISUAL */}
                {activeTab === 'editor' && (
                  <div className="rounded-2xl border border-border-soft bg-card p-6 space-y-6">
                    <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
                      <div className="space-y-3">
                        <h3 className="font-display text-base font-semibold text-text">Modo visual</h3>
                        <div className="grid grid-cols-2 gap-2.5">
                          <button
                            type="button"
                            onClick={() => void savePatch({ visualMode: 'single_image' }, 'Modo alterado para imagem única.')}
                            className={cn(
                              'flex flex-col items-start gap-1 rounded-xl p-3.5 text-left transition-colors',
                              selected.visualMode === 'single_image'
                                ? 'bg-elevated text-text ring-1 ring-accent'
                                : 'bg-input text-muted hover:bg-hover hover:text-text',
                            )}
                          >
                            <ImageIcon className="h-4 w-4 text-accent" aria-hidden="true" />
                            <span className="text-sm font-semibold">Imagem única</span>
                            <span className="text-xs text-muted">Uma arte fixa no vídeo inteiro com movimento e filtro.</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => void savePatch({ visualMode: 'per_track_image' }, 'Modo alterado para uma imagem por música.')}
                            className={cn(
                              'flex flex-col items-start gap-1 rounded-xl p-3.5 text-left transition-colors',
                              selected.visualMode === 'per_track_image'
                                ? 'bg-elevated text-text ring-1 ring-accent'
                                : 'bg-input text-muted hover:bg-hover hover:text-text',
                            )}
                          >
                            <Images className="h-4 w-4 text-accent" aria-hidden="true" />
                            <span className="text-sm font-semibold">Imagem por música</span>
                            <span className="text-xs text-muted">Troca a arte a cada faixa com transição suave.</span>
                          </button>
                        </div>

                        <div className="space-y-2 pt-2">
                          <label className="block text-sm font-medium text-text">Animação e filtro aplicados no Editor</label>
                          <div className="grid grid-cols-1 gap-2">
                            {COMPILATION_VISUAL_PRESETS.map((preset) => (
                              <button
                                key={preset.id}
                                type="button"
                                onClick={() => void savePatch({ visualPreset: preset.id }, `Estilo "${preset.label}" selecionado.`)}
                                className={cn(
                                  'flex flex-col items-start rounded-xl px-3.5 py-2.5 text-left transition-colors',
                                  selected.visualPreset === preset.id
                                    ? 'bg-elevated text-text ring-1 ring-accent'
                                    : 'bg-input text-muted hover:bg-hover hover:text-text',
                                )}
                              >
                                <span className="text-sm font-medium">{preset.label}</span>
                                <span className="text-xs text-muted">{preset.description}</span>
                              </button>
                            ))}
                          </div>
                        </div>
                      </div>

                      <div className="space-y-4">
                        <h3 className="font-display text-base font-semibold text-text">
                          {selected.visualMode === 'single_image' ? 'Imagem fixa de fundo' : 'Imagem padrão (fallback)'}
                        </h3>
                        <div className="overflow-hidden rounded-xl bg-night aspect-video">
                          {selected.singleImageUrl ? (
                            <img src={selected.singleImageUrl} alt="" className="h-full w-full object-cover" />
                          ) : (
                            <div className="flex h-full w-full items-center justify-center text-sm text-muted-2">
                              Nenhuma imagem selecionada
                            </div>
                          )}
                        </div>
                        <div className="flex flex-wrap gap-2">
                          <Button
                            variant="secondary"
                            icon={<Upload className="h-4 w-4" />}
                            onClick={() => void handlePickImage('single_image')}
                          >
                            Importar imagem do PC
                          </Button>
                          {selected.selectedThumbPath && (
                            <Button
                              variant="ghost"
                              onClick={() =>
                                void savePatch({ singleImagePath: selected.selectedThumbPath }, 'Thumbnail definida como fundo.')
                              }
                            >
                              Usar thumbnail como fundo
                            </Button>
                          )}
                        </div>

                        <div className="grid grid-cols-2 gap-3 border-t border-border-soft pt-4">
                          <label className="space-y-1 text-sm">
                            <span className="text-muted">Pausa entre músicas (s)</span>
                            <input
                              type="number"
                              min={0}
                              max={6}
                              step={0.2}
                              value={selected.trackGapSec}
                              onChange={(e) =>
                                void savePatch({ trackGapSec: Number(e.target.value) || 0, rebuildDescriptionChapters: true })
                              }
                              className="h-9 w-full rounded-lg border border-border bg-input px-3 text-sm tabular-nums text-text focus:border-accent/60 focus:outline-none"
                            />
                          </label>
                          <label className="space-y-1 text-sm">
                            <span className="text-muted">Fade entrada/saída (s)</span>
                            <input
                              type="number"
                              min={0}
                              max={4}
                              step={0.1}
                              value={selected.fadeSec}
                              onChange={(e) => void savePatch({ fadeSec: Number(e.target.value) || 0 })}
                              className="h-9 w-full rounded-lg border border-border bg-input px-3 text-sm tabular-nums text-text focus:border-accent/60 focus:outline-none"
                            />
                          </label>
                        </div>

                        <label className="inline-flex cursor-pointer items-center gap-2 text-sm text-text">
                          <input
                            type="checkbox"
                            checked={selected.showTrackTitles}
                            onChange={(e) => void savePatch({ showTrackTitles: e.target.checked })}
                            className="h-4 w-4 accent-accent"
                          />
                          Adicionar letreiro com o nome da música no início de cada faixa
                        </label>
                      </div>
                    </div>
                  </div>
                )}

                {/* ABA 3: PUBLICAÇÃO (TÍTULO, DESCRIÇÃO, THUMB E CALENDÁRIO) */}
                {activeTab === 'publication' && (
                  <div className="space-y-5">
                    {/* Títulos e Descrição */}
                    <div className="rounded-2xl border border-border-soft bg-card p-6 space-y-5">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <h3 className="font-display text-base font-semibold text-text">Título e descrição</h3>
                        <div className="flex flex-wrap items-center gap-2">
                          <AtlasAiSelect
                            providers={textsAi.providers}
                            value={textsAi.provider}
                            loading={textsAi.loading}
                            disabled={generatingTexts}
                            onChange={textsAi.setProvider}
                            ariaLabel="Escolher IA para título e descrição da coletânea"
                          />
                          <Button
                            variant="secondary"
                            icon={generatingTexts ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                            disabled={generatingTexts}
                            onClick={() => void handleGenerateTexts()}
                          >
                            {generatingTexts ? 'Gerando...' : 'Gerar com IA'}
                          </Button>
                          <Button
                            variant="ghost"
                            icon={<RefreshCw className="h-4 w-4" />}
                            disabled={savingMeta}
                            onClick={() => void savePatch({ rebuildDescriptionChapters: true }, 'Capítulos 00:00 atualizados.')}
                          >
                            Atualizar capítulos
                          </Button>
                          <Button variant="ghost" icon={<Copy className="h-4 w-4" />} onClick={() => void copyDescription()}>
                            Copiar descrição
                          </Button>
                        </div>
                      </div>

                      {selected.releaseState.titles.length > 0 && (
                        <div className="space-y-2">
                          <p className="text-xs font-medium text-muted">Sugestões sem repetir títulos recentes do canal:</p>
                          <div className="divide-y divide-border-soft rounded-xl bg-input/70 px-3">
                            {selected.releaseState.titles.map((option) => {
                              const picked = titleInput.trim() === option.title.trim()
                              return (
                                <button
                                  key={option.title}
                                  type="button"
                                  onClick={() => setTitleInput(option.title)}
                                  className="flex w-full items-start justify-between gap-3 py-2.5 text-left transition-colors hover:text-text"
                                >
                                  <div className="min-w-0">
                                    <p className={cn('text-sm font-medium', picked ? 'text-accent' : 'text-text')}>
                                      {option.title}
                                    </p>
                                    <p className="mt-0.5 text-xs text-muted">
                                      {option.angle}{option.reason ? ` · ${option.reason}` : ''}
                                    </p>
                                  </div>
                                  {picked && <Check className="mt-0.5 h-4 w-4 shrink-0 text-accent" aria-hidden="true" />}
                                </button>
                              )
                            })}
                          </div>
                        </div>
                      )}

                      <div className="space-y-1.5">
                        <label htmlFor="comp-title" className="block text-sm font-medium text-text">
                          Título escolhido
                        </label>
                        <input
                          id="comp-title"
                          value={titleInput}
                          onChange={(e) => setTitleInput(e.target.value)}
                          placeholder="Título da coletânea no YouTube"
                          className="h-10 w-full rounded-xl border border-border bg-input px-3.5 text-sm text-text focus:border-accent/60 focus:outline-none"
                        />
                        {titleMobileCut && (
                          <p className="text-xs text-muted">
                            No celular aparece primeiro: <span className="text-text">“{titleMobileCut}…”</span>
                          </p>
                        )}
                      </div>

                      <div className="space-y-1.5">
                        <label htmlFor="comp-desc" className="block text-sm font-medium text-text">
                          Descrição (com timestamps 00:00 e links do cantor)
                        </label>
                        <textarea
                          id="comp-desc"
                          rows={10}
                          value={descriptionInput}
                          onChange={(e) => setDescriptionInput(e.target.value)}
                          className="w-full rounded-xl border border-border bg-input p-3.5 text-sm leading-relaxed text-text focus:border-accent/60 focus:outline-none"
                        />
                      </div>

                      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                        <label className="space-y-1 text-sm">
                          <span className="font-medium text-text">Hashtags</span>
                          <input
                            value={hashtagsInput}
                            onChange={(e) => setHashtagsInput(e.target.value)}
                            className="h-9 w-full rounded-lg border border-border bg-input px-3 text-sm text-text focus:border-accent/60 focus:outline-none"
                          />
                        </label>
                        <label className="space-y-1 text-sm">
                          <span className="font-medium text-text">Tags do YouTube</span>
                          <input
                            value={tagsInput}
                            onChange={(e) => setTagsInput(e.target.value)}
                            className="h-9 w-full rounded-lg border border-border bg-input px-3 text-sm text-text focus:border-accent/60 focus:outline-none"
                          />
                        </label>
                      </div>

                      <div className="flex justify-end">
                        <Button
                          variant="secondary"
                          disabled={savingMeta}
                          onClick={() =>
                            void savePatch(
                              {
                                selectedTitle: titleInput.trim() || selected.name,
                                name: titleInput.trim() || selected.name,
                                description: descriptionInput,
                                hashtags: hashtagsInput,
                                tags: tagsInput,
                              },
                              'Título e descrição salvos.',
                            )
                          }
                        >
                          {savingMeta ? 'Salvando...' : 'Salvar textos'}
                        </Button>
                      </div>
                    </div>

                    {/* Thumbnail 16:9 */}
                    <div className="rounded-2xl border border-border-soft bg-card p-6 space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div>
                          <h3 className="font-display text-base font-semibold text-text">Thumbnail 16:9</h3>
                          <p className="text-xs text-muted">
                            Usa as referências oficiais do cantor no Google Flow sem repetir thumbnails recentes do canal.
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <AtlasAiSelect
                            providers={thumbsAi.providers}
                            value={thumbsAi.provider}
                            loading={thumbsAi.loading}
                            disabled={generatingThumbs}
                            requireVision
                            onChange={thumbsAi.setProvider}
                            ariaLabel="Escolher IA para dirigir thumbs da coletânea"
                          />
                          <Button
                            variant="secondary"
                            icon={<Upload className="h-4 w-4" />}
                            onClick={() => void handlePickImage('thumb')}
                          >
                            Importar do PC
                          </Button>
                          <Button
                            icon={generatingThumbs ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                            disabled={generatingThumbs || !workspace.hasArtistReferences}
                            onClick={() => void requestGenerateThumbs()}
                          >
                            {generatingThumbs ? 'Enviando ao Flow...' : 'Gerar 3 thumbs no Flow'}
                          </Button>
                        </div>
                      </div>

                      <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-muted">
                        <input
                          type="checkbox"
                          checked={useThumbAsBg}
                          onChange={(e) => setUseThumbAsBg(e.target.checked)}
                          className="h-3.5 w-3.5 accent-accent"
                        />
                        Ao escolher uma thumb, usar também como imagem fixa de fundo no Editor
                      </label>

                      {selected.releaseState.thumbArts.length > 0 && (
                        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                          {selected.releaseState.thumbArts.map((art) => {
                            const pairCheck = checkCompilationThumbPair(titleInput || selected.name, art.lettering)
                            return (
                              <div key={art.id} className="space-y-2 rounded-xl bg-elevated/60 p-3">
                                <div className="relative aspect-video overflow-hidden rounded-lg bg-night">
                                  {art.previewUrl ? (
                                    <img src={art.previewUrl} alt={art.concept} className="h-full w-full object-cover" />
                                  ) : (
                                    <div className="flex h-full w-full flex-col items-center justify-center gap-1.5 px-3 text-center text-xs text-muted">
                                      {isReleaseArtActive(art.status) && (
                                        <Loader2 className="h-4 w-4 animate-spin text-accent" aria-hidden="true" />
                                      )}
                                      <span>
                                        {art.status === 'held'
                                          ? 'Retida para conferência'
                                          : art.status === 'queued' || art.status === 'running'
                                            ? 'Gerando no Flow...'
                                            : art.status === 'uncertain'
                                              ? 'Sem confirmação no Flow'
                                              : 'Falhou ao gerar'}
                                      </span>
                                    </div>
                                  )}
                                </div>
                                <p className="text-xs font-semibold text-text">
                                  Letreiro: {art.lettering || 'Sem letreiro'}
                                </p>
                                <p className="line-clamp-2 text-xs text-muted">{art.concept}</p>
                                {pairCheck.warnings.map((w) => (
                                  <p key={w} className="text-xs text-warning">
                                    {w}
                                  </p>
                                ))}
                                {art.error && <p className="text-xs text-danger">{art.error}</p>}
                                <div className="flex items-center gap-2 pt-1">
                                  {art.status === 'ready' && art.previewUrl && (
                                    <Button
                                      variant="primary"
                                      disabled={applyingThumbId === art.id}
                                      onClick={() => void handleApplyThumb(art.id)}
                                    >
                                      {applyingThumbId === art.id ? 'Aplicando...' : 'Usar como principal'}
                                    </Button>
                                  )}
                                  {(art.status === 'held' || art.status === 'failed') && (
                                    <Button
                                      variant="secondary"
                                      disabled={generatingThumbs}
                                      onClick={() => void requestGenerateThumbs(art.id)}
                                    >
                                      {art.status === 'held' ? 'Gerar esta thumb' : 'Tentar novamente'}
                                    </Button>
                                  )}
                                </div>
                              </div>
                            )
                          })}
                        </div>
                      )}
                    </div>

                    {/* Agendamento Quinzenal no Calendário */}
                    <div className="rounded-2xl border border-border-soft bg-card p-6">
                      <div className="flex flex-wrap items-end justify-between gap-4">
                        <div className="flex flex-wrap items-end gap-3">
                          <label className="space-y-1 text-sm">
                            <span className="block font-medium text-text">Data no Calendário (quinzenal)</span>
                            <input
                              type="date"
                              value={scheduleDateInput}
                              onChange={(e) => setScheduleDateInput(e.target.value)}
                              className="h-10 rounded-xl border border-border bg-input px-3 text-sm tabular-nums text-text focus:border-accent/60 focus:outline-none"
                            />
                          </label>
                          <label className="space-y-1 text-sm">
                            <span className="block font-medium text-text">Status</span>
                            <select
                              value={scheduleStatusInput}
                              onChange={(e) => setScheduleStatusInput(e.target.value as ChannelVideoStatus)}
                              className="h-10 rounded-xl border border-border bg-input px-3 text-sm text-text focus:border-accent/60 focus:outline-none"
                            >
                              <option value="editando">Editando</option>
                              <option value="agendando">Agendando</option>
                              <option value="publicado">Publicado</option>
                            </select>
                          </label>
                        </div>

                        <div className="flex items-center gap-2">
                          {selected.scheduledVideoId && (
                            <Button
                              variant="ghost"
                              onClick={() =>
                                navigate(`/canais/${selected.channelId}/videos/${selected.scheduledVideoId}`)
                              }
                            >
                              Ver no Calendário
                            </Button>
                          )}
                          <Button
                            icon={<Calendar className="h-4 w-4" />}
                            disabled={scheduling || !scheduleDateInput}
                            onClick={() => void handleScheduleInCalendar()}
                          >
                            {scheduling
                              ? 'Salvando...'
                              : selected.scheduledVideoId
                                ? 'Atualizar no Calendário'
                                : 'Agendar no Calendário'}
                          </Button>
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </>
            ) : null}
          </section>
        </div>
      </div>

      {confirmDialog}
    </PageShell>
  )
}

function stripTrackForSave(track: CompilationTrackItem) {
  return {
    trackId: track.trackId,
    projectId: track.projectId,
    title: track.title,
    audioPath: track.audioPath,
    durationSec: track.durationSec,
    imagePath: track.imagePath,
  }
}
