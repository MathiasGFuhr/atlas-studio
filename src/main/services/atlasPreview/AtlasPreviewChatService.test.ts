import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  root: '',
  audio: '',
  duration: 36,
  source: vi.fn(),
  track: vi.fn(),
  cast: vi.fn(),
  getBatch: vi.fn(),
  getScene: vi.fn(),
}))

vi.mock('../../paths', () => ({ getUserDataPath: () => mocks.root }))
vi.mock('../../repositories/projectRepository', () => ({
  projectRepository: { get: mocks.source, list: () => [], create: () => ({ id: 'flow-proj' }) },
}))
vi.mock('../../repositories/musicRepository', () => ({
  musicRepository: { get: mocks.track, list: () => [] },
}))
vi.mock('../../repositories/flowImagesRegistry', () => ({
  flowImagesRegistry: { registerImage: vi.fn() },
}))
vi.mock('../../repositories/flowVideoRepository', () => ({
  flowVideoRepository: { getBatch: mocks.getBatch, getScene: mocks.getScene },
}))
vi.mock('../flow/video/FlowVideoQueueService', () => ({
  flowVideoQueueService: { createBatch: vi.fn(), addScene: vi.fn(), startBatch: vi.fn(), approveSceneImage: vi.fn() },
}))
vi.mock('../liveDirector/LiveDirectorService', () => ({ readArtistCastForChannel: mocks.cast }))
vi.mock('../media/localImageUrl', () => ({ toAtlasMediaUrl: (f: string) => f }))
vi.mock('../editor/editorMedia', () => ({ buildWaveform: vi.fn() }))
vi.mock('../audio/audioProbe', () => ({ probeAudioDuration: async () => mocks.duration }))
vi.mock('../flow/FlowMusicPlanService', () => ({ getFlowMusicSnapshot: () => ({ plan: null }), analyzeFlowMusic: vi.fn() }))

import { createPreview, importPreviewReference, patchPreview } from './AtlasPreviewService'
import { clearPreviewChat, getPreviewChat, sendPreviewChat, type PreviewChatRuntimeDeps } from './AtlasPreviewChatService'

