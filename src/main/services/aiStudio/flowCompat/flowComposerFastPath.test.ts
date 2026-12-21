import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'
import { patchFastPrompt, patchFastReferenceLookup } from './flowComposerFastPath'
import { transformFlowPilotModuleSource } from '../flowPilotSelectorCompatHooks'
import { FLOW_COMPAT_REVISION_ENV } from './flowCompatRegistry'

const LEGACY_PROMPT = `export async function fillPrompt(page, text) {
    page.legacyCalls++;
    page.text = text;
}`

function makePromptPage(options: { count?: number; plain?: boolean; initial?: string; dropInput?: boolean } = {}) {
  const page = {
    text: options.initial ?? '',
    legacyCalls: 0,
    fills: [] as string[],
    waits: [] as number[],
    waitForTimeout: async (ms: number) => { page.waits.push(ms) },
    locator: () => ({
      count: async () => options.count ?? 1,
      first: () => ({
        evaluate: async () => ({ plain: options.plain !== false, text: page.text }),
        fill: async (value: string) => {
          page.fills.push(value)
          page.text = options.dropInput && value ? value.slice(0, 10) : value
        },
      }),
    }),
  }
  return page
}

function promptWriter() {
  const { source, matched } = patchFastPrompt(LEGACY_PROMPT)
  expect(matched).toBe(true)
  return new Function(source.replace('export async function fillPrompt', 'async function fillPrompt') + '\nreturn fillPrompt;')() as (page: ReturnType<typeof makePromptPage>, prompt: string) => Promise<void>
}

// Minimal model of the strict picker passed to the optimization, with real
// lookup branches and a mock chip result instead of a live Google Flow account.
const STRICT_PICKER_FIXTURE = `
function __atlasProjectKeyForPage(page) { return page.project; }
async function __atlasReadOptionAssetMeta(optionLocator) {
    const raw = await optionLocator.evaluate(() => ({})).catch(() => undefined);
    if (!raw || typeof raw !== "object") {
        return { isMockFallback: true };
    }
    return raw;
}
async function __atlasWaitOptionStable(page, optionLocator, timeoutMs = 4000) {
    await optionLocator.scrollIntoViewIfNeeded?.().catch(() => undefined);
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        const meta = await __atlasReadOptionAssetMeta(optionLocator);
        const ready = meta.connected && !meta.disabled && !meta.hasProgress && meta.imgComplete && meta.rect;
        if (ready) return meta;
        await page.waitForTimeout(35);
    }
    return null;
}
function __atlasValidateSingleAttachedDelta() { return true; }
async function clickRobust(tab) { await tab.click(); }
function framePanelSearch(page) { return { first: () => ({ isVisible: async () => true, fill: async (base) => { page.searches.push(base); } }) }; }
function framePanelTab(page, tab) {
    return { first: () => ({ isVisible: async () => true, getAttribute: async () => page.tab === tab ? "true" : "false", click: async () => { page.tab = tab; } }) };
}
async function pickFrame(page, file, opts) {
    const base = file;
    const exactAsset = {
        isVisible: async () => page.tab === page.assetTab,
        waitFor: async () => {
            page.waits.push(page.tab);
            if (page.tab !== page.assetTab) throw Error("not visible");
        },
        evaluate: async () => ({ connected: true, disabled: false, hasProgress: false, imgComplete: page.imgComplete, canonicalKey: page.assetKey, rect: { x: 1 } }),
        scrollIntoViewIfNeeded: async () => {},
    };
    const asset = exactAsset;
    const locateAssetInOpenPanel = async (waitMs) => {
        const searchBox = framePanelSearch(page).first();
        if (await searchBox.isVisible().catch(() => false)) {
            await searchBox.fill(base, { timeout: 4000 }).catch(() => undefined);
        }
        let foundExisting = await asset.waitFor().then(() => true).catch(() => false);
        if (!foundExisting) {
            const uploadsTab = framePanelTab(page, "Uploads").first();
            if (await uploadsTab.isVisible().catch(() => false)) {
                await clickRobust(uploadsTab);
                foundExisting = await asset.waitFor().then(() => true).catch(() => false);
                if (foundExisting) {
                    page.__atlasPreferUploadsTab = true;
                }
            }
        }
        return foundExisting;
    };
    if (!(await locateAssetInOpenPanel(1800))) throw Error("missing");
    const chosenAsset = exactAsset;
    const meta = await __atlasWaitOptionStable(page, chosenAsset, 4000);
    if (!meta) throw Error("not ready");
    page.clips.push(meta.canonicalKey);
    const confirmedKey = meta.canonicalKey;
    const expectedAssetKey = meta.canonicalKey;
    const attachCtx = opts;
    if (!__atlasValidateSingleAttachedDelta()) throw Error("wrong identity");
    if (attachCtx) {
        const resolvedKey = confirmedKey ?? expectedAssetKey ?? null;
        attachCtx.push(resolvedKey);
    }
}
`

