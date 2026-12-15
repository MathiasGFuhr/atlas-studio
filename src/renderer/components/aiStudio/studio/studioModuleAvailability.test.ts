import { describe, expect, it } from 'vitest'
import type { AiStudioIpcWorkspaceSnapshot } from '@shared/aiStudio/ipcTypes'
import { getStudioModuleAvailability } from './studioDomain'

function makeBaseSnapshot(overrides: Partial<AiStudioIpcWorkspaceSnapshot> = {}): AiStudioIpcWorkspaceSnapshot {
  return {
    run: {
      id: 'run-seq-1',
      ownerUserId: 'local_default',
      projectId: 'proj-seq-1',
      projectName: 'Leão de Judá',
      channelId: 'ch-1',
      channelName: 'Marcio Brandao',
      musicTrackId: 'track-1',
      status: 'analyzing',
      productionState: 'analyzing',
      autonomyLevel: 'autonomous_bounded',
      requestedFormat: 'live_show',
      aspectRatio: '16:9',
      sceneGenerationMode: 'automatic',
      referenceGenerationMode: 'automatic',
      approvedConceptId: null,
      editorProjectId: null,
      workspaceFolderPath: null,
      sunoStyle: null,
      userCreativeNotes: null,
      imageModel: 'Nano Banana 3',
      brollModel: 'Veo 3.1 - Lite [Lower Priority]',
      lipsyncWorkflowPreset: 'ltx-2.3-hq-a',
      createdAt: '2026-12-15T18:00:00.000Z',
      updatedAt: '2026-12-15T18:00:00.000Z',
      productionConfig: null,
    } as unknown as AiStudioIpcWorkspaceSnapshot['run'],
    track: null,
    musicAnalysisProgress: { stage: 'analyzing', percent: 30 } as unknown as AiStudioIpcWorkspaceSnapshot['musicAnalysisProgress'],
    concepts: [],
    visualBible: null,
    dependencyGraph: null,
    referenceBatch: null,
    storyboardScenes: [],
    storyboardPlanning: null,
    sceneFrameBatch: null,
    comfySceneBatch: null,
    sceneAssets: [],
    asyncJobs: [],
    generationReferenceAudits: [],
    activeOperations: [],
    editorProject: null,
    approvals: [],
    diagnostics: [],
    ...overrides,
  } as unknown as AiStudioIpcWorkspaceSnapshot
}

describe('getStudioModuleAvailability — travamento sequencial das abas do Clipe com IA', () => {
  it('durante Análise Musical (7%), libera apenas Visão Geral e Análise Musical e trava todas as etapas seguintes', () => {
    const snap = makeBaseSnapshot()
    const avail = getStudioModuleAvailability(snap)

    expect(avail.overview.unlocked).toBe(true)
    expect(avail.music.unlocked).toBe(true)
    expect(avail.direction.unlocked).toBe(false)
    expect(avail.direction.lockReason).toMatch(/Análise Musical/i)
    expect(avail.references.unlocked).toBe(false)
    expect(avail.storyboard.unlocked).toBe(false)
    expect(avail.flow_kit.unlocked).toBe(false)
    expect(avail.production.unlocked).toBe(false)
    expect(avail.editing.unlocked).toBe(false)
    expect(avail.export.unlocked).toBe(false)
  })

  it('quando a Análise Musical termina, libera Direção Criativa mantendo Referências/Storyboard/Produção/Edição/Exportação travadas', () => {
    const snap = makeBaseSnapshot({
      run: {
        ...makeBaseSnapshot().run,
        status: 'proposals_ready',
        productionState: 'concept_review',
      },
      track: {
        id: 'track-1',
        duration: 230,
        captions: [],
        cuts: [{ id: 'c1', startSec: 0, endSec: 15 }],
      } as unknown as AiStudioIpcWorkspaceSnapshot['track'],
      musicAnalysisProgress: { stage: 'completed', percent: 100 } as unknown as AiStudioIpcWorkspaceSnapshot['musicAnalysisProgress'],
    })
    const avail = getStudioModuleAvailability(snap)

    expect(avail.direction.unlocked).toBe(true)
    expect(avail.references.unlocked).toBe(false)
    expect(avail.storyboard.unlocked).toBe(false)
    expect(avail.production.unlocked).toBe(false)
    expect(avail.editing.unlocked).toBe(false)
    expect(avail.export.unlocked).toBe(false)
  })

  it('com Bíblia Visual e referências obrigatórias pendentes, libera Referências e Criar no Flow, mas mantém Storyboard travado até aprovar as obrigatórias', () => {
    const snap = makeBaseSnapshot({
      run: { ...makeBaseSnapshot().run, status: 'planning', productionState: 'reference_review' },
      track: { id: 'track-1', duration: 230, captions: [], cuts: [{ id: 'c1' }] } as unknown as AiStudioIpcWorkspaceSnapshot['track'],
      musicAnalysisProgress: { stage: 'completed', percent: 100 } as unknown as AiStudioIpcWorkspaceSnapshot['musicAnalysisProgress'],
      visualBible: { id: 'vb-1', version: 1 } as unknown as AiStudioIpcWorkspaceSnapshot['visualBible'],
      dependencyGraph: {
        graph: {
          nodes: {
            'ref-cantor': { refId: 'ref-cantor', label: 'Cantor', nodeKind: 'singer_character_sheet', status: 'approved', optional: false },
            'ref-palco': { refId: 'ref-palco', label: 'Palco', nodeKind: 'stage_master_composition', status: 'planned', optional: false },
          },
        },
      } as unknown as AiStudioIpcWorkspaceSnapshot['dependencyGraph'],
    })
    const avail = getStudioModuleAvailability(snap)

    expect(avail.references.unlocked).toBe(true)
    expect(avail.flow_kit.unlocked).toBe(true)
    expect(avail.storyboard.unlocked).toBe(false)
    expect(avail.storyboard.lockReason).toContain('1/2')
    expect(avail.production.unlocked).toBe(false)
  })

  it('quando todas as referências obrigatórias são aprovadas, libera Storyboard; com cenas libera Produção; com projeto do editor libera Edição e Exportação', () => {
    const snap = makeBaseSnapshot({
      run: { ...makeBaseSnapshot().run, status: 'producing', productionState: 'generating' },
      track: { id: 'track-1', duration: 230, captions: [], cuts: [{ id: 'c1' }] } as unknown as AiStudioIpcWorkspaceSnapshot['track'],
      musicAnalysisProgress: { stage: 'completed', percent: 100 } as unknown as AiStudioIpcWorkspaceSnapshot['musicAnalysisProgress'],
      visualBible: { id: 'vb-1', version: 1 } as unknown as AiStudioIpcWorkspaceSnapshot['visualBible'],
      dependencyGraph: {
        graph: {
          nodes: {
            'ref-cantor': { refId: 'ref-cantor', label: 'Cantor', nodeKind: 'singer_character_sheet', status: 'approved', optional: false },
          },
        },
      } as unknown as AiStudioIpcWorkspaceSnapshot['dependencyGraph'],
      storyboardScenes: [{ id: 'sc-1', sceneNumber: 1 }] as unknown as AiStudioIpcWorkspaceSnapshot['storyboardScenes'],
      editorProject: { id: 'ed-1', name: 'Leão de Judá' } as unknown as AiStudioIpcWorkspaceSnapshot['editorProject'],
    })
    const avail = getStudioModuleAvailability(snap)

    expect(avail.storyboard.unlocked).toBe(true)
    expect(avail.production.unlocked).toBe(true)
    expect(avail.editing.unlocked).toBe(true)
    expect(avail.export.unlocked).toBe(true)
  })
})
