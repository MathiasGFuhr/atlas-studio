import { boundedText, exactKeys, isCalendarDate, isNeuralProductionId, isTagList, type NeuralActionField, type NeuralActionSpec } from './common'

export type NeuralBaseAction =
  | { kind: 'generate_flow_reference'; runId: string; referenceId: string }
  | { kind: 'save_publication_draft'; title: string; description: string; tags: string[]; notes: string }
  | { kind: 'schedule_video'; scheduledDate: string; title: string; description: string }
  | { kind: 'schedule_short'; jobId: string; clipId: string; scheduledDate: string; title: string; description: string }
type Of<K extends NeuralBaseAction['kind']> = Extract<NeuralBaseAction, { kind: K }>

const title: NeuralActionField = { name: 'title', label: 'Título', type: 'text', max: 100 }
const description: NeuralActionField = { name: 'description', label: 'Descrição', type: 'multiline', max: 2000 }
const date: NeuralActionField = { name: 'scheduledDate', label: 'Data local (agenda)', type: 'date' }

const reference: NeuralActionSpec<Of<'generate_flow_reference'>> = {
  kind: 'generate_flow_reference', lane: 'generation', fields: [],
  parse: x => exactKeys(x, ['kind', 'runId', 'referenceId']) && isNeuralProductionId(x.runId) && isNeuralProductionId(x.referenceId)
    ? { kind: 'generate_flow_reference', runId: x.runId, referenceId: x.referenceId } : null,
  catalog: { effect: 'write', cost: 'paid', reason: 'Somente cenário raiz novo e elegível. Cotação atual de 0 crédito, sem upload ou fallback pago; pode haver cobrança externa inesperada. Confirmação nativa.' },
}
const draft: NeuralActionSpec<Of<'save_publication_draft'>> = {
  kind: 'save_publication_draft', lane: 'local',
  fields: [title, description, { name: 'tags', label: 'Tags separadas por vírgula', type: 'tags', max: 915 }, { name: 'notes', label: 'Notas', type: 'multiline', max: 1000 }],
  parse: x => exactKeys(x, ['kind', 'title', 'description', 'tags', 'notes']) && boundedText(x.title, 100, true) &&
    boundedText(x.description, 2000) && boundedText(x.notes, 1000) && isTagList(x.tags)
    ? { kind: 'save_publication_draft', title: x.title, description: x.description, tags: [...x.tags], notes: x.notes } : null,
  blank: { label: 'Rascunho de publicação', action: { kind: 'save_publication_draft', title: '', description: '', tags: [], notes: '' },
    modelHint: '{"kind":"save_publication_draft","title":"...","description":"...","tags":["..."],"notes":"..."} — rascunho local, não envia a plataforma externa' },
  catalog: { effect: 'write', cost: 'local_free', reason: 'Rascunho local de projeto/cantor comprovado, revisão e confirmação.' },
}
const video: NeuralActionSpec<Of<'schedule_video'>> = {
  kind: 'schedule_video', lane: 'local', fields: [title, description, date],
  parse: x => exactKeys(x, ['kind', 'scheduledDate', 'title', 'description']) && isCalendarDate(x.scheduledDate) &&
    boundedText(x.title, 100, true) && boundedText(x.description, 2000)
    ? { kind: 'schedule_video', scheduledDate: x.scheduledDate, title: x.title, description: x.description } : null,
  blank: { label: 'Agendar vídeo localmente', action: { kind: 'schedule_video', scheduledDate: '', title: '', description: '' },
    modelHint: '{"kind":"schedule_video","scheduledDate":"AAAA-MM-DD","title":"...","description":"..."} — agenda local, apenas se o usuário pediu data' },
  catalog: { effect: 'write', cost: 'local_free', reason: 'Agenda local do vídeo; não é upload ou publicação externa.' },
}
const short: NeuralActionSpec<Of<'schedule_short'>> = {
  kind: 'schedule_short', lane: 'local', fields: [title, description, date],
  parse: x => exactKeys(x, ['kind', 'jobId', 'clipId', 'scheduledDate', 'title', 'description']) && isNeuralProductionId(x.jobId) &&
    isNeuralProductionId(x.clipId) && isCalendarDate(x.scheduledDate) && boundedText(x.title, 100, true) && boundedText(x.description, 2000)
    ? { kind: 'schedule_short', jobId: x.jobId, clipId: x.clipId, scheduledDate: x.scheduledDate, title: x.title, description: x.description } : null,
  catalog: { effect: 'write', cost: 'local_free', reason: 'Agenda local de Short exportado e aprovado, vínculo verificado.' },
}
export const NEURAL_BASE_SPECS = [reference, draft, video, short] as const
