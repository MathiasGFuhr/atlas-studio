/**
 * Produção das três thumbs: direção, fotografia, tipografia, revisão e no máximo uma correção por proposta.
 * O estado fica gravado a cada passo; se o Atlas fechar no meio, a produção continua de onde parou.
 */
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { logger } from '../logging/logger'
import type { NeuralChatRuntimeDeps } from '../neural/NeuralChatService'
import type { AtlasAiProviderId } from '../../../shared/ai/providers'
import type { ReleaseArt } from '../../../shared/releasePackage'
import { isThumbProposal, MAX_THUMB_FLOW_REFS, selectThumbVisualRefs, thumbFixOf, thumbHeadline, thumbPhotoPrompt, THUMB_MAX_FIXES, type ThumbCheck, type ThumbDirection, type ThumbGuide, type ThumbReview, type ThumbProposal, type ThumbState, type ThumbVisualRef } from '../../../shared/thumbnailEngine'
import { thumbModel, type ThumbModelId } from '../../../shared/thumbnailModels'
import { composeThumbnail } from './thumbnailComposer'
import { directThumbs, ensureThumbGuide, layoutThumbs, rememberThumbFiles, reviewThumbs, thumbFileExists, type ThumbRendered, type ThumbSubject } from './thumbnailDirector'

export type ThumbArt = ReleaseArt & { style: ThumbProposal; thumb: ThumbState }
export const isThumbArt = (art: ReleaseArt): art is ThumbArt => Boolean(art.thumb) && isThumbProposal(art.style)

/** O que o pacote de lançamento oferece: estado gravado e envio ao Flow. */
export type ThumbPorts = {
  /** Artes desta música, já atualizadas com o que o Flow devolveu. */
  arts: () => ReleaseArt[]
  insert: (arts: ThumbArt[], after?: string) => void
  update: (id: string, patch: Partial<ReleaseArt>) => void
  send: (ids: string[]) => Promise<void>
  subject: () => Promise<ThumbSubject>
  used: () => string[]
}
const POLL_MS = 5000
/** Depois disso a produção para de esperar; abrir a tela de novo retoma. */
const PHOTO_WAIT_MS = 25 * 60_000
const message = (error: unknown) => error instanceof Error ? error.message : String(error)

function visualPoolOf(subject: ThumbSubject): ThumbVisualRef[] {
  if (subject.visualRefs?.length) return [...subject.visualRefs]
  return [
    ...(subject.characterSheet ? [{ key: 'singer', name: 'Look do artista', role: 'singer' as const, path: subject.characterSheet }] : []),
    ...(subject.bandSheet ? [{ key: 'band', name: 'BandSheet', role: 'band' as const, path: subject.bandSheet }] : []),
  ]
}

function fromDirection(d: ThumbDirection, guide: ThumbGuide, subject: ThumbSubject, fixes: number): Pick<ReleaseArt, 'concept' | 'lettering' | 'prompt' | 'status' | 'flowSceneId'> & { thumb: ThumbState } {
  const clip = d.photo.source === 'clip'
  const selectedVisuals = d.photo.source === 'flow'
    ? selectThumbVisualRefs(visualPoolOf(subject), d.proposal, d.photo.visuals, Math.max(1, MAX_THUMB_FLOW_REFS - d.photo.frames.length), thumbModel(d.model).empty)
    : []
  return {
    concept: d.concept, lettering: d.lettering, flowSceneId: null, status: clip ? 'running' : 'failed',
    prompt: d.photo.source === 'flow'
      ? thumbPhotoPrompt(d.photo.prompt, guide, {
          hasClipLook: selectedVisuals.some(r => r.role === 'singer'),
          hasBandSheet: selectedVisuals.some(r => r.role === 'band'),
          hasStageRef: selectedVisuals.some(r => r.role === 'stage' || r.role === 'camera'),
          hasObjectRefs: selectedVisuals.some(r => r.role === 'object' || r.role === 'audience'),
          hasFrames: d.photo.frames.length > 0, textSide: d.photo.textSide, model: d.model,
        })
      : '',
    thumb: {
      model: d.model, ...(d.extras.length ? { extras: d.extras } : {}),
      source: d.photo.source, step: clip ? 'finish' : 'photo', frames: d.photo.source === 'clip' ? [d.photo.frame] : d.photo.frames,
      ...(selectedVisuals.length ? { visuals: selectedVisuals.map(r => r.path) } : {}),
      ...(d.photo.source === 'clip' ? { photo: d.photo.frame } : {}), lettering: d.lettering, letteringReason: d.letteringReason, fixes,
    },
  }
}
const modelsOf = (arts: readonly ThumbArt[]): ThumbModelId[] => arts.flatMap(a => a.thumb.model ?? [])
const clipFramesOf = (arts: readonly ThumbArt[]) => arts.filter(a => a.thumb.source === 'clip').flatMap(a => a.thumb.frames)
/** A proposta mais nova de cada estratégia: é com ela que as demais precisam contrastar. */
function current(arts: readonly ThumbArt[], except: readonly ThumbProposal[]): ThumbArt[] {
  const seen = new Set<ThumbProposal>(except), newest = [...arts].sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  return newest.filter(a => a.status === 'ready' && !seen.has(a.style) && Boolean(seen.add(a.style)))
}

