import { afterAll, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
const fixture = vi.hoisted(() => ({ root: '', audio: '', projectDir: '', lyrics: '', run: vi.fn(), cut: vi.fn(), cuts: [] as unknown[] }))
vi.mock('../../paths', () => ({ getUserDataPath: () => fixture.root }))
vi.mock('../../repositories/projectRepository', () => ({ projectRepository: { get: (id: string) => id === 'project' ? { id, songLyrics: fixture.lyrics, projectFolderPath: fixture.projectDir } : null } }))
vi.mock('../../repositories/musicRepository', () => ({ musicRepository: {
  get: (id: string) => id === 'track' ? { id, name: 'Song', projectId: 'project', originalPath: fixture.audio, previewPath: '', duration: 21, cuts: fixture.cuts } : null,
  exportSegment: (...args: unknown[]) => { fixture.cut(...args); fs.writeFileSync(String(args[3]), 'audio-cut'); return Promise.resolve(args[3]) },
} }))
vi.mock('../audio/audioProbe', () => ({ probeAudioDuration: async () => 21 }))
vi.mock('../../../shared/aiStudio/masterAudioInspector', () => ({ inspectTrackMasterFirst: () => ({ isMeasuredMasterPcm: true, masterSampleRateHz: 44100, masterDurationSec: 21, analysis: { duration: 21, sampleRate: 44100, energy: [], frameDuration: 0.1, silence: [], onsets: [3, 7, 12, 17] }, samples: null }) }))
vi.mock('../aiStudio/MusicAnalysisPipelineService', () => ({ runRobustMusicTranscriptionAndAlignment: async (input: unknown) => {
  fixture.run(input); return { alignment: { captions: [], lines: [] }, cues: [], acousticVocalRegions: [], estimatedBpm: 90, modelUsed: 'mock', detail: null, qualityReport: null }
} }))
import { analyzeFlowMusic, exportFlowMusicCuts, getFlowMusicSnapshot } from './FlowMusicPlanService'
describe('Flow music plan service', () => {
  afterAll(() => { if (fixture.root) fs.rmSync(fixture.root, { recursive: true, force: true }) })
  it('isolates plans by project, reuses the cached analysis, exports numbered cuts without overwrite and invalidates edits', async () => {
    fixture.root = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-flow-music-'))
    fixture.projectDir = path.join(fixture.root, 'project'); fs.mkdirSync(fixture.projectDir)
    fixture.audio = path.join(fixture.root, 'song.wav'); fs.writeFileSync(fixture.audio, 'fake')
    const input = { projectId: 'project', trackId: 'track', language: 'en', maxCutSec: 8 }
    await expect(analyzeFlowMusic({ ...input, projectId: 'other' })).rejects.toThrow('projeto')
    const plan = await analyzeFlowMusic(input)
    expect(plan.cuts.length).toBeGreaterThan(1)
    expect(fixture.run).toHaveBeenCalledTimes(1)
    expect((await analyzeFlowMusic(input)).id).toBe(plan.id)
    expect(fixture.run).toHaveBeenCalledTimes(1)
    expect(getFlowMusicSnapshot('project','track').plan?.id).toBe(plan.id)
    const first = await exportFlowMusicCuts('project', 'track', plan.id)
    expect(fs.existsSync(path.join(first, '1.wav'))).toBe(true)
    expect(JSON.parse(fs.readFileSync(path.join(first, 'plano.json'), 'utf8')).id).toBe(plan.id)
    expect(fixture.cut.mock.calls[0]?.[6]).toMatchObject({ applyFade: false, startSample: 0, sampleRate: 44100 })
    const second = await exportFlowMusicCuts('project', 'track', plan.id)
    expect(second).not.toBe(first)
    fixture.lyrics = 'New lyrics'
    expect(getFlowMusicSnapshot('project','track').plan).toBeNull()
    await expect(exportFlowMusicCuts('project','track',plan.id)).rejects.toThrow('Analise')
  })

  it('aplica o Canto/Banda do editor de música ao plano já salvo, sem analisar de novo', async () => {
    const input = { projectId: 'project', trackId: 'track', language: 'en', maxCutSec: 8 }
    await analyzeFlowMusic(input)
    const runs = fixture.run.mock.calls.length
    const raw = getFlowMusicSnapshot('project', 'track').plan!
    expect(raw.cuts.some((cut) => cut.requiresLipSync)).toBe(false)

    fixture.cuts = [{ id: 'm1', start: 0, end: 21, label: 'Voz', source: 'manual', kind: 'canto' }]
    const marked = getFlowMusicSnapshot('project', 'track').plan!
    expect(marked.cuts.every((cut) => cut.requiresLipSync && cut.editorChoice === 'canto')).toBe(true)
    expect((await analyzeFlowMusic(input)).cuts).toEqual(marked.cuts)
    expect(fixture.run.mock.calls.length).toBe(runs)

    fixture.cuts = []
    expect(getFlowMusicSnapshot('project', 'track').plan!.cuts).toEqual(raw.cuts)
  })
})
