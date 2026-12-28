/** Real project tab bar, provider and contextual sidebar in Chromium. No RunPod requests. */
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { build } = require('esbuild')
// Run the actual Electron binary; plain Node cannot supply app/BrowserWindow.
if (!process.versions.electron) {
  const { spawnSync } = require('node:child_process')
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  const child = spawnSync(require('electron'), [__filename], { env, stdio:'inherit', windowsHide:true, timeout:60000 })
  if (child.error) console.error(child.error)
  process.exit(child.status ?? 1)
}
const root = path.resolve(__dirname,'..')
const tmp = fs.mkdtempSync(path.join(os.tmpdir(),'atlas-project-sidebar-'))
const fixture = ` 
import React from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter,useLocation,useNavigate } from 'react-router-dom'
import { ActiveProjectProvider,useActiveProject } from './src/renderer/hooks/useActiveProject'
import { ComfyQueueProvider } from './src/renderer/hooks/useComfyQueue'
import { ActiveProjectsBar } from './src/renderer/components/ActiveProjectsBar'
import { AppSidebar } from './src/renderer/components/AppSidebar'
import { ProductionNavigation } from './src/renderer/components/production/ProductionNavigation'
import { AtlasNeuralPage } from './src/renderer/pages/AtlasNeuralPage'
import { MusicCaptionGenerationProvider } from './src/renderer/hooks/useMusicCaptionGeneration'
import { AppUpdateProvider } from './src/renderer/hooks/useAppUpdate'
import { OwnerStationAccessProvider } from './src/renderer/hooks/useOwnerStationAccess'
import { setProductTourActive } from './src/renderer/lib/productTourEvents'
import { ToastProvider } from './src/renderer/components/Toast'
import { persistLipsyncTabs } from './src/renderer/lib/lipsyncProjectTabs'
import { emptyProductionCenter } from './src/shared/productionCenter'
const projects=[{id:'a',name:'O Céu Não Atrasou',channelId:'daniel'},{id:'b',name:'O Deus de Milagres',channelId:'daniel'}]
persistLipsyncTabs(window.localStorage,{openProjectIds:['a','b'],activeProjectId:'a'})
window.atlas={
  projects:{list:async()=>projects,productionGet:async(id)=>{
    if(window.delayLink&&id==='a') await new Promise(resolve=>{window.resolveLink=resolve})
    return {projectId:id,data:{...emptyProductionCenter(),editorProjectId:'editor-'+id},flow:{id:'flow-'+id},editors:[]}
  }},
  channels:{list:async()=>[{id:'daniel',name:'Daniel de Jesus'}]},
  music:{list:async(options)=>[{id:'track-'+options.projectId,projectId:options.projectId}]},
  comfy:{list:async()=>[],getConfig:async()=>null},
  lipSyncRefs:{list:async()=>[],completedProjectIds:async()=>window.completedProjectIds??[]},
  antigravity:{status:async()=>null,onAuthStateChanged:()=>()=>{}},
  account:{onChanged:()=>()=>{}},
  neural:{getSnapshot:async()=>({accountId:null,enabled:false,personalMemoryCounts:null})},
  workspace:{getOwnerStationAccess:async()=>({allowed:!window.location.search.includes('manual')})},
  updates:{status:async()=>({state:'idle',currentVersion:'2.0.74'}),check:async()=>({state:'idle',currentVersion:'2.0.74'}),onChanged:()=>()=>{}}
}
window.testTour=setProductTourActive
function Probe(){
  const {activeProjectId,openLipsyncProject}=useActiveProject()
  const loc=useLocation(),navigate=useNavigate()
  return <main data-route={loc.pathname+loc.search} data-active={activeProjectId}>
    <button id="home" onClick={()=>navigate('/')}>Início</button>
    <button id="lipsync" onClick={()=>navigate('/musica/lipsync')}>LipSync global</button>
    <button id="direct-a" onClick={()=>navigate('/musica/lipsync?producao=a')}>LipSync A</button>
    {loc.pathname==='/neural'&&<AtlasNeuralPage/>}
    {loc.pathname==='/musica/lipsync'&&<select aria-label="Projeto" value={activeProjectId} onChange={event=>openLipsyncProject(event.target.value)}>
      <option value="">Nenhum</option>{projects.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
    </select>}
  </main>
}
createRoot(document.getElementById('root')).render(<MemoryRouter initialEntries={['/musica/lipsync']}><ToastProvider><AppUpdateProvider><OwnerStationAccessProvider><MusicCaptionGenerationProvider><ComfyQueueProvider><ActiveProjectProvider>
  <AppSidebar codexStatus={null} appVersion='2.0.74'/><ActiveProjectsBar/><ProductionNavigation/><Probe/>
</ActiveProjectProvider></ComfyQueueProvider></MusicCaptionGenerationProvider></OwnerStationAccessProvider></AppUpdateProvider></ToastProvider></MemoryRouter>)
`

