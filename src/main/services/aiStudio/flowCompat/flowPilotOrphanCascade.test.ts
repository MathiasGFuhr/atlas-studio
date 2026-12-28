import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { transformFlowPilotModuleSource } from '../flowPilotSelectorCompatHooks'
import { FLOWPILOT_PROBE_TEST_TIMEOUT_MS, isolateFlowPilotProbeProfile, runFlowPilotProbe } from './flowPilotProbe.test-support'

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

/** FlowPilot real com driver e fila adaptados; só a página do Google Flow é simulada. */
function flowPilotWithFakePage(): string {
  const root = mkdtempSync(path.join(os.tmpdir(), 'atlas-fp-cascade-'))
  tmpDirs.push(root)
  cpSync(path.join(FLOWPILOT_DIR, 'dist'), path.join(root, 'dist'), { recursive: true })
  writeFileSync(path.join(root, 'package.json'), readFileSync(path.join(FLOWPILOT_DIR, 'package.json')))
  symlinkSync(path.join(FLOWPILOT_DIR, 'node_modules'), path.join(root, 'node_modules'), 'junction')
  isolateFlowPilotProbeProfile(root)
  for (const rel of ['dist/flow/real-driver.js', 'dist/core/queue.js']) {
    const file = path.join(root, rel)
    writeFileSync(file, transformFlowPilotModuleSource(file, readFileSync(file, 'utf8')))
  }
  const fake: Record<string, string> = {
    'settings-apply.js': `export const ensureClassicComposer = async () => {};
export const applySettings = async (_p, r) => ({ cost: 0, model: r.model || "Nano Banana 2.1", modelReplaced: undefined });
export const pickReplacement = () => undefined;
export const sameModel = (a, b) => a === b;`,
    'cleanup.js': `export const clearComposer = async () => {};`,
    'prompt.js': `export const fillPrompt = async (page, text) => { page._lastPrompt = text; };`,
    'submit.js': `export const submitGeneration = async (page) => { globalThis.__onSubmit(page._lastPrompt); };`,
    'references.js': `export const planReferences = () => ({ frames: [], ingredients: [] });
export const assertFilesExist = () => {}; export const attachReferences = async () => {};`,
    'navigation.js': `let created = 0;
export const openProject = async (p, id) => { p._url = "https://flow.google.com/project/" + id; return { id, name: id }; };
export const createProject = async (p, name) => {
  created += 1;
  const id = "aaaaaaaa-0000-4000-8000-" + String(created).padStart(12, "0");
  p._url = "https://flow.google.com/project/" + id;
  globalThis.__grid = [];
  return { id, name };
};
export const deleteProject = async () => {}; export const isSignedIn = async () => true;
export const listProjects = async () => []; export const openHome = async () => {};`,
    'balance.js': `export const readBalance = async () => 999;`,
    'results.js': `import { FlowPilotError } from "../core/errors.js";
export const snapshotResults = async () => ({ ids: new Set(globalThis.__grid.map((x) => x.id)), failures: new Set() });
export const waitForResults = async (page, _type, before) => {
  if (page._lastPrompt.includes("REJECTED")) throw new FlowPilotError("rate_limited", "flow.gen.rateLimited");
  if (page._lastPrompt.includes("LOST")) throw new FlowPilotError("generation_timeout", "flow.gen.timeout", { minutes: 1 });
  const fresh = globalThis.__grid.filter((x) => !before.ids.has(x.id));
  return fresh.slice(0, 1);
};`,
    'download.js': `import fs from "node:fs";
export const downloadResult = async () => { throw new Error("unexpected_viewer"); };
export const downloadMedia = async () => ({ path: "", type: "image" });
export const leaveViewer = async () => {};
export const writeSummary = (fp, body) => fs.writeFileSync(fp + ".json", JSON.stringify(body));`,
  }
  for (const [name, source] of Object.entries(fake)) writeFileSync(path.join(root, 'dist/flow', name), `${source}\n`)
  return root
}

