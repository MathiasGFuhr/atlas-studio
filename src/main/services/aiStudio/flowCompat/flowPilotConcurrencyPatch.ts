/**
 * Concorrência segura no FlowPilot, injetada pelo hook de compatibilidade (sem alterar arquivos do FlowPilot).
 *
 * Medição real (docs/PIPELINE_PERFORMANCE_BASELINE_2026-12-01.md): o FlowPilot executa UM job por vez numa única
 * aba e a segura do envio até o fim do download; com 4 produções a fila interna (62 s) superou a geração (51 s) e a
 * vazão total ficou em ~1 imagem a cada 80 s. Um B-roll Veo Lower Priority segurou a aba por 31 min.
 *
 * O que muda, somente quando `ATLAS_FLOWPILOT_MAX_CONCURRENCY` > 1 (uma raia conserva o driver original):
 * - Cada projeto Flow ganha uma aba própria no mesmo Chrome autenticado ("raia"). Gerações do MESMO projeto continuam
 *   em série (a grade do projeto é o que identifica o resultado); projetos diferentes rodam em paralelo.
 * - Jobs sem projeto ("mais recente") ou que criam projeto são exclusivos: nada roda junto com eles.
 * - O trecho configurar → anexar referências → preencher prompt → enviar passa por uma TRAVA GLOBAL (o Flow pode
 *   guardar modelo/proporção/saídas no armazenamento compartilhado entre abas). Só a espera da geração e o
 *   download correm em paralelo. Uma imagem identificada libera sua raia antes do download.
 * - Selftest, saldo, modelos e projetos usam uma aba de controle separada e deixam de responder "ocupado".
 * - Uma raia que já está no projeto pedido não volta à tela inicial antes de cada job.
 * - Se algum trecho esperado do FlowPilot não for encontrado, a concorrência volta sozinha para 1.
 * - `/health` passa a informar `atlasConcurrency` (máximo efetivo, raias ativas, pico, espera/posse da trava).
 */

export const FLOWPILOT_MAX_CONCURRENCY_ENV = 'ATLAS_FLOWPILOT_MAX_CONCURRENCY'
export const FLOWPILOT_MAX_CONCURRENCY_CAP = 3

export const GATE_ACQUIRE_SNIPPET = `        const { cost, model, modelReplaced } = await applySettings(page, request, {`
export const GATE_RELEASE_SNIPPET = `        await submitGeneration(page);\n`
export const QUEUE_CLASS_SNIPPET = 'export class JobQueue extends EventEmitter {'
export const QUEUE_RUNJOB_SNIPPET = '    async runJob(queued) {'

