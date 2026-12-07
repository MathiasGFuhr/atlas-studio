import { useState } from 'react'
import {
  AlertTriangle,
  Clock,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Square,
  X,
} from 'lucide-react'
import type {
  FlowProviderCapabilities,
  FlowVideoBatch,
  FlowVideoJob,
  FlowVideoWorkspaceSnapshot,
} from '@shared/flowVideo'
import { Button } from '../Button'
import { cn, formatRelativeDate } from '../../lib/utils'
import { formatFlowSceneStatus } from './flowDesignHelpers'

function formatJobStatus(status: FlowVideoJob['status']): { label: string; className: string } {
  switch (status) {
    case 'queued':
      return { label: 'Pendente', className: 'border border-border-soft bg-elevated text-muted' }
    case 'running':
      return { label: 'Executando', className: 'border border-info/25 bg-info/12 text-info' }
    case 'completed':
      return { label: 'Concluído', className: 'border border-accent/25 bg-accent/12 text-accent' }
    case 'failed':
      return { label: 'Falhou', className: 'border border-danger/25 bg-danger/12 text-danger' }
    case 'cancelled':
      return { label: 'Interrompido', className: 'border border-caution/25 bg-caution/12 text-caution' }
    case 'reconciliation_required':
      return { label: 'Reconciliar', className: 'border border-caution/30 bg-caution/15 text-caution' }
    default:
      return { label: status, className: 'border border-border-soft bg-elevated text-muted' }
  }
}

