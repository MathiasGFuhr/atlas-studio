import { isAtlasDevVersion } from './devUpdateChannel'

export type AtlasRuntimeEnvironmentKind =
  | 'design_lab'
  | 'dev_pilot'
  | 'beta_isolated'
  | 'dev_local'
  | 'production'

export interface AtlasRuntimeEnvironmentIdentity {
  kind: AtlasRuntimeEnvironmentKind
  isDevPilot: boolean
  isIsolatedBeta: boolean
  /** Identificador discreto exibido na UI exclusivamente em ambiente isolado (nulo em versões normais). */
  badgeLabel: string | null
  shortBadgeLabel: string | null
  windowTitlePrefix: string
}

export const ATLAS_DEV_PILOT_BADGE_LABEL = 'ATLAS STUDIO — DEV | PILOTO'
export const ATLAS_DEV_PILOT_SHORT_LABEL = 'DEV | PILOTO'
export const ATLAS_DESIGN_LAB_BADGE_LABEL = 'ATLAS STUDIO — DESIGN LAB'
export const ATLAS_DESIGN_LAB_SHORT_LABEL = 'DESIGN LAB'

/**
 * Determina a identidade real do ambiente em execução sem jamais exibir
 * o indicador de piloto ou laboratório em builds empacotados oficiais ou no Beta Unificado normal.
 */
export function resolveAtlasRuntimeEnvironment(
  env: Record<string, string | undefined> = typeof process !== 'undefined' && process.env ? process.env : {},
  isPackaged = false,
  packagedVersion?: string,
): AtlasRuntimeEnvironmentIdentity {
  if (isPackaged && (isAtlasDevVersion(packagedVersion) || env.ATLAS_INSTALLED_DEV_CHANNEL === '1')) {
    return {
      kind: 'dev_pilot',
      isDevPilot: true,
      isIsolatedBeta: true,
      badgeLabel: ATLAS_DEV_PILOT_BADGE_LABEL,
      shortBadgeLabel: ATLAS_DEV_PILOT_SHORT_LABEL,
      windowTitlePrefix: ATLAS_DEV_PILOT_BADGE_LABEL,
    }
  }
  if (isPackaged) {
    return {
      kind: 'production',
      isDevPilot: false,
      isIsolatedBeta: false,
      badgeLabel: null,
      shortBadgeLabel: null,
      windowTitlePrefix: 'Atlas Studio',
    }
  }

  const isDesignLab =
    env.ATLAS_DESIGN_LAB === '1' ||
    String(env.ATLAS_DESIGN_LAB ?? '').trim().toLowerCase() === 'true' ||
    String(env.ATLAS_PROFILE ?? '').trim().toLowerCase() === 'design-lab'

  if (isDesignLab) {
    return {
      kind: 'design_lab',
      isDevPilot: true,
      isIsolatedBeta: false,
      badgeLabel: ATLAS_DESIGN_LAB_BADGE_LABEL,
      shortBadgeLabel: ATLAS_DESIGN_LAB_SHORT_LABEL,
      windowTitlePrefix: ATLAS_DESIGN_LAB_BADGE_LABEL,
    }
  }

  const pilotFlag = String(env.ATLAS_PILOT_ENVIRONMENT ?? '').trim().toLowerCase()
  const hasIsolatedUserData = Boolean(env.ATLAS_USER_DATA_DIR?.trim())
  const isExplicitIsolatedTest =
    env.ATLAS_ISOLATED_TEST_INSTANCE === '1' || env.ATLAS_ISOLATED_TEST_INSTANCE === 'true'
  const isVitest = env.VITEST === 'true'

  const isDevPilot =
    pilotFlag === 'dev_pilot' ||
    pilotFlag === '1' ||
    pilotFlag === 'true' ||
    (isExplicitIsolatedTest && hasIsolatedUserData && !isVitest)

  if (isDevPilot) {
    return {
      kind: 'dev_pilot',
      isDevPilot: true,
      isIsolatedBeta: false,
      badgeLabel: ATLAS_DEV_PILOT_BADGE_LABEL,
      shortBadgeLabel: ATLAS_DEV_PILOT_SHORT_LABEL,
      windowTitlePrefix: ATLAS_DEV_PILOT_BADGE_LABEL,
    }
  }

  if (hasIsolatedUserData) {
    return {
      kind: 'beta_isolated',
      isDevPilot: false,
      isIsolatedBeta: true,
      badgeLabel: null,
      shortBadgeLabel: null,
      windowTitlePrefix: 'Atlas Studio · BETA PILOTO ISOLADO',
    }
  }

  return {
    kind: 'dev_local',
    isDevPilot: false,
    isIsolatedBeta: false,
    badgeLabel: null,
    shortBadgeLabel: null,
    windowTitlePrefix: 'Atlas Studio',
  }
}
