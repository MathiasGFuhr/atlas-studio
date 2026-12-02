import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { transformFlowPilotModuleSource } from '../flowPilotSelectorCompatHooks'
import { applyQueueConcurrencyPatch, applyRealDriverConcurrencyPatch, readRequestedFlowPilotConcurrency } from './flowPilotConcurrencyPatch'

const FLOWPILOT_DIR = process.env.ATLAS_FLOWPILOT_DIR ?? 'C:\\Projetos\\FlowPilot-v015'
const hasFlowPilot = existsSync(path.join(FLOWPILOT_DIR, 'dist', 'flow', 'real-driver.js'))
const tmpDirs: string[] = []

afterAll(() => {
  for (const d of tmpDirs) rmSync(d, { recursive: true, force: true })
})

/** Cópia do dist do FlowPilot com real-driver.js e queue.js transformados pelo hook real. */
function patchedFlowPilotCopy(): string {
  const root = mkdtempSync(path.join(os.tmpdir(), 'atlas-fp-conc-'))
  tmpDirs.push(root)
  cpSync(path.join(FLOWPILOT_DIR, 'dist'), path.join(root, 'dist'), { recursive: true })
  writeFileSync(path.join(root, 'package.json'), readFileSync(path.join(FLOWPILOT_DIR, 'package.json')))
  symlinkSync(path.join(FLOWPILOT_DIR, 'node_modules'), path.join(root, 'node_modules'), 'junction')
  for (const rel of ['dist/flow/real-driver.js', 'dist/core/queue.js']) {
    const file = path.join(root, rel)
    writeFileSync(file, transformFlowPilotModuleSource(file, readFileSync(file, 'utf8')))
  }
  return root
}

function runNode(root: string, script: string, env: Record<string, string>): unknown {
  const file = path.join(root, `probe-${Math.random().toString(36).slice(2)}.mjs`)
  writeFileSync(file, script)
  const out = execFileSync(process.execPath, [file], { env: { ...process.env, ...env }, encoding: 'utf8', timeout: 60_000 })
  return JSON.parse(out.trim().split('\n').pop() as string)
}

describe('patch de concorrência do FlowPilot — texto', () => {
  it('sem os trechos esperados, a trava não é aplicada e o máximo efetivo vira 1', () => {
    const r = applyRealDriverConcurrencyPatch(
      'export class RealFlowDriver {}\nconst PROJECT_PATH_RE = /x/; const MODEL_CACHE_MS = 1; discoverModels;\n',
    )
    expect(r.matched).toBe(false)
    expect(r.source).toContain('const __atlasGatePatched = false;')
    expect(applyQueueConcurrencyPatch('class Outra {}').matched).toBe(false)
  })

  it('lê o máximo pedido com limites seguros', () => {
    expect(readRequestedFlowPilotConcurrency({})).toBe(3)
    expect(readRequestedFlowPilotConcurrency({ ATLAS_FLOWPILOT_MAX_CONCURRENCY: '3' })).toBe(3)
    expect(readRequestedFlowPilotConcurrency({ ATLAS_FLOWPILOT_MAX_CONCURRENCY: '99' })).toBe(3)
    expect(readRequestedFlowPilotConcurrency({ ATLAS_FLOWPILOT_MAX_CONCURRENCY: 'x' })).toBe(1)
  })

  it.runIf(hasFlowPilot)('casa com o FlowPilot 0.1.5 real (trava de envio, raias e agendador)', () => {
    const driverSrc = readFileSync(path.join(FLOWPILOT_DIR, 'dist/flow/real-driver.js'), 'utf8')
    const driver = transformFlowPilotModuleSource(path.join(FLOWPILOT_DIR, 'dist/flow/real-driver.js'), driverSrc)
    expect(driver).toContain('const __atlasGatePatched = true;')
    // A trava envolve exatamente configurar → enviar.
    const acquire = driver.indexOf('__atlasFlowPilotSubmitGate?.acquire()')
    const apply = driver.indexOf('await applySettings(page, request')
    const submit = driver.indexOf('await submitGeneration(page);')
    const release = driver.indexOf('__atlasFlowPilotSubmitGate?.release()')
    expect(acquire).toBeGreaterThan(0)
    expect(acquire).toBeLessThan(apply)
    expect(submit).toBeLessThan(release)
    const queueSrc = readFileSync(path.join(FLOWPILOT_DIR, 'dist/core/queue.js'), 'utf8')
    expect(transformFlowPilotModuleSource(path.join(FLOWPILOT_DIR, 'dist/core/queue.js'), queueSrc)).toContain('__atlasPump')
  })
})

