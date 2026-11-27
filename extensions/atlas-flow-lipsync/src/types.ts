export type FlowSceneStatus =
  | 'pending'
  | 'queued'
  | 'sending'
  | 'generating'
  | 'generated'
  | 'downloaded'
  | 'error'

export type FlowQueueRunState = 'idle' | 'running' | 'paused' | 'blocked' | 'completed'

export type FlowReferenceTag = {
  id: string
  projectId: string
  name: string
  normalizedName: string
  alias: string
  imagePaths: string[]
}

export type FlowScenePayload = {
  id: string
  sceneNumber: number
  rawPrompt: string
  cleanPrompt: string
  tagNames: string[]
  missingTags: string[]
  referenceImagePaths: string[]
  referenceCacheKey: string
  status: FlowSceneStatus
  errorMessage: string | null
  outputPath: string | null
}

export type FlowProjectSnapshot = {
  projectId: string
  projectName: string
  channelName: string | null
  projectFolderPath: string | null
  folderExists: boolean
  concurrency: number
  dispatchDelayMs: number
  tags: FlowReferenceTag[]
  scenes: FlowScenePayload[]
  savedSceneNumbers?: number[]
  updatedAt: string
}

export type AtlasBridgeConfig = {
  port: number
  token: string
}

export type FlowDiagnosticReport = {
  ready: boolean
  url: string
  checks: {
    promptInput: boolean
    submitButton: boolean
    fileInput: boolean
    inFlightCount: number
    blocker: string | null
  }
}

export type SerializedRefFile = {
  /** Nome padronizado usado ao subir pelo botão 1 (ex.: atlas-ref-cantor.png). */
  name: string
  /** Nome original do arquivo na pasta do projeto (ex.: cantor.png). */
  originalName: string
  /** Nome da tag associada (ex.: cantor, banda, cenario, microfone). */
  tagName: string
  mime: string
  base64: string
}

export type SelectedFlowCardSummary = {
  sceneNumber: number
  src: string
}

export type ContentRequest =
  | { type: 'FLOW_DIAGNOSE' }
  | { type: 'FLOW_GET_INFLIGHT' }
  | {
      type: 'FLOW_PRELOAD_REFERENCES'
      files: SerializedRefFile[]
      force?: boolean
    }
  | {
      type: 'FLOW_DISPATCH_SCENE'
      sceneNumber: number
      cleanPrompt: string
      referenceCacheKey: string
      files: SerializedRefFile[]
    }
  | {
      type: 'FLOW_SET_SELECTION_MODE'
      enabled: boolean
      nextSceneNumber: number
      maxSceneNumber: number
    }
  | { type: 'FLOW_SET_TARGET_SCENE'; sceneNumber: number }
  | { type: 'FLOW_UNSELECT_SCENE'; sceneNumber: number }
  | { type: 'FLOW_CLEAR_SELECTIONS' }
  | { type: 'FLOW_GET_SELECTIONS' }
  | { type: 'FLOW_TRIGGER_DOWNLOAD_4K'; sceneNumber: number }

export type BackgroundRequest =
  | { type: 'BG_GET_CONFIG' }
  | { type: 'BG_SAVE_CONFIG'; config: AtlasBridgeConfig }
  | { type: 'BG_RELAY_TO_FLOW_TAB'; payload: ContentRequest }
  | { type: 'BG_FIND_FLOW_TAB' }
  | { type: 'BG_TRUSTED_HOVER'; x: number; y: number }
  | { type: 'BG_TRUSTED_CLICK'; x: number; y: number; hoverFirst?: boolean }
  | { type: 'BG_TRUSTED_TYPE'; text: string }
  | { type: 'BG_TRUSTED_KEY'; key: 'Enter' | 'Escape' | 'Backspace' | 'ArrowDown' }
  | { type: 'BG_DETACH_DEBUGGER' }
  | {
      type: 'BG_ARM_4K_CAPTURE'
      projectId: string
      sceneNumber: number
      mode: 'auto' | 'manual'
    }
  | { type: 'BG_CANCEL_4K_CAPTURE' }
  | { type: 'BG_PING' }

export type ExtensionEventMessage =
  | {
      type: 'FLOW_SELECTIONS_UPDATED'
      selections: SelectedFlowCardSummary[]
      nextSceneNumber: number
    }
  | {
      type: 'DOWNLOAD_4K_COMPLETED'
      projectId: string
      sceneNumber: number
      savedPath: string
      replaced: boolean
    }
  | {
      type: 'DOWNLOAD_4K_FAILED'
      projectId: string
      sceneNumber: number
      error: string
    }
