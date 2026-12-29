/** Em que ponto está o clipe de um projeto, para o card dizer o que acontece sem abrir. */
export type ClipStage = 'scenes' | 'references' | 'images' | 'videos' | 'editing'
export type ClipStepActivity = 'checking' | 'redoing'
export type ClipStep = {
  stage: ClipStage
  /** Ação específica dentro da etapa quando não é a criação inicial. */
  activity?: ClipStepActivity
  /** Quantos itens com defeito estão sendo refeitos pela IA. */
  redoing?: number
  done?: number
  total?: number
  /** Parado: nada anda sem alguém agir. */
  halt?: 'paused' | 'failed' | 'review' | 'produce'
  error?: string
  /** Montagem sem criação automática: nada roda sozinho. */
  manual?: boolean
}

export const CLIP_STAGES: readonly { id: ClipStage; label: string }[] = [
  { id: 'scenes', label: 'Cenas' },
  { id: 'references', label: 'Referências' },
  { id: 'images', label: 'Imagens' },
  { id: 'videos', label: 'Vídeos' },
  { id: 'editing', label: 'Edição' },
]

type ClipStepScene = {
  id?: string
  images?: { id?: string; inputRevision?: number }[]
  chosenImageId?: string | null
  locked?: boolean
  inputRevision?: number
  generation?: { status?: string } | null
}
type ClipStepReviewMark = { imageId?: string; state?: string }

/** Só o que a etapa precisa do plan.json e do estado dos vídeos. */
export type ClipStepPlan = {
  scenes?: ClipStepScene[]
  approvedRevision?: number | null
  automation?: {
    status: string
    phase: string
    interrupted?: boolean
    error?: string
    references?: { key?: string; status: string; referenceId?: string }[]
    sceneReferences?: Record<string, unknown>
    direction?: { total: number; written: number }
    imageReview?: {
      checking?: { kind: 'references' | 'scenes'; done: number; total: number }
      skipped?: { references?: string; scenes?: string }
      references?: Record<string, ClipStepReviewMark>
      scenes?: Record<string, ClipStepReviewMark>
    }
  }
}
export type ClipStepVideo = { revision?: number; status?: string; error?: string; scenes?: { status: string }[] }

const isPendingGen = (status?: string) => status === 'queued' || status === 'running' || status === 'uncertain'

function latestSceneImage(scene: ClipStepScene): { id?: string; inputRevision?: number } | undefined {
  const imgs = scene.images
  if (!imgs?.length) return undefined
  if (scene.inputRevision != null) {
    for (let i = imgs.length - 1; i >= 0; i--) {
      if (imgs[i]?.inputRevision === scene.inputRevision) return imgs[i]
    }
    return undefined
  }
  return imgs[imgs.length - 1]
}

function hasNewImageForSent(scene: ClipStepScene, mark: ClipStepReviewMark): boolean {
  const current = latestSceneImage(scene)
  return Boolean(current?.id && mark.imageId && current.id !== mark.imageId)
}

export function clipStep(plan: ClipStepPlan, video?: ClipStepVideo | null): ClipStep {
  const scenes = plan.scenes ?? []
  const approved = plan.approvedRevision
  if (approved != null && video?.scenes?.length && video.revision === approved) {
    const wanted = video.scenes.filter((s) => s.status !== 'skipped')
    const done = wanted.filter((s) => s.status === 'ready').length
    if (done === wanted.length) return { stage: 'editing' }
    const step: ClipStep = { stage: 'videos', done, total: wanted.length }
    if (video.status === 'paused') step.halt = 'paused'
    else if (video.status === 'failed' || video.status === 'uncertain') step.halt = 'failed'
    else if (video.status === 'prepared') step.halt = 'produce'
    if (video.error) step.error = video.error
    return step
  }
  if (approved != null) return { stage: 'videos', halt: 'produce' }

  const images = { done: scenes.filter((s) => s.images?.length).length, total: scenes.length }
  const automation = plan.automation
  if (!automation) return scenes.length ? { stage: 'images', ...images, manual: true } : { stage: 'scenes', manual: true }
  if (automation.status === 'review') return { stage: 'images', ...images, halt: 'review' }

  const review = automation.imageReview
  let step: ClipStep
  if (automation.phase === 'analyzing') {
    const direction = automation.direction
    step = { stage: 'scenes', ...(direction?.total ? { done: direction.written, total: direction.total } : {}) }
  } else if (automation.phase === 'references') {
    const references = automation.references ?? []
    const ready = references.filter((r) => r.status === 'ready').length
    const refMarks = review?.references ?? {}
    const refsNeedPerson =
      automation.status === 'paused' &&
      !automation.interrupted &&
      references.length > 0 &&
      ready === references.length &&
      references.some((r) => {
        const mark = r.key != null ? refMarks[r.key] : undefined
        return mark?.state === 'person' && (!mark.imageId || !r.referenceId || mark.imageId === r.referenceId)
      })
    if (refsNeedPerson) return { stage: 'references', done: ready, total: references.length, halt: 'review' }

    const redoingRefs = references.filter(
      (r) => r.status !== 'ready' && r.key != null && ['redo', 'sent'].includes(refMarks[r.key]?.state ?? ''),
    )
    if (review?.checking?.kind === 'references') {
      step = { stage: 'references', activity: 'checking' }
    } else if (redoingRefs.length) {
      step = { stage: 'references', activity: 'redoing', redoing: redoingRefs.length, done: ready, total: references.length }
    } else {
      step = { stage: 'references', ...(references.length ? { done: ready, total: references.length } : {}) }
    }
  } else {
    const sceneMarks = review?.scenes ?? {}
    const isActivelyRedoing = (s: ClipStepScene) => {
      const mark = s.id != null ? sceneMarks[s.id] : undefined
      if (mark?.state !== 'sent') return false
      return isPendingGen(s.generation?.status) || !hasNewImageForSent(s, mark)
    }
    const redoingScenes = scenes.filter((s) => {
      const mark = s.id != null ? sceneMarks[s.id] : undefined
      if (!mark) return false
      if (mark.state === 'redo') return true
      return mark.state === 'sent' && (isPendingGen(s.generation?.status) || !hasNewImageForSent(s, mark))
    })
    const hasInitialQueue = scenes.some((s) => {
      if (s.images?.length || s.locked) return false
      if (automation.sceneReferences && s.id != null && !automation.sceneReferences[s.id]) return false
      return !['failed', 'cancelled', 'uncertain'].includes(s.generation?.status ?? '')
    })
    const reviewable = review && !review.skipped?.scenes
      ? scenes.filter((s) => {
          if (!s.id || !s.images?.length || s.locked || s.chosenImageId) return false
          if (automation.sceneReferences && !automation.sceneReferences[s.id]) return false
          return true
        })
      : []
    const waitingReview = reviewable.filter((s) => {
      if (isPendingGen(s.generation?.status)) return false
      const mark = sceneMarks[s.id!]
      return !mark || (mark.state === 'sent' && hasNewImageForSent(s, mark))
    })

    if (review?.checking?.kind === 'scenes') {
      step = {
        stage: 'images',
        activity: 'checking',
        ...(review.checking.total ? { done: review.checking.done, total: review.checking.total } : {}),
      }
    } else if (scenes.some(isActivelyRedoing)) {
      step = {
        stage: 'images',
        activity: 'redoing',
        redoing: redoingScenes.length,
        done: Math.max(0, images.total - redoingScenes.length),
        total: images.total,
      }
    } else if (!hasInitialQueue && waitingReview.length > 0) {
      step = {
        stage: 'images',
        activity: 'checking',
        done: Math.max(0, reviewable.length - waitingReview.length),
        total: reviewable.length,
      }
    } else if (redoingScenes.length > 0) {
      step = {
        stage: 'images',
        activity: 'redoing',
        redoing: redoingScenes.length,
        done: Math.max(0, images.total - redoingScenes.length),
        total: images.total,
      }
    } else {
      step = { stage: 'images', ...images }
    }
  }

  if (automation.status === 'failed') step.halt = 'failed'
  else if (automation.status === 'paused' || automation.interrupted) step.halt = 'paused'
  if (automation.error) step.error = automation.error
  return step
}

