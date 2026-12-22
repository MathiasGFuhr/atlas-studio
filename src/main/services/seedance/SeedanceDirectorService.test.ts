import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFile, spawnSync } from 'node:child_process'
import { promisify } from 'node:util'
import { afterAll, describe, expect, it, vi } from 'vitest'

const mocked = vi.hoisted(() => ({
  root: '', musicDir: '', partnerSheet: '', projectFolderPath: null as string | null,
  flowProject: null as { id: string; name: string; projectFolderPath?: string | null; workspace: string } | null,
  flowBatch: null as { id: string; projectId: string; flowProjectMode: string; flowProjectId: string | null; flowProjectTitle: string | null; scenes: Array<{ id: string; batchId: string; projectId: string; status: string; errorMessage: string | null; jobs: Array<{ status: string; reconciliationRequired?: boolean }>; assets: Array<{ id: string; kind: string; approvalStatus: string; isMock: boolean; filePath: string; version: number }> }> } | null,
  create: vi.fn(), createBatch: vi.fn(), addScene: vi.fn(), startBatch: vi.fn(), updateBatch: vi.fn(), updateScene: vi.fn(), updateProject: vi.fn(), registerImage: vi.fn(), registerTags: vi.fn(),
}))
vi.mock('../../paths', () => ({ getUserDataPath: () => mocked.root }))
vi.mock('../../repositories/projectRepository', () => ({
  projectRepository: {
    get: (id: string) => {
      if (id === 'project') return { id, name: 'Música teste', channelName: 'Artista', channelId: null, songLyrics: '', projectFolderPath: mocked.projectFolderPath }
      if (mocked.flowProject && id === mocked.flowProject.id) return mocked.flowProject
      return null
    },
    getByFolderPath: () => null,
    update: (id: string, patch: { projectFolderPath?: string | null }) => {
      mocked.updateProject(id, patch)
      if (id === 'project' && patch.projectFolderPath !== undefined) mocked.projectFolderPath = patch.projectFolderPath
      if (mocked.flowProject && id === mocked.flowProject.id && patch.projectFolderPath !== undefined) mocked.flowProject.projectFolderPath = patch.projectFolderPath
      return null
    },
    create: (input: { name: string; projectFolderPath?: string | null; workspace?: string }) => {
      mocked.create(input)
      mocked.flowProject = { id: 'flow-proj-1', name: input.name, projectFolderPath: input.projectFolderPath ?? null, workspace: input.workspace ?? 'flow' }
      return mocked.flowProject
    },
  },
}))
vi.mock('../../repositories/flowVideoRepository', () => ({
  flowVideoRepository: {
    getScene: (id: string) => mocked.flowBatch?.scenes.find(s => s.id === id) ?? null,
    getBatch: (id: string) => (mocked.flowBatch && mocked.flowBatch.id === id ? mocked.flowBatch : null),
    listBatches: (projectId: string) => (mocked.flowBatch && mocked.flowBatch.projectId === projectId ? [mocked.flowBatch] : []),
    updateBatch: (id: string, patch: Record<string, unknown>) => {
      mocked.updateBatch(id, patch)
      if (mocked.flowBatch && mocked.flowBatch.id === id) Object.assign(mocked.flowBatch, patch)
    },
    updateScene: (id: string, patch: Record<string, unknown>) => {
      mocked.updateScene(id, patch)
      const sc = mocked.flowBatch?.scenes.find(s => s.id === id)
      if (sc) Object.assign(sc, patch)
    },
    updateAssetApproval: () => {},
  },
}))
vi.mock('../../repositories/flowImagesRegistry', () => ({
  flowImagesRegistry: {
    registerImage: (input: { localPath: string; name: string }) => {
      mocked.registerImage(input)
      return { id: `img-${Math.abs(input.localPath.length)}`, ...input }
    },
    registerExplicitTagReferences: (...args: unknown[]) => mocked.registerTags(...args),
  },
}))
vi.mock('../flow/video/FlowVideoQueueService', () => ({
  flowVideoQueueService: {
    createBatch: (input: { projectId: string; flowProjectMode?: string; flowProjectId?: string | null; flowProjectTitle?: string | null }) => {
      mocked.createBatch(input)
      mocked.flowBatch = {
        id: 'flow-batch-1', projectId: input.projectId, flowProjectMode: input.flowProjectMode ?? 'unspecified',
        flowProjectId: input.flowProjectId ?? null, flowProjectTitle: input.flowProjectTitle ?? null, scenes: [],
      }
      return mocked.flowBatch
    },
    addScene: (batchId: string, _input: unknown) => {
      mocked.addScene(batchId, _input)
      if (mocked.flowBatch && mocked.flowBatch.id === batchId) {
        const sc = { id: `scene-${mocked.flowBatch.scenes.length + 1}`, batchId, projectId: mocked.flowBatch.projectId, status: 'draft', errorMessage: null, jobs: [], assets: [] }
        mocked.flowBatch.scenes.push(sc)
      }
      return mocked.flowBatch
    },
    startBatch: async (batchId: string, opts: unknown) => {
      mocked.startBatch(batchId, opts)
      return mocked.flowBatch
    },
  },
}))
vi.mock('../liveDirector/LiveDirectorService', () => ({
  readArtistCastForChannel: (channelId: string | null) =>
    channelId === 'partner'
      ? {
          stageName: 'Parceiro Acústico',
          formationType: 'solo',
          characterSheetPath: mocked.partnerSheet || null,
          primaryPhotoPath: null,
          bandSheetPath: null,
          immutableTraits: 'barba curta, olhos castanhos',
          distinctiveMarks: '',
          wardrobeNotes: 'camisa de linho bege',
          musicalStyleNotes: 'sertanejo acústico',
          singerSheetSummary: '',
          bandSheetSummary: '',
          officialEquipmentNotes: 'microfone condensador valvulado',
          bandMembers: [],
        }
      : null,
}))
vi.mock('../aiStudio/MusicAnalysisPipelineService', () => ({ runRobustMusicTranscriptionAndAlignment: () => Promise.reject(new Error('No local transcription model')) }))
vi.mock('../audio/ffmpeg', () => ({
  runFfmpeg: async (args: string[]) => {
    const { execFile } = await import('node:child_process')
    const { promisify } = await import('node:util')
    await promisify(execFile)('ffmpeg', args)
  },
  runFfmpegResult: vi.fn(),
}))
import { analyzeSeedanceMusic, generateSeedanceReference, getSeedanceWorkspace, importSeedanceReference, sendSeedanceReferencesToFlow, syncSeedanceFlowApproved, updateSeedanceConfig, updateSeedanceScene } from './SeedanceDirectorService'

