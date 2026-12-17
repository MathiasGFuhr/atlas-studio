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
  getDatabasePath: () => path.join(tempRoot || os.tmpdir(), 'atlas-band-liveshow-test.db'),
}))

import { buildCinematographicBlueprint } from '../../../shared/aiStudio/cinematographicDirector'
import { selectFlowIngredientsWithHierarchy } from '../../../shared/aiStudio/flowIngredientHierarchy'
import {
  detectEmptyStageOrLiveShowBrollViolation,
  detectPerformanceContentInBroll,
  isLiveShowConcertContext,
  validateStoryboardPlan,
} from '../../../shared/aiStudio/storyboardEngine'
import type { VisualBibleDocument } from '../../../shared/aiStudio/types'
import { buildDynamicProductionDependencyGraph } from '../../../shared/aiStudio/visualDependencyEngine'
import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { channelRepository } from '../../repositories/channelRepository'
import { musicRepository } from '../../repositories/musicRepository'
import { projectRepository } from '../../repositories/projectRepository'
import type { AntigravityService } from '../antigravity/AntigravityService'
import { AiStudioArtDirectionService } from './AiStudioArtDirectionService'
import { AiStudioProductionOrchestrator } from './AiStudioProductionOrchestrator'
import { AiStudioStoryboardService } from './AiStudioStoryboardService'
import { AtlasToolsExecutor } from './AtlasToolsExecutor'
import {
  AntigravityReferenceVisualQcService,
  evaluateBandAndLiveShowFrameGate,
} from './ReferenceVisualQcService'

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

