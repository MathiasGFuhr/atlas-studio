/**
 * Optimizations injected into the installed FlowPilot modules. Keep the original
 * picker and prompt writer as fallbacks; never bypass the final reference checks.
 */
export const FAST_REFERENCE_HELPERS = String.raw`
function __atlasFastRefCacheKey(page, base) {
    const id = __atlasProjectKeyForPage(page);
    return id && id !== "__default__" ? id + "|" + base : null;
}
function __atlasFastRefCacheGet(page, base) {
    const key = __atlasFastRefCacheKey(page, base);
    return key ? globalThis.__atlasConfirmedReferenceOptions?.get(key) ?? null : null;
}
function __atlasFastRefCacheRemember(page, base, assetKey, uploadsTab) {
    const key = __atlasFastRefCacheKey(page, base);
    if (!key || !assetKey) return;
    const cache = globalThis.__atlasConfirmedReferenceOptions ??= new Map();
    if (cache.size >= 1024 && !cache.has(key)) cache.delete(cache.keys().next().value);
    cache.set(key, { assetKey, uploadsTab: Boolean(uploadsTab) });
}
async function __atlasIsPreviouslyConfirmedOption(page, base, exactAsset) {
    const cached = __atlasFastRefCacheGet(page, base);
    if (!cached || !(await exactAsset.isVisible().catch(() => false))) return false;
    const meta = await __atlasReadOptionAssetMeta(exactAsset);
    return !meta.isMockFallback && meta.connected && !meta.disabled && meta.canonicalKey === cached.assetKey;
}
`

const PICK_SEARCH_START = `    const locateAssetInOpenPanel = async (waitMs) => {
        const searchBox = framePanelSearch(page).first();`
const PICK_SEARCH_FAST = `    let __atlasFoundInUploads = false;
    const locateAssetInOpenPanel = async (waitMs) => {
        // O item já confirmado no mesmo projeto pode estar no painel sem digitar a busca.
        if (await __atlasIsPreviouslyConfirmedOption(page, base, exactAsset)) return true;
        const searchBox = framePanelSearch(page).first();
        const __atlasPreviouslyConfirmed = __atlasFastRefCacheGet(page, base);
        if (__atlasPreviouslyConfirmed?.uploadsTab) {
            const uploadsTab = framePanelTab(page, "Uploads").first();
            if (await uploadsTab.isVisible().catch(() => false)) {
                const selected = await uploadsTab.getAttribute?.("aria-selected", { timeout: 500 }).catch(() => null);
                if (selected !== "true") await clickRobust(uploadsTab, { readyTimeoutMs: 1200, primaryTimeoutMs: 1800, forceTimeoutMs: 1200 }).catch(() => undefined);
                if (!(await __atlasIsPreviouslyConfirmedOption(page, base, exactAsset)) && await searchBox.isVisible().catch(() => false)) {
                    await searchBox.fill(base, { timeout: 4000 }).catch(() => undefined);
                    await exactAsset.waitFor({ state: "visible", timeout: Math.min(waitMs, 750) }).catch(() => undefined);
                }
                if (await __atlasIsPreviouslyConfirmedOption(page, base, exactAsset)) {
                    __atlasFoundInUploads = true;
                    return true;
                }
                // O asset pode ter mudado de aba ou sumido; o caminho completo continua disponível.
                const recentTab = framePanelTab(page, "Recent").first();
                if (await recentTab.isVisible().catch(() => false)) {
                    await clickRobust(recentTab, { readyTimeoutMs: 1200, primaryTimeoutMs: 1800, forceTimeoutMs: 1200 }).catch(() => undefined);
                }
            }
        }`

