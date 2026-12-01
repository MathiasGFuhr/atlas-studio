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

async function run(planPath, only, allowCredits) {
  const plan = JSON.parse(fs.readFileSync(planPath, 'utf8'))
  const outRoot = plan.outDir
  const ledgerPath = path.join(outRoot, 'ledger.jsonl')
  fs.mkdirSync(outRoot, { recursive: true })
  const done = new Set(
    fs.existsSync(ledgerPath)
      ? fs
          .readFileSync(ledgerPath, 'utf8')
          .split('\n')
          .filter(Boolean)
          .map((l) => JSON.parse(l))
          .filter((e) => e.status === 'completed')
          .map((e) => e.id)
      : [],
  )
  if (!(await start())) process.exit(2)
  let project = plan.project?.id ? { project: plan.project.id } : { newProject: plan.project.name }
  for (const job of plan.jobs) {
    if (only && !only.includes(job.id)) continue
    if (!only && done.has(job.id)) {
      log(`${job.id}: já concluído, pulando.`)
      continue
    }
    const isVideo = job.type === 'video'
    const maxCredits = isVideo ? allowCredits : 0
    if (isVideo && !allowCredits) {
      log(`${job.id}: vídeo exige --allow-credits; pulando.`)
      continue
    }
    await waitIdle()
    // Trava de saldo real: o catálogo do FlowPilot pode dizer "0 crédito" e o Flow cobrar mesmo assim
    // (medido em 01/12: Nano Banana Pro com 4 saídas baixou ~5 créditos por job). Lê o saldo do painel do Flow
    // antes do job e compara depois; qualquer queda além do teto autorizado interrompe o plano.
    const before = await flowBalance()
    if (before == null) {
      log(`${job.id}: não consegui ler o saldo real do Flow; parando por segurança.`)
      break
    }
    const payload = {
      type: job.type || 'image',
      prompt: [job.prompt, plan.styleSuffix].filter(Boolean).join(' '),
      outputs: job.outputs ?? 4,
      ratio: job.ratio ?? '16:9',
      ...(job.model ? { model: job.model } : {}),
      ...(job.ingredients?.length ? { ingredients: job.ingredients } : {}),
      ...(job.startFrame ? { startFrame: job.startFrame } : {}),
      ...(job.endFrame ? { endFrame: job.endFrame } : {}),
      ...(job.duration ? { duration: job.duration } : {}),
      maxCredits,
      ...project,
    }
    log(`${job.id}: enviando (${payload.model ?? 'modelo padrão'}, ${payload.outputs} saídas, teto ${maxCredits} créditos).`)
    let submitted
    try {
      submitted = await api('/jobs', { method: 'POST', body: payload, timeoutMs: 60_000 })
    } catch (e) {
      log(`${job.id}: recusado → ${e.message}`)
      fs.appendFileSync(ledgerPath, JSON.stringify({ id: job.id, status: 'rejected', error: e.message, at: new Date().toISOString() }) + '\n')
      continue
    }
    const jobId = submitted.id
    let last = ''
    let final = null
    const t0 = Date.now()
    for (;;) {
      await sleep(5000)
      let j
      try {
        j = await api(`/jobs/${encodeURIComponent(jobId)}`)
      } catch (e) {
        log(`${job.id}: consulta falhou (${e.message}); tentando de novo.`)
        continue
      }
      if (j.status !== last) {
        last = j.status
        log(`${job.id}: ${j.status}`)
      }
      if (FINAL.has(j.status)) {
        final = j
        break
      }
      if (Date.now() - t0 > 40 * 60_000) {
        log(`${job.id}: passou de 40 min; deixando no FlowPilot e seguindo.`)
        final = j
        break
      }
    }
    // Depois do primeiro job, fixa o projeto criado para os próximos.
    const dump = JSON.stringify(final ?? {})
    const pid =
      /\/project\/([0-9a-f-]{36})/i.exec(dump)?.[1] || /"project(?:Id)?":"([0-9a-f-]{36})"/i.exec(dump)?.[1]
    if (project.newProject && pid) {
      project = { project: pid }
      plan.project = { ...plan.project, id: project.project }
      fs.writeFileSync(planPath, JSON.stringify(plan, null, 2))
      log(`Projeto do Flow fixado: ${project.project}`)
    }
    const entry = {
      id: job.id,
      jobId,
      status: final?.status,
      model: final?.modelUsed ?? null,
      credits: final?.credits ?? null,
      balance: final?.balance ?? null,
      error: final?.error ?? null,
      seconds: Math.round((Date.now() - t0) / 1000),
      at: new Date().toISOString(),
    }
    if (SUCCESS.has(final?.status)) {
      entry.status = 'completed'
      const files = final.results || final.result?.files || []
      entry.files = await download(jobId, files, path.join(outRoot, job.dir || ''), job.id)
      log(`${job.id}: ${entry.files.length} arquivo(s) salvos.`)
    } else {
      log(`${job.id}: terminou como ${final?.status} ${JSON.stringify(final?.error ?? '').slice(0, 200)}`)
    }
    const after = final?.balance ?? (await flowBalance())
    entry.balanceBefore = before
    entry.balanceAfter = after
    entry.realCost = after != null ? before - after : null
    fs.appendFileSync(ledgerPath, JSON.stringify(entry) + '\n')
    log(`${job.id}: saldo ${before} → ${after} (custo real ${entry.realCost ?? '?'}).`)
    if (after == null || before - after > maxCredits) {
      log(`${job.id}: custo real acima do autorizado (${maxCredits}); plano interrompido.`)
      break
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
  const allow = Number(flag('--allow-credits') || 0)
  await run(path.resolve(arg), only, allow)
} else {
  console.log('uso: start | status | run <plano.json> [--only a,b] [--allow-credits N]')
}
