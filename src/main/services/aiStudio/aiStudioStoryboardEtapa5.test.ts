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
  getDatabasePath: () => path.join(tempRoot || os.tmpdir(), 'atlas-test-etapa5.db'),
}))

import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { channelRepository } from '../../repositories/channelRepository'
import { projectRepository } from '../../repositories/projectRepository'
import { musicRepository } from '../../repositories/musicRepository'
import type { AntigravityService } from '../antigravity/AntigravityService'
import {
  AiStudioStoryboardService,
  buildMusicalTimelineBackbone,
  type StoryboardGenerator,
} from './AiStudioStoryboardService'
import { AiStudioProductionOrchestrator } from './AiStudioProductionOrchestrator'
import { AtlasToolsExecutor } from './AtlasToolsExecutor'
import {
  computeStoryboardProductionEstimates,
  detectPerformanceContentInBroll,
  validateStoryboardPlan,
  type StoryboardSceneSpec,
} from '../../../shared/aiStudio/storyboardEngine'
import { computeRunGenerationCountersReconciliation } from '../../../shared/aiStudio/generationCountersReconciliation'
import type { FlowAccountCapabilitiesSnapshot } from '../../../shared/aiStudio/flowAccountCapabilities'
import type { MusicTrack } from '../../../shared/musicAnalysis'
import type { VisualDependencyGraphState } from '../../../shared/aiStudio/visualDependencyEngine'
import type { AiStudioApproval, AiStudioCostLedgerEntry } from '../../../shared/aiStudio/types'

const PNG_1X1 = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
  'hex',
)

