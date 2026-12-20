// Run only through graph3d-smoke.mjs; never load the real Atlas profile.
const { app, BrowserWindow } = require('electron')
const path = require('node:path')
const assert = require('node:assert/strict')
const fixture = process.argv.at(-1)
app.setPath('userData', path.join(fixture, 'profile'))
app.commandLine.appendSwitch('use-angle', 'swiftshader')
app.commandLine.appendSwitch('enable-unsafe-swiftshader')
app.whenReady().then(async () => {
  const win = new BrowserWindow({
    show: true, width: 1100, height: 900,
    webPreferences: { contextIsolation: true, nodeIntegration: false, backgroundThrottling: false, offscreen: process.env.ATLAS_SMOKE_HEADLESS === '1' },
  })
  win.webContents.session.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (_details, cb) => cb({ cancel: true }))
  win.webContents.on('render-process-gone', (_event, details) => { console.error(details); app.exit(1) })
  const exec = code => win.webContents.executeJavaScript(code)
  const wait = async code => {
    for (let i = 0; i < 100; i++) {
      if (await exec(code)) return
      await new Promise(resolve => setTimeout(resolve, 150))
    }
    throw new Error('Timed out: ' + code)
  }
  const click = label => exec(`document.querySelector('button[aria-label='+JSON.stringify(${JSON.stringify(label)})+']').click()`)
  await win.loadFile(path.join(fixture, 'index.html'))
  await wait("document.querySelector('[role=img] canvas') && !document.querySelector('.neural-brain-placeholder')")
  await wait("document.body.textContent.includes('0 memórias')")
  assert.equal(await exec('window.graphQueries'), 1)
  assert(await exec("!!document.querySelector('[role=img] canvas').getContext('webgl2')"))
  await exec("window.smokeErrors=[];window.addEventListener('error',e=>window.smokeErrors.push(String(e.error)));window.fixtureEmpty=false")
  await click('Atualizar memória')
  await wait("document.body.textContent.includes('36 memórias')")
  await exec("document.querySelector('.neural-count-button').click()")
  await wait("document.body.textContent.includes('Nó selecionado')")
  await exec("const select=[...document.querySelectorAll('select')].at(-1);select.value='memory:4';select.dispatchEvent(new Event('change',{bubbles:true}))")
  await wait("document.body.textContent.includes('Descrição local 4')")
  await click('Centralizar cérebro')
  await exec("document.querySelector('#root').style.width='390px'")
  await wait("document.querySelector('[role=img] canvas').getBoundingClientRect().width<=390")
  await exec("document.querySelector('[role=img] canvas').getContext('webgl2').getExtension('WEBGL_lose_context').loseContext()")
  await wait("document.body.textContent.includes('Visualização 3D indisponível neste dispositivo')")
  assert(await exec("document.body.textContent.includes('Descrição local 4')"))
  assert.equal(await exec('window.graphQueries'), 2)
  assert.deepEqual(await exec('window.smokeErrors'), [])
  console.log('PASS: anatomia WebGL, empty/learned graph, selection, reset, resize, context-loss fallback, two graph queries')
  app.exit(0)
}).catch(error => { console.error(error); app.exit(1) })
