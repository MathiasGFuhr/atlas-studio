import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { transformFlowPilotModuleSource } from '../flowPilotSelectorCompatHooks'
import { FLOWPILOT_PROBE_TEST_TIMEOUT_MS, isolateFlowPilotProbeProfile, runFlowPilotProbe } from './flowPilotProbe.test-support'
import { applyQueueConcurrencyPatch, applyRealDriverConcurrencyPatch, readRequestedFlowPilotConcurrency } from './flowPilotConcurrencyPatch'

const FLOWPILOT_DIR =
  [
    process.env.ATLAS_FLOWPILOT_DIR,
    path.resolve(process.cwd(), '..', 'FlowPilot-v015'),
    'C:\\Projetos\\FlowPilot-v015',
  ].find((dir): dir is string => Boolean(dir && existsSync(path.join(dir, 'dist', 'flow', 'real-driver.js')))) ??
  'C:\\Projetos\\FlowPilot-v015'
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
  isolateFlowPilotProbeProfile(root)
  for (const rel of ['dist/flow/real-driver.js', 'dist/flow/results.js', 'dist/flow/download.js', 'dist/core/queue.js']) {
    const file = path.join(root, rel)
    writeFileSync(file, transformFlowPilotModuleSource(file, readFileSync(file, 'utf8')))
  }
  return root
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
    expect(readRequestedFlowPilotConcurrency({})).toBe(4)
    expect(readRequestedFlowPilotConcurrency({ ATLAS_FLOWPILOT_MAX_CONCURRENCY: '3' })).toBe(3)
    expect(readRequestedFlowPilotConcurrency({ ATLAS_FLOWPILOT_MAX_CONCURRENCY: '5' })).toBe(5)
    expect(readRequestedFlowPilotConcurrency({ ATLAS_FLOWPILOT_MAX_CONCURRENCY: '99' })).toBe(5)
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
    expect(driver).toContain('__atlasDirectDownloadImage')
    expect(driver).toContain('__atlasWithViewerFocus')
    expect(driver).not.toContain('Flow image ID mismatch during download')
    expect(driver).toContain('request.type === "image"\n                ? this.lastBalance?.credits')
    const resultsSrc = readFileSync(path.join(FLOWPILOT_DIR, 'dist/flow/results.js'), 'utf8')
    const patchedResults = transformFlowPilotModuleSource(path.join(FLOWPILOT_DIR, 'dist/flow/results.js'), resultsSrc)
    expect(patchedResults).toContain('const POLL_MS = 500;')
    expect(patchedResults).toContain('Number.POSITIVE_INFINITY')
    const downloadSrc = readFileSync(path.join(FLOWPILOT_DIR, 'dist/flow/download.js'), 'utf8')
    const patchedDownload = transformFlowPilotModuleSource(path.join(FLOWPILOT_DIR, 'dist/flow/download.js'), downloadSrc)
    expect(patchedDownload).toContain('page.bringToFront?.()')
    expect(patchedDownload).toContain('const __atlasDlWaitTimeoutMs = type === "video" ? 0 : 180_000;')
    expect(patchedDownload).toContain('page.waitForEvent("download", { timeout: __atlasDlWaitTimeoutMs })')
    const sessionSrc = readFileSync(path.join(FLOWPILOT_DIR, 'dist/browser/session.js'), 'utf8')
    const patchedSession = transformFlowPilotModuleSource(path.join(FLOWPILOT_DIR, 'dist/browser/session.js'), sessionSrc)
    expect(patchedSession).toContain('__atlasEnglishGotoWrapped')
    expect(patchedSession).toContain('page.setDefaultTimeout(30000)')
    expect(patchedSession).toContain('page.setDefaultNavigationTimeout(45000)')
    const serviceSrc = readFileSync(path.join(FLOWPILOT_DIR, 'dist/core/service.js'), 'utf8')
    const patchedService = transformFlowPilotModuleSource(path.join(FLOWPILOT_DIR, 'dist/core/service.js'), serviceSrc)
    expect(patchedService).toContain('const idleMs = options.idleMs ?? 0;')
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

