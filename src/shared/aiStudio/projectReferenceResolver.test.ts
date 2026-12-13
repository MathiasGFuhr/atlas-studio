import { describe, expect, it } from 'vitest'
import {
  resolveProjectVisualReferences,
  type ProjectReferenceFileProbe,
} from './projectReferenceResolver'
import type {
  VisualDependencyGraphState,
  VisualReferenceDependencyNode,
} from './visualDependencyEngine'

/**
 * Fase 02 — Referências Visuais Automáticas (ProjectReferenceResolver).
 * Testes dedicated: resolução determinística dos 5 slots canônicos, aprovação/lock,
 * ausência de arquivo, não mistura de projetos e ausência de gravação.
 */

function makeNode(overrides: Partial<VisualReferenceDependencyNode> & { refId: string }): VisualReferenceDependencyNode {
  return {
    bracketTag: null,
    label: overrides.refId,
    chainKind: 'singer_chain',
    nodeKind: 'singer_character_sheet',
    entityKey: `entity:${overrides.refId}`,
    upstreamRefIds: [],
    dependentRefIds: [],
    dependentSceneIds: [],
    status: 'approved',
    visuallyApprovedByHuman: true,
    lockedByHuman: true,
    lockedForProduction: true,
    approvalSource: 'human',
    currentVersion: 2,
    currentLocalPath: null,
    currentRelativePath: null,
    currentSha256: 'abc123',
    currentFileSize: 1024,
    currentMimeType: 'image/png',
    flowImageMetaId: null,
    externalJobId: null,
    sourceOrigins: [],
    versionHistory: [],
    staleUpstream: false,
    staleNotices: [],
    updatedAt: new Date().toISOString(),
    ...overrides,
  } as VisualReferenceDependencyNode
}

function makeGraph(nodes: VisualReferenceDependencyNode[]): VisualDependencyGraphState {
  const byId: Record<string, VisualReferenceDependencyNode> = {}
  for (const node of nodes) byId[node.refId] = node
  return {
    projectId: 'proj-1',
    runId: 'run-1',
    schemaVersion: '1.0.0',
    nodes: byId,
    scenes: {},
    updatedAt: new Date().toISOString(),
  }
}

const probePresent: ProjectReferenceFileProbe = (p) => (p.startsWith('C:\\sumiu') ? probeMissing(p) : { status: 'present', sha256: null, size: 2048 })
const probeMissing: ProjectReferenceFileProbe = () => ({ status: 'missing', sha256: null, size: null })

function fullProductionGraph(): VisualDependencyGraphState {
  return makeGraph([
    makeNode({ refId: 'perm-cantor-x', nodeKind: 'permanent_singer_identity', roleCategory: 'permanent_identity', entityKey: 'person:chan:cantor' }),
    makeNode({ refId: 'ref-01-cantor', nodeKind: 'singer_wardrobe', roleCategory: 'singer_look', entityKey: 'person:chan:cantor' }),
    makeNode({ refId: 'ref-02-cantor-character-sheet', nodeKind: 'singer_character_sheet', roleCategory: 'singer_sheet', entityKey: 'person:chan:cantor', currentLocalPath: 'C:\\refs\\sheet.png' }),
    makeNode({ refId: 'perm-banda-sheet', nodeKind: 'permanent_band_identity', roleCategory: 'permanent_band_sheet', entityKey: 'ensemble:chan:banda', currentLocalPath: 'C:\\refs\\bandsheet.png' }),
    makeNode({ refId: 'ref-03-banda', nodeKind: 'band_ensemble', roleCategory: 'band_ensemble', entityKey: 'ensemble:chan:banda', currentLocalPath: 'C:\\refs\\banda.png' }),
    makeNode({ refId: 'ref-cenario-principal', nodeKind: 'primary_architecture', roleCategory: 'scenario_primary', entityKey: 'architecture:proj:principal', currentLocalPath: 'C:\\refs\\cenario.png' }),
    makeNode({ refId: 'ref-microfone', nodeKind: 'vehicle_or_prop', roleCategory: 'microphone', entityKey: 'prop:proj:microfone', currentLocalPath: 'C:\\refs\\mic.png' }),
    makeNode({ refId: 'ref-plano-geral-palco', nodeKind: 'stage_master_composition', roleCategory: 'stage_wide_shot', entityKey: 'stage_composition:proj:master', currentLocalPath: 'C:\\refs\\master.png' }),
  ])
}

