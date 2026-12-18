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
    for (let i = 0; i < 80; i++) {
      if (await evaluate(expression)) return
      await sleep(50)
    }
    throw new Error('Condition not met: ' + expression)
  }
  const click = selector => evaluate(`document.querySelector(${JSON.stringify(selector)}).click(); true`)
  const countCards = count => waitFor(`document.querySelectorAll(".project-catalog-card").length === ${count}`)
  await waitFor('document.querySelectorAll(".project-channel-section").length === 4')
  await countCards(0)
  await evaluate('document.fonts.ready.then(() => true)')
  const groupOrder = await evaluate('Array.from(document.querySelectorAll(".project-channel-section")).map(el => el.dataset.channelKey)')
  assert.deepEqual(groupOrder, ['channel:old', 'channel:daniel', 'channel:maggie', 'unassigned'])
  if (screenshot) {
    await resize(1280, 900)
    await sleep(400)
    await screenshot('group-overview')
  }
  await click('[data-channel-key="channel:daniel"] button[aria-expanded=false]')
  await countCards(7)
  if (screenshot) { await sleep(200); await screenshot('single-channel') }
  assert.equal(await evaluate('document.querySelector("[data-channel-key=unassigned] .project-catalog-card") === null'), true)
  await click('[data-channel-key="channel:daniel"] button[aria-expanded=true]')
  await countCards(0)
  await evaluate('Array.from(document.querySelectorAll("button")).find(b => b.textContent.includes("Expandir todos")).click(); true')
  await countCards(15)
  assert.equal(await evaluate('document.querySelector("[data-channel-key=unassigned] .project-catalog-card h3").textContent'), 'Projeto sem cantor')
  assert.equal(await evaluate(`document.querySelectorAll('[data-channel-key="channel:daniel"] .project-catalog-card').length`), 7)
  for (const [width, expectedColumns] of [[1680, 4], [1280, 3], [850, 2], [560, 1], [320, 1]]) {
    await resize(width, 900)
    await sleep(150)
    const result = await evaluate(`(() => {
      const grids = [...document.querySelectorAll('.project-catalog-grid')]
      const grid = grids[0]
      const rect = grid.getBoundingClientRect()
      const rows = new Map()
      let overflow = false
      for (const card of grids.flatMap(g => [...g.children])) {
        const bounds = card.getBoundingClientRect()
        const row = Math.round(bounds.top)
        const height = Math.round(bounds.height)
        if (rows.has(row) && Math.abs(rows.get(row) - height) > 1) overflow = true
        rows.set(row, height)
        for (const element of [card, ...card.querySelectorAll('a,h3,button,.project-catalog-meta,.project-catalog-footer')]) {
          const box = element.getBoundingClientRect()
          if (box.left < rect.left - 1 || box.right > rect.right + 1) overflow = true
        }
        if (card.scrollWidth > card.clientWidth + 1) overflow = true
      }
      const trash = document.querySelector('.project-catalog-delete svg').getBoundingClientRect()
      if (trash.width < 14 || trash.height < 14) overflow = true
      const toolbar = document.querySelector('.project-catalog-toolbar')
      for (const heading of document.querySelectorAll('.project-channel-heading')) {
        if (heading.scrollWidth > heading.clientWidth + 1) overflow = true
      }
      const cover = document.querySelector('.project-catalog-cover').getBoundingClientRect()
      return {
        cols: getComputedStyle(grid).gridTemplateColumns.split(' ').length,
        overflow: overflow || toolbar.scrollWidth > toolbar.clientWidth + 1,
        tallest: Math.max(...rows.values()), cover: [cover.width, cover.height],
        gridWidth: rect.width
      }
    })()`)
    assert.equal(result.cols, expectedColumns, JSON.stringify({ width, ...result }))
    assert.equal(result.overflow, false, 'Overflow or inconsistent row heights: ' + JSON.stringify({ width, ...result }))
    assert.ok(result.tallest < 285, 'Card is too tall: ' + JSON.stringify({ width, ...result }))
    assert.ok(Math.abs(result.cover[0] / result.cover[1] - 16 / 9) < 0.05, 'Invalid cover aspect ratio')
    checks.push({ width, ...result })
    if (screenshot && (width === 1680 || width === 850 || width === 320)) {
      await evaluate('document.querySelectorAll(".project-catalog-cover img").forEach(img => img.loading = "eager"); true')
      await waitFor('Array.from(document.querySelectorAll(".project-catalog-cover img")).every(img => img.complete)')
      await screenshot(width)
    }
  }

  await resize(1280, 900)
  const selectChannel = value => evaluate(`(() => { const el=document.querySelector('[aria-label="Filtrar por cantor"]'); el.value=${JSON.stringify(value)}; el.dispatchEvent(new Event('change',{bubbles:true})); return true })()`)
  await selectChannel('daniel')
  await countCards(7)
  assert.equal(await evaluate('document.querySelectorAll(".project-channel-section").length'), 1)
  await selectChannel('__none')
  await countCards(1)
  assert.equal(await evaluate('document.querySelector(".project-catalog-card h3").textContent'), 'Projeto sem cantor')
  await selectChannel('')
  await countCards(15)
  const search = value => evaluate(`(() => { const el=document.querySelector('[aria-label="Buscar projetos"]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el,${JSON.stringify(value)}); el.dispatchEvent(new Event('input',{bubbles:true})); return true })()`)
  await search('Faithful God')
  await waitFor('document.querySelectorAll(".project-channel-section").length === 1 && document.querySelector(".project-catalog-card h3")?.textContent === "Faithful God"')
  await search('')
  await countCards(15)
  await click('button[aria-label="Editar projeto O Céu Não Atrasou"]')
  await waitFor('Boolean(document.querySelector("[role=dialog]"))')
  assert.equal(await evaluate('document.querySelector("[role=dialog] input").value'), 'O Céu Não Atrasou')
  await click('[role=dialog] button[aria-label=Fechar]')
  await click('button[aria-label="Excluir projeto O Milagre de Dezembro"]')
  await waitFor('Boolean(document.querySelector("[role=dialog]"))')
  assert.ok(await evaluate('document.querySelector("[role=dialog]").textContent.includes("Os arquivos físicos não serão apagados")'))
  await click('[role=dialog] button[aria-label=Fechar]')
  const publishedSelector = '.project-catalog-card a[aria-label="Abrir projeto O Milagre de Dezembro"]'
  assert.equal(await evaluate(`document.querySelector(${JSON.stringify(publishedSelector)}).textContent.includes("Publicado")`), true)
  assert.equal(await evaluate('Boolean(document.querySelector(".project-catalog-cover img[src*=svg]"))'), true)
  assert.equal(await evaluate('Boolean(document.querySelector(".project-catalog-cover .lucide-image-off"))'), true)
  await click('[role=group][aria-label="Filtrar projetos por status ou tipo"] button:last-child')
  await waitFor('document.querySelectorAll(".project-catalog-card").length === 1')
  assert.ok(await evaluate(`Boolean(document.querySelector(${JSON.stringify(publishedSelector)}))`))
  await click(publishedSelector)
  await waitFor('document.querySelector("[data-testid=detail]")?.textContent === "p8"')
  return { ok: true, widths: checks, actions: ['group default', 'group toggle', 'expand all', 'channel filter', 'unassigned filter', 'search', 'edit', 'delete confirmation', 'publication cover', 'broken cover fallback', 'published filter', 'navigation'] }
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
