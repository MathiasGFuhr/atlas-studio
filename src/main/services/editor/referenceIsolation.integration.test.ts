import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { VisualDependencyGraphState, VisualReferenceDependencyNode } from '../../../shared/aiStudio/visualDependencyEngine'
import type { EditorProject } from '../../../shared/editor/types'

/**
 * Microtarefa 2.1 — Recuperação das referências originais (Fase 2).
 * Prova, com disco real e o resolvedor canônico:
 * 1. Duas produções com grafos distintos resolvem apenas as SUAS referências (isolamento total);
 * 2. O manifesto exposto ao modelo inclui slot, refId, caminho, versão aprovada e SHA-256;
 * 3. Slot ausente é reportado explicitamente (`missingSlots`) e nunca exposto como disponível;
 * 4. Resolução é somente leitura: o grafo de entrada não é mutado.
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
    getVisualDependencyGraph: (runId: string) => {
      const graph = state.graphs.get(runId)
      if (!graph) return null
      return { graph, flowProjectId: null, flowProjectTitle: null, updatedAt: new Date().toISOString() }
    },
    getLatestVisualBible: () => null,
    getProjectOwnerUserId: () => 'local_default',
  },
}))

vi.mock('../../repositories/settingsRepository', () => ({ settingsRepository: { get: () => ({}) } }))
vi.mock('../../repositories/musicRepository', () => ({ musicRepository: { get: () => null } }))
vi.mock('../../repositories/channelRepository', () => ({ channelRepository: { get: () => null, list: () => [] } }))
vi.mock('../../repositories/projectRepository', () => ({ projectRepository: { get: () => null, list: () => [] } }))
vi.mock('../flow/flowSessionArbitrator', () => ({
  acquireFlowSessionLease: async () => ({ release: () => undefined }),
  inspectFlowSessionArbitration: () => null,
}))

let tempRoot = ''
vi.mock('../../paths', () => ({ getUserDataPath: () => tempRoot }))

import { resolveEditorProjectReferences } from './EditorAiDirectorService'
import { buildAgenticChatPrompt } from '../../../shared/editor/agenticChatContext'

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

function seedProject(id: string, name: string, runId: string): EditorProject {
  const project: EditorProject = {
    id,
    name,
    musicName: name,
    channelName: 'Artista',
    timeline: { aspect: '16:9', fps: 30, tracks: [], clips: [], watermarks: [] },
    musicProjectId: null,
    musicTrackId: null,
    channelId: null,
    duration: 180,
    lastExportPath: null,
    createdAt: '2026-12-14T00:00:00.000Z',
    updatedAt: '2026-12-14T00:00:00.000Z',
  }
  state.projects.set(id, project)
  state.runs.push({ id: runId, ownerUserId: 'local_default', editorProjectId: id })
  return project
}

function writeRef(name: string, content: string): string {
  const full = path.join(tempRoot, name)
  fs.mkdirSync(path.dirname(full), { recursive: true })
  fs.writeFileSync(full, content)
  return full
}

beforeEach(() => {
  state.projects.clear()
  state.runs.length = 0
  state.graphs.clear()
  tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-2-1-ref-iso-'))
})

afterEach(() => {
  try {
    fs.rmSync(tempRoot, { recursive: true, force: true })
  } catch {
    /* melhor esforço */
  }
})

