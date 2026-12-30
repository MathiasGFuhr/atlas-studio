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
  createBatch: vi.fn(),
  addScene: vi.fn(),
  startBatch: vi.fn(),
  register: vi.fn(),
  saveComfy: vi.fn(),
  memories: vi.fn(),
}))

vi.mock('../../paths', () => ({ getUserDataPath: () => mocks.root }))
vi.mock('../../repositories/projectRepository', () => ({
  projectRepository: { get: mocks.source, update: mocks.sourceUpdate, list: () => [], create: () => ({ id: 'flow-proj' }) },
}))
vi.mock('../../repositories/musicRepository', () => ({
  musicRepository: { get: mocks.track, list: () => [] },
}))
vi.mock('../../repositories/flowImagesRegistry', () => ({
  flowImagesRegistry: { registerImage: mocks.register },
}))
vi.mock('../../repositories/flowVideoRepository', () => ({
  flowVideoRepository: { getBatch: mocks.getBatch, getScene: mocks.getScene },
}))
vi.mock('../flow/video/FlowVideoQueueService', () => ({
  flowVideoQueueService: { createBatch: mocks.createBatch, addScene: mocks.addScene, startBatch: mocks.startBatch, approveSceneImage: vi.fn(), updateBatch: vi.fn() },
}))
vi.mock('../comfy', () => ({
  saveComfyConfig: mocks.saveComfy,
  comfyQueueService: { startBatch: vi.fn(), view: vi.fn(), pause: vi.fn(), resume: vi.fn(), cancel: vi.fn(), listViews: () => [] },
}))
vi.mock('../liveDirector/LiveDirectorService', () => ({ readArtistCastForChannel: mocks.cast, readNeuralMemoriesForShow: mocks.memories }))
vi.mock('../media/localImageUrl', () => ({ toAtlasMediaUrl: (f: string) => f }))
vi.mock('../editor/editorMedia', () => ({ buildWaveform: vi.fn() }))
vi.mock('../audio/audioProbe', () => ({ probeAudioDuration: async () => mocks.duration }))
vi.mock('../flow/FlowMusicPlanService', () => ({ getFlowMusicSnapshot: () => ({ plan: null }), analyzeFlowMusic: vi.fn() }))

