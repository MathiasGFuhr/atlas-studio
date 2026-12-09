import crypto from 'node:crypto'
import { SCENARIO_PERSPECTIVE_SIBLINGS_GUARD, SCENARIO_PERSPECTIVE_VIEWPOINT_GUARD } from './ReferenceBatchService'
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
  getDatabasePath: () => path.join(tempRoot || os.tmpdir(), 'atlas-test-4c.db'),
}))

import { AtlasToolsExecutor } from './AtlasToolsExecutor'
import { AiStudioProductionOrchestrator } from './AiStudioProductionOrchestrator'
import { AiStudioArtDirectionService } from './AiStudioArtDirectionService'
import { FlowReferenceGenerationService } from './FlowReferenceGenerationService'
import {
  AntigravityReferenceVisualQcService,
  type ReferenceVisualQcEvaluator,
  type ReferenceVisualQcInput,
  type ReferenceVisualQcResult,
} from './ReferenceVisualQcService'
import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { channelRepository } from '../../repositories/channelRepository'
import { projectRepository } from '../../repositories/projectRepository'
import type { AntigravityService } from '../antigravity/AntigravityService'
import {
  checkSceneGenerationReadiness,
  isReferenceApprovedForProduction,
  isReferenceLockedForProduction,
  type ReferenceVisualQcCheckCategory,
} from '../../../shared/aiStudio/visualDependencyEngine'

const PNG_1X1 = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
  'hex',
)

const ALL_9_QC_CATEGORIES: ReferenceVisualQcCheckCategory[] = [
  'facial_identity',
  'tattoos_and_anatomy',
  'wardrobe_bible_fidelity',
  'official_instruments',
  'custom_microphone',
  'scenario_architecture',
  'four_perspectives_continuity',
  'stage_master_positioning',
  'artifacts_and_unwanted_characters',
]

function makeFakeAntigravityForArtDirection(): AntigravityService {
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
          visualConceptSummary:
            'Abrigo de Madeira — sessão acústica intimista em biblioteca de madeira freijó sob chuva suave.',
          geographyAndFloorPlan:
            'Sala de madeira freijó ripada com estante oeste, tapete circular central e vidraça chuvosa leste.',
          materialsAndPalette: ['madeira freijó', 'lã crua', 'latão envelhecido', 'azul-ardósia', 'luz quente 2700K'],
          lightingDirection: 'Luz fria natural 5600K da janela chuvosa equilibrada por luminárias de latão 2700K.',
          plausibleOpticsAndFramings: ['50mm f/2.0 no cantor', '35mm f/2.8 na banda'],
          singerWardrobeLook:
            'Suéter de tricô azul-ardósia com decote V sobre camiseta branca exibindo a tatuagem de cruz no pescoço esquerdo.',
          participatingRegisteredMembers: [
            {
              memberName: 'Caio Moreira',
              wardrobeLook: 'Camisa linho azul-névoa e calça grafite.',
              instrumentInSong: 'Violão acústico sunburst',
              stagePosition: 'Esquerda do cantor (10h)',
            },
            {
              memberName: 'Lucas Ribeiro',
              wardrobeLook: 'Tricô aveia fosca e calça cinza-areia.',
              instrumentInSong: 'Violão acústico preto',
              stagePosition: 'Direita do cantor (2h)',
            },
          ],
          microphoneSpec: {
            needed: true,
            label: 'Microfone Condensador Vintage Escovado',
            description: 'Condensador níquel fosco em pedestal fino abaixo do queixo.',
          },
          instrumentsAndLineupNote: 'Somente integrantes oficiais cadastrados na BandSheet.',
          stagePositionsRule: 'Daniel no centro do tapete circular; Caio Moreira à esquerda (10h).',
          cameraRules: ['Medium Close-Up limpo no cantor', 'Movimento lento em 68 BPM'],
          continuityRules: [
            'Preservar rosto fiel à CharacterSheet oficial',
            'Tatuagem cruz preta no lado esquerdo do pescoço sem espelhar',
            'Manter figurinos da Bíblia Visual',
          ],
          primaryScenarioLabel: 'Ateliê-Biblioteca Freijó sob Chuva — Principal',
          scenarioPerspectives: [
            {
              slug: 'frontal_eixo_vocal',
              label: 'Perspectiva 1 — Eixo Frontal do Cantor',
              cameraAngleDescription: 'Ângulo frontal apontando para o tapete circular e estante oeste.',
            },
            {
              slug: 'lateral_esquerda_estantes',
              label: 'Perspectiva 2 — Lateral Esquerda',
              cameraAngleDescription: 'Ângulo 45 graus à esquerda evidenciando ripado freijó e luminária.',
            },
            {
              slug: 'lateral_direita_vidraca',
              label: 'Perspectiva 3 — Lateral Direita Vidraça',
              cameraAngleDescription: 'Voltado para a vidraça chuvosa e jardim externo.',
            },
            {
              slug: 'contraplano_sala_ampla',
              label: 'Perspectiva 4 — Contraplano Amplo',
              cameraAngleDescription: 'Contraplano aberto desde a vidraça mostrando toda a sala.',
            },
          ],
          complementaryRefs: [],
        }
      }

      const refMatches = [...opts.prompt.matchAll(/refId="([^"]+)"/g)].map((m) => m[1]!)
      return {
        prompts: refMatches.map((refId) => ({
          refId,
          plannedPrompt: `Photorealistic 35mm cinema reference for ${refId} in warm freijo wood library studio under gentle rain, 2700K brass practical lamp and 5600K window fill, strict facial identity and never-mirrored left-neck cross tattoo where applicable, no text or watermarks.`,
          plannedPromptPtSummary: `Referência cinematográfica para ${refId} em Abrigo de Madeira.`,
          continuityRules: [`Manter continuidade rigorosa da Bíblia Visual para ${refId}`],
        })),
      }
    },
  } as unknown as AntigravityService
}

interface SubmittedFlowCall {
  prompt: string
  aspectRatio?: string
  referencePaths: string[]
  externalJobId: string
}

function createMockFlowRefService(opts?: {
  creditsPerImage?: number
  onSubmit?: (call: SubmittedFlowCall) => Promise<void> | void
}): {
  service: FlowReferenceGenerationService
  submitted: SubmittedFlowCall[]
} {
  const submitted: SubmittedFlowCall[] = []
  const creditsPerImage = opts?.creditsPerImage ?? 5
  let balance = 12000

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
      id: 'flowpilot-mock-4c',
      label: 'FlowPilot Mock 4C',
      async capabilities() {
        return {
          providerId: 'flowpilot-mock-4c',
          connected: true,
          signedIn: true,
          supportsCancelJob: true,
          supportsQueuedCancelOnly: true,
          requiresFlowProjectSelection: true,
          requiresUploadRightsConsent: true,
          acceptUploadRights: false,
          maxReferenceSizeBytes: 25 * 1024 * 1024,
          supportedReferenceMimeTypes: ['image/png', 'image/jpeg', 'image/webp'],
          supportsPriority: false,
          priorities: [],
          directVideo: { supported: false, supportsReferenceImages: false, models: [], durations: [], aspectRatios: [] },
          image: {
            supported: true,
            supportsReferenceImages: true,
            models: [
              { id: 'Nano Banana Pro', label: 'Nano Banana Pro', credits: creditsPerImage, aspectRatios: ['16:9', '1:1'] },
            ],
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
        const externalJobId = `fp-4c-${submitted.length + 1}`
        balance = Math.max(0, balance - creditsPerImage)
        const call: SubmittedFlowCall = {
          prompt: req.prompt,
          aspectRatio: req.settings?.aspectRatio,
          referencePaths: (req.references ?? []).map((r) => r.localPath),
          externalJobId,
        }
        submitted.push(call)
        if (opts?.onSubmit) await opts.onSubmit(call)
        return {
          externalJobId,
          acceptedAt: new Date().toISOString(),
          resolvedFlowProjectId: 'flow-proj-abba-4c',
          resolvedFlowProjectTitle: req.flowNewProjectTitle ?? 'Atlas AI Studio — Abba, Pai',
        }
      },
      async submitVideo() {
        throw new Error('Veo 3 não deve ser chamado na Etapa 4C')
      },
      async getJob(externalJobId) {
        return {
          externalJobId,
          status: 'completed',
          stageLabel: 'Concluído',
          creditsUsed: creditsPerImage,
          assets: [
            {
              id: `media-${externalJobId}`,
              kind: 'image',
              mimeType: 'image/png',
              downloadUrl: `http://127.0.0.1/mock/${externalJobId}.png`,
              metadata: { mediaId: `media-${externalJobId}`, modelUsed: 'Nano Banana Pro' },
            },
          ],
        }
      },
      async downloadAsset(asset, destPath) {
        fs.mkdirSync(path.dirname(destPath), { recursive: true })
        // Conteúdo único por geração para validar SHA-256 distinto entre versões
        const uniquePayload = Buffer.concat([PNG_1X1, Buffer.from(`<!--${asset.id}-->`)])
        fs.writeFileSync(destPath, uniquePayload)
        return { filePath: destPath, mimeType: 'image/png', sizeBytes: uniquePayload.length }
      },
      async cancelJob() {
        return { cancelled: true }
      },
      async ensureSafeAcceptUploadRightsFalse() {
        return false
      },
    },
  })

  return { service, submitted }
}

async function waitForBatchIdle(
  orchestrator: AiStudioProductionOrchestrator,
  runId: string,
  owner: string,
  timeoutMs = 10_000,
) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const snap = orchestrator.getWorkspaceSnapshot(runId, owner)
    const st = snap.referenceBatch?.status
    if (st && st !== 'running') {
      return snap
    }
    await new Promise((r) => setTimeout(r, 25))
  }
  return orchestrator.getWorkspaceSnapshot(runId, owner)
}

