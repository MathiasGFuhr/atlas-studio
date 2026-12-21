import { describe, expect, it } from 'vitest'
import { computeBrainFormationPercent, computeBrainLineCoverage } from './neuralBrainGrowth'

describe('neuralBrainGrowth — crescimento progressivo das linhas do cérebro', () => {
  it('começa em 0% sem memórias e cresce de forma monotônica até 100%', () => {
    expect(computeBrainLineCoverage(0)).toBe(0)
    expect(computeBrainFormationPercent(0)).toBe(0)

    const c1 = computeBrainLineCoverage(1)
    const c16 = computeBrainLineCoverage(16)
    const c40 = computeBrainLineCoverage(40)
    const c120 = computeBrainLineCoverage(120)

    expect(c1).toBeGreaterThan(0.08)
    expect(c1).toBeLessThan(0.15)
    expect(c16).toBeGreaterThan(0.32)
    expect(c16).toBeLessThan(0.46)
    expect(c40).toBeGreaterThan(c16)
    expect(c120).toBeGreaterThan(0.92)
    expect(c120).toBeLessThanOrEqual(1)
  })
})
