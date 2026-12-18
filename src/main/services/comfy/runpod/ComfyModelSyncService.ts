import fs from 'node:fs/promises'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { sqliteComfyStore } from '../comfyStore'
import { RunpodClientV2 } from './RunpodClientV2'
import { RunpodS3Client } from './RunpodS3Client'
import { runpodS3EndpointForDataCenter, type RunpodS3Object } from '../../../../shared/runpodS3'
import type { ModelSyncFile, ModelSyncPlan, ModelSyncStatus, ModelSyncVolume } from '../../../../shared/comfyModelSync'

const CANONICAL = 'runpod-slim/ComfyUI/models/'
const ALTERNATE = 'ComfyUI/models/'
const WEIGHTS = new Set(['.safetensors', '.sft', '.ckpt', '.pt', '.pth', '.bin', '.gguf', '.onnx', '.model', '.engine', '.tflite'])
const CONFIG = new Set(['config.json', 'tokenizer.json', 'tokenizer_config.json', 'vocab.json', 'merges.txt', 'special_tokens_map.json', 'preprocessor_config.json'])
export type LocalModel = { relativePath: string; sizeBytes: number; mtimeMs: number; ino: number; dev: number }
export async function scanLocalModels(root: string): Promise<LocalModel[]> {
  const result: LocalModel[] = []
  async function visit(directory: string, relative: string) {
    for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
      if (entry.name.startsWith('.') || /[\\\\/\x00-\x1f\x7f]/.test(entry.name) || entry.name !== entry.name.trim() || entry.isSymbolicLink()) continue
      const sub = relative ? relative + '/' + entry.name : entry.name
      const absolute = path.join(directory, entry.name)
      const st = await fs.lstat(absolute)
      if (st.isSymbolicLink()) continue
      if (st.isDirectory()) { await visit(absolute, sub); continue }
      if (!st.isFile() || st.size <= 0 || !relative) continue
      if (!WEIGHTS.has(path.extname(entry.name).toLowerCase()) && !CONFIG.has(entry.name.toLowerCase()) && !entry.name.endsWith('.safetensors.index.json')) continue
      result.push({ relativePath: sub, sizeBytes: st.size, mtimeMs: st.mtimeMs, ino: st.ino, dev: st.dev })
      if (result.length > 10000) throw new Error('A pasta excede o limite de 10.000 modelos.')
    }
  }
  await visit(root, '')
  return result.sort((a, b) => a.relativePath.localeCompare(b.relativePath))
}

export function compareModelInventory(local: LocalModel[], remote: RunpodS3Object[], prefix: string): ModelSyncFile[] {
  const sizes = new Map(remote.map(r => [r.key, r.sizeBytes]))
  return local.map(model => {
    const size = sizes.get(prefix + model.relativePath)
    return { relativePath: model.relativePath, sizeBytes: model.sizeBytes,
      status: size === undefined ? 'new' : size === model.sizeBytes ? 'same_size' : 'conflict',
      ...(size !== undefined ? { remoteSizeBytes: size } : {}) }
  })
}

let selectedFolder: string | null = null
let controller: AbortController | null = null
let prepared: { plan: ModelSyncPlan; local: LocalModel[]; client: RunpodS3Client; accountKey: string } | null = null
let state: ModelSyncStatus = { phase: 'idle', plan: null, currentFile: null, completedFiles: 0, transferredBytes: 0, message: null }
export const getModelSyncStatus = () => state

