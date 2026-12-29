/**
 * Dossiê da produção: liga um projeto do Editor à sua origem no Clipe com IA e ao projeto do
 * Google Flow onde as imagens foram criadas.
 *
 * É a fonte única usada pelo prompt do AI Director, pelas ferramentas MCP de leitura e pelo
 * planejador de B-rolls. Somente leitura, exceto `linkFlowProjectFromChat`, que registra o
 * projeto do Flow quando o usuário envia o link dele no chat.
 */

import fs from 'node:fs'
import type { AiStudioRun } from '../../../shared/aiStudio/types'
import { isUnsuitableI2vStartFrameReference } from '../../../shared/creativeEngine/cinematicExpansion'
import type {
  AgenticProductionConcept,
  AgenticProductionContext,
  AgenticProductionImage,
  AgenticProductionReferenceImage,
} from '../../../shared/editor/agenticChatContext'
import type { EditorProject } from '../../../shared/editor/types'
import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { getDb } from '../../db/database'
import { flowVideoRepository } from '../../repositories/flowVideoRepository'
import { previewOriginForEditor } from '../atlasPreview/previewEditorLink'
import { recordCanonicalFlowProjectBinding } from './flowProjectBindingManager'
import { persistentProductionQueueStore } from './PersistentProductionQueueStore'
import { buildFlowProjectUrl, extractFlowProjectIdFromText } from './remoteFlowReconciliation'

type EditorLinkFields = Pick<EditorProject, 'id' | 'musicProjectId' | 'aiStudioRunId'>

export interface ProductionImage extends AgenticProductionImage {
  path: string
}

export interface ProductionReferenceImage extends AgenticProductionReferenceImage {
  path: string
}

export interface ProductionDossier extends Omit<AgenticProductionContext, 'images' | 'referenceImages'> {
  concepts: AgenticProductionConcept[]
  referenceImages: ProductionReferenceImage[]
  images: ProductionImage[]
}

/**
 * Produção do Clipe com IA que originou o projeto do Editor: vínculo explícito → produção que
 * aponta para este projeto → produção mais recente da mesma música. Nunca associa por nome:
 * há projetos diferentes com o mesmo título.
 */
export function resolveLinkedProductionRun(project: EditorLinkFields, ownerUserId?: string): AiStudioRun | null {
  try {
    if (typeof aiStudioRepository.listAllRuns !== 'function') return null
    const runs = aiStudioRepository.listAllRuns(ownerUserId)
    const newest = (match: (run: AiStudioRun) => boolean) =>
      runs.filter(match).sort((a, b) => String(b.updatedAt ?? '').localeCompare(String(a.updatedAt ?? '')))[0] ?? null
    const explicit = project.aiStudioRunId?.trim()
    return (
      (explicit ? runs.find((r) => r.id === explicit) : null) ??
      newest((r) => r.editorProjectId === project.id) ??
      (project.musicProjectId ? newest((r) => r.projectId === project.musicProjectId) : null)
    )
  } catch {
    return null
  }
}

/** Mesma chave usada por `FlowExpansionQueueBridge` quando não há produção do Clipe com IA. */
function flowBindingKey(run: Pick<AiStudioRun, 'id'> | null, project: EditorLinkFields | null): string | null {
  return run?.id ?? project?.musicProjectId?.trim() ?? project?.id ?? null
}

function attempt<T>(read: () => T): T | null {
  try {
    return read() ?? null
  } catch {
    return null
  }
}

