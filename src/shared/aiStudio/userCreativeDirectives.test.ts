import { describe, expect, it } from 'vitest'
import {
  buildMandatoryUserCreativeDirectiveBlock,
  MAX_USER_CREATIVE_NOTES_CHARS,
  normalizeUserCreativeNotes,
  type UserCreativeDirectiveStage,
} from './userCreativeDirectives'
import { computeVisualBibleP06CacheKey } from '../../main/services/aiStudio/AiStudioVisualBibleP06Engine'
import { buildCoverageMapCacheKey } from '../../main/services/aiStudio/AiStudioCoverageMapService'

describe('userCreativeDirectives', () => {
  it('normaliza quebras de linha, espaços e respeita o limite máximo', () => {
    expect(normalizeUserCreativeNotes('  colocar um boné preto no cantor\r\nchuva no refrão  ')).toBe(
      'colocar um boné preto no cantor\nchuva no refrão',
    )
    expect(normalizeUserCreativeNotes('   ')).toBe('')
    expect(normalizeUserCreativeNotes('a'.repeat(MAX_USER_CREATIVE_NOTES_CHARS + 50)).length).toBe(
      MAX_USER_CREATIVE_NOTES_CHARS,
    )
  })

  it('retorna bloco vazio quando não há diretriz do usuário', () => {
    const stages: UserCreativeDirectiveStage[] = [
      'concepts',
      'coverage',
      'visual_bible',
      'reference_prompts',
      'storyboard_arch',
      'storyboard_prompts',
    ]
    for (const stage of stages) {
      expect(buildMandatoryUserCreativeDirectiveBlock('', stage)).toBe('')
      expect(buildMandatoryUserCreativeDirectiveBlock('   \n  ', stage)).toBe('')
    }
  })

  it('injeta diretriz obrigatória com continuidade em todas as etapas quando o usuário escreve uma ideia', () => {
    const idea = 'colocar um boné preto no cantor durante todo o clipe'
    const concepts = buildMandatoryUserCreativeDirectiveBlock(idea, 'concepts')
    expect(concepts).toContain('DIRETRIZ CRIATIVA DO USUÁRIO')
    expect(concepts).toContain(idea)
    expect(concepts).toContain('wardrobeLooks')

    const bible = buildMandatoryUserCreativeDirectiveBlock(idea, 'visual_bible')
    expect(bible).toContain(idea)
    expect(bible).toContain('singerIdentity.productionIdentity.accessories')
    expect(bible).toContain('singer_character_sheet')

    const storyboardPrompts = buildMandatoryUserCreativeDirectiveBlock(idea, 'storyboard_prompts')
    expect(storyboardPrompts).toContain(idea)
    expect(storyboardPrompts).toContain('flowPrompt')
  })

  it('invalida o cache da Bíblia Visual P06 e do Mapa de Cobertura quando a ideia do usuário muda', () => {
    const baseBibleKey = computeVisualBibleP06CacheKey({
      runId: 'run-1',
      approvedConceptId: 'concept-2',
      coverageMapVersion: 1,
      coverageMapHash: 'hash-1',
      provider: 'codex',
      model: 'gpt-5',
      effort: 'low',
      inspectedImageSha256s: ['sha-a'],
      imageModel: 'Nano Banana 3',
    })
    const emptyNotesBibleKey = computeVisualBibleP06CacheKey({
      runId: 'run-1',
      approvedConceptId: 'concept-2',
      coverageMapVersion: 1,
      coverageMapHash: 'hash-1',
      provider: 'codex',
      model: 'gpt-5',
      effort: 'low',
      inspectedImageSha256s: ['sha-a'],
      imageModel: 'Nano Banana 3',
      userCreativeNotes: '   ',
    })
    const withCapBibleKey = computeVisualBibleP06CacheKey({
      runId: 'run-1',
      approvedConceptId: 'concept-2',
      coverageMapVersion: 1,
      coverageMapHash: 'hash-1',
      provider: 'codex',
      model: 'gpt-5',
      effort: 'low',
      inspectedImageSha256s: ['sha-a'],
      imageModel: 'Nano Banana 3',
      userCreativeNotes: 'colocar um boné preto no cantor',
    })
    expect(emptyNotesBibleKey).toBe(baseBibleKey)
    expect(withCapBibleKey).not.toBe(baseBibleKey)

    const baseCoverageKey = buildCoverageMapCacheKey({
      runId: 'run-1',
      approvedConceptId: 'concept-2',
      approvedConceptTitle: 'A Face do Farol',
      masterDurationSec: 231,
      workflowPreset: 'ltx-2.3-hq-a',
      brollResolutionStrategy: 'editor_ai',
      lipsyncCutDurationMode: 'intelligent',
      lipsyncTargetSec: null,
      lipsyncMaxSec: null,
      cutsSignature: 'sig-1',
      provider: 'codex',
      model: 'gpt-5',
      effort: 'low',
    })
    const withCapCoverageKey = buildCoverageMapCacheKey({
      runId: 'run-1',
      approvedConceptId: 'concept-2',
      approvedConceptTitle: 'A Face do Farol',
      masterDurationSec: 231,
      workflowPreset: 'ltx-2.3-hq-a',
      brollResolutionStrategy: 'editor_ai',
      lipsyncCutDurationMode: 'intelligent',
      lipsyncTargetSec: null,
      lipsyncMaxSec: null,
      cutsSignature: 'sig-1',
      provider: 'codex',
      model: 'gpt-5',
      effort: 'low',
      userCreativeNotes: 'colocar um boné preto no cantor',
    })
    expect(withCapCoverageKey).not.toBe(baseCoverageKey)
  })
})