import { createPreview, importPreviewReference, patchPreview } from './AtlasPreviewService'
import { clearPreviewChat, executePreviewAiActions, getPreviewChat, sendPreviewChat, type PreviewChatRuntimeDeps } from './AtlasPreviewChatService'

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
    mocks.memories.mockResolvedValue({ block: '', count: 0, fixedRules: [] })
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

  it('pedidos simultâneos em cenas diferentes se somam, sem um apagar o outro', async () => {
    let p = await createPreview({ projectId: 'src-1', trackId: 'trk-1', mode: 'manual', importLive: false })
    const layout = p.layouts[0]!
    for (const [i, title] of ['Um', 'Dois', 'Três'].entries()) {
      p = await patchPreview(p.id, p.revision, { kind: 'addScene', scene: { track: 'broll', title, start: i * 4, end: i * 4 + 4, imagePrompt: 'antes', videoPrompt: '', engine: 'flow', layoutId: layout.id, cameraId: layout.cameras[0]!.id, referenceIds: [], motion: [], locked: false } })
    }
    const scenes = p.scenes.filter((s) => ['Um', 'Dois', 'Três'].includes(s.title))
    const waiting: Array<() => void> = []
    const send = (id: string, title: string) => sendPreviewChat(
      { previewId: p.id, revision: p.revision, text: `muda ${title}`, provider: 'codex', selectedSceneId: id },
      {
        ...makeDeps(() => ''),
        codexService: {
          runChatPrompt: () => new Promise<string>((resolve) => waiting.push(() => resolve(JSON.stringify({ reply: `Mudei ${title}`, actions: [{ kind: 'update_scene', sceneId: id, imagePrompt: `Empty venue, version ${title}` }] })))),
        },
      },
    )
    const jobs = scenes.map((s) => send(s.id, s.title))
    await vi.waitFor(() => expect(waiting).toHaveLength(3), { timeout: 15_000 })
    // A última a responder é a primeira pedida.
    for (const answer of waiting.reverse()) answer()
    await Promise.all(jobs)
    // Uma tela com a revisão anterior ainda pode pedir mudança numa cena que existe.
    const late = send(scenes[0]!.id, 'Um')
    await vi.waitFor(() => expect(waiting).toHaveLength(4), { timeout: 15_000 })
    waiting[3]!()
    const done = await late
    for (const s of scenes) expect(done.project.scenes.find((x) => x.id === s.id)!.imagePrompt).toContain(`version ${s.title}`)
    const messages = getPreviewChat(p.id).messages
    expect(messages).toHaveLength(8)
    messages.forEach((m, i) => expect(m.role).toBe(i % 2 ? 'assistant' : 'user'))
    for (let i = 0; i < 8; i += 2) expect(messages[i + 1]!.text).toBe(messages[i]!.text.replace('muda', 'Mudei'))
    await expect(send('nao-existe', 'X')).rejects.toThrow(/cena deste pedido não existe mais/)
  })

  it('cena refeita pela conversa usa o figurino do clipe, não a foto oficial', async () => {
    let p = await createPreview({ projectId: 'src-1', trackId: 'trk-1', mode: 'manual', importLive: false })
    for (const [name, role] of [['oficial', 'singer'], ['look', 'singer'], ['palco', 'stage']] as const) {
      const file = path.join(mocks.root, `${name}.png`)
      fs.writeFileSync(file, name)
      p = importPreviewReference(p.id, p.revision, file, role)
    }
    const [official, look, stage] = p.references.map((r) => r.id)
    p.scenes = [{ track: 'singer', title: 'Verso', start: 10, end: 18, imagePrompt: 'antes', videoPrompt: '', engine: 'comfy', layoutId: p.layoutId, cameraId: p.layouts[0]!.cameras[0]!.id, referenceIds: [look!, stage!], motion: [], locked: false, id: 'cena', inputRevision: 1, images: [], chosenImageId: null }]
    p.automation = { config: {}, status: 'review', phase: 'frames', sceneReferences: {}, references: [{ key: 'singer', title: 'Look', role: 'singer', prompt: '', dependencies: [], sourceIds: [official!], status: 'ready', referenceId: look! }] } as never
    const res = executePreviewAiActions({ project: p, selectedSceneId: 'cena', actions: [{ kind: 'update_scene', sceneId: 'cena', imagePrompt: 'depois', referenceIds: [official!, stage!] }], helpers: { stage: () => p.layouts[0]!, validateScene: () => undefined } as never })
    expect(res.applied[0]!.status).toBe('applied')
    expect(p.scenes[0]!.referenceIds).toEqual([look, stage])
  })

  it('na dupla, mudar o cantor pela conversa muda quem canta na cena e a foto dele', async () => {
    mocks.cast.mockImplementation((id: string) => ({ channelId: id, stageName: id === 'ch-2' ? 'Livia' : 'Daniel', characterSheetPath: null, bandSheetPath: null, bandMembers: [], musicalStyleNotes: '' }))
    let p = await createPreview({ projectId: 'src-1', trackId: 'trk-1', mode: 'manual', importLive: false, secondaryChannelId: 'ch-2' })
    const layout = p.layouts.find((l) => l.id === p.layoutId)!
    p = await patchPreview(p.id, p.revision, { kind: 'addScene', scene: { track: 'singer', title: 'Verso', start: 10, end: 18, imagePrompt: 'Close-up of Daniel', videoPrompt: '', engine: 'comfy', layoutId: layout.id, cameraId: layout.cameras[0]!.id, referenceIds: [], motion: [], locked: false, voice: 'primary' } })
    const id = p.scenes[0]!.id
    const send = async (action: object) => {
      const out = await sendPreviewChat({ previewId: p.id, revision: p.revision, text: 'muda', provider: 'codex', selectedSceneId: id }, makeDeps(() => JSON.stringify({ reply: 'ok', actions: [action] })))
      p = out.project
      return p.scenes.find((s) => s.id === id)!.voice
    }
    expect(await send({ kind: 'update_scene', sceneId: id, imagePrompt: 'Close-up of Daniel, warmer light' })).toBe('primary')
    expect(await send({ kind: 'update_scene', sceneId: id, imagePrompt: 'Close-up of Livia at her microphone' })).toBe('secondary')
    expect(await send({ kind: 'update_scene', sceneId: id, imagePrompt: 'Two-shot at the microphones', voice: 'both' })).toBe('both')
    expect(await send({ kind: 'bulk_update_scenes', sceneIds: [id], voice: 'primary' })).toBe('primary')
  })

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

  it('a IA só mexe nas câmeras com permissão, nunca na travada, e dá para voltar como estava', async () => {
    let p = await createPreview({ projectId: 'src-1', trackId: 'trk-1', mode: 'manual', importLive: false })
    const layout = structuredClone(p.layouts.find((l) => l.id === p.layoutId)!)
    layout.cameras[1].locked = true
    p = await patchPreview(p.id, p.revision, { kind: 'layout', layout, applyToUnlocked: true })
    p = await patchPreview(p.id, p.revision, { kind: 'addScene', scene: { title: 'A', track: 'broll', start: 0, end: 3, imagePrompt: 'x', videoPrompt: '', engine: 'flow', layoutId: p.layoutId, cameraId: layout.cameras[0].id, referenceIds: [], motion: [], locked: false } })
    const before = p.layoutId, cameras = p.layouts.find((l) => l.id === before)!.cameras
    const actions = [
      { kind: 'update_camera' as const, cameraId: cameras[0].id, position: { x: 3, y: -4, z: 1.6 } },
      { kind: 'update_camera' as const, cameraId: cameras[1].id, position: { x: 0, y: -4, z: 1.6 }, locked: false },
      { kind: 'delete_camera' as const, cameraId: cameras[2].id },
    ]
    const act = (project: typeof p) => executePreviewAiActions({ project, actions, selectedSceneId: null, helpers: { validateScene: () => undefined, makeScene: () => { throw new Error('não usado') }, stage: (id) => project.layouts.find((l) => l.id === id)! } })
    const denied = act(structuredClone(p))
    expect(denied.changed).toBe(false)
    expect(denied.applied.map((a) => a.status)).toEqual(['skipped', 'skipped', 'skipped'])
    expect(denied.applied[0].summary).toContain('A IA pode mexer nas câmeras')

    const revision = p.revision
    p = await patchPreview(p.id, p.revision, { kind: 'aiCameras', allowed: true })
    expect(p).toMatchObject({ aiCameras: true, revision })
    const done = structuredClone(p), result = act(done)
    expect(result.applied.map((a) => a.status)).toEqual(['applied', 'skipped', 'applied'])
    const now = done.layouts.find((l) => l.id === done.layoutId)!.cameras
    expect(now[0].position).toEqual({ x: 3, y: -4, z: 1.6 })
    expect(now[1]).toEqual(cameras[1])
    expect(now).toHaveLength(cameras.length - 1)

    const moved = structuredClone(p.layouts.find((l) => l.id === p.layoutId)!)
    moved.cameras[0].position.x = 3
    p = await patchPreview(p.id, p.revision, { kind: 'layout', layout: moved, applyToUnlocked: true })
    expect(p.scenes[0].layoutId).toBe(p.layoutId)
    p = await patchPreview(p.id, p.revision, { kind: 'restoreStage', layoutId: before })
    expect(p.layoutId).toBe(before)
    expect(p.scenes[0].layoutId).toBe(before)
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

    let p = await createPreview({ projectId: 'src-1', trackId: 'trk-1', mode: 'manual', importLive: false })
    p = await patchPreview(p.id, p.revision, { kind: 'aiCameras', allowed: true })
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

  it('pedido sem citar a cena vale para a cena clicada, mesmo com títulos repetidos', async () => {
    let p = await createPreview({ projectId: 'src-1', trackId: 'trk-1', mode: 'manual', importLive: false })
    const base = {
      track: 'broll' as const, title: 'Estrada', videoPrompt: '', engine: 'flow' as const,
      layoutId: p.layoutId, cameraId: p.layouts[0]!.cameras[0]!.id, referenceIds: [], motion: [], locked: false,
    }
    p = await patchPreview(p.id, p.revision, { kind: 'addScene', scene: { ...base, start: 1, end: 4, imagePrompt: 'First road.' } })
    p = await patchPreview(p.id, p.revision, { kind: 'addScene', scene: { ...base, start: 6, end: 9, imagePrompt: 'Second road with a guitar.' } })
    const [first, second] = [...p.scenes].sort((a, b) => a.start - b.start)

    let prompt = ''
    const send = (text: string, selectedSceneId: string | null, revision: number) =>
      sendPreviewChat({ previewId: p.id, revision, text, provider: 'codex', selectedSceneId }, makeDeps((value) => {
        prompt = value
        return JSON.stringify({
          reply: 'Tirei o violão.',
          actions: selectedSceneId
            ? [{ kind: 'update_scene', sceneId: 'Estrada', imagePrompt: 'Second road, empty.', requestGenerate: true }]
            : [],
        })
      }))

    const res = await send('não gostei, tira o violão', second!.id, p.revision)
    expect(prompt).toContain('CENA EM FOCO')
    expect(prompt.slice(prompt.indexOf('CENA EM FOCO'))).toContain(second!.id)
    expect(prompt.slice(prompt.indexOf('CENA EM FOCO'))).toContain('Second road with a guitar.')
    expect(res.project.scenes.find((s) => s.id === second!.id)!.imagePrompt).toContain('Second road, empty.')
    expect(res.project.scenes.find((s) => s.id === first!.id)!.imagePrompt).toBe(first!.imagePrompt)
    expect(res.snapshot.messages.at(-2)!.scene).toMatchObject({ id: second!.id, title: 'Estrada', start: 6, end: 9 })

    // Sem cena clicada, a conversa volta a ser sobre a música inteira e o histórico diz de qual cena se falava.
    const next = await send('como está a música?', null, res.project.revision)
    expect(prompt).not.toContain('CENA EM FOCO')
    expect(prompt).toContain(`[sobre a cena id="${second!.id}"`)
    expect(next.snapshot.messages.at(-2)!.scene).toBeUndefined()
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

describe('Atlas Preview Chat IA — precisão e respostas que não mentem', () => {
  let p: Awaited<ReturnType<typeof createPreview>>
  let prompt = ''
  beforeEach(async () => {
    vi.resetAllMocks()
    mocks.root = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-preview-chat-'))
    mocks.audio = path.join(mocks.root, 'master.wav')
    fs.writeFileSync(mocks.audio, 'fake-audio')
    mocks.source.mockReturnValue({ id: 'src-1', workspace: 'music', channelId: 'ch-1', channelName: 'Daniel', name: 'Sem Palavras' })
    mocks.track.mockReturnValue({ id: 'trk-1', projectId: 'src-1', name: 'Sem Palavras', originalPath: mocks.audio, captions: [] })
    mocks.cast.mockReturnValue(null)
    mocks.memories.mockResolvedValue({ block: '', count: 0, fixedRules: [] })
    p = await createPreview({ projectId: 'src-1', trackId: 'trk-1', mode: 'manual', importLive: false })
  })
  afterEach(() => fs.rmSync(mocks.root, { recursive: true, force: true }))

  async function add(start: number, end: number, extra: Record<string, unknown> = {}) {
    p = await patchPreview(p.id, p.revision, {
      kind: 'addScene',
      scene: {
        track: 'broll', title: `Cena ${start}`, start, end, imagePrompt: 'Road.', videoPrompt: '', engine: 'flow',
        layoutId: p.layoutId, cameraId: p.layouts[0]!.cameras[0]!.id, referenceIds: [], motion: [], locked: false, ...extra,
      },
    })
    return p.scenes.at(-1)!.id
  }
  async function send(actions: unknown[] | string) {
    const res = await sendPreviewChat({ previewId: p.id, revision: p.revision, text: 'mude', provider: 'codex' }, {
      runtimeManager: { getStatus: () => ({ connected: true, authenticated: true, message: '' }) as never },
      codexService: {
        runChatPrompt: async (value: string) => {
          prompt = value
          return typeof actions === 'string' ? actions : JSON.stringify({ reply: 'Feito.', actions })
        },
      },
    })
    p = res.project
    return res.snapshot.messages.at(-1)!
  }
  const scene = (id: string) => p.scenes.find((s) => s.id === id)!

  it('pedir outro ângulo muda a câmera da cena, e não só o texto', async () => {
    const extra = { track: 'singer', engine: 'comfy', imagePrompt: 'Close-up at the microphone.' }
    const a = await add(0, 4, { ...extra, angle: 'left' }), b = await add(4, 8, extra), c = await add(8, 12, { ...extra, angle: 'long' })
    const before = scene(b).inputRevision
    const answer = await send([{ kind: 'update_scene', sceneId: b, angle: 'low', imagePrompt: 'Mid-phrase, chin lifted.' }])
    expect(prompt).toContain('quem decide de onde a câmera filma é o campo "angle"')
    expect(prompt).toContain('ângulo=left')
    expect([answer.actions![0]!.status, scene(b).angle, scene(b).inputRevision]).toEqual(['applied', 'low', before + 1])
    // Só o ângulo, com o mesmo texto, também é imagem nova.
    await send([{ kind: 'update_scene', sceneId: b, angle: 'medium' }])
    expect([scene(b).angle, scene(b).inputRevision]).toEqual(['medium', before + 2])
    // Texto novo sem ângulo mantém o escolhido; detalhe de instrumento não serve ao cantor.
    await send([{ kind: 'update_scene', sceneId: b, angle: 'detail', imagePrompt: 'Eyes closed on the long note.' }])
    expect(scene(b).angle).toBe('medium')
    // Meio da plateia e beira do palco só existem em show com público.
    await send([{ kind: 'update_scene', sceneId: b, angle: 'crowd', imagePrompt: 'Eyes on the front row.' }])
    expect(prompt).toContain('"crowd" = do meio da plateia (só show ou DVD com plateia)'); expect(scene(b).angle).toBe('medium')
    await send([{ kind: 'update_scene', sceneId: b, angle: 'high' }]); expect(scene(b).angle).toBe('high')
    await send([{ kind: 'bulk_update_scenes', filterTrack: 'singer', angle: 'vary' }])
    const varied = [a, b, c].map((id) => scene(id).angle)
    expect(new Set(varied).size).toBe(3)
    expect(varied[0]).not.toBe('left')
    // Câmera do mapa pedida pelo nome manda.
    await send([{ kind: 'update_scene', sceneId: b, cameraName: 'CAM 02 · Esquerda' }])
    expect(scene(b).angle).toBeUndefined()
    await send([{ kind: 'add_scene', track: 'singer', title: 'Fim', start: 12, end: 15, imagePrompt: 'Last line.' }])
    expect(p.scenes.at(-1)!.angle).toBeTruthy()
    expect(p.scenes.at(-1)!.angle).not.toBe(scene(c).angle)
  })

  it('mudar só o texto não mexe nos milésimos do corte nem cria falsa sobreposição', async () => {
    const a = await add(1, 4.6666)
    const b = await add(4.6666, 8.3333)
    await add(8.3333, 12)
    const answer = await send([{ kind: 'update_scene', sceneId: b, imagePrompt: 'Empty road.' }])
    expect(answer.actions![0]!.status).toBe('applied')
    expect(scene(b)).toMatchObject({ start: 4.6666, end: 8.3333 })
    await send([{ kind: 'delete_scene', sceneId: b }, { kind: 'add_scene', track: 'broll', title: 'Nova', start: 4.67, end: 8.33, imagePrompt: 'Sky.' }])
    expect(p.scenes.at(-1)).toMatchObject({ start: scene(a).end, end: 8.3333 })
  })

  it('os movimentos acompanham a nova duração e o corte da cena', async () => {
    const id = await add(0, 8, { motion: [{ start: 0, end: 4, camera: 'dolly', action: 'a' }, { start: 4, end: 8, camera: 'pan', action: 'b' }] })
    await send([{ kind: 'update_scene', sceneId: id, end: 4 }])
    expect(scene(id).motion.map((m) => [m.start, m.end])).toEqual([[0, 2], [2, 4]])
    await send([{ kind: 'split_scene', sceneId: id, atSec: 3 }])
    expect(scene(id).motion.map((m) => [m.start, m.end])).toEqual([[0, 2], [2, 3]])
    expect(p.scenes.at(-1)!.motion.map((m) => [m.start, m.end, m.camera])).toEqual([[0, 1, 'pan']])
  })

  it('movimentos no tempo da música, fora de ordem ou longos demais não recusam a correção pedida', async () => {
    const id = await add(29.5777, 33.6041, { track: 'singer', engine: 'comfy', motion: [{ start: 0, end: 33.6041 - 29.5777, camera: 'dolly', action: 'a' }] })
    const onlyText = await send([{ kind: 'update_scene', sceneId: id, imagePrompt: 'Singer at center stage.', requestGenerate: true }])
    expect(onlyText.actions![0]!.status).toBe('applied')
    expect(onlyText.recommendedGenerateSceneIds).toEqual([id])
    const answer = await send([{ kind: 'update_scene', sceneId: id, start: 29.58, end: 33.6, imagePrompt: 'Singer on stage, band behind.', requestGenerate: true,
      motion: [{ start: 31.5, end: 33.6, camera: 'hold', action: 'b' }, { start: 29.58, end: 31.8, camera: 'dolly', action: 'a' }] }])
    expect(answer.actions![0]!.status).toBe('applied')
    expect(answer.recommendedGenerateSceneIds).toEqual([id])
    expect(scene(id).motion.map((m) => m.camera)).toEqual(['dolly', 'hold'])
    expect(scene(id).motion.at(-1)!.end).toBeLessThanOrEqual(scene(id).end - scene(id).start + 0.001)
  })

  it('não anuncia mudança que não houve, nem derruba a revisão por nome', async () => {
    const id = await add(0, 4)
    const revision = p.revision
    expect((await send([{ kind: 'update_scene', sceneId: id, title: 'Cena 0' }])).actions![0]!.status).toBe('skipped')
    await send([{ kind: 'update_project_settings', name: 'Outro nome' }])
    expect(p).toMatchObject({ name: 'Outro nome', revision })
  })

  it('aceita campos nulos e mostra os pedidos inválidos e as respostas cortadas', async () => {
    const id = await add(0, 4)
    const answer = await send([
      { kind: 'update_scene', sceneId: id, title: 'Céu', start: null, cameraId: null, motion: null },
      { kind: 'move_scene' },
    ])
    expect(scene(id).title).toBe('Céu')
    expect(answer.actions!.map((a) => [a.kind, a.status])).toEqual([['move_scene', 'skipped'], ['update_scene', 'applied']])
    const revision = p.revision
    const broken = await send('{"reply":"Apaguei tudo","actions":[{"kind":"delete_sc')
    expect(broken.text).toContain('nada foi alterado')
    expect(p.revision).toBe(revision)
  })

  it('com vídeos em produção a resposta é guardada, mas a montagem não muda', async () => {
    const id = await add(0, 4)
    const dir = path.join(mocks.root, 'atlas-preview', p.id, 'video-production')
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify({ previewId: p.id, revision: p.revision, status: 'running', scenes: [], batch: { engine: 'comfy', token: 't', id: 'lote', sceneIds: [] } }))
    const answer = await send([{ kind: 'delete_scene', sceneId: id }])
    expect(answer.actions![0]).toMatchObject({ status: 'skipped', error: expect.stringContaining('em produção') })
    expect(p.scenes).toHaveLength(1)
    expect(getPreviewChat(p.id).messages.at(-1)!.text).toContain('nada foi alterado')
    await expect(patchPreview(p.id, p.revision, { kind: 'deleteScene', sceneId: id })).rejects.toThrow(/em produção/)
  })

  it('leva as regras do Atlas Neural do cantor e do projeto à IA e diz quantas usou', async () => {
    mocks.memories.mockResolvedValue({ block: '- [cantor] Sempre pedestal fixo', count: 1, fixedRules: [] })
    const answer = await send([])
    expect(mocks.memories).toHaveBeenCalledWith('src-1', 'ch-1', {}, null)
    expect(prompt).toContain('Sempre pedestal fixo')
    expect(prompt).toContain('não autorizam geração')
    expect(answer.usedMemories).toBe(1)
  })
})

describe('Atlas Preview Chat IA — a imagem da cena pedida é criada sozinha', () => {
  let p: Awaited<ReturnType<typeof createPreview>>
  let remote: Array<{ id: string; status: string; jobs: unknown[]; assets: unknown[] }>
  beforeEach(async () => {
    vi.resetAllMocks()
    mocks.root = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-preview-chat-'))
    mocks.audio = path.join(mocks.root, 'master.wav')
    fs.writeFileSync(mocks.audio, 'fake-audio')
    mocks.source.mockReturnValue({ id: 'src-1', workspace: 'music', channelId: 'ch-1', channelName: 'Daniel', name: 'Sem Palavras' })
    mocks.track.mockReturnValue({ id: 'trk-1', projectId: 'src-1', name: 'Sem Palavras', originalPath: mocks.audio, captions: [] })
    mocks.cast.mockReturnValue(null)
    mocks.memories.mockResolvedValue({ block: '', count: 0, fixedRules: [] })
    remote = []
    const batch = () => ({ id: 'batch', projectId: 'flow-proj', scenes: remote })
    mocks.createBatch.mockImplementation(batch)
    mocks.getBatch.mockImplementation(batch)
    mocks.getScene.mockImplementation((id: string) => remote.find((s) => s.id === id) ?? null)
    mocks.register.mockImplementation(({ localPath }: { localPath: string }) => ({ id: localPath }))
    mocks.addScene.mockImplementation(() => {
      remote.push({ id: `flow-${remote.length}`, status: 'draft', jobs: [], assets: [] })
      return batch()
    })
    mocks.startBatch.mockImplementation(async (_id: string, opts: { onlySceneIds: string[] }) => {
      for (const s of remote) if (opts.onlySceneIds.includes(s.id)) s.status = 'queued'
      return batch()
    })
    p = await createPreview({ projectId: 'src-1', trackId: 'trk-1', mode: 'manual', importLive: false })
    for (const start of [0, 4]) {
      p = await patchPreview(p.id, p.revision, {
        kind: 'addScene',
        scene: { track: 'broll', title: `Cena ${start}`, start, end: start + 4, imagePrompt: 'Road.', videoPrompt: '', engine: 'flow', layoutId: p.layoutId, cameraId: p.layouts[0]!.cameras[0]!.id, referenceIds: [], motion: [], locked: false },
      })
    }
  })
  afterEach(() => fs.rmSync(mocks.root, { recursive: true, force: true }))

  const ask = (selectedSceneId: string | null, actions: unknown[]) =>
    sendPreviewChat({ previewId: p.id, revision: p.revision, text: 'mais escuro', provider: 'codex', selectedSceneId }, {
      runtimeManager: { getStatus: () => ({ connected: true, authenticated: true, message: '' }) as never },
      codexService: { runChatPrompt: async () => JSON.stringify({ reply: 'Feito.', actions }) },
    })
  const change = (sceneId: string, extra = {}) => ({ kind: 'update_scene', sceneId, imagePrompt: 'Dark road at night.', requestGenerate: true, ...extra })
  const status = (res: Awaited<ReturnType<typeof ask>>, id: string) => res.project.scenes.find((s) => s.id === id)!.generation?.status

  it('a mudança pedida na cena já envia a imagem, sem botão', async () => {
    const id = p.scenes[0]!.id
    const res = await ask(id, [change(id)])
    expect(mocks.addScene).toHaveBeenCalledTimes(1)
    expect(mocks.addScene.mock.calls[0]![1].imagePrompt).toContain('Dark road at night.')
    expect(mocks.startBatch).toHaveBeenCalledTimes(1)
    expect(status(res, id)).toBe('queued')
    const answer = res.snapshot.messages.at(-1)!
    expect(answer.recommendedGenerateSceneIds).toBeUndefined()
    expect(answer.actions!.at(-1)).toMatchObject({ status: 'applied', sceneId: id, summary: expect.stringContaining('Criando a nova imagem') })
  })

  it('só a cena pedida é criada; outra cena que a IA mudou junto continua no botão', async () => {
    const [a, b] = p.scenes.map((s) => s.id) as [string, string]
    const res = await ask(a, [change(a), change(b)])
    expect(mocks.addScene).toHaveBeenCalledTimes(1)
    expect(status(res, b)).toBeUndefined()
    expect(res.snapshot.messages.at(-1)!.recommendedGenerateSceneIds).toEqual([b])
  })

  it('pergunta, pedido do clipe inteiro e mudança sem imagem não criam nada', async () => {
    const id = p.scenes[0]!.id
    await ask(id, [])
    p = (await ask(id, [{ kind: 'update_scene', sceneId: id, title: 'Outro nome' }])).project
    const whole = await ask(null, [change(id)])
    expect(mocks.addScene).not.toHaveBeenCalled()
    expect(whole.snapshot.messages.at(-1)!.recommendedGenerateSceneIds).toEqual([id])
  })

  /** Cada item é uma resposta da IA, na ordem; devolve também os textos que ela recebeu. */
  const talk = async (text: string, answers: unknown[]) => {
    const prompts: string[] = []
    const id = p.scenes[0]!.id
    const res = await sendPreviewChat({ previewId: p.id, revision: p.revision, text, provider: 'codex', selectedSceneId: id }, {
      runtimeManager: { getStatus: () => ({ connected: true, authenticated: true, message: '' }) as never },
      codexService: { runChatPrompt: async (prompt: string) => {
        prompts.push(prompt)
        const answer = answers[prompts.length - 1]
        if (answer instanceof Error) throw answer
        return typeof answer === 'string' ? answer : JSON.stringify(answer)
      } },
    })
    return { res, prompts, id, scene: res.project.scenes.find((s) => s.id === id)!, answer: res.snapshot.messages.at(-1)! }
  }

  it.each([
    ['só explicou o problema', { reply: 'Identifiquei a passarela na imagem e nas referências do palco.', actions: [] }],
    ['respondeu em texto corrido', 'Identifiquei a passarela na imagem e nas referências do palco.'],
    ['só mexeu na referência do palco', { reply: 'Corrigi o palco.', actions: [{ kind: 'update_reference_prompt', key: 'stage', adjustment: 'no catwalk' }] }],
    ['devolveu o mesmo texto', { reply: 'Ajustei.', actions: [{ kind: 'update_scene', sceneId: 'selected', imagePrompt: 'Road.' }] }],
    ['montou a mudança errada', { reply: 'Ajustei.', actions: [{ kind: 'update_scene', sceneId: 'selected', imagePrompt: 42 }] }],
  ])('a IA %s: o Atlas pede de novo sozinho e a cena muda', async (_caso, first) => {
    const { prompts, id, scene, answer, res } = await talk('tira a passarela do meio', [first, { reply: 'Tirei a passarela.', actions: [change('selected')] }])
    expect(prompts).toHaveLength(2)
    expect(prompts[1]).toContain('tira a passarela do meio')
    expect(prompts[1]).toContain('A CENA EM FOCO NÃO MUDOU')
    expect(prompts[1]).toContain(id)
    expect(scene.imagePrompt).toContain('Dark road at night.')
    expect(status(res, id)).toBe('queued')
    expect(answer.text).toBe('Tirei a passarela.')
    expect(answer.actions!.some((a) => a.kind === 'update_scene' && a.status === 'skipped')).toBe(false)
  })

  it('não insiste quando a cena mudou, quando era pergunta ou quando o pedido era sobre outra coisa', async () => {
    const [a, b] = p.scenes.map((s) => s.id) as [string, string]
    expect((await talk('por que está tão claro?', [{ reply: 'É a luz do dia.', actions: [] }])).prompts).toHaveLength(1)
    expect((await talk('muda a outra', [{ reply: 'Ok.', actions: [{ kind: 'update_scene', sceneId: b, title: 'Outra' }] }])).prompts).toHaveLength(1)
    expect((await talk('mais escuro', [{ reply: 'Ok.', actions: [change(a)] }])).prompts).toHaveLength(1)
  })

  it.each(['gere de novo essa cena', 'Refaz', 'gera outra imagem, por favor'])('"%s" cria outra imagem mesmo que a IA não monte nada', async (text) => {
    const { prompts, id, res, scene } = await talk(text, [{ reply: 'O texto já está bom.', actions: [] }])
    expect(prompts).toHaveLength(1)
    expect(status(res, id)).toBe('queued')
    expect(scene.imagePrompt).toBe('Road.')
  })

  it('"gere de novo sem a passarela" tem mudança pedida e volta para a IA', async () => {
    const { prompts, scene } = await talk('gere de novo sem a passarela', [{ reply: 'Vi.', actions: [] }, { reply: 'Tirei.', actions: [change('selected')] }])
    expect(prompts).toHaveLength(2)
    expect(scene.imagePrompt).toContain('Dark road')
  })

  it('com os vídeos em produção não gasta outra chamada e diz o motivo', async () => {
    const dir = path.join(mocks.root, 'atlas-preview', p.id, 'video-production')
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify({ status: 'running', scenes: [] }))
    expect((await talk('tira a passarela', [{ reply: 'Vi.', actions: [] }])).prompts).toHaveLength(1)
    const redo = await talk('gere de novo essa cena', [{ reply: 'Ok.', actions: [] }])
    expect(redo.answer.actions!.at(-1)).toMatchObject({ status: 'skipped', error: expect.stringContaining('em produção') })
  })

  it('insiste uma vez só; se a segunda falhar ou não mudar nada, a primeira resposta vale', async () => {
    const first = { reply: 'Vi o problema.', actions: [] }
    const again = await talk('tira a passarela', [first, { reply: 'É só uma explicação.', actions: [] }])
    expect(again.prompts).toHaveLength(2)
    expect(again.answer.text).toBe('Vi o problema.')
    const broken = await talk('tira a passarela', [first, new Error('sem internet')])
    expect(broken.answer.text).toBe('Vi o problema.')
    expect(mocks.addScene).not.toHaveBeenCalled()
  })

  it('se o envio falhar, o texto novo fica salvo, o motivo aparece e o botão volta', async () => {
    const id = p.scenes[0]!.id
    mocks.startBatch.mockRejectedValue(new Error('Flow desconectado'))
    const res = await ask(id, [change(id)])
    expect(res.project.scenes.find((s) => s.id === id)!.imagePrompt).toContain('Dark road at night.')
    expect(status(res, id)).toBe('failed')
    const answer = res.snapshot.messages.at(-1)!
    expect(answer.text).toBe('Feito.')
    expect(answer.recommendedGenerateSceneIds).toEqual([id])
    expect(answer.actions!.at(-1)).toMatchObject({ status: 'skipped', sceneId: id, error: 'Flow desconectado' })
  })

  it('com vídeos em produção não envia imagem', async () => {
    const id = p.scenes[0]!.id
    const dir = path.join(mocks.root, 'atlas-preview', p.id, 'video-production')
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify({ previewId: p.id, revision: p.revision, status: 'running', scenes: [], batch: { engine: 'comfy', token: 't', id: 'lote', sceneIds: [] } }))
    const res = await ask(id, [{ kind: 'mark_regenerate', sceneIds: [id] }])
    expect(mocks.addScene).not.toHaveBeenCalled()
    expect(res.snapshot.messages.at(-1)!.actions!.at(-1)).toMatchObject({ status: 'skipped', error: expect.stringContaining('em produção') })
  })

  it('durante a criação automática, a cena que ainda não teve imagem fica com o ciclo, sem envio em dobro', async () => {
    const id = p.scenes[0]!.id
    const file = path.join(mocks.root, 'atlas-preview', p.id, 'plan.json')
    const plan = JSON.parse(fs.readFileSync(file, 'utf8'))
    plan.automation = { config: { formation: 'solo', secondaryChannelId: null, withBand: false, presentation: 'show', audience: false, brief: '', engine: 'flow' }, status: 'frames', phase: 'frames', references: [], sceneReferences: { [id]: ['stage'] } }
    fs.writeFileSync(file, JSON.stringify(plan))
    const res = await ask(id, [change(id)])
    expect(res.project.scenes.find((s) => s.id === id)!.imagePrompt).toContain('Dark road at night.')
    expect(mocks.addScene).not.toHaveBeenCalled()
    expect(res.snapshot.messages.at(-1)!.recommendedGenerateSceneIds).toBeUndefined()
  })

  it('chat nunca expõe nem anexa versão antiga da referência nem roupa antiga da ideia após troca no Visual', async () => {
    for (const [name, role] of [
      ['oficial', 'singer'],
      ['look-v1-verde', 'singer'],
      ['look-v2-roxa', 'singer'],
      ['palco', 'stage'],
      ['frontal-v1-verde', 'camera'],
    ] as const) {
      const file = path.join(mocks.root, `${name}.png`)
      fs.writeFileSync(file, name)
      p = importPreviewReference(p.id, p.revision, file, role)
    }
    const [official, lookV1, lookV2, stageRef, frontV1] = p.references.map((r) => r.id) as [string, string, string, string, string]
    const sceneId = p.scenes[0]!.id
    const file = path.join(mocks.root, 'atlas-preview', p.id, 'plan.json')
    const plan = JSON.parse(fs.readFileSync(file, 'utf8'))
    plan.scenes[0].track = 'singer'
    plan.scenes[0].referenceIds = [lookV1, frontV1, stageRef]
    plan.automation = {
      config: {
        formation: 'solo', secondaryChannelId: null, withBand: false, presentation: 'show', audience: false, brief: '', engine: 'flow',
        concept: {
          title: 'De Frente', story: 'Show', mood: 'Calma',
          wardrobeSinger: 'Pulôver verde-limão com broche branco', wardrobeSecond: '', wardrobeBand: '',
          scenery: 'Velódromo', props: '', lighting: 'Luz branca', palette: 'Verde-limão vivo no cantor',
          camera: '50mm', audience: '', moments: [],
        },
      },
      status: 'review',
      phase: 'frames',
      sceneReferences: { [sceneId]: ['singer', 'stage'] },
      references: [
        { key: 'singer', title: 'Look · STONEHOUND', role: 'singer', prompt: 'Approved outfit: Pulôver verde-limão', dependencies: [], sourceIds: [official], historyReferenceIds: [lookV1, lookV2], referenceId: lookV2, status: 'ready', customOverride: true },
        { key: 'stage', title: 'Palco', role: 'stage', prompt: 'Velódromo', dependencies: [], sourceIds: [], historyReferenceIds: [stageRef], referenceId: stageRef, status: 'ready' },
        { key: 'front', title: 'Palco completo · frontal', role: 'camera', prompt: '', dependencies: ['singer', 'stage'], sourceIds: [], historyReferenceIds: [frontV1], referenceId: frontV1, status: 'ready', versionParents: { [frontV1]: { singer: lookV1, stage: stageRef } } },
      ],
    }
    fs.writeFileSync(file, JSON.stringify(plan))

    let promptSeen = ''
    const res = await sendPreviewChat(
      { previewId: p.id, revision: plan.revision, text: 'refaz a cena', provider: 'codex', selectedSceneId: sceneId },
      {
        runtimeManager: { getStatus: () => ({ connected: true, authenticated: true, message: '' }) as never },
        codexService: {
          runChatPrompt: async (prompt: string) => {
            promptSeen = prompt
            return JSON.stringify({
              reply: 'Refeita com o look atual.',
              actions: [
                {
                  kind: 'update_scene',
                  sceneId,
                  imagePrompt: 'Close-up of STONEHOUND singing at the microphone.',
                  // Mesmo se a IA devolver o ID antigo (lookV1) ou o frontal desatualizado (frontV1), o executor bloqueia e troca!
                  referenceIds: [lookV1, frontV1, stageRef],
                  requestGenerate: false,
                },
              ],
            })
          },
        },
      },
    )

    // O prompt enviado à IA não contém nem a roupa antiga, nem o ID da v1, nem a foto oficial, nem o frontal desatualizado
    expect(promptSeen).not.toContain('Pulôver verde-limão')
    expect(promptSeen).not.toContain('Verde-limão vivo no cantor')
    expect(promptSeen).not.toContain(`id="${lookV1}"`)
    expect(promptSeen).not.toContain(`id="${official}"`)
    expect(promptSeen).not.toContain(`id="${frontV1}"`)
    expect(promptSeen).toContain(`id="${lookV2}"`)

    // Na cena atualizada, lookV1 virou lookV2 e frontV1 desatualizado foi removido
    const updated = res.project.scenes.find((s) => s.id === sceneId)!
    expect(updated.referenceIds).toEqual([lookV2, stageRef])
  })

  it('no chat do Visual, envia a imagem da referência em foco, atualiza o prompt mesmo em phase=references e dispara a regeneração', async () => {
    let p = await createPreview({ projectId: 'src-1', trackId: 'trk-1', mode: 'automatic', importLive: false })
    for (const [name, role] of [['official', 'singer'], ['look-v1', 'singer'], ['stage-v1', 'stage']] as const) {
      const file = path.join(mocks.root, `${name}.png`)
      fs.writeFileSync(file, name)
      p = importPreviewReference(p.id, p.revision, file, role)
    }
    const [official, lookV1, stageRef] = p.references.map((r) => r.id) as [string, string, string]
    const lookPath = p.references.find((r) => r.id === lookV1)!.path
    const file = path.join(mocks.root, 'atlas-preview', p.id, 'plan.json')
    const plan = JSON.parse(fs.readFileSync(file, 'utf8'))
    plan.automation = {
      config: {
        formation: 'solo', secondaryChannelId: null, withBand: false, presentation: 'show', audience: false, brief: '', engine: 'flow',
      },
      status: 'failed',
      phase: 'references',
      sceneReferences: {},
      references: [
        { key: 'singer', title: 'Look · Yrsa', role: 'singer', prompt: 'Studio look sheet with grey cloak.', dependencies: [], sourceIds: [official], historyReferenceIds: [lookV1], referenceId: lookV1, status: 'ready' },
        { key: 'stage', title: 'Palco / cenário vazio', role: 'stage', prompt: 'Empty wooden hall.', dependencies: [], sourceIds: [], historyReferenceIds: [stageRef], referenceId: stageRef, status: 'failed', error: 'Flow error' },
      ],
    }
    fs.writeFileSync(file, JSON.stringify(plan))

    let seenPrompt = ''
    let seenImages: string[] | undefined
    const res = await sendPreviewChat(
      {
        previewId: p.id,
        revision: plan.revision,
        text: 'não gostei dessa capa cinza, troca por um sobretudo azul escuro de lã',
        provider: 'codex',
        surface: 'visual',
        selectedReferenceKey: 'singer',
      },
      {
        runtimeManager: { getStatus: () => ({ connected: true, authenticated: true, message: '' }) as never },
        codexService: {
          runChatPrompt: async (prompt: string, _sys?: string, _dirs?: string[], opts?: { imagePaths?: string[] }) => {
            seenPrompt = prompt
            seenImages = opts?.imagePaths
            return JSON.stringify({
              reply: 'Troquei a capa cinza por um sobretudo azul escuro de lã e iniciei a nova referência.',
              actions: [
                {
                  kind: 'update_reference_prompt',
                  key: 'singer',
                  prompt: 'Full-body turnaround look sheet in neutral studio: deep navy wool overcoat with silver clasp.',
                  requestRegenerate: true,
                },
              ],
            })
          },
        },
      },
    )

    expect(seenImages).toContain(lookPath)
    expect(seenPrompt).toContain('REFERÊNCIA VISUAL EM FOCO')
    expect(seenPrompt).toContain('Studio look sheet with grey cloak.')
    expect(res.project.automation?.references.find((r) => r.key === 'singer')?.prompt).toContain('deep navy wool overcoat')
    expect(res.project.automation?.status).toBe('references')
    const userMsg = res.snapshot.messages.find((m) => m.role === 'user')
    expect(userMsg?.reference).toEqual({ key: 'singer', title: 'Look · Yrsa' })
    const assistantMsg = res.snapshot.messages.find((m) => m.role === 'assistant')
    expect(assistantMsg?.actions?.some((a) => a.status === 'applied' && /Criando a nova imagem/.test(a.summary))).toBe(true)
    expect(assistantMsg?.recommendedRegenerateRefKeys).toBeUndefined()
  })

  it('limpa motion.action antigo quando update_scene ou bulk_update_scenes reescreve imagePrompt sem novo motion e remove roupa de motion enviado pela IA', async () => {
    const p = await createPreview({ projectId: 'proj-motion-clean', trackId: 'track-motion-clean', mode: 'manual', importLive: false })
    const layout = p.layouts[0]!
    const added = await patchPreview(p.id, p.revision, {
      kind: 'addScene',
      scene: {
        track: 'singer',
        title: 'A frase encontra destino',
        start: 10,
        end: 19,
        imagePrompt: 'Old prompt with green pullover.',
        videoPrompt: 'Very slow dolly-in.',
        engine: 'comfy',
        layoutId: layout.id,
        cameraId: layout.cameras[0]!.id,
        referenceIds: [],
        motion: [
          {
            start: 0,
            end: 9,
            camera: 'Very slow dolly-in',
            action: 'Catch him mid-word. He wears the approved lime-green ribbed silk pullover with its short stand collar and small white ceramic brooch.',
          },
        ],
        locked: false,
      },
    })
    const sceneId = added.scenes[0]!.id

    // 1. Chat IA corrige imagePrompt sem mandar action.motion: preserva câmera, mas limpa o action antigo vencido
    const res1 = await sendPreviewChat(
      { previewId: added.id, revision: added.revision, text: 'a referencia de roupa ta errado', provider: 'codex', selectedSceneId: sceneId },
      {
        runtimeManager: { getStatus: () => ({ connected: true, authenticated: true, message: '' }) as never },
        codexService: {
          runChatPrompt: async () =>
            JSON.stringify({
              reply: 'Corrigi a referência de roupa.',
              actions: [
                {
                  kind: 'update_scene',
                  sceneId,
                  imagePrompt: 'Waist-up concert shot matching the active Look sheet.',
                  requestGenerate: false,
                },
              ],
            }),
        },
      },
    )
    const afterUpdate = res1.project.scenes.find((s) => s.id === sceneId)!
    expect(afterUpdate.motion).toHaveLength(1)
    expect(afterUpdate.motion[0]!.camera).toBe('Very slow dolly-in')
    expect(afterUpdate.motion[0]!.action).toBe('')

    // 2. Chat IA manda motion explícito com roupa embutida: roupa é removida e atuação é preservada
    const res2 = await sendPreviewChat(
      { previewId: res1.project.id, revision: res1.project.revision, text: 'ajusta gesto', provider: 'codex', selectedSceneId: sceneId },
      {
        runtimeManager: { getStatus: () => ({ connected: true, authenticated: true, message: '' }) as never },
        codexService: {
          runChatPrompt: async () =>
            JSON.stringify({
              reply: 'Ajustei o gesto.',
              actions: [
                {
                  kind: 'update_scene',
                  sceneId,
                  motion: [
                    {
                      start: 0,
                      end: 9,
                      camera: 'Slow vertical crane rise',
                      action: 'He lifts his chin on the chorus. He wears a lime-green pullover with a white ceramic brooch.',
                    },
                  ],
                  requestGenerate: false,
                },
              ],
            }),
        },
      },
    )
    const afterExplicit = res2.project.scenes.find((s) => s.id === sceneId)!
    expect(afterExplicit.motion[0]!.action).toBe('He lifts his chin on the chorus.')
    expect(afterExplicit.motion[0]!.action).not.toMatch(/lime-green|pullover|brooch/i)

    // 3. bulk_update_scenes reescrevendo imagePrompt também limpa motion.action vencido
    const res3 = await sendPreviewChat(
      { previewId: res2.project.id, revision: res2.project.revision, text: 'reescreve todas do cantor', provider: 'codex' },
      {
        runtimeManager: { getStatus: () => ({ connected: true, authenticated: true, message: '' }) as never },
        codexService: {
          runChatPrompt: async () =>
            JSON.stringify({
              reply: 'Reescrevi.',
              actions: [
                {
                  kind: 'bulk_update_scenes',
                  filterTrack: 'singer',
                  imagePrompt: 'Clean concert close shot following active look.',
                  requestGenerate: false,
                },
              ],
            }),
        },
      },
    )
    expect(res3.project.scenes.find((s) => s.id === sceneId)!.motion[0]!.action).toBe('')
  })

  it('mostra e preserva as referências marcadas pelo usuário na cena ao pedir mudança pela IA (mesmo acima de 3 ou em B-roll)', async () => {
    let p = await createPreview({ projectId: 'src-1', trackId: 'trk-1', mode: 'manual', importLive: false })
    for (const [name, role] of [['band', 'band'], ['stage', 'stage'], ['front', 'camera'], ['singer', 'singer']] as const) {
      const file = path.join(mocks.root, `${name}.png`)
      fs.writeFileSync(file, name)
      p = importPreviewReference(p.id, p.revision, file, role)
    }
    const [bandRef, stageRef, frontRef, singerRef] = p.references
    p = await patchPreview(p.id, p.revision, {
      kind: 'addScene',
      scene: {
        track: 'broll',
        title: 'B-roll',
        start: 16,
        end: 20,
        imagePrompt: 'Studio shot.',
        videoPrompt: '',
        engine: 'flow',
        layoutId: p.layoutId,
        cameraId: p.layouts[0]!.cameras[0]!.id,
        referenceIds: [bandRef!.id, stageRef!.id, frontRef!.id, singerRef!.id],
        motion: [],
        locked: false,
      },
    })
    const sceneId = p.scenes[0]!.id
    let promptSeen = ''
    const res = await sendPreviewChat(
      { previewId: p.id, revision: p.revision, text: 'mostra o guitarrista da banda mais de perto', provider: 'codex', selectedSceneId: sceneId },
      {
        runtimeManager: { getStatus: () => ({ connected: true, authenticated: true, message: '' }) as never },
        codexService: {
          runChatPrompt: async (prompt: string) => {
            promptSeen = prompt
            return JSON.stringify({
              reply: 'Aproximei o guitarrista mantendo as referências marcadas.',
              actions: [
                {
                  kind: 'update_scene',
                  sceneId,
                  imagePrompt: 'Medium close-up of the guitarist from the band sheet playing solo.',
                  referenceIds: [bandRef!.id, stageRef!.id, frontRef!.id, singerRef!.id],
                  requestGenerate: false,
                },
              ],
            })
          },
        },
      },
    )
    expect(promptSeen).toContain('Referências marcadas nesta cena (4):')
    expect(promptSeen).toContain(bandRef!.id)
    expect(res.project.scenes[0]!.referenceIds).toEqual([bandRef!.id, stageRef!.id, frontRef!.id, singerRef!.id])
  })
})
