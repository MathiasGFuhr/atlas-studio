/** Bounded project-scoped counts and eligible options. No ID, path or free text of the project in status. */
import fs from 'node:fs'
import path from 'node:path'
import { getDb } from '../../../db/database'
import { getEditorRoot } from '../../../paths'
import { aiStudioRepository } from '../../../repositories/aiStudioRepository'
import { editorRepository } from '../../../repositories/editorRepository'
import { lipSyncRefRepository } from '../../../repositories/lipSyncRefRepository'
import { quickPromptRepository } from '../../../repositories/quickPromptRepository'
import { summarizeProgressiveTimeline } from '../../../../shared/editor/progressiveEdit'
import type { NeuralStudioAction } from '../../../../shared/neural/actions/studio'
import { parseNeuralProductionAction, type NeuralProductionOption, type NeuralProductionStatusLine } from '../../../../shared/neural/productionActions'
import { listNeuralEditors } from '../NeuralOwnership'
import { oneLine, ownedRun, type StudioContext } from './studioContext'

const MAX_OPTIONS = 40
const rows = (sql: string, ...args: unknown[]) => getDb().prepare(sql).all(...args)
const total = (sql: string, ...args: unknown[]): number => {
  const n = getDb().prepare(sql).get(...args)?.n
  if (n === null || n === undefined) return 0
  if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 0) throw new Error('Contagem inválida.')
  return n
}
const TASKS = "((related_type IN ('music','history') AND related_id = ?) OR (related_type = 'channel' AND related_id = ?))"

