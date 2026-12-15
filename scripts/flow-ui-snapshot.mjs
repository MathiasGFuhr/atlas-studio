#!/usr/bin/env node
/**
 * Captura SOMENTE LEITURA da interface atual do Google Flow + erros recentes do FlowPilot/Atlas.
 *
 * Para que serve: quando o Google atualiza o Flow, os seletores do FlowPilot (e as regras selector-vN do
 * hook de compatibilidade do Atlas) deixam de casar. Este script registra a interface nova com evidência
 * objetiva (elementos, rótulos, menus abertos, capturas de tela) para escrever a próxima revisão de
 * compatibilidade sem chute.
 *
 * Garantias:
 *   - NÃO gera imagem nem vídeo, NÃO envia prompt, NÃO faz upload, NÃO consome crédito.
 *   - Só navega (home → projeto mais recente), abre menus/popovers e fecha com Escape.
 *   - Recusa rodar com o FlowPilot ativo (o perfil do Chrome fica travado e jobs podem estar em curso).
 *
 * Uso (PowerShell, na raiz do Atlas, com o Atlas e o FlowPilot fechados):
 *   node scripts/flow-ui-snapshot.mjs
 *   node scripts/flow-ui-snapshot.mjs --flowpilot-dir "C:\Projetos\FlowPilot" --project-url "https://labs.google/fx/tools/flow/project/..."
 *
 * Saída: pasta %TEMP%\atlas-flow-snapshot-<data> com snapshot.json, logs.json e capturas *.png.
 * O snapshot pode conter títulos de projetos, prompts antigos e o e-mail da conta exibidos na página.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'

const argv = process.argv.slice(2)
const arg = (name) => {
  const i = argv.indexOf(`--${name}`)
  return i >= 0 ? argv[i + 1] : undefined
}
const flag = (name) => argv.includes(`--${name}`)

const isWin = process.platform === 'win32'
const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local')
const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming')
const flowPilotDataDir = path.join(localAppData, 'FlowPilot')

const FLOW_START_URLS = [
  arg('url'),
  'https://labs.google/fx/tools/flow?hl=en',
  'https://flow.google.com/?hl=en',
].filter(Boolean)

/** Nunca clicar em nada que possa gerar, apagar, gastar ou publicar. */
const CLICK_DENYLIST =
  /\b(generate|create|send|submit|arrow_forward|arrow_upward|delete|remove|trash|upgrade|buy|subscribe|purchase|top ?up|add credits|sign ?out|log ?out|share|publish|download|extend|animate|upscale|regenerate|retry|confirm|ok|yes|continue|enviar|gerar|criar|excluir|apagar|comprar|sair)\b/i

/** Botões que provavelmente abrem menus de configuração (modelo, proporção, quantidade, modo, ingredientes). */
const PROBE_HINT =
  /(arrow_drop_down|expand_more|tune|settings|model|aspect|ratio|crop_|output|count|mode|image|video|agent|ingredient|add_2|\badd\b|frames?|reference|asset|nano|veo|imagen|banana|x[1-4]\b|16:9|9:16)/i

function candidatesFlowPilotDirs() {
  const explicit = arg('flowpilot-dir') || process.env.FLOWPILOT_DIR
  const list = explicit ? [explicit] : []
  const cwd = process.cwd()
  list.push(
    path.resolve(cwd, '..', 'FlowPilot'),
    path.resolve(cwd, '..', 'FlowPilot-v015'),
    'D:\\Projetos\\FlowPilot-v015',
    'D:\\Projetos\\FlowPilot',
    'C:\\Projetos\\FlowPilot-v015',
    'C:\\Projetos\\FlowPilot',
    path.join(appData, 'npm', 'node_modules', 'flowpilot-cli'),
    path.join(flowPilotDataDir, 'app'),
  )
  return list
}

function resolvePlaywright() {
  const tried = []
  for (const dir of candidatesFlowPilotDirs()) {
    if (!fs.existsSync(path.join(dir, 'package.json'))) continue
    const req = createRequire(path.join(dir, 'package.json'))
    for (const mod of ['playwright-core', 'playwright', 'patchright', 'patchright-core', 'rebrowser-playwright']) {
      try {
        const pw = req(mod)
        if (pw?.chromium) return { pw, mod, flowPilotDir: dir }
      } catch (e) {
        tried.push(`${dir} → ${mod}: ${String(e?.code ?? e?.message ?? e)}`)
      }
    }
  }
  // Fallback: Playwright instalado no próprio ambiente.
  for (const mod of ['playwright', 'playwright-core']) {
    try {
      const pw = createRequire(import.meta.url)(mod)
      if (pw?.chromium) return { pw, mod, flowPilotDir: null }
    } catch (e) {
      tried.push(`atlas → ${mod}: ${String(e?.code ?? e?.message ?? e)}`)
    }
  }
  throw new Error(`Playwright não encontrado (instalação do FlowPilot). Use --flowpilot-dir. Tentativas:\n${tried.join('\n')}`)
}

