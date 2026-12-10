import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { getUserDataPath } from '../../paths'
import { runFfmpeg } from '../audio/ffmpeg'
import { logger } from '../logging/logger'

/**
 * Tamanhos aceitos em `atlas-media://...&w=` — valor do lado MENOR da imagem, para o recorte
 * `object-cover` continuar nítido em quadros retrato ou paisagem. Lista fechada: evita gerar
 * um arquivo por tamanho arbitrário.
 */
export const THUMB_WIDTHS = [360, 1080] as const
export type ThumbWidth = (typeof THUMB_WIDTHS)[number]

const MAX_ACCEPTED_THUMB_REQUEST_WIDTH = 1920
const SMALL_THUMB_BUCKET_MAX = 480
const MAX_PARALLEL = 3
const MAX_CACHED_FILES = 1200
const PRUNE_TO = 900

const pending = new Map<string, Promise<string | null>>()
const queue: Array<() => void> = []
let running = 0
let generatedSincePrune = 0
let pruneInFlight = false

/**
 * Converte qualquer largura solicitada pela UI (`1..1920`) para um dos tamanhos fechados em cache
 * (`360` ou `1080`), evitando tanto explosão de arquivos em disco quanto fallback silencioso para
 * imagens 4K originais em cards/miniaturas. Valores inválidos ou `> 1920` retornam `null`.
 */
export function parseThumbWidth(value: string | null): ThumbWidth | null {
  if (value == null || value.trim() === '') return null
  const width = Number(value)
  if (!Number.isFinite(width) || width <= 0 || width > MAX_ACCEPTED_THUMB_REQUEST_WIDTH) {
    return null
  }
  return width <= SMALL_THUMB_BUCKET_MAX ? 360 : 1080
}

function thumbsDir(): string {
  return path.join(getUserDataPath(), 'image-thumbs')
}

function thumbPath(source: string, stats: fs.Stats, width: number): string {
  const key = crypto
    .createHash('sha1')
    .update(`${source.toLowerCase()}|${Math.trunc(stats.mtimeMs)}|${stats.size}|${width}`)
    .digest('hex')
  // PNG/WebP podem ter transparência; JPEG viraria fundo preto.
  const ext = /\.(png|webp|gif)$/i.test(source) ? '.png' : '.jpg'
  return path.join(thumbsDir(), `${key}${ext}`)
}

function withSlot<T>(task: () => Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const start = () => {
      running += 1
      task()
        .then(resolve, reject)
        .finally(() => {
          running -= 1
          queue.shift()?.()
        })
    }
    if (running < MAX_PARALLEL) start()
    else queue.push(start)
  })
}

function pruneCache() {
  generatedSincePrune = 0
  if (pruneInFlight) return
  pruneInFlight = true
  void (async () => {
    try {
      const dir = thumbsDir()
      const names = await fs.promises.readdir(dir)
      if (names.length <= MAX_CACHED_FILES) return
      const files: Array<{ full: string; mtime: number }> = []
      for (const name of names) {
        const full = path.join(dir, name)
        try {
          const st = await fs.promises.stat(full)
          files.push({ full, mtime: st.mtimeMs })
        } catch {
          /* arquivo removido concorrentemente */
        }
      }
      if (files.length <= MAX_CACHED_FILES) return
      files.sort((a, b) => a.mtime - b.mtime)
      for (const file of files.slice(0, files.length - PRUNE_TO)) {
        await fs.promises.rm(file.full, { force: true }).catch(() => undefined)
      }
    } catch (error) {
      logger.warn('thumbs.prune_failed', { error: error instanceof Error ? error.message : String(error) })
    } finally {
      pruneInFlight = false
    }
  })()
}

async function generate(source: string, target: string, width: number): Promise<string | null> {
  const tmp = target.replace(/(\.\w+)$/, `.tmp$1`)
  try {
    fs.mkdirSync(path.dirname(target), { recursive: true })
    await runFfmpeg(
      [
        '-hide_banner',
        '-loglevel',
        'error',
        '-y',
        '-i',
        source,
        '-vf',
        `scale='if(gt(iw,ih),-2,min(${width},iw))':'if(gt(iw,ih),min(${width},ih),-2)'`,
        '-frames:v',
        '1',
        '-q:v',
        '3',
        tmp,
      ],
      30_000,
    )
    fs.renameSync(tmp, target)
    generatedSincePrune += 1
    if (generatedSincePrune >= 50) pruneCache()
    return target
  } catch (error) {
    try {
      fs.rmSync(tmp, { force: true })
    } catch {
      /* ignore cleanup errors */
    }
    logger.warn('thumbs.generate_failed', {
      source,
      error: error instanceof Error ? error.message : String(error),
    })
    return null
  }
}

/** Gera as miniaturas em segundo plano logo após importar a imagem, antes da tela pedir. */
export function warmImageThumbnails(source: string | null | undefined) {
  if (!source?.trim()) return
  let stats: fs.Stats
  try {
    stats = fs.statSync(source)
  } catch {
    return
  }
  if (!stats.isFile()) return
  for (const width of THUMB_WIDTHS) void getImageThumbnail(path.resolve(source), stats, width)
}

/**
 * Caminho de uma miniatura em cache (gerada pelo ffmpeg fora do processo principal).
 * Retorna null se não der para gerar; quem chama serve o original.
 */
export function getImageThumbnail(source: string, stats: fs.Stats, width: ThumbWidth): Promise<string | null> {
  const target = thumbPath(source, stats, width)
  if (fs.existsSync(target)) return Promise.resolve(target)
  const inFlight = pending.get(target)
  if (inFlight) return inFlight
  const job = withSlot(() => generate(source, target, width)).finally(() => pending.delete(target))
  pending.set(target, job)
  return job
}
