import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import {
  buildFlowPreflightCacheKey,
  getFlowPreflightCacheStats,
  getValidFlowPreflight,
  observeFlowPilotInstance,
  recordFlowPreflightSuccess,
  resetFlowPreflightCacheForTests,
} from '../../flow/flowPreflightCache'
import { FlowStageTimingsRecorder, mapProviderTimingsToStagePatch } from '../../flow/flowStageTimings'
import {
  extractProviderJobTimingsFromDto,
  FlowPilotHttpProvider,
} from '../../flow/video/FlowPilotHttpProvider'
import { transformFlowPilotModuleSource } from '../flowPilotSelectorCompatHooks'
import { FLOWPILOT_PROBE_TEST_TIMEOUT_MS, isolateFlowPilotProbeProfile, runFlowPilotProbe } from './flowPilotProbe.test-support'
import { prepareAuditedReferenceTransport } from '../referenceTransportOptimizer'
import { isFlowTimeoutOrPostSubmitUncertainError } from '../remoteFlowReconciliation'

function resolveFlowPilotDir(): string | null {
  const candidates = [
    process.env.ATLAS_FLOWPILOT_DIR,
    'D:\\Projetos\\FlowPilot-v015',
    'C:\\Projetos\\FlowPilot-v015',
  ].filter((x): x is string => Boolean(x && x.trim()))
  for (const dir of candidates) {
    if (existsSync(path.join(dir, 'dist', 'flow', 'real-driver.js'))) return dir
  }
  return null
}

const FLOWPILOT_DIR = resolveFlowPilotDir()
const hasFlowPilot = FLOWPILOT_DIR !== null
const tmpDirs: string[] = []

afterAll(() => {
  for (const d of tmpDirs) rmSync(d, { recursive: true, force: true })
})

/** Cria uma cópia temporária isolada do FlowPilot v0.1.5 com todos os módulos patchados pelo hook 6.8.0. */
function patchedFullFlowPilotCopy(): string {
  if (!FLOWPILOT_DIR) throw new Error('FlowPilot-v015 não encontrado')
  const root = mkdtempSync(path.join(os.tmpdir(), 'atlas-fp-opt-'))
  tmpDirs.push(root)
  cpSync(path.join(FLOWPILOT_DIR, 'dist'), path.join(root, 'dist'), { recursive: true })
  writeFileSync(path.join(root, 'package.json'), readFileSync(path.join(FLOWPILOT_DIR, 'package.json')))
  symlinkSync(path.join(FLOWPILOT_DIR, 'node_modules'), path.join(root, 'node_modules'), 'junction')
  isolateFlowPilotProbeProfile(root)
  const rels = [
    'dist/flow/overlays.js',
    'dist/flow/submit.js',
    'dist/flow/settings-read.js',
    'dist/flow/settings-apply.js',
    'dist/flow/references.js',
    'dist/flow/selectors.js',
    'dist/flow/real-driver.js',
    'dist/flow/results.js',
    'dist/flow/download.js',
    'dist/core/queue.js',
  ]
  for (const rel of rels) {
    const file = path.join(root, rel)
    if (!existsSync(file)) continue
    writeFileSync(file, transformFlowPilotModuleSource(file, readFileSync(file, 'utf8')))
  }
  return root
}

