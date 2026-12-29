import path from 'node:path'
import { getDb } from '../db/database'
import type { AppSettings } from '../../shared/types'
import { CHAT_DOCK_DEFAULT_HEIGHT, CHAT_DOCK_DEFAULT_WIDTH } from '../../shared/chat/chatDockSize'
import { normalizeNotificationReadKeys } from '../../shared/notifications'
import { DEFAULT_WORLD_CLOCKS, normalizeWorldClocks } from '../../shared/worldClocks'
import { motionModelMetaById, normalizeSavedPresets, validateMotionModelId } from '../../shared/editor/atlasMotion'
import { DEFAULT_AI_STUDIO_IMAGE_MODEL } from '../../shared/aiStudio/flowImageModels'
import { DEFAULT_ATLAS_AI_PROVIDER, normalizeAtlasAiProvider } from '../../shared/ai/providers'
import {
  normalizeClaudeIntegrationMode,
  normalizeEditingDirectorAutonomyMode,
  normalizeEditingDirectorProvider,
} from '../../shared/agents/claude'
import {
  isRealCodexModelId,
  readConfiguredEffort,
  resolveEffectiveCodexModel,
  writeConfiguredEffort,
  writeConfiguredModel,
} from '../services/codex/codexModels'
import { readImageDataUrl } from '../services/storage/profilePhoto'

const TRANSIENT_SETTING_KEYS = new Set(['accountPhotoDataUrl'])
const PRIVATE_SECRET_KEYS = new Set([
  'claude_api_key_enc',
  'claude_api_key_plain',
  'stock_pexels_api_key_enc',
  'stock_pixabay_api_key_enc',
  'stock_pexels_api_key_plain',
  'stock_pixabay_api_key_plain',
  'comfyRunpodApiKey',
  'comfyRunpodApiKeyEnc',
  'comfyHttpAuth',
  'comfyHttpAuthEnc',
  'comfyHfToken',
  'comfyHfTokenEnc',
  'comfyRunpodS3Creds',
  'comfyRunpodS3CredsEnc',
])

const PUBLIC_APP_SETTING_KEYS = new Set<string>([
  'accountName',
  'accountRole',
  'accountEmail',
  'accountPhotoPath',
  'workspacePath',
  'projectsRoot',
  'skillsPath',
  'skillLibraryRoot',
  'scriptsPath',
  'defaultLanguage',
  'defaultNicheId',
  'defaultOutputStyle',
  'defaultDuration',
  'finalAuditEnabled',
  'codexModel',
  'defaultCodexModel',
  'defaultCodexEffort',
  'defaultAntigravityModel',
  'defaultAntigravityEffort',
  'defaultClaudeModel',
  'defaultClaudeEffort',
  'claudeBinaryPath',
  'claudeIntegrationMode',
  'defaultAtlasAiProvider',
  'defaultEditingDirectorProvider',
  'defaultEditingDirectorAutonomyMode',
  'defaultAiStudioImageModel',
  'flowAccountProbeTimeoutMs',
  'flowAccountProbeMaxRetries',
  'developerDiagnosticsMode',
  'allowExternalVideoAnalysis',
  'autoApproval',
  'backupEnabled',
  'autoCheckUpdates',
  'codexBinaryPath',
  'antigravityBinaryPath',
  'codexOnboardingDismissed',
  'productTourCompleted',
  'seenProductTours',
  'notificationReadKeys',
  'contentAreasAutoDetect',
  'contentAreasHistoryEnabled',
  'contentAreasMusicEnabled',
  'chatPanelWidth',
  'chatPanelHeight',
  'chatFabHidden',
  'chatFabX',
  'chatFabY',
  'musicExportFolder',
  'worldClocks',
  'motionFavoriteIds',
  'motionSavedPresets',
])

export function isPrivateSecretSettingKey(key: string): boolean {
  if (PRIVATE_SECRET_KEYS.has(key)) return true
  if (PUBLIC_APP_SETTING_KEYS.has(key)) return false
  return /(?:_enc|Enc|_plain|Plain|ApiKey|Secret|Token|HttpAuth|S3Creds|Password|Passphrase|Cookie|PrivateKey)$/i.test(
    key,
  )
}

const DEFAULT_SKILL_LIBRARY = path.join(
  process.env.USERPROFILE ?? process.env.HOME ?? '',
  'Documents',
  'ChatGPT',
)

export const DEFAULT_PROJECTS_ROOT = path.join(
  process.env.USERPROFILE ?? process.env.HOME ?? '',
  'Documents',
  'Atlas Studio',
)

