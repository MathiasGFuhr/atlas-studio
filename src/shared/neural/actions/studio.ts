/** Remaining Atlas Studio tools: tasks, prompts, channels, projects, library and editor.
 * IDs and bounded text only: no path, no permanent deletion, no message to other people. */
import { boundedText, exactKeys, isCalendarDate, isIntegerIn, isNeuralProductionId, type NeuralActionField, type NeuralActionRecord,
  type NeuralActionSpec } from './common'

export const NEURAL_TASK_PRIORITIES = ['low', 'normal', 'high', 'urgent'] as const
export const NEURAL_TASK_STATES = ['pending', 'completed'] as const
/** "publicado" is deliberately absent: it would assert an external publication nobody verified. */
export const NEURAL_CALENDAR_STAGES = ['colocando', 'editando', 'agendando'] as const
export const NEURAL_SCENE_PROMPT_ENGINES = ['flow', 'ltx', 'veo'] as const
export const NEURAL_CAPTION_FORMATS = ['srt', 'json'] as const
export const NEURAL_FAVORITE_VALUES = ['sim', 'nao'] as const
/** Previous + next text must both fit in the native review (8500 characters). */
export const NEURAL_PROMPT_MAX = 3500
export const NEURAL_LIPSYNC_TEXT_MAX = 1800

type Priority = typeof NEURAL_TASK_PRIORITIES[number]
export type NeuralStudioAction =
  | { kind: 'create_project_task'; title: string; description: string; dueDate: string; priority: Priority }
  | { kind: 'update_project_task'; taskId: string; title: string; description: string; dueDate: string; priority: Priority }
  | { kind: 'set_project_task_status'; taskId: string; status: typeof NEURAL_TASK_STATES[number] }
  | { kind: 'save_project_prompt'; name: string; text: string }
  | { kind: 'update_project_prompt'; promptId: string; name: string; text: string }
  | { kind: 'favorite_project_prompt'; promptId: string; favorite: typeof NEURAL_FAVORITE_VALUES[number] }
  | { kind: 'create_channel_prompt'; title: string; content: string }
  | { kind: 'update_channel_prompt'; promptId: string; title: string; content: string }
  | { kind: 'update_project_details'; name: string; description: string }
  | { kind: 'update_channel_details'; name: string; description: string }
  | { kind: 'rename_project_track'; trackId: string; name: string }
  | { kind: 'rename_short_project'; jobId: string; name: string }
  | { kind: 'update_short_copy'; jobId: string; clipId: string; title: string; description: string }
  | { kind: 'set_calendar_video_stage'; videoId: string; stage: typeof NEURAL_CALENDAR_STAGES[number] }
  | { kind: 'update_lipsync_ref_text'; refId: string; label: string; prompt: string; lyrics: string }
  | { kind: 'update_scene_prompt'; runId: string; sceneNumber: number; engine: typeof NEURAL_SCENE_PROMPT_ENGINES[number]; prompt: string }
  | { kind: 'approve_creative_concept'; runId: string; conceptId: string }
  | { kind: 'export_captions_file'; runId: string; format: typeof NEURAL_CAPTION_FORMATS[number] }
  | { kind: 'assemble_editor_timeline'; runId: string }
  | { kind: 'restore_ai_timeline'; runId: string }
  | { kind: 'rollback_editor_timeline'; runId: string; snapshotId: string }
  | { kind: 'export_local_preview'; runId: string }
  | { kind: 'export_final_video'; runId: string }
export type NeuralStudioKind = NeuralStudioAction['kind']
type Of<K extends NeuralStudioKind> = Extract<NeuralStudioAction, { kind: K }>

const id = isNeuralProductionId
const line = (max: number) => (v: unknown): v is string => boundedText(v, max, true) && !/[\r\n\t]/.test(v) && v === v.trim()
const body = (max: number, nonempty = false) => (v: unknown): v is string => boundedText(v, max, nonempty) && v === v.trim()
const oneOf = (values: readonly string[]) => (v: unknown): v is string => typeof v === 'string' && values.includes(v)
const dueDate = (v: unknown): v is string => v === '' || isCalendarDate(v)

/** Strict by construction: exact keys and one validator per key; the result is rebuilt in a fixed key order. */
function parser<K extends NeuralStudioKind>(kind: K, checks: Record<Exclude<keyof Of<K>, 'kind'>, (v: unknown) => boolean>) {
  const keys = Object.keys(checks)
  return (x: NeuralActionRecord): Of<K> | null => {
    if (x.kind !== kind || !exactKeys(x, ['kind', ...keys])) return null
    for (const key of keys) if (!(checks as Record<string, (v: unknown) => boolean>)[key]!(x[key])) return null
    return Object.fromEntries([['kind', kind], ...keys.map(key => [key, x[key]])]) as unknown as Of<K>
  }
}
const choices = (labels: Record<string, string>): Pick<NeuralActionField, 'type' | 'choices'> =>
  ({ type: 'choice', choices: Object.entries(labels).map(([value, label]) => ({ value, label })) })
