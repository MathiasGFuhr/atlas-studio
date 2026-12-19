import { getDb, requestDatabasePersistSoon } from '../../db/database'
import type { NeuralSetEnabledInput, NeuralSnapshot } from '../../../shared/neural/contracts'
import { unavailableNeuralSnapshot } from '../../../shared/neural/contracts'

const PREFERENCE_PREFIX = 'atlas_neural:v1:preferences:'

/** Somente IDs obtidos de sessão autenticada são elegíveis. Sem herança de local_default. */
export function normalizeNeuralOwnerId(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const owner = value.trim()
  if (!owner || owner.length > 128 || owner.toLowerCase() === 'local_default') return null
  return owner
}

function preferenceKey(owner: string): string {
  return PREFERENCE_PREFIX + encodeURIComponent(owner)
}

export function isNeuralEnabled(owner: string): boolean {
  const row = getDb().prepare('SELECT value FROM app_settings WHERE key = ?').get(preferenceKey(owner))
  if (typeof row?.value !== 'string') return false
  try {
    const parsed: unknown = JSON.parse(row.value)
    return typeof parsed === 'object' && parsed !== null &&
      'version' in parsed && parsed.version === 1 &&
      'enabled' in parsed && parsed.enabled === true
  } catch {
    return false
  }
}

/** N01 inicial: somente contagens de memória pessoal da própria conta, sem carregar valores,
 * sem escopos de artista/projeto enquanto seus vínculos não forem validados pelo backend.
 * O Neural desligado nunca consulta a tabela de memórias.
 */
export function readNeuralSnapshot(authenticatedOwner: unknown): NeuralSnapshot {
  const owner = normalizeNeuralOwnerId(authenticatedOwner)
  if (!owner) return unavailableNeuralSnapshot()
  if (!isNeuralEnabled(owner)) {
    return { accountId: owner, enabled: false, personalMemoryCounts: null }
  }
  const rows = getDb().prepare(
    `SELECT status, COUNT(*) AS total FROM ai_studio_memory_items
     WHERE owner_user_id = ? AND scope = 'user' AND channel_id IS NULL AND project_id IS NULL
       AND deleted_at IS NULL AND status IN ('confirmed', 'candidate')
     GROUP BY status`,
  ).all(owner)
  const counts = { confirmed: 0, candidate: 0 }
  for (const row of rows) {
    if (row.status === 'confirmed' || row.status === 'candidate') {
      counts[row.status] = Number(row.total)
    }
  }
  return { accountId: owner, enabled: true, personalMemoryCounts: counts }
}

/** Chamado imediatamente após resolver a sessão no main process. Uma única escrita SQL
 * síncrona, no banco canônico, com persistência coalescida já existente.
 * O ID esperado é exclusivamente uma precondição contra mudanças de conta na interface.
 */
export function setNeuralEnabled(authenticatedOwner: unknown, input: NeuralSetEnabledInput): NeuralSnapshot {
  const owner = normalizeNeuralOwnerId(authenticatedOwner)
  if (!owner || !input || input.expectedAccountId !== owner || typeof input.enabled !== 'boolean') {
    throw new Error('A sessão mudou ou a autorização do Atlas Neural é inválida.')
  }
  const db = getDb()
  db.prepare(
    'INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value',
  ).run(preferenceKey(owner), JSON.stringify({ version: 1, enabled: input.enabled }))
  if (!requestDatabasePersistSoon()) db.persist()
  return readNeuralSnapshot(owner)
}

/** Identidade real já resolvida pelo main; o argumento esperado é só proteção de tela antiga. */
export function requireNeuralEnabled(authenticatedOwner: unknown, expectedAccountId: string): string {
  const owner = normalizeNeuralOwnerId(authenticatedOwner)
  if (!owner || owner !== expectedAccountId || !isNeuralEnabled(owner)) {
    throw new Error('Atlas Neural desativado ou sessão alterada.')
  }
  return owner
}
