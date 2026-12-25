#!/usr/bin/env node
// Mapa do Atlas Studio: visões e análise de impacto sobre o graph.json do Graphify. Local, sem IA e sem custo.
import { spawnSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { agruparEmCopia, ambienteSemChaves, nomearComunidades } from './comunidades.mjs'
import { analisarImpacto, descreverImpacto, resolverAlvo } from './impacto.mjs'
import { construirIndice } from './indice.mjs'
import { construirPonteIpc, importsDoCodigo } from './ipc.mjs'
import { CAMADAS, CATEGORIAS, MODULOS, nomeDeModulo } from './regras.mjs'
import { arquivosAlterados, arquivosDefasados, correcoesPorArquivo, revisaoAtual, sha256 } from './revisao.mjs'
import { montarVisoes, resumoEmMarkdown } from './visoes.mjs'

const AQUI = path.dirname(fileURLToPath(import.meta.url))
const RAIZ = path.resolve(AQUI, '../..')
const GRAFO = path.join(RAIZ, 'graphify-out/graph.json')
const SAIDA = path.join(RAIZ, 'graphify-out/atlas')

const lerJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'))
const lerSeHouver = (p) => (fs.existsSync(p) ? lerJson(p) : null)
class Aviso extends Error {}

/** Grava só quando o conteúdo mudou, e troca o arquivo de uma vez. */
function gravar(relativo, conteudo) {
  const destino = path.join(SAIDA, relativo)
  const texto = typeof conteudo === 'string' ? conteudo : JSON.stringify(conteudo)
  if (fs.existsSync(destino) && fs.readFileSync(destino, 'utf8') === texto) return false
  fs.mkdirSync(path.dirname(destino), { recursive: true })
  const temp = `${destino}.${process.pid}.tmp`
  fs.writeFileSync(temp, texto)
  fs.renameSync(temp, destino)
  return true
}

const assinaturaDasRegras = () => {
  const h = crypto.createHash('sha256')
  for (const f of fs.readdirSync(AQUI).filter((x) => !x.includes('.test.')).sort()) h.update(f).update(fs.readFileSync(path.join(AQUI, f)))
  return h.digest('hex')
}

function gerar({ forcar = false } = {}) {
  if (!fs.existsSync(GRAFO)) throw new Aviso('Não há graphify-out/graph.json. Rode: node scripts/graphify/mapa.mjs atualizar')
  const hash = sha256(GRAFO)
  const regras = assinaturaDasRegras()
  const revisao = revisaoAtual(RAIZ)
  const defasados = arquivosDefasados(RAIZ, lerJson(path.join(RAIZ, 'graphify-out/manifest.json')))
  const totalDefasado = Object.values(defasados).flat().length
  const anterior = lerSeHouver(path.join(SAIDA, 'estado.json'))
  if (!forcar && anterior && anterior.grafo.sha256 === hash && anterior.regras === regras && anterior.commit === revisao.commit && !totalDefasado) {
    // O conteúdo é o mesmo, mas um commit ou descarte pode ter mudado o que está pendente.
    const naoCommitados = arquivosAlterados(RAIZ)
    if (JSON.stringify(naoCommitados) !== JSON.stringify(anterior.naoCommitados)) gravar('estado.json', { ...anterior, naoCommitados })
    return { estado: { ...anterior, naoCommitados }, gravados: 0 }
  }

  const grafo = lerJson(GRAFO)
  const cache = lerSeHouver(path.join(SAIDA, 'agrupamento.json'))
  const agrupamento = cache?.grafo === hash ? cache : { grafo: hash, nos: agruparEmCopia(GRAFO) }
  const existe = (p) => fs.statSync(path.join(RAIZ, p), { throwIfNoEntry: false })?.isFile() ?? false
  const caminhos = [...new Set(grafo.nodes.map((n) => n.source_file).filter((p) => p && existe(p)))]
  const indice = construirIndice(grafo, {
    existe,
    linhas: (p) => fs.readFileSync(path.join(RAIZ, p), 'utf8').split('\n').length,
    correcoes: correcoesPorArquivo(RAIZ),
    ipc: construirPonteIpc(RAIZ, caminhos),
    imports: importsDoCodigo(RAIZ, caminhos),
  })
  const comunidades = nomearComunidades(grafo.nodes.map((n) => ({ ...n, community: agrupamento.nos[n.id] })), grafo.links)
  const visoes = montarVisoes(indice)
  const estado = {
    ...revisao,
    // Sem isto, um graph.json antigo levaria o nome do commit atual.
    revisaoConfirmada: totalDefasado === 0,
    naoCommitados: arquivosAlterados(RAIZ),
    indexadoEm: new Date().toISOString(),
    grafo: { sha256: hash, bytes: fs.statSync(GRAFO).size, nos: grafo.nodes.length, ligacoes: grafo.links.length },
    regras,
  }
  if (sha256(GRAFO) !== hash) throw new Aviso('O graph.json mudou durante a geração (outro agente atualizando?). Rode de novo.')

  const { funcionalidades, ...gerais } = visoes
  const saidas = { 'agrupamento.json': agrupamento, 'indice.json': indice, 'comunidades.json': comunidades, 'RESUMO.md': resumoEmMarkdown(visoes, comunidades, estado) }
  for (const [nome, v] of Object.entries(gerais)) saidas[`visoes/${nome}.json`] = v
  for (const [m, v] of Object.entries(funcionalidades)) saidas[`visoes/funcionalidades/${m}.json`] = v
  const dados = JSON.stringify({ estado, visoes, comunidades: comunidades.slice(0, 150), MODULOS, CAMADAS, CATEGORIAS }).replaceAll('<', '\\u003c')
  saidas['mapa.html'] = fs.readFileSync(path.join(AQUI, 'visualizador.html'), 'utf8').replace('/*DADOS*/null', () => dados)
  let gravados = 0
  for (const [nome, v] of Object.entries(saidas)) if (gravar(nome, v)) gravados++
  const pasta = path.join(SAIDA, 'visoes/funcionalidades')
  for (const f of fs.readdirSync(pasta)) if (f.endsWith('.json') && !funcionalidades[f.slice(0, -5)]) fs.rmSync(path.join(pasta, f))
  // Por último: o estado só vale quando todo o resto já está no disco.
  gravar('estado.json', estado)
  return { estado, gravados, indice, comunidades }
}

function situacao() {
  const estado = lerSeHouver(path.join(SAIDA, 'estado.json'))
  if (!estado) throw new Aviso('O mapa ainda não foi gerado. Rode: node scripts/graphify/mapa.mjs atualizar')
  const atual = revisaoAtual(RAIZ)
  const defasados = arquivosDefasados(RAIZ, lerJson(path.join(RAIZ, 'graphify-out/manifest.json')))
  const grafoTrocado = fs.statSync(GRAFO).size !== estado.grafo.bytes || sha256(GRAFO) !== estado.grafo.sha256
  const pendentes = Object.values(defasados).flat()
  return { estado, atual, defasados, pendentes, grafoTrocado, mesmaRevisao: atual.commit === estado.commit, emDia: !pendentes.length && !grafoTrocado && estado.revisaoConfirmada && atual.commit === estado.commit }
}

function cabecalho(s) {
  const l = [`Índice: ${s.estado.commit.slice(0, 8)} (${s.estado.branch})${s.estado.naoCommitados.length ? ` + ${s.estado.naoCommitados.length} não commitado(s)` : ''}${s.emDia ? ', em dia' : ''}`]
  if (!s.estado.revisaoConfirmada) l.push('ATENÇÃO: o graph.json já estava defasado quando o mapa foi gerado; a revisão acima não é confiável.')
  if (!s.mesmaRevisao) l.push(`ATENÇÃO: o repositório está em ${s.atual.commit.slice(0, 8)}.`)
  if (s.grafoTrocado) l.push('ATENÇÃO: o graph.json foi atualizado depois das visões.')
  if (s.pendentes.length) l.push(`ATENÇÃO: ${s.pendentes.length} arquivo(s) mudaram depois do índice: ${s.pendentes.slice(0, 4).join(', ')}${s.pendentes.length > 4 ? '…' : ''}`)
  if (!s.emDia) l.push('Atualize com: node scripts/graphify/mapa.mjs atualizar')
  return l.join('\n')
}

function ajuda() {
  return `Mapa do Atlas Studio (local, sem IA)

  atualizar               atualiza o graph.json (incremental) e as visões
  gerar [--forcar]        refaz só as visões a partir do graph.json atual
  estado [--json]         revisão indexada e o que mudou desde então
  impacto ARQUIVO...      o que pode quebrar ao mexer nos arquivos
  impacto --diff [BASE]   o mesmo para tudo que mudou desde BASE (padrão HEAD)
      --profundidade N    passos de dependência, de 1 a 5 (padrão 2)
      --todos  --json     lista completa / formato para programas
  modulo [ID]             módulos existentes, ou o detalhe de um
  comunidade TEXTO        comunidades cujo nome ou arquivo contém TEXTO
  criticos [N]            componentes mais arriscados de alterar

Mapa visual: graphify-out/atlas/mapa.html`
}

function executar(argv) {
  const [comando, ...resto] = argv
  const opcao = (n) => resto.includes(n)
  const consumidos = new Set()
  const valorDe = (n) => { const i = resto.indexOf(n); if (i < 0 || !resto[i + 1] || resto[i + 1].startsWith('--')) return undefined; consumidos.add(i + 1); return resto[i + 1] }
  const escrever = (x) => process.stdout.write(`${x}\n`)

  if (comando === 'atualizar' || comando === 'gerar') {
    if (comando === 'atualizar') {
      const r = spawnSync('graphify', ['update', '.', '--no-cluster'], { cwd: RAIZ, env: ambienteSemChaves(), encoding: 'utf8' })
      if (r.status !== 0) throw new Aviso(`graphify update falhou: ${(r.error?.message ?? `${r.stdout}\n${r.stderr}`).trim().slice(-800)}`)
      const linhas = r.stdout.trim().split('\n')
      escrever(linhas.findLast((l) => /\d+ nodes/.test(l)) ?? 'graph.json atualizado.')
    }
    const { estado, gravados, indice, comunidades } = gerar({ forcar: opcao('--forcar') })
    if (!indice) return escrever(`Visões já em dia com ${estado.commit.slice(0, 8)}.`)
    const semRegra = Object.keys(indice.arquivos).filter((p) => indice.arquivos[p].modulo === 'sem-regra')
    escrever(`${gravados} arquivo(s) gravado(s) em graphify-out/atlas. ${Object.keys(indice.arquivos).length} arquivos, ${indice.ligacoes.length} ligações, ${indice.ipc.length} canais IPC, ${comunidades.length} comunidades.`)
    if (semRegra.length) escrever(`Sem módulo definido (ajuste scripts/graphify/regras.mjs): ${semRegra.join(', ')}`)
    return escrever(cabecalho(situacao()))
  }
  if (comando === 'estado') {
    const s = situacao()
    return escrever(opcao('--json') ? JSON.stringify(s, null, 2) : `${cabecalho(s)}\nIndexado em ${s.estado.indexadoEm}; ${s.estado.grafo.nos} símbolos, ${s.estado.grafo.ligacoes} ligações.`)
  }
  if (comando === 'impacto') {
    const s = situacao()
    const indice = lerJson(path.join(SAIDA, 'indice.json'))
    const profundidade = Number(valorDe('--profundidade') ?? 2)
    if (!Number.isInteger(profundidade) || profundidade < 1 || profundidade > 5) throw new Aviso('--profundidade aceita de 1 a 5.')
    let alvos
    const fora = []
    if (opcao('--diff')) {
      const mudados = arquivosAlterados(RAIZ, valorDe('--diff') ?? 'HEAD')
      alvos = mudados.filter((p) => indice.arquivos[p] && indice.arquivos[p].categoria !== 'documentacao')
      fora.push(...mudados.filter((p) => !indice.arquivos[p] && /^(src|scripts|extensions)\//.test(p)))
      if (!alvos.length) return escrever(`${cabecalho(s)}\nNenhum arquivo de código indexado mudou.${fora.length ? `\nFora do índice: ${fora.join(', ')}` : ''}`)
    } else {
      const pedidos = resto.filter((a, i) => !a.startsWith('--') && !consumidos.has(i))
      if (!pedidos.length) throw new Aviso('Informe ao menos um arquivo, ou use --diff.')
      alvos = pedidos.map((p) => {
        const r = resolverAlvo(indice, path.isAbsolute(p) ? path.relative(RAIZ, p) : p)
        if (!r.arquivo) throw new Aviso(r.candidatos.length ? `"${p}" pode ser:\n  ${r.candidatos.join('\n  ')}` : `"${p}" não está no índice. Se o arquivo é novo, rode "atualizar".`)
        return r.arquivo
      })
    }
    const r = analisarImpacto(indice, [...new Set(alvos)], { profundidade })
    if (opcao('--json')) return escrever(JSON.stringify({ indice: { commit: s.estado.commit, emDia: s.emDia, pendentes: s.pendentes }, foraDoIndice: fora, ...r }, null, 2))
    return escrever([cabecalho(s), '', descreverImpacto(r, { todos: opcao('--todos'), profundidade }), ...(fora.length ? [`Fora do índice: ${fora.join(', ')}`] : [])].join('\n'))
  }
  if (comando === 'modulo') {
    const s = situacao()
    const id = resto.find((a) => !a.startsWith('--'))
    const existentes = Object.keys(MODULOS).filter((m) => fs.existsSync(path.join(SAIDA, `visoes/funcionalidades/${m}.json`)))
    if (!id) return escrever(existentes.map((m) => `${m.padEnd(18)} ${MODULOS[m]}`).join('\n'))
    if (!existentes.includes(id)) throw new Aviso(`Módulo desconhecido: ${id}. Use um destes: ${existentes.join(', ')}`)
    const f = lerJson(path.join(SAIDA, `visoes/funcionalidades/${id}.json`))
    const entradas = new Map()
    for (const l of f.ligacoes) entradas.set(l.para, (entradas.get(l.para) ?? 0) + 1)
    const prod = f.arquivos.filter((a) => a.categoria === 'producao').sort((a, b) => (entradas.get(b.caminho) ?? 0) - (entradas.get(a.caminho) ?? 0) || b.linhas - a.linhas)
    return escrever([cabecalho(s), '', `${f.nome}: ${prod.length} arquivos de produção, ${f.arquivos.filter((a) => a.categoria === 'teste').length} testes, ${f.ipc.length} canais IPC${f.sensivel ? ` (sensível: ${f.sensivel})` : ''}`,
      '', 'Arquivos centrais', ...prod.slice(0, opcao('--todos') ? Infinity : 15).map((a) => `  ${a.caminho}  (${CAMADAS[a.camada]}; ${a.linhas} linhas)`),
      '', 'Módulos vizinhos', ...f.vizinhos.slice(0, 10).map((v) => `  ${nomeDeModulo(v.modulo)}: usa ${v.usa}, é usado por ${v.usadoPor}`)].join('\n'))
  }
  if (comando === 'comunidade') {
    const s = situacao()
    const termo = resto.join(' ').toLowerCase()
    if (!termo) throw new Aviso('Informe um texto para procurar.')
    const achadas = lerJson(path.join(SAIDA, 'comunidades.json')).filter((c) => c.nome.toLowerCase().includes(termo) || c.arquivos.some((a) => a.toLowerCase().includes(termo)))
    return escrever([cabecalho(s), ...achadas.slice(0, 15).map((c) => `\n${c.nome}  (${c.nos} símbolos, ${c.totalArquivos} arquivos)\n  ${c.arquivos.slice(0, 5).join('\n  ')}`), achadas.length ? '' : 'Nenhuma comunidade encontrada.'].join('\n'))
  }
  if (comando === 'criticos') {
    const s = situacao()
    const n = Number(resto[0] ?? 15)
    if (!Number.isInteger(n) || n < 1) throw new Aviso('Informe um número inteiro, por exemplo: criticos 20')
    return escrever([cabecalho(s), '', ...lerJson(path.join(SAIDA, 'visoes/criticos.json')).arquivos.slice(0, n).map((c) => `${String(c.pontos).padStart(3)}  ${c.caminho}\n     ${c.motivos.join('; ')}`)].join('\n'))
  }
  if (comando && !['ajuda', '--help', '-h'].includes(comando)) throw new Aviso(`Comando desconhecido: ${comando}\n\n${ajuda()}`)
  escrever(ajuda())
}

// `... | head` fecha a saída antes do fim; isso não é erro.
process.stdout.on('error', (e) => { if (e.code === 'EPIPE') process.exit(0); throw e })
try { executar(process.argv.slice(2)) } catch (e) {
  if (!(e instanceof Aviso)) throw e
  process.stderr.write(`${e.message}\n`)
  process.exitCode = 1
}
