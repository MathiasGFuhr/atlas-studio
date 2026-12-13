import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { VisualDependencyGraphState, VisualReferenceDependencyNode } from '../../../shared/aiStudio/visualDependencyEngine'
import type { EditorProject } from '../../../shared/editor/types'
import { buildOpenCreativeDirectorPrompt } from '../../../shared/creativeEngine/montageLabAndDirector'

/**
 * Fase 02 — Referências Visuais Automáticas ao abrir produção no editor.
 * Testes dedicated do caminho de integração: resolução a partir do grafo persistido,
 * probe de disco real, enriquecimento das entradas legadas e contexto do AI Director.
 */

const state = vi.hoisted(() => ({
  projects: new Map<string, EditorProject>(),
  runs: [] as Array<{ id: string; ownerUserId?: string; editorProjectId?: string | null; projectId?: string }>,
  graphs: new Map<string, VisualDependencyGraphState>(),
}))

vi.mock('../../repositories/editorRepository', () => ({
  editorRepository: {
    getProject: (id: string) => state.projects.get(id) ?? null,
    listAssets: () => [],
    updateProject: () => null,
  },
}))

vi.mock('../../repositories/aiStudioRepository', () => ({
  aiStudioRepository: {
    listAllRuns: () => state.runs,
    listStoryboardScenes: () => [],
    getVisualDependencyGraph: (runId: string, ownerUserId = 'local_default') => {
      const graph = state.graphs.get(runId)
      if (!graph) return null
      void ownerUserId
      return { graph, flowProjectId: null, flowProjectTitle: null, updatedAt: new Date().toISOString() }
    },
    getLatestVisualBible: () => null,
    getProjectOwnerUserId: () => 'local_default',
  },
}))

vi.mock('../../repositories/settingsRepository', () => ({
  settingsRepository: {
    get: () => ({}),
  },
}))

// Repositórios auxiliares tocados transitivamente pelo serviço do Diretor IA no caminho testado.
vi.mock('../../repositories/channelRepository', () => ({
  channelRepository: {
    get: () => null,
    list: () => [],
  },
}))

vi.mock('../../repositories/projectRepository', () => ({
  projectRepository: {
    get: () => null,
    list: () => [],
  },
}))

vi.mock('../flow/flowSessionArbitrator', () => ({
  acquireFlowSessionLease: async () => ({ release: () => undefined }),
  inspectFlowSessionArbitration: () => null,
}))

vi.mock('../../repositories/musicRepository', () => ({
  musicRepository: {
    get: () => null,
  },
}))

import { resolveEditorProjectReferences, resolveLinkedAiStudioRunForEditorProject } from './EditorAiDirectorService'

let tempDir = ''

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
    currentVersion: 1,
    currentLocalPath: null,
    currentRelativePath: null,
    currentSha256: null,
    currentFileSize: null,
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

function seedProject(overrides: Partial<EditorProject> = {}): EditorProject {
  const project: EditorProject = {
    id: 'ed-fase02',
    name: 'Produção Fase 02',
    timeline: { aspect: '16:9', fps: 30, tracks: [], clips: [], watermarks: [] },
    musicProjectId: null,
    musicTrackId: null,
    channelId: null,
    duration: 0,
    lastExportPath: null,
    createdAt: '2026-12-13T00:00:00.000Z',
    updatedAt: '2026-12-13T00:00:00.000Z',
    ...overrides,
  }
  state.projects.set(project.id, project)
  return project
}

function writeRefFile(name: string, content = 'x'.repeat(64)): string {
  const full = path.join(tempDir, name)
  fs.mkdirSync(path.dirname(full), { recursive: true })
  fs.writeFileSync(full, content)
  return full
}

beforeEach(() => {
  state.projects.clear()
  state.runs.length = 0
  state.graphs.clear()
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-fase02-'))
})

afterEach(() => {
  try {
    fs.rmSync(tempDir, { recursive: true, force: true })
  } catch {
    /* melhor esforço */
  }
})

