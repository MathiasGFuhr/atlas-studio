import fs from 'node:fs'
import path from 'node:path'
import { normalizeFlowTagName } from '../../../shared/flowStudio'
import {
  looksLikeFlowDirectionDoc,
  parseFlowPromptsForImport,
  type ImportedScenePrompt,
} from '../../../shared/scenePromptImport'

const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp'])
const DOC_EXTENSIONS = new Set(['.txt', '.md'])
const MAX_DOC_BYTES = 2 * 1024 * 1024
const REF_SUBDIRS = ['ref', 'refs', 'referencia', 'referencias', 'reference', 'references']

export function isReferenceDirectoryName(name: string): boolean {
  const normalized = name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase().replace(/^\d+[-_ ]+/, '')
  return REF_SUBDIRS.includes(normalized)
}

/** Palavras-chave musicais/visuais reconhecidas automaticamente pelo nome do arquivo na pasta do projeto. */
export const AUTO_REFERENCE_TAG_KEYWORDS = [
  'cantor',
  'banda',
  'cenario',
  'microfone',
  'violao',
  'guitarra',
  'bateria',
  'baixo',
  'piano',
  'teclado',
  'coral',
  'palco',
  'plateia',
  'figurino',
  'orquestra',
  'trompete',
  'saxofone',
  'violino',
] as const

const KEYWORD_ALIASES: Record<string, string> = {
  mic: 'microfone',
  microphone: 'microfone',
  singer: 'cantor',
  cantora: 'cantor',
  vocalista: 'cantor',
  band: 'banda',
  stage: 'palco',
  scenario: 'cenario',
  backdrop: 'cenario',
  guitar: 'guitarra',
  acoustic: 'violao',
  drums: 'bateria',
  bass: 'baixo',
  choir: 'coral',
  coro: 'coral',
  audience: 'plateia',
  crowd: 'plateia',
  outfit: 'figurino',
  roupa: 'figurino',
}

const KNOWN_KEYWORD_SET = new Set<string>(AUTO_REFERENCE_TAG_KEYWORDS)
const IGNORED_PREFIX_TOKENS = new Set(['ref', 'refs', 'referencia', 'referencias', 'foto', 'img', 'image', 'imagem'])

/**
 * Tenta deduzir a tag de referência (`cantor`, `banda`, `cenario`, `microfone`, `violao`, etc.)
 * a partir do nome de um arquivo de imagem na pasta do projeto.
 *
 * Regras:
 * - Ignora arquivos puramente numéricos (`1.png`, `02.jpg`, `16.webp`) pois são saídas de cena.
 * - Aceita colchetes no nome (`[cantor].png`, `[coral] 2.jpg`).
 * - Reconhece qualquer tag já existente no projeto (incluindo tags customizadas criadas pelo usuário).
 * - Reconhece palavras-chave conhecidas e aliases (ex.: `violão.png` -> `violao`, `mic.jpg` -> `microfone`).
 */
