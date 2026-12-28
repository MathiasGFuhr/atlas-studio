import { displayImage, type PreviewProject, type PreviewScene } from '../../../shared/atlasPreview/contracts'
import type { FrameProblem, PreviewImageReview } from '../../../shared/atlasPreview/imageReview'

export interface ReviewFinding { scene: PreviewScene; note: string; problem?: FrameProblem }

const clock = (seconds: number) => `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`

export interface AutoReviewSummary { text: string; findings: ReviewFinding[] }

/** O que a conferência da produção automática fez e o que deixou para a pessoa; null quando ela não rodou. */
export function autoReviewSummary(project: PreviewProject): AutoReviewSummary | null {
  const review = project.automation?.imageReview
  const marks = Object.entries(review?.scenes ?? {})
  if (!review || (!marks.length && !review.skipped?.scenes)) return null
  // Tentativa que o Flow não entregou não conta como refeita.
  const redone = marks.filter(([id, m]) => m.retries > 0 && project.scenes.find((s) => s.id === id)?.images[0]?.id !== m.imageId).length
  const findings = project.scenes.flatMap((scene) => {
    const mark = review.scenes[scene.id]
    // Aprovar ou trocar a imagem já é a decisão da pessoa.
    return mark?.state === 'person' && !scene.chosenImageId && displayImage(scene)?.id === mark.imageId ? [{ scene, note: mark.notes.join(' · ') }] : []
  })
  const text = [
    marks.length ? `A IA conferiu ${marks.length === 1 ? '1 cena' : `${marks.length} cenas`} e ${redone ? `refez ${redone}` : 'não refez nenhuma'}.` : '',
    findings.length ? `${findings.length === 1 ? '1 cena espera' : `${findings.length} cenas esperam`} a sua decisão.` : '',
    review.skipped?.scenes ? `A conferência automática não terminou: ${review.skipped.scenes}` : '',
  ].filter(Boolean).join(' ')
  return { text, findings }
}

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
