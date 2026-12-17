import path from 'node:path'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { describe, expect, it, vi } from 'vitest'
import { REFERENCE_BATCH_UPLOAD_HOOK } from './referenceBatchUploadHook'
import { FLOW_COMPAT_REVISION_ENV, rulesForRevision } from './flowCompatRegistry'
import { transformFlowPilotModuleSource } from '../flowPilotSelectorCompatHooks'

const refs = ['cantor', 'banda', 'palco', 'figurino', 'microfone', 'guitarra'].map((name) => '/tmp/' + name + '.png')
const base = (file: string) => path.parse(file).name
const keyFor = (name: string) => 'media:' + name
type Ref = { effectiveBase: string; effectiveFile: string; contentHash: string }
type Scenario = {
  multiple?: boolean; existing?: string[]; known?: string[]; auto?: number; reverse?: boolean
  duplicate?: boolean; ambiguous?: boolean; uploadError?: boolean; consent?: boolean; replacedInput?: boolean
}

function harness(s: Scenario = {}) {
  let open = true
  let selectedSearch = ''
  const assets = new Map((s.existing ?? []).map((name) => [name, keyFor(name)]))
  const known = new Set(s.known ?? [])
  const chips: string[] = []
  const sent: string[][] = []
  const clicked: string[] = []
  const ctx = { expectedEntries: [] as unknown[], attachedKeys: new Set<string>() }
  function snap() {
    return { count: chips.length, keys: [...chips], keyCounts: new Map(chips.map((k) => [k, 1])), hasIdentityTelemetry: true }
  }
  function resolve(file: string): Ref {
    return { effectiveFile: file, effectiveBase: base(file), contentHash: 'hash-' + base(file) }
  }
  // Mock browser selectors with a real searchable asset library.
  function option(regex: RegExp) {
    const match = () => [...assets].filter(([name]) => (!selectedSearch || name.includes(selectedSearch)) && regex.test(name))
    const loc = {
      first: () => loc, or: (other: ReturnType<typeof option>) => {
        const either = { first: () => either, waitFor: async () => {
          if (!(await loc.isVisible()) && !(await other.isVisible())) throw Error('not found')
        } }
        return either
      },
      count: async () => s.ambiguous && match().length && sent.length ? 2 : match().length,
      isVisible: async () => open && match().length > 0,
      waitFor: async () => { if (!open || !match().length) throw Error('not found') },
      key: () => match()[0]?.[1],
    }
    return loc
  }
  const search = { first: () => search, isVisible: async () => open,
    fill: async (value: string) => { selectedSearch = value } }
  const panel = { isVisible: async () => open, getByRole: (_role: string, opts: {name: RegExp}) => option(opts.name) }
  const tab = { first: () => tab, isVisible: async () => open }
  const rights = { first: () => rights, isVisible: async () => false }
  const setFiles = vi.fn(async (files: string[]) => {
    sent.push([...files])
    if (s.uploadError) throw Error('upload outcome uncertain')
    for (const file of files) assets.set(base(file), s.duplicate ? 'media:duplicate' : keyFor(base(file)))
    const auto = files.slice(0, s.auto ?? 0).map((f) => assets.get(base(f))!)
    chips.push(...(s.reverse ? auto.reverse() : auto))
    if (auto.length) open = false
  })
  const chooser = { isMultiple: () => s.multiple !== false,
    element: () => ({ evaluate: async () => !s.replacedInput }), setFiles }
  const replacement = { isMultiple: () => s.multiple !== false, setFiles }
  const reopen = vi.fn(async () => { open = true })
  const acquire = vi.fn(async () => replacement)
  class BrowserError extends Error { constructor(public code: string, _msg: string, details: {why: string}) { super(details.why) } }
  const deps = {
    framePanel: () => panel, framePanelSearch: () => search, framePanelTab: () => tab,
    framePanelUpload: () => ({}), framePanelAsset: (_p: unknown, name: string) => option(new RegExp(name)),
    __atlasKnownRefsForPage: () => known, __atlasResolveVersionedRefFile: (_p: unknown, file: string) => resolve(file),
    clickRobust: async () => {}, __atlasTriggerFileChooser: acquire,
    selectors: { rightsDialog: { locate: () => rights } },
    answerRights: vi.fn(async () => {}),
    FlowPilotError: BrowserError,
    __atlasWaitOptionStable: async (_p: unknown, locator: ReturnType<typeof option>) =>
      ({ canonicalKey: locator.key(), connected: true, disabled: false, hasProgress: false, imgComplete: true }),
    __atlasReadAttachedRefSnapshot: async () => snap(),
    pickFrame: async (_p: unknown, file: string, opts: { __atlasAttachCtx: typeof ctx & {batchUploads: Map<string, {key:string}>} }) => {
      const k = assets.get(base(file))!
      expect(opts.__atlasAttachCtx.batchUploads.get(base(file))?.key).toBe(k)
      expect(chips).not.toContain(k)
      chips.push(k)
      clicked.push(base(file))
      ctx.attachedKeys.add(k)
      ctx.expectedEntries.push({ assetKey: k })
      open = false
    },
    closeFramePanel: async () => { open = false },
  }
  // Execute exactly the JavaScript used by the production compatibility hook.
  const runHook = new Function(...Object.keys(deps), REFERENCE_BATCH_UPLOAD_HOOK + '\nreturn __atlasTryBatchIngredients;')(...Object.values(deps))
  const run = (files = refs) => runHook({ waitForTimeout: async () => {} }, chooser, resolve(files[0]!), files[0], {
    acceptUploadRights: s.consent !== false, __atlasAttachCtx: ctx, __atlasIngredientTail: files, __atlasReopenPanel: reopen,
  }, snap())
  return { run, sent, chips, clicked, known, ctx, acquire, reopen, setFiles, chooser }
}

