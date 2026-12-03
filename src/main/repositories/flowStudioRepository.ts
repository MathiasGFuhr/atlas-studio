import { randomUUID } from 'node:crypto'
import { getDb } from '../db/database'
import {
  DEFAULT_FLOW_TAG_NAMES,
  extractPromptTags,
  formatFlowTagDisplayName,
  normalizeFlowTagName,
  type FlowLipSyncScene,
  type FlowReferenceTag,
  type FlowSceneStatus,
} from '../../shared/flowStudio'

type TagRow = {
  id: string
  project_id: string
  name: string
  normalized_name: string
  alias: string | null
  image_paths_json: string | null
  created_at: string
  updated_at: string
}

type SceneRow = {
  id: string
  project_id: string
  scene_number: number
  prompt: string | null
  tag_names_json: string | null
  extra_image_paths_json: string | null
  status: string | null
  error_message: string | null
  output_path: string | null
  created_at: string
  updated_at: string
}

function parseStringArray(raw: string | null | undefined): string[] {
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.map((item) => String(item ?? '').trim()).filter(Boolean)
  } catch {
    return []
  }
}

function normalizeStatus(raw: string | null | undefined): FlowSceneStatus {
  switch (raw) {
    case 'queued':
    case 'sending':
    case 'generating':
    case 'generated':
    case 'downloaded':
    case 'error':
      return raw
    default:
      return 'pending'
  }
}

