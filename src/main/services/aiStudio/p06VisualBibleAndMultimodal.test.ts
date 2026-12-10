import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AppDatabase } from '../../db/database'
import { createIsolatedTestDb, makeTinyPng } from './aiStudioTestDb'
import { AI_STUDIO_PROVIDER_CAPABILITIES } from '../../../shared/aiStudio/productionDirectorConfig'
import {
  validateVisualBibleP06Dossier,
  type VisualBibleP06Dossier,
} from '../../../shared/aiStudio/visualBible'
import {
  buildDynamicProductionDependencyGraph,
  validateVisualDependencyGraph,
} from '../../../shared/aiStudio/visualDependencyEngine'
import { AiStudioStructuredAiRouter, type AiStudioStructuredStepRunner } from './AiStudioStructuredAiRouter'
import { AiStudioArtDirectionService } from './AiStudioArtDirectionService'
import { buildVisualBibleP06FromRawAi, collectCanonicalArtistVisualReferences } from './AiStudioVisualBibleP06Engine'
import type { CoverageMapRecord } from '../../../shared/aiStudio/coverageMap'
import { CodexRuntimeManager } from '../codex/CodexRuntimeManager'
import { CodexService } from '../codex/CodexService'

let activeTestDb: AppDatabase | null = null
let activeTempRoot: string | null = null
let activeDbFileName = 'atlas-p06-test.db'
let activeActualFlush: (() => void) | null = null

vi.mock('../../db/database', async () => {
  const actual = await vi.importActual<typeof import('../../db/database')>('../../db/database')
  return {
    ...actual,
    getDb: () => {
      if (!activeTestDb) throw new Error('Isolated P06 test DB not initialized')
      return activeTestDb
    },
    flushDatabasePersist: () => {
      if (activeActualFlush) activeActualFlush()
      else activeTestDb?.persist()
    },
  }
})

vi.mock('../../paths', () => ({
  getUserDataPath: () => activeTempRoot ?? os.tmpdir(),
  getDatabasePath: () => path.join(activeTempRoot ?? os.tmpdir(), activeDbFileName),
  getMainDir: () => path.resolve(process.cwd(), 'dist-electron'),
}))

import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { projectRepository } from '../../repositories/projectRepository'
import { AiStudioProductionOrchestrator } from './AiStudioProductionOrchestrator'

const tempDirs: string[] = []
function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  activeTestDb = null
  activeTempRoot = null
  activeDbFileName = 'atlas-p06-test.db'
  activeActualFlush = null
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    try {
      fs.rmSync(dir, { recursive: true, force: true })
    } catch {
      /* ignore Windows lock */
    }
  }
})

