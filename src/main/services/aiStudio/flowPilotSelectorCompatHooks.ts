/**
 * Hook ESM (`node:module` `load`) versionado, testado e monitorado injetado automaticamente
 * pelo `FlowPilotServiceManager` no processo filho do FlowPilot.
 *
 * Garantias permanentes (Seção 2 — Consolidação da Estabilidade do FlowPilot):
 * 1. Injeção automática sem intervenção manual nem alteração de arquivos externos do FlowPilot.
 * 2. Correção da colisão entre `selectors.ingredientChips` e `addIngredientsButton` (`+`).
 * 3. Fechamento determinístico do popover multi-seleção `div.add-menu-popover-container` (`Escape`)
 *    e de diálogos de mídia residuais (`overlays.js` + `references.js`).
 * 4. Limpeza segura de rascunhos residuais pertencentes ao job em `cleanup.js` (dispensando popovers,
 *    removendo chips residuais e limpando texto residual em `div.ProseMirror[contenteditable="true"]`).
 * 5. Telemetria ativa de compatibilidade em `/health` (`x-atlas-flowpilot-compat` + `atlasCompat`),
 *    permitindo interromper imediatamente a geração com diagnóstico claro caso uma atualização do
 *    FlowPilot ou do Google Flow invalide seletores ou trechos esperados (zero cliques incertos / zero gasto).
 */
import {
  FLOWPILOT_COMPAT_HOOK_VERSION,
  FLOW_COMPAT_REVISIONS,
  FLOW_COMPAT_RULES,
  LATEST_FLOW_COMPAT_REVISION,
  isRuleActiveInRevision,
  resolveActiveFlowCompatRevision,
} from './flowCompat/flowCompatRegistry'
import { applyQueueConcurrencyPatch, applyRealDriverConcurrencyPatch } from './flowCompat/flowPilotConcurrencyPatch'
import { REFERENCE_BATCH_UPLOAD_HOOK } from './flowCompat/referenceBatchUploadHook'
import { FLOW_PROJECT_PROVISIONING_ROUTE } from './flowCompat/flowProjectProvisioningRoute'
import { patchFastPrompt, patchFastReferenceLookup } from './flowCompat/flowComposerFastPath'

export { FLOWPILOT_COMPAT_HOOK_VERSION }
export const FLOWPILOT_COMPAT_HEADER_NAME = 'x-atlas-flowpilot-compat'
/** Última revisão conhecida do registro versionado; a revisão ATIVA vem de `ATLAS_FLOWPILOT_COMPAT_REVISION`. */
export const FLOWPILOT_COMPAT_HEADER_VALUE: string = LATEST_FLOW_COMPAT_REVISION
export const SUPPORTED_FLOWPILOT_VERSION_RE = /^0\.1\.\d+(?:-[0-9A-Za-z.-]+)?$/

export const PATCHED_INGREDIENT_CHIP_NAME_RE =
  /^(?!add\s+ingredients?\b).*(?:ingredient|remove\s+(?:reference|image|asset|media))/i

export interface FlowPilotCompatRuntimeDiagnostics {
  hookVersion: string
  headerValue: string
  patchedModules: string[]
  appliedRules: string[]
  unmatchedRules: string[]
  healthy: boolean
}

export interface FlowPilotCompatibilityCheckInput {
  flowPilotVersion: string | null | undefined
  compatHeaderValue?: string | null
  /** Revisão esperada (ativa no registro versionado). Padrão: a última revisão conhecida. */
  expectedRevision?: string | null
  compatDiagnostics?: Partial<FlowPilotCompatRuntimeDiagnostics> | null
  selftestReport?: {
    passed: boolean
    busyWithRunningJob?: boolean
    transientError?: boolean
    checks?: Array<{ name: string; passed: boolean; detail?: string }>
    message?: string
  } | null
}

export interface FlowPilotCompatibilityCheckResult {
  compatible: boolean
  errorCode?:
    | 'FLOWPILOT_VERSION_UNSUPPORTED'
    | 'FLOWPILOT_COMPAT_HOOK_INACTIVE'
    | 'FLOWPILOT_HOOK_PATCH_MISMATCH'
    | 'FLOW_SESSION_BUSY'
    | 'FLOW_SELFTEST_TRANSIENT_ERROR'
    | 'GOOGLE_FLOW_DOM_SELECTOR_INCOMPATIBLE'
  message: string
  details: {
    flowPilotVersion: string | null
    expectedVersionPattern: string
    compatHeaderValue: string | null
    expectedCompatHeader: string
    unmatchedRules: string[]
    failedDomChecks: string[]
  }
}

const runtimeState: {
  patchedModules: Set<string>
  appliedRules: Set<string>
  unmatchedRules: Set<string>
} = {
  patchedModules: new Set<string>(),
  appliedRules: new Set<string>(),
  unmatchedRules: new Set<string>(),
}

export function getFlowPilotCompatRuntimeDiagnostics(): FlowPilotCompatRuntimeDiagnostics {
  const unmatched = [...runtimeState.unmatchedRules].sort()
  return {
    hookVersion: FLOWPILOT_COMPAT_HOOK_VERSION,
    headerValue: FLOWPILOT_COMPAT_HEADER_VALUE,
    patchedModules: [...runtimeState.patchedModules].sort(),
    appliedRules: [...runtimeState.appliedRules].sort(),
    unmatchedRules: unmatched,
    healthy: unmatched.length === 0,
  }
}

export function resetFlowPilotCompatRuntimeDiagnosticsForTest(): void {
  runtimeState.patchedModules.clear()
  runtimeState.appliedRules.clear()
  runtimeState.unmatchedRules.clear()
}

/**
 * Avalia se a versão do FlowPilot, o hook de compatibilidade em memória e (quando fornecido)
 * o selftest de seletores DOM do Google Flow estão 100% compatíveis antes de executar cliques ou gastar créditos.
 */
export function evaluateFlowPilotCompatibility(
  input: FlowPilotCompatibilityCheckInput,
): FlowPilotCompatibilityCheckResult {
  const version = input.flowPilotVersion?.trim() || null
  const header = input.compatHeaderValue?.trim() || null
  const unmatchedRules = Array.isArray(input.compatDiagnostics?.unmatchedRules)
    ? input.compatDiagnostics!.unmatchedRules.map(String)
    : []
  const failedDomChecks =
    input.selftestReport && !input.selftestReport.passed
      ? (input.selftestReport.checks ?? [])
          .filter((c) => !c.passed)
          .map((c) => `${c.name}${c.detail ? `: ${c.detail}` : ''}`)
      : []

  const expectedHeader = input.expectedRevision?.trim() || FLOWPILOT_COMPAT_HEADER_VALUE
  const baseDetails = {
    flowPilotVersion: version,
    expectedVersionPattern: SUPPORTED_FLOWPILOT_VERSION_RE.source,
    compatHeaderValue: header,
    expectedCompatHeader: expectedHeader,
    unmatchedRules,
    failedDomChecks,
  }

  if (version && !SUPPORTED_FLOWPILOT_VERSION_RE.test(version)) {
    return {
      compatible: false,
      errorCode: 'FLOWPILOT_VERSION_UNSUPPORTED',
      message: `Versão incompatível do FlowPilot detectada (v${version}; esperado 0.1.x). Geração interrompida preventivamente sem cliques incertos nem consumo de créditos.`,
      details: baseDetails,
    }
  }

  const headerIdx = header ? FLOW_COMPAT_REVISIONS.indexOf(header as (typeof FLOW_COMPAT_REVISIONS)[number]) : -1
  const expectedIdx = FLOW_COMPAT_REVISIONS.indexOf(expectedHeader as (typeof FLOW_COMPAT_REVISIONS)[number])
  const headerCompatible =
    header === expectedHeader || (headerIdx >= 0 && expectedIdx >= 0 && headerIdx >= expectedIdx)
  if (!headerCompatible) {
    return {
      compatible: false,
      errorCode: 'FLOWPILOT_COMPAT_HOOK_INACTIVE',
      message: `Hook versionado de compatibilidade do FlowPilot ausente ou desatualizado (recebido "${header ?? 'ausente'}", esperado "${expectedHeader}"). Geração interrompida com segurança.`,
      details: baseDetails,
    }
  }

  if (unmatchedRules.length > 0) {
    return {
      compatible: false,
      errorCode: 'FLOWPILOT_HOOK_PATCH_MISMATCH',
      message: `Incompatibilidade estrutural nos módulos internos do FlowPilot (${unmatchedRules.join(', ')}). Geração interrompida antes de tocar na interface do Google Flow.`,
      details: baseDetails,
    }
  }

  // Fail-closed: sem telemetria das regras aplicadas não há prova de que os patches entraram em vigor.
  const appliedRules = input.compatDiagnostics?.appliedRules
  if (!input.compatDiagnostics || (Array.isArray(appliedRules) && appliedRules.length === 0)) {
    return {
      compatible: false,
      errorCode: 'FLOWPILOT_COMPAT_HOOK_INACTIVE',
      message:
        'Telemetria do hook de compatibilidade ausente ou sem regras aplicadas no FlowPilot; não há prova de que os patches de seletores estão ativos. Geração interrompida com segurança.',
      details: baseDetails,
    }
  }

  if (input.selftestReport && !input.selftestReport.passed) {
    const selftestMsg = input.selftestReport.message ?? ''
    if (
      input.selftestReport.busyWithRunningJob ||
      (failedDomChecks.length === 0 &&
        /job\s+est[aá]\s+em\s+execu[cç][aã]o|while\s+a\s+job\s+is\s+running|job_running/i.test(selftestMsg))
    ) {
      return {
        compatible: false,
        errorCode: 'FLOW_SESSION_BUSY',
        message:
          selftestMsg ||
          'FlowPilot ocupado com um job remoto em execução; verificação DOM adiada com segurança (hook compatível ativo).',
        details: baseDetails,
      }
    }
    if (
      input.selftestReport.transientError ||
      (failedDomChecks.length === 0 &&
        /timeout|timed?\s*out|excedeu\s+o\s+tempo\s+limite|tempo\s+limite|abort|fetch\s+failed|econnrefused|econnreset|socket|502|503|504/i.test(
          selftestMsg,
        ))
    ) {
      return {
        compatible: false,
        errorCode: 'FLOW_SELFTEST_TRANSIENT_ERROR',
        message:
          selftestMsg ||
          'Falha temporária de comunicação ou tempo limite durante a verificação da interface do Google Flow. O Atlas tentará novamente automaticamente.',
        details: baseDetails,
      }
    }
    const summary =
      failedDomChecks.length > 0
        ? failedDomChecks.join(' | ')
        : (selftestMsg || 'Seletores obrigatórios ausentes na página do Google Flow')
    return {
      compatible: false,
      errorCode: 'GOOGLE_FLOW_DOM_SELECTOR_INCOMPATIBLE',
      message: `Atualização ou incompatibilidade de seletores DOM no Google Flow detectada (${summary}). Geração interrompida sem cliques incertos e sem consumir créditos.`,
      details: baseDetails,
    }
  }

  return {
    compatible: true,
    message: `FlowPilot v${version ?? '0.1.x'} compatível (${expectedHeader}).`,
    details: baseDetails,
  }
}

const RESILIENT_SELECTOR_REPLACEMENTS: ReadonlyArray<readonly [string, string]> = [
  [
    `locate: (page) => page.locator('div.ProseMirror[contenteditable="true"], [role="textbox"][contenteditable="true"]'),`,
    `locate: (page) => page.locator('div.ProseMirror[contenteditable="true"], [role="textbox"][contenteditable="true"], flow-prompt-box [contenteditable="true"], flow-prompt-box textarea'),`,
  ],
  [
    `locate: (page) => page.getByRole("button", { name: "Start generation", exact: true }),`,
    `locate: (page) => page
            .getByRole("button", { name: "Start generation", exact: true })
            .or(page.locator('flow-generate-icon-button button, flow-prompt-box button[aria-label*="Start generation" i], flow-prompt-box button[aria-label*="Generate" i]'))
            .or(page.locator("flow-prompt-box").getByRole("button", { name: /^(?:start\\s+generation|generate|create)$/i })),`,
  ],
  [
    `locate: (page) => page.locator(\`button[aria-label="\${SETTINGS_TRIGGER_LABEL}"]\`),`,
    `locate: (page) => page
            .locator(\`button[aria-label="\${SETTINGS_TRIGGER_LABEL}"], flow-prompt-box button[aria-label*="Settings" i]:not([aria-label*="Agent" i])\`)
            .or(page.locator('flow-prompt-box button[aria-haspopup]').filter({ hasText: /\\bx[1-4]\\b|crop_|(?:16:9|9:16|1:1)/i })),`,
  ],
  [
    `locate: (page) => page
            .locator(\`button:not([aria-label="\${SETTINGS_TRIGGER_LABEL}"])\`)
            .filter({ hasText: /arrow_drop_down/ }),`,
    `locate: (page) => page
            .locator('button[aria-label="Select model family"], flow-prompt-box-settings button[aria-label*="model" i]')
            .or(
              page
                .locator(\`button:not([aria-label="\${SETTINGS_TRIGGER_LABEL}"]):not([aria-label*="Agent" i]):not([aria-label*="Aspect ratio" i]):not(.aspect-ratio-menu-trigger)\`)
                .filter({ hasText: /arrow_drop_down|keyboard_arrow_down|expand_more/ })
                .filter({ hasNotText: /^\\s*\\d+:\\d+\\s*(?:arrow_drop_down|keyboard_arrow_down|expand_more)?/i })
            ),`,
  ],
  [
    `locate: (page) => page.locator("[role=menuitem]"),`,
    `locate: (page) => page.locator("[role=menuitem], [role=menuitemradio]"),`,
  ],
  [
    `locate: (page) => page.locator('button[aria-label="Add ingredients to the prompt box"]'),`,
    `locate: (page) => page.locator('button[aria-label="Add ingredients to the prompt box"], flow-edit-image-prompt-box button.add-menu-trigger, flow-add-menu button, flow-prompt-box button[aria-label*="Add ingredients" i], flow-prompt-box button[aria-label*="Add assets" i]'),`,
  ],
  [
    `locate: (page) => page.locator('flow-prompt-box img[src*="flow-content.google/image/"], flow-prompt-box img[alt="Character ingredient image"]'),`,
    `locate: (page) => page.locator('flow-prompt-box img[src*="flow-content.google/image/"], flow-prompt-box img[src*="flow.google.com/asb/"], flow-prompt-box img[alt="Character ingredient image"], flow-edit-image-prompt-box img[src*="flow-content.google/image/"], flow-edit-image-prompt-box img[src*="flow.google.com/asb/"], flow-edit-image-prompt-box img[alt="Character ingredient image"], flow-edit-image-prompt-box img[data-media-id]'),`,
  ],
  [
    `locate: (page) => page.getByRole("button", { name: "Account details", exact: true }),`,
    `locate: (page) => page
            .getByRole("button", { name: "Account details", exact: true })
            .or(page.getByRole("button", { name: /^account(?:\\s+details)?$/i }))
            .or(page.locator('header button[aria-label*="Account" i]')),`,
  ],
  [
    `locate: (page) => page.locator('[aria-label="Credits display"]'),`,
    `locate: (page) => page.locator('[aria-label="Credits display"], [aria-label*="Credits display" i], [aria-label*="credits" i]').or(page.getByText(BALANCE_RE)),`,
  ],
]

const SETTINGS_READ_OPEN_SNIPPET = `export async function openSettings(page) {
    for (let attempt = 0; attempt < 3 && !(await popoverOpen(page)); attempt += 1) {
        await selectors.settingsTrigger
            .locate(page)
            .first()
            .click({ force: true })
            .catch(() => undefined);
        await page.waitForTimeout(700);
    }
    if (!(await popoverOpen(page))) {
        throw new FlowPilotError("settings_not_open", "flow.models.settingsNotOpen");
    }
}`

const SETTINGS_READ_OPEN_PATCHED = `export async function openSettings(page) {
    const trigger = selectors.settingsTrigger.locate(page).first();
    await trigger.waitFor({ state: "visible", timeout: 10_000 }).catch(() => undefined);
    for (let attempt = 0; attempt < 5 && !(await popoverOpen(page)); attempt += 1) {
        await trigger.click({ force: true, timeout: 3000 }).catch(() => undefined);
        await selectors.outputChips
            .locate(page)
            .first()
            .waitFor({ state: "visible", timeout: 700 + attempt * 250 })
            .catch(() => undefined);
    }
    if (!(await popoverOpen(page))) {
        throw new FlowPilotError("settings_not_open", "flow.models.settingsNotOpen");
    }
}`

const SETTINGS_READ_MODEL_MENU_SNIPPET = `export async function openModelMenu(page) {
    await clickRobust(selectors.modelDropdown.locate(page));
    await selectors.modelMenuItems
        .locate(page)
        .first()
        .waitFor({ state: "visible", timeout: 3000 })
        .catch(() => {
        throw new FlowPilotError("model_menu_not_open", "flow.models.menuNotOpen");
    });
}`

const SETTINGS_READ_MODEL_MENU_PATCHED = `export async function openModelMenu(page) {
    const dropdown = selectors.modelDropdown.locate(page).first();
    await dropdown.waitFor({ state: "visible", timeout: 6000 }).catch(() => undefined);
    for (let attempt = 0; attempt < 2; attempt += 1) {
        await clickRobust(selectors.modelDropdown.locate(page));
        const opened = await selectors.modelMenuItems
            .locate(page)
            .first()
            .waitFor({ state: "visible", timeout: 6000 })
            .then(() => true)
            .catch(() => false);
        if (opened) return;
        await page.waitForTimeout(400);
    }
    throw new FlowPilotError("model_menu_not_open", "flow.models.menuNotOpen");
}`

const SELFTEST_WAIT_VISIBLE_SNIPPET = `    const waitVisible = async (def) => {
        try {
            await def.locate(page).first().waitFor({ state: "visible", timeout: 5000 });
        }
        catch {
            throw new Error(\`Not found: \${def.describe}\`);
        }
        return def.describe;
    };`

const SELFTEST_WAIT_VISIBLE_PATCHED = `    await selectors.loadingIndicator
        .locate(page)
        .first()
        .waitFor({ state: "hidden", timeout: 6000 })
        .catch(() => undefined);
    const waitVisible = async (def) => {
        try {
            await def.locate(page).first().waitFor({ state: "visible", timeout: 10_000 });
        }
        catch {
            throw new Error(\`Not found: \${def.describe}\`);
        }
        return def.describe;
    };`

const SELFTEST_CREDIT_LINE_SNIPPET = `    await check(checks, "credit-line", async () => {
        const text = await selectors.creditLine.locate(page).first().textContent({ timeout: 3000 });
        const credits = parseCredits(text ?? "");
        if (credits === undefined)
            throw new Error(\`Unreadable credit line: \${text}\`);
        return \`\${credits} credits\`;
    });`

const SELFTEST_CREDIT_LINE_PATCHED = `    await check(checks, "credit-line", async () => {
        const text = await selectors.creditLine
            .locate(page)
            .first()
            .textContent({ timeout: 5000 })
            .catch(() => null);
        const credits = parseCredits(text ?? "");
        if (credits !== undefined)
            return \`\${credits} credits\`;
        const triggerText = ((await selectors.settingsTrigger.locate(page).first().textContent().catch(() => "")) ?? "").trim();
        const isVideoMode = /^video\\b|\\b\\d{3,4}p\\b|\\b\\d+s\\b/i.test(triggerText);
        if (!isVideoMode) {
            return "0 credits (image mode)";
        }
        throw new Error(\`Unreadable credit line: \${text}\`);
    });`

const SELFTEST_MODEL_MENU_SNIPPET = `    await check(checks, "model-menu", async () => {
        await openModelMenu(page);
        const models = await readModelMenu(page);
        if (models.length === 0)
            throw new Error(\`Not found: \${selectors.modelMenuItems.describe}\`);
        return models.map((m) => m.name).join(", ");
    });`

const SELFTEST_MODEL_MENU_PATCHED = `    await check(checks, "model-menu", async () => {
        await openModelMenu(page);
        const models = await readModelMenu(page);
        if (models.length === 0)
            throw new Error(\`Not found: \${selectors.modelMenuItems.describe}\`);
        if (models.every((m) => /^\\d+:\\d+\\b/.test(m.name)))
            throw new Error(\`Model menu opened aspect-ratio list instead of models: \${models.map((m) => m.name).join(", ")}\`);
        return models.map((m) => m.name).join(", ");
    });`

const SETTINGS_APPLY_RATIO_SNIPPET = `    if (request.ratio) {
        const ratios = Object.keys(RATIO_ICON);
        const offered = async () => {
            const found = [];
            for (const r of ratios)
                if (await usable(ratioChip(page, r)))
                    found.push(r);
            return found;
        };
        await pick(page, "ratio", request.ratio, ratioChip(page, request.ratio), offered);
    }`

const SETTINGS_APPLY_RATIO_PATCHED = `    if (request.ratio) {
        const ratios = Object.keys(RATIO_ICON);
        const chipTarget = ratioChip(page, request.ratio);
        if (await usable(chipTarget)) {
            const offered = async () => {
                const found = [];
                for (const r of ratios)
                    if (await usable(ratioChip(page, r)))
                        found.push(r);
                return found;
            };
            await pick(page, "ratio", request.ratio, chipTarget, offered);
        } else {
            const ratioTrigger = page
                .locator('flow-aspect-ratio-menu button, button.aspect-ratio-menu-trigger, flow-prompt-box-settings button[aria-label*="Aspect ratio" i]')
                .first();
            if (await usable(ratioTrigger)) {
                const escaped = request.ratio.replace(/[.*+?^\${}()|[\\]\\\\]/g, "\\\\$&");
                const currentAria = (await ratioTrigger.getAttribute("aria-label").catch(() => "")) ?? "";
                const currentText = (await ratioTrigger.textContent().catch(() => "")) ?? "";
                const alreadySelected = new RegExp(\`(?:^|\\\\D)\${escaped}(?:\\\\D|$)\`).test(\`\${currentAria} \${currentText}\`);
                if (!alreadySelected) {
                    await clickRobust(ratioTrigger);
                    const ratioItems = page.locator("[role=menuitemradio], [role=menuitem]");
                    await ratioItems.first().waitFor({ state: "visible", timeout: 5000 }).catch(() => undefined);
                    const targetOption = ratioItems.filter({ hasText: new RegExp(\`^\\\\s*\${escaped}\\\\b\`) }).first();
                    if (!(await usable(targetOption))) {
                        const texts = await ratioItems.allTextContents().catch(() => []);
                        const offeredMenu = [...new Set(texts.map((s) => /^\\s*(\\d+:\\d+)\\b/.exec(s.trim())?.[1] || s.trim()).filter(Boolean))];
                        await dismissOverlays(page).catch(() => undefined);
                        throw optionNotAvailable("ratio", request.ratio, offeredMenu);
                    }
                    await clickRobust(targetOption);
                    await page.waitForTimeout(400);
                    await openSettings(page);
                }
            } else {
                const offered = async () => {
                    const found = [];
                    for (const r of ratios)
                        if (await usable(ratioChip(page, r)))
                            found.push(r);
                    return found;
                };
                await pick(page, "ratio", request.ratio, chipTarget, offered);
            }
        }
    }`

