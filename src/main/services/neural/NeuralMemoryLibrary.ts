import { createHash } from 'node:crypto'
import { getDb } from '../../db/database'
import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import type { AiStudioMemoryItem } from '../../../shared/aiStudio/types'
import type {
  NeuralCreateMemoryInput,
  NeuralLibraryPage,
  NeuralLibraryQuery,
  NeuralMemoryCard,
  NeuralReviewMemoryInput,
  NeuralSaveCinematographyInput,
  NeuralScopeTarget,
  NeuralWebSourceProvenance,
} from '../../../shared/neural/contracts'
import {
  formatCinematographyRuleText,
  validateCinematographyKnowledge,
} from '../../../shared/neural/cinematography'
import { recordCinematographyMemoryCreatedMetric } from './NeuralCinematographyMetrics'
import { isNeuralLearningCandidateCurrent } from './NeuralLearningService'
import { requireNeuralEnabled } from './NeuralAccessPolicy'
import { listNeuralScopeTargets, resolveNeuralTarget } from './NeuralOwnership'

const PAGE_SIZE = 40
const normalize = (value: string) => value.normalize('NFKC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('pt-BR')

function belongs(item: AiStudioMemoryItem, owner: string, target: NeuralScopeTarget): boolean {
  if (item.ownerUserId !== owner || item.scope !== target.scope || item.deletedAt ||
      (item.status !== 'candidate' && item.status !== 'confirmed')) return false
  if (target.scope === 'user') return item.channelId === null && item.projectId === null
  if (target.scope === 'artist') return item.channelId === target.id && item.projectId === null
  return item.projectId === target.id && (item.channelId === null || item.channelId === target.channelId)
}

function textOf(item: AiStudioMemoryItem): string {
  const value = item.memoryValue
  // Projeção de campos textuais conhecidos. Nunca expor JSON arbitrário, tokens, paths ou recibos.
  for (const key of ['rule', 'note', 'text', 'preference', 'instruction', 'summary']) {
    const text = value?.[key]
    if (typeof text === 'string' && text.trim()) return text.slice(0, 4000)
  }
  return ''
}

function webSourceOf(value:unknown): NeuralWebSourceProvenance | undefined {
  if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).length!==2)return
  const source=value as Partial<NeuralWebSourceProvenance>
  if(typeof source.url!=='string'||!/^https:\/\/en\.wikipedia\.org\/\?curid=[1-9]\d{0,14}$/.test(source.url)||
     typeof source.accessedAt!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(source.accessedAt)||!Number.isFinite(Date.parse(source.accessedAt)))return
  return {url:source.url,accessedAt:source.accessedAt}
}

function canReviewCompleteContent(item: AiStudioMemoryItem): boolean {
  const web = item.memoryValue?.neuralOrigin==='web_research'
  if(web && !webSourceOf(item.memoryValue?.webSource))return false
  const visualStudy = item.memoryValue?.neuralOrigin === 'visual_reference_study'
  if (visualStudy && !validateCinematographyKnowledge(item.memoryValue?.cinematography)) return false
  const keys = Object.keys(item.memoryValue ?? {}).filter(key =>
    !['neuralOrigin', 'reviewDecision', 'reviewedByActor', 'reviewedAt', 'origin', 'humanAuthorization', 'version'].includes(key) &&
    !(web && key === 'webSource') &&
    !(visualStudy && key === 'cinematography'),
  )
  return keys.length === 1 && ['rule', 'note', 'text', 'preference', 'instruction', 'summary'].includes(keys[0]!) &&
    typeof item.memoryValue[keys[0]!] === 'string' && String(item.memoryValue[keys[0]!]).trim().length > 0 &&
    String(item.memoryValue[keys[0]!]).length <= 4000
}

function revisionOf(item: AiStudioMemoryItem): string {
  return createHash('sha256').update(JSON.stringify([item.id, item.status, item.updatedAt, item.memoryValue])).digest('hex')
}

