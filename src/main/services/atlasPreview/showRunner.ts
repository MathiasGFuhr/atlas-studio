import type { ComfyBuiltInPreset } from '../../../shared/comfyWorkflows'
import { automationRunning } from '../../../shared/atlasPreview/contracts'
import { nextImageSong, SHOW_COMMON_PRESET, SHOW_PRESET, type PreviewShow, type PreviewShowView } from '../../../shared/atlasPreview/show'
import type { PreviewVideoProduction } from '../../../shared/atlasPreview/videoProduction'
import { logger } from '../logging/logger'
import type { NeuralChatRuntimeDeps } from '../neural/NeuralChatService'
import { automaticPausing, automaticWorking, pauseAutomaticPreview, readPreviewPlan, resumeAutomaticPreview } from './AtlasPreviewService'
import { adoptShowPreset, controlPreviewVideos, getPreviewVideos, onShowVideosSettled, preparePreviewVideos } from './AtlasPreviewVideoProductionService'
import { readVideoState, showView } from './PreviewShowService'
import { hasShow, listShows, readShow, showOfPreview, writeShow } from './PreviewShowStore'
import { reviewShowVideos, unreviewedVideos } from './previewVideoReview'
import { pauseComparison, proofScenes, readComparison, resumeComparison, songRefrain, startComparison } from './showProof'
import { showVisualReady, startShowSong } from './showVisual'

const STEP_MS = 2000
const PAY = 'Autorize custos de GPU/Flow e envio das referências antes de iniciar.'
const message = (error: unknown) => (error instanceof Error ? error.message : String(error))
let deps: NeuralChatRuntimeDeps = {}
const active = new Set<string>()
const busy = new Set<string>()
/** Último erro avisado de cada show, para o mesmo não encher o registro. */
const reported = new Map<string, string>()
/** Música que volta assim que a etapa pausada terminar. */
const resuming = new Map<string, string>()
let timer: ReturnType<typeof setInterval> | undefined

/** Lê, muda e grava sem espera no meio: uma resposta demorada nunca grava por cima do que a pessoa mudou. */
function update(id: string, change: (show: PreviewShow) => void): PreviewShow {
  const show = readShow(id)
  change(show)
  return writeShow(show)
}

const working = (show: PreviewShow) => show.images === 'running' || show.videos.status === 'running' || show.proof?.status === 'running'

function forget(id: string): void {
  active.delete(id)
  reported.delete(id)
}

/** Um erro passageiro, como arquivo ocupado, não abandona o show no meio: o próximo passo tenta de novo. */
async function follow(id: string): Promise<void> {
  try { await advanceShow(id) } catch (error) {
    if (hasShow(id) && reported.get(id) !== message(error)) {
      reported.set(id, message(error))
      logger.warn('atlas_preview.show_step_failed', { showId: id, message: message(error) })
    }
  }
  try { if (!hasShow(id) || !working(readShow(id))) forget(id) } catch { /* leitura ocupada: tenta no próximo passo */ }
}

/** Começa a acompanhar o show, até não haver nada gerando. */
export function wakeShow(id: string): void {
  active.add(id)
  if (timer) return
  timer = setInterval(() => {
    for (const show of active) void follow(show)
    if (!active.size && timer) { clearInterval(timer); timer = undefined }
  }, STEP_MS)
  timer.unref?.()
}

export function setShowRunnerDeps(next: NeuralChatRuntimeDeps): void {
  deps = next
  onShowVideosSettled((previewId) => {
    try {
      const show = showOfPreview(previewId)
      if (!show) return
      // Vídeo refeito pela aba da música: o aviso antigo dela muda ou sai. Na fila do show, quem cuida é a fila.
      if (show.notes[previewId] && show.videos.current !== previewId) {
        const note = videosNote(readVideoState(previewId))
        update(show.id, (s) => { if (note) s.notes[previewId] = note; else delete s.notes[previewId] })
      }
      wakeShow(show.id)
    } catch (error) { logger.warn('atlas_preview.show_not_updated', { message: message(error) }) }
  })
}

