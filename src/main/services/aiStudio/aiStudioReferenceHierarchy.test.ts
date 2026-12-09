import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppDatabase } from '../../db/database'
import { createIsolatedTestDb } from './aiStudioTestDb'

let activeDb: AppDatabase | null = null
let tempRoot = ''

vi.mock('../../db/database', () => ({
  getDb: () => {
    if (!activeDb) throw new Error('Test DB not initialized')
    return activeDb
  },
  flushDatabasePersist: () => undefined,
}))

vi.mock('../../paths', () => ({
  getUserDataPath: () => tempRoot || os.tmpdir(),
  getDatabasePath: () => path.join(tempRoot || os.tmpdir(), 'atlas-test-hierarchy.db'),
}))

import { AtlasToolsExecutor } from './AtlasToolsExecutor'
import { AiStudioProductionOrchestrator } from './AiStudioProductionOrchestrator'
import { AiStudioArtDirectionService } from './AiStudioArtDirectionService'
import { FlowReferenceGenerationService } from './FlowReferenceGenerationService'
import type { ReferenceVisualQcEvaluator } from './ReferenceVisualQcService'
import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { channelRepository } from '../../repositories/channelRepository'
import { projectRepository } from '../../repositories/projectRepository'
import type { AntigravityService } from '../antigravity/AntigravityService'
import { selectFlowIngredientsWithHierarchy } from '../../../shared/aiStudio/flowIngredientHierarchy'
import { syncPermanentIdentityRootsInGraph } from './permanentIdentityGraphSync'

const PNG_1X1 = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
  'hex',
)

function writeUniquePng(filePath: string, tag: string): { path: string; sha256: string } {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  const buf = Buffer.concat([PNG_1X1, Buffer.from(`<!--${tag}-->`)])
  fs.writeFileSync(filePath, buf)
  return {
    path: filePath,
    sha256: crypto.createHash('sha256').update(buf).digest('hex'),
  }
}

function makeFakeAntigravity(memberNames: string[]): AntigravityService {
  return {
    async initialize() {
      return {
        connected: true,
        authenticated: true,
        authState: 'connected',
        version: '1.5.19',
        runtimePath: 'agy.exe',
        message: 'ok',
        lastCheckedAt: new Date().toISOString(),
      }
    },
    async runAiStudioStructuredStep(opts: { schemaFile: string; prompt: string }) {
      if (opts.schemaFile.includes('art-direction-bible')) {
        return {
          visualConceptSummary: 'Sessão acústica em madeira freijó sob chuva suave.',
          geographyAndFloorPlan: 'Sala freijó com estante oeste, tapete circular central e vidraça chuvosa leste.',
          materialsAndPalette: ['madeira freijó', 'lã crua', 'latão fosco'],
          lightingDirection: 'Luz fria 5600K da janela equilibrada por luminárias quentes 2700K.',
          plausibleOpticsAndFramings: ['50mm f/2.0 no cantor', '35mm f/2.8 na banda'],
          singerWardrobeLook: 'Suéter azul-ardósia inédito sobre camiseta branca exibindo a tatuagem no pescoço esquerdo.',
          participatingRegisteredMembers: memberNames.map((name, i) => ({
            memberName: name,
            wardrobeLook: `Novo figurino exclusivo da produção para ${name} (camisa linho clara e calça grafite).`,
            instrumentInSong: i === 0 ? 'Violão acústico sunburst' : 'Violão acústico preto',
            stagePosition: i === 0 ? 'Esquerda (10h)' : 'Direita (2h)',
          })),
          microphoneSpec: {
            needed: true,
            label: 'Microfone Condensador Vintage Escovado',
            description: 'Condensador níquel fosco em pedestal fino abaixo do queixo.',
          },
          instrumentsAndLineupNote: 'Apenas integrantes oficiais cadastrados.',
          stagePositionsRule: 'Cantor no centro; banda posicionada em arco.',
          cameraRules: ['Medium Close-Up limpo no cantor'],
          continuityRules: ['Preservar identidade oficial e figurinos novos da Bíblia Visual'],
          primaryScenarioLabel: 'Ateliê-Biblioteca Freijó',
          scenarioPerspectives: [
            { slug: 'p1', label: 'Persp 1', cameraAngleDescription: 'Frontal' },
            { slug: 'p2', label: 'Persp 2', cameraAngleDescription: 'Esquerda' },
            { slug: 'p3', label: 'Persp 3', cameraAngleDescription: 'Direita' },
            { slug: 'p4', label: 'Persp 4', cameraAngleDescription: 'Contraplano' },
          ],
          complementaryRefs: [],
        }
      }
      const refMatches = [...opts.prompt.matchAll(/refId="([^"]+)"/g)].map((m) => m[1]!)
      return {
        prompts: refMatches.map((refId) => ({
          refId,
          plannedPrompt: `Photorealistic 35mm cinema still for ${refId} wearing the new production wardrobe from the Visual Bible, never copying permanent sheet clothes, strict facial/tattoo/instrument continuity, no text.`,
          plannedPromptPtSummary: `Referência ${refId} com novos figurinos e identidade oficial preservada.`,
          continuityRules: [`Preservar identidade oficial para ${refId}`],
        })),
      }
    },
  } as unknown as AntigravityService
}

