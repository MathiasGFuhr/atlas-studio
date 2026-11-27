import type {
  FlowProviderCapabilities,
  FlowProviderKind,
  FlowRefSnapshot,
  FlowVideoGenerationSettings,
} from '../../../../shared/flowVideo'

export type FlowRemoteAssetRef = {
  id: string
  uri: string
  mimeType: string
  fileName?: string
  metadata?: Record<string, unknown>
}

export type FlowImageSubmitRequest = {
  idempotencyKey: string
  projectId: string
  batchId: string
  sceneId: string
  sceneNumber: number
  prompt: string
  variants: number
  references: FlowRefSnapshot[]
  settings: FlowVideoGenerationSettings
  flowProjectId?: string | null
  flowNewProjectTitle?: string | null
  maxCreditsPerJob?: number | null
  uploadRightsConsented?: boolean
}

export type FlowVideoSubmitRequest = {
  idempotencyKey: string
  projectId: string
  batchId: string
  sceneId: string
  sceneNumber: number
  mode: 'direct_video' | 'image_to_video'
  prompt: string
  sourceImagePath: string | null
  references: FlowRefSnapshot[]
  settings: FlowVideoGenerationSettings
  flowProjectId?: string | null
  flowNewProjectTitle?: string | null
  maxCreditsPerJob?: number | null
  uploadRightsConsented?: boolean
}

export type FlowJobSubmission = {
  externalJobId: string
  acceptedAt: string
  resolvedFlowProjectId?: string | null
  resolvedFlowProjectTitle?: string | null
}

export type FlowProviderJobStatus = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled'

export type FlowProviderJobResult = {
  externalJobId: string
  status: FlowProviderJobStatus
  stageLabel?: string | null
  assets?: FlowRemoteAssetRef[]
  errorMessage?: string | null
  /** Consumo real retornado pelo provedor, se disponível. Nunca estimado artificialmente. */
  creditsUsed?: number | null
  resolvedFlowProjectId?: string | null
}

export type FlowDownloadedAssetInfo = {
  filePath: string
  mimeType: string
  fileSize: number
}

export type FlowProviderConnectionStatus = {
  providerId: string
  kind: FlowProviderKind
  label: string
  isMock: boolean
  connected: boolean
  authenticated: boolean
  message: string
}

export interface FlowProvider {
  readonly id: string
  readonly kind: FlowProviderKind
  readonly isMock: boolean
  readonly label: string

  getStatus(): Promise<FlowProviderConnectionStatus>
  capabilities(options?: {
    forceRefresh?: boolean
    probeMode?: 'quick' | 'full'
  }): Promise<FlowProviderCapabilities>
  getCachedCapabilities?(): FlowProviderCapabilities | null
  invalidateCapabilitiesCache?(): void
  submitImage(req: FlowImageSubmitRequest): Promise<FlowJobSubmission>
  submitVideo(req: FlowVideoSubmitRequest): Promise<FlowJobSubmission>
  getJob(externalJobId: string): Promise<FlowProviderJobResult>
  downloadAsset(assetRef: FlowRemoteAssetRef, destPath: string): Promise<FlowDownloadedAssetInfo>
  cancelJob?(externalJobId: string): Promise<boolean>
}