export function resolveProductionFlowProject(
  run: Pick<AiStudioRun, 'id' | 'ownerUserId'> | null,
  project: EditorLinkFields | null,
): AgenticProductionContext['flowProject'] {
  const key = flowBindingKey(run, project)
  const binding = key ? attempt(() => persistentProductionQueueStore.getFlowProjectBinding(key)) : null
  const graph = run ? attempt(() => aiStudioRepository.getVisualDependencyGraph(run.id, run.ownerUserId)) : null
  let ledgerFlowId: string | null = null
  if (!binding?.flowProjectId?.trim() && !graph?.flowProjectId?.trim() && run) {
    const entries = attempt(() => aiStudioRepository.listCostLedgerByRun(run.id)) ?? []
    for (const entry of entries) {
      const meta = (entry.metadata ?? {}) as Record<string, unknown>
      const fid = typeof meta.flowProjectId === 'string' ? meta.flowProjectId.trim() : ''
      if (fid) {
        ledgerFlowId = fid
        break
      }
    }
  }
  const id = binding?.flowProjectId?.trim() || graph?.flowProjectId?.trim() || ledgerFlowId
  if (id) {
    return {
      id,
      title: binding?.flowProjectTitle?.trim() || graph?.flowProjectTitle?.trim() || null,
      url: binding?.flowProjectUrl?.trim() || buildFlowProjectUrl(id)!,
    }
  }
  // Fallback somente leitura para montagens vinculadas via Editor ↔ Atlas Flow, Atlas Preview ou Live Director.
  if (project?.id) {
    const candidateFlowIds: string[] = []
    const savedLink = attempt(() => {
      const row = getDb().prepare('SELECT value FROM app_settings WHERE key = ?').get('editor_atlas_flow_v1:link:' + project.id) as { value: string } | undefined
      return row ? (JSON.parse(row.value) as string) : null
    })
    if (typeof savedLink === 'string' && savedLink.trim()) candidateFlowIds.push(savedLink.trim())
    const previewFlowId = attempt(() => previewOriginForEditor(project.id)?.flowProjectId)
    if (typeof previewFlowId === 'string' && previewFlowId.trim()) candidateFlowIds.push(previewFlowId.trim())
    if (project.musicProjectId?.trim()) candidateFlowIds.push(project.musicProjectId.trim())
    for (const localId of [...new Set(candidateFlowIds)]) {
      const batches = attempt(() => flowVideoRepository.listBatches(localId)) ?? []
      const remoteIds = [...new Set(batches.map((b) => b.flowProjectId?.trim()).filter((x): x is string => Boolean(x)))]
      if (remoteIds.length === 1) {
        const fid = remoteIds[0]!
        const title = batches.find((b) => b.flowProjectId?.trim() === fid && b.flowProjectTitle?.trim())?.flowProjectTitle?.trim() || null
        return { id: fid, title, url: buildFlowProjectUrl(fid)! }
      }
    }
  }
  return null
}

function listProductionConcepts(run: AiStudioRun): AgenticProductionConcept[] {
  const concepts = attempt(() => aiStudioRepository.listConcepts(run.id)) ?? []
  return [...concepts]
    .sort((a, b) => {
      const aApproved = a.status === 'approved' || a.id === run.approvedConceptId ? 1 : 0
      const bApproved = b.status === 'approved' || b.id === run.approvedConceptId ? 1 : 0
      if (aApproved !== bApproved) return bApproved - aApproved
      return (a.slotIndex ?? 99) - (b.slotIndex ?? 99)
    })
    .map((c) => ({
      id: c.id,
      title: c.title,
      format: c.format ?? null,
      approved: c.status === 'approved' || c.id === run.approvedConceptId,
      summary: (c.artisticConcept || c.summaryScript || '').trim() || null,
      cinematography: c.cinematographyLanguage?.trim() || null,
      editingStrategy: c.editingStrategy?.trim() || null,
    }))
}

function listProductionReferenceImages(run: AiStudioRun): ProductionReferenceImage[] {
  const graphWrap = attempt(() => aiStudioRepository.getVisualDependencyGraph(run.id, run.ownerUserId))
  if (!graphWrap?.graph?.nodes) return []
  const refs: ProductionReferenceImage[] = []
  for (const node of Object.values(graphWrap.graph.nodes)) {
    if (node.status === 'rejected') continue
    const localPath = String(node.currentLocalPath ?? '').trim()
    if (!localPath) continue
    const approved =
      node.status === 'approved' ||
      node.status === 'permanent_registered' ||
      Boolean(node.visuallyApprovedByHuman) ||
      Boolean(node.lockedForProduction)
    const fileAvailable = fs.existsSync(localPath)
    const usableAsStartFrame =
      approved &&
      fileAvailable &&
      !isUnsuitableI2vStartFrameReference({
        refId: node.refId,
        path: localPath,
        label: node.label,
      })
    refs.push({
      refId: node.refId,
      label: node.label || node.refId,
      category: node.nodeKind ?? node.chainKind ?? null,
      approved,
      fileAvailable,
      usableAsStartFrame,
      path: localPath,
    })
  }
  return refs.sort((a, b) => Number(b.approved) - Number(a.approved) || a.refId.localeCompare(b.refId))
}

