import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  ComfyApiWorkflow,
  ComfyBatch,
  ComfyConfig,
  ComfyJob,
  ComfyOutputFile,
  ComfyScenePlan,
} from '../../../shared/comfy'
import {
  detectComfyWorkflowMapping,
  getBuiltInComfyWorkflow,
  normalizeComfyConfig,
} from '../../../shared/comfy'
import { ComfyUnreachableError, type ComfyApi, type ComfyHistoryEntry } from './ComfyClient'
import { ComfyQueueService } from './ComfyQueueService'
import type { ComfyBatchSetup, ComfyJobPatch, ComfyStore, StoredComfyJob } from './comfyStore'

const WORKFLOW: ComfyApiWorkflow = {
  '269': { inputs: { image: '' }, class_type: 'LoadImage' },
  '276': { inputs: { audio: '' }, class_type: 'LoadAudio' },
  '341': { inputs: { filename_prefix: '' }, class_type: 'SaveVideo' },
  '340:285': { inputs: { noise_seed: 42 }, class_type: 'RandomNoise' },
  '340:319': { inputs: { value: '' }, class_type: 'PrimitiveStringMultiline', _meta: { title: 'Prompt' } },
  '340:331': { inputs: { value: 9 }, class_type: 'PrimitiveFloat', _meta: { title: 'Duration' } },
  '340:349': { inputs: { value: true }, class_type: 'PrimitiveBoolean', _meta: { title: 'Enable Prompt Enhance' } },
}

class MemoryStore implements ComfyStore {
  config: ComfyConfig = normalizeComfyConfig({
    baseUrl: 'https://pod-8188.proxy.runpod.net',
    queueSize: 5,
    workflowName: 'video_ltx2_3_ia2v.json',
    workflowMapping: detectComfyWorkflowMapping(WORKFLOW),
  })
  batches = new Map<string, ComfyBatch>()
  jobs = new Map<string, StoredComfyJob>()
  private batchSetups = new Map<string, ComfyBatchSetup>()

  getConfig() {
    return this.config
  }
  getWorkflow() {
    return WORKFLOW
  }
  createBatch(batch: ComfyBatch, jobs: ComfyJob[], setup?: ComfyBatchSetup) {
    if (setup) this.batchSetups.set(batch.id, setup)
    this.batches.set(batch.id, { ...batch })
    for (const job of jobs) this.jobs.set(job.id, { ...job, output: null })
  }
  addJob(job: ComfyJob) {
    this.jobs.set(job.id, { ...job, output: null })
  }
  getBatchSetup(id: string) { return this.batchSetups.get(id) ?? null }
  getBatch(id: string) {
    const batch = this.batches.get(id)
    return batch ? { ...batch } : null
  }
  latestBatch() {
    return [...this.batches.values()].at(-1) ?? null
  }
  activeBatches() {
    return [...this.batches.values()].filter((batch) => batch.status === 'running' || batch.status === 'paused')
  }
  updateBatch(id: string, patch: Partial<Pick<ComfyBatch, 'status' | 'lastError' | 'outputDir'>>) {
    const batch = this.batches.get(id)
    if (batch) this.batches.set(id, { ...batch, ...patch })
  }
  listJobs(batchId: string) {
    return [...this.jobs.values()]
      .filter((job) => job.batchId === batchId)
      .sort((a, b) => a.sceneNumber - b.sceneNumber)
      .map((job) => ({ ...job }))
  }
  updateJob(id: string, patch: ComfyJobPatch) {
    const job = this.jobs.get(id)
    if (job) this.jobs.set(id, { ...job, ...patch })
  }
}

/** ComfyUI de uma GPU: roda uma cena por vez, na ordem em que chegaram. */
class FakeComfy implements ComfyApi {
  online = true
  uploads: string[] = []
  submitted: Array<{ promptId: string; workflow: ComfyApiWorkflow }> = []
  order: string[] = []
  results = new Map<string, ComfyHistoryEntry>()
  rejectNext: string | null = null
  private seq = 0

  private guard() {
    if (!this.online) throw new ComfyUnreachableError('pod desligado')
  }
  async systemStats() {
    this.guard()
    return { ok: true, message: 'ok' }
  }
  async listObjectInfoClassTypes() {
    this.guard()
    return ['LoadImage', 'LoadAudio', 'SaveVideo', 'TextGenerateLTX2Prompt']
  }
  async upload(_localPath: string, remoteName: string) {
    this.guard()
    this.uploads.push(remoteName)
    return remoteName
  }
  async queuePrompt(workflow: ComfyApiWorkflow) {
    this.guard()
    if (this.rejectNext) {
      const message = this.rejectNext
      this.rejectNext = null
      throw new Error(message)
    }
    const promptId = `p${++this.seq}`
    this.submitted.push({ promptId, workflow })
    this.order.push(promptId)
    return promptId
  }
  async history(promptId: string) {
    this.guard()
    return this.results.get(promptId) ?? null
  }
  async queue() {
    this.guard()
    return { running: this.order.slice(0, 1), pending: this.order.slice(1) }
  }
  async download(file: ComfyOutputFile, destPath: string) {
    this.guard()
    fs.mkdirSync(path.dirname(destPath), { recursive: true })
    fs.writeFileSync(destPath, file.filename)
    return destPath
  }
  async deleteQueued(promptIds: string[]) {
    this.order = this.order.filter((id) => !promptIds.includes(id))
  }
  async interrupt() {
    this.order.shift()
  }

  /** A cena em execução termina e a próxima da fila começa. */
  finishRunning(status: 'success' | 'error' = 'success', saveNodeId = '341') {
    const promptId = this.order.shift()
    if (!promptId) throw new Error('nada rodando')
    const prefix = String(
      this.submitted.find((entry) => entry.promptId === promptId)?.workflow[saveNodeId].inputs
        .filename_prefix,
    )
    this.results.set(
      promptId,
      status === 'success'
        ? {
            status: { status_str: 'success', completed: true },
            outputs: {
              [saveNodeId]: {
                images: [
                  {
                    filename: `${path.basename(prefix)}_00001_.mp4`,
                    subfolder: path.dirname(prefix),
                    type: 'output',
                  },
                ],
              },
            },
          }
        : {
            status: {
              status_str: 'error',
              completed: false,
              messages: [['execution_error', { node_type: 'VAEDecodeTiled', exception_message: 'CUDA out of memory' }]],
            },
          },
    )
    return promptId
  }
}

