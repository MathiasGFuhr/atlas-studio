/**
 * Visual Renaissance — Etapa 1. Capturador de telas com o Electron do projeto (mesmo Chromium do app real).
 *
 *   npx electron scripts/visual-audit/capture.cjs --out <pasta> [--only <prefixo,prefixo>] [--matrix] [--set audit|catalog] [--app-zoom]
 *
 * - Janela offscreen (permite 3840×2160 em qualquer monitor), escala 1:1, userData TEMPORÁRIO descartável.
 * - Carrega somente a prévia de auditoria (http://127.0.0.1:5192, `vite.audit.config.ts`): API simulada + fixtures.
 * - Rede bloqueada, exceto a prévia local e flagcdn (bandeiras dos relógios). Desde a Etapa 8 as fontes são locais,
 *   então Google Fonts também fica bloqueado. Supabase, FlowPilot, RunPod e Google Flow nunca são contatados.
 */
const { app, BrowserWindow, session } = require('electron')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const BASE = 'http://127.0.0.1:5192/'
const args = process.argv.slice(2)
const argValue = (name) => {
  const i = args.indexOf(name)
  return i >= 0 ? args[i + 1] : undefined
}
const OUT = path.resolve(argValue('--out') ?? 'visual-audit-out')
const ONLY = argValue('--only')
const MATRIX = args.includes('--matrix')
const SET = argValue('--set') ?? 'audit'
/** Reproduz a escala de layout do app (src/shared/layoutScale.ts — manter as faixas iguais). Etapa 1 foi capturada sem ela. */
const APP_ZOOM = args.includes('--app-zoom')
const LAYOUT_ZOOM_STEPS = [
  { minWidth: 3400, factor: 1.75 },
  { minWidth: 2880, factor: 1.5 },
  { minWidth: 2400, factor: 1.25 },
]
const layoutZoomFactor = (w) => LAYOUT_ZOOM_STEPS.find((s) => w >= s.minWidth)?.factor ?? 1

const tmpProfile = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-visual-audit-'))
app.setPath('userData', tmpProfile)
app.commandLine.appendSwitch('force-device-scale-factor', '1')
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required')

