const readKeyListeners = new Set<(keys: string[]) => void>()

export function notifyNotificationReadKeysChanged(keys: string[]): void {
  for (const listener of readKeyListeners) {
    try {
      listener(keys)
    } catch {
      /* listener isolado */
    }
  }
}

export function onNotificationReadKeysChanged(listener: (keys: string[]) => void): () => void {
  readKeyListeners.add(listener)
  return () => {
    readKeyListeners.delete(listener)
  }
}
