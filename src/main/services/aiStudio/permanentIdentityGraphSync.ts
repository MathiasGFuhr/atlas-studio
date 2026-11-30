import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { ArtistIdentityProfile } from '../../../shared/aiStudio/types'
import {
  resolveBandConsolidatedSheetAsset,
  resolveMusicianCanonicalOfficialAsset,
  resolveSingerCanonicalOfficialAsset,
} from '../../../shared/aiStudio/artistIdentityContinuity'
import { matchBandMemberForNode } from '../../../shared/aiStudio/flowIngredientHierarchy'
import {
  validateVisualDependencyGraph,
  type VisualDependencyGraphState,
  type VisualReferenceDependencyNode,
} from '../../../shared/aiStudio/visualDependencyEngine'

function normalizePathKey(p: string): string {
  return path.resolve(p).replace(/\//g, '\\').replace(/\\+/g, '\\').toLowerCase()
}

function readPermanentFileInfo(filePath: string): {
  localPath: string
  sha256: string
  fileSize: number
  mimeType: string
} {
  const resolved = path.resolve(filePath)
  const buf = fs.readFileSync(resolved)
  const sha256 = crypto.createHash('sha256').update(buf).digest('hex')
  const ext = path.extname(resolved).toLowerCase()
  return {
    localPath: resolved,
    sha256,
    fileSize: buf.length,
    mimeType: ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg',
  }
}

function rebuildDependentRefIds(graph: VisualDependencyGraphState): void {
  const depsMap = new Map<string, string[]>()
  for (const id of Object.keys(graph.nodes)) {
    depsMap.set(id, [])
  }
  for (const node of Object.values(graph.nodes)) {
    for (const parentId of node.upstreamRefIds) {
      const list = depsMap.get(parentId)
      if (list && !list.includes(node.refId)) {
        list.push(node.refId)
      }
    }
  }
  for (const [id, list] of depsMap.entries()) {
    graph.nodes[id]!.dependentRefIds = list
  }
}

export interface PermanentIdentitySyncResult {
  changed: boolean
  updatedSingerNodes: string[]
  updatedMusicianNodes: string[]
  bandSheetNodeId: string | null
}

/**
 * Sincroniza de forma idempotente e NÃO-DESTRUTIVA todas as raízes permanentes do grafo
 * de dependências visuais com a hierarquia oficial cadastrada do artista:
 * 1. Cantor (`permanent_singer_identity`): CharacterSheet oficial completo.
 * 2. Músicos individuais (`permanent_band_identity` exceto `perm-banda-sheet`):
 *    CharacterSheet individual completo (recorte facial apenas se não houver CharacterSheet).
 * 3. Banda consolidada (`perm-banda-sheet`): BandSheet oficial consolidada vinculada a `band_ensemble`
 *    (ex.: `ref-03-banda`) quando existente em disco.
 * 4. Plano Geral do Palco (`stage_master_composition`): garante vínculo à identidade permanente do cantor.
 *
 * NUNCA altera arquivos oficiais em disco e NUNCA sobrescreve, rejeita ou regenera imagens já geradas/aprovadas!
 */
export function syncPermanentIdentityRootsInGraph(
  graph: VisualDependencyGraphState,
  artistProfile: ArtistIdentityProfile | null,
): PermanentIdentitySyncResult {
  const result: PermanentIdentitySyncResult = {
    changed: false,
    updatedSingerNodes: [],
    updatedMusicianNodes: [],
    bandSheetNodeId: null,
  }
  if (!artistProfile) return result

  const fileExists = (p: string) => Boolean(p?.trim()) && fs.existsSync(path.resolve(p.trim()))
  const nowIso = new Date().toISOString()

  const syncNodeFile = (node: VisualReferenceDependencyNode, targetPath: string, nextLabel?: string): boolean => {
    const resolvedTarget = path.resolve(targetPath)
    if (!fs.existsSync(resolvedTarget)) return false
    const disk = readPermanentFileInfo(resolvedTarget)
    const pathDiffers =
      !node.currentLocalPath || normalizePathKey(node.currentLocalPath) !== normalizePathKey(resolvedTarget)
    const shaDiffers = node.currentSha256 !== disk.sha256
    const labelDiffers = Boolean(nextLabel && node.label !== nextLabel)
    if (!pathDiffers && !shaDiffers && !labelDiffers) return false

    node.currentLocalPath = disk.localPath
    node.currentSha256 = disk.sha256
    node.currentFileSize = disk.fileSize
    node.currentMimeType = disk.mimeType
    if (nextLabel) node.label = nextLabel
    node.updatedAt = nowIso
    return true
  }

  // 1. Raiz permanente do cantor -> CharacterSheet oficial completo
  const singerOfficial = resolveSingerCanonicalOfficialAsset(artistProfile, fileExists)
  let permSingerId: string | null = null
  for (const node of Object.values(graph.nodes)) {
    if (node.nodeKind === 'permanent_singer_identity') {
      permSingerId = node.refId
      if (singerOfficial) {
        const desiredLabel = singerOfficial.isFullSheet
          ? `Identidade Permanente Oficial — ${artistProfile.stageName} (CharacterSheet)`
          : node.label
        if (syncNodeFile(node, singerOfficial.localPath, desiredLabel)) {
          result.changed = true
          result.updatedSingerNodes.push(node.refId)
        }
      }
    }
  }

  // 2. Raízes permanentes de músicos individuais -> CharacterSheet individual completo prioritário!
  for (const node of Object.values(graph.nodes)) {
    if (
      node.nodeKind !== 'permanent_band_identity' ||
      node.roleCategory === 'permanent_band_sheet' ||
      node.refId === 'perm-banda-sheet'
    ) {
      continue
    }
    const member = matchBandMemberForNode(node, artistProfile)
    if (!member) continue
    const musicianOfficial = resolveMusicianCanonicalOfficialAsset(member, artistProfile, fileExists)
    if (!musicianOfficial) continue

    const suffix =
      musicianOfficial.ingredientType === 'musician_character_sheet'
        ? 'CharacterSheet Individual'
        : musicianOfficial.ingredientType === 'musician_body_instrument_crop'
          ? 'Corpo e Instrumento'
          : member.musicalRole || member.instrument || 'Músico'
    const desiredLabel = `Identidade Permanente Oficial — ${member.name} (${suffix})`
    if (syncNodeFile(node, musicianOfficial.localPath, desiredLabel)) {
      result.changed = true
      result.updatedMusicianNodes.push(node.refId)
    }
  }

  // 3. BandSheet consolidada oficial para geração coletiva da banda (`band_ensemble`)
  const bandSheetOfficial = resolveBandConsolidatedSheetAsset(artistProfile, fileExists)
  const ensembleNodes = Object.values(graph.nodes).filter((n) => n.nodeKind === 'band_ensemble')

  if (bandSheetOfficial && ensembleNodes.length > 0) {
    const existingBandSheetNode = Object.values(graph.nodes).find(
      (n) =>
        n.nodeKind === 'permanent_band_identity' &&
        (n.roleCategory === 'permanent_band_sheet' || n.refId === 'perm-banda-sheet'),
    )
    const bandSheetId = existingBandSheetNode?.refId ?? 'perm-banda-sheet'
    result.bandSheetNodeId = bandSheetId

    if (!existingBandSheetNode) {
      const disk = readPermanentFileInfo(bandSheetOfficial.localPath)
      const ensembleEntityKey = ensembleNodes[0]!.entityKey || `ensemble:${graph.projectId}:banda`
      const newBandSheetNode: VisualReferenceDependencyNode = {
        refId: bandSheetId,
        bracketTag: null,
        label: `Identidade Permanente Oficial — ${artistProfile.stageName} (BandSheet Consolidada)`,
        chainKind: 'band_chain',
        nodeKind: 'permanent_band_identity',
        roleCategory: 'permanent_band_sheet',
        entityKey: ensembleEntityKey,
        upstreamRefIds: [],
        dependentRefIds: [],
        dependentSceneIds: [],
        status: 'permanent_registered',
        currentVersion: 1,
        currentLocalPath: disk.localPath,
        currentRelativePath: null,
        currentSha256: disk.sha256,
        currentFileSize: disk.fileSize,
        currentMimeType: disk.mimeType,
        flowImageMetaId: null,
        externalJobId: null,
        visuallyApprovedByHuman: true,
        lockedByHuman: true,
        staleUpstream: false,
        staleNotices: [],
        sourceOrigins: [],
        versionHistory: [],
        updatedAt: nowIso,
      }
      graph.nodes[bandSheetId] = newBandSheetNode
      result.changed = true
    } else if (
      syncNodeFile(
        existingBandSheetNode,
        bandSheetOfficial.localPath,
        `Identidade Permanente Oficial — ${artistProfile.stageName} (BandSheet Consolidada)`,
      )
    ) {
      result.changed = true
    }

    // Vincula `perm-banda-sheet` como raiz oficial de cada `band_ensemble` e remove redundância de perm-musico-* no ensemble
    // (mantendo intactos todos os looks individuais `musician_wardrobe` como dependências de produção!)
    for (const ens of ensembleNodes) {
      const wardrobeUpstreams = ens.upstreamRefIds.filter(
        (id) => graph.nodes[id]?.nodeKind === 'musician_wardrobe',
      )
      const desiredUpstreams = [bandSheetId, ...wardrobeUpstreams]
      const differs =
        desiredUpstreams.length !== ens.upstreamRefIds.length ||
        desiredUpstreams.some((id, i) => ens.upstreamRefIds[i] !== id)
      if (differs) {
        ens.upstreamRefIds = desiredUpstreams
        ens.updatedAt = nowIso
        result.changed = true
      }
    }
  }

  // 4. Garantir vínculo do Plano Geral do Palco (`stage_master_composition`) à identidade permanente do cantor
  if (permSingerId) {
    for (const node of Object.values(graph.nodes)) {
      if (node.nodeKind === 'stage_master_composition' && !node.upstreamRefIds.includes(permSingerId)) {
        node.upstreamRefIds = [permSingerId, ...node.upstreamRefIds]
        node.updatedAt = nowIso
        result.changed = true
      }
    }
  }

  if (result.changed) {
    rebuildDependentRefIds(graph)
    const check = validateVisualDependencyGraph(graph)
    if (!check.valid) {
      // Nunca deixar o grafo inválido caso algum fixture legado tenha entidade diferente
      throw new Error(
        `Sincronização de identidade permanente gerou grafo inválido: ${check.issues.map((i) => i.message).join(' | ')}`,
      )
    }
    graph.updatedAt = nowIso
  }

  return result
}
