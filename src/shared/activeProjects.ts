import { sameLipSyncFolder } from './lipSyncRefs'

export const MAX_OPEN_PROJECT_TABS = 12

export type ActiveProjectsState = {
  openProjectIds: string[]
  activeProjectId: string
}

export type ProjectFolderLike = {
  id: string
  name: string
  projectFolderPath?: string | null
}

/**
 * Abre um projeto na barra de projetos em andamento e o torna ativo.
 * Mantém a ordem existente caso já esteja aberto; se ultrapassar o limite,
 * fecha a aba inativa mais antiga que não esteja ocupada (ex.: gerando no Comfy).
 */
export function openProjectInTabs(
  state: ActiveProjectsState,
  projectId: string,
  busyProjectIds: ReadonlySet<string> = new Set(),
  maxTabs = MAX_OPEN_PROJECT_TABS,
): ActiveProjectsState {
  const id = projectId.trim()
  if (!id) return state
  const existing = state.openProjectIds.filter((entry) => entry.trim().length > 0)
  if (existing.includes(id)) {
    return {
      openProjectIds: existing,
      activeProjectId: id,
    }
  }
  const nextOpen = [...existing, id]
  while (nextOpen.length > maxTabs) {
    const removableIdx = nextOpen.findIndex(
      (candidate) => candidate !== id && !busyProjectIds.has(candidate),
    )
    if (removableIdx < 0) break
    nextOpen.splice(removableIdx, 1)
  }
  return {
    openProjectIds: nextOpen,
    activeProjectId: id,
  }
}

/**
 * Fecha uma aba da barra de projetos em andamento (sem apagar o projeto).
 * Projetos ocupados (ex.: gerando no ComfyUI) permanecem protegidos se listados em `protectedIds`.
 */
export function closeProjectTab(
  state: ActiveProjectsState,
  projectId: string,
  protectedIds: ReadonlySet<string> = new Set(),
): ActiveProjectsState {
  const id = projectId.trim()
  if (!id || protectedIds.has(id)) return state
  const index = state.openProjectIds.indexOf(id)
  if (index < 0) return state
  const nextOpen = state.openProjectIds.filter((entry) => entry !== id)
  if (state.activeProjectId !== id) {
    return {
      openProjectIds: nextOpen,
      activeProjectId: state.activeProjectId,
    }
  }
  const fallback = nextOpen[index] ?? nextOpen[index - 1] ?? ''
  return {
    openProjectIds: nextOpen,
    activeProjectId: fallback,
  }
}

/**
 * Reconcilia abas salvas com a lista real de projetos existentes e os projetos
 * que estão em geração no momento (sempre visíveis na barra).
 */
export function reconcileActiveProjects(
  state: ActiveProjectsState,
  validProjectIds: string[],
  busyProjectIds: string[] = [],
  preferredFallbackId = '',
  maxTabs = MAX_OPEN_PROJECT_TABS,
): ActiveProjectsState {
  const validSet = new Set(validProjectIds)
  const busySet = new Set(busyProjectIds.filter((id) => validSet.has(id)))

  const openProjectIds: string[] = []
  for (const id of state.openProjectIds) {
    if (validSet.has(id) && !openProjectIds.includes(id)) {
      openProjectIds.push(id)
    }
  }
  for (const busyId of busySet) {
    if (!openProjectIds.includes(busyId)) {
      openProjectIds.push(busyId)
    }
  }

  let activeProjectId = validSet.has(state.activeProjectId) ? state.activeProjectId : ''
  if (!activeProjectId && preferredFallbackId && validSet.has(preferredFallbackId)) {
    activeProjectId = preferredFallbackId
  }
  if (!activeProjectId) {
    activeProjectId = openProjectIds[0] ?? validProjectIds[0] ?? ''
  }
  if (activeProjectId && !openProjectIds.includes(activeProjectId)) {
    openProjectIds.unshift(activeProjectId)
  }

  while (openProjectIds.length > maxTabs) {
    const removableIdx = openProjectIds.findIndex(
      (candidate) => candidate !== activeProjectId && !busySet.has(candidate),
    )
    if (removableIdx < 0) break
    openProjectIds.splice(removableIdx, 1)
  }

  return { openProjectIds, activeProjectId }
}

/**
 * Localiza outro projeto que já seja dono da mesma pasta normalizada,
 * impedindo criar projetos duplicados disputando os mesmos arquivos.
 */
export function findProjectByFolder<T extends ProjectFolderLike>(
  projects: T[],
  folderPath: string | null | undefined,
  excludeProjectId?: string | null,
): T | null {
  const target = folderPath?.trim()
  if (!target) return null
  const excluded = excludeProjectId?.trim() || ''
  for (const project of projects) {
    if (excluded && project.id === excluded) continue
    if (sameLipSyncFolder(project.projectFolderPath, target)) {
      return project
    }
  }
  return null
}

/** Rotas da bancada do Estúdio onde a barra de projetos em andamento deve aparecer. */
export function isStudioProjectBarRoute(pathname: string): boolean {
  if (pathname === '/editor' || pathname.startsWith('/editor/')) return true
  if (pathname === '/musica' || pathname.startsWith('/musica/')) {
    return !pathname.startsWith('/musica/clipe-ia')
  }
  return false
}
