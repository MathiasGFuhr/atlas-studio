import fs from 'node:fs/promises'
import path from 'node:path'
import type { LipSyncDirectionDoc } from '../../../shared/lipSyncRefs'
import { LIPSYNC_DIRECTION_DOC_EXTENSIONS, sceneNumberFromFileName } from '../../../shared/lipSyncRefs'
import {
  looksLikeDirectionDoc,
  looksLikeFlowDirectionDoc,
  looksLikeNumberedSceneList,
  parseFlowPromptsForImport,
} from '../../../shared/scenePromptImport'
import { projectRepository } from '../../repositories/projectRepository'

const MAX_DOCUMENT_BYTES = 2 * 1024 * 1024

/** Uma lista simples só é candidata quando o nome indica que é um roteiro de imagens/Flow.
 * Não confundir a letra, o arquivo de trechos ou a lista de prompts Comfy com um roteiro Flow.
 */
function isExplicitFlowFile(fileName: string): boolean {
  const name = path.parse(fileName).name
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[_-]+/g, ' ').toLowerCase()
  return (/\bflow\b/.test(name) && /\b(?:prompts?|roteiro|imagens?|images?)\b/.test(name))
    || /\broteiro\s+(?:de\s+)?(?:imagens?|images?)\b/.test(name)
}

/** Busca somente documentos na raiz vinculada, do mais recente ao mais antigo.
 * Não analisa áudios, não importa cenas, não solicita geração e não altera o disco.
 */
export async function findFlowPromptDocument(folder: string): Promise<LipSyncDirectionDoc | null> {
  if (!folder.trim() || !path.isAbsolute(folder)) return null
  const root = path.resolve(folder)
  const candidates = []
  for (const entry of await fs.readdir(root, { withFileTypes: true })) {
    if (!entry.isFile() || !LIPSYNC_DIRECTION_DOC_EXTENSIONS.includes(path.extname(entry.name).toLowerCase())) continue
    if (sceneNumberFromFileName(entry.name) !== null) continue
    const filePath = path.join(root, entry.name)
    try {
      const stat = await fs.stat(filePath)
      if (stat.isFile() && stat.size > 0 && stat.size <= MAX_DOCUMENT_BYTES) {
        candidates.push({ fileName: entry.name, path: filePath, mtime: stat.mtimeMs })
      }
    } catch { /* arquivo removido ou inacessível durante a busca */ }
  }
  candidates.sort((a, b) => b.mtime - a.mtime || a.fileName.localeCompare(b.fileName, 'pt-BR'))
  for (const candidate of candidates) {
    try {
      // Limite aplicado também na leitura, caso o arquivo cresça enquanto é copiado para a pasta.
      const file = await fs.open(candidate.path, 'r')
      let text: string
      try {
        const before = await file.stat()
        if (!before.isFile() || before.size <= 0 || before.size > MAX_DOCUMENT_BYTES) continue
        const buffer = Buffer.alloc(before.size + 1)
        const { bytesRead } = await file.read(buffer, 0, buffer.length, 0)
        const after = await file.stat()
        if (bytesRead !== before.size || after.size !== before.size || after.mtimeMs !== before.mtimeMs) continue
        text = buffer.subarray(0, bytesRead).toString('utf8')
          .replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').trim()
      } finally { await file.close() }

      if (!looksLikeFlowDirectionDoc(text) &&
          (looksLikeDirectionDoc(text) || !isExplicitFlowFile(candidate.fileName) || !looksLikeNumberedSceneList(text))) continue
      if (!parseFlowPromptsForImport(text).length) continue
      return { fileName: candidate.fileName, path: candidate.path, text }
    } catch { /* tenta o próximo documento válido se o primeiro estiver indisponível */ }
  }
  return null
}

type ProjectFolderLookup = (projectId: string) => string | null | undefined

/** Resolve o vínculo pelo ID no processo principal; não usa a pasta do cantor ou de outro projeto. */
export async function getFlowProjectPromptDocument(
  projectId: string,
  lookup: ProjectFolderLookup = id => projectRepository.get(id)?.projectFolderPath,
): Promise<LipSyncDirectionDoc | null> {
  if (typeof projectId !== 'string' || !projectId.trim()) return null
  const folder = lookup(projectId.trim())
  return folder ? findFlowPromptDocument(folder) : null
}
