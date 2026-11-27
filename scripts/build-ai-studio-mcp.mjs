import path from 'node:path'
import fs from 'node:fs'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const esbuild = require('esbuild')

const rootDir = process.cwd()
const outDir = path.join(rootDir, 'dist-electron')
fs.mkdirSync(outDir, { recursive: true })
const outfile = path.join(outDir, 'atlas-ai-studio-mcp.mjs')

const electronStandaloneShimPlugin = {
  name: 'electron-standalone-shim',
  setup(build) {
    build.onResolve({ filter: /^electron$/ }, () => ({
      path: 'electron-standalone-shim',
      namespace: 'atlas-electron-shim',
    }))
    build.onLoad({ filter: /.*/, namespace: 'atlas-electron-shim' }, () => ({
      contents: `
        import path from 'node:path'
        export const app = {
          isPackaged: false,
          getPath(name) {
            if (name === 'userData' && process.env.ATLAS_USER_DATA_DIR?.trim()) {
              return path.resolve(process.env.ATLAS_USER_DATA_DIR.trim())
            }
            return path.join(process.env.APPDATA || process.cwd(), 'Atlas Studio')
          },
          getAppPath() {
            return process.cwd()
          },
        }
        export const safeStorage = {
          isEncryptionAvailable: () => false,
          encryptString: (value) => Buffer.from(String(value), 'utf8'),
          decryptString: (buf) => Buffer.from(buf).toString('utf8'),
        }
        export const BrowserWindow = {
          getAllWindows: () => [],
        }
        export default { app, safeStorage, BrowserWindow }
      `,
      loader: 'js',
    }))
  },
}

await esbuild.build({
  entryPoints: [path.join(rootDir, 'src/main/services/aiStudio/mcp/cli.ts')],
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'esm',
  outfile,
  plugins: [electronStandaloneShimPlugin],
  external: ['sql.js', 'ffmpeg-static'],
  banner: {
    js: "import { createRequire as __esbuildCreateRequire } from 'node:module'; const require = __esbuildCreateRequire(import.meta.url);",
  },
  sourcemap: false,
  logLevel: 'info',
})

await esbuild.build({
  entryPoints: [
    path.join(rootDir, 'src/main/services/aiStudio/flowPilotSelectorCompatHooks.ts'),
  ],
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'esm',
  outfile: path.join(outDir, 'flowpilot-selector-compat-hooks.mjs'),
  sourcemap: false,
  logLevel: 'info',
})

await esbuild.build({
  entryPoints: [
    path.join(rootDir, 'src/main/services/aiStudio/flowPilotSelectorCompatRegister.ts'),
  ],
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'esm',
  outfile: path.join(outDir, 'flowpilot-selector-compat-register.mjs'),
  sourcemap: false,
  logLevel: 'info',
})

await esbuild.build({
  entryPoints: [path.join(rootDir, 'src/main/services/aiStudio/flowCompat/flowCompatCli.ts')],
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'esm',
  outfile: path.join(outDir, 'atlas-flow-compat-cli.mjs'),
  sourcemap: false,
  logLevel: 'info',
})

console.log(`Built standalone MCP Stdio server: ${outfile}`)