/** O que dizer de uma música que parou de gerar; nada quando não houve erro. */
function videosNote(state: PreviewVideoProduction | null): string | undefined {
  const failed = state?.scenes.filter((s) => s.status === 'failed').length ?? 0
  return state?.error ?? (failed ? `${failed} ${failed === 1 ? 'vídeo falhou' : 'vídeos falharam'}. Abra a música para tentar de novo.` : undefined)
}

function resumeSong(id: string, song: string): void {
  try {
    resumeAutomaticPreview(song, readPreviewPlan(song).revision, true, true)
    update(id, (s) => { delete s.notes[song] })
  } catch (error) { update(id, (s) => { s.notes[song] = message(error) }) }
}

async function stepImages(id: string): Promise<void> {
  const show = readShow(id)
  if (show.images !== 'running') return
  const stopped = resuming.get(id)
  if (stopped) {
    if (automaticWorking(stopped)) return
    resuming.delete(id)
    // A etapa pode ter terminado a música em vez de pausar.
    if (['paused', 'failed'].includes(readPreviewPlan(stopped).automation?.status ?? '')) resumeSong(id, stopped)
    return
  }
  const { songs } = showView(show)
  const next = nextImageSong(showVisualReady(readPreviewPlan(show.leadId)), songs, show.leadId)
  if (!next) {
    if (songs.every((s) => !['waiting', 'needs-voices', 'creating'].includes(s.state))) update(id, (s) => { s.images = 'idle' })
    return
  }
  // A IA escreve a ideia por alguns minutos; uma música com problema não segura as outras.
  try { await startShowSong(id, next, deps) } catch (error) { update(id, (s) => { s.notes[next] = message(error) }) }
}

export function pauseShowImages(id: string): PreviewShowView {
  resuming.delete(id)
  const show = update(id, (s) => { s.images = 'paused' })
  for (const song of show.songs) {
    const p = readPreviewPlan(song)
    if (automationRunning(p.automation)) pauseAutomaticPreview(song, p.revision)
  }
  return showView(show)
}

export function resumeShowImages(id: string, paid: boolean, consent: boolean): PreviewShowView {
  if (!paid || !consent) throw new Error('Confirme a retomada da geração e uso das referências.')
  const before = readShow(id)
  if (!before.directedOrder) throw new Error('Aprove primeiro a ideia do show.')
  const { songs } = showView(before)
  update(id, (s) => {
    s.images = 'running'
    // Quem já tinha começado continua de onde parou; quem falhou antes disso volta para a fila.
    for (const song of s.songs) if (!readPreviewPlan(song).automation) delete s.notes[song]
  })
  const stopped = songs.find((s) => automaticPausing(s.previewId))
    ?? (songs.some((s) => s.state === 'creating') ? undefined : songs.find((s) => ['paused', 'problem'].includes(s.state) && !['review', undefined].includes(readPreviewPlan(s.previewId).automation?.status)))
  // Logo depois da pausa, a etapa anterior ainda está terminando: a fila espera por ela.
  if (stopped) { if (automaticWorking(stopped.previewId)) resuming.set(id, stopped.previewId); else resumeSong(id, stopped.previewId) }
  wakeShow(id)
  return showView(readShow(id))
}

/** Volta a música em andamento para o começo da fila: é ela que continua primeiro. */
function requeueCurrent(show: PreviewShow): void {
  const { current } = show.videos
  if (current) show.videos.queue.unshift({ previewId: current, revision: readPreviewPlan(current).revision })
  delete show.videos.current
}

