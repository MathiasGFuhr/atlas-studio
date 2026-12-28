import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppDatabase } from '../../db/database'
import type { FlowMusicPlan } from '../../../shared/flowMusic'

let activeDb: AppDatabase
let tempDir = ''

vi.mock('../../db/database', () => ({
  getDb: () => activeDb,
  requestDatabasePersistSoon: () => true,
  flushDatabasePersist: () => undefined,
}))

import { createIsolatedTestDb } from '../aiStudio/aiStudioTestDb'
import { channelRepository } from '../../repositories/channelRepository'
import { editorRepository } from '../../repositories/editorRepository'
import { flowImagesRegistry } from '../../repositories/flowImagesRegistry'
import { flowVideoRepository } from '../../repositories/flowVideoRepository'
import { lipSyncRefRepository } from '../../repositories/lipSyncRefRepository'
import { projectRepository } from '../../repositories/projectRepository'
import { planComfyScenes } from '../../../shared/comfy'
import { isLiveDirectorLayerBBatch } from '../comfy/outputDir'
import { setNeuralEnabled } from '../neural/NeuralAccessPolicy'
import { saveNeuralChatMemory, sendNeuralChat } from '../neural/NeuralChatService'
import { createNeuralMemory, reviewNeuralMemory } from '../neural/NeuralMemoryLibrary'
import {
  applyLiveDirectorContinuityLock,
  assembleLiveDirectorEditorTimeline,
  listLiveDirectorSceneTakes,
  generateLiveDirectorSceneTakes,
  selectLiveDirectorSceneTake,
  classifyLiveDirectorCrowdGeometry,
  deleteLiveDirectorShow,
  exportLiveDirectorDualAudios,
  generateLiveDirectorDirection,
  getLiveDirectorNeuralPanel,
  getLiveDirectorWorkspace,
  isLiveDirectorManagedProject,
  prepareLiveDirectorInstrumental,
  prepareLiveDirectorLipSyncQueue,
  proposeLiveDirectorConcepts,
  refineLiveDirectorScene,
  readNeuralMemoriesForShow,
  reviewLiveDirectorNeuralRule,
  saveLiveDirectorNeuralRule,
  saveLiveDirectorPlan,
  sendLiveDirectorToFlow,
  syncLiveDirectorFlowOutputs,
  type LiveDirectorRuntimeDeps,
} from './LiveDirectorService'
import { resolveLiveDirectorComfyIngestTarget } from './liveDirectorEditorTracks'
import {
  diagnoseLiveDirectorLipSyncFraming,
  inferLiveDirectorCutVocalists,
  isLiveDirectorDistantWideCamera,
  isLiveDirectorLipSyncTooFarScene,
  replaceLiveDirectorMulticamHeader,
  resolveLiveDirectorPerformanceRig,
  sanitizeLiveDirectorSingleFrameVideoPrompt,
  tightenLiveDirectionForLipSync,
  validateLiveDirectionPlan,
} from '../../../shared/liveDirector/contracts'

function sampleMusicPlan(projectId: string, trackId = 'trk-1'): FlowMusicPlan {
  return {
    id: 'mplan-1',
    projectId,
    trackId,
    trackName: 'Show ao Vivo.mp3',
    durationSec: 20,
    bpm: 118,
    language: 'pt',
    maxCutSec: 8,
    sourceFingerprint: 'fp-1',
    createdAt: '2026-12-19T23:00:00.000Z',
    modelUsed: 'whisper',
    detail: null,
    cuts: [
      {
        sceneNumber: 1,
        label: 'Intro',
        section: 'Intro',
        intervalClass: 'instrumental',
        requiresLipSync: false,
        editStart: 0,
        editEnd: 6,
        editDuration: 6,
        editStartSec: 0,
        editEndSec: 6,
        editDurationSec: 6,
        genStart: 0,
        genEnd: 6,
        genDuration: 6,
        genStartSec: 0,
        genEndSec: 6,
        genDurationSec: 6,
        availablePreMarginSec: 0,
        availablePostMarginSec: 0,
        appliedPreMarginSec: 0,
        appliedPostMarginSec: 0,
        syncOffsetSec: 0,
        editorialLyricExcerpt: '',
        generationMarginLyrics: { preMarginWindowSec: [0, 0], postMarginWindowSec: [6, 6], preMarginText: '', postMarginText: '' },
      },
      {
        sceneNumber: 2,
        label: 'Verso 1',
        section: 'Verso 1',
        intervalClass: 'lead_vocal',
        requiresLipSync: true,
        editStart: 6,
        editEnd: 13,
        editDuration: 7,
        editStartSec: 6,
        editEndSec: 13,
        editDurationSec: 7,
        genStart: 6,
        genEnd: 13,
        genDuration: 7,
        genStartSec: 6,
        genEndSec: 13,
        genDurationSec: 7,
        availablePreMarginSec: 0,
        availablePostMarginSec: 0,
        appliedPreMarginSec: 0,
        appliedPostMarginSec: 0,
        syncOffsetSec: 0,
        editorialLyricExcerpt: 'A noite acende no palco',
        generationMarginLyrics: { preMarginWindowSec: [6, 6], postMarginWindowSec: [13, 13], preMarginText: '', postMarginText: '' },
      },
      {
        sceneNumber: 3,
        label: 'Refrão',
        section: 'Refrão',
        intervalClass: 'lead_vocal',
        requiresLipSync: true,
        editStart: 13,
        editEnd: 20,
        editDuration: 7,
        editStartSec: 13,
        editEndSec: 20,
        editDurationSec: 7,
        genStart: 13,
        genEnd: 20,
        genDuration: 7,
        genStartSec: 13,
        genEndSec: 20,
        genDurationSec: 7,
        availablePreMarginSec: 0,
        availablePostMarginSec: 0,
        appliedPreMarginSec: 0,
        appliedPostMarginSec: 0,
        syncOffsetSec: 0,
        editorialLyricExcerpt: 'Canta comigo essa canção',
        generationMarginLyrics: { preMarginWindowSec: [13, 13], postMarginWindowSec: [20, 20], preMarginText: '', postMarginText: '' },
      },
    ],
  }
}

