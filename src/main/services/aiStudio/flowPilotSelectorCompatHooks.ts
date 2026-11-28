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
  FLOW_COMPAT_RULES,
  LATEST_FLOW_COMPAT_REVISION,
  isRuleActiveInRevision,
  resolveActiveFlowCompatRevision,
} from './flowCompat/flowCompatRegistry'

export const FLOWPILOT_COMPAT_HEADER_NAME = 'x-atlas-flowpilot-compat'
/** Última revisão conhecida do registro versionado; a revisão ATIVA vem de `ATLAS_FLOWPILOT_COMPAT_REVISION`. */
export const FLOWPILOT_COMPAT_HEADER_VALUE: string = LATEST_FLOW_COMPAT_REVISION
export const FLOWPILOT_COMPAT_HOOK_VERSION = '6.1.0'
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

  if (header !== expectedHeader) {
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
    const summary =
      failedDomChecks.length > 0
        ? failedDomChecks.join(' | ')
        : (input.selftestReport.message || 'Seletores obrigatórios ausentes na página do Google Flow')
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

const REAL_DRIVER_SNAPSHOT_SNIPPET = `        await attachReferences(page, references, {
            acceptUploadRights: config.acceptUploadRights,
            log: createLogger({ level: config.logLevel }),
        });
        await fillPrompt(page, request.prompt);
        const before = await snapshotResults(page, request.type);`

const REAL_DRIVER_SNAPSHOT_PATCHED = `        const hasUploadRefs = (references.frames.length + references.ingredients.length) > 0;
        const gridBeforeAttach = hasUploadRefs ? await snapshotResults(page, request.type) : null;
        await attachReferences(page, references, {
            acceptUploadRights: config.acceptUploadRights,
            log: createLogger({ level: config.logLevel }),
        });
        await fillPrompt(page, request.prompt);
        if (gridBeforeAttach) {
            let prevCount = -1;
            let stableTicks = 0;
            const settleDeadline = Date.now() + 12_000;
            await page.waitForTimeout(2_500);
            while (Date.now() < settleDeadline) {
                const snap = await snapshotResults(page, request.type);
                const grew = snap.ids.size > gridBeforeAttach.ids.size;
                if (snap.ids.size === prevCount && (grew || Date.now() + 3_500 >= settleDeadline)) {
                    stableTicks += 1;
                    if (stableTicks >= 2) break;
                } else {
                    stableTicks = 0;
                    prevCount = snap.ids.size;
                }
                await page.waitForTimeout(1_200);
            }
        }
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
    }
    return next === normalizedLf && !hasLegacyIngredientRe ? source : next
  }

  if (normalizedUrl.endsWith('/dist/flow/settings-apply.js')) {
    if (!ruleEnabled('settingsApply.ensureClassicComposerFailClosed')) return source
    const hasEnsure = normalizedLf.includes(ENSURE_CLASSIC_SNIPPET)
    recordRuleOutcome('settings-apply.js', 'settingsApply.ensureClassicComposerFailClosed', hasEnsure)
    if (!hasEnsure) return source
    return normalizedLf.replace(ENSURE_CLASSIC_SNIPPET, ENSURE_CLASSIC_PATCHED)
  }

  if (normalizedUrl.endsWith('/dist/flow/real-driver.js')) {
    if (!ruleEnabled('realDriver.stabilizeGridAfterReferenceUpload')) return source
    const hasSnapshot = normalizedLf.includes(REAL_DRIVER_SNAPSHOT_SNIPPET)
    recordRuleOutcome('real-driver.js', 'realDriver.stabilizeGridAfterReferenceUpload', hasSnapshot)
    if (!hasSnapshot) return source
    return normalizedLf.replace(REAL_DRIVER_SNAPSHOT_SNIPPET, REAL_DRIVER_SNAPSHOT_PATCHED)
  }

  if (normalizedUrl.endsWith('/dist/flow/references.js')) {
    let next = normalizedLf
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
      next = next.replace(PICK_FRAME_BEFORE_COUNT_SNIPPET, PICK_FRAME_BEFORE_COUNT_PATCHED)
    }

    const hasAutoAttach = next.includes(PICK_FRAME_AUTO_ATTACH_SNIPPET)
    const hasV015AutoAttach = next.includes('Selecting the asset usually attaches it')
    recordRuleOutcome(
      'references.js',
      'references.closePopoverOnAutoAttach',
      hasAutoAttach || hasV015AutoAttach,
    )
    if (hasAutoAttach) {
      next = next.replace(PICK_FRAME_AUTO_ATTACH_SNIPPET, PICK_FRAME_AUTO_ATTACH_PATCHED)
    }

    const hasClose = next.includes(PICK_FRAME_CLOSE_SNIPPET)
    recordRuleOutcome('references.js', 'references.closeMultiSelectPopoverFallback', hasClose)
    if (hasClose) {
      next = next.replace(PICK_FRAME_CLOSE_SNIPPET, PICK_FRAME_CLOSE_PATCHED)
    }
    return next
  }

  if (normalizedUrl.endsWith('/dist/flow/overlays.js')) {
    const hasDismiss = normalizedLf.includes(OVERLAYS_DISMISS_END_SNIPPET)
    recordRuleOutcome('overlays.js', 'overlays.dismissResidualPopoversAndDialogs', hasDismiss)
    if (!hasDismiss) return source
    return normalizedLf.replace(OVERLAYS_DISMISS_END_SNIPPET, OVERLAYS_DISMISS_END_PATCHED)
  }

  if (normalizedUrl.endsWith('/dist/flow/cleanup.js')) {
    const hasClear = normalizedLf.includes(CLEANUP_CLEAR_COMPOSER_SNIPPET)
    recordRuleOutcome('cleanup.js', 'cleanup.safeResidualJobDraftReset', hasClear)
    if (!hasClear) return source
    return normalizedLf.replace(CLEANUP_CLEAR_COMPOSER_SNIPPET, CLEANUP_CLEAR_COMPOSER_PATCHED)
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
            return send(res, 200, { ok: true, version: deps.version, atlasCompat: globalThis.__atlasFlowPilotCompatDiag?.() ?? null });`,
        )
      }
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
    !normalizedUrl.endsWith('/dist/flow/references.js') &&
    !normalizedUrl.endsWith('/dist/flow/overlays.js') &&
    !normalizedUrl.endsWith('/dist/flow/cleanup.js') &&
    !normalizedUrl.endsWith('/dist/flow/settings-apply.js') &&
    !normalizedUrl.endsWith('/dist/flow/real-driver.js') &&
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
