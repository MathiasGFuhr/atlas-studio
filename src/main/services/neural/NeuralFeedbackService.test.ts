import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppDatabase } from '../../db/database'

let activeDb: AppDatabase
vi.mock('../../db/database', () => ({
  getDb: () => activeDb,
  requestDatabasePersistSoon: () => true,
  flushDatabasePersist: () => undefined,
}))

import { createIsolatedTestDb } from '../aiStudio/aiStudioTestDb'
import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { setNeuralEnabled } from './NeuralAccessPolicy'
import { readCinematographyMetricsSnapshot } from './NeuralCinematographyMetrics'
import {
  readFeedbackBiasesForPlanning,
  recordCinematographyDecisionFeedback,
} from './NeuralFeedbackService'

describe('NeuralFeedbackService — aprendizado diferenciado em 5 níveis sem sobre-reação', () => {
  beforeEach(async () => {
    activeDb = await createIsolatedTestDb()
    setNeuralEnabled('owner-a', { expectedAccountId: 'owner-a', enabled: true })
  })

  it('isola correções pontuais (one_off_correction): nunca altera pesos globais e nunca gera regra permanente', () => {
    for (let i = 0; i < 4; i += 1) {
      const res = recordCinematographyDecisionFeedback('owner-a', {
        expectedAccountId: 'owner-a',
        projectId: `proj-${i}`,
        channelId: 'artist-1',
        decision: 'rejected',
        tier: 'one_off_correction',
        framing: 'wide_shot',
        note: 'Só neste clipe achei aberto demais',
      })
      expect(res.recorded).toBe(true)
      expect(res.promotedCandidateId).toBeNull()
    }

    const biasesOtherProject = readFeedbackBiasesForPlanning('owner-a', 'proj-new', 'artist-1')
    expect(biasesOtherProject.byFraming.size).toBe(0)

    const items = aiStudioRepository.listMemoryItems({ ownerUserId: 'owner-a', includeCandidates: true })
    expect(items).toHaveLength(0)

    const metrics = readCinematographyMetricsSnapshot('owner-a', 'owner-a')
    expect(metrics.decisionFeedback.oneOffCorrections).toBe(4)
    expect(metrics.decisionFeedback.rejected).toBe(4)
  })

  it('uma única rejeição aplica peso amortecido pequeno, e somente recorrência consistente (>=3 em >=2 projetos) propõe candidata humana', () => {
    const first = recordCinematographyDecisionFeedback('owner-a', {
      expectedAccountId: 'owner-a',
      projectId: 'proj-1',
      channelId: 'artist-1',
      decision: 'rejected',
      tier: 'user_preference',
      framing: 'extreme_close_up',
      trigger: 'chorus',
    })
    expect(first.promotedCandidateId).toBeNull()

    const biasAfter1 = readFeedbackBiasesForPlanning('owner-a', 'proj-other', 'artist-2')
    // Peso amortecido brando (-0.039), jamais bloqueio extremo após 1 clique
    expect(Math.abs(biasAfter1.byFraming.get('extreme_close_up') ?? 0)).toBeLessThanOrEqual(0.08)

    // 2ª rejeição no mesmo projeto ainda não promove
    const second = recordCinematographyDecisionFeedback('owner-a', {
      expectedAccountId: 'owner-a',
      projectId: 'proj-1',
      channelId: 'artist-1',
      decision: 'rejected',
      tier: 'user_preference',
      framing: 'extreme_close_up',
      trigger: 'chorus',
    })
    expect(second.promotedCandidateId).toBeNull()

    // 3ª rejeição consistente em um 2º projeto propõe UMA memória CANDIDATA (nunca auto-confirma!)
    const third = recordCinematographyDecisionFeedback('owner-a', {
      expectedAccountId: 'owner-a',
      projectId: 'proj-2',
      channelId: 'artist-2',
      decision: 'replaced',
      tier: 'user_preference',
      framing: 'extreme_close_up',
      trigger: 'chorus',
    })
    expect(third.promotedCandidateId).toBeTruthy()
    const created = aiStudioRepository.getMemoryItem(third.promotedCandidateId!, 'owner-a', true)
    expect(created?.status).toBe('candidate')
    expect(created?.scope).toBe('user')
  })

  it('separa identidade do artista (artist_identity) sem vazar para outro cantor', () => {
    for (let i = 0; i < 3; i += 1) {
      recordCinematographyDecisionFeedback('owner-a', {
        expectedAccountId: 'owner-a',
        projectId: `proj-a-${i}`,
        channelId: 'artist-A',
        decision: 'approved',
        tier: 'artist_identity',
        framing: 'rear_diagonal',
      })
    }

    const biasArtistA = readFeedbackBiasesForPlanning('owner-a', 'proj-a-next', 'artist-A')
    const biasArtistB = readFeedbackBiasesForPlanning('owner-a', 'proj-b-next', 'artist-B')
    expect(biasArtistA.byFraming.get('rear_diagonal') ?? 0).toBeGreaterThan(0.1)
    expect(biasArtistB.byFraming.get('rear_diagonal') ?? 0).toBe(0)
  })
})