interface CapturedFlowSubmission {
  sceneId: string
  prompt: string
  referencePaths: string[]
  referenceNames: string[]
  referenceHashes: Array<string | null>
}

function makeMockFlow(opts?: { maxReferenceImages?: number }) {
  const submissions: CapturedFlowSubmission[] = []
  let balance = 10000
  const service = new FlowReferenceGenerationService({
    pollIntervalMs: 5,
    maxPollTimeoutMs: 5_000,
    verifyDomSelectorsOnStart: false,
    serviceManager: {
      isHealthy: async () => true,
      ensureStarted: async () => ({
        started: false,
        alreadyRunning: true,
        installDir: null,
        logPath: null,
      }),
    },
    provider: {
      id: 'flowpilot-hierarchy-mock',
      label: 'FlowPilot Hierarchy Mock',
      async capabilities() {
        return {
          providerId: 'flowpilot-hierarchy-mock',
          connected: true,
          signedIn: true,
          supportsCancelJob: true,
          supportsQueuedCancelOnly: true,
          requiresFlowProjectSelection: true,
          requiresUploadRightsConsent: true,
          acceptUploadRights: false,
          maxReferenceImages: opts?.maxReferenceImages ?? 10,
          maxReferenceSizeBytes: 25 * 1024 * 1024,
          supportedReferenceMimeTypes: ['image/png', 'image/jpeg', 'image/webp'],
          supportsPriority: false,
          priorities: [],
          directVideo: { supported: false, supportsReferenceImages: false, models: [], durations: [], aspectRatios: [] },
          image: {
            supported: true,
            supportsReferenceImages: true,
            models: [{ id: 'Nano Banana Pro', label: 'Nano Banana Pro', credits: 5, aspectRatios: ['16:9', '1:1'] }],
            aspectRatios: ['16:9', '1:1'],
            maxVariants: 4,
          },
          imageToVideo: { supported: false, supportsReferenceImages: false, models: [], durations: [], aspectRatios: [] },
          credits: { flowBalance: { credits: balance } },
        }
      },
      async getCredits() {
        return { flowBalance: { credits: balance } }
      },
      async listFlowProjects() {
        return []
      },
      async submitImage(req) {
        balance = Math.max(0, balance - 5)
        const id = `fp-h-${submissions.length + 1}`
        submissions.push({
          sceneId: req.sceneId,
          prompt: req.prompt,
          referencePaths: (req.references ?? []).map((r) => path.resolve(r.localPath)),
          referenceNames: (req.references ?? []).map((r) => path.basename(r.localPath)),
          referenceHashes: (req.references ?? []).map((r) => r.fileHash ?? null),
        })
        return {
          externalJobId: id,
          acceptedAt: new Date().toISOString(),
          resolvedFlowProjectId: 'flow-proj-h',
          resolvedFlowProjectTitle: req.flowNewProjectTitle ?? 'Atlas AI Studio — Hierarquia',
        }
      },
      async submitVideo() {
        throw new Error('Veo não deve ser chamado')
      },
      async getJob(externalJobId) {
        return {
          externalJobId,
          status: 'completed',
          stageLabel: 'Concluído',
          creditsUsed: 5,
          assets: [
            {
              id: `media-${externalJobId}`,
              kind: 'image',
              mimeType: 'image/png',
              downloadUrl: `http://127.0.0.1/${externalJobId}.png`,
              metadata: { mediaId: `media-${externalJobId}`, modelUsed: 'Nano Banana Pro' },
            },
          ],
        }
      },
      async downloadAsset(asset, destPath) {
        fs.mkdirSync(path.dirname(destPath), { recursive: true })
        const payload = Buffer.concat([PNG_1X1, Buffer.from(`<!--out-${asset.id}-->`)])
        fs.writeFileSync(destPath, payload)
        return { filePath: destPath, mimeType: 'image/png', sizeBytes: payload.length }
      },
      async cancelJob() {
        return { cancelled: true }
      },
      async ensureSafeAcceptUploadRightsFalse() {
        return false
      },
    },
  })
  return { service, submissions }
}

