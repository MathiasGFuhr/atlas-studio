import fs from 'node:fs'
import path from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppDatabase } from '../../db/database'
import { ATLAS_MCP_TOOL_DESCRIPTORS } from '../../../shared/aiStudio/contracts'
import { ATLAS_ACTION_CATALOG } from '../../../shared/chat/actionCatalog'

let activeDb: AppDatabase
const mocks = vi.hoisted(() => ({ broker: vi.fn() }))
vi.mock('../../db/database', () => ({ getDb: () => activeDb, requestDatabasePersistSoon: () => true }))
vi.mock('../aiStudio/mcp/atlasCentralBroker', () => ({ getActiveElectronCentralBroker: mocks.broker }))
import { createIsolatedTestDb } from '../aiStudio/aiStudioTestDb'
import { setNeuralEnabled, setNeuralFeature } from './NeuralAccessPolicy'
import { NEURAL_ACTION_SPECS } from '../../../shared/neural/productionActions'
import { AI_STEPS_NOT_EXPOSED, LEGACY_COVERAGE, MCP_COVERAGE } from './families/studioCoverage'
import { getNeuralCapabilityCatalog, neuralCapabilityEntries, renderNeuralCoverage, resolveNeuralCoverage } from './NeuralCapabilityCatalog'

const owner = 'owner-a'
describe('Neural capability catalogue (inventory, not admission)', () => {
  beforeEach(async () => {
    activeDb = await createIsolatedTestDb()
    mocks.broker.mockReturnValue(null)
    setNeuralEnabled(owner, { expectedAccountId: owner, enabled: true })
  })

  it('gates by authenticated owner and opt-in before accessing broker', () => {
    expect(() => getNeuralCapabilityCatalog('another-owner', owner)).toThrow()
    expect(() => getNeuralCapabilityCatalog('local_default', 'local_default')).toThrow()
    setNeuralEnabled(owner, { expectedAccountId: owner, enabled: false })
    expect(() => getNeuralCapabilityCatalog(owner, owner)).toThrow()
    expect(mocks.broker).not.toHaveBeenCalled()
  })
  it('uses actual canonical descriptors; no legacy action or paid operation admitted', () => {
    const result = getNeuralCapabilityCatalog(owner, owner)
    expect(result.contextEnabled).toBe(false)
    expect(result.brokerAvailable).toBe(false)
    expect(result.entries.filter(entry => entry.source === 'mcp').map(entry => entry.id)).toEqual(ATLAS_MCP_TOOL_DESCRIPTORS.map(d => d.name))
    expect(result.entries.filter(entry => entry.source === 'legacy_chat').map(entry => entry.id)).toEqual(ATLAS_ACTION_CATALOG.map(d => d.name))
    expect(result.entries.filter(entry => entry.mode === 'read' && entry.source==='mcp').map(entry => entry.id)).toEqual(['get_project','get_timeline','get_visual_dependency_graph'])
    expect(result.entries.filter(entry => entry.mode === 'review' && entry.source==='mcp').map(entry => [entry.id,entry.cost])).toEqual([['timeline_apply_patch','local_free']])
    expect(result.entries.filter(entry => entry.source === 'legacy_chat').every(entry => entry.mode === 'blocked')).toBe(true)
    expect(result.entries.filter(entry => entry.cost === 'paid' && entry.source!=='neural_production').every(entry => entry.mode === 'blocked')).toBe(true)
    expect(result.entries.filter(entry=>entry.source==='neural_production' && entry.mode==='read')).toHaveLength(5)
    expect(result.entries.filter(entry=>entry.source==='neural_production' && entry.mode==='review').map(entry=>entry.id)).toEqual(NEURAL_ACTION_SPECS.map(spec=>spec.kind))
    expect(result.entries.find(entry=>entry.source==='neural_production'&&entry.id==='generate_flow_reference')?.cost).toBe('paid')
    expect(result.entries.find(entry => entry.id === 'preview_cut_plan')?.mode).toBe('blocked')
    expect(result.entries.find(entry => entry.id === 'timeline_list_snapshots')?.mode).toBe('blocked')
    expect(result.entries.every(entry => !('inputJsonSchema' in entry))).toBe(true)
    expect(result.entries.every(entry => !('inputSchema' in entry))).toBe(true)
  })
  it('reports only current context consent and main IPC broker — never an execution grant', () => {
    setNeuralFeature(owner, { expectedAccountId: owner, feature: 'context', enabled: true })
    mocks.broker.mockReturnValue({ ownerKind: 'electron_main', url: 'ipc:/tmp/MUST-NOT-SERIALIZE' })
    const result = getNeuralCapabilityCatalog(owner, owner)
    expect(result.contextEnabled).toBe(true)
    expect(result.brokerAvailable).toBe(true)
    expect(JSON.stringify(result)).not.toContain('MUST-NOT-SERIALIZE')
    mocks.broker.mockReturnValue({ ownerKind: 'standalone', url: 'ipc:/tmp/other' })
    expect(getNeuralCapabilityCatalog(owner, owner).brokerAvailable).toBe(false)
    mocks.broker.mockReturnValue({ ownerKind: 'electron_main', url: 'https://remote' })
    expect(getNeuralCapabilityCatalog(owner, owner).brokerAvailable).toBe(false)
  })
})

