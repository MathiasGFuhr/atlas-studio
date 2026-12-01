/**
 * Resolve a faixa vinculada ao run. Runs legados sem ID só são resolvíveis
 * quando há uma única faixa no projeto.
 */
export function resolveRunMasterTrack<T extends { id: string }>(
  trackId: string | null | undefined,
  projectTracks: readonly T[],
): T | null {
  if (trackId) return projectTracks.find((track) => track.id === trackId) ?? null
  return projectTracks.length === 1 ? projectTracks[0]! : null
}
