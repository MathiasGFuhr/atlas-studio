import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'

const require = createRequire(import.meta.url)
const yaml = require('js-yaml')
const workflow = yaml.load(readFileSync(new URL('../.github/workflows/release-atlas-dev.yml', import.meta.url), 'utf8'))
const job = workflow.jobs.windows
test('Neural Dev releases can run only from the designated development branch', () => {
  assert.deepEqual(workflow.on.push.branches, ['codex/atlas-neural-core'])
  assert.equal(job.if, "github.repository == 'MathiasGFuhr/atlas-studio' && github.ref == 'refs/heads/codex/atlas-neural-core'")
  assert.equal(workflow.permissions.contents, 'read')
  assert.equal(job.permissions.contents, 'write')
})
test('Neural regression tests, package verification and both smoke checks precede the Dev prerelease', () => {
  const steps = job.steps
  const index = match => steps.findIndex(s => match(s))
  const neural = index(s => s.name?.startsWith('Testar Neural'))
  const packageGate = index(s => s.run?.includes('scripts/verify-dev-release.mjs'))
  const graphSmoke = index(s => s.run?.includes('scripts/neural/graph3d-smoke.mjs'))
  const packagedSmoke = index(s => s.env?.ATLAS_SMOKE_PACKAGED_DEV === '1')
  const publish = index(s => s.name?.startsWith('Publicar pré-release Dev'))
  assert(neural >= 0 && neural < packageGate && packageGate < graphSmoke && graphSmoke < packagedSmoke && packagedSmoke < publish)
  const command = steps[publish].run
  assert(command.includes('--prerelease --latest=false'))
  assert(command.includes('stableBefore') && command.includes('stableAfter'))
  assert(command.includes('Canal estável mudou inesperadamente.'))
  assert(!command.includes('--latest=true'))
  assert(command.includes("'dev.yml'"))
  assert(!command.includes('latest.yml'))
})