const DEFAULTS: AppSettings = {
  accountName: '',
  accountRole: '',
  accountEmail: '',
  accountPhotoPath: '',
  workspacePath: '',
  projectsRoot: DEFAULT_PROJECTS_ROOT,
  skillsPath: DEFAULT_SKILL_LIBRARY,
  skillLibraryRoot: DEFAULT_SKILL_LIBRARY,
  scriptsPath: '',
  defaultLanguage: 'Português',
  defaultNicheId: null,
  defaultOutputStyle: 'profissional',
  defaultDuration: '15',
  finalAuditEnabled: true,
  codexModel: '',
  defaultCodexModel: '',
  defaultCodexEffort: '',
  defaultAntigravityModel: '',
  defaultAntigravityEffort: '',
  defaultClaudeModel: 'opus',
  defaultClaudeEffort: 'high',
  claudeBinaryPath: '',
  claudeIntegrationMode: 'auto',
  defaultAtlasAiProvider: DEFAULT_ATLAS_AI_PROVIDER,
  defaultEditingDirectorProvider: 'antigravity',
  defaultEditingDirectorAutonomyMode: 'assisted',
  defaultAiStudioImageModel: DEFAULT_AI_STUDIO_IMAGE_MODEL,
  flowAccountProbeTimeoutMs: 75_000,
  flowAccountProbeMaxRetries: 2,
  developerDiagnosticsMode: false,
  allowExternalVideoAnalysis: false,
  autoApproval: false,
  backupEnabled: true,
  autoCheckUpdates: true,
  codexBinaryPath: '',
  antigravityBinaryPath: '',
  codexOnboardingDismissed: false,
  productTourCompleted: false,
  seenProductTours: [],
  notificationReadKeys: [],
  contentAreasAutoDetect: true,
  contentAreasHistoryEnabled: true,
  contentAreasMusicEnabled: true,
  chatPanelWidth: CHAT_DOCK_DEFAULT_WIDTH,
  chatPanelHeight: CHAT_DOCK_DEFAULT_HEIGHT,
  chatFabHidden: false,
  chatFabX: null,
  chatFabY: null,
  musicExportFolder: '',
  worldClocks: DEFAULT_WORLD_CLOCKS.map((clock) => ({ ...clock })),
  motionFavoriteIds: [],
  motionSavedPresets: [],
}

