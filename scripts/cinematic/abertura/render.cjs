/**
 * Renderiza a abertura "Mergulho" (filme.js) quadro a quadro, na GPU local, e entrega os quadros ao ffmpeg.
 *
 * Uso: electron render.cjs --media <pasta de preparar.py> --out <mp4|pasta> [--stills 0.5,2.6,4.2] [--w 1920 --h 1080 --fps 60 --sub 40]
 *      [--from 0 --to 13] [--audio trilha.wav] [--crf 21]
 */
const { app, BrowserWindow, ipcMain } = require('electron')
const path = require('node:path')

const args = process.argv.slice(2)
const opt = (n, d) => (args.includes(`--${n}`) ? args[args.indexOf(`--${n}`) + 1] : d)
const cfg = {
  media: path.resolve(opt('media')), out: path.resolve(opt('out')), stills: opt('stills') ? opt('stills').split(',').map(Number) : null,
  w: Number(opt('w', 1920)), h: Number(opt('h', 1080)), fps: Number(opt('fps', 60)), sub: Number(opt('sub', 40)),
  from: Number(opt('from', 0)), to: Number(opt('to', 13)), audio: opt('audio') ? path.resolve(opt('audio')) : null, crf: opt('crf', '21'),
  ffmpeg: path.resolve(__dirname, '../../../node_modules/ffmpeg-static/ffmpeg.exe'),
}
app.commandLine.appendSwitch('disable-gpu-watchdog')
app.commandLine.appendSwitch('disable-background-timer-throttling')
app.commandLine.appendSwitch('disable-renderer-backgrounding')
// Perfil próprio: nunca encosta nos dados do Atlas.
app.setPath('userData', path.join(app.getPath('temp'), 'atlas-abertura-render'))
app.whenReady().then(async () => {
  // Página local do próprio repositório, sem conteúdo remoto: pode ler os quadros e falar com o ffmpeg direto.
  const win = new BrowserWindow({ show: false, width: 400, height: 300, webPreferences: { nodeIntegration: true, contextIsolation: false, sandbox: false, webSecurity: false, backgroundThrottling: false } })
  ipcMain.handle('cfg', () => cfg)
  ipcMain.on('log', (_e, m) => console.log(m))
  ipcMain.on('done', (_e, code) => app.exit(code))
  win.webContents.on('render-process-gone', (_e, d) => {
    console.error('render caiu', d.reason)
    app.exit(2)
  })
  await win.loadFile(path.join(__dirname, 'pagina.html'))
})
