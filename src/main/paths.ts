import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { app } from 'electron'
import fs from 'node:fs'

const moduleDir = path.dirname(fileURLToPath(import.meta.url))

export function getMainDir(): string {
  return moduleDir
}

function copyDirIfMissing(from: string, to: string) {
  if (!fs.existsSync(from)) return
  fs.mkdirSync(to, { recursive: true })
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const src = path.join(from, entry.name)
    const dest = path.join(to, entry.name)
    if (entry.isDirectory()) {
      copyDirIfMissing(src, dest)
      continue
    }
    if (!fs.existsSync(dest)) {
      fs.copyFileSync(src, dest)
    }
  }
}

/**
 * Workspace gravável do usuário.
 * Em app instalado NÃO usa Program Files/resources (só leitura) —
 * copia o template de resources para userData na primeira execução.
 */
export function getWorkspaceRoot(): string {
  if (process.env.ATLAS_WORKSPACE_ROOT?.trim()) {
    const customWorkspace = path.resolve(process.env.ATLAS_WORKSPACE_ROOT.trim())
    fs.mkdirSync(customWorkspace, { recursive: true })
    return customWorkspace
  }

  if (app?.isPackaged) {
    const userWorkspace = path.join(getUserDataPath(), 'workspace')
    const template = path.join(process.resourcesPath, 'workspace')
    fs.mkdirSync(userWorkspace, { recursive: true })
    copyDirIfMissing(template, userWorkspace)
    return userWorkspace
  }

  const candidates = [
    path.join(process.cwd(), 'workspace'),
    ...(typeof app?.getAppPath === 'function' ? [path.join(app.getAppPath(), 'workspace')] : []),
    path.join(moduleDir, '../../workspace'),
  ]

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate
  }

  const fallback = path.join(getUserDataPath(), 'workspace')
  fs.mkdirSync(fallback, { recursive: true })
  return fallback
}

export function getUserDataPath(): string {
  if (process.env.ATLAS_USER_DATA_DIR?.trim()) {
    return path.resolve(process.env.ATLAS_USER_DATA_DIR.trim())
  }
  if (typeof app?.getPath === 'function') {
    return app.getPath('userData')
  }
  return path.join(process.env.APPDATA || process.cwd(), 'Atlas Studio')
}

export function getDatabasePath(): string {
  return path.join(getUserDataPath(), 'atlas-studio.db')
}

export function getEditorRoot(): string {
  const dir = path.join(getUserDataPath(), 'editor')
  fs.mkdirSync(dir, { recursive: true })
  return dir
}
