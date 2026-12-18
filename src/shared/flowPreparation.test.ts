import { describe, expect, it } from 'vitest'
import { assertPreservedFlowSceneNumbers, planFlowPreparation, preparedFlowImportEntries } from './flowPreparation'
import type { FlowVideoBatch, FlowVideoScene } from './flowVideo'
import { parseFlowPromptsForImport } from './scenePromptImport'

const scene = (sceneNumber: number, mode: FlowVideoScene['mode'], generated = false) =>
  ({ sceneNumber, mode, assets: generated ? [{ kind: 'generated_image' }] : [], useApprovedImageId: null }) as FlowVideoScene
const batch = (id: string, scenes: FlowVideoScene[]) => ({ id, scenes }) as FlowVideoBatch

describe('Preparar cenas do Atlas Flow', () => {
  it('preserva números não consecutivos e não reimporta imagens existentes nem cenas cadastradas', () => {
    const prompts = parseFlowPromptsForImport('1- cantor\n\n3- banda\n\n5- plateia\n\n7- detalhe\n\n10- palco\n\n12- céu')
    const result = planFlowPreparation(prompts, [
      batch('target', [scene(7, 'direct_video')]),
      batch('other', [scene(3, 'image_only'), scene(5, 'direct_video'), scene(10, 'image_then_animate', true)]),
    ], 'target', [], [1])
    expect(result.map(s => [s.number, s.status])).toEqual([[1,'ready'],[3,'in_flow'],[5,'new'],[7,'conflict'],[10,'ready'],[12,'new']])
    expect(preparedFlowImportEntries(result)).toEqual([{ sceneNumber: 5, mode: 'image_only', imagePrompt: 'plateia' }, { sceneNumber: 12, mode: 'image_only', imagePrompt: 'céu' }])
  })
  it('valida todos os números antes de gravar, sem renumerar nem sobrescrever', () => {
    expect(() => assertPreservedFlowSceneNumbers([{ sceneNumber: 3 }, { sceneNumber: 9 }], [{ sceneNumber: 9 }])).toThrow(/já existe/)
    expect(() => assertPreservedFlowSceneNumbers([{ sceneNumber: 3 }, { sceneNumber: 3 }], [])).toThrow(/já existe/)
    expect(() => assertPreservedFlowSceneNumbers([{ sceneNumber: 0 }], [])).toThrow(/inválido/)
    expect(() => assertPreservedFlowSceneNumbers([{ sceneNumber: 3 }, { sceneNumber: 9 }], [{ sceneNumber: 2 }])).not.toThrow()
  })
})
