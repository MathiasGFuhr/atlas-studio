import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { AiUsageEntry } from '../../shared/aiModels/contracts'
import { getDb, initDatabase } from '../db/database'
import { aiModelUsageRepository as usage } from './aiModelUsageRepository'

const now = new Date(2026, 11, 26, 14, 0)
const entry = (change: Partial<AiUsageEntry> = {}): Omit<AiUsageEntry, 'id'> => ({
  createdAt: now.toISOString(), taskId: 'provider.test', provider: 'groq', requestedModel: 'openai/gpt-oss-20b',
  servedBy: 'groq/openai/gpt-oss-20b', dataClass: 'public', outcome: 'ok', reasonCode: null,
  inputTokens: 11, outputTokens: 7, durationMs: 800, costClass: 'free_metered', ...change,
})

describe('registro dos modelos gratuitos', () => {
  beforeAll(() => initDatabase(process.env.ATLAS_WORKSPACE_ROOT!))
  beforeEach(() => { getDb().prepare('DELETE FROM ai_model_usage').run() })

  it('mantém vazio o que o provedor não informou', () => {
    const saved = usage.record(entry({ inputTokens: null, outputTokens: null, servedBy: null, durationMs: null }))
    expect(usage.listRecent()).toEqual([saved])
    expect(saved).toMatchObject({ inputTokens: null, outputTokens: null, servedBy: null, durationMs: null })
  })

  it('conta só o que foi enviado hoje ao provedor', () => {
    usage.record(entry())
    usage.record(entry({ outcome: 'failed', reasonCode: 'rate_limited' }))
    usage.record(entry({ outcome: 'diverted', reasonCode: 'unexpected_provider' }))
    usage.record(entry({ outcome: 'blocked', reasonCode: 'disabled' }))
    usage.record(entry({ outcome: 'failed', reasonCode: 'service_unavailable' }))
    usage.record(entry({ provider: 'cloudflare' }))
    usage.record(entry({ createdAt: new Date(2026, 11, 25, 23, 59).toISOString() }))
    usage.record(entry({ createdAt: new Date(2026, 11, 26, 0, 0).toISOString() }))
    expect(usage.countSentToday('groq', now)).toBe(4)
  })

  it('lista no máximo 50, do mais novo ao mais antigo', () => {
    for (let i = 0; i < 55; i += 1) usage.record(entry({ createdAt: new Date(now.getTime() + i * 1000).toISOString() }))
    const rows = usage.listRecent(500)
    expect(rows).toHaveLength(50)
    expect(rows[0].createdAt).toBe(new Date(now.getTime() + 54_000).toISOString())
    expect(usage.listRecent(2)).toHaveLength(2)
  })

  it('apaga só o que passou do prazo', () => {
    usage.record(entry({ createdAt: '2026-01-01T00:00:00.000Z' }))
    usage.record(entry())
    expect(usage.purgeOlderThan('2026-06-01T00:00:00.000Z')).toBe(1)
    expect(usage.listRecent()).toHaveLength(1)
  })
})
