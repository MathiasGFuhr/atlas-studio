import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppDatabase } from '../../db/database'

let activeDb: AppDatabase
vi.mock('../../db/database', () => ({
  getDb: () => activeDb,
  requestDatabasePersistSoon: () => true,
  flushDatabasePersist: () => undefined,
}))

import { createIsolatedTestDb } from '../aiStudio/aiStudioTestDb'
import type { NeuralCinematographyKnowledge } from '../../../shared/neural/cinematography'
import { setNeuralEnabled } from './NeuralAccessPolicy'
import { readCinematographyMetricsSnapshot } from './NeuralCinematographyMetrics'
import {
  analyzeMusicalStructure,
  planMusicCinematographyLocal,
  type MusicSegmentInputCut,
} from './NeuralCinematographyPlanner'
import { createStructuredCinematographyMemory } from './NeuralMemoryLibrary'

function makeKnowledge(overrides: {
  summary: string
  framing: NeuralCinematographyKnowledge['observed']['framing']
  framingLabel: string
  triggers: NeuralCinematographyKnowledge['inferred']['musicalTriggers']
  energy: NeuralCinematographyKnowledge['inferred']['energyRange']
  instruments: string[]
  layer: NeuralCinematographyKnowledge['inferred']['applicationLayer']
  engine: NeuralCinematographyKnowledge['inferred']['recommendedEngine']
}): NeuralCinematographyKnowledge {
  return {
    schemaVersion: 1,
    techniqueSummary: overrides.summary,
    observed: {
      framing: overrides.framing,
      framingLabel: overrides.framingLabel,
      cameraPosition: `Posição ${overrides.framingLabel}`,
      cameraHeight: 'eye_level',
      cameraAngle: 'three_quarter',
      composition: 'Composição cinematográfica de show',
      depthOfField: 'medium',
      subjectsAndActions: 'Performance musical autêntica',
      artistAudienceInteraction: 'Interação coerente com o palco',
      lightingAndAtmosphere: 'Iluminação cênica adaptável',
      observedEnergy: overrides.energy[0] ?? 'medium',
      emotionalTone: ['energetic', 'focused'],
      instrumentsVisible: overrides.instruments,
    },
    inferred: {
      musicalTriggers: overrides.triggers,
      energyRange: overrides.energy,
      suggestedCameraMotion: 'Aproximação suave',
      suggestedDurationSec: { min: 2, max: 4, musicAdaptive: true },
      applicationLayer: overrides.layer,
      recommendedEngine: overrides.engine,
      musicalGenres: ['all'],
      continuityConstraints: ['Preservar rosto, figurino, banda, microfone e palco oficial do projeto.'],
    },
  }
}

