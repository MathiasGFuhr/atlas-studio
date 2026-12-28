import { Loader2 } from 'lucide-react'
import type { PreviewChatJob } from './previewChatQueue'
import type { PreviewAiChatSession } from './usePreviewAiChat'

/** Situação de um pedido à IA que ainda não virou resposta. `creating`: a cena ainda está recebendo a imagem do pedido anterior. */
export function ChatRequestStatus({ job, chat, creating = false }: { job: PreviewChatJob; chat: PreviewAiChatSession; creating?: boolean }) {
  if (job.status === 'running') return <p className="ap-request-job" role="status"><Loader2 size={14} className="ap-spin" /> {creating ? 'Começa quando a imagem atual ficar pronta.' : 'A IA está escrevendo…'}</p>
  if (job.status === 'waiting') {
    return <p className="ap-request-job" role="status">Na fila. Começa sozinho quando chegar a vez. <button type="button" className="ap-link" onClick={() => chat.discard(job.id)}>Tirar da fila</button></p>
  }
  return (
    <div className="ap-request-job" role="alert">
      <p className="ap-error">Este pedido falhou: {job.error}</p>
      <button type="button" className="ap-link" onClick={() => chat.retry(job.id)}>Tentar de novo</button>{' '}
      <button type="button" className="ap-link" onClick={() => chat.discard(job.id)}>Descartar</button>
    </div>
  )
}
