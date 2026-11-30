import { spawn, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import {
  FlowCompatStore,
  buildAntigravityCompatBrief,
  buildFlowCapabilityReport,
  classifyFlowSelftest,
  type FlowCompatValidationEvidence,
  type FlowSelftestLike,
} from './flowCompatEngine'
import {
  FLOW_COMPAT_REVISION_ENV,
  LATEST_FLOW_COMPAT_REVISION,
  isKnownFlowCompatRevision,
  rulesForRevision,
} from './flowCompatRegistry'

/**
 * CLI operacional do Atlas Flow Compatibility Engine (somente leitura sobre o Google Flow).
 *
 *   status                                   estado, revisão ativa, bloqueio e histórico
 *   validate --revision R [--activate]       sobe o FlowPilot com a revisão R, roda doctor/selftest/models
 *                                            (NENHUMA geração, NENHUM upload, NENHUM crédito) e, com --activate,
 *                                            só ativa R se TODA a validação passar
 *   rollback --to R --reason "..."           volta a uma revisão conhecida
 *
 * Diretório de estado: --dir | ATLAS_FLOW_COMPAT_DIR | <ATLAS_USER_DATA_DIR ou %APPDATA%\Atlas Studio>\flow-compat
 */

function arg(name: string): string | undefined {
  const idx = process.argv.indexOf(`--${name}`)
  return idx >= 0 ? process.argv[idx + 1] : undefined
}
const flag = (name: string) => process.argv.includes(`--${name}`)

function resolveDir(): string {
  const explicit = arg('dir') ?? process.env.ATLAS_FLOW_COMPAT_DIR
  if (explicit?.trim()) return path.resolve(explicit.trim())
  const userData =
    process.env.ATLAS_USER_DATA_DIR?.trim() ||
    path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'Atlas Studio')
  return path.join(path.resolve(userData), 'flow-compat')
}

const BASE = 'http://127.0.0.1:47820'

async function health(): Promise<{ ok: boolean; header: string | null; body: Record<string, unknown> | null }> {
  try {
    const res = await fetch(`${BASE}/health`, { signal: AbortSignal.timeout(2500) })
    return {
      ok: res.ok,
      header: res.headers.get('x-atlas-flowpilot-compat'),
      body: (await res.json().catch(() => null)) as Record<string, unknown> | null,
    }
  } catch {
    return { ok: false, header: null, body: null }
  }
}

