import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import {
  FLOWPILOT_COMPAT_HOOK_VERSION,
  rulesForRevision,
} from './flowCompatRegistry'
import {
  getFlowPilotCompatRuntimeDiagnostics,
  resetFlowPilotCompatRuntimeDiagnosticsForTest,
  transformFlowPilotModuleSource,
} from '../flowPilotSelectorCompatHooks'

function resolveFlowPilotDir(): string | null {
  const candidates = [
    process.env.ATLAS_FLOWPILOT_DIR,
    path.resolve(process.cwd(), '..', 'FlowPilot-v015'),
  ].filter((x): x is string => Boolean(x && x.trim()))
  for (const dir of candidates) {
    if (existsSync(path.join(dir, 'dist', 'flow', 'references.js'))) return dir
  }
  return null
}

const FLOWPILOT_DIR = resolveFlowPilotDir()
const hasFlowPilot = FLOWPILOT_DIR !== null
const tmpDirs: string[] = []

afterAll(() => {
  for (const d of tmpDirs) rmSync(d, { recursive: true, force: true })
})

function patchedFlowPilotCopy(): string {
  if (!FLOWPILOT_DIR) throw new Error('FlowPilot-v015 não encontrado')
  const root = mkdtempSync(path.join(os.tmpdir(), 'atlas-fp-multiref-'))
  tmpDirs.push(root)
  cpSync(path.join(FLOWPILOT_DIR, 'dist'), path.join(root, 'dist'), { recursive: true })
  writeFileSync(path.join(root, 'package.json'), readFileSync(path.join(FLOWPILOT_DIR, 'package.json')))
  symlinkSync(path.join(FLOWPILOT_DIR, 'node_modules'), path.join(root, 'node_modules'), 'junction')
  const rels = [
    'dist/flow/overlays.js',
    'dist/flow/references.js',
    'dist/flow/selectors.js',
  ]
  for (const rel of rels) {
    const file = path.join(root, rel)
    if (!existsSync(file)) continue
    writeFileSync(file, transformFlowPilotModuleSource(file, readFileSync(file, 'utf8')))
  }
  return root
}

function runNode(root: string, script: string): Record<string, unknown> {
  const file = path.join(root, `probe-${Math.random().toString(36).slice(2)}.mjs`)
  writeFileSync(file, script)
  const out = execFileSync(process.execPath, [file], {
    env: { ...process.env },
    encoding: 'utf8',
    timeout: 60_000,
  })
  return JSON.parse(out.trim().split('\n').pop() as string) as Record<string, unknown>
}

/**
 * Helper compartilhado em JS puro para os probes Node: simula a interface real do Google Flow
 * (popover `add-menu-popover-container` ou `mediaDialog`, tokens `/asb/<token>=s512-rw` vs `=s1600-rw`,
 * instabilidade de layout/spinner pós-upload, cliques engolidos no 1º clique, clique real via `page.mouse`,
 * auto-anexo tardio e troca/evicção silenciosa de chips).
 */