/** Uma imagem por cena: a versão aprovada mais recente ou, sem aprovada, a última não rejeitada. */
function listProductionImages(run: AiStudioRun): ProductionImage[] {
  const scenes = attempt(() => aiStudioRepository.listStoryboardScenes(run.id, run.ownerUserId)) ?? []
  const assets = (attempt(() => aiStudioRepository.listSceneAssetsByRun(run.id, run.ownerUserId)) ?? []).filter(
    (a) => a.approvalStatus !== 'rejected',
  )
  const byScene = new Map<number, (typeof assets)[number]>()
  for (const asset of assets) {
    if (asset.assetRole !== 'frame_image') continue
    const current = byScene.get(asset.sceneNumber)
    const rank = (a: typeof asset) => (a.approvalStatus === 'approved' ? 1_000_000 : 0) + a.version
    if (!current || rank(asset) > rank(current)) byScene.set(asset.sceneNumber, asset)
  }
  return [...byScene.values()]
    .sort((a, b) => a.sceneNumber - b.sceneNumber)
    .map((asset) => {
      const scene = scenes.find((s) => s.sceneNumber === asset.sceneNumber)
      const section = scene?.attributes?.musicalSection
      return {
        refId: `frame:${asset.sceneId}`,
        assetId: asset.id,
        sceneId: asset.sceneId,
        sceneNumber: asset.sceneNumber,
        section: typeof section === 'string' && section.trim() ? section.trim() : null,
        startSec: scene?.editStartSec ?? null,
        endSec: scene?.editEndSec ?? null,
        // Importação manual não guarda o prompt real; o do storyboard descreve a cena.
        prompt: (asset.provider === 'manual_import' ? scene?.flowPrompt : asset.promptUsed || scene?.flowPrompt) || null,
        approved: asset.approvalStatus === 'approved',
        fileAvailable: Boolean(asset.localPath && fs.existsSync(asset.localPath)),
        hasVideo: assets.some((a) => a.sceneNumber === asset.sceneNumber && a.assetRole !== 'frame_image'),
        isLipSync: scene?.sceneKind === 'vocal_lipsync',
        path: asset.localPath,
      }
    })
}

export function buildProductionDossier(
  run: AiStudioRun | null,
  project: EditorLinkFields | null,
): ProductionDossier {
  const bible = run ? attempt(() => aiStudioRepository.getLatestVisualBible(run.id)) : null
  return {
    runId: run?.id ?? null,
    flowProject: resolveProductionFlowProject(run, project),
    imageModel: run?.imageModel?.trim() || null,
    videoModel: run?.brollModel?.trim() || null,
    userNotes: run?.userCreativeNotes?.trim() || null,
    visualDirection: bible
      ? [
          bible.visualConceptSummary,
          bible.geographyAndFloorPlan,
          bible.lightingDirection,
          ...(bible.continuityRules ?? []),
        ]
          .filter((text): text is string => typeof text === 'string' && Boolean(text.trim()))
          .join(' · ') || null
      : null,
    concepts: run ? listProductionConcepts(run) : [],
    referenceImages: run ? listProductionReferenceImages(run) : [],
    images: run ? listProductionImages(run) : [],
  }
}

/** Imagens aprovadas das cenas, no formato do planejador de B-rolls. */
export function sceneImagesAsExpansionReferences(
  run: AiStudioRun | null,
  project: EditorLinkFields | null,
): Array<{ refId: string; path: string; label: string; onlyWhenRequested: true }> {
  return buildProductionDossier(run, project)
    .images.filter((image) => image.approved && image.fileAvailable)
    .map((image) => ({
      refId: image.refId,
      path: image.path,
      label: `Cena ${image.sceneId}${image.section ? ` · ${image.section}` : ''}`,
      onlyWhenRequested: true,
    }))
}

const FLOW_PROJECT_LINK_RE = /https:\/\/(?:flow\.google\.com|labs\.google)\/\S*?project\/[0-9a-z_-]{8,}/i

/**
 * O usuário enviou o link do projeto do Flow no chat: registra o vínculo quando a produção ainda
 * não tem um. Nunca troca um vínculo existente nem compartilha um projeto entre produções.
 * Devolve o que aconteceu, em texto, ou `null` quando a mensagem não traz link do Flow.
 */
export function linkFlowProjectFromChat(project: EditorProject, userText: string): string | null {
  const flowProjectId = extractFlowProjectIdFromText(FLOW_PROJECT_LINK_RE.exec(userText)?.[0])
  if (!flowProjectId) return null
  const run = resolveLinkedProductionRun(project)
  const current = resolveProductionFlowProject(run, project)
  if (current) {
    return current.id.toLowerCase() === flowProjectId.toLowerCase()
      ? 'Este projeto do Google Flow já está vinculado a esta produção.'
      : `Não troquei o projeto do Google Flow: esta produção já está vinculada a ${current.title ?? current.id} (${current.url}).`
  }
  const result = recordCanonicalFlowProjectBinding({
    runId: flowBindingKey(run, project)!,
    projectId: project.musicProjectId?.trim() || project.id,
    ownerUserId: run?.ownerUserId ?? 'local_default',
    flowProjectId,
    reason: 'linked_by_user_in_editor_chat',
  })
  if (result.recorded) return 'Projeto do Google Flow vinculado a esta produção. Os próximos B-rolls serão planejados nele.'
  return result.conflictRunId
    ? 'Não vinculei: este projeto do Google Flow já pertence a outra produção do Atlas.'
    : 'Não consegui salvar o vínculo com o projeto do Google Flow.'
}
