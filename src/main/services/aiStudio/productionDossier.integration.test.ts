import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppDatabase } from '../../db/database'
import { createIsolatedTestDb } from './aiStudioTestDb'

/**
 * Vínculo Editor ↔ Clipe com IA ↔ Google Flow, com SQLite e arquivos reais.
 * O transporte do Flow é um espião: nenhuma geração pode ser enviada.
 */

let activeDb: AppDatabase | null = null
let tempRoot = ''

vi.mock('../../db/database', async () => {
  const actual = await vi.importActual<typeof import('../../db/database')>('../../db/database')
  return {
    ...actual,
    getDb: () => {
      if (!activeDb) throw new Error('Test DB not initialized')
      return activeDb
    },
    flushDatabasePersist: () => activeDb?.persist(),
    getUserDataPath: () => tempRoot,
  }
})
vi.mock('../../paths', () => ({
  getUserDataPath: () => tempRoot,
  getWorkspaceRoot: () => tempRoot,
  getDatabasePath: () => path.join(tempRoot, 'atlas-studio.db'),
  getEditorRoot: () => path.join(tempRoot, 'editor'),
}))

import { createEmptyTimeline } from '../../../shared/editor/timelineOps'
import {
  buildAgenticChatPrompt,
  resolveAgenticContextScopes,
  type AgenticChatContextScope,
} from '../../../shared/editor/agenticChatContext'
import { validateAndEnrichExpansionPrompt } from '../../../shared/creativeEngine/cinematicExpansion'
import type { EditorProject } from '../../../shared/editor/types'
import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { channelRepository } from '../../repositories/channelRepository'
import { editorRepository } from '../../repositories/editorRepository'
import { projectRepository } from '../../repositories/projectRepository'
import { runFfmpegResult } from '../audio/ffmpeg'
import { CinematicExpansionOrchestrator } from '../creativeEngine/CinematicExpansionOrchestrator'
import { CinematicExpansionStore } from '../creativeEngine/CinematicExpansionStore'
import { FlowExpansionQueueBridge } from '../creativeEngine/FlowExpansionQueueBridge'
import { FlowDispatchGovernor } from '../flow/FlowDispatchGovernor'
import { createCreativeRuntimeMcpExtension } from '../creativeRuntime/CreativeRuntimeMcpExtension'
import { handleCreateContactSheet, handleGetProductionContextManifest, handleGetStoryboardAndAssets } from './agentWorkspaceTools'
import { persistentProductionQueueStore } from './PersistentProductionQueueStore'
import {
  buildProductionDossier,
  linkFlowProjectFromChat,
  resolveLinkedProductionRun,
  sceneImagesAsExpansionReferences,
} from './productionDossier'

const FLOW_A = '11111111-2222-4333-8444-555555555555'
const FLOW_B = '99999999-2222-4333-8444-555555555555'

async function makeImage(dest: string, color: string) {
  fs.mkdirSync(path.dirname(dest), { recursive: true })
  const res = await runFfmpegResult(
    ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `color=c=${color}:s=320x180:d=0.1`, '-frames:v', '1', dest],
    { timeoutMs: 60_000 },
  )
  if (res.code !== 0) throw new Error(res.stderr)
  // Como as imagens reais do Flow: um bloco EXIF grande logo após o cabeçalho JFIF. Sem ele o
  // FFmpeg usa outro leitor, que aceita `-ss 0`, e o teste não pega a falha real.
  const jpeg = fs.readFileSync(dest)
  const exif = Buffer.alloc(5864)
  exif.writeUInt16BE(0xffe1, 0)
  exif.writeUInt16BE(exif.length - 2, 2)
  exif.write('Exif', 4, 'latin1')
  fs.writeFileSync(dest, Buffer.concat([jpeg.subarray(0, 20), exif, jpeg.subarray(20)]))
}

