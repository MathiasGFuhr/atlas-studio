import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  AlertCircle,
  CalendarCheck,
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronRight,
  Film,
  Loader2,
  Smartphone,
  X,
} from 'lucide-react'
import type { ChannelVideo } from '@shared/types'
import { parseDateKey, todayDateKey } from '@shared/channelVideos'
import { getAtlasApi } from '../../lib/api'
import { onVideosChanged } from '../../lib/videoEvents'
import { cn } from '../../lib/utils'
import {
  CALENDAR_WEEKDAYS_PT,
  buildCalendarCells,
  classifyVideoMarker,
  computeCalendarFetchRange,
  computeCalendarPopoverPosition,
  countMonthScheduledVideos,
  filterScheduledPublicationVideos,
  findNextFreeDateKey,
  formatBrazilianDate,
  formatCalendarMonthTitle,
  formatFullDayHeading,
  formatShortWeekdayDate,
  groupVideosByDate,
  isSameProductionVideo,
  listOtherVideosOnDate,
  listUpcomingInMonth,
  videoStatusShortLabel,
  type CalendarPopoverPosition,
  type PublicationMarkerKind,
} from './publicationDateCalendar'

export interface PublicationDatePickerProps {
  value: string
  onChange: (nextDate: string) => void
  channelId?: string | null
  channelName?: string | null
  currentVideoId?: string | null
  currentProjectId?: string | null
  label?: string
  disabled?: boolean
  id?: string
  className?: string
  /** Oculta o resumo inline abaixo do campo (útil em layouts muito compactos). */
  hideInlineSummary?: boolean
}

const MARKER_DOT_CLASS: Record<PublicationMarkerKind, string> = {
  current: 'bg-accent',
  video: 'bg-caution',
  short: 'bg-info',
  published: 'bg-success',
}

const POPOVER_WIDTH = 404
const POPOVER_ESTIMATED_HEIGHT = 490

