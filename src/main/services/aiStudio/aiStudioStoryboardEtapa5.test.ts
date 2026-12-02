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
})