export const settingsRepository = {
  get(): AppSettings {
    const rows = getDb().prepare('SELECT key, value FROM settings').all() as Array<{
      key: string
      value: string
    }>
    const settings = { ...DEFAULTS } as AppSettings & Record<string, unknown>
    let hasWorldClocks = false
    let hasDefaultAtlasAiProvider = false
    for (const row of rows) {
      if (isPrivateSecretSettingKey(row.key)) continue
      if (!PUBLIC_APP_SETTING_KEYS.has(row.key)) continue
      if (row.key === 'worldClocks') hasWorldClocks = true
      if (row.key === 'defaultAtlasAiProvider') hasDefaultAtlasAiProvider = true
      try {
        settings[row.key] = JSON.parse(row.value)
      } catch {
        settings[row.key] = row.value
      }
    }

    // Bancos anteriores à separação História/Música não têm projectsRoot gravado.
    if (!String(settings.projectsRoot || '').trim()) {
      settings.projectsRoot = DEFAULT_PROJECTS_ROOT
    }

    // Compat: skillLibraryRoot é a fonte oficial; espelha skillsPath legado.
    if (!settings.skillLibraryRoot && settings.skillsPath) {
      settings.skillLibraryRoot = settings.skillsPath
    }
    if (settings.skillLibraryRoot && settings.skillsPath !== settings.skillLibraryRoot) {
      settings.skillsPath = settings.skillLibraryRoot
    }

    const fromLegacy = String(settings.codexModel || '')
    const fromDefault = String(settings.defaultCodexModel || '')
    const resolved = resolveEffectiveCodexModel(fromDefault || fromLegacy)
    settings.defaultCodexModel = resolved
    settings.codexModel = resolved

    if (!String(settings.defaultCodexEffort || '').trim()) {
      settings.defaultCodexEffort = readConfiguredEffort() || ''
    }
    settings.defaultAntigravityModel = String(settings.defaultAntigravityModel || '')
    settings.defaultAntigravityEffort = String(settings.defaultAntigravityEffort || '')
    settings.defaultClaudeModel = String(settings.defaultClaudeModel || '').trim() || 'opus'
    settings.defaultClaudeEffort = String(settings.defaultClaudeEffort || '').trim() || 'high'
    settings.claudeBinaryPath = String(settings.claudeBinaryPath || '')
    settings.claudeIntegrationMode = normalizeClaudeIntegrationMode(settings.claudeIntegrationMode)
    settings.defaultAtlasAiProvider = hasDefaultAtlasAiProvider
      ? normalizeAtlasAiProvider(settings.defaultAtlasAiProvider)
      : DEFAULT_ATLAS_AI_PROVIDER
    settings.defaultEditingDirectorProvider = normalizeEditingDirectorProvider(
      settings.defaultEditingDirectorProvider,
      'antigravity',
    )
    settings.defaultEditingDirectorAutonomyMode = normalizeEditingDirectorAutonomyMode(
      settings.defaultEditingDirectorAutonomyMode,
      'assisted',
    )
    settings.defaultAiStudioImageModel =
      String(settings.defaultAiStudioImageModel || '').trim() || DEFAULT_AI_STUDIO_IMAGE_MODEL
    const rawProbeTimeout = Number(settings.flowAccountProbeTimeoutMs)
    settings.flowAccountProbeTimeoutMs =
      Number.isFinite(rawProbeTimeout) && rawProbeTimeout >= 5_000
        ? Math.min(180_000, Math.round(rawProbeTimeout))
        : 75_000
    const rawProbeRetries = Number(settings.flowAccountProbeMaxRetries)
    settings.flowAccountProbeMaxRetries =
      Number.isFinite(rawProbeRetries) && rawProbeRetries >= 0
        ? Math.min(5, Math.floor(rawProbeRetries))
        : 2
    settings.developerDiagnosticsMode = Boolean(settings.developerDiagnosticsMode)
    settings.allowExternalVideoAnalysis = Boolean(settings.allowExternalVideoAnalysis)

    settings.accountPhotoDataUrl = readImageDataUrl(String(settings.accountPhotoPath || ''))
    settings.notificationReadKeys = normalizeNotificationReadKeys(settings.notificationReadKeys)
    settings.seenProductTours = Array.isArray(settings.seenProductTours)
      ? settings.seenProductTours.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
      : []
    settings.worldClocks = normalizeWorldClocks(settings.worldClocks)
    settings.motionFavoriteIds = Array.isArray(settings.motionFavoriteIds)
      ? [...new Set(settings.motionFavoriteIds.filter((id): id is string => validateMotionModelId(id)))]
      : []
    settings.motionSavedPresets = normalizeSavedPresets(settings.motionSavedPresets, motionModelMetaById)

    // Bancos antigos sem a chave: grava uma vez para o fallback em memória não
    // "ressuscitar" fusos padrão depois que o usuário apagar algum.
    if (!hasWorldClocks) {
      getDb()
        .prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)')
        .run('worldClocks', JSON.stringify(settings.worldClocks))
    }

    return settings
  },

  update(patch: Partial<AppSettings>): AppSettings {
    const current = this.get()
    const next = {
      ...current,
      ...patch,
      ...(patch.worldClocks !== undefined
        ? { worldClocks: normalizeWorldClocks(patch.worldClocks) }
        : {}),
    }

    const keysToPersist = new Set<string>()
    for (const key of Object.keys(patch)) {
      if (TRANSIENT_SETTING_KEYS.has(key) || isPrivateSecretSettingKey(key)) continue
      if (!PUBLIC_APP_SETTING_KEYS.has(key)) continue
      if ((patch as Record<string, unknown>)[key] !== undefined) {
        keysToPersist.add(key)
      }
    }

    if (patch.skillLibraryRoot !== undefined) {
      next.skillsPath = patch.skillLibraryRoot
      keysToPersist.add('skillsPath')
    } else if (patch.skillsPath !== undefined && patch.skillLibraryRoot === undefined) {
      next.skillLibraryRoot = patch.skillsPath
      keysToPersist.add('skillLibraryRoot')
    }

    if (patch.defaultCodexModel !== undefined || patch.codexModel !== undefined) {
      const model = resolveEffectiveCodexModel(patch.defaultCodexModel ?? patch.codexModel)
      next.defaultCodexModel = model
      next.codexModel = model
      keysToPersist.add('defaultCodexModel')
      keysToPersist.add('codexModel')
      if (isRealCodexModelId(model)) {
        try {
          writeConfiguredModel(model)
        } catch {
          /* config.toml pode estar bloqueado — setting Atlas ainda vale via --model */
        }
      }
    }

    if (patch.defaultCodexEffort !== undefined) {
      const effort = String(patch.defaultCodexEffort || '').trim()
      next.defaultCodexEffort = effort
      keysToPersist.add('defaultCodexEffort')
      if (effort) {
        try {
          writeConfiguredEffort(effort)
        } catch {
          /* config.toml pode estar bloqueado — setting Atlas ainda vale via -c */
        }
      }
    }

    const upsert = getDb().prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)')
    const nextRecord = next as AppSettings & Record<string, unknown>
    for (const key of keysToPersist) {
      if (TRANSIENT_SETTING_KEYS.has(key) || isPrivateSecretSettingKey(key)) continue
      upsert.run(key, JSON.stringify(nextRecord[key]))
    }
    return this.get()
  },
}
