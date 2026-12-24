import { useEffect, useMemo, useRef, useState } from 'react'
import { audioOnlyTimeline, projectMusicGrid, type EditorMusicGrid, type TimelineMusicGrid } from '@shared/editor/musicGrid'
import type { EditorTimeline } from '@shared/editor/types'
import { getAtlasApi } from '../lib/api'

export type MusicGridStatus = 'loading' | 'ready' | 'no-music' | 'no-beat' | 'error'

/** Mede a música da timeline quando o áudio muda; mover ou aparar clipes só reposiciona o que já foi medido. */
export function useEditorMusicGrid(projectId: string, timeline: EditorTimeline): {
  source: EditorMusicGrid | null
  grid: TimelineMusicGrid | null
  status: MusicGridStatus
} {
  const [result, setResult] = useState<{ source: EditorMusicGrid | null; status: MusicGridStatus }>({ source: null, status: 'loading' })
  const timelineRef = useRef(timeline)
  timelineRef.current = timeline
  const audioKey = useMemo(() => {
    const audio = audioOnlyTimeline(timeline)
    return JSON.stringify([
      audio.tracks.map((track) => [track.id, track.name, track.muted]),
      audio.clips.map((clip) => [clip.assetId, clip.trackId, clip.inPoint, clip.outPoint, clip.muted, clip.volume === 0]),
    ])
  }, [timeline])

  useEffect(() => {
    let current = true
    getAtlasApi().editor.musicGrid(projectId, audioOnlyTimeline(timelineRef.current)).then(
      (source) => {
        if (current) setResult({ source, status: !source ? 'no-music' : source.beats.length ? 'ready' : 'no-beat' })
      },
      () => {
        if (current) setResult({ source: null, status: 'error' })
      },
    )
    return () => {
      current = false
    }
  }, [audioKey, projectId])

  const { source, status } = result
  const grid = useMemo(() => (source ? projectMusicGrid(timeline, source) : null), [source, timeline])
  return { source, grid, status }
}
