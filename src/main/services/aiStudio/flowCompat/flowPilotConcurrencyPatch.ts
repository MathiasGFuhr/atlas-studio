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
export const FLOWPILOT_SAME_PROJECT_IMAGE_CONCURRENCY_ENV = 'ATLAS_FLOWPILOT_SAME_PROJECT_IMAGE_CONCURRENCY'
export const FLOWPILOT_DEFAULT_MAX_CONCURRENCY = 4
export const FLOWPILOT_VIDEO_CONCURRENCY_ENV = 'ATLAS_FLOWPILOT_MAX_CONCURRENT_VIDEOS'
export const FLOWPILOT_MAX_CONCURRENCY_CAP = 5

export const GATE_CLEAR_SNIPPET = `        await ensureClassicComposer(page);
        await clearComposer(page);`
export const GATE_ACQUIRE_SNIPPET = `        const { cost, model, modelReplaced } = await applySettings(page, request, {`
export const CHECK_SPEND_SNIPPET = `        checkSpend(cost, {`
export const GATE_RELEASE_SNIPPET = `        await submitGeneration(page);\n`
export const WAIT_FOR_RESULTS_CALL_SNIPPET = `            items = await waitForResults(page, request.type, before, request.outputs);`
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
import { leaveViewer as __atlasLeaveViewer } from "./download.js";
import { clickRobust as __atlasClickRobust, dismissOverlays as __atlasDismissOverlays } from "./overlays.js";
import { EDIT_PATH_RE as __atlasEditPathRe, FAILURE_PATTERNS as __atlasFailurePatterns, mediaUrl as __atlasMediaUrl } from "./selectors.js";
const __atlasGatePatched = __ATLAS_GATE_PATCHED__;
const __atlasRequested = Math.floor(Number(process.env.${FLOWPILOT_MAX_CONCURRENCY_ENV} ?? "1"));
const __atlasMax = __atlasGatePatched && Number.isFinite(__atlasRequested) ? Math.max(1, Math.min(${FLOWPILOT_MAX_CONCURRENCY_CAP}, __atlasRequested)) : 1;
const __atlasSameProjRequestedRaw = process.env.${FLOWPILOT_SAME_PROJECT_IMAGE_CONCURRENCY_ENV};
const __atlasSameProjRequested = __atlasSameProjRequestedRaw !== undefined && String(__atlasSameProjRequestedRaw).trim() !== ""
    ? Math.floor(Number(__atlasSameProjRequestedRaw))
    : __atlasMax;
const __atlasSameProjectImageMax = __atlasGatePatched && Number.isFinite(__atlasSameProjRequested)
    ? Math.max(1, Math.min(__atlasMax, __atlasSameProjRequested))
    : 1;
// Videos are pipelined only while the exact remote operation and media identity
// are observable. An unsupported Flow response keeps that lane serial.
const __atlasVideoRequested = Math.floor(Number(process.env.${FLOWPILOT_VIDEO_CONCURRENCY_ENV} ?? "3"));
const __atlasSameProjectVideoMax = __atlasGatePatched && __ATLAS_VIDEO_IDENTITY_PATCHED__ && Number.isFinite(__atlasVideoRequested)
    ? Math.max(1, Math.min(3, __atlasMax, __atlasVideoRequested))
    : 1;
