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
  const click = label => exec(`[...document.querySelectorAll('button')].find(b=>b.textContent===${JSON.stringify(label)}).click()`)
  await win.loadFile(path.join(fixture, 'index.html'))
  await wait("document.querySelector('button[aria-pressed=true]')?.textContent==='2D'")
  assert.equal(await exec('window.graphQueries'), 1)
  await exec("window.smokeErrors=[];window.addEventListener('error',e=>window.smokeErrors.push(String(e.error)))")
  await click('3D')
  await wait("document.querySelector('[role=img] canvas')")
  assert(await exec("!!document.querySelector('[role=img] canvas').getContext('webgl2')"))
  await exec("const select=[...document.querySelectorAll('select')].at(-1);select.value='memory:4';select.dispatchEvent(new Event('change',{bubbles:true}))")
  await wait("document.body.textContent.includes('Descrição local 4')")
  await click('Focar seleção')
  await click('Centralizar')
  await exec("document.querySelector('#root').style.width='390px'")
  await wait("document.querySelector('[role=img] canvas').getBoundingClientRect().width<=390")
  await click('2D')
  await wait("document.querySelector('button[aria-pressed=true]')?.textContent==='2D'")
  assert.equal(await exec("[...document.querySelectorAll('select')].at(-1).value"), 'memory:4')
  await click('3D')
  await wait("document.querySelector('[role=img] canvas')")
  await exec("document.querySelector('[role=img] canvas').getContext('webgl2').getExtension('WEBGL_lose_context').loseContext()")
  await wait("document.body.textContent.includes('3D indisponível neste dispositivo.')")
  assert.equal(await exec("[...document.querySelectorAll('select')].at(-1).value"), 'memory:4')
  assert.equal(await exec('window.graphQueries'), 1)
  assert.deepEqual(await exec('window.smokeErrors'), [])
  console.log('PASS: WebGL, 2D/3D switch, selection, camera controls, resize, context-loss fallback, one graph query')
  app.exit(0)
}).catch(error => { console.error(error); app.exit(1) })