const SIMULATOR_HELPER_JS = `
function makeRichFlowPage(cfg = {}) {
  const {
    mode = "panel",
    existingMap = {},
    swallowPrimaryClickFor = new Set(),
    closePanelWithoutAttachOnceFor = new Set(),
    neverAttachFor = new Set(),
    unstablePollsFor = {},
    wrongChipTokenFor = {},
    autoAttachOnUploadFor = new Set(),
    corruptChipAfterCount = null,
    hiddenTabFor = new Set(),
    vanishingConfirm = false,
  } = cfg;

  const library = new Map(Object.entries(existingMap)); // base -> asbToken
  const chips = []; // array of { src, alt, mediaId }
  let containerOpen = false;
  let searchText = "";
  let currentTab = "Recent";
  const log = {
    hovers: [],
    primaryClicks: [],
    forceClicks: [],
    mouseClicks: [],
    domClicks: 0,
    uploads: [],
    reopens: 0,
    unboundedWaits: [],
    attemptedSearchBases: [],
  };
  const pollCounter = new Map();
  const swallowedOnce = new Set();
  const closedOnce = new Set();
  let pendingConfirm = null;

  const findMatchingBase = (re) => {
    for (const base of library.keys()) {
      const matchesSearch = !searchText || base.toLowerCase().includes(searchText.toLowerCase());
      if (matchesSearch && re.test(base + ".jpg Image")) return base;
      if (matchesSearch && re.test(base)) return base;
    }
    return null;
  };

  const attachTokenForBase = (base) => {
    const token = wrongChipTokenFor[base] || library.get(base);
    if (!token) throw new Error("missing_token_for:" + base);
    chips.push({
      src: "https://flow.google.com/asb/" + token + "=s1600-rw",
      alt: "Ingredient image",
      mediaId: "",
    });
    if (corruptChipAfterCount && chips.length === corruptChipAfterCount.atCount) {
      chips[corruptChipAfterCount.replaceIndex].src =
        "https://flow.google.com/asb/" + corruptChipAfterCount.withToken + "=s1600-rw";
    }
  };

  const makeLoc = (kind, extra = {}) => {
    const resolveMatchedBase = () => {
      if (kind === "panel_role_option" || kind === "dialog_role_option") {
        return findMatchingBase(extra.roleOpts.name);
      }
      return null;
    };
    const loc = {
      first: () => loc,
      last: () => loc,
      or: (other) => ({
        first: () => ({
          waitFor: async (opts) => {
            const t0 = Date.now();
            const cap = Math.min(opts?.timeout ?? 500, 300);
            while (Date.now() - t0 <= cap) {
              if ((await loc.isVisible().catch(() => false)) || (await other.isVisible().catch(() => false))) return;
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
        if (kind === "attached") return chips.length;
        if (kind === "panel_role_button" && extra.roleOpts?.name === "Close") return 0;
        return (await loc.isVisible()) ? 1 : 0;
      },
      evaluateAll: async (fn) => {
        if (kind !== "attached") return [];
        const domLike = chips.map((c) => ({
          src: c.src,
          getAttribute: (name) => (name === "src" ? c.src : name === "alt" ? c.alt : name === "data-media-id" ? c.mediaId : ""),
        }));
        return fn(domLike);
      },
      isVisible: async () => {
        if (kind === "panel") return mode === "panel" && containerOpen;
        if (kind === "dialog") return mode === "dialog" && containerOpen;
        if (kind === "panel_role_textbox") return mode === "panel" && containerOpen;
        if (kind === "dialog_role_textbox") return mode === "dialog" && containerOpen;
        if (kind === "panel_loc_filtered" && extra.hasText === "Uploads") return mode === "panel" && containerOpen;
        if ((kind === "panel_role_button" || kind === "dialog_role_button") && extra.roleOpts?.name?.test?.("Upload media")) return containerOpen;
        if ((kind === "panel_role_button" || kind === "dialog_role_button") && extra.roleOpts?.name?.test?.("Add to prompt")) return Boolean(pendingConfirm) && containerOpen;
        if (kind === "panel_role_option") return mode === "panel" && containerOpen && Boolean(resolveMatchedBase());
        if (kind === "dialog_role_option") return mode === "dialog" && containerOpen && Boolean(resolveMatchedBase());
        if (kind === "add_btn") return true;
        return false;
      },
      waitFor: async ({ state, timeout = 500 } = {}) => {
        const want = state !== "hidden";
        const t0 = Date.now();
        const cap = Math.min(timeout, 250);
        while (Date.now() - t0 <= cap) {
          if ((await loc.isVisible()) === want) return;
          await new Promise((r) => setTimeout(r, 15));
        }
        if ((await loc.isVisible()) !== want) throw new Error("waitFor_timeout:" + kind);
      },
      scrollIntoViewIfNeeded: async (opts) => {
        // Sem timeout o Playwright espera o padrão de 30 s quando a aba está sem renderizar.
        if (kind.endsWith("role_option") && !opts?.timeout) log.unboundedWaits.push("scroll");
      },
      fill: async (val) => {
        searchText = String(val ?? "");
        if (searchText) log.attemptedSearchBases.push(searchText);
      },
      boundingBox: async (opts) => {
        if (kind.endsWith("role_option") && !opts?.timeout) log.unboundedWaits.push("box");
        const base = resolveMatchedBase();
        if (!base) return null;
        if (hiddenTabFor.has(base) && !swallowedOnce.has("box:" + base)) {
          swallowedOnce.add("box:" + base);
          throw new Error("boundingBox_timeout");
        }
        const idx = [...library.keys()].indexOf(base);
        return { x: 380, y: 45 + idx * 48, width: 240, height: 48 };
      },
      hover: async () => {
        const base = resolveMatchedBase();
        if (base) log.hovers.push(base);
      },
      click: async (opts) => {
        if (kind === "add_btn") {
          if (log.attemptedSearchBases.length > 0) log.reopens += 1;
          containerOpen = true;
          currentTab = "Recent";
          searchText = "";
          return;
        }
        if (kind === "panel_loc_filtered" && extra.hasText === "Uploads") {
          currentTab = "Uploads";
          return;
        }
        if ((kind === "panel_role_button" || kind === "dialog_role_button") && extra.roleOpts?.name?.test?.("Upload media")) {
          return;
        }
        if ((kind === "panel_role_button" || kind === "dialog_role_button") && extra.roleOpts?.name === "Close") {
          containerOpen = false;
          return;
        }
        if (pendingConfirm && extra.roleOpts?.name?.test?.("Add to prompt")) {
          // A janela fecha sozinha enquanto o clique no botão ainda espera: o botão some e o Playwright estoura o prazo.
          const base = pendingConfirm;
          pendingConfirm = null;
          containerOpen = false;
          attachTokenForBase(base);
          await new Promise((r) => setTimeout(r, opts?.timeout ?? 30000));
          throw new Error("confirm_detached");
        }
        if (kind === "panel_role_option" || kind === "dialog_role_option") {
          const base = resolveMatchedBase();
          if (!base) throw new Error("option_not_found");
          if (!opts?.timeout || opts.timeout > 2500) log.unboundedWaits.push("click");
          if (hiddenTabFor.has(base) && !swallowedOnce.has("click:" + base)) {
            swallowedOnce.add("click:" + base);
            throw new Error("click_timeout_element_not_stable");
          }
          if (opts?.force) log.forceClicks.push(base);
          else log.primaryClicks.push(base);
          if (neverAttachFor.has(base)) {
            return;
          }
          if (closePanelWithoutAttachOnceFor.has(base) && !closedOnce.has(base)) {
            closedOnce.add(base);
            containerOpen = false;
            return;
          }
          if (swallowPrimaryClickFor.has(base) && !swallowedOnce.has(base)) {
            swallowedOnce.add(base);
            // Simula clique primário engolido pelo Angular (painel continua aberto, 0 chips adicionados)
            return;
          }
          if (vanishingConfirm) {
            pendingConfirm = base;
            return;
          }
          attachTokenForBase(base);
          containerOpen = false;
          return;
        }
      },
      evaluate: async (fn) => {
        const base = resolveMatchedBase();
        if (!base) return undefined;
        const n = (pollCounter.get(base) || 0) + 1;
        pollCounter.set(base, n);
        const unstableLimit = Number(unstablePollsFor[base] || 0);
        const isUnstable = n <= unstableLimit;
        const token = library.get(base);
        const idx = [...library.keys()].indexOf(base);
        const yPos = isUnstable ? 45 + idx * 48 + n * 18 : 45 + idx * 48;
        const fakeEl = {
          isConnected: true,
          disabled: false,
          innerText: base + ".jpg\\nImage",
          getAttribute: () => null,
          getBoundingClientRect: () => ({ x: 380, y: yPos, width: 240, height: 48 }),
          click: () => { log.domClicks += 1; },
          querySelector: (sel) => {
            if (sel === "img") {
              return {
                src: "https://flow.google.com/asb/" + token + "=s512-rw",
                getAttribute: (a) => (a === "src" ? "https://flow.google.com/asb/" + token + "=s512-rw" : ""),
                complete: !isUnstable,
                naturalWidth: isUnstable ? 0 : 512,
              };
            }
            if (sel.includes("progressbar") && isUnstable) {
              return { getBoundingClientRect: () => ({ width: 20, height: 20 }) };
            }
            return null;
          },
        };
        return fn(fakeEl);
      },
    };
    return loc;
  };

  const page = {
    url: () => "https://flow.google.com/project/00000000-0000-4000-8000-000000000001?hl=en",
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
    mouse: {
      move: async () => {},
      click: async (x, y) => {
        if (!containerOpen) return;
        const idx = Math.round((y - 45 - 24) / 48);
        const keys = [...library.keys()];
        const base = keys[idx] || keys.find((k) => !searchText || k.toLowerCase().includes(searchText.toLowerCase()));
        if (!base) return;
        log.mouseClicks.push(base);
        if (neverAttachFor.has(base)) return;
        attachTokenForBase(base);
        containerOpen = false;
      },
    },
    keyboard: { press: async (k) => { if (k === "Escape") containerOpen = false; } },
    waitForTimeout: async (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 20))),
    waitForEvent: async (ev) => {
      if (ev === "filechooser") {
        return {
          setFiles: async (file) => {
            const base = file.split(/[\\\\/]/).pop().replace(/\\.[^.]+$/, "");
            log.uploads.push(base);
            const token = "TOKEN_UP_" + base.replace(/[^a-zA-Z0-9]/g, "_");
            library.set(base, token);
            if (autoAttachOnUploadFor.has(base)) {
              setTimeout(() => {
                attachTokenForBase(base);
                containerOpen = false;
              }, 5);
            }
          },
        };
      }
      throw new Error("unexpected_event:" + ev);
    },
    getState: () => ({ chips: [...chips], log }),
  };
  return page;
}
`

