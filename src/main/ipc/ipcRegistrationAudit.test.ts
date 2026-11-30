import fs from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { IPC } from '../../shared/types'

const REPO_ROOT = path.resolve(__dirname, '../../..')
const MAIN_SRC_ROOT = path.join(REPO_ROOT, 'src', 'main')
const PRELOAD_ENTRY = path.join(REPO_ROOT, 'src', 'preload', 'index.ts')

function collectTsFiles(dir: string, acc: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === 'dist-electron') {
        continue
      }
      collectTsFiles(full, acc)
    } else if (/\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) {
      acc.push(full)
    }
  }
  return acc
}

function buildIpcLookup(): Map<string, string> {
  const map = new Map<string, string>()
  for (const [namespace, entries] of Object.entries(IPC)) {
    for (const [key, value] of Object.entries(entries)) {
      map.set(`IPC.${namespace}.${key}`, value)
    }
  }
  return map
}

function resolveChannelExpr(expr: ts.Expression, sf: ts.SourceFile, ipcLookup: Map<string, string>): string | null {
  if (ts.isStringLiteral(expr) || ts.isNoSubstitutionTemplateLiteral(expr)) {
    return expr.text
  }
  const text = expr.getText(sf).replace(/\s+/g, '')
  if (ipcLookup.has(text)) {
    return ipcLookup.get(text)!
  }
  return null
}

