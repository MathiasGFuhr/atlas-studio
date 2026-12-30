/**
 * Verify the actual library component with the production CSS in Electron.
 * The fixture uses no real Atlas project, account, database, or network.
 */
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { spawnSync } = require('node:child_process')
const root = path.resolve(__dirname, '..')

if (!process.versions.electron) {
  const env = {...process.env}
  delete env.ELECTRON_RUN_AS_NODE
  const result = spawnSync(require('electron'), [__filename], {
    cwd: root, env, stdio: 'inherit', windowsHide: true, timeout: 60000,
  })
  if (result.error) throw result.error
  process.exit(result.status ?? 1)
}

const { app, BrowserWindow } = require('electron')
const { buildSync } = require('esbuild')
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-editor-toolbar-'))
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

const fixture = String.raw`
import React, {useState} from 'react'
import {createRoot} from 'react-dom/client'
import {EditorLibraryBar} from './src/renderer/components/editor/EditorLibraryBar'

const image='data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect width="20" height="20" fill="#ff5a36"/></svg>')
window.watermarkConfigOpened = 0
function Fixture() {
  const [tool,setTool]=useState('media')
  return <div className="flex h-full min-h-0 flex-col bg-bg text-text">
    <header className="flex h-[46px] shrink-0 items-center gap-2 px-3">
      <button id="header-ai" onClick={()=>setTool('ai')}>Editar com IA</button>
      <button id="header-media" onClick={()=>setTool('media')}>Mídia</button>
    </header>
    <EditorLibraryBar tool={tool} onToolChange={setTool}
      watermarks={[{id:'w',assetId:'a'}]}
      watermarkAssets={[{id:'a',kind:'image',url:image}]}
      onOpenWatermarkConfig={()=>window.watermarkConfigOpened++} />
    <div id="workspace" className="flex min-h-[210px] flex-1 overflow-hidden">
      <aside className="w-[220px] shrink-0" id="panel">{tool}</aside>
      <main className="min-w-0 flex-1" />
    </div>
    <section id="timeline" className="h-[180px] shrink-0">Timeline</section>
  </div>
}
createRoot(document.getElementById('root')).render(<Fixture/>)
`

