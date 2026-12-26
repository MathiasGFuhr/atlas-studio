import { useCallback, useEffect, useRef, useState } from 'react'
import { AlertTriangle, CheckCircle2, Film, FolderOpen, Loader2, Play, Scissors } from 'lucide-react'
import { isExportJobInFlight } from '@shared/editor/exportJob'
import {
  EDITOR_EXPORT_RESOLUTIONS,
  EDITOR_EXPORT_RESOLUTION_LABEL,
  editorOutputSize,
  formatDuration,
  formatTimecode,
  type EditorAspect,
  type EditorTimeline,
  type EditorExportFormat,
  type EditorExportResolution,
} from '@shared/editor/types'
import { describeExportWarnings, exportWarnings } from '@shared/editor/exportWarnings'
import type { ShortSelectionRange } from '@shared/editor/shortSelection'
import { Button } from '../Button'
import { Modal } from '../Modal'
import { getAtlasApi } from '../../lib/api'
import { dirnameOf } from '../../lib/editor/editorMedia'
import { exportFileName, formatExportTimestamp } from './editorExportStatus'
import { useEditorExport } from '../../hooks/useEditorExport'
import { cn } from '../../lib/utils'

type ExportMode = 'single' | 'clips'
type ExportScope = 'full' | 'range'