describe('LiveDirectorService — direção em duas camadas (100% LipSync + B-rolls de show)', () => {
  beforeEach(async () => {
    activeDb = await createIsolatedTestDb()
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-live-director-'))
  })

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true })
  })

  it('propõe conceitos usando memórias confirmadas do Neural e gera direção com 100% Camada A + B-rolls na Camada B', async () => {
    const project = projectRepository.create({ name: 'Show Country Rock', projectType: 'music', channelId: null })
    setNeuralEnabled('owner-a', { expectedAccountId: 'owner-a', enabled: true })
    const mem = createNeuralMemory('owner-a', {
      expectedAccountId: 'owner-a',
      scope: 'user',
      targetId: null,
      title: 'Paleta de show',
      category: 'Iluminação',
      text: 'Preferir contraluz dourado quente no refrão.',
    })
    reviewNeuralMemory('owner-a', {
      expectedAccountId: 'owner-a',
      memoryId: mem.id,
      expectedRevision: mem.revision,
      decision: 'confirmed',
    })

    const runAuthorizedPrompt = vi
      .fn()
      .mockResolvedValueOnce({
        text: JSON.stringify({
          proposals: [
            {
              title: 'Arena Noturna Âmbar',
              venue: 'Palco aberto elevado com passarela central e plateia iluminada',
              atmosphere: 'Energia country rock ao vivo',
              wardrobeSummary: 'Jaqueta de couro escura e botas',
              bandLineup: 'Cantora principal, guitarrista, baixista e baterista',
              lightingPalette: 'Âmbar dourado quente e contra-luzes ciano',
              suggestedReferences: [
                { role: 'stage', label: 'Palco principal', prompt: 'Wide photorealistic concert stage with catwalk and warm amber lights' },
                { role: 'singer', label: 'Cantora no palco', prompt: 'Lead singer portrait on concert stage in dark leather jacket' },
              ],
            },
          ],
        }),
      })
      .mockResolvedValueOnce({
        text: JSON.stringify({
          showArcSummary: 'Abertura ampla no palco, verso íntimo e refrão explosivo com plateia cantando.',
          layerA: [
            {
              cutNumber: 1,
              framing: 'Wide stage',
              cameraAngle: 'Low front',
              cameraMotion: 'Slow crane in',
              performerAction: 'Banda abre o show',
              stageState: 'Banda posicionada no piso do palco',
              lightingCue: 'Luz âmbar suave subindo',
              referenceIds: [],
              imagePrompt: 'Wide concert stage opening shot with band on stage deck',
              videoPrompt: 'Slow crane pushing into band performing opening riff',
            },
            {
              cutNumber: 2,
              framing: 'Medium close-up',
              cameraAngle: 'Eye-level',
              cameraMotion: 'Gentle push-in',
              performerAction: 'Cantora olha a plateia cantando o verso',
              stageState: 'Cantora no centro frontal do palco',
              lightingCue: 'Key light âmbar quente no rosto',
              referenceIds: [],
              imagePrompt: 'Medium close-up of lead singer singing into microphone on stage',
              videoPrompt: 'Expressive vocal lipsync with subtle handheld camera',
            },
            {
              cutNumber: 3,
              framing: 'Close-up',
              cameraAngle: 'Slight low angle',
              cameraMotion: 'Dynamic tracking',
              performerAction: 'Refrão intenso chamando o público',
              stageState: 'Cantora na frente do palco, guitarrista ao lado direito',
              lightingCue: 'Contraluz dourado forte pulsando no refrão',
              referenceIds: [],
              imagePrompt: 'Dynamic close-up of lead singer belting chorus under golden backlights',
              videoPrompt: 'Energetic chorus performance with golden backlight flare',
            },
          ],
          layerB: [
            {
              startSec: 9,
              endSec: 12,
              kind: 'guitar_solo',
              title: 'Guitarrista avançando no palco',
              actionDescription: 'Guitarrista caminha até a borda do palco interagindo com os fãs',
              cameraMotion: 'Tracking lateral',
              stageStateSync: 'Guitarrista na borda direita do palco',
              lightingCueSync: 'Key light âmbar quente',
              engine: 'comfy_music_broll',
              referenceIds: [],
              imagePrompt: 'Guitarist leaning toward crowd at the edge of raised concert stage',
              videoPrompt: 'Guitarist playing passionately as camera glides along stage edge',
            },
            {
              startSec: 15,
              endSec: 18,
              kind: 'fan_reaction',
              title: 'Fã fazendo coração com as mãos',
              actionDescription: 'Fã na primeira fila canta junto e faz coração com as mãos para o palco',
              cameraMotion: 'Handheld crowd pan',
              stageStateSync: 'Plateia à frente do palco elevado',
              lightingCueSync: 'Contraluz dourado forte pulsando no refrão',
              engine: 'atlas_flow',
              referenceIds: [],
              imagePrompt: 'Concert fan in front row smiling and making heart gesture with hands under warm golden stage spill',
              videoPrompt: 'Joyful fan singing along and making heart sign in concert crowd',
            },
          ],
        }),
      })
      .mockResolvedValueOnce({
        text: JSON.stringify({
          title: 'Plateia inteira cantando o refrão',
          actionDescription: 'Mar de braços erguidos cantando o refrão com luzes douradas',
          cameraMotion: 'Crane sweep over crowd',
          stageState: 'Plateia iluminada pelo palco',
          lightingCue: 'Contraluz dourado explosivo',
          imagePrompt: 'Wide cinematic shot of concert crowd singing with hands raised in golden light',
          videoPrompt: 'Sweeping crane shot over singing audience',
        }),
      })

    const sendToFlowBatch = vi.fn().mockReturnValue({ batchId: 'batch-1', sceneCount: 5 })
    const deps: LiveDirectorRuntimeDeps = {
      getUserDataDir: () => tempDir,
      readMusicPlan: (pid, tid) => sampleMusicPlan(pid, tid),
      resolveOwner: async () => 'owner-a',
      claudeService: {
        getStatus: () => ({ connected: true, activeModality: 'claude_cli', message: 'Conectado' } as never),
        runAuthorizedPrompt,
      },
      sendToFlowBatch,
    }

    const withConcepts = await proposeLiveDirectorConcepts(
      { projectId: project.id, trackId: 'trk-1', provider: 'claude', userBrief: 'Show country rock' },
      deps,
    )
    expect(withConcepts.plan.conceptProposals).toHaveLength(1)
    expect(String(runAuthorizedPrompt.mock.calls[0]?.[0]?.prompt)).toContain('contraluz dourado quente')

    const proposal = withConcepts.plan.conceptProposals[0]!
    saveLiveDirectorPlan(
      project.id,
      {
        ...withConcepts.plan,
        concept: {
          id: proposal.id,
          title: proposal.title,
          venue: proposal.venue,
          atmosphere: proposal.atmosphere,
          wardrobeSummary: proposal.wardrobeSummary,
          bandLineup: proposal.bandLineup,
          lightingPalette: proposal.lightingPalette,
          userBrief: 'Show country rock',
          approved: true,
        },
        references: proposal.suggestedReferences.map((r, i) => ({
          id: `ref-${i + 1}`,
          role: r.role,
          label: r.label,
          prompt: r.prompt,
          filePath: null,
          source: 'flow_planned',
          approved: true,
        })),
      },
      deps,
    )

    const directed = await generateLiveDirectorDirection(
      { projectId: project.id, trackId: 'trk-1', provider: 'claude' },
      deps,
    )
    expect(directed.plan.direction?.validation.valid).toBe(true)
    expect(directed.plan.direction?.validation.layerACoveragePct).toBe(100)
    expect(directed.plan.direction?.layerA).toHaveLength(3)
    expect(directed.plan.direction?.layerA.filter((s) => s.requiresLipSync)).toHaveLength(2)
    expect(directed.plan.direction?.layerB).toHaveLength(2)
    expect(directed.plan.direction?.neuralMemoriesUsed).toBe(1)
    // Garante trava de continuidade física exclusiva do Live Director aplicada nos prompts da Camada A (sem "not its cast").
    expect(directed.plan.direction?.layerA[1]?.imagePrompt).toContain('LIVE CONCERT CONTINUITY LOCK')
    expect(directed.plan.direction?.layerA[1]?.imagePrompt).not.toContain('not its cast')

    // Ajuste cirúrgico em 1 única cena da Camada B preserva a Camada A e a outra cena B intactas.
    const targetB = directed.plan.direction!.layerB[1]!
    const refined = await refineLiveDirectorScene(
      {
        projectId: project.id,
        provider: 'claude',
        layer: 'B',
        sceneId: targetB.id,
        instruction: 'Trocar para plano aberto da plateia inteira cantando',
      },
      deps,
    )
    expect(refined.plan.direction?.layerB[1]?.title).toBe('Plateia inteira cantando o refrão')
    expect(refined.plan.direction?.layerB[0]?.title).toBe('Guitarrista avançando no palco')

    // Envio somente imagem para Atlas Flow (Gate "Frames Primeiro").
    const sent = await sendLiveDirectorToFlow({ projectId: project.id, target: 'all_frames' }, deps)
    expect(sendToFlowBatch).toHaveBeenCalledTimes(1)
    expect(sent.batchId).toBe('batch-1')
    expect(sent.plan.flowLinks.framesBatchId).toBe('batch-1')
    expect(sent.plan.direction?.layerA.every((s) => s.frameStatus === 'sent_to_flow')).toBe(true)

    const reloaded = await getLiveDirectorWorkspace(project.id, deps)
    expect(reloaded.plan.direction?.layerB[1]?.title).toBe('Plateia inteira cantando o refrão')
    expect(reloaded.plan.direction?.layerA[0]?.audioSource).toBe('original_master')
    expect(reloaded.plan.direction?.layerB[0]?.audioSource).toBe('instrumental_no_vocals')
  })

  it('prepara Áudio 2 sem vocal (upload ou Demucs) e exporta pastas separadas sem vazar áudio vocal para Camada B', async () => {
    const projectDir = path.join(tempDir, 'projeto-show')
    fs.mkdirSync(projectDir, { recursive: true })
    const masterPath = path.join(projectDir, 'musica-original.wav')
    const instPath = path.join(projectDir, 'musica-sem-vocal.wav')
    fs.writeFileSync(masterPath, Buffer.alloc(256, 1))
    fs.writeFileSync(instPath, Buffer.alloc(256, 2))

    const project = projectRepository.create({
      name: 'Show Dual Audio',
      projectType: 'music',
      channelId: null,
      projectFolderPath: projectDir,
    })
    const trackId = 'trk-dual-1'
    const now = new Date().toISOString()
    activeDb
      .prepare(
        `INSERT INTO music_tracks
          (id, project_id, channel_id, name, original_path, preview_path, duration, cut_mode, cuts_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(trackId, project.id, null, 'Musica Original', masterPath, masterPath, 20, 'manual', '[]', now, now)
    const track = { id: trackId }

    const exportedSlices: Array<{ sourcePath: string; targetPath: string }> = []
    const deps: LiveDirectorRuntimeDeps = {
      getUserDataDir: () => tempDir,
      readMusicPlan: (pid, tid) => sampleMusicPlan(pid, tid),
      checkDemucsAvailable: async () => false,
      probeDuration: async () => 20,
      exportWavSlice: async ({ sourcePath, targetPath }) => {
        exportedSlices.push({ sourcePath, targetPath })
        fs.writeFileSync(targetPath, Buffer.from('wav-stub'))
      },
      claudeService: {
        getStatus: () => ({ connected: true, activeModality: 'claude_cli', message: 'Conectado' } as never),
        runAuthorizedPrompt: vi.fn().mockResolvedValue({
          text: JSON.stringify({
            showArcSummary: 'Show dual-audio',
            layerA: [
              { cutNumber: 1, framing: 'Wide', cameraAngle: 'Front', cameraMotion: 'Push', performerAction: 'Intro', stageState: 'Palco', lightingCue: 'Âmbar', referenceIds: [], imagePrompt: 'Stage wide', videoPrompt: 'Push in' },
              { cutNumber: 2, framing: 'MCU', cameraAngle: 'Front', cameraMotion: 'Steady', performerAction: 'Verso', stageState: 'Centro', lightingCue: 'Âmbar', referenceIds: [], imagePrompt: 'Singer MCU', videoPrompt: 'Singing' },
              { cutNumber: 3, framing: 'CU', cameraAngle: 'Front', cameraMotion: 'Track', performerAction: 'Refrão', stageState: 'Frente', lightingCue: 'Dourado', referenceIds: [], imagePrompt: 'Singer CU', videoPrompt: 'Chorus' },
            ],
            layerB: [
              { startSec: 8, endSec: 12, kind: 'guitar_solo', title: 'Guitarra no verso', actionDescription: 'Solo curto de guitarra', cameraMotion: 'Orbit', stageStateSync: 'Direita', lightingCueSync: 'Âmbar', engine: 'comfy_music_broll', referenceIds: [], imagePrompt: 'Guitar close-up', videoPrompt: 'Playing guitar' },
            ],
          }),
        }),
      },
    }

    const base = await getLiveDirectorWorkspace(project.id, deps)
    saveLiveDirectorPlan(
      project.id,
      {
        ...base.plan,
        trackId: track.id,
        concept: {
          id: 'c1',
          title: 'Show',
          venue: 'Palco',
          atmosphere: 'Ao vivo',
          wardrobeSummary: 'Couro',
          bandLineup: 'Banda completa',
          lightingPalette: 'Âmbar',
          userBrief: '',
          approved: true,
        },
      },
      deps,
    )
    await generateLiveDirectorDirection({ projectId: project.id, trackId: track.id, provider: 'claude' }, deps)

    // Sem Áudio 2 ainda: nunca usa o Áudio 1 vocal para a Camada B.
    const exportBefore = await exportLiveDirectorDualAudios({ projectId: project.id, trackId: track.id }, deps)
    expect(exportBefore.usedInstrumental).toBe(false)
    expect(exportBefore.layerACount).toBe(3)
    expect(exportBefore.layerBCount).toBe(0)
    expect(exportedSlices.every((s) => s.sourcePath === masterPath)).toBe(true)

    // Vincula Áudio 2 sem vocal por upload (copiado para pasta de stems reproduzível via atlas-media://) e exporta as duas pastas sincronizadas.
    const withInst = await prepareLiveDirectorInstrumental(
      { projectId: project.id, trackId: track.id, uploadedFilePath: instPath },
      deps,
    )
    expect(withInst.plan.instrumentalAudio.status).toBe('ready')
    expect(withInst.plan.instrumentalAudio.source).toBe('uploaded')
    const copiedInstPath = withInst.plan.instrumentalAudio.filePath!
    expect(copiedInstPath.replace(/\\/g, '/')).toContain('/music-intelligence/stems/uploaded/')
    expect(fs.existsSync(copiedInstPath)).toBe(true)

    exportedSlices.length = 0
    const exportDual = await exportLiveDirectorDualAudios({ projectId: project.id, trackId: track.id }, deps)
    expect(exportDual.usedInstrumental).toBe(true)
    expect(exportDual.layerACount).toBe(3)
    expect(exportDual.layerBCount).toBe(1)
    expect(exportedSlices.filter((s) => s.sourcePath === masterPath)).toHaveLength(3)
    expect(exportedSlices.filter((s) => s.sourcePath === copiedInstPath)).toHaveLength(1)
    expect(fs.existsSync(path.join(exportDual.exportDir, 'manifesto.json'))).toBe(true)
  })

  it('isola memórias de outro cantor e reconhece BandSheet + tatuagens do perfil oficial mesmo sem band_members_json', async () => {
    const now = new Date().toISOString()
    activeDb
      .prepare('INSERT INTO channels (id, name, created_at, updated_at) VALUES (?, ?, ?, ?)')
      .run('ch-daniel', 'Daniel de Jesus', now, now)
    activeDb
      .prepare('INSERT INTO channels (id, name, created_at, updated_at) VALUES (?, ?, ?, ?)')
      .run('ch-artur', 'Artur Dornelles', now, now)

    const charSheetPath = path.join(tempDir, 'artur-char.png')
    const bandSheetPath = path.join(tempDir, 'artur-band.png')
    fs.writeFileSync(charSheetPath, Buffer.from('png-char'))
    fs.writeFileSync(bandSheetPath, Buffer.from('png-band'))

    activeDb
      .prepare(
        `INSERT INTO artist_profiles
          (id, channel_id, stage_name, facial_identity_notes, body_and_age_notes, distinctive_marks, base_photo_paths_json, band_members_json, identity_payload_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        'prof-artur',
        'ch-artur',
        'Artur Dornelles',
        'Barba longa grisalha e olhar sereno',
        'Homem de 55 anos, porte robusto',
        'Tatuagem de cruz e pássaros no lado esquerdo do pescoço (NUNCA espelhar)',
        '[]',
        '[]',
        JSON.stringify({
          formationType: 'band',
          permanentCharacterSheetPath: charSheetPath,
          permanentBandSheetPath: bandSheetPath,
        }),
        now,
        now,
      )

    setNeuralEnabled('owner-a', { expectedAccountId: 'owner-a', enabled: true })
    const danielMem = createNeuralMemory('owner-a', {
      expectedAccountId: 'owner-a',
      scope: 'user',
      targetId: null,
      title: 'Continuidade visual de Daniel de Jesus',
      category: 'Figurino',
      text: 'Manter jaqueta azul-petróleo e violoncelo de Daniel de Jesus.',
    })
    reviewNeuralMemory('owner-a', {
      expectedAccountId: 'owner-a',
      memoryId: danielMem.id,
      expectedRevision: danielMem.revision,
      decision: 'confirmed',
    })
    const genericMem = createNeuralMemory('owner-a', {
      expectedAccountId: 'owner-a',
      scope: 'user',
      targetId: null,
      title: 'Luz natural ao entardecer',
      category: 'Iluminação',
      text: 'Evitar néon artificial exagerado em shows abertos.',
    })
    reviewNeuralMemory('owner-a', {
      expectedAccountId: 'owner-a',
      memoryId: genericMem.id,
      expectedRevision: genericMem.revision,
      decision: 'confirmed',
    })

    const project = projectRepository.create({
      name: 'Meu Filho Voltou',
      projectType: 'music',
      channelId: 'ch-artur',
    })

    const runAuthorizedPrompt = vi.fn().mockResolvedValue({
      text: JSON.stringify({
        proposals: [
          {
            title: 'Campo Aberto ao Entardecer',
            venue: 'Gramado amplo no final da tarde',
            atmosphere: 'Show orgânico ao ar livre',
            wardrobeSummary: 'Colete de couro escuro preservando tatuagens no braço e pescoço',
            bandLineup: 'Artur Dornelles e banda oficial conforme BandSheet anexada',
            lightingPalette: 'Luz dourada natural de fim de tarde',
            suggestedReferences: [
              { role: 'singer', label: 'Artur Dornelles no palco', prompt: 'Photorealistic live concert still of Artur Dornelles matching CharacterSheet' },
            ],
          },
        ],
      }),
    })

    const deps: LiveDirectorRuntimeDeps = {
      getUserDataDir: () => tempDir,
      readMusicPlan: (pid, tid) => sampleMusicPlan(pid, tid),
      resolveOwner: async () => 'owner-a',
      checkDemucsAvailable: async () => false,
      claudeService: {
        getStatus: () => ({ connected: true, activeModality: 'claude_cli', message: 'Conectado' } as never),
        runAuthorizedPrompt,
      },
    }

    const ws = await getLiveDirectorWorkspace(project.id, deps)
    expect(ws.artistCast?.stageName).toBe('Artur Dornelles')
    expect(ws.artistCast?.formationType).toBe('band')
    expect(ws.artistCast?.bandSheetPath).toBe(bandSheetPath)
    expect(ws.artistCast?.distinctiveMarks).toContain('cruz e pássaros')
    expect(ws.neuralConfirmedCount).toBe(1)

    await proposeLiveDirectorConcepts(
      { projectId: project.id, trackId: 'trk-1', provider: 'claude', userBrief: 'um gramado verde ao final do dia' },
      deps,
    )

    const sentPrompt = String(runAuthorizedPrompt.mock.calls[0]?.[0]?.prompt ?? '')
    expect(sentPrompt).toContain('Artur Dornelles')
    expect(sentPrompt).toContain('cruz e pássaros')
    expect(sentPrompt).toContain('BANDSHEET OFICIAL ANEXADA')
    expect(sentPrompt).toContain('CharacterSheet do Microfone Personalizado')
    expect(sentPrompt).toContain('Cenário / Local do Show')
    expect(sentPrompt).toContain('Palco Completo com Todos')
    expect(sentPrompt).toContain('Evitar néon artificial exagerado')
    expect(sentPrompt).not.toContain('Daniel de Jesus')
    expect(sentPrompt).not.toContain('artista solo')
  })

  it('separa envio em 2 passos: 1º Sheets + Cenário (Cantor Look + Banda Look + Microfone + Cenário vazio) e 2º Palco com Todos', async () => {
    const project = projectRepository.create({ name: 'Show Kit Sheets', projectType: 'music', channelId: null })
    const sendToFlowBatch = vi
      .fn()
      .mockReturnValueOnce({ batchId: 'b-sheets', sceneCount: 4 })
      .mockReturnValueOnce({ batchId: 'b-stage', sceneCount: 1 })
    const deps: LiveDirectorRuntimeDeps = {
      getUserDataDir: () => tempDir,
      readMusicPlan: (pid, tid) => sampleMusicPlan(pid, tid),
      checkDemucsAvailable: async () => false,
      sendToFlowBatch,
    }

    const base = await getLiveDirectorWorkspace(project.id, deps)
    saveLiveDirectorPlan(
      project.id,
      {
        ...base.plan,
        references: [
          { id: 'r1', role: 'singer', label: 'CharacterSheet Cantor Look', prompt: 'Singer turnaround white bg', filePath: null, source: 'flow_planned', approved: false },
          { id: 'r2', role: 'band', label: 'CharacterSheet Banda Look', prompt: 'Band turnaround white bg', filePath: null, source: 'flow_planned', approved: false },
          { id: 'r3', role: 'microphone', label: 'CharacterSheet Microfone', prompt: 'Custom mic only on pure white studio background', filePath: null, source: 'flow_planned', approved: false },
          { id: 'r4', role: 'venue', label: 'Cenário / Local do Show', prompt: 'Empty outdoor concert venue stage architecture at sunset', filePath: null, source: 'flow_planned', approved: false },
          { id: 'r5', role: 'stage', label: 'Palco com Todos', prompt: 'Wide concert stage with singer, band and crowd', filePath: null, source: 'flow_planned', approved: false },
        ],
      },
      deps,
    )

    const sheetsRes = await sendLiveDirectorToFlow({ projectId: project.id, target: 'references_sheets' }, deps)
    expect(sheetsRes.sceneCount).toBe(4)
    const sheetEntries = sendToFlowBatch.mock.calls[0]?.[0]?.entries ?? []
    expect(sheetEntries).toHaveLength(4)
    // Microfone em fundo branco e Cenário base recebem explicitamente 0 referências humanas.
    expect(sheetEntries[2]?.refOverrides?.includeIds).toEqual([])
    expect(sheetEntries[3]?.refOverrides?.includeIds).toEqual([])

    const stageRes = await sendLiveDirectorToFlow({ projectId: project.id, target: 'references_stage' }, deps)
    expect(stageRes.sceneCount).toBe(1)
    const stageEntries = sendToFlowBatch.mock.calls[1]?.[0]?.entries ?? []
    expect(stageEntries).toHaveLength(1)
    expect(stageEntries[0]?.imagePrompt).toContain('Wide concert stage')
  })

  it('sincroniza imagens aprovadas no Estúdio Flow embutido de volta para referências e frames das Camadas A e B', async () => {
    const project = projectRepository.create({ name: 'Show Embutido', projectType: 'music', channelId: null })
    const refImg = path.join(tempDir, 'ref-palco.png')
    const frameAImg = path.join(tempDir, 'frame-a1.png')
    const frameBImg = path.join(tempDir, 'frame-b1.png')
    fs.writeFileSync(refImg, Buffer.from('png-ref'))
    fs.writeFileSync(frameAImg, Buffer.from('png-a1'))
    fs.writeFileSync(frameBImg, Buffer.from('png-b1'))

    const sendToFlowBatch = vi
      .fn()
      .mockReturnValueOnce({ batchId: 'batch-refs', sceneCount: 1 })
      .mockReturnValueOnce({ batchId: 'batch-frames', sceneCount: 2 })

    const baseDeps: LiveDirectorRuntimeDeps = {
      getUserDataDir: () => tempDir,
      readMusicPlan: (pid, tid) => sampleMusicPlan(pid, tid),
      checkDemucsAvailable: async () => false,
      sendToFlowBatch,
    }

    const base = await getLiveDirectorWorkspace(project.id, baseDeps)
    saveLiveDirectorPlan(
      project.id,
      {
        ...base.plan,
        durationSec: 20,
        concept: {
          id: 'c-1',
          title: 'Show ao Vivo',
          venue: 'Palco aberto',
          atmosphere: 'Ao vivo',
          wardrobeSummary: 'Couro',
          bandLineup: 'Banda completa',
          lightingPalette: 'Âmbar',
          userBrief: '',
          approved: true,
        },
        references: [
          {
            id: 'ref-stage-1',
            role: 'stage',
            label: 'Palco principal',
            prompt: 'Wide concert stage at sunset',
            filePath: null,
            source: 'flow_planned',
            approved: false,
          },
        ],
        direction: {
          generatedAt: new Date().toISOString(),
          provider: 'claude',
          showArcSummary: 'Show em 2 camadas',
          neuralMemoriesUsed: 0,
          antiRepetitionNote: '',
          approved: false,
          layerA: [
            {
              id: 'layerA-1',
              cutNumber: 1,
              startSec: 0,
              endSec: 20,
              durationSec: 20,
              section: 'Verso',
              intervalClass: 'lead_vocal',
              requiresLipSync: true,
              lyricExcerpt: 'Canta comigo',
              framing: 'MCU',
              cameraAngle: 'Front',
              cameraMotion: 'Push',
              performerAction: 'Canta',
              stageState: 'Centro',
              lightingCue: 'Âmbar',
              referenceIds: ['ref-stage-1'],
              imagePrompt: 'Lead singer MCU on stage',
              videoPrompt: 'Singing into mic',
              audioSource: 'original_master',
              frameStatus: 'pending',
              approved: false,
            },
          ],
          layerB: [
            {
              id: 'layerB-1',
              index: 1,
              startSec: 5,
              endSec: 9,
              durationSec: 4,
              kind: 'guitar_solo',
              title: 'Solo guitarra',
              actionDescription: 'Guitarrista toca',
              cameraMotion: 'Track',
              stageStateSync: 'Direita',
              lightingCueSync: 'Âmbar',
              engine: 'comfy_music_broll',
              audioSource: 'instrumental_no_vocals',
              referenceIds: ['ref-stage-1'],
              imagePrompt: 'Guitarist close-up',
              videoPrompt: 'Guitar solo',
              frameStatus: 'pending',
              approved: false,
            },
          ],
          validation: {
            valid: true,
            layerACount: 1,
            layerALipSyncCount: 1,
            layerACoveragePct: 100,
            layerBCount: 1,
            layerBCoveragePct: 20,
            framesApprovedCount: 0,
            framesTotalCount: 2,
            warnings: [],
          },
        },
      },
      baseDeps,
    )

    await sendLiveDirectorToFlow({ projectId: project.id, target: 'references' }, baseDeps)
    await sendLiveDirectorToFlow({ projectId: project.id, target: 'all_frames' }, baseDeps)

    const syncDeps: LiveDirectorRuntimeDeps = {
      ...baseDeps,
      listFlowBatches: () =>
        [
          {
            id: 'batch-refs',
            scenes: [
              {
                sceneNumber: 1,
                selectedImageAssetId: 'img-ref',
                selectedVideoAssetId: null,
                assets: [{ id: 'img-ref', kind: 'generated_image', approvalStatus: 'approved', filePath: refImg }],
              },
            ],
          },
          {
            id: 'batch-frames',
            scenes: [
              {
                sceneNumber: 1,
                selectedImageAssetId: 'img-a1',
                selectedVideoAssetId: null,
                assets: [{ id: 'img-a1', kind: 'generated_image', approvalStatus: 'approved', filePath: frameAImg }],
              },
              {
                sceneNumber: 2,
                selectedImageAssetId: 'img-b1',
                selectedVideoAssetId: null,
                assets: [{ id: 'img-b1', kind: 'generated_image', approvalStatus: 'approved', filePath: frameBImg }],
              },
            ],
          },
        ] as never,
    }

    const synced = await syncLiveDirectorFlowOutputs(project.id, syncDeps)
    expect(synced.syncedReferences).toBe(1)
    expect(synced.syncedLayerA).toBe(1)
    expect(synced.syncedLayerB).toBe(1)
    expect(synced.workspace.plan.references[0]?.filePath).toBe(refImg)
    expect(synced.workspace.plan.references[0]?.source).toBe('flow_generated')
    expect(synced.workspace.plan.direction?.layerA[0]?.frameImagePath).toBe(frameAImg)
    expect(synced.workspace.plan.direction?.layerA[0]?.approved).toBe(true)
    expect(synced.workspace.plan.direction?.layerB[0]?.frameImagePath).toBe(frameBImg)
    expect(synced.workspace.plan.direction?.layerB[0]?.approved).toBe(true)
  })

  it('direção exige banda visível no palco, lista chaves JSON exatas e separa Áudio 2 vs Atlas Flow na Camada B', async () => {
    const project = projectRepository.create({ name: 'Show Banda Travada', projectType: 'music' })
    let capturedPrompt = ''
    const deps: LiveDirectorRuntimeDeps = {
      getUserDataDir: () => tempDir,
      readMusicPlan: (pid, tid) => sampleMusicPlan(pid, tid),
      checkDemucsAvailable: async () => false,
      runtimeManager: {
        getStatus: () => ({ connected: true, authenticated: true, message: 'Conectado' } as never),
      } as never,
      codexService: {
        runChatPrompt: async (prompt: string) => {
          capturedPrompt = prompt
          return JSON.stringify({
            showArcSummary: 'Show com banda completa no palco.',
            stageBlockingSummary: 'Cantor no centro fixo do palco; guitarrista à esquerda, baterista no fundo central, baixista à direita.',
            ltxReferenceSheet: {
              leftSinger: 'an older man with swept-back gray hair, full white beard, washed-indigo open-collar shirt with rolled sleeves, sand trousers, tattoos on left neck and left arm.',
              topRightBand: 'four musicians: guitarist in black wide-brim hat playing sunburst electric guitar, drummer in black bandana behind eagle-painted drumkit, bassist with long gray hair playing sunburst bass, guitarist in brown flat cap playing cream electric guitar.',
              bottomRightStage: 'an outdoor circular dark-timber park stage at sunset with warm-white edge lights, dusk blue sky, green park lawn and peach horizon backlight.',
              audioLine: 'a gritty southern rock ballad with raspy male vocals, acoustic guitar, drums, electric guitars and bass',
            },
            cameraRig: [
              { id: 'CAM 1', name: 'Frontal Média', lensAndFraming: '50mm medium shot', angleAndBackground: 'Front-center showing singer with band flanking left and right behind' },
              { id: 'CAM 2', name: 'Close 3/4 Esquerda', lensAndFraming: '85mm 3/4 left', angleAndBackground: '35° viewer-left showing bassist in soft bokeh behind' },
              { id: 'CAM 3', name: 'Close 3/4 Direita', lensAndFraming: '85mm 3/4 right', angleAndBackground: '35° viewer-right showing guitarist in soft bokeh behind' },
              { id: 'CAM 5', name: 'Plano Aberto', lensAndFraming: '28mm wide', angleAndBackground: 'Audience wide showing entire stage and band' },
            ],
            layerA: [
              {
                cutNumber: 1,
                cameraId: 'CAM 5',
                framing: 'Wide stage shot',
                cameraAngle: 'Front wide',
                cameraMotion: 'Slow crane in',
                performerAction: 'Banda toca a introdução no palco',
                stageState: 'Banda posicionada no semicírculo',
                lightingCue: 'Pôr do sol dourado',
                referenceIds: ['ref-stage', 'ref-venue', 'ref-band'],
                imagePrompt: 'Wide shot on approved stage with full band playing',
                videoPrompt: 'Slow crane into band on stage',
              },
              {
                cutNumber: 2,
                cameraId: 'CAM 1',
                framing: 'Medium shot',
                cameraAngle: 'Eye-level',
                cameraMotion: 'Push-in',
                performerAction: 'Cantor canta com banda tocando atrás',
                stageState: 'Cantor no centro, banda tocando atrás',
                lightingCue: 'Âmbar suave',
                referenceIds: ['ref-stage', 'ref-singer', 'ref-band'],
                imagePrompt: 'Medium shot of singer with band playing behind on stage',
                videoPrompt: 'Natural singing motion with live band behind',
              },
              {
                cutNumber: 3,
                cameraId: 'CAM 2',
                framing: 'Medium close-up',
                cameraAngle: '3/4 left',
                cameraMotion: 'Handheld',
                performerAction: 'Refrão forte com banda visível',
                stageState: 'Banda inteira no palco',
                lightingCue: 'Contraluz quente',
                referenceIds: ['ref-stage', 'ref-singer', 'ref-band'],
                imagePrompt: 'Chorus shot of singer with band actively playing in bokeh behind',
                videoPrompt: 'Energetic chorus performance',
              },
            ],
            layerB: [
              {
                startSec: 2,
                endSec: 5,
                kind: 'fan_heart',
                title: 'Fã fazendo coração',
                actionDescription: 'Fã na plateia faz coração com as mãos',
                cameraMotion: 'Gentle drift',
                stageStateSync: 'Plateia voltada ao palco',
                lightingCueSync: 'Pôr do sol dourado',
                engine: 'atlas_flow',
                referenceIds: ['ref-stage', 'ref-venue'],
                imagePrompt: 'Adult fan forming a heart with hands facing the stage',
                videoPrompt: 'Fan raises hands into a heart',
              },
              {
                startSec: 14,
                endSec: 18,
                kind: 'guitar',
                title: 'Close guitarra',
                actionDescription: 'Guitarrista atacando o riff no tempo',
                cameraMotion: 'Track along fretboard',
                stageStateSync: 'Guitarrista na ala esquerda do palco',
                lightingCueSync: 'Contraluz quente',
                engine: 'comfy_music_broll',
                referenceIds: ['ref-stage', 'ref-band'],
                imagePrompt: 'Close-up of band guitarist hands playing on stage',
                videoPrompt: 'Guitar hands synced to instrumental beat',
              },
            ],
          })
        },
      } as never,
    }

    const base = await getLiveDirectorWorkspace(project.id, deps)
    saveLiveDirectorPlan(
      project.id,
      {
        ...base.plan,
        durationSec: 20,
        concept: {
          id: 'c-band',
          title: 'Palco Completo',
          venue: 'Tablado de madeira no gramado',
          atmosphere: 'Fim de tarde ao vivo',
          wardrobeSummary: 'Camisa índigo e microfone azul',
          bandLineup: 'Banda completa de 4 músicos',
          lightingPalette: 'Pôr do sol dourado',
          userBrief: '',
          approved: true,
        },
        references: [
          { id: 'ref-singer', role: 'singer', label: 'Cantor Look', prompt: 'Singer sheet', filePath: null, source: 'flow_planned', approved: false },
          { id: 'ref-band', role: 'band', label: 'Banda Look', prompt: 'Band sheet', filePath: null, source: 'flow_planned', approved: false },
          { id: 'ref-mic', role: 'microphone', label: 'Microfone', prompt: 'Mic sheet', filePath: null, source: 'flow_planned', approved: false },
          { id: 'ref-venue', role: 'venue', label: 'Cenário vazio', prompt: 'Empty venue', filePath: null, source: 'flow_planned', approved: false },
          { id: 'ref-stage', role: 'stage', label: 'Palco com Todos', prompt: 'Master stage with singer and band', filePath: null, source: 'flow_planned', approved: false },
        ],
      },
      deps,
    )

    const result = await generateLiveDirectorDirection(
      { projectId: project.id, trackId: 'trk-1', provider: 'codex' },
      deps,
    )
    expect(capturedPrompt).toContain('TRAVA ESPACIAL MESTRE')
    expect(capturedPrompt).toContain('REGRA OBRIGATÓRIA DA BANDA OFICIAL')
    expect(capturedPrompt).toContain('MESA DE CÂMERAS FIXAS')
    expect(capturedPrompt).toContain('COMFYUI LTX-2.3 HQ-A (IA2V — FRAME ÚNICO + ÁUDIO REAL)')
    expect(capturedPrompt).toContain('"actionDescription"')
    // Mesa de câmeras fixas (CAM 1..CAM 5) salva e aplicada no cabeçalho MULTICAM STATION dos prompts
    expect(result.plan.direction?.cameraRig?.length).toBe(4)
    expect(result.plan.direction?.stageBlockingSummary).toContain('guitarrista')
    expect(result.plan.direction?.layerA[2]?.cameraId).toBe('CAM 2')
    expect(result.plan.direction?.layerA[2]?.imagePrompt).toContain('MULTICAM STATION [CAM 2 — Close 3/4 Esquerda]')

    // Formato limpo de frame único LTX-2.3 IA2V: NUNCA inclui colagem Reference Sheet (Left / Top Right / Bottom Right)
    const vpA1 = result.plan.direction!.layerA[0]!.videoPrompt
    const vpA2 = result.plan.direction!.layerA[1]!.videoPrompt
    const vpB1 = result.plan.direction!.layerB[0]!.videoPrompt
    const vpB2 = result.plan.direction!.layerB[1]!.videoPrompt
    for (const vp of [vpA1, vpA2, vpB1, vpB2]) {
      expect(vp).not.toContain('Reference Sheet Description')
      expect(vp).not.toContain('Top Right (Band)')
      expect(vp).not.toContain('Bottom Right (Setting')
      expect(vp).not.toContain('of the reference sheet')
      expect(vp).not.toContain('the audio is the song:')
      expect(vp).toContain('Single continuous photorealistic live concert shot')
    }
    // Corte vocal LipSync garante sincronia labial; instrumentais e banda/guitarra garantem lábios fechados; fan_reaction fica livre sem travar boca fechada
    expect(vpA2).toContain('precisely in sync with the vocals')
    expect(vpA1).toMatch(/closed silent lips|no singing/i)
    expect(vpB1).not.toMatch(/closed silent lips|no singing/i)
    expect(vpB2).toMatch(/closed silent lips|no singing/i)
    // Cenário vazio (ref-venue) nunca deve ficar anexado quando Palco com Todos (ref-stage) existe
    expect(result.plan.direction?.layerA[0]?.referenceIds).not.toContain('ref-venue')
    expect(result.plan.direction?.layerB[0]?.referenceIds).not.toContain('ref-venue')
    // Motor Atlas Flow fica com audioSource='none'; ComfyUI fica com 'instrumental_no_vocals'
    expect(result.plan.direction?.layerB[0]?.kind).toBe('fan_reaction')
    expect(result.plan.direction?.layerB[0]?.engine).toBe('atlas_flow')
    expect(result.plan.direction?.layerB[0]?.audioSource).toBe('none')
    expect(result.plan.direction?.layerB[1]?.kind).toBe('guitar_solo')
    expect(result.plan.direction?.layerB[1]?.engine).toBe('comfy_music_broll')
    expect(result.plan.direction?.layerB[1]?.audioSource).toBe('instrumental_no_vocals')
  })

  it('sendLiveDirectorToFlow anexa Palco com Todos + Cantor + Banda + Microfone nos frames vocais e exclui cenário vazio', async () => {
    const project = projectRepository.create({ name: 'Show Refs Exatas', projectType: 'music' })
    projectRepository.update(project.id, { projectFolderPath: tempDir })
    const mkImg = (name: string) => {
      const p = path.join(tempDir, name)
      fs.writeFileSync(p, 'fake-jpg')
      return p
    }
    const singerPath = mkImg('singer.jpg')
    const bandPath = mkImg('band.jpg')
    const micPath = mkImg('mic.jpg')
    const venuePath = mkImg('venue-empty.jpg')
    const stagePath = mkImg('stage-master.jpg')

    const deps: LiveDirectorRuntimeDeps = {
      getUserDataDir: () => tempDir,
      readMusicPlan: (pid, tid) => sampleMusicPlan(pid, tid),
      checkDemucsAvailable: async () => false,
    }

    const base = await getLiveDirectorWorkspace(project.id, deps)
    saveLiveDirectorPlan(
      project.id,
      {
        ...base.plan,
        durationSec: 20,
        concept: {
          id: 'c-exact',
          title: 'Show com Banda',
          venue: 'Parque',
          atmosphere: 'Ao vivo',
          wardrobeSummary: 'Índigo',
          bandLineup: 'Banda completa',
          lightingPalette: 'Dourado',
          userBrief: '',
          approved: true,
        },
        references: [
          { id: 'r-singer', role: 'singer', label: 'Cantor Look', prompt: 'Singer', filePath: singerPath, source: 'flow_generated', approved: true },
          { id: 'r-band', role: 'band', label: 'Banda Look', prompt: 'Band', filePath: bandPath, source: 'flow_generated', approved: true },
          { id: 'r-mic', role: 'microphone', label: 'Microfone', prompt: 'Mic', filePath: micPath, source: 'flow_generated', approved: true },
          { id: 'r-venue', role: 'venue', label: 'Cenário vazio', prompt: 'Empty', filePath: venuePath, source: 'flow_generated', approved: true },
          { id: 'r-stage', role: 'stage', label: 'Palco com Todos', prompt: 'Master stage', filePath: stagePath, source: 'flow_generated', approved: true },
        ],
        direction: {
          generatedAt: new Date().toISOString(),
          provider: 'codex',
          showArcSummary: 'Show completo',
          neuralMemoriesUsed: 0,
          antiRepetitionNote: '',
          approved: false,
          layerA: [
            {
              id: 'layerA-1',
              cutNumber: 1,
              startSec: 0,
              endSec: 20,
              durationSec: 20,
              section: 'Verso',
              intervalClass: 'lead_vocal',
              requiresLipSync: true,
              lyricExcerpt: 'Cantando',
              framing: 'Medium shot',
              cameraAngle: 'Front',
              cameraMotion: 'Push',
              performerAction: 'Cantando com banda atrás',
              stageState: 'Centro',
              lightingCue: 'Dourado',
              // Mesmo se o roteiro ainda citar r-venue, o envio precisa bloquear o cenário vazio e incluir a banda!
              referenceIds: ['r-venue', 'r-singer'],
              imagePrompt: 'Singer performing with official band behind on stage',
              videoPrompt: 'Singing',
              audioSource: 'original_master',
              frameStatus: 'pending',
              approved: false,
            },
          ],
          layerB: [],
          validation: {
            valid: true,
            layerACount: 1,
            layerALipSyncCount: 1,
            layerACoveragePct: 100,
            layerBCount: 0,
            layerBCoveragePct: 0,
            framesApprovedCount: 0,
            framesTotalCount: 1,
            warnings: [],
          },
        },
      },
      deps,
    )

    const res = await sendLiveDirectorToFlow({ projectId: project.id, target: 'layerA_frames' }, deps)
    const batch = flowVideoRepository.listBatches(project.id).find((b) => b.id === res.batchId)
    expect(batch).toBeTruthy()
    const scene = batch!.scenes[0]!
    const attachedNames = (scene.refOverrides.includeIds ?? []).map(
      (id) => scene.refOverrides.snapshots?.[id]?.name,
    )
    // Ordem obrigatória: 1º Palco com Todos, 2º Cantor Look, 3º Banda Look, 4º Microfone — ZERO Cenário vazio!
    expect(attachedNames).toEqual(['Palco com Todos', 'Cantor Look', 'Banda Look', 'Microfone'])
    expect(attachedNames).not.toContain('Cenário vazio')
  })

  it('trava continuidade física (sem "not its cast", pedestal vs sem fio, violão consistente) e audita quebras de continuidade', () => {
    // 1) Show sem violão com microfone sem fio (ex.: O Caminho de Volta)
    const wirelessRig = resolveLiveDirectorPerformanceRig(
      {
        atmosphere: 'Artur caminha pela passarela cantando até chegar à plataforma circular.',
        wardrobeSummary: 'Microfone azul-índigo acetinado sem fio na empunhadura.',
      },
      'Artur sings into the custom handheld microphone at center stage with full band behind.',
    )
    expect(wirelessRig).toEqual({ micRig: 'handheld_wireless', singerInstrument: 'none' })

    // 2) Show com violão acústico sempre força microfone no pedestal fixo
    const guitarRig = resolveLiveDirectorPerformanceRig({
      atmosphere: 'Show íntimo',
      wardrobeSummary: 'Look de show',
      singerInstrument: 'acoustic_guitar',
      micRig: 'handheld_wireless',
    })
    expect(guitarRig).toEqual({ micRig: 'stand_fixed', singerInstrument: 'acoustic_guitar' })

    // 3) Cabeçalho de continuidade nunca tem "not its cast" e trava banda + microfone + ausência de violão
    const lockedPrompt = applyLiveDirectorContinuityLock(
      'Medium shot of singer at center stage with full band playing behind.',
      { micRig: 'handheld_wireless', singerInstrument: 'none', hasBand: true },
      'stage_required',
    )
    expect(lockedPrompt).not.toContain('not its cast')
    expect(lockedPrompt).toContain('NEVER leave unmanned drums')
    expect(lockedPrompt).toContain('WIRELESS MIC LOCK')
    expect(lockedPrompt).toContain('NO INSTRUMENT ON SINGER')

    const standLocked = applyLiveDirectorContinuityLock(
      'Medium shot of singer playing acoustic guitar on stage with band.',
      { micRig: 'stand_fixed', singerInstrument: 'acoustic_guitar', hasBand: true },
      'stage_required',
    )
    expect(standLocked).toContain('MIC STAND LOCK')
    expect(standLocked).toContain('SINGER INSTRUMENT LOCK')
    expect(standLocked).toContain('STAGE DECK & PERSPECTIVE LOCK (MEDIUM/CLOSE)')
    expect(standLocked).toContain('NEVER show the horizontal front edge/drop-off')

    const wideLocked = applyLiveDirectorContinuityLock(
      'Wide 28mm full-stage concert shot from the auditorium.',
      { micRig: 'stand_fixed', singerInstrument: 'none', hasBand: true },
      'stage_required',
      { id: 'CAM 5', name: 'Plano Geral', lensAndFraming: '28mm full-stage wide shot', angleAndBackground: 'Rear auditorium' },
    )
    expect(wideLocked).toContain('STAGE DECK & PERSPECTIVE LOCK (WIDE)')
    expect(wideLocked).toContain('FULL-BODY from head to boots')

    // 4) Auditor detecta violão intruso, pedestal intruso e falta da banda em plano médio
    const audit = validateLiveDirectionPlan(
      10,
      [
        {
          id: 'layerA-1',
          cutNumber: 1,
          startSec: 0,
          endSec: 10,
          durationSec: 10,
          section: 'Verso 1',
          intervalClass: 'lead_vocal',
          requiresLipSync: true,
          lyricExcerpt: 'Teste',
          framing: 'Medium shot',
          cameraAngle: 'Front',
          cameraMotion: 'Push',
          performerAction: 'Cantando',
          stageState: 'Centro',
          lightingCue: 'Dourado',
          referenceIds: [],
          imagePrompt: 'Medium shot of Artur with his acoustic guitar behind a boom stand on an empty lawn.',
          videoPrompt: 'Singing',
          audioSource: 'original_master',
          frameStatus: 'pending',
          approved: false,
        },
      ],
      [],
      new Set(),
      { micRig: 'handheld_wireless', singerInstrument: 'none', hasBand: true },
    )
    expect(audit.warnings.some((w) => w.includes('violão/guitarra'))).toBe(true)
    expect(audit.warnings.some((w) => w.includes('pedestal'))).toBe(true)
    expect(audit.warnings.some((w) => w.includes('banda oficial'))).toBe(true)
  })

  it('envia imagens reais via Visão, schema estrito, letra completa e ficha detalhada da banda para a IA não inventar nada', async () => {
    const now = new Date().toISOString()
    activeDb
      .prepare('INSERT INTO channels (id, name, channel_type, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
      .run('ch-vision', 'Artur Dornelles', 'music', now, now)

    const charImg = path.join(tempDir, 'official-char.png')
    const bandImg = path.join(tempDir, 'official-band.png')
    const stageImg = path.join(tempDir, 'approved-stage.png')
    const micImg = path.join(tempDir, 'approved-mic.png')
    for (const p of [charImg, bandImg, stageImg, micImg]) {
      fs.writeFileSync(p, Buffer.from('tiny-png'))
    }

    activeDb
      .prepare(
        `INSERT INTO artist_profiles
          (id, channel_id, stage_name, facial_identity_notes, body_and_age_notes, distinctive_marks, base_photo_paths_json, band_members_json, identity_payload_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        'prof-vision',
        'ch-vision',
        'Artur Dornelles',
        'Barba longa branca e óculos escuros',
        'Homem de 58 anos',
        'Cruz e pássaros no lado esquerdo do pescoço (NUNCA espelhar)',
        '[]',
        JSON.stringify([
          {
            name: 'Lucas',
            instrument: 'Guitarra semi-acústica sunburst',
            appearanceNotes: 'Chapéu preto de aba larga e jaqueta jeans escura',
          },
        ]),
        JSON.stringify({
          formationType: 'band',
          permanentCharacterSheetPath: charImg,
          permanentBandSheetPath: bandImg,
          characterSheetAnalysis: { summary: 'Homem maduro de barba branca cheia e tatuagem no pescoço esquerdo' },
          bandSheetAnalysis: { summary: 'Quarteto de rock acústico com guitarra sunburst, baixo, bateria de madeira e violão' },
        }),
        now,
        now,
      )

    const project = projectRepository.create({
      name: 'Show Visão Completa',
      projectType: 'music',
      channelId: 'ch-vision',
    })
    projectRepository.update(project.id, {
      songLyrics: '[Verso 1]\nGastei a herança longe de casa\n[Refrão]\nMeu filho voltou para a mesa posta',
    })

    const runChatPrompt = vi.fn().mockResolvedValue(
      JSON.stringify({
        showArcSummary: 'Show no teatro de madeira.',
        stageBlockingSummary: 'Artur centro, Lucas guitarra esquerda, bateria fundo direita.',
        ltxReferenceSheet: {
          leftSinger: 'Artur Dornelles wearing ivory vest and open linen shirt',
          topRightBand: 'Lucas in black wide-brim hat with sunburst guitar on left',
          bottomRightStage: 'Warm oak theater stage with slatted rear wall and amber lights',
          audioLine: 'emotional acoustic rock ballad with raspy male vocals',
        },
        cameraRig: [
          {
            id: 'CAM 1',
            name: 'Frontal Média',
            lensAndFraming: '50mm eye-level medium shot',
            angleAndBackground: 'Oak stage front showing band behind singer',
          },
        ],
        layerA: [
          {
            cutNumber: 1,
            cameraId: 'CAM 1',
            framing: 'Wide',
            cameraAngle: 'Front',
            cameraMotion: 'Push in',
            performerAction: 'Introdução instrumental com banda',
            stageState: 'Centro do palco',
            lightingCue: 'Âmbar quente',
            referenceIds: ['ref-stage', 'ref-mic'],
            imagePrompt: 'Wide establishing concert shot with full band playing behind Artur Dornelles.',
            videoPrompt: 'wide shot on the oak stage from the bottom right of the reference sheet.',
          },
          {
            cutNumber: 2,
            cameraId: 'CAM 1',
            framing: 'Medium close-up',
            cameraAngle: 'Front',
            cameraMotion: 'Slow push in',
            performerAction: 'Cantando o verso',
            stageState: 'Centro do palco',
            lightingCue: 'Âmbar quente',
            referenceIds: ['ref-stage', 'ref-mic'],
            imagePrompt: 'Medium close-up of Artur Dornelles singing with the band behind him.',
            videoPrompt: 'medium close-up on the oak stage from the bottom right of the reference sheet. the lead singer from the left sings with his jaw and mouth moving precisely in sync with the vocals.',
          },
          {
            cutNumber: 3,
            cameraId: 'CAM 1',
            framing: 'Medium shot',
            cameraAngle: 'Front',
            cameraMotion: 'Steady',
            performerAction: 'Refrão emocionante',
            stageState: 'Centro do palco',
            lightingCue: 'Clímax dourado',
            referenceIds: ['ref-stage', 'ref-mic'],
            imagePrompt: 'Medium shot of Artur Dornelles and the official band on the oak stage.',
            videoPrompt: 'medium shot on the oak stage from the bottom right of the reference sheet. the lead singer from the left sings with mouth moving in sync with the vocals.',
          },
        ],
        layerB: [],
      }),
    )

    const deps: LiveDirectorRuntimeDeps = {
      getUserDataDir: () => tempDir,
      readMusicPlan: (pid, tid) => sampleMusicPlan(pid, tid),
      resolveOwner: async () => 'owner-a',
      checkDemucsAvailable: async () => false,
      runtimeManager: {
        getStatus: () => ({ connected: true, authenticated: true, message: 'Conectado' } as never),
      },
      codexService: {
        getStatus: () => ({ connected: true, authenticated: true, message: 'Conectado' } as never),
        runChatPrompt,
      },
    }

    const ws0 = await getLiveDirectorWorkspace(project.id, deps)
    await saveLiveDirectorPlan(
      project.id,
      {
        ...ws0.plan,
        concept: {
          id: 'c-vis',
          title: 'Teatro de Madeira',
          venue: 'Teatro intimista com palco de carvalho',
          atmosphere: 'Orgânico e emocionante',
          wardrobeSummary: 'Colete marfim e camisa de linho',
          bandLineup: 'Lucas na guitarra semi-acústica',
          lightingPalette: 'Âmbar quente e luz natural',
          userBrief: '',
          approved: true,
          micRig: 'stand_fixed',
          singerInstrument: 'none',
        },
        references: [
          {
            id: 'ref-stage',
            role: 'stage',
            label: 'Palco com Todos',
            prompt: 'Wide oak theater stage with Artur center and Lucas on stage left',
            filePath: stageImg,
            source: 'flow_generated',
            approved: true,
          },
          {
            id: 'ref-mic',
            role: 'microphone',
            label: 'Microfone Personalizado',
            prompt: 'Brushed satin brass vintage stage microphone on white background',
            filePath: micImg,
            source: 'flow_generated',
            approved: true,
          },
        ],
      },
      deps,
    )

    await generateLiveDirectorDirection(
      { projectId: project.id, trackId: 'track-1', provider: 'codex' },
      deps,
    )

    expect(runChatPrompt).toHaveBeenCalledTimes(1)
    const [promptSent, , extraDirs, override] = runChatPrompt.mock.calls[0]!
    // 1) Prompt inclui letra oficial completa, aparência detalhada da banda, análise da prancha e regra anti-invenção
    expect(String(promptSent)).toContain('LETRA OFICIAL COMPLETA DA MÚSICA')
    expect(String(promptSent)).toContain('Meu filho voltou para a mesa posta')
    expect(String(promptSent)).toContain('Chapéu preto de aba larga e jaqueta jeans escura')
    expect(String(promptSent)).toContain('Quarteto de rock acústico')
    expect(String(promptSent)).toContain('Brushed satin brass vintage stage microphone')
    expect(String(promptSent)).toContain('FONTE DE VERDADE ABSOLUTA')
    // 2) Imagens reais anexadas via Visão (Palco com Todos em 1º lugar!) + outputSchema estrito do Codex
    expect(Array.isArray(extraDirs)).toBe(true)
    expect(override?.outputSchema).toBeTruthy()
    expect(Array.isArray(override?.imagePaths)).toBe(true)
    expect((override?.imagePaths as string[]).length).toBeGreaterThanOrEqual(3)
    expect((override?.imagePaths as string[])[0]).toBe(stageImg)
  })

  it('a regra que a pessoa salvou é lida mesmo com dezenas de dicas de estilo mais novas', async () => {
    setNeuralEnabled('owner-a', { expectedAccountId: 'owner-a', enabled: true })
    const project = projectRepository.create({ name: 'Show com muitas dicas', projectType: 'music' })
    const deps: LiveDirectorRuntimeDeps = { getUserDataDir: () => tempDir, resolveOwner: async () => 'owner-a' }
    const save = (category: string, title: string, text: string) => saveLiveDirectorNeuralRule({ projectId: project.id, scope: 'user', category, title, text, confirmImmediately: true }, deps)
    await save('Erro evitado', 'Plateia', 'nao colocar plateia de costas para o palco')
    await save('Direção no Atlas Preview', 'Palco', 'proibido criar cantor fora do palco')
    for (let i = 0; i < 45; i++) await save('Plateia', `Dica ${i}`, `Imagem ${i}. Use 50 mm por trás da plateia. ${'Sustente o plano. '.repeat(14)}`)
    activeDb.prepare("UPDATE ai_studio_memory_items SET updated_at = '2026-12-01T00:00:00.000Z' WHERE category <> 'Plateia'").run()

    const found = await readNeuralMemoriesForShow(project.id, null, deps)
    expect(found.block).toContain('nao colocar plateia de costas para o palco')
    expect(found.block).toContain('proibido criar cantor fora do palco')
    expect([...found.fixedRules].sort()).toEqual(['nao colocar plateia de costas para o palco', 'proibido criar cantor fora do palco'])
  })

  it('integra Atlas Neural ao vivo no Live Director: salva regras anti-erro, aprende candidatas em ajustes e injeta com prioridade máxima até no refine', async () => {
    const now = new Date().toISOString()
    activeDb
      .prepare('INSERT INTO channels (id, name, channel_type, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
      .run('ch-neural-ld', 'Artur Dornelles', 'music', now, now)
    setNeuralEnabled('owner-a', { expectedAccountId: 'owner-a', enabled: true })

    const project = projectRepository.create({
      name: 'Show Neural Vivo',
      projectType: 'music',
      channelId: 'ch-neural-ld',
    })

    const runChatPrompt = vi.fn().mockResolvedValue(
      JSON.stringify({
        framing: 'Tight 70mm waist-up on stage',
        cameraAngle: 'Eye-level frontal',
        cameraMotion: 'Slow push in',
        performerAction: 'Cantando sobre o palco',
        stageState: 'Centro em cima do palco',
        lightingCue: 'Âmbar quente',
        imagePrompt: 'Tight 70mm waist-up shot of Artur on top of the oak stage with band behind.',
        videoPrompt: 'close-up on the oak stage from the bottom right of the reference sheet. the lead singer from the left sings with his mouth moving in sync with the vocals.',
      }),
    )

    const deps: LiveDirectorRuntimeDeps = {
      getUserDataDir: () => tempDir,
      readMusicPlan: (pid, tid) => sampleMusicPlan(pid, tid),
      resolveOwner: async () => 'owner-a',
      checkDemucsAvailable: async () => false,
      runtimeManager: {
        getStatus: () => ({ connected: true, authenticated: true, message: 'Conectado' } as never),
      },
      codexService: {
        getStatus: () => ({ connected: true, authenticated: true, message: 'Conectado' } as never),
        runChatPrompt,
      },
    }

    // 1) Salvar regra anti-erro diretamente pelo painel Neural do Live Director
    const afterSave = await saveLiveDirectorNeuralRule(
      {
        projectId: project.id,
        scope: 'artist',
        category: 'Erro evitado',
        title: 'Nunca colocar cantor fora do palco',
        text: 'Jamais mostrar a borda frontal do palco atrás da cintura do cantor em planos médios.',
        confirmImmediately: true,
      },
      deps,
    )
    expect(afterSave.enabled).toBe(true)
    expect(afterSave.confirmedCount).toBe(1)
    expect(afterSave.rules[0]?.isAntiError).toBe(true)

    // 2) Salvar conceito aprovado gera aprendizado automático (candidata, nunca auto-confirmada)
    const ws0 = await getLiveDirectorWorkspace(project.id, deps)
    await saveLiveDirectorPlan(
      project.id,
      {
        ...ws0.plan,
        concept: {
          id: 'c-neural',
          title: 'Teatro Íntimo',
          venue: 'Teatro de carvalho',
          atmosphere: 'Orgânico',
          wardrobeSummary: 'Colete marfim',
          bandLineup: 'Banda oficial',
          lightingPalette: 'Âmbar quente',
          userBrief: '',
          approved: true,
          micRig: 'stand_fixed',
          singerInstrument: 'none',
        },
        direction: {
          generatedAt: now,
          provider: 'codex',
          showArcSummary: 'Show intimista',
          neuralMemoriesUsed: 1,
          antiRepetitionNote: '',
          approved: false,
          layerA: [
            {
              id: 'layerA-1',
              cutNumber: 1,
              startSec: 0,
              endSec: 10,
              durationSec: 10,
              section: 'Verso 1',
              intervalClass: 'lead_vocal',
              requiresLipSync: true,
              lyricExcerpt: 'Meu filho voltou',
              framing: 'Medium',
              cameraAngle: 'Front',
              cameraMotion: 'Steady',
              performerAction: 'Cantando',
              stageState: 'Centro',
              lightingCue: 'Âmbar',
              referenceIds: [],
              imagePrompt: 'Medium shot of Artur on stage.',
              videoPrompt: 'medium shot on stage.',
              audioSource: 'original_master',
              frameStatus: 'pending',
              approved: false,
            },
          ],
          layerB: [],
          validation: {
            valid: true,
            layerACount: 1,
            layerALipSyncCount: 1,
            layerACoveragePct: 100,
            layerBCount: 0,
            layerBCoveragePct: 0,
            framesApprovedCount: 0,
            framesTotalCount: 1,
            warnings: [],
          },
        },
      },
      deps,
    )

    // 3) Ajuste cirúrgico recebe a regra anti-erro com prioridade máxima E capta nova candidata local
    await refineLiveDirectorScene(
      {
        projectId: project.id,
        provider: 'codex',
        layer: 'A',
        sceneId: 'layerA-1',
        instruction: 'Nunca mostrar o degrau da frente do palco atrás da cintura nos closes',
      },
      deps,
    )
    expect(runChatPrompt).toHaveBeenCalledTimes(1)
    const sentPrompt = String(runChatPrompt.mock.calls[0]![0])
    expect(sentPrompt).toContain('REGRAS INVIOLÁVEIS E ERROS PROIBIDOS (ATLAS NEURAL — PRIORIDADE MÁXIMA)')
    expect(sentPrompt).toContain('Nunca colocar cantor fora do palco')

    // 4) Painel mostra candidatas captadas automaticamente e permite confirmar/excluir com 1 clique
    const panel = await getLiveDirectorNeuralPanel(project.id, deps)
    expect(panel.candidateCount).toBeGreaterThanOrEqual(1)
    const refineCandidate = panel.rules.find((r) => r.status === 'candidate' && r.text.includes('degrau da frente'))
    expect(refineCandidate).toBeTruthy()

    const afterConfirm = await reviewLiveDirectorNeuralRule(
      {
        projectId: project.id,
        memoryId: refineCandidate!.id,
        expectedRevision: refineCandidate!.revision,
        decision: 'confirmed',
      },
      deps,
    )
    expect(afterConfirm.confirmedCount).toBe(2)
  })

  it('envia B-rolls layerB_videos com durationSec nulo, 0 refs extras e motionPrompt limpo para Veo 3 (sem Reference Sheet LTX)', async () => {
    const project = projectRepository.create({
      name: 'Show B-roll Veo 3',
      projectType: 'music',
      workspace: 'music',
    })
    const framePath = path.join(tempDir, 'broll-frame.jpg')
    fs.writeFileSync(framePath, Buffer.from('jpg-data'))

    const capturedEntries: Array<Record<string, unknown>> = []
    const deps: LiveDirectorRuntimeDeps = {
      sendToFlowBatch: (input) => {
        for (const entry of input.entries) {
          capturedEntries.push(entry as unknown as Record<string, unknown>)
        }
        return { batchId: 'batch-broll-1', sceneCount: input.entries.length }
      },
    }

    const base = await getLiveDirectorWorkspace(project.id, deps)
    saveLiveDirectorPlan(
      project.id,
      {
        ...base.plan,
        direction: {
          generatedAt: new Date().toISOString(),
          provider: 'codex',
          summary: 'Show',
          cameraRigNotes: 'Multicam',
          continuityRules: [],
          layerA: [],
          layerB: [
            {
              id: 'layerB-1',
              index: 1,
              title: 'Plateia emocionada',
              kind: 'audience_singing',
              engine: 'atlas_flow',
              insertAtSec: 12.4,
              durationSec: 4.32,
              cameraRole: 'CAM 5',
              audioSource: 'none',
              imagePrompt: 'Audience close-up in dark theater.',
              videoPrompt:
                '### Reference Sheet Description\n**Left (Character - Lead Singer):** Artur\n**Top Right (Band):** Banda\n**Bottom Right (Setting - Stage):** Teatro\n### Target Description\nIn the auditorium from the bottom right of the reference sheet, a seated fan nods quietly while watching the stage. The camera slowly pushes in.\nthe audio is the song: a slow gospel ballad.',
              referenceIds: [],
              frameImagePath: framePath,
              frameStatus: 'approved',
              videoStatus: 'not_started',
              approved: true,
            },
          ],
          warnings: [],
        },
      },
      deps,
    )

    await sendLiveDirectorToFlow({ projectId: project.id, target: 'layerB_videos' }, deps)
    expect(capturedEntries).toHaveLength(1)
    expect(capturedEntries[0]?.durationSec).toBeNull()
    expect(capturedEntries[0]?.refOverrides).toMatchObject({ selectionMode: 'exact', includeIds: [] })
    const motion = String(capturedEntries[0]?.motionPrompt ?? '')
    expect(motion).not.toContain('Reference Sheet Description')
    expect(motion).not.toContain('reference sheet')
    expect(motion).not.toContain('the audio is the song:')
    expect(motion).toContain('seated fan nods quietly')
  })

  it('higieniza prompts legados de 2 partes (Reference Sheet) para frame único LTX-2.3 IA2V sem colagens nem CharacterSheet', () => {
    const legacyVocal = [
      '### Reference Sheet Description',
      '**Left (Character - Lead Singer):** Artur Dornelles, matching the official Singer CharacterSheet.',
      '**Top Right (Band):** Use the complete official Band CharacterSheet roster.',
      '**Bottom Right (Setting - Stage):** Restored neighborhood theater.',
      '### Target Description',
      'On the theater stage from the bottom right of the reference sheet, the lead singer from the left sings into the fixed brass microphone. His jaw and mouth open and close precisely in sync with the vocals of the song. The guitarist from the top right plays softly out of focus. The camera arcs slowly from left to right.',
      'the audio is the song: a tender Portuguese gospel ballad.',
    ].join('\n')

    const cleanVocal = sanitizeLiveDirectorSingleFrameVideoPrompt(legacyVocal, { requiresLipSync: true })
    expect(cleanVocal).toContain('Single continuous photorealistic live concert shot')
    expect(cleanVocal).toContain('the lead singer sings into the fixed brass microphone')
    expect(cleanVocal).toContain('precisely in sync with the vocals')
    expect(cleanVocal).toContain('camera arcs slowly from left to right')
    expect(cleanVocal).not.toMatch(/Reference Sheet|Top Right|Bottom Right|CharacterSheet|the audio is the song:/i)

    const cleanInst = sanitizeLiveDirectorSingleFrameVideoPrompt(
      '### Reference Sheet Description\n**Left:** Artur\n### Target Description\nOn the theater stage from the bottom right of the reference sheet, the guitarist from the top right picks the opening figure while the official Band CharacterSheet musicians follow on beat.\nthe audio is the song: gospel ballad.',
      { requiresLipSync: false },
    )
    expect(cleanInst).toContain('Single continuous photorealistic live concert shot')
    expect(cleanInst).toContain('the guitarist picks the opening figure')
    expect(cleanInst).toContain('the backing band musicians')
    expect(cleanInst).toMatch(/closed silent lips|no singing/i)
    expect(cleanInst).not.toMatch(/Reference Sheet|Top Right|Bottom Right|CharacterSheet|the audio is the song:/i)
  })

  it('Demucs em segundo plano não sobrescreve conceito/direção salvos enquanto separava o instrumental', async () => {
    const projectDir = path.join(tempDir, 'show-demucs-race')
    fs.mkdirSync(projectDir, { recursive: true })
    const masterPath = path.join(projectDir, 'master.wav')
    fs.writeFileSync(masterPath, Buffer.from('master-audio-bytes-race'))

    const project = projectRepository.create({
      name: 'Show Demucs Race',
      projectType: 'music',
      projectFolderPath: projectDir,
    })
    const trackId = 'trk-race-1'
    const now = new Date().toISOString()
    activeDb
      .prepare(
        `INSERT INTO music_tracks
          (id, project_id, channel_id, name, original_path, preview_path, duration, cut_mode, cuts_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(trackId, project.id, null, 'Master', masterPath, masterPath, 20, 'manual', '[]', now, now)

    let releaseDemucs!: () => void
    const demucsGate = new Promise<void>((resolve) => {
      releaseDemucs = resolve
    })

    const deps: LiveDirectorRuntimeDeps = {
      getUserDataDir: () => tempDir,
      readMusicPlan: (pid, tid) => sampleMusicPlan(pid, tid),
      probeDuration: async () => 20,
      separateSources: async ({ audioHash }) => {
        await demucsGate
        const noVocals = path.join(tempDir, 'music-intelligence', 'stems', audioHash, 'no_vocals.wav')
        fs.mkdirSync(path.dirname(noVocals), { recursive: true })
        fs.writeFileSync(noVocals, Buffer.from('no-vocals-wav'))
        return { mode: 'demucs_stems', cacheHit: false } as never
      },
    }

    const base = await getLiveDirectorWorkspace(project.id, deps)
    saveLiveDirectorPlan(project.id, { ...base.plan, trackId }, deps)

    // Inicia Demucs em segundo plano
    const demucsPromise = prepareLiveDirectorInstrumental({ projectId: project.id, trackId }, deps)

    // Enquanto o Demucs roda, o usuário salva um conceito aprovado!
    const mid = await getLiveDirectorWorkspace(project.id, deps)
    saveLiveDirectorPlan(
      project.id,
      {
        ...mid.plan,
        trackId,
        concept: {
          id: 'c-mid',
          title: 'Conceito Criado Durante Demucs',
          venue: 'Teatro de Madeira',
          atmosphere: 'Intimista',
          wardrobeSummary: 'Linho',
          bandLineup: 'Banda completa',
          lightingPalette: 'Âmbar',
          userBrief: '',
          approved: true,
        },
      },
      deps,
    )

    releaseDemucs()
    const afterDemucs = await demucsPromise
    expect(afterDemucs.plan.instrumentalAudio.status).toBe('ready')
    expect(afterDemucs.plan.concept?.title).toBe('Conceito Criado Durante Demucs')
    expect(afterDemucs.plan.concept?.approved).toBe(true)
  })

  it('syncLiveDirectorFlowOutputs nunca promove imagem pendente, prioriza vídeo v2, limpa rejeitadas e bloqueia prompt antigo pós-refine', async () => {
    const project = projectRepository.create({ name: 'Show Sync Rigoroso', projectType: 'music' })
    const pendingImg = path.join(tempDir, 'pending-v1.jpg')
    const rejectedImg = path.join(tempDir, 'rejected-v1.jpg')
    const approvedBImg = path.join(tempDir, 'approved-b1.jpg')
    const vid1 = path.join(tempDir, 'broll-v1.mp4')
    const vid2 = path.join(tempDir, 'broll-v2.mp4')
    for (const p of [pendingImg, rejectedImg, approvedBImg, vid1, vid2]) {
      fs.writeFileSync(p, Buffer.from('media-stub'))
    }

    const baseDeps: LiveDirectorRuntimeDeps = {
      getUserDataDir: () => tempDir,
      readMusicPlan: (pid, tid) => sampleMusicPlan(pid, tid),
      checkDemucsAvailable: async () => false,
    }
    const base = await getLiveDirectorWorkspace(project.id, baseDeps)
    saveLiveDirectorPlan(
      project.id,
      {
        ...base.plan,
        durationSec: 20,
        flowLinks: {
          ...base.plan.flowLinks,
          framesBatchId: 'batch-img',
          videosBatchId: 'batch-vid',
          batchMaps: [
            {
              batchId: 'batch-img',
              items: [
                { sceneNumber: 1, sceneId: 'sc-a1', target: 'A', itemId: 'layerA-1' },
                { sceneNumber: 2, sceneId: 'sc-a2', target: 'A', itemId: 'layerA-2' },
                { sceneNumber: 3, sceneId: 'sc-a3', target: 'A', itemId: 'layerA-3' },
              ],
            },
            {
              batchId: 'batch-vid',
              items: [{ sceneNumber: 1, sceneId: 'sc-b1', target: 'B', itemId: 'layerB-1' }],
            },
          ],
        },
        direction: {
          generatedAt: new Date().toISOString(),
          provider: 'codex',
          showArcSummary: 'Sync rigoroso',
          neuralMemoriesUsed: 0,
          antiRepetitionNote: '',
          approved: false,
          layerA: [
            {
              id: 'layerA-1',
              cutNumber: 1,
              startSec: 0,
              endSec: 6,
              durationSec: 6,
              section: 'Intro',
              intervalClass: 'instrumental',
              requiresLipSync: false,
              lyricExcerpt: '',
              framing: 'Wide',
              cameraAngle: 'Front',
              cameraMotion: 'Push',
              performerAction: 'Intro',
              stageState: 'Palco',
              lightingCue: 'Âmbar',
              referenceIds: [],
              imagePrompt: 'Prompt A1 pendente',
              videoPrompt: 'Intro',
              audioSource: 'original_master',
              frameStatus: 'sent_to_flow',
              approved: false,
            },
            {
              id: 'layerA-2',
              cutNumber: 2,
              startSec: 6,
              endSec: 13,
              durationSec: 7,
              section: 'Verso',
              intervalClass: 'lead_vocal',
              requiresLipSync: true,
              lyricExcerpt: 'Verso',
              framing: 'MCU',
              cameraAngle: 'Front',
              cameraMotion: 'Steady',
              performerAction: 'Canta',
              stageState: 'Centro',
              lightingCue: 'Âmbar',
              referenceIds: [],
              imagePrompt: 'Prompt A2 rejeitado',
              videoPrompt: 'Singing',
              audioSource: 'original_master',
              frameImagePath: rejectedImg,
              frameStatus: 'approved',
              approved: true,
            },
            {
              id: 'layerA-3',
              cutNumber: 3,
              startSec: 13,
              endSec: 20,
              durationSec: 7,
              section: 'Refrão',
              intervalClass: 'lead_vocal',
              requiresLipSync: true,
              lyricExcerpt: 'Refrão',
              framing: 'CU',
              cameraAngle: 'Front',
              cameraMotion: 'Push',
              performerAction: 'Refrão',
              stageState: 'Centro',
              lightingCue: 'Dourado',
              referenceIds: [],
              imagePrompt: 'Prompt A3 REFINADO NOVO',
              videoPrompt: 'Chorus',
              audioSource: 'original_master',
              frameImagePath: null,
              frameStatus: 'pending',
              approved: false,
            },
          ],
          layerB: [
            {
              id: 'layerB-1',
              index: 1,
              startSec: 8,
              endSec: 12,
              durationSec: 4,
              kind: 'audience_singing',
              title: 'Plateia',
              actionDescription: 'Plateia canta',
              cameraMotion: 'Pan',
              stageStateSync: 'Plateia',
              lightingCueSync: 'Âmbar',
              engine: 'atlas_flow',
              audioSource: 'none',
              referenceIds: [],
              imagePrompt: 'Audience smiling',
              videoPrompt: 'Crowd swaying',
              frameImagePath: approvedBImg,
              frameStatus: 'approved',
              approved: true,
            },
          ],
          validation: {
            valid: true,
            layerACount: 3,
            layerALipSyncCount: 2,
            layerACoveragePct: 100,
            layerBCount: 1,
            layerBCoveragePct: 20,
            framesApprovedCount: 2,
            framesTotalCount: 4,
            warnings: [],
          },
        },
      },
      baseDeps,
    )

    const syncDeps: LiveDirectorRuntimeDeps = {
      ...baseDeps,
      listFlowBatches: () =>
        [
          {
            id: 'batch-img',
            mode: 'image_only',
            scenes: [
              {
                id: 'sc-a1',
                sceneNumber: 1,
                imagePrompt: 'Prompt A1 pendente',
                selectedImageAssetId: 'img-pend',
                selectedVideoAssetId: null,
                assets: [{ id: 'img-pend', kind: 'generated_image', approvalStatus: 'pending', filePath: pendingImg }],
              },
              {
                id: 'sc-a2',
                sceneNumber: 2,
                imagePrompt: 'Prompt A2 rejeitado',
                selectedImageAssetId: null,
                selectedVideoAssetId: null,
                assets: [{ id: 'img-rej', kind: 'generated_image', approvalStatus: 'rejected', filePath: rejectedImg }],
              },
              {
                id: 'sc-a3',
                sceneNumber: 3,
                imagePrompt: 'Prompt A3 ANTIGO ANTES DO REFINE',
                selectedImageAssetId: 'img-old-approved',
                selectedVideoAssetId: null,
                assets: [{ id: 'img-old-approved', kind: 'generated_image', approvalStatus: 'approved', filePath: approvedBImg }],
              },
            ],
          },
          {
            id: 'batch-vid',
            mode: 'image_then_animate',
            scenes: [
              {
                id: 'sc-b1',
                sceneNumber: 1,
                imagePrompt: 'Audience smiling',
                selectedImageAssetId: null,
                selectedVideoAssetId: 'vid-2',
                assets: [
                  { id: 'vid-1', kind: 'animated_video', approvalStatus: 'approved', filePath: vid1 },
                  { id: 'vid-2', kind: 'animated_video', approvalStatus: 'approved', filePath: vid2 },
                ],
              },
            ],
          },
        ] as never,
    }

    const res = await syncLiveDirectorFlowOutputs(project.id, syncDeps)
    const dir = res.workspace.plan.direction!
    // 1) Imagem pendente NÃO foi promovida
    expect(dir.layerA[0]?.frameImagePath ?? null).toBeNull()
    expect(dir.layerA[0]?.approved).toBe(false)
    // 2) Imagem rejeitada foi limpa do plano
    expect(dir.layerA[1]?.frameImagePath ?? null).toBeNull()
    expect(dir.layerA[1]?.approved).toBe(false)
    // 3) Cena refinada com prompt divergente NÃO re-aprovou imagem antiga
    expect(dir.layerA[2]?.frameImagePath ?? null).toBeNull()
    expect(dir.layerA[2]?.approved).toBe(false)
    // 4) Vídeo v2 selecionado substituiu v1
    expect(dir.layerB[0]?.videoPath).toBe(vid2)
    expect(res.syncedVideos).toBe(1)
  })

  it('injeta imagem de erro marcado no Atlas Neural como EXEMPLO NEGATIVO PROIBIDO via Visão, isola refs de plateia e garante consentimento no layerB_videos', async () => {
    const project = projectRepository.create({
      name: 'Show Vision Negativo + B-roll',
      projectType: 'music',
      projectFolderPath: tempDir,
    })
    setNeuralEnabled('owner-a', { expectedAccountId: 'owner-a', enabled: true })

    const rejectedErrImg = path.join(tempDir, 'erro-cantor-fora-palco.jpg')
    const stageImg = path.join(tempDir, 'stage-ok.jpg')
    const bandImg = path.join(tempDir, 'band-white.jpg')
    const singerImg = path.join(tempDir, 'singer-white.jpg')
    const brollFrameImg = path.join(tempDir, 'broll-start.jpg')
    for (const p of [rejectedErrImg, stageImg, bandImg, singerImg, brollFrameImg]) {
      fs.writeFileSync(p, Buffer.from('jpg-stub'))
    }

    // Registra o startFrame previamente com uploadRightsConsented: false (como faz approveSceneImage)
    const existingRow = flowImagesRegistry.registerImage({
      projectId: project.id,
      localPath: brollFrameImg,
      name: 'B-roll aprovado',
      origin: 'video_generated',
      type: 'imagem_aprovada',
      approvalStatus: 'approved',
      reusable: true,
      uploadRightsConsented: false,
    })
    expect(existingRow.uploadRightsConsented).toBe(false)

    const runChatPrompt = vi.fn().mockResolvedValue(
      JSON.stringify({
        showArcSummary: 'Show com exemplo negativo.',
        stageBlockingSummary: 'Centro fixo.',
        cameraRig: [{ id: 'CAM 1', name: 'Frontal', lensAndFraming: '50mm', angleAndBackground: 'Stage' }],
        layerA: [
          {
            cutNumber: 1,
            cameraId: 'CAM 1',
            framing: 'Wide',
            cameraAngle: 'Front',
            cameraMotion: 'Push',
            performerAction: 'Intro',
            stageState: 'Centro',
            lightingCue: 'Âmbar',
            referenceIds: ['ref-stage'],
            imagePrompt: 'Wide shot on stage.',
            videoPrompt: 'Wide shot moving slowly.',
          },
          {
            cutNumber: 2,
            cameraId: 'CAM 1',
            framing: 'MCU',
            cameraAngle: 'Front',
            cameraMotion: 'Steady',
            performerAction: 'Verso',
            stageState: 'Centro',
            lightingCue: 'Âmbar',
            referenceIds: ['ref-stage'],
            imagePrompt: 'Medium close-up on stage.',
            videoPrompt: 'Singing with lips in sync.',
          },
          {
            cutNumber: 3,
            cameraId: 'CAM 1',
            framing: 'CU',
            cameraAngle: 'Front',
            cameraMotion: 'Push',
            performerAction: 'Refrão',
            stageState: 'Centro',
            lightingCue: 'Dourado',
            referenceIds: ['ref-stage'],
            imagePrompt: 'Close-up on stage.',
            videoPrompt: 'Belting chorus.',
          },
        ],
        layerB: [
          {
            startSec: 7,
            endSec: 11,
            kind: 'fan_reaction',
            title: 'Fã emocionada na plateia',
            actionDescription: 'Close no rosto de fã sorrindo na fila da frente',
            cameraMotion: 'Handheld',
            stageStateSync: 'Primeira fila',
            lightingCueSync: 'Spill dourado',
            engine: 'atlas_flow',
            referenceIds: ['ref-stage', 'ref-band'],
            imagePrompt: 'Close-up of smiling fan in auditorium seat under warm stage spill.',
            videoPrompt: 'Fan smiles softly with closed silent lips.',
          },
          {
            startSec: 14,
            endSec: 18,
            kind: 'audience_singing',
            title: 'Plateia vendo banda e cantor no palco',
            actionDescription: 'Plano atrás da plateia olhando para o palco com cantor e banda ao fundo',
            cameraMotion: 'Crane sweep',
            stageStateSync: 'Plateia olhando o palco',
            lightingCueSync: 'Contraluz dourado',
            engine: 'atlas_flow',
            referenceIds: ['ref-stage'],
            imagePrompt: 'Over-the-shoulder audience view looking at the stage with singer and band performing ahead.',
            videoPrompt: 'Camera rises behind crowd watching stage.',
          },
        ],
      }),
    )

    const deps: LiveDirectorRuntimeDeps = {
      getUserDataDir: () => tempDir,
      readMusicPlan: (pid, tid) => sampleMusicPlan(pid, tid),
      resolveOwner: async () => 'owner-a',
      checkDemucsAvailable: async () => false,
      runtimeManager: {
        getStatus: () => ({ connected: true, authenticated: true, message: 'Conectado' } as never),
      },
      codexService: {
        getStatus: () => ({ connected: true, authenticated: true, message: 'Conectado' } as never),
        runChatPrompt,
      },
    }

    await saveLiveDirectorNeuralRule(
      {
        projectId: project.id,
        scope: 'project',
        category: 'Erro visual marcado',
        title: 'Cantor abaixo da borda do palco',
        text: 'Jamais enquadrar o cantor abaixo da borda do palco.',
        rejectedImagePath: rejectedErrImg,
        confirmImmediately: true,
      },
      deps,
    )

    const ws0 = await getLiveDirectorWorkspace(project.id, deps)
    saveLiveDirectorPlan(
      project.id,
      {
        ...ws0.plan,
        concept: {
          id: 'c-neg',
          title: 'Teatro',
          venue: 'Teatro',
          atmosphere: 'Ao vivo',
          wardrobeSummary: 'Couro',
          bandLineup: 'Banda completa',
          lightingPalette: 'Âmbar',
          userBrief: '',
          approved: true,
        },
        references: [
          { id: 'ref-stage', role: 'stage', label: 'Palco com Todos', prompt: 'Stage', filePath: stageImg, source: 'flow_generated', approved: true },
          { id: 'ref-singer', role: 'singer', label: 'Cantor Look', prompt: 'Singer', filePath: singerImg, source: 'flow_generated', approved: true },
          { id: 'ref-band', role: 'band', label: 'Banda Look', prompt: 'Band', filePath: bandImg, source: 'flow_generated', approved: true },
        ],
      },
      deps,
    )

    const directed = await generateLiveDirectorDirection({ projectId: project.id, trackId: 'trk-1', provider: 'codex' }, deps)
    const [promptSent, , , override] = runChatPrompt.mock.calls[0]!
    expect(String(promptSent)).toContain('EXEMPLO NEGATIVO PROIBIDO')
    expect((override?.imagePaths as string[])).toContain(rejectedErrImg)

    // Verifica refs de B-roll de plateia: close frontal de fã NUNCA anexa Palco com Todos/Banda atrás das costas (contra-plano);
    // plano explicitamente por trás da plateia olhando para o palco anexa Palco + Cantor + Banda com trava 100% de costas para a câmera!
    const framesRes = await sendLiveDirectorToFlow({ projectId: project.id, target: 'layerB_frames' }, deps)
    const framesBatch = flowVideoRepository.listBatches(project.id).find((b) => b.id === framesRes.batchId)!
    const fanOnlyNames = (framesBatch.scenes[0]?.refOverrides.includeIds ?? []).map(
      (id) => framesBatch.scenes[0]?.refOverrides.snapshots?.[id]?.name,
    )
    const stageFacingNames = (framesBatch.scenes[1]?.refOverrides.includeIds ?? []).map(
      (id) => framesBatch.scenes[1]?.refOverrides.snapshots?.[id]?.name,
    )
    expect(framesBatch.scenes[0]?.refOverrides.selectionMode).toBe('exact')
    expect(fanOnlyNames).toEqual([])
    expect(fanOnlyNames).not.toContain('Palco com Todos')
    expect(fanOnlyNames).not.toContain('Banda Look')
    expect(framesBatch.scenes[0]?.imagePrompt).toContain('AUDIENCE REVERSE-ANGLE — STAGE BEHIND CAMERA')
    expect(stageFacingNames).toEqual(['Palco com Todos', 'Cantor Look', 'Banda Look'])
    expect(framesBatch.scenes[1]?.imagePrompt).toContain('AUDIENCE FACING STAGE — ZERO BACKS TO STAGE')

    // Marca startFrame aprovado e envia layerB_videos — garante upgrade de uploadRightsConsented=true e reusable=false!
    saveLiveDirectorPlan(
      project.id,
      {
        ...directed.plan,
        direction: {
          ...directed.plan.direction!,
          layerB: directed.plan.direction!.layerB.map((s, idx) =>
            idx === 0 ? { ...s, frameImagePath: brollFrameImg, frameStatus: 'approved', approved: true } : s,
          ),
        },
      },
      deps,
    )
    await sendLiveDirectorToFlow({ projectId: project.id, target: 'layerB_videos' }, deps)
    const updatedRow = flowImagesRegistry.getById(existingRow.id)
    expect(updatedRow?.uploadRightsConsented).toBe(true)
    expect(updatedRow?.reusable).toBe(false)
    expect(updatedRow?.type).toBe('imagem_aprovada')
  })

  it('prepareLiveDirectorLipSyncQueue isola pasta lipsync-broll na Camada B e preserva fila anterior se FFmpeg falhar', async () => {
    const projectDir = path.join(tempDir, 'show-lipsync-layerb')
    fs.mkdirSync(projectDir, { recursive: true })
    const masterPath = path.join(projectDir, 'master.wav')
    const instPath = path.join(projectDir, 'no_vocals.wav')
    const frameB = path.join(projectDir, 'frame-b.jpg')
    const prevImg = path.join(projectDir, 'prev-a.jpg')
    for (const p of [masterPath, instPath, frameB, prevImg]) {
      fs.writeFileSync(p, Buffer.from('stub'))
    }

    const project = projectRepository.create({
      name: 'Show LipSync LayerB',
      projectType: 'music',
      projectFolderPath: projectDir,
    })
    const trackId = 'trk-ls-1'
    const now = new Date().toISOString()
    activeDb
      .prepare(
        `INSERT INTO music_tracks
          (id, project_id, channel_id, name, original_path, preview_path, duration, cut_mode, cuts_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(trackId, project.id, null, 'Master', masterPath, masterPath, 20, 'manual', '[]', now, now)

    // Cria 1 item pré-existente na fila ativa
    const prevRef = lipSyncRefRepository.create({
      projectId: project.id,
      label: 'A01 · Anterior',
      prompt: 'Previous scene',
      lyrics: '',
      imagePath: prevImg,
      subject: 'singer',
    })

    const baseDeps: LiveDirectorRuntimeDeps = {
      getUserDataDir: () => tempDir,
      readMusicPlan: (pid, tid) => sampleMusicPlan(pid, tid),
      checkDemucsAvailable: async () => false,
    }
    const base = await getLiveDirectorWorkspace(project.id, baseDeps)
    saveLiveDirectorPlan(
      project.id,
      {
        ...base.plan,
        trackId,
        instrumentalAudio: {
          status: 'ready',
          source: 'uploaded',
          trackId,
          filePath: instPath,
          fileName: 'no_vocals.wav',
          durationSec: 20,
          durationDeltaSec: 0,
          detail: 'Pronto',
        },
        direction: {
          generatedAt: now,
          provider: 'codex',
          showArcSummary: 'Show',
          neuralMemoriesUsed: 0,
          antiRepetitionNote: '',
          approved: true,
          layerA: [],
          layerB: [
            {
              id: 'layerB-1',
              index: 1,
              startSec: 5,
              endSec: 9,
              durationSec: 4,
              kind: 'guitar_solo',
              title: 'Solo guitarra',
              actionDescription: 'Guitarrista toca',
              cameraMotion: 'Track',
              stageStateSync: 'Direita',
              lightingCueSync: 'Âmbar',
              engine: 'comfy_music_broll',
              audioSource: 'instrumental_no_vocals',
              referenceIds: [],
              imagePrompt: 'Guitarist close-up',
              videoPrompt: 'Guitarist strums on beat',
              frameImagePath: frameB,
              frameStatus: 'approved',
              approved: true,
            },
          ],
          validation: {
            valid: true,
            layerACount: 0,
            layerALipSyncCount: 0,
            layerACoveragePct: 0,
            layerBCount: 1,
            layerBCoveragePct: 20,
            framesApprovedCount: 1,
            framesTotalCount: 1,
            warnings: [],
          },
        },
      },
      baseDeps,
    )

    // 1) Se FFmpeg falhar no sliceWav, a fila ativa anterior NÃO é apagada!
    await expect(
      prepareLiveDirectorLipSyncQueue(
        { projectId: project.id, trackId, layer: 'B' },
        {
          ...baseDeps,
          exportWavSlice: async () => {
            throw new Error('FFmpeg simulated failure')
          },
        },
      ),
    ).rejects.toThrow('FFmpeg simulated failure')
    expect(lipSyncRefRepository.list({ projectId: project.id, status: 'active' }).map((r) => r.id)).toEqual([prevRef.id])

    // 2) Quando sliceWav sucede, Camada B retorna pasta separada `lipsync-broll` e substitui a fila
    const createMinimalWavBuffer = () => {
      const sampleRate = 8000
      const numSamples = 4000 // 0.5s
      const dataSize = numSamples * 2
      const buf = Buffer.alloc(44 + dataSize)
      buf.write('RIFF', 0)
      buf.writeUInt32LE(36 + dataSize, 4)
      buf.write('WAVE', 8)
      buf.write('fmt ', 12)
      buf.writeUInt32LE(16, 16) // PCM chunk size
      buf.writeUInt16LE(1, 20) // PCM
      buf.writeUInt16LE(1, 22) // mono
      buf.writeUInt32LE(sampleRate, 24)
      buf.writeUInt32LE(sampleRate * 2, 28)
      buf.writeUInt16LE(2, 32)
      buf.writeUInt16LE(16, 34)
      buf.write('data', 36)
      buf.writeUInt32LE(dataSize, 40)
      return buf
    }
    const prepared = await prepareLiveDirectorLipSyncQueue(
      { projectId: project.id, trackId, layer: 'B' },
      {
        ...baseDeps,
        exportWavSlice: async ({ targetPath }) => {
          fs.writeFileSync(targetPath, createMinimalWavBuffer())
        },
      },
    )
    expect(prepared.preparedCount).toBe(1)
    expect(path.basename(prepared.outputDir)).toBe('lipsync-broll')
    const activeAfter = lipSyncRefRepository.list({ projectId: project.id, status: 'active' })
    expect(activeAfter).toHaveLength(1)
    expect(activeAfter[0]?.label).toContain('B01')
  })

  it('registra referências em pastas com acento maiúsculo (ex.: "À Meia-Noite Eu Vou Cantar") sem erro de SQLite LOWER()', async () => {
    const accentedDir = path.join(tempDir, 'À Meia-Noite Eu Vou Cantar')
    fs.mkdirSync(accentedDir, { recursive: true })
    const singerFile = path.join(accentedDir, '1.jpg')
    const bandFile = path.join(accentedDir, '2.jpg')
    const micFile = path.join(accentedDir, '3.jpg')
    const venueFile = path.join(accentedDir, '4.jpg')
    fs.writeFileSync(singerFile, Buffer.from('unique-singer-bytes'))
    fs.writeFileSync(bandFile, Buffer.from('unique-band-bytes'))
    fs.writeFileSync(micFile, Buffer.from('unique-mic-bytes'))
    fs.writeFileSync(venueFile, Buffer.from('unique-venue-bytes'))

    const project = projectRepository.create({
      name: 'À Meia-Noite Eu Vou Cantar',
      projectType: 'music',
      projectFolderPath: accentedDir,
    })

    const deps: LiveDirectorRuntimeDeps = {
      getUserDataDir: () => tempDir,
      readMusicPlan: (pid, tid) => sampleMusicPlan(pid, tid),
      checkDemucsAvailable: async () => false,
    }
    const base = await getLiveDirectorWorkspace(project.id, deps)
    saveLiveDirectorPlan(
      project.id,
      {
        ...base.plan,
        references: [
          { id: 'r1', role: 'singer', label: 'Cantor Look', prompt: 'Singer', filePath: singerFile, source: 'flow_generated', approved: true },
          { id: 'r2', role: 'band', label: 'Banda Look', prompt: 'Band', filePath: bandFile, source: 'flow_generated', approved: true },
          { id: 'r3', role: 'microphone', label: 'Microfone', prompt: 'Mic', filePath: micFile, source: 'flow_generated', approved: true },
          { id: 'r4', role: 'venue', label: 'Cenário vazio', prompt: 'Venue', filePath: venueFile, source: 'flow_generated', approved: true },
          { id: 'r5', role: 'stage', label: 'Palco com Todos', prompt: 'Wide stage with singer and band', filePath: null, source: 'flow_planned', approved: false },
        ],
      },
      deps,
    )

    const res = await sendLiveDirectorToFlow({ projectId: project.id, target: 'references_stage' }, deps)
    expect(res.sceneCount).toBe(1)
    expect(flowImagesRegistry.isKnownImagePath(singerFile)).toBe(true)
    const batch = flowVideoRepository.listBatches(project.id).find((b) => b.id === res.batchId)!
    expect(batch.scenes[0]?.refOverrides.includeIds).toHaveLength(4)
  })

  it('unifica Imagens e Vídeos B-roll no mesmo lote canônico (para o sidebar do Flow mostrar ambos juntos) e consolida lotes legados separados', async () => {
    const project = projectRepository.create({
      name: 'Show Sidebar Unificada',
      projectType: 'music',
      projectFolderPath: tempDir,
    })
    const stageImg = path.join(tempDir, 'uni-stage.jpg')
    const brollStart = path.join(tempDir, 'uni-broll-frame.jpg')
    fs.writeFileSync(stageImg, Buffer.from('stage-img'))
    fs.writeFileSync(brollStart, Buffer.from('broll-img'))

    const deps: LiveDirectorRuntimeDeps = {
      getUserDataDir: () => tempDir,
      readMusicPlan: (pid, tid) => sampleMusicPlan(pid, tid),
      checkDemucsAvailable: async () => false,
    }
    const base = await getLiveDirectorWorkspace(project.id, deps)
    saveLiveDirectorPlan(
      project.id,
      {
        ...base.plan,
        references: [
          { id: 'r-stage', role: 'stage', label: 'Palco com Todos', prompt: 'Stage', filePath: stageImg, source: 'flow_generated', approved: true },
        ],
        direction: {
          generatedAt: new Date().toISOString(),
          provider: 'codex',
          showArcSummary: 'Unificado',
          neuralMemoriesUsed: 0,
          antiRepetitionNote: '',
          approved: true,
          layerA: [],
          layerB: [
            {
              id: 'layerB-1',
              index: 1,
              startSec: 4,
              endSec: 8,
              durationSec: 4,
              kind: 'audience_singing',
              title: 'Plateia emocionada',
              actionDescription: 'Plateia sorrindo',
              cameraMotion: 'Slow drift',
              stageStateSync: 'Plateia',
              lightingCueSync: 'Âmbar',
              engine: 'atlas_flow',
              audioSource: 'none',
              referenceIds: ['r-stage'],
              imagePrompt: 'Audience smiling in warm amber glow.',
              videoPrompt: 'Single continuous shot of fan smiling gently.',
              frameImagePath: null,
              frameStatus: 'pending',
              approved: false,
            },
          ],
          validation: {
            valid: true,
            layerACount: 0,
            layerALipSyncCount: 0,
            layerACoveragePct: 0,
            layerBCount: 1,
            layerBCoveragePct: 20,
            framesApprovedCount: 0,
            framesTotalCount: 1,
            warnings: [],
          },
        },
      },
      deps,
    )

    // 1) Envia imagem B-roll -> cria lote canônico
    const imgRes = await sendLiveDirectorToFlow({ projectId: project.id, target: 'layerB_frames' }, deps)
    // Simula aprovação do frame B-roll e envia B-roll para Vídeos Veo 3
    const wsMid = await getLiveDirectorWorkspace(project.id, deps)
    saveLiveDirectorPlan(
      project.id,
      {
        ...wsMid.plan,
        direction: {
          ...wsMid.plan.direction!,
          layerB: wsMid.plan.direction!.layerB.map((s) => ({
            ...s,
            frameImagePath: brollStart,
            frameStatus: 'approved',
            approved: true,
          })),
        },
      },
      deps,
    )
    const vidRes = await sendLiveDirectorToFlow({ projectId: project.id, target: 'layerB_videos' }, deps)

    // Mesmo batchId unificado! Sidebar do Flow vê 1 imagem + 1 vídeo simultaneamente.
    expect(vidRes.batchId).toBe(imgRes.batchId)
    const batches = flowVideoRepository.listBatches(project.id)
    expect(batches).toHaveLength(1)
    const unified = batches[0]!
    expect(unified.scenes.filter((s) => s.mode === 'image_only')).toHaveLength(1)
    expect(unified.scenes.filter((s) => s.mode === 'image_then_animate')).toHaveLength(1)

    // 2) Simula show legado que tinha lote separado `Live Director — Vídeos Camada B` e valida consolidação automática
    const legacyVidBatch = flowVideoRepository.createBatch({
      projectId: project.id,
      title: 'Live Director — Vídeos Camada B (Show Sidebar Unificada)',
      mode: 'image_then_animate',
      approvalPolicy: 'manual',
    })
    flowVideoRepository.importScenes(
      legacyVidBatch.id,
      [{ sceneNumber: 1, mode: 'image_then_animate', imagePrompt: 'Extra crowd shot', motionPrompt: 'Slow pan' }],
      { surface: 'videos' },
    )
    expect(flowVideoRepository.listBatches(project.id)).toHaveLength(2)

    await getLiveDirectorWorkspace(project.id, deps)
    const afterConsolidation = flowVideoRepository.listBatches(project.id)
    expect(afterConsolidation).toHaveLength(1)
    expect(afterConsolidation[0]!.scenes.filter((s) => s.mode === 'image_only')).toHaveLength(1)
    expect(afterConsolidation[0]!.scenes.filter((s) => s.mode !== 'image_only')).toHaveLength(2)
  })

  it('deleteLiveDirectorShow apaga tudo do Atlas (banco, AppData, imagens e subpastas geradas) mas preserva a pasta e a música original', async () => {
    const showDir = path.join(tempDir, 'Show Para Excluir')
    fs.mkdirSync(showDir, { recursive: true })
    const originalSong = path.join(showDir, 'minha-musica.mp3')
    const extraUserNote = path.join(showDir, 'letra.txt')
    const generatedImg1 = path.join(showDir, '1.jpg')
    const generatedImg2 = path.join(showDir, '2.jpg')
    const lipsyncDir = path.join(showDir, 'lipsync')
    const brollDir = path.join(showDir, 'lipsync-broll')
    const videosDir = path.join(showDir, 'videos')
    const ldAudioDir = path.join(showDir, 'live-director-lipsync')
    fs.mkdirSync(lipsyncDir, { recursive: true })
    fs.mkdirSync(brollDir, { recursive: true })
    fs.mkdirSync(videosDir, { recursive: true })
    fs.mkdirSync(ldAudioDir, { recursive: true })
    fs.writeFileSync(originalSong, Buffer.from('mp3-original'))
    fs.writeFileSync(extraUserNote, 'Letra original do usuário')
    fs.writeFileSync(generatedImg1, Buffer.from('jpg-1'))
    fs.writeFileSync(generatedImg2, Buffer.from('jpg-2'))
    fs.writeFileSync(path.join(lipsyncDir, '1.mp4'), Buffer.from('mp4-a'))
    fs.writeFileSync(path.join(brollDir, '1.mp4'), Buffer.from('mp4-b'))
    fs.writeFileSync(path.join(videosDir, '1.mp4'), Buffer.from('mp4-v'))
    fs.writeFileSync(path.join(ldAudioDir, 'A001.wav'), Buffer.from('wav-a'))

    const project = projectRepository.create({
      name: 'Show Para Excluir',
      projectType: 'music',
      projectFolderPath: showDir,
    })
    const now = new Date().toISOString()
    activeDb
      .prepare(
        `INSERT INTO music_tracks
          (id, project_id, channel_id, name, original_path, preview_path, duration, cut_mode, cuts_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run('trk-del-1', project.id, null, 'Minha Musica', originalSong, originalSong, 180, 'manual', '[]', now, now)

    // Cria arquivos internos do show em userData + lote Flow + LipSyncRef
    const flowPreviewDir = path.join(tempDir, 'flow-videos', project.id)
    const uploadedStemDir = path.join(tempDir, 'music-intelligence', 'stems', 'uploaded', project.id)
    fs.mkdirSync(flowPreviewDir, { recursive: true })
    fs.mkdirSync(uploadedStemDir, { recursive: true })
    fs.writeFileSync(path.join(flowPreviewDir, 'preview.jpg'), Buffer.from('prev'))
    fs.writeFileSync(path.join(uploadedStemDir, 'inst.wav'), Buffer.from('inst'))

    const deps: LiveDirectorRuntimeDeps = {
      getUserDataDir: () => tempDir,
      readMusicPlan: (pid, tid) => sampleMusicPlan(pid, tid),
      checkDemucsAvailable: async () => false,
    }
    const base = await getLiveDirectorWorkspace(project.id, deps)
    saveLiveDirectorPlan(project.id, { ...base.plan, trackId: 'trk-del-1' }, deps)
    const planFile = path.join(tempDir, 'live-director', `${project.id}.json`)
    expect(fs.existsSync(planFile)).toBe(true)

    const batch = flowVideoRepository.createBatch({
      projectId: project.id,
      title: 'Live Director — Show Para Excluir',
      mode: 'image_only',
      approvalPolicy: 'manual',
    })
    const withScene = flowVideoRepository.importScenes(
      batch.id,
      [{ sceneNumber: 1, mode: 'image_only', imagePrompt: 'Stage shot' }],
      { surface: 'images' },
    )!
    lipSyncRefRepository.create({
      projectId: project.id,
      label: 'A01',
      prompt: 'Singing',
      lyrics: '',
      imagePath: generatedImg1,
      subject: 'singer',
    })

    // 1) Bloqueia exclusão se houver geração realmente ativa (lote running + cena gerando) no Flow
    flowVideoRepository.updateBatch(batch.id, { status: 'running' })
    flowVideoRepository.updateScene(withScene.scenes[0]!.id, { status: 'generating_image' })
    await expect(deleteLiveDirectorShow(project.id, deps)).rejects.toThrow(/geração no Estúdio Flow/i)

    // 2) Com lote pausado (mesmo que tenha cena 'queued' antiga), exclui tudo mantendo APENAS a pasta + música original (+ nota do usuário)
    flowVideoRepository.updateBatch(batch.id, { status: 'paused' })
    flowVideoRepository.updateScene(withScene.scenes[0]!.id, { status: 'queued' })
    const res = await deleteLiveDirectorShow(project.id, deps)
    expect(res.deleted).toBe(true)
    expect(res.folderPreserved).toBe(path.resolve(showDir))
    expect(res.preservedMusicFiles).toContain('minha-musica.mp3')
    expect(res.removedFolderFiles).toBeGreaterThanOrEqual(2)
    expect(res.removedFolderDirs).toBe(4)

    // Pasta e música original continuam 100% intactos!
    expect(fs.existsSync(showDir)).toBe(true)
    expect(fs.existsSync(originalSong)).toBe(true)
    expect(fs.existsSync(extraUserNote)).toBe(true)

    // Tudo gerado pelo Atlas foi removido do disco e do banco!
    expect(fs.existsSync(generatedImg1)).toBe(false)
    expect(fs.existsSync(generatedImg2)).toBe(false)
    expect(fs.existsSync(lipsyncDir)).toBe(false)
    expect(fs.existsSync(brollDir)).toBe(false)
    expect(fs.existsSync(videosDir)).toBe(false)
    expect(fs.existsSync(ldAudioDir)).toBe(false)
    expect(fs.existsSync(planFile)).toBe(false)
    expect(fs.existsSync(flowPreviewDir)).toBe(false)
    expect(fs.existsSync(uploadedStemDir)).toBe(false)
    expect(projectRepository.get(project.id)).toBeNull()
    expect(flowVideoRepository.listBatches(project.id)).toHaveLength(0)
    expect(lipSyncRefRepository.list({ projectId: project.id })).toHaveLength(0)
  })

  it('assembleLiveDirectorEditorTimeline organiza 4 faixas no Editor (B-Roll > Plateia > Banda > LipSync Cantor) sem duplicar e preservando sync PCM', async () => {
    const showDir = path.join(tempDir, 'Show Editor 4 Faixas')
    const lipsyncDir = path.join(showDir, 'lipsync')
    const brollRunpodDir = path.join(showDir, 'lipsync-broll')
    const flowVideosDir = path.join(showDir, 'videos')
    fs.mkdirSync(lipsyncDir, { recursive: true })
    fs.mkdirSync(brollRunpodDir, { recursive: true })
    fs.mkdirSync(flowVideosDir, { recursive: true })

    const clipA1Inst = path.join(lipsyncDir, '1.mp4')
    const clipA2Vocal = path.join(lipsyncDir, '2.mp4')
    const clipBGuitar = path.join(brollRunpodDir, '1.mp4')
    const clipBAudience = path.join(flowVideosDir, '1.mp4')
    const clipBStage = path.join(flowVideosDir, '2.mp4')
    for (const p of [clipA1Inst, clipA2Vocal, clipBGuitar, clipBAudience, clipBStage]) {
      fs.writeFileSync(p, Buffer.from('mp4-stub'))
    }

    const project = projectRepository.create({
      name: 'Show Editor 4 Faixas',
      projectType: 'music',
      projectFolderPath: showDir,
    })

    const deps: LiveDirectorRuntimeDeps = {
      getUserDataDir: () => tempDir,
      readMusicPlan: (pid, tid) => sampleMusicPlan(pid, tid),
      checkDemucsAvailable: async () => false,
      importEditorVideo: async ({ editorProjectId, filePath, origin }) =>
        editorRepository.createAsset({
          projectId: editorProjectId,
          kind: 'video',
          origin,
          name: path.basename(filePath),
          sourcePath: filePath,
          duration: 12,
          width: 1600,
          height: 896,
          fps: 24,
          hasAudio: origin === 'lipsync',
        }),
    }

    const base = await getLiveDirectorWorkspace(project.id, deps)
    const now = new Date().toISOString()
    saveLiveDirectorPlan(
      project.id,
      {
        ...base.plan,
        durationSec: 20,
        direction: {
          generatedAt: now,
          provider: 'codex',
          showArcSummary: '4 faixas',
          neuralMemoriesUsed: 0,
          antiRepetitionNote: '',
          approved: true,
          layerA: [
            {
              id: 'layerA-1',
              cutNumber: 1,
              startSec: 0,
              endSec: 6,
              durationSec: 6,
              section: 'Intro',
              intervalClass: 'instrumental',
              requiresLipSync: false,
              lyricExcerpt: '',
              framing: 'Wide',
              cameraAngle: 'Front',
              cameraMotion: 'Push',
              performerAction: 'Banda abre',
              stageState: 'Palco',
              lightingCue: 'Âmbar',
              referenceIds: [],
              imagePrompt: 'Band intro',
              videoPrompt: 'Band plays intro',
              audioSource: 'original_master',
              frameStatus: 'approved',
              approved: true,
            },
            {
              id: 'layerA-2',
              cutNumber: 2,
              startSec: 6,
              endSec: 13,
              durationSec: 7,
              section: 'Verso',
              intervalClass: 'lead_vocal',
              requiresLipSync: true,
              lyricExcerpt: 'A noite acende',
              framing: 'MCU',
              cameraAngle: 'Front',
              cameraMotion: 'Steady',
              performerAction: 'Cantor canta',
              stageState: 'Centro',
              lightingCue: 'Âmbar',
              referenceIds: [],
              imagePrompt: 'Singer MCU',
              videoPrompt: 'Singer lipsync',
              audioSource: 'original_master',
              frameStatus: 'approved',
              approved: true,
            },
          ],
          layerB: [
            {
              id: 'layerB-1',
              index: 1,
              startSec: 7,
              endSec: 10,
              durationSec: 3,
              kind: 'guitar_solo',
              title: 'Solo guitarra',
              actionDescription: 'Guitarrista toca',
              cameraMotion: 'Track',
              stageStateSync: 'Esquerda',
              lightingCueSync: 'Âmbar',
              engine: 'comfy_music_broll',
              audioSource: 'instrumental_no_vocals',
              referenceIds: [],
              imagePrompt: 'Guitar solo',
              videoPrompt: 'Guitarist plays',
              frameStatus: 'approved',
              approved: true,
            },
            {
              id: 'layerB-2',
              index: 2,
              startSec: 10,
              endSec: 13,
              durationSec: 3,
              kind: 'fan_reaction',
              title: 'Fã emocionada',
              actionDescription: 'Fã sorrindo',
              cameraMotion: 'Drift',
              stageStateSync: 'Plateia',
              lightingCueSync: 'Dourado',
              engine: 'atlas_flow',
              audioSource: 'none',
              referenceIds: [],
              imagePrompt: 'Smiling fan',
              videoPrompt: 'Fan smiles',
              videoPath: clipBAudience,
              frameStatus: 'approved',
              approved: true,
            },
            {
              id: 'layerB-3',
              index: 3,
              startSec: 13,
              endSec: 17,
              durationSec: 4,
              kind: 'stage_wide',
              title: 'Luzes do palco',
              actionDescription: 'Plano aberto',
              cameraMotion: 'Crane',
              stageStateSync: 'Palco geral',
              lightingCueSync: 'Dourado',
              engine: 'atlas_flow',
              audioSource: 'none',
              referenceIds: [],
              imagePrompt: 'Wide stage lights',
              videoPrompt: 'Wide stage crane',
              videoPath: clipBStage,
              frameStatus: 'approved',
              approved: true,
            },
          ],
          validation: {
            valid: true,
            layerACount: 2,
            layerALipSyncCount: 1,
            layerACoveragePct: 100,
            layerBCount: 3,
            layerBCoveragePct: 50,
            framesApprovedCount: 5,
            framesTotalCount: 5,
            warnings: [],
          },
        },
      },
      deps,
    )

    const res = await assembleLiveDirectorEditorTimeline(project.id, deps)
    expect(res.totalPlaced).toBe(5)
    expect(res.placedCounts).toEqual({
      singer: 1, // A2 vocal
      band: 2, // A1 instrumental + B1 guitar_solo (lipsync-broll/1.mp4)
      audience: 1, // B2 fan_reaction (Flow)
      broll: 1, // B3 stage_wide (Flow)
    })

    const editorProj = editorRepository.getProject(res.editorProjectId)!
    const videoTrackNames = editorProj.timeline.tracks.filter((t) => t.kind === 'video').map((t) => t.name)
    // Ordem visual exata (índice 0 = topo que cobre as faixas de baixo!)
    expect(videoTrackNames.slice(0, 4)).toEqual([
      'B-Roll · Palco e Luzes',
      'Plateia · Fãs',
      'Banda · Instrumentos',
      'LipSync · Cantor',
    ])
    // Todos os clipes de vídeo entram mutados para manter a trilha master limpa
    expect(editorProj.timeline.clips.every((c) => c.muted && c.volume === 0)).toBe(true)

    // Simula ajuste PCM fino no clipe do cantor (6.12s) e roda de novo: idempotente e preserva 6.12s!
    const singerTrackId = editorProj.timeline.tracks.find((t) => t.name === 'LipSync · Cantor')!.id
    const singerClip = editorProj.timeline.clips.find((c) => c.trackId === singerTrackId)!
    editorRepository.updateProject(editorProj.id, {
      timeline: {
        ...editorProj.timeline,
        clips: editorProj.timeline.clips.map((c) => (c.id === singerClip.id ? { ...c, start: 6.12 } : c)),
      },
    })

    const res2 = await assembleLiveDirectorEditorTimeline(project.id, deps)
    expect(res2.totalPlaced).toBe(5)
    const after2 = editorRepository.getProject(res.editorProjectId)!
    expect(after2.timeline.clips).toHaveLength(5)
    expect(after2.timeline.clips.find((c) => c.id === singerClip.id)?.start).toBe(6.12)

    // Regerar a cena cria `2 1.mp4`: a montagem passa a usá-lo no mesmo lugar, sem empilhar.
    const secondTake = path.join(lipsyncDir, '2 1.mp4')
    fs.writeFileSync(secondTake, Buffer.from('mp4-take-2'))
    fs.utimesSync(secondTake, Date.now() / 1000 + 60, Date.now() / 1000 + 60)
    const singerSource = () => {
      const current = editorRepository.getProject(res.editorProjectId)!
      expect(current.timeline.clips).toHaveLength(5)
      const clip = current.timeline.clips.find((c) => c.id === singerClip.id)!
      expect(clip.start).toBe(6.12)
      return editorRepository.listAssets(current.id).find((asset) => asset.id === clip.assetId)!.sourcePath
    }
    await assembleLiveDirectorEditorTimeline(project.id, deps)
    expect(singerSource()).toBe(secondTake)

    const listed = await listLiveDirectorSceneTakes(project.id, deps)
    const scene = listed.find((item) => item.sceneId === 'layerA-2')!
    expect(scene.takes.map((take) => [path.basename(take.path), take.inUse])).toEqual([['2.mp4', false], ['2 1.mp4', true]])

    // Escolher o primeiro take troca o clipe na hora e a montagem seguinte respeita a escolha.
    await selectLiveDirectorSceneTake(project.id, 'layerA-2', clipA2Vocal, deps)
    expect(singerSource()).toBe(clipA2Vocal)
    await assembleLiveDirectorEditorTimeline(project.id, deps)
    expect(singerSource()).toBe(clipA2Vocal)
    await expect(selectLiveDirectorSceneTake(project.id, 'layerA-2', clipA1Inst, deps)).rejects.toThrow('não pertence')
  })

  it('integração ponta a ponta: ideias extraídas de fotos no Atlas Neural chegam ao prompt de direção do Live Director junto das regras de plateia, baterista, guitarrista e show de luzes', async () => {
    setNeuralEnabled('owner-a', { expectedAccountId: 'owner-a', enabled: true })
    const imgCrowd = path.join(tempDir, 'crowd-eyes.jpg')
    const imgGuitar = path.join(tempDir, 'guitar-neck.jpg')
    fs.writeFileSync(imgCrowd, Buffer.from([0xff, 0xd8, 0xff, 0xd9]))
    fs.writeFileSync(imgGuitar, Buffer.from([0xff, 0xd8, 0xff, 0xd9]))

    // 1) Estudo Visual no Chat Neural extrai cartões das fotos de exemplo
    const neuralStudy = await sendNeuralChat(
      'owner-a',
      {
        expectedAccountId: 'owner-a',
        mode: 'ai',
        provider: 'codex',
        scope: 'user',
        targetId: null,
        text: 'Extrair ideias de plateia e guitarra separando Flow e ComfyUI',
        imagePaths: [imgCrowd, imgGuitar],
      },
      {
        codexService: {
          runChatPrompt: vi.fn().mockResolvedValue(
            JSON.stringify({
              reply: 'Extraí 2 ideias cinematográficas reutilizáveis.',
              suggestions: [
                {
                  title: 'Macro de olhos refletindo luz do palco · Flow',
                  category: 'Plateia',
                  text: 'Macro nos olhos de um fã refletindo a luz do palco com sorriso ou lágrima. Adaptar ao gênero/local. Motor: Atlas Flow (Veo 3).',
                },
                {
                  title: 'Over-the-shoulder no braço da guitarra · ComfyUI',
                  category: 'Banda',
                  text: 'Câmera pelo antebraço da palheta focado nos dedos nos trastes. Motor: ComfyUI (Áudio 2 sem vocal).',
                },
              ],
            }),
          ),
        },
        runtimeManager: { getStatus: () => ({ connected: true, authenticated: true, message: 'Conectado' } as never) },
        resolveOwner: async () => 'owner-a',
      },
    )

    const assistant = neuralStudy.chat.messages.at(-1)!
    expect(assistant.proposals).toHaveLength(2)

    // 2) Diretor salva as ideias extraídas no cérebro confirmado
    for (const prop of assistant.proposals!) {
      saveNeuralChatMemory('owner-a', {
        expectedAccountId: 'owner-a',
        messageId: assistant.id,
        proposalId: prop.id,
        scope: 'user',
        targetId: null,
        title: prop.title,
        category: prop.category,
        text: prop.text,
        confirmImmediately: true,
      })
    }

    // 3) Live Director lê essas memórias e gera direção com as regras cinematográficas completas
    const project = projectRepository.create({ name: 'Show Estudo Visual', projectType: 'music' })
    const trackId = 'track-vis-1'
    let capturedDirectionPrompt = ''
    const deps: LiveDirectorRuntimeDeps = {
      getUserDataDir: () => tempDir,
      resolveOwner: async () => 'owner-a',
      readMusicPlan: (pid, tid) => sampleMusicPlan(pid, tid),
      codexService: {
        runChatPrompt: vi.fn().mockImplementation(async (prompt: string) => {
          capturedDirectionPrompt = prompt
          return JSON.stringify({
            showArcSummary: 'Show cinematográfico com plateia variada, banda e luzes.',
            stageBlockingSummary: 'Cantor centro, baterista fundo, guitarrista esquerda.',
            cameraRig: [
              { id: 'CAM 1', name: 'Frontal', lensAndFraming: '50mm medium', angleAndBackground: 'Center stage' },
            ],
            layerA: [
              {
                cutNumber: 1,
                cameraId: 'CAM 1',
                framing: 'Wide',
                cameraAngle: 'Front',
                cameraMotion: 'Push-in',
                performerAction: 'Intro instrumental',
                stageState: 'Centro',
                lightingCue: 'Âmbar',
                referenceIds: [],
                imagePrompt: 'Photorealistic wide shot of full band on stage.',
                videoPrompt: 'Single continuous live concert shot with musicians playing on beat and closed silent lips.',
              },
              {
                cutNumber: 2,
                cameraId: 'CAM 1',
                framing: 'Medium',
                cameraAngle: 'Front',
                cameraMotion: 'Hold',
                performerAction: 'Cantor canta verso',
                stageState: 'Centro',
                lightingCue: 'Âmbar',
                referenceIds: [],
                imagePrompt: 'Photorealistic medium shot of singer at mic.',
                videoPrompt: 'Single continuous live concert shot with jaw and mouth moving precisely in sync with the vocals.',
              },
              {
                cutNumber: 3,
                cameraId: 'CAM 1',
                framing: 'Close',
                cameraAngle: 'Front',
                cameraMotion: 'Push-in',
                performerAction: 'Refrão',
                stageState: 'Centro',
                lightingCue: 'Feixes',
                referenceIds: [],
                imagePrompt: 'Photorealistic close shot of singer.',
                videoPrompt: 'Single continuous live concert shot with jaw and mouth moving precisely in sync with the vocals.',
              },
            ],
            layerB: [
              {
                startSec: 7.0,
                endSec: 10.5,
                kind: 'fan_reaction',
                title: 'Olhos refletindo luz do palco',
                actionDescription: 'Macro nos olhos de um fã emocionado',
                cameraMotion: 'Slow drift',
                stageStateSync: 'Centro',
                lightingCueSync: 'Âmbar',
                engine: 'atlas_flow',
                referenceIds: [],
                imagePrompt: 'Photorealistic macro close-up of fan eyes reflecting amber stage lights.',
                videoPrompt: 'Single continuous candid fan reaction in soft bokeh with glistening eyes and warm smile.',
              },
            ],
          })
        }),
      },
      runtimeManager: { getStatus: () => ({ connected: true, authenticated: true, message: 'Conectado' } as never) },
    }

    const ws = await getLiveDirectorWorkspace(project.id, deps)
    saveLiveDirectorPlan(
      project.id,
      {
        ...ws.plan,
        trackId,
        concept: {
          id: 'c-vis',
          title: 'Show Cinema',
          venue: 'Arena com feixes de luz',
          atmosphere: 'Emocionante',
          wardrobeSummary: 'Jaqueta escura',
          bandLineup: 'Bateria, guitarra, baixo e teclado',
          lightingPalette: 'Âmbar e azul volumétrico',
          userBrief: '',
          approved: true,
        },
      },
      deps,
    )

    const directed = await generateLiveDirectorDirection(
      { projectId: project.id, trackId, provider: 'codex' },
      deps,
    )

    expect(directed.plan.direction?.neuralMemoriesUsed).toBe(2)
    expect(capturedDirectionPrompt).toContain('Macro de olhos refletindo luz do palco · Flow')
    expect(capturedDirectionPrompt).toContain('Over-the-shoulder no braço da guitarra · ComfyUI')
    expect(capturedDirectionPrompt).toContain('BATERISTA')
    expect(capturedDirectionPrompt).toContain('SHOW DE LUZES NO RITMO')
    expect(capturedDirectionPrompt).toContain('ZERO PLATEIA GENÉRICA')
  })

  it('gera três takes da cena com a mesma imagem e o mesmo áudio, só quando a fila ainda corresponde', async () => {
    const projectDir = path.join(tempDir, 'show três takes')
    fs.mkdirSync(projectDir, { recursive: true })
    const master = path.join(projectDir, 'master.wav')
    const frame = path.join(projectDir, 'base.jpg')
    fs.writeFileSync(master, 'stub')
    fs.writeFileSync(frame, 'imagem-base')
    const project = projectRepository.create({ name: 'Takes', projectType: 'music', projectFolderPath: projectDir })
    const now = new Date().toISOString()
    activeDb
      .prepare(`INSERT INTO music_tracks (id, project_id, channel_id, name, original_path, preview_path, duration, cut_mode, cuts_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run('trk-takes', project.id, null, 'Master', master, master, 30, 'manual', '[]', now, now)
    const sent: Array<{ projectId: string; refId: string; prompts: string[] }> = []
    const deps: LiveDirectorRuntimeDeps = {
      getUserDataDir: () => tempDir,
      readMusicPlan: (pid, tid) => sampleMusicPlan(pid, tid),
      checkDemucsAvailable: async () => false,
      // WAV mono 8 kHz de 2 s: a fila lê a duração do arquivo.
      exportWavSlice: async ({ targetPath }) => {
        const data = Buffer.alloc(32000)
        const head = Buffer.alloc(44)
        head.write('RIFF', 0); head.writeUInt32LE(36 + data.length, 4); head.write('WAVEfmt ', 8); head.writeUInt32LE(16, 16)
        head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22); head.writeUInt32LE(8000, 24); head.writeUInt32LE(16000, 28)
        head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34); head.write('data', 36); head.writeUInt32LE(data.length, 40)
        fs.writeFileSync(targetPath, Buffer.concat([head, data]))
      },
      startSceneTakes: (projectId, refId, prompts) => { sent.push({ projectId, refId, prompts }) },
    }
    const base = await getLiveDirectorWorkspace(project.id, deps)
    const scene = {
      id: 'verso', cutNumber: 1, startSec: 0, endSec: 20, durationSec: 20, section: 'Verso', intervalClass: 'lead_vocal' as const,
      requiresLipSync: true, lyricExcerpt: 'A noite acende', framing: 'MCU', cameraAngle: 'Front', cameraMotion: 'Steady', performerAction: 'Canta',
      stageState: 'Centro', lightingCue: 'Âmbar', referenceIds: [], imagePrompt: 'Singer', videoPrompt: 'Singer sings into the microphone',
      audioSource: 'original_master' as const, frameStatus: 'approved' as const, frameImagePath: frame, approved: true,
    }
    saveLiveDirectorPlan(project.id, {
      ...base.plan, trackId: 'trk-takes', durationSec: 20,
      direction: {
        generatedAt: now, provider: 'codex', showArcSummary: '', neuralMemoriesUsed: 0, antiRepetitionNote: '', approved: true,
        layerA: [scene], layerB: [],
        validation: { valid: true, layerACount: 1, layerALipSyncCount: 1, layerACoveragePct: 100, layerBCount: 0, layerBCoveragePct: 0, framesApprovedCount: 1, framesTotalCount: 1, warnings: [] },
      },
    }, deps)

    await expect(generateLiveDirectorSceneTakes(project.id, 'verso', deps)).rejects.toThrow('Prepare a Camada A')
    await prepareLiveDirectorLipSyncQueue({ projectId: project.id, trackId: 'trk-takes', layer: 'A' }, deps)
    await generateLiveDirectorSceneTakes(project.id, 'verso', deps)

    expect(sent).toHaveLength(1)
    expect(new Set(sent[0]!.prompts).size).toBe(3)
    for (const prompt of sent[0]!.prompts) expect(prompt).toContain('Take direction:')
    expect(lipSyncRefRepository.list({ projectId: project.id, status: 'active' }).map((ref) => ref.id)).toEqual([sent[0]!.refId])
  })

  it('prepareLiveDirectorLipSyncQueue aceita frames Flow > 12 MB na Camada A e faz rollback atômico se uma cena falhar no meio', async () => {
    const projectDir = path.join(tempDir, 'show-lipsync-atomic')
    fs.mkdirSync(projectDir, { recursive: true })
    const masterPath = path.join(projectDir, 'master.wav')
    const frame1 = path.join(projectDir, '6.jpg')
    const frame2Large = path.join(projectDir, '7.jpg')
    const prevImg = path.join(projectDir, 'prev.jpg')
    fs.writeFileSync(masterPath, Buffer.from('stub'))
    fs.writeFileSync(frame1, Buffer.from('small-frame-1'))
    // 13 MB — acima do antigo teto de 12 MB que derrubava a cena 2 (7.jpg = 12,16 MB)
    fs.writeFileSync(frame2Large, Buffer.alloc(13 * 1024 * 1024, 0xaa))
    fs.writeFileSync(prevImg, Buffer.from('prev-frame'))

    const project = projectRepository.create({
      name: 'Show Atomic LayerA',
      projectType: 'music',
      projectFolderPath: projectDir,
    })
    const trackId = 'trk-ls-atomic'
    const now = new Date().toISOString()
    activeDb
      .prepare(
        `INSERT INTO music_tracks
          (id, project_id, channel_id, name, original_path, preview_path, duration, cut_mode, cuts_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(trackId, project.id, null, 'Master', masterPath, masterPath, 15, 'manual', '[]', now, now)

    const prevRef = lipSyncRefRepository.create({
      projectId: project.id,
      label: 'Anterior intacta',
      prompt: 'Previous scene',
      lyrics: '',
      imagePath: prevImg,
      subject: 'singer',
    })

    const baseDeps: LiveDirectorRuntimeDeps = {
      getUserDataDir: () => tempDir,
      readMusicPlan: (pid, tid) => sampleMusicPlan(pid, tid),
      checkDemucsAvailable: async () => false,
    }
    const base = await getLiveDirectorWorkspace(project.id, baseDeps)
    saveLiveDirectorPlan(
      project.id,
      {
        ...base.plan,
        trackId,
        direction: {
          generatedAt: now,
          provider: 'codex',
          showArcSummary: 'Show',
          neuralMemoriesUsed: 0,
          antiRepetitionNote: '',
          approved: true,
          layerA: [
            {
              id: 'layerA-1',
              cutNumber: 1,
              section: 'Trecho 1 · Instrumental',
              startSec: 0,
              endSec: 5,
              durationSec: 5,
              requiresLipSync: false,
              lyricExcerpt: '',
              framing: 'Wide',
              cameraAngle: 'Front',
              cameraMotion: 'Hold',
              performerAction: 'Banda toca',
              stageState: 'Centro',
              lightingCue: 'Âmbar',
              referenceIds: [],
              imagePrompt: 'Stage wide',
              videoPrompt: 'Band plays on beat',
              frameImagePath: frame1,
              frameStatus: 'approved',
              approved: true,
            },
            {
              id: 'layerA-2',
              cutNumber: 2,
              section: 'Trecho 2 · Verso',
              startSec: 5,
              endSec: 12,
              durationSec: 7,
              requiresLipSync: true,
              lyricExcerpt: 'Cantando ao vivo',
              framing: 'Medium',
              cameraAngle: 'Front',
              cameraMotion: 'Push-in',
              performerAction: 'Cantor canta',
              stageState: 'Centro',
              lightingCue: 'Âmbar',
              referenceIds: [],
              imagePrompt: 'Singer medium',
              videoPrompt: 'Singer sings in sync',
              frameImagePath: frame2Large,
              frameStatus: 'approved',
              approved: true,
            },
          ],
          layerB: [],
          validation: {
            valid: true,
            layerACount: 2,
            layerALipSyncCount: 1,
            layerACoveragePct: 100,
            layerBCount: 0,
            layerBCoveragePct: 0,
            framesApprovedCount: 2,
            framesTotalCount: 2,
            warnings: [],
          },
        },
      },
      baseDeps,
    )

    const createMinimalWavBuffer = () => {
      const sampleRate = 8000
      const dataSize = 4000 * 2
      const buf = Buffer.alloc(44 + dataSize)
      buf.write('RIFF', 0)
      buf.writeUInt32LE(36 + dataSize, 4)
      buf.write('WAVE', 8)
      buf.write('fmt ', 12)
      buf.writeUInt32LE(16, 16)
      buf.writeUInt16LE(1, 20)
      buf.writeUInt16LE(1, 22)
      buf.writeUInt32LE(sampleRate, 24)
      buf.writeUInt32LE(sampleRate * 2, 28)
      buf.writeUInt16LE(2, 32)
      buf.writeUInt16LE(16, 34)
      buf.write('data', 36)
      buf.writeUInt32LE(dataSize, 40)
      return buf
    }

    // 1) Se setAudio falhar na cena 2 (WAV corrompido/vazio), a cena 1 é desfeita e a fila anterior fica intacta!
    await expect(
      prepareLiveDirectorLipSyncQueue(
        { projectId: project.id, trackId, layer: 'A' },
        {
          ...baseDeps,
          exportWavSlice: async ({ targetPath }) => {
            if (targetPath.endsWith('A001.wav')) {
              fs.writeFileSync(targetPath, createMinimalWavBuffer())
            } else {
              fs.writeFileSync(targetPath, Buffer.alloc(0))
            }
          },
        },
      ),
    ).rejects.toThrow(/Falha ao carregar cena A02/)
    expect(lipSyncRefRepository.list({ projectId: project.id, status: 'active' }).map((r) => r.id)).toEqual([prevRef.id])

    // 2) Com WAVs válidos, carrega TODAS as cenas (incluindo 7.jpg de 13 MB) e substitui a fila anterior
    const prepared = await prepareLiveDirectorLipSyncQueue(
      { projectId: project.id, trackId, layer: 'A' },
      {
        ...baseDeps,
        exportWavSlice: async ({ targetPath }) => {
          fs.writeFileSync(targetPath, createMinimalWavBuffer())
        },
      },
    )
    expect(prepared.preparedCount).toBe(2)
    const activeAfter = lipSyncRefRepository.list({ projectId: project.id, status: 'active' })
    expect(activeAfter).toHaveLength(2)
    expect(activeAfter.map((r) => r.label)).toEqual(['A01 · Trecho 1 · Instrumental', 'A02 · Trecho 2 · Verso'])
    expect(activeAfter.every((r) => Boolean(r.audioPath))).toBe(true)

    // 3) Projeto do Live Director é identificado para bloquear auto-pull da aba LipSync legada
    expect(isLiveDirectorManagedProject(project.id, baseDeps)).toBe(true)
    const normalProject = projectRepository.create({ name: 'Projeto LipSync Comum', projectType: 'music' })
    expect(isLiveDirectorManagedProject(normalProject.id, baseDeps)).toBe(false)
  })

  it('prepareLiveDirectorLipSyncQueue com layer AB junta Camada A (Áudio 1) + Camada B (Áudio 2) no mesmo lote e encaixa as 4 faixas no Editor', async () => {
    const projectDir = path.join(tempDir, 'show-lipsync-ab-unified')
    const lipsyncOutDir = path.join(projectDir, 'lipsync')
    fs.mkdirSync(lipsyncOutDir, { recursive: true })
    const masterPath = path.join(projectDir, 'master.wav')
    const instPath = path.join(projectDir, 'no_vocals.wav')
    const fA1 = path.join(projectDir, 'a1.jpg')
    const fA2 = path.join(projectDir, 'a2.jpg')
    const fB1 = path.join(projectDir, 'b1.jpg')
    const fB2 = path.join(projectDir, 'b2.jpg')
    const fB3Flow = path.join(projectDir, 'b3.jpg')
    for (const p of [masterPath, instPath, fA1, fA2, fB1, fB2, fB3Flow]) {
      fs.writeFileSync(p, Buffer.from('stub-img'))
    }

    const project = projectRepository.create({
      name: 'Show AB Unificado',
      projectType: 'music',
      projectFolderPath: projectDir,
    })
    const trackId = 'trk-ab-1'
    const now = new Date().toISOString()
    activeDb
      .prepare(
        `INSERT INTO music_tracks
          (id, project_id, channel_id, name, original_path, preview_path, duration, cut_mode, cuts_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(trackId, project.id, null, 'Master', masterPath, masterPath, 20, 'manual', '[]', now, now)

    const baseDeps: LiveDirectorRuntimeDeps = {
      getUserDataDir: () => tempDir,
      readMusicPlan: (pid, tid) => sampleMusicPlan(pid, tid),
      checkDemucsAvailable: async () => false,
    }
    const base = await getLiveDirectorWorkspace(project.id, baseDeps)
    saveLiveDirectorPlan(
      project.id,
      {
        ...base.plan,
        trackId,
        instrumentalAudio: {
          status: 'ready',
          source: 'uploaded',
          trackId,
          filePath: instPath,
          fileName: 'no_vocals.wav',
          durationSec: 20,
          durationDeltaSec: 0,
          detail: 'Pronto',
        },
        direction: {
          generatedAt: now,
          provider: 'codex',
          showArcSummary: 'Show AB',
          neuralMemoriesUsed: 0,
          antiRepetitionNote: '',
          approved: true,
          layerA: [
            {
              id: 'layerA-1',
              cutNumber: 1,
              section: 'Verso 1',
              startSec: 0,
              endSec: 6,
              durationSec: 6,
              requiresLipSync: true,
              lyricExcerpt: 'Cantando no palco',
              framing: 'Medium',
              cameraAngle: 'Front',
              cameraMotion: 'Push-in',
              performerAction: 'Cantor canta',
              stageState: 'Centro',
              lightingCue: 'Âmbar',
              referenceIds: [],
              imagePrompt: 'Singer medium',
              videoPrompt: 'Singer sings in sync',
              audioSource: 'original_master',
              frameImagePath: fA1,
              frameStatus: 'approved',
              approved: true,
            },
            {
              id: 'layerA-2',
              cutNumber: 2,
              section: 'Instrumental',
              startSec: 6,
              endSec: 12,
              durationSec: 6,
              requiresLipSync: false,
              lyricExcerpt: '',
              framing: 'Wide',
              cameraAngle: 'Front',
              cameraMotion: 'Hold',
              performerAction: 'Banda toca',
              stageState: 'Palco todo',
              lightingCue: 'Feixes',
              referenceIds: [],
              imagePrompt: 'Band wide',
              videoPrompt: 'Band plays on beat',
              audioSource: 'original_master',
              frameImagePath: fA2,
              frameStatus: 'approved',
              approved: true,
            },
          ],
          layerB: [
            {
              id: 'layerB-1',
              index: 1,
              startSec: 2,
              endSec: 5,
              durationSec: 3,
              kind: 'guitar_solo',
              title: 'Solo guitarra',
              actionDescription: 'Guitarrista sola',
              cameraMotion: 'Track',
              stageStateSync: 'Esquerda',
              lightingCueSync: 'Âmbar',
              engine: 'comfy_music_broll',
              audioSource: 'instrumental_no_vocals',
              referenceIds: [],
              imagePrompt: 'Guitarist close',
              videoPrompt: 'Guitarist plays on beat',
              frameImagePath: fB1,
              frameStatus: 'approved',
              approved: true,
            },
            {
              id: 'layerB-2',
              index: 2,
              startSec: 7,
              endSec: 11,
              durationSec: 4,
              kind: 'audience_singing',
              title: 'Plateia cantando',
              actionDescription: 'Fãs cantam juntos',
              cameraMotion: 'Pan',
              stageStateSync: 'Frente',
              lightingCueSync: 'Quente',
              engine: 'comfy_music_broll',
              audioSource: 'instrumental_no_vocals',
              referenceIds: [],
              imagePrompt: 'Crowd singing',
              videoPrompt: 'Audience sways on beat',
              frameImagePath: fB2,
              frameStatus: 'approved',
              approved: true,
            },
            {
              id: 'layerB-3',
              index: 3,
              startSec: 12,
              endSec: 16,
              durationSec: 4,
              kind: 'fan_reaction',
              title: 'Close de fã (Veo 3)',
              actionDescription: 'Olhar emocionado',
              cameraMotion: 'Drift',
              stageStateSync: 'Plateia',
              lightingCueSync: 'Quente',
              engine: 'atlas_flow',
              audioSource: 'none_silent_broll',
              referenceIds: [],
              imagePrompt: 'Fan eyes',
              videoPrompt: 'Candid fan smile',
              frameImagePath: fB3Flow,
              frameStatus: 'approved',
              approved: true,
            },
          ],
          validation: {
            valid: true,
            layerACount: 2,
            layerALipSyncCount: 1,
            layerACoveragePct: 100,
            layerBCount: 3,
            layerBCoveragePct: 50,
            framesApprovedCount: 5,
            framesTotalCount: 5,
            warnings: [],
          },
        },
      },
      baseDeps,
    )

    const createMinimalWavBuffer = () => {
      const sampleRate = 8000
      const dataSize = 4000 * 2
      const buf = Buffer.alloc(44 + dataSize)
      buf.write('RIFF', 0)
      buf.writeUInt32LE(36 + dataSize, 4)
      buf.write('WAVE', 8)
      buf.write('fmt ', 12)
      buf.writeUInt32LE(16, 16)
      buf.writeUInt16LE(1, 20)
      buf.writeUInt16LE(1, 22)
      buf.writeUInt32LE(sampleRate, 24)
      buf.writeUInt32LE(sampleRate * 2, 28)
      buf.writeUInt16LE(2, 32)
      buf.writeUInt16LE(16, 34)
      buf.write('data', 36)
      buf.writeUInt32LE(dataSize, 40)
      return buf
    }

    const slicedSources: Array<{ source: string; target: string }> = []
    const prepared = await prepareLiveDirectorLipSyncQueue(
      { projectId: project.id, trackId, layer: 'AB' },
      {
        ...baseDeps,
        exportWavSlice: async ({ sourcePath, targetPath }) => {
          slicedSources.push({ source: path.basename(sourcePath), target: path.basename(targetPath) })
          fs.writeFileSync(targetPath, createMinimalWavBuffer())
        },
      },
    )

    expect(prepared.layer).toBe('AB')
    expect(prepared.preparedCount).toBe(4)
    expect(prepared.layerACount).toBe(2)
    expect(prepared.layerBCount).toBe(2)
    expect(path.basename(prepared.outputDir)).toBe('lipsync')
    expect(slicedSources).toEqual([
      { source: 'master.wav', target: 'A001.wav' },
      { source: 'master.wav', target: 'A002.wav' },
      { source: 'no_vocals.wav', target: 'B001.wav' },
      { source: 'no_vocals.wav', target: 'B002.wav' },
    ])

    const activeRefs = lipSyncRefRepository.list({ projectId: project.id, status: 'active' })
    expect(activeRefs.map((r) => r.label)).toEqual([
      'A01 · Verso 1',
      'A02 · Instrumental',
      'B01 · Solo guitarra',
      'B02 · Plateia cantando',
    ])

    // Roteamento em tempo real do ComfyUI ingest reconhece 1..2 como Camada A e 3..4 como Camada B na mesma pasta `lipsync/`
    expect(
      resolveLiveDirectorComfyIngestTarget({
        musicProjectId: project.id,
        videoPath: path.join(lipsyncOutDir, '1.mp4'),
        sceneNumber: 1,
        userDataDir: tempDir,
      }),
    ).toMatchObject({ layer: 'A', slot: 'singer', startSec: 0, usePlanTimingDirectly: false })
    expect(
      resolveLiveDirectorComfyIngestTarget({
        musicProjectId: project.id,
        videoPath: path.join(lipsyncOutDir, '3.mp4'),
        sceneNumber: 3,
        userDataDir: tempDir,
      }),
    ).toMatchObject({ layer: 'B', slot: 'band', startSec: 2, usePlanTimingDirectly: true })
    expect(
      resolveLiveDirectorComfyIngestTarget({
        musicProjectId: project.id,
        videoPath: path.join(lipsyncOutDir, '4.mp4'),
        sceneNumber: 4,
        userDataDir: tempDir,
      }),
    ).toMatchObject({ layer: 'B', slot: 'audience', startSec: 7, usePlanTimingDirectly: true })

    // Simula os 4 MP4s baixados pelo ComfyUI na mesma pasta `lipsync/` e verifica a montagem em 4 faixas no Editor
    for (const num of [1, 2, 3, 4]) {
      fs.writeFileSync(path.join(lipsyncOutDir, `${num}.mp4`), Buffer.from(`mp4-${num}`))
    }
    const assembled = await assembleLiveDirectorEditorTimeline(project.id, {
      ...baseDeps,
      importEditorVideo: async ({ editorProjectId, filePath, origin }) =>
        editorRepository.createAsset({
          projectId: editorProjectId,
          kind: 'video',
          name: path.basename(filePath),
          sourcePath: filePath,
          origin,
          duration: 6,
          width: 1600,
          height: 896,
          fps: 24,
          hasAudio: origin === 'lipsync',
        }),
    })
    expect(assembled.placedCounts).toEqual({ singer: 1, band: 2, audience: 1, broll: 0 })
    expect(assembled.missingLayerACount).toBe(0)
    // Apenas B03 (atlas_flow) não tinha vídeo
    expect(assembled.missingLayerBCount).toBe(1)

    // Lote unificado A+B (inclusive envio individual de 1 cena B dentro da fila A+B) permanece em `lipsync/`
    const plannedAB = planComfyScenes(activeRefs, 1)
    expect(isLiveDirectorLayerBBatch(plannedAB.scenes, activeRefs)).toBe(false)
    const singleBFromAB = planComfyScenes(activeRefs, 1, { refIds: [activeRefs[2].id] })
    expect(isLiveDirectorLayerBBatch(singleBFromAB.scenes, activeRefs)).toBe(false)

    // Preparar Só Camada B depois de Camada A: mesmo com WAV copiado em `<userData>/lipsync-refs/<uuid>.wav`,
    // `isLiveDirectorLayerBBatch` reconhece o lote como Camada B para gravar em `lipsync-broll/` sem reaproveitar 1..N da Camada A.
    await prepareLiveDirectorLipSyncQueue(
      { projectId: project.id, trackId, layer: 'B' },
      {
        ...baseDeps,
        exportWavSlice: async ({ targetPath }) => {
          fs.writeFileSync(targetPath, createMinimalWavBuffer())
        },
      },
    )
    const activeRefsOnlyB = lipSyncRefRepository.list({ projectId: project.id, status: 'active' })
    expect(activeRefsOnlyB.map((r) => r.label)).toEqual([
      'B01 · Solo guitarra',
      'B02 · Plateia cantando',
    ])
    // Confirma que `setAudio` realmente reescreveu `audioPath` fora de `camada-b-audio-2-sem-vocal`
    expect(activeRefsOnlyB.every((r) => !r.audioPath.includes('camada-b-audio-2-sem-vocal'))).toBe(true)
    const plannedOnlyB = planComfyScenes(activeRefsOnlyB, 1)
    expect(isLiveDirectorLayerBBatch(plannedOnlyB.scenes, activeRefsOnlyB)).toBe(true)
    const singleBFromOnlyB = planComfyScenes(activeRefsOnlyB, 1, { refIds: [activeRefsOnlyB[0].id] })
    expect(isLiveDirectorLayerBBatch(singleBFromOnlyB.scenes, activeRefsOnlyB)).toBe(true)
  })

  it('elimina plateia de costas pro palco na geometria óptica, repara lote legado in-place no Flow e ativa regra anti-erro no Atlas Neural', async () => {
    // 1) Classificação óptica determinística de B-rolls de plateia
    expect(
      classifyLiveDirectorCrowdGeometry({
        kind: 'fan_reaction',
        imagePrompt: 'Close-up profile of an older man in the audience smiling warmly as he watches the show.',
      }),
    ).toBe('reverse_angle_faces')
    expect(
      classifyLiveDirectorCrowdGeometry({
        kind: 'fan_reaction',
        imagePrompt: 'Medium close-up of a young man wearing glasses holding a smartphone and smiling in the crowd.',
      }),
    ).toBe('reverse_angle_faces')
    expect(
      classifyLiveDirectorCrowdGeometry({
        kind: 'audience_singing',
        imagePrompt: 'Medium shot of two friends in the crowd clapping enthusiastically and smiling while looking at the stage.',
      }),
    ).toBe('reverse_angle_faces')
    expect(
      classifyLiveDirectorCrowdGeometry({
        kind: 'fan_reaction',
        imagePrompt: 'Medium shot of smiling fans clapping happily with the lit stage in the background.',
      }),
    ).toBe('reverse_angle_faces')
    expect(
      classifyLiveDirectorCrowdGeometry({
        kind: 'audience_singing',
        imagePrompt: 'Wide shot from behind the crowd looking toward the illuminated stage, sea of raised hands and silhouettes.',
      }),
    ).toBe('stage_in_background_rear')
    expect(
      classifyLiveDirectorCrowdGeometry({
        kind: 'guitar_solo',
        imagePrompt: 'Close-up of guitarist playing solo on stage with blurred audience.',
      }),
    ).toBe('not_crowd')

    // 2) Trava de continuidade idempotente + sanitização de frase contraditória ("lit stage in the background")
    const continuity = {
      hasBand: true,
      micRig: 'stand_fixed' as const,
      singerInstrument: 'none' as const,
    }
    const legacyPrompt =
      'LIVE CONCERT CONTINUITY LOCK: Match the exact venue, lighting palette, and stage architecture from the attached Master Stage reference ("Palco com Todos").\n\nMedium shot of two smiling friends clapping in the crowd with the lit stage in the background.'
    const repairedReverse = applyLiveDirectorContinuityLock(legacyPrompt, continuity, 'broll', null, {
      kind: 'audience_singing',
      venue: 'Arena coberta',
      lightingPalette: 'Azul cobalto e âmbar quente',
    })
    expect(repairedReverse).toContain('LIVE CONCERT CONTINUITY LOCK (AUDIENCE REVERSE-ANGLE — STAGE BEHIND CAMERA):')
    expect(repairedReverse).toContain('Arena coberta')
    expect(repairedReverse).toContain('Azul cobalto e âmbar quente')
    expect(repairedReverse).not.toContain('with the lit stage in the background')
    expect(repairedReverse.match(/LIVE CONCERT CONTINUITY LOCK/g)).toHaveLength(1)
    // Idempotência ao reaplicar
    expect(
      applyLiveDirectorContinuityLock(repairedReverse, continuity, 'broll', null, {
        kind: 'audience_singing',
        venue: 'Arena coberta',
        lightingPalette: 'Azul cobalto e âmbar quente',
      }),
    ).toBe(repairedReverse)

    // Remove descrições longas de palco/bateria do venue em contra-plano da plateia e mantém cabeçalho enxuto
    const verboseReverse = applyLiveDirectorContinuityLock(
      'Photorealistic 105mm intimate profile of a fan singing in the crowd.',
      continuity,
      'broll',
      null,
      {
        kind: 'audience_singing',
        venue:
          'Trecho aberto do terreiro voltado para o vale de pinheiros. O palco de chão tem frente larga e os cinco lugares de atuação formam um arco raso. O tapete ancora a bateria no fundo.',
        lightingPalette: 'Primeiras fileiras em penumbra, com derrame branco-frio suave nas faces.',
      },
    )
    const [verboseHeader] = verboseReverse.split('\n\n')
    expect(verboseHeader).toContain('vale de pinheiros')
    expect(verboseHeader).not.toMatch(/bateria|palco de chão|cinco lugares/i)
    expect(verboseHeader!.length).toBeLessThan(700)

    const rearLocked = applyLiveDirectorContinuityLock(
      'Wide over-the-shoulder audience shot looking toward the lit stage with singer and band performing ahead.',
      continuity,
      'broll',
      null,
      { kind: 'audience_singing' },
    )
    expect(rearLocked).toContain('LIVE CONCERT CONTINUITY LOCK (AUDIENCE FACING STAGE — ZERO BACKS TO STAGE):')
    expect(rearLocked).toContain('NEVER show any audience member facing the camera or standing with their back turned to the stage')
    // Classificação deve ser idempotente mesmo após o cabeçalho já ter sido aplicado
    expect(classifyLiveDirectorCrowdGeometry({ kind: 'audience_singing', imagePrompt: rearLocked })).toBe(
      'stage_in_background_rear',
    )
    expect(classifyLiveDirectorCrowdGeometry({ kind: 'audience_singing', imagePrompt: repairedReverse })).toBe(
      'reverse_angle_faces',
    )

    // 3) Reenvio in-place de show existente (simula "Cabeça Erguida") limpa Palco com Todos/Banda e troca o cabeçalho
    const projectDir = path.join(tempDir, 'show-cabeca-erguida')
    fs.mkdirSync(projectDir, { recursive: true })
    const stageImg = path.join(projectDir, 'stage.jpg')
    const singerImg = path.join(projectDir, 'singer.jpg')
    const bandImg = path.join(projectDir, 'band.jpg')
    const legacyV1Img = path.join(projectDir, 'legacy-v1.jpg')
    for (const p of [stageImg, singerImg, bandImg, legacyV1Img]) {
      fs.writeFileSync(p, Buffer.from([0xff, 0xd8, 0xff, 0xd9]))
    }

    const project = projectRepository.create({
      name: 'Cabeça Erguida',
      projectType: 'music',
      projectFolderPath: projectDir,
    })

    setNeuralEnabled('owner-a', { expectedAccountId: 'owner-a', enabled: true })
    const runChatPrompt = vi.fn().mockResolvedValue(
      JSON.stringify({
        showArcSummary: 'Show emocionante',
        stageBlockingSummary: 'Cantor no centro, banda atrás.',
        ltxReferenceSheet: {
          leftSinger: 'Singer center',
          topRightBand: 'Band behind',
          bottomRightStage: 'Arena stage',
          audioLine: 'Acoustic rock live',
        },
        cameraRig: [
          { id: 'CAM 1', name: 'Frontal', lensAndFraming: '50mm medium', angleAndBackground: 'Front center' },
          { id: 'CAM 2', name: 'Close', lensAndFraming: '85mm close', angleAndBackground: 'Tight front' },
          { id: 'CAM 3', name: 'Esquerda', lensAndFraming: '50mm side', angleAndBackground: 'Stage left' },
          { id: 'CAM 4', name: 'Aberto', lensAndFraming: '24mm wide', angleAndBackground: 'Wide full stage' },
        ],
        layerA: [
          {
            cutNumber: 1,
            cameraId: 'CAM 1',
            framing: 'Medium shot',
            cameraAngle: 'Front',
            cameraMotion: 'Static',
            performerAction: 'Canta',
            stageState: 'Centro',
            lightingCue: 'Azul',
            referenceIds: ['ref-stage'],
            imagePrompt: 'Medium shot of singer on stage.',
            videoPrompt: 'Singer sings live on stage.',
          },
        ],
        layerB: [
          {
            startSec: 2,
            endSec: 6,
            kind: 'fan_reaction',
            title: 'Amigos aplaudindo',
            actionDescription: 'Dois amigos sorrindo e aplaudindo voltados para o palco',
            cameraMotion: 'Handheld',
            stageStateSync: 'Refrão',
            lightingCueSync: 'Azul e âmbar',
            engine: 'atlas_flow',
            referenceIds: ['ref-stage', 'ref-band'],
            imagePrompt: 'Medium shot of two smiling friends clapping enthusiastically in the crowd.',
            videoPrompt: 'Two friends in the crowd clap rhythmically and smile while watching the show.',
          },
        ],
      }),
    )

    const deps: LiveDirectorRuntimeDeps = {
      getUserDataDir: () => tempDir,
      readMusicPlan: (pid, tid) => sampleMusicPlan(pid, tid),
      resolveOwner: async () => 'owner-a',
      checkDemucsAvailable: async () => false,
      runtimeManager: {
        getStatus: () => ({ connected: true, authenticated: true, message: 'Conectado' } as never),
      },
      codexService: {
        getStatus: () => ({ connected: true, authenticated: true, message: 'Conectado' } as never),
        runChatPrompt,
      },
    }

    // Registra regra no Atlas Neural exatamente como o usuário pediu ("plateia de costas pro palco")
    const neuralSnap = await saveLiveDirectorNeuralRule(
      {
        projectId: project.id,
        scope: 'user',
        category: 'Erro evitado',
        title: 'Nunca mostrar plateia de costas para o palco',
        text: 'Jamais gerar plateia de costas pro palco; usar contra-plano sem palco atrás dos rostos.',
        confirmImmediately: true,
      },
      deps,
    )
    expect(neuralSnap.rules.some((r) => r.title === 'Nunca mostrar plateia de costas para o palco' && r.isAntiError)).toBe(true)

    const ws0 = await getLiveDirectorWorkspace(project.id, deps)
    const stageReg = flowImagesRegistry.registerImage({
      projectId: project.id,
      localPath: stageImg,
      name: 'Palco com Todos',
      type: 'cenario',
      origin: 'flow_tag',
      approvalStatus: 'approved',
      reusable: true,
      uploadRightsConsented: true,
    })
    const bandReg = flowImagesRegistry.registerImage({
      projectId: project.id,
      localPath: bandImg,
      name: 'Banda Look',
      type: 'personagem',
      origin: 'flow_tag',
      approvalStatus: 'approved',
      reusable: true,
      uploadRightsConsented: true,
    })
    const legacyBatch = flowVideoRepository.createBatch({
      projectId: project.id,
      title: 'Live Director — Cabeça Erguida',
      mode: 'image_only',
      approvalPolicy: 'manual',
    })
    const legacyScene = flowVideoRepository.addScene(legacyBatch.id, {
      mode: 'image_only',
      surface: 'images',
      imagePrompt: legacyPrompt,
      refOverrides: {
        selectionMode: 'exact',
        includeIds: [stageReg.id, bandReg.id],
        excludeIds: [],
      },
    })!.scenes[0]!
    const legacyAsset = flowVideoRepository.createAsset({
      projectId: project.id,
      sceneId: legacyScene.id,
      batchId: legacyBatch.id,
      jobId: null,
      kind: 'generated_image',
      filePath: legacyV1Img,
      mimeType: 'image/jpeg',
      fileSize: 4,
      isMock: false,
      approvalStatus: 'pending',
    })
    flowVideoRepository.updateScene(legacyScene.id, {
      status: 'completed',
      selectedImageAssetId: legacyAsset.id,
    })

    saveLiveDirectorPlan(
      project.id,
      {
        ...ws0.plan,
        concept: {
          id: 'c-ce',
          title: 'Arena Azul',
          venue: 'Arena coberta',
          atmosphere: 'Ao vivo',
          wardrobeSummary: 'Jeans',
          bandLineup: 'Banda completa',
          lightingPalette: 'Azul cobalto e âmbar',
          userBrief: '',
          approved: true,
        },
        references: [
          { id: 'ref-stage', role: 'stage', label: 'Palco com Todos', prompt: 'Stage', filePath: stageImg, source: 'flow_generated', approved: true },
          { id: 'ref-singer', role: 'singer', label: 'Cantor Look', prompt: 'Singer', filePath: singerImg, source: 'flow_generated', approved: true },
          { id: 'ref-band', role: 'band', label: 'Banda Look', prompt: 'Band', filePath: bandImg, source: 'flow_generated', approved: true },
        ],
        direction: {
          showArcSummary: 'Show',
          layerA: [],
          layerB: [
            {
              id: 'b-fan-legacy',
              index: 1,
              startSec: 2,
              endSec: 6,
              durationSec: 4,
              kind: 'fan_reaction',
              title: 'Amigos aplaudindo',
              actionDescription: 'Dois amigos sorrindo e aplaudindo',
              cameraMotion: 'Handheld',
              stageStateSync: 'Refrão',
              lightingCueSync: 'Azul cobalto',
              engine: 'atlas_flow',
              referenceIds: ['ref-stage', 'ref-band'],
              imagePrompt: legacyPrompt,
              videoPrompt: 'Two friends clap and smile.',
              frameStatus: 'sent_to_flow',
              videoStatus: 'idle',
              approved: false,
            },
          ],
          validation: { valid: true, issues: [] },
        },
        flowLinks: {
          ...ws0.plan.flowLinks,
          framesBatchId: legacyBatch.id,
          batchMaps: [
            {
              batchId: legacyBatch.id,
              kind: 'layerB_frames',
              items: [{ sceneNumber: 1, sceneId: legacyScene.id, target: 'B', itemId: 'b-fan-legacy', surface: 'images' }],
            },
          ],
        },
      },
      deps,
    )

    // Reenvia layerB_frames — deve curar o mesmo card in-place sem anexar Palco com Todos ou Banda!
    const resent = await sendLiveDirectorToFlow({ projectId: project.id, target: 'layerB_frames' }, deps)
    expect(resent.batchId).toBe(legacyBatch.id)
    const healedBatch = flowVideoRepository.getBatch(legacyBatch.id)!
    const healedScene = healedBatch.scenes.find((s) => s.id === legacyScene.id)!
    expect(healedScene.status).toBe('draft')
    expect(healedScene.refOverrides.selectionMode).toBe('exact')
    expect(healedScene.refOverrides.includeIds).toEqual([])
    expect(healedScene.imagePrompt).toContain('AUDIENCE REVERSE-ANGLE — STAGE BEHIND CAMERA')
    expect(healedScene.imagePrompt).not.toContain('with the lit stage in the background')
    expect(healedScene.assets.find((a) => a.id === legacyAsset.id)?.approvalStatus).toBe('pending')

    // Verifica que o plano salvo também foi atualizado com o prompt curado
    const wsAfterHeal = await getLiveDirectorWorkspace(project.id, deps)
    expect(wsAfterHeal.plan.direction?.layerB[0]?.imagePrompt).toContain('AUDIENCE REVERSE-ANGLE — STAGE BEHIND CAMERA')

    // 4) Gera nova direção e confirma que a regra Neural anti-erro e a regra estrutural chegam à IA
    //    e que referenceIds da Camada B já vêm limpos sem Palco com Todos/Banda
    const directed = await generateLiveDirectorDirection({ projectId: project.id, trackId: 'trk-1', provider: 'codex' }, deps)
    const [promptSent] = runChatPrompt.mock.calls[0]!
    expect(String(promptSent)).toContain('REGRAS INVIOLÁVEIS E ERROS PROIBIDOS (ATLAS NEURAL — PRIORIDADE MÁXIMA)')
    expect(String(promptSent)).toContain('Nunca mostrar plateia de costas para o palco')
    expect(String(promptSent)).toContain('REGRA INVIOLÁVEL DE GEOMETRIA DA PLATEIA')
    expect(directed.plan.direction?.layerB[0]?.referenceIds).toEqual([])
    expect(directed.plan.direction?.layerB[0]?.imagePrompt).toContain('AUDIENCE REVERSE-ANGLE — STAGE BEHIND CAMERA')
  })

  it('rastreia tarefas em segundo plano no processo principal, coalesce cliques duplicados, preserva Demucs paralelo e executa autoStart do Flow sem depender da aba', async () => {
    const projectDir = path.join(tempDir, 'show-bg-tracker')
    fs.mkdirSync(projectDir, { recursive: true })
    const stageImg = path.join(projectDir, 'stage.jpg')
    fs.writeFileSync(stageImg, Buffer.from([0xff, 0xd8, 0xff, 0xd9]))

    const project = projectRepository.create({
      name: 'A Estrada de Emaús',
      projectType: 'music',
      projectFolderPath: projectDir,
    })

    let resolveAi!: (value: string) => void
    let markAiStarted!: () => void
    const aiStarted = new Promise<void>((resolve) => {
      markAiStarted = resolve
    })
    const runChatPrompt = vi.fn(
      () =>
        new Promise<string>((resolve) => {
          resolveAi = resolve
          markAiStarted()
        }),
    )
    const startFlowBatch = vi.fn().mockResolvedValue({ ok: true })

    const deps: LiveDirectorRuntimeDeps = {
      getUserDataDir: () => tempDir,
      readMusicPlan: (pid, tid) => sampleMusicPlan(pid, tid),
      resolveOwner: async () => 'owner-a',
      checkDemucsAvailable: async () => false,
      startFlowBatch,
      runtimeManager: {
        getStatus: () => ({ connected: true, authenticated: true, message: 'Conectado' } as never),
      },
      codexService: {
        getStatus: () => ({ connected: true, authenticated: true, message: 'Conectado' } as never),
        runChatPrompt,
      },
    }

    // 1) Dispara `proposeLiveDirectorConcepts` — simula o usuário saindo da aba enquanto a IA pensa
    const p1 = proposeLiveDirectorConcepts({ projectId: project.id, trackId: 'trk-1', provider: 'codex' }, deps)
    const p2 = proposeLiveDirectorConcepts({ projectId: project.id, trackId: 'trk-1', provider: 'codex' }, deps)
    await aiStarted

    // Ao voltar para a aba enquanto ainda roda, `getLiveDirectorWorkspace` já devolve a tarefa ativa!
    const wsDuring = await getLiveDirectorWorkspace(project.id, deps)
    expect(wsDuring.activeTasks).toHaveLength(1)
    expect(wsDuring.activeTasks?.[0]).toMatchObject({
      projectId: project.id,
      kind: 'concepts',
      busyKey: 'concepts',
      status: 'running',
    })

    // Simula Demucs concluindo em paralelo e salvando Áudio 2 no disco enquanto `proposeConcepts` ainda espera a IA
    saveLiveDirectorPlan(
      project.id,
      {
        ...wsDuring.plan,
        instrumentalAudio: {
          status: 'ready',
          source: 'demucs_generated',
          trackId: 'trk-1',
          filePath: path.join(projectDir, 'no_vocals.wav'),
          fileName: 'no_vocals.wav',
          durationSec: 20,
          durationDeltaSec: 0,
          detail: 'Instrumental pronto em paralelo',
        },
      },
      deps,
    )
    fs.writeFileSync(path.join(projectDir, 'no_vocals.wav'), Buffer.from('wav'))

    // Conclui a IA dos 3 conceitos
    resolveAi(
      JSON.stringify({
        proposals: [
          {
            title: 'Pôr do Sol na Estrada',
            venue: 'Palco de madeira ao ar livre',
            atmosphere: 'Dourado intimista',
            wardrobeSummary: 'Camisa de linho escura',
            bandLineup: 'Violão, baixo, bateria',
            lightingPalette: 'Âmbar e ouro',
            micRig: 'stand_fixed',
            singerInstrument: 'none',
            suggestedReferences: [
              { role: 'stage', label: 'Palco com Todos', prompt: 'Wide live stage at sunset' },
            ],
          },
        ],
      }),
    )

    const [res1, res2] = await Promise.all([p1, p2])
    expect(runChatPrompt).toHaveBeenCalledTimes(1)
    expect(res1.plan.conceptProposals).toHaveLength(1)
    expect(res2.plan.conceptProposals).toHaveLength(1)
    // Instrumental salvo em paralelo NÃO foi apagado pelo término posterior de `proposeConcepts`!
    expect(res1.plan.instrumentalAudio.status).toBe('ready')
    expect(res1.plan.instrumentalAudio.fileName).toBe('no_vocals.wav')

    const wsAfter = await getLiveDirectorWorkspace(project.id, deps)
    expect(wsAfter.activeTasks).toEqual([])
    expect(wsAfter.plan.conceptProposals[0]?.title).toBe('Pôr do Sol na Estrada')

    // 2) `sendLiveDirectorToFlow` com `autoStart: true` dispara startBatch diretamente no processo principal
    saveLiveDirectorPlan(
      project.id,
      {
        ...wsAfter.plan,
        references: [
          { id: 'ref-stage', role: 'stage', label: 'Palco com Todos', prompt: 'Stage', filePath: stageImg, source: 'flow_generated', approved: true },
        ],
        direction: {
          showArcSummary: 'Show',
          layerA: [
            {
              id: 'a-1',
              cutNumber: 1,
              startSec: 0,
              endSec: 8,
              durationSec: 8,
              intervalClass: 'vocal',
              requiresLipSync: true,
              audioSource: 'master_original',
              framing: 'Medium',
              cameraAngle: 'Front',
              cameraMotion: 'Push',
              performerAction: 'Canta',
              stageState: 'Centro',
              lightingCue: 'Âmbar',
              referenceIds: ['ref-stage'],
              imagePrompt: 'Singer performing live on stage.',
              videoPrompt: 'Singer sings live.',
              frameStatus: 'idle',
              videoStatus: 'idle',
              approved: false,
            },
          ],
          layerB: [],
          validation: { valid: true, issues: [] },
        },
      },
      deps,
    )

    const sent = await sendLiveDirectorToFlow(
      { projectId: project.id, target: 'layerA_frames', autoStart: true },
      deps,
    )
    expect(sent.startedCount).toBe(1)
    expect(sent.autoStartError).toBeNull()
    expect(startFlowBatch).toHaveBeenCalledTimes(1)
    expect(startFlowBatch).toHaveBeenCalledWith(
      sent.batchId,
      expect.objectContaining({
        confirmedPaidRun: true,
        onlySceneIds: expect.arrayContaining([expect.any(String)]),
      }),
    )
  })

  it('infere divisão vocal de dueto a partir de marcações na letra e preserva escolhas manuais', () => {
    const lyrics = [
      '[Daniel de Jesus]',
      'A noite acende no palco',
      '',
      '[Maria Clara]',
      'A tua voz me alcançou',
      '',
      '[Juntos]',
      'Canta comigo essa canção',
    ].join('\n')

    const cuts = [
      { sceneNumber: 1, requiresLipSync: false, editorialLyricExcerpt: '' },
      { sceneNumber: 2, requiresLipSync: true, editorialLyricExcerpt: 'A noite acende no palco' },
      { sceneNumber: 3, requiresLipSync: true, editorialLyricExcerpt: 'A tua voz me alcançou' },
      { sceneNumber: 4, requiresLipSync: true, editorialLyricExcerpt: 'Canta comigo essa canção' },
    ]

    const auto = inferLiveDirectorCutVocalists({
      lyrics,
      cuts,
      primarySingerName: 'Daniel de Jesus',
      secondarySingerName: 'Maria Clara',
    })
    expect(auto.hasSpeakerTags).toBe(true)
    expect(auto.matchedCount).toBe(3)
    expect(auto.assignments).toEqual({
      2: 'primary',
      3: 'secondary',
      4: 'both',
    })

    // Respeita override manual existente quando overwriteExisting não está ligado
    const kept = inferLiveDirectorCutVocalists({
      lyrics,
      cuts,
      primarySingerName: 'Daniel de Jesus',
      secondarySingerName: 'Maria Clara',
      existingAssignments: { 3: 'both' },
    })
    expect(kept.assignments[3]).toBe('both')
    expect(kept.assignments[2]).toBe('primary')
    expect(kept.assignments[4]).toBe('both')
  })

  it('sanitiza prompts de vídeo LTX-2.3 e aplica trava física de continuidade para dueto (Cantor 1, Cantor 2 e Juntos)', () => {
    const p1 = sanitizeLiveDirectorSingleFrameVideoPrompt('Medium close-up of Daniel singing passionately on stage.', {
      requiresLipSync: true,
      vocalist: 'primary',
      isDuet: true,
      primarySingerName: 'Daniel de Jesus',
      secondarySingerName: 'Maria Clara',
    })
    expect(p1).toContain('Daniel de Jesus’s jaw and mouth open and close precisely in sync with the vocals')
    expect(p1).toContain('any other visible performer keeps naturally closed silent lips')

    const p2 = sanitizeLiveDirectorSingleFrameVideoPrompt('Medium close-up of Maria singing passionately on stage.', {
      requiresLipSync: true,
      vocalist: 'secondary',
      isDuet: true,
      primarySingerName: 'Daniel de Jesus',
      secondarySingerName: 'Maria Clara',
    })
    expect(p2).toContain('Maria Clara’s jaw and mouth open and close precisely in sync with the vocals')
    expect(p2).toContain('any other visible performer keeps naturally closed silent lips')

    const both = sanitizeLiveDirectorSingleFrameVideoPrompt('Two-shot of both singers at front stage.', {
      requiresLipSync: true,
      vocalist: 'both',
      isDuet: true,
      primarySingerName: 'Daniel de Jesus',
      secondarySingerName: 'Maria Clara',
    })
    expect(both).toContain('Both Daniel de Jesus and Maria Clara sing together in duet')

    const lockedSecondary = applyLiveDirectorContinuityLock(
      'Close-up on Maria Clara singing warmly.',
      {
        micRig: 'stand_fixed',
        singerInstrument: 'none',
        hasBand: true,
        isDuet: true,
        primarySingerName: 'Daniel de Jesus',
        secondarySingerName: 'Maria Clara',
        activeVocalist: 'secondary',
      },
      'stage_required',
    )
    expect(lockedSecondary).toContain('LIVE CONCERT CONTINUITY LOCK (DUET SHOW)')
    expect(lockedSecondary).toContain('DUET VOCAL FOCUS (SINGER 2 SOLO)')
    expect(lockedSecondary).toContain('Maria Clara')
    expect(lockedSecondary).toContain('Daniel de Jesus on viewer-left front mark')
  })

  it('suporta dueto completo entre dois cantores cadastrados (Visão dupla, Neural isolado de 3º cantor, Flow por vocalista, sync e fila LipSync)', async () => {
    const now = new Date().toISOString()
    activeDb
      .prepare('INSERT INTO channels (id, name, created_at, updated_at) VALUES (?, ?, ?, ?)')
      .run('ch-daniel', 'Daniel de Jesus', now, now)
    activeDb
      .prepare('INSERT INTO channels (id, name, created_at, updated_at) VALUES (?, ?, ?, ?)')
      .run('ch-maria', 'Maria Clara', now, now)
    activeDb
      .prepare('INSERT INTO channels (id, name, created_at, updated_at) VALUES (?, ?, ?, ?)')
      .run('ch-outro', 'Artur Dornelles', now, now)

    const danielSheet = path.join(tempDir, 'daniel-char.png')
    const mariaSheet = path.join(tempDir, 'maria-char.png')
    const bandSheet = path.join(tempDir, 'daniel-band.png')
    const danielLookImg = path.join(tempDir, 'daniel-look.png')
    const mariaLookImg = path.join(tempDir, 'maria-look.png')
    const stageImg = path.join(tempDir, 'palco-dueto.png')
    const micImg = path.join(tempDir, 'mic-dueto.png')
    const bandLookImg = path.join(tempDir, 'banda-look.png')
    for (const p of [danielSheet, mariaSheet, bandSheet, danielLookImg, mariaLookImg, stageImg, micImg, bandLookImg]) {
      fs.writeFileSync(p, Buffer.from(`png-${path.basename(p)}`))
    }

    activeDb
      .prepare(
        `INSERT INTO artist_profiles
          (id, channel_id, owner_user_id, stage_name, facial_identity_notes, body_and_age_notes, distinctive_marks, base_photo_paths_json, band_members_json, identity_payload_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        'prof-daniel',
        'ch-daniel',
        'owner-a',
        'Daniel de Jesus',
        'Barba curta escura',
        'Homem 35 anos',
        'Tatuagem no antebraço direito',
        '[]',
        '[]',
        JSON.stringify({
          formationType: 'band',
          permanentCharacterSheetPath: danielSheet,
          permanentBandSheetPath: bandSheet,
        }),
        now,
        now,
      )
    activeDb
      .prepare(
        `INSERT INTO artist_profiles
          (id, channel_id, owner_user_id, stage_name, facial_identity_notes, body_and_age_notes, distinctive_marks, base_photo_paths_json, band_members_json, identity_payload_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        'prof-maria',
        'ch-maria',
        'owner-a',
        'Maria Clara',
        'Cabelos cacheados castanhos',
        'Mulher 29 anos',
        'Sinal delicado perto do olho esquerdo',
        '[]',
        '[]',
        JSON.stringify({
          formationType: 'solo',
          permanentCharacterSheetPath: mariaSheet,
        }),
        now,
        now,
      )

    // Memórias no Atlas Neural: uma de Maria (2º cantor -> DEVE entrar) e uma de Artur (3º cantor -> NÃO pode vazar!)
    setNeuralEnabled('owner-a', { expectedAccountId: 'owner-a', enabled: true })
    const mariaMem = createNeuralMemory('owner-a', {
      expectedAccountId: 'owner-a',
      scope: 'artist',
      targetId: 'ch-maria',
      title: 'Luz suave para Maria Clara',
      category: 'Iluminação',
      text: 'Usar contraluz quente suave destacando os cachos de Maria Clara.',
    })
    reviewNeuralMemory('owner-a', {
      expectedAccountId: 'owner-a',
      memoryId: mariaMem.id,
      expectedRevision: mariaMem.revision,
      decision: 'confirmed',
    })
    const arturMem = createNeuralMemory('owner-a', {
      expectedAccountId: 'owner-a',
      scope: 'user',
      targetId: null,
      title: 'Regra de Artur Dornelles',
      category: 'Figurino',
      text: 'Artur Dornelles sempre usa chapéu preto no palco.',
    })
    reviewNeuralMemory('owner-a', {
      expectedAccountId: 'owner-a',
      memoryId: arturMem.id,
      expectedRevision: arturMem.revision,
      decision: 'confirmed',
    })

    const projectDir = path.join(tempDir, 'show-dueto')
    fs.mkdirSync(projectDir, { recursive: true })
    const audioMaster = path.join(projectDir, 'dueto.wav')
    fs.writeFileSync(audioMaster, Buffer.from('RIFF-fake-wav'))

    const project = projectRepository.create({
      name: 'Graça em Dueto',
      projectType: 'music',
      channelId: 'ch-daniel',
      projectFolderPath: projectDir,
    })
    projectRepository.update(project.id, {
      songLyrics: '[Daniel de Jesus]\nA noite acende no palco\n\n[Maria Clara]\nCanta comigo essa canção\n',
    })
    activeDb
      .prepare(
        `INSERT INTO music_tracks (id, project_id, channel_id, name, original_path, preview_path, duration, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run('trk-duet', project.id, 'ch-daniel', 'dueto.wav', audioMaster, audioMaster, 20, now, now)

    const runChatPrompt = vi
      .fn()
      .mockResolvedValueOnce(
        JSON.stringify({
          proposals: [
            {
              title: 'Teatro de Madeira em Dueto',
              venue: 'Teatro de madeira quente com iluminação âmbar',
              atmosphere: 'Íntimo e emocionante em dueto',
              wardrobeSummary: 'Tons terrosos coordenados',
              bandLineup: 'Banda oficial ao fundo',
              lightingPalette: 'Âmbar dourado',
              micRig: 'stand_fixed',
              singerInstrument: 'none',
              suggestedReferences: [
                { role: 'singer', label: 'Daniel Look', prompt: 'Studio CharacterSheet turnaround of Daniel de Jesus' },
                { role: 'co_singer', label: 'Maria Look', prompt: 'Studio CharacterSheet turnaround of Maria Clara' },
                { role: 'band', label: 'Banda Look', prompt: 'Studio Band CharacterSheet' },
                { role: 'microphone', label: 'Microfone', prompt: 'Product CharacterSheet of microphone on white' },
                { role: 'venue', label: 'Cenário', prompt: 'Empty stage set of wooden theater' },
                { role: 'stage', label: 'Palco Dueto', prompt: 'Wide live photo placing everyone together' },
              ],
            },
          ],
        }),
      )
      .mockResolvedValueOnce(
        JSON.stringify({
          showArcSummary: 'Abertura da banda, verso de Daniel, verso de Maria e encontro no palco.',
          stageBlockingSummary: 'Daniel à esquerda, Maria à direita, banda atrás.',
          ltxReferenceSheet: {
            leftSinger: 'Daniel de Jesus in warm terracotta shirt',
            leftCoSinger: 'Maria Clara in cream linen dress',
            topRightBand: 'Official backing band behind',
            bottomRightStage: 'Warm wooden theater stage',
            audioLine: 'emotional acoustic gospel duet at 118 BPM',
          },
          cameraRig: [
            { id: 'CAM 1', name: 'Plano Duplo', lensAndFraming: '50mm two-shot', angleAndBackground: 'Both singers on stage' },
            { id: 'CAM 2', name: 'Close Daniel', lensAndFraming: '85mm on Daniel', angleAndBackground: 'Daniel viewer-left' },
            { id: 'CAM 3', name: 'Close Maria', lensAndFraming: '85mm on Maria', angleAndBackground: 'Maria viewer-right' },
          ],
          layerA: [
            {
              cutNumber: 1,
              vocalist: 'instrumental',
              cameraId: 'CAM 1',
              framing: 'Wide',
              cameraAngle: 'Front',
              cameraMotion: 'Slow push-in',
              performerAction: 'Banda abre',
              stageState: 'Daniel à esquerda e Maria à direita',
              lightingCue: 'Âmbar suave',
              referenceIds: [],
              imagePrompt: 'Wide wooden theater stage with official band playing and both singers waiting.',
              videoPrompt: 'Single continuous live concert shot of band opening the song with closed silent lips.',
            },
            {
              cutNumber: 2,
              vocalist: 'primary',
              cameraId: 'CAM 2',
              framing: 'Medium close-up',
              cameraAngle: '3/4 Left',
              cameraMotion: 'Subtle push-in',
              performerAction: 'Daniel canta o verso 1',
              stageState: 'Daniel na marca esquerda',
              lightingCue: 'Key light âmbar em Daniel',
              referenceIds: [],
              imagePrompt: 'Medium close-up of Daniel de Jesus singing into fixed stand microphone with band behind.',
              videoPrompt: 'Daniel de Jesus sings emotionally on stage.',
            },
            {
              cutNumber: 3,
              vocalist: 'secondary',
              cameraId: 'CAM 3',
              framing: 'Medium close-up',
              cameraAngle: '3/4 Right',
              cameraMotion: 'Subtle push-in',
              performerAction: 'Maria canta o refrão',
              stageState: 'Maria na marca direita',
              lightingCue: 'Contraluz quente nos cachos de Maria',
              referenceIds: [],
              imagePrompt: 'Medium close-up of Maria Clara singing into fixed stand microphone with band behind.',
              videoPrompt: 'Maria Clara sings emotionally on stage.',
            },
          ],
          layerB: [],
        }),
      )

    const deps: LiveDirectorRuntimeDeps = {
      getUserDataDir: () => tempDir,
      readMusicPlan: (pid, tid) => sampleMusicPlan(pid, tid),
      resolveOwner: async () => 'owner-a',
      runtimeManager: {
        getStatus: () => ({ connected: true, authenticated: true, message: 'Conectado' } as never),
      },
      codexService: {
        runChatPrompt,
      },
      exportWavSlice: async ({ targetPath }) => {
        fs.mkdirSync(path.dirname(targetPath), { recursive: true })
        const sampleRate = 8000
        const dataSize = sampleRate * 2 // 1s 16-bit mono PCM
        const buf = Buffer.alloc(44 + dataSize)
        buf.write('RIFF', 0)
        buf.writeUInt32LE(36 + dataSize, 4)
        buf.write('WAVE', 8)
        buf.write('fmt ', 12)
        buf.writeUInt32LE(16, 16)
        buf.writeUInt16LE(1, 20)
        buf.writeUInt16LE(1, 22)
        buf.writeUInt32LE(sampleRate, 24)
        buf.writeUInt32LE(sampleRate * 2, 28)
        buf.writeUInt16LE(2, 32)
        buf.writeUInt16LE(16, 34)
        buf.write('data', 36)
        buf.writeUInt32LE(dataSize, 40)
        fs.writeFileSync(targetPath, buf)
      },
    }

    // 1) Salva secondaryChannelId e confirma hidratação de ambos os elencos no workspace
    const ws0 = await getLiveDirectorWorkspace(project.id, deps)
    saveLiveDirectorPlan(project.id, { ...ws0.plan, secondaryChannelId: 'ch-maria' }, deps)
    const wsDuet = await getLiveDirectorWorkspace(project.id, deps)
    expect(wsDuet.artistCast?.stageName).toBe('Daniel de Jesus')
    expect(wsDuet.secondaryArtistCast?.stageName).toBe('Maria Clara')
    expect(wsDuet.secondaryArtistCast?.characterSheetPath).toBe(mariaSheet)

    // 2) Propor conceitos: prompt contém ambos os cantores, inclui regra de Maria, exclui Artur e anexa ambas CharacterSheets via Visão
    const withConcepts = await proposeLiveDirectorConcepts(
      { projectId: project.id, trackId: 'trk-duet', provider: 'codex', userBrief: 'Dueto acústico no teatro' },
      deps,
    )
    const conceptPrompt = String(runChatPrompt.mock.calls[0]?.[0] ?? '')
    const conceptOpts = runChatPrompt.mock.calls[0]?.[3] as { imagePaths?: string[] } | undefined
    expect(conceptPrompt).toContain('DUETO OFICIAL')
    expect(conceptPrompt).toContain('Daniel de Jesus')
    expect(conceptPrompt).toContain('Maria Clara')
    expect(conceptPrompt).toContain('Luz suave para Maria Clara')
    expect(conceptPrompt).not.toContain('Artur Dornelles')
    expect((conceptOpts?.imagePaths ?? []).length).toBeGreaterThanOrEqual(3)

    // Aplica conceito + simula pranchas aprovadas no disco
    const proposal = withConcepts.plan.conceptProposals[0]!
    saveLiveDirectorPlan(
      project.id,
      {
        ...withConcepts.plan,
        concept: {
          id: proposal.id,
          title: proposal.title,
          venue: proposal.venue,
          atmosphere: proposal.atmosphere,
          wardrobeSummary: proposal.wardrobeSummary,
          bandLineup: proposal.bandLineup,
          lightingPalette: proposal.lightingPalette,
          userBrief: 'Dueto acústico',
          approved: true,
          micRig: 'stand_fixed',
          singerInstrument: 'none',
        },
        references: [
          { id: 'ref-singer', role: 'singer', label: 'Daniel Look', prompt: 'Studio CharacterSheet turnaround of Daniel de Jesus', filePath: danielLookImg, source: 'flow_generated', approved: true },
          { id: 'ref-cosinger', role: 'co_singer', label: 'Maria Look', prompt: 'Studio CharacterSheet turnaround of Maria Clara', filePath: mariaLookImg, source: 'flow_generated', approved: true },
          { id: 'ref-band', role: 'band', label: 'Banda Look', prompt: 'Studio Band CharacterSheet', filePath: bandLookImg, source: 'flow_generated', approved: true },
          { id: 'ref-mic', role: 'microphone', label: 'Microfone', prompt: 'Product CharacterSheet of microphone', filePath: micImg, source: 'flow_generated', approved: true },
          { id: 'ref-stage', role: 'stage', label: 'Palco Dueto', prompt: 'Wide live photo placing everyone together', filePath: stageImg, source: 'flow_generated', approved: true },
        ],
        // Trava manualmente o corte 3 como 'both' (dueto juntos) para verificar precedência sobre a letra/IA
        cutVocalAssignments: { 2: 'primary', 3: 'both' },
      },
      deps,
    )

    // 3) Direção em 2 camadas: respeita cutVocalAssignments e gera prompts LTX específicos para cada vocalista
    const directed = await generateLiveDirectorDirection(
      { projectId: project.id, trackId: 'trk-duet', provider: 'codex' },
      deps,
    )
    const layerA = directed.plan.direction?.layerA ?? []
    expect(layerA).toHaveLength(3)
    expect(layerA[0]?.vocalist).toBe('instrumental')
    expect(layerA[1]?.vocalist).toBe('primary')
    expect(layerA[2]?.vocalist).toBe('both')
    expect(layerA[1]?.imagePrompt).toContain('DUET VOCAL FOCUS (SINGER 1 SOLO)')
    expect(layerA[2]?.imagePrompt).toContain('DUET VOCAL FOCUS (TWO-SHOT TOGETHER)')
    expect(layerA[2]?.videoPrompt).toContain('Both Daniel de Jesus and Maria Clara sing together in duet')
    expect(directed.plan.direction?.ltxReferenceSheet?.leftCoSinger).toContain('Maria Clara')

    // Ajusta o corte 3 para 'secondary' (só Maria) para testar o roteamento isolado de referências no Flow
    const layerAWithSecondary = layerA.map((s) => (s.cutNumber === 3 ? { ...s, vocalist: 'secondary' as const } : s))
    saveLiveDirectorPlan(
      project.id,
      {
        ...directed.plan,
        direction: { ...directed.plan.direction!, layerA: layerAWithSecondary },
      },
      deps,
    )

    // 4) Envio ao Estúdio Flow real (SQLite): Corte 2 recebe Daniel (sem Maria); Corte 3 recebe Maria (sem Daniel)!
    const sent = await sendLiveDirectorToFlow({ projectId: project.id, target: 'layerA_frames' }, deps)
    const batch = flowVideoRepository.getBatch(sent.batchId)!
    const mapEntry = (sent.plan.flowLinks.batchMaps ?? []).find((m) => m.batchId === sent.batchId)!
    const cut2Item = mapEntry.items.find((it) => it.target === 'A' && it.itemId === 'layerA-2')!
    const cut3Item = mapEntry.items.find((it) => it.target === 'A' && it.itemId === 'layerA-3')!
    const sceneCut2 = batch.scenes.find((s) => s.id === cut2Item.sceneId || s.sceneNumber === cut2Item.sceneNumber)!
    const sceneCut3 = batch.scenes.find((s) => s.id === cut3Item.sceneId || s.sceneNumber === cut3Item.sceneNumber)!
    const cut2Paths = (sceneCut2.refOverrides?.includeIds ?? []).map((id) => flowImagesRegistry.getById(id)?.localPath)
    const cut3Paths = (sceneCut3.refOverrides?.includeIds ?? []).map((id) => flowImagesRegistry.getById(id)?.localPath)

    expect(cut2Paths).toContain(stageImg)
    expect(cut2Paths).toContain(danielLookImg)
    expect(cut2Paths).not.toContain(mariaLookImg)

    expect(cut3Paths).toContain(stageImg)
    expect(cut3Paths).toContain(mariaLookImg)
    expect(cut3Paths).not.toContain(danielLookImg)

    // 5) Fila LipSync RunPod: rotula cenas com o nome de cada cantor e sanitiza prompt LTX de dueto
    const frame2 = path.join(projectDir, 'frame-2.png')
    const frame3 = path.join(projectDir, 'frame-3.png')
    fs.writeFileSync(frame2, Buffer.from('png-f2'))
    fs.writeFileSync(frame3, Buffer.from('png-f3'))
    const planForLipSync = (await getLiveDirectorWorkspace(project.id, deps)).plan
    saveLiveDirectorPlan(
      project.id,
      {
        ...planForLipSync,
        direction: {
          ...planForLipSync.direction!,
          layerA: planForLipSync.direction!.layerA.map((s) =>
            s.cutNumber === 2
              ? { ...s, frameImagePath: frame2, frameStatus: 'approved' as const, approved: true }
              : s.cutNumber === 3
                ? { ...s, frameImagePath: frame3, frameStatus: 'approved' as const, approved: true, videoPrompt: 'Maria Clara sings passionately.' }
                : s,
          ),
        },
      },
      deps,
    )

    const lipSyncRes = await prepareLiveDirectorLipSyncQueue(
      { projectId: project.id, trackId: 'trk-duet', layer: 'A' },
      deps,
    )
    expect(lipSyncRes.preparedCount).toBe(2)
    const activeLipRefs = lipSyncRefRepository.list({ projectId: project.id, status: 'active' })
    expect(activeLipRefs.map((r) => r.label)).toEqual([
      'A02 · Verso 1 · Daniel de Jesus',
      'A03 · Refrão · Maria Clara',
    ])
    expect(activeLipRefs[1]?.prompt).toContain('Maria Clara’s jaw and mouth open and close precisely in sync with the vocals')
  })

  it('limita planos distantes (CAM 5), prioriza banda de perto (CAM 6), audita excesso de planos de longe e destrava cameraId no refine', async () => {
    const projectDir = path.join(tempDir, 'show-perto')
    fs.mkdirSync(projectDir, { recursive: true })
    const stageImg = path.join(projectDir, 'palco.png')
    const singerImg = path.join(projectDir, 'cantor.png')
    const bandImg = path.join(projectDir, 'banda.png')
    const audienceImg = path.join(projectDir, 'plateia.png')
    for (const f of [stageImg, singerImg, bandImg, audienceImg]) fs.writeFileSync(f, Buffer.from('png'))

    const project = projectRepository.create({
      name: 'Show De Perto',
      projectType: 'music',
      projectFolderPath: projectDir,
    })

    let capturedDirectionPrompt = ''
    const runChatPrompt = vi
      .fn()
      // 1) generateLiveDirectorDirection omitindo cameraRig/cameraId -> testa fallback para CAM 6 (Banda de Perto) nos instrumentais!
      .mockImplementationOnce(async (prompt: string) => {
        capturedDirectionPrompt = prompt
        return JSON.stringify({
          showArcSummary: 'Show próximo e energético.',
          stageBlockingSummary: 'Cantor centro, banda em semicírculo próximo.',
          ltxReferenceSheet: {
            leftSinger: 'Lead singer in vest and jeans',
            topRightBand: 'Drummer, guitarist, bassist actively playing',
            bottomRightStage: 'Outdoor mountain timber stage at sunset',
            audioLine: 'Country rock ballad at 118 BPM',
          },
          cameraRig: [],
          layerA: [
            { cutNumber: 1, vocalist: 'instrumental', framing: '', cameraAngle: '', cameraMotion: 'Track', performerAction: 'Intro banda', stageState: 'Palco', lightingCue: 'Dourado', referenceIds: [], imagePrompt: '', videoPrompt: '' },
            { cutNumber: 2, vocalist: 'primary', framing: 'Medium close-up', cameraAngle: 'Front', cameraMotion: 'Push', performerAction: 'Cantor canta verso', stageState: 'Centro', lightingCue: 'Dourado', referenceIds: [], imagePrompt: 'Medium close-up of singer with band playing behind.', videoPrompt: 'Singer sings on stage.' },
            { cutNumber: 3, vocalist: 'primary', framing: 'Close-up', cameraAngle: '3/4', cameraMotion: 'Arc', performerAction: 'Cantor no refrão', stageState: 'Centro', lightingCue: 'Dourado', referenceIds: [], imagePrompt: 'Close-up of singer with band playing in bokeh.', videoPrompt: 'Singer sings chorus.' },
          ],
          layerB: [
            { startSec: 8, endSec: 12, kind: 'band_interaction', title: 'Baterista de perto', actionDescription: 'Baterista atacando pratos', cameraMotion: 'Track', stageStateSync: 'Fundo', lightingCueSync: 'Dourado', engine: 'comfy_music_broll', referenceIds: [], imagePrompt: 'Close-up behind drummer hitting cymbals on stage.', videoPrompt: 'Drummer hits cymbals on beat.' },
          ],
        })
      })
      // 2) refineLiveDirectorScene em corte preso em CAM 5 (Plano Geral 24mm) -> mesmo se IA omitir cameraId, remove CAM 5 e aplica CAM 6!
      .mockImplementationOnce(async () =>
        JSON.stringify({
          framing: 'Medium close-up on band guitarist and drummer',
          cameraAngle: 'On-stage side close-up',
          cameraMotion: 'Dynamic handheld push',
          performerAction: 'Close na banda atacando o refrão',
          stageState: 'Banda em ação no palco',
          lightingCue: 'Pôr do sol dourado',
          imagePrompt: 'Close-to-medium on-stage concert shot of the official guitarist and drummer actively playing with high energy on the timber stage.',
          videoPrompt: 'Guitarist and drummer play vigorously on beat with closed silent lips.',
        }),
      )
      // 3) refineLiveDirectorScene trocando corte instrumental para plateia de perto (contra-plano sem Palco com Todos!)
      .mockImplementationOnce(async () =>
        JSON.stringify({
          cameraId: '',
          framing: 'Close-up of smiling fans in crowd',
          cameraAngle: 'Reverse angle from stage',
          cameraMotion: 'Gentle 85mm breathing',
          performerAction: 'Fãs sorrindo e batendo palmas de perto',
          stageState: 'Plateia iluminada pelo palco',
          lightingCue: 'Luz quente de palco nos rostos',
          imagePrompt: 'Reverse angle from the stage looking out into the crowd: close-up of smiling fans clapping with warm stage light on their faces, stage behind the camera and completely outside the frame.',
          videoPrompt: 'Smiling fans clap warmly to the rhythm with natural joyful expressions.',
        }),
      )

    const deps: LiveDirectorRuntimeDeps = {
      getUserDataDir: () => tempDir,
      readMusicPlan: (pid, tid) => sampleMusicPlan(pid, tid),
      checkDemucsAvailable: async () => false,
      codexService: { runChatPrompt } as never,
      runtimeManager: { getStatus: () => ({ connected: true, authenticated: true, message: 'Conectado' } as never) },
    }

    const ws0 = await getLiveDirectorWorkspace(project.id, deps)
    saveLiveDirectorPlan(
      project.id,
      {
        ...ws0.plan,
        durationSec: 20,
        concept: {
          id: 'c-close',
          title: 'Show Intimista na Montanha',
          venue: 'Palco de madeira com montanhas ao fundo',
          atmosphere: 'Ao vivo próximo',
          wardrobeSummary: 'Colete marrom e microfone no pedestal',
          bandLineup: 'Bateria, guitarra e baixo',
          lightingPalette: 'Pôr do sol dourado',
          userBrief: '',
          approved: true,
        },
        references: [
          { id: 'r-stage', role: 'stage', label: 'Palco com Todos', prompt: 'Master stage', filePath: stageImg, source: 'flow_generated', approved: true },
          { id: 'r-singer', role: 'singer', label: 'Cantor Look', prompt: 'Singer', filePath: singerImg, source: 'flow_generated', approved: true },
          { id: 'r-band', role: 'band', label: 'Banda Look', prompt: 'Band', filePath: bandImg, source: 'flow_generated', approved: true },
          { id: 'r-aud', role: 'audience', label: 'Plateia', prompt: 'Audience', filePath: audienceImg, source: 'flow_generated', approved: true },
        ],
      },
      deps,
    )

    // 1) Prompt injeta regra anti-plano-distante e fallback instrumental usa CAM 6 (Banda de Perto), nunca CAM 5 distante
    const directed = await generateLiveDirectorDirection({ projectId: project.id, trackId: 'trk-1', provider: 'codex' }, deps)
    expect(capturedDirectionPrompt).toContain('REGRA INVIOLÁVEL CONTRA EXCESSO DE CENAS DE LONGE')
    expect(capturedDirectionPrompt).toContain('CAM 6 (Banda de Perto / Lateral de Palco')
    expect(capturedDirectionPrompt).toContain('7 a 11 cenas variadas de PLATEIA DE PERTO')
    expect(capturedDirectionPrompt).toContain('5 a 8 cenas de BANDA / INSTRUMENTOS DE PERTO')
    expect(directed.plan.direction?.cameraRig?.some((c) => c.id === 'CAM 6')).toBe(true)
    expect(directed.plan.direction?.layerA[0]?.cameraId).toBe('CAM 6')
    expect(directed.plan.direction?.layerA[0]?.imagePrompt).toContain('STAGE DECK & PERSPECTIVE LOCK (MEDIUM/CLOSE)')
    expect(directed.plan.direction?.layerA[0]?.imagePrompt).not.toContain('STAGE DECK & PERSPECTIVE LOCK (WIDE)')

    // 2) Simula cena legada presa em CAM 5 — Plano Geral da Plateia (24mm full-stage master) igual ao print do usuário
    const legacyCam5 = {
      id: 'CAM 5',
      name: 'Plano Geral da Plateia',
      lensAndFraming: '24mm slightly elevated full-stage master',
      angleAndBackground: 'Fixed at the approved central audience viewpoint. Rear audience silhouettes looking at entire stage.',
    }
    expect(isLiveDirectorDistantWideCamera(legacyCam5)).toBe(true)

    const rigWithLegacyCam5 = directed.plan.direction!.cameraRig!.map((c) => (c.id === 'CAM 5' ? legacyCam5 : c))
    const cam5Prompt = applyLiveDirectorContinuityLock(
      'Wide 24mm full-stage shot from behind the audience.',
      { micRig: 'stand_fixed', singerInstrument: 'none', hasBand: true },
      'stage_required',
      legacyCam5,
    )
    expect(cam5Prompt).toContain('MULTICAM STATION [CAM 5 — Plano Geral da Plateia]')
    expect(cam5Prompt).toContain('STAGE DECK & PERSPECTIVE LOCK (WIDE)')

    // Helper de troca manual de câmera (0 tokens) remove CAM 5 e atualiza WIDE -> MEDIUM/CLOSE
    const swappedManual = replaceLiveDirectorMulticamHeader(
      cam5Prompt,
      rigWithLegacyCam5.find((c) => c.id === 'CAM 6')!,
      'stand_fixed',
    )
    expect(swappedManual).toContain('MULTICAM STATION [CAM 6 — Banda de Perto / Lateral de Palco]')
    expect(swappedManual).not.toContain('CAM 5 — Plano Geral da Plateia')
    expect(swappedManual).toContain('STAGE DECK & PERSPECTIVE LOCK (MEDIUM/CLOSE)')

    saveLiveDirectorPlan(
      project.id,
      {
        ...directed.plan,
        direction: {
          ...directed.plan.direction!,
          cameraRig: rigWithLegacyCam5,
          layerA: directed.plan.direction!.layerA.map((s) =>
            s.cutNumber === 1 ? { ...s, cameraId: 'CAM 5', framing: '24mm wide', imagePrompt: cam5Prompt } : s,
          ),
        },
      },
      deps,
    )

    // Refine pedindo banda de perto destrava de CAM 5 -> CAM 6 mesmo quando a IA não retorna cameraId explícito
    const refinedBand = await refineLiveDirectorScene(
      {
        projectId: project.id,
        layer: 'A',
        sceneId: 'layerA-1',
        instruction: 'trocar essa cena de longe por algo mais de perto na banda',
        provider: 'codex',
      },
      deps,
    )
    const cut1Band = refinedBand.plan.direction!.layerA[0]!
    expect(cut1Band.cameraId).toBe('CAM 6')
    expect(cut1Band.imagePrompt).toContain('MULTICAM STATION [CAM 6')
    expect(cut1Band.imagePrompt).not.toContain('CAM 5 — Plano Geral da Plateia')
    expect(cut1Band.imagePrompt).toContain('STAGE DECK & PERSPECTIVE LOCK (MEDIUM/CLOSE)')

    // Refine trocando corte instrumental para plateia de perto usa contra-plano e exclui Palco com Todos ao enviar ao Flow!
    const refinedCrowd = await refineLiveDirectorScene(
      {
        projectId: project.id,
        layer: 'A',
        sceneId: 'layerA-1',
        instruction: 'trocar para plateia de perto sorrindo e batendo palmas',
        provider: 'codex',
      },
      deps,
    )
    const cut1Crowd = refinedCrowd.plan.direction!.layerA[0]!
    expect(cut1Crowd.cameraId).toBeUndefined()
    expect(cut1Crowd.imagePrompt).toContain('AUDIENCE REVERSE-ANGLE — STAGE BEHIND CAMERA')
    const sentA = await sendLiveDirectorToFlow({ projectId: project.id, target: 'layerA_frames' }, deps)
    const batchA = flowVideoRepository.getBatch(sentA.batchId)!
    const cut1FlowScene = batchA.scenes[0]!
    const cut1AttachedPaths = (cut1FlowScene.refOverrides?.includeIds ?? []).map(
      (id) => flowImagesRegistry.getById(id)?.localPath,
    )
    expect(cut1AttachedPaths).not.toContain(stageImg)
    expect(cut1AttachedPaths).not.toContain(bandImg)
    expect(cut1AttachedPaths).not.toContain(singerImg)

    // 3) Auditoria determinística acusa LipSync em plano distante e excesso de planos abertos na Camada A e Camada B
    const auditDistant = validateLiveDirectionPlan(
      40,
      [
        { ...cut1Band, id: 'a1', cutNumber: 1, startSec: 0, endSec: 10, durationSec: 10, requiresLipSync: false, cameraId: 'CAM 5', framing: '24mm full-stage', imagePrompt: cam5Prompt },
        { ...cut1Band, id: 'a2', cutNumber: 2, startSec: 10, endSec: 20, durationSec: 10, requiresLipSync: true, cameraId: 'CAM 5', framing: '24mm full-stage', imagePrompt: cam5Prompt },
        { ...cut1Band, id: 'a3', cutNumber: 3, startSec: 20, endSec: 30, durationSec: 10, requiresLipSync: true, cameraId: 'CAM 1', framing: '50mm medium', imagePrompt: 'Medium shot of singer with band playing behind.' },
        { ...cut1Band, id: 'a4', cutNumber: 4, startSec: 30, endSec: 40, durationSec: 10, requiresLipSync: false, cameraId: 'CAM 5', framing: '24mm full-stage', imagePrompt: cam5Prompt },
      ],
      [
        { id: 'b1', index: 1, startSec: 2, endSec: 6, durationSec: 4, kind: 'stage_wide', title: 'Geral 1', actionDescription: 'Palco de longe', cameraMotion: 'Crane', stageStateSync: 'Palco', lightingCueSync: 'Luz', engine: 'atlas_flow', audioSource: 'none', referenceIds: [], imagePrompt: '24mm full-stage wide from behind the audience', videoPrompt: 'Slow sweep', frameStatus: 'pending', approved: false },
        { id: 'b2', index: 2, startSec: 10, endSec: 14, durationSec: 4, kind: 'stage_wide', title: 'Geral 2', actionDescription: 'Palco de longe', cameraMotion: 'Crane', stageStateSync: 'Palco', lightingCueSync: 'Luz', engine: 'atlas_flow', audioSource: 'none', referenceIds: [], imagePrompt: '28mm audience wide establishing shot', videoPrompt: 'Slow sweep', frameStatus: 'pending', approved: false },
        { id: 'b3', index: 3, startSec: 18, endSec: 22, durationSec: 4, kind: 'fan_reaction', title: 'Fã sorrindo', actionDescription: 'Close fã', cameraMotion: 'Static', stageStateSync: 'Plateia', lightingCueSync: 'Luz', engine: 'atlas_flow', audioSource: 'none', referenceIds: [], imagePrompt: 'Close-up of smiling fan', videoPrompt: 'Fan smiles', frameStatus: 'pending', approved: false },
        { id: 'b4', index: 4, startSec: 26, endSec: 30, durationSec: 4, kind: 'guitar_solo', title: 'Guitarra', actionDescription: 'Close guitarra', cameraMotion: 'Track', stageStateSync: 'Palco', lightingCueSync: 'Luz', engine: 'comfy_music_broll', audioSource: 'instrumental_no_vocals', referenceIds: [], imagePrompt: 'Close-up of guitarist hands on fretboard', videoPrompt: 'Guitarist plays', frameStatus: 'pending', approved: false },
      ],
      new Set(),
      { micRig: 'stand_fixed', singerInstrument: 'none', hasBand: true },
      rigWithLegacyCam5,
    )
    expect(auditDistant.warnings.some((w) => w.includes('Enquadramento distante (Corte #2)'))).toBe(true)
    expect(auditDistant.warnings.some((w) => w.includes('Excesso de cenas de longe na Camada A'))).toBe(true)
    expect(auditDistant.warnings.some((w) => w.includes('Excesso de planos abertos/distantes na Camada B'))).toBe(true)
  })

  it('destrava plateia cantando (audience_singing) e gestos espontâneos (fan_reaction) no sanitizador, injeta inspirações frescas sem repetir show anterior e audita dinamismo', async () => {
    // 1) Sanitizador de vídeo: audience_singing NUNCA trava "closed silent lips / no singing" e garante canto aberto
    const crowdSingingPrompt = sanitizeLiveDirectorSingleFrameVideoPrompt(
      'Reverse angle from stage looking at front-row friends with closed silent lips (no singing) swaying under warm lights.',
      { requiresLipSync: false, brollKind: 'audience_singing' },
    )
    expect(crowdSingingPrompt).not.toMatch(/closed\s+silent\s+lips|no\s+singing/i)
    expect(crowdSingingPrompt).toMatch(/sing(?:ing)?\s+along|open\s+expressive\s+mouths/i)

    // fan_reaction permite tchau / beijo soprado / sorriso aberto sem carimbar boca fechada
    const fanWavePrompt = sanitizeLiveDirectorSingleFrameVideoPrompt(
      'Close-up reverse angle of a joyful fan in the front row smiling broadly and waving enthusiastically toward the guitarist.',
      { requiresLipSync: false, brollKind: 'fan_reaction' },
    )
    expect(fanWavePrompt).not.toMatch(/closed\s+silent\s+lips|no\s+singing/i)
    expect(fanWavePrompt).toContain('waving enthusiastically')

    // guitar_solo continua travando boca fechada silenciosa para não inventar canto nos músicos
    const soloPrompt = sanitizeLiveDirectorSingleFrameVideoPrompt(
      'Over-the-shoulder close-up of guitarist fingers bending strings on beat.',
      { requiresLipSync: false, brollKind: 'guitar_solo' },
    )
    expect(soloPrompt).toMatch(/closed\s+silent\s+lips|no\s+singing/i)

    // 2) Auditoria de dinamismo detecta falta de plateia cantando e repetição de gesto assinatura
    const dummyA = [
      {
        id: 'a1',
        cutNumber: 1,
        startSec: 0,
        endSec: 30,
        durationSec: 30,
        section: 'Refrão',
        intervalClass: 'singing' as const,
        requiresLipSync: true,
        lyricExcerpt: 'Canta junto o refrão',
        cameraId: 'CAM 1',
        framing: '50mm medium',
        cameraAngle: 'Front',
        cameraMotion: 'Push-in',
        performerAction: 'Cantando',
        stageState: 'Centro',
        lightingCue: 'Âmbar',
        referenceIds: [],
        imagePrompt: 'Medium shot of singer with band playing behind.',
        videoPrompt: 'Singer sings in sync with the vocals.',
        audioSource: 'original_master' as const,
        frameStatus: 'pending' as const,
        approved: false,
      },
    ]
    const makeB = (idx: number, kind: 'fan_reaction' | 'band_interaction' | 'guitar_solo', title: string, action: string) => ({
      id: `b-${idx}`,
      index: idx,
      startSec: (idx - 1) * 4,
      endSec: idx * 4 - 0.5,
      durationSec: 3.5,
      kind,
      title,
      actionDescription: action,
      cameraMotion: 'Smooth',
      stageStateSync: 'Plateia',
      lightingCueSync: 'Âmbar',
      engine: 'atlas_flow' as const,
      audioSource: 'none' as const,
      referenceIds: [],
      imagePrompt: `Reverse angle close-up: ${action}`,
      videoPrompt: action,
      frameStatus: 'pending' as const,
      approved: false,
    })
    const auditDynamic = validateLiveDirectionPlan(
      30,
      dummyA,
      [
        makeB(1, 'fan_reaction', 'Beijo 1', 'Fã mandando beijo pro cantor na 1ª fileira'),
        makeB(2, 'fan_reaction', 'Beijo 2', 'Outra fã blowing a kiss toward the guitarist'),
        makeB(3, 'band_interaction', 'Banda 1', 'Baterista tocando forte'),
        makeB(4, 'guitar_solo', 'Solo 1', 'Close nos dedos no braço da guitarra'),
        makeB(5, 'band_interaction', 'Banda 2', 'Baixista no groove'),
        makeB(6, 'fan_reaction', 'Sorriso', 'Fã sorrindo emocionado'),
      ],
      new Set(),
      { micRig: 'stand_fixed', singerInstrument: 'none', hasBand: true },
    )
    expect(auditDynamic.warnings.some((w) => w.includes('Nenhuma cena de plateia cantando'))).toBe(true)
    expect(auditDynamic.warnings.some((w) => w.includes('Gesto repetido na Camada B'))).toBe(true)

    // 3) Direção real + antirrepetição entre shows + refine de Camada B para plateia cantando
    const channel = channelRepository.create({ name: 'Artur Dinâmico' })
    const prevProject = projectRepository.create({
      name: 'Show Anterior do Artur',
      projectType: 'music',
      channelId: channel.id,
    })
    const curProject = projectRepository.create({
      name: 'Show Novo Dinâmico',
      projectType: 'music',
      channelId: channel.id,
      songLyrics: 'Refrão forte pra todo mundo cantar junto no vale!',
    })
    const trackId = 'trk-dyn-1'
    const musicPlan = sampleMusicPlan(curProject.id, trackId)
    let capturedDirectionPrompt = ''
    let refineCall = 0
    const deps: LiveDirectorRuntimeDeps = {
      getUserDataDir: () => tempDir,
      readMusicPlan: (pid, tid) => sampleMusicPlan(pid, tid),
      checkDemucsAvailable: async () => false,
      runtimeManager: { getStatus: () => ({ connected: true, authenticated: true, message: 'Conectado' } as never) },
      codexService: {
        runChatPrompt: async (promptText: string) => {
          if (promptText.includes('CADERNO DE INSPIRAÇÕES FRESCAS')) {
            capturedDirectionPrompt = promptText
            return JSON.stringify({
              showArcSummary: 'Show vibrante com plateia cantando o refrão e química da banda.',
              stageBlockingSummary: 'Cantor centro, guitarra esq, bateria fundo, baixo dir.',
              ltxReferenceSheet: {
                leftSinger: 'Artur',
                leftCoSinger: '',
                topRightBand: 'Banda oficial',
                bottomRightStage: 'Vale ao ar livre',
                audioLine: 'vibrant live concert',
              },
              cameraRig: [
                { id: 'CAM 1', name: 'Frontal Média', lensAndFraming: '50mm waist-up', angleAndBackground: 'Front stage with band behind' },
                { id: 'CAM 2', name: 'Close 3/4 Esquerda', lensAndFraming: '85mm chest-up', angleAndBackground: 'Left 3/4 angle' },
                { id: 'CAM 3', name: 'Close 3/4 Direita', lensAndFraming: '85mm chest-up', angleAndBackground: 'Right 3/4 angle' },
                { id: 'CAM 6', name: 'Banda de Perto', lensAndFraming: '50mm close on band', angleAndBackground: 'On-stage close to band' },
              ],
              layerA: musicPlan.cuts.map((c) => ({
                cutNumber: c.sceneNumber,
                vocalist: c.requiresLipSync ? 'primary' : 'instrumental',
                cameraId: c.requiresLipSync ? 'CAM 1' : 'CAM 6',
                framing: '50mm medium',
                cameraAngle: 'Eye-level',
                cameraMotion: 'Organic push-in',
                performerAction: 'Cantor convida a plateia a cantar junto.',
                stageState: 'Centro do palco',
                lightingCue: 'Âmbar',
                referenceIds: ['ref-stage'],
                imagePrompt: 'Medium shot of singer with official band playing behind on stage.',
                videoPrompt: 'Singer sings with expressive energy in sync with the vocals.',
              })),
              layerB: [
                {
                  startSec: 8,
                  endSec: 12,
                  kind: 'audience_singing',
                  title: 'Amigos abraçados cantando o refrão',
                  actionDescription: 'Três amigos abraçados cantando o refrão a plenos pulmões',
                  cameraMotion: 'Handheld orgânico',
                  stageStateSync: 'Plateia 1ª fileira',
                  lightingCueSync: 'Âmbar',
                  engine: 'atlas_flow',
                  referenceIds: ['ref-stage'],
                  imagePrompt: 'Reverse angle from the stage looking at three friends with arms around each other singing the chorus joyfully.',
                  videoPrompt: 'Three friends in the front row sway and sing along loudly to the chorus.',
                },
                {
                  startSec: 14,
                  endSec: 18,
                  kind: 'band_interaction',
                  title: 'Baterista na virada',
                  actionDescription: 'Baterista cravando pratos no tempo',
                  cameraMotion: 'Push-in',
                  stageStateSync: 'Bateria ao fundo',
                  lightingCueSync: 'Âmbar',
                  engine: 'comfy_music_broll',
                  referenceIds: ['ref-stage'],
                  imagePrompt: 'Close diagonal shot through cymbals of the official drummer crashing the snare.',
                  videoPrompt: 'Drummer hits snare and crash cymbal on beat.',
                },
              ],
            })
          }
          refineCall++
          return JSON.stringify({
            title: 'Plateia cantando o refrão abraçada',
            kind: 'audience_singing',
            actionDescription: 'Fãs na grade cantando juntos com sorrisos abertos',
            cameraMotion: 'Handheld vivo',
            stageState: 'Primeira fileira da plateia',
            lightingCue: 'Âmbar frontal do palco',
            imagePrompt: 'Reverse angle from the stage looking out at fans in the front row singing together happily, stage behind camera.',
            videoPrompt: 'Fans in the front row sing along enthusiastically with open mouths and raised hands.',
          })
        },
      } as never,
    }

    // Persiste show anterior do mesmo artista contendo "beijo soprado" e "lanterna de celular"
    saveLiveDirectorPlan(
      prevProject.id,
      {
        schemaVersion: 1,
        projectId: prevProject.id,
        projectName: prevProject.name,
        channelId: channel.id,
        trackId: 'trk-prev',
        trackName: 'anterior.wav',
        durationSec: 60,
        bpm: 112,
        musicPlanId: null,
        musicFingerprint: null,
        instrumentalAudio: {
          status: 'missing',
          source: 'none',
          filePath: null,
          fileName: null,
          durationSec: null,
          durationDeltaSec: null,
          detail: '',
        },
        concept: {
          id: 'c-prev',
          title: 'Show Anterior',
          venue: 'Teatro de madeira',
          atmosphere: 'Quente',
          wardrobeSummary: 'Jaqueta',
          bandLineup: 'bateria, guitarra, baixo',
          lightingPalette: 'Âmbar',
          userBrief: '',
          approved: true,
        },
        references: [],
        direction: {
          generatedAt: '2026-12-20T12:00:00.000Z',
          provider: 'codex',
          showArcSummary: 'Anterior',
          approved: true,
          layerA: [],
          layerB: [
            makeB(1, 'fan_reaction', 'Fã mandando beijo', 'Fã mandando beijo soprado pro guitarrista'),
            makeB(2, 'fan_reaction', 'Lanternas', 'Mar de lanternas de celular balançando na ponte'),
          ],
          validation: {
            valid: true,
            layerACount: 0,
            layerALipSyncCount: 0,
            layerACoveragePct: 100,
            layerBCount: 2,
            layerBCoveragePct: 20,
            framesApprovedCount: 0,
            framesTotalCount: 2,
            warnings: [],
          },
        },
        flowLinks: { referencesBatchId: null, framesBatchId: null, videosBatchId: null, batchMaps: [] },
        updatedAt: '2026-12-20T12:00:00.000Z',
      },
      deps,
    )

    const masterPath = path.join(tempDir, 'dynamic-show-master.wav')
    fs.writeFileSync(masterPath, Buffer.from('wav-bytes-dynamic'))
    const now = new Date().toISOString()
    activeDb
      .prepare(
        `INSERT INTO music_tracks
          (id, project_id, channel_id, name, original_path, preview_path, duration, cut_mode, cuts_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(trackId, curProject.id, channel.id, 'Show Novo.wav', masterPath, masterPath, 20, 'hybrid', '[]', now, now)

    saveLiveDirectorPlan(
      curProject.id,
      {
        schemaVersion: 1,
        projectId: curProject.id,
        projectName: curProject.name,
        channelId: channel.id,
        trackId,
        trackName: 'Show Novo.wav',
        durationSec: 20,
        bpm: 118,
        musicPlanId: musicPlan.id,
        musicFingerprint: musicPlan.sourceFingerprint,
        instrumentalAudio: {
          status: 'missing',
          source: 'none',
          filePath: null,
          fileName: null,
          durationSec: null,
          durationDeltaSec: null,
          detail: '',
        },
        concept: {
          id: 'c-dyn',
          title: 'Show Dinâmico no Vale',
          venue: 'Vale ao ar livre no pôr do sol',
          atmosphere: 'Vibrante e humano',
          wardrobeSummary: 'Jaqueta couro',
          bandLineup: 'bateria, guitarra, baixo',
          lightingPalette: 'Âmbar e azul profundo',
          userBrief: '',
          approved: true,
        },
        references: [
          { id: 'ref-stage', role: 'stage', label: 'Palco com Todos', prompt: 'Master stage', filePath: null, source: 'flow_planned', approved: true },
        ],
        direction: null,
        flowLinks: { referencesBatchId: null, framesBatchId: null, videosBatchId: null, batchMaps: [] },
        updatedAt: now,
      },
      deps,
    )

    const directed = await generateLiveDirectorDirection(
      { projectId: curProject.id, trackId, provider: 'codex' },
      deps,
    )

    // Prompt recebeu o caderno de inspirações frescas e listou os motivos do show anterior para não repetir!
    expect(capturedDirectionPrompt).toContain('CADERNO DE INSPIRAÇÕES FRESCAS')
    expect(capturedDirectionPrompt).toContain('MOTIVOS JÁ USADOS RECENTEMENTE')
    expect(capturedDirectionPrompt).toContain('Fã mandando beijo')
    expect(capturedDirectionPrompt).toContain('Lanternas de celular')

    const b1 = directed.plan.direction!.layerB[0]!
    expect(b1.kind).toBe('audience_singing')
    expect(b1.videoPrompt).not.toMatch(/closed\s+silent\s+lips|no\s+singing/i)
    expect(b1.videoPrompt).toMatch(/sing\s+along/i)
    // Reverse-angle removeu automaticamente ref-stage!
    expect(b1.referenceIds).not.toContain('ref-stage')

    const b2 = directed.plan.direction!.layerB[1]!
    expect(b2.kind).toBe('band_interaction')
    expect(b2.videoPrompt).toMatch(/closed\s+silent\s+lips|no\s+singing/i)

    // Refine da Camada B mudando banda -> plateia cantando atualiza kind, remove ref-stage e destrava boca aberta!
    const refinedB = await refineLiveDirectorScene(
      {
        projectId: curProject.id,
        provider: 'codex',
        layer: 'B',
        sceneId: b2.id,
        instruction: 'Trocar para plateia cantando o refrão abraçada',
      },
      deps,
    )
    expect(refineCall).toBe(1)
    const updatedB2 = refinedB.plan.direction!.layerB.find((s) => s.id === b2.id)!
    expect(updatedB2.kind).toBe('audience_singing')
    expect(updatedB2.referenceIds).not.toContain('ref-stage')
    expect(updatedB2.imagePrompt).toContain('AUDIENCE REVERSE-ANGLE — STAGE BEHIND CAMERA')
    expect(updatedB2.videoPrompt).not.toMatch(/closed\s+silent\s+lips|no\s+singing/i)
    expect(updatedB2.videoPrompt).toMatch(/sing\s+along/i)
  })

  it('protege proximidade facial no LipSync (solo e dueto), impede wide/waist-up/banda-toda, prioriza refs faciais no dueto e aproxima shows legados em 0 tokens', async () => {
    // 1) Lock de continuidade com requiresLipSync=true injeta LIPSYNC CLOSE-UP LOCK e proíbe copiar enquadramento aberto do Palco com Todos
    const soloLipLock = applyLiveDirectorContinuityLock(
      'Tight 85mm chest-up portrait of Daniel singing into the fixed microphone.',
      {
        micRig: 'stand_fixed',
        singerInstrument: 'none',
        hasBand: true,
        requiresLipSync: true,
      },
      'stage_required',
    )
    expect(soloLipLock).toContain('LIPSYNC CLOSE-UP LOCK (SHARP LARGE FACE & EYES)')
    expect(soloLipLock).toContain('DO NOT copy the wide full-stage framing of "Palco com Todos"')
    expect(soloLipLock).toContain('NEVER show the horizontal front edge/drop-off')

    const duetBothLipLock = applyLiveDirectorContinuityLock(
      'Tight 80mm chest-up two-shot of Livia and Daniel singing together.',
      {
        micRig: 'stand_fixed',
        singerInstrument: 'none',
        hasBand: true,
        requiresLipSync: true,
        isDuet: true,
        primarySingerName: 'Livia Serafim',
        secondarySingerName: 'Daniel de Jesus',
        activeVocalist: 'both',
      },
      'stage_required',
    )
    expect(duetBothLipLock).toContain('LIPSYNC DUET CLOSE-UP LOCK (SHARP LARGE FACES & EYES)')
    expect(duetBothLipLock).toContain('DO NOT copy the wide full-stage framing of "Palco com Todos"')
    expect(duetBothLipLock).toContain('crop outer stage wings completely OUTSIDE the frame')

    // 2) Diagnóstico e reparo 0-tokens no padrão real de dueto longe (CAM 1 55mm waist-up + CAM 6 50mm com todos os 4 músicos) vs closes bons (CAM 3/CAM 4)
    const legacyRig = [
      {
        id: 'CAM 1',
        name: 'Frontal Média do Dueto',
        lensAndFraming: '55mm eye-level waist-up two-shot, with both faces large and readable',
        angleAndBackground:
          'Fixed on the audience centerline. Livia stays viewer-left and Daniel viewer-right. The official guitar, brown kit, sunburst bass and seated cajon player read around and between their shoulders against warm beige.',
      },
      {
        id: 'CAM 3',
        name: 'Close Três Quartos Direita',
        lensAndFraming: '85mm tight chest-up solo of Daniel, with a clear mouth line and open collar',
        angleAndBackground:
          'Fixed 35 degrees viewer-right of Daniel. The official guitarist and drummer occupy soft bokeh. Bass and cajon stay beyond the crop. Livia stays outside the crop.',
      },
      {
        id: 'CAM 6',
        name: 'Lateral Próxima do Palco',
        lensAndFraming: '50mm throughout, with one near waist-up duet registration and one medium kit-and-bass registration',
        angleAndBackground:
          'Fixed low head inside viewer-right apron. The shallow inward duet registration keeps Livia viewer-left and Daniel viewer-right with guitar on the far side, kit in the gap, bass behind Daniel and cajon at the near edge.',
      },
    ]

    const goodCloseCut = {
      id: 'layerA-1',
      cutNumber: 1,
      startSec: 0,
      endSec: 8,
      durationSec: 8,
      section: 'Verso 1',
      intervalClass: 'lead_vocal' as const,
      requiresLipSync: true,
      vocalist: 'secondary' as const,
      lyricExcerpt: 'Verso solo',
      cameraId: 'CAM 3',
      framing: 'Tight chest-up solo, 85mm',
      cameraAngle: '3/4 right',
      cameraMotion: 'Steady',
      performerAction: 'Daniel canta',
      stageState: 'Daniel na direita',
      lightingCue: 'Bege quente',
      referenceIds: [],
      imagePrompt:
        'MULTICAM STATION [CAM 3 — Close Três Quartos Direita]: Fixed concert camera (85mm tight chest-up solo of Daniel).\n\nLIVE CONCERT CONTINUITY LOCK (DUET SHOW): ...\n\nPhotoreal 85mm tight chest-up of Daniel alone. Guitarist and drummer play in soft bokeh. Bass and cajon stay beyond the crop.',
      videoPrompt: 'Single continuous close-up of Daniel singing.',
      audioSource: 'original_master' as const,
      frameStatus: 'sent_to_flow' as const,
      approved: false,
    }
    const distantCam1Cut = {
      ...goodCloseCut,
      id: 'layerA-2',
      cutNumber: 2,
      startSec: 8,
      endSec: 16,
      vocalist: 'both' as const,
      cameraId: 'CAM 1',
      framing: 'Near waist-up two-shot, 55mm',
      cameraAngle: 'Centered eye-level front',
      imagePrompt:
        'MULTICAM STATION [CAM 1 — Frontal Média do Dueto]: Fixed concert camera (55mm eye-level waist-up two-shot).\n\nLIVE CONCERT CONTINUITY LOCK (DUET SHOW): Anchor exact stage architecture, deck height, lighting, BOTH singers’ locked side-by-side marks (Livia Serafim on viewer-left front mark, Daniel de Jesus on viewer-right front mark — NEVER swap sides or blend their faces/outfits/tattoos), and EVERY official band member’s fixed stage position strictly to the attached Master Stage ("Palco com Todos") and approved CharacterSheets. Every visible band member is actively playing ON the stage deck — NEVER leave unmanned drums or an empty stage. MIC STAND LOCK: Each singer uses their own stand.\n\nPhotoreal 55mm frontal medium two-shot. Livia viewer-left and Daniel viewer-right. The four official players perform in readable depth, black guitar on the far left, brown kit left-center, sunburst bass right-center and wooden cajon far right.',
    }
    const distantCam6Cut = {
      ...goodCloseCut,
      id: 'layerA-3',
      cutNumber: 3,
      startSec: 16,
      endSec: 24,
      vocalist: 'both' as const,
      cameraId: 'CAM 6',
      framing: 'Close waist-up diagonal duet, 50mm',
      cameraAngle: 'Low viewer-right apron',
      imagePrompt:
        'MULTICAM STATION [CAM 6 — Lateral Próxima do Palco]: Fixed concert camera (50mm throughout, with one near waist-up duet registration).\n\nLIVE CONCERT CONTINUITY LOCK (DUET SHOW): Anchor exact stage architecture, deck height, lighting, BOTH singers’ locked side-by-side marks (Livia Serafim on viewer-left front mark, Daniel de Jesus on viewer-right front mark — NEVER swap sides or blend their faces/outfits/tattoos), and EVERY official band member’s fixed stage position strictly to the attached Master Stage ("Palco com Todos") and approved CharacterSheets. Every visible band member is actively playing ON the stage deck — NEVER leave unmanned drums or an empty stage.\n\nPhotoreal 50mm CAM 6 duet registration just inside the viewer-right apron. The official guitarist plays the far wing, the drummer plays the brown kit in the gap, the sunburst bassist plays behind Daniel and the seated wood cajon player performs at the near wing.',
    }

    expect(isLiveDirectorLipSyncTooFarScene(goodCloseCut, legacyRig[1])).toBe(false)
    expect(diagnoseLiveDirectorLipSyncFraming(distantCam1Cut, legacyRig[0]).tooFar).toBe(true)
    expect(diagnoseLiveDirectorLipSyncFraming(distantCam6Cut, legacyRig[2]).tooFar).toBe(true)

    const auditBefore = validateLiveDirectionPlan(
      24,
      [goodCloseCut, distantCam1Cut, distantCam6Cut],
      [],
      new Set(),
      { micRig: 'stand_fixed', singerInstrument: 'none', hasBand: true, isDuet: true },
      legacyRig,
    )
    expect(auditBefore.warnings.some((w) => w.includes('Rosto longe no LipSync (Corte #2)'))).toBe(true)
    expect(auditBefore.warnings.some((w) => w.includes('Rosto longe no LipSync (Corte #3)'))).toBe(true)

    const tightened = tightenLiveDirectionForLipSync(
      {
        schemaVersion: 1,
        projectId: 'proj-tighten',
        projectName: 'O Silêncio Não é Ausência',
        channelId: 'ch-1',
        secondaryChannelId: 'ch-2',
        trackId: 't-1',
        trackName: 'silencio.wav',
        durationSec: 24,
        bpm: 125,
        musicPlanId: null,
        musicFingerprint: null,
        lipSyncCoverageMode: 'full_100',
        instrumentalAudio: { status: 'missing', source: 'none', filePath: null, fileName: null, durationSec: null, durationDeltaSec: null, detail: '' },
        concept: {
          id: 'c-1',
          title: 'Dueto',
          venue: 'Sala bege',
          atmosphere: 'Íntimo',
          wardrobeSummary: 'Vestido e camisa',
          bandLineup: 'Guitarra, bateria, baixo, cajón',
          lightingPalette: 'Bege quente',
          userBrief: '',
          approved: true,
          micRig: 'stand_fixed',
          singerInstrument: 'none',
        },
        conceptProposals: [],
        references: [{ id: 'r-co', role: 'co_singer', label: 'Daniel', prompt: 'Daniel', filePath: null, source: 'flow_planned', approved: true }],
        direction: {
          generatedAt: new Date().toISOString(),
          provider: 'codex',
          showArcSummary: 'Dueto',
          cameraRig: legacyRig,
          neuralMemoriesUsed: 0,
          antiRepetitionNote: '',
          approved: false,
          layerA: [goodCloseCut, distantCam1Cut, distantCam6Cut],
          layerB: [],
          validation: auditBefore,
        },
        flowLinks: { referencesBatchId: null, framesBatchId: null },
        updatedAt: new Date().toISOString(),
      },
      { primarySingerName: 'Livia Serafim', secondarySingerName: 'Daniel de Jesus' },
    )

    // Apenas os cortes #2 e #3 (longe demais) foram modificados; corte #1 (close bom) permaneceu 100% intacto!
    expect(tightened.updatedCutNumbers).toEqual([2, 3])
    expect(tightened.plan.direction!.layerA[0]!.imagePrompt).toBe(goodCloseCut.imagePrompt)
    const fixed2 = tightened.plan.direction!.layerA[1]!
    const fixed3 = tightened.plan.direction!.layerA[2]!
    expect(fixed2.imagePrompt).toContain('LIPSYNC DUET CLOSE-UP LOCK')
    expect(fixed2.imagePrompt).toContain('DO NOT copy the wide full-stage framing of "Palco com Todos"')
    expect(fixed2.imagePrompt).toContain('MIC STAND LOCK')
    expect(fixed2.imagePrompt).not.toMatch(/waist[- ]?up|far\s+left[\s\S]*far\s+right/i)
    expect(fixed3.imagePrompt).toContain('LIPSYNC DUET CLOSE-UP LOCK')
    expect(fixed3.imagePrompt).not.toMatch(/waist[- ]?up|50mm/i)
    expect(tightened.plan.direction!.validation.warnings.some((w) => w.includes('Rosto longe no LipSync'))).toBe(false)

    // 3) generateLiveDirectorDirection sobrescreve CAM 5 distante em LipSync e auto-aproxima waist-up + sendLiveDirectorToFlow prioriza refs faciais no dueto 'both'
    const now = new Date().toISOString()
    activeDb.prepare('INSERT INTO channels (id, name, created_at, updated_at) VALUES (?, ?, ?, ?)').run('ch-livia-lip', 'Livia Serafim', now, now)
    activeDb.prepare('INSERT INTO channels (id, name, created_at, updated_at) VALUES (?, ?, ?, ?)').run('ch-daniel-lip', 'Daniel de Jesus', now, now)
    const project = projectRepository.create({
      name: 'Show Dueto Perto',
      projectType: 'music',
      channelId: 'ch-livia-lip',
      projectFolderPath: tempDir,
    })

    const mkFile = (name: string) => {
      const p = path.join(tempDir, name)
      fs.writeFileSync(p, Buffer.from(`img-${name}`))
      return p
    }
    const liviaImg = mkFile('livia-look.png')
    const danielImg = mkFile('daniel-look.png')
    const bandImg = mkFile('band-look.png')
    const micImg = mkFile('mic-look.png')
    const stageImg = mkFile('stage-duet.png')

    let capturedDirPrompt = ''
    const deps: LiveDirectorRuntimeDeps = {
      getUserDataDir: () => tempDir,
      readMusicPlan: (pid, tid) => sampleMusicPlan(pid, tid),
      checkDemucsAvailable: async () => false,
      runtimeManager: { getStatus: () => ({ connected: true, authenticated: true, message: 'Conectado' } as never) },
      codexService: {
        runChatPrompt: vi.fn().mockImplementation(async (promptText: string) => {
          capturedDirPrompt = promptText
          return JSON.stringify({
            showArcSummary: 'Dueto',
            stageBlockingSummary: 'Livia esq, Daniel dir, banda atrás.',
            ltxReferenceSheet: {
              leftSinger: 'Livia',
              leftCoSinger: 'Daniel',
              topRightBand: 'Banda oficial',
              bottomRightStage: 'Estúdio bege',
              audioLine: 'Gospel duet',
            },
            cameraRig: [
              { id: 'CAM 1', name: 'Frontal Dueto', lensAndFraming: '55mm waist-up two-shot', angleAndBackground: 'The official guitar, brown kit, sunburst bass and cajon read around them.' },
              { id: 'CAM 2', name: 'Close Livia', lensAndFraming: '85mm tight chest-up', angleAndBackground: 'Livia viewer-left, soft bokeh' },
              { id: 'CAM 3', name: 'Close Daniel', lensAndFraming: '85mm tight chest-up', angleAndBackground: 'Daniel viewer-right, soft bokeh' },
              { id: 'CAM 5', name: 'Plano Geral Plateia', lensAndFraming: '24mm full-stage wide shot', angleAndBackground: 'Rear auditorium wide shot' },
              { id: 'CAM 6', name: 'Banda de Perto', lensAndFraming: '85mm close band', angleAndBackground: 'Close on drummer' },
            ],
            layerA: [
              { cutNumber: 1, vocalist: 'instrumental', cameraId: 'CAM 6', framing: '85mm close band', cameraAngle: 'Side', cameraMotion: 'Track', performerAction: 'Intro banda', stageState: 'Palco', lightingCue: 'Bege', referenceIds: [], imagePrompt: 'Close-up of drummer and guitarist playing.', videoPrompt: 'Band plays intro.' },
              { cutNumber: 2, vocalist: 'primary', cameraId: 'CAM 5', framing: '24mm full-stage', cameraAngle: 'Wide', cameraMotion: 'Hold', performerAction: 'Livia canta', stageState: 'Esquerda', lightingCue: 'Bege', referenceIds: [], imagePrompt: 'Wide 24mm full-stage shot of Livia singing.', videoPrompt: 'Livia sings.' },
              { cutNumber: 3, vocalist: 'both', cameraId: 'CAM 1', framing: '55mm waist-up two-shot', cameraAngle: 'Front', cameraMotion: 'Hold', performerAction: 'Dueto', stageState: 'Frente', lightingCue: 'Bege', referenceIds: [], imagePrompt: 'Photoreal 55mm waist-up two-shot of Livia and Daniel. The four official players perform, black guitar far left, brown kit left-center, sunburst bass right-center and wooden cajon far right.', videoPrompt: 'Both sing.' },
            ],
            layerB: [],
          })
        }),
      } as never,
    }

    const wsInit = await getLiveDirectorWorkspace(project.id, deps)
    saveLiveDirectorPlan(
      project.id,
      {
        ...wsInit.plan,
        secondaryChannelId: 'ch-daniel-lip',
        cutVocalAssignments: { 2: 'primary', 3: 'both' },
        concept: {
          id: 'c-duet-close',
          title: 'Sessão Dueto',
          venue: 'Sala bege quente',
          atmosphere: 'Íntimo',
          wardrobeSummary: 'Vestido e camisa',
          bandLineup: 'Guitarra, bateria, baixo e cajón',
          lightingPalette: 'Bege quente',
          userBrief: '',
          approved: true,
          micRig: 'stand_fixed',
          singerInstrument: 'none',
        },
        references: [
          { id: 'r-singer', role: 'singer', label: 'Livia Look', prompt: 'Livia', filePath: liviaImg, source: 'flow_generated', approved: true },
          { id: 'r-cosinger', role: 'co_singer', label: 'Daniel Look', prompt: 'Daniel', filePath: danielImg, source: 'flow_generated', approved: true },
          { id: 'r-band', role: 'band', label: 'Banda Look', prompt: 'Band', filePath: bandImg, source: 'flow_generated', approved: true },
          { id: 'r-mic', role: 'microphone', label: 'Microfone', prompt: 'Mic', filePath: micImg, source: 'flow_generated', approved: true },
          { id: 'r-stage', role: 'stage', label: 'Palco com Todos', prompt: 'Stage', filePath: stageImg, source: 'flow_generated', approved: true },
        ],
      },
      deps,
    )

    const directed = await generateLiveDirectorDirection({ projectId: project.id, trackId: 'trk-1', provider: 'codex' }, deps)
    expect(capturedDirPrompt).toContain('REGRA CRÍTICA DE PROXIMIDADE FACIAL PARA LIPSYNC LTX-2.3')
    const cut2 = directed.plan.direction!.layerA[1]!
    const cut3 = directed.plan.direction!.layerA[2]!
    // CAM 5 distante em corte vocal LipSync foi deterministicamente substituída por câmera próxima!
    expect(cut2.cameraId).not.toBe('CAM 5')
    expect(cut2.imagePrompt).toContain('LIPSYNC CLOSE-UP LOCK')
    // Corte 3 ('both') foi auto-aproximado de 55mm waist-up + 4 músicos para close-up duplo peito para cima!
    expect(cut3.imagePrompt).toContain('LIPSYNC DUET CLOSE-UP LOCK')
    expect(cut3.imagePrompt).not.toMatch(/55mm|waist[- ]?up/i)

    // Envio ao Flow para corte vocal 'both': prioriza [Livia, Daniel, Microfone, Palco com Todos] e exclui BandSheet ampla!
    const sent = await sendLiveDirectorToFlow({ projectId: project.id, target: 'layerA_frames' }, deps)
    const batch = flowVideoRepository.getBatch(sent.batchId)!
    const mapEntry = (sent.plan.flowLinks.batchMaps ?? []).find((m) => m.batchId === sent.batchId)!
    const cut3Map = mapEntry.items.find((it) => it.target === 'A' && it.itemId === 'layerA-3')!
    const cut3FlowScene = batch.scenes.find((s) => s.id === cut3Map.sceneId || s.sceneNumber === cut3Map.sceneNumber)!
    const cut3RefNames = (cut3FlowScene.refOverrides?.includeIds ?? []).map(
      (id) => cut3FlowScene.refOverrides?.snapshots?.[id]?.name,
    )
    expect(cut3RefNames).toEqual(['Livia Look', 'Daniel Look', 'Microfone', 'Palco com Todos'])
    expect(cut3RefNames).not.toContain('Banda Look')
  })
})
