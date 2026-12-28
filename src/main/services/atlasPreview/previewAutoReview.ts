/**
 * Regras da conferência automática sobre o plano da montagem: o que a IA confere, o que é refeito e o que fica para a pessoa.
 * Aqui não há IA, Flow nem disco; quem chama grava o plano.
 */
import { dependentReferenceJobs, displayImage, type PreviewProject, type PreviewReferenceJob, type PreviewScene } from '../../../shared/atlasPreview/contracts'
import { applyPromptFixes, DEFAULT_FIX, MAX_IMAGE_RETRIES, type FrameFlag, type ImageReviewMark, type PreviewAutoReview } from '../../../shared/atlasPreview/imageReview'

const NOT_CREATED = 'O Flow não criou a nova imagem; a anterior foi mantida.'
const pending = (scene: PreviewScene) => ['queued', 'running', 'uncertain'].includes(scene.generation?.status ?? '')
const currentImage = (scene: PreviewScene) => {
  const image = displayImage(scene)
  return image?.inputRevision === scene.inputRevision ? image : undefined
}
const review = (p: PreviewProject): PreviewAutoReview | undefined => p.automation?.imageReview
const canRetry = (r: PreviewAutoReview, retries: number) => retries < MAX_IMAGE_RETRIES && r.used < r.limit
const flagsOf = (flags: readonly FrameFlag[], id: string) => {
  const own = flags.filter((f) => f.sceneId === id)
  return { notes: own.map((f) => f.note), fixes: own.map((f) => f.fix?.with.trim() ? f.fix : { replace: '', with: DEFAULT_FIX[f.problem] }) }
}
/** Travada, aprovada ou com o texto mudado depois que a produção automática o escreveu: a IA não refaz. */
const untouched = (scene: PreviewScene, mark: ImageReviewMark | undefined) =>
  !scene.locked && !scene.chosenImageId && scene.inputRevision === (mark?.inputRevision ?? 1)

/** Cenas da produção automática com imagem atual ainda não conferida, na ordem do clipe. */
export function scenesToReview(p: PreviewProject): PreviewScene[] {
  const r = review(p)
  if (!r) return []
  return p.scenes.filter((s) => {
    const image = currentImage(s), mark = r.scenes[s.id]
    if (!image || !p.automation!.sceneReferences[s.id] || s.locked || s.chosenImageId || pending(s)) return false
    return !mark || (mark.state === 'sent' && mark.imageId !== image.id)
  }).sort((a, b) => a.start - b.start)
}

/** `images`: imagem que a IA viu em cada cena. O que mudou enquanto ela conferia fica para a próxima vez. */
export function recordSceneReview(p: PreviewProject, images: Record<string, string>, flags: readonly FrameFlag[]): void {
  const r = review(p)!
  for (const scene of p.scenes) {
    const imageId = images[scene.id]
    if (!imageId || currentImage(scene)?.id !== imageId) continue
    const mark = r.scenes[scene.id], retries = mark?.retries ?? 0, { notes, fixes } = flagsOf(flags, scene.id)
    const redo = notes.length > 0 && untouched(scene, mark) && retries < MAX_IMAGE_RETRIES
    r.scenes[scene.id] = { imageId, retries, notes, state: !notes.length ? 'ok' : redo ? 'redo' : 'person', inputRevision: scene.inputRevision, ...(redo ? { fixes } : {}) }
  }
}

/** Corrige o texto das próximas cenas da fila e devolve as que devem ser enviadas ao Flow. */
export function prepareSceneRedos(p: PreviewProject, max: number): string[] {
  const r = review(p), ids: string[] = []
  if (!r) return ids
  for (const scene of p.scenes) {
    const mark = r.scenes[scene.id]
    if (mark?.state !== 'redo' || pending(scene)) continue
    // Mudou depois da conferência: vale o que a pessoa fez.
    if (!untouched(scene, mark) || currentImage(scene)?.id !== mark.imageId) { mark.state = 'ok'; mark.notes = []; continue }
    if (!canRetry(r, mark.retries)) { mark.state = 'person'; continue }
    if (ids.length === max) break
    mark.previousPrompt = scene.imagePrompt
    scene.imagePrompt = applyPromptFixes(scene.imagePrompt, mark.fixes ?? [])
    scene.inputRevision++
    Object.assign(mark, { state: 'sent', inputRevision: scene.inputRevision, retries: mark.retries + 1 })
    r.used++
    ids.push(scene.id)
  }
  return ids
}

