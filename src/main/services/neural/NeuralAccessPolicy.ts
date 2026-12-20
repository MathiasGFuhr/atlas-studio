import { randomUUID } from 'node:crypto'
import { getDb, requestDatabasePersistSoon } from '../../db/database'
import type { NeuralSetEnabledInput, NeuralSetContinuityInput, NeuralSetFeatureInput, NeuralSnapshot } from '../../../shared/neural/contracts'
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

function readPreference(owner: string): { enabled: boolean; continuityEnabled: boolean; consentId: string | null; continuityMediaConsentId: string | null; contextEnabled: boolean; contextConsentId:string|null; learningEnabled: boolean; learningConsentId: string | null; visionEnabled:boolean; visionConsentId:string|null; webResearchEnabled:boolean; webConsentId:string|null } {
  const off = { enabled: false, continuityEnabled: false, consentId: null, continuityMediaConsentId: null, contextEnabled: false, contextConsentId:null, learningEnabled: false, learningConsentId: null, visionEnabled:false,visionConsentId:null, webResearchEnabled:false,webConsentId:null }
  const row = getDb().prepare('SELECT value FROM app_settings WHERE key = ?').get(preferenceKey(owner))
  if (typeof row?.value !== 'string') return off
  try {
    const parsed: unknown = JSON.parse(row.value)
    if (typeof parsed !== 'object' || parsed === null || !('version' in parsed) || parsed.version !== 1 || !('enabled' in parsed) || parsed.enabled !== true) return off
    const consentId = 'continuityConsentId' in parsed && typeof parsed.continuityConsentId === 'string' ? parsed.continuityConsentId : null
    const continuityMediaConsentId = 'continuityMediaConsentId' in parsed && typeof parsed.continuityMediaConsentId === 'string' ? parsed.continuityMediaConsentId : null
    const learningConsentId = 'learningConsentId' in parsed && typeof parsed.learningConsentId === 'string' ? parsed.learningConsentId : null
    const contextConsentId = 'contextConsentId' in parsed && typeof parsed.contextConsentId==='string' ? parsed.contextConsentId : null
    const visionConsentId = 'visionConsentId' in parsed && typeof parsed.visionConsentId==='string' ? parsed.visionConsentId : null
    const webConsentId = 'webConsentId' in parsed && typeof parsed.webConsentId==='string' ? parsed.webConsentId : null
    return { enabled: true, webResearchEnabled:'webResearchEnabled' in parsed && parsed.webResearchEnabled===true && !!webConsentId,webConsentId, continuityMediaConsentId, contextConsentId, visionConsentId, visionEnabled:'visionEnabled' in parsed && parsed.visionEnabled===true, contextEnabled: 'contextEnabled' in parsed && parsed.contextEnabled === true, learningEnabled: 'learningEnabled' in parsed && parsed.learningEnabled === true && !!learningConsentId, learningConsentId, continuityEnabled: 'continuityEnabled' in parsed && parsed.continuityEnabled === true && !!consentId, consentId }
  } catch { return off }
}
export function isNeuralEnabled(owner: string): boolean { return readPreference(owner).enabled }
export function isNeuralContinuityEnabled(owner: string): boolean { return readPreference(owner).continuityEnabled }
export function continuityConsentId(owner: string): string | null { const p = readPreference(owner); return p.continuityEnabled ? p.consentId : null }
export function continuityMediaConsentId(owner: string): string | null { const p = readPreference(owner); return p.continuityEnabled ? p.continuityMediaConsentId : null }

/** Fast path: a instalação sem opt-in não resolve autenticação nem lê jobs do Continuity. */
export function hasAnyNeuralContinuityOptIn(): boolean {
  const rows = getDb().prepare('SELECT value FROM app_settings WHERE key LIKE ?').all(PREFERENCE_PREFIX + '%')
  return rows.some(row => {
    try { const p = JSON.parse(String(row.value)); return p?.version === 1 && p.enabled === true && p.continuityEnabled === true && typeof p.continuityConsentId === 'string' } catch { return false }
  })
}

export function setNeuralContinuityEnabled(authenticatedOwner: unknown, input: NeuralSetContinuityInput): void {
  const owner = requireNeuralEnabled(authenticatedOwner, input.expectedAccountId)
  if (typeof input.enabled !== 'boolean' || (input.verifyManagedMedia !== undefined && typeof input.verifyManagedMedia !== 'boolean') || (!input.enabled && input.verifyManagedMedia === true)) throw new Error('Ativação inválida.')
  const mediaConsent = input.enabled && input.verifyManagedMedia !== false ? (continuityMediaConsentId(owner) ?? (input.verifyManagedMedia === true ? randomUUID() : null)) : null
  const db = getDb()
  db.prepare('INSERT INTO app_settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value')
    .run(preferenceKey(owner), JSON.stringify({ version: 1, ...readPreference(owner), enabled: true, continuityEnabled: input.enabled, continuityMediaConsentId: mediaConsent, continuityConsentId: input.enabled ? (continuityConsentId(owner) ?? randomUUID()) : null }))
  if (!requestDatabasePersistSoon()) db.persist()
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
  const p = readPreference(owner)
  return { accountId: owner, enabled: true, ...(p.contextEnabled ? { contextEnabled: true } : {}), ...(p.learningEnabled ? { learningEnabled: true } : {}), ...(p.continuityEnabled ? { continuityEnabled: true } : {}), ...(p.visionEnabled ? { visionEnabled:true } : {}), ...(p.webResearchEnabled ? {webResearchEnabled:true} : {}), personalMemoryCounts: counts }
}

