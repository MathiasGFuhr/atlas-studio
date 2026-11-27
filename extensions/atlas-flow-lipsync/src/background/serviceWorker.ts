import type { AtlasBridgeConfig, BackgroundRequest } from '../types'

const CONFIG_STORAGE_KEY = 'atlas_flow_bridge_config'
const DEFAULT_PORT = 47821

type ArmedCapture = {
  projectId: string
  sceneNumber: number
  mode: 'auto' | 'manual'
  armedAt: number
  downloadId: number | null
}

const ARMED_CAPTURE_STORAGE_KEY = 'atlas_flow_armed_4k_capture'
const ARMED_CAPTURE_TIMEOUT_MS = 180_000

let armedCapture: ArmedCapture | null = null
let attachedDebuggerTabId: number | null = null

function getCaptureStorage(): chrome.storage.StorageArea {
  return chrome.storage.session ?? chrome.storage.local
}

async function persistArmedCapture(capture: ArmedCapture | null): Promise<void> {
  armedCapture = capture
  try {
    const storage = getCaptureStorage()
    if (capture) {
      await storage.set({ [ARMED_CAPTURE_STORAGE_KEY]: capture })
    } else {
      await storage.remove(ARMED_CAPTURE_STORAGE_KEY)
    }
  } catch {
    /* ignore */
  }
}

async function hydrateArmedCapture(): Promise<ArmedCapture | null> {
  if (armedCapture) {
    if (Date.now() - armedCapture.armedAt > ARMED_CAPTURE_TIMEOUT_MS) {
      await persistArmedCapture(null)
      return null
    }
    return armedCapture
  }
  try {
    const data = await getCaptureStorage().get(ARMED_CAPTURE_STORAGE_KEY)
    const stored = data[ARMED_CAPTURE_STORAGE_KEY] as ArmedCapture | undefined
    if (!stored || !stored.projectId || !stored.sceneNumber) return null
    if (Date.now() - stored.armedAt > ARMED_CAPTURE_TIMEOUT_MS) {
      await persistArmedCapture(null)
      return null
    }
    armedCapture = stored
    return stored
  } catch {
    return null
  }
}

async function ensureDebuggerAttached(tabId: number): Promise<void> {
  if (attachedDebuggerTabId === tabId) return
  if (attachedDebuggerTabId !== null) {
    await chrome.debugger.detach({ tabId: attachedDebuggerTabId }).catch(() => undefined)
    attachedDebuggerTabId = null
  }
  await chrome.debugger.attach({ tabId }, '1.3')
  attachedDebuggerTabId = tabId
}

async function detachDebuggerIfAttached(): Promise<void> {
  if (attachedDebuggerTabId === null) return
  const tabId = attachedDebuggerTabId
  attachedDebuggerTabId = null
  await chrome.debugger.detach({ tabId }).catch(() => undefined)
}

chrome.debugger.onDetach.addListener((source) => {
  if (source.tabId && source.tabId === attachedDebuggerTabId) {
    attachedDebuggerTabId = null
  }
})

async function dispatchTrustedType(tabId: number, text: string): Promise<void> {
  await ensureDebuggerAttached(tabId)
  await chrome.debugger.sendCommand({ tabId }, 'Input.insertText', { text })
}

const KEY_CODES: Record<'Enter' | 'Escape' | 'Backspace' | 'ArrowDown', { code: string; windowsVirtualKeyCode: number }> = {
  Enter: { code: 'Enter', windowsVirtualKeyCode: 13 },
  Escape: { code: 'Escape', windowsVirtualKeyCode: 27 },
  Backspace: { code: 'Backspace', windowsVirtualKeyCode: 8 },
  ArrowDown: { code: 'ArrowDown', windowsVirtualKeyCode: 40 },
}

async function dispatchTrustedKey(
  tabId: number,
  key: 'Enter' | 'Escape' | 'Backspace' | 'ArrowDown',
): Promise<void> {
  await ensureDebuggerAttached(tabId)
  const spec = KEY_CODES[key]
  const target = { tabId }
  await chrome.debugger.sendCommand(target, 'Input.dispatchKeyEvent', {
    type: 'rawKeyDown',
    key,
    code: spec.code,
    windowsVirtualKeyCode: spec.windowsVirtualKeyCode,
  })
  await chrome.debugger.sendCommand(target, 'Input.dispatchKeyEvent', {
    type: 'keyUp',
    key,
    code: spec.code,
    windowsVirtualKeyCode: spec.windowsVirtualKeyCode,
  })
}

