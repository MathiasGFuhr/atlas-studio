import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { resolveStrictRequestedImageModel } from '../../../shared/aiStudio/flowImageModels'
import { selectFlowIngredientsWithHierarchy } from '../../../shared/aiStudio/flowIngredientHierarchy'
import {
  approveAndLockReferenceInGraph,
  checkReferenceGenerationReadiness,
  inspectReferenceCriticalDefects,
  recordGeneratedReferenceInGraph,
  recordVisualQcEvaluationInGraph,
  restoreReferenceVersionInGraph,
  updatePlannedImageModelInGraph,
  upsertStageMasterCompositionNodeInGraph,
  validateVisualDependencyGraph,
  type ReferenceVisualQcReport,
  type VisualDependencyGraphState,
  type VisualReferenceDependencyNode,
} from '../../../shared/aiStudio/visualDependencyEngine'
import { buildPurposeAdaptedReferenceQcRubric } from './ReferenceVisualQcService'

let pilotUserDataRoot: string | null = null
let pilotActiveDb: { close: () => void } | null = null
let pilotFlushFn: (() => void) | null = null

vi.mock('../../paths', async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>
  return {
    ...actual,
    getUserDataPath: () => pilotUserDataRoot ?? (actual.getUserDataPath as () => string)(),
    getDatabasePath: () =>
      pilotUserDataRoot
        ? path.join(pilotUserDataRoot, 'atlas-studio.db')
        : (actual.getDatabasePath as () => string)(),
    getLogsDir: () =>
      pilotUserDataRoot
        ? path.join(pilotUserDataRoot, 'logs')
        : (actual.getLogsDir as () => string)(),
    getSecureStoreDir: () =>
      pilotUserDataRoot
        ? path.join(pilotUserDataRoot, 'secure')
        : (actual.getSecureStoreDir as () => string)(),
  }
})

function sha256File(filePath: string): string {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex')
}

function makeMinimalP06Graph(): VisualDependencyGraphState {
  const now = '2026-12-07T13:00:00.000Z'
  const perm = (
    refId: string,
    label: string,
    nodeKind: 'permanent_singer_identity' | 'permanent_band_identity',
    roleCategory: 'permanent_identity' | 'permanent_band_sheet',
    localPath: string,
  ): VisualReferenceDependencyNode => ({
    refId,
    bracketTag: `[${refId.toUpperCase()}]`,
    label,
    chainKind: nodeKind === 'permanent_singer_identity' ? 'singer_chain' : 'band_chain',
    nodeKind,
    roleCategory,
    referenceTier: 'permanent_existing',
    entityKey: `entity:${refId}`,
    upstreamRefIds: [],
    dependentRefIds: [],
    dependentSceneIds: [],
    status: 'permanent_registered',
    visuallyApprovedByHuman: true,
    lockedByHuman: true,
    currentVersion: 1,
    currentLocalPath: localPath,
    currentRelativePath: localPath,
    currentSha256: `sha-${refId}`,
    currentFileSize: 1024,
    currentMimeType: 'image/png',
    flowImageMetaId: null,
    externalJobId: null,
    sourceOrigins: [],
    versionHistory: [],
    staleUpstream: false,
    staleNotices: [],
    updatedAt: now,
  })

  return {
    projectId: 'proj-1',
    runId: 'run-1',
    schemaVersion: '1.0.0',
    scenes: {},
    updatedAt: now,
    nodes: {
      'perm-cantor-daniel_de_jesus': perm(
        'perm-cantor-daniel_de_jesus',
        'Daniel CharacterSheet',
        'permanent_singer_identity',
        'permanent_identity',
        'C:\\refs\\daniel-sheet.jpg',
      ),
      'perm-banda-sheet': perm(
        'perm-banda-sheet',
        'BandSheet 5 integrantes',
        'permanent_band_identity',
        'permanent_band_sheet',
        'C:\\refs\\band-sheet.png',
      ),
      'perm-musico-rodrigo_lima': perm(
        'perm-musico-rodrigo_lima',
        'Rodrigo CharacterSheet',
        'permanent_band_identity',
        'permanent_identity',
        'C:\\refs\\rodrigo.png',
      ),
      'perm-musico-caio_moreira': perm(
        'perm-musico-caio_moreira',
        'Caio CharacterSheet',
        'permanent_band_identity',
        'permanent_identity',
        'C:\\refs\\caio.png',
      ),
      'perm-musico-felipe_rocha': perm(
        'perm-musico-felipe_rocha',
        'Felipe CharacterSheet',
        'permanent_band_identity',
        'permanent_identity',
        'C:\\refs\\felipe.png',
      ),
      'perm-musico-lucas_ribeiro': perm(
        'perm-musico-lucas_ribeiro',
        'Lucas CharacterSheet',
        'permanent_band_identity',
        'permanent_identity',
        'C:\\refs\\lucas.png',
      ),
      'perm-musico-marcelo_alves': perm(
        'perm-musico-marcelo_alves',
        'Marcelo CharacterSheet',
        'permanent_band_identity',
        'permanent_identity',
        'C:\\refs\\marcelo.png',
      ),
      'ref-p06-teatro-frontal': {
        refId: 'ref-p06-teatro-frontal',
        bracketTag: '[TEATRO_FRONTAL]',
        label: 'Teatro frontal',
        chainKind: 'architecture_chain',
        nodeKind: 'primary_architecture',
        roleCategory: 'scenario_primary',
        referenceTier: 'indispensable_initial',
        entityKey: 'architecture:proj-1:principal',
        upstreamRefIds: [],
        dependentRefIds: ['ref-p06-corredor-esquerdo', 'ref-p06-corredor-direito'],
        dependentSceneIds: [],
        status: 'revision_required',
        visuallyApprovedByHuman: false,
        lockedByHuman: false,
        currentVersion: 1,
        currentLocalPath: 'C:\\out\\teatro_v1.jpg',
        currentRelativePath: '04_Referencias/generated/teatro_v1.jpg',
        currentSha256: 'sha-teatro-v1',
        currentFileSize: 1000,
        currentMimeType: 'image/jpeg',
        flowImageMetaId: 'img-1',
        lastModelUsed: 'Nano Banana Pro',
        plannedModel: 'Nano Banana Pro',
        externalJobId: 'job-v1',
        sourceOrigins: [],
        versionHistory: [
          {
            version: 1,
            localPath: 'C:\\out\\teatro_v1.jpg',
            relativePath: '04_Referencias/generated/teatro_v1.jpg',
            sha256: 'sha-teatro-v1',
            fileSize: 1000,
            mimeType: 'image/jpeg',
            flowImageMetaId: 'img-1',
            externalJobId: 'job-v1',
            flowProjectId: 'fp-1',
            modelUsed: 'Nano Banana Pro',
            promptUsed: 'v1 prompt',
            creditsUsed: 0,
            sourceOrigins: [],
            generatedAt: now,
          },
        ],
        staleUpstream: false,
        staleNotices: [],
        updatedAt: now,
      },
      'ref-p06-daniel-look': {
        refId: 'ref-p06-daniel-look',
        bracketTag: '[DANIEL_LOOK]',
        label: 'Daniel Look',
        chainKind: 'singer_chain',
        nodeKind: 'singer_wardrobe',
        roleCategory: 'singer_look',
        referenceTier: 'indispensable_initial',
        entityKey: 'person:daniel',
        upstreamRefIds: ['perm-cantor-daniel_de_jesus'],
        dependentRefIds: ['ref-p06-daniel-angles'],
        dependentSceneIds: [],
        status: 'revision_required',
        visuallyApprovedByHuman: false,
        lockedByHuman: false,
        currentVersion: 1,
        currentLocalPath: 'C:\\out\\daniel_v1.jpg',
        currentRelativePath: '04_Referencias/generated/daniel_v1.jpg',
        currentSha256: 'sha-daniel-v1',
        currentFileSize: 1000,
        currentMimeType: 'image/jpeg',
        flowImageMetaId: 'img-2',
        lastModelUsed: 'Nano Banana Pro',
        plannedModel: 'Nano Banana Pro',
        externalJobId: 'job-v2',
        sourceOrigins: [],
        versionHistory: [
          {
            version: 1,
            localPath: 'C:\\out\\daniel_v1.jpg',
            relativePath: '04_Referencias/generated/daniel_v1.jpg',
            sha256: 'sha-daniel-v1',
            fileSize: 1000,
            mimeType: 'image/jpeg',
            flowImageMetaId: 'img-2',
            externalJobId: 'job-v2',
            flowProjectId: 'fp-1',
            modelUsed: 'Nano Banana Pro',
            promptUsed: 'v1 daniel prompt',
            creditsUsed: 0,
            sourceOrigins: [],
            generatedAt: now,
          },
        ],
        staleUpstream: false,
        staleNotices: [],
        updatedAt: now,
      },
      'ref-p06-caio-look': {
        refId: 'ref-p06-caio-look',
        bracketTag: '[CAIO_LOOK]',
        label: 'Caio Look',
        chainKind: 'band_chain',
        nodeKind: 'musician_wardrobe',
        roleCategory: 'band_member_look',
        referenceTier: 'indispensable_initial',
        entityKey: 'person:member:caio',
        upstreamRefIds: ['perm-musico-caio_moreira', 'perm-banda-sheet'],
        dependentRefIds: [],
        dependentSceneIds: [],
        status: 'revision_required',
        visuallyApprovedByHuman: false,
        lockedByHuman: false,
        currentVersion: 1,
        currentLocalPath: 'C:\\out\\caio_v1.jpg',
        currentRelativePath: '04_Referencias/generated/caio_v1.jpg',
        currentSha256: 'sha-caio-v1',
        currentFileSize: 1000,
        currentMimeType: 'image/jpeg',
        flowImageMetaId: 'img-3',
        lastModelUsed: 'Nano Banana Pro',
        plannedModel: 'Nano Banana Pro',
        externalJobId: 'job-v3',
        sourceOrigins: [],
        versionHistory: [
          {
            version: 1,
            localPath: 'C:\\out\\caio_v1.jpg',
            relativePath: '04_Referencias/generated/caio_v1.jpg',
            sha256: 'sha-caio-v1',
            fileSize: 1000,
            mimeType: 'image/jpeg',
            flowImageMetaId: 'img-3',
            externalJobId: 'job-v3',
            flowProjectId: 'fp-1',
            modelUsed: 'Nano Banana Pro',
            promptUsed: 'v1 caio prompt',
            creditsUsed: 0,
            sourceOrigins: [],
            generatedAt: now,
          },
        ],
        staleUpstream: false,
        staleNotices: [],
        updatedAt: now,
      },
      'ref-p06-corredor-esquerdo': {
        refId: 'ref-p06-corredor-esquerdo',
        bracketTag: '[CORREDOR_ESQ]',
        label: 'Corredor esquerdo',
        chainKind: 'architecture_chain',
        nodeKind: 'complementary_architecture',
        roleCategory: 'scenario_perspective',
        referenceTier: 'indispensable_initial',
        entityKey: 'architecture:proj-1:corredor-esq',
        upstreamRefIds: ['ref-p06-teatro-frontal'],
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
        plannedModel: 'Nano Banana Pro',
        externalJobId: null,
        sourceOrigins: [],
        versionHistory: [],
        staleUpstream: false,
        staleNotices: [],
        updatedAt: now,
      },
      'ref-p06-corredor-direito': {
        refId: 'ref-p06-corredor-direito',
        bracketTag: '[CORREDOR_DIR]',
        label: 'Corredor direito',
        chainKind: 'architecture_chain',
        nodeKind: 'complementary_architecture',
        roleCategory: 'scenario_perspective',
        referenceTier: 'indispensable_initial',
        entityKey: 'architecture:proj-1:corredor-dir',
        upstreamRefIds: ['ref-p06-teatro-frontal'],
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
        plannedModel: 'Nano Banana Pro',
        externalJobId: null,
        sourceOrigins: [],
        versionHistory: [],
        staleUpstream: false,
        staleNotices: [],
        updatedAt: now,
      },
      'ref-p06-daniel-angles': {
        refId: 'ref-p06-daniel-angles',
        bracketTag: '[DANIEL_ANGULOS]',
        label: 'Prancha multiângulo Daniel',
        chainKind: 'singer_chain',
        nodeKind: 'singer_character_sheet',
        roleCategory: 'singer_sheet',
        referenceTier: 'indispensable_initial',
        entityKey: 'person:daniel',
        upstreamRefIds: ['perm-cantor-daniel_de_jesus', 'ref-p06-daniel-look'],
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
        plannedModel: 'Nano Banana Pro',
        externalJobId: null,
        sourceOrigins: [],
        versionHistory: [],
        staleUpstream: false,
        staleNotices: [],
        updatedAt: now,
      },
    },
  }
}