const REAL_DRIVER_APPENDIX = String.raw`
// ==== Atlas: concorrência por projeto (realDriver.projectLanesConcurrency) ====
import { AsyncLocalStorage as __AtlasAls } from "node:async_hooks";
import { withEnglishUi as __atlasWithEnglishUi } from "../browser/session.js";
const __atlasGatePatched = __ATLAS_GATE_PATCHED__;
const __atlasRequested = Math.floor(Number(process.env.${FLOWPILOT_MAX_CONCURRENCY_ENV} ?? "1"));
const __atlasMax = __atlasGatePatched && Number.isFinite(__atlasRequested) ? Math.max(1, Math.min(${FLOWPILOT_MAX_CONCURRENCY_CAP}, __atlasRequested)) : 1;
let __atlasDownloads = 0;
const __atlasDownloadWaiters = [];
async function __atlasAcquireDownload() {
    if (__atlasDownloads < 2) __atlasDownloads++;
    else await new Promise((resolve) => __atlasDownloadWaiters.push(resolve));
    return () => {
        const next = __atlasDownloadWaiters.shift();
        if (next) next();
        else __atlasDownloads--;
    };
}
const __atlasLaneIdleMs = 3 * 60_000;
const __atlasAls = new __AtlasAls();
const __atlasStats = {
    maxConcurrency: __atlasMax,
    requested: Number.isFinite(__atlasRequested) ? __atlasRequested : null,
    gatePatched: __atlasGatePatched,
    activeImageGenerations: 0,
    peakImageGenerations: 0,
    activeLanes: 0,
    peakLanes: 0,
    openTabs: 0,
    jobsRun: 0,
    projectNavigationsSkipped: 0,
    submitGateWaitMsTotal: 0,
    submitGateHeldMsTotal: 0,
};
globalThis.__atlasFlowPilotConcurrency = __atlasStats;
globalThis.__atlasFlowPilotLaneKey = (request) => {
    if (!request) return "default";
    if (request.type === "video") return "video";
    if (request.newProject !== undefined && request.newProject !== false) return "new";
    if (request.project) return "p:" + String(request.project);
    return "default";
};
let __atlasGateTail = Promise.resolve();
globalThis.__atlasFlowPilotSubmitGate = {
    imageSubmitted() {
        const ctx = __atlasAls.getStore();
        if (!ctx || ctx.generating) return;
        ctx.generating = true;
        __atlasStats.activeImageGenerations++;
        __atlasStats.peakImageGenerations = Math.max(__atlasStats.peakImageGenerations, __atlasStats.activeImageGenerations);
    },
    async acquire() {
        const ctx = __atlasAls.getStore();
        if (!ctx || __atlasMax <= 1 || ctx.gateRelease) return;
        const t0 = Date.now();
        let release;
        const mine = new Promise((resolve) => { release = resolve; });
        const prev = __atlasGateTail;
        __atlasGateTail = prev.then(() => mine);
        await prev;
        __atlasStats.submitGateWaitMsTotal += Date.now() - t0;
        const heldAt = Date.now();
        ctx.gateRelease = () => { __atlasStats.submitGateHeldMsTotal += Date.now() - heldAt; release(); };
    },
    release() {
        const ctx = __atlasAls.getStore();
        if (!ctx || !ctx.gateRelease) return;
        const r = ctx.gateRelease;
        ctx.gateRelease = null;
        r();
    },
};
function __atlasLaneMap(driver) {
    if (!driver.__atlasLanes) driver.__atlasLanes = new Map();
    return driver.__atlasLanes;
}
function __atlasPrepare(page) {
    if (page.__atlasPrepared) return page;
    page.__atlasPrepared = true;
    page.setDefaultTimeout(20000);
    const goto = page.goto.bind(page);
    page.goto = (url, options) => goto(__atlasWithEnglishUi(url), options);
    return page;
}
function __atlasWrapSession(driver) {
    const session = driver.session;
    if (session.__atlasWrapped) return;
    session.__atlasWrapped = true;
    const original = session.page.bind(session);
    const lanePages = new Set();
    session.page = async function () {
        const ctx = __atlasAls.getStore();
        const browser = lanePages.size > 0 || ctx ? await session.attach() : null;
        if (!ctx) {
            if (lanePages.size === 0) return original();
            // Controle (selftest, saldo, modelos, projetos): nunca uma aba de geração.
            const context = browser.contexts()[0] ?? (await browser.newContext());
            const free = context.pages().filter((p) => !lanePages.has(p) && !p.isClosed());
            const page = free.find((p) => p.url().includes("flow.google.com") || p.url().includes("labs.google")) ?? free[0] ?? (await context.newPage());
            return __atlasPrepare(page);
        }
        if (ctx.downloadPage) return ctx.downloadPage;
        const lane = __atlasLaneMap(driver).get(ctx.key);
        if (lane && lane.page && !lane.page.isClosed()) return lane.page;
        const context = browser.contexts()[0] ?? (await browser.newContext());
        const page = __atlasPrepare(await context.newPage());
        lanePages.add(page);
        __atlasStats.openTabs = lanePages.size;
        page.on("close", () => { lanePages.delete(page); __atlasStats.openTabs = lanePages.size; });
        if (lane) lane.page = page;
        return page;
    };
}
function __atlasRefreshActive(lanes) {
    __atlasStats.activeLanes = [...lanes.values()].filter((l) => l.active > 0).length;
    __atlasStats.peakLanes = Math.max(__atlasStats.peakLanes, __atlasStats.activeLanes);
}
function __atlasInLane(driver, key, fn) {
    __atlasWrapSession(driver);
    const lanes = __atlasLaneMap(driver);
    let lane = lanes.get(key);
    if (!lane) {
        lane = { key, turn: Promise.resolve(), page: null, active: 0, timer: null, lastUsedAt: 0 };
        lanes.set(key, lane);
    }
    const previous = lane.turn;
    let releaseTurn;
    lane.turn = new Promise((resolve) => { releaseTurn = resolve; });
    const result = previous.then(async () => {
        lane.active += 1;
        if (lane.timer) { clearTimeout(lane.timer); lane.timer = null; }
        __atlasRefreshActive(lanes);
        __atlasStats.jobsRun += 1;
        const ctx = { key, gateRelease: null, downloadPage: null, detachDownload() {
            if (!lane.page || ctx.downloadPage) return;
            ctx.downloadPage = lane.page;
            lane.page = null;
            releaseTurn();
        } };
        try {
            return await __atlasAls.run(ctx, fn);
        }
        finally {
            if (ctx.gateRelease) { const r = ctx.gateRelease; ctx.gateRelease = null; r(); }
            if (ctx.generating) __atlasStats.activeImageGenerations--;
            ctx.releaseDownload?.();
            if (ctx.downloadPage) {
                if (!lane.page && lane.active === 1) lane.page = ctx.downloadPage;
                else await ctx.downloadPage.close().catch(() => undefined);
            }
            releaseTurn();
            lane.active -= 1;
            lane.lastUsedAt = Date.now();
            __atlasRefreshActive(lanes);
            if (lane.active === 0) lane.timer = setTimeout(() => {
                if (lane.active > 0) return;
                lanes.delete(key);
                if (lane.page && !lane.page.isClosed()) lane.page.close().catch(() => undefined);
            }, __atlasLaneIdleMs);
            lane.timer?.unref?.();
        }
    });
    return result;
}
if (__atlasMax > 1) {
    const __atlasOrigAsJob = RealFlowDriver.prototype.asJob;
    RealFlowDriver.prototype.asJob = function (fn) {
        // Dentro de uma raia a aba é exclusiva dela: não marca "running" nem disputa a aba de controle.
        if (__atlasAls.getStore()) return fn();
        return __atlasOrigAsJob.call(this, fn);
    };
    const __atlasOrigRun = RealFlowDriver.prototype.run;
    RealFlowDriver.prototype.run = function (job, onProgress, onSpend) {
        const key = globalThis.__atlasFlowPilotLaneKey(job.request);
        return __atlasInLane(this, key, () => __atlasOrigRun.call(this, job, (status, receipt) => {
            const ctx = __atlasAls.getStore();
            if (status === "downloading" && ctx?.generating) {
                ctx.generating = false;
                __atlasStats.activeImageGenerations--;
            }
            if (status === "downloading" && receipt) ctx?.detachDownload();
            onProgress?.(status, receipt);
        }, onSpend));
    };
    const __atlasOrigListMedia = RealFlowDriver.prototype.listMedia;
    RealFlowDriver.prototype.listMedia = function (project) {
        const key = project ? "p:" + String(project) : "default";
        return __atlasInLane(this, key, () => __atlasOrigListMedia.call(this, project));
    };
    // Calibração real 01/12/2026: com abas de raia abertas, a descoberta de modelos na aba de controle (que abre o
    // projeto mais recente, possivelmente aberto numa raia) falhou a cada consulta até as raias fecharem. Enquanto há
    // raia aberta, mantém a semântica ORIGINAL do FlowPilot durante um job: selftest/exclusão respondem "ocupado" e a
    // lista de modelos vem do cache; sem cache, é lida DENTRO da raia mais recente (sem abrir projeto em outra aba).
    const __atlasLaneOpen = (driver) => [...(driver.__atlasLanes?.values() ?? [])].some((l) => l.page && !l.page.isClosed());
    const __atlasOrigSelftest = RealFlowDriver.prototype.selftest;
    RealFlowDriver.prototype.selftest = async function () {
        if (__atlasLaneOpen(this)) throw this.busy();
        return __atlasOrigSelftest.call(this);
    };
    const __atlasOrigDeleteProject = RealFlowDriver.prototype.deleteProject;
    RealFlowDriver.prototype.deleteProject = async function (ref) {
        if (__atlasLaneOpen(this)) throw this.busy();
        return __atlasOrigDeleteProject.call(this, ref);
    };
    const __atlasOrigListModels = RealFlowDriver.prototype.listModels;
    RealFlowDriver.prototype.listModels = async function () {
        if (!__atlasLaneOpen(this)) return __atlasOrigListModels.call(this);
        if (this.models && Date.now() - this.models.at < MODEL_CACHE_MS) return this.models.list;
        const lane = [...this.__atlasLanes.values()]
            .filter((l) => l.page && !l.page.isClosed())
            .sort((a, b) => b.lastUsedAt - a.lastUsedAt)[0];
        return __atlasInLane(this, lane.key, async () => {
            const page = await this.session.page();
            const list = await discoverModels(page);
            this.models = { at: Date.now(), list };
            return list;
        });
    };
    const __atlasOrigReadModels = RealFlowDriver.prototype.readModels;
    if (typeof __atlasOrigReadModels === "function") {
        RealFlowDriver.prototype.readModels = async function () {
            if (__atlasLaneOpen(this)) return this.listModels();
            return __atlasOrigReadModels.call(this);
        };
    }
    const __atlasOrigOpenProjectFor = RealFlowDriver.prototype.openProjectFor;
    RealFlowDriver.prototype.openProjectFor = async function (page, project, newProject) {
        const ctx = __atlasAls.getStore();
        if (ctx && newProject === undefined && project) {
            try {
                const path = new URL(page.url()).pathname;
                if (PROJECT_PATH_RE.test(path) && path.includes(String(project))) {
                    __atlasStats.projectNavigationsSkipped += 1;
                    return;
                }
            }
            catch { /* URL ilegível: navega normalmente */ }
        }
        return __atlasOrigOpenProjectFor.call(this, page, project, newProject);
    };
}
`