describe('ComfyQueueService', () => {
  let outputDir = ''
  let store: MemoryStore
  let comfy: FakeComfy
  let service: ComfyQueueService

  function scenes(count: number): ComfyScenePlan[] {
    return Array.from({ length: count }, (_, index) => ({
      refId: `ref-${index + 1}`,
      sceneNumber: index + 1,
      imagePath: `C:/cenas/${index + 1}.png`,
      audioPath: `C:/cenas/${index + 1}.MP3`,
      prompt: `Cena ${index + 1}`,
      duration: 22,
    }))
  }

  async function cycle() {
    await service.tick()
    await service.settleDownloads()
  }

  function statuses(batchId: string) {
    return store.listJobs(batchId).map((job) => job.status)
  }

  beforeEach(() => {
    outputDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-comfy-'))
    store = new MemoryStore()
    comfy = new FakeComfy()
    service = new ComfyQueueService({ store, createClient: () => comfy })
  })

  afterEach(() => {
    service.stop()
    fs.rmSync(outputDir, { recursive: true, force: true })
  })

  it('preserva a GPU de cada projeto mesmo após trocar a configuração global', async () => {
    class PinnedStore extends MemoryStore {
      private setups = new Map<string, ComfyBatchSetup>()
      createBatch(batch: ComfyBatch, jobs: ComfyJob[], setup?: ComfyBatchSetup) {
        super.createBatch(batch, jobs)
        if (setup) this.setups.set(batch.id, setup)
      }
      getBatchSetup(id: string) { return this.setups.get(id) ?? null }
    }
    const pinned = new PinnedStore()
    const a = new FakeComfy()
    const b = new FakeComfy()
    const urlA = pinned.config.baseUrl
    const urlB = 'https://otherpod-8188.proxy.runpod.net'
    service.stop()
    service = new ComfyQueueService({ store: pinned, createClient: (url) => url === urlA ? a : b })
    service.startBatch({ projectId: 'a', outputDir, scenes: scenes(3) })
    await cycle()
    pinned.config = { ...pinned.config, baseUrl: urlB }
    service.startBatch({ projectId: 'b', outputDir, scenes: scenes(3) })
    await cycle()
    expect(a.submitted).toHaveLength(3)
    expect(b.submitted).toHaveLength(3)
    a.online = false
    await cycle()
    expect(b.submitted).toHaveLength(3)
  })

  it('GPU automática prepara um servidor por lote sem URL global e libera só após download', async () => {
    class PinnedStore extends MemoryStore {
      setups = new Map<string, ComfyBatchSetup>()
      createBatch(batch: ComfyBatch, jobs: ComfyJob[], setup?: ComfyBatchSetup) {
        super.createBatch(batch,jobs); if(setup) this.setups.set(batch.id,setup)
      }
      getBatchSetup(id:string) { return this.setups.get(id) ?? null }
      updateBatchSetup(id:string, setup:ComfyBatchSetup, _auth:string) { this.setups.set(id,setup) }
    }
    const pinned=new PinnedStore()
    pinned.config={...pinned.config,lipsyncRunpodAutomatic:true,baseUrl:''}
    const clients=new Map<string,FakeComfy>()
    const validateStart=vi.fn()
    const prepare=vi.fn(async (id:string) => {
      const baseUrl=`https://${id}-8188.proxy.runpod.net`
      clients.set(baseUrl,new FakeComfy())
      return {baseUrl,auth:'secure'}
    })
    const release=vi.fn(async()=>true)
    const recoverOrphans=vi.fn(async()=>{})
    service.stop()
    service=new ComfyQueueService({store:pinned,createClient:url=>clients.get(url)!,managedRunpod:{validateStart,prepare,release,recoverOrphans,maintain:async()=>{}}})
    const a=service.startBatch({projectId:'a',outputDir,scenes:scenes(1)}).batch
    const b=service.startBatch({projectId:'b',outputDir:path.join(outputDir,'project-b'),scenes:scenes(1)}).batch
    for(let i=0;i<4;i++) await cycle()
    expect(prepare).toHaveBeenCalledTimes(2)
    expect(validateStart).toHaveBeenCalledTimes(2)
    expect(pinned.getBatchSetup(a.id)?.baseUrl).not.toBe(pinned.getBatchSetup(b.id)?.baseUrl)
    const clientA=clients.get(pinned.getBatchSetup(a.id)!.baseUrl)!
    const clientB=clients.get(pinned.getBatchSetup(b.id)!.baseUrl)!
    expect(clientA.submitted).toHaveLength(1); expect(clientB.submitted).toHaveLength(1)
    expect(release).not.toHaveBeenCalled()
    clientA.finishRunning()
    await cycle(); await cycle()
    expect(pinned.getBatch(a.id)?.status).toBe('done')
    expect(release).toHaveBeenCalledWith(a.id)
    expect(release).not.toHaveBeenCalledWith(b.id)
    expect(pinned.getBatchSetup(a.id)?.baseUrl).toBe('')
    clientB.finishRunning()
    await cycle(); await cycle()
    expect(release).toHaveBeenCalledWith(b.id)
  })

  it('a receita de um lote vale só para ele, sem mudar a configuração dos outros', () => {
    const before = structuredClone(store.config)
    const common = service.startBatch({ projectId: null, outputDir, scenes: scenes(1) }).batch
    const show = service.startBatch({ projectId: null, outputDir: path.join(outputDir, 'show'), scenes: scenes(1), preset: 'ltx-2.3-hq-b' }).batch
    const hq = getBuiltInComfyWorkflow('ltx-2.3-hq-b')
    expect(store.getBatchSetup(show.id)).toMatchObject({ workflow: hq.workflow, mapping: hq.mapping, cropTo1080p: true, baseUrl: before.baseUrl })
    expect(store.getBatchSetup(common.id)).toMatchObject({ workflow: WORKFLOW, cropTo1080p: Boolean(before.cropTo1080p) })
    expect(store.config).toEqual(before)
  })

  it('na GPU automática, a placa é escolhida para a receita do lote', () => {
    class ManagedStore extends MemoryStore { updateBatchSetup(id: string, setup: ComfyBatchSetup) { void id; void setup } }
    const managed = new ManagedStore()
    managed.config = { ...managed.config, lipsyncRunpodAutomatic: true, baseUrl: '' }
    service.stop()
    service = new ComfyQueueService({ store: managed, createClient: () => comfy, managedRunpod: { validateStart: () => {}, prepare: async () => ({ baseUrl: 'https://x-8188.proxy.runpod.net', auth: 's' }), release: async () => true, recoverOrphans: async () => {}, maintain: async () => {} } })
    const { batch } = service.startBatch({ projectId: null, outputDir, scenes: scenes(1), preset: 'ltx-2.3-hq-b' })
    expect(managed.getBatchSetup(batch.id)?.managedRunpod).toEqual({ preset: 'ltx-2.3-hq-b' })
  })

  it('mantém 5 na fila e envia a próxima assim que uma termina, sem esperar as outras', async () => {
    const { batch } = service.startBatch({ projectId: 'p1', outputDir, scenes: scenes(30) })
    await cycle()

    expect(comfy.submitted).toHaveLength(5)
    expect(comfy.uploads.slice(0, 2)).toEqual([
      `atlas_${batch.id.slice(0, 8)}_cena-01.png`,
      `atlas_${batch.id.slice(0, 8)}_cena-01.mp3`,
    ])
    const first = comfy.submitted[0].workflow
    expect(first['340:331'].inputs.value).toBe(22)
    expect(first['340:319'].inputs.value).toBe('Cena 1')
    expect(first['340:349'].inputs.value).toBe(false)

    comfy.finishRunning()
    await cycle()

    expect(comfy.submitted).toHaveLength(6)
    expect(comfy.submitted[5].workflow['340:319'].inputs.value).toBe('Cena 6')
    expect(fs.readdirSync(outputDir)).toEqual(['1.mp4'])
    expect(statuses(batch.id).slice(0, 7)).toEqual(['done', 'queued', 'queued', 'queued', 'queued', 'queued', 'pending'])
  })

  it('limita apenas a fila isolada do Preview sem alterar a configuração compartilhada', async () => {
    const { batch } = service.startBatch({ projectId: null, outputDir, scenes: scenes(7), queueSizeLimit: 3, reuseExistingOutputs: false })
    await cycle()
    expect(comfy.submitted).toHaveLength(3)
    expect(store.getConfig().queueSize).toBe(5)
    expect(store.getBatchSetup(batch.id)?.queueSize).toBe(3)
    comfy.finishRunning()
    await cycle()
    expect(comfy.submitted).toHaveLength(4)
  })

  it('termina o lote com todos os vídeos baixados na pasta', async () => {
    const { batch } = service.startBatch({ projectId: 'p1', outputDir, scenes: scenes(7) })
    await cycle()
    for (let index = 0; index < 7; index += 1) {
      comfy.finishRunning()
      await cycle()
    }
    expect(store.getBatch(batch.id)?.status).toBe('running')
    await cycle()
    expect(store.getBatch(batch.id)?.status).toBe('done')
    expect(fs.readdirSync(outputDir).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))).toEqual(
      ['1', '2', '3', '4', '5', '6', '7'].map((stem) => `${stem}.mp4`),
    )
  })

  it('três takes da mesma cena que baixam juntos viram três arquivos, sem sobrescrever', async () => {
    fs.writeFileSync(path.join(outputDir, '4.mp4'), 'primeiro take')
    comfy.download = async (file, destPath) => {
      await new Promise((resolve) => setTimeout(resolve, 20))
      fs.writeFileSync(destPath, file.subfolder + file.filename)
      return destPath
    }
    const take = scenes(1)[0]!
    const { batch } = service.startBatch({
      projectId: 'p1', outputDir, reuseExistingOutputs: false,
      scenes: ['a', 'b', 'c'].map((prompt) => ({ ...take, sceneNumber: 4, prompt })),
    })
    await cycle()
    comfy.finishRunning()
    comfy.finishRunning()
    comfy.finishRunning()
    await cycle()
    await cycle()
    expect(statuses(batch.id)).toEqual(['done', 'done', 'done'])
    expect(new Set(store.listJobs(batch.id).map((job) => job.outputPath)).size).toBe(3)
    expect(fs.readFileSync(path.join(outputDir, '4.mp4'), 'utf8')).toBe('primeiro take')
    expect(fs.readdirSync(outputDir)).toHaveLength(4)
  })

  it('cena com erro libera a vaga e pode ser reenviada', async () => {
    const { batch } = service.startBatch({ projectId: 'p1', outputDir, scenes: scenes(6) })
    await cycle()
    comfy.finishRunning('error')
    await cycle()

    const [failed] = store.listJobs(batch.id)
    expect(failed.status).toBe('error')
    expect(failed.error).toBe('VAEDecodeTiled: CUDA out of memory')
    expect(comfy.submitted).toHaveLength(6)

    service.retryFailed(batch.id)
    expect(store.listJobs(batch.id)[0].status).toBe('pending')
  })

  it('workflow recusado pelo ComfyUI marca só aquela cena com erro', async () => {
    const { batch } = service.startBatch({ projectId: 'p1', outputDir, scenes: scenes(2) })
    comfy.rejectNext = 'O ComfyUI recusou o workflow: nó 269: imagem não encontrada'
    await cycle()
    expect(statuses(batch.id)).toEqual(['error', 'queued'])
    expect(store.listJobs(batch.id)[0].error).toContain('imagem não encontrada')
  })

  it('pod fora do ar não queima as cenas: tudo volta para a fila e segue quando ele volta', async () => {
    const { batch } = service.startBatch({ projectId: 'p1', outputDir, scenes: scenes(3) })
    comfy.online = false
    await cycle()
    expect(statuses(batch.id)).toEqual(['pending', 'pending', 'pending'])
    expect(store.getBatch(batch.id)?.lastError).toContain('pod desligado')

    comfy.online = true
    await cycle()
    expect(statuses(batch.id)).toEqual(['queued', 'queued', 'queued'])
    expect(store.getBatch(batch.id)?.lastError).toBeNull()
  })

  it('cena que sumiu da fila (pod reiniciado) é reenviada', async () => {
    const { batch } = service.startBatch({ projectId: 'p1', outputDir, scenes: scenes(2) })
    await cycle()
    comfy.order = []
    await service.tick()
    expect(comfy.submitted).toHaveLength(4)
    expect(statuses(batch.id)).toEqual(['queued', 'queued'])
  })

  it('pausar segura novos envios; as que já estão no ComfyUI terminam e baixam', async () => {
    const { batch } = service.startBatch({ projectId: 'p1', outputDir, scenes: scenes(8) })
    await cycle()
    service.pause(batch.id)
    comfy.finishRunning()
    await cycle()
    expect(comfy.submitted).toHaveLength(5)
    expect(statuses(batch.id)[0]).toBe('done')

    service.resume(batch.id)
    await cycle()
    expect(comfy.submitted).toHaveLength(6)
  })

  it('cancelar tira as cenas da fila do ComfyUI e interrompe a que está rodando', async () => {
    const { batch } = service.startBatch({ projectId: 'p1', outputDir, scenes: scenes(8) })
    await cycle()
    await service.cancel(batch.id)
    expect(comfy.order).toEqual([])
    expect(store.getBatch(batch.id)?.status).toBe('canceled')
    expect(new Set(statuses(batch.id))).toEqual(new Set(['canceled']))
  })

  it('depois de baixar, corta o vídeo no tempo do áudio quando a opção está ligada', async () => {
    store.config = { ...store.config, trimToAudio: true }
    const trimmed: Array<{ video: string; audio: string }> = []
    service.stop()
    service = new ComfyQueueService({
      store,
      createClient: () => comfy,
      trimOutput: async (videoPath, audioPath) => {
        trimmed.push({ video: videoPath, audio: audioPath })
        return true
      },
    })
    const { batch } = service.startBatch({ projectId: 'p1', outputDir, scenes: scenes(1) })
    await cycle()
    comfy.finishRunning()
    await cycle()
    expect(trimmed).toEqual([{ video: path.join(outputDir, '1.mp4'), audio: 'C:/cenas/1.MP3' }])
    expect(statuses(batch.id)).toEqual(['done'])
  })

  it('com a opção desligada, baixa o vídeo sem cortar', async () => {
    const trimmed: string[] = []
    service.stop()
    service = new ComfyQueueService({
      store,
      createClient: () => comfy,
      trimOutput: async (videoPath) => {
        trimmed.push(videoPath)
        return true
      },
    })
    const { batch } = service.startBatch({ projectId: 'p1', outputDir, scenes: scenes(1) })
    await cycle()
    comfy.finishRunning()
    await cycle()
    expect(trimmed).toEqual([])
    expect(statuses(batch.id)).toEqual(['done'])
  })

  it('se o corte falhar, o vídeo baixado continua válido', async () => {
    store.config = { ...store.config, trimToAudio: true }
    service.stop()
    service = new ComfyQueueService({
      store,
      createClient: () => comfy,
      trimOutput: async () => {
        throw new Error('ffmpeg caiu')
      },
    })
    const { batch } = service.startBatch({ projectId: 'p1', outputDir, scenes: scenes(1) })
    await cycle()
    comfy.finishRunning()
    await cycle()
    expect(statuses(batch.id)).toEqual(['done'])
    expect(fs.existsSync(path.join(outputDir, '1.mp4'))).toBe(true)
  })

  it('o mesmo projeto não entra duas vezes; outro projeto entra na mesma fila de 5', async () => {
    const otherDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-comfy-b-'))
    service.startBatch({ projectId: 'p1', outputDir, scenes: scenes(3) })
    expect(() => service.startBatch({ projectId: 'p1', outputDir, scenes: scenes(2) })).toThrow('já está gerando')
    const second = service.startBatch({ projectId: 'p2', outputDir: otherDir, scenes: scenes(3) })
    await cycle()
    await cycle()
    expect(comfy.submitted).toHaveLength(5)
    expect(store.listJobs(second.batch.id).filter((job) => job.status === 'queued')).toHaveLength(2)
    fs.rmSync(otherDir, { recursive: true, force: true })
  })

  it('baixa na pasta lipsync atual, mesmo se o lote tiver sido iniciado em outro destino', async () => {
    const lipsyncDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-comfy-lipsync-'))
    service.stop()
    service = new ComfyQueueService({
      store,
      createClient: () => comfy,
      resolveOutputDir: () => lipsyncDir,
    })
    const { batch } = service.startBatch({ projectId: 'p1', outputDir, scenes: scenes(1) })
    await cycle()
    comfy.finishRunning()
    await cycle()
    expect(fs.existsSync(path.join(lipsyncDir, '1.mp4'))).toBe(true)
    expect(fs.existsSync(path.join(outputDir, '1.mp4'))).toBe(false)
    expect(store.getBatch(batch.id)?.outputDir).toBe(lipsyncDir)
    fs.rmSync(lipsyncDir, { recursive: true, force: true })
  })

  it('nunca apaga um vídeo já existente: grava 1 1.mp4, 1 2.mp4…', async () => {
    fs.writeFileSync(path.join(outputDir, '1.mp4'), 'geracao-anterior')
    fs.writeFileSync(path.join(outputDir, '1 1.mp4'), 'segunda-geracao')
    const { batch } = service.startBatch({ projectId: 'p1', outputDir, scenes: scenes(1), reuseExistingOutputs: false })
    await cycle()
    comfy.finishRunning()
    await cycle()
    expect(fs.readFileSync(path.join(outputDir, '1.mp4'), 'utf8')).toBe('geracao-anterior')
    expect(fs.readFileSync(path.join(outputDir, '1 1.mp4'), 'utf8')).toBe('segunda-geracao')
    expect(fs.existsSync(path.join(outputDir, '1 2.mp4'))).toBe(true)
    expect(store.listJobs(batch.id)[0].outputPath).toBe(path.join(outputDir, '1 2.mp4'))
  })

  it('recomeça um projeto interrompido somente pelos números faltantes, sem misturar versões ou .part', async () => {
    fs.writeFileSync(path.join(outputDir, '1.mp4'), 'pronto')
    fs.writeFileSync(path.join(outputDir, '3 1.mp4'), 'pronto')
    fs.writeFileSync(path.join(outputDir, '2.mp4.part'), 'interrompido')
    fs.writeFileSync(path.join(outputDir, '4.mp4'), '')
    fs.writeFileSync(path.join(outputDir, '10.mp4'), 'outra cena')
    fs.mkdirSync(path.join(outputDir, '5.mp4'))
    const view = service.startBatch({ projectId: 'p1', outputDir, scenes: scenes(5) })
    await cycle()
    expect(statuses(view.batch.id)).toEqual(['done', 'queued', 'done', 'queued', 'queued'])
    expect(view.jobs.filter(job => job.status === 'done').map(job => job.sceneNumber)).toEqual([1, 3])
    expect(comfy.submitted.map(job => job.workflow['340:319'].inputs.value)).toEqual(['Cena 2', 'Cena 4', 'Cena 5'])
    expect(store.listJobs(view.batch.id)[2].outputPath).toBe(path.join(outputDir, '3 1.mp4'))
    expect(fs.readFileSync(path.join(outputDir, '1.mp4'), 'utf8')).toBe('pronto')
  })

  it('não prepara nem valida GPU automática quando todos os vídeos já estão no disco', async () => {
    fs.writeFileSync(path.join(outputDir, '1.mp4'), 'pronto')
    fs.writeFileSync(path.join(outputDir, '2.mp4'), 'pronto')
    store.config = { ...store.config, baseUrl: '', lipsyncRunpodAutomatic: true }
    const view = service.startBatch({ projectId: 'p1', outputDir, scenes: scenes(2) })
    expect(view.batch.status).toBe('done')
    expect(view.counts.done).toBe(2)
    await cycle()
    expect(comfy.submitted).toHaveLength(0)
  })

  it('persiste no SQLite o caminho do vídeo reaproveitado em lote totalmente pronto', async () => {
    const { initDatabase } = await import('../../db/database')
    const { projectRepository } = await import('../../repositories/projectRepository')
    const { sqliteComfyStore } = await import('./comfyStore')
    await initDatabase(process.env.ATLAS_WORKSPACE_ROOT!)
    const project = projectRepository.create({ name: 'Retomada SQLite', workspace: 'music', projectType: 'music' })
    const outputPath = path.join(outputDir, '1.mp4')
    fs.writeFileSync(outputPath, 'pronto')
    service.stop()
    service = new ComfyQueueService({ store: sqliteComfyStore, createClient: () => comfy })
    const view = service.startBatch({ projectId: project.id, outputDir, scenes: scenes(1) })
    expect(view.batch.status).toBe('done')
    expect(sqliteComfyStore.listJobs(view.batch.id)[0]).toMatchObject({ status: 'done', outputPath })
    expect(comfy.submitted).toHaveLength(0)
  })

  it('recupera arquivos de lote cancelado ao retomar e não reenvia cenas prontas', async () => {
    const { batch } = service.startBatch({ projectId: 'p1', outputDir, scenes: scenes(4) })
    await cycle()
    await service.cancel(batch.id)
    fs.writeFileSync(path.join(outputDir, '1.mp4'), 'baixado antes de fechar')
    fs.writeFileSync(path.join(outputDir, '3.mp4'), 'baixado antes de fechar')
    const before = comfy.submitted.length
    service.stop()
    service = new ComfyQueueService({ store, createClient: () => comfy })
    service.resumeOnBoot()
    expect(comfy.submitted).toHaveLength(before)
    service.retryFailed(batch.id)
    await cycle()
    expect(statuses(batch.id)).toEqual(['done', 'queued', 'done', 'queued'])
    expect(comfy.submitted.slice(before).map(job => job.workflow['340:319'].inputs.value)).toEqual(['Cena 2', 'Cena 4'])
  })

  it('recupera download salvo antes do checkpoint ao reabrir e não baixa novamente', async () => {
    const { batch } = service.startBatch({ projectId: 'p1', outputDir, scenes: scenes(2) })
    await cycle()
    const [first] = store.listJobs(batch.id)
    comfy.order = comfy.order.filter(id => id !== first.promptId)
    store.updateJob(first.id, { status: 'downloading', output: { filename: '1.mp4', subfolder: '', type: 'output' } })
    fs.writeFileSync(path.join(outputDir, '1.mp4'), 'baixado')
    const download = vi.spyOn(comfy, 'download')
    service.stop()
    service = new ComfyQueueService({ store, createClient: () => comfy })
    service.resumeOnBoot()
    await cycle()
    expect(statuses(batch.id)).toEqual(['done', 'queued'])
    expect(download).not.toHaveBeenCalled()
    expect(comfy.submitted).toHaveLength(2)
  })

  it('recupera o resultado remoto de uma cena cancelada, sem cobrar novo prompt', async () => {
    const { batch } = service.startBatch({ projectId: 'p1', outputDir, scenes: scenes(2) })
    await cycle()
    comfy.finishRunning() // remoto terminou, mas o Atlas ainda não consultou
    await service.cancel(batch.id)
    const before = comfy.submitted.length
    service.retryFailed(batch.id)
    await cycle()
    expect(statuses(batch.id)).toEqual(['done', 'queued'])
    expect(comfy.submitted.slice(before).map(job => job.workflow['340:319'].inputs.value)).toEqual(['Cena 2'])
    expect(fs.existsSync(path.join(outputDir, '1.mp4'))).toBe(true)
  })

  it('preserva um download que termina durante o cancelamento e impede lote concorrente', async () => {
    let release!: () => void
    const barrier = new Promise<void>(resolve => { release = resolve })
    const original = comfy.download.bind(comfy)
    comfy.download = async (file, dest) => { await barrier; return original(file, dest) }
    const { batch } = service.startBatch({ projectId: 'p1', outputDir, scenes: scenes(2) })
    await cycle()
    comfy.finishRunning()
    await service.tick()
    await service.cancel(batch.id)
    expect(() => service.startBatch({ projectId: 'p1', outputDir, scenes: scenes(2) })).toThrow('Aguarde o download')
    release()
    await service.settleDownloads()
    expect(statuses(batch.id)).toEqual(['done', 'canceled'])
    expect(store.listJobs(batch.id)[0].outputPath).toBe(path.join(outputDir, '1.mp4'))
    const before = comfy.submitted.length
    service.startBatch({ projectId: 'p1', outputDir, scenes: scenes(2) })
    await cycle()
    expect(comfy.submitted.slice(before).map(job => job.workflow['340:319'].inputs.value)).toEqual(['Cena 2'])
  })

  it('cancelar no meio do upload não envia prompt ao ComfyUI nem ressuscita o job', async () => {
    let releaseUpload!: () => void
    const uploadBlocked = new Promise<void>((resolve) => {
      releaseUpload = resolve
    })
    const origUpload = comfy.upload.bind(comfy)
    let first = true
    comfy.upload = async (localPath, remoteName) => {
      if (first) {
        first = false
        await uploadBlocked
      }
      return origUpload(localPath, remoteName)
    }

    const { batch } = service.startBatch({ projectId: 'p1', outputDir, scenes: scenes(2) })
    await new Promise((r) => setTimeout(r, 10))
    await service.cancel(batch.id)
    releaseUpload()
    await cycle()

    expect(comfy.submitted).toHaveLength(0)
    expect(store.getBatch(batch.id)?.status).toBe('canceled')
    expect(statuses(batch.id)).toEqual(['canceled', 'canceled'])
  })

  it('pausar no meio do upload volta a cena para pending sem enfileirar na GPU', async () => {
    let releaseUpload!: () => void
    const uploadBlocked = new Promise<void>((resolve) => {
      releaseUpload = resolve
    })
    const origUpload = comfy.upload.bind(comfy)
    let first = true
    comfy.upload = async (localPath, remoteName) => {
      if (first) {
        first = false
        await uploadBlocked
      }
      return origUpload(localPath, remoteName)
    }

    const { batch } = service.startBatch({ projectId: 'p1', outputDir, scenes: scenes(2) })
    await new Promise((r) => setTimeout(r, 10))
    service.pause(batch.id)
    releaseUpload()
    await cycle()

    expect(comfy.submitted).toHaveLength(0)
    expect(store.getBatch(batch.id)?.status).toBe('paused')
    expect(statuses(batch.id)).toEqual(['pending', 'pending'])
  })

  it('limita reenvios quando o ComfyUI perde a mesma cena repetidas vezes (evita loop infinito)', async () => {
    const { batch } = service.startBatch({ projectId: 'p1', outputDir, scenes: scenes(1) })
    await cycle()
    // Simula 4 reinícios consecutivos do pod perdendo o prompt sem histórico
    for (let i = 0; i < 4; i += 1) {
      comfy.order = []
      await cycle()
    }
    const [job] = store.listJobs(batch.id)
    expect(job.status).toBe('error')
    expect(job.error).toContain('limite de tentativas')
    expect(store.getBatch(batch.id)?.status).toBe('done')
  })

  it('executa o mesmo fluxo ponta a ponta quando o usuário seleciona o workflow LTX-2.3 High Quality HQ-A', async () => {
    const hqa = getBuiltInComfyWorkflow('ltx-2.3-hq-a')
    store.config = normalizeComfyConfig({
      baseUrl: 'https://pod-8188.proxy.runpod.net',
      queueSize: 5,
      workflowPreset: 'ltx-2.3-hq-a',
    })
    store.getWorkflow = () => hqa.workflow

    const { batch } = service.startBatch({ projectId: 'p-ltx23-hqa', outputDir, scenes: scenes(2) })
    await cycle()

    expect(comfy.submitted).toHaveLength(2)
    const first = comfy.submitted[0].workflow
    expect(first['269'].inputs.image).toBe(`atlas_${batch.id.slice(0, 8)}_cena-01.png`)
    expect(first['276'].inputs.audio).toBe(`atlas_${batch.id.slice(0, 8)}_cena-01.mp3`)
    expect(first['340:319'].inputs.value).toBe('Cena 1')
    expect(first['340:331'].inputs.value).toBe(22)
    expect(first['340:349'].inputs.value).toBe(false)
    expect(first['340:330'].inputs.value).toBe(1600)
    expect(first['340:324'].inputs.value).toBe(896)
    expect(first['340:316'].class_type).toBe('VAEDecodeTiled')

    comfy.finishRunning('success', '341')
    await cycle()
    comfy.finishRunning('success', '341')
    await cycle()
    await cycle()

    expect(store.getBatch(batch.id)?.status).toBe('done')
    expect(fs.readdirSync(outputDir).sort()).toEqual(['1.mp4', '2.mp4'])
  })

  it('dispara onBatchFinished ao concluir lote em URL manual (já com status done e sem lotes ativos)', async () => {
    const finishedCalls: Array<{ batchId: string; baseUrl: string; managedRunpod: boolean; activeRemaining: number; okCount: number }> = []
    const svc = new ComfyQueueService({
      store,
      createClient: () => comfy,
      onBatchFinished: ({ batch, baseUrl, managedRunpod, okCount }) => {
        finishedCalls.push({
          batchId: batch.id,
          baseUrl,
          managedRunpod,
          activeRemaining: store.activeBatches().length,
          okCount,
        })
      },
    })
    try {
      const { batch } = svc.startBatch({ projectId: 'p-autostop', outputDir, scenes: scenes(1) })
      await svc.tick()
      comfy.finishRunning('success')
      await svc.tick()
      await svc.settleDownloads()
      await svc.tick()

      expect(store.getBatch(batch.id)?.status).toBe('done')
      expect(finishedCalls).toHaveLength(1)
      expect(finishedCalls[0]).toEqual({
        batchId: batch.id,
        baseUrl: 'https://pod-8188.proxy.runpod.net',
        managedRunpod: false,
        activeRemaining: 0,
        okCount: 1,
      })

      // Novo lote cujos arquivos já estão prontos em disco não deve disparar stopPod.
      const reused = svc.startBatch({ projectId: 'p-autostop-reused', outputDir, scenes: scenes(1) })
      expect(reused.batch.status).toBe('done')
      expect(finishedCalls).toHaveLength(1)
    } finally {
      svc.stop()
    }
  })

  describe('trocar a GPU de um lote pausado', () => {
    const OLD = 'https://velha-8188.proxy.runpod.net', NEW = 'https://nova-8188.proxy.runpod.net'
    class PinnedStore extends MemoryStore {
      private setups = new Map<string, ComfyBatchSetup>()
      createBatch(batch: ComfyBatch, jobs: ComfyJob[], setup?: ComfyBatchSetup) {
        super.createBatch(batch, jobs)
        if (setup) this.setups.set(batch.id, setup)
      }
      getBatchSetup(id: string) { return this.setups.get(id) ?? null }
      updateBatchSetup(id: string, setup: ComfyBatchSetup, _auth: string) { this.setups.set(id, setup) }
    }
    let pinned: PinnedStore, old: FakeComfy, fresh: FakeComfy, id: string, now = 0
    const prepare = vi.fn(async () => ({ baseUrl: 'https://auto-8188.proxy.runpod.net', auth: 'x' }))

    beforeEach(async () => {
      prepare.mockClear(); recover.mockReset().mockResolvedValue(null); now = 0
      pinned = new PinnedStore()
      pinned.config = { ...pinned.config, baseUrl: OLD }
      old = new FakeComfy(); fresh = new FakeComfy()
      service.stop()
      service = new ComfyQueueService({
        store: pinned, createClient: (url) => url === OLD ? old : fresh, recoverConnection: () => recover(), now: () => now,
        managedRunpod: { validateStart: () => {}, prepare, release: async () => true, recoverOrphans: async () => {}, maintain: async () => {} },
      })
      id = service.startBatch({ projectId: null, outputDir, scenes: scenes(3), queueSizeLimit: 2 }).batch.id
      await cycle()
      old.finishRunning()
      await cycle(); await cycle()
      service.pause(id)
      pinned.config = { ...pinned.config, baseUrl: NEW }
    })
    const recover = vi.fn(async (): Promise<string | null> => null)
    /** O endereço responde que não há ComfyUI ali: a placa foi desligada. */
    const turnOff = (gpu: FakeComfy) => { gpu.queue = gpu.history = async () => { throw new ComfyUnreachableError('O ComfyUI respondeu 404', 404) } }
    const states = () => pinned.listJobs(id).map((job) => job.status)

    it('placa caída: só as cenas sem vídeo vão para a placa nova', async () => {
      expect(states()).toEqual(['done', 'queued', 'queued'])
      old.online = false
      await service.useCurrentServer(id)
      expect(states()).toEqual(['done', 'pending', 'pending'])
      service.resume(id)
      await cycle()
      expect(pinned.getBatchSetup(id)?.baseUrl).toBe(NEW)
      expect(fresh.submitted).toHaveLength(2)
    })

    it('placa antiga ainda gerando: recusa, para não pagar a mesma cena duas vezes', async () => {
      await expect(service.useCurrentServer(id)).rejects.toThrow(/antiga ainda está/)
      expect(states()).toEqual(['done', 'queued', 'queued'])
      expect(pinned.getBatchSetup(id)?.baseUrl).toBe(OLD)
    })

    it('sem internet para confirmar: mantém o lote como estava', async () => {
      old.online = false; fresh.online = false
      await expect(service.useCurrentServer(id)).rejects.toThrow(/confirmar/)
      expect(states()).toEqual(['done', 'queued', 'queued'])
      expect(pinned.getBatchSetup(id)?.baseUrl).toBe(OLD)
    })

    it('placa nova ainda ligando: o lote já passa para ela e espera, sem erro', async () => {
      turnOff(old); turnOff(fresh)
      await service.useCurrentServer(id)
      expect(pinned.getBatchSetup(id)?.baseUrl).toBe(NEW)
      expect(states()).toEqual(['done', 'pending', 'pending'])
    })

    it('endereço ainda é o da placa caída: Continuar procura outra já ligada', async () => {
      turnOff(old)
      pinned.config = { ...pinned.config, baseUrl: OLD }
      recover.mockImplementation(async () => { pinned.config = { ...pinned.config, baseUrl: NEW }; return NEW })
      await service.useCurrentServer(id)
      expect(pinned.getBatchSetup(id)?.baseUrl).toBe(NEW)
    })

    it('placa cai no meio da geração: depois de 3 minutos continua sozinho em outra já ligada', async () => {
      service.resume(id)
      await cycle()
      turnOff(old)
      recover.mockResolvedValue(NEW)
      await cycle()
      now += 60_000
      await cycle()
      expect(recover).not.toHaveBeenCalled()
      now += 3 * 60_000
      await cycle(); await cycle()
      expect(pinned.getBatch(id)?.status).toBe('running')
      expect(pinned.getBatchSetup(id)?.baseUrl).toBe(NEW)
      expect(fresh.submitted).toHaveLength(2)
    })

    it('internet do computador caiu: espera, sem reenviar as cenas a outra placa', async () => {
      service.resume(id)
      await cycle()
      old.online = false
      recover.mockResolvedValue(NEW)
      await cycle(); now += 10 * 60_000; await cycle()
      expect(recover).not.toHaveBeenCalled()
      expect(pinned.getBatchSetup(id)?.baseUrl).toBe(OLD)
    })

    it('clipe pausado não impede outro clipe sem projeto de gerar; a mesma pasta continua protegida', async () => {
      const other = service.startBatch({ projectId: null, outputDir: path.join(outputDir, 'outro'), scenes: scenes(2) }).batch.id
      await cycle()
      expect(fresh.submitted).toHaveLength(2)
      expect(pinned.getBatch(other)?.status).toBe('running')
      expect(pinned.getBatch(id)?.status).toBe('paused')
      expect(() => service.startBatch({ projectId: null, outputDir, scenes: scenes(1) })).toThrow(/já está gerando/)
    })

    it('na retomada comum, só troca quando a placa do lote caiu', async () => {
      await service.useCurrentServer(id, { onlyIfGone: true })
      expect(pinned.getBatchSetup(id)?.baseUrl).toBe(OLD)
      old.online = false
      await service.useCurrentServer(id, { onlyIfGone: true })
      expect(pinned.getBatchSetup(id)?.baseUrl).toBe(NEW)
    })

    it('passa para a GPU automática, que só é contratada ao retomar', async () => {
      pinned.config = { ...pinned.config, lipsyncRunpodAutomatic: true, workflowPreset: 'ltx-2.3-hq-a' as never }
      old.queue = async () => { throw new ComfyUnreachableError('sem internet') }
      await expect(service.useCurrentServer(id)).rejects.toThrow(/confirmar/)
      turnOff(old)
      await service.useCurrentServer(id)
      expect(prepare).not.toHaveBeenCalled()
      service.resume(id)
      for (let i = 0; i < 3; i += 1) await cycle()
      expect(prepare).toHaveBeenCalledTimes(1)
      expect(fresh.submitted).toHaveLength(2)
    })

    it('GPU automática já apagada volta para a placa informada', async () => {
      pinned.updateBatchSetup(id, { ...pinned.getBatchSetup(id)!, baseUrl: '', managedRunpod: { preset: 'x' as never } }, '')
      await service.useCurrentServer(id)
      expect(pinned.getBatchSetup(id)).toMatchObject({ baseUrl: NEW, managedRunpod: undefined })
    })
  })

  describe('GPU automática que para de responder', () => {
    class ManagedStore extends MemoryStore {
      private setups = new Map<string, ComfyBatchSetup>()
      createBatch(batch: ComfyBatch, jobs: ComfyJob[], setup?: ComfyBatchSetup) {
        super.createBatch(batch, jobs)
        if (setup) this.setups.set(batch.id, setup)
      }
      getBatchSetup(id: string) { return this.setups.get(id) ?? null }
      updateBatchSetup(id: string, setup: ComfyBatchSetup, _auth: string) { this.setups.set(id, setup) }
    }
    let managed: ManagedStore
    let now = 0
    const release = vi.fn(async () => true)

    beforeEach(() => {
      now = 1_000_000
      release.mockReset().mockResolvedValue(true)
      managed = new ManagedStore()
      managed.config = { ...managed.config, lipsyncRunpodAutomatic: true, baseUrl: '' }
      service.stop()
      service = new ComfyQueueService({
        store: managed, createClient: () => comfy, now: () => now,
        managedRunpod: {
          validateStart: () => {}, prepare: async () => ({ baseUrl: 'https://gpu-8188.proxy.runpod.net', auth: 'x' }),
          release, recoverOrphans: async () => {}, maintain: async () => {},
        },
      })
    })

    it('espera uma queda curta, mas apaga a GPU depois de 12 minutos e guarda as cenas que faltam', async () => {
      const { batch } = service.startBatch({ projectId: 'p', outputDir, scenes: scenes(2) })
      for (let i = 0; i < 4; i += 1) await cycle()
      expect(comfy.submitted.length).toBeGreaterThan(0)
      comfy.online = false
      await cycle()
      now += 5 * 60_000
      await cycle()
      expect(release).not.toHaveBeenCalled()
      now += 8 * 60_000
      await cycle()
      expect(release).toHaveBeenCalledWith(batch.id)
      expect(managed.getBatch(batch.id)).toMatchObject({ status: 'paused', lastError: expect.stringContaining('desligada e apagada') })
      expect(managed.listJobs(batch.id).map((job) => job.status)).toEqual(['pending', 'pending'])
    })

    it('sem confirmação da RunPod, não diz que a GPU foi apagada', async () => {
      const { batch } = service.startBatch({ projectId: 'p', outputDir, scenes: scenes(1) })
      for (let i = 0; i < 4; i += 1) await cycle()
      release.mockResolvedValue(false)
      comfy.online = false
      await cycle()
      now += 13 * 60_000
      await cycle()
      expect(release).toHaveBeenCalled()
      expect(managed.getBatch(batch.id)?.status).toBe('running')
    })

    it('apaga a GPU quando um vídeo pronto não consegue ser baixado', async () => {
      const { batch } = service.startBatch({ projectId: 'p', outputDir, scenes: scenes(1) })
      for (let i = 0; i < 4; i += 1) await cycle()
      comfy.download = async () => { throw new Error('download recusado') }
      comfy.finishRunning()
      for (let i = 0; i < 12; i += 1) await cycle()
      expect(release).not.toHaveBeenCalled()
      now += 21 * 60_000
      for (let i = 0; i < 3; i += 1) await cycle()
      expect(release).toHaveBeenCalledWith(batch.id)
      expect(managed.getBatch(batch.id)?.status).toBe('paused')
    })

    it('clipe cuja GPU manual foi apagada só retoma em outra GPU conectada', async () => {
      managed.config = { ...managed.config, lipsyncRunpodAutomatic: false, baseUrl: 'https://velha-8188.proxy.runpod.net' }
      const { batch } = service.startBatch({ projectId: 'p', outputDir, scenes: scenes(1) })
      await cycle()
      comfy.finishRunning('error')
      await cycle()
      await cycle()
      const setup = managed.getBatchSetup(batch.id)!
      managed.updateBatchSetup(batch.id, { ...setup, podReleased: true }, '')
      expect(() => service.retryFailed(batch.id)).toThrow(/já foi apagada/)
      managed.config = { ...managed.config, baseUrl: 'https://nova-8188.proxy.runpod.net' }
      service.retryFailed(batch.id)
      expect(managed.getBatchSetup(batch.id)).toMatchObject({ baseUrl: 'https://nova-8188.proxy.runpod.net', podReleased: undefined })
    })

    it('recusa reenviar para o final da fila quando a GPU já começou a ser encerrada no fim do lote', async () => {
      let unblockRelease: (() => void) | null = null
      release.mockImplementationOnce(() => new Promise<boolean>((resolve) => {
        unblockRelease = () => resolve(true)
      }))
      const { batch } = service.startBatch({ projectId: 'p', outputDir, scenes: scenes(1) })
      for (let i = 0; i < 4; i += 1) await cycle()
      comfy.finishRunning()
      await cycle()
      const closingTick = service.tick()
      await vi.waitFor(() => expect(unblockRelease).not.toBeNull())
      expect(() => service.requeueJobToEnd(batch.id, scenes(1)[0]!)).toThrow(/não está mais rodando/)
      unblockRelease!()
      await closingTick
      expect(managed.getBatch(batch.id)?.status).toBe('done')
    })
  })

  describe('reenvio ao final da fila durante geração em andamento', () => {
    it('recoloca uma cena pronta no final da fila com nova seed, depois das cenas que ainda faltam', async () => {
      store.config = { ...store.config, queueSize: 1 }
      const list = scenes(3)
      const { batch } = service.startBatch({ projectId: null, outputDir, scenes: list, reuseExistingOutputs: false })
      await cycle()
      const firstSeed = store.listJobs(batch.id).find((job) => job.refId === 'ref-1')!.seed
      comfy.finishRunning()
      await cycle()
      expect(store.listJobs(batch.id).find((job) => job.refId === 'ref-1')?.status).toBe('done')
      expect(store.listJobs(batch.id).find((job) => job.refId === 'ref-2')?.status).toBe('queued')
      expect(store.listJobs(batch.id).find((job) => job.refId === 'ref-3')?.status).toBe('pending')

      service.requeueJobToEnd(batch.id, list[0]!)
      const requeued = store.listJobs(batch.id).find((job) => job.refId === 'ref-1')!
      expect(requeued.status).toBe('pending')
      expect(requeued.seed).not.toBe(firstSeed)

      // Cena 2 termina: a próxima a entrar precisa ser a cena 3 (original), não a cena 1 reenviada.
      comfy.finishRunning()
      await cycle()
      expect(store.listJobs(batch.id).find((job) => job.refId === 'ref-3')?.status).toBe('queued')
      expect(store.listJobs(batch.id).find((job) => job.refId === 'ref-1')?.status).toBe('pending')

      // Cena 3 termina: agora sim entra a cena 1 no final da fila.
      comfy.finishRunning()
      await cycle()
      expect(store.listJobs(batch.id).find((job) => job.refId === 'ref-1')?.status).toBe('queued')
      comfy.finishRunning()
      await cycle()
      await cycle()
      expect(store.getBatch(batch.id)?.status).toBe('done')
      expect(store.listJobs(batch.id).every((job) => job.status === 'done')).toBe(true)
    })

    it('aceita adicionar no final da fila uma cena pronta de outro lote e recusa quando pausado, concluído ou já ativa', async () => {
      store.config = { ...store.config, queueSize: 1 }
      const list = scenes(3)
      const { batch } = service.startBatch({ projectId: null, outputDir, scenes: [list[1]!, list[2]!], reuseExistingOutputs: false })
      await cycle()
      // Cena 2 já está ativa no ComfyUI: recusa duplicar.
      expect(() => service.requeueJobToEnd(batch.id, list[1]!)).toThrow(/já está na fila/)
      // Cena 1 não estava neste lote: entra no final, depois da cena 3.
      service.requeueJobToEnd(batch.id, list[0]!)
      comfy.finishRunning()
      await cycle()
      expect(store.listJobs(batch.id).find((job) => job.refId === 'ref-3')?.status).toBe('queued')
      expect(store.listJobs(batch.id).find((job) => job.refId === 'ref-1')?.status).toBe('pending')

      // Pausado: não permite reenviar nem retoma o lote sozinho.
      service.pause(batch.id)
      expect(() => service.requeueJobToEnd(batch.id, list[1]!)).toThrow(/não está mais rodando/)
      expect(store.getBatch(batch.id)?.status).toBe('paused')

      service.resume(batch.id)
      await cycle()
      for (let i = 0; i < 6 && store.getBatch(batch.id)?.status !== 'done'; i += 1) {
        if (comfy.order.length > 0) comfy.finishRunning()
        await cycle()
      }
      expect(store.getBatch(batch.id)?.status).toBe('done')
      expect(() => service.requeueJobToEnd(batch.id, list[0]!)).toThrow(/não está mais rodando/)
    })
  })
})