type PickerPage = { project: string; tab: string; assetTab: string; assetKey: string; imgComplete: boolean; searches: string[]; waits: string[]; clips: string[]; waitForTimeout: (ms: number) => Promise<void> }
function picker() {
  const { source, matched } = patchFastReferenceLookup(STRICT_PICKER_FIXTURE)
  expect(matched).toBe(true)
  return new Function(source + '\nreturn pickFrame;')() as (page: PickerPage, base: string, opts: string[]) => Promise<void>
}
function makePickerPage(project: string, assetTab = 'Recent'): PickerPage {
  return { project, tab: 'Recent', assetTab, assetKey: 'asb:original', imgComplete: true, searches: [], waits: [], clips: [], waitForTimeout: async () => {} }
}

afterEach(() => {
  delete process.env[FLOW_COMPAT_REVISION_ENV]
  delete (globalThis as Record<string, unknown>).__atlasConfirmedReferenceOptions
})

describe('Flow composer fast path', () => {
  it('preenche prompt longo e multiline em uma única operação e confere o resultado', async () => {
    const write = promptWriter()
    const page = makePromptPage()
    const prompt = 'Texto da cena. '.repeat(200) + '\nSegunda linha.'
    await write(page, prompt)
    expect(page.fills).toEqual([prompt])
    expect(page.text).toBe(prompt)
    expect(page.legacyCalls).toBe(0)
  })
  it('preserva o escritor original para editor ambíguo, com chips ou texto anterior', async () => {
    const write = promptWriter()
    for (const opts of [{ count: 2 }, { plain: false }, { initial: 'texto diferente' }]) {
      const page = makePromptPage(opts)
      await write(page, 'novo prompt')
      expect(page.fills).toEqual([])
      expect(page.legacyCalls).toBe(1)
      expect(page.text).toBe('novo prompt')
    }
  })
  it('limpa preenchimento parcial e chama o escritor original quando a verificação falha', async () => {
    const write = promptWriter()
    const page = makePromptPage({ dropInput: true })
    await write(page, 'um prompt completo de teste')
    expect(page.fills).toEqual(['um prompt completo de teste', ''])
    expect(page.legacyCalls).toBe(1)
    expect(page.text).toBe('um prompt completo de teste')
  })
  it('em ProseMirror multiline usa focus + Shift+Enter + insertText sem editor.fill() e limita timeout de clickRobust no fallback', async () => {
    const write = promptWriter()
    const keys: string[] = []
    const inserted: string[] = []
    let focused = 0
    const page = {
      text: '',
      legacyCalls: 0,
      fills: [] as string[],
      waits: [] as number[],
      waitForTimeout: async (ms: number) => { page.waits.push(ms) },
      keyboard: {
        press: async (key: string) => {
          keys.push(key)
          if (key === 'Backspace') page.text = ''
          if (key === 'Shift+Enter') page.text += '\n'
        },
        insertText: async (line: string) => {
          inserted.push(line)
          page.text += line
        },
      },
      locator: () => ({
        count: async () => 1,
        first: () => ({
          evaluate: async (fn: (el: unknown) => unknown) => {
            if (String(fn).includes('.focus()')) {
              focused += 1
              return undefined
            }
            // Simula ProseMirror colapsando linha em branco dupla em única quebra no innerText
            return { plain: true, isTextArea: false, isProseMirror: true, text: page.text.replace(/\n{2,}/g, '\n') }
          },
          fill: async (value: string) => {
            page.fills.push(value)
          },
        }),
      }),
    }
    const prompt = 'LIVE CONCERT CONTINUITY LOCK (AUDIENCE REVERSE-ANGLE)\n\nPhotorealistic 105mm intimate crowd portrait.'
    await write(page as unknown as ReturnType<typeof makePromptPage>, prompt)
    expect(page.fills).toEqual([])
    expect(focused).toBe(1)
    expect(keys).toEqual(['ControlOrMeta+A', 'Backspace', 'Shift+Enter', 'Shift+Enter'])
    expect(inserted).toEqual([
      'LIVE CONCERT CONTINUITY LOCK (AUDIENCE REVERSE-ANGLE)',
      'Photorealistic 105mm intimate crowd portrait.',
    ])
    expect(page.legacyCalls).toBe(0)

    const upstreamPrompt = `export async function fillPrompt(page, text) {\n    await clickRobust(box).catch(() => undefined);\n}`
    const patchedUpstream = patchFastPrompt(upstreamPrompt)
    expect(patchedUpstream.matched).toBe(true)
    expect(patchedUpstream.source).toContain('primaryTimeoutMs: 700')
  })
  it('reusa referência exata confirmada do mesmo projeto sem preencher a busca novamente', async () => {
    const attach = picker()
    const page = makePickerPage('project-a')
    const confirmed: string[] = []
    await attach(page, 'cantor', confirmed)
    expect(page.searches).toEqual(['cantor'])
    page.imgComplete = false // ID conhecido e elemento estável mesmo sem bitmap pronto.
    await attach(page, 'cantor', confirmed)
    expect(page.searches).toEqual(['cantor'])
    expect(confirmed).toEqual(['asb:original', 'asb:original'])
    // Uma identidade diferente jamais usa a rota rápida, mesmo com nome igual.
    page.assetKey = 'asb:changed'
    page.imgComplete = true
    await attach(page, 'cantor', confirmed)
    expect(page.searches).toEqual(['cantor', 'cantor'])
    const otherProject = makePickerPage('project-b')
    await attach(otherProject, 'cantor', [])
    expect(otherProject.searches).toEqual(['cantor'])
  })
  it('reabre diretamente Uploads para referência já confirmada ali, sem aguardar aba Recent', async () => {
    const attach = picker()
    const page = makePickerPage('project-c', 'Uploads')
    await attach(page, 'banda', [])
    expect(page.waits).toEqual(['Recent', 'Uploads'])
    page.tab = 'Recent'
    page.waits.length = 0
    page.searches.length = 0
    await attach(page, 'banda', [])
    expect(page.tab).toBe('Uploads')
    expect(page.waits).toEqual([])
    expect(page.searches).toEqual([])
    expect(page.clips).toEqual(['asb:original', 'asb:original'])
  })
  it('injeta a otimização nos trechos completos do hook existente sem quebrar o JavaScript gerado', () => {
    // O FlowPilot real não está disponível neste ambiente. Exercita o corpo
    // completo do seletor estrito já mantido pelo Atlas, além dos fakes acima.
    const hook = readFileSync(new URL('../flowPilotSelectorCompatHooks.ts', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
    const template = (name: string) => {
      const marker = `const ${name} = `
      const start = hook.indexOf(marker) + marker.length
      const end = hook.indexOf('\n\nconst ', start)
      expect(start).toBeGreaterThan(marker.length - 1)
      expect(end).toBeGreaterThan(start)
      return new Function('return ' + hook.slice(start, end).trim())() as string
    }
    const strict = template('REFERENCES_ANSWER_RIGHTS_PATCHED') + '\n' + template('PICK_FRAME_FULL_PATCHED')
    const updated = patchFastReferenceLookup(strict)
    expect(updated.matched).toBe(true)
    expect(updated.source).toContain('await __atlasIsPreviouslyConfirmedOption(page, base, exactAsset)')
    expect(updated.source).toContain('const count = Array.isArray(items)')
    expect(updated.source).toContain('__atlasFastRefCacheRemember(page, base, confirmedKey')
    expect(() => new Function(updated.source)).not.toThrow()
  })
  it('mantém rollback selector-v8 e não modifica módulos desconhecidos', () => {
    process.env[FLOW_COMPAT_REVISION_ENV] = 'selector-v8'
    expect(transformFlowPilotModuleSource('/dist/flow/prompt.js', LEGACY_PROMPT)).toBe(LEGACY_PROMPT)
    process.env[FLOW_COMPAT_REVISION_ENV] = 'selector-v9'
    expect(transformFlowPilotModuleSource('/dist/flow/prompt.js', LEGACY_PROMPT)).toContain('__atlasOriginalFillPrompt')
    expect(transformFlowPilotModuleSource('/dist/flow/prompt.js', 'export const unknown = 1;')).toBe('export const unknown = 1;')
    expect(patchFastReferenceLookup('export const unknown = 1;').matched).toBe(false)
  })
})
