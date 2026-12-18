import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  FLOW_COMPAT_BASELINE_REVISION,
  FlowCompatStore,
  buildAntigravityCompatBrief,
  buildFlowCapabilityReport,
  classifyFlowSelftest,
  diagnoseComposerFromInventory,
  isSelectorSafeToUse,
  validateActivationEvidence,
  type FlowCompatValidationEvidence,
  type FlowSelftestLike,
} from './flowCompatEngine'
import {
  FLOW_COMPAT_REVISION_ENV,
  LATEST_FLOW_COMPAT_REVISION,
  REQUIRED_CAPABILITIES_FOR_IMAGE_GENERATION,
  resolveActiveFlowCompatRevision,
  rulesForRevision,
} from './flowCompatRegistry'
import { transformFlowPilotModuleSource } from '../flowPilotSelectorCompatHooks'

/** Selftest REAL de 26/11/2026 (projeto 859f5d9d…, modo agente ligado): falha nos controles do composer clássico. */
const SELFTEST_2026_11_26: FlowSelftestLike = {
  passed: false,
  checks: [
    { name: 'signed-in', passed: true },
    { name: 'project', passed: true, detail: 'opened project 3bdaf49a' },
    { name: 'agent-mode-off', passed: true },
    { name: 'selector:promptBox', passed: true },
    { name: 'selector:submitButton', passed: true },
    { name: 'selector:settingsTrigger', passed: false, detail: 'Not found: Settings pill with aria-label "Settings trigger"' },
    { name: 'references-entry', passed: true },
    { name: 'settings-popover', passed: false, detail: 'The Flow settings popover did not open.' },
    { name: 'credit-line', passed: false, detail: 'Timeout 3000ms exceeded' },
    { name: 'model-menu', passed: false, detail: 'Timeout 2000ms exceeded' },
    { name: 'overlays-closed', passed: true },
  ],
}

/** Inventário REAL do DOM (diagnóstico de 26/11/2026): composer de agente ativo, interruptor "Flow Agent" pressionado. */
const INVENTORY_2026_11_26 = {
  customTags: ['flow-agent-mode-switch', 'flow-creative-agent-prompt-box', 'flow-prompt-box', 'flow-base-prompt-box', 'flow-add-menu'],
  promptBoxButtons: [
    { ariaLabel: 'Use side panel', ariaPressed: null, text: 'right_panel_open Use side panel', chain: 'div<div<flow-agent-response-header' },
    { ariaLabel: 'Add ingredients to the prompt box', ariaPressed: null, text: 'add', chain: 'div<flow-add-menu<div' },
    { ariaLabel: 'Agent settings', ariaPressed: null, text: 'settings_2', chain: 'div<div<div' },
    { ariaLabel: 'Flow Agent', ariaPressed: 'true', text: 'spark', chain: 'flow-agent-mode-switch<div<div' },
    { ariaLabel: 'Start generation', ariaPressed: null, text: 'arrow_forward', chain: 'flow-generate-icon-button<span<div' },
  ],
}

function validEvidence(revision: string): FlowCompatValidationEvidence {
  return {
    revision,
    validatedAt: new Date().toISOString(),
    selftestPassed: true,
    allRequiredCapabilitiesAvailable: true,
    requiredMissing: [],
    noGenerationSubmitted: true,
    creditsSpent: 0,
    appliedRules: rulesForRevision(revision as 'selector-v6').map((r) => r.ruleId),
    unmatchedRules: [],
  }
}

