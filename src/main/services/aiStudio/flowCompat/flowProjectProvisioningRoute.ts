/**
 * Sidecar endpoint injected into the authenticated HTTP handler. A durable receipt
 * is written before the first click; a lost response is never a reason to click again.
 * No queue.enqueue, prompt submission, upload, or credit operation is used here.
 */
export const FLOW_PROJECT_PROVISIONING_ROUTE = String.raw`
        if (is("POST", 2, "projects") && b === "atlas-create") {
            const raw = await readJson(req);
            const requestId = typeof raw?.requestId === "string" ? raw.requestId.trim() : "";
            const title = typeof raw?.title === "string" ? raw.title.trim() : "";
            if (!/^[A-Za-z0-9-]{1,128}$/.test(requestId) || !title || title.length > 250) {
                throw badRequest("Valid Atlas request ID and project title required");
            }
            if (typeof driver.onPage !== "function" || typeof driver.openProjectFor !== "function" ||
                typeof driver.session?.page !== "function" || typeof driver.listProjects !== "function") {
                return send(res, 200, { status: "pending", reason: "unsupported" });
            }
            const fs = await import("node:fs");
            const path = await import("node:path");
            const os = await import("node:os");
            // Same stable platform config directory used by FlowPilotServiceManager.
            const defaultConfig = process.platform === "win32"
                ? path.join(process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming"), "FlowPilot")
                : process.platform === "darwin"
                    ? path.join(os.homedir(), "Library", "Application Support", "FlowPilot")
                    : path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config"), "flowpilot");
            const dir = path.join(typeof deps.configDir === "string" && deps.configDir ? deps.configDir : defaultConfig, "atlas-project-receipts");
            fs.mkdirSync(dir, { recursive: true });
            const file = path.join(dir, requestId + ".json");
            const readReceipt = () => {
                try { return JSON.parse(fs.readFileSync(file, "utf8")); }
                catch (err) { return err?.code === "ENOENT" ? null : { status: "review" }; }
            };
            const writeReceipt = (receipt, exclusive = false) => {
                const target = exclusive ? file : file + ".tmp";
                const fd = fs.openSync(target, exclusive ? "wx" : "w", 0o600);
                try { fs.writeFileSync(fd, JSON.stringify(receipt)); fs.fsyncSync(fd); }
                finally { fs.closeSync(fd); }
                if (!exclusive) fs.renameSync(target, file);
            };
            const pending = reason => ({ status: "pending", reason });
            const review = reason => ({ status: "review", reason });
            const checkReceipt = receipt => {
                if (!receipt) return null;
                if (receipt.title !== title) return review("request_title_changed");
                if (receipt.status === "linked" && typeof receipt.id === "string" && receipt.id) {
                    return { status: "linked", id: receipt.id, title: receipt.title };
                }
                if (receipt.status === "created" && typeof receipt.id === "string" && receipt.id) return null;
                return review("uncertain_create");
            };
            globalThis.__atlasProjectProvisionInFlight ??= new Map();
            const inFlight = globalThis.__atlasProjectProvisionInFlight;
            const key = file;
            if (inFlight.has(key)) {
                const active = inFlight.get(key);
                if (active.title !== title) return send(res, 200, review("request_title_changed"));
                return send(res, 200, await active.promise);
            }
            const operation = async () => {
                const existing = readReceipt();
                const known = checkReceipt(existing);
                if (known) return known;
                // Never interrupt any production. Queue.exclusive serializes browser control
                // against the ordinary job dispatcher, including between Atlas instances.
                const busy = () => {
                    const jobs = store.list();
                    return !Array.isArray(jobs) || jobs.some(job => !["done", "completed", "failed", "cancelled"].includes(job?.status));
                };
                if (busy()) return pending("busy");
                const { value } = await queue.exclusive(async () => {
                    if (busy()) return pending("busy");
                    let receipt = readReceipt();
                    const knownInside = checkReceipt(receipt);
                    if (knownInside) return knownInside;
                    try {
                        driver.__atlasProjectsCache = null;
                        const projects = await driver.listProjects();
                        if (!Array.isArray(projects)) return pending("projects_unavailable");
                        if (!receipt) {
                            // A same-title project is not evidence of ownership; do not attach
                            // to it or create a duplicate automatically.
                            const sameName = projects.some(p => String(p?.name ?? p?.title ?? "").trim().toLowerCase() === title.toLowerCase());
                            if (sameName) return review("same_title_exists");
                            const result = await driver.onPage(async () => {
                                const page = await driver.session.page();
                                try { writeReceipt({ status: "started", title }, true); }
                                catch (err) {
                                    if (err?.code === "EEXIST") return review("uncertain_create");
                                    throw err;
                                }
                                // Reuse the original FlowPilot navigation/create/rename routine.
                                await driver.openProjectFor(page, undefined, title);
                                const pathname = new URL(page.url()).pathname;
                                const id = /\/project\/([A-Za-z0-9-]+)(?:\/|$)/.exec(pathname)?.[1];
                                if (!id) return review("uncertain_create");
                                writeReceipt({ status: "created", id, title });
                                return { status: "created", id, title };
                            });
                            if (result.status !== "created") return result;
                            receipt = result;
                        }
                        // A known ID is recovered, never recreated, even if title verification
                        // or the original HTTP reply failed.
                        driver.__atlasProjectsCache = null;
                        const verified = await driver.listProjects();
                        if (!Array.isArray(verified)) return pending("verification");
                        const match = verified.find(p => p?.id === receipt.id);
                        if (!match) return pending("verification");
                        const actual = String(match.name ?? match.title ?? "").trim();
                        if (actual !== title) return review("title_not_confirmed");
                        const result = { status: "linked", id: receipt.id, title };
                        writeReceipt(result);
                        return result;
                    } catch {
                        const saved = readReceipt();
                        // Before the claim: no click. After a claim with no ID: fail closed.
                        return saved?.status === "started" || saved?.status === "review"
                            ? review("uncertain_create") : pending("connection_or_verification");
                    }
                });
                return value;
            };
            const promise = operation();
            inFlight.set(key, { title, promise });
            try { return send(res, 200, await promise); }
            finally { inFlight.delete(key); }
        }
`
