/** Main-only publication adapter. The canonical Atlas "agendando/publicado" fields are
 * local calendar labels, not YouTube upload/scheduling receipts. No network or browser. */
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { getDb } from '../../db/database'
import { productionCenterRepository } from '../../repositories/productionCenterRepository'
import { channelRepository } from '../../repositories/channelRepository'
import { createChannelVideo } from '../videos/musicVideoProjectService'
import { isNeuralEnabled, normalizeNeuralOwnerId } from './NeuralAccessPolicy'
import { listNeuralScopeTargets } from './NeuralOwnership'
import { parseDateKey, todayDateKey } from '../../../shared/channelVideos'
import { parseNeuralProductionAction, isNeuralProductionId } from '../../../shared/neural/productionActions'
import type {
  NeuralProductionScope, NeuralProductionAction, NeuralProductionStatusLine,
  NeuralProductionOption, NeuralProductionPreview, NeuralProductionEvidence,
} from '../../../shared/neural/productionActions'

const DRAFT_KEY = 'production_center:v1:'
const MAX_SETTING = 2_000_000
const MAX_SHORTS_CLIPS = 400_000
const MAX_JOBS = 30
const NO_REMOTE = 'Somente o calendário/rascunho local do Atlas; não envia mídia ou agenda no YouTube.'
type PublicationAction = Extract<NeuralProductionAction, { kind: 'save_publication_draft' | 'schedule_video' | 'schedule_short' }>
type Draft = { title: string; description: string; tags: string; notes: string }
type Row = Record<string, unknown>
type Project = { id: string; channelId: string; folderPath: string | null; updatedAt: string }
type Calendar = { id: string; title: string; description: string; scheduledDate: string; status: string; updatedAt: string; shortsExportPath: string | null; projectFolderPath: string | null }
type Short = {
  jobId: string; clipId: string; title: string; description: string; exportedPath: string;
  updatedAt: string; clipStateHash: string; fileIdentity: string; calendar: Calendar | null
}
const EMPTY_DRAFT: Draft = { title: '', description: '', tags: '', notes: '' }
const sha = (data: unknown) => createHash('sha256').update(JSON.stringify(data) ?? '').digest('hex')
function fail(message: string): never { throw new Error(message) }
const isId = isNeuralProductionId
const plain = (value: unknown): value is Row => !!value && typeof value === 'object' && !Array.isArray(value)
const bounded = (value: unknown, max: number): value is string => typeof value === 'string' && value.length <= max && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(value)
function checkedAction(value: NeuralProductionAction): PublicationAction {
  const parsed = parseNeuralProductionAction(value)
  if (!parsed || (parsed.kind !== 'save_publication_draft' && parsed.kind !== 'schedule_video' && parsed.kind !== 'schedule_short')) {
    return fail('Operação de publicação não autorizada.')
  }
  if (/[\r\n\t]/.test(parsed.title) || parsed.title !== parsed.title.trim() || parsed.description !== parsed.description.trim()) {
    return fail('Remova espaços nas bordas e quebras de linha no título.')
  }
  if (parsed.kind === 'save_publication_draft') {
    if (parsed.tags.some(tag => tag !== tag.trim() || tag.includes('\t')) || parsed.notes !== parsed.notes.trim()) {
      return fail('Remova espaços nas bordas dos campos do rascunho.')
    }
    return parsed
  }
  const date = parseDateKey(parsed.scheduledDate)
  if (!parsed.description.trim() || !date || todayDateKey(date) !== parsed.scheduledDate || parsed.scheduledDate < todayDateKey()) {
    return fail('Informe descrição e uma data válida no calendário, não anterior a hoje.')
  }
  return parsed
}
function projectFor(scope: NeuralProductionScope): Project {
  if (!isId(scope.projectId) || normalizeNeuralOwnerId(scope.ownerUserId) !== scope.ownerUserId || !isNeuralEnabled(scope.ownerUserId)) {
    return fail('Sessão Neural inválida ou desativada.')
  }
  const targets = listNeuralScopeTargets(scope.ownerUserId)
  const owned = targets.find(t => t.scope === 'project' && t.id === scope.projectId)
  if (!owned?.channelId || !targets.some(t => t.scope === 'artist' && t.id === owned.channelId)) {
    return fail('A publicação exige projeto e cantor de propriedade comprovada.')
  }
  // Avoid projectRepository.get: its generic view may follow old thumbnail paths.
  const row = getDb().prepare(
    `SELECT p.id,p.channel_id,p.workspace,p.project_type,p.folder_path,p.updated_at,c.channel_type
      FROM projects p JOIN channels c ON c.id = p.channel_id WHERE p.id = ?`,
  ).get(scope.projectId) as Row | undefined
  if (!row || row.id !== scope.projectId || row.channel_id !== owned.channelId || row.project_type !== 'music'
    || (row.workspace !== 'music' && row.workspace !== null) || row.channel_type !== 'music' || !isId(row.channel_id)
    || typeof row.updated_at !== 'string') fail('Projeto musical/canal divergente ou ausente.')
  return { id: scope.projectId, channelId: row.channel_id, folderPath: typeof row.folder_path === 'string' ? row.folder_path : null, updatedAt: row.updated_at }
}
function draftFor(projectId: string): Draft {
  const length = getDb().prepare('SELECT length(value) AS n FROM app_settings WHERE key = ?').get(DRAFT_KEY + projectId)?.n
  if (length === undefined) return { ...EMPTY_DRAFT }
  if (typeof length !== 'number' || length < 2 || length > MAX_SETTING) fail('Metadados de publicação inválidos ou grandes demais.')
  const row = getDb().prepare('SELECT value FROM app_settings WHERE key = ?').get(DRAFT_KEY + projectId)
  if (!row || typeof row.value !== 'string' || row.value.length > MAX_SETTING) fail('Metadados de publicação inválidos.')
  let data: unknown
  try { data = JSON.parse(row.value) } catch { return fail('Metadados de publicação inválidos.') }
  if (!plain(data)) fail('Metadados de publicação inválidos.')
  if (data.publication === undefined) return { ...EMPTY_DRAFT }
  const publication = data.publication
  if (!plain(publication) || !bounded(publication.title, 250) || !bounded(publication.description, 30000)
    || !bounded(publication.tags, 5000) || !bounded(publication.notes, 20000)) return fail('Rascunho existente inválido; revise-o no Editor.')
  return { title: publication.title, description: publication.description, tags: publication.tags, notes: publication.notes }
}
const CALENDAR_FIELDS = 'id, channel_id, project_id, publication_kind, shorts_job_id, shorts_clip_id, CASE WHEN length(title)<=250 THEN title END AS title, CASE WHEN length(description)<=30000 THEN description END AS description, scheduled_date, status, updated_at, shorts_export_path, project_folder_path'
function calendarFor(project: Project, short?: { jobId: string; clipId: string }): Calendar | null {
  // Read two records, not LIMIT 1. Duplicate/corrupt binding is an authorization failure.
  const rows: Row[] = short
    ? getDb().prepare(`SELECT ${CALENDAR_FIELDS} FROM channel_videos WHERE shorts_job_id = ? AND shorts_clip_id = ? LIMIT 2`).all(short.jobId, short.clipId)
    : getDb().prepare(`SELECT ${CALENDAR_FIELDS} FROM channel_videos WHERE project_id = ? LIMIT 2`).all(project.id)
  if (!rows.length) return null
  if (rows.length !== 1) return fail('Publicação do calendário ambígua; revise-a manualmente.')
  const row = rows[0]!
  if (row.channel_id !== project.channelId || (short
    ? row.publication_kind !== 'short' || row.project_id !== null || row.shorts_job_id !== short.jobId || row.shorts_clip_id !== short.clipId
    : (row.publication_kind !== 'video' && row.publication_kind !== null) || row.project_id !== project.id || row.shorts_job_id != null || row.shorts_clip_id != null)) {
    return fail('Vínculo do calendário diverge do projeto/cantor.')
  }
  const date = typeof row.scheduled_date === 'string' ? parseDateKey(row.scheduled_date) : null
  if (!isId(row.id) || !bounded(row.title, 250) || !bounded(row.description, 30000)
    || typeof row.scheduled_date !== 'string' || !date || todayDateKey(date) !== row.scheduled_date
    || !['colocando', 'editando', 'agendando', 'publicado'].includes(String(row.status)) || typeof row.updated_at !== 'string') {
    return fail('Dados existentes de calendário inválidos.')
  }
  return { id: row.id, title: row.title, description: row.description, scheduledDate: row.scheduled_date, status: String(row.status), updatedAt: row.updated_at,
    shortsExportPath: typeof row.shorts_export_path === 'string' ? row.shorts_export_path : null,
    projectFolderPath: typeof row.project_folder_path === 'string' ? row.project_folder_path : null }
}
function assertCalendarWritable(calendar: Calendar | null) {
  if (calendar && calendar.status !== 'agendando') fail('Somente novas entradas e entradas em agendamento podem ser alteradas pelo Neural. Revise os demais estados manualmente.')
}
/** No network/UNC, symlink, traversal, different project directory or caller-supplied path.
 * Existing local export identity is rechecked in the approval fingerprint. */
