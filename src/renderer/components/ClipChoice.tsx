import { MonitorPlay } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { Button } from './Button'
import { previewClipPath } from '../lib/clipPaths'

/** Abre o criador do clipe com a música do projeto já escolhida. */
export function ClipChoice({ project }: { project: { id: string; channelId?: string | null } }) {
  const navigate = useNavigate()
  return <Button icon={<MonitorPlay className="h-4 w-4" />} onClick={() => navigate(previewClipPath(project, null))}>Atlas Preview</Button>
}
