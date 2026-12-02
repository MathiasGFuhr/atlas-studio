// Teste de calibração autorizado pelo usuário em 01/12/2026: teto de 30 créditos REAIS, 2 projetos de teste novos,
// 6 imagens Nano Banana 2.1 (1 saída). Nunca toca os projetos das produções. Para no primeiro sinal fora do esperado.
import fs from 'node:fs'
import path from 'node:path'

const BASE = 'http://127.0.0.1:47820'
const TOKEN = fs.readFileSync(path.join(process.env.APPDATA, 'flowpilot', 'token'), 'utf8').trim()
const OUT = process.argv[2]
const CAP = 30
const UNIT = 5
const stamp = new Date().toISOString().slice(11, 16).replace(':', '')
const log = []
const samples = []
const say = (m) => { const line = `${new Date().toISOString().slice(11, 19)} ${m}`; console.log(line); log.push(line) }
const save = (extra = {}) => fs.writeFileSync(path.join(OUT, 'result.json'), JSON.stringify({ log, samples, ...extra }, null, 2))

async function api(method, route, body) {
  const res = await fetch(BASE + route, {
    method,
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  })
  const text = await res.text()
  if (!res.ok) throw new Error(`${method} ${route} → ${res.status} ${text.slice(0, 300)}`)
  return text ? JSON.parse(text) : null
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function balance() {
  const c = await api('GET', '/credits?flow=1')
  const b = c?.flowBalance
  if (!b || typeof b.credits !== 'number') return null
  samples.push({ at: b.readAt, balance: b.credits })
  return b.credits
}
async function settledBalance({ minWaitMs, stableReads = 3, pollMs = 20_000, maxWaitMs = 6 * 60_000 }) {
  await sleep(minWaitMs)
  let last = null, same = 0, waited = minWaitMs
  for (;;) {
    const v = await balance()
    if (v != null) { same = v === last ? same + 1 : 1; last = v; if (same >= stableReads) return v }
    if (waited >= maxWaitMs) return null
    await sleep(pollMs); waited += pollMs
  }
}

// Amostrador de saldo durante o teste (alimenta a atribuição por projeto, igual ao runtime do Atlas).
let sampling = true
const sampler = (async () => { while (sampling) { await balance().catch(() => null); await sleep(15_000) } })()

async function waitJob(id) {
  for (;;) {
    const j = await api('GET', `/jobs/${id}`)
    if (['done', 'failed', 'cancelled', 'interrupted'].includes(j.status)) return j
    await sleep(1500)
  }
}
function pngSize(file) {
  const b = fs.readFileSync(file)
  if (b.readUInt32BE(0) === 0x89504e47) return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) }
  // JPEG: procura SOF
  for (let i = 2; i < b.length - 9; ) {
    if (b[i] !== 0xff) { i++; continue }
    const m = b[i + 1], len = b.readUInt16BE(i + 2)
    if (m >= 0xc0 && m <= 0xc3) return { h: b.readUInt16BE(i + 5), w: b.readUInt16BE(i + 7) }
    i += 2 + len
  }
  return null
}
const PROMPT = {
  A: 'Photorealistic still life: a white ceramic coffee cup on a light oak table, soft window daylight, shallow depth of field.',
  B: 'Photorealistic still life: a green glass bottle on a slate kitchen counter, warm afternoon light, shallow depth of field.',
}
const RATIO = { A: '16:9', B: '9:16' }
const jobs = []

