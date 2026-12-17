import { describe, expect, it } from 'vitest'
import { resolveInstalledDevProfile } from './devProfile'

const appData = 'C:\\Users\\Test\\AppData\\Roaming'
const stable = appData + '\\Atlas Studio'
const fallback = appData + '\\Atlas Studio Dev'
const d = 'D:\\Projetos\\AtlasStudio-Piloto\\user-data'
const c = 'C:\\Projetos\\AtlasStudio-Piloto\\user-data'
function resolve(paths: string[], env?: Record<string, string>, realpath?: (p: string) => string) {
  return resolveInstalledDevProfile({ appData, platform: 'win32', env, exists: p => paths.includes(p), realpath })
}
describe('installed Dev profile', () => {
  it('preserves existing pilot DB, preferring the existing DB to an empty directory', () => {
    expect(resolve([d, c + '\\atlas-studio.db'])).toBe(c)
    expect(resolve([d + '\\atlas-studio.db', c + '\\atlas-studio.db'])).toBe(d)
    expect(resolve([d, fallback + '\\atlas-studio.db'])).toBe(fallback)
  })
  it('uses a separate profile and ignores inherited production profile flags', () => {
    expect(resolve([stable + '\\atlas-studio.db'], { ATLAS_USER_DATA_DIR: stable })).toBe(fallback)
    expect(resolve([d], { ATLAS_USER_DATA_DIR: stable })).toBe(d)
    expect(resolve([d + '\\atlas-studio.db'], undefined, p => p === d ? stable : p)).toBe(fallback)
    expect(() => resolve([], undefined, p => p === fallback ? stable : p)).toThrow()
  })
  it('supports an explicit disposable test profile but refuses a production path', () => {
    const env = { ATLAS_ISOLATED_TEST_INSTANCE: '1', VITEST: 'true', ATLAS_USER_DATA_DIR: 'C:\\Temp\\disposable' }
    expect(resolve([], env)).toBe(env.ATLAS_USER_DATA_DIR)
    expect(resolve([], { ...env, ATLAS_USER_DATA_DIR: stable + '\\child' })).toBe(fallback)
  })
})