function verifyShortFile(root: string | null, source: unknown): { path: string; identity: string } {
  if (!root || !path.isAbsolute(root) || typeof source !== 'string' || !path.isAbsolute(source)
    || /^[\\/]{2}/.test(root) || /^[\\/]{2}/.test(source) || path.extname(source).toLowerCase() !== '.mp4'
    || root.length > 2048 || source.length > 2048) return fail('Exportação local de Short indisponível.')
  if (process.platform === 'win32' && (!/^[a-z]:[\\/]/i.test(root) || !/^[a-z]:[\\/]/i.test(source) || root.slice(2).includes(':') || source.slice(2).includes(':'))) fail('Caminho de exportação não é local.')
  const rootAbs = path.resolve(root), sourceAbs = path.resolve(source)
  if (rootAbs === path.parse(rootAbs).root) fail('Pasta raiz não é escopo de projeto.')
  const rel = path.relative(rootAbs, sourceAbs)
  if (!rel || rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) fail('Exportação fora da pasta do projeto.')
  // Check every component; an inner symlink or ancestor junction cannot divert the path.
  let cursor = sourceAbs
  const fsRoot = path.parse(sourceAbs).root
  for (let n = 0; cursor !== fsRoot && n < 128; n++) {
    const stat = fs.lstatSync(cursor)
    if (stat.isSymbolicLink() || (cursor !== sourceAbs && !stat.isDirectory())) fail('Caminho de exportação não é gerenciado.')
    cursor = path.dirname(cursor)
  }
  if (cursor !== fsRoot) fail('Caminho de exportação excessivo.')
  const rootStat = fs.lstatSync(rootAbs), stat = fs.lstatSync(sourceAbs)
  const samePath = (a: string, b: string) => process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b
  if (!rootStat.isDirectory() || !stat.isFile() || stat.size <= 0 || !samePath(fs.realpathSync(rootAbs), rootAbs)
    || !samePath(fs.realpathSync(sourceAbs), sourceAbs)) fail('Exportação de Short inválida.')
  return { path: sourceAbs, identity: sha({ path: sourceAbs, size: stat.size, dev: stat.dev, ino: stat.ino, mtimeMs: stat.mtimeMs, ctimeMs: stat.ctimeMs }) }
}
function verifiedShortFile(root: string | null, source: unknown): { path: string; identity: string } {
  try { return verifyShortFile(root, source) } catch {
    // Never pass filesystem paths or raw syscall errors to the renderer/logical status API.
    return fail('Exportação local de Short indisponível, insegura ou fora da pasta do projeto.')
  }
}
function shortJob(project: Project, jobId: string) {
  const row = getDb().prepare(
    'SELECT id,project_id,updated_at,CASE WHEN length(clips_json) <= ? THEN clips_json ELSE NULL END AS clips_json FROM shorts_jobs WHERE id = ? AND project_id = ?',
  ).get(MAX_SHORTS_CLIPS, jobId, project.id) as Row | undefined
  if (!row || row.project_id !== project.id || row.id !== jobId || typeof row.updated_at !== 'string'
    || typeof row.clips_json !== 'string' || row.clips_json.length > MAX_SHORTS_CLIPS) return fail('Short não pertence inequivocamente ao projeto.')
  let clips: unknown
  try { clips = JSON.parse(row.clips_json) } catch { return fail('Dados de Shorts inválidos.') }
  if (!Array.isArray(clips) || clips.length > 100 || !clips.every(plain)
    || clips.some(c => c.publicationChannelId != null && c.publicationChannelId !== project.channelId)) return fail('Vínculo de cantor em Shorts divergente ou inválido.')
  return { updatedAt: row.updated_at, clips: clips as Row[] }
}
function shortFromJob(project: Project, jobId: string, clipId: string, job: ReturnType<typeof shortJob>): Short {
  const matching = job.clips.filter(c => c.id === clipId)
  if (matching.length !== 1) return fail('Clipe de Short ausente ou ambíguo.')
  const clip = matching[0]!
  if (clip.accepted !== true) fail('Short não foi aprovado para uso.')
  const file = verifiedShortFile(project.folderPath, clip.exportedPath)
  const title = bounded(clip.title, 100) ? clip.title.trim() : ''
  const description = bounded(clip.description, 2000) ? clip.description.trim() : ''
  return { jobId, clipId, title, description, exportedPath: file.path, updatedAt: job.updatedAt,
    clipStateHash: sha(clip), fileIdentity: file.identity, calendar: calendarFor(project, { jobId, clipId }) }
}
function shortFor(project: Project, jobId: string, clipId: string): Short {
  return shortFromJob(project, jobId, clipId, shortJob(project, jobId))
}
function knownShorts(project: Project): Short[] {
  const rows = getDb().prepare('SELECT id FROM shorts_jobs WHERE project_id = ? ORDER BY updated_at DESC,id LIMIT ?').all(project.id, MAX_JOBS)
  const results: Short[] = []
  let inspected = 0
  for (const row of rows) {
    if (results.length >= 20 || inspected >= 60) break
    if (!isId(row.id)) continue
    try {
      const job = shortJob(project, row.id)
      for (const clip of job.clips) {
        if (results.length >= 20 || inspected >= 60) break
        inspected++
        if (!isId(clip.id)) continue
        try { results.push(shortFromJob(project, row.id, clip.id, job)) } catch { /* only explicit owned, approved, managed exports */ }
      }
    } catch { /* no fallback ownership by file/name */ }
  }
  return results
}
function safeText(value: string) { return value.replace(/[\r\n\t]+/g, ' ').slice(0, 100) }
export function readNeuralPublicationStatus(scope: NeuralProductionScope): NeuralProductionStatusLine[] {
  const project = projectFor(scope)
  const draft = draftFor(project.id)
  const calendar = calendarFor(project)
  const shorts = knownShorts(project)
  const ownedEditors = getDb().prepare(
    `SELECT COUNT(DISTINCT e.id) AS n FROM editor_projects e JOIN ai_studio_runs r ON r.editor_project_id = e.id
      WHERE e.music_project_id = ? AND e.channel_id = ? AND r.project_id = e.music_project_id
      AND r.channel_id = e.channel_id AND r.owner_user_id = ? AND e.last_export_path IS NOT NULL AND trim(e.last_export_path) <> ''
      AND NOT EXISTS (SELECT 1 FROM ai_studio_runs o WHERE o.editor_project_id = e.id
        AND (o.owner_user_id IS NULL OR o.owner_user_id <> ? OR o.project_id IS NOT e.music_project_id OR o.channel_id IS NOT e.channel_id))`,
  ).get(project.id, project.channelId, scope.ownerUserId, scope.ownerUserId)?.n
  return [
    { label: 'Rascunho local', value: draft.title ? 'Título: ' + safeText(draft.title) : 'Sem título salvo' },
    { label: 'Descrição', value: draft.description ? 'Preenchida (' + draft.description.length + ' caracteres)' : 'Ausente' },
    { label: 'Agenda do vídeo principal', value: calendar ? calendar.scheduledDate + ' · ' + calendar.status + ' (registro local)' : 'Sem entrada local' },
    { label: 'Montagens com registro de exportação', value: String(typeof ownedEditors === 'number' ? ownedEditors : 0) + ' (não verifica mídia atual)' },
    { label: 'Shorts exportados elegíveis (amostra limitada)', value: String(shorts.length) },
  ]
}
export function listNeuralPublicationOptions(scope: NeuralProductionScope): NeuralProductionOption[] {
  const project = projectFor(scope), draft = draftFor(project.id), calendar = calendarFor(project)
  const options: NeuralProductionOption[] = []
  if (calendar === null || calendar.status === 'agendando') {
    const title = calendar?.title || draft.title
    const description = calendar?.description || draft.description
    const scheduledDate = calendar && calendar.scheduledDate >= todayDateKey() ? calendar.scheduledDate : todayDateKey()
    const action = { kind: 'schedule_video' as const, title: title.trim(), description: description.trim(), scheduledDate }
    try {
      checkedAction(action)
      options.push({ action, label: 'Agendar vídeo principal no Atlas', detail: 'Revisar os textos e a data local. ' + NO_REMOTE })
    } catch { /* form can supply missing or edited text */ }
  }
  for (const short of knownShorts(project)) {
    if (short.calendar && short.calendar.status !== 'agendando') continue
    const action = { kind: 'schedule_short' as const, jobId: short.jobId, clipId: short.clipId,
      title: (short.calendar?.title || short.title).trim(), description: (short.calendar?.description || short.description).trim(),
      scheduledDate: short.calendar && short.calendar.scheduledDate >= todayDateKey() ? short.calendar.scheduledDate : todayDateKey() }
    try {
      checkedAction(action)
      options.push({ action, label: 'Agendar Short local: ' + safeText(action.title), detail: NO_REMOTE })
    } catch { /* no fabricated editorial copy; user can edit metadata first */ }
  }
  return options
}
function previewState(scope: NeuralProductionScope, raw: NeuralProductionAction) {
  const action = checkedAction(raw), project = projectFor(scope), draft = draftFor(project.id), calendar = calendarFor(project)
  const short = action.kind === 'schedule_short' ? shortFor(project, action.jobId, action.clipId) : null
  const existing = short ? short.calendar : calendar
  assertCalendarWritable(existing)
  if (action.kind === 'save_publication_draft') {
    if (sha(draft) === sha({ title: action.title, description: action.description, tags: action.tags.join(', '), notes: action.notes })) fail('O rascunho já contém estes valores.')
  } else if (existing && existing.title === action.title && existing.description === action.description && existing.scheduledDate === action.scheduledDate) {
    fail('A agenda local já contém estes valores.')
  }
  const fingerprint = sha({ owner: scope.ownerUserId, project, action, draft, calendar, short })
  return { action, project, draft, existing, short, fingerprint }
}
export function previewNeuralPublication(scope: NeuralProductionScope, action: NeuralProductionAction): NeuralProductionPreview {
  const state = previewState(scope, action)
  const a = state.action
  const detail = [
    NO_REMOTE,
    'Antes: ' + (state.existing ? state.existing.scheduledDate + ' · ' + state.existing.status + ' · ' + safeText(state.existing.title) : 'sem agenda local'),
    ...(a.kind === 'save_publication_draft' ? ['Rascunho anterior: ' + (state.draft.title ? safeText(state.draft.title) + ' · ' + state.draft.description.length + ' caracteres na descrição' : 'sem título salvo')] : []),
    'Título: ' + a.title, 'Descrição:\n' + a.description,
    ...(a.kind === 'save_publication_draft' ? ['Tags: ' + a.tags.join(', '), 'Notas:\n' + a.notes,
      state.existing ? 'Há agenda existente. O salvamento do rascunho não altera essa agenda.' : 'Não cria uma entrada no calendário.']
      : ['Data local: ' + a.scheduledDate, state.existing ? 'Atualiza uma entrada local em agendamento.' : 'Cria uma entrada local em agendamento.',
        'Não copia thumbnail nem marca como publicado.', ...(state.short ? ['Vincula a entrada ao MP4 local aprovado do Short.'] : [])]),
  ]
  return { title: a.kind === 'save_publication_draft' ? 'Salvar rascunho local de publicação'
    : a.kind === 'schedule_short' ? 'Agendar Short no calendário local' : 'Agendar vídeo principal no calendário local', detail, fingerprint: state.fingerprint }
}
/** Must be called only via the Neural native-confirmation, durable dispatch gate. No retry:
 * an exception may follow a canonical local effect; caller must mark outcome uncertain. */
