import { describe, expect, it } from 'vitest'
import { createHash } from 'node:crypto'
import { atlasDevInstallerName, isAtlasDevUpdateInfo, isAtlasDevVersion, isNewerAtlasDevVersion } from './devUpdateChannel'
import { resolveAtlasRuntimeEnvironment } from './runtimeEnvironment'

describe('isolated Dev update channel', () => {
  const version = '2.0.42-dev.12'
  const path = atlasDevInstallerName(version)
  const sha512 = createHash('sha512').update('synthetic installer').digest('base64')
  const info = { version, tag: 'v' + version, path, sha512, files: [{ url: path, sha512, size: 42 }] }
  it('accepts only numbered Dev versions', () => {
    expect(isAtlasDevVersion(version)).toBe(true)
    for (const invalid of ['2.0.42', '2.0.42-beta.1', '2.0.42-dev', '2.0.42-dev.01', '2.0.42-dev.2+other', undefined]) {
      expect(isAtlasDevVersion(invalid)).toBe(false)
    }
  })
  it('compares version and run numerically without downgrades', () => {
    expect(isNewerAtlasDevVersion(version, '2.0.42-dev.9')).toBe(true)
    expect(isNewerAtlasDevVersion('2.0.43-dev.1', version)).toBe(true)
    expect(isNewerAtlasDevVersion('2.0.41-dev.99', version)).toBe(false)
    expect(isNewerAtlasDevVersion(version, version)).toBe(false)
    expect(isNewerAtlasDevVersion('2.0.99', version)).toBe(false)
  })
  it('rejects wrong channels, tags, filenames, hashes and missing installer metadata', () => {
    expect(isAtlasDevUpdateInfo(info)).toBe(true)
    for (const patch of [{ version: '2.0.42' }, { tag: 'v2.0.42-dev.11' }, { path: 'AtlasStudio-Setup-2.0.42.exe' },
      { sha512: 'bad' }, { files: [{ url: path, sha512, size: 0 }] }, { files: [] }]) {
      expect(isAtlasDevUpdateInfo({ ...info, ...patch })).toBe(false)
    }
  })
  it('labels packaged Dev and keeps official build identity separate', () => {
    expect(resolveAtlasRuntimeEnvironment({}, true, version).kind).toBe('dev_pilot')
    expect(resolveAtlasRuntimeEnvironment({ ATLAS_INSTALLED_DEV_CHANNEL: '1' }, true).kind).toBe('dev_pilot')
    expect(resolveAtlasRuntimeEnvironment({ ATLAS_PROFILE: 'dev-pilot' }, true, '2.0.41').kind).toBe('production')
    expect(resolveAtlasRuntimeEnvironment({}, false).kind).toBe('dev_local')
  })
})
