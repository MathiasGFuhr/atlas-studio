import fs from 'node:fs'
import { createHash } from 'node:crypto'
import { getDefaultFlowCompatStore } from './flowCompat/flowCompatDefaultStore'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { selectFlowIngredientsWithHierarchy } from '../../../shared/aiStudio/flowIngredientHierarchy'
import { evaluateBandAndLiveShowFrameGate } from './ReferenceVisualQcService'
import type {
  ArtistIdentityProfile,
  VisualDependencyGraphState,
  VisualReferenceDependencyNode,
} from '../../../shared/aiStudio/types'

let pilotUserDataRoot: string | null = null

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

function makeNode(overrides: Partial<VisualReferenceDependencyNode>): VisualReferenceDependencyNode {
  return {
    refId: 'ref-x',
    label: 'Ref X',
    chainKind: 'architecture_chain',
    nodeKind: 'primary_architecture',
    entityKey: 'arch:x',
    upstreamRefIds: [],
    dependentRefIds: [],
    dependentSceneIds: [],
    status: 'approved',
    visuallyApprovedByHuman: true,
    lockedByHuman: true,
    currentVersion: 1,
    currentLocalPath: 'C:/fake/ref.jpg',
    currentRelativePath: '04_Referencias/ref.jpg',
    currentSha256: 'abc123',
    currentFileSize: 1024,
    currentMimeType: 'image/jpeg',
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

describe('P08 Scene Frame Hardening (BUG-P08-01..07)', () => {
  afterEach(() => {
    pilotUserDataRoot = null
  })

  it('BUG-P08-05 & BUG-P08-06: vocal scene passes mandatoryAudit with stage_master_composition + singer_wardrobe mentioning microphone in label', () => {
    const graph: VisualDependencyGraphState = {
      projectId: 'p1',
      runId: 'r1',
      schemaVersion: '1.0.0',
      updatedAt: '2026-12-07T00:00:00.000Z',
      scenes: {},
      nodes: {
        'perm-cantor': makeNode({
          refId: 'perm-cantor',
          bracketTag: '[CANTOR]',
          label: 'CharacterSheet Daniel',
          chainKind: 'singer_chain',
          nodeKind: 'permanent_singer_identity',
          roleCategory: 'permanent_identity',
          status: 'permanent_registered',
          currentLocalPath: 'C:/fake/singer_sheet.jpg',
        }),
        'perm-banda-sheet': makeNode({
          refId: 'perm-banda-sheet',
          bracketTag: '[BANDA_SHEET]',
          label: 'BandSheet 5 integrantes',
          chainKind: 'band_chain',
          nodeKind: 'permanent_band_identity',
          roleCategory: 'permanent_band_sheet',
          status: 'permanent_registered',
          currentLocalPath: 'C:/fake/band_sheet.png',
        }),
        'ref-p06-daniel-look': makeNode({
          refId: 'ref-p06-daniel-look',
          bracketTag: '[DANIEL_LOOK]',
          label: 'Look de palco de Daniel de Jesus (sobrecamisa tabaco e microfone vocal fosco)',
          chainKind: 'singer_chain',
          nodeKind: 'singer_wardrobe',
          currentVersion: 2,
          currentLocalPath: 'C:/fake/daniel_look_v2.jpg',
        }),
        'ref-p06-daniel-angles': makeNode({
          refId: 'ref-p06-daniel-angles',
          bracketTag: '[DANIEL_ANGULOS]',
          label: 'Prancha multiângulo Daniel',
          chainKind: 'singer_chain',
          nodeKind: 'singer_character_sheet',
          currentVersion: 1,
          currentLocalPath: 'C:/fake/daniel_angles_v1.jpg',
        }),
        'ref-p06-caio-look': makeNode({
          refId: 'ref-p06-caio-look',
          bracketTag: '[CAIO_LOOK]',
          label: 'Look Caio Moreira (violão sunburst)',
          chainKind: 'band_chain',
          nodeKind: 'musician_wardrobe',
          currentVersion: 3,
          currentLocalPath: 'C:/fake/caio_look_v3.jpg',
        }),
        'ref-p06-palco-completo': makeNode({
          refId: 'ref-p06-palco-completo',
          bracketTag: '[PALCO_COMPLETO]',
          label: 'Palco Completo com cantor e banda',
          chainKind: 'stage_chain',
          nodeKind: 'stage_master_composition',
          currentVersion: 1,
          currentLocalPath: 'C:/fake/palco_v1.jpg',
        }),
        'ref-p06-teatro-frontal': makeNode({
          refId: 'ref-p06-teatro-frontal',
          bracketTag: '[TEATRO_FRONTAL]',
          label: 'Teatro fechado em ferradura',
          chainKind: 'architecture_chain',
          nodeKind: 'primary_architecture',
          currentVersion: 2,
          currentLocalPath: 'C:/fake/teatro_v2.jpg',
        }),
      },
    }

    const profile: ArtistIdentityProfile = {
      id: 'artist-1',
      channelId: 'ch-1',
      ownerUserId: 'u1',
      stageName: 'Daniel de Jesus',
      permanentCharacterSheetPath: 'C:/fake/singer_sheet.jpg',
      permanentBandSheetPath: 'C:/fake/band_sheet.png',
      bandSheetImagePath: 'C:/fake/band_sheet.png',
      bandMembers: [
        {
          id: 'bm-caio',
          name: 'Caio Moreira',
          musicalRole: 'Violeiro 1',
          instrument: 'Violão acústico sunburst',
          officialInstrument: 'Violão acústico sunburst',
          activeInDefaultLineup: true,
        },
      ],
      referenceMicrophones: [],
      referenceInstruments: [],
      tattoos: [],
      createdAt: '2026-12-07T00:00:00.000Z',
      updatedAt: '2026-12-07T00:00:00.000Z',
    } as unknown as ArtistIdentityProfile

    const res = selectFlowIngredientsWithHierarchy({
      targetKind: 'scene_frame',
      targetRefId: 'V01',
      graph,
      artistProfile: profile,
      rawUpstreamSources: [
        {
          sourceRefId: 'perm-cantor',
          sourceNodeKind: 'permanent_singer_identity',
          localPath: 'C:/fake/singer_sheet.jpg',
          sha256: 's1',
          version: 1,
          uploadRightsConsented: true,
        },
        {
          sourceRefId: 'ref-p06-daniel-look',
          sourceNodeKind: 'singer_wardrobe',
          localPath: 'C:/fake/daniel_look_v2.jpg',
          sha256: 's2',
          version: 2,
          uploadRightsConsented: true,
        },
        {
          sourceRefId: 'ref-p06-daniel-angles',
          sourceNodeKind: 'singer_character_sheet',
          localPath: 'C:/fake/daniel_angles_v1.jpg',
          sha256: 's3',
          version: 1,
          uploadRightsConsented: true,
        },
        {
          sourceRefId: 'ref-p06-palco-completo',
          sourceNodeKind: 'stage_master_composition',
          localPath: 'C:/fake/palco_v1.jpg',
          sha256: 's4',
          version: 1,
          uploadRightsConsented: true,
        },
        {
          sourceRefId: 'ref-p06-teatro-frontal',
          sourceNodeKind: 'primary_architecture',
          localPath: 'C:/fake/teatro_v2.jpg',
          sha256: 's5',
          version: 2,
          uploadRightsConsented: true,
        },
      ],
      promptText:
        'Photorealistic medium close-up of Daniel de Jesus [DANIEL_LOOK] [DANIEL_ANGULOS] holding a matte black wireless handheld microphone on the theater stage [PALCO_COMPLETO] [TEATRO_FRONTAL].',
      sceneCategory: 'VOCAL_PERFORMANCE',
      participants: ['Daniel de Jesus'],
      instruments: ['Microfone vocal dinâmico cardioide'],
      fileExistsFn: () => true,
    })

    expect(res.mandatoryAudit?.missingRequirements).toEqual([])
    expect(res.mandatoryAudit?.passed).toBe(true)
    expect(res.selected.map((s) => s.refId)).toContain('ref-p06-daniel-angles')
    expect(res.selected.map((s) => s.refId)).toContain('ref-p06-palco-completo')
    // BUG-P08-09: on-stage vocal performance with approved stage_master_composition must NOT attach
    // the elevated empty-stage primary_architecture (ref-p06-teatro-frontal) that causes balcony compositing.
    expect(res.selected.map((s) => s.refId)).not.toContain('ref-p06-teatro-frontal')
  })

  it('BUG-P08-11: forearm tattoo + high mic clearance does NOT trigger neck tattoo_mirroring pivot', async () => {
    const { detectImageDefectCategories } = await import('../../../shared/aiStudio/autonomousRecovery')
    const defects = detectImageDefectCategories([
      'Reprovada: tatuagens dos braços ausentes ou incorretas — A cruz do antebraço direito está preenchida em preto.',
      'A cápsula do microfone chega à altura do canto da boca e está alta demais.',
    ])
    expect(defects).not.toContain('tattoo_mirroring')
    expect(defects).toContain('mouth_obstruction')

    const neckMirrorDefects = detectImageDefectCategories([
      'Reprovada: a cruz cervical aparece na lateral anatômica direita do pescoço.',
    ])
    expect(neckMirrorDefects).toContain('tattoo_mirroring')
  })

  it('BUG-P08-12 & BUG-P08-15: armTattoos mismatch NEVER rejects evaluateSingerIdentityGate, and recovery classifies ONLY active current-attempt defects', async () => {
    const { evaluateSingerIdentityGate } = await import('../../../shared/aiStudio/singerIdentityLock')
    const { planIntelligentImageCorrection } = await import('../../../shared/aiStudio/autonomousRecovery')

    const gateArmMismatch = evaluateSingerIdentityGate({
      likenessScore: 93,
      compositionLookScore: 90,
      hair: { status: 'match', note: 'ok' },
      beard: { status: 'match', note: 'ok' },
      eyes: { status: 'match', note: 'ok' },
      neckCrossTattoo: { status: 'match', note: 'cruz no lado anatômico esquerdo' },
      armTattoos: { status: 'mismatch', note: 'traços geométricos diferentes no antebraço' },
      summary: 'Alta fidelidade facial e pescoço correto.',
    })
    expect(gateArmMismatch.passed).toBe(true)
    expect(gateArmMismatch.failedTraits).not.toContain('armTattoos')
    expect(gateArmMismatch.reasons).toEqual([])
    expect(gateArmMismatch.checks.armTattoos.status).toBe('mismatch')

    const gateNeckMismatch = evaluateSingerIdentityGate({
      likenessScore: 93,
      compositionLookScore: 90,
      hair: { status: 'match', note: 'ok' },
      beard: { status: 'match', note: 'ok' },
      eyes: { status: 'match', note: 'ok' },
      neckCrossTattoo: { status: 'mismatch', note: 'cruz no lado anatômico direito' },
      armTattoos: { status: 'match', note: 'ok' },
      summary: 'Cruz do pescoço espelhada.',
    })
    expect(gateNeckMismatch.passed).toBe(false)
    expect(gateNeckMismatch.failedTraits).toContain('neckCrossTattoo')

    const plan = planIntelligentImageCorrection({
      sceneId: 'V01',
      sceneNumber: 1,
      sceneCategory: 'VOCAL_PERFORMANCE',
      currentPrompt: 'Tight chest-up Medium Close-Up of Daniel de Jesus.',
      pertinentRefIds: ['perm-cantor-daniel_de_jesus', 'ref-p06-daniel-look', 'ref-p06-palco-completo'],
      framing: 'Medium Close-Up (chest-up)',
      latestQcSummary: 'Identidade ótima, apenas o corte desceu até a cintura.',
      latestRejectionReasons: ['O quadro desce até a cintura em vez de do peito para cima.'],
      priorVersions: [
        {
          version: 3,
          approvalStatus: 'rejected',
          qcSummary: 'Cruz no lado anatômico direito do pescoço.',
          qcRejectionReasons: ['A cruz aparece no lado anatômico direito do pescoço.'],
        },
      ],
    })
    expect(plan.detectedDefects).not.toContain('tattoo_mirroring')
    expect(plan.strategyId).not.toBe('camera_angle_pivot_left_3_4')
    expect(plan.strategyId).not.toBe('frontal_medium_stabilize')
    expect(plan.strategyId).toBe('framing_and_camera_axis_correction')
  })

  it('BUG-P08-02: evaluateBandAndLiveShowFrameGate never injects stadium crowd into indoor theater fixes and never flags empty stadium in indoor theaters', () => {
    const indoorCloseUp = evaluateBandAndLiveShowFrameGate({
      rawStageIntegrity: {
        unmannedInstrumentsOrEmptyStageDetected: false,
        missingBandInStageVocalBackground: false,
        emptyStadiumOrMissingLiveAudienceDetected: true,
        evidenceNotes: 'Close-up in warm horseshoe theater with smoked-oak panels.',
      },
      promptUsed:
        'Medium close-up of Daniel inside the horseshoe concert theater with smoked oak panels and burgundy velvet seats.',
      sceneCategory: 'singer_with_band',
      artistHasBand: true,
      isLiveShowScene: true,
      isIndoorTheaterVenue: true,
    })
    expect(indoorCloseUp.emptyStadiumOrMissingLiveAudienceDetected).toBe(false)
    expect(indoorCloseUp.passed).toBe(true)

    // BUG-P08-18: Negative safety guard ("NEVER any unmanned instrument", "no empty stage") in prompt
    // must NEVER false-trigger `unmannedInstrumentsOrEmptyStageDetected` when musicians are actively playing!
    const negatedGuardCloseUp = evaluateBandAndLiveShowFrameGate({
      rawStageIntegrity: {
        unmannedInstrumentsOrEmptyStageDetected: false,
        missingBandInStageVocalBackground: false,
        emptyStadiumOrMissingLiveAudienceDetected: false,
        evidenceNotes: 'Caio toca violão à esquerda e Felipe toca bateria ao fundo à direita.',
      },
      promptUsed:
        'Tight chest-up MCU of Daniel singing on stage — NEVER any unmanned instrument, no empty stage, with active band musicians playing in soft bokeh.',
      sceneCategory: 'singer_with_band',
      artistHasBand: true,
      isLiveShowScene: false,
      isIndoorTheaterVenue: true,
    })
    expect(negatedGuardCloseUp.unmannedInstrumentsOrEmptyStageDetected).toBe(false)
    expect(negatedGuardCloseUp.passed).toBe(true)

    const indoorUnmannedFail = evaluateBandAndLiveShowFrameGate({
      rawStageIntegrity: {
        unmannedInstrumentsOrEmptyStageDetected: true,
        missingBandInStageVocalBackground: true,
        emptyStadiumOrMissingLiveAudienceDetected: false,
        evidenceNotes: 'Empty drum kit behind singer in theater.',
      },
      promptUsed:
        'Medium shot on the indoor concert theater stage with smoked oak panels.',
      sceneCategory: 'singer_with_band',
      artistHasBand: true,
      isLiveShowScene: true,
      isIndoorTheaterVenue: true,
    })
    expect(indoorUnmannedFail.passed).toBe(false)
    expect(indoorUnmannedFail.recommendedPromptFix ?? '').not.toMatch(/stadium|est[aá]dio|truss/i)
    expect(indoorUnmannedFail.recommendedPromptFix ?? '').toMatch(/horseshoe concert theater/i)
  })

  it('BUG-P08-01 & BUG-P08-04: FlowSceneAndBrollService propagates maxCreditsPerJob=0 when free_only/0-credit and SceneFrameBatchService separates pilot barrier stop from autonomous release', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-p08-unit-'))
    pilotUserDataRoot = tmpDir
    const { initDatabase, closeDatabase } = await import('../../db/database')
    const { aiStudioRepository } = await import('../../repositories/aiStudioRepository')
    const { projectRepository } = await import('../../repositories/projectRepository')
    const { FlowSceneAndBrollService } = await import('./FlowSceneAndBrollService')
    const { SceneFrameBatchService } = await import('./SceneFrameBatchService')
    const { FlowDispatchGovernor } = await import('../flow/FlowDispatchGovernor')
    const { AtlasToolsExecutor } = await import('./AtlasToolsExecutor')

    await initDatabase(tmpDir)
    try {
      const wsDir = path.join(tmpDir, 'proj')
      const refDir = path.join(wsDir, '04_Referencias')
      fs.mkdirSync(refDir, { recursive: true })
      const makeUniquePng = (tag: string): Buffer =>
        Buffer.concat([
          Buffer.from(
            '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
            'hex',
          ),
          Buffer.from(`p08-${tag}`, 'utf8'),
        ])
      const refImgPath = path.join(refDir, 'ref-a.png')
      fs.writeFileSync(refImgPath, makeUniquePng('ref-a'))

      const makeProjectAndRun = (autonomyLevel: 'step_by_step' | 'autonomous_bounded') => {
        const proj = projectRepository.create({
          name: `P08-${autonomyLevel}`,
          projectType: 'music',
          projectFolderPath: wsDir,
        })
        const run = aiStudioRepository.createRun({
          ownerUserId: 'owner-1',
          projectId: proj.id,
          autonomyLevel,
          imageModel: 'Nano Banana 2.1',
          productionConfig: {
            sceneImageModel: 'Nano Banana 2.1',
            flowModality: 'auto',
          },
        })
        aiStudioRepository.saveVisualDependencyGraph({
          ownerUserId: 'owner-1',
          projectId: proj.id,
          runId: run.id,
          flowProjectId: 'flow-proj-1',
          flowProjectTitle: 'Test Flow',
          graph: {
            projectId: proj.id,
            runId: run.id,
            schemaVersion: '1.0.0',
            updatedAt: new Date().toISOString(),
            scenes: {},
            nodes: {
              'ref-scene': makeNode({
                refId: 'ref-scene',
                bracketTag: '[REF_SCENE]',
                label: 'Theater Ref',
                nodeKind: 'primary_architecture',
                currentLocalPath: refImgPath,
                currentSha256: createHash('sha256').update(fs.readFileSync(refImgPath)).digest('hex'),
                currentMimeType: 'image/png',
                currentFileSize: fs.statSync(refImgPath).size,
              }),
            },
          },
        })
        aiStudioRepository.saveStoryboardScenes({
          ownerUserId: 'owner-1',
          projectId: proj.id,
          runId: run.id,
          scenes: [
            {
              sceneId: 'V01',
              sceneNumber: 1,
              sceneKind: 'vocal_lipsync',
              intervalClass: 'lead_vocal',
              requiresLipSync: false,
              editStartSec: 0,
              editEndSec: 5,
              genStartSec: 0,
              genEndSec: 5,
              syncOffsetSec: 0,
              flowPrompt: 'Photorealistic stage shot [REF_SCENE] in indoor concert hall.',
              ltxPrompt: 'Steady shot.',
              veoPrompt: '',
              attributes: {
                sceneId: 'V01',
                category: 'NARRATIVE_BROLL',
                referenceIds: ['ref-scene'],
                participants: [],
                instruments: [],
              },
            },
          ],
        })
        return { proj, run }
      }

      const capturedMaxCredits: Array<number | undefined> = []
      const fakeProvider = {
        getBaseUrl: () => 'http://127.0.0.1:47820',
        getHealth: async () => {
          const revision = getDefaultFlowCompatStore().getActiveRevision()
          return {
            ok: true,
            version: '0.1.5',
            compatHeader: revision,
            atlasCompat: {
              hookVersion: '6.12.0', headerValue: revision, latestKnownRevision: revision,
              unmatchedRules: [], patchedModules: ['settings-apply.js'],
              appliedRules: ['settingsApply.ensureClassicComposerFailClosed'], healthy: true,
            },
            maxConcurrency: 1,
          }
        },
        capabilities: async () => ({
          providerId: 'flowpilot-p08-mock',
          providerKind: 'local_http',
          connected: true,
          authenticated: true,
          busyWithRunningJob: false,
          maxReferenceImages: 10,
          supportedReferenceMimeTypes: ['image/png'],
          maxReferenceSizeBytes: 25 * 1024 * 1024,
          image: {
            supported: true, supportsReferenceImages: true,
            models: [{ id: 'Nano Banana 2.1', label: 'Nano Banana 2.1', credits: 0, supportsImage: true }],
            discoveredModels: [{ id: 'Nano Banana 2.1', label: 'Nano Banana 2.1', credits: 0, supportsImage: true }],
          },
          video: { models: [], discoveredModels: [] },
          credits: { flowBalance: { credits: 24500 } },
        }),
        getCredits: async () => ({ flowBalance: { credits: 24500 } }),
        submitImage: async (req: { settings: { maxCreditsPerJob?: number } }) => {
          capturedMaxCredits.push(req.settings.maxCreditsPerJob)
          return {
            externalJobId: `job-${capturedMaxCredits.length}`,
            acceptedAt: new Date().toISOString(),
            resolvedFlowProjectId: 'flow-proj-1',
          }
        },
        getJob: async (id: string) => ({
          externalJobId: id,
          status: 'completed' as const,
          creditsUsed: 0,
          modelUsed: 'Nano Banana 2.1',
          assets: [
            {
              id: `media-${id}`,
              uri: `/jobs/${id}/files/0`,
              mimeType: 'image/png',
              fileName: `${id}.png`,
              metadata: { mediaId: `media-${id}` },
            },
          ],
        }),
        downloadAsset: async (_asset: unknown, targetPath: string) => {
          fs.mkdirSync(path.dirname(targetPath), { recursive: true })
          fs.writeFileSync(targetPath, makeUniquePng(`gen-${capturedMaxCredits.length}-${Date.now()}`))
          return { filePath: targetPath, mimeType: 'image/png' }
        },
        listActiveJobs: async () => [],
        listProjectMedia: async () => [],
        ensureSafeAcceptUploadRightsFalse: async () => true,
      }

      const approvingQc = {
        async evaluateSceneFrameImage(input: { sceneId: string; sceneNumber: number; sceneCategory: any; version: number; generatedSha256: string }) {
          return {
            report: {
              inspectedAt: new Date().toISOString(),
              sceneId: input.sceneId,
              sceneNumber: input.sceneNumber,
              sceneCategory: input.sceneCategory,
              inspectedVersion: input.version,
              inspectedSha256: input.generatedSha256,
              decision: 'approved' as const,
              qcState: 'approved' as const,
              evaluatorFailure: false,
              overallScore: 92,
              artistDecharacterized: false,
              blocksLtx25: false,
              summary: 'OK',
              rejectionReasons: [],
              checkedCriteria: [],
              inspectedBy: 'codex_multimodal_scene_qc' as const,
              comparedReferences: [],
            },
            correctedPrompt: null,
          }
        },
      }

      const runScenario = async (autonomyLevel: 'step_by_step' | 'autonomous_bounded', stopAtImageBarrier: boolean) => {
        const { run } = makeProjectAndRun(autonomyLevel)
        const flowScene = new FlowSceneAndBrollService({
          provider: fakeProvider as any,
          serviceManager: {
            isHealthy: async () => true,
            ensureStarted: async () => ({ started: false, alreadyRunning: true, installDir: null, logPath: null }),
          },
          sceneFrameQc: approvingQc,
          verifyDomSelectorsOnStart: false,
          pollIntervalMs: 10,
        })
        const executor = new AtlasToolsExecutor({
          flowSceneService: flowScene,
        })
        let barrierCallbackCount = 0
        const batchSvc = new SceneFrameBatchService({
          executor,
          governor: new FlowDispatchGovernor(),
          sceneFrameQc: approvingQc,
          callbacks: {
            ensureProjectWorkspaceFolder: () => wsDir,
            syncOfficialSingerSheet: () => undefined,
            interSceneDelayMs: 0,
            rateLimitBaseBackoffMs: 10,
            onImageBarrierSatisfied: () => {
              barrierCallbackCount += 1
            },
          },
        })
        await batchSvc.startBatch({
          runId: run.id,
          ownerUserId: 'owner-1',
          approvalMode: 'autonomous',
          autoChainBrollVideos: false,
          stopAtImageBarrier,
          maxCreditsPerJob: 0,
        })
        // Wait for batch to finish
        for (let i = 0; i < 400; i += 1) {
          const cur = batchSvc.getReconciledBatch(run.id, 'owner-1')
          if (cur && cur.status !== 'running') break
          await new Promise((r) => setTimeout(r, 50))
        }
        const finalBatch = batchSvc.getReconciledBatch(run.id, 'owner-1')!
        const finalRun = aiStudioRepository.getRun(run.id)!
        expect(finalBatch.status, JSON.stringify(finalBatch)).toBe('completed')
        return { barrierCallbackCount, finalRun, finalBatch }
      }

      // 1) Pilot mode (step_by_step + stopAtImageBarrier): barrier satisfied & timestamp persisted, NO video release callback!
      const pilotRes = await runScenario('step_by_step', true)
      expect(pilotRes.finalRun.storyboardPhaseState?.barrier.satisfied).toBe(true)
      expect(pilotRes.finalRun.storyboardPhaseState?.barrierSatisfiedAt).toBeTruthy()
      expect(pilotRes.barrierCallbackCount).toBe(0)

      // 2) Normal autonomous flow: barrier satisfied AND automatic Phase 2 release callback fires!
      const autoRes = await runScenario('autonomous_bounded', false)
      expect(autoRes.finalRun.storyboardPhaseState?.barrier.satisfied).toBe(true)
      expect(autoRes.barrierCallbackCount).toBe(1)

      // 3) BUG-P08-01: BOTH submissions sent maxCreditsPerJob === 0 to FlowPilot!
      expect(capturedMaxCredits.length).toBeGreaterThanOrEqual(2)
      expect(capturedMaxCredits.every((v) => v === 0)).toBe(true)
    } finally {
      try {
        closeDatabase()
      } catch {
        /* ignore */
      }
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  }, 60_000)

  it.skipIf(process.env.ATLAS_RUN_PILOT_P08_DRYRUN !== '1')(
    'DRY-RUN (read-only temp DB copy): audits prepareSceneFrameDispatchPlan across all 15 Pilot scenes',
    async () => {
      const srcDb = 'D:\\Projetos\\AtlasStudio-Lab-Pilot\\pilot-2026-12-06\\user-data\\atlas-studio.db'
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-p08-dryrun-'))
      fs.copyFileSync(srcDb, path.join(tmpDir, 'atlas-studio.db'))
      pilotUserDataRoot = tmpDir

      const { initDatabase, closeDatabase } = await import('../../db/database')
      const { aiStudioRepository } = await import('../../repositories/aiStudioRepository')
      const { FlowSceneAndBrollService } = await import('./FlowSceneAndBrollService')

      await initDatabase('D:\\Projetos\\AtlasStudio-Lab-Pilot\\pilot-2026-12-06\\workspace')
      try {
        const runId = 'b94c31c7-4644-45c9-9343-06e90cc27883'
        const run = aiStudioRepository.getRun(runId)!
        const scenes = aiStudioRepository.listStoryboardScenes(runId, run.ownerUserId)
        expect(scenes.length).toBe(15)

        const svc = new FlowSceneAndBrollService()
        for (const s of scenes) {
          const sceneId = String(s.attributes?.sceneId ?? `S${s.sceneNumber}`)
          const plan = svc.prepareSceneFrameDispatchPlan({
            ownerUserId: run.ownerUserId,
            projectId: run.projectId,
            runId,
            sceneNumber: s.sceneNumber,
            sceneId,
            prompt: s.flowPrompt ?? '',
          })
          expect(plan.allowed, `${sceneId}: ${!plan.allowed ? plan.message : ''}`).toBe(true)
          if (plan.allowed) {
            expect(plan.deferredByLimit.length).toBe(0)
            expect(plan.promptBinding.orphanAliasesRemoved.length).toBe(0)
          }
        }
      } finally {
        try {
          closeDatabase()
        } catch {
          /* ignore */
        }
        fs.rmSync(tmpDir, { recursive: true, force: true })
      }
    },
    60_000,
  )

  it.skipIf(process.env.ATLAS_RUN_LIVE_PILOT_P08 !== '1')(
    'LIVE PILOT P08: generates all 15 performance first-frames (Nano Banana 2.1, 0 credits, Codex multimodal QC, Images-First barrier stop)',
    async () => {
      delete process.env.OPENAI_API_KEY
      const pilotRoot = 'D:\\Projetos\\AtlasStudio-Lab-Pilot\\pilot-2026-12-06'
      const userDataDir = path.join(pilotRoot, 'user-data')
      const workspaceDir = path.join(pilotRoot, 'workspace')
      const evidencePath = path.join(pilotRoot, 'evidence', 'p08-scene-frames-execution.json')
      const runId = 'b94c31c7-4644-45c9-9343-06e90cc27883'

      pilotUserDataRoot = userDataDir
      const { initDatabase, closeDatabase, flushDatabasePersist } = await import('../../db/database')
      const { aiStudioRepository } = await import('../../repositories/aiStudioRepository')
      const { projectRepository } = await import('../../repositories/projectRepository')
      const { FlowPilotHttpProvider } = await import('../flow/video/FlowPilotHttpProvider')
      const { FlowDispatchGovernor } = await import('../flow/FlowDispatchGovernor')
      const { FlowSceneAndBrollService } = await import('./FlowSceneAndBrollService')
      const { SceneFrameBatchService } = await import('./SceneFrameBatchService')
      const { AtlasToolsExecutor } = await import('./AtlasToolsExecutor')
      const { CodexService } = await import('../codex/CodexService')
      const { CodexRuntimeManager } = await import('../codex/CodexRuntimeManager')
      const { AiStudioStructuredAiRouter } = await import('./AiStudioStructuredAiRouter')
      const { AntigravityReferenceVisualQcService } = await import('./ReferenceVisualQcService')
      const { SingerIdentityTraitsService } = await import('./singerIdentityTraits')
      const { isImageFileDecodable } = await import('./imageDecodability')
      const { sharedFlowStageTimings } = await import('../flow/flowStageTimings')

      await initDatabase(workspaceDir)
      const wallStartMs = Date.now()
      let unexpectedVideoReleaseCount = 0

      try {
        const run = aiStudioRepository.getRun(runId)!
        expect(run).toBeTruthy()
        const project = projectRepository.get(run.projectId)!
        expect(project).toBeTruthy()
        const projectRootDir = path.resolve(project.projectFolderPath!)

        const provider = new FlowPilotHttpProvider(() => ({ httpUrl: 'http://127.0.0.1:47820' }))
        const healthBeforeResp = await fetch('http://127.0.0.1:47820/health')
        expect(healthBeforeResp.ok).toBe(true)
        const healthBefore = (await healthBeforeResp.json()) as {
          ok: boolean
          version?: string
          atlasCompat?: { hookVersion?: string; unmatchedRules?: unknown[] }
        }
        expect(healthBefore.ok).toBe(true)
        const creditsBeforeRes = await provider.getCredits(true).catch(() => null)
        const flowBalanceBefore = creditsBeforeRes?.flowBalance?.credits ?? null
        const ledgerBefore = aiStudioRepository.listCostLedgerByRun(runId)

        console.log(
          `[P08 LIVE] Start | FlowPilot=${healthBefore.version} hook=${healthBefore.atlasCompat?.hookVersion} | balanceBefore=${flowBalanceBefore} | ledgerBefore=${ledgerBefore.length}`,
        )

        const codexService = new CodexService({
          workspaceRoot: projectRootDir,
          getWindow: () => null,
          runtimeManager: new CodexRuntimeManager({ getWindow: () => null }),
        })
        await codexService.healthCheck()
        const aiRouter = new AiStudioStructuredAiRouter({ codexService })
        const traitsService = new SingerIdentityTraitsService({ aiRouter })
        const qcService = new AntigravityReferenceVisualQcService(undefined, traitsService, aiRouter)

        const flowSceneService = new FlowSceneAndBrollService({
          provider,
          serviceManager: {
            isHealthy: async () => true,
            ensureStarted: async () => ({ started: false, alreadyRunning: true }),
          },
          sceneFrameQc: qcService,
          verifyDomSelectorsOnStart: true,
        })
        const executor = new AtlasToolsExecutor({ flowSceneService })

        let lastLoggedSignature = ''
        const batchSvc = new SceneFrameBatchService({
          executor,
          governor: new FlowDispatchGovernor(),
          sceneFrameQc: qcService,
          callbacks: {
            ensureProjectWorkspaceFolder: () => projectRootDir,
            syncOfficialSingerSheet: () => undefined,
            onImageBarrierSatisfied: () => {
              unexpectedVideoReleaseCount += 1
            },
            onBatchUpdated: (b) => {
              const sig = `${b.status}|app=${b.approvedCount}|gen=${b.generatedCount}|rej=${b.rejectedCount}|cur=${b.currentSceneId ?? '-'}|phase=${b.currentPhase ?? '-'}`
              if (sig !== lastLoggedSignature) {
                lastLoggedSignature = sig
                const elapsedSec = ((Date.now() - wallStartMs) / 1000).toFixed(1)
                const lastAct = b.recentActivity?.[0]?.message ?? b.currentStageLabel
                console.log(`[P08 LIVE +${elapsedSec}s] ${sig} :: ${lastAct}`)
              }
            },
          },
        })

        const canaryList = (process.env.ATLAS_P08_CANARY_SCENES ?? '')
          .split(',')
          .map((s) => s.trim().toUpperCase())
          .filter(Boolean)

        if (canaryList.length > 0) {
          const allScenes = aiStudioRepository.listStoryboardScenes(runId, run.ownerUserId)
          for (const targetSid of canaryList) {
            const s = allScenes.find((sc) => String(sc.attributes?.sceneId ?? '').toUpperCase() === targetSid)
            if (!s) continue
            const attrs = (s.attributes ?? {}) as Record<string, unknown>
            console.log(`[P08 CANARY] Generating ${targetSid} (#${s.sceneNumber})...`)
            const env = await flowSceneService.generateSceneInitialFrame({
              requestId: `p08-canary-${targetSid}-${Date.now()}`,
              ownerUserId: run.ownerUserId,
              projectId: run.projectId,
              runId,
              sceneNumber: s.sceneNumber,
              sceneId: targetSid,
              prompt: s.flowPrompt ?? '',
              pertinentRefIds: Array.isArray(attrs.referenceIds) ? (attrs.referenceIds as string[]) : undefined,
              sceneCategory: String(attrs.category ?? 'VOCAL_PERFORMANCE') as any,
              participants: Array.isArray(attrs.participants) ? (attrs.participants as string[]) : undefined,
              instruments: Array.isArray(attrs.instruments) ? (attrs.instruments as string[]) : undefined,
              imageModel: 'Nano Banana 2.1',
              aspectRatio: '16:9',
              uploadRightsConsented: true,
              expectedFreeOnly: true,
              maxCreditsPerJob: 0,
              autoApproveOnQcPass: true,
              verifyDomSelectors: true,
            })
            flushDatabasePersist()
            const asset = (env.data as { asset?: { localPath?: string; version?: number; approvalStatus?: string; qcReport?: Record<string, unknown> } } | undefined)?.asset
            console.log(
              `[P08 CANARY] ${targetSid} DONE | status=${env.status} | v=${asset?.version} | approval=${asset?.approvalStatus} | qc=${asset?.qcReport?.decision}/${asset?.qcReport?.overallScore} | path=${asset?.localPath} | err=${env.error?.code ?? 'none'}`,
            )
            if (Array.isArray(asset?.qcReport?.rejectionReasons) && asset!.qcReport!.rejectionReasons.length > 0) {
              console.log(`[P08 CANARY] ${targetSid} QC REASONS:`, (asset!.qcReport!.rejectionReasons as string[]).join(' || '))
            }
          }
          return
        }

        await batchSvc.startBatch({
          runId,
          ownerUserId: run.ownerUserId,
          approvalMode: 'autonomous',
          autoChainBrollVideos: false,
          stopAtImageBarrier: true,
          maxCreditsPerJob: 0,
          maxRetriesPerScene: 3,
        })

        // Poll up to 40 minutes for all 15 frames + parallel Codex multimodal QC
        const maxWaitMs = 40 * 60_000
        while (Date.now() - wallStartMs < maxWaitMs) {
          const cur = batchSvc.getReconciledBatch(runId, run.ownerUserId)
          if (cur && cur.status !== 'running') break
          await new Promise((r) => setTimeout(r, 2_000))
        }

        // If any scene has a newer trailing `pending` frame (e.g., I01 v5 after user-approved v4), evaluate it with real Codex QC
        const scenesAfterBatch = aiStudioRepository.listStoryboardScenes(runId, run.ownerUserId)
        const assetsAfterBatch = aiStudioRepository.listSceneAssetsByRun(runId, run.ownerUserId)
        for (const sc of scenesAfterBatch) {
          const frames = assetsAfterBatch
            .filter((a) => a.sceneNumber === sc.sceneNumber && a.assetRole === 'frame_image')
            .sort((a, b) => a.version - b.version)
          const newest = frames[frames.length - 1]
          if (newest && newest.approvalStatus === 'pending' && newest.localPath && fs.existsSync(newest.localPath)) {
            const sid = String(sc.attributes?.sceneId ?? `S${sc.sceneNumber}`)
            console.log(`[P08 LIVE] Evaluating trailing pending frame ${sid} v${newest.version}...`)
            const plan = flowSceneService.prepareSceneFrameDispatchPlan({
              ownerUserId: run.ownerUserId,
              projectId: run.projectId,
              runId,
              sceneNumber: sc.sceneNumber,
              sceneId: sid,
              prompt: newest.promptUsed || sc.flowPrompt || '',
            })
            if (plan.allowed) {
              const bible = aiStudioRepository.getLatestVisualBible(runId, run.ownerUserId)
              const qcRes = await qcService.evaluateSceneFrameImage({
                projectRootDir,
                runId,
                sceneId: sid,
                sceneNumber: sc.sceneNumber,
                sceneCategory: plan.resolvedSceneCategory,
                version: newest.version,
                generatedImagePath: newest.localPath,
                generatedSha256: newest.sha256 || '',
                promptUsed: newest.promptUsed || sc.flowPrompt || '',
                framing: plan.sceneMeta.framing,
                cameraAngle: plan.sceneMeta.cameraAngle,
                spatialPosition: plan.sceneMeta.spatialPosition,
                participants: plan.sceneMeta.participants,
                instruments: plan.sceneMeta.instruments,
                sceneQcCriteria: plan.sceneMeta.sceneQcCriteria,
                referenceIngredients: plan.selectedIngredients,
                visualBible: bible?.document ?? null,
                artistProfile: plan.selectedArtistProfile,
              })
              aiStudioRepository.updateSceneAssetReview({
                assetId: newest.id,
                approvalStatus: qcRes.report.decision === 'approved' ? 'approved' : 'rejected',
                qcReport: qcRes.report as unknown as Record<string, unknown>,
              })
              console.log(
                `[P08 LIVE] Trailing pending ${sid} v${newest.version} QC -> ${qcRes.report.decision}/${qcRes.report.overallScore}`,
              )
            }
          }
        }

        flushDatabasePersist()

        const wallDurationMs = Date.now() - wallStartMs
        const finalBatch = batchSvc.getReconciledBatch(runId, run.ownerUserId)!
        const finalRun = aiStudioRepository.getRun(runId)!
        const finalScenes = aiStudioRepository.listStoryboardScenes(runId, run.ownerUserId)
        const allAssets = aiStudioRepository.listSceneAssetsByRun(runId, run.ownerUserId)
        const ledgerAfter = aiStudioRepository.listCostLedgerByRun(runId)
        const newLedgerRows = ledgerAfter.slice(ledgerBefore.length)
        const creditsSpent = newLedgerRows.reduce((acc, r) => acc + (r.actualCredits ?? 0), 0)
        const usdSpent = newLedgerRows.reduce((acc, r) => acc + (r.actualUsd ?? 0), 0)
        const creditsAfterRes = await provider.getCredits(true).catch(() => null)
        const flowBalanceAfter = creditsAfterRes?.flowBalance?.credits ?? null
        let rawHealthJson: Record<string, unknown> | null = null
        try {
          const resp = await fetch('http://127.0.0.1:47820/health')
          if (resp.ok) rawHealthJson = (await resp.json()) as Record<string, unknown>
        } catch {
          /* ignore */
        }

        const sceneSummaries = finalScenes.map((s) => {
          const sid = String(s.attributes?.sceneId ?? `S${s.sceneNumber}`)
          const frameAssets = allAssets
            .filter((a) => a.sceneNumber === s.sceneNumber && a.assetRole === 'frame_image')
            .sort((a, b) => a.version - b.version)
          const latest = frameAssets[frameAssets.length - 1] ?? null
          const decodable = latest?.localPath ? isImageFileDecodable(latest.localPath) : null
          const qc = (latest?.qcReport ?? null) as Record<string, unknown> | null
          const singerGate = (qc?.singerIdentityGate ?? null) as Record<string, unknown> | null
          const stageGate = (qc?.stageAndConcertIntegrityGate ?? null) as Record<string, unknown> | null
          const itemState = finalBatch.items[String(s.sceneNumber)]
          return {
            sceneNumber: s.sceneNumber,
            sceneId: sid,
            category: String(s.attributes?.category ?? ''),
            attempts: itemState?.attempts ?? frameAssets.length,
            batchItemStatus: itemState?.status ?? null,
            versionsCount: frameAssets.length,
            latestVersion: latest?.version ?? 0,
            approvalStatus: latest?.approvalStatus ?? null,
            modelUsed: latest?.modelUsed ?? null,
            creditsUsed: latest?.creditsUsed ?? null,
            externalJobId: latest?.externalJobId ?? null,
            localPath: latest?.localPath ?? null,
            relativePath: latest?.relativePath ?? null,
            fileSize: latest?.fileSize ?? 0,
            width: latest?.width ?? 0,
            height: latest?.height ?? 0,
            sha256: latest?.sha256 ?? null,
            decodable: decodable?.decodable ?? false,
            decodableFormat: decodable?.format ?? null,
            decodableReason: decodable?.reason ?? null,
            qcDecision: qc?.decision ?? null,
            qcState: qc?.qcState ?? null,
            qcScore: qc?.overallScore ?? null,
            qcInspectedBy: qc?.inspectedBy ?? null,
            qcArtistDecharacterized: qc?.artistDecharacterized ?? null,
            singerIdentityScore: singerGate?.identityScore ?? null,
            singerIdentityPassed: singerGate?.passed ?? null,
            stageGatePassed: stageGate?.passed ?? null,
            qcSummary: qc?.summary ?? null,
            qcRejectionReasons: qc?.rejectionReasons ?? [],
            stageTimestamps: itemState?.stageTimestamps ?? null,
            allVersions: frameAssets.map((a) => ({
              version: a.version,
              approvalStatus: a.approvalStatus,
              localPath: a.localPath,
              externalJobId: a.externalJobId,
              modelUsed: a.modelUsed,
              creditsUsed: a.creditsUsed,
              qcDecision: (a.qcReport as Record<string, unknown> | null)?.decision ?? null,
              qcScore: (a.qcReport as Record<string, unknown> | null)?.overallScore ?? null,
              qcReasons: (a.qcReport as Record<string, unknown> | null)?.rejectionReasons ?? [],
            })),
          }
        })

        const brollVideoAssets = allAssets.filter((a) => a.assetRole === 'broll_video')
        const lipsyncVideoAssets = allAssets.filter((a) => a.assetRole === 'lipsync_video')
        const report = {
          executedAt: new Date().toISOString(),
          wallDurationMs,
          runId,
          projectId: run.projectId,
          backupFile: path.join(pilotRoot, 'evidence', 'atlas-studio-pre-p08-frames.db.bak'),
          flowPilotVersion: (rawHealthJson?.version as string | undefined) ?? healthBefore.version ?? null,
          flowPilotHookVersion: (rawHealthJson?.atlasCompat as Record<string, unknown> | undefined)?.hookVersion ?? null,
          flowBalanceBefore,
          flowBalanceAfter,
          ledgerCountBefore: ledgerBefore.length,
          ledgerCountAfter: ledgerAfter.length,
          newLedgerEntriesCount: newLedgerRows.length,
          creditsSpent,
          usdSpent,
          unexpectedVideoReleaseCount,
          brollVideoAssetsCount: brollVideoAssets.length,
          lipsyncVideoAssetsCount: lipsyncVideoAssets.length,
          batchSummary: {
            batchId: finalBatch.batchId,
            status: finalBatch.status,
            currentPhase: finalBatch.currentPhase,
            currentStageLabel: finalBatch.currentStageLabel,
            totalTargets: finalBatch.totalTargets,
            approvedCount: finalBatch.approvedCount,
            generatedCount: finalBatch.generatedCount,
            rejectedCount: finalBatch.rejectedCount,
            pendingCount: finalBatch.pendingCount,
            imagesGeneratedInBatch: finalBatch.imagesGeneratedInBatch,
            creditsUsedInBatch: finalBatch.creditsUsedInBatch,
            elapsedMs: finalBatch.elapsedMs,
          },
          storyboardPhaseState: finalRun.storyboardPhaseState ?? null,
          atlasStageTimings: sharedFlowStageTimings.getSnapshot(50),
          flowPilotHealthTelemetry:
            (rawHealthJson as Record<string, unknown> | null)?.atlasConcurrency ??
            (rawHealthJson as Record<string, unknown> | null)?.telemetry ??
            null,
          scenes: sceneSummaries,
        }

        fs.mkdirSync(path.dirname(evidencePath), { recursive: true })
        fs.writeFileSync(evidencePath, JSON.stringify(report, null, 2), 'utf8')
        console.log(
          `[P08 LIVE DONE] wallSec=${(wallDurationMs / 1000).toFixed(1)} | batchStatus=${finalBatch.status} | approved=${finalBatch.approvedCount}/${finalBatch.totalTargets} | barrier=${finalRun.storyboardPhaseState?.barrier.satisfied} | creditsSpent=${creditsSpent} | balance=${flowBalanceBefore}->${flowBalanceAfter} | unexpectedVideoRelease=${unexpectedVideoReleaseCount}`,
        )

        expect(creditsSpent).toBe(0)
        expect(usdSpent).toBe(0)
        expect(unexpectedVideoReleaseCount).toBe(0)
        expect(brollVideoAssets.length).toBe(0)
        expect(lipsyncVideoAssets.length).toBe(0)
      } finally {
        try {
          flushDatabasePersist()
        } catch {
          /* ignore */
        }
        try {
          closeDatabase()
        } catch {
          /* ignore */
        }
      }
    },
    45 * 60_000,
  )
})
