import path from 'node:path'
import fs from 'node:fs'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const esbuild = require('esbuild')

const rootDir = process.cwd()
const outDir = path.join(rootDir, 'dist-electron')
fs.mkdirSync(outDir, { recursive: true })
const outfile = path.join(outDir, 'pilot-autonomous-cli.mjs')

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
  entryPoints: [path.join(rootDir, 'scripts/pilot-autonomous-cli.ts')],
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

console.log(`Built pilot CLI: ${outfile}`)
