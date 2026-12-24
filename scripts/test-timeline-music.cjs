/**
 * Batidas na timeline do Editor com layout e mouse reais do Chromium.
 * Rode depois de npm run build: npx electron scripts/test-timeline-music.cjs [captura.png]
 * Não abre banco, IPC nem projetos do Atlas.
 */
const { app, BrowserWindow } = require('electron')
const { buildSync } = require('esbuild')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { pathToFileURL } = require('node:url')

const root = path.resolve(__dirname, '..')
const shot = process.argv.slice(2).find((arg) => arg.endsWith('.png'))
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-timeline-music-'))
app.setPath('userData', path.join(tmp, 'profile'))
app.commandLine.appendSwitch('disable-gpu')

const fixture = `
import React, { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Timeline } from './src/renderer/components/editor/Timeline'
import { createPlaybackStore } from './src/renderer/lib/editor/playbackStore'
import { createEmptyTimeline, insertAssetClip, clipEnd } from './src/shared/editor/timelineOps'
const store = createPlaybackStore(); store.setDuration(60)
const song = { id: 'song', kind: 'audio', name: 'musica.wav', duration: 60 }
const video = { id: 'video', kind: 'video', name: 'cena.mp4', duration: 60, origin: 'file' }
const lip = { ...video, id: 'lip', name: 'lipsync.mp4', origin: 'lipsync' }
const make = (asset) => {
  let t = insertAssetClip(createEmptyTimeline(), song).timeline
  t = insertAssetClip(t, asset).timeline
  return { ...t, clips: t.clips.map((c) => c.assetId === 'song' ? c : { ...c, start: 0.7, inPoint: 2, outPoint: 7.3 }) }
}
const beats = Array.from({ length: 100 }, (_, i) => Math.round((0.2 + i * 0.6) * 1000) / 1000)
const source = { assetId: 'song', bpm: 100, beats, downbeats: beats.filter((_, i) => i % 4 === 0),
  sections: [{ start: 0, end: 5, label: 'INTRO' }, { start: 5, end: 14.6, label: 'VERSO 1' }, { start: 14.6, end: 40, label: 'REFRÃO' }] }
const noop = () => {}
function Fixture() {
  const [timeline, setTimeline] = useState(() => make(video))
  const [zoom, setZoom] = useState(40)
  const [snapping, setSnapping] = useState(true)
  const [music, setMusic] = useState({ source, status: 'ready' })
  const clip = timeline.clips.find((c) => c.assetId !== 'song')
  window.fixture = { store, setZoom, setSnapping, zoom, clip: { id: clip.id, start: clip.start, end: clipEnd(clip) },
    reset: (isLip) => setTimeline(make(isLip ? lip : video)),
    setStatus: (status) => setMusic(status === null ? null : { source: status === 'ready' ? source : null, status }) }
  return <Timeline timeline={timeline} assets={new Map([['song', song], ['video', video], ['lip', lip]])} store={store} zoom={zoom} onZoomChange={setZoom}
    selectedIds={[]} onSelect={noop} snapping={snapping} onCommit={setTimeline} onDropAsset={noop} onDropFiles={noop} music={music} />
}
createRoot(document.getElementById('root')).render(<Fixture />)
`
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
let win
let failed = false

