import { ManagedRunpodGoneError } from './runpod/runpodLifecycleSafety'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import type {
  ComfyApiWorkflow,
  ComfyBatch,
  ComfyBatchView,
  ComfyBuiltInPreset,
  ComfyJob,
  ComfyScenePlan,
  ComfyWorkflowMapping,
} from '../../../shared/comfy'
import {
  COMFY_ACTIVE_STATUSES,
  COMFY_TERMINAL_STATUSES,
  buildComfySceneWorkflow,
  comfyOutputPrefix,
  comfyUploadName,
  countComfyJobs,
  estimateComfyTiming,
  getBuiltInComfyWorkflow,
  jobsToSubmit,
  pickComfyVideoOutput,
  randomComfySeed,
} from '../../../shared/comfy'
import { isLtx25Workflow } from '../../../shared/ltx25Provisioning'
import { readSavedLipsyncVideos, uniqueLipsyncVideoPath } from './outputDir'
import { ComfyUnreachableError, comfyExecutionError, type ComfyApi, type ComfyQueueState } from './ComfyClient'
import type { ComfyStore, StoredComfyJob, ComfyBatchSetup, ComfyJobPatch } from './comfyStore'

const TICK_MS = 3_000
const MAX_BACKOFF_TICK_MS = 30_000
const MAX_LOST_PROMPT_RETRIES = 3
const MAX_DOWNLOAD_RETRIES = 3
/** GPU automática sem ComfyUI respondendo: libera em vez de seguir cobrando até o prazo máximo. */
export const MANAGED_UNREACHABLE_LIMIT_MS = 12 * 60_000
/** Vídeo pronto que não baixa: tempo para o usuário agir antes de a GPU automática ser liberada. */
export const MANAGED_UNDOWNLOADED_LIMIT_MS = 20 * 60_000
const RECOVER_CANCELED_PROMPT = 'Verificando o resultado anterior…'