const __atlasSubmitCaptureMs = Math.max(200, Number(process.env.ATLAS_FLOWPILOT_SUBMIT_CAPTURE_MS ?? "6000") || 6_000);
const __atlasDefaultSubmitStaggerMs = process.env.VITEST === "true" ? 0 : 2_000;
const __atlasSameProjectSubmitStaggerMs = (() => {
    const raw = process.env.ATLAS_FLOWPILOT_SUBMIT_STAGGER_MS;
    if (raw === undefined || String(raw).trim() === "") return __atlasDefaultSubmitStaggerMs;
    const n = Number(raw);
    return Number.isFinite(n) && n >= 0 ? Math.min(15_000, Math.floor(n)) : __atlasDefaultSubmitStaggerMs;
})();
const __atlasGlobalSubmitStaggerMs = (() => {
    if (process.env.VITEST === "true" || process.env.ATLAS_FLOWPILOT_SUBMIT_STAGGER_MS === "0") return 0;
    const raw = process.env.ATLAS_FLOWPILOT_GLOBAL_SUBMIT_STAGGER_MS;
    if (raw === undefined || String(raw).trim() === "") return 1_200;
    const n = Number(raw);
    return Number.isFinite(n) && n >= 0 ? Math.min(15_000, Math.floor(n)) : 1_200;
})();
const __atlasRateLimitCooldownMs = (() => {
    if (process.env.VITEST === "true" || process.env.ATLAS_FLOWPILOT_SUBMIT_STAGGER_MS === "0") return 0;
    const raw = process.env.ATLAS_FLOWPILOT_RATE_LIMIT_COOLDOWN_MS;
    if (raw === undefined || String(raw).trim() === "") return 25_000;
    const n = Number(raw);
    return Number.isFinite(n) && n >= 0 ? Math.min(60_000, Math.floor(n)) : 25_000;
})();
let __atlasLastGlobalSubmitAtMs = 0;
let __atlasRateLimitedUntilMs = 0;
// Tempo em que uma geração sem resultado confirmado ainda pode aparecer na grade do projeto.
const __atlasOrphanWindowMs = Math.max(100, Number(process.env.ATLAS_FLOWPILOT_ORPHAN_WINDOW_MS ?? "90000") || 90_000);
// Recusas em que o Flow não gera nada: não deixam imagem atrasada na grade.
const __atlasNoMediaRejections = new Set(["rate_limited", "credits_exhausted", "generation_blocked"]);
function __atlasMarkOrphan(lane) {
    // A raia "new" abre um projeto vazio a cada job: a pendência de um não alcança a grade do outro.
    if (!lane || lane.key === "new") return;
    lane.unverifiedOrphanUntilMs = Math.max(lane.unverifiedOrphanUntilMs || 0, Date.now() + __atlasOrphanWindowMs);
}
/** Sem correlação por rede, enviar com pendência na grade só gastaria uma geração que seria descartada. */
async function __atlasWaitLaneOrphan(lane, jobId) {
    let remainingMs = 0;
    while ((remainingMs = (lane.unverifiedOrphanUntilMs || 0) - Date.now()) > 0) {
        try { globalThis.__atlasTouchActiveFlowJob?.(jobId); } catch { /* noop */ }
        await new Promise((resolve) => setTimeout(resolve, Math.min(15_000, remainingMs)));
    }
}
const __atlasNetworkGenTimeoutMs = Math.max(10_000, Number(process.env.ATLAS_FLOWPILOT_NETWORK_GEN_TIMEOUT_MS ?? String(15 * 60_000)) || (15 * 60_000));
let __atlasDownloads = 0;
const __atlasDownloadWaiters = [];
async function __atlasAcquireDownload() {
    if (__atlasDownloads < 5) __atlasDownloads++;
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
    let focusReleased = false;
    const doReleaseFocus = () => {
        if (focusReleased) return;
        focusReleased = true;
        if (__atlasFocusOwner.epoch === viewerEpoch) {
            __atlasFocusOwner = { epoch: viewerEpoch, page: null, kind: null };
        }
        __atlasViewerFocusDepth = Math.max(0, __atlasViewerFocusDepth - 1);
        release();
        if (__atlasViewerFocusDepth === 0) {
            __atlasNotifyWaiters(__atlasViewerFocusIdleWaiters);
        }
    };
    const ctx = __atlasAls.getStore();
    if (ctx) ctx.releaseViewerFocusEarly = doReleaseFocus;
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
        if (ctx && ctx.releaseViewerFocusEarly === doReleaseFocus) {
            ctx.releaseViewerFocusEarly = null;
        }
        doReleaseFocus();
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
    const isSignedUrl = /[?&](?:Expires|Signature|X-Goog-Signature|GoogleAccessId|Key-Pair-Id)=/i.test(rawSrc);
    if (isSignedUrl) {
        push(rawSrc);
    }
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
            timeout: 5_000,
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
            const timer = setTimeout(() => ctrl.abort(), 5_000);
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
    const saveBuffer = (buf) => {
        if (!buf) return null;
        const inspected = __atlasInspectImageBuffer(buf);
        if (!inspected) return null;
        if (Math.max(inspected.width, inspected.height) < 900 || Math.min(inspected.width, inspected.height) < 512) {
            return null;
        }
        try {
            __atlasFs.mkdirSync(outDir, { recursive: true });
            const filePath = __atlasPath.join(outDir, String(jobId) + "-" + String(n) + inspected.ext);
            __atlasFs.writeFileSync(filePath, buf);
            if ((__atlasFs.statSync(filePath, { throwIfNoEntry: false })?.size ?? 0) < 20_000) return null;
            __atlasStats.directImageDownloads += 1;
            const mediaId = item.mediaId || (/^[a-f0-9-]{36}$/i.test(String(item.id || "")) ? item.id : undefined);
            return { path: filePath, ...(mediaId ? { mediaId } : {}) };
        } catch {
            return null;
        }
    };
    if (typeof item?.encodedImage === "string" && item.encodedImage.length >= 1000) {
        const cleanB64 = item.encodedImage.replace(/^data:image\/[a-z0-9+.-]+;base64,/i, "");
        const inlineSaved = saveBuffer(Buffer.from(cleanB64, "base64"));
        if (inlineSaved) return inlineSaved;
    }
    const candidates = [];
    const seenCand = new Set();
    const addRaw = (raw) => {
        for (const u of __atlasBuildImageCandidateUrls(raw)) {
            if (!seenCand.has(u)) {
                seenCand.add(u);
                candidates.push(u);
            }
        }
    };
    addRaw(item?.src);
    if (Array.isArray(item?.altSrcs)) {
        for (const alt of item.altSrcs) addRaw(alt);
    }
    if (candidates.length === 0) return null;
    for (const url of candidates) {
        const buf = (await __atlasFetchBufferViaContext(page, url)) ?? (await __atlasFetchBufferInPage(page, url));
        const saved = saveBuffer(buf);
        if (saved) return saved;
    }
    __atlasStats.viewerFallbackDownloads += 1;
    return null;
}
async function __atlasLookupGridItemByMediaId(page, targetMediaId) {
    const wanted = String(targetMediaId || "").trim().toLowerCase();
    if (!wanted || typeof page?.evaluate !== "function") return null;
    try {
        return await page.evaluate((idLower) => {
            for (const img of document.querySelectorAll("img")) {
                if (img.closest("flow-prompt-box, flow-edit-image-prompt-box, [role='dialog'], [role='menu']")) continue;
                const src = String(img.src || "");
                if (!/^https?:\/\//i.test(src)) continue;
                const attrId = String(img.getAttribute("data-media-id") || "").trim();
                const urlId = /flow-content\.google\/image\/([0-9a-f-]+)/i.exec(src)?.[1]
                    || /[?&]name=([0-9a-f-]+)/i.exec(src)?.[1]
                    || /\/asb\/[^/?#]*?([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i.exec(src)?.[1]
                    || "";
                const resolved = (attrId || urlId).trim();
                if (resolved && resolved.toLowerCase() === idLower) {
                    return { id: resolved, mediaId: resolved, src };
                }
            }
            return null;
        }, wanted);
    } catch {
        return null;
    }
}
const __atlasUuidExactRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const __atlasUuidPathRe = /(?:^|\/|[?&]name=)([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:$|[/?#&])/i;
const __atlasIgnorePostUrlRe = /google-analytics|doubleclick|play\.google\.com\/log|uploadUserImage|\/upload\b|recaptcha|gstatic\.com|fonts\.googleapis|\/telemetry|\/logging|generativelanguage\.googleapis\.com/i;
const __atlasGenEndpointHintRe = /batchGenerateImages|generateImage|flowMedia|aisandbox|trpc|batchexecute|\/fx\/api\/|generate/i;
function __atlasNormalizePromptForMatch(raw) {
    return String(raw || "").replace(/\s+/g, " ").trim().toLowerCase();
}
function __atlasPromptFingerprints(rawPrompt) {
    const norm = __atlasNormalizePromptForMatch(rawPrompt);
    if (!norm) return [];
    if (norm.length <= 80) return [norm];
    const slices = [];
    slices.push(norm.slice(-72));
    const mid = Math.max(0, Math.floor(norm.length * 0.62));
    slices.push(norm.slice(mid, mid + 72));
    if (norm.length > 1200) {
        const q = Math.floor(norm.length * 0.45);
        slices.push(norm.slice(q, q + 72));
    }
    return [...new Set(slices.map((s) => s.trim()).filter((s) => s.length >= 12))];
}
function __atlasEchoedPromptMatches(echoedPrompt, expectedPrompt) {
    const normEcho = __atlasNormalizePromptForMatch(echoedPrompt);
    const normExp = __atlasNormalizePromptForMatch(expectedPrompt);
    if (!normEcho || !normExp) return true;
    if (normEcho === normExp) return true;
    if (normEcho.includes(normExp) || normExp.includes(normEcho)) return true;
    const fps = __atlasPromptFingerprints(expectedPrompt);
    if (fps.length === 0) return true;
    return fps.every((fp) => normEcho.includes(fp));
}
function __atlasStripXssiPrefix(rawText) {
    return String(rawText || "").replace(/^\)\]\}'\s*/, "").trim();
}
function __atlasExtractPromptsFromPostData(postData) {
    const found = [];
    if (typeof postData !== "string" || !postData.trim()) return found;
    const walk = (node, depth) => {
        if (depth > 8 || found.length >= 24 || node == null) return;
        if (Array.isArray(node)) {
            for (const item of node) walk(item, depth + 1);
            return;
        }
        if (typeof node === "object") {
            for (const [k, v] of Object.entries(node)) {
                if (typeof v === "string" && /prompt|caption|instruction/i.test(k) && v.trim()) {
                    found.push(v);
                } else if (v && typeof v === "object") {
                    walk(v, depth + 1);
                }
            }
        }
    };
    try {
        walk(JSON.parse(postData), 0);
    } catch {
        // Not plain JSON (e.g. URL-encoded f.req)
    }
    return found;
}
function __atlasRequestMatchesPrompt(url, postData, expectedPrompt) {
    const urlStr = String(url || "");
    if (!urlStr || __atlasIgnorePostUrlRe.test(urlStr)) return false;
    if (typeof postData !== "string" || postData.trim().length < 8) return false;
    const normExp = __atlasNormalizePromptForMatch(expectedPrompt);
    if (!normExp) return false;
    const fps = __atlasPromptFingerprints(expectedPrompt);
    const structuredPrompts = __atlasExtractPromptsFromPostData(postData);
    for (const candidate of structuredPrompts) {
        if (__atlasEchoedPromptMatches(candidate, expectedPrompt)) {
            return true;
        }
    }
    if (!__atlasGenEndpointHintRe.test(urlStr)) return false;
    let decoded = postData;
    try {
        if (postData.includes("%")) decoded = decodeURIComponent(postData);
    } catch { /* keep raw */ }
    const normBody = __atlasNormalizePromptForMatch(decoded.replace(/\\n|\\r|\\t/g, " ").replace(/\\"/g, '"'));
    if (normExp.length <= 80) {
        return normBody.includes(normExp);
    }
    return fps.length > 0 && fps.every((fp) => normBody.includes(fp));
}
function __atlasSanitizeEndpointForTelemetry(url) {
    try {
        const parsed = new URL(url);
        return parsed.host + parsed.pathname.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, "<id>");
    } catch {
        return "";
    }
}
function __atlasClassifyNetworkError(status, rawText, fromParsedErrorObj = false) {
    const txt = String(rawText || "");
    const isHttpError = status >= 400 || status === 0;
    // Em respostas HTTP 2xx saudáveis, nunca classificar por substring genérica no corpo inteiro —
    // apenas se o JSON trouxer explicitamente um objeto de erro (fromParsedErrorObj = true).
    if (!isHttpError && !fromParsedErrorObj) {
        return null;
    }
    if (status === 429 || /RESOURCE_EXHAUSTED|RATE_LIMIT|TOO_MANY_REQUESTS|UNUSUAL_ACTIVITY|DAILY_LIMIT|QUOTA_EXCEEDED/i.test(txt)) {
        return { code: "rate_limited", key: "flow.gen.rateLimited" };
    }
    if (/INSUFFICIENT_CREDITS|OUT_OF_CREDITS|RUN_OUT_OF_CREDITS|CREDITS_EXHAUSTED/i.test(txt)) {
        return { code: "credits_exhausted", key: "flow.gen.creditsExhausted" };
    }
    if (/CONTENT_POLICY|SAFETY|VIOLATES|PROHIBITED|CAN.?T\s+HELP\s+WITH|PROMINENT_PEOPLE|HARM_CATEGORY|IMAGE_SAFETY/i.test(txt)) {
        return { code: "generation_blocked", key: "flow.gen.blocked" };
    }
    if (isHttpError || fromParsedErrorObj) {
        return { code: "generation_failed", key: "flow.gen.failed" };
    }
    return null;
}
function __atlasParseJsonDocuments(cleanText) {
    const docs = [];
    try {
        docs.push(JSON.parse(cleanText));
        return docs;
    } catch { /* tenta batchexecute / NDJSON */ }
    const lines = cleanText.split(/\r?\n/);
    for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line || /^\d+$/.test(line)) continue;
        if (line[0] !== "{" && line[0] !== "[") continue;
        try {
            docs.push(JSON.parse(line));
        } catch { /* linha parcial */ }
    }
    return docs;
}
function __atlasSummarizeTopKeys(docs) {
    const keys = [];
    for (const doc of docs) {
        if (Array.isArray(doc)) {
            keys.push("array(" + doc.length + ")");
            if (Array.isArray(doc[0]) && typeof doc[0][0] === "string") {
                keys.push("rpc:" + String(doc[0][0]).slice(0, 24));
            }
        } else if (doc && typeof doc === "object") {
            for (const k of Object.keys(doc).slice(0, 10)) keys.push(k);
        }
    }
    return [...new Set(keys)].slice(0, 12);
}
function __atlasExtractUuid(raw, excludedLowerSet) {
    if (typeof raw !== "string") return null;
    const trimmed = raw.trim();
    if (!trimmed) return null;
    let candidate = null;
    if (__atlasUuidExactRe.test(trimmed)) {
        candidate = trimmed;
    } else {
        const m = __atlasUuidPathRe.exec(trimmed);
        if (m && m[1]) candidate = m[1];
    }
    if (!candidate) return null;
    if (excludedLowerSet?.has(candidate.toLowerCase())) return null;
    return candidate;
}
const __atlasUuidGlobalRe = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
function __atlasCollectAllUuids(rawText, outSet) {
    if (typeof rawText !== "string" || !rawText) return;
    let m;
    __atlasUuidGlobalRe.lastIndex = 0;
    while ((m = __atlasUuidGlobalRe.exec(rawText)) !== null) {
        outSet.add(m[0].toLowerCase());
    }
}
function __atlasScoreMediaUrlPriority(url) {
    const u = String(url || "");
    if (/storage\.googleapis\.com/i.test(u)) return 5;
    if (/flow-content\.google/i.test(u)) return 4;
    if (/flow\.google\.com\/asb\//i.test(u)) return 4;
    if (/labs\.google\/fx\/api\/media/i.test(u)) return 3;
    if (/=s0(?:$|[?#&])|=w\d{4}/i.test(u)) return 3;
    if (/googleusercontent\.com/i.test(u)) return 2;
    return 1;
}
function __atlasParseFlowImageResponse(status, rawText, opts = {}) {
    const httpErr = __atlasClassifyNetworkError(status, rawText, false);
    if (httpErr) return { kind: "error", ...httpErr };
    const cleanText = __atlasStripXssiPrefix(rawText);
    if (!cleanText) return { kind: "unrecognized", reason: "empty_body", topKeys: [] };
    const docs = __atlasParseJsonDocuments(cleanText);
    if (docs.length === 0) {
        return { kind: "unrecognized", reason: "non_json", topKeys: [] };
    }
    const topKeys = __atlasSummarizeTopKeys(docs);
    for (const parsed of docs) {
        const topError = parsed?.error || parsed?.[0]?.error || parsed?.result?.error;
        if (topError) {
            const errStr = typeof topError === "string" ? topError : JSON.stringify(topError);
            const classified = __atlasClassifyNetworkError(400, errStr, true);
            return { kind: "error", ...(classified ?? { code: "generation_failed", key: "flow.gen.failed" }) };
        }
        // Google batchexecute RPC error envelope: [["wrb.fr", rpcId, null, null, null, [errCode, ...], "generic"]]
        if (Array.isArray(parsed)) {
            for (const env of parsed) {
                if (Array.isArray(env) && env[0] === "wrb.fr" && env[2] == null && Array.isArray(env[5]) && env[5].length > 0) {
                    const errStr = JSON.stringify(env[5]);
                    const classified = __atlasClassifyNetworkError(400, errStr, true);
                    return { kind: "error", ...(classified ?? { code: "generation_failed", key: "flow.gen.failed" }) };
                }
            }
        }
    }
    const expectedOutputs = Math.max(1, Number(opts.expectedOutputs ?? 1) || 1);
    const expectedPrompt = opts.expectedPrompt || "";
    const beforeIds = opts.beforeIds instanceof Set ? opts.beforeIds : new Set();
    const claimedIds = opts.claimedIds instanceof Set ? opts.claimedIds : new Set();
    const excludedLower = new Set();
    if (opts.projectId) excludedLower.add(String(opts.projectId).trim().toLowerCase());
    if (opts.sourceMediaId) excludedLower.add(String(opts.sourceMediaId).trim().toLowerCase());
    const rawReqPostData = typeof opts.requestPostData === "string" ? opts.requestPostData : "";
    let requestPostDataStr = rawReqPostData;
    if (rawReqPostData.includes("%")) {
        try {
            requestPostDataStr = decodeURIComponent(rawReqPostData);
        } catch {
            requestPostDataStr = rawReqPostData;
        }
    }
    if (requestPostDataStr.length > 0) {
        __atlasCollectAllUuids(requestPostDataStr, excludedLower);
    }
    const collected = [];
    const collectedByKey = new Map();
    const jspbCandidateUuids = [];
    const seenJspbUuids = new Set();
    let wrbStringCount = 0;
    const seenUrlHosts = new Set();
    let sawPromptMismatch = false;
    const normalizeMediaUrl = (val) => {
        if (typeof val !== "string") return "";
        const trimmed = val.trim();
        if (/^\/asb\/[A-Za-z0-9_=-]{16,}/i.test(trimmed)) {
            return "https://flow.google.com" + trimmed;
        }
        return trimmed;
    };
    const isMediaUrl = (val) => {
        const norm = normalizeMediaUrl(val);
        if (!norm || !/^https?:\/\//i.test(norm)) return false;
        // Nunca confundir avatar de conta Google ou ícones estáticos com imagem gerada
        if (/googleusercontent\.com\/(?:a|a-|ogw)\//i.test(norm) || /gstatic\.com|fonts\.googleapis/i.test(norm)) return false;
        return /flow\.google\.com\/asb\/|flow-content\.google|googleusercontent\.com|storage\.googleapis\.com|storage\.cloud\.google\.com|aisandbox-pa\.googleapis\.com|media\.getMediaUrlRedirect|labs\.google\/fx\/api\/media/i.test(norm);
    };
    const isInlineBase64Image = (val) => {
        if (typeof val !== "string" || val.length < 2000) return false;
        return /^data:image\/(?:png|jpeg|jpg|webp);base64,/i.test(val)
            || (/^(?:\/9j\/|iVBORw0KGgo|UklGR)/.test(val) && /^[A-Za-z0-9+/=\r\n]+$/.test(val.slice(0, 128)));
    };
    const recordItem = (resolvedMediaId, rawSrc, encodedImage, echoedPrompt) => {
        if (echoedPrompt && expectedPrompt && !__atlasEchoedPromptMatches(echoedPrompt, expectedPrompt)) {
            sawPromptMismatch = true;
            return;
        }
        if (rawSrc && requestPostDataStr && requestPostDataStr.includes(rawSrc)) {
            return;
        }
        const dedupKey = (resolvedMediaId || rawSrc || encodedImage.slice(0, 64)).toLowerCase();
        const alreadyKnown = resolvedMediaId && (beforeIds.has(resolvedMediaId) || beforeIds.has(resolvedMediaId.toLowerCase()) || claimedIds.has(resolvedMediaId.toLowerCase()));
        if (!dedupKey || alreadyKnown) return;
        const existing = collectedByKey.get(dedupKey);
        if (existing) {
            if (rawSrc && rawSrc !== existing.src) {
                const newPrio = __atlasScoreMediaUrlPriority(rawSrc);
                const curPrio = __atlasScoreMediaUrlPriority(existing.src);
                if (!existing.src || newPrio > curPrio) {
                    if (existing.src) {
                        existing.altSrcs = [...new Set([...(existing.altSrcs || []), existing.src])];
                    }
                    existing.src = rawSrc;
                } else {
                    existing.altSrcs = [...new Set([...(existing.altSrcs || []), rawSrc])];
                }
            }
            if (encodedImage && !existing.encodedImage) {
                existing.encodedImage = encodedImage;
            }
            return;
        }
        const entry = {
            id: resolvedMediaId || dedupKey,
            ...(resolvedMediaId ? { mediaId: resolvedMediaId } : {}),
            ...(rawSrc ? { src: rawSrc } : {}),
            ...(encodedImage ? { encodedImage } : {}),
        };
        collectedByKey.set(dedupKey, entry);
        collected.push(entry);
    };
    const registerJspbUuid = (uuid) => {
        if (!uuid) return;
        const low = uuid.toLowerCase();
        if (excludedLower.has(low) || beforeIds.has(uuid) || beforeIds.has(low) || claimedIds.has(low) || seenJspbUuids.has(low)) return;
        seenJspbUuids.add(low);
        jspbCandidateUuids.push(uuid);
    };
    const findNearbyUuidInArray = (arr) => {
        for (const el of arr) {
            if (typeof el === "string") {
                const u = __atlasExtractUuid(el, excludedLower);
                if (u) return u;
            }
        }
        for (const el of arr) {
            if (Array.isArray(el) && el.length <= 12) {
                for (const sub of el) {
                    if (typeof sub === "string") {
                        const u = __atlasExtractUuid(sub, excludedLower);
                        if (u) return u;
                    }
                }
            }
        }
        return null;
    };
    const visit = (node, depth, inherited) => {
        if (depth > 18 || node == null) return;
        if (typeof node === "string") {
            // Google batchexecute / tRPC frequentemente serializa o JSON interno como string dentro de um array wrb.fr.
            const trimmed = node.trim();
            if (depth <= 12 && trimmed.length >= 2 && (trimmed[0] === "{" || trimmed[0] === "[")) {
                try {
                    const inner = JSON.parse(trimmed);
                    visit(inner, depth + 1, inherited);
                } catch { /* string comum */ }
            }
            return;
        }
        if (Array.isArray(node)) {
            const isWrbEnvelope = node[0] === "wrb.fr";
            const nextInWrb = inherited.inWrb || isWrbEnvelope;
            if (isWrbEnvelope && typeof node[2] === "string") {
                visit(node[2], depth + 1, { ...inherited, inWrb: true });
                return;
            }
            let localUuid = inherited.mediaId;
            if (nextInWrb) {
                const directUuid = findNearbyUuidInArray(node);
                if (directUuid) {
                    localUuid = directUuid;
                    registerJspbUuid(directUuid);
                }
                for (const item of node) {
                    if (typeof item === "string") {
                        wrbStringCount += 1;
                        if (/^https?:\/\//i.test(item) && seenUrlHosts.size < 8) {
                            try { seenUrlHosts.add(new URL(item).host); } catch { /* ignore */ }
                        }
                        const uFromStr = __atlasExtractUuid(item, excludedLower);
                        if (uFromStr) registerJspbUuid(uFromStr);
                        const normMediaUrl = normalizeMediaUrl(item);
                        if (isMediaUrl(normMediaUrl)) {
                            const resolved = __atlasExtractUuid(normMediaUrl, excludedLower) || localUuid || null;
                            recordItem(resolved, normMediaUrl, "", "");
                        } else if (isInlineBase64Image(item)) {
                            recordItem(localUuid || null, "", item, "");
                        }
                    }
                }
            }
            const childInherited = { ...inherited, mediaId: localUuid, inWrb: nextInWrb };
            for (const item of node) {
                if (item != null && (typeof item === "object" || (typeof item === "string" && item.length >= 2 && (item.trim()[0] === "[" || item.trim()[0] === "{")))) {
                    visit(item, depth + 1, childInherited);
                }
            }
            return;
        }
        if (typeof node !== "object") return;
        if (typeof node.workflowId === "string" && __atlasUuidExactRe.test(node.workflowId.trim())) {
            excludedLower.add(node.workflowId.trim().toLowerCase());
        }
        const ownMediaId =
            __atlasExtractUuid(node.name, excludedLower) ||
            __atlasExtractUuid(node.mediaId, excludedLower) ||
            __atlasExtractUuid(node.mediaGenerationId, excludedLower) ||
            __atlasExtractUuid(node.assetId, excludedLower) ||
            __atlasExtractUuid(node.generationId, excludedLower) ||
            __atlasExtractUuid(node.id, excludedLower) ||
            inherited.mediaId ||
            null;
        const ownPrompt = typeof node.prompt === "string" && node.prompt.trim()
            ? node.prompt.trim()
            : inherited.prompt;
        const nextInherited = { mediaId: ownMediaId, prompt: ownPrompt, inMediaList: inherited.inMediaList, inWrb: inherited.inWrb };
        const genObj = node.generatedImage && typeof node.generatedImage === "object"
            ? node.generatedImage
            : (node.image?.generatedImage && typeof node.image.generatedImage === "object" ? node.image.generatedImage : null);
        const target = genObj || node;
        const rawSrc =
            (typeof target.fifeUrl === "string" && /^https?:\/\//i.test(target.fifeUrl) && target.fifeUrl) ||
            (typeof target.imageUrl === "string" && /^https?:\/\//i.test(target.imageUrl) && target.imageUrl) ||
            (typeof target.mediaUrl === "string" && /^https?:\/\//i.test(target.mediaUrl) && target.mediaUrl) ||
            (typeof target.servingUrl === "string" && /^https?:\/\//i.test(target.servingUrl) && target.servingUrl) ||
            (typeof target.signedUrl === "string" && /^https?:\/\//i.test(target.signedUrl) && target.signedUrl) ||
            (typeof target.downloadUrl === "string" && /^https?:\/\//i.test(target.downloadUrl) && target.downloadUrl) ||
            (typeof target.thumbnailUrl === "string" && isMediaUrl(target.thumbnailUrl) && target.thumbnailUrl) ||
            (isMediaUrl(target.url) ? target.url : "") ||
            (isMediaUrl(target.uri) ? target.uri : "") ||
            "";
        const encodedImage =
            (typeof target.encodedImage === "string" && target.encodedImage.length >= 1000 ? target.encodedImage : "") ||
            (typeof target.imageBytes === "string" && target.imageBytes.length >= 1000 ? target.imageBytes : "") ||
            (typeof target.bytesBase64Encoded === "string" && target.bytesBase64Encoded.length >= 1000 ? target.bytesBase64Encoded : "") ||
            (typeof target.rawBytes === "string" && target.rawBytes.length >= 1000 ? target.rawBytes : "");
        const echoedPrompt = (typeof target.prompt === "string" && target.prompt.trim()) ? target.prompt.trim() : ownPrompt;
        const resolvedMediaId =
            __atlasExtractUuid(target.name, excludedLower) ||
            __atlasExtractUuid(target.mediaId, excludedLower) ||
            __atlasExtractUuid(target.mediaGenerationId, excludedLower) ||
            __atlasExtractUuid(target.assetId, excludedLower) ||
            __atlasExtractUuid(target.generationId, excludedLower) ||
            ownMediaId ||
            __atlasExtractUuid(rawSrc, excludedLower) ||
            null;
        const hasAsyncMediaEntry = Boolean(resolvedMediaId && (genObj || inherited.inMediaList || typeof target.mediaGenerationId === "string" || typeof target.mediaId === "string"));
        if (rawSrc || encodedImage || hasAsyncMediaEntry) {
            recordItem(resolvedMediaId, rawSrc, encodedImage, echoedPrompt);
            if (genObj) return;
        }
        for (const [k, v] of Object.entries(node)) {
            if (k === "imageInputs" || k === "references" || k === "clientContext" || k === "userInputs") continue;
            if (v && (typeof v === "object" || typeof v === "string")) {
                const isListKey = /^(?:media|generatedImages|images|outputs|results|operations|workflows)$/i.test(k);
                visit(v, depth + 1, isListKey ? { ...nextInherited, inMediaList: true } : nextInherited);
            }
        }
    };
    for (const parsed of docs) {
        visit(parsed, 0, { mediaId: null, prompt: "", inMediaList: false, inWrb: false });
    }
    const readyItems = collected.filter((c) => Boolean(c.src || c.encodedImage));
    if (readyItems.length >= expectedOutputs) {
        return { kind: "items", items: readyItems.slice(0, expectedOutputs), topKeys };
    }
    const idOnly = collected.filter((c) => Boolean(c.mediaId));
    if (idOnly.length >= expectedOutputs) {
        return { kind: "await_media_ids", mediaIds: idOnly.slice(0, expectedOutputs).map((c) => c.mediaId), topKeys };
    }
    if (jspbCandidateUuids.length >= expectedOutputs) {
        return { kind: "await_any_media_ids", candidateMediaIds: jspbCandidateUuids.slice(0, 12), expectedOutputs, topKeys };
    }
    if (sawPromptMismatch) {
        return { kind: "error", code: "post_submit_uncertain", key: "flow.gen.failed" };
    }
    return {
        kind: "unrecognized",
        reason: "no_media_found",
        topKeys,
        diag: {
            wrbStringCount,
            excludedUuidCount: excludedLower.size,
            urlHosts: [...seenUrlHosts].slice(0, 8),
        },
    };
}
// Each video result must belong to the exact operation returned by its submit.
// We deliberately never infer a video from a newly appeared tile or a UUID in an arbitrary field.
const __atlasVideoSubmitEndpoint = /(?:batchAsyncGenerateVideo|generateVideo|video[^/?]*generate)/i;
const __atlasVideoStatusEndpoint = /(?:batchCheckAsyncVideoGenerationStatus|check[^/?]*video[^/?]*status|video[^/?]*status)/i;
function __atlasReadVideoOperations(rawText) {
    let root;
    try { root = JSON.parse(__atlasStripXssiPrefix(rawText)); } catch { return []; }
    const operations = Array.isArray(root?.operations) ? root.operations : Array.isArray(root?.result?.operations) ? root.result.operations : [];
    const out = [];
    for (const entry of operations) {
        const op = entry?.operation ?? entry;
        const name = typeof op?.name === "string" ? op.name.trim() : "";
        if (!name || name.length > 300) continue;
        const status = String(entry?.status ?? op?.status ?? "");
        const failed = Boolean(op?.error || entry?.error || /(?:FAIL|ERROR|CANCEL)/i.test(status));
        const done = op?.done === true || /(?:^|_)(?:SUCCESS|SUCCESSFUL|SUCCEEDED|COMPLETED|DONE)(?:$|_)/i.test(status);
        const video = op?.metadata?.video ?? op?.response?.video ?? entry?.video;
        const explicitId = video?.mediaId ?? video?.mediaGenerationId ?? op?.response?.mediaId;
        const mediaId = typeof explicitId === "string" && /^[a-z0-9_-]{8,128}$/i.test(explicitId.trim()) ? explicitId.trim() : null;
        out.push({ name, failed, done, mediaId });
    }
    return out;
}
function __atlasRecordVideoStatus(page, rawText) {
    const records = page.__atlasVideoOperationUpdates ?? (page.__atlasVideoOperationUpdates = new Map());
    for (const row of __atlasReadVideoOperations(rawText)) {
        const previous = records.get(row.name);
        if ((!previous?.done && !previous?.failed) || (previous?.done && !previous.mediaId && row.done && row.mediaId)) {
            if (previous?.mediaId && row.mediaId && previous.mediaId !== row.mediaId) {
                records.set(row.name, { ...row, failed: true, identityMismatch: true });
            } else {
                records.set(row.name, { ...row, mediaId: row.mediaId ?? previous?.mediaId ?? null });
            }
        }
    }
    while (records.size > 128) records.delete(records.keys().next().value);
}
function __atlasProjectClaimedSet(ctx, request) {
    const projectId = String(request?.project || ctx?.lane?.projectId || "").trim();
    if (!ctx?.driver || !projectId) return null;
    const map = ctx.driver.__atlasClaimedMediaByProject ?? (ctx.driver.__atlasClaimedMediaByProject = new Map());
    let set = map.get(projectId);
    if (!set) {
        set = new Set();
        map.set(projectId, set);
    }
    return set;
}
function __atlasSeedBeforeIdsWithClaimed(before, ctx, request) {
    if (typeof before?.ids?.add !== "function") return;
    const addAll = (set) => {
        if (typeof set?.forEach !== "function") return;
        set.forEach((id) => {
            const raw = String(id || "").trim();
            if (!raw) return;
            before.ids.add(raw);
            before.ids.add(raw.toLowerCase());
        });
    };
    addAll(ctx?.lane?.claimedMediaIds);
    addAll(__atlasProjectClaimedSet(ctx, request));
}
function __atlasRememberClaimedMedia(ctx, request, values) {
    const laneSet = typeof ctx?.lane?.claimedMediaIds?.add === "function" ? ctx.lane.claimedMediaIds : null;
    const projSet = __atlasProjectClaimedSet(ctx, request);
    for (const val of values || []) {
        const norm = String(val || "").trim().toLowerCase();
        if (!norm) continue;
        laneSet?.add(norm);
        projSet?.add(norm);
    }
    if (projSet && projSet.size > 512) {
        const excess = projSet.size - 512;
        let removed = 0;
        for (const k of projSet) {
            projSet.delete(k);
            if (++removed >= excess) break;
        }
    }
}
async function __atlasSafeVideoFallbackWaitForResults(page, request, before, fallbackWaitForResults) {
    const ctx = __atlasAls.getStore();
    __atlasSeedBeforeIdsWithClaimed(before, ctx, request);
    let items;
    try {
        items = await fallbackWaitForResults();
    } catch (err) {
        if (ctx && typeof __atlasNoMediaRejections !== "undefined" && __atlasNoMediaRejections.has(err?.code)) {
            ctx.explicitProviderReject = true;
        }
        throw err;
    }
    if (Array.isArray(items)) {
        __atlasRememberClaimedMedia(
            ctx,
            request,
            items.flatMap((item) => [item?.id, item?.mediaId]),
        );
    }
    return items;
}
function __atlasVideoFallback(ctx) {
    const lane = ctx?.lane;
    if (lane) lane.videoPipelineCapable = false;
    __atlasStats.sameProjectVideoConcurrency = 1;
    __atlasStats.sameProjectVideoFallbacks += 1;
}
function __atlasUncertainVideo() {
    const ctx = __atlasAls.getStore();
    __atlasVideoFallback(ctx);
    if (ctx?.lane) ctx.lane.videoUncertain = true;
    if (ctx?.driver && ctx.key) {
        (ctx.driver.__atlasUncertainVideoLanes ??= new Set()).add(ctx.key);
    }
    return new FlowPilotError("post_submit_uncertain", "{reason}", { reason: "video_identity_unverified" });
}
async function __atlasResolveCorrelatedVideoResults(page, request, before, capture, fallbackWaitForResults) {
    const ctx = __atlasAls.getStore();
    const lane = ctx?.lane;
    let timer;
    let heartbeat;
    const fallback = async () => {
        if (lane?.videoPipelineCapable !== false) {
            __atlasVideoFallback(ctx);
        }
        // The original grid detector is only safe if we are the sole submitted
        // generation in this project. Never use it beside an unverified job.
        if (lane?.videoCorrelationProven || (lane?.inFlightGenerations ?? 0) > 1) throw __atlasUncertainVideo();
        return await __atlasSafeVideoFallbackWaitForResults(page, request, before, fallbackWaitForResults);
    };
    try {
        if (!capture?.isCorrelated?.() || lane?.videoPipelineCapable === false) return await fallback();
        heartbeat = setInterval(() => { try { globalThis.__atlasTouchActiveFlowJob?.(capture.jobId); } catch {} }, 15000);
        heartbeat.unref?.();
        const response = await Promise.race([
            capture.responsePromise,
            new Promise(resolve => { timer = setTimeout(() => resolve(null), __atlasNetworkGenTimeoutMs); }),
        ]);
        if (!response || !response.ok) throw __atlasUncertainVideo();
        const httpError = __atlasClassifyNetworkError(response.status, response.rawText, false);
        if (httpError) { if (httpError.code === "rate_limited") globalThis.__atlasFlowPilotSubmitGate?.noteRateLimited?.(); throw new FlowPilotError(httpError.code, httpError.key); }
        const operations = __atlasReadVideoOperations(response.rawText);
        if (operations.length !== 1) return await fallback();
        const initial = operations[0];
        if (initial.failed) throw new FlowPilotError("generation_failed", "flow.gen.failed");
        const claimed = lane?.claimedVideoOperations;
        if (claimed?.has(initial.name)) throw __atlasUncertainVideo();
        claimed?.add(initial.name);
        __atlasRecordVideoStatus(page, response.rawText);
        // On a known lane or when the submit already identifies the exact media,
        // release the composer without waiting for this generation to finish.
        if (initial.mediaId && lane) lane.videoCorrelationProven = true;
        if (lane?.videoCorrelationProven) ctx?.releaseSameProjectSubmitLock?.();
        const deadline = Date.now() + __atlasNetworkGenTimeoutMs;
        while (Date.now() < deadline) {
            if (page.isClosed?.()) throw __atlasUncertainVideo();
            const current = page.__atlasVideoOperationUpdates?.get(initial.name) ?? initial;
            if (current.identityMismatch) throw __atlasUncertainVideo();
            if (current.failed) throw new FlowPilotError("generation_failed", "flow.gen.failed");
            if (current.done && current.mediaId) {
                if (lane?.claimedMediaIds?.has(current.mediaId.toLowerCase()) ||
                    Array.from(before?.ids ?? []).some(id => String(id).toLowerCase() === current.mediaId.toLowerCase())) throw __atlasUncertainVideo();
                __atlasRememberClaimedMedia(ctx, request, [current.mediaId]);
                if (lane) lane.videoCorrelationProven = true;
                __atlasStats.sameProjectVideoCorrelated += 1;
                ctx?.releaseSameProjectSubmitLock?.();
                return [{ id: current.mediaId, mediaId: current.mediaId, src: "", atlasCorrelatedVideo: true }];
            }
            if (current.done && !current.mediaId) return await fallback();
            await page.waitForTimeout(500);
        }
        throw __atlasUncertainVideo();
    } finally {
        clearTimeout(timer);
        clearInterval(heartbeat);
        page?.__atlasPendingNetCaptures?.delete?.(capture);
    }
}
const __atlasTrackedNetworkCaptures = new WeakMap();
function __atlasEnsureNetworkObserver(page) {
    if (!page || typeof page.on !== "function" || page.__atlasNetObserverInstalled) return;
    page.__atlasNetObserverInstalled = true;
    page.__atlasPendingNetCaptures = new Set();
    page.on("request", (req) => {
        try {
            if (typeof req.method === "function" && req.method() !== "POST") return;
            const url = typeof req.url === "function" ? req.url() : "";
            if (url && !__atlasIgnorePostUrlRe.test(url)) {
                page.__atlasLastNonTelemetryPostAtMs = Date.now();
            }
            const ep = __atlasSanitizeEndpointForTelemetry(url);
            const activeCap = page.__atlasActiveSubmitCapture;
            if (activeCap && ep && Array.isArray(activeCap.observedPostEndpoints) && activeCap.observedPostEndpoints.length < 8 && !activeCap.observedPostEndpoints.includes(ep)) {
                activeCap.observedPostEndpoints.push(ep);
            }
            const postData = typeof req.postData === "function" ? (req.postData() ?? "") : "";
            const tryBindCapture = (cap) => {
                if (!cap || cap.closed) return false;
                if (cap.type !== "image" && cap.matchedRequest) return false;
                if (cap.type === "image" && Array.isArray(cap.matchedRequests) && cap.matchedRequests.length >= 4) return false;
                if (cap.type === "video" && !__atlasVideoSubmitEndpoint.test(url)) return false;
                if (!__atlasRequestMatchesPrompt(url, postData, cap.prompt)) return false;
                if (!cap.matchedRequest) {
                    cap.matchedRequest = req;
                    cap.matchedUrl = url;
                    cap.requestPostData = postData;
                }
                if (Array.isArray(cap.matchedRequests)) {
                    cap.matchedRequests.push({ req, url, postData });
                    cap.pendingResponseCount = (cap.pendingResponseCount || 0) + 1;
                    cap.onMatchedAdditionalRequest?.();
                }
                __atlasTrackedNetworkCaptures.set(req, { cap, url, postData });
                page.__atlasPendingNetCaptures?.add(cap);
                cap.onDispatched?.(req);
                return true;
            };
            if (activeCap && tryBindCapture(activeCap)) return;
            const imageCaptures = Array.isArray(page.__atlasActiveImageCaptures) ? page.__atlasActiveImageCaptures : [];
            const nowMs = Date.now();
            for (let i = imageCaptures.length - 1; i >= 0; i -= 1) {
                const candidate = imageCaptures[i];
                if (!candidate || candidate.closed || (nowMs - (candidate.armedAtMs || 0)) > 10_000) {
                    imageCaptures.splice(i, 1);
                    continue;
                }
                if (candidate === activeCap) continue;
                if (tryBindCapture(candidate)) return;
            }
        } catch { /* passive observer never throws */ }
    });
    page.on("response", (res) => {
        try {
            const req = typeof res.request === "function" ? res.request() : null;
            const tracked = req ? __atlasTrackedNetworkCaptures.get(req) : null;
            const cap = tracked?.cap ?? tracked ?? null;
            const observedUrl = typeof res.url === "function" ? res.url() : "";
            if (__atlasVideoStatusEndpoint.test(observedUrl)) {
                Promise.resolve().then(() => res.text()).then(raw => __atlasRecordVideoStatus(page, raw)).catch(() => undefined);
            }
            if (!cap) return;
            if (typeof cap.pushResponse !== "function" && cap.settled) return;
            const status = typeof res.status === "function" ? res.status() : 0;
            const url = typeof res.url === "function" ? res.url() : (tracked?.url || cap.matchedUrl);
            const requestPostData = typeof tracked?.postData === "string" ? tracked.postData : (cap.requestPostData ?? "");
            Promise.resolve()
                .then(() => (typeof res.text === "function" ? res.text() : ""))
                .then(
                    (rawText) => {
                        const payload = { ok: true, status, rawText: String(rawText ?? ""), url, requestPostData };
                        if (typeof cap.pushResponse === "function") cap.pushResponse(payload);
                        else cap.settleResponse(payload);
                    },
                    () => {
                        const payload = { ok: true, status, rawText: "", url, requestPostData };
                        if (typeof cap.pushResponse === "function") cap.pushResponse(payload);
                        else cap.settleResponse(payload);
                    },
                );
        } catch { /* passive observer never throws */ }
    });
    page.on("requestfailed", (req) => {
        try {
            const tracked = __atlasTrackedNetworkCaptures.get(req);
            const cap = tracked?.cap ?? tracked ?? null;
            if (!cap) return;
            if (typeof cap.pushResponse !== "function" && cap.settled) return;
            const errText = typeof req.failure === "function" ? (req.failure()?.errorText || "request_failed") : "request_failed";
            const payload = {
                ok: false,
                status: 0,
                rawText: "",
                errorText: errText,
                url: tracked?.url || cap.matchedUrl,
                requestPostData: typeof tracked?.postData === "string" ? tracked.postData : (cap.requestPostData ?? ""),
            };
            if (typeof cap.pushResponse === "function") cap.pushResponse(payload);
            else cap.settleResponse(payload);
        } catch { /* passive observer never throws */ }
    });
    page.on("close", () => {
        const pending = page.__atlasPendingNetCaptures ? [...page.__atlasPendingNetCaptures] : [];
        page.__atlasPendingNetCaptures?.clear?.();
        if (Array.isArray(page.__atlasActiveImageCaptures)) {
            for (const cap of page.__atlasActiveImageCaptures) {
                cap.closed = true;
            }
            page.__atlasActiveImageCaptures.length = 0;
        }
        if (page.__atlasActiveSubmitCapture) {
            page.__atlasActiveSubmitCapture.onDispatched?.(null);
            page.__atlasActiveSubmitCapture = null;
        }
        for (const cap of pending) {
            if (!cap.settled || (typeof cap.hasPendingResponses === "function" && cap.hasPendingResponses())) {
                cap.settleResponse({ ok: false, status: 0, rawText: "", errorText: "lane_tab_closed", url: cap.matchedUrl });
            }
        }
    });
}
async function __atlasWaitForExactMediaIds(page, targetMediaIds, timeoutMs = __atlasNetworkGenTimeoutMs, requiredCount = null) {
    const wanted = new Set(targetMediaIds.map((id) => String(id).trim().toLowerCase()).filter(Boolean));
    if (wanted.size === 0) return null;
    const needed = Math.max(1, Math.min(wanted.size, Number(requiredCount ?? wanted.size) || wanted.size));
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        if (page.isClosed?.()) {
            throw new FlowPilotError("lane_tab_closed", "flow.gen.failed");
        }
        const found = await page.evaluate((wantedArr) => {
            const wantSet = new Set(wantedArr);
            const matches = [];
            const seen = new Set();
            for (const img of document.querySelectorAll("img")) {
                if (img.closest("flow-prompt-box, flow-edit-image-prompt-box, [role='dialog'], [role='menu']")) continue;
                const src = String(img.src || "");
                if (!/^https?:\/\//i.test(src)) continue;
                const attrId = String(img.getAttribute("data-media-id") || "").trim();
                const urlId = /flow-content\.google\/image\/([0-9a-f-]+)/i.exec(src)?.[1]
                    || /[?&]name=([0-9a-f-]+)/i.exec(src)?.[1]
                    || /\/asb\/[^/?#]*?([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i.exec(src)?.[1]
                    || "";
                const id = (attrId || urlId).trim();
                const low = id.toLowerCase();
                if (!low || !wantSet.has(low) || seen.has(low)) continue;
                const rect = img.getBoundingClientRect();
                if (rect.width < 80) continue;
                seen.add(low);
                matches.push({ id, mediaId: id, src });
            }
            return matches;
        }, [...wanted]).catch(() => []);
        if (Array.isArray(found) && found.length >= needed) {
            return found.slice(0, needed);
        }
        try { globalThis.__atlasTouchActiveFlowJob?.(); } catch { /* noop */ }
        await page.waitForTimeout(500);
    }
    throw new FlowPilotError("generation_timeout", "flow.gen.timeout", {
        minutes: Math.round(timeoutMs / 60_000),
    });
}
async function __atlasSafeImageFallbackWaitForResults(page, request, before, fallbackWaitForResults) {
    const ctx = __atlasAls.getStore();
    const lane = ctx?.lane;
    const inFlightOnLane = lane
        ? (typeof lane.inFlightGenerations === "number" ? lane.inFlightGenerations : lane.generating)
        : 0;
    // A marca que esta própria geração deixou ao não reconhecer o POST não é órfã de outra cena.
    // Qualquer marca posterior de outra geração muda o valor e volta a bloquear.
    const ownMark = ctx?.selfOrphanMark ?? null;
    const isOwnMark = Boolean(ownMark && lane && lane.unverifiedOrphanUntilMs === ownMark.untilMs);
    const orphanUntilMs = isOwnMark ? ownMark.priorUntilMs : (lane?.unverifiedOrphanUntilMs || 0);
    const hasRecentOrphan = orphanUntilMs > Date.now();
    if (inFlightOnLane > 1 || hasRecentOrphan) {
        __atlasMarkOrphan(lane);
        throw new FlowPilotError("post_submit_uncertain", "{reason}", {
            reason: hasRecentOrphan
                ? "blind_grid_fallback_blocked_by_orphan_generation"
                : "blind_grid_fallback_blocked_while_lane_busy",
        });
    }
    if (before?.ids instanceof Set && lane?.claimedMediaIds instanceof Set) {
        for (const claimedId of lane.claimedMediaIds) {
            before.ids.add(claimedId);
        }
    }
    let items;
    try {
        items = await fallbackWaitForResults();
    } catch (err) {
        if (__atlasNoMediaRejections.has(err?.code)) {
            if (ctx) ctx.explicitProviderReject = true;
            if (isOwnMark && lane.unverifiedOrphanUntilMs === ownMark.untilMs) {
                lane.unverifiedOrphanUntilMs = ownMark.priorUntilMs;
            }
        }
        throw err;
    }
    if (Array.isArray(items) && lane?.claimedMediaIds instanceof Set) {
        for (const item of items) {
            const mid = item?.mediaId || item?.id;
            if (mid) lane.claimedMediaIds.add(String(mid).toLowerCase());
        }
    }
    // Resultado encontrado: a geração deixou de ser órfã e não pode bloquear as próximas cenas.
    if (isOwnMark && Array.isArray(items) && items.length > 0 && lane.unverifiedOrphanUntilMs === ownMark.untilMs) {
        lane.unverifiedOrphanUntilMs = ownMark.priorUntilMs;
    }
    return items;
}
async function __atlasResolveCorrelatedImageResults(page, request, before, capture, fallbackWaitForResults) {
    const ctx = __atlasAls.getStore();
    const lane = ctx?.lane;
    const projectId = request?.project ? String(request.project) : (/\/project\/([^/?#]+)/.exec(String(page?.url?.() || ""))?.[1] ?? null);
    let heartbeatTimer = null;
    try {
        heartbeatTimer = setInterval(() => {
            try { globalThis.__atlasTouchActiveFlowJob?.(capture.jobId); } catch { /* noop */ }
        }, 15_000);
        heartbeatTimer.unref?.();
        const deadlineMs = Date.now() + __atlasNetworkGenTimeoutMs;
        let lastUnrecognized = null;
        let lastFailurePayload = null;
        let graceWaitedForSecondPost = false;
        while (Date.now() < deadlineMs) {
            const remainingMs = Math.max(100, deadlineMs - Date.now());
            const responsePayload =
                typeof capture.nextResponse === "function"
                    ? await capture.nextResponse(remainingMs)
                    : await Promise.race([
                          capture.responsePromise,
                          new Promise((resolve) => {
                              const t = setTimeout(() => resolve({ ok: false, status: 0, rawText: "", errorText: "network_response_timeout" }), remainingMs);
                              t.unref?.();
                          }),
                      ]);
            if (!responsePayload) {
                break;
            }
            if (!responsePayload.ok) {
                lastFailurePayload = responsePayload;
                if (typeof capture.hasPendingResponses === "function" && capture.hasPendingResponses()) {
                    continue;
                }
                const errTxt = String(responsePayload?.errorText || "generation_failed");
                if (errTxt === "network_response_timeout") {
                    if (lastUnrecognized) break;
                    throw new FlowPilotError("generation_timeout", "flow.gen.timeout", { minutes: Math.round(__atlasNetworkGenTimeoutMs / 60_000) });
                }
                if (lastUnrecognized) break;
                throw new FlowPilotError("generation_failed", "flow.gen.failed");
            }
            const parsed = __atlasParseFlowImageResponse(responsePayload.status, responsePayload.rawText, {
                expectedOutputs: request?.outputs ?? 1,
                expectedPrompt: request?.prompt ?? "",
                projectId,
                beforeIds: before?.ids,
                claimedIds: lane?.claimedMediaIds,
                requestPostData: responsePayload.requestPostData ?? capture.requestPostData ?? "",
            });
            if (parsed.kind === "error") {
                if (ctx) ctx.explicitProviderReject = true;
                const ep = __atlasSanitizeEndpointForTelemetry(responsePayload.url || capture.matchedUrl);
                if (ep) __atlasStats.lastCorrelatedEndpoint = ep;
                __atlasStats.lastNetworkCaptureDiag = {
                    stage: "response_error",
                    endpoint: ep || null,
                    status: responsePayload.status,
                    code: parsed.code,
                    bodyLength: String(responsePayload.rawText || "").length,
                    recordedAt: new Date().toISOString(),
                };
                throw new FlowPilotError(parsed.code, parsed.key);
            }
            if (parsed.kind === "items") {
                for (const item of parsed.items) {
                    if (item.mediaId && lane?.claimedMediaIds) {
                        lane.claimedMediaIds.add(String(item.mediaId).toLowerCase());
                    }
                }
                __atlasStats.sameProjectNetworkCorrelated += 1;
                ctx?.releaseSameProjectSubmitLock?.();
                const ep = __atlasSanitizeEndpointForTelemetry(responsePayload.url || capture.matchedUrl);
                if (ep) __atlasStats.lastCorrelatedEndpoint = ep;
                __atlasStats.lastNetworkCaptureDiag = {
                    stage: "correlated_items",
                    endpoint: ep || null,
                    status: responsePayload.status,
                    itemCount: parsed.items.length,
                    topKeys: parsed.topKeys ?? [],
                    recordedAt: new Date().toISOString(),
                };
                return parsed.items;
            }
            if (parsed.kind === "await_media_ids") {
                for (const mid of parsed.mediaIds) {
                    lane?.claimedMediaIds?.add(String(mid).toLowerCase());
                }
                __atlasStats.sameProjectNetworkCorrelated += 1;
                ctx?.releaseSameProjectSubmitLock?.();
                const ep = __atlasSanitizeEndpointForTelemetry(responsePayload.url || capture.matchedUrl);
                if (ep) __atlasStats.lastCorrelatedEndpoint = ep;
                __atlasStats.lastNetworkCaptureDiag = {
                    stage: "correlated_await_media_ids",
                    endpoint: ep || null,
                    status: responsePayload.status,
                    mediaIdsCount: parsed.mediaIds.length,
                    topKeys: parsed.topKeys ?? [],
                    recordedAt: new Date().toISOString(),
                };
                return await __atlasWaitForExactMediaIds(page, parsed.mediaIds, __atlasNetworkGenTimeoutMs);
            }
            if (parsed.kind === "await_any_media_ids") {
                __atlasStats.sameProjectNetworkCorrelated += 1;
                ctx?.releaseSameProjectSubmitLock?.();
                const ep = __atlasSanitizeEndpointForTelemetry(responsePayload.url || capture.matchedUrl);
                if (ep) __atlasStats.lastCorrelatedEndpoint = ep;
                __atlasStats.lastNetworkCaptureDiag = {
                    stage: "correlated_await_any_media_ids",
                    endpoint: ep || null,
                    status: responsePayload.status,
                    candidateCount: parsed.candidateMediaIds.length,
                    topKeys: parsed.topKeys ?? [],
                    recordedAt: new Date().toISOString(),
                };
                const matched = await __atlasWaitForExactMediaIds(
                    page,
                    parsed.candidateMediaIds,
                    __atlasNetworkGenTimeoutMs,
                    parsed.expectedOutputs ?? 1,
                );
                for (const item of matched || []) {
                    if (item?.mediaId) lane?.claimedMediaIds?.add(String(item.mediaId).toLowerCase());
                }
                return matched;
            }
            lastUnrecognized = { parsed, responsePayload };
            if (typeof capture.hasPendingResponses === "function" && capture.hasPendingResponses()) {
                continue;
            }
            // Se o 1º POST foi um RPC auxiliar que respondeu rápido antes do POST real de geração sair,
            // aguarda uma janela curta (350ms) por um 2º POST com o mesmo prompt antes de desistir.
            if (
                !graceWaitedForSecondPost &&
                typeof capture.waitForAdditionalRequest === "function" &&
                Array.isArray(capture.matchedRequests) &&
                capture.matchedRequests.length < 4 &&
                (Date.now() - (capture.armedAtMs || 0)) < 2_500
            ) {
                graceWaitedForSecondPost = true;
                const gotAnother = await capture.waitForAdditionalRequest(350);
                if (gotAnother || (typeof capture.hasPendingResponses === "function" && capture.hasPendingResponses())) {
                    continue;
                }
            }
            break;
        }
        if (!lastUnrecognized && lastFailurePayload) {
            throw new FlowPilotError("generation_failed", "flow.gen.failed");
        }
        const parsed = lastUnrecognized?.parsed ?? { reason: "unrecognized", topKeys: [] };
        const responsePayload = lastUnrecognized?.responsePayload ?? { status: 0, rawText: "", url: capture.matchedUrl };
        // Fail-closed: payload 200 OK não reconhecido -> registra diagnóstico seguro em /health.
        // Quando a correlação já foi comprovada nesta instância (sameProjectNetworkCorrelated > 0),
        // NUNCA desligamos lane.pipelineCapable (senão a cena seguinte cairia no poller cego de DOM e
        // roubaria a imagem órfã desta cena!). Apenas marcamos a raia com geração órfã pendente.
        const epUnrec = __atlasSanitizeEndpointForTelemetry(responsePayload.url || capture.matchedUrl);
        __atlasStats.lastNetworkCaptureDiag = {
            stage: "response_unrecognized",
            endpoint: epUnrec || null,
            status: responsePayload.status,
            reason: parsed.reason ?? "unrecognized",
            bodyLength: String(responsePayload.rawText || "").length,
            topKeys: parsed.topKeys ?? [],
            ...(parsed.diag ? { diag: parsed.diag } : {}),
            recordedAt: new Date().toISOString(),
        };
        __atlasStats.sameProjectPipelineFallbacks += 1;
        const correlationNeverProven = __atlasStats.sameProjectNetworkCorrelated === 0;
        if (correlationNeverProven) {
            if (lane) lane.pipelineCapable = false;
            __atlasStats.sameProjectImageConcurrency = 1;
        }
        const inFlightOnLane = lane
            ? (typeof lane.inFlightGenerations === "number" ? lane.inFlightGenerations : lane.generating)
            : 0;
        const hasPriorOrphan = Boolean(lane?.unverifiedOrphanUntilMs && lane.unverifiedOrphanUntilMs > Date.now());
        if (correlationNeverProven && (!lane || (inFlightOnLane <= 1 && !hasPriorOrphan))) {
            return await __atlasSafeImageFallbackWaitForResults(page, request, before, fallbackWaitForResults);
        }
        __atlasMarkOrphan(lane);
        throw new FlowPilotError("post_submit_uncertain", "{reason}", {
            reason: "unrecognized_network_response_while_pipelined",
        });
    } finally {
        if (heartbeatTimer) clearInterval(heartbeatTimer);
        if (capture) {
            capture.closed = true;
            capture.closeWaiters?.();
        }
        if (Array.isArray(page?.__atlasActiveImageCaptures)) {
            const idx = page.__atlasActiveImageCaptures.indexOf(capture);
            if (idx >= 0) page.__atlasActiveImageCaptures.splice(idx, 1);
        }
        page?.__atlasPendingNetCaptures?.delete?.(capture);
    }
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
    sameProjectImageConcurrency: __atlasSameProjectImageMax,
    sameProjectVideoConcurrency: __atlasSameProjectVideoMax,
    sameProjectVideoCorrelated: 0,
    sameProjectVideoFallbacks: 0,
    supportsImageEdit: true,
    supportsReferencePrewarm: false,
    referencePrewarmsSucceeded: 0,
    surgicalEditsRun: 0,
    surgicalEditsSucceeded: 0,
    surgicalEditsFailed: 0,
    requested: Number.isFinite(__atlasRequested) ? __atlasRequested : null,
    gatePatched: __atlasGatePatched,
    imagesFirstQueuePriority: true,
    videoProjectLaneIsolation: true,
    exclusiveMaxBypass: 2,
    activeImageGenerations: 0,
    peakImageGenerations: 0,
    peakSameProjectImages: 0,
    sameProjectNetworkCorrelated: 0,
    sameProjectPipelineFallbacks: 0,
    lastCorrelatedEndpoint: null,
    lastNetworkCaptureDiag: null,
    lastSubmitDiag: null,
    submitUnconfirmedSelfHealed: 0,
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
    preSubmitSelfHealed: 0,
    controlTabRecycled: 0,
    browserSessionSelfHealed: 0,
    rateLimitCooldownWaits: 0,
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
            findMs: Math.max(0, Number(entry?.findMs) || 0),
            attempts: Math.max(0, Number(entry?.attempts) || 0),
            clickTrace: entry?.clickTrace ? String(entry.clickTrace) : null,
        });
        if (ctx.timings) {
            ctx.timings.references = ctx.refStats.perRef;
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
    noteSubmitDiag(diag) {
        __atlasStats.lastSubmitDiag = diag ?? null;
    },
    noteSubmitClickOutcome(outcome) {
        const ctx = __atlasAls.getStore();
        if (ctx) ctx.submitOutcome = outcome ?? null;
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
globalThis.__atlasGetEditJobMeta = (job) => {
    if (!job) return null;
    const fromMap = globalThis.__atlasEditJobMeta?.get?.(job.id);
    if (fromMap) return fromMap;
    if (typeof job.note === "string" && job.note.startsWith("atlas-edit:")) {
        try {
            return JSON.parse(job.note.slice("atlas-edit:".length));
        } catch {
            return null;
        }
    }
    return null;
};
globalThis.__atlasFlowPilotLaneKey = (request, job) => {
    if (job && globalThis.__atlasGetEditJobMeta?.(job)) {
        return "edit:" + String(job.id);
    }
    if (!request) return "default";
    if (request.type === "download") return "dl:" + String(request.mediaId || (Date.now() + "-" + Math.random().toString(36).slice(2)));
    if (request.newProject !== undefined && request.newProject !== false) return "new";
    if (request.project) return "p:" + String(request.project);
    if (request.type === "video") return "video";
    return "default";
};
const __atlasEditTimeoutMs = Math.max(15_000, Number(process.env.ATLAS_FLOWPILOT_EDIT_TIMEOUT_MS ?? String(6 * 60_000)) || (6 * 60_000));
async function __atlasReadEditBannerFailure(page) {
    if (typeof page?.evaluate !== "function") return null;
    try {
        const text = await page.evaluate(() => {
            const nodes = document.querySelectorAll('[role="alert"], [role="status"], [aria-live]:not([aria-live="off"]), [class*="snackbar" i], [class*="toast" i]');
            const parts = [];
            for (const el of nodes) {
                if (el.closest('flow-edit-image-prompt-box, [contenteditable]')) continue;
                const t = String(el.textContent || "").trim();
                if (t) parts.push(t);
            }
            return parts.join("\n");
        });
        if (!text) return null;
        for (const p of __atlasFailurePatterns) {
            if (p.re.test(text)) return p;
        }
    } catch { /* ignore */ }
    return null;
}
async function __atlasSnapshotEditHistoryIds(page, sourceMediaId) {
    const ids = new Set();
    if (sourceMediaId) ids.add(String(sourceMediaId).trim().toLowerCase());
    if (typeof page?.evaluate !== "function") return ids;
    try {
        const list = await page.evaluate(() => {
            const out = [];
            for (const img of document.querySelectorAll('flow-editor-history-panel img[data-media-id], flow-editor-history-step-image img[data-media-id], img[data-media-id]')) {
                if (img.closest('flow-prompt-box, flow-edit-image-prompt-box, [role="dialog"], [role="menu"]')) continue;
                const mid = String(img.getAttribute("data-media-id") || "").trim();
                if (mid) out.push(mid);
            }
            return out;
        });
        for (const mid of list || []) ids.add(String(mid).trim().toLowerCase());
    } catch { /* ignore */ }
    return ids;
}
async function __atlasFindNewEditedMediaInDom(page, beforeHistoryIds) {
    if (typeof page?.evaluate !== "function") return null;
    try {
        return await page.evaluate((beforeArr) => {
            const seen = new Set(beforeArr);
            const scopes = [
                ...document.querySelectorAll('flow-editor-history-step-image img[data-media-id]'),
                ...document.querySelectorAll('flow-editor-history-panel img[data-media-id]'),
                ...document.querySelectorAll('img[data-media-id]'),
            ];
            for (const img of scopes) {
                if (img.closest('flow-prompt-box, flow-edit-image-prompt-box, [role="dialog"], [role="menu"]')) continue;
                const mid = String(img.getAttribute("data-media-id") || "").trim();
                if (!mid || seen.has(mid.toLowerCase())) continue;
                const src = String(img.src || "");
                if (!/^https?:\/\//i.test(src)) continue;
                const rect = img.getBoundingClientRect();
                if (rect.width < 24 || rect.height < 24) continue;
                return { id: mid, mediaId: mid, src };
            }
            return null;
        }, [...beforeHistoryIds]);
    } catch {
        return null;
    }
}
async function __atlasLookupEditedViewerImageSrc(page, targetMediaId) {
    if (typeof page?.evaluate !== "function") return "";
    try {
        return await page.evaluate((idLower) => {
            let bestSrc = "";
            let bestArea = 0;
            for (const img of document.querySelectorAll('img')) {
                if (img.closest('flow-prompt-box, flow-edit-image-prompt-box, [role="dialog"], [role="menu"], flow-navigation-rail-thumbnail')) continue;
                const src = String(img.src || "");
                if (!/^https?:\/\//i.test(src)) continue;
                const mid = String(img.getAttribute("data-media-id") || "").trim().toLowerCase();
                const matchesId = (idLower && mid === idLower) || (idLower && src.toLowerCase().includes(idLower));
                const rect = img.getBoundingClientRect();
                const area = rect.width * rect.height;
                if (matchesId && area >= bestArea) {
                    bestArea = area;
                    bestSrc = src;
                }
            }
            if (bestSrc) return bestSrc;
            for (const img of document.querySelectorAll('img')) {
                if (img.closest('flow-prompt-box, flow-edit-image-prompt-box, [role="dialog"], [role="menu"], flow-navigation-rail-thumbnail, flow-editor-history-panel')) continue;
                const src = String(img.src || "");
                if (!/^https?:\/\//i.test(src)) continue;
                const rect = img.getBoundingClientRect();
                const area = rect.width * rect.height;
                if (rect.width >= 200 && rect.height >= 150 && area >= bestArea) {
                    bestArea = area;
                    bestSrc = src;
                }
            }
            return bestSrc;
        }, String(targetMediaId || "").trim().toLowerCase());
    } catch {
        return "";
    }
}
async function __atlasRunSurgicalImageEdit(driver, job, request, editMeta, onProgress, onSpend) {
    __atlasStats.surgicalEditsRun += 1;
    const projectId = String(editMeta?.project || request?.project || "").trim();
    const sourceMediaId = String(editMeta?.mediaId || "").trim();
    const editPrompt = String(request?.prompt || "").trim();
    if (!projectId || !sourceMediaId || !editPrompt) {
        __atlasStats.surgicalEditsFailed += 1;
        throw new FlowPilotError("invalid_input", "flow.edit.invalidInput", { projectId, sourceMediaId });
    }
    const references = planReferences(request);
    assertFilesExist(references);
    const config = loadConfig();
    const maxAllowedCredits = jobLimit(config.maxCreditsPerJob, request?.maxCredits ?? editMeta?.maxCredits ?? 0);
    const page = await driver.session.page();
    __atlasEnsureNetworkObserver(page);
    let editCapture = null;
    try {
        const targetEditUrl = __atlasMediaUrl(projectId, sourceMediaId);
        await page.goto(targetEditUrl, { waitUntil: "domcontentloaded" });
        const editPill = page
            .locator('button.stage-action-pill')
            .filter({ hasText: /^\s*edit\b/i })
            .or(page.locator('flow-stage-action-pills button').filter({ hasText: /edit/i }))
            .first();
        const editBox = page.locator("flow-edit-image-prompt-box").first();
        const viewerReady = await editBox
            .or(editPill)
            .or(page.getByRole("button", { name: "Download media", exact: true }))
            .first()
            .waitFor({ state: "visible", timeout: 25_000 })
            .then(() => true)
            .catch(() => false);
        if (!viewerReady) {
            throw new FlowPilotError("media_not_found", "flow.download.mediaNotFound", {
                id: sourceMediaId,
                project: projectId,
            });
        }
        if (!(await editBox.isVisible().catch(() => false))) {
            await __atlasClickRobust(editPill);
            const opened = await editBox
                .waitFor({ state: "visible", timeout: 10_000 })
                .then(() => true)
                .catch(() => false);
            if (!opened) {
                throw new FlowPilotError("edit_composer_not_open", "flow.gen.failed");
            }
        }
        let modelUsed = request?.model || "Nano Banana 2.1";
        let beforeHistoryIds = new Set([sourceMediaId.toLowerCase()]);
        let beforeFailureCode = null;
        await globalThis.__atlasFlowPilotSubmitGate?.acquire?.(page);
        try {
            // Guarda fail-closed de créditos = 0 (Nano Banana 2.1) antes de qualquer clique de envio
            const settingsTrigger = editBox
                .locator('button.settings-trigger-button, button[aria-label*="Settings" i]')
                .first();
            const triggerText = ((await settingsTrigger.textContent({ timeout: 3_000 }).catch(() => "")) || "").trim();
            const editBoxText = ((await editBox.textContent({ timeout: 2_000 }).catch(() => "")) || "").trim();
            const explicitCreditMatch = /(?:use\s+)?(\d+)\s*credits?/i.exec(triggerText + " " + editBoxText);
            const explicitCost = explicitCreditMatch ? Number(explicitCreditMatch[1]) : 0;
            if (triggerText) {
                const cleanModel = triggerText.replace(/🍌/g, "").replace(/arrow_drop_down/gi, "").replace(/\s+/g, " ").trim();
                if (cleanModel) modelUsed = cleanModel;
            }
            if (maxAllowedCredits === 0) {
                const isNanoBanana = !triggerText || /nano\s*banana/i.test(triggerText);
                if (!isNanoBanana || explicitCost > 0) {
                    throw new FlowPilotError("spend_limit", "flow.gen.spendLimit", {
                        cost: explicitCost > 0 ? explicitCost : 1,
                        limit: 0,
                    });
                }
            }
            checkSpend(explicitCost, {
                maxCreditsPerJob: maxAllowedCredits,
                monthlyCreditLimit: config.monthlyCreditLimit,
            });
            if (references.ingredients.length > 0) {
                await attachReferences(page, references, {
                    acceptUploadRights: config.acceptUploadRights,
                    log: createLogger({ level: config.logLevel }),
                });
            }
            const promptBox = editBox
                .locator('div.ProseMirror[contenteditable="true"], [role="textbox"][contenteditable="true"]')
                .first();
            await promptBox.waitFor({ state: "visible", timeout: 10_000 });
            await __atlasClickRobust(promptBox);
            await page.keyboard?.press?.(process.platform === "darwin" ? "Meta+A" : "Control+A").catch(() => undefined);
            await page.keyboard?.press?.("Backspace").catch(() => undefined);
            if (typeof page.keyboard?.insertText === "function") {
                await page.keyboard.insertText(editPrompt);
            } else {
                await promptBox.fill(editPrompt);
            }
            const filledLen = ((await promptBox.innerText?.().catch(() => "")) || "").trim().length;
            if (filledLen === 0 && typeof promptBox.fill === "function") {
                await promptBox.fill(editPrompt);
            }
            beforeHistoryIds = await __atlasSnapshotEditHistoryIds(page, sourceMediaId);
            const beforeFailure = await __atlasReadEditBannerFailure(page);
            beforeFailureCode = beforeFailure?.code ?? null;
            // Arma captura passiva de rede 1:1 para o POST de edição
            if (typeof page.on === "function") {
                let dispatchedResolve;
                let responseResolve;
                const responsePromise = new Promise((resolve) => { responseResolve = resolve; });
                editCapture = {
                    jobId: job.id,
                    prompt: editPrompt,
                    matchedRequest: null,
                    matchedUrl: "",
                    requestPostData: "",
                    observedPostEndpoints: [],
                    settled: false,
                    resolvedPayload: null,
                    responsePromise,
                    onDispatched(req) {
                        dispatchedResolve?.(req);
                    },
                    settleResponse(payload) {
                        if (editCapture.settled) return;
                        editCapture.settled = true;
                        editCapture.resolvedPayload = payload;
                        page.__atlasPendingNetCaptures?.delete?.(editCapture);
                        responseResolve(payload);
                    },
                };
                page.__atlasActiveSubmitCapture = editCapture;
            }
            const submitBtn = editBox
                .locator('button.generate-icon-button[aria-label="Start generation"], flow-generate-icon-button button, button[aria-label*="Start generation" i]')
                .first();
            await submitBtn.waitFor({ state: "visible", timeout: 8_000 });
            await __atlasClickRobust(submitBtn, {
                isSubmitAction: true,
                allowDomFallback: false,
                canSafeRetrySubmit: async () => !editCapture?.matchedRequest,
            });
            recordSpend({ jobId: job.id, model: modelUsed, credits: explicitCost, at: new Date().toISOString() });
            onSpend?.(explicitCost);
            // Aguarda brevemente o dispatch de rede antes de soltar o foco
            if (editCapture && !editCapture.matchedRequest) {
                const dispatchDeadline = Date.now() + 2_500;
                while (!editCapture.matchedRequest && Date.now() < dispatchDeadline) {
                    await page.waitForTimeout(100);
                }
            }
        } finally {
            if (editCapture && page.__atlasActiveSubmitCapture === editCapture) {
                page.__atlasActiveSubmitCapture = null;
            }
            globalThis.__atlasFlowPilotSubmitGate?.release?.();
        }
        // Aguarda nova imagem gerada no editor (rede 1:1, URL /edit/<newId> ou novo step no histórico)
        const deadline = Date.now() + __atlasEditTimeoutMs;
        let resultItem = null;
        while (Date.now() < deadline && !resultItem) {
            if (page.isClosed?.()) {
                throw new FlowPilotError("lane_tab_closed", "flow.gen.failed");
            }
            if (editCapture?.settled && editCapture.resolvedPayload) {
                const payload = editCapture.resolvedPayload;
                editCapture.resolvedPayload = null;
                if (payload.ok) {
                    const parsed = __atlasParseFlowImageResponse(payload.status, payload.rawText, {
                        expectedOutputs: 1,
                        expectedPrompt: editPrompt,
                        projectId,
                        sourceMediaId,
                        beforeIds: beforeHistoryIds,
                        requestPostData: editCapture.requestPostData ?? "",
                    });
                    if (parsed.kind === "error") {
                        throw new FlowPilotError(parsed.code, parsed.key);
                    }
                    if (parsed.kind === "items" && parsed.items.length > 0) {
                        const first = parsed.items[0];
                        if (!first.mediaId || first.mediaId.toLowerCase() !== sourceMediaId.toLowerCase()) {
                            resultItem = first;
                            break;
                        }
                    }
                }
            }
            const curUrlId = __atlasEditPathRe.exec(String(page.url?.() || ""))?.[1] ?? "";
            if (curUrlId && !beforeHistoryIds.has(curUrlId.toLowerCase())) {
                const viewerSrc = await __atlasLookupEditedViewerImageSrc(page, curUrlId);
                resultItem = { id: curUrlId, mediaId: curUrlId, ...(viewerSrc ? { src: viewerSrc } : {}) };
                break;
            }
            const domNew = await __atlasFindNewEditedMediaInDom(page, beforeHistoryIds);
            if (domNew && domNew.mediaId) {
                resultItem = domNew;
                break;
            }
            const failure = await __atlasReadEditBannerFailure(page);
            if (failure && failure.code !== beforeFailureCode) {
                throw new FlowPilotError(failure.code, failure.key);
            }
            try { globalThis.__atlasTouchActiveFlowJob?.(job.id); } catch { /* noop */ }
            await page.waitForTimeout(500);
        }
        if (!resultItem) {
            throw new FlowPilotError("generation_timeout", "flow.gen.timeout", {
                minutes: Math.round(__atlasEditTimeoutMs / 60_000),
            });
        }
        // Se URL já mudou para o novo mediaId e resultItem veio sem mediaId, sincroniza
        const finalMediaId =
            resultItem.mediaId ||
            (__atlasEditPathRe.exec(String(page.url?.() || ""))?.[1] ?? "") ||
            resultItem.id;
        onProgress?.("downloading");
        const outDir = request.outDir ?? config.outputDir;
        let file = !request.upscale || request.upscale === "original"
            ? await __atlasDirectDownloadImage(page, { ...resultItem, mediaId: finalMediaId }, outDir, job.id, 1)
            : null;
        if (!file && finalMediaId) {
            file = await __atlasWithViewerFocus(page, () => downloadMedia(page, { id: projectId, name: projectId }, finalMediaId, {
                upscale: request.upscale,
                outDir,
            }));
        }
        if (!file || !file.path) {
            throw new FlowPilotError("download_failed", "flow.download.noSource");
        }
        const resolvedId = file.mediaId || finalMediaId || undefined;
        writeSummary(file.path, {
            jobId: job.id,
            request,
            model: modelUsed,
            cost: 0,
            flowUrl: String(page.url?.() || targetEditUrl),
            sourceMediaId,
            editMode: "surgical_edit",
        });
        __atlasStats.surgicalEditsSucceeded += 1;
        return {
            results: [{
                path: file.path,
                type: "image",
                ...(resolvedId ? { mediaId: resolvedId } : {}),
            }],
            credits: 0,
            modelUsed,
        };
    } catch (err) {
        __atlasStats.surgicalEditsFailed += 1;
        throw err;
    } finally {
        if (editCapture) {
            page?.__atlasPendingNetCaptures?.delete?.(editCapture);
            if (page?.__atlasActiveSubmitCapture === editCapture) {
                page.__atlasActiveSubmitCapture = null;
            }
        }
        globalThis.__atlasEditJobMeta?.delete?.(job.id);
        await __atlasDismissOverlays?.(page).catch?.(() => undefined);
        await __atlasLeaveViewer?.(page).catch?.(() => undefined);
    }
}
let __atlasGateTail = Promise.resolve();
globalThis.__atlasFlowPilotSubmitGate = {
    imageSubmitted() {
        const ctx = __atlasAls.getStore();
        __atlasLastGlobalSubmitAtMs = Date.now();
        if (!ctx || ctx.generating) return;
        ctx.generating = true;
        ctx.markInFlightStarted?.();
        if (ctx.lane) ctx.lane.lastSubmitAtMs = Date.now();
        __atlasStats.activeImageGenerations++;
        __atlasStats.peakImageGenerations = Math.max(__atlasStats.peakImageGenerations, __atlasStats.activeImageGenerations);
    },
    videoSubmitted() {
        const ctx = __atlasAls.getStore();
        __atlasLastGlobalSubmitAtMs = Date.now();
        if (ctx?.lane) ctx.lane.lastSubmitAtMs = Date.now();
        ctx?.markInFlightStarted?.();
    },
    noteRateLimited() {
        if (__atlasRateLimitCooldownMs > 0) {
            __atlasRateLimitedUntilMs = Math.max(__atlasRateLimitedUntilMs, Date.now() + __atlasRateLimitCooldownMs);
        }
    },
    async awaitSameProjectSubmitStagger() {
        const now0 = Date.now();
        if (__atlasRateLimitedUntilMs > now0) {
            __atlasStats.rateLimitCooldownWaits += 1;
            const remain = Math.min(45_000, __atlasRateLimitedUntilMs - now0);
            if (remain > 0) {
                try { globalThis.__atlasTouchActiveFlowJob?.(); } catch { /* noop */ }
                await new Promise((resolve) => setTimeout(resolve, remain));
            }
        }
        if (__atlasGlobalSubmitStaggerMs > 0 && __atlasLastGlobalSubmitAtMs > 0) {
            const globalElapsed = Date.now() - __atlasLastGlobalSubmitAtMs;
            if (globalElapsed >= 0 && globalElapsed < __atlasGlobalSubmitStaggerMs) {
                await new Promise((resolve) => setTimeout(resolve, __atlasGlobalSubmitStaggerMs - globalElapsed));
            }
        }
        const ctx = __atlasAls.getStore();
        if (!(ctx?.pipelinedImage || ctx?.pipelinedVideo) || !ctx.lane || __atlasSameProjectSubmitStaggerMs <= 0) return;
        const last = Number(ctx.lane.lastSubmitAtMs || 0);
        if (!last) return;
        const elapsed = Date.now() - last;
        if (elapsed >= 0 && elapsed < __atlasSameProjectSubmitStaggerMs) {
            await new Promise((resolve) => setTimeout(resolve, __atlasSameProjectSubmitStaggerMs - elapsed));
        }
    },
    armNetworkCapture(page, request, before, jobId) {
        const ctx = __atlasAls.getStore();
        const videoEndpointUnsupportedInSession =
            __atlasStats.sameProjectVideoCorrelated === 0 && __atlasStats.sameProjectVideoFallbacks >= 2;
        const video =
            request?.type === "video" &&
            ctx?.pipelinedVideo &&
            ctx?.lane?.videoPipelineCapable !== false &&
            !videoEndpointUnsupportedInSession;
        const image = request?.type === "image" && ctx?.pipelinedImage && ctx?.lane?.pipelineCapable !== false;
        if (!ctx || (!video && !image) || (request?.outputs != null && Number(request.outputs) !== 1)) return null;
        if (!page || typeof page.on !== "function" || (typeof page.off !== "function" && typeof page.removeListener !== "function")) {
            return null;
        }
        __atlasEnsureNetworkObserver(page);
        let dispatchedResolve;
        let responseResolve;
        const dispatchedPromise = new Promise((resolve) => { dispatchedResolve = resolve; });
        const responsePromise = new Promise((resolve) => { responseResolve = resolve; });
        const queuedPayloads = [];
        const payloadWaiters = [];
        const additionalRequestWaiters = [];
        const normPromptKey = __atlasNormalizePromptForMatch(String(request?.prompt ?? ""));
        const capture = {
            jobId,
            type: request?.type,
            prompt: String(request?.prompt ?? ""),
            normPromptKey,
            armedAtMs: Date.now(),
            closed: false,
            before,
            matchedRequest: null,
            matchedRequests: request?.type === "image" ? [] : null,
            pendingResponseCount: 0,
            matchedUrl: "",
            observedPostEndpoints: [],
            settled: false,
            responsePromise,
            onDispatched(req) {
                dispatchedResolve(req);
            },
            onMatchedAdditionalRequest() {
                while (additionalRequestWaiters.length > 0) {
                    const w = additionalRequestWaiters.shift();
                    w?.(true);
                }
            },
            closeWaiters() {
                while (additionalRequestWaiters.length > 0) {
                    const w = additionalRequestWaiters.shift();
                    w?.(false);
                }
            },
            waitForAdditionalRequest(windowMs) {
                if (queuedPayloads.length > 0 || capture.pendingResponseCount > 0) {
                    return Promise.resolve(true);
                }
                if (capture.closed) return Promise.resolve(false);
                return new Promise((resolve) => {
                    let done = false;
                    const waiter = (arrived) => {
                        if (done) return;
                        done = true;
                        clearTimeout(timer);
                        resolve(Boolean(arrived));
                    };
                    const timer = setTimeout(() => {
                        if (done) return;
                        done = true;
                        const idx = additionalRequestWaiters.indexOf(waiter);
                        if (idx >= 0) additionalRequestWaiters.splice(idx, 1);
                        resolve(false);
                    }, Math.max(20, Number(windowMs) || 350));
                    additionalRequestWaiters.push(waiter);
                });
            },
            pushResponse(payload) {
                if (capture.pendingResponseCount > 0) capture.pendingResponseCount -= 1;
                if (!capture.settled) {
                    capture.settled = true;
                    responseResolve(payload);
                }
                if (payloadWaiters.length > 0) {
                    const nextWaiter = payloadWaiters.shift();
                    nextWaiter(payload);
                } else {
                    queuedPayloads.push(payload);
                }
                if (capture.pendingResponseCount <= 0 && capture.closed && page.__atlasActiveSubmitCapture !== capture) {
                    page.__atlasPendingNetCaptures?.delete?.(capture);
                }
            },
            hasPendingResponses() {
                return queuedPayloads.length > 0 || capture.pendingResponseCount > 0;
            },
            nextResponse(timeoutMs) {
                if (queuedPayloads.length > 0) {
                    return Promise.resolve(queuedPayloads.shift());
                }
                if (capture.pendingResponseCount <= 0 && page.__atlasActiveSubmitCapture !== capture) {
                    return Promise.resolve(null);
                }
                return new Promise((resolve) => {
                    let done = false;
                    const waiter = (payload) => {
                        if (done) return;
                        done = true;
                        clearTimeout(timer);
                        resolve(payload);
                    };
                    const timer = setTimeout(() => {
                        if (done) return;
                        done = true;
                        const idx = payloadWaiters.indexOf(waiter);
                        if (idx >= 0) payloadWaiters.splice(idx, 1);
                        resolve({ ok: false, status: 0, rawText: "", errorText: "network_response_timeout" });
                    }, timeoutMs);
                    timer.unref?.();
                    payloadWaiters.push(waiter);
                });
            },
            settleResponse(payload) {
                if (capture.type === "image") {
                    capture.pushResponse(payload);
                    return;
                }
                if (capture.settled) return;
                capture.settled = true;
                page.__atlasPendingNetCaptures?.delete?.(capture);
                responseResolve(payload);
            },
            async awaitRequestDispatched() {
                try {
                    if (!capture.matchedRequest) {
                        let timer;
                        await Promise.race([
                            dispatchedPromise,
                            new Promise((resolve) => {
                                timer = setTimeout(resolve, __atlasSubmitCaptureMs);
                            }),
                        ]).finally(() => clearTimeout(timer));
                    }
                } finally {
                    if (page.__atlasActiveSubmitCapture === capture) {
                        page.__atlasActiveSubmitCapture = null;
                    }
                }
                if (!capture.matchedRequest) {
                    capture.closed = true;
                    if (Array.isArray(page.__atlasActiveImageCaptures)) {
                        const idx = page.__atlasActiveImageCaptures.indexOf(capture);
                        if (idx >= 0) page.__atlasActiveImageCaptures.splice(idx, 1);
                    }
                    __atlasStats.lastNetworkCaptureDiag = {
                        stage: "request_dispatch_timeout",
                        waitMs: __atlasSubmitCaptureMs,
                        observedPostEndpoints: capture.observedPostEndpoints,
                        recordedAt: new Date().toISOString(),
                    };
                    if (capture.type === "video") __atlasVideoFallback(ctx);
                    else {
                        __atlasStats.sameProjectPipelineFallbacks += 1;
                        if (__atlasStats.sameProjectNetworkCorrelated === 0) {
                            if (ctx.lane) ctx.lane.pipelineCapable = false;
                            __atlasStats.sameProjectImageConcurrency = 1;
                        } else if (ctx.lane) {
                            const priorUntilMs = ctx.lane.unverifiedOrphanUntilMs || 0;
                            __atlasMarkOrphan(ctx.lane);
                            ctx.selfOrphanMark = { untilMs: ctx.lane.unverifiedOrphanUntilMs, priorUntilMs };
                        }
                    }
                    return false;
                }
                return true;
            },
            isCorrelated() {
                return Boolean(capture.matchedRequest);
            },
        };
        ctx.activeSubmitCapture = capture;
        page.__atlasActiveSubmitCapture = capture;
        if (request?.type === "image") {
            if (!Array.isArray(page.__atlasActiveImageCaptures)) page.__atlasActiveImageCaptures = [];
            // Evita colisão se duas cenas distintas tiverem o mesmo prompt: a captura recém-armada assume o prompt.
            if (normPromptKey) {
                for (let i = page.__atlasActiveImageCaptures.length - 1; i >= 0; i -= 1) {
                    if (page.__atlasActiveImageCaptures[i]?.normPromptKey === normPromptKey) {
                        page.__atlasActiveImageCaptures.splice(i, 1);
                    }
                }
            }
            page.__atlasActiveImageCaptures.push(capture);
            if (page.__atlasActiveImageCaptures.length > 6) {
                page.__atlasActiveImageCaptures.shift();
            }
        }
        return capture;
    },
    releaseSameProjectSubmitLock() {
        const ctx = __atlasAls.getStore();
        ctx?.releaseSameProjectSubmitLock?.();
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
    releaseEarlyViewerFocus() {
        const ctx = __atlasAls.getStore();
        ctx?.releaseViewerFocusEarly?.();
    },
};
function __atlasLaneMap(driver) {
    if (!driver.__atlasLanes) driver.__atlasLanes = new Map();
    return driver.__atlasLanes;
}
function __atlasPrepare(page) {
    if (page.__atlasPrepared) return page;
    page.__atlasPrepared = true;
    __atlasEnsureNetworkObserver(page);
    page.setDefaultTimeout(30000);
    if (typeof page.setDefaultNavigationTimeout === "function") {
        page.setDefaultNavigationTimeout(45000);
    }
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
    driver.__atlasLanePages = lanePages;
    const __atlasIsDeadBrowserError = (err) => {
        const msg = String(err instanceof Error ? err.message : err || "");
        return /Failed to open a new tab|Target\.createTarget|Target page, context or browser has been closed|Browser has been closed|Session closed/i.test(msg);
    };
    const __atlasResetDeadBrowser = async () => {
        __atlasStats.browserSessionSelfHealed += 1;
        try {
            await session.close?.({ closeBrowser: true });
        } catch {
            /* best-effort cleanup */
        }
        try {
            session.browser = null;
        } catch {
            /* ignore */
        }
    };
    session.page = async function () {
        const ctx = __atlasAls.getStore();
        const browser = lanePages.size > 0 || ctx ? await session.attach() : null;
        if (!ctx) {
            if (lanePages.size === 0) {
                let baseControl;
                try {
                    baseControl = __atlasPrepare(await original());
                } catch (err) {
                    if (!__atlasIsDeadBrowserError(err)) throw err;
                    await __atlasResetDeadBrowser();
                    baseControl = __atlasPrepare(await original());
                }
                driver.__atlasLastControlPage = baseControl;
                return baseControl;
            }
            // Controle (selftest, saldo, modelos, projetos): nunca uma aba de geração.
            const context = browser.contexts()[0] ?? (await browser.newContext());
            const free = context.pages().filter((p) => !lanePages.has(p) && !p.isClosed());
            let page = free.find((p) => p.url().includes("flow.google.com") || p.url().includes("labs.google")) ?? free[0];
            if (!page) {
                await __atlasWaitViewerFocusIdle();
                page = await context.newPage();
            }
            const preparedControl = __atlasPrepare(page);
            driver.__atlasLastControlPage = preparedControl;
            return preparedControl;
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
        let page;
        try {
            const context = browser.contexts()[0] ?? (await browser.newContext());
            await __atlasWaitViewerFocusIdle();
            page = __atlasPrepare(await context.newPage());
        } catch (err) {
            if (lanePages.size > 0 || !__atlasIsDeadBrowserError(err)) throw err;
            await __atlasResetDeadBrowser();
            const freshBrowser = await session.attach();
            const freshContext = freshBrowser.contexts()[0] ?? (await freshBrowser.newContext());
            page = __atlasPrepare(await freshContext.newPage());
        }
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
    const maxSameProj = [...lanes.values()].reduce((acc, l) => Math.max(acc, l.generating || 0), 0);
    __atlasStats.peakSameProjectImages = Math.max(__atlasStats.peakSameProjectImages, maxSameProj);
}
function __atlasWakeLaneWaiters(lane) {
    while (lane.waiters.length > 0) {
        const head = lane.waiters[0];
        const canEnter = head.wantExclusive
            ? (lane.active === 0 && !lane.exclusive)
            : (!lane.exclusive && (head.video || lane.pipelineCapable !== false) && lane.generating < (head.video ? __atlasSameProjectVideoMax : __atlasSameProjectImageMax));
        if (!canEnter) break;
        lane.waiters.shift();
        head.resolve();
    }
}
function __atlasAcquireLaneSubmitLock(lane) {
    if (!lane.submitBusy) {
        lane.submitBusy = true;
        return Promise.resolve();
    }
    return new Promise((resolve) => {
        lane.submitWaiters.push(resolve);
    });
}
function __atlasReleaseLaneSubmitLock(lane) {
    const next = lane.submitWaiters.shift();
    if (next) {
        next();
    } else {
        lane.submitBusy = false;
    }
}
function __atlasInLane(driver, key, fn, opts = {}) {
    __atlasWrapSession(driver);
    const lanes = __atlasLaneMap(driver);
    let lane = lanes.get(key);
    if (!lane) {
        lane = {
            key,
            page: null,
            active: 0,
            generating: 0,
            inFlightGenerations: 0,
            exclusive: false,
            submitBusy: false,
            waiters: [],
            submitWaiters: [],
            claimedMediaIds: new Set(),
            claimedVideoOperations: new Set(),
            videoPipelineCapable: true,
            videoCorrelationProven: false,
            pipelineCapable: true,
            unverifiedOrphanUntilMs: 0,
            timer: null,
            lastUsedAt: 0,
        };
        lanes.set(key, lane);
    } else {
        if (!Array.isArray(lane.waiters)) lane.waiters = [];
        if (!Array.isArray(lane.submitWaiters)) lane.submitWaiters = [];
        if (!(lane.claimedMediaIds instanceof Set)) lane.claimedMediaIds = new Set();
        if (!(lane.claimedVideoOperations instanceof Set)) lane.claimedVideoOperations = new Set();
        if (typeof lane.generating !== "number") lane.generating = 0;
        if (typeof lane.inFlightGenerations !== "number") lane.inFlightGenerations = 0;
        if (typeof lane.exclusive !== "boolean") lane.exclusive = false;
        if (typeof lane.submitBusy !== "boolean") lane.submitBusy = false;
        if (typeof lane.pipelineCapable !== "boolean") lane.pipelineCapable = true;
    }
    const wantPipelinedImage =
        opts.pipelinedImage === true &&
        __atlasSameProjectImageMax > 1 &&
        lane.pipelineCapable !== false &&
        typeof key === "string" &&
        key.startsWith("p:");
    const wantPipelinedVideo = opts.pipelinedVideo === true && __atlasSameProjectVideoMax > 1 &&
        typeof key === "string" && key.startsWith("p:");
    const wantExclusive = !wantPipelinedImage && !wantPipelinedVideo;
    const laneLimit = wantPipelinedVideo ? __atlasSameProjectVideoMax : __atlasSameProjectImageMax;
    const enterLane = () => {
        const canEnterNow = wantExclusive
            ? (lane.waiters.length === 0 && lane.active === 0 && !lane.exclusive)
            : (lane.waiters.length === 0 && !lane.exclusive && (wantPipelinedVideo || lane.pipelineCapable !== false) && lane.generating < laneLimit);
        if (canEnterNow) return Promise.resolve();
        return new Promise((resolve) => {
            lane.waiters.push({ wantExclusive, video: wantPipelinedVideo, resolve });
        });
    };
    const laneQueuedAtMs = Date.now();
    return enterLane().then(async () => {
        lane.active += 1;
        if (wantExclusive) lane.exclusive = true;
        else lane.generating += 1;
        if (lane.timer) { clearTimeout(lane.timer); lane.timer = null; }
        __atlasRefreshActive(lanes);
        __atlasStats.jobsRun += 1;
        let genSlotReleased = false;
        let inFlightStarted = false;
        let inFlightReleased = false;
        const markInFlightStarted = () => {
            if (inFlightStarted || inFlightReleased) return;
            inFlightStarted = true;
            lane.inFlightGenerations = (lane.inFlightGenerations || 0) + 1;
        };
        const releaseInFlight = () => {
            if (!inFlightStarted || inFlightReleased) return;
            inFlightReleased = true;
            lane.inFlightGenerations = Math.max(0, (lane.inFlightGenerations || 0) - 1);
        };
        const markGenerationDone = () => {
            releaseInFlight();
            if (genSlotReleased || wantExclusive) return;
            genSlotReleased = true;
            lane.generating = Math.max(0, lane.generating - 1);
            __atlasRefreshActive(lanes);
            __atlasWakeLaneWaiters(lane);
        };
        await __atlasAcquireLaneSubmitLock(lane);
        if (opts.image === true && !wantPipelinedImage) await __atlasWaitLaneOrphan(lane, opts.jobId);
        // Espera pela vez no mesmo projeto: não entra em totalMs e explica o tempo "sumido" entre imagens.
        const laneWaitMs = Date.now() - laneQueuedAtMs;
        let submitLockReleased = false;
        const releaseSameProjectSubmitLock = () => {
            if (submitLockReleased) return;
            submitLockReleased = true;
            __atlasReleaseLaneSubmitLock(lane);
        };
        const ctx = {
            key,
            driver,
            lane,
            pipelinedImage: wantPipelinedImage,
            pipelinedVideo: wantPipelinedVideo,
            page: lane.page && !lane.page.isClosed?.() ? lane.page : null,
            startedAtMs: Date.now(),
            timings: {
                laneWaitMs,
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
            activeSubmitCapture: null,
            downloadPage: null,
            markInFlightStarted,
            markGenerationDone,
            releaseSameProjectSubmitLock,
            detachDownload() {
                if (!lane.page || ctx.downloadPage || lane.active > 1) return;
                ctx.downloadPage = lane.page;
                lane.page = null;
                releaseSameProjectSubmitLock();
            },
        };
        let __atlasJobOk = false;
        try {
            if (opts.pipelinedVideo === true && (lane.videoUncertain || driver.__atlasUncertainVideoLanes?.has(key))) {
                throw new FlowPilotError("video_lane_uncertain", "flow.gen.failedAfterSubmit");
            }
            const out = await __atlasAls.run(ctx, fn);
            __atlasJobOk = true;
            return out;
        }
        finally {
            if (ctx.activeSubmitCapture) {
                ctx.activeSubmitCapture.closed = true;
                ctx.activeSubmitCapture.closeWaiters?.();
                if (ctx.page && ctx.page.__atlasActiveSubmitCapture === ctx.activeSubmitCapture) {
                    ctx.page.__atlasActiveSubmitCapture = null;
                }
                if (Array.isArray(ctx.page?.__atlasActiveImageCaptures)) {
                    const idx = ctx.page.__atlasActiveImageCaptures.indexOf(ctx.activeSubmitCapture);
                    if (idx >= 0) ctx.page.__atlasActiveImageCaptures.splice(idx, 1);
                }
            }
            if (!__atlasJobOk && ctx.generating && !ctx.explicitProviderReject) {
                __atlasMarkOrphan(lane);
            }
            if (ctx.gateRelease) { const r = ctx.gateRelease; ctx.gateRelease = null; r(); }
            releaseSameProjectSubmitLock();
            if (ctx.generating) __atlasStats.activeImageGenerations--;
            markGenerationDone();
            if (opts.referencePrewarm === true) { /* não contabiliza upload como geração */ }
            else if (typeof ctx.downloadStartedAtMs === "number") {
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
            lane.active -= 1;
            if (wantExclusive) lane.exclusive = false;
            lane.lastUsedAt = Date.now();
            __atlasRefreshActive(lanes);
            __atlasWakeLaneWaiters(lane);
            if (key.startsWith("dl:") || key.startsWith("edit:")) {
                lanes.delete(key);
                if (lane.page && !lane.page.isClosed()) await lane.page.close().catch(() => undefined);
            } else if (lane.active === 0 && lane.waiters.length === 0) {
                lane.timer = setTimeout(() => {
                    if (lane.active > 0 || lane.waiters.length > 0) return;
                    lanes.delete(key);
                    if (lane.page && !lane.page.isClosed()) lane.page.close().catch(() => undefined);
                }, __atlasLaneIdleMs);
            }
            lane.timer?.unref?.();
        }
    });
}
function __atlasIsRetryablePreSubmitError(err) {
    if (!err) return false;
    const code = String(err.code || "").trim().toLowerCase();
    const nonRetryableCodes = new Set([
        "signed_out",
        "credits_over_job_limit",
        "credits_over_monthly_limit",
        "spend_limit",
        "option_not_available",
        "upload_rights_not_accepted",
        "agent_mode_on",
        "project_not_found",
        "invalid_input",
        "file_not_found",
        "post_submit_uncertain",
        "post_submit_failed",
    ]);
    if (code && nonRetryableCodes.has(code)) return false;
    const msg = String(err instanceof Error ? err.message : err);
    if (/duplicate reference|not found on disk|ENOENT|signed_out|spend_limit|credits_over|upload_rights_not_accepted|option_not_available|agent_mode_on/i.test(msg)) {
        return false;
    }
    return Boolean(
        code === "settings_not_open" ||
        code === "model_menu_not_open" ||
        code === "references_not_attached" ||
        code === "submit_not_ready" ||
        code === "submit_click_not_received" ||
        code === "cdp_evaluate_timeout" ||
        code === "project_not_opened" ||
        code === "project_not_renamed" ||
        code === "lane_tab_closed" ||
        /timeout|timed?\s*out|filechooser|detached|navigation|intercepts pointer|element is not stable|target page.*closed/i.test(msg)
    );
}
const __atlasOrigRunJobProto = RealFlowDriver.prototype.runJob;
if (typeof __atlasOrigRunJobProto === "function") {
    RealFlowDriver.prototype.runJob = async function (job, request, onProgress, onSpend) {
        let activeRequest = request;
        for (let preAttempt = 1; preAttempt <= 2; preAttempt += 1) {
            if (job) job.__atlasSubmitInvoked = false;
            try {
                if (activeRequest?.newProject !== undefined) {
                    await __atlasWaitViewerFocusIdle(15_000).catch(() => undefined);
                }
                return await __atlasOrigRunJobProto.call(this, job, activeRequest, onProgress, onSpend);
            } catch (err) {
                const errCode = String(err?.code || "").trim().toLowerCase();
                const errMsg = String(err instanceof Error ? err.message : err);
                if (errCode === "rate_limited" || /rate_limited|unusual activity|too many requests/i.test(errMsg)) {
                    globalThis.__atlasFlowPilotSubmitGate?.noteRateLimited?.();
                }
                // Segurança absoluta: só faz self-heal se submitGeneration() AINDA NÃO foi invocado (0 créditos gastos).
                if (preAttempt >= 2 || job?.__atlasSubmitInvoked === true || !__atlasIsRetryablePreSubmitError(err)) {
                    throw err;
                }
                __atlasStats.preSubmitSelfHealed += 1;
                globalThis.__atlasFlowPilotSubmitGate?.release?.();
                const ctx = __atlasAls.getStore();
                const page = ctx?.page ?? null;
                if (page && !page.isClosed?.()) {
                    await __atlasDismissOverlays?.(page).catch?.(() => undefined);
                    // Se newProject já criou o projeto no Flow antes da falha pré-envio, reaproveita o UUID criado
                    // para JAMAIS duplicar projetos no Google Flow.
                    try {
                        const curUrl = String(page.url?.() || "");
                        const createdId = PROJECT_PATH_RE.exec(new URL(curUrl).pathname)?.[1];
                        if (createdId && activeRequest?.newProject !== undefined) {
                            activeRequest = { ...activeRequest, project: createdId, newProject: undefined };
                        } else if (createdId && typeof page.reload === "function") {
                            await page.reload({ waitUntil: "domcontentloaded", timeout: 45000 }).catch(() => undefined);
                        }
                    } catch { /* ignore URL check */ }
                }
                const retryPauseMs = process.env.VITEST === "true" ? 20 : 1_200;
                await new Promise((resolve) => setTimeout(resolve, retryPauseMs));
            }
        }
    };
}
if (__atlasMax > 1) {
    const __atlasOrigOnPage = RealFlowDriver.prototype.onPage;
    if (typeof __atlasOrigOnPage === "function") {
        RealFlowDriver.prototype.onPage = function (fn) {
            // Garante rastreamento de __atlasLastControlPage já na 1ª operação de controle no boot (antes do 1º job).
            __atlasWrapSession(this);
            const effectiveTimeoutMs =
                typeof this.__atlasNextControlTimeoutMs === "number" &&
                Number.isFinite(this.__atlasNextControlTimeoutMs) &&
                this.__atlasNextControlTimeoutMs >= 50
                    ? this.__atlasNextControlTimeoutMs
                    : __atlasControlOpTimeoutMs;
            this.__atlasNextControlTimeoutMs = null;
            return __atlasOrigOnPage.call(this, () => {
                let timer;
                let timedOut = false;
                return Promise.race([
                    Promise.resolve().then(fn),
                    new Promise((_, reject) => {
                        timer = setTimeout(() => {
                            timedOut = true;
                            // Recicla a aba de controle travada ANTES de liberar this.turn, impedindo que a próxima
                            // operação de controle colida com navegação/cliques fantasmas na mesma aba!
                            let hungPage = this.__atlasLastControlPage;
                            this.__atlasLastControlPage = null;
                            if (!hungPage || hungPage.isClosed?.()) {
                                try {
                                    const lanePages = this.__atlasLanePages;
                                    const browser = this.session?.browser;
                                    const ctxPages = browser?.contexts?.()?.[0]?.pages?.() ?? [];
                                    hungPage = ctxPages.find((p) => (!lanePages || !lanePages.has(p)) && !p.isClosed?.()) ?? null;
                                } catch {
                                    hungPage = null;
                                }
                            }
                            if (hungPage && !hungPage.isClosed?.() && typeof hungPage.close === "function") {
                                __atlasStats.controlTabRecycled += 1;
                                // NUNCA feche a última aba aberta do Chrome sem antes abrir uma substituta:
                                // no Windows, fechar a única aba destrói a janela mantendo chrome.exe zumbi e causa
                                // "Target.createTarget: Failed to open a new tab" em todas as chamadas seguintes!
                                const recycleHungPage = async () => {
                                    try {
                                        const browser = this.session?.browser;
                                        const ctx0 = browser?.contexts?.()?.[0];
                                        const livePages = (ctx0?.pages?.() ?? []).filter((p) => !p.isClosed?.());
                                        if (livePages.length <= 1 && ctx0 && typeof ctx0.newPage === "function") {
                                            const replacement = await ctx0.newPage().catch(() => null);
                                            if (!replacement) {
                                                // Janela já degradada: reseta a sessão inteira se nenhuma raia estiver ativa.
                                                if (!this.__atlasLanePages || this.__atlasLanePages.size === 0) {
                                                    await this.session?.close?.({ closeBrowser: true }).catch(() => undefined);
                                                    if (this.session) this.session.browser = null;
                                                }
                                                return;
                                            }
                                        }
                                        await hungPage.close().catch(() => undefined);
                                    } catch {
                                        /* best-effort recycle */
                                    }
                                };
                                void recycleHungPage();
                            }
                            const err = new Error("FlowPilot control operation timed out after " + effectiveTimeoutMs + "ms");
                            err.code = "control_op_timeout";
                            reject(err);
                        }, effectiveTimeoutMs);
                    }),
                ]).finally(() => {
                    clearTimeout(timer);
                    void timedOut;
                });
            });
        };
    }
    const __atlasOrigAsJob = RealFlowDriver.prototype.asJob;
    RealFlowDriver.prototype.asJob = function (fn) {
        // Dentro de uma raia a aba é exclusiva dela: não marca "running" nem disputa a aba de controle.
        if (__atlasAls.getStore()) return fn();
        return __atlasOrigAsJob.call(this, fn);
    };
    // Upload antecipado exclusivamente pela interface do Flow; jamais chama submitGeneration.
    if (__atlasGatePatched && typeof attachReferences === "function" &&
        typeof ensureClassicComposer === "function" && typeof clearComposer === "function" &&
        typeof createLogger === "function" && typeof RealFlowDriver.prototype.openProjectFor === "function") {
        __atlasStats.supportsReferencePrewarm = true;
        RealFlowDriver.prototype.__atlasPrepareReferences = async function (project, ingredients) {
            if (typeof project !== "string" || !/^[A-Za-z0-9-]{1,128}$/.test(project) ||
                !Array.isArray(ingredients) || ingredients.length < 1 || ingredients.length > 4 ||
                !ingredients.every(file => typeof file === "string" && __atlasPath.isAbsolute(file) &&
                   [".png", ".jpg", ".jpeg", ".webp"].includes(__atlasPath.extname(file).toLowerCase()) &&
                   __atlasFs.statSync(file, { throwIfNoEntry: false })?.isFile())) {
                return { prepared: false, reason: "invalid_files" };
            }
            if ([...__atlasLaneMap(this).values()].some(lane => lane.active > 0 || lane.waiters.length > 0)) {
                return { prepared: false, reason: "busy" };
            }
            return __atlasInLane(this, "p:" + project, async () => {
                const page = await this.session.page();
                const gate = globalThis.__atlasFlowPilotSubmitGate;
                await gate.acquire(page);
                try {
                    await this.openProjectFor(page, project, undefined);
                    const pathname = new URL(page.url()).pathname;
                    if (pathname.split("/").filter(Boolean).slice(-2).join("/") !== "project/" + project)
                        return { prepared: false, reason: "project_unconfirmed" };
                    await ensureClassicComposer(page);
                    await clearComposer(page);
                    try {
                        await attachReferences(page, { frames: [], ingredients, characters: [] }, {
                            acceptUploadRights: true,
                            log: createLogger({ level: "warn" }),
                        });
                    } finally {
                        await clearComposer(page);
                    }
                    __atlasStats.referencePrewarmsSucceeded++;
                    return { prepared: true, count: ingredients.length };
                } finally {
                    gate.release();
                }
            }, { referencePrewarm: true });
        };
    }
    const __atlasOrigRun = RealFlowDriver.prototype.run;
    RealFlowDriver.prototype.run = function (job, onProgress, onSpend) {
        const editMeta = globalThis.__atlasGetEditJobMeta?.(job);
        const key = globalThis.__atlasFlowPilotLaneKey(job.request, job);
        if (editMeta) {
            return __atlasInLane(
                this,
                key,
                () => __atlasRunSurgicalImageEdit(this, job, job.request, editMeta, onProgress, onSpend),
                { pipelinedImage: false },
            );
        }
        const pipelinedImage =
            job?.request?.type === "image" &&
            typeof key === "string" &&
            key.startsWith("p:") &&
            (job.request.outputs == null || Number(job.request.outputs) === 1);
        const pipelinedVideo = job?.request?.type === "video" && typeof key === "string" &&
            key.startsWith("p:") && (job.request.outputs == null || Number(job.request.outputs) === 1);
        globalThis.__atlasFlowPilotCanPipelineVideoProject = (laneKey) => {
            const laneObj = this.__atlasLanes?.get?.(laneKey);
            return laneObj ? laneObj.videoPipelineCapable !== false : true;
        };
        globalThis.__atlasFlowPilotCanPipelineProject = (laneKey) => {
            const laneObj = this.__atlasLanes?.get?.(laneKey);
            return laneObj ? laneObj.pipelineCapable !== false : true;
        };
        return __atlasInLane(this, key, () => __atlasOrigRun.call(this, job, (status, receipt) => {
            const ctx = __atlasAls.getStore();
            if (status === "downloading") {
                if (ctx?.generating) {
                    ctx.generating = false;
                    __atlasStats.activeImageGenerations--;
                }
                ctx?.markGenerationDone?.();
            }
            onProgress?.(status, receipt);
        }, onSpend), { pipelinedImage, pipelinedVideo, image: job?.request?.type === "image", jobId: job?.id });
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
    const __atlasOrigListProjects = RealFlowDriver.prototype.listProjects;
    if (typeof __atlasOrigListProjects === "function") {
        RealFlowDriver.prototype.listProjects = async function () {
            const ttlMs = __atlasLaneOpen(this) ? 45_000 : 15_000;
            if (this.__atlasProjectsCache && Date.now() - this.__atlasProjectsCache.at < ttlMs) {
                return this.__atlasProjectsCache.list;
            }
            if (this.__atlasProjectsInFlight) {
                return this.__atlasProjectsInFlight;
            }
            const p = Promise.resolve()
                .then(() => __atlasOrigListProjects.call(this))
                .then((list) => {
                    if (Array.isArray(list)) {
                        this.__atlasProjectsCache = { at: Date.now(), list };
                    }
                    return list;
                })
                .finally(() => {
                    if (this.__atlasProjectsInFlight === p) this.__atlasProjectsInFlight = null;
                });
            this.__atlasProjectsInFlight = p;
            return p;
        };
    }
    const __atlasOrigDoctor = RealFlowDriver.prototype.doctor;
    if (typeof __atlasOrigDoctor === "function") {
        RealFlowDriver.prototype.doctor = async function () {
            if (__atlasLaneOpen(this) && this.signedIn === true) {
                const status = await this.session.status().catch(() => ({
                    chromeRunning: true,
                    connected: true,
                    signedIn: true,
                    profileDir: this.session?.profileDir ?? null,
                    message: "Chrome connected (active lanes).",
                }));
                return { ...status, signedIn: true };
            }
            if (this.__atlasDoctorInFlight) return this.__atlasDoctorInFlight;
            const p = Promise.resolve()
                .then(() => __atlasOrigDoctor.call(this))
                .finally(() => {
                    if (this.__atlasDoctorInFlight === p) this.__atlasDoctorInFlight = null;
                });
            this.__atlasDoctorInFlight = p;
            return p;
        };
    }
    const __atlasOrigSelftest = RealFlowDriver.prototype.selftest;
    RealFlowDriver.prototype.selftest = async function () {
        if (__atlasLaneOpen(this)) throw this.busy();
        return __atlasOrigSelftest.call(this);
    };
    const __atlasOrigDeleteProject = RealFlowDriver.prototype.deleteProject;
    RealFlowDriver.prototype.deleteProject = async function (ref) {
        if (__atlasLaneOpen(this)) throw this.busy();
        this.__atlasProjectsCache = null;
        return __atlasOrigDeleteProject.call(this, ref);
    };
    const __atlasOrigReadModels = RealFlowDriver.prototype.readModels;
    const __atlasOrigListModels = RealFlowDriver.prototype.listModels;
    RealFlowDriver.prototype.listModels = async function () {
        if (this.models && Date.now() - this.models.at < MODEL_CACHE_MS) return this.models.list;
        if (this.__atlasModelsInFlight) return this.__atlasModelsInFlight;
        if (!__atlasLaneOpen(this)) {
            // No boot frio (abrir Chrome + Home + projeto + iterar 7 modelos), 55s interrompia discoverModels
            // antes de concluir e disparava tempestade de timeouts; dá margem realista sem violar overrides de teste.
            const hasExplicitControlOverride = Boolean(process.env.ATLAS_FLOWPILOT_CONTROL_TIMEOUT_MS);
            const coldModelsTimeoutMs = hasExplicitControlOverride
                ? __atlasControlOpTimeoutMs
                : Math.max(__atlasControlOpTimeoutMs, __atlasModelsTimeoutMs + 35_000);
            const p = Promise.resolve()
                .then(() => {
                    if (this.running) {
                        if (this.models) return this.models.list;
                        throw this.busy();
                    }
                    this.__atlasNextControlTimeoutMs = coldModelsTimeoutMs;
                    if (typeof __atlasOrigReadModels === "function") {
                        return this.onPage(() => __atlasOrigReadModels.call(this));
                    }
                    return __atlasOrigListModels.call(this);
                })
                .finally(() => {
                    if (this.__atlasModelsInFlight === p) this.__atlasModelsInFlight = null;
                });
            this.__atlasModelsInFlight = p;
            return p;
        }
        // Só consulta /models em uma raia realmente OCIOSA (active === 0); nunca enfileira atrás de uma raia
        // gerando ou travada (evita tempestade de timeouts de 60s em /models). Se houver cache prévio, devolve-o sem bloquear.
        const idleLane = [...this.__atlasLanes.values()]
            .filter((l) => l.page && !l.page.isClosed() && l.active === 0)
            .sort((a, b) => b.lastUsedAt - a.lastUsedAt)[0];
        if (!idleLane) {
            if (this.models) return this.models.list;
            throw this.busy();
        }
        const p = __atlasInLane(this, idleLane.key, async () => {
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
        }).finally(() => {
            if (this.__atlasModelsInFlight === p) this.__atlasModelsInFlight = null;
        });
        this.__atlasModelsInFlight = p;
        return p;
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
    if (typeof __atlasOrigReadModels === "function") {
        RealFlowDriver.prototype.readModels = async function () {
            if (this.models && Date.now() - this.models.at < MODEL_CACHE_MS) return this.models.list;
            if (__atlasLaneOpen(this)) return this.listModels();
            // readModels() só é chamado de dentro de this.onPage (listModels ou doctor):
            // nunca deve aguardar __atlasModelsInFlight, pois causaria deadlock de self-await / inversão com this.turn.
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
} else {
    const __atlasOrigRunSingle = RealFlowDriver.prototype.run;
    RealFlowDriver.prototype.run = function (job, onProgress, onSpend) {
        const editMeta = globalThis.__atlasGetEditJobMeta?.(job);
        if (editMeta) {
            return this.asJob(() => __atlasRunSurgicalImageEdit(this, job, job.request, editMeta, onProgress, onSpend));
        }
        return __atlasOrigRunSingle.call(this, job, onProgress, onSpend);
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
const __atlasMaxConcurrentVideos = Math.max(1, Math.min(__atlasQMax, Math.min(3, Math.floor(Number(process.env.ATLAS_FLOWPILOT_MAX_CONCURRENT_VIDEOS ?? "3") || 1))));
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
        const queuedList = typeof this.store.listQueued === "function"
            ? this.store.listQueued()
            : this.store.list().filter((j) => j.status === "queued");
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
            if (meta.lane) this.__atlasActiveDownloadLanes?.delete(meta.lane);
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
            this.__atlasActiveDownloadLanes = new Set();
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
        const queued = typeof this.store.listQueued === "function"
            ? this.store.listQueued()
            : this.store.list().reverse().filter((j) => j.status === "queued");
        const queuedIds = new Set(queued.map((j) => j.id));
        for (const wid of [...this.__atlasExclusiveWaiters.keys()]) {
            if (!queuedIds.has(wid)) this.__atlasExclusiveWaiters.delete(wid);
        }
        // Passo 1: jobs de download/recuperação (type "download") rodam em pool próprio isolado:
        // - Quando há gerações ativas OU aguardando na fila, limita downloads em segundo plano a 1 simultâneo (prioridade total à criação).
        // - Nunca roda dois downloads simultâneos para o MESMO mediaId (elimina colisão/fechamento de aba).
        const hasQueuedGeneration = queued.some((j) => !__atlasDownloadLane(laneOf(j.request, j)));
        const maxConcurrentDownloads = (this.__atlasActive.size > 0 || hasQueuedGeneration) ? 1 : 2;
        for (const next of queued) {
            if (this.stopped || this.__atlasActiveDownloads.size >= maxConcurrentDownloads) break;
            const lane = laneOf(next.request, next);
            if (!__atlasDownloadLane(lane) || this.__atlasActiveDownloads.has(next.id)) continue;
            if (this.__atlasActiveDownloadLanes.has(lane)) continue;
            this.__atlasActiveDownloads.add(next.id);
            this.__atlasActiveDownloadLanes.add(lane);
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
                this.__atlasActiveDownloadLanes.delete(lane);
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
        // Passo 2: gerações em raias por projeto com pipeline paralelo de imagens no mesmo projeto
        // (até sameProjectImageMax quando suportado com correlação 1:1) e isolamento estrito de vídeos/exclusivos.
        const laneCounts = new Map();
        const laneHasVideo = new Set();
        const laneHasExclusive = new Set();
        for (const [activeId, activeLane] of this.__atlasActive.entries()) {
            laneCounts.set(activeLane, (laneCounts.get(activeLane) || 0) + 1);
            const activeMeta = this.__atlasActiveMeta.get(activeId);
            if (activeMeta?.type === "video" || activeLane === "video") {
                laneHasVideo.add(activeLane);
            }
            if (activeMeta?.exclusiveOnLane) {
                laneHasExclusive.add(activeLane);
            }
        }
        const sameProjectImageMax = Math.max(
            1,
            Math.min(
                max,
                Math.floor(Number(globalThis.__atlasFlowPilotConcurrency?.sameProjectImageConcurrency ?? 1)) || 1,
            ),
        );
        const sameProjectVideoMax = Math.max(1, Math.min(max, __atlasMaxConcurrentVideos,
            Math.floor(Number(globalThis.__atlasFlowPilotConcurrency?.sameProjectVideoConcurrency ?? 1)) || 1));
        const canAcceptOnLane = (req, lane) => {
            const count = laneCounts.get(lane) || 0;
            if (count === 0) return true;
            if (req?.type === "video") {
                return typeof lane === "string" && lane.startsWith("p:") &&
                    (req.outputs == null || Number(req.outputs) === 1) &&
                    laneHasVideo.has(lane) && !laneHasExclusive.has(lane) &&
                    count < sameProjectVideoMax && globalThis.__atlasFlowPilotCanPipelineVideoProject?.(lane) !== false;
            }
            const isPipelinedImage =
                req?.type === "image" &&
                typeof lane === "string" &&
                lane.startsWith("p:") &&
                (req?.outputs == null || Number(req.outputs) === 1);
            if (!isPipelinedImage) return false;
            if (sameProjectImageMax <= 1) return false;
            if (laneHasVideo.has(lane) || laneHasExclusive.has(lane)) return false;
            if (globalThis.__atlasFlowPilotCanPipelineProject?.(lane) === false) return false;
            return count < sameProjectImageMax;
        };
        const exclusiveRunning = [...laneCounts.keys()].some(__atlasExclusiveLane);
        let activeVideos = [...this.__atlasActiveMeta.values()].filter((m) => m.type === "video").length;
        let exclusiveDrainBlocking = false;
        const hasEligibleNonExclusiveImage = queued.some((cand) => {
            const candLane = laneOf(cand.request, cand);
            return cand.request?.type !== "video" && !__atlasDownloadLane(candLane) && !__atlasExclusiveLane(candLane) && canAcceptOnLane(cand.request, candLane);
        });
        const deferredProjectVideos = [];
        const startGenJob = (next, lane) => {
            const isVideo = next.request?.type === "video" || lane === "video";
            const isPipelinedImage =
                !isVideo &&
                next.request?.type === "image" &&
                typeof lane === "string" &&
                lane.startsWith("p:") &&
                (next.request?.outputs == null || Number(next.request.outputs) === 1) &&
                sameProjectImageMax > 1;
            const isPipelinedVideo = isVideo && lane.startsWith("p:") &&
                (next.request?.outputs == null || Number(next.request.outputs) === 1) && sameProjectVideoMax > 1;
            const exclusiveOnLane = !isPipelinedImage && !isPipelinedVideo;
            laneCounts.set(lane, (laneCounts.get(lane) || 0) + 1);
            if (isVideo) laneHasVideo.add(lane);
            if (exclusiveOnLane) laneHasExclusive.add(lane);
            this.__atlasActive.set(next.id, lane);
            if (isVideo) activeVideos += 1;
            const jobMeta = {
                id: next.id,
                lane,
                type: next.request?.type ?? (lane === "video" ? "video" : "image"),
                exclusiveOnLane,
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
            const lane = laneOf(next.request, next);
            if (__atlasDownloadLane(lane)) continue;
            if (!canAcceptOnLane(next.request, lane)) continue;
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
                if (!canAcceptOnLane(item.next.request, item.lane)) continue;
                this.__atlasExclusiveWaiters.delete(item.next.id);
                startGenJob(item.next, item.lane);
            }
        }
        this.processing = this.__atlasRunning.size > 0 ? Promise.allSettled([...this.__atlasRunning]).then(() => undefined) : undefined;
        this.__atlasSyncHealthStats();
    };
} else {
    // Mesmo em modo de 1 raia, elimina a corrida de microtask do queue.js original:
    // se enqueue() chega enquanto loop() está encerrando (this.processing ainda truthy),
    // re-agenda automaticamente ao término para nenhum job ficar órfão em queued.
    const __atlasOrigSchedule1 = JobQueue.prototype.schedule;
    JobQueue.prototype.schedule = function () {
        if (this.stopped) return;
        if (this.processing) {
            this.__atlasRescheduleAfterLoop = true;
            return;
        }
        __atlasOrigSchedule1.call(this);
        if (this.processing) {
            this.processing = this.processing.finally(() => {
                if (this.__atlasRescheduleAfterLoop && !this.stopped) {
                    this.__atlasRescheduleAfterLoop = false;
                    setImmediate(() => this.schedule());
                }
            });
        }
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
      () => `        await globalThis.__atlasFlowPilotSubmitGate?.awaitSameProjectSubmitStagger?.();
        const __atlasSubmitCapture = globalThis.__atlasFlowPilotSubmitGate?.armNetworkCapture?.(page, request, before, job.id) ?? null;
        __atlasEnsureNetworkObserver(page);
        const __atlasNonTelPostBefore = Number(page?.__atlasLastNonTelemetryPostAtMs || 0);
        const __atlasPreSubCtx = __atlasAls.getStore();
        if (__atlasPreSubCtx) __atlasPreSubCtx.submitOutcome = null;
        if (job) job.__atlasSubmitInvoked = true;
${GATE_RELEASE_SNIPPET}        const __atlasSubOutcome = __atlasPreSubCtx?.submitOutcome ?? null;
        if (__atlasSubOutcome?.usedForceFallback === true && __atlasSubOutcome?.confirmed === false && !__atlasSubOutcome?.hadClickError && page?.__atlasNetObserverInstalled) {
            const __atlasProofWaitMs = Math.min(__atlasSubmitCaptureMs, process.env.VITEST === "true" ? 150 : 1_800);
            const __atlasProofDeadline = Date.now() + __atlasProofWaitMs;
            while (Date.now() < __atlasProofDeadline) {
                if (__atlasSubmitCapture?.isCorrelated?.() || Number(page.__atlasLastNonTelemetryPostAtMs || 0) > __atlasNonTelPostBefore) {
                    break;
                }
                await page.waitForTimeout?.(Math.min(150, Math.max(20, __atlasProofDeadline - Date.now()))).catch?.(() => undefined);
            }
            const __atlasNoPostSent = !__atlasSubmitCapture?.isCorrelated?.() && Number(page.__atlasLastNonTelemetryPostAtMs || 0) <= __atlasNonTelPostBefore;
            const __atlasStillIntact = __atlasNoPostSent && typeof __atlasSubOutcome.verifyStillNotSubmitted === "function"
                ? await __atlasSubOutcome.verifyStillNotSubmitted().catch(() => false)
                : false;
            if (__atlasNoPostSent && __atlasStillIntact) {
                if (__atlasSubmitCapture) {
                    __atlasSubmitCapture.closed = true;
                    __atlasSubmitCapture.closeWaiters?.();
                    if (page.__atlasActiveSubmitCapture === __atlasSubmitCapture) page.__atlasActiveSubmitCapture = null;
                    if (Array.isArray(page.__atlasActiveImageCaptures)) {
                        const __idx = page.__atlasActiveImageCaptures.indexOf(__atlasSubmitCapture);
                        if (__idx >= 0) page.__atlasActiveImageCaptures.splice(__idx, 1);
                    }
                }
                globalThis.__atlasFlowPilotSubmitGate?.release();
                if (job) job.__atlasSubmitInvoked = false;
                __atlasStats.submitUnconfirmedSelfHealed += 1;
                throw new FlowPilotError("submit_click_not_received", "flow.gen.submitNotReady");
            }
        }
        const __atlasSubmittedAt = new Date().toISOString();
        if (typeof __atlasTSubmit0 === "number") globalThis.__atlasFlowPilotStage?.endStage?.("submitMs", Date.now() - __atlasTSubmit0);
        if (typeof __atlasPreSubmitT0 === "number") globalThis.__atlasFlowPilotStage?.endStage?.("preSubmitTotalMs", Date.now() - __atlasPreSubmitT0);
        if (request.type === "image") globalThis.__atlasFlowPilotSubmitGate?.imageSubmitted();
        else if (request.type === "video") globalThis.__atlasFlowPilotSubmitGate?.videoSubmitted();
        globalThis.__atlasFlowPilotSubmitGate?.release();
        if (__atlasSubmitCapture) {
            await __atlasSubmitCapture.awaitRequestDispatched();
        }
        if (request.type === "image" && __atlasSubmitCapture?.isCorrelated?.() && (globalThis.__atlasFlowPilotConcurrency?.sameProjectNetworkCorrelated ?? 0) > 0) {
            globalThis.__atlasFlowPilotSubmitGate?.releaseSameProjectSubmitLock?.();
        }\n`,
    )
    if (next.includes(WAIT_FOR_RESULTS_CALL_SNIPPET)) {
      next = next.replace(
        WAIT_FOR_RESULTS_CALL_SNIPPET,
        () => `            items = request.type === "video" && __atlasAls.getStore()?.pipelinedVideo
                ? await __atlasResolveCorrelatedVideoResults(page, request, before, __atlasSubmitCapture, () => waitForResults(page, request.type, before, request.outputs))
                : request.type === "video"
                ? await __atlasSafeVideoFallbackWaitForResults(page, request, before, () => waitForResults(page, request.type, before, request.outputs))
                : __atlasSubmitCapture?.isCorrelated?.()
                ? await __atlasResolveCorrelatedImageResults(page, request, before, __atlasSubmitCapture, () => waitForResults(page, request.type, before, request.outputs))
                : request.type === "image"
                ? await __atlasSafeImageFallbackWaitForResults(page, request, before, () => waitForResults(page, request.type, before, request.outputs))
                : await waitForResults(page, request.type, before, request.outputs);`,
      )
    }
    if (hasDownloadCall) {
      next = next.replace(
        DOWNLOAD_RESULT_CALL_SNIPPET,
        `                let file = request.type === "image" && (!request.upscale || request.upscale === "original")
                    ? await __atlasDirectDownloadImage(page, item, outDir, job.id, i + 1)
                    : null;
                if (!file && request.type === "image" && (!request.upscale || request.upscale === "original") && item.mediaId) {
                    const gridItem = await __atlasLookupGridItemByMediaId(page, item.mediaId);
                    if (gridItem && gridItem.src && gridItem.src !== item.src) {
                        file = await __atlasDirectDownloadImage(page, gridItem, outDir, job.id, i + 1);
                    }
                }
                if (!file) {
                    const ctx = __atlasAls.getStore();
                    const sharedLaneBusy = Boolean(ctx?.lane && ctx.lane.active > 1);
                    if (item.atlasCorrelatedVideo && (!item.mediaId || !projectId || typeof page?.context !== "function")) throw __atlasUncertainVideo();
                    if ((item.atlasCorrelatedVideo || (sharedLaneBusy && request.type === "image")) && item.mediaId && projectId && typeof page?.context === "function") {
                        if (ctx && !ctx.releaseDownload) ctx.releaseDownload = await __atlasAcquireDownload();
                        const dlPage = __atlasPrepare(await page.context().newPage());
                        try {
                            const downloaded = await __atlasWithViewerFocus(dlPage, () => downloadMedia(dlPage, { id: projectId, name: projectId }, item.mediaId, {
                                upscale: request.upscale,
                                outDir,
                            }));
                            file = { ...downloaded, mediaId: item.mediaId };
                        } finally {
                            await dlPage.close().catch(() => undefined);
                        }
                    } else {
                        if (receipt && __atlasMax > 1 && ctx) {
                            ctx.detachDownload?.();
                            if (!ctx.releaseDownload) ctx.releaseDownload = await __atlasAcquireDownload();
                        }
                        file = await __atlasWithViewerFocus(page, () => downloadResult(page, item, {
                            type: request.type,
                            upscale: request.upscale,
                            outDir,
                            jobId: job.id,
                            n: i + 1,
                        }));
                    }
                }
                if (!file.mediaId && receipt?.mediaIds?.[i]) {
                    file = { ...file, mediaId: receipt.mediaIds[i] };
                }
                __atlasRememberClaimedMedia(__atlasAls.getStore(), request, [item?.id, item?.mediaId, file?.mediaId]);`,
      )
    }
    const downloadOpenExistingSnippet = `        const project = await this.openExistingProject(page, request.project);`
    if (next.includes(downloadOpenExistingSnippet)) {
      next = next.replace(
        downloadOpenExistingSnippet,
        `        const __atlasDlProjRaw = String(request.project ?? "").trim();
        const project = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(__atlasDlProjRaw)
            ? { id: __atlasDlProjRaw, name: __atlasDlProjRaw }
            : await this.openExistingProject(page, request.project);`,
      )
    }
    if (next.includes(DOWNLOAD_MEDIA_CALL_SNIPPET)) {
      next = next.replace(
        DOWNLOAD_MEDIA_CALL_SNIPPET,
        `        const file = await __atlasWithViewerFocus(page, () => downloadMedia(page, project, request.mediaId, {
            upscale: request.upscale,
            outDir: request.outDir ?? loadConfig().outputDir,
        }));
        __atlasRememberClaimedMedia(__atlasAls.getStore(), request, [request?.mediaId, file?.mediaId]);`,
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
  next += REAL_DRIVER_APPENDIX.replace('__ATLAS_GATE_PATCHED__', gatePatched ? 'true' : 'false').replace('__ATLAS_VIDEO_IDENTITY_PATCHED__', gatePatched && hasDownloadCall && source.includes(WAIT_FOR_RESULTS_CALL_SNIPPET) ? 'true' : 'false')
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
  const n = Math.floor(Number(env[FLOWPILOT_MAX_CONCURRENCY_ENV] ?? String(FLOWPILOT_DEFAULT_MAX_CONCURRENCY)))
  return Number.isFinite(n) ? Math.max(1, Math.min(FLOWPILOT_MAX_CONCURRENCY_CAP, n)) : 1
}
