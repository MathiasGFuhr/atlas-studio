/**
 * Verifica no Electron do projeto (Chromium 138) se o vídeo da abertura decodifica imagem (H.264) e som (AAC)
 * com reprodução automática COM som, como o app faz. Não abre o app nem toca em perfis.
 *
 *   electron scripts/cinematic/preview/electron-media-check.cjs <arquivo.mp4>
 */
const { app, BrowserWindow } = require('electron')
const path = require('node:path')
const fs = require('node:fs')
const os = require('node:os')
const { pathToFileURL } = require('node:url')

app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-media-check-')))
app.whenReady().then(async () => {
  const file = path.resolve(process.argv[process.argv.length - 1])
  const win = new BrowserWindow({ show: false, width: 1280, height: 720, webPreferences: { contextIsolation: true } })
  const html = `<!doctype html><video id=v src="${pathToFileURL(file).href}" playsinline preload=auto></video>`
  const tmp = path.join(app.getPath('userData'), 'check.html')
  fs.writeFileSync(tmp, html)
  await win.loadFile(tmp)
  const result = await win.webContents.executeJavaScript(`(async () => {
    const v = document.getElementById('v')
    let autoplayWithSound = true
    try { await v.play() } catch (e) { autoplayWithSound = String(e && e.name) }
    await new Promise(r => setTimeout(r, 3000))
    return {
      autoplayWithSound, muted: v.muted, currentTime: +v.currentTime.toFixed(2), readyState: v.readyState,
      videoWidth: v.videoWidth, videoHeight: v.videoHeight, duration: +v.duration.toFixed(2),
      decodedVideoFrames: v.getVideoPlaybackQuality().totalVideoFrames,
      droppedFrames: v.getVideoPlaybackQuality().droppedVideoFrames,
      audioBytes: v.webkitAudioDecodedByteCount, error: v.error && v.error.code,
    }
  })()`)
  console.log(JSON.stringify(result))
  app.exit(0)
})
