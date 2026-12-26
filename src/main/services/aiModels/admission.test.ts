import { describe, expect, it } from 'vitest'
import { AI_PROVIDERS, describeAiReason, isAiProviderId } from '../../../shared/aiModels/contracts'
import { admitCatalog, admitLocal, type CatalogFacts, type LocalFacts } from './admission'

const local: LocalFacts = { enabled: true, provider: 'groq', hasKey: true, keyRejected: false, noBillingConfirmed: true, dataClass: 'internal', hasAttachments: false }
const catalog: CatalogFacts = { provider: 'groq', model: 'openai/gpt-oss-20b', catalogVersion: '2026.12.25', activeModels: ['openai/gpt-oss-20b'], noBillingConfirmed: true, usedToday: 49, pausedUntil: null, now: 1_000 }

describe('bloqueios dos modelos gratuitos', () => {
  it.each<[Partial<LocalFacts>, string | null]>([
    [{ enabled: false, provider: 'gemini' }, 'disabled'],
    [{ provider: 'gemini', hasKey: false }, 'provider_not_approved'],
    [{ provider: 'toString' }, 'provider_not_approved'],
    [{ hasKey: false }, 'key_missing'],
    [{ keyRejected: true }, 'key_rejected'],
    [{ noBillingConfirmed: false }, 'billing_unconfirmed'],
    [{ dataClass: 'confidential' }, 'data_class_not_allowed'],
    [{ dataClass: undefined }, 'data_class_not_allowed'],
    [{ hasAttachments: true }, 'attachments_not_allowed'],
    [{}, null],
  ])('antes do serviço: %j → %s', (change, code) => {
    expect(admitLocal({ ...local, ...change })).toBe(code)
  })

  it.each<[Partial<CatalogFacts>, string | null]>([
    [{ model: 'openai/gpt-oss-120b' }, 'model_not_approved'],
    [{ catalogVersion: null }, 'catalog_missing'],
    [{ activeModels: [] }, 'model_unavailable'],
    [{ noBillingConfirmed: false }, 'cost_not_free'],
    [{ usedToday: 50 }, 'daily_limit'],
    [{ usedToday: 73 }, 'daily_limit'],
    [{ pausedUntil: 1_001 }, 'paused'],
    [{ pausedUntil: 1_000 }, null],
    [{}, null],
  ])('com o catálogo: %j → %s', (change, code) => {
    expect(admitCatalog({ ...catalog, ...change })).toBe(code)
  })

  it('só aprova Groq e Cloudflare, sem conteúdo sigiloso', () => {
    expect(Object.keys(AI_PROVIDERS)).toEqual(['groq', 'cloudflare'])
    expect(Object.values(AI_PROVIDERS).flatMap((provider) => provider.allowedClasses)).not.toContain('confidential')
    expect([isAiProviderId('groq'), isAiProviderId('gemini'), isAiProviderId(null)]).toEqual([true, false, false])
    expect(describeAiReason('disabled')).toBe('desligado')
  })
})
