import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppDatabase } from '../../db/database'
import { createIsolatedTestDb } from './aiStudioTestDb'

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
  }
})

vi.mock('../../paths', () => ({
  getUserDataPath: () => tempRoot || os.tmpdir(),
  getDatabasePath: () => path.join(tempRoot || os.tmpdir(), 'atlas-p04-test.db'),
  getMainDir: () => path.resolve(process.cwd(), 'dist-electron'),
}))

import { AiStudioCreativeConceptService } from './AiStudioCreativeConceptService'
import { AiStudioStructuredAiRouter, type AiStudioStructuredStepRunner } from './AiStudioStructuredAiRouter'
import { AiStudioProductionOrchestrator } from './AiStudioProductionOrchestrator'
import { AtlasToolsExecutor } from './AtlasToolsExecutor'
import { CodexService } from '../codex/CodexService'
import { CodexRuntimeManager } from '../codex/CodexRuntimeManager'
import { projectRepository } from '../../repositories/projectRepository'
import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { channelRepository } from '../../repositories/channelRepository'
import { musicRepository } from '../../repositories/musicRepository'
import type {
  AiStudioRun,
  ArtistIdentityProfile,
  CreativeConceptAuthorialDossier,
} from '../../../shared/aiStudio/types'
import type { AiStudioMusicalInterpretationRecord } from '../../../shared/aiStudio/musicInterpretation'
import type { MusicCaption, MusicSegment } from '../../../shared/musicAnalysis'
import { buildBpmAssessment } from '../../../shared/aiStudio/bpmAssessment'

function makeSampleDossier(venue: string, audience: string): CreativeConceptAuthorialDossier {
  return {
    centralThesis: 'Oração cênica ao vivo conectando família, palco e espera com verdade emocional.',
    cinematographicIdentity: 'Direção autoral multicâmera naturalista sem presets pré-montados.',
    venueAndArchitecture: venue,
    scenography: `Cenografia orgânica integrada ao espaço: ${venue}.`,
    lightingDirection: 'Iluminação motivada autoral respeitando pele, tatuagem e profundidade do público.',
    audiencePlan: {
      sizeAndProfile: audience,
      positioning: 'Plateia envolvendo frente e laterais do palco em proximidade orgânica.',
      stageAudienceRelation: 'Palco acessível com leitura clara do cantor, banda e primeiras fileiras.',
      audienceLighting: 'Contraluz suave mantendo o público visível sem ofuscar o palco.',
      naturalReactions: 'Olhares atentos, mãos no peito, abraços discretos e coro genuíno no refrão.',
      peakMoments: 'Fala de convocação e Refrão final com resposta coletiva.',
      cameraPerspectives: 'Plano geral, sobre-ombro da plateia para o palco e contraplano do palco para o público.',
      spatialContinuity: 'Eixo espacial contínuo entre palco, banda e plateia sem saltos contraditórios.',
      audioIntegrityNote: 'Nenhum som artificial de plateia será adicionado ao áudio master.',
    },
    singerPerformanceArc: 'Começa contido nos blocos de fala, cresce com verdade nos versos e refrões.',
    bandLineupReconciliation:
      'Rodrigo Lima (Telecaster), Caio Moreira (violão sunburst), Felipe Rocha (bateria acústica), Lucas Ribeiro (violão preto, chapéu marrom) e Marcelo Alves (baixo elétrico, boné preto) assumem integralmente a performance ao vivo sem inventar músicos não cadastrados.',
    narrativePossibilities: 'B-rolls poéticos resolvidos pelo Editor com IA em transições e respiros.',
    actStructure: {
      intro: 'Abertura na arquitetura do espaço antes da Fala 1.',
      development: 'Versos 1 e 2 construindo proximidade entre cantor, banda e plateia.',
      climax: 'Interlúdio instrumental, Ponte, Fala 3 de convocação e Refrão final.',
      outro: 'Última frase-título e resolução aberta na coda sustentada.',
    },
    coverageIntentForP05: {
      singerSinging: 'Versos, pré-refrões, ponte e refrões com leitura labial nítida.',
      singerSpeaking: 'Os 3 blocos de Spoken Word em enquadramento próximo e íntimo.',
      bandFocus: 'Interlúdio instrumental e entradas de arranjo destacando os 5 músicos oficiais.',
      audiencePresence: 'Respostas orgânicas na Fala 3, refrões e coda.',
      narrativeAndBroll: 'Inserts poéticos selecionados pelo Editor com IA sem cota fixa de 100% ComfyUI.',
      emotionalContinuity: 'Manter a mesma geografia de palco e o arco progressivo de luz.',
    },
    technicalChallenges: 'Manter continuidade espacial e leitura facial limpa em LTX-2.3 HQ-A.',
    productionViability: 'Alta viabilidade com CharacterSheet, BandSheet e Editor com IA.',
    cinematicEditingPotential: 'Alto potencial para montagem rítmica multicâmera e B-roll autoral.',
    preliminaryEstimateNote: 'Estimativas preliminares — P05 define a cobertura e quantidade final de vídeos.',
  }
}