export function JobsDrawer({
  open,
  initialMode = 'queue',
  workspace,
  activeBatch,
  capabilities,
  onClose,
  onSelectBatch,
  onCreateBatch,
  onStartBatch,
  onPauseBatch,
  onResumeBatch,
  onCancelPending,
  onRetryFailed,
  onConfirmReconciliation,
}: {
  open: boolean
  initialMode?: 'queue' | 'history'
  workspace: FlowVideoWorkspaceSnapshot | null
  activeBatch: FlowVideoBatch | null
  capabilities: FlowProviderCapabilities | null
  onClose: () => void
  onSelectBatch: (batchId: string) => void
  onCreateBatch: (title: string) => Promise<void>
  onStartBatch: () => void
  onPauseBatch: () => Promise<void>
  onResumeBatch: () => Promise<void>
  onCancelPending: () => Promise<void>
  onRetryFailed: () => void
  onConfirmReconciliation: (sceneId: string) => Promise<void>
}) {
  const [tab, setTab] = useState<'queue' | 'history'>(initialMode)
  const [newTitle, setNewTitle] = useState('')
  const [creating, setCreating] = useState(false)

  if (!open || !workspace || !activeBatch) return null

  const scenes = activeBatch.scenes
  const allJobs = scenes
    .flatMap((s) => s.jobs.map((j) => ({ sceneNumber: s.sceneNumber, sceneId: s.id, job: j })))
    .sort((a, b) => b.job.createdAt.localeCompare(a.job.createdAt))

  const hasCancellable = scenes.some(
    (s) =>
      s.status === 'queued' ||
      s.status === 'paused' ||
      (capabilities?.supportsCancelJob &&
        !capabilities?.supportsQueuedCancelOnly &&
        (s.status === 'generating_image' || s.status === 'generating_video')),
  )
  const failedCount = scenes.filter((s) => s.status === 'failed').length

  async function handleCreate() {
    if (!newTitle.trim()) return
    await onCreateBatch(newTitle.trim())
    setNewTitle('')
    setCreating(false)
  }

  return (
    <div className="fixed inset-0 z-[95] flex justify-end bg-overlay/75">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Fila e Histórico"
        className="flex h-full w-full max-w-lg flex-col border-l border-border bg-surface shadow-modal"
      >
        <header className="flex shrink-0 items-center justify-between gap-2 border-b border-border-soft px-5 py-4">
          <div className="flex items-center gap-1 rounded-lg border border-border-soft bg-topbar p-1">
            <button
              type="button"
              onClick={() => setTab('queue')}
              className={cn(
                'rounded-md px-3 py-1 text-xs font-medium transition',
                tab === 'queue' ? 'bg-elevated text-ivory ring-1 ring-border' : 'text-muted hover:text-text',
              )}
            >
              Fila ({scenes.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('history')}
              className={cn(
                'rounded-md px-3 py-1 text-xs font-medium transition',
                tab === 'history' ? 'bg-elevated text-ivory ring-1 ring-border' : 'text-muted hover:text-text',
              )}
            >
              Histórico ({allJobs.length})
            </button>
          </div>

          <button
            type="button"
            aria-label="Fechar painel"
            onClick={onClose}
            className="rounded-lg p-1.5 text-muted hover:bg-hover hover:text-text"
          >
            <X className="h-4 w-4" />
          </button>
        </header>

        {/* Batch switcher */}
        <div className="space-y-2 border-b border-border-soft px-5 py-3">
          <div className="flex items-center gap-2">
            <select
              aria-label="Selecionar lote"
              value={activeBatch.id}
              onChange={(e) => onSelectBatch(e.target.value)}
              className="min-w-0 flex-1 rounded-lg border border-border-soft bg-input px-3 py-1.5 text-xs text-text outline-none focus:border-accent"
            >
              {workspace.batches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.title} ({b.scenes.length} cenas)
                </option>
              ))}
            </select>
            <Button
              type="button"
              variant="secondary"
              icon={<Plus className="h-3.5 w-3.5" />}
              onClick={() => setCreating((v) => !v)}
              className="h-8 px-2.5 text-xs"
            >
              Novo lote
            </Button>
          </div>

          {creating && (
            <div className="flex items-center gap-2">
              <input
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void handleCreate()
                  if (e.key === 'Escape') setCreating(false)
                }}
                placeholder="Nome do novo lote…"
                autoFocus
                className="min-w-0 flex-1 rounded-lg border border-border-soft bg-input px-2.5 py-1.5 text-xs text-text outline-none focus:border-accent"
              />
              <Button type="button" variant="primary" onClick={() => void handleCreate()} className="h-8 px-3 text-xs">
                Criar
              </Button>
            </div>
          )}
        </div>

        {/* Body */}
        <div className="min-h-0 flex-1 overflow-y-auto p-5 space-y-3">
          {tab === 'queue' ? (
            <>
              <div className="flex flex-wrap items-center gap-2">
                {activeBatch.status === 'running' ? (
                  <Button
                    type="button"
                    variant="secondary"
                    icon={<Pause className="h-3.5 w-3.5" />}
                    onClick={() => void onPauseBatch()}
                    className="h-8 px-3 text-xs"
                  >
                    Pausar fila
                  </Button>
                ) : activeBatch.status === 'paused' ? (
                  <Button
                    type="button"
                    variant="primary"
                    icon={<Play className="h-3.5 w-3.5" />}
                    onClick={() => void onResumeBatch()}
                    className="h-8 px-3 text-xs"
                  >
                    Retomar fila
                  </Button>
                ) : (
                  <Button
                    type="button"
                    variant="primary"
                    icon={<Play className="h-3.5 w-3.5" />}
                    disabled={scenes.length === 0}
                    onClick={onStartBatch}
                    className="h-8 px-3 text-xs"
                  >
                    Iniciar fila
                  </Button>
                )}

                <Button
                  type="button"
                  variant="secondary"
                  icon={<Square className="h-3.5 w-3.5" />}
                  disabled={!hasCancellable}
                  onClick={() => void onCancelPending()}
                  className="h-8 px-3 text-xs"
                >
                  Cancelar pendentes
                </Button>

                {failedCount > 0 && (
                  <Button
                    type="button"
                    variant="secondary"
                    icon={<RotateCcw className="h-3.5 w-3.5" />}
                    onClick={onRetryFailed}
                    className="h-8 px-3 text-xs"
                  >
                    Retentar ({failedCount})
                  </Button>
                )}
              </div>

              {capabilities?.supportsQueuedCancelOnly && (
                <p className="rounded-xl border border-border-soft bg-card px-3 py-2 text-xs text-muted">
                  O controlador FlowPilot atual só cancela itens que ainda estão na fila; jobs já em execução no navegador terminam naturalmente.
                </p>
              )}

              {scenes.length === 0 ? (
                <p className="py-10 text-center text-xs text-muted">
                  Nenhuma cena na fila deste lote.
                </p>
              ) : (
                <ul className="space-y-2">
                  {scenes.map((scene) => {
                    const info = formatFlowSceneStatus(scene.status, scene.mode)
                    const needsRec = scene.jobs.some((j) => j.reconciliationRequired)
                    return (
                      <li
                        key={scene.id}
                        className="rounded-xl border border-border-soft bg-card p-3"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-xs font-semibold text-ivory">
                            Cena {String(scene.sceneNumber).padStart(2, '0')}
                          </span>
                          <span
                            className={cn(
                              'inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-xs font-medium',
                              info.badgeClass,
                            )}
                          >
                            <span className={cn('h-1.5 w-1.5 rounded-full', info.dotClass)} />
                            {info.label}
                          </span>
                        </div>
                        <p className="mt-1 truncate text-xs text-muted">
                          {scene.mode === 'direct_video'
                            ? scene.videoPrompt
                            : scene.imagePrompt || scene.motionPrompt || 'Sem prompt'}
                        </p>
                        {needsRec && (
                          <button
                            type="button"
                            onClick={() => void onConfirmReconciliation(scene.id)}
                            className="mt-2 inline-flex items-center gap-1 rounded-lg border border-caution/30 bg-caution/15 px-2.5 py-1 text-xs font-medium text-caution hover:bg-caution/25"
                          >
                            <AlertTriangle className="h-3 w-3" /> Reconciliar e reenviar
                          </button>
                        )}
                      </li>
                    )
                  })}
                </ul>
              )}
            </>
          ) : allJobs.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-14 text-center">
              <Clock className="h-6 w-6 text-muted-2" />
              <p className="mt-2 text-xs text-muted">Nenhuma execução registrada neste lote ainda.</p>
            </div>
          ) : (
            <ul className="space-y-2">
              {allJobs.map(({ sceneNumber, sceneId, job }) => {
                const jInfo = formatJobStatus(job.status)
                return (
                  <li
                    key={job.id}
                    className="rounded-xl border border-border-soft bg-card p-3 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-ivory">
                        Cena {String(sceneNumber).padStart(2, '0')} ·{' '}
                        {job.step === 'image' ? 'Imagem' : 'Vídeo'}
                      </span>
                      <span className={cn('rounded-md px-2 py-0.5 text-xs font-medium', jInfo.className)}>
                        {jInfo.label}
                      </span>
                    </div>
                    <div className="mt-1 flex items-center justify-between text-xs text-muted-2">
                      <span>{job.isMock ? 'Simulado' : job.providerId}</span>
                      <span>{formatRelativeDate(job.createdAt)}</span>
                    </div>
                    {job.errorMessage && (
                      <p className="mt-1.5 text-xs text-danger">{job.errorMessage}</p>
                    )}
                    {job.reconciliationRequired && (
                      <button
                        type="button"
                        onClick={() => void onConfirmReconciliation(sceneId)}
                        className="mt-2 rounded-lg border border-caution/30 bg-caution/15 px-2.5 py-1 text-xs font-medium text-caution"
                      >
                        Confirmar reconciliação
                      </button>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      </div>
    </div>
  )
}