async function verify() {
  const styles = fs.readdirSync(path.join(root, 'dist', 'assets')).filter((file) => file.endsWith('.css'))
    .map((file) => `<link rel="stylesheet" href="${pathToFileURL(path.join(root, 'dist', 'assets', file)).href}">`).join('\n')
  assert.ok(styles, 'Rode npm run build primeiro.')
  buildSync({
    absWorkingDir: root, stdin: { contents: fixture, resolveDir: root, loader: 'tsx' }, bundle: true, platform: 'browser', format: 'iife', jsx: 'automatic',
    alias: { '@': path.join(root, 'src', 'renderer'), '@shared': path.join(root, 'src', 'shared'), '@mocks': path.join(root, 'mocks') },
    define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{}' }, outfile: path.join(tmp, 'fixture.js'),
  })
  fs.writeFileSync(path.join(tmp, 'index.html'), `<!doctype html><html><head><meta charset="utf-8">${styles}<style>html,body,#root{height:100%;width:100%;overflow:hidden;margin:0}</style></head><body><div id="root"></div><script src="fixture.js"></script></body></html>`)
  win = new BrowserWindow({ width: 1200, height: 360, useContentSize: true, show: false, webPreferences: { contextIsolation: true, sandbox: true, backgroundThrottling: false } })
  await win.loadFile(path.join(tmp, 'index.html'))
  const wc = win.webContents
  wc.debugger.attach('1.3')
  const js = (source) => wc.executeJavaScript(source)
  const clip = () => js('window.fixture.clip')
  const rect = (selector) => js(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return{x:r.left,y:r.top,w:r.width,h:r.height}})()`)
  const mouse = (type, x, y, buttons) => wc.debugger.sendCommand('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons, clickCount: 1 })
  const drag = async (x, y, dx) => {
    await mouse('mousePressed', x, y, 1)
    await mouse('mouseMoved', x + dx / 2, y, 1)
    await mouse('mouseMoved', x + dx, y, 1)
    await sleep(60)
    if (shot && !fs.existsSync(shot)) fs.writeFileSync(shot, (await wc.capturePage()).toPNG())
    await mouse('mouseReleased', x + dx, y, 0)
    await sleep(80)
  }
  const near = (value, expected, label) => assert.ok(Math.abs(value - expected) < 0.004, `${label}: ${value}, esperado ${expected}`)
  const reset = async (isLip = false) => { await js(`window.fixture.reset(${isLip})`); await sleep(80) }
  const clipBox = async () => rect(`[data-clip-id="${(await clip()).id}"]`)
  await sleep(300)
  if (shot) fs.rmSync(shot, { force: true })

  assert.match(await js('document.querySelector("[data-testid=timeline-music-lane]").innerText'), /100 BPM[\s\S]*Verso 1/i)

  // Fim em 6,0 s + 30 px (0,75 s) = 6,75 s, a 2 px da batida de 6,8 s.
  let box = await clipBox()
  await drag(Math.round(box.x + box.w - 3), Math.round(box.y + box.h / 2), 30)
  near((await clip()).end, 6.8, 'aparar o fim gruda na batida')

  await reset()
  box = await clipBox()
  await drag(Math.round(box.x + box.w - 3), Math.round(box.y + box.h / 2), 20)
  near((await clip()).end, 6.5, 'entre duas batidas o ajuste é livre')

  await reset()
  box = await clipBox()
  await drag(Math.round(box.x + 3), Math.round(box.y + box.h / 2), 25)
  near((await clip()).start, 1.4, 'aparar o início gruda na batida')

  await reset()
  await js('window.fixture.setSnapping(false)')
  await sleep(60)
  box = await clipBox()
  await drag(Math.round(box.x + box.w - 3), Math.round(box.y + box.h / 2), 30)
  near((await clip()).end, 6.75, 'com o Encaixe desligado nada gruda')
  await js('window.fixture.setSnapping(true)')

  // Início 0,7 + 29 px = 1,425 s: vídeo comum vai a 1,4; LipSync fica onde foi solto.
  for (const [isLip, expected] of [[false, 1.4], [true, 1.425]]) {
    await reset(isLip)
    box = await clipBox()
    await drag(Math.round(box.x + box.w / 2), Math.round(box.y + box.h / 2), 29)
    near((await clip()).start, expected, isLip ? 'mover LipSync não é puxado pela batida' : 'mover vídeo gruda na batida')
  }

  const lane = await rect('[data-testid=timeline-music-lane]')
  await mouse('mousePressed', Math.round(lane.x + 192 + 5.1 * 40), Math.round(lane.y + 15), 1)
  await mouse('mouseReleased', Math.round(lane.x + 192 + 5.1 * 40), Math.round(lane.y + 15), 0)
  near(await js('window.fixture.store.getTime()'), 5, 'clicar na faixa leva o cursor à batida')

  await js('window.fixture.setStatus("no-beat")'); await sleep(60)
  assert.match(await js('document.querySelector("[data-testid=timeline-music-lane]").innerText'), /Sem batida clara/)
  await js('window.fixture.setStatus("no-music")'); await sleep(60)
  assert.equal(await js('document.querySelector("[data-testid=timeline-music-lane]")'), null)
  console.log('[timeline-music] 9 verificações aprovadas')
}

app.whenReady().then(verify).catch((error) => { failed = true; console.error('[timeline-music]', error) }).finally(() => {
  try { if (win && !win.isDestroyed()) win.destroy() } catch {}
  try { fs.rmSync(tmp, { recursive: true, force: true }) } catch {}
  app.exit(failed ? 1 : 0)
})