describe('BUG-FLOW-MULTIREF-ATTACH-01 (hook 6.19.0) — anexação determinística com estabilidade, clique real, identidade e anti-duplicação', () => {
  it('1. Hook atualizado com regra references.strictIdentityAndPointerAttach registrada e aplicada sem unmatchedRules', () => {
    expect(FLOWPILOT_COMPAT_HOOK_VERSION).toBe('6.21.3')
    const v6Rules = rulesForRevision('selector-v6').map((r) => r.ruleId)
    expect(v6Rules).toContain('references.strictIdentityAndPointerAttach')

    if (!hasFlowPilot || !FLOWPILOT_DIR) return
    resetFlowPilotCompatRuntimeDiagnosticsForTest()
    const refPath = path.join(FLOWPILOT_DIR, 'dist', 'flow', 'references.js')
    const patched = transformFlowPilotModuleSource(refPath, readFileSync(refPath, 'utf8'))
    const hookState = getFlowPilotCompatRuntimeDiagnostics()
    expect(hookState.hookVersion).toBe(FLOWPILOT_COMPAT_HOOK_VERSION)
    expect(hookState.healthy).toBe(true)
    expect(hookState.appliedRules).toContain('references.strictIdentityAndPointerAttach')
    expect(hookState.unmatchedRules).toEqual([])
    expect(patched).toContain('__atlasWaitOptionStable')
    expect(patched).toContain('__atlasRealPointerClickOption')
    expect(patched).toContain('__atlasValidateSingleAttachedDelta')
    expect(patched).toContain('__atlasCanonicalAssetKey')
    // Garante que o bloco de anexação nunca usa DOM el.click() em opções de ingrediente
    expect(patched).not.toContain('el.click()')
  })

  it.runIf(hasFlowPilot)(
    '2. Reproduz cenário real de 9 ingredientes (estabilização + 3 cliques primários engolidos + 1 fechamento prematuro de popover) e anexa 9/9 com identidade exata',
    () => {
      const root = patchedFlowPilotCopy()
      const res = runNode(
        root,
        `
        ${SIMULATOR_HELPER_JS}
        const { attachReferences } = await import("./dist/flow/references.js");
        const events = [];
        globalThis.__atlasFlowPilotStage = { recordRef: (e) => events.push(e) };
        const files = [
          "/test-fixtures/perm-subject-a-sheet.jpg",
          "/test-fixtures/perm-banda-sheet.png",
          "/test-fixtures/ref-scene-stage-front_v2.jpg",
          "/test-fixtures/ref-scene-subject-a-look_v2.jpg",
          "/test-fixtures/ref-scene-subject-b-look_v3.jpg",
          "/test-fixtures/perm-subject-c.png",
          "/test-fixtures/perm-subject-d.png",
          "/test-fixtures/perm-subject-e.png",
          "/test-fixtures/perm-subject-f.png",
        ];
        const existingMap = {
          "perm-subject-a-sheet": "ASB_FIXTURE_A_SHEET_01",
          "perm-banda-sheet": "ASB_BANDA_SHEET_02",
          "ref-scene-stage-front_v2": "ASB_FIXTURE_STAGE_V2_03",
          "ref-scene-subject-a-look_v2": "ASB_FIXTURE_A_V2_04",
          "ref-scene-subject-b-look_v3": "ASB_FIXTURE_B_V3_05",
        };
        const page = makeRichFlowPage({
          existingMap,
          // Simula três cliques iniciais sem anexação e um fechamento prematuro.
          swallowPrimaryClickFor: new Set(["ref-scene-subject-a-look_v2", "perm-subject-c", "perm-subject-e"]),
          closePanelWithoutAttachOnceFor: new Set(["perm-subject-d"]),
          unstablePollsFor: {
            "perm-subject-c": 2,
            "perm-subject-d": 2,
            "perm-subject-e": 2,
            "perm-subject-f": 1,
          },
        });
        await attachReferences(page, { frames: [], ingredients: files, characters: [] }, { acceptUploadRights: true });
        const st = page.getState();
        console.log(JSON.stringify({
          chipsCount: st.chips.length,
          uniqueSrcs: new Set(st.chips.map((c) => c.src)).size,
          domClicks: st.log.domClicks,
          mouseClicks: st.log.mouseClicks,
          uploads: st.log.uploads,
          events,
        }));
        `,
      )
      expect(res.chipsCount).toBe(9)
      expect(res.uniqueSrcs).toBe(9)
      expect(res.domClicks).toBe(0)
      expect(res.mouseClicks).toEqual(
        expect.arrayContaining(['ref-scene-subject-a-look_v2', 'perm-subject-c', 'perm-subject-e', 'perm-subject-d']),
      )
      expect(res.uploads).toEqual(['perm-subject-c', 'perm-subject-d', 'perm-subject-e', 'perm-subject-f'])
      const events = res.events as Array<{ file: string; attachedConfirmed: boolean; attempts: number; assetKey: string }>
      expect(events).toHaveLength(9)
      expect(events.every((e) => e.attachedConfirmed && Boolean(e.assetKey))).toBe(true)
      expect(events.find((e) => e.file === 'ref-scene-subject-a-look_v2')?.attempts).toBe(2)
      expect(events.find((e) => e.file === 'perm-subject-d')?.attempts).toBe(2)
    },
  )

  it.runIf(hasFlowPilot)(
    '2b. Aba sem renderizar: nenhuma espera do clique fica sem limite curto, e a falha do primeiro clique só repete a tentativa',
    () => {
      const root = patchedFlowPilotCopy()
      const res = runNode(
        root,
        `
        ${SIMULATOR_HELPER_JS}
        const { attachReferences } = await import("./dist/flow/references.js");
        const events = [];
        globalThis.__atlasFlowPilotStage = { recordRef: (e) => events.push(e) };
        const page = makeRichFlowPage({
          existingMap: { "ref-a": "ASB_A", "ref-b": "ASB_B" },
          hiddenTabFor: new Set(["ref-b"]),
        });
        await attachReferences(page, { frames: [], ingredients: ["/tmp/ref-a.jpg", "/tmp/ref-b.jpg"], characters: [] }, { acceptUploadRights: true });
        const st = page.getState();
        console.log(JSON.stringify({ chips: st.chips.length, unbounded: st.log.unboundedWaits, attempts: events.map((e) => e.attempts) }));
        `,
      )
      expect(res.unbounded).toEqual([])
      expect(res.chips).toBe(2)
      expect(res.attempts).toEqual([1, 2])
    },
  )

  it.runIf(hasFlowPilot)(
    '2c. Botão de confirmar que some junto com a janela não segura a referência nem gasta uma segunda tentativa',
    () => {
      const root = patchedFlowPilotCopy()
      const res = runNode(
        root,
        `
        ${SIMULATOR_HELPER_JS}
        const { attachReferences } = await import("./dist/flow/references.js");
        const events = [];
        globalThis.__atlasFlowPilotStage = { recordRef: (e) => events.push(e) };
        const page = makeRichFlowPage({ existingMap: { "ref-a": "ASB_A" }, vanishingConfirm: true });
        await attachReferences(page, { frames: [], ingredients: ["/tmp/ref-a.jpg"], characters: [] }, { acceptUploadRights: true });
        console.log(JSON.stringify({ chips: page.getState().chips.length, attempts: events.map((e) => e.attempts), totalMs: events[0].totalMs }));
        `,
      )
      expect(res.chips).toBe(1)
      expect(res.attempts).toEqual([1])
      expect(res.totalMs as number).toBeLessThan(2000)
    },
  )

  it.runIf(hasFlowPilot)(
    '3. Funciona independentemente da quantidade de ingredientes (N = 1, 2, 3, 6, 9, 10) sem limites rígidos',
    () => {
      const root = patchedFlowPilotCopy()
      const res = runNode(
        root,
        `
        ${SIMULATOR_HELPER_JS}
        const { attachReferences } = await import("./dist/flow/references.js");
        const counts = [1, 2, 3, 6, 9, 10];
        const summary = [];
        for (const n of counts) {
          const existingMap = {};
          const files = [];
          for (let i = 1; i <= n; i += 1) {
            const base = "ing-" + String(i).padStart(2, "0");
            existingMap[base] = "ASB_N" + n + "_ITEM_" + i;
            files.push("/tmp/" + base + ".jpg");
          }
          const page = makeRichFlowPage({
            existingMap,
            swallowPrimaryClickFor: n >= 2 ? new Set(["ing-02"]) : new Set(),
          });
          await attachReferences(page, { frames: [], ingredients: files, characters: [] }, { acceptUploadRights: true });
          const st = page.getState();
          summary.push({
            n,
            attached: st.chips.length,
            unique: new Set(st.chips.map((c) => c.src)).size,
            domClicks: st.log.domClicks,
          });
        }
        console.log(JSON.stringify({ summary }));
        `,
      )
      const summary = res.summary as Array<{ n: number; attached: number; unique: number; domClicks: number }>
      expect(summary).toHaveLength(6)
      for (const row of summary) {
        expect(row.attached).toBe(row.n)
        expect(row.unique).toBe(row.n)
        expect(row.domClicks).toBe(0)
      }
    },
  )

  it.runIf(hasFlowPilot)(
    '4. Fail-closed por ingrediente: esgota retentativas limitadas (3) no item #2 e aborta SEM avançar para os itens #3..#5',
    () => {
      const root = patchedFlowPilotCopy()
      const res = runNode(
        root,
        `
        ${SIMULATOR_HELPER_JS}
        const { attachReferences } = await import("./dist/flow/references.js");
        const events = [];
        globalThis.__atlasFlowPilotStage = { recordRef: (e) => events.push(e) };
        const page = makeRichFlowPage({
          existingMap: {
            "ref-01": "ASB_01",
            "ref-02-stuck": "ASB_02",
            "ref-03": "ASB_03",
            "ref-04": "ASB_04",
            "ref-05": "ASB_05",
          },
          neverAttachFor: new Set(["ref-02-stuck"]),
        });
        let error = null;
        try {
          await attachReferences(
            page,
            {
              frames: [],
              ingredients: ["/tmp/ref-01.jpg", "/tmp/ref-02-stuck.jpg", "/tmp/ref-03.jpg", "/tmp/ref-04.jpg", "/tmp/ref-05.jpg"],
              characters: [],
            },
            { acceptUploadRights: true },
          );
        } catch (err) {
          error = { code: err?.code ?? null, message: err?.message ?? String(err) };
        }
        const st = page.getState();
        console.log(JSON.stringify({
          error,
          chipsCount: st.chips.length,
          attemptedSearchBases: [...new Set(st.log.attemptedSearchBases)],
          stuckMouseRetries: st.log.mouseClicks.filter((x) => x === "ref-02-stuck").length,
          stuckPrimaryRetries: st.log.primaryClicks.filter((x) => x === "ref-02-stuck").length,
          events,
        }));
        `,
      )
      expect((res.error as { code: string }).code).toBe('references_not_attached')
      expect((res.error as { message: string }).message).toContain('ref-02-stuck')
      expect(res.chipsCount).toBe(1)
      // Nunca avança para ref-03, ref-04 ou ref-05!
      expect(res.attemptedSearchBases).toEqual(['ref-01', 'ref-02-stuck'])
      // Exatamente 3 tentativas no total (1 primary + 2 mouse center)
      expect(Number(res.stuckPrimaryRetries) + Number(res.stuckMouseRetries)).toBe(3)
    },
  )

  it.runIf(hasFlowPilot)(
    '5. Impede ingredientes duplicados (caminho repetido, SHA idêntico, mesma identidade /asb/ e auto-anexo sem clique duplo)',
    () => {
      const root = patchedFlowPilotCopy()
      const fileA = path.join(root, 'dup_a.jpg')
      const fileB = path.join(root, 'dup_b_same_bytes.jpg')
      const bytes = Buffer.from('IDENTICAL-REFERENCE-IMAGE-BYTES-1234567890')
      writeFileSync(fileA, bytes)
      writeFileSync(fileB, bytes)
      const res = runNode(
        root,
        `
        ${SIMULATOR_HELPER_JS}
        const { attachReferences } = await import("./dist/flow/references.js");

        // 5a. Mesmo caminho duplicado no plano
        const pageA = makeRichFlowPage({ existingMap: { "r1": "ASB_1", "r2": "ASB_2" } });
        let errPathDup = null;
        try {
          await attachReferences(pageA, { frames: [], ingredients: ["/tmp/r1.jpg", "/tmp/r2.jpg", "/tmp/r1.jpg"], characters: [] }, { acceptUploadRights: true });
        } catch (e) { errPathDup = { code: e.code, message: e.message }; }

        // 5b. Dois nomes diferentes mas mesmo conteúdo SHA-256
        const pageB = makeRichFlowPage({ existingMap: { "dup_a": "ASB_A", "dup_b_same_bytes": "ASB_B" } });
        let errShaDup = null;
        try {
          await attachReferences(pageB, { frames: [], ingredients: [${JSON.stringify(fileA)}, ${JSON.stringify(fileB)}], characters: [] }, { acceptUploadRights: true });
        } catch (e) { errShaDup = { code: e.code, message: e.message }; }

        // 5c. Dois nomes distintos que resolvem para o MESMO token canônico /asb/ no Flow
        const pageC = makeRichFlowPage({ existingMap: { "alias-1": "ASB_SAME_ASSET", "alias-2": "ASB_SAME_ASSET" } });
        let errAssetDup = null;
        try {
          await attachReferences(pageC, { frames: [], ingredients: ["/tmp/alias-1.jpg", "/tmp/alias-2.jpg"], characters: [] }, { acceptUploadRights: true });
        } catch (e) { errAssetDup = { code: e.code, message: e.message }; }

        // 5d. Upload auto-anexado pelo Flow durante a estabilização: confirma sem clicar novamente (0 duplicatas!)
        const pageD = makeRichFlowPage({
          existingMap: {},
          autoAttachOnUploadFor: new Set(["auto-attached-ref"]),
          unstablePollsFor: { "auto-attached-ref": 2 },
        });
        await attachReferences(pageD, { frames: [], ingredients: ["/tmp/auto-attached-ref.jpg"], characters: [] }, { acceptUploadRights: true });
        const stD = pageD.getState();

        console.log(JSON.stringify({
          errPathDup,
          pageAChips: pageA.getState().chips.length,
          errShaDup,
          pageBChips: pageB.getState().chips.length,
          errAssetDup,
          pageCClicks: pageC.getState().log.primaryClicks.length + pageC.getState().log.mouseClicks.length,
          pageDChips: stD.chips.length,
          pageDClicks: stD.log.primaryClicks.length + stD.log.mouseClicks.length,
        }));
        `,
      )
      expect((res.errPathDup as { code: string }).code).toBe('references_not_attached')
      expect((res.errPathDup as { message: string }).message).toMatch(/duplicate/i)
      expect(res.pageAChips).toBe(0)

      expect((res.errShaDup as { code: string }).code).toBe('references_not_attached')
      expect((res.errShaDup as { message: string }).message).toMatch(/duplicate/i)
      expect(res.pageBChips).toBe(0)

      expect((res.errAssetDup as { code: string }).code).toBe('references_not_attached')
      expect((res.errAssetDup as { message: string }).message).toMatch(/duplicate/i)
      expect(res.pageCClicks).toBe(1) // Bloqueado ANTES de clicar no duplicado!

      expect(res.pageDChips).toBe(1)
      expect(res.pageDClicks).toBe(0) // Auto-anexo detectado sem clique duplicado!
    },
  )

  it.runIf(hasFlowPilot)(
    '6. Valida identidade (não somente quantidade): detecta identidade trocada ao clicar E evicção/duplicação silenciosa no compositor',
    () => {
      const root = patchedFlowPilotCopy()
      const res = runNode(
        root,
        `
        ${SIMULATOR_HELPER_JS}
        const { attachReferences } = await import("./dist/flow/references.js");

        // 6a. Compositor anexa token ERRADO apesar de count = +1
        const pageMismatch = makeRichFlowPage({
          existingMap: { "ref-a": "ASB_A", "ref-b": "ASB_B" },
          wrongChipTokenFor: { "ref-b": "ASB_WRONG_IMAGE" },
        });
        let errMismatch = null;
        try {
          await attachReferences(pageMismatch, { frames: [], ingredients: ["/tmp/ref-a.jpg", "/tmp/ref-b.jpg"], characters: [] }, { acceptUploadRights: true });
        } catch (e) { errMismatch = { code: e.code, message: e.message }; }

        // 6b. Compositor mantém count = 4, mas ao anexar #4 substitui silenciosamente o chip #1 por uma cópia de #4
        const pageCorrupted = makeRichFlowPage({
          existingMap: { "r1": "ASB_1", "r2": "ASB_2", "r3": "ASB_3", "r4": "ASB_4" },
          corruptChipAfterCount: { atCount: 4, replaceIndex: 0, withToken: "ASB_4" },
        });
        let errCorrupted = null;
        try {
          await attachReferences(pageCorrupted, { frames: [], ingredients: ["/tmp/r1.jpg", "/tmp/r2.jpg", "/tmp/r3.jpg", "/tmp/r4.jpg"], characters: [] }, { acceptUploadRights: true });
        } catch (e) { errCorrupted = { code: e.code, message: e.message }; }

        console.log(JSON.stringify({ errMismatch, errCorrupted }));
        `,
      )
      expect((res.errMismatch as { code: string }).code).toBe('references_not_attached')
      expect((res.errMismatch as { message: string }).message).toMatch(/identity mismatch/i)

      expect((res.errCorrupted as { code: string }).code).toBe('references_not_attached')
      expect((res.errCorrupted as { message: string }).message).toMatch(/duplicate|multiple/i)
    },
  )

  it.runIf(hasFlowPilot)(
    '7. Caminho alternativo mediaDialog (uploadAndConfirm) também aplica estabilização, clique real, retentativa e confirmação de identidade',
    () => {
      const root = patchedFlowPilotCopy()
      const res = runNode(
        root,
        `
        ${SIMULATOR_HELPER_JS}
        const { attachReferences } = await import("./dist/flow/references.js");
        const page = makeRichFlowPage({
          mode: "dialog",
          existingMap: { "dlg-1": "ASB_DLG_1", "dlg-2": "ASB_DLG_2", "dlg-3": "ASB_DLG_3" },
          swallowPrimaryClickFor: new Set(["dlg-2"]),
          unstablePollsFor: { "dlg-2": 2 },
        });
        await attachReferences(
          page,
          { frames: [], ingredients: ["/tmp/dlg-1.jpg", "/tmp/dlg-2.jpg", "/tmp/dlg-3.jpg"], characters: [] },
          { acceptUploadRights: true },
        );
        const st = page.getState();
        console.log(JSON.stringify({
          chipsCount: st.chips.length,
          uniqueSrcs: new Set(st.chips.map((c) => c.src)).size,
          mouseClicks: st.log.mouseClicks,
          domClicks: st.log.domClicks,
        }));
        `,
      )
      expect(res.chipsCount).toBe(3)
      expect(res.uniqueSrcs).toBe(3)
      expect(res.mouseClicks).toEqual(['dlg-2'])
      expect(res.domClicks).toBe(0)
    },
  )
})