describe('Integridade Estrutural — Banda Ativa, Proibição de Palco Vazio, Banda no Fundo Vocal, Show Gospel em Estádio e Trava QC', () => {
  let tmpDir: string
  const owner = 'user_band_liveshow_integrity'

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-band-liveshow-'))
    tempRoot = tmpDir
    activeDb = await createIsolatedTestDb()
  })

  afterEach(() => {
    activeDb = null
    tempRoot = ''
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  it('Ponto 4 & 2: Direção Cinematográfica e Direção de Arte em live_show de estádio gospel proibem estádio vazio, filtram refs de instrumentos sem músicos e criam referência de plateia adorando', async () => {
    const channel = channelRepository.create({
      name: 'Daniel de Jesus',
      description: 'Show gospel em estádio',
      channelType: 'music',
    })
    const charSheetPath = path.join(tmpDir, 'CharacterSheet.png')
    const bandSheetPath = path.join(tmpDir, 'BandSheet.png')
    const drummerPath = path.join(tmpDir, 'drummer.png')
    const pianistPath = path.join(tmpDir, 'pianist.png')
    fs.writeFileSync(charSheetPath, PNG_1X1)
    fs.writeFileSync(bandSheetPath, PNG_1X1)
    fs.writeFileSync(drummerPath, PNG_1X1)
    fs.writeFileSync(pianistPath, PNG_1X1)

    const artistProfile = aiStudioRepository.upsertArtistProfile({
      ownerUserId: owner,
      channelId: channel.id,
      stageName: 'Daniel de Jesus',
      formationType: 'band',
      permanentCharacterSheetPath: charSheetPath,
      permanentBandSheetPath: bandSheetPath,
      bandMembers: [
        {
          id: 'bm-drums',
          name: 'Mateus Rocha',
          musicalRole: 'Baterista',
          instrument: 'Bateria acústica vintage',
          officialInstrument: 'Bateria acústica vintage',
          extractedFaceCropPath: drummerPath,
          basePhotoPaths: [],
        },
        {
          id: 'bm-keys',
          name: 'Samuel Costa',
          musicalRole: 'Tecladista e Pianista',
          instrument: 'Piano de cauda e Órgão Hammond B3',
          officialInstrument: 'Piano de cauda e Órgão Hammond B3',
          extractedFaceCropPath: pianistPath,
          basePhotoPaths: [],
        },
      ],
    })

    // 1) CinematographicDirector escolhe preset de palco/concerto ao vivo (nunca overcast-documentary-verite cinza!)
    const blueprint = buildCinematographicBlueprint({
      projectName: 'Aqui Estou, Senhor',
      officialLyrics: 'Aqui estou, Senhor, diante do Teu altar, multidões cantam santo',
      sunoStyle: 'Live worship gospel anthem in packed stadium, grand piano, Hammond organ, live drums',
      userCreativeNotes: 'Show gospel ao vivo em estádio',
      requestedFormat: 'live_show',
      durationSec: 240,
      artistProfile,
    })
    expect(blueprint.signatureId).toMatch(/^kinetic-stage-concert-cinema:/)
    expect(blueprint.promptDirectiveBlock).toMatch(/REGRA INEGOCIÁVEL DE BANDA ATIVA/i)
    expect(blueprint.promptDirectiveBlock).toMatch(/REGRA INEGOCIÁVEL DE SHOW AO VIVO \/ ESTÁDIO GOSPEL/i)

    // 2) AiStudioArtDirectionService filtra complementaryRefs de instrumentos vazios e injeta plateia real adorando
    const capturedStage2Prompts: string[] = []
    const fakeAgy = {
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
            visualConceptSummary: 'Show gospel ao vivo em grande estádio noturno com palco circular central e iluminação de concerto.',
            geographyAndFloorPlan: 'Estádio de futebol convertido para grande show gospel ao vivo com palco circular central sobre o gramado e arquibancadas em 360 graus.',
            materialsAndPalette: ['preto fosco de palco', 'luz âmbar quente 3200K', 'azul-noite de estádio'],
            lightingDirection: 'Holofotes quentes de treliça de palco, contra-luz dourado sobre o cantor e a banda e wash suave sobre a multidão nas arquibancadas.',
            plausibleOpticsAndFramings: ['50mm Medium Close-Up vocal', '35mm plano de banda e plateia'],
            singerWardrobeLook: 'Jaqueta preta fosca estruturada sobre camiseta grafite e calça escura.',
            participatingRegisteredMembers: [
              {
                memberName: 'Mateus Rocha',
                wardrobeLook: 'Camisa preta de algodão pesado.',
                instrumentInSong: 'Bateria acústica vintage',
                stagePosition: 'Centro-fundo do palco circular',
              },
              {
                memberName: 'Samuel Costa',
                wardrobeLook: 'Jaqueta jeans escura sobre camiseta preta.',
                instrumentInSong: 'Piano de cauda e Órgão Hammond B3',
                stagePosition: 'Lateral direita do palco circular',
              },
            ],
            microphoneSpec: {
              needed: true,
              label: 'Microfone Dinâmico Preto de Show ao Vivo',
              description: 'Microfone dinâmico preto fosco em pedestal reto posicionado abaixo do queixo.',
            },
            instrumentsAndLineupNote: 'Banda oficial completa no palco circular.',
            stagePositionsRule: 'Daniel no eixo frontal; Mateus na bateria ao centro-fundo; Samuel no piano e Hammond à direita.',
            cameraRules: ['Medium Close-Up no cantor com banda desfocada ao fundo'],
            continuityRules: ['Manter arquibancadas cheias de público adorando e iluminação quente de show gospel'],
            primaryScenarioLabel: 'Estádio de Show Gospel ao Vivo — Palco Central e Arquibancadas',
            scenarioPerspectives: [
              { slug: 'frontal_palco', label: 'Eixo Frontal do Palco e Arquibancada Norte', cameraAngleDescription: 'Vista frontal do palco com arquibancadas ao fundo.' },
              { slug: 'lateral_esquerda', label: 'Lateral Esquerda do Estádio', cameraAngleDescription: 'Ângulo lateral com arquibancada oeste iluminada.' },
              { slug: 'lateral_direita', label: 'Lateral Direita do Estádio', cameraAngleDescription: 'Ângulo lateral direita com iluminação de show.' },
              { slug: 'contraplano_arena', label: 'Contraplano da Arena e Multidão', cameraAngleDescription: 'Vista ampla da arena de show gospel.' },
            ],
            // Simula o erro antigo onde o LLM tentava criar referências de instrumentos vazios no palco!
            complementaryRefs: [
              {
                slug: 'empty_piano_and_hammond_on_stage',
                label: 'Piano de Cauda e Órgão Hammond no Palco Vazio',
                kind: 'prop_or_instrument',
                description: 'Grand piano and Hammond organ console alone on the circular stage without musicians.',
              },
              {
                slug: 'unmanned_drum_kit_riser',
                label: 'Bateria Acústica Parada no Palco',
                kind: 'prop_or_instrument',
                description: 'Acoustic drum kit on empty stadium stage.',
              },
            ],
          }
        }
        capturedStage2Prompts.push(opts.prompt)
        const refMatches = [...opts.prompt.matchAll(/refId="([^"]+)"/g)].map((m) => m[1]!)
        return {
          prompts: refMatches.map((refId) => ({
            refId,
            plannedPrompt: `Photorealistic 35mm live gospel stadium concert reference for ${refId}, filled stadium bleachers with real worshipping audience in warm bokeh and overhead stage spotlights, crisp clean air.`,
            plannedPromptPtSummary: `Referência ${refId} para show gospel em estádio.`,
            continuityRules: ['Preservar atmosfera real de show gospel com público nas arquibancadas'],
          })),
        }
      },
    } as unknown as AntigravityService

    const proj = projectRepository.create({
      name: 'Aqui Estou, Senhor',
      description: 'Show gospel ao vivo em estádio',
      projectType: 'music',
      channelId: channel.id,
      projectFolderPath: path.join(tmpDir, 'proj_estadio'),
    })
    const wavPath = path.join(tmpDir, 'estadio.wav')
    writeValidWav(wavPath, 24)
    const track = await musicRepository.importFromFile(wavPath, proj.id, channel.id)
    const run = aiStudioRepository.createRun({
      ownerUserId: owner,
      projectId: proj.id,
      channelId: channel.id,
      trackId: track.id,
      sunoStyle: 'Live gospel worship stadium concert',
      requestedFormat: 'live_show',
      aspectRatio: '16:9',
      language: 'pt-BR',
    })
    const concept = aiStudioRepository.saveConceptProposal({
      ownerUserId: owner,
      runId: run.id,
      projectId: proj.id,
      slotIndex: 1,
      title: 'Altar na Multidão — Show Gospel ao Vivo em Estádio',
      artisticConcept: 'Show ao vivo em estádio lotado de adoradores sob iluminação quente de concerto.',
      format: 'live_show',
      musicalJustification: 'Arranjo ao vivo grandioso com banda completa.',
      summaryScript: 'Daniel de Jesus e banda conduzem louvor ao vivo em estádio.',
      locations: ['Estádio de Show Gospel ao Vivo'],
      wardrobeLooks: ['Jaqueta preta estruturada'],
      bandAndMicSetup: 'Bateria, Piano de cauda, Hammond B3 e microfone dinâmico',
      cinematographyLanguage: 'Cinema de concerto ao vivo 35mm/50mm',
      artistMovementDirection: 'Performance intensa no centro do palco circular',
      editingStrategy: 'Alternância entre vocal com banda ao fundo, solos da banda e plateia adorando',
      researchReferences: [],
      estimatedResources: { vocalScenes: 16, brollScenes: 8, estimatedFlowCredits: null, estimatedGpuMinutes: null },
    })

    const artService = new AiStudioArtDirectionService(fakeAgy)
    const orchestrator = new AiStudioProductionOrchestrator({
      executor: new AtlasToolsExecutor(),
      artDirectionService: artService,
    })
    const snap = await orchestrator.approveConcept(run.id, owner, concept.id, 'Aprovo o show gospel no estádio.')

    const nodes = Object.values(snap.dependencyGraph!.graph.nodes)
    // As 2 referências de instrumentos vazios (piano/Hammond e bateria sem músico) foram bloqueadas!
    expect(nodes.some((n) => /piano|hammond|drum/i.test(`${n.refId} ${n.label}`) && n.nodeKind === 'vehicle_or_prop')).toBe(false)
    // E foi criada automaticamente a referência de plateia real adorando para alimentar os B-rolls de live_show!
    const crowdNode = nodes.find((n) => /plateia_show_gospel|plateia real/i.test(`${n.refId} ${n.label} ${n.bracketTag}`))
    expect(crowdNode).toBeDefined()
    // E o brief do estádio principal NÃO pede "estádio vazio / sem pessoas", mas arquibancadas com público em bokeh!
    const allStage2Prompts = capturedStage2Prompts.join('\n')
    expect(allStage2Prompts).not.toMatch(/Arquitetura principal VAZIA \(sem pessoas\)/i)
    expect(allStage2Prompts).toMatch(/REALISTAMENTE LOTADAS por plateia em adoração/i)
  })

  it('Ponto 3: Hierarquia de Ingredientes do Google Flow promove cena vocal com palco/instrumentos para singer_with_band anexando [banda] e [plano_geral_palco]', () => {
    const charPath = path.join(tmpDir, 'char.png')
    const singerLookPath = path.join(tmpDir, 'singer_look.png')
    const bandSheetPath = path.join(tmpDir, 'band_sheet.png')
    const bandLookPath = path.join(tmpDir, 'band_look.png')
    const stageMasterPath = path.join(tmpDir, 'stage_master.png')
    const micPath = path.join(tmpDir, 'mic.png')
    const scenPath = path.join(tmpDir, 'scen.png')
    for (const p of [charPath, singerLookPath, bandSheetPath, bandLookPath, stageMasterPath, micPath, scenPath]) {
      fs.writeFileSync(p, PNG_1X1)
    }

    const graph = buildDynamicProductionDependencyGraph({
      projectId: 'proj-h',
      runId: 'run-h',
      nodeSpecs: [
        {
          refId: 'perm-cantor',
          bracketTag: null,
          label: 'CharacterSheet Oficial Cantor',
          chainKind: 'singer_chain',
          nodeKind: 'permanent_singer_identity',
          roleCategory: 'permanent_identity',
          entityKey: 'person:singer',
          upstreamRefIds: [],
          permanentFile: { localPath: charPath, sha256: 'sha-char', fileSize: PNG_1X1.length, mimeType: 'image/png' },
        },
        {
          refId: 'perm-banda-sheet',
          bracketTag: null,
          label: 'BandSheet Oficial',
          chainKind: 'band_chain',
          nodeKind: 'permanent_band_identity',
          roleCategory: 'permanent_band_sheet',
          entityKey: 'band:official',
          upstreamRefIds: [],
          permanentFile: { localPath: bandSheetPath, sha256: 'sha-band', fileSize: PNG_1X1.length, mimeType: 'image/png' },
        },
        {
          refId: 'ref-01-cantor',
          bracketTag: '[cantor]',
          label: 'Daniel Look',
          chainKind: 'singer_chain',
          nodeKind: 'singer_wardrobe',
          roleCategory: 'singer_look',
          entityKey: 'person:singer',
          upstreamRefIds: ['perm-cantor'],
        },
        {
          refId: 'ref-03-banda',
          bracketTag: '[banda]',
          label: 'Banda Look',
          chainKind: 'band_chain',
          nodeKind: 'band_ensemble',
          roleCategory: 'band_ensemble',
          entityKey: 'band:official',
          upstreamRefIds: ['perm-banda-sheet'],
        },
        {
          refId: 'ref-microfone',
          bracketTag: '[microfone]',
          label: 'Microfone Show',
          chainKind: 'scenario_object_chain',
          nodeKind: 'vehicle_or_prop',
          roleCategory: 'microphone',
          entityKey: 'prop:mic',
          upstreamRefIds: [],
        },
        {
          refId: 'ref-cenario-principal',
          bracketTag: '[cenario_principal]',
          label: 'Palco Estádio',
          chainKind: 'architecture_chain',
          nodeKind: 'primary_architecture',
          roleCategory: 'scenario_primary',
          entityKey: 'arch:main',
          upstreamRefIds: [],
        },
        {
          refId: 'ref-plano-geral-palco',
          bracketTag: '[plano_geral_palco]',
          label: 'Plano Geral Palco',
          chainKind: 'stage_composition_chain',
          nodeKind: 'stage_master_composition',
          roleCategory: 'stage_master',
          entityKey: 'stage:master',
          upstreamRefIds: ['ref-01-cantor', 'ref-03-banda', 'ref-cenario-principal', 'ref-microfone'],
        },
      ],
    })
    graph.nodes['ref-01-cantor']!.status = 'approved'
    graph.nodes['ref-01-cantor']!.currentLocalPath = singerLookPath
    graph.nodes['ref-03-banda']!.status = 'approved'
    graph.nodes['ref-03-banda']!.currentLocalPath = bandLookPath
    graph.nodes['ref-plano-geral-palco']!.status = 'approved'
    graph.nodes['ref-plano-geral-palco']!.currentLocalPath = stageMasterPath
    graph.nodes['ref-microfone']!.status = 'approved'
    graph.nodes['ref-microfone']!.currentLocalPath = micPath
    graph.nodes['ref-cenario-principal']!.status = 'approved'
    graph.nodes['ref-cenario-principal']!.currentLocalPath = scenPath

    const selection = selectFlowIngredientsWithHierarchy({
      targetKind: 'scene_frame',
      targetRefId: 'scene-V01',
      sceneCategory: 'VOCAL_PERFORMANCE',
      participants: ['Daniel de Jesus'],
      promptText: 'Medium Shot of [cantor] singing at [microfone] on stage with drum kit and grand piano behind him.',
      rawUpstreamSources: [
        {
          sourceRefId: 'ref-01-cantor',
          sourceNodeKind: 'singer_wardrobe',
          localPath: singerLookPath,
          sha256: 'sha-s1',
          version: 1,
          uploadRightsConsented: true,
        },
        {
          sourceRefId: 'ref-plano-geral-palco',
          sourceNodeKind: 'stage_master_composition',
          localPath: stageMasterPath,
          sha256: 'sha-sm',
          version: 1,
          uploadRightsConsented: true,
        },
        {
          sourceRefId: 'ref-microfone',
          sourceNodeKind: 'vehicle_or_prop',
          localPath: micPath,
          sha256: 'sha-mic',
          version: 1,
          uploadRightsConsented: true,
        },
      ],
      graph,
      artistProfile: {
        id: 'ap-1',
        ownerUserId: owner,
        channelId: 'ch-1',
        stageName: 'Daniel de Jesus',
        formationType: 'band',
        permanentCharacterSheetPath: charPath,
        permanentBandSheetPath: bandSheetPath,
        basePhotoPaths: [],
        extractedFaceCropPath: null,
        physicalDescription: null,
        distinctiveMarks: null,
        tattoos: [],
        bandMembers: [
          {
            id: 'm1',
            name: 'Mateus Rocha',
            musicalRole: 'Baterista',
            instrument: 'Bateria',
            basePhotoPaths: [],
            extractedFaceCropPath: bandSheetPath,
          },
        ],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    })

    expect(selection.resolvedSceneCategory).toBe('singer_with_band')
    expect(selection.mandatoryAudit?.passed).toBe(true)
    const aliases = selection.selected.map((s) => s.alias)
    expect(aliases).toContain('[cantor]')
    expect(aliases).toContain('[banda]')
    expect(aliases).toContain('[plano_geral_palco]')
  })

  it('Pontos 1, 2, 3 e 4 integrados no StoryboardService: garante cenas da banda, reescreve B-roll de palco/estádio vazio para plateia real + iluminação gospel e injeta banda ativa atrás do cantor', async () => {
    const channel = channelRepository.create({
      name: 'Daniel de Jesus Storyboard',
      description: 'Teste integrado Etapa 5',
      channelType: 'music',
    })
    const charPath = path.join(tmpDir, 'char_sb.png')
    const bandPath = path.join(tmpDir, 'band_sb.png')
    const scenPath = path.join(tmpDir, 'scen_sb.png')
    const crowdPath = path.join(tmpDir, 'crowd_sb.png')
    for (const p of [charPath, bandPath, scenPath, crowdPath]) {
      fs.writeFileSync(p, PNG_1X1)
    }

    const artistProfile = aiStudioRepository.upsertArtistProfile({
      ownerUserId: owner,
      channelId: channel.id,
      stageName: 'Daniel de Jesus',
      formationType: 'band',
      permanentCharacterSheetPath: charPath,
      permanentBandSheetPath: bandPath,
      bandMembers: [
        {
          id: 'm-drums',
          name: 'Mateus Rocha',
          musicalRole: 'Baterista',
          instrument: 'Bateria acústica',
          officialInstrument: 'Bateria acústica',
          extractedFaceCropPath: bandPath,
          basePhotoPaths: [],
        },
        {
          id: 'm-keys',
          name: 'Samuel Costa',
          musicalRole: 'Pianista',
          instrument: 'Piano de cauda e Órgão Hammond',
          officialInstrument: 'Piano de cauda e Órgão Hammond',
          extractedFaceCropPath: bandPath,
          basePhotoPaths: [],
        },
      ],
    })

    const proj = projectRepository.create({
      name: 'O Céu Já Cantava',
      description: 'Show gospel em estádio',
      projectType: 'music',
      channelId: channel.id,
      projectFolderPath: path.join(tmpDir, 'proj_sb'),
    })
    const wavPath = path.join(tmpDir, 'ceu_cantava.wav')
    writeValidWav(wavPath, 36)
    const track = await musicRepository.importFromFile(wavPath, proj.id, channel.id)
    musicRepository.update(track.id, {
      cuts: [
        { id: 'c1', index: 1, start: 0, end: 6, duration: 6, label: 'Intro Instrumental', kind: 'banda' },
        { id: 'c2', index: 2, start: 6, end: 12, duration: 6, label: 'Verso 1', kind: 'vocal' },
        { id: 'c3', index: 3, start: 12, end: 18, duration: 6, label: 'Verso 2', kind: 'vocal' },
        { id: 'c4', index: 4, start: 18, end: 24, duration: 6, label: 'Virada Instrumental', kind: 'banda' },
        { id: 'c5', index: 5, start: 24, end: 30, duration: 6, label: 'Refrão', kind: 'vocal' },
        { id: 'c6', index: 6, start: 30, end: 36, duration: 6, label: 'Final', kind: 'vocal' },
      ],
    })
    const updatedTrack = musicRepository.saveCaptions(
      track.id,
      [
        { start: 6.2, end: 11.6, text: 'Aqui estou Senhor diante do altar' },
        { start: 12.2, end: 17.6, text: 'Tua glória enche este lugar' },
        { start: 24.2, end: 29.6, text: 'O céu já cantava santo' },
        { start: 30.2, end: 35.5, text: 'Para sempre adorarei' },
      ],
      'pt-BR',
    )!

    const run = aiStudioRepository.createRun({
      ownerUserId: owner,
      projectId: proj.id,
      channelId: channel.id,
      trackId: updatedTrack.id,
      sunoStyle: 'Live stadium gospel worship with full band',
      requestedFormat: 'live_show',
      aspectRatio: '16:9',
      language: 'pt-BR',
      requestedComfyScenePercent: 67,
      requestedBrollScenePercent: 33,
    })

    const concept = aiStudioRepository.saveConceptProposal({
      ownerUserId: owner,
      runId: run.id,
      projectId: proj.id,
      slotIndex: 1,
      title: 'Estádio em Adoração',
      artisticConcept: 'Show gospel ao vivo em estádio lotado.',
      format: 'live_show',
      musicalJustification: 'Show ao vivo com banda.',
      summaryScript: 'Performance ao vivo de Daniel e banda diante da multidão.',
      locations: ['Estádio Gospel'],
      wardrobeLooks: ['Jaqueta escura'],
      bandAndMicSetup: 'Banda completa + microfone dinâmico',
      cinematographyLanguage: '35mm live concert',
      artistMovementDirection: 'Centro do palco',
      editingStrategy: 'Vocal + Banda + Plateia',
      researchReferences: [],
      estimatedResources: { vocalScenes: 3, brollScenes: 2, estimatedFlowCredits: null, estimatedGpuMinutes: null },
    })

    const graph = buildDynamicProductionDependencyGraph({
      projectId: proj.id,
      runId: run.id,
      nodeSpecs: [
        {
          refId: 'perm-cantor',
          bracketTag: null,
          label: 'CharacterSheet Oficial Cantor',
          chainKind: 'singer_chain',
          nodeKind: 'permanent_singer_identity',
          roleCategory: 'permanent_identity',
          entityKey: 'person:singer',
          upstreamRefIds: [],
          permanentFile: { localPath: charPath, sha256: 'sha-c', fileSize: PNG_1X1.length, mimeType: 'image/png' },
        },
        {
          refId: 'perm-banda-sheet',
          bracketTag: null,
          label: 'BandSheet Oficial',
          chainKind: 'band_chain',
          nodeKind: 'permanent_band_identity',
          roleCategory: 'permanent_band_sheet',
          entityKey: 'band:official',
          upstreamRefIds: [],
          permanentFile: { localPath: bandPath, sha256: 'sha-b', fileSize: PNG_1X1.length, mimeType: 'image/png' },
        },
        {
          refId: 'ref-01-cantor',
          bracketTag: '[cantor]',
          label: 'Daniel Look',
          chainKind: 'singer_chain',
          nodeKind: 'singer_wardrobe',
          roleCategory: 'singer_look',
          entityKey: 'person:singer',
          upstreamRefIds: ['perm-cantor'],
        },
        {
          refId: 'ref-03-banda',
          bracketTag: '[banda]',
          label: 'Banda Look',
          chainKind: 'band_chain',
          nodeKind: 'band_ensemble',
          roleCategory: 'band_ensemble',
          entityKey: 'band:official',
          upstreamRefIds: ['perm-banda-sheet'],
        },
        {
          refId: 'ref-microfone',
          bracketTag: '[microfone]',
          label: 'Microfone Show',
          chainKind: 'scenario_object_chain',
          nodeKind: 'vehicle_or_prop',
          roleCategory: 'microphone',
          entityKey: 'prop:mic',
          upstreamRefIds: [],
        },
        {
          refId: 'ref-cenario-principal',
          bracketTag: '[cenario_principal]',
          label: 'Estádio Show Gospel',
          chainKind: 'architecture_chain',
          nodeKind: 'primary_architecture',
          roleCategory: 'scenario_primary',
          entityKey: 'arch:main',
          upstreamRefIds: [],
        },
        {
          refId: 'ref-cenario-persp-1',
          bracketTag: '[cenario_persp_1]',
          label: 'Perspectiva 1',
          chainKind: 'architecture_chain',
          nodeKind: 'complementary_architecture',
          roleCategory: 'scenario_perspective',
          entityKey: 'arch:main',
          upstreamRefIds: ['ref-cenario-principal'],
        },
        {
          refId: 'ref-plano-geral-palco',
          bracketTag: '[plano_geral_palco]',
          label: 'Plano Geral Palco',
          chainKind: 'stage_composition_chain',
          nodeKind: 'stage_master_composition',
          roleCategory: 'stage_master',
          entityKey: 'stage:master',
          upstreamRefIds: ['ref-01-cantor', 'ref-03-banda', 'ref-cenario-principal', 'ref-microfone'],
        },
        {
          refId: 'ref-comp-1-plateia_show_gospel_ao_vivo',
          bracketTag: '[plateia_show_gospel_ao_vivo]',
          label: 'Plateia Real do Show Gospel em Adoração & Iluminação de Arena',
          chainKind: 'architecture_chain',
          nodeKind: 'primary_architecture',
          roleCategory: 'complementary_ref',
          entityKey: 'arch:crowd',
          upstreamRefIds: [],
        },
      ],
    })
    for (const node of Object.values(graph.nodes)) {
      if (node.status !== 'permanent_registered') {
        node.status = 'approved'
        node.currentLocalPath = node.refId.includes('plateia') ? crowdPath : scenPath
      }
    }

    const bible: VisualBibleDocument = {
      id: 'vb-sb',
      runId: run.id,
      projectId: proj.id,
      version: 1,
      visualConceptSummary: 'Show gospel ao vivo em estádio lotado.',
      geographyAndFloorPlan: 'Palco circular central no gramado com arquibancadas lotadas de adoradores.',
      materialsAndPalette: ['preto fosco', 'âmbar quente'],
      lightingDirection: 'Holofotes de palco e refletores de estádio sobre a plateia.',
      plausibleOpticsAndFramings: ['50mm vocal', '35mm banda e plateia'],
      wardrobeByRole: { cantor: 'Jaqueta preta', baterista: 'Camisa preta' },
      microphoneSpec: 'Microfone dinâmico preto',
      instrumentsAndLineupNote: 'Banda oficial ativa no palco.',
      stagePositionsRule: 'Cantor à frente; bateria e piano atrás no palco.',
      cameraRules: ['Medium Shot vocal'],
      continuityRules: ['Banda sempre ativa no palco e estádio cheio'],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    }

    // Mock hostil: o LLM tenta (1) zerar INSTRUMENTAL_PERFORMANCE, (2) gerar B-roll de "Empty stadium stage and turf with grand piano and drum kit",
    // e (3) gerar cena vocal mencionando instrumentos no fundo sem a banda!
    const hostileAgy = {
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
        if (opts.schemaFile.includes('storyboard-architecture')) {
          const segNums = [...opts.prompt.matchAll(/\[Seg #(\d+)\]/g)].map((m) => Number(m[1]))
          return {
            editingStrategySummary: 'Montagem ao vivo no estádio.',
            scenes: segNums.map((segNum) => ({
              segmentIndex: segNum,
              // Tenta ignorar a banda colocando apenas NARRATIVE_BROLL nos trechos 1 e 4 e VOCAL_PERFORMANCE nos demais!
              category: segNum === 1 || segNum === 4 ? 'NARRATIVE_BROLL' : 'VOCAL_PERFORMANCE',
              musicalSection: `Trecho ${segNum}`,
              emotionalIntensity: segNum >= 5 ? 'peak' : 'building',
              participants: segNum === 1 || segNum === 4 ? [] : ['Daniel de Jesus'],
              instruments: [],
              referenceIds: ['ref-cenario-principal'],
              spatialPosition: 'Centro do palco circular do estádio',
              framing: segNum === 1 || segNum === 4 ? 'Wide Shot do palco' : 'Medium Shot (cintura para cima)',
              cameraAngle: segNum % 2 === 0 ? 'Frontal sutil (0°)' : '3/4 esquerda (+25°)',
              focalLength: segNum % 2 === 0 ? '50mm prime f/2.0' : '85mm prime f/1.8',
              cameraMotion: 'Dolly suave estável',
              bodyMotion: 'Movimento natural',
              emotionalExpression: 'Adoração sincera',
              lighting: 'Holofotes quentes de palco',
              editorialJustification: `Cena ${segNum} sincronizada.`,
            })),
          }
        }
        const sceneIds = [...opts.prompt.matchAll(/sceneId="([^"]+)"/g)].map((m) => m[1]!)
        return {
          prompts: sceneIds.map((sceneId) => {
            if (sceneId.startsWith('B')) {
              return {
                sceneId,
                // Exatamente o erro denunciado nas imagens do usuário!
                flowPrompt:
                  'Photorealistic 35mm wide shot of [cenario_principal], empty stadium stage and turf with grand piano, Hammond organ and drum kit on an unoccupied circular stage under grey sky, empty bleachers.',
                ltxPrompt: '',
                veoPrompt:
                  'Slow pan across the empty stadium stage and unoccupied drum kit and grand piano with empty bleachers.',
                qcCriteria: ['Cenário de estádio'],
              }
            }
            if (sceneId.startsWith('I')) {
              return {
                sceneId,
                flowPrompt:
                  'Photorealistic 35mm Medium Shot of [banda] playing the vintage drum kit and grand piano with energetic hands on the circular stage.',
                ltxPrompt:
                  'Medium Shot on the stadium stage as the drummer strikes the snare and cymbals with crisp wrist motion while the pianist plays chords on the grand piano with closed mouth under warm stage spotlights.',
                veoPrompt: '',
                qcCriteria: ['Banda tocando instrumentos oficiais'],
              }
            }
            return {
              sceneId,
              // Vocal mencionando bateria/piano no palco sem citar a banda tocando!
              flowPrompt:
                'Photorealistic 35mm Medium Shot of [cantor] singing into [microfone] on the circular stage with the drum kit and grand piano behind him on an empty stage.',
              ltxPrompt:
                'Medium Shot of Daniel de Jesus singing expressively with clear mouth articulation behind the black dynamic microphone on the circular stage under warm 3200K spotlights, stable 50mm lens.',
              veoPrompt: '',
              qcCriteria: ['Cantor com rosto visível'],
            }
          }),
        }
      },
    } as unknown as AntigravityService

    const sbService = new AiStudioStoryboardService(hostileAgy)
    const sbResult = await sbService.generateCompleteStoryboard({
      ownerUserId: owner,
      projectId: proj.id,
      projectName: proj.name,
      projectFolderPath: proj.projectFolderPath ?? null,
      run,
      track: updatedTrack,
      approvedConcept: concept,
      visualBible: bible,
      artistProfile,
      dependencyGraph: graph,
    })

    // 1. A banda NUNCA foi zerada: existem cenas INSTRUMENTAL_PERFORMANCE!
    const instrScenes = sbResult.scenes.filter((s) => s.category === 'INSTRUMENTAL_PERFORMANCE')
    const brollScenes = sbResult.scenes.filter((s) => s.category === 'NARRATIVE_BROLL')
    const vocalScenes = sbResult.scenes.filter((s) => s.category === 'VOCAL_PERFORMANCE')
    expect(instrScenes.length).toBeGreaterThanOrEqual(1)
    expect(brollScenes.length).toBeGreaterThanOrEqual(1)
    expect(vocalScenes.length).toBeGreaterThanOrEqual(1)

    // 2. Nenhum B-roll tem palco vazio, bateria/piano parados ou estádio vazio — todos foram convertidos para plateia real adorando + iluminação de show gospel!
    for (const b of brollScenes) {
      expect(b.flowPrompt).not.toMatch(/empty\s+stadium|empty\s+stage|unoccupied|drum\s*kit|grand\s+piano|hammond/i)
      expect(b.flowPrompt).toMatch(/worship|audience|congregation|crowd/i)
      expect(b.flowPrompt).toMatch(/spotlights?|reflectors?|concert/i)
      expect(b.flowPrompt).toContain('[plateia_show_gospel_ao_vivo]')
      // E continua sendo B-roll válido (sem cantor cantando e sem banda tocando)!
      const perfCheck = detectPerformanceContentInBroll(b, {
        singerName: 'Daniel de Jesus',
        bandMemberNames: ['Mateus Rocha', 'Samuel Costa'],
      })
      expect(perfCheck.misclassifiedAs).toBe('none')
      const violation = detectEmptyStageOrLiveShowBrollViolation({
        category: 'NARRATIVE_BROLL',
        flowPrompt: b.flowPrompt,
        veoPrompt: b.veoPrompt,
        framing: b.framing,
        bodyMotion: b.bodyMotion,
        referenceIds: b.referenceIds,
        hasBandMembers: true,
        isLiveShow: true,
      })
      expect(violation.violated).toBe(false)
    }

    // 3. Todas as cenas vocais com profundidade de palco trazem [banda] / [plano_geral_palco] e exigem os músicos ativos atrás do cantor!
    for (const v of vocalScenes) {
      expect(v.referenceIds).toEqual(expect.arrayContaining(['ref-03-banda', 'ref-plano-geral-palco']))
      expect(v.flowPrompt).toMatch(/\[banda\]|\[plano_geral_palco\]/)
      expect(v.flowPrompt).toContain('ON the actual approved performance stage')
      expect(v.flowPrompt).toMatch(/band musicians.*actively playing/i)
      expect(v.flowPrompt).not.toMatch(/empty\s+stage/i)
    }

    // 4. Validação determinística completa sem nenhum erro de palco vazio, falta de banda ou estádio deserto!
    const finalValidation = validateStoryboardPlan({
      scenes: sbResult.scenes,
      masterDurationSec: 36,
      format: 'live_show',
      validReferenceIds: new Set(Object.keys(graph.nodes)),
      singerName: 'Daniel de Jesus',
      bandMemberNames: ['Mateus Rocha', 'Samuel Costa'],
      hasBandMembers: true,
      isLiveShow: true,
    })
    const stageOrBandErrors = finalValidation.issues.filter((i) =>
      [
        'BAND_MISSING_INSTRUMENTAL_SCENES',
        'EMPTY_STAGE_OR_UNMANNED_INSTRUMENTS',
        'VOCAL_STAGE_MISSING_BAND',
        'LIVE_SHOW_EMPTY_STADIUM_OR_MISSING_CROWD',
      ].includes(i.code),
    )
    expect(stageOrBandErrors).toEqual([])
  })

  it('Ponto 5: Trava dura no QC Visual (AntigravityReferenceVisualQcService) reprova automaticamente palco vazio, instrumentos sem músicos, vocal sem banda no fundo e estádio vazio — mesmo se o LLM disser approved com nota 96', async () => {
    const framePath = path.join(tmpDir, 'frame_empty_stadium.png')
    const scenRefPath = path.join(tmpDir, 'ref_scen.png')
    fs.writeFileSync(framePath, PNG_1X1)
    fs.writeFileSync(scenRefPath, PNG_1X1)

    // Caso A: teste unitário direto da porta determinística nas 3 violações
    const gateUnmanned = evaluateBandAndLiveShowFrameGate({
      rawStageIntegrity: {
        unmannedInstrumentsOrEmptyStageDetected: true,
        missingBandInStageVocalBackground: false,
        emptyStadiumOrMissingLiveAudienceDetected: false,
        evidenceNotes: 'Piano de cauda, órgão Hammond e bateria aparecem sozinhos no palco sem músicos.',
      },
      promptUsed: 'Wide shot of stage.',
      sceneCategory: 'broll',
      artistHasBand: true,
      isLiveShowScene: false,
    })
    expect(gateUnmanned.passed).toBe(false)
    expect(gateUnmanned.unmannedInstrumentsOrEmptyStageDetected).toBe(true)
    expect(gateUnmanned.recommendedPromptFix).toMatch(/away from the performance area/i)

    const gateVocalMissingBand = evaluateBandAndLiveShowFrameGate({
      rawStageIntegrity: {
        unmannedInstrumentsOrEmptyStageDetected: false,
        missingBandInStageVocalBackground: true,
        emptyStadiumOrMissingLiveAudienceDetected: false,
        evidenceNotes: 'Bateria e piano aparecem atrás do cantor sem nenhum músico tocando.',
      },
      promptUsed: 'Medium Shot of [cantor] singing at [microfone] on stage.',
      sceneCategory: 'singer_with_band',
      artistHasBand: true,
      isLiveShowScene: true,
    })
    expect(gateVocalMissingBand.passed).toBe(false)
    expect(gateVocalMissingBand.missingBandInStageVocalBackground).toBe(true)
    expect(gateVocalMissingBand.recommendedPromptFix).toMatch(/band musicians.*actively playing/i)

    // Caso B: integração completa em AntigravityReferenceVisualQcService.evaluateSceneFrameImage onde o LLM tenta aprovar (decision='approved', score=96),
    // mas sinaliza estádio vazio + instrumentos sem músicos!
    let simulateOffStage = false
    let simulateUncertain = false
    const lenientAgy = {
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
      async runAiStudioStructuredStep() {
        return {
          decision: 'approved',
          overallScore: 96,
          artistDecharacterized: false,
          summary: 'Imagem tecnicamente nítida do palco no estádio.',
          rejectionReasons: [],
          checkedCriteria: [
            { category: 'facial_identity_hair_beard', applicable: false, passed: true, notes: 'B-roll' },
            { category: 'tattoos_and_anatomy', applicable: false, passed: true, notes: 'B-roll' },
            { category: 'wardrobe_continuity', applicable: false, passed: true, notes: 'B-roll' },
            { category: 'scenario_and_perspective', applicable: true, passed: true, notes: 'Estádio nítido' },
            { category: 'microphone_and_instruments', applicable: true, passed: true, notes: 'Piano e bateria visíveis' },
            { category: 'positioning_and_framing', applicable: true, passed: true, notes: 'Enquadramento amplo' },
            { category: 'artifacts_and_unwanted_characters', applicable: true, passed: true, notes: 'Limpo' },
          ],
          stagePlacement: { status: simulateUncertain ? 'uncertain' : simulateOffStage ? 'off_stage' : 'no_performers_visible', evidenceNotes: 'Artista em nível da plateia diante do tablado elevado.' },
          stageAndConcertIntegrity: {
            unmannedInstrumentsOrEmptyStageDetected: !simulateOffStage && !simulateUncertain,
            missingBandInStageVocalBackground: false,
            emptyStadiumOrMissingLiveAudienceDetected: !simulateOffStage && !simulateUncertain,
            evidenceNotes: simulateOffStage || simulateUncertain ? 'Plateia e banda presentes.' : 'Palco circular com bateria e piano sem músicos e arquibancadas do estádio completamente vazias.',
          },
        }
      },
    } as unknown as AntigravityService

    const qcService = new AntigravityReferenceVisualQcService(lenientAgy)
    const qcInput: Parameters<typeof qcService.evaluateSceneFrameImage>[0] = {
      projectRootDir: path.join(tmpDir, 'proj_qc'),
      runId: 'run-qc-band-stadium',
      sceneId: 'B01',
      sceneNumber: 1,
      sceneCategory: 'broll',
      version: 1,
      generatedImagePath: framePath,
      generatedSha256: 'abc123sha',
      promptUsed: 'Wide shot of the live gospel stadium concert with stage visible.',
      referenceIngredients: [
        {
          refId: 'ref-comp-plateia',
          alias: '[plateia_show_gospel_ao_vivo]',
          label: 'Plateia Show Gospel',
          fileName: 'ref_scen.png',
          localPath: scenRefPath,
          ingredientType: 'complementary_object',
          origin: 'generated_approved',
          hierarchyPriority: 1,
          mandatoryOfficialIdentity: false,
          expectedSha256: null,
          version: 1,
          selectionReason: 'Plateia real show gospel',
        },
      ],
      visualBible: {
        id: 'vb-1',
        runId: 'run-qc-band-stadium',
        projectId: 'proj-1',
        version: 1,
        visualConceptSummary: 'Show gospel ao vivo em estádio lotado.',
        geographyAndFloorPlan: 'Estádio de futebol com palco central e arquibancadas cheias.',
        materialsAndPalette: ['preto fosco'],
        lightingDirection: 'Holofotes quentes de show gospel.',
        plausibleOpticsAndFramings: ['35mm'],
        wardrobeByRole: {},
        microphoneSpec: null,
        instrumentsAndLineupNote: 'Banda oficial completa.',
        stagePositionsRule: 'Palco central.',
        cameraRules: [],
        continuityRules: [],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      artistProfile: {
        id: 'ap-qc',
        ownerUserId: owner,
        channelId: 'ch-qc',
        stageName: 'Daniel de Jesus',
        formationType: 'band',
        permanentCharacterSheetPath: scenRefPath,
        permanentBandSheetPath: scenRefPath,
        basePhotoPaths: [],
        extractedFaceCropPath: null,
        physicalDescription: null,
        distinctiveMarks: null,
        tattoos: [],
        bandMembers: [
          {
            id: 'bm-1',
            name: 'Mateus Rocha',
            musicalRole: 'Baterista',
            instrument: 'Bateria',
            basePhotoPaths: [],
            extractedFaceCropPath: scenRefPath,
          },
        ],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    }
    const qcRes = await qcService.evaluateSceneFrameImage(qcInput)

    expect(qcRes.report.decision).toBe('rejected')
    expect(qcRes.report.blocksLtx25).toBe(true)
    expect(qcRes.report.stageAndConcertIntegrityGate?.passed).toBe(false)
    expect(qcRes.report.stageAndConcertIntegrityGate?.unmannedInstrumentsOrEmptyStageDetected).toBe(true)
    expect(qcRes.report.stageAndConcertIntegrityGate?.emptyStadiumOrMissingLiveAudienceDetected).toBe(true)
    expect(qcRes.report.rejectionReasons.join(' ')).toMatch(/Palco vazio ou instrumentos musicais parados/i)
    expect(qcRes.report.rejectionReasons.join(' ')).toMatch(/arquibancadas vazias ou carece de plateia real/i)
    expect(qcRes.correctedPrompt).toBeTruthy()
    expect(qcRes.correctedPrompt).toMatch(/worshipping with raised hands/i)
    expect(isLiveShowConcertContext({ format: 'live_show' })).toBe(true)

    simulateOffStage = true
    const offStageQc = await qcService.evaluateSceneFrameImage(qcInput)
    expect(offStageQc.report.qcState).toBe('rejected')
    expect(offStageQc.report.blocksLtx25).toBe(true)
    expect(offStageQc.report.checkedCriteria).toContainEqual(expect.objectContaining({ category: 'positioning_and_framing', applicable: true, passed: false }))
    expect(offStageQc.report.rejectionReasons.join(' ')).toContain('fora do piso do palco')
    expect(offStageQc.correctedPrompt).toContain('Atlas conditional stage continuity')

    simulateUncertain = true
    const uncertainQc = await qcService.evaluateSceneFrameImage(qcInput)
    expect(uncertainQc.report.qcState).toBe('inconclusive')
    expect(uncertainQc.correctedPrompt).toBeNull()
  })
})
