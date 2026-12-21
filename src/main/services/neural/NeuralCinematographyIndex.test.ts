import { describe, expect, it } from 'vitest'
import type { NeuralCinematographyKnowledge } from '../../../shared/neural/cinematography'
import type { NeuralMemoryCard } from '../../../shared/neural/contracts'
import {
  buildCinematographyLocalIndex,
  buildLocalSemanticEmbedding,
  cosineSimilarity,
  queryCinematographyLocalIndex,
} from './NeuralCinematographyIndex'

function makeCard(
  id: string,
  title: string,
  category: string,
  knowledge: NeuralCinematographyKnowledge,
  scope: 'user' | 'artist' | 'project' = 'user',
): NeuralMemoryCard {
  return {
    id,
    title,
    category,
    text: knowledge.techniqueSummary,
    scope,
    status: 'confirmed',
    revision: 'a'.repeat(64),
    sourceKind: 'explicit_feedback',
    origin: 'visual_reference_study',
    cinematography: knowledge,
    updatedAt: '2026-12-21T10:00:00.000Z',
    editable: true,
    reviewable: true,
  }
}

const DRUMMER_KNOWLEDGE: NeuralCinematographyKnowledge = {
  schemaVersion: 1,
  techniqueSummary: 'Plano médio traseiro em diagonal atrás do baterista nas viradas de bateria.',
  observed: {
    framing: 'rear_diagonal',
    framingLabel: 'Plano médio traseiro em diagonal',
    cameraPosition: 'Atrás do baterista em diagonal',
    cameraHeight: 'high',
    cameraAngle: 'rear_three_quarter',
    composition: 'Pratos em primeiro plano, baterista no terço direito, palco à frente',
    depthOfField: 'medium',
    subjectsAndActions: 'Baterista cravando pratos e caixa na virada',
    artistAudienceInteraction: 'Palco aberto ao fundo',
    lightingAndAtmosphere: 'Contraluz recortando pratos e baquetas',
    observedEnergy: 'high',
    emotionalTone: ['energetic', 'focused'],
    instrumentsVisible: ['drums'],
  },
  inferred: {
    musicalTriggers: ['drum_fill', 'buildup', 'instrumental'],
    energyRange: ['medium', 'high'],
    suggestedCameraMotion: 'Aproximação suave',
    suggestedDurationSec: { min: 2, max: 4, musicAdaptive: true },
    applicationLayer: 'layerB_comfy_instrumental',
    recommendedEngine: 'comfy_audio2',
    musicalGenres: ['all'],
    continuityConstraints: ['Manter baterista, kit, cenário e iluminação do projeto atual.'],
  },
}

const CROWD_MACRO_KNOWLEDGE: NeuralCinematographyKnowledge = {
  schemaVersion: 1,
  techniqueSummary: 'Close íntimo nos olhos e sorriso de fã em contra-plano a partir do palco.',
  observed: {
    framing: 'extreme_close_up',
    framingLabel: 'Close extremo emocional',
    cameraPosition: 'Contra-plano a partir do palco olhando para a plateia',
    cameraHeight: 'eye_level',
    cameraAngle: 'three_quarter',
    composition: 'Rosto de fã em primeiro plano com bokeh quente da plateia atrás',
    depthOfField: 'shallow_bokeh',
    subjectsAndActions: 'Fã emocionado sorrindo com olhos brilhando refletindo luzes do palco',
    artistAudienceInteraction: 'Fã olhando encantado na direção do palco atrás da câmera',
    lightingAndAtmosphere: 'Luz do palco iluminando o rosto pela frente da câmera',
    observedEnergy: 'low',
    emotionalTone: ['intimate', 'emotional'],
    instrumentsVisible: ['crowd'],
  },
  inferred: {
    musicalTriggers: ['pause', 'verse', 'bridge'],
    energyRange: ['low', 'medium'],
    suggestedCameraMotion: 'Respiração suave na mão',
    suggestedDurationSec: { min: 2, max: 4, musicAdaptive: true },
    applicationLayer: 'layerB_flow_broll',
    recommendedEngine: 'atlas_flow',
    musicalGenres: ['all'],
    continuityConstraints: ['Palco 100% fora do quadro atrás da câmera; zero plateia de costas para o palco.'],
  },
}

