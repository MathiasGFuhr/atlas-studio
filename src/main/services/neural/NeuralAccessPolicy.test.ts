import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppDatabase } from '../../db/database'

let activeDb: AppDatabase
let memoryQueries = 0
vi.mock('../../db/database', () => ({
  getDb: () => ({
    ...activeDb,
    prepare: (sql: string) => {
      if (sql.includes('FROM ai_studio_memory_items')) memoryQueries++
      return activeDb.prepare(sql)
    },
  }),
  requestDatabasePersistSoon: () => true,
}))

import { createIsolatedTestDb } from '../aiStudio/aiStudioTestDb'
import { readNeuralSnapshot, setNeuralEnabled, setNeuralContinuityEnabled, continuityMediaConsentId, continuityConsentId, learningConsentId, setNeuralFeature } from './NeuralAccessPolicy'

function addMemory(id: string, owner: string, status: string, scope = 'user', channel: string | null = null, project: string | null = null, deleted: string | null = null) {
  activeDb.prepare(
    `INSERT INTO ai_studio_memory_items
     (id, owner_user_id, scope, channel_id, project_id, category, memory_key, status, created_at, updated_at, deleted_at)
     VALUES (?, ?, ?, ?, ?, 'test', 'key', ?, '2026-12-19', '2026-12-19', ?)`,
  ).run(id, owner, scope, channel, project, status, deleted)
}

