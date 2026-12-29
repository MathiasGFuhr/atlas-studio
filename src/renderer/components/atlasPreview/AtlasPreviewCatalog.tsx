import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Clapperboard,
  Clock3,
  Film,
  ImageOff,
  Loader2,
  Plus,
  Search,
  Trash2,
  Upload,
  UserRound,
  X,
} from 'lucide-react'
import type { Channel } from '@shared/types'
import type { PreviewCatalogItem, PreviewCatalogSource, PreviewProject } from '@shared/atlasPreview/contracts'
import { Card } from '../Card'
import { Button } from '../Button'
import { StatusBadge } from '../StatusBadge'
import { CatalogArtistPortrait } from '../ProjectCatalogGroups'
import { matchesCatalogSearch } from '../../lib/projectCatalogGroups'
import type { PreviewCatalogArtistGroup } from '../../lib/atlasPreviewCatalogGroups'
import { formatRelativeDate } from '../../lib/utils'
import '../../styles/projectCatalog.css'
import type { MusicInboxItem } from '@shared/musicInbox'
import { useSongPlayer } from '../../hooks/useSongPlayer'
import { SongPreview } from '../musicInbox/SongPreview'
import type { PreviewShowView } from '@shared/atlasPreview/show'
import { groupShows } from './showCreator'
import { ShowCatalogCard } from './ShowCatalogCard'
import { ShowCreatorPanel, type ShowCreatorPanelProps } from './ShowCreatorPanel'

const MODES = [
  ['manual', 'Manual'],
  ['assisted', 'Assistido'],
  ['automatic', 'Planejamento automático'],
] as const

const MODE_LABELS: Record<PreviewProject['mode'], string> = {
  manual: 'Manual',
  assisted: 'Assistido',
  automatic: 'Automático',
}

const fieldCls =
  'min-h-10 w-full rounded-lg border border-border-soft bg-input px-3 py-2 text-sm text-text placeholder:text-muted-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 disabled:opacity-45'

function formatDurationShort(sec: number): string {
  const safe = Math.max(0, Math.floor(sec))
  const m = Math.floor(safe / 60).toString().padStart(2, '0')
  const s = (safe % 60).toString().padStart(2, '0')
  return `${m}:${s}`
}

function formatDurationExact(sec: number): string {
  const safe = Math.max(0, sec)
  return `${Math.floor(safe / 60).toString().padStart(2, '0')}:${(safe % 60).toFixed(2).padStart(5, '0')}`
}