async function dispatchTrustedHover(tabId: number, x: number, y: number): Promise<void> {
  await ensureDebuggerAttached(tabId)
  await chrome.debugger.sendCommand({ tabId }, 'Input.dispatchMouseEvent', {
    type: 'mouseMoved',
    x,
    y,
    button: 'none',
    clickCount: 0,
  })
}

async function dispatchTrustedClick(
  tabId: number,
  x: number,
  y: number,
  hoverFirst = false,
): Promise<void> {
  await ensureDebuggerAttached(tabId)
  const target = { tabId }
  await chrome.debugger.sendCommand(target, 'Input.dispatchMouseEvent', {
    type: 'mouseMoved',
    x,
    y,
    button: 'none',
    clickCount: 0,
  })
  if (hoverFirst) {
    await new Promise((r) => setTimeout(r, 90))
  }
  await chrome.debugger.sendCommand(target, 'Input.dispatchMouseEvent', {
    type: 'mousePressed',
    x,
    y,
    button: 'left',
    clickCount: 1,
  })
  await chrome.debugger.sendCommand(target, 'Input.dispatchMouseEvent', {
    type: 'mouseReleased',
    x,
    y,
    button: 'left',
    clickCount: 1,
  })
}

const FLOW_URL_PATTERNS = [
  'https://labs.google/*',
  'https://flow.google/*',
  'https://*.flow.google/*',
  'https://flow.google.com/*',
]

function isFlowDownloadSource(item: chrome.downloads.DownloadItem): boolean {
  const urls = [item.url, item.finalUrl, item.referrer].filter(Boolean).map((u) => u!.toLowerCase())
  if (
    urls.some(
      (u) =>
        u.includes('labs.google') ||
        u.includes('flow.google') ||
        u.includes('googleusercontent.com') ||
        u.includes('usercontent.google.com') ||
        u.includes('storage.googleapis.com') ||
        u.includes('googleapis.com') ||
        u.includes('gstatic.com') ||
        u.includes('ggpht.com') ||
        u.startsWith('blob:') ||
        u.startsWith('data:image/'),
    )
  ) {
    return true
  }
  const mime = (item.mime ?? '').toLowerCase()
  if (mime.startsWith('image/')) return true
  const filename = (item.filename ?? '').toLowerCase()
  return /\.(png|jpe?g|webp)$/i.test(filename)
}

function guessImageExt(item: chrome.downloads.DownloadItem): string {
  const mime = (item.mime ?? '').toLowerCase()
  if (mime === 'image/jpeg' || mime === 'image/jpg') return '.jpg'
  if (mime === 'image/webp') return '.webp'
  if (mime === 'image/png') return '.png'
  const lowerName = (item.filename ?? '').toLowerCase()
  if (lowerName.endsWith('.jpg') || lowerName.endsWith('.jpeg')) return '.jpg'
  if (lowerName.endsWith('.webp')) return '.webp'
  return '.png'
}

async function readConfig(): Promise<AtlasBridgeConfig> {
  const data = await chrome.storage.local.get(CONFIG_STORAGE_KEY)
  const stored = data[CONFIG_STORAGE_KEY] as Partial<AtlasBridgeConfig> | undefined
  return {
    port: typeof stored?.port === 'number' && stored.port > 0 ? stored.port : DEFAULT_PORT,
    token: typeof stored?.token === 'string' ? stored.token : '',
  }
}

async function saveConfig(config: AtlasBridgeConfig): Promise<AtlasBridgeConfig> {
  const clean: AtlasBridgeConfig = {
    port: Math.max(1024, Math.min(65535, Math.floor(Number(config.port) || DEFAULT_PORT))),
    token: String(config.token ?? '').trim(),
  }
  await chrome.storage.local.set({ [CONFIG_STORAGE_KEY]: clean })
  return clean
}

async function findFlowTab(): Promise<chrome.tabs.Tab | null> {
  const inCurrent = await chrome.tabs.query({ url: FLOW_URL_PATTERNS, currentWindow: true })
  const activeInCurrent = inCurrent.find((t) => t.active)
  if (activeInCurrent) return activeInCurrent
  if (inCurrent[0]) return inCurrent[0]
  const tabs = await chrome.tabs.query({ url: FLOW_URL_PATTERNS })
  if (tabs.length === 0) return null
  const active = tabs.find((t) => t.active)
  return active ?? tabs[0] ?? null
}