const MODELS_READ_CREDITS_SNIPPET = `async function readCredits(page) {
    const text = await selectors.creditLine.locate(page).first().textContent({ timeout: 3000 });
    return parseCredits(text ?? "");
}`

const MODELS_READ_CREDITS_PATCHED = `async function readCredits(page) {
    const text = await selectors.creditLine.locate(page).first().textContent({ timeout: 1200 }).catch(() => "");
    return parseCredits(text ?? "");
}`

const MODELS_RATIOS_AVAILABLE_SNIPPET = `async function ratiosAvailable(page) {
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

const MODELS_RATIOS_AVAILABLE_PATCHED = `async function ratiosAvailable(page) {
    const found = [];
    for (const ratio of Object.keys(RATIO_ICON)) {
        const chip = ratioChip(page, ratio).first();
        if ((await chip.isVisible().catch(() => false)) &&
            (await chip.isEnabled().catch(() => false))) {
            found.push(ratio);
        }
    }
    if (found.length > 0) return found;
    const ratioTrigger = page
        .locator('flow-aspect-ratio-menu button, button.aspect-ratio-menu-trigger, flow-prompt-box-settings button[aria-label*="Aspect ratio" i]')
        .first();
    if ((await ratioTrigger.isVisible().catch(() => false)) &&
        (await ratioTrigger.isEnabled().catch(() => false))) {
        const cached = page.__atlasImageRatioMenuCache;
        if (cached && Date.now() - cached.at < 30_000 && Array.isArray(cached.ratios) && cached.ratios.length > 0) {
            return [...cached.ratios];
        }
        await clickRobust(ratioTrigger);
        const items = page.locator("[role=menuitemradio], [role=menuitem]");
        await items.first().waitFor({ state: "visible", timeout: 4000 }).catch(() => undefined);
        const texts = await items.allTextContents().catch(() => []);
        await page.keyboard.press("Escape").catch(() => undefined);
        await page.waitForTimeout(250);
        await openSettings(page).catch(() => undefined);
        const seen = new Set();
        for (const raw of texts) {
            const m = /^\\s*(\\d+:\\d+)\\b/.exec(raw.trim());
            if (m && m[1] in RATIO_ICON && !seen.has(m[1])) {
                seen.add(m[1]);
                found.push(m[1]);
            }
        }
        if (found.length > 0) {
            page.__atlasImageRatioMenuCache = { at: Date.now(), ratios: [...found] };
        }
    }
    return found;
}`

const REAL_DRIVER_LIST_MEDIA_SNIPPET = `    listMedia(project) {
        return this.asJob(async () => {
            const page = await this.session.page();
            const opened = await this.openExistingProject(page, project);
            return { project: opened, media: await listMedia(page) };
        });
    }`

const REAL_DRIVER_LIST_MEDIA_PATCHED = `    listMedia(project, limit, stopAfterTitle) {
        return this.asJob(async () => {
            const page = await this.session.page();
            const opened = await this.openExistingProject(page, project);
            const listed = await listMedia(page, limit, { detailed: true, stopAfterTitle });
            if (Array.isArray(listed)) {
                return { project: opened, media: listed, reachedEnd: false, gridState: null };
            }
            return {
                project: opened,
                media: Array.isArray(listed?.media) ? listed.media : [],
                reachedEnd: Boolean(listed?.reachedEnd),
                gridState: listed?.gridState ?? null,
            };
        });
    }`

const MEDIA_WALK_RAIL_SNIPPET = `export async function listMedia(page) {
    const first = page.locator(GRID_MEDIA_CSS).first();
    const any = await first.waitFor({ state: "visible", timeout: 20000 }).then(() => true, () => false);
    if (!any)
        return [];
    await clickRobust(first);
    try {
        return await walkRail(page);
    }
    finally {
        await leaveViewer(page);
    }
}
async function walkRail(page) {`

const MEDIA_WALK_RAIL_PATCHED = `async function readProjectGridState(page) {
    try {
        return await page.evaluate(() => {
            const containers = [...document.querySelectorAll("flow-grid-tile-container, flow-tile-container")];
            let inProgressCount = 0;
            let failedTileCount = 0;
            const failedMessages = [];
            const failRe = /generation\\s+failed|couldn.?t\\s+generate|something\\s+went\\s+wrong|violates|content\\s+policy|failed\\s+to\\s+generate/i;
            const progressRe = /\\b\\d{1,3}%\\b|\\bgenerating\\b|\\bin\\s+queue\\b|\\bqueued\\b|\\brendering\\b/i;
            for (const el of containers) {
                if (el.closest("flow-prompt-box, [role='dialog'], [role='menu']")) continue;
                const rect = el.getBoundingClientRect();
                if (rect.width < 20 || rect.height < 20) continue;
                const hasResultImg = el.querySelector("img[src^='http']") !== null;
                const hasProgress = el.querySelector("[role='progressbar'], mat-spinner, mat-progress-spinner, mat-progress-bar") !== null;
                const text = (el.innerText || "").trim();
                if (hasProgress || (!hasResultImg && progressRe.test(text))) {
                    inProgressCount += 1;
                } else if (!hasResultImg && failRe.test(text)) {
                    failedTileCount += 1;
                    if (failedMessages.length < 5) failedMessages.push(text.replace(/\\s+/g, " ").slice(0, 180));
                }
            }
            const videoTileCount = document.querySelectorAll("flow-video-tile").length;
            return {
                inProgressCount,
                failedTileCount,
                failedMessages,
                videoTileCount,
                checkedAt: new Date().toISOString(),
            };
        });
    } catch {
        return null;
    }
}
export async function listMedia(page, limit = 24, options = {}) {
    await page.waitForTimeout(1000).catch(() => undefined);
    const first = page.locator(GRID_MEDIA_CSS).first();
    const any = await first.waitFor({ state: "visible", timeout: 20000 }).then(() => true, () => false);
    const gridState = await readProjectGridState(page);
    if (!any) {
        return options?.detailed ? { media: [], reachedEnd: true, gridState } : [];
    }
    await clickRobust(first);
    try {
        const walked = await walkRail(page, limit, options);
        return options?.detailed ? { ...walked, gridState } : walked.media;
    }
    finally {
        await leaveViewer(page);
    }
}
async function walkRail(page, limit = 24, options = {}) {
    const maxItems = Number.isFinite(Number(limit)) && Number(limit) > 0 ? Math.min(120, Math.floor(Number(limit))) : 24;
    const stopAfterNorm = typeof options?.stopAfterTitle === "string" ? options.stopAfterTitle.trim().toLowerCase() : "";
    const stopAfterStem = stopAfterNorm.replace(/\\.[a-z0-9]{2,5}$/i, "");
    const deadlineMs = Date.now() + 75_000;
    let reachedEnd = false;
    let postAnchorRemaining = -1;`

const MEDIA_LOOP_BODY_SNIPPET = `        // The viewer swaps its controls, and the rail its thumbnails, a moment after the address changes.
        await page.waitForTimeout(1500);
        // Without either control the media still counts: a missing "Save frame" means an image.
        await control.waitFor({ state: "visible", timeout: 10000 }).catch(() => undefined);
        const id = EDIT_PATH_RE.exec(page.url())?.[1];
        if (!id || seen.has(id))
            break;
        seen.add(id);
        const current = await thumbs.evaluateAll((els) => els.findIndex((el) => el.getAttribute("aria-current") === "true"));
        media.push({
            id,
            type: (await video.isVisible()) ? "video" : "image",
            title: current >= 0 ? ((await thumbs.nth(current).getAttribute("aria-label")) ?? "") : "",
        });`

const MEDIA_LOOP_BODY_PATCHED = `        // Aguarda troca rápida do trilho/controles sem desperdiçar 10s em arquivos enviados (sem botão Crop/Save frame).
        await page.waitForTimeout(300);
        const id = EDIT_PATH_RE.exec(page.url())?.[1];
        if (!id || seen.has(id))
            break;
        seen.add(id);
        const current = await thumbs.evaluateAll((els) => els.findIndex((el) => el.getAttribute("aria-current") === "true"));
        const itemTitle = current >= 0 ? ((await thumbs.nth(current).getAttribute("aria-label")) ?? "") : "";
        const isUploadedFile = /\\.(?:jpe?g|png|webp|gif|bmp)$/i.test(itemTitle.trim());
        if (!isUploadedFile) {
            await control.waitFor({ state: "visible", timeout: 1500 }).catch(() => undefined);
        }
        const itemType = isUploadedFile ? "image" : ((await video.isVisible()) ? "video" : "image");
        const itemPrompt = isUploadedFile ? "" : await page.evaluate(() => {
            const candidates = [...document.querySelectorAll("[data-testid*='prompt' i], [class*='prompt' i], figcaption")];
            let best = "";
            for (const el of candidates) {
                if (el.closest("flow-navigation-rail-thumbnail, flow-prompt-box, button, [role='menu'], header, nav, textarea, [contenteditable='true']")) continue;
                const rect = el.getBoundingClientRect();
                if (rect.width < 60 || rect.height < 14) continue;
                const txt = (el.textContent || "").replace(/\\s+/g, " ").trim();
                if (/what do you want to change|nano banana|arrow_forward|crop_original/i.test(txt)) continue;
                if (txt.length >= 24 && txt.length <= 1200 && txt.length > best.length) {
                    best = txt;
                }
            }
            return best.slice(0, 500);
        }).catch(() => "");
        media.push({
            id,
            type: itemType,
            title: itemTitle,
            ...(itemPrompt ? { prompt: itemPrompt } : {}),
        });
        if (stopAfterNorm && postAnchorRemaining < 0) {
            const lowTitle = itemTitle.trim().toLowerCase();
            if (lowTitle === stopAfterNorm || lowTitle.startsWith(stopAfterNorm) || (stopAfterStem.length >= 8 && lowTitle.startsWith(stopAfterStem))) {
                postAnchorRemaining = 2;
            }
        } else if (postAnchorRemaining > 0) {
            postAnchorRemaining -= 1;
        }
        if (Date.now() >= deadlineMs) {
            break;
        }`

const MEDIA_RAIL_LOOP_BREAK_SNIPPET = `        // The rail holds only the thumbnails around the current one: the next media is always the next thumbnail.
        if (current < 0 || current + 1 >= (await thumbs.count()))
            break;
        const before = page.url();
        await thumbs.nth(current + 1).click();
        await page.waitForURL((url) => url.href !== before, { timeout: 10000 });
    }
    return media;`

const MEDIA_RAIL_LOOP_BREAK_PATCHED = `        if (postAnchorRemaining === 0) {
            reachedEnd = true;
            break;
        }
        // The rail holds only the thumbnails around the current one: the next media is always the next thumbnail.
        if (current < 0 || current + 1 >= (await thumbs.count())) {
            reachedEnd = true;
            break;
        }
        if (media.length >= maxItems)
            break;
        const before = page.url();
        await thumbs.nth(current + 1).click();
        await page.waitForURL((url) => url.href !== before, { timeout: 10000 });
    }
    return { media, reachedEnd };`

const HTTP_MEDIA_DOWNLOAD_ROUTE_SNIPPET = `        if (is("POST", 2, "media") && b === "download") {
            const body = MediaDownloadRequest.omit({ type: true }).parse(await readJson(req));
            const outDir = body.outDir ?? loadConfig(deps.configDir).outputDir;
            return send(res, 201, queue.enqueue({ ...body, type: "download", outDir }));
        }`

const HTTP_MEDIA_DOWNLOAD_AND_EDIT_ROUTE_PATCHED = `        if (is("POST", 2, "media") && b === "download") {
            const body = MediaDownloadRequest.omit({ type: true }).parse(await readJson(req));
            const outDir = body.outDir ?? loadConfig(deps.configDir).outputDir;
            return send(res, 201, queue.enqueue({ ...body, type: "download", outDir }));
        }
        if (is("POST", 2, "media") && b === "prepare-references") {
            const raw = await readJson(req);
            if (raw?.acceptUploadRights !== true ||
                typeof raw?.project !== "string" || !/^[A-Za-z0-9-]{1,128}$/.test(raw.project) ||
                !Array.isArray(raw?.ingredients) || raw.ingredients.length < 1 || raw.ingredients.length > 4 ||
                !raw.ingredients.every(x => typeof x === "string" && x.length > 0)) {
                throw badRequest("Valid bound project and 1–4 consented reference files required");
            }
            if (typeof driver.__atlasPrepareReferences !== "function") {
                return send(res, 200, { prepared: false, reason: "unsupported" });
            }
            // No queued generation may be delayed by optional reference preparation.
            const jobs = store.list();
            if (!Array.isArray(jobs) || jobs.some(job => !["done", "completed", "failed", "cancelled"].includes(job?.status))) {
                return send(res, 200, { prepared: false, reason: "busy" });
            }
            return send(res, 200, await driver.__atlasPrepareReferences(raw.project, raw.ingredients));
        }
        if (is("POST", 2, "media") && b === "edit") {
            const raw = (await readJson(req));
            const mediaId = typeof raw?.mediaId === "string" ? raw.mediaId.trim() : "";
            const prompt = typeof raw?.prompt === "string" ? raw.prompt.trim() : "";
            const project = typeof raw?.project === "string" ? raw.project.trim() : "";
            if (!mediaId || !prompt || !project) {
                throw badRequest("mediaId, project and prompt are required for POST /media/edit");
            }
            const cfg = loadConfig(deps.configDir);
            const ingredients = Array.isArray(raw?.ingredients)
                ? raw.ingredients.filter((x) => typeof x === "string" && x.trim().length > 0)
                : undefined;
            const maxCredits = raw?.maxCredits !== undefined ? Number(raw.maxCredits) : 0;
            const safeMaxCredits = Number.isFinite(maxCredits) ? Math.max(0, maxCredits) : 0;
            const body = JobRequest.parse({
                type: "image",
                prompt,
                project,
                outputs: 1,
                upscale: raw?.upscale === "2k" || raw?.upscale === "4k" ? raw.upscale : "original",
                model: typeof raw?.model === "string" && raw.model.trim() ? raw.model.trim() : (cfg.defaultImageModel ?? "Nano Banana 2.1"),
                maxCredits: safeMaxCredits,
                ...(ingredients && ingredients.length > 0 ? { ingredients } : {}),
                outDir: typeof raw?.outDir === "string" && raw.outDir.trim() ? raw.outDir.trim() : cfg.outputDir,
            });
            const editMeta = {
                mediaId,
                project,
                maxCredits: safeMaxCredits,
            };
            if (!globalThis.__atlasEditJobMeta) globalThis.__atlasEditJobMeta = new Map();
            const created = queue.enqueue({ ...body });
            globalThis.__atlasEditJobMeta.set(created.id, editMeta);
            try {
                store.update(created.id, { note: "atlas-edit:" + JSON.stringify(editMeta) });
            } catch { /* ignore note persist error */ }
            return send(res, 201, created);
        }`

const HTTP_MEDIA_ROUTE_SNIPPET = `        if (is("GET", 1, "media")) {
            // The list drives the Flow page, so it waits for a running job and says so.
            const project = url.searchParams.get("project") ?? undefined;
            const { value, queued } = await queue.exclusive(() => driver.listMedia(project));
            return send(res, 200, { ...value, queued });
        }`

const HTTP_MEDIA_ROUTE_PATCHED = `        if (is("GET", 1, "media")) {
            // The list drives the Flow page, so it waits for a running job and says so.
            const project = url.searchParams.get("project") ?? undefined;
            const rawLimit = Number(url.searchParams.get("limit"));
            const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.floor(rawLimit) : undefined;
            const stopAfterTitle = url.searchParams.get("stopAfterTitle")?.trim() || undefined;
            const { value, queued } = await queue.exclusive(() => driver.listMedia(project, limit, stopAfterTitle));
            return send(res, 200, { ...value, queued });
        }`

const AGENT_TOGGLE_LOCATE_SNIPPET = `        locate: (page) => page.locator("flow-prompt-box").getByRole("button", { name: "Agent", exact: true }),`

const AGENT_TOGGLE_LOCATE_PATCHED = `        locate: (page) => page
            .locator("flow-agent-mode-switch")
            .getByRole("button")
            .or(page.locator("flow-prompt-box").getByRole("button", { name: /^(?:flow\\s+)?agent$/i })),`

const ENSURE_CLASSIC_SNIPPET = `    const toggle = selectors.agentToggle.locate(page).first();
    const pressed = () => toggle.getAttribute("aria-pressed", { timeout: 1000 }).catch(() => null);
    if ((await pressed()) !== "true")
        return;`

const ENSURE_CLASSIC_PATCHED = `    const toggle = selectors.agentToggle.locate(page).first();
    const pressed = () => toggle.getAttribute("aria-pressed", { timeout: 1000 }).catch(() => null);
    if ((await pressed()) !== "true") {
        // Fail-closed (selector-v6): composer de agente visível e interruptor ilegível => nunca seguir em silêncio.
        const agentComposerVisible = await page
            .locator("flow-creative-agent-prompt-box")
            .first()
            .isVisible()
            .catch(() => false);
        if (agentComposerVisible && (await pressed()) === null) {
            throw new FlowPilotError("agent_mode_on", "flow.gen.agentModeOn");
        }
        return;
    }`

const ENSURE_CLASSIC_V7_PATCHED = `    await dismissOverlays(page).catch(() => undefined);
    const toggle = selectors.agentToggle.locate(page).first();
    const pressed = () => toggle.getAttribute("aria-pressed", { timeout: 1000 }).catch(() => null);
    if ((await pressed()) !== "true") {
        const isAgentComposerVisible = () => page
            .locator("flow-creative-agent-prompt-box")
            .first()
            .isVisible()
            .catch(() => false);
        // selector-v7: no novo Flow Agent (dez/2026), o switch clássico sai do composer e vira
        // "Use the new Flow Agent" dentro de Settings -> General. Desliga automaticamente no perfil do FlowPilot.
        if ((await isAgentComposerVisible()) && (await pressed()) === null) {
            const settingsBtn = page.locator('button[aria-label="Settings"]').first();
            if (await settingsBtn.isVisible().catch(() => false)) {
                await clickRobust(settingsBtn).catch(() => undefined);
                const labelLoc = page.getByText(/use\\s+the\\s+new\\s+flow\\s+agent/i).first();
                const dialogVisible = await labelLoc
                    .waitFor({ state: "visible", timeout: 4000 })
                    .then(() => true, () => false);
                if (dialogVisible) {
                    const toggled = await page.evaluate(() => {
                        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
                        let node;
                        let targetEl = null;
                        while ((node = walker.nextNode())) {
                            if (/use\\s+the\\s+new\\s+flow\\s+agent/i.test(node.textContent || "")) {
                                targetEl = node.parentElement;
                                break;
                            }
                        }
                        if (!targetEl) return { found: false, clicked: false };
                        let container = targetEl;
                        for (let depth = 0; depth < 6 && container; depth += 1) {
                            const sw = container.querySelector('button[role="switch"], [role="switch"], input[type="checkbox"]');
                            if (sw) {
                                const checked =
                                    sw.getAttribute("aria-checked") === "true" ||
                                    sw.checked === true ||
                                    /mdc-switch--selected|mdc-switch--checked/i.test(String(sw.className || ""));
                                if (checked) {
                                    sw.click();
                                    return { found: true, clicked: true };
                                }
                                return { found: true, clicked: false };
                            }
                            container = container.parentElement;
                        }
                        return { found: false, clicked: false };
                    }).catch(() => ({ found: false, clicked: false }));
                    if (toggled?.clicked) {
                        await page.waitForTimeout(1200);
                    }
                    const closeBtn = page.locator('[role="dialog"] button[aria-label="Close"], mat-dialog-container button[aria-label="Close"], .cdk-overlay-pane button').filter({ hasText: /^close$/i }).first();
                    if (await closeBtn.isVisible().catch(() => false)) {
                        await closeBtn.click({ timeout: 2000 }).catch(() => page.keyboard.press("Escape").catch(() => undefined));
                    } else {
                        await page.keyboard.press("Escape").catch(() => undefined);
                    }
                    await page.waitForTimeout(500);
                    await selectors.settingsTrigger
                        .locate(page)
                        .first()
                        .or(page.locator("flow-prompt-box").first())
                        .first()
                        .waitFor({ state: "visible", timeout: 10000 })
                        .catch(() => undefined);
                } else {
                    await page.keyboard.press("Escape").catch(() => undefined);
                }
            }
        }
        // Fail-closed: se o composer de agente continuar visível e o switch clássico continuar ilegível, nunca seguir.
        if ((await isAgentComposerVisible()) && (await pressed()) === null) {
            throw new FlowPilotError("agent_mode_on", "flow.gen.agentModeOn");
        }
        if ((await pressed()) !== "true") {
            return;
        }
    }`

const NAVIGATION_OPEN_HOME_SNIPPET = `export async function openHome(page) {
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
}`

const NAVIGATION_OPEN_HOME_PATCHED = `async function __atlasEnsureHomeProjectsTab(page) {
    const alreadyVisible = async () => {
        if (await selectors.newProjectButton.locate(page).first().isVisible().catch(() => false)) return true;
        if (await selectors.projectLinks.locate(page).first().isVisible().catch(() => false)) return true;
        if (await page.locator("flow-projects-grid").first().isVisible().catch(() => false)) return true;
        return false;
    };
    if (await alreadyVisible()) return true;
    const projectsTab = page
        .locator("flow-home-page button, main button, button")
        .filter({ hasText: /\\bprojects\\b/i })
        .first();
    if (!(await projectsTab.isVisible().catch(() => false))) return false;
    await projectsTab.scrollIntoViewIfNeeded().catch(() => undefined);
    await clickRobust(projectsTab).catch(() => undefined);
    await selectors.newProjectButton
        .locate(page)
        .or(selectors.projectLinks.locate(page))
        .or(page.locator("flow-projects-grid"))
        .first()
        .waitFor({ state: "visible", timeout: 10000 })
        .catch(() => undefined);
    return alreadyVisible();
}
export async function openHome(page) {
    await page.goto(HOME_URL, { waitUntil: "domcontentloaded" });
    const projectsTab = page
        .locator("flow-home-page button, main button, button")
        .filter({ hasText: /\\bprojects\\b/i });
    // Either the signed-in home (classic or new Quick Flows/Projects tabs), a project, or a sign-in wall.
    await selectors.newProjectButton
        .locate(page)
        .or(projectsTab)
        .or(selectors.promptBox.locate(page))
        .or(selectors.signInButton.locate(page))
        .first()
        .waitFor({ state: "visible", timeout: 20000 })
        .catch(() => undefined);
    await __atlasEnsureHomeProjectsTab(page).catch(() => false);
}
/** Signed in when the home shows "New project", the "Projects" tab/grid, or a project shows the prompt box. */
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
    if (await page.locator("flow-projects-grid").first().isVisible().catch(() => false))
        return true;
    if (await page.locator("flow-home-page button").filter({ hasText: /\\bprojects\\b/i }).first().isVisible().catch(() => false))
        return true;
    return false;
}`

const SETTINGS_APPLY_PICK_SNIPPET = `async function pick(page, field, wanted, target, offered) {
    const fail = async () => {
        const list = await (typeof offered === "function" ? offered() : visibleTexts(offered)).catch(() => []);
        await dismissOverlays(page).catch(() => undefined);
        return optionNotAvailable(field, wanted, list);
    };
    if (!(await usable(target)))
        throw await fail();
    try {
        await clickRobust(target);
    }
    catch {
        throw await fail();
    }
    await page.waitForTimeout(400);
}`

const SETTINGS_APPLY_PICK_PATCHED = `async function pick(page, field, wanted, target, offered) {
    const fail = async () => {
        const list = await (typeof offered === "function" ? offered() : visibleTexts(offered)).catch(() => []);
        await dismissOverlays(page).catch(() => undefined);
        return optionNotAvailable(field, wanted, list);
    };
    if (!(await usable(target)))
        throw await fail();
    const firstTarget = target.first();
    if (await isChecked(firstTarget))
        return;
    try {
        await clickRobust(target);
    }
    catch {
        throw await fail();
    }
    const checkDeadline = Date.now() + 450;
    while (Date.now() < checkDeadline) {
        if (await isChecked(firstTarget))
            return;
        await page.waitForTimeout(60);
    }
}`

const SETTINGS_APPLY_BEFORE_SNAPSHOT_SNIPPET = `    await openSettings(page);
    await pick(page, "mode", request.type, modeButton(page, request.type), selectors.modeButtons.locate(page));`

const SETTINGS_APPLY_BEFORE_SNAPSHOT_PATCHED = `    await openSettings(page);
    const __atlasTriggerBefore = await readSettingsTrigger(page).catch(() => null);
    const __atlasModelBefore = await readModelName(page).catch(() => "");
    await pick(page, "mode", request.type, modeButton(page, request.type), selectors.modeButtons.locate(page));`

const SETTINGS_APPLY_CREDIT_LINE_SNIPPET = `    const text = await selectors.creditLine
        .locate(page)
        .first()
        .textContent({ timeout: 3000 })
        .catch(() => null);
    const cost = parseCredits(text ?? "");`

const SETTINGS_APPLY_CREDIT_LINE_PATCHED = `    if (!globalThis.__atlasConfirmedFreeImageModels) globalThis.__atlasConfirmedFreeImageModels = new Set();
    const __atlasNormModel = String(model || "").trim().toLowerCase();
    const __atlasModeBefore = __atlasTriggerBefore?.mode;
    const __atlasOutputsBefore = __atlasTriggerBefore?.outputs;
    const __atlasSettingsChanged =
        !__atlasModelBefore ||
        !sameModel(__atlasModelBefore, model || "") ||
        Boolean(__atlasModeBefore && __atlasModeBefore !== request.type) ||
        Boolean(__atlasOutputsBefore && __atlasOutputsBefore !== request.outputs);
    const __atlasFreeKey = __atlasNormModel ? (__atlasNormModel + "|x" + String(request.outputs ?? 1)) : "";
    const __atlasAlreadyConfirmedFree = Boolean(__atlasFreeKey) && globalThis.__atlasConfirmedFreeImageModels.has(__atlasFreeKey);
    // Invariante 4: primeira leitura, troca de modelo/modo/saídas ou maxCredits===0 usam janela completa (2500ms)
    // para jamais deixar passar cobrança silenciosa; 800ms aplica-se apenas a modelos já confirmados gratuitos e inalterados.
    const __atlasForceStrictCreditCheck =
        request.type === "video" ||
        __atlasSettingsChanged ||
        !__atlasAlreadyConfirmedFree ||
        request.maxCredits === 0 ||
        options?.strictCreditCheck === true;
    const creditTimeoutMs = request.type === "video"
        ? 3000
        : (__atlasForceStrictCreditCheck ? 2500 : 800);
    const text = await selectors.creditLine
        .locate(page)
        .first()
        .textContent({ timeout: creditTimeoutMs })
        .catch(() => null);
    const cost = parseCredits(text ?? "");
    if (request.type === "image" && __atlasFreeKey) {
        if (typeof cost === "number" && cost > 0) {
            globalThis.__atlasConfirmedFreeImageModels.delete(__atlasFreeKey);
        } else if (__atlasForceStrictCreditCheck && (cost === undefined || cost === 0)) {
            globalThis.__atlasConfirmedFreeImageModels.add(__atlasFreeKey);
        }
    }`

const SUBMIT_GENERATION_SNIPPET = `export async function submitGeneration(page) {
    const button = selectors.submitButton.locate(page);
    const deadline = Date.now() + READY_TIMEOUT_MS;
    while (!(await button
        .first()
        .isEnabled()
        .catch(() => false))) {
        if (Date.now() > deadline) {
            throw new FlowPilotError("submit_not_ready", "flow.gen.submitNotReady");
        }
        await page.waitForTimeout(500);
    }
    await clickRobust(button);
}`

const SUBMIT_GENERATION_PATCHED = `export async function submitGeneration(page) {
    // Invariante 1: re-confirma que esta aba detém o foco imediatamente antes de submeter.
    await globalThis.__atlasFlowPilotFocusGuard?.ensureOwner?.(page);
    const button = selectors.submitButton.locate(page);
    const firstBtn = button.first();
    const deadline = Date.now() + READY_TIMEOUT_MS;
    while (!((await firstBtn.isVisible().catch(() => false)) && (await firstBtn.isEnabled().catch(() => false)))) {
        if (Date.now() > deadline) {
            const pBox = selectors.promptBox.locate(page).first();
            const promptLen = ((await pBox.textContent().catch(() => "")) ?? "").trim().length;
            const btnVisible = await firstBtn.isVisible().catch(() => false);
            const btnEnabled = await firstBtn.isEnabled().catch(() => false);
            globalThis.__atlasFlowPilotStage?.noteSubmitDiag?.({
                stage: "submit_not_ready",
                promptLen,
                btnVisible,
                btnEnabled,
                recordedAt: new Date().toISOString(),
            });
            throw new FlowPilotError("submit_not_ready", "flow.gen.submitNotReady");
        }
        await page.waitForTimeout(120);
    }
    await firstBtn.scrollIntoViewIfNeeded?.({ timeout: 1200 }).catch(() => undefined);
    const promptBox = selectors.promptBox.locate(page).first();
    const promptLenBefore = ((await promptBox.textContent().catch(() => "")) ?? "").trim().length;
    const isSubmittedEvidence = async () => {
        const disabledNow = !(await firstBtn.isEnabled().catch(() => true));
        if (disabledNow) return true;
        if (promptLenBefore > 0) {
            const promptLenNow = ((await promptBox.textContent().catch(() => "")) ?? "").trim().length;
            if (promptLenNow === 0 || promptLenNow < promptLenBefore) return true;
        }
        const spinnerVisible = await page
            .locator("[role='progressbar'], mat-spinner, mat-progress-spinner")
            .first()
            .isVisible()
            .catch(() => false);
        return Boolean(spinnerVisible);
    };
    const verifyStillNotSubmitted = async () => {
        if (promptLenBefore <= 0) return false;
        const vis = await firstBtn.isVisible().catch(() => false);
        const en = await firstBtn.isEnabled().catch(() => false);
        if (!vis || !en) return false;
        const promptLenNow = ((await promptBox.textContent().catch(() => "")) ?? "").trim().length;
        if (promptLenNow < promptLenBefore) return false;
        const spinnerVisible = await page
            .locator("[role='progressbar'], mat-spinner, mat-progress-spinner")
            .first()
            .isVisible()
            .catch(() => false);
        return !spinnerVisible;
    };
    let clickErr = null;
    let usedForceFallback = false;
    try {
        // Invariante 3: botão final exige clique real confiável; nunca el.click() sintético nem 2º clique após timeout ambíguo.
        // Quando o clique primário falha comprovadamente pré-clique (sobreposição/viewport), dispensa overlays,
        // rola o botão para a viewport e tenta um clique real limpo ANTES de recorrer a { force: true }.
        await clickRobust(button, {
            allowDomFallback: false,
            isSubmitAction: true,
            readyTimeoutMs: 3000,
            primaryTimeoutMs: 4000,
            forceTimeoutMs: 2500,
            canSafeRetrySubmit: async () => !(await isSubmittedEvidence()),
            beforeSafeRetrySubmit: async () => {
                let stateChanged = false;
                const hasKnownOverlay = await (async () => {
                    if (await selectors.radixLayer.locate(page).first().isVisible().catch(() => false)) return true;
                    if (await selectors.cdkBackdrop.locate(page).last().isVisible().catch(() => false)) return true;
                    if (await page.locator("div.add-menu-popover-container, flow-agent-centric-walkthrough, .walkthrough-click-shield").first().isVisible().catch(() => false)) return true;
                    return false;
                })();
                if (hasKnownOverlay) {
                    await dismissOverlays(page).catch(() => undefined);
                    stateChanged = true;
                }
                if (typeof firstBtn.scrollIntoViewIfNeeded === "function") {
                    const wasOut = await firstBtn.evaluate?.((el) => {
                        if (!el || typeof el.getBoundingClientRect !== "function" || typeof window === "undefined") return false;
                        const r = el.getBoundingClientRect();
                        return r.bottom <= 0 || r.top >= (window.innerHeight || 1080) || r.right <= 0 || r.left >= (window.innerWidth || 1920);
                    })?.catch?.(() => false);
                    if (wasOut) {
                        await firstBtn.scrollIntoViewIfNeeded({ timeout: 1500 }).catch(() => undefined);
                        stateChanged = true;
                    }
                }
                if (stateChanged) {
                    await page.waitForTimeout?.(120);
                }
                return stateChanged;
            },
            onForceFallbackUsed: () => {
                usedForceFallback = true;
            },
        });
    } catch (err) {
        clickErr = err;
    }
    // Confirmação objetiva breve (sem jamais re-clicar para evitar geração duplicada).
    let confirmed = false;
    const confirmDeadline = Date.now() + (usedForceFallback ? 900 : 600);
    while (Date.now() < confirmDeadline) {
        if (await isSubmittedEvidence()) {
            confirmed = true;
            break;
        }
        await page.waitForTimeout(100);
    }
    globalThis.__atlasFlowPilotStage?.noteSubmitConfirmed?.(confirmed);
    globalThis.__atlasFlowPilotStage?.noteSubmitClickOutcome?.({
        confirmed,
        usedForceFallback,
        hadClickError: Boolean(clickErr),
        promptLenBefore,
        verifyStillNotSubmitted,
    });
    if (clickErr && !confirmed) {
        const cause = clickErr instanceof Error ? clickErr.message : String(clickErr);
        throw new FlowPilotError(
            "post_submit_uncertain",
            "post_submit_uncertain: submit click outcome uncertain ({cause}); reconciliation required before any resend",
            { cause }
        );
    }
}`

const REFERENCES_ANSWER_RIGHTS_SNIPPET = `async function answerRights(page, file, opts) {
    const rights = selectors.rightsDialog.locate(page).first();
    const shown = await rights
        .waitFor({ state: "visible", timeout: 10_000 })
        .then(() => true)
        .catch(() => false);
    if (!shown)
        return;
    if (!opts.acceptUploadRights) {
        await clickRobust(selectors.rightsCancel.locate(page)).catch(() => undefined);
        throw new FlowPilotError("upload_rights_not_accepted", "flow.refs.rightsNotAccepted", {
            path: file,
        });
    }
    await clickRobust(selectors.rightsAgree.locate(page));
    await rights.waitFor({ state: "hidden", timeout: 10_000 }).catch(() => undefined);
    opts.log?.info(\`accepted Flow upload rights dialog for \${file}\`);
}`

const REFERENCES_ANSWER_RIGHTS_PATCHED = `function __atlasProjectKeyForPage(page) {
    const m = /\\/project\\/([0-9a-f-]+)/i.exec(String(page?.url?.() ?? ""));
    return m ? m[1] : "__default__";
}
function __atlasKnownRefsForPage(page) {
    if (!globalThis.__atlasKnownProjectRefs) globalThis.__atlasKnownProjectRefs = new Map();
    const key = __atlasProjectKeyForPage(page);
    let set = globalThis.__atlasKnownProjectRefs.get(key);
    if (!set) {
        set = new Set();
        globalThis.__atlasKnownProjectRefs.set(key, set);
    }
    return set;
}
function __atlasKnownRefHashesForPage(page) {
    if (!globalThis.__atlasKnownProjectRefHashes) globalThis.__atlasKnownProjectRefHashes = new Map();
    const key = __atlasProjectKeyForPage(page);
    let map = globalThis.__atlasKnownProjectRefHashes.get(key);
    if (!map) {
        map = new Map();
        globalThis.__atlasKnownProjectRefHashes.set(key, map);
    }
    return map;
}
function __atlasComputeFileSha12(filePath) {
    try {
        const st = fs.statSync(filePath);
        if (!st.isFile()) return null;
        if (!globalThis.__atlasRefFileShaCache) globalThis.__atlasRefFileShaCache = new Map();
        const cacheKey = filePath + "|" + st.size + "|" + st.mtimeMs;
        const cached = globalThis.__atlasRefFileShaCache.get(cacheKey);
        if (cached) return cached;
        const sha12 = __atlasCrypto.createHash("sha256").update(fs.readFileSync(filePath)).digest("hex").slice(0, 12);
        if (globalThis.__atlasRefFileShaCache.size > 512) globalThis.__atlasRefFileShaCache.clear();
        globalThis.__atlasRefFileShaCache.set(cacheKey, sha12);
        return sha12;
    } catch {
        return null;
    }
}
/**
 * Invariante 5: distingue versões diferentes de arquivos com o mesmo basename no mesmo projeto Flow.
 * Mantém o basename original na primeira versão (preservando 100% de reuso dos assets já enviados ao Flow)
 * e cria alias lossless versionado (<base>__h<sha12><ext>) caso chegue um arquivo de mesmo nome com bytes diferentes.
 */
function __atlasResolveVersionedRefFile(page, file) {
    const parsed = path.parse(file);
    const base = parsed.name;
    const sha12 = __atlasComputeFileSha12(file);
    if (!sha12) {
        return { effectiveFile: file, effectiveBase: base, contentHash: null, versionDiverged: false };
    }
    const projectHashes = __atlasKnownRefHashesForPage(page);
    const previousHash = projectHashes.get(base);
    if (!previousHash || previousHash === sha12) {
        projectHashes.set(base, sha12);
        return { effectiveFile: file, effectiveBase: base, contentHash: sha12, versionDiverged: false };
    }
    const versionedBase = base + "__h" + sha12;
    const ext = parsed.ext || ".png";
    const stageDir = path.join(__atlasOs.tmpdir(), "atlas-flowpilot-ref-ver");
    const stagedPath = path.join(stageDir, versionedBase + ext);
    try {
        fs.mkdirSync(stageDir, { recursive: true });
        let needsCopy = true;
        try {
            const st = fs.statSync(stagedPath);
            if (st.isFile() && st.size > 0 && __atlasComputeFileSha12(stagedPath) === sha12) {
                needsCopy = false;
            }
        } catch {
            needsCopy = true;
        }
        if (needsCopy) {
            try {
                fs.rmSync(stagedPath, { force: true });
                fs.linkSync(file, stagedPath);
            } catch {
                fs.copyFileSync(file, stagedPath);
            }
        }
        projectHashes.set(versionedBase, sha12);
        return { effectiveFile: stagedPath, effectiveBase: versionedBase, contentHash: sha12, versionDiverged: true };
    } catch {
        return { effectiveFile: file, effectiveBase: base, contentHash: sha12, versionDiverged: false };
    }
}
async function answerRights(page, file, opts, assetHint = null, beforeAttachedHint = null) {
    const rights = selectors.rightsDialog.locate(page).first();
    const alreadyDismissed = globalThis.__atlasRightsDialogCheckedOnce === true;
    const maxWaitMs = alreadyDismissed ? 1200 : 10_000;
    const deadline = Date.now() + maxWaitMs;
    let shown = false;
    while (Date.now() < deadline) {
        if (await rights.isVisible().catch(() => false)) {
            shown = true;
            break;
        }
        if (assetHint && (await assetHint.isVisible().catch(() => false))) {
            globalThis.__atlasRightsDialogCheckedOnce = true;
            return;
        }
        if (typeof beforeAttachedHint === "number" && (await countAttached(page).catch(() => 0)) > beforeAttachedHint) {
            globalThis.__atlasRightsDialogCheckedOnce = true;
            return;
        }
        await page.waitForTimeout(120);
    }
    if (!shown) {
        globalThis.__atlasRightsDialogCheckedOnce = true;
        return;
    }
    if (!opts.acceptUploadRights) {
        await clickRobust(selectors.rightsCancel.locate(page)).catch(() => undefined);
        throw new FlowPilotError("upload_rights_not_accepted", "flow.refs.rightsNotAccepted", {
            path: file,
        });
    }
    await clickRobust(selectors.rightsAgree.locate(page));
    await rights.waitFor({ state: "hidden", timeout: 10_000 }).catch(() => undefined);
    globalThis.__atlasRightsDialogCheckedOnce = true;
    opts.log?.info(\`accepted Flow upload rights dialog for \${file}\`);
}
function __atlasCanonicalAssetKey(rawSrc, fallbackMediaId = "") {
    const cleanMediaId = String(fallbackMediaId || "").trim();
    if (cleanMediaId) return "media:" + cleanMediaId.toLowerCase();
    const src = String(rawSrc || "").trim();
    if (!src) return null;
    const asbMatch = /\\/asb\\/([^=?#/]+)/i.exec(src);
    if (asbMatch && asbMatch[1]) return "asb:" + asbMatch[1];
    const flowImgMatch = /flow-content\\.google\\/image\\/([0-9a-f-]+)/i.exec(src);
    if (flowImgMatch && flowImgMatch[1]) return "flow-image:" + flowImgMatch[1].toLowerCase();
    const gucMatch = /googleusercontent\\.com\\/([^?#]+)/i.exec(src);
    if (gucMatch && gucMatch[1]) return "guc:" + gucMatch[1].replace(/=[a-z0-9_-]+$/i, "");
    const stripped = src.split(/[?#]/)[0].replace(/=[sw]\\d+[^/]*$/i, "");
    return stripped ? "url:" + stripped : null;
}
async function __atlasReadAttachedRefSnapshot(page) {
    const loc = selectors.attachedReferences.locate(page);
    const count = await loc.count().catch(() => 0);
    let items = null;
    if (typeof loc.evaluateAll === "function") {
        items = await loc.evaluateAll((els) =>
            els.map((el) => ({
                src: String(el.getAttribute?.("src") || el.src || ""),
                alt: String(el.getAttribute?.("alt") || ""),
                mediaId: String(el.getAttribute?.("data-media-id") || ""),
            })),
        ).catch(() => null);
    }
    const keys = [];
    const keyCounts = new Map();
    if (Array.isArray(items)) {
        for (const item of items) {
            const key = __atlasCanonicalAssetKey(item?.src, item?.mediaId);
            if (key) {
                keys.push(key);
                keyCounts.set(key, (keyCounts.get(key) || 0) + 1);
            }
        }
    }
    const hasIdentityTelemetry = Array.isArray(items) && (items.length === 0 || keys.length > 0);
    return {
        count: Math.max(count, Array.isArray(items) ? items.length : 0),
        keys,
        keyCounts,
        hasIdentityTelemetry,
    };
}
function __atlasDiffAddedKeys(beforeSnap, afterSnap) {
    const added = [];
    for (const [k, afterN] of afterSnap.keyCounts.entries()) {
        const beforeN = beforeSnap.keyCounts.get(k) || 0;
        for (let i = beforeN; i < afterN; i += 1) {
            added.push(k);
        }
    }
    return added;
}
async function __atlasReadOptionAssetMeta(optionLocator) {
    if (!optionLocator || typeof optionLocator.evaluate !== "function") {
        return { isMockFallback: true, connected: true, disabled: false, hasProgress: false, imgComplete: true, canonicalKey: null, rect: null, label: "" };
    }
    const raw = await optionLocator.evaluate((el) => {
        if (!el) return null;
        const img = el.querySelector?.("img");
        const spinner = el.querySelector?.('[role="progressbar"], mat-progress-spinner, mat-spinner, [class*="spinner" i], [class*="loading" i]');
        const spinnerRect = spinner ? spinner.getBoundingClientRect?.() : null;
        const hasProgress = Boolean(spinner && (!spinnerRect || (spinnerRect.width > 0 && spinnerRect.height > 0)));
        const r = el.getBoundingClientRect?.();
        return {
            connected: el.isConnected !== false,
            disabled: Boolean(el.disabled || el.getAttribute?.("aria-disabled") === "true"),
            hasProgress,
            imgSrc: img ? String(img.getAttribute?.("src") || img.src || "") : "",
            imgMediaId: img ? String(img.getAttribute?.("data-media-id") || "") : "",
            imgComplete: !img || (Boolean(img.complete) && Number(img.naturalWidth || 0) > 0),
            rect: r ? { x: r.x, y: r.y, width: r.width, height: r.height } : null,
            label: String(el.innerText || el.getAttribute?.("aria-label") || "").trim(),
        };
    }).catch(() => undefined);
    if (!raw || typeof raw !== "object") {
        return { isMockFallback: true, connected: true, disabled: false, hasProgress: false, imgComplete: true, canonicalKey: null, rect: null, label: "" };
    }
    return {
        isMockFallback: false,
        connected: raw.connected,
        disabled: raw.disabled,
        hasProgress: raw.hasProgress,
        imgComplete: raw.imgComplete,
        canonicalKey: __atlasCanonicalAssetKey(raw.imgSrc, raw.imgMediaId),
        rect: raw.rect,
        label: raw.label,
    };
}
async function __atlasWaitOptionStable(page, optionLocator, timeoutMs = 4000) {
    await optionLocator.waitFor({ state: "visible", timeout: Math.min(timeoutMs, 3000) }).catch(() => undefined);
    await optionLocator.scrollIntoViewIfNeeded?.({ timeout: 1200 }).catch(() => undefined);
    const deadline = Date.now() + timeoutMs;
    let prevRect = null;
    let lastMeta = { isMockFallback: true, connected: true, disabled: false, hasProgress: false, imgComplete: true, canonicalKey: null, rect: null, label: "" };
    while (Date.now() < deadline) {
        const meta = await __atlasReadOptionAssetMeta(optionLocator);
        lastMeta = meta;
        if (meta.isMockFallback) return meta;
        const ready = meta.connected && !meta.disabled && !meta.hasProgress && meta.imgComplete && meta.rect && meta.rect.width > 4 && meta.rect.height > 4;
        if (ready) {
            if (
                prevRect &&
                Math.abs(meta.rect.x - prevRect.x) <= 2 &&
                Math.abs(meta.rect.y - prevRect.y) <= 2 &&
                Math.abs(meta.rect.width - prevRect.width) <= 2 &&
                Math.abs(meta.rect.height - prevRect.height) <= 2
            ) {
                return meta;
            }
            prevRect = meta.rect;
        } else {
            prevRect = null;
        }
        await page.waitForTimeout(35);
    }
    return lastMeta;
}
async function __atlasTriggerFileChooser(page, uploadButtonLocator, timeoutMs = 20_000) {
    let lastErr = null;
    for (let attempt = 1; attempt <= 2; attempt += 1) {
        if (attempt > 1) {
            await page.bringToFront?.().catch(() => undefined);
            await page.waitForTimeout(350);
        }
        try {
            const [chooser] = await Promise.all([
                page.waitForEvent("filechooser", { timeout: timeoutMs }),
                clickRobust(uploadButtonLocator),
            ]);
            return chooser;
        } catch (err) {
            lastErr = err;
            const msg = err instanceof Error ? err.message : String(err);
            if (!/filechooser|timeout/i.test(msg) || attempt >= 2) {
                throw err;
            }
        }
    }
    throw lastErr;
}
async function __atlasRealPointerClickOption(page, optionLocator, { preferMouseCenter = false } = {}) {
    // Toda espera aqui é curta: numa aba sem renderizar, o padrão do Playwright (30 s) travava cada referência por 36 a 66 s.
    await optionLocator.scrollIntoViewIfNeeded?.({ timeout: 800 }).catch(() => undefined);
    const clickByMouseCenter = async () => {
        if (typeof page?.mouse?.click !== "function") return false;
        const box = typeof optionLocator.boundingBox === "function"
            ? await optionLocator.boundingBox({ timeout: 1000 }).catch(() => null)
            : null;
        if (!box || box.width <= 2 || box.height <= 2) return false;
        const cx = box.x + box.width / 2;
        const cy = box.y + box.height / 2;
        if (typeof page.mouse.move === "function") {
            await page.mouse.move(cx, cy, { steps: 2 });
        }
        await page.mouse.click(cx, cy, { button: "left", delay: 20 });
        return true;
    };
    if (preferMouseCenter) {
        if (await clickByMouseCenter()) return;
        await optionLocator.click({ timeout: 2500, noWaitAfter: true });
        return;
    }
    try {
        await optionLocator.click({ timeout: 2500, noWaitAfter: true });
        return;
    } catch (primaryErr) {
        if (await clickByMouseCenter()) return;
        if (typeof page?.mouse?.click === "function") {
            throw primaryErr;
        }
        await optionLocator.click({ force: true, timeout: 3000, noWaitAfter: true });
    }
}
function __atlasValidateSingleAttachedDelta({ beforeSnap, curSnap, expectedAssetKey, attachCtx, base, enforceUnique }) {
    const delta = curSnap.count - beforeSnap.count;
    if (delta < 1) return { confirmed: false, confirmedKey: null };
    if (delta > 1) {
        throw new FlowPilotError(
            "references_not_attached",
            "Unexpected extra references attached for {base}: expected +1 chip but composer increased by +{delta}.",
            { base, delta },
        );
    }
    if (curSnap.hasIdentityTelemetry && beforeSnap.hasIdentityTelemetry) {
        const addedKeys = __atlasDiffAddedKeys(beforeSnap, curSnap);
        if (addedKeys.length === 0) {
            return { confirmed: false, confirmedKey: null };
        }
        if (addedKeys.length > 1) {
            throw new FlowPilotError(
                "references_not_attached",
                "Duplicate or multiple chips appeared for single reference {base} ({keys}).",
                { base, keys: addedKeys.join(",") },
            );
        }
        const actualKey = addedKeys[0];
        if (expectedAssetKey && actualKey !== expectedAssetKey) {
            throw new FlowPilotError(
                "references_not_attached",
                "Reference identity mismatch for {base}: expected {expectedKey} but composer attached {actualKey}.",
                { base, expectedKey: expectedAssetKey, actualKey },
            );
        }
        if (enforceUnique) {
            const alreadyInBefore = (beforeSnap.keyCounts.get(actualKey) || 0) > 0;
            const alreadyInCtx = Boolean(attachCtx?.attachedKeys?.has(actualKey));
            if (alreadyInBefore || alreadyInCtx) {
                throw new FlowPilotError(
                    "references_not_attached",
                    "Duplicate reference blocked for {base}: asset {actualKey} is already attached in composer.",
                    { base, actualKey },
                );
            }
        }
        return { confirmed: true, confirmedKey: actualKey };
    }
    return { confirmed: true, confirmedKey: expectedAssetKey ?? null };
}`

const PICK_FRAME_FULL_SNIPPET = `async function pickFrame(page, file, opts) {
    const panel = framePanel(page);
    await panel.waitFor({ state: "visible", timeout: 10_000 }).catch(() => {
        throw new FlowPilotError("references_not_attached", "flow.refs.framePanelNotOpen");
    });
    const base = path.parse(file).name;
    const asset = framePanelAsset(page, base).first();
    await framePanelSearch(page)
        .first()
        .fill(base)
        .catch(() => undefined);
    const existing = await asset
        .waitFor({ state: "visible", timeout: 3000 })
        .then(() => true)
        .catch(() => false);
    if (!existing) {
        const [chooser] = await Promise.all([
            page.waitForEvent("filechooser", { timeout: 15_000 }),
            clickRobust(framePanelUpload(page)),
        ]);
        await chooser.setFiles(file, { timeout: 60_000 });
        await answerRights(page, file, opts);
        const tab = framePanelTab(page, "Uploads").first();
        let found = false;
        for (let i = 0; i < 60 && !found; i += 1) {
            found = await asset.isVisible().catch(() => false);
            if (!found) {
                if (i % 6 === 5 && (await tab.isVisible().catch(() => false))) {
                    await clickRobust(tab).catch(() => undefined);
                }
                await page.waitForTimeout(500);
            }
        }
        if (!found) {
            throw new FlowPilotError("references_not_attached", "flow.refs.uploadFailed", {
                path: file,
            });
        }
    }
    await clickRobust(asset);
    // Selecting the asset usually attaches it and closes the panel by itself.
    if (await panel.isVisible().catch(() => false)) {
        const confirm = framePanelConfirm(page).first();
        const shown = await confirm
            .waitFor({ state: "visible", timeout: 2000 })
            .then(() => true)
            .catch(() => false);
        if (shown) {
            await clickRobust(confirm).catch(() => undefined);
            if (await panel.isVisible().catch(() => false)) {
                await page.waitForTimeout(400);
                await closeFramePanel(page);
            }
        }
        else {
            await page.waitForTimeout(600);
            await closeFramePanel(page);
        }
    }
    await panel.waitFor({ state: "hidden", timeout: 10_000 }).catch(async () => {
        await closeFramePanel(page);
        if (await panel.isVisible().catch(() => false)) {
            throw new FlowPilotError("references_not_attached", "flow.refs.framePanelNotOpen");
        }
    });
}`

const UPLOAD_AND_CONFIRM_SNIPPET = `async function uploadAndConfirm(page, d, file, opts) {
    const asset = assetForFile(page, path.parse(file).name).first();
    if (!(await asset.isVisible().catch(() => false))) {
        const [chooser] = await Promise.all([
            page.waitForEvent("filechooser", { timeout: 15_000 }),
            clickRobust(selectors.mediaDialogUpload.locate(page)),
        ]);
        await chooser.setFiles(file, { timeout: 60_000 });
        await answerRights(page, file, opts);
    }
    for (let i = 0; i < 60 && (await d.isVisible().catch(() => false)); i += 1) {
        if (await asset.isVisible().catch(() => false)) {
            await clickRobust(asset);
            break;
        }
        await page.waitForTimeout(500);
    }
    await d.waitFor({ state: "hidden", timeout: 8000 }).catch(async () => {
        await clickRobust(selectors.mediaDialogClose.locate(page)).catch(() => undefined);
        await d.waitFor({ state: "hidden", timeout: 5000 }).catch(() => undefined);
    });
}`

const UPLOAD_AND_CONFIRM_PATCHED = `async function uploadAndConfirm(page, d, file, opts) {
    const tRef0 = Date.now();
    const resolvedRef = __atlasResolveVersionedRefFile(page, file);
    const effectiveFile = resolvedRef.effectiveFile;
    const base = resolvedRef.effectiveBase;
    const knownRefs = __atlasKnownRefsForPage(page);
    const attachCtx = opts?.__atlasAttachCtx ?? null;
    const enforceUnique = opts?.__atlasMode !== "frame";
    const beforeSnap = await __atlasReadAttachedRefSnapshot(page);
    const asset = assetForFile(page, base).first();
    const searchBox = selectors.mediaDialogSearch.locate(page).first();
    if (await searchBox.isVisible().catch(() => false)) {
        await searchBox.fill(base, { timeout: 4000 }).catch(() => undefined);
    }
    let existing = await asset
        .waitFor({ state: "visible", timeout: knownRefs.has(base) ? 2000 : 1200 })
        .then(() => true)
        .catch(() => false);
    let didUpload = false;
    let uploadMs = 0;
    if (!existing) {
        didUpload = true;
        const tUp0 = Date.now();
        const chooser = await __atlasTriggerFileChooser(page, selectors.mediaDialogUpload.locate(page), 20_000);
        await chooser.setFiles(effectiveFile, { timeout: 60_000 });
        await answerRights(page, effectiveFile, opts, asset, beforeSnap.count);
        const uploadDeadline = Date.now() + 30_000;
        let found = false;
        while (Date.now() < uploadDeadline) {
            const cur = await __atlasReadAttachedRefSnapshot(page);
            if (cur.count > beforeSnap.count) {
                found = true;
                break;
            }
            if (await asset.isVisible().catch(() => false)) {
                found = true;
                break;
            }
            if (!(await d.isVisible().catch(() => false))) break;
            await page.waitForTimeout(250);
        }
        uploadMs = Math.max(0, Date.now() - tUp0);
        if (!found && (await __atlasReadAttachedRefSnapshot(page)).count <= beforeSnap.count) {
            throw new FlowPilotError("references_not_attached", "flow.refs.uploadFailed", {
                path: effectiveFile,
            });
        }
    }
    knownRefs.add(base);
    const MAX_ATTACH_ATTEMPTS = 3;
    let attachedConfirmed = false;
    let expectedAssetKey = null;
    let confirmedKey = null;
    let attemptsUsed = 0;
    for (let attempt = 1; attempt <= MAX_ATTACH_ATTEMPTS && !attachedConfirmed; attempt += 1) {
        attemptsUsed = attempt;
        const preSnap = await __atlasReadAttachedRefSnapshot(page);
        const preCheck = __atlasValidateSingleAttachedDelta({
            beforeSnap,
            curSnap: preSnap,
            expectedAssetKey,
            attachCtx,
            base,
            enforceUnique,
        });
        if (preCheck.confirmed) {
            attachedConfirmed = true;
            confirmedKey = preCheck.confirmedKey;
            break;
        }
        if (!(await d.isVisible().catch(() => false))) {
            if (typeof opts?.__atlasReopenPanel === "function") {
                await opts.__atlasReopenPanel();
                const retrySearch = selectors.mediaDialogSearch.locate(page).first();
                if (await retrySearch.isVisible().catch(() => false)) {
                    await retrySearch.fill(base, { timeout: 4000 }).catch(() => undefined);
                }
            } else {
                break;
            }
        }
        const meta = await __atlasWaitOptionStable(page, asset, 4000);
        if (meta.canonicalKey) {
            if (enforceUnique && ((beforeSnap.keyCounts.get(meta.canonicalKey) || 0) > 0 || Boolean(attachCtx?.attachedKeys?.has(meta.canonicalKey)))) {
                throw new FlowPilotError(
                    "references_not_attached",
                    "Duplicate reference blocked before click for {base}: asset {assetKey} is already attached in composer.",
                    { base, assetKey: meta.canonicalKey },
                );
            }
            expectedAssetKey = meta.canonicalKey;
        }
        const justBeforeClick = await __atlasReadAttachedRefSnapshot(page);
        const preClickCheck = __atlasValidateSingleAttachedDelta({
            beforeSnap,
            curSnap: justBeforeClick,
            expectedAssetKey,
            attachCtx,
            base,
            enforceUnique,
        });
        if (preClickCheck.confirmed) {
            attachedConfirmed = true;
            confirmedKey = preClickCheck.confirmedKey;
            break;
        }
        await __atlasRealPointerClickOption(page, asset, { preferMouseCenter: attempt >= 2 }).catch(() => undefined);
        const settleDeadline = Date.now() + 2500;
        while (Date.now() < settleDeadline) {
            const curSnap = await __atlasReadAttachedRefSnapshot(page);
            const check = __atlasValidateSingleAttachedDelta({
                beforeSnap,
                curSnap,
                expectedAssetKey,
                attachCtx,
                base,
                enforceUnique,
            });
            if (check.confirmed) {
                attachedConfirmed = true;
                confirmedKey = check.confirmedKey;
                break;
            }
            if (await d.isVisible().catch(() => false)) {
                const confirm = selectors.mediaDialogConfirm.locate(page).first();
                if (await confirm.isVisible().catch(() => false)) {
                    // Em geral a janela já está fechando e o botão some: esperar por ele custava ~3,6 s por referência.
                    await confirm.click({ timeout: 500, noWaitAfter: true }).catch(async () => {
                        if (!(await panel.isVisible().catch(() => false))) return;
                        await __atlasRealPointerClickOption(page, confirm, { preferMouseCenter: true }).catch(() => undefined);
                    });
                }
            }
            await page.waitForTimeout(100);
        }
        if (!attachedConfirmed && attempt < MAX_ATTACH_ATTEMPTS) {
            await page.waitForTimeout(250);
        }
    }
    await d.waitFor({ state: "hidden", timeout: 4000 }).catch(async () => {
        await clickRobust(selectors.mediaDialogClose.locate(page)).catch(() => undefined);
        await d.waitFor({ state: "hidden", timeout: 4000 }).catch(() => undefined);
    });
    if (!attachedConfirmed) {
        const finalSnap = await __atlasReadAttachedRefSnapshot(page);
        const finalCheck = __atlasValidateSingleAttachedDelta({
            beforeSnap,
            curSnap: finalSnap,
            expectedAssetKey,
            attachCtx,
            base,
            enforceUnique,
        });
        attachedConfirmed = finalCheck.confirmed;
        confirmedKey = finalCheck.confirmedKey;
    }
    globalThis.__atlasFlowPilotStage?.recordRef?.({
        file: base,
        reused: !didUpload,
        uploaded: didUpload,
        totalMs: Math.max(0, Date.now() - tRef0),
        uploadMs,
        attachedConfirmed,
        attempts: attemptsUsed,
        assetKey: confirmedKey ?? expectedAssetKey ?? null,
    });
    if (!attachedConfirmed) {
        throw new FlowPilotError(
            "references_not_attached",
            "Reference {base} was not confirmed attached in prompt area after {attempts} real pointer attempt(s) (expectedKey={expectedKey}).",
            { base, attempts: attemptsUsed, expectedKey: expectedAssetKey ?? "unknown" },
        );
    }
    if (attachCtx) {
        const resolvedKey = confirmedKey ?? expectedAssetKey ?? null;
        attachCtx.expectedEntries.push({ file: effectiveFile, base, assetKey: resolvedKey, enforceUnique });
        if (resolvedKey) attachCtx.attachedKeys.add(resolvedKey);
    }
}`

const PICK_FRAME_FULL_PATCHED = `async function pickFrame(page, file, opts) {
    const tRef0 = Date.now();
    const panel = framePanel(page);
    await panel.waitFor({ state: "visible", timeout: 10_000 }).catch(() => {
        throw new FlowPilotError("references_not_attached", "flow.refs.framePanelNotOpen");
    });
    const resolvedRef = __atlasResolveVersionedRefFile(page, file);
    const effectiveFile = resolvedRef.effectiveFile;
    const base = resolvedRef.effectiveBase;
    const escapedBase = base.replace(/[.*+?^\${}()|[\\]\\\\]/g, "\\\\$&");
    const knownRefs = __atlasKnownRefsForPage(page);
    const knownInProject = knownRefs.has(base);
    const attachCtx = opts?.__atlasAttachCtx ?? null;
    const enforceUnique = opts?.__atlasMode !== "frame";
    const beforeSnap = await __atlasReadAttachedRefSnapshot(page);
    const exactAsset = panel.getByRole("option", {
        name: new RegExp("^" + escapedBase + "(?:\\\\.[a-z0-9]+)?(?:\\\\s+(?:Image|Asset|Upload))?$", "i"),
    }).first();
    const prefixAsset = framePanelAsset(page, base).first();
    const resolveVisibleAsset = async () => ((await exactAsset.isVisible().catch(() => false)) ? exactAsset : prefixAsset);
    const asset = exactAsset.or(prefixAsset).first();
    const locateAssetInOpenPanel = async (waitMs) => {
        const searchBox = framePanelSearch(page).first();
        if (await searchBox.isVisible().catch(() => false)) {
            await searchBox.fill(base, { timeout: 4000 }).catch(() => undefined);
        }
        // Evita desperdiçar 2,5s × N ingredientes esperando na aba errada quando os uploads ficam na aba "Uploads".
        const firstTabWaitMs = page.__atlasPreferUploadsTab ? Math.min(waitMs, 260) : Math.min(waitMs, 750);
        let foundExisting = await asset
            .waitFor({ state: "visible", timeout: firstTabWaitMs })
            .then(() => true)
            .catch(() => false);
        if (!foundExisting) {
            const uploadsTab = framePanelTab(page, "Uploads").first();
            if (await uploadsTab.isVisible().catch(() => false)) {
                await clickRobust(uploadsTab, { readyTimeoutMs: 1200, primaryTimeoutMs: 1800, forceTimeoutMs: 1200 }).catch(() => undefined);
                foundExisting = await asset
                    .waitFor({ state: "visible", timeout: Math.min(waitMs, 1800) })
                    .then(() => true)
                    .catch(() => false);
                if (foundExisting) {
                    page.__atlasPreferUploadsTab = true;
                }
            }
        }
        return foundExisting;
    };
    let existing = await locateAssetInOpenPanel(knownInProject ? 1800 : 1400);
    let didUpload = false;
    let uploadMs = 0;
    if (!existing) {
        didUpload = true;
        const tUp0 = Date.now();
        const chooser = await __atlasTriggerFileChooser(page, framePanelUpload(page), 20_000);
        await chooser.setFiles(effectiveFile, { timeout: 60_000 });
        await answerRights(page, effectiveFile, opts, asset, beforeSnap.count);
        const tab = framePanelTab(page, "Uploads").first();
        const rights = selectors.rightsDialog.locate(page).first();
        let found = false;
        const uploadDeadline = Date.now() + 30_000;
        for (let i = 0; Date.now() < uploadDeadline && !found; i += 1) {
            if (await rights.isVisible().catch(() => false)) {
                await answerRights(page, effectiveFile, opts, asset, beforeSnap.count);
            }
            const snapNow = await __atlasReadAttachedRefSnapshot(page);
            if (snapNow.count > beforeSnap.count) {
                found = true;
                break;
            }
            found = await asset.isVisible().catch(() => false);
            if (!found) {
                if (i % 10 === 9 && (await tab.isVisible().catch(() => false))) {
                    await clickRobust(tab, { readyTimeoutMs: 1500, primaryTimeoutMs: 2000, forceTimeoutMs: 1500 }).catch(() => undefined);
                }
                await page.waitForTimeout(250);
            }
        }
        uploadMs = Math.max(0, Date.now() - tUp0);
        if (!found) {
            throw new FlowPilotError("references_not_attached", "flow.refs.uploadFailed", {
                path: effectiveFile,
            });
        }
    }
    knownRefs.add(base);
    const findMs = Math.max(0, Date.now() - tRef0);
    const MAX_ATTACH_ATTEMPTS = 3;
    let attachedConfirmed = false;
    let expectedAssetKey = null;
    let confirmedKey = null;
    let attemptsUsed = 0;
    let clickTrace = null;
    const trace = [];
    for (let attempt = 1; attempt <= MAX_ATTACH_ATTEMPTS && !attachedConfirmed; attempt += 1) {
        attemptsUsed = attempt;
        const preSnap = await __atlasReadAttachedRefSnapshot(page);
        const preCheck = __atlasValidateSingleAttachedDelta({
            beforeSnap,
            curSnap: preSnap,
            expectedAssetKey,
            attachCtx,
            base,
            enforceUnique,
        });
        if (preCheck.confirmed) {
            trace.push("late");
            attachedConfirmed = true;
            confirmedKey = preCheck.confirmedKey;
            break;
        }
        if (!(await panel.isVisible().catch(() => false))) {
            if (typeof opts?.__atlasReopenPanel === "function") {
                await opts.__atlasReopenPanel();
                const reopenedVisible = await locateAssetInOpenPanel(3000);
                if (!reopenedVisible) {
                    const postReopenSnap = await __atlasReadAttachedRefSnapshot(page);
                    const postReopenCheck = __atlasValidateSingleAttachedDelta({
                        beforeSnap,
                        curSnap: postReopenSnap,
                        expectedAssetKey,
                        attachCtx,
                        base,
                        enforceUnique,
                    });
                    if (postReopenCheck.confirmed) {
                        attachedConfirmed = true;
                        confirmedKey = postReopenCheck.confirmedKey;
                        break;
                    }
                    continue;
                }
            } else {
                break;
            }
        }
        let chosenAsset = await resolveVisibleAsset();
        if (!(await chosenAsset.isVisible().catch(() => false))) {
            await locateAssetInOpenPanel(2500);
            chosenAsset = await resolveVisibleAsset();
        }
        const meta = await __atlasWaitOptionStable(page, chosenAsset, 4000);
        if (meta.canonicalKey) {
            if (enforceUnique && ((beforeSnap.keyCounts.get(meta.canonicalKey) || 0) > 0 || Boolean(attachCtx?.attachedKeys?.has(meta.canonicalKey)))) {
                await closeFramePanel(page);
                throw new FlowPilotError(
                    "references_not_attached",
                    "Duplicate reference blocked before click for {base}: asset {assetKey} is already attached in composer.",
                    { base, assetKey: meta.canonicalKey },
                );
            }
            expectedAssetKey = meta.canonicalKey;
        }
        // Re-checa imediatamente antes do clique real (protege contra auto-anexo tardio durante estabilização).
        const justBeforeClick = await __atlasReadAttachedRefSnapshot(page);
        const preClickCheck = __atlasValidateSingleAttachedDelta({
            beforeSnap,
            curSnap: justBeforeClick,
            expectedAssetKey,
            attachCtx,
            base,
            enforceUnique,
        });
        if (preClickCheck.confirmed) {
            attachedConfirmed = true;
            confirmedKey = preClickCheck.confirmedKey;
            break;
        }
        // Clique que não saiu vira nova tentativa; a conferência do anexo abaixo continua obrigatória.
        const tClick = Date.now();
        await __atlasRealPointerClickOption(page, chosenAsset, { preferMouseCenter: attempt >= 2 }).catch((e) => { clickTrace = String(e?.message ?? e).slice(0, 600); });
        trace.push("click" + (Date.now() - tClick));
        const tSettle = Date.now();
        const settleDeadline = Date.now() + 2500;
        let confirmClickedThisAttempt = false;
        while (Date.now() < settleDeadline) {
            const curSnap = await __atlasReadAttachedRefSnapshot(page);
            const check = __atlasValidateSingleAttachedDelta({
                beforeSnap,
                curSnap,
                expectedAssetKey,
                attachCtx,
                base,
                enforceUnique,
            });
            if (check.confirmed) {
                attachedConfirmed = true;
                confirmedKey = check.confirmedKey;
                break;
            }
            if (!(await panel.isVisible().catch(() => false))) {
                // O painel fechou: dá uma breve janela de 400ms para o chip terminar de renderizar no DOM do composer.
                const renderDeadline = Date.now() + 400;
                while (Date.now() < renderDeadline) {
                    const lateSnap = await __atlasReadAttachedRefSnapshot(page);
                    const lateCheck = __atlasValidateSingleAttachedDelta({
                        beforeSnap,
                        curSnap: lateSnap,
                        expectedAssetKey,
                        attachCtx,
                        base,
                        enforceUnique,
                    });
                    if (lateCheck.confirmed) {
                        attachedConfirmed = true;
                        confirmedKey = lateCheck.confirmedKey;
                        break;
                    }
                    await page.waitForTimeout(35);
                }
                break;
            }
            if (!confirmClickedThisAttempt) {
                const confirm = framePanelConfirm(page).first();
                if (await confirm.isVisible().catch(() => false)) {
                    confirmClickedThisAttempt = true;
                    // Em geral a janela já está fechando e o botão some: esperar por ele custava ~3,6 s por referência.
                    await confirm.click({ timeout: 500, noWaitAfter: true }).catch(async () => {
                        if (!(await panel.isVisible().catch(() => false))) return;
                        await __atlasRealPointerClickOption(page, confirm, { preferMouseCenter: true }).catch(() => undefined);
                    });
                }
            }
            await page.waitForTimeout(35);
        }
        trace.push("settle" + (Date.now() - tSettle) + (attachedConfirmed ? "ok" : "no") + ((await panel.isVisible().catch(() => false)) ? "-open" : "-closed"));
        if (!attachedConfirmed && attempt < MAX_ATTACH_ATTEMPTS) {
            await page.waitForTimeout(150);
        }
    }
    if (await panel.isVisible().catch(() => false)) {
        await closeFramePanel(page);
        await panel.waitFor({ state: "hidden", timeout: 4_000 }).catch(async () => {
            await closeFramePanel(page);
            if (await panel.isVisible().catch(() => false)) {
                throw new FlowPilotError("references_not_attached", "flow.refs.framePanelNotOpen");
            }
        });
    }
    if (!attachedConfirmed) {
        const finalSnap = await __atlasReadAttachedRefSnapshot(page);
        const finalCheck = __atlasValidateSingleAttachedDelta({
            beforeSnap,
            curSnap: finalSnap,
            expectedAssetKey,
            attachCtx,
            base,
            enforceUnique,
        });
        attachedConfirmed = finalCheck.confirmed;
        confirmedKey = finalCheck.confirmedKey;
    }
    globalThis.__atlasFlowPilotStage?.recordRef?.({
        file: base,
        reused: !didUpload,
        uploaded: didUpload,
        totalMs: Math.max(0, Date.now() - tRef0),
        uploadMs,
        findMs,
        attachedConfirmed,
        attempts: attemptsUsed,
        clickTrace: clickTrace ?? trace.join(" "),
        assetKey: confirmedKey ?? expectedAssetKey ?? null,
    });
    if (!attachedConfirmed) {
        throw new FlowPilotError(
            "references_not_attached",
            "Reference {base} was not confirmed attached in prompt area after {attempts} real pointer attempt(s) (expectedKey={expectedKey}).",
            { base, attempts: attemptsUsed, expectedKey: expectedAssetKey ?? "unknown" },
        );
    }
    if (attachCtx) {
        const resolvedKey = confirmedKey ?? expectedAssetKey ?? null;
        attachCtx.expectedEntries.push({ file: effectiveFile, base, assetKey: resolvedKey, enforceUnique });
        if (resolvedKey) attachCtx.attachedKeys.add(resolvedKey);
    }
}`

const PICK_FRAME_BATCH_PATCHED = REFERENCE_BATCH_UPLOAD_HOOK + PICK_FRAME_FULL_PATCHED
  .replace(
    '    let didUpload = false;\n    let uploadMs = 0;\n    if (!existing) {',
    `    const batchUpload = attachCtx?.batchUploads?.get(base);
    let didUpload = Boolean(batchUpload);
    let uploadMs = batchUpload?.uploadMs ?? 0;
    if (batchUpload && !existing) {
        throw new FlowPilotError("references_not_attached", "Previously uploaded batch reference {base} is no longer visible; refusing duplicate upload.", { base });
    }
    if (!existing) {`,
  )
  .replace(
    '        const chooser = await __atlasTriggerFileChooser(page, framePanelUpload(page), 20_000);\n        await chooser.setFiles(effectiveFile, { timeout: 60_000 });',
    `        let chooser = await __atlasTriggerFileChooser(page, framePanelUpload(page), 20_000);
        if (opts?.__atlasIngredientTail?.length > 1) {
            const batch = await __atlasTryBatchIngredients(page, chooser, resolvedRef, file, opts, beforeSnap);
            if (batch.handled) return;
            chooser = batch.chooser;
        }
        await chooser.setFiles(effectiveFile, { timeout: 60_000 });`,
  )
  .replace('    let expectedAssetKey = null;', '    let expectedAssetKey = batchUpload?.key ?? null;')
  .replace(
    '        if (meta.canonicalKey) {',
    `        if (batchUpload && meta.canonicalKey !== batchUpload.key) {
            throw new FlowPilotError("references_not_attached", "Batch reference identity changed for {base}.", { base });
        }
        if (meta.canonicalKey) {`,
  )

const ADD_INGREDIENT_SNIPPET = `async function addIngredient(page, file, opts) {
    await clickRobust(selectors.addIngredientsButton.locate(page));
    const panel = framePanel(page);
    const dialog = selectors.mediaDialog.locate(page).first();
    await panel
        .or(dialog)
        .first()
        .waitFor({ state: "visible", timeout: 10_000 })
        .catch(() => {
        throw new FlowPilotError("references_not_attached", "flow.refs.dialogNotOpen");
    });
    if (await panel.isVisible().catch(() => false)) {
        try {
            await pickFrame(page, file, opts);
        }
        catch (error) {
            await closeFramePanel(page);
            throw error;
        }
        return;
    }
    await selectors.mediaDialogLoading
        .locate(page)
        .first()
        .waitFor({ state: "hidden", timeout: 15_000 })
        .catch(() => undefined);
    await uploadAndConfirm(page, dialog, file, opts);
}`

const ADD_INGREDIENT_PATCHED = `async function addIngredient(page, file, opts) {
    const openAddContainer = async () => {
        const panelLoc = framePanel(page);
        const dialogLoc = selectors.mediaDialog.locate(page).first();
        for (let attempt = 1; attempt <= 2; attempt += 1) {
            if (attempt > 1) {
                await page.keyboard?.press?.("Escape").catch(() => undefined);
                await page.bringToFront?.().catch(() => undefined);
                await page.waitForTimeout(300);
            }
            await clickRobust(selectors.addIngredientsButton.locate(page));
            const opened = await panelLoc
                .or(dialogLoc)
                .first()
                .waitFor({ state: "visible", timeout: attempt === 1 ? 8_000 : 10_000 })
                .then(() => true)
                .catch(() => false);
            if (opened) {
                return { panel: panelLoc, dialog: dialogLoc };
            }
        }
        throw new FlowPilotError("references_not_attached", "flow.refs.dialogNotOpen");
    };
    const { panel, dialog } = await openAddContainer();
    const ingredientOpts = { ...opts, __atlasMode: "ingredient", __atlasReopenPanel: openAddContainer };
    if (await panel.isVisible().catch(() => false)) {
        try {
            await pickFrame(page, file, ingredientOpts);
        }
        catch (error) {
            await closeFramePanel(page);
            throw error;
        }
        return;
    }
    await selectors.mediaDialogLoading
        .locate(page)
        .first()
        .waitFor({ state: "hidden", timeout: 15_000 })
        .catch(() => undefined);
    await uploadAndConfirm(page, dialog, file, ingredientOpts);
}`

const ATTACH_REFS_FULL_SNIPPET = `export async function attachReferences(page, plan, opts) {
    // The Frames/Ingredients input mode is chosen by applySettings, before resolution and duration.
    if (expectedNewReferences(plan) === 0)
        return;
    const before = await countAttached(page);
    const skipped = [];
    for (const { slot, file } of plan.frames) {
        if (!(await fillFrame(page, slot, file, opts)))
            skipped.push(slot);
    }
    for (const file of plan.ingredients) {
        await addIngredient(page, file, opts);
    }
    for (const name of plan.characters)
        await addCharacter(page, name);
    const expected = expectedNewReferences(plan, skipped);
    let found = 0;
    for (let i = 0; i < 30 && found < expected; i += 1) {
        found = (await countAttached(page)) - before;
        if (found < expected)
            await page.waitForTimeout(500);
    }
    if (found < expected) {
        throw new FlowPilotError("references_not_attached", "flow.refs.notAttached", {
            expected,
            found,
        });
    }
}`

const ATTACH_REFS_FULL_PATCHED = `export async function attachReferences(page, plan, opts) {
    // The Frames/Ingredients input mode is chosen by applySettings, before resolution and duration.
    if (expectedNewReferences(plan) === 0)
        return;
    // Bloqueio fail-closed contra ingredientes duplicados no próprio plano (mesmo caminho ou mesmo conteúdo SHA).
    const seenIngredientPaths = new Set();
    const seenIngredientHashes = new Set();
    for (const file of plan.ingredients) {
        const normPath = path.resolve(String(file)).toLowerCase();
        if (seenIngredientPaths.has(normPath)) {
            throw new FlowPilotError(
                "references_not_attached",
                "Duplicate reference ingredient path blocked: {file}",
                { file },
            );
        }
        seenIngredientPaths.add(normPath);
        const sha12 = __atlasComputeFileSha12(file);
        if (sha12) {
            if (seenIngredientHashes.has(sha12)) {
                throw new FlowPilotError(
                    "references_not_attached",
                    "Duplicate reference ingredient content (sha={sha12}) blocked: {file}",
                    { sha12, file },
                );
            }
            seenIngredientHashes.add(sha12);
        }
    }
    const initialSnap = await __atlasReadAttachedRefSnapshot(page);
    const attachCtx = {
        initialSnap,
        expectedEntries: [],
        attachedKeys: new Set(),
    };
    const skipped = [];
    for (const { slot, file } of plan.frames) {
        if (!(await fillFrame(page, slot, file, { ...opts, __atlasMode: "frame", __atlasAttachCtx: attachCtx })))
            skipped.push(slot);
    }
    for (const file of plan.ingredients) {
        await addIngredient(page, file, { ...opts, __atlasMode: "ingredient", __atlasAttachCtx: attachCtx });
    }
    for (const name of plan.characters)
        await addCharacter(page, name);
    const expected = expectedNewReferences(plan, skipped);
    let finalSnap = await __atlasReadAttachedRefSnapshot(page);
    let found = finalSnap.count - initialSnap.count;
    const attachDeadline = Date.now() + 15_000;
    while (Date.now() < attachDeadline && found < expected) {
        await page.waitForTimeout(150);
        finalSnap = await __atlasReadAttachedRefSnapshot(page);
        found = finalSnap.count - initialSnap.count;
    }
    if (found < expected) {
        throw new FlowPilotError("references_not_attached", "flow.refs.notAttached", {
            expected,
            found,
        });
    }
    if (found > expected) {
        throw new FlowPilotError(
            "references_not_attached",
            "Expected {expected} new references in the prompt area but found {found} (duplicate or extra chips detected).",
            { expected, found },
        );
    }
    // Validação final de identidade e unicidade no compositor (independente da quantidade N de ingredientes).
    if (finalSnap.hasIdentityTelemetry && initialSnap.hasIdentityTelemetry && attachCtx.expectedEntries.length > 0) {
        const finalAddedKeys = __atlasDiffAddedKeys(initialSnap, finalSnap);
        if (plan.ingredients.length > 0 && new Set(finalAddedKeys).size !== finalAddedKeys.length) {
            throw new FlowPilotError(
                "references_not_attached",
                "Duplicate reference identity detected in prompt area after attaching {expected} ingredients ({keys}).",
                { expected, keys: finalAddedKeys.join(",") },
            );
        }
        const remainingCounts = new Map();
        for (const k of finalAddedKeys) {
            remainingCounts.set(k, (remainingCounts.get(k) || 0) + 1);
        }
        const missingIdentities = [];
        for (const entry of attachCtx.expectedEntries) {
            if (!entry.assetKey) continue;
            const avail = remainingCounts.get(entry.assetKey) || 0;
            if (avail <= 0) {
                missingIdentities.push(entry.base + "(" + entry.assetKey + ")");
            } else {
                remainingCounts.set(entry.assetKey, avail - 1);
            }
        }
        if (missingIdentities.length > 0) {
            throw new FlowPilotError(
                "references_not_attached",
                "Reference identity verification failed in prompt area: missing expected asset(s) {missing}.",
                { missing: missingIdentities.join(", ") },
            );
        }
    }
}`

const ATTACH_REFS_BATCH_PATCHED = ATTACH_REFS_FULL_PATCHED.replace(
  '    for (const file of plan.ingredients) {\n        await addIngredient(page, file, { ...opts, __atlasMode: "ingredient", __atlasAttachCtx: attachCtx });\n    }',
  `    for (let i = 0; i < plan.ingredients.length; i += 1) {
        const file = plan.ingredients[i];
        if (attachCtx.completedBatchFiles?.has(file)) continue;
        await addIngredient(page, file, {
            ...opts,
            __atlasMode: "ingredient",
            __atlasAttachCtx: attachCtx,
            __atlasIngredientTail: plan.ingredients.slice(i),
        });
    }`,
)

const ATTACH_REFS_POLL_SNIPPET = `    for (let i = 0; i < 30 && found < expected; i += 1) {
        found = (await countAttached(page)) - before;
        if (found < expected)
            await page.waitForTimeout(500);
    }`

const ATTACH_REFS_POLL_PATCHED = `    const attachDeadline = Date.now() + 15_000;
    while (Date.now() < attachDeadline && found < expected) {
        found = (await countAttached(page)) - before;
        if (found < expected)
            await page.waitForTimeout(150);
    }`

const OVERLAYS_DISMISS_SNIPPET = `export async function dismissOverlays(page) {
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

const OVERLAYS_DISMISS_WALKTHROUGH_SNIPPET = `    for (let i = 0; i < 3; i += 1) {
        const shield = page.locator(".walkthrough-click-shield, flow-agent-centric-walkthrough").first();
        if (!(await shield.isVisible().catch(() => false)))
            break;
        const skipBtn = page
            .locator("flow-agent-centric-walkthrough button, .cdk-overlay-pane button")
            .filter({ hasText: /^skip$/i })
            .first();
        if (await skipBtn.isVisible().catch(() => false)) {
            await skipBtn.click({ timeout: 2000 }).catch(() => skipBtn.click({ force: true, timeout: 1500 }).catch(() => undefined));
        } else {
            await page.getByRole("button", { name: /^skip$/i }).first().click({ timeout: 1500 }).catch(() => page.keyboard.press("Escape").catch(() => undefined));
        }
        await shield.waitFor({ state: "hidden", timeout: 1200 }).catch(() => undefined);
    }`

const OVERLAYS_DISMISS_PATCHED = `export async function dismissOverlays(page) {
    for (let i = 0; i < 5; i += 1) {
        const layer = selectors.radixLayer.locate(page).first();
        if (!(await layer.isVisible().catch(() => false)))
            break;
        await page.keyboard.press("Escape").catch(() => undefined);
        await layer.waitFor({ state: "hidden", timeout: 400 }).catch(() => undefined);
    }
    for (let i = 0; i < 3; i += 1) {
        const backdrop = selectors.cdkBackdrop.locate(page).last();
        if (!(await backdrop.isVisible().catch(() => false)))
            break;
        await backdrop.click({ force: true, position: { x: 1, y: 1 }, timeout: 2000 }).catch(() => undefined);
        await backdrop.waitFor({ state: "hidden", timeout: 400 }).catch(() => undefined);
    }
    const addPopover = page.locator("div.add-menu-popover-container").first();
    if (await addPopover.isVisible().catch(() => false)) {
        await page.keyboard.press("Escape").catch(() => undefined);
        await addPopover.waitFor({ state: "hidden", timeout: 2500 }).catch(() => undefined);
    }
    const residualDialog = selectors.mediaDialog.locate(page).first();
    if (await residualDialog.isVisible().catch(() => false)) {
        await clickRobust(selectors.mediaDialogClose.locate(page)).catch(() => page.keyboard.press("Escape").catch(() => undefined));
        await residualDialog.waitFor({ state: "hidden", timeout: 2500 }).catch(() => undefined);
    }
}`

const REAL_DRIVER_SNAPSHOT_SNIPPET = `        await attachReferences(page, references, {
            acceptUploadRights: config.acceptUploadRights,
            log: createLogger({ level: config.logLevel }),
        });
        await fillPrompt(page, request.prompt);
        const before = await snapshotResults(page, request.type);`

const REAL_DRIVER_SNAPSHOT_PATCHED = `        const hasUploadRefs = ((references?.frames?.length ?? 0) + (references?.ingredients?.length ?? 0)) > 0;
        const gridBeforeAttach = hasUploadRefs ? await snapshotResults(page, request.type) : null;
        globalThis.__atlasFlowPilotStage?.beginRefs?.(
            (references?.frames?.length ?? 0) + (references?.ingredients?.length ?? 0) + (references?.characters?.length ?? 0),
            request.project ?? null,
        );
        const __atlasTAttach0 = Date.now();
        await attachReferences(page, references, {
            acceptUploadRights: config.acceptUploadRights,
            log: createLogger({ level: config.logLevel }),
        });
        globalThis.__atlasFlowPilotStage?.endStage?.("referencesAttachMs", Date.now() - __atlasTAttach0);
        const __atlasTPrompt0 = Date.now();
        await fillPrompt(page, request.prompt);
        globalThis.__atlasFlowPilotStage?.endStage?.("fillPromptMs", Date.now() - __atlasTPrompt0);
        const __atlasRefStats = globalThis.__atlasFlowPilotStage?.getRefStats?.() ?? null;
        const __atlasUploadedRefCount = __atlasRefStats ? Number(__atlasRefStats.uploadedCount) : -1;
        const __atlasExpectedUploadRefs = (references?.frames?.length ?? 0) + (references?.ingredients?.length ?? 0);
        const __atlasRecordedRefs = __atlasRefStats
            ? (Number(__atlasRefStats.reusedCount) + Number(__atlasRefStats.uploadedCount))
            : 0;
        const __atlasShouldSettleGrid =
            Boolean(gridBeforeAttach) &&
            !(__atlasUploadedRefCount === 0 && __atlasRecordedRefs >= __atlasExpectedUploadRefs);
        if (__atlasShouldSettleGrid) {
            const __atlasTSettle0 = Date.now();
            let prevCount = -1;
            let stableTicks = 0;
            const settleDeadline = Date.now() + 12_000;
            const minGrowth = Math.max(1, __atlasUploadedRefCount > 0 ? __atlasUploadedRefCount : 1);
            await page.waitForTimeout(800);
            while (Date.now() < settleDeadline) {
                const snap = await snapshotResults(page, request.type);
                const grewAll = snap.ids.size >= gridBeforeAttach.ids.size + minGrowth;
                const grewAny = snap.ids.size > gridBeforeAttach.ids.size;
                if (
                    snap.ids.size === prevCount &&
                    (grewAll || (grewAny && Date.now() + 5_000 >= settleDeadline) || Date.now() + 3_500 >= settleDeadline)
                ) {
                    stableTicks += 1;
                    if (stableTicks >= 2) break;
                } else {
                    stableTicks = 0;
                    prevCount = snap.ids.size;
                }
                await page.waitForTimeout(600);
            }
            globalThis.__atlasFlowPilotStage?.endStage?.("gridSettleMs", Date.now() - __atlasTSettle0);
        } else if (gridBeforeAttach) {
            globalThis.__atlasFlowPilotStage?.noteGridSettleSkipped?.();
        }
        const __atlasTSubmit0 = Date.now();
        const before = await snapshotResults(page, request.type);`

/** Regra ativa na revisão corrente (permite rollback para `selector-v5` sem recompilar). */
function ruleEnabled(ruleId: string): boolean {
  const rule = FLOW_COMPAT_RULES.find((r) => r.ruleId === ruleId)
  return rule ? isRuleActiveInRevision(rule, resolveActiveFlowCompatRevision()) : true
}

const PICK_FRAME_BEFORE_COUNT_SNIPPET = `    if (!target) {
        const beforeTileCount = await panel.getByRole("option").count().catch(() => 0);`

const PICK_FRAME_BEFORE_COUNT_PATCHED = `    if (!target) {
        await framePanelSearch(page).first().fill("").catch(() => undefined);
        await page.waitForTimeout(300);
        const beforeTileCount = await panel.getByRole("option").count().catch(() => 0);`

const PICK_FRAME_AUTO_ATTACH_SNIPPET = `            if (!(await panel.isVisible().catch(() => false)) || (await countAttached(page)) > beforeAttached) {
                return;
            }`

const PICK_FRAME_AUTO_ATTACH_PATCHED = `            if (!(await panel.isVisible().catch(() => false)) || (await countAttached(page)) > beforeAttached) {
                await closeFramePanel(page);
                return;
            }`

const PICK_FRAME_CLOSE_SNIPPET = `    if (await panel.isVisible().catch(() => false)) {
        const confirm = framePanelConfirm(page).first();
        const shown = await confirm
            .waitFor({ state: "visible", timeout: 2000 })
            .then(() => true)
            .catch(() => false);
        if (shown)
            await clickRobust(confirm);
    }
    await panel.waitFor({ state: "hidden", timeout: 10_000 }).catch(() => {
        throw new FlowPilotError("references_not_attached", "flow.refs.framePanelNotOpen");
    });`

const PICK_FRAME_CLOSE_PATCHED = `    if (await panel.isVisible().catch(() => false)) {
        const confirm = framePanelConfirm(page).first();
        const shown = await confirm
            .waitFor({ state: "visible", timeout: 2000 })
            .then(() => true)
            .catch(() => false);
        if (shown) {
            await clickRobust(confirm).catch(() => undefined);
            if (await panel.isVisible().catch(() => false)) {
                await page.waitForTimeout(400);
                await closeFramePanel(page);
            }
        }
        else {
            await page.waitForTimeout(600);
            await closeFramePanel(page);
        }
    }
    await panel.waitFor({ state: "hidden", timeout: 10_000 }).catch(async () => {
        await closeFramePanel(page);
        if (await panel.isVisible().catch(() => false)) {
            throw new FlowPilotError("references_not_attached", "flow.refs.framePanelNotOpen");
        }
    });`

const OVERLAYS_DISMISS_END_SNIPPET = `    for (let i = 0; i < 3; i += 1) {
        const backdrop = selectors.cdkBackdrop.locate(page).last();
        if (!(await backdrop.isVisible().catch(() => false)))
            return;
        await backdrop.click({ force: true, position: { x: 1, y: 1 } }).catch(() => undefined);
        await page.waitForTimeout(300);
    }
}`

const OVERLAYS_DISMISS_END_PATCHED = `    for (let i = 0; i < 3; i += 1) {
        const backdrop = selectors.cdkBackdrop.locate(page).last();
        if (!(await backdrop.isVisible().catch(() => false)))
            break;
        await backdrop.click({ force: true, position: { x: 1, y: 1 } }).catch(() => undefined);
        await page.waitForTimeout(300);
    }
    const addPopover = page.locator("div.add-menu-popover-container").first();
    if (await addPopover.isVisible().catch(() => false)) {
        await page.keyboard.press("Escape").catch(() => undefined);
        await addPopover.waitFor({ state: "hidden", timeout: 2500 }).catch(() => undefined);
    }
    const residualDialog = selectors.mediaDialog.locate(page).first();
    if (await residualDialog.isVisible().catch(() => false)) {
        await clickRobust(selectors.mediaDialogClose.locate(page)).catch(() => page.keyboard.press("Escape").catch(() => undefined));
        await residualDialog.waitFor({ state: "hidden", timeout: 2500 }).catch(() => undefined);
    }
}`

const CLEANUP_CLEAR_COMPOSER_SNIPPET = `export async function clearComposer(page) {
    await removeAttachedReferences(page);
    await clearPrompt(page);
}`

const CLEANUP_CLEAR_COMPOSER_PATCHED = `export async function clearComposer(page) {
    const openAddPopover = page.locator("div.add-menu-popover-container").first();
    if (await openAddPopover.isVisible().catch(() => false)) {
        await page.keyboard.press("Escape").catch(() => undefined);
        await openAddPopover.waitFor({ state: "hidden", timeout: 3000 }).catch(() => undefined);
    }
    await removeAttachedReferences(page);
    await clearPrompt(page);
    const box = selectors.promptBox.locate(page).first();
    if (await box.isVisible().catch(() => false)) {
        const residualText = (await box.innerText().catch(() => "")).trim();
        if (residualText.length > 0) {
            await clickRobust(box).catch(() => undefined);
            await page.keyboard.press(process.platform === "darwin" ? "Meta+A" : "Control+A").catch(() => undefined);
            await page.keyboard.press("Backspace").catch(() => undefined);
        }
    }
}`

const SELECTORS_FAILURE_PATTERNS_SNIPPET = `export const FAILURE_PATTERNS = [
    { code: "rate_limited", key: "flow.gen.rateLimited", re: /unusual activity|rate limit/i },
    {
        code: "credits_exhausted",
        key: "flow.gen.creditsExhausted",
        re: /run out of credits|insufficient credits/i,
    },
    {
        code: "generation_blocked",
        key: "flow.gen.blocked",
        re: /violates|content policy|can.?t help with/i,
    },
    {
        code: "generation_failed",
        key: "flow.gen.failed",
        re: /generation failed|couldn.?t generate|something went wrong/i,
    },
];`

const SELECTORS_FAILURE_PATTERNS_PATCHED = `export const FAILURE_PATTERNS = [
    {
        code: "rate_limited",
        key: "flow.gen.rateLimited",
        re: /unusual activity|rate limit|too many requests|daily limit|quota exceeded|limite di[aá]rio/i,
    },
    {
        code: "credits_exhausted",
        key: "flow.gen.creditsExhausted",
        re: /run out of credits|insufficient credits|out of credits|sem cr[eé]ditos/i,
    },
    {
        code: "generation_blocked",
        key: "flow.gen.blocked",
        re: /violates|content policy|can.?t help with|pol[ií]tica de conte[uú]do|prompt.{0,40}(?:too long|character limit|max(?:imum)? length|exceed)|exceeds?.{0,30}(?:character|length|prompt)\\s+limit|limite de caracteres/i,
    },
    {
        code: "generation_failed",
        key: "flow.gen.failed",
        re: /generation failed|couldn.?t generate|could not generate|unable to generate|cannot generate|failed to generate|something went wrong|n[aã]o foi poss[ií]vel gerar|falha ao gerar|algo deu errado/i,
    },
];`

const RESULTS_SNAPSHOT_AND_WAIT_SNIPPET = `/** Records what is on the page before submitting, so only new results and banners count. */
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
}`

const RESULTS_SNAPSHOT_AND_WAIT_PATCHED = `async function readGridLiveness(page) {
    try {
        const beforeIdsArg = arguments[1];
        const knownIds = Array.isArray(beforeIdsArg) ? beforeIdsArg : [...(beforeIdsArg || [])];
        return await page.evaluate((knownIdArr) => {
            const viewportH = window.innerHeight || 1080;
            const knownSet = new Set(
                (Array.isArray(knownIdArr) ? knownIdArr : [])
                    .map((id) => String(id || "").trim().toLowerCase())
                    .filter(Boolean),
            );
            const rawContainers = [...document.querySelectorAll("flow-grid-tile-container, flow-tile-container, flow-video-tile, flow-media-tile")];
            const containers = rawContainers.filter(
                (el) => !rawContainers.some((other) => other !== el && typeof other.contains === "function" && other.contains(el)),
            );
            let inProgressCount = 0;
            let failedTileCount = 0;
            let visibleTiles = 0;
            const failRe = /generation\\s+failed|couldn.?t\\s+generate|could\\s+not\\s+generate|unable\\s+to\\s+generate|cannot\\s+generate|failed\\s+to\\s+generate|something\\s+went\\s+wrong|violates|content\\s+policy|prompt.{0,40}(?:too\\s+long|character\\s+limit|max(?:imum)?\\s+length)|n[aã]o\\s+foi\\s+poss[ií]vel\\s+gerar|falha\\s+ao\\s+gerar|algo\\s+deu\\s+errado/i;
            const progressRe = /\\b\\d{1,3}%\\b|\\bgenerating\\b|\\bin\\s+queue\\b|\\bqueued\\b|\\brendering\\b|\\bcreating\\b|\\bprocessing\\b|\\bpending\\b|\\bgerando\\b|\\bna\\s+fila\\b|\\bprocessando\\b/i;
            const statusProgressRe = /^(?:\\d{1,3}%|(?:generating|in\\s+queue|queued|rendering|creating|processing|pending|starting|gerando|na\\s+fila|processando)(?:\\s*[.\\u2026]+|\\s+\\d{1,3}%)?)$/i;
            const statusExcludedCss = "figcaption, [contenteditable], [class*='prompt' i], [class*='caption' i]";
            const extractImgIds = (tileEl) => {
                const ids = [];
                const imgs = typeof tileEl.querySelectorAll === "function" ? [...tileEl.querySelectorAll("img")] : [];
                for (const img of imgs) {
                    const attrId = typeof img.getAttribute === "function" ? String(img.getAttribute("data-media-id") || "").trim() : "";
                    const src = String(img.src || "");
                    const urlId = /flow-content\\.google\\/image\\/([0-9a-f-]+)/i.exec(src)?.[1]
                        || /[?&]name=([0-9a-f-]+)/i.exec(src)?.[1]
                        || "";
                    if (attrId) ids.push(attrId.toLowerCase());
                    if (urlId) ids.push(urlId.toLowerCase());
                }
                return ids;
            };
            const readStatusTexts = (tileEl) => {
                const out = [];
                if (typeof document.createTreeWalker !== "function") return out;
                const walker = document.createTreeWalker(tileEl, NodeFilter.SHOW_TEXT);
                for (let node = walker.nextNode(); node; node = walker.nextNode()) {
                    const txt = String(node.textContent || "").trim();
                    if (!txt || txt.length > 64) continue;
                    const parent = node.parentElement;
                    if (parent && typeof parent.closest === "function" && parent.closest(statusExcludedCss)) continue;
                    out.push(txt);
                }
                return out;
            };
            const candidateTiles = [];
            for (const el of containers) {
                if (el.closest("flow-prompt-box, [role='dialog'], [role='menu']")) continue;
                const rect = el.getBoundingClientRect();
                if (rect.width < 20 || rect.height < 20) continue;
                if (rect.bottom <= -200 || rect.top >= viewportH + 600) continue;
                candidateTiles.push({ el, top: rect.top, left: rect.left });
            }
            candidateTiles.sort((a, b) => Math.round(a.top) - Math.round(b.top) || a.left - b.left);
            const topTiles = candidateTiles.slice(0, 16);
            visibleTiles = topTiles.length;
            for (const { el } of topTiles) {
                const hasResultImg = el.querySelector("img[src^='http'], video") !== null;
                const hasReadyVideo = el.querySelector("video") !== null;
                const hasProgressEl = el.querySelector("[role='progressbar'], progress, mat-spinner, mat-progress-spinner, mat-progress-bar, [aria-busy='true'], [class*='spinner' i], [class*='progress-ring' i], [class*='progress-bar' i]") !== null;
                const text = (el.innerText || "").trim();
                const tileIds = extractImgIds(el);
                const isKnownCompletedTile = tileIds.some((id) => knownSet.has(id));
                const statusTexts = readStatusTexts(el);
                const hasStatusProgress = !hasReadyVideo && !isKnownCompletedTile && statusTexts.some((t) => statusProgressRe.test(t));
                const hasStatusFailure = !hasReadyVideo && !hasProgressEl && !hasStatusProgress && statusTexts.some((t) => failRe.test(t));
                const hasProgressText = (!hasResultImg && progressRe.test(text)) || hasStatusProgress;
                if ((!hasResultImg && !hasProgressEl && failRe.test(text)) || hasStatusFailure) {
                    failedTileCount += 1;
                } else if (hasProgressEl || hasProgressText) {
                    inProgressCount += 1;
                }
            }
            const globalSpinners = [...document.querySelectorAll("[role='progressbar'], progress, mat-spinner, mat-progress-spinner, mat-progress-bar, [aria-busy='true']")];
            for (const sp of globalSpinners) {
                if (sp.closest("flow-prompt-box, [role='dialog'], [role='menu']")) continue;
                const rect = sp.getBoundingClientRect();
                if (rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.top < viewportH) {
                    inProgressCount += 1;
                    break;
                }
            }
            return { inProgressCount, failedTileCount, visibleTiles };
        }, knownIds);
    } catch {
        return null;
    }
}
/** Records what is on the page before submitting, so only new results and banners count. */
export async function snapshotResults(page, type) {
    const failure = await readFailure(page);
    const ids = new Set((await readResults(page, type)).map((r) => r.id));
    const liveness = await readGridLiveness(page, ids);
    return {
        ids,
        failures: new Set(failure ? [failure.code] : []),
        failedTiles: liveness?.failedTileCount ?? 0,
        visibleTiles: liveness?.visibleTiles ?? 0,
    };
}
/**
 * Polls until the first \`count\` results of the grid are all new; throws on a failure banner, new failed grid tile,
 * silent non-start (zero active generation cards for the grace window), or timeout. While a card is genuinely rendering
 * in Flow (\`inProgressCount > 0\`), waits without artificial cutoff.
 */
export async function waitForResults(page, type, before, count, timeoutMs = DEFAULT_TIMEOUT_MS[type]) {
    let deadline = Date.now() + timeoutMs;
    const isVideo = type === "video";
    const defaultNoStartMs = isVideo ? 15 * 60_000 : 150_000;
    const defaultDisappearedMs = isVideo ? 20 * 60_000 : 240_000;
    const envNoStartRaw = isVideo
        ? (process.env.ATLAS_FLOWPILOT_VIDEO_NO_START_GRACE_MS ?? process.env.ATLAS_FLOWPILOT_NO_START_GRACE_MS)
        : process.env.ATLAS_FLOWPILOT_NO_START_GRACE_MS;
    const envDisappearedRaw = isVideo
        ? (process.env.ATLAS_FLOWPILOT_VIDEO_DISAPPEARED_GRACE_MS ?? process.env.ATLAS_FLOWPILOT_DISAPPEARED_GRACE_MS)
        : process.env.ATLAS_FLOWPILOT_DISAPPEARED_GRACE_MS;
    const minNoStartMs = process.env.VITEST === "true" ? 100 : (isVideo ? 60_000 : 30_000);
    const minDisappearedMs = process.env.VITEST === "true" ? 100 : (isVideo ? 120_000 : 60_000);
    const noStartGraceMs = Math.max(minNoStartMs, Number(envNoStartRaw ?? String(defaultNoStartMs)) || defaultNoStartMs);
    const disappearedGraceMs = Math.max(minDisappearedMs, Number(envDisappearedRaw ?? String(defaultDisappearedMs)) || defaultDisappearedMs);
    const activeExtendMs = Math.max(disappearedGraceMs, 180_000);
    const isFreshResult = (r) => {
        const id = String(r?.id || "");
        const mid = String(r?.mediaId || "");
        if (id && (before.ids.has(id) || before.ids.has(id.toLowerCase()))) return false;
        if (mid && (before.ids.has(mid) || before.ids.has(mid.toLowerCase()))) return false;
        return true;
    };
    let sawActiveGeneration = false;
    let idleSinceMs = null;
    let pollIdx = 0;
    while (Date.now() < deadline) {
        const top = (await readResults(page, type)).slice(0, count);
        if (top.length === count && top.every(isFreshResult))
            return top;
        const failure = await readFailure(page);
        if (failure && !before.failures.has(failure.code)) {
            throw new FlowPilotError(failure.code, failure.key);
        }
        pollIdx += 1;
        if (pollIdx === 1 || pollIdx % 4 === 0) {
            const liveness = await readGridLiveness(page, before?.ids);
            if (liveness) {
                if (liveness.failedTileCount > (before.failedTiles ?? 0)) {
                    throw new FlowPilotError("generation_failed", "flow.gen.failed");
                }
                const hasActivity = liveness.inProgressCount > 0;
                if (hasActivity) {
                    sawActiveGeneration = true;
                    idleSinceMs = null;
                    // EXT-FLOW-TIMEOUT-01: enquanto o Google Flow confirmar geração ativa/na fila no grid,
                    // renova o prazo e pulsa atividade na raia para nunca abortar geração válida por tempo fixo.
                    deadline = Math.max(deadline, Date.now() + activeExtendMs);
                    try { globalThis.__atlasTouchActiveFlowJob?.(); } catch { /* noop */ }
                } else {
                    if (idleSinceMs === null) idleSinceMs = Date.now();
                    const idleMs = Date.now() - idleSinceMs;
                    const limitMs = sawActiveGeneration ? disappearedGraceMs : noStartGraceMs;
                    if (idleMs >= limitMs) {
                        const finalTop = (await readResults(page, type)).slice(0, count);
                        if (finalTop.length === count && finalTop.every(isFreshResult))
                            return finalTop;
                        const finalFailure = await readFailure(page);
                        if (finalFailure && !before.failures.has(finalFailure.code)) {
                            throw new FlowPilotError(finalFailure.code, finalFailure.key);
                        }
                        throw new FlowPilotError("generation_timeout", "flow.gen.timeout", {
                            minutes: Math.max(1, Math.round(limitMs / 60_000)),
                        });
                    }
                }
            } else {
                idleSinceMs = null;
            }
        }
        await page.waitForTimeout(POLL_MS);
    }
    throw new FlowPilotError("generation_timeout", "flow.gen.timeout", {
        minutes: Math.round(timeoutMs / 60_000),
    });
}`

const HTTP_SEND_SNIPPET = `function send(res, status, body) {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
}`

const HTTP_WRITE_HEAD_INLINE_SNIPPET = `res.writeHead(status, { "content-type": "application/json" });`

const HTTP_HEALTH_SNIPPET = `        if (is("GET", 1, "health"))
            return send(res, 200, { ok: true, version: deps.version });`

function recordRuleOutcome(moduleName: string, ruleId: string, matched: boolean): void {
  if (matched) {
    runtimeState.patchedModules.add(moduleName)
    runtimeState.appliedRules.add(ruleId)
    runtimeState.unmatchedRules.delete(ruleId)
  } else {
    runtimeState.unmatchedRules.add(ruleId)
  }
  // Os hooks `load` rodam em thread separada: reporta à thread principal (onde o `/health` responde).
  try {
    reportPort?.postMessage({ moduleName, ruleId, matched })
  } catch {
    /* telemetria nunca interrompe o carregamento do módulo */
  }
}

let reportPort: { postMessage: (message: unknown) => void } | null = null

/** Chamado pelo Node (`module.register(..., { data })`) na thread dos hooks. */
export function initialize(data?: { port?: { postMessage: (message: unknown) => void } }): void {
  reportPort = data?.port ?? null
}

export function transformFlowPilotModuleSource(url: string, source: string): string {
  const normalizedUrl = url.replace(/\\/g, '/')
  const normalizedLf = source.replace(/\r\n/g, '\n')

  if (normalizedUrl.endsWith('/dist/flow/selectors.js')) {
    let next = normalizedLf
    const hasLegacyIngredientRe = next.includes('name: /ingredient/i')
    const hasV015IngredientRe = next.includes('name: /ingredient$/i')
    recordRuleOutcome(
      'selectors.js',
      'selectors.ingredientChipsNoPlusCollision',
      hasLegacyIngredientRe || hasV015IngredientRe,
    )
    if (hasLegacyIngredientRe) {
      next = next.replace(
        'name: /ingredient/i',
        'name: /^(?!add\\s+ingredients?\\b).*(?:ingredient|remove\\s+(?:reference|image|asset|media))/i',
      )
    }
    // Google Flow passou a servir miniaturas de ingredientes em /asb/... com class="chip-image" e alt="Ingredient image".
    const attachedRefLegacy =
      'flow-prompt-box img[src*="flow-content.google/image/"], flow-prompt-box img[alt="Character ingredient image"]'
    const attachedRefPatched =
      'flow-prompt-box img[src*="flow-content.google/image/"], flow-prompt-box img[src*="/asb/"], flow-prompt-box img.chip-image, flow-prompt-box img[alt="Ingredient image"], flow-prompt-box img[alt="Character ingredient image"]'
    if (next.includes(attachedRefLegacy)) {
      next = next.replace(attachedRefLegacy, attachedRefPatched)
    } else if (
      next.includes('flow-prompt-box img[src*="flow-content.google/image/"]') &&
      !next.includes('flow-prompt-box img.chip-image')
    ) {
      next = next.replace(
        'flow-prompt-box img[src*="flow-content.google/image/"]',
        'flow-prompt-box img[src*="flow-content.google/image/"], flow-prompt-box img[src*="/asb/"], flow-prompt-box img.chip-image, flow-prompt-box img[alt="Ingredient image"]',
      )
    }
    if (ruleEnabled('selectors.agentToggleFlowAgentLabel')) {
      const hasAgentToggle = next.includes(AGENT_TOGGLE_LOCATE_SNIPPET)
      recordRuleOutcome('selectors.js', 'selectors.agentToggleFlowAgentLabel', hasAgentToggle)
      if (hasAgentToggle) next = next.replace(AGENT_TOGGLE_LOCATE_SNIPPET, AGENT_TOGGLE_LOCATE_PATCHED)
      // Seletores resilientes multi-fallback (ativos na revisão selector-v6+)
      for (const [target, replacement] of RESILIENT_SELECTOR_REPLACEMENTS) {
        if (next.includes(target)) {
          next = next.replace(target, () => replacement)
        }
      }
      if (ruleEnabled('selectors.modelDropdownNoAspectRatioCollision') && next.includes('modelDropdown:')) {
        const matchedModelDropdown = next.includes('button[aria-label="Select model family"]')
        recordRuleOutcome(
          'selectors.js',
          'selectors.modelDropdownNoAspectRatioCollision',
          matchedModelDropdown,
        )
      }
    }
    if (next.includes(SELECTORS_FAILURE_PATTERNS_SNIPPET)) {
      next = next.replace(SELECTORS_FAILURE_PATTERNS_SNIPPET, () => SELECTORS_FAILURE_PATTERNS_PATCHED)
    }
    return next === normalizedLf && !hasLegacyIngredientRe ? source : next
  }

  if (normalizedUrl.endsWith('/dist/flow/settings-read.js')) {
    let next = normalizedLf
    if (next.includes(SETTINGS_READ_OPEN_SNIPPET)) {
      next = next.replace(SETTINGS_READ_OPEN_SNIPPET, SETTINGS_READ_OPEN_PATCHED)
    }
    if (next.includes(SETTINGS_READ_MODEL_MENU_SNIPPET)) {
      next = next.replace(SETTINGS_READ_MODEL_MENU_SNIPPET, SETTINGS_READ_MODEL_MENU_PATCHED)
    }
    return next === normalizedLf ? source : next
  }

  if (normalizedUrl.endsWith('/dist/flow/selftest.js')) {
    let next = normalizedLf
    if (next.includes(SELFTEST_WAIT_VISIBLE_SNIPPET)) {
      next = next.replace(SELFTEST_WAIT_VISIBLE_SNIPPET, SELFTEST_WAIT_VISIBLE_PATCHED)
    }
    next = next.replace(
      'await ingredients.or(start).first().waitFor({ state: "visible", timeout: 5000 });',
      'await ingredients.or(start).first().waitFor({ state: "visible", timeout: 10_000 });',
    )
    if (next.includes(SELFTEST_CREDIT_LINE_SNIPPET)) {
      next = next.replace(SELFTEST_CREDIT_LINE_SNIPPET, SELFTEST_CREDIT_LINE_PATCHED)
    }
    if (next.includes(SELFTEST_MODEL_MENU_SNIPPET)) {
      next = next.replace(SELFTEST_MODEL_MENU_SNIPPET, () => SELFTEST_MODEL_MENU_PATCHED)
    }
    return next === normalizedLf ? source : next
  }

  if (normalizedUrl.endsWith('/dist/flow/media.js')) {
    let next = normalizedLf
    if (next.includes(MEDIA_WALK_RAIL_SNIPPET)) {
      next = next.replace(MEDIA_WALK_RAIL_SNIPPET, MEDIA_WALK_RAIL_PATCHED)
    }
    if (next.includes(MEDIA_LOOP_BODY_SNIPPET)) {
      next = next.replace(MEDIA_LOOP_BODY_SNIPPET, MEDIA_LOOP_BODY_PATCHED)
    }
    if (next.includes(MEDIA_RAIL_LOOP_BREAK_SNIPPET)) {
      next = next.replace(MEDIA_RAIL_LOOP_BREAK_SNIPPET, MEDIA_RAIL_LOOP_BREAK_PATCHED)
    }
    return next === normalizedLf ? source : next
  }

  if (normalizedUrl.endsWith('/dist/flow/settings-apply.js')) {
    let next = normalizedLf
    if (ruleEnabled('settingsApply.ensureClassicComposerFailClosed')) {
      const hasEnsure = next.includes(ENSURE_CLASSIC_SNIPPET)
      recordRuleOutcome('settings-apply.js', 'settingsApply.ensureClassicComposerFailClosed', hasEnsure)
      const useV7DisableAgent = ruleEnabled('settingsApply.disableNewFlowAgentInSettings')
      if (useV7DisableAgent) {
        recordRuleOutcome('settings-apply.js', 'settingsApply.disableNewFlowAgentInSettings', hasEnsure)
      }
      if (hasEnsure) {
        next = next.replace(ENSURE_CLASSIC_SNIPPET, () =>
          useV7DisableAgent ? ENSURE_CLASSIC_V7_PATCHED : ENSURE_CLASSIC_PATCHED,
        )
      }
    }
    if (next.includes(SETTINGS_APPLY_BEFORE_SNAPSHOT_SNIPPET)) {
      next = next.replace(SETTINGS_APPLY_BEFORE_SNAPSHOT_SNIPPET, () => SETTINGS_APPLY_BEFORE_SNAPSHOT_PATCHED)
    }
    if (next.includes(SETTINGS_APPLY_PICK_SNIPPET)) {
      next = next.replace(SETTINGS_APPLY_PICK_SNIPPET, () => SETTINGS_APPLY_PICK_PATCHED)
    }
    if (next.includes(SETTINGS_APPLY_CREDIT_LINE_SNIPPET)) {
      next = next.replace(SETTINGS_APPLY_CREDIT_LINE_SNIPPET, () => SETTINGS_APPLY_CREDIT_LINE_PATCHED)
    }
    if (
      ruleEnabled('settingsApply.aspectRatioMenuDropdown') &&
      next.includes('export async function applySettings')
    ) {
      const hasRatioBlock = next.includes(SETTINGS_APPLY_RATIO_SNIPPET)
      recordRuleOutcome('settings-apply.js', 'settingsApply.aspectRatioMenuDropdown', hasRatioBlock)
      if (hasRatioBlock) {
        next = next.replace(SETTINGS_APPLY_RATIO_SNIPPET, () => SETTINGS_APPLY_RATIO_PATCHED)
      }
    }
    return next === normalizedLf ? source : next
  }

  if (normalizedUrl.endsWith('/dist/flow/prompt.js')) {
    if (!ruleEnabled('prompt.verifiedSingleInput')) return source
    const fast = patchFastPrompt(normalizedLf)
    // Optimization is optional: retain upstream behavior when the export changes.
    if (fast.matched) recordRuleOutcome('prompt.js', 'prompt.verifiedSingleInput', true)
    return fast.matched ? fast.source : source
  }

  if (normalizedUrl.endsWith('/dist/flow/submit.js')) {
    let next = normalizedLf
    if (next.includes('import { clickRobust } from "./overlays.js";')) {
      next = next.replace(
        'import { clickRobust } from "./overlays.js";',
        'import { clickRobust, dismissOverlays } from "./overlays.js";',
      )
    }
    if (next.includes(SUBMIT_GENERATION_SNIPPET)) {
      next = next.replace(SUBMIT_GENERATION_SNIPPET, () => SUBMIT_GENERATION_PATCHED)
    }
    return next === normalizedLf ? source : next
  }

  if (normalizedUrl.endsWith('/dist/flow/models.js')) {
    if (!ruleEnabled('models.aspectRatioMenuDiscovery')) return source
    let next = normalizedLf
    if (next.includes(MODELS_READ_CREDITS_SNIPPET)) {
      next = next.replace(MODELS_READ_CREDITS_SNIPPET, () => MODELS_READ_CREDITS_PATCHED)
    }
    const hasRatiosAvailable = next.includes(MODELS_RATIOS_AVAILABLE_SNIPPET)
    recordRuleOutcome('models.js', 'models.aspectRatioMenuDiscovery', hasRatiosAvailable)
    if (hasRatiosAvailable) {
      next = next.replace(MODELS_RATIOS_AVAILABLE_SNIPPET, () => MODELS_RATIOS_AVAILABLE_PATCHED)
    }
    return next === normalizedLf ? source : next
  }

  if (normalizedUrl.endsWith('/dist/flow/real-driver.js')) {
    let next = normalizedLf
    if (ruleEnabled('realDriver.stabilizeGridAfterReferenceUpload')) {
      const hasSnapshot = next.includes(REAL_DRIVER_SNAPSHOT_SNIPPET)
      recordRuleOutcome('real-driver.js', 'realDriver.stabilizeGridAfterReferenceUpload', hasSnapshot)
      if (hasSnapshot) {
        next = next.replace(REAL_DRIVER_SNAPSHOT_SNIPPET, REAL_DRIVER_SNAPSHOT_PATCHED)
      }
    }
    if (next.includes(REAL_DRIVER_LIST_MEDIA_SNIPPET)) {
      next = next.replace(REAL_DRIVER_LIST_MEDIA_SNIPPET, REAL_DRIVER_LIST_MEDIA_PATCHED)
    }
    if (ruleEnabled('realDriver.projectLanesConcurrency')) {
      const lanes = applyRealDriverConcurrencyPatch(next)
      recordRuleOutcome('real-driver.js', 'realDriver.projectLanesConcurrency', lanes.matched)
      next = lanes.source
    }
    return next === normalizedLf ? source : next
  }

  if (normalizedUrl.endsWith('/dist/flow/results.js')) {
    let next = normalizedLf
    if (next.includes('const POLL_MS = 1500;')) {
      next = next.replace('const POLL_MS = 1500;', 'const POLL_MS = 500;')
    }
    const defaultTimeoutRe = /const DEFAULT_TIMEOUT_MS = \{[^}]+\};/
    if (defaultTimeoutRe.test(next)) {
      next = next.replace(
        defaultTimeoutRe,
        'const DEFAULT_TIMEOUT_MS = { video: Number.POSITIVE_INFINITY, image: Number.POSITIVE_INFINITY };',
      )
    }
    if (next.includes(RESULTS_SNAPSHOT_AND_WAIT_SNIPPET)) {
      next = next.replace(RESULTS_SNAPSHOT_AND_WAIT_SNIPPET, () => RESULTS_SNAPSHOT_AND_WAIT_PATCHED)
    }
    return next === normalizedLf ? source : next
  }

  if (normalizedUrl.endsWith('/dist/flow/navigation.js')) {
    let next = normalizedLf
    if (next.includes('import { clickRobust } from "./overlays.js";')) {
      next = next.replace(
        'import { clickRobust } from "./overlays.js";',
        'import { clickRobust, dismissOverlays } from "./overlays.js";',
      )
    }
    if (ruleEnabled('navigation.openHomeProjectsTab')) {
      const hasOpenHome = next.includes(NAVIGATION_OPEN_HOME_SNIPPET)
      recordRuleOutcome('navigation.js', 'navigation.openHomeProjectsTab', hasOpenHome)
      if (hasOpenHome) {
        next = next.replace(NAVIGATION_OPEN_HOME_SNIPPET, () => NAVIGATION_OPEN_HOME_PATCHED)
      }
    }
    const waitForProjectSnippet = `async function waitForProject(page) {
    await page.waitForURL(PROJECT_PATH_RE, { timeout: 20000 }).catch(() => undefined);
    await selectors.promptBox
        .locate(page)
        .first()
        .waitFor({ state: "visible", timeout: 20000 })
        .catch(() => undefined);
    const id = projectIdFromHref(page.url(), page.url());
    if (!id)
        throw new FlowPilotError("project_not_opened", "flow.nav.projectNotOpened");
    return id;
}`
    const waitForProjectPatched = `async function waitForProject(page) {
    await page.waitForURL(PROJECT_PATH_RE, { timeout: 30000 }).catch(() => undefined);
    let readyLocator = selectors.promptBox.locate(page).first();
    try {
        readyLocator = readyLocator.or(page.locator("flow-creative-agent-prompt-box").first());
    } catch { /* ignore minimal mock */ }
    try {
        readyLocator = readyLocator.or(selectors.agentToggle.locate(page).first());
    } catch { /* ignore minimal mock */ }
    await readyLocator
        .first()
        .waitFor({ state: "visible", timeout: 30000 })
        .catch(() => undefined);
    const id = projectIdFromHref(page.url(), page.url());
    if (!id)
        throw new FlowPilotError("project_not_opened", "flow.nav.projectNotOpened");
    return id;
}`
    if (next.includes(waitForProjectSnippet)) {
      next = next.replace(waitForProjectSnippet, () => waitForProjectPatched)
    }
    const openProjectSnippet = `export async function openProject(page, nameOrId) {
    await openHome(page);
    const cards = await readCards(page);
    const wanted = nameOrId.trim().toLowerCase();
    const card = cards.find((c) => c.id === nameOrId.trim()) ??
        cards.find((c) => c.name.toLowerCase() === wanted) ??
        cards.find((c) => c.name.toLowerCase().includes(wanted));
    if (!card) {
        throw new FlowPilotError("project_not_found", "flow.nav.projectNotFound", {
            project: nameOrId,
        });
    }
    await page.goto(new URL(card.href, page.url()).toString(), { waitUntil: "domcontentloaded" });
    return { id: await waitForProject(page), name: card.name };
}`
    const openProjectPatched = `export async function openProject(page, nameOrId) {
    const clean = String(nameOrId ?? "").trim();
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(clean);
    const checkSignedOut = async () => {
        if (/accounts\\.google\\.com/i.test(String(page.url?.() || ""))) {
            throw new FlowPilotError("signed_out", "flow.driver.notSignedIn");
        }
        const signInVis = await selectors.signInButton.locate(page).first().isVisible().catch(() => false);
        if (signInVis) {
            throw new FlowPilotError("signed_out", "flow.driver.notSignedIn");
        }
    };
    // Navegação direta por UUID: elimina erro falso "project_not_found" quando a Home virtualizada
    // do Google Flow mostra apenas os 21 primeiros cards e economiza 5–10s em toda abertura de aba.
    if (isUuid) {
        const currentId = projectIdFromHref(page.url(), page.url());
        if (currentId && currentId.toLowerCase() === clean.toLowerCase()) {
            const promptReady = await selectors.promptBox.locate(page).first().isVisible().catch(() => false);
            if (promptReady) {
                const titleInput = selectors.projectTitle.locate(page).first();
                const existingName = (await titleInput.inputValue({ timeout: 800 }).catch(() => "")) || clean;
                return { id: currentId, name: existingName };
            }
        }
        const targetUrl = \`https://flow.google.com/project/\${clean}?hl=en\`;
        for (let navAttempt = 1; navAttempt <= 2; navAttempt += 1) {
            if (navAttempt > 1) {
                await page.bringToFront?.().catch(() => undefined);
                await page.waitForTimeout?.(800)?.catch?.(() => undefined);
            }
            try {
                await page.goto(targetUrl, { waitUntil: "domcontentloaded", timeout: 45000 });
            } catch (navErr) {
                if (navAttempt >= 2) throw navErr;
                continue;
            }
            await checkSignedOut();
            const openedId = await waitForProject(page).catch(() => null);
            if (openedId && openedId.toLowerCase() === clean.toLowerCase()) {
                const titleInput = selectors.projectTitle.locate(page).first();
                const resolvedName = (await titleInput.inputValue({ timeout: 1200 }).catch(() => "")) || clean;
                return { id: openedId, name: resolvedName };
            }
            // Se continuamos na URL do projeto mas a hidratação demorou, recarrega 1x antes de desistir
            const stillOnUuid = projectIdFromHref(page.url(), page.url());
            if (!stillOnUuid || stillOnUuid.toLowerCase() !== clean.toLowerCase()) {
                break;
            }
        }
    }
    await openHome(page);
    await checkSignedOut();
    const cards = await readCards(page);
    const wanted = clean.toLowerCase();
    const card = cards.find((c) => c.id === clean) ??
        cards.find((c) => c.name.toLowerCase() === wanted) ??
        cards.find((c) => c.name.toLowerCase().includes(wanted));
    if (!card) {
        await checkSignedOut();
        throw new FlowPilotError("project_not_found", "flow.nav.projectNotFound", {
            project: nameOrId,
        });
    }
    await page.goto(new URL(card.href, page.url()).toString(), { waitUntil: "domcontentloaded", timeout: 45000 });
    return { id: await waitForProject(page), name: card.name };
}`
    if (next.includes(openProjectSnippet)) {
      next = next.replace(openProjectSnippet, () => openProjectPatched)
    }
    const createProjectSnippet = `export async function createProject(page, name) {
    await clickRobust(selectors.newProjectButton.locate(page));
    const id = await waitForProject(page);
    if (name !== undefined) {
        const title = selectors.projectTitle.locate(page).first();
        await title.fill(name);
        await title.press("Enter");
        // Flow puts the saved name in the tab title.
        const saved = await page
            .waitForFunction((wanted) => document.title.endsWith(\` - \${wanted}\`), name, {
            timeout: 10000,
        })
            .then(() => true, () => false);
        if (!saved)
            throw new FlowPilotError("project_not_renamed", "flow.nav.projectNotRenamed", { name });
    }
    return id;
}`
    const createProjectPatched = `export async function createProject(page, name) {
    await page.bringToFront?.().catch(() => undefined);
    await dismissOverlays(page).catch(() => undefined);
    if (typeof __atlasEnsureHomeProjectsTab === "function") {
        await __atlasEnsureHomeProjectsTab(page).catch(() => false);
    }
    await clickRobust(selectors.newProjectButton.locate(page));
    const id = await waitForProject(page);
    if (name !== undefined && String(name).trim().length > 0) {
        const cleanName = String(name).trim();
        await page.bringToFront?.().catch(() => undefined);
        await dismissOverlays(page).catch(() => undefined);
        const title = selectors.projectTitle.locate(page).first();
        await title.waitFor({ state: "attached", timeout: 15000 }).catch(() => undefined);
        let renamed = false;
        for (let attempt = 1; attempt <= 2 && !renamed; attempt += 1) {
            if (attempt > 1) {
                await page.bringToFront?.().catch(() => undefined);
                await dismissOverlays(page).catch(() => undefined);
                await page.waitForTimeout?.(400)?.catch?.(() => undefined);
            }
            try {
                await clickRobust(title, { readyTimeoutMs: 4000, primaryTimeoutMs: 4000, forceTimeoutMs: 2500 }).catch(() => undefined);
                await title.fill(cleanName, { timeout: 10000 });
            } catch {
                // Fallback quando o input Angular recusa fill() direto mas aceita foco + teclado
                try {
                    await title.focus?.({ timeout: 3000 })?.catch?.(() => undefined);
                    await page.keyboard?.press?.(process.platform === "darwin" ? "Meta+A" : "Control+A").catch(() => undefined);
                    await page.keyboard?.press?.("Backspace").catch(() => undefined);
                    if (typeof page.keyboard?.insertText === "function") {
                        await page.keyboard.insertText(cleanName);
                    }
                } catch {
                    /* segue para verificação */
                }
            }
            await title.press("Enter", { timeout: 4000 }).catch(() => page.keyboard?.press?.("Enter").catch(() => undefined));
            const titleMatched = await page
                .waitForFunction((wanted) => document.title.endsWith(\` - \${wanted}\`) || document.title.includes(wanted), cleanName, {
                    timeout: 6000,
                })
                .then(() => true, () => false);
            if (titleMatched) {
                renamed = true;
                break;
            }
            const curVal = ((await title.inputValue({ timeout: 1500 }).catch(() => "")) ?? "").trim();
            if (curVal && curVal.toLowerCase() === cleanName.toLowerCase()) {
                renamed = true;
                break;
            }
        }
        // Nunca descarta nem orfana um projeto já criado no Google Flow apenas por atraso cosmético no título.
    }
    return id;
}`
    if (next.includes(createProjectSnippet)) {
      next = next.replace(createProjectSnippet, () => createProjectPatched)
    }
    return next === normalizedLf ? source : next
  }

  if (normalizedUrl.endsWith('/dist/flow/download.js')) {
    let next = normalizedLf
    const dlMediaGotoTarget = `    await page.goto(mediaUrl(project.id, mediaId), { waitUntil: "domcontentloaded" });`
    const dlMediaGotoPatched = `    for (let __atlasGotoTry = 1; __atlasGotoTry <= 2; __atlasGotoTry += 1) {
        try {
            await page.goto(mediaUrl(project.id, mediaId), { waitUntil: "domcontentloaded", timeout: 45000 });
            break;
        } catch (err) {
            if (__atlasGotoTry >= 2) throw err;
            await page.waitForTimeout?.(800)?.catch?.(() => undefined);
        }
    }`
    if (next.includes(dlMediaGotoTarget)) {
      next = next.replace(dlMediaGotoTarget, () => dlMediaGotoPatched)
    }
    const saveTierTarget = `    const target = items.nth(choice.index);
    const [download] = await Promise.all([
        page.waitForEvent("download", { timeout: 180000 }),
        // Flow ignores a mouse click on the upscaled items; the keyboard selects every item.
        target.focus().then(() => page.keyboard.press("Enter")),
    ]);`
    const saveTierPatched = `    const target = items.nth(choice.index);
    await (globalThis.__atlasFlowPilotFocusGuard?.bringToFrontForViewer
        ? globalThis.__atlasFlowPilotFocusGuard.bringToFrontForViewer(page)
        : page.bringToFront?.().catch(() => undefined));
    const __atlasDlWaitTimeoutMs = type === "video" ? 0 : 180_000;
    const [download] = await Promise.all([
        page.waitForEvent("download", { timeout: __atlasDlWaitTimeoutMs }),
        // Flow ignores a mouse click on the upscaled items; the keyboard selects every item.
        target.focus()
            .then(() => page.keyboard.press("Enter"))
            .then(() => page.waitForTimeout?.(250).catch(() => undefined))
            .finally(() => {
                globalThis.__atlasFlowPilotFocusGuard?.releaseEarlyViewerFocus?.();
            }),
    ]);`
    const free1080GuardEnabled = ruleEnabled('download.verifyFree1080p')
    const free1080GuardMatched = next.includes(saveTierTarget)
    if (free1080GuardEnabled) {
      // Optional quality enhancement: do not disable ordinary generation on an upstream mismatch.
      // Only advertise the safety gate when the exact known saveTier code was matched.
      if (free1080GuardMatched) recordRuleOutcome('download.js', 'download.verifyFree1080p', true)
    }
    const free1080Guard = `    if (path.basename(path.dirname(basePath)).startsWith("atlas-flow-free1080-")) {
        const label = ((await target.innerText({ timeout: 2000 }).catch(() => "")) || "").trim().replace(/\\s+/g, " ").toLowerCase();
        const freeEnhanced = /^1080p (?:enhanced|aprimorada|aprimorado)(?: (?:0 credits?|0 cr[eé]ditos?))?$/.test(label);
        const enabled = await target.isEnabled().catch(() => false);
        const visible = await target.isVisible().catch(() => false);
        if (type !== "video" || upscale !== "1080p" || !freeEnhanced || !enabled || !visible) {
            throw new FlowPilotError("upscale_unavailable", "Automatic 1080p requires an available zero-credit Enhanced download");
        }
    }`
    if (next.includes(saveTierTarget)) {
      next = next.replace(saveTierTarget, () => free1080GuardEnabled
        ? saveTierPatched.replace('    const target = items.nth(choice.index);', '    const target = items.nth(choice.index);\n' + free1080Guard)
        : saveTierPatched)
    } else if (next.includes('page.waitForEvent("download", { timeout: 180000 })')) {
      next = next.replace(
        'page.waitForEvent("download", { timeout: 180000 })',
        'page.waitForEvent("download", { timeout: type === "video" ? 0 : 180_000 })',
      )
    }
    const saveFromViewerTarget = `    await clickRobust(selectors.downloadMediaButton.locate(page).first());`
    const saveFromViewerPatched = `    await (globalThis.__atlasFlowPilotFocusGuard?.bringToFrontForViewer
        ? globalThis.__atlasFlowPilotFocusGuard.bringToFrontForViewer(page)
        : page.bringToFront?.().catch(() => undefined));
    await clickRobust(selectors.downloadMediaButton.locate(page).first());`
    if (next.includes(saveFromViewerTarget)) {
      next = next.replace(saveFromViewerTarget, () => saveFromViewerPatched)
    }
    return next === normalizedLf ? source : next
  }

  if (normalizedUrl.endsWith('/dist/browser/session.js')) {
    let next = normalizedLf
    const gotoWrapTarget = `        page.setDefaultTimeout(ACTION_TIMEOUT_MS);
        const goto = page.goto.bind(page);
        page.goto = (url, options) => goto(withEnglishUi(url), options);`
    const gotoWrapPatched = `        page.setDefaultTimeout(30000);
        if (typeof page.setDefaultNavigationTimeout === "function") page.setDefaultNavigationTimeout(45000);
        if (!page.__atlasEnglishGotoWrapped) {
            page.__atlasEnglishGotoWrapped = true;
            const goto = page.goto.bind(page);
            page.goto = (url, options) => goto(withEnglishUi(url), options);
        }`
    if (next.includes(gotoWrapTarget)) {
      next = next.replace(gotoWrapTarget, gotoWrapPatched)
    }
    return next === normalizedLf ? source : next
  }

  if (normalizedUrl.endsWith('/dist/core/service.js')) {
    let next = normalizedLf
    const idleTarget = 'const idleMs = options.idleMs ?? config.idleMinutes * 60_000;'
    if (next.includes(idleTarget)) {
      next = next.replace(idleTarget, 'const idleMs = options.idleMs ?? 0;')
    }
    return next === normalizedLf ? source : next
  }

  if (normalizedUrl.endsWith('/dist/core/jobs.js')) {
    let next = normalizedLf
    if (next.includes('export class JobStore {') && !next.includes('__atlasJobStoreCached')) {
      next += `
// ==== Atlas: cache write-through em memória para JobStore (elimina travamento de 4-5s no event loop em list()) ====
{
    const __atlasOrigGet = JobStore.prototype.get;
    const __atlasOrigSave = JobStore.prototype.save;
    const __atlasOrigList = JobStore.prototype.list;
    const __atlasEnsureState = (store) => {
        if (!store.__atlasCache) {
            store.__atlasCache = new Map();
            store.__atlasQueuedIds = new Set();
            store.__atlasSortedCache = null;
            store.__atlasWarmed = false;
            store.__atlasLastDirSyncMs = 0;
            store.__atlasJobStoreCached = true;
        }
    };
    const __atlasIndexJob = (store, job) => {
        if (!job || !job.id) return;
        __atlasEnsureState(store);
        const existed = store.__atlasCache.has(job.id);
        store.__atlasCache.set(job.id, job);
        if (job.status === "queued") store.__atlasQueuedIds.add(job.id);
        else store.__atlasQueuedIds.delete(job.id);
        if (!existed) {
            store.__atlasSortedCache = null;
        } else if (store.__atlasSortedCache) {
            const idx = store.__atlasSortedCache.findIndex((j) => j.id === job.id);
            if (idx >= 0) store.__atlasSortedCache[idx] = job;
            else store.__atlasSortedCache = null;
        }
    };
    const __atlasSyncDisk = (store, force = false) => {
        __atlasEnsureState(store);
        const now = Date.now();
        if (store.__atlasWarmed && !force && now - store.__atlasLastDirSyncMs < 15_000) return;
        store.__atlasLastDirSyncMs = now;
        let names;
        try {
            names = fs.readdirSync(store.dir);
        } catch {
            store.__atlasWarmed = true;
            return;
        }
        let addedAny = false;
        for (const name of names) {
            if (!name.endsWith(".json")) continue;
            const id = name.slice(0, -".json".length);
            if (store.__atlasCache.has(id)) continue;
            const parsed = __atlasOrigGet.call(store, id);
            if (parsed) {
                store.__atlasCache.set(id, parsed);
                if (parsed.status === "queued") store.__atlasQueuedIds.add(id);
                addedAny = true;
            }
        }
        if (addedAny) store.__atlasSortedCache = null;
        store.__atlasWarmed = true;
    };
    JobStore.prototype.save = function (job) {
        __atlasOrigSave.call(this, job);
        __atlasIndexJob(this, job);
    };
    JobStore.prototype.get = function (id) {
        __atlasEnsureState(this);
        const cached = this.__atlasCache.get(id);
        if (cached) return cached;
        const loaded = __atlasOrigGet.call(this, id);
        if (loaded) __atlasIndexJob(this, loaded);
        return loaded;
    };
    JobStore.prototype.list = function () {
        __atlasSyncDisk(this, false);
        if (!this.__atlasSortedCache) {
            this.__atlasSortedCache = [...this.__atlasCache.values()].sort((a, b) => (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));
        }
        return this.__atlasSortedCache.slice();
    };
    JobStore.prototype.listQueued = function () {
        __atlasSyncDisk(this, false);
        const out = [];
        for (const id of this.__atlasQueuedIds) {
            const job = this.__atlasCache.get(id);
            if (job && job.status === "queued") out.push(job);
            else this.__atlasQueuedIds.delete(id);
        }
        out.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
        return out;
    };
    JobStore.prototype.listFiltered = function (opts = {}) {
        __atlasSyncDisk(this, false);
        const status = typeof opts?.status === "string" ? opts.status.trim().toLowerCase() : "";
        const limit = Number.isFinite(Number(opts?.limit)) && Number(opts.limit) > 0 ? Math.floor(Number(opts.limit)) : 0;
        if (status === "queued") {
            const q = this.listQueued().reverse();
            return limit > 0 ? q.slice(0, limit) : q;
        }
        if (!this.__atlasSortedCache) {
            this.__atlasSortedCache = [...this.__atlasCache.values()].sort((a, b) => (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));
        }
        if (!status) {
            return limit > 0 ? this.__atlasSortedCache.slice(0, limit) : this.__atlasSortedCache.slice();
        }
        const out = [];
        for (const job of this.__atlasSortedCache) {
            if (String(job.status || "").toLowerCase() === status) {
                out.push(job);
                if (limit > 0 && out.length >= limit) break;
            }
        }
        return out;
    };
    void __atlasOrigList;
}
`
    }
    return next === normalizedLf ? source : next
  }

  if (normalizedUrl.endsWith('/dist/core/queue.js')) {
    if (!ruleEnabled('queue.laneScheduler')) return source
    const lanes = applyQueueConcurrencyPatch(normalizedLf)
    recordRuleOutcome('queue.js', 'queue.laneScheduler', lanes.matched)
    return lanes.source === normalizedLf ? source : lanes.source
  }

  if (normalizedUrl.endsWith('/dist/flow/references.js')) {
    let next = normalizedLf
    if (next.includes('import path from "node:path";') && !next.includes('__atlasCrypto')) {
      next = next.replace(
        'import path from "node:path";',
        'import path from "node:path";\nimport __atlasCrypto from "node:crypto";\nimport __atlasOs from "node:os";',
      )
    }
    const hasSetFiles = next.includes('await chooser.setFiles(file);')
    recordRuleOutcome('references.js', 'references.setFilesTimeout60s', hasSetFiles)
    if (hasSetFiles) {
      next = next.replaceAll(
        'await chooser.setFiles(file);',
        'await chooser.setFiles(file, { timeout: 60_000 });',
      )
    }

    const hasBeforeCount = next.includes(PICK_FRAME_BEFORE_COUNT_SNIPPET)
    const hasV015SearchFill = next.includes('await framePanelSearch(page)')
    recordRuleOutcome(
      'references.js',
      'references.clearSearchBeforeUploadCount',
      hasBeforeCount || hasV015SearchFill,
    )
    if (hasBeforeCount) {
      next = next.replace(PICK_FRAME_BEFORE_COUNT_SNIPPET, () => PICK_FRAME_BEFORE_COUNT_PATCHED)
    }

    const hasAutoAttach = next.includes(PICK_FRAME_AUTO_ATTACH_SNIPPET)
    const hasV015AutoAttach = next.includes('Selecting the asset usually attaches it')
    recordRuleOutcome(
      'references.js',
      'references.closePopoverOnAutoAttach',
      hasAutoAttach || hasV015AutoAttach,
    )
    if (hasAutoAttach) {
      next = next.replace(PICK_FRAME_AUTO_ATTACH_SNIPPET, () => PICK_FRAME_AUTO_ATTACH_PATCHED)
    }

    const hasClose = next.includes(PICK_FRAME_CLOSE_SNIPPET)
    recordRuleOutcome('references.js', 'references.closeMultiSelectPopoverFallback', hasClose)
    if (hasClose) {
      next = next.replace(PICK_FRAME_CLOSE_SNIPPET, () => PICK_FRAME_CLOSE_PATCHED)
    }

    if (next.includes(REFERENCES_ANSWER_RIGHTS_SNIPPET)) {
      next = next.replace(REFERENCES_ANSWER_RIGHTS_SNIPPET, () => REFERENCES_ANSWER_RIGHTS_PATCHED)
    }
    const strictUploadMatched = next.includes(UPLOAD_AND_CONFIRM_SNIPPET)
    if (strictUploadMatched) {
      next = next.replace(UPLOAD_AND_CONFIRM_SNIPPET, () => UPLOAD_AND_CONFIRM_PATCHED)
    }
    const strictPickMatched = next.includes(PICK_FRAME_FULL_SNIPPET)
    const batchMatched =
      strictPickMatched && strictUploadMatched &&
      next.includes(ADD_INGREDIENT_SNIPPET) && next.includes(ATTACH_REFS_FULL_SNIPPET) &&
      next.includes('function __atlasResolveVersionedRefFile(')
    const batchEnabled = batchMatched && ruleEnabled('references.verifiedBatchUpload')
    if (strictPickMatched) {
      next = next.replace(PICK_FRAME_FULL_SNIPPET, () =>
        batchEnabled ? PICK_FRAME_BATCH_PATCHED : PICK_FRAME_FULL_PATCHED,
      )
    }
    const strictAddMatched = next.includes(ADD_INGREDIENT_SNIPPET)
    if (strictAddMatched) {
      next = next.replace(ADD_INGREDIENT_SNIPPET, () => ADD_INGREDIENT_PATCHED)
    }
    const strictAttachMatched = next.includes(ATTACH_REFS_FULL_SNIPPET)
    if (strictAttachMatched) {
      next = next.replace(ATTACH_REFS_FULL_SNIPPET, () =>
        batchEnabled ? ATTACH_REFS_BATCH_PATCHED : ATTACH_REFS_FULL_PATCHED,
      )
    } else if (next.includes(ATTACH_REFS_POLL_SNIPPET)) {
      next = next.replace(ATTACH_REFS_POLL_SNIPPET, () => ATTACH_REFS_POLL_PATCHED)
    }
    if (
      ruleEnabled('references.strictIdentityAndPointerAttach') &&
      (normalizedLf.includes('async function pickFrame(') ||
        normalizedLf.includes('export async function attachReferences('))
    ) {
      recordRuleOutcome(
        'references.js',
        'references.strictIdentityAndPointerAttach',
        strictPickMatched && strictAttachMatched,
      )
    }
    if (ruleEnabled('references.verifiedBatchUpload') &&
        (normalizedLf.includes('async function pickFrame(') || normalizedLf.includes('export async function attachReferences('))) {
      recordRuleOutcome('references.js', 'references.verifiedBatchUpload', batchMatched)
    }
    if (ruleEnabled('references.reuseConfirmedOptions')) {
      const fast = patchFastReferenceLookup(next)
      if (fast.matched) {
        recordRuleOutcome('references.js', 'references.reuseConfirmedOptions', true)
        next = fast.source
      }
    }
    return next
  }

  if (normalizedUrl.endsWith('/dist/flow/overlays.js')) {
    let next = normalizedLf
    const clickRobustTarget = `export async function clickRobust(target) {
    await target
        .first()
        .click({ timeout: 4000 })
        .catch(() => target.first().click({ force: true, timeout: 2000 }));
}`
    const clickRobustPatched = `export async function clickRobust(target, opts = {}) {
    const loc = target.first();
    const readyTimeoutMs = Math.max(150, Number(opts?.readyTimeoutMs ?? process.env.ATLAS_FLOWPILOT_CLICK_READY_TIMEOUT_MS ?? "2500") || 2500);
    const primaryTimeoutMs = Math.max(200, Number(opts?.primaryTimeoutMs ?? process.env.ATLAS_FLOWPILOT_CLICK_PRIMARY_TIMEOUT_MS ?? "3000") || 3000);
    const forceTimeoutMs = Math.max(200, Number(opts?.forceTimeoutMs ?? process.env.ATLAS_FLOWPILOT_CLICK_FORCE_TIMEOUT_MS ?? "2000") || 2000);
    const allowDomFallback = opts?.allowDomFallback !== false;
    const isSubmitAction = opts?.isSubmitAction === true;
    await loc.waitFor({ state: "visible", timeout: readyTimeoutMs }).catch(() => undefined);
    try {
        await loc.click({ timeout: primaryTimeoutMs });
        globalThis.__atlasFlowPilotClickStats?.primaryOk?.();
        return;
    } catch (primaryErr) {
        if (isSubmitAction) {
            const msg = primaryErr instanceof Error ? primaryErr.message : String(primaryErr);
            // Invariante 3: em submissão, só re-tenta quando o erro é comprovadamente
            // pré-clique (hit-test/sobreposição/viewport) E o compositor confirma que nada foi enviado.
            const isProvablyPreClick = /intercepts pointer events|not receiving pointer events|outside of the viewport|element is not stable/i.test(msg);
            const canSafeRetry =
                isProvablyPreClick &&
                (typeof opts?.canSafeRetrySubmit === "function" ? await opts.canSafeRetrySubmit().catch(() => false) : false);
            if (!canSafeRetry) {
                globalThis.__atlasFlowPilotClickStats?.failure?.();
                throw primaryErr;
            }
            const blocker = typeof loc.evaluate === "function"
                ? await loc.evaluate((el) => {
                    if (!el || typeof document === "undefined" || typeof el.getBoundingClientRect !== "function" || typeof document.elementsFromPoint !== "function") {
                        return null;
                    }
                    const r = el.getBoundingClientRect();
                    const cx = r.left + r.width / 2;
                    const cy = r.top + r.height / 2;
                    const top = document.elementsFromPoint(cx, cy)[0];
                    return {
                        inViewport: r.bottom > 0 && r.top < (window.innerHeight || 1080) && r.right > 0 && r.left < (window.innerWidth || 1920),
                        rect: { top: Math.round(r.top), left: Math.round(r.left), w: Math.round(r.width), h: Math.round(r.height) },
                        topTag: top ? String(top.tagName || "").toLowerCase() : null,
                        topClass: top ? String(top.className || "").slice(0, 80) : null,
                        topAria: top ? String(top.getAttribute?.("aria-label") || "").slice(0, 60) : null,
                        covered: Boolean(top && top !== el && !el.contains(top)),
                    };
                }).catch(() => null)
                : null;
            globalThis.__atlasFlowPilotStage?.noteSubmitDiag?.({
                stage: "submit_primary_blocked",
                reason: msg.slice(0, 220),
                blocker,
                recordedAt: new Date().toISOString(),
            });
            if (typeof opts?.beforeSafeRetrySubmit === "function") {
                const recovered = await opts.beforeSafeRetrySubmit().catch(() => false);
                if (recovered) {
                    const stillSafe = await opts.canSafeRetrySubmit().catch(() => false);
                    if (!stillSafe) {
                        return;
                    }
                    try {
                        await loc.click({ timeout: Math.min(primaryTimeoutMs, 2500) });
                        globalThis.__atlasFlowPilotClickStats?.primaryOk?.();
                        return;
                    } catch (retryErr) {
                        const retryMsg = retryErr instanceof Error ? retryErr.message : String(retryErr);
                        const retryPreClick = /intercepts pointer events|not receiving pointer events|outside of the viewport|element is not stable/i.test(retryMsg);
                        const stillSafeForForce = retryPreClick && (await opts.canSafeRetrySubmit().catch(() => false));
                        if (!stillSafeForForce) {
                            globalThis.__atlasFlowPilotClickStats?.failure?.();
                            throw retryErr;
                        }
                    }
                }
            }
        }
    }
    try {
        await loc.click({ force: true, timeout: forceTimeoutMs });
        if (isSubmitAction) opts?.onForceFallbackUsed?.();
        globalThis.__atlasFlowPilotClickStats?.forceFallback?.();
        return;
    } catch (forceErr) {
        if (!allowDomFallback || isSubmitAction) {
            globalThis.__atlasFlowPilotClickStats?.failure?.();
            throw forceErr;
        }
        try {
            const clicked = await loc.evaluate((el) => {
                if (!el || !el.isConnected) return { ok: false, reason: "detached" };
                const aria = String(el.getAttribute?.("aria-label") || "");
                const inSubmitHost = Boolean(el.closest?.("flow-generate-icon-button"));
                if (inSubmitHost || /^start\\s+generation$/i.test(aria.trim())) {
                    return { ok: false, reason: "submit_button_forbids_dom_click" };
                }
                if (el.disabled || el.getAttribute?.("aria-disabled") === "true") {
                    return { ok: false, reason: "disabled" };
                }
                if (typeof el.click !== "function") return { ok: false, reason: "no_click_fn" };
                el.click();
                return { ok: true };
            });
            if (!clicked || !clicked.ok) {
                throw forceErr;
            }
            globalThis.__atlasFlowPilotClickStats?.domFallback?.();
        } catch (domErr) {
            globalThis.__atlasFlowPilotClickStats?.failure?.();
            throw domErr;
        }
    }
}`
    if (next.includes(clickRobustTarget)) {
      next = next.replace(clickRobustTarget, () => clickRobustPatched)
    }
    const hasFullDismiss = next.includes(OVERLAYS_DISMISS_SNIPPET)
    const hasDismiss = hasFullDismiss || next.includes(OVERLAYS_DISMISS_END_SNIPPET)
    recordRuleOutcome('overlays.js', 'overlays.dismissResidualPopoversAndDialogs', hasDismiss)
    const enableWalkthroughDismiss = ruleEnabled('overlays.dismissWalkthroughShield')
    if (enableWalkthroughDismiss) {
      recordRuleOutcome('overlays.js', 'overlays.dismissWalkthroughShield', hasDismiss)
    }
    if (hasFullDismiss) {
      const patchedDismiss = enableWalkthroughDismiss
        ? OVERLAYS_DISMISS_PATCHED.replace(
            'export async function dismissOverlays(page) {',
            `export async function dismissOverlays(page) {\n${OVERLAYS_DISMISS_WALKTHROUGH_SNIPPET}`,
          )
        : OVERLAYS_DISMISS_PATCHED
      next = next.replace(OVERLAYS_DISMISS_SNIPPET, () => patchedDismiss)
    } else if (next.includes(OVERLAYS_DISMISS_END_SNIPPET)) {
      next = next.replace(OVERLAYS_DISMISS_END_SNIPPET, () => OVERLAYS_DISMISS_END_PATCHED)
    }
    return next === normalizedLf ? source : next
  }

  if (normalizedUrl.endsWith('/dist/flow/cleanup.js')) {
    const hasClear = normalizedLf.includes(CLEANUP_CLEAR_COMPOSER_SNIPPET)
    recordRuleOutcome('cleanup.js', 'cleanup.safeResidualJobDraftReset', hasClear)
    if (!hasClear) return source
    return normalizedLf.replace(CLEANUP_CLEAR_COMPOSER_SNIPPET, CLEANUP_CLEAR_COMPOSER_PATCHED)
  }

  if (normalizedUrl.endsWith('/dist/browser/processes.js')) {
    let next = normalizedLf
    next = next.replace(
      'execFileAsync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", WIN_LIST_COMMAND], { maxBuffer: 16 * 1024 * 1024 })',
      'execFileAsync("powershell.exe", ["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", WIN_LIST_COMMAND], { maxBuffer: 16 * 1024 * 1024, windowsHide: true })',
    )
    next = next.replace(
      'execFileAsync("taskkill", ["/PID", String(pid)])',
      'execFileAsync("taskkill.exe", ["/PID", String(pid)], { windowsHide: true })',
    )
    return next
  }

  if (normalizedUrl.endsWith('/dist/server/http.js')) {
    let next = normalizedLf
    const hasFullSend = next.includes(HTTP_SEND_SNIPPET)
    const hasInlineWriteHead = next.includes(HTTP_WRITE_HEAD_INLINE_SNIPPET)
    recordRuleOutcome('http.js', 'http.compatHeader', hasFullSend || hasInlineWriteHead)
    if (hasFullSend) {
      next = next.replace(
        HTTP_SEND_SNIPPET,
        `function send(res, status, body) {
    const diag = globalThis.__atlasFlowPilotCompatDiag?.();
    res.writeHead(status, {
        "content-type": "application/json",
        "${FLOWPILOT_COMPAT_HEADER_NAME}": "${resolveActiveFlowCompatRevision()}",
        ...(diag && !diag.healthy ? { "x-atlas-flowpilot-compat-unmatched": diag.unmatchedRules.join(",") } : {}),
    });
    res.end(JSON.stringify(body));
}`,
      )
    } else if (hasInlineWriteHead) {
      next = next.replace(
        HTTP_WRITE_HEAD_INLINE_SNIPPET,
        `res.writeHead(status, { "content-type": "application/json", "${FLOWPILOT_COMPAT_HEADER_NAME}": "${resolveActiveFlowCompatRevision()}" });`,
      )
    }

    if (next.includes('createHandler') || next.includes(HTTP_HEALTH_SNIPPET)) {
      const hasHealth = next.includes(HTTP_HEALTH_SNIPPET)
      recordRuleOutcome('http.js', 'http.healthTelemetryPayload', hasHealth)
      if (hasHealth) {
        next = next.replace(
          HTTP_HEALTH_SNIPPET,
          `        if (is("GET", 1, "health"))
            return send(res, 200, { ok: true, version: deps.version, atlasCompat: globalThis.__atlasFlowPilotCompatDiag?.() ?? null, atlasConcurrency: globalThis.__atlasFlowPilotConcurrency ?? null });`,
        )
      }
    }
    if (next.includes(HTTP_MEDIA_ROUTE_SNIPPET)) {
      next = next.replace(HTTP_MEDIA_ROUTE_SNIPPET, HTTP_MEDIA_ROUTE_PATCHED)
    }
    if (next.includes(HTTP_MEDIA_DOWNLOAD_ROUTE_SNIPPET)) {
      next = next.replace(HTTP_MEDIA_DOWNLOAD_ROUTE_SNIPPET, () => FLOW_PROJECT_PROVISIONING_ROUTE + HTTP_MEDIA_DOWNLOAD_AND_EDIT_ROUTE_PATCHED)
    }
    // GET /jobs com filtro ?status=&limit= (evita serializar 2.000+ jobs / ~4 MB em cada consulta do watchdog)
    const httpListJobsTarget = `        if (is("GET", 1, "jobs"))
            return send(res, 200, store.list());`
    const httpListJobsPatched = `        if (is("GET", 1, "jobs")) {
            const statusFilter = url.searchParams.get("status")?.trim().toLowerCase() || "";
            const rawLimit = Number(url.searchParams.get("limit"));
            const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.floor(rawLimit) : 0;
            if (typeof store.listFiltered === "function" && (statusFilter || limit > 0)) {
                return send(res, 200, store.listFiltered({ status: statusFilter || undefined, limit: limit || undefined }));
            }
            let list = store.list();
            if (statusFilter) list = list.filter((j) => String(j.status || "").toLowerCase() === statusFilter);
            if (limit > 0) list = list.slice(0, limit);
            return send(res, 200, list);
        }`
    if (next.includes(httpListJobsTarget)) {
      next = next.replace(httpListJobsTarget, () => httpListJobsPatched)
    }
    // GET /credits só abre o Chrome (driver.balance) quando ?flow=1 é pedido explicitamente;
    // caso contrário devolve o último saldo conhecido (0ms, zero disputa na aba de controle).
    const httpCreditsBalanceTarget = `            const flowBalance = await driver.balance?.().catch(() => undefined);`
    const httpCreditsBalancePatched = `            const __atlasReadFlowLive = url.searchParams.get("flow") === "1" || url.searchParams.get("flow") === "true";
            const flowBalance = __atlasReadFlowLive
                ? await driver.balance?.().catch(() => driver.lastBalance)
                : driver.lastBalance;`
    if (next.includes(httpCreditsBalanceTarget)) {
      next = next.replace(httpCreditsBalanceTarget, () => httpCreditsBalancePatched)
    }
    // Elimina corrida de socket keep-alive entre Node http.Server (5s padrão) e Undici fetch ("fetch failed" / UND_ERR_SOCKET)
    const httpReturnServerTarget = `    return server;\n}`
    const httpReturnServerPatched = `    server.keepAliveTimeout = 65_000;\n    server.headersTimeout = 70_000;\n    return server;\n}`
    if (next.includes(httpReturnServerTarget)) {
      next = next.replace(httpReturnServerTarget, () => httpReturnServerPatched)
    }
    return next
  }

  return source
}

;(globalThis as Record<string, unknown>).__atlasFlowPilotCompatDiag =
  getFlowPilotCompatRuntimeDiagnostics

export async function load(
  url: string,
  context: Record<string, unknown>,
  nextLoad: (
    url: string,
    context: Record<string, unknown>,
  ) => Promise<{ format?: string; shortCircuit?: boolean; source?: string | ArrayBuffer | Uint8Array }>,
) {
  const result = await nextLoad(url, context)
  if (!result || result.format !== 'module' || !result.source) {
    return result
  }
  const normalizedUrl = url.replace(/\\/g, '/')
  if (
    !normalizedUrl.endsWith('/dist/flow/selectors.js') &&
    !normalizedUrl.endsWith('/dist/flow/settings-read.js') &&
    !normalizedUrl.endsWith('/dist/flow/selftest.js') &&
    !normalizedUrl.endsWith('/dist/flow/media.js') &&
    !normalizedUrl.endsWith('/dist/flow/references.js') &&
    !normalizedUrl.endsWith('/dist/flow/prompt.js') &&
    !normalizedUrl.endsWith('/dist/flow/overlays.js') &&
    !normalizedUrl.endsWith('/dist/flow/cleanup.js') &&
    !normalizedUrl.endsWith('/dist/flow/settings-apply.js') &&
    !normalizedUrl.endsWith('/dist/flow/submit.js') &&
    !normalizedUrl.endsWith('/dist/flow/models.js') &&
    !normalizedUrl.endsWith('/dist/flow/navigation.js') &&
    !normalizedUrl.endsWith('/dist/flow/real-driver.js') &&
    !normalizedUrl.endsWith('/dist/flow/results.js') &&
    !normalizedUrl.endsWith('/dist/flow/download.js') &&
    !normalizedUrl.endsWith('/dist/core/jobs.js') &&
    !normalizedUrl.endsWith('/dist/core/queue.js') &&
    !normalizedUrl.endsWith('/dist/core/service.js') &&
    !normalizedUrl.endsWith('/dist/browser/session.js') &&
    !normalizedUrl.endsWith('/dist/browser/processes.js') &&
    !normalizedUrl.endsWith('/dist/server/http.js')
  ) {
    return result
  }

  const textSource =
    typeof result.source === 'string'
      ? result.source
      : Buffer.from(result.source as Uint8Array).toString('utf8')
  const patched = transformFlowPilotModuleSource(url, textSource)
  if (patched === textSource) {
    return result
  }
  return {
    ...result,
    source: patched,
  }
}