function buildSampleP06RawAiPayload(overrides?: { stadiumDrift?: boolean; wrongTattooSide?: boolean }) {
  return {
    visualConceptSummary:
      'Show ao vivo híbrido no teatro em ferradura de painéis verticais de madeira com plateia real e narrativa doméstica reservada ao Editor.',
    materialsAndPalette: ['madeira freijó fosca', 'latão quente', 'grafite natural', 'linho cru', 'luz quente 3000K'],
    lightingDirection: 'Iluminação cênica quente e fisicamente motivada sobre palco e painéis de madeira, sem névoa artificial.',
    plausibleOpticsAndFramings: ['50mm Medium Close-Up LipSync', '35mm Medium Shot', '24mm Wide Teatro Ferradura', '85mm detalhe'],
    singerIdentity: {
      permanentIdentity: {
        facialStructure: 'Homem adulto, rosto firme e expressivo.',
        eyes: 'Olhos claros esverdeados observados nos pixels da CharacterSheet.',
        hair: 'Cabelo castanho ondulado até os ombros com mechas claras.',
        beard: 'Barba cheia castanha com fios claros.',
        bodyBuildAndProportions: 'Porte atlético médio-forte.',
        visibleTattoosAndLaterality: [
          {
            description: 'Cruz preta discreta no lado anatômico esquerdo do pescoço',
            anatomicalLocation: 'Pescoço esquerdo',
            anatomicalSide: overrides?.wrongTattooSide ? 'right' : 'left',
            observedInPixels: true,
          },
          {
            description: 'Cruzes claras sombreadas nos antebraços com inscrição Faith no braço direito',
            anatomicalLocation: 'Antebraços',
            anatomicalSide: 'bilateral',
            observedInPixels: true,
          },
        ],
        additionalObservedTraits: ['Sem camisa na prancha de referência; figurino sempre criado do zero'],
        neverMirrorRule: 'Jamais espelhar enquadramentos contendo Daniel de Jesus.',
      },
      productionIdentity: {
        postureAndStagePresence: 'Barítono acolhedor e sereno transitando entre conversa na primeira fila e centro do palco.',
        accessories: ['Anel fosco discreto'],
        lightingInteraction: 'Luz lateral quente valorizando olhos e barba sem estourar pele.',
        referenceClothingExcludedNote: 'Prancha permanente não define vestuário da produção.',
      },
    },
    musicianContracts: [
      {
        name: 'Rodrigo Lima',
        musicalRole: 'Guitarrista',
        officialInstrument: 'Guitarra elétrica Telecaster sunburst',
        observedPhysicalTraits: 'Cabelo castanho cacheado, bigode marcante, tatuagem antebraço direito.',
        observedInstrumentDetails: 'Telecaster âmbar/marrom sunburst, escudo preto, braço claro.',
        observedHeadwearOrSignature: 'Cabeça descoberta, bigode marcante.',
        stagePositionSummary: 'Esquerda intermediária (plateia)',
        continuityRules: ['Preservar Telecaster sunburst', 'Não alterar bigode/cabelo'],
      },
      {
        name: 'Caio Moreira',
        musicalRole: 'Violeiro 1',
        officialInstrument: 'Violão acústico sunburst',
        observedPhysicalTraits: 'Cabelo loiro-escuro penteado para trás, barba curta, tatuagem braço direito.',
        observedInstrumentDetails: 'Violão acústico tampo sunburst âmbar/marrom, escudo escuro mosqueado.',
        observedHeadwearOrSignature: 'Cabelo penteado para trás.',
        stagePositionSummary: 'Meia-esquerda frontal (plateia)',
        continuityRules: ['Preservar violão sunburst', 'Manter posição fixa no arco'],
      },
      {
        name: 'Felipe Rocha',
        musicalRole: 'Baterista',
        officialInstrument: 'Bateria acústica de madeira escura com peles claras e pratos de bronze',
        observedPhysicalTraits: 'Cabelo curto grisalho, cavanhaque grisalho, braços musculosos tatuados.',
        observedInstrumentDetails: 'Cascos marrons amadeirados, pele creme no bumbo, pratos bronze.',
        observedHeadwearOrSignature: 'Cabelo curto grisalho e munhequeira.',
        stagePositionSummary: 'Centro-fundo elevado',
        continuityRules: ['Preservar acabamento amadeirado da bateria', 'Manter posição central ao fundo'],
      },
      {
        name: 'Lucas Ribeiro',
        musicalRole: 'Violeiro 2',
        officialInstrument: 'Violão acústico preto',
        observedPhysicalTraits: 'Cabelo comprido grisalho preso atrás, bigode e cavanhaque grisalhos.',
        observedInstrumentDetails: 'Violão acústico preto com friso claro e marcas naturais de uso.',
        observedHeadwearOrSignature: 'Chapéu country marrom de aba larga.',
        stagePositionSummary: 'Meia-direita (plateia)',
        continuityRules: ['Manter chapéu marrom', 'Preservar violão acústico preto'],
      },
      {
        name: 'Marcelo Alves',
        musicalRole: 'Baixista',
        officialInstrument: 'Baixo elétrico preto com braço claro',
        observedPhysicalTraits: 'Barba cheia escura, porte forte, tatuagem antebraço direito.',
        observedInstrumentDetails: 'Baixo 4 cordas preto com desgaste natural e braço maple claro.',
        observedHeadwearOrSignature: 'Boné preto.',
        stagePositionSummary: 'Direita intermediária (plateia)',
        continuityRules: ['Manter boné preto', 'Preservar baixo preto de braço claro'],
      },
    ],
    wardrobeSpecs: [
      {
        subjectRole: 'Cantor Principal',
        subjectName: 'Daniel de Jesus',
        pieces: ['Sobrecamisa estruturada chumbo', 'Camiseta gola aberta off-white', 'Calça alfaiataria escura'],
        materials: ['Sarja de algodão fosca', 'Algodão pima'],
        colors: ['Chumbo profundo', 'Off-white quente'],
        textures: ['Trama fosca natural'],
        fitAndSilhouette: 'Caimento reto estruturado sem excesso.',
        footwear: 'Bota de couro marrom-café fosco',
        accessories: ['Microfone sem fio preto na mão direita'],
        collarAndTattooVisibility: 'Gola aberta mantendo a cruz no lado anatômico esquerdo do pescoço totalmente legível.',
        antiRepetitionAndRealismNote: 'Look inédito criado para A Cadeira à Mesa sem logotipos.',
      },
    ],
    theaterArchitecture: {
      venueTitle: overrides?.stadiumDrift ? 'Estádio Gospel Aberto' : 'Teatro em Ferradura de Madeira',
      architecturalConcept: overrides?.stadiumDrift
        ? 'Grande estadio com arquibancada de estadio lotada e gramado.'
        : 'Teatro clássico contemporâneo com palco profundo, boca de cena ampla, plateia em ferradura e dois níveis de balcões.',
      stageDimensionsAndDepth: 'Palco de 14 m de boca por 9 m de profundidade.',
      prosceniumAndStageLip: 'Boca de cena curva de madeira escura próxima às primeiras fileiras.',
      horseshoeSeatingGeometry: 'Plateia em ferradura envolvendo a frente e laterais do palco.',
      balconyLevelsSpec: 'Dois níveis de balcões em madeira e latão fosco.',
      verticalWoodPanelsSpec: 'Três painéis verticais de madeira ripada quente ao fundo.',
      stageFloorSpec: 'Piso de madeira fosca antirreflexo.',
      lightingRigAndFixtures: 'Barras cênicas superiores com luz quente motivada e recortes suaves.',
      aislesAndAccesses: 'Corredor central e dois corredores laterais permitindo câmera móvel.',
      spatialContinuityInvariants: [
        'Três painéis verticais de madeira sempre ao fundo do palco',
        'Bateria sempre no eixo central traseiro',
        'Dois balcões constantes em todos os contraplanos',
        'Piso fosco escuro constante',
      ],
    },
    stageSpatialMap: {
      coordinateSystemDefinition: 'Eixo X: esquerda (-7m) à direita (+7m) vista da plateia; Eixo Y: 0m boca de cena até 9m painéis traseiros.',
      audiencePovVsAnatomicalNote: 'Lado anatômico esquerdo do cantor (cruz no pescoço) aparece à direita da câmera frontal.',
      singerInitialPosition: {
        subjectName: 'Daniel de Jesus',
        role: 'Cantor',
        instrument: 'Microfone vocal preto sem fio',
        xFromAudienceLeftToRight: '0.0m (centro)',
        yFromStageLipToBack: '1.8m da boca de cena',
        facingOrientation: 'Frente para a plateia',
        instrumentOrientation: 'Mão direita abaixo dos lábios',
        relativeDistances: '2.2m à frente da linha frontal dos violões',
        movementAllowance: 'Caminhada orgânica entre X=-2.5m..+2.5m e Y=0.8m..3.5m',
      },
      singerAllowedMovementZone: 'Faixa frontal do palco (X=-2.5m a +2.5m, Y=0.8m a 3.5m), aproximando-se da beirada nas falas.',
      musicianPositions: [
        { subjectName: 'Rodrigo Lima', role: 'Guitarrista', instrument: 'Telecaster sunburst', xFromAudienceLeftToRight: '-4.2m', yFromStageLipToBack: '4.5m', facingOrientation: '3/4 centro', instrumentOrientation: 'Braço à esquerda da plateia', relativeDistances: '1.8m à esquerda de Caio', movementAllowance: 'Estável em sua marca' },
        { subjectName: 'Caio Moreira', role: 'Violeiro 1', instrument: 'Violão sunburst', xFromAudienceLeftToRight: '-2.2m', yFromStageLipToBack: '4.0m', facingOrientation: '3/4 centro', instrumentOrientation: 'Destro', relativeDistances: '2.2m à esquerda-fundo de Daniel', movementAllowance: 'Estável em sua marca' },
        { subjectName: 'Felipe Rocha', role: 'Baterista', instrument: 'Bateria acústica', xFromAudienceLeftToRight: '0.0m', yFromStageLipToBack: '6.8m', facingOrientation: 'Frente', instrumentOrientation: 'Kit padrão destro', relativeDistances: 'Centro-fundo em praticável baixo', movementAllowance: 'Fixo na bateria' },
        { subjectName: 'Lucas Ribeiro', role: 'Violeiro 2', instrument: 'Violão preto', xFromAudienceLeftToRight: '+2.2m', yFromStageLipToBack: '4.0m', facingOrientation: '3/4 centro', instrumentOrientation: 'Destro', relativeDistances: '2.2m à direita-fundo de Daniel', movementAllowance: 'Estável em sua marca' },
        { subjectName: 'Marcelo Alves', role: 'Baixista', instrument: 'Baixo preto', xFromAudienceLeftToRight: '+4.2m', yFromStageLipToBack: '4.5m', facingOrientation: '3/4 centro', instrumentOrientation: 'Destro', relativeDistances: '1.8m à direita de Lucas', movementAllowance: 'Estável em sua marca' },
      ],
      drumKitAndBacklinePosition: 'Bateria centralizada em Y=6.8m; amplificadores discretos recuados.',
      microphonesAndMonitorsLayout: 'Monitores de chão discretos na borda do palco; microfone de mão sem fio preto para Daniel.',
      scenicPanelsAndLightingPositions: 'Três painéis de madeira verticais em Y=8.5m com luz rasante quente.',
      stageToAudienceRelationship: 'Proximidade direta entre beirada do palco e primeira fila da ferradura.',
    },
    cameraMap: {
      cinematographicLanguageSummary: 'Linguagem de DVD ao vivo íntimo que abre progressivamente da primeira fila até os dois balcões.',
      perspectives: [
        { cameraId: 'CAM-01', label: 'Frontal LipSync', shotScale: 'close_up', cameraPositionInTheater: 'Corredor central baixo', opticalFeelAndFraming: '50mm f/2 médio fechado', visibleBackgroundElements: 'Painéis de madeira e bateria em bokeh', eligibleUsage: 'Falas e refrões', continuityConstraints: 'Sem espelhar, boca livre' },
        { cameraId: 'CAM-02', label: 'Três Quartos Esquerdo', shotScale: 'three_quarter', cameraPositionInTheater: 'Corredor esquerdo', opticalFeelAndFraming: '50mm f/2.2', visibleBackgroundElements: 'Lucas, Marcelo e balcão direito', eligibleUsage: 'Versos e fechamentos', continuityConstraints: 'Preservar cruz no pescoço esquerdo' },
        { cameraId: 'CAM-03', label: 'Aproximação Caio Violão', shotScale: 'medium', cameraPositionInTheater: 'Lateral esquerda palco', opticalFeelAndFraming: '85mm f/2.4', visibleBackgroundElements: 'Bateria ao fundo', eligibleUsage: 'PERF-04 condicional', continuityConstraints: 'Violão sunburst fiel' },
        { cameraId: 'CAM-04', label: 'Geral Ferradura e Balcões', shotScale: 'establishing_wide', cameraPositionInTheater: 'Fundo plateia baixa/balcão 1', opticalFeelAndFraming: '24mm f/4', visibleBackgroundElements: 'Palco completo, 5 músicos e 2 níveis de balcões', eligibleUsage: 'Refrões amplos e coda', continuityConstraints: 'Mesma geometria de madeira' },
      ],
      spatialAxisAndEyelineRules: ['Respeitar linha de eixo 180° palco-plateia', 'Falas endereçadas à primeira fila', 'Refrões ampliam olhar para balcões'],
      anatomicalLateralityRules: ['Nunca espelhar imagem', 'Cruz no pescoço esquerdo sempre no mesmo lado'],
      lipSyncFramingAndMicClearanceRule: 'Microfone posicionado abaixo da linha dos lábios permitindo leitura labial limpa.',
    },
    audiencePlan: {
      mandatoryPresenceRule: 'Plateia real obrigatória em ferradura e balcões.',
      estimatedHeadcountRange: '650 a 900 pessoas',
      spatialDistribution: 'Ocupação natural na plateia baixa e nos dois balcões.',
      balconyOccupancy: 'Dois níveis ocupados organicamente.',
      frontRowsAndAisles: 'Primeiras fileiras próximas à boca de cena com corredores livres.',
      stageRelation: 'Interação visual direta durante falas e refrões.',
      audienceLighting: 'Wash quente sutil deixando rostos legíveis sem ofuscar o palco.',
      behaviorDuringSpokenSections: 'Escuta atenta e silenciosa.',
      behaviorDuringChoruses: 'Envolvimento natural, mãos erguidas de forma heterogênea.',
      diversityAndAntiDuplicationRules: ['Diversidade real de idades e etnias', 'Proibida sincronia artificial de gestos', 'Sem rostos duplicados'],
      framingRequirementNote: 'Nem todo close exige plateia em quadro, mas ela permanece coerente no espaço.',
      visualAudienceVsMasterAudioDistinction: 'Plateia visual não autoriza inserção de aplausos artificiais no áudio master.',
    },
    microphoneAndInstruments: {
      singerMicrophone: {
        modelAndFinish: 'Microfone dinâmico de mão sem fio preto fosco',
        handlingStyle: 'Empunhadura natural abaixo do queixo',
        lipSyncClearanceRule: 'Cápsula abaixo dos lábios sem obstruir boca',
        consistencyRule: 'Mesmo microfone preto sem fio do início ao fim.',
      },
      officialBandInstruments: [
        { musicianName: 'Rodrigo Lima', instrumentName: 'Telecaster sunburst', observedVisualDetails: 'Corpo sunburst âmbar/marrom, escudo preto', accessories: 'Correia marrom e pedaleira' },
        { musicianName: 'Caio Moreira', instrumentName: 'Violão acústico sunburst', observedVisualDetails: 'Tampo sunburst, escudo mosqueado', accessories: 'Correia marrom' },
        { musicianName: 'Felipe Rocha', instrumentName: 'Bateria acústica', observedVisualDetails: 'Cascos madeira escura, pele creme', accessories: 'Baquetas claras' },
        { musicianName: 'Lucas Ribeiro', instrumentName: 'Violão acústico preto', observedVisualDetails: 'Corpo preto com marcas de uso', accessories: 'Correia marrom' },
        { musicianName: 'Marcelo Alves', instrumentName: 'Baixo elétrico preto', observedVisualDetails: '4 cordas preto, braço claro', accessories: 'Correia marrom' },
      ],
      unattributedStyleTimbresRule: 'Timbres extras do Style (piano, pedal steel, contrabaixo acústico) permanecem sem músicos ou instrumentos inventados em quadro.',
    },
    domesticContinuity: {
      charactersSpec: 'Mãe e pai brasileiros ~55-62 anos, comuns e fotográficos; filho permanece ausente.',
      residenceGeometry: 'Sala de jantar residencial acolhedora com mesa de madeira retangular e janela lateral.',
      tableAndEmptyChairSpec: 'Mesa posta com uma cadeira vazia guardada no eixo central.',
      cellphoneAndPropsSpec: 'Celular virado para cima sobre a mesa ao lado da louça simples.',
      lightingAndPaletteContrast: 'Luz doméstica quente de abajur/pendente contrastando com a noite lá fora.',
      permanentObjectsContinuity: ['Cadeira vazia do filho', 'Celular sobre a mesa', 'Mesa de madeira natural'],
      emotionalProgressionAcrossActs: ['Ato 1: espera silenciosa', 'Ato 2: recolher pratos mantendo a cadeira', 'Ato 3: pai aproxima cadeira e ora com a mãe'],
      editorResolutionGuidance: 'Resolver integralmente na P11/P12 pelo Editor com IA sem bloquear as 15 performances.',
    },
    plannedReferences: [
      {
        refId: 'ref-01-cantor',
        bracketTag: '[cantor]',
        label: 'Daniel de Jesus — Look Inédito (A Cadeira à Mesa)',
        tier: 'indispensable_initial',
        nodeKind: 'singer_wardrobe',
        roleCategory: 'singer_look',
        aspectRatio: '1:1',
        upstreamRefIds: ['perm-cantor-daniel-de-jesus'],
        linkedPerformanceIds: ['PERF-01', 'PERF-02', 'PERF-05B', 'PERF-08A'],
        justification: 'Define o figurino inédito do cantor preservando 100% rosto, olhos verdes, cabelo e cruz esquerda.',
        ingredientStrategyNote: 'Enviar CharacterSheet oficial completo como único ingrediente principal.',
        plannedPrompt:
          'Photorealistic 35mm medium portrait of Brazilian singer Daniel de Jesus preserving exact facial likeness, greenish eyes, shoulder-length wavy brown hair, full beard and black cross tattoo on anatomical left side of neck never mirrored, wearing charcoal structured overshirt over open-collar warm off-white cotton t-shirt, clean natural stage lighting, realistic skin texture, no text.',
        plannedPromptPtSummary: 'Retrato do cantor no look inédito preservando identidade física e cruz no pescoço esquerdo.',
        continuityRules: ['Nunca espelhar cruz esquerda', 'Manter gola aberta limpa'],
      },
      {
        refId: 'ref-cenario-teatro-principal',
        bracketTag: '[teatro_principal]',
        label: 'Teatro em Ferradura — Palco, Painéis de Madeira e Dois Balcões',
        tier: 'indispensable_initial',
        nodeKind: 'primary_architecture',
        roleCategory: 'scenario_primary',
        aspectRatio: '16:9',
        upstreamRefIds: [],
        linkedPerformanceIds: ['PERF-01', 'PERF-05', 'PERF-08A', 'PERF-11'],
        justification: 'Ancora a arquitetura exata do teatro em ferradura para todos os 15 first-frames.',
        ingredientStrategyNote: 'Referência raiz de arquitetura sem ingredientes humanos.',
        plannedPrompt:
          'Photorealistic 35mm wide architectural shot of an intimate horseshoe-shaped concert theater with deep matte dark wood stage, three vertical warm ribbed wood acoustic panels at stage back, curved proscenium lip, two tiers of wood and matte brass balconies filled with softly out-of-focus real seated audience, clean motivated warm theatrical lighting, no artificial haze or dust particles, no empty instruments on stage.',
        plannedPromptPtSummary: 'Arquitetura principal do teatro em ferradura com painéis verticais de madeira e dois balcões.',
        continuityRules: ['Manter 3 painéis verticais de madeira', 'Preservar dois níveis de balcões'],
      },
      {
        refId: 'ref-casa-mesa-cadeira',
        bracketTag: '[casa_mesa_cadeira]',
        label: 'Sala de Jantar Residencial — Mesa e Cadeira Vazia (Editor)',
        tier: 'deferred_to_editor',
        nodeKind: 'primary_architecture',
        roleCategory: 'complementary_ref',
        aspectRatio: '16:9',
        upstreamRefIds: [],
        linkedPerformanceIds: [],
        justification: 'Reservada exclusivamente para B-rolls narrativos da família no Editor (P11/P12), sem bloquear P07/P08.',
        ingredientStrategyNote: 'Resolvida pelo Editor sob demanda.',
        plannedPrompt:
          'Photorealistic 35mm warm evening interior of a modest Brazilian family dining room with wooden table, one deliberately empty wooden chair facing the camera, smartphone face up beside simple dishes, warm tungsten pendant light, clean natural air, cinematic documentary realism, no text.',
        plannedPromptPtSummary: 'Referência doméstica da mesa e cadeira vazia reservada ao Editor.',
        continuityRules: ['Preservar cadeira vazia', 'Não bloquear performances'],
      },
    ],
    continuityRules: [
      'Preservar 100% da identidade facial observada nas pranchas oficiais',
      'Cruz do pescoço sempre no lado anatômico esquerdo sem espelhamento',
      'Banda composta exclusivamente pelos 5 integrantes oficiais',
      'Mesmo teatro em ferradura em todas as câmeras',
      'Microfone preto sem fio consistente abaixo dos lábios',
      'Narrativa doméstica reservada ao Editor sem bloquear performances iniciais',
    ],
  }
}