export async function startShowVideos(id: string, confirmed: boolean, videoModel?: string): Promise<PreviewShowView> {
  if (!confirmed) throw new Error(PAY)
  const show = readShow(id)
  if (show.proof?.status !== 'approved') throw new Error('Veja a prova antes de gerar o show.')
  if (show.videos.status === 'running') return showView(show)
  const queue: PreviewShow['videos']['queue'] = []
  for (const song of show.songs) {
    const p = readPreviewPlan(song)
    if (p.approvedRevision !== p.revision || automationRunning(p.automation)) continue
    const video = await getPreviewVideos(song)
    if (video?.revision !== p.revision || video.status !== 'complete') queue.push({ previewId: song, revision: p.revision })
  }
  if (!queue.length) throw new Error('Nenhuma música aprovada para gerar.')
  const chosenFlowModel = videoModel?.trim() || undefined
  const next = update(id, (s) => {
    if (chosenFlowModel) s.videoModel = chosenFlowModel
    s.videos = { status: 'running', queue }
    for (const { previewId } of queue) delete s.notes[previewId]
  })
  wakeShow(id)
  return showView(next)
}

export async function pauseShowVideos(id: string): Promise<PreviewShowView> {
  const { videos: { current }, proof } = readShow(id)
  if (proof?.status === 'running') {
    update(id, (s) => { Object.assign(s.proof!, { status: 'failed', error: 'A prova foi pausada.' }) })
    if (proof.compareBatch) pauseComparison(proof.compareBatch)
    if ((await getPreviewVideos(proof.previewId))?.status === 'running') await controlPreviewVideos(proof.previewId, proof.revision, 'pause', false)
    return showView(readShow(id))
  }
  update(id, (s) => { requeueCurrent(s); s.videos.status = 'paused' })
  if (current) await controlPreviewVideos(current, readPreviewPlan(current).revision, 'pause', false)
  return showView(readShow(id))
}

async function stepVideos(id: string): Promise<void> {
  const { videos } = readShow(id)
  if (videos.status !== 'running') return
  if (videos.current) {
    const song = videos.current, state = await getPreviewVideos(song)
    if (state?.status === 'running') return
    update(id, (s) => {
      if (s.videos.current !== song) return
      // Parou sem erro: foi a pessoa, e o pedido vale para o show inteiro.
      if (state?.status === 'paused' && !state.error) { requeueCurrent(s); s.videos.status = 'paused'; return }
      if (state?.status !== 'complete') s.notes[song] = videosNote(state) ?? 'Os vídeos desta música não terminaram.'
      delete s.videos.current
    })
    return
  }
  const next = videos.queue[0]
  if (!next) { update(id, (s) => { s.videos = { status: 'idle', queue: [] } }); return }
  // Um vídeo sendo refeito em outra música ocupa a placa: a fila espera, sem perder ninguém.
  for (const song of readShow(id).songs) if (song !== next.previewId && (await getPreviewVideos(song))?.status === 'running') return
  if (readShow(id).videos.queue[0]?.previewId !== next.previewId || readShow(id).videos.status !== 'running') return
  const p = readPreviewPlan(next.previewId)
  const changed = p.revision !== next.revision || p.approvedRevision !== next.revision
  update(id, (s) => {
    s.videos.queue.shift()
    if (changed) s.notes[next.previewId] = 'Mudou depois da confirmação. Aprove e gere de novo.'
    // Gravado antes do envio: se o Atlas fechar agora, a música é lembrada.
    else s.videos.current = next.previewId
  })
  if (changed) return
  try {
    const plan = await preparePreviewVideos(next.previewId, next.revision)
    if (plan.status === 'complete') return
    // Pausa pedida enquanto o plano era preparado.
    if (readShow(id).videos.current !== next.previewId) return
    await controlPreviewVideos(next.previewId, next.revision, 'start', true, undefined, plan.scenes.filter((s) => s.status !== 'ready' && s.status !== 'skipped').map((s) => s.sceneId))
  } catch (error) {
    update(id, (s) => { s.notes[next.previewId] = message(error); if (s.videos.current === next.previewId) delete s.videos.current })
  }
}