export async function dispatchNeuralPublication(scope: NeuralProductionScope, raw: NeuralProductionAction,
  expectedFingerprint: string, requestId: string, assertCurrent: () => Promise<void>): Promise<NeuralProductionEvidence> {
  if (!isId(requestId) || !/^[a-f0-9]{64}$/.test(expectedFingerprint)) fail('Solicitação de publicação inválida.')
  await assertCurrent()
  const state = previewState(scope, raw)
  if (state.fingerprint !== expectedFingerprint) fail('Publicação, vínculo, data ou exportação mudaram. Gere uma nova revisão.')
  // Synchronous canonical write follows fresh scope+state and session revalidation; no await,
  // native network/provider or generic IPC dispatch in between.
  const a = state.action
  if (a.kind === 'save_publication_draft') {
    const text = { title: a.title, description: a.description, tags: a.tags.join(', '), notes: a.notes }
    productionCenterRepository.savePublicationDraft(state.project.id, text)
    projectFor(scope)
    if (sha(draftFor(state.project.id)) !== sha(text)) return fail('Rascunho escrito, mas não foi possível comprovar os valores.')
    return { kind: 'observed', evidenceId: sha({ projectId: scope.projectId, text }) }
  }
  const fields = { title: a.title, description: a.description, scheduledDate: a.scheduledDate }
  let video
  if (state.existing) {
    video = channelRepository.updateVideo(state.existing.id, { ...fields, ...(state.short ? {
      shortsExportPath: state.short.exportedPath, projectFolderPath: path.dirname(state.short.exportedPath),
    } : {}) })
  } else if (a.kind === 'schedule_short' && state.short) {
    // The same local channelRepository contract as scheduleShortsPublication, with prior
    // exact-project ownership / export checks; avoid its unrelated legacy fallback scans.
    video = channelRepository.createVideo({ ...fields, channelId: state.project.channelId, status: 'agendando',
      publicationKind: 'short', projectId: null, shortsJobId: state.short.jobId, shortsClipId: state.short.clipId,
      shortsExportPath: state.short.exportedPath, projectFolderPath: path.dirname(state.short.exportedPath) })
  } else if (a.kind === 'schedule_video') {
    video = createChannelVideo({ ...fields, channelId: state.project.channelId, projectId: state.project.id,
      projectFolderPath: state.project.folderPath, publicationKind: 'video', status: 'agendando' })
  } else return fail('Short não está vinculado.')
  if (!video || !isId(video.id)) fail('Resultado local não comprovado.')
  const current = projectFor(scope)
  if (current.channelId !== state.project.channelId) fail('O vínculo mudou após a escrita.')
  const observed = calendarFor(current, state.short ?? undefined)
  if (!observed || observed.id !== video.id || observed.status !== 'agendando' || observed.title !== fields.title
    || observed.description !== fields.description || observed.scheduledDate !== fields.scheduledDate
    || (state.short && (observed.shortsExportPath !== state.short.exportedPath || observed.projectFolderPath !== path.dirname(state.short.exportedPath)))) fail('Resultado local não comprovado.')
  // Calendar and draft are intentionally separate writes; no automatic thumbnail/remote effects.
  return { kind: 'observed', evidenceId: observed.id }
}
