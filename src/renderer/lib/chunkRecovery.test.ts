import { describe, expect, it, vi } from 'vitest'
import {
  CHUNK_RELOAD_COOLDOWN_MS,
  CHUNK_RELOAD_GUARD_KEY,
  attemptChunkErrorRecovery,
  canAttemptChunkReload,
  clearChunkReloadGuard,
  installChunkRecoveryListeners,
  isChunkLoadError,
  type ChunkRecoveryStorageLike,
} from './chunkRecovery'

function createMemoryStorage(): ChunkRecoveryStorageLike {
  const map = new Map<string, string>()
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value)
    },
    removeItem: (key) => {
      map.delete(key)
    },
  }
}

describe('chunkRecovery', () => {
  it('identifica erros de import dinâmico e preload CSS do Vite/Electron', () => {
    expect(
      isChunkLoadError(
        new TypeError(
          'Failed to fetch dynamically imported module: file:///C:/Projetos/AtlasStudio-wt-unified/dist/assets/FinanceiroPage-DbF-fY16.js',
        ),
      ),
    ).toBe(true)
    expect(isChunkLoadError(new Error('Unable to preload CSS for ./assets/FinanceiroPage-abc.css'))).toBe(true)
    expect(isChunkLoadError(new Error('Importing a module script failed.'))).toBe(true)
    expect(isChunkLoadError(new Error('error loading dynamically imported module'))).toBe(true)
    expect(isChunkLoadError({ name: 'ChunkLoadError', message: 'boom' })).toBe(true)
    expect(
      isChunkLoadError(
        new Error('Falha ao abrir rota', {
          cause: new TypeError('Failed to fetch dynamically imported module: file:///x.js'),
        }),
      ),
    ).toBe(true)
  })

  it('não confunde erros comuns de runtime com erro de chunk', () => {
    expect(isChunkLoadError(new TypeError("Cannot read properties of undefined (reading 'map')"))).toBe(false)
    expect(isChunkLoadError(new Error('Network request failed'))).toBe(false)
    expect(isChunkLoadError(null)).toBe(false)
    expect(isChunkLoadError(undefined)).toBe(false)
  })

  it('recarrega uma vez, bloqueia loop dentro do cooldown e volta a permitir após o cooldown', () => {
    const storage = createMemoryStorage()
    const reload = vi.fn()
    const chunkError = new TypeError(
      'Failed to fetch dynamically imported module: file:///C:/app/dist/assets/FinanceiroPage-DbF-fY16.js',
    )

    expect(canAttemptChunkReload({ storage, now: 1_000 })).toBe(true)
    expect(attemptChunkErrorRecovery(chunkError, { storage, reload, now: 1_000 })).toBe(true)
    expect(reload).toHaveBeenCalledTimes(1)
    expect(storage.getItem(CHUNK_RELOAD_GUARD_KEY)).toBe('1000')

    // Dentro da janela de cooldown não tenta recarregar de novo (evita loop infinito).
    expect(canAttemptChunkReload({ storage, now: 1_000 + CHUNK_RELOAD_COOLDOWN_MS - 1 })).toBe(false)
    expect(
      attemptChunkErrorRecovery(chunkError, {
        storage,
        reload,
        now: 1_000 + CHUNK_RELOAD_COOLDOWN_MS - 1,
      }),
    ).toBe(false)
    expect(reload).toHaveBeenCalledTimes(1)

    // Após o cooldown (ex.: novo rebuild minutos depois), volta a permitir auto-reload.
    expect(
      attemptChunkErrorRecovery(chunkError, {
        storage,
        reload,
        now: 1_000 + CHUNK_RELOAD_COOLDOWN_MS,
      }),
    ).toBe(true)
    expect(reload).toHaveBeenCalledTimes(2)

    clearChunkReloadGuard(storage)
    expect(storage.getItem(CHUNK_RELOAD_GUARD_KEY)).toBeNull()
  })

  it('não recarrega se o storage não estiver acessível (evita loop sem guarda)', () => {
    const reload = vi.fn()
    const brokenStorage: ChunkRecoveryStorageLike = {
      getItem: () => {
        throw new Error('blocked')
      },
      setItem: () => {
        throw new Error('blocked')
      },
      removeItem: () => {
        throw new Error('blocked')
      },
    }
    const chunkError = new TypeError('Failed to fetch dynamically imported module: file:///a.js')

    expect(attemptChunkErrorRecovery(chunkError, { storage: null, reload })).toBe(false)
    expect(attemptChunkErrorRecovery(chunkError, { storage: brokenStorage, reload })).toBe(false)
    expect(reload).not.toHaveBeenCalled()
  })

  it('trata unhandledrejection apenas para erros de chunk', () => {
    const storage = createMemoryStorage()
    const reload = vi.fn()
    const handlers: Array<(event: PromiseRejectionEvent) => void> = []
    const target = {
      addEventListener: vi.fn((type: string, cb: EventListenerOrEventListenerObject) => {
        if (type === 'unhandledrejection' && typeof cb === 'function') {
          handlers.push(cb as (event: PromiseRejectionEvent) => void)
        }
      }),
      removeEventListener: vi.fn(),
    }

    const dispose = installChunkRecoveryListeners({
      target: target as unknown as Pick<Window, 'addEventListener' | 'removeEventListener'>,
      storage,
      reload,
      now: () => 5_000,
    })

    expect(handlers).toHaveLength(1)
    const handler = handlers[0]!

    const normalPrevent = vi.fn()
    handler({
      reason: new Error('Erro de negócio qualquer'),
      preventDefault: normalPrevent,
    } as unknown as PromiseRejectionEvent)
    expect(reload).not.toHaveBeenCalled()
    expect(normalPrevent).not.toHaveBeenCalled()

    const chunkPrevent = vi.fn()
    handler({
      reason: new TypeError('Failed to fetch dynamically imported module: file:///chunk.js'),
      preventDefault: chunkPrevent,
    } as unknown as PromiseRejectionEvent)
    expect(reload).toHaveBeenCalledTimes(1)
    expect(chunkPrevent).toHaveBeenCalledTimes(1)

    dispose()
    expect(target.removeEventListener).toHaveBeenCalledWith('unhandledrejection', expect.any(Function))
  })
})
