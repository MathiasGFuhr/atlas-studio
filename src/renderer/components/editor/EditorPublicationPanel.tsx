import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertCircle,
  CalendarCheck,
  CalendarDays,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  FolderOpen,
  Image as ImageIcon,
  Loader2,
  RefreshCw,
} from 'lucide-react'
import { channelCalendarPath, parseDateKey } from '@shared/channelVideos'
import { productionOrigin, productionPath, type ProductionCenterSnapshot } from '@shared/productionCenter'
import type { EditorProject } from '@shared/editor/types'
import type { Channel, Project } from '@shared/types'
import { getAtlasApi } from '../../lib/api'
import { dirnameOf } from '../../lib/editor/editorMedia'
import { notifyProjectsChanged, onProjectsChanged } from '../../lib/projectEvents'
import { notifyVideosChanged, onVideosChanged } from '../../lib/videoEvents'
import { cn } from '../../lib/utils'
import { PublicationDatePicker } from '../production/PublicationDatePicker'
import { saveProjectPublication } from '../production/saveProjectPublication'
import { exportFileName, formatExportTimestamp } from './editorExportStatus'
import {
  buildEditorPublicationDraft,
  hasUnsavedPublicationEdits,
  resolveEditorPublicationForm,
  resolvePrimaryThumbnailArtwork,
  type EditorPublicationFormValues,
  type EditorPublicationSummary,
} from './editorPublicationState'

type Props = {
  editorProject: EditorProject
  musicProjectId: string | null
  active: boolean
  lastExportPath?: string | null
  lastExportAt?: string | null
  onMusicProjectLinked: (musicProject: Project, updatedEditor: EditorProject) => void
  onNavigateExternal: (path: string) => void
  onToast: (message: string, tone?: 'default' | 'success' | 'error') => void
  onToastError: (error: unknown, fallback: string) => void
  onSummaryChange?: (summary: EditorPublicationSummary) => void
}

const fieldClass =
  'w-full min-w-0 rounded-lg border border-border-soft bg-input px-2.5 py-2 text-xs leading-relaxed text-text placeholder:text-muted-2 transition-colors focus:border-accent focus:outline-none'

