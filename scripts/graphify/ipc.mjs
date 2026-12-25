// O Graphify não liga a tela ao processo principal, porque a chamada passa por um canal de texto.
// Esta ponte lê preload, handlers e interface e devolve canal -> handler -> serviços -> telas.
import fs from 'node:fs'
import path from 'node:path'
import ts from 'typescript'

const analisar = (nome, texto) => ts.createSourceFile(nome, texto, ts.ScriptTarget.Latest, true, nome.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
const visitar = (no, fn) => { if (fn(no) !== false) ts.forEachChild(no, (f) => visitar(f, fn)) }

/** `IPC.a.b` -> 'a.b' */
function canalDe(no) {
  if (!no || !ts.isPropertyAccessExpression(no)) return null
  const texto = no.getText().replace(/\s/g, '')
  return texto.startsWith('IPC.') ? texto.slice(4) : null
}
function canaisEm(no) {
  const achados = new Set()
  visitar(no, (n) => { const c = canalDe(n); if (c) { achados.add(c); return false } })
  return [...achados]
}

/** { 'grupo.metodo': [canais] } a partir do objeto exposto em window.atlas. */
export function metodosDoPreload(texto) {
  const metodos = {}
  const descer = (objeto, prefixo) => {
    for (const p of objeto.properties) {
      if (!p.name) continue
      const nome = [...prefixo, p.name.getText().replace(/['"]/g, '')]
      if (ts.isPropertyAssignment(p) && ts.isObjectLiteralExpression(p.initializer)) descer(p.initializer, nome)
      else { const canais = canaisEm(p); if (canais.length) metodos[nome.join('.')] = canais }
    }
  }
  visitar(analisar('preload.ts', texto), (n) => {
    if (ts.isVariableDeclaration(n) && n.name.getText() === 'api' && n.initializer) {
      const alvo = ts.isAsExpression(n.initializer) || ts.isSatisfiesExpression(n.initializer) ? n.initializer.expression : n.initializer
      if (ts.isObjectLiteralExpression(alvo)) descer(alvo, [])
      return false
    }
  })
  return metodos
}

/** { canal: [arquivos usados no corpo do handler] }; resolver(de, especificador) devolve o caminho ou null. */
export function canaisDosHandlers(arquivo, texto, resolver) {
  const fonte = analisar(arquivo, texto)
  const importados = new Map()
  const declarados = new Map()
  const handlers = []
  visitar(fonte, (n) => {
    if (ts.isImportDeclaration(n)) {
      const alvo = resolver(arquivo, n.moduleSpecifier.text)
      const c = n.importClause
      if (alvo && c) {
        if (c.name) importados.set(c.name.text, alvo)
        if (c.namedBindings && ts.isNamespaceImport(c.namedBindings)) importados.set(c.namedBindings.name.text, alvo)
        else for (const e of c.namedBindings?.elements ?? []) importados.set(e.name.text, alvo)
      }
      return false
    }
    if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && ['handle', 'on', 'handleOnce'].includes(n.expression.name.text)) {
      const canal = canalDe(n.arguments[0])
      if (canal) { handlers.push([canal, n.arguments.slice(1)]); return false }
    }
    if ((ts.isFunctionDeclaration(n) || ts.isVariableDeclaration(n) || ts.isClassDeclaration(n)) && n.name && ts.isIdentifier(n.name)) {
      declarados.set(n.name.text, [...(declarados.get(n.name.text) ?? []), n])
    }
  })
  const usados = (raizes) => {
    const achados = new Set()
    const vistos = new Set()
    const pendentes = [...raizes]
    while (pendentes.length) {
      visitar(pendentes.pop(), (n) => {
        if (ts.isTypeNode(n) && !ts.isExpressionWithTypeArguments(n)) return false
        if (ts.isCallExpression(n) && n.expression.kind === ts.SyntaxKind.ImportKeyword && ts.isStringLiteral(n.arguments[0])) {
          const alvo = resolver(arquivo, n.arguments[0].text)
          if (alvo) achados.add(alvo)
        }
        if (!ts.isIdentifier(n) || (ts.isPropertyAccessExpression(n.parent) && n.parent.name === n) || (ts.isPropertyAssignment(n.parent) && n.parent.name === n)) return
        if (importados.has(n.text)) achados.add(importados.get(n.text))
        else if (declarados.has(n.text) && !vistos.has(n.text)) { vistos.add(n.text); pendentes.push(...declarados.get(n.text)) }
      })
    }
    return achados
  }
  const canais = {}
  for (const [canal, args] of handlers) canais[canal] = [...new Set([...(canais[canal] ?? []), ...usados(args)])].sort()
  return canais
}

/** Métodos de window.atlas usados num arquivo da interface. */
export function usosNaInterface(texto, metodos) {
  const conhecidos = new Set(metodos)
  const usos = new Set()
  const apelidos = new Map()
  for (const m of texto.matchAll(/\b(\w+)\s*=\s*(?:\(\)\s*=>\s*)?(?:getAtlasApi\(\)|window\.atlas|api)\s*\??\.\s*(\w+)\s*(?=[;\n,)])/g)) apelidos.set(m[1], m[2])
  // Sobreposição proposital: em `api.a.b.c` testam-se a.b.c, a.b e b.c.
  for (const m of texto.matchAll(/(?<![\w$])(\w+)(?:\(\))?(?=((?:\s*[?!]?\.\s*\w+){1,3}))/g)) {
    const partes = [apelidos.get(m[1]) ?? m[1], ...m[2].split('.').slice(1).map((s) => s.replace(/[\s?!]/g, ''))]
    for (let n = 2; n <= partes.length; n++) if (conhecidos.has(partes.slice(0, n).join('.'))) usos.add(partes.slice(0, n).join('.'))
  }
  return [...usos].sort()
}

/**
 * Imports lidos direto do código, como [de, para, soTipo]. O Graphify perde parte dos import('...') no meio do código.
 */
export function importsDoCodigo(raiz, caminhos) {
  const resolver = resolvedor(raiz)
  const achados = []
  for (const de of caminhos.filter((p) => /^(src|extensions)\/.*\.tsx?$/.test(p))) {
    const texto = fs.readFileSync(path.join(raiz, de), 'utf8')
    for (const spec of new Set(ts.preProcessFile(texto, true, true).importedFiles.map((f) => f.fileName))) {
      const para = resolver(de, spec)
      if (para && para !== de) achados.push([de, para, importSoDeTipo(texto, spec)])
    }
  }
  return achados
}
/** `import type ... from 'x'` e `import('x').Tipo` somem na compilação; `await import('x')` não. */
export function importSoDeTipo(texto, spec) {
  const s = spec.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const estaticos = [...texto.matchAll(new RegExp(`\\b(import|export)\\s+(type\\s)?[^;'"]*?from\\s*['"]${s}['"]|\\bimport\\s*['"]${s}['"]`, 'g'))]
  const emLinha = [...texto.matchAll(new RegExp(`(await\\s+|=>\\s*|return\\s+)?\\bimport\\(\\s*['"]${s}['"]\\s*\\)(\\s*\\.\\s*[A-Z])?`, 'g'))]
  return estaticos.every((m) => m[2]) && emLinha.every((m) => !m[1] && m[2])
}

function resolvedor(raiz) {
  return (de, spec) => {
    const base = spec.startsWith('@shared/') ? `src/shared/${spec.slice(8)}` : spec.startsWith('.') ? path.posix.join(path.posix.dirname(de), spec) : null
    if (!base) return null
    for (const fim of ['', '.ts', '.tsx', '/index.ts', '/index.tsx']) {
      const p = base + fim
      if (fs.existsSync(path.join(raiz, p)) && fs.statSync(path.join(raiz, p)).isFile()) return p
    }
    return null
  }
}

/** Monta a ponte completa lendo os arquivos do repositório. */
export function construirPonteIpc(raiz, caminhos) {
  const ler = (p) => fs.readFileSync(path.join(raiz, p), 'utf8')
  const codigo = caminhos.filter((p) => /\.tsx?$/.test(p) && !/\.test\.tsx?$/.test(p))
  if (!codigo.includes('src/preload/index.ts')) return []
  const metodos = metodosDoPreload(ler('src/preload/index.ts'))
  const canais = new Map()
  const doCanal = (c) => canais.get(c) ?? canais.set(c, { canal: c, metodos: [], provedores: new Set(), servicos: new Set(), telas: new Set() }).get(c)
  for (const [m, lista] of Object.entries(metodos)) for (const c of lista) doCanal(c).metodos.push(m)
  const resolver = resolvedor(raiz)
  for (const p of codigo.filter((x) => x.startsWith('src/main/'))) {
    const texto = ler(p)
    if (!texto.includes('IPC.')) continue
    for (const [c, servicos] of Object.entries(canaisDosHandlers(p, texto, resolver))) {
      const canal = doCanal(c)
      canal.provedores.add(p)
      for (const s of servicos) if (s !== 'src/shared/types.ts') canal.servicos.add(s)
    }
    // Sobram os eventos que o processo principal envia para a tela.
    for (const m of texto.matchAll(/\bIPC((?:\.\w+)+)/g)) if (canais.has(m[1].slice(1))) canais.get(m[1].slice(1)).provedores.add(p)
  }
  const nomes = Object.keys(metodos)
  for (const p of codigo.filter((x) => x.startsWith('src/renderer/'))) {
    for (const m of usosNaInterface(ler(p), nomes)) for (const c of metodos[m]) doCanal(c).telas.add(p)
  }
  return [...canais.values()].sort((a, b) => a.canal.localeCompare(b.canal))
    .map((c) => ({ canal: c.canal, metodo: c.metodos.join(', '), provedores: [...c.provedores].sort(), servicos: [...c.servicos].sort(), telas: [...c.telas].sort() }))
}
