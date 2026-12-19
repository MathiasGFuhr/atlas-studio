/**
 * Regression test with Chromium's real layout, wheel input and native scrollbars.
 * Run after npm run build: npx electron scripts/test-timeline-scroll.cjs
 * No Atlas DB, IPC, Flow account or production files are loaded.
 */
const { app, BrowserWindow } = require('electron')
const { buildSync } = require('esbuild')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { pathToFileURL } = require('node:url')

const root = path.resolve(__dirname, '..')
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-timeline-scroll-'))
app.setPath('userData', path.join(tmp, 'profile'))
app.commandLine.appendSwitch('disable-gpu')

const fixture = [
  "import React, { useState } from 'react'",
  "import { createRoot } from 'react-dom/client'",
  "import { Timeline } from './src/renderer/components/editor/Timeline'",
  "import { createPlaybackStore } from './src/renderer/lib/editor/playbackStore'",
  "import { createEmptyTimeline, addTrack, insertAssetClip } from './src/shared/editor/timelineOps'",
  "const store = createPlaybackStore(); store.setDuration(300)",
  "let timeline = createEmptyTimeline()",
  "for(let i=0;i<10;i++) timeline=addTrack(timeline,'video').timeline",
  "timeline=insertAssetClip(timeline,{id:'long-video',kind:'video',duration:300}).timeline",
  "const fewTracks=insertAssetClip(createEmptyTimeline(),{id:'long-video',kind:'video',duration:300}).timeline",
  "const assets=new Map()",
  "const noop=()=>{}",
  "function Fixture(){ const [zoom,setZoom]=useState(20); const [few,setFew]=useState(false); window.fixture={store,setZoom,zoom,setFew}; return <Timeline timeline={few?fewTracks:timeline} assets={assets} store={store} zoom={zoom} onZoomChange={setZoom} selectedIds={[]} onSelect={noop} snapping={false} onCommit={noop} onDropAsset={noop} onDropFiles={noop}/> }",
  "createRoot(document.getElementById('root')).render(<Fixture/>)",
].join('\n')

