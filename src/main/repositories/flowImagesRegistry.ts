import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { getDb } from '../db/database'
import { isReferenceDirectoryName, matchReferenceTagFromFileName, scanSelectedReferenceFolder } from '../services/flow/flowFolderSync'
import { flowVideoRepository } from './flowVideoRepository'
import { flowStudioRepository } from './flowStudioRepository'
import { lipSyncRefRepository } from './lipSyncRefRepository'
import { scanProjectRootNumberedImages } from '../services/flow/flowIngest'
import { projectRepository } from './projectRepository'
import { normalizeFlowTagName } from '../../shared/flowStudio'
import {
  inferRefTypeFromText,
  type FlowImageApprovalStatus,
  type FlowImageRefType,
  type FlowImageSourceOrigin,
  type FlowProjectImageItem,
} from '../../shared/flowVideo'

type MetaRow = {
  id: string
  project_id: string
  local_path: string
  name: string
  tag_key: string | null
  ref_type: string
  origin: string
  approval_status: string
  reusable: number
  scene_number: number | null
  file_hash: string | null
  upload_rights_consented?: number | null
  rights_review?: string | null
  created_at: string
  updated_at: string
}

const hashCache = new Map<string, { sig: string; hash: string }>()
const cachedListByProject = new Map<string, { at: number; items: FlowProjectImageItem[] }>()

export function invalidateFlowImagesCache(projectId?: string) {
  if (projectId) {
    cachedListByProject.delete(projectId.trim())
  } else {
    cachedListByProject.clear()
  }
}

function mimeFromExt(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase()
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg'
  if (ext === '.webp') return 'image/webp'
  if (ext === '.gif') return 'image/gif'
  return 'image/png'
}

function statAndHash(filePath: string): {
  exists: boolean
  size: number | null
  hash: string | null
} {
  try {
    const resolved = path.resolve(filePath)
    const stat = fs.statSync(resolved)
    if (!stat.isFile()) return { exists: false, size: null, hash: null }
    const sig = `${Math.trunc(stat.mtimeMs)}:${stat.size}`
    const cached = hashCache.get(resolved.toLowerCase())
    if (cached && cached.sig === sig) {
      return { exists: true, size: stat.size, hash: cached.hash }
    }
    const buf = fs.readFileSync(resolved)
    const hash = crypto.createHash('sha256').update(buf).digest('hex').slice(0, 16)
    hashCache.set(resolved.toLowerCase(), { sig, hash })
    return { exists: true, size: stat.size, hash }
  } catch {
    return { exists: false, size: null, hash: null }
  }
}

function normalizeApproval(raw: string | null | undefined): FlowImageApprovalStatus {
  if (raw === 'approved' || raw === 'rejected') return raw
  return 'pending'
}

function normalizeRefType(raw: string | null | undefined): FlowImageRefType {
  switch (raw) {
    case 'cantor':
    case 'banda':
    case 'cenario':
    case 'microfone':
    case 'personagem':
    case 'objeto':
    case 'imagem_aprovada':
      return raw
    default:
      return 'outro'
  }
}

function normalizeOrigin(raw: string | null | undefined): FlowImageSourceOrigin {
  switch (raw) {
    case 'flow_tag':
    case 'flow_scene_output':
    case 'lipsync_ref':
    case 'project_folder':
    case 'video_generated':
      return raw
    default:
      return 'flow_tag'
  }
}

function buildImageMetaId(projectId: string, resolvedPath: string): string {
  const normKey = resolvedPath.toLowerCase()
  return `img-${crypto.createHash('sha1').update(`${projectId}::${normKey}`).digest('hex').slice(0, 16)}`
}

/**
 * Busca linha em `flow_images_meta` de forma segura para Unicode (ex.: "À", "Á", "É", "Ç").
 * O `LOWER()` nativo do SQLite converte apenas ASCII (A-Z) e falha quando o caminho contém
 * acentos maiúsculos em pastas do Windows (ex.: `À Meia-Noite Eu Vou Cantar`).
 */