describe('Atlas Flow Compatibility Engine', () => {
  let dir = ''
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-flow-compat-'))
  })
  afterEach(() => {
    delete process.env[FLOW_COMPAT_REVISION_ENV]
    if (dir && fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true })
  })

  it('Full HD automático só clica em 1080p enhanced sem preço, disponível; download manual preservado', async () => {
    process.env[FLOW_COMPAT_REVISION_ENV] = 'selector-v10'
    const fixture = `async function saveTier(page, upscale, basePath, type, items, choice) {
    const target = items.nth(choice.index);
    const [download] = await Promise.all([
        page.waitForEvent("download", { timeout: 180000 }),
        // Flow ignores a mouse click on the upscaled items; the keyboard selects every item.
        target.focus().then(() => page.keyboard.press("Enter")),
    ]);
    return download;
}`
    const patched = transformFlowPilotModuleSource('/test/dist/flow/download.js', fixture)
    expect(patched).toContain('atlas-flow-free1080-')
    const invoke = new Function('path', 'FlowPilotError', patched + '\nreturn saveTier')(path, Error)
    const run = async (label: string, enabled: boolean, automatic = true, quality = '1080p') => {
      let clicks = 0
      const page = { waitForEvent: async () => 'file', keyboard: { press: async () => { clicks++ } }, waitForTimeout: async () => {} }
      const target = { innerText: async () => label, isEnabled: async () => enabled, isVisible: async () => true, focus: async () => {} }
      const result = await invoke(page, quality, automatic ? '/tmp/atlas-flow-free1080-abc/video' : '/tmp/atlas-flow-dl-abc/video', 'video', { nth: () => target }, { index: 0 }).then(() => true, () => false)
      return { result, clicks }
    }
    expect(await run('1080p\nEnhanced', true)).toEqual({ result: true, clicks: 1 })
    expect(await run('1080p\nAprimorada', true)).toEqual({ result: true, clicks: 1 })
    expect(await run('1080p Enhanced 0 credits', true)).toEqual({ result: true, clicks: 1 })
    expect(await run('1080p Enhanced 20 credits', true)).toEqual({ result: false, clicks: 0 })
    expect(await run('1080p Enhanced', false)).toEqual({ result: false, clicks: 0 })
    expect(await run('4K 50 credits', true)).toEqual({ result: false, clicks: 0 })
    expect(await run('1080p unknown', true)).toEqual({ result: false, clicks: 0 })
    expect(await run('1080p Enhanced 20 credits', true, false)).toEqual({ result: true, clicks: 1 })
    process.env[FLOW_COMPAT_REVISION_ENV] = 'selector-v9'
    expect(transformFlowPilotModuleSource('/test/dist/flow/download.js', fixture)).not.toContain('atlas-flow-free1080-')
  })

  it('registro versionado é cumulativo e a revisão ativa vem do ambiente (rollback sem recompilar)', () => {
    expect(rulesForRevision('selector-v5')).toHaveLength(9)
    expect(rulesForRevision('selector-v6')).toHaveLength(18)
    expect(rulesForRevision('selector-v7')).toHaveLength(21)
    expect(rulesForRevision('selector-v8')).toHaveLength(22)
    expect(rulesForRevision('selector-v9')).toHaveLength(24)
    expect(rulesForRevision('selector-v10')).toHaveLength(25)
    expect(rulesForRevision('selector-v9').map((r) => r.ruleId)).toContain('prompt.verifiedSingleInput')
    expect(rulesForRevision('selector-v7').map((r) => r.ruleId)).toContain('navigation.openHomeProjectsTab')
    expect(rulesForRevision('selector-v7').map((r) => r.ruleId)).toContain('overlays.dismissWalkthroughShield')
    expect(rulesForRevision('selector-v7').map((r) => r.ruleId)).toContain('settingsApply.disableNewFlowAgentInSettings')
    expect(rulesForRevision('selector-v6').map((r) => r.ruleId)).not.toContain('navigation.openHomeProjectsTab')
    expect(rulesForRevision('selector-v6').map((r) => r.ruleId)).toContain('selectors.agentToggleFlowAgentLabel')
    expect(rulesForRevision('selector-v6').map((r) => r.ruleId)).toContain('realDriver.stabilizeGridAfterReferenceUpload')
    expect(rulesForRevision('selector-v6').map((r) => r.ruleId)).toContain('selectors.modelDropdownNoAspectRatioCollision')
    expect(rulesForRevision('selector-v6').map((r) => r.ruleId)).toContain('settingsApply.aspectRatioMenuDropdown')
    expect(rulesForRevision('selector-v6').map((r) => r.ruleId)).toContain('models.aspectRatioMenuDiscovery')
    expect(rulesForRevision('selector-v6').map((r) => r.ruleId)).toContain('references.strictIdentityAndPointerAttach')
    expect(rulesForRevision('selector-v5').map((r) => r.ruleId)).not.toContain('selectors.agentToggleFlowAgentLabel')
    expect(rulesForRevision('selector-v5').map((r) => r.ruleId)).not.toContain('selectors.modelDropdownNoAspectRatioCollision')
    expect(rulesForRevision('selector-v5').map((r) => r.ruleId)).not.toContain('references.strictIdentityAndPointerAttach')
    expect(resolveActiveFlowCompatRevision({})).toBe(LATEST_FLOW_COMPAT_REVISION)
    expect(resolveActiveFlowCompatRevision({ [FLOW_COMPAT_REVISION_ENV]: 'selector-v5' })).toBe('selector-v5')
    expect(resolveActiveFlowCompatRevision({ [FLOW_COMPAT_REVISION_ENV]: 'selector-v99' })).toBe(LATEST_FLOW_COMPAT_REVISION)

    // Com a revisão v5 ativa, as regras v6 NÃO são aplicadas (rollback efetivo no hook)
    const sample = `    agentToggle: {
        locate: (page) => page.locator("flow-prompt-box").getByRole("button", { name: "Agent", exact: true }),
    },`
    process.env[FLOW_COMPAT_REVISION_ENV] = 'selector-v5'
    expect(transformFlowPilotModuleSource('file:///FP/dist/flow/selectors.js', sample)).toContain('{ name: "Agent", exact: true }')
    process.env[FLOW_COMPAT_REVISION_ENV] = 'selector-v6'
    expect(transformFlowPilotModuleSource('file:///FP/dist/flow/selectors.js', sample)).toContain('flow-agent-mode-switch')

    // Patch attachedReferences no FlowPilot v0.1.5 para reconhecer /asb/ + img.chip-image + alt="Ingredient image"
    const v015Selectors = `    agentToggle: {
        locate: (page) => page.locator("flow-prompt-box").getByRole("button", { name: "Agent", exact: true }),
    },
    modelDropdown: {
        describe: "Model dropdown button (arrow_drop_down), not the settings trigger",
        locate: (page) => page
            .locator(\`button:not([aria-label="\${SETTINGS_TRIGGER_LABEL}"])\`)
            .filter({ hasText: /arrow_drop_down/ }),
    },
    attachedReferences: {
        locate: (page) => page.locator('flow-prompt-box img[src*="flow-content.google/image/"], flow-prompt-box img[alt="Character ingredient image"]'),
    },`
    const patchedSelectors = transformFlowPilotModuleSource('file:///FP/dist/flow/selectors.js', v015Selectors)
    expect(patchedSelectors).toContain('flow-prompt-box img[src*="/asb/"]')
    expect(patchedSelectors).toContain('flow-prompt-box img.chip-image')
    expect(patchedSelectors).toContain('flow-prompt-box img[alt="Ingredient image"]')
    expect(patchedSelectors).toContain('button[aria-label="Select model family"]')
    expect(patchedSelectors).toContain(':not([aria-label*="Aspect ratio" i]):not(.aspect-ratio-menu-trigger)')

    // Patch settings-apply.js para selecionar proporção via flow-aspect-ratio-menu no modo Imagem
    const v015SettingsApply = `export async function applySettings(page, request, options = {}) {
    if (request.ratio) {
        const ratios = Object.keys(RATIO_ICON);
        const offered = async () => {
            const found = [];
            for (const r of ratios)
                if (await usable(ratioChip(page, r)))
                    found.push(r);
            return found;
        };
        await pick(page, "ratio", request.ratio, ratioChip(page, request.ratio), offered);
    }
}`
    const patchedApply = transformFlowPilotModuleSource('file:///FP/dist/flow/settings-apply.js', v015SettingsApply)
    expect(patchedApply).toContain('flow-aspect-ratio-menu button')
    expect(patchedApply).toContain('menuitemradio')
    expect(patchedApply).toContain('alreadySelected')
    // Garante que "$&" não foi corrompido por String.prototype.replace e que o JS gerado é sintaticamente válido
    expect(patchedApply).toContain('\\\\$&')
    expect(() => new Function(patchedApply.replace(/^export\s+/gm, ''))).not.toThrow()

    // Patch models.js para descobrir proporções via flow-aspect-ratio-menu no modo Imagem
    const v015Models = `async function ratiosAvailable(page) {
    const found = [];
    for (const ratio of Object.keys(RATIO_ICON)) {
        const chip = ratioChip(page, ratio).first();
        if ((await chip.isVisible().catch(() => false)) &&
            (await chip.isEnabled().catch(() => false))) {
            found.push(ratio);
        }
    }
    return found;
}`
    const patchedModels = transformFlowPilotModuleSource('file:///FP/dist/flow/models.js', v015Models)
    expect(patchedModels).toContain('flow-aspect-ratio-menu button')
    expect(patchedModels).toContain('m[1] in RATIO_ICON')
    expect(() => new Function(patchedModels)).not.toThrow()

    // Patch selector-v7: navigation.js (aba Projects), overlays.js (walkthrough Skip), settings-apply.js (desligar Use the new Flow Agent)
    process.env[FLOW_COMPAT_REVISION_ENV] = 'selector-v7'
    const v015Nav = `export async function openHome(page) {
    await page.goto(HOME_URL, { waitUntil: "domcontentloaded" });
    // Either the signed-in home, a project, or a sign-in wall; a timeout is not an error here.
    await selectors.newProjectButton
        .locate(page)
        .or(selectors.promptBox.locate(page))
        .or(selectors.signInButton.locate(page))
        .first()
        .waitFor({ state: "visible", timeout: 20000 })
        .catch(() => undefined);
}
/** Signed in when the home shows "New project" or a project shows the prompt box. */
export async function isSignedIn(page) {
    if (/accounts\\.google\\.com/.test(page.url()))
        return false;
    for (const def of [selectors.newProjectButton, selectors.promptBox]) {
        if (await def
            .locate(page)
            .first()
            .isVisible()
            .catch(() => false))
            return true;
    }
    return false;
}
export async function createProject(page, name) {
    await clickRobust(selectors.newProjectButton.locate(page));
}`
    const patchedNav = transformFlowPilotModuleSource('file:///FP/dist/flow/navigation.js', v015Nav)
    expect(patchedNav).toContain('__atlasEnsureHomeProjectsTab')
    expect(patchedNav).toContain('flow-projects-grid')
    expect(() => new Function(patchedNav.replace(/^export\s+/gm, ''))).not.toThrow()

    const v015Overlays = `export async function dismissOverlays(page) {
    for (let i = 0; i < 5; i += 1) {
        if (!(await selectors.radixLayer
            .locate(page)
            .first()
            .isVisible()
            .catch(() => false)))
            break;
        await page.keyboard.press("Escape").catch(() => undefined);
        await page.waitForTimeout(250);
    }
    for (let i = 0; i < 3; i += 1) {
        const backdrop = selectors.cdkBackdrop.locate(page).last();
        if (!(await backdrop.isVisible().catch(() => false)))
            return;
        await backdrop.click({ force: true, position: { x: 1, y: 1 } }).catch(() => undefined);
        await page.waitForTimeout(300);
    }
}`
    const patchedOverlays = transformFlowPilotModuleSource('file:///FP/dist/flow/overlays.js', v015Overlays)
    expect(patchedOverlays).toContain('walkthrough-click-shield')
    expect(() => new Function(patchedOverlays.replace(/^export\s+/gm, ''))).not.toThrow()

    const v015EnsureClassic = `export async function ensureClassicComposer(page) {
    const toggle = selectors.agentToggle.locate(page).first();
    const pressed = () => toggle.getAttribute("aria-pressed", { timeout: 1000 }).catch(() => null);
    if ((await pressed()) !== "true")
        return;
}`
    const patchedEnsure = transformFlowPilotModuleSource('file:///FP/dist/flow/settings-apply.js', v015EnsureClassic)
    expect(patchedEnsure).toContain('use\\s+the\\s+new\\s+flow\\s+agent')
    expect(patchedEnsure).toContain('agent_mode_on')
    expect(() => new Function(patchedEnsure.replace(/^export\s+/gm, ''))).not.toThrow()

    // Rollback para selector-v6 desliga as regras v7 sem recompilar
    process.env[FLOW_COMPAT_REVISION_ENV] = 'selector-v6'
    expect(transformFlowPilotModuleSource('file:///FP/dist/flow/navigation.js', v015Nav)).not.toContain('__atlasEnsureHomeProjectsTab')
    expect(transformFlowPilotModuleSource('file:///FP/dist/flow/overlays.js', v015Overlays)).not.toContain('walkthrough-click-shield')
    expect(transformFlowPilotModuleSource('file:///FP/dist/flow/settings-apply.js', v015EnsureClassic)).not.toContain('use\\s+the\\s+new\\s+flow\\s+agent')

    // Patch selftest.js para rejeitar lista de proporções caso model-menu abra o dropdown errado
    const v015Selftest = `    await check(checks, "model-menu", async () => {
        await openModelMenu(page);
        const models = await readModelMenu(page);
        if (models.length === 0)
            throw new Error(\`Not found: \${selectors.modelMenuItems.describe}\`);
        return models.map((m) => m.name).join(", ");
    });`
    const patchedSelftest = transformFlowPilotModuleSource('file:///FP/dist/flow/selftest.js', v015Selftest)
    expect(patchedSelftest).toContain('Model menu opened aspect-ratio list instead of models')
  })

  it('classifica sem presumir atualização do Flow: sessão, navegação, carregamento, composer e seletor', () => {
    const real = classifyFlowSelftest(SELFTEST_2026_11_26)
    expect(real.category).toBe('composer_controls_unavailable')
    expect(real.needsDomDiagnostic).toBe(true)
    expect(real.failedChecks).toEqual(['selector:settingsTrigger', 'settings-popover', 'credit-line', 'model-menu'])

    const mk = (names: string[]): FlowSelftestLike => ({
      passed: false,
      checks: names.map((name) => ({ name, passed: false })),
    })
    expect(classifyFlowSelftest(mk(['signed-in'])).category).toBe('session')
    expect(classifyFlowSelftest(mk(['project'])).category).toBe('navigation')
    expect(classifyFlowSelftest(mk(['selector:promptBox', 'selector:submitButton'])).category).toBe('page_loading')
    expect(classifyFlowSelftest(mk(['references-entry'])).category).toBe('selector_incompatibility')
    expect(classifyFlowSelftest({ passed: true, checks: [{ name: 'signed-in', passed: true }] }).category).toBe('none')
    expect(classifyFlowSelftest(null).category).toBe('page_loading')
  })

  it('diagnostica pelo DOM real: modo agente ligado + interruptor renomeado; v6 reconhece, v5 não; ambiguidade proíbe clique', () => {
    const diag = diagnoseComposerFromInventory(INVENTORY_2026_11_26)
    expect(diag.cause).toBe('agent_mode_on_selector_mismatch')
    expect(diag.v5AgentToggleWouldMatch).toBe(false)
    expect(diag.v6AgentToggleWouldMatch).toBe(true)
    expect(diag.agentToggleCandidates).toBe(1)
    expect(diag.ambiguous).toBe(false)
    expect(isSelectorSafeToUse(diag.agentToggleCandidates).safe).toBe(true)

    const ambiguous = diagnoseComposerFromInventory({
      ...INVENTORY_2026_11_26,
      promptBoxButtons: [
        ...INVENTORY_2026_11_26.promptBoxButtons,
        { ariaLabel: 'Agent', ariaPressed: 'true', text: 'spark', chain: 'div<div<flow-prompt-box' },
      ],
    })
    expect(ambiguous.ambiguous).toBe(true)
    expect(isSelectorSafeToUse(ambiguous.agentToggleCandidates).safe).toBe(false)
    expect(isSelectorSafeToUse(0).safe).toBe(false)

    const classic = diagnoseComposerFromInventory({ customTags: ['flow-prompt-box'], promptBoxButtons: [] })
    expect(classic.cause).toBe('classic_composer_present')
  })

  it('relatório de capacidades marca ausentes e não comprovadas; brief do Antigravity traz as restrições obrigatórias', () => {
    const report = buildFlowCapabilityReport(SELFTEST_2026_11_26, 'selector-v5')
    expect(report.allRequiredAvailable).toBe(false)
    expect(report.requiredMissing).toEqual(expect.arrayContaining(['settings_panel', 'model_selection', 'output_count']))
    expect(report.capabilities.session.status).toBe('available')
    expect(report.capabilities.cost_quote.status).toBe('unavailable')
    expect(REQUIRED_CAPABILITIES_FOR_IMAGE_GENERATION).toContain('agent_mode_control')

    const brief = buildAntigravityCompatBrief({
      generatedAtIso: '2026-11-26T00:00:00.000Z',
      activeRevision: 'selector-v5',
      classification: classifyFlowSelftest(SELFTEST_2026_11_26),
      capabilityReport: report,
      composerDiagnosis: diagnoseComposerFromInventory(INVENTORY_2026_11_26),
      selftestChecks: SELFTEST_2026_11_26.checks,
    })
    expect(brief).toContain('agent_mode_on_selector_mismatch')
    expect(brief).toContain('Nenhum clique especulativo')
    expect(brief).toContain('Start generation')
    expect(brief).toContain('validate')
  })

  it('só ativa revisão com validação completa; mantém histórico e permite rollback com motivo', () => {
    const store = new FlowCompatStore(dir)
    expect(store.getActiveRevision()).toBe(FLOW_COMPAT_BASELINE_REVISION)

    // Sem evidência, com autoteste reprovado, com geração/créditos ou com regra não casada: REJEITADA
    expect(() => store.activateRevision('selector-v6', undefined as never)).toThrow(/REVISION_VALIDATION_REQUIRED/)
    expect(() =>
      store.activateRevision('selector-v6', { ...validEvidence('selector-v6'), selftestPassed: false }),
    ).toThrow(/autoteste/)
    expect(() =>
      store.activateRevision('selector-v6', { ...validEvidence('selector-v6'), creditsSpent: 1 }),
    ).toThrow(/créditos/)
    expect(() =>
      store.activateRevision('selector-v6', { ...validEvidence('selector-v6'), noGenerationSubmitted: false }),
    ).toThrow(/geração/)
    expect(() =>
      store.activateRevision('selector-v6', { ...validEvidence('selector-v6'), unmatchedRules: ['x.y'] }),
    ).toThrow(/não casaram/)
    expect(() =>
      store.activateRevision('selector-v6', { ...validEvidence('selector-v5') }),
    ).toThrow(/revisão "selector-v5"/)
    expect(store.getActiveRevision()).toBe('selector-v5')
    expect(validateActivationEvidence(validEvidence('selector-v6'), 'selector-v6')).toEqual([])

    store.activateRevision('selector-v6', validEvidence('selector-v6'))
    expect(store.getActiveRevision()).toBe('selector-v6')

    expect(() => store.rollbackTo('selector-v5', 'x')).toThrow(/ROLLBACK_REASON_REQUIRED/)
    expect(() => store.rollbackTo('selector-v0', 'motivo válido')).toThrow(/REVISION_UNKNOWN/)
    store.rollbackTo('selector-v5', 'Regressão detectada após atualização do Flow.')
    expect(store.getActiveRevision()).toBe('selector-v5')

    const actions = store.load().history.map((h) => h.action)
    expect(actions.filter((a) => a === 'activation_rejected')).toHaveLength(6)
    expect(actions).toContain('activated')
    expect(actions).toContain('rolled_back')
    // Persistência e telemetria em disco
    expect(new FlowCompatStore(dir).getActiveRevision()).toBe('selector-v5')
    const telemetry = fs.readFileSync(path.join(dir, 'telemetry.jsonl'), 'utf8').trim().split('\n')
    expect(telemetry.length).toBeGreaterThanOrEqual(8)
  })

  it('bloqueia de forma persistente após incompatibilidade repetida, exceto problemas de sessão/navegação; ativação validada libera', () => {
    const store = new FlowCompatStore(dir)
    const fail = (category: 'session' | 'composer_controls_unavailable') =>
      store.recordCheck({ compatible: false, category, failedChecks: ['model-menu'], revision: 'selector-v5' })

    fail('session')
    fail('session')
    fail('session')
    expect(store.isBlocked()).toBeNull() // sessão expirada nunca bloqueia a integração

    store.recordCheck({ compatible: true, category: 'none', failedChecks: [], revision: 'selector-v5' })
    expect(store.load().consecutiveFailures).toBe(0)

    fail('composer_controls_unavailable')
    expect(store.isBlocked()).toBeNull()
    const state = fail('composer_controls_unavailable')
    expect(state.blocked?.category).toBe('composer_controls_unavailable')
    expect(store.isBlocked()).not.toBeNull()

    // Uma checagem "verde" isolada NÃO libera o bloqueio; só ativação validada ou rollback registrado
    store.recordCheck({ compatible: true, category: 'none', failedChecks: [], revision: 'selector-v5' })
    expect(store.isBlocked()).not.toBeNull()
    store.activateRevision('selector-v6', validEvidence('selector-v6'))
    expect(store.isBlocked()).toBeNull()
  })
})