async function run() {
  let win
  try {
    // Assert the integration places the toolbar outside and above the columns.
    const source = fs.readFileSync(path.join(root,'src/renderer/pages/EditorPage.tsx'),'utf8')
    const header = source.indexOf('</header>')
    const bar = source.indexOf('<EditorLibraryBar', header)
    const columns = source.indexOf('data-testid="editor-workspace-columns"', bar)
    const panel = source.indexOf('<MediaPanel', columns)
    assert.ok(header >= 0 && bar > header && columns > bar && panel > columns)
    assert.ok(source.slice(bar, columns).includes('onToolChange={setLibraryTool}'))
    assert.ok(!source.includes('vw - 56 - 68 - 420'))

    const styles = fs.readdirSync(path.join(root,'dist','assets'))
      .filter(file => file.endsWith('.css'))
      .map(file => '<link rel="stylesheet" href="' + pathToFileURL(path.join(root,'dist','assets',file)).href + '">')
      .join('\n')
    assert.ok(styles, 'Production stylesheet not found')
    buildSync({
      absWorkingDir:root, stdin:{contents:fixture,resolveDir:root,loader:'tsx'},
      bundle:true, platform:'browser', format:'iife', jsx:'automatic',
      alias:{'@':path.join(root,'src','renderer'),'@shared':path.join(root,'src','shared'),'@mocks':path.join(root,'mocks')},
      loader:{'.css':'empty'}, define:{'process.env.NODE_ENV':'"production"','import.meta.env':'{}'},
      outfile:path.join(tmp,'fixture.js'),
    })
    const file=path.join(tmp,'index.html')
    fs.writeFileSync(file,'<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">'+styles+
      '<style>html,body,#root{margin:0;height:100%;width:100%;overflow:hidden}</style></head><body><div id="root"></div><script src="fixture.js"></script></body></html>')
    app.setPath('userData',path.join(tmp,'profile'))
    app.commandLine.appendSwitch('disable-gpu')
    await app.whenReady()
    win = new BrowserWindow({width:1280,height:720,useContentSize:true,show:false,
      webPreferences:{sandbox:true,backgroundThrottling:false}})
    await win.loadFile(file)
    const evaluate = code => win.webContents.executeJavaScript(code)
    async function waitFor(code) {
      for(let n=0;n<100;n++) { if(await evaluate(code)) return; await sleep(50) }
      throw new Error('Timed out: '+code)
    }
    await waitFor('document.querySelectorAll("[data-testid=editor-library-toolbar] button").length===11')
    await evaluate('document.fonts.ready.then(()=>true)')
    const expected=['Mídia','Editar IA','Remotion','Áudio','Texto','Efeitos','Transições','Animação','Legendas','Lipsync','Marca']
    assert.deepEqual(await evaluate('Array.from(document.querySelectorAll("[data-testid=editor-library-toolbar] button")).map(el=>el.querySelector("span.whitespace-nowrap").textContent)'),expected)

    const checks=[]
    for(const width of [1280,768,420]) {
      if(!win.webContents.debugger.isAttached()) win.webContents.debugger.attach('1.3')
      await win.webContents.debugger.sendCommand('Emulation.setDeviceMetricsOverride',{width,height:720,deviceScaleFactor:1,mobile:false})
      await sleep(100)
      const result=await evaluate(`(() => {
        const nav=document.querySelector('[data-testid=editor-library-toolbar]'),r=nav.getBoundingClientRect(),
          buttons=Array.from(nav.querySelectorAll('button')),rows=new Set(buttons.map(b=>Math.round(b.getBoundingClientRect().top))),
          work=document.getElementById('workspace').getBoundingClientRect(),
          timeline=document.getElementById('timeline').getBoundingClientRect(),
          header=document.querySelector('header').getBoundingClientRect()
        return {rows:rows.size,barWidth:r.width,height:r.height,overflow:nav.scrollWidth>nav.clientWidth,
          verticalOverflow:nav.scrollHeight>nav.clientHeight+1,clientHeight:nav.clientHeight,scrollHeight:nav.scrollHeight,
          clipped:buttons.some(b=>b.getBoundingClientRect().top<r.top-1 || b.getBoundingClientRect().bottom>r.top+nav.clientHeight+1),
          placed:Math.abs(r.top-header.bottom)<1&&Math.abs(work.top-r.bottom)<1&&timeline.top>=work.bottom-1,
          direction:getComputedStyle(nav).flexDirection}
      })()`)
      assert.equal(result.rows,1,JSON.stringify({width,...result}))
      assert.equal(result.direction,'row')
      assert.ok(Math.abs(result.barWidth-width)<1)
      assert.equal(result.height,48)
      assert.equal(result.verticalOverflow,false,JSON.stringify({width,...result}))
      assert.equal(result.clipped,false,JSON.stringify({width,...result}))
      assert.equal(result.placed,true)
      if(width===1280) assert.equal(result.overflow,false)
      if(width===420) assert.equal(result.overflow,true)
      checks.push({width,...result})
    }

    await evaluate('document.querySelector("[data-testid=editor-library-toolbar] button:last-child").focus(); true')
    await waitFor('document.querySelector("[data-testid=editor-library-toolbar]").scrollLeft>0')
    await evaluate('document.querySelector("[data-testid=editor-library-toolbar] button:last-child").click(); true')
    await waitFor('document.getElementById("panel").textContent==="watermark"')
    assert.equal(await evaluate('document.querySelectorAll("[data-testid=editor-library-toolbar] button[aria-pressed=true]").length'),1)
    assert.ok(await evaluate('Boolean(document.querySelector("[data-testid=editor-library-toolbar] button:last-child img"))'))
    assert.ok(await evaluate('document.querySelector("[data-testid=editor-library-toolbar] button:last-child").textContent.includes("1")'))
    await evaluate('document.querySelector("[data-testid=editor-library-toolbar] button:last-child").dispatchEvent(new MouseEvent("dblclick",{bubbles:true})); true')
    await waitFor('window.watermarkConfigOpened===1')
    await evaluate('document.getElementById("header-media").click(); true')
    await waitFor('document.getElementById("panel").textContent==="media" && document.querySelector("[data-testid=editor-library-toolbar]").scrollLeft===0')
    await evaluate('document.getElementById("header-ai").click(); true')
    await waitFor('document.getElementById("panel").textContent==="ai"')
    for(let index=0;index<expected.length;index++) {
      await evaluate('document.querySelectorAll("[data-testid=editor-library-toolbar] button")['+index+'].click(); true')
      await waitFor('document.querySelectorAll("[data-testid=editor-library-toolbar] button")['+index+'].getAttribute("aria-pressed")==="true"')
    }
    console.log('[editor-library-toolbar]',JSON.stringify({ok:true,checks,tools:expected.length}))
  } catch(err) {
    console.error(err)
    process.exitCode=1
  } finally {
    win?.destroy()
    try {fs.rmSync(tmp,{recursive:true,force:true,maxRetries:3,retryDelay:100})} catch(err) {console.warn('Temporary profile cleanup deferred:',err.message)}
    app.exit(process.exitCode||0)
  }
}
void run()
