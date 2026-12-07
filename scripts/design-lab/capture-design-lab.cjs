/**
 * Atlas Studio — Design Lab Screenshot Capturer (Electron Chromium real)
 *
 * Uso:
 *   node_modules\electron\dist\electron.exe scripts\design-lab\capture-design-lab.cjs --out <pasta> [--size 1440x900]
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

const BASE = argVal('--base', 'http://127.0.0.1:5195/')
const OUT = path.resolve(argVal('--out', 'D:\\Projetos\\AtlasStudio-Design-Data\\audit\\shots'))
const SIZE_RAW = argVal('--size', '1440x900')
const [WIDTH, HEIGHT] = SIZE_RAW.split('x').map((n) => Number(n) || 1440)
const ONLY = argVal('--only', '')

const tmpProfile = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-design-lab-shot-'))
app.setPath('userData', tmpProfile)
app.commandLine.appendSwitch('force-device-scale-factor', '1')
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required')

const ALLOWED = [
  /^http:\/\/127\.0\.0\.1:5195\//,
  /^ws:\/\/127\.0\.0\.1:5195\//,
  /^(data|blob|devtools|chrome-extension):/,
]

const SCENES = [
  {
    name: '01-login',
    query: '?auth=loggedout',
    hash: '#/',
    waitText: 'Entre para continuar',
    waitMs: 1200,
  },
  {
    name: '02-home-navegacao',
    hash: '#/',
    waitText: 'Onde a Luz Permanece',
    waitMs: 1400,
  },
  {
    name: '03-clipe-ia-hub',
    hash: '#/musica/clipe-ia',
    waitText: 'Em produção',
    waitMs: 1400,
    steps: [
      { eval: `(()=>{ const b=[...document.querySelectorAll('main button')].find(el=>(el.innerText||'').trim()==='Todas' && el.getAttribute('role')==='tab'); if(b) b.click(); })()`, waitMs: 900 },
    ],
  },
  {
    name: '04-producao-visao-geral',
    hash: '#/musica/clipe-ia/dl-run-teatro-01',
    waitText: 'Onde a Luz Permanece',
    waitMs: 1300,
  },
  {
    name: '05-analise-musical',
    hash: '#/musica/clipe-ia/dl-run-teatro-01',
    waitText: 'Onde a Luz Permanece',
    waitMs: 1100,
    steps: [
      { clickSel: '[data-testid="studio-nav-music"]', waitMs: 1000 },
    ],
  },
  {
    name: '06-direcao-criativa',
    hash: '#/musica/clipe-ia/dl-run-teatro-01',
    waitText: 'Onde a Luz Permanece',
    waitMs: 1100,
    steps: [
      { clickSel: '[data-testid="studio-nav-direction"]', waitMs: 1100 },
    ],
  },
  {
    name: '07-biblia-visual-paleta',
    hash: '#/musica/clipe-ia/dl-run-teatro-01',
    waitText: 'Onde a Luz Permanece',
    waitMs: 1100,
    steps: [
      { clickSel: '[data-testid="studio-nav-direction"]', waitMs: 900 },
      { eval: `(()=>{ const b=[...document.querySelectorAll('main button')].find(el=>(el.innerText||'').includes('Paleta cromática')); if(b){ b.click(); b.scrollIntoView({block:'center'}); } })()`, waitMs: 800 },
    ],
  },
  {
    name: '08-referencias-visuais',
    hash: '#/musica/clipe-ia/dl-run-teatro-01',
    waitText: 'Onde a Luz Permanece',
    waitMs: 1100,
    steps: [
      { clickSel: '[data-testid="studio-nav-references"]', waitMs: 1100 },
    ],
  },
  {
    name: '09-storyboard',
    hash: '#/musica/clipe-ia/dl-run-teatro-01',
    waitText: 'Onde a Luz Permanece',
    waitMs: 1100,
    steps: [
      { clickSel: '[data-testid="studio-nav-storyboard"]', waitMs: 1100 },
    ],
  },
  {
    name: '09b-storyboard-cena',
    hash: '#/musica/clipe-ia/dl-run-teatro-01',
    waitText: 'Onde a Luz Permanece',
    waitMs: 1100,
    steps: [
      { clickSel: '[data-testid="studio-nav-storyboard"]', waitMs: 1100 },
      { clickSel: '[data-testid="storyboard-scene-card-6"]', waitMs: 1300 },
    ],
  },
  {
    name: '09c-storyboard-lista',
    hash: '#/musica/clipe-ia/dl-run-teatro-01',
    waitText: 'Onde a Luz Permanece',
    waitMs: 1100,
    steps: [
      { clickSel: '[data-testid="studio-nav-storyboard"]', waitMs: 1100 },
      { eval: `(()=>{ const b=[...document.querySelectorAll('main button')].find(el=>(el.innerText||'').trim()==='Lista'); if(b) b.click(); })()`, waitMs: 900 },
    ],
  },
  {
    name: '09d-storyboard-detalhada',
    hash: '#/musica/clipe-ia/dl-run-teatro-01',
    waitText: 'Onde a Luz Permanece',
    waitMs: 1100,
    steps: [
      { clickSel: '[data-testid="studio-nav-storyboard"]', waitMs: 1100 },
      { eval: `(()=>{ const b=[...document.querySelectorAll('main button')].find(el=>(el.innerText||'').trim()==='Detalhada'); if(b) b.click(); })()`, waitMs: 900 },
    ],
  },
  {
    name: '10-producao-midia',
    hash: '#/musica/clipe-ia/dl-run-teatro-01',
    waitText: 'Onde a Luz Permanece',
    waitMs: 1100,
    steps: [
      { clickSel: '[data-testid="studio-nav-production"]', waitMs: 1100 },
    ],
  },
  {
    name: '11-canais-artistas',
    hash: '#/canais',
    waitText: 'Estúdio Solis',
    waitMs: 1200,
  },
  {
    name: '12-identidade-artista',
    hash: '#/canais/dl-ch-daniel/identidade',
    waitText: 'Estúdio Solis',
    waitMs: 1200,
  },
  {
    name: '13-flow-studio',
    hash: '#/musica/flow',
    waitText: 'Flow',
    waitMs: 1200,
  },
  {
    name: '14-lipsync-comfy',
    hash: '#/musica/lipsync',
    waitText: 'LipSync',
    waitMs: 1200,
  },
  {
    name: '15-biblioteca-prompts',
    hash: '#/musica/prompts',
    waitText: 'Biblioteca de Prompts',
    waitMs: 1200,
  },
  {
    name: '16-shorts-studio',
    hash: '#/shorts',
    waitText: 'Shorts Studio',
    waitMs: 1200,
  },
  {
    name: '17-editor-projetos',
    hash: '#/editor',
    waitText: 'Editor',
    waitMs: 1200,
  },
  {
    name: '18-editor-principal',
    hash: '#/editor/dl-editor-teatro-01',
    waitText: 'Monitor de programa',
    waitMs: 1500,
    steps: [
      { eval: `(()=>{ const clip=document.querySelector('[data-clip-id="dl-clip-v1-01"]'); if(clip){ const r=clip.getBoundingClientRect(); clip.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,button:0,clientX:r.left+40,clientY:r.top+16})); window.dispatchEvent(new PointerEvent('pointerup',{bubbles:true,button:0,clientX:r.left+40,clientY:r.top+16})); } })()`, waitMs: 600 },
    ],
  },
  {
    name: '19-editor-diretor-ia',
    hash: '#/editor/dl-editor-teatro-01?tool=ai',
    waitText: 'Monitor de programa',
    waitMs: 1500,
  },
  {
    name: '20-tarefas',
    hash: '#/tarefas',
    waitText: 'Tarefas',
    waitMs: 1100,
  },
  {
    name: '21-financeiro',
    hash: '#/financeiro',
    waitText: 'Financeiro',
    waitMs: 1200,
  },
  {
    name: '22-configuracoes',
    hash: '#/configuracoes',
    waitText: 'Configurações',
    waitMs: 1200,
  },
]

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function runScene(scene, index) {
  const win = new BrowserWindow({
    width: WIDTH,
    height: HEIGHT,
    useContentSize: true,
    show: false,
    backgroundColor: '#0e0e0e',
    webPreferences: {
      offscreen: true,
      contextIsolation: true,
      sandbox: true,
      backgroundThrottling: false,
      partition: `design-lab-shot-${index}`,
    },
  })
  win.webContents.setFrameRate(30)
  win.setContentSize(WIDTH, HEIGHT)
  const errors = []
  win.webContents.on('console-message', (_ev, level, message) => {
    if (level >= 2 && !/React DevTools|\[vite\]/.test(message || '')) {
      errors.push(String(message).slice(0, 260))
    }
  })

  await win.loadURL(`${BASE}${scene.query ?? ''}${scene.hash}`)
  if (scene.waitText) {
    for (let t = 0; t < 30; t += 1) {
      const has = await win.webContents.executeJavaScript(
        `document.body && document.body.innerText.includes(${JSON.stringify(scene.waitText)})`,
        true,
      )
      if (has) break
      await sleep(300)
    }
  }
  await sleep(scene.waitMs ?? 1200)

  for (const step of scene.steps ?? []) {
    if (step.clickSel) {
      await win.webContents.executeJavaScript(
        `(()=>{ const el=document.querySelector(${JSON.stringify(step.clickSel)}); if(el) el.click(); })()`,
        true,
      )
    }
    if (step.eval) {
      await win.webContents.executeJavaScript(step.eval, true).catch(() => undefined)
    }
    if (step.waitMs) await sleep(step.waitMs)
  }

  win.webContents.invalidate()
  await sleep(350)
  const img = await win.webContents.capturePage()
  const outPath = path.join(OUT, `${scene.name}.png`)
  fs.writeFileSync(outPath, img.toPNG())
  win.destroy()
  return { name: scene.name, file: outPath, size: img.getSize(), errors }
}

app.on('window-all-closed', () => undefined)

app.whenReady().then(async () => {
  const guard = (ses) =>
    ses.webRequest.onBeforeRequest((details, cb) =>
      cb({ cancel: !ALLOWED.some((re) => re.test(details.url)) }),
    )
  guard(session.defaultSession)
  app.on('session-created', guard)
  fs.mkdirSync(OUT, { recursive: true })

  const filter = ONLY ? ONLY.split(',').map((s) => s.trim()).filter(Boolean) : null
  const targets = SCENES.filter((s) => !filter || filter.some((f) => s.name.includes(f)))
  const report = []
  for (let i = 0; i < targets.length; i += 1) {
    const res = await runScene(targets[i], i + 1)
    console.log('CAPTURED', res.name, `${res.size.width}x${res.size.height}`, `errors=${res.errors.length}`)
    report.push(res)
  }
  fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify({ capturedAt: new Date().toISOString(), report }, null, 2))
  await sleep(120)
  try {
    fs.rmSync(tmpProfile, { recursive: true, force: true })
  } catch {}
  app.exit(0)
})
