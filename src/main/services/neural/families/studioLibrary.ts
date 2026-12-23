/** Local records: tasks, prompts, project/channel details, tracks, Shorts, calendar and LipSync texts.
 * Writes go through the same repositories used by the screens and are synchronous after the last check. */
import { channelRepository } from '../../../repositories/channelRepository'
import { lipSyncRefRepository } from '../../../repositories/lipSyncRefRepository'
import { musicRepository } from '../../../repositories/musicRepository'
import { projectRepository } from '../../../repositories/projectRepository'
import { promptRepository } from '../../../repositories/promptRepository'
import { quickPromptRepository } from '../../../repositories/quickPromptRepository'
import { shortsRepository } from '../../../repositories/shortsRepository'
import { taskRepository } from '../../../repositories/taskRepository'
import { TASK_PRIORITY_LABEL, TASK_STATUS_LABEL } from '../../../../shared/tasks'
import { updateClip } from '../../shorts/ShortsProjectService'
import { changes, channelOf, observed, oneLine, refuse, type StudioContext, type StudioHandlers } from './studioContext'

export type LibraryKind = 'create_project_task' | 'update_project_task' | 'set_project_task_status' | 'save_project_prompt' |
  'update_project_prompt' | 'favorite_project_prompt' | 'create_channel_prompt' | 'update_channel_prompt' | 'update_project_details' |
  'update_channel_details' | 'rename_project_track' | 'rename_short_project' | 'update_short_copy' | 'set_calendar_video_stage' |
  'update_lipsync_ref_text'

/** Tasks have no owner column: only an explicit link to this project or its proven artist counts. */
export function ownsTask(ctx: StudioContext, task: { relatedType: string | null; relatedId: string | null }): boolean {
  return task.relatedType === 'channel' ? !!ctx.project.channelId && task.relatedId === ctx.project.channelId
    : (task.relatedType === 'music' || task.relatedType === 'history') && task.relatedId === ctx.project.id
}
function task(ctx: StudioContext, id: string) {
  const found = taskRepository.get(id)
  return found && ownsTask(ctx, found) ? found : refuse('Tarefa ausente ou sem vínculo com este projeto.')
}
function projectPrompt(ctx: StudioContext, id: string) {
  const found = quickPromptRepository.get(id)
  return found && found.projectId === ctx.project.id ? found : refuse('Prompt ausente ou não exclusivo deste projeto.')
}
function short(ctx: StudioContext, id: string) {
  const found = shortsRepository.get(id)
  if (!found || found.projectId !== ctx.project.id) return refuse('Short ausente ou de outro projeto.')
  if (found.status === 'analyzing') refuse('O Short está em análise. Aguarde ela terminar.')
  return found
}
export function calendarVideo(ctx: StudioContext, id: string) {
  const video = channelRepository.getVideo(id)
  const linked = video && (video.publicationKind === 'short'
    ? !!video.shortsJobId && shortsRepository.get(video.shortsJobId)?.projectId === ctx.project.id
    : video.projectId === ctx.project.id)
  return video && linked && video.channelId === channelOf(ctx) ? video : refuse('Vídeo da agenda ausente ou sem vínculo com este projeto.')
}
const due = (value: string | null) => value || 'sem prazo'

