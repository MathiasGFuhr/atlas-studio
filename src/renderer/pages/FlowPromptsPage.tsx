import { Navigate, useSearchParams } from 'react-router-dom'
import { MUSIC_FLOW_STUDIO_PATH } from '@shared/workspaceCapabilities'
import { useOptionalActiveProject } from '../hooks/useActiveProject'
import { readLipsyncProjectId } from '../lib/flowPromptSource'

/** Compatibilidade: atalhos e links antigos abrem a preparação no projeto correspondente. */
export function FlowPromptsPage() {
  const activeProject = useOptionalActiveProject()
  const [params] = useSearchParams()
  const projectId = params.get('projeto') || activeProject?.activeProjectId || readLipsyncProjectId()
  const next = new URLSearchParams({ aba: 'preparation' })
  if (projectId) next.set('projeto', projectId)
  return <Navigate to={`${MUSIC_FLOW_STUDIO_PATH}?${next.toString()}`} replace />
}
