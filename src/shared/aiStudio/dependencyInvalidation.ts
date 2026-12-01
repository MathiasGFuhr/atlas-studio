import crypto from 'node:crypto'
import type { VisualDependencyGraphState } from './visualDependencyEngine'

export interface InvalidationSceneLike {
  sceneNumber: number
  sceneKind: 'vocal_lipsync' | 'broll'
  requiresLipSync: boolean
  attributes?: Record<string, unknown>
}

export type LocalizedChangeKind =
  | 'video_prompt_only'
  | 'frame_prompt_changed'
  | 'frame_changed'
  | 'wardrobe_changed'
  | 'music_analysis_changed'

export interface CutHashDescriptor {
  sceneNumber: number
  sceneId?: string
  editStartSec: number
  editEndSec: number
  genStartSec: number
  genEndSec: number
  syncOffsetSec: number
  lyricExcerpt?: string
}

export type LocalizedChangeInput =
  | {
      kind: 'video_prompt_only'
      sceneNumber: number
      sceneId?: string
      prevPrompt: string
      nextPrompt: string
    }
  | {
      kind: 'frame_prompt_changed'
      sceneNumber: number
      sceneId?: string
      prevPrompt: string
      nextPrompt: string
    }
  | {
      kind: 'frame_changed'
      sceneNumber: number
      sceneId?: string
      prevFrameSha256?: string | null
      nextFrameSha256: string
    }
  | {
      kind: 'wardrobe_changed'
      targetRoleKey: string
      prevWardrobeValue?: string | null
      nextWardrobeValue: string
      graph: VisualDependencyGraphState | null
      scenes: InvalidationSceneLike[]
    }
  | {
      kind: 'music_analysis_changed'
      previousCuts: CutHashDescriptor[]
      nextCuts: CutHashDescriptor[]
    }

export interface LocalizedInvalidationPlan {
  changeKind: LocalizedChangeKind
  changed: boolean
  changeHash: string
  /** Referências afetadas pela mudança (vazio quando a mudança é localizada em uma cena). */
  invalidatedReferenceIds: string[]
  /** Cenas cujo frame inicial precisa ser reavaliado/regenerado (vazio se apenas prompt de vídeo mudou). */
  invalidatedFrameSceneNumbers: number[]
  /** Cenas cujos vídeos dependentes (LTX ou B-roll) perderam validade e devem ser reavaliados. */
  invalidatedVideoSceneNumbers: number[]
  /** Cenas cujos cortes de áudio perderam validade (apenas quando análise musical mudou). */
  invalidatedAudioCutSceneNumbers: number[]
  /** Quantidade de itens/cenas preservados intactos sem invalidação desnecessária. */
  preservedUnchangedCount: number
  /** Garantia explícita: nunca exclui arquivos ou versões antigas automaticamente. */
  deletedFilesCount: 0
  summary: string
}

