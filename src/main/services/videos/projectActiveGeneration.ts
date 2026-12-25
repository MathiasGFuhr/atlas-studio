import { getDb } from '../../db/database'

/**
 * O que ainda está gerando, ou vai gerar sozinho, neste projeto. Só lê o banco local.
 * Trabalho pausado que nunca foi enviado não conta: nada continua gastando depois da exclusão.
 */
export function listActiveGeneration(projectId: string): string[] {
  const db = getDb()
  const has = (sql: string) => Boolean(db.prepare(`SELECT EXISTS (${sql}) AS found`).get(projectId)?.found)
  const active: string[] = []

  if (has(`
    SELECT 1 FROM comfy_batches b JOIN comfy_jobs j ON j.batch_id = b.id
    WHERE b.project_id = ?
      AND ((b.status IN ('running', 'paused') AND j.status IN ('uploading', 'queued', 'downloading'))
        OR (b.status = 'running' AND j.status = 'pending'))`)) active.push('vídeos LipSync na GPU')

  if (has(`
    SELECT 1 FROM flow_video_scenes s
    JOIN flow_video_batches b ON b.id = s.batch_id
    JOIN projects p ON p.id = s.project_id
    WHERE s.project_id = ? AND COALESCE(s.deleted_at, '') = ''
      AND ((s.status IN ('generating_image', 'generating_video') AND b.status IN ('running', 'paused', 'waiting_approval'))
        OR (s.status = 'queued' AND b.status = 'running' AND COALESCE(p.flow_status, 'active') != 'paused'))`)) {
    active.push('imagens ou vídeos no Atlas Flow')
  }

  // Os jobs ativos viram `interrupted_recoverable` ao abrir o Atlas: os que restam são desta sessão.
  if (has(`
    SELECT 1 FROM ai_studio_async_jobs
    WHERE project_id = ? AND status IN ('queued', 'running', 'awaiting_provider', 'downloading', 'reconciling')`)
    || has(`
    SELECT 1 FROM ai_studio_runs
    WHERE project_id = ? AND autonomy_level = 'autonomous_bounded'
      AND status IN ('analyzing', 'planning', 'producing')
      AND COALESCE(production_state, '') NOT IN ('paused', 'exported')`)) {
    active.push('uma produção do Clipe com IA')
  }
  return active
}

export function assertNoActiveGeneration(projectId: string): void {
  const active = listActiveGeneration(projectId)
  if (!active.length) return
  throw new Error(
    `Este projeto está gerando ${active.join(' e ')} agora. Pause ou cancele e espere terminar o que já foi enviado antes de excluir.`,
  )
}