const approveAllQc: ReferenceVisualQcEvaluator = {
  async evaluateReferenceImage(input) {
    return {
      report: {
        inspectedAt: new Date().toISOString(),
        inspectedVersion: input.node.currentVersion,
        inspectedSha256: input.generatedSha256,
        decision: 'approved',
        overallScore: 94,
        summary: 'Aprovado no teste de hierarquia.',
        rejectionReasons: [],
        checkedCriteria: [],
        inspectedBy: 'antigravity_multimodal_qc',
        attemptNumber: input.attemptNumber,
      },
      correctedPrompt: null,
    }
  },
}

describe('Hierarquia Obrigatória de Referências Visuais Enviadas ao Google Flow (Integrada à Etapa 4C)', () => {
  let tmpDir: string
  const owner = 'user_mathias_hierarchy_test'

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-ref-hierarchy-'))
    tempRoot = tmpDir
    activeDb = await createIsolatedTestDb()
  })

  afterEach(() => {
    activeDb = null
    tempRoot = ''
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  it('prioriza CharacterSheet do cantor e CharacterSheet individual de cada músico (nunca foto facial quando existe ficha completa), usa BandSheet consolidada + novos looks na banda coletiva e registra auditoria completa (nome, tipo, origem e hash)', async () => {
    const channel = channelRepository.create({
      name: 'Daniel de Jesus',
      description: 'Artista oficial',
      channelType: 'music',
    })

    // Pranchas e fotos oficiais
    const singerSheet = writeUniquePng(path.join(tmpDir, 'singer', 'CharacterSheet_Daniel.png'), 'SINGER_FULL_SHEET')
    const singerFace = writeUniquePng(path.join(tmpDir, 'singer', 'daniel_rosto_legado.jpg'), 'SINGER_FACE_ONLY')
    const bandSheet = writeUniquePng(path.join(tmpDir, 'band', 'BandSheet_5_Integrantes.png'), 'BAND_SHEET_CONSOLIDATED')

    // Caio Moreira POSSUI CharacterSheet individual completo + foto facial + recorte facial
    const caioSheet = writeUniquePng(path.join(tmpDir, 'musicians', 'prancha-de-referencia-de-caio-moreira.png'), 'CAIO_FULL_SHEET')
    const caioPrimaryFace = writeUniquePng(path.join(tmpDir, 'musicians', 'caio-rosto-individual.png'), 'CAIO_FACE_PRIMARY')
    const caioCropFace = writeUniquePng(path.join(tmpDir, 'musicians', 'caio-crop-face.png'), 'CAIO_FACE_CROP')

    // Lucas Ribeiro NÃO possui CharacterSheet individual -> deve usar fallback corpo+instrumento + reforço facial!
    const lucasBody = writeUniquePng(path.join(tmpDir, 'musicians', 'lucas-body-instrument.png'), 'LUCAS_BODY_INST')
    const lucasCropFace = writeUniquePng(path.join(tmpDir, 'musicians', 'lucas-face-crop.png'), 'LUCAS_FACE_CROP')

    aiStudioRepository.upsertArtistProfile({
      ownerUserId: owner,
      channelId: channel.id,
      stageName: 'Daniel de Jesus',
      formationType: 'band',
      permanentCharacterSheetPath: singerSheet.path,
      primaryOfficialImagePath: singerFace.path,
      permanentBandSheetPath: bandSheet.path,
      bandMembers: [
        {
          id: 'bm-caio',
          name: 'Caio Moreira',
          musicalRole: 'Violeiro 1',
          instrument: 'Violão acústico sunburst',
          officialInstrument: 'Violão acústico sunburst',
          primaryImagePath: caioPrimaryFace.path,
          characterSheetPath: caioSheet.path,
          extractedFaceCropPath: caioCropFace.path,
          extractedBodyInstrumentCropPath: null,
          basePhotoPaths: [caioPrimaryFace.path, caioSheet.path, caioCropFace.path],
          activeInDefaultLineup: true,
        },
        {
          id: 'bm-lucas',
          name: 'Lucas Ribeiro',
          musicalRole: 'Violeiro 2',
          instrument: 'Violão acústico preto',
          officialInstrument: 'Violão acústico preto',
          primaryImagePath: lucasCropFace.path,
          characterSheetPath: null,
          extractedFaceCropPath: lucasCropFace.path,
          extractedBodyInstrumentCropPath: lucasBody.path,
          basePhotoPaths: [lucasCropFace.path, lucasBody.path],
          activeInDefaultLineup: true,
        },
      ],
    })

    const project = projectRepository.create({
      name: 'Abba, Pai',
      description: 'Produção acústica.',
      projectType: 'music',
      channelId: channel.id,
      projectFolderPath: null,
    })
    const run = aiStudioRepository.createRun({
      ownerUserId: owner,
      projectId: project.id,
      channelId: channel.id,
      aspectRatio: '16:9',
      imageModel: 'Nano Banana Pro',
      autonomyLevel: 'autonomous_bounded',
    })
    const concept = aiStudioRepository.saveConceptProposal({
      ownerUserId: owner,
      runId: run.id,
      projectId: project.id,
      slotIndex: 2,
      title: 'Abrigo de Madeira',
      format: 'acoustic',
      musicalJustification: '68 BPM',
      summaryScript: 'Sessão acústica.',
      locations: ['Ateliê Freijó'],
      wardrobeLooks: ['Suéter azul-ardósia'],
      bandAndMicSetup: 'Banda acústica + condensador.',
      cinematographyLanguage: '35mm natural.',
      artistMovementDirection: 'Sereno.',
      editingStrategy: 'Cortes lentos.',
      researchReferences: [],
      estimatedResources: { vocalScenes: 8, brollScenes: 4, estimatedFlowCredits: 85, estimatedGpuMinutes: 5 },
    })

    const { service: mockFlow, submissions } = makeMockFlow({ maxReferenceImages: 10 })
    const orchestrator = new AiStudioProductionOrchestrator({
      executor: new AtlasToolsExecutor({ flowRefService: mockFlow }),
      artDirectionService: new AiStudioArtDirectionService(makeFakeAntigravity(['Caio Moreira', 'Lucas Ribeiro'])),
      visualQcService: approveAllQc,
    })

    await orchestrator.approveConcept(run.id, owner, concept.id, 'Aprovado')

    // Simula grafo legado (exatamente como estava "Abba, Pai" antes da correção: perm-musico-caio apontando para foto facial!)
    const rawGraphRec = aiStudioRepository.getVisualDependencyGraph(run.id, owner)!
    const permCaioBefore = rawGraphRec.graph.nodes['perm-musico-caio_moreira']!
    expect(path.resolve(permCaioBefore.currentLocalPath!)).toBe(path.resolve(caioSheet.path))
    // Força regressão legada no DB para provar sincronização automática ao abrir/gerar:
    permCaioBefore.currentLocalPath = caioPrimaryFace.path
    permCaioBefore.currentSha256 = caioPrimaryFace.sha256
    delete rawGraphRec.graph.nodes['perm-banda-sheet']
    rawGraphRec.graph.nodes['ref-03-banda']!.upstreamRefIds = [
      'perm-musico-caio_moreira',
      'perm-musico-lucas_ribeiro',
      'ref-banda-01-caio_moreira',
      'ref-banda-02-lucas_ribeiro',
    ]
    aiStudioRepository.saveVisualDependencyGraph({
      ownerUserId: owner,
      projectId: project.id,
      runId: run.id,
      graph: rawGraphRec.graph,
    })

    // Ao consultar workspace, sincroniza automaticamente Caio -> CharacterSheet individual e restaura perm-banda-sheet -> BandSheet!
    const syncedSnap = orchestrator.getWorkspaceSnapshot(run.id, owner)
    expect(path.resolve(syncedSnap.dependencyGraph!.graph.nodes['perm-musico-caio_moreira']!.currentLocalPath!)).toBe(
      path.resolve(caioSheet.path),
    )
    expect(path.resolve(syncedSnap.dependencyGraph!.graph.nodes['perm-banda-sheet']!.currentLocalPath!)).toBe(
      path.resolve(bandSheet.path),
    )
    expect(syncedSnap.dependencyGraph!.graph.nodes['ref-03-banda']!.upstreamRefIds).toEqual([
      'perm-banda-sheet',
      'ref-banda-01-caio_moreira',
      'ref-banda-02-lucas_ribeiro',
    ])

    // Executa lote completo em Modo Autônomo diretamente (sem exigir autorização financeira por etapa)
    await orchestrator.startReferenceBatch(run.id, owner, {
      approvalMode: 'autonomous',
    })
    for (let i = 0; i < 200; i += 1) {
      const s = orchestrator.getWorkspaceSnapshot(run.id, owner)
      if (s.referenceBatch && s.referenceBatch.status !== 'running') break
      await new Promise((r) => setTimeout(r, 25))
    }

    const doneSnap = orchestrator.getWorkspaceSnapshot(run.id, owner)
    expect(doneSnap.referenceBatch?.status).toBe('completed')

    const stripContentHashSuffix = (name: string) => name.replace(/_h[0-9a-f]{12}(\.[^.]+)$/i, '$1')

    // 1. Auditoria EFETIVAMENTE enviada ao Flow para o cantor (`ref-01-cantor`)
    const singerSub = submissions.find((s) => s.sceneId === 'ref-01-cantor')!
    expect(singerSub.referenceNames.map(stripContentHashSuffix)).toEqual(['CharacterSheet_Daniel.png'])
    expect(singerSub.referenceNames.map(stripContentHashSuffix)).not.toContain('daniel_rosto_legado.jpg')

    // 2. Auditoria EFETIVAMENTE enviada ao Flow para Caio Moreira (tem CharacterSheet individual!)
    const caioSub = submissions.find((s) => s.sceneId === 'ref-banda-01-caio_moreira')!
    expect(caioSub.referenceNames.map(stripContentHashSuffix)).toEqual(['prancha-de-referencia-de-caio-moreira.png'])
    expect(caioSub.referenceNames.map(stripContentHashSuffix)).not.toContain('caio-rosto-individual.png')
    expect(caioSub.referenceNames.map(stripContentHashSuffix)).not.toContain('caio-crop-face.png')

    // 3. Auditoria EFETIVAMENTE enviada ao Flow para Lucas Ribeiro (NÃO tem CharacterSheet individual -> fallback corpo+instrumento + reforço facial)
    const lucasSub = submissions.find((s) => s.sceneId === 'ref-banda-02-lucas_ribeiro')!
    expect(lucasSub.referenceNames.map(stripContentHashSuffix)).toEqual(['lucas-body-instrument.png', 'lucas-face-crop.png'])

    // 4. Auditoria EFETIVAMENTE enviada ao Flow para Banda Completa (`ref-03-banda`) -> BandSheet oficial + novos looks aprovados (SEM fotos faciais redundantes!)
    const bandSub = submissions.find((s) => s.sceneId === 'ref-03-banda')!
    expect(stripContentHashSuffix(bandSub.referenceNames[0] ?? '')).toBe('BandSheet_5_Integrantes.png')
    expect(bandSub.referenceNames.some((n) => n.startsWith('ref-banda-01-caio_moreira'))).toBe(true)
    expect(bandSub.referenceNames.some((n) => n.startsWith('ref-banda-02-lucas_ribeiro'))).toBe(true)
    expect(bandSub.referenceNames.map(stripContentHashSuffix)).not.toContain('caio-rosto-individual.png')

    // 5. Auditoria EFETIVAMENTE enviada ao Flow para Plano Geral (`ref-plano-geral-palco`) -> inclui CharacterSheet cantor + BandSheet + cenário + look cantor + banda + microfone!
    const stageSub = submissions.find((s) => s.sceneId === 'ref-plano-geral-palco')!
    expect(stageSub.referenceNames.map(stripContentHashSuffix)).toContain('CharacterSheet_Daniel.png')
    expect(stageSub.referenceNames.map(stripContentHashSuffix)).toContain('BandSheet_5_Integrantes.png')
    expect(stageSub.referenceNames.some((n) => n.startsWith('ref-01-cantor'))).toBe(true)
    expect(stageSub.referenceNames.some((n) => n.startsWith('ref-cenario-principal'))).toBe(true)
    expect(stageSub.referenceNames.some((n) => n.startsWith('ref-03-banda'))).toBe(true)
    expect(stageSub.referenceNames.some((n) => n.startsWith('ref-microfone'))).toBe(true)

    // 6. Auditoria persistida em SQLite (`ai_studio_generation_reference_audits`) com nome, tipo, origem e hash exato!
    expect(doneSnap.generationReferenceAudits.length).toBeGreaterThanOrEqual(5)
    const caioAudit = doneSnap.generationReferenceAudits.find((a) => a.targetRefOrSceneId === 'ref-banda-01-caio_moreira')!
    expect(caioAudit.officialPriorityEnforced).toBe(true)
    expect(caioAudit.crossArtistCheckPassed).toBe(true)
    expect(caioAudit.referencesSent[0]?.fileName).toBe('prancha-de-referencia-de-caio-moreira.png')
    expect(caioAudit.referencesSent[0]?.ingredientType).toBe('musician_character_sheet')
    expect(caioAudit.referencesSent[0]?.origin).toBe('user_official')
    expect(caioAudit.referencesSent[0]?.originalSha256).toBe(caioSheet.sha256)

    const bandAudit = doneSnap.generationReferenceAudits.find((a) => a.targetRefOrSceneId === 'ref-03-banda')!
    expect(bandAudit.referencesSent[0]?.fileName).toBe('BandSheet_5_Integrantes.png')
    expect(bandAudit.referencesSent[0]?.ingredientType).toBe('band_sheet_consolidated')
    expect(bandAudit.referencesSent[0]?.origin).toBe('user_official')
    expect(bandAudit.referencesSent[0]?.originalSha256).toBe(bandSheet.sha256)

    // 7. Cena coletiva com cantor + banda (`scene_frame`) inclui CharacterSheet cantor + BandSheet + Plano Geral aprovado!
    const doneGraph = doneSnap.dependencyGraph!.graph
    const sceneSel = selectFlowIngredientsWithHierarchy({
      targetKind: 'scene_frame',
      targetRefId: 'V05',
      graph: doneGraph,
      artistProfile: doneSnap.artistProfile,
      rawUpstreamSources: [
        {
          sourceRefId: 'ref-01-cantor',
          sourceNodeKind: 'singer_wardrobe',
          localPath: doneGraph.nodes['ref-01-cantor']!.currentLocalPath!,
          sha256: doneGraph.nodes['ref-01-cantor']!.currentSha256!,
          version: 1,
          uploadRightsConsented: true,
        },
        {
          sourceRefId: 'ref-03-banda',
          sourceNodeKind: 'band_ensemble',
          localPath: doneGraph.nodes['ref-03-banda']!.currentLocalPath!,
          sha256: doneGraph.nodes['ref-03-banda']!.currentSha256!,
          version: 1,
          uploadRightsConsented: true,
        },
        {
          sourceRefId: 'ref-cenario-principal',
          sourceNodeKind: 'primary_architecture',
          localPath: doneGraph.nodes['ref-cenario-principal']!.currentLocalPath!,
          sha256: doneGraph.nodes['ref-cenario-principal']!.currentSha256!,
          version: 1,
          uploadRightsConsented: true,
        },
      ],
      promptText: 'Wide shot of [cantor] singing together with [banda] inside [cenario_principal]',
      fileExistsFn: (p) => fs.existsSync(p),
    })
    expect(sceneSel.selected.map((s) => s.ingredientType)).toEqual(
      expect.arrayContaining([
        'singer_character_sheet',
        'band_sheet_consolidated',
        'stage_wide_master',
        'singer_production_look',
        'band_ensemble_production',
      ]),
    )

    // 8. Pranchas oficiais em disco 100% intactas byte a byte
    expect(crypto.createHash('sha256').update(fs.readFileSync(singerSheet.path)).digest('hex')).toBe(singerSheet.sha256)
    expect(crypto.createHash('sha256').update(fs.readFileSync(caioSheet.path)).digest('hex')).toBe(caioSheet.sha256)
    expect(crypto.createHash('sha256').update(fs.readFileSync(bandSheet.path)).digest('hex')).toBe(bandSheet.sha256)
  })

  it('seleciona ingredientes por relevância quando há limitação de quantidade no Google Flow sem descartar silenciosamente identidade oficial, e funciona para artistas solo, duplas e bandas bloqueando mistura entre artistas', async () => {
    // 1. Limite apertado de 3 ingredientes em banda de 5 integrantes -> BandSheet NUNCA é descartada + excedentes registrados em deferredByLimit!
    const bandSheet = writeUniquePng(path.join(tmpDir, 'cap', 'BandSheet.png'), 'CAP_BAND_SHEET')
    const looks = [1, 2, 3, 4, 5].map((i) =>
      writeUniquePng(path.join(tmpDir, 'cap', `ref-banda-0${i}.png`), `CAP_LOOK_${i}`),
    )
    const capProfile = {
      id: 'prof-cap',
      channelId: 'ch-cap',
      stageName: 'Banda Teste',
      formationType: 'band' as const,
      permanentBandSheetPath: bandSheet.path,
      facialIdentityNotes: '',
      bodyAndAgeNotes: '',
      distinctiveMarks: '',
      basePhotoPaths: [],
      bandMembers: [],
      durablePreferences: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    }
    const capGraph = {
      projectId: 'p1',
      runId: 'r1',
      schemaVersion: '1.0.0' as const,
      nodes: {
        'ref-03-banda': {
          refId: 'ref-03-banda',
          bracketTag: '[banda]',
          label: 'Banda Completa',
          chainKind: 'band_chain' as const,
          nodeKind: 'band_ensemble' as const,
          entityKey: 'ensemble:p1:banda',
          upstreamRefIds: looks.map((_, i) => `ref-banda-0${i + 1}`),
          dependentRefIds: [],
          dependentSceneIds: [],
          status: 'planned' as const,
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
          updatedAt: new Date().toISOString(),
        },
      },
      scenes: {},
      updatedAt: new Date().toISOString(),
    }

    const capped = selectFlowIngredientsWithHierarchy({
      targetKind: 'reference_image',
      targetRefId: 'ref-03-banda',
      targetNodeKind: 'band_ensemble',
      graph: capGraph,
      artistProfile: capProfile,
      rawUpstreamSources: looks.map((l, i) => ({
        sourceRefId: `ref-banda-0${i + 1}`,
        sourceNodeKind: 'musician_wardrobe',
        localPath: l.path,
        sha256: l.sha256,
        version: 1,
        uploadRightsConsented: true,
      })),
      maxIngredients: 3,
      fileExistsFn: (p) => fs.existsSync(p),
    })

    expect(capped.selected.length).toBe(3)
    expect(capped.selected[0]?.ingredientType).toBe('band_sheet_consolidated')
    expect(capped.selected[0]?.mandatoryOfficialIdentity).toBe(true)
    expect(capped.officialIdentityPreserved).toBe(true)
    expect(capped.deferredByLimit.length).toBe(3)
    expect(capped.warnings.some((w) => w.includes('FLOW_INGREDIENT_LIMIT_APPLIED'))).toBe(true)

    // 2. Artista Solo + Dupla + Bloqueio de contaminação entre artistas diferentes
    const chSolo = channelRepository.create({ name: 'Ana Clara Solo', description: 'Solo', channelType: 'music' })
    const chOther = channelRepository.create({ name: 'Outro Cantor Estranho', description: 'Outro', channelType: 'music' })
    const anaSheet = writeUniquePng(path.join(tmpDir, 'solo', 'CharacterSheet_Ana.png'), 'ANA_SHEET')
    const otherSheet = writeUniquePng(path.join(tmpDir, 'other', 'CharacterSheet_Outro.png'), 'OTHER_SHEET')

    aiStudioRepository.upsertArtistProfile({
      ownerUserId: owner,
      channelId: chSolo.id,
      stageName: 'Ana Clara Solo',
      formationType: 'solo',
      permanentCharacterSheetPath: anaSheet.path,
      bandMembers: [],
    })
    aiStudioRepository.upsertArtistProfile({
      ownerUserId: owner,
      channelId: chOther.id,
      stageName: 'Outro Cantor Estranho',
      formationType: 'solo',
      permanentCharacterSheetPath: otherSheet.path,
      bandMembers: [],
    })

    const projSolo = projectRepository.create({
      name: 'Canção Solo',
      description: 'Solo',
      projectType: 'music',
      channelId: chSolo.id,
      projectFolderPath: null,
    })
    const runSolo = aiStudioRepository.createRun({
      ownerUserId: owner,
      projectId: projSolo.id,
      channelId: chSolo.id,
      aspectRatio: '16:9',
      imageModel: 'Nano Banana Pro',
    })
    const conceptSolo = aiStudioRepository.saveConceptProposal({
      ownerUserId: owner,
      runId: runSolo.id,
      projectId: projSolo.id,
      slotIndex: 1,
      title: 'Palco Solo',
      format: 'acoustic',
      musicalJustification: 'Intimista',
      summaryScript: 'Solo.',
      locations: ['Sala'],
      wardrobeLooks: ['Vestido linho'],
      bandAndMicSetup: 'Solo',
      cinematographyLanguage: '35mm',
      artistMovementDirection: 'Calma',
      editingStrategy: 'Lento',
      researchReferences: [],
      estimatedResources: { vocalScenes: 5, brollScenes: 2, estimatedFlowCredits: 40, estimatedGpuMinutes: 4 },
    })

    const { service: mockFlowSolo, submissions: subsSolo } = makeMockFlow()
    const orchSolo = new AiStudioProductionOrchestrator({
      executor: new AtlasToolsExecutor({ flowRefService: mockFlowSolo }),
      artDirectionService: new AiStudioArtDirectionService(makeFakeAntigravity([])),
      visualQcService: approveAllQc,
    })

    const snapSolo = await orchSolo.approveConcept(runSolo.id, owner, conceptSolo.id, 'Aprovado')
    expect(snapSolo.dependencyGraph!.validation.valid).toBe(true)
    expect(snapSolo.dependencyGraph!.graph.nodes['ref-03-banda']).toBeUndefined()
    expect(
      path.resolve(snapSolo.dependencyGraph!.graph.nodes['perm-cantor-ana_clara_solo']!.currentLocalPath!),
    ).toBe(path.resolve(anaSheet.path))

    // Tentativa de contaminação com o prompt mencionando outro artista cadastrado deve ser BLOQUEADA antes de enviar ao Flow!
    const execContam = await new AtlasToolsExecutor({ flowRefService: mockFlowSolo }).execute(
      'flow_generate_image',
      {
        projectId: projSolo.id,
        runId: runSolo.id,
        requestId: `req-contam-${Date.now()}`,
        ownerUserId: owner,
        referenceId: 'ref-01-cantor',
        mockMode: false,
        payload: {
          prompt: 'Portrait of Outro Cantor Estranho wearing a white jacket in the studio.',
          uploadRightsConsented: true,
        },
      },
      { authenticatedUserId: owner, authVerified: true },
    )
    expect(execContam.status).toBe('conflict')
    expect(execContam.error?.code).toBe('CROSS_ARTIST_REFERENCE_CONTAMINATION_BLOCKED')
    expect(subsSolo.length).toBe(0)

    // Valida syncPermanentIdentityRootsInGraph idempotente em dupla (1 músico com CharacterSheet individual)
    const duoSheet = writeUniquePng(path.join(tmpDir, 'duo', 'CharacterSheet_Pianista.png'), 'DUO_PIANIST_SHEET')
    const duoFace = writeUniquePng(path.join(tmpDir, 'duo', 'pianista_rosto.png'), 'DUO_PIANIST_FACE')
    const duoProfile = {
      ...capProfile,
      id: 'prof-duo',
      channelId: 'ch-duo',
      stageName: 'Dupla Oficial',
      formationType: 'duo' as const,
      permanentCharacterSheetPath: anaSheet.path,
      permanentBandSheetPath: null,
      bandMembers: [
        {
          id: 'bm-duo-1',
          name: 'Mateus Silva',
          musicalRole: 'Pianista',
          instrument: 'Piano acústico',
          officialInstrument: 'Piano acústico',
          primaryImagePath: duoFace.path,
          characterSheetPath: duoSheet.path,
          basePhotoPaths: [duoFace.path, duoSheet.path],
          activeInDefaultLineup: true,
        },
      ],
    }
    const duoGraph = {
      projectId: 'p-duo',
      runId: 'r-duo',
      schemaVersion: '1.0.0' as const,
      nodes: {
        'perm-musico-mateus_silva': {
          refId: 'perm-musico-mateus_silva',
          bracketTag: null,
          label: 'Identidade Permanente Oficial — Mateus Silva (Pianista)',
          chainKind: 'band_chain' as const,
          nodeKind: 'permanent_band_identity' as const,
          roleCategory: 'permanent_identity' as const,
          entityKey: 'person:ch-duo:member:bm-duo-1',
          upstreamRefIds: [],
          dependentRefIds: [],
          dependentSceneIds: [],
          status: 'permanent_registered' as const,
          visuallyApprovedByHuman: true,
          lockedByHuman: true,
          currentVersion: 1,
          currentLocalPath: duoFace.path,
          currentRelativePath: null,
          currentSha256: duoFace.sha256,
          currentFileSize: 100,
          currentMimeType: 'image/png',
          flowImageMetaId: null,
          externalJobId: null,
          sourceOrigins: [],
          versionHistory: [],
          staleUpstream: false,
          staleNotices: [],
          updatedAt: new Date().toISOString(),
        },
      },
      scenes: {},
      updatedAt: new Date().toISOString(),
    }
    const duoSync = syncPermanentIdentityRootsInGraph(duoGraph, duoProfile)
    expect(duoSync.changed).toBe(true)
    expect(path.resolve(duoGraph.nodes['perm-musico-mateus_silva']!.currentLocalPath!)).toBe(
      path.resolve(duoSheet.path),
    )
  })
})
