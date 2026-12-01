#!/usr/bin/env node
/**
 * Baixa de novo uma mídia já gerada no Flow numa qualidade maior (upscale), medindo o custo real com a proteção.
 * Não gera nada novo. O custo de upscale depende do plano da conta, por isso é sempre medido no saldo real.
 *
 * Uso: node scripts/cinematic/flow-download.mjs <jobIdOrigem> <1080p|4k> <pastaSaida> [nome]
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { FlowRealCostGuard, emptyFlowCostStore } from '../../src/shared/flowRealCostGuard.ts'

const BASE = 'http://127.0.0.1:47820'
const ROAMING = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming')
const BRAND_ROOT = process.env.ATLAS_BRAND_ROOT || 'C:\\Projetos\\AtlasStudio-Brand'
const BUDGET_PATH = path.join(BRAND_ROOT, 'flow-budget.json')
const COST_STORE_PATH = path.join(BRAND_ROOT, 'flow-cost-store.json')
const token = fs.readFileSync(path.join(ROAMING, 'FlowPilot', 'token'), 'utf8').trim()
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a)

async function api(route, opts = {}) {
  const res = await fetch(BASE + route, {
    method: opts.method || 'GET',
    headers: { Authorization: `Bearer ${token}`, ...(opts.body ? { 'Content-Type': 'application/json' } : {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
    signal: AbortSignal.timeout(opts.timeoutMs || 90_000),
  })
  const text = await res.text()
  if (!res.ok) throw new Error(`${route} → ${res.status} ${text.slice(0, 300)}`)
  return text ? JSON.parse(text) : null
}

async function flowBalance() {
  try {
    return (await api('/credits?flow=1'))?.flowBalance?.credits ?? null
  } catch {
    return null
  }
}

const [srcJob, quality, outDir, name] = process.argv.slice(2)
const budget = JSON.parse(fs.readFileSync(BUDGET_PATH, 'utf8'))
const store = {
  load: () => (fs.existsSync(COST_STORE_PATH) ? JSON.parse(fs.readFileSync(COST_STORE_PATH, 'utf8')) : emptyFlowCostStore()),
  save: (d) => fs.writeFileSync(COST_STORE_PATH, JSON.stringify(d, null, 2)),
}
const guard = new FlowRealCostGuard({ readBalance: flowBalance, store, budget: { authorized: budget.authorized, spent: budget.spent } })
const job = await api(`/jobs/${encodeURIComponent(srcJob)}`)
const media = job.results?.[0]
if (!media?.mediaId) throw new Error('job sem mediaId')
const key = { model: `flow-download-${quality}`, kind: media.type === 'video' ? 'video' : 'image', outputs: 1 }
const pre = await guard.preflight(key, null)
if (!pre.ok) {
  log('BLOQUEADO:', pre.reason, pre.detail)
  process.exit(3)
}
log(`saldo real ${pre.balanceBefore}; custo esperado ${pre.expectedCost} (${pre.basis}); restante ${guard.remaining}`)
const res = await api('/media/download', {
  method: 'POST',
  body: { mediaId: media.mediaId, project: job.request.project, outDir, upscale: quality },
  timeoutMs: 120_000,
})
// FlowPilot v0.1.x enfileira um job assíncrono (HTTP 201 { id, status: "queued" }) ou devolve o caminho direto.
const sub = res?.id ? res : { id: null, direct: res }
let fin = sub.direct ? { status: 'done', results: [{ path: sub.direct.path }] } : null
while (!fin || !['done', 'failed', 'cancelled', 'interrupted'].includes(fin.status)) {
  await sleep(4000)
  fin = await api(`/jobs/${encodeURIComponent(sub.id)}`)
}
log('download', fin.status, JSON.stringify(fin.error || '').slice(0, 200))
const settled = await guard.settle({ key, catalogCost: null, balanceBefore: pre.balanceBefore, jobId: sub.id })
budget.spent = guard.spent
budget.history = [...(budget.history || []), { id: `download-${quality}-${srcJob}`, jobId: sub.id, realCost: settled.realCost, at: new Date().toISOString() }]
fs.writeFileSync(BUDGET_PATH, JSON.stringify(budget, null, 2))
log(`custo real ${settled.realCost}; gasto ${guard.spent}/${budget.authorized}`)
if (fin.status === 'done') {
  fs.mkdirSync(outDir, { recursive: true })
  const src = fin.results?.[0]?.path
  const dst = path.join(outDir, `${name || srcJob}_${quality}${path.extname(src)}`)
  fs.copyFileSync(src, dst)
  log('salvo', dst)
}
if (settled.overBudget || settled.unverified || (settled.realCost ?? 1) > 0) process.exit(4)
