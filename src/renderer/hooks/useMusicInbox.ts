import { useCallback, useEffect, useRef, useState } from 'react'
import type { MusicInboxSnapshot } from '@shared/musicInbox'
import { getAtlasApi } from '../lib/api'
import { notifyProjectsChanged } from '../lib/projectEvents'

const EMPTY: MusicInboxSnapshot = { items: [], folders: [], errors: [] }

/** Projetos a fazer, atualizado sempre que o app importa ou conclui uma música. */
export function useMusicInbox() {
  const [snapshot, setSnapshot] = useState<MusicInboxSnapshot>(EMPTY)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const sequence = useRef(0)

  const reload = useCallback(async () => {
    const current = ++sequence.current
    try {
      // Sem a ponte (telas de teste), o catálogo segue como se não houvesse nada a fazer.
      const next = (await getAtlasApi().musicInbox?.snapshot()) ?? EMPTY
      if (current !== sequence.current) return
      setSnapshot(next)
      setError('')
    } catch (failure) {
      if (current !== sequence.current) return
      setError(failure instanceof Error ? failure.message : 'Não foi possível ler Projetos a fazer.')
    } finally {
      if (current === sequence.current) setLoading(false)
    }
  }, [])

  useEffect(() => {
    void reload()
    const stop = getAtlasApi().musicInbox?.onChanged(() => {
      void reload()
      notifyProjectsChanged()
    })
    return () => {
      ++sequence.current
      stop?.()
    }
  }, [reload])

  const apply = useCallback((next: MusicInboxSnapshot) => {
    ++sequence.current
    setSnapshot(next)
    notifyProjectsChanged()
  }, [])

  return { snapshot, loading, error, reload, apply }
}