const QUEUE_PROBE = String.raw`
import os from "node:os"; import path from "node:path"; import fs from "node:fs";
const { JobQueue } = await import("./dist/core/queue.js");
const { JobStore } = await import("./dist/core/jobs.js");
globalThis.__atlasFlowPilotConcurrency = { maxConcurrency: Number(process.env.ATLAS_FLOWPILOT_MAX_CONCURRENCY) };
globalThis.__atlasFlowPilotLaneKey = (r) => r.newProject !== undefined ? "new" : r.project ? "p:" + r.project : "default";
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fpq-"));
const store = new JobStore(dir);
const active = new Map(); let peak = 0; const overlapsSameLane = []; const log = [];
const driver = { run: async (job) => {
  const lane = globalThis.__atlasFlowPilotLaneKey(job.request);
  const others = [...active.values()];
  if (others.includes(lane)) overlapsSameLane.push(job.id);
  if ((lane === "default" || lane === "new") && others.length) overlapsSameLane.push("exclusive:" + job.id);
  if (others.some((l) => l === "default" || l === "new")) overlapsSameLane.push("during-exclusive:" + job.id);
  active.set(job.id, lane); peak = Math.max(peak, active.size); log.push("start " + job.request.prompt);
  await new Promise((r) => setTimeout(r, 60));
  active.delete(job.id); log.push("end " + job.request.prompt);
  return { results: [], credits: 0 };
} };
const q = new JobQueue(driver, store);
const mk = (prompt, extra) => q.enqueue({ type: "image", prompt, outputs: 1, ...extra });
const jobs = [mk("A1", { project: "A" }), mk("A2", { project: "A" }), mk("B1", { project: "B" }), mk("C1", { project: "C" }), mk("D1", { project: "D" }), mk("X1", {}), mk("E1", { project: "E" })];
await Promise.all(jobs.map((j) => q.waitFor(j.id)));
const statuses = jobs.map((j) => store.get(j.id).status);
await q.stop();
console.log(JSON.stringify({ peak, overlapsSameLane, statuses, log }));
`