describe('Fase 02 — referências automáticas ao abrir produção no editor', () => {
  it('resolveLinkedAiStudioRunForEditorProject encontra a produção vinculada pelo editorProjectId', () => {
    state.runs.push({ id: 'run-f02', ownerUserId: 'user-1', editorProjectId: 'ed-fase02' })
    const project = seedProject()
    expect(resolveLinkedAiStudioRunForEditorProject(project)).toEqual({ runId: 'run-f02', ownerUserId: 'user-1' })
  })

  it('resolveLinkedAiStudioRunForEditorProject retorna null para projeto independente (sem mistura de produção)', () => {
    state.runs.push({ id: 'run-outro', ownerUserId: 'u', editorProjectId: 'outro-projeto' })
    const project = seedProject()
    expect(resolveLinkedAiStudioRunForEditorProject(project)).toBeNull()
    expect(resolveEditorProjectReferences(project)).toBeNull()
  })

  it('resolveEditorProjectReferences recupera Cantor, Banda, Cenário, Microfone e Master Reference do grafo real', () => {
    state.runs.push({ id: 'run-f02', ownerUserId: 'user-1', editorProjectId: 'ed-fase02' })
    const project = seedProject()
    const sheetPath = writeRefFile('sheet.png')
    const bandPath = writeRefFile('bandsheet.png')
    const scenarioPath = writeRefFile('cenario.png')
    const micPath = writeRefFile('microfone.png')
    const masterPath = writeRefFile('master.png')
    const graph: VisualDependencyGraphState = {
      projectId: project.id,
      runId: 'run-f02',
      schemaVersion: '1.0.0',
      nodes: {},
      scenes: {},
      updatedAt: new Date().toISOString(),
    }
    const nodes: VisualReferenceDependencyNode[] = [
      makeNode({ refId: 'perm-cantor-x', nodeKind: 'permanent_singer_identity', roleCategory: 'permanent_identity', entityKey: 'person:chan:cantor' }),
      makeNode({ refId: 'ref-02-cantor-character-sheet', nodeKind: 'singer_character_sheet', roleCategory: 'singer_sheet', entityKey: 'person:chan:cantor', currentLocalPath: sheetPath }),
      makeNode({ refId: 'perm-banda-sheet', nodeKind: 'permanent_band_identity', roleCategory: 'permanent_band_sheet', entityKey: 'ensemble:chan:banda', currentLocalPath: bandPath }),
      makeNode({ refId: 'ref-03-banda', nodeKind: 'band_ensemble', roleCategory: 'band_ensemble', entityKey: 'ensemble:chan:banda', currentLocalPath: bandPath }),
      makeNode({ refId: 'ref-cenario-principal', nodeKind: 'primary_architecture', roleCategory: 'scenario_primary', entityKey: 'architecture:proj:principal', currentLocalPath: scenarioPath }),
      makeNode({ refId: 'ref-microfone', nodeKind: 'vehicle_or_prop', roleCategory: 'microphone', entityKey: 'prop:proj:microfone', currentLocalPath: micPath }),
      makeNode({ refId: 'ref-plano-geral-palco', nodeKind: 'stage_master_composition', roleCategory: 'stage_wide_shot', entityKey: 'stage_composition:proj:master', currentLocalPath: masterPath }),
    ]
    for (const n of nodes) graph.nodes[n.refId] = n
    state.graphs.set('run-f02', graph)

    const resolution = resolveEditorProjectReferences(project)
    expect(resolution).not.toBeNull()
    expect(resolution!.graphFound).toBe(true)
    // Este grafo dedicado não inclui nós de perspectiva arquitetônica complementar (slot opcional por produção).
    expect(resolution!.missingSlots).toEqual(['scenario_perspective'])
    const slots = resolution!.entries.map((e) => e.slot)
    expect(slots).toEqual([
      'singer_character_sheet',
      'band_sheet',
      'band_ensemble',
      'scenario_primary',
      'microphone',
      'stage_master_reference',
    ])
    for (const entry of resolution!.entries) {
      expect(entry.path).toBeTruthy()
      expect(fs.existsSync(entry.path!)).toBe(true)
      expect(entry.fileSize).toBe(64)
      expect(entry.approved).toBe(true)
    }
    expect(resolution!.entries.find((e) => e.slot === 'band_sheet')!.path).toBe(bandPath)
  })

  it('arquivo ausente no disco é reportado como missing e nunca exposto como referência disponível', () => {
    state.runs.push({ id: 'run-f02', ownerUserId: 'user-1', editorProjectId: 'ed-fase02' })
    const project = seedProject()
    const graph: VisualDependencyGraphState = {
      projectId: project.id,
      runId: 'run-f02',
      schemaVersion: '1.0.0',
      nodes: {},
      scenes: {},
      updatedAt: new Date().toISOString(),
    }
    graph.nodes['ref-02-cantor-character-sheet'] = makeNode({
      refId: 'ref-02-cantor-character-sheet',
      nodeKind: 'singer_character_sheet',
      currentLocalPath: path.join(tempDir, 'nao-existe.png'),
    })
    state.graphs.set('run-f02', graph)
    const resolution = resolveEditorProjectReferences(project)
    expect(resolution).not.toBeNull()
    const entry = resolution!.entries.find((e) => e.slot === 'singer_character_sheet')!
    expect(entry.fileStatus).toBe('missing')
    expect(entry.path).toBeNull()
  })

  it('buildOpenCreativeDirectorPrompt expõe as referências aprovadas com caminhos, versões e hashes', () => {
    const sheetPath = writeRefFile('sheet.png')
    const resolution = {
      projectId: 'ed-fase02',
      runId: 'run-f02',
      graphFound: true,
      graphValid: true,
      missingSlots: ['microfone'] as string[],
      entries: [
        {
          slot: 'singer_character_sheet' as const,
          refId: 'ref-02-cantor-character-sheet',
          label: 'Prancha 3 ângulos',
          nodeKind: 'singer_character_sheet' as const,
          roleCategory: 'singer_sheet',
          entityKey: 'person:chan:cantor',
          path: sheetPath,
          fileStatus: 'present' as const,
          approvedVersion: 2,
          sha256: 'deadbeef',
          fileSize: 64,
          approved: true,
          lockedForProduction: true,
          approvalSource: 'human' as const,
          latestVisualQcInspectedVersion: null,
        },
      ],
    }
    const prompt = buildOpenCreativeDirectorPrompt({
      projectName: 'Produção Fase 02',
      provider: 'antigravity',
      brief: {} as never,
      musicalMap: { estimatedBpm: 0, overallEnergyProfile: '', sections: [], dynamicEvents: [], downbeats: [], breathPauses: [], antiMechanicalBeatCutPolicy: '' } as never,
      mediaPackage: { aiWatchedRawVideoDirectly: false, deliveryMode: 'summary', epistemicDisclosure: '', structuredClipSummaries: [] } as never,
      continuity: { continuityScore: 1, issues: [] } as never,
      memoryDiagnosis: { analyzedProductionsCount: 0, identityAnchorsToPreserve: [], avoidRepeatingEffects: [], avoidRepeatingTransitions: [], avoidRepeatingTitleTemplates: [], avoidRepeatingOpeningPatterns: [], avoidRepeatingEndingPatterns: [], repetitionAlerts: [] } as never,
      toolkitSnapshot: { tools: [], renderEngines: [], mcps: [], externalServices: [] } as never,
      timeline: { aspect: '16:9', fps: 30, tracks: [], clips: [], watermarks: [] },
      projectReferences: resolution,
    })
    expect(prompt).toContain('approvedVisualReferences')
    expect(prompt).toContain(sheetPath.replace(/\\/g, '\\\\'))
    expect(prompt).toContain('ref-02-cantor-character-sheet')
    expect(prompt).toContain('deadbeef')
  })
})