function PreviewCatalogCard({
  preview,
  busy,
  onOpen,
  onDelete,
}: {
  preview: PreviewCatalogItem
  busy: boolean
  onOpen: () => void
  onDelete: () => void
}) {
  const [failedImg, setFailedImg] = useState<string | null>(null)
  const thumbnail = preview.coverUrl ?? null
  const approved = preview.approvedRevision !== null
  const sceneCount = preview.sceneCount ?? 0
  const readyCount = preview.readySceneCount ?? 0
  const modeLabel = preview.mode ? MODE_LABELS[preview.mode] : null

  return (
    <Card
      padding="none"
      className={`project-catalog-card flex min-w-0 flex-col transition-colors hover:border-border-strong${
        preview.automationRunning || preview.videoRun ? ' project-catalog-card-active' : ''
      }`}
    >
      <button
        type="button"
        disabled={busy}
        onClick={onOpen}
        aria-label={`Abrir montagem ${preview.name} no Atlas Preview`}
        className="project-catalog-link flex min-w-0 flex-1 flex-col rounded-t-xl p-4 text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent disabled:opacity-50"
      >
        <div className="project-catalog-heading w-full">
          {thumbnail ? (
            <div className="project-catalog-cover overflow-hidden rounded-lg border border-border-soft bg-cinema-stage">
              {failedImg !== thumbnail ? (
                <img
                  src={thumbnail}
                  alt=""
                  loading="lazy"
                  decoding="async"
                  className="h-full w-full object-cover"
                  onError={() => setFailedImg(thumbnail)}
                />
              ) : (
                <div className="flex h-full w-full items-center justify-center text-muted-2">
                  <ImageOff className="h-5 w-5" aria-hidden="true" />
                </div>
              )}
            </div>
          ) : (
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-accent/25 bg-accent-subtle text-accent">
              <Clapperboard className="h-5 w-5" aria-hidden="true" />
            </div>
          )}

          <div className="min-w-0 flex-1">
            <h3
              title={preview.name}
              className="project-catalog-title line-clamp-2 break-words font-display text-base leading-tight font-semibold text-text"
            >
              {preview.name}
            </h3>
            {modeLabel && (
              <p className="mt-1 truncate text-xs leading-relaxed text-muted-2">
                Modo {modeLabel}
              </p>
            )}
          </div>
          <ArrowUpRight className="project-catalog-arrow h-4 w-4 shrink-0 text-muted-2" aria-hidden="true" />
        </div>

        <div className="project-catalog-meta text-xs text-muted">
          <StatusBadge status={approved ? 'pronto' : 'rascunho'} label={approved ? 'Aprovada' : 'Em edição'} />
          {preview.automationRunning && (
            <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-accent/15 px-2.5 py-0.5 text-xs font-medium text-accent">
              <Loader2 className="h-3 w-3 shrink-0 motion-safe:animate-spin" aria-hidden="true" />
              <span>Gerando prévia</span>
            </span>
          )}
          {preview.videoRun && (
            <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-accent/15 px-2.5 py-0.5 text-xs font-medium text-accent tabular-nums">
              <Loader2 className="h-3 w-3 shrink-0 motion-safe:animate-spin" aria-hidden="true" />
              <span>
                Gerando vídeos {preview.videoRun.ready}/{preview.videoRun.total}
              </span>
            </span>
          )}
          <span
            title={`Duração ${formatDurationExact(preview.duration)}`}
            className="inline-flex shrink-0 items-center gap-1.5 tabular-nums"
          >
            <Clock3 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            {formatDurationShort(preview.duration)}
          </span>
          {sceneCount > 0 && (
            <span className="inline-flex shrink-0 items-center gap-1.5 tabular-nums">
              <Film className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              {readyCount > 0 && readyCount < sceneCount
                ? `${readyCount}/${sceneCount} frames`
                : `${sceneCount} ${sceneCount === 1 ? 'cena' : 'cenas'}`}
            </span>
          )}
        </div>
      </button>

      <div className="project-catalog-footer border-t border-border-soft px-4 py-2">
        <time
          dateTime={preview.updatedAt}
          title={`Atualizado em ${new Date(preview.updatedAt).toLocaleString('pt-BR')}`}
          className="min-w-0 text-xs text-muted-2"
        >
          {formatRelativeDate(preview.updatedAt)}
        </time>
        <div className="ml-auto flex shrink-0 items-center gap-1">
          <Button
            variant="ghost"
            className="project-catalog-delete h-9 w-9 hover:text-danger"
            icon={<Trash2 className="h-4 w-4 shrink-0" />}
            title="Excluir montagem"
            aria-label={`Excluir montagem ${preview.name}`}
            disabled={busy}
            onClick={onDelete}
          />
          <Button variant="secondary" className="h-9 px-3 py-0 text-xs" aria-label={`Abrir ${preview.name}`} disabled={busy} onClick={onOpen}>
            Abrir
          </Button>
        </div>
      </div>
    </Card>
  )
}

