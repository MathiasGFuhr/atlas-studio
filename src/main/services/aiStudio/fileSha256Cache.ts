import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

/**
 * SHA-256 de arquivos de referência com cache por (tamanho, mtime, ctime).
 *
 * A conferência de integridade das imagens (referências e ingredientes do Flow) relia e recalculava o hash de
 * cada PNG a cada cena e a cada atualização da tela — centenas de leituras de vários MB no processo principal,
 * o que travava o Atlas inteiro por segundos (aba "Criar no Flow"). Um arquivo alterado muda tamanho, mtime ou
 * ctime, então o hash é recalculado sempre que o conteúdo pode ter mudado; do contrário reaproveita o anterior.
 */
type Entry = { size: number; mtimeMs: number; ctimeMs: number; sha256: string }

const MAX_ENTRIES = 4_000
const cache = new Map<string, Entry>()

export function sha256OfFileCached(filePath: string): { sha256: string; size: number } {
  const key = path.resolve(filePath)
  const st = fs.statSync(key)
  const hit = cache.get(key)
  if (hit && hit.size === st.size && hit.mtimeMs === st.mtimeMs && hit.ctimeMs === st.ctimeMs) {
    return { sha256: hit.sha256, size: hit.size }
  }
  const buf = fs.readFileSync(key)
  const sha256 = crypto.createHash('sha256').update(buf).digest('hex')
  cache.delete(key)
  cache.set(key, { size: buf.length, mtimeMs: st.mtimeMs, ctimeMs: st.ctimeMs, sha256 })
  if (cache.size > MAX_ENTRIES) cache.delete(cache.keys().next().value as string)
  return { sha256, size: buf.length }
}

export function clearFileSha256CacheForTest(): void {
  cache.clear()
}