const text = (name: string, label: string, max: number): NeuralActionField => ({ name, label, type: 'text', max })
const multiline = (name: string, label: string, max: number): NeuralActionField => ({ name, label, type: 'multiline', max })

const taskFields: NeuralActionField[] = [
  text('title', 'Título da tarefa', 160), multiline('description', 'Descrição', 1500),
  { name: 'dueDate', label: 'Prazo (opcional)', type: 'date' },
  { name: 'priority', label: 'Prioridade', ...choices({ low: 'Baixa', normal: 'Normal', high: 'Alta', urgent: 'Urgente' }) },
]
const taskChecks = { title: line(160), description: body(1500), dueDate, priority: oneOf(NEURAL_TASK_PRIORITIES) }
const free = (reason: string) => ({ effect: 'write' as const, cost: 'local_free' as const, reason })
function spec<K extends NeuralStudioKind>(kind: K, checks: Record<Exclude<keyof Of<K>, 'kind'>, (v: unknown) => boolean>,
  fields: NeuralActionField[], reason: string, blank?: NeuralActionSpec['blank']): NeuralActionSpec<Of<K>> {
  return { kind, lane: 'local', parse: parser(kind, checks), fields, catalog: free(reason), ...(blank ? { blank } : {}) } as unknown as NeuralActionSpec<Of<K>>
}