export function studioStatus(ctx: StudioContext): NeuralProductionStatusLine[] {
  const { id, channelId } = ctx.project, owner = ctx.scope.ownerUserId
  const line = (label: string, read: () => string): NeuralProductionStatusLine => {
    try { return { label, value: read() } } catch { return { label, value: 'Leitura indisponível' } }
  }
  return [
    line('Projeto', () => `${ctx.project.description.trim() ? 'com' : 'sem'} descrição · ${ctx.project.folderPath ? 'com' : 'sem'} pasta vinculada`),
    line('Cantor', () => channelId ? `${total('SELECT COUNT(*) AS n FROM artist_profiles WHERE channel_id = ? AND owner_user_id = ?', channelId, owner) ? 'com' : 'sem'} perfil de identidade · ${total('SELECT COUNT(*) AS n FROM ai_studio_runs WHERE channel_id = ? AND owner_user_id = ? AND project_id <> ?', channelId, owner, id)} produções em outros projetos` : 'sem vínculo'),
    line('Tarefas', () => `${total(`SELECT COUNT(*) AS n FROM tasks WHERE ${TASKS} AND status = 'pending'`, id, channelId)} pendentes · ${total(`SELECT COUNT(*) AS n FROM tasks WHERE ${TASKS} AND status = 'completed'`, id, channelId)} concluídas`),
    line('Prompts do projeto', () => String(total('SELECT COUNT(*) AS n FROM quick_prompts WHERE project_id = ?', id))),
    line('Prompts do cantor', () => String(channelId ? total('SELECT COUNT(*) AS n FROM channel_prompts WHERE channel_id = ?', channelId) : 0)),
    line('Faixas', () => {
      const r = getDb().prepare("SELECT COUNT(*) AS n, SUM(json_array_length(CASE WHEN json_valid(captions_json) THEN captions_json ELSE '[]' END)) AS c FROM music_tracks WHERE project_id = ?").get(id)
      return `${Number(r?.n ?? 0)} faixas · ${Number(r?.c ?? 0)} legendas`
    }),
    line('Shorts', () => {
      let clips = 0, exported = 0
      const jobs = rows('SELECT CASE WHEN length(clips_json) <= 400000 THEN clips_json END AS clips FROM shorts_jobs WHERE project_id = ? LIMIT 200', id)
      for (const job of jobs) {
        const list: unknown = JSON.parse(String(job.clips ?? 'null'))
        if (!Array.isArray(list)) throw new Error('Shorts inválidos.')
        clips += list.length; exported += list.filter(c => !!c && typeof c === 'object' && !!(c as { exportedPath?: unknown }).exportedPath).length
      }
      return `${jobs.length} projetos · ${clips} cortes · ${exported} com exportação registrada`
    }),
    line('Agenda local', () => `${total("SELECT COUNT(*) AS n FROM channel_videos WHERE (project_id = ? OR shorts_job_id IN (SELECT id FROM shorts_jobs WHERE project_id = ?)) AND status <> 'publicado'", id, id)} em preparo · ${total("SELECT COUNT(*) AS n FROM channel_videos WHERE (project_id = ? OR shorts_job_id IN (SELECT id FROM shorts_jobs WHERE project_id = ?)) AND status = 'publicado'", id, id)} marcados como publicados no Atlas`),
    line('Referências de LipSync', () => String(total('SELECT COUNT(*) AS n FROM lipsync_refs WHERE project_id = ?', id)) + ' registradas'),
    line('Produções', () => `${total('SELECT COUNT(*) AS n FROM ai_studio_runs WHERE project_id = ? AND owner_user_id = ?', id, owner)} produções · ${total("SELECT COUNT(*) AS n FROM ai_studio_concepts WHERE project_id = ? AND owner_user_id = ? AND status <> 'superseded'", id, owner)} conceitos`),
    line('Storyboard', () => `${total('SELECT COUNT(*) AS n FROM ai_studio_scenes WHERE project_id = ? AND owner_user_id = ?', id, owner)} cenas · ${total("SELECT COUNT(*) AS n FROM ai_studio_scenes WHERE project_id = ? AND owner_user_id = ? AND trim(flow_prompt) = '' AND trim(ltx_prompt) = '' AND trim(veo_prompt) = ''", id, owner)} sem prompt · ${total('SELECT COUNT(*) AS n FROM ai_studio_scene_assets WHERE project_id = ? AND owner_user_id = ?', id, owner)} mídias registradas`),
    line('Editor', () => {
      const editors = listNeuralEditors(owner).filter(e => e.musicProjectId === id)
      if (editors.length !== 1) return editors.length ? `${editors.length} montagens vinculadas` : 'sem montagem vinculada'
      const t = aiStudioRepository.getEditorTimelineWithVersion(editors[0]!.id)
      if (!t) throw new Error('Editor ausente.')
      const s = summarizeProgressiveTimeline(t.timeline), meta = editorRepository.getAiTimelineMeta(t.editorProjectId)
      return `versão ${t.version} · ${t.timeline.clips.length} clipes · ${s.placeholderClipsCount} espaços sem mídia · ${meta.hasManualEdits ? 'com' : 'sem'} edições manuais · ${s.readyForFinalExport ? 'mídias prontas para o vídeo final' : 'ainda incompleta para o vídeo final'}`
    }),
    line('Versões salvas do Editor', () => String(listNeuralEditors(owner).filter(e => e.musicProjectId === id).reduce((n, e) => n + snapshotFiles(e.id).length, 0))),
  ]
}
/** File names only: parsing every saved timeline just to list options would be slow. */
function snapshotFiles(editorId: string): string[] {
  const dir = path.join(getEditorRoot(), editorId, 'snapshots')
  if (!fs.existsSync(dir)) return []
  return fs.readdirSync(dir).filter(f => /^rev-\d{4,}-[A-Za-z0-9_-]{1,32}\.json$/.test(f)).sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]))
}

