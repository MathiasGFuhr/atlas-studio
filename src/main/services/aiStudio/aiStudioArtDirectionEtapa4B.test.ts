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
  getDatabasePath: () => path.join(tempRoot || os.tmpdir(), 'atlas-test.db'),
}))

import { AtlasToolsExecutor } from './AtlasToolsExecutor'
import { AiStudioProductionOrchestrator } from './AiStudioProductionOrchestrator'
import { AiStudioArtDirectionService } from './AiStudioArtDirectionService'
import { FlowReferenceGenerationService } from './FlowReferenceGenerationService'
import { defaultAiStudioAsyncJobManager } from './AiStudioAsyncJobManager'
import { validateVisualDependencyGraph } from '../../../shared/aiStudio/visualDependencyEngine'
import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { channelRepository } from '../../repositories/channelRepository'
import { musicRepository } from '../../repositories/musicRepository'
import { projectRepository } from '../../repositories/projectRepository'
import type { AntigravityService } from '../antigravity/AntigravityService'

const PNG_1X1 = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
  'hex',
)

function writeValidWav(filePath: string, durationSec: number): void {
  const sampleRate = 8000
  const numSamples = Math.round(sampleRate * durationSec)
  const dataSize = numSamples * 2
  const header = Buffer.alloc(44)
  header.write('RIFF', 0)
  header.writeUInt32LE(36 + dataSize, 4)
  header.write('WAVE', 8)
  header.write('fmt ', 12)
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20)
  header.writeUInt16LE(1, 22)
  header.writeUInt32LE(sampleRate, 24)
  header.writeUInt32LE(sampleRate * 2, 28)
  header.writeUInt16LE(2, 32)
  header.writeUInt16LE(16, 34)
  header.write('data', 36)
  header.writeUInt32LE(dataSize, 40)
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  fs.writeFileSync(filePath, Buffer.concat([header, Buffer.alloc(dataSize)]))
}

