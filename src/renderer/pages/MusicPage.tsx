import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import {
  ArrowLeft,
  Captions,
  Check,
  ChevronRight,
  Clock3,
  FolderOpen,
  GripVertical,
  Loader2,
  Music2,
  Plus,
  Scissors,
  Search,
  Trash2,
  UserRound,
} from 'lucide-react'
import type { MusicTrack } from '@shared/musicAnalysis'
import { formatTimecode } from '@shared/musicAnalysis'
import {
  MUSIC_NO_SINGER_ID,
  groupMusicTracksBySinger,
  matchesMusicTrackQuery,
  type MusicSingerGroup,
} from '@shared/musicGrouping'
import type { Channel } from '@shared/types'
import { PageHeader } from '../components/PageHeader'
import { PageShell } from '../components/PageShell'
import { Button } from '../components/Button'
import { Card } from '../components/Card'
import { ConfirmDialog } from '../components/Modal'
import { getAtlasApi } from '../lib/api'
import { useToast } from '../components/Toast'
import { environmentBreadcrumb } from '../lib/environments'
import { onChannelsChanged } from '../lib/channelEvents'
import { cn, formatRelativeDate } from '../lib/utils'
import { useOptionalActiveProject } from '../hooks/useActiveProject'
import { useMusicCaptionGeneration } from '../hooks/useMusicCaptionGeneration'

function SingerAvatar({
  channel,
  isNoSinger,
}: {
  channel: Channel | null
  isNoSinger: boolean
}) {
  const color = channel?.color || '#8c8c8c'
  return (
    <div
      className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-2xl border border-border-soft"
      style={
        isNoSinger
          ? undefined
          : { background: `linear-gradient(145deg, ${color}33, var(--color-elevated))` }
      }
    >
      {channel?.avatarDataUrl ? (
        <img src={channel.avatarDataUrl} alt="" className="h-full w-full object-cover" />
      ) : isNoSinger ? (
        <FolderOpen className="h-5 w-5 text-muted" />
      ) : (
        <UserRound className="h-5 w-5" style={{ color }} />
      )}
    </div>
  )
}

