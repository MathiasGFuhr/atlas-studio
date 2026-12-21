import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppDatabase } from '../../db/database'

let activeDb: AppDatabase
vi.mock('../../db/database', () => ({
  getDb: () => activeDb,
  requestDatabasePersistSoon: () => true,
  flushDatabasePersist: () => undefined,
}))

import { createIsolatedTestDb } from '../aiStudio/aiStudioTestDb'
import { setNeuralEnabled } from './NeuralAccessPolicy'
import { readCinematographyMetricsSnapshot } from './NeuralCinematographyMetrics'
import { studyVisualReferencesIncremental } from './NeuralCinematographyStudyService'
import { createStructuredCinematographyMemory, listNeuralLibrary } from './NeuralMemoryLibrary'

describe('NeuralCinematographyStudyService — aprendizado visual incremental, separação observado/inferido e cache 0-token', () => {
  let tmpDir: string

  beforeEach(async () => {
    activeDb = await createIsolatedTestDb()
    setNeuralEnabled('owner-a', { expectedAccountId: 'owner-a', enabled: true })
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-cinema-study-'))
  })

  afterEach(() => {
    if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  it('analisa imagem nova 1 única vez, separa observado vs inferido, evita reanálise idêntica/semelhante e salva na biblioteca canônica', async () => {
    const img1 = path.join(tmpDir, 'baterista-ref.jpg')
    const img1Renamed = path.join(tmpDir, 'baterista-copia.jpg')
    const img1Similar = path.join(tmpDir, 'baterista-parecida.jpg')

    const bytes = Buffer.alloc(720)
    for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor((i % 90) * 2.4)
    const similarBytes = Buffer.from(bytes)
    similarBytes[0] = 248

    fs.writeFileSync(img1, bytes)
    fs.writeFileSync(img1Renamed, bytes)
    fs.writeFileSync(img1Similar, similarBytes)

    const runChatPrompt = vi.fn().mockImplementation(async (_prompt, _cwd, _dirs, opts) => {
      opts?.onTokenUsage?.({ totalTokens: 840, inputTokens: 610, cachedInputTokens: 100 })
      return JSON.stringify({
        summary: 'Extraída técnica de plano médio traseiro em diagonal atrás do baterista.',
        analyses: [
          {
            imageIndex: 1,
            title: 'Baterista traseiro em diagonal · ComfyUI',
            category: 'Banda',
            techniqueSummary: 'Plano médio traseiro em diagonal atrás do baterista para viradas de bateria.',
            observed: {
              framing: 'rear_diagonal',
              framingLabel: 'Plano médio traseiro em diagonal',
              cameraPosition: 'Atrás do baterista em diagonal sobre os pratos',
              cameraHeight: 'high',
              cameraAngle: 'rear_three_quarter',
              composition: 'Pratos desfocados à frente, baterista no terço direito, palco à frente',
              depthOfField: 'medium',
              subjectsAndActions: 'Baterista cravando caixa e pratos com intensidade',
              artistAudienceInteraction: 'Palco aberto à frente com silhueta da plateia',
              lightingAndAtmosphere: 'Contraluz destacando contorno dos pratos e névoa suave',
              observedEnergy: 'high',
              emotionalTone: ['energetic', 'focused'],
              instrumentsVisible: ['drums', 'stage_lights'],
            },
            inferred: {
              musicalTriggers: ['drum_fill', 'instrumental', 'buildup'],
              energyRange: ['medium', 'high'],
              suggestedCameraMotion: 'Aproximação suave acompanhando a virada',
              suggestedDurationMinSec: 2,
              suggestedDurationMaxSec: 4,
              applicationLayer: 'layerB_comfy_instrumental',
              recommendedEngine: 'comfy_audio2',
              musicalGenres: ['all'],
              continuityConstraints: ['Manter o baterista, kit, cenário e iluminação do projeto atual.'],
            },
          },
        ],
      })
    })

    const deps = {
      codexService: { runChatPrompt },
      runtimeManager: { getStatus: () => ({ connected: true, authenticated: true, message: 'Conectado' } as never) },
      resolveOwner: async () => 'owner-a',
    }

    // 1. Primeira análise: 1 imagem nova -> 1 chamada externa
    const first = await studyVisualReferencesIncremental(
      'owner-a',
      {
        expectedAccountId: 'owner-a',
        scope: 'user',
        targetId: null,
        provider: 'codex',
        imagePaths: [img1],
      },
      deps,
    )

    expect(runChatPrompt).toHaveBeenCalledTimes(1)
    expect(first.stats).toEqual({
      totalSubmitted: 1,
      exactCacheHits: 0,
      perceptualCacheHits: 0,
      newlyAnalyzed: 1,
      externalCallsMade: 1,
    })
    expect(first.tokenUsage?.totalTokens).toBe(840)
    expect(first.proposals).toHaveLength(1)
    const prop = first.proposals[0]!
    expect(prop.reusedFromCache).toBe(false)
    expect(prop.knowledge.observed.framing).toBe('rear_diagonal')
    expect(prop.knowledge.inferred.musicalTriggers).toContain('drum_fill')
    expect(prop.knowledge.inferred.recommendedEngine).toBe('comfy_audio2')
    expect(prop.text).toContain('[Observado]')
    expect(prop.text).toContain('[Inferência/Aplicação]')
    expect(prop.text).toContain('[Continuidade]')

    // 2. Segunda submissão com cópia renomeada + imagem perceptualmente parecida -> ZERO chamadas externas!
    const second = await studyVisualReferencesIncremental(
      'owner-a',
      {
        expectedAccountId: 'owner-a',
        scope: 'user',
        targetId: null,
        provider: 'codex',
        imagePaths: [img1Renamed, img1Similar],
      },
      deps,
    )
    expect(runChatPrompt).toHaveBeenCalledTimes(1)
    expect(second.stats.externalCallsMade).toBe(0)
    expect(second.stats.newlyAnalyzed).toBe(0)
    expect(second.stats.exactCacheHits + second.stats.perceptualCacheHits).toBe(2)
    expect(second.proposals.every((p) => p.reusedFromCache)).toBe(true)

    // 3. Salva na biblioteca canônica e confirma
    const card = createStructuredCinematographyMemory('owner-a', {
      expectedAccountId: 'owner-a',
      scope: 'user',
      targetId: null,
      title: prop.title,
      category: prop.category,
      knowledge: prop.knowledge,
      confirmImmediately: true,
    })
    expect(card.status).toBe('confirmed')
    expect(card.origin).toBe('visual_reference_study')
    expect(card.cinematography?.observed.framing).toBe('rear_diagonal')
    expect(card.reviewable).toBe(true)

    const library = listNeuralLibrary('owner-a', {
      expectedAccountId: 'owner-a',
      scope: 'user',
      targetId: null,
      status: 'confirmed',
    })
    expect(library.total).toBe(1)
    expect(library.items[0]?.cinematography?.inferred.musicalTriggers).toContain('drum_fill')

    // 4. Confere telemetria honesta real
    const metrics = readCinematographyMetricsSnapshot('owner-a', 'owner-a')
    expect(metrics.enabled).toBe(true)
    expect(metrics.imagesAnalyzedCount).toBe(1)
    expect(metrics.memoriesCreatedCount).toBe(1)
    expect(metrics.duplicateAnalysesAvoidedCount).toBe(2)
    expect(metrics.externalAiRequestsCount).toBe(1)
    expect(metrics.reportedExternalTokens.totalTokens).toBe(840)
    expect(metrics.indexCoverage.structuredMemoriesConfirmed).toBe(1)
    expect(metrics.indexCoverage.instrumentsIndexed).toContain('drums')
    expect(metrics.indexCoverage.contextsIndexed).toContain('drum_fill')
  })
})
