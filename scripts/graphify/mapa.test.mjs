// Rodar com: node --test scripts/graphify/mapa.test.mjs
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { camadaDe, categoriaDe, moduloDe, nomeDeModulo, regraDeModulo, testeDeRegressao } from './regras.mjs'
import { construirIndice } from './indice.mjs'
import { canaisDosHandlers, importSoDeTipo, metodosDoPreload, usosNaInterface } from './ipc.mjs'
import { nomearComunidades } from './comunidades.mjs'
import { analisarImpacto, resolverAlvo } from './impacto.mjs'
import { arquivosDefasados } from './revisao.mjs'
import { montarVisoes } from './visoes.mjs'

const no = (id, source_file, extra = {}) => ({ id, label: id, file_type: 'code', source_file, source_location: 'L1', ...extra })
const liga = (source, target, relation, extra = {}) => ({ source, target, relation, confidence: 'EXTRACTED', ...extra })

const SERVICO = 'src/main/services/flow/FlowDispatchGovernor.ts'
const FILA = 'src/main/services/aiStudio/SceneFrameBatchService.ts'
const TELA = 'src/renderer/pages/FlowWorkspacePage.tsx'
const HANDLER = 'src/main/ipc/flowStudioHandlers.ts'
const TESTE = 'src/main/services/flow/FlowDispatchGovernor.test.ts'
const TESTE_FILA = 'src/main/services/aiStudio/flowResilienceAndRecovery.test.ts'
const TIPOS = 'src/shared/types.ts'

function grafo() {
  return {
    nodes: [
      no('gov', SERVICO), no('gov_dispatch', SERVICO, { label: 'dispatch()' }),
      no('fila', FILA), no('fila_run', FILA, { label: 'run()' }),
      no('tela', TELA), no('handler', HANDLER), no('tipos', TIPOS),
      no('teste', TESTE), no('teste_fila', TESTE_FILA),
      no('doc', 'docs/FLOW.md', { file_type: 'document' }),
      no('ref_node_fs', '', { file_type: 'concept', external: true }),
      no('electron', 'electron', { type: 'module' }),
      no('ref_node_child_process', '', { file_type: 'concept', external: true }), no('src_renderer_logo', '', { file_type: 'concept', external: true }),
      no('sumiu', 'src/main/services/flow/dist/core/queue.js'),
      no('solto', 'scripts/solto.mjs'),
    ],
    links: [
      liga('fila', 'gov', 'imports_from'), liga('fila', 'gov_dispatch', 'imports'), liga('fila_run', 'gov_dispatch', 'calls'),
      liga('handler', 'fila', 'imports_from'), liga('teste', 'gov', 'imports_from'), liga('teste_fila', 'fila', 'imports_from'),
      liga('gov', 'tipos', 'imports_from', { type_only: true }), liga('gov', 'ref_node_fs', 'imports_from'), liga('handler', 'electron', 'imports_from'),
      liga('fila', 'ref_node_child_process', 'imports_from'), liga('tela', 'src_renderer_logo', 'imports_from'),
      liga('gov', 'sumiu', 'dynamic_import'), liga('doc', 'gov', 'references'),
      // Nome coincidente, sem import: não pode virar dependência.
      liga('gov_dispatch', 'solto', 'indirect_call', { confidence: 'INFERRED' }),
    ],
  }
}
const existe = (p) => !p.includes('/dist/') && p !== 'electron'
const ipc = [{ canal: 'flowStudio.run', metodo: 'flowStudio.run', provedores: [HANDLER], servicos: [FILA], telas: [TELA] }]
const indice = () => construirIndice(grafo(), { existe, ipc, correcoes: { [SERVICO]: 9 }, linhas: () => 100 })

test('categoria separa produção, teste, documentação, ferramenta e externo', () => {
  assert.equal(categoriaDe(SERVICO), 'producao')
  assert.equal(categoriaDe(TESTE), 'teste')
  assert.equal(categoriaDe('src/test/isolatedProfile.setup.ts'), 'teste')
  assert.equal(categoriaDe('src/main/services/aiStudio/aiStudioTestDb.ts'), 'teste')
  assert.equal(categoriaDe('scripts/prepare-dev-package.test.mjs'), 'teste')
  assert.equal(categoriaDe('src/shared/lipsyncControlledTest.ts'), 'producao')
  assert.equal(categoriaDe('src/main/services/aiStudio/flowCompat/flowPilotProbe.test-support.ts'), 'teste')
  assert.equal(categoriaDe('docs/FLOW.md'), 'documentacao')
  assert.equal(categoriaDe('scripts/run-e2e.mjs'), 'ferramenta')
  assert.equal(categoriaDe('extensions/atlas-flow-lipsync/src/types.ts'), 'producao')
})