const PRELUDE = String.raw`
import fs from "node:fs"; import os from "node:os"; import path from "node:path"; import { EventEmitter } from "node:events";
const { JobQueue } = await import("./dist/core/queue.js");
const { JobStore } = await import("./dist/core/jobs.js");
const { RealFlowDriver } = await import("./dist/flow/real-driver.js");
const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(1024, 0); ihdr.writeUInt32BE(576, 4); ihdr[8] = 8; ihdr[9] = 2;
const len = Buffer.alloc(4); len.writeUInt32BE(13, 0);
const png = Buffer.concat([Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]), len, Buffer.from("IHDR"), ihdr, Buffer.alloc(4), Buffer.alloc(20_000, 0x42)]);
const emitter = new EventEmitter();
const context = { request: { get: async () => ({ ok: () => true, status: () => 200, body: async () => png }) }, pages: () => [], newPage: async () => page };
const page = {
  _url: "about:blank", _lastPrompt: "", isClosed: () => false, url: () => page._url, setDefaultTimeout: () => {},
  goto: async (u) => { page._url = u; }, bringToFront: async () => {},
  waitForTimeout: async (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 25))),
  evaluate: async () => null, on: (e, f) => emitter.on(e, f), off: (e, f) => emitter.off(e, f), context: () => context,
};
globalThis.__grid = [];
const submits = [];
const image = (n) => { const id = String(n).repeat(8) + "-1111-4111-8111-111111111111"; return { id, mediaId: id, src: "https://flow-content.google/image/" + id }; };
globalThis.__onSubmit = (prompt) => {
  submits.push({ prompt, at: Date.now() });
  if (prompt.includes("LOST")) setTimeout(() => globalThis.__grid.unshift(image(9)), 300);
  const own = /IMAGE-(\d)/.exec(prompt);
  if (own) globalThis.__grid.unshift(image(own[1]));
};
const store = new JobStore(fs.mkdtempSync(path.join(os.tmpdir(), "fp-cascade-store-")));
const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "fp-cascade-out-"));
const session = { attach: async () => ({ contexts: () => [context] }), page: async () => page, status: async () => ({ connected: true }) };
const q = new JobQueue(new RealFlowDriver(session), store);
const run = async (prompt, where) => {
  const j = q.enqueue({ type: "image", prompt, model: "Nano Banana 2.1", outputs: 1, upscale: "original", outDir, ...where });
  await q.waitFor(j.id).catch(() => undefined);
  const r = store.get(j.id);
  return { status: r.status, code: r.error?.code ?? null, mediaId: r.results?.[0]?.mediaId ?? null, finishedAt: Date.now() };
};
const finish = async (out) => { await q.stop(); console.log(JSON.stringify({ ...out, submits })); };
`

const ENV = {
  ATLAS_FLOWPILOT_MAX_CONCURRENCY: '4',
  ATLAS_FLOWPILOT_SUBMIT_CAPTURE_MS: '200',
  ATLAS_FLOWPILOT_SUBMIT_STAGGER_MS: '0',
  ATLAS_FLOWPILOT_ORPHAN_WINDOW_MS: '1500',
}
type JobOutcome = { status: string; code: string | null; mediaId: string | null; finishedAt: number }
type Outcome = Record<'first' | 'second', JobOutcome> & { submits: { prompt: string; at: number }[] }
const mediaId = (n: number) => `${String(n).repeat(8)}-1111-4111-8111-111111111111`

async function probe(body: string): Promise<Outcome> {
  return (await runFlowPilotProbe(flowPilotWithFakePage(), PRELUDE + body, ENV)) as Outcome
}

describe.runIf(hasFlowPilot).concurrent('uma falha no Flow não derruba as próximas imagens', { timeout: FLOWPILOT_PROBE_TEST_TIMEOUT_MS }, () => {
  it('recusa do Google em projeto novo não bloqueia a imagem do projeto novo seguinte', async () => {
    const r = await probe(`
const first = await run("REJECTED sheet", { newProject: "Song A" });
const second = await run("IMAGE-2 sheet", { newProject: "Song B" });
await finish({ first, second });`)
    expect(r.first).toMatchObject({ status: 'failed', code: 'rate_limited' })
    expect(r.second).toMatchObject({ status: 'done', mediaId: mediaId(2) })
    expect(r.submits[1].at - r.first.finishedAt).toBeLessThan(1000)
  })

  it('resultado perdido em projeto novo não bloqueia outro projeto novo', async () => {
    const r = await probe(`
const first = await run("LOST sheet", { newProject: "Song A" });
const second = await run("IMAGE-2 sheet", { newProject: "Song B" });
await finish({ first, second });`)
    expect(r.first).toMatchObject({ status: 'failed', code: 'generation_timeout' })
    expect(r.second).toMatchObject({ status: 'done', mediaId: mediaId(2) })
    expect(r.submits[1].at - r.first.finishedAt).toBeLessThan(1000)
  })

  it('recusa do Google no mesmo projeto não bloqueia a imagem seguinte', async () => {
    const r = await probe(`
const first = await run("REJECTED frame", { project: "proj-1" });
const second = await run("IMAGE-2 frame", { project: "proj-1" });
await finish({ first, second });`)
    expect(r.first).toMatchObject({ status: 'failed', code: 'rate_limited' })
    expect(r.second).toMatchObject({ status: 'done', mediaId: mediaId(2) })
    expect(r.submits[1].at - r.first.finishedAt).toBeLessThan(1000)
  })

  it('com resultado perdido no mesmo projeto, espera antes de enviar e não pega a imagem atrasada', async () => {
    const r = await probe(`
const first = await run("LOST frame", { project: "proj-1" });
const second = await run("IMAGE-2 frame", { project: "proj-1" });
await finish({ first, second });`)
    expect(r.first).toMatchObject({ status: 'failed', code: 'generation_timeout' })
    expect(r.second).toMatchObject({ status: 'done', mediaId: mediaId(2) })
    expect(r.submits).toHaveLength(2)
    expect(r.submits[1].at - r.first.finishedAt).toBeGreaterThan(1000)
  })
})
