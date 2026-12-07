import { describe, expect, it } from 'vitest'
import {
  isReferenceNodeUsableInStoryboard,
  isRequiredInitialReferenceNode,
  type VisualDependencyGraphState,
  type VisualReferenceDependencyNode,
} from '../../../shared/aiStudio/visualDependencyEngine'
import { buildStageSpatialMap } from '../../../shared/aiStudio/cinematographyAndSpatialContinuity'
import {
  validateStoryboardPlan,
  type StoryboardSceneSpec,
} from '../../../shared/aiStudio/storyboardEngine'
import { enforceBandAndLiveShowScenePrompts } from './AiStudioStoryboardService'
import { normalizeJsonSchemaForCodexStrict } from './AiStudioStructuredAiRouter'
import type { ArtistIdentityProfile, VisualBibleDocument } from '../../../shared/aiStudio/types'

function makeNode(overrides: Partial<VisualReferenceDependencyNode>): VisualReferenceDependencyNode {
  return {
    refId: 'ref-test',
    label: 'Ref Test',
    chainKind: 'architecture_chain',
    nodeKind: 'complementary_architecture',
    entityKey: 'arch:test',
    upstreamRefIds: [],
    dependentRefIds: [],
    dependentSceneIds: [],
    status: 'planned',
    visuallyApprovedByHuman: false,
    lockedByHuman: false,
    currentVersion: 0,
    currentLocalPath: null,
    currentRelativePath: null,
    currentSha256: null,
    currentFileSize: null,
    currentMimeType: null,
    flowImageMetaId: null,
    externalJobId: null,
    sourceOrigins: [],
    versionHistory: [],
    staleUpstream: false,
    staleNotices: [],
    updatedAt: '2026-12-07T00:00:00.000Z',
    ...overrides,
  }
}

