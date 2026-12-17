import path from 'node:path'
import { ATLAS_DEV_APP_NAME } from '../../../shared/devUpdateChannel'

/** Keep the existing isolated pilot database; never select the official appData folder. */
export function resolveInstalledDevProfile(input: {
  appData: string
  platform: string
  env?: Record<string, string | undefined>
  exists: (candidate: string) => boolean
  realpath?: (candidate: string) => string
}): string {
  const p = input.platform === 'win32' ? path.win32 : path.posix
  const env = input.env ?? {}
  const stable = p.resolve(input.appData, 'Atlas Studio')
  const canonical = (candidate: string) => {
    let actual = p.resolve(candidate)
    try { actual = input.realpath?.(actual) ?? actual } catch { /* a new directory does not exist yet */ }
    actual = p.resolve(actual)
    return input.platform === 'win32' ? actual.toLowerCase() : actual
  }
  const stablePath = canonical(stable)
  const safe = (candidate: string) => {
    const normalized = canonical(candidate)
    return normalized !== stablePath && !normalized.startsWith(stablePath + p.sep)
  }
  // Disposable CI/test launches must not open a real pilot profile.
  if (env.ATLAS_ISOLATED_TEST_INSTANCE === '1' && env.VITEST === 'true' && env.ATLAS_USER_DATA_DIR && safe(env.ATLAS_USER_DATA_DIR)) {
    return p.resolve(env.ATLAS_USER_DATA_DIR)
  }
  const candidates = input.platform === 'win32'
    ? ['D:\\Projetos\\AtlasStudio-Piloto\\user-data', 'C:\\Projetos\\AtlasStudio-Piloto\\user-data']
    : []
  const fallback = p.join(input.appData, ATLAS_DEV_APP_NAME)
  // Prefer a real existing pilot database, matching the launcher priority.
  const existing = [...candidates, fallback].find(candidate => safe(candidate) && input.exists(p.join(candidate, 'atlas-studio.db')))
    ?? candidates.find(candidate => safe(candidate) && input.exists(candidate))
  if (existing) return existing
  if (!safe(fallback)) throw new Error('Perfil Dev aponta para a instalação oficial. Abertura interrompida para proteger os dados.')
  return fallback
}