const ffmpegAvailable = spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status === 0
mocked.root = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-seedance-test-'))
mocked.musicDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-seedance-song-'))
afterAll(() => {
  fs.rmSync(mocked.root, { recursive: true, force: true })
  fs.rmSync(mocked.musicDir, { recursive: true, force: true })
})

describe('Seedance workspace integration (local media, no provider)', () => {
  it.skipIf(!ffmpegAvailable)('exports real WAV segments and preserves original / prior revisions; never dispatches video', async () => {
    const original = path.join(mocked.musicDir, 'music.wav')
    await promisify(execFile)('ffmpeg', ['-y', '-f', 'lavfi', '-i', 'sine=frequency=400:duration=31.25:sample_rate=48000', '-ac', '2', '-c:a', 'pcm_s16le', original])
    const originalBytes = fs.readFileSync(original)
    const ws = await analyzeSeedanceMusic({ projectId: 'project', audioPath: original, brief: 'amber stage', language: 'pt' })
    const plan = ws.plan!
    // Automatically links the project folder to the folder where the audio came from and saves under Seedance/.
    expect(mocked.projectFolderPath).toBe(path.resolve(mocked.musicDir))
    expect(plan.directory).toBe(path.join(path.resolve(mocked.musicDir), 'Seedance'))
    expect(plan.durationSec).toBeCloseTo(31.25, 3)
    expect(plan.references).toHaveLength(5)
    expect(plan.analysisWarning).toContain('Transcrição local indisponível')
    expect(plan.scenes.at(-1)?.endSec).toBeCloseTo(plan.durationSec, 3)
    expect(plan.scenes.every(scene => scene.generationSec >= 8 && scene.generationSec <= 15 && fs.statSync(scene.audioPath).size > 44)).toBe(true)
    expect(fs.readFileSync(path.join(plan.directory, 'PROMPTS_SEEDANCE.txt'), 'utf8')).toContain('@Audio1')
    expect(fs.readFileSync(original)).toEqual(originalBytes)
    expect(getSeedanceWorkspace('project').plan?.id).toBe(plan.id)
    const first = plan.scenes[0]
    const edited = await updateSeedanceScene('project', first.id, { shot: 'vocal' })
    expect(edited.plan?.scenes[0].references).toEqual(['singer', 'stage', 'microphone', 'band'])
    expect(edited.plan?.scenes[0].audioPath).toBe(first.audioPath)
    expect(edited.plan?.scenes[0].prompt).toContain('syllable timing')
    await expect(generateSeedanceReference('project', 'singer')).rejects.toThrow('ficha oficial')
    await expect(generateSeedanceReference('project', 'audience')).rejects.toThrow('cenário')
    // Import is explicit and a bad media extension never overwrites a previously approved reference.
    const image = path.join(mocked.root, 'stage.png')
    await promisify(execFile)('ffmpeg', ['-y', '-f', 'lavfi', '-i', 'color=c=red:s=64x64', '-frames:v', '1', '-threads', '1', image])
    const imported = await importSeedanceReference('project', 'stage', image, false)
    expect(imported.references.find(r => r.role === 'stage')?.status).toBe('approved')
    await expect(importSeedanceReference('project', 'stage', original, false)).rejects.toThrow()
    const invalid = path.join(mocked.root, 'invalid.png')
    fs.writeFileSync(invalid, 'invalid image')
    await expect(importSeedanceReference('project', 'stage', invalid, false)).rejects.toThrow()
    const second = await analyzeSeedanceMusic({ projectId: 'project', audioPath: original, brief: 'private acoustic studio clip', language: 'pt', audience: false, withBand: false, format: 'clip' })
    expect(second.plan?.id).not.toBe(plan.id)
    expect(second.plan?.directory).toBe(path.join(path.resolve(mocked.musicDir), 'Seedance', 'revisao-2'))
    expect(second.plan?.references.map(ref => ref.role)).toEqual(['singer', 'stage', 'microphone'])
    expect(second.plan?.scenes.every(s => !s.references.includes('band') && !s.references.includes('audience'))).toBe(true)
    expect(fs.readFileSync(path.join(second.plan!.directory, 'DIRECAO_VISUAL.txt'), 'utf8')).toContain('No audience or spectators')
    expect((await importSeedanceReference('project', 'stage', image, false)).references.find(r => r.role === 'stage')?.status).toBe('approved')
    await expect(generateSeedanceReference('project', 'audience')).rejects.toThrow('configuração de produção')
    await expect(updateSeedanceScene('project', second.plan!.scenes[0].id, { shot: 'crowd' })).rejects.toThrow('configuração de produção')
    await expect(updateSeedanceScene('project', second.plan!.scenes[0].id, { vocalist: 'secondary' })).rejects.toThrow('dupla')
    // Instant in-place config update (no audio re-analysis): switches clip solo -> acoustic duo and pulls partner CharacterSheet!
    const partnerSheet = path.join(mocked.root, 'partner-sheet.png')
    await promisify(execFile)('ffmpeg', ['-y', '-f', 'lavfi', '-i', 'color=c=blue:s=64x64', '-frames:v', '1', '-threads', '1', partnerSheet])
    mocked.partnerSheet = partnerSheet
    const beforeAudioPaths = second.plan!.scenes.map(s => s.audioPath)
    const updatedConfig = await updateSeedanceConfig({
      projectId: 'project', brief: 'sala de madeira com violões e luz âmbar',
      audience: false, withBand: false, duo: true, format: 'acoustic', secondaryChannelId: 'partner',
    })
    expect(updatedConfig.plan?.id).toBe(second.plan?.id)
    expect(updatedConfig.plan?.scenes.map(s => s.audioPath)).toEqual(beforeAudioPaths)
    expect(updatedConfig.plan?.artist).toBe('Artista & Parceiro Acústico')
    expect(updatedConfig.plan?.artContext.format).toBe('acoustic')
    expect(updatedConfig.plan?.artContext.duo).toBe(true)
    expect(updatedConfig.plan?.references.map(ref => ref.role)).toEqual(['singer', 'co_singer', 'stage', 'microphone'])
    const coSingerRef = updatedConfig.plan!.references.find(r => r.role === 'co_singer')
    expect(coSingerRef?.sourcePath && fs.existsSync(coSingerRef.sourcePath)).toBe(true)
    expect(fs.readFileSync(path.join(updatedConfig.plan!.directory, 'DIRECAO_VISUAL.txt'), 'utf8')).toContain('acoustic live-session recording')
    expect(fs.readFileSync(path.join(updatedConfig.plan!.directory, 'DIRECAO_VISUAL.txt'), 'utf8')).toContain('Vocal duo: Artista and Parceiro Acústico')
    const vocalScene = updatedConfig.plan!.scenes.find(s => s.shot === 'vocal') ?? updatedConfig.plan!.scenes[0]
    const toSecondary = await updateSeedanceScene('project', vocalScene.id, { shot: 'vocal', vocalist: 'secondary' })
    const updatedSecondary = toSecondary.plan!.scenes.find(s => s.id === vocalScene.id)!
    expect(updatedSecondary.vocalist).toBe('secondary')
    expect(updatedSecondary.references).toEqual(['co_singer', 'stage', 'microphone'])
    expect(updatedSecondary.prompt).toContain('Parceiro Acústico')
    const toBoth = await updateSeedanceScene('project', vocalScene.id, { vocalist: 'both' })
    const updatedBoth = toBoth.plan!.scenes.find(s => s.id === vocalScene.id)!
    expect(updatedBoth.vocalist).toBe('both')
    expect(updatedBoth.references).toEqual(['singer', 'co_singer', 'stage', 'microphone'])
    expect(fs.readFileSync(path.join(updatedConfig.plan!.directory, 'PROMPTS_SEEDANCE.txt'), 'utf8')).toContain('Dupla junta')
    // Partner without sheet still fails closed on generateSeedanceReference.
    mocked.partnerSheet = ''
    const acousticDuoNoSheet = await analyzeSeedanceMusic({
      projectId: 'project', audioPath: original, brief: 'acústico manual',
      language: 'pt', audience: false, withBand: false, duo: true, format: 'acoustic', secondaryChannelId: 'partner',
    })
    expect(acousticDuoNoSheet.plan?.directory).toBe(path.join(path.resolve(mocked.musicDir), 'Seedance', 'revisao-3'))
    await expect(generateSeedanceReference('project', 'co_singer')).rejects.toThrow('ficha oficial')
    expect(fs.existsSync(path.join(plan.directory, 'plano.json'))).toBe(true)
    expect(mocked.create).not.toHaveBeenCalled()
    expect(mocked.createBatch).not.toHaveBeenCalled()
    expect(mocked.startBatch).not.toHaveBeenCalled()
    // Sending stage + microphone uses Live Director's create_new target (never 'automatic') and syncs approved images back.
    const sent = await sendSeedanceReferencesToFlow({ projectId: 'project', autoStart: true })
    expect(sent.sceneCount).toBe(2)
    expect(sent.startedCount).toBe(2)
    expect(sent.autoStartError).toBeNull()
    expect(mocked.createBatch).toHaveBeenCalledWith(expect.objectContaining({ mode: 'image_only', flowProjectMode: 'create_new' }))
    expect(mocked.startBatch).toHaveBeenCalledWith('flow-batch-1', expect.objectContaining({ confirmedPaidRun: true, bulk: true }))
    expect(mocked.startBatch.mock.calls[0]![1]).not.toHaveProperty('editorZeroCreditOnly')
    // Legacy batch stuck in flowProjectMode='automatic' gets repaired automatically to 'create_new'.
    mocked.flowBatch!.flowProjectMode = 'automatic'
    await sendSeedanceReferencesToFlow({ projectId: 'project', role: 'stage', autoStart: true })
    expect(mocked.updateBatch).toHaveBeenCalledWith('flow-batch-1', expect.objectContaining({ flowProjectMode: 'create_new' }))
    // Approving an image inside the embedded Flow Studio syncs it back into Seedance/referencias/.
    const stageSceneId = sent.workspace.plan!.references.find(r => r.role === 'stage')!.sceneId!
    const stageScene = mocked.flowBatch!.scenes.find(s => s.id === stageSceneId)!
    stageScene.assets.push({ id: 'asset-approved-1', kind: 'generated_image', approvalStatus: 'approved', isMock: false, filePath: image, version: 1 })
    const synced = await syncSeedanceFlowApproved('project')
    expect(synced.syncedCount).toBe(1)
    expect(synced.workspace.references.find(r => r.role === 'stage')?.status).toBe('approved')
  }, 30000)
})