/** Cria as três propostas, ou outra versão de uma só. Volta quando a fotografia está escolhida ou enviada ao Flow. */
export async function startThumbs(ports: ThumbPorts, deps: NeuralChatRuntimeDeps, options: { only?: ThumbProposal; after?: string; provider?: AtlasAiProviderId | null; onSending?: () => void } = {}): Promise<void> {
  const subject = await ports.subject(), guide = await ensureThumbGuide(subject, deps, options.provider), existing = ports.arts().filter(isThumbArt)
  const directions = await directThumbs(subject, guide, deps, {
    used: ports.used(), usedFrames: clipFramesOf(existing), usedModels: modelsOf(existing), provider: options.provider,
    ...(options.only ? { only: options.only, others: current(existing, [options.only]).map(a => a.concept) } : {}),
  })
  options.onSending?.()
  const createdAt = new Date().toISOString()
  const fresh: ThumbArt[] = directions.map(d => ({ ...fromDirection(d, guide, subject, 0), id: randomUUID(), kind: 'thumbnail', style: d.proposal, typography: '', palette: guide.color, group: createdAt, createdAt }))
  ports.insert(fresh, options.after)
  const toFlow = fresh.filter(a => a.thumb.step === 'photo').map(a => a.id)
  if (toFlow.length) await ports.send(toFlow)
}

/** Sem lugar para a manchete a thumb nunca passa, mesmo que a revisão goste da foto. */
const withoutHeadline = (review: ThumbReview): ThumbReview => ({
  ...review, approved: false, failed: [...new Set<ThumbCheck>(['headline', ...review.failed])],
  note: 'A fotografia não deixa espaço para a manchete sem cobrir um rosto. A nova precisa de uma área calma de verdade.',
})