test('módulo e camada vêm do caminho, e o teste acompanha o módulo testado', () => {
  assert.equal(moduloDe(SERVICO), 'flow')
  assert.equal(moduloDe(TESTE), 'flow')
  assert.equal(moduloDe('src/main/services/aiStudio/RunpodTempPodRegistry.ts'), 'runpod')
  assert.equal(moduloDe('src/main/services/aiStudio/ComfyLipsyncExecutionService.ts'), 'lipsync')
  assert.equal(moduloDe('src/shared/editor/timelineOps.ts'), 'editor')
  assert.equal(moduloDe('src/renderer/pages/ShortsStudioPage.tsx'), 'shorts')
  assert.equal(camadaDe(TELA), 'interface')
  assert.equal(camadaDe(HANDLER), 'ponte')
  assert.equal(camadaDe(SERVICO), 'principal')
  assert.equal(camadaDe(TIPOS), 'compartilhado')
  assert.equal(regraDeModulo('src/main/services/coisaNova/X.ts'), null)
  assert.equal(moduloDe('src/main/services/coisaNova/X.ts'), 'sem-regra')
  assert.ok(testeDeRegressao(TESTE_FILA))
  assert.ok(!testeDeRegressao(TESTE))
})

test('índice agrega por arquivo e descarta ligação inferida sem import', () => {
  const i = indice()
  const par = (de, para) => i.ligacoes.find((l) => l.de === de && l.para === para)
  assert.equal(par(FILA, SERVICO).chamadas, 1)
  assert.equal(par(SERVICO, TIPOS).soTipo, true)
  assert.equal(par(SERVICO, 'scripts/solto.mjs'), undefined)
  assert.equal(i.descartadas.length, 1)
  assert.deepEqual(i.externos['node:fs'], [SERVICO])
  assert.deepEqual(Object.keys(i.externos), ['electron', 'node:child_process', 'node:fs'])
  assert.deepEqual(i.recursos.src_renderer_logo, [TELA])
  assert.deepEqual(i.naoResolvidos, ['src/main/services/flow/dist/core/queue.js'])
  assert.deepEqual(i.docs[SERVICO], ['docs/FLOW.md'])
  assert.deepEqual(i.simbolos[SERVICO]['dispatch()'], [FILA])
})

test('import que o Graphify não ligou completa o índice', () => {
  const i = construirIndice(grafo(), { existe, imports: [[HANDLER, SERVICO, false], [FILA, SERVICO, true]] })
  assert.equal(i.completadas, 1)
  assert.equal(i.ligacoes.find((l) => l.de === HANDLER && l.para === SERVICO).soTipo, false)
  assert.equal(i.ligacoes.find((l) => l.de === FILA && l.para === SERVICO).soTipo, false)
  assert.equal(importSoDeTipo("import type { A } from './a'", './a'), true)
  assert.equal(importSoDeTipo("let x: import('./a').Tipo", './a'), true)
  assert.equal(importSoDeTipo("const { x } = await import('./a')", './a'), false)
  assert.equal(importSoDeTipo("import { x } from './a'", './a'), false)
})

test('impacto segue dependentes, testes e telas via IPC', () => {
  const r = analisarImpacto(indice(), [SERVICO], { profundidade: 2 })
  assert.deepEqual(r.dependentes.map((d) => [d.arquivo, d.nivel]), [[FILA, 1], [HANDLER, 2]])
  assert.deepEqual(r.testes.diretos, [TESTE])
  assert.deepEqual(r.testes.indiretos, [TESTE_FILA])
  assert.deepEqual(r.ipc.map((c) => c.canal), ['flowStudio.run'])
  assert.deepEqual(r.telas, [TELA])
  assert.ok(r.risco.motivos.some((m) => m.includes('9 correções')))
})

test('impacto numa tela lista os canais que ela consome', () => {
  const r = analisarImpacto(indice(), [TELA])
  assert.deepEqual(r.canaisUsados.map((c) => c.canal), ['flowStudio.run'])
  assert.equal(r.testes.diretos.length, 0)
})

test('alvo aceita caminho, barra invertida e nome único, e acusa ambiguidade', () => {
  const i = indice()
  assert.equal(resolverAlvo(i, SERVICO.replaceAll('/', '\\')).arquivo, SERVICO)
  assert.equal(resolverAlvo(i, 'FlowDispatchGovernor.ts').arquivo, SERVICO)
  assert.ok(resolverAlvo(i, 'FlowDis').candidatos.length > 1)
  assert.equal(resolverAlvo(i, 'NaoExiste.ts').arquivo, undefined)
})