async function main(){
  const {app,BrowserWindow}=require('electron')
  let win
  try{
    await build({absWorkingDir:root,stdin:{contents:fixture,resolveDir:root,loader:'tsx'},bundle:true,platform:'browser',format:'iife',jsx:'automatic',
      alias:{'@':path.join(root,'src','renderer'),'@shared':path.join(root,'src','shared'),'@mocks':path.join(root,'mocks')},
      loader:{'.css':'empty'},define:{'process.env.NODE_ENV':'"production"','import.meta.env':'{}'},outfile:path.join(tmp,'fixture.js'),
      plugins:[{name:'inline-brain-assets',setup(b){
        b.onResolve({filter:/\?url&inline$/},args=>({path:path.resolve(args.resolveDir,args.path.replace(/\?url&inline$/,'')),namespace:'brain-asset'}))
        b.onLoad({filter:/.*/,namespace:'brain-asset'},()=>({contents:'export default ""',loader:'js'}))
      }}]})
    const html=path.join(tmp,'index.html')
    fs.writeFileSync(html,'<!doctype html><html><body><div id="root"></div><script src="fixture.js"></script></body></html>')
    app.setPath('userData',path.join(tmp,'profile'))
    app.commandLine.appendSwitch('disable-gpu')
    await app.whenReady()
    win=new BrowserWindow({width:1200,height:800,show:false,webPreferences:{sandbox:true,backgroundThrottling:false}})
    await win.loadFile(html)
    const evalJs=source=>win.webContents.executeJavaScript(source)
    const wait=async expression=>{
      for(let i=0;i<100;i++){if(await evalJs(expression))return;await new Promise(r=>setTimeout(r,50))}
      throw new Error('Condition not met: '+expression)
    }
    const click=selector=>evalJs('document.querySelector('+JSON.stringify(selector)+').click(); true')
    const tab=id=>evalJs('Array.from(document.querySelectorAll("[role=tab] button:first-child")).find(b=>b.textContent.trim()==='+JSON.stringify(id)+').click();true')
    const route=target=>wait('document.querySelector("main")?.dataset.route==='+JSON.stringify(target))
    const selected=async(id,name)=>{
      await wait('document.querySelector("main")?.dataset.active==='+JSON.stringify(id))
      await wait('document.querySelector("nav[aria-label^=Ferramentas]")?.getAttribute("aria-label")==='+JSON.stringify('Ferramentas de '+name))
      await wait('document.querySelector("[role=tab][aria-selected=true]")?.textContent.trim()==='+JSON.stringify(name))
      assert.equal(await evalJs('document.querySelector("select[aria-label=Projeto]").value'),id)
      assert.deepEqual(await barLabels(),['Clipe','Editor','Publicação','Calendário'])
    }
    const barLabels=()=>evalJs('Array.from(document.querySelectorAll("nav[aria-label^=Ferramentas] button")).map(b=>b.textContent.trim())')
    const sidebar=async label=>{
      if(label==='LipSync')return click('#lipsync')
      return evalJs('Array.from(document.querySelectorAll("nav[aria-label^=Ferramentas] button")).find(b=>b.textContent.trim()==='+JSON.stringify(label)+').click();true')
    }
    const choose=id=>evalJs('(()=>{const s=document.querySelector("select[aria-label=Projeto]");s.value='+JSON.stringify(id)+';s.dispatchEvent(new Event("change",{bubbles:true}));return true})()')
    const expanded=async expected=>{
      await wait('document.querySelector(\'aside[data-tour="sidebar"] button[aria-expanded]\')?.getAttribute("aria-expanded")==='+JSON.stringify(String(expected)))
      await new Promise(r=>setTimeout(r,150))
      assert.equal(await evalJs('document.querySelector(\'aside[data-tour="sidebar"] button[aria-expanded]\').getAttribute("aria-expanded")'),String(expected))
      assert.equal(await evalJs('document.querySelector(\'aside[data-tour="sidebar"]\').classList.contains('+JSON.stringify(expected?'w-[212px]':'w-[56px]')+')'),true)
    }
    const toggle=()=>click('aside[data-tour="sidebar"] button[aria-expanded]')
    const stored=async expected=>assert.equal(await evalJs('localStorage.getItem("atlas.sidebar.collapsed")'),expected)
    await selected('a','O Céu Não Atrasou')
    await route('/musica/lipsync')
    await expanded(true)
    await tab('O Deus de Milagres')
    await route('/musica/lipsync?producao=b')
    await selected('b','O Deus de Milagres')
    await sidebar('Editor')
    await route('/editor/editor-b?producao=b')
    await expanded(true)
    await toggle()
    await expanded(false)
    await stored('1')
    await wait('document.querySelector("nav[aria-label^=Ferramentas]")?.getAttribute("aria-label")==="Ferramentas de O Deus de Milagres"')
    await sidebar('LipSync')
    await selected('b','O Deus de Milagres')
    await expanded(false)
    await sidebar('Editor')
    await route('/editor/editor-b?producao=b')
    await expanded(false)
    await toggle()
    await expanded(true)
    await stored('0')
    await sidebar('LipSync')
    await selected('b','O Deus de Milagres')
    await expanded(true)
    await choose('a')
    await route('/musica/lipsync?producao=a')
    await selected('a','O Céu Não Atrasou')
    await evalJs('window.delayLink=true;true')
    await sidebar('Editor')
    await wait('typeof window.resolveLink==="function"')
    await tab('O Deus de Milagres')
    await selected('b','O Deus de Milagres')
    await evalJs('window.resolveLink();true')
    await new Promise(r=>setTimeout(r,150))
    await route('/musica/lipsync?producao=b')
    await sidebar('Clipe')
    await route('/atlas-preview?cantor=channel%3Adaniel&musica=b&producao=b')
    await sidebar('LipSync')
    await selected('b','O Deus de Milagres')
    const neuralSelector='nav[aria-label="Navegação principal"] a[href="/neural"]'
    await click(neuralSelector)
    await route('/neural')
    await wait('document.querySelector('+JSON.stringify(neuralSelector)+')?.getAttribute("aria-current")==="page"')
    await wait('document.querySelector("main.neural-workspace-shell")?.textContent.includes("Entre na sua conta para acessar a memória")')
    await expanded(true)
    await toggle()
    await expanded(false)
    await click('#home')
    await route('/')
    await click(neuralSelector)
    await route('/neural')
    await wait('document.querySelector('+JSON.stringify(neuralSelector)+')?.getAttribute("title")==="Atlas Neural"')
    await expanded(false)
    await toggle()
    await expanded(true)
    await click('#home')
    await route('/')
    await wait('!document.querySelector("nav[aria-label^=Ferramentas]")&&!document.querySelector("[role=tablist]")')
    await click('#lipsync')
    await selected('b','O Deus de Milagres')
    await click('#direct-a')
    await selected('a','O Céu Não Atrasou')
    await click('button[aria-label="Fechar aba O Céu Não Atrasou"]')
    await selected('b','O Deus de Milagres')
    await route('/musica/lipsync?producao=b')
    await click('button[aria-label="Fechar aba O Deus de Milagres"]')
    await route('/musica/lipsync')
    await wait('document.querySelector("main").dataset.active===""&&!document.querySelector("nav[aria-label^=Ferramentas]")')
    await expanded(true)
    win.webContents.debugger.attach('1.3')
    await win.webContents.debugger.sendCommand('Emulation.setDeviceMetricsOverride',{width:900,height:800,deviceScaleFactor:1,mobile:false})
    await wait('matchMedia("(max-width: 1100px)").matches')
    await expanded(true)
    await toggle()
    await expanded(false)
    await stored('1')
    // O runner Windows pode ter tela física menor que 1100px; simule a largura maior explicitamente.
    await win.webContents.debugger.sendCommand('Emulation.setDeviceMetricsOverride',{width:1400,height:900,deviceScaleFactor:1,mobile:false})
    await wait('!matchMedia("(max-width: 1100px)").matches')
    await expanded(false)
    await evalJs('window.testTour(true);true')
    await expanded(true)
    await stored('1')
    await evalJs('window.testTour(false);true')
    await expanded(false)
    await stored('1')
    await win.loadFile(html)
    await expanded(false)
    await toggle()
    await expanded(true)
    await stored('0')
    await win.loadFile(html)
    await expanded(true)
    await stored('0')
    // Um projeto que termina sai da barra e do seletor, mas não é apagado
    // nem tira a revisão aberta da tela. O segundo projeto segue pendente.
    await selected('a','O Céu Não Atrasou')
    await evalJs('window.completedProjectIds=["a"];window.dispatchEvent(new Event("focus"));true')
    await wait('!Array.from(document.querySelectorAll("[role=tab]")).some(n=>n.textContent.includes("O Céu Não Atrasou"))')
    await wait('Array.from(document.querySelectorAll("[role=tab]")).some(n=>n.textContent.includes("O Deus de Milagres"))')
    assert.equal(await evalJs('document.querySelector("main").dataset.active'),'a')
    await click('[data-testid="active-projects-add-button"]')
    await wait('Boolean(document.querySelector("[aria-label=\\"Abrir projeto no LipSync\\"]"))')
    assert.equal(await evalJs('document.querySelector("[aria-label=\\"Abrir projeto no LipSync\\"]").textContent.includes("O Céu Não Atrasou")'),false)
    assert.equal(await evalJs('document.querySelector("[aria-label=\\"Abrir projeto no LipSync\\"]").textContent.includes("O Deus de Milagres")'),true)
    await click('[data-testid="active-projects-add-button"]')
    await tab('O Deus de Milagres')
    await selected('b','O Deus de Milagres')
    // A entrada explícita na central de um projeto pronto continua disponível.
    await click('#direct-a')
    await wait('document.querySelector("main").dataset.active==="a"')
    await wait('document.querySelector("nav[aria-label^=Ferramentas]")?.getAttribute("aria-label")==="Ferramentas de O Céu Não Atrasou"')
    await wait('!Array.from(document.querySelectorAll("[role=tab]")).some(n=>n.textContent.includes("O Céu Não Atrasou"))')
    // Arquivo removido ou nova cena: volta a ficar elegível.
    await evalJs('window.completedProjectIds=[];window.dispatchEvent(new Event("focus"));true')
    await selected('a','O Céu Não Atrasou')
    // Estação sem acesso ao Clipe: o passo a passo manual continua na barra.
    await win.loadFile(html,{query:{manual:'1'}})
    await wait('Boolean(document.querySelector("nav[aria-label^=Ferramentas]"))')
    assert.deepEqual(await barLabels(),['Cortes','LipSync','Atlas Flow','Editor','Publicação','Calendário','Mais'])
    await sidebar('Cortes')
    await route('/musica/faixas/track-a?producao=a')
    console.log('[project-sidebar-report] '+JSON.stringify({ok:true,scenarios:['remembered LipSync','top tabs','editor link','project selector','stale asynchronous navigation','clip link','global home','Atlas Neural expandido e recolhido','explicit route','close active','close last','editor preserves expanded and collapsed menu','manual choice in editor persists on exit','viewport resize keeps manual choice','tour temporarily expands and restores preference','reload preserves both saved choices','completed projects excluded from tabs and picker, direct review retained, pending restored','manual station keeps the step by step']}))
  }catch(error){console.error(error);process.exitCode=1}
  finally{win?.destroy();try{fs.rmSync(tmp,{recursive:true,force:true,maxRetries:3,retryDelay:100})}catch{};app.exit(process.exitCode||0)}
}
void main()
