import { Loader2 } from 'lucide-react'
import type { ReleaseArtStatus, ReleaseStage } from '@shared/releasePackage'

const STAGE: Record<ReleaseStage, string> = {
  research: 'Pesquisando no YouTube o que funciona neste nicho. Pode levar alguns minutos.',
  texts: 'Escrevendo e filtrando os títulos.',
  direction: 'Criando as direções de arte e comparando com as thumbs do canal.',
  sending: 'Enviando as artes ao Google Flow.',
}
export const ART_STATUS: Record<ReleaseArtStatus, string> = {
  held: 'Não enviada ao Flow', queued: 'Na fila do Flow', running: 'Gerando', ready: 'Pronta', failed: 'Não gerada', cancelled: 'Cancelada', uncertain: 'Confira no Atlas Flow',
}
export const FLOW_CONSENT = 'A geração usa a sua conta do Google Flow e pode consumir créditos. As fotos de referência do artista serão enviadas ao Flow; confirme que você tem o direito de usá-las.'

export function StageLine({ stage }: { stage: ReleaseStage | null | undefined }) {
  return stage ? <p role="status" className="flex items-center gap-2 text-sm text-muted"><Loader2 className="h-4 w-4 shrink-0 animate-spin text-accent" aria-hidden />{STAGE[stage]}</p> : null
}