export async function startShowProof(id: string, confirmed: boolean, preset?: ComfyBuiltInPreset, videoModel?: string): Promise<PreviewShowView> {
  if (!confirmed) throw new Error(PAY)
  const show = readShow(id)
  if (show.proof?.status === 'running') return showView(show)
  if (show.proof?.status === 'approved') throw new Error('A prova já foi aprovada.')
  const song = [show.leadId, ...show.songs].map(readPreviewPlan).find((p) => p.approvedRevision === p.revision && !automationRunning(p.automation))
  if (!song) throw new Error('Aprove as cenas de uma música para gerar a prova.')
  const old = show.proof, same = old?.previewId === song.id && old.revision === song.revision
  const change = preset && preset !== show.preset ? preset : undefined, before = change ? readVideoState(song.id) : null
  const chosenFlowModel = videoModel?.trim() || undefined
  // Um lote que parou na outra qualidade, como sem placa livre, nunca seria aproveitado.
  if (before?.batch) await controlPreviewVideos(song.id, before.revision, 'cancel', false)
  if (change || chosenFlowModel) update(id, (s) => { if (change) s.preset = change; if (chosenFlowModel) s.videoModel = chosenFlowModel })
  const plan = await preparePreviewVideos(song.id, song.revision).catch((error: unknown) => {
    if (change) update(id, (s) => { s.preset = show.preset })
    throw error
  })
  // De volta ao Full HD, o cantor já feito no modo comum é a comparação.
  const common = change === SHOW_PRESET && same ? before?.scenes.find((s) => s.sceneId === old.compareSceneId && s.engine === 'comfy' && s.status === 'ready')?.video : undefined
  const compareVideo = common ?? (same ? old.compareVideo : undefined)
  const sceneIds = same ? old.sceneIds : proofScenes(plan.scenes, songRefrain(song))
  const singer = plan.scenes.find((s) => sceneIds.includes(s.sceneId) && s.track === 'singer')?.sceneId
  update(id, (s) => {
    s.proof = {
      previewId: song.id, revision: song.revision, sceneIds, status: 'running', ...(singer ? { compareSceneId: singer } : {}),
      ...(compareVideo ? { compareVideo } : {}), ...(same && old.compareBatch ? { compareBatch: old.compareBatch } : {}),
    }
  })
  if (same && old.compareBatch && !compareVideo && (change ?? show.preset) !== SHOW_COMMON_PRESET) resumeComparison(old.compareBatch)
  try { await controlPreviewVideos(song.id, song.revision, 'start', true, undefined, sceneIds) }
  catch (error) { update(id, (s) => { Object.assign(s.proof!, { status: 'failed', error: message(error) }) }); throw error }
  wakeShow(id)
  return showView(readShow(id))
}

async function stepProof(id: string): Promise<void> {
  const show = readShow(id), { proof } = show
  if (proof?.status !== 'running') return
  const state = await getPreviewVideos(proof.previewId)
  if (state?.status === 'running') return
  const scenes = state?.scenes.filter((s) => proof.sceneIds.includes(s.sceneId)) ?? []
  const patch = (change: Partial<NonNullable<PreviewShow['proof']>>) => update(id, (s) => { if (s.proof?.status === 'running') Object.assign(s.proof, change) })
  if (!scenes.length || scenes.some((s) => s.status !== 'ready')) {
    patch({ status: 'failed', error: scenes.find((s) => s.error)?.error ?? state?.error ?? 'A prova parou antes de terminar.' })
    return
  }
  const singer = scenes.find((s) => s.sceneId === proof.compareSceneId)
  if (show.preset === SHOW_COMMON_PRESET || !singer || proof.compareVideo || proof.compareError) { patch({ status: 'review' }); return }
  try {
    if (!proof.compareBatch) {
      const batch = await startComparison(readPreviewPlan(proof.previewId), singer)
      // Pausada durante o envio, a prova guarda o lote do mesmo jeito: continuar não envia outro.
      const { proof: now } = update(id, (s) => { if (s.proof?.previewId === proof.previewId && s.proof.revision === proof.revision) s.proof.compareBatch = batch })
      if (now?.status !== 'running' || now.compareBatch !== batch) pauseComparison(batch)
      return
    }
    const video = await readComparison(proof.previewId, proof.compareBatch)
    if (video) patch({ compareVideo: video })
  } catch (error) { patch({ compareError: message(error) }) }
}