describe('Otimização estrutural de throughput do FlowPilot (hook 6.8.0) — regressão permanente', () => {
  it.runIf(hasFlowPilot)(
    '1. Três abas concorrentes: submitGate serializa clear→submit com bringToFront e geração/download rodam em paralelo com telemetria p50/p95',
    { timeout: FLOWPILOT_PROBE_TEST_TIMEOUT_MS },
    async () => {
      const root = patchedFullFlowPilotCopy()
      // Stub leve apenas das funções de alto nível chamadas por real-driver.js para testar a fronteira exata do submitGate real
      writeFileSync(
        path.join(root, 'dist/flow/settings-apply.js'),
        `
        export async function ensureClassicComposer(page) {
          globalThis.__trace.push({ proj: page.__proj, ev: "ensureClassic", inGate: globalThis.__inGate });
          globalThis.__preActive++; globalThis.__maxPreActive = Math.max(globalThis.__maxPreActive, globalThis.__preActive);
          await new Promise((r) => setTimeout(r, 15));
        }
        export async function applySettings(page) {
          globalThis.__trace.push({ proj: page.__proj, ev: "applySettings" });
          await new Promise((r) => setTimeout(r, 20));
          return { cost: 0, model: "Nano Banana 2.1", modelReplaced: false };
        }
        export function pickReplacement() { return null; }
        export function sameModel(a, b) { return a === b; }
        `,
      )
      writeFileSync(
        path.join(root, 'dist/flow/cleanup.js'),
        `export async function clearComposer(page) {
          globalThis.__trace.push({ proj: page.__proj, ev: "clearComposer" });
          await new Promise((r) => setTimeout(r, 15));
        }`,
      )
      writeFileSync(
        path.join(root, 'dist/flow/references.js'),
        `
        export function planReferences(req) { return { frames: [], ingredients: req.ingredients ?? [], characters: [] }; }
        export function assertFilesExist() {}
        export async function attachReferences(page, refs) {
          globalThis.__trace.push({ proj: page.__proj, ev: "attachRefs", count: refs.ingredients.length });
          for (const f of refs.ingredients) {
            await new Promise((r) => setTimeout(r, 8));
            globalThis.__atlasFlowPilotStage?.recordRef?.({ file: f, reused: true, uploaded: false, totalMs: 8, uploadMs: 0, attachedConfirmed: true });
          }
        }
        `,
      )
      writeFileSync(
        path.join(root, 'dist/flow/prompt.js'),
        `
        export async function fillPrompt(page) {
          globalThis.__trace.push({ proj: page.__proj, ev: "fillPrompt" });
          await new Promise((r) => setTimeout(r, 10));
        }
        `,
      )
      writeFileSync(
        path.join(root, 'dist/flow/submit.js'),
        `
        export async function submitGeneration(page) {
          globalThis.__trace.push({ proj: page.__proj, ev: "submit" });
          await new Promise((r) => setTimeout(r, 10));
          globalThis.__atlasFlowPilotStage?.noteSubmitConfirmed?.(true);
          globalThis.__preActive--;
        }
        `,
      )
      writeFileSync(
        path.join(root, 'dist/flow/results.js'),
        `
        export async function snapshotResults() { return { ids: new Set(["existing"]), items: [] }; }
        export async function waitForResults(page) {
          globalThis.__genActive++; globalThis.__maxGenActive = Math.max(globalThis.__maxGenActive, globalThis.__genActive);
          if (globalThis.__genActive === 3) globalThis.__releaseGeneration();
          await globalThis.__threeJobsGenerating;
          globalThis.__genActive--;
          return [{ id: "11111111-1111-4111-8111-11111111111" + page.__idx, mediaId: "11111111-1111-4111-8111-11111111111" + page.__idx, src: "https://lh3.googleusercontent.com/test=" + page.__idx }];
        }
        `,
      )
      writeFileSync(
        path.join(root, 'dist/flow/download.js'),
        `
        export async function leaveViewer() {}
        export async function downloadMedia(page, project, mediaId, opts) { return { path: (opts.outDir || ".") + "/" + mediaId + ".png", mediaId }; }
        export async function downloadResult(page, item, opts) { return { path: opts.outDir + "/" + opts.jobId + ".png", mediaId: item.mediaId }; }
        export function writeSummary() {}
        `,
      )
      writeFileSync(
        path.join(root, 'dist/flow/navigation.js'),
        `
        export async function openHome() {}
        export async function isSignedIn() { return true; }
        export async function listProjects() { return []; }
        export async function createProject() {}
        export async function deleteProject() {}
        export async function openProject(page, id) { page.__url = "https://labs.google/fx/tools/flow/project/" + id; page.__proj = id; }
        `,
      )

      const res = await runFlowPilotProbe(
        root,
        `
        import os from "node:os"; import fs from "node:fs"; import path from "node:path";
        const { RealFlowDriver } = await import("./dist/flow/real-driver.js");
        globalThis.__trace = [];
        globalThis.__preActive = 0; globalThis.__maxPreActive = 0;
        globalThis.__genActive = 0; globalThis.__maxGenActive = 0;
        globalThis.__threeJobsGenerating = new Promise((resolve) => { globalThis.__releaseGeneration = resolve; });
        const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-3tabs-"));
        let pageSeq = 0;
        const makePage = (idx) => {
          const p = {
            __idx: idx,
            __url: "about:blank",
            __proj: "init-" + idx,
            __bringCount: 0,
            isClosed: () => false,
            url: () => p.__url,
            setDefaultTimeout: () => {},
            goto: async (u) => { p.__url = u; },
            on: () => {},
            bringToFront: async () => {
              p.__bringCount += 1;
              globalThis.__trace.push({ proj: p.__proj, ev: "bringToFront" });
            },
            evaluate: async () => ({ visible: true, visibilityState: "visible", rafOk: true, hasPrompt: true }),
            waitForTimeout: async (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 20))),
            request: {
              get: async () => ({
                ok: () => true,
                headers: () => ({ "content-type": "image/jpeg" }),
                body: async () => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(12000, 1)]),
              }),
            },
            close: async () => {},
          };
          return p;
        };
        const controlPage = makePage(0);
        const pages = [controlPage];
        const context = {
          pages: () => pages,
          newPage: async () => { const p = makePage(++pageSeq); pages.push(p); return p; },
        };
        const driver = new RealFlowDriver({});
        driver.session = {
          attach: async () => ({ contexts: () => [context] }),
          page: async () => controlPage,
          applyWindowVisibility: async () => {},
        };
        const receipts = [];
        const makeReq = (proj) => ({
          type: "image",
          project: proj,
          prompt: "test prompt " + proj,
          outputs: 1,
          outDir,
          ingredients: ["r1.jpg", "r2.jpg", "r3.jpg", "r4.jpg", "r5.jpg", "r6.jpg"],
        });
        await Promise.all([
          driver.run({ id: "job-A", request: makeReq("proj-A") }, (_s, r) => r && receipts.push(r)),
          driver.run({ id: "job-B", request: makeReq("proj-B") }, (_s, r) => r && receipts.push(r)),
          driver.run({ id: "job-C", request: makeReq("proj-C") }, (_s, r) => r && receipts.push(r)),
        ]);
        const stats = globalThis.__atlasFlowPilotConcurrency;
        const bringBeforeClear = ["proj-A", "proj-B", "proj-C"].every((proj) => {
          const bIdx = globalThis.__trace.findIndex((e) => e.proj === proj && e.ev === "bringToFront");
          const cIdx = globalThis.__trace.findIndex((e) => e.proj === proj && e.ev === "clearComposer");
          return bIdx >= 0 && cIdx > bIdx;
        });
        fs.rmSync(outDir, { recursive: true, force: true });
        console.log(JSON.stringify({
          maxPreActive: globalThis.__maxPreActive,
          maxGenActive: globalThis.__maxGenActive,
          bringBeforeClear,
          receiptCount: receipts.length,
          firstReceiptTimings: receipts[0]?.timings ?? null,
          gridSettlesSkipped: stats.gridSettlesSkipped,
          referencesReusedTotal: stats.referencesReusedTotal,
          referencesUploadedTotal: stats.referencesUploadedTotal,
          focusChecksTotal: stats.focusChecksTotal,
          focusFailures: stats.focusFailures,
          p50PreSubmit: stats.stagePercentiles?.preSubmitTotalMs?.p50Ms ?? null,
          p95PreSubmit: stats.stagePercentiles?.preSubmitTotalMs?.p95Ms ?? null,
          completedJobs: stats.completedJobs,
        }));
        `,
        { ATLAS_FLOWPILOT_MAX_CONCURRENCY: '3' },
      ) as Record<string, unknown>

      expect(res.maxPreActive).toBe(1) // submitGate serializa pré-envio estritamente
      expect(res.maxGenActive).toBe(3) // 3 abas geram em paralelo após liberar submitGate
      expect(res.bringBeforeClear).toBe(true) // bringToFront ocorre antes de clearComposer
      expect(res.receiptCount).toBe(3)
      expect(res.gridSettlesSkipped).toBe(3) // 100% reuso => 3 grid settles pulados
      expect(res.referencesReusedTotal).toBe(18) // 6 refs x 3 projetos
      expect(res.referencesUploadedTotal).toBe(0)
      expect(res.focusChecksTotal).toBe(3)
      expect(res.focusFailures).toBe(0)
      expect(res.completedJobs).toBe(3)
      expect(typeof res.p50PreSubmit).toBe('number')
      expect(typeof res.p95PreSubmit).toBe('number')
      const rt = res.firstReceiptTimings as Record<string, unknown>
      expect(rt.referencesTotalCount).toBe(6)
      expect(rt.referencesReusedCount).toBe(6)
      expect(rt.referencesUploadedCount).toBe(0)
      expect(rt.gridSettleMs).toBe(0)
      expect(rt.submitConfirmed).toBe(true)
      // Diagnóstico da demora: tempo de cada referência e da espera pela vez na raia do projeto.
      expect(typeof rt.laneWaitMs).toBe('number')
      expect(rt.references).toHaveLength(6)
      expect((rt.references as Array<Record<string, unknown>>)[0]).toMatchObject({ file: 'r1.jpg', reused: true, totalMs: 8 })
    },
  )

  it.runIf(hasFlowPilot)(
    '2. Abas fora de foco / ocultas + clickRobust adaptativo (recupera visibilidade off-screen e bloqueia el.click() no botão final)',
    { timeout: FLOWPILOT_PROBE_TEST_TIMEOUT_MS },
    async () => {
      const root = patchedFullFlowPilotCopy()
      writeFileSync(
        path.join(root, 'dist/flow/settings-apply.js'),
        `
        export async function ensureClassicComposer() {}
        export async function applySettings() { return { cost: 0, model: "Nano Banana 2.1", modelReplaced: false }; }
        export function pickReplacement() { return null; }
        export function sameModel(a, b) { return a === b; }
        `,
      )
      writeFileSync(path.join(root, 'dist/flow/cleanup.js'), `export async function clearComposer() {}`)
      writeFileSync(
        path.join(root, 'dist/flow/references.js'),
        `
        export function planReferences() { return { frames: [], ingredients: [], characters: [] }; }
        export function assertFilesExist() {}
        export async function attachReferences() {}
        `,
      )
      writeFileSync(path.join(root, 'dist/flow/prompt.js'), `export async function fillPrompt() {}`)
      writeFileSync(path.join(root, 'dist/flow/submit.js'), `export async function submitGeneration() {}`)
      writeFileSync(
        path.join(root, 'dist/flow/results.js'),
        `
        export async function snapshotResults() { return { ids: new Set(), items: [] }; }
        export async function waitForResults() { return [{ id: "22222222-2222-4222-8222-222222222222", mediaId: "22222222-2222-4222-8222-222222222222", src: "https://lh3.googleusercontent.com/x" }]; }
        `,
      )
      writeFileSync(
        path.join(root, 'dist/flow/download.js'),
        `
        export async function leaveViewer() {}
        export async function downloadMedia() { return { path: "x.png" }; }
        export async function downloadResult(p, item, opts) { return { path: opts.outDir + "/x.png", mediaId: item.mediaId }; }
        export function writeSummary() {}
        `,
      )
      writeFileSync(
        path.join(root, 'dist/flow/navigation.js'),
        `
        export async function openHome() {}
        export async function isSignedIn() { return true; }
        export async function listProjects() { return []; }
        export async function createProject() {}
        export async function deleteProject() {}
        export async function openProject(page, id) { page.__url = "https://labs.google/fx/tools/flow/project/" + id; }
        `,
      )
      const res = await runFlowPilotProbe(
        root,
        `
        import os from "node:os"; import fs from "node:fs"; import path from "node:path";
        const { clickRobust } = await import("./dist/flow/overlays.js");
        const { RealFlowDriver } = await import("./dist/flow/real-driver.js");
        // Parte A: clickRobust adaptativo — primary OK rápido, force fallback, e PROIBIÇÃO de el.click() em Start generation
        let domClicksOnGenerate = 0;
        let primaryClicks = 0;
        let forceClicks = 0;
        const makeLocator = ({ ariaLabel = "", failPrimary = false, failForce = false }) => {
          const loc = {
            first: () => loc,
            waitFor: async () => {},
            scrollIntoViewIfNeeded: async () => {},
            click: async (opts) => {
              if (opts?.force) {
                forceClicks++;
                if (failForce) throw new Error("force_timeout");
              } else {
                primaryClicks++;
                if (failPrimary) throw new Error("primary_timeout");
              }
            },
            evaluate: async (fn) => {
              const fakeEl = {
                isConnected: true,
                disabled: false,
                getAttribute: (k) => (k === "aria-label" ? ariaLabel : null),
                textContent: ariaLabel,
                closest: () => (ariaLabel.includes("Start generation") ? {} : null),
                click: () => { if (ariaLabel.includes("Start generation")) domClicksOnGenerate++; },
              };
              return fn(fakeEl);
            },
          };
          return loc;
        };

        await clickRobust(makeLocator({ ariaLabel: "Model" }), { readyTimeoutMs: 50, primaryTimeoutMs: 80, forceTimeoutMs: 80 });
        await clickRobust(makeLocator({ ariaLabel: "Aspect" , failPrimary: true }), { readyTimeoutMs: 50, primaryTimeoutMs: 80, forceTimeoutMs: 80 });

        let submitBlockedErr = null;
        try {
          await clickRobust(
            makeLocator({ ariaLabel: "Start generation", failPrimary: true, failForce: true }),
            { readyTimeoutMs: 50, primaryTimeoutMs: 80, forceTimeoutMs: 80 },
          );
        } catch (err) {
          submitBlockedErr = err?.message ?? String(err);
        }

        // Parte B: recuperação de aba oculta via applyWindowVisibility + bringToFront dentro do runJob real
        const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-hidden-"));
        let visibilityRecovered = false;
        let windowRecoverCalls = 0;
        let hiddenProbes = 0;
        const hiddenPage = {
          __url: "https://labs.google/fx/tools/flow/project/proj-hidden",
          isClosed: () => false,
          url: () => hiddenPage.__url,
          setDefaultTimeout: () => {},
          goto: async (u) => { hiddenPage.__url = u; },
          on: () => {},
          bringToFront: async () => {},
          evaluate: async () => {
            hiddenProbes++;
            if (!visibilityRecovered) return { visible: false, visibilityState: "hidden", rafOk: false, hasPrompt: true };
            return { visible: true, visibilityState: "visible", rafOk: true, hasPrompt: true };
          },
          request: {
            get: async () => ({
              ok: () => true,
              headers: () => ({ "content-type": "image/jpeg" }),
              body: async () => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(12000, 1)]),
            }),
          },
          close: async () => {},
        };
        const hiddenCtx = { pages: () => [hiddenPage], newPage: async () => hiddenPage };
        const driver = new RealFlowDriver({});
        driver.session = {
          attach: async () => ({ contexts: () => [hiddenCtx] }),
          page: async () => hiddenPage,
          applyWindowVisibility: async () => { windowRecoverCalls++; visibilityRecovered = true; },
        };
        const statsBefore = { ...globalThis.__atlasFlowPilotConcurrency };
        await driver.run({ id: "job-hidden", request: { type: "image", project: "proj-hidden", prompt: "hi", outputs: 1, outDir } });
        fs.rmSync(outDir, { recursive: true, force: true });
        console.log(JSON.stringify({
          primaryClicks,
          forceClicks,
          domClicksOnGenerate,
          submitBlockedErr,
          windowRecoverCalls,
          hiddenProbes,
          acquireOk: visibilityRecovered,
          clickPrimaryOk: globalThis.__atlasFlowPilotConcurrency.clickPrimaryOk,
          clickForceFallback: globalThis.__atlasFlowPilotConcurrency.clickForceFallback,
          clickFailures: globalThis.__atlasFlowPilotConcurrency.clickFailures,
          focusFailuresDelta: globalThis.__atlasFlowPilotConcurrency.focusFailures - statsBefore.focusFailures,
        }));
        `,
        { ATLAS_FLOWPILOT_MAX_CONCURRENCY: '3' },
      ) as Record<string, unknown>

      expect(res.primaryClicks).toBe(3)
      expect(res.forceClicks).toBe(2)
      expect(res.domClicksOnGenerate).toBe(0) // NUNCA usa el.click() em Start generation
      expect(String(res.submitBlockedErr)).toContain('force_timeout')
      expect(res.windowRecoverCalls).toBe(1) // recuperou janela oculta/minimizada
      expect(res.acquireOk).toBe(true)
      expect(res.focusFailuresDelta).toBe(0)
      expect(res.clickPrimaryOk).toBe(1)
      expect(res.clickForceFallback).toBe(1)
      expect(res.clickFailures).toBe(1)
    },
  )

  it.runIf(hasFlowPilot)(
    '3 & 4. Anexo correto de 6 referências, reutilização via busca/aba Uploads sem upload redundante e answerRights adaptativo fail-closed',
    { timeout: FLOWPILOT_PROBE_TEST_TIMEOUT_MS },
    async () => {
      const root = patchedFullFlowPilotCopy()
      const res = await runFlowPilotProbe(
        root,
        `
        const { attachReferences } = await import("./dist/flow/references.js");
        const stageEvents = [];
        globalThis.__atlasFlowPilotStage = {
          recordRef: (e) => stageEvents.push(e),
        };

        // Simula página Flow com 6 ingredientes: 3 já visíveis na busca padrão e 3 encontrados na aba "Uploads" (0 uploads!)
        const makeSimulatedPage = ({ existingDefault, existingUploads, rightsVisible = false }) => {
          let panelOpen = false;
          let searchText = "";
          let currentTab = "Recent";
          let attached = 0;
          let uploadClicks = 0;
          let setFilesCalls = 0;
          let rightsAgreeClicks = 0;
          let rightsCancelClicks = 0;
          let rightsOpen = false;
          const uploadedFiles = new Set();

          const currentPool = () =>
            currentTab === "Uploads"
              ? new Set([...existingUploads, ...uploadedFiles])
              : new Set([...existingDefault, ...uploadedFiles]);

          const matchesPool = (nameRe) => {
            for (const name of currentPool()) {
              const matchesSearch = !searchText || name.toLowerCase().includes(searchText.toLowerCase());
              if (matchesSearch && nameRe.test(name)) return name;
            }
            return null;
          };

          const makeLoc = (kind, extra = {}) => {
            const loc = {
              first: () => loc,
              last: () => loc,
              or: (other) => ({
                first: () => ({
                  waitFor: async (opts) => {
                    if (await loc.isVisible().catch(() => false)) return;
                    if (await other.isVisible().catch(() => false)) return;
                    const t0 = Date.now();
                    const lim = opts?.timeout ?? 500;
                    while (Date.now() - t0 < Math.min(lim, 250)) {
                      if (await loc.isVisible().catch(() => false)) return;
                      if (await other.isVisible().catch(() => false)) return;
                      await new Promise((r) => setTimeout(r, 15));
                    }
                    throw new Error("or_wait_timeout");
                  },
                  isVisible: async () => (await loc.isVisible()) || (await other.isVisible()),
                }),
              }),
              filter: ({ hasText }) => makeLoc(kind + "_filtered", { ...extra, hasText }),
              getByRole: (role, opts) => makeLoc(kind + "_role_" + role, { ...extra, role, roleOpts: opts }),
              locator: (sel) => makeLoc(kind + "_loc", { ...extra, sel }),
              count: async () => {
                if (kind === "attached") return attached;
                if (kind === "panel_role_button" && extra.roleOpts?.name === "Close") return 0;
                return (await loc.isVisible()) ? 1 : 0;
              },
              isVisible: async () => {
                if (kind === "panel") return panelOpen;
                if (kind === "dialog") return false;
                if (kind === "panel_role_textbox") return panelOpen;
                if (kind === "panel_loc_filtered" && extra.hasText === "Uploads") return panelOpen;
                if (kind === "panel_role_button" && extra.roleOpts?.name?.test?.("Upload media")) return panelOpen;
                if (kind === "panel_role_button" && extra.roleOpts?.name?.test?.("Add to prompt")) return false;
                if (kind === "panel_role_option") return panelOpen && Boolean(matchesPool(extra.roleOpts.name));
                if (kind === "rights") return rightsOpen;
                if (kind === "rights_role_button") return rightsOpen;
                if (kind === "add_btn") return true;
                return false;
              },
              waitFor: async ({ state, timeout = 500 } = {}) => {
                const wantVisible = state !== "hidden";
                const t0 = Date.now();
                const cap = Math.min(timeout, 250);
                while (Date.now() - t0 <= cap) {
                  const vis = await loc.isVisible();
                  if (vis === wantVisible) return;
                  await new Promise((r) => setTimeout(r, 15));
                }
                if ((await loc.isVisible()) !== wantVisible) throw new Error("waitFor_timeout:" + kind);
              },
              scrollIntoViewIfNeeded: async () => {},
              fill: async (val) => { searchText = String(val ?? ""); },
              click: async () => {
                if (kind === "add_btn") { panelOpen = true; currentTab = "Recent"; searchText = ""; return; }
                if (kind === "panel_loc_filtered" && extra.hasText === "Uploads") { currentTab = "Uploads"; return; }
                if (kind === "panel_role_option") {
                  if (!matchesPool(extra.roleOpts.name)) throw new Error("option_missing");
                  attached += 1;
                  panelOpen = false;
                  return;
                }
                if (kind === "panel_role_button" && extra.roleOpts?.name?.test?.("Upload media")) {
                  uploadClicks += 1;
                  return;
                }
                if (kind === "rights_role_button" && extra.roleOpts?.name?.test?.("I agree")) {
                  rightsAgreeClicks += 1;
                  rightsOpen = false;
                  return;
                }
                if (kind === "rights_role_button" && extra.roleOpts?.name?.test?.("Cancel")) {
                  rightsCancelClicks += 1;
                  rightsOpen = false;
                  return;
                }
              },
              evaluate: async () => {},
            };
            return loc;
          };

          const page = {
            url: () => "https://labs.google/fx/tools/flow/project/proj-refs-test",
            locator: (sel) => {
              if (sel.includes("add-menu-popover-container")) return makeLoc("panel");
              if (sel.includes("Add ingredients")) return makeLoc("add_btn");
              if (sel.includes("flow-prompt-box img")) return makeLoc("attached");
              return makeLoc("other", { sel });
            },
            getByRole: (role, opts) => {
              if (role === "dialog" && opts?.name?.test?.("Add assets")) return makeLoc("dialog");
              if (role === "dialog" && opts?.name?.test?.("Rights to use")) return makeLoc("rights");
              return makeLoc("other_role", { role, opts });
            },
            keyboard: { press: async (k) => { if (k === "Escape") panelOpen = false; } },
            waitForTimeout: async (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 20))),
            waitForEvent: async (ev) => {
              if (ev === "filechooser") {
                return {
                  setFiles: async (file) => {
                    setFilesCalls += 1;
                    const base = file.split(/[\\\\/]/).pop().replace(/\\.[^.]+$/, "");
                    if (rightsVisible) {
                      rightsOpen = true;
                    }
                    setTimeout(() => { uploadedFiles.add(base); }, 30);
                  },
                };
              }
              throw new Error("unexpected_event:" + ev);
            },
            getMetrics: () => ({ attached, uploadClicks, setFilesCalls, rightsAgreeClicks, rightsCancelClicks }),
          };
          return page;
        };

        // Cenário A: 6 referências 100% reutilizadas (3 na busca padrão + 3 na aba Uploads)
        const sixRefs = [
          "/tmp/ref-01-cantor__v1__aaa.jpg",
          "/tmp/ref-02-roupa__v1__bbb.jpg",
          "/tmp/ref-03-banda__v1__ccc.jpg",
          "/tmp/ref-04-alpendre__v1__ddd.jpg",
          "/tmp/ref-05-microfone__v1__eee.jpg",
          "/tmp/ref-06-violao__v1__fff.jpg",
        ];
        const pageReuse = makeSimulatedPage({
          existingDefault: ["ref-01-cantor__v1__aaa", "ref-02-roupa__v1__bbb", "ref-03-banda__v1__ccc"],
          existingUploads: ["ref-04-alpendre__v1__ddd", "ref-05-microfone__v1__eee", "ref-06-violao__v1__fff"],
        });
        const t0 = Date.now();
        await attachReferences(pageReuse, { frames: [], ingredients: sixRefs, characters: [] }, { acceptUploadRights: true });
        const reuseElapsedMs = Date.now() - t0;
        const reuseMetrics = pageReuse.getMetrics();
        const reuseEvents = stageEvents.splice(0);

        // Cenário B: upload novo SEM rightsDialog — answerRights adaptativo encerra em <1s (não espera 10s!)
        const pageUploadNoRights = makeSimulatedPage({ existingDefault: [], existingUploads: [], rightsVisible: false });
        const t1 = Date.now();
        await attachReferences(pageUploadNoRights, { frames: [], ingredients: ["/tmp/new-asset__v1.jpg"], characters: [] }, { acceptUploadRights: true });
        const uploadNoRightsElapsedMs = Date.now() - t1;
        const uploadNoRightsMetrics = pageUploadNoRights.getMetrics();
        const uploadEvents = stageEvents.splice(0);

        // Cenário C: upload novo COM rightsDialog e acceptUploadRights=false => fail-closed upload_rights_not_accepted
        const pageUploadDenied = makeSimulatedPage({ existingDefault: [], existingUploads: [], rightsVisible: true });
        let deniedCode = null;
        try {
          await attachReferences(pageUploadDenied, { frames: [], ingredients: ["/tmp/denied-asset__v1.jpg"], characters: [] }, { acceptUploadRights: false });
        } catch (err) {
          deniedCode = err?.code ?? String(err);
        }

        console.log(JSON.stringify({
          reuseElapsedMs,
          reuseMetrics,
          reuseCount: reuseEvents.filter((e) => e.reused && !e.uploaded && e.attachedConfirmed).length,
          uploadNoRightsElapsedMs,
          uploadNoRightsMetrics,
          uploadRecordedCount: uploadEvents.filter((e) => e.uploaded && !e.reused && e.attachedConfirmed).length,
          deniedCode,
        }));
        `,
      ) as Record<string, unknown>

      expect((res.reuseMetrics as Record<string, number>).attached).toBe(6)
      expect((res.reuseMetrics as Record<string, number>).uploadClicks).toBe(0)
      expect((res.reuseMetrics as Record<string, number>).setFilesCalls).toBe(0)
      expect(res.reuseCount).toBe(6)
      expect(res.reuseElapsedMs as number).toBeLessThan(3000)
      expect((res.uploadNoRightsMetrics as Record<string, number>).setFilesCalls).toBe(1)
      expect(res.uploadRecordedCount).toBe(1)
      expect(res.uploadNoRightsElapsedMs as number).toBeLessThan(2500) // NUNCA queima 10s esperando rightsDialog ausente
      expect(res.deniedCode).toBe('upload_rights_not_accepted') // preserva fail-closed
    },
  )

  it.runIf(hasFlowPilot)(
    '5. Falha na aquisição de foco (timeout de bringToFront e aba fechada): libera submitGate imediatamente sem deadlock',
    { timeout: FLOWPILOT_PROBE_TEST_TIMEOUT_MS },
    async () => {
      const root = patchedFullFlowPilotCopy()
      writeFileSync(
        path.join(root, 'dist/flow/settings-apply.js'),
        `
        export async function ensureClassicComposer() {}
        export async function applySettings() { return { cost: 0, model: "Nano Banana 2.1", modelReplaced: false }; }
        export function pickReplacement() { return null; }
        export function sameModel(a, b) { return a === b; }
        `,
      )
      writeFileSync(path.join(root, 'dist/flow/cleanup.js'), `export async function clearComposer() {}`)
      writeFileSync(
        path.join(root, 'dist/flow/references.js'),
        `
        export function planReferences() { return { frames: [], ingredients: [], characters: [] }; }
        export function assertFilesExist() {}
        export async function attachReferences() {}
        `,
      )
      writeFileSync(path.join(root, 'dist/flow/prompt.js'), `export async function fillPrompt() {}`)
      writeFileSync(path.join(root, 'dist/flow/submit.js'), `export async function submitGeneration() {}`)
      writeFileSync(
        path.join(root, 'dist/flow/results.js'),
        `
        export async function snapshotResults() { return { ids: new Set(), items: [] }; }
        export async function waitForResults() { return [{ id: "33333333-3333-4333-8333-333333333333", mediaId: "33333333-3333-4333-8333-333333333333", src: "https://lh3.googleusercontent.com/x" }]; }
        `,
      )
      writeFileSync(
        path.join(root, 'dist/flow/download.js'),
        `
        export async function leaveViewer() {}
        export async function downloadMedia() { return { path: "x.png" }; }
        export async function downloadResult(p, item, opts) { return { path: opts.outDir + "/x.png", mediaId: item.mediaId }; }
        export function writeSummary() {}
        `,
      )
      writeFileSync(
        path.join(root, 'dist/flow/navigation.js'),
        `
        export async function openHome() {}
        export async function isSignedIn() { return true; }
        export async function listProjects() { return []; }
        export async function createProject() {}
        export async function deleteProject() {}
        export async function openProject(page, id) {
          page.__url = "https://labs.google/fx/tools/flow/project/" + id;
          if (id === "proj-closed") page.__closed = true;
        }
        `,
      )
      const res = await runFlowPilotProbe(
        root,
        `
        import os from "node:os"; import fs from "node:fs"; import path from "node:path";
        const { RealFlowDriver } = await import("./dist/flow/real-driver.js");
        const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-focus-fail-"));
        const makeMockPage = (mode) => {
          const p = {
            __url: "about:blank",
            __closed: false,
            isClosed: () => p.__closed,
            url: () => p.__url,
            setDefaultTimeout: () => {},
            goto: async (u) => { p.__url = u; },
            on: () => {},
            bringToFront: mode === "hang" ? () => new Promise(() => {}) : async () => {},
            evaluate: async () => ({ visible: true, visibilityState: "visible", rafOk: true, hasPrompt: true }),
            request: {
              get: async () => ({
                ok: () => true,
                headers: () => ({ "content-type": "image/jpeg" }),
                body: async () => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(12000, 1)]),
              }),
            },
            close: async () => {},
          };
          return p;
        };
        const queueModes = ["hang", "closed", "ok"];
        const controlPage = makeMockPage("ok");
        const pages = [controlPage];
        const ctx5 = {
          pages: () => pages,
          newPage: async () => { const p = makeMockPage(queueModes.shift() || "ok"); pages.push(p); return p; },
        };
        const driver = new RealFlowDriver({});
        driver.session = {
          attach: async () => ({ contexts: () => [ctx5] }),
          page: async () => controlPage,
          applyWindowVisibility: async () => {},
        };

        // 5A: bringToFront trava => timeout finito (80ms) + incrementa focusFailures + conclui sem deadlock
        const t0 = Date.now();
        await driver.run({ id: "job-hang", request: { type: "image", project: "proj-hang", prompt: "hi", outputs: 1, outDir } });
        const hangElapsedMs = Date.now() - t0;

        // 5B: aba fecha antes do submitGate => falha rápida lane_tab_closed e libera trava imediatamente
        let closedErrCode = null;
        try {
          await driver.run({ id: "job-closed", request: { type: "image", project: "proj-closed", prompt: "hi", outputs: 1, outDir } });
        } catch (err) {
          closedErrCode = err?.code ?? err?.message;
        }

        // Job seguinte em aba saudável entra imediatamente no submitGate e conclui (prova zero deadlock)
        let nextJobEntered = false;
        await driver.run({ id: "job-ok", request: { type: "image", project: "proj-ok", prompt: "hi", outputs: 1, outDir } });
        nextJobEntered = true;
        fs.rmSync(outDir, { recursive: true, force: true });

        console.log(JSON.stringify({
          hangElapsedMs,
          closedErrCode,
          nextJobEntered,
          focusFailures: globalThis.__atlasFlowPilotConcurrency.focusFailures,
        }));
        `,
        {
          ATLAS_FLOWPILOT_MAX_CONCURRENCY: '3',
          ATLAS_FLOWPILOT_FOCUS_TIMEOUT_MS: '80',
        },
      ) as Record<string, unknown>

      expect(res.hangElapsedMs as number).toBeLessThan(1500)
      expect(res.closedErrCode).toBe('lane_tab_closed')
      expect(res.nextJobEntered).toBe(true)
      expect(res.focusFailures as number).toBeGreaterThanOrEqual(1)
    },
  )

  it.runIf(hasFlowPilot)(
    '6 & 7. Timeout durante submissão (sem el.click() no botão final + libera gate) e prevenção de gerações duplicadas (exatamente 1 clique)',
    { timeout: FLOWPILOT_PROBE_TEST_TIMEOUT_MS },
    async () => {
      const root = patchedFullFlowPilotCopy()
      const res = await runFlowPilotProbe(
        root,
        `
        const { submitGeneration } = await import("./dist/flow/submit.js");
        const { RealFlowDriver } = await import("./dist/flow/real-driver.js");

        // Cenário 6: clique primário e force falham => submitGeneration rejeita SEM chamar el.click() sintético
        let domClicks = 0;
        const makeSubmitPage = ({ failClicks = false, disableAfterMs = 150 }) => {
          let enabled = true;
          let clickCalls = 0;
          const btnLoc = {
            first: () => btnLoc,
            or: () => btnLoc,
            isVisible: async () => true,
            isEnabled: async () => enabled,
            waitFor: async () => {},
            scrollIntoViewIfNeeded: async () => {},
            click: async () => {
              clickCalls++;
              if (failClicks) throw new Error("submit_click_timeout");
              setTimeout(() => { enabled = false; }, disableAfterMs);
            },
            evaluate: async (fn) => {
              const el = {
                getAttribute: () => "Start generation",
                textContent: "Start generation",
                closest: () => ({}),
                click: () => { domClicks++; },
              };
              return fn(el);
            },
          };
          const promptLoc = {
            first: () => promptLoc,
            or: () => promptLoc,
            getByRole: () => btnLoc,
            textContent: async () => "A cinematic portrait prompt",
          };
          const spinnerLoc = {
            first: () => spinnerLoc,
            or: () => spinnerLoc,
            isVisible: async () => !enabled,
          };
          return {
            locator: (sel) => {
              if (sel.includes("flow-generate-icon-button") || sel.includes("Start generation")) return btnLoc;
              if (sel.includes("progressbar") || sel.includes("spinner")) return spinnerLoc;
              return promptLoc;
            },
            getByRole: () => btnLoc,
            waitForTimeout: async (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 40))),
            getClickCalls: () => clickCalls,
          };
        };

        const driver = new RealFlowDriver({ page: async () => null });
        let submitFailed = false;
        await driver.asJob(async () => {
          await globalThis.__atlasFlowPilotSubmitGate.acquire({
            isClosed: () => false,
            bringToFront: async () => {},
            evaluate: async () => ({ visible: true, visibilityState: "visible", rafOk: true, hasPrompt: true }),
          });
          try {
            await submitGeneration(makeSubmitPage({ failClicks: true }));
          } catch {
            submitFailed = true;
          } finally {
            globalThis.__atlasFlowPilotSubmitGate.release();
          }
        });

        // Cenário 7: botão permanece habilitado por 150ms pós-clique => submitGeneration confirma sem JAMAIS clicar 2x
        let confirmedFlag = null;
        globalThis.__atlasFlowPilotStage = {
          noteSubmitConfirmed: (c) => { confirmedFlag = c; },
        };
        const pageOnce = makeSubmitPage({ failClicks: false, disableAfterMs: 120 });
        let gateFreeAfterError = false;
        await driver.asJob(async () => {
          await globalThis.__atlasFlowPilotSubmitGate.acquire({
            isClosed: () => false,
            bringToFront: async () => {},
            evaluate: async () => ({ visible: true, visibilityState: "visible", rafOk: true, hasPrompt: true }),
          });
          gateFreeAfterError = true;
          await submitGeneration(pageOnce);
          globalThis.__atlasFlowPilotSubmitGate.release();
        });

        console.log(JSON.stringify({
          submitFailed,
          domClicks,
          gateFreeAfterError,
          singleClickCalls: pageOnce.getClickCalls(),
          confirmedFlag,
        }));
        `,
        { ATLAS_FLOWPILOT_MAX_CONCURRENCY: '3' },
      ) as Record<string, unknown>

      expect(res.submitFailed).toBe(true)
      expect(res.domClicks).toBe(0) // proibido el.click() no botão final
      expect(res.gateFreeAfterError).toBe(true) // gate foi liberado após erro
      expect(res.singleClickCalls).toBe(1) // zero clique duplicado
      expect(res.confirmedFlag).toBe(true)
    },
  )

  it('8. Preservação de jobs existentes e recibos atlas-image (recupera mídia gerada e extrai providerTimings sem duplicar job)', async () => {
    const receipt = {
      projectId: 'proj-rio-de-graca',
      mediaIds: ['aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'],
      submittedAt: '2026-12-05T12:00:00.000Z',
      generatedAt: '2026-12-05T12:00:32.000Z',
      timings: {
        gateWaitMs: 620,
        focusAcquireMs: 95,
        clearComposerMs: 540,
        applySettingsMs: 980,
        referencesAttachMs: 4120,
        referenceUploadMs: 0,
        referencesTotalCount: 6,
        referencesReusedCount: 6,
        referencesUploadedCount: 0,
        fillPromptMs: 210,
        gridSettleMs: 0,
        submitMs: 430,
        submitConfirmed: true,
        preSubmitTotalMs: 6995,
        generationMs: 32000,
      },
    }

    const extracted = extractProviderJobTimingsFromDto({
      note: 'atlas-image:' + JSON.stringify(receipt),
    })
    expect(extracted).toMatchObject({
      gateWaitMs: 620,
      focusAcquireMs: 95,
      referencesAttachMs: 4120,
      referencesReusedCount: 6,
      referencesUploadedCount: 0,
      gridSettleMs: 0,
      submitConfirmed: true,
      preSubmitTotalMs: 6995,
      generationMs: 32000,
    })

    // Job interrompido após geração no Flow deve ser recuperado pelo recibo atlas-image sem criar novo POST /jobs
    const mockFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          id: 'job-interrupted-1',
          status: 'interrupted',
          request: { type: 'image', project: 'proj-rio-de-graca', model: 'Nano Banana 2.1' },
          credits: 0,
          note: 'atlas-image:' + JSON.stringify(receipt),
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      )

    const provider = new FlowPilotHttpProvider(
      () => ({
        httpUrl: 'http://127.0.0.1:47820',
        authToken: 'test-token',
      }),
      { fetchImpl: mockFetch },
    )

    const result = await provider.getJob('job-interrupted-1')
    expect(result.status).toBe('completed')
    expect(result.assets).toHaveLength(1)
    expect(result.assets?.[0]?.id).toBe('aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee')
    expect(result.assets?.[0]?.metadata?.downloadFromProject).toBe('proj-rio-de-graca')
    expect(result.providerTimings?.preSubmitTotalMs).toBe(6995)
    expect(result.providerTimings?.referencesReusedCount).toBe(6)
  })

  it('9. Recuperação após reinício e isolamento de namespaces no flowPreflightCache (impede downgrade silencioso Nano Banana 2.1 → Nano Banana Pro)', () => {
    resetFlowPreflightCacheForTests()

    const common = {
      scope: 'http:http://127.0.0.1:47820',
      flowPilotVersion: '0.1.5',
      compatRevision: 'selector-v6',
      accountId: 'user@example.com',
      modelId: 'image:Nano Banana 2.1',
      expectedFreeOnly: false,
    }

    // Referência grava RefPreflightCachedPayload (tem chosenModelId, NÃO tem matchedModelId)
    recordFlowPreflightSuccess(
      { ...common, namespace: 'reference_image' },
      { chosenModelId: 'Nano Banana 2.1', providerQuotedPerImage: 0, flowBalanceBefore: 200 },
    )

    // Frame de cena consulta namespace 'scene_image': DEVE dar cache MISS (jamais ler payload de referência sem matchedModelId)
    const sceneMiss = getValidFlowPreflight<{ matchedModelId: string }>({
      ...common,
      namespace: 'scene_image',
    })
    expect(sceneMiss).toBeNull()

    // Chaves são estritamente distintas
    expect(buildFlowPreflightCacheKey({ ...common, namespace: 'reference_image' })).not.toBe(
      buildFlowPreflightCacheKey({ ...common, namespace: 'scene_image' }),
    )

    // Frame grava SceneImagePreflightPayload no seu próprio namespace
    recordFlowPreflightSuccess(
      { ...common, namespace: 'scene_image' },
      { matchedModelId: 'Nano Banana 2.1', quotedCredits: 0, providerMaxRefs: 10 },
    )

    // Ambos coexistem íntegros sem contaminação cruzada
    const refHit = getValidFlowPreflight<{ chosenModelId: string }>({
      ...common,
      namespace: 'reference_image',
    })
    const sceneHit = getValidFlowPreflight<{ matchedModelId: string }>({
      ...common,
      namespace: 'scene_image',
    })
    expect(refHit?.payload.chosenModelId).toBe('Nano Banana 2.1')
    expect(sceneHit?.payload.matchedModelId).toBe('Nano Banana 2.1')
    expect(getFlowPreflightCacheStats().entries).toBe(2)

    // Reinício do FlowPilot (nova instância) invalida todo o cache de preflight com segurança
    observeFlowPilotInstance(common.scope, { version: '0.1.5', instanceId: 'pid-1000', accountId: 'user@example.com' })
    const restartObs = observeFlowPilotInstance(common.scope, {
      version: '0.1.5',
      instanceId: 'pid-2000',
      accountId: 'user@example.com',
    })
    expect(restartObs.invalidated).toBe(true)
    expect(restartObs.reason).toBe('flowpilot_restart_detected')
    expect(getFlowPreflightCacheStats().entries).toBe(0)

    // Verifica que FlowStageTimingsRecorder agrega p50, p95, falhas, retentativas e imagens aprovadas/min
    const rec = new FlowStageTimingsRecorder(50)
    for (let i = 0; i < 6; i += 1) {
      rec.record({
        runId: 'run-bench',
        targetKind: 'frame',
        targetId: `V0${i + 1}`,
        ...mapProviderTimingsToStagePatch({
          gateWaitMs: 200 + i * 100,
          focusAcquireMs: 90 + i * 10,
          referencesAttachMs: 4000 + i * 300,
          referenceUploadMs: 0,
          referencesTotalCount: 6,
          referencesReusedCount: 6,
          referencesUploadedCount: 0,
          preSubmitTotalMs: 8000 + i * 1000,
          generationMs: 28000 + i * 1000,
        }),
        downloadMs: 6000,
        qcMs: 32000,
        outcome: i === 5 ? 'rejected' : 'approved',
        retryAttempt: i === 5 ? 1 : 0,
        timestamps: {
          submittedAt: new Date(Date.parse('2026-12-05T12:00:00.000Z') + i * 20_000).toISOString(),
          qcFinishedAt: new Date(Date.parse('2026-12-05T12:01:00.000Z') + i * 20_000).toISOString(),
        },
      })
    }
    const snap = rec.getSnapshot()
    expect(snap.byStage.preSubmitTotalMs.p50Ms).toBe(10500)
    expect(snap.byStage.preSubmitTotalMs.p95Ms).toBe(13000)
    expect(snap.summary.approvedCount).toBe(5)
    expect(snap.summary.rejectedCount).toBe(1)
    expect(snap.summary.retryCount).toBe(1)
    expect(snap.summary.referencesReusedCount).toBe(36)
    expect(snap.summary.referencesUploadedCount).toBe(0)
    expect(snap.summary.approvedImagesPerMinute).toBeGreaterThan(0)
  })

  it.runIf(hasFlowPilot)(
    '10. Invariante 1: bringToFront() tardio após timeout nunca rouba foco de outra produção e re-afirma dono atual',
    { timeout: FLOWPILOT_PROBE_TEST_TIMEOUT_MS },
    async () => {
      const root = patchedFullFlowPilotCopy()
      const res = await runFlowPilotProbe(
        root,
        `
        await import("./dist/flow/real-driver.js");
        const events = [];
        let resolveLateA;
        const pageA = {
          __name: "A",
          isClosed: () => false,
          bringToFront: () => new Promise((resolve) => {
            events.push("A:bring_start");
            resolveLateA = () => { events.push("A:bring_late_resolved"); resolve(); };
          }),
          evaluate: async () => ({ visible: true, visibilityState: "visible", rafOk: true, hasPrompt: true }),
        };
        const pageB = {
          __name: "B",
          isClosed: () => false,
          bringToFront: async () => { events.push("B:bring_ok"); },
          evaluate: async () => ({ visible: true, visibilityState: "visible", rafOk: true, hasPrompt: true }),
        };

        // Usa driver real via run() stubado para entrar em __atlasInLane com contexto ALS
        const { RealFlowDriver } = await import("./dist/flow/real-driver.js");
        const driver = new RealFlowDriver({});
        let gateBHeldResolve;
        const gateBReady = new Promise((r) => { gateBHeldResolve = r; });
        let releaseBNow;
        const waitReleaseB = new Promise((r) => { releaseBNow = r; });

        // Injeta páginas diretamente no mapa de raias
        driver.__atlasLanes = new Map([
          ["p:projA", { key: "p:projA", turn: Promise.resolve(), page: pageA, active: 0, timer: null, lastUsedAt: 0 }],
          ["p:projB", { key: "p:projB", turn: Promise.resolve(), page: pageB, active: 0, timer: null, lastUsedAt: 0 }],
        ]);
        driver.session = {
          attach: async () => ({ contexts: () => [{ pages: () => [pageA, pageB], newPage: async () => pageA }] }),
          page: async () => pageA,
          applyWindowVisibility: async () => {},
        };

        // Sobrescreve runJob só para controlar acquire/release exatos
        driver.runJob = async (job) => {
          await globalThis.__atlasFlowPilotSubmitGate.acquire(job.id === "A" ? pageA : pageB);
          if (job.id === "B") {
            gateBHeldResolve();
            await waitReleaseB;
            await globalThis.__atlasFlowPilotFocusGuard.ensureOwner(pageB);
          }
          globalThis.__atlasFlowPilotSubmitGate.release();
          return { results: [], credits: 0, modelUsed: "Nano Banana 2.1" };
        };

        const pA = driver.run({ id: "A", request: { type: "image", project: "projA", prompt: "a", outputs: 1 } });
        await pA; // A deu timeout de bringToFront (80ms) e liberou o gate!

        const pB = driver.run({ id: "B", request: { type: "image", project: "projB", prompt: "b", outputs: 1 } });
        await gateBReady; // B agora é o dono ativo do submitGate!

        // Agora o bringToFront antigo da aba A resolve TARDIAMENTE enquanto B segura o gate!
        resolveLateA();
        await new Promise((r) => setTimeout(r, 30));
        releaseBNow();
        await pB;

        const stats = globalThis.__atlasFlowPilotConcurrency;
        console.log(JSON.stringify({
          events,
          lateFocusReasserted: stats.lateFocusReasserted,
          lastEvent: events[events.length - 1],
          bBringCount: events.filter((e) => e === "B:bring_ok").length,
        }));
        `,
        {
          ATLAS_FLOWPILOT_MAX_CONCURRENCY: '3',
          ATLAS_FLOWPILOT_FOCUS_TIMEOUT_MS: '80',
        },
      ) as Record<string, unknown>

      expect(res.lateFocusReasserted as number).toBeGreaterThanOrEqual(1)
      expect(res.bBringCount as number).toBeGreaterThanOrEqual(2) // inicial + re-afirmação após resolução tardia de A
      expect(res.lastEvent).toBe('B:bring_ok')
    },
  )

  it.runIf(hasFlowPilot)(
    '11. Invariante 2: exclusão mútua estrita entre foco de download (__atlasWithViewerFocus) e submitGate (zero disputa de foco)',
    { timeout: FLOWPILOT_PROBE_TEST_TIMEOUT_MS },
    async () => {
      const root = patchedFullFlowPilotCopy()
      const res = await runFlowPilotProbe(
        root,
        `
        const { RealFlowDriver } = await import("./dist/flow/real-driver.js");
        const driver = new RealFlowDriver({});
        const trace = [];
        let overlapDetected = false;
        const checkMutualExclusion = (tag) => {
          const g = globalThis.__atlasFlowPilotFocusGuard;
          if (g.isSubmitGateHeld() && g.isViewerFocusHeld()) overlapDetected = true;
          trace.push({ tag, gate: g.isSubmitGateHeld(), viewer: g.isViewerFocusHeld(), t: Date.now() });
        };
        const makePage = (id) => ({
          isClosed: () => false,
          bringToFront: async () => { checkMutualExclusion(id + ":bring"); },
          evaluate: async () => ({ visible: true, visibilityState: "visible", rafOk: true, hasPrompt: true }),
        });
        const pageA = makePage("submitA");
        const pageB = makePage("viewerB");
        driver.__atlasLanes = new Map([
          ["p:projA", { key: "p:projA", turn: Promise.resolve(), page: pageA, active: 0, timer: null, lastUsedAt: 0 }],
        ]);
        driver.session = {
          attach: async () => ({ contexts: () => [{ pages: () => [pageA, pageB], newPage: async () => pageA }] }),
          page: async () => pageA,
          applyWindowVisibility: async () => {},
        };
        let gateEntered;
        const gateEnteredP = new Promise((r) => { gateEntered = r; });
        driver.runJob = async () => {
          await globalThis.__atlasFlowPilotSubmitGate.acquire(pageA);
          checkMutualExclusion("submitA:start");
          gateEntered();
          await new Promise((r) => setTimeout(r, 120));
          checkMutualExclusion("submitA:end");
          globalThis.__atlasFlowPilotSubmitGate.release();
          return { results: [], credits: 0, modelUsed: "Nano Banana 2.1" };
        };

        const pSubmit = driver.run({ id: "subA", request: { type: "image", project: "projA", prompt: "a", outputs: 1 } });
        await gateEnteredP;
        // Dispara download viewer enquanto submitGate está retido por submitA
        const pViewer = globalThis.__atlasFlowPilotFocusGuard.withViewerFocus(pageB, async () => {
          checkMutualExclusion("viewerB:inside");
          await new Promise((r) => setTimeout(r, 60));
        });
        await Promise.all([pSubmit, pViewer]);

        const idxSubmitEnd = trace.findIndex((e) => e.tag === "submitA:end");
        const idxViewerBring = trace.findIndex((e) => e.tag === "viewerB:bring");
        const idxViewerInside = trace.findIndex((e) => e.tag === "viewerB:inside");
        console.log(JSON.stringify({
          overlapDetected,
          viewerWaitedForSubmitEnd: idxSubmitEnd >= 0 && idxViewerBring > idxSubmitEnd && idxViewerInside > idxSubmitEnd,
          viewerFocusWaitsForGate: globalThis.__atlasFlowPilotConcurrency.viewerFocusWaitsForGate,
        }));
        `,
        { ATLAS_FLOWPILOT_MAX_CONCURRENCY: '3' },
      ) as Record<string, unknown>

      expect(res.overlapDetected).toBe(false)
      expect(res.viewerWaitedForSubmitEnd).toBe(true)
      expect(res.viewerFocusWaitsForGate as number).toBeGreaterThanOrEqual(1)
    },
  )

  it.runIf(hasFlowPilot)(
    '12. Invariante 3: timeout ambíguo no botão Start generation nunca clica 2x e sinaliza post_submit_uncertain para reconciliação',
    { timeout: FLOWPILOT_PROBE_TEST_TIMEOUT_MS },
    async () => {
      const root = patchedFullFlowPilotCopy()
      const res = await runFlowPilotProbe(
        root,
        `
        const { submitGeneration } = await import("./dist/flow/submit.js");
        const makePage = ({ clickBehavior, disableAfterClick = false }) => {
          let enabled = true;
          let calls = 0;
          const btnLoc = {
            first: () => btnLoc,
            or: () => btnLoc,
            isVisible: async () => true,
            isEnabled: async () => enabled,
            waitFor: async () => {},
            click: async (opts) => {
              calls += 1;
              if (clickBehavior === "ambiguous_timeout") {
                if (disableAfterClick) enabled = false;
                throw new Error("locator.click: Timeout 4000ms exceeded.");
              }
              if (clickBehavior === "intercepted_then_ok" && !opts?.force) {
                throw new Error("subtree intercepts pointer events");
              }
              enabled = false;
            },
          };
          const promptLoc = {
            first: () => promptLoc,
            or: () => promptLoc,
            getByRole: () => btnLoc,
            textContent: async () => "Cinematic gospel worship stage",
          };
          const spinnerLoc = {
            first: () => spinnerLoc,
            or: () => spinnerLoc,
            isVisible: async () => !enabled,
          };
          return {
            locator: (sel) => {
              if (sel.includes("flow-generate-icon-button") || sel.includes("Start generation")) return btnLoc;
              if (sel.includes("progressbar") || sel.includes("spinner")) return spinnerLoc;
              return promptLoc;
            },
            getByRole: () => btnLoc,
            waitForTimeout: async (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 25))),
            getCalls: () => calls,
          };
        };

        // Caso A: timeout ambíguo SEM evidência de envio => 1 clique apenas + erro post_submit_uncertain
        const pageAmbiguous = makePage({ clickBehavior: "ambiguous_timeout", disableAfterClick: false });
        let ambiguousErr = null;
        try {
          await submitGeneration(pageAmbiguous);
        } catch (err) {
          ambiguousErr = { code: err?.code ?? null, message: err?.message ?? String(err) };
        }

        // Caso B: timeout ambíguo MAS botão desabilitou (clique chegou ao Flow) => 1 clique apenas + confirma sem duplicar!
        const pageConfirmed = makePage({ clickBehavior: "ambiguous_timeout", disableAfterClick: true });
        let confirmedThrew = false;
        try {
          await submitGeneration(pageConfirmed);
        } catch {
          confirmedThrew = true;
        }

        // Caso C: erro comprovadamente pré-clique (intercepts pointer events) com compositor intacto => 1 retry force permitido
        const pageIntercepted = makePage({ clickBehavior: "intercepted_then_ok", disableAfterClick: false });
        let interceptedThrew = false;
        try {
          await submitGeneration(pageIntercepted);
        } catch {
          interceptedThrew = true;
        }

        console.log(JSON.stringify({
          ambiguousCalls: pageAmbiguous.getCalls(),
          ambiguousErr,
          confirmedCalls: pageConfirmed.getCalls(),
          confirmedThrew,
          interceptedCalls: pageIntercepted.getCalls(),
          interceptedThrew,
        }));
        `,
      ) as Record<string, unknown>

      expect(res.ambiguousCalls).toBe(1) // ZERO segundo clique após timeout ambíguo
      const errObj = res.ambiguousErr as { code: string; message: string }
      expect(errObj.code).toBe('post_submit_uncertain')
      expect(isFlowTimeoutOrPostSubmitUncertainError(errObj.code, errObj.message)).toBe(true)
      expect(res.confirmedCalls).toBe(1)
      expect(res.confirmedThrew).toBe(false)
      expect(res.interceptedCalls).toBe(2) // hit-test pré-clique comprovado permite 1 clique force
      expect(res.interceptedThrew).toBe(false)
    },
  )

  it.runIf(hasFlowPilot)(
    '13. Invariante 4: timeout adaptativo de creditLine usa 2500ms em modelo novo/trocado/maxCredits=0 e impede cobrança silenciosa de imagem',
    { timeout: FLOWPILOT_PROBE_TEST_TIMEOUT_MS },
    async () => {
      const root = patchedFullFlowPilotCopy()
      const res = await runFlowPilotProbe(
        root,
        `
        const { applySettings } = await import("./dist/flow/settings-apply.js");
        const creditTimeouts = [];
        let currentModel = "Nano Banana 2.1";
        let currentMode = "image";
        let currentOutputs = 1;
        let currentCreditText = null;
        const makeLoc = (kind, extra = {}) => {
          const loc = {
            first: () => loc,
            last: () => loc,
            nth: (i) => makeLoc(kind + "_nth", { ...extra, idx: i }),
            or: () => loc,
            filter: (f) => makeLoc(kind + "_f", { ...extra, f }),
            getByRole: (r, o) => makeLoc(kind + "_role_" + r, { ...extra, r, o }),
            locator: (s) => makeLoc(kind + "_sub", { ...extra, s }),
            isVisible: async () => {
              if (kind === "backdrop" || kind === "radix" || kind === "addPopover" || kind === "mediaDialog") return false;
              return true;
            },
            isEnabled: async () => true,
            waitFor: async () => {},
            getAttribute: async (attr) => {
              if (attr === "aria-checked" || attr === "aria-pressed") {
                if (kind === "mode_btn") return extra.mode === currentMode ? "true" : "false";
                if (kind === "output_chip") return extra.n === currentOutputs ? "true" : "false";
                if (kind === "ratio_chip") return "true";
              }
              return null;
            },
            textContent: async (opts) => {
              if (kind === "credit_line") {
                creditTimeouts.push(opts?.timeout ?? null);
                if (currentCreditText === null) throw new Error("credit_line_timeout");
                return currentCreditText;
              }
              if (kind === "settings_trigger") {
                return (currentMode === "video" ? "Video" : "Image") + " crop_16_9 x" + currentOutputs;
              }
              if (kind === "model_dropdown") return currentModel + " arrow_drop_down";
              return "";
            },
            allTextContents: async () => ["Nano Banana 2.1", "Nano Banana Pro"],
            click: async () => {
              if (kind === "mode_btn" && extra.mode) currentMode = extra.mode;
              if (kind === "output_chip" && extra.n) currentOutputs = extra.n;
              if (kind === "model_items_nth") {
                currentModel = extra.idx === 1 ? "Nano Banana Pro" : "Nano Banana 2.1";
              }
            },
          };
          return loc;
        };
        const page = {
          locator: (sel) => {
            if (sel.includes("add-menu-popover-container")) return makeLoc("addPopover");
            if (sel.includes("cdk-overlay-backdrop")) return makeLoc("backdrop");
            if (sel.includes("radix-popper")) return makeLoc("radix");
            if (sel.includes("Select model family")) return makeLoc("model_dropdown");
            if (sel.includes("role=menuitem")) return makeLoc("model_items");
            if (sel.includes("Settings") || sel.includes("x[1-4]") || sel.includes("aria-haspopup")) return makeLoc("settings_trigger");
            if (sel.includes("crop_")) return makeLoc("ratio_chip");
            if (sel.includes("button")) return makeLoc("output_chip", { n: currentOutputs });
            return makeLoc("other", { sel });
          },
          getByRole: (role, opts) => {
            if (role === "tab" || role === "radio") {
              const nameStr = String(opts?.name ?? "");
              if (/video/i.test(nameStr)) return makeLoc("mode_btn", { mode: "video" });
              if (/image/i.test(nameStr)) return makeLoc("mode_btn", { mode: "image" });
              const mx = /x(\\d)/.exec(nameStr);
              if (mx) return makeLoc("output_chip", { n: Number(mx[1]) });
              return makeLoc("ratio_chip");
            }
            if (role === "dialog") return makeLoc("mediaDialog");
            return makeLoc("other_role", { role, opts });
          },
          getByText: (re) => {
            if (String(re).includes("credit") || String(re).includes("Generating")) return makeLoc("credit_line");
            return makeLoc("other_text");
          },
          keyboard: { press: async () => {} },
          waitForTimeout: async () => {},
        };

        // 1) Primeira chamada Nano Banana 2.1 (sem creditLine): exige leitura completa 2500ms
        currentCreditText = null;
        const r1 = await applySettings(page, { type: "image", model: "Nano Banana 2.1", outputs: 1 });
        // 2) Segunda chamada inalterada no mesmo modelo já confirmado gratuito: 800ms
        const r2 = await applySettings(page, { type: "image", model: "Nano Banana 2.1", outputs: 1 });
        // 3) Troca para Nano Banana Pro (pago 10 créditos): exige leitura completa 2500ms e captura cost=10!
        currentCreditText = "Generating will use 10 credits";
        const r3 = await applySettings(page, { type: "image", model: "Nano Banana Pro", outputs: 1 });
        // 4) Volta para Nano Banana 2.1 com maxCredits=0 (free_only): exige leitura completa 2500ms!
        currentCreditText = null;
        const r4 = await applySettings(page, { type: "image", model: "Nano Banana 2.1", outputs: 1, maxCredits: 0 });
        // 5) Modelo antes gratuito passa a exibir 5 créditos: captura cost=5 e invalida cache de gratuito
        currentCreditText = "Generating will use 5 credits";
        const r5 = await applySettings(page, { type: "image", model: "Nano Banana 2.1", outputs: 1 });
        currentCreditText = null;
        const r6 = await applySettings(page, { type: "image", model: "Nano Banana 2.1", outputs: 1 });

        console.log(JSON.stringify({
          creditTimeouts,
          costs: [r1.cost, r2.cost, r3.cost, r4.cost, r5.cost, r6.cost],
          models: [r1.model, r2.model, r3.model, r4.model, r5.model, r6.model],
        }));
        `,
      ) as Record<string, unknown>

      expect(res.creditTimeouts).toEqual([2500, 800, 2500, 2500, 800, 2500])
      expect(res.costs).toEqual([0, 0, 10, 0, 5, 0])
      expect((res.models as string[])[2]).toBe('Nano Banana Pro')
    },
  )

  it.runIf(hasFlowPilot)(
    '14. Invariante 5: reutilização de referências distingue versões diferentes de arquivos com mesmo nome (otimizador + hook references.js)',
    async () => {
      // Camada A: prepareAuditedReferenceTransport em referenceTransportOptimizer.ts
      const projDir = mkdtempSync(path.join(os.tmpdir(), 'atlas-ref-ver-'))
      tmpDirs.push(projDir)
      const unversionedPath = path.join(projDir, 'portrait_custom.png')
      const versionedPath = path.join(projDir, 'ref-01-cantor_v1.png')
      const hashedSheetPath = path.join(projDir, 'charactersheet-20261128150610-42e8a51b.png')

      // Cabeçalho mínimo PNG válido (24 bytes + payload distinto)
      const makePng = (fillByte: number) => {
        const b = Buffer.alloc(64, fillByte)
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0)
        b.writeUInt32BE(13, 8)
        b.write('IHDR', 12, 'ascii')
        b.writeUInt32BE(512, 16)
        b.writeUInt32BE(512, 20)
        return b
      }

      writeFileSync(unversionedPath, makePng(0x11))
      const auditV1 = await prepareAuditedReferenceTransport({
        sourceRefId: 'custom-portrait',
        canonicalPath: unversionedPath,
        projectRootDir: projDir,
      })
      // Sobrescreve o MESMO arquivo com conteúdo diferente
      writeFileSync(unversionedPath, makePng(0x22))
      const auditV2 = await prepareAuditedReferenceTransport({
        sourceRefId: 'custom-portrait',
        canonicalPath: unversionedPath,
        projectRootDir: projDir,
      })

      expect(auditV1.dispatchedToProvider.usedDerivative).toBe(false)
      expect(auditV2.dispatchedToProvider.usedDerivative).toBe(false)
      expect(auditV1.dispatchedToProvider.fileName).toMatch(/^portrait_custom_h[0-9a-f]{12}\.png$/)
      expect(auditV2.dispatchedToProvider.fileName).toMatch(/^portrait_custom_h[0-9a-f]{12}\.png$/)
      expect(auditV1.dispatchedToProvider.fileName).not.toBe(auditV2.dispatchedToProvider.fileName)
      expect(existsSync(auditV1.dispatchedToProvider.filePath)).toBe(true)
      expect(existsSync(auditV2.dispatchedToProvider.filePath)).toBe(true)

      // Arquivos já versionados (_v1) ou com sufixo de hash preservam nome exato (100% reuso remoto!)
      writeFileSync(versionedPath, makePng(0x33))
      writeFileSync(hashedSheetPath, makePng(0x44))
      const auditVersioned = await prepareAuditedReferenceTransport({
        sourceRefId: 'ref-01-cantor',
        canonicalPath: versionedPath,
        projectRootDir: projDir,
      })
      const auditHashed = await prepareAuditedReferenceTransport({
        sourceRefId: 'perm-cantor',
        canonicalPath: hashedSheetPath,
        projectRootDir: projDir,
      })
      expect(auditVersioned.dispatchedToProvider.fileName).toBe('ref-01-cantor_v1.png')
      expect(auditHashed.dispatchedToProvider.fileName).toBe('charactersheet-20261128150610-42e8a51b.png')

      // Camada B: hook references.js detecta mudança de conteúdo no mesmo nome no mesmo projeto e evita reuso obsoleto
      const root = patchedFullFlowPilotCopy()
      const refFile = path.join(projDir, 'cantor_same_name_v1.jpg')
      writeFileSync(refFile, Buffer.from('VERSION-A-PIXELS-111111111111111111'))
      const res = await runFlowPilotProbe(
        root,
        `
        import fs from "node:fs";
        const { attachReferences } = await import("./dist/flow/references.js");
        const events = [];
        globalThis.__atlasFlowPilotStage = { recordRef: (e) => events.push(e) };
        const uploadedNames = [];
        const pool = new Set();
        let panelOpen = false;
        let searchText = "";
        let attached = 0;
        const matchesPool = (re) => {
          for (const n of pool) {
            if ((!searchText || n.toLowerCase().includes(searchText.toLowerCase())) && re.test(n)) return n;
          }
          return null;
        };
        const makeLoc = (kind, extra = {}) => {
          const loc = {
            first: () => loc,
            last: () => loc,
            or: (other) => ({
              first: () => ({
                waitFor: async () => {
                  const t0 = Date.now();
                  while (Date.now() - t0 < 150) {
                    if ((await loc.isVisible()) || (await other.isVisible())) return;
                    await new Promise((r) => setTimeout(r, 15));
                  }
                  throw new Error("or_timeout");
                },
                isVisible: async () => (await loc.isVisible()) || (await other.isVisible()),
              }),
            }),
            filter: ({ hasText }) => makeLoc(kind + "_f", { ...extra, hasText }),
            getByRole: (role, opts) => makeLoc(kind + "_role_" + role, { ...extra, role, roleOpts: opts }),
            locator: (sel) => makeLoc(kind + "_loc", { ...extra, sel }),
            count: async () => (kind === "attached" ? attached : (await loc.isVisible() ? 1 : 0)),
            isVisible: async () => {
              if (kind === "panel" || kind === "panel_role_textbox") return panelOpen;
              if (kind === "panel_loc_f" && extra.hasText === "Uploads") return panelOpen;
              if (kind === "panel_role_button" && extra.roleOpts?.name?.test?.("Upload media")) return panelOpen;
              if (kind === "panel_role_option") return panelOpen && Boolean(matchesPool(extra.roleOpts.name));
              if (kind === "add_btn") return true;
              return false;
            },
            waitFor: async ({ state } = {}) => {
              const want = state !== "hidden";
              const t0 = Date.now();
              while (Date.now() - t0 < 150) {
                if ((await loc.isVisible()) === want) return;
                await new Promise((r) => setTimeout(r, 15));
              }
              if ((await loc.isVisible()) !== want) throw new Error("waitFor_timeout:" + kind);
            },
            fill: async (v) => { searchText = String(v ?? ""); },
            click: async () => {
              if (kind === "add_btn") { panelOpen = true; searchText = ""; return; }
              if (kind === "panel_role_option") { attached += 1; panelOpen = false; return; }
            },
          };
          return loc;
        };
        const page = {
          url: () => "https://labs.google/fx/tools/flow/project/11111111-1111-4111-8111-111111111111",
          locator: (sel) => {
            if (sel.includes("add-menu-popover-container")) return makeLoc("panel");
            if (sel.includes("Add ingredients")) return makeLoc("add_btn");
            if (sel.includes("flow-prompt-box img")) return makeLoc("attached");
            return makeLoc("other");
          },
          getByRole: () => makeLoc("other_role"),
          keyboard: { press: async (k) => { if (k === "Escape") panelOpen = false; } },
          waitForTimeout: async (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 20))),
          waitForEvent: async () => ({
            setFiles: async (f) => {
              const base = f.split(/[\\\\/]/).pop().replace(/\\.[^.]+$/, "");
              uploadedNames.push(base);
              pool.add(base);
            },
          }),
        };

        const refPath = ${JSON.stringify(refFile)};
        // 1ª chamada: versão A sobe como cantor_same_name_v1
        await attachReferences(page, { frames: [], ingredients: [refPath], characters: [] }, { acceptUploadRights: true });
        // 2ª chamada: mesmos bytes => REUSO 100% (0 uploads)
        await attachReferences(page, { frames: [], ingredients: [refPath], characters: [] }, { acceptUploadRights: true });
        // 3ª chamada: arquivo sobrescrito com bytes da versão B => NUNCA reutiliza o asset antigo; sobe com sufixo __h<sha12>!
        fs.writeFileSync(refPath, Buffer.from("VERSION-B-COMPLETELY-NEW-PIXELS-99999999"));
        await attachReferences(page, { frames: [], ingredients: [refPath], characters: [] }, { acceptUploadRights: true });

        console.log(JSON.stringify({ uploadedNames, events }));
        `,
      ) as { uploadedNames: string[]; events: Array<{ file: string; reused: boolean; uploaded: boolean }> }

      expect(res.uploadedNames).toHaveLength(2)
      expect(res.uploadedNames[0]).toBe('cantor_same_name_v1')
      expect(res.uploadedNames[1]).toMatch(/^cantor_same_name_v1__h[0-9a-f]{12}$/)
      expect(res.events).toHaveLength(3)
      expect(res.events[0]).toMatchObject({ file: 'cantor_same_name_v1', uploaded: true, reused: false })
      expect(res.events[1]).toMatchObject({ file: 'cantor_same_name_v1', uploaded: false, reused: true })
      expect(res.events[2]).toMatchObject({ uploaded: true, reused: false })
      expect(res.events[2]!.file).toBe(res.uploadedNames[1])
    },
  )
})
