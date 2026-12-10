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
const __atlasSubmitCaptureMs = Math.max(200, Number(process.env.ATLAS_FLOWPILOT_SUBMIT_CAPTURE_MS ?? "6000") || 6_000);
const __atlasDefaultSubmitStaggerMs = process.env.VITEST === "true" ? 0 : 2_000;
const __atlasSameProjectSubmitStaggerMs = (() => {
    const raw = process.env.ATLAS_FLOWPILOT_SUBMIT_STAGGER_MS;
    if (raw === undefined || String(raw).trim() === "") return __atlasDefaultSubmitStaggerMs;
    const n = Number(raw);
    return Number.isFinite(n) && n >= 0 ? Math.min(15_000, Math.floor(n)) : __atlasDefaultSubmitStaggerMs;
})();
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
    const candidates = __atlasBuildImageCandidateUrls(item?.src);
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
                if (img.closest("flow-prompt-box, [role='dialog'], [role='menu']")) continue;
                const src = String(img.src || "");
                if (!/^https?:\/\//i.test(src)) continue;
                const attrId = String(img.getAttribute("data-media-id") || "").trim();
                const urlId = /flow-content\.google\/image\/([0-9a-f-]+)/i.exec(src)?.[1]
                    || /[?&]name=([0-9a-f-]+)/i.exec(src)?.[1]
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
    }
    const expectedOutputs = Math.max(1, Number(opts.expectedOutputs ?? 1) || 1);
    const expectedPrompt = opts.expectedPrompt || "";
    const beforeIds = opts.beforeIds instanceof Set ? opts.beforeIds : new Set();
    const claimedIds = opts.claimedIds instanceof Set ? opts.claimedIds : new Set();
    const excludedLower = new Set();
    if (opts.projectId) excludedLower.add(String(opts.projectId).trim().toLowerCase());
    const collected = [];
    const seenKeys = new Set();
    let sawPromptMismatch = false;
    const isMediaUrl = (val) =>
        typeof val === "string" &&
        /^https?:\/\//i.test(val) &&
        /flow-content\.google|googleusercontent\.com|storage\.googleapis\.com|media\.getMediaUrlRedirect|labs\.google\/fx\/api\/media/i.test(val);
    const visit = (node, depth, inherited) => {
        if (depth > 16 || node == null) return;
        if (typeof node === "string") {
            // Google batchexecute / tRPC frequentemente serializa o JSON interno como string dentro de um array wrb.fr.
            const trimmed = node.trim();
            if (depth <= 10 && trimmed.length >= 20 && (trimmed[0] === "{" || trimmed[0] === "[")) {
                try {
                    const inner = JSON.parse(trimmed);
                    visit(inner, depth + 1, inherited);
                } catch { /* string comum */ }
            }
            return;
        }
        if (Array.isArray(node)) {
            for (const item of node) visit(item, depth + 1, inherited);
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
        const nextInherited = { mediaId: ownMediaId, prompt: ownPrompt, inMediaList: inherited.inMediaList };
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
            if (echoedPrompt && expectedPrompt && !__atlasEchoedPromptMatches(echoedPrompt, expectedPrompt)) {
                sawPromptMismatch = true;
            } else {
                const dedupKey = (resolvedMediaId || rawSrc || encodedImage.slice(0, 64)).toLowerCase();
                const alreadyKnown = resolvedMediaId && (beforeIds.has(resolvedMediaId) || claimedIds.has(resolvedMediaId.toLowerCase()));
                if (dedupKey && !seenKeys.has(dedupKey) && !alreadyKnown) {
                    seenKeys.add(dedupKey);
                    collected.push({
                        id: resolvedMediaId || dedupKey,
                        ...(resolvedMediaId ? { mediaId: resolvedMediaId } : {}),
                        ...(rawSrc ? { src: rawSrc } : {}),
                        ...(encodedImage ? { encodedImage } : {}),
                    });
                }
            }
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
        visit(parsed, 0, { mediaId: null, prompt: "", inMediaList: false });
    }
    const readyItems = collected.filter((c) => Boolean(c.src || c.encodedImage));
    if (readyItems.length >= expectedOutputs) {
        return { kind: "items", items: readyItems.slice(0, expectedOutputs), topKeys };
    }
    const idOnly = collected.filter((c) => Boolean(c.mediaId));
    if (idOnly.length >= expectedOutputs) {
        return { kind: "await_media_ids", mediaIds: idOnly.slice(0, expectedOutputs).map((c) => c.mediaId), topKeys };
    }
    if (sawPromptMismatch) {
        return { kind: "error", code: "post_submit_uncertain", key: "flow.gen.failed" };
    }
    return { kind: "unrecognized", reason: "no_media_found", topKeys };
}
const __atlasTrackedNetworkCaptures = new WeakMap();
function __atlasEnsureNetworkObserver(page) {
    if (!page || typeof page.on !== "function" || page.__atlasNetObserverInstalled) return;
    page.__atlasNetObserverInstalled = true;
    page.__atlasPendingNetCaptures = new Set();
    page.on("request", (req) => {
        try {
            const cap = page.__atlasActiveSubmitCapture;
            if (!cap || cap.matchedRequest) return;
            if (typeof req.method === "function" && req.method() !== "POST") return;
            const url = typeof req.url === "function" ? req.url() : "";
            const ep = __atlasSanitizeEndpointForTelemetry(url);
            if (ep && Array.isArray(cap.observedPostEndpoints) && cap.observedPostEndpoints.length < 8 && !cap.observedPostEndpoints.includes(ep)) {
                cap.observedPostEndpoints.push(ep);
            }
            const postData = typeof req.postData === "function" ? (req.postData() ?? "") : "";
            if (!__atlasRequestMatchesPrompt(url, postData, cap.prompt)) return;
            cap.matchedRequest = req;
            cap.matchedUrl = url;
            __atlasTrackedNetworkCaptures.set(req, cap);
            page.__atlasPendingNetCaptures?.add(cap);
            cap.onDispatched?.(req);
        } catch { /* passive observer never throws */ }
    });
    page.on("response", (res) => {
        try {
            const req = typeof res.request === "function" ? res.request() : null;
            const cap = req ? __atlasTrackedNetworkCaptures.get(req) : null;
            if (!cap || cap.settled) return;
            const status = typeof res.status === "function" ? res.status() : 0;
            const url = typeof res.url === "function" ? res.url() : cap.matchedUrl;
            Promise.resolve()
                .then(() => (typeof res.text === "function" ? res.text() : ""))
                .then(
                    (rawText) => cap.settleResponse({ ok: true, status, rawText: String(rawText ?? ""), url }),
                    () => cap.settleResponse({ ok: true, status, rawText: "", url }),
                );
        } catch { /* passive observer never throws */ }
    });
    page.on("requestfailed", (req) => {
        try {
            const cap = __atlasTrackedNetworkCaptures.get(req);
            if (!cap || cap.settled) return;
            const errText = typeof req.failure === "function" ? (req.failure()?.errorText || "request_failed") : "request_failed";
            cap.settleResponse({ ok: false, status: 0, rawText: "", errorText: errText, url: cap.matchedUrl });
        } catch { /* passive observer never throws */ }
    });
    page.on("close", () => {
        const pending = page.__atlasPendingNetCaptures ? [...page.__atlasPendingNetCaptures] : [];
        page.__atlasPendingNetCaptures?.clear?.();
        if (page.__atlasActiveSubmitCapture) {
            page.__atlasActiveSubmitCapture.onDispatched?.(null);
            page.__atlasActiveSubmitCapture = null;
        }
        for (const cap of pending) {
            if (!cap.settled) {
                cap.settleResponse({ ok: false, status: 0, rawText: "", errorText: "lane_tab_closed", url: cap.matchedUrl });
            }
        }
    });
}
async function __atlasWaitForExactMediaIds(page, targetMediaIds, timeoutMs = __atlasNetworkGenTimeoutMs) {
    const wanted = new Set(targetMediaIds.map((id) => String(id).trim().toLowerCase()).filter(Boolean));
    if (wanted.size === 0) return null;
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
                if (img.closest("flow-prompt-box, [role='dialog'], [role='menu']")) continue;
                const src = String(img.src || "");
                if (!/^https?:\/\//i.test(src)) continue;
                const attrId = String(img.getAttribute("data-media-id") || "").trim();
                const urlId = /flow-content\.google\/image\/([0-9a-f-]+)/i.exec(src)?.[1]
                    || /[?&]name=([0-9a-f-]+)/i.exec(src)?.[1]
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
        if (Array.isArray(found) && found.length >= wanted.size) {
            return found.slice(0, wanted.size);
        }
        try { globalThis.__atlasTouchActiveFlowJob?.(); } catch { /* noop */ }
        await page.waitForTimeout(500);
    }
    throw new FlowPilotError("generation_timeout", "flow.gen.timeout", {
        minutes: Math.round(timeoutMs / 60_000),
    });
}
async function __atlasResolveCorrelatedImageResults(page, request, before, capture, fallbackWaitForResults) {
    const ctx = __atlasAls.getStore();
    const lane = ctx?.lane;
    const projectId = request?.project ? String(request.project) : (/\/project\/([^/?#]+)/.exec(String(page?.url?.() || ""))?.[1] ?? null);
    let heartbeatTimer = null;
    let timeoutTimer = null;
    try {
        heartbeatTimer = setInterval(() => {
            try { globalThis.__atlasTouchActiveFlowJob?.(capture.jobId); } catch { /* noop */ }
        }, 15_000);
        heartbeatTimer.unref?.();
        const responsePayload = await Promise.race([
            capture.responsePromise,
            new Promise((resolve) => {
                timeoutTimer = setTimeout(() => resolve({ ok: false, status: 0, rawText: "", errorText: "network_response_timeout" }), __atlasNetworkGenTimeoutMs);
            }),
        ]);
        if (!responsePayload || !responsePayload.ok) {
            const errTxt = String(responsePayload?.errorText || "generation_failed");
            if (errTxt === "network_response_timeout") {
                throw new FlowPilotError("generation_timeout", "flow.gen.timeout", { minutes: Math.round(__atlasNetworkGenTimeoutMs / 60_000) });
            }
            throw new FlowPilotError("generation_failed", "flow.gen.failed");
        }
        const parsed = __atlasParseFlowImageResponse(responsePayload.status, responsePayload.rawText, {
            expectedOutputs: request?.outputs ?? 1,
            expectedPrompt: request?.prompt ?? "",
            projectId,
            beforeIds: before?.ids,
            claimedIds: lane?.claimedMediaIds,
        });
        if (parsed.kind === "error") {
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
        // Fail-closed: payload 200 OK não reconhecido -> registra diagnóstico seguro em /health e desliga pipeline nesta raia.
        const epUnrec = __atlasSanitizeEndpointForTelemetry(responsePayload.url || capture.matchedUrl);
        __atlasStats.lastNetworkCaptureDiag = {
            stage: "response_unrecognized",
            endpoint: epUnrec || null,
            status: responsePayload.status,
            reason: parsed.reason ?? "unrecognized",
            bodyLength: String(responsePayload.rawText || "").length,
            topKeys: parsed.topKeys ?? [],
            recordedAt: new Date().toISOString(),
        };
        if (lane) lane.pipelineCapable = false;
        __atlasStats.sameProjectPipelineFallbacks += 1;
        if (__atlasStats.sameProjectNetworkCorrelated === 0) {
            __atlasStats.sameProjectImageConcurrency = 1;
        }
        if (!lane || lane.generating <= 1) {
            return await fallbackWaitForResults();
        }
        throw new FlowPilotError("post_submit_uncertain", "flow.gen.failedAfterSubmit", {
            reason: "unrecognized_network_response_while_pipelined",
            url: String(page?.url?.() || ""),
            media: "",
        });
    } finally {
        if (heartbeatTimer) clearInterval(heartbeatTimer);
        if (timeoutTimer) clearTimeout(timeoutTimer);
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
        if (ctx.lane) ctx.lane.lastSubmitAtMs = Date.now();
        __atlasStats.activeImageGenerations++;
        __atlasStats.peakImageGenerations = Math.max(__atlasStats.peakImageGenerations, __atlasStats.activeImageGenerations);
    },
    async awaitSameProjectSubmitStagger() {
        const ctx = __atlasAls.getStore();
        if (!ctx?.pipelinedImage || !ctx.lane || __atlasSameProjectSubmitStaggerMs <= 0) return;
        const last = Number(ctx.lane.lastSubmitAtMs || 0);
        if (!last) return;
        const elapsed = Date.now() - last;
        if (elapsed >= 0 && elapsed < __atlasSameProjectSubmitStaggerMs) {
            await new Promise((resolve) => setTimeout(resolve, __atlasSameProjectSubmitStaggerMs - elapsed));
        }
    },
    armNetworkCapture(page, request, before, jobId) {
        const ctx = __atlasAls.getStore();
        if (!ctx || !ctx.pipelinedImage || ctx.lane?.pipelineCapable === false || request?.type !== "image" || (request?.outputs != null && Number(request.outputs) !== 1)) {
            return null;
        }
        if (!page || typeof page.on !== "function" || (typeof page.off !== "function" && typeof page.removeListener !== "function")) {
            return null;
        }
        __atlasEnsureNetworkObserver(page);
        let dispatchedResolve;
        let responseResolve;
        const dispatchedPromise = new Promise((resolve) => { dispatchedResolve = resolve; });
        const responsePromise = new Promise((resolve) => { responseResolve = resolve; });
        const capture = {
            jobId,
            prompt: String(request?.prompt ?? ""),
            before,
            matchedRequest: null,
            matchedUrl: "",
            observedPostEndpoints: [],
            settled: false,
            responsePromise,
            onDispatched(req) {
                dispatchedResolve(req);
            },
            settleResponse(payload) {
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
                    __atlasStats.lastNetworkCaptureDiag = {
                        stage: "request_dispatch_timeout",
                        waitMs: __atlasSubmitCaptureMs,
                        observedPostEndpoints: capture.observedPostEndpoints,
                        recordedAt: new Date().toISOString(),
                    };
                    if (ctx.lane) ctx.lane.pipelineCapable = false;
                    __atlasStats.sameProjectPipelineFallbacks += 1;
                    if (__atlasStats.sameProjectNetworkCorrelated === 0) {
                        __atlasStats.sameProjectImageConcurrency = 1;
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
    const maxSameProj = [...lanes.values()].reduce((acc, l) => Math.max(acc, l.generating || 0), 0);
    __atlasStats.peakSameProjectImages = Math.max(__atlasStats.peakSameProjectImages, maxSameProj);
}
function __atlasWakeLaneWaiters(lane) {
    while (lane.waiters.length > 0) {
        const head = lane.waiters[0];
        const canEnter = head.wantExclusive
            ? (lane.active === 0 && !lane.exclusive)
            : (!lane.exclusive && lane.pipelineCapable !== false && lane.generating < __atlasSameProjectImageMax);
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
            exclusive: false,
            submitBusy: false,
            waiters: [],
            submitWaiters: [],
            claimedMediaIds: new Set(),
            pipelineCapable: true,
            timer: null,
            lastUsedAt: 0,
        };
        lanes.set(key, lane);
    } else {
        if (!Array.isArray(lane.waiters)) lane.waiters = [];
        if (!Array.isArray(lane.submitWaiters)) lane.submitWaiters = [];
        if (!(lane.claimedMediaIds instanceof Set)) lane.claimedMediaIds = new Set();
        if (typeof lane.generating !== "number") lane.generating = 0;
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
    const wantExclusive = !wantPipelinedImage;
    const enterLane = () => {
        const canEnterNow = wantExclusive
            ? (lane.waiters.length === 0 && lane.active === 0 && !lane.exclusive)
            : (lane.waiters.length === 0 && !lane.exclusive && lane.pipelineCapable !== false && lane.generating < __atlasSameProjectImageMax);
        if (canEnterNow) return Promise.resolve();
        return new Promise((resolve) => {
            lane.waiters.push({ wantExclusive, resolve });
        });
    };
    return enterLane().then(async () => {
        lane.active += 1;
        if (wantExclusive) lane.exclusive = true;
        else lane.generating += 1;
        if (lane.timer) { clearTimeout(lane.timer); lane.timer = null; }
        __atlasRefreshActive(lanes);
        __atlasStats.jobsRun += 1;
        let genSlotReleased = false;
        const markGenerationDone = () => {
            if (genSlotReleased || wantExclusive) return;
            genSlotReleased = true;
            lane.generating = Math.max(0, lane.generating - 1);
            __atlasRefreshActive(lanes);
            __atlasWakeLaneWaiters(lane);
        };
        await __atlasAcquireLaneSubmitLock(lane);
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
            activeSubmitCapture: null,
            downloadPage: null,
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
            const out = await __atlasAls.run(ctx, fn);
            __atlasJobOk = true;
            return out;
        }
        finally {
            if (ctx.activeSubmitCapture && ctx.page && ctx.page.__atlasActiveSubmitCapture === ctx.activeSubmitCapture) {
                ctx.page.__atlasActiveSubmitCapture = null;
            }
            if (ctx.gateRelease) { const r = ctx.gateRelease; ctx.gateRelease = null; r(); }
            releaseSameProjectSubmitLock();
            if (ctx.generating) __atlasStats.activeImageGenerations--;
            markGenerationDone();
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
            lane.active -= 1;
            if (wantExclusive) lane.exclusive = false;
            lane.lastUsedAt = Date.now();
            __atlasRefreshActive(lanes);
            __atlasWakeLaneWaiters(lane);
            if (key.startsWith("dl:")) {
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
        const pipelinedImage =
            job?.request?.type === "image" &&
            typeof key === "string" &&
            key.startsWith("p:") &&
            (job.request.outputs == null || Number(job.request.outputs) === 1);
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
        }, onSpend), { pipelinedImage });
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
        const canAcceptOnLane = (req, lane) => {
            const count = laneCounts.get(lane) || 0;
            if (count === 0) return true;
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
            const candLane = laneOf(cand.request);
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
            laneCounts.set(lane, (laneCounts.get(lane) || 0) + 1);
            if (isVideo) laneHasVideo.add(lane);
            if (!isPipelinedImage) laneHasExclusive.add(lane);
            this.__atlasActive.set(next.id, lane);
            if (isVideo) activeVideos += 1;
            const jobMeta = {
                id: next.id,
                lane,
                type: next.request?.type ?? (lane === "video" ? "video" : "image"),
                exclusiveOnLane: !isPipelinedImage,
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
${GATE_RELEASE_SNIPPET}        const __atlasSubmittedAt = new Date().toISOString();
        if (typeof __atlasTSubmit0 === "number") globalThis.__atlasFlowPilotStage?.endStage?.("submitMs", Date.now() - __atlasTSubmit0);
        if (typeof __atlasPreSubmitT0 === "number") globalThis.__atlasFlowPilotStage?.endStage?.("preSubmitTotalMs", Date.now() - __atlasPreSubmitT0);
        if (request.type === "image") globalThis.__atlasFlowPilotSubmitGate?.imageSubmitted();
        globalThis.__atlasFlowPilotSubmitGate?.release();
        if (__atlasSubmitCapture) {
            await __atlasSubmitCapture.awaitRequestDispatched();
        }
        if (__atlasSubmitCapture?.isCorrelated?.()) {
            globalThis.__atlasFlowPilotSubmitGate?.releaseSameProjectSubmitLock?.();
        }\n`,
    )
    if (next.includes(WAIT_FOR_RESULTS_CALL_SNIPPET)) {
      next = next.replace(
        WAIT_FOR_RESULTS_CALL_SNIPPET,
        () => `            items = __atlasSubmitCapture?.isCorrelated?.()
                ? await __atlasResolveCorrelatedImageResults(page, request, before, __atlasSubmitCapture, () => waitForResults(page, request.type, before, request.outputs))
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
                    if (sharedLaneBusy && request.type === "image" && item.mediaId && projectId && typeof page?.context === "function") {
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
  const n = Math.floor(Number(env[FLOWPILOT_MAX_CONCURRENCY_ENV] ?? String(FLOWPILOT_DEFAULT_MAX_CONCURRENCY)))
  return Number.isFinite(n) ? Math.max(1, Math.min(FLOWPILOT_MAX_CONCURRENCY_CAP, n)) : 1
}
