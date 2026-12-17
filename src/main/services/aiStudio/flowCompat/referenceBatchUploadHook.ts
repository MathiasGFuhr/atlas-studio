/**
 * JavaScript evaluated in the FlowPilot references module by the ESM compatibility hook.
 * Only the browser's actual FileChooser capability enables multi-file upload. Never
 * parallelize clicks in the composer or retry a possibly submitted upload.
 */
export const REFERENCE_BATCH_UPLOAD_HOOK = String.raw`
async function __atlasTryBatchIngredients(page, chooser, first, file, opts, beforeSnap) {
    const fallback = { handled: false, chooser };
    const ctx = opts?.__atlasAttachCtx;
    const tail = opts?.__atlasIngredientTail;
    if (!ctx || !Array.isArray(tail) || tail[0] !== file || tail.length < 2 ||
        opts.acceptUploadRights !== true || typeof chooser.isMultiple !== "function" || !chooser.isMultiple()) {
        return fallback;
    }
    const panel = framePanel(page);
    const known = __atlasKnownRefsForPage(page);
    const search = framePanelSearch(page).first();
    if (!(await search.isVisible().catch(() => false))) return fallback;
    const exactFor = (base) => {
        const escaped = base.replace(/[.*+?^\${}()|[\]\\]/g, "\\$&");
        return panel.getByRole("option", {
            name: new RegExp("^" + escaped + "(?:\\.[a-z0-9]+)?(?:\\s+(?:Image|Asset|Upload))?$", "i"),
        });
    };
    const batch = [{ ...first, file }];
    const bases = new Set([first.effectiveBase]);
    const uploads = framePanelTab(page, "Uploads").first();
    // Scan only a consecutive run of missing ingredients; reusing one in between
    // must not change its position in the prompt or reupload an existing asset.
    try {
        for (const nextFile of tail.slice(1)) {
            const ref = __atlasResolveVersionedRefFile(page, nextFile);
            const base = ref.effectiveBase;
            if (!ref.contentHash || known.has(base) || bases.has(base) || ctx.batchUploads?.has(base)) break;
            await search.fill(base, { timeout: 4000 });
            const exact = exactFor(base);
            const anyMatch = exact.first().or(framePanelAsset(page, base).first()).first();
            let found = await anyMatch.waitFor({ state: "visible", timeout: 750 }).then(() => true).catch(() => false);
            if (!found && (await uploads.isVisible().catch(() => false))) {
                await clickRobust(uploads, { readyTimeoutMs: 1200, primaryTimeoutMs: 1800, forceTimeoutMs: 1200 });
                found = await anyMatch.waitFor({ state: "visible", timeout: 1400 }).then(() => true).catch(() => false);
            }
            if (found) break;
            batch.push({ ...ref, file: nextFile });
            bases.add(base);
        }
    } catch {
        // No files have been sent yet; safe to go back to a single file.
        batch.splice(1);
    }
    await search.fill(first.effectiveBase, { timeout: 4000 });
    // Search may replace a hidden file input. Reacquire only before setFiles,
    // never after an upload has been attempted.
    if (typeof chooser.element === "function" &&
        !(await chooser.element().evaluate((el) => el.isConnected).catch(() => false))) {
        chooser = await __atlasTriggerFileChooser(page, framePanelUpload(page), 20_000);
    }
    if (!first.contentHash || batch.length < 2 || !chooser.isMultiple?.()) return { handled: false, chooser };

    const startedAt = Date.now();
    const files = batch.map((ref) => ref.effectiveFile);
    await chooser.setFiles(files, { timeout: 60_000 });
    const rights = selectors.rightsDialog.locate(page).first();
    const rightsLabel = files.join(", ");
    await answerRights(page, rightsLabel, opts, exactFor(first.effectiveBase).first(), beforeSnap.count);
    const deadline = Date.now() + 30_000;
    const verified = [];
    const usedKeys = new Set();
    const fail = (why) => new FlowPilotError("references_not_attached",
        "Batch reference upload could not be verified: {why}", { why });
    for (const ref of batch) {
        let key = null;
        while (Date.now() < deadline) {
            if (await rights.isVisible().catch(() => false)) await answerRights(page, rightsLabel, opts);
            if (!(await panel.isVisible().catch(() => false))) {
                await opts.__atlasReopenPanel();
            }
            if (!(await panel.isVisible().catch(() => false))) throw fail("reference panel closed");
            const searchBox = framePanelSearch(page).first();
            if (!(await searchBox.isVisible().catch(() => false))) throw fail("reference search unavailable");
            await searchBox.fill(ref.effectiveBase, { timeout: 4000 });
            const exact = exactFor(ref.effectiveBase);
            if ((await exact.count().catch(() => 0)) > 1) throw fail("ambiguous filename " + ref.effectiveBase);
            if (await exact.first().isVisible().catch(() => false)) {
                const meta = await __atlasWaitOptionStable(page, exact.first(), 2000);
                if (meta.canonicalKey && meta.connected && !meta.disabled && !meta.hasProgress && meta.imgComplete) {
                    key = meta.canonicalKey;
                    break;
                }
            }
            const tab = framePanelTab(page, "Uploads").first();
            if (await tab.isVisible().catch(() => false)) {
                await clickRobust(tab, { readyTimeoutMs: 1200, primaryTimeoutMs: 1800, forceTimeoutMs: 1200 });
            }
            await page.waitForTimeout(150);
        }
        if (!key || usedKeys.has(key) || beforeSnap.keyCounts.has(key) || ctx.attachedKeys.has(key)) {
            throw fail("missing or duplicate asset " + ref.effectiveBase);
        }
        usedKeys.add(key);
        verified.push({ ...ref, key });
    }
    // Some Flow versions automatically attach uploaded files. Accept only a
    // proven ordered prefix of the expected identities; never guess or re-click.
    const afterUpload = await __atlasReadAttachedRefSnapshot(page);
    const delta = afterUpload.count - beforeSnap.count;
    if (delta < 0 || delta > verified.length ||
        (beforeSnap.hasIdentityTelemetry && afterUpload.hasIdentityTelemetry &&
            (beforeSnap.keys.length !== beforeSnap.count || afterUpload.keys.length !== afterUpload.count ||
                beforeSnap.keys.some((key, i) => afterUpload.keys[i] !== key) ||
                verified.slice(0, delta).some((ref, i) => afterUpload.keys[beforeSnap.count + i] !== ref.key))) ||
        (delta > 0 && (!beforeSnap.hasIdentityTelemetry || !afterUpload.hasIdentityTelemetry))) {
        throw fail("composer identity or order changed after upload");
    }
    const uploadMs = Math.ceil((Date.now() - startedAt) / verified.length);
    ctx.batchUploads ??= new Map();
    ctx.completedBatchFiles ??= new Set();
    for (const ref of verified) {
        ctx.batchUploads.set(ref.effectiveBase, { key: ref.key, uploadMs });
        known.add(ref.effectiveBase);
    }
    for (let i = 0; i < verified.length; i += 1) {
        const ref = verified[i];
        if (i < delta) {
            ctx.expectedEntries.push({ file: ref.effectiveFile, base: ref.effectiveBase, assetKey: ref.key, enforceUnique: true });
            ctx.attachedKeys.add(ref.key);
            globalThis.__atlasFlowPilotStage?.recordRef?.({
                file: ref.effectiveBase, reused: false, uploaded: true, uploadMs, totalMs: uploadMs,
                attachedConfirmed: true, attempts: 0, assetKey: ref.key,
            });
        } else {
            if (!(await panel.isVisible().catch(() => false))) await opts.__atlasReopenPanel();
            await pickFrame(page, ref.file, { ...opts, __atlasIngredientTail: null });
        }
        ctx.completedBatchFiles.add(ref.file);
    }
    if (await panel.isVisible().catch(() => false)) await closeFramePanel(page);
    return { handled: true, chooser };
}
`
