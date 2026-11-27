import type { TeamChatPeer } from '@shared/account'
import { TASKS_CHANGED_EVENT } from '@shared/tasks'
import type { AppSettings, AtlasTask, Channel } from '@shared/types'
import type { AtlasApi } from '../../preload/index'
import { CHANNELS_CHANGED_EVENT } from './channelEvents'
import { getAtlasApi } from './api'
import { SETTINGS_CHANGED_EVENT } from './settingsEvents'

/**
 * Janela suficiente para juntar os efeitos de montagem da Home, topbar e sidebar.
 * Não é um cache de dados durável: os eventos de domínio invalidam imediatamente.
 */
const INITIAL_READ_TTL_MS = 2_000

type ShortCache<T> = {
  owner: AtlasApi | null
  generation: number
  hasValue: boolean
  value: T | undefined
  expiresAt: number
  inFlight: Promise<T> | null
}

function createShortCache<T>(): ShortCache<T> {
  return {
    owner: null,
    generation: 0,
    hasValue: false,
    value: undefined,
    expiresAt: 0,
    inFlight: null,
  }
}

const settingsCache = createShortCache<AppSettings>()
const tasksCache = createShortCache<AtlasTask[]>()
const channelsCache = createShortCache<Channel[]>()
const onlinePeersCache = createShortCache<TeamChatPeer[]>()

function invalidate<T>(cache: ShortCache<T>) {
  cache.generation += 1
  cache.hasValue = false
  cache.value = undefined
  cache.expiresAt = 0
  cache.inFlight = null
}

function readThrough<T>(
  cache: ShortCache<T>,
  api: AtlasApi,
  loader: () => Promise<T>,
): Promise<T> {
  ensureInvalidationListeners()

  if (cache.owner !== api) {
    invalidate(cache)
    cache.owner = api
  }

  if (cache.hasValue && cache.expiresAt > Date.now()) {
    return Promise.resolve(cache.value as T)
  }
  if (cache.inFlight) return cache.inFlight

  const generation = cache.generation
  const request = loader()
    .then((value) => {
      // Um evento pode invalidar o cache enquanto o IPC ainda está em voo.
      if (cache.owner === api && cache.generation === generation) {
        cache.value = value
        cache.hasValue = true
        cache.expiresAt = Date.now() + INITIAL_READ_TTL_MS
      }
      return value
    })
    .finally(() => {
      if (cache.inFlight === request) cache.inFlight = null
    })

  cache.inFlight = request
  return request
}

let listenersInstalled = false

function ensureInvalidationListeners() {
  if (listenersInstalled || typeof window === 'undefined') return
  listenersInstalled = true
  window.addEventListener(TASKS_CHANGED_EVENT, () => invalidate(tasksCache))
  window.addEventListener(SETTINGS_CHANGED_EVENT, () => invalidate(settingsCache))
  window.addEventListener(CHANNELS_CHANGED_EVENT, () => invalidate(channelsCache))
}

/** Leituras compartilhadas do primeiro frame; também podem ser usadas pelo App. */
export function getCachedSettings(api: AtlasApi = getAtlasApi()): Promise<AppSettings> {
  return readThrough(settingsCache, api, () => api.settings.get())
}

export function getCachedTasks(api: AtlasApi = getAtlasApi()): Promise<AtlasTask[]> {
  return readThrough(tasksCache, api, () => api.tasks.list())
}

export function getCachedChannels(api: AtlasApi = getAtlasApi()): Promise<Channel[]> {
  return readThrough(channelsCache, api, () => api.channels.list())
}

export function getCachedOnlinePeers(api: AtlasApi = getAtlasApi()): Promise<TeamChatPeer[]> {
  return readThrough(onlinePeersCache, api, () => api.teamChat.listOnline())
}