export function matchReferenceTagFromFileName(
  fileName: string,
  existingTagNames: Iterable<string> = [],
): string | null {
  const ext = path.extname(fileName).toLowerCase()
  if (!IMAGE_EXTENSIONS.has(ext)) return null

  const stem = path.basename(fileName, ext).trim()
  if (!stem || /^\d+$/.test(stem)) return null

  // 1) Tag explícita entre colchetes no nome do arquivo: `[cantor].png`, `[violao] 2.jpg`
  const bracketMatch = stem.match(/\[([^[\]]{1,40})\]/)
  if (bracketMatch?.[1]) {
    const norm = normalizeFlowTagName(bracketMatch[1])
    if (norm && !/^\d+$/.test(norm)) return norm
  }

  const existingSet = new Set<string>()
  for (const tag of existingTagNames) {
    const norm = normalizeFlowTagName(tag)
    if (norm) existingSet.add(norm)
  }

  // Normaliza stem completo sem acentos
  const normalizedStem = normalizeFlowTagName(stem)
  if (normalizedStem) {
    if (existingSet.has(normalizedStem)) return normalizedStem
    if (KNOWN_KEYWORD_SET.has(normalizedStem)) return normalizedStem
    if (KEYWORD_ALIASES[normalizedStem]) return KEYWORD_ALIASES[normalizedStem]
  }

  // Separa em tokens úteis (removendo números soltos e prefixos como "ref", "foto")
  const rawTokens = stem
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length > 0 && !/^\d+$/.test(token))

  const meaningful = rawTokens.filter((token) => !IGNORED_PREFIX_TOKENS.has(token))
  if (meaningful.length === 0) return null

  // Checa correspondência composta sem números (ex.: `cantor_principal 2.png` -> `cantor_principal`)
  const joined = meaningful.join('_')
  if (existingSet.has(joined)) return joined

  // Prioriza o primeiro token significativo (ex.: `cantor_frente.png`, `banda_2.jpg`, `violao_acustico.webp`)
  for (const token of meaningful) {
    if (existingSet.has(token)) return token
    if (KNOWN_KEYWORD_SET.has(token)) return token
    if (KEYWORD_ALIASES[token]) return KEYWORD_ALIASES[token]
  }

  return null
}

function isDirectory(dir: string): boolean {
  try {
    return fs.statSync(dir).isDirectory()
  } catch {
    return false
  }
}

/**
 * Escaneia a pasta raiz do projeto (e subpastas `refs/` ou `referencias/`, se existirem)
 * e agrupa as imagens encontradas por tag normalizada.
 */
export function scanFolderForReferenceTags(
  projectFolderPath: string | null | undefined,
  existingTagNames: Iterable<string> = [],
): Map<string, string[]> {
  const result = new Map<string, string[]>()
  const trimmed = String(projectFolderPath ?? '').trim()
  if (!trimmed) return result
  const root = path.resolve(trimmed)
  if (!isDirectory(root)) return result

  const dirsToScan = listWatchableReferenceDirs(root)
  const knownTags = [...existingTagNames]

  const seenPaths = new Set<string>()
  for (const dir of dirsToScan) {
    let entries: fs.Dirent[]
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true })
    } catch {
      continue
    }
    const sorted = entries
      .filter((e) => e.isFile())
      .sort((a, b) => {
        const stemA = path.basename(a.name, path.extname(a.name))
        const stemB = path.basename(b.name, path.extname(b.name))
        return (
          stemA.localeCompare(stemB, undefined, { numeric: true }) ||
          a.name.localeCompare(b.name, undefined, { numeric: true })
        )
      })

    for (const entry of sorted) {
      if (entry.name.startsWith('.')) continue
      const tag = matchReferenceTagFromFileName(entry.name, knownTags)
      if (!tag) continue
      const fullPath = path.join(dir, entry.name)
      const normPath = fullPath.toLowerCase()
      if (seenPaths.has(normPath)) continue
      seenPaths.add(normPath)
      const list = result.get(tag) ?? []
      list.push(fullPath)
      result.set(tag, list)
    }
  }

  return result
}

/** Importação manual: inclui também imagens sem tag. Não percorre árvore arbitrária nem links. */
export function scanSelectedReferenceFolder(
  folderPath: string,
  existingTagNames: Iterable<string> = [],
): Array<{ localPath: string; name: string; tagKey: string | null }> {
  const root = path.resolve(folderPath)
  const rootEntries = fs.readdirSync(root, { withFileTypes: true })
  const dirs = [root, ...rootEntries.filter(e => e.isDirectory() && isReferenceDirectoryName(e.name))
    .map(e => path.join(root, e.name))]
  const tags = [...existingTagNames]
  const seen = new Set<string>()
  const result: Array<{ localPath: string; name: string; tagKey: string | null }> = []
  for (const dir of dirs) {
    const entries = dir === root ? rootEntries : fs.readdirSync(dir, { withFileTypes: true })
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))) {
      if (!entry.isFile() || entry.name.startsWith('.') || !IMAGE_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) continue
      const localPath = path.join(dir, entry.name)
      const key = localPath.toLowerCase()
      if (seen.has(key)) continue
      seen.add(key)
      result.push({
        localPath,
        name: path.basename(entry.name, path.extname(entry.name)),
        tagKey: matchReferenceTagFromFileName(entry.name, tags),
      })
    }
  }
  return result
}

