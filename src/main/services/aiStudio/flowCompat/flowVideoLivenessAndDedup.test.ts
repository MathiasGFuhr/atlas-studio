import { AsyncLocalStorage } from 'node:async_hooks'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import vm from 'node:vm'
import { afterAll, describe, expect, it } from 'vitest'
import { transformFlowPilotModuleSource } from '../flowPilotSelectorCompatHooks'
import { applyRealDriverConcurrencyPatch } from './flowPilotConcurrencyPatch'
import { FLOWPILOT_PROBE_TEST_TIMEOUT_MS, isolateFlowPilotProbeProfile, runFlowPilotProbe } from './flowPilotProbe.test-support'

const FLOWPILOT_DIR =
  [
    process.env.ATLAS_FLOWPILOT_DIR,
    path.resolve(process.cwd(), '..', 'FlowPilot-v015'),
    'C:\\Projetos\\FlowPilot-v015',
  ].find((dir): dir is string => Boolean(dir && fs.existsSync(path.join(dir, 'dist', 'flow', 'real-driver.js')))) ??
  ''
const hasFlowPilot = Boolean(FLOWPILOT_DIR)

const RESULTS_JS_FIXTURE = `import { FlowPilotError } from "../core/errors.js";
import { BANNER_ALERT_CSS, BANNER_EXCLUDED_CSS, FAILURE_PATTERNS, FLOW_IMAGE_RE, LEGACY_MEDIA_RE, LEGACY_NAME_RE, MIN_RESULT_IMAGE_WIDTH, RESULT_IMAGE_HOST_RE, } from "./selectors.js";
const POLL_MS = 1500;
const DEFAULT_TIMEOUT_MS = { video: 30 * 60_000, image: 15 * 60_000 };
function hashSrc(src) {
    let h = 5381;
    for (let i = 0; i < src.length; i += 1)
        h = ((h << 5) + h + src.charCodeAt(i)) >>> 0;
    return h.toString(16);
}
export const resultId = (mediaId, src) => {
    const attr = mediaId?.trim();
    return ((attr ? attr : undefined) ??
        FLOW_IMAGE_RE.exec(src)?.[1] ??
        LEGACY_NAME_RE.exec(src)?.[1] ??
        hashSrc(src));
};
export function classifyResultImg(img) {
    const { src } = img;
    if (!/^https?:\\/\\//i.test(src) || img.inPromptBox)
        return undefined;
    if (img.inVideoTile)
        return img.thumbnail || FLOW_IMAGE_RE.test(src) ? "video" : undefined;
    if (img.width < MIN_RESULT_IMAGE_WIDTH)
        return undefined;
    if (RESULT_IMAGE_HOST_RE.test(src))
        return "image";
    if (LEGACY_MEDIA_RE.test(src) && !/mediaUrlType=/.test(src))
        return "image";
    return undefined;
}
export function classifyFailure(text) {
    const hit = FAILURE_PATTERNS.find((p) => p.re.test(text));
    return hit && { code: hit.code, key: hit.key };
}
async function readResults(page, type) {
    return await page.__mockReadResults(type);
}
export function classifyChunks(chunks) {
    const usable = chunks.filter((c) => !c.excluded);
    const alerts = usable.filter((c) => c.alert);
    return classifyFailure((alerts.length > 0 ? alerts : usable).map((c) => c.text).join("\\n"));
}
const readFailure = async (page) => page.__mockReadFailure ? page.__mockReadFailure() : undefined;
/** Records what is on the page before submitting, so only new results and banners count. */
export async function snapshotResults(page, type) {
    const failure = await readFailure(page);
    return {
        ids: new Set((await readResults(page, type)).map((r) => r.id)),
        failures: new Set(failure ? [failure.code] : []),
    };
}
/**
 * Polls until the first \`count\` results of the grid are all new; throws on a failure banner or timeout. Only the top of
 * the grid counts: Flow shows new results first, and in a large project it draws only part of the grid, so an older
 * result it draws after the snapshot is not new.
 */
export async function waitForResults(page, type, before, count, timeoutMs = DEFAULT_TIMEOUT_MS[type]) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        const top = (await readResults(page, type)).slice(0, count);
        if (top.length === count && top.every((r) => !before.ids.has(r.id)))
            return top;
        const failure = await readFailure(page);
        if (failure && !before.failures.has(failure.code)) {
            throw new FlowPilotError(failure.code, failure.key);
        }
        await page.waitForTimeout(POLL_MS);
    }
    throw new FlowPilotError("generation_timeout", "flow.gen.timeout", {
        minutes: Math.round(timeoutMs / 60_000),
    });
}
`