const QUEUE_APPENDIX = String.raw`
// ==== Atlas: agendador por projeto (queue.laneScheduler) ====
const __atlasQRequested = Math.floor(Number(process.env.${FLOWPILOT_MAX_CONCURRENCY_ENV} ?? "1"));
const __atlasQMax = Number.isFinite(__atlasQRequested) ? Math.max(1, Math.min(${FLOWPILOT_MAX_CONCURRENCY_CAP}, __atlasQRequested)) : 1;
const __atlasExclusiveLane = (lane) => lane === "default" || lane === "new" || lane === "video";
if (__atlasQMax > 1) {
    const change = JobQueue.prototype.change;
    JobQueue.prototype.change = function (id, patch) {
        const job = change.call(this, id, patch);
        if (patch.status === "downloading" && patch.note?.startsWith("atlas-image:")) {
            this.__atlasActive?.delete(id);
            this.schedule();
        }
        return job;
    };
    JobQueue.prototype.schedule = function () {
        if (this.stopped || this.__atlasPumpQueued) return;
        this.__atlasPumpQueued = true;
        setImmediate(() => {
            this.__atlasPumpQueued = false;
            this.__atlasPump();
        });
    };
    JobQueue.prototype.__atlasPump = function () {
        if (!this.__atlasActive) {
            this.__atlasActive = new Map();
            this.__atlasRunning = new Set();
        }
        while (this.tasks.length > 0) {
            const task = this.tasks.shift();
            void task();
        }
        // O driver pode ter recusado a concorrência (trecho não encontrado): respeita o máximo EFETIVO dele.
        const max = Math.min(__atlasQMax, globalThis.__atlasFlowPilotConcurrency?.maxConcurrency ?? 1);
        const laneOf = globalThis.__atlasFlowPilotLaneKey ?? (() => "default");
        const busy = new Set(this.__atlasActive.values());
        const exclusiveRunning = [...busy].some(__atlasExclusiveLane);
        const queued = this.store.list().reverse().filter((j) => j.status === "queued");
        for (const next of queued) {
            if (this.stopped || exclusiveRunning || this.__atlasActive.size >= max) break;
            const lane = laneOf(next.request);
            if (busy.has(lane)) continue;
            if (__atlasExclusiveLane(lane) && this.__atlasActive.size > 0) break;
            busy.add(lane);
            this.__atlasActive.set(next.id, lane);
            this.busy = true;
            const p = this.runJob(next).finally(() => {
                this.__atlasActive.delete(next.id);
                this.__atlasRunning.delete(p);
                this.busy = this.__atlasRunning.size > 0;
                this.processing = this.__atlasRunning.size > 0 ? Promise.allSettled([...this.__atlasRunning]).then(() => undefined) : undefined;
                this.schedule();
            });
            this.__atlasRunning.add(p);
            if (__atlasExclusiveLane(lane)) break;
        }
        this.processing = this.__atlasRunning.size > 0 ? Promise.allSettled([...this.__atlasRunning]).then(() => undefined) : undefined;
    };
}
`

