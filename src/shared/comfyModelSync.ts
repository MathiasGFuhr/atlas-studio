export type ModelSyncVolume = { id: string; name: string; dataCenter: string; size: number | null }
export type ModelSyncFile = { relativePath: string; sizeBytes: number; status: 'new' | 'same_size' | 'conflict'; remoteSizeBytes?: number }
export type ModelSyncPlan = { id: string; localFolder: string; volume: ModelSyncVolume; prefix: string; files: ModelSyncFile[]; uploadBytes: number; createdAt: string }
export type ModelSyncStatus = { phase: 'idle' | 'planning' | 'uploading' | 'completed' | 'cancelled' | 'error'; plan: ModelSyncPlan | null; currentFile: string | null; completedFiles: number; transferredBytes: number; message: string | null }