/** Only the native folder dialog can authorize a directory, never an arbitrary renderer-supplied path. */
export async function selectModelSyncFolder(folder: string): Promise<string> {
  if (state.phase === 'planning' || state.phase === 'uploading') throw new Error('Aguarde a operação atual.')
  let chosen = await fs.realpath(folder)
  if (path.basename(chosen).toLowerCase() !== 'models') {
    const candidates = [path.join(chosen, 'models'), path.join(chosen, 'ComfyUI', 'models')]
    let nested: string | undefined
    for (const candidate of candidates) {
      if ((await fs.lstat(candidate).catch(() => null))?.isDirectory()) { nested = candidate; break }
    }
    if (!nested) throw new Error('Selecione a pasta models ou a raiz do ComfyUI.')
    chosen = await fs.realpath(nested)
  }
  if (!(await fs.stat(chosen)).isDirectory()) throw new Error('Pasta inválida.')
  selectedFolder = chosen; prepared = null
  state = { phase: 'idle', plan: null, currentFile: null, completedFiles: 0, transferredBytes: 0, message: null }
  return chosen
}
export async function listModelSyncVolumes(): Promise<ModelSyncVolume[]> {
  const key = sqliteComfyStore.getRunpodApiKey().trim()
  if (!key) throw new Error('Salve a chave API do RunPod nas configurações.')
  const volumes = await new RunpodClientV2({ apiKey: key }).listNetworkVolumes()
  return volumes.filter(v => v.id && runpodS3EndpointForDataCenter(v.dataCenter)).map(v => ({
    id: v.id, name: v.name || v.id, dataCenter: v.dataCenter!.toUpperCase(), size: v.size ?? null,
  }))
}
export async function prepareModelSync(volumeId: string): Promise<ModelSyncPlan> {
  if (!selectedFolder) throw new Error('Escolha a pasta de modelos primeiro.')
  if (state.phase === 'planning' || state.phase === 'uploading') throw new Error('Já existe uma operação em andamento.')
  const root = selectedFolder
  prepared = null
  state = { phase: 'planning', plan: null, currentFile: null, completedFiles: 0, transferredBytes: 0, message: 'Comparando inventários' }
  try {
    const accountKey = sqliteComfyStore.getRunpodApiKey()
    const volume = (await listModelSyncVolumes()).find(v => v.id === volumeId)
    const credentials = sqliteComfyStore.getRunpodS3Credentials()
    if (!volume) throw new Error('Selecione um Network Volume com endpoint S3 disponível.')
    if (!credentials) throw new Error('Salve as credenciais S3 do RunPod antes de comparar.')
    const client = new RunpodS3Client({ volumeId, dataCenterId: volume.dataCenter, credentials, timeoutMs: 10 * 60_000 })
    const [local, primary, legacy] = await Promise.all([scanLocalModels(root), client.listAllObjects(CANONICAL), client.listAllObjects(ALTERNATE)])
    if (!local.length) throw new Error('Nenhum modelo compatível foi encontrado nas subpastas.')
    // Use the Atlas template layout, or reuse the existing legacy layout when it is the only one present.
    const prefix = !primary.length && legacy.length ? ALTERNATE : CANONICAL
    const files = compareModelInventory(local, prefix === CANONICAL ? primary : legacy, prefix)
    const plan: ModelSyncPlan = { id: randomUUID(), localFolder: root, volume, prefix, files,
      uploadBytes: files.filter(f => f.status === 'new').reduce((sum, f) => sum + f.sizeBytes, 0), createdAt: new Date().toISOString() }
    prepared = { plan, local, client, accountKey }
    state = { ...state, phase: 'idle', plan, message: null }
    return plan
  } catch (error) {
    state = { ...state, phase: 'error', message: error instanceof Error ? error.message : 'Falha na comparação.' }
    throw error
  }
}
export async function startModelSync(planId: string): Promise<ModelSyncStatus> {
  if (!prepared || prepared.plan.id !== planId || state.phase === 'planning' || state.phase === 'uploading') throw new Error('Faça uma nova comparação antes de enviar.')
  const job = prepared
  if (job.accountKey !== sqliteComfyStore.getRunpodApiKey()) throw new Error('A conta RunPod mudou. Compare novamente.')
  if (!job.plan.uploadBytes) throw new Error('Não há modelos novos para transferir.')
  prepared = null
  const cancel = new AbortController()
  controller = cancel
  state = { phase: 'uploading', plan: job.plan, currentFile: null, completedFiles: 0, transferredBytes: 0, message: null }
  let total = 0
  try {
    for (const item of job.plan.files.filter(f => f.status === 'new')) {
      cancel.signal.throwIfAborted()
      const local = job.local.find(f => f.relativePath === item.relativePath)!
      const filename = path.join(job.plan.localFolder, ...item.relativePath.split('/'))
      const ensureSafe = async () => {
        const real = await fs.realpath(filename)
        if (real !== filename || !real.startsWith(job.plan.localFolder + path.sep)) throw new Error('O caminho do modelo mudou. Compare novamente.')
        const st = await fs.lstat(filename)
        if (!st.isFile() || st.isSymbolicLink() || st.size !== local.sizeBytes || st.mtimeMs !== local.mtimeMs || st.ino !== local.ino || st.dev !== local.dev) throw new Error('O arquivo local mudou. Compare novamente.')
      }
      await ensureSafe()
      const file = await fs.open(filename, 'r')
      try {
        const validate = async () => {
          await ensureSafe()
          const st = await file.stat()
          if (st.size !== local.sizeBytes || st.mtimeMs !== local.mtimeMs || st.ino !== local.ino || st.dev !== local.dev) throw new Error('O arquivo aberto mudou. Compare novamente.')
        }
        await validate()
        state = { ...state, currentFile: item.relativePath }
        await job.client.uploadModel(job.plan.prefix + item.relativePath, file, item.sizeBytes, cancel.signal,
          bytes => { state = { ...state, transferredBytes: total + bytes } }, validate)
        total += item.sizeBytes
        state = { ...state, transferredBytes: total, completedFiles: state.completedFiles + 1 }
      } finally { await file.close() }
    }
    state = { ...state, phase: 'completed', currentFile: null, message: 'Modelos novos enviados e tamanhos confirmados.' }
  } catch (err) {
    state = { ...state, phase: cancel.signal.aborted ? 'cancelled' : 'error', currentFile: null,
      message: cancel.signal.aborted ? 'Transferência cancelada. Compare novamente para enviar somente o restante.' : err instanceof Error ? err.message : 'Falha na transferência.' }
  } finally { controller = null }
  return state
}
export function cancelModelSync() { controller?.abort() }