function findMetaRowByProjectPath(projectId: string, resolvedPath: string): MetaRow | undefined {
  const db = getDb()
  const expectedId = buildImageMetaId(projectId, resolvedPath)
  const byId = db
    .prepare(`SELECT * FROM flow_images_meta WHERE id = ? AND project_id = ?`)
    .get(expectedId, projectId) as MetaRow | undefined
  if (byId) return byId
  const byExact = db
    .prepare(`SELECT * FROM flow_images_meta WHERE project_id = ? AND local_path = ?`)
    .get(projectId, resolvedPath) as MetaRow | undefined
  if (byExact) return byExact
  const normTarget = resolvedPath.toLowerCase()
  const rows = db
    .prepare(`SELECT * FROM flow_images_meta WHERE project_id = ?`)
    .all(projectId) as MetaRow[]
  return rows.find((r) => path.resolve(r.local_path).toLowerCase() === normTarget)
}

function upsertImageRecord(input: {
  projectId: string
  localPath: string
  name: string
  tagKey: string | null
  refType: FlowImageRefType
  origin: FlowImageSourceOrigin
  defaultApproval: FlowImageApprovalStatus
  defaultReusable: boolean
  /** Concedido por ação explícita ou por autorização persistida para a pasta de referências. */
  defaultUploadRightsConsented?: boolean
  sceneNumber?: number | null
  /** Promove apenas uma descoberta ainda não revisada, nunca uma decisão manual. */
  promoteDiscovered?: boolean
  includeLegacy?: boolean
}): boolean {
  const resolved = path.resolve(input.localPath)
  const db = getDb()
  const existing = findMetaRowByProjectPath(input.projectId, resolved)

  const fileInfo = statAndHash(resolved)
  const now = new Date().toISOString()

  if (existing) {
    const nextHash = fileInfo.hash ?? existing.file_hash
    // Uma linha antiga sem prova de revisão só pode ser recuperada por autorização explícita,
    // e alterações antigas são preservadas (podem representar revogação de direitos).
    const unreviewed = existing.rights_review === 'unreviewed' ||
      (input.includeLegacy && existing.rights_review === 'legacy' && existing.created_at === existing.updated_at)
    const canPromote = input.promoteDiscovered && input.defaultUploadRightsConsented && unreviewed &&
      fileInfo.exists && existing.approval_status === 'approved' && Boolean(existing.reusable) &&
      !existing.upload_rights_consented
    if (canPromote) {
      db.prepare(`UPDATE flow_images_meta SET name = ?, tag_key = ?, ref_type = ?, origin = ?,
        upload_rights_consented = 1, rights_review = 'granted', file_hash = ?, updated_at = ? WHERE id = ?`)
        .run(input.name, input.tagKey, input.refType, input.origin, nextHash, now, existing.id)
      return true
    }
    if (nextHash !== existing.file_hash || existing.local_path !== resolved) {
      db.prepare(
        `UPDATE flow_images_meta
         SET local_path = ?, file_hash = ?, scene_number = COALESCE(?, scene_number), updated_at = ?
         WHERE id = ?`,
      ).run(resolved, nextHash, input.sceneNumber ?? null, now, existing.id)
      return true
    }
    return false
  }

  const id = buildImageMetaId(input.projectId, resolved)
  db.prepare(
    `INSERT OR IGNORE INTO flow_images_meta
     (id, project_id, local_path, name, tag_key, ref_type, origin, approval_status, reusable, upload_rights_consented, rights_review, scene_number, file_hash, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    input.projectId,
    resolved,
    input.name,
    input.tagKey,
    input.refType,
    input.origin,
    input.defaultApproval,
    input.defaultReusable ? 1 : 0,
    input.defaultUploadRightsConsented && fileInfo.exists ? 1 : 0,
    input.defaultUploadRightsConsented && fileInfo.exists ? 'granted' : 'unreviewed',
    input.sceneNumber ?? null,
    fileInfo.hash,
    now,
    now,
  )
  return true
}

export const flowImagesRegistry = {
  /** Autorização por projeto e pasta física; uma troca de pasta nunca herda o consentimento. */
  isFolderAutoApprovalEnabled(projectId: string): boolean {
    const project = projectRepository.get(projectId)
    if (!project?.projectFolderPath) return false
    try {
      const root = fs.realpathSync(project.projectFolderPath)
      const row = getDb().prepare('SELECT value FROM app_settings WHERE key = ?')
        .get(`flow_reference_folder_consent:${projectId}`) as { value: string } | undefined
      return row?.value === root
    } catch { return false }
  },

  setFolderAutoApproval(projectId: string, enabled: boolean): void {
    const project = projectRepository.get(projectId)
    if (!project) throw new Error('Projeto não encontrado.')
    const db = getDb()
    const key = `flow_reference_folder_consent:${projectId}`
    if (enabled) {
      if (!project.projectFolderPath || !fs.statSync(project.projectFolderPath).isDirectory()) throw new Error('Vincule uma pasta válida ao projeto.')
      const root = fs.realpathSync(project.projectFolderPath)
      db.prepare('INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, root)
    } else {
      db.prepare('DELETE FROM app_settings WHERE key = ?').run(key)
    }
    db.persist()
    invalidateFlowImagesCache(projectId)
  },

  /** Apenas arquivos identificados como tags dentro da pasta autorizada, nunca saídas numeradas ou links externos. */
  registerFolderTagReferences(projectId: string, entries: Array<{ name: string; normalizedName: string; imagePaths: string[] }>, includeLegacy = false): boolean {
    const project = projectRepository.get(projectId)
    if (!project?.projectFolderPath) return false
    let root: string
    try { root = fs.realpathSync(project.projectFolderPath) } catch { return false }
    const authorized = this.isFolderAutoApprovalEnabled(projectId)
    let changed = false
    for (const tag of entries) {
      for (const localPath of tag.imagePaths) {
        try {
          if (!path.isAbsolute(localPath) || !fs.lstatSync(localPath).isFile() || !['.png', '.jpg', '.jpeg', '.webp'].includes(path.extname(localPath).toLowerCase())) continue
          const relative = path.relative(root, fs.realpathSync(localPath))
          if (!relative || relative.startsWith('..' + path.sep) || relative === '..' || path.isAbsolute(relative)) continue
          const parts = relative.split(path.sep)
          if (parts.length > 2 || (parts.length === 2 && !isReferenceDirectoryName(parts[0]))) continue
          if (matchReferenceTagFromFileName(parts[parts.length - 1], [tag.normalizedName]) !== tag.normalizedName) continue
          if (fs.statSync(localPath).size === 0) continue
        } catch { continue }
        if (/^\d+$/.test(path.basename(localPath, path.extname(localPath)).trim())) continue
        const name = path.basename(localPath, path.extname(localPath))
        changed = upsertImageRecord({
          projectId, localPath, name: `${tag.name} · ${name}`, tagKey: tag.normalizedName,
          refType: inferRefTypeFromText(tag.normalizedName), origin: 'flow_tag', defaultApproval: 'approved', defaultReusable: true,
          defaultUploadRightsConsented: authorized, promoteDiscovered: authorized, includeLegacy: authorized && includeLegacy,
        }) || changed
      }
    }
    if (changed) { getDb().persist(); invalidateFlowImagesCache(projectId) }
    return changed
  },

  /**
   * Sincroniza automaticamente as referências e imagens aprovadas da aba Images
   * (`flow_ref_tags`, saídas 4K das cenas, `lipsync_refs` e imagens numeradas na pasta do projeto).
   */
  syncProjectImages(projectId: string): FlowProjectImageItem[] {
    const pid = String(projectId ?? '').trim()
    if (!pid) return []
    const project = projectRepository.get(pid)
    if (!project) return []

    let changed = false

    // 1) Tags da aba Images/Flow (`[cantor]`, `[banda]`, `[cenario]`, `[microfone]`...)
    const tags = flowStudioRepository.listTags(pid)
    for (const tag of tags) {
      const refType = inferRefTypeFromText(tag.normalizedName || tag.name)
      for (const imgPath of tag.imagePaths) {
        if (!imgPath.trim()) continue
        const fileName = path.basename(imgPath, path.extname(imgPath))
        if (
          upsertImageRecord({
            projectId: pid,
            localPath: imgPath,
            name: `${tag.name} · ${fileName}`,
            tagKey: tag.normalizedName,
            refType,
            origin: 'flow_tag',
            defaultApproval: 'approved',
            defaultReusable: true,
          })
        ) {
          changed = true
        }
      }
    }

    // 2) Imagens geradas/salvas por cena na aba Images (`flow_lipsync_scenes` + raiz `1.png`, `2.png`...)
    const flowScenes = flowStudioRepository.listScenes(pid)
    const diskImages = scanProjectRootNumberedImages(project.projectFolderPath)
    const sceneOutputSeen = new Set<string>()
    for (const scene of flowScenes) {
      const candidate = scene.outputPath || diskImages.get(scene.sceneNumber) || null
      if (!candidate) continue
      const resolved = path.resolve(candidate)
      sceneOutputSeen.add(resolved.toLowerCase())
      if (
        upsertImageRecord({
          projectId: pid,
          localPath: resolved,
          name: `Cena ${String(scene.sceneNumber).padStart(2, '0')} (${path.basename(resolved)})`,
          tagKey: null,
          refType: 'imagem_aprovada',
          origin: 'flow_scene_output',
          defaultApproval: scene.status === 'downloaded' ? 'approved' : 'pending',
          defaultReusable: scene.status === 'downloaded',
          sceneNumber: scene.sceneNumber,
        })
      ) {
        changed = true
      }
    }
    for (const [sceneNum, diskPath] of diskImages.entries()) {
      const resolved = path.resolve(diskPath)
      if (sceneOutputSeen.has(resolved.toLowerCase())) continue
      if (
        upsertImageRecord({
          projectId: pid,
          localPath: resolved,
          name: `Cena ${String(sceneNum).padStart(2, '0')} (${path.basename(resolved)})`,
          tagKey: null,
          refType: 'imagem_aprovada',
          origin: 'project_folder',
          defaultApproval: 'approved',
          defaultReusable: true,
          sceneNumber: sceneNum,
        })
      ) {
        changed = true
      }
    }

    // 3) Referências da aba Lipsync (`lipsync_refs`) vinculadas ao mesmo projeto
    const lipRefs = lipSyncRefRepository.list({ projectId: pid, status: 'active' })
    for (const ref of lipRefs) {
      if (!ref.imagePath?.trim()) continue
      const refType: FlowImageRefType = ref.subject === 'band' ? 'banda' : 'cantor'
      if (
        upsertImageRecord({
          projectId: pid,
          localPath: ref.imagePath,
          name: ref.label?.trim() || path.basename(ref.imagePath),
          tagKey: normalizeFlowTagName(ref.label || refType),
          refType,
          origin: 'lipsync_ref',
          defaultApproval: 'approved',
          defaultReusable: true,
        })
      ) {
        changed = true
      }
    }

    if (changed) {
      getDb().persist()
    }
    const items = this.listProjectImages(pid)
    cachedListByProject.set(pid, { at: Date.now(), items })
    return items
  },

  /** Evita rescan completo da pasta e hash em disco quando já sincronizado recentemente. */
  syncProjectImagesIfStale(projectId: string, maxAgeMs = 5_000): FlowProjectImageItem[] {
    const pid = String(projectId ?? '').trim()
    if (!pid) return []
    const cached = cachedListByProject.get(pid)
    if (cached && Date.now() - cached.at < maxAgeMs) {
      return cached.items
    }
    return this.syncProjectImages(pid)
  },

  listProjectImages(projectId: string): FlowProjectImageItem[] {
    const pid = String(projectId ?? '').trim()
    if (!pid) return []
    const rows = getDb()
      .prepare(
        `SELECT * FROM flow_images_meta
         WHERE project_id = ?
         ORDER BY
           CASE origin
             WHEN 'flow_tag' THEN 0
             WHEN 'flow_scene_output' THEN 1
             WHEN 'lipsync_ref' THEN 2
             ELSE 3
           END,
           COALESCE(scene_number, 9999) ASC,
           created_at ASC`,
      )
      .all(pid) as MetaRow[]

    return rows.map((row) => {
      const fileInfo = statAndHash(row.local_path)
      return {
        id: row.id,
        projectId: row.project_id,
        name: row.name,
        tagKey: row.tag_key?.trim() || null,
        type: normalizeRefType(row.ref_type),
        origin: normalizeOrigin(row.origin),
        localPath: row.local_path,
        exists: fileInfo.exists,
        approvalStatus: normalizeApproval(row.approval_status),
        reusable: Boolean(row.reusable),
        sceneNumber: row.scene_number != null ? Number(row.scene_number) : null,
        fileHash: fileInfo.hash ?? row.file_hash ?? null,
        fileSize: fileInfo.size,
        mimeType: mimeFromExt(row.local_path),
        uploadRightsConsented: Boolean(row.upload_rights_consented),
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      }
    })
  },

  getById(id: string): FlowProjectImageItem | null {
    const row = getDb().prepare(`SELECT * FROM flow_images_meta WHERE id = ?`).get(id) as
      | MetaRow
      | undefined
    if (!row) return null
    const fileInfo = statAndHash(row.local_path)
    return {
      id: row.id,
      projectId: row.project_id,
      name: row.name,
      tagKey: row.tag_key?.trim() || null,
      type: normalizeRefType(row.ref_type),
      origin: normalizeOrigin(row.origin),
      localPath: row.local_path,
      exists: fileInfo.exists,
      approvalStatus: normalizeApproval(row.approval_status),
      reusable: Boolean(row.reusable),
      sceneNumber: row.scene_number != null ? Number(row.scene_number) : null,
      fileHash: fileInfo.hash ?? row.file_hash ?? null,
      fileSize: fileInfo.size,
      mimeType: mimeFromExt(row.local_path),
      uploadRightsConsented: Boolean(row.upload_rights_consented),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }
  },

  updateImageMeta(
    id: string,
    patch: {
      name?: string
      type?: FlowImageRefType
      approvalStatus?: FlowImageApprovalStatus
      reusable?: boolean
      tagKey?: string | null
      uploadRightsConsented?: boolean
    },
  ): FlowProjectImageItem | null {
    const current = this.getById(id)
    if (!current) return null
    const db = getDb()
    const now = new Date().toISOString()
    const rejected = (patch.approvalStatus ?? current.approvalStatus) === 'rejected'
    db.prepare(
      `UPDATE flow_images_meta
       SET name = ?, ref_type = ?, approval_status = ?, reusable = ?, tag_key = ?, upload_rights_consented = ?,
           rights_review = CASE WHEN ? = 1 THEN 'manual' ELSE rights_review END, updated_at = ?
       WHERE id = ?`,
    ).run(
      patch.name !== undefined ? patch.name.trim() || current.name : current.name,
      patch.type ?? current.type,
      patch.approvalStatus ?? current.approvalStatus,
      (!rejected && (patch.reusable !== undefined ? patch.reusable : current.reusable)) ? 1 : 0,
      patch.tagKey !== undefined ? patch.tagKey : current.tagKey,
      (!rejected && (patch.uploadRightsConsented !== undefined
        ? patch.uploadRightsConsented
        : Boolean(current.uploadRightsConsented)))
        ? 1
        : 0,
      patch.approvalStatus !== undefined || patch.reusable !== undefined || patch.uploadRightsConsented !== undefined ? 1 : 0,
      now,
      id,
    )
    db.persist()
    invalidateFlowImagesCache(current.projectId)
    return this.getById(id)
  },

  /**
   * Novas referências adicionadas intencionalmente são aprovadas e autorizadas.
   * A seleção explícita também recupera cadastros passivos sem decisão manual.
   * Recusas e revogações permanecem intactas.
   */
  registerExplicitTagReferences(projectId: string, entries: Array<{ name: string; normalizedName: string; imagePaths: string[] }>): void {
    if (!projectRepository.get(projectId)) throw new Error('Projeto não encontrado.')
    let changed = false
    for (const tag of entries) {
      for (const localPath of tag.imagePaths) {
        if (!path.isAbsolute(localPath) || !statAndHash(localPath).exists ||
          !['.png', '.jpg', '.jpeg', '.webp'].includes(path.extname(localPath).toLowerCase())) continue
        const name = path.basename(localPath, path.extname(localPath))
        changed = upsertImageRecord({
          projectId, localPath, name: `${tag.name} · ${name}`, tagKey: tag.normalizedName,
          refType: inferRefTypeFromText(tag.normalizedName), origin: 'flow_tag',
          defaultApproval: 'approved', defaultReusable: true, defaultUploadRightsConsented: true, promoteDiscovered: true, includeLegacy: true,
        }) || changed
      }
    }
    if (changed) getDb().persist()
    invalidateFlowImagesCache(projectId)
  },

  /** Importação explícita: novos arquivos da pasta escolhida já têm aprovação e autorização. */
  importReferenceFolder(projectId: string, folderPath: string): { images: FlowProjectImageItem[]; imported: number; alreadyRegistered: number } {
    if (!projectRepository.get(projectId)) throw new Error('Projeto não encontrado.')
    const tags = flowStudioRepository.listTags(projectId)
    const byTag = new Map(tags.map(t => [t.normalizedName, t]))
    const entries = scanSelectedReferenceFolder(folderPath, byTag.keys())
    const knownPaths = new Set(this.listProjectImages(projectId).map(img => path.resolve(img.localPath).toLowerCase()))
    const group = new Map<string, string[]>()
    let imported = 0
    for (const entry of entries) {
      if (!knownPaths.has(entry.localPath.toLowerCase())) imported++
      if (entry.tagKey) {
        const paths = group.get(entry.tagKey) ?? []
        paths.push(entry.localPath)
        group.set(entry.tagKey, paths)
      }
      upsertImageRecord({
        projectId, localPath: entry.localPath,
        name: entry.tagKey ? `${entry.tagKey} · ${entry.name}` : entry.name,
        tagKey: entry.tagKey, refType: inferRefTypeFromText(entry.tagKey),
        origin: entry.tagKey ? 'flow_tag' : 'project_folder',
        defaultApproval: 'approved', defaultReusable: true, defaultUploadRightsConsented: true, promoteDiscovered: true, includeLegacy: true,
      })
    }
    for (const [tagKey, paths] of group) {
      const existing = byTag.get(tagKey)
      const merged = new Map((existing?.imagePaths ?? []).map(p => [path.resolve(p).toLowerCase(), p]))
      for (const p of paths) if (!merged.has(p.toLowerCase())) merged.set(p.toLowerCase(), p)
      if (!existing || merged.size !== existing.imagePaths.length) {
        flowStudioRepository.upsertTag({ projectId, name: existing?.name ?? tagKey, alias: existing?.alias, imagePaths: [...merged.values()] })
      }
    }
    if (entries.length) getDb().persist()
    invalidateFlowImagesCache(projectId)
    return { images: this.listProjectImages(projectId), imported, alreadyRegistered: entries.length - imported }
  },

  /** Resolve exclusivamente um asset ativo de imagem pertencente ao mesmo projeto. */
  registerGeneratedAssetReference(projectId: string, assetId: string): FlowProjectImageItem {
    const found = flowVideoRepository.getActiveImageAssetForReference(projectId, assetId)
    if (!found) throw new Error('Imagem gerada não encontrada neste projeto.')
    const { asset, sceneNumber } = found
    if (asset.approvalStatus === 'rejected') throw new Error('A imagem gerada foi rejeitada. Escolha outra versão ou aprove-a novamente.')
    if (!statAndHash(asset.filePath).exists || !['.png', '.jpg', '.jpeg', '.webp'].includes(path.extname(asset.filePath).toLowerCase())) {
      throw new Error('Arquivo da imagem gerada indisponível ou incompatível.')
    }
    const existingRow = findMetaRowByProjectPath(projectId, path.resolve(asset.filePath))
    const existing = existingRow ? this.getById(existingRow.id) : null
    if (existing?.approvalStatus === 'rejected') throw new Error('Esta referência foi rejeitada. Aprove-a novamente na biblioteca antes de reutilizar.')
    // Selecionar intencionalmente uma imagem gerada é autorização para essa referência.
    // Não aprova o resultado original da cena, nem modifica outras versões.
    const registered = this.registerImage({
      projectId, localPath: asset.filePath,
      name: `Cena ${String(sceneNumber).padStart(2, '0')} · v${asset.version}`,
      type: 'imagem_aprovada', origin: 'video_generated',
      approvalStatus: 'approved', reusable: true, uploadRightsConsented: true, sceneNumber,
    })
    // A imagem pode já ter sido registrada automaticamente como saída de uma cena.
    // O gesto explícito de arrastar/usar como referência autoriza exatamente essa imagem.
    if (existing && (!registered.uploadRightsConsented || registered.approvalStatus !== 'approved' || !registered.reusable)) {
      return this.updateImageMeta(registered.id, { approvalStatus: 'approved', reusable: true, uploadRightsConsented: true })!
    }
    return registered
  },

  /** Registra manualmente uma imagem aprovada/gerada no registro da aba Images sem duplicar arquivo. */
  registerImage(input: {
    projectId: string
    localPath: string
    name: string
    tagKey?: string | null
    type?: FlowImageRefType
    origin?: FlowImageSourceOrigin
    approvalStatus?: FlowImageApprovalStatus
    reusable?: boolean
    uploadRightsConsented?: boolean
    sceneNumber?: number | null
  }): FlowProjectImageItem {
    upsertImageRecord({
      projectId: input.projectId,
      localPath: input.localPath,
      name: input.name,
      tagKey: input.tagKey ?? null,
      refType: input.type ?? 'imagem_aprovada',
      origin: input.origin ?? 'video_generated',
      defaultApproval: input.approvalStatus ?? 'approved',
      defaultReusable: input.reusable ?? true,
      defaultUploadRightsConsented: input.uploadRightsConsented === true,
      sceneNumber: input.sceneNumber ?? null,
    })
    getDb().persist()
    invalidateFlowImagesCache(input.projectId)
    const resolved = path.resolve(input.localPath)
    const row = findMetaRowByProjectPath(input.projectId, resolved)
    if (!row) {
      throw new Error(`Falha ao localizar imagem registrada no catálogo do projeto: ${resolved}`)
    }
    return this.getById(row.id)!
  },

  isKnownImagePath(candidatePath: string): boolean {
    const raw = String(candidatePath ?? '').trim()
    if (!raw) return false
    const resolved = path.resolve(raw)
    const target = resolved.toLowerCase()
    const db = getDb()
    const row = db
      .prepare(`SELECT 1 AS ok FROM flow_images_meta WHERE local_path = ? OR LOWER(local_path) = ? LIMIT 1`)
      .get(resolved, target) as { ok: number } | undefined
    if (row) return true
    if (/[^\x20-\x7e]/.test(resolved)) {
      const all = db.prepare(`SELECT local_path FROM flow_images_meta`).all() as Array<{ local_path: string }>
      return all.some((r) => path.resolve(r.local_path).toLowerCase() === target)
    }
    return false
  },
}