function broadcastEvent(payload: Record<string, unknown>) {
  void chrome.runtime.sendMessage(payload).catch(() => undefined)
}

// Abre o Side Panel ao clicar no ícone da extensão
void chrome.sidePanel
  .setPanelBehavior({ openPanelOnActionClick: true })
  .catch(() => undefined)

function applyFilenameSuggestion(
  capture: ArmedCapture,
  item: chrome.downloads.DownloadItem,
  suggest: (suggestion?: chrome.downloads.FilenameSuggestion) => void,
) {
  if (Date.now() - capture.armedAt > ARMED_CAPTURE_TIMEOUT_MS) {
    void persistArmedCapture(null)
    suggest()
    return
  }
  if (capture.downloadId !== null && capture.downloadId !== item.id) {
    suggest()
    return
  }
  if (!isFlowDownloadSource(item)) {
    suggest()
    return
  }

  capture.downloadId = item.id
  capture.armedAt = Date.now()
  void persistArmedCapture(capture)
  const ext = guessImageExt(item)
  suggest({
    filename: `.atlas-flow-tmp/scene-${capture.sceneNumber}-${Date.now()}${ext}`,
    conflictAction: 'uniquify',
  })
}

chrome.downloads.onCreated.addListener((item) => {
  void (async () => {
    const capture = await hydrateArmedCapture()
    if (!capture || capture.downloadId !== null) return
    if (!isFlowDownloadSource(item)) return
    capture.downloadId = item.id
    capture.armedAt = Date.now()
    await persistArmedCapture(capture)
  })()
})

// Roteia downloads 4K armados para pasta temporária oculta para não sujar Downloads do Windows
chrome.downloads.onDeterminingFilename.addListener((item, suggest) => {
  if (armedCapture) {
    applyFilenameSuggestion(armedCapture, item, suggest)
    return
  }
  void hydrateArmedCapture().then((capture) => {
    if (!capture) {
      suggest()
      return
    }
    applyFilenameSuggestion(capture, item, suggest)
  })
  return true
})