function makeFakeAntigravityForArtDirection(): AntigravityService {
  let callIndex = 0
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
      callIndex += 1
      if (opts.schemaFile.includes('art-direction-bible')) {
        return {
          visualConceptSummary:
            'Sessão acústica de câmara em ateliê-biblioteca de madeira freijó sob chuva fina, luz quente de luminárias de latão contrastando com o cinza da vidraça.',
          geographyAndFloorPlan:
            'Sala retangular revestida em ripado de madeira freijó, estante alta de livros na parede oeste, vidraça de piso a teto a leste voltada para jardim de samambaias sob chuva e tapete circular de lã crua no centro.',
          materialsAndPalette: [
            'madeira freijó ripada',
            'ardósia clara fosca',
            'lã crua',
            'latão envelhecido fosco',
            'azul-ardósia acinzentado',
            'luz quente 2700K vs chuva 5600K',
          ],
          lightingDirection:
            'Luz fria difusa natural vinda da vidraça chuvosa a leste, equilibrada por luminárias práticas de filamento quente (2700K) sobre o cantor e a roda acústica.',
          plausibleOpticsAndFramings: [
            '50mm f/2.0 Medium Close-Up e Medium Shot no cantor (LipSync limpo)',
            '35mm f/2.8 planos de conjunto na roda da banda',
            '85mm f/2.0 detalhes de expressão vocal e mãos nos instrumentos',
          ],
          singerWardrobeLook:
            'Suéter fino de tricô azul-ardósia com decote em V suave sobre camiseta branca de algodão pima com gola aberta exibindo a cruz preta no lado esquerdo do pescoço, calça cinza-chumbo.',
          participatingRegisteredMembers: [
            {
              memberName: 'Caio Moreira',
              wardrobeLook: 'Camisa de linho azul-névoa com mangas dobradas e calça grafite.',
              instrumentInSong: 'Violão acústico sunburst',
              stagePosition: 'À esquerda do cantor no tapete circular',
            },
            {
              memberName: 'Lucas Ribeiro',
              wardrobeLook: 'Tricô leve cor aveia fosca e calça cinza-areia.',
              instrumentInSong: 'Violão acústico preto',
              stagePosition: 'À direita do cantor no tapete circular',
            },
            {
              memberName: 'Músico Convidado Inventado',
              wardrobeLook: 'Não deve ser incluído porque não existe na BandSheet!',
              instrumentInSong: 'Violoncelo',
              stagePosition: 'Fundo',
            },
          ],
          microphoneSpec: {
            needed: true,
            label: 'Microfone Condensador Vintage Escovado em Pedestal Baixo',
            description:
              'Condensador diafragma grande em níquel fosco sobre pedestal fino posicionado abaixo da linha do queixo, sem obstruir os lábios.',
          },
          instrumentsAndLineupNote:
            'Banda visual composta apenas pelos integrantes oficiais cadastrados na BandSheet (Caio Moreira e Lucas Ribeiro). Piano vertical e violoncelo da trilha não possuem músicos cadastrados na BandSheet, portanto não foram inventados rostos humanos adicionais.',
          stagePositionsRule:
            'Daniel de Jesus no centro do tapete circular voltado 3/4 para a câmera principal; Caio Moreira à esquerda (10h); Lucas Ribeiro à direita (2h); estantes ao fundo oeste; vidraça chuvosa à direita leste.',
          cameraRules: [
            'Priorizar Medium Close-Up e Medium Shot em cenas LipSync com rosto e boca claramente visíveis',
            'Movimentos lentos em dolly/arco acompanhando 68 BPM sem órbita 360',
          ],
          continuityRules: [
            'Preservar identidade facial fiel à CharacterSheet oficial de Daniel de Jesus',
            'Manter tatuagem de cruz preta no lado esquerdo do pescoço sem nunca espelhar o quadro',
            'Manter figurinos constantes em toda a produção sem voltar à roupa da prancha de referência',
            'Não incluir rostos de músicos não cadastrados na BandSheet',
            'Manter geometria fixa das ripas freijó, estante oeste e vidraça chuvosa leste',
          ],
          primaryScenarioLabel: 'Ateliê-Biblioteca Freijó sob Chuva — Visão Principal',
          scenarioPerspectives: [
            {
              slug: 'frontal_eixo_vocal',
              label: 'Eixo Frontal do Cantor (Tapete e Estante Oeste)',
              cameraAngleDescription: 'Câmera frontal altura dos olhos apontando para o centro do tapete e estantes desfocadas ao fundo.',
            },
            {
              slug: 'lateral_esquerda_estantes',
              label: 'Lateral Esquerda (Arco dos Violões e Luminária)',
              cameraAngleDescription: 'Ângulo 45 graus à esquerda evidenciando ripas freijó, banco acústico e luz prática quente.',
            },
            {
              slug: 'lateral_direita_vidraca',
              label: 'Lateral Direita (Vidraça Chuvosa e Jardim de Samambaias)',
              cameraAngleDescription: 'Enquadramento voltado para a grande parede de vidro com gotas de chuva e samambaias molhadas fora.',
            },
            {
              slug: 'contraplano_sala_ampla',
              label: 'Contraplano Amplo (Fundo da Vidraça para Toda a Sala)',
              cameraAngleDescription: 'Contraplano largo desde o jardim/vidraça revelando a profundidade completa da biblioteca de madeira.',
            },
          ],
          complementaryRefs: [
            {
              slug: 'piano_vertical_canto',
              label: 'Piano Vertical Freijó & Luminária de Latão (Sem Pessoas)',
              kind: 'prop_or_instrument',
              description: 'Piano vertical acústico em madeira clara encostado à parede lateral com luminária de latão ligada, sem rosto humano.',
            },
          ],
        }
      }

      // Estágio 2: Extrai todos os refIds listados no prompt e devolve um prompt profissional distinto para cada um
      const refMatches = [...opts.prompt.matchAll(/refId="([^"]+)"/g)].map((m) => m[1]!)
      return {
        prompts: refMatches.map((refId) => ({
          refId,
          plannedPrompt: `Photorealistic 35mm cinema still for ${refId} inside the warm freijo slatted-wood library studio during soft morning rain, motivated 2700K brass lamp key light balanced with cool 5600K rain-streaked glass window light, strict identity continuity and never-mirrored left-neck cross tattoo where applicable, organic matte textures, zero CGI gloss, no text.`,
          plannedPromptPtSummary: `Referência cinematográfica autoral preparada especificamente para ${refId} em Abrigo de Madeira.`,
          continuityRules: [
            `Manter continuidade rigorosa da Bíblia Visual para ${refId}`,
            'Preservar iluminação quente de madeira + luz fria da janela chuvosa',
          ],
        })),
      }
    },
  } as unknown as AntigravityService
}