/** A receita escolhida vale para o show inteiro; os vídeos da prova são aproveitados. */
export async function approveShowProof(id: string, preset: ComfyBuiltInPreset): Promise<PreviewShowView> {
  const show = readShow(id), { proof } = show
  if (proof?.status !== 'review') throw new Error('A prova ainda não terminou.')
  if (preset !== show.preset) {
    if (preset === SHOW_COMMON_PRESET && proof.compareSceneId && !proof.compareVideo) throw new Error('A comparação no modo comum não ficou pronta.')
    update(id, (s) => { s.preset = preset })
    const p = readPreviewPlan(proof.previewId)
    try {
      // Música mudada depois da prova: os vídeos dela já não valem, e o plano novo nasce na receita escolhida.
      if (p.revision === proof.revision && p.approvedRevision === p.revision) await adoptShowPreset(p.id, proof.compareVideo && proof.compareSceneId ? { sceneId: proof.compareSceneId, video: proof.compareVideo } : undefined)
    } catch (error) { update(id, (s) => { s.preset = show.preset }); throw error }
  }
  return showView(update(id, (s) => { s.proof!.status = 'approved' }))
}

/** Confere os vídeos novos de cada música que parou de gerar. Só aponta; nada é refeito aqui. */
async function stepReview(id: string): Promise<void> {
  // Uma conferência leva minutos: o que ficar pronto nesse tempo entra na mesma passada.
  for (;;) {
    let found: { song: string; scenes: string[] } | null = null
    for (const song of readShow(id).songs) {
      const scenes = unreviewedVideos(song)
      if (scenes.length && (await getPreviewVideos(song))?.status !== 'running') { found = { song, scenes }; break }
    }
    if (!found) return
    await reviewShowVideos(found.song, found.scenes, deps)
  }
}

async function guarded(key: string, step: () => Promise<void>): Promise<void> {
  if (busy.has(key)) return
  busy.add(key)
  try { await step() } finally { busy.delete(key) }
}

/** Um passo do show. As partes andam separadas: a IA escrevendo uma ideia não trava os vídeos nem a pausa. */
export async function advanceShow(id: string): Promise<void> {
  await Promise.all([
    guarded(`${id}:images`, () => stepImages(id)),
    guarded(`${id}:proof`, () => stepProof(id)),
    guarded(`${id}:videos`, () => stepVideos(id)),
    guarded(`${id}:review`, () => stepReview(id)),
  ])
}

/** Na abertura do app nada recomeça sozinho, e o que o provedor ainda tinha na fila também para. */
export async function restoreShows(): Promise<void> {
  const cut: { songs: string[]; compare?: string }[] = []
  for (const show of listShows()) {
    try {
      cut.push({ songs: show.songs.filter((song) => readVideoState(song)?.status === 'running'), ...(show.proof?.status === 'running' && show.proof.compareBatch ? { compare: show.proof.compareBatch } : {}) })
      if (working(show)) update(show.id, (s) => {
        if (s.images === 'running') s.images = 'paused'
        if (s.videos.status === 'running') { requeueCurrent(s); s.videos.status = 'paused' }
        if (s.proof?.status === 'running') Object.assign(s.proof, { status: 'failed', error: 'O Atlas fechou durante a prova. Continue para terminar.' })
      })
    } catch { /* um show com arquivo faltando não impede os outros */ }
  }
  for (const { songs, compare } of cut) {
    if (compare) try { pauseComparison(compare) } catch { /* o lote pode ter sido apagado */ }
    for (const song of songs) await getPreviewVideos(song).catch(() => null)
  }
}
