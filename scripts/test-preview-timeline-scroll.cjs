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
  "const p={id:'navigation-fixture',name:'Música de teste',duration:247.56,scenes:[{id:'clip',title:'Corte 1',track:'band',start:1,end:18,images:[],inputRevision:0,selectedImageId:null}]}",
  "window.fixture={store,picks:0,creates:0}",
  "function Fixture(){const [selected,setSelected]=useState(null);return <main id=\"page\" className=\"ap-shell\" style={{height:'100%',overflowY:'auto',padding:'12px',boxSizing:'border-box'}}><div style={{height:120}}/><PreviewTimeline p={p} store={store} selected={selected} onPick={s=>{window.fixture.picks++;setSelected(s.id)}} onCreate={()=>window.fixture.creates++}/><div style={{height:850}}/></main>}",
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
    return {left:n.scrollLeft,maxX:n.scrollWidth-n.clientWidth,pageTop:pg.scrollTop,w:n.clientWidth,contentWidth:grid.getBoundingClientRect().width-104,x:r.left+n.clientLeft,y:r.top,clipX:c.left+Math.min(c.width/2,80),clipY:c.top+20,blankX:r.left+280,blankY:b.top+20,picks:window.fixture.picks,creates:window.fixture.creates,time:window.fixture.store.getTime()}})()`)
  async function check(predicate,label){
    let s
    for(let i=0;i<40;i++){s=await state();if(s&&predicate(s))return s;await sleep(50)}
    throw Error(label+': '+JSON.stringify(s))
  }
  const mouse=(type,args)=>wc.debugger.sendCommand('Input.dispatchMouseEvent',{type,pointerType:'mouse',...args})
  const wheel=(x,y,deltaX,deltaY,modifiers=0)=>mouse('mouseWheel',{x:Math.round(x),y:Math.round(y),deltaX,deltaY,modifiers})
  const click=async(x,y)=>{x=Math.round(x);y=Math.round(y);await mouse('mousePressed',{x,y,button:'left',buttons:1,clickCount:1});await mouse('mouseReleased',{x,y,button:'left',buttons:0,clickCount:1})}
  const drag=async(x,y,dx)=>{
    x=Math.round(x);y=Math.round(y)
    await mouse('mousePressed',{x,y,button:'left',buttons:1,clickCount:1})
    await mouse('mouseMoved',{x:x+dx,y,button:'left',buttons:1})
    await mouse('mouseReleased',{x:x+dx,y,button:'left',buttons:0,clickCount:1})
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
  await drag(s.clipX,s.clipY,-110)
  s=await check(s=>s.left>=95,'drag from clip pans right')
  assert.equal(s.picks,before.picks,'drag does not select')
  assert.equal(s.time,before.time,'drag does not seek')
  await drag(s.blankX,s.blankY,85)
  s=await check(s=>s.left<50,'drag from empty track pans left')
  assert.equal(s.creates,before.creates,'drag does not create scene')
  await js("document.querySelector('.ap-timeline-scroll').scrollLeft=0")
  s=await check(s=>s.left===0,'reset time')
  await click(s.clipX,s.clipY)
  s=await check(s=>s.picks===before.picks+1&&s.time===1,'ordinary clip click still picks and seeks')
  await click(s.blankX,s.blankY)
  s=await check(s=>s.creates===before.creates+1,'ordinary empty track click creates a scene')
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