function setupAbbaPaiFixture(tmpDir: string, owner: string) {
  const channel = channelRepository.create({
    name: 'Daniel de Jesus',
    description: 'Artista oficial',
    channelType: 'music',
  })
  const charSheetPath = path.join(tmpDir, 'CharacterSheet.png')
  const bandSheetPath = path.join(tmpDir, 'BandSheet.png')
  const caioFacePath = path.join(tmpDir, 'caio_face.png')
  const lucasFacePath = path.join(tmpDir, 'lucas_face.png')
  fs.writeFileSync(charSheetPath, Buffer.concat([PNG_1X1, Buffer.from('CHAR_SHEET_OFFICIAL')]))
  fs.writeFileSync(bandSheetPath, Buffer.concat([PNG_1X1, Buffer.from('BAND_SHEET_OFFICIAL')]))
  fs.writeFileSync(caioFacePath, Buffer.concat([PNG_1X1, Buffer.from('CAIO_CROP_OFFICIAL')]))
  fs.writeFileSync(lucasFacePath, Buffer.concat([PNG_1X1, Buffer.from('LUCAS_CROP_OFFICIAL')]))

  const charSheetSha = crypto.createHash('sha256').update(fs.readFileSync(charSheetPath)).digest('hex')
  const bandSheetSha = crypto.createHash('sha256').update(fs.readFileSync(bandSheetPath)).digest('hex')

  aiStudioRepository.upsertArtistProfile({
    ownerUserId: owner,
    channelId: channel.id,
    stageName: 'Daniel de Jesus',
    formationType: 'band',
    permanentCharacterSheetPath: charSheetPath,
    permanentBandSheetPath: bandSheetPath,
    tattoos: [
      {
        id: 'tat-neck-left',
        description: 'Cruz preta discreta no lado esquerdo do pescoço',
        anatomicalLocation: 'Pescoço esquerdo',
        anatomicalSide: 'left',
        neverMirror: true,
      },
    ],
    bandMembers: [
      {
        id: 'bm-caio',
        name: 'Caio Moreira',
        musicalRole: 'Violonista',
        instrument: 'Violão acústico sunburst',
        facePhotoPath: caioFacePath,
        bodyPhotoPath: null,
        referencePhotoPaths: [caioFacePath],
        physicalNotes: 'Barba curta castanha',
        wardrobePreference: 'Linho neutro',
        sourceType: 'band_sheet_crop',
        isActive: true,
      },
      {
        id: 'bm-lucas',
        name: 'Lucas Ribeiro',
        musicalRole: 'Violonista 2',
        instrument: 'Violão acústico preto',
        facePhotoPath: lucasFacePath,
        bodyPhotoPath: null,
        referencePhotoPaths: [lucasFacePath],
        physicalNotes: 'Cabelo escuro curto',
        wardrobePreference: 'Tricô neutro',
        sourceType: 'band_sheet_crop',
        isActive: true,
      },
    ],
  })

  const project = projectRepository.create({
    name: 'Abba, Pai',
    description: 'Produção acústica intimista.',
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
    autonomyLevel: 'concept_and_refs',
  })

  const concept = aiStudioRepository.saveConceptProposal({
    ownerUserId: owner,
    runId: run.id,
    projectId: project.id,
    slotIndex: 2,
    title: 'Abrigo de Madeira',
    format: 'acoustic',
    musicalJustification: 'Intimismo de 68 BPM.',
    summaryScript: 'Sessão acústica em biblioteca de madeira freijó sob chuva.',
    locations: ['Ateliê-Biblioteca Freijó'],
    wardrobeLooks: ['Suéter azul-ardósia'],
    bandAndMicSetup: 'Violão acústico + condensador clássico.',
    cinematographyLanguage: '35mm naturalista.',
    artistMovementDirection: 'Postura serena.',
    editingStrategy: 'Cortes lentos.',
    researchReferences: [],
    estimatedResources: { vocalScenes: 10, brollScenes: 6, estimatedFlowCredits: 85, estimatedGpuMinutes: 8 },
  })

  return { channel, project, run, concept, charSheetPath, bandSheetPath, charSheetSha, bandSheetSha }
}

