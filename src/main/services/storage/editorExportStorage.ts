import fs from 'node:fs'
import path from 'node:path'

/** Pasta de entrega dos vídeos do Editor; não confundir com Shorts ou com diretórios internos de prévia. */
export const EDITOR_EXPORT_FOLDER_NAME = 'Exportação'

export function ensureEditorExportDirectory(projectRoot: string): string {
  const directory = path.join(path.resolve(projectRoot), EDITOR_EXPORT_FOLDER_NAME)
  fs.mkdirSync(directory, { recursive: true })
  return directory
}

/** O caminho explícito legado escolhe somente o nome do arquivo, nunca o diretório. */
export function editorExportFileName(
  defaultStem: string,
  extension: 'mp4' | 'mov' | 'json',
  requestedPath?: string | null,
): string {
  const requestedStem = typeof requestedPath === 'string' && requestedPath.trim()
    ? path.win32.parse(requestedPath.trim()).name
    : ''
  const clean = (name: string) => name
    // eslint-disable-next-line no-control-regex
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 140)
    .replace(/[. ]+$/g, '')
  let stem = clean(requestedStem) || clean(defaultStem) || 'video'
  if (/^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(stem)) stem = '_' + stem
  return stem + '.' + extension
}

const reserved = new Set<string>()
const held = new Map<symbol, string>()

/** Enquanto houver gravação na pasta do projeto, ela não pode mudar de lugar. Chame o retorno ao terminar. */
export function holdDeliveryFolder(folder: string): () => void {
  const key = Symbol('entrega')
  held.set(key, path.resolve(folder).toLowerCase())
  return () => { held.delete(key) }
}

export function isDeliveringInto(folder: string): boolean {
  const root = path.resolve(folder).toLowerCase()
  return [...reserved, ...held.values()].some((target) => target === root || target.startsWith(root + path.sep))
}

/** Reserva nomes também entre exportações concorrentes; nunca escolhe um arquivo já existente. */
export function reserveDeliveryPath(folder: string, fileName: string): { filePath: string; release: () => void } {
  if (!fileName || fileName === '.' || fileName === '..' || /[/\\]/.test(fileName)) {
    throw new Error('Nome de arquivo de exportação inválido.')
  }
  const ext = path.extname(fileName), stem = path.basename(fileName, ext)
  for (let n = 1; n < 10_000; n++) {
    const filePath = path.join(folder, n === 1 ? fileName : stem + ' - v' + n + ext)
    const key = path.resolve(filePath).toLowerCase()
    if (fs.existsSync(filePath) || reserved.has(key)) continue
    reserved.add(key)
    return { filePath, release: () => { reserved.delete(key) } }
  }
  throw new Error('Não foi possível reservar nome para a exportação.')
}