describe('Auditoria global e regressão contra duplicidade de registros IPC', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.resetModules()
  })

  it('mantém todos os nomes de canais em IPC (src/shared/types.ts) globalmente únicos', () => {
    const seen = new Map<string, string[]>()
    for (const [namespace, entries] of Object.entries(IPC)) {
      for (const [key, channel] of Object.entries(entries)) {
        const ref = `IPC.${namespace}.${key}`
        const list = seen.get(channel) ?? []
        list.push(ref)
        seen.set(channel, list)
      }
    }

    const duplicates = [...seen.entries()].filter(([, refs]) => refs.length > 1)
    expect(duplicates).toEqual([])
  })

  it('garante implementação canônica única para cada canal ipcMain.handle/handleOnce em todo src/main e cobertura 100% do preload', () => {
    const ipcLookup = buildIpcLookup()
    const mainFiles = collectTsFiles(MAIN_SRC_ROOT)
    const registrations = new Map<string, Array<{ file: string; line: number; method: string }>>()
    const unresolved: Array<{ file: string; line: number; expr: string }> = []

    for (const filePath of mainFiles) {
      const sourceText = fs.readFileSync(filePath, 'utf8')
      const sf = ts.createSourceFile(filePath, sourceText, ts.ScriptTarget.Latest, true)
      const visit = (node: ts.Node) => {
        if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
          const receiver = node.expression.expression.getText(sf).trim()
          const method = node.expression.name.text
          if (receiver === 'ipcMain' && (method === 'handle' || method === 'handleOnce')) {
            const firstArg = node.arguments[0]
            const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1
            if (firstArg) {
              const resolved = resolveChannelExpr(firstArg, sf, ipcLookup)
              if (!resolved) {
                unresolved.push({
                  file: path.relative(REPO_ROOT, filePath),
                  line,
                  expr: firstArg.getText(sf),
                })
              } else {
                const list = registrations.get(resolved) ?? []
                list.push({ file: path.relative(REPO_ROOT, filePath), line, method })
                registrations.set(resolved, list)
              }
            }
          }
        }
        ts.forEachChild(node, visit)
      }
      visit(sf)
    }

    expect(unresolved).toEqual([])

    const duplicateChannels = [...registrations.entries()]
      .filter(([, locs]) => locs.length > 1)
      .map(([channel, locs]) => ({ channel, locs }))

    expect(duplicateChannels).toEqual([])

    // Regressão específica dos 4 canais de fila/lote de frames do AI Studio
    for (const criticalChannel of [
      IPC.aiStudio.startSceneFrameBatch,
      IPC.aiStudio.pauseSceneFrameBatch,
      IPC.aiStudio.resumeSceneFrameBatch,
      IPC.aiStudio.cancelSceneFrameBatch,
    ]) {
      expect(registrations.get(criticalChannel)).toHaveLength(1)
    }

    // Garante que todo ipcRenderer.invoke no preload tem handler canônico correspondente no main
    const preloadText = fs.readFileSync(PRELOAD_ENTRY, 'utf8')
    const preloadSf = ts.createSourceFile(PRELOAD_ENTRY, preloadText, ts.ScriptTarget.Latest, true)
    const invokedChannels = new Set<string>()
    const visitPreload = (node: ts.Node) => {
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
        const receiver = node.expression.expression.getText(preloadSf).trim()
        const method = node.expression.name.text
        if (receiver === 'ipcRenderer' && method === 'invoke' && node.arguments[0]) {
          const resolved = resolveChannelExpr(node.arguments[0], preloadSf, ipcLookup)
          if (resolved) invokedChannels.add(resolved)
        }
      }
      ts.forEachChild(node, visitPreload)
    }
    visitPreload(preloadSf)

    const missingInMain = [...invokedChannels].filter((ch) => !registrations.has(ch))
    expect(missingInMain).toEqual([])
  })

  it('registra todos os handlers com semântica estrita do Electron sem duplicidade e protege contra re-registro no mesmo ciclo de vida', async () => {
    vi.resetModules()

    const registeredHandlers = new Map<string, (...args: unknown[]) => unknown>()
    const handleSpy = vi.fn((channel: string, listener: (...args: unknown[]) => unknown) => {
      if (registeredHandlers.has(channel)) {
        throw new Error(`Attempted to register a second handler for '${channel}'`)
      }
      registeredHandlers.set(channel, listener)
    })
    const protocolHandles = new Map<string, (...args: unknown[]) => unknown>()
    const protocolHandleSpy = vi.fn((scheme: string, handler: (...args: unknown[]) => unknown) => {
      if (protocolHandles.has(scheme)) {
        throw new Error(`Attempted to register a second protocol handler for '${scheme}'`)
      }
      protocolHandles.set(scheme, handler)
    })

    vi.doMock('electron', () => ({
      ipcMain: {
        handle: handleSpy,
        handleOnce: handleSpy,
        on: vi.fn(),
        once: vi.fn(),
        removeHandler: vi.fn(),
      },
      protocol: {
        registerSchemesAsPrivileged: vi.fn(),
        handle: protocolHandleSpy,
      },
      app: {
        isPackaged: false,
        getPath: vi.fn(() => path.join(REPO_ROOT, '.tmp-ipc-test')),
        getAppPath: vi.fn(() => REPO_ROOT),
        getVersion: vi.fn(() => '2.0.27'),
        setName: vi.fn(),
        setPath: vi.fn(),
        on: vi.fn(),
      },
      BrowserWindow: {
        getAllWindows: vi.fn(() => []),
        getFocusedWindow: vi.fn(() => null),
      },
      dialog: {
        showOpenDialog: vi.fn(),
        showSaveDialog: vi.fn(),
        showErrorBox: vi.fn(),
      },
      clipboard: {
        writeText: vi.fn(),
        readText: vi.fn(() => ''),
      },
      shell: {
        openExternal: vi.fn(),
        openPath: vi.fn(),
      },
      net: {
        fetch: vi.fn(),
      },
      safeStorage: {
        isEncryptionAvailable: vi.fn(() => false),
        encryptString: vi.fn((s: string) => Buffer.from(s)),
        decryptString: vi.fn((b: Buffer) => b.toString('utf8')),
      },
    }))

    vi.doMock('../services/account/accountService', () => ({
      accountService: {
        getSession: vi.fn(async () => ({ user: null })),
        onSessionChanged: vi.fn(),
      },
    }))

    vi.doMock('../services/teamChat/teamChatService', () => ({
      teamChatService: {
        attachWindow: vi.fn(),
        start: vi.fn(async () => undefined),
        stop: vi.fn(),
      },
    }))

    const { registerIpcHandlers } = await import('./handlers')
    const { registerAiStudioHandlers, getAiStudioOrchestrator } = await import('./aiStudioHandlers')
    const { registerEditorHandlers } = await import('./editorHandlers')
    const { registerFlowStudioHandlers } = await import('./flowStudioHandlers')
    const { registerAtlasMediaProtocol } = await import('../services/media/atlasMediaProtocol')

    const mockDeps = {
      codexService: {} as never,
      runtimeManager: {} as never,
      antigravityService: {} as never,
      chatService: {} as never,
      agentModelCatalog: {
        onChange: vi.fn(),
        getAll: vi.fn(async () => ({})),
        refresh: vi.fn(async () => undefined),
        refreshAll: vi.fn(async () => undefined),
      } as never,
      getMainWindow: () => null,
    }

    // 1. Primeiro registro completo deve passar sem qualquer erro de duplicidade
    expect(() => registerIpcHandlers(mockDeps)).not.toThrow()
    const totalAfterFirstPass = handleSpy.mock.calls.length
    expect(totalAfterFirstPass).toBeGreaterThanOrEqual(300)
    expect(registeredHandlers.has(IPC.aiStudio.startSceneFrameBatch)).toBe(true)
    expect(registeredHandlers.has(IPC.aiStudio.pauseSceneFrameBatch)).toBe(true)
    expect(registeredHandlers.has(IPC.aiStudio.resumeSceneFrameBatch)).toBe(true)
    expect(registeredHandlers.has(IPC.aiStudio.cancelSceneFrameBatch)).toBe(true)

    // 2. Chamadas repetidas no mesmo ciclo de vida devem ser idempotentes (sem re-registrar canais)
    expect(() => registerIpcHandlers(mockDeps)).not.toThrow()
    expect(() => registerAiStudioHandlers()).not.toThrow()
    expect(() => registerEditorHandlers(() => null)).not.toThrow()
    expect(() => registerFlowStudioHandlers()).not.toThrow()
    expect(handleSpy).toHaveBeenCalledTimes(totalAfterFirstPass)

    // 3. Protocolo atlas-media também deve ser idempotente no mesmo ciclo de vida
    expect(() => registerAtlasMediaProtocol()).not.toThrow()
    expect(() => registerAtlasMediaProtocol()).not.toThrow()
    expect(protocolHandleSpy).toHaveBeenCalledTimes(1)

    // 4. Handler canônico de aiStudio:startSceneFrameBatch deve encaminhar todos os parâmetros das filas independentes
    const orchestrator = getAiStudioOrchestrator()
    const startSpy = vi
      .spyOn(orchestrator, 'startSceneFrameBatch')
      .mockResolvedValue({ ok: true } as never)

    const startHandler = registeredHandlers.get(IPC.aiStudio.startSceneFrameBatch)!
    await startHandler(
      {},
      {
        runId: 'run-abba-pai',
        approvalMode: 'autonomous',
        maxRetriesPerScene: 3,
        scope: 'all_scenes',
        autoChainBrollVideos: true,
        brollDownloadQuality: 'original',
      },
    )

    expect(startSpy).toHaveBeenCalledTimes(1)
    expect(startSpy).toHaveBeenCalledWith('run-abba-pai', expect.any(String), {
      approvalMode: 'autonomous',
      maxRetriesPerScene: 3,
      scope: 'all_scenes',
      autoChainBrollVideos: true,
      brollDownloadQuality: 'original',
    })
  })
})
