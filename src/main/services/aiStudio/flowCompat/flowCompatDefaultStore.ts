import path from 'node:path'
import { getUserDataPath } from '../../../paths'
import { FlowCompatStore } from './flowCompatEngine'

/**
 * Diretório de estado do Flow Compatibility Engine do usuário/ambiente corrente:
 * `ATLAS_FLOW_COMPAT_DIR` ou `<userData>/flow-compat` (no AI Studio isolado, `userData` = `ATLAS_USER_DATA_DIR`).
 */
export function resolveFlowCompatDir(): string {
  const explicit = process.env.ATLAS_FLOW_COMPAT_DIR?.trim()
  return explicit ? path.resolve(explicit) : path.join(getUserDataPath(), 'flow-compat')
}

let cachedStore: FlowCompatStore | null = null
let cachedDir = ''

/** Store do ambiente corrente (recriado se o diretório mudar, ex.: testes). */
export function getDefaultFlowCompatStore(): FlowCompatStore {
  const dir = resolveFlowCompatDir()
  if (!cachedStore || cachedDir !== dir) {
    cachedStore = new FlowCompatStore(dir)
    cachedDir = dir
  }
  return cachedStore
}
