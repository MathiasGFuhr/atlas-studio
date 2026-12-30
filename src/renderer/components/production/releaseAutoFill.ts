import type { ProductionPublicationDraft } from '@shared/productionCenter'
import { selectedReleaseTitle, type ReleaseTexts } from '@shared/releasePackage'

export type ReleaseFillReason = 'all' | 'description' | 'title' | 'initial'

export type ReleaseFill = {
  title?: string
  description?: string
  tags?: string
  reason: ReleaseFillReason
}

/** Constrói o preenchimento a partir dos textos gerados no pacote de lançamento. */
export function buildReleaseFill(
  texts: ReleaseTexts | null | undefined,
  reason: ReleaseFillReason,
  overrideTitle?: string,
): ReleaseFill | null {
  if (!texts) return null
  const chosenTitle = overrideTitle?.trim() || selectedReleaseTitle(texts)?.title || ''
  if (!chosenTitle && !texts.description && !texts.tags) return null
  return {
    ...(chosenTitle ? { title: chosenTitle } : {}),
    description: texts.description,
    tags: texts.tags,
    reason,
  }
}

/**
 * Aplica o preenchimento automático nos campos de publicação sem apagar notas da produção
 * nem sobrescrever campos já preenchidos quando a ação não pede troca completa.
 */
export function applyReleaseFillToDraft(
  draft: ProductionPublicationDraft,
  patch: ReleaseFill,
): { next: ProductionPublicationDraft; changed: boolean } {
  let title = draft.title
  let description = draft.description
  let tags = draft.tags

  if (patch.reason === 'all') {
    if (patch.title !== undefined) title = patch.title
    if (patch.description !== undefined) description = patch.description
    if (patch.tags !== undefined) tags = patch.tags
  } else if (patch.reason === 'description') {
    if (!title.trim() && patch.title) title = patch.title
    if (patch.description !== undefined) description = patch.description
    if (patch.tags !== undefined) tags = patch.tags
  } else if (patch.reason === 'title') {
    if (patch.title !== undefined) title = patch.title
    if (!description.trim() && patch.description) description = patch.description
    if (!tags.trim() && patch.tags) tags = patch.tags
  } else {
    if (!title.trim() && patch.title) title = patch.title
    if (!description.trim() && patch.description) description = patch.description
    if (!tags.trim() && patch.tags) tags = patch.tags
  }

  const changed = title !== draft.title || description !== draft.description || tags !== draft.tags
  return changed ? { next: { ...draft, title, description, tags }, changed: true } : { next: draft, changed: false }
}

/** Aplica o preenchimento automático no formulário de vídeo do calendário. */
export function applyReleaseFillToCalendarForm(
  form: { title: string; description: string },
  patch: ReleaseFill,
): { next: { title: string; description: string }; changed: boolean } {
  let title = form.title
  let description = form.description

  if (patch.reason === 'all') {
    if (patch.title !== undefined) title = patch.title
    if (patch.description !== undefined) description = patch.description
  } else if (patch.reason === 'description') {
    if (!title.trim() && patch.title) title = patch.title
    if (patch.description !== undefined) description = patch.description
  } else if (patch.reason === 'title') {
    if (patch.title !== undefined) title = patch.title
    if (!description.trim() && patch.description) description = patch.description
  } else {
    if (!title.trim() && patch.title) title = patch.title
    if (!description.trim() && patch.description) description = patch.description
  }

  const changed = title !== form.title || description !== form.description
  return changed ? { next: { title, description }, changed: true } : { next: form, changed: false }
}