/** Chamado imediatamente após resolver a sessão no main process. Uma única escrita SQL
 * síncrona, no banco canônico, com persistência coalescida já existente.
 * O ID esperado é exclusivamente uma precondição contra mudanças de conta na interface.
 */
export function setNeuralEnabled(authenticatedOwner: unknown, input: NeuralSetEnabledInput): NeuralSnapshot {
  const owner = normalizeNeuralOwnerId(authenticatedOwner)
  if (!owner || !input || input.expectedAccountId !== owner || typeof input.enabled !== 'boolean' ||
      (input.automaticLocal !== undefined && typeof input.automaticLocal !== 'boolean') || (!input.enabled && input.automaticLocal === true)) {
    throw new Error('A sessão mudou ou a autorização do Atlas Neural é inválida.')
  }
  // A única ação de ativação local habilita aprendizado e continuidade. Não
  // autoriza leitura física de mídia, pesquisa web, Vision ou envio ao provedor.
  // Se já ativo, preserva preferências e consentimentos anteriores.
  const previous = readPreference(owner)
  const next = input.enabled && input.automaticLocal ? {
    version: 1, ...previous, enabled: true,
    continuityEnabled: true, continuityConsentId: previous.consentId ?? randomUUID(),
    learningEnabled: true, learningConsentId: previous.learningConsentId ?? randomUUID(),
  } : { version: 1, enabled: input.enabled }
  const db = getDb()
  db.prepare(
    'INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value',
  ).run(preferenceKey(owner), JSON.stringify(next))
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

export function isNeuralVisionEnabled(owner:string):boolean {return readPreference(owner).visionEnabled}
export function neuralVisionConsentId(owner:string):string|null {const p=readPreference(owner);return p.visionEnabled?p.visionConsentId:null}
export function isNeuralContextEnabled(owner: string): boolean { return readPreference(owner).contextEnabled }
export function neuralContextConsentId(owner:string):string|null {const p=readPreference(owner);return p.contextEnabled?p.contextConsentId:null}
export function learningConsentId(owner: string): string | null { const p = readPreference(owner); return p.learningEnabled ? p.learningConsentId : null }
export function hasAnyNeuralFeatureOptIn(feature: 'context' | 'learning'): boolean {
  const rows = getDb().prepare('SELECT value FROM app_settings WHERE key LIKE ?').all(PREFERENCE_PREFIX + '%')
  return rows.some(row => {
    try {
      const p = JSON.parse(String(row.value))
      return p?.version === 1 && p.enabled === true && (feature === 'context' ? p.contextEnabled === true : p.learningEnabled === true && typeof p.learningConsentId === 'string')
    } catch { return false }
  })
}
export function neuralWebConsentId(owner:string):string|null {const p=readPreference(owner);return p.webResearchEnabled?p.webConsentId:null}
export function setNeuralFeature(authenticatedOwner: unknown, input: NeuralSetFeatureInput): NeuralSnapshot {
  const owner = requireNeuralEnabled(authenticatedOwner, input.expectedAccountId)
  if (typeof input.enabled !== 'boolean' || !['context','learning','vision','web'].includes(input.feature)) throw new Error('Ativação inválida.')
  const p = readPreference(owner)
  const next = { version: 1, ...p, continuityConsentId: p.consentId, ...(input.feature === 'context' ? { contextEnabled: input.enabled,contextConsentId:input.enabled?(p.contextConsentId??randomUUID()):null } : input.feature === 'vision' ? {visionEnabled:input.enabled,visionConsentId:input.enabled?(p.visionConsentId??randomUUID()):null} : input.feature==='web' ? {webResearchEnabled:input.enabled,webConsentId:input.enabled?(p.webConsentId??randomUUID()):null} : { learningEnabled: input.enabled, learningConsentId: input.enabled ? (p.learningConsentId ?? randomUUID()) : null }) }
  const db = getDb()
  db.prepare('INSERT INTO app_settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(preferenceKey(owner),JSON.stringify(next))
  if (!requestDatabasePersistSoon()) db.persist()
  return readNeuralSnapshot(owner)
}
