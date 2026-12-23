import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { getVoiceNotesDir } from '../audio/VoiceTranscriptionService'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  root: '',
  audio: '',
  duration: 36,
  source: vi.fn(),
  sourceUpdate: vi.fn(),
  track: vi.fn(),
  cast: vi.fn(),
  getBatch: vi.fn(),
  getScene: vi.fn(),
  saveComfy: vi.fn(),
}))

vi.mock('../../paths', () => ({ getUserDataPath: () => mocks.root }))
vi.mock('../../repositories/projectRepository', () => ({
  projectRepository: { get: mocks.source, update: mocks.sourceUpdate, list: () => [], create: () => ({ id: 'flow-proj' }) },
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
  flowVideoQueueService: { createBatch: vi.fn(), addScene: vi.fn(), startBatch: vi.fn(), approveSceneImage: vi.fn(), updateBatch: vi.fn() },
}))
vi.mock('../comfy', () => ({
  saveComfyConfig: mocks.saveComfy,
  comfyQueueService: { startBatch: vi.fn(), view: vi.fn(), pause: vi.fn(), resume: vi.fn(), cancel: vi.fn(), listViews: () => [] },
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

  it('expõe áudio/pastas reais ao provedor e executa ações de StageSheet (violino + câmera), legenda, letra e ComfyUI em um turno', async () => {
    const projectFolder = path.join(mocks.root, 'pasta-musica')
    fs.mkdirSync(projectFolder, { recursive: true })
    mocks.source.mockReturnValue({
      id: 'src-1',
      workspace: 'music',
      channelId: 'ch-1',
      channelName: 'Daniel',
      name: 'Sem Palavras',
      projectFolderPath: projectFolder,
      songLyrics: 'Verso oficial da música',
    })
    mocks.sourceUpdate.mockImplementation((_id: string, patch: { songLyrics?: string }) => ({ id: 'src-1', ...patch }))
    mocks.saveComfy.mockImplementation((patch: Record<string, unknown>) => ({
      workflowPreset: patch.workflowPreset ?? 'ltx-2.3-hq-a',
      lipsyncRunpodAutomatic: patch.lipsyncRunpodAutomatic ?? false,
    }))

    const p = await createPreview({ projectId: 'src-1', trackId: 'trk-1', mode: 'manual', importLive: false })
    let capturedPrompt = ''
    let capturedReadableDirs: string[] | undefined
    let capturedCwd: string | null | undefined

    const deps: PreviewChatRuntimeDeps = {
      runtimeManager: { getStatus: () => ({ connected: true, authenticated: true, message: 'Conectado' }) as never },
      codexService: {
        runChatPrompt: async (prompt, _signal, extraReadableDirs, override) => {
          capturedPrompt = prompt
          capturedReadableDirs = extraReadableDirs
          capturedCwd = override?.cwd
          return JSON.stringify({
            reply: 'Adicionei o violinista e a câmera de close do violino no StageSheet, inseri a cena de solo na faixa Banda, atualizei legenda, letra e configurei GPU automática no ComfyUI.',
            actions: [
              {
                kind: 'add_stage_entity',
                name: 'Violinista · Violino',
                entityKind: 'musician',
                x: 2.5,
                y: 1.2,
                createDetailCamera: true,
                detailCameraName: 'Close · Violino',
              },
              {
                kind: 'add_scene',
                track: 'band',
                title: 'Solo de Violino',
                start: 2.0,
                end: 8.5,
                cameraName: 'Close · Violino',
                imagePrompt: 'Cinematic 85mm close-up of a live concert violinist playing an acoustic violin under warm stage spotlight.',
                requestGenerate: true,
              },
              {
                kind: 'update_captions',
                mode: 'upsert',
                captions: [{ start: 30, end: 34, text: 'Final emocionante da canção' }],
              },
              {
                kind: 'update_project_settings',
                imageModel: 'Nano Banana 3',
              },
              {
                kind: 'update_song_lyrics',
                lyrics: 'Verso oficial revisado\nFinal emocionante da canção',
              },
              {
                kind: 'set_comfy_settings',
                workflowPreset: 'ltx-2.3-hq-b',
                lipsyncRunpodAutomatic: true,
              },
            ],
          })
        },
      },
    }

    const res = await sendPreviewChat(
      {
        previewId: p.id,
        revision: p.revision,
        text: 'tem cenas que precisa de um violino e não foi colocado, dá uma olhada na música e configura GPU automática',
        provider: 'codex',
        playheadSec: 4.0,
      },
      deps,
    )

    // 1) Provedor recebeu acesso real às pastas do Preview e do projeto musical + contexto completo do sistema
    expect(capturedCwd).toContain(p.id)
    expect(capturedReadableDirs).toEqual(expect.arrayContaining([expect.stringContaining(p.id), path.resolve(projectFolder)]))
    expect(capturedPrompt).toContain('Áudio master original em disco:')
    expect(capturedPrompt).toContain('Verso oficial da música')
    expect(capturedPrompt).toContain('add_stage_entity')
    expect(capturedPrompt).toContain('set_comfy_settings')

    // 2) StageSheet recebeu o Violinista + câmera Close · Violino, e a cena da Banda já usou essa câmera no mesmo turno!
    const activeLayout = res.project.layouts.find((l) => l.id === res.project.layoutId)!
    expect(activeLayout.entities.some((e) => e.name === 'Violinista · Violino' && e.kind === 'musician')).toBe(true)
    const violinCam = activeLayout.cameras.find((c) => c.name === 'Close · Violino')
    expect(violinCam).toBeDefined()
    const violinScene = res.project.scenes.find((s) => s.title === 'Solo de Violino')!
    expect(violinScene.track).toBe('band')
    expect(violinScene.engine).toBe('comfy')
    expect(violinScene.cameraId).toBe(violinCam!.id)
    expect(violinScene.imagePrompt).toContain('STRICT NON-VOCAL SHOT')

    // 3) Legenda, modelo Flow, letra oficial e ComfyUI atualizados
    expect(res.project.captions?.some((c) => c.text === 'Final emocionante da canção')).toBe(true)
    expect(res.project.imageModel).toBe('Nano Banana 3')
    expect(mocks.sourceUpdate).toHaveBeenCalledWith('src-1', { songLyrics: 'Verso oficial revisado\nFinal emocionante da canção' })
    expect(mocks.saveComfy).toHaveBeenCalledWith({ workflowPreset: 'ltx-2.3-hq-b', lipsyncRunpodAutomatic: true })
    expect(res.comfyConfigUpdated).toBe(true)
    expect(res.appliedCount).toBe(6)
  })

  it('mensagem de voz não aprova frames nem montagem; as outras edições seguem', async () => {
    const p = await createPreview({ projectId: 'src-1', trackId: 'trk-1', mode: 'manual', importLive: false })
    const res = await sendPreviewChat(
      {
        previewId: p.id,
        revision: p.revision,
        text: 'sim, aprova tudo',
        provider: 'codex',
        voiceAudio: { path: path.join(getVoiceNotesDir(), 'voice-1.wav'), durationSec: 2 },
      },
      makeDeps(() =>
        JSON.stringify({
          reply: 'Aprovei a montagem.',
          actions: [
            { kind: 'update_project_settings', name: 'Show de voz' },
            { kind: 'approve_displayed_frames' },
            { kind: 'approve_montage' },
            { kind: 'control_video_production', action: 'cancel' },
          ],
        }),
      ),
    )
    const answer = res.snapshot.messages.at(-1)!
    expect(answer.actions!.map((a) => a.status)).toEqual(['applied', 'skipped', 'skipped', 'skipped'])
    expect(answer.text).toContain('não aprovo nem cancelo por voz')
    expect(res.project.name).toBe('Show de voz')
    expect(res.snapshot.messages.at(-2)!.voiceAudio?.durationSec).toBe(2)
  })
})
