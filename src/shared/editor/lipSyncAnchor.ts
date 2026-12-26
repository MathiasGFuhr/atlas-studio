import type { EditorClip } from './types'

export const LIPSYNC_TOLERANCE_SEC = 0.045

/** `start - inPoint` em que a boca do take coincide com a música; null quando o clipe não tem canto ancorado. */
export function lipSyncAnchorSec(clip: EditorClip): number | null {
  if (Number.isFinite(clip.syncAnchorSec)) return clip.syncAnchorSec!
  const slot = clip.aiSlot
  // Quadro parado (sem duração de origem) ainda não tem boca para sincronizar.
  if (!slot || clip.sourceDuration == null || slot.sceneKind !== 'vocal' && slot.mediaOrigin !== 'lipsync_vocal') return null
  return slot.plannedStartSec - slot.syncOffsetSec
}

/** Segundos que o take saiu da âncora (0 quando está sincronizado ou não há âncora). */
export function lipSyncDriftSec(clip: EditorClip): number {
  const anchor = lipSyncAnchorSec(clip)
  if (anchor == null) return 0
  const drift = Math.round((clip.start - clip.inPoint - anchor) * 1000) / 1000
  return Math.abs(drift) > LIPSYNC_TOLERANCE_SEC ? drift : 0
}