async function flowPilotIsRunning() {
  try {
    const res = await fetch('http://127.0.0.1:47820/health', { signal: AbortSignal.timeout(2000) })
    return res.ok
  } catch {
    return false
  }
}

function tailFile(file, maxLines) {
  try {
    const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/)
    return lines.slice(-maxLines)
  } catch {
    return null
  }
}

function newestFiles(dir, filter, count) {
  try {
    return fs
      .readdirSync(dir)
      .filter(filter)
      .map((name) => {
        const full = path.join(dir, name)
        return { full, name, mtime: fs.statSync(full).mtimeMs }
      })
      .sort((a, b) => b.mtime - a.mtime)
      .slice(0, count)
  } catch {
    return []
  }
}

/** Resumo dos jobs recentes do FlowPilot (somente erros/estado; nada é alterado). */
function collectFlowPilotJobs() {
  const jobsDir = path.join(flowPilotDataDir, 'jobs')
  const files = newestFiles(jobsDir, (n) => n.endsWith('.json'), 60)
  const out = []
  for (const f of files) {
    try {
      const job = JSON.parse(fs.readFileSync(f.full, 'utf8'))
      out.push({
        file: f.name,
        modifiedAt: new Date(f.mtime).toISOString(),
        status: job.status ?? null,
        kind: job.kind ?? job.type ?? job.mode ?? job.request?.mode ?? null,
        model: job.request?.model ?? job.model ?? null,
        error: job.error ?? job.lastError ?? job.failure ?? null,
        events: Array.isArray(job.events) ? job.events.slice(-12) : undefined,
        logs: Array.isArray(job.logs) ? job.logs.slice(-12) : undefined,
      })
    } catch (e) {
      out.push({ file: f.name, parseError: String(e?.message ?? e) })
    }
  }
  return { jobsDir, jobs: out }
}

function collectLogs() {
  const atlasLogsDirs = [
    path.join(appData, 'Atlas Studio', 'logs'),
    path.join(appData, 'atlas-studio', 'logs'),
    path.join(appData, 'Atlas Studio Beta', 'logs'),
  ]
  const atlas = []
  for (const dir of atlasLogsDirs) {
    for (const f of newestFiles(dir, (n) => /^atlas-\d{4}-\d{2}-\d{2}\.log$/.test(n), 1)) {
      const lines = tailFile(f.full, 4000) ?? []
      atlas.push({
        file: f.full,
        // Só eventos ligados ao Flow, à produção autônoma e a falhas — o resto é ruído.
        relevant: lines.filter((l) => /flow|flowpilot|autonomous|selftest|compat|scene_frame|broll|b-roll|error|failed|blocked/i.test(l)).slice(-1500),
      })
    }
  }
  return {
    flowPilotServiceLog: tailFile(path.join(flowPilotDataDir, 'logs', 'service-stdout.log'), 1500),
    flowPilotLogFiles: newestFiles(path.join(flowPilotDataDir, 'logs'), () => true, 10).map((f) => f.name),
    atlas,
    flowCompatDiagnostics: newestFiles(path.join(appData, 'Atlas Studio', 'flow-compat', 'diagnostics'), (n) => n.endsWith('.json'), 2).map(
      (f) => {
        try {
          return { file: f.name, content: JSON.parse(fs.readFileSync(f.full, 'utf8')) }
        } catch {
          return { file: f.name }
        }
      },
    ),
    flowPilotJobs: collectFlowPilotJobs(),
  }
}

