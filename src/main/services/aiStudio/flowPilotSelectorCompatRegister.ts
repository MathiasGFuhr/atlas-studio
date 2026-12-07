import childProcess from 'node:child_process'
import { register, syncBuiltinESMExports } from 'node:module'
import { MessageChannel } from 'node:worker_threads'
import {
  FLOWPILOT_COMPAT_HOOK_VERSION,
  LATEST_FLOW_COMPAT_REVISION,
  resolveActiveFlowCompatRevision,
} from './flowCompat/flowCompatRegistry'

/**
 * Blindagem global silenciosa no processo do FlowPilot (Windows):
 * impede que processos filhos internos (`powershell.exe`, `taskkill`, `cmd.exe`, etc.)
 * abram janelas de terminal visíveis ou roubem o foco do usuário durante a produção automática.
 * Janelas GUI legítimas do Chrome (login interativo) continuam operando normalmente.
 */
if (process.platform === 'win32') {
  const isPowerShellExe = (file: unknown): boolean =>
    typeof file === 'string' && /(?:^|[\\/])(powershell|pwsh)(?:\.exe)?$/i.test(file.trim())

  const isChromeExe = (file: unknown): boolean =>
    typeof file === 'string' && /(?:^|[\\/])(?:chrome|chromium|msedge)(?:\.exe)?$/i.test(file.trim())

  const ensureHiddenPsArgs = (args: unknown): unknown => {
    if (!Array.isArray(args)) return args
    const lower = args.map((a) => String(a).toLowerCase())
    const next = [...args]
    if (!lower.some((a) => a === '-windowstyle' || a === '-w')) {
      next.unshift('-WindowStyle', 'Hidden')
    }
    if (!lower.includes('-noninteractive') && !lower.includes('-noni')) {
      next.unshift('-NonInteractive')
    }
    if (!lower.includes('-noprofile') && !lower.includes('-nop')) {
      next.unshift('-NoProfile')
    }
    return next
  }

  const patchOptions = (file: unknown, opts: unknown): Record<string, unknown> => {
    const base =
      opts && typeof opts === 'object' && !Array.isArray(opts)
        ? { ...(opts as Record<string, unknown>) }
        : {}
    if (!isChromeExe(file)) {
      base.windowsHide = true
    }
    return base
  }

  const origExecFile = childProcess.execFile
  const wrappedExecFile = function atlasSilentExecFile(
    this: unknown,
    file: string,
    ...rest: unknown[]
  ) {
    const argsList = [...rest]
    if (isPowerShellExe(file) && Array.isArray(argsList[0])) {
      argsList[0] = ensureHiddenPsArgs(argsList[0])
    }
    if (Array.isArray(argsList[0])) {
      if (argsList[1] && typeof argsList[1] === 'object' && typeof argsList[1] !== 'function') {
        argsList[1] = patchOptions(file, argsList[1])
      } else {
        argsList.splice(1, 0, patchOptions(file, {}))
      }
    } else if (argsList[0] && typeof argsList[0] === 'object' && typeof argsList[0] !== 'function') {
      argsList[0] = patchOptions(file, argsList[0])
    } else {
      argsList.unshift(patchOptions(file, {}))
    }
    return (origExecFile as (...a: unknown[]) => unknown).apply(this, [file, ...argsList])
  }
  Object.defineProperty(wrappedExecFile, Symbol.for('nodejs.util.promisify.custom'), {
    value: (file: string, argsOrOpts?: unknown, maybeOpts?: unknown) =>
      new Promise((resolve, reject) => {
        const cb = (err: Error | null, stdout: string | Buffer, stderr: string | Buffer) => {
          if (err) reject(err)
          else resolve({ stdout, stderr })
        }
        if (Array.isArray(argsOrOpts)) {
          ; (wrappedExecFile as (...a: unknown[]) => unknown)(file, argsOrOpts, patchOptions(file, maybeOpts), cb)
        } else {
          ; (wrappedExecFile as (...a: unknown[]) => unknown)(file, patchOptions(file, argsOrOpts), cb)
        }
      }),
  })
    ; (childProcess as unknown as Record<string, unknown>).execFile = wrappedExecFile

  const origSpawn = childProcess.spawn
    ; (childProcess as unknown as Record<string, unknown>).spawn = function atlasSilentSpawn(
      this: unknown,
      file: string,
      ...rest: unknown[]
    ) {
      const argsList = [...rest]
      if (isPowerShellExe(file) && Array.isArray(argsList[0])) {
        argsList[0] = ensureHiddenPsArgs(argsList[0])
      }
      if (Array.isArray(argsList[0])) {
        argsList[1] = patchOptions(file, argsList[1])
      } else {
        argsList[0] = patchOptions(file, argsList[0])
      }
      return (origSpawn as (...a: unknown[]) => unknown).apply(this, [file, ...argsList])
    }

  try {
    syncBuiltinESMExports()
  } catch {
    /* fallback coberto pelo hook ESM de processes.js */
  }
}

/**
 * Registro do hook ESM no processo principal do FlowPilot.
 *
 * Os hooks `load` executam em uma THREAD SEPARADA; por isso a telemetria de regras aplicadas/não casadas
 * é enviada à thread principal por `MessageChannel`, onde o `http.js` patchado a lê em `GET /health`
 * (`globalThis.__atlasFlowPilotCompatDiag`). Sem este canal a telemetria ficaria sempre vazia.
 *
 * A revisão ativa (`selector-v5` / `selector-v6`) vem de `ATLAS_FLOWPILOT_COMPAT_REVISION` (rollback sem recompilar).
 */
const HOOK_VERSION = FLOWPILOT_COMPAT_HOOK_VERSION

const state: {
  patchedModules: Set<string>
  appliedRules: Set<string>
  unmatchedRules: Set<string>
} = {
  patchedModules: new Set<string>(),
  appliedRules: new Set<string>(),
  unmatchedRules: new Set<string>(),
}

const { port1, port2 } = new MessageChannel()
port1.on('message', (msg: { moduleName?: string; ruleId?: string; matched?: boolean }) => {
  if (!msg?.ruleId || !msg.moduleName) return
  if (msg.matched) {
    state.patchedModules.add(msg.moduleName)
    state.appliedRules.add(msg.ruleId)
    state.unmatchedRules.delete(msg.ruleId)
  } else {
    state.unmatchedRules.add(msg.ruleId)
  }
})
port1.unref()
  ; (globalThis as Record<string, unknown>).__atlasFlowPilotCompatDiag = () => {
    const unmatched = [...state.unmatchedRules].sort()
    return {
      hookVersion: HOOK_VERSION,
      headerValue: resolveActiveFlowCompatRevision(),
      latestKnownRevision: LATEST_FLOW_COMPAT_REVISION,
      patchedModules: [...state.patchedModules].sort(),
      appliedRules: [...state.appliedRules].sort(),
      unmatchedRules: unmatched,
      healthy: unmatched.length === 0 && state.appliedRules.size > 0,
    }
  }

register(new URL('./flowpilot-selector-compat-hooks.mjs', import.meta.url), {
  data: { port: port2 },
  transferList: [port2],
})
