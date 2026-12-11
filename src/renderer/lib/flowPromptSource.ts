const FLOW_SOURCE_STORAGE_KEY = 'atlas.flow.prompts.source'

export function readFlowSource(): string {
  try {
    return window.localStorage.getItem(FLOW_SOURCE_STORAGE_KEY) ?? ''
  } catch {
    return ''
  }
}

export function writeFlowSource(value: string): void {
  try {
    if (value) window.localStorage.setItem(FLOW_SOURCE_STORAGE_KEY, value)
    else window.localStorage.removeItem(FLOW_SOURCE_STORAGE_KEY)
  } catch {
    // armazenamento cheio ou indisponível: a sessão atual continua na memória
  }
}

const LIPSYNC_PROJECT_STORAGE_KEY = 'atlas.lipsync.project'

/** Projeto aberto por último na aba Lipsync; a aba Flow usa para saber quais cenas já têm imagem. */
export function readLipsyncProjectId(): string {
  try {
    return window.localStorage.getItem(LIPSYNC_PROJECT_STORAGE_KEY) ?? ''
  } catch {
    return ''
  }
}

export function writeLipsyncProjectId(projectId: string): void {
  try {
    if (projectId) window.localStorage.setItem(LIPSYNC_PROJECT_STORAGE_KEY, projectId)
    else window.localStorage.removeItem(LIPSYNC_PROJECT_STORAGE_KEY)
  } catch {
    // sem armazenamento: a aba Flow cai no primeiro projeto
  }
}
