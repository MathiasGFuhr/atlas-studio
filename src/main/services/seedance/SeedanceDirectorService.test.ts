import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFile, spawnSync } from 'node:child_process'
import { promisify } from 'node:util'
import { afterAll, describe, expect, it, vi } from 'vitest'

const mocked = vi.hoisted(() => ({ root: '', create: vi.fn(), createBatch: vi.fn(), startBatch: vi.fn() }))
vi.mock('../../paths', () => ({ getUserDataPath: () => mocked.root }))
vi.mock('../../repositories/projectRepository', () => ({
  projectRepository: { get: (id: string) => id === 'project' ? { id, name: 'Música teste', channelName: 'Artista', channelId: null, songLyrics: '' } : null, create: mocked.create },
}))
vi.mock('../../repositories/flowVideoRepository', () => ({ flowVideoRepository: { getScene: () => null, getBatch: () => null } }))
vi.mock('../../repositories/flowImagesRegistry', () => ({ flowImagesRegistry: {} }))
vi.mock('../flow/video/FlowVideoQueueService', () => ({ flowVideoQueueService: { createBatch: mocked.createBatch, startBatch: mocked.startBatch } }))
vi.mock('../liveDirector/LiveDirectorService', () => ({
  readArtistCastForChannel: (channelId: string | null) =>
    channelId === 'partner'
      ? {
          stageName: 'Parceiro Acústico',
          formationType: 'solo',
          characterSheetPath: null,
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
import { analyzeSeedanceMusic, generateSeedanceReference, getSeedanceWorkspace, importSeedanceReference, updateSeedanceScene } from './SeedanceDirectorService'

const ffmpegAvailable = spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status === 0
mocked.root = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-seedance-test-'))
afterAll(() => fs.rmSync(mocked.root, { recursive: true, force: true }))

describe('Seedance workspace integration (local media, no provider)', () => {
  it.skipIf(!ffmpegAvailable)('exports real WAV segments and preserves original / prior revisions; never dispatches video', async () => {
    const original = path.join(mocked.root, 'music.wav')
    await promisify(execFile)('ffmpeg', ['-y', '-f', 'lavfi', '-i', 'sine=frequency=400:duration=31.25:sample_rate=48000', '-ac', '2', '-c:a', 'pcm_s16le', original])
    const originalBytes = fs.readFileSync(original)
    const ws = await analyzeSeedanceMusic({ projectId: 'project', audioPath: original, brief: 'amber stage', language: 'pt' })
    const plan = ws.plan!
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
    expect(second.plan?.references.map(ref => ref.role)).toEqual(['singer', 'stage', 'microphone'])
    expect(second.plan?.scenes.every(s => !s.references.includes('band') && !s.references.includes('audience'))).toBe(true)
    expect(fs.readFileSync(path.join(second.plan!.directory, 'DIRECAO_VISUAL.txt'), 'utf8')).toContain('No audience or spectators')
    expect((await importSeedanceReference('project', 'stage', image, false)).references.find(r => r.role === 'stage')?.status).toBe('approved')
    await expect(generateSeedanceReference('project', 'audience')).rejects.toThrow('configuração de produção')
    await expect(updateSeedanceScene('project', second.plan!.scenes[0].id, { shot: 'crowd' })).rejects.toThrow('configuração de produção')
    await expect(updateSeedanceScene('project', second.plan!.scenes[0].id, { vocalist: 'secondary' })).rejects.toThrow('dupla')
    // Acoustic vocal duo with optional partner channel
    const acousticDuo = await analyzeSeedanceMusic({
      projectId: 'project', audioPath: original, brief: 'sala de madeira com violões e luz âmbar',
      language: 'pt', audience: false, withBand: false, duo: true, format: 'acoustic', secondaryChannelId: 'partner',
    })
    expect(acousticDuo.plan?.artist).toBe('Artista & Parceiro Acústico')
    expect(acousticDuo.plan?.artContext.format).toBe('acoustic')
    expect(acousticDuo.plan?.artContext.duo).toBe(true)
    expect(acousticDuo.plan?.artContext.secondaryArtist).toBe('Parceiro Acústico')
    expect(acousticDuo.plan?.references.map(ref => ref.role)).toEqual(['singer', 'co_singer', 'stage', 'microphone'])
    await expect(generateSeedanceReference('project', 'co_singer')).rejects.toThrow('ficha oficial')
    expect(fs.readFileSync(path.join(acousticDuo.plan!.directory, 'DIRECAO_VISUAL.txt'), 'utf8')).toContain('acoustic live-session recording')
    expect(fs.readFileSync(path.join(acousticDuo.plan!.directory, 'DIRECAO_VISUAL.txt'), 'utf8')).toContain('Vocal duo: Artista and Parceiro Acústico')
    const vocalScene = acousticDuo.plan!.scenes.find(s => s.shot === 'vocal') ?? acousticDuo.plan!.scenes[0]
    const toSecondary = await updateSeedanceScene('project', vocalScene.id, { shot: 'vocal', vocalist: 'secondary' })
    const updatedSecondary = toSecondary.plan!.scenes.find(s => s.id === vocalScene.id)!
    expect(updatedSecondary.vocalist).toBe('secondary')
    expect(updatedSecondary.references).toEqual(['co_singer', 'stage', 'microphone'])
    expect(updatedSecondary.prompt).toContain('Parceiro Acústico')
    const toBoth = await updateSeedanceScene('project', vocalScene.id, { vocalist: 'both' })
    const updatedBoth = toBoth.plan!.scenes.find(s => s.id === vocalScene.id)!
    expect(updatedBoth.vocalist).toBe('both')
    expect(updatedBoth.references).toEqual(['singer', 'co_singer', 'stage', 'microphone'])
    expect(fs.readFileSync(path.join(acousticDuo.plan!.directory, 'PROMPTS_SEEDANCE.txt'), 'utf8')).toContain('Dupla junta')
    expect(fs.existsSync(path.join(plan.directory, 'plano.json'))).toBe(true)
    expect(mocked.create).not.toHaveBeenCalled()
    expect(mocked.createBatch).not.toHaveBeenCalled()
    expect(mocked.startBatch).not.toHaveBeenCalled()
  }, 30000)
})
