import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { craftOriginalCinematicDirection } from '../../../shared/creativeEngine/cinematicMemory'
import { buildRichMusicalEditingMap } from '../../../shared/creativeEngine/mediaAndMusicIntelligence'
import { EDITOR_DEFAULT_CLIP_ANIMATION, type EditorTimeline } from '../../../shared/editor/types'
import { CinematicMemoryStore } from './CinematicMemoryStore'

function makeRepetitivePastTimeline(idx: number): EditorTimeline {
  return {
    aspect: '16:9',
    fps: 30,
    tracks: [
      { id: 'tr-fx', kind: 'effect', name: 'Efeitos', muted: false, locked: false, hidden: false },
      { id: 'tr-txt', kind: 'text', name: 'Títulos', muted: false, locked: false, hidden: false },
      { id: 'tr-broll', kind: 'video', name: 'B-roll', muted: true, locked: false, hidden: false },
      { id: 'tr-vocal', kind: 'video', name: 'Vocal', muted: true, locked: false, hidden: false },
    ],
    clips: [
      {
        id: `c-v-${idx}`,
        assetId: `a-v-${idx}`,
        trackId: 'tr-vocal',
        start: 0,
        inPoint: 0,
        outPoint: 6,
        sourceDuration: 8,
        volume: 0,
        muted: true,
        fit: 'cover',
        scale: 1,
        opacity: 1,
        fadeIn: 0.8,
        fadeOut: 1.2,
        effects: [],
        animation: { ...EDITOR_DEFAULT_CLIP_ANIMATION },
        role: 'media',
        effectId: null,
        text: null,
      },
      {
        id: `c-b-${idx}`,
        assetId: `a-b-${idx}`,
        trackId: 'tr-broll',
        start: 6,
        inPoint: 0,
        outPoint: 6,
        sourceDuration: 8,
        volume: 0,
        muted: true,
        fit: 'cover',
        scale: 1,
        opacity: 1,
        fadeIn: 0,
        fadeOut: 1.2,
        effects: [],
        transitionOut: { id: 'whip-pan', duration: 0.45 },
        animation: { ...EDITOR_DEFAULT_CLIP_ANIMATION },
        role: 'media',
        effectId: null,
        text: null,
      },
      {
        id: `c-fx-${idx}`,
        assetId: 'effect:golden-hour',
        trackId: 'tr-fx',
        start: 0,
        inPoint: 0,
        outPoint: 12,
        sourceDuration: null,
        volume: 0,
        muted: true,
        fit: 'cover',
        scale: 1,
        opacity: 1,
        fadeIn: 0,
        fadeOut: 0,
        effects: [{ id: 'golden-hour', intensity: 0.9 }],
        animation: { ...EDITOR_DEFAULT_CLIP_ANIMATION },
        role: 'effect',
        effectId: 'golden-hour',
        text: null,
      },
      {
        id: `c-t-${idx}`,
        assetId: 'text:001',
        trackId: 'tr-txt',
        start: 0.4,
        inPoint: 0,
        outPoint: 4.0,
        sourceDuration: null,
        volume: 0,
        muted: true,
        fit: 'cover',
        scale: 1,
        opacity: 1,
        fadeIn: 0,
        fadeOut: 0,
        effects: [],
        animation: { ...EDITOR_DEFAULT_CLIP_ANIMATION },
        role: 'text',
        effectId: null,
        text: {
          templateId: '001',
          title: `Clipe ${idx}`,
          subtitle: 'Artista',
          motionId: null,
          xPercent: 50,
          yPercent: 50,
          align: 'center',
          titleStyle: null,
          subtitleStyle: null,
          showPlate: null,
        },
      },
    ],
    watermarks: [],
  }
}