async function seed() {
  const folder = path.join(tempRoot, 'O Céu')
  fs.mkdirSync(folder, { recursive: true })
  const channel = channelRepository.create({ name: 'Artista', description: '', channelType: 'music', color: '#d97706' })
  const music = projectRepository.create({
    channelId: channel.id,
    name: 'O Céu Já Cantava',
    description: '',
    projectType: 'music',
    projectFolderPath: folder,
  })
  const newRun = () =>
    aiStudioRepository.createRun({
      projectId: music.id,
      channelId: channel.id,
      imageModel: 'Nano Banana 3',
      brollModel: 'Veo 3.1 - Lite [Lower Priority]',
      userCreativeNotes: 'Natal simples, sem neve.',
    })
  const run = newRun()
  const editor = editorRepository.createProject({
    name: 'O Céu Já Cantava',
    aspect: '16:9',
    channelId: channel.id,
    musicProjectId: music.id,
    timeline: createEmptyTimeline('16:9'),
  })
  aiStudioRepository.updateRunStatus(run.id, { editorProjectId: editor.id })
  // Outra produção da mesma música, mais recente, que não é a origem deste projeto do editor.
  const otherRun = newRun()

  const scene = (sceneNumber: number, sceneId: string, musicalSection: string, start: number) => ({
    sceneId,
    sceneNumber,
    sceneKind: 'vocal_lipsync' as const,
    intervalClass: 'vocal',
    requiresLipSync: true,
    editStartSec: start,
    editEndSec: start + 10,
    genStartSec: start,
    genEndSec: start + 10,
    syncOffsetSec: 0,
    flowPrompt: `Prompt do storyboard ${sceneId}`,
    attributes: { sceneId, musicalSection },
  })
  aiStudioRepository.saveStoryboardScenes({
    runId: run.id,
    projectId: music.id,
    scenes: [scene(1, 'V01', 'Verso 1', 0), scene(2, 'V02', 'Refrão', 10), scene(3, 'V03', 'Ponte', 20)],
  })
  const image = async (
    sceneNumber: number,
    version: number,
    approvalStatus: 'approved' | 'rejected' | 'pending',
    provider = 'google_flow_flowpilot',
  ) => {
    const localPath = path.join(folder, '06_Imagens', `V0${sceneNumber}_v${version}.jpg`)
    await makeImage(localPath, sceneNumber === 1 ? 'red' : 'blue')
    return aiStudioRepository.saveSceneAsset({
      projectId: music.id,
      runId: run.id,
      sceneNumber,
      sceneId: `V0${sceneNumber}`,
      assetRole: 'frame_image',
      version,
      localPath,
      sha256: `${sceneNumber}-${version}`,
      fileSize: fs.statSync(localPath).size,
      mimeType: 'image/jpeg',
      provider,
      promptUsed: provider === 'manual_import' ? 'Importação manual do usuário' : `Prompt Flow V0${sceneNumber} v${version}`,
      approvalStatus,
    })
  }
  await image(1, 1, 'approved')
  await image(1, 2, 'rejected')
  const v02 = await image(2, 1, 'approved', 'manual_import')
  await image(3, 1, 'pending')
  return { music, run, otherRun, editor: editorRepository.getProject(editor.id)!, v02 }
}

function promptFor(project: EditorProject, scopes: AgenticChatContextScope[]) {
  return buildAgenticChatPrompt({
    userText: 'Crie B-rolls para o refrão',
    mode: 'execute',
    autonomyMode: 'autonomous_direction',
    provider: 'claude',
    scopes,
    context: {
      editorProjectId: project.id,
      mcpProjectId: project.musicProjectId!,
      runId: null,
      projectName: project.name,
      aspect: '16:9',
      fps: 24,
      durationSec: 30,
      timelineVersion: 1,
      production: buildProductionDossier(resolveLinkedProductionRun(project), project),
    },
    historyMessages: [],
    mcpAttached: true,
    exposedTools: ['create_contact_sheet'],
  })
}

beforeEach(async () => {
  tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-dossie-'))
  activeDb = await createIsolatedTestDb(path.join(tempRoot, 'atlas-studio.db'))
})
afterEach(() => {
  activeDb = null
  fs.rmSync(tempRoot, { recursive: true, force: true })
})