export type ComfyQueueDeps = {
  store: ComfyStore
  createClient: (baseUrl: string, batchId?: string) => ComfyApi
  log?: (event: string, data?: Record<string, unknown>) => void
  /** Corta o vídeo baixado no tempo do áudio da cena. Falha aqui não perde o arquivo. */
  trimOutput?: (videoPath: string, audioPath: string) => Promise<unknown>
  /** Opcional: recorta saídas 1920×1088 para 1920×1080 (HQ-B). Falha aqui não perde o arquivo. */
  cropOutputTo1080p?: (videoPath: string) => Promise<unknown>
  /** Destino ao vivo: a pasta lipsync vinculada ao projeto, nunca um caminho antigo. */
  resolveOutputDir?: (batch: ComfyBatch) => string
  /** Depois do MP4 salvo (e trim opcional): Editor / sync / outros consumidores. */
  onVideoDownloaded?: (info: {
    batch: ComfyBatch
    job: StoredComfyJob
    outputPath: string
  }) => void | Promise<void>
  /** Garante automaticamente os modelos LTX 2.5 no Pod antes de enviar a 1ª cena. */
  ensureLtx25Models?: (input: {
    baseUrl: string
    client: ComfyApi
    onProgress: (message: string) => void
  }) => Promise<void>
  /** Auto-reconecta ao Pod ComfyUI RUNNING no RunPod quando o endereço salvo ficar obsoleto/offline. */
  recoverConnection?: () => Promise<string | null>
  /** Chamado quando um lote termina todos os jobs e downloads (usado ex.: auto-desligar Pod manual no RunPod). */
  onBatchFinished?: (info: {
    batch: ComfyBatch
    baseUrl: string
    managedRunpod: boolean
    okCount: number
    errorCount: number
    /** Vídeos prontos no servidor que ainda não chegaram ao computador. */
    undownloadedCount: number
  }) => void | Promise<void>
  /** Senha do ComfyUI conectado agora, ao retomar um lote cuja GPU já foi apagada. */
  currentComfyAuth?: () => string
  now?: () => number
  managedRunpod?: {
    validateStart(): void
    prepare(batchId: string, setup: ComfyBatchSetup, signal: AbortSignal, progress: (message: string) => void): Promise<{ baseUrl: string; auth: string }>
    release(batchId: string): Promise<boolean>
    recoverOrphans(activeIds: ReadonlySet<string>): Promise<void>
    maintain(batchId: string): Promise<void>
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** Placa manual que responde sem ComfyUI por este tempo foi desligada, não está só reiniciando. */
const MANUAL_GONE_LIMIT_MS = 3 * 60_000
const RECOVER_RETRY_MS = 60_000
const ON_SERVER: ComfyJob['status'][] = ['uploading', 'queued', 'downloading']

/** Lotes sem projeto (Atlas Preview) são separados pela pasta de saída: um clipe não bloqueia o outro. */
const batchOwner = (batch: { projectId: string | null; outputDir: string }) => batch.projectId ?? `pasta:${path.resolve(batch.outputDir)}`

/**
 * Janela deslizante sobre a fila do ComfyUI: mantém até `queueSize` cenas enviadas, baixa cada
 * vídeo assim que termina e envia a próxima. O estado vive no SQLite, então sobrevive a reinícios
 * do Atlas e do pod.
 */
export class ComfyQueueService {
  private readonly store: ComfyStore
  private readonly createClient: (baseUrl: string, batchId?: string) => ComfyApi
  private readonly log: NonNullable<ComfyQueueDeps['log']>
  private readonly trimOutput: NonNullable<ComfyQueueDeps['trimOutput']>
  private readonly cropOutputTo1080p: NonNullable<ComfyQueueDeps['cropOutputTo1080p']>
  private readonly resolveOutputDir: (batch: ComfyBatch) => string
  private readonly onVideoDownloaded: NonNullable<ComfyQueueDeps['onVideoDownloaded']>
  private readonly ensureLtx25Models?: ComfyQueueDeps['ensureLtx25Models']
  private readonly recoverConnection?: ComfyQueueDeps['recoverConnection']
  private readonly onBatchFinished?: ComfyQueueDeps['onBatchFinished']
  private readonly managedRunpod?: ComfyQueueDeps['managedRunpod']
  private readonly currentComfyAuth: () => string
  private readonly now: () => number
  private readonly unreachableSince = new Map<string, number>()
  private readonly undownloadedSince = new Map<string, number>()
  private readonly downloadFailures = new Map<string, number>()
  private readonly preparations = new Map<string, AbortController>()
  private readonly finishing = new Set<string>()
  private readonly verifiedLtx25Pods = new Set<string>()
  private readonly clientId = randomUUID()
  private readonly downloads = new Map<string, Promise<void>>()
  private readonly pendingDownloadPaths = new Set<string>()
  private readonly downloadingProjects = new Map<string, string>()
  private readonly goneSince = new Map<string, { since: number; triedAt: number }>()
  private timer: ReturnType<typeof setTimeout> | null = null
  private ticking: Promise<void> | null = null
  private unreachableStreak = 0
  private stopped = false

  constructor(deps: ComfyQueueDeps) {
    this.store = deps.store
    this.createClient = deps.createClient
    this.log = deps.log ?? (() => {})
    this.trimOutput = deps.trimOutput ?? (async () => undefined)
    this.cropOutputTo1080p = deps.cropOutputTo1080p ?? (async () => undefined)
    this.resolveOutputDir = deps.resolveOutputDir ?? ((batch) => batch.outputDir)
    this.onVideoDownloaded = deps.onVideoDownloaded ?? (async () => undefined)
    this.ensureLtx25Models = deps.ensureLtx25Models
    this.recoverConnection = deps.recoverConnection
    this.onBatchFinished = deps.onBatchFinished
    this.managedRunpod = deps.managedRunpod
    this.currentComfyAuth = deps.currentComfyAuth ?? (() => '')
    this.now = deps.now ?? Date.now
  }

  /** Ao abrir o Atlas: envios interrompidos no meio voltam para a fila e o lote continua. */
  resumeOnBoot() {
    const activeIds = new Set<string>()
    for (const batch of this.store.activeBatches()) {
      const setup = this.store.getBatchSetup?.(batch.id)
      if (setup?.managedRunpod) {
        if (setup.baseUrl) activeIds.add(batch.id)
        this.store.updateBatch(batch.id, { status: 'paused', lastError: 'Sessão automática anterior preservada. Clique em Retomar; nenhuma GPU nova é contratada ao abrir o Atlas.' })
      }
      for (const job of this.store.listJobs(batch.id)) {
        if (job.status === 'uploading') this.store.updateJob(job.id, { status: 'pending' })
      }
      try {
        this.reconcileSavedVideos(batch)
      } catch (error) {
        this.store.updateBatch(batch.id, { status: 'paused', lastError: errorMessage(error) })
      }
    }
    void this.managedRunpod?.recoverOrphans(activeIds).catch(error => this.log('comfy.runpod.recover_failed', { message: errorMessage(error) }))
    if (this.store.activeBatches().length > 0) this.ensureTimer()
  }

  stop() {
    this.stopped = true
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
  }

  startBatch(input: { projectId: string | null; outputDir: string; scenes: ComfyScenePlan[]; reuseExistingOutputs?: boolean; queueSizeLimit?: number; /** Receita só deste lote, sem mudar a configuração; sai em 1080p. */ preset?: ComfyBuiltInPreset }): ComfyBatchView {
    if (input.scenes.length === 0) throw new Error('Nenhuma cena pronta para enviar.')
    const active = this.store.activeBatches()
    if (active.some((batch) => batchOwner(batch) === batchOwner(input))) {
      throw new Error('Este projeto já está gerando. Minimize o painel e abra outro projeto para o próximo vídeo.')
    }
    if ([...this.downloadingProjects.values()].includes(batchOwner(input))) {
      throw new Error('Aguarde o download da sessão anterior deste projeto terminar antes de iniciar outro lote.')
    }
    const reuseExistingOutputs = input.reuseExistingOutputs !== false
    // A conferência vem antes de qualquer configuração/contratação de GPU.
    const saved = reuseExistingOutputs ? readSavedLipsyncVideos(input.outputDir) : new Map<number, string>()
    const allSaved = input.scenes.every(scene => saved.has(scene.sceneNumber))
    let setup: ComfyBatchSetup | undefined
    if (!allSaved) {
      const recipe = input.preset ? getBuiltInComfyWorkflow(input.preset) : null
      const stored = this.store.getConfig()
      const config = recipe ? { ...stored, workflowPreset: recipe.preset, workflowMapping: recipe.mapping, cropTo1080p: true } : stored
      if (config.lipsyncRunpodAutomatic) {
        if (!this.managedRunpod || !this.store.updateBatchSetup || !this.store.getBatchSetup) throw new Error('GPU automática indisponível.')
        this.managedRunpod.validateStart()
        const workflow = recipe?.workflow ?? this.store.getWorkflow()
        if (!workflow || !config.workflowMapping || config.workflowPreset === 'custom') throw new Error('Selecione um workflow LTX oficial para GPU automática.')
        setup = { workflow, mapping: config.workflowMapping, baseUrl: '', queueSize: config.queueSize, trimToAudio: config.trimToAudio, cropTo1080p: Boolean(config.cropTo1080p), managedRunpod: { preset: config.workflowPreset } }
      } else if (recipe) {
        if (!config.baseUrl) throw new Error('Informe a URL do ComfyUI em Configurações.')
        setup = { workflow: recipe.workflow, mapping: recipe.mapping, baseUrl: config.baseUrl, queueSize: config.queueSize, trimToAudio: config.trimToAudio, cropTo1080p: true }
      } else setup = this.requireSetup()
      setup = { ...setup, reuseExistingOutputs, ...(input.queueSizeLimit ? { queueSize: Math.min(setup.queueSize, Math.max(1, Math.floor(input.queueSizeLimit))) } : {}) }
    }

    const now = new Date().toISOString()
    const batch: ComfyBatch = {
      id: randomUUID(),
      projectId: input.projectId,
      outputDir: input.outputDir,
      status: allSaved ? 'done' : 'running',
      lastError: setup?.managedRunpod ? 'Buscando GPU automática para este projeto…' : null,
      createdAt: now,
      updatedAt: now,
    }
    const jobs: ComfyJob[] = input.scenes.map((scene) => ({
      id: randomUUID(),
      batchId: batch.id,
      refId: scene.refId,
      sceneNumber: scene.sceneNumber,
      imagePath: scene.imagePath,
      audioPath: scene.audioPath,
      prompt: scene.prompt,
      duration: scene.duration,
      seed: randomComfySeed(),
      status: saved.has(scene.sceneNumber) ? 'done' : 'pending',
      promptId: null,
      outputPath: saved.get(scene.sceneNumber) ?? null,
      error: null,
      attempts: 0,
      createdAt: now,
      updatedAt: now,
    }))
    this.store.createBatch(batch, jobs, setup)
    this.log('comfy.batch.start', { batchId: batch.id, scenes: jobs.length, reused: jobs.filter(job => job.status === 'done').length })
    if (!allSaved) {
      this.unreachableStreak = 0
      this.ensureTimer()
      void this.tick()
    }
    return this.view(batch.id)!
  }

  view(batchId: string): ComfyBatchView | null {
    const batch = this.store.getBatch(batchId)
    if (!batch) return null
    const jobs: ComfyJob[] = this.store.listJobs(batchId)
    return {
      batch,
      jobs,
      managedRunpod: Boolean(this.store.getBatchSetup?.(batch.id)?.managedRunpod),
      counts: countComfyJobs(jobs),
      projectName: null,
      timing: estimateComfyTiming(batch, jobs),
    }
  }

  latestView(): ComfyBatchView | null {
    const batch = this.store.latestBatch()
    return batch ? this.view(batch.id) : null
  }

  listViews(): ComfyBatchView[] {
    const active = this.store.activeBatches()
    const latest = this.store.latestBatch()
    const views = active.map((batch) => this.view(batch.id)).filter((view): view is ComfyBatchView => Boolean(view))
    if (latest && !views.some((view) => view.batch.id === latest.id)) {
      const extra = this.view(latest.id)
      if (extra) views.push(extra)
    }
    return views
  }

  pause(batchId: string): ComfyBatchView | null {
    const batch = this.store.getBatch(batchId)
    if (batch?.status === 'running') {
      this.store.updateBatch(batchId, { status: 'paused' })
      this.preparations.get(batchId)?.abort()
    }
    return this.view(batchId)
  }

  resume(batchId: string): ComfyBatchView | null {
    const batch = this.store.getBatch(batchId)
    if (batch?.status === 'paused') {
      this.store.updateBatch(batchId, { status: 'running', lastError: null })
      this.unreachableStreak = 0
      this.ensureTimer()
      void this.tick()
    }
    return this.view(batchId)
  }

  /** Pergunta ao endereço se o ComfyUI atende. `gone`: respondeu que não há ComfyUI ali, então não é falta de internet. */
  private async probe(client: ComfyApi): Promise<{ ok: boolean; gone: boolean; message: string }> {
    try {
      await client.queue()
      return { ok: true, gone: false, message: '' }
    } catch (error) {
      return { ok: false, gone: error instanceof ComfyUnreachableError && error.status !== undefined, message: errorMessage(error) }
    }
  }

  /** Antes de um lote novo: se a placa informada não atende, procura outra do usuário já ligada. Nunca contrata GPU. */
  async refreshServer(): Promise<void> {
    const config = this.store.getConfig()
    if (config.lipsyncRunpodAutomatic || !this.recoverConnection) return
    if (config.baseUrl && (await this.probe(this.createClient(config.baseUrl))).ok) return
    await this.recoverConnection().catch(() => null)
  }

  /**
   * Passa um lote pausado para a GPU escolhida agora; as cenas prontas ficam e só as que faltam voltam à fila.
   * Recusa enquanto a GPU antiga ainda tiver cena deste lote, para não pagar a mesma cena duas vezes.
   * `onlyIfGone`: retomada comum, que só troca de endereço quando a GPU do lote não existe mais.
   */
  async useCurrentServer(batchId: string, options: { onlyIfGone?: boolean } = {}): Promise<void> {
    const { onlyIfGone = false } = options
    const eligible = () => this.store.getBatch(batchId)?.status === 'paused'
    const setup = this.store.getBatchSetup?.(batchId)
    if (!setup || !this.store.updateBatchSetup || !eligible()) return
    const automatic = Boolean(this.store.getConfig().lipsyncRunpodAutomatic)
    if (onlyIfGone && (automatic || setup.managedRunpod)) return
    if (automatic && setup.managedRunpod) return
    if (setup.managedRunpod && (setup.baseUrl || this.preparations.has(batchId))) {
      throw new Error('A GPU automática deste lote ainda está ligada. Aguarde as cenas em andamento terminarem para trocar de placa.')
    }

    const old = setup.baseUrl && !setup.podReleased
      ? await this.probe(this.createClient(setup.baseUrl, batchId))
      : { ok: false, gone: true, message: '' }
    if (old.ok && onlyIfGone) return
    let gone = old.gone
    if (!automatic) {
      const chosen = this.store.getConfig().baseUrl
      if (old.ok && (!chosen || chosen === setup.baseUrl)) return
      const answers = Boolean(chosen) && chosen !== setup.baseUrl && (await this.probe(this.createClient(chosen))).ok
      // A placa nova atendeu: há internet, então a antiga caiu mesmo.
      if (answers) gone ||= !old.ok
      else if (gone) await this.recoverConnection?.().catch(() => null)
      const target = this.store.getConfig().baseUrl
      // Sem outra placa: o lote continua esperando a mesma voltar.
      if (!target || target === setup.baseUrl) return
    }
    if (!old.ok && !gone) {
      if (onlyIfGone) return
      throw new Error(`Não foi possível confirmar que a placa antiga foi desligada. (${old.message})`)
    }
    await this.ticking
    // Outra ação pode ter mexido no lote durante as conferências.
    if (!eligible()) return
    const jobs = this.store.listJobs(batchId)
    if (jobs.some((job) => this.downloads.has(job.id))) {
      if (onlyIfGone) return
      throw new Error('Um vídeo pronto ainda está sendo baixado da placa antiga. Aguarde alguns instantes e tente de novo.')
    }
    if (old.ok && jobs.some((job) => ON_SERVER.includes(job.status))) {
      throw new Error('A placa antiga ainda está gerando cenas deste lote. Aguarde terminarem ou desligue-a na RunPod antes de trocar.')
    }

    let managedRunpod: ComfyBatchSetup['managedRunpod']
    if (automatic) {
      const config = this.store.getConfig()
      if (!this.managedRunpod) throw new Error('GPU automática indisponível.')
      this.managedRunpod.validateStart()
      if (config.workflowPreset === 'custom' || JSON.stringify(this.store.getWorkflow()) !== JSON.stringify(setup.workflow)) {
        throw new Error('O modelo escolhido não é mais o deste lote. Volte ao modelo anterior ou encerre a geração antes de usar a GPU automática.')
      }
      managedRunpod = { preset: config.workflowPreset }
    }
    this.moveBatch(batchId, setup, managedRunpod)
  }

  /** Aponta o lote para outra placa e devolve à fila o que estava na antiga e não virou vídeo. */
  private moveBatch(batchId: string, setup: ComfyBatchSetup, managedRunpod?: ComfyBatchSetup['managedRunpod']) {
    this.store.updateBatchSetup!(
      batchId,
      { ...setup, baseUrl: managedRunpod ? '' : this.store.getConfig().baseUrl, managedRunpod, podReleased: undefined },
      managedRunpod ? '' : this.currentComfyAuth(),
    )
    for (const job of this.store.listJobs(batchId)) {
      if (!ON_SERVER.includes(job.status)) continue
      this.downloadFailures.delete(job.id)
      this.store.updateJob(job.id, { status: 'pending', promptId: null, output: null, error: null })
    }
    this.goneSince.delete(batchId)
    this.unreachableStreak = 0
    this.store.updateBatch(batchId, { lastError: null })
    this.log('comfy.batch.server_changed', { batchId, automatic: Boolean(managedRunpod) })
  }

  /**
   * Placa manual que caiu com o lote gerando: passados alguns minutos, continua em outra do usuário já ligada.
   * Falta de internet não conta, porque a placa pode seguir gerando. Nunca contrata GPU.
   */
  private async followToNewServer(batchId: string, setup: ComfyBatchSetup, client: ComfyApi): Promise<void> {
    if (setup.managedRunpod || !this.recoverConnection || !this.store.updateBatchSetup || !this.store.getBatchSetup?.(batchId)) return
    if (!(await this.probe(client)).gone) { this.goneSince.delete(batchId); return }
    const now = this.now(), state = this.goneSince.get(batchId) ?? { since: now, triedAt: now }
    this.goneSince.set(batchId, state)
    if (now - state.since < MANUAL_GONE_LIMIT_MS || (state.triedAt > state.since && now - state.triedAt < RECOVER_RETRY_MS)) return
    state.triedAt = now
    const url = await this.recoverConnection().catch(() => null)
    if (!url || url === setup.baseUrl || this.store.getBatch(batchId)?.status !== 'running') return
    if (this.store.listJobs(batchId).some((job) => this.downloads.has(job.id))) return
    this.moveBatch(batchId, setup)
  }

  /** Recupera downloads antigos ou finalizados antes do checkpoint SQLite.
   * Não altera uploads, prompts remotos ativos ou downloads em andamento.
   */
  private reconcileSavedVideos(batch: ComfyBatch) {
    if (this.store.getBatchSetup?.(batch.id)?.reuseExistingOutputs === false) return
    const jobs = this.store.listJobs(batch.id).filter(job =>
      ['pending', 'error', 'canceled', 'downloading'].includes(job.status) &&
      !this.downloads.has(job.id))
    if (!jobs.length) return
    const outputDir = this.resolveOutputDir(batch)
    const saved = readSavedLipsyncVideos(outputDir)
    if (path.resolve(outputDir) !== path.resolve(batch.outputDir)) {
      this.store.updateBatch(batch.id, { outputDir })
    }
    for (const job of jobs) {
      const outputPath = saved.get(job.sceneNumber)
      if (!outputPath) continue
      this.store.updateJob(job.id, { status: 'done', outputPath, error: null, output: null })
      this.log('comfy.job.reused_local', { batchId: batch.id, scene: job.sceneNumber, outputPath })
    }
  }

  /**
   * Coloca uma cena já concluída ou com erro no FINAL da fila de um lote que AINDA está rodando.
   * Nunca contrata GPU, nunca retoma lote pausado e recusa se o lote já estiver encerrando/finalizado.
   */
  requeueJobToEnd(batchId: string, scene: ComfyScenePlan): ComfyBatchView {
    const batch = this.store.getBatch(batchId)
    if (!batch || batch.status !== 'running' || this.finishing.has(batchId)) {
      throw new Error('O ComfyUI não está mais rodando este lote. Só é possível reenviar para o final da fila enquanto ele gera.')
    }
    const setup = this.store.getBatchSetup?.(batchId)
    if (setup?.podReleased) {
      throw new Error('A GPU deste lote já foi desligada. Só é possível reenviar enquanto o ComfyUI estiver rodando.')
    }
    const jobs = this.store.listJobs(batchId)
    const maxCreatedMs = jobs.reduce((max, job) => {
      const ts = Date.parse(job.createdAt)
      return Number.isFinite(ts) && ts > max ? ts : max
    }, 0)
    const queuedAt = new Date(Math.max(this.now(), maxCreatedMs + 1)).toISOString()
    const seed = randomComfySeed()
    const existing = jobs.find((job) => job.refId === scene.refId)
    if (existing) {
      if (this.downloads.has(existing.id) || !COMFY_TERMINAL_STATUSES.includes(existing.status)) {
        throw new Error('Esta cena já está na fila do ComfyUI.')
      }
      this.downloadFailures.delete(existing.id)
      this.store.updateJob(existing.id, {
        imagePath: scene.imagePath,
        audioPath: scene.audioPath,
        prompt: scene.prompt,
        duration: scene.duration,
        seed,
        status: 'pending',
        promptId: null,
        output: null,
        outputPath: null,
        error: null,
        attempts: 0,
        createdAt: queuedAt,
      })
    } else {
      if (!this.store.addJob) {
        throw new Error('Esta fila do ComfyUI não aceita novas cenas em andamento.')
      }
      this.store.addJob({
        id: randomUUID(),
        batchId,
        refId: scene.refId,
        sceneNumber: scene.sceneNumber,
        imagePath: scene.imagePath,
        audioPath: scene.audioPath,
        prompt: scene.prompt,
        duration: scene.duration,
        seed,
        status: 'pending',
        promptId: null,
        outputPath: null,
        error: null,
        attempts: 0,
        createdAt: queuedAt,
        updatedAt: queuedAt,
      })
    }
    this.log('comfy.job.requeued_to_end', { batchId, refId: scene.refId, scene: scene.sceneNumber })
    this.ensureTimer()
    return this.view(batchId)!
  }

  /** Volta somente as cenas faltantes com erro/canceladas para a fila. */
  retryFailed(batchId: string): ComfyBatchView | null {
    const batch = this.store.getBatch(batchId)
    if (!batch) return null
    if (this.store.activeBatches().some(other => other.id !== batchId && batchOwner(other) === batchOwner(batch))) {
      throw new Error('Este projeto já possui outro lote em andamento.')
    }
    this.reconcileSavedVideos(batch)
    let retried = 0
    const setup = this.store.getBatchSetup?.(batchId)
    const missing = this.store.listJobs(batchId).some(job => job.status !== 'done')
    if (setup?.podReleased && missing) {
      // A GPU deste lote já foi apagada: as cenas que faltam vão para o ComfyUI conectado agora.
      const baseUrl = this.store.getConfig().baseUrl
      if (!baseUrl || baseUrl === setup.baseUrl) throw new Error('A GPU deste clipe já foi apagada. Conecte outra GPU na aba LipSync e retome as cenas que faltam.')
      this.store.updateBatchSetup?.(batchId, { ...setup, baseUrl, podReleased: undefined }, this.currentComfyAuth())
    }
    const remoteAvailable = !setup?.podReleased && (!setup?.managedRunpod || Boolean(setup.baseUrl))
    for (const job of this.store.listJobs(batchId)) {
      if (this.downloads.has(job.id)) continue
      this.downloadFailures.delete(job.id)
      if (job.status !== 'error' && job.status !== 'canceled' &&
          !(batch.status === 'canceled' && job.status === 'downloading')) continue
      // Reaproveita histórico ou download do servidor original antes de reenviar.
      const patch: ComfyJobPatch = job.output && remoteAvailable
        ? { status: 'downloading', error: null, attempts: 0 }
        : job.status === 'canceled' && job.promptId && remoteAvailable
          ? { status: 'queued', error: RECOVER_CANCELED_PROMPT, attempts: 0 }
          : { status: 'pending', promptId: null, error: null, attempts: 0, output: null }
      this.store.updateJob(job.id, patch)
      retried += 1
    }
    const jobs = this.store.listJobs(batchId)
    if (jobs.every(job => job.status === 'done') && !this.store.activeBatches().some(other => other.id === batchId)) {
      this.store.updateBatch(batchId, { status: 'done', lastError: null })
    } else if (retried > 0) {
      this.store.updateBatch(batchId, { status: 'running', lastError: null })
      this.unreachableStreak = 0
      this.ensureTimer()
      void this.tick()
    }
    return this.view(batchId)
  }

  async cancel(batchId: string): Promise<ComfyBatchView | null> {
    const batch = this.store.getBatch(batchId)
    if (!batch) return null
    this.store.updateBatch(batchId, { status: 'canceled' })
    this.preparations.get(batchId)?.abort()
    const jobs = this.store.listJobs(batchId)
    const queuedIds = jobs.filter((job) => job.status === 'queued' && job.promptId).map((job) => job.promptId!)
    if (queuedIds.length > 0) {
      try {
        const client = this.createClient(this.requireSetup(batch.id).baseUrl, batch.id)
        const state = await client.queue()
        await client.deleteQueued(queuedIds.filter((id) => state.pending.includes(id)))
        if (queuedIds.some((id) => state.running.includes(id))) await client.interrupt()
      } catch (error) {
        this.log('comfy.batch.cancel_remote_failed', { batchId, message: errorMessage(error) })
      }
    }
    for (const job of this.store.listJobs(batchId)) {
      if (job.status === 'pending' || job.status === 'uploading' || job.status === 'queued' ||
          (job.status === 'downloading' && !this.downloads.has(job.id))) {
        this.store.updateJob(job.id, { status: 'canceled' })
      }
    }
    if (this.store.getBatchSetup?.(batchId)?.managedRunpod && !this.preparations.has(batchId)) {
      // Cancelamento explícito autoriza liberar a GPU, mas aguarda downloads locais que já começaram.
      await Promise.all(jobs.flatMap(job => this.downloads.has(job.id) ? [this.downloads.get(job.id)!] : []))
      await this.releaseManaged(batchId)
    }
    return this.view(batchId)
  }

  /** Um ciclo da fila. Público para os testes; em uso normal roda pelo timer. */
  tick(): Promise<void> {
    if (!this.ticking) {
      this.ticking = this.runTick().finally(() => {
        this.ticking = null
      })
    }
    return this.ticking
  }

  /** Espera os downloads em andamento (usado nos testes). */
  async settleDownloads() {
    await Promise.all([...this.downloads.values()])
  }

  private ensureTimer() {
    this.stopped = false
    if (this.timer) return
    const delay =
      this.unreachableStreak > 0
        ? Math.min(MAX_BACKOFF_TICK_MS, TICK_MS * 2 ** Math.min(this.unreachableStreak, 4))
        : TICK_MS
    this.timer = setTimeout(() => {
      this.timer = null
      void this.tick().finally(() => {
        if (!this.stopped && (this.store.activeBatches().length > 0 || this.downloads.size > 0)) {
          this.ensureTimer()
        }
      })
    }, delay)
    this.timer.unref?.()
  }

  private requireSetup(batchId?: string): ComfyBatchSetup {
    const pinned = batchId ? this.store.getBatchSetup?.(batchId) : null
    if (pinned) return pinned
    const config = this.store.getConfig()
    const workflow = this.store.getWorkflow()
    if (!config.baseUrl) throw new Error('Informe a URL do ComfyUI em Configurações.')
    if (!workflow || !config.workflowMapping) throw new Error('Importe o workflow (formato API) em Configurações.')
    return { workflow, mapping: config.workflowMapping, baseUrl: config.baseUrl, queueSize: config.queueSize, trimToAudio: config.trimToAudio, cropTo1080p: Boolean(config.cropTo1080p) }
  }

  private async runTick() {
    const batches = this.store.activeBatches()
    if (batches.length === 0 && this.downloads.size === 0) {
      this.stop()
      return
    }
    for (const batch of batches) {
      try {
        await this.processBatch(batch)
      } catch (error) {
        const message = errorMessage(error)
        this.store.updateBatch(batch.id, { lastError: message })
        this.log('comfy.batch.tick_failed', { batchId: batch.id, message })
      }
    }
  }

  private async releaseManaged(batchId: string) {
    const setup = this.store.getBatchSetup?.(batchId)
    if (!setup?.managedRunpod || !this.managedRunpod) return
    const ok = await this.managedRunpod.release(batchId).catch(() => false)
    if (ok) this.store.updateBatchSetup?.(batchId, { ...setup, baseUrl: '' }, '')
    else this.store.updateBatch(batchId, { lastError: 'Não foi possível confirmar o encerramento da GPU. O prazo de segurança remoto continua ativo; revise o RunPod antes de nova contratação.' })
    return ok
  }

  /**
   * Libera a GPU automática que não serve mais ao lote e devolve as cenas sem vídeo à fila.
   * O Pod foi apagado com confirmação, então nenhuma geração antiga continua em execução.
   * Outra GPU só é contratada quando o usuário clicar em Retomar.
   */
  private async releaseStalledManaged(batchId: string, reason: string): Promise<boolean> {
    if ((await this.releaseManaged(batchId)) !== true) return false
    for (const job of this.store.listJobs(batchId)) {
      if (this.downloads.has(job.id) || job.outputPath) continue
      if (['uploading', 'queued', 'downloading'].includes(job.status) || (job.status === 'error' && job.output)) {
        this.store.updateJob(job.id, { status: 'pending', promptId: null, output: null, error: null })
      }
    }
    this.unreachableSince.delete(batchId)
    this.undownloadedSince.delete(batchId)
    this.store.updateBatch(batchId, { status: 'paused', lastError: reason })
    this.log('comfy.managed_runpod.released_stalled', { batchId, reason })
    return true
  }

  private async noteUnreachable(batchId: string, setup: ComfyBatchSetup) {
    this.unreachableStreak += 1
    if (!setup.managedRunpod) return
    const since = this.unreachableSince.get(batchId) ?? this.now()
    this.unreachableSince.set(batchId, since)
    if (this.now() - since < MANAGED_UNREACHABLE_LIMIT_MS) return
    // Se o computador estiver sem internet, a exclusão não é confirmada e o lote continua como está.
    await this.releaseStalledManaged(batchId, 'O ComfyUI parou de responder. A GPU foi desligada e apagada para não continuar cobrando. Clique em Retomar para gerar as cenas que faltam em outra GPU.')
  }

  private startManagedPreparation(batch: ComfyBatch, setup: ComfyBatchSetup) {
    if (!this.managedRunpod || this.preparations.has(batch.id) || batch.status !== 'running') return
    const controller = new AbortController()
    this.preparations.set(batch.id, controller)
    const progress = (message: string) => {
      if (this.store.getBatch(batch.id)?.status === 'running') this.store.updateBatch(batch.id, { lastError: message })
    }
    void this.managedRunpod.prepare(batch.id, setup, controller.signal, progress).then(async result => {
      if (controller.signal.aborted || this.store.getBatch(batch.id)?.status !== 'running') { await this.releaseManaged(batch.id); return }
      this.store.updateBatchSetup!(batch.id, { ...setup, baseUrl: result.baseUrl }, result.auth)
      this.store.updateBatch(batch.id, { lastError: null })
      this.log('comfy.managed_runpod.ready', { batchId: batch.id })
    }).catch(async error => {
      const released = await this.releaseManaged(batch.id)
      if (this.store.getBatch(batch.id)?.status === 'running') this.store.updateBatch(batch.id, { status: 'paused', lastError: errorMessage(error) + (released === false ? ' • Encerramento não confirmado; revise o RunPod antes de nova contratação.' : '') })
      this.log('comfy.managed_runpod.prepare_failed', { batchId: batch.id, message: errorMessage(error) })
    }).finally(() => { this.preparations.delete(batch.id); this.ensureTimer() })
  }

  private async processBatch(batch: ComfyBatch) {
    this.reconcileSavedVideos(batch)
    // Não prepara uma GPU para um lote cujos arquivos já estão salvos.
    const savedJobs = this.store.listJobs(batch.id)
    if (savedJobs.every(job => job.status === 'done') &&
        !this.preparations.has(batch.id) && !savedJobs.some(job => this.downloads.has(job.id))) {
      await this.finishBatch(batch, savedJobs)
      return
    }
    const setup = this.requireSetup(batch.id)
    if (setup.managedRunpod) {
      if (!setup.baseUrl) { this.startManagedPreparation(batch, setup); return }
      // Retomada só usa o Pod original; jamais procura a URL de outro projeto.
      try { await this.managedRunpod?.maintain(batch.id) }
      catch (error) {
        const message = errorMessage(error)
        if (!(error instanceof ManagedRunpodGoneError) ||
            !(await this.releaseStalledManaged(batch.id, `${message} Clique em Retomar para gerar as cenas que faltam em outra GPU.`))) {
          this.store.updateBatch(batch.id, { status: 'paused', lastError: message })
        }
        return
      }
    }
    const { workflow, mapping, baseUrl, queueSize } = setup
    const client = this.createClient(baseUrl, batch.id)

    try {
      await this.checkQueued(client, batch, mapping)
    } catch (error) {
      if (!(error instanceof ComfyUnreachableError)) throw error
      if (this.recoverConnection && !this.store.getBatchSetup?.(batch.id)) {
        const recoveredUrl = await this.recoverConnection().catch(() => null)
        if (recoveredUrl && recoveredUrl !== baseUrl) {
          this.log('comfy.batch.reconnected_url', { batchId: batch.id, baseUrl: recoveredUrl })
          this.unreachableStreak = 0
          this.store.updateBatch(batch.id, { lastError: null })
          return
        }
      }
      this.store.updateBatch(batch.id, { lastError: error.message })
      await this.noteUnreachable(batch.id, setup)
      if (batch.status === 'running') await this.followToNewServer(batch.id, setup, client)
      return
    }

    if (this.store.getBatch(batch.id)?.status === 'canceled') return

    // Uma cena perdida no servidor pode já ter sido salva localmente.
    this.reconcileSavedVideos(batch)
    for (const job of this.store.listJobs(batch.id)) {
      if (job.status === 'downloading' && job.output && !this.downloads.has(job.id)) {
        this.startDownload(client, batch, job)
      }
    }

    const current = this.store.getBatch(batch.id)
    if (current?.status === 'running') {
      const occupiedElsewhere = this.occupiedSlots(batch.id, baseUrl)
      const pendingToSubmit = jobsToSubmit(
        this.store.listJobs(batch.id),
        queueSize,
        occupiedElsewhere,
      )
      if (
        pendingToSubmit.length > 0 &&
        this.ensureLtx25Models &&
        isLtx25Workflow(workflow) &&
        !this.verifiedLtx25Pods.has(baseUrl)
      ) {
        try {
          await this.ensureLtx25Models({
            baseUrl,
            client,
            onProgress: (message) => {
              this.store.updateBatch(batch.id, { lastError: message })
            },
          })
          this.verifiedLtx25Pods.add(baseUrl)
        } catch (error) {
          if (error instanceof ComfyUnreachableError) {
            this.store.updateBatch(batch.id, { lastError: error.message })
            await this.noteUnreachable(batch.id, setup)
            return
          }
          throw error
        }
      }
      const reachable = await this.submitNext(
        client,
        batch,
        workflow,
        mapping,
        queueSize,
        occupiedElsewhere,
      )
      if (reachable) {
        this.unreachableStreak = 0
        this.unreachableSince.delete(batch.id)
        if (current.lastError) this.store.updateBatch(batch.id, { lastError: null })
      } else {
        await this.noteUnreachable(batch.id, setup)
      }
      // Só downloads com falha restando também indicam placa desligada.
      if (!reachable || this.store.listJobs(batch.id).some((job) => job.status === 'downloading' && job.error && !this.downloads.has(job.id))) {
        await this.followToNewServer(batch.id, setup, client)
      } else this.goneSince.delete(batch.id)
    } else if (current?.status === 'paused') {
      this.unreachableStreak = 0
      this.unreachableSince.delete(batch.id)
    }

    const latestBatch = this.store.getBatch(batch.id)
    if (!latestBatch || latestBatch.status === 'canceled') return

    const jobs = this.store.listJobs(batch.id)
    const pendingDownloads = jobs.some((job) => this.downloads.has(job.id))
    const finished = jobs.every((job) => COMFY_TERMINAL_STATUSES.includes(job.status))
    if (!finished && latestBatch.status === 'paused' && setup.managedRunpod && !pendingDownloads && !jobs.some(job => COMFY_ACTIVE_STATUSES.includes(job.status) || job.status === 'downloading' || (job.status === 'error' && job.output && !job.outputPath))) {
      await this.releaseManaged(batch.id)
    }
    if (finished && !pendingDownloads) {
      if (setup.managedRunpod && jobs.some(job => job.status === 'error' && job.output && !job.outputPath)) {
        const since = this.undownloadedSince.get(batch.id) ?? this.now()
        this.undownloadedSince.set(batch.id, since)
        if (this.now() - since >= MANAGED_UNDOWNLOADED_LIMIT_MS &&
            await this.releaseStalledManaged(batch.id, 'Um vídeo pronto não pôde ser baixado e a GPU foi desligada e apagada para não continuar cobrando. Clique em Retomar para gerar só as cenas que faltam.')) return
        this.store.updateBatch(batch.id, { status: 'paused', lastError: 'Há vídeo gerado cujo download falhou. Retente as cenas com erro em até 20 minutos; depois disso a GPU é desligada e apagada para não continuar cobrando.' })
        return
      }
      await this.finishBatch(latestBatch, jobs, setup)
    }
  }

  private async finishBatch(batch: ComfyBatch, jobs: StoredComfyJob[], setup?: ComfyBatchSetup | null) {
    this.finishing.add(batch.id)
    try {
      const resolvedSetup = setup ?? this.store.getBatchSetup?.(batch.id) ?? null
      const baseUrl = resolvedSetup?.baseUrl ?? this.store.getConfig().baseUrl ?? ''
      const managedRunpod = Boolean(resolvedSetup?.managedRunpod)
      await this.releaseManaged(batch.id)
      this.store.updateBatch(batch.id, { status: 'done' })
      const counts = countComfyJobs(jobs)
      this.log('comfy.batch.done', { batchId: batch.id, ...counts })
      if (this.onBatchFinished) {
        try {
          await this.onBatchFinished({
            batch: this.store.getBatch(batch.id) ?? { ...batch, status: 'done' },
            baseUrl,
            managedRunpod,
            okCount: counts.done,
            errorCount: counts.error,
            undownloadedCount: jobs.filter(job => job.status === 'error' && job.output && !job.outputPath).length,
          })
        } catch (err) {
          this.log('comfy.batch.on_finished_error', { batchId: batch.id, error: errorMessage(err) })
        }
      }
    } finally {
      this.finishing.delete(batch.id)
    }
  }

  private isBatchCanceled(batchId: string): boolean {
    return this.store.getBatch(batchId)?.status === 'canceled'
  }

  private async checkQueued(client: ComfyApi, batch: ComfyBatch, mapping: ComfyWorkflowMapping) {
    let queueState: ComfyQueueState | null = null
    for (const job of this.store.listJobs(batch.id)) {
      if (job.status !== 'queued' || !job.promptId) continue
      if (this.isBatchCanceled(batch.id)) return
      const entry = await client.history(job.promptId)
      if (this.isBatchCanceled(batch.id)) return
      const freshJob = this.store.listJobs(batch.id).find((j) => j.id === job.id)
      if (!freshJob || freshJob.status !== 'queued') continue
      const statusStr = entry?.status?.status_str
      if (entry && (statusStr === 'error' || statusStr === 'success' || entry.status?.completed)) {
        if (statusStr === 'error') {
          this.store.updateJob(job.id, freshJob.error === RECOVER_CANCELED_PROMPT
            ? { status: 'pending', promptId: null, output: null, error: null }
            : { status: 'error', error: comfyExecutionError(entry) })
          continue
        }
        const output = pickComfyVideoOutput(entry.outputs, mapping.saveNode)
        this.store.updateJob(
          job.id,
          output
            ? { status: 'downloading', output, error: null }
            : { status: 'error', error: 'O ComfyUI terminou a cena, mas não gerou vídeo.' },
        )
        continue
      }
      queueState ??= await client.queue()
      if (this.isBatchCanceled(batch.id)) return
      if (queueState.running.includes(job.promptId) || queueState.pending.includes(job.promptId)) continue
      // Sumiu da fila sem histórico: o pod reiniciou. Confere o histórico de novo antes de reenviar.
      if (await client.history(job.promptId)) continue
      if (this.isBatchCanceled(batch.id)) return
      const nextAttempts = freshJob.attempts + 1
      if (nextAttempts > MAX_LOST_PROMPT_RETRIES) {
        this.store.updateJob(job.id, {
          status: 'error',
          promptId: null,
          attempts: nextAttempts,
          error: 'O ComfyUI perdeu esta cena repetidas vezes (limite de tentativas atingido).',
        })
        continue
      }
      this.store.updateJob(job.id, {
        status: 'pending',
        promptId: null,
        attempts: nextAttempts,
        error: 'O ComfyUI perdeu esta cena (reinício do pod?). Reenviando.',
      })
    }
  }

  /** Retorna false quando o ComfyUI está fora do ar. */
  private async submitNext(
    client: ComfyApi,
    batch: ComfyBatch,
    workflow: ComfyApiWorkflow,
    mapping: ComfyWorkflowMapping,
    queueSize: number,
    occupiedElsewhere = 0,
  ): Promise<boolean> {
    for (const job of jobsToSubmit(this.store.listJobs(batch.id), queueSize, occupiedElsewhere)) {
      if (this.store.getBatch(batch.id)?.status !== 'running') break
      this.store.updateJob(job.id, { status: 'uploading' })
      try {
        const imageName = await client.upload(
          job.imagePath,
          comfyUploadName(batch.id, job.sceneNumber, path.extname(job.imagePath) || '.png'),
        )
        if (this.store.getBatch(batch.id)?.status !== 'running') {
          this.restoreAbortedUpload(batch.id, job.id)
          break
        }
        const audioName = await client.upload(
          job.audioPath,
          comfyUploadName(batch.id, job.sceneNumber, path.extname(job.audioPath) || '.mp3'),
        )
        if (this.store.getBatch(batch.id)?.status !== 'running') {
          this.restoreAbortedUpload(batch.id, job.id)
          break
        }
        const sceneWorkflow = buildComfySceneWorkflow(workflow, mapping, {
          imageName,
          audioName,
          prompt: job.prompt,
          duration: job.duration,
          seed: job.seed,
          outputPrefix: comfyOutputPrefix(batch.id, job.sceneNumber),
        })
        const promptId = await client.queuePrompt(sceneWorkflow, this.clientId)
        if (this.isBatchCanceled(batch.id)) {
          // Cancelado durante o POST /prompt: remove da fila remota para evitar geração cobrada.
          void client.deleteQueued([promptId]).catch(() => undefined)
          this.store.updateJob(job.id, { status: 'canceled', promptId: null })
          break
        }
        this.store.updateJob(job.id, { status: 'queued', promptId, error: null })
        this.log('comfy.job.queued', { batchId: batch.id, scene: job.sceneNumber, promptId })
      } catch (error) {
        if (this.isBatchCanceled(batch.id)) {
          this.store.updateJob(job.id, { status: 'canceled' })
          break
        }
        if (error instanceof ComfyUnreachableError) {
          this.store.updateJob(job.id, { status: 'pending' })
          this.store.updateBatch(batch.id, { lastError: error.message })
          return false
        }
        this.store.updateJob(job.id, {
          status: 'error',
          error: errorMessage(error),
          attempts: job.attempts + 1,
        })
      }
    }
    return true
  }

  private restoreAbortedUpload(batchId: string, jobId: string) {
    const status = this.store.getBatch(batchId)?.status
    if (status === 'canceled') {
      this.store.updateJob(jobId, { status: 'canceled' })
    } else {
      this.store.updateJob(jobId, { status: 'pending' })
    }
  }

  private occupiedSlots(exceptBatchId?: string, baseUrl?: string): number {
    let count = 0
    for (const batch of this.store.activeBatches()) {
      if (exceptBatchId && batch.id === exceptBatchId) continue
      if (baseUrl && this.requireSetup(batch.id).baseUrl !== baseUrl) continue
      for (const job of this.store.listJobs(batch.id)) {
        if (COMFY_ACTIVE_STATUSES.includes(job.status)) count += 1
      }
    }
    return count
  }

  private startDownload(client: ComfyApi, batch: ComfyBatch, job: StoredComfyJob) {
    const output = job.output!
    const ext = path.extname(output.filename) || '.mp4'
    const outputDir = this.resolveOutputDir(batch)
    if (path.resolve(outputDir) !== path.resolve(batch.outputDir)) {
      this.store.updateBatch(batch.id, { outputDir })
    }
    // Downloads simultâneos da mesma cena (takes) ainda não criaram o arquivo: o nome fica reservado.
    const dest = uniqueLipsyncVideoPath(outputDir, job.sceneNumber, ext, [...this.pendingDownloadPaths]
      .filter((file) => path.dirname(file) === path.resolve(outputDir)).map((file) => path.basename(file)))
    this.pendingDownloadPaths.add(path.resolve(dest))
    const task = client
      .download(output, dest)
      .then(async (saved) => {
        const activeSetup = this.requireSetup(batch.id)
        if (activeSetup.trimToAudio) {
          try {
            const trimmed = await this.trimOutput(saved, job.audioPath)
            if (trimmed) this.log('comfy.job.trimmed', { batchId: batch.id, scene: job.sceneNumber, dest: saved })
          } catch (error) {
            this.log('comfy.job.trim_failed', {
              batchId: batch.id,
              scene: job.sceneNumber,
              dest: saved,
              message: errorMessage(error),
            })
          }
        }
        if (activeSetup.cropTo1080p) {
          try {
            const cropped = await this.cropOutputTo1080p(saved)
            if (cropped) this.log('comfy.job.cropped_1080p', { batchId: batch.id, scene: job.sceneNumber, dest: saved })
          } catch (error) {
            this.log('comfy.job.crop_1080p_failed', {
              batchId: batch.id,
              scene: job.sceneNumber,
              dest: saved,
              message: errorMessage(error),
            })
          }
        }
        // Um download concluído continua válido mesmo após cancelar o restante.
        this.store.updateJob(job.id, { status: 'done', outputPath: saved, error: null })
        this.log('comfy.job.downloaded', { batchId: batch.id, scene: job.sceneNumber, dest: saved })
        try {
          await this.onVideoDownloaded({ batch, job, outputPath: saved })
        } catch (error) {
          this.log('comfy.job.editor_ingest_failed', {
            batchId: batch.id,
            scene: job.sceneNumber,
            dest: saved,
            message: errorMessage(error),
          })
        }
      })
      .catch((error: unknown) => {
        if (this.isBatchCanceled(batch.id)) {
          this.store.updateJob(job.id, { status: 'canceled', error: errorMessage(error) })
          return
        }
        // Falha de rede: continua em "downloading" e tenta no próximo ciclo; o arquivo segue no pod.
        // Outras falhas (arquivo parcial, disco ocupado) ganham novas tentativas: o vídeo já foi pago.
        const failures = (this.downloadFailures.get(job.id) ?? 0) + 1
        this.downloadFailures.set(job.id, failures)
        const retry = error instanceof ComfyUnreachableError || failures < MAX_DOWNLOAD_RETRIES
        this.store.updateJob(job.id, retry ? { error: errorMessage(error) } : { status: 'error', error: errorMessage(error) })
      })
      .finally(() => {
        this.downloads.delete(job.id)
        this.downloadingProjects.delete(job.id)
        this.pendingDownloadPaths.delete(path.resolve(dest))
      })
    this.downloads.set(job.id, task)
    this.downloadingProjects.set(job.id, batchOwner(batch))
  }
}
