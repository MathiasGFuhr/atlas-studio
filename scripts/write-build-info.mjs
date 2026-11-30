// Executado ao final de `npm run build`: registra commit, data e hashes do fonte e do bundle compilado.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { BUILD_INFO_FILE, computeBundleHash, computeSourceFingerprint } from './lib/sourceFingerprint.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function git(args) {
  try {
    return execFileSync('git', args, { cwd: repoRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  } catch {
    return null
  }
}

const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'))
const commit = git(['rev-parse', 'HEAD'])
const dirtyFiles = (git(['status', '--porcelain', '--untracked-files=normal']) ?? '').split('\n').filter(Boolean)

const info = {
  product: pkg.productName ?? pkg.name,
  version: pkg.version,
  commit,
  commitShort: commit ? commit.slice(0, 7) : null,
  branch: git(['rev-parse', '--abbrev-ref', 'HEAD']),
  dirty: dirtyFiles.length > 0,
  dirtyFileCount: dirtyFiles.length,
  builtAt: new Date().toISOString(),
  ...computeSourceFingerprint(repoRoot),
  ...computeBundleHash(repoRoot),
}

const outPath = path.join(repoRoot, BUILD_INFO_FILE)
fs.mkdirSync(path.dirname(outPath), { recursive: true })
fs.writeFileSync(outPath, `${JSON.stringify(info, null, 2)}\n`, 'utf8')
console.log(
  `[atlas-build] build-info: commit=${info.commitShort}${info.dirty ? '+dirty' : ''} source=${info.sourceHash.slice(0, 12)} bundle=${info.bundleHash.slice(0, 12)} (${info.bundleFileCount} arquivos)`,
)
