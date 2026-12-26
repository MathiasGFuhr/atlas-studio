/**
 * Prepara o serviço dos modelos gratuitos: FreeLLMAPI em commit fixo, empacotado em um arquivo.
 * Uso: node scripts/prepare-ai-models.mjs [--force] [--source PASTA_DO_CLONE]
 */
import { execFileSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const HOST_DIR = path.join(REPO_ROOT, 'scripts', 'ai-models')
const MANIFEST = '.atlas-bundle-manifest.json'
const CATALOG_URL = 'https://api.freellmapi.co/v1/latest'

export const AI_MODELS_SPEC = {
  commit: '13acc91df9319a3911b97bd6b7b0bc68554b21a5',
  sha256: 'ba7913893ba5b6926dc1a7fc309f801a8b7f64a230be244fc176cd63f26074e3',
  tarballUrl: 'https://codeload.github.com/tashfeenahmed/freellmapi/tar.gz/13acc91df9319a3911b97bd6b7b0bc68554b21a5',
  license: 'MIT',
  targetDir: path.join(REPO_ROOT, 'build-runtime', 'ai-models'),
  testDir: path.join(REPO_ROOT, 'build-runtime', 'ai-models-test'),
}

const sha256 = (data) => crypto.createHash('sha256').update(data).digest('hex')

export function hostHash() {
  return sha256(['host.ts', 'egressFence.ts', 'quiet.ts'].map((name) => fs.readFileSync(path.join(HOST_DIR, name), 'utf8').replace(/\r\n/g, '\n')).join('\0'))
}

/** Confere commit, integridade do arquivo e se ele nasceu do host atual. */
export function isStagedAiModelsValid(dir = AI_MODELS_SPEC.targetDir) {
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, MANIFEST), 'utf8'))
    return (
      manifest.tool === 'ai-models' &&
      manifest.commit === AI_MODELS_SPEC.commit &&
      manifest.hostSha256 === hostHash() &&
      manifest.serviceSha256 === sha256(fs.readFileSync(path.join(dir, 'service.mjs'))) &&
      ['LICENSE', 'THIRD_PARTY_LICENSES.txt'].every((name) => fs.statSync(path.join(dir, name)).size > 0)
    )
  } catch {
    return false
  }
}

/** Copia para o aplicativo só os arquivos aprovados; o pacote de teste nunca vai junto. */
export function stageAiModels(source, resourcesDir) {
  if (!isStagedAiModelsValid(source)) throw new Error(`Modelos gratuitos não preparados em ${source}. Rode "npm run runtime:bundle" antes de empacotar.`)
  const target = path.join(resourcesDir, 'ai-models')
  fs.rmSync(target, { recursive: true, force: true })
  fs.mkdirSync(target, { recursive: true })
  for (const name of ['service.mjs', 'LICENSE', 'THIRD_PARTY_LICENSES.txt', MANIFEST]) fs.copyFileSync(path.join(source, name), path.join(target, name))
}