/** Inventário estrutural da página (executa no navegador). */
function inventoryInPage(limit) {
  const visible = (el) => {
    const r = el.getBoundingClientRect()
    if (r.width < 2 || r.height < 2) return false
    const s = getComputedStyle(el)
    return s.visibility !== 'hidden' && s.display !== 'none' && Number(s.opacity) > 0.05
  }
  const text = (el) => (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 120)
  const customChain = (el) => {
    const chain = []
    let cur = el
    while (cur && chain.length < 6) {
      if (cur.tagName && cur.tagName.includes('-')) chain.push(cur.tagName.toLowerCase())
      cur = cur.parentElement
    }
    return chain
  }
  const attrs = (el) => {
    const out = {}
    for (const a of el.attributes) {
      if (a.name.startsWith('data-') || a.name.startsWith('aria-') || ['role', 'type', 'name', 'placeholder', 'id', 'href', 'title', 'contenteditable', 'jsname', 'disabled'].includes(a.name)) {
        out[a.name] = a.value.slice(0, 160)
      }
    }
    return out
  }
  const sel = [
    'button', 'a[href]', 'input', 'textarea', 'select', '[role]', '[contenteditable]', '[aria-label]',
    '[aria-haspopup]', '[data-testid]', '[jsname]', 'img[alt]', 'video',
  ].join(',')
  const seen = new Set()
  const items = []
  for (const el of document.querySelectorAll(sel)) {
    if (seen.has(el)) continue
    seen.add(el)
    const isVis = visible(el)
    if (!isVis && !el.matches('input[type=file]')) continue
    const r = el.getBoundingClientRect()
    items.push({
      tag: el.tagName.toLowerCase(),
      text: text(el),
      attrs: attrs(el),
      classes: (typeof el.className === 'string' ? el.className : '').split(/\s+/).filter(Boolean).slice(0, 8),
      custom: customChain(el),
      box: [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)],
      visible: isVis,
    })
    if (items.length >= limit) break
  }
  const customTags = {}
  for (const el of document.querySelectorAll('*')) {
    const t = el.tagName.toLowerCase()
    if (t.includes('-')) customTags[t] = (customTags[t] || 0) + 1
  }
  const overlays = [...document.querySelectorAll('[role=menu],[role=listbox],[role=dialog],[role=tooltip],[role=menuitem],[role=option],[class*=popover],[class*=menu],[class*=dialog]')]
    .filter(visible)
    .slice(0, 80)
    .map((el) => ({ tag: el.tagName.toLowerCase(), attrs: attrs(el), classes: String(el.className || '').split(/\s+/).slice(0, 6), text: text(el), custom: customChain(el) }))
  return {
    url: location.href,
    title: document.title,
    lang: document.documentElement.lang,
    viewport: [innerWidth, innerHeight],
    customTags,
    overlays,
    items,
  }
}

function safeName(s) {
  return String(s).replace(/[^a-z0-9_-]+/gi, '_').slice(0, 40)
}

