import { describe, expect, it } from 'vitest'
import { createEmptyTimeline, makeTrack } from '../editor/timelineOps'
import { EDITOR_DEFAULT_CLIP_ANIMATION, type EditorClip } from '../editor/types'
import { extractTimelineStructuralSignature } from './editingAudit'
import { auditEditorialOriginality } from './editorialOriginality'
import { verifyCreativeDirectionComparison } from './creativeDirectionComparison'

function structure(id: string, order: Array<'native' | 'stock_licensed'>) {
  const track = makeTrack('video', 'principal')
  const clips: EditorClip[] = [...order, 'native' as const].map((origin, index) => ({
    id: `${id}-clip-${index}`, assetId: `${id}-asset-${index}`, trackId: track.id,
    role: 'media', start: 4 * index, inPoint: 0, outPoint: index === 3 ? 24 : 4,
    sourceDuration: null, effectId: null, text: null,
    volume: 0, muted: true, fadeIn: 0, fadeOut: 0, opacity: 1, fit: 'cover', scale: index === 1 ? 1.12 : 1,
    effects: [], animation: { ...EDITOR_DEFAULT_CLIP_ANIMATION }, creativeMeta: { origin },
    colorGrade: { exposure: id === 'history' ? 0.2 : -0.1 },
  }))
  return extractTimelineStructuralSignature({
    projectId: id, projectName: id, timeline: { ...createEmptyTimeline('16:9', 24), tracks: [track], clips },
  })
}

describe('Originalidade editorial por produção', () => {
  it('detecta a ordem reaproveitada com novos arquivos e cor e reconhece a remontagem', () => {
    const past = structure('history', ['native', 'stock_licensed', 'native'])
    const copied = structure('new', ['native', 'stock_licensed', 'native'])
    const revised = structure('new', ['stock_licensed', 'native', 'native'])
    expect(auditEditorialOriginality(copied, [past, copied]).similarities)
      .toMatchObject([{ productionId: 'history', section: 'opening' }])
    expect(auditEditorialOriginality(revised, [past]).similarities).toEqual([])
    expect(auditEditorialOriginality(copied, [{ ...past, editorialBoundaries: undefined }])).toMatchObject({
      comparedProductions: 0, legacyProductionsWithoutSequences: 1,
    })
  })

  it('compara o que muda entre propostas e valida qual opção foi selecionada', () => {
    const a = { id: 'a', concept: 'Memória', musicEvidence: 'Silêncio após a corda',
      lyricEvidence: 'Reconciliação', briefingEvidence: 'Intimidade', opening: 'Revelação atrás do retrato',
      development: 'Ação paralela entre duas pessoas', climax: 'Convergência ao refrão',
      ending: 'Nova leitura do retrato', execution: 'Dois planos reais e um inserto licenciado' }
    const b = { ...a, id: 'b', opening: 'Plano-sequência na cozinha', development: 'Sessão acústica contínua',
      ending: 'Último gesto do instrumentista' }
    const common = { alternatives: [a, b], selectedId: 'b', rationale: 'O gesto preserva a resolução',
      historicalComparison: 'O arquivo anterior termina com cartão tipográfico' }
    expect(verifyCreativeDirectionComparison(common)?.selectedId).toBe('b')
    expect(verifyCreativeDirectionComparison({ ...common, selectedId: 'missing' })).toBeNull()
    expect(verifyCreativeDirectionComparison({ ...common, alternatives: [a, { ...a, id: 'b' }] })).toBeNull()
  })
})
