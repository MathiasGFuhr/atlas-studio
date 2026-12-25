// Análise de impacto por arquivo: quem depende dele, quais telas o alcançam e quais testes rodar.
import { AREAS_SENSIVEIS, camadaDe, nomeDeModulo } from './regras.mjs'

const agrupar = (itens, chave, valor) => {
  const m = new Map()
  for (const i of itens) m.set(i[chave], [...(m.get(i[chave]) ?? []), i[valor]])
  return m
}

export function resolverAlvo(indice, texto) {
  const alvo = texto.replaceAll('\\', '/').replace(/^\.\//, '')
  const todos = Object.keys(indice.arquivos)
  const exato = todos.find((p) => p === alvo) ?? todos.find((p) => alvo.toLowerCase().endsWith(`/${p.toLowerCase()}`))
  if (exato) return { arquivo: exato }
  const nome = alvo.toLowerCase()
  const porNome = todos.filter((p) => p.toLowerCase().endsWith(`/${nome}`) || p.split('/').pop().toLowerCase().replace(/\.[^.]+$/, '') === nome)
  if (porNome.length === 1) return { arquivo: porNome[0] }
  return { candidatos: porNome.length ? porNome : todos.filter((p) => p.toLowerCase().includes(nome)).slice(0, 12) }
}

export function analisarImpacto(indice, alvos, { profundidade = 2 } = {}) {
  const { arquivos, ligacoes, ipc } = indice
  const dependentesDe = agrupar(ligacoes, 'para', 'de')
  const soTipo = new Set(ligacoes.filter((l) => l.soTipo).map((l) => `${l.de}\n${l.para}`))
  const ehTeste = (p) => arquivos[p].categoria === 'teste'

  const nivel = new Map(alvos.map((a) => [a, 0]))
  const via = new Map()
  const testesDiretos = new Set(alvos.filter(ehTeste))
  const testesIndiretos = new Set()
  let fila = alvos.filter((a) => !ehTeste(a))
  for (let n = 1; fila.length; n++) {
    const proxima = []
    for (const p of fila) for (const d of dependentesDe.get(p) ?? []) {
      if (ehTeste(d)) { (n === 1 ? testesDiretos : testesIndiretos).add(d); continue }
      if (nivel.has(d) || n > profundidade) continue
      nivel.set(d, n); via.set(d, p); proxima.push(d)
    }
    fila = proxima
  }
  for (const t of testesDiretos) testesIndiretos.delete(t)

  const dependentes = [...nivel].filter(([, n]) => n > 0).map(([arquivo, n]) => ({ arquivo, nivel: n, via: via.get(arquivo), soTipo: soTipo.has(`${arquivo}\n${via.get(arquivo)}`), modulo: arquivos[arquivo].modulo, categoria: arquivos[arquivo].categoria }))
    .sort((a, b) => a.nivel - b.nivel || a.arquivo.localeCompare(b.arquivo))

  // Pelo canal exato: seguir o arquivo de handlers inteiro acusaria quase todas as telas.
  const alcancados = new Set([...alvos, ...dependentes.filter((d) => camadaDe(d.arquivo) !== 'ponte').map((d) => d.arquivo)])
  const canais = ipc.filter((c) => c.servicos.some((s) => alcancados.has(s)) || c.provedores.some((p) => alcancados.has(p)))
    .map((c) => ({ ...c, direto: [...c.servicos, ...c.provedores].some((s) => alvos.includes(s)) }))
    .sort((a, b) => b.direto - a.direto || a.canal.localeCompare(b.canal))
  const telasDeCanal = [...new Set(canais.flatMap((c) => c.telas))].sort()

  const simbolos = alvos.flatMap((a) => Object.entries(indice.simbolos[a] ?? {}).map(([nome, usos]) => {
    const producao = usos.filter((u) => !ehTeste(u))
    return { arquivo: a, nome, usos: producao.length, testes: usos.length - producao.length }
  })).filter((s) => s.usos).sort((a, b) => b.usos - a.usos || a.nome.localeCompare(b.nome))

  const diretos = dependentes.filter((d) => d.nivel === 1)
  const modulos = [...new Set(dependentes.map((d) => d.modulo))]
  const motivos = []
  let pontos = 0
  const soma = (p, m) => { pontos += p; motivos.push(m) }
  for (const m of new Set(alvos.filter((a) => arquivos[a].categoria === 'producao').map((a) => arquivos[a].modulo))) if (AREAS_SENSIVEIS[m]) soma(2, `${nomeDeModulo(m)}: ${AREAS_SENSIVEIS[m]}`)
  if (diretos.length >= 5) soma(diretos.length >= 25 ? 3 : diretos.length >= 10 ? 2 : 1, `${diretos.length} arquivos dependem diretamente`)
  if (modulos.length >= 4) soma(1, `alcança ${modulos.length} módulos`)
  const correcoes = Math.max(0, ...alvos.map((a) => arquivos[a].correcoes))
  if (correcoes >= 3) soma(correcoes >= 8 ? 2 : 1, `${correcoes} correções no histórico do Git`)
  if (canais.some((c) => c.direto)) soma(1, `${canais.filter((c) => c.direto).length} canais IPC usam o arquivo diretamente`)
  const semTeste = alvos.filter((a) => arquivos[a].categoria === 'producao' && !(dependentesDe.get(a) ?? []).some(ehTeste))
  if (semTeste.length) soma(1, `sem teste que importe diretamente: ${semTeste.map((a) => a.split('/').pop()).slice(0, 4).join(', ')}${semTeste.length > 4 ? '…' : ''}`)

  return {
    alvos: alvos.map((a) => ({ arquivo: a, ...arquivos[a] })),
    risco: { nivel: pontos >= 6 ? 'crítico' : pontos >= 4 ? 'alto' : pontos >= 2 ? 'médio' : 'baixo', pontos, motivos },
    dependentes, modulos, simbolos,
    ipc: canais, telas: telasDeCanal,
    canaisUsados: ipc.filter((c) => c.telas.some((t) => alvos.includes(t))),
    testes: { diretos: [...testesDiretos].sort(), indiretos: [...testesIndiretos].sort() },
    docs: [...new Set(alvos.flatMap((a) => indice.docs[a] ?? []))].sort(),
  }
}

export function descreverImpacto(r, { todos = false, profundidade = 2 } = {}) {
  const s = []
  const max = todos ? Infinity : 12
  const lista = (titulo, itens, formato = (x) => x) => {
    if (!itens.length) return
    s.push('', `${titulo} (${itens.length})`)
    for (const i of itens.slice(0, max)) s.push(`  ${formato(i)}`)
    if (itens.length > max) s.push(`  … mais ${itens.length - max} (use --todos)`)
  }
  for (const a of r.alvos.slice(0, max)) s.push(`${a.arquivo}  [${nomeDeModulo(a.modulo)}; ${a.categoria}; ${a.linhas} linhas; ${a.correcoes} correções]`)
  if (r.alvos.length > max) s.push(`… mais ${r.alvos.length - max} alvos`)
  s.push(`Risco estimado: ${r.risco.nivel}`)
  for (const m of r.risco.motivos) s.push(`  - ${m}`)
  lista('Símbolos mais usados por fora', r.simbolos.slice(0, todos ? Infinity : 8), (x) => `${x.nome}  ${x.usos} arquivos${x.testes ? ` + ${x.testes} testes` : ''}`)
  for (let n = 1; n <= profundidade; n++) lista(n === 1 ? 'Dependem diretamente' : `Dependem a ${n} passos`, r.dependentes.filter((d) => d.nivel === n), (d) => `${d.arquivo}${d.soTipo ? '  (só tipo)' : ''}${n > 1 ? `  via ${d.via.split('/').pop()}` : ''}`)
  lista('Canais IPC que passam por aqui', r.ipc, (c) => `${c.canal}${c.direto ? '' : '  (indireto)'} -> ${c.telas.map((t) => t.split('/').pop()).slice(0, 4).join(', ') || 'nenhuma tela detectada'}`)
  lista('Canais IPC que esta tela consome', r.canaisUsados, (c) => `${c.canal} -> ${c.servicos.map((t) => t.split('/').pop()).slice(0, 4).join(', ') || c.provedores.map((t) => t.split('/').pop()).join(', ')}`)
  lista('Testes diretos', r.testes.diretos)
  lista('Testes indiretos', r.testes.indiretos)
  lista('Documentos que citam', r.docs)
  const vitest = r.testes.diretos.filter((t) => t.startsWith('src/'))
  if (vitest.length) s.push('', `Rodar primeiro: npx.cmd vitest run ${vitest.slice(0, 15).join(' ')}${vitest.length > 15 ? `  (+${vitest.length - 15})` : ''}`)
  s.push('', 'Mapa estático: injeção, callbacks e nomes montados em texto podem faltar. Confirme com rg antes de apagar ou renomear.')
  return s.join('\n')
}
