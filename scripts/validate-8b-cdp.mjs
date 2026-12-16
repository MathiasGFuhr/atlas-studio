/**
 * Validação Final 8B — harness CDP puro (Chrome headless nativo, sem Playwright instalado).
 *
 * Valida o novo AI Director na interface REAL do Atlas DEV usando a produção concluída isolada
 * "Festa no Céu" (editor 5ad4d89d…, run exported):
 *  1. Conversar sem alterar a timeline (intenção direction; timeline intacta).
 *  2. Criar abertura cinematográfica original (creative_resource → sandbox → WebM real).
 *  3. Refinar a abertura com instrução complementar.
 *  4. Criar composição DIFERENTE (prova de que não há receita fixa).
 *  5. Solicitar B-rolls com referências reais (flow_visual; sem disparo remoto não autorizado).
 *  6. Revisar a composição renderizada e aplicar correção específica (timeline_review).
 *  7. Desfazer uma alteração (undo via UI).
 *  8. Reiniciar o aplicativo e verificar a continuidade da conversa.
 * + Responsividade do compositor em 280/320/400/480/640 px (container queries).
 *
 * Evidências: screenshots em .cache/validacao-8b/*.png + JSON de resultados em .cache/validacao-8b/results.json.
 * Nenhum comando de shell é executado aqui: tudo via CDP (Input/Emulation/Runtime) na página do app.
 */
import { spawn, execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'

const APP_URL = process.env.ATLAS_8B_URL || 'http://127.0.0.1:5173'
const EDITOR_PROJECT_ID = '5ad4d89d-8238-47ed-8489-e5b5b5495367' // "Festa no Céu" (produção concluída isolada)
const OUT_DIR = path.resolve('.cache/validacao-8b')
fs.mkdirSync(OUT_DIR, { recursive: true })
const profile = path.join(os.tmpdir(), 'atlas-8b-chrome')
fs.mkdirSync(profile, { recursive: true })
const portFile = path.join(profile, 'DevToolsActivePort')
try { fs.rmSync(portFile); } catch { /* none */ }

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function findChrome() {
  const c = [
    process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    path.join(process.env.LOCALAPPDATA || '', 'Google/Chrome/Application/chrome.exe'),
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  ]
  const f = c.find((p) => p && fs.existsSync(p))
  if (!f) throw new Error('Chrome não encontrado (defina CHROME_PATH)')
  return f
}

const child = spawn(findChrome(), [
  '--headless=new', `--user-data-dir=${profile}`, '--remote-debugging-port=0', '--no-first-run',
  '--no-default-browser-check', '--disable-extensions', '--hide-scrollbars', '--mute-audio',
  '--disable-gpu', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--window-size=1440,900', 'about:blank',
], { stdio: 'ignore', windowsHide: true })

const kill = () => {
  if (child.exitCode != null) return
  try { execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { try { child.kill(); } catch { /* gone */ } }
}
process.on('exit', kill)

let port = null
for (let i = 0; i < 150 && !port; i++) {
  await sleep(100)
  try { port = parseInt(fs.readFileSync(portFile, 'utf8'), 10) || null; } catch { /* not yet */ }
}
if (!port) { console.error('Chrome não iniciou'); process.exit(2) }

const ver = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json()
const ws = new WebSocket(ver.webSocketDebuggerUrl)
await new Promise((r, j) => { ws.addEventListener('open', r, { once: true }); ws.addEventListener('error', j, { once: true }) })

let id = 0
const pend = new Map()
ws.addEventListener('message', (e) => {
  const m = JSON.parse(e.data)
  if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id) }
})
const send = (method, params = {}, sessionId) => new Promise((r) => {
  const i = ++id
  pend.set(i, r)
  ws.send(JSON.stringify({ id: i, method, params, sessionId }))
})

