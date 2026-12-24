import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { cleanMusicalSectionLabel } from '../../../shared/creativeEngine/cinematicExpansion'
import type { EditorMusicGrid, MusicSection } from '../../../shared/editor/musicGrid'
import type { EditorAsset, EditorTimeline } from '../../../shared/editor/types'
import type { MusicSegment } from '../../../shared/musicAnalysis'
import type { BeatGrid } from '../../../shared/musicIntelligence/beatGrid'
import { editorRepository } from '../../repositories/editorRepository'
import { musicRepository } from '../../repositories/musicRepository'
import { measureMusicBeats } from '../audio/musicBeats'
import { editorAssetDir } from './editorMediaAlpha'
import { pickMusicAudioClip } from './editorMusicalMap'

/** Aumente ao mudar o algoritmo de `beatGrid.ts`, para descartar o que ficou em disco. */
const CACHE_VERSION = 1
const pending = new Map<string, Promise<BeatGrid | null>>()

function beatsOf(asset: EditorAsset): Promise<BeatGrid | null> {
  const stat = fs.statSync(asset.sourcePath)
  const key = JSON.stringify([CACHE_VERSION, asset.sourcePath, stat.size, stat.mtimeMs])
  const running = pending.get(key)
  if (running) return running
  const dir = editorAssetDir(asset)
  const file = path.join(dir, 'beats.json')
  const promise = (async () => {
    try {
      const saved = JSON.parse(await fs.promises.readFile(file, 'utf8')) as { key: string; grid: BeatGrid | null }
      if (saved.key === key) return saved.grid
    } catch {
      /* primeira análise deste áudio */
    }
    const grid = await measureMusicBeats(asset.sourcePath)
    await fs.promises.mkdir(dir, { recursive: true })
    const temporary = `${file}.${randomUUID()}.tmp`
    await fs.promises.writeFile(temporary, JSON.stringify({ key, grid }), 'utf8')
    await fs.promises.rename(temporary, file)
    return grid
  })().finally(() => pending.delete(key))
  pending.set(key, promise)
  return promise
}

/** Junta cortes seguidos com o mesmo nome de seção. Sem marcação na música, devolve lista vazia: nada é estimado. */
export function sectionsFromCuts(cuts: MusicSegment[]): MusicSection[] {
  const sections: MusicSection[] = []
  for (const cut of [...cuts].sort((a, b) => a.start - b.start)) {
    if (!cut.section?.trim() || !(cut.end > cut.start)) continue
    const label = cleanMusicalSectionLabel(cut.section)
    const previous = sections[sections.length - 1]
    if (previous?.label === label) previous.end = Math.max(previous.end, cut.end)
    else sections.push({ start: cut.start, end: cut.end, label })
  }
  return sections
}

/** `timeline` vem da tela, que pode estar à frente do que já foi salvo. */
export async function getEditorMusicGrid(
  projectId: string,
  timeline: Pick<EditorTimeline, 'tracks' | 'clips'>,
): Promise<EditorMusicGrid | null> {
  const project = editorRepository.getProject(projectId)
  if (!project) return null
  const track = project.musicTrackId ? musicRepository.get(project.musicTrackId) : null
  const music = pickMusicAudioClip(timeline, editorRepository.listAssets(projectId), track?.originalPath)
  if (!music) return null
  const grid = await beatsOf(music.asset)
  return {
    assetId: music.asset.id,
    bpm: grid?.bpm ?? null,
    beats: grid?.beats ?? [],
    downbeats: grid?.downbeats ?? [],
    sections: music.priority > 0 ? sectionsFromCuts(track?.cuts ?? []) : [],
  }
}