export function neuralMemoryCard(item: AiStudioMemoryItem): NeuralMemoryCard {
  const evidenceStale=!isNeuralLearningCandidateCurrent(item)
  const webSource=item.memoryValue?.neuralOrigin==='web_research'?webSourceOf(item.memoryValue.webSource):undefined
  const cinematography =
    item.memoryValue?.neuralOrigin === 'visual_reference_study'
      ? validateCinematographyKnowledge(item.memoryValue.cinematography) ?? undefined
      : undefined
  return {
    id: item.id, title: item.memoryKey.slice(0, 180), category: item.category.slice(0, 80),
    text: textOf(item), scope: item.scope, status: item.status as NeuralMemoryCard['status'],
    revision: revisionOf(item), sourceKind: item.sourceKind,
    ...(item.memoryValue?.neuralOrigin === 'imported_bundle'
      ? { origin: 'imported_bundle' as const }
      : webSource
        ? { origin: 'web_research' as const, webSource }
        : cinematography
          ? { origin: 'visual_reference_study' as const, cinematography }
          : {}),
    updatedAt: item.updatedAt,
    ...(evidenceStale?{evidenceStale:true}:{}),
    editable: !evidenceStale && ['manual_library','manual_correction','imported_bundle','web_research','visual_reference_study'].includes(String(item.memoryValue?.neuralOrigin)) && typeof item.memoryValue?.rule === 'string' && canReviewCompleteContent(item),
    reviewable: !evidenceStale && canReviewCompleteContent(item),
  }
}

function itemsFor(owner: string, target: NeuralScopeTarget): AiStudioMemoryItem[] {
  return aiStudioRepository.listMemoryItems({
    ownerUserId: owner, scope: target.scope, includeCandidates: true, includeNeuralWeb:true,
    ...(target.scope === 'artist' && target.id ? { channelId: target.id } : {}),
    ...(target.scope === 'project' && target.id ? { projectId: target.id } : {}),
  }).filter(item => belongs(item, owner, target))
}

export function listNeuralLibrary(authenticatedOwner: unknown, input: NeuralLibraryQuery): NeuralLibraryPage {
  const owner = requireNeuralEnabled(authenticatedOwner, input.expectedAccountId)
  const targets = listNeuralScopeTargets(owner)
  const target = resolveNeuralTarget(targets, input.scope, input.targetId)
  const query = normalize(input.search ?? '')
  const items = itemsFor(owner, target).filter(item =>
    (!input.status || input.status === 'all' || item.status === input.status) &&
    (!query || normalize([item.memoryKey, item.category, textOf(item)].join(' ')).includes(query)))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id))
  const offset = Math.max(0, Math.min(input.offset ?? 0, items.length))
  return { targets, items: items.slice(offset, offset + PAGE_SIZE).map(neuralMemoryCard), total: items.length,
    nextOffset: offset + PAGE_SIZE < items.length ? offset + PAGE_SIZE : null }
}

export function createNeuralMemory(authenticatedOwner: unknown, input: NeuralCreateMemoryInput, origin: 'manual_library' | 'imported_bundle' | 'web_research' = 'manual_library', webSource?:NeuralWebSourceProvenance): NeuralMemoryCard {
  const owner = requireNeuralEnabled(authenticatedOwner, input.expectedAccountId)
  const target = resolveNeuralTarget(listNeuralScopeTargets(owner), input.scope, input.targetId)
  if(origin==='web_research'&&(!webSourceOf(webSource)||target.scope!=='user'))throw new Error('Proveniência de pesquisa inválida.')
  const title = input.title.trim(), category = input.category.trim(), text = input.text.trim()
  if (!title || title.length > 180 || !category || category.length > 80 || !text || text.length > 4000) throw new Error('Preencha título, categoria e conteúdo válidos.')
  const sameKey = itemsFor(owner, target).find(item => normalize(item.memoryKey) === normalize(title) && normalize(item.category) === normalize(category))
  if (sameKey) {
    if (normalize(textOf(sameKey)) === normalize(text)) return neuralMemoryCard(sameKey)
    throw new Error('Já existe memória com este título e categoria. Revise a memória existente.')
  }
  return neuralMemoryCard(aiStudioRepository.recordMemoryItem({
    ownerUserId: owner, scope: target.scope, channelId: target.channelId,
    projectId: target.scope === 'project' ? target.id : null, category, memoryKey: title,
    memoryValue: { rule: text, neuralOrigin: origin, ...(origin==='web_research'?{webSource:webSourceOf(webSource)}:{}) }, sourceKind: 'explicit_feedback', status: 'candidate', ...(origin==='web_research'?{neuralWeb:true as const}:{}),
  }))
}