export type ConcurrencyPatchResult = { source: string; matched: boolean; detail: string }

/** Aplica-se ao texto de `dist/flow/real-driver.js` DEPOIS das demais regras de compatibilidade. */
export function applyRealDriverConcurrencyPatch(source: string): ConcurrencyPatchResult {
  if (source.includes('__atlasFlowPilotSubmitGate')) return { source, matched: true, detail: 'já aplicado' }
  const hasAcquire = source.split(GATE_ACQUIRE_SNIPPET).length === 2
  const hasRelease = source.split(GATE_RELEASE_SNIPPET).length === 2
  const hasClass =
    source.includes('export class RealFlowDriver {') &&
    source.includes('PROJECT_PATH_RE') &&
    source.includes('MODEL_CACHE_MS') &&
    source.includes('discoverModels')
  const progress = '            onProgress?.("downloading");'
  const hasProgress = source.split(progress).length === 2
  const gatePatched = hasAcquire && hasRelease && hasClass && hasProgress
  let next = source
  if (gatePatched) {
    next = next
      .replace(progress, `            const imageIds = items.map((item) => item.mediaId || (/^[a-f0-9-]{36}$/i.test(item.id) ? item.id : null));
            const projectId = /\\/project\\/([^/?#]+)/.exec(projectUrl)?.[1];
            const receipt = request.type === "image" && projectId && imageIds.length && imageIds.every(Boolean)
                ? { projectId, mediaIds: imageIds, submittedAt: __atlasSubmittedAt, generatedAt: new Date().toISOString() } : undefined;
            onProgress?.("downloading", receipt);
            if (receipt && __atlasMax > 1) {
                const ctx = __atlasAls.getStore();
                if (ctx) ctx.releaseDownload = await __atlasAcquireDownload();
            }`)
      .replace('                writeSummary(file.path,', `                if (receipt && file.mediaId !== receipt.mediaIds[i]) throw new Error("Flow image ID mismatch during download");
                writeSummary(file.path,`)
      .replace(GATE_ACQUIRE_SNIPPET, `        await globalThis.__atlasFlowPilotSubmitGate?.acquire();\n${GATE_ACQUIRE_SNIPPET}`)
      .replace(GATE_RELEASE_SNIPPET, `${GATE_RELEASE_SNIPPET}        const __atlasSubmittedAt = new Date().toISOString();\n        if (request.type === "image") globalThis.__atlasFlowPilotSubmitGate?.imageSubmitted();\n        globalThis.__atlasFlowPilotSubmitGate?.release();\n`)
  }
  if (!hasClass) return { source, matched: false, detail: 'classe RealFlowDriver/PROJECT_PATH_RE não encontrada' }
  next += REAL_DRIVER_APPENDIX.replace('__ATLAS_GATE_PATCHED__', gatePatched ? 'true' : 'false')
  return {
    source: next,
    matched: gatePatched,
    detail: gatePatched ? 'trava de envio e raias aplicadas' : `trava não aplicada (acquire=${hasAcquire}, release=${hasRelease}); concorrência forçada a 1`,
  }
}

