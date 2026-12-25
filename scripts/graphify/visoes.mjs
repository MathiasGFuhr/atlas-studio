// Recortes do índice. Cada visão é um JSON independente; o graph.json continua sendo o índice completo.
import { AREAS_SENSIVEIS, MODULOS, nomeDeModulo, testeDeRegressao } from './regras.mjs'

const somar = (m, k, n = 1) => m.set(k, (m.get(k) ?? 0) + n)
const conjunto = (m, k, v) => (m.get(k) ?? m.set(k, new Set()).get(k)).add(v)

export function montarVisoes(indice) {
  const { arquivos, ligacoes, ipc, externos } = indice
  const caminhos = Object.keys(arquivos)
  const cat = (p) => arquivos[p].categoria
  const mod = (p) => arquivos[p].modulo
  const producao = caminhos.filter((p) => cat(p) === 'producao')
  const entreProducao = ligacoes.filter((l) => cat(l.de) === 'producao' && cat(l.para) === 'producao')
  // Ligação tela -> serviço pelo canal exato.
  const paresIpc = new Map()
  for (const c of ipc) for (const t of c.telas) for (const s of c.servicos.length ? c.servicos : c.provedores) if (arquivos[t] && arquivos[s]) conjunto(paresIpc, `${t}\n${s}`, c.canal)

  // 1. Arquitetura: módulo por camada
  const chave = (p) => `${mod(p)}/${arquivos[p].camada}`
  const nosArq = new Map()
  for (const p of producao) {
    const n = nosArq.get(chave(p)) ?? nosArq.set(chave(p), { id: chave(p), modulo: mod(p), nome: nomeDeModulo(mod(p)), camada: arquivos[p].camada, arquivos: 0, linhas: 0 }).get(chave(p))
    n.arquivos++; n.linhas += arquivos[p].linhas
  }
  const ligArq = new Map()
  for (const l of entreProducao) if (chave(l.de) !== chave(l.para)) somar(ligArq, `${chave(l.de)}\n${chave(l.para)}\nimport`)
  for (const k of paresIpc.keys()) { const [t, s] = k.split('\n'); somar(ligArq, `${chave(t)}\n${chave(s)}\nipc`) }
  const listaArq = [...ligArq].map(([k, peso]) => { const [de, para, tipo] = k.split('\n'); return { de, para, tipo, peso } }).sort((a, b) => b.peso - a.peso)
  const arquitetura = {
    nos: [...nosArq.values()].sort((a, b) => b.linhas - a.linhas),
    ligacoes: listaArq,
    externos: Object.entries(externos).map(([nome, usos]) => ({ nome, producao: usos.filter((u) => arquivos[u] && cat(u) === 'producao').length, total: usos.length, modulos: [...new Set(usos.filter((u) => arquivos[u]).map(mod))].sort() })).sort((a, b) => b.producao - a.producao || b.total - a.total),
  }

  // 2. Dependências entre módulos
  const dep = new Map()
  const doPar = (a, b) => dep.get(`${a}\n${b}`) ?? dep.set(`${a}\n${b}`, { de: a, para: b, importacoes: 0, soTipo: 0, ipc: 0, exemplos: [] }).get(`${a}\n${b}`)
  for (const l of [...entreProducao].sort((a, b) => b.chamadas + b.importacoes - a.chamadas - a.importacoes)) {
    if (mod(l.de) === mod(l.para)) continue
    const d = doPar(mod(l.de), mod(l.para))
    d.importacoes++; if (l.soTipo) d.soTipo++
    if (d.exemplos.length < 6) d.exemplos.push([l.de, l.para])
  }
  for (const k of paresIpc.keys()) { const [t, s] = k.split('\n'); if (mod(t) !== mod(s)) doPar(mod(t), mod(s)).ipc++ }
  const ligDep = [...dep.values()].sort((a, b) => b.importacoes + b.ipc - a.importacoes - a.ipc)
  const fortes = new Map(ligDep.map((d) => [`${d.de}\n${d.para}`, d.importacoes - d.soTipo]))
  const dependencias = {
    modulos: Object.keys(MODULOS).filter((m) => producao.some((p) => mod(p) === m)),
    ligacoes: ligDep,
    // Dependência de mão dupla em tempo de execução: mexer em um lado costuma exigir testar o outro.
    mutuas: ligDep.filter((d) => d.de < d.para && fortes.get(`${d.de}\n${d.para}`) > 0 && fortes.get(`${d.para}\n${d.de}`) > 0)
      .map((d) => ({ a: d.de, b: d.para, ida: fortes.get(`${d.de}\n${d.para}`), volta: fortes.get(`${d.para}\n${d.de}`) })).sort((x, y) => Math.min(y.ida, y.volta) - Math.min(x.ida, x.volta)),
  }

  // Alcance dos testes pelas dependências
  const saidas = new Map()
  for (const l of ligacoes) if (!l.soTipo) conjunto(saidas, l.de, l.para)
  const testesDiretos = new Map()
  const testesTotais = new Map()
  const alvosDoTeste = new Map()
  for (const t of caminhos.filter((p) => cat(p) === 'teste')) {
    const vistos = new Set([t])
    let fila = [t]
    for (let n = 1; fila.length; n++) {
      const proxima = []
      for (const p of fila) for (const d of saidas.get(p) ?? []) {
        if (vistos.has(d)) continue
        vistos.add(d); proxima.push(d)
        if (cat(d) !== 'producao') continue
        conjunto(testesTotais, d, t)
        if (n === 1) { conjunto(testesDiretos, d, t); conjunto(alvosDoTeste, t, d) }
      }
      fila = proxima
    }
  }

  // 3. Funcionalidades
  const funcionalidades = {}
  for (const m of Object.keys(MODULOS)) {
    const meus = caminhos.filter((p) => mod(p) === m)
    if (!meus.length) continue
    const dentro = new Set(meus)
    const vizinhos = new Map()
    for (const l of ligacoes) {
      if (dentro.has(l.de) === dentro.has(l.para)) continue
      const fora = dentro.has(l.de) ? l.para : l.de
      const v = vizinhos.get(mod(fora)) ?? vizinhos.set(mod(fora), { modulo: mod(fora), usa: 0, usadoPor: 0 }).get(mod(fora))
      if (dentro.has(l.de)) v.usa++; else v.usadoPor++
    }
    funcionalidades[m] = {
      modulo: m, nome: nomeDeModulo(m), sensivel: AREAS_SENSIVEIS[m] ?? null,
      arquivos: meus.map((p) => ({ caminho: p, ...arquivos[p] })),
      ligacoes: ligacoes.filter((l) => dentro.has(l.de) && dentro.has(l.para)),
      ipc: ipc.filter((c) => [...c.servicos, ...c.telas].some((p) => dentro.has(p))),
      vizinhos: [...vizinhos.values()].sort((a, b) => b.usa + b.usadoPor - a.usa - a.usadoPor),
      docs: [...new Set(meus.flatMap((p) => indice.docs[p] ?? []))].sort(),
    }
  }

  // 4. Testes e regressões
  const testes = {
    modulos: Object.keys(MODULOS).map((m) => {
      const p = producao.filter((x) => mod(x) === m)
      const direto = p.filter((x) => testesDiretos.has(x)).length
      const semTeste = p.filter((x) => !testesTotais.has(x))
      const meus = caminhos.filter((x) => cat(x) === 'teste' && mod(x) === m)
      return { modulo: m, nome: nomeDeModulo(m), producao: p.length, direto, indireto: p.length - direto - semTeste.length, semTeste: semTeste.length, testes: meus.length, lacunas: semTeste.sort((a, b) => arquivos[b].correcoes - arquivos[a].correcoes || arquivos[b].linhas - arquivos[a].linhas).slice(0, 15) }
    }).filter((m) => m.producao),
    arquivos: caminhos.filter((p) => cat(p) === 'teste').map((p) => ({ caminho: p, modulo: mod(p), regressao: testeDeRegressao(p) || arquivos[p].correcoes > 0, porNome: testeDeRegressao(p), correcoes: arquivos[p].correcoes, alvos: [...(alvosDoTeste.get(p) ?? [])].sort() })),
  }

  // 5. Componentes críticos
  const dependentes = new Map()
  for (const l of entreProducao) conjunto(dependentes, l.para, l.de)
  const maximo = (f) => Math.max(1, ...producao.map(f))
  const nDep = (p) => dependentes.get(p)?.size ?? 0
  const nMod = (p) => new Set([...(dependentes.get(p) ?? [])].map(mod)).size
  const [mDep, mMod, mCor, mLin] = [maximo(nDep), maximo(nMod), maximo((p) => arquivos[p].correcoes), maximo((p) => arquivos[p].linhas)]
  const proporcao = (v, m) => Math.log1p(v) / Math.log1p(m)
  const pontuados = producao.map((p) => {
    const a = arquivos[p]
    const direto = testesDiretos.get(p)?.size ?? 0
    const pontos = 30 * proporcao(nDep(p), mDep) + 15 * proporcao(nMod(p), mMod) + 25 * proporcao(a.correcoes, mCor) + 10 * proporcao(a.linhas, mLin) + (direto ? 0 : 10) + (AREAS_SENSIVEIS[a.modulo] ? 10 : 0)
    const motivos = [`${nDep(p)} dependentes em ${nMod(p)} módulos`, a.correcoes && `${a.correcoes} correções`, a.linhas >= 1000 && `${a.linhas} linhas`, direto ? `${direto} testes diretos` : 'sem teste direto', AREAS_SENSIVEIS[a.modulo]].filter(Boolean)
    return { caminho: p, modulo: a.modulo, camada: a.camada, pontos: Math.round(pontos), dependentes: nDep(p), modulos: nMod(p), correcoes: a.correcoes, linhas: a.linhas, testesDiretos: direto, motivos }
  }).sort((a, b) => b.pontos - a.pontos || a.caminho.localeCompare(b.caminho)).slice(0, 50)
  const topo = new Set(pontuados.map((p) => p.caminho))
  const criticos = { arquivos: pontuados, ligacoes: entreProducao.filter((l) => topo.has(l.de) && topo.has(l.para)) }

  return { arquitetura, dependencias, funcionalidades, testes, criticos }
}

