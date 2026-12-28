import { useCallback, useEffect, useRef, useState } from 'react'
import { isReleaseArtActive, type ReleaseView } from '@shared/releasePackage'
import { useToast } from '../Toast'
import { getAtlasApi } from '../../lib/api'
import { onProjectsChanged } from '../../lib/projectEvents'

/** Estado do pacote de lançamento de uma música: uma leitura só para títulos, thumbs e capas. */
export function useRelease(projectId: string) {
  const api = getAtlasApi(), { pushError } = useToast()
  const [view, setView] = useState<ReleaseView | null>(null)
  const [failed, setFailed] = useState(false)
  const [running, setRunning] = useState(false)
  const [picked, setPicked] = useState(0)
  const titlesKey = view?.texts?.titles.map(t => t.title).join('\n') ?? ''
  useEffect(() => setPicked(0), [titlesKey])
  const alive = useRef(true), seq = useRef(0)
  const load = useCallback(async () => {
    const run = ++seq.current
    try {
      const next = await api.projects.releaseGet(projectId)
      if (alive.current && run === seq.current) { setView(next); setFailed(false) }
    } catch { if (alive.current && run === seq.current) setFailed(true) }
  }, [api, projectId])
  useEffect(() => { alive.current = true; void load(); return () => { alive.current = false } }, [load])
  // A letra é salva em Editar projeto; o aviso de falta dela precisa acompanhar.
  useEffect(() => onProjectsChanged(() => void load()), [load])
  const active = running || Boolean(view?.stage) || Boolean(view?.art.some(a => isReleaseArtActive(a.status)))
  useEffect(() => {
    if (!active) return
    const timer = window.setInterval(() => void load(), 4000)
    return () => window.clearInterval(timer)
  }, [active, load])
  const run = async <T,>(task: () => Promise<T>, message: string): Promise<T | undefined> => {
    setRunning(true)
    window.setTimeout(() => { if (alive.current) void load() }, 400)
    try { return await task() }
    catch (error) { if (alive.current) pushError(error, message); return undefined }
    finally { if (alive.current) { setRunning(false); void load() } }
  }
  /** Arte sem confirmação: depois do aviso de custo, libera o envio antigo e gera outra vez. */
  const resend = (sceneId: string, message: string) => run(async () => {
    const batch = await api.flowVideo.confirmReconciliation({ sceneId, confirmedPaidRun: true })
    if (!batch) throw new Error('O envio desta imagem não existe mais no Atlas.')
  }, message)
  async function addReferences() {
    const files = await api.dialog.selectImages({ projectId, title: 'Fotos de referência do artista' })
    if (files.length && view) await run(() => api.projects.releaseReferences(projectId, [...new Set([...view.references.filter(r => r.source === 'manual').map(r => r.path), ...files])].slice(-6)), 'Não foi possível adicionar as referências.')
  }
  const chosen = view?.texts?.titles[picked] ?? view?.texts?.titles[0]
  return { api, view, failed, load, run, resend, addReferences, chosen, setPicked, busy: running || Boolean(view?.stage) }
}
export type Release = ReturnType<typeof useRelease>