test('comunidades recebem nomes únicos, estáveis e sem "Community N"', () => {
  const nos = [
    ...['a', 'b', 'c'].map((x) => ({ ...no(`g${x}`, SERVICO), community: 1 })),
    { ...no('g4', FILA), community: 1 },
    ...['a', 'b'].map((x) => ({ ...no(`h${x}`, SERVICO, { label: `h${x}()` }), community: 2 })),
    { ...no('d1', 'docs/FLOW.md'), community: 3 },
  ]
  const a = nomearComunidades(nos, [])
  const b = nomearComunidades([...nos].reverse().map((n) => ({ ...n, community: 90 - n.community })), [])
  assert.match(a.find((c) => c.id === 1).nome, /^Google Flow · FlowDispatchGovernor/)
  assert.equal(new Set(a.map((c) => c.nome)).size, 3)
  assert.ok(a.every((c) => !/community|comunidade \d/i.test(c.nome)))
  assert.deepEqual(a.map((c) => c.nome).sort(), b.map((c) => c.nome).sort())
})

test('ponte IPC liga método do preload, handler, serviço e tela', () => {
  const preload = metodosDoPreload(`const api = { flowStudio: {
    run: (id: string) => ipcRenderer.invoke(IPC.flowStudio.run, id),
    onChanged: (cb) => { ipcRenderer.on(IPC.flowStudio.changed, cb) } } }`)
  assert.deepEqual(preload, { 'flowStudio.run': ['flowStudio.run'], 'flowStudio.onChanged': ['flowStudio.changed'] })
  const h = canaisDosHandlers(HANDLER, `
    import { SceneFrameBatchService } from '../services/aiStudio/SceneFrameBatchService'
    import { outro } from '../services/flow/outro'
    const svc = new SceneFrameBatchService()
    function rodar(id) { return svc.run(id) }
    export function registrar() {
      ipcMain.handle(IPC.flowStudio.run, async (_e, id) => rodar(id))
      ipcMain.handle(IPC.flowStudio.ver, async () => outro())
    }`, (de, spec) => path.posix.join(path.posix.dirname(de), spec) + '.ts')
  assert.deepEqual(h['flowStudio.run'], [FILA])
  assert.deepEqual(h['flowStudio.ver'], ['src/main/services/flow/outro.ts'])
  const usos = usosNaInterface(`const flow = getAtlasApi().flowStudio
    await flow.run('x'); getAtlasApi().flowStudio
      .onChanged(f); lista.map(x)`, Object.keys(preload))
  assert.deepEqual(usos, ['flowStudio.onChanged', 'flowStudio.run'])
  assert.deepEqual(usosNaInterface('const api=()=>getAtlasApi().flowStudio\nawait api().run(1)', Object.keys(preload)), ['flowStudio.run'])
})

test('visões cobrem os cinco recortes e conservam os totais', () => {
  const v = montarVisoes(indice())
  assert.ok(v.arquitetura.nos.some((n) => n.modulo === 'flow' && n.camada === 'principal'))
  assert.ok(v.dependencias.ligacoes.some((l) => l.de === 'ai-studio' && l.para === 'flow'))
  assert.ok(v.funcionalidades.flow.arquivos.some((a) => a.caminho === SERVICO))
  const flow = v.testes.modulos.find((m) => m.modulo === 'flow')
  assert.equal(flow.direto + flow.indireto + flow.semTeste, flow.producao)
  assert.equal(v.testes.arquivos.find((t) => t.caminho === TESTE_FILA).regressao, true)
  assert.ok(v.criticos.arquivos[0].motivos.length > 0)
  assert.equal(nomeDeModulo('flow'), 'Google Flow')
})

test('defasagem compara o manifesto do Graphify com o disco', () => {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'mapa-atlas-'))
  try {
    execFileSync('git', ['init', '-q'], { cwd: raiz })
    fs.mkdirSync(path.join(raiz, 'src'))
    for (const n of ['a', 'b', 'c']) fs.writeFileSync(path.join(raiz, `src/${n}.ts`), n)
    const m = (n) => fs.statSync(path.join(raiz, `src/${n}.ts`)).mtimeMs / 1000
    const r = arquivosDefasados(raiz, { 'src/a.ts': { mtime: m('a') }, 'src/b.ts': { mtime: m('b') - 60 }, 'src/z.ts': { mtime: 1 } })
    assert.deepEqual(r, { alterados: ['src/b.ts'], removidos: ['src/z.ts'], novos: ['src/c.ts'] })
  } finally { fs.rmSync(raiz, { recursive: true, force: true }) }
})
