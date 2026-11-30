// Fonte única de verdade para identificar o código-fonte que gerou um bundle do Atlas Studio.
// Usada por: scripts/write-build-info.mjs (após `vite build`), scripts/check-build-freshness.mjs (launcher)
// e pelo processo principal do Electron (recusa abrir bundle desatualizado em execução não empacotada).
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

/** Arquivos/pastas que influenciam o bundle. Testes não entram (não alteram o código executado). */
const SOURCE_DIRS = ['src', 'extensions/atlas-flow-lipsync/src']
const SOURCE_FILES = [
  'package.json',
  'vite.config.ts',
  'index.html',
  'tsconfig.json',
  'tsconfig.node.json',
  'tsconfig.web.json',
  'extensions/atlas-flow-lipsync/manifest.json',
]
const SOURCE_EXT = /\.(ts|tsx|mts|cts|js|mjs|cjs|jsx|json|css|html|svg|png|jpg|jpeg|webp|ico|woff2?|ttf|py|md)$/i
const EXCLUDED = /(^|\/)(node_modules|dist|dist-electron|__snapshots__)(\/|$)|\.test\.(ts|tsx)$|^src\/test\//i

function walk(root, rel, out) {
  const abs = path.join(root, rel)
  if (!fs.existsSync(abs)) return
  for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
    const childRel = `${rel}/${entry.name}`
    if (EXCLUDED.test(childRel)) continue
    if (entry.isDirectory()) walk(root, childRel, out)
    else if (entry.isFile() && SOURCE_EXT.test(entry.name)) out.push(childRel)
  }
}

/** Normaliza CRLF→LF em texto para que conversões de fim de linha do Git não mudem o fingerprint. */
function readNormalized(absPath) {
  const buf = fs.readFileSync(absPath)
  if (/\.(png|jpg|jpeg|webp|ico|woff2?|ttf)$/i.test(absPath)) return buf
  return Buffer.from(buf.toString('utf8').replace(/\r\n/g, '\n'), 'utf8')
}

export function computeSourceFingerprint(repoRoot) {
  const files = []
  for (const dir of SOURCE_DIRS) walk(repoRoot, dir, files)
  for (const f of SOURCE_FILES) if (fs.existsSync(path.join(repoRoot, f))) files.push(f)
  files.sort()
  const hash = crypto.createHash('sha256')
  for (const rel of files) {
    hash.update(rel)
    hash.update('\0')
    hash.update(readNormalized(path.join(repoRoot, rel)))
    hash.update('\0')
  }
  return { sourceHash: hash.digest('hex'), sourceFileCount: files.length }
}

/** Hash do código compilado efetivamente carregado pelo Electron (main, preload e renderer). */
export function computeBundleHash(repoRoot) {
  const targets = []
  const distElectron = path.join(repoRoot, 'dist-electron')
  if (fs.existsSync(distElectron)) {
    for (const name of fs.readdirSync(distElectron)) {
      if (/\.(js|cjs|mjs)$/i.test(name) && !name.startsWith('e2e-main')) targets.push(`dist-electron/${name}`)
    }
  }
  const distAssets = path.join(repoRoot, 'dist', 'assets')
  if (fs.existsSync(path.join(repoRoot, 'dist', 'index.html'))) targets.push('dist/index.html')
  if (fs.existsSync(distAssets)) {
    for (const name of fs.readdirSync(distAssets)) if (/\.(js|css)$/i.test(name)) targets.push(`dist/assets/${name}`)
  }
  targets.sort()
  const hash = crypto.createHash('sha256')
  for (const rel of targets) {
    hash.update(rel)
    hash.update('\0')
    hash.update(fs.readFileSync(path.join(repoRoot, rel)))
  }
  return { bundleHash: hash.digest('hex'), bundleFileCount: targets.length }
}

export const BUILD_INFO_FILE = 'dist-electron/build-info.json'

export function readBuildInfo(repoRoot) {
  const p = path.join(repoRoot, BUILD_INFO_FILE)
  if (!fs.existsSync(p)) return null
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8'))
  } catch {
    return null
  }
}

/** Compara o código-fonte atual com o fingerprint registrado no último build. */
export function checkBuildFreshness(repoRoot) {
  const info = readBuildInfo(repoRoot)
  if (!info?.sourceHash) return { fresh: false, reason: 'missing_build_info', info: null, current: null }
  const current = computeSourceFingerprint(repoRoot)
  if (current.sourceHash !== info.sourceHash) return { fresh: false, reason: 'source_changed', info, current }
  const bundle = computeBundleHash(repoRoot)
  if (info.bundleHash && bundle.bundleHash !== info.bundleHash) {
    return { fresh: false, reason: 'bundle_modified', info, current }
  }
  return { fresh: true, reason: 'ok', info, current }
}