export const NEURAL_STUDIO_SPECS = [
  spec('create_project_task', taskChecks, taskFields, 'Cria tarefa vinculada ao projeto comprovado. Reversível: pode ser editada ou concluída.', {
    label: 'Nova tarefa do projeto', multiple: true,
    action: { kind: 'create_project_task', title: '', description: '', dueDate: '', priority: 'normal' },
    modelHint: '{"kind":"create_project_task","title":"...","description":"...","dueDate":"AAAA-MM-DD ou vazio","priority":"low|normal|high|urgent"} — tarefa local do projeto',
  }),
  spec('update_project_task', { taskId: id, ...taskChecks }, taskFields, 'Edita tarefa vinculada ao projeto ou ao cantor dele. Valores anteriores ficam na revisão.'),
  spec('set_project_task_status', { taskId: id, status: oneOf(NEURAL_TASK_STATES) },
    [{ name: 'status', label: 'Situação', ...choices({ pending: 'Pendente', completed: 'Concluída' }) }],
    'Conclui ou reabre tarefa vinculada ao projeto ou ao cantor dele.'),
  spec('save_project_prompt', { name: line(120), text: body(NEURAL_PROMPT_MAX, true) },
    [text('name', 'Nome do prompt', 120), multiline('text', 'Texto do prompt', NEURAL_PROMPT_MAX)],
    'Cria prompt exclusivo deste projeto em Meus prompts, sem aba nem publicação.', {
      label: 'Novo prompt do projeto', multiple: true, action: { kind: 'save_project_prompt', name: '', text: '' },
      modelHint: '{"kind":"save_project_prompt","name":"...","text":"..."} — prompt salvo no projeto, não gera mídia',
    }),
  spec('update_project_prompt', { promptId: id, name: line(120), text: body(NEURAL_PROMPT_MAX, true) },
    [text('name', 'Nome do prompt', 120), multiline('text', 'Texto do prompt', NEURAL_PROMPT_MAX)],
    'Edita prompt exclusivo deste projeto. O texto anterior fica na revisão.'),
  spec('favorite_project_prompt', { promptId: id, favorite: oneOf(NEURAL_FAVORITE_VALUES) },
    [{ name: 'favorite', label: 'Favorito', ...choices({ sim: 'Sim', nao: 'Não' }) }], 'Marca ou desmarca como favorito um prompt exclusivo deste projeto.'),
  spec('create_channel_prompt', { title: line(120), content: body(NEURAL_PROMPT_MAX, true) },
    [text('title', 'Título', 120), multiline('content', 'Texto do prompt', NEURAL_PROMPT_MAX)],
    'Cria prompt no cantor comprovado deste projeto.', {
      label: 'Novo prompt do cantor', multiple: true, action: { kind: 'create_channel_prompt', title: '', content: '' },
      modelHint: '{"kind":"create_channel_prompt","title":"...","content":"..."} — prompt salvo no cantor do projeto, não gera mídia',
    }),
  spec('update_channel_prompt', { promptId: id, title: line(120), content: body(NEURAL_PROMPT_MAX, true) },
    [text('title', 'Título', 120), multiline('content', 'Texto do prompt', NEURAL_PROMPT_MAX)],
    'Edita prompt do cantor comprovado deste projeto. O texto anterior fica na revisão.'),
  spec('update_project_details', { name: line(150), description: body(2000) },
    [text('name', 'Nome do projeto', 150), multiline('description', 'Descrição do projeto', 2000)],
    'Altera nome e descrição do projeto. Não muda cantor, pasta nem arquivos.'),
  spec('update_channel_details', { name: line(150), description: body(2000) },
    [text('name', 'Nome do cantor/canal', 150), multiline('description', 'Descrição do cantor/canal', 2000)],
    'Altera nome e descrição do canal local do cantor comprovado. Não altera o YouTube.'),
  spec('rename_project_track', { trackId: id, name: line(150) }, [text('name', 'Nome da faixa', 150)],
    'Renomeia no Atlas uma faixa vinculada ao projeto. O arquivo de áudio não muda.'),
  spec('rename_short_project', { jobId: id, name: line(150) }, [text('name', 'Nome do Short', 150)],
    'Renomeia projeto de Shorts vinculado ao projeto. O vídeo não muda.'),
  spec('update_short_copy', { jobId: id, clipId: id, title: line(100), description: body(2000) },
    [text('title', 'Título do corte', 100), multiline('description', 'Descrição do corte', 2000)],
    'Edita título e descrição de um corte de Shorts do projeto. Tempos e mídia não mudam.'),
  spec('set_calendar_video_stage', { videoId: id, stage: oneOf(NEURAL_CALENDAR_STAGES) },
    [{ name: 'stage', label: 'Etapa na agenda', ...choices({ colocando: 'Colocando', editando: 'Editando', agendando: 'Agendando' }) }],
    'Muda a etapa local de um vídeo da agenda do projeto. Não marca como publicado e não envia ao YouTube.'),
  spec('update_lipsync_ref_text', { refId: id, label: line(120), prompt: body(NEURAL_LIPSYNC_TEXT_MAX), lyrics: body(NEURAL_LIPSYNC_TEXT_MAX) },
    [text('label', 'Nome da referência', 120), multiline('prompt', 'Prompt de LipSync', NEURAL_LIPSYNC_TEXT_MAX), multiline('lyrics', 'Trecho da letra', NEURAL_LIPSYNC_TEXT_MAX)],
    'Edita textos de uma referência de LipSync do projeto. Imagem, áudio e projeto não mudam.'),
  spec('update_scene_prompt', { runId: id, sceneNumber: v => isIntegerIn(v, 1, 999), engine: oneOf(NEURAL_SCENE_PROMPT_ENGINES), prompt: body(NEURAL_PROMPT_MAX, true) },
    [{ name: 'sceneNumber', label: 'Número da cena', type: 'number', min: 1, max: 999, step: 1 },
      { name: 'engine', label: 'Prompt de', ...choices({ flow: 'Imagem (Flow)', ltx: 'LipSync (LTX)', veo: 'Vídeo (Veo)' }) },
      multiline('prompt', 'Novo prompt da cena', NEURAL_PROMPT_MAX)],
    'Altera um prompt do storyboard com a produção parada. Não gera nem aprova mídia.'),
  spec('approve_creative_concept', { runId: id, conceptId: id }, [],
    'Registra a escolha do conceito em produção passo a passo. Não inicia direção de arte, IA ou geração paga.'),
  spec('export_captions_file', { runId: id, format: oneOf(NEURAL_CAPTION_FORMATS) },
    [{ name: 'format', label: 'Formato', ...choices({ srt: 'SRT', json: 'JSON' }) }],
    'Grava as legendas revisadas na pasta de legendas do projeto.'),
  spec('assemble_editor_timeline', { runId: id }, [],
    'Monta a timeline nativa com as mídias já existentes. Guarda versão anterior e preserva edições manuais.'),
  spec('restore_ai_timeline', { runId: id }, [],
    'Restaura a montagem original da IA. Guarda antes uma versão da timeline atual para desfazer.'),
  spec('rollback_editor_timeline', { runId: id, snapshotId: id }, [],
    'Volta a timeline para uma versão salva, com controle de revisão. A versão atual também é salva.'),
  spec('export_local_preview', { runId: id }, [],
    'Renderiza prévia MP4 local pela timeline do Editor. Usa CPU/GPU deste computador, sem provedor externo.'),
  spec('export_final_video', { runId: id }, [],
    'Renderiza o MP4 final local com o controle de qualidade do Atlas. Exige timeline completa e aprovada; não publica.'),
] as const