async function main() {
  if (await flowPilotIsRunning()) {
    console.error(
      'O FlowPilot está ativo em 127.0.0.1:47820. Feche o Atlas e encerre o FlowPilot (confira %LOCALAPPDATA%\\FlowPilot\\jobs para não interromper gerações) antes de capturar.',
    )
    process.exit(2)
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const outDir = path.resolve(arg('out') || path.join(os.tmpdir(), `atlas-flow-snapshot-${stamp}`))
  fs.mkdirSync(outDir, { recursive: true })
  console.log(`Saída: ${outDir}`)

  fs.writeFileSync(path.join(outDir, 'logs.json'), JSON.stringify(collectLogs(), null, 2), 'utf8')
  console.log('Logs e jobs recentes coletados.')
  if (flag('logs-only')) return

  const { pw, mod, flowPilotDir } = resolvePlaywright()
  const profileDir = arg('profile-dir') || path.join(flowPilotDataDir, 'profiles', 'default')
  const snapshot = {
    capturedAt: new Date().toISOString(),
    playwright: mod,
    flowPilotDir,
    profileDir,
    platform: `${process.platform} ${os.release()}`,
    pages: [],
    probes: [],
    errors: [],
  }

  const launchOpts = { headless: flag('headless'), viewport: { width: 1600, height: 1000 }, args: ['--lang=en-US'] }
  let context
  try {
    context = await pw.chromium.launchPersistentContext(profileDir, { ...launchOpts, channel: 'chrome' })
  } catch (e) {
    snapshot.errors.push(`launch chrome channel: ${String(e?.message ?? e).split('\n')[0]}`)
    context = await pw.chromium.launchPersistentContext(profileDir, launchOpts)
  }
  const page = context.pages()[0] ?? (await context.newPage())
  page.setDefaultTimeout(20_000)

  const capture = async (label) => {
    await page.waitForTimeout(2500)
    const inv = await page.evaluate(inventoryInPage, 900)
    const shot = `${String(snapshot.pages.length + snapshot.probes.length).padStart(2, '0')}-${safeName(label)}.png`
    await page.screenshot({ path: path.join(outDir, shot), fullPage: false }).catch(() => undefined)
    return { label, screenshot: shot, ...inv }
  }

  try {
    let opened = false
    for (const url of FLOW_START_URLS) {
      try {
        await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45_000 })
        opened = true
        break
      } catch (e) {
        snapshot.errors.push(`goto ${url}: ${String(e?.message ?? e).split('\n')[0]}`)
      }
    }
    if (!opened) throw new Error('Não foi possível abrir o Google Flow.')
    snapshot.pages.push(await capture('home'))

    // Abre o projeto indicado ou o mais recente (apenas navegação).
    let projectUrl = arg('project-url') || null
    if (!projectUrl) {
      projectUrl = await page.evaluate(() => {
        const a = [...document.querySelectorAll('a[href*="/project/"]')][0]
        return a ? a.href : null
      })
    }
    if (projectUrl) {
      await page.goto(projectUrl, { waitUntil: 'domcontentloaded', timeout: 45_000 })
      snapshot.pages.push(await capture('project'))
    } else {
      snapshot.errors.push('Nenhum link de projeto (/project/) encontrado na home — a estrutura de navegação pode ter mudado.')
    }

    // Abre menus candidatos (modelo, proporção, quantidade, modo, ingredientes) e fecha com Escape.
    const maxProbes = Number(arg('max-probes')) || 16
    const candidates = await page.evaluate((hintSource) => {
      const hint = new RegExp(hintSource, 'i')
      const out = []
      const els = [...document.querySelectorAll('button,[role=button],[role=combobox],[aria-haspopup]')]
      els.forEach((el, index) => {
        const r = el.getBoundingClientRect()
        if (r.width < 2 || r.height < 2) return
        // Interruptores (modo agente etc.) mudam estado persistente da conta: só são inventariados, nunca clicados.
        if (el.hasAttribute('aria-pressed') || el.getAttribute('role') === 'switch' || el.hasAttribute('aria-checked')) return
        const label = `${el.getAttribute('aria-label') || ''} ${(el.innerText || '').replace(/\s+/g, ' ').trim()}`.trim().slice(0, 100)
        const pop = el.getAttribute('aria-haspopup')
        if (pop || hint.test(label) || el.closest('[class*=settings],[class*=composer],[class*=prompt]')) {
          out.push({ index, label, haspopup: pop, box: [Math.round(r.x), Math.round(r.y)] })
        }
      })
      return out
    }, PROBE_HINT.source)
    snapshot.probeCandidates = candidates

    let probes = 0
    for (const c of candidates) {
      if (probes >= maxProbes) break
      if (!c.label || CLICK_DENYLIST.test(c.label)) continue
      const handle = page.locator('button,[role=button],[role=combobox],[aria-haspopup]').nth(c.index)
      // O DOM muda entre um menu e outro: reconfirma o rótulo antes de clicar, para nunca acertar outro botão.
      const currentLabel = await handle
        .evaluate((el) => `${el.getAttribute('aria-label') || ''} ${(el.innerText || '').replace(/\s+/g, ' ').trim()}`.trim().slice(0, 100))
        .catch(() => null)
      if (currentLabel !== c.label || CLICK_DENYLIST.test(currentLabel)) {
        snapshot.probes.push({ label: c.label, skipped: 'rótulo mudou antes do clique', currentLabel })
        continue
      }
      try {
        await handle.click({ timeout: 4000 })
      } catch (e) {
        snapshot.probes.push({ label: c.label, error: String(e?.message ?? e).split('\n')[0] })
        continue
      }
      probes++
      const cap = await capture(`probe-${c.label}`)
      snapshot.probes.push({ probe: c.label, haspopup: c.haspopup, overlays: cap.overlays, screenshot: cap.screenshot, urlAfter: cap.url })
      await page.keyboard.press('Escape').catch(() => undefined)
      await page.waitForTimeout(400)
      await page.keyboard.press('Escape').catch(() => undefined)
      if (projectUrl && !page.url().startsWith(projectUrl.split('?')[0])) {
        await page.goto(projectUrl, { waitUntil: 'domcontentloaded', timeout: 45_000 }).catch(() => undefined)
        await page.waitForTimeout(2000)
      }
    }
  } catch (e) {
    snapshot.errors.push(String(e?.stack ?? e))
  } finally {
    fs.writeFileSync(path.join(outDir, 'snapshot.json'), JSON.stringify(snapshot, null, 2), 'utf8')
    await context.close().catch(() => undefined)
  }
  console.log(`Captura concluída: ${snapshot.pages.length} página(s), ${snapshot.probes.length} menu(s). Erros: ${snapshot.errors.length}`)
  console.log(`Envie a pasta ${outDir} (snapshot.json, logs.json e os .png).`)
  if (isWin) console.log(`Para abrir: explorer "${outDir}"`)
}

main().catch((e) => {
  console.error(e?.stack ?? String(e))
  process.exit(1)
})
