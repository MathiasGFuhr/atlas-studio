import { describe, expect, it } from 'vitest'
import { appendFlowReferenceId, readFlowGalleryLayout } from './flowReferenceInteractions'

describe('Flow gallery and reference attachment', () => {
  it('defaults to list and restores a valid grid preference', () => {
    expect(readFlowGalleryLayout(null)).toBe('list')
    expect(readFlowGalleryLayout('grid')).toBe('grid')
    expect(readFlowGalleryLayout('unexpected')).toBe('list')
  })
  it('attaches exact IDs once, in order, and never evicts another reference', () => {
    expect(appendFlowReferenceId(['a'], 'b', 2)).toEqual({ ids: ['a','b'], limitReached: false })
    expect(appendFlowReferenceId(['a','b'], 'a', 2)).toEqual({ ids: ['a','b'], limitReached: false })
    expect(appendFlowReferenceId(['a','b'], 'c', 2)).toEqual({ ids: ['a','b'], limitReached: true })
  })
})