class TestFlowPilotError extends Error {
  constructor(
    public code: string,
    public key: string,
    public params?: Record<string, unknown>,
  ) {
    super(`${code}:${key}`)
  }
}

function loadPatchedResultsModule(
  envOverrides: Record<string, string | undefined> = {},
  onTouch?: () => void,
) {
  const patched = transformFlowPilotModuleSource('file:///C:/FlowPilot/dist/flow/results.js', RESULTS_JS_FIXTURE)
  const stripped = patched
    .replace(/^import\s+[\s\S]*?;\s*$/gm, '')
    .replace(/\bexport\s+(async\s+function|function|const)\b/g, '$1')
  const env: Record<string, string | undefined> = { VITEST: 'true', ...envOverrides }
  const ctx = vm.createContext({
    FlowPilotError: TestFlowPilotError,
    BANNER_ALERT_CSS: '[role="alert"]',
    BANNER_EXCLUDED_CSS: '[contenteditable]',
    FAILURE_PATTERNS: [
      { code: 'generation_failed', key: 'flow.gen.failed', re: /generation failed|something went wrong/i },
    ],
    FLOW_IMAGE_RE: /flow-content\.google\/image\/([0-9a-f-]+)/i,
    LEGACY_MEDIA_RE: /media\.getMediaUrlRedirect/,
    LEGACY_NAME_RE: /[?&]name=([0-9a-f-]+)/i,
    MIN_RESULT_IMAGE_WIDTH: 120,
    RESULT_IMAGE_HOST_RE: /^https?:\/\/flow-content\.google\//i,
    __atlasTouchActiveFlowJob: onTouch,
    process: { env },
    Date,
    Math,
    Number,
    Set,
    String,
    Array,
    RegExp,
    Promise,
    setTimeout,
    clearTimeout,
  })
  vm.runInContext(
    `${stripped}\nglobalThis.__exports = { snapshotResults, waitForResults, readGridLiveness };`,
    ctx,
  )
  return {
    patched,
    ...(ctx.__exports as {
      snapshotResults: (page: unknown, type: string) => Promise<{ ids: Set<string>; failures: Set<string>; failedTiles?: number }>
      waitForResults: (page: unknown, type: string, before: unknown, count: number, timeoutMs?: number) => Promise<Array<{ id: string; mediaId?: string; src?: string }>>
      readGridLiveness: (page: unknown, beforeIds?: string[]) => Promise<{ inProgressCount: number; failedTileCount: number; visibleTiles: number } | null>
    }),
  }
}

interface FakeDomTile {
  tag: string
  hasImg?: boolean
  imgSrc?: string
  imgMediaId?: string
  hasVideo?: boolean
  hasProgressEl?: boolean
  innerText?: string
  textNodes?: Array<{ text: string; inCaption?: boolean }>
  top?: number
  left?: number
}