/** Aplica-se ao texto de `dist/core/queue.js`. */
export function applyQueueConcurrencyPatch(source: string): ConcurrencyPatchResult {
  if (source.includes('__atlasPump')) return { source, matched: true, detail: 'já aplicado' }
  const ok = source.includes(QUEUE_CLASS_SNIPPET) && source.includes(QUEUE_RUNJOB_SNIPPET) && source.includes('this.tasks')
  if (!ok) return { source, matched: false, detail: 'JobQueue/runJob/tasks não encontrados' }
  const callback = '(status) => {\n                this.change(job.id, { status });'
  if (!source.includes(callback)) return { source, matched: false, detail: 'callback de progresso não reconhecido' }
  const patched = source.replace(callback, '(status, receipt) => {\n                this.change(job.id, receipt ? { status, note: "atlas-image:" + JSON.stringify(receipt) } : { status });')
  return { source: patched + QUEUE_APPENDIX, matched: true, detail: 'agendador por projeto aplicado' }
}

export function readRequestedFlowPilotConcurrency(env: NodeJS.ProcessEnv = process.env): number {
  const n = Math.floor(Number(env[FLOWPILOT_MAX_CONCURRENCY_ENV] ?? '3'))
  return Number.isFinite(n) ? Math.max(1, Math.min(FLOWPILOT_MAX_CONCURRENCY_CAP, n)) : 1
}