describe('2.1 — isolamento e manifesto de referências originais entre duas produções', () => {
  it('produção A não recebe referências de produção B; manifesto inclui versão/SHA; ausências explícitas', () => {
    // Produção A: grafo com cantor, banda e cenário.
    const projA = seedProject('ed-a', 'Produção A', 'run-a')
    const sheetA = writeRef('a-sheet.png', 'A-SHEET-AAAA')
    const bandA = writeRef('a-band.png', 'A-BAND-BBBB')
    const scenarioA = writeRef('a-scenario.png', 'A-SCEN-CCCC')
    const graphA: VisualDependencyGraphState = {
      projectId: projA.id,
      runId: 'run-a',
      schemaVersion: '1.0.0',
      nodes: {},
      scenes: {},
      updatedAt: new Date().toISOString(),
    }
    graphA.nodes['a-sheet'] = makeNode({
      refId: 'a-sheet',
      nodeKind: 'singer_character_sheet',
      roleCategory: 'singer_sheet',
      entityKey: 'person:chan:a',
      currentLocalPath: sheetA,
      currentSha256: 'sha-a-sheet',
      currentVersion: 3,
    })
    graphA.nodes['a-band-sheet'] = makeNode({
      refId: 'a-band-sheet',
      nodeKind: 'permanent_band_identity',
      roleCategory: 'permanent_band_sheet',
      entityKey: 'ensemble:chan:a',
      currentLocalPath: bandA,
      currentSha256: 'sha-a-band',
    })
    graphA.nodes['a-scenario'] = makeNode({
      refId: 'a-scenario',
      nodeKind: 'primary_architecture',
      roleCategory: 'scenario_primary',
      entityKey: 'architecture:proj:a',
      currentLocalPath: scenarioA,
      currentSha256: 'sha-a-scenario',
    })
    state.graphs.set('run-a', graphA)

    // Produção B: grafo com cantor e microfone (sem banda, sem cenário).
    const projB = seedProject('ed-b', 'Produção B', 'run-b')
    const sheetB = writeRef('b-sheet.png', 'B-SHEET-ZZZZ')
    const micB = writeRef('b-mic.png', 'B-MIC-QQQQ')
    const graphB: VisualDependencyGraphState = {
      projectId: projB.id,
      runId: 'run-b',
      schemaVersion: '1.0.0',
      nodes: {},
      scenes: {},
      updatedAt: new Date().toISOString(),
    }
    graphB.nodes['b-sheet'] = makeNode({
      refId: 'b-sheet',
      nodeKind: 'singer_character_sheet',
      roleCategory: 'singer_sheet',
      entityKey: 'person:chan:b',
      currentLocalPath: sheetB,
      currentSha256: 'sha-b-sheet',
      currentVersion: 1,
    })
    graphB.nodes['b-mic'] = makeNode({
      refId: 'b-mic',
      nodeKind: 'vehicle_or_prop',
      roleCategory: 'microphone',
      entityKey: 'prop:proj:b',
      currentLocalPath: micB,
      currentSha256: 'sha-b-mic',
    })
    state.graphs.set('run-b', graphB)

    const beforeA = JSON.stringify(graphA)
    const beforeB = JSON.stringify(graphB)

    const resA = resolveEditorProjectReferences(projA)
    const resB = resolveEditorProjectReferences(projB)

    // 1. Isolamento total: A não vê nada de B e vice-versa.
    expect(resA).not.toBeNull()
    expect(resB).not.toBeNull()
    const refIdsA = resA!.entries.map((e) => e.refId)
    const refIdsB = resB!.entries.map((e) => e.refId)
    expect(refIdsA).toEqual(['a-sheet', 'a-band-sheet', 'a-scenario'])
    expect(refIdsB).toEqual(['b-sheet', 'b-mic'])
    expect(refIdsA.some((id) => refIdsB.includes(id))).toBe(false)
    // Caminhos nunca se misturam.
    expect(resA!.entries.every((e) => !e.path?.includes('b-'))).toBe(true)
    expect(resB!.entries.every((e) => !e.path?.includes('a-'))).toBe(true)

    // 2. Ausências explícitas por produção (B não tem banda/cenário; A não tem microfone).
    expect(resB!.missingSlots).toContain('band_sheet')
    expect(resB!.missingSlots).toContain('scenario_primary')
    expect(resA!.missingSlots).toContain('microphone')
    // Nenhum slot fabricado: B nunca reporta band_sheet como presente.
    expect(resB!.entries.some((e) => e.slot === 'band_sheet')).toBe(false)

    // 3. Manifesto exposto ao modelo inclui versão e SHA quando presentes.
    const promptA = buildAgenticChatPrompt({
      userText: 'Crie B-rolls no Flow com as referências do cantor',
      mode: 'execute',
      autonomyMode: 'autonomous_direction',
      provider: 'claude',
      scopes: ['visual_flow'],
      context: {
        editorProjectId: projA.id,
        mcpProjectId: projA.musicProjectId ?? projA.id,
        runId: 'run-a',
        projectName: projA.name,
        aspect: '16:9',
        fps: 30,
        durationSec: 180,
        timelineVersion: 1,
        visualReferences: resA,
      },
      historyMessages: [],
      mcpAttached: true,
      exposedTools: ['expansion_plan_cinematic_brolls'],
    })
    expect(promptA).toContain('REFERÊNCIAS VISUAIS APROVADAS DA PRODUÇÃO')
    expect(promptA).toContain('a-sheet')
    expect(promptA).toContain('sha-a-sheet')
    expect(promptA).toContain('Slots ainda ausentes')
    expect(promptA).toContain('microphone')

    // 4. Somente leitura: grafos de entrada não foram mutados.
    expect(JSON.stringify(graphA)).toBe(beforeA)
    expect(JSON.stringify(graphB)).toBe(beforeB)
  })

  it('arquivo aprovado ausente no disco aparece como missing e nunca é exposto como path válido', () => {
    const proj = seedProject('ed-c', 'Produção C', 'run-c')
    const graphC: VisualDependencyGraphState = {
      projectId: proj.id,
      runId: 'run-c',
      schemaVersion: '1.0.0',
      nodes: {},
      scenes: {},
      updatedAt: new Date().toISOString(),
    }
    graphC.nodes['c-sheet'] = makeNode({
      refId: 'c-sheet',
      nodeKind: 'singer_character_sheet',
      roleCategory: 'singer_sheet',
      entityKey: 'person:chan:c',
      currentLocalPath: path.join(tempRoot, 'nao-existe.png'),
      currentSha256: 'sha-c',
    })
    state.graphs.set('run-c', graphC)

    const res = resolveEditorProjectReferences(proj)
    expect(res).not.toBeNull()
    const entry = res!.entries.find((e) => e.slot === 'singer_character_sheet')!
    expect(entry.fileStatus).toBe('missing')
    expect(entry.path).toBeNull()
    // Ausência não derruba o resolvedor: restante do grafo continua legível.
    expect(res!.graphFound).toBe(true)
  })
})
