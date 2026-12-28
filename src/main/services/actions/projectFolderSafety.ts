import path from 'node:path'

/** Por que a pasta vinculada não pode ser apagada inteira; null quando pode. */
export function unsafeProjectFolderReason(folder: string, context: { home: string; sharedWith: string | null }): string | null {
  const key = (value: string) => path.resolve(value).toLowerCase()
  const target = key(folder)
  const general = [context.home, ...['Downloads', 'Documents', 'Desktop', 'Music', 'Videos', 'Pictures'].map((name) => path.join(context.home, name))].map(key)
  const containsHome = key(context.home).startsWith(target.endsWith(path.sep) ? target : target + path.sep)
  if (general.includes(target) || containsHome || path.parse(target).root === target) {
    return 'A pasta vinculada é uma pasta geral do computador, com arquivos que não são deste projeto. Nada foi apagado.'
  }
  if (context.sharedWith) return `A pasta também é usada pelo projeto "${context.sharedWith}". Nada foi apagado.`
  return null
}