function makeThreeAuthorialMockConcepts() {
  return {
    concepts: [
      {
        slotIndex: 1,
        title: 'Anfiteatro de Madeira em Semicírculo',
        artisticConcept: 'Show ao vivo em anfiteatro comunitário de madeira clara em semicírculo com plateia próxima.',
        format: 'live_show',
        musicalJustification: 'A proximidade do semicírculo acolhe os 3 blocos de fala e cresce nos refrões.',
        summaryScript: 'Daniel inicia a fala ao centro cercado pelas famílias; a banda entra progressivamente até o refrão final.',
        locations: ['Anfiteatro comunitário de madeira clara com arquibancadas em semicírculo'],
        wardrobeLooks: ['Sobrecamisa linho areia fosco sobre camiseta algodão natural'],
        bandParticipation:
          'Rodrigo Lima (Telecaster sunburst), Caio Moreira (violão sunburst), Felipe Rocha (bateria acústica), Lucas Ribeiro (violão preto com chapéu marrom) e Marcelo Alves (baixo elétrico preto com boné preto).',
        microphoneRequirement: 'Microfone dinâmico em pedestal discreto posicionado abaixo da linha dos lábios.',
        cinematographyLanguage: 'Câmera multicâmera orgânica com planos gerais do anfiteatro e closes expressivos.',
        artistMovementDirection: 'Daniel caminha do centro do proscênio até a borda próxima à plateia na Fala 3.',
        lipsyncStrategy: 'Medium Close-Up e Medium Shot frontais/3/4 sem obstrução labial.',
        brollStrategy: 'Inserts poéticos de mãos entrelaçadas e olhares na plateia resolvidos no Editor com IA.',
        editingStrategy: 'Respiração longa nas falas e cortes fluidos nos refrões.',
        technicalComplexity: 'Média',
        estimatedVocalScenes: 14,
        estimatedBrollScenes: 8,
        creativeDossier: makeSampleDossier(
          'Anfiteatro comunitário de madeira clara com arquibancada em semicírculo 180 graus.',
          '250 pessoas de todas as idades, famílias e pais reunidos em clima acolhedor.',
        ),
      },
      {
        slotIndex: 2,
        title: 'Pátio Aberto ao Entardecer com Varal de Luzes',
        artisticConcept: 'Apresentação ao vivo ao ar livre em praça/pátio de igreja histórica no crepúsculo.',
        format: 'hybrid',
        musicalJustification: 'A transição do entardecer para a noite acompanha o arco da espera à promessa.',
        summaryScript: 'Show ao ar livre em palco baixo integrado ao pátio cheio de famílias, alternado com fragmentos narrativos poéticos.',
        locations: ['Pátio aberto de alvenaria clara ao entardecer com palco baixo e plateia em pé/sentada'],
        wardrobeLooks: ['Jaqueta algodão pesado verde-musgo seco sobre henley cru'],
        bandParticipation:
          'Banda completa em linha orgânica: Rodrigo Lima, Caio Moreira, Felipe Rocha, Lucas Ribeiro e Marcelo Alves.',
        microphoneRequirement: 'Microfone cardioide preto fosco em ângulo baixo.',
        cinematographyLanguage: 'Transição real de luz natural do crepúsculo para luminárias quentes do pátio.',
        artistMovementDirection: 'Daniel percorre o palco baixo aproximando-se dos músicos e voltando à frente do público.',
        lipsyncStrategy: 'Enquadramentos estáveis respeitando limites reais do LTX-2.3 HQ-A.',
        brollStrategy: 'Cenas híbridas de mesas vazias e abraços em casa editadas pelo Editor com IA.',
        editingStrategy: 'Contraponto entre show ao vivo e narrativa doméstica contida.',
        technicalComplexity: 'Média-Alta',
        estimatedVocalScenes: 13,
        estimatedBrollScenes: 10,
        creativeDossier: makeSampleDossier(
          'Pátio externo de alvenaria clara sob céu de entardecer com varal de lâmpadas práticas.',
          '400 pessoas no pátio aberto entre cadeiras de madeira e área em pé próxima ao palco.',
        ),
      },
      {
        slotIndex: 3,
        title: 'Teatro Histórico em Ferradura com Galeria Iluminada',
        artisticConcept: 'Concerto híbrido em teatro clássico de tijolo e ferro com plateia em plateia térrea e balcão.',
        format: 'hybrid',
        musicalJustification: 'A verticalidade do teatro amplia o coro coletivo do Refrão Final preservando a intimidade das falas.',
        summaryScript: 'Palco em madeira escura com luz direcional dramática e contraplanos da plateia nos dois níveis.',
        locations: ['Teatro histórico em ferradura com plateia térrea e balcão superior ocupados'],
        wardrobeLooks: ['Casaco leve de lã grafite aberto sobre camiseta bege mineral'],
        bandParticipation:
          'Os 5 músicos oficiais dispostos em dois planos de profundidade: Rodrigo Lima, Caio Moreira, Felipe Rocha, Lucas Ribeiro e Marcelo Alves.',
        microphoneRequirement: 'Microfone dinâmico clássico em pedestal reto abaixo do queixo.',
        cinematographyLanguage: 'Multicâmera com dolly frontal, grua discreta alcançando o balcão e closes íntimos.',
        artistMovementDirection: 'Daniel avança do centro para a beira do palco dialogando com plateia térrea e balcão.',
        lipsyncStrategy: 'Rosto totalmente legível e iluminação constante nas cenas vocais e faladas.',
        brollStrategy: 'Planos de plateia em dois níveis e cenas narrativas de reencontro no Editor com IA.',
        editingStrategy: 'Montagem progressiva reservando planos abertos do balcão para o clímax.',
        technicalComplexity: 'Média',
        estimatedVocalScenes: 15,
        estimatedBrollScenes: 9,
        creativeDossier: makeSampleDossier(
          'Teatro histórico em formato ferradura com piso de madeira, plateia térrea e galeria superior.',
          '600 espectadores distribuídos entre plateia térrea e balcão superior.',
        ),
      },
    ],
  }
}

