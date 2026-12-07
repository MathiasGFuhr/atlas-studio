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

export const GATE_CLEAR_SNIPPET = `        await ensureClassicComposer(page);
        await clearComposer(page);`
export const GATE_ACQUIRE_SNIPPET = `        const { cost, model, modelReplaced } = await applySettings(page, request, {`
export const CHECK_SPEND_SNIPPET = `        checkSpend(cost, {`
export const GATE_RELEASE_SNIPPET = `        await submitGeneration(page);\n`
export const DOWNLOAD_RESULT_CALL_SNIPPET = `                const file = await downloadResult(page, item, {
                    type: request.type,
                    upscale: request.upscale,
                    outDir,
                    jobId: job.id,
                    n: i + 1,
                });`
export const DOWNLOAD_MEDIA_CALL_SNIPPET = `        const file = await downloadMedia(page, project, request.mediaId, {
            upscale: request.upscale,
            outDir: request.outDir ?? loadConfig().outputDir,
        });`
export const READ_BALANCE_AFTER_JOB_SNIPPET = `            const balance = await readBalance(page)
                .then((credits) => this.remember(credits).credits)
                .catch(() => undefined);`
export const QUEUE_CLASS_SNIPPET = 'export class JobQueue extends EventEmitter {'
export const QUEUE_RUNJOB_SNIPPET = '    async runJob(queued) {'

