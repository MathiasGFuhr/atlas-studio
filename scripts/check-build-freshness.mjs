// Uso: node scripts/check-build-freshness.mjs  → exit 0 (bundle atualizado) | 2 (desatualizado) | 3 (sem build-info)
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { checkBuildFreshness } from './lib/sourceFingerprint.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const res = checkBuildFreshness(repoRoot)
console.log(JSON.stringify({ fresh: res.fresh, reason: res.reason, commit: res.info?.commitShort ?? null, builtAt: res.info?.builtAt ?? null }))
process.exit(res.fresh ? 0 : res.reason === 'missing_build_info' ? 3 : 2)