export function EditorPublicationPanel({
  editorProject,
  musicProjectId,
  active,
  lastExportPath,
  lastExportAt,
  onMusicProjectLinked,
  onNavigateExternal,
  onToast,
  onToastError,
  onSummaryChange,
}: Props) {
  const api = getAtlasApi()
  const [musicProject, setMusicProject] = useState<Project | null>(null)
  const [snapshot, setSnapshot] = useState<ProductionCenterSnapshot | null>(null)
  const [channels, setChannels] = useState<Channel[]>([])
  const [selectedChannelId, setSelectedChannelId] = useState<string>(editorProject.channelId ?? '')
  const [loading, setLoading] = useState(Boolean(musicProjectId))
  const [loadError, setLoadError] = useState(false)
  const [saving, setSaving] = useState(false)
  const [scanningThumb, setScanningThumb] = useState(false)

  const [savedValues, setSavedValues] = useState<EditorPublicationFormValues>({
    title: '',
    description: '',
    scheduledDate: '',
  })
  const [values, setValues] = useState<EditorPublicationFormValues>({
    title: '',
    description: '',
    scheduledDate: '',
  })

  const dirty = hasUnsavedPublicationEdits(values, savedValues)
  const dirtyRef = useRef(dirty)
  dirtyRef.current = dirty
  const valuesRef = useRef(values)
  valuesRef.current = values
  const savingRef = useRef(false)
  const mountedRef = useRef(true)
  const fetchSeqRef = useRef(0)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  // Carrega a lista de cantores apenas quando a montagem ainda não possui canal vinculado.
  useEffect(() => {
    const resolvedChannel =
      musicProject?.scheduledVideoChannelId ||
      musicProject?.channelId ||
      editorProject.channelId ||
      ''
    if (resolvedChannel) {
      setSelectedChannelId(resolvedChannel)
      return
    }
    if (!active) return
    let cancelled = false
    void api.channels
      .list({ channelType: 'music' })
      .then((list) => {
        if (cancelled) return
        const activeList = list.filter((channel) => channel.active !== false)
        setChannels(activeList)
        setSelectedChannelId((current) => current || activeList[0]?.id || '')
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [
    active,
    api,
    editorProject.channelId,
    musicProject?.channelId,
    musicProject?.scheduledVideoChannelId,
  ])

  const refresh = useCallback(
    async (options: { syncArtworks?: boolean; forceFormSync?: boolean } = {}) => {
      if (!musicProjectId) {
        setMusicProject(null)
        setSnapshot(null)
        setLoading(false)
        setLoadError(false)
        return
      }
      if (savingRef.current) return
      const seq = ++fetchSeqRef.current
      if (options.syncArtworks) setScanningThumb(true)
      try {
        const [proj, snap] = await Promise.all([
          api.projects.get(musicProjectId),
          api.projects.productionGet(musicProjectId, Boolean(options.syncArtworks)),
        ])
        if (!mountedRef.current || seq !== fetchSeqRef.current) return
        // Se syncNamedArtworks aplicou uma thumb recém-chegada no calendário, recarrega o projeto atualizado.
        const freshProj =
          options.syncArtworks && proj && !proj.scheduledVideoThumbnailDataUrl && proj.scheduledVideoId
            ? ((await api.projects.get(musicProjectId)) ?? proj)
            : proj
        if (!mountedRef.current || seq !== fetchSeqRef.current) return

        setMusicProject(freshProj)
        setSnapshot(snap)
        setLoadError(false)
        const nextSaved = resolveEditorPublicationForm(snap, freshProj)
        setSavedValues(nextSaved)
        if (options.forceFormSync || !dirtyRef.current) {
          setValues(nextSaved)
        }
      } catch {
        if (!mountedRef.current || seq !== fetchSeqRef.current) return
        setLoadError(true)
      } finally {
        if (mountedRef.current && seq === fetchSeqRef.current) {
          setLoading(false)
          setScanningThumb(false)
        }
      }
    },
    [api, musicProjectId],
  )

  useEffect(() => {
    if (!musicProjectId) {
      setLoading(false)
      return
    }
    setLoading(true)
    void refresh({ syncArtworks: active, forceFormSync: !dirtyRef.current })
  }, [musicProjectId, refresh]) // eslint-disable-line react-hooks/exhaustive-deps -- `active` tratado abaixo para evitar re-spinner

  const prevActiveRef = useRef(active)
  // Ao abrir a aba Publicação no editor, escaneia `thumb.*` na pasta vinculada e atualiza dados.
  useEffect(() => {
    const becameActive = active && !prevActiveRef.current
    prevActiveRef.current = active
    if (!becameActive || !musicProjectId) return
    void refresh({ syncArtworks: true })
  }, [active, musicProjectId, refresh])

  // Mantém sincronizado com alterações feitas na aba Publicação, no Calendário ou ao voltar para a janela.
  useEffect(() => {
    if (!musicProjectId) return
    const handleSync = () => void refresh({ syncArtworks: active })
    const offVideos = onVideosChanged(handleSync)
    const offProjects = onProjectsChanged(handleSync)
    const onFocus = () => {
      if (active) void refresh({ syncArtworks: true })
    }
    window.addEventListener('focus', onFocus)
    return () => {
      offVideos()
      offProjects()
      window.removeEventListener('focus', onFocus)
    }
  }, [active, musicProjectId, refresh])

  const effectiveChannelId =
    musicProject?.scheduledVideoChannelId ||
    musicProject?.channelId ||
    editorProject.channelId ||
    selectedChannelId ||
    ''

  const effectiveChannelName = useMemo(() => {
    if (musicProject?.scheduledVideoChannelName) return musicProject.scheduledVideoChannelName
    if (musicProject?.channelName) return musicProject.channelName
    if (editorProject.channelName) return editorProject.channelName
    return channels.find((item) => item.id === effectiveChannelId)?.name ?? ''
  }, [
    channels,
    editorProject.channelName,
    effectiveChannelId,
    musicProject?.channelName,
    musicProject?.scheduledVideoChannelName,
  ])

  const primaryThumb = useMemo(() => resolvePrimaryThumbnailArtwork(snapshot), [snapshot])
  const thumbPreviewUrl = primaryThumb?.previewUrl || musicProject?.scheduledVideoThumbnailDataUrl || null
  const isPublished = musicProject?.scheduledVideoStatus === 'publicado'
  const isScheduled = Boolean(musicProject?.scheduledVideoId)

  useEffect(() => {
    onSummaryChange?.({
      musicProjectId,
      scheduledVideoId: musicProject?.scheduledVideoId ?? null,
      scheduledDate: musicProject?.scheduledDate ?? '',
      status: musicProject?.scheduledVideoStatus ?? null,
      dirty,
      hasThumbnail: Boolean(thumbPreviewUrl),
    })
  }, [
    dirty,
    musicProject?.scheduledDate,
    musicProject?.scheduledVideoId,
    musicProject?.scheduledVideoStatus,
    musicProjectId,
    onSummaryChange,
    thumbPreviewUrl,
  ])

  async function ensureLinkedProject(): Promise<Project> {
    if (musicProjectId) {
      const existing = await api.projects.get(musicProjectId)
      if (existing) {
        if (!existing.channelId && effectiveChannelId) {
          const updated = await api.projects.update(existing.id, { channelId: effectiveChannelId })
          if (updated) return updated
        }
        return existing
      }
    }
    if (!effectiveChannelId) {
      throw new Error('Escolha um cantor antes de salvar a publicação.')
    }
    const linked = await api.editor.ensurePublicationProject(editorProject.id, effectiveChannelId)
    onMusicProjectLinked(linked.musicProject, linked.editorProject)
    notifyProjectsChanged()
    return linked.musicProject
  }

  async function handleSavePublication() {
    if (savingRef.current) return
    const current = valuesRef.current
    if (!current.title.trim()) {
      onToast('Informe o título do vídeo antes de salvar no calendário.', 'error')
      return
    }
    if (!parseDateKey(current.scheduledDate)) {
      onToast('Escolha a data de postagem antes de salvar no calendário.', 'error')
      return
    }
    savingRef.current = true
    setSaving(true)
    try {
      const targetProject = await ensureLinkedProject()
      // Puxa automaticamente `thumb.*` caso já exista na pasta do projeto antes de salvar.
      const latestSnap = await api.projects.productionGet(targetProject.id, true)
      const draft = buildEditorPublicationDraft(latestSnap.data.publication, current)
      const savedSnap = await saveProjectPublication(
        api,
        targetProject.id,
        draft,
        current.scheduledDate,
        () => {
          notifyVideosChanged()
          notifyProjectsChanged()
        },
      )
      const freshProject = (await api.projects.get(targetProject.id)) ?? targetProject
      if (!mountedRef.current) return
      setMusicProject(freshProject)
      setSnapshot(savedSnap)
      const nextSaved = resolveEditorPublicationForm(savedSnap, freshProject)
      setSavedValues(nextSaved)
      setValues(nextSaved)
      onToast('Publicação salva na aba Publicação e no calendário.', 'success')
    } catch (error) {
      if (mountedRef.current) {
        onToastError(error, 'Não foi possível salvar a publicação.')
      }
    } finally {
      savingRef.current = false
      if (mountedRef.current) setSaving(false)
    }
  }

  async function handleSaveDraft() {
    if (savingRef.current) return
    const current = valuesRef.current
    savingRef.current = true
    setSaving(true)
    try {
      const targetProject = await ensureLinkedProject()
      const latestSnap = await api.projects.productionGet(targetProject.id, false)
      const draft = buildEditorPublicationDraft(latestSnap.data.publication, current)
      const savedSnap = await api.projects.productionMutate(targetProject.id, {
        kind: 'save_publication',
        publication: draft,
      })
      const freshProject = (await api.projects.get(targetProject.id)) ?? targetProject
      if (!mountedRef.current) return
      setMusicProject(freshProject)
      setSnapshot(savedSnap)
      const nextSaved = resolveEditorPublicationForm(savedSnap, freshProject)
      setSavedValues(nextSaved)
      setValues((prev) => ({
        ...nextSaved,
        scheduledDate: prev.scheduledDate || nextSaved.scheduledDate,
      }))
      notifyProjectsChanged()
      onToast('Rascunho salvo na aba Publicação.', 'success')
    } catch (error) {
      if (mountedRef.current) {
        onToastError(error, 'Não foi possível salvar o rascunho.')
      }
    } finally {
      savingRef.current = false
      if (mountedRef.current) setSaving(false)
    }
  }

  async function copyText(text: string) {
    try {
      await navigator.clipboard.writeText(text)
      onToast('Copiado.', 'success')
    } catch (error) {
      onToastError(error, 'Não foi possível copiar.')
    }
  }

  function openPublicationTab() {
    if (!musicProjectId) return
    onNavigateExternal(productionPath(musicProjectId, 'publication'))
  }

  function openCalendar() {
    if (!effectiveChannelId) return
    const base = channelCalendarPath(effectiveChannelId, isPublished ? 'publicados' : undefined)
    const dateParam = values.scheduledDate || musicProject?.scheduledDate || ''
    const withDate = dateParam
      ? `${base}${base.includes('?') ? '&' : '?'}data=${encodeURIComponent(dateParam)}`
      : base
    onNavigateExternal(musicProjectId ? productionOrigin(withDate, musicProjectId) : withDate)
  }

  const canSaveCalendar =
    !saving &&
    Boolean(effectiveChannelId) &&
    Boolean(values.title.trim()) &&
    Boolean(parseDateKey(values.scheduledDate))

  const canSaveDraft =
    !saving &&
    Boolean(effectiveChannelId) &&
    Boolean(values.title.trim() || values.description.trim() || savedValues.title || savedValues.description)

  const needsChannelPicker =
    !musicProject?.scheduledVideoChannelId &&
    !musicProject?.channelId &&
    !editorProject.channelId

  return (
    <div
      data-testid="editor-publication-panel"
      className={cn(
        'min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain',
        active ? 'flex' : 'hidden',
      )}
    >
      <div className="space-y-4 p-3">
        {/* Cabeçalho de contexto e estado */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-soft pb-3">
          <div className="min-w-0">
            <p className="truncate text-xs font-medium text-text">
              {effectiveChannelName || 'Sem cantor vinculado'}
            </p>
            <p className="mt-0.5 text-xs text-muted">
              {musicProjectId ? 'Vinculado ao projeto musical' : 'Vínculo criado ao salvar'}
            </p>
          </div>
          <span
            className={cn(
              'inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-xs font-medium',
              dirty
                ? 'bg-caution-subtle text-caution'
                : isPublished || isScheduled
                  ? 'bg-success-subtle text-success'
                  : 'bg-elevated text-muted',
            )}
          >
            {dirty ? (
              <>
                <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden />
                <span>Não salvo</span>
              </>
            ) : isPublished ? (
              <>
                <Check className="h-3.5 w-3.5 shrink-0" aria-hidden />
                <span>Publicado</span>
              </>
            ) : isScheduled ? (
              <>
                <CalendarCheck className="h-3.5 w-3.5 shrink-0" aria-hidden />
                <span>No calendário</span>
              </>
            ) : (
              <span>Rascunho</span>
            )}
          </span>
        </div>

        {/* Aviso de vídeo já exportado */}
        {lastExportPath ? (
          <div
            data-testid="editor-pub-exported-notice"
            className="flex items-start justify-between gap-2 rounded-lg border border-success/30 bg-success-subtle/60 px-2.5 py-2"
          >
            <div className="flex min-w-0 items-start gap-2">
              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" aria-hidden />
              <div className="min-w-0">
                <p className="text-xs font-medium text-text">Vídeo já exportado</p>
                <p className="truncate text-xs text-muted" title={lastExportPath}>
                  {exportFileName(lastExportPath)}
                  {formatExportTimestamp(lastExportAt)
                    ? ` · ${formatExportTimestamp(lastExportAt)}`
                    : ''}
                </p>
              </div>
            </div>
            <button
              type="button"
              title="Abrir pasta de exportação"
              aria-label="Abrir pasta de exportação"
              onClick={() => {
                void api.system
                  .openPath(dirnameOf(lastExportPath))
                  .catch((error) => onToastError(error, 'Não foi possível abrir a pasta.'))
              }}
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted transition-colors hover:bg-hover hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <FolderOpen className="h-3.5 w-3.5" aria-hidden />
            </button>
          </div>
        ) : null}

        {loading ? (
          <div className="flex items-center gap-2 py-6 text-xs text-muted">
            <Loader2 className="h-4 w-4 animate-spin text-accent" aria-hidden />
            <span>Carregando dados da publicação...</span>
          </div>
        ) : loadError ? (
          <div
            role="alert"
            className="space-y-2.5 rounded-xl border border-danger/35 bg-card p-3 text-xs text-danger"
          >
            <p>Não foi possível carregar os dados da publicação.</p>
            <button
              type="button"
              onClick={() => void refresh({ syncArtworks: true })}
              className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-elevated px-2.5 py-1.5 text-xs font-medium text-text transition-colors hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden />
              Tentar novamente
            </button>
          </div>
        ) : (
          <>
            {needsChannelPicker ? (
              <div className="space-y-1.5">
                <label htmlFor="editor-pub-channel" className="block text-xs font-medium text-text">
                  Cantor / canal
                </label>
                {channels.length > 0 ? (
                  <select
                    id="editor-pub-channel"
                    value={selectedChannelId}
                    disabled={saving}
                    onChange={(event) => setSelectedChannelId(event.target.value)}
                    className={fieldClass}
                  >
                    <option value="">Selecionar cantor</option>
                    {channels.map((channel) => (
                      <option key={channel.id} value={channel.id}>
                        {channel.name}
                      </option>
                    ))}
                  </select>
                ) : (
                  <p className="text-xs text-caution">
                    Cadastre um cantor em Canais para agendar no calendário.
                  </p>
                )}
              </div>
            ) : null}

            {/* Data de postagem (reutiliza o calendário contextual do cantor) */}
            <PublicationDatePicker
              id="editor-pub-date"
              label="Data de postagem"
              value={values.scheduledDate}
              onChange={(scheduledDate) => setValues((prev) => ({ ...prev, scheduledDate }))}
              channelId={effectiveChannelId || null}
              channelName={effectiveChannelName || null}
              currentVideoId={musicProject?.scheduledVideoId ?? null}
              currentProjectId={musicProjectId}
              disabled={saving}
            />

            {/* Título */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="editor-pub-title" className="text-xs font-medium text-text">
                  Título do vídeo
                </label>
                <div className="flex items-center gap-2">
                  <span className="text-xs tabular-nums text-muted">
                    {values.title.trim().length}/100
                  </span>
                  {values.title.trim() ? (
                    <button
                      type="button"
                      onClick={() => void copyText(values.title)}
                      className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs text-muted transition-colors hover:bg-hover hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                    >
                      <Copy className="h-3 w-3" aria-hidden />
                      Copiar
                    </button>
                  ) : null}
                </div>
              </div>
              <textarea
                id="editor-pub-title"
                rows={2}
                maxLength={250}
                disabled={saving}
                value={values.title}
                placeholder="Título que vai no YouTube"
                onChange={(event) => {
                  const next = event.target.value
                  setValues((prev) => ({ ...prev, title: next }))
                }}
                className={cn(fieldClass, 'resize-y')}
              />
            </div>

            {/* Descrição */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="editor-pub-description" className="text-xs font-medium text-text">
                  Descrição
                </label>
                {values.description.trim() ? (
                  <button
                    type="button"
                    onClick={() => void copyText(values.description)}
                    className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs text-muted transition-colors hover:bg-hover hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                  >
                    <Copy className="h-3 w-3" aria-hidden />
                    Copiar
                  </button>
                ) : null}
              </div>
              <textarea
                id="editor-pub-description"
                rows={6}
                maxLength={30000}
                disabled={saving}
                value={values.description}
                placeholder="Descrição, links, letra e créditos da publicação..."
                onChange={(event) => {
                  const next = event.target.value
                  setValues((prev) => ({ ...prev, description: next }))
                }}
                className={cn(fieldClass, 'resize-y')}
              />
            </div>

            {/* Ações principais */}
            <div className="space-y-2 pt-1">
              <button
                type="button"
                data-testid="editor-pub-save-calendar"
                disabled={!canSaveCalendar}
                onClick={() => void handleSavePublication()}
                className="flex h-9 w-full items-center justify-center gap-1.5 rounded-lg bg-accent px-3 text-xs font-semibold text-on-accent transition-colors hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-sidebar disabled:cursor-not-allowed disabled:opacity-40"
              >
                {saving ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                ) : (
                  <CalendarDays className="h-3.5 w-3.5" aria-hidden />
                )}
                <span>{isScheduled ? 'Atualizar publicação' : 'Salvar publicação'}</span>
              </button>

              <button
                type="button"
                data-testid="editor-pub-save-draft"
                disabled={!canSaveDraft}
                onClick={() => void handleSaveDraft()}
                className="flex h-8 w-full items-center justify-center gap-1.5 rounded-lg border border-border-soft bg-elevated px-3 text-xs font-medium text-text transition-colors hover:border-border hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-40"
              >
                <span>Salvar rascunho</span>
              </button>

              <p className="text-xs leading-relaxed text-muted">
                Sincronizado com a aba Publicação e o calendário do canal. Não publica no YouTube.
              </p>
            </div>

            {/* Thumbnail automática */}
            <div className="space-y-2 border-t border-border-soft pt-3.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-medium text-text">
                  <ImageIcon className="h-3.5 w-3.5 text-muted" aria-hidden />
                  <span>{thumbPreviewUrl ? 'Thumbnail vinculada' : 'Thumbnail automática'}</span>
                </div>
                {musicProjectId ? (
                  <button
                    type="button"
                    disabled={scanningThumb || saving}
                    onClick={() => void refresh({ syncArtworks: true })}
                    title="Verificar se já existe thumb na pasta do projeto"
                    className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs text-muted transition-colors hover:bg-hover hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-45"
                  >
                    <RefreshCw
                      className={cn('h-3 w-3', scanningThumb && 'animate-spin')}
                      aria-hidden
                    />
                    <span>Verificar</span>
                  </button>
                ) : null}
              </div>

              {thumbPreviewUrl ? (
                <div className="space-y-1.5">
                  <div className="aspect-video w-full overflow-hidden rounded-lg border border-border-soft bg-night">
                    <img
                      src={thumbPreviewUrl}
                      alt="Prévia da thumbnail da publicação"
                      className="h-full w-full object-contain"
                    />
                  </div>
                  {primaryThumb?.name ? (
                    <p className="truncate text-xs text-muted" title={primaryThumb.name}>
                      {primaryThumb.name} · {primaryThumb.width} × {primaryThumb.height} px
                    </p>
                  ) : null}
                </div>
              ) : (
                <p className="text-xs leading-relaxed text-muted">
                  Quando salvar <strong className="font-medium text-text">thumb</strong> (PNG, JPG ou
                  WebP) na pasta do projeto, ela puxa automaticamente para a Publicação e o
                  Calendário.
                </p>
              )}
            </div>

            {/* Atalhos diretos para Publicação e Calendário */}
            <div className="grid grid-cols-2 gap-1.5 border-t border-border-soft pt-3.5">
              <button
                type="button"
                disabled={!musicProjectId || saving}
                title={
                  musicProjectId
                    ? 'Abrir a aba Publicação deste projeto'
                    : 'Salve o rascunho ou a publicação para abrir na central do projeto'
                }
                onClick={openPublicationTab}
                className="flex h-8 items-center justify-center gap-1.5 rounded-lg border border-border-soft bg-elevated px-2 text-xs font-medium text-text transition-colors hover:border-border hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-40"
              >
                <ExternalLink className="h-3.5 w-3.5 shrink-0 text-muted" aria-hidden />
                <span className="truncate">Publicação</span>
              </button>
              <button
                type="button"
                disabled={!effectiveChannelId || saving}
                title={
                  effectiveChannelId
                    ? 'Abrir o calendário do cantor'
                    : 'Selecione um cantor para abrir o calendário'
                }
                onClick={openCalendar}
                className="flex h-8 items-center justify-center gap-1.5 rounded-lg border border-border-soft bg-elevated px-2 text-xs font-medium text-text transition-colors hover:border-border hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-40"
              >
                <CalendarDays className="h-3.5 w-3.5 shrink-0 text-muted" aria-hidden />
                <span className="truncate">Calendário</span>
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
