/**
 * Compila o palco do instalador (scripts/installer/palco) em build-runtime/palco/AtlasPalco.exe.
 * Usa o compilador C# que já vem no Windows. Chamado pelo afterPack, antes de o NSIS montar o instalador.
 *
 * Uso manual: node scripts/installer/build-palco.cjs [pasta-do-app-empacotado]
 */
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const { execFileSync } = require('node:child_process')

const RAIZ = path.resolve(__dirname, '../..')
const FONTE = path.join(__dirname, 'palco')
const SAIDA = path.join(RAIZ, 'build-runtime', 'palco')

/** Junta os shaders do "Mergulho" e os do instalador, convertidos de WebGL 2 para OpenGL 3.3. */
function shaders() {
  const contexto = { window: {} }
  vm.createContext(contexto)
  for (const arquivo of [path.join(RAIZ, 'scripts/cinematic/abertura/shaders.js'), path.join(FONTE, 'sombras.js')]) {
    vm.runInContext(fs.readFileSync(arquivo, 'utf8'), contexto, { filename: arquivo })
  }
  const todos = { ...contexto.window.SHADERS, ...contexto.window.PALCO }
  return Object.entries(todos)
    .map(([nome, texto]) => `\n=== ${nome}\n${texto.replace('#version 300 es', '#version 330 core').replace(/precision highp \w+;/g, '')}`)
    .join('\n')
}

/** Novidades da versão, em frases: vêm do campo body do workflow de release. Sem workflow, lista vazia. */
function novidades(versao, pasta = path.join(RAIZ, '.github/workflows')) {
  const arquivo = path.join(pasta, `release-atlas-${versao}.yml`)
  if (!fs.existsSync(arquivo)) return []
  const achado = /-f 'body=((?:[^']|'')*)'/.exec(fs.readFileSync(arquivo, 'utf8'))
  if (!achado || achado[1].startsWith('PREENCHER')) return []
  const texto = achado[1]
    .replace(/''/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^Atlas Studio [\d.]+(?: sobre a base oficial [\d.]+)?\s*:\s*/, '')
  return texto
    .split(/(?<=[.!?])\s+(?=\p{Lu})/u)
    .map((frase) => frase.trim())
    .filter(Boolean)
    .map((frase) => frase[0].toUpperCase() + frase.slice(1))
}

function tamanhoDaPasta(pasta) {
  let total = 0
  for (const item of fs.readdirSync(pasta, { withFileTypes: true })) {
    const alvo = path.join(pasta, item.name)
    total += item.isDirectory() ? tamanhoDaPasta(alvo) : fs.statSync(alvo).size
  }
  return total
}

function compilar({ versao, pastaDoApp, saida = SAIDA }) {
  fs.mkdirSync(saida, { recursive: true })
  const tamanho = pastaDoApp ? tamanhoDaPasta(pastaDoApp) : 650_000_000
  fs.writeFileSync(path.join(saida, 'sombras.txt'), shaders())
  fs.writeFileSync(path.join(saida, 'dados.txt'), [`tamanho=${tamanho}`, ...novidades(versao).map((n) => `novidade=${n}`)].join('\n'))
  const net = path.join(process.env.WINDIR || 'C:\\Windows', 'Microsoft.NET/Framework64/v4.0.30319')
  const recursos = path.join(FONTE, 'recursos')
  const exe = path.join(saida, 'AtlasPalco.exe')
  execFileSync(
    path.join(net, 'csc.exe'),
    [
      '/nologo', '/target:winexe', '/platform:x64', '/optimize+', '/codepage:65001', '/warnaserror+', `/out:${exe}`,
      `/win32icon:${path.join(RAIZ, 'build/icon.ico')}`,
      '/r:System.dll', '/r:System.Core.dll', '/r:System.Drawing.dll', '/r:System.Windows.Forms.dll',
      ...fs.readdirSync(recursos).map((f) => `/resource:${path.join(recursos, f)},${f}`),
      ...['sombras.txt', 'dados.txt'].map((f) => `/resource:${path.join(saida, f)},${f}`),
      ...fs.readdirSync(FONTE).filter((f) => f.endsWith('.cs')).map((f) => path.join(FONTE, f)),
    ],
    { stdio: 'inherit' },
  )
  return exe
}

module.exports = { compilar, novidades, shaders }

if (require.main === module) {
  const { version } = require(path.join(RAIZ, 'package.json'))
  const exe = compilar({ versao: version, pastaDoApp: process.argv[2] })
  console.log(`[palco] ${exe} (${(fs.statSync(exe).size / 1048576).toFixed(1)} MB)`)
}