describe.runIf(hasFlowPilot)('patch de concorrência do FlowPilot — execução real dos módulos', { timeout: FLOWPILOT_PROBE_TEST_TIMEOUT_MS }, () => {
  it('agendador: projetos diferentes em paralelo até o máximo; mesmo projeto em série; sem projeto exclusivo', async () => {
    const root = patchedFlowPilotCopy()
    const r = await runFlowPilotProbe(root, QUEUE_PROBE, { ATLAS_FLOWPILOT_MAX_CONCURRENCY: '3' }) as {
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

  it('libera a geração com o download em andamento e mede espera, reposição, download, QC e vazão', async () => {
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
  const row = { id: job.id, project: job.request.project, created: Date.parse(job.createdAt), start: Date.now() };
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
  const row = times.find(r => r.id === job.id);
  await sleep(42); row.reviewed = Date.now();
}));
await queue.stop();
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
    const run = async (capacity: number) => await runFlowPilotProbe(root, script, { ATLAS_FLOWPILOT_MAX_CONCURRENCY: String(capacity) }) as Metrics
    const serial = await run(1)
    const parallel = await run(3)
    console.info('flow.scheduler.local', JSON.stringify({ serial, parallel }))
    expect([serial.peak, parallel.peak]).toEqual([1, 3])
    expect(parallel.count).toBe(6)
    expect(parallel.overlaps).toBe(true)
  })

  it('com máximo 1 explícito o agendador original continua em série', async () => {
    const root = patchedFlowPilotCopy()
    const r = await runFlowPilotProbe(root, QUEUE_PROBE, { ATLAS_FLOWPILOT_MAX_CONCURRENCY: '1' }) as { peak: number; statuses: string[] }
    expect(r.peak).toBe(1)
    expect(r.statuses.every((s) => s === 'done')).toBe(true)
  })

  it('driver: uma aba por projeto, aba de controle livre durante os jobs, trava de envio serializa só o envio', async () => {
    const root = patchedFlowPilotCopy()
    const r = await runFlowPilotProbe(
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

  it('agendador: jobs type=download (recuperação) correm em pool próprio sem travar atrás de vídeo exclusivo', async () => {
    const root = patchedFlowPilotCopy()
    const script = String.raw`
import os from "node:os"; import path from "node:path"; import fs from "node:fs";
const { JobQueue } = await import("./dist/core/queue.js");
const { JobStore } = await import("./dist/core/jobs.js");
globalThis.__atlasFlowPilotConcurrency = { maxConcurrency: 3 };
globalThis.__atlasFlowPilotLaneKey = (r) =>
  r.type === "download" ? "dl:" + String(r.mediaId) : r.type === "video" ? "video" : r.project ? "p:" + r.project : "default";
const store = new JobStore(fs.mkdtempSync(path.join(os.tmpdir(), "fpq-dl-")));
const events = [];
let releaseVideo;
const downloadsFinished = new Promise((resolve) => { releaseVideo = resolve; });
let downloads = 0;
const driver = {
  async run(job) {
    events.push("start:" + job.request.type + ":" + (job.request.mediaId || job.request.prompt));
    if (job.request.type === "video") await downloadsFinished;
    events.push("end:" + job.request.type + ":" + (job.request.mediaId || job.request.prompt));
    if (job.request.type === "download" && ++downloads === 2) releaseVideo();
    return { results: [], credits: 0 };
  },
};
const q = new JobQueue(driver, store);
const v1 = q.enqueue({ type: "video", prompt: "v1", project: "P1", outputs: 1 });
const d1 = q.enqueue({ type: "download", project: "P1", mediaId: "m1" });
const d2 = q.enqueue({ type: "download", project: "P2", mediaId: "m2" });
await Promise.all([q.waitFor(v1.id), q.waitFor(d1.id), q.waitFor(d2.id)]);
await q.stop();
console.log(JSON.stringify({ events }));
`
    const r = await runFlowPilotProbe(root, script, { ATLAS_FLOWPILOT_MAX_CONCURRENCY: '3' }) as { events: string[] }
    expect(r.events.indexOf('end:download:m1')).toBeLessThan(r.events.indexOf('end:video:v1'))
    expect(r.events.indexOf('end:download:m2')).toBeLessThan(r.events.indexOf('end:video:v1'))
  })

  it('runJob real: download direto via HTTP autenticado (=s0) em <1s sem viewer e fallback com bringToFront sem falso mismatch de ID', async () => {
    const root = patchedFlowPilotCopy()
    // Stubs locais dos módulos auxiliares de navegador apenas na cópia temporária para executar RealFlowDriver.runJob real sem Chrome/créditos.
    writeFileSync(
      path.join(root, 'dist/flow/settings-apply.js'),
      `export const ensureClassicComposer = async () => {};
export const applySettings = async () => ({ cost: 0, model: "Nano Banana 2", modelReplaced: false });
export const pickReplacement = () => undefined;
export const sameModel = (a, b) => a === b;\n`,
    )
    writeFileSync(path.join(root, 'dist/flow/cleanup.js'), `export const clearComposer = async () => {};\n`)
    writeFileSync(path.join(root, 'dist/flow/prompt.js'), `export const fillPrompt = async () => {};\n`)
    writeFileSync(path.join(root, 'dist/flow/submit.js'), `export const submitGeneration = async () => {};\n`)
    writeFileSync(
      path.join(root, 'dist/flow/references.js'),
      `export const planReferences = () => ({ frames: [], ingredients: [] }); export const assertFilesExist = () => {}; export const attachReferences = async () => {};\n`,
    )
    writeFileSync(
      path.join(root, 'dist/flow/navigation.js'),
      `export const openProject = async (p, id) => { p._url = "https://flow.google.com/project/" + id + "?hl=en"; return { id, name: id }; };
export const createProject = async () => {}; export const deleteProject = async () => {};
export const isSignedIn = async () => true; export const listProjects = async () => []; export const openHome = async () => {};\n`,
    )
    writeFileSync(
      path.join(root, 'dist/flow/balance.js'),
      `export const readBalance = async () => { globalThis.__balanceReads = (globalThis.__balanceReads || 0) + 1; return 999; };\n`,
    )
    writeFileSync(
      path.join(root, 'dist/flow/results.js'),
      `export const snapshotResults = async () => ({ ids: new Set(), failures: new Set() });
export const waitForResults = async () => globalThis.__mockItems;\n`,
    )
    writeFileSync(
      path.join(root, 'dist/flow/download.js'),
      `import fs from "node:fs"; import path from "node:path";
export const downloadResult = async (page, item, opts) => {
  globalThis.__viewerDownloads = (globalThis.__viewerDownloads || 0) + 1;
  globalThis.__viewerHadFocus = Boolean(page._focused);
  fs.mkdirSync(opts.outDir, { recursive: true });
  const fp = path.join(opts.outDir, opts.jobId + "-" + opts.n + ".png");
  fs.writeFileSync(fp, Buffer.alloc(24_000, 1));
  return { path: fp, mediaId: "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb" };
};
export const downloadMedia = async () => ({ path: "", type: "image" });
export const leaveViewer = async () => {};
export const writeSummary = (fp, body) => fs.writeFileSync(fp + ".json", JSON.stringify(body));\n`,
    )
    const script = String.raw`
import fs from "node:fs"; import os from "node:os"; import path from "node:path";
const { RealFlowDriver } = await import("./dist/flow/real-driver.js");
function makeFakePng(width, height, size) {
  const b = Buffer.alloc(size, 0x42);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32BE(13, 8);
  b.write("IHDR", 12, "ascii");
  b.writeUInt32BE(width, 16);
  b.writeUInt32BE(height, 20);
  return b;
}
const fetchedUrls = [];
let mockPng = makeFakePng(1376, 768, 32_000);
const reqApi = {
  async get(url) {
    fetchedUrls.push(url);
    return { ok: () => true, body: async () => mockPng };
  },
};
const context = {
  request: reqApi,
  pages: () => [],
  newPage: async () => {
    const p = {
      _url: "about:blank", _closed: false, _focused: false,
      context: () => context,
      url() { return this._url; },
      isClosed() { return this._closed; },
      close: async function () { this._closed = true; },
      bringToFront: async function () { this._focused = true; },
      on() {}, setDefaultTimeout() {}, goto: async function (u) { this._url = u; },
    };
    return p;
  },
};
const browser = { contexts: () => [context] };
const session = { attach: async () => browser, page: async () => context.newPage(), status: async () => ({}) };
const driver = new RealFlowDriver(session);
const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-direct-dl-"));

// Cenário A: download direto via =s0 (sem abrir viewer nem ler saldo)
globalThis.__mockItems = [{
  src: "https://flow.google.com/asb/ANqvTestAsset=s1600-rw",
  id: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
  mediaId: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
}];
const resDirect = await driver.run({
  id: "job-direct",
  request: { type: "image", prompt: "teste", project: "11111111-1111-1111-1111-111111111111", outputs: 1, upscale: "original", outDir },
});

// Cenário B: miniatura pequena (<900px) rejeitada no fetch direto -> fallback para viewer com bringToFront + UUID diferente no /edit/<id> sem falhar
mockPng = makeFakePng(320, 180, 25_000);
const resFallback = await driver.run({
  id: "job-fallback",
  request: { type: "image", prompt: "teste2", project: "11111111-1111-1111-1111-111111111111", outputs: 1, upscale: "original", outDir },
});

console.log(JSON.stringify({
  fetchedUrls,
  directPathExists: fs.existsSync(resDirect.results[0].path),
  directMediaId: resDirect.results[0].mediaId,
  fallbackPathExists: fs.existsSync(resFallback.results[0].path),
  fallbackMediaId: resFallback.results[0].mediaId,
  viewerDownloads: globalThis.__viewerDownloads || 0,
  viewerHadFocus: Boolean(globalThis.__viewerHadFocus),
  balanceReads: globalThis.__balanceReads || 0,
  stats: globalThis.__atlasFlowPilotConcurrency,
}));
`
    const r = await runFlowPilotProbe(root, script, { ATLAS_FLOWPILOT_MAX_CONCURRENCY: '3' }) as {
      fetchedUrls: string[]
      directPathExists: boolean
      directMediaId: string
      fallbackPathExists: boolean
      fallbackMediaId: string
      viewerDownloads: number
      viewerHadFocus: boolean
      balanceReads: number
      stats: { directImageDownloads: number; viewerFallbackDownloads: number }
    }
    expect(r.fetchedUrls[0]).toBe('https://flow.google.com/asb/ANqvTestAsset=s0')
    expect(r.directPathExists).toBe(true)
    expect(r.directMediaId).toBe('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa')
    expect(r.fallbackPathExists).toBe(true)
    expect(r.fallbackMediaId).toBe('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb')
    expect(r.viewerDownloads).toBe(1) // apenas o cenário B usou o viewer
    expect(r.viewerHadFocus).toBe(true) // bringToFront foi chamado antes do viewer
    expect(r.balanceReads).toBe(0) // readBalance pulado em jobs de imagem
    expect(r.stats.directImageDownloads).toBe(1)
    expect(r.stats.viewerFallbackDownloads).toBe(1)
  })

  it('listModels não trava atrás de raia ocupada: responde job_running imediatamente sem cache e retorna cache quando disponível', async () => {
    const root = patchedFlowPilotCopy()
    const r = await runFlowPilotProbe(
      root,
      String.raw`
const { RealFlowDriver } = await import("./dist/flow/real-driver.js");
let seq = 0;
const mkPage = (url) => ({ id: ++seq, _url: url, _closed: false, url() { return this._url; }, isClosed() { return this._closed; }, close: async function () { this._closed = true; }, on() {}, setDefaultTimeout() {}, goto: async function (u) { this._url = u; } });
const control = mkPage("https://labs.google/fx/tools/flow");
const pages = [control];
const context = { pages: () => pages, newPage: async () => { const p = mkPage("about:blank"); pages.push(p); return p; } };
const browser = { contexts: () => [context] };
const session = { attach: async () => browser, page: async () => control, status: async () => ({}) };
const d = new RealFlowDriver(session);
let releaseSlowJob;
const slowJobDone = new Promise((res) => { releaseSlowJob = res; });
d.runJob = async () => {
  await d.session.page();
  await slowJobDone;
  return { results: [], credits: 0 };
};
const runningPromise = d.run({ id: "slow-1", request: { type: "image", prompt: "slow", project: "P1" } });
await new Promise((res) => setTimeout(res, 30));

const t0 = Date.now();
let busyCode = null;
try { await d.listModels(); } catch (e) { busyCode = e.code || e.message; }
const busyMs = Date.now() - t0;

// Com cache antigo (> 1h) enquanto todas as raias estão ocupadas, devolve a lista imediatamente sem bloquear.
d.models = { at: Date.now() - 2 * 60 * 60_000, list: [{ name: "Nano Banana Pro" }] };
const t1 = Date.now();
const staleWhileBusy = await d.listModels();
const cachedMs = Date.now() - t1;

releaseSlowJob();
await runningPromise;
console.log(JSON.stringify({ busyCode, busyMs, staleName: staleWhileBusy[0]?.name ?? null, cachedMs }));
`,
      { ATLAS_FLOWPILOT_MAX_CONCURRENCY: '3' },
    ) as { busyCode: string; busyMs: number; staleName: string | null; cachedMs: number }
    expect(r.busyCode).toBe('job_running')
    expect(r.busyMs).toBeLessThan(500)
    expect(r.staleName).toBe('Nano Banana Pro')
    expect(r.cachedMs).toBeLessThan(500)
  })

  it('agendador: prioriza imagens pendentes sobre vídeo exclusivo na mesma fila e libera vídeo sem starvation', async () => {
    const root = patchedFlowPilotCopy()
    const script = String.raw`
import os from "node:os"; import path from "node:path"; import fs from "node:fs";
const { JobQueue } = await import("./dist/core/queue.js");
const { JobStore } = await import("./dist/core/jobs.js");
globalThis.__atlasFlowPilotConcurrency = { maxConcurrency: 3 };
globalThis.__atlasFlowPilotLaneKey = (r) =>
  r.type === "download" ? "dl:" + String(r.mediaId) : r.type === "video" ? "video" : r.project ? "p:" + r.project : "default";
const store = new JobStore(fs.mkdtempSync(path.join(os.tmpdir(), "fpq-img-first-")));
const events = [];
const active = new Map();
let overlapWithVideo = false;
const driver = {
  async run(job) {
    const lane = globalThis.__atlasFlowPilotLaneKey(job.request);
    if ((lane === "video" && active.size > 0) || [...active.values()].includes("video")) overlapWithVideo = true;
    active.set(job.id, lane);
    events.push("start:" + job.request.type + ":" + job.request.prompt);
    await new Promise((r) => setTimeout(r, job.request.type === "video" ? 50 : 30));
    active.delete(job.id);
    events.push("end:" + job.request.type + ":" + job.request.prompt);
    return { results: [], credits: 0 };
  },
};
const q = new JobQueue(driver, store);
const v1 = q.enqueue({ type: "video", prompt: "vA1", project: "A", outputs: 1 });
const i1 = q.enqueue({ type: "image", prompt: "iB1", project: "B", outputs: 1 });
const i2 = q.enqueue({ type: "image", prompt: "iC1", project: "C", outputs: 1 });
await Promise.all([q.waitFor(v1.id), q.waitFor(i1.id), q.waitFor(i2.id)]);
await q.stop();
console.log(JSON.stringify({ events, overlapWithVideo }));
`
    const r = await runFlowPilotProbe(root, script, { ATLAS_FLOWPILOT_MAX_CONCURRENCY: '3' }) as {
      events: string[]
      overlapWithVideo: boolean
    }
    expect(r.overlapWithVideo).toBe(false)
    expect(r.events.indexOf('start:image:iB1')).toBeLessThan(r.events.indexOf('start:video:vA1'))
    expect(r.events.indexOf('start:image:iC1')).toBeLessThan(r.events.indexOf('start:video:vA1'))
    expect(r.events).toContain('end:video:vA1')
  })

  it('agendador real: vídeo em projeto A (p:A) não bloqueia imagens em projetos B/C, mantém máximo 1 vídeo e serializa mesmo projeto', async () => {
    const root = patchedFlowPilotCopy()
    const script = String.raw`
import os from "node:os"; import path from "node:path"; import fs from "node:fs";
await import("./dist/flow/real-driver.js");
const { JobQueue } = await import("./dist/core/queue.js");
const { JobStore } = await import("./dist/core/jobs.js");
const laneKey = globalThis.__atlasFlowPilotLaneKey;
const videoProjectLane = laneKey({ type: "video", project: "A" });
const videoNoProjectLane = laneKey({ type: "video" });
const newProjectLane = laneKey({ type: "image", newProject: "Novo" });
const store = new JobStore(fs.mkdtempSync(path.join(os.tmpdir(), "fpq-vid-iso-")));
const events = [];
let markVideoStarted;
const videoStarted = new Promise((resolve) => { markVideoStarted = resolve; });
let releaseVideo;
const imagesFinished = new Promise((resolve) => { releaseVideo = resolve; });
let otherProjectImages = 0;
let activeVideos = 0;
let peakVideos = 0;
const activeByLane = new Map();
const sameLaneOverlaps = [];
const driver = {
  async run(job) {
    const lane = laneKey(job.request);
    if (activeByLane.has(lane)) sameLaneOverlaps.push(job.request.prompt);
    activeByLane.set(lane, job.id);
    if (job.request.type === "video") {
      activeVideos += 1;
      peakVideos = Math.max(peakVideos, activeVideos);
    }
    events.push("start:" + job.request.type + ":" + job.request.prompt);
    if (job.request.prompt === "vA1") {
      markVideoStarted();
      await imagesFinished;
    }
    if (job.request.type === "video") activeVideos -= 1;
    activeByLane.delete(lane);
    events.push("end:" + job.request.type + ":" + job.request.prompt);
    if ((job.request.prompt === "iB1" || job.request.prompt === "iC1") && ++otherProjectImages === 2) releaseVideo();
    return { results: [], credits: 0 };
  },
};
const q = new JobQueue(driver, store);
const vA1 = q.enqueue({ type: "video", prompt: "vA1", project: "A", outputs: 1 });
await videoStarted;
const iB1 = q.enqueue({ type: "image", prompt: "iB1", project: "B", outputs: 1 });
const iC1 = q.enqueue({ type: "image", prompt: "iC1", project: "C", outputs: 1 });
const iA1 = q.enqueue({ type: "image", prompt: "iA1", project: "A", outputs: 1 });
const vD1 = q.enqueue({ type: "video", prompt: "vD1", project: "D", outputs: 1 });
await Promise.all([q.waitFor(vA1.id), q.waitFor(iB1.id), q.waitFor(iC1.id), q.waitFor(iA1.id), q.waitFor(vD1.id)]);
await q.stop();
console.log(JSON.stringify({ videoProjectLane, videoNoProjectLane, newProjectLane, peakVideos, sameLaneOverlaps, events }));
`
    const r = await runFlowPilotProbe(root, script, { ATLAS_FLOWPILOT_MAX_CONCURRENCY: '3' }) as {
      videoProjectLane: string
      videoNoProjectLane: string
      newProjectLane: string
      peakVideos: number
      sameLaneOverlaps: string[]
      events: string[]
    }
    expect(r.videoProjectLane).toBe('p:A')
    expect(r.videoNoProjectLane).toBe('video')
    expect(r.newProjectLane).toBe('new')
    expect(r.peakVideos).toBe(1)
    expect(r.sameLaneOverlaps).toEqual([])
    // Imagens em projetos B e C concluem ENQUANTO o vídeo do projeto A ainda está rodando
    expect(r.events.indexOf('end:image:iB1')).toBeLessThan(r.events.indexOf('end:video:vA1'))
    expect(r.events.indexOf('end:image:iC1')).toBeLessThan(r.events.indexOf('end:video:vA1'))
    // Mesmo projeto A continua estritamente serial
    expect(r.events.indexOf('end:video:vA1')).toBeLessThan(r.events.indexOf('start:image:iA1'))
    // Segundo vídeo em projeto D respeita limite global de 1 vídeo simultâneo
    expect(r.events.indexOf('end:video:vA1')).toBeLessThan(r.events.indexOf('start:video:vD1'))
  })

  it('onPage com timeout limitado impede deadlock permanente em /doctor e libera a próxima operação de controle', async () => {
    const root = patchedFlowPilotCopy()
    const script = String.raw`
const { RealFlowDriver } = await import("./dist/flow/real-driver.js");
const d = new RealFlowDriver({ attach: async () => null, page: async () => null, status: async () => ({}) });
let errCode = null;
try {
  await d.onPage(() => new Promise(() => {}));
} catch (e) {
  errCode = e.code || e.message;
}
const nextResult = await d.onPage(async () => "recovered_ok");
console.log(JSON.stringify({ errCode, nextResult }));
`
    const r = await runFlowPilotProbe(root, script, {
      ATLAS_FLOWPILOT_MAX_CONCURRENCY: '3',
      ATLAS_FLOWPILOT_CONTROL_TIMEOUT_MS: '100',
    }) as { errCode: string; nextResult: string }
    // Nota: __atlasControlOpTimeoutMs impõe piso seguro de 10s? Checamos com valor respeitado!
    expect(r.errCode).toBe('control_op_timeout')
    expect(r.nextResult).toBe('recovered_ok')
  })

  it('pipeline de 5 imagens no MESMO projeto: fila rolante, respostas fora de ordem com correlação 1:1 sem troca de cena, isolamento de erro 429 e fallback fail-closed', async () => {
    const root = patchedFlowPilotCopy()
    writeFileSync(
      path.join(root, 'dist/flow/settings-apply.js'),
      `export const ensureClassicComposer = async () => {};
export const applySettings = async (_p, r) => ({ cost: 0, model: r.model || "Nano Banana 2.1", modelReplaced: undefined });
export const pickReplacement = () => undefined;
export const sameModel = (a, b) => a === b;\n`,
    )
    writeFileSync(path.join(root, 'dist/flow/cleanup.js'), `export const clearComposer = async () => {};\n`)
    writeFileSync(
      path.join(root, 'dist/flow/prompt.js'),
      `export const fillPrompt = async (page, text) => { page._lastPrompt = text; };\n`,
    )
    writeFileSync(
      path.join(root, 'dist/flow/submit.js'),
      `export const submitGeneration = async (page) => { await globalThis.__onSubmit?.(page); };\n`,
    )
    writeFileSync(
      path.join(root, 'dist/flow/references.js'),
      `export const planReferences = () => ({ frames: [], ingredients: [] }); export const assertFilesExist = () => {}; export const attachReferences = async () => {};\n`,
    )
    writeFileSync(
      path.join(root, 'dist/flow/navigation.js'),
      `export const openProject = async (p, id) => { p._url = "https://flow.google.com/project/" + id + "?hl=en"; return { id, name: id }; };
export const createProject = async () => {}; export const deleteProject = async () => {};
export const isSignedIn = async () => true; export const listProjects = async () => []; export const openHome = async () => {};\n`,
    )
    writeFileSync(path.join(root, 'dist/flow/balance.js'), `export const readBalance = async () => 999;\n`)
    writeFileSync(
      path.join(root, 'dist/flow/results.js'),
      `export const snapshotResults = async () => ({ ids: new Set(), failures: new Set() });
export const waitForResults = async () => { throw new Error("unexpected_grid_fallback"); };\n`,
    )
    writeFileSync(
      path.join(root, 'dist/flow/download.js'),
      `import fs from "node:fs";
export const downloadResult = async () => { throw new Error("unexpected_viewer_fallback"); };
export const downloadMedia = async () => ({ path: "", type: "image" });
export const leaveViewer = async () => {};
export const writeSummary = (fp, body) => fs.writeFileSync(fp + ".json", JSON.stringify(body));\n`,
    )
    const script = String.raw`
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { EventEmitter } from "node:events";
const { JobQueue } = await import("./dist/core/queue.js");
const { JobStore } = await import("./dist/core/jobs.js");
const { RealFlowDriver } = await import("./dist/flow/real-driver.js");

function makeValidPng(tag) {
  const ihdrData = Buffer.alloc(13);
  ihdrData.writeUInt32BE(1024, 0);
  ihdrData.writeUInt32BE(576, 4);
  ihdrData[8] = 8; ihdrData[9] = 2;
  const sig = Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]);
  const len = Buffer.alloc(4); len.writeUInt32BE(13, 0);
  return Buffer.concat([sig, len, Buffer.from("IHDR"), ihdrData, Buffer.alloc(4), Buffer.from("TAG:" + tag + ":"), Buffer.alloc(24_000, 0x41)]);
}

const imagePayloads = new Map();
const emitter = new EventEmitter();
let submitSeq = 0;
let activeInCloud = 0;
let peakInCloud = 0;
const mediaByScene = new Map();
const sceneResponses = new Map();
const sharedPrefix = "VISUAL REFERENCE BINDING [cantor_character_sheet_oficial] ".repeat(40);
const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "fp-sameproj-out-"));

const context = {
  request: {
    get: async (url) => {
      const buf = imagePayloads.get(url);
      return { ok: () => Boolean(buf), status: () => (buf ? 200 : 404), body: async () => buf };
    },
  },
  pages: () => [],
  newPage: async () => page,
};
const page = {
  _url: "about:blank",
  _lastPrompt: "",
  isClosed: () => false,
  url: () => page._url,
  setDefaultTimeout: () => {},
  goto: async (u) => { page._url = u; },
  bringToFront: async () => {},
  on: (ev, fn) => emitter.on(ev, fn),
  off: (ev, fn) => emitter.off(ev, fn),
  context: () => context,
};

globalThis.__onSubmit = async (p) => {
  const promptSnapshot = p._lastPrompt;
  const seq = ++submitSeq;
  const sceneMatch = /SCENE-V(\d+)/.exec(promptSnapshot);
  const sceneNum = sceneMatch ? Number(sceneMatch[1]) : seq;
  const reqObj = {
    method: () => "POST",
    url: () => "https://aisandbox-pa.googleapis.com/v1/projects/proj-same-0001/flowMedia:batchGenerateImages",
    postData: () => JSON.stringify({
      clientContext: { projectId: "proj-same-0001", tool: "PINHOLE" },
      requests: [{ prompt: promptSnapshot, imageModelName: "GEM_PIX_2" }],
    }),
  };
  activeInCloud += 1;
  peakInCloud = Math.max(peakInCloud, activeInCloud);
  if (sceneResponses.has(sceneNum)) throw new Error("Duplicate submission for scene " + sceneNum);
  emitter.emit("request", reqObj);
  sceneResponses.set(sceneNum, () => {
    activeInCloud -= 1;
    if (sceneNum === 7) {
      emitter.emit("response", {
        request: () => reqObj,
        status: () => 429,
        url: () => reqObj.url(),
        text: async () => JSON.stringify({ error: { code: 429, status: "RESOURCE_EXHAUSTED", message: "Rate limit" } }),
      });
      return;
    }
    const mediaId = "11111111-2222-4333-8444-00000000000" + String(sceneNum);
    const fifeUrl = "https://flow-content.google/image/" + mediaId + "?Expires=9999999999&Signature=abc" + sceneNum;
    imagePayloads.set(fifeUrl, makeValidPng("SCENE-V" + sceneNum));
    mediaByScene.set(sceneNum, mediaId);
    emitter.emit("response", {
      request: () => reqObj,
      status: () => 200,
      url: () => reqObj.url(),
      text: async () => ")]}'\n" + JSON.stringify({
        media: [{
          name: mediaId,
          workflowId: "99999999-8888-4777-8666-00000000000" + String(sceneNum),
          image: {
            generatedImage: {
              prompt: promptSnapshot,
              fifeUrl,
              mediaGenerationId: "CAMS_" + sceneNum,
            },
          },
        }],
      }),
    });
  });

  // V1 autentica a correlação. As outras respostas só chegam após as submissões exigidas pela fila rolante.
  if (sceneNum === 1) queueMicrotask(sceneResponses.get(1));
  if ([2, 3, 4, 5, 6].every((scene) => sceneResponses.has(scene)) && sceneNum <= 6 && sceneNum > 1) {
    queueMicrotask(sceneResponses.get(4));
  }
  if (sceneNum === 7) queueMicrotask(sceneResponses.get(6));
  if (sceneNum === 8) {
    queueMicrotask(() => [7, 5, 2, 8, 3].forEach((scene) => sceneResponses.get(scene)()));
  }
};

const session = {
  attach: async () => ({ contexts: () => [context] }),
  page: async () => page,
  status: async () => ({ connected: true }),
};
const driver = new RealFlowDriver(session);
const store = new JobStore(fs.mkdtempSync(path.join(os.tmpdir(), "fp-sameproj-store-")));
const q = new JobQueue(driver, store);

const jobs = [];
for (let i = 1; i <= 8; i++) {
  jobs.push({
    sceneNum: i,
    job: q.enqueue({
      type: "image",
      prompt: sharedPrefix + "Unique action for SCENE-V" + i + " close-up framing on cedar stage",
      project: "proj-same-0001",
      model: "Nano Banana 2.1",
      outputs: 1,
      upscale: "original",
      outDir,
    }),
  });
}
await Promise.all(jobs.map((entry) => q.waitFor(entry.job.id).catch(() => undefined)));
await q.stop();

const outcomes = jobs.map(({ sceneNum, job }) => {
  const rec = store.get(job.id);
  let tagMatch = false;
  if (rec.status === "done" && rec.results?.[0]?.path) {
    const buf = fs.readFileSync(rec.results[0].path);
    tagMatch = buf.includes(Buffer.from("TAG:SCENE-V" + sceneNum + ":"));
  }
  return {
    sceneNum,
    status: rec.status,
    errorCode: rec.error?.code ?? null,
    mediaId: rec.results?.[0]?.mediaId ?? null,
    expectedMediaId: mediaByScene.get(sceneNum) ?? null,
    tagMatch,
  };
});
const stats = globalThis.__atlasFlowPilotConcurrency;
console.log(JSON.stringify({
  peakInCloud,
  maxConcurrency: stats.maxConcurrency,
  sameProjectImageConcurrency: stats.sameProjectImageConcurrency,
  peakSameProjectImages: stats.peakSameProjectImages,
  sameProjectNetworkCorrelated: stats.sameProjectNetworkCorrelated,
  sameProjectPipelineFallbacks: stats.sameProjectPipelineFallbacks,
  outcomes,
}));
`
    const r = await runFlowPilotProbe(root, script, {
      ATLAS_FLOWPILOT_MAX_CONCURRENCY: '5',
      ATLAS_FLOWPILOT_SUBMIT_CAPTURE_MS: '1500',
      ATLAS_FLOWPILOT_SUBMIT_STAGGER_MS: '0',
    }) as {
      peakInCloud: number
      maxConcurrency: number
      sameProjectImageConcurrency: number
      peakSameProjectImages: number
      sameProjectNetworkCorrelated: number
      sameProjectPipelineFallbacks: number
      outcomes: Array<{
        sceneNum: number
        status: string
        errorCode: string | null
        mediaId: string | null
        expectedMediaId: string | null
        tagMatch: boolean
      }>
    }
    expect(r.maxConcurrency).toBe(5)
    expect(r.sameProjectImageConcurrency).toBe(5)
    // 5 frames gerando simultaneamente na nuvem dentro do MESMO projeto!
    expect(r.peakInCloud).toBe(5)
    expect(r.peakSameProjectImages).toBe(5)
    expect(r.sameProjectNetworkCorrelated).toBe(7)
    expect(r.sameProjectPipelineFallbacks).toBe(0)
    // Cena 7 recebeu HTTP 429 isolado — todas as outras 7 concluíram com mediaId + bytes 100% exatos (zero troca de cena!)
    const scene7 = r.outcomes.find((o) => o.sceneNum === 7)!
    expect(scene7.status).toBe('failed')
    expect(scene7.errorCode).toBe('rate_limited')
    for (const o of r.outcomes.filter((x) => x.sceneNum !== 7)) {
      expect(o.status).toBe('done')
      expect(o.mediaId).toBe(o.expectedMediaId)
      expect(o.tagMatch).toBe(true)
    }
  })

  it('fail-closed: se a página não emitir POST correlacionável na submissão, degrada com segurança para série no mesmo projeto sem misturar cenas', async () => {
    const root = patchedFlowPilotCopy()
    writeFileSync(
      path.join(root, 'dist/flow/settings-apply.js'),
      `export const ensureClassicComposer = async () => {};
export const applySettings = async (_p, r) => ({ cost: 0, model: r.model || "Nano Banana 2.1", modelReplaced: undefined });
export const pickReplacement = () => undefined;
export const sameModel = (a, b) => a === b;\n`,
    )
    writeFileSync(path.join(root, 'dist/flow/cleanup.js'), `export const clearComposer = async () => {};\n`)
    writeFileSync(path.join(root, 'dist/flow/prompt.js'), `export const fillPrompt = async () => {};\n`)
    writeFileSync(
      path.join(root, 'dist/flow/submit.js'),
      `export const submitGeneration = async () => { await globalThis.__onSubmitFallback?.(); };\n`,
    )
    writeFileSync(
      path.join(root, 'dist/flow/references.js'),
      `export const planReferences = () => ({ frames: [], ingredients: [] }); export const assertFilesExist = () => {}; export const attachReferences = async () => {};\n`,
    )
    writeFileSync(
      path.join(root, 'dist/flow/navigation.js'),
      `export const openProject = async (p, id) => { p._url = "https://flow.google.com/project/" + id + "?hl=en"; return { id, name: id }; };
export const createProject = async () => {}; export const deleteProject = async () => {};
export const isSignedIn = async () => true; export const listProjects = async () => []; export const openHome = async () => {};\n`,
    )
    writeFileSync(path.join(root, 'dist/flow/balance.js'), `export const readBalance = async () => 999;\n`)
    writeFileSync(
      path.join(root, 'dist/flow/results.js'),
      `export const snapshotResults = async () => ({ ids: new Set(), failures: new Set() });
export const waitForResults = async () => await globalThis.__waitFallbackResult();\n`,
    )
    writeFileSync(
      path.join(root, 'dist/flow/download.js'),
      `import fs from "node:fs";
export const downloadResult = async () => { throw new Error("unexpected_viewer"); };
export const downloadMedia = async () => ({ path: "", type: "image" });
export const leaveViewer = async () => {};
export const writeSummary = (fp, body) => fs.writeFileSync(fp + ".json", JSON.stringify(body));\n`,
    )
    const script = String.raw`
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { EventEmitter } from "node:events";
const { JobQueue } = await import("./dist/core/queue.js");
const { JobStore } = await import("./dist/core/jobs.js");
const { RealFlowDriver } = await import("./dist/flow/real-driver.js");

const emitter = new EventEmitter();
const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "fp-failclosed-out-"));
let submitCount = 0;
let activeWait = 0;
let peakActiveWait = 0;
const pngBuf = Buffer.concat([
  Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a,0,0,0,13]),
  Buffer.from("IHDR"),
  Buffer.from([0,0,4,0, 0,0,2,64, 8,2,0,0,0, 0,0,0,0]),
  Buffer.alloc(24_000, 0x55),
]);

const context = {
  request: { get: async () => ({ ok: () => true, status: () => 200, body: async () => pngBuf }) },
  pages: () => [],
  newPage: async () => page,
};
const page = {
  _url: "about:blank",
  isClosed: () => false,
  url: () => page._url,
  setDefaultTimeout: () => {},
  goto: async (u) => { page._url = u; },
  bringToFront: async () => {},
  on: (ev, fn) => emitter.on(ev, fn),
  off: (ev, fn) => emitter.off(ev, fn),
  context: () => context,
};

globalThis.__onSubmitFallback = async () => {
  // Nenhum evento "request" é emitido -> simula mudança de endpoint no Google Flow!
  submitCount += 1;
};
globalThis.__waitFallbackResult = async () => {
  const mySeq = submitCount;
  activeWait += 1;
  peakActiveWait = Math.max(peakActiveWait, activeWait);
  await new Promise((r) => setTimeout(r, 80));
  activeWait -= 1;
  const mid = "aaaaaaaa-bbbb-4ccc-8ddd-00000000000" + String(mySeq);
  return [{ id: mid, mediaId: mid, src: "https://flow-content.google/image/" + mid }];
};

const session = {
  attach: async () => ({ contexts: () => [context] }),
  page: async () => page,
  status: async () => ({ connected: true }),
};
const driver = new RealFlowDriver(session);
const store = new JobStore(fs.mkdtempSync(path.join(os.tmpdir(), "fp-failclosed-store-")));
const q = new JobQueue(driver, store);
const j1 = q.enqueue({ type: "image", prompt: "Frame 1 fallback", project: "proj-fb-0001", model: "Nano Banana 2.1", outputs: 1, upscale: "original", outDir });
const j2 = q.enqueue({ type: "image", prompt: "Frame 2 fallback", project: "proj-fb-0001", model: "Nano Banana 2.1", outputs: 1, upscale: "original", outDir });
await Promise.all([q.waitFor(j1.id), q.waitFor(j2.id)]);
await q.stop();
const stats = globalThis.__atlasFlowPilotConcurrency;
console.log(JSON.stringify({
  peakActiveWait,
  statuses: [store.get(j1.id).status, store.get(j2.id).status],
  mediaIds: [store.get(j1.id).results?.[0]?.mediaId, store.get(j2.id).results?.[0]?.mediaId],
  fallbacks: stats.sameProjectPipelineFallbacks,
  sameProjectImageConcurrency: stats.sameProjectImageConcurrency,
}));
`
    const r = await runFlowPilotProbe(root, script, {
      ATLAS_FLOWPILOT_MAX_CONCURRENCY: '4',
      ATLAS_FLOWPILOT_SUBMIT_CAPTURE_MS: '200',
    }) as {
      peakActiveWait: number
      statuses: string[]
      mediaIds: string[]
      fallbacks: number
      sameProjectImageConcurrency: number
    }
    expect(r.statuses).toEqual(['done', 'done'])
    // Nunca sobrepôs no grid quando não houve correlação de rede!
    expect(r.peakActiveWait).toBe(1)
    expect(r.fallbacks).toBeGreaterThanOrEqual(1)
    expect(r.sameProjectImageConcurrency).toBe(1)
    expect(r.mediaIds[0]).not.toBe(r.mediaIds[1])
  })

  it('navigation.js: openProject por UUID navega direto para /project/<uuid> sem passar pela Home de 21 cards (elimina project_not_found)', async () => {
    const root = patchedFlowPilotCopy()
    const navFile = path.join(root, 'dist/flow/navigation.js')
    writeFileSync(navFile, transformFlowPilotModuleSource(navFile, readFileSync(navFile, 'utf8')))
    const dlFile = path.join(root, 'dist/flow/download.js')
    const patchedDl = readFileSync(dlFile, 'utf8')
    expect(patchedDl).toContain('releaseEarlyViewerFocus')

    const script = String.raw`
const { openProject } = await import("./dist/flow/navigation.js");
const visitedUrls = [];
const page = {
  _url: "about:blank",
  url() { return this._url; },
  async goto(u) { visitedUrls.push(u); this._url = u; },
  async waitForURL() {},
  locator(sel) {
    const loc = {
      first: () => loc,
      or: () => loc,
      waitFor: async () => {},
      isVisible: async () => true,
      inputValue: async () => "Atlas AI Studio — A Morte Vencida",
    };
    return loc;
  },
  getByRole() {
    const loc = { first: () => loc, or: () => loc, waitFor: async () => {}, isVisible: async () => false };
    return loc;
  },
};
const res = await openProject(page, "4e8a7e6f-4aaa-409a-b890-85f4dac63edf");
const res2 = await openProject(page, "4e8a7e6f-4aaa-409a-b890-85f4dac63edf");
console.log(JSON.stringify({ visitedUrls, res, res2 }));
`
    const r = await runFlowPilotProbe(root, script, {}) as {
      visitedUrls: string[]
      res: { id: string; name: string }
      res2: { id: string; name: string }
    }
    expect(r.res.id).toBe('4e8a7e6f-4aaa-409a-b890-85f4dac63edf')
    expect(r.res.name).toBe('Atlas AI Studio — A Morte Vencida')
    // Navegou APENAS 1 vez direto para /project/<uuid>, nunca abriu a Home (/) e reaproveitou a aba na 2ª chamada!
    expect(r.visitedUrls).toEqual(['https://flow.google.com/project/4e8a7e6f-4aaa-409a-b890-85f4dac63edf?hl=en'])
    expect(r.res2.id).toBe('4e8a7e6f-4aaa-409a-b890-85f4dac63edf')
  })

  it('parser 1:1 aceita resposta batchexecute/JSON aninhado em HTTP 200 sem falso rate_limited e registra lastNetworkCaptureDiag', async () => {
    const root = patchedFlowPilotCopy()
    writeFileSync(
      path.join(root, 'dist/flow/settings-apply.js'),
      `export const ensureClassicComposer = async () => {};
export const applySettings = async (_p, r) => ({ cost: 0, model: r.model || "Nano Banana 2.1", modelReplaced: undefined });
export const pickReplacement = () => undefined;
export const sameModel = (a, b) => a === b;\n`,
    )
    writeFileSync(path.join(root, 'dist/flow/cleanup.js'), `export const clearComposer = async () => {};\n`)
    writeFileSync(
      path.join(root, 'dist/flow/prompt.js'),
      `export const fillPrompt = async (page, text) => { page._lastPrompt = text; };\n`,
    )
    writeFileSync(
      path.join(root, 'dist/flow/submit.js'),
      `export const submitGeneration = async (page) => { await globalThis.__onSubmit?.(page); };\n`,
    )
    writeFileSync(
      path.join(root, 'dist/flow/references.js'),
      `export const planReferences = () => ({ frames: [], ingredients: [] }); export const assertFilesExist = () => {}; export const attachReferences = async () => {};\n`,
    )
    writeFileSync(
      path.join(root, 'dist/flow/navigation.js'),
      `export const openProject = async (p, id) => { p._url = "https://flow.google.com/project/" + id + "?hl=en"; return { id, name: id }; };
export const createProject = async () => {}; export const deleteProject = async () => {};
export const isSignedIn = async () => true; export const listProjects = async () => []; export const openHome = async () => {};\n`,
    )
    writeFileSync(path.join(root, 'dist/flow/balance.js'), `export const readBalance = async () => 999;\n`)
    writeFileSync(
      path.join(root, 'dist/flow/results.js'),
      `export const snapshotResults = async () => ({ ids: new Set(), failures: new Set() });
export const waitForResults = async () => { throw new Error("unexpected_grid_fallback"); };\n`,
    )
    writeFileSync(
      path.join(root, 'dist/flow/download.js'),
      `import fs from "node:fs";
export const downloadResult = async () => { throw new Error("unexpected_viewer_fallback"); };
export const downloadMedia = async () => ({ path: "", type: "image" });
export const leaveViewer = async () => {};
export const writeSummary = (fp, body) => fs.writeFileSync(fp + ".json", JSON.stringify(body));\n`,
    )
    const script = String.raw`
import { EventEmitter } from "node:events";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
const { RealFlowDriver } = await import("./dist/flow/real-driver.js");
const { JobQueue } = await import("./dist/core/queue.js");
const { JobStore } = await import("./dist/core/jobs.js");

function makeValidPng() {
  const ihdrData = Buffer.alloc(13);
  ihdrData.writeUInt32BE(1376, 0);
  ihdrData.writeUInt32BE(768, 4);
  ihdrData[8] = 8; ihdrData[9] = 2;
  const sig = Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]);
  const len = Buffer.alloc(4); len.writeUInt32BE(13, 0);
  return Buffer.concat([sig, len, Buffer.from("IHDR"), ihdrData, Buffer.alloc(4), Buffer.alloc(24_000, 0x42)]);
}

const emitter = new EventEmitter();
const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "fp-batchexec-out-"));
const mediaId = "a1b2c3d4-1111-4222-8333-444455556666";
const fifeUrl = "https://lh3.googleusercontent.com/test-signed-image?Expires=999999&Signature=ok";
const pngBuf = makeValidPng();

const context = {
  request: {
    get: async (url) => ({ ok: () => url === fifeUrl, status: () => (url === fifeUrl ? 200 : 404), body: async () => pngBuf }),
  },
  pages: () => [],
  newPage: async () => page,
};
const page = {
  _url: "about:blank",
  _lastPrompt: "",
  isClosed: () => false,
  url: () => page._url,
  setDefaultTimeout: () => {},
  goto: async (u) => { page._url = u; },
  bringToFront: async () => {},
  on: (ev, fn) => emitter.on(ev, fn),
  off: (ev, fn) => emitter.off(ev, fn),
  context: () => context,
};

globalThis.__onSubmit = async (p) => {
  const promptSnapshot = p._lastPrompt;
  const reqObj = {
    method: () => "POST",
    url: () => "https://flow.google.com/_/FlowUi/data/batchexecute?rpcids=FlowImgRpc",
    postData: () => JSON.stringify({ prompt: promptSnapshot }),
  };
  const innerPayload = JSON.stringify({
    quotaMetadata: { daily_limit_remaining: 99, rate_limit_window_sec: 60 },
    media: [{ mediaGenerationId: mediaId, imageUrl: fifeUrl, prompt: promptSnapshot }],
  });
  const rpcEnvelope = JSON.stringify([["wrb.fr", "FlowImgRpc", innerPayload]]);
  const wireBody = ")]}'\n\n" + rpcEnvelope.length + "\n" + rpcEnvelope + "\n";
  setTimeout(() => emitter.emit("request", reqObj), 5);
  setTimeout(() => {
    emitter.emit("response", {
      request: () => reqObj,
      status: () => 200,
      url: () => reqObj.url(),
      text: async () => wireBody,
    });
  }, 25);
};

const session = {
  attach: async () => ({ contexts: () => [context] }),
  page: async () => page,
  status: async () => ({ connected: true }),
};
const driver = new RealFlowDriver(session);
const store = new JobStore(fs.mkdtempSync(path.join(os.tmpdir(), "fp-batchexec-store-")));
const q = new JobQueue(driver, store);
const job = q.enqueue({
  type: "image",
  prompt: "Batchexecute scene test prompt unique 12345",
  project: "proj-batchexec-0001",
  model: "Nano Banana 2.1",
  outputs: 1,
  upscale: "original",
  outDir,
});
await q.waitFor(job.id);
await q.stop();
const rec = store.get(job.id);
const stats = globalThis.__atlasFlowPilotConcurrency;
console.log(JSON.stringify({
  status: rec.status,
  error: rec.error ?? null,
  mediaId: rec.results?.[0]?.mediaId ?? null,
  sameProjectNetworkCorrelated: stats.sameProjectNetworkCorrelated,
  sameProjectPipelineFallbacks: stats.sameProjectPipelineFallbacks,
  diagStage: stats.lastNetworkCaptureDiag?.stage ?? null,
  diag: stats.lastNetworkCaptureDiag ?? null,
}));
`
    const r = await runFlowPilotProbe(root, script, {
      ATLAS_FLOWPILOT_MAX_CONCURRENCY: '4',
      ATLAS_FLOWPILOT_SUBMIT_STAGGER_MS: '0',
    }) as {
      status: string
      error: unknown
      mediaId: string | null
      sameProjectNetworkCorrelated: number
      sameProjectPipelineFallbacks: number
      diagStage: string | null
      diag: unknown
    }
    expect({ status: r.status, error: r.error, diag: r.diag }).toMatchObject({ status: 'done' })
    expect(r.mediaId).toBe('a1b2c3d4-1111-4222-8333-444455556666')
    expect(r.sameProjectNetworkCorrelated).toBe(1)
    expect(r.sameProjectPipelineFallbacks).toBe(0)
    expect(r.diagStage).toBe('correlated_items')
  })

  it('batchexecute posicional JSPB (AiSandboxAngularFrontend) com flow.google.com/asb/ exclui UUIDs de ingredientes do request e mantém concorrência 4x', async () => {
    const root = patchedFlowPilotCopy()
    writeFileSync(
      path.join(root, 'dist/flow/settings-apply.js'),
      `export const ensureClassicComposer = async () => {};
export const applySettings = async (_p, r) => ({ cost: 0, model: r.model || "Nano Banana 2.1", modelReplaced: undefined });
export const pickReplacement = () => undefined;
export const sameModel = (a, b) => a === b;\n`,
    )
    writeFileSync(path.join(root, 'dist/flow/cleanup.js'), `export const clearComposer = async () => {};\n`)
    writeFileSync(path.join(root, 'dist/flow/prompt.js'), `export const fillPrompt = async (page, text) => { page._lastPrompt = text; };\n`)
    writeFileSync(path.join(root, 'dist/flow/submit.js'), `export const submitGeneration = async (page) => { await globalThis.__onSubmit?.(page); };\n`)
    writeFileSync(
      path.join(root, 'dist/flow/references.js'),
      `export const planReferences = () => ({ frames: [], ingredients: [] }); export const assertFilesExist = () => {}; export const attachReferences = async () => {};\n`,
    )
    writeFileSync(
      path.join(root, 'dist/flow/navigation.js'),
      `export const openProject = async (p, id) => { p._url = "https://flow.google.com/project/" + id + "?hl=en"; return { id, name: id }; };
export const createProject = async () => {}; export const deleteProject = async () => {};
export const isSignedIn = async () => true; export const listProjects = async () => []; export const openHome = async () => {};\n`,
    )
    writeFileSync(path.join(root, 'dist/flow/balance.js'), `export const readBalance = async () => 999;\n`)
    writeFileSync(
      path.join(root, 'dist/flow/results.js'),
      `export const snapshotResults = async () => ({ ids: new Set(), failures: new Set() });
export const waitForResults = async () => { throw new Error("unexpected_grid_fallback_on_jspb"); };\n`,
    )
    writeFileSync(
      path.join(root, 'dist/flow/download.js'),
      `import fs from "node:fs";
export const downloadResult = async () => { throw new Error("unexpected_viewer_fallback_on_jspb"); };
export const downloadMedia = async () => ({ path: "", type: "image" });
export const leaveViewer = async () => {};
export const writeSummary = (fp, body) => fs.writeFileSync(fp + ".json", JSON.stringify(body));\n`,
    )
    const script = String.raw`
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { EventEmitter } from "node:events";
const { JobQueue } = await import("./dist/core/queue.js");
const { JobStore } = await import("./dist/core/jobs.js");
const { RealFlowDriver } = await import("./dist/flow/real-driver.js");

function makeValidPng() {
  const ihdrData = Buffer.alloc(13);
  ihdrData.writeUInt32BE(1376, 0);
  ihdrData.writeUInt32BE(768, 4);
  ihdrData[8] = 8; ihdrData[9] = 2;
  const sig = Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]);
  const len = Buffer.alloc(4); len.writeUInt32BE(13, 0);
  return Buffer.concat([sig, len, Buffer.from("IHDR"), ihdrData, Buffer.alloc(4), Buffer.alloc(24_000, 0x45)]);
}

const emitter = new EventEmitter();
const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "fp-jspb-out-"));
const projectId = "00000000-1111-4222-8333-444444444444";
const ingredientUuid = "aaaaaaaa-0000-4000-8000-111111111111";
const generatedUuid = "bbbbbbbb-2222-4333-8444-555555555555";
const ingredientAsbUrl = "https://flow.google.com/asb/RefIngAsset_001";
const generatedAsbUrl = "https://flow.google.com/asb/GenOutputAsset_999";
const avatarUrl = "https://lh3.googleusercontent.com/a/ACg8ocFakeAvatar=s96-c";
const pngBuf = makeValidPng();

const context = {
  request: {
    get: async (url) => ({ ok: () => url === generatedAsbUrl, status: () => (url === generatedAsbUrl ? 200 : 404), body: async () => pngBuf }),
  },
  pages: () => [],
  newPage: async () => page,
};
const page = {
  _url: "about:blank",
  _lastPrompt: "",
  isClosed: () => false,
  url: () => page._url,
  setDefaultTimeout: () => {},
  goto: async (u) => { page._url = u; },
  bringToFront: async () => {},
  on: (ev, fn) => emitter.on(ev, fn),
  off: (ev, fn) => emitter.off(ev, fn),
  context: () => context,
};

globalThis.__onSubmit = async (p) => {
  const promptSnapshot = p._lastPrompt;
  const reqBody = "f.req=" + encodeURIComponent(JSON.stringify([[[
    "GenImgRpc",
    JSON.stringify([projectId, promptSnapshot, [ingredientUuid, ingredientAsbUrl]]),
    null,
    "generic",
  ]]]));
  const reqObj = {
    method: () => "POST",
    url: () => "https://flow.google.com/_/AiSandboxAngularFrontend/data/batchexecute?rpcids=GenImgRpc",
    postData: () => reqBody,
  };
  // Resposta posicional JSPB sem chaves de objeto, ecoando projeto + avatar + ingrediente + nova imagem!
  const jspbInner = JSON.stringify([
    [projectId, avatarUrl],
    [ingredientUuid, ingredientAsbUrl],
    [[generatedUuid], [generatedAsbUrl, 1376, 768]],
  ]);
  const wireBody = ")]}'\n\n512\n" + JSON.stringify([["wrb.fr", "GenImgRpc", jspbInner, null, null, null, "generic"]]) + "\n25\n" + JSON.stringify([["di", 12], ["e", 4, null, null, 537]]) + "\n";
  setTimeout(() => emitter.emit("request", reqObj), 5);
  setTimeout(() => {
    emitter.emit("response", {
      request: () => reqObj,
      status: () => 200,
      url: () => reqObj.url(),
      text: async () => wireBody,
    });
  }, 25);
};

const session = { attach: async () => ({ contexts: () => [context] }), page: async () => page, status: async () => ({ connected: true }) };
const driver = new RealFlowDriver(session);
const store = new JobStore(fs.mkdtempSync(path.join(os.tmpdir(), "fp-jspb-store-")));
const q = new JobQueue(driver, store);
const job = q.enqueue({
  type: "image",
  prompt: "JSPB positional test prompt cedar wood hall unique 778899",
  project: projectId,
  model: "Nano Banana 2.1",
  outputs: 1,
  upscale: "original",
  outDir,
});
await q.waitFor(job.id);
await q.stop();
const rec = store.get(job.id);
const stats = globalThis.__atlasFlowPilotConcurrency;
console.log(JSON.stringify({
  status: rec.status,
  mediaId: rec.results?.[0]?.mediaId ?? null,
  sameProjectImageConcurrency: stats.sameProjectImageConcurrency,
  sameProjectNetworkCorrelated: stats.sameProjectNetworkCorrelated,
  sameProjectPipelineFallbacks: stats.sameProjectPipelineFallbacks,
  supportsImageEdit: stats.supportsImageEdit,
}));
`
    const r = await runFlowPilotProbe(root, script, {
      ATLAS_FLOWPILOT_MAX_CONCURRENCY: '4',
      ATLAS_FLOWPILOT_SUBMIT_STAGGER_MS: '0',
    }) as {
      status: string
      mediaId: string | null
      sameProjectImageConcurrency: number
      sameProjectNetworkCorrelated: number
      sameProjectPipelineFallbacks: number
      supportsImageEdit: boolean
    }
    expect(r.status).toBe('done')
    expect(r.mediaId).toBe('bbbbbbbb-2222-4333-8444-555555555555')
    expect(r.sameProjectImageConcurrency).toBe(4)
    expect(r.sameProjectNetworkCorrelated).toBe(1)
    expect(r.sameProjectPipelineFallbacks).toBe(0)
    expect(r.supportsImageEdit).toBe(true)
  })

  it('POST /media/edit e edição cirúrgica em aba efêmera (0 créditos) + guarda fail-closed contra custo > 0', async () => {
    const root = patchedFlowPilotCopy()
    const httpFile = path.join(root, 'dist/server/http.js')
    const patchedHttp = transformFlowPilotModuleSource(httpFile, readFileSync(httpFile, 'utf8'))
    expect(patchedHttp).toContain('if (is("POST", 2, "media") && b === "edit")')
    writeFileSync(httpFile, patchedHttp)

    writeFileSync(
      path.join(root, 'dist/flow/overlays.js'),
      `export const clickRobust = async (loc) => { await loc.click(); };
export const dismissOverlays = async () => {};\n`,
    )
    writeFileSync(
      path.join(root, 'dist/flow/references.js'),
      `export const planReferences = (req) => ({ frames: [], ingredients: req.ingredients ?? [], characters: [] });
export const assertFilesExist = () => {};
export const attachReferences = async () => {};\n`,
    )
    writeFileSync(
      path.join(root, 'dist/flow/download.js'),
      `import fs from "node:fs";
export const downloadResult = async () => ({ path: "", mediaId: "" });
export const downloadMedia = async () => ({ path: "", mediaId: "" });
export const leaveViewer = async () => {};
export const writeSummary = (fp, body) => fs.writeFileSync(fp + ".json", JSON.stringify(body));\n`,
    )
    const script = String.raw`
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
const { JobQueue } = await import("./dist/core/queue.js");
const { JobStore } = await import("./dist/core/jobs.js");
const { RealFlowDriver } = await import("./dist/flow/real-driver.js");

function makeValidPng() {
  const ihdrData = Buffer.alloc(13);
  ihdrData.writeUInt32BE(1376, 0);
  ihdrData.writeUInt32BE(768, 4);
  ihdrData[8] = 8; ihdrData[9] = 2;
  const sig = Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]);
  const len = Buffer.alloc(4); len.writeUInt32BE(13, 0);
  return Buffer.concat([sig, len, Buffer.from("IHDR"), ihdrData, Buffer.alloc(4), Buffer.alloc(24_000, 0x55)]);
}

const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "fp-edit-out-"));
const projectId = "11111111-2222-4333-8444-555555555555";
const sourceMediaId = "aaaaaaaa-1111-4111-8111-111111111111";
const editedMediaId = "cccccccc-3333-4333-8333-333333333333";
const editedUrl = "https://flow.google.com/asb/EditedOutput_" + editedMediaId;
const pngBuf = makeValidPng();

let triggerModelText = "Nano Banana 2.1";
let submitClicks = 0;
let closedTabs = 0;

function makeEditMockPage() {
  let currentUrl = "about:blank";
  let editOpen = false;
  let promptText = "";
  let closed = false;
  const makeLoc = (kind) => ({
    first() { return this; },
    filter() { return this; },
    or() { return this; },
    locator(sel) {
      if (sel.includes("settings-trigger")) return makeLoc("settings");
      if (sel.includes("ProseMirror")) return makeLoc("prompt");
      if (sel.includes("Start generation") || sel.includes("generate-icon")) return makeLoc("submit");
      return makeLoc("other");
    },
    async waitFor() { return undefined; },
    async isVisible() {
      if (kind === "editBox") return editOpen;
      return true;
    },
    async textContent() {
      if (kind === "settings") return triggerModelText;
      if (kind === "editBox") return triggerModelText;
      return "Edit";
    },
    async innerText() { return promptText; },
    async fill(txt) { promptText = txt; },
    async click() {
      if (kind === "editPill") { editOpen = true; return; }
      if (kind === "submit") {
        submitClicks += 1;
        setTimeout(() => {
          currentUrl = "https://flow.google.com/project/" + projectId + "/edit/" + editedMediaId + "?hl=en";
        }, 25);
      }
    },
  });
  const p = {
    url: () => currentUrl,
    isClosed: () => closed,
    close: async () => { closed = true; closedTabs += 1; },
    bringToFront: async () => {},
    on: () => {},
    off: () => {},
    setDefaultTimeout: () => {},
    waitForTimeout: (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 20))),
    goto: async (u) => { currentUrl = u; },
    keyboard: {
      press: async () => {},
      insertText: async (txt) => { promptText = txt; },
    },
    getByRole: () => makeLoc("download"),
    locator: (sel) => {
      if (sel === "flow-edit-image-prompt-box") return makeLoc("editBox");
      if (sel.includes("stage-action-pill")) return makeLoc("editPill");
      return makeLoc("other");
    },
    evaluate: async (fn, arg) => {
      const fnStr = String(fn);
      if (typeof arg === "string" && arg === editedMediaId.toLowerCase()) return editedUrl;
      if (fnStr.includes("snackbar")) return "";
      if (fnStr.includes("flow-editor-history-panel") && !Array.isArray(arg)) return [sourceMediaId];
      return null;
    },
    context: () => context,
  };
  return p;
}

const context = {
  request: {
    get: async (url) => ({ ok: () => url === editedUrl, status: () => (url === editedUrl ? 200 : 404), body: async () => pngBuf }),
  },
  pages: () => [],
  newPage: async () => makeEditMockPage(),
};
const session = { attach: async () => ({ contexts: () => [context] }), page: async () => makeEditMockPage(), status: async () => ({ connected: true }) };
const driver = new RealFlowDriver(session);
const store = new JobStore(fs.mkdtempSync(path.join(os.tmpdir(), "fp-edit-store-")));
const q = new JobQueue(driver, store);

globalThis.__atlasEditJobMeta = new Map();
// Caso 1: edição cirúrgica bem-sucedida com 0 créditos
const editJobOk = q.enqueue({ type: "image", prompt: "Fix shirt collar neatly", project: projectId, outputs: 1, upscale: "original", maxCredits: 0, outDir });
globalThis.__atlasEditJobMeta.set(editJobOk.id, { mediaId: sourceMediaId, project: projectId, maxCredits: 0 });
await q.waitFor(editJobOk.id);
const recOk = store.get(editJobOk.id);

// Caso 2: guarda fail-closed bloqueia se custo > 0 com maxCredits: 0 (zero cliques de submit!)
triggerModelText = "Imagen Paid 20 credits";
const clicksBeforeBlocked = submitClicks;
const editJobBlocked = q.enqueue({ type: "image", prompt: "Fix hand", project: projectId, outputs: 1, upscale: "original", maxCredits: 0, outDir });
globalThis.__atlasEditJobMeta.set(editJobBlocked.id, { mediaId: sourceMediaId, project: projectId, maxCredits: 0 });
await q.waitFor(editJobBlocked.id);
const recBlocked = store.get(editJobBlocked.id);

await q.stop();
const stats = globalThis.__atlasFlowPilotConcurrency;
console.log(JSON.stringify({
  okStatus: recOk.status,
  okError: recOk.error ?? null,
  okMediaId: recOk.results?.[0]?.mediaId ?? null,
  okCredits: recOk.credits,
  okFileExists: Boolean(recOk.results?.[0]?.path && fs.existsSync(recOk.results[0].path)),
  blockedStatus: recBlocked.status,
  blockedError: recBlocked.error ?? null,
  blockedCode: recBlocked.error?.code ?? null,
  clicksAddedDuringBlocked: submitClicks - clicksBeforeBlocked,
  closedTabs,
  surgicalEditsSucceeded: stats.surgicalEditsSucceeded,
  surgicalEditsFailed: stats.surgicalEditsFailed,
}));
`
    const r = await runFlowPilotProbe(root, script, { ATLAS_FLOWPILOT_MAX_CONCURRENCY: '4' }) as {
      okStatus: string
      okMediaId: string | null
      okCredits: number
      okFileExists: boolean
      blockedStatus: string
      blockedCode: string | null
      clicksAddedDuringBlocked: number
      closedTabs: number
      surgicalEditsSucceeded: number
      surgicalEditsFailed: number
    }
    expect({ okStatus: r.okStatus, okError: (r as { okError?: unknown }).okError }).toMatchObject({ okStatus: 'done' })
    expect(r.okMediaId).toBe('cccccccc-3333-4333-8333-333333333333')
    expect(r.okCredits).toBe(0)
    expect(r.okFileExists).toBe(true)
    expect(r.blockedStatus).toBe('failed')
    expect(r.blockedCode).toBe('spend_limit')
    expect(r.clicksAddedDuringBlocked).toBe(0)
    expect(r.closedTabs).toBeGreaterThanOrEqual(2)
    expect(r.surgicalEditsSucceeded).toBe(1)
    expect(r.surgicalEditsFailed).toBe(1)
  })

  it('Probe-1-First: resposta batchexecute HTTP 200 irreconhecível degrada para série com ZERO erro unrecognized_network_response_while_pipelined e conclui 3/3 cenas', async () => {
    const root = patchedFlowPilotCopy()
    writeFileSync(
      path.join(root, 'dist/flow/settings-apply.js'),
      `export const ensureClassicComposer = async () => {};
export const applySettings = async (_p, r) => ({ cost: 0, model: r.model || "Nano Banana 2.1", modelReplaced: undefined });
export const pickReplacement = () => undefined;
export const sameModel = (a, b) => a === b;\n`,
    )
    writeFileSync(path.join(root, 'dist/flow/cleanup.js'), `export const clearComposer = async () => {};\n`)
    writeFileSync(
      path.join(root, 'dist/flow/prompt.js'),
      `export const fillPrompt = async (page, text) => { page._lastPrompt = text; };\n`,
    )
    writeFileSync(
      path.join(root, 'dist/flow/submit.js'),
      `export const submitGeneration = async (page) => { await globalThis.__onSubmitUnrec?.(page); };\n`,
    )
    writeFileSync(
      path.join(root, 'dist/flow/references.js'),
      `export const planReferences = () => ({ frames: [], ingredients: [] }); export const assertFilesExist = () => {}; export const attachReferences = async () => {};\n`,
    )
    writeFileSync(
      path.join(root, 'dist/flow/navigation.js'),
      `export const openProject = async (p, id) => { p._url = "https://flow.google.com/project/" + id + "?hl=en"; return { id, name: id }; };
export const createProject = async () => {}; export const deleteProject = async () => {};
export const isSignedIn = async () => true; export const listProjects = async () => []; export const openHome = async () => {};\n`,
    )
    writeFileSync(path.join(root, 'dist/flow/balance.js'), `export const readBalance = async () => 999;\n`)
    writeFileSync(
      path.join(root, 'dist/flow/results.js'),
      `export const snapshotResults = async () => ({ ids: new Set(), failures: new Set() });
export const waitForResults = async () => await globalThis.__waitUnrecFallback();\n`,
    )
    writeFileSync(
      path.join(root, 'dist/flow/download.js'),
      `import fs from "node:fs";
export const downloadResult = async () => { throw new Error("unexpected_viewer"); };
export const downloadMedia = async () => ({ path: "", type: "image" });
export const leaveViewer = async () => {};
export const writeSummary = (fp, body) => fs.writeFileSync(fp + ".json", JSON.stringify(body));\n`,
    )
    const script = String.raw`
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { EventEmitter } from "node:events";
const { JobQueue } = await import("./dist/core/queue.js");
const { JobStore } = await import("./dist/core/jobs.js");
const { RealFlowDriver } = await import("./dist/flow/real-driver.js");

function makePng(tag) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(1024, 0); ihdr.writeUInt32BE(576, 4); ihdr[8] = 8; ihdr[9] = 2;
  const sig = Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]);
  const len = Buffer.alloc(4); len.writeUInt32BE(13, 0);
  return Buffer.concat([sig, len, Buffer.from("IHDR"), ihdr, Buffer.alloc(4), Buffer.from("TAG:" + tag), Buffer.alloc(20_000, 0x42)]);
}

const emitter = new EventEmitter();
const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "fp-probe1-out-"));
const payloads = new Map();
let seq = 0;
let activeWait = 0;
let peakActiveWait = 0;
let concurrentSubmits = 0;
let peakConcurrentSubmits = 0;

const context = {
  request: {
    get: async (url) => {
      const buf = payloads.get(url);
      return { ok: () => Boolean(buf), status: () => (buf ? 200 : 404), body: async () => buf };
    },
  },
  pages: () => [],
  newPage: async () => page,
};
const page = {
  _url: "about:blank",
  _lastPrompt: "",
  isClosed: () => false,
  url: () => page._url,
  setDefaultTimeout: () => {},
  goto: async (u) => { page._url = u; },
  bringToFront: async () => {},
  on: (ev, fn) => emitter.on(ev, fn),
  off: (ev, fn) => emitter.off(ev, fn),
  context: () => context,
};

globalThis.__onSubmitUnrec = async (p) => {
  const prompt = p._lastPrompt;
  concurrentSubmits += 1;
  peakConcurrentSubmits = Math.max(peakConcurrentSubmits, concurrentSubmits);
  const reqObj = {
    method: () => "POST",
    url: () => "https://flow.google.com/_/AiSandboxAngularFrontend/data/batchexecute?rpcids=futureRpc",
    postData: () => "f.req=" + encodeURIComponent(JSON.stringify([[["futureRpc", JSON.stringify([prompt]), null, "generic"]]])),
  };
  setTimeout(() => emitter.emit("request", reqObj), 5);
  setTimeout(() => {
    emitter.emit("response", {
      request: () => reqObj,
      status: () => 200,
      url: () => reqObj.url(),
      text: async () => ")]}'\n\n" + JSON.stringify([["wrb.fr", "futureRpc", JSON.stringify([["opaque_token_without_uuid", "https://example.invalid/meta"]]), null, null, null, "generic"]]),
    });
  }, 45);
};

globalThis.__waitUnrecFallback = async () => {
  activeWait += 1;
  peakActiveWait = Math.max(peakActiveWait, activeWait);
  const n = ++seq;
  await new Promise((r) => setTimeout(r, 35));
  activeWait -= 1;
  concurrentSubmits = Math.max(0, concurrentSubmits - 1);
  const mid = "55555555-6666-4777-8888-00000000000" + n;
  const src = "https://flow-content.google/image/" + mid;
  payloads.set(src, makePng("PROBE-" + n));
  return [{ id: mid, mediaId: mid, src }];
};

const session = { attach: async () => ({ contexts: () => [context] }), page: async () => page, status: async () => ({ connected: true }) };
const driver = new RealFlowDriver(session);
const store = new JobStore(fs.mkdtempSync(path.join(os.tmpdir(), "fp-probe1-store-")));
const q = new JobQueue(driver, store);

const jobs = [1, 2, 3].map((n) =>
  q.enqueue({
    type: "image",
    prompt: "Unique probe scene PROBE-" + n + " acoustic stage frame",
    project: "proj-probe1-0001",
    model: "Nano Banana 2.1",
    outputs: 1,
    upscale: "original",
    outDir,
  }),
);
await Promise.all(jobs.map((j) => q.waitFor(j.id).catch(() => undefined)));
await q.stop();

const recs = jobs.map((j) => {
  const r = store.get(j.id);
  return { status: r.status, error: r.error ?? null, mediaId: r.results?.[0]?.mediaId ?? null };
});
const stats = globalThis.__atlasFlowPilotConcurrency;
console.log(JSON.stringify({
  recs,
  peakActiveWait,
  peakConcurrentSubmits,
  sameProjectImageConcurrency: stats.sameProjectImageConcurrency,
  sameProjectPipelineFallbacks: stats.sameProjectPipelineFallbacks,
  lastNetworkCaptureDiag: stats.lastNetworkCaptureDiag,
}));
`
    const r = await runFlowPilotProbe(root, script, {
      ATLAS_FLOWPILOT_MAX_CONCURRENCY: '4',
      ATLAS_FLOWPILOT_SUBMIT_CAPTURE_MS: '1500',
      ATLAS_FLOWPILOT_SUBMIT_STAGGER_MS: '0',
    }) as {
      recs: Array<{ status: string; error: unknown; mediaId: string | null }>
      peakActiveWait: number
      peakConcurrentSubmits: number
      sameProjectImageConcurrency: number
      sameProjectPipelineFallbacks: number
      lastNetworkCaptureDiag: { stage: string; diag?: { wrbStringCount?: number; urlHosts?: string[] } } | null
    }
    expect(r.recs.map((x) => x.status)).toEqual(['done', 'done', 'done'])
    expect(r.recs.every((x) => x.error === null)).toBe(true)
    expect(r.peakActiveWait).toBe(1)
    expect(r.peakConcurrentSubmits).toBe(1)
    expect(r.sameProjectImageConcurrency).toBe(1)
    expect(r.sameProjectPipelineFallbacks).toBe(1)
    expect(r.lastNetworkCaptureDiag?.stage).toBe('response_unrecognized')
    expect(r.lastNetworkCaptureDiag?.diag?.wrbStringCount).toBeGreaterThanOrEqual(2)
    expect(r.lastNetworkCaptureDiag?.diag?.urlHosts).toContain('example.invalid')
  })

  it('Anti-roubo (hook 6.20.0): falha 200 irreconhecível na Cena 3 após correlação comprovada mantém pipeline ativo e impede a Cena 4 de roubar o microfone órfão da grade', async () => {
    const root = patchedFlowPilotCopy()
    writeFileSync(
      path.join(root, 'dist/flow/settings-apply.js'),
      `export const ensureClassicComposer = async () => {};
export const applySettings = async (_p, r) => ({ cost: 0, model: r.model || "Nano Banana 2.1", modelReplaced: undefined });
export const pickReplacement = () => undefined;
export const sameModel = (a, b) => a === b;\n`,
    )
    writeFileSync(path.join(root, 'dist/flow/cleanup.js'), `export const clearComposer = async () => {};\n`)
    writeFileSync(
      path.join(root, 'dist/flow/prompt.js'),
      `export const fillPrompt = async (page, text) => { page._lastPrompt = text; };\n`,
    )
    writeFileSync(
      path.join(root, 'dist/flow/submit.js'),
      `export const submitGeneration = async (page) => { await globalThis.__onSubmitAntiSteal?.(page); };\n`,
    )
    writeFileSync(
      path.join(root, 'dist/flow/references.js'),
      `export const planReferences = () => ({ frames: [], ingredients: [] }); export const assertFilesExist = () => {}; export const attachReferences = async () => {};\n`,
    )
    writeFileSync(
      path.join(root, 'dist/flow/navigation.js'),
      `export const openProject = async (p, id) => { p._url = "https://flow.google.com/project/" + id + "?hl=en"; return { id, name: id }; };
export const createProject = async () => {}; export const deleteProject = async () => {};
export const isSignedIn = async () => true; export const listProjects = async () => []; export const openHome = async () => {};\n`,
    )
    writeFileSync(path.join(root, 'dist/flow/balance.js'), `export const readBalance = async () => 999;\n`)
    writeFileSync(
      path.join(root, 'dist/flow/results.js'),
      `export const snapshotResults = async () => ({ ids: new Set(globalThis.__gridItems.map((x) => x.id)), failures: new Set() });
export const waitForResults = async (_page, _type, before) => {
  globalThis.__blindFallbackCalls += 1;
  const fresh = globalThis.__gridItems.filter((x) => !before.ids.has(x.id) && !before.ids.has(x.id.toLowerCase()));
  return fresh.length ? [fresh[0]] : [];
};\n`,
    )
    writeFileSync(
      path.join(root, 'dist/flow/download.js'),
      `import fs from "node:fs";
export const downloadResult = async () => { throw new Error("unexpected_viewer"); };
export const downloadMedia = async () => ({ path: "", type: "image" });
export const leaveViewer = async () => {};
export const writeSummary = (fp, body) => fs.writeFileSync(fp + ".json", JSON.stringify(body));\n`,
    )
    const script = String.raw`
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { EventEmitter } from "node:events";
const { JobQueue } = await import("./dist/core/queue.js");
const { JobStore } = await import("./dist/core/jobs.js");
const { RealFlowDriver } = await import("./dist/flow/real-driver.js");

function makePng(tag) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(1024, 0); ihdr.writeUInt32BE(576, 4); ihdr[8] = 8; ihdr[9] = 2;
  const sig = Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]);
  const len = Buffer.alloc(4); len.writeUInt32BE(13, 0);
  return Buffer.concat([sig, len, Buffer.from("IHDR"), ihdr, Buffer.alloc(4), Buffer.from("TAG:" + tag), Buffer.alloc(20_000, 0x42)]);
}

const emitter = new EventEmitter();
const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "fp-antisteal-out-"));
const payloads = new Map();
globalThis.__gridItems = [];
globalThis.__blindFallbackCalls = 0;

const MEDIA_SINGER = "11111111-1111-4111-8111-111111111111";
const MEDIA_BAND = "22222222-2222-4222-8222-222222222222";
const MEDIA_SOLO = "44444444-4444-4444-8444-444444444444";
const MEDIA_MIC_ORPHAN = "d9c6f8c2-af6f-4a3e-886b-2c25d0c6d7df";
const MEDIA_VENUE = "8dc1104f-7777-4777-8777-777777777777";
const MEDIA_MIC_MULTI = "33333333-3333-4333-8333-333333333333";

for (const [mid, tag] of [
  [MEDIA_SINGER, "SINGER"],
  [MEDIA_BAND, "BAND"],
  [MEDIA_SOLO, "SOLO"],
  [MEDIA_MIC_ORPHAN, "MIC-ORPHAN"],
  [MEDIA_VENUE, "VENUE"],
  [MEDIA_MIC_MULTI, "MIC-MULTI"],
]) {
  payloads.set("https://flow-content.google/image/" + mid, makePng(tag));
}

const context = {
  request: {
    get: async (url) => {
      const buf = payloads.get(url);
      return { ok: () => Boolean(buf), status: () => (buf ? 200 : 404), body: async () => buf };
    },
  },
  pages: () => [],
  newPage: async () => page,
};
const page = {
  _url: "about:blank",
  _lastPrompt: "",
  isClosed: () => false,
  url: () => page._url,
  setDefaultTimeout: () => {},
  goto: async (u) => { page._url = u; },
  bringToFront: async () => {},
  waitForTimeout: async (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 25))),
  evaluate: async (fn, arg) => {
    if (Array.isArray(arg)) {
      const want = new Set(arg);
      return globalThis.__gridItems.filter((it) => want.has(it.id.toLowerCase()));
    }
    return null;
  },
  on: (ev, fn) => emitter.on(ev, fn),
  off: (ev, fn) => emitter.off(ev, fn),
  context: () => context,
};

function emitBatchReq(prompt, rpcId, responseDelayMs, responseBody) {
  const reqObj = {
    method: () => "POST",
    url: () => "https://flow.google.com/_/AiSandboxAngularFrontend/data/batchexecute?rpcids=" + rpcId,
    postData: () => "f.req=" + encodeURIComponent(JSON.stringify([[[rpcId, JSON.stringify([prompt]), null, "generic"]]])),
  };
  emitter.emit("request", reqObj);
  setTimeout(() => {
    emitter.emit("response", {
      request: () => reqObj,
      status: () => 200,
      url: () => reqObj.url(),
      text: async () => responseBody,
    });
  }, responseDelayMs);
}

globalThis.__onSubmitAntiSteal = async (p) => {
  const prompt = p._lastPrompt;
  if (prompt.includes("SCENE-1-SINGER")) {
    setTimeout(() => {
      emitBatchReq(prompt, "genRpc", 15, JSON.stringify({ mediaId: MEDIA_SINGER, imageUrl: "https://flow-content.google/image/" + MEDIA_SINGER }));
      globalThis.__gridItems.unshift({ id: MEDIA_SINGER, mediaId: MEDIA_SINGER, src: "https://flow-content.google/image/" + MEDIA_SINGER });
    }, 5);
    return;
  }
  if (prompt.includes("SCENE-2-BAND")) {
    setTimeout(() => {
      emitBatchReq(prompt, "genRpc", 90, JSON.stringify({ mediaId: MEDIA_BAND, imageUrl: "https://flow-content.google/image/" + MEDIA_BAND }));
      setTimeout(() => globalThis.__gridItems.unshift({ id: MEDIA_BAND, mediaId: MEDIA_BAND, src: "https://flow-content.google/image/" + MEDIA_BAND }), 80);
    }, 5);
    return;
  }
  if (prompt.includes("SCENE-3-MIC-ORPHAN")) {
    // 1) Resposta 200 irreconhecível; 2) Flow continua gerando o microfone órfão na grade 50ms depois!
    setTimeout(() => {
      emitBatchReq(prompt, "auxRpc", 15, ")]}'\n\n" + JSON.stringify([["wrb.fr", "auxRpc", JSON.stringify([["opaque_no_uuid"]]), null, null, null, "generic"]]));
    }, 5);
    setTimeout(() => {
      globalThis.__gridItems.unshift({ id: MEDIA_MIC_ORPHAN, mediaId: MEDIA_MIC_ORPHAN, src: "https://flow-content.google/image/" + MEDIA_MIC_ORPHAN });
    }, 65);
    return;
  }
  if (prompt.includes("SCENE-4-VENUE")) {
    setTimeout(() => {
      // Simula retorno await_any_media_ids para garantir que espera EXATAMENTE o UUID da Cena 4 e ignora o microfone órfão no topo da grade.
      emitBatchReq(prompt, "genRpc", 25, ")]}'\n\n" + JSON.stringify([["wrb.fr", "genRpc", JSON.stringify([MEDIA_VENUE]), null, null, null, "generic"]]));
      setTimeout(() => {
        globalThis.__gridItems.unshift({ id: MEDIA_VENUE, mediaId: MEDIA_VENUE, src: "https://flow-content.google/image/" + MEDIA_VENUE });
      }, 110);
    }, 5);
    return;
  }
  if (prompt.includes("SCENE-5-MULTI-POST")) {
    // Primeiro dispara POST auxiliar 200 OK vazio/irreconhecível, depois dispara o POST real de geração com o mesmo prompt!
    setTimeout(() => {
      emitBatchReq(prompt, "draftSaveRpc", 10, ")]}'\n\n" + JSON.stringify([["wrb.fr", "draftSaveRpc", JSON.stringify([["ok_no_uuid"]]), null, null, null, "generic"]]));
    }, 5);
    setTimeout(() => {
      emitBatchReq(prompt, "realGenRpc", 35, JSON.stringify({ mediaId: MEDIA_MIC_MULTI, imageUrl: "https://flow-content.google/image/" + MEDIA_MIC_MULTI }));
    }, 65);
    return;
  }
  if (prompt.includes("SOLO-UNCAPTURED")) {
    // O POST não é reconhecido, mas a imagem aparece na grade e não há nenhuma outra geração na raia.
    setTimeout(() => {
      globalThis.__gridItems.unshift({ id: MEDIA_SOLO, mediaId: MEDIA_SOLO, src: "https://flow-content.google/image/" + MEDIA_SOLO });
    }, 60);
    return;
  }
  if (prompt.includes("SCENE-6-UNCAPTURED")) {
    // Nenhum POST capturado -> tenta fallback cego de DOM, mas DEVE falhar fechado porque há geração órfã ativa na raia!
    return;
  }
};

const session = { attach: async () => ({ contexts: () => [context] }), page: async () => page, status: async () => ({ connected: true }) };
const driver = new RealFlowDriver(session);
const store = new JobStore(fs.mkdtempSync(path.join(os.tmpdir(), "fp-antisteal-store-")));
const q = new JobQueue(driver, store);

// 1. Cena 1 comprova correlação na raia (sameProjectNetworkCorrelated >= 1)
const j1 = q.enqueue({ type: "image", prompt: "SCENE-1-SINGER full body turnaround", project: "proj-emaus-0001", model: "Nano Banana 2.1", outputs: 1, upscale: "original", outDir });
await q.waitFor(j1.id);

// 1b. Geração sozinha na raia sem POST reconhecido: a própria marca de órfã não pode bloquear o resultado dela.
const jSolo = q.enqueue({ type: "image", prompt: "SOLO-UNCAPTURED chest-up close portrait", project: "proj-emaus-0001", model: "Nano Banana 2.1", outputs: 1, upscale: "original", outDir });
await q.waitFor(jSolo.id).catch(() => undefined);
const blindAfterSolo = globalThis.__blindFallbackCalls;

// 2. Cenas 2 (Banda), 3 (Microfone que falha 200 irreconhecível e vira órfão) e 4 (Empty Concert Site) em paralelo no mesmo projeto
const j2 = q.enqueue({ type: "image", prompt: "SCENE-2-BAND four musicians white backdrop", project: "proj-emaus-0001", model: "Nano Banana 2.1", outputs: 1, upscale: "original", outDir });
const j3 = q.enqueue({ type: "image", prompt: "SCENE-3-MIC-ORPHAN custom stage vocal microphone", project: "proj-emaus-0001", model: "Nano Banana 2.1", outputs: 1, upscale: "original", outDir });
const j4 = q.enqueue({ type: "image", prompt: "SCENE-4-VENUE wide 24mm empty concert site gravel yard", project: "proj-emaus-0001", model: "Nano Banana 2.1", outputs: 1, upscale: "original", outDir });
await Promise.all([j2, j3, j4].map((j) => q.waitFor(j.id).catch(() => undefined)));

// 3. Cena 5 testa captura multi-POST (POST auxiliar 200 OK seguido do POST real com o mesmo prompt)
const j5 = q.enqueue({ type: "image", prompt: "SCENE-5-MULTI-POST isolated stage microphone", project: "proj-emaus-0001", model: "Nano Banana 2.1", outputs: 1, upscale: "original", outDir });
await q.waitFor(j5.id).catch(() => undefined);

// 4. Cena 6 testa bloqueio de fallback cego de DOM quando há órfão recente na raia e o POST não foi capturado
const j6 = q.enqueue({ type: "image", prompt: "SCENE-6-UNCAPTURED wide reverse shot", project: "proj-emaus-0001", model: "Nano Banana 2.1", outputs: 1, upscale: "original", outDir });
await q.waitFor(j6.id).catch(() => undefined);

await q.stop();

const read = (j) => {
  const r = store.get(j.id);
  return { status: r.status, errorCode: r.error?.code ?? null, errorMsg: r.error?.message ?? null, mediaId: r.results?.[0]?.mediaId ?? null };
};
const stats = globalThis.__atlasFlowPilotConcurrency;
console.log(JSON.stringify({
  j1: read(j1),
  j2: read(j2),
  j3: read(j3),
  j4: read(j4),
  j5: read(j5),
  j6: read(j6),
  jSolo: read(jSolo),
  blindAfterSolo,
  blindFallbackCalls: globalThis.__blindFallbackCalls,
  sameProjectImageConcurrency: stats.sameProjectImageConcurrency,
  sameProjectNetworkCorrelated: stats.sameProjectNetworkCorrelated,
}));
`
    const r = await runFlowPilotProbe(root, script, {
      ATLAS_FLOWPILOT_MAX_CONCURRENCY: '4',
      ATLAS_FLOWPILOT_SUBMIT_CAPTURE_MS: '250',
      ATLAS_FLOWPILOT_SUBMIT_STAGGER_MS: '0',
    }) as {
      j1: { status: string; errorCode: string | null; errorMsg: string | null; mediaId: string | null }
      j2: { status: string; errorCode: string | null; errorMsg: string | null; mediaId: string | null }
      j3: { status: string; errorCode: string | null; errorMsg: string | null; mediaId: string | null }
      j4: { status: string; errorCode: string | null; errorMsg: string | null; mediaId: string | null }
      j5: { status: string; errorCode: string | null; errorMsg: string | null; mediaId: string | null }
      j6: { status: string; errorCode: string | null; errorMsg: string | null; mediaId: string | null }
      jSolo: { status: string; errorCode: string | null; errorMsg: string | null; mediaId: string | null }
      blindAfterSolo: number
      blindFallbackCalls: number
      sameProjectImageConcurrency: number
      sameProjectNetworkCorrelated: number
    }
    expect(r.j1).toMatchObject({ status: 'done', mediaId: '11111111-1111-4111-8111-111111111111' })
    expect(r.j2).toMatchObject({ status: 'done', mediaId: '22222222-2222-4222-8222-222222222222' })
    expect(r.j3).toMatchObject({ status: 'failed', errorCode: 'post_submit_uncertain', mediaId: null })
    // Cena 4 NUNCA rouba o microfone órfão (d9c6f8c2); recebe seu próprio venue UUID!
    expect(r.j4).toMatchObject({ status: 'done', mediaId: '8dc1104f-7777-4777-8777-777777777777' })
    // Cena 5 ignora POST auxiliar 200 OK e captura o 2º POST real com o mesmo prompt!
    expect(r.j5).toMatchObject({ status: 'done', mediaId: '33333333-3333-4333-8333-333333333333' })
    // Cena 6 falha fechado sem chamar waitForResults cego quando há órfão recente na raia!
    expect(r.j6).toMatchObject({ status: 'failed', errorCode: 'post_submit_uncertain', mediaId: null })
    // Sozinha na raia: recupera a própria imagem pela grade, uma única vez; nenhuma outra cena usa a grade.
    expect(r.jSolo).toMatchObject({ status: 'done', mediaId: '44444444-4444-4444-8444-444444444444' })
    expect(r.blindAfterSolo).toBe(1)
    expect(r.blindFallbackCalls).toBe(1)
    expect(r.sameProjectImageConcurrency).toBe(4)
    expect(r.sameProjectNetworkCorrelated).toBeGreaterThanOrEqual(4)
  })

  it('Auto-recuperação pré-submissão (hook 6.21.0): dispensa overlay antes de force fallback, detecta clique force ignorado sem POST (0 créditos) e nunca duplica se POST saiu', async () => {
    const root = patchedFlowPilotCopy()
    // Patch também overlays.js e submit.js reais do FlowPilot para exercitar o fluxo completo submit + clickRobust + runJob!
    for (const rel of ['dist/flow/overlays.js', 'dist/flow/submit.js']) {
      const file = path.join(root, rel)
      writeFileSync(file, transformFlowPilotModuleSource(file, readFileSync(file, 'utf8')))
    }
    writeFileSync(
      path.join(root, 'dist/flow/settings-apply.js'),
      `export const ensureClassicComposer = async () => {};
export const applySettings = async (_p, r) => ({ cost: 0, model: r.model || "Nano Banana 2.1", modelReplaced: undefined });
export const pickReplacement = () => undefined;
export const sameModel = (a, b) => a === b;\n`,
    )
    writeFileSync(path.join(root, 'dist/flow/cleanup.js'), `export const clearComposer = async () => {};\n`)
    writeFileSync(
      path.join(root, 'dist/flow/prompt.js'),
      `export const fillPrompt = async (page, text) => { page._promptText = text; };\n`,
    )
    writeFileSync(
      path.join(root, 'dist/flow/references.js'),
      `export const planReferences = () => ({ frames: [], ingredients: [] }); export const assertFilesExist = () => {}; export const attachReferences = async () => {};\n`,
    )
    writeFileSync(
      path.join(root, 'dist/flow/navigation.js'),
      `export const openProject = async (p, id) => { p._url = "https://flow.google.com/project/" + id + "?hl=en"; return { id, name: id }; };
export const createProject = async () => {}; export const deleteProject = async () => {};
export const isSignedIn = async () => true; export const listProjects = async () => []; export const openHome = async () => {};\n`,
    )
    writeFileSync(path.join(root, 'dist/flow/balance.js'), `export const readBalance = async () => 999;\n`)
    writeFileSync(
      path.join(root, 'dist/flow/results.js'),
      `export const snapshotResults = async () => ({ ids: new Set(globalThis.__gridItems.map((x) => x.id)), failures: new Set() });
export const waitForResults = async (_page, _type, before) => {
  globalThis.__waitCalls += 1;
  const fresh = globalThis.__gridItems.filter((x) => !before.ids.has(x.id));
  return fresh.length ? [fresh[0]] : [];
};\n`,
    )
    writeFileSync(
      path.join(root, 'dist/flow/download.js'),
      `import fs from "node:fs";
export const downloadResult = async () => { throw new Error("unexpected_viewer"); };
export const downloadMedia = async () => ({ path: "", type: "image" });
export const leaveViewer = async () => {};
export const writeSummary = (fp, body) => fs.writeFileSync(fp + ".json", JSON.stringify(body));\n`,
    )
    const script = String.raw`
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { EventEmitter } from "node:events";
const { RealFlowDriver } = await import("./dist/flow/real-driver.js");

function makePng(tag) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(1024, 0); ihdr.writeUInt32BE(576, 4); ihdr[8] = 8; ihdr[9] = 2;
  const sig = Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]);
  const len = Buffer.alloc(4); len.writeUInt32BE(13, 0);
  return Buffer.concat([sig, len, Buffer.from("IHDR"), ihdr, Buffer.alloc(4), Buffer.from("TAG:" + tag), Buffer.alloc(20_000, 0x42)]);
}

const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "fp-submit-heal-"));
const emitter = new EventEmitter();
globalThis.__gridItems = [];
globalThis.__waitCalls = 0;

const MEDIA_A = "aaaaaaaa-1111-4111-8111-111111111111";
const MEDIA_B = "bbbbbbbb-2222-4222-8222-222222222222";
const MEDIA_C = "cccccccc-3333-4333-8333-333333333333";
const payloads = new Map([
  ["https://flow-content.google/image/" + MEDIA_A, makePng("A")],
  ["https://flow-content.google/image/" + MEDIA_B, makePng("B")],
  ["https://flow-content.google/image/" + MEDIA_C, makePng("C")],
]);

const context = {
  request: {
    get: async (url) => {
      const buf = payloads.get(url);
      return { ok: () => Boolean(buf), status: () => (buf ? 200 : 404), body: async () => buf };
    },
  },
  pages: () => [],
  newPage: async () => page,
};

let scenario = "A";
let overlayBlocking = false;
let reloadCount = 0;
let spendCount = 0;
let submitClickCalls = 0;

function emitGen(prompt, mediaId) {
  const reqObj = {
    method: () => "POST",
    url: () => "https://flow.google.com/_/AiSandboxAngularFrontend/data/batchexecute?rpcids=genRpc",
    postData: () => "f.req=" + encodeURIComponent(JSON.stringify([[["genRpc", JSON.stringify([prompt]), null, "generic"]]])),
  };
  emitter.emit("request", reqObj);
  setTimeout(() => {
    globalThis.__gridItems.unshift({ id: mediaId, mediaId, src: "https://flow-content.google/image/" + mediaId });
    emitter.emit("response", {
      request: () => reqObj,
      status: () => 200,
      url: () => reqObj.url(),
      text: async () => JSON.stringify({ mediaId, imageUrl: "https://flow-content.google/image/" + mediaId }),
    });
  }, 15);
}

const makeEmptyLoc = () => {
  const loc = {
    first: () => loc,
    last: () => loc,
    or: () => loc,
    filter: () => loc,
    getByRole: () => loc,
    locator: () => loc,
    isVisible: async () => false,
    isEnabled: async () => false,
    waitFor: async () => { throw new Error("hidden"); },
    click: async () => {},
    count: async () => 0,
  };
  return loc;
};

const promptLoc = {
  first: () => promptLoc,
  or: () => promptLoc,
  textContent: async () => page._promptText,
};

const radixLoc = {
  first: () => radixLoc,
  last: () => radixLoc,
  isVisible: async () => scenario === "A" && overlayBlocking,
  waitFor: async () => {},
};

const submitBtnLoc = {
  first: () => submitBtnLoc,
  or: () => submitBtnLoc,
  isVisible: async () => true,
  isEnabled: async () => page._btnEnabled,
  waitFor: async () => {},
  scrollIntoViewIfNeeded: async () => {},
  evaluate: async () => null,
  click: async (opts) => {
    submitClickCalls += 1;
    if (scenario === "A") {
      if (overlayBlocking) {
        throw new Error("<div class='cdk-overlay'> intercepts pointer events");
      }
      page._btnEnabled = false;
      emitGen(page._promptText, MEDIA_A);
      return;
    }
    if (scenario === "B") {
      // Tentativa 1: overlay persistente até reload -> clique primário e retry normal falham, force clica no overlay e NÃO envia nada!
      if (reloadCount === 0) {
        if (!opts?.force) throw new Error("<div class='toast-blocker'> intercepts pointer events");
        // Emite apenas play.google.com/log (telemetria), ZERO POST de geração!
        emitter.emit("request", { method: () => "POST", url: () => "https://play.google.com/log", postData: () => "{}" });
        return;
      }
      // Tentativa 2 (após self-heal + reload): clique limpo envia normalmente!
      page._btnEnabled = false;
      emitGen(page._promptText, MEDIA_B);
      return;
    }
    if (scenario === "C") {
      // Invariante de segurança: force click não desabilita botão a tempo (confirmed=false), MAS o POST real SAIU!
      // NUNCA pode re-tentar nem duplicar geração!
      if (!opts?.force) throw new Error("element is not stable");
      emitGen(page._promptText, MEDIA_C);
      return;
    }
  },
};

const page = {
  _url: "about:blank",
  _promptText: "",
  _btnEnabled: true,
  isClosed: () => false,
  url: () => page._url,
  setDefaultTimeout: () => {},
  goto: async (u) => { page._url = u; },
  reload: async () => { reloadCount += 1; page._btnEnabled = true; },
  bringToFront: async () => {},
  waitForTimeout: async (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 20))),
  keyboard: {
    press: async (k) => {
      if (k === "Escape" && scenario === "A") overlayBlocking = false;
    },
  },
  locator: (sel) => {
    if (sel.includes("radix")) return radixLoc;
    if (sel.includes("ProseMirror") || sel.includes("textbox")) return promptLoc;
    if (sel.includes("flow-generate-icon-button") || sel.includes("Start generation")) return submitBtnLoc;
    return makeEmptyLoc();
  },
  getByRole: (_role, opts) => {
    if (opts?.name === "Start generation") return submitBtnLoc;
    return makeEmptyLoc();
  },
  evaluate: async () => ({ visible: true, visibilityState: "visible", rafOk: true, hasPrompt: true }),
  on: (ev, fn) => emitter.on(ev, fn),
  off: (ev, fn) => emitter.off(ev, fn),
  context: () => context,
};

const session = { attach: async () => ({ contexts: () => [context] }), page: async () => page, status: async () => ({ connected: true }) };
const driver = new RealFlowDriver(session);
const onSpend = () => { spendCount += 1; };

// Cenário A: overlay bloqueia 1º clique -> dismissOverlays(Escape) libera -> 2º clique NORMAL funciona (0 force fallback, 0 reloads)
const PROJ_UUID = "8c7c7726-d781-4e9a-a0a1-bcf20f3e0e1c";
scenario = "A";
overlayBlocking = true;
page._btnEnabled = true;
const resA = await driver.run({ id: "job-A", request: { type: "image", prompt: "REVERSE-A crowd portrait", project: PROJ_UUID, outputs: 1, outDir } }, undefined, onSpend);
const forceAfterA = globalThis.__atlasFlowPilotConcurrency.clickForceFallback;

// Cenário B: force fallback clica no overlay sem POST -> self-heal pré-envio recarrega e conclui na tentativa 2 (apenas 1 spend, 0 orphan lock!)
scenario = "B";
reloadCount = 0;
page._btnEnabled = true;
const spendBeforeB = spendCount;
const resB = await driver.run({ id: "job-B", request: { type: "image", prompt: "REVERSE-B crowd hands", project: PROJ_UUID, outputs: 1, outDir } }, undefined, onSpend);
const spendDeltaB = spendCount - spendBeforeB;

// Cenário C: force fallback com confirmed=false, MAS POST real saiu -> NUNCA re-tenta (0 reloads, 1 spend)!
scenario = "C";
reloadCount = 0;
page._btnEnabled = true;
const spendBeforeC = spendCount;
const resC = await driver.run({ id: "job-C", request: { type: "image", prompt: "REVERSE-C crowd singing", project: PROJ_UUID, outputs: 1, outDir } }, undefined, onSpend);
const spendDeltaC = spendCount - spendBeforeC;
const reloadAfterC = reloadCount;

const stats = globalThis.__atlasFlowPilotConcurrency;
fs.rmSync(outDir, { recursive: true, force: true });
console.log(JSON.stringify({
  mediaA: resA.results?.[0]?.mediaId ?? null,
  forceAfterA,
  mediaB: resB.results?.[0]?.mediaId ?? null,
  spendDeltaB,
  mediaC: resC.results?.[0]?.mediaId ?? null,
  spendDeltaC,
  reloadAfterC,
  submitUnconfirmedSelfHealed: stats.submitUnconfirmedSelfHealed,
  preSubmitSelfHealed: stats.preSubmitSelfHealed,
  lastSubmitDiagStage: stats.lastSubmitDiag?.stage ?? null,
  sameProjectImageConcurrency: stats.sameProjectImageConcurrency,
}));
`
    const r = await runFlowPilotProbe(root, script, {
      ATLAS_FLOWPILOT_MAX_CONCURRENCY: '4',
      ATLAS_FLOWPILOT_SUBMIT_CAPTURE_MS: '250',
      ATLAS_FLOWPILOT_SUBMIT_STAGGER_MS: '0',
    }) as {
      mediaA: string | null
      forceAfterA: number
      mediaB: string | null
      spendDeltaB: number
      mediaC: string | null
      spendDeltaC: number
      reloadAfterC: number
      submitUnconfirmedSelfHealed: number
      preSubmitSelfHealed: number
      lastSubmitDiagStage: string | null
      sameProjectImageConcurrency: number
    }
    expect(r.mediaA).toBe('aaaaaaaa-1111-4111-8111-111111111111')
    expect(r.forceAfterA).toBe(0) // dismissOverlays resolveu sem precisar de { force: true }!
    expect(r.mediaB).toBe('bbbbbbbb-2222-4222-8222-222222222222')
    expect(r.spendDeltaB).toBe(1) // zero gasto na tentativa abortada sem POST!
    expect(r.submitUnconfirmedSelfHealed).toBe(1)
    expect(r.preSubmitSelfHealed).toBe(1)
    expect(r.mediaC).toBe('cccccccc-3333-4333-8333-333333333333')
    expect(r.spendDeltaC).toBe(1)
    expect(r.reloadAfterC).toBe(0) // POST saiu => JAMAIS re-tenta (0 duplicidade)!
    expect(r.lastSubmitDiagStage).toBe('submit_primary_blocked')
    expect(r.sameProjectImageConcurrency).toBe(4) // pipeline permanece saudável!
  })
})