describe('Fase 8 — Atlas Cinematic Memory & Originalidade Cinematográfica', () => {
  let tempRoot = ''

  beforeEach(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-mem-phase8-'))
  })

  afterEach(() => {
    if (tempRoot && fs.existsSync(tempRoot)) {
      fs.rmSync(tempRoot, { recursive: true, force: true })
    }
  })

  it('detecta padrões repetitivos em 5 timelines reais anteriores do artista, preserva identidade aprovada e gera direções distintas para obras opostas', () => {
    const store = new CinematicMemoryStore(tempRoot)

    store.addApprovedPreference('artist-clara', 'Clara Luz', {
      category: 'identity_anchor',
      rule: 'Preservar tons de pele naturais e respeito reverente no enquadramento.',
    })

    for (let i = 1; i <= 5; i += 1) {
      store.recordProductionTimeline({
        artistId: 'artist-clara',
        artistName: 'Clara Luz',
        projectId: `past-${i}`,
        projectName: `Música Anterior ${i}`,
        timeline: makeRepetitivePastTimeline(i),
        narrativeStrategy: 'Performance + B-roll alternado',
        paletteSummary: 'Golden hour quente',
        typographyStyle: 'AtlasMotion 001',
        userApproved: true,
      })
    }

    const diagnosis = store.diagnoseForNewProduction('artist-clara', 5)
    expect(diagnosis.analyzedProductionsCount).toBe(5)
    expect(diagnosis.identityAnchorsToPreserve[0]).toContain('tons de pele naturais')
    expect(diagnosis.avoidRepeatingEffects).toContain('golden-hour')
    expect(diagnosis.avoidRepeatingTransitions).toContain('whip-pan')
    expect(diagnosis.avoidRepeatingTitleTemplates).toContain('001')
    expect(diagnosis.repetitionAlerts.some((a) => a.dimension === 'opening')).toBe(true)
    expect(diagnosis.simplicityPermitted).toBe(true)

    // Obra A: Gospel acústico intimista -> contenção limpa, cold open (quebrando fade_from_black repetido!)
    const briefGospel = craftOriginalCinematicDirection({
      musicName: 'Silêncio no Altar',
      artistName: 'Clara Luz',
      genreOrStyle: 'gospel acústico intimista piano e voz',
      musicalMap: buildRichMusicalEditingMap({ durationSec: 180, estimatedBpm: 68, genreHint: 'gospel acústico intimista' }),
      memoryDiagnosis: diagnosis,
    })

    // Obra B: Show musical de grande intensidade -> multicâmera dinâmico, arena
    const briefShow = craftOriginalCinematicDirection({
      musicName: 'Fogo no Palco',
      artistName: 'Banda Horizonte',
      genreOrStyle: 'live show rock arena explosivo',
      musicalMap: buildRichMusicalEditingMap({ durationSec: 210, estimatedBpm: 134, genreHint: 'live show rock arena' }),
      memoryDiagnosis: store.diagnoseForNewProduction('artist-banda', 5),
    })

    // Obra C: Videoclipe narrativo emocional -> curta-metragem + stock + dupla exposição
    const briefNarrative = craftOriginalCinematicDirection({
      musicName: 'Cartas da Estrada',
      artistName: 'Tomás Braga',
      genreOrStyle: 'indie folk narrativo cinematográfico estrada memória',
      musicalMap: buildRichMusicalEditingMap({ durationSec: 200, estimatedBpm: 94, genreHint: 'folk narrativo' }),
      memoryDiagnosis: store.diagnoseForNewProduction('artist-tomas', 5),
    })

    expect(briefGospel.openingStrategy.kind).toBe('cold_open_vocal_intimacy')
    expect(briefGospel.editingRhythm.restraintPreferred).toBe(true)
    expect(briefGospel.graphicElements.useCustomCodeLab).toBe(false)

    expect(briefShow.openingStrategy.kind).toBe('kinetic_stage_countdown')
    expect(briefShow.climaxConstruction.kind).toBe('multicam_progressive_acceleration')
    expect(briefShow.editingRhythm.restraintPreferred).toBe(false)

    expect(briefNarrative.openingStrategy.kind).toBe('documentary_title_card_over_motion')
    expect(briefNarrative.stockMediaNeeds.length).toBeGreaterThan(0)
    expect(briefNarrative.photographicTreatment.baseColorGrade.lookName).not.toBe(
      briefShow.photographicTreatment.baseColorGrade.lookName,
    )
    expect(briefGospel.photographicTreatment.baseColorGrade.lookName).not.toBe(
      briefNarrative.photographicTreatment.baseColorGrade.lookName,
    )
  })
})