describe('P06 Round 2 — Nano Banana 2.1 routing, Caio ingredients, Stage Master DAG, and QC taxonomy', () => {
  afterEach(() => {
    try {
      pilotFlushFn?.()
    } catch {
      // ignore
    }
    try {
      pilotActiveDb?.close()
    } catch {
      // ignore
    }
    pilotActiveDb = null
    pilotFlushFn = null
    pilotUserDataRoot = null
  })

  it('1. resolves Nano Banana 2.1 strictly with zero fallback and blocks if unavailable, paid, or unknown cost', () => {
    const liveModels = [
      { id: 'Nano Banana Pro', label: 'Nano Banana Pro', supportsImage: true, credits: 0, aspectRatios: ['16:9'] },
      { id: 'Nano Banana 2.1', label: 'Nano Banana 2.1', supportsImage: true, credits: 0, aspectRatios: ['16:9'] },
      { id: 'Nano Banana 2 Lite', label: 'Nano Banana 2 Lite', supportsImage: true, credits: 0, aspectRatios: ['16:9'] },
    ]
    const okRes = resolveStrictRequestedImageModel('Nano Banana 2.1', liveModels, {
      requireConfirmedCost: true,
      expectedFreeOnly: true,
    })
    expect(okRes.ok).toBe(true)
    if (okRes.ok) {
      expect(okRes.model.id).toBe('Nano Banana 2.1')
      expect(okRes.quotedCredits).toBe(0)
      expect(okRes.pricingStatus).toBe('confirmed_free')
    }

    // Nunca faz fallback para Nano Banana Pro ou Nano Banana 2 Lite!
    const missingRes = resolveStrictRequestedImageModel(
      'Nano Banana 2.1',
      liveModels.filter((m) => m.id !== 'Nano Banana 2.1'),
      { requireConfirmedCost: true, expectedFreeOnly: true },
    )
    expect(missingRes.ok).toBe(false)
    if (!missingRes.ok) {
      expect(missingRes.code).toBe('FREE_MODALITY_UNAVAILABLE')
    }

    // Bloqueia se passar a cobrar créditos!
    const paidRes = resolveStrictRequestedImageModel(
      'Nano Banana 2.1',
      [{ id: 'Nano Banana 2.1', label: 'Nano Banana 2.1', supportsImage: true, credits: 5, aspectRatios: ['16:9'] }],
      { requireConfirmedCost: true, expectedFreeOnly: true },
    )
    expect(paidRes.ok).toBe(false)
    if (!paidRes.ok) {
      expect(paidRes.code).toBe('FREE_MODALITY_BECAME_PAID')
    }

    // Bloqueia se o custo for desconhecido (null) quando requireConfirmedCost=true!
    const unknownRes = resolveStrictRequestedImageModel(
      'Nano Banana 2.1',
      [{ id: 'Nano Banana 2.1', label: 'Nano Banana 2.1', supportsImage: true, credits: null, aspectRatios: ['16:9'] }],
      { requireConfirmedCost: true, expectedFreeOnly: true },
    )
    expect(unknownRes.ok).toBe(false)
    if (!unknownRes.ok) {
      expect(unknownRes.code).toBe('PROVIDER_COST_NOT_IDENTIFIED')
    }
  })

  it('2. BUG-P06-INGREDIENTS-01: ref-p06-caio-look selects BOTH Caio CharacterSheet and BandSheet without silent drop', () => {
    const graph = makeMinimalP06Graph()
    const profile = {
      id: 'art-1',
      channelId: 'ch-1',
      stageName: 'Daniel de Jesus',
      characterSheetPath: 'C:\\refs\\daniel-sheet.jpg',
      bandConsolidatedSheetPath: 'C:\\refs\\band-sheet.png',
      bandMembers: [
        {
          id: 'bm-caio',
          name: 'Caio Moreira',
          musicalRole: 'Violeiro 1',
          instrument: 'Violão acústico sunburst',
          officialInstrument: 'Violão acústico sunburst',
          characterSheetPath: 'C:\\refs\\caio.png',
        },
      ],
    } as never

    const sel = selectFlowIngredientsWithHierarchy({
      targetKind: 'reference_image',
      targetRefId: 'ref-p06-caio-look',
      targetNodeKind: 'musician_wardrobe',
      graph,
      artistProfile: profile,
      rawUpstreamSources: [
        {
          sourceRefId: 'perm-musico-caio_moreira',
          sourceNodeKind: 'permanent_band_identity',
          localPath: 'C:\\refs\\caio.png',
          sha256: 'sha-caio',
          version: 1,
          uploadRightsConsented: true,
        },
        {
          sourceRefId: 'perm-banda-sheet',
          sourceNodeKind: 'permanent_band_identity',
          localPath: 'C:\\refs\\band-sheet.png',
          sha256: 'sha-band',
          version: 1,
          uploadRightsConsented: true,
        },
      ],
      maxIngredients: 10,
      fileExistsFn: () => true,
    })

    expect(sel.selected.map((s) => s.refId)).toEqual(['perm-musico-caio_moreira', 'perm-banda-sheet'])
    expect(sel.selected[0]!.ingredientType).toBe('musician_character_sheet')
    expect(sel.selected[1]!.ingredientType).toBe('band_sheet_consolidated')
    expect(sel.deferredByLimit).toHaveLength(0)
  })

  it('3. preserves v1 Nano Banana Pro provenance when updating plannedModel to Nano Banana 2.1 and recording v2', () => {
    const graph = makeMinimalP06Graph()
    const { nextGraph: plannedUpdated } = updatePlannedImageModelInGraph(graph, {
      imageModel: 'Nano Banana 2.1',
      estimatedCreditsPerImage: 0,
    })
    expect(plannedUpdated.nodes['ref-p06-teatro-frontal']!.plannedModel).toBe('Nano Banana 2.1')
    expect(plannedUpdated.nodes['ref-p06-teatro-frontal']!.lastModelUsed).toBe('Nano Banana Pro')
    expect(plannedUpdated.nodes['ref-p06-teatro-frontal']!.versionHistory[0]!.modelUsed).toBe('Nano Banana Pro')

    const { nextGraph: withV2, updatedNode } = recordGeneratedReferenceInGraph(plannedUpdated, {
      refId: 'ref-p06-teatro-frontal',
      localPath: 'C:\\out\\teatro_v2.jpg',
      relativePath: '04_Referencias/generated/teatro_v2.jpg',
      sha256: 'sha-teatro-v2',
      fileSize: 2048,
      mimeType: 'image/jpeg',
      flowImageMetaId: 'img-v2',
      externalJobId: 'job-nb21',
      flowProjectId: 'fp-1',
      modelUsed: 'Nano Banana 2.1',
      promptUsed: 'v2 prompt',
      creditsUsed: 0,
      sourceOrigins: [],
    })
    expect(updatedNode.currentVersion).toBe(2)
    expect(updatedNode.lastModelUsed).toBe('Nano Banana 2.1')
    expect(updatedNode.versionHistory).toHaveLength(2)
    expect(updatedNode.versionHistory[0]!.modelUsed).toBe('Nano Banana Pro')
    expect(updatedNode.versionHistory[1]!.modelUsed).toBe('Nano Banana 2.1')
    expect(updatedNode.visuallyApprovedByHuman).toBe(false)
    expect(withV2.nodes['ref-p06-teatro-frontal']!.status).toBe('generated_pending_human_review')
  })

  it('4. registers ref-p06-palco-completo (Stage Master) in Tier B, validates DAG with perspectives, and enforces upstream approval gate', () => {
    const graph = makeMinimalP06Graph()
    const { nextGraph, added } = upsertStageMasterCompositionNodeInGraph(graph, {
      refId: 'ref-p06-palco-completo',
      bracketTag: '[PALCO_COMPLETO]',
      label: 'Palco Completo — Daniel de Jesus e Banda Oficial',
      entityKey: 'stage_master:proj-1:palco-completo',
      upstreamRefIds: [
        'perm-cantor-daniel_de_jesus',
        'perm-banda-sheet',
        'ref-p06-teatro-frontal',
        'ref-p06-daniel-look',
        'ref-p06-caio-look',
        'perm-musico-rodrigo_lima',
        'perm-musico-felipe_rocha',
        'perm-musico-lucas_ribeiro',
        'perm-musico-marcelo_alves',
      ],
      perspectiveDependentRefIds: ['ref-p06-corredor-esquerdo', 'ref-p06-corredor-direito'],
      plannedPrompt: 'Stage master live concert prompt',
      plannedPromptPtSummary: 'Palco completo unificado',
      continuityRules: ['Preservar mapa espacial da Bíblia Visual'],
      plannedModel: 'Nano Banana 2.1',
      estimatedCredits: 0,
      justification: 'Matriz espacial definitiva de Daniel + 5 músicos no teatro aprovado.',
      linkedPerformanceIds: ['PERF-01', 'PERF-05'],
    })

    expect(added).toBe(true)
    expect(nextGraph.nodes['ref-p06-palco-completo']!.referenceTier).toBe('indispensable_initial')
    expect(nextGraph.nodes['ref-p06-corredor-esquerdo']!.upstreamRefIds).toContain('ref-p06-palco-completo')
    expect(nextGraph.nodes['ref-p06-corredor-direito']!.upstreamRefIds).toContain('ref-p06-palco-completo')

    const validation = validateVisualDependencyGraph(nextGraph)
    expect(validation.valid).toBe(true)
    expect(validation.issues).toEqual([])

    // Bloqueia Stage Master e Onda 2 enquanto Wave 1 estiver em revision_required ou sem aprovação humana!
    const stageReadinessRev = checkReferenceGenerationReadiness(
      nextGraph,
      'ref-p06-palco-completo',
      () => true,
      { requireApprovedUpstreams: true },
    )
    expect(stageReadinessRev.ready).toBe(false)
    expect(['UPSTREAM_NOT_GENERATED', 'UPSTREAM_NOT_APPROVED']).toContain(stageReadinessRev.errorCode)
    expect(stageReadinessRev.missingUpstreamRefIds).toEqual(
      expect.arrayContaining(['ref-p06-teatro-frontal', 'ref-p06-daniel-look', 'ref-p06-caio-look']),
    )

    // Mesmo quando Wave 1 está em generated_pending_human_review, segue bloqueado com UPSTREAM_NOT_APPROVED!
    const pendingHumanGraph: VisualDependencyGraphState = {
      ...nextGraph,
      nodes: {
        ...nextGraph.nodes,
        'ref-p06-teatro-frontal': {
          ...nextGraph.nodes['ref-p06-teatro-frontal']!,
          status: 'generated_pending_human_review',
        },
        'ref-p06-daniel-look': {
          ...nextGraph.nodes['ref-p06-daniel-look']!,
          status: 'generated_pending_human_review',
        },
        'ref-p06-caio-look': {
          ...nextGraph.nodes['ref-p06-caio-look']!,
          status: 'generated_pending_human_review',
        },
      },
    }
    const stageReadinessPending = checkReferenceGenerationReadiness(
      pendingHumanGraph,
      'ref-p06-palco-completo',
      () => true,
      { requireApprovedUpstreams: true },
    )
    expect(stageReadinessPending.ready).toBe(false)
    expect(stageReadinessPending.errorCode).toBe('UPSTREAM_NOT_APPROVED')

    const leftReadiness = checkReferenceGenerationReadiness(
      nextGraph,
      'ref-p06-corredor-esquerdo',
      () => true,
      { requireApprovedUpstreams: true },
    )
    expect(leftReadiness.ready).toBe(false)
  })

  it('5. adapts QC rubric by reference purpose (single-look no-duplication vs authorized multi-angle CharacterSheet vs stage wide)', () => {
    const graph = makeMinimalP06Graph()
    const danielLookRubric = buildPurposeAdaptedReferenceQcRubric(graph.nodes['ref-p06-daniel-look']!)
    const danielAnglesRubric = buildPurposeAdaptedReferenceQcRubric(graph.nodes['ref-p06-daniel-angles']!)
    const teatroRubric = buildPurposeAdaptedReferenceQcRubric(graph.nodes['ref-p06-teatro-frontal']!)

    expect(danielLookRubric.purposeProfile).toBe('individual_singer_look_single_frame')
    expect(danielLookRubric.instructions).toContain('ZERO duplicação')
    expect(danielLookRubric.instructions).toContain('occluded')

    expect(danielAnglesRubric.purposeProfile).toBe('authorized_multi_angle_character_sheet')
    expect(danielAnglesRubric.instructions).toContain('EXCEÇÃO INTENCIONAL')

    expect(teatroRubric.purposeProfile).toBe('primary_architecture_empty_stage')
    expect(teatroRubric.instructions).toContain('PALCO SEM MÚSICOS')
  })

  it('6. Smart QC 6-tier defect audit separates aesthetic caveats (teatro v2) from critical identity defects (caio v2) and blocks masking', () => {
    const graph = makeMinimalP06Graph()

    // Caso A: Teatro frontal v2 — arquitetura íntegra, apenas guarda-corpos dourados e câmera elevada (ressalva estética!)
    const teatroV2Report: ReferenceVisualQcReport = {
      inspectedAt: '2026-12-07T13:52:00.000Z',
      inspectedVersion: 1,
      inspectedSha256: 'sha-teatro-v1',
      decision: 'rejected',
      overallScore: 72,
      summary: 'Arquitetura correta; guarda-corpos dourados e câmera no 1º balcão.',
      rejectionReasons: ['Acabamento dos guarda-corpos dourado.'],
      purposeProfile: 'primary_architecture_empty_stage',
      inspectedBy: 'codex_multimodal_qc',
      attemptNumber: 1,
      featureObservations: [
        {
          feature: 'Acabamento dos guarda-corpos',
          status: 'incorrect',
          severity: 'blocking',
          notes: 'Guarda-corpos em metal dourado claro em vez de metal escurecido.',
        },
        {
          feature: 'Boca de cena, lábio e piso',
          status: 'verified_match',
          severity: 'info',
          notes: 'Lábio reto, reboco cinza quente e piso escuro.',
        },
      ],
      checkedCriteria: [
        {
          category: 'scenario_architecture',
          applicable: true,
          passed: false,
          observationStatus: 'incorrect',
          notes: 'Guarda-corpos dourados e câmera no 1º balcão.',
        },
        {
          category: 'artifacts_and_unwanted_characters',
          applicable: true,
          passed: true,
          observationStatus: 'verified_match',
          notes: 'Palco vazio sem músicos inventados.',
        },
      ],
    }
    const teatroAudit = inspectReferenceCriticalDefects(teatroV2Report)
    expect(teatroAudit.hasCriticalDefects).toBe(false)
    expect(teatroAudit.canApproveWithAestheticCaveats).toBe(true)

    const graphWithTeatroQc = recordVisualQcEvaluationInGraph(graph, {
      refId: 'ref-p06-teatro-frontal',
      report: teatroV2Report,
      applyAutonomousApproval: false,
    }).nextGraph

    // Aprovação com ressalvas estéticas PERMITIDA para divergência estética sem defeito crítico!
    const approvedTeatro = approveAndLockReferenceInGraph(graphWithTeatroQc, {
      refId: 'ref-p06-teatro-frontal',
      humanAuthorizationNote: 'Aprovo arquitetura v2 com ressalva estética dos guarda-corpos dourados.',
      diskSha256: 'sha-teatro-v1',
      approvalMode: 'approved_with_aesthetic_caveats',
      visualBibleSyncedVersion: 2,
    })
    expect(approvedTeatro.updatedNode.status).toBe('approved')
    expect(approvedTeatro.updatedNode.humanApprovalMode).toBe('approved_with_aesthetic_caveats')
    expect(approvedTeatro.updatedNode.authoritativeVisualTruth).toBe(true)
    expect(approvedTeatro.updatedNode.visualBibleSyncedVersion).toBe(2)

    // Caso B: Caio look v2 — tatuagem incorreta no antebraço direito exposto (defeito crítico de identidade!)
    const caioV2Report: ReferenceVisualQcReport = {
      inspectedAt: '2026-12-07T13:56:00.000Z',
      inspectedVersion: 1,
      inspectedSha256: 'sha-caio-v1',
      decision: 'rejected',
      overallScore: 78,
      summary: 'Tatuagem visível no antebraço direito diverge da ficha oficial.',
      rejectionReasons: ['Tatuagem do antebraço direito incorreta.'],
      purposeProfile: 'individual_musician_look_single_frame',
      inspectedBy: 'codex_multimodal_qc',
      attemptNumber: 1,
      featureObservations: [
        {
          feature: 'Tatuagem do antebraço direito',
          status: 'incorrect',
          severity: 'blocking',
          defectClass: 'critical_identity_defect',
          notes: 'Desenho diverge de montanhas + rosa-dos-ventos + pinheiros.',
        },
      ],
      checkedCriteria: [
        {
          category: 'tattoos_and_anatomy',
          applicable: true,
          passed: false,
          observationStatus: 'incorrect',
          notes: 'Desenho divergente no antebraço direito.',
        },
      ],
    }
    const caioAudit = inspectReferenceCriticalDefects(caioV2Report)
    expect(caioAudit.hasCriticalDefects).toBe(true)
    expect(caioAudit.canApproveWithAestheticCaveats).toBe(false)

    const graphWithCaioQc = recordVisualQcEvaluationInGraph(graph, {
      refId: 'ref-p06-caio-look',
      report: caioV2Report,
      applyAutonomousApproval: false,
    }).nextGraph

    // Guardrail obrigatório: ressalvas estéticas NUNCA podem mascarar defeito crítico!
    expect(() =>
      approveAndLockReferenceInGraph(graphWithCaioQc, {
        refId: 'ref-p06-caio-look',
        humanAuthorizationNote: 'Tentativa de mascarar defeito crítico com ressalva estética.',
        diskSha256: 'sha-caio-v1',
        approvalMode: 'approved_with_aesthetic_caveats',
      }),
    ).toThrow(/CRITICAL_DEFECTS_CANNOT_BE_MASKED_AS_AESTHETIC_CAVEAT/)

    // Aprovação padrão SEM override explícito também segue bloqueada em revision_required
    expect(() =>
      approveAndLockReferenceInGraph(graphWithCaioQc, {
        refId: 'ref-p06-caio-look',
        humanAuthorizationNote: 'Aprovação sem override explícito.',
        diskSha256: 'sha-caio-v1',
        approvalMode: 'approved',
      }),
    ).toThrow(/REFERENCE_STALE_OR_REVISION_REQUIRED/)

    // Decisão humana soberana explícita (approvalMode='approved' + allowRevisionOverride=true + justificativa >= 10 chars)
    const humanOverrideCaio = approveAndLockReferenceInGraph(graphWithCaioQc, {
      refId: 'ref-p06-caio-look',
      humanAuthorizationNote:
        'Inspeção humana direta da v3: montanhas, rosa-dos-ventos e pinheiros fiéis na escala do plano.',
      diskSha256: 'sha-caio-v1',
      approvalMode: 'approved',
      allowRevisionOverride: true,
    })
    expect(humanOverrideCaio.updatedNode.status).toBe('approved')
    expect(humanOverrideCaio.updatedNode.visuallyApprovedByHuman).toBe(true)
    expect(humanOverrideCaio.updatedNode.lockedByHuman).toBe(true)
    expect(humanOverrideCaio.updatedNode.humanApprovalMode).toBe('approved')
  })

  it('7. restoreReferenceVersionInGraph recovers v1 non-destructively while keeping v2 in history and resetting locks', () => {
    const graph = makeMinimalP06Graph()
    const { nextGraph: withV2 } = recordGeneratedReferenceInGraph(graph, {
      refId: 'ref-p06-daniel-look',
      localPath: 'C:\\out\\daniel_v2.jpg',
      relativePath: '04_Referencias/generated/daniel_v2.jpg',
      sha256: 'sha-daniel-v2',
      fileSize: 2048,
      mimeType: 'image/jpeg',
      flowImageMetaId: 'img-v2',
      externalJobId: 'job-nb21',
      flowProjectId: 'fp-1',
      modelUsed: 'Nano Banana 2.1',
      promptUsed: 'v2 prompt',
      creditsUsed: 0,
      sourceOrigins: [],
    })

    const restored = restoreReferenceVersionInGraph(withV2, {
      refId: 'ref-p06-daniel-look',
      targetVersion: 1,
      diskSha256: 'sha-daniel-v1',
      reason: 'Recuperar v1 para comparação humana.',
    })
    expect(restored.updatedNode.currentVersion).toBe(1)
    expect(restored.updatedNode.lastModelUsed).toBe('Nano Banana Pro')
    expect(restored.updatedNode.versionHistory).toHaveLength(2)
    expect(restored.updatedNode.visuallyApprovedByHuman).toBe(false)
    expect(restored.updatedNode.lockedByHuman).toBe(false)
    expect(restored.updatedNode.status).toBe('generated_pending_human_review')
  })

  it('8. localized edit of musician_wardrobe excludes collective BandSheet and selects strictly 2 ingredients (official CharacterSheet + edit base version)', () => {
    const graph = makeMinimalP06Graph()
    const profile = {
      id: 'art-1',
      channelId: 'ch-1',
      stageName: 'Daniel de Jesus',
      characterSheetPath: 'C:\\refs\\daniel-sheet.jpg',
      bandConsolidatedSheetPath: 'C:\\refs\\band-sheet.png',
      bandMembers: [
        {
          id: 'bm-caio',
          name: 'Caio Moreira',
          musicalRole: 'Violeiro 1',
          instrument: 'Violão acústico sunburst',
          officialInstrument: 'Violão acústico sunburst',
          characterSheetPath: 'C:\\refs\\caio.png',
        },
      ],
    } as never
    const caioV2Graph: VisualDependencyGraphState = {
      ...graph,
      nodes: {
        ...graph.nodes,
        'ref-p06-caio-look': {
          ...graph.nodes['ref-p06-caio-look']!,
          status: 'revision_required',
          currentVersion: 2,
          currentLocalPath: 'C:\\out\\ref-p06-caio-look_v2.jpg',
          currentSha256: 'sha-caio-v2',
        },
      },
    }
    const readiness = checkReferenceGenerationReadiness(
      caioV2Graph,
      'ref-p06-caio-look',
      () => true,
      { editExistingVersion: true, requireApprovedUpstreams: true },
    )
    expect(readiness.ready).toBe(true)

    const selection = selectFlowIngredientsWithHierarchy({
      targetKind: 'reference_image',
      targetRefId: 'ref-p06-caio-look',
      targetNodeKind: 'musician_wardrobe',
      graph: caioV2Graph,
      artistProfile: profile,
      rawUpstreamSources: readiness.requiredIngredientSources,
      editExistingVersion: true,
      promptText: 'Localized edit of Caio Moreira right forearm tattoo only.',
      fileExistsFn: () => true,
    })

    expect(selection.selected.map((s) => s.refId)).toEqual(['perm-musico-caio_moreira', 'ref-p06-caio-look'])
    expect(selection.selected.map((s) => s.ingredientType)).toEqual([
      'musician_character_sheet',
      'edit_base_version',
    ])
    expect(selection.warnings.some((w) => w.includes('perm-banda-sheet'))).toBe(true)
  })

  it.skipIf(process.env.ATLAS_RUN_P06_WAVE1_V2_NB21 !== '1')(
    'LIVE PILOT EXECUTION: switch pilot to Nano Banana 2.1, add Stage Master DAG node, generate Wave 1 v2 (3 jobs, 0 cr) + Codex QC and STOP at human gate',
    async () => {
      const pilotRoot = 'D:\\Projetos\\AtlasStudio-Lab-Pilot\\pilot-2026-12-06'
      const userDataDir = path.join(pilotRoot, 'user-data')
      const workspaceDir = path.join(pilotRoot, 'workspace')
      const evidenceDir = path.join(pilotRoot, 'evidence')
      const dbFile = path.join(userDataDir, 'atlas-studio.db')
      const backupFile = path.join(evidenceDir, 'atlas-studio-pre-p06-wave1-v2-nb21.db.bak')
      const evidencePath = path.join(evidenceDir, 'p06-wave1-v2-nb21-execution.json')

      fs.mkdirSync(evidenceDir, { recursive: true })
      if (!fs.existsSync(backupFile)) {
        fs.copyFileSync(dbFile, backupFile)
      }

      process.env.ATLAS_PILOT_ENVIRONMENT = 'dev_pilot'
      process.env.ATLAS_PILOT_ALLOW_FREE_FLOW_IMAGES = '1'
      process.env.ATLAS_DEV_DISABLE_FLOWPILOT_AUTOSTART = '1'
      process.env.ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS = '1'

      const tokenPath = path.join(process.env.APPDATA || '', 'FlowPilot', 'token')
      const token = fs.existsSync(tokenPath) ? fs.readFileSync(tokenPath, 'utf8').trim() : ''
      const authHeaders: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {}

      const healthLive = (await fetch('http://127.0.0.1:47820/health').then((r) => r.json())) as Record<
        string,
        unknown
      >
      const modelsLive = (await fetch('http://127.0.0.1:47820/models', { headers: authHeaders }).then((r) =>
        r.json(),
      )) as Array<Record<string, unknown>>
      const creditsLiveBefore = (await fetch('http://127.0.0.1:47820/credits', { headers: authHeaders }).then((r) =>
        r.json(),
      )) as Record<string, unknown>
      const configLive = (await fetch('http://127.0.0.1:47820/config', { headers: authHeaders }).then((r) =>
        r.json(),
      )) as Record<string, unknown>

      const nb21Live = modelsLive.find((m) => String(m.name ?? '') === 'Nano Banana 2.1')
      expect(nb21Live, 'Nano Banana 2.1 MUST be available live in FlowPilot').toBeTruthy()
      expect(nb21Live!.kind).toBe('image')
      expect(nb21Live!.credits, 'Nano Banana 2.1 MUST be strictly 0 credits').toBe(0)

      const actualDbMod = await vi.importActual<typeof import('../../db/database')>('../../db/database')
      const { aiStudioRepository } = await import('../../repositories/aiStudioRepository')
      const { projectRepository } = await import('../../repositories/projectRepository')
      const { FlowReferenceGenerationService } = await import('./FlowReferenceGenerationService')
      const { AntigravityReferenceVisualQcService } = await import('./ReferenceVisualQcService')
      const { AiStudioStructuredAiRouter } = await import('./AiStudioStructuredAiRouter')
      const { CodexService } = await import('../codex/CodexService')
      const { CodexRuntimeManager } = await import('../codex/CodexRuntimeManager')
      const { sharedFlowStageTimings } = await import('../flow/flowStageTimings')

      pilotUserDataRoot = userDataDir
      pilotFlushFn = () => actualDbMod.flushDatabasePersist()
      pilotActiveDb = await actualDbMod.initDatabase(workspaceDir)

      const runId = 'b94c31c7-4644-45c9-9343-06e90cc27883'
      const run = aiStudioRepository.getRun(runId)
      expect(run).toBeTruthy()
      const ownerUserId = run!.ownerUserId
      const projectId = run!.projectId
      const project = projectRepository.get(projectId)
      expect(project).toBeTruthy()
      const projectRootDir = project!.folderPath || path.join(workspaceDir, 'insumos-musica', 'Seu Filho Vai Voltar')

      const TARGET_MODEL = 'Nano Banana 2.1'

      // 1. Atualizar configuração persistida APENAS desta produção para Nano Banana 2.1
      aiStudioRepository.updateRunStatus(runId, {
        imageModel: TARGET_MODEL,
        productionConfig: {
          ...(run!.productionConfig ?? {}),
          referenceImageModel: TARGET_MODEL,
          sceneImageModel: TARGET_MODEL,
        },
      })

      // 2. Atualizar grafo: plannedModel -> Nano Banana 2.1 (preservando v1 Nano Banana Pro),
      //    incluir ref-p06-palco-completo (Stage Master) no Nível B, e atualizar prompts v2 da Onda 1.
      const graphRec0 = aiStudioRepository.getVisualDependencyGraph(runId, ownerUserId)!
      const { nextGraph: gPlanned } = updatePlannedImageModelInGraph(graphRec0.graph, {
        imageModel: TARGET_MODEL,
        estimatedCreditsPerImage: 0,
      })

      const stageMasterPrompt = [
        'Single undivided 35mm live concert photograph capturing the full stage of the approved enclosed horseshoe proscenium theater with Daniel de Jesus and all five official band musicians performing together on the exact same stage in front of a seated audience filling the stalls and both horseshoe balconies.',
        'Strict spatial positions across the dark matte timber stage in front of the three tall smoked oak vertical rear panels: Daniel de Jesus downstage slightly left of center at (-0.6, 1.6) wearing his open tobacco cold-wool overshirt with cuffs rolled twice, warm ivory shallow U-neck shirt with left neck cross unobstructed, graphite trousers, coffee Chelsea boots, holding his matte black wireless handheld microphone below his lower lip;',
        'Rodrigo Lima far stage left at (-5.7, 5.0) with electric sunburst Telecaster guitar, curly dark hair, mustache, dark olive-charcoal stage shirt and boots;',
        'Caio Moreira inner stage left seated on the low wooden stool at (-2.5, 4.1) wearing his dark olive linen-cotton shirt, mineral gray trousers, walnut boots, playing his official amber sunburst dreadnought acoustic guitar with tortoiseshell pickguard and gold tuners;',
        'Felipe Rocha centered upstage on the low drum riser at (0, 7.0) behind his dark wood acoustic drum kit with light drumheads and bronze cymbals;',
        'Lucas Ribeiro inner stage right seated on the low black road case at (+2.8, 4.5) wearing his brown wide-brim hat and dark charcoal overshirt playing his official black acoustic guitar;',
        'Marcelo Alves far stage right at (+5.8, 5.4) wearing his black cap and dark stage shirt playing his official black electric bass with light maple neck.',
        'One unified realistic wide concert photograph, zero split-screen, zero collage, zero invented extra musicians, natural warm stage lighting, clear air, no text or watermarks.',
      ].join(' ')

      const { nextGraph: gWithStageMaster } = upsertStageMasterCompositionNodeInGraph(gPlanned, {
        refId: 'ref-p06-palco-completo',
        bracketTag: '[PALCO_COMPLETO]',
        label: 'Stage Master Composition — Palco Completo (Daniel + 5 Músicos)',
        entityKey: `stage_master:${projectId}:palco-completo`,
        upstreamRefIds: [
          'perm-cantor-daniel_de_jesus',
          'perm-banda-sheet',
          'ref-p06-teatro-frontal',
          'ref-p06-daniel-look',
          'ref-p06-caio-look',
          'perm-musico-rodrigo_lima',
          'perm-musico-felipe_rocha',
          'perm-musico-lucas_ribeiro',
          'perm-musico-marcelo_alves',
        ],
        perspectiveDependentRefIds: ['ref-p06-corredor-esquerdo', 'ref-p06-corredor-direito'],
        plannedPrompt: stageMasterPrompt,
        plannedPromptPtSummary:
          'Fotografia única do palco completo com Daniel (-0,6, 1,6), Rodrigo (-5,7, 5,0), Caio (-2,5, 4,1), Felipe (0, 7,0), Lucas (+2,8, 4,5) e Marcelo (+5,8, 5,4) no teatro aprovado com plateia nos dois balcões.',
        continuityRules: [
          'Mapa espacial rígido: Daniel (-0,6, 1,6), Rodrigo (-5,7, 5,0), Caio (-2,5, 4,1), Felipe (0, 7,0), Lucas (+2,8, 4,5), Marcelo (+5,8, 5,4).',
          'Fotografia única de show ao vivo sem colagem, sem músicos genéricos e sem integrantes extras.',
          'Instrumentos oficiais, figurinos definitivos e arquitetura do teatro aprovada integralmente preservados.',
        ],
        plannedModel: TARGET_MODEL,
        estimatedCredits: 0,
        justification:
          'Matriz indispensável de continuidade coletiva e espacial que orienta perspectivas com artistas, first-frames P08 e B-rolls de palco.',
        linkedPerformanceIds: [
          'PERF-01',
          'PERF-02',
          'PERF-03',
          'PERF-04',
          'PERF-05',
          'PERF-05B',
          'PERF-06',
          'PERF-07',
          'PERF-08A',
          'PERF-08',
          'PERF-09',
          'PERF-10',
          'PERF-11',
          'PERF-12',
          'PERF-13',
        ],
        aspectRatio: '16:9',
      })

      const v2Prompts: Record<string, { prompt: string; summaryPt: string }> = {
        'ref-p06-teatro-frontal': {
          summaryPt:
            'Matriz arquitetônica frontal v2 corrigindo 2º balcão ocupado por plateia real, lábio de palco estritamente reto, moldura do proscênio em reboco mineral cinza quente e backline equilibrado nos dois flancos (palco vazio sem músicos).',
          prompt: [
            'Photograph a real enclosed horseshoe proscenium theater from the rear center of the stalls with a rectilinear 35mm wide lens and natural photographic realism.',
            'Show a sixteen meter rectangular proscenium opening framed cleanly in warm matte gray mineral plaster (NOT dark wood), a crisp completely straight horizontal wooden stage front lip (NOT curved), and dark matte timber floorboards extending into a deep empty stage.',
            'Keep the stage strictly empty of any performers or musicians—zero people on stage.',
            'At the rear wall of the stage, set exactly three tall vertical smoked oak acoustic panels with equal dark shadow gaps between them.',
            'Place stage equipment with balanced left-right symmetry: compact vintage guitar amplifier and pedalboard on outer stage left, a low wooden stool on inner stage left, a centered low drum riser aligned with the middle oak panel, a low matte black road case on inner stage right, and a compact bass amplifier on outer stage right (do NOT cluster all amplifiers on one side).',
            'In the auditorium, curved burgundy theater seating fills the main stalls AND BOTH the first AND second stacked horseshoe balconies are genuinely populated with a diverse, natural seated live audience across left, center, and right sections—NO empty upper balcony—with clear radial aisles.',
            'Warm reflected theater light grazes the wood panels and front rows, balanced natural exposure, crystal-clear air with zero haze or floating particles, unlettered surfaces, no stadium or church architecture.',
          ].join(' '),
        },
        'ref-p06-daniel-look': {
          summaryPt:
            'Referência individual de corpo inteiro v2 de Daniel de Jesus — estritamente UMA única pessoa em UMA única fotografia sem duplicação, figurino provisório P06 (tabaco/cru/grafite/botas café), cruz à esquerda anatômica do pescoço e "Faith" legível exclusivamente no antebraço direito.',
          prompt: [
            'Single undivided 16:9 full-length studio wardrobe photograph of EXACTLY ONE person standing alone in the center of the frame: Daniel de Jesus, referenced strictly from his supplied official CharacterSheet.',
            'CRITICAL COMPOSITION RULE: ONE single man, ONE single full-body standing figure from head to boots against a plain warm neutral gray photographic studio backdrop—strictly NO duplicate figures, NO side-by-side second portrait, NO split-screen, NO collage, NO contact sheet.',
            'Preserve his exact real facial structure, green-gray eyes, textured natural skin (not airbrushed), wavy shoulder-grazing brown hair, full trimmed beard, natural build, and apparent age without mirroring.',
            'Dress him in the production wardrobe: an open tobacco cold-wool overshirt with BOTH sleeves cleanly folded twice just below the elbows so both forearms are exposed, a warm ivory cotton shallow U-neck t-shirt keeping his anatomical LEFT neck cross tattoo completely unobstructed and visible, understated dark brown leather belt, straight graphite wool-twill trousers, and matte coffee leather Chelsea boots.',
            'Preserve exact tattoo laterality with zero mirroring: on his anatomical RIGHT forearm (holding the microphone), the cursive "Faith" lettering clearly legible above the dark cloud-and-cross tattoo; on his anatomical LEFT forearm, the dark cloud-and-cross tattoo WITHOUT the word Faith; small dark cross strictly on the anatomical LEFT side of his neck.',
            'In his right hand, he holds a matte black wireless handheld vocal microphone poised naturally below his lower lip, keeping his mouth, beard, and neck cross clear. Clean 35mm documentary studio light, natural shadows, clear air, zero text or captions.',
          ].join(' '),
        },
        'ref-p06-caio-look': {
          summaryPt:
            'Referência individual v2 de Caio Moreira (com CharacterSheet + BandSheet enviados como 2 ingredientes) corrigindo a tatuagem oficial do antebraço direito (montanhas, rosa-dos-ventos e pinheiros) e preservando violão sunburst oficial e condição PERF-04/ED-06.',
          prompt: [
            'Single undivided 16:9 studio wardrobe and instrument fitting photograph of EXACTLY ONE person: isolate ONLY guitarist Caio Moreira from the supplied official Caio CharacterSheet and BandSheet (strictly NO other band members in the frame, NO collage, NO split-screen).',
            'Preserve his exact official face, swept highlighted light-brown hair, short beard, apparent age, and relaxed closed mouth against a warm neutral gray photographic studio backdrop.',
            'Dress him in his production wardrobe: a dark olive linen-cotton button shirt with BOTH sleeves neatly rolled twice below the elbows, straight mineral gray trousers, and matte walnut leather ankle boots, seated naturally on a low matte wooden stool matching his BandSheet scale.',
            'CRITICAL TATTOO ACCURACY (ZERO MIRRORING): on his anatomical RIGHT (strumming) forearm clearly visible in front of the guitar body, faithfully reproduce the exact black-and-gray tattoo from his official CharacterSheet—sharp mountain peaks above a detailed compass rose and pine trees—with a thin dark multi-wrap leather wrist bracelet; on his anatomical LEFT (fretting) forearm, maintain the lion head above a wooden cross and pine trees wherever visible in the angle.',
            'He holds and plays his official dreadnought amber sunburst six-string steel acoustic guitar with mottled tortoiseshell pickguard, pale body binding, dark headstock with six gold tuners, and ornate tooled brown leather strap, right hand positioned naturally over the soundhole and left fingertips on the fretboard.',
            'Authentic 35mm natural studio photography, unretouched realistic skin texture, clear air, zero captions or watermarks.',
          ].join(' '),
        },
      }

      const gReadyForV2: VisualDependencyGraphState = {
        ...gWithStageMaster,
        nodes: { ...gWithStageMaster.nodes },
        updatedAt: new Date().toISOString(),
      }
      for (const [refId, patch] of Object.entries(v2Prompts)) {
        const cur = gReadyForV2.nodes[refId]!
        gReadyForV2.nodes[refId] = {
          ...cur,
          plannedPrompt: patch.prompt,
          plannedPromptPtSummary: patch.summaryPt,
          plannedModel: TARGET_MODEL,
          estimatedCredits: 0,
          updatedAt: new Date().toISOString(),
        }
      }

      const graphValidation = validateVisualDependencyGraph(gReadyForV2)
      expect(graphValidation.valid, JSON.stringify(graphValidation.issues)).toBe(true)

      aiStudioRepository.saveVisualDependencyGraph({
        ownerUserId,
        projectId,
        runId,
        graph: gReadyForV2,
        flowProjectId: graphRec0.flowProjectId,
        flowProjectTitle: graphRec0.flowProjectTitle,
      })
      actualDbMod.flushDatabasePersist()

      const graphDiskPath = path.join(projectRootDir, '04_Referencias', 'DEPENDENCY_GRAPH_STATE.json')
      fs.writeFileSync(
        graphDiskPath,
        JSON.stringify(
          {
            projectId,
            runId,
            flowProjectId: graphRec0.flowProjectId,
            flowProjectTitle: graphRec0.flowProjectTitle,
            savedAt: new Date().toISOString(),
            graph: gReadyForV2,
          },
          null,
          2,
        ),
        'utf8',
      )

      const { FlowPilotHttpProvider } = await import('../flow/video/FlowPilotHttpProvider')

      const visualBible = aiStudioRepository.getLatestVisualBible(runId)
      const artistProfile = project!.channelId
        ? aiStudioRepository.getArtistProfileByChannel(project!.channelId, ownerUserId)
        : null
      expect(visualBible?.p06Dossier).toBeTruthy()
      expect(artistProfile).toBeTruthy()

      const officialSheetPath = artistProfile!.permanentCharacterSheetPath!
      const officialSheetSha = sha256File(officialSheetPath)
      const permId = visualBible!.p06Dossier!.singerIdentity.permanentIdentity
      const traitsCacheDir = path.join(userDataDir, 'ai-studio-cache', 'singer-identity')
      fs.mkdirSync(traitsCacheDir, { recursive: true })
      const seededTraits = {
        sheetSha256: officialSheetSha,
        faceSummary: permId.facialStructure,
        hair: permId.hair,
        beard: permId.beard,
        eyes: permId.eyes,
        neckTattoo: {
          description: 'Cruz preta simples e estreita com haste inferior alongada',
          anatomicalSide: 'left' as const,
        },
        armTattoos: [
          'Antebraço interno DIREITO: nuvens, feixes, cruz em negativo distal e palavra cursiva "Faith" no trecho proximal (EXCLUSIVA no braço direito)',
          'Antebraço interno ESQUERDO: nuvens, feixes diagonais e cruz em negativo distal (sem "Faith")',
        ],
        extractedAt: visualBible!.p06Dossier!.provenance.executedAt,
        extractedBy: 'codex_p06_real_vision',
      }
      fs.writeFileSync(path.join(traitsCacheDir, `${officialSheetSha}.json`), JSON.stringify(seededTraits, null, 2))

      const codexService = new CodexService({
        workspaceRoot: projectRootDir,
        getWindow: () => null,
        runtimeManager: new CodexRuntimeManager({ getWindow: () => null }),
      })
      await codexService.healthCheck()
      const aiRouter = new AiStudioStructuredAiRouter({ codexService })
      const qcService = new AntigravityReferenceVisualQcService(
        undefined,
        { getTraits: async () => seededTraits },
        aiRouter,
      )

      const liveProvider = new FlowPilotHttpProvider(() => ({
        httpUrl: 'http://127.0.0.1:47820',
        authToken: token,
        timeoutMs: 60_000,
      }))
      const genService = new FlowReferenceGenerationService({
        provider: liveProvider,
        singerIdentityTraits: { getTraits: async () => seededTraits },
        pollIntervalMs: 3_000,
        maxPollTimeoutMs: 0,
        verifyDomSelectorsOnStart: false,
      })

      const approval = aiStudioRepository.ensureRunExecutionLedgerAnchor({
        ownerUserId,
        projectId,
        runId,
      })

      const evidence: Record<string, unknown> = {
        startedAt: new Date().toISOString(),
        runId,
        projectId,
        targetModel: TARGET_MODEL,
        backupFile,
        livePreflight: {
          health: {
            ok: healthLive.ok,
            version: healthLive.version,
            hookVersion: (healthLive.atlasCompat as Record<string, unknown> | undefined)?.hookVersion ?? null,
            maxConcurrency:
              (healthLive.atlasConcurrency as Record<string, unknown> | undefined)?.maxConcurrency ?? null,
          },
          nanoBanana21Live: nb21Live,
          allLiveModels: modelsLive,
          creditsBefore: creditsLiveBefore,
          configLive,
        },
        stageMasterAdded: {
          refId: 'ref-p06-palco-completo',
          tier: gReadyForV2.nodes['ref-p06-palco-completo']!.referenceTier,
          upstreamRefIds: gReadyForV2.nodes['ref-p06-palco-completo']!.upstreamRefIds,
          dependentRefIds: gReadyForV2.nodes['ref-p06-palco-completo']!.dependentRefIds,
          dagValid: graphValidation.valid,
        },
        results: [] as Array<Record<string, unknown>>,
        heldDependentNodesCheck: {} as Record<string, unknown>,
      }

      const saveEvidence = () => {
        fs.writeFileSync(evidencePath, JSON.stringify(evidence, null, 2), 'utf8')
      }
      saveEvidence()

      const wave1Targets = ['ref-p06-teatro-frontal', 'ref-p06-daniel-look', 'ref-p06-caio-look']
      const resultsArr = evidence.results as Array<Record<string, unknown>>

      for (const refId of wave1Targets) {
        // Confirma gratuidade ao vivo ANTES de cada submissão!
        const liveModelsCheck = (await fetch('http://127.0.0.1:47820/models', { headers: authHeaders }).then((r) =>
          r.json(),
        )) as Array<Record<string, unknown>>
        const nb21Check = liveModelsCheck.find((m) => String(m.name ?? '') === TARGET_MODEL)
        expect(nb21Check && nb21Check.credits === 0, `Blocked before ${refId}: Nano Banana 2.1 not free`).toBe(true)

        const creditsPreJob = (await fetch('http://127.0.0.1:47820/credits', { headers: authHeaders }).then((r) =>
          r.json(),
        )) as Record<string, unknown>

        const currentGraphRec = aiStudioRepository.getVisualDependencyGraph(runId, ownerUserId)!
        const nodePre = currentGraphRec.graph.nodes[refId]!

        let genEnvelope: Record<string, unknown> | null = null
        let genDurationMs = 0

        if (nodePre.currentVersion < 2) {
          const genStart = Date.now()
          let env: Awaited<ReturnType<typeof genService.executeAuthorizedReferenceGeneration>> | null = null
          for (let preAttempt = 1; preAttempt <= 6; preAttempt += 1) {
            env = await genService.executeAuthorizedReferenceGeneration({
              requestId: `p06-w1-v2-nb21-${refId}-${Date.now()}-${preAttempt}`,
              ownerUserId,
              projectId,
              runId,
              approval,
              referenceId: refId,
              prompt: nodePre.plannedPrompt || '',
              variants: 1,
              aspectRatio: (nodePre.aspectRatio as '16:9' | '9:16' | '1:1') || '16:9',
              imageModel: TARGET_MODEL,
              flowProjectIdOverride: currentGraphRec.flowProjectId ?? undefined,
              flowNewProjectTitle: currentGraphRec.flowProjectTitle || 'Atlas DEV PILOTO — Seu Filho Vai Voltar',
              uploadRightsConsented: true,
              requireProviderQuotedCost: true,
              expectedFreeOnly: true,
              maxCreditsPerJob: 0,
              requireApprovedUpstreams: true,
              allowPilotQcAcceptedUpstreams: false,
              verifyDomSelectors: false,
              editExistingVersion: false,
              revisionReason: `Revisão v2 (${TARGET_MODEL}) corrigindo achados da inspeção visual v1.`,
            })
            // Apenas erros PRE-DISPATCH (sessão ocupada antes de POST /jobs, zero submissão) aguardam.
            const isPreDispatchBusy =
              env.status === 'retryable_error' &&
              (env.error?.code === 'FLOW_SESSION_BUSY' || env.error?.code === 'FLOW_PREFLIGHT_TIMEOUT')
            if (!isPreDispatchBusy || preAttempt === 6) break
            await new Promise((r) => setTimeout(r, 15_000))
          }
          genDurationMs = Date.now() - genStart
          genEnvelope = env as unknown as Record<string, unknown>
          actualDbMod.flushDatabasePersist()

          if (!env || env.status !== 'ok') {
            resultsArr.push({
              refId,
              generationStatus: env?.status ?? 'error',
              error: env?.error ?? null,
              data: env?.data ?? null,
              genDurationMs,
            })
            saveEvidence()
            throw new Error(`Wave 1 v2 generation failed for ${refId}: ${JSON.stringify(env?.error)}`)
          }
          expect(env.cost?.confirmedCredits ?? 0, `${refId} must consume strictly 0 credits`).toBe(0)
        }

        const graphBeforeQc = aiStudioRepository.getVisualDependencyGraph(runId, ownerUserId)!
        const nodeBeforeQc = graphBeforeQc.graph.nodes[refId]!
        const localImagePath = nodeBeforeQc.currentLocalPath!
        const imageSha256 = nodeBeforeQc.currentSha256 || sha256File(localImagePath)

        // Inspeção multimodal real do Codex gpt-6.2-sol com a nova taxonomia de 7 estados
        const qcStart = Date.now()
        const qcOutcome = await qcService.evaluateReferenceImage({
          projectRootDir,
          runId,
          node: nodeBeforeQc,
          graph: graphBeforeQc.graph,
          visualBible,
          artistProfile,
          generatedImagePath: localImagePath,
          generatedSha256: imageSha256,
          attemptNumber: nodeBeforeQc.currentVersion,
        })
        const qcDurationMs = Date.now() - qcStart
        const qcReport = qcOutcome.report

        // Preservar gate humano (applyAutonomousApproval: false => visuallyApprovedByHuman permanece false!)
        const applied = recordVisualQcEvaluationInGraph(graphBeforeQc.graph, {
          refId,
          report: qcReport,
          applyAutonomousApproval: false,
          correctedPrompt: null,
        })
        aiStudioRepository.saveVisualDependencyGraph({
          ownerUserId,
          projectId,
          runId,
          graph: applied.nextGraph,
          flowProjectId: graphBeforeQc.flowProjectId,
          flowProjectTitle: graphBeforeQc.flowProjectTitle,
        })
        actualDbMod.flushDatabasePersist()

        fs.writeFileSync(
          graphDiskPath,
          JSON.stringify(
            {
              projectId,
              runId,
              flowProjectId: graphBeforeQc.flowProjectId,
              flowProjectTitle: graphBeforeQc.flowProjectTitle,
              savedAt: new Date().toISOString(),
              graph: applied.nextGraph,
            },
            null,
            2,
          ),
          'utf8',
        )

        const creditsPostJob = (await fetch('http://127.0.0.1:47820/credits', { headers: authHeaders }).then((r) =>
          r.json(),
        )) as Record<string, unknown>

        const stageTiming =
          sharedFlowStageTimings
            .getSnapshot(30)
            .recent.filter((t) => t.runId === runId && t.targetKind === 'reference' && t.targetId === refId)
            .slice(-1)[0] ?? null

        const receiptPath = nodeBeforeQc.externalJobId
          ? path.join(process.env.LOCALAPPDATA || '', 'FlowPilot', 'jobs', `${nodeBeforeQc.externalJobId}.json`)
          : ''
        const flowPilotReceipt =
          receiptPath && fs.existsSync(receiptPath)
            ? (JSON.parse(fs.readFileSync(receiptPath, 'utf8')) as Record<string, unknown>)
            : null

        const audits = aiStudioRepository.listGenerationReferenceAudits({ runId, ownerUserId })
        const latestAudit = audits.find((a) => a.targetKind === 'reference_image' && a.targetRefOrSceneId === refId)

        resultsArr.push({
          refId,
          version: nodeBeforeQc.currentVersion,
          generationStatus: genEnvelope ? (genEnvelope.status as string) : 'reused_existing',
          genDurationMs,
          qcDurationMs,
          localImagePath,
          sha256: imageSha256,
          fileSize: fs.statSync(localImagePath).size,
          externalJobId: nodeBeforeQc.externalJobId,
          flowProjectId: graphBeforeQc.flowProjectId,
          flowProjectTitle: graphBeforeQc.flowProjectTitle,
          modelUsed: nodeBeforeQc.lastModelUsed,
          v1ModelPreserved: nodeBeforeQc.versionHistory[0]?.modelUsed ?? null,
          v1LocalPathPreserved: nodeBeforeQc.versionHistory[0]?.localPath ?? null,
          creditsBefore: (creditsPreJob.flowBalance as Record<string, unknown> | undefined)?.credits ?? null,
          creditsAfter: (creditsPostJob.flowBalance as Record<string, unknown> | undefined)?.credits ?? null,
          creditsUsed: (genEnvelope?.cost as Record<string, unknown> | undefined)?.confirmedCredits ?? 0,
          uploadedIngredients:
            (genEnvelope?.data as Record<string, unknown> | undefined)?.uploadedIngredients ?? null,
          ingredientSelectionAudit:
            (genEnvelope?.data as Record<string, unknown> | undefined)?.ingredientSelectionAudit ?? null,
          latestReferenceAudit: latestAudit
            ? {
                requestId: latestAudit.requestId,
                referencesSent: latestAudit.referencesSent.map((r) => ({
                  refId: r.refId,
                  label: r.label,
                  fileName: r.fileName,
                  ingredientType: r.ingredientType,
                  origin: r.origin,
                })),
                warnings: latestAudit.missingMandatoryWarnings,
              }
            : null,
          flowPilotReceipt: flowPilotReceipt
            ? {
                id: flowPilotReceipt.id,
                status: flowPilotReceipt.status,
                createdAt: flowPilotReceipt.createdAt,
                startedAt: flowPilotReceipt.startedAt,
                finishedAt: flowPilotReceipt.finishedAt,
                credits: flowPilotReceipt.credits,
                balance: flowPilotReceipt.balance,
                model: (flowPilotReceipt.request as Record<string, unknown> | undefined)?.model ?? null,
                maxCredits: (flowPilotReceipt.request as Record<string, unknown> | undefined)?.maxCredits ?? null,
                ingredientsRequested:
                  ((flowPilotReceipt.request as Record<string, unknown> | undefined)?.ingredients as string[] | undefined)
                    ?.length ?? 0,
                modelUsed: flowPilotReceipt.modelUsed,
                note: flowPilotReceipt.note,
              }
            : null,
          stageTiming,
          codexQcReport: qcReport,
          visuallyApprovedByHuman: applied.nextGraph.nodes[refId]!.visuallyApprovedByHuman,
          lockedByHuman: applied.nextGraph.nodes[refId]!.lockedByHuman,
          graphNodeStatus: applied.nextGraph.nodes[refId]!.status,
        })
        saveEvidence()
      }

      // 3. Verificar que Stage Master e Onda 2 seguem ESTRITAMENTE retidos pelo portão humano (Seção 18)
      const finalGraphRec = aiStudioRepository.getVisualDependencyGraph(runId, ownerUserId)!
      const heldCheck: Record<string, unknown> = {}
      for (const depId of [
        'ref-p06-palco-completo',
        'ref-p06-corredor-esquerdo',
        'ref-p06-corredor-direito',
        'ref-p06-daniel-angles',
      ]) {
        const rd = checkReferenceGenerationReadiness(
          finalGraphRec.graph,
          depId,
          (p) => fs.existsSync(p),
          {
            requireApprovedUpstreams: true,
            allowPilotQcAcceptedUpstreams: false,
          },
        )
        heldCheck[depId] = {
          status: finalGraphRec.graph.nodes[depId]?.status,
          currentVersion: finalGraphRec.graph.nodes[depId]?.currentVersion,
          readyWithoutHumanApproval: rd.ready,
          errorCode: rd.errorCode ?? null,
          missingUpstreamRefIds: rd.missingUpstreamRefIds,
        }
        expect(rd.ready).toBe(false)
      }
      evidence.heldDependentNodesCheck = heldCheck

      const creditsLiveAfter = (await fetch('http://127.0.0.1:47820/credits', { headers: authHeaders }).then((r) =>
        r.json(),
      )) as Record<string, unknown>
      evidence.creditsAfter = creditsLiveAfter
      evidence.finishedAt = new Date().toISOString()
      saveEvidence()

      expect(resultsArr).toHaveLength(3)
    },
    45 * 60_000,
  )

  it.skipIf(process.env.ATLAS_RUN_P06_CAIO_V3_LOCALIZED !== '1')(
    'LIVE PILOT EXECUTION: Caio Look V3 localized right-forearm tattoo edit (1 job, Nano Banana 2.1, 0 cr, strictly 2 ingredients) + 6-tier Smart QC (Codex gpt-6.2-sol)',
    async () => {
      const pilotRoot = 'D:\\Projetos\\AtlasStudio-Lab-Pilot\\pilot-2026-12-06'
      const userDataDir = path.join(pilotRoot, 'user-data')
      const workspaceDir = path.join(pilotRoot, 'workspace')
      const evidenceDir = path.join(pilotRoot, 'evidence')
      const dbFile = path.join(userDataDir, 'atlas-studio.db')
      const backupFile = path.join(evidenceDir, 'atlas-studio-pre-p06-caio-v3.db.bak')
      const evidencePath = path.join(evidenceDir, 'p06-caio-v3-localized-execution.json')

      fs.mkdirSync(evidenceDir, { recursive: true })
      if (!fs.existsSync(backupFile)) {
        fs.copyFileSync(dbFile, backupFile)
      }

      process.env.ATLAS_PILOT_ENVIRONMENT = 'dev_pilot'
      process.env.ATLAS_PILOT_ALLOW_FREE_FLOW_IMAGES = '1'
      process.env.ATLAS_DEV_DISABLE_FLOWPILOT_AUTOSTART = '1'
      process.env.ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS = '1'

      const tokenPath = path.join(process.env.APPDATA || '', 'FlowPilot', 'token')
      const token = fs.existsSync(tokenPath) ? fs.readFileSync(tokenPath, 'utf8').trim() : ''
      const authHeaders: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {}

      const healthLive = (await fetch('http://127.0.0.1:47820/health').then((r) => r.json())) as Record<
        string,
        unknown
      >
      const modelsLive = (await fetch('http://127.0.0.1:47820/models', { headers: authHeaders }).then((r) =>
        r.json(),
      )) as Array<Record<string, unknown>>
      const creditsLiveBefore = (await fetch('http://127.0.0.1:47820/credits', { headers: authHeaders }).then((r) =>
        r.json(),
      )) as Record<string, unknown>

      const TARGET_MODEL = 'Nano Banana 2.1'
      const nb21Live = modelsLive.find((m) => String(m.name ?? '') === TARGET_MODEL)
      expect(nb21Live, 'Nano Banana 2.1 MUST be available live in FlowPilot').toBeTruthy()
      expect(nb21Live!.kind).toBe('image')
      expect(nb21Live!.credits, 'Nano Banana 2.1 MUST be strictly 0 credits').toBe(0)

      const actualDbMod = await vi.importActual<typeof import('../../db/database')>('../../db/database')
      const { aiStudioRepository } = await import('../../repositories/aiStudioRepository')
      const { projectRepository } = await import('../../repositories/projectRepository')
      const { FlowReferenceGenerationService } = await import('./FlowReferenceGenerationService')
      const { AntigravityReferenceVisualQcService } = await import('./ReferenceVisualQcService')
      const { AiStudioStructuredAiRouter } = await import('./AiStudioStructuredAiRouter')
      const { CodexService } = await import('../codex/CodexService')
      const { CodexRuntimeManager } = await import('../codex/CodexRuntimeManager')
      const { sharedFlowStageTimings } = await import('../flow/flowStageTimings')
      const { FlowPilotHttpProvider } = await import('../flow/video/FlowPilotHttpProvider')

      pilotUserDataRoot = userDataDir
      pilotFlushFn = () => actualDbMod.flushDatabasePersist()
      pilotActiveDb = await actualDbMod.initDatabase(workspaceDir)

      const runId = 'b94c31c7-4644-45c9-9343-06e90cc27883'
      const run = aiStudioRepository.getRun(runId)
      expect(run).toBeTruthy()
      const ownerUserId = run!.ownerUserId
      const projectId = run!.projectId
      const project = projectRepository.get(projectId)
      expect(project).toBeTruthy()
      const projectRootDir = project!.folderPath || path.join(workspaceDir, 'insumos-musica', 'Seu Filho Vai Voltar')

      const graphRec0 = aiStudioRepository.getVisualDependencyGraph(runId, ownerUserId)!
      expect(graphRec0).toBeTruthy()
      const caioBefore = graphRec0.graph.nodes['ref-p06-caio-look']!
      expect(caioBefore.currentVersion).toBe(2)
      expect(graphRec0.graph.nodes['ref-p06-daniel-look']!.currentVersion).toBe(2)
      expect(graphRec0.graph.nodes['ref-p06-teatro-frontal']!.currentVersion).toBe(2)

      const localizedPrompt = [
        'LOCALIZED IN-PLACE PHOTOGRAPHIC EDIT of the supplied single-frame 16:9 studio photograph showing guitarist Caio Moreira seated on a low wooden stool playing his amber sunburst acoustic guitar against a warm neutral gray studio backdrop (use this studio photograph as the exact base image to preserve).',
        'Modify EXCLUSIVELY the black-and-gray tattoo ink on his exposed anatomical RIGHT forearm (the strumming arm on the left side of the frame resting in front of the guitar body), replacing only that forearm tattoo with the EXACT tattoo design shown in the bottom-left right-forearm close-up panel of the supplied official Caio Moreira CharacterSheet:',
        '1) Upper forearm just below the rolled dark-olive sleeve: rugged black-and-gray snow-shaded mountain peaks.',
        '2) Dead center of the outer right forearm (sharp, crisp, circular, unmistakably legible): a large circular eight-point radial compass rose with a clean double outer ring and four long cardinal points alternating with four shorter diagonal points.',
        '3) Lower forearm near the wrist directly above the thin dark multi-wrap leather wrist bracelet: a clean dark silhouette row of tall slender pine trees rising toward the base of the compass rose.',
        'STRICT PRESERVATION LOCK: Keep EVERYTHING ELSE from the base studio photograph identical and untouched—strictly ONE seated man in a single undivided frame (NO collage, NO split-screen, NO captions, NO multi-panel layout), identical face, swept highlighted light-brown hair, short beard, downward gaze, body build, posture, hands, fingers, dark multi-wrap right wrist leather bracelet, dark olive rolled-sleeve linen-cotton shirt, dark gray crew undershirt with pendant necklace, straight mineral gray trousers, matte walnut leather ankle boots, low wooden stool, amber sunburst dreadnought acoustic guitar with tortoiseshell pickguard, pale body binding, dark headstock with six gold tuners, ornate tooled brown leather strap, partial left forearm tattoo angle, studio backdrop, floor, shadows, natural 35mm documentary lighting, and framing.',
      ].join(' ')

      const localizedSummaryPt =
        'Edição localizada v3 de Caio Moreira (Nano Banana 2.1, base Caio Look V2 + CharacterSheet oficial) corrigindo exclusivamente a tatuagem do antebraço direito (picos de montanhas, rosa-dos-ventos radial de 8 pontas ao centro e silhueta de pinheiros junto ao punho) e preservando rosto, cabelo, corpo, figurino, violão sunburst, postura, luz e condição PERF-04/ED-06.'

      const updatedGraphPreV3: VisualDependencyGraphState = {
        ...graphRec0.graph,
        nodes: {
          ...graphRec0.graph.nodes,
          'ref-p06-caio-look': {
            ...caioBefore,
            plannedPrompt: localizedPrompt,
            plannedPromptPtSummary: localizedSummaryPt,
            plannedModel: TARGET_MODEL,
            estimatedCredits: 0,
            updatedAt: new Date().toISOString(),
          },
        },
        updatedAt: new Date().toISOString(),
      }
      aiStudioRepository.saveVisualDependencyGraph({
        ownerUserId,
        projectId,
        runId,
        graph: updatedGraphPreV3,
        flowProjectId: graphRec0.flowProjectId,
        flowProjectTitle: graphRec0.flowProjectTitle,
      })
      actualDbMod.flushDatabasePersist()

      const visualBible = aiStudioRepository.getLatestVisualBible(runId)
      const artistProfile = project!.channelId
        ? aiStudioRepository.getArtistProfileByChannel(project!.channelId, ownerUserId)
        : null
      expect(visualBible?.p06Dossier).toBeTruthy()
      expect(artistProfile).toBeTruthy()

      const officialSheetPath = artistProfile!.permanentCharacterSheetPath!
      const officialSheetSha = sha256File(officialSheetPath)
      const permId = visualBible!.p06Dossier!.singerIdentity.permanentIdentity
      const seededTraits = {
        sheetSha256: officialSheetSha,
        faceSummary: permId.facialStructure,
        hair: permId.hair,
        beard: permId.beard,
        eyes: permId.eyes,
        neckTattoo: {
          description: 'Cruz preta simples e estreita com haste inferior alongada',
          anatomicalSide: 'left' as const,
        },
        armTattoos: [
          'Antebraço interno DIREITO: nuvens, feixes, cruz em negativo distal e palavra cursiva "Faith" no trecho proximal (EXCLUSIVA no braço direito)',
          'Antebraço interno ESQUERDO: nuvens, feixes diagonais e cruz em negativo distal (sem "Faith")',
        ],
        extractedAt: visualBible!.p06Dossier!.provenance.executedAt,
        extractedBy: 'codex_p06_real_vision',
      }

      const codexService = new CodexService({
        workspaceRoot: projectRootDir,
        getWindow: () => null,
        runtimeManager: new CodexRuntimeManager({ getWindow: () => null }),
      })
      await codexService.healthCheck()
      const aiRouter = new AiStudioStructuredAiRouter({ codexService })
      const qcService = new AntigravityReferenceVisualQcService(
        undefined,
        { getTraits: async () => seededTraits },
        aiRouter,
      )

      const liveProvider = new FlowPilotHttpProvider(() => ({
        httpUrl: 'http://127.0.0.1:47820',
        authToken: token,
        timeoutMs: 60_000,
      }))
      const genService = new FlowReferenceGenerationService({
        provider: liveProvider,
        singerIdentityTraits: { getTraits: async () => seededTraits },
        pollIntervalMs: 3_000,
        maxPollTimeoutMs: 0,
        verifyDomSelectorsOnStart: false,
      })

      const approval = aiStudioRepository.ensureRunExecutionLedgerAnchor({
        ownerUserId,
        projectId,
        runId,
      })

      const evidence: Record<string, unknown> = {
        startedAt: new Date().toISOString(),
        runId,
        projectId,
        refId: 'ref-p06-caio-look',
        targetVersion: 3,
        targetModel: TARGET_MODEL,
        editExistingVersion: true,
        backupFile,
        livePreflight: {
          health: {
            ok: healthLive.ok,
            version: healthLive.version,
            hookVersion: (healthLive.atlasCompat as Record<string, unknown> | undefined)?.hookVersion ?? null,
            maxConcurrency:
              (healthLive.atlasConcurrency as Record<string, unknown> | undefined)?.maxConcurrency ?? null,
          },
          nanoBanana21Live: nb21Live,
          creditsBefore: creditsLiveBefore,
        },
      }
      const saveEvidence = () => fs.writeFileSync(evidencePath, JSON.stringify(evidence, null, 2), 'utf8')
      saveEvidence()

      const genStart = Date.now()
      const env = await genService.executeAuthorizedReferenceGeneration({
        requestId: `p06-caio-v3-localized-nb21-${Date.now()}`,
        ownerUserId,
        projectId,
        runId,
        approval,
        referenceId: 'ref-p06-caio-look',
        prompt: localizedPrompt,
        variants: 1,
        aspectRatio: '16:9',
        imageModel: TARGET_MODEL,
        flowProjectIdOverride: graphRec0.flowProjectId ?? undefined,
        flowNewProjectTitle: graphRec0.flowProjectTitle || 'Atlas DEV PILOTO — Seu Filho Vai Voltar',
        uploadRightsConsented: true,
        requireProviderQuotedCost: true,
        expectedFreeOnly: true,
        maxCreditsPerJob: 0,
        requireApprovedUpstreams: true,
        allowPilotQcAcceptedUpstreams: false,
        verifyDomSelectors: false,
        editExistingVersion: true,
        revisionReason:
          'Correção localizada autorizada v3 (Nano Banana 2.1): corrigir exclusivamente a tatuagem do antebraço direito usando Caio Look V2 como base + CharacterSheet oficial de Caio.',
      })
      const genDurationMs = Date.now() - genStart
      actualDbMod.flushDatabasePersist()

      evidence.generation = {
        status: env.status,
        genDurationMs,
        error: env.error ?? null,
        cost: env.cost ?? null,
        data: env.data ?? null,
      }
      saveEvidence()

      expect(env.status, `Caio Look V3 localized generation failed: ${JSON.stringify(env.error)}`).toBe('ok')
      expect(env.cost?.confirmedCredits ?? 0, 'Caio Look V3 must consume strictly 0 credits').toBe(0)

      const graphAfterGen = aiStudioRepository.getVisualDependencyGraph(runId, ownerUserId)!
      const caioV3 = graphAfterGen.graph.nodes['ref-p06-caio-look']!
      expect(caioV3.currentVersion).toBe(3)
      expect(caioV3.versionHistory).toHaveLength(3)
      expect(caioV3.versionHistory[0]?.modelUsed).toBe('Nano Banana Pro')
      expect(caioV3.versionHistory[1]?.modelUsed).toBe('Nano Banana 2.1')
      expect(caioV3.versionHistory[2]?.modelUsed).toBe('Nano Banana 2.1')

      // Verificar estritamente os 2 ingredientes enviados (CharacterSheet oficial de Caio + Caio Look V2)
      const audits = aiStudioRepository.listGenerationReferenceAudits({ runId, ownerUserId })
      const latestAudit = audits.find(
        (a) => a.targetKind === 'reference_image' && a.targetRefOrSceneId === 'ref-p06-caio-look',
      )
      expect(latestAudit?.referencesSent.map((r) => r.refId)).toEqual([
        'perm-musico-caio_moreira',
        'ref-p06-caio-look',
      ])

      const localImagePath = caioV3.currentLocalPath!
      const imageSha256 = caioV3.currentSha256 || sha256File(localImagePath)

      // Inspeção multimodal real 6-tier Smart QC (Codex gpt-6.2-sol)
      const qcStart = Date.now()
      const qcOutcome = await qcService.evaluateReferenceImage({
        projectRootDir,
        runId,
        node: caioV3,
        graph: graphAfterGen.graph,
        visualBible,
        artistProfile,
        generatedImagePath: localImagePath,
        generatedSha256: imageSha256,
        attemptNumber: caioV3.currentVersion,
      })
      const qcDurationMs = Date.now() - qcStart
      const qcReport = qcOutcome.report
      const criticalAudit = inspectReferenceCriticalDefects(qcReport)

      // Preservar portão humano obrigatório (applyAutonomousApproval: false)
      const applied = recordVisualQcEvaluationInGraph(graphAfterGen.graph, {
        refId: 'ref-p06-caio-look',
        report: qcReport,
        applyAutonomousApproval: false,
        correctedPrompt: null,
      })
      aiStudioRepository.saveVisualDependencyGraph({
        ownerUserId,
        projectId,
        runId,
        graph: applied.nextGraph,
        flowProjectId: graphAfterGen.flowProjectId,
        flowProjectTitle: graphAfterGen.flowProjectTitle,
      })
      actualDbMod.flushDatabasePersist()

      const graphDiskPath = path.join(projectRootDir, '04_Referencias', 'DEPENDENCY_GRAPH_STATE.json')
      fs.writeFileSync(
        graphDiskPath,
        JSON.stringify(
          {
            projectId,
            runId,
            flowProjectId: graphAfterGen.flowProjectId,
            flowProjectTitle: graphAfterGen.flowProjectTitle,
            savedAt: new Date().toISOString(),
            graph: applied.nextGraph,
          },
          null,
          2,
        ),
        'utf8',
      )

      const creditsLiveAfter = (await fetch('http://127.0.0.1:47820/credits', { headers: authHeaders }).then((r) =>
        r.json(),
      )) as Record<string, unknown>

      const receiptPath = caioV3.externalJobId
        ? path.join(process.env.LOCALAPPDATA || '', 'FlowPilot', 'jobs', `${caioV3.externalJobId}.json`)
        : ''
      const flowPilotReceipt =
        receiptPath && fs.existsSync(receiptPath)
          ? (JSON.parse(fs.readFileSync(receiptPath, 'utf8')) as Record<string, unknown>)
          : null

      const stageTiming =
        sharedFlowStageTimings
          .getSnapshot(30)
          .recent.filter((t) => t.runId === runId && t.targetKind === 'reference' && t.targetId === 'ref-p06-caio-look')
          .slice(-1)[0] ?? null

      // Confirmar que Daniel V2 e Teatro V2 não foram regenerados e Stage Master + Onda 2 seguem retidos
      const heldCheck: Record<string, unknown> = {}
      for (const depId of [
        'ref-p06-palco-completo',
        'ref-p06-corredor-esquerdo',
        'ref-p06-corredor-direito',
        'ref-p06-daniel-angles',
      ]) {
        const rd = checkReferenceGenerationReadiness(
          applied.nextGraph,
          depId,
          (p) => fs.existsSync(p),
          { requireApprovedUpstreams: true, allowPilotQcAcceptedUpstreams: false },
        )
        heldCheck[depId] = {
          status: applied.nextGraph.nodes[depId]?.status,
          currentVersion: applied.nextGraph.nodes[depId]?.currentVersion,
          readyWithoutHumanApproval: rd.ready,
          errorCode: rd.errorCode ?? null,
          missingUpstreamRefIds: rd.missingUpstreamRefIds,
        }
        expect(rd.ready).toBe(false)
      }

      expect(applied.nextGraph.nodes['ref-p06-daniel-look']!.currentVersion).toBe(2)
      expect(applied.nextGraph.nodes['ref-p06-teatro-frontal']!.currentVersion).toBe(2)

      evidence.result = {
        refId: 'ref-p06-caio-look',
        version: caioV3.currentVersion,
        localImagePath,
        sha256: imageSha256,
        fileSize: fs.statSync(localImagePath).size,
        externalJobId: caioV3.externalJobId,
        flowProjectId: graphAfterGen.flowProjectId,
        modelUsed: caioV3.lastModelUsed,
        versionHistorySummary: caioV3.versionHistory.map((v) => ({
          version: v.version,
          modelUsed: v.modelUsed,
          localPath: v.localPath,
          sha256: v.sha256,
        })),
        genDurationMs,
        qcDurationMs,
        latestReferenceAudit: latestAudit
          ? {
              requestId: latestAudit.requestId,
              referencesSent: latestAudit.referencesSent.map((r) => ({
                refId: r.refId,
                label: r.label,
                fileName: r.fileName,
                ingredientType: r.ingredientType,
                origin: r.origin,
              })),
              warnings: latestAudit.missingMandatoryWarnings,
            }
          : null,
        flowPilotReceipt: flowPilotReceipt
          ? {
              id: flowPilotReceipt.id,
              status: flowPilotReceipt.status,
              createdAt: flowPilotReceipt.createdAt,
              startedAt: flowPilotReceipt.startedAt,
              finishedAt: flowPilotReceipt.finishedAt,
              credits: flowPilotReceipt.credits,
              balance: flowPilotReceipt.balance,
              model: (flowPilotReceipt.request as Record<string, unknown> | undefined)?.model ?? null,
              maxCredits: (flowPilotReceipt.request as Record<string, unknown> | undefined)?.maxCredits ?? null,
              ingredientsRequested:
                ((flowPilotReceipt.request as Record<string, unknown> | undefined)?.ingredients as string[] | undefined)
                  ?.length ?? 0,
              modelUsed: flowPilotReceipt.modelUsed,
            }
          : null,
        stageTiming,
        codexSmartQcReport: qcReport,
        criticalDefectAudit: criticalAudit,
        graphNodeStatus: applied.nextGraph.nodes['ref-p06-caio-look']!.status,
        visuallyApprovedByHuman: applied.nextGraph.nodes['ref-p06-caio-look']!.visuallyApprovedByHuman,
        lockedByHuman: applied.nextGraph.nodes['ref-p06-caio-look']!.lockedByHuman,
      }
      evidence.preservedWave1Siblings = {
        danielLookVersion: applied.nextGraph.nodes['ref-p06-daniel-look']!.currentVersion,
        danielLookStatus: applied.nextGraph.nodes['ref-p06-daniel-look']!.status,
        teatroFrontalVersion: applied.nextGraph.nodes['ref-p06-teatro-frontal']!.currentVersion,
        teatroFrontalStatus: applied.nextGraph.nodes['ref-p06-teatro-frontal']!.status,
      }
      evidence.heldDependentNodesCheck = heldCheck
      evidence.creditsAfter = creditsLiveAfter
      evidence.finishedAt = new Date().toISOString()
      saveEvidence()
    },
    20 * 60_000,
  )
})
