import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  BUNDLED_RUNTIMES_SPEC,
  isStagedFlowPilotValid,
  isStagedUvValid,
  verifySha256Buffer,
} from './prepare-bundled-runtimes.mjs'
import { AI_MODELS_SPEC, hostHash, isStagedAiModelsValid, stageAiModels } from './prepare-ai-models.mjs'

function writeAiModels(dir, manifest = {}) {
  const service = '// serviço'
  fs.writeFileSync(path.join(dir, 'service.mjs'), service)
  fs.writeFileSync(path.join(dir, 'LICENSE'), 'MIT')
  fs.writeFileSync(path.join(dir, 'THIRD_PARTY_LICENSES.txt'), 'licenças')
  fs.writeFileSync(path.join(dir, '.atlas-bundle-manifest.json'), JSON.stringify({
    tool: 'ai-models',
    commit: AI_MODELS_SPEC.commit,
    hostSha256: hostHash(),
    serviceSha256: createHash('sha256').update(service).digest('hex'),
    ...manifest,
  }))
}

test('verifySha256Buffer validates exact hex digests', () => {
  const sample = Buffer.from('atlas-studio-runtime')
  const ok = verifySha256Buffer(sample, 'e52d52c1b4706e1bb4205db0c849f896959dc77a28eb245f8c74a4d60330bb6e')
  assert.equal(ok.actual.length, 64)
  assert.equal(verifySha256Buffer(sample, ok.actual).ok, true)
  assert.equal(verifySha256Buffer(sample, '0'.repeat(64)).ok, false)
})

test('isStagedFlowPilotValid and isStagedUvValid verify required runtime files and pinned manifests', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-runtime-spec-'))
  try {
    const fpDir = path.join(root, 'flowpilot')
    assert.equal(isStagedFlowPilotValid(fpDir), false)
    fs.mkdirSync(path.join(fpDir, 'dist', 'server'), { recursive: true })
    fs.mkdirSync(path.join(fpDir, 'dist', 'cli'), { recursive: true })
    fs.mkdirSync(path.join(fpDir, 'node_modules', 'playwright-core'), { recursive: true })
    fs.writeFileSync(path.join(fpDir, 'dist', 'server', 'main.js'), '// server')
    fs.writeFileSync(path.join(fpDir, 'dist', 'cli', 'index.js'), '// cli')
    fs.writeFileSync(path.join(fpDir, 'package.json'), '{"version":"0.1.5"}')
    fs.writeFileSync(path.join(fpDir, 'node_modules', 'playwright-core', 'package.json'), '{}')
    fs.writeFileSync(
      path.join(fpDir, '.atlas-bundle-manifest.json'),
      JSON.stringify({
        tool: 'flowpilot',
        version: BUNDLED_RUNTIMES_SPEC.flowpilot.version,
        commit: BUNDLED_RUNTIMES_SPEC.flowpilot.commit,
      }),
    )
    assert.equal(isStagedFlowPilotValid(fpDir), true)

    const uvDir = path.join(root, 'uv')
    assert.equal(isStagedUvValid(uvDir), false)
    fs.mkdirSync(uvDir, { recursive: true })
    const exeName = process.platform === 'win32' ? 'uv.exe' : 'uv'
    fs.writeFileSync(path.join(uvDir, exeName), Buffer.alloc(1_100_000, 1))
    fs.writeFileSync(
      path.join(uvDir, '.atlas-bundle-manifest.json'),
      JSON.stringify({
        tool: 'uv',
        version: BUNDLED_RUNTIMES_SPEC.uv.version,
        sha256: BUNDLED_RUNTIMES_SPEC.uv.sha256,
      }),
    )
    assert.equal(isStagedUvValid(uvDir), true)
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('isStagedAiModelsValid refuses an empty folder, another commit and a changed file', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-ai-models-'))
  try {
    assert.equal(isStagedAiModelsValid(dir), false)
    writeAiModels(dir)
    assert.equal(isStagedAiModelsValid(dir), true)
    writeAiModels(dir, { commit: '0'.repeat(40) })
    assert.equal(isStagedAiModelsValid(dir), false)
    writeAiModels(dir)
    fs.appendFileSync(path.join(dir, 'service.mjs'), '// alterado')
    assert.equal(isStagedAiModelsValid(dir), false)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('stageAiModels copies only the approved files into resources', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-ai-stage-'))
  try {
    const source = path.join(root, 'ai-models')
    const resources = path.join(root, 'resources')
    assert.throws(() => stageAiModels(source, resources), /runtime:bundle/)
    fs.mkdirSync(source)
    writeAiModels(source)
    fs.writeFileSync(path.join(source, 'service-test.mjs'), '// teste')
    stageAiModels(source, resources)
    assert.deepEqual(fs.readdirSync(path.join(resources, 'ai-models')).sort(), ['.atlas-bundle-manifest.json', 'LICENSE', 'THIRD_PARTY_LICENSES.txt', 'service.mjs'])
    fs.appendFileSync(path.join(source, 'service.mjs'), '// alterado')
    assert.throws(() => stageAiModels(source, resources), /runtime:bundle/)
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})
