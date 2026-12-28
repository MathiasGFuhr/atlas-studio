import { useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import type { Project } from '@shared/types'
import { productionPath } from '@shared/productionCenter'
import { getAtlasApi } from '../../lib/api'
import { projectHomePath } from '../../lib/clipPaths'
import { useOptionalOwnerStationAccess } from '../../hooks/useOwnerStationAccess'
import { useToast } from '../Toast'

/** O endereço do projeto sem aba abre a tela inicial dele, sem deixar um passo no histórico. */
export function ProjectHomeRedirect({ project }: { project: Project }) {
  const api = getAtlasApi()
  const navigate = useNavigate()
  const { pushError } = useToast()
  const { allowed, ready } = useOptionalOwnerStationAccess()

  useEffect(() => {
    if (!ready) return
    let live = true
    async function open() {
      try {
        const states = allowed ? (await api.projects.clipStates?.()) ?? {} : {}
        if (live) navigate(projectHomePath(project, allowed, states), { replace: true })
      } catch (error) {
        if (!live) return
        pushError(error, 'Não foi possível abrir o clipe.')
        navigate(productionPath(project.id, 'cuts'), { replace: true })
      }
    }
    void open()
    return () => { live = false }
  }, [api, allowed, ready, project.id, project.channelId])

  return <p role="status" className="p-8 text-sm text-muted">Abrindo o projeto...</p>
}
