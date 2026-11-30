import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { AI_STUDIO_SUBDIRS, type AiStudioSubdir } from '../../../shared/aiStudio/types'

export interface ProjectWorkspacePaths {
  rootDir: string
  isStructuredAiStudioLayout: boolean
  subdirs: Record<AiStudioSubdir, string>
}

/**
 * Gera um diretório isolado determinístico dentro do `userData` do perfil ativo
 * para produções criadas pela interface sem pasta manual pré-selecionada.
 */
export function buildDefaultAiStudioProjectDir(
  userDataDir: string,
  projectId: string,
  projectName: string,
): string {
  const slug =
    projectName
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 42) || 'producao'
  const shortId =
    projectId
      .replace(/[^a-zA-Z0-9]/g, '')
      .slice(0, 8)
      .toLowerCase() || 'proj'
  return path.join(path.resolve(userDataDir), 'ai-studio-projects', `${slug}-${shortId}`)
}

/**
 * Inicializa a árvore 01_Audio..10_Controle apenas para produções novas do AI Studio,
 * sem alterar nem mover arquivos na raiz de projetos manuais existentes.
 */
export function ensureAiStudioProjectLayout(projectRootDir: string): ProjectWorkspacePaths {
  const rootDir = path.resolve(projectRootDir)
  fs.mkdirSync(rootDir, { recursive: true })

  const subdirs = {} as Record<AiStudioSubdir, string>
  for (const name of AI_STUDIO_SUBDIRS) {
    const full = path.join(rootDir, name)
    fs.mkdirSync(full, { recursive: true })
    subdirs[name] = full
  }

  const markerPath = path.join(subdirs['10_Controle'], 'layout.json')
  if (!fs.existsSync(markerPath)) {
    fs.writeFileSync(
      markerPath,
      JSON.stringify(
        {
          layoutVersion: 1,
          mode: 'ai-studio-structured',
          preserveManualRootCompatibility: true,
          createdAt: new Date().toISOString(),
        },
        null,
        2,
      ),
      'utf8',
    )
  }

  return {
    rootDir,
    isStructuredAiStudioLayout: true,
    subdirs,
  }
}

/**
 * Inspeção somente leitura: detecta se um projeto usa o layout estruturado do AI Studio
 * ou o layout manual clássico na raiz, sem criar pastas.
 */
export function inspectProjectLayout(projectRootDir: string): ProjectWorkspacePaths {
  const rootDir = path.resolve(projectRootDir)
  const subdirs = {} as Record<AiStudioSubdir, string>
  for (const name of AI_STUDIO_SUBDIRS) {
    subdirs[name] = path.join(rootDir, name)
  }
  const hasControlMarker = fs.existsSync(path.join(subdirs['10_Controle'], 'layout.json'))
  return {
    rootDir,
    isStructuredAiStudioLayout: hasControlMarker,
    subdirs,
  }
}

/**
 * Garante que qualquer caminho lido ou retornado por ferramenta pertença estritamente
 * ao diretório raiz do projeto (bloqueia `..`, drives diferentes e prefixos enganosos).
 */
export function resolveSafeProjectPath(projectRootDir: string, relativeOrAbsolutePath: string): string {
  const rootDir = path.resolve(projectRootDir)
  const raw = String(relativeOrAbsolutePath ?? '').trim()
  if (!raw) {
    throw new Error('Caminho de arquivo vazio.')
  }
  if (raw.includes('\0')) {
    throw new Error('Caminho inválido.')
  }

  const resolved = path.isAbsolute(raw) ? path.resolve(raw) : path.resolve(rootDir, raw)
  const rel = path.relative(rootDir, resolved)
  const escapesRoot =
    rel === '..' ||
    rel.startsWith(`..${path.sep}`) ||
    rel.startsWith('../') ||
    path.isAbsolute(rel)
  if (escapesRoot) {
    throw new Error(`Acesso bloqueado fora do diretório do projeto: ${raw}`)
  }
  return resolved
}

