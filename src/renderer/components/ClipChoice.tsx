import { Clapperboard, MonitorPlay } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { Button } from './Button'
import { liveClipPath, previewClipPath } from '../lib/clipPaths'

/** As duas formas de fazer o clipe de um projeto. */
export function ClipChoice({ project, onChoose }: { project: { id: string; channelId?: string | null }; onChoose?: () => void }) {
  const navigate = useNavigate()
  const go = (target: string) => {
    onChoose?.()
    navigate(target)
  }
  return (
    <div className="flex flex-wrap gap-2">
      <Button icon={<MonitorPlay className="h-4 w-4" />} onClick={() => go(previewClipPath(project, null))}>Atlas Preview</Button>
      <Button variant="secondary" icon={<Clapperboard className="h-4 w-4" />} onClick={() => go(liveClipPath(project))}>Live Director</Button>
    </div>
  )
}
