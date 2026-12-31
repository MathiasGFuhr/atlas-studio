import type { PreviewLane, PreviewProject, PreviewReference } from './contracts'
import { tellsStory } from './presentations'
import {
  isReferenceDependentStale,
  replaceSupersededReferences,
  supersededReferenceIds,
} from './referenceConsistency'
import { isObjectReferenceKey } from './storyObjects'
import { isPlaceReferenceKey } from './storyPlaces'

export interface SelectablePreviewReference {
  id: string
  name: string
  role: PreviewReference['role']
  url: string
  key?: string
  stale: boolean
  kindLabel: string
}

const isCrowdRef = (ref: Pick<PreviewReference, 'role' | 'name'>, key?: string) =>
  key === 'audience' || (ref.role === 'stage' && key !== 'stage' && !isPlaceReferenceKey(key ?? '') && /plateia|audience/i.test(ref.name))

function referenceKindLabel(role: PreviewReference['role'], name: string, key?: string): string {
  if (isCrowdRef({ role, name }, key)) return 'Plateia'
  if (key === 'microphone' || (key && isObjectReferenceKey(key))) return 'Objeto'
  if (role === 'singer') return 'Cantor'
  if (role === 'band') return 'Banda'
  if (role === 'camera') return 'Ângulo'
  if (role === 'stage') return 'Cenário'
  return 'Objeto'
}

/**
 * Lista todas as referências ativas criadas/disponíveis no projeto, na ordem do Visual
 * e sem duplicar versões substituídas nem fichas oficiais já trocadas pelo figurino ativo.
 */
export function listSelectableReferences(project: PreviewProject): SelectablePreviewReference[] {
  const references = project.references ?? []
  if (!references.length) return []
  const autoRefs = project.automation?.references ?? []
  const byId = new Map(references.map((r) => [r.id, r]))
  const validIds = new Set(byId.keys())
  const superseded = supersededReferenceIds(project.automation, validIds)
  const seen = new Set<string>()
  const out: SelectablePreviewReference[] = []

  for (const job of autoRefs) {
    if (!job.referenceId || seen.has(job.referenceId)) continue
    const ref = byId.get(job.referenceId)
    if (!ref) continue
    seen.add(ref.id)
    const name = job.title?.trim() || ref.name
    out.push({
      id: ref.id,
      name,
      role: ref.role,
      url: ref.url,
      key: job.key,
      stale: isReferenceDependentStale(autoRefs, job),
      kindLabel: referenceKindLabel(ref.role, name, job.key),
    })
  }

  for (const ref of references) {
    if (seen.has(ref.id) || superseded.has(ref.id)) continue
    seen.add(ref.id)
    out.push({
      id: ref.id,
      name: ref.name,
      role: ref.role,
      url: ref.url,
      stale: false,
      kindLabel: referenceKindLabel(ref.role, ref.name),
    })
  }

  return out
}

/** Normaliza IDs marcados substituindo versões antigas/oficiais pelas referências ativas. */
export function normalizeSelectedReferences(project: PreviewProject, ids: readonly string[]): string[] {
  const references = project.references ?? []
  if (!references.length || !ids.length) return []
  const validIds = new Set(references.map((r) => r.id))
  return replaceSupersededReferences(project.automation, ids, validIds).filter((id) => validIds.has(id))
}

/**
 * Sugere as referências ativas criadas no projeto adequadas à faixa escolhida
 * para que novas cenas nunca comecem "cegas" sem banda, figurino ou cenário.
 */
export function defaultReferencesForLane(project: PreviewProject, lane: PreviewLane): string[] {
  const selectable = listSelectableReferences(project).filter((r) => !r.stale)
  if (!selectable.length) return []
  const byKey = (key: string) => selectable.find((r) => r.key === key)
  const byRole = (role: PreviewReference['role'], predicate?: (r: SelectablePreviewReference) => boolean) =>
    selectable.find((r) => r.role === role && (!predicate || predicate(r)))
  const notCrowd = (r: SelectablePreviewReference) => !isCrowdRef(r, r.key)
  const crowd = (r: SelectablePreviewReference) => isCrowdRef(r, r.key)
  const layout = (project.layouts ?? []).find((l) => l.id === project.layoutId) ?? (project.layouts ?? [])[0]
  const backdrop = layout?.backdropRefId ? selectable.find((r) => r.id === layout.backdropRefId) : undefined
  const withBand = project.automation?.config.withBand !== false
  const story = tellsStory(project.automation?.config.presentation)

  const picked: Array<SelectablePreviewReference | undefined> = []

  if (lane.id === 'stage-far') {
    picked.push(
      byKey('front') ?? byKey('stage') ?? backdrop ?? byRole('camera') ?? byRole('stage', notCrowd),
      withBand ? byKey('band') ?? byRole('band') : undefined,
      project.automation?.config.audience ? byKey('audience') ?? byRole('stage', crowd) : undefined,
    )
  } else if (lane.id === 'broll') {
    picked.push(byKey('stage') ?? backdrop ?? byRole('stage', notCrowd) ?? byRole('stage'))
    if (story) {
      const duo = byKey('duo')
      if (duo) picked.push(duo)
      else picked.push(byKey('singer') ?? byRole('singer'), byKey('singer2'))
    }
  } else if (lane.track === 'audience') {
    picked.push(byKey('audience') ?? byRole('stage', crowd) ?? byKey('stage') ?? backdrop ?? byRole('stage'))
  } else if (lane.track === 'band') {
    picked.push(
      byKey('band') ?? byRole('band'),
      byKey('stage') ?? byKey('front') ?? backdrop ?? byRole('stage', notCrowd) ?? byRole('camera'),
    )
  } else if (lane.track === 'singer') {
    const duo = byKey('duo')
    if (duo) {
      picked.push(duo)
    } else {
      const named = [byKey('singer'), byKey('singer2')].filter((r): r is SelectablePreviewReference => Boolean(r))
      if (named.length) picked.push(...named)
      else picked.push(...selectable.filter((r) => r.role === 'singer'))
    }
    if (withBand && !story) picked.push(byKey('band') ?? byRole('band'))
    picked.push(
      story
        ? byKey('stage') ?? backdrop ?? byRole('stage', notCrowd)
        : byKey('front') ?? byKey('stage') ?? backdrop ?? byRole('camera') ?? byRole('stage', notCrowd),
    )
    if (!story) {
      picked.push(byKey('microphone') ?? byRole('object', (r) => /microfone|mic/i.test(r.name)))
    }
  }

  return [...new Set(picked.filter((r): r is SelectablePreviewReference => Boolean(r)).map((r) => r.id))].slice(0, 20)
}

export function sameReferenceSelection(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false
  const setA = new Set(a)
  return setA.size === b.length && b.every((id) => setA.has(id))
}
