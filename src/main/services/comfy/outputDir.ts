import fs from 'node:fs'
import path from 'node:path'
import {
  COMFY_DOWNLOAD_SUBDIR,
  reservedOutputFileNames,
  uniqueOutputFileName,
  uniqueSceneOutputFileName,
} from '../../../shared/comfy'

const LEGACY_COMFY_SUBDIR = 'comfy'
const LIVE_DIRECTOR_LAYER_A_LABEL_RE = /^A\d{2,}\s*·/i
const LIVE_DIRECTOR_LAYER_B_LABEL_RE = /^B\d{2,}\s*·/i

/**
 * Identifica se o lote sendo disparado é exclusivamente Camada B do Live Director
 * (Áudio 2 sem vocal), que grava em `{pasta}/lipsync-broll` para nunca colidir nem
 * reaproveitar indevidamente os `1.mp4..N.mp4` da Camada A salvos em `{pasta}/lipsync`.
 *
 * `lipSyncRefRepository.setAudio` copia o WAV para `<userData>/lipsync-refs/<uuid>.wav`,
 * removendo o subdiretório original do caminho; por isso a detecção verifica também o
 * prefixo `B01 ·` da fila ativa (e nunca desvia lotes unificados A+B que contêm `A01 ·`).
 */
export function isLiveDirectorLayerBBatch(
  scenes: ReadonlyArray<{ refId: string; audioPath?: string | null }>,
  activeRefs: ReadonlyArray<{ id: string; label?: string | null }>,
): boolean {
  if (scenes.length === 0) return false
  const labelById = new Map<string, string>()
  let hasLayerAInActiveQueue = false
  for (const ref of activeRefs) {
    const trimmed = String(ref.label ?? '').trim()
    if (ref.id) labelById.set(ref.id, trimmed)
    if (LIVE_DIRECTOR_LAYER_A_LABEL_RE.test(trimmed)) hasLayerAInActiveQueue = true
  }
  if (hasLayerAInActiveQueue) return false
  return scenes.every((scene) => {
    const label = labelById.get(scene.refId) ?? ''
    if (LIVE_DIRECTOR_LAYER_B_LABEL_RE.test(label)) return true
    if (LIVE_DIRECTOR_LAYER_A_LABEL_RE.test(label)) return false
    const normalizedAudio = String(scene.audioPath ?? '').replace(/\\/g, '/').toLowerCase()
    return (
      normalizedAudio.includes('/live-director-lipsync/camada-b-audio-2-sem-vocal/') ||
      normalizedAudio.includes('/live-director-audio/layer-b/')
    )
  })
}

function isDirectory(folderPath: string): boolean {
  try {
    return fs.statSync(folderPath).isDirectory()
  } catch {
    return false
  }
}

/** `{pasta vinculada}/lipsync`. Nunca a raiz da música, nunca outro disco. */
export function resolveComfyDownloadDir(projectFolderPath: string | null | undefined): string | null {
  const folder = projectFolderPath?.trim()
  if (!folder) return null
  return path.join(path.resolve(folder), COMFY_DOWNLOAD_SUBDIR)
}

/** Cria `{pasta vinculada}/lipsync` se a pasta do projeto existir. */
export function ensureComfyDownloadDir(projectFolderPath: string | null | undefined): string | null {
  const folder = projectFolderPath?.trim()
  if (!folder) return null
  const parent = path.resolve(folder)
  if (!isDirectory(parent)) return null
  const dest = path.join(parent, COMFY_DOWNLOAD_SUBDIR)
  fs.mkdirSync(dest, { recursive: true })
  return dest
}

/**
 * Destino efetivo do vídeo. Com pasta vinculada, usa só `{pasta}/lipsync`.
 * Lotes antigos na raiz ou em `Comfy/` passam para `lipsync/`.
 */
export function coerceComfyDownloadDir(
  storedOutputDir: string,
  projectFolderPath: string | null | undefined,
): string {
  const linked = resolveComfyDownloadDir(projectFolderPath)
  if (linked) return linked
  const stored = storedOutputDir.trim() ? path.resolve(storedOutputDir) : ''
  if (!stored) return stored
  const base = path.basename(stored).toLowerCase()
  if (base === COMFY_DOWNLOAD_SUBDIR) return stored
  if (base === LEGACY_COMFY_SUBDIR) return path.join(path.dirname(stored), COMFY_DOWNLOAD_SUBDIR)
  return path.join(stored, COMFY_DOWNLOAD_SUBDIR)
}

function namesInFolder(dir: string): string[] {
  try {
    return fs.readdirSync(dir)
  } catch {
    return []
  }
}

/** Destino livre na pasta lipsync. Se `1.mp4` já existe, grava `1 1.mp4`, `1 2.mp4`… */
export function uniqueLipsyncVideoPath(dir: string, sceneNumber: number, ext = '.mp4', downloading: Iterable<string> = []): string {
  fs.mkdirSync(dir, { recursive: true })
  return path.join(dir, uniqueSceneOutputFileName(sceneNumber, ext, [...reservedOutputFileNames(namesInFolder(dir)), ...downloading]))
}

/** Inventário dos arquivos finalizados na pasta LipSync do próprio projeto.
 * Nunca inclui .part, arquivos vazios, diretórios nem links. Erro de leitura não é fila vazia.
 */
export function readSavedLipsyncVideos(dir: string): Map<number, string> {
  const found = new Map<number, string>()
  if (!dir.trim()) return found
  let entries: fs.Dirent[]
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return found
    throw error
  }
  entries.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
  for (const entry of entries) {
    if (!entry.isFile()) continue
    const match = /^(\d+)(?: [1-9]\d*)?\.(?:mp4|webm|mov|mkv|avi)$/i.exec(entry.name)
    if (!match) continue
    const number = Number(match[1])
    if (!Number.isSafeInteger(number) || number < 1 || found.has(number)) continue
    const file = path.join(dir, entry.name)
    try {
      const stat = fs.lstatSync(file)
      if (stat.isFile() && stat.size > 0) found.set(number, file)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
  }
  return found
}

/** Nunca devolve um caminho que já tem arquivo. Se o destino está ocupado, coloca 1, 2, 3 no final. */
export function uniqueExistingVideoPath(destPath: string): string {
  const dir = path.dirname(destPath)
  const ext = path.extname(destPath)
  const stem = path.basename(destPath, ext)
  fs.mkdirSync(dir, { recursive: true })
  return path.join(dir, uniqueOutputFileName(stem, ext, reservedOutputFileNames(namesInFolder(dir))))
}