describe('Etapa 4C — Geração Automática de Referências Visuais em Lote + QC Visual Multimodal', { timeout: 20_000 }, () => {
  let tmpDir: string
  const owner = 'user_mathias_4c_test'

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-4c-batch-'))
    tempRoot = tmpDir
    activeDb = await createIsolatedTestDb()
  })

  afterEach(() => {
    activeDb = null
    tempRoot = ''
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  it('Modo Guiado: preserva ref-01-cantor já aprovada (nunca regenera), gera onda 1 em ordem topológica, pausa em waiting_human_approval antes da onda 2 e retoma após aprovação humana', async () => {
    const fixture = setupAbbaPaiFixture(tmpDir, owner)
    const { service: mockFlow, submitted } = createMockFlowRefService({ creditsPerImage: 5 })
    const qcCalls: ReferenceVisualQcInput[] = []
    const mockQc: ReferenceVisualQcEvaluator = {
      async evaluateReferenceImage(input) {
        qcCalls.push(input)
        throw new Error('QC autônomo NÃO deve ser acionado no Modo Guiado!')
      },
    }

    const orchestrator = new AiStudioProductionOrchestrator({
      executor: new AtlasToolsExecutor({ flowRefService: mockFlow }),
      artDirectionService: new AiStudioArtDirectionService(makeFakeAntigravityForArtDirection()),
      visualQcService: mockQc,
    })

    await orchestrator.approveConcept(fixture.run.id, owner, fixture.concept.id, 'Aprovado Abrigo de Madeira')

    // Pré-gera e APROVA/TRAVA ref-01-cantor v1 (exatamente como em "Abba, Pai") — sem exigir autorização financeira
    await orchestrator.enqueueGeneration(fixture.run.id, owner, {
      kind: 'reference_image',
      referenceId: 'ref-01-cantor',
    })
    for (let i = 0; i < 60; i += 1) {
      const s = orchestrator.getWorkspaceSnapshot(fixture.run.id, owner)
      if (s.dependencyGraph?.graph.nodes['ref-01-cantor']?.currentLocalPath) break
      await new Promise((r) => setTimeout(r, 20))
    }
    const afterRef01Approved = await orchestrator.approveAndLockReference(
      fixture.run.id,
      owner,
      'ref-01-cantor',
      'Look aprovado artisticamente pelo usuário',
    )
    const ref01ShaBeforeBatch = afterRef01Approved.dependencyGraph!.graph.nodes['ref-01-cantor']!.currentSha256
    expect(ref01ShaBeforeBatch).toBeTruthy()
    expect(submitted.length).toBe(1)

    // Inicia lote em Modo Guiado (default de autonomyLevel = 'concept_and_refs')
    await orchestrator.startReferenceBatch(fixture.run.id, owner, {})
    const wave1Snap = await waitForBatchIdle(orchestrator, fixture.run.id, owner)

    const batchW1 = wave1Snap.referenceBatch!
    expect(batchW1.approvalMode).toBe('guided')
    expect(batchW1.status).toBe('waiting_human_approval')
    expect(qcCalls.length).toBe(0)

    // ref-01-cantor DEVE ter sido pulada e NUNCA regenerada
    expect(batchW1.items['ref-01-cantor']?.status).toBe('skipped_already_approved')
    expect(batchW1.items['ref-01-cantor']?.attempts).toBe(0)
    const ref01NodeAfterW1 = wave1Snap.dependencyGraph!.graph.nodes['ref-01-cantor']!
    expect(ref01NodeAfterW1.currentVersion).toBe(1)
    expect(ref01NodeAfterW1.currentSha256).toBe(ref01ShaBeforeBatch)

    // Nós da Onda 1 (microfone, cenário principal, prancha do cantor, músicos individuais) gerados aguardando aprovação humana
    expect(batchW1.items['ref-cenario-principal']?.status).toBe('waiting_human_approval')
    expect(batchW1.items['ref-microfone']?.status).toBe('waiting_human_approval')
    expect(batchW1.items['ref-02-cantor-character-sheet']?.status).toBe('waiting_human_approval')

    // Nós da Onda 2 (perspectivas do cenário, banda unificada e plano geral do palco) DEVEM estar bloqueados aguardando aprovação das dependências!
    expect(batchW1.items['ref-03-banda']?.status).toBe('waiting_dependencies')
    expect(batchW1.items['ref-cenario-persp-1']?.status).toBe('waiting_dependencies')
    expect(batchW1.items['ref-plano-geral-palco']?.status).toBe('waiting_dependencies')

    // Usuário aprova TODAS as referências da Onda 1 na interface
    const waitingWave1Ids = batchW1.orderedRefIds.filter(
      (id) => batchW1.items[id]?.status === 'waiting_human_approval',
    )
    expect(waitingWave1Ids.length).toBeGreaterThanOrEqual(3)
    for (const refId of waitingWave1Ids) {
      await orchestrator.approveAndLockReference(fixture.run.id, owner, refId, 'Aprovado Onda 1')
    }

    // Retoma lote -> agora Onda 2 (perspectivas + banda unificada) é liberada; plano geral ainda espera banda aprovada!
    await orchestrator.resumeReferenceBatch(fixture.run.id, owner)
    const wave2Snap = await waitForBatchIdle(orchestrator, fixture.run.id, owner)
    const batchW2 = wave2Snap.referenceBatch!
    expect(batchW2.status).toBe('waiting_human_approval')
    expect(batchW2.items['ref-03-banda']?.status).toBe('waiting_human_approval')
    expect(batchW2.items['ref-cenario-persp-1']?.status).toBe('waiting_human_approval')
    expect(batchW2.items['ref-cenario-persp-4']?.status).toBe('waiting_human_approval')
    expect(batchW2.items['ref-plano-geral-palco']?.status).toBe('waiting_dependencies')

    // Usuário aprova Onda 2 (banda + 4 perspectivas) e retoma para gerar o Plano Geral do Palco (Onda 3)
    const waitingWave2Ids = batchW2.orderedRefIds.filter(
      (id) => batchW2.items[id]?.status === 'waiting_human_approval',
    )
    for (const refId of waitingWave2Ids) {
      await orchestrator.approveAndLockReference(fixture.run.id, owner, refId, 'Aprovado Onda 2')
    }

    await orchestrator.resumeReferenceBatch(fixture.run.id, owner)
    const wave3Snap = await waitForBatchIdle(orchestrator, fixture.run.id, owner)
    expect(wave3Snap.referenceBatch!.items['ref-plano-geral-palco']?.status).toBe('waiting_human_approval')

    // Aprovação final do Plano Geral do Palco fecha automaticamente o lote em `completed`!
    const finalSnap = await orchestrator.approveAndLockReference(
      fixture.run.id,
      owner,
      'ref-plano-geral-palco',
      'Plano geral aprovado!',
    )
    expect(finalSnap.referenceBatch?.status).toBe('completed')
    expect(finalSnap.referenceBatch?.approvedCount).toBe(finalSnap.referenceBatch?.totalTargets)
    expect(finalSnap.referenceBatch?.pendingCount).toBe(0)

    // Pranchas oficiais permanentes 100% intactas byte a byte
    expect(crypto.createHash('sha256').update(fs.readFileSync(fixture.charSheetPath)).digest('hex')).toBe(
      fixture.charSheetSha,
    )
    expect(crypto.createHash('sha256').update(fs.readFileSync(fixture.bandSheetPath)).digest('hex')).toBe(
      fixture.bandSheetSha,
    )
  })

  it('Modo Autônomo: executa QC visual real, reprova com motivos + repara prompt automaticamente + libera dependentes em cadeia e respeita estritamente o teto de orçamento', async () => {
    const fixture = setupAbbaPaiFixture(tmpDir, owner)
    const { service: mockFlow, submitted } = createMockFlowRefService({ creditsPerImage: 5 })

    const qcEvaluatedNodes: Array<{ refId: string; attempt: number; promptUsed: string }> = []
    const repairedPromptForCenario =
      'REPAIRED_PROMPT: Strictly EMPTY freijo slatted-wood library studio during gentle rain, zero people, zero musicians, warm 2700K brass practical lamps and cool 5600K rain-streaked window light, photorealistic 35mm architectural wide shot, no text.'

    const mockQc: ReferenceVisualQcEvaluator = {
      async evaluateReferenceImage(input: ReferenceVisualQcInput): Promise<ReferenceVisualQcResult> {
        expect(fs.existsSync(input.generatedImagePath)).toBe(true)
        expect(input.visualBible).toBeTruthy()
        expect(input.artistProfile?.stageName).toBe('Daniel de Jesus')
        qcEvaluatedNodes.push({
          refId: input.node.refId,
          attempt: input.attemptNumber,
          promptUsed: input.node.plannedPrompt ?? '',
        })

        // Reprova ref-cenario-principal na 1a tentativa para testar feedback, reparo de prompt e retentativa automática
        if (input.node.refId === 'ref-cenario-principal' && input.attemptNumber === 1) {
          return {
            report: {
              inspectedAt: new Date().toISOString(),
              inspectedVersion: input.node.currentVersion,
              inspectedSha256: input.generatedSha256,
              decision: 'rejected',
              overallScore: 48,
              summary: 'Cenário vazio apresentou figura humana indevida próxima à estante.',
              rejectionReasons: [
                'Cenário principal deveria estar completamente vazio, mas apareceu uma pessoa ao fundo.',
                'Iluminação excessivamente saturada em comparação à Bíblia Visual.',
              ],
              checkedCriteria: ALL_9_QC_CATEGORIES.map((category) => ({
                category,
                applicable: category === 'scenario_architecture' || category === 'artifacts_and_unwanted_characters',
                passed: category !== 'scenario_architecture' && category !== 'artifacts_and_unwanted_characters',
                notes:
                  category === 'scenario_architecture'
                    ? 'Pessoa indesejada no cenário vazio.'
                    : 'Verificado visualmente.',
              })),
              inspectedBy: 'antigravity_multimodal_qc',
              attemptNumber: 1,
            },
            correctedPrompt: repairedPromptForCenario,
          }
        }

        // Na 2a tentativa de ref-cenario-principal, garante que o prompt corrigido foi realmente usado
        if (input.node.refId === 'ref-cenario-principal' && input.attemptNumber === 2) {
          expect(input.node.plannedPrompt).toBe(repairedPromptForCenario)
        }

        return {
          report: {
            inspectedAt: new Date().toISOString(),
            inspectedVersion: input.node.currentVersion,
            inspectedSha256: input.generatedSha256,
            decision: 'approved',
            overallScore: 93,
            summary: `Aprovado visualmente pelo Agente QC (${input.node.refId}).`,
            rejectionReasons: [],
            checkedCriteria: ALL_9_QC_CATEGORIES.map((category) => ({
              category,
              applicable: true,
              passed: true,
              notes: 'Fiel à Bíblia Visual e às referências ancestrais.',
            })),
            inspectedBy: 'antigravity_multimodal_qc',
            attemptNumber: input.attemptNumber,
          },
          correctedPrompt: null,
        }
      },
    }

    const orchestrator = new AiStudioProductionOrchestrator({
      executor: new AtlasToolsExecutor({ flowRefService: mockFlow }),
      artDirectionService: new AiStudioArtDirectionService(makeFakeAntigravityForArtDirection()),
      visualQcService: mockQc,
    })

    await orchestrator.approveConcept(fixture.run.id, owner, fixture.concept.id, 'Aprovado')

    // Alterna para Modo Autônomo via updateRunSettings e verifica persistência no SQLite
    const updatedRunSnap = orchestrator.updateRunSettings(fixture.run.id, owner, {
      autonomyLevel: 'autonomous_bounded',
    })
    expect(updatedRunSnap.run.autonomyLevel).toBe('autonomous_bounded')
    expect(aiStudioRepository.getRun(fixture.run.id)?.autonomyLevel).toBe('autonomous_bounded')

    // Inicia lote sem passar override nem autorização financeira -> herda `autonomous` de `run.autonomyLevel` e conclui todas as ondas!
    await orchestrator.startReferenceBatch(fixture.run.id, owner, {
      maxRetriesPerRef: 2,
    })
    const finalSnap = await waitForBatchIdle(orchestrator, fixture.run.id, owner)
    const batch = finalSnap.referenceBatch!

    expect(batch.approvalMode).toBe('autonomous')
    expect(batch.status).toBe('completed')
    expect(batch.approvedCount).toBe(batch.totalTargets)
    expect(batch.pendingCount).toBe(0)
    expect(batch.rejectedCount).toBe(0)

    // ref-cenario-principal teve 2 tentativas (1 reprovada + 1 aprovada com prompt reparado!)
    expect(batch.items['ref-cenario-principal']?.attempts).toBe(2)
    expect(batch.items['ref-cenario-principal']?.promptRevisedCount).toBe(1)
    expect(batch.items['ref-cenario-principal']?.lastQcScore).toBe(93)
    const cenarioNode = finalSnap.dependencyGraph!.graph.nodes['ref-cenario-principal']!
    expect(cenarioNode.currentVersion).toBe(2)
    expect(cenarioNode.status).toBe('approved')
    expect(cenarioNode.autoApprovedByVisualQc).toBe(true)
    expect(cenarioNode.lockedForProduction).toBe(true)
    expect(cenarioNode.approvalSource).toBe('autonomous_ai_qc')
    expect(cenarioNode.visuallyApprovedByHuman).toBe(false)
    expect(cenarioNode.lockedByHuman).toBe(false)
    expect(isReferenceApprovedForProduction(cenarioNode)).toBe(true)
    expect(isReferenceLockedForProduction(cenarioNode)).toBe(true)
    expect(cenarioNode.qcHistory?.length).toBe(2)
    expect(cenarioNode.qcHistory?.[0]?.decision).toBe('rejected')
    expect(cenarioNode.qcHistory?.[1]?.decision).toBe('approved')

    // Confirma que o prompt corrigido foi realmente enviado ao FlowPilot na 2a tentativa (preservado junto à diretriz global de realismo fotográfico)
    expect(submitted.some((c) => c.prompt.includes(repairedPromptForCenario))).toBe(true)

    // Confirma que todas as dependências de Onda 2 e 3 (perspectivas + banda + plano geral) foram desbloqueadas e aprovadas automaticamente!
    expect(finalSnap.dependencyGraph!.graph.nodes['ref-cenario-persp-1']?.status).toBe('approved')
    expect(finalSnap.dependencyGraph!.graph.nodes['ref-cenario-persp-4']?.status).toBe('approved')
    expect(finalSnap.dependencyGraph!.graph.nodes['ref-plano-geral-palco']?.status).toBe('approved')
    expect(qcEvaluatedNodes.length).toBe(batch.totalTargets + 1) // +1 pela reprovação + retry do cenário

    // === Sub-teste: Execução Autônoma Completa Sem Tetos Manuais + Telemetria Completa ===
    expect(finalSnap.consumptionSummary?.imagesGeneratedCount).toBe(batch.totalTargets + 1)
    expect(finalSnap.consumptionSummary?.flowCreditsConsumed).toBeGreaterThan(0)
  })

  it('Perspectiva de cenário reprovada por copiar o enquadramento do cenário principal: retentativa sem editar a versão reprovada e com instrução de novo ponto de vista', async () => {
    const fixture = setupAbbaPaiFixture(tmpDir, owner)
    const { service: mockFlow } = createMockFlowRefService({ creditsPerImage: 0 })
    const perspCalls: Array<{ prompt: string; editExistingVersion?: boolean }> = []
    const realExecute = mockFlow.executeAuthorizedReferenceGeneration.bind(mockFlow)
    mockFlow.executeAuthorizedReferenceGeneration = async (input) => {
      if (input.referenceId === 'ref-cenario-persp-1') {
        perspCalls.push({ prompt: input.prompt, editExistingVersion: input.editExistingVersion })
      }
      return realExecute(input)
    }
    const approve = (input: ReferenceVisualQcInput): ReferenceVisualQcResult => ({
      report: {
        inspectedAt: new Date().toISOString(),
        inspectedVersion: input.node.currentVersion,
        inspectedSha256: input.generatedSha256,
        decision: 'approved',
        overallScore: 92,
        summary: 'ok',
        rejectionReasons: [],
        checkedCriteria: ALL_9_QC_CATEGORIES.map((category) => ({ category, applicable: true, passed: true, notes: 'ok' })),
        inspectedBy: 'antigravity_multimodal_qc',
        attemptNumber: input.attemptNumber,
      },
      correctedPrompt: null,
    })
    const mockQc: ReferenceVisualQcEvaluator = {
      async evaluateReferenceImage(input) {
        if (input.node.refId === 'ref-cenario-persp-1' && input.attemptNumber === 1) {
          return {
            report: {
              ...approve(input).report,
              decision: 'rejected',
              overallScore: 40,
              summary: 'Cópia do enquadramento do cenário principal.',
              rejectionReasons: ['A imagem é praticamente uma cópia do enquadramento do cenário principal.'],
            },
            correctedPrompt: 'Empty library studio seen from a completely different low frontal camera position at chest height, photorealistic, no people, no text, 35mm.',
          }
        }
        return approve(input)
      },
    }
    const orchestrator = new AiStudioProductionOrchestrator({
      executor: new AtlasToolsExecutor({ flowRefService: mockFlow }),
      artDirectionService: new AiStudioArtDirectionService(makeFakeAntigravityForArtDirection()),
      visualQcService: mockQc,
    })
    await orchestrator.approveConcept(fixture.run.id, owner, fixture.concept.id, 'Aprovado')
    orchestrator.updateRunSettings(fixture.run.id, owner, { autonomyLevel: 'autonomous_bounded' })
    await orchestrator.startReferenceBatch(fixture.run.id, owner, { maxRetriesPerRef: 2 })
    const snap = await waitForBatchIdle(orchestrator, fixture.run.id, owner)

    expect(snap.referenceBatch!.items['ref-cenario-persp-1']?.status).toBe('approved')
    expect(perspCalls).toHaveLength(2)
    // Todas as tentativas levam a instrução de novo ponto de vista (idempotente: aparece uma única vez;
    // se 2+ perspectivas irmãs já foram aprovadas em paralelo antes da retentativa, usa a trava de irmãs).
    expect(perspCalls[0]!.prompt.split(SCENARIO_PERSPECTIVE_VIEWPOINT_GUARD)).toHaveLength(2)
    for (const call of perspCalls) {
      const viewpointCount = call.prompt.split(SCENARIO_PERSPECTIVE_VIEWPOINT_GUARD).length - 1
      const siblingsCount = call.prompt.split(SCENARIO_PERSPECTIVE_SIBLINGS_GUARD).length - 1
      expect(viewpointCount + siblingsCount).toBe(1)
    }
    // A retentativa nunca usa a própria versão reprovada como base de edição.
    expect(perspCalls[1]!.editExistingVersion).toBe(false)
    expect(perspCalls[1]!.prompt).toMatch(/completely different low frontal camera position/)
  })

  it('Identidade do cantor acima do look: reprovação de identidade regenera SÓ a imagem defeituosa, do zero e com a trava da CharacterSheet', async () => {
    const fixture = setupAbbaPaiFixture(tmpDir, owner)
    const { service: mockFlow, submitted } = createMockFlowRefService({ creditsPerImage: 0 })
    const calls: Array<{ refId: string; prompt: string; editExistingVersion?: boolean }> = []
    const realExecute = mockFlow.executeAuthorizedReferenceGeneration.bind(mockFlow)
    mockFlow.executeAuthorizedReferenceGeneration = async (input) => {
      calls.push({ refId: input.referenceId, prompt: input.prompt, editExistingVersion: input.editExistingVersion })
      return realExecute(input)
    }
    const gate = (passed: boolean) => ({
      passed,
      identityScore: passed ? 92 : 55,
      compositionLookScore: 95,
      failedTraits: passed ? [] : ['beard'],
      reasons: passed ? [] : ['Reprovada: rosto não corresponde ao CharacterSheet oficial (semelhança 55/100, mínimo 85).'],
      reasonShort: passed ? null : 'Reprovada: rosto não corresponde ao CharacterSheet oficial (semelhança 55/100, mínimo 85)',
      checks: {} as never,
      minLikeness: 85,
    })
    const report = (input: ReferenceVisualQcInput, approved: boolean, withGate: boolean): ReferenceVisualQcResult => ({
      report: {
        inspectedAt: new Date().toISOString(),
        inspectedVersion: input.node.currentVersion,
        inspectedSha256: input.generatedSha256,
        decision: approved ? 'approved' : 'rejected',
        overallScore: approved ? 93 : 55,
        summary: approved ? 'ok' : 'Identidade divergente da CharacterSheet oficial.',
        rejectionReasons: approved ? [] : ['Reprovada: rosto não corresponde ao CharacterSheet oficial.'],
        checkedCriteria: ALL_9_QC_CATEGORIES.map((category) => ({
          category,
          applicable: true,
          passed: approved || category !== 'facial_identity',
          notes: 'ok',
        })),
        inspectedBy: 'antigravity_multimodal_qc',
        attemptNumber: input.attemptNumber,
        ...(withGate ? { singerIdentityGate: gate(approved) } : {}),
      },
      correctedPrompt: null,
    })
    const isSinger = (kind: string) => ['singer_wardrobe', 'singer_character_sheet', 'stage_master_composition'].includes(kind)
    const mockQc: ReferenceVisualQcEvaluator = {
      async evaluateReferenceImage(input) {
        const singer = isSinger(input.node.nodeKind)
        if (input.node.refId === 'ref-01-cantor' && input.attemptNumber === 1) return report(input, false, true)
        return report(input, true, singer)
      },
    }
    const orchestrator = new AiStudioProductionOrchestrator({
      executor: new AtlasToolsExecutor({ flowRefService: mockFlow }),
      artDirectionService: new AiStudioArtDirectionService(makeFakeAntigravityForArtDirection()),
      visualQcService: mockQc,
    })
    await orchestrator.approveConcept(fixture.run.id, owner, fixture.concept.id, 'Aprovado')
    orchestrator.updateRunSettings(fixture.run.id, owner, { autonomyLevel: 'autonomous_bounded' })
    await orchestrator.startReferenceBatch(fixture.run.id, owner, { maxRetriesPerRef: 2 })
    const snap = await waitForBatchIdle(orchestrator, fixture.run.id, owner)
    const batch = snap.referenceBatch!
    expect(batch.status).toBe('completed')

    // Só a imagem com identidade reprovada foi regenerada; o lote não travou.
    const perRef = new Map<string, number>()
    for (const c of calls) perRef.set(c.refId, (perRef.get(c.refId) ?? 0) + 1)
    expect(perRef.get('ref-01-cantor')).toBe(2)
    for (const [refId, n] of perRef) if (refId !== 'ref-01-cantor') expect(n, refId).toBe(1)

    // Regeneração a partir da CharacterSheet oficial (nunca editando a versão que derivou).
    const cantorCalls = calls.filter((c) => c.refId === 'ref-01-cantor')
    expect(cantorCalls[1]!.editExistingVersion).toBe(false)

    // Toda imagem do cantor sai com a trava de identidade no INÍCIO do prompt; cenário vazio não.
    // (prompt efetivamente enviado ao provedor, na mesma ordem das chamadas)
    const graph = snap.dependencyGraph!.graph
    expect(submitted).toHaveLength(calls.length)
    calls.forEach((c, i) => {
      const kind = graph.nodes[c.refId]!.nodeKind
      expect(submitted[i]!.prompt.startsWith('OFFICIAL SINGER IDENTITY LOCK'), `${c.refId} (${kind})`).toBe(isSinger(kind))
    })
    expect(graph.nodes['ref-01-cantor']!.latestVisualQc?.singerIdentityGate?.passed).toBe(true)
  })

  it('Aprovações AUTÔNOMAS antigas do cantor sem porta de identidade são reverificadas na retomada; humanas e não-cantor ficam intactas', async () => {
    const fixture = setupAbbaPaiFixture(tmpDir, owner)
    const { service: mockFlow } = createMockFlowRefService({ creditsPerImage: 0 })
    const calls: string[] = []
    const realExecute = mockFlow.executeAuthorizedReferenceGeneration.bind(mockFlow)
    mockFlow.executeAuthorizedReferenceGeneration = async (input) => {
      calls.push(input.referenceId)
      return realExecute(input)
    }
    let legacyQc = true
    const mockQc: ReferenceVisualQcEvaluator = {
      async evaluateReferenceImage(input) {
        // Na 1ª rodada (QC antigo) uma perspectiva esgota as tentativas para o lote parar antes de concluir.
        const rejectPersp = legacyQc && input.node.refId === 'ref-cenario-persp-1'
        return {
          report: {
            inspectedAt: new Date().toISOString(),
            inspectedVersion: input.node.currentVersion,
            inspectedSha256: input.generatedSha256,
            decision: rejectPersp ? 'rejected' : 'approved',
            overallScore: rejectPersp ? 40 : 92,
            summary: 'ok',
            rejectionReasons: rejectPersp ? ['cópia do enquadramento'] : [],
            checkedCriteria: ALL_9_QC_CATEGORIES.map((category) => ({ category, applicable: true, passed: !rejectPersp, notes: 'ok' })),
            inspectedBy: 'antigravity_multimodal_qc',
            attemptNumber: input.attemptNumber,
            ...(legacyQc
              ? {}
              : {
                  singerIdentityGate: {
                    passed: true,
                    identityScore: 91,
                    compositionLookScore: 90,
                    failedTraits: [],
                    reasons: [],
                    reasonShort: null,
                    checks: {} as never,
                    minLikeness: 85,
                  },
                }),
          },
          correctedPrompt: null,
        }
      },
    }
    const orchestrator = new AiStudioProductionOrchestrator({
      executor: new AtlasToolsExecutor({ flowRefService: mockFlow }),
      artDirectionService: new AiStudioArtDirectionService(makeFakeAntigravityForArtDirection()),
      visualQcService: mockQc,
    })
    await orchestrator.approveConcept(fixture.run.id, owner, fixture.concept.id, 'Aprovado')
    orchestrator.updateRunSettings(fixture.run.id, owner, { autonomyLevel: 'autonomous_bounded' })
    await orchestrator.startReferenceBatch(fixture.run.id, owner, { maxRetriesPerRef: 2 })
    const first = await waitForBatchIdle(orchestrator, fixture.run.id, owner)
    expect(first.referenceBatch!.status).toBe('waiting_human_approval')
    const g1 = first.dependencyGraph!.graph
    const singerApproved = Object.values(g1.nodes)
      .filter((n) => ['singer_wardrobe', 'singer_character_sheet', 'stage_master_composition'].includes(n.nodeKind) && n.status === 'approved')
      .map((n) => n.refId)
    expect(singerApproved.length).toBeGreaterThan(0)
    const versionsBefore = Object.fromEntries(singerApproved.map((id) => [id, g1.nodes[id]!.currentVersion]))

    calls.length = 0
    legacyQc = false
    await orchestrator.resumeReferenceBatch(fixture.run.id, owner)
    const second = await waitForBatchIdle(orchestrator, fixture.run.id, owner)
    const g2 = second.dependencyGraph!.graph
    expect(second.referenceBatch!.status).toBe('completed')
    for (const id of singerApproved) {
      // Versão anterior preservada; nova versão gerada e aprovada COM a porta de identidade.
      expect(g2.nodes[id]!.currentVersion, id).toBe(versionsBefore[id]! + 1)
      expect(g2.nodes[id]!.versionHistory.length, id).toBeGreaterThanOrEqual(versionsBefore[id]!)
      expect(g2.nodes[id]!.latestVisualQc?.singerIdentityGate?.passed, id).toBe(true)
    }
    // Referências sem o cantor já aprovadas não foram regeneradas.
    const nonSingerRegenerated = calls.filter((id) => !singerApproved.includes(id) && id !== 'ref-cenario-persp-1')
    expect(nonSingerRegenerated).toEqual([])
  })

  it('Persistência SQLite, recuperação segura após reinicialização do Atlas, cancelar e QC Visual fail-closed', async () => {
    const fixture = setupAbbaPaiFixture(tmpDir, owner)
    const { service: mockFlow, submitted } = createMockFlowRefService({ creditsPerImage: 5 })

    // 1. Verifica comportamento fail-closed do AntigravityReferenceVisualQcService real
    const qcMissingRes = await new AntigravityReferenceVisualQcService({
      initialize: async () => ({
        connected: true,
        authenticated: true,
        authState: 'connected',
        version: '1.5.19',
        runtimePath: 'agy.exe',
        message: 'ok',
        lastCheckedAt: new Date().toISOString(),
      }),
    } as unknown as AntigravityService).evaluateReferenceImage({
      projectRootDir: tmpDir,
      runId: fixture.run.id,
      node: {
        refId: 'ref-01-cantor',
        nodeKind: 'singer_look',
        label: 'Daniel Look',
        status: 'generated_pending_human_review',
        upstreamRefIds: [],
        downstreamRefIds: [],
        currentVersion: 1,
        currentLocalPath: path.join(tmpDir, 'does_not_exist.png'),
        currentSha256: 'abc',
        visuallyApprovedByHuman: false,
        lockedByHuman: false,
        versionHistory: [],
        updatedAt: new Date().toISOString(),
      },
      graph: { schemaVersion: 1, projectId: fixture.project.id, runId: fixture.run.id, nodes: {}, updatedAt: new Date().toISOString() },
      visualBible: null,
      artistProfile: null,
      generatedImagePath: path.join(tmpDir, 'does_not_exist.png'),
      generatedSha256: 'abc',
      attemptNumber: 1,
    })
    expect(qcMissingRes.report.decision).toBe('rejected')
    expect(qcMissingRes.report.overallScore).toBe(0)

    // Mesmo se o modelo tentar responder "approved" com score 95, se UM critério aplicável falhou -> fail-closed REJECTED!
    const fakeGenPath = path.join(tmpDir, 'generated_tattoo_flipped.png')
    fs.writeFileSync(fakeGenPath, PNG_1X1)
    const qcFailClosedService = new AntigravityReferenceVisualQcService({
      initialize: async () => ({
        connected: true,
        authenticated: true,
        authState: 'connected',
        version: '1.5.19',
        runtimePath: 'agy.exe',
        message: 'ok',
        lastCheckedAt: new Date().toISOString(),
      }),
      runAiStudioStructuredStep: async () => ({
        decision: 'approved', // tentativa otimista indevida
        overallScore: 95,
        summary: 'Quase perfeito, porém tatuagem do pescoço apareceu espelhada.',
        rejectionReasons: [],
        checkedCriteria: [
          { category: 'facial_identity', applicable: true, passed: true, notes: 'Rosto fiel.' },
          {
            category: 'tattoos_and_anatomy',
            applicable: true,
            passed: false,
            notes: 'Tatuagem de cruz apareceu no lado direito em vez do lado esquerdo.',
          },
        ],
        correctedPrompt:
          'Photorealistic portrait of Daniel de Jesus preserving the black cross tattoo strictly on the LEFT side of his neck, never mirrored, wearing slate-blue knit sweater.',
      }),
    } as unknown as AntigravityService)

    const projectRootDir = path.join(tmpDir, 'qc-proj-root')
    const failClosedOut = await qcFailClosedService.evaluateReferenceImage({
      projectRootDir,
      runId: fixture.run.id,
      node: {
        refId: 'ref-01-cantor',
        nodeKind: 'singer_look',
        label: 'Daniel Look',
        status: 'generated_pending_human_review',
        upstreamRefIds: ['ref-perm-singer'],
        downstreamRefIds: [],
        currentVersion: 1,
        currentLocalPath: fakeGenPath,
        currentSha256: 'sha123',
        visuallyApprovedByHuman: false,
        lockedByHuman: false,
        versionHistory: [],
        updatedAt: new Date().toISOString(),
      },
      graph: {
        schemaVersion: 1,
        projectId: fixture.project.id,
        runId: fixture.run.id,
        nodes: {
          'ref-perm-singer': {
            refId: 'ref-perm-singer',
            nodeKind: 'permanent_singer_identity',
            label: 'CharacterSheet Oficial',
            status: 'permanent_registered',
            upstreamRefIds: [],
            downstreamRefIds: ['ref-01-cantor'],
            currentVersion: 1,
            currentLocalPath: fixture.charSheetPath,
            currentSha256: fixture.charSheetSha,
            visuallyApprovedByHuman: true,
            lockedByHuman: true,
            versionHistory: [],
            updatedAt: new Date().toISOString(),
          },
        },
        updatedAt: new Date().toISOString(),
      },
      visualBible: null,
      artistProfile: null,
      generatedImagePath: fakeGenPath,
      generatedSha256: 'sha123',
      attemptNumber: 1,
    })
    expect(failClosedOut.report.decision).toBe('rejected')
    expect(failClosedOut.report.rejectionReasons.some((r) => r.includes('tattoos_and_anatomy'))).toBe(true)
    expect(failClosedOut.correctedPrompt).toContain('LEFT side of his neck')
    // Staging temporário limpo após inspeção e CharacterSheet original intocada!
    const stagingBase = path.join(projectRootDir, '04_Referencias', '_qc_staging')
    if (fs.existsSync(stagingBase)) {
      expect(fs.readdirSync(stagingBase).length).toBe(0)
    }
    expect(crypto.createHash('sha256').update(fs.readFileSync(fixture.charSheetPath)).digest('hex')).toBe(
      fixture.charSheetSha,
    )

    // 2. Simula recuperação após reinicialização do Atlas (lote persistido como `running` no SQLite sem runner ativo em memória)
    const fastApproveQc: ReferenceVisualQcEvaluator = {
      async evaluateReferenceImage(input) {
        return {
          report: {
            inspectedAt: new Date().toISOString(),
            inspectedVersion: input.node.currentVersion,
            inspectedSha256: input.generatedSha256,
            decision: 'approved',
            overallScore: 92,
            summary: 'Aprovado após retomada.',
            rejectionReasons: [],
            checkedCriteria: [],
            inspectedBy: 'antigravity_multimodal_qc',
            attemptNumber: input.attemptNumber,
          },
          correctedPrompt: null,
        }
      },
    }

    const orch1 = new AiStudioProductionOrchestrator({
      executor: new AtlasToolsExecutor({ flowRefService: mockFlow }),
      artDirectionService: new AiStudioArtDirectionService(makeFakeAntigravityForArtDirection()),
      visualQcService: fastApproveQc,
    })
    await orch1.approveConcept(fixture.run.id, owner, fixture.concept.id, 'Aprovado')

    // Aprova ref-01-cantor previamente sem exigir autorização financeira
    await orch1.enqueueGeneration(fixture.run.id, owner, {
      kind: 'reference_image',
      referenceId: 'ref-01-cantor',
    })
    for (let i = 0; i < 60; i += 1) {
      if (orch1.getWorkspaceSnapshot(fixture.run.id, owner).dependencyGraph?.graph.nodes['ref-01-cantor']?.currentLocalPath) break
      await new Promise((r) => setTimeout(r, 20))
    }
    await orch1.approveAndLockReference(fixture.run.id, owner, 'ref-01-cantor', 'Aprovada antes do restart')
    const submittedCountBeforeRestart = submitted.length

    // Persiste manualmente um lote `running` no SQLite (simulando fechamento abrupto do processo Electron!)
    const graphRec = aiStudioRepository.getVisualDependencyGraph(fixture.run.id, owner)!
    const genNodes = Object.values(graphRec.graph.nodes).filter(
      (n) => n.nodeKind !== 'permanent_singer_identity' && n.nodeKind !== 'permanent_band_identity',
    )
    const nowIso = new Date().toISOString()
    aiStudioRepository.saveReferenceBatch({
      batchId: 'refbatch_interrupted_restart_test',
      ownerUserId: owner,
      projectId: fixture.project.id,
      runId: fixture.run.id,
      approvalMode: 'autonomous',
      status: 'running',
      currentRefId: 'ref-cenario-principal',
      currentStageLabel: 'Gerando cenário quando o Atlas foi fechado...',
      maxRetriesPerRef: 2,
      orderedRefIds: genNodes.map((n) => n.refId),
      items: Object.fromEntries(
        genNodes.map((n, idx) => [
          n.refId,
          {
            refId: n.refId,
            label: n.label,
            topoIndex: idx,
            status:
              n.refId === 'ref-01-cantor'
                ? 'skipped_already_approved'
                : n.refId === 'ref-cenario-principal'
                  ? 'generating'
                  : 'pending',
            attempts: n.refId === 'ref-cenario-principal' ? 1 : 0,
            maxAttempts: 2,
            currentJobId: null,
            providerJobId: null,
            lastError: null,
            lastQcScore: null,
            lastQcSummary: null,
            lastQcRejectionReasons: [],
            promptRevisedCount: 0,
            updatedAt: nowIso,
          },
        ]),
      ),
      totalTargets: genNodes.length,
      completedCount: 1,
      approvedCount: 1,
      rejectedCount: 0,
      pendingCount: genNodes.length - 1,
      creditsUsedInBatch: 0,
      imagesGeneratedInBatch: 0,
      startedAt: nowIso,
      elapsedMs: 1200,
      lastResumedAt: nowIso,
      pausedAt: null,
      finishedAt: null,
      errorMessage: null,
      updatedAt: nowIso,
    })

    // Nova instância do Orquestrador (simulando Atlas reaberto após reinicialização!)
    const orchAfterRestart = new AiStudioProductionOrchestrator({
      executor: new AtlasToolsExecutor({ flowRefService: mockFlow }),
      artDirectionService: new AiStudioArtDirectionService(makeFakeAntigravityForArtDirection()),
      visualQcService: fastApproveQc,
    })

    const recoveredSnap = orchAfterRestart.getWorkspaceSnapshot(fixture.run.id, owner)
    expect(recoveredSnap.referenceBatch?.status).toBe('paused')
    expect(recoveredSnap.referenceBatch?.currentStageLabel).toMatch(/reinicialização/i)
    expect(recoveredSnap.referenceBatch?.items['ref-cenario-principal']?.status).toBe('pending')
    expect(recoveredSnap.referenceBatch?.items['ref-01-cantor']?.status).toBe('skipped_already_approved')

    // Retoma após reinicialização -> conclui todas as referências restantes SEM duplicar ref-01-cantor!
    await orchAfterRestart.resumeReferenceBatch(fixture.run.id, owner)
    const resumedDoneSnap = await waitForBatchIdle(orchAfterRestart, fixture.run.id, owner)
    expect(resumedDoneSnap.referenceBatch?.status).toBe('completed')
    expect(resumedDoneSnap.referenceBatch?.items['ref-01-cantor']?.attempts).toBe(0)
    expect(resumedDoneSnap.dependencyGraph!.graph.nodes['ref-01-cantor']!.currentVersion).toBe(1)
    expect(submitted.length - submittedCountBeforeRestart).toBe(genNodes.length - 1)

    // Verifica Cancelamento preservando aprovadas
    const cancelRes = orchAfterRestart.cancelReferenceBatch(fixture.run.id, owner)
    expect(cancelRes.referenceBatch?.status).toBe('cancelled')
    expect(cancelRes.referenceBatch?.items['ref-01-cantor']?.status).toBe('skipped_already_approved')
  })

  it('Autonomia Real (Zero Cliques Humanos): QC aprova, trava para produção sem falsificar aprovação humana, libera ondas dependentes + cenas e conclui lote inteiro sozinho', async () => {
    const fixture = setupAbbaPaiFixture(tmpDir, owner)
    const { service: mockFlow } = createMockFlowRefService({ creditsPerImage: 5 })

    const qcOrder: string[] = []
    const mockQc: ReferenceVisualQcEvaluator = {
      async evaluateReferenceImage(input) {
        qcOrder.push(input.node.refId)
        return {
          report: {
            inspectedAt: new Date().toISOString(),
            inspectedVersion: input.node.currentVersion,
            inspectedSha256: input.generatedSha256,
            decision: 'approved',
            overallScore: 94,
            summary: `QC autônomo aprovou ${input.node.refId} com 94/100.`,
            rejectionReasons: [],
            checkedCriteria: ALL_9_QC_CATEGORIES.map((category) => ({
              category,
              applicable: true,
              passed: true,
              notes: 'OK',
            })),
            inspectedBy: 'antigravity_multimodal_qc',
            attemptNumber: input.attemptNumber,
          },
          correctedPrompt: null,
        }
      },
    }

    const orchestrator = new AiStudioProductionOrchestrator({
      executor: new AtlasToolsExecutor({ flowRefService: mockFlow }),
      artDirectionService: new AiStudioArtDirectionService(makeFakeAntigravityForArtDirection()),
      visualQcService: mockQc,
    })

    // Espiona approveAndLockReference (aprovação humana) — DEVE ser chamada ZERO vezes!
    const humanApproveSpy = vi.spyOn(orchestrator, 'approveAndLockReference')

    await orchestrator.approveConcept(fixture.run.id, owner, fixture.concept.id, 'Aprovado')
    orchestrator.updateRunSettings(fixture.run.id, owner, { autonomyLevel: 'autonomous_bounded' })

    // Único acionamento: iniciar lote em Modo Autônomo -> zero cliques e zero autorizações até completar todas as ondas!
    await orchestrator.startReferenceBatch(fixture.run.id, owner, {
      approvalMode: 'autonomous',
    })
    const doneSnap = await waitForBatchIdle(orchestrator, fixture.run.id, owner)

    expect(humanApproveSpy).not.toHaveBeenCalled()
    expect(doneSnap.referenceBatch?.status).toBe('completed')
    expect(doneSnap.referenceBatch?.currentPhase).toBe('completed')
    expect(doneSnap.referenceBatch?.nextRefId).toBeNull()
    expect((doneSnap.referenceBatch?.recentActivity?.length ?? 0)).toBeGreaterThan(0)
    expect(doneSnap.referenceBatch?.approvedCount).toBe(doneSnap.referenceBatch?.totalTargets)

    const graph = doneSnap.dependencyGraph!.graph
    const genNodes = Object.values(graph.nodes).filter(
      (n) => n.nodeKind !== 'permanent_singer_identity' && n.nodeKind !== 'permanent_band_identity',
    )
    for (const node of genNodes) {
      expect(node.status).toBe('approved')
      expect(node.autoApprovedByVisualQc).toBe(true)
      expect(node.lockedForProduction).toBe(true)
      expect(node.approvalSource).toBe('autonomous_ai_qc')
      // Nunca marcar falsamente aprovação humana!
      expect(node.visuallyApprovedByHuman).toBe(false)
      expect(node.lockedByHuman).toBe(false)
    }

    // Confirma ordem causal real: cenário principal antes das 4 perspectivas, e banda/plano geral depois dos integrantes!
    expect(qcOrder.indexOf('ref-cenario-principal')).toBeLessThan(qcOrder.indexOf('ref-cenario-persp-1'))
    expect(qcOrder.indexOf('ref-banda-01-caio_moreira')).toBeLessThan(qcOrder.indexOf('ref-03-banda'))
    expect(qcOrder.indexOf('ref-03-banda')).toBeLessThan(qcOrder.indexOf('ref-plano-geral-palco'))

    // Confirma que a etapa de CENAS aceita diretamente as referências aprovadas/travadas pela IA sem bloquear!
    const graphWithScene = {
      ...graph,
      scenes: {
        ...graph.scenes,
        V01: {
          sceneId: 'V01',
          sceneKind: 'vocal' as const,
          requiredRefIds: ['ref-01-cantor', 'ref-cenario-principal', 'ref-plano-geral-palco'],
          staleUpstream: false,
          staleReferenceIds: [],
          boundReferenceVersions: {},
          updatedAt: new Date().toISOString(),
        },
      },
    }
    const sceneReadiness = checkSceneGenerationReadiness(graphWithScene, {
      sceneId: 'V01',
      pertinentRefIds: ['ref-01-cantor', 'ref-cenario-principal', 'ref-plano-geral-palco'],
      fileExistsFn: (p) => fs.existsSync(p),
    })
    expect(sceneReadiness.ready).toBe(true)
    expect(sceneReadiness.boundReferences.length).toBe(3)
    expect(sceneReadiness.boundReferences.every((t) => t.approvedByAutonomousAiQc === true)).toBe(true)
    expect(sceneReadiness.boundReferences.every((t) => t.visuallyApprovedByHuman === false)).toBe(true)
  })

  it('Reprovação Autônoma: aplica reparo determinístico + reforço facial em falha de identidade quando QC omite correctedPrompt, e pede intervenção humana SOMENTE após esgotar retentativas', async () => {
    const fixture = setupAbbaPaiFixture(tmpDir, owner)

    // Dá uma CharacterSheet individual oficial ao Caio Moreira + recorte facial separado para testar reforço facial automático!
    const caioSheetPath = path.join(tmpDir, 'CaioMoreira_CharacterSheet.png')
    const caioFacePath = path.join(tmpDir, 'caio_face.png')
    fs.writeFileSync(caioSheetPath, Buffer.concat([PNG_1X1, Buffer.from('CAIO_SHEET_OFFICIAL')]))
    const artist = aiStudioRepository.getArtistProfileByChannel(fixture.channel.id, owner)!
    aiStudioRepository.upsertArtistProfile({
      ownerUserId: owner,
      channelId: fixture.channel.id,
      stageName: artist.stageName,
      formationType: 'band',
      permanentCharacterSheetPath: fixture.charSheetPath,
      permanentBandSheetPath: fixture.bandSheetPath,
      tattoos: artist.tattoos,
      bandMembers: artist.bandMembers.map((m) =>
        m.name === 'Caio Moreira'
          ? {
              ...m,
              characterSheetPath: caioSheetPath,
              extractedFaceCropPath: caioFacePath,
              primaryImagePath: caioFacePath,
              basePhotoPaths: [caioSheetPath, caioFacePath],
            }
          : m,
      ),
    })

    const submittedByRef: Record<string, SubmittedFlowCall[]> = {}
    const { service: mockFlow } = createMockFlowRefService({
      creditsPerImage: 5,
      onSubmit: (call) => {
        const key = call.prompt.includes('ref-banda-01-caio_moreira')
          ? 'ref-banda-01-caio_moreira'
          : call.prompt.includes('ref-microfone')
            ? 'ref-microfone'
            : 'other'
        submittedByRef[key] = submittedByRef[key] ?? []
        submittedByRef[key]!.push(call)
      },
    })

    const mockQc: ReferenceVisualQcEvaluator = {
      async evaluateReferenceImage(input) {
        // Caso 1: Caio Moreira falha em facial_identity na tentativa 1 SEM correctedPrompt -> sistema deve aplicar fallback + reforço facial!
        if (input.node.refId === 'ref-banda-01-caio_moreira' && input.attemptNumber === 1) {
          return {
            report: {
              inspectedAt: new Date().toISOString(),
              inspectedVersion: input.node.currentVersion,
              inspectedSha256: input.generatedSha256,
              decision: 'rejected',
              overallScore: 52,
              summary: 'Semelhança facial do Caio Moreira ficou abaixo do esperado.',
              rejectionReasons: ['Traços faciais do Caio Moreira divergiram da CharacterSheet oficial.'],
              checkedCriteria: ALL_9_QC_CATEGORIES.map((category) => ({
                category,
                applicable: category === 'facial_identity',
                passed: category !== 'facial_identity',
                notes: category === 'facial_identity' ? 'Rosto divergente na 1a tentativa.' : 'OK',
              })),
              inspectedBy: 'antigravity_multimodal_qc',
              attemptNumber: 1,
            },
            correctedPrompt: null, // força reparo determinístico de fallback!
          }
        }

        // Caso 2: ref-microfone falha em TODAS as tentativas -> deve escalar para waiting_human_approval SOMENTE após esgotar maxRetriesPerRef!
        if (input.node.refId === 'ref-microfone') {
          return {
            report: {
              inspectedAt: new Date().toISOString(),
              inspectedVersion: input.node.currentVersion,
              inspectedSha256: input.generatedSha256,
              decision: 'rejected',
              overallScore: 41,
              summary: 'Microfone ainda com artefatos persistentes.',
              rejectionReasons: ['Pedestal duplo indesejado no microfone.'],
              checkedCriteria: ALL_9_QC_CATEGORIES.map((category) => ({
                category,
                applicable: category === 'custom_microphone',
                passed: category !== 'custom_microphone',
                notes: 'Artefato persistente.',
              })),
              inspectedBy: 'antigravity_multimodal_qc',
              attemptNumber: input.attemptNumber,
            },
            correctedPrompt: `Photorealistic single vintage brushed-nickel condenser microphone on one slim stand for ref-microfone retry ${input.attemptNumber}, clean freijo wood studio background, zero duplicate stands.`,
          }
        }

        return {
          report: {
            inspectedAt: new Date().toISOString(),
            inspectedVersion: input.node.currentVersion,
            inspectedSha256: input.generatedSha256,
            decision: 'approved',
            overallScore: 95,
            summary: 'Aprovado visualmente.',
            rejectionReasons: [],
            checkedCriteria: [],
            inspectedBy: 'antigravity_multimodal_qc',
            attemptNumber: input.attemptNumber,
          },
          correctedPrompt: null,
        }
      },
    }

    const orchestrator = new AiStudioProductionOrchestrator({
      executor: new AtlasToolsExecutor({ flowRefService: mockFlow }),
      artDirectionService: new AiStudioArtDirectionService(makeFakeAntigravityForArtDirection()),
      visualQcService: mockQc,
    })

    await orchestrator.approveConcept(fixture.run.id, owner, fixture.concept.id, 'Aprovado')

    await orchestrator.startReferenceBatch(fixture.run.id, owner, {
      approvalMode: 'autonomous',
      maxRetriesPerRef: 2,
    })
    const endSnap = await waitForBatchIdle(orchestrator, fixture.run.id, owner)
    const batch = endSnap.referenceBatch!

    // Caio Moreira foi reprovado na 1a, recebeu reparo determinístico + reforço facial na 2a e foi aprovado automaticamente (resetando flag de retry após aprovação)!
    expect(batch.items['ref-banda-01-caio_moreira']?.attempts).toBe(2)
    expect(batch.items['ref-banda-01-caio_moreira']?.promptRevisedCount).toBe(1)
    expect(batch.items['ref-banda-01-caio_moreira']?.useFaceReinforcementOnRetry).toBe(false)
    expect(batch.items['ref-banda-01-caio_moreira']?.status).toBe('approved')

    const caioCalls = submittedByRef['ref-banda-01-caio_moreira'] ?? []
    expect(caioCalls.length).toBe(2)
    // 1a tentativa: apenas CharacterSheet oficial do músico (pode ser enviada via alias versionado com hash `_h<12hex>` em `_upload_cache`, sem recorte facial desnecessário)
    expect(caioCalls[0]!.referencePaths.some((p) => path.basename(p).startsWith('CaioMoreira_CharacterSheet'))).toBe(true)
    expect(caioCalls[0]!.referencePaths.some((p) => path.basename(p).startsWith('caio_face'))).toBe(false)
    // 2a tentativa: CharacterSheet oficial + reforço facial complementar + prompt reparado determinístico!
    expect(caioCalls[1]!.referencePaths.some((p) => path.basename(p).startsWith('CaioMoreira_CharacterSheet'))).toBe(true)
    expect(caioCalls[1]!.referencePaths.some((p) => path.basename(p).startsWith('caio_face'))).toBe(true)
    expect(caioCalls[1]!.prompt).toContain('CRITICAL QC CORRECTION')

    // ref-microfone esgotou as 2 retentativas -> lote terminou tudo que era independente e só então pediu intervenção humana!
    expect(batch.items['ref-microfone']?.attempts).toBe(2)
    expect(batch.items['ref-microfone']?.status).toBe('rejected')
    expect(batch.status).toBe('waiting_human_approval')
    expect(batch.currentPhase).toBe('waiting_human_approval')
    // Referências independentes (ex.: perspectivas do cenário e banda) continuaram e foram aprovadas!
    expect(endSnap.dependencyGraph!.graph.nodes['ref-cenario-persp-4']?.status).toBe('approved')
    expect(endSnap.dependencyGraph!.graph.nodes['ref-03-banda']?.status).toBe('approved')
  })

  it('Sessão FlowPilot ocupada (FLOW_SESSION_BUSY) não consome tentativas, não vira reprovação do QC e o lote retoma sozinho', async () => {
    const fixture = setupAbbaPaiFixture(tmpDir, owner)
    const { service: mockFlow, submitted } = createMockFlowRefService({ creditsPerImage: 5 })
    // Simula outra produção/perfil ocupando a sessão única do FlowPilot nas 4 primeiras chamadas (antes do envio).
    const realExecute = mockFlow.executeAuthorizedReferenceGeneration.bind(mockFlow)
    let busyResponses = 4
    mockFlow.executeAuthorizedReferenceGeneration = async (input) => {
      if (busyResponses > 0) {
        busyResponses -= 1
        return {
          status: 'retryable_error',
          requestId: input.requestId,
          error: { code: 'FLOW_SESSION_BUSY', message: 'Selftest indisponível enquanto um job está em execução no FlowPilot.' },
        }
      }
      return realExecute(input)
    }
    const orchestrator = new AiStudioProductionOrchestrator({
      executor: new AtlasToolsExecutor({ flowRefService: mockFlow }),
      artDirectionService: new AiStudioArtDirectionService(makeFakeAntigravityForArtDirection()),
      visualQcService: {
        async evaluateReferenceImage() {
          throw new Error('QC autônomo não deve rodar no Modo Guiado')
        },
      },
      referenceBatchInfraRetry: { baseDelayMs: 5, maxDelayMs: 20, maxRetriesPerItem: 6 },
    })
    await orchestrator.approveConcept(fixture.run.id, owner, fixture.concept.id, 'Aprovado')
    await orchestrator.startReferenceBatch(fixture.run.id, owner, {})
    const snap = await waitForBatchIdle(orchestrator, fixture.run.id, owner)
    const batch = snap.referenceBatch!

    expect(busyResponses).toBe(0)
    expect(batch.status).toBe('waiting_human_approval')
    const items = Object.values(batch.items)
    // Nenhuma referência reprovada ou falha por causa da sessão ocupada
    expect(items.filter((i) => i.status === 'failed' || i.status === 'rejected')).toEqual([])
    // A referência que esperou a sessão foi gerada com UMA tentativa contabilizada
    const waited = items.filter((i) => (i.infraRetries ?? 0) > 0)
    expect(waited.length).toBeGreaterThan(0)
    for (const item of waited) {
      expect(item.attempts).toBe(1)
      expect(item.status).toBe('waiting_human_approval')
    }
    expect(submitted.length).toBe(items.filter((i) => i.status === 'waiting_human_approval').length)
    expect(batch.currentStageLabel ?? '').not.toMatch(/agente de QC/i)
  })

  it('Dois cliques em "Gerar todas as referências" não criam dois executores nem enviam a mesma referência duas vezes', async () => {
    const fixture = setupAbbaPaiFixture(tmpDir, owner)
    const { service: mockFlow, submitted } = createMockFlowRefService({ creditsPerImage: 5 })
    const orchestrator = new AiStudioProductionOrchestrator({
      executor: new AtlasToolsExecutor({ flowRefService: mockFlow }),
      artDirectionService: new AiStudioArtDirectionService(makeFakeAntigravityForArtDirection()),
      visualQcService: {
        async evaluateReferenceImage() {
          throw new Error('QC autônomo não deve rodar no Modo Guiado')
        },
      },
    })
    await orchestrator.approveConcept(fixture.run.id, owner, fixture.concept.id, 'Aprovado')
    const results = await Promise.allSettled([
      orchestrator.startReferenceBatch(fixture.run.id, owner, {}),
      orchestrator.startReferenceBatch(fixture.run.id, owner, {}),
    ])
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    const rejected = results.find((r) => r.status === 'rejected') as PromiseRejectedResult
    expect(String(rejected.reason?.message ?? rejected.reason)).toMatch(/sendo iniciado|em execução/i)

    const snap = await waitForBatchIdle(orchestrator, fixture.run.id, owner)
    const items = Object.values(snap.referenceBatch!.items)
    // Cada referência tem prompt próprio: prompts repetidos indicariam a mesma referência enviada duas vezes.
    const submittedPrompts = submitted.map((call) => call.prompt)
    expect(new Set(submittedPrompts).size).toBe(submittedPrompts.length)
    expect(submitted.length).toBe(items.filter((i) => i.status === 'waiting_human_approval').length)
  })

  it('Proteção contra race condition: aprovação humana concorrente durante avaliação assíncrona do QC não é sobrescrita por grafo obsoleto', async () => {
    const fixture = setupAbbaPaiFixture(tmpDir, owner)
    const { service: mockFlow } = createMockFlowRefService({ creditsPerImage: 5 })

    let releaseCenarioQc: (() => void) | null = null
    let cenarioQcStartedResolve: (() => void) | null = null
    const cenarioQcStarted = new Promise<void>((resolve) => {
      cenarioQcStartedResolve = resolve
    })

    const mockQc: ReferenceVisualQcEvaluator = {
      async evaluateReferenceImage(input) {
        if (input.node.refId === 'ref-cenario-principal') {
          cenarioQcStartedResolve?.()
          await new Promise<void>((resolve) => {
            releaseCenarioQc = resolve
          })
        }
        return {
          report: {
            inspectedAt: new Date().toISOString(),
            inspectedVersion: input.node.currentVersion,
            inspectedSha256: input.generatedSha256,
            decision: 'approved',
            overallScore: 96,
            summary: 'QC concluído.',
            rejectionReasons: [],
            checkedCriteria: [],
            inspectedBy: 'antigravity_multimodal_qc',
            attemptNumber: input.attemptNumber,
          },
          correctedPrompt: null,
        }
      },
    }

    const orchestrator = new AiStudioProductionOrchestrator({
      executor: new AtlasToolsExecutor({ flowRefService: mockFlow }),
      artDirectionService: new AiStudioArtDirectionService(makeFakeAntigravityForArtDirection()),
      visualQcService: mockQc,
    })

    await orchestrator.approveConcept(fixture.run.id, owner, fixture.concept.id, 'Aprovado')

    await orchestrator.startReferenceBatch(fixture.run.id, owner, {
      approvalMode: 'autonomous',
    })

    // Espera o QC assíncrono de ref-cenario-principal iniciar
    await cenarioQcStarted

    // Enquanto o QC assíncrono roda (~25s em produção), usuário clica manualmente em "Aprovar e travar" no cenário!
    await orchestrator.approveAndLockReference(
      fixture.run.id,
      owner,
      'ref-cenario-principal',
      'Usuário travou manualmente durante o QC assíncrono',
    )

    // Libera o QC assíncrono -> não pode sobrescrever a aprovação humana gravada concorrentemente!
    releaseCenarioQc?.()

    const finalSnap = await waitForBatchIdle(orchestrator, fixture.run.id, owner)
    expect(finalSnap.referenceBatch?.status).toBe('completed')

    const cenarioNode = finalSnap.dependencyGraph!.graph.nodes['ref-cenario-principal']!
    expect(cenarioNode.status).toBe('approved')
    expect(cenarioNode.visuallyApprovedByHuman).toBe(true)
    expect(cenarioNode.lockedByHuman).toBe(true)
    expect(cenarioNode.lockedForProduction).toBe(true)
    expect(cenarioNode.approvalSource).toBe('human')
    // O relatório de QC também foi preservado para auditoria sem destruir a trava humana!
    expect(cenarioNode.latestVisualQc?.overallScore).toBe(96)
  })

  it('Modo Autônomo contínuo: retentativa de banda/músico nunca auto-contamina com editExistingVersion e orquestrador abre novas rodadas sem parar em waiting_human_approval', async () => {
    const fixture = setupAbbaPaiFixture(tmpDir, owner)
    const { service: mockFlow } = createMockFlowRefService({ creditsPerImage: 0 })
    const bandCalls: Array<{ refId: string; editExistingVersion?: boolean }> = []
    const realExecute = mockFlow.executeAuthorizedReferenceGeneration.bind(mockFlow)
    mockFlow.executeAuthorizedReferenceGeneration = async (input) => {
      if (input.referenceId === 'ref-03-banda') {
        bandCalls.push({ refId: input.referenceId, editExistingVersion: input.editExistingVersion })
      }
      return realExecute(input)
    }

    let bandaRejectionsLeft = 4 // Excede 1 rodada inteira (3 tentativas) -> exige retomada autônoma automática na rodada 2!
    const mockQc: ReferenceVisualQcEvaluator = {
      async evaluateReferenceImage(input) {
        if (input.node.refId === 'ref-03-banda' && bandaRejectionsLeft > 0) {
          bandaRejectionsLeft -= 1
          return {
            report: {
              inspectedAt: new Date().toISOString(),
              inspectedVersion: input.node.currentVersion,
              inspectedSha256: input.generatedSha256,
              decision: 'rejected',
              overallScore: 70,
              summary: 'Figurino da banda divergente na tentativa anterior.',
              rejectionReasons: ['Jaqueta do baixista fora da paleta da Bíblia Visual.'],
              checkedCriteria: ALL_9_QC_CATEGORIES.map((category) => ({
                category,
                applicable: category === 'wardrobe_bible_fidelity',
                passed: category !== 'wardrobe_bible_fidelity',
                notes: category === 'wardrobe_bible_fidelity' ? 'Cor incorreta.' : 'ok',
              })),
              inspectedBy: 'antigravity_multimodal_qc',
              attemptNumber: input.attemptNumber,
            },
            correctedPrompt: `Photorealistic harmonized full band in bone-dry courtyard with exact sand-beige overshirt retry ${input.attemptNumber}.`,
          }
        }
        return {
          report: {
            inspectedAt: new Date().toISOString(),
            inspectedVersion: input.node.currentVersion,
            inspectedSha256: input.generatedSha256,
            decision: 'approved',
            overallScore: 95,
            summary: 'Aprovada.',
            rejectionReasons: [],
            checkedCriteria: ALL_9_QC_CATEGORIES.map((category) => ({
              category,
              applicable: true,
              passed: true,
              notes: 'ok',
            })),
            inspectedBy: 'antigravity_multimodal_qc',
            attemptNumber: input.attemptNumber,
          },
          correctedPrompt: null,
        }
      },
    }

    const orchestrator = new AiStudioProductionOrchestrator({
      executor: new AtlasToolsExecutor({ flowRefService: mockFlow }),
      artDirectionService: new AiStudioArtDirectionService(makeFakeAntigravityForArtDirection()),
      visualQcService: mockQc,
    })
    orchestrator.autonomousAdvanceEnabledInTests = true
    orchestrator.autonomousReferenceResumeCooldownMs = 0

    await orchestrator.approveConcept(fixture.run.id, owner, fixture.concept.id, 'Aprovado')
    orchestrator.updateRunSettings(fixture.run.id, owner, { autonomyLevel: 'autonomous_bounded' })

    const deadline = Date.now() + 20_000
    let snap = orchestrator.getWorkspaceSnapshot(fixture.run.id, owner)
    while (Date.now() < deadline && snap.referenceBatch?.status !== 'completed') {
      await new Promise((r) => setTimeout(r, 40))
      snap = orchestrator.getWorkspaceSnapshot(fixture.run.id, owner)
    }

    expect(snap.referenceBatch?.status).toBe('completed')
    expect(snap.referenceBatch?.autonomousAdvancerOwned).toBe(true)
    expect((snap.referenceBatch?.autonomousResumeRounds ?? 0)).toBeGreaterThanOrEqual(1)
    expect(snap.dependencyGraph!.graph.nodes['ref-03-banda']?.status).toBe('approved')
    expect(snap.dependencyGraph!.graph.nodes['ref-plano-geral-palco']?.status).toBe('approved')
    expect(bandCalls.length).toBe(5)
    // Nenhuma retentativa de banda completa pode auto-contaminar via editExistingVersion: true
    expect(bandCalls.every((c) => c.editExistingVersion === false)).toBe(true)
    // Encerra qualquer timer residual do storyboard automático do teste
    orchestrator.autonomousAdvanceEnabledInTests = false
    orchestrator.cancelPendingJobs(fixture.run.id, owner)
  })
})