const REAL_DRIVER_APPENDIX = String.raw`
// ==== Atlas: concorrência por projeto + download direto instantâneo (realDriver.projectLanesConcurrency) ====
import { AsyncLocalStorage as __AtlasAls } from "node:async_hooks";
import __atlasFs from "node:fs";
import __atlasPath from "node:path";
import { withEnglishUi as __atlasWithEnglishUi } from "../browser/session.js";
const __atlasGatePatched = __ATLAS_GATE_PATCHED__;
const __atlasRequested = Math.floor(Number(process.env.${FLOWPILOT_MAX_CONCURRENCY_ENV} ?? "1"));
const __atlasMax = __atlasGatePatched && Number.isFinite(__atlasRequested) ? Math.max(1, Math.min(${FLOWPILOT_MAX_CONCURRENCY_CAP}, __atlasRequested)) : 1;
let __atlasDownloads = 0;
const __atlasDownloadWaiters = [];
async function __atlasAcquireDownload() {
    if (__atlasDownloads < 3) __atlasDownloads++;
    else await new Promise((resolve) => __atlasDownloadWaiters.push(resolve));
    return () => {
        const next = __atlasDownloadWaiters.shift();
        if (next) next();
        else __atlasDownloads--;
    };
}
let __atlasViewerFocusTail = Promise.resolve();
let __atlasViewerFocusDepth = 0;
const __atlasViewerFocusIdleWaiters = [];
let __atlasSubmitGateHeld = 0;
const __atlasSubmitGateIdleWaiters = [];
let __atlasFocusOwner = { epoch: 0, page: null, kind: null };
function __atlasNotifyWaiters(list) {
    while (list.length > 0) {
        const fn = list.shift();
        try { fn(); } catch { /* ignore */ }
    }
}
async function __atlasWaitConditionIdle(getCount, waiters, maxWaitMs = 30_000) {
    if (getCount() === 0) return;
    await new Promise((resolve) => {
        const done = () => {
            clearTimeout(timer);
            resolve();
        };
        const timer = setTimeout(() => {
            const idx = waiters.indexOf(done);
            if (idx >= 0) waiters.splice(idx, 1);
            resolve();
        }, maxWaitMs);
        timer.unref?.();
        waiters.push(done);
    });
}
async function __atlasWaitViewerFocusIdle(maxWaitMs = 15_000) {
    await __atlasWaitConditionIdle(() => __atlasViewerFocusDepth, __atlasViewerFocusIdleWaiters, maxWaitMs);
}
async function __atlasWaitSubmitGateIdle(maxWaitMs = 30_000) {
    await __atlasWaitConditionIdle(() => __atlasSubmitGateHeld, __atlasSubmitGateIdleWaiters, maxWaitMs);
}
function __atlasSafeBringToFront(page, ownerEpoch, timeoutMs, errCode, errMsg) {
    if (!page || typeof page.bringToFront !== "function") return Promise.resolve();
    const rawPromise = Promise.resolve().then(() => page.bringToFront());
    // Invariante 1: se um bringToFront() lento resolver DEPOIS de timeout enquanto outra aba já detém o foco,
    // re-afirma imediatamente o foco do dono atual (__atlasFocusOwner) para nunca roubar a submissão ativa.
    rawPromise.then(() => {
        const cur = __atlasFocusOwner;
        if (cur && cur.page && cur.page !== page && cur.epoch !== ownerEpoch && !cur.page.isClosed?.()) {
            __atlasStats.lateFocusReasserted += 1;
            if (typeof cur.page.bringToFront === "function") {
                Promise.resolve().then(() => cur.page.bringToFront()).catch(() => undefined);
            }
        }
    }, () => undefined);
    return __atlasWithTimeout(rawPromise, timeoutMs, errCode, errMsg);
}
async function __atlasWithViewerFocus(page, fn) {
    let release;
    const mine = new Promise((resolve) => { release = resolve; });
    const prev = __atlasViewerFocusTail;
    __atlasViewerFocusTail = prev.then(() => mine);
    await prev;
    // Invariante 2: exclusão mútua estrita entre foco de download e submitGate.
    const waitDeadline = Date.now() + 90_000;
    while (__atlasSubmitGateHeld > 0 && Date.now() < waitDeadline) {
        __atlasStats.viewerFocusWaitsForGate += 1;
        await __atlasWaitSubmitGateIdle(15_000);
    }
    __atlasViewerFocusDepth += 1;
    const viewerEpoch = ++__atlasFocusOwner.epoch;
    __atlasFocusOwner = { epoch: viewerEpoch, page, kind: "viewer" };
    try {
        if (typeof page?.bringToFront === "function") {
            await __atlasSafeBringToFront(
                page,
                viewerEpoch,
                __atlasFocusTimeoutMs,
                "viewer_focus_timeout",
                "viewer bringToFront timed out after " + __atlasFocusTimeoutMs + "ms"
            ).catch(() => undefined);
        }
        return await fn();
    } finally {
        if (__atlasFocusOwner.epoch === viewerEpoch) {
            __atlasFocusOwner = { epoch: viewerEpoch, page: null, kind: null };
        }
        __atlasViewerFocusDepth = Math.max(0, __atlasViewerFocusDepth - 1);
        release();
        if (__atlasViewerFocusDepth === 0) {
            __atlasNotifyWaiters(__atlasViewerFocusIdleWaiters);
        }
    }
}
function __atlasBuildImageCandidateUrls(rawSrc) {
    if (typeof rawSrc !== "string" || !/^https?:\/\//i.test(rawSrc)) return [];
    const urls = [];
    const seen = new Set();
    const push = (u) => {
        if (u && !seen.has(u)) {
            seen.add(u);
            urls.push(u);
        }
    };
    const hashIdx = rawSrc.indexOf("#");
    const noHash = hashIdx >= 0 ? rawSrc.slice(0, hashIdx) : rawSrc;
    const queryIdx = noHash.indexOf("?");
    const basePart = queryIdx >= 0 ? noHash.slice(0, queryIdx) : noHash;
    const queryPart = queryIdx >= 0 ? noHash.slice(queryIdx) : "";
    if (/=(?:s|w|h)\d+(?:-[a-z0-9]+)*$/i.test(basePart)) {
        push(basePart.replace(/=(?:s|w|h)\d+(?:-[a-z0-9]+)*$/i, "=s0") + queryPart);
    }
    push(rawSrc);
    return urls;
}
function __atlasInspectImageBuffer(buf) {
    if (!Buffer.isBuffer(buf) || buf.length < 20_000) return null;
    if (
        buf.length >= 24 &&
        buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 &&
        buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a
    ) {
        return { ext: ".png", width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
    }
    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
        let offset = 2;
        while (offset + 9 < buf.length) {
            if (buf[offset] !== 0xff) { offset++; continue; }
            while (offset < buf.length && buf[offset] === 0xff) offset++;
            if (offset >= buf.length) break;
            const marker = buf[offset++];
            if (marker === 0xd9 || marker === 0xda) break;
            if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) continue;
            if (offset + 2 > buf.length) break;
            const segLen = buf.readUInt16BE(offset);
            if (segLen < 2 || offset + segLen > buf.length) break;
            const isSof =
                (marker >= 0xc0 && marker <= 0xc3) ||
                (marker >= 0xc5 && marker <= 0xc7) ||
                (marker >= 0xc9 && marker <= 0xcb) ||
                (marker >= 0xcd && marker <= 0xcf);
            if (isSof && segLen >= 7) {
                const height = buf.readUInt16BE(offset + 3);
                const width = buf.readUInt16BE(offset + 5);
                return { ext: ".jpg", width, height };
            }
            offset += segLen;
        }
        return null;
    }
    if (
        buf.length >= 30 &&
        buf.toString("ascii", 0, 4) === "RIFF" &&
        buf.toString("ascii", 8, 12) === "WEBP"
    ) {
        const chunk = buf.toString("ascii", 12, 16);
        if (chunk === "VP8X" && buf.length >= 30) {
            const width = 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16));
            const height = 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16));
            return { ext: ".webp", width, height };
        }
        if (chunk === "VP8 " && buf.length >= 30 && buf[23] === 0x9d && buf[24] === 0x01 && buf[25] === 0x2a) {
            const width = buf.readUInt16LE(26) & 0x3fff;
            const height = buf.readUInt16LE(28) & 0x3fff;
            return { ext: ".webp", width, height };
        }
        if (chunk === "VP8L" && buf.length >= 25 && buf[20] === 0x2f) {
            const b0 = buf[21], b1 = buf[22], b2 = buf[23], b3 = buf[24];
            const width = 1 + (((b1 & 0x3f) << 8) | b0);
            const height = 1 + (((b3 & 0x0f) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6));
            return { ext: ".webp", width, height };
        }
        return null;
    }
    return null;
}
async function __atlasFetchBufferViaContext(page, url) {
    try {
        const reqApi = (typeof page?.context === "function" ? page.context()?.request : null) ?? page?.request;
        if (!reqApi || typeof reqApi.get !== "function") return null;
        let referer = "https://flow.google.com/";
        try {
            const current = typeof page.url === "function" ? page.url() : "";
            if (current && /^https?:\/\//i.test(current)) referer = current;
        } catch { /* fallback referer */ }
        const res = await reqApi.get(url, {
            headers: { Referer: referer },
            timeout: 12_000,
        });
        if (!res || (typeof res.ok === "function" ? !res.ok() : res.status?.() !== 200)) return null;
        const body = await res.body();
        return Buffer.isBuffer(body) ? body : Buffer.from(body);
    } catch {
        return null;
    }
}
async function __atlasFetchBufferInPage(page, url) {
    if (typeof page?.evaluate !== "function") return null;
    try {
        const b64 = await page.evaluate(async (targetUrl) => {
            const ctrl = new AbortController();
            const timer = setTimeout(() => ctrl.abort(), 10_000);
            try {
                const res = await fetch(targetUrl, { credentials: "include", signal: ctrl.signal });
                if (!res.ok) return null;
                const bytes = new Uint8Array(await res.arrayBuffer());
                if (bytes.byteLength < 20_000) return null;
                let bin = "";
                const chunk = 0x4000;
                for (let i = 0; i < bytes.length; i += chunk) {
                    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
                }
                return btoa(bin);
            } finally {
                clearTimeout(timer);
            }
        }, url);
        return typeof b64 === "string" && b64.length > 0 ? Buffer.from(b64, "base64") : null;
    } catch {
        return null;
    }
}
async function __atlasDirectDownloadImage(page, item, outDir, jobId, n) {
    const candidates = __atlasBuildImageCandidateUrls(item?.src);
    if (candidates.length === 0) return null;
    for (const url of candidates) {
        const buf = (await __atlasFetchBufferViaContext(page, url)) ?? (await __atlasFetchBufferInPage(page, url));
        if (!buf) continue;
        const inspected = __atlasInspectImageBuffer(buf);
        if (!inspected) continue;
        if (Math.max(inspected.width, inspected.height) < 900 || Math.min(inspected.width, inspected.height) < 512) {
            continue;
        }
        try {
            __atlasFs.mkdirSync(outDir, { recursive: true });
            const filePath = __atlasPath.join(outDir, String(jobId) + "-" + String(n) + inspected.ext);
            __atlasFs.writeFileSync(filePath, buf);
            if ((__atlasFs.statSync(filePath, { throwIfNoEntry: false })?.size ?? 0) < 20_000) continue;
            __atlasStats.directImageDownloads += 1;
            const mediaId = item.mediaId || (/^[a-f0-9-]{36}$/i.test(String(item.id || "")) ? item.id : undefined);
            return { path: filePath, ...(mediaId ? { mediaId } : {}) };
        } catch {
            continue;
        }
    }
    __atlasStats.viewerFallbackDownloads += 1;
    return null;
}
const __atlasLaneIdleMs = 3 * 60_000;
const __atlasEvalTimeoutMs = Math.max(2_000, Number(process.env.ATLAS_FLOWPILOT_EVAL_TIMEOUT_MS ?? "45000") || 45_000);
const __atlasModelsTimeoutMs = Math.max(3_000, Number(process.env.ATLAS_FLOWPILOT_MODELS_TIMEOUT_MS ?? "60000") || 60_000);
const __atlasControlOpTimeoutMs = Math.max(50, Number(process.env.ATLAS_FLOWPILOT_CONTROL_TIMEOUT_MS ?? "55000") || 55_000);
const __atlasFocusTimeoutMs = Math.max(150, Number(process.env.ATLAS_FLOWPILOT_FOCUS_TIMEOUT_MS ?? "4000") || 4_000);
const __atlasFocusReadyTimeoutMs = Math.max(100, Number(process.env.ATLAS_FLOWPILOT_FOCUS_READY_TIMEOUT_MS ?? "1500") || 1_500);
const __atlasAls = new __AtlasAls();
const __atlasRecentTimings = [];
function __atlasPercentile(sorted, p) {
    if (!sorted.length) return 0;
    const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
    return sorted[idx];
}
function __atlasComputeStagePercentiles() {
    const keys = [
        "gateWaitMs",
        "focusAcquireMs",
        "clearComposerMs",
        "applySettingsMs",
        "referencesAttachMs",
        "referenceUploadMs",
        "fillPromptMs",
        "gridSettleMs",
        "submitMs",
        "preSubmitTotalMs",
        "generationMs",
        "downloadMs",
        "totalMs",
    ];
    const out = {};
    for (const k of keys) {
        const vals = __atlasRecentTimings
            .map((t) => t[k])
            .filter((v) => typeof v === "number" && Number.isFinite(v) && v >= 0)
            .sort((a, b) => a - b);
        if (vals.length === 0) {
            out[k] = { count: 0, avgMs: 0, p50Ms: 0, p95Ms: 0, maxMs: 0 };
        } else {
            const sum = vals.reduce((acc, n) => acc + n, 0);
            out[k] = {
                count: vals.length,
                avgMs: Math.round(sum / vals.length),
                p50Ms: __atlasPercentile(vals, 50),
                p95Ms: __atlasPercentile(vals, 95),
                maxMs: vals[vals.length - 1],
            };
        }
    }
    return out;
}
function __atlasRecordJobTimings(timings) {
    if (!timings || typeof timings !== "object") return;
    __atlasRecentTimings.push({ ...timings, recordedAt: new Date().toISOString() });
    if (__atlasRecentTimings.length > 40) __atlasRecentTimings.shift();
    __atlasStats.stagePercentiles = __atlasComputeStagePercentiles();
    __atlasStats.recentTimings = __atlasRecentTimings.slice(-15);
}
async function __atlasWithTimeout(promise, ms, errCode, errMsg) {
    let timer;
    try {
        return await Promise.race([
            Promise.resolve().then(() => promise),
            new Promise((_, reject) => {
                timer = setTimeout(() => {
                    const err = new Error(errMsg);
                    err.code = errCode;
                    reject(err);
                }, ms);
            }),
        ]);
    } finally {
        clearTimeout(timer);
    }
}
async function __atlasEnsureTabFocusReady(page, driver, ownerEpoch) {
    if (!page) return { ok: false, focusMs: 0, reason: "no_page" };
    if (typeof page.isClosed === "function" && page.isClosed()) {
        const err = new Error("FlowPilot lane tab was closed before acquiring submitGate focus");
        err.code = "lane_tab_closed";
        throw err;
    }
    const t0 = Date.now();
    __atlasStats.focusChecksTotal += 1;
    let bringOk = false;
    let focusError = null;
    if (typeof page.bringToFront === "function") {
        try {
            await __atlasSafeBringToFront(
                page,
                ownerEpoch,
                __atlasFocusTimeoutMs,
                "focus_bring_to_front_timeout",
                "page.bringToFront timed out after " + __atlasFocusTimeoutMs + "ms"
            );
            bringOk = true;
        } catch (err) {
            focusError = err instanceof Error ? err.message : String(err);
        }
    } else {
        bringOk = true;
    }
    const probeReady = async () => {
        if (typeof page.evaluate !== "function") return { visible: true, rafOk: true, mock: true };
        return await __atlasWithTimeout(
            page.evaluate(() => new Promise((resolve) => {
                const vis = typeof document !== "undefined" ? document.visibilityState : "visible";
                const hasPrompt = typeof document !== "undefined"
                    ? Boolean(document.querySelector('flow-prompt-box, div.ProseMirror[contenteditable="true"], [role="textbox"][contenteditable="true"]'))
                    : true;
                if (typeof requestAnimationFrame !== "function") {
                    resolve({ visible: vis === "visible", visibilityState: vis, rafOk: true, hasPrompt });
                    return;
                }
                let settled = false;
                const done = (rafOk) => {
                    if (settled) return;
                    settled = true;
                    resolve({
                        visible: typeof document === "undefined" ? true : document.visibilityState === "visible",
                        visibilityState: typeof document === "undefined" ? "visible" : document.visibilityState,
                        rafOk,
                        hasPrompt,
                    });
                };
                const fallback = setTimeout(() => done(false), 600);
                requestAnimationFrame(() => {
                    clearTimeout(fallback);
                    done(true);
                });
            })),
            __atlasFocusReadyTimeoutMs,
            "focus_ready_timeout",
            "Tab readiness probe timed out after " + __atlasFocusReadyTimeoutMs + "ms"
        );
    };
    let readyState = null;
    try {
        readyState = await probeReady();
    } catch (err) {
        focusError = focusError || (err instanceof Error ? err.message : String(err));
    }
    // Se a janela oculta do Chrome foi minimizada externamente, restaura off-screen (-32000,-32000) sem tocar no navegador do usuário.
    if (readyState && readyState.visible === false && typeof driver?.session?.applyWindowVisibility === "function") {
        try {
            await __atlasWithTimeout(
                driver.session.applyWindowVisibility(page),
                2_000,
                "window_visibility_timeout",
                "applyWindowVisibility timed out"
            );
            if (typeof page.bringToFront === "function") {
                await __atlasSafeBringToFront(
                    page,
                    ownerEpoch,
                    __atlasFocusTimeoutMs,
                    "focus_bring_to_front_retry_timeout",
                    "page.bringToFront retry timed out"
                );
                bringOk = true;
            }
            readyState = await probeReady().catch(() => readyState);
        } catch {
            /* segue em modo degradado sem deadlock */
        }
    }
    const focusMs = Math.max(0, Date.now() - t0);
    __atlasStats.focusAcquireMsTotal += focusMs;
    const ok = Boolean(bringOk && (!readyState || (readyState.visible !== false && readyState.rafOk !== false)));
    if (!ok) {
        __atlasStats.focusFailures += 1;
    }
    return {
        ok,
        focusMs,
        visibilityState: readyState?.visibilityState ?? null,
        rafOk: readyState?.rafOk ?? null,
        hasPrompt: readyState?.hasPrompt ?? null,
        error: focusError,
    };
}
const __atlasStats = {
    maxConcurrency: __atlasMax,
    requested: Number.isFinite(__atlasRequested) ? __atlasRequested : null,
    gatePatched: __atlasGatePatched,
    imagesFirstQueuePriority: true,
    videoProjectLaneIsolation: true,
    exclusiveMaxBypass: 2,
    activeImageGenerations: 0,
    peakImageGenerations: 0,
    activeLanes: 0,
    peakLanes: 0,
    openTabs: 0,
    jobsRun: 0,
    completedJobs: 0,
    failedJobs: 0,
    projectNavigationsSkipped: 0,
    submitGateWaitMsTotal: 0,
    submitGateHeldMsTotal: 0,
    focusChecksTotal: 0,
    focusFailures: 0,
    lateFocusReasserted: 0,
    viewerFocusWaitsForGate: 0,
    focusAcquireMsTotal: 0,
    clearComposerMsTotal: 0,
    applySettingsMsTotal: 0,
    referencesAttachMsTotal: 0,
    referenceUploadMsTotal: 0,
    fillPromptMsTotal: 0,
    gridSettleMsTotal: 0,
    submitMsTotal: 0,
    referencesReusedTotal: 0,
    referencesUploadedTotal: 0,
    gridSettlesSkipped: 0,
    clickPrimaryOk: 0,
    clickForceFallback: 0,
    clickDomFallback: 0,
    clickFailures: 0,
    directImageDownloads: 0,
    viewerFallbackDownloads: 0,
    reapedStagnantJobs: 0,
    activeJobs: [],
    queuedCount: 0,
    oldestQueuedAgeMs: null,
    stagePercentiles: __atlasComputeStagePercentiles(),
    recentTimings: [],
};
globalThis.__atlasFlowPilotConcurrency = __atlasStats;
globalThis.__atlasFlowPilotClickStats = {
    primaryOk() { __atlasStats.clickPrimaryOk += 1; },
    forceFallback() { __atlasStats.clickForceFallback += 1; },
    domFallback() { __atlasStats.clickDomFallback += 1; },
    failure() { __atlasStats.clickFailures += 1; },
};
globalThis.__atlasFlowPilotStage = {
    beginRefs(expectedCount, projectId) {
        const ctx = __atlasAls.getStore();
        if (!ctx) return;
        ctx.refStats = {
            projectId: projectId ? String(projectId) : null,
            expectedCount: Math.max(0, Number(expectedCount) || 0),
            reusedCount: 0,
            uploadedCount: 0,
            uploadMs: 0,
            perRef: [],
        };
        if (ctx.timings) {
            ctx.timings.referencesTotalCount = ctx.refStats.expectedCount;
            ctx.timings.referencesReusedCount = 0;
            ctx.timings.referencesUploadedCount = 0;
            ctx.timings.referenceUploadMs = 0;
        }
    },
    recordRef(entry) {
        const ctx = __atlasAls.getStore();
        if (!ctx) return;
        if (!ctx.refStats) {
            ctx.refStats = { projectId: null, expectedCount: 0, reusedCount: 0, uploadedCount: 0, uploadMs: 0, perRef: [] };
        }
        const uploaded = Boolean(entry?.uploaded);
        const reused = !uploaded;
        const uploadMs = Math.max(0, Number(entry?.uploadMs) || 0);
        if (uploaded) {
            ctx.refStats.uploadedCount += 1;
            ctx.refStats.uploadMs += uploadMs;
            __atlasStats.referencesUploadedTotal += 1;
            __atlasStats.referenceUploadMsTotal += uploadMs;
        } else {
            ctx.refStats.reusedCount += 1;
            __atlasStats.referencesReusedTotal += 1;
        }
        ctx.refStats.perRef.push({
            file: String(entry?.file ?? ""),
            reused,
            uploaded,
            totalMs: Math.max(0, Number(entry?.totalMs) || 0),
            uploadMs,
            attachedConfirmed: Boolean(entry?.attachedConfirmed),
        });
        if (ctx.timings) {
            ctx.timings.referencesReusedCount = ctx.refStats.reusedCount;
            ctx.timings.referencesUploadedCount = ctx.refStats.uploadedCount;
            ctx.timings.referenceUploadMs = ctx.refStats.uploadMs;
            ctx.timings.referencesTotalCount = Math.max(ctx.refStats.expectedCount, ctx.refStats.reusedCount + ctx.refStats.uploadedCount);
        }
    },
    getRefStats() {
        return __atlasAls.getStore()?.refStats ?? null;
    },
    noteGridSettleSkipped() {
        __atlasStats.gridSettlesSkipped += 1;
        const ctx = __atlasAls.getStore();
        if (ctx?.timings) ctx.timings.gridSettleMs = 0;
    },
    noteSubmitConfirmed(confirmed) {
        const ctx = __atlasAls.getStore();
        if (ctx?.timings) ctx.timings.submitConfirmed = Boolean(confirmed);
    },
    endStage(stageKey, ms) {
        const val = Math.max(0, Math.round(Number(ms) || 0));
        const ctx = __atlasAls.getStore();
        if (ctx?.timings) ctx.timings[stageKey] = val;
        const totalKey = stageKey + "Total";
        if (totalKey in __atlasStats && typeof __atlasStats[totalKey] === "number") {
            __atlasStats[totalKey] += val;
        }
    },
    getTimings() {
        const ctx = __atlasAls.getStore();
        return ctx?.timings ? { ...ctx.timings } : null;
    },
    finalizeJob(ok, downloadMs) {
        const ctx = __atlasAls.getStore();
        if (ok) __atlasStats.completedJobs += 1;
        else __atlasStats.failedJobs += 1;
        if (ctx?.timings) {
            if (typeof downloadMs === "number" && Number.isFinite(downloadMs) && downloadMs >= 0) {
                ctx.timings.downloadMs = Math.round(downloadMs);
            }
            if (typeof ctx.startedAtMs === "number") {
                ctx.timings.totalMs = Math.max(0, Date.now() - ctx.startedAtMs);
            }
            __atlasRecordJobTimings(ctx.timings);
        }
    },
};
globalThis.__atlasFlowPilotLaneKey = (request) => {
    if (!request) return "default";
    if (request.type === "download") return "dl:" + String(request.mediaId || (Date.now() + "-" + Math.random().toString(36).slice(2)));
    if (request.newProject !== undefined && request.newProject !== false) return "new";
    if (request.project) return "p:" + String(request.project);
    if (request.type === "video") return "video";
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
    async acquire(explicitPage) {
        const ctx = __atlasAls.getStore();
        if (!ctx || __atlasMax <= 1 || ctx.gateRelease) return;
        const t0 = Date.now();
        let release;
        const mine = new Promise((resolve) => { release = resolve; });
        const prev = __atlasGateTail;
        __atlasGateTail = prev.then(() => mine);
        await prev;
        const viewerWaitDeadline = Date.now() + 90_000;
        while (__atlasViewerFocusDepth > 0 && Date.now() < viewerWaitDeadline) {
            await __atlasWaitViewerFocusIdle(15_000);
        }
        __atlasSubmitGateHeld += 1;
        const gateEpoch = ++__atlasFocusOwner.epoch;
        const gateWaitMs = Math.max(0, Date.now() - t0);
        __atlasStats.submitGateWaitMsTotal += gateWaitMs;
        const heldAt = Date.now();
        let released = false;
        const doRelease = () => {
            if (released) return;
            released = true;
            if (__atlasFocusOwner.epoch === gateEpoch) {
                __atlasFocusOwner = { epoch: gateEpoch, page: null, kind: null };
            }
            __atlasSubmitGateHeld = Math.max(0, __atlasSubmitGateHeld - 1);
            __atlasStats.submitGateHeldMsTotal += Math.max(0, Date.now() - heldAt);
            release();
            if (__atlasSubmitGateHeld === 0) {
                __atlasNotifyWaiters(__atlasSubmitGateIdleWaiters);
            }
        };
        ctx.gateRelease = doRelease;
        ctx.gateEpoch = gateEpoch;
        ctx.lateFocusSeen = __atlasStats.lateFocusReasserted;
        if (ctx.timings) ctx.timings.gateWaitMs = gateWaitMs;
        const targetPage = explicitPage ?? ctx.page;
        if (targetPage) {
            __atlasFocusOwner = { epoch: gateEpoch, page: targetPage, kind: "submit" };
            try {
                const focusRes = await __atlasEnsureTabFocusReady(targetPage, ctx.driver, gateEpoch);
                if (ctx.timings) {
                    ctx.timings.focusAcquireMs = focusRes.focusMs;
                    ctx.timings.focusReady = focusRes.ok;
                }
            } catch (focusErr) {
                ctx.gateRelease = null;
                doRelease();
                throw focusErr;
            }
        }
    },
    release() {
        const ctx = __atlasAls.getStore();
        if (!ctx || !ctx.gateRelease) return;
        const r = ctx.gateRelease;
        ctx.gateRelease = null;
        r();
    },
};
globalThis.__atlasFlowPilotFocusGuard = {
    async ensureOwner(page) {
        if (!page || typeof page.bringToFront !== "function" || page.isClosed?.()) {
            return { ok: true, reasserted: false };
        }
        const ctx = __atlasAls.getStore();
        const epoch = ctx?.gateEpoch ?? __atlasFocusOwner.epoch;
        let needReassert = Boolean(ctx && ctx.lateFocusSeen !== __atlasStats.lateFocusReasserted);
        if (!needReassert && typeof page.evaluate === "function") {
            const vis = await __atlasWithTimeout(
                page.evaluate(() => (typeof document === "undefined" ? "visible" : document.visibilityState)),
                500,
                "focus_check_timeout",
                "visibilityState check timed out"
            ).catch(() => "visible");
            if (vis !== "visible") needReassert = true;
        }
        if (needReassert) {
            if (ctx) ctx.lateFocusSeen = __atlasStats.lateFocusReasserted;
            __atlasFocusOwner = { epoch, page, kind: "submit" };
            await __atlasSafeBringToFront(
                page,
                epoch,
                Math.min(__atlasFocusTimeoutMs, 2_000),
                "focus_reassert_timeout",
                "submit focus reassert timed out"
            ).catch(() => undefined);
            return { ok: true, reasserted: true };
        }
        return { ok: true, reasserted: false };
    },
    async bringToFrontForViewer(page) {
        if (!page || typeof page.bringToFront !== "function" || page.isClosed?.()) return;
        const waitDeadline = Date.now() + 90_000;
        while (__atlasSubmitGateHeld > 0 && Date.now() < waitDeadline) {
            __atlasStats.viewerFocusWaitsForGate += 1;
            await __atlasWaitSubmitGateIdle(15_000);
        }
        const epoch = __atlasFocusOwner.page === page ? __atlasFocusOwner.epoch : ++__atlasFocusOwner.epoch;
        __atlasFocusOwner = { epoch, page, kind: "viewer" };
        await __atlasSafeBringToFront(
            page,
            epoch,
            __atlasFocusTimeoutMs,
            "viewer_focus_timeout",
            "viewer bringToFront timed out"
        ).catch(() => undefined);
    },
    isSubmitGateHeld() {
        return __atlasSubmitGateHeld > 0;
    },
    isViewerFocusHeld() {
        return __atlasViewerFocusDepth > 0;
    },
    withViewerFocus(page, fn) {
        return __atlasWithViewerFocus(page, fn);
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
    // Playwright page.setDefaultTimeout não se aplica a page.evaluate(); sem este guarda,
    // uma aba congelada no Chromium trava waitForResults() e toda a fila global indefinidamente.
    if (typeof page.evaluate === "function") {
        const origEvaluate = page.evaluate.bind(page);
        page.evaluate = (...args) => {
            let timer;
            const timeoutPromise = new Promise((_, reject) => {
                timer = setTimeout(() => {
                    const err = new Error("FlowPilot CDP page.evaluate timed out after " + __atlasEvalTimeoutMs + "ms");
                    err.code = "cdp_evaluate_timeout";
                    reject(err);
                }, __atlasEvalTimeoutMs);
                timer.unref?.();
            });
            return Promise.race([
                Promise.resolve().then(() => origEvaluate(...args)),
                timeoutPromise,
            ]).finally(() => clearTimeout(timer));
        };
    }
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
            if (lanePages.size === 0) return __atlasPrepare(await original());
            // Controle (selftest, saldo, modelos, projetos): nunca uma aba de geração.
            const context = browser.contexts()[0] ?? (await browser.newContext());
            const free = context.pages().filter((p) => !lanePages.has(p) && !p.isClosed());
            let page = free.find((p) => p.url().includes("flow.google.com") || p.url().includes("labs.google")) ?? free[0];
            if (!page) {
                await __atlasWaitViewerFocusIdle();
                page = await context.newPage();
            }
            return __atlasPrepare(page);
        }
        if (ctx.downloadPage) {
            ctx.page = ctx.downloadPage;
            return ctx.downloadPage;
        }
        const lane = __atlasLaneMap(driver).get(ctx.key);
        if (lane && lane.page && !lane.page.isClosed()) {
            ctx.page = lane.page;
            return lane.page;
        }
        const context = browser.contexts()[0] ?? (await browser.newContext());
        await __atlasWaitViewerFocusIdle();
        const page = __atlasPrepare(await context.newPage());
        lanePages.add(page);
        __atlasStats.openTabs = lanePages.size;
        page.on("close", () => { lanePages.delete(page); __atlasStats.openTabs = lanePages.size; });
        ctx.page = page;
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
        const ctx = {
            key,
            driver,
            page: lane.page && !lane.page.isClosed?.() ? lane.page : null,
            startedAtMs: Date.now(),
            timings: {
                gateWaitMs: 0,
                focusAcquireMs: 0,
                focusReady: true,
                clearComposerMs: 0,
                applySettingsMs: 0,
                referencesAttachMs: 0,
                referenceUploadMs: 0,
                referencesTotalCount: 0,
                referencesReusedCount: 0,
                referencesUploadedCount: 0,
                fillPromptMs: 0,
                gridSettleMs: 0,
                submitMs: 0,
                preSubmitTotalMs: 0,
            },
            refStats: null,
            gateRelease: null,
            downloadPage: null,
            detachDownload() {
                if (!lane.page || ctx.downloadPage) return;
                ctx.downloadPage = lane.page;
                lane.page = null;
                releaseTurn();
            },
        };
        let __atlasJobOk = false;
        try {
            const out = await __atlasAls.run(ctx, fn);
            __atlasJobOk = true;
            return out;
        }
        finally {
            if (ctx.gateRelease) { const r = ctx.gateRelease; ctx.gateRelease = null; r(); }
            if (ctx.generating) __atlasStats.activeImageGenerations--;
            if (typeof ctx.downloadStartedAtMs === "number") {
                const dlMs = Math.max(0, Date.now() - ctx.downloadStartedAtMs);
                __atlasAls.run(ctx, () => globalThis.__atlasFlowPilotStage?.finalizeJob?.(__atlasJobOk, dlMs));
            } else {
                __atlasAls.run(ctx, () => globalThis.__atlasFlowPilotStage?.finalizeJob?.(__atlasJobOk, undefined));
            }
            ctx.releaseDownload?.();
            if (ctx.downloadPage) {
                if (!key.startsWith("dl:") && !lane.page && lane.active === 1) lane.page = ctx.downloadPage;
                else await ctx.downloadPage.close().catch(() => undefined);
            }
            releaseTurn();
            lane.active -= 1;
            lane.lastUsedAt = Date.now();
            __atlasRefreshActive(lanes);
            if (key.startsWith("dl:")) {
                lanes.delete(key);
                if (lane.page && !lane.page.isClosed()) await lane.page.close().catch(() => undefined);
            } else if (lane.active === 0) lane.timer = setTimeout(() => {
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
    const __atlasOrigOnPage = RealFlowDriver.prototype.onPage;
    if (typeof __atlasOrigOnPage === "function") {
        RealFlowDriver.prototype.onPage = function (fn) {
            return __atlasOrigOnPage.call(this, () => {
                let timer;
                return Promise.race([
                    Promise.resolve().then(fn),
                    new Promise((_, reject) => {
                        timer = setTimeout(() => {
                            const err = new Error("FlowPilot control operation timed out after " + __atlasControlOpTimeoutMs + "ms");
                            err.code = "control_op_timeout";
                            reject(err);
                        }, __atlasControlOpTimeoutMs);
                    }),
                ]).finally(() => clearTimeout(timer));
            });
        };
    }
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
        // Só consulta /models em uma raia realmente OCIOSA (active === 0); nunca enfileira atrás de uma raia
        // gerando ou travada (evita tempestade de timeouts de 60s em /models). Se houver cache prévio, devolve-o sem bloquear.
        const idleLane = [...this.__atlasLanes.values()]
            .filter((l) => l.page && !l.page.isClosed() && l.active === 0)
            .sort((a, b) => b.lastUsedAt - a.lastUsedAt)[0];
        if (!idleLane) {
            if (this.models) return this.models.list;
            throw this.busy();
        }
        return __atlasInLane(this, idleLane.key, async () => {
            const page = await this.session.page();
            let timer;
            const list = await Promise.race([
                discoverModels(page),
                new Promise((_, reject) => {
                    timer = setTimeout(() => {
                        const err = new Error("FlowPilot discoverModels timed out after " + __atlasModelsTimeoutMs + "ms");
                        err.code = "models_discovery_timeout";
                        reject(err);
                    }, __atlasModelsTimeoutMs);
                    timer.unref?.();
                }),
            ]).finally(() => clearTimeout(timer));
            this.models = { at: Date.now(), list };
            return list;
        });
    };
    RealFlowDriver.prototype.__atlasEvictLane = async function (laneKey) {
        const lanes = this.__atlasLanes;
        if (!lanes) return false;
        const lane = lanes.get(laneKey);
        if (!lane) return false;
        if (lane.timer) { clearTimeout(lane.timer); lane.timer = null; }
        lanes.delete(laneKey);
        const page = lane.page;
        lane.page = null;
        lane.active = 0;
        __atlasRefreshActive(lanes);
        if (page && !page.isClosed?.()) {
            await page.close?.().catch(() => undefined);
        }
        return true;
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
// ==== Atlas: agendador por projeto + watchdog anti-estagnação + raia de download não bloqueante (queue.laneScheduler) ====
const __atlasQRequested = Math.floor(Number(process.env.${FLOWPILOT_MAX_CONCURRENCY_ENV} ?? "1"));
const __atlasQMax = Number.isFinite(__atlasQRequested) ? Math.max(1, Math.min(${FLOWPILOT_MAX_CONCURRENCY_CAP}, __atlasQRequested)) : 1;
const __atlasExclusiveLane = (lane) => lane === "default" || lane === "new" || lane === "video";
const __atlasDownloadLane = (lane) => typeof lane === "string" && lane.startsWith("dl:");
const __atlasImageHardTimeoutMs = Math.max(1_000, Number(process.env.ATLAS_FLOWPILOT_IMAGE_JOB_HARD_TIMEOUT_MS ?? String(18 * 60_000)) || (18 * 60_000));
const __atlasVideoHardTimeoutMs = Math.max(1_000, Number(process.env.ATLAS_FLOWPILOT_VIDEO_JOB_HARD_TIMEOUT_MS ?? String(50 * 60_000)) || (50 * 60_000));
const __atlasDownloadHardTimeoutMs = Math.max(1_000, Number(process.env.ATLAS_FLOWPILOT_DOWNLOAD_JOB_HARD_TIMEOUT_MS ?? String(5 * 60_000)) || (5 * 60_000));
const __atlasWatchdogSweepMs = Math.max(50, Number(process.env.ATLAS_FLOWPILOT_WATCHDOG_MS ?? "15000") || 15_000);
const __atlasExclusiveMaxBypass = Math.max(0, Number(process.env.ATLAS_FLOWPILOT_EXCLUSIVE_MAX_BYPASS ?? "3") || 3);
const __atlasMaxConcurrentVideos = Math.max(1, Math.min(__atlasQMax, Number(process.env.ATLAS_FLOWPILOT_MAX_CONCURRENT_VIDEOS ?? "1") || 1));
function __atlasHardTimeoutFor(req) {
    if (!req) return __atlasImageHardTimeoutMs;
    if (req.type === "download") return __atlasDownloadHardTimeoutMs;
    if (req.type === "video") return __atlasVideoHardTimeoutMs;
    return __atlasImageHardTimeoutMs;
}
if (__atlasQMax > 1) {
    const change = JobQueue.prototype.change;
    JobQueue.prototype.change = function (id, patch) {
        const job = change.call(this, id, patch);
        if (this.__atlasActiveMeta?.has(id)) {
            const meta = this.__atlasActiveMeta.get(id);
            meta.lastActivityAtMs = Date.now();
            if (patch.status) meta.stage = patch.status;
            if (patch.projectId) meta.projectId = patch.projectId;
        }
        if (patch.status === "downloading" && patch.note?.startsWith("atlas-image:")) {
            this.__atlasActive?.delete(id);
            this.__atlasActiveMeta?.delete(id);
            this.__atlasSyncHealthStats?.();
            this.schedule();
        }
        return job;
    };
    const origStop = JobQueue.prototype.stop;
    if (typeof origStop === "function") {
        JobQueue.prototype.stop = function (...args) {
            if (this.__atlasWatchdogTimer) {
                clearInterval(this.__atlasWatchdogTimer);
                this.__atlasWatchdogTimer = null;
            }
            return origStop.apply(this, args);
        };
    }
    JobQueue.prototype.__atlasSyncHealthStats = function () {
        const stats = globalThis.__atlasFlowPilotConcurrency;
        if (!stats || typeof stats !== "object") return;
        const now = Date.now();
        const activeMeta = this.__atlasActiveMeta ? [...this.__atlasActiveMeta.values()] : [];
        stats.activeJobs = activeMeta.map((m) => {
            const lastAct = m.lastActivityAtMs || m.startedAtMs;
            const inactivityMs = Math.max(0, now - lastAct);
            return {
                id: m.id,
                lane: m.lane,
                type: m.type,
                projectId: m.projectId ?? null,
                startedAt: new Date(m.startedAtMs).toISOString(),
                lastActivityAt: new Date(lastAct).toISOString(),
                elapsedMs: Math.max(0, now - m.startedAtMs),
                inactivityMs,
                stage: m.stage,
                stagnant: inactivityMs > m.hardTimeoutMs,
            };
        });
        const queuedList = this.store.list().filter((j) => j.status === "queued");
        stats.queuedCount = queuedList.length;
        const oldestMs = queuedList.reduce((acc, j) => {
            const t = Date.parse(j.createdAt || "");
            return Number.isFinite(t) ? Math.min(acc, t) : acc;
        }, Infinity);
        stats.oldestQueuedAgeMs = Number.isFinite(oldestMs) ? Math.max(0, now - oldestMs) : null;
    };
    JobQueue.prototype.__atlasReapStagnantJobs = function () {
        if (!this.__atlasActiveMeta || this.__atlasActiveMeta.size === 0) return 0;
        const now = Date.now();
        let reaped = 0;
        for (const [id, meta] of [...this.__atlasActiveMeta.entries()]) {
            // EXT-FLOW-TIMEOUT-01: mede estagnação por INATIVIDADE real (desde o último sinal de progresso do Flow),
            // nunca derrubando geração válida que segue processando/na fila com heartbeat ativo.
            const inactivityMs = Math.max(0, now - (meta.lastActivityAtMs || meta.startedAtMs));
            if (inactivityMs <= meta.hardTimeoutMs) continue;
            const elapsedMs = Math.max(0, now - meta.startedAtMs);
            reaped += 1;
            this.__atlasActive?.delete(id);
            this.__atlasActiveDownloads?.delete(id);
            if (meta.promise) this.__atlasRunning?.delete(meta.promise);
            this.__atlasActiveMeta.delete(id);
            if (globalThis.__atlasFlowPilotConcurrency) {
                globalThis.__atlasFlowPilotConcurrency.reapedStagnantJobs =
                    (globalThis.__atlasFlowPilotConcurrency.reapedStagnantJobs || 0) + 1;
            }
            try {
                const current = this.store.get(id);
                if (current && (current.status === "running" || current.status === "downloading")) {
                    change.call(this, id, {
                        status: "failed",
                        finishedAt: new Date(now).toISOString(),
                        error: {
                            code: "lane_stagnant_timeout",
                            message: "Job excedeu limite rígido de execução na raia (" + Math.round(elapsedMs / 1000) + "s) e foi encerrado automaticamente pelo watchdog para desbloquear a fila global.",
                        },
                    });
                }
            } catch { /* ignore store error */ }
            void this.driver?.__atlasEvictLane?.(meta.lane).catch?.(() => undefined);
        }
        if (reaped > 0) {
            this.busy = (this.__atlasActive?.size ?? 0) > 0 || (this.__atlasActiveDownloads?.size ?? 0) > 0;
            this.processing = (this.__atlasRunning?.size ?? 0) > 0
                ? Promise.allSettled([...this.__atlasRunning]).then(() => undefined)
                : undefined;
            this.__atlasSyncHealthStats();
        }
        return reaped;
    };
    JobQueue.prototype.__atlasEnsureWatchdog = function () {
        if (this.__atlasWatchdogTimer || this.stopped) return;
        this.__atlasWatchdogTimer = setInterval(() => {
            if (this.stopped) {
                clearInterval(this.__atlasWatchdogTimer);
                this.__atlasWatchdogTimer = null;
                return;
            }
            const reaped = this.__atlasReapStagnantJobs();
            this.__atlasSyncHealthStats();
            if (reaped > 0) this.schedule();
        }, __atlasWatchdogSweepMs);
        this.__atlasWatchdogTimer.unref?.();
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
            this.__atlasActiveMeta = new Map();
            this.__atlasActiveDownloads = new Set();
            this.__atlasRunning = new Set();
            this.__atlasExclusiveWaiters = new Map();
        }
        this.__atlasEnsureWatchdog();
        globalThis.__atlasTouchActiveFlowJob = (targetJobId) => {
            if (!this.__atlasActiveMeta) return;
            const touchNow = Date.now();
            if (targetJobId && this.__atlasActiveMeta.has(targetJobId)) {
                this.__atlasActiveMeta.get(targetJobId).lastActivityAtMs = touchNow;
                return;
            }
            for (const meta of this.__atlasActiveMeta.values()) {
                meta.lastActivityAtMs = touchNow;
            }
        };
        this.__atlasReapStagnantJobs();
        while (this.tasks.length > 0) {
            const task = this.tasks.shift();
            void task();
        }
        // O driver pode ter recusado a concorrência (trecho não encontrado): respeita o máximo EFETIVO dele.
        const max = Math.min(__atlasQMax, globalThis.__atlasFlowPilotConcurrency?.maxConcurrency ?? 1);
        const laneOf = globalThis.__atlasFlowPilotLaneKey ?? (() => "default");
        const queued = this.store.list().reverse().filter((j) => j.status === "queued");
        const queuedIds = new Set(queued.map((j) => j.id));
        for (const wid of [...this.__atlasExclusiveWaiters.keys()]) {
            if (!queuedIds.has(wid)) this.__atlasExclusiveWaiters.delete(wid);
        }
        // Passo 1: jobs de download/recuperação (type "download") rodam em pool próprio (até 2 simultâneos)
        // sem nunca ficar presos atrás de gerações de imagem ou vídeos exclusivos de 30 min.
        for (const next of queued) {
            if (this.stopped || this.__atlasActiveDownloads.size >= 2) break;
            const lane = laneOf(next.request);
            if (!__atlasDownloadLane(lane) || this.__atlasActiveDownloads.has(next.id)) continue;
            this.__atlasActiveDownloads.add(next.id);
            const dlMeta = {
                id: next.id,
                lane,
                type: next.request?.type ?? "download",
                projectId: next.request?.project ?? null,
                startedAtMs: Date.now(),
                lastActivityAtMs: Date.now(),
                hardTimeoutMs: __atlasHardTimeoutFor(next.request),
                stage: "running",
                promise: null,
            };
            this.__atlasActiveMeta.set(next.id, dlMeta);
            this.busy = true;
            const p = this.runJob(next).finally(() => {
                this.__atlasActiveDownloads.delete(next.id);
                this.__atlasActiveMeta.delete(next.id);
                this.__atlasRunning.delete(p);
                this.busy = this.__atlasRunning.size > 0;
                this.processing = this.__atlasRunning.size > 0 ? Promise.allSettled([...this.__atlasRunning]).then(() => undefined) : undefined;
                this.__atlasSyncHealthStats();
                this.schedule();
            });
            dlMeta.promise = p;
            this.__atlasRunning.add(p);
        }
        // Passo 2: gerações em raias por projeto SEM deadlock FIFO de cabeça de fila para jobs exclusivos.
        // Vídeos com projeto vinculado rodam na própria raia ("p:<projectId>") limitados a __atlasMaxConcurrentVideos (1),
        // permitindo que imagens de OUTROS projetos fluam em paralelo sem nunca travar atrás de um vídeo longo.
        // Projetos não-exclusivos (imagens) em raias livres têm prioridade justa sobre vídeos/jobs exclusivos,
        // com limite de passagens (__atlasExclusiveMaxBypass) garantindo zero inanição.
        const busy = new Set(this.__atlasActive.values());
        const exclusiveRunning = [...busy].some(__atlasExclusiveLane);
        let activeVideos = [...this.__atlasActiveMeta.values()].filter((m) => m.type === "video").length;
        let exclusiveDrainBlocking = false;
        const hasEligibleNonExclusiveImage = queued.some((cand) => {
            const candLane = laneOf(cand.request);
            return cand.request?.type !== "video" && !__atlasDownloadLane(candLane) && !__atlasExclusiveLane(candLane) && !busy.has(candLane);
        });
        const deferredProjectVideos = [];
        const startGenJob = (next, lane) => {
            const isVideo = next.request?.type === "video" || lane === "video";
            busy.add(lane);
            this.__atlasActive.set(next.id, lane);
            if (isVideo) activeVideos += 1;
            const jobMeta = {
                id: next.id,
                lane,
                type: next.request?.type ?? (lane === "video" ? "video" : "image"),
                projectId: next.request?.project ?? null,
                startedAtMs: Date.now(),
                lastActivityAtMs: Date.now(),
                hardTimeoutMs: __atlasHardTimeoutFor(next.request),
                stage: "running",
                promise: null,
            };
            this.__atlasActiveMeta.set(next.id, jobMeta);
            this.busy = true;
            const p = this.runJob(next).finally(() => {
                this.__atlasActive.delete(next.id);
                this.__atlasActiveMeta.delete(next.id);
                this.__atlasRunning.delete(p);
                this.busy = this.__atlasRunning.size > 0;
                this.processing = this.__atlasRunning.size > 0 ? Promise.allSettled([...this.__atlasRunning]).then(() => undefined) : undefined;
                this.__atlasSyncHealthStats();
                this.schedule();
            });
            jobMeta.promise = p;
            this.__atlasRunning.add(p);
        };
        for (const next of queued) {
            if (this.stopped || exclusiveRunning || this.__atlasActive.size >= max) break;
            const lane = laneOf(next.request);
            if (__atlasDownloadLane(lane)) continue;
            if (busy.has(lane)) continue;
            const isVideoJob = next.request?.type === "video" || lane === "video";
            if (isVideoJob && activeVideos >= __atlasMaxConcurrentVideos) continue;
            if (__atlasExclusiveLane(lane)) {
                const shouldDeferForImages =
                    this.__atlasActive.size > 0 ||
                    (isVideoJob && hasEligibleNonExclusiveImage);
                if (shouldDeferForImages) {
                    const waiter = this.__atlasExclusiveWaiters.get(next.id) ?? { firstDeferredAtMs: Date.now(), bypassCount: 0 };
                    this.__atlasExclusiveWaiters.set(next.id, waiter);
                    if (waiter.bypassCount >= __atlasExclusiveMaxBypass) {
                        if (this.__atlasActive.size > 0) {
                            exclusiveDrainBlocking = true;
                            break;
                        }
                        this.__atlasExclusiveWaiters.delete(next.id);
                    } else {
                        continue;
                    }
                } else {
                    this.__atlasExclusiveWaiters.delete(next.id);
                }
            } else if (exclusiveDrainBlocking) {
                continue;
            } else if (isVideoJob) {
                if (hasEligibleNonExclusiveImage) {
                    const waiter = this.__atlasExclusiveWaiters.get(next.id) ?? { firstDeferredAtMs: Date.now(), bypassCount: 0 };
                    this.__atlasExclusiveWaiters.set(next.id, waiter);
                    if (waiter.bypassCount < __atlasExclusiveMaxBypass) {
                        deferredProjectVideos.push({ next, lane });
                        continue;
                    }
                    this.__atlasExclusiveWaiters.delete(next.id);
                } else {
                    this.__atlasExclusiveWaiters.delete(next.id);
                }
            } else if (this.__atlasExclusiveWaiters.size > 0) {
                for (const waiter of this.__atlasExclusiveWaiters.values()) {
                    waiter.bypassCount += 1;
                }
            }
            startGenJob(next, lane);
            if (__atlasExclusiveLane(lane)) break;
        }
        if (!this.stopped && !exclusiveRunning && !exclusiveDrainBlocking && this.__atlasActive.size < max && activeVideos < __atlasMaxConcurrentVideos) {
            for (const item of deferredProjectVideos) {
                if (this.stopped || this.__atlasActive.size >= max || activeVideos >= __atlasMaxConcurrentVideos) break;
                if (busy.has(item.lane)) continue;
                this.__atlasExclusiveWaiters.delete(item.next.id);
                startGenJob(item.next, item.lane);
            }
        }
        this.processing = this.__atlasRunning.size > 0 ? Promise.allSettled([...this.__atlasRunning]).then(() => undefined) : undefined;
        this.__atlasSyncHealthStats();
    };
}
`

