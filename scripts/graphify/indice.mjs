// Resume o graph.json (símbolos) em um índice por arquivo. Só lê o grafo; nunca o altera.
import { builtinModules } from 'node:module'
import { camadaDe, categoriaDe, moduloDe } from './regras.mjs'

const IMPORTA = new Set(['imports', 'imports_from', 're_exports', 'dynamic_import'])
const USA = new Set(['calls', 'indirect_call', 'references', 'inherits', 'implements'])

const achatar = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '')
/** O Graphify guarda "ref_node_child_process"; a lista de módulos conhecidos devolve "node:child_process". */
function nomeadorDeExternos(nos) {
  const conhecidos = new Map(builtinModules.map((m) => m.replace(/^node:/, '')).map((m) => [achatar(`node:${m}`), `node:${m}`]))
  for (const n of nos) if (n.type === 'module' || (n.file_type === 'concept' && n.source_file === 'package.json')) conhecidos.set(achatar(n.label), n.label)
  return (no) => { const id = no.label.replace(/^ref_/, ''); return conhecidos.get(achatar(id)) ?? id }
}
/** Imagem, fonte, CSS ou binário do próprio repositório, que o Graphify marca como externo por não ser código. */
const ehRecursoLocal = (no) => /^(ref:stylesheet:|src_)/.test(no.id)
const ehExterno = (no) => no.external === true || no.type === 'module' || (!no.source_file && no.file_type !== 'rationale')

/**
 * @param grafo conteúdo de graph.json
 * @param opcoes.existe diz se um caminho existe no disco
 * @param opcoes.linhas número de linhas de um arquivo
 * @param opcoes.correcoes { arquivo: commits de correção que o tocaram }
 * @param opcoes.imports [de, para, soTipo] lidos do código, para completar o que o Graphify não ligou
 * @param opcoes.ipc ponte IPC calculada em ipc.mjs
 */
export function construirIndice(grafo, { existe, linhas = () => 0, correcoes = {}, ipc = [], imports = [] }) {
  const nos = new Map(grafo.nodes.map((n) => [n.id, n]))
  const arquivos = {}
  const naoResolvidos = new Set()
  const nomeExterno = nomeadorDeExternos(grafo.nodes)
  for (const n of grafo.nodes) {
    const p = n.source_file
    if (!p || ehExterno(n)) continue
    if (arquivos[p]) { arquivos[p].simbolos++; continue }
    if (naoResolvidos.has(p)) continue
    if (!existe(p)) { naoResolvidos.add(p); continue }
    arquivos[p] = { categoria: categoriaDe(p), modulo: moduloDe(p), camada: camadaDe(p), simbolos: 1, linhas: linhas(p), correcoes: correcoes[p] ?? 0 }
  }

  const pares = new Map()
  const externos = {}
  const recursos = {}
  const docs = {}
  const simbolos = {}
  const junta = (mapa, chave, valor) => (mapa[chave] ??= new Set()).add(valor)
  for (const l of grafo.links) {
    const a = nos.get(l.source)
    const b = nos.get(l.target)
    if (!a || !b) continue
    const de = a.source_file
    if (!arquivos[de]) continue
    if (IMPORTA.has(l.relation) && (ehExterno(b) || (b.file_type === 'concept' && b.source_file === 'package.json'))) {
      if (de !== 'package.json') junta(ehRecursoLocal(b) ? recursos : externos, ehRecursoLocal(b) ? b.label.replace('ref:stylesheet:', '') : nomeExterno(b), de)
      continue
    }
    const para = b.source_file
    if (!arquivos[para] || para === de) continue
    if (arquivos[de].categoria === 'documentacao') { junta(docs, para, de); continue }
    const importa = IMPORTA.has(l.relation)
    if (!importa && !USA.has(l.relation)) continue
    const chave = `${de}\n${para}`
    let par = pares.get(chave)
    if (!par) pares.set(chave, (par = { de, para, importacoes: 0, chamadas: 0, soTipo: true, confirmado: false, usos: [] }))
    if (importa) par.importacoes++
    else if (l.relation === 'calls' || l.relation === 'indirect_call') par.chamadas++
    if (l.confidence === 'EXTRACTED') par.confirmado = true
    // "imports" repete o símbolo sem a marca type_only; quem decide é a ligação do próprio import.
    if ((importa && l.relation !== 'imports' && !l.type_only) || l.relation === 'calls') par.soTipo = false
    if (b.label !== para.split('/').pop() && l.relation !== 'imports_from') par.usos.push(b.label)
  }

  let completadas = 0
  for (const [de, para, soTipo] of imports) {
    if (!arquivos[de] || !arquivos[para]) continue
    const par = pares.get(`${de}\n${para}`)
    if (par?.confirmado) continue
    pares.set(`${de}\n${para}`, { ...(par ?? { de, para, chamadas: 0, usos: [] }), importacoes: 1, soTipo, confirmado: true })
    completadas++
  }

  const ligacoes = []
  const descartadas = []
  for (const { confirmado, usos, ...par } of pares.values()) {
    // Ligação só inferida e sem import quase sempre é coincidência de nome.
    if (!confirmado) { descartadas.push({ de: par.de, para: par.para, simbolos: [...new Set(usos)] }); continue }
    ligacoes.push(par)
    for (const s of new Set(usos)) junta((simbolos[par.para] ??= {}), s, par.de)
  }
  ligacoes.sort((x, y) => x.de.localeCompare(y.de) || x.para.localeCompare(y.para))
  const lista = (m) => Object.fromEntries(Object.entries(m).sort(([x], [y]) => x.localeCompare(y)).map(([k, v]) => [k, [...v].sort()]))
  return {
    arquivos: Object.fromEntries(Object.entries(arquivos).sort(([x], [y]) => x.localeCompare(y))),
    ligacoes,
    externos: lista(externos),
    recursos: lista(recursos),
    docs: lista(docs),
    simbolos: Object.fromEntries(Object.entries(simbolos).map(([k, v]) => [k, lista(v)])),
    ipc,
    descartadas,
    completadas,
    naoResolvidos: [...naoResolvidos].sort(),
  }
}