/** Nova imagem que não saiu: a cena volta ao texto e à imagem de antes. Devolve se algo mudou. */
export function settleSceneRedos(p: PreviewProject): boolean {
  const r = review(p)
  let changed = false
  if (!r) return changed
  for (const scene of p.scenes) {
    const mark = r.scenes[scene.id]
    if (mark?.state !== 'sent' || pending(scene) || mark.previousPrompt === undefined) continue
    changed = true
    const previous = scene.images.find((i) => i.id === mark.imageId)
    const arrived = scene.images.some((i) => i.id !== mark.imageId && i.inputRevision === scene.inputRevision)
    if (!arrived && previous && scene.inputRevision === mark.inputRevision) {
      scene.imagePrompt = mark.previousPrompt
      previous.inputRevision = scene.inputRevision
      scene.generation = null
      mark.state = canRetry(r, mark.retries) ? 'redo' : 'person'
      if (mark.state === 'person') mark.notes = [...mark.notes, NOT_CREATED]
    }
    mark.previousPrompt = undefined
  }
  return changed
}

/** Só o que o Flow criou nesta produção: foto importada e versão escolhida pela pessoa ficam de fora. */
export function referencesToReview(p: PreviewProject): PreviewReferenceJob[] {
  const r = review(p)
  if (!r) return []
  return p.automation!.references.filter((j) => {
    const mark = r.references[j.key]
    return j.status === 'ready' && !!j.referenceId && !!j.flowSceneId && !mark?.byPerson && mark?.imageId !== j.referenceId
  })
}

export function recordReferenceReview(p: PreviewProject, images: Record<string, string>, flags: readonly FrameFlag[]): void {
  const r = review(p)!
  for (const job of p.automation!.references) {
    const imageId = images[job.key], mark = r.references[job.key]
    if (!imageId || job.referenceId !== imageId || job.status !== 'ready' || mark?.byPerson) continue
    const retries = mark?.retries ?? 0, { notes, fixes } = flagsOf(flags, job.key), redo = notes.length > 0 && retries < MAX_IMAGE_RETRIES
    r.references[job.key] = { imageId, retries, notes, state: !notes.length ? 'ok' : redo ? 'redo' : 'person', ...(redo ? { fixes } : {}) }
  }
}

/** Corrige as reprovadas e devolve todas as que voltam à fila, com as que dependem delas. */
export function prepareReferenceRedos(p: PreviewProject): PreviewReferenceJob[] {
  const r = review(p)
  if (!r) return []
  const again = new Set<PreviewReferenceJob>()
  for (const job of p.automation!.references) {
    const mark = r.references[job.key]
    if (mark?.state !== 'redo') continue
    const wave = [job, ...dependentReferenceJobs(p.automation!.references, job.key).filter((d) => !r.references[d.key]?.byPerson)].filter((j) => !again.has(j))
    if (r.used + wave.length > r.limit) { mark.state = 'person'; continue }
    job.prompt = applyPromptFixes(job.prompt, mark.fixes ?? [])
    mark.fixes = undefined
    r.used += wave.length
    for (const j of wave) again.add(j)
  }
  for (const job of again) {
    const mark = r.references[job.key]
    r.references[job.key] = { imageId: mark?.imageId ?? job.referenceId ?? '', retries: (mark?.retries ?? 0) + 1, state: 'sent', notes: mark?.notes ?? [] }
  }
  return [...again]
}

/** Referências que continuam com defeito depois das tentativas. */
export const referencesForPerson = (p: PreviewProject): PreviewReferenceJob[] =>
  (p.automation?.references ?? []).filter((j) => { const mark = review(p)?.references[j.key]; return mark?.state === 'person' && mark.imageId === j.referenceId })

/** A pessoa importou, trocou ou aceitou a referência: a IA não mexe mais nela. */
export function acceptReference(p: PreviewProject, job: PreviewReferenceJob): void {
  const r = review(p)
  if (r) r.references[job.key] = { imageId: job.referenceId ?? '', retries: r.references[job.key]?.retries ?? 0, state: 'ok', notes: [], byPerson: true }
}
