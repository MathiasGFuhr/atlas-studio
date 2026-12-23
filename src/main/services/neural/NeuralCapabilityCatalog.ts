import { ATLAS_MCP_TOOL_DESCRIPTORS } from '../../../shared/aiStudio/contracts'
import { ATLAS_ACTION_CATALOG } from '../../../shared/chat/actionCatalog'
import { NEURAL_COST_LABEL, NEURAL_COVERAGE_LABEL, type NeuralCapabilityCatalog, type NeuralCapabilityEntry } from '../../../shared/neural/capabilityCatalog'
import { NEURAL_GPU_SPECS } from '../../../shared/neural/actions/gpu'
import { NEURAL_MEDIA_SPECS } from '../../../shared/neural/actions/media'
import { NEURAL_QUEUE_SPECS } from '../../../shared/neural/actions/queue'
import { NEURAL_STUDIO_SPECS } from '../../../shared/neural/actions/studio'
import { NEURAL_ACTION_SPECS } from '../../../shared/neural/productionActions'
import { getActiveElectronCentralBroker } from '../aiStudio/mcp/atlasCentralBroker'
import { AI_STEPS_NOT_EXPOSED, AI_STEPS_REASON, LEGACY_COVERAGE, MCP_COVERAGE, type CoverageRow } from './families/studioCoverage'
import { neuralContextConsentId, requireNeuralEnabled } from './NeuralAccessPolicy'
import { NEURAL_PROJECT_READ_TOOLS, NEURAL_TIMELINE_REVIEW_TOOL, neuralDescriptorCost, isSafeNeuralReadDescriptor } from './NeuralCapabilityPolicy'

const TESTS = 'src/main/services/neural/'
const DIRECT_READS = [
  ['generation_status', 'Contagem de jobs e reservas reais vinculados ao projeto; sem geração.', 'NeuralProductionEngine.test.ts'],
  ['runpod_status', 'Vínculos locais, jobs, tarifas históricas, incertezas; não é consulta ao provedor.', 'NeuralRunPodTools.test.ts'],
  ['runpod_budget_plan', 'Simulação de compute pela tarifa salva; não aluga GPU nem garante custo.', 'NeuralRunPodTools.test.ts'],
  ['publication_status', 'Rascunhos, agenda, exportações elegíveis; não publica remotamente.', 'NeuralProductionEngine.test.ts'],
  ['studio_status', 'Contagens de tarefas, faixas, Shorts, prompts, agenda, storyboard e Editor do projeto; sem IDs nem caminhos.', 'families/studio.test.ts'],
] as const
const specOf = (kind: string) => NEURAL_ACTION_SPECS.find(s => s.kind === kind)
const has = (specs: ReadonlyArray<{ kind: string }>, kind: string) => specs.some(s => s.kind === kind)
function testOf(kind: string): string {
  return TESTS + (has(NEURAL_STUDIO_SPECS, kind) ? 'families/studio.test.ts' : has(NEURAL_MEDIA_SPECS, kind) ? 'families/media.test.ts'
    : has(NEURAL_QUEUE_SPECS, kind) ? 'families/queue.test.ts' : has(NEURAL_GPU_SPECS, kind) ? 'families/gpuLease.test.ts'
      : 'NeuralProductionEngine.test.ts')
}
function readTest(id: string): string {
  return TESTS + (DIRECT_READS.find(r => r[0] === id)?.[2] ?? 'NeuralProjectContextService.test.ts')
}
type Coverage = Pick<NeuralCapabilityEntry, 'coverage' | 'servedBy' | 'readBy' | 'coverageCost' | 'preconditions' | 'tests' | 'reason'>

/** An action that is not registered in this build is dropped, and the entry falls back to its reads or to blocked. */
export function resolveNeuralCoverage(row: CoverageRow | undefined, readable: (id: string) => boolean): Coverage {
  const servedBy = (row?.by ?? []).filter(kind => !!specOf(kind)), readBy = (row?.read ?? []).filter(readable)
  const coverage = servedBy.length || row?.review ? 'action' : readBy.length ? 'read' : 'blocked'
  const planned = [...(row?.by ?? []), ...(row?.read ?? [])]
  return {
    coverage, servedBy, readBy, preconditions: coverage === 'blocked' ? '' : row?.pre ?? '',
    coverageCost: coverage === 'blocked' ? [] : [...new Set([...servedBy.map(kind => specOf(kind)!.catalog.cost), ...(row?.review || readBy.length ? ['local_free' as const] : [])])],
    tests: coverage === 'blocked' ? [] : [...new Set([...servedBy.map(testOf), ...readBy.map(readTest), ...(row?.review ? [TESTS + 'NeuralActionPlan.test.ts'] : [])])],
    reason: !row ? 'Ferramenta nova, ainda sem auditoria de dono, custo e efeito no Neural.'
      : coverage === 'blocked' && planned.length ? `Equivalente previsto (${planned.join(', ')}) não está registrado nesta versão.` : row.why,
  }
}
const SAFE_READS = new Set(ATLAS_MCP_TOOL_DESCRIPTORS.filter(d => (NEURAL_PROJECT_READ_TOOLS as readonly string[]).includes(d.name) && isSafeNeuralReadDescriptor(d)).map(d => d.name))
const readable = (id: string) => SAFE_READS.has(id) || DIRECT_READS.some(r => r[0] === id)
const own = <T>(map: Readonly<Record<string, T>>, id: string): T | undefined => Object.prototype.hasOwnProperty.call(map, id) ? map[id] : undefined