export function patchFastReferenceLookup(source: string): { source: string; matched: boolean } {
  // Only optimize the known strict implementation. A different upstream picker
  // remains untouched rather than blocking an otherwise healthy Flow session.
  if (!source.includes(PICK_SEARCH_START) || !source.includes('function __atlasReadOptionAssetMeta(') ||
      !source.includes('function __atlasValidateSingleAttachedDelta(')) return { source, matched: false }
  let next = source.replace(PICK_SEARCH_START, PICK_SEARCH_FAST)
  next = next.replace('                    page.__atlasPreferUploadsTab = true;', '                    page.__atlasPreferUploadsTab = true;\n                    __atlasFoundInUploads = true;')
  // Cache only after the pointer attachment and chip/identity checks succeeded.
  // Avoid changing the fallback media-dialog flow.
  const pickStart = next.indexOf('async function pickFrame(page, file, opts) {')
  if (pickStart < 0) return { source, matched: false }
  const pickEnd = next.indexOf('\nasync function ', pickStart + 1)
  const end = pickEnd < 0 ? next.length : pickEnd
  let picker = next.slice(pickStart, end)
  const confirmed = '    if (attachCtx) {\n        const resolvedKey = confirmedKey ?? expectedAssetKey ?? null;'
  if (!picker.includes(confirmed)) return { source, matched: false }
  picker = picker.replace(confirmed, '    __atlasFastRefCacheRemember(page, base, confirmedKey ?? expectedAssetKey, __atlasFoundInUploads || __atlasFastRefCacheGet(page, base)?.uploadsTab);\n' + confirmed)
  // Reused items with a verified ID need not wait for lazy thumbnail decoding.
  // Bounding-box stability, loading/disabled checks and actual attachment remain mandatory.
  picker = picker.replace('const meta = await __atlasWaitOptionStable(page, chosenAsset, 4000);',
    'const meta = await __atlasWaitOptionStable(page, chosenAsset, 4000, __atlasFastRefCacheGet(page, base)?.assetKey);')
  next = next.slice(0, pickStart) + picker + next.slice(end)
  next = next.replace('async function __atlasWaitOptionStable(page, optionLocator, timeoutMs = 4000) {',
    'async function __atlasWaitOptionStable(page, optionLocator, timeoutMs = 4000, previouslyConfirmedKey = null) {')
  next = next.replace('!meta.hasProgress && meta.imgComplete && meta.rect',
    '!meta.hasProgress && (meta.imgComplete || (previouslyConfirmedKey && meta.canonicalKey === previouslyConfirmedKey)) && meta.rect')
  // Read count and chip identity from the same DOM snapshot (one round-trip).
  next = next.replace('    const count = await loc.count().catch(() => 0);\n    let items = null;', '    let items = null;')
  next = next.replace('    const keys = [];\n    const keyCounts = new Map();',
    '    const count = Array.isArray(items) && items.length > 0 ? items.length : await loc.count().catch(() => 0);\n    const keys = [];\n    const keyCounts = new Map();')
  next = next.replace('    await optionLocator.scrollIntoViewIfNeeded?.().catch(() => undefined);\n    const deadline',
    '    await optionLocator.scrollIntoViewIfNeeded?.({ timeout: Math.min(timeoutMs, 1200) }).catch(() => undefined);\n    const deadline')
  next = next.replace('    }).catch(() => undefined);\n    if (!raw || typeof raw !== "object") {',
    '    }, undefined, { timeout: 1000 }).catch(() => undefined);\n    if (!raw || typeof raw !== "object") {')
  return { source: next + '\n' + FAST_REFERENCE_HELPERS, matched: true }
}

