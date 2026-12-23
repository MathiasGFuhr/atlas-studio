import type { CustomPrompt, CustomPromptTab, SharedPrompt } from './quickPrompts'

export interface ResolvedThumbPrompt {
  id: string
  name: string
  text: string
  source: 'local' | 'shared'
  tabName: string | null
}

function normalizeSearchText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

function scoreCandidate(input: {
  name: string
  text: string
  tabName: string
  source: 'local' | 'shared'
}): number {
  const cleanText = input.text.trim()
  if (!cleanText) return -1

  const nameNorm = normalizeSearchText(input.name)
  const tabNorm = normalizeSearchText(input.tabName)
  const textHeadNorm = normalizeSearchText(cleanText.slice(0, 400))

  const hasExactPromptThumbTab = tabNorm.includes('prompt') && tabNorm.includes('thumb')
  const hasThumbTab = tabNorm.includes('thumb')
  const hasMasterThumbTitle = nameNorm.includes('direcao master') && nameNorm.includes('thumb')
  const hasThumbTitle = nameNorm.includes('thumb')
  const hasMasterThumbText = textHeadNorm.includes('direcao master') && textHeadNorm.includes('thumb')

  if (!hasThumbTab && !hasThumbTitle && !hasMasterThumbText) {
    return -1
  }

  let score = input.source === 'local' ? 100 : 0
  if (hasExactPromptThumbTab) score += 80
  else if (hasThumbTab) score += 50

  if (hasMasterThumbTitle) score += 60
  else if (hasThumbTitle) score += 35

  if (hasMasterThumbText) score += 25
  return score
}

/**
 * Resolve o prompt de thumbnail ativo na biblioteca de Prompts (local primeiro,
 * com fallback para o catálogo público compartilhado), garantindo vínculo vivo
 * com edições futuras sem duplicar texto no código.
 */
export function findThumbnailLibraryPrompt(
  localPrompts: readonly CustomPrompt[],
  tabs: readonly CustomPromptTab[],
  sharedPrompts: readonly SharedPrompt[] = [],
): ResolvedThumbPrompt | null {
  const tabById = new Map(tabs.map((tab) => [tab.id, tab.name]))

  const ranked: Array<{
    score: number
    updatedAt: string
    resolved: ResolvedThumbPrompt
  }> = []

  for (const prompt of localPrompts) {
    const tabName = (prompt.tabId ? tabById.get(prompt.tabId) : null) ?? prompt.category ?? ''
    const score = scoreCandidate({
      name: prompt.name,
      text: prompt.text,
      tabName,
      source: 'local',
    })
    if (score < 0) continue
    ranked.push({
      score,
      updatedAt: prompt.updatedAt || prompt.createdAt || '',
      resolved: {
        id: prompt.id,
        name: prompt.name,
        text: prompt.text,
        source: 'local',
        tabName: tabName.trim() || null,
      },
    })
  }

  for (const shared of sharedPrompts) {
    const tabName = shared.tabName ?? ''
    const score = scoreCandidate({
      name: shared.name,
      text: shared.text,
      tabName,
      source: 'shared',
    })
    if (score < 0) continue
    ranked.push({
      score,
      updatedAt: shared.updatedAt || shared.publishedAt || '',
      resolved: {
        id: shared.id,
        name: shared.name,
        text: shared.text,
        source: 'shared',
        tabName: tabName.trim() || null,
      },
    })
  }

  if (ranked.length === 0) return null

  ranked.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score
    if (a.resolved.source !== b.resolved.source) return a.resolved.source === 'local' ? -1 : 1
    return b.updatedAt.localeCompare(a.updatedAt)
  })

  return ranked[0]!.resolved
}

/** Prompt master de títulos da biblioteca, reconhecido pelo cabeçalho (o nome salvo pode ser só "Titulos"). */
export function findTitleLibraryPrompt(
  localPrompts: readonly CustomPrompt[],
  sharedPrompts: readonly SharedPrompt[] = [],
): { id: string; name: string; text: string } | null {
  for (const list of [localPrompts, sharedPrompts]) {
    const byHeader = list.find((p) => normalizeSearchText(p.text.slice(0, 400)).includes('engenharia de titulos'))
    const found = byHeader ?? list.find((p) => /^titulos?$/.test(normalizeSearchText(p.name)) && p.text.trim())
    if (found) return { id: found.id, name: found.name, text: found.text }
  }
  return null
}
