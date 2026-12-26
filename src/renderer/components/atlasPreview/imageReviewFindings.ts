import { displayImage, type PreviewProject, type PreviewScene } from '../../../shared/atlasPreview/contracts'
import type { FrameProblem, PreviewImageReview } from '../../../shared/atlasPreview/imageReview'

export interface ReviewFinding { scene: PreviewScene; note: string; problem?: FrameProblem }

const clock = (seconds: number) => `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`

export function reviewFindings(project: PreviewProject, report: PreviewImageReview): ReviewFinding[] {
  const current = (id: string) => {
    const scene = project.scenes.find((s) => s.id === id)
    return scene && displayImage(scene)?.id === report.images[id] ? scene : null
  }
  const findings: ReviewFinding[] = []
  for (const { sceneIds: [first, second] } of report.pairs) {
    const a = current(first), b = current(second)
    if (a && b) findings.push({ scene: b, note: `Quase igual à imagem de "${a.title}" (${clock(a.start)})` })
  }
  for (const id of report.unreadable) {
    const scene = current(id)
    if (scene) findings.push({ scene, note: 'O arquivo da imagem não pôde ser lido' })
  }
  for (const flag of report.ai?.flags ?? []) {
    const scene = current(flag.sceneId)
    if (scene) findings.push({ scene, problem: flag.problem, note: flag.note })
  }
  return findings
}
