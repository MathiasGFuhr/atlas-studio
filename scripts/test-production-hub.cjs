/** Regression against the real ProjectDetailPage, with actual Chromium layout. */
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { buildFixture } = require('./production-hub-fixture.cjs')
const root = path.resolve(__dirname, '..')
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-production-hub-'))
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

async function main() {
  const { app, BrowserWindow } = require('electron')
  let win
  try {
    const file=buildFixture(root,tmp)
    app.setPath('userData',path.join(tmp,'profile'))
    app.commandLine.appendSwitch('disable-gpu')
    await app.whenReady()
    win=new BrowserWindow({width:1500,height:900,useContentSize:true,show:false,webPreferences:{sandbox:true,backgroundThrottling:false}})
    await win.loadFile(file)
    const evaluate=source=>win.webContents.executeJavaScript(source)
    const waitFor=async expression=>{
      for(let i=0;i<100;i++){if(await evaluate(expression))return;await sleep(50)}
      throw new Error('Condition not met: '+expression)
    }
    const click=selector=>evaluate(`document.querySelector(${JSON.stringify(selector)}).click(); true`)
    const clickText=text=>evaluate(`Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()===${JSON.stringify(text)}).click(); true`)
    const overview=()=>waitFor('document.querySelectorAll(".production-stage").length===6')
    const route=target=>waitFor(`document.querySelector("[data-route]")?.dataset.route===${JSON.stringify(target)}`)
    const returnToOverview=async()=>{await clickText('Voltar ao teste');await overview()}
    const breadcrumb=async()=>{await clickText('Visão geral');await overview()}
    await overview()
    assert.equal(await evaluate('document.querySelector("h1").textContent'),'O Céu Não Atrasou')
    assert.equal(await evaluate('document.querySelector(".production-continue-button").textContent.trim()'),'Continuar edição')
    assert.equal(await evaluate('document.querySelectorAll(".production-overview img").length'),0)
    assert.equal(await evaluate(`document.querySelector(${JSON.stringify('[aria-label="Atlas Flow — Concluído"]')})!==null`),true)
    assert.equal(await evaluate('document.querySelectorAll(".production-resource").length'),2)
    const widths=[]
    win.webContents.debugger.attach('1.3')
    for(const [width,columns] of [[1500,4],[1150,4],[850,2],[640,2],[320,1]]) {
      await win.webContents.debugger.sendCommand('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:false})
      await sleep(100)
      const result=await evaluate(`(()=>{
        const grid=document.querySelector('.production-stage-grid');
        const workspace=document.querySelector('.production-workspace');
        const cards=Array.from(grid.children);
        const height=Math.max(...cards.map(c=>c.getBoundingClientRect().height));
        const bounds=workspace.getBoundingClientRect();
        return {columns:getComputedStyle(grid).gridTemplateColumns.split(' ').length, height, overflow:workspace.scrollWidth>workspace.clientWidth+1||Array.from(document.querySelectorAll('.production-stage,.production-resource,.production-header button,.production-continue-button')).some(c=>c.getBoundingClientRect().right>bounds.right+1||c.getBoundingClientRect().left<bounds.left-1)}
      })()`)
      assert.equal(result.columns,columns,JSON.stringify({width,...result}))
      assert.equal(result.overflow,false,JSON.stringify({width,...result}))
      assert.ok(result.height<210,JSON.stringify({width,...result}))
      widths.push({width,...result})
      if(process.env.ATLAS_HUB_SCREENSHOTS){
        const shot=await win.webContents.capturePage()
        fs.writeFileSync(path.join(process.env.ATLAS_HUB_SCREENSHOTS,`hub-${width}.png`),shot.toPNG())
      }
    }
    await win.webContents.debugger.sendCommand('Emulation.setDeviceMetricsOverride',{width:1280,height:900,deviceScaleFactor:1,mobile:false})
    await click('.production-continue-button')
    await route('/editor/editor-1?producao=music-1')
    await returnToOverview()
    await click('[aria-label="Atlas Flow — Concluído"]')
    await route('/musica/flow/estudio?projeto=flow-1&aba=images&producao=music-1')
    await returnToOverview()
    await click('[aria-label^="LipSync —"]')
    await route('/musica/lipsync?producao=music-1')
    await returnToOverview()
    await click('[aria-label^="Cortes da música —"]')
    await waitFor('document.body.textContent.includes("Faixas do projeto")')
    await breadcrumb()
    await click('[aria-label^="Artes e capas —"]')
    await waitFor('document.body.textContent.includes("Thumbnails YouTube")')
    await breadcrumb()
    await evaluate("window.testNamedArtworks.push({id:'auto-thumb',kind:'thumbnail',name:'thumb.png',width:1280,height:720,filePath:'D:/thumb.png',exists:true,previewUrl:null})")
    await click('[aria-label^="Publicação e Shorts —"]')
    await waitFor('document.body.textContent.includes("Dados da publicação")&&document.body.textContent.includes("Abrir Shorts Studio")&&document.body.textContent.includes("Copiar prompt thumb")&&document.body.textContent.includes("Thumbnails YouTube")&&document.body.textContent.includes("Capa SomVibe")&&!!document.querySelector("input[type=date]")')
    await waitFor('window.publicationSnapshot.data.primaryThumbnailId==="auto-thumb"&&document.body.textContent.includes("thumb.png")')
    await clickText('Copiar prompt thumb')
    await waitFor('window.testCopied.some(t=>t.includes("VERSÃO 4.0"))')
    await evaluate('window.testQuickPrompts[0].text="# DIREÇÃO MASTER — THUMBNAILS MUSICAIS\\nVERSÃO 5.0 ATUALIZADA"; true')
    await evaluate(`Array.from(document.querySelectorAll('button')).find(b=>b.textContent.includes('Prompt thumb copiado')||b.textContent.trim()==='Copiar prompt thumb')?.click(); true`)
    await waitFor('window.testCopied.some(t=>t.includes("VERSÃO 5.0 ATUALIZADA"))')
    await evaluate('window.testCopied.length=0; true')
    assert.ok(await evaluate('window.testAutoScans>0'))
    assert.ok(await evaluate('document.body.textContent.includes("Importação automática: salve")'))
    const folder = 'D:/Canais Youtube/Daniel de Jesus/Novas Dezembro/O Céu Não Atrasou'
    const folderLink = '[aria-label="Abrir pasta do projeto"]'
    const folderGroup = '[role="group"][aria-label="Pasta do projeto"]'
    assert.equal(await evaluate(`document.querySelector(${JSON.stringify(folderLink)}).textContent.trim()`),folder)
    await click(folderLink)
    await waitFor('window.testOpens.includes("music-1")')
    await waitFor(`!document.querySelector(${JSON.stringify(folderLink)}).disabled`)
    await clickText('Copiar caminho')
    await waitFor(`window.testCopied.includes(${JSON.stringify(folder)})`)
    // A rota longa continua legível e o botão de cópia não estoura o painel.
    await win.webContents.debugger.sendCommand('Emulation.setDeviceMetricsOverride',{width:320,height:900,deviceScaleFactor:1,mobile:false})
    await sleep(100)
    const folderFits=await evaluate(`(()=>{
      const g=document.querySelector(${JSON.stringify(folderGroup)});
      const bounds=g.getBoundingClientRect();
      return [...g.querySelectorAll('button')].every(b=>b.getBoundingClientRect().right<=bounds.right+1&&b.getBoundingClientRect().left>=bounds.left-1)&&g.scrollWidth<=g.clientWidth+1;
    })()`)
    assert.equal(folderFits,true,'Pasta da publicação transborda em janela estreita')
    await win.webContents.debugger.sendCommand('Emulation.setDeviceMetricsOverride',{width:1280,height:900,deviceScaleFactor:1,mobile:false})
    // Ausente no disco: mantém o endereço para copiar, mas não tenta abrir outra pasta.
    await evaluate(`window.testSetFolder(${JSON.stringify(folder)},false)`)
    await waitFor(`document.querySelector(${JSON.stringify(folderLink)})?.disabled&&document.body.textContent.includes("A pasta vinculada não foi encontrada no disco.")`)
    await clickText('Copiar caminho')
    await waitFor('window.testCopied.length===2')
    // Sem vínculo: rota não inventada; ação conduz à gestão da pasta.
    await evaluate('window.testSetFolder(null,false)')
    await waitFor('document.body.textContent.includes("Nenhuma pasta vinculada.")')
    assert.equal(await evaluate(`document.querySelector(${JSON.stringify(folderLink)})===null`),true)
    await clickText('Vincular pasta')
    await waitFor('document.body.textContent.includes("Selecionar pasta existente")')
    await evaluate(`window.testSetFolder(${JSON.stringify(folder)},true)`)
    await waitFor('document.body.textContent.includes("Alterar pasta")')
    await breadcrumb()
    await click('[aria-label^="Publicação e Shorts —"]')
    await waitFor(`document.querySelector(${JSON.stringify(folderLink)})?.textContent.trim()===${JSON.stringify(folder)}`)
    // O teste do atalho de Arquivos mais abaixo deve observar uma nova chamada.
    await evaluate('window.testOpens.length=0')
    const fill=async(selector,value)=>evaluate(`(()=>{
      const element=document.querySelector(${JSON.stringify(selector)});
      const proto=element.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto,'value').set.call(element,${JSON.stringify(value)});
      element.dispatchEvent(new Event('input',{bubbles:true}));
      element.dispatchEvent(new Event('change',{bubbles:true}));
      return true;
    })()`)
    const importArt=async(title)=>evaluate(`Array.from(document.querySelectorAll('h2')).find(h=>h.textContent===${JSON.stringify(title)}).closest('.atlas-surface').querySelector('button').click(); true`)
    await importArt('Thumbnails YouTube')
    await waitFor('document.body.textContent.includes("thumb-2.jpg")')
    await evaluate("Array.from(document.querySelectorAll('[title]')).find(e=>e.title==='thumb-2.jpg').parentElement.querySelector('button').click();true")
    await waitFor('window.publicationSnapshot.data.primaryThumbnailId==="thumbnail-1"&&Array.from(document.querySelectorAll("button")).filter(b=>b.textContent.trim()==="Importar imagens").every(b=>!b.disabled)')
    await importArt('Capa SomVibe')
    await waitFor('document.body.textContent.includes("somvibe.jpg")')
    await fill('#production-title','Título do lançamento')
    await evaluate("window.testNamedArtworks.push({id:'auto-cover',kind:'cover',name:'somvibe.webp',width:3000,height:3000,filePath:'D:/somvibe.webp',exists:true,previewUrl:null});window.dispatchEvent(new Event('focus'))")
    await waitFor('document.body.textContent.includes("somvibe.webp")')
    assert.equal(await evaluate('document.querySelector("#production-title").value'),'Título do lançamento')
    assert.equal(await evaluate('window.publicationSnapshot.data.primaryCoverId'),'cover-0')
    const before=await evaluate('window.testAutoScans')
    await evaluate("window.dispatchEvent(new Event('focus'))")
    await waitFor('window.testAutoScans>'+before)
    assert.equal(await evaluate('window.publicationSnapshot.data.artworks.filter(a=>a.id==="auto-cover").length'),1)
    await fill('#production-description','Descrição do lançamento')
    await fill('#production-tags','Gospel, Música')
    // Abre o calendário customizado, confere os vídeos agendados do cantor e escolhe um dia livre direto no popover.
    const { pickDate, updatedDate } = await evaluate('window.testCalendarDates')
    await click('button[aria-haspopup="dialog"]')
    await waitFor('document.querySelector("[role=dialog]")?.textContent.includes("Agenda · Daniel de Jesus")&&document.querySelector("[role=dialog]")?.textContent.includes("Graça Que Alcança")')
    if(process.env.ATLAS_HUB_SCREENSHOTS){
      await sleep(120)
      const shot=await win.webContents.capturePage()
      fs.writeFileSync(path.join(process.env.ATLAS_HUB_SCREENSHOTS,'publication-calendar.png'),shot.toPNG())
    }
    await click(`[role=dialog] button[data-date-key="${pickDate}"]`)
    await waitFor(`document.querySelector("input[type=date]")?.value===${JSON.stringify(pickDate)}`)
    await waitFor('Array.from(document.querySelectorAll("button")).some(b=>b.textContent.trim()==="Salvar publicação"&&!b.disabled)')
    await clickText('Salvar publicação')
    await waitFor('window.publicationCalls.length===2&&document.body.textContent.includes("No calendário")')
    assert.deepEqual(await evaluate('window.publicationCalls.map(c=>c[0])'),['create','thumbnail'])
    assert.equal(await evaluate('window.publicationCalls[0][1].scheduledDate'),pickDate)
    assert.equal(await evaluate('window.publicationCalls[0][1].title'),'Título do lançamento')
    assert.equal(await evaluate('window.publicationCalls[1][1]'),'D:/thumb-2.jpg')
    assert.equal(await evaluate('window.publicationSnapshot.data.publication.tags'),'Gospel, Música')
    assert.equal(await evaluate('window.publicationSnapshot.data.primaryCoverId'),'cover-0')
    await fill('input[type=date]',updatedDate)
    await clickText('Salvar publicação')
    await waitFor('window.publicationCalls.length===4&&document.body.textContent.includes("No calendário")')
    assert.deepEqual(await evaluate('window.publicationCalls.map(c=>c[0])'),['create','thumbnail','update','thumbnail'])
    assert.equal(await evaluate('window.publicationCalls[2][1].scheduledDate'),updatedDate)
    if(process.env.ATLAS_HUB_SCREENSHOTS){
      await evaluate(`(()=>{
        const btn = Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()==='Copiar prompt thumb' || b.textContent.includes('Prompt thumb copiado'));
        let p = btn?.parentElement;
        while (p) { if (p.scrollHeight > p.clientHeight + 20) { p.scrollTop = p.scrollHeight; } p = p.parentElement; }
        return true;
      })()`)
      await sleep(250)
      const shot=await win.webContents.capturePage()
      fs.writeFileSync(path.join(process.env.ATLAS_HUB_SCREENSHOTS,'publication-thumb-prompt.png'),shot.toPNG())
    }
    await breadcrumb()
    await click('.production-resource:first-child')
    await waitFor('document.body.textContent.includes("Gemini")')
    await clickText('Gemini')
    await waitFor('window.testOpens.includes("https://gemini.google.com/app/mock")')
    await breadcrumb()
    await click('.production-resource:last-child')
    await waitFor('document.body.textContent.includes("Pasta do projeto")')
    await clickText('Abrir pasta')
    await waitFor('window.testOpens.includes("music-1")')
    await clickText('Remover projeto')
    await waitFor('document.querySelector("[role=dialog]")?.textContent.includes("Os arquivos físicos não serão apagados")')
    await click('[role=dialog] button[aria-label=Fechar]')
    await breadcrumb()
    await clickText('Editar projeto')
    await waitFor('document.querySelector("[role=dialog] input")?.value==="O Céu Não Atrasou"')
    await click('[role=dialog] button[aria-label=Fechar]')
    await clickText('Projetos')
    await route('/musica?cantor=channel%3Adaniel')
    const report={ok:true,widths,actions:['editor','flow','lipsync','cuts','artwork','publication and shorts','conversation','folder','delete confirmation','edit','catalog']}
    console.log('[production-hub-report]',JSON.stringify(report))
    if(process.env.ATLAS_PRODUCTION_HUB_REPORT)fs.writeFileSync(process.env.ATLAS_PRODUCTION_HUB_REPORT,JSON.stringify(report))
  } catch(error) {
    console.error(error);process.exitCode=1
    if(process.env.ATLAS_PRODUCTION_HUB_REPORT)fs.writeFileSync(process.env.ATLAS_PRODUCTION_HUB_REPORT,JSON.stringify({ok:false,error:String(error)}))
  } finally {
    win?.destroy()
    try{fs.rmSync(tmp,{recursive:true,force:true,maxRetries:3,retryDelay:100})}catch(error){console.warn(error.message)}
    app.exit(process.exitCode||0)
  }
}
void main()