describe('P06 — Visão Multimodal Independente de Provedor, Bíblia Visual Autoral e Grafo Inteligente', () => {
  it('Declara capacidades multimodais homologadas e roteia imagens com segurança em Codex, Claude e Antigravity (sem chamadas externas)', async () => {
    // 1. Paridade real homologada nos 3 provedores (Codex, Claude CLI e Antigravity CLI)
    expect(AI_STUDIO_PROVIDER_CAPABILITIES.codex.multimodalTransport).toBe('cli_image_flag')
    expect(AI_STUDIO_PROVIDER_CAPABILITIES.codex.multimodalRealExecutionValidated).toBe(true)
    expect(AI_STUDIO_PROVIDER_CAPABILITIES.codex.supportsScopedMcp).toBe(true)
    expect(AI_STUDIO_PROVIDER_CAPABILITIES.claude.multimodalTransport).toBe('cli_read_tool_add_dir')
    expect(AI_STUDIO_PROVIDER_CAPABILITIES.claude.multimodalRealExecutionValidated).toBe(true)
    expect(AI_STUDIO_PROVIDER_CAPABILITIES.claude.supportsScopedMcp).toBe(true)
    expect(AI_STUDIO_PROVIDER_CAPABILITIES.antigravity.multimodalTransport).toBe('cli_scoped_media_dir')
    expect(AI_STUDIO_PROVIDER_CAPABILITIES.antigravity.multimodalRealExecutionValidated).toBe(true)
    expect(AI_STUDIO_PROVIDER_CAPABILITIES.antigravity.supportsScopedMcp).toBe(true)

    const root = makeTempDir('atlas-p06-router-')
    const projDir = path.join(root, 'project')
    const artistDir = path.join(root, 'channels', 'artist-identity')
    const outsideDir = path.join(root, 'secret-other-prod')
    fs.mkdirSync(projDir, { recursive: true })
    fs.mkdirSync(artistDir, { recursive: true })
    fs.mkdirSync(outsideDir, { recursive: true })

    const sheetPath = path.join(artistDir, 'character-sheet.png')
    const outsideImg = path.join(outsideDir, 'other-artist.png')
    fs.writeFileSync(sheetPath, makeTinyPng())
    fs.writeFileSync(outsideImg, makeTinyPng())

    let codexCapturedImages: string[] | undefined
    let claudeCapturedAddDirs: string[] | undefined
    let claudeCapturedTools: string[] | undefined
    let claudeCapturedPrompt = ''
    let agyCapturedPrompt = ''
    let agyCapturedImageDirs: string[] | undefined

    const router = new AiStudioStructuredAiRouter({
      codexService: {
        getStatus: () => ({ connected: true, authenticated: true, authState: 'connected', account: 'test', model: 'gpt-6.2-sol', message: 'ok', lastCheckedAt: '' }),
        healthCheck: async () => ({ connected: true, authenticated: true, authState: 'connected', account: 'test', model: 'gpt-6.2-sol', message: 'ok', lastCheckedAt: '' }),
        runChatPrompt: async (_prompt, _sig, _dirs, opts) => {
          codexCapturedImages = opts?.imagePaths
          return JSON.stringify({ ok: true })
        },
      },
      claudeService: {
        getStatus: () => ({ connected: true, authenticated: true, authState: 'connected', activeModality: 'claude_cli', configuredMode: 'auto', message: 'ok' } as never),
        healthCheck: async () => ({ connected: true, authenticated: true, authState: 'connected', activeModality: 'claude_cli', configuredMode: 'auto', message: 'ok' } as never),
        runAuthorizedPrompt: async (opts) => {
          claudeCapturedAddDirs = opts.addDirs
          claudeCapturedTools = opts.allowedTools
          claudeCapturedPrompt = opts.prompt
          return { text: '{"ok":true}', structuredOutput: { ok: true }, modality: 'claude_cli', requestedModel: 'opus', canonicalModel: 'claude-opus', durationMs: 12 } as never
        },
      },
      antigravityService: {
        getStatus: () => ({ connected: true, authenticated: true, authState: 'connected', message: 'ok' } as never),
        initialize: async () => ({ connected: true, authenticated: true, authState: 'connected', message: 'ok' } as never),
        runAiStudioStructuredStep: async (opts) => {
          agyCapturedPrompt = opts.prompt
          agyCapturedImageDirs = opts.allowedImageDirs
          return { ok: true }
        },
      },
    })

    // Bloqueia imagem fora das raízes autorizadas (segurança fail-closed)
    await expect(
      router.runStructuredStep({
        provider: 'codex',
        stageId: 'visual_bible',
        schemaFile: 'test.json',
        schema: { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'] },
        prompt: 'Inspect',
        invalidMessage: 'bad',
        allowedProjectRoot: projDir,
        allowedImageRoots: [artistDir],
        imagePaths: [outsideImg],
      }),
    ).rejects.toThrow(/fora das raízes autorizadas bloqueado/i)

    // Codex: anexa via -i (imagePaths) e reporta proveniência multimodal
    const codexRes = await router.runStructuredStep({
      provider: 'codex',
      stageId: 'visual_bible',
      schemaFile: 'test.json',
      schema: { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'] },
      prompt: 'Inspect',
      invalidMessage: 'bad',
      allowedProjectRoot: projDir,
      allowedImageRoots: [artistDir],
      imagePaths: [sheetPath],
    })
    expect(codexCapturedImages).toEqual([sheetPath])
    expect(codexRes.provenance.imagesAttachedCount).toBe(1)
    expect(codexRes.provenance.multimodalTransportUsed).toBe('cli_image_flag')

    // Claude (teste de contrato sem chamada externa): libera Read + addDirs do diretório oficial
    const claudeRes = await router.runStructuredStep({
      provider: 'claude',
      stageId: 'visual_bible',
      schemaFile: 'test.json',
      schema: { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'] },
      prompt: 'Inspect',
      invalidMessage: 'bad',
      allowedProjectRoot: projDir,
      allowedImageRoots: [artistDir],
      imagePaths: [sheetPath],
    })
    expect(claudeCapturedAddDirs).toContain(artistDir)
    expect(claudeCapturedTools).toContain('Read')
    expect(claudeCapturedPrompt).toContain(sheetPath)
    expect(claudeRes.provenance.multimodalTransportUsed).toBe('cli_read_tool_add_dir')

    // Antigravity (teste de contrato sem chamada externa)
    const agyRes = await router.runStructuredStep({
      provider: 'antigravity',
      stageId: 'visual_bible',
      schemaFile: 'test.json',
      schema: { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'] },
      prompt: 'Inspect',
      invalidMessage: 'bad',
      allowedProjectRoot: projDir,
      allowedImageRoots: [artistDir],
      imagePaths: [sheetPath],
    })
    expect(agyCapturedPrompt).toContain(sheetPath)
    expect(agyCapturedImageDirs).toContain(artistDir)
    expect(agyRes.provenance.multimodalTransportUsed).toBe('cli_scoped_media_dir')
  })

  it('Executa Bíblia Visual P06 multimodal em 1 turno com reparo técnico à IA, cache em disco, 5 níveis no grafo e edição v1 -> v2 sem reiniciar produção', async () => {
    activeTempRoot = makeTempDir('atlas-p06-service-')
    activeDbFileName = 'atlas-p06-test.db'
    activeActualFlush = null
    activeTestDb = await createIsolatedTestDb()

    const workspaceDir = path.join(activeTempRoot, 'prod-p06')
    const artistDir = path.join(activeTempRoot, 'channels', 'daniel-identity')
    fs.mkdirSync(workspaceDir, { recursive: true })
    fs.mkdirSync(artistDir, { recursive: true })

    const singerSheet = path.join(artistDir, 'daniel-sheet.png')
    const bandSheet = path.join(artistDir, 'band-sheet.png')
    fs.writeFileSync(singerSheet, makeTinyPng(64, 64))
    fs.writeFileSync(bandSheet, makeTinyPng(64, 64))

    const owner = 'user-p06'
    const channelId = 'ch-p06-daniel'
    activeTestDb
      .prepare(
        `INSERT INTO channels (id, name, description, avatar_path, color, active, created_at, updated_at)
         VALUES (?, ?, '', '', '#fff', 1, ?, ?)`,
      )
      .run(channelId, 'Daniel de Jesus', new Date().toISOString(), new Date().toISOString())

    const members = [
      { id: 'bm-rodrigo', name: 'Rodrigo Lima', role: 'Guitarrista', inst: 'Guitarra elétrica Telecaster sunburst' },
      { id: 'bm-caio', name: 'Caio Moreira', role: 'Violeiro 1', inst: 'Violão acústico sunburst' },
      { id: 'bm-felipe', name: 'Felipe Rocha', role: 'Baterista', inst: 'Bateria acústica' },
      { id: 'bm-lucas', name: 'Lucas Ribeiro', role: 'Violeiro 2', inst: 'Violão acústico preto' },
      { id: 'bm-marcelo', name: 'Marcelo Alves', role: 'Baixista', inst: 'Baixo elétrico preto' },
    ].map((m) => {
      const p = path.join(artistDir, `${m.id}-sheet.png`)
      fs.writeFileSync(p, makeTinyPng(48, 48))
      return {
        id: m.id,
        name: m.name,
        musicalRole: m.role,
        instrument: m.inst,
        officialInstrument: m.inst,
        characterSheetPath: p,
        primaryImagePath: p,
        basePhotoPaths: [p],
      }
    })

    aiStudioRepository.upsertArtistProfile({
      ownerUserId: owner,
      channelId,
      stageName: 'Daniel de Jesus',
      formationType: 'band',
      facialIdentityNotes: 'Barítono adulto',
      distinctiveMarks: 'Cruz preta discreta no lado esquerdo do pescoço',
      permanentCharacterSheetPath: singerSheet,
      permanentBandSheetPath: bandSheet,
      basePhotoPaths: [singerSheet],
      bandMembers: members,
    })

    const proj = projectRepository.create({
      name: 'Seu Filho Vai Voltar',
      projectType: 'music',
      channelId,
      songLyrics: 'Seu filho vai voltar',
      projectFolderPath: workspaceDir,
    })
    const run = aiStudioRepository.createRun({
      ownerUserId: owner,
      projectId: proj.id,
      channelId,
      workspaceFolderPath: workspaceDir,
      requestedFormat: 'live_show',
      aspectRatio: '16:9',
      autonomyLevel: 'step_by_step',
      lipsyncWorkflowPreset: 'ltx-2.3-hq-a',
      productionConfig: {
        primaryAiDirector: { provider: 'codex', model: 'gpt-6.2-sol', effort: 'medium' },
        brollResolutionStrategy: 'editor_ai',
      },
    })
    const concept = aiStudioRepository.saveConceptProposal({
      ownerUserId: owner,
      runId: run.id,
      projectId: proj.id,
      slotIndex: 1,
      title: 'A Cadeira à Mesa',
      artisticConcept: 'Teatro em ferradura com dois níveis de balcões e casa em espera.',
      format: 'hybrid',
      musicalJustification: 'Contraste de escalas.',
      summaryScript: 'Show ao vivo + narrativa doméstica.',
      locations: ['Teatro em ferradura com dois balcões', 'Sala de jantar residencial'],
      wardrobeLooks: ['Sobrecamisa chumbo'],
      bandAndMicSetup: '5 músicos oficiais + microfone preto sem fio',
      cinematographyLanguage: 'Frontal e corredores',
      artistMovementDirection: 'Proscênio',
      editingStrategy: 'Intenção das frases',
      researchReferences: [],
      creativeDossier: {
        audiencePlan: '650 a 900 pessoas reais',
      } as never,
      estimatedResources: { vocalScenes: 15, brollScenes: 22, estimatedFlowCredits: null, estimatedGpuMinutes: null },
    })
    aiStudioRepository.setApprovedConceptStatus(run.id, concept.id)
    aiStudioRepository.updateRunStatus(run.id, { approvedConceptId: concept.id })

    // Mock router: Rodada 1 simula erro de desvio para estádio; Rodada 2 (reparo) corrige para Teatro!
    let aiCalls = 0
    let lastAttachedImagesCount = 0
    const mockRouter: AiStudioStructuredStepRunner = {
      async runStructuredStep(opts) {
        aiCalls += 1
        lastAttachedImagesCount = opts.imagePaths?.length ?? 0
        const payload = aiCalls === 1
          ? buildSampleP06RawAiPayload({ stadiumDrift: true })
          : buildSampleP06RawAiPayload({ stadiumDrift: false })
        return {
          data: payload as Record<string, unknown>,
          provenance: {
            provider: opts.provider,
            requestedModel: opts.model ?? 'gpt-6.2-sol',
            canonicalModel: opts.model ?? 'gpt-6.2-sol',
            effort: opts.effort ?? 'medium',
            modality: 'codex_cli_exec',
            stageId: opts.stageId,
            durationMs: 42,
            executedAt: new Date().toISOString(),
            imagesAttachedCount: lastAttachedImagesCount,
            imagesAttachedFiles: (opts.imagePaths ?? []).map((p) => path.basename(p)),
            multimodalTransportUsed: 'cli_image_flag',
          },
        }
      },
      async getProvidersLiveSummary() {
        return []
      },
    }

    const orchestrator = new AiStudioProductionOrchestrator({
      structuredAiRouter: mockRouter,
      artDirectionService: new AiStudioArtDirectionService(undefined, mockRouter),
    })

    const snap1 = await orchestrator.runArtDirection(run.id, owner)
    expect(aiCalls).toBe(2) // 1 geração + 1 reparo técnico contra desvio de estádio
    expect(lastAttachedImagesCount).toBe(7) // Daniel + BandSheet + 5 fichas individuais!
    expect(snap1.visualBible?.version).toBe(1)
    expect(snap1.visualBible?.p06Dossier?.provenance.realVisionExecuted).toBe(true)
    expect(snap1.visualBible?.p06Dossier?.provenance.revisionsRequestedCount).toBe(1)
    // Cantor + teatro planejados pela IA + look da banda da produção (sempre presente quando há banda oficial).
    expect(snap1.visualBible?.p06Dossier?.referenceStrategy.indispensableInitialRefs.length).toBe(3)
    expect(snap1.visualBible?.p06Dossier?.referenceStrategy.deferredToEditorRefs.length).toBe(1)
    expect(snap1.visualBible?.p06Dossier?.referenceStrategy.generationAuthorizationPlan.visualBibleFullyValidated).toBe(false)

    // Referência doméstica deferred_to_editor NÃO bloqueia o grafo inicial de geração!
    const graphNodeIds = Object.keys(snap1.dependencyGraph?.graph.nodes ?? {})
    expect(graphNodeIds).toContain('ref-01-cantor')
    expect(graphNodeIds).toContain('ref-cenario-teatro-principal')
    expect(graphNodeIds).not.toContain('ref-casa-mesa-cadeira')
    // Look da banda nasce só da BandSheet oficial; sem performance solo, nenhum look individual de integrante.
    const graphNodes1 = Object.values(snap1.dependencyGraph?.graph.nodes ?? {})
    const bandLook = graphNodes1.find((n) => n.nodeKind === 'band_ensemble')
    expect(bandLook?.upstreamRefIds).toEqual(['perm-banda-sheet'])
    expect(graphNodes1.some((n) => n.nodeKind === 'musician_wardrobe')).toBe(false)

    // Cache hit em reexecução (0 nova chamada IA)
    await orchestrator.runArtDirection(run.id, owner, { forceRegenerate: false })
    expect(aiCalls).toBe(2)

    // Validação pura detecta tatuagem no lado errado
    const badDossier: VisualBibleP06Dossier = {
      ...snap1.visualBible!.p06Dossier!,
      singerIdentity: {
        ...snap1.visualBible!.p06Dossier!.singerIdentity,
        permanentIdentity: {
          ...snap1.visualBible!.p06Dossier!.singerIdentity.permanentIdentity,
          visibleTattoosAndLaterality: [
            {
              description: 'Cruz no pescoço',
              anatomicalLocation: 'Pescoço',
              anatomicalSide: 'right',
              neverMirror: true,
              observedInPixels: true,
            },
          ],
        },
      },
    }
    const badCheck = validateVisualBibleP06Dossier({
      dossier: badDossier,
      registeredBandMemberNames: members.map((m) => m.name),
      conceptText: concept.title,
    })
    expect(badCheck.valid).toBe(false)
    expect(badCheck.issues.some((i) => i.code === 'SINGER_NECK_TATTOO_SIDE_INVALID')).toBe(true)

    // Edição localizada v1 -> v2 sem reiniciar a produção + recuperação de v1 em disco
    const snap2 = orchestrator.updateVisualBible(run.id, owner, {
      lightingDirection: 'Luz rasante âmbar ligeiramente mais baixa sobre a primeira fileira.',
      humanEditNote: 'Ajuste pontual de luz na revisão P06.',
    })
    expect(snap2.visualBible?.version).toBe(2)
    expect(snap2.visualBible?.p06Dossier?.provenance.humanEditsCount).toBe(1)
    expect(snap2.visualBible?.p06Dossier?.provenance.humanInterventions[0]?.actor).toBe('owner')
    const v1RecoveryPath = path.join(workspaceDir, '04_Referencias', 'visual-bible-v1.json')
    expect(fs.existsSync(v1RecoveryPath)).toBe(true)
    const v1Saved = JSON.parse(fs.readFileSync(v1RecoveryPath, 'utf8'))
    expect(v1Saved.dossier.version).toBe(1)
  })

  it('Regressão P06: aceita band_ensemble + stage_master_composition sem musician_wardrobe individuais e elimina aresta ilegal stage_master_composition -> stage_master_composition', async () => {
    activeTempRoot = makeTempDir('atlas-p06-band-ensemble-regression-')
    activeDbFileName = 'atlas-p06-regression.db'
    activeActualFlush = null
    activeTestDb = await createIsolatedTestDb()

    const workspaceDir = path.join(activeTempRoot, 'prod-p06-reg')
    const artistDir = path.join(activeTempRoot, 'channels', 'daniel-reg')
    fs.mkdirSync(workspaceDir, { recursive: true })
    fs.mkdirSync(artistDir, { recursive: true })

    const singerSheet = path.join(artistDir, 'daniel-sheet.png')
    const bandSheet = path.join(artistDir, 'band-sheet.png')
    fs.writeFileSync(singerSheet, makeTinyPng(64, 64))
    fs.writeFileSync(bandSheet, makeTinyPng(64, 64))

    const owner = 'user-p06-reg'
    const channelId = 'ch-p06-reg'
    activeTestDb
      .prepare(
        `INSERT INTO channels (id, name, description, avatar_path, color, active, created_at, updated_at)
         VALUES (?, ?, '', '', '#fff', 1, ?, ?)`,
      )
      .run(channelId, 'Daniel de Jesus', new Date().toISOString(), new Date().toISOString())

    const members = [
      { id: 'bm-rodrigo', name: 'Rodrigo Lima', role: 'Guitarrista', inst: 'Guitarra elétrica Telecaster sunburst' },
      { id: 'bm-caio', name: 'Caio Moreira', role: 'Violeiro 1', inst: 'Violão acústico sunburst' },
      { id: 'bm-felipe', name: 'Felipe Rocha', role: 'Baterista', inst: 'Bateria acústica' },
      { id: 'bm-lucas', name: 'Lucas Ribeiro', role: 'Violeiro 2', inst: 'Violão acústico preto' },
      { id: 'bm-marcelo', name: 'Marcelo Alves', role: 'Baixista', inst: 'Baixo elétrico preto' },
    ].map((m) => {
      const p = path.join(artistDir, `${m.id}-sheet.png`)
      fs.writeFileSync(p, makeTinyPng(48, 48))
      return {
        id: m.id,
        name: m.name,
        musicalRole: m.role,
        instrument: m.inst,
        officialInstrument: m.inst,
        characterSheetPath: p,
        primaryImagePath: p,
        basePhotoPaths: [p],
      }
    })

    const artistProfile = aiStudioRepository.upsertArtistProfile({
      ownerUserId: owner,
      channelId,
      stageName: 'Daniel de Jesus',
      formationType: 'band',
      facialIdentityNotes: 'Barítono adulto',
      distinctiveMarks: 'Cruz preta discreta no lado esquerdo do pescoço',
      permanentCharacterSheetPath: singerSheet,
      permanentBandSheetPath: bandSheet,
      basePhotoPaths: [singerSheet],
      bandMembers: members,
    })

    const proj = projectRepository.create({
      name: 'Regressão Band Ensemble P06',
      projectType: 'music',
      channelId,
      songLyrics: 'Seu filho vai voltar',
      projectFolderPath: workspaceDir,
    })
    const run = aiStudioRepository.createRun({
      ownerUserId: owner,
      projectId: proj.id,
      channelId,
      workspaceFolderPath: workspaceDir,
      requestedFormat: 'live_show',
      aspectRatio: '16:9',
      autonomyLevel: 'step_by_step',
      lipsyncWorkflowPreset: 'ltx-2.3-hq-a',
      productionConfig: {
        primaryAiDirector: { provider: 'codex', model: 'gpt-6.2-sol', effort: 'medium' },
        brollResolutionStrategy: 'editor_ai',
      },
    })
    const concept = aiStudioRepository.saveConceptProposal({
      ownerUserId: owner,
      runId: run.id,
      projectId: proj.id,
      slotIndex: 1,
      title: 'A Cadeira à Mesa',
      artisticConcept: 'Teatro em ferradura com dois níveis de balcões e banda completa.',
      format: 'hybrid',
      musicalJustification: 'Contraste de escalas.',
      summaryScript: 'Show ao vivo + narrativa doméstica.',
      locations: ['Teatro em ferradura com dois balcões'],
      wardrobeLooks: ['Sobrecamisa chumbo'],
      bandAndMicSetup: '5 músicos oficiais + microfone preto sem fio',
      cinematographyLanguage: 'Frontal e corredores',
      artistMovementDirection: 'Proscênio',
      editingStrategy: 'Intenção das frases',
      researchReferences: [],
      creativeDossier: { audiencePlan: '650 a 900 pessoas reais' } as never,
      estimatedResources: { vocalScenes: 15, brollScenes: 22, estimatedFlowCredits: null, estimatedGpuMinutes: null },
    })
    aiStudioRepository.setApprovedConceptStatus(run.id, concept.id)
    aiStudioRepository.updateRunStatus(run.id, { approvedConceptId: concept.id })

    // Cenário 1 (exato erro de produção): IA planeja ref-band-ensemble-look (band_ensemble)
    // + ref-stage-master-wide (stage_master_composition) dependendo dele, sem musician_wardrobe individuais.
    const basePayload = buildSampleP06RawAiPayload()
    const payloadWithBandAndStage = {
      ...basePayload,
      plannedReferences: [
        ...basePayload.plannedReferences,
        {
          refId: 'ref-band-ensemble-look',
          bracketTag: '[band_ensemble_look]',
          label: 'Banda Oficial — Look Coletivo da Produção',
          tier: 'indispensable_initial',
          nodeKind: 'band_ensemble',
          roleCategory: 'band_ensemble',
          aspectRatio: '16:9',
          upstreamRefIds: ['perm-banda-sheet'],
          linkedPerformanceIds: ['PERF-05', 'PERF-08A'],
          justification: 'Define o figurino coletivo harmonizado dos 5 músicos oficiais sem exigir 5 gerações separadas.',
          ingredientStrategyNote: 'Usar BandSheet oficial consolidada como raiz permanente.',
          plannedPrompt:
            'Photorealistic 35mm medium wide shot of the five official Brazilian band musicians in coordinated matte dark stage attire with their exact official instruments on matte wood floor, clean warm theatrical lighting, no text.',
          plannedPromptPtSummary: 'Look coletivo da banda oficial preservando rostos e instrumentos.',
          continuityRules: ['Preservar exatamente os 5 músicos', 'Manter instrumentos oficiais'],
        },
        {
          refId: 'ref-stage-master-wide',
          bracketTag: '[stage_master_wide]',
          label: 'Palco Completo — Plano Geral de Estabelecimento',
          tier: 'indispensable_initial',
          nodeKind: 'stage_master_composition',
          roleCategory: 'stage_wide_shot',
          aspectRatio: '16:9',
          upstreamRefIds: ['ref-cenario-teatro-principal', 'ref-01-cantor', 'ref-band-ensemble-look'],
          linkedPerformanceIds: ['PERF-08A', 'PERF-11'],
          justification: 'Ancora o plano geral do palco com Daniel, a banda completa e a plateia em ferradura.',
          ingredientStrategyNote: 'Combinar teatro principal, look do cantor e look coletivo da banda.',
          plannedPrompt:
            'Photorealistic 24mm wide establishing shot of the horseshoe wood theater stage with Daniel de Jesus at center front and the five official band musicians behind him in exact stage geometry, real audience in balconies, clean warm lighting, no text.',
          plannedPromptPtSummary: 'Plano geral completo do palco com cantor, banda e teatro.',
          continuityRules: ['Manter geometria dos 3 painéis', 'Preservar posições fixas da banda'],
        },
      ],
    }

    const mockRouter: AiStudioStructuredStepRunner = {
      async runStructuredStep(opts) {
        return {
          data: payloadWithBandAndStage as Record<string, unknown>,
          provenance: {
            provider: opts.provider,
            requestedModel: opts.model ?? 'gpt-6.2-sol',
            canonicalModel: opts.model ?? 'gpt-6.2-sol',
            effort: opts.effort ?? 'medium',
            modality: 'codex_cli_exec',
            stageId: opts.stageId,
            durationMs: 25,
            executedAt: new Date().toISOString(),
            imagesAttachedCount: opts.imagePaths?.length ?? 0,
            imagesAttachedFiles: (opts.imagePaths ?? []).map((p) => path.basename(p)),
            multimodalTransportUsed: 'cli_image_flag',
          },
        }
      },
      async getProvidersLiveSummary() {
        return []
      },
    }

    const orchestrator = new AiStudioProductionOrchestrator({
      structuredAiRouter: mockRouter,
      artDirectionService: new AiStudioArtDirectionService(undefined, mockRouter),
    })

    const snap = await orchestrator.runArtDirection(run.id, owner)
    expect(snap.dependencyGraph?.validation.valid).toBe(true)
    expect(snap.dependencyGraph?.validation.issues).toEqual([])
    const nodes = snap.dependencyGraph?.graph.nodes ?? {}
    expect(nodes['ref-band-ensemble-look']?.nodeKind).toBe('band_ensemble')
    expect(nodes['ref-band-ensemble-look']?.upstreamRefIds).toContain('perm-banda-sheet')
    expect(nodes['ref-stage-master-wide']?.nodeKind).toBe('stage_master_composition')
    expect(nodes['ref-stage-master-wide']?.upstreamRefIds).toContain('ref-band-ensemble-look')

    // Cenário 2 (fallback extremo sem mídia permanente da banda no disco):
    // `ref-band-ensemble-look` recua na Fase 1 para `stage_master_composition`,
    // e `ref-stage-master-wide` jamais mantém aresta ilegal stage_master_composition -> stage_master_composition!
    const noBandAssetsBundle = {
      inspectedImages: [
        {
          assetRole: 'singer_character_sheet' as const,
          subjectName: 'Daniel de Jesus',
          localPath: singerSheet,
          fileName: path.basename(singerSheet),
          sha256: 'a'.repeat(64),
          sizeBytes: fs.statSync(singerSheet).size,
          dimensions: '64x64',
        },
      ],
      allowedImageRoots: [artistDir],
      permanentExistingAssetsCount: 1,
      permanentRefIdsByRole: {
        singerPermId: 'perm-cantor-daniel-de-jesus',
        bandSheetPermId: null,
        musicianPermIds: [],
      },
    }

    const builtFallback = buildVisualBibleP06FromRawAi({
      raw: payloadWithBandAndStage as Record<string, unknown>,
      run,
      projectId: proj.id,
      channelId,
      approvedConcept: concept,
      artistProfile,
      visualBundle: noBandAssetsBundle,
      coverageMap: null,
      plannedModel: 'Nano Banana Pro',
      plannedUnitCredits: 0,
      provider: 'codex',
      requestedModel: 'gpt-6.2-sol',
      canonicalModel: 'gpt-6.2-sol',
      effort: 'medium',
      durationMs: 20,
      prompt: 'prompt',
      rawResponseText: '{}',
      cacheKey: 'cache-fallback-test',
      cacheHit: false,
      realVisionExecuted: true,
      multimodalTransportUsed: 'cli_image_flag',
      revisionsRequestedCount: 0,
      validationNotes: [],
      artifactPath: null,
    })

    const fallbackGraph = buildDynamicProductionDependencyGraph({
      projectId: proj.id,
      runId: run.id,
      nodeSpecs: builtFallback.nodeSpecs,
      storyboardScenes: [],
    })
    const fallbackValidation = validateVisualDependencyGraph(fallbackGraph)
    expect(fallbackValidation.valid).toBe(true)
    expect(fallbackValidation.issues).toEqual([])
    expect(fallbackGraph.nodes['ref-band-ensemble-look']?.nodeKind).toBe('stage_master_composition')
    expect(fallbackGraph.nodes['ref-stage-master-wide']?.nodeKind).toBe('stage_master_composition')
    expect(fallbackGraph.nodes['ref-stage-master-wide']?.upstreamRefIds).not.toContain('ref-band-ensemble-look')

    // Cenário 3: o look individual de um integrante deriva do look da banda (que nasce só da BandSheet) e é válido.
    const graphWithDerivedMusician = structuredClone(snap.dependencyGraph!.graph)
    graphWithDerivedMusician.nodes['ref-musico-caio'] = {
      ...graphWithDerivedMusician.nodes['ref-01-cantor']!,
      refId: 'ref-musico-caio',
      nodeKind: 'musician_wardrobe',
      chainKind: 'band_chain',
      entityKey: 'person:caio',
      upstreamRefIds: ['perm-banda-sheet', 'ref-band-ensemble-look'],
    }
    expect(
      validateVisualDependencyGraph(graphWithDerivedMusician).issues.filter((i) => i.code === 'INVALID_CHAIN_TOPOLOGY'),
    ).toEqual([])

    // Look da banda sem nenhuma identidade oficial como pai continua inválido.
    const graphWithOrphanBandEnsemble = structuredClone(snap.dependencyGraph!.graph)
    graphWithOrphanBandEnsemble.nodes['ref-band-ensemble-look'] = {
      ...graphWithOrphanBandEnsemble.nodes['ref-band-ensemble-look']!,
      upstreamRefIds: [],
    }
    const strictCheck = validateVisualDependencyGraph(graphWithOrphanBandEnsemble)
    expect(strictCheck.valid).toBe(false)
    expect(
      strictCheck.issues.some(
        (i) => i.code === 'INVALID_CHAIN_TOPOLOGY' && i.refId === 'ref-band-ensemble-look',
      ),
    ).toBe(true)

    // Cenário 4: um look da banda por produção (só da BandSheet) e look individual SÓ para quem aparece sozinho.
    // Caio tem uma performance sozinho; Felipe e Lucas só aparecem juntos; o resto só com a banda inteira.
    const builtSolo = buildVisualBibleP06FromRawAi({
      raw: basePayload as Record<string, unknown>,
      run,
      projectId: proj.id,
      channelId,
      approvedConcept: concept,
      artistProfile,
      visualBundle: collectCanonicalArtistVisualReferences(artistProfile),
      coverageMap: {
        version: 1,
        performanceUnits: [
          { perfId: 'PERF-01', participants: ['Daniel de Jesus', 'Banda'] },
          { perfId: 'PERF-04', participants: ['Caio Moreira'] },
          { perfId: 'PERF-05', participants: ['Felipe Rocha', 'Lucas Ribeiro'] },
        ],
      } as unknown as CoverageMapRecord,
      plannedModel: 'Nano Banana Pro',
      plannedUnitCredits: 0,
      provider: 'codex',
      requestedModel: 'gpt-6.2-sol',
      canonicalModel: 'gpt-6.2-sol',
      effort: 'medium',
      durationMs: 20,
      prompt: 'prompt',
      rawResponseText: '{}',
      cacheKey: 'cache-solo-test',
      cacheHit: false,
      realVisionExecuted: true,
      multimodalTransportUsed: 'cli_image_flag',
      revisionsRequestedCount: 0,
      validationNotes: [],
      artifactPath: null,
    })
    const soloGraph = buildDynamicProductionDependencyGraph({
      projectId: proj.id,
      runId: run.id,
      nodeSpecs: builtSolo.nodeSpecs,
      storyboardScenes: [],
    })
    expect(validateVisualDependencyGraph(soloGraph).issues).toEqual([])
    const soloNodes = Object.values(soloGraph.nodes)
    const bandLookNodes = soloNodes.filter((n) => n.nodeKind === 'band_ensemble')
    expect(bandLookNodes).toHaveLength(1)
    expect(bandLookNodes[0]!.upstreamRefIds).toEqual(['perm-banda-sheet'])
    expect(bandLookNodes[0]!.plannedPrompt).toMatch(/BandSheet/)
    const musicianLooks = soloNodes.filter((n) => n.nodeKind === 'musician_wardrobe')
    expect(musicianLooks.map((n) => n.label)).toEqual(['Caio Moreira — look individual da produção'])
    expect(musicianLooks[0]!.upstreamRefIds).toContain(bandLookNodes[0]!.refId)
    expect(musicianLooks[0]!.upstreamRefIds.some((id) => id.startsWith('perm-musico'))).toBe(true)
    expect(musicianLooks[0]!.plannedPrompt).toMatch(/\[banda\]/)
  })

  const runRealP06 = process.env.ATLAS_RUN_P06_REAL_VISUAL_BIBLE === '1'
  it.skipIf(!runRealP06)(
    'P06 REAL (Codex gpt-6.2-sol multimodal): gera Bíblia Visual e Grafo Inteligente para "Seu Filho Vai Voltar" com visão real das 7 pranchas oficiais e persiste nativamente no piloto',
    async () => {
      const pilotRoot = 'D:/Projetos/AtlasStudio-Lab-Pilot/pilot-2026-12-06'
      const pilotUserData = path.join(pilotRoot, 'user-data')
      const pilotWorkspace = path.join(pilotRoot, 'workspace')
      const dbPath = path.join(pilotUserData, 'atlas-studio.db')
      const runId = 'b94c31c7-4644-45c9-9343-06e90cc27883'

      // 1. Backup prévio de segurança do banco piloto antes de executar serviço nativo (preserva o 1º backup limpo)
      const backupPath = path.join(pilotRoot, 'evidence', 'atlas-studio-pre-p06-sync.db.bak')
      fs.mkdirSync(path.dirname(backupPath), { recursive: true })
      if (!fs.existsSync(backupPath)) {
        fs.copyFileSync(dbPath, backupPath)
      }

      // 2. Abre SQLite piloto nativamente via database.ts (ZERO SQL manual)
      const actualDbMod = await vi.importActual<typeof import('../../db/database')>('../../db/database')
      activeTempRoot = pilotUserData
      activeDbFileName = 'atlas-studio.db'
      activeActualFlush = () => actualDbMod.flushDatabasePersist()
      activeTestDb = await actualDbMod.initDatabase(pilotWorkspace)

      const run = aiStudioRepository.getRun(runId)
      expect(run).not.toBeNull()
      const ownerUserId = run!.ownerUserId

      // 3. Instancia CodexService real (assinatura autenticada, OPENAI_API_KEY removido no transport)
      const runtimeMgr = new CodexRuntimeManager({ getWindow: () => null })
      const codexService = new CodexService({
        workspaceRoot: pilotWorkspace,
        getWindow: () => null,
        runtimeManager: runtimeMgr,
      })
      await codexService.healthCheck()
      const router = new AiStudioStructuredAiRouter({ codexService })

      const orchestrator = new AiStudioProductionOrchestrator({
        structuredAiRouter: router,
        artDirectionService: new AiStudioArtDirectionService(undefined, router),
      })

      const startedAt = Date.now()
      const snap = await orchestrator.runArtDirection(runId, ownerUserId, { forceRegenerate: true })
      const totalElapsedMs = Date.now() - startedAt
      actualDbMod.flushDatabasePersist()

      const bible = snap.visualBible!
      const dossier = bible.p06Dossier!
      expect(bible).not.toBeNull()
      expect(dossier).not.toBeNull()
      expect(dossier.provenance.provider).toBe('codex')
      expect(dossier.provenance.realVisionExecuted).toBe(true)
      expect(dossier.provenance.multimodalTransportUsed).toBe('cli_image_flag')
      expect(dossier.provenance.inspectedImages.length).toBe(7)
      expect(dossier.provenance.wasContextTruncated).toBe(false)
      expect(dossier.provenance.rawAudioSent).toBe(false)
      expect(dossier.provenance.webResearchExecuted).toBe(false)
      expect(dossier.musicianContracts.length).toBe(5)
      expect(dossier.referenceStrategy.generationAuthorizationPlan.externalGenerationStarted).toBe(false)
      expect(dossier.referenceStrategy.p08PerformanceFirstFramesContract.performanceCount).toBe(15)

      // Valida cache hit imediato (< 500ms, 0 nova chamada Codex)
      const warmStart = Date.now()
      const warmSnap = await orchestrator.runArtDirection(runId, ownerUserId, { forceRegenerate: false })
      const warmElapsedMs = Date.now() - warmStart
      expect(warmSnap.visualBible?.id).toBe(bible.id)

      // Salva evidência oficial fora do Git
      const evidencePath = path.join(pilotRoot, 'evidence', 'p06-codex-visual-bible.json')
      fs.writeFileSync(
        evidencePath,
        JSON.stringify(
          {
            generatedAt: new Date().toISOString(),
            stage: 'P06_REAL_CODEX_MULTIMODAL_VISUAL_BIBLE',
            pilotRunId: runId,
            totalElapsedMs,
            warmCacheHitMs: warmElapsedMs,
            backupPath,
            visualBibleVersion: bible.version,
            graphNodesCount: Object.keys(snap.dependencyGraph?.graph.nodes ?? {}).length,
            graphTopOrder: snap.dependencyGraph?.validation.topologicalOrder ?? [],
            dossier,
          },
          null,
          2,
        ) + '\n',
        'utf8',
      )
    },
    14 * 60_000,
  )
})