export function listWatchableReferenceDirs(projectFolderPath: string | null | undefined): string[] {
  const trimmed = String(projectFolderPath ?? '').trim()
  if (!trimmed) return []
  const root = path.resolve(trimmed)
  if (!isDirectory(root)) return []
  const dirs = [root]
  try {
    for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
      // Não segue links/junções; aceita capitalização real em qualquer sistema.
      if (entry.isDirectory() && isReferenceDirectoryName(entry.name)) dirs.push(path.join(root, entry.name))
    }
  } catch { /* a pasta pode estar temporariamente indisponível */ }

  return dirs
}

export type AutoFlowPromptDocument = {
  fileName: string
  filePath: string
  text: string
  mtimeMs: number
  signature: string
  entries: ImportedScenePrompt[]
}

const PROMPT_DOC_NAME_HINT = /(flow|prompt|dire[cç][aã]o|roteiro|cenas?|cortes?)/i

/**
 * Localiza automaticamente o documento de prompts Flow (.txt ou .md) na raiz da pasta do projeto.
 * Prioriza documentos completos de direção (`CENA/CORTE` + bloco `FLOW — IMAGEM`);
 * como fallback aceita listas numeradas (`1- ... 2- ...`) cujo nome sugira prompts/cenas.
 * Ignora arquivos puramente numéricos (`1.txt`, `02.txt`), que são trechos de áudio do LipSync.
 */
export function findFlowPromptDocumentInFolder(
  projectFolderPath: string | null | undefined,
): AutoFlowPromptDocument | null {
  const trimmed = String(projectFolderPath ?? '').trim()
  if (!trimmed) return null
  const root = path.resolve(trimmed)
  if (!isDirectory(root)) return null

  let entries: fs.Dirent[]
  try {
    entries = fs.readdirSync(root, { withFileTypes: true })
  } catch {
    return null
  }

  const directionDocs: AutoFlowPromptDocument[] = []
  const fallbackDocs: AutoFlowPromptDocument[] = []

  for (const entry of entries) {
    if (!entry.isFile() || entry.name.startsWith('.')) continue
    const ext = path.extname(entry.name).toLowerCase()
    if (!DOC_EXTENSIONS.has(ext)) continue
    const stem = path.basename(entry.name, ext).trim()
    if (!stem || /^\d+$/.test(stem)) continue

    const fullPath = path.join(root, entry.name)
    let stat: fs.Stats
    try {
      stat = fs.statSync(fullPath)
    } catch {
      continue
    }
    if (!stat.isFile() || stat.size === 0 || stat.size > MAX_DOC_BYTES) continue

    let text: string
    try {
      text = fs.readFileSync(fullPath, 'utf8').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n')
    } catch {
      continue
    }
    if (!text.trim()) continue

    const parsed = parseFlowPromptsForImport(text)
    if (parsed.length === 0) continue

    const doc: AutoFlowPromptDocument = {
      fileName: entry.name,
      filePath: fullPath,
      text,
      mtimeMs: stat.mtimeMs,
      signature: `${fullPath.toLowerCase()}::${Math.trunc(stat.mtimeMs)}::${stat.size}`,
      entries: parsed,
    }

    if (looksLikeFlowDirectionDoc(text)) {
      directionDocs.push(doc)
    } else if (PROMPT_DOC_NAME_HINT.test(stem)) {
      fallbackDocs.push(doc)
    }
  }

  directionDocs.sort((a, b) => b.mtimeMs - a.mtimeMs)
  if (directionDocs[0]) return directionDocs[0]

  fallbackDocs.sort((a, b) => b.mtimeMs - a.mtimeMs)
  return fallbackDocs[0] ?? null
}