describe('Dossiê da produção no AI Director', () => {
  it('prompt e ferramentas usam a produção de origem, e não a mais recente da música', async () => {
    const { run, otherRun, editor, music } = await seed()
    persistentProductionQueueStore.upsertFlowProjectBinding({
      runId: run.id,
      ownerUserId: 'local_default',
      projectId: music.id,
      flowProjectId: FLOW_A,
      flowProjectTitle: 'Atlas AI Studio — O Céu Já Cantava',
      accountId: 'conta@exemplo.com',
    })
    // A outra produção passa a ser a atualizada por último.
    activeDb!.prepare('UPDATE ai_studio_runs SET updated_at = ? WHERE id = ?').run('2099-01-01T00:00:00.000Z', otherRun.id)
    expect(resolveLinkedProductionRun(editor)?.id).toBe(run.id)

    const manifest = handleGetProductionContextManifest('r1', { projectId: music.id, editorProjectId: editor.id }, 'local_default')
    expect(manifest.data).toMatchObject({ run: { id: run.id }, flowProject: { id: FLOW_A } })
    const board = handleGetStoryboardAndAssets('r2', { projectId: music.id }, 'local_default')
    expect(board.data).toMatchObject({ runId: run.id, flowProject: { id: FLOW_A }, imageModel: 'Nano Banana 3' })
    expect(JSON.stringify(board.data)).toContain('Prompt Flow V01 v1')

    const prompt = promptFor(editor, ['visual_flow'])
    expect(prompt).toContain(`https://flow.google.com/project/${FLOW_A}`)
    expect(prompt).toContain('Natal simples, sem neve.')
    expect(prompt).toContain('frame:V01 · Verso 1 · 0.0–10.0s · aprovada, cena de LipSync, só imagem provisória (sem vídeo) · "Prompt Flow V01 v1"')
    expect(prompt).toContain('"Prompt do storyboard V02"') // importada à mão: descreve pela cena
    expect(prompt).toContain('frame:V03 · Ponte · 20.0–30.0s · pendente')
    expect(prompt).not.toContain('V01 v2')
    expect(prompt).not.toContain('conta@exemplo.com')
    // Fora do escopo visual vai só o resumo.
    const summary = promptFor(editor, ['edit'])
    expect(summary).toContain('3 cena(s) com imagem criada')
    expect(summary).not.toContain('frame:V01')

    // Arquivo apagado: a cena e o prompt continuam, mas ela não vira quadro inicial.
    fs.rmSync(path.join(tempRoot, 'O Céu', '06_Imagens', 'V01_v1.jpg'))
    expect(promptFor(editor, ['visual_flow'])).toContain('só imagem provisória (sem vídeo), arquivo ausente · "Prompt Flow V01 v1"')
    expect(sceneImagesAsExpansionReferences(run, editor).map((r) => r.refId)).toEqual(['frame:V02'])
  })

  it('a IA consegue ver as imagens das cenas e saber qual é qual', async () => {
    const { editor, music } = await seed()
    const res = await handleCreateContactSheet(
      'r3',
      { projectId: music.id, editorProjectId: editor.id, storyboardFrames: true },
      'local_default',
    )
    expect(res.status).toBe('ok')
    expect(res.mcpImages).toHaveLength(1)
    const data = res.data as { cells: Array<{ position: number; refId: string }>; totalImages: number; hasMore: boolean }
    expect(data.cells.map((c) => [c.position, c.refId])).toEqual([[1, 'frame:V01'], [2, 'frame:V02'], [3, 'frame:V03']])
    expect(data).toMatchObject({ totalImages: 3, hasMore: false })
    const last = await handleCreateContactSheet('r4', { projectId: music.id, storyboardFrames: true, offset: 2 }, 'local_default')
    expect((last.data as typeof data).cells.map((c) => c.refId)).toEqual(['frame:V03'])
    const none = await handleCreateContactSheet('r5', { projectId: music.id, storyboardFrames: true, offset: 9 }, 'local_default')
    expect(none.status).toBe('fatal_error')
  })

  it('planeja o B-roll a partir da imagem citada, no projeto do Flow da produção, sem gerar nada', async () => {
    const { editor, v02 } = await seed()
    expect(linkFlowProjectFromChat(editor, `use https://flow.google.com/project/${FLOW_A}?hl=en`)).toContain('vinculado')
    const submit = vi.fn()
    const bridge = new FlowExpansionQueueBridge({
      providerAdapter: {
        getCapabilities: async () => null,
        listFlowProjects: async () => [],
        inspectRemoteFlowProject: async () => null,
        submitImage: submit,
        submitVideo: submit,
      } as unknown as NonNullable<ConstructorParameters<typeof FlowExpansionQueueBridge>[0]>['providerAdapter'],
    })
    const ext = createCreativeRuntimeMcpExtension({
      expansionOrchestrator: new CinematicExpansionOrchestrator({
        store: new CinematicExpansionStore(path.join(tempRoot, 'exp')),
        flowBridge: bridge,
      }),
      runtimeHomeOverride: path.join(tempRoot, 'runtime'),
    })
    const proposal = (artisticPurpose: string, refs: string[], at: number) => ({
      artisticPurpose,
      category: 'symbolic',
      creativeRationale: 'Ligação com a letra do refrão',
      musicalSection: 'Refrão',
      suggestedTimestampSec: at,
      desiredTimelineDurationSec: 4,
      videoPrompt: `Slow push-in across ${artisticPurpose}, warm candle light, 35mm lens, soft haze drifting`,
      requiredReferenceIds: refs,
    })
    const res = await ext.execute('expansion_plan_cinematic_brolls', {
      editorProjectId: editor.id,
      quantityMode: 'custom',
      customCount: 3,
      proposals: [
        // V01 existe, mas a ordem citada pela proposta prevalece.
        proposal('an empty wooden manger', ['frame:V02', 'frame:V01'], 12),
        proposal('a quiet village road at dusk', [], 18),
        proposal('a lantern by the door', ['frame:V03'], 24), // ainda não aprovada
      ],
    })
    expect(res.status).toBe('ok')
    const session = (res.data as {
      session: {
        boundRemoteFlowProjectId: string
        creativeDecisions: string[]
        requests: Array<{ artisticPurpose: string; generationStrategy: string; reusedReferencePath: string | null; selectedModel: string; status: string }>
      }
    }).session
    expect(session.boundRemoteFlowProjectId).toBe(FLOW_A)
    const byPurpose = (text: string) => session.requests.find((r) => r.artisticPurpose.includes(text))!
    expect(byPurpose('manger')).toMatchObject({
      generationStrategy: 'image_to_video_existing_ref',
      reusedReferencePath: v02.localPath,
      selectedModel: 'Veo 3.1 - Lite [Lower Priority]',
      status: 'planned',
    })
    // Sem imagem citada, a cena não herda um quadro qualquer do storyboard.
    expect(byPurpose('village').reusedReferencePath).toBeNull()
    expect(byPurpose('lantern').reusedReferencePath).toBeNull()
    expect(session.creativeDecisions.join(' ')).toContain('frame:V03')
    expect(submit).not.toHaveBeenCalled()

    // Replanejar as mesmas cenas pendentes reaproveita a sessão `phase_a_planning` sem criar uma sessão vazia!
    const resAgain = await ext.execute('expansion_plan_cinematic_brolls', {
      editorProjectId: editor.id,
      quantityMode: 'custom',
      customCount: 3,
      proposals: [
        proposal('an empty wooden manger', ['frame:V02', 'frame:V01'], 12),
        proposal('a quiet village road at dusk', [], 18),
        proposal('a lantern by the door', ['frame:V03'], 24),
      ],
    })
    expect(resAgain.status).toBe('ok')
    const reusedSession = (resAgain.data as { session: { sessionId: string; requests: unknown[] } }).session
    expect(reusedSession.sessionId).toBe((res.data as { session: { sessionId: string } }).session.sessionId)
    expect(reusedSession.requests).toHaveLength(3)
  })

  it('vincula o Flow pelo link do chat sem trocar vínculo existente nem dividir projeto entre produções', async () => {
    const { editor, music } = await seed()
    expect(linkFlowProjectFromChat(editor, 'crie um b-roll no flow')).toBeNull()
    expect(linkFlowProjectFromChat(editor, `https://exemplo.com/project/${FLOW_A}`)).toBeNull()
    expect(promptFor(editor, ['visual_flow'])).toContain('Projeto no Google Flow: não registrado')

    linkFlowProjectFromChat(editor, `https://labs.google/fx/pt/tools/flow/project/${FLOW_A}`)
    expect(buildProductionDossier(resolveLinkedProductionRun(editor), editor).flowProject?.id).toBe(FLOW_A)
    expect(linkFlowProjectFromChat(editor, `https://flow.google.com/project/${FLOW_B}`)).toContain('Não troquei')
    expect(buildProductionDossier(resolveLinkedProductionRun(editor), editor).flowProject?.id).toBe(FLOW_A)

    const standalone = editorRepository.createProject({ name: 'Avulso', aspect: '16:9', timeline: createEmptyTimeline('16:9') })
    expect(resolveLinkedProductionRun(standalone)).toBeNull()
    expect(linkFlowProjectFromChat(standalone, `https://flow.google.com/project/${FLOW_A}`)).toContain('outra produção')
    expect(linkFlowProjectFromChat(standalone, `https://flow.google.com/project/${FLOW_B}`)).toContain('vinculado')
    expect(buildProductionDossier(null, standalone)).toMatchObject({ runId: null, images: [], flowProject: { id: FLOW_B } })
    expect(music.id).not.toBe(standalone.id)
  })

  it('expõe ideias/conceitos, referências da Bíblia Visual (incluindo folha de contato) e mantém escopo visual em follow-ups de status', async () => {
    const { run, editor, music } = await seed()
    const conceptApproved = aiStudioRepository.saveConceptProposal({
      ownerUserId: 'local_default',
      runId: run.id,
      projectId: music.id,
      slotIndex: 1,
      title: 'Rocha Sob o Céu Aberto',
      format: 'live_show',
      artisticConcept: 'Festival punk gospel ao ar livre sob o entardecer dourado.',
      summaryScript: 'Show ao vivo com evolução do céu em 4 atos.',
      cinematographyLanguage: '35mm documental handheld sem haze artificial.',
      editingStrategy: 'Alternar performances sincronizadas com B-rolls de plateia.',
      visualIdentity: 'Entardecer dourado e box truss preto fosco.',
      emotionalCurve: 'Crescente até o clímax coletivo.',
      differentiationSummary: 'Sem fumaça artificial.',
      recommendedTool: 'veo3',
      estimatedCostSummary: '0 créditos no plano Lite',
      requiredAssetsSummary: 'Palco master e referências da banda',
    } as unknown as Parameters<typeof aiStudioRepository.saveConceptProposal>[0])
    aiStudioRepository.saveConceptProposal({
      ownerUserId: 'local_default',
      runId: run.id,
      projectId: music.id,
      slotIndex: 2,
      title: 'Arena 360 Alternativa',
      format: 'hybrid',
      artisticConcept: 'Palco circular em concreto.',
      summaryScript: 'Alternativa circular.',
      cinematographyLanguage: 'Câmera circular.',
      editingStrategy: 'Cortes curtos.',
      visualIdentity: 'Concreto e luz quente.',
      emotionalCurve: 'Constante.',
      differentiationSummary: 'Arena 360.',
      recommendedTool: 'veo3',
      estimatedCostSummary: '0 créditos',
      requiredAssetsSummary: 'Arena 360',
    } as unknown as Parameters<typeof aiStudioRepository.saveConceptProposal>[0])
    aiStudioRepository.updateRunStatus(run.id, { approvedConceptId: conceptApproved.id })

    const stageRefPath = path.join(tempRoot, 'O Céu', '04_Referencias', 'ref-palco-master-wide.jpg')
    const sheetRefPath = path.join(tempRoot, 'O Céu', '04_Referencias', 'perm-cantor-sheet.jpg')
    await makeImage(stageRefPath, 'green')
    await makeImage(sheetRefPath, 'yellow')
    aiStudioRepository.saveVisualDependencyGraph({
      runId: run.id,
      projectId: music.id,
      flowProjectId: FLOW_A,
      flowProjectTitle: 'Atlas AI Studio — O Céu Já Cantava',
      graph: {
        nodes: {
          'ref-palco-master-wide': {
            refId: 'ref-palco-master-wide',
            label: 'Palco Master Wide',
            nodeKind: 'scenario_base',
            status: 'approved',
            currentLocalPath: stageRefPath,
          },
          'perm-cantor-sheet': {
            refId: 'perm-cantor-sheet',
            label: 'Character Sheet Oficial',
            nodeKind: 'artist_character_sheet',
            status: 'permanent_registered',
            currentLocalPath: sheetRefPath,
          },
        },
      } as unknown as Parameters<typeof aiStudioRepository.saveVisualDependencyGraph>[0]['graph'],
    })

    const dossier = buildProductionDossier(resolveLinkedProductionRun(editor), editor)
    expect(dossier.concepts.map((c) => [c.title, c.approved])).toEqual([
      ['Rocha Sob o Céu Aberto', true],
      ['Arena 360 Alternativa', false],
    ])
    expect(dossier.referenceImages).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ refId: 'ref-palco-master-wide', usableAsStartFrame: true, fileAvailable: true }),
        expect.objectContaining({ refId: 'perm-cantor-sheet', usableAsStartFrame: false, fileAvailable: true }),
      ]),
    )

    const prompt = promptFor(editor, ['visual_flow'])
    expect(prompt).toContain('Rocha Sob o Céu Aberto')
    expect(prompt).toContain('Arena 360 Alternativa')
    expect(prompt).toContain('ref-palco-master-wide')
    expect(prompt).toContain('productionReferences: true')

    const refSheet = await handleCreateContactSheet(
      'r-refs',
      { projectId: music.id, editorProjectId: editor.id, productionReferences: true },
      'local_default',
    )
    expect(refSheet.status).toBe('ok')
    expect(refSheet.mcpImages).toHaveLength(1)
    expect((refSheet.data as { cells: Array<{ refId: string }> }).cells.map((c) => c.refId)).toEqual(
      expect.arrayContaining(['ref-palco-master-wide', 'perm-cantor-sheet']),
    )

    // Follow-up como "nao ta gerando nada" após geração no Flow nunca cai em chat_light sem MCP.
    const scopesAfterFlow = resolveAgenticContextScopes({
      userText: 'nao ta gerando nada',
      mode: 'consult',
      recentMessages: [
        {
          id: 'm1',
          role: 'assistant',
          text: 'Geração iniciada no Flow: 1 cena(s) com Veo 3.1 - Lite.',
          createdAt: new Date().toISOString(),
          toolIntent: 'flow_visual',
        },
      ],
    })
    expect(scopesAfterFlow).toContain('visual_flow')
  })

  it('não bloqueia cláusulas negativas em prompts de B-roll e prioriza geração pedida no Editor na fila global do Flow', async () => {
    const negRes = validateAndEnrichExpansionPrompt({
      videoPrompt:
        'Documentary 35mm live-concert wide shot panning smoothly toward the cheering crowd at sunset, zero artificial haze, no vocal lip-sync close-ups, no text on screen.',
      category: 'ambient',
      generationStrategy: 'image_to_video_existing_ref',
    })
    expect(negRes.valid).toBe(true)

    const posRes = validateAndEnrichExpansionPrompt({
      videoPrompt:
        'Close-up of the lead singer singing lyrics directly to the camera with intense lip-syncing under golden stage lights.',
      category: 'ambient',
      generationStrategy: 'image_to_video_existing_ref',
    })
    expect(posRes.valid).toBe(false)
    expect(posRes.violations.some((v) => v.code === 'FORBIDDEN_VOCAL_SINGING_IN_BROLL')).toBe(true)

    // Simula outra produção em fase ativa de imagens no FlowDispatchGovernor:
    // o B-roll explícito pedido no Editor usa prioridade `manual` e NÃO fica retido por 15 min.
    const governor = new FlowDispatchGovernor({
      minCapacity: 1,
      maxCapacity: 4,
      initialCapacity: 4,
      videoMaxHoldMs: 15 * 60_000,
    })
    governor.registerRunPhase('other-run-images', 'images', 10)
    const imgLease = await governor.acquire({
      runId: 'other-run-images',
      kind: 'image',
      priority: 'batch',
      targetKey: 'other-run-images:frame:1',
      projectLane: 'other-flow-project',
    })

    const submitBrollVideo = vi.fn(async () => ({
      ok: false,
      errorCode: 'TEST_STOP',
      errorMessage: 'parada controlada de teste após conquistar o lease',
      retryable: false,
    }))
    const bridge = new FlowExpansionQueueBridge({
      governor,
      providerAdapter: {
        getCapabilities: async () => null,
        listFlowProjects: async () => [],
        inspectRemoteFlowProject: async () => null,
        getRemoteJob: async () => null,
        submitImageFrame: vi.fn(),
        submitBrollVideo,
        downloadCompletedVideo: vi.fn(),
      },
    })

    const now = new Date().toISOString()
    const result = await bridge.executeSingleExpansionRequest({
      request: {
        expansionId: 'exp_manual_prio',
        productionId: 'prod-1',
        runId: 'run-1',
        editorProjectId: 'ed-1',
        creativeSessionId: 'sess-1',
        sceneId: 'EXP_B01',
        sceneNumber: 901,
        artisticPurpose: 'Crowd B-roll',
        category: 'ambient',
        creativeRationale: 'Teste prioridade manual',
        musicalSection: 'Refrão',
        suggestedTimestampSec: 60,
        desiredTimelineDurationSec: 8,
        supportedModelDurationSec: 8,
        priority: 50,
        dependencies: [],
        generationStrategy: 'text_to_video',
        requiredReferenceIds: [],
        reusedReferencePath: null,
        imagePrompt: null,
        videoPrompt: '35mm wide shot of cheering crowd at dusk, smooth pan, natural light.',
        selectedModel: 'Veo 3.1 - Lite [Lower Priority]',
        selectedImageModel: null,
        selectedModality: 'text_to_video',
        status: 'planned',
        providerAcceptedAt: null,
        remoteFlowProjectId: FLOW_A,
        remoteFlowProjectUrl: `https://flow.google.com/project/${FLOW_A}?hl=en`,
        remoteImageJobId: null,
        remoteVideoJobId: null,
        remoteMediaId: null,
        resultingAssets: {
          generatedImagePath: null,
          videoPath: null,
          editorAssetId: null,
          sha256: null,
          actualDurationSec: null,
          width: null,
          height: null,
          fps: null,
        },
        attempts: [],
        qcResult: null,
        timelineInsertion: {
          strategy: 'cutaway_overlay',
          trackName: 'B-roll Veo (Mudo)',
          startSec: 60,
          durationSec: 8,
          replaceClipId: null,
          reservationId: null,
          placeholderClipId: null,
          placedClipId: null,
          placedTrackId: null,
          preservesMasterAudio: true,
          preservesSyncOffset: true,
          avoidsOutOfSyncSingerMouth: true,
        },
        dedupeFingerprint: 'fp-manual-prio',
        maxAttempts: 1,
        showsSingerMouthingLyrics: false,
        requiresIdentityContinuity: false,
        preserveStageMap: false,
        errorMessage: null,
        createdAt: now,
        updatedAt: now,
      },
      ownerUserId: 'local_default',
      flowModalityPolicy: 'auto',
      allowFlowNewImages: false,
      outputDir: path.join(tempRoot, 'out'),
      onUpdate: () => undefined,
    })

    imgLease.release({ ok: true })
    expect(submitBrollVideo).toHaveBeenCalledTimes(1)
    expect(result.status).toBe('failed')
  })
})