/** Static inventory: no account, project, schema, prompt, token or path. */
export function neuralCapabilityEntries(): NeuralCapabilityEntry[] {
  const mcp = ATLAS_MCP_TOOL_DESCRIPTORS.map((descriptor): NeuralCapabilityEntry => {
    const { name: id, readOnly, paidExternal } = descriptor, cost = neuralDescriptorCost(descriptor)
    const reviewed = id === NEURAL_TIMELINE_REVIEW_TOOL && readOnly === false && paidExternal === false && cost === 'local_free'
    const row = own(MCP_COVERAGE, id)
    return { source: 'mcp', id, effect: readOnly === true ? 'read' : readOnly === false ? 'write' : 'unknown', cost,
      mode: SAFE_READS.has(id) ? 'read' : reviewed ? 'review' : 'blocked',
      ...resolveNeuralCoverage(row?.review && !reviewed ? { why: 'O contrato da ferramenta mudou e precisa de nova auditoria.' } : row, readable) }
  })
  // Confirmation-required on the legacy registry is not Neural authorization.
  // Legacy get_project and MCP get_project are distinct dispatch surfaces.
  const legacy = ATLAS_ACTION_CATALOG.map((action): NeuralCapabilityEntry => ({ source: 'legacy_chat', id: action.name, mode: 'blocked',
    effect: 'unknown', cost: 'unknown', ...resolveNeuralCoverage(own(LEGACY_COVERAGE, action.name), readable) }))
  const reads = DIRECT_READS.map(([id, reason, test]): NeuralCapabilityEntry => ({ source: 'neural_production', id, mode: 'read', effect: 'read', cost: 'local_free', reason,
    coverage: 'read', servedBy: [], readBy: [id], coverageCost: ['local_free'], preconditions: 'Projeto de propriedade comprovada', tests: [TESTS + test] }))
  // Same specs used by the parser: a tool cannot be listed without a typed contract.
  const actions = NEURAL_ACTION_SPECS.map((spec): NeuralCapabilityEntry => ({ source: 'neural_production', id: spec.kind, mode: 'review', ...spec.catalog,
    coverage: 'action', servedBy: [spec.kind], readBy: [], coverageCost: [spec.catalog.cost], preconditions: 'Projeto de propriedade comprovada e confirmação nativa', tests: [testOf(spec.kind)] }))
  return [...mcp, ...legacy, ...reads, ...actions]
}

/** Main-only authenticated inventory. The catalogue is not admission. */
export function getNeuralCapabilityCatalog(authenticatedOwner: unknown, expectedAccountId: string): NeuralCapabilityCatalog {
  const owner = requireNeuralEnabled(authenticatedOwner, expectedAccountId)
  const contextEnabled = !!neuralContextConsentId(owner)
  const broker = getActiveElectronCentralBroker()
  return { contextEnabled, brokerAvailable: broker?.ownerKind === 'electron_main' && broker.url.startsWith('ipc:'), entries: neuralCapabilityEntries() }
}

export const NEURAL_COVERAGE_COMMAND = '$env:ATLAS_UPDATE_NEURAL_COVERAGE="1"; npx.cmd vitest run src/main/services/neural/NeuralCapabilityCatalog.test.ts; Remove-Item Env:ATLAS_UPDATE_NEURAL_COVERAGE'
/** Content of docs/ATLAS_NEURAL_COBERTURA.md; the catalogue test fails when the file drifts from this. */
export function renderNeuralCoverage(entries: NeuralCapabilityEntry[]): string {
  const cell = (s: string) => s.replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' ') || '—'
  const code = (list: string[]) => list.map(x => '`' + x + '`').join(', ')
  const table = (source: NeuralCapabilityEntry['source']) => ['| Ferramenta | Estado | Atendida por | Detalhe ou motivo | Pré-condições | Custo no Neural | Teste |', '|---|---|---|---|---|---|---|',
    ...entries.filter(e => e.source === source).map(e => '| ' + ['`' + e.id + '`', NEURAL_COVERAGE_LABEL[e.coverage],
      e.servedBy.length ? code(e.servedBy) : e.readBy.length ? code(e.readBy) : e.coverage === 'action' ? 'Revisão do Editor' : '', e.reason, e.preconditions,
      e.coverageCost.map(c => NEURAL_COST_LABEL[c]).join('; '), code(e.tests.map(t => t.slice(TESTS.length)))].map(cell).join(' | ') + ' |')]
  const count = (source: string, coverage: string) => entries.filter(e => e.source === source && e.coverage === coverage).length
  const summary = (label: string, source: string) => `| ${label} | ${count(source, 'action')} | ${count(source, 'read')} | ${count(source, 'blocked')} |`
  return ['# Cobertura do Atlas Neural', '',
    'Gerado a partir do catálogo. Não edite à mão. Para atualizar, no PowerShell e na raiz do repositório:', '', '```powershell', NEURAL_COVERAGE_COMMAND, '```', '',
    'As ferramentas originais nunca são executadas pelo Neural. “Disponível por ação” indica um equivalente próprio, com revisão e confirmação nativa. O equivalente pode ser mais restrito que a ferramenta original; a coluna de detalhe diz onde.', '',
    `A coluna de teste é relativa a \`${TESTS}\`. Os testes usam bancos temporários e provedores simulados; não comprovam execução em provedor real.`, '',
    '| Origem | Disponível por ação | Consulta | Bloqueada |', '|---|---|---|---|', summary('Ferramentas MCP', 'mcp'), summary('Ações do chat legado', 'legacy_chat'), summary('Atlas Neural', 'neural_production'), '',
    '## Ferramentas MCP', '', ...table('mcp'), '', '## Ações do chat legado', '', ...table('legacy_chat'), '', '## Ações e consultas do Atlas Neural', '', ...table('neural_production'), '',
    '## Etapas de IA não oferecidas', '', AI_STEPS_REASON, '', ...AI_STEPS_NOT_EXPOSED.map(([step, method]) => `- ${step} (\`${method}\`)`), ''].join('\n')
}
