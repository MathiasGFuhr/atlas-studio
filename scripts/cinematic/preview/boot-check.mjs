/** Smoke test do Electron com perfil e workspace descartáveis. */
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

const checkout = path.resolve(process.argv[2] ?? process.cwd())
const portArg = process.argv[3]
const screenshotPath = process.argv[4]
const port = Number(portArg ?? 0)
if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('Porta de depuração inválida.')
const temporaryRoot = fs.realpathSync(os.tmpdir())
const profile = fs.mkdtempSync(path.join(temporaryRoot, 'atlas-perfil-descartavel-'))
const packagedDev = process.env.ATLAS_SMOKE_PACKAGED_DEV === '1'
const packagedStable = process.env.ATLAS_SMOKE_PACKAGED_STABLE === '1'
if (packagedDev && packagedStable) throw new Error('Escolha somente um canal para o smoke.')
const packaged = packagedDev || packagedStable
const expectedVersion = packaged ? JSON.parse(fs.readFileSync(path.join(checkout, 'package.json'), 'utf8')).version : null
const executable = packagedDev ? path.join(checkout, 'release-dev', 'win-unpacked', 'Atlas Studio Dev.exe')
  : packagedStable ? path.join(checkout, 'release', 'win-unpacked', 'Atlas Studio.exe')
  : path.join(checkout, 'node_modules', 'electron', 'dist', 'electron.exe')
const started = Date.now()
const deadline = started + 48_000
const command = [...(packaged ? [] : ['.']), '--remote-debugging-address=127.0.0.1', `--remote-debugging-port=${port}`]
const childEnvironment = { ...process.env, ATLAS_USER_DATA_DIR: profile, ATLAS_WORKSPACE_ROOT: path.join(profile, 'workspace'),
  ATLAS_PROFILE: 'disposable-test', VITE_DEV_SERVER_URL: '', ATLAS_DISABLE_INPROCESS_BROKER: '1',
  ATLAS_ISOLATED_TEST_INSTANCE: '1', ATLAS_SKIP_SPLASH: '1', VITEST: 'true' }
delete childEnvironment.ELECTRON_RUN_AS_NODE
const child = spawn(executable, command, { cwd: checkout, windowsHide: true, env: childEnvironment, stdio: ['ignore', 'pipe', 'pipe'] })
let childError = null
let childExit = null
let logTail = ''
for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk) => { logTail = (logTail + String(chunk)).slice(-1600) })
child.on('error', (error) => { childError = error.message })
child.on('exit', (code, signal) => { childExit = { code, signal } })

async function pageTarget() {
  let selectedPort = port
  if (!selectedPort) {
    const endpoint = path.join(profile, 'DevToolsActivePort')
    if (!fs.existsSync(endpoint)) return null
    selectedPort = Number(fs.readFileSync(endpoint, 'utf8').split(/\r?\n/)[0])
  }
  if (!Number.isInteger(selectedPort) || selectedPort <= 0 || selectedPort > 65535) return null
  const response = await fetch(`http://127.0.0.1:${selectedPort}/json/list`, { signal: AbortSignal.timeout(1300) })
  if (!response.ok) return null
  const tabs = await response.json()
  return tabs.find((tab) => tab.type === 'page' && /\/dist\/index\.html(?:[?#]|$)/.test(tab.url)) ?? null
}

function debugConnection(url) {
  const socket = new WebSocket(url)
  const pending = new Map()
  const events = []
  let nextId = 0
  const ready = new Promise((resolve, reject) => {
    const timer = setTimeout(() => { socket.close(); reject(new Error('Conexão CDP não abriu.')) }, 2300)
    socket.addEventListener('open', () => { clearTimeout(timer); resolve() }, { once: true })
    socket.addEventListener('error', () => { clearTimeout(timer); reject(new Error('Falha na conexão CDP.')) }, { once: true })
    socket.addEventListener('close', () => { clearTimeout(timer); reject(new Error('A página fechou antes da conexão CDP.')) }, { once: true })
  })
  socket.addEventListener('close', () => {
    for (const { timer, reject, method } of pending.values()) { clearTimeout(timer); reject(new Error(`Conexão CDP fechada durante ${method}.`)) }
    pending.clear()
  })
  socket.addEventListener('message', (event) => {
    let message
    try { message = JSON.parse(event.data) } catch { return }
    const call = pending.get(message.id)
    if (!call) {
      if (events.length < 120) events.push(message)
      return
    }
    pending.delete(message.id)
    clearTimeout(call.timer)
    if (message.error) call.reject(new Error(message.error.message))
    else call.resolve(message)
  })
  return { ready, events, close: () => socket.close(), send: (method, params = {}) => new Promise((resolve, reject) => {
    if (socket.readyState !== WebSocket.OPEN) { reject(new Error('Conexão CDP indisponível.')); return }
    const id = ++nextId
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`CDP excedeu prazo em ${method}.`)) }, 4500)
    pending.set(id, { resolve, reject, timer, method })
    socket.send(JSON.stringify({ id, method, params }))
  }) }
}

