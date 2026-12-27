import fs from 'node:fs'
import path from 'node:path'
import { swapSceneTake } from '../../../shared/editor/swapSceneTake'
import type { EditorTimeline } from '../../../shared/editor/types'

/** Um arquivo de vídeo gerado para a cena: `4.mp4`, `4 1.mp4`, `4 2.mp4`… */
export interface SceneTakeFile { path: string; createdAtMs: number }

export function listSceneTakeFiles(dir: string, sceneNumber: number): SceneTakeFile[] {
  if (!dir || !fs.existsSync(dir)) return []
  const name = new RegExp(`^${Math.floor(sceneNumber)}(?: [1-9]\\d*)?\\.(?:mp4|webm|mov|mkv)$`, 'i')
  return fs.readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && name.test(entry.name))
    .flatMap((entry) => {
      const file = path.join(dir, entry.name)
      const stat = fs.statSync(file)
      return stat.size > 0 ? [{ path: file, createdAtMs: stat.mtimeMs }] : []
    })
    .sort((a, b) => a.createdAtMs - b.createdAtMs || a.path.localeCompare(b.path, undefined, { numeric: true }))
}

/** O take escolhido pela pessoa; sem escolha (ou arquivo apagado), o mais novo. */
export function activeSceneTake(takes: readonly SceneTakeFile[], chosen: string | null | undefined): string | null {
  const wanted = chosen ? path.resolve(chosen) : null
  return takes.find((take) => path.resolve(take.path) === wanted)?.path ?? takes.at(-1)?.path ?? null
}

const fileKey = (file: string) => path.resolve(file).toLowerCase()

/**
 * Um take que acabou de baixar, para uma cena que já está na timeline: substitui o anterior
 * no mesmo lugar, a menos que a pessoa tenha escolhido outro. null = cena ainda sem clipe.
 */
export function placeNewSceneTake(
  timeline: EditorTimeline,
  input: {
    assets: ReadonlyArray<{ id: string; sourcePath?: string | null }>
    takes: ReadonlyArray<{ path: string }>
    newAssetId: string
    newPath: string
    chosenPath: string | null | undefined
  },
): { timeline: EditorTimeline; clipId: string; start: number } | null {
  const others = new Set(input.takes.map((take) => fileKey(take.path)).filter((key) => key !== fileKey(input.newPath)))
  const takeAssetIds = input.assets
    .filter((asset) => asset.id !== input.newAssetId && asset.sourcePath && others.has(fileKey(asset.sourcePath)))
    .map((asset) => asset.id)
  const current = timeline.clips.find((clip) => takeAssetIds.includes(clip.assetId))
  if (!current) return null
  if (input.chosenPath && fileKey(input.chosenPath) !== fileKey(input.newPath)) {
    return { timeline, clipId: current.id, start: current.start }
  }
  const next = swapSceneTake(timeline, { takeAssetIds, assetId: input.newAssetId }).timeline
  const placed = next.clips.find((clip) => clip.assetId === input.newAssetId) ?? current
  return { timeline: next, clipId: placed.id, start: placed.start }
}
