/**
 * Isolamento operacional entre instâncias Atlas Beta, DEV e ambientes isolados de teste.
 *
 * Evita que testes automatizados, smokes do Editor ou instâncias secundárias assumam portas
 * de produção (FlowPilot 47820 / FlowBridge 47821), iniciem/encerrem o FlowPilot real ou
 * interfiram nas filas de produções ativas do Beta.
 */

export type AtlasInstanceMode = 'production_beta' | 'dev' | 'isolated_test'

export interface AtlasInstanceIsolationProfile {
  mode: AtlasInstanceMode
  instanceId: string
  allowLiveFlowPilotAutoStart: boolean
  allowLiveFlowPilotMutation: boolean
  allowDefaultBridgePortBind: boolean
  reason: string
}

function isTempPathLike(rawPath: string | undefined): boolean {
  if (!rawPath) return false
  const norm = rawPath.replace(/\\/g, '/').toLowerCase()
  return (
    norm.includes('/temp/') ||
    norm.includes('/tmp/') ||
    norm.includes('atlas-smoke-') ||
    norm.includes('atlas-test-') ||
    norm.includes('atlas-isolated-') ||
    norm.includes('atlas-editor-test')
  )
}

export function resolveAtlasInstanceIsolation(
  env: Record<string, string | undefined> = typeof process !== 'undefined' ? process.env : {},
  opts: { userDataPath?: string | null; isPackaged?: boolean } = {},
): AtlasInstanceIsolationProfile {
  const explicitIsolated =
    env.ATLAS_ISOLATED_TEST_INSTANCE === '1' ||
    env.ATLAS_ISOLATED_TEST_INSTANCE === 'true' ||
    env.VITEST === 'true' ||
    env.NODE_ENV === 'test'

  const tempWorkspace =
    isTempPathLike(env.ATLAS_WORKSPACE_ROOT) || isTempPathLike(opts.userDataPath ?? undefined)

  const allowLiveOverride =
    env.ATLAS_ALLOW_LIVE_FLOWPILOT === '1' || env.ATLAS_ALLOW_LIVE_FLOWPILOT === 'true'

  const instanceTag =
    env.ATLAS_INSTANCE_ID?.trim() ||
    (explicitIsolated || tempWorkspace
      ? `isolated-${process.pid}`
      : opts.isPackaged
        ? `beta-${process.pid}`
        : `dev-${process.pid}`)

  if (explicitIsolated || (tempWorkspace && !allowLiveOverride)) {
    return {
      mode: 'isolated_test',
      instanceId: instanceTag,
      allowLiveFlowPilotAutoStart: false,
      allowLiveFlowPilotMutation: false,
      allowDefaultBridgePortBind: false,
      reason: explicitIsolated
        ? 'Instância isolada de teste (VITEST/NODE_ENV=test/ATLAS_ISOLATED_TEST_INSTANCE): bloqueado acesso automático a FlowPilot 47820 e FlowBridge 47821 de produção.'
        : 'Workspace temporário detectado sem ATLAS_ALLOW_LIVE_FLOWPILOT=1: instância isolada do FlowPilot/FlowBridge de produção.',
    }
  }

  const userDataLower = (opts.userDataPath ?? env.ATLAS_USER_DATA_DIR ?? '').toLowerCase()
  const isPilotOrBeta =
    Boolean(opts.isPackaged) ||
    userDataLower.includes('atlasstudio-piloto') ||
    userDataLower.includes('atlas-piloto') ||
    env.ATLAS_INSTANCE_MODE === 'beta'

  if (isPilotOrBeta) {
    return {
      mode: 'production_beta',
      instanceId: instanceTag,
      allowLiveFlowPilotAutoStart: true,
      allowLiveFlowPilotMutation: true,
      allowDefaultBridgePortBind: true,
      reason: 'Instância principal Atlas Beta/Piloto autorizada para FlowPilot e FlowBridge.',
    }
  }

  const devAllowBridge =
    env.ATLAS_DEV_DISABLE_FLOW_BRIDGE !== '1' && env.ATLAS_DEV_DISABLE_FLOW_BRIDGE !== 'true'
  const devAllowAutoStart =
    env.ATLAS_DEV_DISABLE_FLOWPILOT_AUTOSTART !== '1' &&
    env.ATLAS_DEV_DISABLE_FLOWPILOT_AUTOSTART !== 'true'

  return {
    mode: 'dev',
    instanceId: instanceTag,
    allowLiveFlowPilotAutoStart: devAllowAutoStart,
    allowLiveFlowPilotMutation: true,
    allowDefaultBridgePortBind: devAllowBridge,
    reason: 'Instância DEV local (respeita porta ocupada sem derrubar serviço de produção existente).',
  }
}

export function isLoopbackProductionFlowPilotUrl(httpUrl: string | null | undefined): boolean {
  if (!httpUrl) return true
  try {
    const parsed = new URL(httpUrl.trim())
    const host = parsed.hostname.toLowerCase()
    const port = parsed.port || (parsed.protocol === 'https:' ? '443' : '80')
    return (host === '127.0.0.1' || host === 'localhost' || host === '::1') && port === '47820'
  } catch {
    return false
  }
}
