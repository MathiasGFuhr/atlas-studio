import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { AlertTriangle, Loader2, RefreshCw } from 'lucide-react'
import { formatFlowVideoModelMeta } from '../../../shared/flowVideo'
import { Button } from '../Button'
import { Modal, type ConfirmDetail } from '../Modal'
import {
  flowVideoAccountStatusMessage,
  reconcileFlowVideoSelection,
  resolveInitialFlowVideoSelection,
  type FlowVideoAccountState,
} from './flowVideoSelection'

export interface FlowVideoConfirmModalProps {
  open: boolean
  title: string
  details: ConfirmDetail[]
  message: string
  confirmLabel: string
  cancelLabel?: string
  /** True quando há cenas do Google Flow para gerar e o usuário precisa marcar o modelo da conta. */
  needsFlowModel: boolean
  savedModel?: string | null
  account: FlowVideoAccountState
  onRefreshModels: () => Promise<unknown> | void
  onClose: () => void
  onConfirm: (selectedFlowModel: string | null) => Promise<void> | void
}

export function FlowVideoConfirmModal({
  open,
  title,
  details,
  message,
  confirmLabel,
  cancelLabel = 'Cancelar',
  needsFlowModel,
  savedModel,
  account,
  onRefreshModels,
  onClose,
  onConfirm,
}: FlowVideoConfirmModalProps) {
  const [selectedId, setSelectedId] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const submittingRef = useRef(false)
  const wasOpenRef = useRef(false)
  const refreshRef = useRef(onRefreshModels)
  refreshRef.current = onRefreshModels

  useEffect(() => {
    if (!open) {
      wasOpenRef.current = false
      submittingRef.current = false
      setSubmitting(false)
      return
    }
    if (!wasOpenRef.current) {
      wasOpenRef.current = true
      const initial = resolveInitialFlowVideoSelection(savedModel, account.models)
      setSelectedId(initial.selectedId)
      if (needsFlowModel && !account.discoveredLive && !account.loading) {
        void refreshRef.current()
      }
      return
    }
    const reconciled = reconcileFlowVideoSelection(selectedId, savedModel, account.models)
    if (reconciled.selectedId !== selectedId) {
      setSelectedId(reconciled.selectedId)
    }
  }, [open, needsFlowModel, savedModel, account.models, account.discoveredLive, account.loading, selectedId])

  const selection = reconcileFlowVideoSelection(selectedId, savedModel, account.models)
  const confirmDisabled =
    submitting || (needsFlowModel && (!selection.canConfirm || (account.loading && account.models.length === 0)))

  const handleConfirm = () => {
    if (submittingRef.current || confirmDisabled) return
    submittingRef.current = true
    setSubmitting(true)
    Promise.resolve()
      .then(() => onConfirm(needsFlowModel ? selection.selectedId : null))
      .catch(() => undefined)
      .finally(() => {
        submittingRef.current = false
        setSubmitting(false)
      })
  }

  return (
    <Modal
      open={open}
      title={title}
      onClose={() => {
        if (!submittingRef.current) onClose()
      }}
      footer={
        <>
          <Button variant="secondary" disabled={submitting} onClick={onClose}>
            {cancelLabel}
          </Button>
          <Button disabled={confirmDisabled} onClick={handleConfirm}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      {details.length > 0 ? (
        <dl className="mb-4 divide-y divide-border-soft text-sm">
          {details.map((item) => (
            <div key={item.label} className="flex items-baseline justify-between gap-6 py-2 first:pt-0">
              <dt className="shrink-0 text-muted">{item.label}</dt>
              <dd className="min-w-0 break-words text-right font-medium text-text">{item.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}

      {needsFlowModel ? (
        <fieldset className="ap-flow-picker">
          <div className="ap-flow-picker-head">
            <div>
              <legend>Modelo de vídeo no Google Flow</legend>
              <p className="ap-flow-picker-sub">
                Modelos disponíveis na sua conta conectada. Marque qual usar:
              </p>
            </div>
            <button
              type="button"
              className="ap-flow-picker-refresh"
              disabled={account.loading || submitting}
              onClick={() => void onRefreshModels()}
            >
              <RefreshCw size={13} className={account.loading ? 'ap-spin' : undefined} />
              Atualizar
            </button>
          </div>

          {selection.unavailableSavedModel ? (
            <p className="ap-flow-picker-warn" role="status">
              <AlertTriangle size={14} aria-hidden />
              <span>
                O modelo salvo anteriormente (“{selection.unavailableSavedModel}”) não está disponível nesta
                conta Google Flow. Marque um modelo disponível abaixo.
              </span>
            </p>
          ) : null}

          {account.models.length > 0 ? (
            <>
              <div className="ap-flow-picker-list" role="radiogroup" aria-label="Modelos de vídeo disponíveis na conta Google Flow">
                {account.models.map((model) => {
                  const checked = selection.selectedId === model.id
                  const meta = formatFlowVideoModelMeta(model)
                  return (
                    <label
                      key={model.id}
                      className={'ap-flow-picker-option' + (checked ? ' ap-flow-picker-option-selected' : '')}
                    >
                      <input
                        type="radio"
                        name="atlas-flow-video-model"
                        value={model.id}
                        checked={checked}
                        disabled={submitting}
                        onChange={() => setSelectedId(model.id)}
                      />
                      <span className="ap-flow-picker-name">{model.label || model.id}</span>
                      {meta ? <span className="ap-flow-picker-meta">{meta}</span> : null}
                    </label>
                  )
                })}
              </div>
              {!selection.canConfirm ? (
                <p className="ap-flow-picker-hint">Marque um modelo acima para liberar a geração.</p>
              ) : null}
            </>
          ) : (
            <div className="ap-flow-picker-empty" role="status">
              {account.loading ? (
                <p className="ap-flow-picker-loading">
                  <Loader2 size={14} className="ap-spin" aria-hidden />
                  <span>Consultando os modelos disponíveis na sua conta Google Flow…</span>
                </p>
              ) : (
                <>
                  <p>{flowVideoAccountStatusMessage(account)}</p>
                  {!account.connected || !account.authenticated ? (
                    <Link
                      to="/configuracoes?secao=flow"
                      onClick={onClose}
                      className="ap-flow-picker-link"
                    >
                      Abrir Configurações
                    </Link>
                  ) : null}
                </>
              )}
            </div>
          )}
        </fieldset>
      ) : null}

      <p className="whitespace-pre-line text-sm leading-relaxed text-muted">{message}</p>
    </Modal>
  )
}
