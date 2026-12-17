import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const DEV_BASE_FLOOR = [2, 0, 42]

export function makeDevPackage(metadata, runNumber) {
  if (!/^[1-9]\d*$/.test(String(runNumber))) throw new Error('Número de build Dev inválido.')
  const base = /^(\d+)\.(\d+)\.(\d+)(?:-.*)?$/.exec(metadata.version)
  if (!base) throw new Error('Versão base inválida.')
  const source = base.slice(1, 4).map(Number)
  const sourceIsNewer = source.some((n, i) => n !== DEV_BASE_FLOOR[i] &&
    source.slice(0, i).every((v, j) => v === DEV_BASE_FLOOR[j]) && n > DEV_BASE_FLOOR[i])
  const version = `${(sourceIsNewer ? source : DEV_BASE_FLOOR).join('.')}-dev.${runNumber}`
  const next = structuredClone(metadata)
  next.name = 'atlas-studio-dev'
  next.productName = 'Atlas Studio Dev'
  next.version = version
  next.build.appId = 'com.atlasstudio.dev'
  next.build.productName = 'Atlas Studio Dev'
  next.build.directories.output = 'release-dev'
  next.build.win.artifactName = 'AtlasStudioDev-Setup-${version}.${ext}'
  next.build.detectUpdateChannel = true
  next.build.generateUpdatesFilesForAllChannels = false
  next.build.nsis = {
    oneClick: true,
    perMachine: false,
    allowElevation: false,
    allowToChangeInstallationDirectory: false,
    createDesktopShortcut: true,
    createStartMenuShortcut: true,
    shortcutName: 'Atlas Studio Dev',
    uninstallDisplayName: 'Atlas Studio Dev',
    deleteAppDataOnUninstall: false,
    installerIcon: 'build/icon.ico',
    uninstallerIcon: 'build/icon.ico',
    language: '1046',
    displayLanguageSelector: false,
    runAfterFinish: true,
  }
  next.build.publish = {
    provider: 'github', owner: 'MathiasGFuhr', repo: 'atlas-studio',
    private: false, releaseType: 'prerelease', vPrefixedTagName: true, channel: 'dev',
  }
  return next
}

// The release job runs this in its disposable checkout after npm ci. Never modifies the official manifest in git.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const runNumber = process.argv[2]
  const mode = process.argv[3]
  const next = makeDevPackage(JSON.parse(fs.readFileSync('package.json', 'utf8')), runNumber)
  if (mode !== '--dry-run') {
    if (process.env.GITHUB_ACTIONS !== 'true') throw new Error('Empacotamento Dev: execute em um checkout descartável do CI.')
    fs.writeFileSync('package.json', JSON.stringify(next, null, 2) + '\n')
  }
  process.stdout.write(next.version + '\n')
}