function makeFakeDomPage(tiles: FakeDomTile[]) {
  const makeNode = (t: FakeDomTile, idx: number) => {
    const imgEl = t.hasImg
      ? {
          src: t.imgSrc ?? 'https://flow-content.google/image/start-frame',
          getAttribute: (name: string) => (name === 'data-media-id' ? (t.imgMediaId ?? null) : null),
        }
      : null
    const videoEl = t.hasVideo ? { readyState: 2, src: 'https://flow-content.google/video/done.mp4' } : null
    const el = {
      tagName: t.tag.toUpperCase(),
      innerText: t.innerText ?? (t.textNodes?.map((n) => n.text).join('\n') ?? ''),
      closest: () => null,
      contains: () => false,
      getBoundingClientRect: () => ({ width: 320, height: 180, top: t.top ?? idx * 200, bottom: (t.top ?? idx * 200) + 180, left: t.left ?? 0 }),
      querySelector: (sel: string) => {
        if (sel.includes("img[src^='http']") && imgEl) return imgEl
        if (sel.includes('video') && videoEl) return videoEl
        if ((sel.includes('progressbar') || sel.includes('spinner')) && t.hasProgressEl) return { tagName: 'MAT-SPINNER' }
        return null
      },
      querySelectorAll: (sel: string) => {
        if (sel.includes('img') && imgEl) return [imgEl]
        return []
      },
      __textNodes: t.textNodes ?? (t.innerText ? [{ text: t.innerText, inCaption: false }] : []),
    }
    return el
  }

  const domTiles = tiles.map(makeNode)
  const doc = {
    querySelectorAll: (sel: string) => {
      if (sel.includes('flow-grid-tile-container') || sel.includes('flow-tile-container') || sel.includes('flow-video-tile')) {
        return domTiles.filter((d) => {
          const tag = d.tagName.toLowerCase()
          return sel.includes(tag)
        })
      }
      if (sel.includes('progressbar') || sel.includes('spinner')) {
        return []
      }
      return []
    },
    createTreeWalker: (root: { __textNodes?: Array<{ text: string; inCaption?: boolean }> }) => {
      const list = root?.__textNodes ?? []
      let i = -1
      return {
        nextNode: () => {
          i += 1
          if (i >= list.length) return null
          const item = list[i]!
          return {
            textContent: item.text,
            parentElement: {
              closest: (sel: string) => (item.inCaption && /figcaption|prompt|caption/i.test(sel) ? {} : null),
            },
          }
        },
      }
    },
  }

  return {
    evaluate: async (fn: (...args: unknown[]) => unknown, arg?: unknown) => {
      const sandbox = vm.createContext({
        window: { innerHeight: 1080 },
        document: doc,
        NodeFilter: { SHOW_TEXT: 4 },
        Set,
        Array,
        Math,
        String,
        RegExp,
      })
      const runner = vm.runInContext(`(${fn.toString()})`, sandbox) as (a: unknown) => unknown
      return runner(arg)
    },
  }
}

const tmpDirs: string[] = []
afterAll(() => {
  for (const d of tmpDirs) fs.rmSync(d, { recursive: true, force: true })
})