export function PublicationDatePicker({
  value,
  onChange,
  channelId,
  channelName,
  currentVideoId,
  currentProjectId,
  label = 'Data de publicação',
  disabled = false,
  id,
  className,
  hideInlineSummary = false,
}: PublicationDatePickerProps) {
  const api = getAtlasApi()
  const generatedId = useId()
  const fieldId = id ?? `pub-date-${generatedId}`
  const popoverId = `${fieldId}-popover`

  const initialAnchor = parseDateKey(value) ?? new Date()
  const [open, setOpen] = useState(false)
  const [viewYear, setViewYear] = useState(initialAnchor.getFullYear())
  const [viewMonth, setViewMonth] = useState(initialAnchor.getMonth())
  const [hoveredDate, setHoveredDate] = useState<string | null>(null)
  const [highlightedDate, setHighlightedDate] = useState<string | null>(null)
  const [videos, setVideos] = useState<ChannelVideo[]>([])
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState(false)
  const [revision, setRevision] = useState(0)
  const [coords, setCoords] = useState<CalendarPopoverPosition>({
    top: 0,
    left: 0,
    width: POPOVER_WIDTH,
    maxHeight: 600,
  })

  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const popoverRef = useRef<HTMLDivElement | null>(null)
  const fetchSeq = useRef(0)

  const todayKey = todayDateKey()
  const cleanChannelId = channelId?.trim() || ''

  // Sincroniza o mês exibido quando o valor muda externamente (ex.: carregamento do projeto).
  useEffect(() => {
    const parsed = parseDateKey(value)
    if (!parsed) return
    setViewYear(parsed.getFullYear())
    setViewMonth(parsed.getMonth())
  }, [value])

  // Atualiza automaticamente quando qualquer vídeo do canal é salvo/alterado.
  useEffect(() => onVideosChanged(() => setRevision((prev) => prev + 1)), [])

  const fetchRange = useMemo(
    () => computeCalendarFetchRange(viewYear, viewMonth),
    [viewYear, viewMonth],
  )

  // Carrega somente os vídeos agendados (exclui publicados) do cantor para o mês visível + horizonte de 60 dias.
  useEffect(() => {
    if (!cleanChannelId || typeof api.videos?.list !== 'function') {
      setVideos([])
      setLoading(false)
      setLoadError(false)
      return
    }
    let cancelled = false
    const seq = ++fetchSeq.current
    setLoading(true)
    setLoadError(false)
    void api.videos
      .list({
        channelId: cleanChannelId,
        from: fetchRange.from,
        to: fetchRange.to,
        excludeStatus: 'publicado',
      })
      .then((list) => {
        if (!cancelled && seq === fetchSeq.current) {
          setVideos(filterScheduledPublicationVideos(Array.isArray(list) ? list : []))
        }
      })
      .catch(() => {
        if (!cancelled && seq === fetchSeq.current) setLoadError(true)
      })
      .finally(() => {
        if (!cancelled && seq === fetchSeq.current) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [api, cleanChannelId, fetchRange.from, fetchRange.to, revision])

  const videosByDate = useMemo(() => groupVideosByDate(videos), [videos])
  const cells = useMemo(() => buildCalendarCells(viewYear, viewMonth), [viewYear, viewMonth])
  const monthCounts = useMemo(
    () => countMonthScheduledVideos(videos, viewYear, viewMonth),
    [videos, viewYear, viewMonth],
  )
  const upcomingInMonth = useMemo(
    () => listUpcomingInMonth(videos, viewYear, viewMonth, 12),
    [videos, viewYear, viewMonth],
  )
  const selectedOtherVideos = useMemo(
    () => listOtherVideosOnDate(videosByDate, value, currentVideoId, currentProjectId),
    [videosByDate, value, currentVideoId, currentProjectId],
  )
  const nextScheduledArtistVideo = useMemo(
    () =>
      videos.find(
        (v) =>
          v.scheduledDate >= todayKey &&
          v.status !== 'publicado' &&
          !isSameProductionVideo(v, currentVideoId, currentProjectId),
      ) ?? null,
    [videos, todayKey, currentVideoId, currentProjectId],
  )

  const inspectedDate = hoveredDate || value || todayKey
  const inspectedVideos = useMemo(
    () => videosByDate.get(inspectedDate) ?? [],
    [videosByDate, inspectedDate],
  )

  const updatePosition = useCallback(() => {
    const trigger = triggerRef.current
    if (!trigger) return
    const rect = trigger.getBoundingClientRect()
    const popHeight = popoverRef.current?.offsetHeight || POPOVER_ESTIMATED_HEIGHT
    const next = computeCalendarPopoverPosition({
      triggerRect: rect,
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
      popoverHeight: popHeight,
      preferredWidth: POPOVER_WIDTH,
    })
    setCoords((prev) =>
      prev.top === next.top &&
      prev.left === next.left &&
      prev.width === next.width &&
      prev.maxHeight === next.maxHeight
        ? prev
        : next,
    )
  }, [])

  // Limpa estados de hover/destaque sempre que o popover fechar.
  useEffect(() => {
    if (open) return
    setHoveredDate(null)
    setHighlightedDate(null)
  }, [open])

  // Reposiciona apenas ao abrir, trocar de mês (5 vs 6 semanas), redimensionar ou rolar a página externa.
  // Nunca reposiciona em hover de dia — a prévia tem altura fixa para impedir oscilação vertical.
  useLayoutEffect(() => {
    if (!open) return
    updatePosition()
    const onResize = () => updatePosition()
    const onScroll = (event: Event) => {
      const target = event.target as Node | null
      if (target && popoverRef.current?.contains(target)) return
      updatePosition()
    }
    window.addEventListener('resize', onResize)
    window.addEventListener('scroll', onScroll, true)
    return () => {
      window.removeEventListener('resize', onResize)
      window.removeEventListener('scroll', onScroll, true)
    }
  }, [open, updatePosition, viewMonth, viewYear])

  // Fecha com Escape (em capture para não fechar um Modal pai junto) ou clique fora sem prender foco.
  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        setOpen(false)
        triggerRef.current?.focus()
      }
    }
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node | null
      if (!target) return
      if (triggerRef.current?.contains(target)) return
      if (popoverRef.current?.contains(target)) return
      setOpen(false)
    }
    window.addEventListener('keydown', onKeyDown, true)
    document.addEventListener('mousedown', onPointerDown)
    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
      document.removeEventListener('mousedown', onPointerDown)
    }
  }, [open])

  function shiftMonth(delta: number) {
    const next = new Date(viewYear, viewMonth + delta, 1)
    setViewYear(next.getFullYear())
    setViewMonth(next.getMonth())
    setHoveredDate(null)
    setHighlightedDate(null)
  }

  function jumpToToday() {
    const now = new Date()
    setViewYear(now.getFullYear())
    setViewMonth(now.getMonth())
    onChange(todayDateKey(now))
    setOpen(false)
    triggerRef.current?.focus()
  }

  function selectNextFreeDay() {
    const nextFree = findNextFreeDateKey(videos, {
      startFromDateKey: todayKey,
      currentVideoId,
      currentProjectId,
    })
    const parsed = parseDateKey(nextFree)
    if (parsed) {
      setViewYear(parsed.getFullYear())
      setViewMonth(parsed.getMonth())
    }
    onChange(nextFree)
    setOpen(false)
    triggerRef.current?.focus()
  }

  function pickDay(dateKey: string) {
    const parsed = parseDateKey(dateKey)
    if (parsed && (parsed.getFullYear() !== viewYear || parsed.getMonth() !== viewMonth)) {
      setViewYear(parsed.getFullYear())
      setViewMonth(parsed.getMonth())
    }
    onChange(dateKey)
    setOpen(false)
    triggerRef.current?.focus()
  }

  const formattedValue = formatBrazilianDate(value)
  const weekdayPreview = value ? formatShortWeekdayDate(value) : ''
  const artistDisplayName = channelName?.trim() || ''

  const popoverNode = open
    ? createPortal(
        <div
          ref={popoverRef}
          id={popoverId}
          role="dialog"
          aria-label={`Calendário de publicação${artistDisplayName ? ` — ${artistDisplayName}` : ''}`}
          style={{
            top: coords.top,
            left: coords.left,
            width: coords.width,
            maxHeight: coords.maxHeight,
          }}
          className="fixed z-[90] overflow-y-auto rounded-2xl border border-border bg-card p-4 text-text shadow-popover transition-opacity duration-150 motion-reduce:transition-none"
        >
          {/* Cabeçalho do mês + contexto real do cantor */}
          <div className="flex items-start justify-between gap-2 pb-3">
            <div className="min-w-0">
              <p className="font-display text-base font-semibold tracking-tight text-text">
                {formatCalendarMonthTitle(viewYear, viewMonth)}
              </p>
              <p className="mt-0.5 flex items-center gap-1.5 truncate text-xs text-muted">
                {loading ? (
                  <>
                    <Loader2 className="h-3 w-3 shrink-0 animate-spin text-accent" aria-hidden />
                    <span>Carregando agenda…</span>
                  </>
                ) : loadError ? (
                  <span className="text-warning">Não foi possível ler a agenda do cantor.</span>
                ) : !cleanChannelId ? (
                  <span>Vincule um cantor para ver os vídeos agendados</span>
                ) : (
                  <>
                    <span className="truncate">
                      {artistDisplayName ? `Agenda · ${artistDisplayName}` : 'Agenda do cantor'}
                    </span>
                    <span aria-hidden className="text-muted-2">·</span>
                    <span className="shrink-0 tabular-nums text-text">
                      {monthCounts.total === 0
                        ? 'mês livre'
                        : `${monthCounts.total} no mês`}
                    </span>
                  </>
                )}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                aria-label="Mês anterior"
                onClick={() => shiftMonth(-1)}
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-border-soft bg-bg text-muted transition-colors hover:border-border-strong hover:bg-hover hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                <ChevronLeft className="h-4 w-4" aria-hidden />
              </button>
              <button
                type="button"
                aria-label="Próximo mês"
                onClick={() => shiftMonth(1)}
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-border-soft bg-bg text-muted transition-colors hover:border-border-strong hover:bg-hover hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                <ChevronRight className="h-4 w-4" aria-hidden />
              </button>
            </div>
          </div>

          {/* Dias da semana */}
          <div className="grid grid-cols-7 gap-1 pb-1.5" role="row">
            {CALENDAR_WEEKDAYS_PT.map((day) => (
              <div
                key={day}
                role="columnheader"
                className="text-center text-xs font-medium text-muted-2"
              >
                {day}
              </div>
            ))}
          </div>

          {/* Grade de dias com marcadores reais dos vídeos do cantor */}
          <div
            className="grid grid-cols-7 gap-1"
            role="grid"
            onMouseLeave={() => setHoveredDate(null)}
          >
            {cells.map((cell) => {
              const dayVideos = videosByDate.get(cell.key) ?? []
              const isSelected = cell.key === value
              const isToday = cell.key === todayKey
              const isHighlighted = cell.key === highlightedDate && !isSelected
              const isInspected = cell.key === inspectedDate && !isSelected
              const hasOtherVideo = dayVideos.some(
                (v) =>
                  v.status !== 'publicado' &&
                  v.publicationKind !== 'short' &&
                  !isSameProductionVideo(v, currentVideoId, currentProjectId),
              )
              const hasOtherShort = dayVideos.some(
                (v) =>
                  v.status !== 'publicado' &&
                  v.publicationKind === 'short' &&
                  !isSameProductionVideo(v, currentVideoId, currentProjectId),
              )
              const markers = dayVideos
                .slice(0, 3)
                .map((v) => classifyVideoMarker(v, currentVideoId, currentProjectId))
              const tooltipTitles = dayVideos
                .map((v) => `${v.publicationKind === 'short' ? '[Short] ' : ''}${v.title}`)
                .join(' · ')

              return (
                <button
                  key={cell.key}
                  type="button"
                  data-date-key={cell.key}
                  aria-pressed={isSelected}
                  aria-current={isToday ? 'date' : undefined}
                  aria-label={`${formatFullDayHeading(cell.key)}${dayVideos.length > 0 ? `, ${dayVideos.length} vídeo${dayVideos.length === 1 ? '' : 's'} agendado${dayVideos.length === 1 ? '' : 's'}` : ', dia livre'}`}
                  title={tooltipTitles || undefined}
                  onMouseEnter={() => {
                    setHighlightedDate(null)
                    setHoveredDate(cell.key)
                  }}
                  onFocus={() => {
                    setHighlightedDate(null)
                    setHoveredDate(cell.key)
                  }}
                  onClick={() => pickDay(cell.key)}
                  className={cn(
                    'relative flex h-10 flex-col items-center justify-center gap-1 rounded-xl border text-xs tabular-nums transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent motion-reduce:transition-none',
                    isSelected
                      ? 'border-accent bg-accent font-semibold text-on-accent'
                      : !cell.inMonth
                        ? 'border-transparent text-disabled/80 hover:bg-hover/60 hover:text-muted'
                        : hasOtherVideo
                          ? cn(
                              'border-caution/30 bg-caution-subtle/50 text-text hover:border-caution/60 hover:bg-caution-subtle/80',
                              isInspected && 'border-caution/65',
                              isHighlighted && 'border-caution bg-caution-subtle/90',
                            )
                          : hasOtherShort
                            ? cn(
                                'border-info/30 bg-info-subtle/45 text-text hover:border-info/60 hover:bg-info-subtle/75',
                                isInspected && 'border-info/65',
                                isHighlighted && 'border-info bg-info-subtle/85',
                              )
                            : isToday
                              ? cn(
                                  'border-accent/55 bg-elevated text-text hover:bg-hover',
                                  isHighlighted && 'border-accent bg-accent-subtle/60',
                                )
                              : cn(
                                  'border-transparent bg-bg/55 text-text hover:border-border hover:bg-hover',
                                  isHighlighted && 'border-accent/75 bg-hover',
                                ),
                  )}
                >
                  <span
                    className={cn(
                      'leading-none',
                      isToday && !isSelected && 'font-semibold text-accent',
                    )}
                  >
                    {cell.day}
                  </span>

                  {/* Indicadores visuais reais dos vídeos do cantor nesse dia */}
                  <span className="flex h-1.5 items-center justify-center gap-0.5" aria-hidden>
                    {markers.map((kind, idx) => (
                      <span
                        key={`${cell.key}-${kind}-${idx}`}
                        className={cn(
                          'h-1.5 w-1.5 rounded-full',
                          isSelected ? 'bg-on-accent/85' : MARKER_DOT_CLASS[kind],
                        )}
                      />
                    ))}
                    {dayVideos.length > 3 && (
                      <span
                        className={cn(
                          'h-1.5 w-1.5 rounded-full opacity-60',
                          isSelected ? 'bg-on-accent' : 'bg-text',
                        )}
                      />
                    )}
                  </span>
                </button>
              )
            })}
          </div>

          {/* Prévia viva do dia focado / selecionado — altura fixa quando há canal para evitar salto/tremor ao passar o mouse */}
          <div
            className={cn(
              'mt-3 flex flex-col border-t border-border-soft pt-3',
              cleanChannelId && 'h-[132px]',
            )}
            aria-live="polite"
          >
            <div className="flex shrink-0 items-center justify-between gap-2">
              <p className="truncate text-xs font-semibold text-text">
                {formatFullDayHeading(inspectedDate)}
              </p>
              {cleanChannelId ? (
                inspectedVideos.length > 0 ? (
                  <span className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-caution tabular-nums">
                    <Film className="h-3.5 w-3.5" aria-hidden />
                    {inspectedVideos.length === 1
                      ? '1 no dia'
                      : `${inspectedVideos.length} no dia`}
                  </span>
                ) : (
                  <span className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-success">
                    <Check className="h-3.5 w-3.5" aria-hidden />
                    Dia livre
                  </span>
                )
              ) : null}
            </div>

            {inspectedVideos.length > 0 ? (
              <ul className="mt-2 min-h-0 flex-1 divide-y divide-border-soft overflow-y-auto pr-0.5">
                {inspectedVideos.map((video) => {
                  const isCurrent = isSameProductionVideo(video, currentVideoId, currentProjectId)
                  const isShort = video.publicationKind === 'short'
                  return (
                    <li
                      key={video.id}
                      className="flex items-center gap-2.5 py-2 first:pt-0.5 last:pb-0"
                    >
                      <div className="h-8 w-14 shrink-0 overflow-hidden rounded-md bg-elevated">
                        {video.thumbnailDataUrl ? (
                          <img
                            src={video.thumbnailDataUrl}
                            alt=""
                            loading="lazy"
                            decoding="async"
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <div className="flex h-full w-full items-center justify-center text-muted-2">
                            {isShort ? (
                              <Smartphone className="h-3.5 w-3.5 text-info" aria-hidden />
                            ) : (
                              <Film className="h-3.5 w-3.5 text-caution" aria-hidden />
                            )}
                          </div>
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-xs font-medium text-text" title={video.title}>
                          {video.title || 'Sem título'}
                        </p>
                        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-muted">
                          <span
                            className={cn(
                              'inline-flex items-center gap-1',
                              isCurrent
                                ? 'font-medium text-accent'
                                : video.status === 'publicado'
                                  ? 'text-success'
                                  : isShort
                                    ? 'text-info'
                                    : 'text-caution',
                            )}
                          >
                            <span
                              aria-hidden
                              className={cn(
                                'h-1.5 w-1.5 rounded-full',
                                MARKER_DOT_CLASS[
                                  classifyVideoMarker(video, currentVideoId, currentProjectId)
                                ],
                              )}
                            />
                            {isCurrent
                              ? 'Este projeto'
                              : isShort
                                ? 'Short'
                                : 'Vídeo'}
                          </span>
                          <span aria-hidden className="text-muted-2">·</span>
                          <span>{videoStatusShortLabel(video.status)}</span>
                        </div>
                      </div>
                    </li>
                  )
                })}
              </ul>
            ) : cleanChannelId && upcomingInMonth.length > 0 ? (
              <div className="mt-2 flex min-h-0 flex-1 flex-col">
                <p className="shrink-0 text-xs text-muted">
                  Agendados de {artistDisplayName || 'deste cantor'} neste mês:
                </p>
                <ul
                  className="mt-1 min-h-0 flex-1 divide-y divide-border-soft overflow-y-auto pr-0.5"
                  onMouseLeave={() => setHighlightedDate(null)}
                >
                  {upcomingInMonth.map((video) => {
                    const shortDay = parseDateKey(video.scheduledDate)?.getDate()
                    const isShort = video.publicationKind === 'short'
                    return (
                      <li key={video.id}>
                        <button
                          type="button"
                          onMouseEnter={() => setHighlightedDate(video.scheduledDate)}
                          onFocus={() => setHighlightedDate(video.scheduledDate)}
                          onBlur={() => setHighlightedDate(null)}
                          onClick={() => pickDay(video.scheduledDate)}
                          title={`${formatBrazilianDate(video.scheduledDate)} — ${video.title}`}
                          className="flex w-full items-center gap-2 rounded-md px-1 py-1.5 text-left text-xs text-muted transition-colors hover:bg-hover/60 hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                        >
                          <span
                            aria-hidden
                            className={cn(
                              'h-1.5 w-1.5 shrink-0 rounded-full',
                              MARKER_DOT_CLASS[
                                classifyVideoMarker(video, currentVideoId, currentProjectId)
                              ],
                            )}
                          />
                          <span className="w-5 shrink-0 font-semibold tabular-nums text-text">
                            {String(shortDay ?? '').padStart(2, '0')}
                          </span>
                          <span className="min-w-0 flex-1 truncate text-text">
                            {video.title || 'Sem título'}
                          </span>
                          <span className="shrink-0 text-xs text-muted">
                            {isShort ? 'Short' : videoStatusShortLabel(video.status)}
                          </span>
                        </button>
                      </li>
                    )
                  })}
                </ul>
              </div>
            ) : (
              <p className="mt-1.5 text-xs text-muted">
                {cleanChannelId
                  ? 'Nenhum vídeo agendado neste mês para este cantor.'
                  : 'Escolha a data desejada no calendário acima.'}
              </p>
            )}
          </div>

          {/* Rodapé com legenda + atalhos rápidos */}
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border-soft pt-2.5">
            <div className="flex items-center gap-3 text-xs text-muted">
              <span className="inline-flex items-center gap-1">
                <span aria-hidden className="h-2 w-2 rounded-full bg-caution" />
                Vídeo
              </span>
              <span className="inline-flex items-center gap-1">
                <span aria-hidden className="h-2 w-2 rounded-full bg-info" />
                Short
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              {value && (
                <button
                  type="button"
                  onClick={() => {
                    onChange('')
                    setOpen(false)
                    triggerRef.current?.focus()
                  }}
                  className="rounded-lg px-2 py-1 text-xs font-medium text-muted transition-colors hover:bg-hover hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                >
                  Limpar
                </button>
              )}
              <button
                type="button"
                onClick={jumpToToday}
                className="rounded-lg border border-border-soft bg-bg px-2.5 py-1 text-xs font-medium text-text transition-colors hover:border-border-strong hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                Hoje
              </button>
              {cleanChannelId && (
                <button
                  type="button"
                  onClick={selectNextFreeDay}
                  className="inline-flex items-center gap-1 rounded-lg bg-accent-subtle px-2.5 py-1 text-xs font-semibold text-accent transition-colors hover:bg-accent hover:text-on-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                >
                  <CalendarCheck className="h-3.5 w-3.5" aria-hidden />
                  Próximo livre
                </button>
              )}
            </div>
          </div>
        </div>,
        document.body,
      )
    : null

  return (
    <div className={cn('min-w-0', className)}>
      {label ? (
        <label htmlFor={fieldId} className="block text-sm font-medium text-text">
          {label}
        </label>
      ) : null}

      <div className={cn('relative flex items-center', label && 'mt-1.5')}>
        {/* Input nativo sincronizado apenas para acessibilidade / formulários / automações de teste */}
        <input
          type="date"
          value={value}
          disabled={disabled}
          tabIndex={-1}
          aria-hidden="true"
          onChange={(event) => onChange(event.target.value)}
          className="sr-only"
        />

        <button
          ref={triggerRef}
          id={fieldId}
          type="button"
          disabled={disabled}
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-controls={open ? popoverId : undefined}
          onClick={() => {
            if (!disabled) setOpen((prev) => !prev)
          }}
          className={cn(
            'flex w-full min-w-0 items-center justify-between gap-2 rounded-lg border bg-bg px-3 py-2.5 text-left text-sm transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 disabled:cursor-not-allowed disabled:opacity-55 motion-reduce:transition-none',
            open
              ? 'border-accent'
              : selectedOtherVideos.length > 0
                ? 'border-caution/50 hover:border-caution'
                : 'border-border-soft hover:border-border-strong',
          )}
        >
          <span className="flex min-w-0 flex-1 items-baseline gap-2">
            {formattedValue ? (
              <>
                <span className="font-medium tabular-nums text-text">{formattedValue}</span>
                <span className="truncate text-xs text-muted">{weekdayPreview}</span>
              </>
            ) : (
              <span className="truncate text-muted-2">Escolher data de publicação</span>
            )}
          </span>
          <span className="flex shrink-0 items-center gap-1">
            {loading && open && (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-muted" aria-hidden />
            )}
            <CalendarDays
              className={cn(
                'h-4 w-4 transition-colors',
                open || formattedValue ? 'text-accent' : 'text-muted',
              )}
              aria-hidden
            />
          </span>
        </button>

        {value && !disabled && (
          <button
            type="button"
            aria-label="Limpar data de publicação"
            onClick={(event) => {
              event.stopPropagation()
              onChange('')
            }}
            className="ml-1.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border-soft bg-bg text-muted transition-colors hover:border-border-strong hover:bg-hover hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <X className="h-3.5 w-3.5" aria-hidden />
          </button>
        )}
      </div>

      {/* Linha de contexto imediato da agenda do cantor abaixo do campo */}
      {!hideInlineSummary && cleanChannelId && (
        <div className="mt-1.5 min-h-[18px]">
          {selectedOtherVideos.length > 0 ? (
            <p className="flex items-center gap-1.5 text-xs text-caution">
              <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden />
              <span className="truncate">
                {selectedOtherVideos.length === 1
                  ? `Já existe 1 agendado neste dia: ${selectedOtherVideos[0]!.title}`
                  : `Já existem ${selectedOtherVideos.length} agendados neste dia`}
              </span>
            </p>
          ) : value ? (
            <p className="flex items-center gap-1.5 text-xs text-success">
              <Check className="h-3.5 w-3.5 shrink-0" aria-hidden />
              <span>Dia livre na agenda{artistDisplayName ? ` de ${artistDisplayName}` : ''}</span>
            </p>
          ) : nextScheduledArtistVideo ? (
            <p className="truncate text-xs text-muted">
              Próximo agendado: <strong className="font-medium text-text tabular-nums">{formatShortWeekdayDate(nextScheduledArtistVideo.scheduledDate)}</strong> · {nextScheduledArtistVideo.title}
            </p>
          ) : !loading && !loadError ? (
            <p className="text-xs text-muted">Agenda livre nos próximos dias</p>
          ) : null}
        </div>
      )}

      {popoverNode}
    </div>
  )
}