export function MusicPage() {
  const api = getAtlasApi()
  const activeProjectCtx = useOptionalActiveProject()
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const { push, pushError } = useToast()
  const captionGeneration = useMusicCaptionGeneration()
  const prevActiveCountRef = useRef(captionGeneration.activeJobs.length)

  const [tracks, setTracks] = useState<MusicTrack[]>([])
  const [channels, setChannels] = useState<Channel[]>([])
  const [query, setQuery] = useState('')
  const [importChannelId, setImportChannelId] = useState('')
  const [importing, setImporting] = useState(false)
  const [busy, setBusy] = useState(false)
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [draggingIds, setDraggingIds] = useState<string[]>([])
  const [dropTargetChannelId, setDropTargetChannelId] = useState<string | null>(null)
  const [deleting, setDeleting] = useState<MusicTrack | null>(null)

  const groupId = searchParams.get('cantor')

  const setGroupId = useCallback(
    (nextId: string | null) => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev)
          if (nextId) next.set('cantor', nextId)
          else next.delete('cantor')
          return next
        },
        { replace: true },
      )
    },
    [setSearchParams],
  )

  const load = useCallback(async () => {
    setTracks(await api.music.list())
  }, [api])

  const loadChannels = useCallback(async () => {
    try {
      const list = await api.channels.list({ channelType: 'music' })
      setChannels(
        list
          .filter((channel) => channel.active !== false)
          .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR', { sensitivity: 'base' })),
      )
    } catch (error) {
      console.error('[atlas] falha ao listar cantores', error)
    }
  }, [api])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    void loadChannels()
    return onChannelsChanged(() => void loadChannels())
  }, [loadChannels])

  useEffect(() => {
    const count = captionGeneration.activeJobs.length
    if (count < prevActiveCountRef.current) {
      void load()
    }
    prevActiveCountRef.current = count
  }, [captionGeneration.activeJobs.length, load])

  const channelsById = useMemo(
    () => new Map(channels.map((channel) => [channel.id, channel])),
    [channels],
  )

  const filtered = useMemo(
    () => tracks.filter((track) => matchesMusicTrackQuery(track, query)),
    [tracks, query],
  )

  const groups = useMemo(
    () => groupMusicTracksBySinger(filtered, channels),
    [filtered, channels],
  )

  const activeGroup: MusicSingerGroup | null = useMemo(
    () => (groupId ? groups.find((group) => group.id === groupId) ?? null : null),
    [groupId, groups],
  )

  useEffect(() => {
    if (groupId && tracks.length > 0 && !groups.some((group) => group.id === groupId)) {
      setGroupId(null)
    }
    setSelectedIds([])
  }, [groupId, groups, setGroupId, tracks.length])

  const visibleTracks = activeGroup ? activeGroup.tracks : filtered

  const stats = useMemo(() => {
    const cuts = visibleTracks.reduce((sum, track) => sum + track.cuts.length, 0)
    const withCaptions = visibleTracks.filter((track) => (track.captions?.length ?? 0) > 0).length
    return { count: visibleTracks.length, cuts, withCaptions }
  }, [visibleTracks])

  async function importTrack(targetProjectId: string | null = null) {
    setImporting(true)
    const targetChannelId =
      targetProjectId
        ? (activeProjectCtx?.activeProject?.channelId ?? null)
        : activeGroup && activeGroup.id !== MUSIC_NO_SINGER_ID
          ? activeGroup.id
          : importChannelId.trim() || null
    try {
      const track = await api.music.import(targetProjectId, targetChannelId)
      if (!track) return
      if (track.projectId) {
        await activeProjectCtx?.refreshProjects()
        activeProjectCtx?.selectProject(track.projectId)
      }
      push('Música importada. Abrindo o editor de cortes.', 'success')
      const editorUrl = targetChannelId
        ? `/musica/faixas/${track.id}?cantor=${encodeURIComponent(targetChannelId)}`
        : `/musica/faixas/${track.id}`
      navigate(editorUrl)
    } catch (error) {
      pushError(error, 'Falha ao importar a música')
    } finally {
      setImporting(false)
    }
  }

  function toggleSelected(id: string) {
    setSelectedIds((current) =>
      current.includes(id) ? current.filter((item) => item !== id) : [...current, id],
    )
  }

  async function assignTracksToChannel(
    trackIds: string[],
    targetChannelId: string | null,
    targetLabel: string,
  ) {
    if (trackIds.length === 0) return
    setBusy(true)
    try {
      const updatedList: MusicTrack[] = []
      for (const id of trackIds) {
        const updated = await api.music.update(id, { channelId: targetChannelId })
        if (updated) updatedList.push(updated)
      }
      const map = new Map(updatedList.map((item) => [item.id, item]))
      setTracks((current) => current.map((item) => map.get(item.id) ?? item))
      setSelectedIds([])
      setDraggingIds([])
      setDropTargetChannelId(null)
      push(
        updatedList.length === 1
          ? `Música vinculada a ${targetLabel}.`
          : `${updatedList.length} músicas vinculadas a ${targetLabel}.`,
        'success',
      )
    } catch (error) {
      pushError(error, 'Falha ao vincular músicas ao cantor')
    } finally {
      setBusy(false)
    }
  }

  async function confirmDelete() {
    if (!deleting) return
    try {
      await api.music.remove(deleting.id)
      push('Música removida.', 'success')
      setDeleting(null)
      await load()
    } catch (error) {
      pushError(error, 'Falha ao remover a música')
    }
  }

  function openTrack(track: MusicTrack) {
    const cantorParam = activeGroup?.id ?? track.channelId ?? null
    navigate(
      cantorParam
        ? `/musica/faixas/${track.id}?cantor=${encodeURIComponent(cantorParam)}`
        : `/musica/faixas/${track.id}`,
    )
  }

  const showingTracks = Boolean(activeGroup)
  const hasMoveBar = channels.length > 0

  const statItems = [
    { label: 'Faixas', value: stats.count, icon: Music2 },
    { label: 'Cortes', value: stats.cuts, icon: Scissors },
    { label: 'Com legenda', value: stats.withCaptions, icon: Captions },
  ]

  const activeProject = activeProjectCtx?.activeProject ?? null
  const activeProjectTrack = useMemo(
    () => (activeProject ? (tracks.find((entry) => entry.projectId === activeProject.id) ?? null) : null),
    [activeProject, tracks],
  )

  return (
    <PageShell>
      {activeProject ? (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border-soft bg-card/70 px-3.5 py-2.5 text-xs">
          <div className="flex min-w-0 items-center gap-2">
            <Music2 className="h-3.5 w-3.5 shrink-0 text-accent" aria-hidden />
            <span className="truncate text-text">
              Projeto ativo: <strong>{activeProject.name}</strong>
              <span className="text-muted">
                {activeProjectTrack
                  ? ' · faixa pronta para edição de cortes'
                  : ' · ainda sem áudio vinculado para cortes'}
              </span>
            </span>
          </div>
          {activeProjectTrack ? (
            <Button
              type="button"
              variant="secondary"
              className="h-8 px-3 py-0 text-xs"
              icon={<Scissors className="h-3.5 w-3.5" />}
              onClick={() => navigate(`/musica/faixas/${activeProjectTrack.id}`)}
            >
              Abrir cortes deste projeto
            </Button>
          ) : (
            <Button
              type="button"
              variant="secondary"
              className="h-8 px-3 py-0 text-xs"
              icon={<Plus className="h-3.5 w-3.5" />}
              disabled={importing}
              onClick={() => void importTrack(activeProject.id)}
            >
              Importar áudio para este projeto
            </Button>
          )}
        </div>
      ) : null}
      <div className="mb-6 flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
        <div className="flex min-w-0 items-start gap-3">
          {activeGroup ? (
            <button
              type="button"
              onClick={() => setGroupId(null)}
              aria-label="Voltar para cantores"
              title="Voltar para cantores"
              className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-border-soft bg-elevated text-muted transition-colors hover:border-border hover:bg-hover hover:text-text"
            >
              <ArrowLeft className="h-4 w-4" />
            </button>
          ) : null}
          <PageHeader
            className="mb-0"
            breadcrumb={
              activeGroup
                ? environmentBreadcrumb('music', 'Cortes', activeGroup.name)
                : environmentBreadcrumb('music', 'Cortes')
            }
            title={activeGroup ? activeGroup.name : 'Cortes'}
            subtitle={
              activeGroup
                ? 'Faixas deste cantor. Abra uma faixa para cortar, legendar ou enviar ao LipSync.'
                : 'Escolha o cantor para ver as músicas — ou importe uma nova faixa.'
            }
          />
        </div>
        <div data-tour="page-actions" className="flex shrink-0 flex-wrap items-center gap-2">
          {!activeGroup && channels.length > 0 ? (
            <label className="relative flex h-11 items-center">
              <UserRound className="pointer-events-none absolute left-3 h-4 w-4 text-muted-2" />
              <select
                aria-label="Cantor para importação"
                title="Cantor que receberá a música importada"
                value={importChannelId}
                onChange={(event) => setImportChannelId(event.target.value)}
                className="h-11 max-w-[220px] rounded-xl border border-border bg-elevated pl-9 pr-3 text-sm text-text focus:border-accent/50 focus:outline-none"
              >
                <option value="">Sem cantor</option>
                {channels.map((channel) => (
                  <option key={channel.id} value={channel.id}>
                    {channel.name}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <Button
            className="h-11 px-5"
            icon={importing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
            onClick={() => void importTrack()}
            disabled={importing}
          >
            {importing ? 'Importando...' : 'Importar música'}
          </Button>
        </div>
      </div>

      {tracks.length > 0 ? (
        <>
          <div className="mb-5 grid gap-3 sm:grid-cols-3">
            {statItems.map((item) => (
              <Card key={item.label} padding="sm" className="flex items-center gap-3.5 bg-topbar/60">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-accent/25 bg-accent/12 text-accent">
                  <item.icon className="h-5 w-5" />
                </div>
                <div className="min-w-0">
                  <p className="font-mono text-2xl font-semibold leading-none tabular-nums text-ivory">{item.value}</p>
                  <p className="mt-1.5 text-xs font-medium text-muted">
                    {item.label}
                  </p>
                </div>
              </Card>
            ))}
          </div>

          <div className="relative mb-5">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-2" />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={activeGroup ? 'Buscar música...' : 'Buscar cantor ou música...'}
              className="h-11 w-full rounded-xl border border-border bg-elevated pl-10 pr-3 text-sm text-text placeholder:text-muted-2 focus:border-accent/50 focus:outline-none"
            />
          </div>
        </>
      ) : null}

      {tracks.length === 0 ? (
        <Card className="overflow-hidden border-dashed">
          <div className="relative px-6 py-16 text-center sm:px-10">
            <div className="pointer-events-none absolute inset-x-0 top-0 h-28 bg-gradient-to-b from-accent/10 to-transparent" />
            <div className="relative mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border border-accent/25 bg-accent-subtle text-accent">
              <Scissors className="h-6 w-6" />
            </div>
            <h2 className="relative mt-5 text-lg font-semibold text-text">Comece pela primeira faixa</h2>
            <p className="relative mx-auto mt-2 max-w-md text-sm leading-relaxed text-muted">
              Importe o áudio, marque os cortes e prepare a legenda. Cada trecho pode ir depois para o LipSync.
            </p>
            <ol className="relative mx-auto mt-6 grid max-w-xl gap-3 text-left sm:grid-cols-3">
              {[
                ['1', 'Importe', 'Escolha o arquivo de áudio da música.'],
                ['2', 'Corte', 'Marque os pontos ou use o corte automático.'],
                ['3', 'Envie', 'Exporte ou mande cada trecho ao LipSync.'],
              ].map(([step, title, text]) => (
                <li key={step} className="rounded-xl border border-border-soft bg-elevated/50 p-3">
                  <span className="flex h-6 w-6 items-center justify-center rounded-full bg-accent-subtle text-xs font-semibold text-accent">
                    {step}
                  </span>
                  <p className="mt-2 text-sm font-medium text-text">{title}</p>
                  <p className="mt-0.5 text-xs leading-relaxed text-muted">{text}</p>
                </li>
              ))}
            </ol>
            <div className="relative mt-7 flex justify-center">
              <Button
                className="h-11 px-5"
                icon={<Plus className="h-4 w-4" />}
                onClick={() => void importTrack()}
                disabled={importing}
              >
                {importing ? 'Importando...' : 'Importar música'}
              </Button>
            </div>
          </div>
        </Card>
      ) : filtered.length === 0 ? (
        <Card className="flex flex-col items-center py-16 text-center">
          <Music2 className="h-10 w-10 text-muted-2" />
          <p className="mt-3 text-sm font-medium text-text">Nenhum resultado encontrado</p>
          <p className="mt-1 text-xs text-muted">Tente buscar por cantor ou nome da música.</p>
        </Card>
      ) : !showingTracks ? (
        <>
          <div className="mb-3 flex items-center justify-between">
            <p className="text-xs font-medium text-muted-2">Cantores</p>
            <p className="text-xs text-muted-2">
              {groups.length} {groups.length === 1 ? 'cantor' : 'cantores'} · {filtered.length}{' '}
              {filtered.length === 1 ? 'faixa' : 'faixas'}
            </p>
          </div>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
            {groups.map((group) => {
              const channel = group.id === MUSIC_NO_SINGER_ID ? null : channelsById.get(group.id) ?? null
              const hasGenerating = group.tracks.some((item) => captionGeneration.isGenerating(item.id))
              const color = channel?.color || '#8c8c8c'
              return (
                <Card
                  key={group.id}
                  padding="none"
                  className="group/card relative overflow-hidden transition-colors hover:border-border-strong"
                >
                  <div
                    className="pointer-events-none absolute inset-x-0 top-0 h-[2px] opacity-85"
                    style={{
                      background:
                        group.id === MUSIC_NO_SINGER_ID
                          ? 'var(--color-border-strong)'
                          : `linear-gradient(90deg, ${color}, transparent)`,
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => setGroupId(group.id)}
                    className="flex w-full flex-col gap-4 p-4 pt-5 text-left transition-colors hover:bg-hover/30"
                  >
                    <div className="flex items-center gap-3.5">
                      <SingerAvatar channel={channel} isNoSinger={group.id === MUSIC_NO_SINGER_ID} />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <p className="truncate font-display text-lg leading-tight text-ivory">{group.name}</p>
                          {hasGenerating ? (
                            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-accent" />
                          ) : null}
                        </div>
                        <p className="mt-0.5 text-xs text-muted">
                          Atualizado {formatRelativeDate(group.latestUpdatedAt).toLowerCase()}
                        </p>
                      </div>
                      <ChevronRight className="h-4 w-4 shrink-0 text-muted-2 transition-transform group-hover/card:translate-x-0.5 group-hover/card:text-accent" />
                    </div>
                    <div className="grid grid-cols-3 divide-x divide-border-soft rounded-xl border border-border-soft bg-topbar/75 py-2.5">
                      {[
                        ['Faixas', group.tracks.length],
                        ['Cortes', group.cutsCount],
                        ['Legendas', group.captionsCount],
                      ].map(([label, value]) => (
                        <div key={label} className="px-3 text-center">
                          <p className="font-mono text-lg font-semibold leading-none tabular-nums text-ivory">{value}</p>
                          <p className="mt-1 text-xs font-medium text-muted">
                            {label}
                          </p>
                        </div>
                      ))}
                    </div>
                  </button>
                </Card>
              )
            })}
          </div>
        </>
      ) : (
        <Card padding="none" className="overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border-soft px-5 py-3.5">
            <div>
              <p className="text-sm font-semibold text-text">Biblioteca</p>
              <p className="mt-0.5 text-xs text-muted">
                {activeGroup!.tracks.length} {activeGroup!.tracks.length === 1 ? 'faixa' : 'faixas'}
                {selectedIds.length > 0 ? ` · ${selectedIds.length} selecionada(s)` : ' · clique para abrir o editor'}
              </p>
            </div>
            {activeGroup!.tracks.length > 1 && hasMoveBar ? (
              <button
                type="button"
                onClick={() =>
                  setSelectedIds(
                    selectedIds.length === activeGroup!.tracks.length
                      ? []
                      : activeGroup!.tracks.map((item) => item.id),
                  )
                }
                className="rounded-lg px-2.5 py-1.5 text-xs font-medium text-accent transition-colors hover:bg-accent-subtle/40"
              >
                {selectedIds.length === activeGroup!.tracks.length ? 'Limpar seleção' : 'Selecionar todas'}
              </button>
            ) : null}
          </div>

          {hasMoveBar ? (
            <div
              className={cn(
                'flex flex-wrap items-center gap-2 border-b border-border-soft px-5 py-2.5 transition-colors',
                selectedIds.length > 0 || draggingIds.length > 0 ? 'bg-accent-subtle/20' : 'bg-elevated/30',
              )}
            >
              <span className="mr-1 text-xs font-medium text-muted">
                {selectedIds.length > 0
                  ? 'Mover selecionadas para:'
                  : 'Mover de cantor (arraste uma faixa até aqui ou selecione):'}
              </span>
              {channels.map((channel) => {
                const isCurrent = activeGroup!.id === channel.id
                const isOver = dropTargetChannelId === channel.id
                return (
                  <button
                    key={channel.id}
                    type="button"
                    disabled={busy || (selectedIds.length === 0 && draggingIds.length === 0) || isCurrent}
                    onDragOver={(event) => {
                      if (isCurrent) return
                      event.preventDefault()
                      setDropTargetChannelId(channel.id)
                    }}
                    onDragLeave={() => {
                      if (dropTargetChannelId === channel.id) setDropTargetChannelId(null)
                    }}
                    onDrop={(event) => {
                      event.preventDefault()
                      if (isCurrent) return
                      const ids = draggingIds.length > 0 ? draggingIds : selectedIds
                      void assignTracksToChannel(ids, channel.id, channel.name)
                    }}
                    onClick={() => {
                      if (selectedIds.length > 0 && !isCurrent) {
                        void assignTracksToChannel(selectedIds, channel.id, channel.name)
                      }
                    }}
                    className={cn(
                      'inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-all',
                      isOver
                        ? 'scale-[1.04] border-accent bg-accent-subtle text-accent ring-2 ring-accent/40'
                        : isCurrent
                          ? 'border-border-soft bg-surface/50 text-muted-2 opacity-50'
                          : selectedIds.length > 0 || draggingIds.length > 0
                            ? 'border-border bg-surface text-text hover:border-accent/60 hover:bg-accent-subtle/40'
                            : 'border-border-soft bg-surface/60 text-muted-2',
                    )}
                  >
                    <UserRound className="h-3 w-3" />
                    {channel.name}
                  </button>
                )
              })}
              {activeGroup!.id !== MUSIC_NO_SINGER_ID ? (
                <button
                  type="button"
                  disabled={busy || (selectedIds.length === 0 && draggingIds.length === 0)}
                  onDragOver={(event) => {
                    event.preventDefault()
                    setDropTargetChannelId(MUSIC_NO_SINGER_ID)
                  }}
                  onDragLeave={() => {
                    if (dropTargetChannelId === MUSIC_NO_SINGER_ID) setDropTargetChannelId(null)
                  }}
                  onDrop={(event) => {
                    event.preventDefault()
                    const ids = draggingIds.length > 0 ? draggingIds : selectedIds
                    void assignTracksToChannel(ids, null, 'Sem cantor')
                  }}
                  onClick={() => {
                    if (selectedIds.length > 0) {
                      void assignTracksToChannel(selectedIds, null, 'Sem cantor')
                    }
                  }}
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-all',
                    dropTargetChannelId === MUSIC_NO_SINGER_ID
                      ? 'scale-[1.04] border-accent bg-accent-subtle text-accent ring-2 ring-accent/40'
                      : selectedIds.length > 0 || draggingIds.length > 0
                        ? 'border-border bg-surface text-text hover:border-accent/60'
                        : 'border-border-soft bg-surface/60 text-muted-2',
                  )}
                >
                  <FolderOpen className="h-3 w-3" />
                  Sem cantor
                </button>
              ) : null}
            </div>
          ) : null}

          <ul className="divide-y divide-border-soft">
            {activeGroup!.tracks.map((track) => {
              const captionCount = track.captions?.length ?? 0
              const generatingCaption = captionGeneration.isGenerating(track.id)
              const isSelected = selectedIds.includes(track.id)
              return (
                <li
                  key={track.id}
                  draggable={channels.length > 0}
                  onDragStart={(event) => {
                    const ids = isSelected && selectedIds.length > 0 ? selectedIds : [track.id]
                    setDraggingIds(ids)
                    event.dataTransfer.effectAllowed = 'move'
                    event.dataTransfer.setData('text/plain', ids.join(','))
                  }}
                  onDragEnd={() => {
                    setDraggingIds([])
                    setDropTargetChannelId(null)
                  }}
                >
                  <div
                    role="button"
                    tabIndex={0}
                    className={cn(
                      'group flex cursor-pointer flex-col gap-3 border-l-2 px-5 py-3.5 transition-colors hover:bg-hover/50 lg:flex-row lg:items-center',
                      isSelected ? 'border-l-accent bg-accent-subtle/20' : 'border-l-transparent',
                    )}
                    onClick={() => openTrack(track)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault()
                        openTrack(track)
                      }
                    }}
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-3.5">
                      {channels.length > 0 ? (
                        <div
                          className="flex shrink-0 items-center gap-1.5"
                          onClick={(event) => event.stopPropagation()}
                        >
                          <GripVertical className="h-4 w-4 cursor-grab text-muted-2/60 transition-colors group-hover:text-muted" />
                          <button
                            type="button"
                            aria-label={isSelected ? `Desmarcar ${track.name}` : `Selecionar ${track.name}`}
                            onClick={() => toggleSelected(track.id)}
                            className={cn(
                              'flex h-5 w-5 items-center justify-center rounded-md border transition-colors',
                              isSelected
                                ? 'border-accent bg-accent text-bg'
                                : 'border-border bg-elevated text-transparent hover:border-accent/50',
                            )}
                          >
                            <Check className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ) : null}
                      <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-border-soft bg-elevated text-accent transition-colors group-hover:border-accent/30 group-hover:bg-accent-subtle">
                        <Music2 className="h-5 w-5" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <h3 className="truncate text-[15px] font-semibold tracking-tight text-ivory">
                          {track.name}
                        </h3>
                        <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs">
                          <span className="inline-flex items-center gap-1 rounded-md border border-border-soft bg-topbar px-2 py-0.5 font-mono tabular-nums text-muted">
                            <Clock3 className="h-3 w-3" />
                            {formatTimecode(track.duration)}
                          </span>
                          <span
                            className={cn(
                              'inline-flex items-center gap-1 rounded-md border px-2 py-0.5',
                              track.cuts.length > 0
                                ? 'border-info/25 bg-info/12 text-info'
                                : 'border-border-soft bg-topbar text-muted',
                            )}
                          >
                            <Scissors className="h-3 w-3" />
                            {track.cuts.length} {track.cuts.length === 1 ? 'corte' : 'cortes'}
                          </span>
                          {generatingCaption ? (
                            <span className="inline-flex items-center gap-1 rounded-md border border-accent/25 bg-accent/12 px-2 py-0.5 text-accent">
                              <Loader2 className="h-3 w-3 animate-spin" />
                              Gerando legenda...
                            </span>
                          ) : captionCount > 0 ? (
                            <span className="inline-flex items-center gap-1 rounded-md border border-accent/25 bg-accent/12 px-2 py-0.5 text-accent">
                              <Captions className="h-3 w-3" />
                              Legenda
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 rounded-md border border-border-soft bg-topbar px-2 py-0.5 text-muted">
                              <Captions className="h-3 w-3" />
                              Sem legenda
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div
                      className="flex flex-wrap items-center gap-2 lg:justify-end"
                      onClick={(event) => event.stopPropagation()}
                    >
                      <span className="hidden text-xs text-muted-2 xl:inline">
                        {formatRelativeDate(track.updatedAt)}
                      </span>
                      {channels.length > 0 ? (
                        <select
                          aria-label={`Cantor de ${track.name}`}
                          disabled={busy}
                          value={track.channelId ?? ''}
                          onChange={(event) => {
                            const nextId = event.target.value || null
                            const nextName = nextId
                              ? channelsById.get(nextId)?.name ?? 'Cantor'
                              : 'Sem cantor'
                            void assignTracksToChannel([track.id], nextId, nextName)
                          }}
                          className="h-9 max-w-[160px] rounded-xl border border-border-soft bg-elevated px-2.5 text-xs text-text focus:border-accent/50 focus:outline-none"
                        >
                          <option value="">Sem cantor</option>
                          {channels.map((channel) => (
                            <option key={channel.id} value={channel.id}>
                              {channel.name}
                            </option>
                          ))}
                        </select>
                      ) : null}
                      <Button
                        variant="secondary"
                        className="h-9 px-3.5 text-xs"
                        icon={<Scissors className="h-3.5 w-3.5" />}
                        onClick={() => openTrack(track)}
                      >
                        Abrir editor
                      </Button>
                      <button
                        type="button"
                        aria-label={`Excluir ${track.name}`}
                        title="Excluir faixa"
                        onClick={() => setDeleting(track)}
                        className="flex h-9 w-9 items-center justify-center rounded-xl text-muted-2 transition-colors hover:bg-danger/10 hover:text-danger"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                </li>
              )
            })}
          </ul>
        </Card>
      )}

      <ConfirmDialog
        open={Boolean(deleting)}
        title="Excluir música?"
        message={`A faixa “${deleting?.name ?? ''}” e os cortes salvos serão removidos.`}
        confirmLabel="Excluir"
        onClose={() => setDeleting(null)}
        onConfirm={() => void confirmDelete()}
      />
    </PageShell>
  )
}
