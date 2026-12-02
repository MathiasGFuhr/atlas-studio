/**
 * Boot do app empacotado localmente com PERFIL DESCARTÁVEL (pasta temporária nova): mede o tempo até a primeira
 * tela utilizável, coleta erros de console e salva uma captura. Nunca usa um perfil existente.
 *
 *   node scripts/cinematic/preview/boot-check.mjs <raiz-do-checkout> <porta> <saida.png>
 */
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const [root, portArg, shotPath] = process.argv.slice(2)
const port = Number(portArg || 9356)
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-perfil-descartavel-'))
const electron = path.join(root, 'node_modules', 'electron', 'dist', 'electron.exe')
const t0 = Date.now()
const child = spawn(electron, ['.', `--remote-debugging-port=${port}`, '--remote-allow-origins=*'], {
  cwd: root,
  env: { ...process.env, ATLAS_USER_DATA_DIR: userData, ATLAS_PROFILE: 'disposable-test', VITE_DEV_SERVER_URL: '' },
  stdio: ['ignore', 'pipe', 'pipe'],
})
let log = ''
child.stdout.on('data', (d) => (log += d))
child.stderr.on('data', (d) => (log += d))
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function pageTarget() {
  for (let i = 0; i < 200; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()
      // a janela de splash também é um index.html (dist-electron/splash): queremos só a principal (dist/index.html)
      const p = list.find((t) => t.type === 'page' && /\/dist\/index\.html/.test(t.url))
      if (p) return p
    } catch {}
    await sleep(150)
  }
  throw new Error('janela principal não apareceu')
}

function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl)
  let id = 0
  const pending = new Map()
  const events = []
  ws.onmessage = (m) => {
    const msg = JSON.parse(m.data)
    if (msg.id && pending.has(msg.id)) {
      pending.get(msg.id)(msg)
      pending.delete(msg.id)
    } else events.push(msg)
  }
  const ready = new Promise((r) => (ws.onopen = r))
  return {
    ready,
    events,
    send: (method, params = {}) =>
      new Promise((res) => {
        const i = ++id
        pending.set(i, res)
        ws.send(JSON.stringify({ id: i, method, params }))
      }),
    close: () => ws.close(),
  }
}

try {
  const target = await pageTarget()
  const c = cdp(target.webSocketDebuggerUrl)
  await c.ready
  await c.send('Runtime.enable')
  await c.send('Log.enable')
  let text = ''
  let usableMs = null
  for (let i = 0; i < 200; i++) {
    const r = await c.send('Runtime.evaluate', { expression: 'document.readyState + "|" + (document.body ? document.body.innerText.slice(0, 400) : "")', returnByValue: true })
    text = r.result?.result?.value || ''
    if (/Entrar|Criar conta|E-mail|Senha/i.test(text)) {
      usableMs = Date.now() - t0
      break
    }
    await sleep(100)
  }
  await sleep(800)
  const shot = await c.send('Page.captureScreenshot', { format: 'png' })
  if (shotPath && shot.result?.data) fs.writeFileSync(shotPath, Buffer.from(shot.result.data, 'base64'))
  const errors = c.events
    .filter((e) => (e.method === 'Runtime.exceptionThrown') || (e.method === 'Log.entryAdded' && e.params.entry.level === 'error') || (e.method === 'Runtime.consoleAPICalled' && e.params.type === 'error'))
    .map((e) => JSON.stringify(e.params).slice(0, 240))
  console.log(JSON.stringify({ root, usableMs, firstScreen: text.split('|')[1]?.replace(/\s+/g, ' ').slice(0, 160), errors, userData }, null, 1))
  c.close()
} catch (e) {
  console.log('falhou:', e.message, log.slice(-800))
} finally {
  child.kill()
  await sleep(1500)
  try {
    fs.rmSync(userData, { recursive: true, force: true })
  } catch {}
}