describe('Atlas Neural — opt-in local e escopo de conta', () => {
  beforeEach(async () => {
    activeDb = await createIsolatedTestDb()
    memoryQueries = 0
  })

  it('começa desligado sem consultar memórias nem escrever configuração', () => {
    addMemory('a', 'owner-a', 'confirmed')
    expect(readNeuralSnapshot('owner-a')).toEqual({ accountId: 'owner-a', enabled: false, personalMemoryCounts: null })
    expect(memoryQueries).toBe(0)
    expect(activeDb.prepare("SELECT key FROM app_settings WHERE key LIKE 'atlas_neural:%'").all()).toEqual([])
  })

  it('não aceita identidade ausente ou legada compartilhada', () => {
    addMemory('legacy', 'local_default', 'confirmed')
    for (const id of [null, '', 'local_default', ' LOCAL_DEFAULT ']) {
      expect(readNeuralSnapshot(id)).toEqual({ accountId: null, enabled: false, personalMemoryCounts: null })
    }
    expect(() => setNeuralEnabled('local_default', { expectedAccountId: 'local_default', enabled: true })).toThrow()
    expect(memoryQueries).toBe(0)
  })

  it('persiste opt-in por conta e conta apenas itens pessoais válidos sem misturar candidatos com confirmados', () => {
    addMemory('a', 'owner-a', 'confirmed')
    addMemory('b', 'owner-a', 'candidate')
    addMemory('artist', 'owner-a', 'confirmed', 'artist', 'artist-1')
    addMemory('project', 'owner-a', 'confirmed', 'project', 'artist-1', 'project-1')
    addMemory('dismissed', 'owner-a', 'dismissed')
    addMemory('deleted', 'owner-a', 'confirmed', 'user', null, null, '2026-12-19')
    addMemory('bad-scope', 'owner-a', 'confirmed', 'user', 'artist-1')
    addMemory('other', 'owner-b', 'confirmed')
    expect(setNeuralEnabled('owner-a', { expectedAccountId: 'owner-a', enabled: true }).personalMemoryCounts).toEqual({ confirmed: 1, candidate: 1 })
    expect(readNeuralSnapshot('owner-a').enabled).toBe(true)
    expect(readNeuralSnapshot('owner-b').enabled).toBe(false)
    expect(setNeuralEnabled('owner-b', { expectedAccountId: 'owner-b', enabled: true }).personalMemoryCounts).toEqual({ confirmed: 1, candidate: 0 })
  })

  it('desligar não apaga memórias e interrompe consultas posteriores', () => {
    addMemory('a', 'owner-a', 'confirmed')
    setNeuralEnabled('owner-a', { expectedAccountId: 'owner-a', enabled: true })
    const before = memoryQueries
    expect(setNeuralEnabled('owner-a', { expectedAccountId: 'owner-a', enabled: false }).personalMemoryCounts).toBeNull()
    expect(readNeuralSnapshot('owner-a').enabled).toBe(false)
    expect(memoryQueries).toBe(before)
    expect(activeDb.prepare('SELECT status FROM ai_studio_memory_items WHERE id = ?').get('a')?.status).toBe('confirmed')
  })

  it('rejeita conta de uma tela antiga e tipos inválidos sem escrever', () => {
    expect(() => setNeuralEnabled('owner-b', { expectedAccountId: 'owner-a', enabled: true })).toThrow()
    expect(() => setNeuralEnabled('owner-a', { expectedAccountId: 'owner-a', enabled: 'true' as never })).toThrow()
    expect(readNeuralSnapshot('owner-a').enabled).toBe(false)
    expect(readNeuralSnapshot('owner-b').enabled).toBe(false)
    expect(memoryQueries).toBe(0)
  })

  it('consentimento de hash físico é separado e reinicia ao desativar Continuity', () => {
    setNeuralEnabled('owner-a', { expectedAccountId: 'owner-a', enabled: true })
    setNeuralContinuityEnabled('owner-a', { expectedAccountId:'owner-a', enabled: true })
    expect(continuityMediaConsentId('owner-a')).toBeNull()
    setNeuralContinuityEnabled('owner-a', { expectedAccountId:'owner-a', enabled: true, verifyManagedMedia: true })
    const initial = continuityMediaConsentId('owner-a')
    expect(initial).toBeTruthy()
    expect(continuityMediaConsentId('owner-b')).toBeNull()
    setNeuralContinuityEnabled('owner-a', { expectedAccountId:'owner-a', enabled: false })
    expect(continuityMediaConsentId('owner-a')).toBeNull()
    setNeuralContinuityEnabled('owner-a', { expectedAccountId:'owner-a', enabled: true })
    expect(continuityMediaConsentId('owner-a')).toBeNull()
    setNeuralContinuityEnabled('owner-a', { expectedAccountId:'owner-a', enabled: true, verifyManagedMedia: true })
    expect(continuityMediaConsentId('owner-a')).not.toBe(initial)
  })

  it('falha fechado com preferência corrompida ou versão desconhecida', () => {
    for (const value of ['{', '{"version":2,"enabled":true}', '{"version":1,"enabled":"true"}']) {
      activeDb.prepare('INSERT INTO app_settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run('atlas_neural:v1:preferences:owner-a', value)
      expect(readNeuralSnapshot('owner-a').enabled).toBe(false)
    }
    expect(memoryQueries).toBe(0)
  })
})

describe('ativação automática local Neural', () => {
  beforeEach(async () => { activeDb = await createIsolatedTestDb(); memoryQueries = 0 })
  it('habilita aprendizado e continuidade sem liberar recursos externos', () => {
    const result = setNeuralEnabled('owner-a', { expectedAccountId:'owner-a', enabled:true, automaticLocal:true })
    expect(result).toMatchObject({ enabled:true, learningEnabled:true, continuityEnabled:true })
    expect(result.contextEnabled).toBeUndefined()
    expect(result.visionEnabled).toBeUndefined()
    expect(result.webResearchEnabled).toBeUndefined()
    expect(continuityMediaConsentId('owner-a')).toBeNull()
    expect(readNeuralSnapshot('owner-b').enabled).toBe(false)
    const consent = continuityConsentId('owner-a'), learning = learningConsentId('owner-a')
    setNeuralFeature('owner-a', { expectedAccountId:'owner-a', feature:'web', enabled:true })
    setNeuralEnabled('owner-a', { expectedAccountId:'owner-a', enabled:true, automaticLocal:true })
    expect(continuityConsentId('owner-a')).toBe(consent)
    expect(learningConsentId('owner-a')).toBe(learning)
    expect(readNeuralSnapshot('owner-a').webResearchEnabled).toBe(true)
    setNeuralEnabled('owner-a', { expectedAccountId:'owner-a', enabled:false })
    expect(learningConsentId('owner-a')).toBeNull()
    expect(continuityConsentId('owner-a')).toBeNull()
  })
  it('rejeita conta errada e ativação contraditória', () => {
    expect(() => setNeuralEnabled('owner-b', { expectedAccountId:'owner-a', enabled:true, automaticLocal:true })).toThrow()
    expect(() => setNeuralEnabled('owner-a', { expectedAccountId:'owner-a', enabled:false, automaticLocal:true })).toThrow()
    expect(readNeuralSnapshot('owner-a').enabled).toBe(false)
  })
})
