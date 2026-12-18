import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

const VIDEO_EXTENSIONS = new Set(['.mp4', '.webm', '.mov', '.m4v', '.avi', '.mkv'])

/** Publish a complete file without ever replacing a take, even from another batch. */
export function publishGeneratedFlowVideo(input: {
  source: string
  folder: string
  sceneNumber: number
  version: number
}): string {
  if (!Number.isSafeInteger(input.sceneNumber) || input.sceneNumber < 1) throw new Error('Número de cena inválido.')
  const stat = fs.statSync(input.source)
  const ext = path.extname(input.source).toLowerCase()
  if (!stat.isFile() || stat.size === 0 || !VIDEO_EXTENSIONS.has(ext)) throw new Error('Arquivo de vídeo inválido.')
  fs.mkdirSync(input.folder, { recursive: true })
  const staging = path.join(input.folder, `.atlas-video-${randomUUID()}.part`)
  // The partial file is never visible as a numbered video.
  fs.copyFileSync(input.source, staging, fs.constants.COPYFILE_EXCL)
  try {
    let version = Math.max(1, Math.floor(input.version) || 1)
    for (;;) {
      const name = version === 1 ? String(input.sceneNumber) : `${input.sceneNumber}-v${version}`
      const dest = path.join(input.folder, name + ext)
      // Do not reuse the same scene/version across different video formats.
      if (fs.readdirSync(input.folder).some(file => path.parse(file).name === name && VIDEO_EXTENSIONS.has(path.extname(file).toLowerCase()))) {
        version++
        continue
      }
      try {
        try { fs.linkSync(staging, dest) }
        catch (error) {
          if (!['EPERM', 'ENOSYS', 'ENOTSUP', 'EOPNOTSUPP', 'EXDEV'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error
          fs.copyFileSync(staging, dest, fs.constants.COPYFILE_EXCL)
        }
        return dest
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
        version++
      }
    }
  } finally {
    fs.rmSync(staging, { force: true })
  }
}

export function isLegacyNestedFlowVideo(filePath: string, projectRoot: string): boolean {
  const relative = path.relative(path.resolve(projectRoot, 'flow-videos'), path.resolve(filePath))
  const parts = relative.split(path.sep)
  return parts.length === 3 && /^lote-[a-z0-9-]+$/i.test(parts[0]!) &&
    /^cena-\d+$/i.test(parts[1]!) && VIDEO_EXTENSIONS.has(path.extname(parts[2]!).toLowerCase())
}