describe('Verified multi-file reference upload', () => {
  it('uploads six references in one chooser operation, then attaches in order', async () => {
    const h = harness()
    expect(await h.run()).toMatchObject({ handled: true })
    expect(h.sent).toEqual([refs])
    expect(h.clicked).toEqual(refs.map(base))
    expect(h.chips).toEqual(refs.map((f) => keyFor(base(f))))
    expect(h.ctx.expectedEntries).toHaveLength(6)
    expect(h.ctx.attachedKeys.size).toBe(6)
  })

  it('does not force multiple files on a single-file chooser or bypass rights consent', async () => {
    for (const options of [{ multiple: false }, { consent: false }]) {
      const h = harness(options)
      expect(await h.run()).toMatchObject({ handled: false, chooser: h.chooser })
      expect(h.sent).toEqual([])
      expect(h.clicked).toEqual([])
    }
  })

  it('stops a batch before an existing reference and preserves the remaining order', async () => {
    const h = harness({ existing: ['palco'] })
    expect(await h.run()).toMatchObject({ handled: true })
    expect(h.sent).toEqual([refs.slice(0, 2)])
    expect(h.clicked).toEqual(['cantor', 'banda'])
    const known = harness({ known: ['banda'] })
    expect(await known.run()).toMatchObject({ handled: false })
    expect(known.sent).toEqual([])
  })

  it('accepts verified auto-attached prefixes and does not click them again', async () => {
    for (const auto of [2, 6]) {
      const h = harness({ auto })
      expect(await h.run()).toMatchObject({ handled: true })
      expect(h.chips).toEqual(refs.map((f) => keyFor(base(f))))
      expect(h.clicked).toEqual(refs.slice(auto).map(base))
      expect(h.reopen).toHaveBeenCalled()
    }
  })

  it('fails closed for different order, duplicate asset identities or ambiguous filenames', async () => {
    for (const options of [{ auto: 6, reverse: true }, { duplicate: true }, { ambiguous: true }]) {
      const h = harness(options)
      await expect(h.run()).rejects.toMatchObject({ code: 'references_not_attached' })
      expect(h.sent).toHaveLength(1)
      expect(h.clicked).toHaveLength(0)
    }
  })

  it('does not retry a possibly submitted bulk upload', async () => {
    const h = harness({ uploadError: true })
    await expect(h.run()).rejects.toThrow('upload outcome uncertain')
    expect(h.sent).toHaveLength(1)
    expect(h.clicked).toHaveLength(0)
  })

  it('reacquires a replaced file input only before upload', async () => {
    const h = harness({ replacedInput: true })
    expect(await h.run()).toMatchObject({ handled: true })
    expect(h.acquire).toHaveBeenCalledOnce()
    expect(h.sent).toEqual([refs])
  })

  it('injects the batch variant in selector-v8 and retains the old path for rollback', () => {
    // Rebuild the minimum original source from the exact compatibility matching
    // strings so this regression test doesn't require an external Windows installation.
    const source = ts.createSourceFile('hook.ts', readFileSync(new URL('../flowPilotSelectorCompatHooks.ts', import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true)
    const names = ['REFERENCES_ANSWER_RIGHTS_SNIPPET', 'UPLOAD_AND_CONFIRM_SNIPPET', 'PICK_FRAME_FULL_SNIPPET', 'ADD_INGREDIENT_SNIPPET', 'ATTACH_REFS_FULL_SNIPPET']
    const snippets = new Map<string, string>()
    for (const stmt of source.statements) if (ts.isVariableStatement(stmt)) {
      for (const d of stmt.declarationList.declarations) if (ts.isIdentifier(d.name) && d.initializer && ts.isNoSubstitutionTemplateLiteral(d.initializer)) {
        snippets.set(d.name.text, d.initializer.text)
      }
    }
    const original = names.map((n) => snippets.get(n) ?? '').join('\n')
    for (const n of names) expect(snippets.has(n)).toBe(true)
    vi.stubEnv(FLOW_COMPAT_REVISION_ENV, 'selector-v8')
    try {
      const patched = transformFlowPilotModuleSource('/tmp/FlowPilot/dist/flow/references.js', original)
      expect(patched).toContain('async function __atlasTryBatchIngredients')
      expect(patched).toContain('const batchUpload = attachCtx?.batchUploads?.get(base)')
      expect(patched).toContain('__atlasIngredientTail: plan.ingredients.slice(i)')
      expect(patched).toContain('let expectedAssetKey = batchUpload?.key ?? null')
      expect(patched).toContain('Batch reference identity changed')
      expect(() => new Function(patched.replace('export async function', 'async function'))).not.toThrow()
      expect(rulesForRevision('selector-v8').map((r) => r.ruleId)).toContain('references.verifiedBatchUpload')
      vi.stubEnv(FLOW_COMPAT_REVISION_ENV, 'selector-v7')
      const legacy = transformFlowPilotModuleSource('/tmp/FlowPilot/dist/flow/references.js', original)
      expect(legacy).not.toContain('__atlasTryBatchIngredients')
      expect(legacy).not.toContain('__atlasIngredientTail')
    } finally { vi.unstubAllEnvs() }
  })
})