describe('Atlas Preview Chat IA — edição de timeline e segurança', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    mocks.root = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-preview-chat-'))
    mocks.audio = path.join(mocks.root, 'master.wav')
    fs.writeFileSync(mocks.audio, 'fake-audio')
    mocks.source.mockReturnValue({ id: 'src-1', workspace: 'music', channelId: 'ch-1', channelName: 'Daniel', name: 'Sem Palavras' })
    mocks.track.mockReturnValue({
      id: 'trk-1',
      projectId: 'src-1',
      name: 'Sem Palavras',
      originalPath: mocks.audio,
      captions: [
        { start: 10, end: 18, text: 'Eu não tenho voz de anjo nem discurso decorado' },
        { start: 19, end: 28, text: 'As vezes só encosto a testa no volante desligado' },
      ],
    })
    mocks.cast.mockReturnValue(null)
  })

  afterEach(() => {
    if (mocks.root && fs.existsSync(mocks.root)) fs.rmSync(mocks.root, { recursive: true, force: true })
  })

  function makeDeps(responder: (prompt: string) => string): PreviewChatRuntimeDeps {
    return {
      runtimeManager: { getStatus: () => ({ connected: true, authenticated: true, message: 'Conectado' }) as never },
      codexService: {
        runChatPrompt: async (prompt: string) => responder(prompt),
      },
    }
  }

  it('cria cena na agulha, aplica trava não-vocal, refaz prompt, move, divide, apaga e respeita cenas travadas', async () => {
    let p = await createPreview({ projectId: 'src-1', trackId: 'trk-1', mode: 'manual', importLive: false })
    const refStage = path.join(mocks.root, 'stage.png')
    const refSinger = path.join(mocks.root, 'singer.png')
    fs.writeFileSync(refStage, 'png')
    fs.writeFileSync(refSinger, 'png')
    p = importPreviewReference(p.id, p.revision, refStage, 'stage')
    p = importPreviewReference(p.id, p.revision, refSinger, 'singer')
    const stageRefId = p.references.find((r) => r.role === 'stage')!.id
    const singerRefId = p.references.find((r) => r.role === 'singer')!.id

    // 1) Criar cena de plateia na agulha (15.5s): mesmo se a IA tentar anexar ref do cantor, o executor bloqueia!
    let lastPrompt = ''
    const turn1 = await sendPreviewChat(
      {
        previewId: p.id,
        revision: p.revision,
        text: 'cria uma cena de plateia aqui na agulha',
        provider: 'codex',
        playheadSec: 15.5,
        selectedSceneId: null,
      },
      makeDeps((prompt) => {
        lastPrompt = prompt
        return JSON.stringify({
          reply: 'Criei uma cena de plateia de 15.50s a 18.50s.',
          actions: [
            {
              kind: 'add_scene',
              track: 'audience',
              title: 'Plateia emocionada',
              start: 15.5,
              end: 18.5,
              imagePrompt: 'Warm concert crowd raising hands facing the stage.',
              referenceIds: [singerRefId, stageRefId],
              requestGenerate: true,
            },
          ],
        })
      }),
    )

    expect(lastPrompt).toContain('15.50s')
    expect(turn1.appliedCount).toBe(1)
    expect(turn1.project.scenes).toHaveLength(1)
    const created = turn1.project.scenes[0]!
    expect(created.track).toBe('audience')
    expect(created.start).toBe(15.5)
    expect(created.end).toBe(18.5)
    expect(created.imagePrompt).toContain('STRICT NON-VOCAL SHOT')
    expect(created.referenceIds).toEqual([stageRefId])
    expect(created.referenceIds).not.toContain(singerRefId)
    expect(turn1.snapshot.messages).toHaveLength(2)
    expect(turn1.snapshot.messages[1]!.recommendedGenerateSceneIds).toEqual([created.id])

    // 2) Mover e depois refazer prompt usando alias "selected" + dividir em 2
    const turn2 = await sendPreviewChat(
      {
        previewId: p.id,
        revision: turn1.project.revision,
        text: 'move 2 segundos pra frente, refaz o prompt e divide no meio',
        provider: 'codex',
        playheadSec: 17.5,
        selectedSceneId: created.id,
      },
      makeDeps(() =>
        JSON.stringify({
          reply: 'Reposicionei, atualizei o prompt e dividi a cena.',
          actions: [
            { kind: 'move_scene', sceneId: 'selected', shiftSec: 2 },
            {
              kind: 'update_scene',
              sceneId: 'selected',
              title: 'Close da plateia',
              imagePrompt: 'Intimate 85mm close-up of emotional concert audience facing stage.',
              requestGenerate: true,
            },
            { kind: 'split_scene', sceneId: 'selected', atSec: 19.0, secondTitle: 'Plateia parte 2' },
          ],
        }),
      ),
    )

    expect(turn2.appliedCount).toBe(3)
    expect(turn2.project.scenes).toHaveLength(2)
    const [part1, part2] = [...turn2.project.scenes].sort((a, b) => a.start - b.start)
    expect(part1!.start).toBe(17.5)
    expect(part1!.end).toBe(19.0)
    expect(part1!.title).toBe('Close da plateia')
    expect(part1!.inputRevision).toBe(2)
    expect(part2!.start).toBe(19.0)
    expect(part2!.end).toBe(20.5)
    expect(part2!.title).toBe('Plateia parte 2')

    // 3) Cena travada nunca é apagada; cena destravada é apagada normalmente
    const lockedProject = await patchPreview(p.id, turn2.project.revision, {
      kind: 'updateScene',
      sceneId: part1!.id,
      scene: {
        track: part1!.track,
        title: part1!.title,
        start: part1!.start,
        end: part1!.end,
        imagePrompt: part1!.imagePrompt,
        videoPrompt: part1!.videoPrompt,
        engine: part1!.engine,
        layoutId: part1!.layoutId,
        cameraId: part1!.cameraId,
        referenceIds: part1!.referenceIds,
        motion: part1!.motion,
        locked: true,
      },
    })

    const turn3 = await sendPreviewChat(
      {
        previewId: p.id,
        revision: lockedProject.revision,
        text: 'apaga as duas cenas de plateia',
        provider: 'codex',
      },
      makeDeps(() =>
        JSON.stringify({
          reply: 'Tentei remover as duas cenas.',
          actions: [
            { kind: 'delete_scene', sceneId: part1!.id },
            { kind: 'delete_scene', sceneId: part2!.id },
          ],
        }),
      ),
    )

    expect(turn3.project.scenes.map((s) => s.id)).toEqual([part1!.id])
    expect(turn3.snapshot.messages.at(-1)!.actions?.map((a) => a.status)).toEqual(['skipped', 'applied'])

    // 4) Limpar conversa preserva timeline
    const cleared = clearPreviewChat(p.id, makeDeps(() => ''))
    expect(cleared.messages).toEqual([])
    expect(getPreviewChat(p.id, makeDeps(() => '')).messages).toEqual([])
  })

  it('cobre emendas LipSync→LipSync e converte LipSync sem canto usando a legenda sincronizada', async () => {
    let p = await createPreview({ projectId: 'src-1', trackId: 'trk-1', mode: 'manual', importLive: false })
    const layout = p.layouts[0]!
    const camId = layout.cameras[0]!.id
    // Cena 1: singer em 0..8s (SEM canto na legenda!)
    // Cena 2 & 3: singer consecutivos 10..18s e 18..26s (COM canto na legenda!)
    // Cena 4: audience presa no meio de 10..18s (13..15.5s)
    for (const scene of [
      { track: 'singer' as const, title: 'Cantor falso intro', start: 0, end: 8 },
      { track: 'singer' as const, title: 'Verso 1', start: 10, end: 18 },
      { track: 'singer' as const, title: 'Verso 2', start: 18, end: 26 },
      { track: 'audience' as const, title: 'Plateia no meio', start: 13, end: 15.5 },
    ]) {
      p = await patchPreview(p.id, p.revision, {
        kind: 'addScene',
        scene: {
          ...scene,
          imagePrompt: 'Frame',
          videoPrompt: 'Motion',
          engine: 'comfy',
          layoutId: layout.id,
          cameraId: camId,
          referenceIds: [],
          motion: [],
          locked: false,
        },
      })
    }

    const res = await sendPreviewChat(
      {
        previewId: p.id,
        revision: p.revision,
        text: 'tira cantor onde não tem canto e coloca a plateia na emenda entre os LipSyncs',
        provider: 'codex',
      },
      makeDeps(() =>
        JSON.stringify({
          reply: 'Converti o LipSync da intro sem canto para Banda e movi a Plateia para a troca em 18s.',
          actions: [
            { kind: 'clear_non_vocal_singer', replacementTrack: 'band' },
            { kind: 'bridge_lipsync_seams', repositionExistingMidClipOverlays: true },
          ],
        }),
      ),
    )

    // Intro 0..8s deixou de ser singer e virou band com trava não-vocal
    const intro = res.project.scenes.find((s) => s.start === 0 && s.end === 8)!
    expect(intro.track).toBe('band')
    expect(intro.engine).toBe('comfy')
    expect(intro.imagePrompt).toContain('STRICT NON-VOCAL SHOT')

    // Plateia que estava em 13..15.5s agora cruza a emenda de 18s entre Verso 1 e Verso 2!
    const aud = res.project.scenes.find((s) => s.track === 'audience')!
    expect(aud.start).toBeLessThan(18)
    expect(aud.end).toBeGreaterThan(18)
  })
})
