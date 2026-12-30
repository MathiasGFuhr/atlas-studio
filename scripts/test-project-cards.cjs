/**
 * Regression against the real ProjectsPage, with Chromium's actual layout.
 * Run after npm run build: npx electron scripts/test-project-cards.cjs
 * The fixture never loads a real Atlas database, projects, files or accounts.
 */
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { buildFixture } = require('./project-cards-fixture.cjs')
const root = path.resolve(__dirname, '..')
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-project-cards-'))
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

async function verify({ evaluate, resize, screenshot }) {
  const checks = []
  async function waitFor(expression) {
    for (let i = 0; i < 100; i++) {
      if (await evaluate(expression)) return
      await sleep(50)
    }
    throw new Error('Condition not met: ' + expression)
  }
  const click = selector => evaluate(`document.querySelector(${JSON.stringify(selector)}).click(); true`)
  const clickText = label => evaluate(`Array.from(document.querySelectorAll('button')).find(b => b.textContent.trim()===${JSON.stringify(label)}).click(); true`)
  const countCards = count => waitFor(`document.querySelectorAll(".project-catalog-card").length === ${count}`)
  const countArtists = count => waitFor(`document.querySelectorAll(".catalog-artist-card").length === ${count}`)
  const selectArtist = key => click(`[data-channel-key="${key}"]`)
  const backToArtists = async () => { await click('.catalog-back-link'); await countArtists(5) }
  const search = (label,value) => evaluate(`(() => { const el=document.querySelector(${JSON.stringify('[aria-label="'+label+'"]')}); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el,${JSON.stringify(value)}); el.dispatchEvent(new Event('input',{bubbles:true})); return true })()`)
  await countArtists(5)
  await countCards(0)
  assert.equal(await evaluate('window.catalogRequests.length'),0)
  assert.equal(await evaluate('window.catalogActivityRequests'),0)
  await evaluate('document.fonts.ready.then(() => true)')
  assert.deepEqual(await evaluate('Array.from(document.querySelectorAll(".catalog-artist-card")).map(el => el.dataset.channelKey)'), ['channel:old', 'channel:daniel', 'channel:maggie', 'channel:long', 'unassigned'])
  assert.equal(await evaluate('document.querySelectorAll(".artist-catalog-workspace select,.artist-catalog-workspace [aria-expanded],.artist-catalog-workspace button").length'),0)
  assert.ok(await evaluate('document.querySelector("[data-channel-key=\'channel:long\']").textContent.includes("0 projetos")'))
  await evaluate('document.querySelectorAll(".catalog-artist-portrait img").forEach(img=>img.loading="eager"); true')
  await waitFor('Boolean(document.querySelector("[data-channel-key=\'channel:long\'] .catalog-artist-placeholder"))')
  assert.ok(await evaluate('Boolean(document.querySelector("[data-channel-key=\'channel:daniel\'] img"))'))

  for (const [width, expectedColumns] of [[1680, 4], [1280, 4], [850, 3], [560, 2], [320, 1]]) {
    await resize(width,900)
    await sleep(120)
    const result = await evaluate(`(() => {
      const grid=document.querySelector('.catalog-artist-grid'),rect=grid.getBoundingClientRect(),rows=new Map();
      let overflow=false
      for (const card of grid.children) {
        const bounds=card.getBoundingClientRect(),row=Math.round(bounds.top),height=Math.round(bounds.height);
        if(rows.has(row)&&Math.abs(rows.get(row)-height)>1)overflow=true
        rows.set(row,height);
        const portrait=card.querySelector('.catalog-artist-portrait').getBoundingClientRect()
        if(Math.abs(portrait.width/portrait.height-4/3)>.035)overflow=true
        for(const el of [card,...card.querySelectorAll('h2,p,.catalog-artist-arrow')]){
          const box=el.getBoundingClientRect();if(box.left<rect.left-1||box.right>rect.right+1)overflow=true
        }
        if(card.scrollWidth>card.clientWidth+1||card.querySelector('.catalog-artist-text').scrollWidth>card.querySelector('.catalog-artist-text').clientWidth+1)overflow=true
      }
      return {cols:getComputedStyle(grid).gridTemplateColumns.split(' ').length,overflow,gridWidth:rect.width,tallest:Math.max(...rows.values())}
    })()`)
    assert.equal(result.cols,expectedColumns,JSON.stringify({width,...result}))
    assert.equal(result.overflow,false,JSON.stringify({width,...result}))
    checks.push({width,gallery:result})
    if(screenshot)await screenshot('artists-'+width)
  }

  await resize(1280,900)
  await search('Buscar cantor','maggie')
  await countArtists(1)
  await countCards(0)
  await selectArtist('channel:maggie')
  await countCards(6)
  assert.deepEqual(await evaluate(`Array.from(document.querySelectorAll('[aria-labelledby="agendados"] .project-catalog-title')).map(el => el.textContent.trim())`), ['Próximo lançamento'])
  assert.equal(await evaluate(`document.querySelector('[aria-labelledby="agendados"] .project-catalog-step')`), null)
  assert.equal(await evaluate(`document.querySelector('[aria-labelledby="agendados"] .project-catalog-release')`), null)
  assert.ok(await evaluate(`document.querySelector('[aria-labelledby="agendados"] .project-catalog-meta').textContent.includes('Agendando')`))
  assert.ok(await evaluate(`document.querySelector('[aria-labelledby="agendados"] .project-catalog-meta').textContent.includes('Pronto')`))
  assert.equal(await evaluate(`document.querySelector('[aria-labelledby="em-andamento"]').textContent.includes('Próximo lançamento')`), false)
  assert.equal(await evaluate('document.querySelectorAll(".catalog-artist-card").length'),0)
  assert.equal(await evaluate('document.querySelector(".catalog-singer-title h1").textContent'),'Maggie Holloway')
  assert.equal(await evaluate('document.querySelectorAll(".artist-catalog-workspace select").length'),0)
  assert.equal(await evaluate('document.querySelectorAll(".project-catalog-card button").length'),7)
  assert.equal(await evaluate('document.querySelectorAll(".project-catalog-card a button").length'),0)
  assert.ok(await evaluate('Array.from(document.querySelectorAll(".project-catalog-card h3")).every(h=>h.textContent!=="Faithful God")'))
  await waitFor('Boolean(document.querySelector(".project-catalog-cover[data-cover-kind=scenario] img"))')
  assert.ok(await evaluate('Boolean(document.querySelector(".project-catalog-cover[data-cover-kind=outfit] img"))'))
  assert.ok(await evaluate('Boolean(document.querySelector(".project-catalog-cover[data-cover-kind=singer] img"))'))
  assert.ok(await evaluate('window.catalogRequests.every(ids=>ids.every(id=>["p0","p2","p4","p6","p8","p10"].includes(id)))'))
  const activitySelector=(name,kind,state)=>'a[aria-label="Abrir projeto '+name+'"] [data-activity-kind="'+kind+'"][data-activity-state="'+state+'"]'
  const badge=(name,kind,state)=>'Boolean(document.querySelector('+JSON.stringify(activitySelector(name,kind,state))+'))'
  await waitFor(badge('O Céu Não Atrasou','lipsync','running'))
  assert.ok(await evaluate(badge('Fill This Place','images','running')))
  assert.ok(await evaluate(badge('Reason for My Song','lipsync','running')))
  assert.ok(await evaluate(badge('Reason for My Song','images','running')))
  assert.ok(await evaluate(badge('Reason for My Song','videos','queued')))
  assert.ok(await evaluate(badge('O Milagre de Dezembro','images','queued')))
  assert.ok(await evaluate('document.querySelector(\'a[aria-label="Abrir projeto O Milagre de Dezembro"]\').textContent.includes("Publicado")'))
  assert.equal(await evaluate('document.querySelectorAll(".project-catalog-activity-badge").length'),6)
  assert.equal(await evaluate('document.querySelectorAll(".project-catalog-card-active").length'),4)
  const projectSelector = 'a[aria-label="Abrir projeto Fill This Place"]'
  const coverKind = kind => 'Boolean(document.querySelector(' + JSON.stringify(projectSelector+' [data-cover-kind='+kind+'] img') + '))'
  await waitFor(coverKind('scenario'))
  await evaluate('window.catalogThumbnailReady=true;window.dispatchEvent(new Event("focus"));true')
  await waitFor(coverKind('thumbnail'))
  // Artist search is not applied to the selected artist's projects.
  await search('Buscar projetos','fill this place')
  await countCards(1)
  assert.equal(await evaluate('document.querySelector(".project-catalog-card h3").textContent'),'Fill This Place')
  await search('Buscar projetos','')
  await countCards(6)

  for (const [width, expectedColumns] of [[1680, 4], [1280, 3], [850, 2], [560, 1], [320, 1]]) {
    await resize(width,900)
    await sleep(120)
    const result = await evaluate(`(() => {
      const grid=document.querySelector('.project-catalog-grid'),rect=grid.getBoundingClientRect(),rows=new Map()
      let overflow=false
      for(const card of grid.children){
        const bounds=card.getBoundingClientRect(),row=Math.round(bounds.top),height=Math.round(bounds.height)
        if(rows.has(row)&&Math.abs(rows.get(row)-height)>1)overflow=true
        rows.set(row,height)
        for(const el of [card,...card.querySelectorAll('a,h3,.project-catalog-meta,.project-catalog-footer,.project-catalog-activity,.project-catalog-activity-badge')]){
          const box=el.getBoundingClientRect()
          if(box.left<rect.left-1||box.right>rect.right+1)overflow=true
        }
        if(card.scrollWidth>card.clientWidth+1)overflow=true
      }
      const cover=document.querySelector('.project-catalog-cover').getBoundingClientRect()
      const toolbar=document.querySelector('.catalog-project-toolbar')
      return {cols:getComputedStyle(grid).gridTemplateColumns.split(' ').length,overflow:overflow||toolbar.scrollWidth>toolbar.clientWidth+1,tallest:Math.max(...rows.values()),cover:[cover.width,cover.height],gridWidth:rect.width}
    })()`)
    assert.equal(result.cols,expectedColumns,JSON.stringify({width,...result}))
    assert.equal(result.overflow,false,JSON.stringify({width,...result}))
    assert.ok(result.tallest<(width<400?380:340),JSON.stringify({width,...result}))
    assert.ok(Math.abs(result.cover[0]/result.cover[1]-16/9)<.05,'Invalid cover aspect ratio')
    checks.find(check=>check.width===width).projects=result
    if(screenshot)await screenshot('projects-'+width)
  }

  // Polling runs without reopening the project; simulate a visible renderer in the hidden test window.
  await evaluate('Object.defineProperty(document,"visibilityState",{configurable:true,value:"visible"});window.catalogActivityState={p0:{lipsync:{running:0,queued:1}},p6:{videos:{running:1,queued:0}},p1:{videos:{running:1,queued:0}}};true')
  await waitFor(badge('Born Is The King','videos','running'))
  assert.ok(await evaluate(badge('O Céu Não Atrasou','lipsync','queued')))
  assert.equal(await evaluate(badge('Fill This Place','images','running')),false)
  assert.equal(await evaluate('document.querySelectorAll(".project-catalog-activity-badge").length'),2)

  await resize(1280,900)
  const publishedSelector = '.project-catalog-card a[aria-label="Abrir projeto O Milagre de Dezembro"]'
  assert.ok(await evaluate(`document.querySelector(${JSON.stringify(publishedSelector)}).textContent.includes("Publicado")`))
  assert.ok(await evaluate('Boolean(document.querySelector(".project-catalog-cover img[src*=svg]"))'))
  await click(publishedSelector)
  await waitFor('document.querySelector("[data-testid=detail]")?.textContent==="p8"')
  await click('[data-testid=detail-back]')
  await countCards(6)
  assert.equal(await evaluate('document.querySelector(".catalog-singer-title h1").textContent'),'Maggie Holloway')
  // Remover pelo card: só depois da confirmação, e a publicação sai junto quando existe.
  const removeButton = name => 'button[aria-label="Excluir projeto '+name+'"]'
  await click(removeButton('Próximo lançamento'))
  await waitFor('document.querySelector("[role=dialog],[role=alertdialog]")?.textContent.includes("Próximo lançamento")')
  assert.ok(await evaluate('document.querySelector("[role=dialog],[role=alertdialog]").textContent.includes("25/12/2026")'))
  assert.ok(await evaluate('document.querySelector("[role=dialog],[role=alertdialog]").textContent.includes("Montagem do lançamento")'))
  await clickText('Cancelar')
  await waitFor('!document.querySelector("[role=dialog],[role=alertdialog]")')
  assert.equal(await evaluate('window.testRemoved.length'),0)
  await countCards(6)
  await evaluate('window.removeError="Este projeto está gerando vídeos agora.";true')
  await click(removeButton('Próximo lançamento'))
  await clickText('Excluir projeto e publicação')
  await waitFor('document.body.textContent.includes("Este projeto está gerando vídeos agora.")')
  await countCards(6)
  await evaluate('window.removeError="";true')
  await click(removeButton('Próximo lançamento'))
  await clickText('Excluir projeto e publicação')
  await countCards(5)
  assert.equal(await evaluate('document.querySelectorAll(\'[aria-labelledby="agendados"]\').length'),0)
  await click(removeButton('Fill This Place'))
  await clickText('Excluir projeto')
  await countCards(4)
  assert.deepEqual(await evaluate('window.testRemoved'),[{id:'p10',alsoRemovePublication:true},{id:'p2',alsoRemovePublication:false}])
  await backToArtists()
  await selectArtist('channel:daniel')
  await countCards(7)
  await waitFor(badge('O Medo Não Mora Aqui','videos','running'))
  assert.equal(await evaluate('document.querySelectorAll(".project-catalog-activity-badge").length'),1)
  assert.ok(await evaluate(`document.querySelector('[aria-labelledby="prontos"] .project-catalog-release-text')?.textContent?.includes('Falta título, thumb e agendar')`))
  assert.ok(await evaluate(`Boolean(document.querySelector('[aria-labelledby="prontos"] a.project-catalog-publication-link[href*="aba=publication"]'))`))
  const markPubBtn = 'button[aria-label="Marcar O Deus de Milagres como publicado"]'
  assert.ok(await evaluate(`Boolean(document.querySelector(${JSON.stringify(markPubBtn)}))`))
  if(screenshot){
    await evaluate(`document.querySelector('[aria-labelledby="prontos"]').scrollIntoView({block:'end'}); true`)
    await sleep(80)
    await screenshot('daniel-prontos-1280')
  }
  await click(markPubBtn)
  await waitFor('document.querySelector("[role=dialog],[role=alertdialog]")?.textContent.includes("O Deus de Milagres")')
  await clickText('Marcar como publicado')
  await waitFor(`!document.querySelector(${JSON.stringify(markPubBtn)})`)
  assert.equal(await evaluate(`document.querySelector('[aria-labelledby="prontos"] .project-catalog-release')`), null)
  assert.ok(await evaluate(`document.querySelector('[aria-labelledby="prontos"] .project-catalog-meta').textContent.includes('Publicado')`))
  assert.equal(await evaluate('window.testPublished.length'), 1)
  assert.equal(await evaluate('window.testPublished[0].status'), 'publicado')
  await evaluate('document.querySelectorAll(".project-catalog-cover img").forEach(img=>img.loading="eager"); true')
  await waitFor('Boolean(document.querySelector(".project-catalog-cover .lucide-image-off"))')
  assert.ok(await evaluate('Array.from(document.querySelectorAll(".project-catalog-card h3")).some(h=>h.textContent==="Publicação antiga")'))
  await backToArtists()
  await selectArtist('unassigned')
  await countCards(1)
  assert.equal(await evaluate('document.querySelector(".project-catalog-card h3").textContent'),'Projeto sem cantor')
  await backToArtists()
  await selectArtist('channel:old')
  await countCards(1)
  assert.equal(await evaluate('document.querySelector(".project-catalog-card h3").textContent'),'Projeto de canal removido')
  assert.equal(await evaluate('Array.from(document.querySelectorAll(".artist-catalog-workspace button")).some(b=>b.textContent.includes("Novo projeto"))'),false)
  await backToArtists()
  await selectArtist('channel:long')
  await waitFor('document.querySelector(".artist-catalog-workspace").textContent.includes("Nenhum projeto ainda")')
  await clickText('Novo projeto')
  await waitFor('document.querySelector("[data-testid=detail]")?.textContent==="new-project"')
  assert.equal(await evaluate('window.testCreated[0]?.channelId'),'long')
  await click('[data-testid=detail-back]')
  await countCards(1)
  assert.equal(await evaluate('document.querySelector(".project-catalog-card h3").textContent'),'Primeira música')
  return {ok:true,widths:checks,actions:['artist gallery only','portrait fallback','empty artist visible','artist search','isolated artist projects','project search','scheduled list','remove from card','publication cover','project navigation','back restores singer','legacy publication','unassigned project','orphan project','prefilled creation','project reference covers','selected artist cover requests','automatic thumbnail promotion','activity by project and generation type','simultaneous activity and publication','automatic queue refresh and removal','activity isolated by singer','mark published from card']}
}

