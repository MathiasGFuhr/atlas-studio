import { describe, expect, it } from 'vitest'
import type { VisualDependencyGraphState } from '../../../shared/aiStudio/visualDependencyEngine'
import { buildReferencesInventoryForPrompt, normalizeSceneReferenceIds } from './AiStudioStoryboardService'

const members = ['Rodrigo Lima', 'Caio Moreira', 'Felipe Rocha', 'Lucas Ribeiro', 'Marcelo Alves']

function node(refId: string, nodeKind: string, label: string, extra: Record<string, unknown> = {}) {
  return {
    refId,
    nodeKind,
    label,
    bracketTag: null,
    roleCategory: extra.roleCategory ?? 'complementary_ref',
    status: nodeKind.startsWith('permanent') ? 'permanent_registered' : 'approved',
    currentVersion: 1,
    currentLocalPath: `C:/refs/${refId}.png`,
    upstreamRefIds: [],
    ...extra,
  }
}

const graph = {
  nodes: Object.fromEntries(
    [
      node('perm-cantor-daniel', 'permanent_singer_identity', 'Daniel — CharacterSheet'),
      node('perm-banda-sheet', 'permanent_band_identity', 'BandSheet', { roleCategory: 'permanent_band_sheet' }),
      node('perm-musico-caio-moreira', 'permanent_band_identity', 'Identidade — Caio Moreira'),
      node('ref-01-cantor', 'singer_wardrobe', 'Daniel — look da produção'),
      node('ref-banda-look-producao', 'band_ensemble', 'Banda — look da produção (5 integrantes)'),
      node('ref-banda-look-caio-moreira', 'musician_wardrobe', 'Caio Moreira — look individual da produção'),
      node('ref-cenario', 'primary_architecture', 'Teatro'),
    ].map((n) => [n.refId, n]),
  ),
} as unknown as VisualDependencyGraphState

describe('storyboard: look da banda × look individual por cena', () => {
  const inv = buildReferencesInventoryForPrompt(graph)

  it('cena instrumental com um integrante sozinho usa o look individual dele', () => {
    const { referenceIds } = normalizeSceneReferenceIds([], 'INSTRUMENTAL_PERFORMANCE', inv, 0, {
      hasBandMembers: true,
      participants: ['Caio Moreira'],
      bandMemberNames: members,
    })
    expect(referenceIds[0]).toBe('ref-banda-look-caio-moreira')
  })

  it('cena com mais de um integrante usa o look da banda, nunca o individual de outro', () => {
    for (const sceneIndex of [0, 1, 2, 3]) {
      const { referenceIds } = normalizeSceneReferenceIds([], 'INSTRUMENTAL_PERFORMANCE', inv, sceneIndex, {
        hasBandMembers: true,
        participants: ['Felipe Rocha', 'Lucas Ribeiro'],
        bandMemberNames: members,
      })
      expect(referenceIds).toContain('ref-banda-look-producao')
      expect(referenceIds).not.toContain('ref-banda-look-caio-moreira')
    }
  })

  it('integrante sozinho sem look individual planejado cai no look da banda', () => {
    const { referenceIds } = normalizeSceneReferenceIds([], 'INSTRUMENTAL_PERFORMANCE', inv, 0, {
      hasBandMembers: true,
      participants: ['Marcelo Alves'],
      bandMemberNames: members,
    })
    expect(referenceIds).toContain('ref-banda-look-producao')
    expect(referenceIds).not.toContain('ref-banda-look-caio-moreira')
  })

  it('cena cantada com o cantor e um integrante leva o look individual junto do cantor', () => {
    const { referenceIds } = normalizeSceneReferenceIds([], 'VOCAL_PERFORMANCE', inv, 0, {
      hasBandMembers: true,
      participants: ['Daniel de Jesus', 'Caio Moreira'],
      bandMemberNames: members,
    })
    expect(referenceIds).toContain('ref-01-cantor')
    expect(referenceIds).toContain('ref-banda-look-caio-moreira')
  })
})
