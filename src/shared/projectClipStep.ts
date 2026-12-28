/** Em que ponto está o clipe de um projeto, para o card dizer o que acontece sem abrir. */
export type ClipStage = 'scenes' | 'references' | 'images' | 'videos' | 'editing'
export type ClipStep = {
  stage: ClipStage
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

/** Só o que a etapa precisa do plan.json e do estado dos vídeos. */
export type ClipStepPlan = {
  scenes?: { images?: unknown[] }[]
  approvedRevision?: number | null
  automation?: {
    status: string
    phase: string
    interrupted?: boolean
    error?: string
    references?: { status: string }[]
    direction?: { total: number; written: number }
  }
}
export type ClipStepVideo = { revision?: number; status?: string; error?: string; scenes?: { status: string }[] }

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

  let step: ClipStep
  if (automation.phase === 'analyzing') {
    const direction = automation.direction
    step = { stage: 'scenes', ...(direction?.total ? { done: direction.written, total: direction.total } : {}) }
  } else if (automation.phase === 'references') {
    const references = automation.references ?? []
    step = { stage: 'references', ...(references.length ? { done: references.filter((r) => r.status === 'ready').length, total: references.length } : {}) }
  } else step = { stage: 'images', ...images }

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

export function describeClipStep(step: ClipStep | undefined): { text: string; alert: boolean } {
  if (!step) return { text: 'Sem clipe começado', alert: false }
  if (step.halt === 'review') return { text: 'Precisa de você: revisar as imagens', alert: true }
  if (step.halt === 'produce') return { text: 'Precisa de você: produzir os vídeos', alert: true }
  const count = step.total ? ` · ${step.done ?? 0} de ${step.total}` : ''
  if (step.halt === 'paused') return { text: `Pausado ${where[step.stage]}${count}`, alert: true }
  if (step.halt === 'failed') return { text: `Erro ${where[step.stage]}${count}`, alert: true }
  if (step.manual) {
    return { text: step.total ? `Montagem manual · ${step.done} de ${step.total} imagens` : 'Clipe criado, sem cenas', alert: false }
  }
  return { text: running[step.stage] + count, alert: false }
}

/** Quem precisa de você vem primeiro; projetos sem clipe ficam por último. */
export function clipStepRank(step: ClipStep | undefined): number {
  if (!step) return 2
  return describeClipStep(step).alert ? 0 : 1
}
