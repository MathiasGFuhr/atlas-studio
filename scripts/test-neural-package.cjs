/**
 * Pacote de edições no Chat Neural com a tela e o layout reais do Chromium: ver, aplicar, cancelar e desfazer.
 * Rode depois de npm run build: npx electron scripts/test-neural-package.cjs [captura.png]
 * Não abre banco, IPC nem projetos do Atlas; as respostas do processo principal são simuladas.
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
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-neural-package-'))
app.setPath('userData', path.join(tmp, 'profile'))
app.commandLine.appendSwitch('disable-gpu')

const fixture = `
import React from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import './src/renderer/components/neural/neuralWorkspace.css'
import { NeuralChatDrawer } from './src/renderer/components/neural/NeuralChatDrawer'
import { buildNeuralEditorPackagePreview, expandBeatCuts } from './src/shared/neural/editorPackage'
const clip = (id, start) => ({ id, assetId: 'x', trackId: 'v', role: 'media', start, inPoint: 0, outPoint: 4, sourceDuration: 8, fadeIn: 0, fadeOut: 0, scale: 1, opacity: 1, fit: 'cover', effects: [] })
const timeline = { tracks: [{ id: 'v', kind: 'video' }], watermarks: [], clips: Array.from({ length: 5 }, (_, i) => clip('c' + i, 60 + i * 4)) }
const actions = [0, 1, 2, 3, 4].flatMap((i) => [
  { op: 'set_color_grade', clipId: 'c' + i, colorGrade: { contrast: 1.12, saturation: 1.3 } },
  ...(i < 4 ? expandBeatCuts('c' + i, [61 + i * 4, 62 + i * 4], { scale: 1, opacity: 1, fit: 'cover' }, 1.25) : []),
])
const preview = buildNeuralEditorPackagePreview(actions, timeline, [{ start: 60, end: 80, label: 'REFRÃO' }])
const tile = (i) => '<g transform="translate(' + i * 114 + ',0)"><rect width="114" height="64" fill="hsl(' + (20 + i * 25) + ',45%,35%)"/><circle cx="57" cy="26" r="11" fill="#e8b98f"/><rect x="38" y="40" width="38" height="24" rx="8" fill="#334"/></g>'
const sprite = 'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="684" height="64">' + [0,1,2,3,4,5].map(tile).join('') + '</svg>').replace(/'/g, '%27')
preview.clips.forEach((c, i) => { c.frame = { url: sprite, index: i, count: 6, aspect: 114 / 64 } })
const calls = []
window.fixture = { calls, response: 'succeeded', undo: 'done', count: actions.length }
const base = { projectId: 'p', editorProjectId: 'e', planId: 'plan', planHash: 'a'.repeat(64), clipId: 'c0', expectedVersion: 7, createdAt: 1, expiresAt: Date.now() + 3e5, actions }
const messages = [
  { id: 'u', role: 'user', text: 'Deixa o refrão mais intenso', createdAt: '2026-12-24T12:00:00Z', mode: 'ai', scope: 'project', targetId: 'p', scopeLabel: 'Música', editorActionTurn: true },
  { id: 'a', role: 'assistant', text: 'Cortes na batida e cor mais viva no refrão.', createdAt: '2026-12-24T12:00:01Z', mode: 'ai', scope: 'project', targetId: 'p', scopeLabel: 'Música', editorActionTurn: true,
    editorActionSuggestions: [{ id: 's', projectId: 'p', editorProjectId: 'e', expectedVersion: 7, actions, preview, skipped: 1 }] },
]
const target = { scope: 'project', id: 'p', label: 'Música', channelId: null }
const snapshot = (messages) => ({ messages, targets: [{ scope: 'user', id: null, label: 'Minha memória', channelId: null }, target],
  providers: [{ id: 'codex', label: 'Codex', ready: true, editorProposalsReady: true, message: '' }] })
const neural = {
  getChat: async () => snapshot([]),
  sendChat: async (input) => { calls.push(['send', input.suggestEditorActions]); return { chat: snapshot(messages), memoryChanged: false } },
  proposeEditorPackage: async (input) => { calls.push(['propose', input.actions.length, input.expectedVersion]); return { ...base, state: 'proposed' } },
  confirmLockAction: async () => { calls.push(['confirm']); const state = window.fixture.response
    return { ...base, state, ...(state === 'succeeded' ? { undo: 'available', receipt: { previousVersion: 7, newVersion: 8, snapshotId: 'snap', observedAt: 2, source: 'broker_response' } } : {}) } },
  undoEditorAction: async (input) => { calls.push(['undo', input.planId]); return { ...base, state: 'succeeded', undo: window.fixture.undo } },
}
const quiet = () => new Proxy(function () {}, { get: (_t, key) => key === 'then' ? undefined : quiet(), apply: () => Promise.resolve(null) })
window.atlas = new Proxy({ neural }, { get: (t, key) => t[key] ?? quiet() })
createRoot(document.getElementById('root')).render(<MemoryRouter><NeuralChatDrawer accountId="owner" contextEnabled onClose={() => {}} onMemoryChanged={() => {}} /></MemoryRouter>)
`
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
let win
let failed = false

async function verify() {
  const assets = path.join(root, 'dist', 'assets')
  const styles = fs.readdirSync(assets).filter((file) => file.endsWith('.css'))
    .map((file) => `<link rel="stylesheet" href="${pathToFileURL(path.join(assets, file)).href}">`).join('\n')
  assert.ok(styles, 'Rode npm run build primeiro.')
  buildSync({
    absWorkingDir: root, stdin: { contents: fixture, resolveDir: root, loader: 'tsx' }, bundle: true, platform: 'browser', format: 'iife', jsx: 'automatic',
    alias: { '@': path.join(root, 'src', 'renderer'), '@shared': path.join(root, 'src', 'shared'), '@mocks': path.join(root, 'mocks') },
    define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{}' }, outfile: path.join(tmp, 'fixture.js'),
  })
  fs.writeFileSync(path.join(tmp, 'index.html'), `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">${styles}<link rel="stylesheet" href="fixture.css"><style>html,body,#root{height:100%;margin:0;background:#0b0a0a}</style></head><body><div id="root"></div><script src="fixture.js"></script></body></html>`)
  win = new BrowserWindow({ width: 720, height: 1100, useContentSize: true, show: false, webPreferences: { contextIsolation: false, sandbox: true, backgroundThrottling: false } })
  win.webContents.on('console-message', (event) => { if (event.level === 'error') console.log('[tela]', event.message) })
  await win.loadFile(path.join(tmp, 'index.html'))
  const js = (source) => win.webContents.executeJavaScript(source)
  // A primeira captura de uma janela oculta pode trazer o quadro anterior.
  const capture = async (file) => { await sleep(300); await win.webContents.capturePage(); await sleep(200); fs.writeFileSync(file, (await win.webContents.capturePage()).toPNG()) }
  const text = () => js('document.body.innerText')
  const until = async (check, label) => {
    for (let i = 0; i < 60; i += 1) { if (await check()) return; await sleep(50) }
    throw new Error(`Não aconteceu: ${label}\n${await text()}`)
  }
  const click = (label) => js(`(()=>{const b=[...document.querySelectorAll('button')].find(b=>b.innerText.trim()===${JSON.stringify(label)});if(!b||b.disabled)throw Error('sem botão: '+${JSON.stringify(label)});b.click()})()`)
  const ask = async () => {
    await js(`(()=>{const set=(el,v)=>{Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el),'value').set.call(el,v);el.dispatchEvent(new Event(el.tagName==='SELECT'?'change':'input',{bubbles:true}))}
      window.setField=set; set(document.querySelector('select'),'project:p')})()`)
    await until(() => js(`[...document.querySelectorAll('label')].some(l=>l.innerText.includes('Montar um pacote'))`), 'opção do pacote')
    await js(`(()=>{const c=[...document.querySelectorAll('label')].find(l=>l.innerText.includes('Montar um pacote')).querySelector('input');if(!c.checked)c.click()})()`)
    await js(`window.setField(document.querySelector('textarea'),'Deixa o refrão mais intenso')`)
    await sleep(80)
    await js(`document.querySelector('form').requestSubmit()`)
    await until(async () => (await text()).includes('Aplicar pacote'), 'cartão do pacote')
  }

  await ask()
  const shown = await text()
  for (const part of ['Antes e depois', '5 clipes · 8 cortes', 'um plano só', '3 trechos, cortes em 1:01,0, 1:02,0', '1× e 1,25×', '1 ajuste sugerido ficou de fora']) assert.ok(shown.includes(part), `Falta na tela: ${part}\n${shown}`)
  assert.equal(await js(`document.querySelectorAll('.neural-package-clips > li').length`), 3)
  await click('Ver todos os 5 clipes'); await sleep(50)
  assert.equal(await js(`document.querySelectorAll('.neural-package-clips > li').length`), 5)
  await click('Mostrar menos'); await sleep(50)
  const small = await js(`[...document.querySelectorAll('.neural-proposal-card *')].filter(e=>e.children.length===0&&e.innerText&&parseFloat(getComputedStyle(e).fontSize)<12).length`)
  assert.equal(small, 0, 'texto menor que 12px')
  assert.equal(await js(`(()=>{const c=document.querySelector('.neural-proposal-card');return c.scrollWidth>c.clientWidth+1})()`), false, 'cartão estoura na largura')
  if (shot) { await js(`document.querySelector('.neural-proposal-card').scrollIntoView()`); await capture(shot) }

  await js(`window.fixture.response='proposed'`)
  await click('Aplicar pacote')
  await until(async () => (await text()).includes('Cancelado. A timeline continua como estava.'), 'aviso de cancelamento')
  assert.ok((await text()).includes('Aplicar pacote'), 'cancelar mantém o pacote')
  await js(`window.fixture.response='succeeded'`)
  await click('Aplicar pacote')
  await until(async () => (await text()).includes('Pacote aplicado'), 'aviso de aplicado')
  assert.ok(!(await text()).includes('Aplicar pacote'), 'não dá para aplicar duas vezes')
  if (shot) { await capture(shot.replace('.png', '-aplicado.png')) }
  await click('Desfazer pacote')
  await until(async () => (await text()).includes('Pacote desfeito'), 'aviso de desfeito')
  const count = await js('window.fixture.count')
  assert.deepEqual(await js('window.fixture.calls'), [['send', true], ['propose', count, 7], ['confirm'], ['propose', count, 7], ['confirm'], ['undo', 'plan']])

  await ask()
  await js(`window.fixture.response='uncertain'`)
  await click('Aplicar pacote')
  await until(async () => (await text()).includes('Não deu para confirmar'), 'aviso de resultado incerto')
  assert.ok(!(await text()).includes('Aplicar pacote'), 'resultado incerto não pode ser reenviado')
  console.log('Pacote do Neural: antes/depois, cancelar, aplicar, desfazer e resultado incerto conferidos.')
}

app.whenReady().then(verify).catch((error) => { failed = true; console.error(error) }).finally(() => {
  win?.destroy()
  try { fs.rmSync(tmp, { recursive: true, force: true }) } catch { /* perfil ainda em uso */ }
  app.exit(failed ? 1 : 0)
})
