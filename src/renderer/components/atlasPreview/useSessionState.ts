import { useCallback, useEffect, useRef, useState } from 'react'

function readStored<T>(key: string, initial: T): T {
  try {
    const raw = sessionStorage.getItem(key)
    return raw === null ? initial : (JSON.parse(raw) as T)
  } catch {
    return initial
  }
}

/** Estado que sobrevive a sair da tela e voltar, até o Atlas fechar. Guarda rascunhos ainda não salvos. */
export function useSessionState<T>(key: string, initial: T): [T, (next: T | ((previous: T) => T)) => void] {
  const [value, setValue] = useState<T>(() => readStored(key, initial))
  const initialJson = useRef(JSON.stringify(initial))
  useEffect(() => {
    try {
      const json = JSON.stringify(value)
      if (json === initialJson.current) sessionStorage.removeItem(key)
      else sessionStorage.setItem(key, json)
    } catch {
      /* Sem espaço no armazenamento: o rascunho segue só na tela. */
    }
  }, [key, value])
  return [value, useCallback((next) => setValue(next), [])]
}