describe('resolveProjectVisualReferences — Fase 02', () => {
  it('resolve os 5 slots canônicos de uma produção completa', () => {
    const result = resolveProjectVisualReferences({
      projectId: 'proj-1',
      runId: 'run-1',
      graph: fullProductionGraph(),
      probe: probePresent,
    })
    expect(result.graphFound).toBe(true)
    expect(result.entries.map((e) => e.slot)).toEqual([
      'singer_character_sheet',
      'band_sheet',
      'band_ensemble',
      'scenario_primary',
      'microphone',
      'stage_master_reference',
    ])
    // Perspectiva complementar é slot opcional por produção; este grafo não a inclui.
    expect(result.missingSlots).toEqual(['scenario_perspective'])
    const sheet = result.entries.find((e) => e.slot === 'singer_character_sheet')!
    expect(sheet.path).toBe('C:\\refs\\sheet.png')
    expect(sheet.approved).toBe(true)
    expect(sheet.lockedForProduction).toBe(true)
    expect(sheet.approvedVersion).toBe(2)
  })

  it('não mistura grafos: resolução usa exatamente o grafo dado (um run por produção)', () => {
    const graphA = makeGraph([makeNode({ refId: 'ref-02-cantor-character-sheet', nodeKind: 'singer_character_sheet', currentLocalPath: 'A:\\a.png' })])
    const graphB = makeGraph([makeNode({ refId: 'ref-02-cantor-character-sheet', nodeKind: 'singer_character_sheet', currentLocalPath: 'B:\\b.png' })])
    const a = resolveProjectVisualReferences({ projectId: 'proj-a', runId: 'run-a', graph: graphA, probe: probePresent })
    const b = resolveProjectVisualReferences({ projectId: 'proj-b', runId: 'run-b', graph: graphB, probe: probePresent })
    expect(a.entries[0]!.path).toBe('A:\\a.png')
    expect(b.entries[0]!.path).toBe('B:\\b.png')
  })

  it('sem grafo: entrada vazia, graphFound=false, todos os slots ausentes', () => {
    const result = resolveProjectVisualReferences({ projectId: 'proj-x', runId: null, graph: null, probe: probePresent })
    expect(result.graphFound).toBe(false)
    expect(result.entries).toEqual([])
    expect(result.missingSlots).toHaveLength(7)
  })

  it('nó aprovado com arquivo ausente no disco: fileStatus=missing e path=null (nunca exposto como disponível)', () => {
    const graph = makeGraph([
      makeNode({ refId: 'ref-02-cantor-character-sheet', nodeKind: 'singer_character_sheet', currentLocalPath: 'C:\\sumiu.png' }),
    ])
    const result = resolveProjectVisualReferences({ projectId: 'p', runId: 'r', graph, probe: probeMissing })
    const entry = result.entries.find((e) => e.slot === 'singer_character_sheet')!
    expect(entry.fileStatus).toBe('missing')
    expect(entry.path).toBeNull()
    expect(entry.approved).toBe(true) // aprovação do nó não é alterada pela ausência de arquivo
  })

  it('produção sem BandSheet consolidada: banda resolve para band_ensemble, band_sheet fica ausente', () => {
    const graph = makeGraph([
      makeNode({ refId: 'perm-musico-1', nodeKind: 'permanent_band_identity', roleCategory: 'permanent_identity', entityKey: 'person:chan:m1' }),
      makeNode({ refId: 'ref-03-banda', nodeKind: 'band_ensemble', roleCategory: 'band_ensemble', entityKey: 'ensemble:chan:banda', currentLocalPath: 'C:\\b.png' }),
    ])
    const result = resolveProjectVisualReferences({ projectId: 'p', runId: 'r', graph, probe: probePresent })
    expect(result.missingSlots).toContain('band_sheet')
    expect(result.entries.find((e) => e.slot === 'band_ensemble')!.nodeKind).toBe('band_ensemble')
  })

  it('produção sem CharacterSheet da produção: identidade permanente oficial do cantor cobre o slot', () => {
    const graph = makeGraph([
      makeNode({ refId: 'perm-cantor-x', nodeKind: 'permanent_singer_identity', roleCategory: 'permanent_identity', entityKey: 'person:chan:cantor', status: 'permanent_registered', currentLocalPath: 'C:\\perm.png' }),
    ])
    const result = resolveProjectVisualReferences({ projectId: 'p', runId: 'r', graph, probe: probePresent })
    const entry = result.entries.find((e) => e.slot === 'singer_character_sheet')!
    expect(entry.refId).toBe('perm-cantor-x')
    expect(entry.approved).toBe(true)
  })

  it('nós não aprovados não são expostos como referência aprovada (fail-closed)', () => {
    const graph = makeGraph([
      makeNode({ refId: 'ref-02-cantor-character-sheet', nodeKind: 'singer_character_sheet', status: 'generated_pending_human_review', visuallyApprovedByHuman: false, lockedByHuman: false, lockedForProduction: false, approvalSource: null, currentLocalPath: 'C:\\pendente.png' }),
    ])
    const result = resolveProjectVisualReferences({ projectId: 'p', runId: 'r', graph, probe: probePresent })
    const entry = result.entries.find((e) => e.slot === 'singer_character_sheet')!
    expect(entry.approved).toBe(false)
    expect(entry.lockedForProduction).toBe(false)
  })

  it('não duplica imagens: uma entrada canônica por slot mesmo com múltiplos nós da mesma entidade', () => {
    const graph = makeGraph([
      makeNode({ refId: 'ref-02-cantor-character-sheet', nodeKind: 'singer_character_sheet', entityKey: 'person:chan:cantor', currentLocalPath: 'C:\\sheet.png' }),
      makeNode({ refId: 'ref-cenario-persp-1', nodeKind: 'complementary_architecture', roleCategory: 'scenario_perspective', entityKey: 'architecture:proj:principal', currentLocalPath: 'C:\\p1.png' }),
      makeNode({ refId: 'ref-cenario-persp-2', nodeKind: 'complementary_architecture', roleCategory: 'scenario_perspective', entityKey: 'architecture:proj:principal', currentLocalPath: 'C:\\p2.png' }),
      makeNode({ refId: 'ref-cenario-principal', nodeKind: 'primary_architecture', roleCategory: 'scenario_primary', entityKey: 'architecture:proj:principal', currentLocalPath: 'C:\\principal.png' }),
    ])
    const result = resolveProjectVisualReferences({ projectId: 'p', runId: 'r', graph, probe: probePresent })
    expect(result.entries.filter((e) => e.slot === 'scenario_primary')).toHaveLength(1)
    expect(result.entries.filter((e) => e.slot === 'singer_character_sheet')).toHaveLength(1)
    // Perspectivas complementares são mantidas como entradas próprias (não fundidas com a principal).
    expect(result.entries.filter((e) => e.slot === 'scenario_perspective')).toHaveLength(2)
  })

  it('limita perspectivas quando maxScenarioPerspectives é informado', () => {
    const graph = makeGraph([
      makeNode({ refId: 'ref-cenario-persp-1', nodeKind: 'complementary_architecture', roleCategory: 'scenario_perspective', currentLocalPath: 'C:\\p1.png' }),
      makeNode({ refId: 'ref-cenario-persp-2', nodeKind: 'complementary_architecture', roleCategory: 'scenario_perspective', currentLocalPath: 'C:\\p2.png' }),
      makeNode({ refId: 'ref-cenario-persp-3', nodeKind: 'complementary_architecture', roleCategory: 'scenario_perspective', currentLocalPath: 'C:\\p3.png' }),
    ])
    const result = resolveProjectVisualReferences({ projectId: 'p', runId: 'r', graph, probe: probePresent, maxScenarioPerspectives: 2 })
    expect(result.entries.filter((e) => e.slot === 'scenario_perspective')).toHaveLength(2)
  })

  it('sha256 e versão aprovada são propagados do grafo sem alteração (somente leitura)', () => {
    const node = makeNode({
      refId: 'ref-02-cantor-character-sheet',
      nodeKind: 'singer_character_sheet',
      currentLocalPath: 'C:\\sheet.png',
      currentSha256: 'deadbeef',
      currentVersion: 3,
      versionHistory: [
        { version: 1, localPath: 'C:\\v1.png', relativePath: null, sha256: 'v1', fileSize: 1, mimeType: 'image/png', flowImageMetaId: null, externalJobId: null, flowProjectId: null, modelUsed: null, promptUsed: '', creditsUsed: null, sourceOrigins: [], generatedAt: '' },
        { version: 2, localPath: 'C:\\v2.png', relativePath: null, sha256: 'v2', fileSize: 1, mimeType: 'image/png', flowImageMetaId: null, externalJobId: null, flowProjectId: null, modelUsed: null, promptUsed: '', creditsUsed: null, sourceOrigins: [], generatedAt: '' },
      ],
    })
    const graph = makeGraph([node])
    const before = JSON.stringify(graph)
    const result = resolveProjectVisualReferences({ projectId: 'p', runId: 'r', graph, probe: probePresent })
    expect(JSON.stringify(graph)).toBe(before) // nenhum byte do grafo de entrada foi alterado
    const entry = result.entries.find((e) => e.slot === 'singer_character_sheet')!
    expect(entry.sha256).toBe('deadbeef')
    expect(entry.approvedVersion).toBe(3)
  })

  it('identidades individuais de músicos caem em band_ensemble e não fabricam band_sheet', () => {
    const graph = makeGraph([
      makeNode({ refId: 'perm-musico-bateria', nodeKind: 'permanent_band_identity', roleCategory: 'permanent_identity', entityKey: 'person:chan:m2' }),
      makeNode({ refId: 'ref-banda-01-guitarra', nodeKind: 'musician_wardrobe', roleCategory: 'band_member_look', entityKey: 'person:chan:m1' }),
    ])
    const result = resolveProjectVisualReferences({ projectId: 'p', runId: 'r', graph, probe: probePresent })
    expect(result.missingSlots).toContain('band_sheet')
    expect(result.entries.every((e) => e.slot !== 'band_sheet')).toBe(true)
  })
})