/**
 * Real Chromium regression for Atlas Preview only. Uses the actual React
 * component with isolated fixture data, without opening real projects or Flow.
 * Run with Electron after building the application.
 */
const {app,BrowserWindow}=require('electron')
const {buildSync}=require('esbuild')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const os=require('node:os')
const path=require('node:path')
const {pathToFileURL}=require('node:url')
const root=path.resolve(__dirname,'..')
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'atlas-preview-scroll-'))
app.setPath('userData',path.join(tmp,'profile'))
app.commandLine.appendSwitch('disable-gpu')
const fixture=[
  "import React,{useState} from 'react'",
  "import {createRoot} from 'react-dom/client'",
  "import {PreviewTimeline} from './src/renderer/pages/AtlasPreviewPage'",
  "import {createPlaybackStore} from './src/renderer/lib/editor/playbackStore'",
  "window.atlas={atlasPreview:{waveform:async()=>({peaks:[.1,.4,.8,.3]})}}",
  "const store=createPlaybackStore();store.setDuration(247.56)",
  "const p={captions:[{start:3,end:12,text:'linha de teste'}],id:'navigation-fixture',name:'Música de teste',duration:247.56,revision:1,scenes:[{id:'clip',title:'Corte 1',track:'band',start:1,end:18,images:[],inputRevision:0,selectedImageId:null,locked:false,motion:[]}]}",
  "window.fixture={store,picks:0,creates:0,edits:0,project:p}",
  "function Fixture(){const [selected,setSelected]=useState(null);const [project,setProject]=useState(p);return <main id=\"page\" className=\"ap-shell\" style={{height:'100%',overflowY:'auto',padding:'12px',boxSizing:'border-box'}}><div style={{height:120}}/><PreviewTimeline p={project} store={store} selected={selected} editBusy={false} onRetime={async(id,timing,revision)=>{if(project.revision!==revision)return false;const next={...project,revision:revision+1,scenes:project.scenes.map(s=>s.id===id?{...s,...timing}:s)};window.fixture.edits++;window.fixture.project=next;setProject(next);setSelected(id);return true}} onPick={s=>{window.fixture.picks++;setSelected(s.id)}} onCreate={()=>window.fixture.creates++}/><div style={{height:850}}/></main>}",
  "createRoot(document.getElementById('root')).render(<Fixture/>)",
].join('\n')
const sleep=ms=>new Promise(r=>setTimeout(r,ms))
let win
async function verify(){
  const styles=fs.readdirSync(path.join(root,'dist','assets')).filter(f=>f.endsWith('.css')).map(f=>'<link rel="stylesheet" href="'+pathToFileURL(path.join(root,'dist','assets',f)).href+'">').join('\n')
  assert.ok(styles,'Run npm run build first')
  buildSync({absWorkingDir:root,stdin:{contents:fixture,resolveDir:root,loader:'tsx'},bundle:true,platform:'browser',format:'iife',jsx:'automatic',
    alias:{'@':path.join(root,'src','renderer'),'@shared':path.join(root,'src','shared'),'@mocks':path.join(root,'mocks')},
    define:{'process.env.NODE_ENV':'"production"','import.meta.env':'{}'},outfile:path.join(tmp,'fixture.js')})
  const css=fs.existsSync(path.join(tmp,'fixture.css'))?'<link rel="stylesheet" href="fixture.css">':''
  fs.writeFileSync(path.join(tmp,'index.html'),'<!doctype html><html><head><meta charset="utf-8">'+styles+css+'<style>html,body,#root{height:100%;width:100%;overflow:hidden;margin:0}</style></head><body><div id="root"></div><script src="fixture.js"></script></body></html>')
  win=new BrowserWindow({width:1100,height:780,useContentSize:true,show:false,webPreferences:{contextIsolation:true,sandbox:true,backgroundThrottling:false}})
  await win.loadFile(path.join(tmp,'index.html'));const wc=win.webContents
  wc.debugger.attach('1.3')
  await wc.debugger.sendCommand('Emulation.setDeviceMetricsOverride',{width:1100,height:780,deviceScaleFactor:1,mobile:false})
  const js=source=>wc.executeJavaScript(source)
  const state=()=>js(`(()=>{const n=document.querySelector('.ap-timeline-scroll'),grid=document.querySelector('.ap-timeline-grid'),pg=document.querySelector('#page'),clip=document.querySelector('.ap-clip'),empty=document.querySelector('.ap-track-broll');if(!n||!clip||!window.fixture)return null;
    const r=n.getBoundingClientRect(),c=clip.getBoundingClientRect(),b=empty.getBoundingClientRect();
    return {left:n.scrollLeft,maxX:n.scrollWidth-n.clientWidth,pageTop:pg.scrollTop,w:n.clientWidth,contentWidth:grid.getBoundingClientRect().width-104,x:r.left+n.clientLeft,y:r.top,clipX:c.left+Math.min(c.width/2,80),clipY:c.top+20,clipStartX:c.left+3,clipEndX:c.right-3,start:window.fixture.project.scenes[0].start,end:window.fixture.project.scenes[0].end,edits:window.fixture.edits,blankX:r.left+280,blankY:b.top+20,picks:window.fixture.picks,creates:window.fixture.creates,time:window.fixture.store.getTime()}})()`)
  async function check(predicate,label){
    let s
    for(let i=0;i<40;i++){s=await state();if(s&&predicate(s))return s;await sleep(50)}
    throw Error(label+': '+JSON.stringify(s))
  }
  const mouse=(type,args)=>wc.debugger.sendCommand('Input.dispatchMouseEvent',{type,pointerType:'mouse',...args})
  const wheel=(x,y,deltaX,deltaY,modifiers=0)=>mouse('mouseWheel',{x:Math.round(x),y:Math.round(y),deltaX,deltaY,modifiers})
  const click=async(x,y,times=1)=>{x=Math.round(x);y=Math.round(y);for(let clickCount=1;clickCount<=times;clickCount++){await mouse('mousePressed',{x,y,button:'left',buttons:1,clickCount});await mouse('mouseReleased',{x,y,button:'left',buttons:0,clickCount})}}
  const drag=async(x,y,dx,button='left')=>{
    x=Math.round(x);y=Math.round(y)
    const buttons=button==='middle'?4:1
    await mouse('mousePressed',{x,y,button,buttons,clickCount:1})
    await mouse('mouseMoved',{x:x+dx,y,button,buttons})
    await mouse('mouseReleased',{x:x+dx,y,button,buttons:0,clickCount:1})
  }
  let s=await check(s=>s.w>500&&s.maxX>1000,'long timeline should overflow horizontally')
  await wheel(s.blankX,s.blankY,0,80)
  s=await check(s=>s.pageTop>20&&s.left===0,'wheel down moves page vertically, not timeline')
  const top=s.pageTop
  await wheel(s.blankX,s.blankY,0,-40)
  s=await check(s=>s.pageTop<top&&s.left===0,'wheel up moves page vertically')
  const oldTop=s.pageTop
  await wheel(s.blankX,s.blankY,0,140,8)
  s=await check(s=>s.left>=100&&s.pageTop===oldTop,'Shift-wheel pans time only')
  const anchorX=s.x+350,offset=anchorX-s.x-104
  const fraction=(s.left+offset)/s.contentWidth,oldWidth=s.contentWidth
  await wheel(anchorX,s.blankY,0,-100,2)
  s=await check(s=>s.contentWidth>oldWidth,'Ctrl-wheel zooms in')
  assert.ok(Math.abs((s.left+offset)/s.contentWidth-fraction)<.001,'zoom must anchor the pointed time')
  const zoomed=s.contentWidth
  await wheel(anchorX,s.blankY,0,100,2)
  s=await check(s=>s.contentWidth<zoomed,'Ctrl-wheel zooms out')
  await js("document.querySelector('.ap-timeline-scroll').scrollLeft=0")
  s=await check(s=>s.left===0,'reset time')
  const before={picks:s.picks,creates:s.creates,time:s.time}
  await drag(s.clipX,s.clipY,-110,'middle')
  s=await check(s=>s.left>=95,'middle drag from clip pans right')
  assert.equal(s.picks,before.picks,'drag does not select')
  assert.equal(s.time,before.time,'drag does not seek')
  await drag(s.blankX,s.blankY,85)
  s=await check(s=>s.left<50,'drag from empty track pans left')
  assert.equal(s.creates,before.creates,'drag does not create scene')
  await js("document.querySelector('.ap-timeline-scroll').scrollLeft=0")
  s=await check(s=>s.left===0,'reset time')
  // A linha fica exatamente onde o usuário clicou, também em cima de uma cena ou da legenda.
  const timeAt=x=>(Math.round(x)-s.x-104+s.left)/s.contentWidth*247.56
  await click(s.clipX,s.clipY)
  s=await check(s=>s.picks===before.picks+1&&Math.abs(s.time-timeAt(s.clipX))<.05,'clip click picks the scene and leaves the playhead under the mouse')
  assert.ok(s.time>1.5,'playhead must not jump to the scene start')
  await click(s.clipX+30,s.clipY)
  s=await check(s=>s.picks===before.picks+2&&Math.abs(s.time-timeAt(s.clipX+30))<.05,'second click on the same scene moves the playhead again')
  const cue=await js("(()=>{const r=document.querySelector('.ap-caption-cue').getBoundingClientRect();document.querySelector('.ap-caption-cue').scrollIntoView({block:'center'});const q=document.querySelector('.ap-caption-cue').getBoundingClientRect();return {x:q.left+q.width*.7,y:q.top+q.height/2}})()")
  await click(cue.x,cue.y)
  s=await check(s=>Math.abs(s.time-timeAt(cue.x))<.05,'caption click leaves the playhead under the mouse')
  await js("document.querySelector('.ap-clip').focus()")
  await wc.debugger.sendCommand('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,text:'\r'})
  await wc.debugger.sendCommand('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13})
  s=await check(s=>s.picks===before.picks+3&&s.time===1,'keyboard selection goes to the scene start')
  await click(s.blankX,s.blankY)
  s=await check(s=>s.time!==1&&s.creates===before.creates,'single empty track click only moves the playhead')
  await click(s.blankX,s.blankY,2)
  s=await check(s=>s.creates===before.creates+1,'double click on an empty track creates a scene')
  const initialLength=s.end-s.start,initialStart=s.start,initialEnd=s.end,edits=s.edits
  await drag(s.clipX,s.clipY,48)
  s=await check(s=>s.edits===edits+1&&s.start>initialStart&&s.left===0,'left-drag moves scene rather than viewport')
  assert.ok(Math.abs(s.end-s.start-initialLength)<.001,'move preserves clip length')
  assert.equal(s.picks,before.picks+3,'drag must not trigger a separate click')
  assert.equal(s.creates,before.creates+1,'drag must not create a scene')
  const movedEnd=s.end,movedStart=s.start
  await drag(s.clipStartX,s.clipY,24)
  s=await check(s=>s.edits===edits+2&&s.start>movedStart&&s.end===movedEnd,'left edge changes start only')
  const trimmedStart=s.start
  await drag(s.clipEndX,s.clipY,24)
  s=await check(s=>s.edits===edits+3&&s.start===trimmedStart&&s.end>movedEnd,'right edge changes end only')
  const cancelStart=s.start,cancelEnd=s.end
  await mouse('mousePressed',{x:Math.round(s.clipX),y:Math.round(s.clipY),button:'left',buttons:1,clickCount:1})
  await mouse('mouseMoved',{x:Math.round(s.clipX)+60,y:Math.round(s.clipY),button:'left',buttons:1})
  await wc.debugger.sendCommand('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27})
  await mouse('mouseReleased',{x:Math.round(s.clipX)+60,y:Math.round(s.clipY),button:'left',buttons:0,clickCount:1})
  s=await check(s=>s.edits===edits+3&&s.start===cancelStart&&s.end===cancelEnd,'Escape cancels without saving')
  if(process.env.ATLAS_PREVIEW_TIMELINE_SCREENSHOT)fs.writeFileSync(process.env.ATLAS_PREVIEW_TIMELINE_SCREENSHOT,(await wc.capturePage()).toPNG())
  await js("document.querySelector('[title=\"Mostrar a música inteira\"]').click()")
  s=await check(s=>s.maxX<=2&&s.left===0,'fit displays entire song')
  await js("document.querySelector('[aria-label=\"Aumentar zoom\"]').click()")
  s=await check(s=>s.maxX>100,'zoom button increases')
  await js("document.querySelector('[aria-label=\"Diminuir zoom\"]').click()")
  await check(s=>s.maxX<=2,'zoom button decreases')
}
function finish(error){
  if(error)console.error('[preview-timeline-scroll] FAIL',error)
  else console.log('[preview-timeline-scroll] PASS')
  const report=process.env.ATLAS_PREVIEW_TIMELINE_SCROLL_REPORT
  if(report)fs.writeFileSync(report,JSON.stringify({ok:!error,error:error?String(error):null}))
  try{if(win&&!win.isDestroyed())win.destroy();fs.rmSync(tmp,{recursive:true,force:true})}catch{/* Windows may still hold profile handles */}
  app.exit(error?1:0)
}
app.whenReady().then(verify).then(()=>finish(),finish)
