import { createHash } from 'node:crypto'
import { MUSIC_STRUCTURE_CHOICE_LABELS, type MusicStructureReview, type MusicTrack } from '../../../shared/musicAnalysis'
import type { AiStudioIpcWorkspaceSnapshot } from '../../../shared/aiStudio/ipcTypes'

export function musicStructureBasis(track: MusicTrack): string {
  const cuts = track.cuts.map((cut) => [cut.id, cut.start, cut.end, cut.kind, cut.subtype, cut.lipSyncEligible])
  return createHash('sha256').update(JSON.stringify([track.id, track.duration, cuts])).digest('hex')
}

export function getMusicStructureReviewState(
  track: MusicTrack | null,
  review: MusicStructureReview | null | undefined,
): NonNullable<AiStudioIpcWorkspaceSnapshot['musicStructureReview']> {
  const basis = track?.cuts.length ? musicStructureBasis(track) : ''
  const confirmed = Boolean(basis && review?.basis === basis)
  return {
    revision: `${basis}:${review?.confirmedAt ?? ''}`,
    needsConfirmation: review !== undefined && !confirmed,
    confirmed,
    edits: confirmed ? review?.edits ?? [] : [],
  }
}

export function applyMusicStructureReview(track: MusicTrack, review: MusicStructureReview | null | undefined): MusicTrack {
  if (!review?.edits.length || review.basis !== musicStructureBasis(track)) return track

  const edits = new Map(review.edits.map(({ cutId, choice }) => [cutId, choice]))
  return {
    ...track,
    cuts: track.cuts.map((cut) => {
      const choice = edits.get(cut.id)
      if (!choice) return cut
      if (choice === 'plateia') return { ...cut, reviewedChoice: choice }

      const vocal = choice === 'canto'
      const description = `Revisão do usuário — ${MUSIC_STRUCTURE_CHOICE_LABELS[choice]}`
      return {
        ...cut,
        source: 'manual',
        reviewedChoice: choice,
        kind: vocal ? 'canto' : 'banda',
        subtype: vocal ? 'lead_vocal' : 'instrumental',
        lipSyncEligible: vocal,
        lipSyncTarget: vocal ? 'lead_vocal' : null,
        requiresReview: false,
        classificationEvidence: description,
        label: cut.section || description,
        reason: description,
        subEvents: undefined,
      }
    }),
  }
}
