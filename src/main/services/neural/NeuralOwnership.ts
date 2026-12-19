import { getDb } from '../../db/database'
import type { NeuralMemoryScope, NeuralScopeTarget } from '../../../shared/neural/contracts'

/** O catálogo legado de canais/projetos não tem dono. Exigir evidência explícita e
 * unívoca no AI Studio, não inferir propriedade de nome, arquivo, ou primeiro run.
 * Não reclamar local_default nem transferir registros automaticamente.
 */
export function listNeuralScopeTargets(owner: string): NeuralScopeTarget[] {
  const db = getDb()
  const artists = db.prepare(
    `SELECT a.channel_id AS id, a.stage_name AS name FROM artist_profiles a
      JOIN channels c ON c.id = a.channel_id
      WHERE a.owner_user_id = ? AND NOT EXISTS (
        SELECT 1 FROM ai_studio_runs r WHERE r.channel_id = a.channel_id
          AND (r.owner_user_id IS NULL OR r.owner_user_id <> ?)
      ) ORDER BY a.stage_name, a.channel_id`,
  ).all(owner, owner)
  const artistIds = new Set(artists.map(row => String(row.id)))
  const projects = db.prepare(
    `SELECT DISTINCT p.id, p.name, p.channel_id FROM projects p
      JOIN ai_studio_runs r ON r.project_id = p.id AND r.owner_user_id = ?
      WHERE (r.channel_id IS p.channel_id) AND NOT EXISTS (
        SELECT 1 FROM ai_studio_runs other WHERE other.project_id = p.id AND
        (other.owner_user_id IS NULL OR other.owner_user_id <> ? OR other.channel_id IS NOT p.channel_id)
      ) ORDER BY p.name, p.id`,
  ).all(owner, owner)
  return [
    { scope: 'user', id: null, label: 'Minha memória', channelId: null },
    ...artists.map(row => ({ scope: 'artist' as const, id: String(row.id), label: String(row.name), channelId: String(row.id) })),
    ...projects.filter(row => !row.channel_id || artistIds.has(String(row.channel_id)))
      .map(row => ({ scope: 'project' as const, id: String(row.id), label: String(row.name), channelId: row.channel_id ? String(row.channel_id) : null })),
  ]
}

export function resolveNeuralTarget(targets: NeuralScopeTarget[], scope: NeuralMemoryScope, id: string | null): NeuralScopeTarget {
  const target = targets.find(item => item.scope === scope && item.id === id)
  if (!target) throw new Error('Vínculo de memória não autorizado ou indisponível.')
  return target
}

/** O editor legado não tem owner. Só expor editores explicitamente vinculados por um
 * run de propriedade inequívoca, nunca pelo nome nem por musicProjectId sozinho. */
export function listNeuralEditors(owner: string): Array<{ id: string; name: string; musicProjectId: string; channelId: string | null }> {
  const projects = new Set(listNeuralScopeTargets(owner).filter(t => t.scope === 'project').map(t => t.id))
  return getDb().prepare(
    `SELECT DISTINCT e.id, e.name, e.music_project_id, e.channel_id FROM editor_projects e
      JOIN projects p ON p.id = e.music_project_id AND p.channel_id IS e.channel_id
      JOIN ai_studio_runs r ON r.editor_project_id = e.id AND r.project_id = e.music_project_id AND r.owner_user_id = ?
      WHERE NOT EXISTS (SELECT 1 FROM ai_studio_runs other WHERE other.editor_project_id = e.id
        AND (other.owner_user_id IS NULL OR other.owner_user_id <> ? OR other.project_id IS NOT e.music_project_id OR other.channel_id IS NOT e.channel_id))
      ORDER BY e.name, e.id`,
  ).all(owner, owner).filter(row => projects.has(String(row.music_project_id))).map(row => ({ id: String(row.id), name: String(row.name), musicProjectId: String(row.music_project_id), channelId: row.channel_id ? String(row.channel_id) : null }))
}