export const LIBRARY_HANDLERS: StudioHandlers<LibraryKind> = {
  create_project_task: { prepare: (ctx, a) => ({
    title: 'Criar tarefa no projeto',
    detail: ['Título: ' + a.title, 'Descrição:\n' + (a.description || '(vazia)'), 'Prazo: ' + due(a.dueDate), TASK_PRIORITY_LABEL[a.priority],
      'Tarefa local vinculada a este projeto. Ninguém é notificado.'],
    facts: null,
    apply(requestId) {
      const t = taskRepository.create({ title: a.title, description: a.description, dueDate: a.dueDate || null, priority: a.priority,
        category: 'music', relatedType: 'music', relatedId: ctx.project.id })
      return observed(ctx, a, requestId, t.title === a.title && t.description === a.description && (t.dueDate ?? '') === a.dueDate &&
        t.priority === a.priority && ownsTask(ctx, t))
    },
  }) },
  update_project_task: { prepare(ctx, a) {
    const t = task(ctx, a.taskId)
    return { title: 'Editar tarefa: ' + oneLine(t.title, 120), facts: t,
      detail: changes([['Título', t.title, a.title], ['Descrição', t.description, a.description], ['Prazo', due(t.dueDate), due(a.dueDate)],
        ['Prioridade', TASK_PRIORITY_LABEL[t.priority], TASK_PRIORITY_LABEL[a.priority]]]),
      apply(requestId) {
        const n = taskRepository.update(t.id, { title: a.title, description: a.description, dueDate: a.dueDate || null, priority: a.priority })
        return observed(ctx, a, requestId, !!n && n.title === a.title && n.description === a.description && (n.dueDate ?? '') === a.dueDate && n.priority === a.priority)
      } }
  } },
  set_project_task_status: { prepare(ctx, a) {
    const t = task(ctx, a.taskId)
    if (t.status === a.status) refuse('A tarefa já está nesta situação.')
    return { title: (a.status === 'completed' ? 'Concluir tarefa: ' : 'Reabrir tarefa: ') + oneLine(t.title, 120), facts: t,
      detail: [`Situação: ${TASK_STATUS_LABEL[t.status]} → ${TASK_STATUS_LABEL[a.status]}`, 'Pode ser desfeito pela mesma ação.'],
      apply: requestId => observed(ctx, a, requestId, taskRepository.setStatus(t.id, a.status)?.status === a.status) }
  } },
  save_project_prompt: { prepare: (ctx, a) => ({
    title: 'Salvar prompt no projeto', facts: null,
    detail: ['Nome: ' + a.name, 'Texto:\n' + a.text, 'Fica em Meus prompts, exclusivo deste projeto e sem aba. Não gera mídia.'],
    apply(requestId) {
      const p = quickPromptRepository.create({ name: a.name, text: a.text, projectId: ctx.project.id })
      return observed(ctx, a, requestId, p.name === a.name && p.text === a.text && p.projectId === ctx.project.id && !p.isPublic)
    },
  }) },
  update_project_prompt: { prepare(ctx, a) {
    const p = projectPrompt(ctx, a.promptId)
    if (p.isPublic) refuse('Este prompt foi compartilhado. Edite na tela de prompts.')
    return { title: 'Editar prompt: ' + oneLine(p.name, 120), facts: p, detail: changes([['Nome', p.name, a.name], ['Texto', p.text, a.text]]),
      apply(requestId) {
        const n = quickPromptRepository.update(p.id, { name: a.name, text: a.text })
        return observed(ctx, a, requestId, !!n && n.name === a.name && n.text === a.text && n.projectId === ctx.project.id)
      } }
  } },
  favorite_project_prompt: { prepare(ctx, a) {
    const p = projectPrompt(ctx, a.promptId), now = quickPromptRepository.listFavorites().includes(p.id), next = a.favorite === 'sim'
    if (now === next) refuse('O prompt já está nesta situação.')
    return { title: (next ? 'Favoritar prompt: ' : 'Remover dos favoritos: ') + oneLine(p.name, 120), facts: { p, now },
      detail: [`Favorito: ${now ? 'sim' : 'não'} → ${next ? 'sim' : 'não'}`, 'Pode ser desfeito pela mesma ação.'],
      apply: requestId => observed(ctx, a, requestId, quickPromptRepository.setFavorite(p.id, next).includes(p.id) === next) }
  } },
  create_channel_prompt: { prepare(ctx, a) {
    const channelId = channelOf(ctx)
    return { title: 'Salvar prompt no cantor', facts: channelId, detail: ['Título: ' + a.title, 'Texto:\n' + a.content, 'Fica nos prompts do cantor deste projeto. Não gera mídia.'],
      apply(requestId) {
        const p = promptRepository.create({ channelId, title: a.title, content: a.content })
        return observed(ctx, a, requestId, p.channelId === channelId && p.title === a.title && p.content === a.content)
      } }
  } },
  update_channel_prompt: { prepare(ctx, a) {
    const channelId = channelOf(ctx), p = promptRepository.get(a.promptId)
    if (!p || p.channelId !== channelId) return refuse('Prompt ausente ou de outro cantor.')
    return { title: 'Editar prompt do cantor: ' + oneLine(p.title, 110), facts: p, detail: changes([['Título', p.title, a.title], ['Texto', p.content, a.content]]),
      apply(requestId) {
        const n = promptRepository.update(p.id, { title: a.title, content: a.content })
        return observed(ctx, a, requestId, !!n && n.channelId === channelId && n.title === a.title && n.content === a.content)
      } }
  } },
  update_project_details: { prepare(ctx, a) {
    const p = ctx.project
    return { title: 'Alterar dados do projeto', facts: p,
      detail: [...changes([['Nome', p.name, a.name], ['Descrição', p.description, a.description]]), 'Cantor, pasta, letra e arquivos não mudam.'],
      apply(requestId) {
        const n = projectRepository.update(p.id, { name: a.name, description: a.description })
        return observed(ctx, a, requestId, !!n && n.name === a.name && n.description === a.description && n.channelId === p.channelId)
      } }
  } },
  update_channel_details: { prepare(ctx, a) {
    const c = channelRepository.get(channelOf(ctx))
    if (!c) return refuse('Cantor ausente.')
    return { title: 'Alterar dados do cantor: ' + oneLine(c.name, 110), facts: { id: c.id, name: c.name, description: c.description },
      detail: [...changes([['Nome', c.name, a.name], ['Descrição', c.description, a.description]]),
        'Vale para todos os projetos deste cantor no Atlas. O canal do YouTube não é alterado.'],
      apply(requestId) {
        channelRepository.update(c.id, { name: a.name, description: a.description })
        const n = channelRepository.get(c.id)
        return observed(ctx, a, requestId, !!n && n.name === a.name && n.description === a.description)
      } }
  } },
  rename_project_track: { prepare(ctx, a) {
    const t = musicRepository.get(a.trackId)
    if (!t || t.projectId !== ctx.project.id || (t.channelId && t.channelId !== ctx.project.channelId)) return refuse('Faixa ausente ou sem vínculo com este projeto.')
    return { title: 'Renomear faixa', facts: { id: t.id, name: t.name, updatedAt: t.updatedAt },
      detail: [...changes([['Nome', t.name, a.name]]), 'O arquivo de áudio, os cortes e as legendas não mudam.'],
      apply: requestId => observed(ctx, a, requestId, musicRepository.update(t.id, { name: a.name })?.name === a.name) }
  } },
  rename_short_project: { prepare(ctx, a) {
    const s = short(ctx, a.jobId)
    return { title: 'Renomear Short', facts: { id: s.id, name: s.name, updatedAt: s.updatedAt }, detail: [...changes([['Nome', s.name, a.name]]), 'O vídeo e os cortes não mudam.'],
      apply: requestId => observed(ctx, a, requestId, shortsRepository.update(s.id, { name: a.name })?.name === a.name) }
  } },
  update_short_copy: { prepare(ctx, a) {
    const s = short(ctx, a.jobId), found = s.clips.filter(c => c.id === a.clipId), clip = found[0]
    if (found.length !== 1 || !clip) return refuse('Corte de Short ausente ou ambíguo.')
    return { title: 'Editar textos do corte: ' + oneLine(clip.title, 110), facts: { id: s.id, updatedAt: s.updatedAt, clip },
      detail: [...changes([['Título', clip.title, a.title], ['Descrição', clip.description, a.description]]),
        'Tempos, mídia e aprovação não mudam. Uma entrada já criada na agenda mantém o texto antigo.'],
      apply(requestId) {
        const n = updateClip(s.id, clip.id, { title: a.title, description: a.description })?.clips.find(c => c.id === clip.id)
        return observed(ctx, a, requestId, !!n && n.title === a.title && n.description === a.description && n.start === clip.start && n.end === clip.end)
      } }
  } },
  set_calendar_video_stage: { prepare(ctx, a) {
    const v = calendarVideo(ctx, a.videoId)
    if (v.status === 'publicado') refuse('O vídeo consta como publicado. Revise a agenda manualmente.')
    if (v.status === a.stage) refuse('O vídeo já está nesta etapa.')
    return { title: 'Mudar etapa na agenda: ' + oneLine(v.title, 110), facts: { id: v.id, title: v.title, status: v.status, date: v.scheduledDate, updatedAt: v.updatedAt },
      detail: [`Etapa: ${v.status} → ${a.stage}`, 'Data local: ' + v.scheduledDate, 'Somente a agenda do Atlas. Nada é enviado ao YouTube. Pode ser desfeito pela mesma ação.'],
      apply: requestId => observed(ctx, a, requestId, channelRepository.updateVideo(v.id, { status: a.stage })?.status === a.stage) }
  } },
  update_lipsync_ref_text: { prepare(ctx, a) {
    const r = lipSyncRefRepository.get(a.refId)
    if (!r || r.projectId !== ctx.project.id) return refuse('Referência de LipSync ausente ou de outro projeto.')
    return { title: 'Editar referência de LipSync: ' + oneLine(r.label || 'sem nome', 100), facts: { id: r.id, label: r.label, prompt: r.prompt, lyrics: r.lyrics, updatedAt: r.updatedAt },
      detail: [...changes([['Nome', r.label, a.label], ['Prompt', r.prompt, a.prompt], ['Letra', r.lyrics, a.lyrics]]), 'Imagem, áudio e projeto da referência não mudam.'],
      apply(requestId) {
        const n = lipSyncRefRepository.update(r.id, { label: a.label, prompt: a.prompt, lyrics: a.lyrics })
        return observed(ctx, a, requestId, !!n && n.label === a.label && n.prompt === a.prompt && n.lyrics === a.lyrics && n.projectId === ctx.project.id)
      } }
  } },
}