async function download(tmpDir) {
  const response = await fetch(AI_MODELS_SPEC.tarballUrl)
  if (!response.ok) throw new Error(`HTTP ${response.status} ao baixar o FreeLLMAPI`)
  const bytes = Buffer.from(await response.arrayBuffer())
  if (sha256(bytes) !== AI_MODELS_SPEC.sha256) throw new Error(`SHA-256 inesperado do FreeLLMAPI: ${sha256(bytes)}`)
  const tarball = path.join(tmpDir, 'freellmapi.tar.gz')
  fs.writeFileSync(tarball, bytes)
  // Nome relativo: o tar do Git Bash lê "C:" como nome de servidor.
  execFileSync('tar', ['-xzf', path.basename(tarball)], { cwd: tmpDir, stdio: 'inherit', windowsHide: true })
  const source = path.join(tmpDir, `freellmapi-${AI_MODELS_SPEC.commit}`)
  const args = ['ci', '--ignore-scripts', '--no-fund', '--no-audit', '--workspace', 'server', '--include-workspace-root']
  if (process.platform === 'win32') execFileSync(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', 'npm.cmd', ...args], { cwd: source, stdio: 'inherit', windowsHide: true })
  else execFileSync('npm', args, { cwd: source, stdio: 'inherit' })
  return source
}

function checkedClone(source) {
  const git = (...args) => execFileSync('git', ['-C', source, ...args], { encoding: 'utf8', windowsHide: true }).trim()
  if (git('rev-parse', 'HEAD') !== AI_MODELS_SPEC.commit || git('status', '--porcelain', '--untracked-files=no')) {
    throw new Error('A pasta indicada não está no commit fixo do FreeLLMAPI ou foi alterada.')
  }
  return source
}

function licenses(metafile, source) {
  const packages = new Map()
  for (const input of Object.keys(metafile.inputs)) {
    const match = /^(.*node_modules\/(?:@[^/]+\/)?[^/]+)\//.exec(input.replace(/\\/g, '/'))
    if (match) packages.set(match[1], path.resolve(source, match[1]))
  }
  const text = [...packages.values()].map((dir) => {
    const info = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'))
    const file = fs.readdirSync(dir).find((name) => /^(licen[cs]e|copying)/i.test(name))
    return `${info.name} ${info.version} (${info.license ?? 'licença não declarada'})\n\n${file ? fs.readFileSync(path.join(dir, file), 'utf8').trim() : 'O pacote não traz arquivo de licença.'}`
  })
  return `${[...new Set(text)].sort().join(`\n\n${'-'.repeat(72)}\n\n`)}\n`
}

async function bundle(source, entry, outfile) {
  const esbuild = createRequire(path.join(source, 'package.json'))('esbuild')
  const result = await esbuild.build({
    entryPoints: [path.join(HOST_DIR, entry)],
    absWorkingDir: source,
    outfile,
    bundle: true,
    minify: true,
    metafile: true,
    platform: 'node',
    format: 'esm',
    target: 'node20',
    logLevel: 'error',
    alias: { freellm: path.join(source, 'server', 'src') },
    external: ['better-sqlite3', 'sharp'],
    banner: { js: "import { createRequire as __atlasRequire } from 'node:module'; const require = __atlasRequire(import.meta.url);" },
  })
  // O esbuild segue rodando de dentro da pasta temporária e impediria apagá-la no Windows.
  await esbuild.stop()
  return result.metafile
}

export async function prepareAiModels({ force = false, source = null } = {}) {
  const { targetDir, testDir, commit } = AI_MODELS_SPEC
  if (!force && isStagedAiModelsValid() && fs.existsSync(path.join(testDir, 'service-test.mjs'))) {
    console.log(`[runtime:bundle] Modelos gratuitos já preparados em ${targetDir}`)
    return
  }
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-bundle-ai-models-'))
  try {
    const from = source ? checkedClone(path.resolve(source)) : await download(tmpDir)
    fs.rmSync(targetDir, { recursive: true, force: true })
    fs.rmSync(testDir, { recursive: true, force: true })
    fs.mkdirSync(targetDir, { recursive: true })
    fs.mkdirSync(testDir, { recursive: true })

    const metafile = await bundle(from, 'host.ts', path.join(targetDir, 'service.mjs'))
    fs.copyFileSync(path.join(from, 'LICENSE'), path.join(targetDir, 'LICENSE'))
    fs.writeFileSync(path.join(targetDir, 'THIRD_PARTY_LICENSES.txt'), licenses(metafile, from))
    fs.writeFileSync(path.join(targetDir, MANIFEST), JSON.stringify({
      tool: 'ai-models', commit, license: AI_MODELS_SPEC.license, hostSha256: hostHash(),
      serviceSha256: sha256(fs.readFileSync(path.join(targetDir, 'service.mjs'))), preparedAt: new Date().toISOString(),
    }, null, 2))

    // Só para testes: provedores simulados e uma cópia do catálogo assinado.
    await bundle(from, 'testEntry.ts', path.join(testDir, 'service-test.mjs'))
    const catalog = await fetch(CATALOG_URL)
    const signature = catalog.headers.get('x-catalog-signature')
    if (!catalog.ok || !signature) throw new Error('Não foi possível obter o catálogo assinado para os testes.')
    fs.writeFileSync(path.join(testDir, 'catalog.json'), Buffer.from(await catalog.arrayBuffer()))
    fs.writeFileSync(path.join(testDir, 'catalog.json.sig'), signature)

    if (!isStagedAiModelsValid()) throw new Error('Validação final dos modelos gratuitos falhou.')
    console.log(`[runtime:bundle] Modelos gratuitos prontos em ${targetDir}`)
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  const sourceAt = args.indexOf('--source')
  prepareAiModels({ force: args.includes('--force'), source: sourceAt >= 0 ? args[sourceAt + 1] : null }).catch((error) => {
    console.error('[runtime:bundle] Falha ao preparar os modelos gratuitos:', error)
    process.exit(1)
  })
}