const ALLOWED = [/^http:\/\/127\.0\.0\.1:5192\//, /^ws:\/\/127\.0\.0\.1:5192\//, /^https:\/\/flagcdn\.com\//, /^(data|blob|devtools|chrome-extension):/]

const SIZES = {
  hd: [1366, 768],
  fhd: [1920, 1080],
  qhd: [2560, 1440],
  uhd: [3840, 2160],
}

const RUN = {
  morte: 'c9c0fef1-a994-4aae-b99c-e29243f9b2d7',
  choro: '2fcdf625-6be3-43f0-85e0-28d05f4228d8',
  belem: '56876d61-d055-4bdb-a0ee-e54a5dd0f76e',
  festa: 'a22a86f4-aaff-4584-8e4f-b0652ad04099',
}
const ws = (id) => `#/musica/clipe-ia/${id}`
const mod = (label) => [{ click: label, in: 'button' }, { wait: 1500 }]

/**
 * Roteiro. Cada cena: nome do arquivo, query (?audit=…&first=…), rota (hash) e passos.
 * Passos: wait · click (texto visível) · clickSel · type · key · hover · hoverSel · scroll · eval · shot (captura extra).
 */
const SCENES = [
  // Primeiro acesso e shell
  { name: '01-primeiro-acesso-estreia-2-0', query: 'first=1', hash: '#/', steps: [{ wait: 2500 }] },
  { name: '01-primeiro-acesso-estreia-2-0-fim', query: 'first=1', hash: '#/', steps: [{ wait: 14000 }] },
  { name: '02-home-dashboard', hash: '#/', steps: [{ wait: 2500 }, { waitText: 'Bom dia' }, { shot: '02-home-dashboard-rolagem-meio', scroll: 0.5 }, { shot: '02-home-dashboard-rolagem-fim', scroll: 1 }] },
  { name: '03-menu-novo', hash: '#/', steps: [{ wait: 1500 }, { waitText: 'Bom dia' }, { click: 'Novo', in: 'button' }, { wait: 700 }] },
  { name: '03-notificacoes', hash: '#/', steps: [{ wait: 1500 }, { waitText: 'Bom dia' }, { clickSel: 'button[aria-label="Notificações"]' }, { wait: 800 }] },
  { name: '03-monitor-agentes', hash: '#/', steps: [{ wait: 1500 }, { waitText: 'Bom dia' }, { clickSel: 'button[title^="Monitor de agentes"]' }, { wait: 800 }] },
  { name: '03-menu-conta', hash: '#/', steps: [{ wait: 1500 }, { waitText: 'Bom dia' }, { clickSel: 'button[aria-label="Abrir configurações"], button[aria-haspopup="menu"][aria-label^="Conta"]' }, { wait: 800 }] },
  { name: '03-busca-global', hash: '#/', steps: [{ wait: 1500 }, { waitText: 'Bom dia' }, { clickSel: 'input[placeholder="Buscar projetos e canais"]' }, { type: 'a' }, { wait: 900 }] },
  { name: '03-sidebar-recolhida', hash: '#/', steps: [{ wait: 1500 }, { waitText: 'Bom dia' }, { clickSel: 'button[aria-label="Recolher menu"]' }, { wait: 800 }] },
  { name: '03-tooltip-sidebar', hash: '#/', steps: [{ wait: 1500 }, { waitText: 'Bom dia' }, { hoverSel: 'a[href="#/musica/clipe-ia"]' }, { wait: 900 }] },
  { name: '03-chat-atlas', hash: '#/', steps: [{ wait: 1500 }, { waitText: 'Bom dia' }, { clickSel: 'button[aria-label="Falar com o Atlas"]' }, { wait: 1200 }] },

  // Hub (Clipe com IA)
  { name: '10-hub-producoes-grade', hash: '#/musica/clipe-ia', steps: [{ wait: 2500 }, { waitText: 'Festa no Céu' }, { shot: '10-hub-producoes-grade-rolagem', scroll: 1 }] },
  { name: '10-hub-producoes-lista', hash: '#/musica/clipe-ia', steps: [{ wait: 2000 }, { click: 'Lista', in: 'button' }, { wait: 900 }] },
  { name: '11-hub-vazio', query: 'audit=empty', hash: '#/musica/clipe-ia', steps: [{ wait: 2000 }] },
  { name: '11-hub-carregando', query: 'audit=loading', hash: '#/musica/clipe-ia', steps: [{ wait: 1500 }, { waitText: 'Carregando suas produções' }] },
  { name: '11-hub-erro', query: 'audit=error', hash: '#/musica/clipe-ia', steps: [{ wait: 2000 }, { waitText: 'Não foi possível carregar' }] },

  // Nova produção (assistente em 4 etapas)
  { name: '12-nova-producao-1-musica', hash: '#/musica/clipe-ia', steps: [{ wait: 2000 }, { click: 'Nova produção', in: 'button' }, { wait: 1200 }] },
  { name: '12-nova-producao-2-direcao', hash: '#/musica/clipe-ia', steps: [{ wait: 2000 }, { click: 'Nova produção', in: 'button' }, { wait: 1000 }, { typeSel: 'input[placeholder^="Ex.: Abba"]', text: 'Auditoria visual' }, { click: 'Continuar', in: 'button' }, { wait: 900 }] },
  { name: '12-nova-producao-3-provedores', hash: '#/musica/clipe-ia', steps: [{ wait: 2000 }, { click: 'Nova produção', in: 'button' }, { wait: 1000 }, { typeSel: 'input[placeholder^="Ex.: Abba"]', text: 'Auditoria visual' }, { click: 'Continuar', in: 'button' }, { wait: 600 }, { click: 'Continuar', in: 'button' }, { wait: 900 }, { shot: '12-nova-producao-3-provedores-rolagem', scrollSel: '[role="dialog"] .overflow-y-auto', scroll: 1 }] },
  { name: '12-nova-producao-4-resumo', hash: '#/musica/clipe-ia', steps: [{ wait: 2000 }, { click: 'Nova produção', in: 'button' }, { wait: 1000 }, { typeSel: 'input[placeholder^="Ex.: Abba"]', text: 'Auditoria visual' }, { click: 'Continuar', in: 'button' }, { wait: 600 }, { click: 'Continuar', in: 'button' }, { wait: 600 }, { click: 'Continuar', in: 'button' }, { wait: 900 }] },

  // Etapa 3: Novo → Nova produção abre o assistente direto do menu
  { name: '13-novo-menu-nova-producao', hash: '#/', steps: [{ wait: 1500 }, { waitText: 'Bom dia' }, { click: 'Novo', in: 'button' }, { wait: 700 }, { click: 'Nova produção', in: '[role=menuitem]' }, { wait: 1500 }, { waitText: 'Música e artista' }] },

  // Workspace — produção real "A Morte Perdeu o Trono"
  { name: '20-ws-visao-geral', hash: ws(RUN.morte), steps: [{ wait: 3000 }, { waitText: 'A Morte Perdeu o Trono' }, { shot: '20-ws-visao-geral-rolagem-meio', scroll: 0.5 }, { shot: '20-ws-visao-geral-rolagem-fim', scroll: 1 }] },
  { name: '21-ws-analise-musical', hash: ws(RUN.morte), steps: [{ wait: 2500 }, { waitText: 'A Morte Perdeu o Trono' }, ...mod('Análise Musical'), { shot: '21-ws-analise-musical-rolagem', scroll: 1 }] },
  { name: '22-ws-direcao-criativa-conceitos', hash: ws(RUN.morte), steps: [{ wait: 2500 }, { waitText: 'A Morte Perdeu o Trono' }, ...mod('Direção Criativa'), { shot: '22-ws-direcao-criativa-rolagem', scroll: 1 }] },
  { name: '23-ws-referencias-biblia-visual', hash: ws(RUN.morte), steps: [{ wait: 2500 }, { waitText: 'A Morte Perdeu o Trono' }, ...mod('Referências Visuais'), { shot: '23-ws-referencias-rolagem', scroll: 1 }] },
  { name: '24-ws-storyboard', hash: ws(RUN.morte), steps: [{ wait: 2500 }, { waitText: 'A Morte Perdeu o Trono' }, ...mod('Storyboard'), { shot: '24-ws-storyboard-rolagem', scroll: 1 }] },
  { name: '25-ws-producao-midia', hash: ws(RUN.morte), steps: [{ wait: 2500 }, { waitText: 'A Morte Perdeu o Trono' }, ...mod('Produção de Mídia'), { shot: '25-ws-producao-midia-rolagem', scroll: 1 }] },
  { name: '26-ws-edicao-timeline', hash: ws(RUN.morte), steps: [{ wait: 2500 }, { waitText: 'A Morte Perdeu o Trono' }, { eval: 'tabStrip(1)' }, ...mod('Edição'), { shot: '26-ws-edicao-rolagem', scroll: 1 }] },
  { name: '27-ws-exportacao', hash: ws(RUN.morte), steps: [{ wait: 2500 }, { waitText: 'A Morte Perdeu o Trono' }, { eval: 'tabStrip(1)' }, ...mod('Exportação'), { shot: '27-ws-exportacao-rolagem', scroll: 1 }] },
  { name: '28-ws-configuracoes-producao', hash: ws(RUN.morte), steps: [{ wait: 2500 }, { waitText: 'A Morte Perdeu o Trono' }, { click: 'Configurações', in: 'button' }, { wait: 1200 }, { shot: '28-ws-configuracoes-producao-rolagem', scrollSel: '[role="dialog"] .overflow-y-auto', scroll: 1 }] },
  { name: '29-ws-erro-acao-somente-leitura', hash: ws(RUN.morte), steps: [{ wait: 2500 }, { click: 'Retomar', in: 'button' }, { wait: 1200 }] },
  { name: '29-ws-carregando', query: 'audit=loading', hash: ws(RUN.morte), steps: [{ wait: 1500 }, { waitText: 'Abrindo a produção' }] },
  { name: '29-ws-erro-carregar', query: 'audit=error', hash: ws(RUN.morte), steps: [{ wait: 2000 }, { waitText: 'Não foi possível abrir' }] },
  { name: '30-ws2-primeiro-choro-visao-geral', hash: ws(RUN.choro), steps: [{ wait: 3000 }] },
  { name: '30-ws2-primeiro-choro-referencias', hash: ws(RUN.choro), steps: [{ wait: 2500 }, { waitText: 'O Primeiro Choro do Rei' }, ...mod('Referências Visuais')] },

  // Demais áreas
  { name: '40-musica-projetos', hash: '#/musica', steps: [{ wait: 2000 }] },
  { name: '40-musica-faixas-cortes', hash: '#/musica/faixas', steps: [{ wait: 2000 }] },
  { name: '40-musica-capas', hash: '#/musica/capas', steps: [{ wait: 2000 }] },
  { name: '40-musica-prompts', hash: '#/musica/prompts', steps: [{ wait: 2000 }] },
  { name: '40-musica-flow', hash: '#/musica/flow', steps: [{ wait: 2500 }] },
  { name: '40-musica-lipsync', hash: '#/musica/lipsync', steps: [{ wait: 2000 }] },
  { name: '41-canais', hash: '#/canais', steps: [{ wait: 2000 }, { waitText: 'Daniel de Jesus' }] },
  { name: '41-canais-agenda', hash: '#/canais/agenda', steps: [{ waitText: 'Vídeos agendados' }, { wait: 800 }] },
  { name: '41-biblioteca-artista-identidade', hash: '#/canais', steps: [{ wait: 1500 }, { click: 'Identidade Visual', in: 'button' }, { wait: 3000 }, { shot: '41-biblioteca-artista-identidade-rolagem', scroll: 1 }] },
  { name: '42-editor-projetos', hash: '#/editor', steps: [{ wait: 2000 }] },
  { name: '42-shorts', hash: '#/shorts', steps: [{ wait: 2000 }] },
  { name: '42-ideias', hash: '#/ideias', steps: [{ wait: 2000 }] },
  { name: '42-tarefas', hash: '#/tarefas', steps: [{ wait: 5000 }] },
  { name: '42-equipe-chat', hash: '#/equipe', steps: [{ wait: 5000 }] },
  { name: '42-financeiro', hash: '#/financeiro', steps: [{ wait: 2000 }] },
  { name: '50-configuracoes', hash: '#/configuracoes', steps: [{ waitText: 'Conta e preferências' }, { wait: 800 }] },
  { name: '50-configuracoes-ia', hash: '#/configuracoes?secao=ia', steps: [{ waitText: 'Assistentes de IA' }, { wait: 800 }] },
  { name: '50-configuracoes-flow', hash: '#/configuracoes?secao=flow', steps: [{ waitText: 'Atlas Flow' }, { wait: 800 }] },
  // Etapa 6: seção Avançado aberta por link direto
  { name: '50-configuracoes-avancado', hash: '#/configuracoes?secao=avancado', steps: [{ wait: 2000 }, { waitText: 'ComfyUI (RunPod)' }, { wait: 800 }] },
  { name: '51-tour-produto', query: 'first=1', hash: '#/configuracoes', steps: [{ wait: 1500 }, { eval: "localStorage.setItem('atlas.premiere.v2.0','1')" }, { eval: 'location.reload()' }, { wait: 3500 }] },
]


/** Etapa 2 — catálogo vivo do Atlas Noir (`--set catalog`, sempre nas 4 resoluções). */
const CATALOG_PATH = 'scripts/visual-renaissance/catalog/index.html'
const CATALOG_SCENES = [
  { name: 'c01-catalogo-topo', path: CATALOG_PATH, query: 'x=1', hash: '', steps: [{ wait: 1500 }, { waitText: 'Atlas Noir' }, { wait: 600 }] },
  ...['paleta', 'tipografia', 'botoes', 'status', 'paineis', 'estados', 'midia', 'movimento'].map((id, i) => ({
    name: `c${String(i + 2).padStart(2, '0')}-catalogo-${id}`,
    path: CATALOG_PATH,
    query: 'x=1',
    hash: `#${id}`,
    steps: [{ wait: 1500 }, { waitText: 'Atlas Noir' }, { wait: 900 }],
  })),
  { name: 'c10-catalogo-dialogo', path: CATALOG_PATH, query: 'open=dialog', hash: '', steps: [{ wait: 1500 }, { waitText: 'Nova produção' }, { wait: 900 }] },
  { name: 'c11-catalogo-gaveta', path: CATALOG_PATH, query: 'open=drawer', hash: '', steps: [{ wait: 1500 }, { waitText: 'Configurações da produção' }, { wait: 900 }] },
]

/** Telas-chave repetidas em todas as resoluções (matriz de responsividade). */
const MATRIX_SCENES = ['02-home-dashboard', '10-hub-producoes-grade', '12-nova-producao-1-musica', '20-ws-visao-geral', '23-ws-referencias-biblia-visual', '24-ws-storyboard', '25-ws-producao-midia', '50-configuracoes']

const HELPERS = `
window.__audit = {
  visible(el){ const r=el.getBoundingClientRect(); const s=getComputedStyle(el); return r.width>0&&r.height>0&&s.visibility!=='hidden'&&s.display!=='none' },
  byText(text, sel){ const nodes=[...document.querySelectorAll(sel||'button,a,[role=tab],[role=button],[role=menuitem],label')].filter(this.visible);
    const norm=(t)=>(t||'').replace(/\\s+/g,' ').trim();
    return nodes.find(n=>norm(n.innerText)===text) || nodes.find(n=>norm(n.innerText).startsWith(text)) || nodes.find(n=>norm(n.innerText).includes(text)) || nodes.find(n=>(n.getAttribute('aria-label')||'').includes(text)) },
  scroller(sel){ if(sel){ const el=[...document.querySelectorAll(sel)].filter(e=>e.scrollHeight>e.clientHeight+4).sort((a,b)=>b.clientHeight-a.clientHeight)[0]; if(el) return el }
    const all=[...document.querySelectorAll('*')].filter(e=>{const s=getComputedStyle(e);return /(auto|scroll)/.test(s.overflowY)&&e.scrollHeight>e.clientHeight+4&&this.visible(e)});
    return all.sort((a,b)=>b.clientWidth*b.clientHeight-a.clientWidth*a.clientHeight)[0]||document.scrollingElement },
  /** O shell é overflow:hidden; scrollIntoView/focus podem deslocá-lo e esconder a barra superior. */
  resetShell(){ [document.scrollingElement, document.body, document.getElementById('root'), document.querySelector('.atlas-shell')].forEach(e=>{ if(e){ e.scrollTop=0; e.scrollLeft=0 } });
    let n=document.querySelector('.atlas-shell main'); while(n){ const s=getComputedStyle(n); if(s.overflowY==='hidden'&&n.scrollTop) n.scrollTop=0; n=n.parentElement } },
  setInput(el, value){ const proto=el.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(proto,'value').set.call(el,value); el.dispatchEvent(new Event('input',{bubbles:true})) },
};
window.tabStrip=(f)=>{ const t=[...document.querySelectorAll('*')].find(e=>e.scrollWidth>e.clientWidth+20&&/Visão Geral/.test(e.innerText||'')&&e.clientHeight<90); if(t) t.scrollLeft=f*t.scrollWidth; return !!t };
window.openFirstChannelIdentity=()=>{ const a=[...document.querySelectorAll('a[href^="#/canais/"]')].map(a=>a.getAttribute('href')).find(h=>/^#\\/canais\\/[^/]+$/.test(h)&&!/agenda|publicados/.test(h)); if(a) location.hash=a.slice(1)+'/identidade'; return a };
true`

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function runStep(win, step, log) {
  const wc = win.webContents
  const js = (code) => wc.executeJavaScript(code, true)
  if (step.wait) return sleep(step.wait)
  if (step.waitText) {
    for (let t = 0; t < 30; t++) {
      if (await js(`document.body.innerText.includes(${JSON.stringify(step.waitText)})`)) return sleep(400)
      await sleep(500)
    }
    return log.push(`texto não apareceu: ${step.waitText}`)
  }
  if (step.click || step.clickSel) {
    const finder = step.click
      ? `__audit.byText(${JSON.stringify(step.click)}, ${JSON.stringify(step.in ? `${step.in},[role=tab]` : '')}||undefined)`
      : `[...document.querySelectorAll(${JSON.stringify(step.clickSel)})].find(__audit.visible)`
    // Clique real (mouseDown/mouseUp no centro do elemento): componentes que abrem em pointerdown também respondem.
    // espera ativa: sob carga (várias janelas, 4K) a página pode levar mais que a espera fixa
    let rect = null
    for (let t = 0; t < 24 && !rect; t++) {
      rect = await js(`(()=>{const el=${finder}; if(!el) return null; el.scrollIntoView({block:'nearest',inline:'nearest'}); __audit.resetShell(); const r=el.getBoundingClientRect(); return {x:Math.round(r.x+r.width/2), y:Math.round(r.y+r.height/2), w:innerWidth, h:innerHeight}})()`)
      if (!rect) await sleep(500)
    }
    if (!rect) return log.push(`não encontrado: ${step.click ?? step.clickSel}`)
    if (rect.x < 0 || rect.y < 0 || rect.x > rect.w || rect.y > rect.h) {
      await js(`(()=>{const el=${finder}; el && el.click()})()`)
      return log.push(`fora da área visível, usado el.click(): ${step.click ?? step.clickSel}`)
    }
    wc.sendInputEvent({ type: 'mouseMove', x: rect.x, y: rect.y })
    wc.sendInputEvent({ type: 'mouseDown', x: rect.x, y: rect.y, button: 'left', clickCount: 1 })
    wc.sendInputEvent({ type: 'mouseUp', x: rect.x, y: rect.y, button: 'left', clickCount: 1 })
    return
  }
  if (step.typeSel) {
    let ok = false
    for (let t = 0; t < 24 && !ok; t++) {
      ok = await js(`(()=>{const el=[...document.querySelectorAll(${JSON.stringify(step.typeSel)})].filter(__audit.visible).find(e=>e.type!=='range'&&e.type!=='checkbox'&&e.type!=='radio'); if(!el) return false; el.focus({preventScroll:true}); __audit.setInput(el, ${JSON.stringify(step.text)}); return true})()`)
      if (!ok) await sleep(500)
    }
    if (!ok) log.push(`campo não encontrado: ${step.typeSel}`)
    return
  }
  if (step.type) {
    for (const ch of step.type) wc.sendInputEvent({ type: 'char', keyCode: ch })
    return
  }
  if (step.key) {
    wc.sendInputEvent({ type: 'keyDown', keyCode: step.key })
    wc.sendInputEvent({ type: 'keyUp', keyCode: step.key })
    return
  }
  if (step.hover || step.hoverSel) {
    const rect = await js(`(()=>{const el=${step.hoverSel ? `document.querySelector(${JSON.stringify(step.hoverSel)})` : `__audit.byText(${JSON.stringify(step.hover)})`}; if(!el) return null; const r=el.getBoundingClientRect(); return {x:Math.round(r.x+r.width/2), y:Math.round(r.y+r.height/2)}})()`)
    if (!rect) return log.push(`hover não encontrado: ${step.hover ?? step.hoverSel}`)
    wc.sendInputEvent({ type: 'mouseMove', x: rect.x - 30, y: rect.y })
    await sleep(80)
    wc.sendInputEvent({ type: 'mouseMove', x: rect.x, y: rect.y })
    return
  }
  if (step.eval) {
    await js(step.eval).catch((e) => log.push(`eval falhou: ${step.eval}: ${e.message}`))
    return
  }
  if (step.scroll !== undefined && !step.shot) {
    await js(`(()=>{const s=__audit.scroller(${JSON.stringify(step.scrollSel ?? '')}); s.scrollTop=${step.scroll}*(s.scrollHeight-s.clientHeight)})()`)
  }
}

async function capture(win, file) {
  const wc = win.webContents
  await wc.executeJavaScript('window.__audit && __audit.resetShell()', true).catch(() => undefined)
  wc.invalidate()
  await sleep(350)
  const img = await wc.capturePage()
  fs.writeFileSync(file, img.toJPEG(88))
  return img.getSize()
}

let sceneCounter = 0

async function runScene(scene, sizeKey, manifest) {
  const [w, h] = SIZES[sizeKey]
  const win = new BrowserWindow({
    width: w,
    height: h,
    useContentSize: true,
    show: false,
    backgroundColor: '#0d1218',
    // partição própria em memória por cena: localStorage/sessionStorage não vazam de uma cena para outra
    webPreferences: { offscreen: true, contextIsolation: true, sandbox: true, backgroundThrottling: false, partition: `audit-${++sceneCounter}` },
  })
  win.webContents.setFrameRate(30)
  win.setContentSize(w, h)
  const log = []
  const consoleErrors = []
  win.webContents.on('console-message', (event) => {
    const { level, message } = event
    if ((level === 'error' || level === 3) && !/React DevTools|\[vite\]/.test(message)) consoleErrors.push(message.slice(0, 300))
  })
  const url = `${BASE}${scene.path ?? ''}?${scene.query ?? 'first=0&audit=real'}${scene.hash}`
  await win.loadURL(url)
  if (APP_ZOOM) win.webContents.setZoomFactor(layoutZoomFactor(w))
  await win.webContents.executeJavaScript(HELPERS, true)
  const shots = []
  for (const step of scene.steps) {
    if (step.shot) {
      await win.webContents.executeJavaScript(`(()=>{const s=__audit.scroller(${JSON.stringify(step.scrollSel ?? '')}); s.scrollTop=${step.scroll ?? 0}*(s.scrollHeight-s.clientHeight)})()`, true).catch(() => undefined)
      await sleep(700)
      const file = path.join(OUT, sizeKey, `${step.shot}.jpg`)
      const size = await capture(win, file)
      shots.push({ file: path.relative(OUT, file).replace(/\\/g, '/'), size })
      continue
    }
    await runStep(win, step, log)
    if (step.eval === 'location.reload()') await win.webContents.executeJavaScript(HELPERS, true).catch(() => undefined)
  }
  // a captura principal sai antes das capturas de rolagem: refaz o topo
  if (scene.steps.some((s) => s.shot)) {
    await win.webContents.executeJavaScript(`(()=>{const s=__audit.scroller(); s.scrollTop=0})()`, true).catch(() => undefined)
    await sleep(500)
  }
  const file = path.join(OUT, sizeKey, `${scene.name}.jpg`)
  const size = await capture(win, file)
  shots.unshift({ file: path.relative(OUT, file).replace(/\\/g, '/'), size })
  manifest.push({ scene: scene.name, viewport: `${w}x${h}`, url: url.replace(BASE, '/'), shots, log, consoleErrors: [...new Set(consoleErrors)].slice(0, 8) })
  win.destroy()
}

// Cada cena abre e fecha a própria janela: o app não pode encerrar quando a última fecha.
app.on('window-all-closed', () => undefined)

app.whenReady().then(async () => {
  const guard = (ses) =>
    ses.webRequest.onBeforeRequest((details, cb) => cb({ cancel: !ALLOWED.some((re) => re.test(details.url)) }))
  guard(session.defaultSession)
  app.on('session-created', guard)
  for (const k of Object.keys(SIZES)) fs.mkdirSync(path.join(OUT, k), { recursive: true })
  const manifest = []
  const prefixes = ONLY ? ONLY.split(',') : null
  const pool = SET === 'catalog' ? CATALOG_SCENES : SCENES
  const selected = pool.filter((s) => !prefixes || prefixes.some((p) => s.name.startsWith(p)))
  for (const scene of selected) {
    const sizes = SET === 'catalog' || (MATRIX && MATRIX_SCENES.includes(scene.name)) ? ['hd', 'fhd', 'qhd', 'uhd'] : ['fhd']
    for (const sizeKey of sizes) {
      try {
        await runScene(scene, sizeKey, manifest)
        console.log('ok', sizeKey, scene.name)
      } catch (e) {
        console.log('FALHOU', sizeKey, scene.name, e.message)
        manifest.push({ scene: scene.name, viewport: sizeKey, error: e.message })
      }
    }
  }
  const manifestPath = path.join(OUT, ONLY ? `manifest-${ONLY.replace(/,/g, '_')}.json` : 'manifest.json')
  fs.writeFileSync(manifestPath, JSON.stringify({ capturedAt: new Date().toISOString(), electron: process.versions.electron, chrome: process.versions.chrome, scenes: manifest }, null, 1))
  app.on('quit', () => {
    try {
      fs.rmSync(tmpProfile, { recursive: true, force: true })
    } catch {
      /* o Chromium ainda segura arquivos do perfil temporário; fica em %TEMP% */
    }
  })
  app.quit()
})
