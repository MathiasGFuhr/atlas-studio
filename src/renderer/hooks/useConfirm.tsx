import { useCallback, useState, type ReactNode } from 'react'
import { ConfirmDialog, type ConfirmDetail } from '../components/Modal'

export type ConfirmRequest = {
  title: string
  message: string
  details?: ConfirmDetail[]
  confirmLabel: string
  cancelLabel?: string
  tone?: 'default' | 'warning' | 'danger'
  onConfirm: () => unknown
  onCancel?: () => void
}

/** Confirmação com o visual do Atlas, no lugar da janela do Windows. Só o clique no botão executa a ação. */
export function useConfirm(): {
  ask: (request: ConfirmRequest) => void
  /** Mesma confirmação dentro de um fluxo assíncrono: `true` só com o clique no botão da ação. */
  confirm: (request: Omit<ConfirmRequest, 'onConfirm' | 'onCancel'>) => Promise<boolean>
  dialog: ReactNode
} {
  const [request, setRequest] = useState<ConfirmRequest | null>(null)
  const ask = useCallback((next: ConfirmRequest) => setRequest(next), [])
  const confirm = useCallback(
    (next: Omit<ConfirmRequest, 'onConfirm' | 'onCancel'>) =>
      new Promise<boolean>((resolve) => setRequest({ ...next, onConfirm: () => resolve(true), onCancel: () => resolve(false) })),
    [],
  )
  return {
    ask,
    confirm,
    dialog: request ? (
      <ConfirmDialog
        open
        title={request.title}
        message={request.message}
        details={request.details}
        confirmLabel={request.confirmLabel}
        cancelLabel={request.cancelLabel}
        tone={request.tone}
        onClose={() => {
          setRequest(null)
          request.onCancel?.()
        }}
        onConfirm={() => {
          // Fecha antes de executar: o progresso aparece na própria tela.
          setRequest(null)
          request.onConfirm()
        }}
      />
    ) : null,
  }
}
