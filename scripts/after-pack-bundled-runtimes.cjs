const fs = require('node:fs')
const path = require('node:path')

/**
 * electron-builder exclui `node_modules` dentro de `extraResources` por padrão.
 * Este hook `afterPack` copia integralmente os runtimes pré-validados de `build-runtime/`
 * para `<appOutDir>/resources/` ANTES da criação do instalador NSIS e valida cada arquivo obrigatório.
 */
module.exports = async function afterPackBundledRuntimes(context) {
  const repoRoot = path.resolve(__dirname, '..')
  const buildRuntimeDir = path.join(repoRoot, 'build-runtime')
  const resourcesDir = path.join(context.appOutDir, 'resources')

  const flowpilotSrc = path.join(buildRuntimeDir, 'flowpilot')
  const flowpilotDst = path.join(resourcesDir, 'flowpilot')
  if (!fs.existsSync(path.join(flowpilotSrc, 'dist', 'server', 'main.js'))) {
    throw new Error(
      `[afterPack] FlowPilot não preparado em ${flowpilotSrc}. Rode "npm run runtime:bundle" antes de empacotar.`,
    )
  }
  fs.rmSync(flowpilotDst, { recursive: true, force: true })
  fs.cpSync(flowpilotSrc, flowpilotDst, { recursive: true })

  if (context.electronPlatformName === 'win32') {
    const uvSrcDir = path.join(buildRuntimeDir, 'tools', 'uv')
    const uvDstDir = path.join(resourcesDir, 'tools', 'uv')
    if (!fs.existsSync(path.join(uvSrcDir, 'uv.exe'))) {
      throw new Error(
        `[afterPack] uv.exe não preparado em ${uvSrcDir}. Rode "npm run runtime:bundle" antes de empacotar.`,
      )
    }
    fs.rmSync(uvDstDir, { recursive: true, force: true })
    fs.mkdirSync(uvDstDir, { recursive: true })
    for (const file of ['uv.exe', '.atlas-bundle-manifest.json']) {
      const from = path.join(uvSrcDir, file)
      if (fs.existsSync(from)) {
        fs.copyFileSync(from, path.join(uvDstDir, file))
      }
    }
  }

  const { stageAiModels } = await import('./prepare-ai-models.mjs')
  stageAiModels(path.join(buildRuntimeDir, 'ai-models'), resourcesDir)

  const required = [
    path.join(resourcesDir, 'flowpilot', 'dist', 'server', 'main.js'),
    path.join(resourcesDir, 'flowpilot', 'dist', 'cli', 'index.js'),
    path.join(resourcesDir, 'flowpilot', 'node_modules', 'playwright-core', 'package.json'),
    path.join(resourcesDir, 'ai-models', 'service.mjs'),
    path.join(resourcesDir, 'creative-runtime', 'vision_worker.py'),
    path.join(resourcesDir, 'creative-runtime', 'neural_worker.py'),
    ...(context.electronPlatformName === 'win32'
      ? [
          path.join(resourcesDir, 'ffmpeg.exe'),
          path.join(resourcesDir, 'tools', 'uv', 'uv.exe'),
        ]
      : []),
  ]

  for (const file of required) {
    if (!fs.existsSync(file) || fs.statSync(file).size <= 0) {
      throw new Error(`[afterPack] Runtime embutido obrigatório ausente após cópia: ${file}`)
    }
  }

  console.log(
    `[afterPack] Runtimes embutidos verificados em ${resourcesDir} (FFmpeg + FlowPilot v0.1.5 + playwright-core + uv.exe + modelos gratuitos).`,
  )

  // Compilado aqui para medir o aplicativo já montado e existir antes do NSIS (build/installer.nsh o embute).
  if (context.electronPlatformName === 'win32') {
    const { compilar } = require('./installer/build-palco.cjs')
    const palco = compilar({ versao: context.packager.appInfo.version, pastaDoApp: context.appOutDir })
    console.log(`[afterPack] Palco do instalador compilado em ${palco}.`)
  }
}