describe('Etapa 4B — Direção de Arte Automática, Bíblia Visual e Árvore de Dependências pela Interface', () => {
  let tmpDir: string
  let executor: AtlasToolsExecutor
  const owner = 'user_mathias_4b_test'

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-4b-artdir-'))
    tempRoot = tmpDir
    activeDb = await createIsolatedTestDb()
    executor = new AtlasToolsExecutor()
  })

  afterEach(() => {
    activeDb = null
    tempRoot = ''
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  it('aciona automaticamente Bíblia Visual, grafo dinâmico (cantor, banda oficial, microfone, cenário + 4 perspectivas, plano geral) e prompts ao aprovar conceito — sem inventar músicos não cadastrados e sem alterar pranchas oficiais', async () => {
    const channel = channelRepository.create({
      name: 'Daniel de Jesus',
      description: 'Artista principal',
      channelType: 'music',
    })
    const charSheetPath = path.join(tmpDir, 'CharacterSheet.png')
    const bandSheetPath = path.join(tmpDir, 'BandSheet.png')
    const caioFacePath = path.join(tmpDir, 'caio_face.png')
    const lucasFacePath = path.join(tmpDir, 'lucas_face.png')
    fs.writeFileSync(charSheetPath, PNG_1X1)
    fs.writeFileSync(bandSheetPath, PNG_1X1)
    fs.writeFileSync(caioFacePath, PNG_1X1)
    fs.writeFileSync(lucasFacePath, PNG_1X1)
    const charSheetShaBefore = crypto.createHash('sha256').update(fs.readFileSync(charSheetPath)).digest('hex')
    const bandSheetShaBefore = crypto.createHash('sha256').update(fs.readFileSync(bandSheetPath)).digest('hex')

    aiStudioRepository.upsertArtistProfile({
      ownerUserId: owner,
      channelId: channel.id,
      stageName: 'Daniel de Jesus',
      formationType: 'band',
      permanentCharacterSheetPath: charSheetPath,
      permanentBandSheetPath: bandSheetPath,
      tattoos: [
        {
          id: 'tat-neck',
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
          musicalRole: 'Violeiro 1',
          instrument: 'Violão acústico sunburst',
          extractedFaceCropPath: caioFacePath,
          basePhotoPaths: [],
        },
        {
          id: 'bm-lucas',
          name: 'Lucas Ribeiro',
          musicalRole: 'Violeiro 2',
          instrument: 'Violão acústico preto',
          extractedFaceCropPath: lucasFacePath,
          basePhotoPaths: [],
        },
      ],
    })

    const proj = projectRepository.create({
      name: 'Abba, Pai',
      description: 'Produção acústica',
      projectType: 'music',
      channelId: channel.id,
      projectFolderPath: path.join(tmpDir, 'proj_abba'),
    })
    const wavPath = path.join(tmpDir, 'abba.wav')
    writeValidWav(wavPath, 20)
    const track = await musicRepository.importFromFile(wavPath, proj.id, channel.id)

    const run = aiStudioRepository.createRun({
      ownerUserId: owner,
      projectId: proj.id,
      channelId: channel.id,
      trackId: track.id,
      sunoStyle: 'Brazilian intimate acoustic gospel, nylon guitar, soft piano, cello',
      requestedFormat: 'acoustic',
      aspectRatio: '16:9',
      language: 'pt-BR',
    })

    const savedConcept = aiStudioRepository.saveConceptProposal({
      ownerUserId: owner,
      runId: run.id,
      projectId: proj.id,
      slotIndex: 2,
      title: 'Abrigo de Madeira — Sessão de Câmara sob a Chuva',
      artisticConcept: 'Sessão acústica em ateliê-biblioteca de madeira freijó sob chuva fina.',
      format: 'acoustic',
      musicalJustification: 'Traduz intimidade acústica 68 BPM.',
      summaryScript: 'Daniel e banda tocam em sala de madeira freijó enquanto a chuva cai na vidraça.',
      locations: ['Ateliê-biblioteca de madeira freijó'],
      wardrobeLooks: ['Suéter azul-ardósia inédito para Daniel'],
      bandAndMicSetup: 'Violões oficiais + microfone condensador discreto',
      cinematographyLanguage: 'Lentes 35mm/50mm e luz quente vs chuva fria',
      artistMovementDirection: 'Daniel caminha do banco ao centro e até a vidraça',
      editingStrategy: 'Cortes respirados nos fins de frase',
      researchReferences: [],
      estimatedResources: { vocalScenes: 19, brollScenes: 9, estimatedFlowCredits: null, estimatedGpuMinutes: null },
    })

    const artService = new AiStudioArtDirectionService(makeFakeAntigravityForArtDirection())
    const orchestrator = new AiStudioProductionOrchestrator({
      executor,
      artDirectionService: artService,
    })

    // Aprovar conceito dispara automaticamente toda a Direção de Arte!
    const snap = await orchestrator.approveConcept(
      run.id,
      owner,
      savedConcept.id,
      'Aprovo o conceito 2 — Abrigo de Madeira.',
    )

    expect(snap.run.approvedConceptId).toBe(savedConcept.id)
    expect(snap.run.productionState).toBe('reference_review')
    expect(snap.run.lastCheckpointStep).toBe('art_direction_ready')

    // 1. Bíblia Visual completa persistida
    expect(snap.visualBible).not.toBeNull()
    expect(snap.visualBible!.version).toBe(1)
    expect(snap.visualBible!.visualConceptSummary).toContain('madeira freijó')
    expect(snap.visualBible!.microphoneSpec).toContain('Condensador')
    expect(snap.visualBible!.instrumentsAndLineupNote).toContain('não foram inventados rostos')
    expect(Object.keys(snap.visualBible!.wardrobeByRole).length).toBe(3) // Daniel + Caio + Lucas (sem o convidado inventado!)
    expect(snap.visualBible!.continuityRules!.length).toBeGreaterThanOrEqual(5)

    // 2. Grafo dinâmico completo, válido, sem template de Barulho Que Ele Fez e sem músico convidado inventado
    expect(snap.dependencyGraph).not.toBeNull()
    expect(snap.dependencyGraph!.validation.valid).toBe(true)
    const graphNodes = snap.dependencyGraph!.graph.nodes
    expect(graphNodes['ref-09-cenario-alpendre-a']).toBeUndefined() // NUNCA repetir Barulho Que Ele Fez!
    expect(graphNodes['ref-01-cantor']?.nodeKind).toBe('singer_wardrobe')
    expect(graphNodes['ref-02-cantor-character-sheet']?.nodeKind).toBe('singer_character_sheet')
    expect(graphNodes['ref-03-banda']?.nodeKind).toBe('band_ensemble')
    expect(graphNodes['ref-microfone']?.nodeKind).toBe('vehicle_or_prop')
    expect(graphNodes['ref-cenario-principal']?.nodeKind).toBe('primary_architecture')
    expect(graphNodes['ref-cenario-persp-1']?.upstreamRefIds).toEqual(['ref-cenario-principal'])
    expect(graphNodes['ref-cenario-persp-2']?.upstreamRefIds).toEqual(['ref-cenario-principal'])
    expect(graphNodes['ref-cenario-persp-3']?.upstreamRefIds).toEqual(['ref-cenario-principal'])
    expect(graphNodes['ref-cenario-persp-4']?.upstreamRefIds).toEqual(['ref-cenario-principal'])
    expect(graphNodes['ref-plano-geral-palco']?.nodeKind).toBe('stage_master_composition')
    expect(graphNodes['ref-plano-geral-palco']?.upstreamRefIds).toEqual(
      expect.arrayContaining(['ref-01-cantor', 'ref-03-banda', 'ref-cenario-principal', 'ref-microfone']),
    )

    // Confirma que músico convidado inventado foi FILTRADO (apenas 2 músicos oficiais cadastrados)
    const musicianNodes = Object.values(graphNodes).filter((n) => n.nodeKind === 'musician_wardrobe')
    expect(musicianNodes.length).toBe(2)

    // 3. Todos os nós geráveis possuem prompt dinâmico profissional + custo previsto + 0 imagens pagas geradas
    const generatable = Object.values(graphNodes).filter(
      (n) => n.nodeKind !== 'permanent_singer_identity' && n.nodeKind !== 'permanent_band_identity',
    )
    expect(generatable.length).toBeGreaterThanOrEqual(11)
    for (const node of generatable) {
      expect(node.plannedPrompt?.length).toBeGreaterThan(60)
      expect(node.plannedPromptPtSummary).toBeTruthy()
      // Sem tabela fixa de custos quando FlowPilot não foi sondado: custo permanece null (desconhecido) até confirmação real da conta
      expect(node.estimatedCredits).toBeNull()
      expect(node.currentLocalPath).toBeNull() // Nenhuma imagem paga gerada!
    }
    expect(snap.costLedger.length).toBe(0) // Zero créditos consumidos!

    // 4. Pranchas oficiais preservadas byte-a-byte (nunca alteradas)
    expect(crypto.createHash('sha256').update(fs.readFileSync(charSheetPath)).digest('hex')).toBe(charSheetShaBefore)
    expect(crypto.createHash('sha256').update(fs.readFileSync(bandSheetPath)).digest('hex')).toBe(bandSheetShaBefore)

    // 5. Edição de prompt na aba Referências persiste no SQLite
    const edited = orchestrator.updateReferencePrompt(
      run.id,
      owner,
      'ref-01-cantor',
      'Updated photorealistic 35mm portrait of Daniel de Jesus in slate-blue V-neck knit sweater preserving left-neck cross tattoo.',
    )
    expect(edited.dependencyGraph!.graph.nodes['ref-01-cantor']!.plannedPrompt).toContain('Updated photorealistic')
    expect(validateVisualDependencyGraph(edited.dependencyGraph!.graph).valid).toBe(true)
  })

  it('preserva o conceito aprovado se a Direção de Arte falhar e nunca avança para reference_review com Bíblia/grafo vazios', async () => {
    const channel = channelRepository.create({
      name: 'Artista Sem Falha Silenciosa',
      description: 'Teste de falha',
      channelType: 'music',
    })
    const sheet = path.join(tmpDir, 'sheet.png')
    fs.writeFileSync(sheet, PNG_1X1)
    aiStudioRepository.upsertArtistProfile({
      ownerUserId: owner,
      channelId: channel.id,
      stageName: 'Artista Teste',
      formationType: 'solo',
      permanentCharacterSheetPath: sheet,
    })
    const proj = projectRepository.create({
      name: 'Teste Falha 4B',
      description: 'Teste',
      projectType: 'music',
      channelId: channel.id,
    })
    const run = aiStudioRepository.createRun({
      ownerUserId: owner,
      projectId: proj.id,
      channelId: channel.id,
    })
    const concept = aiStudioRepository.saveConceptProposal({
      ownerUserId: owner,
      runId: run.id,
      projectId: proj.id,
      slotIndex: 1,
      title: 'Conceito Aprovado Preservado',
      format: 'acoustic',
      musicalJustification: 'Justificativa musical consistente.',
      summaryScript: 'Roteiro conciso de teste para validar preservação.',
      locations: ['Sala acústica'],
      wardrobeLooks: ['Look novo'],
      bandAndMicSetup: 'Solo acústico',
      cinematographyLanguage: '35mm natural',
      artistMovementDirection: 'Movimento suave pelo ambiente',
      editingStrategy: 'Cortes suaves',
      researchReferences: [],
      estimatedResources: { vocalScenes: 4, brollScenes: 4, estimatedFlowCredits: null, estimatedGpuMinutes: null },
    })

    const failingOrchestrator = new AiStudioProductionOrchestrator({
      executor,
      artDirectionService: {
        async generateVisualBibleAndDependencyGraph() {
          throw new Error('Antigravity temporariamente indisponível.')
        },
      },
    })

    await expect(
      failingOrchestrator.approveConcept(run.id, owner, concept.id, 'Aprovo para testar resiliência.'),
    ).rejects.toThrow(/Antigravity temporariamente indisponível/i)

    const after = failingOrchestrator.getWorkspaceSnapshot(run.id, owner)
    expect(after.run.approvedConceptId).toBe(concept.id) // Conceito aprovado preservado!
    expect(after.run.productionState).toBe('failed')
    expect(after.run.productionState).not.toBe('reference_review')
    expect(after.visualBible).toBeNull()
  })

  it('reconcilia estado generating órfão, cria pasta isolada ausente, prioriza CharacterSheet oficial, persiste job antes de confirmar e bloqueia duplicidade (Regressão Abba, Pai)', async () => {
    const owner = 'user-abba-flow-regression'
    const channel = channelRepository.create({
      name: 'Daniel de Jesus',
      niche: 'Gospel Acústico',
      channelType: 'music',
    })

    const legacyPhoto = path.join(tmpDir, 'daniel_legado.png')
    const officialSheet = path.join(tmpDir, 'charactersheet-oficial.png')
    const bandSheet = path.join(tmpDir, 'bandsheet-oficial.png')
    fs.writeFileSync(legacyPhoto, PNG_1X1)
    fs.writeFileSync(officialSheet, Buffer.concat([PNG_1X1, Buffer.from('OFFICIAL_SHEET_MARKER')]))
    fs.writeFileSync(bandSheet, PNG_1X1)

    aiStudioRepository.upsertArtistProfile({
      ownerUserId: owner,
      channelId: channel.id,
      stageName: 'Daniel de Jesus',
      primaryOfficialImagePath: legacyPhoto,
      permanentCharacterSheetPath: officialSheet,
      permanentBandSheetPath: bandSheet,
      basePhotoPaths: [legacyPhoto, officialSheet],
      bandMembers: [],
    })

    // Projeto criado SEM folder_path (exatamente como ocorrido em "Abba, Pai" pela interface)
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
    })

    const concept = aiStudioRepository.saveConceptProposal({
      ownerUserId: owner,
      runId: run.id,
      projectId: project.id,
      slotIndex: 2,
      title: 'Abrigo de Madeira — Sessão de Câmara sob a Chuva',
      format: 'acoustic',
      musicalJustification: 'Intimismo de 68 BPM.',
      summaryScript: 'Sessão acústica sob chuva.',
      locations: ['Ateliê-biblioteca freijó'],
      wardrobeLooks: ['Suéter azul-ardósia'],
      bandAndMicSetup: 'Solo acústico com condensador clássico.',
      cinematographyLanguage: '35mm naturalista.',
      artistMovementDirection: 'Postura serena.',
      editingStrategy: 'Cortes respirados.',
      researchReferences: [],
      estimatedResources: { vocalScenes: 12, brollScenes: 6, estimatedFlowCredits: 85, estimatedGpuMinutes: 10 },
    })

    const submittedPayloads: Array<Record<string, unknown>> = []
    let releaseSubmitGate: (() => void) | null = null
    const submitGate = new Promise<void>((resolve) => {
      releaseSubmitGate = resolve
    })

    const mockFlowRefService = new FlowReferenceGenerationService({
      pollIntervalMs: 10,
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
        id: 'flowpilot-mock',
        label: 'FlowPilot Mock',
        async capabilities() {
          return {
            providerId: 'flowpilot-mock',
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
              models: [{ id: 'Nano Banana Pro', label: 'Nano Banana Pro', credits: 5, aspectRatios: ['16:9', '1:1'] }],
              aspectRatios: ['16:9', '1:1'],
              maxVariants: 4,
            },
            imageToVideo: { supported: false, supportsReferenceImages: false, models: [], durations: [], aspectRatios: [] },
            credits: { flowBalance: { credits: 12000 } },
          }
        },
        async getCredits() {
          return { flowBalance: { credits: submittedPayloads.length > 0 ? 11995 : 12000 } }
        },
        async listFlowProjects() {
          return []
        },
        async submitImage(req) {
          submittedPayloads.push(req as unknown as Record<string, unknown>)
          await submitGate
          return {
            externalJobId: 'fp-abba-001',
            acceptedAt: new Date().toISOString(),
            resolvedFlowProjectId: 'flow-proj-abba',
            resolvedFlowProjectTitle: req.flowNewProjectTitle ?? null,
          }
        },
        async submitVideo() {
          throw new Error('Veo não deve ser acionado neste teste')
        },
        async getJob(externalJobId) {
          return {
            externalJobId,
            status: 'completed',
            stageLabel: 'Concluído',
            creditsUsed: 5,
            assets: [
              {
                id: 'media-abba-01',
                kind: 'image',
                mimeType: 'image/png',
                downloadUrl: 'http://127.0.0.1/mock.png',
                metadata: { mediaId: 'media-abba-01', modelUsed: 'Nano Banana Pro' },
              },
            ],
          }
        },
        async downloadAsset(_asset, destPath) {
          fs.mkdirSync(path.dirname(destPath), { recursive: true })
          fs.writeFileSync(destPath, PNG_1X1)
          return { filePath: destPath, mimeType: 'image/png', sizeBytes: PNG_1X1.length }
        },
        async cancelJob() {
          return { cancelled: true }
        },
        async ensureSafeAcceptUploadRightsFalse() {
          return false
        },
      },
    })

    const executorWithMockFlow = new AtlasToolsExecutor({ flowRefService: mockFlowRefService })
    const orchestrator = new AiStudioProductionOrchestrator({
      executor: executorWithMockFlow,
      artDirectionService: new AiStudioArtDirectionService(makeFakeAntigravityForArtDirection()),
    })

    // 1. Aprova conceito -> gera Bíblia e grafo (com CharacterSheet oficial já priorizado)
    await orchestrator.approveConcept(run.id, owner, concept.id, 'Aprovado')

    // 2. Simula exatamente o estado travado antigo (`generating` + `executing_reference_image` + raiz apontando ao legado + folder_path null)
    const graphRec = aiStudioRepository.getVisualDependencyGraph(run.id, owner)!
    const permSinger = Object.values(graphRec.graph.nodes).find((n) => n.nodeKind === 'permanent_singer_identity')!
    permSinger.currentLocalPath = legacyPhoto
    aiStudioRepository.saveVisualDependencyGraph({
      ownerUserId: owner,
      projectId: project.id,
      runId: run.id,
      graph: graphRec.graph,
    })
    aiStudioRepository.updateRunStatus(run.id, {
      status: 'producing',
      productionState: 'generating',
      lastCheckpointStep: 'executing_reference_image',
      errorMessage: null,
    })

    // Reconciliação automática ao abrir/sincronizar o workspace
    const synced = await orchestrator.syncWorkspace(run.id, owner)
    expect(synced.run.productionState).toBe('reference_review')
    expect(synced.project.projectFolderPath).toBeTruthy()
    expect(fs.existsSync(synced.project.projectFolderPath!)).toBe(true)
    const syncedPerm = Object.values(synced.dependencyGraph!.graph.nodes).find(
      (n) => n.nodeKind === 'permanent_singer_identity',
    )!
    expect(path.resolve(syncedPerm.currentLocalPath!)).toBe(path.resolve(officialSheet))

    // 3. Dispara geração SOMENTE de ref-01-cantor diretamente (sem exigir autorização financeira por etapa)
    const queued = await orchestrator.enqueueGeneration(run.id, owner, {
      kind: 'reference_image',
      referenceId: 'ref-01-cantor',
    })

    // Job DEVE estar persistido no SQLite imediatamente antes mesmo do submit terminar
    const persistedJobsNow = defaultAiStudioAsyncJobManager.listJobsByRun(run.id, owner)
    expect(persistedJobsNow.some((j) => j.jobId === queued.queuedTaskId)).toBe(true)

    // Seção 3 (eliminação de bloqueio): segundo clique simultâneo no MESMO alvo sem `requestNewVersion`
    // associa-se ao job ativo sem duplicar gerações nem lançar erro bloqueante na interface.
    const secondClick = await orchestrator.enqueueGeneration(run.id, owner, {
      kind: 'reference_image',
      referenceId: 'ref-01-cantor',
    })
    expect(secondClick.attachedToExisting).toBe(true)
    expect(secondClick.status).toBe('already_in_progress')
    expect(secondClick.queuedTaskId).toBe(queued.queuedTaskId)
    expect(defaultAiStudioAsyncJobManager.listJobsByRun(run.id, owner).length).toBe(persistedJobsNow.length)

    // Libera conclusão do FlowPilot mock e aguarda término do worker
    releaseSubmitGate!()
    for (let i = 0; i < 60; i += 1) {
      const job = defaultAiStudioAsyncJobManager.getJob(queued.queuedTaskId)
      if (job?.status === 'completed' || job?.status === 'failed') break
      await new Promise((r) => setTimeout(r, 30))
    }

    const finalSnap = orchestrator.getWorkspaceSnapshot(run.id, owner)
    const finalJob = finalSnap.asyncJobs.find((j) => j.jobId === queued.queuedTaskId)
    expect(finalJob?.status).toBe('completed')
    expect(finalJob?.providerJobId).toBe('fp-abba-001')
    expect(finalSnap.run.productionState).toBe('reference_review')
    expect(finalSnap.run.errorMessage).toBeNull()

    // Valida envio real do CharacterSheet oficial, aspectRatio 1:1 e título isolado de Abba, Pai
    expect(submittedPayloads.length).toBe(1)
    const sent = submittedPayloads[0] as {
      flowNewProjectTitle?: string
      settings?: { aspectRatio?: string }
      references?: Array<{ localPath: string }>
    }
    expect(sent.flowNewProjectTitle).toBe('Atlas AI Studio — Abba, Pai')
    expect(sent.settings?.aspectRatio).toBe('1:1')
    expect(sent.references?.length).toBe(1)

    // Valida importação automática no nó ref-01-cantor + contabilização real 1 imagem e 5 créditos
    const ref01 = finalSnap.dependencyGraph!.graph.nodes['ref-01-cantor']!
    expect(ref01.currentVersion).toBe(1)
    expect(ref01.currentLocalPath && fs.existsSync(ref01.currentLocalPath)).toBe(true)
    expect(finalSnap.consumptionSummary?.imagesGeneratedCount).toBe(1)
    expect(finalSnap.consumptionSummary?.flowCreditsConsumed).toBe(5)
  })

  it('dispara automaticamente a geração do Mapa de Cobertura assim que a Bíblia Visual conclui sem regredir o estado da produção', async () => {
    const owner = 'user-auto-coverage'
    const executor = new AtlasToolsExecutor()
    const tmpDir = path.join(tempRoot, 'auto-coverage-after-bible')
    fs.mkdirSync(tmpDir, { recursive: true })

    const charSheetPath = path.join(tmpDir, 'sheet-cantor.png')
    fs.writeFileSync(charSheetPath, PNG_1X1)

    const channel = channelRepository.create({
      name: 'Farol Acústico',
      description: 'Canal gospel',
      channelType: 'music',
    })
    aiStudioRepository.upsertArtistProfile({
      ownerUserId: owner,
      channelId: channel.id,
      stageName: 'Marcio Brandao',
      artistType: 'solo',
      permanentCharacterSheetPath: charSheetPath,
    })

    const proj = projectRepository.create({
      name: 'A Face do Farol',
      description: 'Produção musical',
      projectType: 'music',
      channelId: channel.id,
      projectFolderPath: path.join(tmpDir, 'proj_farol'),
    })
    const wavPath = path.join(tmpDir, 'farol.wav')
    writeValidWav(wavPath, 24)
    const track = await musicRepository.importFromFile(wavPath, proj.id, channel.id)

    const run = aiStudioRepository.createRun({
      ownerUserId: owner,
      projectId: proj.id,
      channelId: channel.id,
      trackId: track.id,
      sunoStyle: 'Epic worship ballad',
      requestedFormat: 'acoustic',
      aspectRatio: '16:9',
      language: 'pt-BR',
    })

    const savedConcept = aiStudioRepository.saveConceptProposal({
      ownerUserId: owner,
      runId: run.id,
      projectId: proj.id,
      slotIndex: 1,
      title: 'A Face do Farol',
      artisticConcept: 'Farol de pedra ao entardecer com mar agitado.',
      format: 'acoustic',
      musicalJustification: 'Crescente dinâmico.',
      summaryScript: 'Cantor no farol.',
      locations: ['Farol de pedra à beira-mar'],
      wardrobeLooks: ['Casaco escuro de lã'],
      bandAndMicSetup: 'Vocal solo',
      cinematographyLanguage: '35mm anamórfica',
      artistMovementDirection: 'Caminha até o parapeito',
      editingStrategy: 'Cortes respirados',
      researchReferences: [],
      estimatedResources: { vocalScenes: 4, brollScenes: 2, estimatedFlowCredits: null, estimatedGpuMinutes: null },
    })

    let coverageCalls = 0
    const fakeCoverageMapService = {
      async generateCoverageMap() {
        coverageCalls += 1
        return {
          coverageMap: {
            version: 1,
            schemaVersion: '1.0.0',
            runId: run.id,
            approvedConceptId: savedConcept.id,
            approvedConceptTitle: savedConcept.title,
            masterDurationSec: 24,
            workflowPreset: 'ltx-2.3-hq-a',
            workflowCatalogMaxSec: 24,
            brollResolutionStrategy: 'editor_ai',
            lipsyncCutDurationMode: 'intelligent',
            performanceUnits: [],
            editorialReservations: [],
            timelineSlots: [],
            baselineComparison: {
              naiveFullBrollJobs: 6,
              plannedInitialPerformanceJobs: 3,
              editorialDeferredCount: 3,
              savedGenerationJobs: 3,
              savedGenerationPercent: 50,
            },
            validation: { valid: true, issues: [] },
            provenance: {
              provider: 'codex',
              requestedModel: 'gpt-6.2-sol',
              canonicalModel: 'gpt-6.2-sol',
              effort: 'low',
              cacheHit: false,
              executedAt: new Date().toISOString(),
              durationMs: 12,
              provenanceArtifactPath: null,
            },
          },
          artifactPath: null,
          cacheHit: false,
        }
      },
    }

    const artService = new AiStudioArtDirectionService(makeFakeAntigravityForArtDirection())
    const orchestrator = new AiStudioProductionOrchestrator({
      executor,
      artDirectionService: artService,
      coverageMapService: fakeCoverageMapService as never,
    })

    await orchestrator.approveConcept(run.id, owner, savedConcept.id, 'Aprovo A Face do Farol.')

    for (let i = 0; i < 40; i += 1) {
      const snap = orchestrator.getWorkspaceSnapshot(run.id, owner)
      if (snap.coverageMap) break
      await new Promise((r) => setTimeout(r, 20))
    }

    const finalSnap = orchestrator.getWorkspaceSnapshot(run.id, owner)
    expect(coverageCalls).toBe(1)
    expect(finalSnap.visualBible).not.toBeNull()
    expect(finalSnap.coverageMap).not.toBeNull()
    expect(finalSnap.coverageMap?.approvedConceptTitle).toBe('A Face do Farol')
    // Não regrediu de reference_review de volta para planning!
    expect(finalSnap.run.productionState).toBe('reference_review')
    expect(finalSnap.run.lastCheckpointStep).toBe('art_direction_ready')
  })
})