describe('P04 — Direção Criativa Autoral e Cinematográfica', () => {
  let tmpWorkspace: string

  beforeEach(async () => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-p04-root-'))
    tmpWorkspace = path.join(tempRoot, 'workspace')
    fs.mkdirSync(tmpWorkspace, { recursive: true })
    activeDb = await createIsolatedTestDb()
  })

  afterEach(() => {
    activeDb = null
    if (tempRoot) {
      fs.rmSync(tempRoot, { recursive: true, force: true })
      tempRoot = ''
    }
  })

  it('NÃO impõe preset cinematográfico, pula pesquisa web quando allowWebResearch=false, entrega contexto P02+P03 integral e usa cache versionado', async () => {
    const channel = channelRepository.create({
      name: 'Daniel de Jesus P04',
      description: 'Artista de teste P04',
      channelType: 'music',
    })
    const project = projectRepository.create({
      name: 'Seu Filho Vai Voltar — Teste P04',
      projectType: 'music',
      channelId: channel.id,
      projectFolderPath: tmpWorkspace,
    })
    const run = aiStudioRepository.createRun({
      ownerUserId: 'user_p04',
      projectId: project.id,
      channelId: channel.id,
      requestedFormat: 'live_show',
      aspectRatio: '16:9',
      sunoStyle: 'Country gospel ballad, slow 72 BPM, weeping pedal steel, piano, upright bass, brushed drums',
      userCreativeNotes: 'Show ao vivo com plateia obrigatória. Formato editorial: Híbrido.',
      productionConfig: {
        presentationStyle: 'live_big_stage',
        editorialFormat: 'hybrid',
        primaryAiDirector: { provider: 'codex', model: 'gpt-6.2-sol', effort: null },
        brollResolutionStrategy: 'editor_ai',
        creativeFreedom: {
          allowWebResearch: false,
          allowExternalStockMedia: false,
          allowPersonalLibrary: true,
          allowFlowNewImages: false,
          allowFlowComplementaryScenes: false,
          allowComfyAdditionalTakes: false,
          allowLocalCustomCompositions: true,
        },
      },
    })

    const capturedPrompts: string[] = []
    const capturedEfforts: Array<string | null | undefined> = []
    const mockRouter: AiStudioStructuredStepRunner = {
      runStructuredStep: vi.fn(async (input) => {
        capturedPrompts.push(input.prompt)
        capturedEfforts.push(input.effort)
        const data = makeThreeAuthorialMockConcepts() as unknown as Record<string, unknown>
        if (input.validateResult) {
          const check = input.validateResult(data)
          expect(check.valid).toBe(true)
        }
        return {
          data,
          provenance: {
            provider: 'codex',
            stageId: input.stageId,
            requestedModel: input.model ?? 'gpt-6.2-sol',
            canonicalModel: 'gpt-6.2-sol',
            effort: input.effort ?? 'medium',
            durationMs: 42,
          },
        }
      }),
    }

    const captions: MusicCaption[] = Array.from({ length: 36 }, (_, i) => ({
      start: i * 7 + 3,
      end: i * 7 + 8,
      text: `Verso real número ${i + 1} completo`,
    }))
    const cuts: MusicSegment[] = [
      { id: 'c1', start: 0, end: 3.36, label: 'Trecho 1', source: 'auto', kind: 'banda', subtype: 'instrumental', requiresReview: true, preliminaryPendingP05: true },
      { id: 'c2', start: 3.36, end: 20.2, label: 'Trecho 2', source: 'auto', kind: 'fala', subtype: 'spoken', section: 'Fala de acolhimento', preliminaryPendingP05: true },
      { id: 'c22', start: 189.66, end: 210.34, label: 'Trecho 22', source: 'auto', kind: 'banda', subtype: 'instrumental', section: 'Interlúdio', requiresReview: true, preliminaryPendingP05: true },
    ]
    const fakeArtist: ArtistIdentityProfile = {
      id: 'ap-1',
      channelId: channel.id,
      stageName: 'Daniel de Jesus',
      formationType: 'band',
      immutablePhysicalTraits: 'Barítono adulto, barba curta com fios grisalhos.',
      distinctiveMarks: 'Cruz preta discreta no lado esquerdo do pescoço.',
      tattoos: [{ id: 't1', description: 'Cruz preta discreta', anatomicalLocation: 'Pescoço', anatomicalSide: 'left', neverMirror: true }],
      durablePreferences: ['Interpretação vocal contida e verdadeira, sem gritos teatrais.'],
      basePhotoPaths: [],
      bandMembers: [
        { id: 'm1', name: 'Rodrigo Lima', musicalRole: 'Guitarrista', instrument: 'Telecaster sunburst', officialInstrument: 'Guitarra elétrica Telecaster sunburst', basePhotoPaths: [], activeInDefaultLineup: true },
        { id: 'm2', name: 'Caio Moreira', musicalRole: 'Violeiro 1', instrument: 'Violão acústico sunburst', officialInstrument: 'Violão acústico sunburst', basePhotoPaths: [], activeInDefaultLineup: true },
        { id: 'm3', name: 'Felipe Rocha', musicalRole: 'Baterista', instrument: 'Bateria acústica', officialInstrument: 'Bateria acústica de madeira escura', basePhotoPaths: [], activeInDefaultLineup: true },
        { id: 'm4', name: 'Lucas Ribeiro', musicalRole: 'Violeiro 2', instrument: 'Violão acústico preto', officialInstrument: 'Violão acústico preto', basePhotoPaths: [], activeInDefaultLineup: true },
        { id: 'm5', name: 'Marcelo Alves', musicalRole: 'Baixista', instrument: 'Baixo elétrico preto', officialInstrument: 'Baixo elétrico preto com braço claro', basePhotoPaths: [], activeInDefaultLineup: true },
      ],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    }

    const svc = new AiStudioCreativeConceptService(undefined, mockRouter)
    const executor = new AtlasToolsExecutor()
    const commonCtx = {
      ownerUserId: 'user_p04',
      projectId: project.id,
      projectName: project.name,
      channelId: channel.id,
      channelName: channel.name,
      run,
      durationSec: 283.96,
      officialLyrics: '[Spoken Word]\nMãe, pai...\n[Chorus]\nSeu filho vai voltar',
      alignedCaptions: captions,
      cutsCount: cuts.length,
      temporalIntervals: cuts,
      bpmAssessment: buildBpmAssessment({ estimatedBpm: 133.9, sunoStyle: run.sunoStyle }),
      workspaceRootDir: tmpWorkspace,
      measuredAudioSummary: {
        durationSec: 283.96,
        firstVocalEntrySec: 3.36,
        lastVocalExitSec: 270.72,
        majorSilenceWindows: [],
        energyArc15sWindows: [{ startSec: 0, endSec: 15, avgRms: 0.08, peakRms: 0.2 }],
        detectedOnsetsCount: 250,
      },
      artistProfile: fakeArtist,
      existingResearchSources: [],
    }

    const res1 = await svc.generateResearchAndThreeConcepts(commonCtx, executor)
    // 1 única chamada à IA (sem Stage 1 de pesquisa web não autorizada!)
    expect(mockRouter.runStructuredStep).toHaveBeenCalledTimes(1)
    expect(capturedEfforts[0]).toBe('medium')
    expect(res1.concepts).toHaveLength(3)
    expect(res1.authorialAudit?.presetBlueprintImposed).toBe(false)
    expect(res1.authorialAudit?.webResearchExecuted).toBe(false)
    expect(res1.authorialAudit?.rawAudioSent).toBe(false)
    expect(res1.authorialAudit?.imagesSent).toBe(false)
    expect(res1.authorialAudit?.cacheHit).toBe(false)
    expect(res1.authorialAudit?.provenanceArtifactPath).toBeTruthy()
    expect(fs.existsSync(res1.authorialAudit!.provenanceArtifactPath!)).toBe(true)

    const prompt = capturedPrompts[0]!
    // ZERO preset cinematográfico imposto!
    expect(prompt).not.toContain('kinetic-stage-concert-cinema')
    expect(prompt).not.toContain('ASSINATURA CINEMATOGRÁFICA AUTORAL DESTA PRODUÇÃO')
    expect(prompt).not.toContain('LTX-2.5')
    // Contexto integral entregue sem truncar os 36 versos
    expect(prompt).toContain('Verso real número 36 completo')
    expect(prompt).toContain('~67 / 133,9 BPM')
    expect(prompt).toContain('Rodrigo Lima')
    expect(prompt).toContain('Marcelo Alves')
    expect(prompt).toContain('ANÁLISE DE DIFERENÇA: INSTRUMENTOS DO STYLE × BANDA OFICIAL CADASTRADA')

    // 2ª chamada sem forceRegenerate deve acertar o cache versionado (0 nova chamada à IA!)
    const res2 = await svc.generateResearchAndThreeConcepts(commonCtx, executor)
    expect(mockRouter.runStructuredStep).toHaveBeenCalledTimes(1)
    expect(res2.authorialAudit?.cacheHit).toBe(true)
    expect(res2.concepts).toHaveLength(3)
    expect(res2.concepts[0]!.creativeDossier?.audiencePlan.audioIntegrityNote).toContain('Nenhum som artificial')
  })

  it('rejeita proposta de Show ao vivo sem plateia ou com palco vazio sem substituir por preset interno', async () => {
    const channel = channelRepository.create({ name: 'Artista Guardrail', description: '', channelType: 'music' })
    const project = projectRepository.create({ name: 'Show Guardrail', projectType: 'music', channelId: channel.id, projectFolderPath: tmpWorkspace })
    const run = aiStudioRepository.createRun({
      ownerUserId: 'user_p04_g',
      projectId: project.id,
      channelId: channel.id,
      requestedFormat: 'live_show',
      userCreativeNotes: 'Show ao vivo com plateia obrigatória.',
      productionConfig: {
        presentationStyle: 'live_big_stage',
        editorialFormat: 'hybrid',
        primaryAiDirector: { provider: 'codex', model: 'gpt-6.2-sol', effort: 'medium' },
        creativeFreedom: {
          allowWebResearch: false,
          allowExternalStockMedia: false,
          allowPersonalLibrary: true,
          allowFlowNewImages: false,
          allowFlowComplementaryScenes: false,
          allowComfyAdditionalTakes: false,
          allowLocalCustomCompositions: true,
        },
      },
    })

    const badPayload = makeThreeAuthorialMockConcepts()
    badPayload.concepts[1]!.artisticConcept = 'Estádio vazio e deserto com arquibancadas vazias ao amanhecer.'
    badPayload.concepts[1]!.locations = ['Estádio vazio sem público']

    const mockRouter: AiStudioStructuredStepRunner = {
      runStructuredStep: vi.fn(async (input) => {
        const check = input.validateResult?.(badPayload as unknown as Record<string, unknown>)
        expect(check?.valid).toBe(false)
        expect(check?.reason).toMatch(/plateia|palco\/arena sem plateia/i)
        throw new Error(check?.reason || 'Rejeitado pela validação')
      }),
    }

    const svc = new AiStudioCreativeConceptService(undefined, mockRouter)
    await expect(
      svc.generateResearchAndThreeConcepts(
        {
          ownerUserId: 'user_p04_g',
          projectId: project.id,
          projectName: project.name,
          channelId: channel.id,
          channelName: channel.name,
          run,
          durationSec: 200,
          officialLyrics: 'Letra de teste',
          alignedCaptions: [{ start: 1, end: 5, text: 'Letra de teste' }],
          cutsCount: 5,
          workspaceRootDir: tmpWorkspace,
          measuredAudioSummary: {
            durationSec: 200,
            firstVocalEntrySec: 1,
            lastVocalExitSec: 190,
            majorSilenceWindows: [],
            energyArc15sWindows: [],
            detectedOnsetsCount: 100,
          },
          artistProfile: null,
          existingResearchSources: [],
        },
        new AtlasToolsExecutor(),
      ),
    ).rejects.toThrow(/plateia|palco\/arena/i)
  })

  it('orquestrador persiste 3 conceitos, preserva configurações, para em concept_review sem selecionar vencedor e sem iniciar Bíblia/P05', async () => {
    const owner = 'user_p04_orch'
    const channel = channelRepository.create({ name: 'Daniel Orq', description: '', channelType: 'music' })
    const projDir = path.join(tmpWorkspace, 'proj-orch')
    fs.mkdirSync(path.join(projDir, '01_Audio'), { recursive: true })
    const wavPath = path.join(projDir, 'master.wav')
    fs.writeFileSync(wavPath, Buffer.alloc(64))

    const project = projectRepository.create({
      name: 'Seu Filho Vai Voltar — Orq',
      projectType: 'music',
      channelId: channel.id,
      projectFolderPath: projDir,
    })
    const trackId = 'track-p04-orch-1'
    const nowIso = new Date().toISOString()
    activeDb!
      .prepare(
        `INSERT INTO music_tracks
          (id, project_id, channel_id, name, original_path, preview_path, duration, cut_mode, cuts_json, captions_json, captions_language, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        trackId,
        project.id,
        channel.id,
        project.name,
        wavPath,
        wavPath,
        283.96,
        'automatico',
        JSON.stringify({
          version: 1,
          cuts: [
            {
              id: 'cut-1',
              start: 0,
              end: 283.96,
              label: 'Trecho 1',
              source: 'auto',
              kind: 'fala',
              subtype: 'spoken',
              preliminaryPendingP05: true,
            },
          ],
          selectedId: null,
          appliedPreset: null,
        }),
        JSON.stringify([{ start: 3.36, end: 8.5, text: 'Mãe, pai...' }]),
        'pt-BR',
        nowIso,
        nowIso,
      )
    const track = musicRepository.get(trackId)!

    const run = aiStudioRepository.createRun({
      ownerUserId: owner,
      projectId: project.id,
      channelId: channel.id,
      trackId: track.id,
      requestedFormat: 'live_show',
      aspectRatio: '16:9',
      autonomyLevel: 'step_by_step',
      officialLyrics: 'Mãe, pai...',
      userCreativeNotes: 'Show ao vivo com plateia obrigatória.',
      workspaceFolderPath: projDir,
      productionConfig: {
        presentationStyle: 'live_big_stage',
        editorialFormat: 'hybrid',
        primaryAiDirector: { provider: 'codex', model: 'gpt-6.2-sol', effort: null },
        lipsyncCutDuration: { mode: 'intelligent', targetDurationSec: null, maxDurationSec: null },
        brollResolutionStrategy: 'editor_ai',
        creativeFreedom: {
          allowWebResearch: false,
          allowExternalStockMedia: false,
          allowPersonalLibrary: true,
          allowFlowNewImages: false,
          allowFlowComplementaryScenes: false,
          allowComfyAdditionalTakes: false,
          allowLocalCustomCompositions: true,
        },
      },
    })

    fs.writeFileSync(
      path.join(projDir, '01_Audio', `music-analysis-${track.id}.json`),
      JSON.stringify({
        trackId: track.id,
        analysisCompleted: true,
        alignedLyrics: 'Mãe, pai...',
        analysisLanguage: 'pt',
        qualityControl: { passed: true, score: 100 },
        bpmAssessment: buildBpmAssessment({ estimatedBpm: 133.9, sunoStyle: '72 BPM' }),
        epistemicSeparation: {
          measuredFromRealAudio: {
            durationSec: 283.96,
            firstVocalEntrySec: 3.36,
            lastVocalExitSec: 8.5,
            majorSilenceWindows: [],
            energyArc15sWindows: [{ startSec: 0, endSec: 15, avgRms: 0.1, peakRms: 0.2 }],
            detectedOnsetsCount: 100,
          },
        },
      }),
      'utf8',
    )

    const mockRouter: AiStudioStructuredStepRunner = {
      runStructuredStep: vi.fn(async (input) => ({
        data: makeThreeAuthorialMockConcepts() as unknown as Record<string, unknown>,
        provenance: {
          provider: 'codex',
          stageId: input.stageId,
          requestedModel: input.model ?? 'gpt-6.2-sol',
          canonicalModel: 'gpt-6.2-sol',
          effort: input.effort ?? 'medium',
          durationMs: 30,
        },
      })),
    }

    const orchestrator = new AiStudioProductionOrchestrator({
      executor: new AtlasToolsExecutor(),
      creativeConceptService: new AiStudioCreativeConceptService(undefined, mockRouter),
    })

    const snap = await orchestrator.generateCreativeConcepts(run.id, owner)
    expect(snap.concepts).toHaveLength(3)
    expect(snap.run.approvedConceptId).toBeNull()
    expect(snap.run.productionState).toBe('concept_review')
    expect(snap.run.status).toBe('awaiting_approval')
    expect(snap.run.lastCheckpointStep).toBe('concepts_ready_for_review')
    expect(snap.visualBible).toBeNull()
    expect(snap.dependencyGraph).toBeNull()
    expect((snap as unknown as { scenes?: unknown[] }).scenes ?? []).toHaveLength(0)
    // Reabertura / snapshot fresco mantém os 3 conceitos e configurações intactos
    const reopened = orchestrator.getWorkspaceSnapshot(run.id, owner)
    expect(reopened.concepts).toHaveLength(3)
    expect(reopened.run.approvedConceptId).toBeNull()
    expect(reopened.run.productionConfig?.lipsyncCutDuration?.mode).toBe('intelligent')
    expect(reopened.run.productionConfig?.brollResolutionStrategy).toBe('editor_ai')
  })

  const runRealP04 = process.env.ATLAS_RUN_P04_REAL_CONCEPTS === '1'
  ;(runRealP04 ? it : it.skip)(
    'executa direção criativa REAL via Codex gpt-6.2-sol sobre "Seu Filho Vai Voltar" com contexto P02+P03 integral e grava cache/evidência',
    async () => {
      const pilotRoot = 'D:/Projetos/AtlasStudio-Lab-Pilot/pilot-2026-12-06'
      const pilotDbPath = path.join(pilotRoot, 'user-data/atlas-studio.db')
      const workspaceDir = path.join(pilotRoot, 'workspace/insumos-musica/Seu Filho Vai Voltar')
      const interpPath = path.join(workspaceDir, '01_Audio/music-interpretation-ai.json')
      const analysisPath = path.join(workspaceDir, '01_Audio/music-analysis-35fdfc27-ab8a-4029-9caa-d52b96ce1727.json')

      // Lê snapshot somente leitura do banco do piloto sem tocar no lock do processo vivo
      const snapDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-p04-real-snap-'))
      const snapDbPath = path.join(snapDir, 'atlas-studio.db')
      fs.copyFileSync(pilotDbPath, snapDbPath)
      for (const ext of ['-wal', '-shm']) {
        if (fs.existsSync(pilotDbPath + ext)) fs.copyFileSync(pilotDbPath + ext, snapDbPath + ext)
      }
      const pDb = new DatabaseSync(snapDbPath, { readOnly: true })
      const pRun = pDb
        .prepare('SELECT * FROM ai_studio_runs WHERE id = ?')
        .get('b94c31c7-4644-45c9-9343-06e90cc27883') as Record<string, unknown>
      const pProject = pDb
        .prepare('SELECT * FROM projects WHERE id = ?')
        .get('6f1b8af8-99a1-4232-8770-0601dd96bd5c') as Record<string, unknown>
      const pTrack = pDb
        .prepare('SELECT * FROM music_tracks WHERE id = ?')
        .get('35fdfc27-ab8a-4029-9caa-d52b96ce1727') as Record<string, unknown>
      const pArtistRow = pDb
        .prepare('SELECT * FROM artist_profiles WHERE channel_id = ?')
        .get('5d8d4dd0-5fa1-40d0-88cf-d2cf2820082d') as Record<string, unknown>
      pDb.close()
      fs.rmSync(snapDir, { recursive: true, force: true })

      const interpRecord = JSON.parse(fs.readFileSync(interpPath, 'utf8')) as AiStudioMusicalInterpretationRecord
      const analysisRecord = JSON.parse(fs.readFileSync(analysisPath, 'utf8')) as {
        bpmAssessment?: ReturnType<typeof buildBpmAssessment>
        epistemicSeparation?: {
          measuredFromRealAudio?: {
            durationSec: number
            firstVocalEntrySec: number | null
            lastVocalExitSec: number | null
            majorSilenceWindows: Array<{ start: number; end: number; duration: number }>
            energyArc15sWindows: Array<{ startSec: number; endSec: number; avgRms: number; peakRms?: number }>
            detectedOnsetsCount: number
          }
        }
      }

      const persistedCaptions = JSON.parse(String(pTrack.captions_json || '[]')) as MusicCaption[]
      const persistedCutsWrap = JSON.parse(String(pTrack.cuts_json || '{}')) as { cuts?: MusicSegment[] }
      const persistedCuts = persistedCutsWrap.cuts ?? []
      const payloadArtist = JSON.parse(String(pArtistRow.identity_payload_json || '{}')) as Record<string, unknown>
      const bandMembers = JSON.parse(String(pArtistRow.band_members_json || '[]'))
      const durablePreferences = JSON.parse(String(pArtistRow.durable_preferences_json || '[]'))

      const artistProfile: ArtistIdentityProfile = {
        id: String(pArtistRow.id),
        channelId: String(pArtistRow.channel_id),
        stageName: String(pArtistRow.stage_name),
        formationType: (payloadArtist.formationType as 'band' | 'solo' | 'duo') || 'band',
        facialIdentityNotes: String(pArtistRow.facial_identity_notes || ''),
        bodyAndAgeNotes: String(pArtistRow.body_and_age_notes || ''),
        distinctiveMarks: String(pArtistRow.distinctive_marks || ''),
        immutablePhysicalTraits: String(payloadArtist.immutablePhysicalTraits || pArtistRow.facial_identity_notes || ''),
        tattoos: (payloadArtist.tattoos as ArtistIdentityProfile['tattoos']) || [],
        musicalIdentity: (payloadArtist.musicalIdentity as ArtistIdentityProfile['musicalIdentity']) || undefined,
        wardrobePreferences: (payloadArtist.wardrobePreferences as ArtistIdentityProfile['wardrobePreferences']) || undefined,
        durablePreferences,
        basePhotoPaths: JSON.parse(String(pArtistRow.base_photo_paths_json || '[]')),
        bandMembers,
        createdAt: String(pArtistRow.created_at),
        updatedAt: String(pArtistRow.updated_at),
      }

      // Cria projeto/run espelho no banco temporário do Vitest para persistência de teste via AtlasToolsExecutor,
      // gravando o artefato oficial `03_Direcao/creative-concepts-ai.json` com o cacheKey EXATO da produção piloto!
      const testChan = channelRepository.create({ name: 'Daniel de Jesus', description: '', channelType: 'music' })
      const testProj = projectRepository.create({
        name: String(pProject.name),
        description: String(pProject.description || ''),
        projectType: 'music',
        channelId: testChan.id,
        projectFolderPath: tmpWorkspace,
      })
      const prodConfig = JSON.parse(String(pRun.production_config_json || '{}'))
      const testRun = aiStudioRepository.createRun({
        ownerUserId: String(pRun.owner_user_id || 'local_default'),
        projectId: testProj.id,
        channelId: testChan.id,
        requestedFormat: pRun.requested_format as AiStudioRun['requestedFormat'],
        aspectRatio: String(pRun.aspect_ratio || '16:9') as AiStudioRun['aspectRatio'],
        sunoStyle: String(pRun.suno_style || ''),
        officialLyrics: String(pRun.official_lyrics || ''),
        userCreativeNotes: String(pRun.user_creative_notes || ''),
        lipsyncWorkflowPreset: String(pRun.lipsync_workflow_preset || 'ltx-2.3-hq-a') as AiStudioRun['lipsyncWorkflowPreset'],
        language: String(pRun.language || 'pt-BR'),
        productionConfig: prodConfig,
      })

      const runtimeManager = new CodexRuntimeManager({ getWindow: () => null })
      const codexHealth = await runtimeManager.initialize()
      expect(codexHealth.connected).toBe(true)
      expect(codexHealth.authenticated).toBe(true)
      const codexService = new CodexService({
        workspaceRoot: workspaceDir,
        getWindow: () => null,
        runtimeManager,
      })
      const router = new AiStudioStructuredAiRouter({ codexService })
      const conceptService = new AiStudioCreativeConceptService(undefined, router)
      const executor = new AtlasToolsExecutor()

      const measured = analysisRecord.epistemicSeparation?.measuredFromRealAudio ?? {
        durationSec: 283.96,
        firstVocalEntrySec: 3.36,
        lastVocalExitSec: 270.72,
        majorSilenceWindows: [],
        energyArc15sWindows: [],
        detectedOnsetsCount: 0,
      }

      const result = await conceptService.generateResearchAndThreeConcepts(
        {
          ownerUserId: testRun.ownerUserId!,
          projectId: testProj.id,
          projectName: String(pProject.name),
          projectDescription: String(pProject.description || ''),
          channelId: testChan.id,
          channelName: 'Daniel de Jesus',
          run: testRun,
          durationSec: 283.96,
          officialLyrics: String(pRun.official_lyrics || '').trim(),
          alignedCaptions: persistedCaptions,
          cutsCount: persistedCuts.length,
          temporalIntervals: persistedCuts,
          musicalInterpretation: interpRecord,
          bpmAssessment: analysisRecord.bpmAssessment ?? null,
          workspaceRootDir: workspaceDir,
          forceRegenerate: process.env.ATLAS_P04_FORCE_REFRESH === '1',
          measuredAudioSummary: measured,
          artistProfile,
          existingResearchSources: [],
        },
        executor,
      )

      expect(result.concepts).toHaveLength(3)
      expect(result.authorialAudit?.provider).toBe('codex')
      expect(result.authorialAudit?.rawAudioSent).toBe(false)
      expect(result.authorialAudit?.imagesSent).toBe(false)
      expect(result.authorialAudit?.webResearchExecuted).toBe(false)
      expect(result.authorialAudit?.presetBlueprintImposed).toBe(false)
      expect(result.authorialAudit?.contextDeliveredSummary.p02SectionsCount).toBe(23)
      expect(result.authorialAudit?.contextDeliveredSummary.p03IntervalsCount).toBe(31)
      expect(result.authorialAudit?.contextDeliveredSummary.p03SpokenBlocksCount).toBe(3)
      expect(result.authorialAudit?.contextDeliveredSummary.registeredBandMembersCount).toBe(5)
      expect(result.authorialAudit?.contextDeliveredSummary.wasContextTruncated).toBe(false)

      for (const concept of result.concepts) {
        expect(['live_show', 'hybrid']).toContain(concept.format)
        expect(concept.creativeDossier).toBeTruthy()
        expect(concept.creativeDossier!.audiencePlan.sizeAndProfile.length).toBeGreaterThan(10)
        expect(concept.creativeDossier!.bandLineupReconciliation.length).toBeGreaterThan(20)
        expect(concept.creativeDossier!.coverageIntentForP05.singerSpeaking.length).toBeGreaterThan(10)
      }

      // Verifica cache hit imediato na 2ª execução (0 nova chamada ao Codex)
      const tWarm0 = Date.now()
      const warmRes = await conceptService.generateResearchAndThreeConcepts(
        {
          ownerUserId: testRun.ownerUserId!,
          projectId: testProj.id,
          projectName: String(pProject.name),
          projectDescription: String(pProject.description || ''),
          channelId: testChan.id,
          channelName: 'Daniel de Jesus',
          run: testRun,
          durationSec: 283.96,
          officialLyrics: String(pRun.official_lyrics || '').trim(),
          alignedCaptions: persistedCaptions,
          cutsCount: persistedCuts.length,
          temporalIntervals: persistedCuts,
          musicalInterpretation: interpRecord,
          bpmAssessment: analysisRecord.bpmAssessment ?? null,
          workspaceRootDir: workspaceDir,
          forceRegenerate: false,
          measuredAudioSummary: measured,
          artistProfile,
          existingResearchSources: [],
        },
        executor,
      )
      const warmElapsedMs = Date.now() - tWarm0
      expect(warmRes.authorialAudit?.cacheHit).toBe(true)
      expect(warmRes.concepts).toHaveLength(3)

      // Salva evidência oficial P04 fora do Git
      const evidencePath = path.join(pilotRoot, 'evidence/p04-codex-creative-concepts.json')
      fs.writeFileSync(
        evidencePath,
        JSON.stringify(
          {
            generatedAt: new Date().toISOString(),
            stage: 'P04_REAL_CODEX_CREATIVE_DIRECTION',
            pilotRunId: 'b94c31c7-4644-45c9-9343-06e90cc27883',
            pilotProjectId: '6f1b8af8-99a1-4232-8770-0601dd96bd5c',
            authorialAudit: result.authorialAudit,
            warmCacheHitElapsedMs: warmElapsedMs,
            originalityReports: result.originalityReports,
            concepts: result.concepts.map((c) => ({
              slotIndex: c.slotIndex,
              title: c.title,
              format: c.format,
              artisticConcept: c.artisticConcept,
              musicalJustification: c.musicalJustification,
              summaryScript: c.summaryScript,
              locations: c.locations,
              wardrobeLooks: c.wardrobeLooks,
              bandParticipation: c.bandParticipation,
              microphoneRequirement: c.microphoneRequirement,
              cinematographyLanguage: c.cinematographyLanguage,
              artistMovementDirection: c.artistMovementDirection,
              lipsyncStrategy: c.lipsyncStrategy,
              brollStrategy: c.brollStrategy,
              editingStrategy: c.editingStrategy,
              technicalComplexity: c.technicalComplexity,
              estimatedResources: c.estimatedResources,
              creativeDossier: c.creativeDossier,
              authorialProvenance: c.authorialProvenance,
            })),
          },
          null,
          2,
        ) + '\n',
        'utf8',
      )
    },
    420_000,
  )
})