try {
  const health = await fetch(BASE + '/health').then((r) => r.json())
  const conc = health.atlasConcurrency
  say(`health: versão ${health.version}, concorrência ${JSON.stringify(conc)}`)
  if (!conc || conc.maxConcurrency !== 2 || conc.gatePatched !== true) throw new Error('FlowPilot sem as 2 raias do patch; nada enviado.')

  const b0 = await settledBalance({ minWaitMs: 0, stableReads: 2, pollMs: 15_000, maxWaitMs: 90_000 })
  if (b0 == null) throw new Error('Saldo real ilegível; nada enviado.')
  say(`saldo inicial estável: ${b0}`)

  // Fase 1 — cria os 2 projetos de teste (jobs exclusivos, em série pelo agendador).
  const t1 = Date.now()
  for (const p of ['A', 'B']) {
    const j = await api('POST', '/jobs', { type: 'image', prompt: PROMPT[p], model: 'Nano Banana 2.1', ratio: RATIO[p], outputs: 1, newProject: `Atlas calibracao ${p} ${stamp}` })
    jobs.push({ phase: 1, p, id: j.id })
    say(`fase 1: enviado ${p} (${j.id})`)
  }
  for (const j of jobs) Object.assign(j, { rec: await waitJob(j.id) })
  const phase1Ms = Date.now() - t1
  say(`fase 1 concluída em ${(phase1Ms / 1000).toFixed(0)} s: ${jobs.map((j) => `${j.p}=${j.rec.status}`).join(' ')}`)
  if (jobs.some((j) => j.rec.status !== 'done')) throw new Error('Falha na fase 1; fase 2 não enviada.')

  const b1 = await settledBalance({ minWaitMs: 60_000 })
  if (b1 == null) throw new Error('Saldo não estabilizou após a fase 1; fase 2 não enviada.')
  const spent1 = b0 - b1
  say(`débito real da fase 1: ${spent1} (esperado ${2 * UNIT})`)
  if (spent1 + 4 * UNIT > CAP) throw new Error(`Fase 2 estouraria o teto (${spent1} + ${4 * UNIT} > ${CAP}); não enviada.`)

  const projects = await api('GET', '/projects')
  const list = Array.isArray(projects) ? projects : projects.projects ?? projects.items ?? []
  const pid = {}
  for (const p of ['A', 'B']) {
    const found = list.find((x) => x.name === `Atlas calibracao ${p} ${stamp}`)
    if (!found) throw new Error(`Projeto de teste ${p} não encontrado; fase 2 não enviada.`)
    pid[p] = found.id
  }
  say(`projetos de teste: ${JSON.stringify(pid)}`)

  // Fase 2 — 4 imagens de uma vez: A2,B2 em paralelo (raias), A3/B3 atrás das suas.
  const t2 = Date.now()
  const phase2 = []
  for (const p of ['A', 'B', 'A', 'B']) {
    const j = await api('POST', '/jobs', { type: 'image', prompt: PROMPT[p], model: 'Nano Banana 2.1', ratio: RATIO[p], outputs: 1, project: pid[p] })
    phase2.push({ phase: 2, p, id: j.id })
  }
  say(`fase 2: 4 jobs enviados`)
  for (const j of phase2) Object.assign(j, { rec: await waitJob(j.id) })
  const phase2Ms = Date.now() - t2
  jobs.push(...phase2)
  say(`fase 2 concluída em ${(phase2Ms / 1000).toFixed(0)} s: ${phase2.map((j) => `${j.p}=${j.rec.status}`).join(' ')}`)

  const b2 = await settledBalance({ minWaitMs: 90_000 })
  say(`saldo final estável: ${b2} (débito total ${b2 == null ? '?' : b0 - b2})`)

  const health2 = await fetch(BASE + '/health').then((r) => r.json())
  const rows = jobs.map((j) => {
    const r = j.rec
    const file = r.results?.[0]?.path
    const size = file && fs.existsSync(file) ? pngSize(file) : null
    return {
      phase: j.phase, project: j.p, id: j.id, status: r.status, modelUsed: r.modelUsed ?? null, ratioAsked: RATIO[j.p],
      size, ratioOk: size ? (RATIO[j.p] === '16:9' ? size.w > size.h : size.h > size.w) : null,
      createdAt: r.createdAt, startedAt: r.startedAt, finishedAt: r.finishedAt, error: r.error ?? null,
    }
  })
  save({ b0, b1, b2, phase1Ms, phase2Ms, rows, concurrencyStats: health2.atlasConcurrency, projects: pid })
  say('resultado salvo')
} catch (e) {
  say(`INTERROMPIDO: ${e.message}`)
  save({ aborted: e.message, jobs })
  process.exitCode = 2
} finally {
  sampling = false
  await sampler
}
