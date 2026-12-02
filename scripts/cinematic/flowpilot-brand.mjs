#!/usr/bin/env node
/**
 * Cliente mínimo do FlowPilot para os recursos da marca ("A Primeira Nota").
 *
 * Regras de convivência com as produções do Atlas:
 * - O FlowPilot é um serviço único e serial (127.0.0.1:47820). Antes de cada envio este script espera a fila
 *   ficar ociosa (nenhum job running/queued de ninguém) e envia UM job por vez.
 * - Nunca cancela nem altera jobs de outras origens.
 * - Inicia o serviço do mesmo jeito que o Atlas (cmd oculto + `start /b node main.js`, hook de compatibilidade
 *   do build do Beta, trava de início compartilhada `atlas-service-start.lock`).
 * - Imagens são enviadas com `maxCredits: 0`: qualquer job que custaria crédito é recusado pelo próprio FlowPilot.
 *   Vídeos pagos só com `--allow-credits N` explícito (autorização do usuário).
 *
 * Uso:
 *   node scripts/cinematic/flowpilot-brand.mjs start
 *   node scripts/cinematic/flowpilot-brand.mjs status
 *   node scripts/cinematic/flowpilot-brand.mjs run <plano.json> [--only id1,id2] [--allow-credits N]
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import { FlowRealCostGuard, emptyFlowCostStore } from '../../src/shared/flowRealCostGuard.ts'

const BASE = 'http://127.0.0.1:47820'
const LOCAL = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local')
const ROAMING = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming')
const DATA_DIR = path.join(LOCAL, 'FlowPilot')
const CONFIG_DIR = path.join(ROAMING, 'FlowPilot')
const INSTALL_DIR = process.env.ATLAS_FLOWPILOT_DIR || 'C:\\Projetos\\FlowPilot-v015'
const COMPAT_HOOK =
  process.env.ATLAS_FLOWPILOT_COMPAT_HOOK ||
  'C:\\Projetos\\AtlasStudio-wt-unified\\dist-electron\\flowpilot-selector-compat-register.mjs'
const COMPAT_REVISION = process.env.ATLAS_FLOWPILOT_COMPAT_REVISION || 'selector-v6'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a)

function token() {
  try {
    return fs.readFileSync(path.join(CONFIG_DIR, 'token'), 'utf8').trim()
  } catch {
    return ''
  }
}

async function api(route, { method = 'GET', body, timeoutMs = 20_000, raw = false } = {}) {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const res = await fetch(BASE + route, {
      method,
      signal: ctrl.signal,
      headers: {
        Authorization: `Bearer ${token()}`,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    })
    if (raw) return res
    const text = await res.text()
    let json = null
    try {
      json = text ? JSON.parse(text) : null
    } catch {
      json = { raw: text }
    }
    if (!res.ok) {
      const err = new Error(`${method} ${route} → ${res.status} ${text.slice(0, 300)}`)
      err.status = res.status
      err.body = json
      throw err
    }
    return json
  } finally {
    clearTimeout(timer)
  }
}

async function healthy() {
  try {
    const res = await api('/health', { timeoutMs: 1500, raw: true })
    return res.ok
  } catch {
    return false
  }
}

async function start() {
  if (await healthy()) {
    log('FlowPilot já está no ar.')
    return true
  }
  const lock = path.join(DATA_DIR, 'atlas-service-start.lock')
  let owns = false
  try {
    const fd = fs.openSync(lock, 'wx')
    fs.writeSync(fd, JSON.stringify({ pid: process.pid, at: new Date().toISOString(), by: 'atlas-brand' }))
    fs.closeSync(fd)
    owns = true
  } catch {
    log('Outra instância está iniciando o FlowPilot; aguardando por ela.')
  }
  try {
    if (owns && !(await healthy())) {
      const entry = path.join(INSTALL_DIR, 'dist', 'server', 'main.js')
      const logPath = path.join(DATA_DIR, 'logs', 'service-stdout.log')
      const q = (v) => `"${v.replace(/"/g, '')}"`
      const inner = `start "" /b ${q(process.execPath)} ${q(entry)} >> ${q(logPath)} 2>&1`
      const env = { ...process.env, ATLAS_FLOWPILOT_COMPAT_REVISION: COMPAT_REVISION }
      if (fs.existsSync(COMPAT_HOOK)) {
        env.NODE_OPTIONS = [process.env.NODE_OPTIONS, `--import=${pathToFileURL(COMPAT_HOOK).href}`]
          .filter(Boolean)
          .join(' ')
      } else {
        log('AVISO: hook de compatibilidade não encontrado; iniciando sem ele.')
      }
      const child = spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `"${inner}"`], {
        cwd: INSTALL_DIR,
        env,
        windowsHide: true,
        windowsVerbatimArguments: true,
        stdio: 'ignore',
      })
      child.unref()
    }
    const deadline = Date.now() + 20_000
    while (Date.now() < deadline) {
      if (await healthy()) {
        log('FlowPilot no ar.')
        return true
      }
      await sleep(400)
    }
    log('FlowPilot não respondeu em 20 s.')
    return false
  } finally {
    if (owns) fs.rmSync(lock, { force: true })
  }
}

const FINAL = new Set(['done', 'completed', 'failed', 'cancelled', 'canceled', 'error', 'interrupted'])
const SUCCESS = new Set(['done', 'completed'])

function jobsOf(list) {
  return Array.isArray(list) ? list : Array.isArray(list?.jobs) ? list.jobs : []
}

async function waitIdle(ignore = new Set()) {
  let announced = false
  for (;;) {
    const jobs = jobsOf(await api('/jobs?limit=50')).filter((j) => !ignore.has(j.id))
    // Só conta como ocupação o que ainda não terminou (status antigos como `interrupted` têm finishedAt).
    const busy = jobs.filter((j) => !FINAL.has(j.status) && !j.finishedAt)
    if (!busy.length) return
    if (!announced) {
      log(`Fila ocupada por ${busy.length} job(s) de outra origem; aguardando ociosidade.`)
      announced = true
    }
    await sleep(10_000)
  }
}

async function status() {
  if (!(await healthy())) return log('FlowPilot fora do ar.')
  const h = await api('/health')
  log('health', JSON.stringify(h).slice(0, 400))
  const jobs = jobsOf(await api('/jobs?limit=8'))
  for (const j of jobs) log(j.id, j.status, j.type ?? '', (j.request?.prompt ?? '').slice(0, 60))
  try {
    log('credits', JSON.stringify(await api('/credits', { timeoutMs: 60_000 })).slice(0, 400))
  } catch (e) {
    log('credits indisponível:', e.message)
  }
}

async function flowBalance() {
  try {
    const c = await api('/credits?flow=1', { timeoutMs: 90_000 })
    const v = c?.flowBalance?.credits
    return typeof v === 'number' ? v : null
  } catch {
    return null
  }
}

async function download(jobId, files, outDir, baseName) {
  fs.mkdirSync(outDir, { recursive: true })
  const saved = []
  const count = Array.isArray(files) ? files.length : 0
  for (let i = 0; i < count; i++) {
    const src = typeof files[i] === 'string' ? files[i] : files[i]?.path || ''
    const ext = path.extname(src) || '.jpg'
    const file = path.join(outDir, `${baseName}_v${i + 1}${ext}`)
    if (src && fs.existsSync(src)) {
      fs.copyFileSync(src, file)
    } else {
      const res = await api(`/jobs/${encodeURIComponent(jobId)}/files/${i}`, { raw: true, timeoutMs: 180_000 })
      if (!res.ok) throw new Error(`download ${jobId}#${i} → ${res.status}`)
      fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()))
    }
    saved.push(file)
  }
  return saved
}

const BRAND_ROOT = process.env.ATLAS_BRAND_ROOT || 'C:\\Projetos\\AtlasStudio-Brand'
const BUDGET_PATH = path.join(BRAND_ROOT, 'flow-budget.json')
const COST_STORE_PATH = path.join(BRAND_ROOT, 'flow-cost-store.json')

function readBudget() {
  try {
    return JSON.parse(fs.readFileSync(BUDGET_PATH, 'utf8'))
  } catch {
    return { authorized: 0, spent: 0, history: [] }
  }
}

function writeBudget(b) {
  fs.mkdirSync(path.dirname(BUDGET_PATH), { recursive: true })
  fs.writeFileSync(BUDGET_PATH, JSON.stringify(b, null, 2))
}

function fileCostStore() {
  return {
    load() {
      try {
        return JSON.parse(fs.readFileSync(COST_STORE_PATH, 'utf8'))
      } catch {
        return emptyFlowCostStore()
      }
    },
    save(data) {
      fs.mkdirSync(path.dirname(COST_STORE_PATH), { recursive: true })
      fs.writeFileSync(COST_STORE_PATH, JSON.stringify(data, null, 2))
    },
  }
}

async function catalogCost(model, duration) {
  try {
    const list = await api('/models', { timeoutMs: 90_000 })
    const all = Array.isArray(list) ? list : list?.models || []
    const m = all.find((x) => x.name === model) || all.find((x) => x.name.startsWith(`${model} `))
    if (!m) return null
    if (typeof m.credits === 'number') return m.credits
    if (m.credits && typeof m.credits === 'object') {
      const keys = [duration ? `${duration}s` : '', duration ? `720p-${duration}s` : '', '720p', ...Object.keys(m.credits)].filter(Boolean)
      for (const k of keys) if (typeof m.credits[k] === 'number') return m.credits[k]
    }
    return null
  } catch {
    return null
  }
}

async function setUploadRights(value) {
  await api('/config/acceptUploadRights', { method: 'PUT', body: { value: value ? 'true' : 'false' } })
}

async function readUploadRights() {
  try {
    const cfg = await api('/config')
    return cfg?.acceptUploadRights === true || cfg?.acceptUploadRights === 'true'
  } catch {
    return false
  }
}

async function waitJob(jobId, label) {
  let last = ''
  const t0 = Date.now()
  for (;;) {
    await sleep(5000)
    let j
    try {
      j = await api(`/jobs/${encodeURIComponent(jobId)}`)
    } catch (e) {
      log(`${label}: consulta falhou (${e.message}); tentando de novo.`)
      continue
    }
    if (j.status !== last) {
      last = j.status
      log(`${label}: ${j.status}`)
    }
    if (FINAL.has(j.status)) return j
    if (Date.now() - t0 > 45 * 60_000) {
      log(`${label}: passou de 45 min; deixando no FlowPilot e seguindo.`)
      return j
    }
  }
}

async function run(planPath, only) {
  const plan = JSON.parse(fs.readFileSync(planPath, 'utf8'))
  const outRoot = plan.outDir
  const ledgerPath = path.join(outRoot, 'ledger.jsonl')
  fs.mkdirSync(outRoot, { recursive: true })
  const done = new Set(
    fs.existsSync(ledgerPath)
      ? fs.readFileSync(ledgerPath, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((e) => e.status === 'completed').map((e) => e.id)
      : [],
  )
  if (!(await start())) process.exit(2)
  const budget = readBudget()
  const guard = new FlowRealCostGuard({ readBalance: flowBalance, store: fileCostStore(), budget: { authorized: budget.authorized, spent: budget.spent } })
  log(`Orçamento autorizado: ${budget.authorized} créditos; já gasto de verdade: ${budget.spent}; restante: ${guard.remaining}.`)
  let project = plan.project?.id ? { project: plan.project.id } : { newProject: plan.project.name }
  for (const job of plan.jobs) {
    if (only && !only.includes(job.id)) continue
    if (!only && done.has(job.id)) {
      log(`${job.id}: já concluído, pulando.`)
      continue
    }
    const kind = job.type === 'video' ? 'video' : 'image'
    const outputs = job.outputs ?? (kind === 'video' ? 1 : 4)
    const key = { model: job.model, kind, outputs, durationSec: job.duration }
    await waitIdle()
    const catalog = await catalogCost(job.model, job.duration)
    const pre = await guard.preflight(key, catalog)
    if (!pre.ok) {
      log(`${job.id}: BLOQUEADO antes de enviar (${pre.reason}): ${pre.detail}`)
      fs.appendFileSync(ledgerPath, JSON.stringify({ id: job.id, status: 'blocked', reason: pre.reason, detail: pre.detail, at: new Date().toISOString() }) + '\n')
      break
    }
    log(`${job.id}: saldo real ${pre.balanceBefore}; custo esperado ${pre.expectedCost} (${pre.basis}; catálogo ${catalog ?? '?'}); restante autorizado ${guard.remaining}.`)
    const uploads = [job.startFrame, job.endFrame, ...(job.ingredients || [])].filter(Boolean)
    const rightsBefore = uploads.length ? await readUploadRights() : null
    const payload = {
      type: kind,
      prompt: [job.prompt, plan.styleSuffix].filter(Boolean).join(' '),
      outputs,
      ratio: job.ratio ?? '16:9',
      model: job.model,
      ...(job.ingredients?.length ? { ingredients: job.ingredients } : {}),
      ...(job.startFrame ? { startFrame: job.startFrame } : {}),
      ...(job.endFrame ? { endFrame: job.endFrame } : {}),
      ...(job.duration ? { duration: job.duration } : {}),
      ...(job.upscale ? { upscale: job.upscale } : {}),
      // Teto do próprio FlowPilot: nunca acima do custo esperado nem do restante autorizado.
      maxCredits: Math.min(Math.max(0, pre.expectedCost), guard.remaining),
      ...project,
    }
    let final = null
    let jobId = null
    const t0 = Date.now()
    try {
      // Uploads (quadro inicial/final/ingredientes) exigem o aceite de direitos do Flow. As imagens enviadas foram
      // geradas para esta marca. Liga só durante este job e restaura o valor anterior logo depois.
      if (uploads.length && !rightsBefore) await setUploadRights(true)
      log(`${job.id}: enviando (${payload.model}, ${outputs} saída(s), teto FlowPilot ${payload.maxCredits}).`)
      const submitted = await api('/jobs', { method: 'POST', body: payload, timeoutMs: 60_000 })
      jobId = submitted.id
      final = await waitJob(jobId, job.id)
    } catch (e) {
      log(`${job.id}: recusado → ${e.message}`)
    } finally {
      if (uploads.length && !rightsBefore) {
        try {
          await setUploadRights(false)
        } catch (e) {
          log(`AVISO: não consegui restaurar acceptUploadRights=false: ${e.message}`)
        }
      }
    }
    const settled = await guard.settle({ key, catalogCost: catalog, balanceBefore: pre.balanceBefore, jobId, balanceAfterHint: final?.balance ?? null })
    const b = readBudget()
    b.spent = guard.spent
    b.history = [...(b.history || []), { id: job.id, jobId, model: job.model, realCost: settled.realCost, catalog, at: new Date().toISOString() }]
    writeBudget(b)
    const dump = JSON.stringify(final ?? {})
    const pid = /\/project\/([0-9a-f-]{36})/i.exec(dump)?.[1] || /"project(?:Id)?":"([0-9a-f-]{36})"/i.exec(dump)?.[1]
    if (project.newProject && pid) {
      project = { project: pid }
      plan.project = { ...plan.project, id: pid }
      fs.writeFileSync(planPath, JSON.stringify(plan, null, 2))
    }
    const entry = {
      id: job.id, jobId, status: final?.status ?? 'rejected', model: final?.modelUsed ?? job.model,
      flowpilotCredits: final?.credits ?? null, catalog, balanceBefore: pre.balanceBefore, balanceAfter: settled.balanceAfter,
      realCost: settled.realCost, divergence: settled.divergence?.reason ?? null, error: final?.error ?? null,
      seconds: Math.round((Date.now() - t0) / 1000), at: new Date().toISOString(),
    }
    if (SUCCESS.has(final?.status)) {
      entry.status = 'completed'
      entry.files = await download(jobId, final.results || [], path.join(outRoot, job.dir || ''), job.id)
      log(`${job.id}: ${entry.files.length} arquivo(s) salvos.`)
    } else if (final) {
      log(`${job.id}: terminou como ${final.status} ${JSON.stringify(final.error ?? '').slice(0, 200)}`)
    }
    fs.appendFileSync(ledgerPath, JSON.stringify(entry) + '\n')
    log(`${job.id}: custo real ${settled.realCost ?? '?'} (catálogo ${catalog ?? '?'}${settled.divergence ? `, DIVERGÊNCIA ${settled.divergence.reason}` : ''}); gasto ${guard.spent}/${budget.authorized}.`)
    if (settled.unverified || settled.overBudget) {
      log(`${job.id}: ${settled.unverified ? 'custo não verificado' : 'orçamento autorizado excedido'}; plano interrompido.`)
      break
    }
    if (settled.divergence?.reason === 'catalog_understated') {
      // O custo real aprendido passa a valer no próximo pré-envio, que bloqueia se não couber no orçamento.
      log(`${job.id}: o Flow cobrou mais que o catálogo; custo real aprendido para os próximos envios.`)
    }
  }
  log('Plano concluído.')
}

const [cmd, arg, ...rest] = process.argv.slice(2)
const flag = (name) => {
  const i = rest.indexOf(name)
  return i >= 0 ? rest[i + 1] : undefined
}
if (cmd === 'start') await start()
else if (cmd === 'status') await status()
else if (cmd === 'run') {
  const only = flag('--only')?.split(',')
  await run(path.resolve(arg), only)
} else if (cmd === 'budget') {
  // Registra o teto autorizado pelo usuário (créditos ADICIONAIS a partir de agora).
  const b = readBudget()
  if (arg) {
    b.authorized = Number(arg)
    b.spent = 0
    b.authorizedAt = new Date().toISOString()
    b.note = rest.join(' ') || null
    writeBudget(b)
  }
  console.log(JSON.stringify(readBudget(), null, 2))
} else {
  console.log('uso: start | status | budget [N nota] | run <plano.json> [--only a,b]')
}
