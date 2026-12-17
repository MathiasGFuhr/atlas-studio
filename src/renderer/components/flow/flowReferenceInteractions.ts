export const FLOW_REFERENCE_DRAG_TYPE = 'application/x-atlas-ref-id'
export const FLOW_GENERATED_ASSET_DRAG_TYPE = 'application/x-atlas-generated-asset-id'
export const FLOW_GALLERY_LAYOUT_KEY = 'atlas.flow.gallery.layout'
export type FlowGalleryLayout = 'list' | 'grid'

export function readFlowGalleryLayout(value: string | null | undefined): FlowGalleryLayout {
  return value === 'grid' ? 'grid' : 'list'
}

/** Never replace a previously attached reference when reaching the provider's limit. */
export function appendFlowReferenceId(
  ids: readonly string[], id: string, maxReferences: number,
): { ids: string[]; limitReached: boolean } {
  if (ids.includes(id)) return { ids: [...ids], limitReached: false }
  if (maxReferences > 0 && ids.length >= maxReferences) return { ids: [...ids], limitReached: true }
  return { ids: [...ids, id], limitReached: false }
}