describe('Regressão — Flow vídeo: timeout 150s, liveness I2V e deduplicação de mediaId', () => {
  it('1. Vídeo não usa corte curto de 150s (usa prazo de 15 min) e, se expirar sem banner de erro, lança generation_timeout em vez de generation_failed', async () => {
    const mod = loadPatchedResultsModule({ ATLAS_FLOWPILOT_VIDEO_NO_START_GRACE_MS: '120' })
    // Confirma no código patchado que o default de vídeo é 15 min (e não o 150_000 de imagem)
    expect(mod.patched).toContain('ATLAS_FLOWPILOT_VIDEO_NO_START_GRACE_MS')
    expect(mod.patched).toContain('15 * 60_000')

    const page = {
      __mockReadResults: async () => [],
      __mockReadFailure: async () => undefined,
      evaluate: async () => ({ inProgressCount: 0, failedTileCount: 0, visibleTiles: 1 }),
      waitForTimeout: async () => new Promise((r) => setTimeout(r, 25)),
    }
    const before = { ids: new Set<string>(), failures: new Set<string>(), failedTiles: 0 }

    await expect(mod.waitForResults(page, 'video', before, 1)).rejects.toMatchObject({
      code: 'generation_timeout',
      key: 'flow.gen.timeout',
    })
  })

  it('2. readGridLiveness detecta vídeo I2V em andamento mesmo com <img> de startFrame no card, sem falsos positivos em cards prontos ou vazios', async () => {
    const mod = loadPatchedResultsModule()

    // (a) Card I2V em andamento: tem <img> do startFrame + badge "42%", sem [role=progressbar]
    const i2vActivePage = makeFakeDomPage([
      {
        tag: 'flow-grid-tile-container',
        hasImg: true,
        imgSrc: 'https://flow-content.google/image/start-frame-preview',
        textNodes: [{ text: '42%', inCaption: false }],
      },
    ])
    const activeLiveness = await mod.readGridLiveness(i2vActivePage, ['old-done-video-id'])
    expect(activeLiveness?.inProgressCount).toBe(1)
    expect(activeLiveness?.failedTileCount).toBe(0)

    // (b) Card virtualizado vazio (!hasResultImg, sem texto nem spinner) -> continua 0 (regressão 6.7.2)
    const emptyLazyPage = makeFakeDomPage([
      {
        tag: 'flow-grid-tile-container',
        hasImg: false,
        textNodes: [],
      },
    ])
    const lazyLiveness = await mod.readGridLiveness(emptyLazyPage, [])
    expect(lazyLiveness?.inProgressCount).toBe(0)

    // (c) Card concluído já conhecido com prompt mencionando "creating 50%" na legenda -> continua 0
    const completedWithCaptionPage = makeFakeDomPage([
      {
        tag: 'flow-grid-tile-container',
        hasImg: true,
        imgMediaId: 'old-done-video-id',
        textNodes: [{ text: 'Slow push-in creating 50% amber rim light over the shields', inCaption: true }],
      },
    ])
    const doneLiveness = await mod.readGridLiveness(completedWithCaptionPage, ['old-done-video-id'])
    expect(doneLiveness?.inProgressCount).toBe(0)
  })

  it('3. readGridLiveness detecta falha real em card I2V (com <img> do startFrame + "Generation failed") imediatamente', async () => {
    const mod = loadPatchedResultsModule({ ATLAS_FLOWPILOT_VIDEO_NO_START_GRACE_MS: '60000' })
    const failedI2vPage = makeFakeDomPage([
      {
        tag: 'flow-grid-tile-container',
        hasImg: true,
        imgSrc: 'https://flow-content.google/image/start-frame-preview',
        textNodes: [{ text: 'Generation failed', inCaption: false }],
      },
    ])
    const liveness = await mod.readGridLiveness(failedI2vPage, [])
    expect(liveness?.failedTileCount).toBe(1)
    expect(liveness?.inProgressCount).toBe(0)
  })

  it('4. Fallback de vídeo injeta claimedMediaIds do projeto em before.ids e impede roubo do vídeo anterior em 17ms', async () => {
    const transformed = applyRealDriverConcurrencyPatch(
      'export class RealFlowDriver {}\nconst PROJECT_PATH_RE = /x/; const MODEL_CACHE_MS = 1; discoverModels;\n',
    )
    const code = transformed.source.slice(
      transformed.source.indexOf('// Each video result'),
      transformed.source.indexOf('const __atlasTrackedNetworkCaptures'),
    )
    const als = new AsyncLocalStorage<Record<string, unknown>>()
    const stats = { sameProjectVideoConcurrency: 3, sameProjectVideoFallbacks: 0, sameProjectVideoCorrelated: 0 }
    const ctx = vm.createContext({
      __atlasAls: als,
      __atlasStats: stats,
      __atlasNetworkGenTimeoutMs: 1000,
      __atlasStripXssiPrefix: (s: string) => s,
      __atlasClassifyNetworkError: () => null,
      setTimeout,
      clearTimeout,
      setInterval,
      clearInterval,
      FlowPilotError: TestFlowPilotError,
    })
    vm.runInContext(
      `${code}\nglobalThis.resolveVideo = __atlasResolveCorrelatedVideoResults;`,
      ctx,
    )

    const driver: Record<string, unknown> = {}
    const projectId = '55ff689d-a366-48cc-87b5-30d98e4768bf'
    const previousMediaId = 'd0a3c838-7c08-4623-8353-045112cc1e4f'
    const freshMediaId = 'aaaaaaaa-1111-4111-8111-222222222222'
    const lane = {
      videoPipelineCapable: false,
      videoCorrelationProven: false,
      inFlightGenerations: 1,
      claimedMediaIds: new Set<string>([previousMediaId]),
    }

    // Cena 2 começa com before.ids vazio (grid recém-voltou do viewer após download/leaveViewer)
    const before = { ids: new Set<string>(), failures: new Set<string>() }
    let poll = 0
    const fallbackWait = async () => {
      // Simula waitForResults checando before.ids contra item antigo (17ms) e depois item novo
      while (poll < 4) {
        poll += 1
        const candidate = poll === 1
          ? { id: previousMediaId, mediaId: previousMediaId, src: 'https://flow-content.google/image/' + previousMediaId }
          : { id: freshMediaId, mediaId: freshMediaId, src: 'https://flow-content.google/image/' + freshMediaId }
        if (!before.ids.has(candidate.id) && !before.ids.has(candidate.id.toLowerCase())) {
          return [candidate]
        }
      }
      return []
    }

    const result = await als.run({ driver, lane }, () =>
      (ctx.resolveVideo as (...a: unknown[]) => Promise<Array<{ id: string; mediaId?: string }>>)(
        {},
        { type: 'video', project: projectId },
        before,
        null,
        fallbackWait,
      ),
    )

    // Deve ter ignorado previousMediaId (injetado em before.ids) e retornado APENAS freshMediaId!
    expect(result).toHaveLength(1)
    expect(result[0]?.mediaId).toBe(freshMediaId)
    expect(lane.claimedMediaIds.has(freshMediaId)).toBe(true)
    // Também deve registrar no driver por projeto para sobreviver à reciclagem de raia
    const byProject = driver.__atlasClaimedMediaByProject as Map<string, Set<string>> | undefined
    expect(byProject?.get(projectId)?.has(freshMediaId)).toBe(true)
    // Como a raia já estava em videoPipelineCapable=false, não deve inflar sameProjectVideoFallbacks em todo vídeo
    expect(stats.sameProjectVideoFallbacks).toBe(0)
  })

  it('5. waitForResults ignora item cujo r.mediaId está em before.ids mesmo quando r.id é diferente (hash da URL)', async () => {
    const mod = loadPatchedResultsModule({ ATLAS_FLOWPILOT_VIDEO_NO_START_GRACE_MS: '5000' })
    const oldMediaId = 'd0a3c838-7c08-4623-8353-045112cc1e4f'
    const newMediaId = 'bbbbbbbb-2222-4222-8222-333333333333'
    let calls = 0
    const page = {
      __mockReadResults: async () => {
        calls += 1
        if (calls <= 2) {
          return [{ id: 'different-thumb-hash-1', mediaId: oldMediaId, src: 'https://cdn.example/thumb1.jpg' }]
        }
        return [{ id: 'different-thumb-hash-2', mediaId: newMediaId, src: 'https://cdn.example/thumb2.jpg' }]
      },
      __mockReadFailure: async () => undefined,
      evaluate: async () => ({ inProgressCount: 1, failedTileCount: 0, visibleTiles: 1 }),
      waitForTimeout: async () => new Promise((r) => setTimeout(r, 15)),
    }
    const before = { ids: new Set<string>([oldMediaId]), failures: new Set<string>(), failedTiles: 0 }
    const res = await mod.waitForResults(page, 'video', before, 1)
    expect(res).toHaveLength(1)
    expect(res[0]?.mediaId).toBe(newMediaId)
  })

  it('6. waitForResults estende prazo e pulsa __atlasTouchActiveFlowJob quando detecta card I2V em andamento com <img> de startFrame', async () => {
    let touches = 0
    const mod = loadPatchedResultsModule({ ATLAS_FLOWPILOT_VIDEO_NO_START_GRACE_MS: '120' }, () => {
      touches += 1
    })
    const i2vPage = makeFakeDomPage([
      {
        tag: 'flow-grid-tile-container',
        hasImg: true,
        imgSrc: 'https://flow-content.google/image/start-frame-preview',
        textNodes: [{ text: '68%', inCaption: false }],
      },
    ])
    const newMediaId = 'cccccccc-3333-4333-8333-444444444444'
    const started = Date.now()
    const page = {
      evaluate: i2vPage.evaluate,
      __mockReadResults: async () => {
        // Fica mais longo que noStartGraceMs (120ms) — só conclui se o liveness I2V estender o prazo!
        if (Date.now() - started < 220) return []
        return [{ id: newMediaId, mediaId: newMediaId, src: 'https://flow-content.google/image/' + newMediaId }]
      },
      __mockReadFailure: async () => undefined,
      waitForTimeout: async () => new Promise((r) => setTimeout(r, 20)),
    }
    const before = { ids: new Set<string>(), failures: new Set<string>(), failedTiles: 0 }
    const res = await mod.waitForResults(page, 'video', before, 1)
    expect(res).toHaveLength(1)
    expect(res[0]?.mediaId).toBe(newMediaId)
    expect(touches).toBeGreaterThanOrEqual(1)
  })

  it.runIf(hasFlowPilot)(
    '7. Integração real FlowPilot v0.1.5: sintaxe ESM válida e RealFlowDriver bloqueia reuso do file.mediaId descoberto no viewer pelo vídeo anterior',
    async () => {
      const root = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-fp-video-dedup-'))
      tmpDirs.push(root)
      fs.cpSync(path.join(FLOWPILOT_DIR, 'dist'), path.join(root, 'dist'), { recursive: true })
      fs.writeFileSync(path.join(root, 'package.json'), fs.readFileSync(path.join(FLOWPILOT_DIR, 'package.json')))
      fs.symlinkSync(path.join(FLOWPILOT_DIR, 'node_modules'), path.join(root, 'node_modules'), 'junction')
      isolateFlowPilotProbeProfile(root)

      for (const rel of ['dist/flow/results.js', 'dist/flow/real-driver.js', 'dist/core/queue.js']) {
        const file = path.join(root, rel)
        const patched = transformFlowPilotModuleSource(file, fs.readFileSync(file, 'utf8'))
        fs.writeFileSync(file, patched)
        execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' })
      }

      // Simula apenas a página e os helpers de UI/download; driver, queue e results.js são os reais patchados!
      const fakes: Record<string, string> = {
        'settings-apply.js': `export const ensureClassicComposer = async () => {};
export const applySettings = async (_p, r) => ({ cost: 0, model: r.model || "Veo 3.1 - Lite [Lower Priority]" });
export const pickReplacement = () => undefined;
export const sameModel = (a, b) => a === b;`,
        'cleanup.js': `export const clearComposer = async () => {};`,
        'prompt.js': `export const fillPrompt = async (page, text) => { page._lastPrompt = text; };`,
        'submit.js': `export const submitGeneration = async (page) => { globalThis.__onSubmit(page._lastPrompt); };`,
        'references.js': `export const planReferences = () => ({ frames: [], ingredients: [], characters: [] });
export const assertFilesExist = () => {};
export const attachReferences = async () => {};`,
        'navigation.js': `export const openProject = async (p, id) => { p._url = "https://flow.google.com/project/" + id; return { id, name: id }; };
export const createProject = async () => ({ id: "p-new", name: "new" });
export const deleteProject = async () => {};
export const isSignedIn = async () => true;
export const listProjects = async () => [];
export const openHome = async () => {};`,
        'balance.js': `export const readBalance = async () => 1778;`,
        'download.js': `import fs from "node:fs"; import path from "node:path";
export const downloadResult = async (_page, item, opts) => {
  const out = path.join(opts.outDir, opts.jobId + "-" + opts.n + ".mp4");
  fs.writeFileSync(out, Buffer.from("fake-mp4"));
  return { path: out, type: "video", mediaId: item.mediaId || item.__viewerMediaId };
};
export const downloadMedia = async () => ({ path: "", type: "video" });
export const leaveViewer = async () => {};
export const writeSummary = () => {};`,
      }
      for (const [name, src] of Object.entries(fakes)) {
        fs.writeFileSync(path.join(root, 'dist/flow', name), `${src}\n`)
      }

      const script = String.raw`
import fs from "node:fs"; import os from "node:os"; import path from "node:path"; import { EventEmitter } from "node:events";
const { JobQueue } = await import("./dist/core/queue.js");
const { JobStore } = await import("./dist/core/jobs.js");
const { RealFlowDriver } = await import("./dist/flow/real-driver.js");

const emitter = new EventEmitter();
const projectId = "55ff689d-a366-48cc-87b5-30d98e4768bf";
const oldMediaId = "d0a3c838-7c08-4623-8353-045112cc1e4f";
const newMediaId = "eeeeeeee-5555-4555-8555-666666666666";
let currentRun = 0;
let pollCountOnRun2 = 0;

// page.evaluate responde às leituras reais de readResults, readFailure e readGridLiveness do results.js patchado!
const page = {
  _url: "about:blank",
  _lastPrompt: "",
  isClosed: () => false,
  url: () => page._url,
  setDefaultTimeout: () => {},
  goto: async (u) => { page._url = u; },
  bringToFront: async () => {},
  waitForTimeout: async (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 15))),
  on: (e, f) => emitter.on(e, f),
  off: (e, f) => emitter.off(e, f),
  context: () => ({ pages: () => [], newPage: async () => page }),
  evaluate: async (fn) => {
    const src = String(fn);
    // readResults
    if (src.includes('querySelectorAll("flow-video-tile")')) {
      if (currentRun === 1 && page._submitted1) {
        return [{ src: "https://flow-content.google/image/" + oldMediaId, mediaId: oldMediaId, inVideoTile: true, inPromptBox: false, thumbnail: true, width: 320, tileIndex: 0, top: 0, left: 0 }];
      }
      if (currentRun === 2) {
        if (!page._submitted2) {
          // Simula grid recém-voltado do viewer vazio no instante do snapshotResults!
          return [];
        }
        pollCountOnRun2 += 1;
        if (pollCountOnRun2 <= 2) {
          // Reaparece o vídeo antigo do job 1 em 17ms!
          return [{ src: "https://flow-content.google/image/" + oldMediaId, mediaId: oldMediaId, inVideoTile: true, inPromptBox: false, thumbnail: true, width: 320, tileIndex: 0, top: 0, left: 0 }];
        }
        return [
          { src: "https://flow-content.google/image/" + newMediaId, mediaId: newMediaId, inVideoTile: true, inPromptBox: false, thumbnail: true, width: 320, tileIndex: 0, top: 0, left: 0 },
          { src: "https://flow-content.google/image/" + oldMediaId, mediaId: oldMediaId, inVideoTile: true, inPromptBox: false, thumbnail: true, width: 320, tileIndex: 1, top: 0, left: 340 },
        ];
      }
      return [];
    }
    // readFailure
    if (src.includes('excludedCss')) return [];
    // readGridLiveness
    if (src.includes('inProgressCount')) return { inProgressCount: 1, failedTileCount: 0, visibleTiles: 1 };
    return null;
  },
};

globalThis.__onSubmit = (prompt) => {
  if (prompt === "VIDEO-1") page._submitted1 = true;
  if (prompt === "VIDEO-2") page._submitted2 = true;
};

const store = new JobStore(fs.mkdtempSync(path.join(os.tmpdir(), "fp-vid-store-")));
const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "fp-vid-out-"));
const session = { attach: async () => ({ contexts: () => [{ pages: () => [page], newPage: async () => page }] }), page: async () => page, status: async () => ({ connected: true }) };
const q = new JobQueue(new RealFlowDriver(session), store);

currentRun = 1;
const j1 = q.enqueue({ type: "video", prompt: "VIDEO-1", model: "Veo 3.1 - Lite [Lower Priority]", outputs: 1, upscale: "original", project: projectId, outDir });
await q.waitFor(j1.id);
const r1 = store.get(j1.id);

currentRun = 2;
const j2 = q.enqueue({ type: "video", prompt: "VIDEO-2", model: "Veo 3.1 - Lite [Lower Priority]", outputs: 1, upscale: "original", project: projectId, outDir });
await q.waitFor(j2.id);
const r2 = store.get(j2.id);

await q.stop();
console.log(JSON.stringify({
  m1: r1.results?.[0]?.mediaId ?? null,
  m2: r2.results?.[0]?.mediaId ?? null,
  pollCountOnRun2,
}));
`
      const out = (await runFlowPilotProbe(root, script, {
        ATLAS_FLOWPILOT_MAX_CONCURRENCY: '4',
        ATLAS_FLOWPILOT_SUBMIT_CAPTURE_MS: '200',
        ATLAS_FLOWPILOT_SUBMIT_STAGGER_MS: '0',
      })) as { m1: string | null; m2: string | null; pollCountOnRun2: number }
      expect(out.m1).toBe('d0a3c838-7c08-4623-8353-045112cc1e4f')
      expect(out.m2).toBe('eeeeeeee-5555-4555-8555-666666666666')
      expect(out.pollCountOnRun2).toBeGreaterThanOrEqual(3)
    },
    FLOWPILOT_PROBE_TEST_TIMEOUT_MS,
  )
})