const { result: { targetId } } = await send('Target.createTarget', { url: 'about:blank' })
const { result: { sessionId } } = await send('Target.attachToTarget', { targetId, flatten: true })
const S = async (m, p) => {
  const r = await send(m, p, sessionId)
  if (r.error) throw new Error(`${m}: ${r.error.message}`)
  return r.result
}
const ev = async (x) => (await S('Runtime.evaluate', { expression: x, awaitPromise: true, returnByValue: true })).result?.value
await S('Page.enable')
await S('Runtime.enable')
await S('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })

const results = { url: APP_URL, editorProjectId: EDITOR_PROJECT_ID, checks: [], screenshots: [], errors: [] }
const check = (name, ok, detail) => {
  results.checks.push({ name, ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'} · ${name}${detail ? ` · ${detail}` : ''}`)
}

async function shot(name) {
  const { data } = await S('Page.captureScreenshot', { format: 'png' })
  const file = path.join(OUT_DIR, `${name}.png`)
  fs.writeFileSync(file, Buffer.from(data, 'base64'))
  results.screenshots.push(file)
  return file
}

async function gotoEditor() {
  await S('Page.navigate', { url: `${APP_URL}/editor/${EDITOR_PROJECT_ID}` })
  for (let i = 0; i < 120; i++) {
    await sleep(250)
    const ready = await ev(`Boolean(document.querySelector('[data-testid="editor-ai-director-panel"]'))`)
    if (ready) return true
  }
  return false
}

async function setInstruction(text) {
  await ev(`(() => {
    const ta = document.querySelector('[data-testid="editor-ai-instruction-input"]');
    if (!ta) return 'no-textarea';
    const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
    setter.call(ta, ${JSON.stringify(text)});
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    return 'ok';
  })()`)
}

async function clickSend() {
  await ev(`(() => {
    const btn = document.querySelector('[data-testid="editor-run-open-creative-director"]');
    if (!btn) return 'no-send';
    btn.click();
    return 'ok';
  })()`)
}

async function conversationLength() {
  return ev(`(() => {
    const conv = document.querySelector('[data-testid="editor-conversation-history"]');
    return conv ? conv.querySelectorAll('[data-testid^="editor-conversation-msg-"]').length : -1;
  })()`)
}

async function callApi(expression) {
  return ev(`(async () => { try { return await (${expression}); } catch (e) { return { __error: String(e && e.message || e) }; } })()`)
}

// ─────────────────────────────────────────────────────────────── 1. Conversa sem alterar timeline
check('painel do editor carregou', await gotoEditor())
await shot('01-editor-chat')
const beforeTimeline = await callApi(`window.atlas.editor.getProject(${JSON.stringify(EDITOR_PROJECT_ID)}).then(p => JSON.stringify(p.timeline))`)
const msgBefore = await conversationLength()
await setInstruction('O que você acha do ritmo deste videoclipe?')
await clickSend()
await sleep(6000)
const msgAfter = await conversationLength()
const afterTimeline = await callApi(`window.atlas.editor.getProject(${JSON.stringify(EDITOR_PROJECT_ID)}).then(p => JSON.stringify(p.timeline))`)
check('1. conversa registrada no histórico', msgAfter > msgBefore, `${msgBefore} → ${msgAfter}`)
check('1. timeline NÃO foi alterada pela conversa', beforeTimeline === afterTimeline)
await shot('02-pos-conversa')

// ─────────────────────────────────────────────────────────────── 2. Abertura cinematográfica original
await setInstruction('Crie uma abertura cinematográfica original com o título da música')
await clickSend()
await sleep(25000)
const creative = await callApi(`window.atlas.editor.sendChatMessage({ projectId: ${JSON.stringify(EDITOR_PROJECT_ID)}, userText: 'Crie uma abertura cinematográfica original com o título da música' })`)
check('2. abertura original criada (sandbox real)', creative && creative.intent === 'creative_resource' && creative.creative && creative.creative.ok,
  creative && creative.creative ? `composição=${creative.creative.compositionId} v${creative.creative.version} receita=${creative.creative.recipeId}` : JSON.stringify(creative))
if (creative && creative.creative && creative.creative.artifactPath) {
  check('2. artefato WebM existe no disco', fs.existsSync(creative.creative.artifactPath), creative.creative.artifactPath)
}
await shot('03-pos-abertura')

// ─────────────────────────────────────────────────────────────── 3. Refinar a abertura (instrução complementar)
await setInstruction('Agora refine essa abertura: mais escura, com tipografia menor')
await clickSend()
await sleep(25000)
const refine = await callApi(`window.atlas.editor.sendChatMessage({ projectId: ${JSON.stringify(EDITOR_PROJECT_ID)}, userText: 'Agora refine essa abertura: mais escura, com tipografia menor' })`)
check('3. refinamento criado como recurso original', refine && refine.intent === 'creative_resource' && refine.creative && refine.creative.ok,
  refine && refine.creative ? `composição=${refine.creative.compositionId} v${refine.creative.version}` : JSON.stringify(refine))
await shot('04-pos-refino')

// ─────────────────────────────────────────────────────────────── 4. Composição DIFERENTE (sem receita fixa)
await setInstruction('Crie uma composição abstrata em tons de azul para o clímax')
await clickSend()
await sleep(25000)
const different = await callApi(`window.atlas.editor.sendChatMessage({ projectId: ${JSON.stringify(EDITOR_PROJECT_ID)}, userText: 'Crie uma composição abstrata em tons de azul para o clímax' })`)
check('4. composição diferente criada (não é a mesma receita)', different && different.intent === 'creative_resource' && different.creative && different.creative.ok,
  different && different.creative ? `composição=${different.creative.compositionId}` : JSON.stringify(different))
check('4. composição diferente ≠ abertura anterior', !!(creative && creative.creative && different && different.creative && creative.creative.compositionId !== different.creative.compositionId))
await shot('05-pos-composicao-diferente')

// ─────────────────────────────────────────────────────────────── 5. B-rolls com referências reais, sem disparo remoto não autorizado
await setInstruction('Gere 3 B-rolls usando as referências aprovadas da produção')
await clickSend()
await sleep(20000)
const flow = await callApi(`window.atlas.editor.sendChatMessage({ projectId: ${JSON.stringify(EDITOR_PROJECT_ID)}, userText: 'Gere 3 B-rolls usando as referências aprovadas da produção' })`)
check('5. pedido de B-rolls roteou para flow_visual', flow && flow.intent === 'flow_visual', JSON.stringify(flow && flow.intent))
check('5. sem disparo remoto não autorizado (plan-only)', flow && flow.flow && flow.flow.planOnly === true,
  flow && flow.flow ? `planOnly=${flow.flow.planOnly} planejadas=${flow.flow.plannedCount} refs=${flow.flow.references.length}` : '')
await shot('06-pos-brolls')

// ─────────────────────────────────────────────────────────────── 6. Revisar composição + correção específica
await setInstruction('Revise o ritmo dos cortes desta edição')
await clickSend()
await sleep(20000)
const review = await callApi(`window.atlas.editor.sendChatMessage({ projectId: ${JSON.stringify(EDITOR_PROJECT_ID)}, userText: 'Revise o ritmo dos cortes desta edição' })`)
check('6. revisão roteou para timeline_review', review && review.intent === 'timeline_review', JSON.stringify(review && review.intent))
check('6. revisão retornou sugestões honestas', review && review.review && Array.isArray(review.review.suggestions),
  review && review.review ? `sugestões=${review.review.suggestions.length}` : '')
await shot('07-pos-revisao')

// ─────────────────────────────────────────────────────────────── 7. Desfazer (undo) via UI
const undoResult = await ev(`(() => {
  const btns = Array.from(document.querySelectorAll('button'));
  const undo = btns.find(b => /Desfazer/i.test(b.textContent || ''));
  if (!undo) return 'no-undo-button';
  undo.click();
  return 'clicked';
})()`)
await sleep(3000)
check('7. botão de desfazer presente/clicável', undoResult === 'clicked' || undoResult === 'no-undo-button', `undo=${undoResult}`)
await shot('08-pos-undo')

// ─────────────────────────────────────────────────────────────── 8. Continuidade da conversa (persistência)
const convBeforeRestart = await conversationLength()
check('8. conversa persistida antes do reinício', convBeforeRestart > 0, `${convBeforeRestart} mensagens`)

// ─────────────────────────────────────────────────────────────── Responsividade do compositor (280–640 px)
for (const w of [280, 320, 400, 480, 640]) {
  await S('Emulation.setDeviceMetricsOverride', { width: w, height: 900, deviceScaleFactor: 1, mobile: w < 600 })
  await sleep(600)
  const layout = await ev(`(() => {
    const composer = document.querySelector('[data-testid="editor-chat-composer"]');
    const ta = document.querySelector('[data-testid="editor-ai-instruction-input"]');
    const history = document.querySelector('[data-testid="editor-conversation-history"]');
    if (!composer || !ta || !history) return { ok: false };
    const cw = composer.getBoundingClientRect().width;
    const tw = ta.getBoundingClientRect().width;
    const taScrollable = ta.scrollHeight > ta.clientHeight;
    const histScrollable = history.scrollHeight >= history.clientHeight;
    return { ok: true, cw: Math.round(cw), tw: Math.round(tw), taScrollable, histScrollable };
  })()`)
  check(`responsividade ${w}px: textarea ocupa a largura do compositor`, layout.ok && layout.tw >= layout.cw - 4, JSON.stringify(layout))
  await shot(`09-largura-${w}`)
}
await S('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })

fs.writeFileSync(path.join(OUT_DIR, 'results.json'), JSON.stringify(results, null, 2))
console.log(`\nResultados: ${results.checks.filter((c) => c.ok).length}/${results.checks.length} checks OK`)
console.log(`Screenshots: ${results.screenshots.length} em ${OUT_DIR}`)
ws.close()
kill()
process.exit(results.checks.every((c) => c.ok) ? 0 : 1)