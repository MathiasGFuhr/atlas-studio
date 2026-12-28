import path from 'node:path'
import { runFfmpegResult } from '../audio/ffmpeg'
import { logger } from '../logging/logger'
import { formatDuration, type EditorAsset, type EditorClip } from '../../../shared/editor/types'

type CheckedAsset = Pick<EditorAsset, 'id' | 'name' | 'kind' | 'sourcePath'>
type MediaState = 'ok' | 'corrupted'

const PARALLEL_CHECKS = 4
const MAX_LISTED = 3
const MAX_NAME_LENGTH = 22
/** Vídeos de cena: `23.mp4` (LipSync) ou `23-<uuid>.mp4` (Atlas Preview). */
const SCENE_FILE = /^0*(\d{1,3})(?:-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})?\.[a-z0-9]+$/i

/**
 * Decodifica só o primeiro quadro (ou bloco de áudio). Ler o cabeçalho não basta: depois de uma queda
 * do PC o arquivo pode manter o tamanho e o índice, com o conteúdo zerado.
 */
async function decodeStart(asset: CheckedAsset): Promise<MediaState> {
  const stream = asset.kind === 'audio' ? 'a' : 'v'
  const result = await runFfmpegResult(
    ['-v', 'error', '-i', asset.sourcePath, '-map', `0:${stream}:0`, `-frames:${stream}`, '1', '-f', 'framecrc', '-'],
    { timeoutMs: 30_000, allowNonZero: true, timeoutMessage: 'O FFmpeg demorou demais para conferir a mídia.' },
  )
  if (/^\d+,/m.test(result.stdout)) return 'ok'
  if (/permission denied/i.test(result.stderr)) throw new Error('Sem permissão para ler o arquivo.')
  return 'corrupted'
}

function mediaLabel(asset: CheckedAsset, start: number | undefined): string {
  const scene = asset.kind === 'video' ? SCENE_FILE.exec(asset.name)?.[1] : undefined
  const ext = path.extname(asset.name)
  const name = scene
    ? `cena ${scene}`
    : asset.name.length > MAX_NAME_LENGTH
      ? `${asset.name.slice(0, MAX_NAME_LENGTH - ext.length - 1).trimEnd()}…${ext}`
      : asset.name
  return start == null ? name : `${name} (${formatDuration(Math.floor(start))})`
}

/**
 * Barra a exportação quando uma mídia da timeline está corrompida, dizendo qual cena é e onde fica.
 * Uma só já derruba o FFmpeg inteiro. Se a própria checagem falhar, a exportação segue.
 */
export async function assertEditorMediaReadable(
  assets: CheckedAsset[],
  clips: Array<Pick<EditorClip, 'assetId' | 'start'>>,
  check: (asset: CheckedAsset) => Promise<MediaState> = decodeStart,
): Promise<void> {
  const corrupted: CheckedAsset[] = []
  const pending = [...assets]
  await Promise.all(
    Array.from({ length: Math.min(PARALLEL_CHECKS, assets.length) }, async () => {
      for (let asset = pending.shift(); asset; asset = pending.shift()) {
        try {
          if ((await check(asset)) === 'corrupted') corrupted.push(asset)
        } catch (error) {
          logger.warn('editor.export.media_check_failed', {
            assetId: asset.id,
            error: error instanceof Error ? error.message : String(error),
          })
        }
      }
    }),
  )
  if (corrupted.length === 0) return

  const startOf = (asset: CheckedAsset) => {
    const starts = clips.filter((clip) => clip.assetId === asset.id).map((clip) => clip.start)
    return starts.length > 0 ? Math.min(...starts) : undefined
  }
  const found = corrupted
    .map((asset) => ({ asset, start: startOf(asset) }))
    .sort((a, b) => (a.start ?? Infinity) - (b.start ?? Infinity) || a.asset.name.localeCompare(b.asset.name))
  logger.error('editor.export.media_corrupted', {
    files: found.map(({ asset, start }) => ({ assetId: asset.id, start, sourcePath: asset.sourcePath })),
  })
  const labels = found.slice(0, MAX_LISTED).map(({ asset, start }) => mediaLabel(asset, start)).join(', ')
  // Até 180 caracteres: acima disso o aviso da tela corta o texto (`toUserFacingError`).
  throw new Error(
    found.length === 1
      ? `Mídia corrompida: ${labels}. O arquivo está danificado e não abre. Refaça ou remova esse clipe antes de exportar.`
      : `${found.length} mídias corrompidas: ${labels}${found.length > MAX_LISTED ? ` e mais ${found.length - MAX_LISTED}` : ''}. Refaça ou remova esses clipes antes de exportar.`,
  )
}
