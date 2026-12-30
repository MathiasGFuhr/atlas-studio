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
    const route=target=>waitFor(`document.querySelector("[data-route]")?.dataset.route===${JSON.stringify(target)}`)
    const openTab=tab=>evaluate(`window.testGo('/musica/projetos/music-1?aba=${tab}');true`)
    // Sem aba, o projeto abre direto no clipe: a Visão geral não existe mais.
    await route('/atlas-preview?cantor=channel%3Adaniel&preview=preview-1&producao=music-1')
    await openTab('cuts')
    await waitFor('document.body.textContent.includes("Faixas do projeto")')
    assert.equal(await evaluate('document.querySelector("h1").textContent'),'O Céu Não Atrasou')
    assert.equal(await evaluate('document.body.textContent.includes("Visão geral")'),false)
    await openTab('lipsync')
    await waitFor('document.body.textContent.includes("LipSync de O Céu Não Atrasou")')
    await clickText('Abrir LipSync')
    await route('/musica/lipsync?producao=music-1')
    await openTab('editor')
    await waitFor('document.body.textContent.includes("Montagens do projeto")')
    assert.equal(await evaluate('document.body.textContent.includes("Clipe de O Céu Não Atrasou")'),true)
    const shoot=async name=>{
      if(!process.env.ATLAS_HUB_SCREENSHOTS)return
      await sleep(250)
      await win.webContents.capturePage() // janela oculta: a primeira captura traz o quadro anterior
      await sleep(400)
      fs.writeFileSync(path.join(process.env.ATLAS_HUB_SCREENSHOTS,name),(await win.webContents.capturePage()).toPNG())
    }
    await shoot('editor-tab.png')
    await clickText('Abrir editor')
    await route('/editor/editor-1?producao=music-1')
    // A galeria aberta de dentro do projeto guarda o projeto e sempre oferece a volta.
    await openTab('editor')
    await waitFor('document.body.textContent.includes("Todas as montagens")')
    await clickText('Todas as montagens')
    await route('/editor?cantor=daniel&producao=music-1')
    await waitFor('document.body.textContent.includes("Projetos de edição deste cantor.")')
    await clickText('Cantores')
    await route('/editor?producao=music-1')
    await waitFor('document.body.textContent.includes("Livia Serafim")')
    await shoot('editor-gallery.png')
    await clickText('Voltar para o projeto')
    await waitFor('document.body.textContent.includes("Montagens do projeto")')
    await evaluate("window.testGo('/editor');true")
    await waitFor('document.body.textContent.includes("Livia Serafim")')
    await clickText('Projetos')
    await route('/musica')
    await evaluate("window.testNamedArtworks.push({id:'auto-thumb',kind:'thumbnail',name:'thumb.png',width:1280,height:720,filePath:'D:/thumb.png',exists:true,previewUrl:null})")
    // Endereço antigo das artes: elas ficam na Publicação.
    await openTab('materials')
    await waitFor('document.body.textContent.includes("Dados da publicação")&&document.body.textContent.includes("Copiar prompt thumb")&&document.body.textContent.includes("Thumbnails YouTube")&&document.body.textContent.includes("Capa SomVibe")&&!!document.querySelector("input[type=date]")')
    const widths=[]
    win.webContents.debugger.attach('1.3')
    for(const width of [1500,1150,850,640,320]) {
      await win.webContents.debugger.sendCommand('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:false})
      await sleep(100)
      const result=await evaluate(`(()=>{
        const workspace=document.querySelector('.production-workspace'),bounds=workspace.getBoundingClientRect();
        return {overflow:workspace.scrollWidth>workspace.clientWidth+1||Array.from(document.querySelectorAll('.production-header button')).some(b=>b.getBoundingClientRect().right>bounds.right+1||b.getBoundingClientRect().left<bounds.left-1)}
      })()`)
      assert.equal(result.overflow,false,JSON.stringify({width,...result}))
      widths.push({width,...result})
      if(process.env.ATLAS_HUB_SCREENSHOTS){
        const shot=await win.webContents.capturePage()
        fs.writeFileSync(path.join(process.env.ATLAS_HUB_SCREENSHOTS,`hub-${width}.png`),shot.toPNG())
      }
    }
    await win.webContents.debugger.sendCommand('Emulation.setDeviceMetricsOverride',{width:1280,height:900,deviceScaleFactor:1,mobile:false})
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
    await openTab('publication')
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
    // Thumbs e capas têm botões próprios: as capas em geração não travam as thumbs, nem o contrário.
    const setArt=kind=>evaluate(`(()=>{
      const art=n=>({id:'art-'+n,kind:${JSON.stringify(kind)},model:${JSON.stringify(kind)}==='cover'?['portrait','scene','symbol'][n]:undefined,group:'g',concept:'Conceito '+n,lettering:'FICA AQUI',typography:'t',palette:'p',flowSceneId:'s'+n,status:'running',createdAt:'2026-12-28T10:00:00.000Z',previewUrl:null})
      window.testRelease={projectId:'music-1',songName:'O Céu Não Atrasou',artistName:'Daniel de Jesus',hasLyrics:true,profile:null,genres:['Gospel'],lyricsSource:{origin:'official',source:'letra cadastrada no projeto'},learning:{approved:[],rejected:[],results:[],resultsNote:null},stage:null,stageKind:null,research:null,texts:null,links:[],references:[{path:'D:/a.png',name:'Foto oficial',url:null,source:'artist'}],thumbReferences:[{path:'D:/look.png',name:'Look do cantor',url:null,source:'clip',role:'singer'}],art:[0,1,2].map(art)};
      window.testArtRequests=[];return true
    })()`)
    const button=text=>`Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()===${JSON.stringify(text)})`
    for(const [running,blocked,free,scope] of [['cover','Gerar outras 3 capas','Gerar 3 thumbs','thumbnail'],['thumbnail','Gerar outras 3 thumbs','Gerar 3 capas','cover']]){
      await openTab('files')
      await waitFor('document.body.textContent.includes("Pasta do projeto")')
      await setArt(running)
      await openTab('publication')
      await waitFor(`${button(blocked)}?.disabled===true&&${button(free)}?.disabled===false`)
      if(process.env.ATLAS_HUB_SCREENSHOTS){
        await evaluate(`${button(free)}.scrollIntoView({block:'center'});true`)
        await sleep(250)
        fs.writeFileSync(path.join(process.env.ATLAS_HUB_SCREENSHOTS,`publication-gerar-${scope}.png`),(await win.webContents.capturePage()).toPNG())
      }
      await clickText(free)
      if(scope==='cover'){
        await waitFor(`document.querySelector('[role=dialog]')?.textContent.includes('Gerar 3 capas no Google Flow?')`)
        await clickText('Confirmar e gerar')
      }
      await waitFor('window.testArtRequests.length===1')
      assert.equal(await evaluate('window.testArtRequests[0].scope'),scope)
      await waitFor('!document.querySelector("[role=dialog]")')
    }
    // Cada thumb diz de onde veio a foto e o que a revisão achou; a reprovada só entra por escolha explícita.
    await openTab('files')
    await waitFor('document.body.textContent.includes("Pasta do projeto")')
    await evaluate(`(()=>{
      const pixel='data:image/svg+xml;utf8,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720"><rect width="1280" height="720" fill="#3b2f2a"/></svg>')
      const review=(approved,note)=>({approved,failed:approved?[]:['identity'],note,provider:'Codex',checkedAt:''})
      const art=(n,style,extra)=>({id:'thumb-'+n,kind:'thumbnail',style,group:'g',concept:'Conceito '+n,lettering:'',typography:'',palette:'',flowSceneId:null,status:'ready',createdAt:'2026-12-29T10:00:00.000Z',previewUrl:pixel,...extra})
      window.testRelease={...window.testRelease,art:[
        art(0,'performance',{lettering:'EU DECLARO PAZ',thumb:{source:'clip',step:'done',letteringReason:'r',review:review(true,'')}}),
        art(1,'cinematic',{thumb:{source:'flow',step:'done',letteringReason:'r',review:review(false,'O rosto não é o da ficha.')}}),
        art(2,'editorial',{status:'running',previewUrl:null,thumb:{source:'flow',step:'finish',letteringReason:'r'}}),
      ]};return true
    })()`)
    await openTab('publication')
    for(const text of ['Manchete: “EU DECLARO PAZ”. Fotografia tirada do clipe, sem uso do Flow.','Sem manchete. Fotografia nova, feita no Flow.','A revisão não aprovou esta thumb: O rosto não é o da ficha.','Compondo e revisando','Cinematográfica.'])await waitFor(`document.body.textContent.includes(${JSON.stringify(text)})`)
    assert.equal(await evaluate(`${button('Usar como principal')}!==undefined&&${button('Usar mesmo assim')}!==undefined`),true)
    if(process.env.ATLAS_HUB_SCREENSHOTS){
      await evaluate(`${button('Usar mesmo assim')}.scrollIntoView({block:'center'});true`)
      await win.webContents.capturePage();await sleep(500)
      fs.writeFileSync(path.join(process.env.ATLAS_HUB_SCREENSHOTS,'publication-thumbs.png'),(await win.webContents.capturePage()).toPNG())
    }
    // Escolha do título no Pacote de lançamento permanece marcada ao sair e voltar da aba Publicação.
    await evaluate(`(()=>{
      window.testSelectedTitles=[];
      window.testRelease={
        projectId:'music-1',songName:'O Céu Não Atrasou',artistName:'Daniel de Jesus',hasLyrics:true,profile:null,genres:['Gospel'],lyricsSource:{origin:'official',source:'letra cadastrada no projeto'},learning:{approved:[],rejected:[],results:[],resultsNote:null},stage:null,stageKind:null,research:null,
        texts:{
          titles:[
            {title:'Primeira Opção | Daniel de Jesus',angle:'Direto',reason:'Motivo 1'},
            {title:'Segunda Opção — O Céu Não Atrasou | Daniel de Jesus',angle:'Pergunta',reason:'Motivo 2'},
            {title:'Terceira Opção — O Céu Não Atrasou | Daniel de Jesus',angle:'Tensão',reason:'Motivo 3'},
          ],
          description:'Descrição',tags:'gospel',provider:'Codex',memoriesUsed:0,generatedAt:'2026-12-29T10:00:00.000Z',
        },
        links:[],references:[],thumbReferences:[],art:[],
      };
      return true
    })()`)
    await openTab('files')
    await waitFor('document.body.textContent.includes("Pasta do projeto")')
    await openTab('publication')
    await waitFor('document.querySelectorAll("input[type=radio][name=\'release-title-music-1\']").length===3')
    const checkedIndex=()=>evaluate(`Array.from(document.querySelectorAll("input[type=radio][name='release-title-music-1']")).findIndex(i=>i.checked)`)
    assert.equal(await checkedIndex(),0)
    await evaluate(`document.querySelectorAll("input[type=radio][name='release-title-music-1']")[1].click(); true`)
    await waitFor('window.testSelectedTitles.includes("Segunda Opção — O Céu Não Atrasou | Daniel de Jesus")')
    assert.equal(await checkedIndex(),1)
    await openTab('files')
    await waitFor('document.body.textContent.includes("Pasta do projeto")')
    await openTab('publication')
    await waitFor('document.querySelectorAll("input[type=radio][name=\'release-title-music-1\']").length===3')
    assert.equal(await checkedIndex(),1)
    await evaluate(`document.querySelectorAll("input[type=radio][name='release-title-music-1']")[2].click(); true`)
    await waitFor('window.testSelectedTitles.includes("Terceira Opção — O Céu Não Atrasou | Daniel de Jesus")')
    await openTab('editor')
    await waitFor('document.body.textContent.includes("Montagens do projeto")')
    await openTab('publication')
    await waitFor('document.querySelectorAll("input[type=radio][name=\'release-title-music-1\']").length===3')
    assert.equal(await checkedIndex(),2)
    // Análise da música: perfil com origem, recomendação, revisão, referências recusadas e gênero editável.
    await evaluate(`(()=>{
      const scores={fidelity:9,musical:8,identity:9,references:7,clarity:8,originality:8,language:9,discovery:7},review={approved:true,scores,score:8.4,problems:[],why:'ok'}
      window.testGenres=[]
      window.testRelease={
        projectId:'music-1',songName:'Finish the Song',artistName:'Yrsa Hald',hasLyrics:true,stage:null,stageKind:null,genres:[],
        lyricsSource:{origin:'transcribed',source:'legendas do Atlas Preview'},
        profile:{key:'k',genre:'Nordic Folk',subgenre:'Viking Folk',genreOrigin:'inferred',genreConfidence:'high',genreWhy:'Tagelharpa e tambor de moldura cadastrados na banda.',searchTerms:[],comparableArtists:['Wardruna','Heilung'],incompatibleGenres:['Indie rock'],audience:'Quem ouve folk nórdico e cantos de trabalho.',market:'Inglês, internacional.',persona:'',vocal:'Voz feminina de comando.',vocalOrigin:'inferred',mood:'Áspera, com humor seco.',narrative:'Uma veterana comanda remadores exaustos até a praia.',keyPhrases:['pull like you mean it'],imagery:['palms','tide','sail'],misreadings:[],searchQueries:[],instruments:['Tagelharpa'],lyrics:null,provider:'Codex'},
        learning:{approved:[{title:'Hold the Line | Yrsa Hald',strategy:'identity',edited:false}],rejected:['Row Harder'],results:[],resultsNote:'Sem resultados reais do canal: cadastre o endereço do YouTube deste artista para o Atlas comparar os vídeos publicados.'},
        research:{profileKey:'k',provider:'Codex',checkedAt:'2026-12-29T10:00:00.000Z',patterns:['Verbo de comando no início'],avoid:[],descriptionPatterns:['Abre na cena'],queries:['viking rowing chant'],
          examples:[{title:'Helvegen',channel:'Wardruna',url:'https://www.youtube.com/watch?v=aaaaaaaaaaa',why:'Nome curto e enigmático.',views:51200000,perDay:12000,channelRatio:2.4,likes:900000,publishedAt:'2014-01-01',fit:'same',fitReason:'folk nórdico com percussão ritual.'}],
          rejected:[{title:'Hard Times',channel:'Paramore',url:'https://www.youtube.com/watch?v=bbbbbbbbbbb',reason:'É de indie rock, outro público.'}]},
        texts:{titles:[
          {strategy:'identity',title:'I Crossed This With a Child on My Back | Yrsa Hald',angle:'Autoridade',reason:'Verso da própria letra.',translation:'Atravessei isto com uma criança nas costas',review,appeal:{click:7,takeaway:'Mãe remando com o filho nas costas'}},
          {strategy:'balance',title:'Shut Up and Row! | Yrsa Hald – Viking Rowing Anthem',angle:'Comando',reason:'Ordem clara e gênero.',translation:'Cale a boca e reme!',review}],
          recommended:{title:'Shut Up and Row! | Yrsa Hald – Viking Rowing Anthem',reason:'Une a voz de comando dela ao termo que o público busca.'},
          descriptionTitle:'Shut Up and Row! | Yrsa Hald – Viking Rowing Anthem',descriptionReview:{approved:false,problems:['O segundo parágrafo cita um lugar que não está na letra.']},limitations:['Só 2 de 5 títulos passaram na revisão. Os demais foram reprovados, e não preenchidos com opções fracas.'],
          description:'Descrição',tags:'nordic folk, viking folk',language:'en',provider:'Codex',memoriesUsed:0,generatedAt:'2026-12-29T10:00:00.000Z'},
        links:[],references:[],thumbReferences:[],art:[],
      };return true
    })()`)
    await openTab('files')
    await waitFor('document.body.textContent.includes("Pasta do projeto")')
    await openTab('publication')
    await waitFor('document.body.textContent.includes("Shut Up and Row!")')
    const has=text=>evaluate(`document.body.textContent.includes(${JSON.stringify(text)})`)
    // Sem escolha do usuário, já vem marcado o recomendado, não o primeiro da lista.
    assert.equal(await checkedIndex(),1)
    for(const text of ['Perfil musical: Nordic Folk / Viking Folk (dedução da IA)','Letra recuperada de legendas do Atlas Preview','Recomendado','Frase de peso','Quem lê só o título imagina: Mãe remando com o filho nas costas','Nota editorial 8,4 de 10, sem o nome da faixa','não previsão de cliques','a música continua se chamando “Finish the Song”','O segundo parágrafo cita um lugar','Só 2 de 5 títulos','Recusados por serem de outro público','51,2 mi visualizações','2,4x o ritmo diário típico do canal','YouTube Analytics'])assert.equal(await has(text),true,text)
    assert.equal(await has('A descrição foi escrita para'),false)
    await evaluate(`document.querySelectorAll("input[type=radio][name='release-title-music-1']")[0].click(); true`)
    await waitFor('document.body.textContent.includes("A descrição foi escrita para “Shut Up and Row!")')
    await evaluate('document.querySelectorAll("details").forEach(d=>{d.open=true});true')
    for(const width of [1500,900]){
      win.setContentSize(width,900);await sleep(200)
      const overflow=await evaluate('document.documentElement.scrollWidth-document.documentElement.clientWidth')
      assert.ok(overflow<=1,'rolagem horizontal em '+width+': '+overflow)
      if(process.env.ATLAS_HUB_SCREENSHOTS)for(const [i,text] of ['Pacote de lançamento','Escolha o título','Pesquisa no YouTube:'].entries()){
        await evaluate(`Array.from(document.querySelectorAll('h2,legend,summary')).find(e=>e.textContent.includes(${JSON.stringify(text)})).scrollIntoView({block:'start'});true`);await sleep(250)
        fs.writeFileSync(path.join(process.env.ATLAS_HUB_SCREENSHOTS,`publication-analise-${width}-${i}.png`),(await win.webContents.capturePage()).toPNG())
      }
    }
    win.setContentSize(1500,900)
    await evaluate(`(()=>{const input=document.querySelector('#release-genres-music-1');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'Nordic Folk, Viking Folk');input.dispatchEvent(new Event('input',{bubbles:true}));return true})()`)
    await waitFor(`${button('Salvar gêneros')}?.disabled===false`)
    await clickText('Salvar gêneros')
    await waitFor('window.testGenres.length===1')
    assert.deepEqual(await evaluate('window.testGenres[0]'),['Nordic Folk','Viking Folk'])
    await evaluate('delete window.testRelease;true')
    await openTab('files')
    await waitFor('document.body.textContent.includes("Pasta do projeto")')
    await clickText('Abrir pasta')
    await waitFor('window.testOpens.includes("music-1")')
    await clickText('Remover projeto')
    await waitFor('document.querySelector("[role=dialog]")?.textContent.includes("A pasta do projeto não é apagada")')
    assert.ok(await evaluate('document.querySelector("[role=dialog]").textContent.includes("Montagem do projeto")'))
    await click('[role=dialog] button[aria-label=Fechar]')
    // A letra é cadastrada em Editar projeto e o aviso da Publicação some na hora.
    await openTab('publication')
    const noLyrics='document.body.textContent.includes("Esta música está sem letra")'
    await waitFor(noLyrics)
    await clickText('Editar projeto')
    await waitFor('Array.from(document.querySelectorAll("[role=dialog] input")).some(i=>i.value==="O Céu Não Atrasou")')
    const lyrics='Primeira linha\nSegunda linha'
    await evaluate(`(()=>{
      const area=Array.from(document.querySelectorAll('[role=dialog] label')).find(l=>l.textContent.includes('Letra da música')).querySelector('textarea');
      area.scrollIntoView({block:'center'});
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(area,${JSON.stringify(lyrics)});
      area.dispatchEvent(new Event('input',{bubbles:true}));
      return true;
    })()`)
    if(process.env.ATLAS_HUB_SCREENSHOTS){
      await sleep(250)
      const shot=await win.webContents.capturePage()
      fs.writeFileSync(path.join(process.env.ATLAS_HUB_SCREENSHOTS,'edit-lyrics.png'),shot.toPNG())
    }
    await clickText('Salvar alterações')
    await waitFor('!document.querySelector("[role=dialog]")&&!('+noLyrics+')')
    assert.equal(await evaluate('window.testUpdates.at(-1).songLyrics'),lyrics)
    // Sem mexer na letra, ela não vai no salvamento.
    await clickText('Editar projeto')
    await waitFor('Array.from(document.querySelectorAll("[role=dialog] textarea")).some(t=>t.value.startsWith("Primeira linha"))')
    await clickText('Salvar alterações')
    await waitFor('!document.querySelector("[role=dialog]")')
    assert.equal(await evaluate('"songLyrics" in window.testUpdates.at(-1)'),false)
    await clickText('Projetos')
    await route('/musica?cantor=channel%3Adaniel')
    const report={ok:true,widths,actions:['project opens clip','editor','lipsync','cuts','artwork','publication','folder','delete confirmation','edit lyrics','catalog']}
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