export function studioOptions(ctx: StudioContext): NeuralProductionOption[] {
  const { id, channelId, name, description } = ctx.project, owner = ctx.scope.ownerUserId
  const groups: NeuralProductionOption[][] = []
  /** Each group fails closed on its own; a value the typed contract refuses is simply not offered. */
  const group = (build: (add: (action: NeuralStudioAction, label: string, detail: string) => void) => void) => {
    const list: NeuralProductionOption[] = []
    try { build((raw, label, detail) => { const action = parseNeuralProductionAction(raw); if (action) list.push({ action, label: oneLine(label, 150), detail: oneLine(detail, 450) }) }) } catch { return }
    if (list.length) groups.push(list)
  }
  const s = (v: unknown) => typeof v === 'string' ? v.trim() : ''
  const run = (() => {
    const row = rows('SELECT id FROM ai_studio_runs WHERE project_id = ? AND owner_user_id = ? ORDER BY updated_at DESC LIMIT 1', id, owner)[0]
    try { return typeof row?.id === 'string' ? ownedRun(ctx, row.id) : null } catch { return null }
  })()
  const free = !!run && run.status !== 'paused' && run.status !== 'cancelled' && !['paused', 'generating', 'analyzing'].includes(run.productionState ?? '')
  if (run) {
    group(add => {
      if (run.autonomyLevel !== 'step_by_step' || run.approvedConceptId || !free) return
      for (const c of aiStudioRepository.listConcepts(run.id).filter(c => c.status === 'proposed').slice(0, 3))
        add({ kind: 'approve_creative_concept', runId: run.id, conceptId: c.id }, 'Aprovar conceito: ' + c.title, String(c.summaryScript ?? ''))
    })
    group(add => {
      if (!free) return
      const editor = listNeuralEditors(owner).find(e => e.id === run.editorProjectId && e.musicProjectId === id)
      if (total('SELECT COUNT(*) AS n FROM ai_studio_scenes WHERE run_id = ?', run.id)) add({ kind: 'assemble_editor_timeline', runId: run.id }, 'Montar timeline no Editor', 'Usa as mídias já prontas. Preserva edições manuais.')
      if (!editor) return
      add({ kind: 'export_local_preview', runId: run.id }, 'Exportar prévia no computador', 'MP4 da timeline atual, sem custo externo.')
      const t = aiStudioRepository.getEditorTimelineWithVersion(editor.id)
      if (t && summarizeProgressiveTimeline(t.timeline).readyForFinalExport) add({ kind: 'export_final_video', runId: run.id }, 'Exportar vídeo final no computador', 'MP4 final com controle de qualidade. Não publica.')
      if (editorRepository.getAiTimelineMeta(editor.id).hasAiOriginalSnapshot) add({ kind: 'restore_ai_timeline', runId: run.id }, 'Restaurar montagem original da IA', 'A versão atual é salva antes.')
      for (const file of snapshotFiles(editor.id).slice(0, 3)) add({ kind: 'rollback_editor_timeline', runId: run.id, snapshotId: file.slice(0, -5) }, 'Voltar a timeline para a versão ' + Number(file.split('-')[1]), 'A versão atual é salva antes.')
    })
    group(add => {
      if (total("SELECT COUNT(*) AS n FROM music_tracks WHERE project_id = ? AND length(captions_json) > 2", id) && ctx.project.folderPath)
        add({ kind: 'export_captions_file', runId: run.id, format: 'srt' }, 'Exportar legendas', 'Arquivo SRT ou JSON na pasta do projeto.')
    })
    group(add => {
      for (const scene of aiStudioRepository.listStoryboardScenes(run.id, owner).slice(0, 4)) {
        const engine = scene.requiresLipSync ? 'ltx' as const : scene.sceneKind === 'broll' ? 'veo' as const : 'flow' as const
        const prompt = { ltx: scene.ltxPrompt, veo: scene.veoPrompt, flow: scene.flowPrompt }[engine]
        add({ kind: 'update_scene_prompt', runId: run.id, sceneNumber: scene.sceneNumber, engine, prompt: prompt.trim() }, `Alterar prompt da cena ${scene.sceneNumber}`, 'O número da cena pode ser ajustado. Atual: ' + prompt)
      }
    })
  }
  group(add => {
    for (const t of rows(`SELECT id,title,description,due_date,priority,status FROM tasks WHERE ${TASKS} ORDER BY CASE status WHEN 'pending' THEN 0 ELSE 1 END, updated_at DESC LIMIT 4`, id, channelId)) {
      const taskId = String(t.id), done = t.status === 'completed'
      add({ kind: 'set_project_task_status', taskId, status: done ? 'pending' : 'completed' }, (done ? 'Reabrir tarefa: ' : 'Concluir tarefa: ') + s(t.title), 'Situação local, reversível.')
      if (!done) add({ kind: 'update_project_task', taskId, title: s(t.title), description: s(t.description), dueDate: s(t.due_date), priority: t.priority as 'normal' }, 'Editar tarefa: ' + s(t.title), 'Título, descrição, prazo e prioridade.')
    }
  })
  group(add => add({ kind: 'update_project_details', name: name.trim(), description: description.trim() }, 'Alterar nome ou descrição do projeto', 'Não muda cantor, pasta nem arquivos.'))
  if (channelId) {
    group(add => { const c = rows('SELECT name,description FROM channels WHERE id = ?', channelId)[0]; if (c) add({ kind: 'update_channel_details', name: s(c.name), description: s(c.description) }, 'Alterar nome ou descrição do cantor', 'Vale para todos os projetos deste cantor no Atlas.') })
    group(add => { for (const p of rows('SELECT id,title,content FROM channel_prompts WHERE channel_id = ? ORDER BY updated_at DESC LIMIT 2', channelId)) add({ kind: 'update_channel_prompt', promptId: String(p.id), title: s(p.title), content: s(p.content) }, 'Editar prompt do cantor: ' + s(p.title), s(p.content)) })
  }
  group(add => {
    const favorites = new Set(quickPromptRepository.listFavorites())
    for (const p of rows('SELECT id,name,text FROM quick_prompts WHERE project_id = ? ORDER BY updated_at DESC LIMIT 3', id)) {
      const promptId = String(p.id)
      add({ kind: 'update_project_prompt', promptId, name: s(p.name), text: s(p.text) }, 'Editar prompt: ' + s(p.name), s(p.text))
      add({ kind: 'favorite_project_prompt', promptId, favorite: favorites.has(promptId) ? 'nao' : 'sim' }, (favorites.has(promptId) ? 'Remover dos favoritos: ' : 'Favoritar: ') + s(p.name), 'Reversível.')
    }
  })
  group(add => { for (const t of rows('SELECT id,name FROM music_tracks WHERE project_id = ? ORDER BY created_at DESC LIMIT 2', id)) add({ kind: 'rename_project_track', trackId: String(t.id), name: s(t.name) }, 'Renomear faixa: ' + s(t.name), 'O arquivo de áudio não muda.') })
  group(add => {
    for (const job of rows('SELECT id,name,CASE WHEN length(clips_json) <= 400000 THEN clips_json END AS clips FROM shorts_jobs WHERE project_id = ? ORDER BY updated_at DESC LIMIT 2', id)) {
      const jobId = String(job.id), clips: unknown = JSON.parse(String(job.clips ?? '[]'))
      add({ kind: 'rename_short_project', jobId, name: s(job.name) }, 'Renomear Short: ' + s(job.name), 'O vídeo não muda.')
      if (Array.isArray(clips)) for (const c of clips.slice(0, 3) as Array<Record<string, unknown>>) add({ kind: 'update_short_copy', jobId, clipId: String(c.id), title: s(c.title), description: s(c.description) }, 'Editar textos do corte: ' + s(c.title), s(c.description))
    }
  })
  group(add => {
    if (channelId) for (const v of rows("SELECT id,title,status FROM channel_videos WHERE channel_id = ? AND status <> 'publicado' AND (project_id = ? OR shorts_job_id IN (SELECT id FROM shorts_jobs WHERE project_id = ?)) ORDER BY scheduled_date LIMIT 2", channelId, id, id))
      add({ kind: 'set_calendar_video_stage', videoId: String(v.id), stage: v.status === 'agendando' ? 'editando' : 'agendando' }, 'Mudar etapa na agenda: ' + s(v.title), 'Etapa atual: ' + s(v.status) + '. Somente agenda local.')
  })
  group(add => { for (const r of lipSyncRefRepository.list({ projectId: id }).slice(0, 3)) add({ kind: 'update_lipsync_ref_text', refId: r.id, label: r.label.trim(), prompt: r.prompt.trim(), lyrics: r.lyrics.trim() }, 'Editar referência de LipSync: ' + (r.label || 'sem nome'), r.prompt) })
  // Round-robin, so a long list in one area never hides the others.
  const out: NeuralProductionOption[] = []
  for (let i = 0; out.length < MAX_OPTIONS && groups.some(g => i < g.length); i++) for (const g of groups) if (g[i] && out.length < MAX_OPTIONS) out.push(g[i]!)
  return out
}
