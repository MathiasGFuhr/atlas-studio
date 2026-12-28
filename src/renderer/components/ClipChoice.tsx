import { Clapperboard, MonitorPlay } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { useOptionalOwnerStationAccess } from '../hooks/useOwnerStationAccess'
import { Button } from './Button'
import { liveClipPath, previewClipPath } from '../lib/clipPaths'

/** Formas de fazer o clipe de um projeto (Live Director fica restrito à estação autorizada). */
export function ClipChoice({ project, onChoose }: { project: { id: string; channelId?: string | null }; onChoose?: () => void }) {
  const navigate = useNavigate()
  const { allowed: canUseLiveDirector } = useOptionalOwnerStationAccess()
  const go = (target: string) => {
    onChoose?.()
    navigate(target)
  }
  return (
    <div className="flex flex-wrap gap-2">
      <Button icon={<MonitorPlay className="h-4 w-4" />} onClick={() => go(previewClipPath(project, null))}>Atlas Preview</Button>
      {canUseLiveDirector && (
        <Button variant="secondary" icon={<Clapperboard className="h-4 w-4" />} onClick={() => go(liveClipPath(project))}>Live Director</Button>
      )}
    </div>
  )
}
