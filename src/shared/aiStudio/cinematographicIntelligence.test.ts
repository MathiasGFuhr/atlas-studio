import { describe, expect, it } from 'vitest'
import { buildCinematographicBlueprint } from './cinematographicDirector'
import {
  auditCinematographyAndContinuity,
  buildStageSpatialMap,
  normalizeShotCinematographyPlan,
  planMusicalEditorialDecisions,
} from './cinematographyAndSpatialContinuity'
import {
  assertPurposeAndModelCompatible,
  composeModelAwareCinematicPrompt,
} from './cinematicPromptRouter'
import type { StoryboardSceneSpec } from './storyboardEngine'

function makeScene(overrides: Partial<StoryboardSceneSpec> = {}): StoryboardSceneSpec {
  return {
    sceneId: 'V01',
    sceneNumber: 1,
    category: 'VOCAL_PERFORMANCE',
    videoEngine: 'comfy_ltx25',
    sceneKind: 'vocal_lipsync',
    intervalClass: 'lead_vocal',
    requiresLipSync: true,
    editStartSec: 0,
    editEndSec: 6.2,
    editDurationSec: 6.2,
    genStartSec: 0,
    genEndSec: 6.8,
    generationDurationSec: 6.8,
    syncOffsetSec: 0,
    audioWindowLabel: '00:00.00 -> 00:06.20',
    musicalSection: 'Estrofe 1',
    emotionalIntensity: 'intimate',
    lyricExcerpt: 'Quando o dia amanhecer',
    participants: ['Cantor'],
    instruments: [],
    referenceIds: ['ref-01-cantor'],
    referenceLabels: ['Cantor Principal'],
    spatialPosition: 'downstage_center',
    framing: 'Medium Close-Up',
    cameraAngle: 'Frontal leve 3/4',
    focalLength: '50mm',
    cameraMotion: 'Micro push-in suave',
    bodyMotion: 'Expressão contida com respiração visível',
    emotionalExpression: 'Sereno e focado',
    lighting: 'Key-light lateral âmbar suave',
    flowPrompt: 'Medium close-up portrait.',
    ltxPrompt: 'Performer sings warmly into microphone.',
    veoPrompt: '',
    qcCriteria: ['identidade'],
    editorialJustification: 'Abertura vocal',
    ...overrides,
  }
}

