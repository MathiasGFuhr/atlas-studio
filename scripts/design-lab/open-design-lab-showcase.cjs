/**
 * Atlas Studio — Design Lab Interactive Showcase Window (100% isolado e offline)
 * Abre uma janela Electron interativa (1440x900) apontando exclusivamente para
 * o servidor local da vitrine de fixtures (sem tocar banco do piloto, sem rede externa).
 */
const { app, BrowserWindow, session } = require('electron')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const args = process.argv.slice(2)
const argVal = (flag, fallback) => {
  const idx = args.indexOf(flag)
  return idx >= 0 && args[idx + 1] ? args[idx + 1] : fallback
}

const BASE = argVal('--base', 'http://127.0.0.1:5196/')
const HASH = argVal('--hash', '#/')
const ICON_PATH = path.resolve(__dirname, '../../build/icon.ico')

const showcaseUserData = path.join('D:\\Projetos\\AtlasStudio-Design-Data', 'showcase-profile')
try {
  fs.mkdirSync(showcaseUserData, { recursive: true })
  app.setPath('userData', showcaseUserData)
} catch {
  app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-design-lab-showcase-')))
}

const ALLOWED = [
  /^http:\/\/127\.0\.0\.1:\d+\//,
  /^ws:\/\/127\.0\.0\.1:\d+\//,
  /^(data|blob|devtools|chrome-extension):/,
]

app.whenReady().then(async () => {
  const guard = (ses) =>
    ses.webRequest.onBeforeRequest((details, cb) =>
      cb({ cancel: !ALLOWED.some((re) => re.test(details.url)) }),
    )
  guard(session.defaultSession)
  app.on('session-created', guard)

  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1120,
    minHeight: 700,
    title: 'ATLAS STUDIO — DESIGN LAB (Vitrine Isolada)',
    backgroundColor: '#262626',
    icon: fs.existsSync(ICON_PATH) ? ICON_PATH : undefined,
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      sandbox: true,
      partition: 'persist:design-lab-showcase',
    },
  })

  await win.loadURL(`${BASE}${HASH}`)
  win.focus()
})

app.on('window-all-closed', () => {
  app.quit()
})