export function resumoEmMarkdown(visoes, comunidades, estado) {
  const { arquitetura, dependencias, funcionalidades, testes, criticos } = visoes
  const tabela = (cab, linhas) => [`| ${cab.join(' | ')} |`, `|${cab.map(() => '---').join('|')}|`, ...linhas.map((l) => `| ${l.join(' | ')} |`)].join('\n')
  const n = (m) => nomeDeModulo(m)
  return `# Mapa do Atlas Studio

Gerado por \`scripts/graphify/mapa.mjs\`. Não edite: a próxima atualização substitui este arquivo.

Revisão indexada: \`${estado.commit.slice(0, 12)}\` (${estado.branch}), ${estado.assunto}${estado.naoCommitados.length ? `, com ${estado.naoCommitados.length} arquivo(s) não commitado(s)` : ''}.

## Módulos

${tabela(['Módulo', 'id', 'Arquivos', 'Testes', 'Depende mais de'], Object.values(funcionalidades).map((f) => [f.nome, `\`${f.modulo}\``, f.arquivos.filter((a) => a.categoria !== 'teste').length, f.arquivos.filter((a) => a.categoria === 'teste').length, dependencias.ligacoes.filter((l) => l.de === f.modulo).slice(0, 3).map((l) => n(l.para)).join(', ') || '-']))}

## Dependências de mão dupla

${tabela(['A', 'B', 'A usa B', 'B usa A'], dependencias.mutuas.slice(0, 15).map((m) => [n(m.a), n(m.b), m.ida, m.volta]))}

## Componentes críticos

${tabela(['Pontos', 'Arquivo', 'Por quê'], criticos.arquivos.slice(0, 25).map((c) => [c.pontos, `\`${c.caminho}\``, c.motivos.join('; ')]))}

## Alcance dos testes

"Direto" é um teste que importa o arquivo; "indireto" chega nele por outro arquivo. Não mede cobertura de linhas.

${tabela(['Módulo', 'Produção', 'Direto', 'Indireto', 'Nenhum'], testes.modulos.map((m) => [m.nome, m.producao, m.direto, m.indireto, m.semTeste]))}

## Maiores comunidades

${tabela(['Comunidade', 'Símbolos', 'Arquivos'], comunidades.slice(0, 25).map((c) => [c.nome, c.nos, c.totalArquivos]))}

## Dependências externas mais usadas

${tabela(['Pacote', 'Arquivos de produção'], arquitetura.externos.slice(0, 15).map((e) => [`\`${e.nome}\``, e.producao]))}
`
}