async function validate(store: FlowCompatStore): Promise<number> {
  const revision = arg('revision') ?? LATEST_FLOW_COMPAT_REVISION
  if (!isKnownFlowCompatRevision(revision)) {
    console.log(JSON.stringify({ ok: false, error: `Revisão desconhecida: ${revision}` }))
    return 2
  }
  const defaultFlowPilotDir = fs.existsSync('C:\\Projetos\\FlowPilot\\dist\\server\\main.js')
    ? 'C:\\Projetos\\FlowPilot'
    : 'C:\\Projetos\\FlowPilot-v015'
  const flowPilotDir = arg('flowpilot-dir') ?? process.env.FLOWPILOT_DIR ?? defaultFlowPilotDir
  const registerFile = path.join(path.dirname(fileURLToPath(import.meta.url)), 'flowpilot-selector-compat-register.mjs')
  const tokenPath = path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'FlowPilot', 'token')
  const report: Record<string, unknown> = { startedAt: new Date().toISOString(), candidateRevision: revision }

  let child: ChildProcess | null = null
  let h = await health()
  if (h.ok && h.header !== revision) {
    console.log(
      JSON.stringify({
        ok: false,
        error: `Já existe um FlowPilot ativo com a revisão "${h.header ?? 'desconhecida'}". Encerre-o para validar "${revision}" com fidelidade.`,
      }),
    )
    return 2
  }
  if (!h.ok) {
    if (!fs.existsSync(registerFile)) {
      console.log(JSON.stringify({ ok: false, error: `Hook ausente: ${registerFile}` }))
      return 2
    }
    const importFlag = `--import=${pathToFileURL(registerFile).href}`
    const logDir = path.join(store.getDir(), 'diagnostics')
    fs.mkdirSync(logDir, { recursive: true })
    const childLogPath = path.join(logDir, 'flowpilot-validate.log')
    const childLogFd = fs.openSync(childLogPath, 'a')
    report.flowPilotLog = childLogPath
    child = spawn(process.execPath, [path.join(flowPilotDir, 'dist', 'server', 'main.js')], {
      cwd: flowPilotDir,
      stdio: ['ignore', childLogFd, childLogFd],
      windowsHide: true,
      shell: false,
      detached: false,
      env: {
        ...process.env,
        NODE_OPTIONS: [process.env.NODE_OPTIONS, importFlag].filter(Boolean).join(' '),
        [FLOW_COMPAT_REVISION_ENV]: revision,
      },
    })
    child.on('error', () => undefined)
    const startupTimeoutMs = Math.max(10_000, Number(arg('startup-timeout-ms')) || 180_000)
    const deadline = Date.now() + startupTimeoutMs
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 500))
      h = await health()
      if (h.ok) break
    }
  }
  report.health = h
  if (!h.ok) {
    child?.kill()
    console.log(JSON.stringify({ ok: false, error: 'FlowPilot não respondeu em 127.0.0.1:47820.', report }))
    return 2
  }

  const token = fs.existsSync(tokenPath) ? fs.readFileSync(tokenPath, 'utf8').trim() : ''
  const call = async (route: string, method = 'GET', timeoutMs = 90_000) => {
    const t = Date.now()
    try {
      const res = await fetch(`${BASE}${route}`, {
        method,
        headers: { Authorization: `Bearer ${token}`, Host: '127.0.0.1:47820' },
        signal: AbortSignal.timeout(timeoutMs),
      })
      return { status: res.status, ms: Date.now() - t, body: (await res.json().catch(() => null)) as Record<string, any> | null }
    } catch (e) {
      return { status: 0, ms: Date.now() - t, body: null, error: String(e) }
    }
  }

  // Somente leitura: nenhuma destas rotas gera mídia, envia upload ou consome créditos.
  report.doctor = await call('/doctor', 'POST', 90_000)
  report.credits = await call('/credits?flow=1', 'GET', 45_000)
  const selftestRes = await call('/selftest', 'POST', 240_000)
  report.selftest = selftestRes
  report.models = await call('/models', 'GET', 90_000)
  child?.kill()

  const rawChecks = (selftestRes.body?.checks ?? []) as Array<{ name?: string; ok?: boolean; passed?: boolean; detail?: string }>
  const selftest: FlowSelftestLike | null = selftestRes.status === 200
    ? {
        passed: Boolean(selftestRes.body?.ok),
        checks: rawChecks.map((c) => ({ name: String(c.name), passed: Boolean(c.ok ?? c.passed), detail: c.detail })),
      }
    : null
  const classification = classifyFlowSelftest(selftest)
  const capabilityReport = buildFlowCapabilityReport(selftest, revision)
  const atlasCompat = (h.body?.atlasCompat ?? null) as { appliedRules?: string[]; unmatchedRules?: string[] } | null
  const expectedRules = rulesForRevision(revision).map((r) => r.ruleId)
  const appliedRules = atlasCompat?.appliedRules ?? []
  const missingRules = expectedRules.filter((id) => !appliedRules.includes(id))

  const evidence: FlowCompatValidationEvidence = {
    revision,
    validatedAt: new Date().toISOString(),
    selftestPassed: Boolean(selftest?.passed),
    allRequiredCapabilitiesAvailable: capabilityReport.allRequiredAvailable,
    requiredMissing: [...capabilityReport.requiredMissing, ...capabilityReport.requiredUnknown],
    noGenerationSubmitted: true,
    creditsSpent: 0,
    flowPilotVersion: (h.body?.version as string | undefined) ?? null,
    appliedRules,
    unmatchedRules: [...(atlasCompat?.unmatchedRules ?? []), ...missingRules],
  }

  store.recordCheck({
    compatible: classification.category === 'none' && evidence.unmatchedRules!.length === 0,
    category: classification.category,
    failedChecks: classification.failedChecks,
    revision,
  })

  const dir = store.getDir()
  const diagDir = path.join(dir, 'diagnostics')
  fs.mkdirSync(diagDir, { recursive: true })
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const brief = buildAntigravityCompatBrief({
    generatedAtIso: new Date().toISOString(),
    activeRevision: revision,
    classification,
    capabilityReport,
    selftestChecks: selftest?.checks ?? [],
  })
  fs.writeFileSync(path.join(diagDir, `validate-${stamp}.json`), JSON.stringify({ report, classification, capabilityReport, evidence }, null, 2), 'utf8')
  fs.writeFileSync(path.join(diagDir, `brief-${stamp}.md`), brief, 'utf8')

  let activated = false
  let activationError: string | null = null
  if (flag('activate')) {
    try {
      store.activateRevision(revision, evidence)
      activated = true
    } catch (e) {
      activationError = e instanceof Error ? e.message : String(e)
    }
  }

  const passed = classification.category === 'none' && evidence.unmatchedRules!.length === 0
  console.log(
    JSON.stringify(
      {
        ok: passed,
        revision,
        activated,
        activationError,
        classification,
        requiredMissing: capabilityReport.requiredMissing,
        requiredUnknown: capabilityReport.requiredUnknown,
        selftestChecks: selftest?.checks.map((c) => ({ name: c.name, passed: c.passed, detail: c.detail?.split('\n')[0] })) ?? null,
        modelsStatus: (report.models as { status: number }).status,
        flowBalance: (report.credits as { body?: { flowBalance?: unknown } }).body?.flowBalance ?? null,
        appliedRules,
        unmatchedRules: evidence.unmatchedRules,
        diagnosticsDir: diagDir,
      },
      null,
      2,
    ),
  )
  return passed ? 0 : 3
}

async function main(): Promise<number> {
  const command = process.argv[2]
  const store = new FlowCompatStore(resolveDir())
  if (command === 'status') {
    console.log(JSON.stringify(store.load(), null, 2))
    return 0
  }
  if (command === 'rollback') {
    const state = store.rollbackTo(arg('to') ?? '', arg('reason') ?? '')
    console.log(JSON.stringify({ activeRevision: state.activeRevision }, null, 2))
    return 0
  }
  if (command === 'validate') return validate(store)
  console.log('Uso: atlas-flow-compat-cli status | validate --revision R [--activate] | rollback --to R --reason "..."')
  return 1
}

main().then(
  (code) => process.exit(code),
  (err) => {
    console.error(err instanceof Error ? err.message : String(err))
    process.exit(1)
  },
)