export function toProjectRelativePath(projectRootDir: string, targetPath: string): string {
  const safe = resolveSafeProjectPath(projectRootDir, targetPath)
  return path.relative(path.resolve(projectRootDir), safe).replace(/\\/g, '/')
}

export function sha256File(filePath: string): string {
  const buf = fs.readFileSync(filePath)
  return crypto.createHash('sha256').update(buf).digest('hex')
}

export function writeAtomicJsonArtifact(
  projectRootDir: string,
  subdir: AiStudioSubdir,
  fileName: string,
  payload: unknown,
): { absolutePath: string; relativePath: string; sha256: string } {
  const cleanName = path.basename(fileName.trim())
  if (!cleanName || cleanName !== fileName.trim() || cleanName.startsWith('.')) {
    throw new Error(`Nome de artefato inválido: ${fileName}`)
  }
  const layout = ensureAiStudioProjectLayout(projectRootDir)
  const targetPath = resolveSafeProjectPath(layout.rootDir, path.join(subdir, cleanName))
  const tempPath = `${targetPath}.${crypto.randomUUID().slice(0, 8)}.tmp`
  const content = `${JSON.stringify(payload, null, 2)}\n`
  fs.writeFileSync(tempPath, content, 'utf8')
  fs.renameSync(tempPath, targetPath)
  return {
    absolutePath: targetPath,
    relativePath: toProjectRelativePath(layout.rootDir, targetPath),
    sha256: crypto.createHash('sha256').update(content, 'utf8').digest('hex'),
  }
}

const ALLOWED_TEXT_EXTENSIONS = new Set(['.md', '.txt', '.srt', '.json', '.svg'])

/**
 * Grava de forma atômica e confinada um artefato textual (`.md`, `.txt`, `.srt`, `.json`, `.svg`)
 * dentro de uma das subpastas `01_Audio..10_Controle` (permitindo no máximo 1 subnível seguro como `placeholders/`).
 */
export function writeAtomicTextArtifact(
  projectRootDir: string,
  subdir: AiStudioSubdir,
  relativeFileName: string,
  content: string,
): { absolutePath: string; relativePath: string; sha256: string; bytes: number } {
  const normalizedRel = relativeFileName.trim().replace(/\\/g, '/')
  if (
    !normalizedRel ||
    normalizedRel.startsWith('/') ||
    normalizedRel.startsWith('.') ||
    normalizedRel.includes('..')
  ) {
    throw new Error(`Nome de artefato textual inválido: ${relativeFileName}`)
  }
  const parts = normalizedRel.split('/').filter(Boolean)
  if (parts.length === 0 || parts.length > 2 || parts.some((p) => p.startsWith('.'))) {
    throw new Error(`Profundidade de caminho não permitida em artefato textual: ${relativeFileName}`)
  }
  const ext = path.extname(parts[parts.length - 1]!).toLowerCase()
  if (!ALLOWED_TEXT_EXTENSIONS.has(ext)) {
    throw new Error(`Extensão não permitida para artefato textual (${ext}): use .md, .txt, .srt, .json ou .svg`)
  }

  const layout = ensureAiStudioProjectLayout(projectRootDir)
  const targetPath = resolveSafeProjectPath(layout.rootDir, path.join(subdir, ...parts))
  fs.mkdirSync(path.dirname(targetPath), { recursive: true })
  const normalizedContent = content.endsWith('\n') ? content : `${content}\n`
  const tempPath = `${targetPath}.${crypto.randomUUID().slice(0, 8)}.tmp`
  fs.writeFileSync(tempPath, normalizedContent, 'utf8')
  fs.renameSync(tempPath, targetPath)

  return {
    absolutePath: targetPath,
    relativePath: toProjectRelativePath(layout.rootDir, targetPath),
    sha256: crypto.createHash('sha256').update(normalizedContent, 'utf8').digest('hex'),
    bytes: Buffer.byteLength(normalizedContent, 'utf8'),
  }
}