export function ExportModal({
  open,
  projectId,
  projectName,
  aspect,
  duration,
  fps = 30,
  videoClipCount,
  timeline,
  selectedVideoClipIds,
  selectedRange = null,
  defaultScope = 'full',
  rangeAspect = '16:9',
  lastExportPath,
  lastExportAt,
  onBeforeExport,
  onClose,
}: {
  open: boolean
  projectId: string
  projectName: string
  aspect: EditorAspect
  duration: number
  fps?: number
  videoClipCount: number
  timeline: EditorTimeline
  selectedVideoClipIds: string[]
  selectedRange?: ShortSelectionRange | null
  defaultScope?: ExportScope
  rangeAspect?: EditorAspect
  lastExportPath?: string | null
  lastExportAt?: string | null
  /** Garante que a timeline atual está salva antes de renderizar. */
  onBeforeExport: () => Promise<void>
  onClose: () => void
}) {
  const api = getAtlasApi()
  const editorExport = useEditorExport()
  const [mode, setMode] = useState<ExportMode>('single')
  const [scope, setScope] = useState<ExportScope>('full')
  const [resolution, setResolution] = useState<EditorExportResolution>(1080)
  const [format, setFormat] = useState<EditorExportFormat>('mp4')
  const [videoOnly, setVideoOnly] = useState(false)
  const [maxQuality, setMaxQuality] = useState(false)
  const [keepClipAudio, setKeepClipAudio] = useState(true)
  const [onlySelectedClips, setOnlySelectedClips] = useState(false)
  const [includeClosingOutro, setIncludeClosingOutro] = useState(true)
  const wasOpenRef = useRef(false)
  const autoCloseArmedRef = useRef(false)

  const job = editorExport.jobFor(projectId)
  const status = job?.status ?? null
  const picking = status === 'picking'
  const rendering = status === 'rendering'
  const running = picking || rendering
  const done = status === 'done' && Boolean(job?.outputPath)
  const failed = status === 'failed'
  const outputPath = done ? (job?.outputPath ?? null) : null
  const activeMode = running || done || failed ? (job?.mode ?? mode) : mode
  const hasSelectedRange = Boolean(selectedRange && selectedRange.end - selectedRange.start >= 0.1)
  const activeScope: ExportScope = hasSelectedRange && scope === 'range' ? 'range' : 'full'
  const isRangeExport = activeMode === 'single' && activeScope === 'range' && Boolean(selectedRange)
  const effectiveAspect: EditorAspect = isRangeExport ? rangeAspect : aspect
  const effectiveDuration =
    isRangeExport && selectedRange ? Math.max(0, selectedRange.end - selectedRange.start) : duration

  const warnings =
    open && activeMode === 'single' && !running && !done
      ? describeExportWarnings(exportWarnings(timeline, isRangeExport ? selectedRange : null))
      : []

  useEffect(() => {
    editorExport.setModalOpen(projectId, open)
    return () => editorExport.setModalOpen(projectId, false)
  }, [editorExport, open, projectId])

  useEffect(() => {
    const justOpened = open && !wasOpenRef.current
    wasOpenRef.current = open
    if (!justOpened) return

    autoCloseArmedRef.current = false
    if (job && !isExportJobInFlight(job)) {
      editorExport.dismissJob(projectId)
    }
    if (!isExportJobInFlight(job)) {
      if (selectedVideoClipIds.length === 0 || selectedVideoClipIds.length >= videoClipCount) {
        setOnlySelectedClips(false)
      }
      if (hasSelectedRange && defaultScope === 'range') {
        setMode('single')
        setScope('range')
      } else {
        setScope('full')
      }
    } else if (job) {
      setMode(job.mode)
      if (job.mode === 'single') {
        setScope(job.isRange && hasSelectedRange ? 'range' : 'full')
      }
    }
  }, [
    defaultScope,
    editorExport,
    hasSelectedRange,
    job,
    open,
    projectId,
    selectedVideoClipIds.length,
    videoClipCount,
  ])

  useEffect(() => {
    if (!open || !autoCloseArmedRef.current) return
    if (status === 'rendering') {
      autoCloseArmedRef.current = false
      onClose()
    } else if (status === null || status === 'failed') {
      autoCloseArmedRef.current = false
    }
  }, [onClose, open, status])

  const handleClose = useCallback(() => {
    if (picking) return
    if (done || failed) editorExport.dismissJob(projectId)
    onClose()
  }, [done, editorExport, failed, onClose, picking, projectId])

  async function start() {
    autoCloseArmedRef.current = true
    if (mode === 'clips') {
      const useSelection =
        onlySelectedClips &&
        selectedVideoClipIds.length > 0 &&
        selectedVideoClipIds.length < videoClipCount
      await editorExport.startExport({
        mode: 'clips',
        projectId,
        projectName,
        clipIds: useSelection ? selectedVideoClipIds : undefined,
        stripAudio: !keepClipAudio,
        maxQuality,
        onBeforeExport,
      })
      return
    }
    await editorExport.startExport({
      mode: 'single',
      projectId,
      projectName,
      resolution,
      format,
      videoOnly,
      maxQuality: maxQuality || videoOnly,
      ...(isRangeExport && selectedRange
        ? {
            startSec: selectedRange.start,
            endSec: selectedRange.end,
            aspect: effectiveAspect,
            includeClosingOutro,
          }
        : {}),
      onBeforeExport,
    })
  }

  const canFilterSelection =
    selectedVideoClipIds.length > 0 && selectedVideoClipIds.length < videoClipCount
  const clipsToExportCount =
    onlySelectedClips && canFilterSelection ? selectedVideoClipIds.length : videoClipCount

  return (
    <Modal
      open={open}
      title="Exportar vídeo"
      onClose={handleClose}
      footer={
        done ? (
          activeMode === 'clips' ? (
            <>
              <Button variant="secondary" onClick={handleClose}>
                Fechar
              </Button>
              <Button
                icon={<FolderOpen className="h-4 w-4" />}
                onClick={() => {
                  if (outputPath) void api.system.openPath(outputPath)
                }}
              >
                Abrir pasta
              </Button>
            </>
          ) : (
            <>
              <Button variant="secondary" onClick={handleClose}>
                Fechar
              </Button>
              <Button
                variant="secondary"
                icon={<FolderOpen className="h-4 w-4" />}
                onClick={() => {
                  if (outputPath) void api.system.openPath(dirnameOf(outputPath))
                }}
              >
                Abrir pasta
              </Button>
              <Button
                icon={<Play className="h-4 w-4" />}
                onClick={() => {
                  if (outputPath) void api.system.openPath(outputPath)
                }}
              >
                Assistir
              </Button>
            </>
          )
        ) : rendering ? (
          <Button variant="secondary" onClick={handleClose}>
            Continuar em segundo plano
          </Button>
        ) : picking ? (
          <>
            <Button variant="secondary" disabled onClick={handleClose}>
              Cancelar
            </Button>
            <Button disabled>Preparando destino...</Button>
          </>
        ) : (
          <>
            <Button variant="secondary" onClick={handleClose}>
              Cancelar
            </Button>
            <Button
              disabled={mode === 'clips' ? clipsToExportCount <= 0 : effectiveDuration <= 0}
              onClick={() => void start()}
            >
              {mode === 'clips'
                ? 'Exportar cenas'
                : isRangeExport
                  ? `Exportar trecho ${effectiveAspect}`
                  : lastExportPath
                    ? 'Exportar nova versão'
                    : 'Exportar vídeo'}
            </Button>
          </>
        )
      }
    >
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-2 rounded-xl border border-border-soft bg-elevated p-1">
          <button
            type="button"
            disabled={running}
            onClick={() => {
              if (done || failed) editorExport.dismissJob(projectId)
              setMode('single')
            }}
            className={cn(
              'flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition-colors disabled:opacity-60',
              activeMode === 'single'
                ? 'bg-accent text-on-accent shadow-sm'
                : 'text-muted hover:text-text',
            )}
          >
            <Film className="h-3.5 w-3.5" />
            Vídeo único
          </button>
          <button
            type="button"
            disabled={running}
            onClick={() => {
              if (done || failed) editorExport.dismissJob(projectId)
              setMode('clips')
            }}
            className={cn(
              'flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition-colors disabled:opacity-60',
              activeMode === 'clips'
                ? 'bg-accent text-on-accent shadow-sm'
                : 'text-muted hover:text-text',
            )}
          >
            <Scissors className="h-3.5 w-3.5" />
            Cenas cortadas (CapCut)
          </button>
        </div>

        {warnings.length ? (
          <div role="status" className="flex items-start gap-2 rounded-xl border border-warning/40 bg-surface px-3 py-2.5">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
            <div className="min-w-0">
              <p className="text-xs font-semibold text-ivory">Confira antes de exportar</p>
              {warnings.map((warning) => (
                <p key={warning} className="text-xs leading-snug text-muted">{warning}</p>
              ))}
            </div>
          </div>
        ) : null}

        {lastExportPath && !isRangeExport && !done && !running && !failed ? (
          <div
            data-testid="export-modal-already-exported"
            className="space-y-2.5 rounded-xl border border-success/35 bg-success-subtle/70 px-3.5 py-3"
          >
            <div className="flex items-start gap-2.5">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden />
              <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold text-text">Este vídeo já foi exportado</p>
                <p className="mt-0.5 truncate text-xs text-muted" title={lastExportPath}>
                  {exportFileName(lastExportPath)}
                  {formatExportTimestamp(lastExportAt)
                    ? ` · ${formatExportTimestamp(lastExportAt)}`
                    : ''}
                </p>
                <p className="mt-1 text-xs leading-relaxed text-muted">
                  Exportar novamente cria uma nova versão sem sobrescrever o arquivo anterior.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 pl-6">
              <button
                type="button"
                onClick={() => void api.system.openPath(dirnameOf(lastExportPath))}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-elevated px-2.5 text-xs font-medium text-text transition-colors hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                <FolderOpen className="h-3.5 w-3.5 text-muted" aria-hidden />
                Abrir pasta
              </button>
              <button
                type="button"
                onClick={() => void api.system.openPath(lastExportPath)}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-elevated px-2.5 text-xs font-medium text-text transition-colors hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                <Play className="h-3.5 w-3.5 text-success" aria-hidden />
                Assistir
              </button>
            </div>
          </div>
        ) : null}

        {!done && !failed && (
          <p className="flex items-center gap-2 text-xs text-muted">
            <FolderOpen className="h-4 w-4 shrink-0" aria-hidden />
            <span>Destino automático: pasta do projeto / <strong className="font-medium text-text">Exportação</strong></span>
          </p>
        )}

        {activeMode === 'single' ? (
          <>
            {hasSelectedRange && selectedRange ? (
              <div data-testid="export-modal-scope">
                <p className="mb-2 text-xs font-semibold text-muted-2">Escopo</p>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={running}
                    onClick={() => setScope('full')}
                    className={cn(
                      'rounded-xl border px-3 py-2.5 text-left transition-colors disabled:opacity-60',
                      activeScope === 'full'
                        ? 'border-accent/60 bg-accent-subtle'
                        : 'border-border-soft bg-surface hover:border-border-strong',
                    )}
                  >
                    <p className={cn('text-xs font-semibold', activeScope === 'full' ? 'text-accent' : 'text-ivory')}>
                      Vídeo completo
                    </p>
                    <p className="mt-0.5 text-xs tabular-nums text-muted-2">
                      {formatDuration(duration)} · {aspect}
                    </p>
                  </button>
                  <button
                    type="button"
                    disabled={running}
                    onClick={() => setScope('range')}
                    className={cn(
                      'rounded-xl border px-3 py-2.5 text-left transition-colors disabled:opacity-60',
                      activeScope === 'range'
                        ? 'border-accent/60 bg-accent-subtle'
                        : 'border-border-soft bg-surface hover:border-border-strong',
                    )}
                  >
                    <p className={cn('text-xs font-semibold', activeScope === 'range' ? 'text-accent' : 'text-ivory')}>
                      Trecho selecionado · {rangeAspect}
                    </p>
                    <p className="mt-0.5 font-mono text-xs tabular-nums text-muted-2">
                      {formatTimecode(selectedRange.start, fps)} → {formatTimecode(selectedRange.end, fps)}
                    </p>
                  </button>
                </div>
              </div>
            ) : null}

            <div>
              <p className="mb-2 text-xs font-semibold text-muted-2">Formato</p>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={running}
                  onClick={() => setFormat('mp4')}
                  className={cn(
                    'rounded-xl border px-3 py-2.5 text-left transition-colors disabled:opacity-60',
                    format === 'mp4'
                      ? 'border-accent/60 bg-accent-subtle'
                      : 'border-border-soft bg-surface hover:border-border-strong',
                  )}
                >
                  <p className={cn('text-xs font-semibold', format === 'mp4' ? 'text-accent' : 'text-ivory')}>
                    MP4 · H.264
                  </p>
                  <p className="mt-0.5 text-xs text-muted-2">Vídeo final composto universal</p>
                </button>
                <button
                  type="button"
                  disabled={running}
                  onClick={() => setFormat('mov-alpha')}
                  className={cn(
                    'rounded-xl border px-3 py-2.5 text-left transition-colors disabled:opacity-60',
                    format === 'mov-alpha'
                      ? 'border-accent/60 bg-accent-subtle'
                      : 'border-border-soft bg-surface hover:border-border-strong',
                  )}
                >
                  <p className={cn('text-xs font-semibold', format === 'mov-alpha' ? 'text-accent' : 'text-ivory')}>
                    MOV · Transparente (Alpha)
                  </p>
                  <p className="mt-0.5 text-xs text-muted-2">ProRes 4444 com fundo transparente</p>
                </button>
              </div>
            </div>

            <div>
              <p className="mb-2 text-xs font-semibold text-muted-2">Resolução</p>
              <div className="grid grid-cols-2 gap-2">
                {EDITOR_EXPORT_RESOLUTIONS.map((value) => {
                  const size = editorOutputSize(effectiveAspect, value)
                  return (
                    <button
                      key={value}
                      type="button"
                      disabled={running}
                      onClick={() => setResolution(value)}
                      className={cn(
                        'rounded-xl border px-3 py-3 text-left transition-colors disabled:opacity-60',
                        resolution === value
                          ? 'border-accent/60 bg-accent-subtle'
                          : 'border-border-soft bg-surface hover:border-border-strong',
                      )}
                    >
                      <p className={cn('text-sm font-semibold', resolution === value ? 'text-accent' : 'text-ivory')}>
                        {EDITOR_EXPORT_RESOLUTION_LABEL[value]} · {value}p
                      </p>
                      <p className="mt-0.5 text-xs tabular-nums text-muted-2">
                        {size.width}×{size.height} · {format === 'mov-alpha' ? 'MOV ProRes 4444' : 'MP4 H.264'}
                      </p>
                    </button>
                  )
                })}
              </div>
              {(resolution === 1440 || resolution === 2160) && (
                <p className="mt-2 text-xs leading-relaxed text-muted-2">
                  Se a mídia original for menor, o Atlas amplia com Lanczos. O ideal é gravar/exportar a fonte já em
                  alta resolução.
                </p>
              )}
            </div>

            <div className="space-y-2 rounded-xl border border-border-soft bg-surface p-3">
              {isRangeExport && format === 'mp4' ? (
                <label className="flex cursor-pointer items-start gap-2.5 pb-1">
                  <input
                    type="checkbox"
                    disabled={running}
                    checked={includeClosingOutro}
                    onChange={(event) => setIncludeClosingOutro(event.target.checked)}
                    className="mt-0.5 h-4 w-4 accent-[var(--color-accent)]"
                  />
                  <span className="min-w-0">
                    <span className="block text-xs font-semibold text-ivory">
                      Encerramento com fade e chamada para o canal
                    </span>
                    <span className="mt-0.5 block text-xs leading-snug text-muted-2">
                      Aplica fade na música e na imagem com aviso único de música completa e inscrição (varia a cada exportação).
                    </span>
                  </span>
                </label>
              ) : null}
              <label className="flex cursor-pointer items-start gap-2.5">
                <input
                  type="checkbox"
                  disabled={running}
                  checked={videoOnly}
                  onChange={(event) => {
                    const next = event.target.checked
                    setVideoOnly(next)
                    if (next) setMaxQuality(true)
                  }}
                  className="mt-0.5 h-4 w-4 accent-[var(--color-accent)]"
                />
                <span className="min-w-0">
                  <span className="block text-xs font-semibold text-ivory">
                    Somente vídeo sincronizado (sem música)
                  </span>
                  <span className="mt-0.5 block text-xs leading-snug text-muted-2">
                    Exporta sem áudio em qualidade máxima (CRF 14) para continuar editando no CapCut.
                  </span>
                </span>
              </label>
              <label className="flex cursor-pointer items-center gap-2.5 pt-1">
                <input
                  type="checkbox"
                  disabled={running || videoOnly}
                  checked={maxQuality || videoOnly}
                  onChange={(event) => setMaxQuality(event.target.checked)}
                  className="h-4 w-4 accent-[var(--color-accent)]"
                />
                <span className="text-xs text-muted">
                  Qualidade máxima (CRF 14 · preset slow)
                </span>
              </label>
            </div>

            <p className="text-xs text-muted">
              {isRangeExport && selectedRange ? (
                <>
                  Trecho:{' '}
                  <span className="font-mono tabular-nums text-ivory">
                    {formatTimecode(selectedRange.start, fps)} → {formatTimecode(selectedRange.end, fps)}
                  </span>{' '}
                  (<span className="tabular-nums text-ivory">{formatDuration(effectiveDuration)}</span>) · formato{' '}
                  {effectiveAspect}. O render usa os arquivos originais, não os proxies.
                </>
              ) : (
                <>
                  Duração: <span className="tabular-nums text-ivory">{formatDuration(duration)}</span> · formato{' '}
                  {aspect}. O render usa os arquivos originais, não os proxies.
                </>
              )}
            </p>
          </>
        ) : (
          <>
            <div className="rounded-xl border border-border-soft bg-surface p-3">
              <p className="text-xs font-semibold text-ivory">
                {clipsToExportCount > 0
                  ? `${clipsToExportCount} ${clipsToExportCount === 1 ? 'cena de vídeo pronta' : 'cenas de vídeo prontas'} para exportar`
                  : 'Nenhum clipe de vídeo encontrado na timeline'}
              </p>
              <p className="mt-1 text-xs leading-relaxed text-muted-2">
                Salva cada vídeo da timeline já cortado no ponto exato do encaixe (<code className="text-text">01 - …mp4</code>,{' '}
                <code className="text-text">02 - …mp4</code>) na resolução original, pronto para arrastar em sequência no CapCut.
              </p>
            </div>

            <div className="space-y-2 rounded-xl border border-border-soft bg-surface p-3">
              {canFilterSelection ? (
                <label className="flex cursor-pointer items-start gap-2.5 pb-1">
                  <input
                    type="checkbox"
                    disabled={running}
                    checked={onlySelectedClips}
                    onChange={(event) => setOnlySelectedClips(event.target.checked)}
                    className="mt-0.5 h-4 w-4 accent-[var(--color-accent)]"
                  />
                  <span className="min-w-0">
                    <span className="block text-xs font-semibold text-ivory">
                      Exportar apenas os {selectedVideoClipIds.length} selecionados
                    </span>
                    <span className="mt-0.5 block text-xs leading-snug text-muted-2">
                      Desmarcado exporta todas as {videoClipCount} cenas de vídeo da timeline.
                    </span>
                  </span>
                </label>
              ) : null}
              <label className="flex cursor-pointer items-start gap-2.5">
                <input
                  type="checkbox"
                  disabled={running}
                  checked={keepClipAudio}
                  onChange={(event) => setKeepClipAudio(event.target.checked)}
                  className="mt-0.5 h-4 w-4 accent-[var(--color-accent)]"
                />
                <span className="min-w-0">
                  <span className="block text-xs font-semibold text-ivory">
                    Manter áudio original dos clipes (para vincular no CapCut)
                  </span>
                  <span className="mt-0.5 block text-xs leading-snug text-muted-2">
                    Mantém o áudio de cada cena cortada para você alinhar/vincular facilmente no CapCut.
                  </span>
                </span>
              </label>
              <label className="flex cursor-pointer items-center gap-2.5 pt-1">
                <input
                  type="checkbox"
                  disabled={running}
                  checked={maxQuality}
                  onChange={(event) => setMaxQuality(event.target.checked)}
                  className="h-4 w-4 accent-[var(--color-accent)]"
                />
                <span className="text-xs text-muted">
                  Qualidade máxima (CRF 14 · preset slow)
                </span>
              </label>
            </div>
          </>
        )}

        {(rendering || failed) && job ? (
          <div className="space-y-2">
            <div className="flex items-center gap-2 text-xs">
              {failed ? null : <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" />}
              <span className={failed ? 'text-danger' : 'text-muted'}>{job.message}</span>
            </div>
            {!failed ? (
              <div className="h-1.5 overflow-hidden rounded-full bg-hover">
                <div
                  className="h-full rounded-full bg-accent transition-[width] duration-300"
                  style={{ width: `${job.percent ?? 0}%` }}
                />
              </div>
            ) : null}
          </div>
        ) : null}

        {done ? (
          <div className="flex items-start gap-2 rounded-xl border border-accent/30 bg-accent-subtle px-3 py-2.5">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" />
            <div className="min-w-0">
              <p className="text-sm font-semibold text-text">
                {activeMode === 'clips'
                  ? job?.message || 'Cenas exportadas'
                  : job?.isRange
                    ? 'Trecho exportado'
                    : 'Vídeo exportado'}
              </p>
              <p className="truncate text-xs text-muted" title={outputPath ?? ''}>
                {outputPath}
              </p>
            </div>
          </div>
        ) : null}
      </div>
    </Modal>
  )
}
