// Agrupamento por comunidades do próprio Graphify, rodado numa cópia temporária e nomeado por regras locais.
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { categoriaDe, moduloDe, nomeDeModulo } from './regras.mjs'

/** Sem chaves no ambiente, nem um erro de opção consegue acionar um provedor pago. */
export const ambienteSemChaves = () => Object.fromEntries(Object.entries(process.env).filter(([k]) => !/API_KEY|AUTH_TOKEN|_BASE_URL/i.test(k)))

/** Devolve { idDoNo: comunidade } sem tocar no grafo original e sem chamar IA. */
export function agruparEmCopia(caminhoDoGrafo) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-graphify-'))
  try {
    const saida = path.join(temp, 'graphify-out')
    fs.mkdirSync(saida)
    fs.copyFileSync(caminhoDoGrafo, path.join(saida, 'graph.json'))
    const r = spawnSync('graphify', ['cluster-only', '.', '--no-viz', '--no-label'], { cwd: temp, env: ambienteSemChaves(), encoding: 'utf8', timeout: 300_000 })
    if (r.status !== 0) throw new Error(`O agrupamento do Graphify falhou: ${(r.error?.message ?? r.stderr ?? '').trim().slice(-600)}`)
    const grafo = JSON.parse(fs.readFileSync(path.join(saida, 'graph.json'), 'utf8'))
    return Object.fromEntries(grafo.nodes.map((n) => [n.id, n.community]))
  } finally { fs.rmSync(temp, { recursive: true, force: true }) }
}

const contar = (itens) => {
  const m = new Map()
  for (const i of itens) m.set(i, (m.get(i) ?? 0) + 1)
  return [...m].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0])))
}
const radical = (p) => p.split('/').pop().replace(/\.(test\.)?[^.]+$/, '')
/** "index" e "types" não dizem nada sozinhos: levam a pasta junto. */
const apelido = (p) => (/^(index|types|contracts|catalog|README)$/.test(radical(p)) && p.includes('/') ? `${p.split('/').at(-2)}/${radical(p)}` : radical(p))

/**
 * Nome = módulo dominante · arquivo dominante · símbolo mais ligado (este só para desempatar).
 * O número da comunidade pode mudar a cada agrupamento; o nome depende apenas do conteúdo.
 */
export function nomearComunidades(nos, ligacoes) {
  const grau = new Map()
  for (const l of ligacoes) for (const id of [l.source, l.target]) grau.set(id, (grau.get(id) ?? 0) + 1)
  const grupos = new Map()
  for (const n of nos) if (n.community !== undefined && n.community !== null) grupos.set(n.community, [...(grupos.get(n.community) ?? []), n])
  const lista = [...grupos].map(([id, membros]) => {
    const comArquivo = membros.filter((n) => n.source_file)
    const arquivos = contar(comArquivo.map((n) => n.source_file))
    const modulos = contar(comArquivo.map((n) => moduloDe(n.source_file)))
    const [principal, segundo] = modulos
    let modulo = 'Dependência externa'
    if (principal) {
      modulo = nomeDeModulo(principal[0])
      if (segundo && principal[1] < comArquivo.length / 2) modulo += ` + ${nomeDeModulo(segundo[0])}`
    }
    const simbolos = [...membros].sort((a, b) => (grau.get(b.id) ?? 0) - (grau.get(a.id) ?? 0) || a.id.localeCompare(b.id))
    // Um teste grande não deve dar nome a um grupo que tem código de produção.
    const doModulo = arquivos.filter(([p]) => moduloDe(p) === principal[0])
    const dono = doModulo.find(([p]) => categoriaDe(p) === 'producao') ?? doModulo[0]
    const base = dono ? apelido(dono[0]) : simbolos[0].label.replace(/^ref_/, '')
    const simbolo = simbolos.find((n) => n.source_file && radical(n.source_file) !== n.label && !/\.\w+$/.test(n.label))?.label
    return { id, nome: `${modulo} · ${base}`, simbolo, desempate: simbolos[0].id, modulo: principal?.[0] ?? 'externo', nos: membros.length, arquivos: arquivos.slice(0, 8).map(([p]) => p), totalArquivos: arquivos.length }
  })
  for (const complemento of [(c) => c.simbolo, (c) => c.desempate]) {
    const repetidos = new Set(contar(lista.map((c) => c.nome)).filter(([, n]) => n > 1).map(([n]) => n))
    for (const c of lista) if (repetidos.has(c.nome) && complemento(c)) c.nome += ` · ${complemento(c)}`
  }
  return lista.map(({ simbolo, desempate, ...c }) => c).sort((a, b) => b.nos - a.nos || a.nome.localeCompare(b.nome))
}
