import { describe, expect, it } from 'vitest'
import { musicPlanEntries, validFlowMusicTiming, type FlowMusicPlan } from './flowMusic'
import { planNaturalMusicCuts } from './aiStudio/cutPlanner'

function samplePlan(): FlowMusicPlan {
  const result = planNaturalMusicCuts({ analysis: { duration: 21, sampleRate: 44100, energy: [], frameDuration: 0.1, silence: [], onsets: [3, 7, 12, 17] }, masterDurationSec: 21, minCutSec: 3, maxCutSec: 8, targetCutSec: 7, cutDurationMode: 'custom', generationMarginSec: 0 })
  return { id: 'plan', projectId: 'project', trackId: 'track', trackName: 'Song', durationSec: 21, cuts: result.cuts, bpm: null, language: 'en', maxCutSec: 8, sourceFingerprint: 'hash', createdAt: '', modelUsed: 'test', detail: null }
}
describe('Flow music preparation', () => {
  it('preserves continuous editorial timings independently of provider durations and disables inherited refs', () => {
    const plan = samplePlan()
    const entries = musicPlanEntries(plan, 'direct_video', plan.cuts.map(() => 'A cinematic scene'), 11)
    expect(entries[0]?.sceneNumber).toBe(11)
    expect(entries[0]?.musicTiming?.startSec).toBe(0)
    expect(entries.at(-1)?.musicTiming?.endSec).toBe(21)
    expect(entries.every(e => validFlowMusicTiming(e.musicTiming) && e.durationSec === 8 && e.refOverrides?.selectionMode === 'exact' && e.refOverrides.includeIds.length === 0)).toBe(true)
    for (let i = 1; i < entries.length; i++) expect(entries[i]?.musicTiming?.startSec).toBe(entries[i - 1]?.musicTiming?.endSec)
    expect(musicPlanEntries(plan, 'image_only', plan.cuts.map(() => 'Still image'))[0]?.imagePrompt).toBe('Still image')
  })
  it('rejects missing prompts and invalid timing', () => {
    expect(() => musicPlanEntries(samplePlan(), 'image_only', [])).toThrow()
    expect(validFlowMusicTiming({ trackId: 't', planId: 'p', cutNumber: 1, startSec: 5, endSec: 3, intervalClass: 'instrumental' })).toBe(false)
  })
})