async function main() {
  let close
  try {
    const file = buildFixture(root, tmp)
    const { app, BrowserWindow } = require('electron')
    app.setPath('userData', path.join(tmp, 'profile'))
    app.commandLine.appendSwitch('disable-gpu')
    await app.whenReady()
    const win = new BrowserWindow({ width: 1680, height: 900, useContentSize: true, show: false, webPreferences: { sandbox: true, backgroundThrottling: false } })
    close = () => win.destroy()
    await win.loadFile(file)
    const adapter = {
      evaluate: source => win.webContents.executeJavaScript(source),
      resize: async (width, height) => {
        // Device metrics keep test widths stable even on a small CI display.
        if (!win.webContents.debugger.isAttached()) win.webContents.debugger.attach('1.3')
        await win.webContents.debugger.sendCommand('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
      },
      screenshot: process.env.ATLAS_CARDS_SCREENSHOTS ? async width => {
        const shot = await win.webContents.capturePage()
        fs.writeFileSync(path.join(process.env.ATLAS_CARDS_SCREENSHOTS, `cards-${width}.png`), shot.toPNG())
      } : undefined
    }
    const report = await verify(adapter)
    console.log('[project-cards-report]', JSON.stringify(report))
    if (process.env.ATLAS_PROJECT_CARDS_REPORT) fs.writeFileSync(process.env.ATLAS_PROJECT_CARDS_REPORT, JSON.stringify(report))
  } catch (error) {
    process.exitCode = 1
    console.error(error)
    if (process.env.ATLAS_PROJECT_CARDS_REPORT) fs.writeFileSync(process.env.ATLAS_PROJECT_CARDS_REPORT, JSON.stringify({ok:false,error:String(error)}))
  } finally {
    await close?.()
    // Chromium may still be closing profile files at this point, particularly on Windows.
    try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }) }
    catch (error) { console.warn('Temporary profile cleanup deferred:', error.message) }
    require('electron').app.exit(process.exitCode || 0)
  }
}
void main()
