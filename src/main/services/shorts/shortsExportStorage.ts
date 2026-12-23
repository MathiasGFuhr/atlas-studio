import fs from 'node:fs'
import path from 'node:path'
import type { Project } from '../../../shared/types'
import type { ShortsJob } from '../../../shared/shorts'
import { sourceFileStem } from '../../../shared/shortsProjectIdentity'

export const SHORTS_FOLDER_NAME = 'Shorts'

function existingDirectory(value?: string | null): string | null {
  if (!value?.trim()) return null
  const directory = path.resolve(value)
  try {
    return fs.statSync(directory).isDirectory() ? directory : null
  } catch {
    return null
  }
}

/** O projeto vinculado é autoritativo. Em um job avulso, reutiliza a pasta já escolhida para outros cortes. */
export function resolveShortsExportRoot(
  job: Pick<ShortsJob, 'clips'>,
  project: Pick<Project, 'projectFolderPath'> | null,
): string | null {
  if (project) return existingDirectory(project.projectFolderPath)
  const roots = new Set<string>()
  for (const clip of job.clips) {
    if (!clip.exportedPath) continue
    const directory = path.dirname(clip.exportedPath)
    if (path.basename(directory).toLowerCase() !== SHORTS_FOLDER_NAME.toLowerCase()) continue
    const root = existingDirectory(path.dirname(directory))
    if (root) roots.add(root)
  }
  return roots.size === 1 ? [...roots][0] : null
}

/** Renderiza numa pasta temporária única, mantendo o arquivo final invisível até o FFmpeg concluir. */
export function prepareShortsExport(root: string) {
  const projectRoot = existingDirectory(root)
  if (!projectRoot) throw new Error('A pasta do projeto não está disponível.')
  const directory = path.join(projectRoot, SHORTS_FOLDER_NAME)
  fs.mkdirSync(directory, { recursive: true })
  const workDir = fs.mkdtempSync(path.join(directory, '.atlas-shorts-'))
  return { directory, workDir, renderedPath: path.join(workDir, 'short.mp4') }
}

/** Uma nova exportação nunca sobrescreve os arquivos anteriores, inclusive em exportações simultâneas. */
export async function commitShortsExport(
  renderedPath: string,
  directory: string,
  sourceName: string,
  clipIndex: number,
  names: readonly string[] = [],
): Promise<string> {
  if (!Number.isSafeInteger(clipIndex) || clipIndex < 1) throw new Error('Número do Short inválido.')
  // A origem pode ter vindo de outro sistema operacional; mantém o nome utilizável no Windows.
  // eslint-disable-next-line no-control-regex
  const stem = sourceFileStem(sourceName).replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ').trim().slice(0, 120).replace(/[. ]+$/g, '') || 'Video'
  for (let version = 1; version <= 9999; version++) {
    const suffix = version === 1 ? '' : `-v${version}`
    // Um verso do trecho dá nome ao arquivo; sem letra, vale o nome do vídeo de origem.
    const name = names.length ? names[version - 1] ?? `${names[0]} ${version - names.length + 1}` : `${stem}-short-${clipIndex}${suffix}`
    const target = path.join(directory, `${name}.mp4`)
    // Um hard link no mesmo volume torna o arquivo concluído visível sem nova cópia.
    // FAT/exFAT e alguns compartilhamentos não suportam links; a cópia exclusiva é o fallback.
    try {
      await fs.promises.link(renderedPath, target)
      return target
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code === 'EEXIST') continue
      if (!['EPERM', 'EACCES', 'ENOTSUP', 'EOPNOTSUPP', 'ENOSYS', 'EXDEV', 'EINVAL', 'EMLINK'].includes(code ?? '')) throw error
    }
    try {
      await fs.promises.copyFile(renderedPath, target, fs.constants.COPYFILE_EXCL)
      return target
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    }
  }
  throw new Error('Não foi possível encontrar um nome disponível para o Short.')
}
