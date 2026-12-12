import { describe, expect, it } from 'vitest'
import { applyTimelinePatchOperations } from '../aiStudio/timelinePatchOps'
import { buildEditorExportPlan } from '../editor/exportPlan'
import { normalizeTimeline } from '../editor/timelineOps'
import { EDITOR_DEFAULT_CLIP_ANIMATION, type EditorTimeline } from '../editor/types'
import { applyCinematicBookends, cinematicAttributionText, CinematicBookendPlanSchema, resolveArtisticMetadata, validateYouTubeEndScreen, verifyCinematicBookendJudgment } from './cinematicBookends'
import { auditEditorialOriginality } from './editorialOriginality'
import { extractTimelineStructuralSignature } from './editingAudit'

function base(): EditorTimeline {
  const clip = { id: 'master', assetId: 'audio', trackId: 'a', start: 0, inPoint: 0, outPoint: 36, sourceDuration: 36,
    volume: 1, muted: false, fit: 'cover' as const, scale: 1, opacity: 1, fadeIn: 0, fadeOut: 0, effects: [],
    animation: EDITOR_DEFAULT_CLIP_ANIMATION, role: 'media' as const, effectId: null, text: null, locked: true }
  return {
    fps: 24, aspect: '16:9', watermarks: [], tracks: [
      { id: 'v', kind: 'video', name: 'Performance', muted: true, locked: false, hidden: false },
      { id: 'a', kind: 'audio', name: 'Master original', muted: false, locked: true, hidden: false },
    ],
    clips: [clip, { ...clip, trackId: 'v', id: 'shot', assetId: 'visual', volume: 0, muted: true }],
    artisticMetadata: { facts: { song: 'Canção' }, credits: [{ id: 'dir', role: 'Direção', name: 'Pessoa cadastrada' }] },
  }
}

const plan = CinematicBookendPlanSchema.parse({
  identity: 'Editorial em dois planos com contraste de escala',
  opening: { concept: 'Dois gestos antes da voz', rationale: 'Entrada musical livre', startSec: 0, endSec: 6, imageIds: ['shot'] },
  ending: { concept: 'Última ressonância', rationale: 'Identificar a equipe sobre a cauda', startSec: 26, endSec: 36, imageIds: ['shot'] },
  layers: [
    { part: 'opening', content: { kind: 'fact', key: 'song' }, startSec: 1, endSec: 4, x: 20, y: 70, size: 7, color: '#e7d9b9', font: 'georgia', fadeIn: 0.4, travel: -6 },
    { part: 'opening', content: { kind: 'artwork', text: 'A sala escuta' }, startSec: 2, endSec: 5, x: 22, y: 81, size: 3, color: '#ffffff', font: 'segoe' },
    { part: 'credits', content: { kind: 'credit', id: 'dir', field: 'name' }, startSec: 27, endSec: 34, x: 25, y: 47, size: 5, color: '#e7d9b9', font: 'georgia', travel: -16 },
  ],
  youtube: { durationSec: 8, placements: [{ kind: 'video', x: 0.55, y: 0.45, width: 0.38, height: 0.3 }] },
})

