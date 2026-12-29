import fs from 'node:fs'
import path from 'node:path'

export type PathMove = { from: string; to: string }

const recent: PathMove[] = []
export function rememberMoves(moves: readonly PathMove[]): void {
  recent.push(...moves)
}

/** Telas abertas ainda guardam o caminho de antes da mudança de pasta. Vale até fechar o app. */
export function movedPath(file: string): string {
  const full = path.resolve(file)
  // Um projeto novo pode ter voltado a usar o mesmo nome de pasta.
  if (!recent.length || fs.existsSync(full)) return full
  return recent.reduce((current, { from, to }) => {
    const inside = current.toLowerCase() === from.toLowerCase() || current.toLowerCase().startsWith(from.toLowerCase() + path.sep)
    return inside ? to + current.slice(from.length) : current
  }, full)
}
