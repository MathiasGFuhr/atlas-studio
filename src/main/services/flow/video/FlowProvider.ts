import type { FlowRemoteDownloadQuality } from '../../../../shared/flowAssetDownload'
import type {
  FlowPilotMediaItem,
  FlowProjectMediaInspection,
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

export type FlowImageEditSubmitRequest = {
  idempotencyKey: string
  projectId: string
  batchId: string
  sceneId: string
  sceneNumber: number
  flowProjectId: string
  sourceMediaId: string
  prompt: string
  references: FlowRefSnapshot[]
  settings: FlowVideoGenerationSettings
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
  status?: FlowProviderJobStatus
  resolvedFlowProjectId?: string | null
  resolvedFlowProjectTitle?: string | null
}

export type FlowProviderJobStatus = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled'

export type FlowProviderJobTimings = {
  gateWaitMs?: number | null
  focusAcquireMs?: number | null
  clearComposerMs?: number | null
  applySettingsMs?: number | null
  referencesAttachMs?: number | null
  referenceUploadMs?: number | null
  referencesTotalCount?: number
  referencesReusedCount?: number
  referencesUploadedCount?: number
  fillPromptMs?: number | null
  gridSettleMs?: number | null
  submitMs?: number | null
  submitConfirmed?: boolean | null
  preSubmitTotalMs?: number | null
  generationMs?: number | null
  downloadMs?: number | null
  totalMs?: number | null
}

export type FlowProviderJobResult = {
  externalJobId: string
  status: FlowProviderJobStatus
  /** Status bruto reportado pelo provedor (ex.: `downloading` no FlowPilot quando já concluiu no Flow). */
  providerRawStatus?: string | null
  stageLabel?: string | null
  assets?: FlowRemoteAssetRef[]
  errorMessage?: string | null
  errorCode?: string | null
  /** Consumo real retornado pelo provedor, se disponível. Nunca estimado artificialmente. */
  creditsUsed?: number | null
  modelUsed?: string | null
  resolvedFlowProjectId?: string | null
  flowProjectId?: string | null
  startFrameFileName?: string | null
  promptText?: string | null
  createdAt?: string | null
  startedAt?: string | null
  finishedAt?: string | null
  requestType?: 'image' | 'video' | 'download' | null
  /** Telemetria granular por subetapa do FlowPilot (quando disponível no recibo `atlas-image:`). */
  providerTimings?: FlowProviderJobTimings | null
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
    skipProjects?: boolean
  }): Promise<FlowProviderCapabilities>
  /** Reuse recently discovered browser data, with a lightweight local health check. */
  capabilitiesForDispatch?(): Promise<FlowProviderCapabilities>
  invalidateCreditsCache?(): void
  getCachedCapabilities?(): FlowProviderCapabilities | null
  invalidateCapabilitiesCache?(): void
  submitImage(req: FlowImageSubmitRequest): Promise<FlowJobSubmission>
  submitImageEdit?(req: FlowImageEditSubmitRequest): Promise<FlowJobSubmission>
  submitVideo(req: FlowVideoSubmitRequest): Promise<FlowJobSubmission>
  getJob(externalJobId: string): Promise<FlowProviderJobResult>
  listJobs?(filter?: { status?: string; limit?: number }): Promise<FlowProviderJobResult[]>
  listProjectMedia?(flowProjectId: string, limit?: number): Promise<FlowPilotMediaItem[]>
  inspectProjectMedia?(
    flowProjectId: string,
    opts?: { limit?: number; stopAfterTitle?: string },
  ): Promise<FlowProjectMediaInspection>
  downloadExistingMedia?(
    mediaId: string,
    flowProjectId: string | undefined,
    destPath: string,
    upscale?: FlowRemoteDownloadQuality,
  ): Promise<FlowDownloadedAssetInfo>
  downloadAsset(assetRef: FlowRemoteAssetRef, destPath: string): Promise<FlowDownloadedAssetInfo>
  cancelJob?(externalJobId: string): Promise<boolean>
}