/** Uma passagem: tipografia, composição, revisão e a decisão sobre cada thumb. */
async function finishRound(ports: ThumbPorts, deps: NeuralChatRuntimeDeps, ready: readonly ThumbArt[], provider?: AtlasAiProviderId | null): Promise<void> {
  const subject = await ports.subject(), guide = await ensureThumbGuide(subject, deps, provider)
  // Produções começadas antes da manchete obrigatória chegam aqui sem texto: vale o nome da música.
  const headlineOf = (art: ThumbArt) => art.thumb.lettering || thumbHeadline(subject)
  const layouts = await layoutThumbs(subject, guide, ready.map(a => ({ proposal: a.style, model: a.thumb.model, extras: (a.thumb.extras ?? []).filter(thumbFileExists), concept: a.concept, lettering: headlineOf(a), photo: a.thumb.photo!, problem: a.thumb.problem })), deps, provider)
  const rendered: Array<ThumbRendered & { art: ThumbArt; fits: boolean }> = []
  for (const art of ready) {
    const layout = layouts[art.style]!, target = path.join(subject.dir, `${art.id}-${art.thumb.fixes}.jpg`)
    const { placement } = await composeThumbnail({ photo: art.thumb.photo!, extras: (art.thumb.extras ?? []).filter(thumbFileExists), layout, target })
    rendered.push({ art, proposal: art.style, model: art.thumb.model, file: target, lettering: layout.text, fromClip: art.thumb.source === 'clip', fits: Boolean(placement) })
  }
  const others = current(ports.arts().filter(isThumbArt), ready.map(a => a.style)).filter(a => thumbFileExists(a.filePath))
  const reviews = await reviewThumbs(subject, guide, rendered, others.map(a => ({ concept: a.concept, file: a.filePath! })), deps, provider)
  rememberThumbFiles(subject, rendered)
  const toFlow: string[] = []
  for (const { art, proposal, file, lettering: headline, fits } of rendered) {
    const lettering = fits ? headline : '', review = fits ? reviews[proposal]! : withoutHeadline(reviews[proposal]!), fix = fits ? thumbFixOf(review, art.thumb.model) : 'photo', done: Partial<ReleaseArt> = { status: 'ready', filePath: file, lettering, error: undefined, thumb: { ...art.thumb, step: 'done', review, problem: undefined } }
    if (!fix || art.thumb.fixes >= THUMB_MAX_FIXES) { ports.update(art.id, done); continue }
    const fixes = art.thumb.fixes + 1
    logger.info('thumbs.review_rejected', { artId: art.id, proposal, model: art.thumb.model, source: art.thumb.source, fix, failed: review.failed, note: review.note })
    if (fix === 'type') { ports.update(art.id, { thumb: { ...art.thumb, step: 'finish', fixes, problem: review.note, review } }); continue }
    try {
      const all = ports.arts().filter(isThumbArt)
      const [direction] = await directThumbs(subject, guide, deps, {
        only: proposal, used: ports.used(), usedFrames: clipFramesOf(all), usedModels: modelsOf(all), others: all.filter(a => a.group === art.group && a.id !== art.id).map(a => a.concept),
        problem: review.note || review.failed.join(', '), provider,
      })
      const next = fromDirection(direction!, guide, subject, fixes)
      ports.update(art.id, next)
      if (next.thumb.step === 'photo') toFlow.push(art.id)
    } catch (error) {
      // Sem uma direção melhor, a versão reprovada fica visível com o motivo, em vez de sumir.
      logger.warn('thumbs.fix_failed', { artId: art.id, error: message(error) })
      ports.update(art.id, done)
    }
  }
  // A falha do envio já fica marcada na própria thumb; as demais continuam.
  if (toFlow.length) await ports.send(toFlow).catch(error => logger.warn('thumbs.fix_send_failed', { error: message(error) }))
}

/** Acompanha as thumbs em aberto até a revisão. Nunca envia imagem além da correção única de cada proposta. */
export async function finishThumbs(ports: ThumbPorts, deps: NeuralChatRuntimeDeps, wait: (ms: number) => Promise<void> = ms => new Promise(r => setTimeout(r, ms)), provider?: AtlasAiProviderId | null): Promise<void> {
  const deadline = Date.now() + PHOTO_WAIT_MS
  for (;;) {
    const open = ports.arts().filter(isThumbArt).filter(a => a.thumb.step !== 'done' && (a.status === 'queued' || a.status === 'running'))
    const waiting = open.filter(a => a.thumb.step === 'photo'), ready = open.filter(a => a.thumb.step === 'finish')
    if (waiting.length) {
      if (Date.now() > deadline) return
      await wait(POLL_MS)
      continue
    }
    if (!ready.length) return
    // Versões de grupos diferentes podem repetir a estratégia: cada passagem julga uma de cada.
    const batch = ready.filter((a, i) => ready.findIndex(b => b.style === a.style) === i)
    try { await finishRound(ports, deps, batch, provider) }
    catch (error) {
      logger.warn('thumbs.finish_failed', { error: message(error) })
      const openIds = new Set(ports.arts().filter(isThumbArt).filter(a => a.thumb.step === 'finish' && a.status === 'running').map(a => a.id))
      for (const art of batch) if (openIds.has(art.id)) ports.update(art.id, { status: 'failed', error: `${message(error)} A fotografia foi mantida: gere de novo para continuar daqui.` })
      return
    }
  }
}