const sleep = ms => new Promise(r => setTimeout(r, ms))
let win
let failed = false
async function verify() {
  const styles = fs.readdirSync(path.join(root, 'dist', 'assets'))
    .filter(file => file.endsWith('.css'))
    .map(file => '<link rel="stylesheet" href="' + pathToFileURL(path.join(root, 'dist', 'assets', file)).href + '">')
    .join('\n')
  assert.ok(styles, 'Production stylesheet not found; run npm run build first.')
  buildSync({
    absWorkingDir: root, stdin: { contents: fixture, resolveDir: root, loader: 'tsx' },
    bundle: true, platform: 'browser', format: 'iife', jsx: 'automatic',
    alias: { '@': path.join(root, 'src', 'renderer'), '@shared': path.join(root, 'src', 'shared'), '@mocks': path.join(root, 'mocks') },
    define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{}' },
    outfile: path.join(tmp, 'fixture.js'),
  })
  fs.writeFileSync(path.join(tmp, 'index.html'), '<!doctype html><html><head><meta charset="utf-8">' + styles +
    '<style>html,body,#root{height:100%;width:100%;overflow:hidden;margin:0}</style></head><body><div id="root"></div><script src="fixture.js"></script></body></html>')
  win = new BrowserWindow({
    width: 960, height: 520, useContentSize: true, show: false,
    webPreferences: { contextIsolation: true, sandbox: true, backgroundThrottling: false },
  })
  await win.loadFile(path.join(tmp, 'index.html'))
  const wc = win.webContents
  wc.debugger.attach('1.3')
  const js = source => wc.executeJavaScript(source)
  const evaluate = async () => js('(() => {const n=document.querySelector("[data-testid=timeline-scroll-viewport]"); if(!n||!window.fixture)return null;const r=n.getBoundingClientRect();return {left:n.scrollLeft,top:n.scrollTop,maxX:n.scrollWidth-n.clientWidth,maxY:n.scrollHeight-n.clientHeight,w:n.clientWidth,h:n.clientHeight,px:r.left,py:r.top,follow:document.querySelector("[aria-label=\\"Seguir reprodução\\"]").getAttribute("aria-pressed")==="true",zoom:window.fixture.zoom,time:window.fixture.store.getTime()}})()')
  async function waitFor(predicate, label) {
    let state
    for (let i = 0; i < 40; i++) {
      state = await evaluate()
      if (state && predicate(state)) return state
      await sleep(60)
    }
    throw new Error(label + ': ' + JSON.stringify(state))
  }
  const input = (type, args) => wc.debugger.sendCommand('Input.dispatchMouseEvent', { type, ...args })
  const wheel = (x, y, deltaX, deltaY, modifiers = 0) => input('mouseWheel', { x, y, deltaX, deltaY, modifiers, pointerType: 'mouse' })
  const reset = () => js('(()=>{const n=document.querySelector("[data-testid=timeline-scroll-viewport]"); n.scrollLeft=0;n.scrollTop=0;})()')
  const enableFollow = () => js('(()=>{const b=document.querySelector("[aria-label=\\"Seguir reprodução\\"]");if(b.getAttribute("aria-pressed")!=="true")b.click()})()')

  let state = await waitFor(s => s.maxX > 1000 && s.maxY > 100, 'both axes must overflow')
  const x = Math.round(state.px + 450), y = Math.round(state.py + 110)
  const headerX = Math.round(state.px + 80)
  await wheel(x, y, 0, 250)
  await waitFor(s => s.top >= 100 && s.left === 0, 'ordinary wheel must scroll tracks down')
  let before = await evaluate()
  await wheel(x, y, 0, -90)
  await waitFor(s => s.top < before.top && s.left === 0, 'ordinary wheel must scroll tracks up')
  before = await evaluate()
  await wheel(x, y, 0, 140, 8)
  await waitFor(s => s.left >= 100 && s.top === before.top, 'Shift-wheel must navigate time')
  before = await evaluate()
  await wheel(headerX, y, 0, -100)
  await waitFor(s => s.top < before.top && s.left === before.left, 'wheel over headers must scroll tracks')
  before = await evaluate()
  await wheel(x, Math.round(state.py + 15), 0, 120)
  await waitFor(s => s.top > before.top && s.left === before.left, 'wheel over ruler must scroll tracks')
  before = await evaluate()
  await wheel(headerX, y, 130, 0)
  await waitFor(s => s.left > before.left && s.top === before.top, 'horizontal touchpad gesture over headers')
  before = await evaluate()
  await wheel(x, y, 0, 5000)
  await waitFor(s => s.top === s.maxY && s.left === before.left, 'wheel reaches bottom without moving time')
  await wheel(x, y, 0, 120)
  await sleep(150)
  state = await evaluate()
  assert.ok(state.top === state.maxY && state.left === before.left, 'wheel stays at bottom without axis fallback')
  await wheel(x, y, 0, -5000)
  await waitFor(s => s.top === 0 && s.left === before.left, 'wheel reaches top without moving time')
  await wheel(x, y, 0, -120)
  await sleep(150)
  state = await evaluate()
  assert.ok(state.top === 0 && state.left === before.left, 'wheel stays at top without axis fallback')

  // Native wheel navigation during playback must not snap back to the playhead.
  await reset()
  await sleep(120)
  await enableFollow()
  await waitFor(s => s.follow, 'explicit follow enabled before play')
  await js('window.fixture.store.seek(2); window.fixture.store.play()')
  await waitFor(s => s.follow && s.left < 10, 'follow active at the start')
  await wheel(x, y, 0, 80)
  await waitFor(s => s.follow && s.top > 50 && s.left < 10, 'vertical wheel during playback keeps horizontal follow')
  await wheel(x, y, 0, 650, 8)
  await waitFor(s => !s.follow && s.left >= 600, 'manual horizontal wheel must stop following')
  await sleep(400)
  state = await evaluate()
  assert.ok(state.left >= 600 && !state.follow && state.time > 2, 'manual view persisted during playback')

  // Actual native scrollbar drag (not React handlers or the minimap).
  await js('window.fixture.store.pause()')
  await reset()
  await waitFor(s => s.left === 0 && s.top === 0, 'reset scrollbars')
  state = await evaluate()
  const barX = Math.round(state.px + 30)
  const barY = Math.round(state.py + state.h + 8)
  await input('mousePressed', { x: barX, y: barY, button: 'left', buttons: 1, clickCount: 1 })
  await input('mouseMoved', { x: barX + 130, y: barY, button: 'left', buttons: 1 })
  await input('mouseReleased', { x: barX + 130, y: barY, button: 'left', buttons: 0, clickCount: 1 })
  await waitFor(s => s.left > 100, 'drag native horizontal scrollbar')

  const vbarX = Math.round(state.px + state.w + 8)
  const vbarY = Math.round(state.py + 30)
  await input('mousePressed', { x: vbarX, y: vbarY, button: 'left', buttons: 1, clickCount: 1 })
  await input('mouseMoved', { x: vbarX, y: vbarY + 90, button: 'left', buttons: 1 })
  await input('mouseReleased', { x: vbarX, y: vbarY + 90, button: 'left', buttons: 0, clickCount: 1 })
  await waitFor(s => s.top > 50, 'drag native vertical scrollbar')

  // Both axes can be panned by the middle mouse button, regardless of the clicked clip.
  await reset()
  await waitFor(s => s.left === 0 && s.top === 0, 'reset before middle pan')
  const panX = x + 150, panY = y + 100
  await input('mousePressed', { x: panX, y: panY, button: 'middle', buttons: 4, clickCount: 1 })
  await input('mouseMoved', { x: panX - 180, y: panY - 85, button: 'middle', buttons: 4 })
  await input('mouseReleased', { x: panX - 180, y: panY - 85, button: 'middle', buttons: 0, clickCount: 1 })
  await waitFor(s => s.left > 100 && s.top > 50, 'middle pan both axes')

  // Scrollbar events not initiated by the custom wheel handler must also win over follow.
  await reset()
  await sleep(120)
  await enableFollow()
  await waitFor(s => s.follow, 'explicit follow enabled before play')
  await js('window.fixture.store.seek(2);window.fixture.store.play()')
  await waitFor(s => s.follow && s.left < 10, 'follow reenabled')
  await js('document.querySelector("[data-testid=timeline-scroll-viewport]").scrollLeft=1200')
  await waitFor(s => !s.follow && s.left >= 1100, 'native scroll must stop following')
  await sleep(250)
  assert.ok((await evaluate()).left >= 1100, 'native viewport must stay put')
  await js('window.fixture.store.pause()')

  // Minimap navigation is also manual while playback is running.
  await reset()
  await sleep(120)
  await enableFollow()
  await waitFor(s => s.follow, 'explicit follow enabled before play')
  await js('window.fixture.store.seek(2); window.fixture.store.play()')
  await waitFor(s => s.follow && s.left < 10, 'follow before minimap')
  const mapRect = await js('(()=>{const r=document.querySelector("[data-testid=timeline-overview]").getBoundingClientRect();return {x:r.left,y:r.top,w:r.width,h:r.height}})()')
  const mapX = Math.round(mapRect.x + mapRect.w * 0.75), mapY = Math.round(mapRect.y + mapRect.h / 2)
  await input('mousePressed', { x: mapX, y: mapY, button: 'left', buttons: 1, clickCount: 1 })
  await input('mouseReleased', { x: mapX, y: mapY, button: 'left', buttons: 0, clickCount: 1 })
  await waitFor(s => s.left > 1000 && !s.follow, 'minimap manual navigation')
  await js('window.fixture.store.pause()')

  // A user can still resume following, and zoom is anchored to the pointer.
  await enableFollow()
  await waitFor(s => s.follow, 'follow can be restored')
  state = await evaluate()
  const cursorOffset = x - state.px - 192
  const anchorTime = (state.left + cursorOffset) / state.zoom
  await wheel(x, y, 0, -120, 2)
  state = await waitFor(s => s.zoom > 20, 'Ctrl-wheel zoom')
  assert.ok(Math.abs((state.left + cursorOffset) / state.zoom - anchorTime) < 0.2, 'zoom preserves pointer time')

  // At fitted horizontal zoom the normal wheel is still vertical.
  await js('window.fixture.setZoom(1)')
  await waitFor(s => s.maxX <= 1, 'fit timeline')
  await reset()
  await wheel(x, y, 0, 130)
  await waitFor(s => s.top > 80 && s.left <= 1, 'wheel on fitted horizontal timeline')
  before = await evaluate()
  await wheel(x, y, 0, 130, 8)
  await sleep(150)
  state = await evaluate()
  assert.ok(state.top === before.top && state.left <= 1, 'Shift-wheel must not scroll tracks when time fits')

  // Few tracks fit vertically: ordinary wheel never moves time to compensate.
  await js('window.fixture.setZoom(20); window.fixture.setFew(true)')
  await waitFor(s => s.maxX > 1000 && s.maxY <= 1, 'few tracks fit vertically')
  await reset()
  await waitFor(s => s.top === 0 && s.left === 0, 'reset fitted tracks')
  await wheel(x, y, 0, 240)
  await sleep(150)
  state = await evaluate()
  assert.ok(state.left === 0 && state.top === 0, 'normal wheel cannot move time when tracks fit')
  await wheel(x, y, 0, 240, 8)
  await waitFor(s => s.left >= 200 && s.top === 0, 'Shift-wheel still moves time when tracks fit')

  const report = { ok: true, checks: ['wheel down', 'wheel up', 'Shift-wheel time', 'wheel headers', 'wheel ruler', 'horizontal gesture', 'wheel bottom edge', 'wheel top edge', 'vertical wheel during playback', 'manual horizontal wheel during playback', 'native horizontal scrollbar drag', 'native vertical scrollbar drag', 'middle pan both axes', 'native scroll versus follow', 'minimap during playback', 'follow restored', 'Ctrl-wheel anchor', 'vertical wheel fitted time', 'Shift-wheel fitted time', 'wheel fitted tracks', 'Shift-wheel fitted tracks'] }
  if (process.env.ATLAS_TIMELINE_SCROLL_REPORT) fs.writeFileSync(process.env.ATLAS_TIMELINE_SCROLL_REPORT, JSON.stringify(report), 'utf8')
  console.log('[timeline-scroll]', JSON.stringify(report))
}

app.whenReady().then(verify).catch(error => {
  failed = true
  if (process.env.ATLAS_TIMELINE_SCROLL_REPORT) {
    try { fs.writeFileSync(process.env.ATLAS_TIMELINE_SCROLL_REPORT, JSON.stringify({ ok: false, error: String(error?.stack ?? error) }), 'utf8') } catch {}
  }
  console.error('[timeline-scroll]', error)
}).finally(() => {
  try { if (win && !win.isDestroyed()) win.destroy() } catch {}
  try { fs.rmSync(tmp, { recursive: true, force: true }) } catch {}
  app.exit(failed ? 1 : 0)
})
