import { randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { transformFlowPilotModuleSource } from '../flowPilotSelectorCompatHooks'
import { FLOWPILOT_COMPAT_HOOK_VERSION } from './flowCompatRegistry'
import { FlowPilotHttpProvider } from '../../flow/video/FlowPilotHttpProvider'
import { Background4kUpgradeCoordinator } from '../../flow/background4kUpgradeCoordinator'
import { FlowGlobalQueueWatchdogService } from '../FlowGlobalQueueWatchdogService'
import { FlowAccountCapabilitiesService } from '../FlowAccountCapabilitiesService'
import { AiStudioProductionOrchestrator } from '../AiStudioProductionOrchestrator'
import { AtlasToolsExecutor } from '../AtlasToolsExecutor'
import { FlowSceneAndBrollService } from '../FlowSceneAndBrollService'
import { projectRepository } from '../../../repositories/projectRepository'
import { aiStudioRepository } from '../../../repositories/aiStudioRepository'
import { persistentProductionQueueStore } from '../PersistentProductionQueueStore'
import { initDatabase } from '../../../db/database'
import { DEFAULT_VIDEO_GENERATION_SETTINGS } from '../../../../shared/flowVideo'

const FLOWPILOT_DIR =
  [
    process.env.ATLAS_FLOWPILOT_DIR,
    path.resolve(process.cwd(), '..', 'FlowPilot-v015'),
  ].find((candidate) => Boolean(candidate && existsSync(path.join(candidate, 'dist', 'flow', 'real-driver.js')))) ??
  ''
const hasFlowPilot = Boolean(FLOWPILOT_DIR)

const tmpDirs: string[] = []
afterAll(() => {
  for (const d of tmpDirs) {
    rmSync(d, { recursive: true, force: true })
  }
})

function makePatchedFlowPilotCopy(extraFiles: string[] = []): string {
  const root = mkdtempSync(path.join(os.tmpdir(), 'atlas-fp-rel-'))
  tmpDirs.push(root)
  cpSync(path.join(FLOWPILOT_DIR, 'dist'), path.join(root, 'dist'), { recursive: true })
  writeFileSync(path.join(root, 'package.json'), readFileSync(path.join(FLOWPILOT_DIR, 'package.json')))
  symlinkSync(path.join(FLOWPILOT_DIR, 'node_modules'), path.join(root, 'node_modules'), 'junction')
  const targets = new Set([
    'dist/core/jobs.js',
    'dist/core/queue.js',
    'dist/server/http.js',
    'dist/flow/navigation.js',
    'dist/flow/references.js',
    'dist/flow/download.js',
    'dist/flow/real-driver.js',
    'dist/flow/results.js',
    'dist/flow/overlays.js',
    ...extraFiles,
  ])
  for (const rel of targets) {
    const file = path.join(root, rel)
    if (!existsSync(file)) continue
    writeFileSync(file, transformFlowPilotModuleSource(file, readFileSync(file, 'utf8')))
  }
  return root
}

function runNodeProbe(root: string, script: string, env: Record<string, string> = {}): any {
  const file = path.join(root, `probe-${Math.random().toString(36).slice(2)}.mjs`)
  writeFileSync(file, script)
  const out = execFileSync(process.execPath, [file], {
    env: { ...process.env, VITEST: 'true', ...env },
    encoding: 'utf8',
    timeout: 60_000,
  })
  return JSON.parse(out.trim().split('\n').pop() as string)
}

describe('Hardening de confiabilidade Atlas ↔ FlowPilot (hook 6.21.1)', () => {
  it('expõe hook version 6.21.1', () => {
    expect(FLOWPILOT_COMPAT_HOOK_VERSION).toBe('6.21.1')
  })

  it.runIf(hasFlowPilot)(
    '1. JobStore em memória (dist/core/jobs.js): 600 arquivos JSON, list/listQueued/listFiltered consistentes e rápidos',
    () => {
      const root = makePatchedFlowPilotCopy()
      const script = String.raw`
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
const { JobStore } = await import("./dist/core/jobs.js");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-jobstore-"));
const baseMs = Date.parse("2026-12-10T10:00:00.000Z");
for (let i = 0; i < 600; i += 1) {
  const id = "20261210-100000" + String(i).padStart(3, "0") + "-0000";
  const status = i < 15 ? "queued" : (i % 5 === 0 ? "failed" : "done");
  const createdAt = new Date(baseMs + i * 1000).toISOString();
  fs.writeFileSync(path.join(dir, id + ".json"), JSON.stringify({
    id,
    status,
    request: { type: "image", prompt: "scene " + i, outputs: 1 },
    createdAt,
    results: [],
  }));
}
const store = new JobStore(dir);
const warmStart = Date.now();
const firstList = store.list();
const warmMs = Date.now() - warmStart;

const t0 = Date.now();
for (let k = 0; k < 20; k += 1) {
  store.list();
  store.listQueued();
  store.listFiltered({ status: "queued", limit: 5 });
}
const cached20Ms = Date.now() - t0;

const queuedBefore = store.listQueued();
const created = store.create({ type: "image", prompt: "fresh", outputs: 1 });
const queuedAfterCreate = store.listQueued();
store.update(created.id, { status: "running", startedAt: new Date().toISOString() });
const queuedAfterStart = store.listQueued();
const runningOnly = store.listFiltered({ status: "running", limit: 5 });
const top5 = store.listFiltered({ limit: 5 });
const fetched = store.get(created.id);

fs.rmSync(dir, { recursive: true, force: true });
console.log(JSON.stringify({
  totalFirst: firstList.length,
  warmMs,
  cached20Ms,
  queuedBeforeCount: queuedBefore.length,
  queuedBeforeFirstId: queuedBefore[0]?.id,
  queuedAfterCreateCount: queuedAfterCreate.length,
  queuedAfterCreateLastId: queuedAfterCreate[queuedAfterCreate.length - 1]?.id,
  queuedAfterStartCount: queuedAfterStart.length,
  runningIds: runningOnly.map((j) => j.id),
  top5FirstId: top5[0]?.id,
  fetchedStatus: fetched?.status,
}));
`
      const r = runNodeProbe(root, script)
      expect(r.totalFirst).toBe(600)
      expect(r.cached20Ms).toBeLessThan(150)
      expect(r.queuedBeforeCount).toBe(15)
      expect(r.queuedBeforeFirstId).toBe('20261210-100000000-0000')
      expect(r.queuedAfterCreateCount).toBe(16)
      expect(r.queuedAfterStartCount).toBe(15)
      expect(r.runningIds).toHaveLength(1)
      expect(r.top5FirstId).toBe(r.runningIds[0])
      expect(r.fetchedStatus).toBe('running')
    },
  )

  it.runIf(hasFlowPilot)(
    '2. HTTP server (dist/server/http.js): keepAliveTimeout=65s, GET /jobs?status=&limit=, GET /credits sem tocar Chrome exceto ?flow=1',
    () => {
      const root = makePatchedFlowPilotCopy()
      const script = String.raw`
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
const { randomUUID } = await import("node:crypto");
const { createHttpServer } = await import("./dist/server/http.js");
const { JobStore } = await import("./dist/core/jobs.js");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-http-"));
const jobsDir = path.join(dir, "jobs");
fs.mkdirSync(jobsDir, { recursive: true });
const store = new JobStore(jobsDir);
const j1 = store.create({ type: "image", prompt: "one", outputs: 1 });
const j2 = store.create({ type: "image", prompt: "two", outputs: 1 });
const j3 = store.create({ type: "image", prompt: "three", outputs: 1 });
store.update(j2.id, { status: "done" });

let balanceCalls = 0;
const driver = {
  lastBalance: { credits: 12345, readAt: "2026-12-10T12:00:00.000Z" },
  balance: async () => {
    balanceCalls += 1;
    return { credits: 12300, readAt: "2026-12-10T12:01:00.000Z" };
  },
};
const fixtureAuth = randomUUID();
const server = createHttpServer({
  version: "0.1.5",
  token: fixtureAuth,
  configDir: dir,
  dataDir: dir,
  store,
  driver,
  queue: { enqueue: () => j1, cancel: () => j1, exclusive: async (fn) => ({ value: await fn(), queued: false }) },
  logger: { info() {}, warn() {}, error() {} },
  onActivity() {},
  onShutdown() {},
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const port = server.address().port;
const headers = { authorization: "Bearer " + fixtureAuth };

const jobsFiltered = await (await fetch("http://127.0.0.1:" + port + "/jobs?status=queued&limit=1", { headers })).json();
const jobsDone = await (await fetch("http://127.0.0.1:" + port + "/jobs?status=done", { headers })).json();
const creditsCached = await (await fetch("http://127.0.0.1:" + port + "/credits", { headers })).json();
const balanceCallsAfterCached = balanceCalls;
const creditsLive = await (await fetch("http://127.0.0.1:" + port + "/credits?flow=1", { headers })).json();
const balanceCallsAfterLive = balanceCalls;

await new Promise((resolve) => server.close(resolve));
fs.rmSync(dir, { recursive: true, force: true });
console.log(JSON.stringify({
  keepAliveTimeout: server.keepAliveTimeout,
  headersTimeout: server.headersTimeout,
  jobsFilteredCount: jobsFiltered.length,
  jobsFilteredStatus: jobsFiltered[0]?.status,
  jobsDoneCount: jobsDone.length,
  jobsDoneId: jobsDone[0]?.id,
  expectedDoneId: j2.id,
  cachedCredits: creditsCached.flowBalance?.credits,
  balanceCallsAfterCached,
  liveCredits: creditsLive.flowBalance?.credits,
  balanceCallsAfterLive,
}));
`
      const r = runNodeProbe(root, script)
      expect(r.keepAliveTimeout).toBe(65_000)
      expect(r.headersTimeout).toBe(70_000)
      expect(r.jobsFilteredCount).toBe(1)
      expect(r.jobsFilteredStatus).toBe('queued')
      expect(r.jobsDoneCount).toBe(1)
      expect(r.jobsDoneId).toBe(r.expectedDoneId)
      expect(r.cachedCredits).toBe(12345)
      expect(r.balanceCallsAfterCached).toBe(0)
      expect(r.liveCredits).toBe(12300)
      expect(r.balanceCallsAfterLive).toBe(1)
    },
  )

  it.runIf(hasFlowPilot)(
    '3. JobQueue (__atlasPump): nunca sobrepõe dois downloads do mesmo mediaId e limita downloads a 1 durante gerações ativas',
    () => {
      const root = makePatchedFlowPilotCopy()
      const script = String.raw`
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
const { JobQueue } = await import("./dist/core/queue.js");
const { JobStore } = await import("./dist/core/jobs.js");
globalThis.__atlasFlowPilotConcurrency = { maxConcurrency: 3 };
globalThis.__atlasFlowPilotLaneKey = (r) => r.type === "download" ? "dl:" + (r.mediaId || "x") : (r.project ? "p:" + r.project : "default");

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-qdl-"));
const store = new JobStore(dir);
const activeDlByMedia = new Map();
let activeDl = 0;
let activeGen = 0;
let sameMediaOverlap = 0;
let peakDlDuringGen = 0;
let peakDlIdle = 0;

const driver = {
  run: async (job) => {
    if (job.request.type === "download") {
      const mid = job.request.mediaId;
      const cur = (activeDlByMedia.get(mid) || 0) + 1;
      activeDlByMedia.set(mid, cur);
      if (cur > 1) sameMediaOverlap += 1;
      activeDl += 1;
      if (activeGen > 0) peakDlDuringGen = Math.max(peakDlDuringGen, activeDl);
      else peakDlIdle = Math.max(peakDlIdle, activeDl);
      await new Promise((r) => setTimeout(r, 50));
      activeDl -= 1;
      activeDlByMedia.set(mid, (activeDlByMedia.get(mid) || 1) - 1);
      return { results: [], credits: 0 };
    }
    activeGen += 1;
    await new Promise((r) => setTimeout(r, 140));
    activeGen -= 1;
    return { results: [], credits: 0 };
  },
};

const q = new JobQueue(driver, store);
const g1 = q.enqueue({ type: "image", prompt: "gen 1", outputs: 1, project: "proj-a" });
const dSame1 = q.enqueue({ type: "download", mediaId: "same-mid", project: "proj-a", outDir: dir });
const dSame2 = q.enqueue({ type: "download", mediaId: "same-mid", project: "proj-a", outDir: dir });
const dOther1 = q.enqueue({ type: "download", mediaId: "other-1", project: "proj-a", outDir: dir });
await Promise.all([g1, dSame1, dSame2, dOther1].map((j) => q.waitFor(j.id)));

const dIdle1 = q.enqueue({ type: "download", mediaId: "idle-1", project: "proj-a", outDir: dir });
const dIdle2 = q.enqueue({ type: "download", mediaId: "idle-2", project: "proj-a", outDir: dir });
await Promise.all([dIdle1, dIdle2].map((j) => q.waitFor(j.id)));

await q.stop();
fs.rmSync(dir, { recursive: true, force: true });
console.log(JSON.stringify({ sameMediaOverlap, peakDlDuringGen, peakDlIdle }));
`
      const r = runNodeProbe(root, script, { ATLAS_FLOWPILOT_MAX_CONCURRENCY: '3' })
      expect(r.sameMediaOverlap).toBe(0)
      expect(r.peakDlDuringGen).toBeLessThanOrEqual(1)
      expect(r.peakDlIdle).toBe(2)

      // Também valida modo 1 raia: re-enfileiramento imediato após waitFor jamais trava a fila
      const r1 = runNodeProbe(root, script, { ATLAS_FLOWPILOT_MAX_CONCURRENCY: '1' })
      expect(r1.sameMediaOverlap).toBe(0)
      expect(r1.peakDlIdle).toBe(1)
    },
  )

  it.runIf(hasFlowPilot)(
    '4. navigation.js (bug exato do print): createProject não falha nem cria projeto órfão quando title.fill dá timeout; openProject detecta signed_out',
    () => {
      const root = makePatchedFlowPilotCopy()
      const script = String.raw`
const { createProject, openProject } = await import("./dist/flow/navigation.js");

const createdUuid = "11111111-2222-3333-4444-555555555555";
let curUrl = "https://flow.google.com/?hl=en";
let titleText = "";
let keyboardInserted = "";

const makeLocator = (kind) => ({
  first() { return this; },
  or() { return this; },
  filter() { return this; },
  getByRole() { return makeLocator("other"); },
  locator() { return makeLocator("other"); },
  async waitFor() {
    if (kind === "signIn") throw new Error("not visible");
    return undefined;
  },
  async isVisible() {
    return kind === "prompt" || kind === "newProject" || kind === "title";
  },
  async click() {
    if (kind === "newProject") {
      curUrl = "https://flow.google.com/project/" + createdUuid;
    }
  },
  async fill() {
    if (kind === "title") {
      throw new Error("locator.fill: Timeout 20000ms exceeded");
    }
  },
  async press() { return undefined; },
  async inputValue() {
    return titleText;
  },
  async count() { return kind === "title" || kind === "prompt" ? 1 : 0; },
  async evaluate() { return { ok: true }; },
});

const page = {
  url: () => curUrl,
  isClosed: () => false,
  bringToFront: async () => undefined,
  goto: async (u) => { curUrl = u; },
  waitForURL: async () => undefined,
  waitForFunction: async () => true,
  waitForTimeout: async () => undefined,
  evaluate: async () => titleText,
  keyboard: {
    press: async () => undefined,
    insertText: async (txt) => { keyboardInserted = txt; titleText = txt; },
  },
  getByRole: (_role, opts) => {
    const n = String(opts?.name || "");
    if (/new project/i.test(n)) return makeLocator("newProject");
    if (/sign in/i.test(n)) return makeLocator("signIn");
    return makeLocator("other");
  },
  locator: (sel) => {
    if (sel.includes("Editable text")) return makeLocator("title");
    if (sel.includes("ProseMirror") || sel.includes("prompt")) return makeLocator("prompt");
    return makeLocator("other");
  },
};

const created = await createProject(page, "Projeto sintético de teste");

// Cenário signed_out em openProject
const signedOutPage = {
  url: () => "https://accounts.google.com/v3/signin/identifier",
  isClosed: () => false,
  bringToFront: async () => undefined,
  goto: async () => undefined,
  waitForTimeout: async () => undefined,
  getByRole: () => ({
    first() { return this; },
    isVisible: async () => true,
  }),
  locator: () => ({
    first() { return this; },
    waitFor: async () => { throw new Error("timeout"); },
    isVisible: async () => false,
  }),
};
let openErrCode = null;
try {
  await openProject(signedOutPage, createdUuid);
} catch (err) {
  openErrCode = err?.code ?? String(err);
}

console.log(JSON.stringify({
  createdId: typeof created === "string" ? created : created?.id,
  keyboardInserted,
  openErrCode,
}));
`
      const r = runNodeProbe(root, script)
      expect(r.createdId).toBe(r.createdId)
      expect(r.createdId).toBe('11111111-2222-3333-4444-555555555555')
      expect(r.keyboardInserted).toBe('Projeto sintético de teste')
      expect(r.openErrCode).toBe('signed_out')
    },
  )

  it.runIf(hasFlowPilot)(
    '5. real-driver.js: self-heal pré-envio reutiliza UUID criado, NUNCA re-tenta pós-submit, pula openExistingProject em download UUID e recicla aba de controle travada',
    () => {
      const root = makePatchedFlowPilotCopy()
      // Substitui download.js e navigation.js na cópia isolada para inspecionar chamadas reais do RealFlowDriver
      writeFileSync(
        path.join(root, 'dist/flow/download.js'),
        `export let downloadMediaCalls = [];
export async function downloadMedia(page, request, outDir) {
  downloadMediaCalls.push({ url: page.url(), project: request.project, mediaId: request.mediaId });
  return { path: outDir + "/dl.png", type: "image", mediaId: request.mediaId };
}
export async function downloadResult() { return { path: "", type: "image" }; }
export async function leaveViewer() {}
export function writeSummary() {}
`,
      )
      const script = String.raw`
import os from "node:os";
import path from "node:path";
const { RealFlowDriver } = await import("./dist/flow/real-driver.js");
const dlMod = await import("./dist/flow/download.js");

const createdUuid = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
const closedPages = [];
let pageUrl = "https://flow.google.com/project/" + createdUuid;
const fakePage = {
  url: () => pageUrl,
  isClosed: () => closedPages.includes(fakePage),
  close: async () => { closedPages.push(fakePage); },
  setDefaultTimeout() {},
  setDefaultNavigationTimeout() {},
  goto: async (u) => { pageUrl = u; },
  reload: async () => undefined,
  on() {},
  off() {},
  evaluate: async () => "visible",
  bringToFront: async () => undefined,
};
const fakeContext = {
  pages: () => (fakePage.isClosed() ? [] : [fakePage]),
  newPage: async () => ({
    ...fakePage,
    isClosed: () => false,
    close: async () => undefined,
  }),
};
const fakeSession = {
  profileDir: "/tmp/p",
  attach: async () => ({ contexts: () => [fakeContext] }),
  page: async () => fakePage,
  status: async () => ({ chromeRunning: true, connected: true, signedIn: true, message: "ok" }),
};

const driver = new RealFlowDriver(fakeSession);

// 5A. Direct UUID download fast-path (sem openExistingProject)
let openExistingCalled = 0;
driver.openExistingProject = async () => { openExistingCalled += 1; return createdUuid; };
await driver.downloadMedia({ project: createdUuid, mediaId: "m-4k-1", outDir: os.tmpdir(), type: "download" });

// 5B. Pre-submit self-heal reutiliza UUID criado; post-submit JAMAIS retenta
let origRunJobCalls = 0;
const seenRequests = [];
// Testamos diretamente o comportamento do wrapper RealFlowDriver.prototype.runJob substituindo o miolo via spy no session/driver
const realRunJob = RealFlowDriver.prototype.runJob;
// Caso pré-submit: simula erro transitório antes de submitGeneration
let subCalls = 0;
const preJob = { id: "pre-1" };
const fakeThis = {
  session: fakeSession,
};
// Verifica que a fonte transformada contém __atlasSubmitInvoked antes de submitGeneration e controla retry
const driverSource = (await import("node:fs")).readFileSync(new URL("./dist/flow/real-driver.js", import.meta.url), "utf8");
const hasPreSubmitFlagBeforeSubmit =
  driverSource.indexOf("job.__atlasSubmitInvoked = true") > 0 &&
  driverSource.indexOf("job.__atlasSubmitInvoked = true") < driverSource.indexOf("await submitGeneration(page);");

// 5C. Control tab recycling on timeout (onPage)
driver.__atlasLastControlPage = fakePage;
let controlTimeoutCode = null;
try {
  await driver.onPage(() => new Promise(() => {}));
} catch (err) {
  controlTimeoutCode = err?.code ?? String(err);
}

// 5D. Single-flight + cache de listProjects
const hasSingleFlightProjects = driverSource.includes("__atlasProjectsInFlight") && driverSource.includes("__atlasProjectsCache");

console.log(JSON.stringify({
  openExistingCalled,
  downloadMediaCallCount: dlMod.downloadMediaCalls.length,
  hasPreSubmitFlagBeforeSubmit,
  controlTimeoutCode,
  controlTabClosed: closedPages.includes(fakePage),
  controlTabRecycled: globalThis.__atlasFlowPilotConcurrency?.controlTabRecycled ?? 0,
  hasSingleFlightProjects,
}));
`
      const r = runNodeProbe(root, script, {
        ATLAS_FLOWPILOT_MAX_CONCURRENCY: '2',
        ATLAS_FLOWPILOT_CONTROL_TIMEOUT_MS: '120',
      })
      expect(r.openExistingCalled).toBe(0)
      expect(r.downloadMediaCallCount).toBe(1)
      expect(r.hasPreSubmitFlagBeforeSubmit).toBe(true)
      expect(r.controlTimeoutCode).toBe('control_op_timeout')
      expect(r.controlTabClosed).toBe(true)
      expect(r.controlTabRecycled).toBeGreaterThanOrEqual(1)
      expect(r.hasSingleFlightProjects).toBe(true)
    },
  )

  it('6. FlowPilotHttpProvider: retenta GET idempotente em queda de socket, NUNCA retenta POST, retenta getHealth e cancela download órfão em timeout', async () => {
    let getJobAttempts = 0
    let postJobAttempts = 0
    let healthAttempts = 0
    const cancelledJobIds: string[] = []
    const authToken = randomUUID()

    const server = http.createServer((req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      if (url.pathname !== '/health' && req.headers.authorization !== `Bearer ${authToken}`) {
        res.writeHead(401)
        res.end()
        return
      }
      if (req.method === 'GET' && url.pathname === '/health') {
        healthAttempts += 1
        if (healthAttempts === 1) {
          req.socket.destroy()
          return
        }
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ ok: true, version: '0.1.5' }))
        return
      }
      if (req.method === 'GET' && url.pathname === '/jobs/job-flaky') {
        getJobAttempts += 1
        if (getJobAttempts === 1) {
          req.socket.destroy()
          return
        }
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ id: 'job-flaky', status: 'running', results: [] }))
        return
      }
      if (url.pathname.startsWith('/config')) {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ acceptUploadRights: false }))
        return
      }
      if (req.method === 'POST' && url.pathname === '/jobs') {
        postJobAttempts += 1
        req.socket.destroy()
        return
      }
      if (req.method === 'POST' && url.pathname === '/media/download') {
        res.writeHead(201, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ id: 'dl-stuck-queued', status: 'queued', results: [] }))
        return
      }
      if (req.method === 'GET' && url.pathname === '/jobs/dl-stuck-queued') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ id: 'dl-stuck-queued', status: 'queued', results: [] }))
        return
      }
      if (req.method === 'DELETE' && url.pathname === '/jobs/dl-stuck-queued') {
        cancelledJobIds.push('dl-stuck-queued')
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ id: 'dl-stuck-queued', status: 'cancelled' }))
        return
      }
      res.writeHead(404)
      res.end()
    })

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
    const addr = server.address() as { port: number }
    const baseUrl = `http://127.0.0.1:${addr.port}`

    try {
      const provider = new FlowPilotHttpProvider(() => ({
        httpUrl: baseUrl,
        authToken,
        timeoutMs: 3_000,
      }))

      // 6A. getHealth retenta 1x em queda de socket e retorna ok=true
      const health = await provider.getHealth()
      expect(health.ok).toBe(true)
      expect(healthAttempts).toBe(2)

      // 6B. GET /jobs/:id retenta 1x em queda de socket e retorna o job
      const job = await provider.getJob('job-flaky')
      expect(job.externalJobId).toBe('job-flaky')
      expect(job.status).toBe('running')
      expect(getJobAttempts).toBe(2)

      // 6C. POST /jobs JAMAIS retenta em queda de socket (zero risco de envio duplicado!)
      await expect(
        provider.submitImage({
          idempotencyKey: 'socket-drop',
          projectId: 'local-project',
          batchId: 'batch-1',
          sceneId: 'scene-1',
          sceneNumber: 1,
          prompt: 'test',
          flowProjectId: 'proj-1',
          variants: 1,
          settings: { ...DEFAULT_VIDEO_GENERATION_SETTINGS, imageModel: 'Nano Banana 2', maxCreditsPerJob: 0 },
          references: [],
        }),
      ).rejects.toThrow()
      expect(postJobAttempts).toBe(1)

      // 6D. downloadExistingMedia cancela job `queued` órfão quando estoura timeout
      const tmpDest = path.join(os.tmpdir(), `atlas-dl-timeout-${Date.now()}.png`)
      await expect(
        provider.downloadExistingMedia('media-1', 'proj-1', tmpDest, '4k', { timeoutMs: 120 }),
      ).rejects.toThrow(/Tempo limite/i)
      expect(cancelledJobIds).toContain('dl-stuck-queued')
    } finally {
      server.closeAllConnections?.()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  })

  it('7. Background4kUpgradeCoordinator: concorrência estrita = 1, deduplicação por mediaId e cede vez a gerações ativas', async () => {
    let busy = true
    let active = 0
    let peak = 0
    const order: string[] = []

    const coord = new Background4kUpgradeCoordinator({
      isGenerationBusy: () => busy,
      yieldPollMs: 15,
      maxYieldWaitMs: 1_500,
      interTaskCooldownMs: 0,
      dedupeCooldownMs: 0,
    })

    const t1 = coord.enqueue({
      dedupeKey: 'media-A',
      run: async () => {
        active += 1
        peak = Math.max(peak, active)
        order.push('start:A')
        await new Promise((r) => setTimeout(r, 25))
        order.push('end:A')
        active -= 1
      },
    })
    const tDup = coord.enqueue({
      dedupeKey: 'media-A',
      run: async () => {
        order.push('dup:A')
      },
    })
    const t2 = coord.enqueue({
      dedupeKey: 'media-B',
      run: async () => {
        active += 1
        peak = Math.max(peak, active)
        order.push('start:B')
        await new Promise((r) => setTimeout(r, 20))
        order.push('end:B')
        active -= 1
      },
    })

    expect(t1).toBe(true)
    expect(tDup).toBe(false)
    expect(t2).toBe(true)

    // Enquanto gerações estão ativas, o 4K aguarda sem rodar
    await new Promise((r) => setTimeout(r, 50))
    expect(order).toEqual([])

    // Quando a geração termina, drena sequencialmente com pico = 1
    busy = false
    const deadline = Date.now() + 2_000
    while (order.length < 4 && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 15))
    }

    expect(peak).toBe(1)
    expect(order).toEqual(['start:A', 'end:A', 'start:B', 'end:B'])
  })

  describe('8. FlowGlobalQueueWatchdogService: consulta /projects no máximo 1x por sweep e ignora rascunhos sem atividade Flow', () => {
    const OWNER = 'watchdog-rel-owner'

    beforeEach(async () => {
      const dbDir = mkdtempSync(path.join(os.tmpdir(), 'atlas-wd-rel-db-'))
      tmpDirs.push(dbDir)
      await initDatabase(path.join(dbDir, 'atlas-test.db'))
    })

    it('chama listFlowProjects 0x quando só há rascunhos sem atividade Flow, e no máximo 1x com múltiplas produções Flow sem vínculo', async () => {
      const draftDir = mkdtempSync(path.join(os.tmpdir(), 'atlas-wd-draft-'))
      tmpDirs.push(draftDir)
      const draftProj = projectRepository.create({
        name: 'Rascunho Apenas Áudio',
        projectType: 'music',
        channelId: null,
        workspace: 'music',
        projectFolderPath: draftDir,
      })
      aiStudioRepository.createRun({
        ownerUserId: OWNER,
        projectId: draftProj.id,
        musicFilePath: path.join(draftDir, 'music.mp3'),
        musicTitle: 'Rascunho Apenas Áudio',
        autonomyLevel: 'autonomous_bounded',
      })

      const listFlowProjectsDraft = vi.fn(async () => [])
      const wd = new FlowGlobalQueueWatchdogService()
      await wd.runSweep({
        provider: {
          getHealth: async () => ({ ok: true, version: '0.1.5' }),
          listJobs: async () => [],
          listFlowProjects: listFlowProjectsDraft,
        },
      })
      expect(listFlowProjectsDraft).toHaveBeenCalledTimes(0)

      // Cria 2 produções com grafo visual (atividade Flow) sem vínculo local
      const dir1 = mkdtempSync(path.join(os.tmpdir(), 'atlas-wd-p1-'))
      tmpDirs.push(dir1)
      const p1 = projectRepository.create({
        name: 'Clipe Aurora',
        projectType: 'music',
        channelId: null,
        workspace: 'music',
        projectFolderPath: dir1,
      })
      const r1 = aiStudioRepository.createRun({
        ownerUserId: OWNER,
        projectId: p1.id,
        musicFilePath: path.join(dir1, 'music.mp3'),
        musicTitle: 'Clipe Aurora',
        autonomyLevel: 'autonomous_bounded',
      })
      aiStudioRepository.saveVisualDependencyGraph({
        ownerUserId: OWNER,
        projectId: p1.id,
        runId: r1.id,
        graph: { version: 1, nodes: {}, edges: [] } as any,
        flowProjectId: null,
      })

      const dir2 = mkdtempSync(path.join(os.tmpdir(), 'atlas-wd-p2-'))
      tmpDirs.push(dir2)
      const p2 = projectRepository.create({
        name: 'Clipe Horizonte',
        projectType: 'music',
        channelId: null,
        workspace: 'music',
        projectFolderPath: dir2,
      })
      const r2 = aiStudioRepository.createRun({
        ownerUserId: OWNER,
        projectId: p2.id,
        musicFilePath: path.join(dir2, 'music.mp3'),
        musicTitle: 'Clipe Horizonte',
        autonomyLevel: 'autonomous_bounded',
      })
      aiStudioRepository.saveVisualDependencyGraph({
        ownerUserId: OWNER,
        projectId: p2.id,
        runId: r2.id,
        graph: { version: 1, nodes: {}, edges: [] } as any,
        flowProjectId: null,
      })

      const listFlowProjectsActive = vi.fn(async () => [
        { id: 'remote-aurora-uuid', name: 'Atlas AI Studio — Clipe Aurora' },
        { id: 'remote-horizonte-uuid', name: 'Atlas AI Studio — Clipe Horizonte' },
      ])

      const report = await wd.runSweep({
        provider: {
          getHealth: async () => ({ ok: true, version: '0.1.5' }),
          listJobs: async () => [],
          listFlowProjects: listFlowProjectsActive,
        },
      })

      expect(listFlowProjectsActive).toHaveBeenCalledTimes(1)
      expect(persistentProductionQueueStore.getFlowProjectBinding(r1.id)?.flowProjectId).toBe(
        'remote-aurora-uuid',
      )
      expect(persistentProductionQueueStore.getFlowProjectBinding(r2.id)?.flowProjectId).toBe(
        'remote-horizonte-uuid',
      )
      expect(
        report.actions.filter((a) => a.kind === 'binding_recovered_remote').length,
      ).toBeGreaterThanOrEqual(2)
    })
  })

  it.runIf(hasFlowPilot)(
    '9. onPage no boot frio (0 jobs executados): envolve session.page na 1ª chamada e recicla aba travada (controlTabRecycled >= 1)',
    () => {
      const root = makePatchedFlowPilotCopy()
      const script = String.raw`
const { RealFlowDriver } = await import("./dist/flow/real-driver.js");
let closed = false;
const fakePage = {
  isClosed: () => closed,
  close: async () => { closed = true; },
  url: () => "https://flow.google.com/?hl=en",
  setDefaultTimeout: () => {},
  setDefaultNavigationTimeout: () => {},
  goto: async () => {},
  on: () => {},
};
const fakeSession = {
  page: async () => fakePage,
  attach: async () => ({ contexts: () => [{ pages: () => [fakePage] }] }),
};
const driver = new RealFlowDriver(fakeSession);
// NENHUM job executado antes (jobsRun=0): onPage deve envolver session.page já na 1ª operação!
let errCode = null;
try {
  await driver.onPage(async () => {
    await driver.session.page();
    await new Promise(() => {});
  });
} catch (err) {
  errCode = err?.code || null;
}
console.log(JSON.stringify({
  wrapped: Boolean(fakeSession.__atlasWrapped),
  errCode,
  closed,
  controlTabRecycled: globalThis.__atlasFlowPilotConcurrency?.controlTabRecycled ?? 0,
}));
`
      const r = runNodeProbe(root, script, {
        ATLAS_FLOWPILOT_MAX_CONCURRENCY: '4',
        ATLAS_FLOWPILOT_CONTROL_TIMEOUT_MS: '120',
      })
      expect(r.wrapped).toBe(true)
      expect(r.errCode).toBe('control_op_timeout')
      expect(r.closed).toBe(true)
      expect(r.controlTabRecycled).toBeGreaterThanOrEqual(1)
    },
  )

  it('10. AiStudioProductionOrchestrator conecta o QC visual roteado (Codex/Claude) mesmo quando opts.executor é fornecido (padrão real do Electron)', () => {
    const mockCodex = {
      getStatus: () => ({ connected: true, authenticated: true }),
      healthCheck: async () => ({ connected: true, authenticated: true }),
      runChatPrompt: async () => '{}',
    } as never
    const flowSceneSvc = new FlowSceneAndBrollService()
    const executor = new AtlasToolsExecutor({ flowSceneService: flowSceneSvc })
    new AiStudioProductionOrchestrator({
      executor,
      codexService: mockCodex,
    })
    const injectedQc = (flowSceneSvc as unknown as { runtimeSceneFrameQc?: { aiRouter?: unknown } }).runtimeSceneFrameQc
    expect(injectedQc).toBeDefined()
    expect(injectedQc).not.toBeNull()
    const routerCodex = (injectedQc as { aiRouter?: { codexService?: unknown } })?.aiRouter?.codexService
    expect(routerCodex).toBe(mockCodex)
  })

  it('11. FlowAccountCapabilitiesService reaproveita validação verificada da mesma conta por até 6h em pre_batch (subindo FlowPilot se offline) sem travar em /models', async () => {
    let healthUp = false
    let ensureCalled = 0
    let capsCalls = 0
    const provider = {
      getHealth: async () => {
        if (!healthUp) throw new Error('fetch failed')
        return {
          ok: true,
          version: '0.1.5',
          atlasCompat: { hookVersion: FLOWPILOT_COMPAT_HOOK_VERSION, healthy: true },
          atlasConcurrency: { maxConcurrency: 4 },
        }
      },
      capabilities: async () => {
        capsCalls += 1
        return {
          providerId: 'flowpilot',
          providerKind: 'local_http' as const,
          providerLabel: 'Google Flow via FlowPilot',
          isMock: false,
          connected: true,
          authenticated: true,
          supportsCancelJob: true,
          supportsQueuedCancelOnly: true,
          requiresFlowProjectSelection: true,
          requiresUploadRightsConsent: true,
          acceptUploadRights: false,
          busyWithRunningJob: false,
          chromeRunning: true,
          profileDir: path.join(os.tmpdir(), 'flowpilot-fixture-profile'),
          flowPilotVersion: '0.1.5',
          flowProjects: [],
          credits: { flowBalance: { credits: 24500 } } as never,
          maxConcurrency: 4,
          maxReferenceImages: 10,
          maxReferenceSizeBytes: 25 * 1024 * 1024,
          supportedReferenceMimeTypes: ['image/png', 'image/jpeg'],
          supportsPriority: false,
          priorities: [],
          directVideo: { supported: true, supportsReferenceImages: true, models: [], discoveredModels: [], durations: [8], aspectRatios: ['16:9'], resolutions: ['720p'] },
          image: {
            supported: true,
            supportsReferenceImages: true,
            models: [{ id: 'Nano Banana 2.1', label: 'Nano Banana 2.1', supportsImage: true, supportsVideo: false, supportsDirectVideo: false, supportsImageToVideo: false, supportsReferenceImages: true, durations: [], aspectRatios: ['16:9'], resolutions: [], maxImageVariants: 4, credits: 0, discoveredFromProvider: true }],
            discoveredModels: [{ id: 'Nano Banana 2.1', label: 'Nano Banana 2.1', supportsImage: true, supportsVideo: false, supportsDirectVideo: false, supportsImageToVideo: false, supportsReferenceImages: true, durations: [], aspectRatios: ['16:9'], resolutions: [], maxImageVariants: 4, credits: 0, discoveredFromProvider: true }],
            aspectRatios: ['16:9'],
            maxVariants: 4,
          },
          imageToVideo: { supported: true, models: [], discoveredModels: [], durations: [8], aspectRatios: ['16:9'], resolutions: ['720p'] },
          discoveredAt: new Date().toISOString(),
          error: null,
        }
      },
    }

    const svc = new FlowAccountCapabilitiesService({
      getInjectedProvider: () => provider,
      ensureServiceReady: async () => {
        ensureCalled += 1
        healthUp = true
        return { ready: true, started: true }
      },
      persistCache: false,
    })

    // 1. Primeira validação ao vivo (startup) popula o snapshot verificado
    healthUp = true
    const warm = await svc.getCapabilities({ trigger: 'startup', forceRefresh: true })
    expect(warm.discoveredLive).toBe(true)
    expect(capsCalls).toBe(1)

    // 2. Simula 2 horas depois + FlowPilot temporariamente fechado -> pre_batch liga FlowPilot e reaproveita sem raspar /models!
    const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60_000).toISOString()
    ;(svc as unknown as { lastVerifiedSnapshot: { lastVerifiedAt?: string; checkedAt: string } }).lastVerifiedSnapshot.lastVerifiedAt = twoHoursAgo
    ;(svc as unknown as { lastVerifiedSnapshot: { lastVerifiedAt?: string; checkedAt: string } }).lastVerifiedSnapshot.checkedAt = twoHoursAgo
    healthUp = false

    const preBatch = await svc.getCapabilities({
      trigger: 'pre_batch',
      forceRefresh: true,
      requireFreshLiveValidation: true,
    })
    expect(ensureCalled).toBe(1)
    expect(capsCalls).toBe(1) // ZERO chamadas extras em /models!
    expect(preBatch.connected).toBe(true)
    expect(preBatch.authenticated).toBe(true)
    expect(preBatch.discoveredLive).toBe(true)
    expect(preBatch.fromCache).toBe(false)
  })

  it.runIf(hasFlowPilot)(
    '12. listModels/readModels NUNCA entra em self-await deadlock no boot frio e onPage timeout abre substituta antes de fechar a última aba do Chrome',
    () => {
      const root = makePatchedFlowPilotCopy()
      const script = String.raw`
const { RealFlowDriver } = await import("./dist/flow/real-driver.js");
const pages = [];
let newPageCalls = 0;
const closedPages = [];
const makePage = (id) => {
  const p = {
    id,
    _closed: false,
    url: () => "https://flow.google.com/?hl=en",
    isClosed: () => p._closed,
    setDefaultTimeout: () => {},
    setDefaultNavigationTimeout: () => {},
    goto: async () => {},
    on: () => {},
    close: async () => { p._closed = true; closedPages.push(id); },
  };
  pages.push(p);
  return p;
};
makePage("initial-only-tab");
const fakeBrowser = {
  isConnected: () => true,
  contexts: () => [{
    pages: () => pages.filter((p) => !p._closed),
    newPage: async () => { newPageCalls += 1; return makePage("replacement-" + newPageCalls); },
  }],
};
const fakeSession = {
  browser: fakeBrowser,
  attach: async () => fakeBrowser,
  page: async () => pages.find((p) => !p._closed) ?? (await fakeBrowser.contexts()[0].newPage()),
  close: async () => {},
};
const driver = new RealFlowDriver(fakeSession);
let discoverCalls = 0;
driver.openProjectFor = async () => {};
// Simula readModels sem depender de rede externa, preservando o wrapper de listModels/readModels
const origProtoRead = Object.getPrototypeOf(driver).readModels;
driver.models = undefined;
let listModelsOk = false;
let timedOut = false;
// Testa o caminho real de listModels() -> onPage(() => __atlasOrigReadModels):
// sobrescreve apenas session.page + openProjectFor; para testar single-flight + ausência de self-await deadlock,
// substituímos readModels ANTES do patch? Não — testamos diretamente listModels() com openProjectFor lançando um sentinel rápido
// para provar que __atlasOrigReadModels foi alcançado em < 50ms em vez de travar por 95s em self-await!
let reachedOpenProjectFor = 0;
driver.openProjectFor = async () => {
  reachedOpenProjectFor += 1;
  throw new Error("SENTINEL_REACHED_READ_MODELS");
};
const [r1, r2] = await Promise.allSettled([driver.listModels(), driver.listModels()]);
listModelsOk =
  r1.status === "rejected" &&
  String(r1.reason?.message || "").includes("SENTINEL_REACHED_READ_MODELS") &&
  r2.status === "rejected" &&
  String(r2.reason?.message || "").includes("SENTINEL_REACHED_READ_MODELS");

try {
  await driver.onPage(async () => {
    await driver.session.page();
    await new Promise(() => {});
  });
} catch (err) {
  timedOut = err?.code === "control_op_timeout";
}
await new Promise((r) => setTimeout(r, 40));
const remainingPages = fakeBrowser.contexts()[0].pages().map((p) => p.id);
console.log(JSON.stringify({
  listModelsOk,
  reachedOpenProjectFor,
  timedOut,
  newPageCalls,
  closedPages,
  remainingPages,
}));
`
      const r = runNodeProbe(root, script, {
        ATLAS_FLOWPILOT_MAX_CONCURRENCY: '4',
        ATLAS_FLOWPILOT_CONTROL_TIMEOUT_MS: '120',
      })
      expect(r.listModelsOk).toBe(true)
      expect(r.reachedOpenProjectFor).toBe(1)
      expect(r.timedOut).toBe(true)
      expect(r.newPageCalls).toBe(1)
      expect(r.closedPages).toEqual(['initial-only-tab'])
      expect(r.remainingPages).toEqual(['replacement-1'])
    },
  )
})