describe('P07 Storyboard Hardening (BUG-P07-01..08)', () => {
  it('BUG-P07-01 & BUG-P07-02: optional / deferred references do not block P07 gate and are excluded when planned', () => {
    const indispensableApproved = makeNode({
      refId: 'ref-p06-daniel-look',
      nodeKind: 'singer_wardrobe',
      referenceTier: 'indispensable_initial',
      status: 'approved',
      currentVersion: 2,
      currentLocalPath: 'C:/tmp/daniel_v2.jpg',
    })
    const optionalPlanned = makeNode({
      refId: 'ref-p06-corredor-esquerdo',
      nodeKind: 'complementary_architecture',
      referenceTier: 'optional',
      status: 'planned',
      currentVersion: 0,
      currentLocalPath: null,
    })
    const optionalApproved = makeNode({
      refId: 'ref-p06-corredor-direito',
      nodeKind: 'complementary_architecture',
      referenceTier: 'optional',
      status: 'approved',
      currentVersion: 1,
      currentLocalPath: 'C:/tmp/corredor_dir_v1.jpg',
    })
    const deferredPlanned = makeNode({
      refId: 'ref-p06-casa-planta',
      nodeKind: 'complementary_architecture',
      referenceTier: 'deferred_to_editor',
      deferredToEditor: true,
      status: 'planned',
    })
    const permanentNode = makeNode({
      refId: 'perm-cantor-daniel',
      nodeKind: 'permanent_singer_identity',
      referenceTier: 'permanent_existing',
      status: 'permanent_registered',
      currentVersion: 1,
      currentLocalPath: 'C:/tmp/sheet.jpg',
    })

    expect(isRequiredInitialReferenceNode(indispensableApproved)).toBe(true)
    expect(isRequiredInitialReferenceNode(optionalPlanned)).toBe(false)
    expect(isRequiredInitialReferenceNode(deferredPlanned)).toBe(false)
    expect(isRequiredInitialReferenceNode(permanentNode)).toBe(false)

    expect(isReferenceNodeUsableInStoryboard(permanentNode)).toBe(true)
    expect(isReferenceNodeUsableInStoryboard(indispensableApproved)).toBe(true)
    expect(isReferenceNodeUsableInStoryboard(optionalPlanned)).toBe(false)
    expect(isReferenceNodeUsableInStoryboard(deferredPlanned)).toBe(false)
    expect(isReferenceNodeUsableInStoryboard(optionalApproved)).toBe(true)
  })

  it('BUG-P07-08: buildStageSpatialMap respects Visual Bible v2 musician positions and flat drum rug without inverting left/right', () => {
    const artistProfile = {
      id: 'artist-1',
      ownerUserId: 'u1',
      channelId: 'ch-1',
      stageName: 'Daniel de Jesus',
      bandMembers: [
        { id: 'bm-rodrigo', name: 'Rodrigo Lima', musicalRole: 'Guitarrista', instrument: 'Guitarra', officialInstrument: 'Guitarra elétrica Telecaster sunburst' },
        { id: 'bm-caio', name: 'Caio Moreira', musicalRole: 'Violeiro 1', instrument: 'Violão', officialInstrument: 'Violão acústico sunburst' },
        { id: 'bm-felipe', name: 'Felipe Rocha', musicalRole: 'Baterista', instrument: 'Bateria', officialInstrument: 'Bateria acústica' },
        { id: 'bm-lucas', name: 'Lucas Ribeiro', musicalRole: 'Violeiro 2', instrument: 'Violão', officialInstrument: 'Violão acústico preto' },
        { id: 'bm-marcelo', name: 'Marcelo Alves', musicalRole: 'Baixista', instrument: 'Baixo', officialInstrument: 'Baixo elétrico preto' },
      ],
    } as unknown as ArtistIdentityProfile

    const visualBible = {
      id: 'vb-2',
      version: 2,
      geographyAndFloorPlan: 'Teatro A Cadeira à Mesa em ferradura com 3 painéis de carvalho fumado.',
      materialsAndPalette: ['Carvalho fumado'],
      lightingDirection: 'Luz quente de teatro',
      plausibleOpticsAndFramings: ['50mm'],
      wardrobeByRole: {},
      stagePositionsRule: 'Bateria diretamente sobre tapete plano escuro no piso sem praticável elevado.',
      cameraRules: [],
      continuityRules: ['Bateria sem praticável elevado.'],
      p06Dossier: {
        musicianContracts: [
          { memberId: 'bm-rodrigo', name: 'Rodrigo Lima', stagePositionSummary: 'De pé no extremo esquerdo visto da plateia.' },
          { memberId: 'bm-caio', name: 'Caio Moreira', stagePositionSummary: 'Sentado no banco interno esquerdo.' },
          { memberId: 'bm-felipe', name: 'Felipe Rocha', stagePositionSummary: 'No centro traseiro sobre tapete plano escuro (sem praticável elevado).' },
          { memberId: 'bm-lucas', name: 'Lucas Ribeiro', stagePositionSummary: 'Sentado no road case interno direito.' },
          { memberId: 'bm-marcelo', name: 'Marcelo Alves', stagePositionSummary: 'De pé no extremo direito visto da plateia.' },
        ],
        stageSpatialMap: {
          singerInitialPosition: { xFromAudienceLeftToRight: '-0,6 m', yFromStageLipToBack: '1,6 m' },
          singerAllowedMovementZone: 'x de -2,2 a +2,2 m',
          musicianPositions: [
            { subjectName: 'Rodrigo Lima', xFromAudienceLeftToRight: '-5,7 m', yFromStageLipToBack: '2,8 m', relativeDistances: 'Extrema esquerda' },
            { subjectName: 'Caio Moreira', xFromAudienceLeftToRight: '-2,5 m', yFromStageLipToBack: '4,1 m', relativeDistances: 'Esquerda interna' },
            { subjectName: 'Felipe Rocha', xFromAudienceLeftToRight: '0 m', yFromStageLipToBack: '6,0 m', relativeDistances: 'Centro traseiro sem praticável' },
            { subjectName: 'Lucas Ribeiro', xFromAudienceLeftToRight: '+2,8 m', yFromStageLipToBack: '4,5 m', relativeDistances: 'Direita interna' },
            { subjectName: 'Marcelo Alves', xFromAudienceLeftToRight: '+5,8 m', yFromStageLipToBack: '2,8 m', relativeDistances: 'Extrema direita' },
          ],
          drumKitAndBacklinePosition: 'Bateria apoiada diretamente no piso escuro sobre tapete plano (sem praticável elevado).',
        },
      },
    } as unknown as VisualBibleDocument

    const graph: VisualDependencyGraphState = {
      projectId: 'p1',
      runId: 'r1',
      schemaVersion: '1.0.0',
      updatedAt: '2026-12-07T00:00:00.000Z',
      scenes: {},
      nodes: {
        'ref-p06-teatro-frontal': makeNode({
          refId: 'ref-p06-teatro-frontal',
          nodeKind: 'primary_architecture',
          roleCategory: 'scenario_primary',
          referenceTier: 'indispensable_initial',
          status: 'approved',
          currentVersion: 2,
          currentLocalPath: 'C:/tmp/teatro.jpg',
        }),
        'ref-p06-palco-completo': makeNode({
          refId: 'ref-p06-palco-completo',
          nodeKind: 'stage_master_composition',
          roleCategory: 'stage_wide_shot',
          referenceTier: 'indispensable_initial',
          status: 'approved',
          currentVersion: 1,
          currentLocalPath: 'C:/tmp/palco.jpg',
        }),
        'ref-p06-corredor-esquerdo': makeNode({
          refId: 'ref-p06-corredor-esquerdo',
          nodeKind: 'complementary_architecture',
          roleCategory: 'scenario_perspective',
          referenceTier: 'optional',
          status: 'planned',
          currentVersion: 0,
        }),
      },
    }

    const spatial = buildStageSpatialMap({
      format: 'live_show',
      artistProfile,
      visualBible,
      graph,
    })

    const byName = new Map(spatial.musicianPositions.map((m) => [m.name, m]))
    expect(byName.get('Rodrigo Lima')?.zone).toBe('stage_left')
    expect(byName.get('Caio Moreira')?.zone).toBe('stage_left')
    expect(byName.get('Felipe Rocha')?.zone).toBe('upstage_center')
    expect(byName.get('Lucas Ribeiro')?.zone).toBe('stage_right')
    expect(byName.get('Marcelo Alves')?.zone).toBe('stage_right')
    expect(spatial.continuityDirective).toContain('SEM praticável elevado')
    expect(spatial.availablePerspectives.map((p) => p.refId)).not.toContain('ref-p06-corredor-esquerdo')
  })

  it('BUG-P07-03: indoor theater live_show does not inject hardcoded gospel stadium crowd or overhead truss reflectors', () => {
    const scene: StoryboardSceneSpec = {
      sceneId: 'V01',
      sceneNumber: 1,
      category: 'VOCAL_PERFORMANCE',
      videoEngine: 'comfy_ltx25',
      sceneKind: 'vocal_lipsync',
      intervalClass: 'lead_vocal',
      requiresLipSync: true,
      editStartSec: 3.36,
      editEndSec: 12.0,
      editDurationSec: 8.64,
      genStartSec: 2.76,
      genEndSec: 12.6,
      generationDurationSec: 9.84,
      syncOffsetSec: 0.6,
      audioWindowLabel: '2.76s → 12.60s',
      musicalSection: 'Fala inicial',
      emotionalIntensity: 'intimate',
      lyricExcerpt: 'Boa noite',
      participants: ['Daniel de Jesus'],
      instruments: ['Microfone sem fio'],
      referenceIds: ['ref-p06-daniel-look', 'ref-p06-palco-completo'],
      referenceLabels: ['Daniel Look', 'Palco Completo'],
      spatialPosition: 'Frente esquerda do palco',
      framing: 'Medium Close-Up',
      cameraAngle: '3/4 esquerda',
      focalLength: '50mm',
      cameraMotion: 'Estática suave',
      bodyMotion: 'Respiração natural',
      emotionalExpression: 'Acolhedor',
      lighting: 'Luz quente filtrada de teatro',
      flowPrompt: 'Photorealistic 35mm Medium Close-Up of Daniel [DANIEL_LOOK] singing in the theater.',
      ltxPrompt: 'Daniel speaks gently holding the microphone in warm theater light.',
      veoPrompt: '',
      qcCriteria: ['Identidade fiel', 'Boca visível'],
      editorialJustification: 'Abertura vocal.',
    }

    const palcoNode = makeNode({
      refId: 'ref-p06-palco-completo',
      bracketTag: '[PALCO_COMPLETO]',
      nodeKind: 'stage_master_composition',
      status: 'approved',
    })
    const inv = {
      text: '',
      byId: new Map([['ref-p06-palco-completo', palcoNode]]),
      validIds: new Set(['ref-p06-daniel-look', 'ref-p06-palco-completo']),
      singerSheetId: null,
      singerWardrobeId: 'ref-p06-daniel-look',
      singerAnglesSheetId: null,
      bandSheetId: null,
      bandEnsembleId: null,
      micRefId: null,
      primaryScenarioId: null,
      stageMasterId: 'ref-p06-palco-completo',
      perspectiveIds: [],
      musicianRefIds: [],
      musicianPermRefIds: [],
      complementaryIds: [],
    }

    enforceBandAndLiveShowScenePrompts(scene, {
      hasBandMembers: true,
      isLiveShow: true,
      inv,
      artisticContext: 'Teatro A Cadeira à Mesa: teatro fechado em ferradura com dois níveis de balcões dourados e 3 painéis de carvalho fumado.',
    })

    expect(scene.flowPrompt.toLowerCase()).not.toContain('stadium')
    expect(scene.flowPrompt.toLowerCase()).not.toContain('truss')
    expect(scene.flowPrompt.toLowerCase()).toContain('theater audience')
  })

  it('BUG-P07-04: validateStoryboardPlan validates union coverage with editorialReservations without false gap errors and rejects leaked B-rolls', () => {
    const perfScenes: StoryboardSceneSpec[] = [
      {
        sceneId: 'V01',
        sceneNumber: 1,
        category: 'VOCAL_PERFORMANCE',
        videoEngine: 'comfy_ltx25',
        sceneKind: 'vocal_lipsync',
        intervalClass: 'spoken',
        requiresLipSync: true,
        editStartSec: 3.36,
        editEndSec: 20.2,
        editDurationSec: 16.84,
        genStartSec: 2.76,
        genEndSec: 21.0,
        generationDurationSec: 18.24,
        syncOffsetSec: 0.6,
        audioWindowLabel: '2.76s → 21.00s',
        musicalSection: 'Fala 1',
        emotionalIntensity: 'intimate',
        lyricExcerpt: 'Boa noite',
        participants: ['Daniel de Jesus'],
        instruments: ['Microfone'],
        referenceIds: ['ref-p06-daniel-look', 'ref-p06-palco-completo'],
        referenceLabels: ['Daniel Look', 'Palco Completo'],
        spatialPosition: 'Centro-esquerda',
        framing: 'Medium Close-Up (peito para cima)',
        cameraAngle: '3/4 esquerda',
        focalLength: '50mm',
        cameraMotion: 'Push-in lento e estável',
        bodyMotion: 'Fala acolhedora com respiração natural',
        emotionalExpression: 'Acolhedor',
        lighting: 'Luz quente de teatro',
        flowPrompt: 'Photorealistic 35mm Medium Close-Up of Daniel [DANIEL_LOOK] on the theater stage with band musicians [PALCO_COMPLETO] softly out of focus behind him, clean clear air.',
        ltxPrompt: 'Medium Close-Up in the warm indoor horseshoe theater with three smoked oak panels, Daniel wearing his open tobacco overshirt over warm ivory tee, soft warm theater lighting, natural breathing and clear visible lips speaking into the matte black handheld microphone below his chin, steady 50mm lens with subtle push-in, preserving face, beard, waves and left neck cross.',
        veoPrompt: '',
        qcCriteria: ['Boca visível', 'Continuidade do teatro'],
        editorialJustification: 'Abertura falada.',
      },
      {
        sceneId: 'I01',
        sceneNumber: 2,
        category: 'INSTRUMENTAL_PERFORMANCE',
        videoEngine: 'comfy_ltx25',
        sceneKind: 'vocal_lipsync',
        intervalClass: 'instrumental',
        requiresLipSync: false,
        editStartSec: 30.0,
        editEndSec: 36.0,
        editDurationSec: 6.0,
        genStartSec: 29.4,
        genEndSec: 36.6,
        generationDurationSec: 7.2,
        syncOffsetSec: 0.6,
        audioWindowLabel: '29.40s → 36.60s',
        musicalSection: 'Ponte instrumental',
        emotionalIntensity: 'building',
        lyricExcerpt: '',
        participants: ['Caio Moreira'],
        instruments: ['Violão acústico sunburst'],
        referenceIds: ['ref-p06-caio-look', 'ref-p06-palco-completo'],
        referenceLabels: ['Caio Look', 'Palco Completo'],
        spatialPosition: 'Esquerda interna no banco',
        framing: 'Medium Shot focado no violão',
        cameraAngle: '3/4 direita',
        focalLength: '85mm',
        cameraMotion: 'Câmera estável',
        bodyMotion: 'Dedilhado natural nas cordas do violão',
        emotionalExpression: 'Concentrado com boca fechada',
        lighting: 'Luz quente lateral',
        flowPrompt: 'Photorealistic 35mm Medium Shot of Caio Moreira [CAIO_LOOK] seated on his wooden stool playing his amber sunburst acoustic guitar on the warm theater stage [PALCO_COMPLETO], seated audience softly blurred in background, clean clear air.',
        ltxPrompt: 'Medium Shot in the warm indoor theater, Caio Moreira wearing his dark olive rolled-sleeve shirt seated on the wooden stool, warm directional stage light, mouth naturally closed while his left fingertips fret chords and his right fingers pluck the steel strings of his amber sunburst acoustic guitar with rhythmic wrist motion, steady 85mm prime lens, preserving face and forearm tattoos.',
        veoPrompt: '',
        qcCriteria: ['Dedilhado natural', 'Violão sunburst fiel'],
        editorialJustification: 'Ponte instrumental de Caio.',
      },
    ]

    const reservations = [
      { resId: 'ED-01', startSec: 0, endSec: 3.36 },
      { resId: 'ED-02', startSec: 8.14, endSec: 15.78 }, // intercut inside V01
      { resId: 'ED-03', startSec: 20.2, endSec: 30.0 },
      { resId: 'ED-04', startSec: 36.0, endSec: 45.0 },
    ]

    const report = validateStoryboardPlan({
      scenes: perfScenes,
      masterDurationSec: 45.0,
      format: 'live_show',
      validReferenceIds: new Set(['ref-p06-daniel-look', 'ref-p06-caio-look', 'ref-p06-palco-completo']),
      hasBandMembers: true,
      isLiveShow: true,
      editorialReservations: reservations,
      coverageMapMode: true,
    })

    expect(report.coverageOk).toBe(true)
    expect(report.coverageGapSec).toBe(0)
    expect(report.issues.filter((i) => i.code.includes('GAP'))).toHaveLength(0)
    expect(report.valid, JSON.stringify(report.issues)).toBe(true)
  })

  it('BUG-P07-09: normalizeJsonSchemaForCodexStrict enforces additionalProperties:false and full required recursively', () => {
    const raw = {
      type: 'object',
      properties: {
        items: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              optionalNote: { type: 'string' },
            },
            required: ['id'],
          },
        },
      },
      required: ['items'],
    }
    const strict = normalizeJsonSchemaForCodexStrict(raw)
    expect(strict.additionalProperties).toBe(false)
    expect(strict.required).toEqual(['items'])
    const itemSchema = ((strict.properties as Record<string, unknown>).items as Record<string, unknown>)
      .items as Record<string, unknown>
    expect(itemSchema.additionalProperties).toBe(false)
    expect(itemSchema.required).toEqual(['id', 'optionalNote'])
    expect((itemSchema.properties as Record<string, Record<string, unknown>>).optionalNote.type).toEqual([
      'string',
      'null',
    ])
  })
})
