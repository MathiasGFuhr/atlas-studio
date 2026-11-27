import { register } from 'node:module'
import { MessageChannel } from 'node:worker_threads'
import { LATEST_FLOW_COMPAT_REVISION, resolveActiveFlowCompatRevision } from './flowCompat/flowCompatRegistry'

/**
 * Registro do hook ESM no processo principal do FlowPilot.
 *
 * Os hooks `load` executam em uma THREAD SEPARADA; por isso a telemetria de regras aplicadas/não casadas
 * é enviada à thread principal por `MessageChannel`, onde o `http.js` patchado a lê em `GET /health`
 * (`globalThis.__atlasFlowPilotCompatDiag`). Sem este canal a telemetria ficaria sempre vazia.
 *
 * A revisão ativa (`selector-v5` / `selector-v6`) vem de `ATLAS_FLOWPILOT_COMPAT_REVISION` (rollback sem recompilar).
 */
const HOOK_VERSION = '6.1.0'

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
;(globalThis as Record<string, unknown>).__atlasFlowPilotCompatDiag = () => {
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
