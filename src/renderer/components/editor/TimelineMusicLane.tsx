import { memo } from 'react'
import type { TimelineMusicGrid } from '@shared/editor/musicGrid'
import { visibleBeats } from '@shared/editor/musicGrid'
import { formatDuration } from '@shared/editor/types'
import type { MusicGridStatus } from '../../hooks/useEditorMusicGrid'
import { formatSectionLabel, resolveSectionKind, SCORE_SECTION_COLOR } from '../aiStudio/studio/studioScore'

export const MUSIC_LANE_HEIGHT = 30

export function musicLaneLabel(status: MusicGridStatus, bpm: number | null): string {
  if (status === 'loading') return 'Ouvindo a música…'
  if (status === 'no-beat') return 'Sem batida clara'
  if (status === 'error') return 'Áudio não lido'
  return bpm ? `Música · ${Math.round(bpm)} BPM` : 'Música'
}

type Range = { grid: TimelineMusicGrid; zoom: number; from: number; to: number }

/** Seções da canção em cima e batidas embaixo; o primeiro tempo do compasso é mais alto. */
export const MusicLaneMarks = memo(function MusicLaneMarks({ grid, zoom, from, to }: Range) {
  const strong = new Set(grid.downbeats)
  return (
    <div className="pointer-events-none absolute inset-0">
      {grid.sections.filter((section) => section.end >= from && section.start <= to).map((section) => {
        const label = formatSectionLabel(section.label)
        return (
          <div
            key={`${section.start}-${section.label}`}
            title={`${label} (${formatDuration(section.start)})`}
            className="absolute top-0 h-[18px] overflow-hidden rounded-[3px] px-1.5"
            style={{
              left: section.start * zoom,
              width: Math.max(2, (section.end - section.start) * zoom - 1),
              background: SCORE_SECTION_COLOR[resolveSectionKind(section.label)],
            }}
          >
            <span className="font-estreita block truncate text-xs font-semibold leading-[18px] text-tinta">{label}</span>
          </div>
        )
      })}
      {visibleBeats(grid, zoom).filter((time) => time >= from && time <= to).map((time) => (
        <div
          key={time}
          className={strong.has(time) ? 'absolute bottom-0 h-[11px] w-[2px] -translate-x-1/2 bg-text' : 'absolute bottom-0 h-[6px] w-px bg-muted'}
          style={{ left: time * zoom }}
        />
      ))}
    </div>
  )
})

/** Guias discretas do primeiro tempo sobre os clipes, para enxergar onde a emenda cai. */
export const DownbeatGuides = memo(function DownbeatGuides({ grid, zoom, from, to }: Range) {
  const visible = new Set(visibleBeats(grid, zoom))
  return (
    <>
      {grid.downbeats.filter((time) => visible.has(time) && time >= from && time <= to).map((time) => (
        <div key={time} className="absolute inset-y-0 w-px bg-white/10" style={{ left: time * zoom }} />
      ))}
    </>
  )
})