describe('NeuralCinematographyIndex — embeddings locais e índices multi-facetados', () => {
  it('aproxima termos bilíngues equivalentes no espaço vetorial local (0 tokens)', () => {
    const vPt = buildLocalSemanticEmbedding('virada de bateria atras do baterista nos pratos')
    const vEn = buildLocalSemanticEmbedding('drum fill behind drummer cymbals snare')
    const vCrowd = buildLocalSemanticEmbedding('close intimo nos olhos da plateia calma')

    expect(cosineSimilarity(vPt, vEn)).toBeGreaterThan(cosineSimilarity(vPt, vCrowd))
    expect(cosineSimilarity(vPt, vEn)).toBeGreaterThan(0.35)
  })

  it('indexa por instrumento, enquadramento, energia, emoção e contexto recuperando o cartão exato', () => {
    const cards = [
      makeCard('mem-drum', 'Baterista diagonal traseira', 'Banda', DRUMMER_KNOWLEDGE),
      makeCard('mem-crowd', 'Close emocional na plateia', 'Plateia', CROWD_MACRO_KNOWLEDGE),
    ]
    const index = buildCinematographyLocalIndex(cards)

    expect(index.byInstrument.get('drums')).toEqual(['mem-drum'])
    expect(index.byFraming.get('rear_diagonal')).toEqual(['mem-drum'])
    expect(index.byMusicalContext.get('drum_fill')).toEqual(['mem-drum'])
    expect(index.byMusicalContext.get('pause')).toEqual(['mem-crowd'])
    expect(index.byEnergy.get('high')).toEqual(['mem-drum'])

    const drumHits = queryCinematographyLocalIndex(index, {
      trigger: 'drum_fill',
      energy: 'high',
      instruments: ['drums'],
      application: 'layerB_comfy_instrumental',
      preferredEngine: 'comfy_audio2',
    })
    expect(drumHits[0]?.entry.id).toBe('mem-drum')
    expect(drumHits[0]?.matchedFacets).toEqual(
      expect.arrayContaining(['contexto:drum_fill', 'instrumento:drums', 'motor:comfy_audio2']),
    )

    const pauseHits = queryCinematographyLocalIndex(index, {
      trigger: 'pause',
      energy: 'low',
      emotions: ['intimate'],
      application: 'layerB_flow_broll',
      preferredEngine: 'atlas_flow',
    })
    expect(pauseHits[0]?.entry.id).toBe('mem-crowd')
  })

  it('aplica penalidade anti-repetição e viés de feedback sem zerar diversidade', () => {
    const drumAlt: NeuralCinematographyKnowledge = {
      ...DRUMMER_KNOWLEDGE,
      techniqueSummary: 'Plano detalhe nas baquetas e pratos vibrando na virada.',
      observed: { ...DRUMMER_KNOWLEDGE.observed, framing: 'detail_insert', framingLabel: 'Plano detalhe' },
    }
    const index = buildCinematographyLocalIndex([
      makeCard('mem-drum-1', 'Baterista diagonal', 'Banda', DRUMMER_KNOWLEDGE),
      makeCard('mem-drum-2', 'Detalhe baquetas', 'Banda', drumAlt),
    ])

    const hits = queryCinematographyLocalIndex(index, {
      trigger: 'drum_fill',
      energy: 'high',
      instruments: ['drums'],
      excludeFramings: ['rear_diagonal'],
      recentMemoryUsage: new Map([['mem-drum-1', 2]]),
    })
    expect(hits[0]?.entry.id).toBe('mem-drum-2')
  })
})
