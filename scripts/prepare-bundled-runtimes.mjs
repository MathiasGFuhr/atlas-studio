import { execFileSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { isStagedAiModelsValid, prepareAiModels } from './prepare-ai-models.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
export const REPO_ROOT = path.resolve(__dirname, '..')
export const BUILD_RUNTIME_DIR = path.join(REPO_ROOT, 'build-runtime')

export const BUNDLED_RUNTIMES_SPEC = {
  flowpilot: {
    version: '0.1.5',
    commit: 'e0dce06a7e1c7b932f2bbd028e8554cf6b9c4762',
    license: 'MIT',
    tarballUrl:
      'https://codeload.github.com/Rocco3D/FlowPilot/tar.gz/e0dce06a7e1c7b932f2bbd028e8554cf6b9c4762',
    targetDir: path.join(BUILD_RUNTIME_DIR, 'flowpilot'),
  },
  uv: {
    version: '0.14.0',
    license: 'MIT OR Apache-2.0',
    zipUrl:
      'https://github.com/astral-sh/uv/releases/download/0.14.0/uv-x86_64-pc-windows-msvc.zip',
    sha256: '4599e5fcab7f4eb1c1524c2ead0a95f825971b5d32015cdc22477193b4b7e27f',
    targetDir: path.join(BUILD_RUNTIME_DIR, 'tools', 'uv'),
  },
}

const MANIFEST_NAME = '.atlas-bundle-manifest.json'

export function verifySha256Buffer(buffer, expectedHex) {
  const actual = crypto.createHash('sha256').update(buffer).digest('hex').toLowerCase()
  const expected = String(expectedHex || '').trim().toLowerCase()
  return { ok: actual === expected, actual, expected }
}

export function isStagedFlowPilotValid(targetDir = BUNDLED_RUNTIMES_SPEC.flowpilot.targetDir) {
  try {
    const manifestPath = path.join(targetDir, MANIFEST_NAME)
    if (!fs.existsSync(manifestPath)) return false
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
    if (
      manifest.tool !== 'flowpilot' ||
      manifest.version !== BUNDLED_RUNTIMES_SPEC.flowpilot.version ||
      manifest.commit !== BUNDLED_RUNTIMES_SPEC.flowpilot.commit
    ) {
      return false
    }
    return (
      fs.existsSync(path.join(targetDir, 'dist', 'server', 'main.js')) &&
      fs.existsSync(path.join(targetDir, 'dist', 'cli', 'index.js')) &&
      fs.existsSync(path.join(targetDir, 'package.json')) &&
      fs.existsSync(path.join(targetDir, 'node_modules', 'playwright-core', 'package.json'))
    )
  } catch {
    return false
  }
}

export function isStagedUvValid(targetDir = BUNDLED_RUNTIMES_SPEC.uv.targetDir) {
  try {
    const manifestPath = path.join(targetDir, MANIFEST_NAME)
    if (!fs.existsSync(manifestPath)) return false
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
    if (
      manifest.tool !== 'uv' ||
      manifest.version !== BUNDLED_RUNTIMES_SPEC.uv.version ||
      manifest.sha256 !== BUNDLED_RUNTIMES_SPEC.uv.sha256
    ) {
      return false
    }
    const exeName = process.platform === 'win32' ? 'uv.exe' : 'uv'
    const exePath = path.join(targetDir, exeName)
    return fs.existsSync(exePath) && fs.statSync(exePath).size > 1_000_000
  } catch {
    return false
  }
}

async function fetchBufferWithRetries(url, label, attempts = 4) {
  let lastError = null
  for (let i = 1; i <= attempts; i++) {
    try {
      const response = await fetch(url, {
        headers: { 'User-Agent': 'AtlasStudio-Bundler/1.0' },
        redirect: 'follow',
      })
      if (!response.ok) {
        throw new Error(`HTTP ${response.status} ao baixar ${label}`)
      }
      const arrayBuffer = await response.arrayBuffer()
      return Buffer.from(arrayBuffer)
    } catch (error) {
      lastError = error
      console.warn(`[runtime:bundle] Tentativa ${i}/${attempts} falhou para ${label}: ${error?.message || error}`)
      if (i < attempts) {
        await new Promise((resolve) => setTimeout(resolve, 4000 * i))
      }
    }
  }
  throw lastError || new Error(`Falha ao baixar ${label}`)
}

function pruneUnneededFiles(rootDir) {
  const removableFileRe = /\.(map|d\.ts|tsbuildinfo)$/i
  const stack = [rootDir]
  while (stack.length > 0) {
    const current = stack.pop()
    let entries = []
    try {
      entries = fs.readdirSync(current, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      const full = path.join(current, entry.name)
      if (entry.isDirectory()) {
        if (entry.name === '.github' || entry.name === 'docs' || entry.name === 'examples' || entry.name === 'test') {
          fs.rmSync(full, { recursive: true, force: true })
        } else {
          stack.push(full)
        }
      } else if (entry.isFile() && removableFileRe.test(entry.name)) {
        try {
          fs.unlinkSync(full)
        } catch {
          /* ignore */
        }
      }
    }
  }
}

function runNpm(args, cwd) {
  const env = { ...process.env, npm_config_fund: 'false', npm_config_audit: 'false' }
  if (process.platform === 'win32') {
    execFileSync(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', 'npm.cmd', ...args], {
      cwd,
      stdio: 'inherit',
      windowsHide: true,
      env,
    })
    return
  }
  execFileSync('npm', args, {
    cwd,
    stdio: 'inherit',
    windowsHide: true,
    env,
  })
}

async function prepareFlowPilot(force = false) {
  const spec = BUNDLED_RUNTIMES_SPEC.flowpilot
  if (!force && isStagedFlowPilotValid(spec.targetDir)) {
    console.log(`[runtime:bundle] FlowPilot v${spec.version} já preparado em ${spec.targetDir}`)
    return
  }

  console.log(`[runtime:bundle] Baixando e compilando FlowPilot v${spec.version} (${spec.commit.slice(0, 8)})...`)
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-bundle-flowpilot-'))
  try {
    const tarballPath = path.join(tmpDir, 'flowpilot.tar.gz')
    const buf = await fetchBufferWithRetries(spec.tarballUrl, `FlowPilot v${spec.version}`)
    fs.writeFileSync(tarballPath, buf)

    const extractDir = path.join(tmpDir, 'src')
    fs.mkdirSync(extractDir, { recursive: true })
    execFileSync('tar', ['-xzf', tarballPath, '-C', extractDir], { stdio: 'inherit', windowsHide: true })

    const extractedFolders = fs
      .readdirSync(extractDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
    if (extractedFolders.length === 0) {
      throw new Error('Arquivo tar.gz do FlowPilot veio vazio.')
    }
    const sourceRoot = path.join(extractDir, extractedFolders[0].name)

    runNpm(['ci'], sourceRoot)
    runNpm(['run', 'build'], sourceRoot)
    runNpm(['prune', '--omit=dev'], sourceRoot)

    const stagingDir = path.join(tmpDir, 'staged')
    fs.mkdirSync(stagingDir, { recursive: true })
    for (const item of ['package.json', 'LICENSE', 'THIRD_PARTY_NOTICES.md', 'dist', 'node_modules']) {
      const from = path.join(sourceRoot, item)
      if (!fs.existsSync(from)) continue
      fs.cpSync(from, path.join(stagingDir, item), { recursive: true })
    }
    pruneUnneededFiles(stagingDir)

    fs.writeFileSync(
      path.join(stagingDir, MANIFEST_NAME),
      JSON.stringify(
        {
          tool: 'flowpilot',
          version: spec.version,
          commit: spec.commit,
          license: spec.license,
          preparedAt: new Date().toISOString(),
        },
        null,
        2,
      ),
      'utf8',
    )

    fs.rmSync(spec.targetDir, { recursive: true, force: true })
    fs.mkdirSync(path.dirname(spec.targetDir), { recursive: true })
    fs.cpSync(stagingDir, spec.targetDir, { recursive: true })

    if (!isStagedFlowPilotValid(spec.targetDir)) {
      throw new Error('Validação final do FlowPilot embutido falhou.')
    }
    console.log(`[runtime:bundle] FlowPilot v${spec.version} pronto em ${spec.targetDir}`)
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
}

async function prepareUv(force = false) {
  if (process.platform !== 'win32') {
    console.log('[runtime:bundle] Empacotamento de uv.exe é específico para Windows; pulando fora do win32.')
    return
  }
  const spec = BUNDLED_RUNTIMES_SPEC.uv
  if (!force && isStagedUvValid(spec.targetDir)) {
    console.log(`[runtime:bundle] uv v${spec.version} já preparado em ${spec.targetDir}`)
    return
  }

  console.log(`[runtime:bundle] Baixando uv v${spec.version} (Windows x64)...`)
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-bundle-uv-'))
  try {
    const zipPath = path.join(tmpDir, 'uv.zip')
    const buf = await fetchBufferWithRetries(spec.zipUrl, `uv v${spec.version}`)
    const check = verifySha256Buffer(buf, spec.sha256)
    if (!check.ok) {
      throw new Error(`SHA-256 inválido para uv v${spec.version}: recebido ${check.actual}, esperado ${check.expected}`)
    }
    fs.writeFileSync(zipPath, buf)

    const extractDir = path.join(tmpDir, 'extracted')
    fs.mkdirSync(extractDir, { recursive: true })
    execFileSync('tar', ['-xf', zipPath, '-C', extractDir], { stdio: 'inherit', windowsHide: true })

    const uvExe = path.join(extractDir, 'uv.exe')
    if (!fs.existsSync(uvExe)) {
      throw new Error('uv.exe não encontrado dentro do pacote oficial do uv.')
    }

    fs.rmSync(spec.targetDir, { recursive: true, force: true })
    fs.mkdirSync(spec.targetDir, { recursive: true })
    fs.copyFileSync(uvExe, path.join(spec.targetDir, 'uv.exe'))

    const versionOut = execFileSync(path.join(spec.targetDir, 'uv.exe'), ['--version'], {
      encoding: 'utf8',
      windowsHide: true,
    }).trim()

    fs.writeFileSync(
      path.join(spec.targetDir, MANIFEST_NAME),
      JSON.stringify(
        {
          tool: 'uv',
          version: spec.version,
          sha256: spec.sha256,
          license: spec.license,
          binaryVersion: versionOut,
          preparedAt: new Date().toISOString(),
        },
        null,
        2,
      ),
      'utf8',
    )

    if (!isStagedUvValid(spec.targetDir)) {
      throw new Error('Validação final do uv.exe embutido falhou.')
    }
    console.log(`[runtime:bundle] ${versionOut} pronto em ${spec.targetDir}`)
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
}

async function main() {
  const args = new Set(process.argv.slice(2))
  const force = args.has('--force')
  const checkOnly = args.has('--check-only')

  if (checkOnly) {
    const fpOk = isStagedFlowPilotValid()
    const uvOk = process.platform !== 'win32' || isStagedUvValid()
    const aiModelsOk = isStagedAiModelsValid()
    console.log(JSON.stringify({ flowpilot: fpOk, uv: uvOk, aiModels: aiModelsOk }))
    process.exit(fpOk && uvOk && aiModelsOk ? 0 : 1)
  }

  await prepareFlowPilot(force)
  await prepareUv(force)
  await prepareAiModels({ force })
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error('[runtime:bundle] Erro fatal:', err)
    process.exit(1)
  })
}