function stableSerialize(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(stableSerialize).join(',')}]`
  const obj = value as Record<string, unknown>
  const keys = Object.keys(obj).sort()
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableSerialize(obj[k])}`).join(',')}}`
}

export function computeDependencyHash(payload: unknown): string {
  return crypto.createHash('sha256').update(stableSerialize(payload)).digest('hex')
}

export function computeCutDescriptorHash(cut: CutHashDescriptor): string {
  return computeDependencyHash({
    editStartSec: Number(cut.editStartSec.toFixed(3)),
    editEndSec: Number(cut.editEndSec.toFixed(3)),
    genStartSec: Number(cut.genStartSec.toFixed(3)),
    genEndSec: Number(cut.genEndSec.toFixed(3)),
    syncOffsetSec: Number(cut.syncOffsetSec.toFixed(3)),
    lyricExcerpt: (cut.lyricExcerpt ?? '').trim(),
  })
}

function norm(s: string | null | undefined): string {
  return String(s ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
}

/**
 * Calcula um plano cirúrgico e não-destrutivo de invalidação de dependências (Seção 7):
 * - Alterar apenas prompt de vídeo NÃO invalida o frame inicial.
 * - Alterar um frame inicial reavalia SOMENTE os vídeos dependentes daquela cena.
 * - Alterar figurino identifica SOMENTE as referências e cenas realmente afetadas por aquele papel/look.
 * - Alterar análise musical compara hashes por corte e invalida SOMENTE cortes/áudios/performances afetados.
 * - Jamais invalida toda a produção por mudança localizada e jamais exclui arquivos antigos.
 */
export function computeLocalizedInvalidationPlan(input: LocalizedChangeInput): LocalizedInvalidationPlan {
  if (input.kind === 'video_prompt_only') {
    const prevHash = computeDependencyHash(input.prevPrompt.trim())
    const nextHash = computeDependencyHash(input.nextPrompt.trim())
    const changed = prevHash !== nextHash
    return {
      changeKind: 'video_prompt_only',
      changed,
      changeHash: nextHash,
      invalidatedReferenceIds: [],
      invalidatedFrameSceneNumbers: [], // NUNCA invalida o frame quando apenas o prompt de vídeo mudou!
      invalidatedVideoSceneNumbers: changed ? [input.sceneNumber] : [],
      invalidatedAudioCutSceneNumbers: [],
      preservedUnchangedCount: 1,
      deletedFilesCount: 0,
      summary: changed
        ? `Prompt de vídeo da cena #${input.sceneNumber} alterado: frame inicial preservado; apenas o vídeo dependente entra para reavaliação opcional.`
        : `Prompt de vídeo da cena #${input.sceneNumber} sem alteração efetiva.`,
    }
  }

  if (input.kind === 'frame_prompt_changed') {
    const prevHash = computeDependencyHash(input.prevPrompt.trim())
    const nextHash = computeDependencyHash(input.nextPrompt.trim())
    const changed = prevHash !== nextHash
    return {
      changeKind: 'frame_prompt_changed',
      changed,
      changeHash: nextHash,
      invalidatedReferenceIds: [],
      invalidatedFrameSceneNumbers: changed ? [input.sceneNumber] : [],
      invalidatedVideoSceneNumbers: changed ? [input.sceneNumber] : [],
      invalidatedAudioCutSceneNumbers: [],
      preservedUnchangedCount: 0,
      deletedFilesCount: 0,
      summary: changed
        ? `Prompt de frame da cena #${input.sceneNumber} alterado: apenas o frame e os vídeos dependentes desta cena ficam marcados para reavaliação.`
        : `Prompt de frame da cena #${input.sceneNumber} sem alteração efetiva.`,
    }
  }

  if (input.kind === 'frame_changed') {
    const changed = (input.prevFrameSha256 ?? '') !== input.nextFrameSha256
    return {
      changeKind: 'frame_changed',
      changed,
      changeHash: computeDependencyHash({ sceneNumber: input.sceneNumber, sha: input.nextFrameSha256 }),
      invalidatedReferenceIds: [],
      invalidatedFrameSceneNumbers: [],
      invalidatedVideoSceneNumbers: changed ? [input.sceneNumber] : [],
      invalidatedAudioCutSceneNumbers: [],
      preservedUnchangedCount: 0,
      deletedFilesCount: 0,
      summary: changed
        ? `Frame ativo da cena #${input.sceneNumber} alterado (SHA ${input.nextFrameSha256.slice(0, 8)}): apenas os vídeos dependentes desta cena precisam de reavaliação; versões anteriores e demais cenas preservadas.`
        : `Mesmo hash de frame na cena #${input.sceneNumber}: nenhuma invalidação necessária.`,
    }
  }

  if (input.kind === 'wardrobe_changed') {
    const prevHash = computeDependencyHash(String(input.prevWardrobeValue ?? '').trim())
    const nextHash = computeDependencyHash(input.nextWardrobeValue.trim())
    const changed = prevHash !== nextHash
    const roleNeedle = norm(input.targetRoleKey)
    const affectedRefIds = new Set<string>()

    if (changed && input.graph) {
      const nodes = Object.values(input.graph.nodes)
      for (const n of nodes) {
        // Nunca invalida identidades permanentes (CharacterSheet / BandSheet) nem cenários puros
        if (n.nodeKind === 'permanent_singer_identity' || n.nodeKind === 'permanent_band_identity') continue
        if (n.roleCategory === 'scenario_primary' || n.roleCategory === 'scenario_perspective') continue
        const hay = norm(`${n.refId} ${n.entityKey} ${n.label} ${n.roleCategory}`)
        const isSingerRole = /\b(cantor|singer|vocal|protagonist)\b/.test(roleNeedle)
        const isBandRole = /\b(banda|band|musico|musician|bater|guitarr|viol|baix|teclad)\b/.test(roleNeedle)
        const matched =
          (roleNeedle && hay.includes(roleNeedle)) ||
          (isSingerRole && (n.roleCategory === 'singer_look' || n.roleCategory === 'singer_sheet' || /cantor|look/i.test(n.refId))) ||
          (isBandRole &&
            (n.roleCategory === 'band_member_look' ||
              n.roleCategory === 'band_ensemble' ||
              n.roleCategory === 'stage_wide_shot'))
        if (matched) {
          affectedRefIds.add(n.refId)
        }
      }
      // Propaga 1 nível para dependentes diretos no grafo (ex.: plano geral do palco se depender do cantor/banda)
      for (const id of [...affectedRefIds]) {
        const node = input.graph.nodes[id]
        for (const depId of node?.dependentRefIds ?? []) {
          const dep = input.graph.nodes[depId]
          if (dep && dep.roleCategory !== 'scenario_primary' && dep.roleCategory !== 'scenario_perspective') {
            affectedRefIds.add(depId)
          }
        }
      }
    }

    const affectedSceneNums = new Set<number>()
    if (changed) {
      for (const sc of input.scenes) {
        const refIds = Array.isArray(sc.attributes?.referenceIds)
          ? (sc.attributes.referenceIds as string[])
          : []
        const participants = Array.isArray(sc.attributes?.participants)
          ? (sc.attributes.participants as string[]).map(norm).join(' ')
          : ''
        const usesAffectedRef = refIds.some((id) => affectedRefIds.has(id))
        const matchesParticipant = Boolean(roleNeedle && participants.includes(roleNeedle))
        const isSingerScene =
          /\b(cantor|singer|vocal)\b/.test(roleNeedle) &&
          (sc.requiresLipSync || sc.sceneKind === 'vocal_lipsync') &&
          sc.attributes?.category !== 'INSTRUMENTAL_PERFORMANCE'
        if (usesAffectedRef || matchesParticipant || isSingerScene) {
          affectedSceneNums.add(sc.sceneNumber)
        }
      }
    }

    const affectedScenesSorted = [...affectedSceneNums].sort((a, b) => a - b)
    const preserved = Math.max(0, input.scenes.length - affectedScenesSorted.length)

    return {
      changeKind: 'wardrobe_changed',
      changed,
      changeHash: nextHash,
      invalidatedReferenceIds: [...affectedRefIds].sort(),
      invalidatedFrameSceneNumbers: affectedScenesSorted,
      invalidatedVideoSceneNumbers: affectedScenesSorted,
      invalidatedAudioCutSceneNumbers: [],
      preservedUnchangedCount: preserved,
      deletedFilesCount: 0,
      summary: changed
        ? `Figurino "${input.targetRoleKey}" alterado: ${affectedRefIds.size} referência(s) e ${affectedScenesSorted.length} cena(s) afetadas; ${preserved} cena(s) não relacionadas (ex.: B-roll/cenários puros) preservadas intactas.`
        : `Figurino "${input.targetRoleKey}" inalterado.`,
    }
  }

  // music_analysis_changed
  const prevByScene = new Map<number, string>()
  for (const cut of input.previousCuts) {
    prevByScene.set(cut.sceneNumber, computeCutDescriptorHash(cut))
  }
  const invalidatedCuts: number[] = []
  let preservedCount = 0
  for (const nextCut of input.nextCuts) {
    const nextH = computeCutDescriptorHash(nextCut)
    const prevH = prevByScene.get(nextCut.sceneNumber)
    if (!prevH || prevH !== nextH) {
      invalidatedCuts.push(nextCut.sceneNumber)
    } else {
      preservedCount += 1
    }
  }
  const nextNums = new Set(input.nextCuts.map((c) => c.sceneNumber))
  for (const prevCut of input.previousCuts) {
    if (!nextNums.has(prevCut.sceneNumber) && !invalidatedCuts.includes(prevCut.sceneNumber)) {
      invalidatedCuts.push(prevCut.sceneNumber)
    }
  }
  invalidatedCuts.sort((a, b) => a - b)
  const changed = invalidatedCuts.length > 0

  return {
    changeKind: 'music_analysis_changed',
    changed,
    changeHash: computeDependencyHash(input.nextCuts.map(computeCutDescriptorHash)),
    invalidatedReferenceIds: [],
    invalidatedFrameSceneNumbers: [], // Frames preservados salvo alteração de conceito; cortes/áudios/performances afetados são marcados
    invalidatedVideoSceneNumbers: invalidatedCuts,
    invalidatedAudioCutSceneNumbers: invalidatedCuts,
    preservedUnchangedCount: preservedCount,
    deletedFilesCount: 0,
    summary: changed
      ? `Análise musical atualizada: ${invalidatedCuts.length} corte(s)/áudio(s)/performance(s) afetados (${invalidatedCuts.map((n) => `#${n}`).join(', ')}); ${preservedCount} corte(s) inalterados preservados integralmente.`
      : `Análise musical sem diferença efetiva nos cortes (${preservedCount} preservados).`,
  }
}