describe('NeuralCinematographyPlanner — estrutura musical, roteamento A/B, variedade e continuidade', () => {
  beforeEach(async () => {
    activeDb = await createIsolatedTestDb()
    setNeuralEnabled('owner-a', { expectedAccountId: 'owner-a', enabled: true })
  })

  it('classifica intro, verso, refrão, virada de bateria, solo, pausa, clímax e encerramento localmente (0 tokens)', () => {
    const cuts: MusicSegmentInputCut[] = [
      { sceneNumber: 1, startSec: 0, endSec: 6, requiresLipSync: false, intervalClass: 'instrumental', energyHint: 0.25 },
      { sceneNumber: 2, startSec: 6, endSec: 22, requiresLipSync: true, lyricText: 'Caminhando pela estrada no silêncio da noite fria', energyHint: 0.45 },
      { sceneNumber: 3, startSec: 22, endSec: 25.5, requiresLipSync: false, intervalClass: 'instrumental', energyHint: 0.78 },
      { sceneNumber: 4, startSec: 25.5, endSec: 44, requiresLipSync: true, lyricText: 'Levanta a voz no refrão que faz o palco inteiro vibrar', energyHint: 0.8 },
      { sceneNumber: 5, startSec: 44, endSec: 47.5, requiresLipSync: false, intervalClass: 'instrumental', energyHint: 0.2 },
      { sceneNumber: 6, startSec: 47.5, endSec: 62, requiresLipSync: false, intervalClass: 'instrumental', energyHint: 0.82 },
      { sceneNumber: 7, startSec: 62, endSec: 80, requiresLipSync: true, lyricText: 'Levanta a voz no refrão que faz o palco inteiro vibrar', energyHint: 0.92 },
      { sceneNumber: 8, startSec: 80, endSec: 88, requiresLipSync: false, intervalClass: 'instrumental', energyHint: 0.3 },
    ]
    const structure = analyzeMusicalStructure({
      cuts,
      durationSec: 88,
      bpm: 118,
      bandInstruments: ['bateria', 'guitarra', 'baixo'],
    })

    expect(structure.map((s) => s.trigger)).toEqual([
      'intro',
      'verse',
      'drum_fill',
      'chorus',
      'pause',
      'solo',
      'climax',
      'outro',
    ])
    expect(structure[2]?.activeInstruments).toContain('drums')
    expect(structure[5]?.activeInstruments).toContain('guitar')
  })

  it('recupera memórias estruturadas para Camada A (LipSync) e Camada B (ComfyUI Áudio 2 + Atlas Flow) sem repetir o mesmo enquadramento entre clipes', () => {
    const drum1 = createStructuredCinematographyMemory('owner-a', {
      expectedAccountId: 'owner-a',
      scope: 'user',
      targetId: null,
      title: 'Baterista traseiro em diagonal',
      category: 'Banda',
      confirmImmediately: true,
      knowledge: makeKnowledge({
        summary: 'Plano médio traseiro em diagonal atrás do baterista na virada.',
        framing: 'rear_diagonal',
        framingLabel: 'Plano médio traseiro em diagonal',
        triggers: ['drum_fill', 'buildup', 'instrumental'],
        energy: ['medium', 'high'],
        instruments: ['drums'],
        layer: 'layerB_comfy_instrumental',
        engine: 'comfy_audio2',
      }),
    })
    const drum2 = createStructuredCinematographyMemory('owner-a', {
      expectedAccountId: 'owner-a',
      scope: 'user',
      targetId: null,
      title: 'Detalhe baquetas e pratos',
      category: 'Banda',
      confirmImmediately: true,
      knowledge: makeKnowledge({
        summary: 'Plano detalhe nas baquetas atingindo pratos na virada.',
        framing: 'detail_insert',
        framingLabel: 'Plano detalhe nos pratos',
        triggers: ['drum_fill', 'buildup', 'instrumental'],
        energy: ['medium', 'high'],
        instruments: ['drums'],
        layer: 'layerB_comfy_instrumental',
        engine: 'comfy_audio2',
      }),
    })
    createStructuredCinematographyMemory('owner-a', {
      expectedAccountId: 'owner-a',
      scope: 'user',
      targetId: null,
      title: 'Close emocional plateia contra-plano',
      category: 'Plateia',
      confirmImmediately: true,
      knowledge: makeKnowledge({
        summary: 'Close emocional em fã sorrindo com luz do palco vindo da câmera.',
        framing: 'close_up',
        framingLabel: 'Close emocional plateia',
        triggers: ['pause', 'verse', 'chorus', 'outro'],
        energy: ['low', 'medium', 'high'],
        instruments: ['crowd'],
        layer: 'layerB_flow_broll',
        engine: 'atlas_flow',
      }),
    })
    createStructuredCinematographyMemory('owner-a', {
      expectedAccountId: 'owner-a',
      scope: 'user',
      targetId: null,
      title: 'Close 3/4 vocal expressivo',
      category: 'Direção',
      confirmImmediately: true,
      knowledge: makeKnowledge({
        summary: 'Plano médio curto 3/4 preservando articulação labial do cantor.',
        framing: 'medium_close_up',
        framingLabel: 'Plano médio curto 3/4',
        triggers: ['verse', 'chorus', 'climax'],
        energy: ['low', 'medium', 'high', 'explosive'],
        instruments: ['vocals'],
        layer: 'layerA_lipsync',
        engine: 'lipsync_layer_a',
      }),
    })

    const cuts: MusicSegmentInputCut[] = [
      { sceneNumber: 1, startSec: 0, endSec: 12, requiresLipSync: true, lyricText: 'Verso inicial de show ao vivo', energyHint: 0.4 },
      { sceneNumber: 2, startSec: 12, endSec: 15.5, requiresLipSync: false, intervalClass: 'instrumental', sectionLabel: 'Virada de bateria', energyHint: 0.85 },
      { sceneNumber: 3, startSec: 15.5, endSec: 32, requiresLipSync: true, lyricText: 'Refrão poderoso cantado junto com a plateia', sectionLabel: 'Refrão', energyHint: 0.88 },
      { sceneNumber: 4, startSec: 32, endSec: 36, requiresLipSync: false, intervalClass: 'instrumental', sectionLabel: 'Pausa', energyHint: 0.2 },
    ]

    const plan1 = planMusicCinematographyLocal({
      owner: 'owner-a',
      projectId: 'proj-show-1',
      channelId: 'artist-1',
      trackId: 'track-1',
      bpm: 120,
      durationSec: 36,
      cuts,
      bandInstruments: ['bateria', 'guitarra'],
      hasInstrumentalAudio2: true,
    })

    expect(plan1.layerARecommendations).toHaveLength(4)
    expect(plan1.layerBRecommendations.length).toBeGreaterThanOrEqual(2)
    const drumShot1 = plan1.layerBRecommendations.find((r) => r.trigger === 'drum_fill')
    expect(drumShot1).toBeTruthy()
    expect(drumShot1?.recommendedEngine).toBe('comfy_audio2')
    expect([drum1.id, drum2.id]).toContain(drumShot1?.memoryId)

    const pauseShot1 = plan1.layerBRecommendations.find((r) => r.trigger === 'pause')
    expect(pauseShot1?.recommendedEngine).toBe('atlas_flow')
    expect(plan1.continuityLocksApplied.length).toBeGreaterThanOrEqual(3)
    expect(plan1.compactPromptBrief.length).toBeLessThanOrEqual(1800)

    // Segundo show do MESMO cantor: penalidade anti-repetição incentiva variar a técnica da virada de bateria!
    const plan2 = planMusicCinematographyLocal({
      owner: 'owner-a',
      projectId: 'proj-show-2',
      channelId: 'artist-1',
      trackId: 'track-2',
      bpm: 122,
      durationSec: 36,
      cuts,
      bandInstruments: ['bateria', 'guitarra'],
      hasInstrumentalAudio2: true,
    })
    const drumShot2 = plan2.layerBRecommendations.find((r) => r.trigger === 'drum_fill')
    expect(drumShot2?.memoryId).toBeTruthy()
    expect(drumShot2?.memoryId).not.toBe(drumShot1?.memoryId)

    // Telemetria real contabilizou reutilização de memórias
    const metrics = readCinematographyMetricsSnapshot('owner-a', 'owner-a')
    expect(metrics.memoriesReusedCount).toBeGreaterThan(0)
  })

  it('nunca recomenda plano distante (wide_shot/extreme_wide) em cortes LipSync e limita planos abertos a no máximo 1 por show', () => {
    // Mesmo que existam memórias wide_shot confirmadas no banco, o planejador deve manter LipSync de perto e limitar wide no show todo!
    createStructuredCinematographyMemory('owner-a', {
      expectedAccountId: 'owner-a',
      scope: 'user',
      targetId: null,
      title: 'Plano geral amplo da plateia',
      category: 'Palco',
      confirmImmediately: true,
      knowledge: makeKnowledge({
        summary: 'Plano geral amplo 24mm de trás da plateia mostrando o palco inteiro.',
        framing: 'wide_shot',
        framingLabel: 'Plano aberto / geral',
        triggers: ['intro', 'chorus', 'climax', 'outro', 'instrumental'],
        energy: ['low', 'medium', 'high', 'explosive'],
        instruments: ['vocals', 'crowd', 'stage_lights'],
        layer: 'layerA_lipsync',
        engine: 'lipsync_layer_a',
      }),
    })
    createStructuredCinematographyMemory('owner-a', {
      expectedAccountId: 'owner-a',
      scope: 'user',
      targetId: null,
      title: 'Plano geral luzes B-roll',
      category: 'Iluminação',
      confirmImmediately: true,
      knowledge: makeKnowledge({
        summary: 'Plano geral amplo da arena com luzes.',
        framing: 'extreme_wide',
        framingLabel: 'Plano geral amplo',
        triggers: ['intro', 'chorus', 'climax', 'outro', 'instrumental', 'buildup'],
        energy: ['low', 'medium', 'high', 'explosive'],
        instruments: ['crowd', 'stage_lights'],
        layer: 'layerB_flow_broll',
        engine: 'atlas_flow',
      }),
    })

    const cuts: MusicSegmentInputCut[] = [
      { sceneNumber: 1, startSec: 0, endSec: 8, requiresLipSync: false, intervalClass: 'instrumental', sectionLabel: 'Intro', energyHint: 0.35 },
      { sceneNumber: 2, startSec: 8, endSec: 22, requiresLipSync: true, lyricText: 'Verso um olhando para o público próximo', sectionLabel: 'Verso 1', energyHint: 0.45 },
      { sceneNumber: 3, startSec: 22, endSec: 38, requiresLipSync: true, lyricText: 'Refrão explosivo com toda a energia da banda', sectionLabel: 'Refrão', energyHint: 0.92 },
      { sceneNumber: 4, startSec: 38, endSec: 46, requiresLipSync: false, intervalClass: 'instrumental', sectionLabel: 'Instrumental', energyHint: 0.72 },
      { sceneNumber: 5, startSec: 46, endSec: 64, requiresLipSync: true, lyricText: 'Refrão explosivo com toda a energia da banda', sectionLabel: 'Clímax', energyHint: 0.96 },
      { sceneNumber: 6, startSec: 64, endSec: 72, requiresLipSync: false, intervalClass: 'instrumental', sectionLabel: 'Encerramento', energyHint: 0.3 },
    ]

    const plan = planMusicCinematographyLocal({
      owner: 'owner-a',
      projectId: 'proj-close-focus',
      channelId: 'artist-close',
      trackId: 'track-close',
      bpm: 116,
      durationSec: 72,
      cuts,
      bandInstruments: ['bateria', 'guitarra', 'baixo'],
      hasInstrumentalAudio2: true,
    })

    const vocalIndices = new Set(cuts.map((c, idx) => (c.requiresLipSync ? idx : -1)).filter((i) => i >= 0))
    const vocalRecs = plan.layerARecommendations.filter((r) => vocalIndices.has(r.segmentIndex))
    expect(vocalRecs.length).toBe(3)
    expect(vocalRecs.every((r) => r.framing !== 'wide_shot' && r.framing !== 'extreme_wide')).toBe(true)

    const allDistantWide = [...plan.layerARecommendations, ...plan.layerBRecommendations].filter(
      (r) => r.framing === 'wide_shot' || r.framing === 'extreme_wide',
    )
    expect(allDistantWide.length).toBeLessThanOrEqual(1)
    expect(plan.compactPromptBrief).toContain('no máximo 1 plano aberto/distante')
  })

  it('bloqueia também medium_wide e silhouette em cortes vocais LipSync para manter olhos e rosto grandes', () => {
    createStructuredCinematographyMemory('owner-a', {
      expectedAccountId: 'owner-a',
      scope: 'user',
      targetId: null,
      title: 'Plano médio-aberto vocal distante',
      category: 'Palco',
      confirmImmediately: true,
      knowledge: makeKnowledge({
        summary: 'Plano médio-aberto 35mm mostrando corpo inteiro e toda a banda.',
        framing: 'medium_wide',
        framingLabel: 'Plano médio aberto',
        triggers: ['verse', 'chorus', 'climax'],
        energy: ['low', 'medium', 'high', 'explosive'],
        instruments: ['vocals'],
        layer: 'layerA_lipsync',
        engine: 'lipsync_layer_a',
      }),
    })
    createStructuredCinematographyMemory('owner-a', {
      expectedAccountId: 'owner-a',
      scope: 'user',
      targetId: null,
      title: 'Silhueta vocal distante',
      category: 'Iluminação',
      confirmImmediately: true,
      knowledge: makeKnowledge({
        summary: 'Silhueta distante do cantor contra a luz.',
        framing: 'silhouette',
        framingLabel: 'Silhueta / contraluz',
        triggers: ['verse', 'chorus', 'climax'],
        energy: ['low', 'medium', 'high', 'explosive'],
        instruments: ['vocals'],
        layer: 'layerA_lipsync',
        engine: 'lipsync_layer_a',
      }),
    })

    const cuts: MusicSegmentInputCut[] = [
      { sceneNumber: 1, startSec: 0, endSec: 12, requiresLipSync: true, lyricText: 'Primeira estrofe cantada', sectionLabel: 'Verso 1', energyHint: 0.45 },
      { sceneNumber: 2, startSec: 12, endSec: 26, requiresLipSync: true, lyricText: 'Refrão forte com energia alta', sectionLabel: 'Refrão', energyHint: 0.92 },
    ]

    const plan = planMusicCinematographyLocal({
      owner: 'owner-a',
      projectId: 'proj-lipsync-tight',
      channelId: 'artist-tight',
      trackId: 'track-tight',
      bpm: 120,
      durationSec: 26,
      cuts,
      bandInstruments: ['bateria', 'guitarra', 'baixo'],
      hasInstrumentalAudio2: true,
    })

    expect(plan.layerARecommendations).toHaveLength(2)
    expect(
      plan.layerARecommendations.every(
        (r) =>
          r.framing !== 'wide_shot' &&
          r.framing !== 'extreme_wide' &&
          r.framing !== 'medium_wide' &&
          r.framing !== 'silhouette',
      ),
    ).toBe(true)
  })
})
