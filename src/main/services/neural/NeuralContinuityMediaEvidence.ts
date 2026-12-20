import fs from 'node:fs/promises'
import { constants, type Stats } from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { performance } from 'node:perf_hooks'
import { editorAssetKindFromPath } from '../../../shared/editor/types'
import { hasDangerousPathSyntax, isPathInsideCanonicalRoot } from '../security/networkAndPathGuards'

/** Read-only evidence of bounded managed files, never an external-effect receipt.
 * Only the aggregate digest and counts are persisted; no path, bytes or frame. */
export interface NeuralMediaEvidence {
  status: 'captured' | 'empty' | 'unavailable'
  assetCount: number
  digest?: string
}
interface Asset { id: unknown; kind: unknown; source_path: unknown }
const MAX_ASSETS = 64
const MAX_FILE = 64 * 1024 * 1024
const MAX_TOTAL = 256 * 1024 * 1024
const stamp = (s: Stats) => [s.dev, s.ino, s.size, s.mtimeMs, s.ctimeMs, s.nlink].join(':')
let takingSnapshot = false

/** One bounded asynchronous operation at a time. No external paths/links, no
 * whole-file allocation, no reads of temporary or unregistered assets. A partial
 * inventory is never called captured. shouldContinue rechecks the caller's
 * canonical authorization and checkpoint; errors fail closed. */
export async function captureNeuralContinuityMedia(
  editorRoot: string, projectId: string, assets: readonly Asset[],
  shouldContinue: () => boolean | Promise<boolean>,
): Promise<NeuralMediaEvidence> {
  const unavailable: NeuralMediaEvidence = { status: 'unavailable', assetCount: assets.length }
  if (takingSnapshot || assets.length > MAX_ASSETS) return unavailable
  takingSnapshot = true
  const deadline = performance.now() + 10_000
  const check = async () => {
    if (performance.now() > deadline || !(await shouldContinue())) throw new Error('Checkpoint alterado ou limite excedido.')
  }
  try {
    await check()
    if (!assets.length) return { status: 'empty', assetCount: 0 }
    if (!/^[a-zA-Z0-9_-]{1,96}$/.test(projectId) || !path.isAbsolute(editorRoot) || hasDangerousPathSyntax(editorRoot)) return unavailable
    const requestedRoot = path.join(editorRoot, projectId)
    // Reject nonmanaged paths lexically before probing any individual asset.
    const ids = new Set<string>()
    for (const asset of assets) {
      if (typeof asset.id !== 'string' || !asset.id || ids.has(asset.id) ||
          typeof asset.source_path !== 'string' || !path.isAbsolute(asset.source_path) ||
          hasDangerousPathSyntax(asset.source_path) || editorAssetKindFromPath(asset.source_path) !== asset.kind ||
          !editorAssetKindFromPath(asset.source_path) || !isPathInsideCanonicalRoot(asset.source_path, requestedRoot) ||
          path.resolve(asset.source_path) === requestedRoot) return unavailable
      ids.add(asset.id)
    }
    if ((await fs.lstat(editorRoot)).isSymbolicLink() || (await fs.lstat(requestedRoot)).isSymbolicLink()) return unavailable
    const base = await fs.realpath(editorRoot), root = await fs.realpath(requestedRoot)
    if (hasDangerousPathSyntax(base) || hasDangerousPathSyntax(root) || path.relative(path.join(base, projectId), root) !== '') return unavailable

    async function resolveManaged(source: string) {
      let cursor = requestedRoot
      for (const part of path.relative(requestedRoot, source).split(path.sep).filter(Boolean)) {
        cursor = path.join(cursor, part)
        const stat = await fs.lstat(cursor)
        if (stat.isSymbolicLink()) throw new Error('Vínculo não autorizado.')
      }
      const resolved = await fs.realpath(source)
      if (hasDangerousPathSyntax(resolved) || !isPathInsideCanonicalRoot(resolved, root) || resolved === root) throw new Error('Arquivo fora do projeto.')
      return resolved
    }

    let total = 0
    const records: { id: string; source: string; resolved: string; stamp: string; digest: string }[] = []
    const buffer = Buffer.alloc(4 * 1024 * 1024)
    for (const asset of assets) {
      await check()
      const source = path.resolve(asset.source_path as string)
      const resolved = await resolveManaged(source)
      // Reject non-regular files and cross-project hard links before opening.
      const listed = await fs.lstat(resolved)
      if (!listed.isFile() || listed.nlink !== 1 || listed.size <= 0 || listed.size > MAX_FILE || total + listed.size > MAX_TOTAL) return unavailable
      await check()
      const handle = await fs.open(resolved, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0))
      try {
        const before = await handle.stat()
        if (stamp(before) !== stamp(listed) || !before.isFile()) return unavailable
        const hash = createHash('sha256')
        let offset = 0
        while (offset < before.size) {
          await check()
          const { bytesRead } = await handle.read(buffer, 0, Math.min(buffer.length, before.size - offset), offset)
          if (!bytesRead) return unavailable
          hash.update(buffer.subarray(0, bytesRead)); offset += bytesRead
        }
        if (stamp(await handle.stat()) !== stamp(before) || stamp(await fs.lstat(resolved)) !== stamp(before)) return unavailable
        records.push({ id: asset.id as string, source, resolved, stamp: stamp(before), digest: hash.digest('hex') })
        total += before.size
      } finally { await handle.close() }
    }
    // A previous file may have changed while hashing a subsequent one.
    for (const item of records) {
      await check()
      if (await resolveManaged(item.source) !== item.resolved || stamp(await fs.lstat(item.resolved)) !== item.stamp) return unavailable
    }
    await check()
    const digest = createHash('sha256').update(JSON.stringify(records.map(r => [r.id, r.digest]).sort(([a], [b]) => a! < b! ? -1 : a! > b! ? 1 : 0))).digest('hex')
    return { status: 'captured', assetCount: records.length, digest }
  } catch {
    return unavailable
  } finally { takingSnapshot = false }
}
