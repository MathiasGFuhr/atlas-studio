import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { resolveSceneOutputFileName } from '../../../shared/flowStudio'

const SCENE_IMAGE_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.webp']

export type MoveFlowDownloadInput = {
  tempFilePath: string
  projectFolderPath: string
  sceneNumber: number
  mimeType?: string | null
}

export type MoveFlowDownloadResult = {
  savedPath: string
  fileName: string
  replaced: boolean
}

function isDir(dir: string): boolean {
  try {
    return fs.statSync(dir).isDirectory()
  } catch {
    return false
  }
}

/**
 * Move o arquivo 4K baixado pelo Chrome diretamente para a raiz da pasta do projeto
 * com nome numerado (`1.png`, `2.png`, `3.png`...), funcionando entre discos diferentes (C:\ -> D:\)
 * e apagando o temporário da pasta Downloads.
 */
function isAllowedTempIngestSource(resolvedSrc: string): boolean {
  const norm = resolvedSrc.toLowerCase()
  if (norm.startsWith('\\\\')) return false
  const ext = path.extname(norm)
  if (!SCENE_IMAGE_EXTENSIONS.includes(ext as (typeof SCENE_IMAGE_EXTENSIONS)[number])) {
    return false
  }
  const home = os.homedir()
  const allowedRoots = [
    os.tmpdir(),
    path.join(home, 'Downloads'),
    path.join(home, 'Documents', 'FlowPilot'),
    'D:\\FlowPilot-Outputs',
  ]
    .filter(Boolean)
    .map((dir) => path.resolve(dir).toLowerCase())
  return allowedRoots.some(
    (root) => norm === root || norm.startsWith(`${root}${path.sep}`),
  ) || norm.includes(`${path.sep}.atlas-flow-tmp${path.sep}`)
}

export function moveDownloadedFileToProjectRoot(
  input: MoveFlowDownloadInput,
): MoveFlowDownloadResult {
  const rawSrc = String(input.tempFilePath ?? '').trim()
  if (!rawSrc || rawSrc.startsWith('\\\\')) {
    throw new Error('Caminho de arquivo temporário inválido ou não permitido.')
  }
  const src = path.resolve(rawSrc)
  const destDir = path.resolve(String(input.projectFolderPath ?? '').trim())
  const sceneNumber = Math.floor(Number(input.sceneNumber))

  if (!isAllowedTempIngestSource(src)) {
    throw new Error(
      'Ingestão 4K bloqueada: o arquivo temporário precisa ser uma imagem válida em Downloads ou pasta temporária autorizada.',
    )
  }
  if (!src || !fs.existsSync(src) || !fs.statSync(src).isFile()) {
    throw new Error('Arquivo temporário do download 4K não encontrado no disco.')
  }
  if (!destDir || !isDir(destDir)) {
    throw new Error('A pasta vinculada do projeto não existe no disco.')
  }
  if (!Number.isInteger(sceneNumber) || sceneNumber < 1) {
    throw new Error('Número de cena inválido para salvar a imagem.')
  }

  const extSource = input.mimeType?.trim() || path.extname(src)
  const fileName = resolveSceneOutputFileName(sceneNumber, extSource)
  const targetPath = path.join(destDir, fileName)

  // Verifica se já existe imagem numerada anterior para a mesma cena (ex.: 1.jpg -> 1.png)
  const conflicting: string[] = []
  for (const ext of SCENE_IMAGE_EXTENSIONS) {
    const candidate = path.join(destDir, `${sceneNumber}${ext}`)
    if (fs.existsSync(candidate)) {
      conflicting.push(candidate)
    }
  }
  const replaced = conflicting.length > 0

  // Copia primeiro para temporário dentro da pasta destino e faz rename atômico (seguro entre discos).
  const stagingPath = path.join(destDir, `.atlas-flow-stage-${sceneNumber}-${randomUUID()}.tmp`)
  try {
    fs.copyFileSync(src, stagingPath)
    for (const oldPath of conflicting) {
      if (oldPath.toLowerCase() !== targetPath.toLowerCase()) {
        try {
          fs.unlinkSync(oldPath)
        } catch {
          /* ignora se bloqueado */
        }
      }
    }
    fs.renameSync(stagingPath, targetPath)
  } catch (error) {
    try {
      if (fs.existsSync(stagingPath)) fs.unlinkSync(stagingPath)
    } catch {
      /* ignora */
    }
    throw error
  }

  // Remove o arquivo temporário original da pasta Downloads do Chrome (sem deixar lixo).
  if (src.toLowerCase() !== targetPath.toLowerCase()) {
    try {
      fs.unlinkSync(src)
    } catch {
      /* arquivo pode já ter sido removido */
    }
  }

  return {
    savedPath: targetPath,
    fileName,
    replaced,
  }
}

/**
 * Escaneia a pasta raiz do projeto e retorna o mapa `{ sceneNumber -> filePath }`
 * das imagens numeradas (`1.png`, `2.png`, `03.jpg`, etc.) já presentes no disco.
 */
export function scanProjectRootNumberedImages(projectFolderPath: string | null | undefined): Map<number, string> {
  const result = new Map<number, string>()
  const trimmed = String(projectFolderPath ?? '').trim()
  if (!trimmed) return result
  const root = path.resolve(trimmed)
  if (!isDir(root)) return result

  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    if (!entry.isFile()) continue
    const ext = path.extname(entry.name).toLowerCase()
    if (!SCENE_IMAGE_EXTENSIONS.includes(ext)) continue
    const stem = path.basename(entry.name, ext).trim()
    if (!/^\d+$/.test(stem)) continue
    const num = Number(stem)
    if (!Number.isInteger(num) || num < 1) continue
    if (!result.has(num)) {
      result.set(num, path.join(root, entry.name))
    }
  }

  return result
}