const running: Record<ClipStage, string> = {
  scenes: 'Escrevendo as cenas',
  references: 'Preparando referências',
  images: 'Criando imagens',
  videos: 'Criando vídeos',
  editing: 'Vídeos prontos: falta editar e exportar',
}
const where: Record<ClipStage, string> = {
  scenes: 'nas cenas',
  references: 'nas referências',
  images: 'nas imagens',
  videos: 'nos vídeos',
  editing: 'na edição',
}
const checkingLabel: Record<ClipStage, string> = {
  scenes: 'cenas',
  references: 'referências',
  images: 'imagens',
  videos: 'vídeos',
  editing: 'edição',
}

function redoingTarget(stage: ClipStage, count?: number): string {
  if (stage === 'references') {
    if (count === 1) return '1 referência'
    return count ? `${count} referências` : 'referências'
  }
  if (count === 1) return '1 imagem'
  return count ? `${count} imagens` : 'imagens'
}

export function describeClipStep(step: ClipStep | undefined): { text: string; alert: boolean } {
  if (!step) return { text: 'Sem clipe começado', alert: false }
  if (step.halt === 'review') {
    return {
      text: step.stage === 'references' ? 'Precisa de você: revisar as referências' : 'Precisa de você: revisar as imagens',
      alert: true,
    }
  }
  if (step.halt === 'produce') return { text: 'Precisa de você: produzir os vídeos', alert: true }
  const count = step.total ? ` · ${step.done ?? 0} de ${step.total}` : ''
  if (step.halt === 'paused') {
    if (step.activity === 'checking') return { text: `Pausado ao conferir ${checkingLabel[step.stage]}${count}`, alert: true }
    if (step.activity === 'redoing') return { text: `Pausado ao refazer ${redoingTarget(step.stage, step.redoing)}`, alert: true }
    return { text: `Pausado ${where[step.stage]}${count}`, alert: true }
  }
  if (step.halt === 'failed') {
    if (step.activity === 'checking') return { text: `Erro ao conferir ${checkingLabel[step.stage]}${count}`, alert: true }
    if (step.activity === 'redoing') return { text: `Erro ao refazer ${redoingTarget(step.stage, step.redoing)}`, alert: true }
    return { text: `Erro ${where[step.stage]}${count}`, alert: true }
  }
  if (step.manual) {
    return { text: step.total ? `Montagem manual · ${step.done} de ${step.total} imagens` : 'Clipe criado, sem cenas', alert: false }
  }
  if (step.activity === 'checking') return { text: `Conferindo ${checkingLabel[step.stage]}${count}`, alert: false }
  if (step.activity === 'redoing') return { text: `Refazendo ${redoingTarget(step.stage, step.redoing)} com defeito`, alert: false }
  return { text: running[step.stage] + count, alert: false }
}

/** Quem precisa de você vem primeiro; projetos sem clipe ficam por último. */
export function clipStepRank(step: ClipStep | undefined): number {
  if (!step) return 2
  return describeClipStep(step).alert ? 0 : 1
}
