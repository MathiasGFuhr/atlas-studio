import { describe, expect, it } from 'vitest'
import { formatFlowSceneStatus, resolveFlowVideoSceneCardProgress } from './flowDesignHelpers'

describe('Flow Studio dispatch and provider queue stages', () => {
  it.each([
    ['submitting_to_flow', 'Enviando ao Flow'],
    ['queued_in_flow', 'Na fila do Flow'],
  ] as const)('shows %s without claiming that the model is generating', (pipelineStage, label) => {
    expect(formatFlowSceneStatus('generating_image', 'image_only', pipelineStage).label).toBe(label)
    expect(resolveFlowVideoSceneCardProgress(
      { status: 'generating_image', mode: 'image_only', pipelineStage, errorMessage: null, jobs: [] },
      'image',
    )?.label).toBe(label)
  })
})