describe.runIf(hasFlowPilot)('patch de concorrência do FlowPilot — execução real dos módulos', () => {
  it('agendador: projetos diferentes em paralelo até o máximo; mesmo projeto em série; sem projeto exclusivo', () => {
    const root = patchedFlowPilotCopy()
    const r = runNode(root, QUEUE_PROBE, { ATLAS_FLOWPILOT_MAX_CONCURRENCY: '3' }) as {
      peak: number
      overlapsSameLane: string[]
      statuses: string[]
      log: string[]
    }
    expect(r.statuses.every((s) => s === 'done')).toBe(true)
    expect(r.peak).toBe(3)
    expect(r.overlapsSameLane).toEqual([])
    expect(r.log.indexOf('end A1')).toBeLessThan(r.log.indexOf('start A2'))
  })

  it('libera a geração com o download em andamento e mede espera, reposição, download, QC e vazão', () => {
    const root = patchedFlowPilotCopy()
    const script = String.raw`
import os from 'node:os'; import path from 'node:path'; import fs from 'node:fs';
const { JobQueue } = await import('./dist/core/queue.js');
const { JobStore } = await import('./dist/core/jobs.js');
const capacity = Number(process.env.ATLAS_FLOWPILOT_MAX_CONCURRENCY);
globalThis.__atlasFlowPilotConcurrency = { maxConcurrency: capacity };
globalThis.__atlasFlowPilotLaneKey = (r) => 'p:' + r.project;
const store = new JobStore(fs.mkdtempSync(path.join(os.tmpdir(), 'flow-stage-probe-')));
const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));
const times = []; let generating = 0, peak = 0;
const queue = new JobQueue({ async run(job, progress) {
  const row = { project: job.request.project, created: Date.parse(job.createdAt), start: Date.now() };
  times.push(row); peak = Math.max(peak, ++generating);
  await sleep(51); row.generated = Date.now(); generating--;
  progress('downloading', { projectId: row.project, mediaIds: [job.id], generatedAt: new Date().toISOString() });
  await sleep(18); row.imported = Date.now();
  return { results: [], credits: 0 };
}}, store);
const started = Date.now();
const jobs = ['A','B','C','A','B','C'].map(project => queue.enqueue({ type: 'image', project, prompt: 'teste', outputs: 1 }));
await Promise.all(jobs.map(async job => {
  await queue.waitFor(job.id);
  const row = times.find(r => r.created === Date.parse(job.createdAt));
  await sleep(42); row.reviewed = Date.now();
}));
const ordered = times.slice().sort((a,b) => a.start-b.start);
const gaps = ordered.flatMap((row,i) => {
  const past = ordered.slice(0,i).filter(other => other.generated <= row.start);
  return past.length ? [row.start-Math.max(...past.map(j => j.generated))] : [];
});
const mean = values => values.reduce((s,v) => s+v,0)/values.length;
console.log(JSON.stringify({ peak, count: times.length, queueMs:mean(times.map(t=>t.start-t.created)),
  refillMs:mean(gaps), downloadMs:mean(times.map(t=>t.imported-t.generated)),
  qcMs:mean(times.map(t=>t.reviewed-t.imported)), perHour: 3600000*times.length/(Date.now()-started),
  overlaps: times.some(t=>times.some(u=>u!==t && u.project===t.project && t.generated<=u.start && t.imported>u.start)) }));
`
    type Metrics = { peak: number; count: number; queueMs: number; refillMs: number; downloadMs: number; qcMs: number; perHour: number; overlaps: boolean }
    const run = (capacity: number) => runNode(root, script, { ATLAS_FLOWPILOT_MAX_CONCURRENCY: String(capacity) }) as Metrics
    const serial = run(1)
    const parallel = run(3)
    console.info('flow.scheduler.local', JSON.stringify({ serial, parallel }))
    expect([serial.peak, parallel.peak]).toEqual([1, 3])
    expect(parallel.count).toBe(6)
    expect(parallel.overlaps).toBe(true)
  })

  it('com máximo 1 explícito o agendador original continua em série', () => {
    const root = patchedFlowPilotCopy()
    const r = runNode(root, QUEUE_PROBE, { ATLAS_FLOWPILOT_MAX_CONCURRENCY: '1' }) as { peak: number; statuses: string[] }
    expect(r.peak).toBe(1)
    expect(r.statuses.every((s) => s === 'done')).toBe(true)
  })

  it('driver: uma aba por projeto, aba de controle livre durante os jobs, trava de envio serializa só o envio', () => {
    const root = patchedFlowPilotCopy()
    const r = runNode(
      root,
      String.raw`
const { RealFlowDriver } = await import("./dist/flow/real-driver.js");
let seq = 0;
const mkPage = (url) => { const p = { id: ++seq, _url: url, _closed: false, url() { return this._url; }, isClosed() { return this._closed; }, close: async function () { this._closed = true; }, on() {}, setDefaultTimeout() {}, goto: async function (u) { this._url = u; } }; return p; };
const control = mkPage("https://labs.google/fx/tools/flow");
const pages = [control];
const context = { pages: () => pages, newPage: async () => { const p = mkPage("about:blank"); pages.push(p); return p; } };
const browser = { contexts: () => [context] };
const session = { attach: async () => browser, page: async () => control, status: async () => ({}) };
const d = new RealFlowDriver(session);
const gate = globalThis.__atlasFlowPilotSubmitGate;
let inGate = 0, gatePeak = 0, genPeak = 0, gen = 0; const used = {};
d.runJob = async (job) => {
  const page = await d.session.page();
  (used[job.request.project] ??= new Set()).add(page.id);
  await gate.acquire(); inGate++; gatePeak = Math.max(gatePeak, inGate);
  await new Promise((r) => setTimeout(r, 20)); inGate--; gate.release();
  gen++; genPeak = Math.max(genPeak, gen); await new Promise((r) => setTimeout(r, 180)); gen--;
  return { results: [], credits: 0 };
};
const job = (id, project) => ({ id, request: { type: "image", prompt: id, project } });
const controlDuringJobs = (async () => { await new Promise((r) => setTimeout(r, 30)); return (await d.session.page()).id; })();
await Promise.all([d.run(job("a1", "A")), d.run(job("b1", "B")), d.run(job("c1", "C")), d.run(job("a2", "A"))]);
const stats = globalThis.__atlasFlowPilotConcurrency;
// Raias continuam abertas (ociosas): selftest responde "ocupado" e modelos vêm do cache, sem tocar a aba de controle.
let selftestBusy = false;
try { await d.selftest(); } catch (e) { selftestBusy = e.code === "job_running"; }
d.models = { at: Date.now(), list: [{ name: "cache" }] };
const models = await d.listModels();
const readModelsCached = await d.readModels();
console.log(JSON.stringify({ selftestBusy, modelsFromCache: models[0]?.name === "cache" && readModelsCached[0]?.name === "cache", gatePeak, genPeak, controlPageId: await controlDuringJobs, controlId: control.id, tabsA: [...used.A], tabsB: [...used.B], running: d.running, stats }));
`,
      { ATLAS_FLOWPILOT_MAX_CONCURRENCY: '3' },
    ) as {
      gatePeak: number
      genPeak: number
      controlPageId: number
      controlId: number
      tabsA: number[]
      tabsB: number[]
      running: boolean
      selftestBusy: boolean
      modelsFromCache: boolean
      stats: { maxConcurrency: number; peakLanes: number; gatePatched: boolean }
    }
    expect(r.stats.gatePatched).toBe(true)
    expect(r.stats.maxConcurrency).toBe(3)
    expect(r.gatePeak).toBe(1) // envio nunca simultâneo
    expect(r.genPeak).toBe(3) // espera de geração em paralelo
    expect(r.controlPageId).toBe(r.controlId) // selftest/saldo nunca caem numa aba de geração
    expect(r.tabsA).toHaveLength(1) // mesmo projeto reaproveita a mesma aba
    expect(r.tabsA[0]).not.toBe(r.tabsB[0])
    expect(r.running).toBe(false)
    expect(r.selftestBusy).toBe(true)
    expect(r.modelsFromCache).toBe(true)
  })
})