chrome.downloads.onChanged.addListener((delta) => {
  if (delta.state?.current !== 'interrupted' && delta.state?.current !== 'complete') return

  void (async () => {
    const capture = await hydrateArmedCapture()
    if (!capture) return

    if (capture.downloadId === null) {
      const candidates = await chrome.downloads.search({ id: delta.id })
      const candidate = candidates[0]
      if (!candidate || !isFlowDownloadSource(candidate)) return
      capture.downloadId = delta.id
      await persistArmedCapture(capture)
    }

    if (capture.downloadId !== delta.id) return

    if (delta.state?.current === 'interrupted') {
      await persistArmedCapture(null)
      broadcastEvent({
        type: 'DOWNLOAD_4K_FAILED',
        projectId: capture.projectId,
        sceneNumber: capture.sceneNumber,
        error: delta.error?.current || 'Download 4K interrompido pelo navegador.',
      })
      return
    }

    await persistArmedCapture(null)

    try {
      const items = await chrome.downloads.search({ id: delta.id })
      const item = items[0]
      if (!item?.filename) {
        throw new Error('Caminho do arquivo baixado não retornado pelo Chrome.')
      }

      const config = await readConfig()
      if (!config.token) {
        throw new Error('Token do Atlas não configurado na extensão.')
      }

      const response = await fetch(`http://127.0.0.1:${config.port}/api/ingest-4k`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Atlas-Token': config.token,
        },
        body: JSON.stringify({
          projectId: capture.projectId,
          sceneNumber: capture.sceneNumber,
          tempFilePath: item.filename,
          mimeType: item.mime || null,
        }),
      })

      const data = (await response.json()) as {
        ok?: boolean
        savedPath?: string
        replaced?: boolean
        error?: string
      }

      if (!response.ok || !data.ok || !data.savedPath) {
        throw new Error(data.error || `Falha no Atlas (HTTP ${response.status}).`)
      }

      // Remove a entrada da barra de downloads do Chrome para deixar tudo limpo
      await chrome.downloads.erase({ id: delta.id }).catch(() => undefined)

      broadcastEvent({
        type: 'DOWNLOAD_4K_COMPLETED',
        projectId: capture.projectId,
        sceneNumber: capture.sceneNumber,
        savedPath: data.savedPath,
        replaced: Boolean(data.replaced),
      })
    } catch (error) {
      broadcastEvent({
        type: 'DOWNLOAD_4K_FAILED',
        projectId: capture.projectId,
        sceneNumber: capture.sceneNumber,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  })()
})

chrome.runtime.onMessage.addListener((message: BackgroundRequest, _sender, sendResponse) => {
  if (!message || typeof message !== 'object' || !String(message.type ?? '').startsWith('BG_')) {
    return
  }

  void (async () => {
    try {
      switch (message.type) {
        case 'BG_GET_CONFIG': {
          const config = await readConfig()
          sendResponse({ ok: true, config })
          return
        }

        case 'BG_SAVE_CONFIG': {
          const config = await saveConfig(message.config)
          sendResponse({ ok: true, config })
          return
        }

        case 'BG_FIND_FLOW_TAB': {
          const tab = await findFlowTab()
          sendResponse({
            ok: true,
            tab: tab ? { id: tab.id, url: tab.url ?? '', title: tab.title ?? '' } : null,
          })
          return
        }

        case 'BG_RELAY_TO_FLOW_TAB': {
          const tab = await findFlowTab()
          if (!tab?.id) {
            sendResponse({
              ok: false,
              error: 'Abra uma aba do Google Flow (labs.google/fx ou flow.google) no Chrome.',
            })
            return
          }
          try {
            const response = await chrome.tabs.sendMessage(tab.id, message.payload)
            sendResponse(response)
          } catch {
            // Se a aba do Flow já estava aberta antes de instalar/atualizar, injeta content.js automaticamente
            try {
              await chrome.scripting.executeScript({
                target: { tabId: tab.id },
                files: ['content.js'],
              })
              const retryResponse = await chrome.tabs.sendMessage(tab.id, message.payload)
              sendResponse(retryResponse)
            } catch {
              sendResponse({
                ok: false,
                error:
                  'Não foi possível comunicar com a aba do Google Flow. Recarregue a aba (F5) e clique em Testar.',
              })
            }
          }
          return
        }

        case 'BG_ARM_4K_CAPTURE': {
          await persistArmedCapture({
            projectId: message.projectId,
            sceneNumber: Math.max(1, Math.floor(Number(message.sceneNumber))),
            mode: message.mode,
            armedAt: Date.now(),
            downloadId: null,
          })
          sendResponse({ ok: true })
          return
        }

        case 'BG_CANCEL_4K_CAPTURE': {
          await persistArmedCapture(null)
          sendResponse({ ok: true })
          return
        }

        case 'BG_PING': {
          await hydrateArmedCapture()
          sendResponse({ ok: true })
          return
        }

        case 'BG_TRUSTED_HOVER': {
          const tabId = _sender.tab?.id ?? (await findFlowTab())?.id
          if (!tabId) {
            sendResponse({ ok: false, error: 'Aba do Flow não encontrada.' })
            return
          }
          await dispatchTrustedHover(tabId, message.x, message.y)
          sendResponse({ ok: true })
          return
        }

        case 'BG_TRUSTED_CLICK': {
          const tabId = _sender.tab?.id ?? (await findFlowTab())?.id
          if (!tabId) {
            sendResponse({ ok: false, error: 'Aba do Flow não encontrada.' })
            return
          }
          await dispatchTrustedClick(tabId, message.x, message.y, Boolean(message.hoverFirst))
          sendResponse({ ok: true })
          return
        }

        case 'BG_TRUSTED_TYPE': {
          const tabId = _sender.tab?.id ?? (await findFlowTab())?.id
          if (!tabId) {
            sendResponse({ ok: false, error: 'Aba do Flow não encontrada.' })
            return
          }
          await dispatchTrustedType(tabId, message.text)
          sendResponse({ ok: true })
          return
        }

        case 'BG_TRUSTED_KEY': {
          const tabId = _sender.tab?.id ?? (await findFlowTab())?.id
          if (!tabId) {
            sendResponse({ ok: false, error: 'Aba do Flow não encontrada.' })
            return
          }
          await dispatchTrustedKey(tabId, message.key)
          sendResponse({ ok: true })
          return
        }

        case 'BG_DETACH_DEBUGGER': {
          await detachDebuggerIfAttached()
          sendResponse({ ok: true })
          return
        }

        default:
          sendResponse({ ok: false, error: 'Ação de background desconhecida.' })
      }
    } catch (error) {
      sendResponse({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  })()

  return true
})
