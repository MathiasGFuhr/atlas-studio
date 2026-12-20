// Synthetic renderer-only Electron smoke. Run after npm run build:
// node scripts/neural/graph3d-smoke.mjs
// Restricted headless Linux: ATLAS_SMOKE_HEADLESS=1 ATLAS_SMOKE_NO_SANDBOX=1 ...
import { build } from 'esbuild'
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { copyFileSync, readFileSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const require = createRequire(import.meta.url)
const tmp = mkdtempSync(join(tmpdir(), 'atlas-neural-graph-smoke-'))
try {
  await build({
    stdin: {
      resolveDir: root, loader: 'tsx',
      contents: `
        import { createRoot } from 'react-dom/client'
        import { NeuralGraphPanel } from './src/renderer/components/neural/NeuralGraphPanel'
        import type { NeuralGraphSnapshot } from './src/shared/neural/contracts'
        const graph: NeuralGraphSnapshot = {
          nodes: [
            {id:'root',kind:'root',label:'Atlas Neural'},
            ...Array.from({length:6},(_,i)=>({id:'artist:'+i,kind:'artist' as const,label:'Cantor '+i})),
            ...Array.from({length:36},(_,i)=>({id:'memory:'+i,kind:i%3===0?'candidate' as const:'confirmed' as const,label:'Memória '+i,detail:'Descrição local '+i})),
          ],
          edges: [
            ...Array.from({length:6},(_,i)=>({from:'root',to:'artist:'+i,kind:'ownership' as const})),
            ...Array.from({length:36},(_,i)=>({from:'artist:'+Math.floor(i/6),to:'memory:'+i,kind:'scope' as const})),
          ],
          targets:[],shownMemories:36,totalScopedMemories:36,hiddenScopes:0,receipts:[],
        }
        Object.assign(window,{graphQueries:0,fixtureEmpty:true,atlas:{neural:{getGraph:async()=>{
          ;(window as unknown as {graphQueries:number}).graphQueries++;return (window as any).fixtureEmpty ? {...graph,nodes:graph.nodes.slice(0,1),edges:[],shownMemories:0,totalScopedMemories:0} : graph
        }}}})
        createRoot(document.getElementById('root')!).render(<NeuralGraphPanel accountId="synthetic" refreshVersion={0} learningEnabled/>)
      `,
    },
    bundle: true, jsx: 'automatic', format: 'iife', outfile: join(tmp, 'bundle.js'),
    alias: { '@mocks': join(root, 'mocks'), '@shared': join(root, 'src/shared'), '@': join(root, 'src/renderer') },
    define: { 'process.env.NODE_ENV': JSON.stringify('production') },
    plugins: [{ name:'inline-brain-assets', setup(build) {
      build.onResolve({filter:/\?url&inline$/}, args => ({path:resolve(args.resolveDir,args.path.replace(/\?url&inline$/,'')),namespace:'brain-asset'}))
      build.onLoad({filter:/.*/,namespace:'brain-asset'}, args => ({contents:'export default '+JSON.stringify('data:'+ (args.path.endsWith('.webp')?'image/webp':'application/octet-stream')+';base64,'+readFileSync(args.path).toString('base64')),loader:'js'}))
    }}],
  })
  const assets = join(root, 'dist/assets')
  const css = readdirSync(assets).find(name => /^index-.*\.css$/.test(name))
  if (!css) throw new Error('Run npm run build before the smoke')
  copyFileSync(join(assets, css), join(tmp, 'style.css'))
  // The explicit root width also permits layout validation on headless Linux
  // where the native browser viewport can be only 1x1.
  writeFileSync(join(tmp, 'index.html'), '<!doctype html><html lang="pt-BR"><meta charset="utf-8"><link href="style.css" rel="stylesheet"><link href="bundle.css" rel="stylesheet"><style>body{margin:0;padding:0}#root{width:900px;height:700px;margin:0}</style><div id="root"></div><script src="bundle.js"></script></html>')
  const flags = []
  if (process.env.ATLAS_SMOKE_HEADLESS === '1') flags.push('--headless', '--ozone-platform=headless')
  if (process.env.ATLAS_SMOKE_NO_SANDBOX === '1') flags.push('--no-sandbox')
  const result = spawnSync(require('electron'), [
    ...flags, join(root, 'scripts/neural/graph3d-smoke-runner.cjs'), tmp,
  ], { cwd: tmp, stdio: 'inherit', timeout: 60_000, env: { ...process.env, ELECTRON_RUN_AS_NODE: '' } })
  if (result.error) throw result.error
  if (result.status !== 0) process.exitCode = result.status ?? 1
} finally {
  rmSync(tmp, { recursive: true, force: true })
}
