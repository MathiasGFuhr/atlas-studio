/** The custom prerelease channel must never accept stable or other preview packages. */
export const ATLAS_DEV_APP_NAME = 'Atlas Studio Dev'
export const ATLAS_DEV_APP_ID = 'com.atlasstudio.dev'
export const ATLAS_DEV_CHANNEL = 'dev'
export const ATLAS_DEV_REPOSITORY = { owner: 'MathiasGFuhr', repo: 'atlas-studio' } as const
const DEV_VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)-dev\.(0|[1-9]\d*)$/

export function isAtlasDevVersion(version: unknown): version is string {
  return typeof version === 'string' && DEV_VERSION.test(version)
}

export function isNewerAtlasDevVersion(latest: string, current: string): boolean {
  const a = DEV_VERSION.exec(latest)
  const b = DEV_VERSION.exec(current)
  if (!a || !b) return false
  for (let i = 1; i <= 4; i++) {
    const left = BigInt(a[i]!)
    const right = BigInt(b[i]!)
    if (left !== right) return left > right
  }
  return false
}

export function atlasDevInstallerName(version: string): string {
  return `AtlasStudioDev-Setup-${version}.exe`
}

/** Fail closed before downloading, even if the provider unexpectedly falls back to latest.yml. */
export function isAtlasDevUpdateInfo(info: unknown): boolean {
  if (!info || typeof info !== 'object') return false
  const candidate = info as { version?: unknown; tag?: unknown; path?: unknown; sha512?: unknown; files?: unknown }
  if (!isAtlasDevVersion(candidate.version) || candidate.tag !== `v${candidate.version}`) return false
  const filename = atlasDevInstallerName(candidate.version)
  if (candidate.path !== filename || typeof candidate.sha512 !== 'string' ||
      !/^[A-Za-z0-9+/]{86}==$/.test(candidate.sha512) || !Array.isArray(candidate.files)) return false
  return candidate.files.some(file => file && typeof file === 'object' &&
    file.url === filename && file.sha512 === candidate.sha512 &&
    Number.isSafeInteger(file.size) && file.size > 0)
}