export const FAST_PROMPT_WRAPPER = String.raw`
async function __atlasReadPlainPrompt(editor) {
    return editor.evaluate((el) => {
        const inOtherComposer = Boolean(el.closest?.('flow-creative-agent-prompt-box, flow-edit-image-prompt-box, [role="dialog"]'));
        const plain = !inOtherComposer && !el.querySelector?.('img, [data-media-id], [contenteditable="false"], [class*="chip-image"]');
        const isTextArea = el.tagName === "TEXTAREA" || el.tagName === "INPUT";
        const isProseMirror = !isTextArea && (Boolean(el.classList?.contains?.("ProseMirror")) || el.getAttribute?.("contenteditable") === "true");
        return { plain, isTextArea, isProseMirror, text: isTextArea ? String(el.value ?? "") : String(el.innerText ?? el.textContent ?? "") };
    }, undefined, { timeout: 1200 });
}
export async function fillPrompt(page, prompt, ...rest) {
    if (typeof prompt !== "string" || !prompt.trim() || typeof page?.locator !== "function") {
        return __atlasOriginalFillPrompt(page, prompt, ...rest);
    }
    let editor = null;
    let attemptedFill = false;
    let isProseMirror = false;
    const normalized = (text) => String(text ?? "").replace(/\r\n?/g, "\n").trim();
    const collapseBlankLines = (text) => normalized(text).replace(/\n{2,}/g, "\n");
    try {
        // Scope to the classic composer. Don't select an agent prompt, search
        // textbox or editable that contains reference chips.
        const all = page.locator('flow-prompt-box [contenteditable="true"]:visible, flow-prompt-box textarea:visible, div.ProseMirror[contenteditable="true"]:visible');
        if (await all.count() === 1) {
            editor = all.first();
            const before = await __atlasReadPlainPrompt(editor);
            isProseMirror = before?.isProseMirror === true;
            if (before.plain && !normalized(before.text)) {
                // ProseMirror collapses/rejects raw multiline editor.fill() and can lose focus;
                // use direct focus + Shift+Enter + insertText without a 3s clickRobust stall.
                if (isProseMirror && /\r|\n/.test(prompt) && typeof page.keyboard?.insertText === "function") {
                    attemptedFill = true;
                    await editor.evaluate((el) => el.focus(), undefined, { timeout: 1200 });
                    await page.keyboard.press?.("ControlOrMeta+A");
                    await page.keyboard.press?.("Backspace");
                    const lines = prompt.split(/\r?\n/);
                    for (let i = 0; i < lines.length; i += 1) {
                        if (i > 0) await page.keyboard.press?.("Shift+Enter");
                        if (lines[i]) await page.keyboard.insertText(lines[i]);
                    }
                    await page.waitForTimeout?.(35);
                    const after = await __atlasReadPlainPrompt(editor);
                    if (after.plain && collapseBlankLines(after.text) === collapseBlankLines(prompt)) return;
                } else {
                    attemptedFill = true;
                    // Playwright fill emits the normal input event; avoids per-character typing.
                    await editor.fill(prompt, { timeout: 1500 });
                    await page.waitForTimeout?.(35);
                    const after = await __atlasReadPlainPrompt(editor);
                    if (after.plain && normalized(after.text) === normalized(prompt)) return;
                }
            }
        }
    } catch {
        // The legacy writer handles slow/changed/unsupported composer layouts.
    }
    if (attemptedFill && editor) {
        // The old writer starts from the same empty editor; avoid concatenating
        // a partial fast-path fill, and never clear embedded references.
        try {
            const current = await __atlasReadPlainPrompt(editor);
            if (current.plain) {
                if (isProseMirror && typeof page.keyboard?.press === "function") {
                    await editor.evaluate((el) => el.focus(), undefined, { timeout: 1200 });
                    await page.keyboard.press("ControlOrMeta+A");
                    await page.keyboard.press("Backspace");
                } else {
                    await editor.fill("", { timeout: 1200 });
                }
            }
        } catch { /* preserve the original writer's retry behavior */ }
    }
    return __atlasOriginalFillPrompt(page, prompt, ...rest);
}
`

export function patchFastPrompt(source: string): { source: string; matched: boolean } {
  const target = /\bexport\s+(?:(?:async\s+)?function\s+fillPrompt\s*\(|(?:const|let)\s+fillPrompt\s*=)/
  if (!target.test(source) || source.includes('__atlasOriginalFillPrompt')) return { source, matched: false }
  let renamed = source.replace(target, (match) => match.replace(/^export\s+/, '').replace('fillPrompt', '__atlasOriginalFillPrompt'))
  // Upstream prompt.js itself notes clicking the box can time out while el.focus() works immediately;
  // cap the optional click timeout so empty-placeholder hit-tests never stall 3s before focusing.
  renamed = renamed.replace(
    'await clickRobust(box).catch(() => undefined);',
    'await clickRobust(box, { readyTimeoutMs: 600, primaryTimeoutMs: 700, forceTimeoutMs: 500 }).catch(() => undefined);',
  )
  return { source: renamed + '\n' + FAST_PROMPT_WRAPPER, matched: true }
}