export function createStructuredCinematographyMemory(
  authenticatedOwner: unknown,
  input: NeuralSaveCinematographyInput,
): NeuralMemoryCard {
  const owner = requireNeuralEnabled(authenticatedOwner, input.expectedAccountId)
  const target = resolveNeuralTarget(listNeuralScopeTargets(owner), input.scope, input.targetId)
  const knowledge = validateCinematographyKnowledge(input.knowledge)
  if (!knowledge) throw new Error('Conhecimento cinematográfico estruturado inválido.')
  const title = input.title.trim().slice(0, 180)
  const category = input.category.trim().slice(0, 80)
  const ruleText = formatCinematographyRuleText(knowledge)
  if (!title || !category || !ruleText) throw new Error('Preencha título e categoria válidos para a memória cinematográfica.')

  const sameKey = itemsFor(owner, target).find(
    (item) => normalize(item.memoryKey) === normalize(title) && normalize(item.category) === normalize(category),
  )
  if (sameKey) {
    return neuralMemoryCard(sameKey)
  }

  const created = aiStudioRepository.recordMemoryItem({
    ownerUserId: owner,
    scope: target.scope,
    channelId: target.channelId,
    projectId: target.scope === 'project' ? target.id : null,
    category,
    memoryKey: title,
    memoryValue: {
      rule: ruleText,
      neuralOrigin: 'visual_reference_study',
      cinematography: knowledge,
    },
    sourceKind: 'explicit_feedback',
    ...(knowledge.provenance?.imageSha256 ? { sourceRefId: `visual_study:${knowledge.provenance.imageSha256.slice(0, 24)}` } : {}),
    status: 'candidate',
  })
  recordCinematographyMemoryCreatedMetric(owner, knowledge)

  if (input.confirmImmediately) {
    const card = neuralMemoryCard(created)
    reviewNeuralMemory(owner, {
      expectedAccountId: owner,
      memoryId: created.id,
      expectedRevision: card.revision,
      decision: 'confirmed',
    })
    const refreshed = aiStudioRepository.getMemoryItem(created.id, owner, true)
    if (refreshed) return neuralMemoryCard(refreshed)
  }
  return neuralMemoryCard(created)
}

/** Revisão humana explícita. Revalidar owner, vínculo, estado e versão em toda mutação.
 * Editar+confirmar é um ato explícito; legado permanece somente leitura/revisão sem reescrever sua estrutura.
 */
export function reviewNeuralMemory(authenticatedOwner: unknown, input: NeuralReviewMemoryInput): void {
  const owner = requireNeuralEnabled(authenticatedOwner, input.expectedAccountId)
  const raw = getDb().prepare("SELECT scope, status FROM ai_studio_memory_items WHERE id = ? AND owner_user_id = ? AND deleted_at IS NULL").get(input.memoryId, owner)
  if (!raw || !['user', 'artist', 'project'].includes(String(raw.scope)) || !['candidate', 'confirmed'].includes(String(raw.status))) throw new Error('Memória alterada ou indisponível. Atualize a biblioteca.')
  const item = aiStudioRepository.getMemoryItem(input.memoryId, owner,true)
  const target = item && listNeuralScopeTargets(owner).find(t => belongs(item, owner, t))
  if (!item || !target || revisionOf(item) !== input.expectedRevision) throw new Error('Memória alterada ou indisponível. Atualize a biblioteca.')
  if (input.decision === 'dismissed' && item.status !== 'candidate') throw new Error('Somente candidatas podem ser rejeitadas.')
  if(input.decision==='confirmed'&&!isNeuralLearningCandidateCurrent(item))throw new Error('A evidência de aprendizado mudou ou foi desfeita. Revise a timeline e registre uma nova regra manual, se desejar.')
  if (input.decision === 'confirmed' && !canReviewCompleteContent(item)) throw new Error('O conteúdo estruturado não pode ser integralmente revisado nesta central.')
  const text = input.text?.trim()
  if (input.text !== undefined && (input.decision !== 'confirmed' || !neuralMemoryCard(item).editable || !text || text.length > 4000)) {
    throw new Error('Edição desta memória não autorizada.')
  }
  if (!['confirmed', 'dismissed', 'deleted'].includes(input.decision)) throw new Error('Revisão inválida.')
  aiStudioRepository.reviewMemoryItem({
    ownerUserId: owner, memoryId: item.id, decision: input.decision, ...(item.memoryValue?.neuralOrigin==='web_research'?{neuralWeb:true as const}:{}),
    ...(text ? { updatedMemoryValue: { rule: text } } : {}),
    origin: 'atlas_neural_library', humanAuthorization: 'Revisão explícita na biblioteca Atlas Neural',
    projectId: target.scope === 'project' ? target.id ?? undefined : undefined,
    channelId: target.channelId ?? undefined,
  })
}
