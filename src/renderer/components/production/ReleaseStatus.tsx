import { Loader2 } from 'lucide-react'
import type { ProductionArtworkKind } from '@shared/productionCenter'
import type { ReleaseArtStatus, ReleaseStage, ReleaseView } from '@shared/releasePackage'

const STAGE: Record<ReleaseStage, string> = {
  profile: 'Lendo a letra e os dados do artista para entender a música.',
  research: 'Pesquisando no YouTube e conferindo se cada vídeo é do mesmo gênero. Pode levar alguns minutos.',
  review: 'Revisando fidelidade à letra, identidade e clareza. O que for reprovado é reescrito.',
  texts: 'Escrevendo e filtrando os títulos.',
  description: 'Escrevendo a descrição e as tags com base na pesquisa.',
  translation: 'Traduzindo os títulos.',
  direction: 'Criando as direções de arte e comparando com as thumbs do canal.',
  sending: 'Enviando as artes ao Google Flow.',
}
/** A thumb é estudada antes de ser desenhada: a etapa é outra, e a primeira de cada artista demora mais. */
const THUMB_STAGE: Partial<Record<ReleaseStage, string>> = {
  direction: 'Estudando o gênero do artista e os quadros do clipe. A primeira vez de cada artista leva alguns minutos.',
  sending: 'Enviando ao Google Flow só as fotografias que o clipe não tem.',
}
export const ART_STATUS: Record<ReleaseArtStatus, string> = {
  held: 'Não enviada ao Flow', queued: 'Na fila do Flow', running: 'Gerando', ready: 'Pronta', failed: 'Não gerada', cancelled: 'Cancelada', uncertain: 'Sem confirmação do Flow',
}
export const FLOW_CONSENT = 'A geração usa a sua conta do Google Flow e pode consumir créditos. As fotos de referência do artista serão enviadas ao Flow; confirme que você tem o direito de usá-las.'

export const FLOW_RESEND = 'O Atlas não conseguiu confirmar este envio. A imagem pode ter sido criada no Google Flow, e gerar de novo pode consumir créditos outra vez.'

/** Andamento só do cartão que pediu: thumb não aparece em capa, nem o contrário. */
export const artStage = (view: ReleaseView, kind: ProductionArtworkKind) => view.stageKind === kind ? view.stage : null

export function StageLine({ stage, kind }: { stage: ReleaseStage | null | undefined; kind?: ProductionArtworkKind }) {
  return stage ? <p role="status" className="flex items-center gap-2 text-sm text-muted"><Loader2 className="h-4 w-4 shrink-0 animate-spin text-accent" aria-hidden />{(kind === 'thumbnail' ? THUMB_STAGE[stage] : undefined) ?? STAGE[stage]}</p> : null
}