let connection = null
let targetId = null
let lastError = null
let firstScreen = null
let usableMs = null
try {
  while (Date.now() < deadline && !childExit && !childError) {
    try {
      const target = await pageTarget()
      if (!target) { await sleep(150); continue }
      if (!connection || targetId !== target.id) {
        connection?.close()
        connection = debugConnection(target.webSocketDebuggerUrl)
        targetId = target.id
        await connection.ready
        await connection.send('Runtime.enable')
        await connection.send('Log.enable')
      }
      const response = await connection.send('Runtime.evaluate', {
        expression: 'document.body?.innerText?.slice(0,400) ?? ""', returnByValue: true,
      })
      const text = String(response.result?.result?.value ?? '')
      if (/Entrar|Criar conta|E-mail|Senha/i.test(text)) {
        if (packaged) {
          const identity = await connection.send('Runtime.evaluate', {
            expression: 'window.atlas.system.getBuildInfo()', awaitPromise: true, returnByValue: true,
          })
          const build = identity.result?.result?.value
          const expectedKind = packagedDev ? 'dev_pilot' : 'production'
          if (build?.environmentKind !== expectedKind || build?.version !== expectedVersion ||
            (packagedDev ? !/^\d+\.\d+\.\d+-dev\.\d+$/.test(build?.version ?? '') : !/^\d+\.\d+\.\d+$/.test(build?.version ?? ''))) {
            throw new Error('Identidade empacotada incorreta: ' + expectedKind)
          }
        }
        // Verifica o chrome real do Windows, inclusive que os controles
        // nativos receberam área própria e o formulário não começa sob eles.
        if (process.platform === 'win32') {
          const caption = await connection.send('Runtime.evaluate', {
            expression: `(() => {
              const overlay = navigator.windowControlsOverlay;
              const bar = document.getElementById('atlas-window-caption');
              const root = document.getElementById('root');
              const label = bar?.firstElementChild;
              if (!overlay?.visible || !bar || !root || !label) return null;
              const rect = overlay.getTitlebarAreaRect();
              const barRect = bar.getBoundingClientRect();
              const rootRect = root.getBoundingClientRect();
              const labelRect = label.getBoundingClientRect();
              return {
                visible: overlay.visible, height: rect.height, width: rect.width,
                reservedWidth: innerWidth - rect.width,
                barHeight: barRect.height, rootTop: rootRect.top,
                rootBottom: rootRect.bottom, viewportHeight: innerHeight,
                labelRight: labelRect.right, safeRight: rect.x + rect.width,
                color: getComputedStyle(bar).backgroundColor,
                drag: getComputedStyle(label).getPropertyValue('app-region') ||
                      getComputedStyle(label).getPropertyValue('-webkit-app-region'),
              };
            })()`, returnByValue: true,
          })
          const geometry = caption.result?.result?.value
          if (!geometry?.visible || geometry.height <= 0 || geometry.reservedWidth <= 0 ||
            Math.abs(geometry.barHeight - geometry.height) > 1 ||
            Math.abs(geometry.rootTop - geometry.barHeight) > 1 ||
            Math.abs(geometry.rootBottom - geometry.viewportHeight) > 1 ||
            geometry.labelRight > geometry.safeRight + 1 ||
            geometry.color !== 'rgb(15, 13, 13)' || geometry.drag !== 'drag') {
            throw new Error('Moldura nativa incorreta: ' + JSON.stringify(geometry))
          }
          console.log('Moldura escura e área reservada dos controles: ' + JSON.stringify(geometry))
        }
        firstScreen = text.replace(/\s+/g, ' ').trim().slice(0, 160)
        usableMs = Date.now() - started
        break
      }
    } catch (error) {
      lastError = error.message
      connection?.close()
      connection = null
      targetId = null
    }
    await sleep(160)
  }
  if (screenshotPath && usableMs !== null && connection) {
    const bitmap = await connection.send('Page.captureScreenshot', { format: 'png' })
    if (bitmap.result?.data) fs.writeFileSync(screenshotPath, Buffer.from(bitmap.result.data, 'base64'))
  }
} catch (error) { lastError = error.message }
finally {
  const errors = (connection?.events ?? []).filter((event) => event.method === 'Runtime.exceptionThrown' ||
    (event.method === 'Log.entryAdded' && event.params?.entry?.level === 'error') ||
    (event.method === 'Runtime.consoleAPICalled' && event.params?.type === 'error'))
    .map((event) => JSON.stringify(event.params).slice(0, 240))
  console.log(JSON.stringify({ usableMs, firstScreen, errors, childError, childExit, lastError,
    ...(usableMs === null ? { logTail } : {}) }, null, 2))
  if (usableMs === null || errors.length) process.exitCode = 1
  connection?.close()
  if (!childExit) child.kill()
  await sleep(550)
  const ownedProfile = fs.realpathSync(profile)
  if (path.dirname(ownedProfile) === temporaryRoot && path.basename(ownedProfile).startsWith('atlas-perfil-descartavel-')) {
    try { fs.rmSync(ownedProfile, { recursive: true, force: true, maxRetries: 2, retryDelay: 150 }) } catch { /* o Chromium pode reter cache por alguns instantes */ }
  }
}
