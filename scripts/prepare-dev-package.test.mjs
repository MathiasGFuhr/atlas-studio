import assert from 'node:assert/strict'
import test from 'node:test'
import { makeDevPackage } from './prepare-dev-package.mjs'

const source = { name: 'atlas-studio', productName: 'Atlas Studio', version: '2.0.40',
  build: { appId: 'com.atlasstudio.app', productName: 'Atlas Studio', directories: { output: 'release' },
    win: { artifactName: 'AtlasStudio-Setup-${version}.${ext}' }, publish: { channel: 'latest' } } }
test('Dev packaging is isolated and leaves stable metadata unchanged', () => {
  const before = structuredClone(source)
  const dev = makeDevPackage(source, 15)
  assert.deepEqual(source, before)
  assert.equal(dev.version, '2.0.42-dev.15')
  assert.equal(dev.name, 'atlas-studio-dev')
  assert.equal(dev.productName, 'Atlas Studio Dev')
  assert.equal(dev.build.appId, 'com.atlasstudio.dev')
  assert.equal(dev.build.productName, 'Atlas Studio Dev')
  assert.equal(dev.build.directories.output, 'release-dev')
  assert.equal(dev.build.win.artifactName, 'AtlasStudioDev-Setup-${version}.${ext}')
  assert.equal(dev.build.publish.channel, 'dev')
  assert.equal(dev.build.publish.releaseType, 'prerelease')
  assert.equal(dev.build.generateUpdatesFilesForAllChannels, false)
  assert.equal(dev.build.nsis.deleteAppDataOnUninstall, false)
})
test('run numbers and newer base versions stay monotonic', () => {
  assert.equal(makeDevPackage(source, 16).version, '2.0.42-dev.16')
  assert.equal(makeDevPackage({ ...source, version: '2.1.0' }, 17).version, '2.1.0-dev.17')
  assert.throws(() => makeDevPackage(source, 0))
  assert.throws(() => makeDevPackage(source, '1.1'))
})