describe('Seções 1–5 — Diretor Cinematográfico, Fotografia, Continuidade Espacial, Editor Musical e Prompts Inteligentes', () => {
  it('Seção 1: gera assinaturas cinematográficas distintas por música e evita repetir automaticamente estética usada no histórico do artista', () => {
    const first = buildCinematographicBlueprint({
      projectName: 'Luz do Amanhecer',
      officialLyrics: 'Quando o sol nasce na janela e ilumina a estrada',
      sunoStyle: 'acoustic folk ballad 72 BPM',
      requestedFormat: 'acoustic',
      durationSec: 210,
      energyArc15sWindows: [
        { startSec: 0, endSec: 15, avgRms: 0.04, peakRms: 0.08 },
        { startSec: 15, endSec: 30, avgRms: 0.05, peakRms: 0.09 },
        { startSec: 30, endSec: 45, avgRms: 0.06, peakRms: 0.1 },
      ],
    })

    const secondSameArtist = buildCinematographicBlueprint({
      projectName: 'Trovão no Horizonte',
      officialLyrics: 'Fogo e vitória ecoam na noite de chuva sobre a cidade',
      sunoStyle: 'modern worship rock anthem 122 BPM',
      requestedFormat: 'live_show',
      durationSec: 245,
      energyArc15sWindows: [
        { startSec: 0, endSec: 15, avgRms: 0.05, peakRms: 0.09 },
        { startSec: 60, endSec: 75, avgRms: 0.14, peakRms: 0.25 },
        { startSec: 120, endSec: 135, avgRms: 0.22, peakRms: 0.35 },
      ],
      artistHistory: [
        {
          title: 'Luz do Amanhecer',
          format: 'acoustic',
          locations: ['Estúdio com janela ampla na hora dourada'],
          cinematographyLanguage: first.title,
        },
      ],
    })

    expect(first.tempoBand).toBe('slow_contemplative')
    expect(secondSameArtist.tempoBand).toBe('upbeat_kinetic')
    expect(secondSameArtist.emotionalArc).toBe('crescendo_anthem')
    expect(first.signatureId).not.toBe(secondSameArtist.signatureId)
    expect(secondSameArtist.antiRepetitionConstraints.length).toBeGreaterThan(0)
    expect(secondSameArtist.continuityJustifiedElements.length).toBeGreaterThan(0)
    expect(secondSameArtist.promptDirectiveBlock).toContain('DIREÇÃO CINEMATOGRÁFICA EXCLUSIVA')
  })

  it('Seções 2 & 3: constrói mapa espacial do palco e detecta repetição consecutiva, movimento incompatível, plano distante em lipsync e inversão espacial da banda', () => {
    const spatialMap = buildStageSpatialMap({
      format: 'live_show',
      artistProfile: {
        id: 'art-1',
        ownerUserId: 'u1',
        channelId: 'ch-1',
        stageName: 'Artista Ao Vivo',
        formationType: 'band',
        bandMembers: [
          {
            id: 'm1',
            name: 'Felipe Rocha',
            musicalRole: 'Baterista',
            instrument: 'Bateria',
            officialInstrument: 'Bateria acústica Maple',
          },
          {
            id: 'm2',
            name: 'Marcelo Alves',
            musicalRole: 'Guitarrista',
            instrument: 'Guitarra elétrica',
            officialInstrument: 'Fender Telecaster',
          },
          {
            id: 'm3',
            name: 'Rodrigo Lima',
            musicalRole: 'Violonista',
            instrument: 'Violão',
            officialInstrument: 'Violão aço cutaway',
          },
        ],
      } as never,
    })

    expect(spatialMap.enabled).toBe(true)
    expect(spatialMap.drumKitPosition).toBe('upstage_center')
    expect(spatialMap.musicianPositions.find((m) => m.name === 'Marcelo Alves')?.zone).toBe('stage_right')
    expect(spatialMap.musicianPositions.find((m) => m.name === 'Rodrigo Lima')?.zone).toBe('stage_left')
    expect(spatialMap.singerAllowedMovementZones).toContain('downstage_left')

    const scenes: StoryboardSceneSpec[] = [
      makeScene({ sceneId: 'V01', sceneNumber: 1, editStartSec: 0, editEndSec: 5, editDurationSec: 5 }),
      // Repete exatamente mesma escala + ângulo
      makeScene({ sceneId: 'V02', sceneNumber: 2, editStartSec: 5, editEndSec: 10, editDurationSec: 5 }),
      // Movimento incompatível com close-up
      makeScene({
        sceneId: 'V03',
        sceneNumber: 3,
        editStartSec: 10,
        editEndSec: 15,
        editDurationSec: 5,
        framing: 'Close-Up frontal',
        cameraAngle: 'Frontal olho no olho',
        cameraMotion: 'Fast 360 orbit around face',
      }),
      // Lipsync em plano aberto distante + transição exagerada
      makeScene({
        sceneId: 'V04',
        sceneNumber: 4,
        editStartSec: 15,
        editEndSec: 20,
        editDurationSec: 5,
        framing: 'Wide establishing full stage',
        cameraAngle: 'Plongée',
        editorialTransitionNote: 'Glitch transition spin whip',
      }),
      // Inversão espacial da banda (Marcelo é fixo em stage_right, descrito à esquerda!)
      makeScene({
        sceneId: 'I05',
        sceneNumber: 5,
        category: 'INSTRUMENTAL_PERFORMANCE',
        requiresLipSync: false,
        sceneKind: 'vocal_lipsync',
        editStartSec: 20,
        editEndSec: 25,
        editDurationSec: 5,
        framing: 'Medium Shot',
        cameraAngle: 'Diagonal',
        participants: ['Marcelo Alves'],
        instruments: ['Guitarra elétrica'],
        spatialPosition: 'Marcelo Alves posicionado na esquerda do palco (stage left)',
      }),
      // 6ª cena com duração idêntica (5s) → cadência mecânica detectada
      makeScene({
        sceneId: 'B06',
        sceneNumber: 6,
        category: 'NARRATIVE_BROLL',
        videoEngine: 'flow_veo3',
        sceneKind: 'broll',
        requiresLipSync: false,
        editStartSec: 25,
        editEndSec: 30,
        editDurationSec: 5,
        framing: 'Medium Wide',
        cameraAngle: 'Lateral',
        ltxPrompt: '',
        veoPrompt: 'Warm dust particles floating gently.',
      }),
    ]

    const audit = auditCinematographyAndContinuity({ scenes, spatialMap })
    const codes = audit.issues.map((i) => i.code)
    expect(codes).toContain('CONSECUTIVE_FRAMING_REPETITION')
    expect(codes).toContain('INCOMPATIBLE_CAMERA_MOTION')
    expect(codes).toContain('LIPSYNC_FRAMING_TOO_DISTANT')
    expect(codes).toContain('EXAGGERATED_TRANSITION_EFFECT')
    expect(codes).toContain('SPATIAL_BAND_INVERSION')
    expect(codes).toContain('MECHANICAL_FIXED_CUT_CADENCE')
    expect(audit.shots[0]!.cameraHeight).toBe('eye_level')
    expect(audit.shots[0]!.depthOfField).toBe('cinematic_medium_f2_8')
  })

  it('Seção 4: planeja decisões editoriais musicais orgânicas para intro, estrofe, refrão, solo, B-roll e finalização', () => {
    const scenes = [
      makeScene({ sceneId: 'B01', sceneNumber: 1, category: 'NARRATIVE_BROLL', requiresLipSync: false, musicalSection: 'Intro', editStartSec: 0, editEndSec: 6.5, editDurationSec: 6.5 }),
      makeScene({ sceneId: 'V02', sceneNumber: 2, category: 'VOCAL_PERFORMANCE', musicalSection: 'Estrofe 1', emotionalIntensity: 'intimate', editStartSec: 6.5, editEndSec: 14.2, editDurationSec: 7.7 }),
      makeScene({ sceneId: 'V03', sceneNumber: 3, category: 'VOCAL_PERFORMANCE', musicalSection: 'Refrão 1', emotionalIntensity: 'peak', editStartSec: 14.2, editEndSec: 19.6, editDurationSec: 5.4 }),
      makeScene({ sceneId: 'I04', sceneNumber: 4, category: 'INSTRUMENTAL_PERFORMANCE', requiresLipSync: false, musicalSection: 'Solo Guitarra', editStartSec: 19.6, editEndSec: 25.0, editDurationSec: 5.4 }),
      makeScene({ sceneId: 'B05', sceneNumber: 5, category: 'NARRATIVE_BROLL', requiresLipSync: false, musicalSection: 'Outro', editStartSec: 25.0, editEndSec: 32.0, editDurationSec: 7.0 }),
    ]
    const decisions = planMusicalEditorialDecisions(scenes)
    expect(decisions.map((d) => d.transitionIn)).toEqual([
      'hard_cut_on_phrase',
      'cut_on_vocal_breath',
      'chorus_energy_lift_cut',
      'solo_spotlight_cut',
      'gentle_cross_dissolve_outro',
    ])
    expect(normalizeShotCinematographyPlan(scenes[3]!).primarySubject).toBeTruthy()
  })

  it('Seção 5: separa as 8 finalidades de prompt e adapta estrutura ao modelo alvo sem misturar provedores', () => {
    const refPrompt = composeModelAwareCinematicPrompt({
      purpose: 'reference_generation',
      targetModel: 'google_flow_image',
      artistName: 'Clara Mendes',
      permanentArtistTraits: 'short curly dark hair, warm brown eyes, clean-shaven face',
      wardrobe: 'off-white linen jacket',
      scenario: 'sunlit minimalist studio',
      cinematography: { shotType: 'Close-Up portrait', focalLength: '85mm', lighting: 'soft daylight' },
    })
    expect(refPrompt.structureTag).toBe('flow_image:reference_v2')
    expect(refPrompt.prompt).toContain('Subject identity lock (Clara Mendes)')
    expect(refPrompt.prompt).not.toContain('dolly forward')

    const brollPrompt = composeModelAwareCinematicPrompt({
      purpose: 'broll_animation',
      targetModel: 'google_flow_veo3',
      scenario: 'rainy glass window at dusk',
      cinematography: { cameraMotion: 'slow gentle lateral drift' },
      musicalContext: 'soft contemplative piano bridge',
    })
    expect(brollPrompt.structureTag).toBe('flow_veo3:broll_v2')
    expect(brollPrompt.prompt).toContain('No singing, no lip-sync')

    const ltx25Vocal = composeModelAwareCinematicPrompt({
      purpose: 'vocal_performance',
      targetModel: 'comfy_ltx_2_5',
      generationDurationSec: 6.5,
      vocalIntervals: [{ startSec: 0.4, endSec: 5.8 }],
      emotion: 'deep gratitude',
    })
    const ltx23Inst = composeModelAwareCinematicPrompt({
      purpose: 'instrumental_performance',
      targetModel: 'comfy_ltx_2_3',
      instrumentLabel: 'Acoustic guitar',
      generationDurationSec: 6.0,
    })
    const ltxDuet = composeModelAwareCinematicPrompt({
      purpose: 'duet',
      targetModel: 'comfy_ltx_2_5',
      generationDurationSec: 7.0,
    })
    const ltxVocalise = composeModelAwareCinematicPrompt({
      purpose: 'vocalise',
      targetModel: 'comfy_ltx_2_5',
      generationDurationSec: 5.0,
    })
    const ltxSpeech = composeModelAwareCinematicPrompt({
      purpose: 'speech',
      targetModel: 'comfy_ltx_2_5',
      generationDurationSec: 5.0,
    })

    expect(ltx25Vocal.structureTag).toBe('comfy_ltx_2_5:singing_v2')
    expect(ltx23Inst.structureTag).toBe('comfy_ltx_2_3:acoustic_guitar_v2')
    expect(ltxDuet.structureTag).toBe('comfy_ltx_2_5:duet_v2')
    expect(ltxVocalise.structureTag).toBe('comfy_ltx_2_5:vocalise_v2')
    expect(ltxSpeech.structureTag).toBe('comfy_ltx_2_5:speech_v2')

    // Proíbe enviar finalidade incompatível ao provedor errado
    expect(() => assertPurposeAndModelCompatible('vocal_performance', 'google_flow_veo3')).toThrow(/PROMPT_MODEL_MISMATCH/)
    expect(() => assertPurposeAndModelCompatible('broll_animation', 'comfy_ltx_2_5')).toThrow(/PROMPT_MODEL_MISMATCH/)
    expect(() => assertPurposeAndModelCompatible('scene_frame_generation', 'google_flow_veo3')).toThrow(/PROMPT_MODEL_MISMATCH/)
  })
})