export type ConcurrencyPatchResult = { source: string; matched: boolean; detail: string }

/** Aplica-se ao texto de `dist/flow/real-driver.js` DEPOIS das demais regras de compatibilidade. */
export function applyRealDriverConcurrencyPatch(source: string): ConcurrencyPatchResult {
  if (source.includes('__atlasFlowPilotSubmitGate')) return { source, matched: true, detail: 'já aplicado' }
  const hasClear = source.split(GATE_CLEAR_SNIPPET).length === 2
  const hasAcquire = source.split(GATE_ACQUIRE_SNIPPET).length === 2
  const hasCheckSpend = source.split(CHECK_SPEND_SNIPPET).length === 2
  const hasRelease = source.split(GATE_RELEASE_SNIPPET).length === 2
  const hasClass =
    source.includes('export class RealFlowDriver {') &&
    source.includes('PROJECT_PATH_RE') &&
    source.includes('MODEL_CACHE_MS') &&
    source.includes('discoverModels')
  const progress = '            onProgress?.("downloading");'
  const hasProgress = source.split(progress).length === 2
  const hasDownloadCall = source.split(DOWNLOAD_RESULT_CALL_SNIPPET).length === 2
  const gatePatched = hasAcquire && hasRelease && hasClass && hasProgress
  let next = source
  if (gatePatched) {
    next = next.replace(
      progress,
      () => `            const __atlasGenDoneIso = new Date().toISOString();
            const __atlasGenMs = __atlasSubmittedAt ? Math.max(0, Date.parse(__atlasGenDoneIso) - Date.parse(__atlasSubmittedAt)) : undefined;
            if (typeof __atlasGenMs === "number") globalThis.__atlasFlowPilotStage?.endStage?.("generationMs", __atlasGenMs);
            const __atlasCtxDl = __atlasAls.getStore();
            if (__atlasCtxDl) __atlasCtxDl.downloadStartedAtMs = Date.now();
            const __atlasTimingsSnap = globalThis.__atlasFlowPilotStage?.getTimings?.() ?? undefined;
            const imageIds = items.map((item) => item.mediaId || (/^[a-f0-9-]{36}$/i.test(item.id) ? item.id : null));
            const projectId = /\\/project\\/([^/?#]+)/.exec(projectUrl)?.[1];
            const receipt = request.type === "image" && projectId && imageIds.length && imageIds.every(Boolean)
                ? { projectId, mediaIds: imageIds, submittedAt: __atlasSubmittedAt, generatedAt: __atlasGenDoneIso, ...(__atlasTimingsSnap ? { timings: __atlasTimingsSnap } : {}) } : undefined;
            onProgress?.("downloading", receipt);`,
    )
    if (hasClear) {
      next = next.replace(
        GATE_CLEAR_SNIPPET,
        () => `        const __atlasPreSubmitT0 = Date.now();
        await globalThis.__atlasFlowPilotSubmitGate?.acquire();
        const __atlasTClear0 = Date.now();
${GATE_CLEAR_SNIPPET}
        globalThis.__atlasFlowPilotStage?.endStage?.("clearComposerMs", Date.now() - __atlasTClear0);
        const __atlasTSettings0 = Date.now();`,
      )
    } else {
      next = next.replace(
        GATE_ACQUIRE_SNIPPET,
        () => `        const __atlasPreSubmitT0 = Date.now();
        await globalThis.__atlasFlowPilotSubmitGate?.acquire();
        const __atlasTSettings0 = Date.now();
${GATE_ACQUIRE_SNIPPET}`,
      )
    }
    if (hasCheckSpend) {
      next = next.replace(
        CHECK_SPEND_SNIPPET,
        () => `        if (typeof __atlasTSettings0 === "number") globalThis.__atlasFlowPilotStage?.endStage?.("applySettingsMs", Date.now() - __atlasTSettings0);
${CHECK_SPEND_SNIPPET}`,
      )
    }
    next = next.replace(
      GATE_RELEASE_SNIPPET,
      () => `${GATE_RELEASE_SNIPPET}        const __atlasSubmittedAt = new Date().toISOString();
        if (typeof __atlasTSubmit0 === "number") globalThis.__atlasFlowPilotStage?.endStage?.("submitMs", Date.now() - __atlasTSubmit0);
        if (typeof __atlasPreSubmitT0 === "number") globalThis.__atlasFlowPilotStage?.endStage?.("preSubmitTotalMs", Date.now() - __atlasPreSubmitT0);
        if (request.type === "image") globalThis.__atlasFlowPilotSubmitGate?.imageSubmitted();
        globalThis.__atlasFlowPilotSubmitGate?.release();\n`,
    )
    if (hasDownloadCall) {
      next = next.replace(
        DOWNLOAD_RESULT_CALL_SNIPPET,
        `                let file = request.type === "image" && (!request.upscale || request.upscale === "original")
                    ? await __atlasDirectDownloadImage(page, item, outDir, job.id, i + 1)
                    : null;
                if (!file) {
                    if (receipt && __atlasMax > 1) {
                        const ctx = __atlasAls.getStore();
                        if (ctx) {
                            ctx.detachDownload?.();
                            if (!ctx.releaseDownload) ctx.releaseDownload = await __atlasAcquireDownload();
                        }
                    }
                    file = await __atlasWithViewerFocus(page, () => downloadResult(page, item, {
                        type: request.type,
                        upscale: request.upscale,
                        outDir,
                        jobId: job.id,
                        n: i + 1,
                    }));
                }
                if (!file.mediaId && receipt?.mediaIds?.[i]) {
                    file = { ...file, mediaId: receipt.mediaIds[i] };
                }`,
      )
    }
    if (next.includes(DOWNLOAD_MEDIA_CALL_SNIPPET)) {
      next = next.replace(
        DOWNLOAD_MEDIA_CALL_SNIPPET,
        `        const file = await __atlasWithViewerFocus(page, () => downloadMedia(page, project, request.mediaId, {
            upscale: request.upscale,
            outDir: request.outDir ?? loadConfig().outputDir,
        }));`,
      )
    }
    if (next.includes(READ_BALANCE_AFTER_JOB_SNIPPET)) {
      next = next.replace(
        READ_BALANCE_AFTER_JOB_SNIPPET,
        `            const balance = request.type === "image"
                ? this.lastBalance?.credits
                : await readBalance(page)
                    .then((credits) => this.remember(credits).credits)
                    .catch(() => undefined);`,
      )
    }
  }
  if (!hasClass) return { source, matched: false, detail: 'classe RealFlowDriver/PROJECT_PATH_RE não encontrada' }
  next += REAL_DRIVER_APPENDIX.replace('__ATLAS_GATE_PATCHED__', gatePatched ? 'true' : 'false')
  return {
    source: next,
    matched: gatePatched,
    detail: gatePatched ? 'trava de envio, raias e download direto aplicados' : `trava não aplicada (acquire=${hasAcquire}, release=${hasRelease}); concorrência forçada a 1`,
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