describe('Abertura e encerramento cinematográficos', () => {
  it.each(['show de celebração', 'show intimista', 'narrativo', 'sessão de estúdio', 'DVD', 'híbrido'])('aplica plano autoral %s sem mover o master ou o plano protegido', (identity) => {
    const timeline = base()
    const output = applyCinematicBookends(timeline, { ...plan, identity, scope: identity === 'DVD' ? 'album' : 'work' })
    expect(output.timeline.clips.slice(0, 2)).toEqual(timeline.clips)
    expect(output.layerIds).toHaveLength(3)
    const normalized = normalizeTimeline(output.timeline)
    expect(normalized.cinematicBookends?.plan.identity).toBe(identity)
    expect(normalized.clips.find((clip) => clip.id === output.layerIds[0])?.text?.cinematicMotion).toEqual({ travelPercent: -6 })
  })

  it('usa dados do artista e permite sobrescrever campos e créditos no projeto', () => {
    expect(resolveArtisticMetadata(base(), { song: 'Master A', artistMetadata: {
      facts: { label: 'Selo cadastrado', song: 'Outro nome' }, credits: [{ id: 'dir', role: 'Edição', name: 'Crédito recorrente' }],
    } })).toEqual({ facts: { song: 'Canção', label: 'Selo cadastrado' }, credits: base().artisticMetadata?.credits })
  })

  it('rejeita créditos ausentes, texto livre de crédito e troca de camada travada', () => {
    const timeline = base()
    const credit = plan.layers[2]!
    expect(() => applyCinematicBookends(timeline, { ...plan, layers: [{ ...credit, content: { kind: 'credit', id: 'missing', field: 'name' } }] })).toThrow(/ausente/)
    expect(() => applyCinematicBookends(timeline, { ...plan, layers: [{ ...credit, content: { kind: 'artwork', text: 'Crédito não confirmado' } }] })).toThrow(/confirmado/)
    const applied = applyCinematicBookends(timeline, plan).timeline
    applied.clips.at(-1)!.locked = true
    expect(() => applyCinematicBookends(applied, plan)).toThrow(/travadas/)
  })

  it('persiste pelo patch, limita o guia do YouTube e produz expressões de fontes e movimento no export', () => {
    const output = applyTimelinePatchOperations({ timeline: base(), operations: [{ op: 'apply_cinematic_bookends', plan }], assetsById: new Map() })
    expect(output.diffSummary).toContain('apply_cinematic_bookends(3 camadas)')
    expect(validateYouTubeEndScreen(plan.youtube!, 24, '16:9')).toHaveLength(1)
    const filter = buildEditorExportPlan({ timeline: output.timeline, assets: { audio: { path: 'master.wav', kind: 'audio', hasAudio: true },
      visual: { path: 'camera.mp4', kind: 'video', hasAudio: false } }, width: 640, height: 360, outputPath: 'out.mp4',
      drawtextFontFiles: { georgia: '/fonts/georgia.ttf', 'segoe ui': '/fonts/segoe.ttf' },
    }).filterGraph
    expect(filter).toContain('georgia.ttf')
    expect(filter).toContain('segoe.ttf')
    expect(filter).toContain("alpha='1*min(clip(")
    expect(filter).toContain('h*-0.0600')
  })

  it('exige um parecer editorial vinculado aos recibos que cobrem cada passagem', () => {
    const review = { revision: 3, durationSec: 36, coveredRanges: [{ startSec: 0, endSec: 36 }], uncoveredRanges: [], complete: true,
      method: 'sampled_frames_and_decode' as const, reviewedPreviews: [
        { startSec: 0, endSec: 8, sha256: 'one', inspectedRequestId: 'opening-preview', samples: 5 },
        { startSec: 24, endSec: 36, sha256: 'two', inspectedRequestId: 'ending-preview', samples: 6 },
      ],
    }
    const opening = { verdict: 'approved' as const, note: 'Tipografia legível e passagem musical fluida.', evidenceIds: ['opening-preview'] }
    const ending = { verdict: 'approved' as const, note: 'A cauda e a identificação do artista foram verificadas.', evidenceIds: ['ending-preview'] }
    expect(verifyCinematicBookendJudgment(plan, { opening, ending }, review, 24)).toBe(true)
    expect(verifyCinematicBookendJudgment(plan, { opening, ending: { ...ending, evidenceIds: ['opening-preview'] } }, review, 24)).toBe(false)
    expect(verifyCinematicBookendJudgment(plan, null, review, 24)).toBe(false)
  })

  it('detecta estrutura gráfica repetida e preserva a atribuição vinculada à licença', () => {
    const first = applyCinematicBookends(base(), plan).timeline
    const second = applyCinematicBookends(base(), { ...plan, identity: 'Identidade rebatizada' }).timeline
    const signature = (id: string, timeline: EditorTimeline) => extractTimelineStructuralSignature({ projectId: id, projectName: id, timeline })
    expect(auditEditorialOriginality(signature('a', first), [signature('b', second)]).similarities.map((item) => item.section)).toContain('opening')
    expect(cinematicAttributionText([{ provenanceId: 'a', origin: 'wikimedia_commons', sourceAssetId: '1', url: 'https://example.org/p',
      author: 'Autor', attributionText: 'Autor', license: 'CC BY', title: 'Imagem do acervo', modifications: ['Cor ajustada'],
      commercialUseAllowed: true, attributionRequired: true, usageRestrictions: [], obtainedAt: '2026-12-11', localFilePath: null, sha256: null, narrativePurpose: 'Plano de ambiente',
    }])).toContain('Imagem do acervo · Autor · https://example.org/p · CC BY · Cor ajustada')
  })
})