function insertTestMusicTrack(opts: {
  id: string
  projectId: string
  channelId: string
  name: string
  filePath: string
  duration: number
  captions?: MusicTrack['captions']
  cuts?: MusicTrack['cuts']
}): MusicTrack {
  const now = new Date().toISOString()
  activeDb!
    .prepare(
      `INSERT INTO music_tracks
        (id, project_id, channel_id, name, original_path, preview_path, duration, cut_mode, cuts_json, captions_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      opts.id,
      opts.projectId,
      opts.channelId,
      opts.name,
      opts.filePath,
      opts.filePath,
      opts.duration,
      'automatico',
      JSON.stringify({ version: 2, cuts: opts.cuts ?? [], selectedId: null, appliedPreset: null }),
      JSON.stringify(opts.captions ?? []),
      now,
      now,
    )
  return musicRepository.get(opts.id)!
}

function buildAbbaPaiLikeTrack(projectId: string, ownerUserId: string, filePath: string): MusicTrack {
  return {
    id: 'track-abba-test',
    projectId,
    ownerUserId,
    name: 'Abba, Pai.wav',
    filePath,
    fileSize: 1024,
    duration: 288.8,
    sampleRate: 44100,
    channels: 2,
    waveform: [0.2, 0.4, 0.7, 0.5],
    captions: [
      { start: 14.68, end: 21.8, text: 'Na chuva mansa que cai no telhado' },
      { start: 22.1, end: 29.4, text: 'Eu encontro abrigo em Ti, meu Pai' },
      { start: 30.0, end: 37.8, text: 'Abba, Pai, eu pertenço a Ti' },
      { start: 64.0, end: 72.5, text: 'Abba, Pai, Tua voz acalma o mar' },
      { start: 120.0, end: 129.0, text: 'Mesmo no silêncio eu ouço o Teu chamar' },
      { start: 185.0, end: 194.5, text: 'Abba, Pai, meu abrigo de madeira e paz' },
      { start: 248.0, end: 257.2, text: 'Contigo o meu coração descansa em paz' },
      { start: 268.0, end: 277.5, text: 'Abba, Pai, pra sempre em Ti eu ficarei' },
    ],
    cuts: [
      { id: 'c1', start: 0, end: 14.68, label: 'Introdução instrumental', source: 'auto', kind: 'banda' },
      { id: 'c2', start: 14.68, end: 22.0, label: 'Verso 1A canto', source: 'auto', kind: 'canto' },
      { id: 'c3', start: 22.0, end: 29.8, label: 'Verso 1B canto', source: 'auto', kind: 'canto' },
      { id: 'c4', start: 29.8, end: 38.2, label: 'Refrão 1 canto', source: 'auto', kind: 'canto' },
      { id: 'c5', start: 38.2, end: 64.0, label: 'Interlúdio instrumental', source: 'auto', kind: 'banda' },
      { id: 'c6', start: 64.0, end: 73.0, label: 'Refrão 2 canto', source: 'auto', kind: 'canto' },
      { id: 'c7', start: 73.0, end: 120.0, label: 'Ponte instrumental', source: 'auto', kind: 'banda' },
      { id: 'c8', start: 120.0, end: 129.5, label: 'Ponte canto', source: 'auto', kind: 'canto' },
      { id: 'c9', start: 129.5, end: 185.0, label: 'Solo instrumental banda', source: 'auto', kind: 'banda' },
      { id: 'c10', start: 185.0, end: 195.0, label: 'Clímax canto', source: 'auto', kind: 'canto' },
      { id: 'c11', start: 195.0, end: 248.0, label: 'Respiração instrumental', source: 'auto', kind: 'banda' },
      { id: 'c12', start: 248.0, end: 258.0, label: 'Refrão final canto', source: 'auto', kind: 'canto' },
      { id: 'c13', start: 258.0, end: 268.0, label: 'Transição banda', source: 'auto', kind: 'banda' },
      { id: 'c14', start: 268.0, end: 278.0, label: 'Coda canto', source: 'auto', kind: 'canto' },
      { id: 'c15', start: 278.0, end: 288.8, label: 'Encerramento atmosférico', source: 'auto', kind: 'banda' },
    ],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  }
}

function makeFakeAntigravityForStoryboard(): AntigravityService {
  const vocalFramings = [
    { framing: 'Medium Close-Up (MCU)', angle: 'Eye-level 15° front-left', lens: '50mm f/2.0' },
    { framing: 'Close-Up (CU)', angle: 'Slight three-quarter front-right', lens: '85mm f/1.8' },
    { framing: 'Medium Shot (MS)', angle: 'Eye-level frontal axis', lens: '35mm f/2.2' },
  ]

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
      if (opts.schemaFile.includes('storyboard-architecture')) {
        const matches = [
          ...opts.prompt.matchAll(/\[Seg #(\d+)\] edit=([\d.]+)s->([\d.]+)s.*?sugestao=([A-Z_]+)/g),
        ]
        let vocalIdx = 0
        const scenes = matches.map((m, idx) => {
          const segmentIndex = Number(m[1])
          const suggested = m[4] as 'VOCAL_PERFORMANCE' | 'INSTRUMENTAL_PERFORMANCE' | 'NARRATIVE_BROLL'
          // Garante presença das 3 categorias distintas (Cantor, Banda, B-roll)
          const category =
            suggested === 'VOCAL_PERFORMANCE'
              ? 'VOCAL_PERFORMANCE'
              : idx % 3 === 0
                ? 'NARRATIVE_BROLL'
                : 'INSTRUMENTAL_PERFORMANCE'

          if (category === 'VOCAL_PERFORMANCE') {
            const vf = vocalFramings[vocalIdx % vocalFramings.length]!
            vocalIdx += 1
            return {
              segmentIndex,
              category,
              musicalSection: vocalIdx <= 2 ? 'Verso 1' : vocalIdx <= 4 ? 'Refrão' : 'Clímax Final',
              emotionalIntensity: vocalIdx >= 5 ? 'peak' : 'intimate',
              participants: ['Daniel de Jesus'],
              instruments: ['Microfone Condensador Vintage Escovado'],
              referenceIds: ['ref-singer-look', 'ref-mic-prop', 'ref-scenario-primary'],
              spatialPosition: 'Centro do tapete circular de lã crua diante da estante oeste de freijó',
              framing: vf.framing,
              cameraAngle: vf.angle,
              focalLength: vf.lens,
              cameraMotion: 'Slow gentle forward push-in stabilized on cinema dolly at 68 BPM',
              bodyMotion:
                'Daniel sings warmly into the vintage condenser microphone with natural chest breathing and subtle shoulder sway',
              emotionalExpression: 'Serene devotion, soft eye engagement transitioning to heartfelt praise',
              lighting:
                'Cool 5600K rain-diffused window key light from east glass balanced by warm 3000K brass library practicals',
              editorialJustification:
                'Anchors vocal phrase emotion with clear lipsync framing while varying optics from previous vocal take.',
              editorialTransitionNote: 'Cut on vocal breath inhalation to preserve phrasing cadence.',
            }
          }

          if (category === 'INSTRUMENTAL_PERFORMANCE') {
            return {
              segmentIndex,
              category,
              musicalSection: 'Interlúdio Instrumental',
              emotionalIntensity: 'building',
              participants: ['Caio Moreira', 'Lucas Ribeiro'],
              instruments: ['Violão acústico sunburst', 'Violão acústico preto'],
              referenceIds: ['ref-band-caio', 'ref-band-ensemble', 'ref-stage-master'],
              spatialPosition: 'Semicírculo acústico esquerdo e direito (10h e 2h) sobre tapete de lã crua',
              framing: 'Medium Shot (MS) two-shot over guitar fretboards',
              cameraAngle: '30° side-diagonal tracking across wooden slatted wall',
              focalLength: '50mm f/2.2',
              cameraMotion: 'Subtle horizontal lateral slide at 68 BPM keeping musicians locked in frame',
              bodyMotion:
                'Caio fingerpicks acoustic guitar strings rhythmically while Lucas strums soft arpeggios in unified tempo',
              emotionalExpression: 'Focused musical absorption with calm head nods following acoustic pulse',
              lighting: 'Warm 3000K tungsten brass lamps skimming freijó timber slats and polished spruce wood tops',
              editorialJustification:
                'Highlights authentic live band interplay using ComfyUI LTX-2.5 instrumental engine without Veo 3.',
              editorialTransitionNote: 'Cut on guitar downbeat before next vocal entrance.',
            }
          }

          return {
            segmentIndex,
            category: 'NARRATIVE_BROLL',
            musicalSection: 'Respiração Atmosférica',
            emotionalIntensity: 'reflective',
            participants: [],
            instruments: ['Piano vertical antigo (cenário)'],
            referenceIds: ['ref-scenario-primary', 'ref-scenario-rain-window'],
            spatialPosition: 'Vidraça leste chuvosa e cantoneira de livros do ateliê-biblioteca de madeira freijó',
            framing: 'Macro Close-Up (MCU) atmospheric insert',
            cameraAngle: 'Low-angle observational 20° upward toward raindrop trails on tall windowpane',
            focalLength: '85mm f/2.0',
            cameraMotion: 'Slow contemplative tilt down from rain-streaked glass to warm brass reading lamp',
            bodyMotion: 'Raindrops rolling slowly down glass panes while warm indoor dust motes drift gently',
            emotionalExpression: 'Quiet spiritual shelter and peaceful refuge amidst the storm outside',
            lighting: 'Cool 5600K twilight storm reflections through glass contrasted with cozy 2700K amber glow inside',
            editorialJustification:
              'Reinforces the visual metaphor of wooden shelter under gentle rain during musical breathing space.',
            editorialTransitionNote: 'Dissolve softly into next live musical phrasing.',
          }
        })

        return {
          editingStrategySummary:
            'Sessão cinematográfica orgânica em 68 BPM preservando o áudio master WAV integral, alternando planos vocais LipSync LTX-2.5, cutaways instrumentais LTX-2.5 da banda oficial e respiros atmosféricos Veo 3 no mesmo ateliê de madeira freijó sob chuva.',
          scenes,
        }
      }

      if (opts.schemaFile.includes('storyboard-prompts-batch')) {
        const sceneMatches = [
          ...opts.prompt.matchAll(/sceneId="([A-Z]\d+)" \(#\d+\) \| category=([A-Z_]+)/g),
        ]
        return {
          prompts: sceneMatches.map((m) => {
            const sceneId = m[1]!
            const cat = m[2]!
            if (cat === 'VOCAL_PERFORMANCE') {
              return {
                sceneId,
                flowPrompt:
                  'Photorealistic cinema still in the warm freijo slatted wood library studio during gentle rain, Medium Close-Up of Daniel de Jesus singing warmly near a brushed nickel vintage condenser microphone positioned below chin height, navy knit V-neck sweater over white tee revealing his black cross tattoo on the left side of his neck (never mirrored), 50mm f/2.0 anamorphic lens, 5600K cool rain window key from east balanced by 3000K brass practical lamps, shallow depth of field, natural skin texture.',
                ltxPrompt:
                  'Daniel de Jesus stands at center of the warm freijo wood library studio in Medium Close-Up, singing with heartfelt natural jaw and lip articulation synchronized to the vocal master track while breathing deeply through chest and shoulders, subtle head tilt toward the vintage condenser microphone below his chin, black cross tattoo preserved on the left side of his neck, calm eyes reflecting soft 5600K rain window light and warm 3000K amber brass lamps, slow stabilized cinema dolly push-in on 50mm f/2.0 lens with crisp facial stability and natural 24fps film grain.',
                veoPrompt: '',
                qcCriteria: [
                  'Preservar rosto fiel à CharacterSheet oficial do cantor Daniel de Jesus',
                  'Tatuagem de cruz preta intacta no lado esquerdo do pescoço sem espelhamento',
                  'Enquadramento limpo (MCU/CU/MS) com lábios desobstruídos para LipSync LTX-2.5',
                ],
              }
            }
            if (cat === 'INSTRUMENTAL_PERFORMANCE') {
              return {
                sceneId,
                flowPrompt:
                  'Photorealistic cinema still inside the freijo wood library shelter studio under rain, Medium Shot of registered band guitarists Caio Moreira in mist-blue linen shirt playing his sunburst acoustic guitar and Lucas Ribeiro in oat knit playing his black acoustic guitar seated on the circular wool rug, 50mm f/2.2 cinema lens, warm 3000K brass lamps skimming wood grain and cool 5600K rain glow through tall east window.',
                ltxPrompt:
                  'Inside the freijo wood library shelter studio, Caio Moreira fingerpicks steady acoustic arpeggios on his sunburst acoustic guitar with precise left-hand chord transitions and right-hand wrist motion while Lucas Ribeiro strums soft accompaniment on his black acoustic guitar in synchronized 68 BPM groove, calm focused expressions with silent closed lips (no singing), warm 3000K amber practical lighting across wooden slats, subtle steady lateral slider camera glide on 50mm lens preserving instruments and wardrobe continuity.',
                veoPrompt: '',
                qcCriteria: [
                  'Preservar identidades e figurinos aprovados de Caio Moreira e Lucas Ribeiro',
                  'Movimento realista das mãos nos violões oficiais sem distorção de dedos/braço',
                  'Motor exclusivo ComfyUI LTX-2.5 sem canto nem uso de Veo 3',
                ],
              }
            }
            return {
              sceneId,
              flowPrompt:
                'Photorealistic atmospheric cinema still inside the freijo slatted wood library shelter studio, close observational frame of silver raindrops sliding down tall dark-framed east glass panes beside shelves of vintage books and a glowing 2700K brushed brass table lamp, misty twilight garden outside at 5600K, 85mm f/2.0 shallow depth of field, warm wood grain bokeh.',
              ltxPrompt: '',
              veoPrompt:
                'Intimate cinematic B-roll inside the warm freijo wood library shelter studio: silver raindrops glide slowly down the tall east windowpane as soft dusk rain blurs outside, warm 2700K brass table lamp casts gentle amber reflections across wooden bookshelves and dust motes drift calmly in the quiet air, slow meditative downward tilt on 85mm f/2.0 cinema lens with natural 24fps motion and rich filmic contrast.',
              qcCriteria: [
                'Manter rigorosamente o mesmo ateliê-biblioteca de madeira freijó aprovado na Bíblia Visual',
                'Sem cantor cantando nem performance da banda (B-roll narrativo puro para Veo 3)',
                'Movimento suave e coerente com o andamento intimista de 68 BPM',
              ],
            }
          }),
        }
      }

      if (opts.schemaFile.includes('storyboard-closing-scene')) {
        return {
          flowPrompt:
            'Final closing still of the freijo wood library shelter at blue hour, the brass lamp left glowing beside an open book, rain easing on the tall east glass, calm empty lower third, photorealistic 35mm.',
          veoPrompt:
            'The freijo wood library shelter at blue hour: rain slowly easing on the east glass, the brass lamp glowing beside an open book, very slow steady push-in settling into stillness.',
          finalMessage: 'A luz que ficou acesa espera por você.',
          finalSubMessage: 'Obrigado por ouvir esta canção até o fim.',
          qcCriteria: ['Mesmo ateliê de madeira freijó', 'Sem pessoas cantando nem tocando', 'Terço inferior calmo para os créditos'],
        }
      }
      throw new Error(`Unexpected schemaFile in test mock: ${opts.schemaFile}`)
    },
  } as unknown as AntigravityService
}

describe('Etapa 5 — Storyboard Cinematográfico, Reconciliação de Contadores e Acionamento Automático', () => {
  beforeEach(async () => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-etapa5-'))
    activeDb = await createIsolatedTestDb()
  })

  afterEach(() => {
    activeDb = null
    if (tempRoot && fs.existsSync(tempRoot)) {
      fs.rmSync(tempRoot, { recursive: true, force: true })
    }
  })

  it('constrói espinha dorsal temporal 100% contínua [0, 288.8s] respeitando limites LTX-2.5 (<=12s) e Veo 3 (<=8s)', () => {
    const fakeAudio = path.join(tempRoot, 'abba.wav')
    fs.writeFileSync(fakeAudio, Buffer.alloc(64))
    const track = buildAbbaPaiLikeTrack('proj-1', 'user-1', fakeAudio)

    const backbone = buildMusicalTimelineBackbone({ track, masterDurationSec: 288.8 })
    expect(backbone.length).toBeGreaterThanOrEqual(24)
    expect(backbone[0]!.editStartSec).toBe(0)
    expect(backbone[backbone.length - 1]!.editEndSec).toBeCloseTo(288.8, 2)

    for (let i = 0; i < backbone.length; i += 1) {
      const seg = backbone[i]!
      expect(seg.editDurationSec).toBeGreaterThan(0.5)
      expect(seg.genStartSec).toBeLessThanOrEqual(seg.editStartSec + 0.001)
      expect(seg.genEndSec).toBeGreaterThanOrEqual(seg.editEndSec - 0.001)
      expect(seg.syncOffsetSec).toBeCloseTo(seg.editStartSec - seg.genStartSec, 2)
      if (seg.suggestedCategory === 'NARRATIVE_BROLL') {
        expect(seg.genDurationSec).toBeLessThanOrEqual(8.05)
      } else {
        expect(seg.genDurationSec).toBeLessThanOrEqual(12.05)
      }
      if (i > 0) {
        expect(Math.abs(seg.editStartSec - backbone[i - 1]!.editEndSec)).toBeLessThanOrEqual(0.01)
      }
    }
  })

  it('gera storyboard completo com 3 categorias independentes, todos os 21 campos, ordem cronológica, 0 lacunas, artefatos em disco e 0 créditos gastos', async () => {
    const ownerUserId = 'user-etapa5'
    const projectDir = path.join(tempRoot, 'proj-abba')
    fs.mkdirSync(projectDir, { recursive: true })
    const audioPath = path.join(projectDir, 'Abba_Pai.wav')
    fs.writeFileSync(audioPath, Buffer.alloc(128))
    const refImgPath = path.join(projectDir, 'ref.png')
    fs.writeFileSync(refImgPath, PNG_1X1)

    const channel = channelRepository.create({
      name: 'Daniel de Jesus Oficial',
      description: 'Canal oficial',
      channelType: 'music',
    })
    const project = projectRepository.create({
      name: 'Abba, Pai',
      description: 'Clipe oficial Etapa 5',
      projectType: 'music',
      channelId: channel.id,
      projectFolderPath: projectDir,
    })
    const fakeTrack = buildAbbaPaiLikeTrack(project.id, ownerUserId, audioPath)
    const persistedTrack = insertTestMusicTrack({
      id: 'track-abba-etapa5',
      projectId: project.id,
      channelId: channel.id,
      name: 'Abba, Pai.wav',
      filePath: audioPath,
      duration: 288.8,
      captions: fakeTrack.captions,
      cuts: fakeTrack.cuts,
    })

    const run = aiStudioRepository.createRun({
      ownerUserId,
      projectId: project.id,
      channelId: channel.id,
      trackId: persistedTrack.id,
      requestedFormat: 'hybrid',
      aspectRatio: '16:9',
      autonomyLevel: 'autonomous_bounded',
      imageModel: 'Nano Banana Pro',
      brollModel: 'Veo 3.1 - Fast (Lower Priority)',
    })

    const concept = aiStudioRepository.saveConceptProposal({
      ownerUserId,
      runId: run.id,
      projectId: project.id,
      slotIndex: 2,
      title: 'Abrigo de Madeira',
      format: 'hybrid',
      artisticConcept: 'Sessão intimista de câmara em ateliê-biblioteca de madeira freijó sob chuva mansa.',
      musicalJustification: '68 BPM favorece planos lentos e respiração contemplativa.',
      summaryScript: 'Sessão intimista de câmara em ateliê-biblioteca de madeira freijó sob chuva mansa.',
      brollStrategy: 'Inserts atmosféricos da chuva na vidraça leste e luminárias quentes de latão.',
      locations: ['Ateliê-Biblioteca Freijó 9m x 7.5m'],
      wardrobeLooks: ['Suéter tricô azul-ardósia com cruz no pescoço visível'],
      bandAndMicSetup: 'Violões acústicos oficiais + Microfone Condensador Vintage Escovado.',
      cinematographyLanguage: 'Dolly lenta e lentes 35/50/85mm.',
      artistMovementDirection: 'Postura serena.',
      editingStrategy: 'Cortes orgânicos preservando áudio master WAV.',
      researchReferences: [],
      estimatedResources: { vocalScenes: 12, brollScenes: 6, estimatedFlowCredits: 0, estimatedGpuMinutes: 18 },
    })
    aiStudioRepository.updateRunStatus(run.id, { approvedConceptId: concept.id })
    activeDb!.prepare("UPDATE ai_studio_concepts SET status = 'approved' WHERE id = ?").run(concept.id)

    const visualBible = aiStudioRepository.saveVisualBibleVersion({
      ownerUserId,
      projectId: project.id,
      runId: run.id,
      visualConceptSummary: 'Abrigo de Madeira — Sessão de Câmara sob a Chuva em ateliê-biblioteca de madeira freijó.',
      geographyAndFloorPlan: '9.0m x 7.5m com estante oeste e vidraça leste.',
      materialsAndPalette: ['madeira freijó', 'lã crua', 'latão'],
      lightingDirection: '5600K janela leste x 3000K luminárias internas.',
      plausibleOpticsAndFramings: ['50mm f/2.0 MCU', '85mm f/1.8 CU', '35mm f/2.2 MS'],
      wardrobeByRole: {
        singer: 'Suéter tricô azul-ardósia com decote V.',
        caio_moreira: 'Camisa linho azul-névoa.',
      },
      continuityRules: ['Tatuagem cruz preta no lado esquerdo do pescoço sem espelhar'],
      approvedBy: 'user',
    })

    const dependencyGraph: VisualDependencyGraphState = {
      version: 1,
      runId: run.id,
      nodes: {
        'ref-singer-look': {
          refId: 'ref-singer-look',
          label: 'Daniel de Jesus — Look Inédito',
          nodeKind: 'singer_look',
          dependsOn: [],
          status: 'approved',
          currentLocalPath: refImgPath,
          visuallyApprovedByHuman: true,
          lockedByHuman: true,
          staleUpstream: false,
          prompt: 'singer look',
          versions: [],
        },
        'ref-mic-prop': {
          refId: 'ref-mic-prop',
          label: 'Microfone Condensador Vintage Escovado',
          nodeKind: 'microphone',
          dependsOn: [],
          status: 'approved',
          currentLocalPath: refImgPath,
          visuallyApprovedByHuman: false,
          autoApprovedByVisualQc: true,
          lockedByHuman: false,
          staleUpstream: false,
          prompt: 'mic',
          versions: [],
        },
        'ref-band-caio': {
          refId: 'ref-band-caio',
          label: 'Caio Moreira — Look Inédito',
          nodeKind: 'band_member_look',
          dependsOn: [],
          status: 'approved',
          currentLocalPath: refImgPath,
          visuallyApprovedByHuman: false,
          autoApprovedByVisualQc: true,
          lockedByHuman: false,
          staleUpstream: false,
          prompt: 'caio',
          versions: [],
        },
        'ref-band-ensemble': {
          refId: 'ref-band-ensemble',
          label: 'Banda Completa — Abrigo de Madeira',
          nodeKind: 'band_ensemble',
          dependsOn: ['ref-band-caio'],
          status: 'approved',
          currentLocalPath: refImgPath,
          visuallyApprovedByHuman: false,
          autoApprovedByVisualQc: true,
          lockedByHuman: false,
          staleUpstream: false,
          prompt: 'band',
          versions: [],
        },
        'ref-scenario-primary': {
          refId: 'ref-scenario-primary',
          label: 'Ateliê-Biblioteca Freijó — Principal',
          nodeKind: 'scenario_primary',
          dependsOn: [],
          status: 'approved',
          currentLocalPath: refImgPath,
          visuallyApprovedByHuman: false,
          autoApprovedByVisualQc: true,
          lockedByHuman: false,
          staleUpstream: false,
          prompt: 'scenario',
          versions: [],
        },
        'ref-scenario-rain-window': {
          refId: 'ref-scenario-rain-window',
          label: 'Perspectiva Vidraça Leste sob Chuva',
          nodeKind: 'scenario_perspective',
          dependsOn: ['ref-scenario-primary'],
          status: 'approved',
          currentLocalPath: refImgPath,
          visuallyApprovedByHuman: false,
          autoApprovedByVisualQc: true,
          lockedByHuman: false,
          staleUpstream: false,
          prompt: 'rain window',
          versions: [],
        },
        'ref-stage-master': {
          refId: 'ref-stage-master',
          label: 'Plano Geral de Palco',
          nodeKind: 'stage_wide_shot',
          dependsOn: ['ref-singer-look', 'ref-band-ensemble', 'ref-scenario-primary'],
          status: 'approved',
          currentLocalPath: refImgPath,
          visuallyApprovedByHuman: false,
          autoApprovedByVisualQc: true,
          lockedByHuman: false,
          staleUpstream: false,
          prompt: 'stage',
          versions: [],
        },
      },
      updatedAt: new Date().toISOString(),
    }
    aiStudioRepository.saveVisualDependencyGraph({
      ownerUserId,
      projectId: project.id,
      runId: run.id,
      graph: dependencyGraph,
    })

    const freeAccountCaps: FlowAccountCapabilitiesSnapshot = {
      discoveredLive: true,
      discoveredAt: new Date().toISOString(),
      trigger: 'manual_refresh',
      source: 'flowpilot_live',
      accountLabel: 'Ultra Test',
      planTierHint: 'Ultra',
      creditBalance: 25000,
      benefits: {
        hasFreeImageGeneration: true,
        hasLowerPriority: true,
        hasFreeLowerPriorityVideo: true,
        hasOmni: false,
      },
      imageModels: [
        {
          id: 'Nano Banana Pro',
          label: 'Nano Banana Pro',
          modality: 'image',
          available: true,
          pricingStatus: 'confirmed_free',
          confirmedCredits: 0,
          isLowerPriority: false,
          isOmni: false,
        },
      ],
      videoModels: [
        {
          id: 'Veo 3.1 - Fast (Lower Priority)',
          label: 'Veo 3.1 - Fast (Lower Priority)',
          modality: 'video',
          available: true,
          pricingStatus: 'confirmed_free',
          confirmedCredits: 0,
          isLowerPriority: true,
          isOmni: false,
        },
      ],
      resolutions: {
        nativeVideoResolution: '720p',
        upscaleOptions: [{ quality: 'original', label: '720p Original (0 cr.)', creditsEstimate: 0 }],
      },
      limits: {},
      warnings: [],
    }

    const artistProfile = aiStudioRepository.upsertArtistProfile({
      ownerUserId,
      channelId: channel.id,
      stageName: 'Daniel de Jesus',
      formationType: 'band',
      distinctiveMarks: 'Tatuagem de cruz preta discreta no lado esquerdo do pescoço (nunca espelhar)',
      tattoos: [
        {
          id: 'tat-neck',
          description: 'Cruz preta discreta no pescoço',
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
          officialInstrument: 'Violão acústico sunburst',
          basePhotoPaths: [refImgPath],
          activeInDefaultLineup: true,
        },
        {
          id: 'bm-lucas',
          name: 'Lucas Ribeiro',
          musicalRole: 'Violonista 2',
          instrument: 'Violão acústico preto',
          officialInstrument: 'Violão acústico preto',
          basePhotoPaths: [refImgPath],
          activeInDefaultLineup: true,
        },
      ],
    })

    const stagesSeen: string[] = []
    const progressEvents: Array<{
      stage: string
      hasReliablePercent?: boolean
      realPercent?: number | null
      approvedReferencesCount?: number
      totalReferencesCount?: number
      plannedScenesCount?: number
      totalScenesCount?: number
      generatedPromptsCount?: number
      totalPromptsCount?: number
    }> = []
    const svc = new AiStudioStoryboardService(makeFakeAntigravityForStoryboard())
    const result = await svc.generateCompleteStoryboard({
      ownerUserId,
      projectId: project.id,
      projectName: project.name,
      projectFolderPath: projectDir,
      run: aiStudioRepository.getRun(run.id)!,
      track: persistedTrack,
      approvedConcept: { ...concept, status: 'approved' },
      visualBible,
      artistProfile,
      dependencyGraph,
      accountCapabilities: freeAccountCaps,
      trigger: 'manual_ui',
      onProgress: (p) => {
        stagesSeen.push(p.stage)
        progressEvents.push({
          stage: p.stage,
          hasReliablePercent: p.hasReliablePercent,
          realPercent: p.realPercent,
          approvedReferencesCount: p.approvedReferencesCount,
          totalReferencesCount: p.totalReferencesCount,
          plannedScenesCount: p.plannedScenesCount,
          totalScenesCount: p.totalScenesCount,
          generatedPromptsCount: p.generatedPromptsCount,
          totalPromptsCount: p.totalPromptsCount,
        })
      },
    })

    // Cobertura 100% contínua [0, 288.8] sem lacunas nem sobreposições
    expect(result.validation.issues.filter((i) => i.severity === 'error')).toEqual([])
    expect(result.validation.valid).toBe(true)
    expect(result.validation.coverageOk).toBe(true)
    expect(result.validation.coverageGapSec).toBe(0)
    expect(result.validation.overlapSec).toBe(0)
    expect(result.estimates.vocalPerformanceCount).toBeGreaterThan(0)
    expect(result.estimates.instrumentalPerformanceCount).toBeGreaterThan(0)
    expect(result.estimates.narrativeBrollCount).toBeGreaterThan(0)
    expect(result.estimates.allFlowConfirmedFree).toBe(true)
    expect(result.estimates.totalEstimatedFlowCredits).toBe(0)
    expect(result.estimates.estimatedGpuMinutes).toBeGreaterThan(0)
    expect(stagesSeen).toContain('organizing_references')
    expect(stagesSeen).toContain('storyboard_musical_analysis')
    expect(stagesSeen).toContain('dividing_scenes')
    expect(stagesSeen).toContain('storyboard_editorial_architecture')
    expect(stagesSeen).toContain('building_coverage')
    expect(stagesSeen).toContain('storyboard_prompts')
    expect(stagesSeen).toContain('storyboard_validation')
    expect(stagesSeen).toContain('finalizing_storyboard')
    expect(stagesSeen).toContain('completed')

    // Telemetria honesta: etapas não contáveis usam barra indeterminada e etapas contáveis expõem contadores reais
    const analysisEvent = progressEvents.find((e) => e.stage === 'storyboard_musical_analysis')
    expect(analysisEvent?.hasReliablePercent).toBe(false)
    expect(analysisEvent?.realPercent).toBeNull()
    const finalizingEvent = progressEvents.find((e) => e.stage === 'finalizing_storyboard')
    expect(finalizingEvent?.hasReliablePercent).toBe(false)
    expect(finalizingEvent?.realPercent).toBeNull()
    const promptProgressWithRealPct = progressEvents.filter(
      (e) => e.stage === 'storyboard_prompts' && e.hasReliablePercent && (e.generatedPromptsCount ?? 0) > 0,
    )
    expect(promptProgressWithRealPct.length).toBeGreaterThan(0)
    const completedEvent = progressEvents[progressEvents.length - 1]
    expect(completedEvent?.stage).toBe('completed')
    expect(completedEvent?.plannedScenesCount).toBe(result.scenes.length)
    expect(completedEvent?.totalScenesCount).toBe(result.scenes.length)
    expect(completedEvent?.generatedPromptsCount).toBe(result.scenes.length)
    expect(completedEvent?.totalPromptsCount).toBe(result.scenes.length)
    expect((completedEvent?.totalReferencesCount ?? 0)).toBeGreaterThan(0)
    expect(completedEvent?.approvedReferencesCount).toBe(completedEvent?.totalReferencesCount)

    // Todos os 21 campos obrigatórios e separação estrita dos motores
    for (const sc of result.scenes) {
      expect(sc.sceneId).toMatch(/^[VIBS]\d{2,}$/)
      expect(sc.editEndSec).toBeGreaterThan(sc.editStartSec)
      expect(sc.generationDurationSec).toBeGreaterThanOrEqual(sc.editDurationSec - 0.01)
      expect(sc.audioWindowLabel).toContain('sync')
      expect(sc.spatialPosition.length).toBeGreaterThan(4)
      expect(sc.framing.length).toBeGreaterThan(2)
      expect(sc.cameraAngle.length).toBeGreaterThan(2)
      expect(sc.focalLength.length).toBeGreaterThan(2)
      expect(sc.cameraMotion.length).toBeGreaterThan(4)
      expect(sc.bodyMotion.length).toBeGreaterThan(4)
      expect(sc.emotionalExpression.length).toBeGreaterThan(4)
      expect(sc.lighting.length).toBeGreaterThan(4)
      expect(sc.flowPrompt.length).toBeGreaterThan(30)
      expect(sc.qcCriteria.length).toBeGreaterThanOrEqual(2)
      expect(sc.editorialJustification.length).toBeGreaterThan(5)
      expect(sc.referenceIds.length).toBeGreaterThanOrEqual(1)

      if (sc.category === 'VOCAL_PERFORMANCE') {
        expect(sc.videoEngine).toBe('comfy_ltx25')
        expect(sc.requiresLipSync).toBe(true)
        expect(sc.ltxPrompt.length).toBeGreaterThan(30)
        expect(sc.veoPrompt).toBe('')
      } else if (sc.category === 'INSTRUMENTAL_PERFORMANCE') {
        expect(sc.videoEngine).toBe('comfy_ltx25')
        expect(sc.requiresLipSync).toBe(false)
        expect(sc.ltxPrompt.length).toBeGreaterThan(30)
        expect(sc.veoPrompt).toBe('')
      } else {
        expect(sc.videoEngine).toBe('flow_veo3')
        expect(sc.requiresLipSync).toBe(false)
        expect(sc.veoPrompt.length).toBeGreaterThan(30)
      }
    }

    // Persistência em ordem estritamente cronológica no SQLite (regressão do antigo ORDER BY scene_kind DESC)
    const persisted = aiStudioRepository.listStoryboardScenes(run.id, ownerUserId)
    expect(persisted.length).toBe(result.scenes.length)

    // Cena final própria do clipe: último B-roll, termina no fim exato do áudio, com a frase escrita pela IA
    const closing = result.scenes[result.scenes.length - 1]!
    expect(closing.category).toBe('NARRATIVE_BROLL')
    expect(closing.musicalSection).toBe('Encerramento')
    expect(closing.closing).toEqual({
      finalMessage: 'A luz que ficou acesa espera por você.',
      finalSubMessage: 'Obrigado por ouvir esta canção até o fim.',
      source: 'ai',
    })
    expect(closing.flowPrompt).toContain('Final closing still of the freijo wood library')
    expect(result.scenes.filter((sc) => sc.closing).length).toBe(1)
    const persistedClosing = persisted[persisted.length - 1]!
    expect(persistedClosing.attributes.closingScene).toBe(true)
    expect(persistedClosing.attributes.closingMessage).toBe('A luz que ficou acesa espera por você.')
    expect(persistedClosing.editEndSec).toBeCloseTo(result.validation.masterDurationSec, 2)
    expect(persistedClosing.editEndSec - persistedClosing.editStartSec).toBeGreaterThanOrEqual(4)
    for (let i = 1; i < persisted.length; i += 1) {
      expect(persisted[i]!.sceneNumber).toBeGreaterThan(persisted[i - 1]!.sceneNumber)
      expect(persisted[i]!.editStartSec).toBeGreaterThanOrEqual(persisted[i - 1]!.editEndSec - 0.02)
    }

    // Regressão: salvar outro storyboard no MESMO banco com os mesmos sceneIds (V01, I01, B01) não pode colidir UNIQUE(ai_studio_scenes.id)
    const run2 = aiStudioRepository.createRun({
      ownerUserId,
      projectId: project.id,
      channelId: channel.id,
      trackId: persistedTrack.id,
      requestedFormat: 'hybrid',
      aspectRatio: '16:9',
      autonomyLevel: 'autonomous_bounded',
    })
    const secondSave = aiStudioRepository.saveStoryboardScenes({
      ownerUserId,
      runId: run2.id,
      projectId: project.id,
      scenes: [
        {
          sceneId: 'V01',
          sceneNumber: 1,
          sceneKind: 'vocal_lipsync',
          intervalClass: 'lead_vocal',
          requiresLipSync: true,
          editStartSec: 0,
          editEndSec: 6,
          genStartSec: 0,
          genEndSec: 6.5,
          syncOffsetSec: 0,
          flowPrompt: 'p',
          ltxPrompt: 'p',
          veoPrompt: '',
          attributes: { sceneId: 'V01', category: 'VOCAL_PERFORMANCE' },
        },
        {
          sceneId: 'B01',
          sceneNumber: 2,
          sceneKind: 'broll',
          intervalClass: 'instrumental',
          requiresLipSync: false,
          editStartSec: 6,
          editEndSec: 12,
          genStartSec: 6,
          genEndSec: 12,
          syncOffsetSec: 0,
          flowPrompt: 'p',
          ltxPrompt: '',
          veoPrompt: 'p',
          attributes: { sceneId: 'B01', category: 'NARRATIVE_BROLL' },
        },
      ],
    })
    expect(secondSave.count).toBe(2)
    expect(aiStudioRepository.listStoryboardScenes(run.id, ownerUserId).length).toBe(result.scenes.length)
    expect(aiStudioRepository.listStoryboardScenes(run2.id, ownerUserId).length).toBe(2)

    // Artefatos gravados em disco sem gastar créditos nem alterar referências aprovadas
    expect(result.artifactsWritten).toContain('03_Direcao/storyboard-complete.json')
    expect(result.artifactsWritten).toContain('05_Prompts/scene-prompts.json')
    expect(result.artifactsWritten).toContain('05_Prompts/scene-prompts-all.txt')
    expect(result.artifactsWritten).toContain('08_Editor/editing-plan.json')
    expect(fs.existsSync(path.join(projectDir, '03_Direcao', 'storyboard-complete.json'))).toBe(true)
    const ledgerCount = (
      activeDb!.prepare('SELECT COUNT(*) AS n FROM ai_studio_cost_ledger WHERE run_id = ?').get(run.id) as {
        n: number
      }
    ).n
    expect(ledgerCount).toBe(0)
    const jobsCount = (
      activeDb!.prepare('SELECT COUNT(*) AS n FROM ai_studio_async_jobs WHERE run_id = ?').get(run.id) as {
        n: number
      }
    ).n
    expect(jobsCount).toBe(0)
    const savedGraph = aiStudioRepository.getVisualDependencyGraph(run.id, ownerUserId)!
    expect(Object.values(savedGraph.graph.nodes).every((n) => n.status === 'approved')).toBe(true)
  })

  it('bloqueia Veo 3 em performance da banda, plano distante em LipSync e lacunas temporais no validador determinístico', () => {
    const badScenes: StoryboardSceneSpec[] = [
      {
        sceneId: 'S01',
        sceneNumber: 1,
        category: 'VOCAL_PERFORMANCE',
        videoEngine: 'comfy_ltx25',
        sceneKind: 'vocal_lipsync',
        intervalClass: 'vocal_lead',
        requiresLipSync: true,
        editStartSec: 0,
        editEndSec: 8,
        editDurationSec: 8,
        genStartSec: 0,
        genEndSec: 8.5,
        generationDurationSec: 8.5,
        syncOffsetSec: 0,
        audioWindowLabel: '0.00s → 8.50s',
        musicalSection: 'Verso 1',
        emotionalIntensity: 'intimate',
        lyricExcerpt: 'Abba, Pai',
        participants: ['Daniel'],
        instruments: ['Microfone'],
        referenceIds: ['ref-1'],
        referenceLabels: ['Daniel'],
        spatialPosition: 'Centro',
        framing: 'Wide full body shot from behind singer',
        cameraAngle: 'Rear',
        focalLength: '24mm',
        cameraMotion: 'Static',
        bodyMotion: 'Singing',
        emotionalExpression: 'Calm',
        lighting: 'Warm',
        flowPrompt: 'Full body wide shot from behind singer in wood room',
        ltxPrompt: 'Daniel sings softly in warm room',
        veoPrompt: '',
        qcCriteria: ['Check face'],
        editorialJustification: 'Opening vocal',
      },
      {
        sceneId: 'S02',
        sceneNumber: 2,
        category: 'INSTRUMENTAL_PERFORMANCE',
        videoEngine: 'flow_veo3',
        sceneKind: 'broll',
        intervalClass: 'instrumental_solo',
        requiresLipSync: false,
        editStartSec: 12,
        editEndSec: 20,
        editDurationSec: 8,
        genStartSec: 11.5,
        genEndSec: 20,
        generationDurationSec: 8.5,
        syncOffsetSec: 0.5,
        audioWindowLabel: '11.50s → 20.00s',
        musicalSection: 'Solo',
        emotionalIntensity: 'building',
        lyricExcerpt: '',
        participants: ['Caio Moreira'],
        instruments: ['Violão'],
        referenceIds: ['ref-2'],
        referenceLabels: ['Caio'],
        spatialPosition: 'Esquerda',
        framing: 'Medium Shot',
        cameraAngle: 'Diagonal',
        focalLength: '50mm',
        cameraMotion: 'Gentle slide',
        bodyMotion: 'Guitar strumming',
        emotionalExpression: 'Focused',
        lighting: 'Warm',
        flowPrompt: 'Guitarist playing sunburst acoustic guitar',
        ltxPrompt: '',
        veoPrompt: 'Caio playing guitar in studio',
        qcCriteria: ['Check hands'],
        editorialJustification: 'Solo cutaway',
      },
    ]

    const report = validateStoryboardPlan({ scenes: badScenes, masterDurationSec: 20 })
    const codes = new Set(report.issues.map((i) => i.code))
    expect(report.valid).toBe(false)
    expect(codes.has('LIPSYNC_DISTANT_OR_BACK_FRAMING')).toBe(true)
    expect(codes.has('INSTRUMENTAL_MUST_USE_LTX25')).toBe(true)
    expect(codes.has('VEO3_FORBIDDEN_FOR_BAND_PERFORMANCE')).toBe(true)
    expect(codes.has('TIMELINE_COVERAGE_GAP')).toBe(true)
    expect(report.coverageGapSec).toBeCloseTo(4, 1)
  })

  it('calcula estimativas dinâmicas Google Flow sem tabelas fixas (conta gratuita vs. paga vs. desconhecida)', () => {
    const sampleScenes: StoryboardSceneSpec[] = [
      {
        sceneId: 'S01',
        sceneNumber: 1,
        category: 'VOCAL_PERFORMANCE',
        videoEngine: 'comfy_ltx25',
        sceneKind: 'vocal_lipsync',
        intervalClass: 'vocal_lead',
        requiresLipSync: true,
        editStartSec: 0,
        editEndSec: 8,
        editDurationSec: 8,
        genStartSec: 0,
        genEndSec: 9,
        generationDurationSec: 9,
        syncOffsetSec: 0,
        audioWindowLabel: '0-9',
        musicalSection: 'V1',
        emotionalIntensity: 'intimate',
        lyricExcerpt: 'A',
        participants: ['Daniel'],
        instruments: [],
        referenceIds: ['r1'],
        referenceLabels: ['r1'],
        spatialPosition: 'c',
        framing: 'MCU',
        cameraAngle: 'front',
        focalLength: '50mm',
        cameraMotion: 'slow',
        bodyMotion: 'sing',
        emotionalExpression: 'warm',
        lighting: 'warm',
        flowPrompt: 'p',
        ltxPrompt: 'p',
        veoPrompt: '',
        qcCriteria: ['q'],
        editorialJustification: 'j',
      },
      {
        sceneId: 'S02',
        sceneNumber: 2,
        category: 'INSTRUMENTAL_PERFORMANCE',
        videoEngine: 'comfy_ltx25',
        sceneKind: 'vocal_lipsync',
        intervalClass: 'instrumental_solo',
        requiresLipSync: false,
        editStartSec: 8,
        editEndSec: 16,
        editDurationSec: 8,
        genStartSec: 7.5,
        genEndSec: 16.5,
        generationDurationSec: 9,
        syncOffsetSec: 0.5,
        audioWindowLabel: '7.5-16.5',
        musicalSection: 'Solo',
        emotionalIntensity: 'building',
        lyricExcerpt: '',
        participants: ['Caio'],
        instruments: ['Violão'],
        referenceIds: ['r2'],
        referenceLabels: ['r2'],
        spatialPosition: 'l',
        framing: 'MS',
        cameraAngle: 'diag',
        focalLength: '50mm',
        cameraMotion: 'slide',
        bodyMotion: 'play',
        emotionalExpression: 'focus',
        lighting: 'warm',
        flowPrompt: 'p',
        ltxPrompt: 'p',
        veoPrompt: '',
        qcCriteria: ['q'],
        editorialJustification: 'j',
      },
      {
        sceneId: 'S03',
        sceneNumber: 3,
        category: 'NARRATIVE_BROLL',
        videoEngine: 'flow_veo3',
        sceneKind: 'broll',
        intervalClass: 'instrumental_transition',
        requiresLipSync: false,
        editStartSec: 16,
        editEndSec: 22,
        editDurationSec: 6,
        genStartSec: 16,
        genEndSec: 22,
        generationDurationSec: 6,
        syncOffsetSec: 0,
        audioWindowLabel: '16-22',
        musicalSection: 'Resp',
        emotionalIntensity: 'reflective',
        lyricExcerpt: '',
        participants: [],
        instruments: [],
        referenceIds: ['r3'],
        referenceLabels: ['r3'],
        spatialPosition: 'win',
        framing: 'Macro',
        cameraAngle: 'low',
        focalLength: '85mm',
        cameraMotion: 'tilt',
        bodyMotion: 'rain',
        emotionalExpression: 'peace',
        lighting: 'cool/warm',
        flowPrompt: 'p',
        ltxPrompt: '',
        veoPrompt: 'p',
        qcCriteria: ['q'],
        editorialJustification: 'j',
      },
    ]

    // 1) Desconhecido (sem FlowPilot) -> NUNCA assume tabela fixa
    const unknownEst = computeStoryboardProductionEstimates({
      scenes: sampleScenes,
      imageModelId: 'Nano Banana Pro',
      brollModelId: 'Veo 3.1 - Fast',
      accountCapabilities: null,
    })
    expect(unknownEst.hasUnknownFlowCost).toBe(true)
    expect(unknownEst.totalEstimatedFlowCredits).toBeNull()
    expect(unknownEst.framesToGenerateCount).toBe(3)
    expect(unknownEst.ltxVideosToGenerateCount).toBe(2)
    expect(unknownEst.veoVideosToGenerateCount).toBe(1)

    // 2) Conta paga (ex.: 2 cr./img + 20 cr./Veo)
    const paidCaps: FlowAccountCapabilitiesSnapshot = {
      discoveredLive: true,
      discoveredAt: new Date().toISOString(),
      trigger: 'manual_refresh',
      source: 'flowpilot_live',
      accountLabel: 'Standard',
      planTierHint: 'Pro',
      creditBalance: 500,
      benefits: {
        hasFreeImageGeneration: false,
        hasLowerPriority: false,
        hasFreeLowerPriorityVideo: false,
        hasOmni: false,
      },
      imageModels: [
        {
          id: 'Nano Banana Pro',
          label: 'Nano Banana Pro',
          modality: 'image',
          available: true,
          pricingStatus: 'confirmed_paid',
          confirmedCredits: 2,
          isLowerPriority: false,
          isOmni: false,
        },
      ],
      videoModels: [
        {
          id: 'Veo 3.1 - Fast',
          label: 'Veo 3.1 - Fast',
          modality: 'video',
          available: true,
          pricingStatus: 'confirmed_paid',
          confirmedCredits: 20,
          isLowerPriority: false,
          isOmni: false,
        },
      ],
      resolutions: { nativeVideoResolution: '720p', upscaleOptions: [] },
      limits: {},
      warnings: [],
    }
    const paidEst = computeStoryboardProductionEstimates({
      scenes: sampleScenes,
      imageModelId: 'Nano Banana Pro',
      brollModelId: 'Veo 3.1 - Fast',
      accountCapabilities: paidCaps,
    })
    expect(paidEst.hasUnknownFlowCost).toBe(false)
    expect(paidEst.allFlowConfirmedFree).toBe(false)
    expect(paidEst.estimatedFramesCredits).toBe(6)
    expect(paidEst.estimatedVeoCredits).toBe(20)
    expect(paidEst.totalEstimatedFlowCredits).toBe(26)
  })

  it('aciona automaticamente o planejamento do storyboard quando a última referência visual é aprovada e travada', async () => {
    const ownerUserId = 'user-auto-trigger'
    const projectDir = path.join(tempRoot, 'proj-auto')
    fs.mkdirSync(projectDir, { recursive: true })
    const audioPath = path.join(projectDir, 'song.wav')
    fs.writeFileSync(audioPath, Buffer.alloc(64))
    const refImgPath = path.join(projectDir, 'ref.png')
    fs.writeFileSync(refImgPath, PNG_1X1)

    const channel = channelRepository.create({
      name: 'Canal Auto Trigger',
      description: 'Teste Etapa 5',
      channelType: 'music',
    })
    const project = projectRepository.create({
      name: 'Auto Trigger Test',
      description: 'Teste',
      projectType: 'music',
      channelId: channel.id,
      projectFolderPath: projectDir,
    })
    const track = insertTestMusicTrack({
      id: 'track-auto-etapa5',
      projectId: project.id,
      channelId: channel.id,
      name: 'song.wav',
      filePath: audioPath,
      duration: 45,
    })
    const run = aiStudioRepository.createRun({
      ownerUserId,
      projectId: project.id,
      channelId: channel.id,
      trackId: track.id,
      requestedFormat: 'hybrid',
      aspectRatio: '16:9',
      autonomyLevel: 'concept_and_refs',
    })
    const concept = aiStudioRepository.saveConceptProposal({
      ownerUserId,
      runId: run.id,
      projectId: project.id,
      slotIndex: 1,
      title: 'Abrigo',
      format: 'hybrid',
      artisticConcept: 'Abrigo intimista',
      musicalJustification: 'Ritmo',
      summaryScript: 'Logline',
      brollStrategy: 'Chuva na janela',
      locations: ['Sala'],
      wardrobeLooks: ['Suéter'],
      bandAndMicSetup: 'Acústico',
      cinematographyLanguage: 'Lenta',
      artistMovementDirection: 'Sereno',
      editingStrategy: 'Orgânica',
      researchReferences: [],
      estimatedResources: { vocalScenes: 4, brollScenes: 2, estimatedFlowCredits: 0, estimatedGpuMinutes: 4 },
    })
    aiStudioRepository.updateRunStatus(run.id, { approvedConceptId: concept.id })
    activeDb!.prepare("UPDATE ai_studio_concepts SET status = 'approved' WHERE id = ?").run(concept.id)
    aiStudioRepository.saveVisualBibleVersion({
      ownerUserId,
      projectId: project.id,
      runId: run.id,
      visualConceptSummary: 'Abrigo Bible',
      geographyAndFloorPlan: 'Sala',
      materialsAndPalette: ['madeira'],
      lightingDirection: 'Quente',
      plausibleOpticsAndFramings: ['50mm'],
      wardrobeByRole: { singer: 'Suéter' },
      approvedBy: 'user',
    })

    aiStudioRepository.saveVisualDependencyGraph({
      ownerUserId,
      projectId: project.id,
      runId: run.id,
      graph: {
        version: 1,
        runId: run.id,
        nodes: {
          'ref-1': {
            refId: 'ref-1',
            label: 'Referência 1',
            nodeKind: 'singer_look',
            entityKey: 'singer',
            upstreamRefIds: [],
            dependsOn: [],
            status: 'approved',
            currentLocalPath: refImgPath,
            currentSha256: crypto.createHash('sha256').update(PNG_1X1).digest('hex'),
            currentVersion: 1,
            visuallyApprovedByHuman: true,
            lockedByHuman: true,
            staleUpstream: false,
            prompt: 'p1',
            versions: [],
          },
          'ref-2': {
            refId: 'ref-2',
            label: 'Referência Final',
            nodeKind: 'scenario_primary',
            entityKey: 'scenario_primary',
            upstreamRefIds: [],
            dependsOn: [],
            status: 'generated_pending_human_review',
            currentLocalPath: refImgPath,
            currentSha256: crypto.createHash('sha256').update(PNG_1X1).digest('hex'),
            currentVersion: 1,
            visuallyApprovedByHuman: false,
            lockedByHuman: false,
            staleUpstream: false,
            prompt: 'p2',
            versions: [
              {
                version: 1,
                localPath: refImgPath,
                sha256: crypto.createHash('sha256').update(PNG_1X1).digest('hex'),
                generatedAt: new Date().toISOString(),
                promptUsed: 'p2',
              },
            ],
          },
        },
        updatedAt: new Date().toISOString(),
      },
    })

    const generateSpy = vi.fn().mockResolvedValue({
      scenes: [],
      validation: {
        valid: true,
        coverageOk: true,
        continuityOk: true,
        promptsOk: true,
        masterDurationSec: 45,
        plannedEditorialDurationSec: 45,
        coverageGapSec: 0,
        overlapSec: 0,
        errorCount: 0,
        warningCount: 0,
        issues: [],
      },
      estimates: {
        totalScenes: 0,
        vocalPerformanceCount: 0,
        instrumentalPerformanceCount: 0,
        narrativeBrollCount: 0,
        totalEditorialDurationSec: 45,
        totalGenerationDurationSec: 45,
        framesToGenerateCount: 0,
        ltxVideosToGenerateCount: 0,
        veoVideosToGenerateCount: 0,
        estimatedGpuMinutes: 0,
        imageModelId: 'Nano Banana Pro',
        imageUnitCredits: 0,
        imagePricingStatus: 'confirmed_free',
        estimatedFramesCredits: 0,
        videoModelId: '',
        videoUnitCredits: null,
        videoPricingStatus: 'unknown',
        estimatedVeoCredits: 0,
        totalEstimatedFlowCredits: 0,
        allFlowConfirmedFree: true,
        hasUnknownFlowCost: false,
        flowCostSummaryLabel: '0 créd.',
      },
      editingStrategySummary: 'ok',
      artifactsWritten: [],
    })
    const fakeGenerator: StoryboardGenerator = { generateCompleteStoryboard: generateSpy }
    const orchestrator = new AiStudioProductionOrchestrator({
      executor: new AtlasToolsExecutor(),
      storyboardService: fakeGenerator,
    })

    // Ao aprovar a última referência pendente, o storyboard é acionado automaticamente
    await orchestrator.approveAndLockReference(run.id, ownerUserId, 'ref-2', 'Aprovada')

    // Aguarda microtask assíncrona do auto-trigger
    await new Promise((resolve) => setTimeout(resolve, 60))
    expect(generateSpy).toHaveBeenCalledTimes(1)
    expect(generateSpy.mock.calls[0]![0].trigger).toBe('auto_after_references')
  })

  it('reconcilia exatamente a divergência de contadores da produção "Abba, Pai" preservando o histórico financeiro', () => {
    // 17 referências únicas aprovadas + 7 raízes permanentes = 24 nós no grafo
    const nodes: VisualDependencyGraphState['nodes'] = {}
    for (let i = 1; i <= 7; i += 1) {
      nodes[`perm-${i}`] = {
        refId: `perm-${i}`,
        label: `Prancha Oficial ${i}`,
        nodeKind: i === 1 ? 'permanent_singer_identity' : 'permanent_band_identity',
        dependsOn: [],
        status: 'permanent_registered',
        visuallyApprovedByHuman: true,
        lockedByHuman: true,
        staleUpstream: false,
        prompt: '',
        versions: [],
      }
    }
    for (let i = 1; i <= 17; i += 1) {
      nodes[`ref-${i}`] = {
        refId: `ref-${i}`,
        label: `Referência ${i}`,
        nodeKind: 'scenario_primary',
        dependsOn: [],
        status: 'approved',
        visuallyApprovedByHuman: true,
        lockedByHuman: true,
        staleUpstream: false,
        prompt: 'p',
        versions: [],
      }
    }

    const mkLedger = (
      idx: number,
      approvalId: string,
      refId: string,
      status: AiStudioCostLedgerEntry['status'],
    ): AiStudioCostLedgerEntry => ({
      id: `l-${idx}`,
      ownerUserId: 'u',
      projectId: 'p',
      runId: 'r',
      approvalId,
      requestId: `req-${idx}`,
      toolName: 'flow_generate_image',
      sceneNumber: null,
      referenceId: refId,
      generatedImagesCount: status === 'committed' ? 1 : 0,
      status,
      isMock: false,
      reservedCredits: 0,
      reservedUsd: 0,
      actualCredits: 0,
      actualUsd: 0,
      providerJobId: `job-${idx}`,
      errorCode: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    })

    // 17 iniciais + 4 regenerações committed + 1 released/falha = 22 tentativas em 3 autorizações
    const ledger: AiStudioCostLedgerEntry[] = []
    for (let i = 1; i <= 17; i += 1) ledger.push(mkLedger(i, 'app-1', `ref-${i}`, 'committed'))
    ledger.push(mkLedger(18, 'app-2', 'ref-4', 'committed'))
    ledger.push(mkLedger(19, 'app-2', 'ref-5', 'committed'))
    ledger.push(mkLedger(20, 'app-2', 'ref-9', 'committed'))
    ledger.push(mkLedger(21, 'app-2', 'ref-17', 'released'))
    ledger.push(mkLedger(22, 'app-3', 'ref-17', 'committed'))

    const asyncJobs = [
      ...Array.from({ length: 21 }, () => ({ status: 'completed' })),
      { status: 'failed' },
    ]

    const mkApproval = (id: string): AiStudioApproval => ({
      id,
      ownerUserId: 'u',
      runId: 'r',
      projectId: 'p',
      conceptId: null,
      scope: 'paid_generation',
      allowPaidGeneration: true,
      maxFlowCredits: 0,
      maxRunpodUsd: 0,
      maxGeneratedImages: 17,
      maxRetriesPerScene: 2,
      allowedTools: ['flow_generate_image'],
      approvedBy: 'user',
      createdAt: new Date().toISOString(),
      revokedAt: null,
    })

    const rec = computeRunGenerationCountersReconciliation({
      graph: { version: 1, runId: 'r', nodes, updatedAt: new Date().toISOString() },
      costLedger: ledger,
      asyncJobs,
      approvals: [
        { approval: mkApproval('app-1'), status: 'revoked', ledger: { committedOrReservedCredits: 0, totalGeneratedImagesCount: 17 } },
        { approval: mkApproval('app-2'), status: 'revoked', ledger: { committedOrReservedCredits: 0, totalGeneratedImagesCount: 3 } },
        { approval: mkApproval('app-3'), status: 'active', ledger: { committedOrReservedCredits: 0, totalGeneratedImagesCount: 1 } },
      ],
    })

    expect(rec.uniquePlannedReferencesCount).toBe(17)
    expect(rec.uniqueApprovedReferencesCount).toBe(17)
    expect(rec.uniqueGeneratedReferencesCount).toBe(17)
    expect(rec.totalCommittedImageGenerations).toBe(21)
    expect(rec.totalRegenerationsCount).toBe(4)
    expect(rec.totalFailedOrReleasedAttempts).toBe(1)
    expect(rec.totalGenerationAttempts).toBe(22)
    expect(rec.asyncJobsTotal).toBe(22)
    expect(rec.asyncJobsCompleted).toBe(21)
    expect(rec.asyncJobsFailed).toBe(1)
    expect(rec.paidApprovalsCount).toBe(3)
    expect(rec.activeApprovalCommittedImages).toBe(1)
    expect(rec.activeApprovalMaxImages).toBe(17)
    expect(rec.totalConfirmedCreditsAcrossRun).toBe(0)
    expect(rec.reconciled).toBe(true)
    expect(rec.summaryText).toContain('17/17 referências únicas aprovadas')
    expect(rec.summaryText).toContain('21 geração(ões) concluída(s) (17 iniciais + 4 regeneração(ões))')
    expect(rec.summaryText).toContain('1 tentativa(s) falha/liberada')
    expect(rec.summaryText).toContain('22 job(s) registrados')
  })

  it('divide arquitetura em atos menores (<= 8 cenas), ativa trackLiveness e rejeita/valida atos incompletos', async () => {
    const owner = 'user-sb-resilience'
    const ch = channelRepository.create({ ownerUserId: owner, name: 'Canal SB' })
    const proj = projectRepository.create({
      ownerUserId: owner,
      name: 'Musica 22 Cenas',
      projectType: 'music',
      channelId: ch.id,
      projectFolderPath: path.join(tempRoot, 'proj-22'),
    })
    const audioPath = path.join(tempRoot, 'proj-22', 'master.wav')
    fs.mkdirSync(path.dirname(audioPath), { recursive: true })
    fs.writeFileSync(audioPath, 'RIFF0000WAVE')

    const cuts = Array.from({ length: 22 }, (_, i) => ({
      id: `c-${i + 1}`,
      start: i * 6,
      end: (i + 1) * 6,
      label: i % 3 === 0 ? `B-roll ${i + 1}` : `Verso ${i + 1}`,
      source: 'auto' as const,
      kind: (i % 3 === 0 ? 'banda' : 'canto') as 'banda' | 'canto',
    }))
    const captions = cuts
      .filter((c) => c.kind === 'canto')
      .map((c, idx) => ({ start: c.start + 0.3, end: c.end - 0.3, text: `Frase cantada número ${idx + 1}` }))
    const track = insertTestMusicTrack({
      id: 'track-22-test',
      projectId: proj.id,
      channelId: ch.id,
      name: 'Musica 22 Cenas.wav',
      filePath: audioPath,
      duration: 132,
      captions,
      cuts,
    })

    const run = aiStudioRepository.createRun({
      ownerUserId: owner,
      projectId: proj.id,
      trackId: track.id,
      requestedFormat: 'hybrid_music_video',
      aspectRatio: '16:9',
      language: 'pt-BR',
      imageModel: 'Nano Banana 2.1',
    })

    const archCalls: Array<{
      schemaFile: string
      trackLiveness?: boolean
      requestKey?: string
      segmentCount: number
      incompleteRejected: boolean
    }> = []

    const fakeAgy = {
      async initialize() {
        return {
          connected: true,
          authenticated: true,
          authState: 'connected' as const,
          version: '1.5.22',
          runtimePath: 'agy.exe',
          message: 'ok',
          lastCheckedAt: new Date().toISOString(),
        }
      },
      async runAiStudioStructuredStep(opts: {
        schemaFile: string
        prompt: string
        trackLiveness?: boolean
        requestKey?: string
        validateResult?: (data: Record<string, unknown>) => { valid: boolean; reason?: string }
      }) {
        if (opts.schemaFile.includes('storyboard-architecture')) {
          const matches = [
            ...opts.prompt.matchAll(/\[Seg #(\d+)\] edit=([\d.]+)s->([\d.]+)s.*?sugestao=([A-Z_]+)/g),
          ]
          const incompleteCheck = opts.validateResult?.({ editingStrategySummary: 'truncado', scenes: [] })
          archCalls.push({
            schemaFile: opts.schemaFile,
            trackLiveness: opts.trackLiveness,
            requestKey: opts.requestKey,
            segmentCount: matches.length,
            incompleteRejected: incompleteCheck?.valid === false,
          })
          return {
            editingStrategySummary: 'Montagem coesa e variada.',
            scenes: matches.map((m, idx) => ({
              segmentIndex: Number(m[1]),
              category: m[4] || 'VOCAL_PERFORMANCE',
              musicalSection: `Seção ${idx + 1}`,
              emotionalIntensity: idx % 2 === 0 ? 'intimate' : 'building',
              participants: ['Daniel de Jesus'],
              instruments: [],
              referenceIds: ['ref-01-cantor'],
              spatialPosition: 'Centro do ambiente',
              framing: idx % 2 === 0 ? 'Medium Close-Up' : 'Medium Shot',
              cameraAngle: idx % 2 === 0 ? 'Frontal' : '3/4 Esquerdo',
              focalLength: idx % 2 === 0 ? '50mm' : '85mm',
              cameraMotion: 'Dolly suave',
              bodyMotion: 'Expressão natural',
              emotionalExpression: 'Entrega emotiva',
              lighting: 'Luz quente lateral',
              editorialJustification: 'Sustenta a frase musical.',
            })),
          }
        }
        const sceneIds = [...opts.prompt.matchAll(/sceneId="([^"]+)"/g)].map((m) => m[1]!)
        return {
          prompts: sceneIds.map((sid) => ({
            sceneId: sid,
            flowPrompt: `35mm film cinematic photograph of [cantor] performing in warm wooden studio, natural lighting, scene ${sid}.`,
            ltxPrompt: `Cinematic naturalistic shot inside warm wooden studio with tungsten key light, subtle breathing and authentic singing mouth visibility, stable 50mm lens, preserving face and beard faithfully.`,
            veoPrompt: `Atmospheric cinematic visual storytelling inside warm wooden room with gentle dust motes and soft golden rim light.`,
            qcCriteria: ['Preservar iluminação quente', 'Preservar identidade visual'],
          })),
        }
      },
    } as unknown as AntigravityService

    const refPath = path.join(tempRoot, 'proj-22', 'ref1.png')
    fs.writeFileSync(refPath, PNG_1X1)
    const graph: VisualDependencyGraphState = {
      version: 1,
      runId: run.id,
      updatedAt: new Date().toISOString(),
      nodes: {
        'ref-01-cantor': {
          refId: 'ref-01-cantor',
          entityKey: 'cantor',
          label: 'Cantor Principal',
          nodeKind: 'singer_wardrobe',
          status: 'approved',
          dependsOnRefIds: [],
          dependentRefIds: [],
          dependentSceneIds: [],
          plannedPrompt: 'Portrait',
          plannedPromptPtSummary: 'Retrato',
          plannedModel: 'Nano Banana 2.1',
          aspectRatio: '16:9',
          continuityRules: [],
          currentVersion: 1,
          currentLocalPath: refPath,
          currentSha256: crypto.createHash('sha256').update(PNG_1X1).digest('hex'),
          versionHistory: [],
          qcHistory: [],
          lockedByHuman: false,
          visuallyApprovedByHuman: true,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        } as unknown as VisualDependencyGraphState['nodes'][string],
      },
    }

    const svc = new AiStudioStoryboardService(fakeAgy)
    const out = await svc.generateCompleteStoryboard({
      ownerUserId: owner,
      projectId: proj.id,
      projectName: proj.name,
      projectFolderPath: path.join(tempRoot, 'proj-22'),
      run,
      track,
      approvedConcept: {
        id: 'c-1',
        runId: run.id,
        title: 'Estúdio Íntimo',
        format: 'hybrid_music_video',
        summaryScript: 'Performance intimista com luz quente.',
        cinematographyLanguage: '35mm anamórfico',
        artistMovementDirection: 'Natural e contida',
        editingStrategy: 'Alternância vocal e atmosfera',
        visualHighlights: [],
        estimatedCredits: 0,
        estimatedUsd: 0,
        createdAt: new Date().toISOString(),
      } as never,
      visualBible: {
        id: 'vb-1',
        runId: run.id,
        conceptId: 'c-1',
        visualConceptSummary: 'Estúdio de madeira quente',
        geographyAndFloorPlan: 'Sala acústica de madeira',
        materialsAndPalette: ['madeira', 'âmbar'],
        lightingDirection: 'Tungstênio quente lateral',
        plausibleOpticsAndFramings: ['50mm', '85mm'],
        wardrobeByRole: { cantor: 'Camisa escura' },
        microphoneSpec: 'Condensador vintage',
        stagePositionsRule: 'Centro do estúdio',
        cameraRules: [],
        continuityRules: [],
        createdAt: new Date().toISOString(),
      } as never,
      artistProfile: null,
      dependencyGraph: graph,
    })

    expect(out.scenes).toHaveLength(22)
    // 22 cenas com archBatchSize = 8 -> 3 atos (8, 8, 6), todos <= 8 cenas e com trackLiveness + validateResult
    expect(archCalls).toHaveLength(3)
    expect(archCalls.map((c) => c.segmentCount)).toEqual([8, 8, 6])
    expect(archCalls.every((c) => c.trackLiveness === true)).toBe(true)
    expect(archCalls.every((c) => Boolean(c.requestKey?.includes(run.id)))).toBe(true)
    expect(archCalls.every((c) => c.incompleteRejected === true)).toBe(true)
  })

  it('NUNCA classifica cenas de cantor cantando ou banda tocando como B-roll/Veo — bloqueia no validador, promove no StoryboardService e auto-repara produções já persistidas preservando frames aprovados', async () => {
    // 1. Detector semântico + validateStoryboardPlan:
    const vocalLeak = detectPerformanceContentInBroll(
      {
        musicalSection: 'Refrão 1 (Explosão Principal)',
        lyricExcerpt: 'Din, don, din, don! Os sinos vão tocar!',
        participants: ['Daniel de Jesus'],
        instruments: [],
        referenceIds: ['perm-cantor-daniel_de_jesus', 'ref-01-cantor', 'ref-microfone', 'ref-cenario-persp-1'],
        framing: 'Medium Shot (cintura para cima, rosto, boca, microfone abaixo do queixo e pescoço totalmente visíveis)',
        flowPrompt: 'Photorealistic 35mm cinema still of Daniel de Jesus [cantor] singing warmly at downstage center.',
      },
      { singerName: 'Daniel de Jesus', bandMemberNames: ['Caio Moreira', 'Felipe Rocha'] },
    )
    expect(vocalLeak.misclassifiedAs).toBe('VOCAL_PERFORMANCE')

    const bandLeak = detectPerformanceContentInBroll(
      {
        musicalSection: 'Introdução Instrumental (Pulso 116 BPM)',
        lyricExcerpt: '',
        participants: ['Caio Moreira', 'Felipe Rocha'],
        instruments: ['Violão acústico sunburst', 'Bateria acústica'],
        referenceIds: ['perm-musico-caio_moreira', 'ref-banda-02-caio_moreira', 'ref-cenario-persp-2'],
        framing: 'Plano Fechado Instrumental (Instrument & Hands Close-Up com bateria em profundidade)',
        flowPrompt: '35mm close-up of acoustic guitarist Caio Moreira playing acoustic guitar with drummer Felipe Rocha behind.',
      },
      { singerName: 'Daniel de Jesus', bandMemberNames: ['Caio Moreira', 'Felipe Rocha'] },
    )
    expect(bandLeak.misclassifiedAs).toBe('INSTRUMENTAL_PERFORMANCE')

    // B-roll puro (inclusive microfone vazio sem pessoas e corredor vazio) NÃO gera falso positivo
    const pureBroll = detectPerformanceContentInBroll(
      {
        musicalSection: 'Finalização — Silêncio e Aurora Plena',
        lyricExcerpt: '',
        participants: [],
        instruments: [],
        referenceIds: ['ref-cenario-persp-4', 'ref-cenario-principal', 'ref-microfone'],
        framing: 'Plano geral arquitetônico amplo e simétrico do galpão',
        bodyMotion: 'Ambiente em repouso reverente, sem movimentação humana em destaque.',
        flowPrompt: 'Wide architectural shot with an unoccupied dynamic microphone resting on its stand in an empty hall. No people in prominence.',
        veoPrompt: 'Slow gimbal pull-back through golden morning light in the empty warehouse.',
      },
      { singerName: 'Daniel de Jesus', bandMemberNames: ['Caio Moreira', 'Felipe Rocha'] },
    )
    expect(pureBroll.misclassifiedAs).toBe('none')

    const badValidation = validateStoryboardPlan({
      masterDurationSec: 12,
      singerName: 'Daniel de Jesus',
      bandMemberNames: ['Caio Moreira', 'Felipe Rocha'],
      scenes: [
        {
          sceneId: 'B01',
          sceneNumber: 1,
          category: 'NARRATIVE_BROLL',
          videoEngine: 'flow_veo3',
          sceneKind: 'broll',
          intervalClass: 'instrumental',
          requiresLipSync: false,
          editStartSec: 0,
          editEndSec: 6,
          editDurationSec: 6,
          genStartSec: 0,
          genEndSec: 6,
          generationDurationSec: 6,
          syncOffsetSec: 0,
          audioWindowLabel: '0.00s → 6.00s',
          musicalSection: 'Refrão 1',
          emotionalIntensity: 'peak',
          lyricExcerpt: 'Din, don, din, don!',
          participants: ['Daniel de Jesus'],
          instruments: [],
          referenceIds: ['ref-01-cantor', 'ref-microfone'],
          referenceLabels: ['Cantor', 'Microfone'],
          spatialPosition: 'Centro',
          framing: 'Medium Shot (rosto, boca e microfone visíveis)',
          cameraAngle: 'Frontal',
          focalLength: '50mm',
          cameraMotion: 'Push-in suave',
          bodyMotion: 'Cantando no refrão',
          emotionalExpression: 'Alegria',
          lighting: 'Quente',
          flowPrompt: 'Medium shot of Daniel de Jesus [cantor] singing at microphone.',
          ltxPrompt: '',
          veoPrompt: 'Celebratory shot of singer performing.',
          qcCriteria: ['Rosto fiel', 'Luz consistente'],
          editorialJustification: 'Teste de vazamento vocal em B-roll.',
        },
        {
          sceneId: 'B02',
          sceneNumber: 2,
          category: 'NARRATIVE_BROLL',
          videoEngine: 'flow_veo3',
          sceneKind: 'broll',
          intervalClass: 'instrumental',
          requiresLipSync: false,
          editStartSec: 6,
          editEndSec: 12,
          editDurationSec: 6,
          genStartSec: 6,
          genEndSec: 12,
          generationDurationSec: 6,
          syncOffsetSec: 0,
          audioWindowLabel: '6.00s → 12.00s',
          musicalSection: 'Introdução Instrumental',
          emotionalIntensity: 'building',
          lyricExcerpt: '',
          participants: ['Caio Moreira', 'Felipe Rocha'],
          instruments: ['Violão acústico sunburst', 'Bateria acústica'],
          referenceIds: ['ref-banda-02-caio_moreira'],
          referenceLabels: ['Caio Moreira'],
          spatialPosition: 'Ala esquerda',
          framing: 'Plano Fechado Instrumental (Instrument & Hands Close-Up)',
          cameraAngle: '3/4 esquerda',
          focalLength: '85mm',
          cameraMotion: 'Dolly lateral',
          bodyMotion: 'Dedilhando violão no pulso',
          emotionalExpression: 'Concentrado',
          lighting: 'Quente',
          flowPrompt: 'Close-up of guitarist playing sunburst acoustic guitar with drummer behind.',
          ltxPrompt: '',
          veoPrompt: 'Lateral glide across acoustic guitarist playing.',
          qcCriteria: ['Mãos naturais', 'Luz consistente'],
          editorialJustification: 'Teste de vazamento de banda em B-roll.',
        },
      ],
    })
    expect(badValidation.valid).toBe(false)
    expect(badValidation.issues.some((i) => i.code === 'BROLL_FORBIDS_SINGER_OR_VOCAL')).toBe(true)
    expect(badValidation.issues.some((i) => i.code === 'BROLL_FORBIDS_BAND_PERFORMANCE')).toBe(true)

    // 2. StoryboardService com distribuição 60/40: promove automaticamente se a IA tentar vazar cantor/banda em B-roll
    const owner = 'user-broll-purity'
    const ch = channelRepository.create({ name: 'Canal Pureza B-roll', niche: 'musica', ownerUserId: owner })
    const proj = projectRepository.create({
      name: 'Festa Pura',
      projectType: 'music',
      channelId: ch.id,
      ownerUserId: owner,
      projectFolderPath: path.join(tempRoot, 'festa-pura'),
    })
    const wavPath = path.join(tempRoot, 'festa-pura.wav')
    fs.writeFileSync(wavPath, Buffer.alloc(64))
    const track = insertTestMusicTrack({
      id: 'track-festa-pura',
      projectId: proj.id,
      channelId: ch.id,
      name: 'festa-pura.wav',
      filePath: wavPath,
      duration: 24,
      captions: [
        { start: 6.0, end: 11.8, text: 'Din, don, din, don! Os sinos vão tocar!' },
        { start: 18.0, end: 23.8, text: 'Hoje tem festa no Céu!' },
      ],
      cuts: [
        { id: 'c1', start: 0, end: 6, label: 'Intro Atmosférica', source: 'auto', kind: 'banda' },
        { id: 'c2', start: 6, end: 12, label: 'Refrão 1', source: 'auto', kind: 'canto' },
        { id: 'c3', start: 12, end: 18, label: 'Groove Banda', source: 'auto', kind: 'banda' },
        { id: 'c4', start: 18, end: 24, label: 'Refrão 2', source: 'auto', kind: 'canto' },
      ],
    })
    const run = aiStudioRepository.createRun({
      ownerUserId: owner,
      projectId: proj.id,
      channelId: ch.id,
      trackId: track.id,
      requestedFormat: 'hybrid',
      requestedComfyScenePercent: 50,
      requestedBrollScenePercent: 50,
    })
    const seenArchPrompts: string[] = []
    const leakyAgy = {
      async initialize() {
        return {
          connected: true,
          authenticated: true,
          authState: 'connected',
          version: '1.5.22',
          runtimePath: 'agy.exe',
          message: 'ok',
          lastCheckedAt: new Date().toISOString(),
        }
      },
      async runAiStudioStructuredStep(opts: { schemaFile: string; prompt: string }) {
        if (opts.schemaFile.includes('storyboard-architecture')) {
          seenArchPrompts.push(opts.prompt)
          return {
            editingStrategySummary: 'Teste de blindagem contra vazamento de cantor e banda em B-roll.',
            scenes: [
              // Seg #1: B-roll puro (deve permanecer NARRATIVE_BROLL, sem refs de cantor/banda)
              {
                segmentIndex: 1,
                category: 'NARRATIVE_BROLL',
                musicalSection: 'Introdução Atmosférica',
                emotionalIntensity: 'intimate',
                participants: [],
                instruments: [],
                referenceIds: ['ref-cenario-principal', 'ref-01-cantor'],
                spatialPosition: 'Pátio aberto sob estrelas',
                framing: 'Wide architectural shot of hanging brass stars in night sky',
                cameraAngle: 'Low angle',
                focalLength: '35mm',
                cameraMotion: 'Slow upward tilt',
                bodyMotion: 'Warm lantern glow swaying in breeze',
                emotionalExpression: 'Peaceful anticipation',
                lighting: 'Warm 3000K tungsten and 5600K twilight',
                editorialJustification: 'B-roll puro de abertura.',
              },
              // Seg #2: IA rotulou erroneamente o cantor cantando como NARRATIVE_BROLL -> DEVE virar VOCAL_PERFORMANCE (ComfyUI)
              {
                segmentIndex: 2,
                category: 'NARRATIVE_BROLL',
                musicalSection: 'Refrão 1',
                emotionalIntensity: 'peak',
                participants: ['Daniel de Jesus'],
                instruments: [],
                referenceIds: ['perm-cantor-daniel_de_jesus', 'ref-01-cantor', 'ref-microfone', 'ref-cenario-principal'],
                spatialPosition: 'Centro do palco',
                framing: 'Medium Shot (cintura para cima, rosto, boca e microfone visíveis)',
                cameraAngle: 'Frontal',
                focalLength: '50mm',
                cameraMotion: 'Micro push-in',
                bodyMotion: 'Daniel cantando o refrão com energia',
                emotionalExpression: 'Celebratório',
                lighting: 'Quente',
                editorialJustification: 'Refrão cantado pelo vocalista.',
              },
              // Seg #3: IA rotulou erroneamente a banda tocando como NARRATIVE_BROLL -> DEVE virar INSTRUMENTAL_PERFORMANCE (ComfyUI)
              {
                segmentIndex: 3,
                category: 'NARRATIVE_BROLL',
                musicalSection: 'Groove Instrumental',
                emotionalIntensity: 'building',
                participants: ['Caio Moreira', 'Felipe Rocha'],
                instruments: ['Violão acústico sunburst', 'Bateria acústica'],
                referenceIds: ['perm-musico-caio_moreira', 'ref-banda-02-caio_moreira', 'ref-cenario-principal'],
                spatialPosition: 'Ala esquerda do palco',
                framing: 'Plano Fechado Instrumental (Instrument & Hands Close-Up com bateria em profundidade)',
                cameraAngle: '3/4 esquerda',
                focalLength: '85mm',
                cameraMotion: 'Dolly lateral suave',
                bodyMotion: 'Mãos dedilhando violão e baquetas nos pratos',
                emotionalExpression: 'Concentrado',
                lighting: 'Quente',
                editorialJustification: 'Corte da banda tocando.',
              },
              // Seg #4: Vocal normal
              {
                segmentIndex: 4,
                category: 'VOCAL_PERFORMANCE',
                musicalSection: 'Refrão 2',
                emotionalIntensity: 'peak',
                participants: ['Daniel de Jesus'],
                instruments: [],
                referenceIds: ['perm-cantor-daniel_de_jesus', 'ref-01-cantor', 'ref-microfone', 'ref-cenario-principal'],
                spatialPosition: 'Centro do palco',
                framing: 'Medium Close-Up (peito para cima)',
                cameraAngle: '3/4 direita',
                focalLength: '85mm',
                cameraMotion: 'Estável',
                bodyMotion: 'Cantando com expressão sincera',
                emotionalExpression: 'Alegre',
                lighting: 'Quente',
                editorialJustification: 'Encerramento vocal.',
              },
            ],
          }
        }
        const ids = [...opts.prompt.matchAll(/sceneId="([A-Z]\d+)" \(#\d+\) \| category=([A-Z_]+)/g)]
        return {
          prompts: ids.map((m) => ({
            sceneId: m[1]!,
            flowPrompt:
              m[2] === 'NARRATIVE_BROLL'
                ? 'Photorealistic 35mm architectural wide shot of empty rooftop terrace with brass stars [cenario_principal].'
                : m[2] === 'INSTRUMENTAL_PERFORMANCE'
                  ? 'Photorealistic 35mm Medium Shot of band musicians [caio_moreira] playing acoustic guitar and drums in [cenario_principal].'
                  : 'Photorealistic 35mm Medium Close-Up of [cantor] singing clearly into [microfone] in [cenario_principal].',
            ltxPrompt:
              m[2] === 'NARRATIVE_BROLL'
                ? ''
                : m[2] === 'INSTRUMENTAL_PERFORMANCE'
                  ? 'Warm 3000K cinema lighting in studio, musicians wearing approved wardrobe with natural hand and finger biomechanics strumming guitar strings and drumming with closed mouths, steady 50mm lens, preserving exact faces and beards without mirroring.'
                  : 'Warm 3000K cinema lighting in studio, singer wearing approved wardrobe with clear visible face and mouth singing expressively with natural chest breathing and shoulder sway, steady 50mm lens, preserving exact face, hair and beard without mirroring.',
            veoPrompt:
              m[2] === 'NARRATIVE_BROLL'
                ? 'Slow upward architectural tilt across empty illuminated terrace and brass stars at night, no performers.'
                : '',
            qcCriteria: ['Continuidade da Bíblia Visual', 'Separação correta de motor'],
          })),
        }
      },
    } as unknown as AntigravityService

    const graph: VisualDependencyGraphState = {
      runId: run.id,
      projectId: proj.id,
      version: 1,
      nodes: {
        'perm-cantor-daniel_de_jesus': {
          refId: 'perm-cantor-daniel_de_jesus',
          nodeKind: 'permanent_singer_identity',
          label: 'Daniel Oficial',
          status: 'permanent_registered',
          dependencies: [],
        } as never,
        'ref-01-cantor': {
          refId: 'ref-01-cantor',
          nodeKind: 'singer_wardrobe',
          label: 'Look Cantor',
          status: 'approved',
          dependencies: [],
        } as never,
        'ref-microfone': {
          refId: 'ref-microfone',
          nodeKind: 'vehicle_or_prop',
          label: 'Microfone Oficial',
          status: 'approved',
          dependencies: [],
        } as never,
        'perm-musico-caio_moreira': {
          refId: 'perm-musico-caio_moreira',
          nodeKind: 'permanent_band_identity',
          label: 'Caio Oficial',
          status: 'permanent_registered',
          dependencies: [],
        } as never,
        'ref-banda-02-caio_moreira': {
          refId: 'ref-banda-02-caio_moreira',
          nodeKind: 'musician_wardrobe',
          label: 'Look Caio',
          status: 'approved',
          dependencies: [],
        } as never,
        'ref-cenario-principal': {
          refId: 'ref-cenario-principal',
          nodeKind: 'primary_architecture',
          label: 'Terraço Principal',
          status: 'approved',
          dependencies: [],
        } as never,
      },
    }

    const svc = new AiStudioStoryboardService(leakyAgy)
    const result = await svc.generateCompleteStoryboard({
      ownerUserId: owner,
      projectId: proj.id,
      projectName: proj.name,
      projectFolderPath: path.join(tempRoot, 'festa-pura'),
      run,
      track,
      approvedConcept: {
        id: 'c-fp',
        runId: run.id,
        title: 'Terraço Natalino',
        format: 'hybrid',
        summaryScript: 'Performance no terraço com estrelas de latão.',
        cinematographyLanguage: '35mm quente',
        artistMovementDirection: 'Orgânica',
        editingStrategy: 'Alternância vocal, banda e B-roll puro',
        visualHighlights: [],
        estimatedCredits: 0,
        estimatedUsd: 0,
        createdAt: new Date().toISOString(),
      } as never,
      visualBible: {
        id: 'vb-fp',
        runId: run.id,
        conceptId: 'c-fp',
        visualConceptSummary: 'Terraço urbano noturno',
        geographyAndFloorPlan: 'Pátio de concreto e madeira',
        materialsAndPalette: ['concreto', 'latão'],
        lightingDirection: '3000K quente',
        plausibleOpticsAndFramings: ['35mm', '50mm', '85mm'],
        wardrobeByRole: { cantor: 'Blazer marrom' },
        microphoneSpec: 'Dinâmico fosco',
        stagePositionsRule: 'Centro do pátio',
        cameraRules: [],
        continuityRules: [],
        createdAt: new Date().toISOString(),
      } as never,
      artistProfile: {
        stageName: 'Daniel de Jesus',
        bandMembers: [
          { id: 'm1', name: 'Caio Moreira', instrument: 'Violão acústico' },
          { id: 'm2', name: 'Felipe Rocha', instrument: 'Bateria acústica' },
        ],
      } as never,
      dependencyGraph: graph,
    })

    // Pré-reconciliação foi enviada no prompt da Arquitetura antes de a IA gerar qualquer descrição
    expect(seenArchPrompts[0]).toContain('CATEGORIA_OBRIGATORIA=')

    // Seg #1 permanece B-roll puro SEM referência do cantor
    const s1 = result.scenes.find((s) => s.sceneNumber === 1)!
    expect(s1.category).toBe('NARRATIVE_BROLL')
    expect(s1.sceneKind).toBe('broll')
    expect(s1.referenceIds).not.toContain('ref-01-cantor')
    expect(s1.participants).toEqual([])

    // Seg #2 (cantor cantando) foi promovido para VOCAL_PERFORMANCE (ComfyUI LTX-2.3), JAMAIS Veo!
    const s2 = result.scenes.find((s) => s.sceneNumber === 2)!
    expect(s2.category).toBe('VOCAL_PERFORMANCE')
    expect(s2.sceneKind).toBe('vocal_lipsync')
    expect(s2.requiresLipSync).toBe(true)
    expect(s2.videoEngine).toBe('comfy_ltx25')
    expect(s2.veoPrompt).toBe('')
    expect(s2.ltxPrompt.length).toBeGreaterThan(20)
    expect(s2.genStartSec).toBeLessThan(s2.editStartSec)

    // Seg #3 (banda tocando) foi promovido para INSTRUMENTAL_PERFORMANCE (ComfyUI LTX-2.3), JAMAIS Veo!
    const s3 = result.scenes.find((s) => s.sceneNumber === 3)!
    expect(s3.category).toBe('INSTRUMENTAL_PERFORMANCE')
    expect(s3.sceneKind).toBe('vocal_lipsync')
    expect(s3.requiresLipSync).toBe(false)
    expect(s3.videoEngine).toBe('comfy_ltx25')
    expect(s3.veoPrompt).toBe('')
    expect(s3.ltxPrompt.length).toBeGreaterThan(20)

    // 3. Auto-reparo de produção legada JÁ salva corrompida (preservando frames aprovados e pausa manual) + trava no Veo
    const orchestrator = new AiStudioProductionOrchestrator({
      executor: new AtlasToolsExecutor(),
    })
    const legacyRun = aiStudioRepository.createRun({
      ownerUserId: owner,
      projectId: proj.id,
      channelId: ch.id,
      trackId: track.id,
      requestedFormat: 'hybrid',
      requestedComfyScenePercent: 60,
      requestedBrollScenePercent: 40,
    })
    aiStudioRepository.saveStoryboardScenes({
      ownerUserId: owner,
      runId: legacyRun.id,
      projectId: proj.id,
      scenes: [
        {
          sceneId: 'B01',
          sceneNumber: 1,
          sceneKind: 'broll',
          intervalClass: 'instrumental',
          requiresLipSync: false,
          editStartSec: 0,
          editEndSec: 6,
          genStartSec: 0,
          genEndSec: 6,
          syncOffsetSec: 0,
          flowPrompt: 'Wide architectural shot of empty terrace under brass stars.',
          ltxPrompt: '',
          veoPrompt: 'Slow tilt across empty illuminated terrace.',
          attributes: {
            sceneId: 'B01',
            category: 'NARRATIVE_BROLL',
            participants: [],
            instruments: [],
            referenceIds: ['ref-cenario-principal'],
            framing: 'Plano arquitetônico (sem lipsync)',
          },
        },
        {
          sceneId: 'B02',
          sceneNumber: 2,
          sceneKind: 'broll',
          intervalClass: 'instrumental',
          requiresLipSync: false,
          editStartSec: 6,
          editEndSec: 12,
          genStartSec: 6,
          genEndSec: 12,
          syncOffsetSec: 0,
          flowPrompt: 'Medium Shot of Daniel de Jesus [cantor] singing into microphone at downstage center.',
          ltxPrompt: '',
          veoPrompt: 'Vibrant shot of singer singing.',
          attributes: {
            sceneId: 'B02',
            category: 'NARRATIVE_BROLL',
            lyricExcerpt: 'Din, don, din, don! Os sinos vão tocar!',
            participants: ['Daniel de Jesus'],
            instruments: [],
            referenceIds: ['perm-cantor-daniel_de_jesus', 'ref-01-cantor', 'ref-microfone'],
            framing: 'Medium Shot (cintura para cima, rosto, boca e microfone visíveis)',
          },
        },
        {
          sceneId: 'B03',
          sceneNumber: 3,
          sceneKind: 'broll',
          intervalClass: 'instrumental',
          requiresLipSync: false,
          editStartSec: 12,
          editEndSec: 18,
          genStartSec: 12,
          genEndSec: 18,
          syncOffsetSec: 0,
          flowPrompt: 'Close-up of Caio Moreira playing sunburst acoustic guitar with drummer Felipe Rocha behind.',
          ltxPrompt: '',
          veoPrompt: 'Lateral dolly across band musicians playing.',
          attributes: {
            sceneId: 'B03',
            category: 'NARRATIVE_BROLL',
            participants: ['Caio Moreira', 'Felipe Rocha'],
            instruments: ['Violão acústico sunburst', 'Bateria acústica'],
            referenceIds: ['perm-musico-caio_moreira', 'ref-banda-02-caio_moreira'],
            framing: 'Plano Fechado Instrumental (Instrument & Hands Close-Up com bateria em profundidade)',
          },
        },
      ],
    })
    const frame2Path = path.join(tempRoot, 'legacy-frame-2.png')
    const frame3Path = path.join(tempRoot, 'legacy-frame-3.png')
    fs.writeFileSync(frame2Path, PNG_1X1)
    fs.writeFileSync(frame3Path, PNG_1X1)
    aiStudioRepository.saveSceneAsset({
      ownerUserId: owner,
      projectId: proj.id,
      runId: legacyRun.id,
      sceneNumber: 2,
      sceneId: 'B02',
      assetRole: 'frame_image',
      version: 1,
      localPath: frame2Path,
      relativePath: '06_Imagens/scene2.png',
      sha256: 'sha-frame-2',
      fileSize: PNG_1X1.length,
      mimeType: 'image/png',
      provider: 'google_flow_flowpilot',
      approvalStatus: 'approved',
    })
    aiStudioRepository.saveSceneAsset({
      ownerUserId: owner,
      projectId: proj.id,
      runId: legacyRun.id,
      sceneNumber: 3,
      sceneId: 'B03',
      assetRole: 'frame_image',
      version: 1,
      localPath: frame3Path,
      relativePath: '06_Imagens/scene3.png',
      sha256: 'sha-frame-3',
      fileSize: PNG_1X1.length,
      mimeType: 'image/png',
      provider: 'google_flow_flowpilot',
      approvalStatus: 'approved',
    })
    const nowIso = new Date().toISOString()
    aiStudioRepository.saveSceneFrameBatch({
      batchId: 'batch-legacy-broll-leak',
      ownerUserId: owner,
      projectId: proj.id,
      runId: legacyRun.id,
      authorizationId: 'auth-legacy',
      approvalMode: 'autonomous',
      status: 'paused',
      pauseReason: 'user',
      currentPhase: 'paused',
      currentSceneNumber: null,
      currentSceneId: null,
      nextSceneNumber: null,
      nextSceneId: null,
      currentStageLabel: 'Pausado pelo usuário',
      maxRetriesPerScene: 2,
      orderedSceneNumbers: [1, 2, 3],
      items: {
        '1': {
          sceneNumber: 1,
          sceneId: 'B01',
          category: 'NARRATIVE_BROLL',
          status: 'pending',
          videoStatus: 'waiting_approved_frame',
          attempts: 0,
          maxAttempts: 2,
          updatedAt: nowIso,
        },
        '2': {
          sceneNumber: 2,
          sceneId: 'B02',
          category: 'NARRATIVE_BROLL',
          status: 'approved',
          videoStatus: 'ready_to_generate',
          ltxPrepStatus: 'not_applicable',
          attempts: 1,
          maxAttempts: 2,
          updatedAt: nowIso,
        },
        '3': {
          sceneNumber: 3,
          sceneId: 'B03',
          category: 'NARRATIVE_BROLL',
          status: 'approved',
          videoStatus: 'ready_to_generate',
          ltxPrepStatus: 'not_applicable',
          attempts: 1,
          maxAttempts: 2,
          updatedAt: nowIso,
        },
      } as never,
      totalTargets: 3,
      completedCount: 2,
      generatedCount: 2,
      approvedCount: 2,
      rejectedCount: 0,
      pendingCount: 1,
      brollTotalScenes: 3,
      creditsUsedInBatch: 0,
      imagesGeneratedInBatch: 2,
      startedWithFreeModality: true,
      startedAt: nowIso,
      elapsedMs: 1000,
      lastResumedAt: null,
      pausedAt: nowIso,
      finishedAt: null,
      errorMessage: null,
      recentActivity: [],
      updatedAt: nowIso,
    } as never)
    aiStudioRepository.updateRunStatus(legacyRun.id, {
      productionState: 'paused',
      lastCheckpointStep: 'paused_by_user',
    })

    // Ao abrir/reconciliar a produção, as cenas #2 (cantor) e #3 (banda) são reclassificadas automaticamente
    const detail = orchestrator.getWorkspaceSnapshot(legacyRun.id, owner)
    expect(detail.run.productionState).toBe('paused')
    expect(detail.run.lastCheckpointStep).toBe('paused_by_user')

    const healed1 = detail.storyboardScenes.find((s) => s.sceneNumber === 1)!
    const healed2 = detail.storyboardScenes.find((s) => s.sceneNumber === 2)!
    const healed3 = detail.storyboardScenes.find((s) => s.sceneNumber === 3)!

    expect(healed1.sceneKind).toBe('broll')
    expect(healed1.attributes?.category).toBe('NARRATIVE_BROLL')

    expect(healed2.sceneKind).toBe('vocal_lipsync')
    expect(healed2.requiresLipSync).toBe(true)
    expect(healed2.attributes?.category).toBe('VOCAL_PERFORMANCE')
    expect(healed2.attributes?.videoEngine).toBe('comfy_ltx25')
    expect(healed2.veoPrompt).toBe('')
    expect(healed2.ltxPrompt.length).toBeGreaterThan(20)

    expect(healed3.sceneKind).toBe('vocal_lipsync')
    expect(healed3.requiresLipSync).toBe(false)
    expect(healed3.attributes?.category).toBe('INSTRUMENTAL_PERFORMANCE')
    expect(healed3.attributes?.videoEngine).toBe('comfy_ltx25')
    expect(healed3.veoPrompt).toBe('')
    expect(healed3.ltxPrompt.length).toBeGreaterThan(20)

    // Frames já aprovados permanecem 100% intactos, têm o sceneId atualizado para o novo ID da cena e o lote remove #2 e #3 da fila Veo
    const approvedFrames = detail.sceneAssets.filter((a) => a.assetRole === 'frame_image' && a.approvalStatus === 'approved')
    expect(approvedFrames.map((a) => a.sceneNumber).sort()).toEqual([2, 3])
    expect(approvedFrames.find((a) => a.sceneNumber === 2)?.sceneId).toBe(healed2.attributes?.sceneId)
    expect(approvedFrames.find((a) => a.sceneNumber === 3)?.sceneId).toBe(healed3.attributes?.sceneId)
    expect(detail.sceneFrameBatch?.items['2']?.category).toBe('VOCAL_PERFORMANCE')
    expect(detail.sceneFrameBatch?.items['2']?.videoStatus).toBe('not_applicable')
    expect(detail.sceneFrameBatch?.items['2']?.ltxPrepStatus).toBe('ready')
    expect(detail.sceneFrameBatch?.items['3']?.category).toBe('INSTRUMENTAL_PERFORMANCE')
    expect(detail.sceneFrameBatch?.items['3']?.videoStatus).toBe('not_applicable')
    expect(detail.sceneFrameBatch?.items['3']?.ltxPrepStatus).toBe('ready')
    expect(detail.sceneFrameBatch?.brollTotalScenes).toBe(1)

    // Trava em tempo de execução: tentativa manual de enviar cena de cantor/banda para Veo é bloqueada
    await expect(
      orchestrator.enqueueGeneration(legacyRun.id, owner, {
        kind: 'broll_video',
        sceneNumber: 2,
      }),
    ).rejects.toThrow(/BROLL_PERFORMANCE_SCENE_FORBIDDEN_ON_VEO/i)
  })

  it('auto-cura frame legado de cena já reclassificada (B02 -> I02) e libera envio ao ComfyUI sem LTX_FRAME_NOT_BOUND', async () => {
    const owner = 'local_default'
    const ch = channelRepository.create({
      name: 'Artista Reclassificado Comfy',
      channelType: 'music',
    })
    const projDir = path.join(tempRoot, 'proj-reclassified-comfy')
    fs.mkdirSync(path.join(projDir, '06_Imagens'), { recursive: true })
    const proj = projectRepository.create({
      name: 'Projeto Reclassificado Comfy',
      projectType: 'music',
      channelId: ch.id,
      projectFolderPath: projDir,
    })

    // Cria um WAV PCM 16-bit válido de 10s (16kHz mono) para recorte real pelo bindLtxSceneInputs
    const masterWavPath = path.join(projDir, 'master.wav')
    const sampleRate = 16000
    const totalSamples = sampleRate * 10
    const wavBuf = Buffer.alloc(44 + totalSamples * 2)
    wavBuf.write('RIFF', 0)
    wavBuf.writeUInt32LE(wavBuf.length - 8, 4)
    wavBuf.write('WAVEfmt ', 8)
    wavBuf.writeUInt32LE(16, 16)
    wavBuf.writeUInt16LE(1, 20)
    wavBuf.writeUInt16LE(1, 22)
    wavBuf.writeUInt32LE(sampleRate, 24)
    wavBuf.writeUInt32LE(sampleRate * 2, 28)
    wavBuf.writeUInt16LE(2, 32)
    wavBuf.writeUInt16LE(16, 34)
    wavBuf.write('data', 36)
    wavBuf.writeUInt32LE(totalSamples * 2, 40)
    fs.writeFileSync(masterWavPath, wavBuf)

    const track = insertTestMusicTrack({
      id: 'track-reclassified-comfy',
      projectId: proj.id,
      channelId: ch.id,
      name: 'master.wav',
      filePath: masterWavPath,
      duration: 10,
      cuts: [{ id: 'c1', start: 0, end: 10, label: 'Intro', source: 'auto', kind: 'banda' }],
      captions: [],
    })

    const run = aiStudioRepository.createRun({
      ownerUserId: owner,
      projectId: proj.id,
      channelId: ch.id,
      trackId: track.id,
      requestedFormat: 'hybrid',
      lipsyncWorkflowPreset: 'ltx-2.3-hq-a',
    })

    // Simula banco legado onde a cena #2 já foi reclassificada de B02 -> I02,
    // mas o frame aprovado em ai_studio_scene_assets permaneceu com scene_id = 'B02'.
    aiStudioRepository.saveStoryboardScenes({
      ownerUserId: owner,
      runId: run.id,
      projectId: proj.id,
      scenes: [
        {
          sceneId: 'I02',
          sceneNumber: 2,
          sceneKind: 'vocal_lipsync',
          intervalClass: 'instrumental',
          requiresLipSync: false,
          editStartSec: 4.39,
          editEndSec: 8.78,
          genStartSec: 3.74,
          genEndSec: 9.43,
          syncOffsetSec: 0.65,
          flowPrompt: 'Medium shot of drummer playing acoustic drum kit.',
          ltxPrompt: 'Drummer plays steady groove on acoustic drum kit with natural motion.',
          veoPrompt: '',
          attributes: {
            sceneId: 'I02',
            previousMisclassifiedSceneId: 'B02',
            category: 'INSTRUMENTAL_PERFORMANCE',
            videoEngine: 'comfy_ltx25',
            participants: ['Felipe Rocha'],
            instruments: ['Bateria acústica'],
          },
        },
      ],
    })

    const framePath = path.join(projDir, '06_Imagens', 'B02_frame_v1.png')
    fs.writeFileSync(framePath, PNG_1X1)
    const frameSha = crypto.createHash('sha256').update(PNG_1X1).digest('hex')
    const savedFrame = aiStudioRepository.saveSceneAsset({
      ownerUserId: owner,
      projectId: proj.id,
      runId: run.id,
      sceneNumber: 2,
      sceneId: 'B02',
      assetRole: 'frame_image',
      version: 1,
      localPath: framePath,
      relativePath: '06_Imagens/B02_frame_v1.png',
      sha256: frameSha,
      fileSize: PNG_1X1.length,
      mimeType: 'image/png',
      provider: 'google_flow_flowpilot',
      approvalStatus: 'approved',
    })

    const orchestrator = new AiStudioProductionOrchestrator({
      executor: new AtlasToolsExecutor(),
    })

    // 1. preparePerformanceBatchPlan NÃO pode bloquear I02 com LTX_FRAME_NOT_BOUND e deve rebindar o frame no SQLite
    const plan = await orchestrator.preparePerformanceBatchPlan(run.id, owner)
    expect(plan.blocked).toEqual([])
    expect(plan.ready.map((r) => r.sceneId)).toEqual(['I02'])
    expect(aiStudioRepository.getSceneAsset(savedFrame.id)?.sceneId).toBe('I02')

    // 2. Enfileiramento no lote ComfyUI (enqueueLipsyncBatch) também funciona mesmo se o frame voltar a ter scene_id legado
    activeDb!
      .prepare('UPDATE ai_studio_scene_assets SET scene_id = ? WHERE id = ?')
      .run('B02', savedFrame.id)
    const enqueueBatchSpy = vi
      .spyOn((orchestrator as unknown as { comfyCoordinator: { enqueueProjectBatch: (...args: unknown[]) => unknown } }).comfyCoordinator, 'enqueueProjectBatch')
      .mockReturnValue({
        id: 'comfy-q-1',
        status: 'queued',
        payload: { batchRequestId: 'batch-1', scenes: [{ sceneNumber: 2, sceneId: 'I02' }] },
      })
    const batchRes = await orchestrator.enqueueLipsyncBatch(run.id, owner, {
      sceneNumbers: [2],
      workflowPreset: 'ltx-2.3-hq-a',
    })
    expect(batchRes.sceneCount).toBe(1)
    expect(enqueueBatchSpy).toHaveBeenCalledTimes(1)
    expect(aiStudioRepository.getSceneAsset(savedFrame.id)?.sceneId).toBe('I02')

    // RunPod automático: até 3 cenas ao mesmo tempo. Link do usuário (túnel): 1 cena por vez.
    expect(batchRes.maxConcurrency).toBe(3)
    expect((enqueueBatchSpy.mock.calls[0]![0] as { maxConcurrency: number }).maxConcurrency).toBe(3)
    const ownRes = await orchestrator.enqueueLipsyncBatch(run.id, owner, {
      sceneNumbers: [2],
      workflowPreset: 'ltx-2.3-hq-a',
      comfyBaseUrl: 'https://silly-bikes-bake.loca.lt',
    })
    expect(ownRes.maxConcurrency).toBe(1)
    const ownCall = enqueueBatchSpy.mock.calls[1]![0] as { maxConcurrency: number; comfyBaseUrl?: string }
    expect(ownCall.maxConcurrency).toBe(1)
    expect(ownCall.comfyBaseUrl).toBe('https://silly-bikes-bake.loca.lt')
  })
})