describe('Neural coverage of the 117 original tools', () => {
  const root = process.cwd(), entries = neuralCapabilityEntries(), originals = entries.filter(e => e.source !== 'neural_production')
  const rows = [...Object.values(MCP_COVERAGE), ...Object.values(LEGACY_COVERAGE)]
  it('has exactly one audited row per original tool', () => {
    expect(Object.keys(MCP_COVERAGE).sort()).toEqual(ATLAS_MCP_TOOL_DESCRIPTORS.map(d => d.name).sort())
    expect(Object.keys(LEGACY_COVERAGE).sort()).toEqual(ATLAS_ACTION_CATALOG.map(a => a.name).sort())
    expect(originals).toHaveLength(117)
  })
  it('every planned servedBy kind and read exists; nothing silently falls back to blocked', () => {
    const kinds = NEURAL_ACTION_SPECS.map(s => s.kind as string), reads = entries.filter(e => e.mode === 'read').map(e => e.id)
    for (const row of rows) {
      for (const kind of row.by ?? []) expect(kinds).toContain(kind)
      for (const id of row.read ?? []) expect(reads).toContain(id)
    }
  })
  it('drops an unknown kind to blocked and names it', () => {
    const lost = resolveNeuralCoverage({ by: ['acao_inexistente'], why: 'x' }, () => false)
    expect(lost).toMatchObject({ coverage: 'blocked', servedBy: [], tests: [], coverageCost: [] })
    expect(lost.reason).toContain('acao_inexistente')
    expect(resolveNeuralCoverage(undefined, () => true).coverage).toBe('blocked')
  })
  it('states a specific reason, preconditions, cost and an existing test for each entry', () => {
    for (const e of originals) {
      expect(e.reason.length, e.id).toBeGreaterThan(20)
      if (e.coverage === 'blocked') { expect([...e.servedBy, ...e.readBy, ...e.tests, ...e.coverageCost], e.id).toEqual([]); continue }
      expect(e.preconditions, e.id).not.toBe('')
      expect(e.coverageCost.length, e.id).toBeGreaterThan(0)
      expect(e.tests.length, e.id).toBeGreaterThan(0)
    }
    for (const test of new Set(entries.flatMap(e => e.tests))) expect(fs.existsSync(path.join(root, test)), test).toBe(true)
  })
  it('names AI steps that really exist in the orchestrator', () => {
    const source = fs.readFileSync(path.join(root, 'src/main/services/aiStudio/AiStudioProductionOrchestrator.ts'), 'utf8')
    for (const [, method] of AI_STEPS_NOT_EXPOSED) expect(source).toMatch(new RegExp(`\\basync ${method}\\(`))
  })
  it('docs/ATLAS_NEURAL_COBERTURA.md matches the catalogue', () => {
    const file = path.join(root, 'docs/ATLAS_NEURAL_COBERTURA.md'), expected = renderNeuralCoverage(entries)
    if (process.env.ATLAS_UPDATE_NEURAL_COVERAGE === '1') fs.writeFileSync(file, expected, 'utf8')
    expect(fs.existsSync(file) ? fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n') : '').toBe(expected)
  })
})