export interface AtlasPreviewCreatorProps {
  open: boolean
  sources: PreviewCatalogSource[]
  channels: Channel[]
  singerId: string
  /** null: solo; texto vazio: segundo cantor ainda não escolhido. */
  secondId: string | null
  sourceId: string
  trackId: string
  mode: PreviewProject['mode']
  importLive: boolean
  /** Usar uma música que já está em um projeto. */
  existing: boolean
  /** Músicas esperando clipe, para escolher sem procurar o arquivo. */
  inbox: MusicInboxItem[]
  busy: boolean
  /** O formulário do show guarda as próprias escolhas. */
  show: ShowCreatorPanelProps
  onClose: () => void
  onChangeSinger: (id: string) => void
  onChangeSecond: (id: string | null) => void
  onChangeExisting: (val: boolean) => void
  onChangeSource: (id: string) => void
  onChangeTrack: (id: string) => void
  onChangeMode: (mode: PreviewProject['mode']) => void
  onChangeImportLive: (val: boolean) => void
  onImportMusic: () => void
  onCreatePreview: () => void
}

const linkCls =
  'rounded text-xs font-medium text-accent underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 disabled:opacity-45'

function PreviewCreatorPanel({
  open,
  sources,
  channels,
  singerId,
  secondId,
  sourceId,
  trackId,
  mode,
  importLive,
  existing,
  inbox,
  busy,
  show,
  onClose,
  onChangeSinger,
  onChangeSecond,
  onChangeExisting,
  onChangeSource,
  onChangeTrack,
  onChangeMode,
  onChangeImportLive,
  onImportMusic,
  onCreatePreview,
}: AtlasPreviewCreatorProps) {
  const [kind, setKind] = useState<'song' | 'show'>('song')
  useEffect(() => {
    if (!open) return
    setKind('song')
  }, [open])
  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, busy, onClose])

  if (!open) return null

  const waiting = inbox.filter((item) => item.status === 'todo' && (!singerId || item.channelId === singerId))
  const currentSource = sources.find((s) => s.id === sourceId)
  const imported = !existing && Boolean(currentSource)
  const chosenSong = waiting.find((item) => item.projectId === sourceId)
  // Com a música escolhida, as outras saem da tela; "Trocar" traz a lista de volta.
  const songs = chosenSong ? [chosenSong] : imported ? [] : waiting
  const canSubmit = Boolean(currentSource?.tracks.some((t) => t.id === trackId)) && secondId !== ''

  return (
    <Card className="mb-6 space-y-4">
      <div className="flex items-center justify-between gap-3">
        <h2 className="font-display text-base font-semibold text-text">Novo clipe</h2>
        <button
          type="button"
          aria-label="Fechar Novo clipe"
          disabled={busy}
          onClick={onClose}
          className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-muted transition-colors hover:bg-hover hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      <fieldset className="flex flex-wrap gap-2">
        <legend className="sr-only">Quantas músicas</legend>
        {([['song', 'Uma música'], ['show', 'Show com várias']] as const).map(([id, label]) => (
          <label
            key={id}
            className="inline-flex min-h-9 cursor-pointer items-center rounded-full border border-border px-4 text-sm font-medium text-muted transition-colors hover:text-text has-checked:border-transparent has-checked:bg-text has-checked:text-bg has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-accent has-disabled:opacity-45"
          >
            <input type="radio" name="preview-kind" className="sr-only" checked={kind === id} disabled={busy} onChange={() => setKind(id)} />
            {label}
          </label>
        ))}
      </fieldset>

      {kind === 'show' ? <ShowCreatorPanel {...show} /> : <>
      <div className="grid grid-cols-1 items-end gap-3 md:grid-cols-2">
        {!existing && (
          <label className="flex min-w-0 flex-col gap-1.5">
            <span className="text-xs font-medium text-muted">Quem canta</span>
            <select value={singerId} disabled={busy || imported} onChange={(e) => onChangeSinger(e.target.value)} className={fieldCls}>
              <option value="">Escolher cantor</option>
              {channels.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
        )}
        {existing && (
          <>
            <label className="flex min-w-0 flex-col gap-1.5">
              <span className="text-xs font-medium text-muted">Projeto</span>
              <select value={sourceId} disabled={busy} onChange={(e) => onChangeSource(e.target.value)} className={fieldCls}>
                <option value="">{sources.length ? 'Escolher projeto' : 'Nenhum projeto ainda'}</option>
                {sources.map((s) => (
                  <option key={s.id} value={s.id}>
                    {`${s.channelName ?? 'Sem canal'} · ${s.name}${s.tracks.length ? '' : ' (sem música)'}`}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex min-w-0 flex-col gap-1.5">
              <span className="text-xs font-medium text-muted">Música</span>
              <select
                value={trackId}
                disabled={busy || !currentSource?.tracks.length}
                onChange={(e) => onChangeTrack(e.target.value)}
                className={fieldCls}
              >
                <option value="">{currentSource && !currentSource.tracks.length ? 'Nenhuma música importada' : 'Escolher música'}</option>
                {currentSource?.tracks.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex min-w-0 flex-col gap-1.5">
              <span className="text-xs font-medium text-muted">Modo</span>
              <select value={mode} disabled={busy} onChange={(e) => onChangeMode(e.target.value as PreviewProject['mode'])} className={fieldCls}>
                {MODES.map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </select>
            </label>
          </>
        )}
        {secondId === null ? (
          <div>
            <Button type="button" variant="secondary" disabled={busy} icon={<Plus className="h-4 w-4" />} onClick={() => onChangeSecond('')}>
              Adicionar cantor
            </Button>
          </div>
        ) : (
          <div className="flex min-w-0 items-end gap-2">
            <label className="flex min-w-0 flex-1 flex-col gap-1.5">
              <span className="text-xs font-medium text-muted">Segundo cantor</span>
              <select value={secondId} disabled={busy} onChange={(e) => onChangeSecond(e.target.value)} className={fieldCls}>
                <option value="">Escolher cantor</option>
                {channels
                  .filter((c) => c.id !== (currentSource?.channelId ?? singerId))
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
              </select>
            </label>
            <Button type="button" variant="ghost" disabled={busy} aria-label="Remover segundo cantor" onClick={() => onChangeSecond(null)}>
              Remover
            </Button>
          </div>
        )}
      </div>

      {!existing && songs.length > 0 && (
        <InboxPicker items={songs} selectedId={sourceId} busy={busy} onPick={onChangeSource} />
      )}

      {existing ? (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
          {currentSource && (
            <Button type="button" variant="secondary" disabled={busy} icon={<Upload className="h-4 w-4" />} onClick={onImportMusic}>
              Importar outra música neste projeto
            </Button>
          )}
          <label className="inline-flex items-center gap-2 text-xs text-muted">
            <input
              type="checkbox"
              checked={importLive}
              disabled={busy || !trackId}
              onChange={(e) => onChangeImportLive(e.target.checked)}
              className="h-4 w-4 accent-[var(--color-accent)]"
            />
            <span>Copiar direção e frames salvos do Live Director</span>
          </label>
        </div>
      ) : chosenSong ? null : imported ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p role="status" className="text-sm text-text">
            Projeto: <strong className="font-semibold">{currentSource?.name}</strong>
          </p>
          <Button type="button" variant="secondary" disabled={busy} onClick={() => onChangeSource('')}>
            Trocar
          </Button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-3">
          <Button type="button" disabled={busy || !singerId} icon={<Upload className="h-4 w-4" />} onClick={onImportMusic}>
            Importar música
          </Button>
          <p className="text-xs text-muted">O projeto recebe o nome da música.</p>
        </div>
      )}

      {secondId !== null && (
        <p className="max-w-[70ch] text-xs text-muted">
          O Antigravity vai ouvir a música para descobrir quem canta cada verso. O áudio é enviado ao Google.
        </p>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
        {imported ? (
          <span />
        ) : (
          <button type="button" className={linkCls} disabled={busy} onClick={() => onChangeExisting(!existing)}>
            {existing ? 'Importar uma música nova' : 'Usar uma música já importada'}
          </button>
        )}
        <Button type="button" disabled={busy || !canSubmit} icon={<Plus className="h-4 w-4" />} onClick={onCreatePreview}>
          {busy ? 'Aguarde…' : 'Criar clipe'}
        </Button>
      </div>
      </>}
    </Card>
  )
}

function InboxPicker({ items, selectedId, busy, onPick }: { items: MusicInboxItem[]; selectedId: string; busy: boolean; onPick: (projectId: string) => void }) {
  const [failed, setFailed] = useState(false)
  const player = useSongPlayer(useCallback(() => setFailed(true), []))
  const chosen = items.some((item) => item.projectId === selectedId)
  function pick(item: MusicInboxItem) {
    // A música que tocava sai da tela junto com a lista: não pode continuar sem botão de pausa.
    if (player.trackId !== item.trackId) player.stop()
    onPick(item.projectId === selectedId ? '' : item.projectId)
  }
  return (
    <section className="space-y-2">
      <h3 className="text-xs font-medium text-muted">{chosen ? 'Música' : 'Projetos a fazer'}</h3>
      {failed && <p role="alert" className="text-xs text-danger">Não foi possível tocar a música.</p>}
      <ul className="max-h-72 divide-y divide-border-soft overflow-y-auto rounded-lg border border-border-soft px-3">
        {items.map((item) => (
          <li key={item.id} className="flex items-center gap-3 py-2">
            <SongPreview player={player} trackId={item.trackId} name={`${item.name} · ${item.channelName}`} duration={item.duration} />
            <Button type="button" variant="secondary" disabled={busy} aria-label={`${chosen ? 'Trocar' : 'Usar'} ${item.name}`} onClick={() => pick(item)}>
              {chosen ? 'Trocar' : 'Usar'}
            </Button>
          </li>
        ))}
      </ul>
    </section>
  )
}

export interface AtlasPreviewCatalogProps {
  groups: PreviewCatalogArtistGroup[]
  shows: PreviewShowView[]
  selectedGroupKey: string | null
  loading: boolean
  /** A lista nem chegou a carregar: mostra só o erro, nunca "nenhum cantor". */
  loadFailed: string
  onRetry: () => void
  busy: boolean
  error: string
  notice: string
  creator: AtlasPreviewCreatorProps
  onSelectArtist: (groupKey: string) => void
  onBackToArtists: () => void
  onOpenPreview: (preview: PreviewCatalogItem, groupKey: string) => void
  onDeletePreview: (preview: PreviewCatalogItem) => void
  onOpenShow: (view: PreviewShowView, groupKey: string) => void
  onDeleteShow: (view: PreviewShowView) => void
  onOpenCreator: () => void
  onGoToChannels: () => void
}

/**
 * Hub de Cantores e Montagens do Atlas Preview — espelha exatamente a organização
 * visual das telas Projetos e Live Director (1º escolha o cantor → 2º abra ou crie as montagens).
 */
export function AtlasPreviewCatalog({
  groups,
  shows,
  selectedGroupKey,
  loading,
  loadFailed,
  onRetry,
  busy,
  error,
  notice,
  creator,
  onSelectArtist,
  onBackToArtists,
  onOpenPreview,
  onDeletePreview,
  onOpenShow,
  onDeleteShow,
  onOpenCreator,
  onGoToChannels,
}: AtlasPreviewCatalogProps) {
  const scope = selectedGroupKey ?? ''
  const [search, setSearch] = useState({ scope: '', value: '' })
  const titleRef = useRef<HTMLHeadingElement>(null)
  const query = search.scope === scope ? search.value : ''

  const selected = useMemo(
    () => (selectedGroupKey !== null ? groups.find((g) => g.key === selectedGroupKey) : undefined),
    [groups, selectedGroupKey],
  )

  const visibleArtists = useMemo(
    () => groups.filter((group) => matchesCatalogSearch(query, group.name)),
    [groups, query],
  )

  const visibleCards = useMemo(
    () =>
      groupShows(selected?.previews ?? [], shows).filter((card) =>
        card.kind === 'clip'
          ? matchesCatalogSearch(query, card.preview.name, card.preview.channelName)
          : matchesCatalogSearch(query, card.view.show.name, ...card.previews.map((preview) => preview.name)),
      ),
    [selected, shows, query],
  )
  const selectedCount = groupShows(selected?.previews ?? [], shows).length

  useEffect(() => {
    if (!loading) titleRef.current?.focus({ preventScroll: true })
  }, [selectedGroupKey, loading])

  const renderSearchField = (extraClassName = '') => (
    <div className={extraClassName ? `catalog-search relative ${extraClassName}` : 'catalog-search relative'}>
      <Search
        className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-2"
        aria-hidden="true"
      />
      <input
        value={query}
        aria-label={selected ? 'Buscar montagens' : 'Buscar cantor'}
        onChange={(event) => setSearch({ scope, value: event.target.value })}
        placeholder={selected ? 'Buscar montagens...' : 'Buscar cantor...'}
        className="h-10 w-full rounded-xl border border-border bg-input pl-10 pr-3 text-sm text-text placeholder:text-muted-2 focus:border-accent/55 focus:outline-none"
      />
    </div>
  )

  return (
    <div
      className={
        selected
          ? 'artist-catalog-workspace artist-catalog-projects w-full min-w-0'
          : 'artist-catalog-workspace w-full min-w-0'
      }
    >
      {selectedGroupKey !== null && (
        <button type="button" onClick={onBackToArtists} className="catalog-back-link">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Todos os cantores
        </button>
      )}

      {error && (
        <div
          role="alert"
          className="mb-4 rounded-xl border border-danger/40 bg-danger-subtle px-4 py-3 text-sm text-text"
        >
          {error}
        </div>
      )}
      {notice && (
        <div
          role="status"
          className="mb-4 rounded-xl border border-success/35 bg-success-subtle px-4 py-3 text-sm text-success"
        >
          {notice}
        </div>
      )}

      {loading ? (
        <p role="status" className="inline-flex items-center gap-2 py-10 text-sm text-muted">
          <Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" />
          Carregando cantores…
        </p>
      ) : loadFailed ? (
        <Card className="flex flex-col items-center gap-3 py-12 text-center" role="alert">
          <p className="text-sm font-medium text-text">Não foi possível carregar suas montagens</p>
          <p className="text-sm text-muted">{loadFailed}</p>
          <Button variant="secondary" onClick={onRetry}>Tentar de novo</Button>
        </Card>
      ) : selectedGroupKey !== null && !selected ? (
        <Card className="space-y-2">
          <h1 ref={titleRef} tabIndex={-1} className="font-display text-xl text-text">
            Cantor não encontrado
          </h1>
          <p className="text-sm text-muted">Volte à galeria para selecionar outro cantor.</p>
        </Card>
      ) : selected ? (
        <>
          <header className="catalog-singer-header">
            <CatalogArtistPortrait group={selected} compact />
            <div className="catalog-singer-title">
              <h1 ref={titleRef} tabIndex={-1} title={selected.name}>
                {selected.name}
              </h1>
              <p>
                {selectedCount}{' '}
                {selectedCount === 1 ? 'montagem' : 'montagens'} no Atlas Preview
              </p>
            </div>
          </header>

          <div className="catalog-project-toolbar">
            {renderSearchField()}
            <Button icon={<Plus className="h-4 w-4" />} disabled={busy} onClick={onOpenCreator}>
              Novo clipe
            </Button>
          </div>

          <PreviewCreatorPanel {...creator} />

          {visibleCards.length > 0 ? (
            <div className="project-catalog-grid" aria-label={`Montagens de ${selected.name}`}>
              {visibleCards.map((card) => card.kind === 'show' ? (
                <ShowCatalogCard
                  key={card.view.show.id}
                  view={card.view}
                  previews={card.previews}
                  updatedAt={card.updatedAt}
                  busy={busy}
                  onOpen={() => onOpenShow(card.view, selected.key)}
                  onDelete={() => onDeleteShow(card.view)}
                />
              ) : (
                <PreviewCatalogCard
                  key={card.preview.id}
                  preview={card.preview}
                  busy={busy}
                  onOpen={() => onOpenPreview(card.preview, selected.key)}
                  onDelete={() => onDeletePreview(card.preview)}
                />
              ))}
            </div>
          ) : (
            <Card className="flex flex-col items-center gap-3 py-12 text-center">
              <Clapperboard className="h-8 w-8 text-muted-2" aria-hidden="true" />
              <p className="text-sm font-medium text-text">
                {query.trim()
                  ? 'Nenhuma montagem encontrada'
                  : `Nenhuma montagem criada para ${selected.name} ainda`}
              </p>
              {!query.trim() && !creator.open && (
                <Button icon={<Plus className="h-4 w-4" />} disabled={busy} onClick={onOpenCreator}>
                  Criar primeiro Preview
                </Button>
              )}
            </Card>
          )}
        </>
      ) : (
        <>
          <header className="catalog-gallery-header">
            <div className="min-w-0">
              <h1 ref={titleRef} tabIndex={-1}>
                Atlas Preview
              </h1>
              <p>Selecione um cantor para abrir ou criar suas montagens antes de gerar qualquer vídeo.</p>
            </div>
            <div className="flex w-full flex-wrap items-center justify-end gap-2.5 sm:w-auto sm:flex-nowrap">
              {renderSearchField('sm:w-72 sm:flex-none')}
              <Button icon={<Plus className="h-4 w-4" />} disabled={busy} onClick={onOpenCreator}>
                Novo clipe
              </Button>
            </div>
          </header>

          <PreviewCreatorPanel {...creator} />

          {visibleArtists.length > 0 ? (
            <div className="catalog-artist-grid" aria-label="Cantores do Atlas Preview">
              {visibleArtists.map((group) => {
                const count = groupShows(group.previews, shows).length
                const generating = group.previews.some((preview) => preview.videoRun)
                return (
                  <button
                    key={group.key}
                    type="button"
                    onClick={() => onSelectArtist(group.key)}
                    className="catalog-artist-card text-left"
                    data-channel-key={group.key}
                    aria-label={`Abrir montagens de ${group.name} — ${count} ${count === 1 ? 'montagem' : 'montagens'}${generating ? ', gerando vídeos' : ''}`}
                  >
                    <CatalogArtistPortrait group={group} />
                    <div className="catalog-artist-info">
                      <div className="catalog-artist-text">
                        <h2 title={group.name}>{group.name}</h2>
                        <p>
                          {count} {count === 1 ? 'montagem' : 'montagens'}
                          {generating && (
                            <span className="ml-2 inline-flex items-center gap-1 text-accent">
                              <Loader2 className="h-3 w-3 shrink-0 motion-safe:animate-spin" aria-hidden="true" />
                              Gerando vídeos
                            </span>
                          )}
                        </p>
                      </div>
                      <ArrowRight className="catalog-artist-arrow" aria-hidden="true" />
                    </div>
                  </button>
                )
              })}
            </div>
          ) : (
            <Card className="flex flex-col items-center gap-3 py-12 text-center">
              <UserRound className="h-8 w-8 text-muted-2" aria-hidden="true" />
              <p className="text-sm font-medium text-text">
                {query.trim() ? 'Nenhum cantor encontrado' : 'Nenhum cantor cadastrado'}
              </p>
              {!query.trim() && (
                <Button variant="secondary" onClick={onGoToChannels}>
                  Cadastrar cantor
                </Button>
              )}
            </Card>
          )}
        </>
      )}
    </div>
  )
}