function mapTag(row: TagRow): FlowReferenceTag {
  return {
    id: row.id,
    projectId: row.project_id,
    name: row.name,
    normalizedName: row.normalized_name,
    alias: row.alias ?? '',
    imagePaths: parseStringArray(row.image_paths_json),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

function mapScene(row: SceneRow): FlowLipSyncScene {
  return {
    id: row.id,
    projectId: row.project_id,
    sceneNumber: Number(row.scene_number),
    prompt: row.prompt ?? '',
    tagNames: parseStringArray(row.tag_names_json),
    extraImagePaths: parseStringArray(row.extra_image_paths_json),
    status: normalizeStatus(row.status),
    errorMessage: row.error_message?.trim() || null,
    outputPath: row.output_path?.trim() || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

function uniqueNormalizedPaths(paths: string[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const item of paths) {
    const trimmed = String(item ?? '').trim()
    if (!trimmed) continue
    const key = trimmed.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(trimmed)
  }
  return out
}

function uniqueNormalizedTags(tags: string[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of tags) {
    const norm = normalizeFlowTagName(raw)
    if (!norm || seen.has(norm)) continue
    seen.add(norm)
    out.push(norm)
  }
  return out
}

export const flowStudioRepository = {
  /** Garante as 4 tags padrão ([cantor], [cenario], [banda], [microfone]) quando o projeto inicia. */
  ensureDefaultTags(projectId: string): FlowReferenceTag[] {
    const pid = String(projectId ?? '').trim()
    if (!pid) return []
    const existing = this.listTags(pid)
    if (existing.length > 0) return existing
    const now = new Date().toISOString()
    const db = getDb()
    for (const tagName of DEFAULT_FLOW_TAG_NAMES) {
      db.prepare(
        `INSERT OR IGNORE INTO flow_ref_tags
         (id, project_id, name, normalized_name, alias, image_paths_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, '', '[]', ?, ?)`,
      ).run(randomUUID(), pid, tagName, tagName, now, now)
    }
    db.persist()
    return this.listTags(pid)
  },

  listTags(projectId: string): FlowReferenceTag[] {
    const pid = String(projectId ?? '').trim()
    if (!pid) return []
    const rows = getDb()
      .prepare(
        `SELECT * FROM flow_ref_tags WHERE project_id = ? ORDER BY created_at ASC, name ASC`,
      )
      .all(pid) as TagRow[]
    return rows.map(mapTag)
  },

  upsertTag(input: {
    projectId: string
    name: string
    alias?: string
    imagePaths?: string[]
  }): FlowReferenceTag {
    const pid = String(input.projectId ?? '').trim()
    const displayName = formatFlowTagDisplayName(input.name)
    const normalizedName = normalizeFlowTagName(displayName)
    if (!pid || !normalizedName) {
      throw new Error('Nome de tag inválido.')
    }
    const db = getDb()
    const now = new Date().toISOString()
    const existing = db
      .prepare(`SELECT * FROM flow_ref_tags WHERE project_id = ? AND normalized_name = ?`)
      .get(pid, normalizedName) as TagRow | undefined

    if (existing) {
      const nextPaths =
        input.imagePaths !== undefined
          ? uniqueNormalizedPaths(input.imagePaths)
          : parseStringArray(existing.image_paths_json)
      const nextAlias = input.alias !== undefined ? String(input.alias).trim() : (existing.alias ?? '')
      db.prepare(
        `UPDATE flow_ref_tags
         SET name = ?, alias = ?, image_paths_json = ?, updated_at = ?
         WHERE id = ?`,
      ).run(displayName, nextAlias, JSON.stringify(nextPaths), now, existing.id)
      db.persist()
      const updated = db.prepare(`SELECT * FROM flow_ref_tags WHERE id = ?`).get(existing.id) as TagRow
      return mapTag(updated)
    }

    const id = randomUUID()
    const paths = uniqueNormalizedPaths(input.imagePaths ?? [])
    db.prepare(
      `INSERT INTO flow_ref_tags
       (id, project_id, name, normalized_name, alias, image_paths_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(id, pid, displayName, normalizedName, String(input.alias ?? '').trim(), JSON.stringify(paths), now, now)

    // Se já existem cenas cujo prompt menciona [esta_tag], revincula automaticamente!
    for (const scene of this.listScenes(pid)) {
      if (scene.tagNames.includes(normalizedName)) continue
      if (!extractPromptTags(scene.prompt).includes(normalizedName)) continue
      const nextTags = uniqueNormalizedTags([...scene.tagNames, normalizedName])
      db.prepare(`UPDATE flow_lipsync_scenes SET tag_names_json = ?, updated_at = ? WHERE id = ?`).run(
        JSON.stringify(nextTags),
        now,
        scene.id,
      )
    }

    db.persist()
    const created = db.prepare(`SELECT * FROM flow_ref_tags WHERE id = ?`).get(id) as TagRow
    return mapTag(created)
  },

  /** Liga ou desliga uma tag em todas as cenas do projeto em 1 clique. */
  setTagOnAllScenes(projectId: string, tagName: string, enabled: boolean): FlowLipSyncScene[] {
    const pid = String(projectId ?? '').trim()
    const norm = normalizeFlowTagName(tagName)
    if (!pid || !norm) return this.listScenes(pid)
    const db = getDb()
    const now = new Date().toISOString()
    for (const scene of this.listScenes(pid)) {
      const has = scene.tagNames.includes(norm)
      if (enabled && !has) {
        const next = uniqueNormalizedTags([...scene.tagNames, norm])
        db.prepare(`UPDATE flow_lipsync_scenes SET tag_names_json = ?, updated_at = ? WHERE id = ?`).run(
          JSON.stringify(next),
          now,
          scene.id,
        )
      } else if (!enabled && has) {
        const next = scene.tagNames.filter((t) => t !== norm)
        db.prepare(`UPDATE flow_lipsync_scenes SET tag_names_json = ?, updated_at = ? WHERE id = ?`).run(
          JSON.stringify(next),
          now,
          scene.id,
        )
      }
    }
    db.persist()
    return this.listScenes(pid)
  },

  removeTag(projectId: string, tagId: string): boolean {
    const db = getDb()
    const row = db
      .prepare(`SELECT id, normalized_name FROM flow_ref_tags WHERE id = ? AND project_id = ?`)
      .get(tagId, projectId) as { id: string; normalized_name: string } | undefined
    if (!row) return false
    db.prepare(`DELETE FROM flow_ref_tags WHERE id = ?`).run(tagId)
    // Remove também a tag excluída das cenas do projeto para não ficar alerta fantasma.
    const now = new Date().toISOString()
    for (const scene of this.listScenes(projectId)) {
      if (!scene.tagNames.includes(row.normalized_name)) continue
      const nextTags = scene.tagNames.filter((t) => t !== row.normalized_name)
      db.prepare(`UPDATE flow_lipsync_scenes SET tag_names_json = ?, updated_at = ? WHERE id = ?`).run(
        JSON.stringify(nextTags),
        now,
        scene.id,
      )
    }
    db.persist()
    return true
  },

  copyTagsFromProject(sourceProjectId: string, targetProjectId: string): FlowReferenceTag[] {
    const sourceTags = this.listTags(sourceProjectId)
    for (const tag of sourceTags) {
      if (tag.imagePaths.length === 0 && !tag.alias) continue
      this.upsertTag({
        projectId: targetProjectId,
        name: tag.name,
        alias: tag.alias,
        imagePaths: tag.imagePaths,
      })
    }
    return this.listTags(targetProjectId)
  },

  listScenes(projectId: string): FlowLipSyncScene[] {
    const pid = String(projectId ?? '').trim()
    if (!pid) return []
    const rows = getDb()
      .prepare(`SELECT * FROM flow_lipsync_scenes WHERE project_id = ? ORDER BY scene_number ASC`)
      .all(pid) as SceneRow[]
    return rows.map(mapScene)
  },

  /** Substitui o lote de prompts de um projeto, preservando outputPath já existente por cena. */
  replaceScenesFromPrompts(
    projectId: string,
    entries: Array<{ number: number; text: string }>,
  ): FlowLipSyncScene[] {
    const pid = String(projectId ?? '').trim()
    if (!pid) return []
    const db = getDb()
    const now = new Date().toISOString()

    const prevByNum = new Map<number, FlowLipSyncScene>()
    for (const scene of this.listScenes(pid)) {
      prevByNum.set(scene.sceneNumber, scene)
    }

    // Garante tags padrão e também cria tags detectadas nos prompts (sem apagar fotos existentes).
    this.ensureDefaultTags(pid)
    const existingTagSet = new Set(this.listTags(pid).map((t) => t.normalizedName))

    db.prepare(`DELETE FROM flow_lipsync_scenes WHERE project_id = ?`).run(pid)

    // Deduplica entradas com mesmo número de cena (mantendo a última) para evitar UNIQUE constraint failed.
    const dedupedEntries = new Map<number, string>()
    for (const entry of entries) {
      const sceneNumber = Math.max(1, Math.floor(Number(entry.number)))
      const prompt = String(entry.text ?? '').trim()
      if (!prompt) continue
      dedupedEntries.set(sceneNumber, prompt)
    }

    for (const [sceneNumber, prompt] of dedupedEntries.entries()) {
      const detectedTags = extractPromptTags(prompt)
      for (const normTag of detectedTags) {
        if (!existingTagSet.has(normTag)) {
          existingTagSet.add(normTag)
          db.prepare(
            `INSERT OR IGNORE INTO flow_ref_tags
             (id, project_id, name, normalized_name, alias, image_paths_json, created_at, updated_at)
             VALUES (?, ?, ?, ?, '', '[]', ?, ?)`,
          ).run(randomUUID(), pid, normTag, normTag, now, now)
        }
      }

      const prev = prevByNum.get(sceneNumber)
      const tagNames = detectedTags.length > 0 ? detectedTags : (prev?.tagNames ?? [])
      const extraImagePaths = prev?.extraImagePaths ?? []
      const outputPath = prev?.outputPath ?? null
      const status: FlowSceneStatus = outputPath ? 'downloaded' : 'pending'

      db.prepare(
        `INSERT OR REPLACE INTO flow_lipsync_scenes
         (id, project_id, scene_number, prompt, tag_names_json, extra_image_paths_json, status, error_message, output_path, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)`,
      ).run(
        prev?.id ?? randomUUID(),
        pid,
        sceneNumber,
        prompt,
        JSON.stringify(uniqueNormalizedTags(tagNames)),
        JSON.stringify(uniqueNormalizedPaths(extraImagePaths)),
        status,
        outputPath,
        prev?.createdAt ?? now,
        now,
      )
    }

    db.persist()
    return this.listScenes(pid)
  },

  updateScene(
    projectId: string,
    sceneNumber: number,
    patch: {
      prompt?: string
      tagNames?: string[]
      extraImagePaths?: string[]
      status?: FlowSceneStatus
      errorMessage?: string | null
      outputPath?: string | null
    },
  ): FlowLipSyncScene | null {
    const db = getDb()
    const row = db
      .prepare(`SELECT * FROM flow_lipsync_scenes WHERE project_id = ? AND scene_number = ?`)
      .get(projectId, sceneNumber) as SceneRow | undefined
    if (!row) return null

    const current = mapScene(row)
    const nextPrompt = patch.prompt !== undefined ? patch.prompt : current.prompt
    const nextTags =
      patch.tagNames !== undefined ? uniqueNormalizedTags(patch.tagNames) : current.tagNames
    const nextExtras =
      patch.extraImagePaths !== undefined
        ? uniqueNormalizedPaths(patch.extraImagePaths)
        : current.extraImagePaths
    const nextStatus = patch.status ?? current.status
    const nextError = patch.errorMessage !== undefined ? patch.errorMessage : current.errorMessage
    const nextOutput = patch.outputPath !== undefined ? patch.outputPath : current.outputPath
    const now = new Date().toISOString()

    db.prepare(
      `UPDATE flow_lipsync_scenes
       SET prompt = ?, tag_names_json = ?, extra_image_paths_json = ?, status = ?, error_message = ?, output_path = ?, updated_at = ?
       WHERE id = ?`,
    ).run(
      nextPrompt,
      JSON.stringify(nextTags),
      JSON.stringify(nextExtras),
      nextStatus,
      nextError,
      nextOutput,
      now,
      current.id,
    )
    db.persist()
    const updated = db.prepare(`SELECT * FROM flow_lipsync_scenes WHERE id = ?`).get(current.id) as SceneRow
    return mapScene(updated)
  },

  resetSceneStatuses(projectId: string, onlyErrors = false): FlowLipSyncScene[] {
    const db = getDb()
    const now = new Date().toISOString()
    if (onlyErrors) {
      db.prepare(
        `UPDATE flow_lipsync_scenes
         SET status = 'pending', error_message = NULL, updated_at = ?
         WHERE project_id = ? AND status = 'error'`,
      ).run(now, projectId)
    } else {
      db.prepare(
        `UPDATE flow_lipsync_scenes
         SET status = CASE WHEN output_path IS NOT NULL AND TRIM(output_path) != '' THEN 'downloaded' ELSE 'pending' END,
             error_message = NULL,
             updated_at = ?
         WHERE project_id = ?`,
      ).run(now, projectId)
    }
    db.persist()
    return this.listScenes(projectId)
  },

  clearScenes(projectId: string): void {
    const db = getDb()
    db.prepare(`DELETE FROM flow_lipsync_scenes WHERE project_id = ?`).run(projectId)
    db.persist()
  },

  /** Verifica se um caminho de imagem pertence a alguma tag ou cena do projeto (segurança do endpoint /api/ref-file). */
  isRegisteredReferencePath(projectId: string, candidatePath: string): boolean {
    const target = String(candidatePath ?? '').trim().toLowerCase()
    if (!target) return false
    for (const tag of this.listTags(projectId)) {
      if (tag.imagePaths.some((p) => p.trim().toLowerCase() === target)) return true
    }
    for (const scene of this.listScenes(projectId)) {
      if (scene.extraImagePaths.some((p) => p.trim().toLowerCase() === target)) return true
    }
    return false
  },

  /** Verifica se uma imagem está registrada em qualquer tag ou cena do Flow Studio (para atlas-media://). */
  isKnownImagePath(candidatePath: string): boolean {
    const target = String(candidatePath ?? '').trim().toLowerCase()
    if (!target) return false
    const db = getDb()
    const tagRows = db.prepare(`SELECT image_paths_json FROM flow_ref_tags`).all() as Array<{
      image_paths_json: string | null
    }>
    for (const row of tagRows) {
      if (parseStringArray(row.image_paths_json).some((p) => p.trim().toLowerCase() === target)) {
        return true
      }
    }
    const sceneRows = db
      .prepare(`SELECT extra_image_paths_json, output_path FROM flow_lipsync_scenes`)
      .all() as Array<{ extra_image_paths_json: string | null; output_path: string | null }>
    for (const row of sceneRows) {
      if (row.output_path?.trim().toLowerCase() === target) return true
      if (parseStringArray(row.extra_image_paths_json).some((p) => p.trim().toLowerCase() === target)) {
        return true
      }
    }
    return false
  },
}
