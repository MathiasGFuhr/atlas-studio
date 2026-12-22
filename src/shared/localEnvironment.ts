export type LocalEnvironmentInstallPhase =
  | 'idle'
  | 'checking'
  | 'uv'
  | 'python'
  | 'venv'
  | 'packages'
  | 'models'
  | 'validating'
  | 'done'
  | 'error'
  | 'cancelled'

export interface LocalEnvironmentInstallProgress {
  running: boolean
  phase: LocalEnvironmentInstallPhase
  percent: number
  message: string
  detail: string | null
  startedAt: string | null
  finishedAt: string | null
  error: string | null
}

export interface LocalEnvironmentInstallOptions {
  whisperModel?: 'small' | 'medium'
  preferGpu?: boolean
  includeDemucs?: boolean
  repair?: boolean
}

export interface LocalEnvironmentStatus {
  checkedAt: string
  overallReady: boolean
  ffmpeg: {
    ready: boolean
    bundled: boolean
    path: string | null
  }
  flowPilot: {
    ready: boolean
    bundled: boolean
    version: string | null
    installDir: string | null
    chromeDetected: boolean
    chromePath: string | null
  }
  uv: {
    ready: boolean
    bundled: boolean
    path: string | null
  }
  audioEngine: {
    ready: boolean
    managedByAtlas: boolean
    installHome: string
    pythonReady: boolean
    pythonVersion: string | null
    pythonPath: string | null
    fasterWhisperReady: boolean
    demucsReady: boolean
    cachedWhisperModels: string[]
    demucsModelReady: boolean
    gpuDetected: boolean
    gpuName: string | null
  }
  installProgress: LocalEnvironmentInstallProgress
}

export const IDLE_LOCAL_ENVIRONMENT_PROGRESS: LocalEnvironmentInstallProgress = {
  running: false,
  phase: 'idle',
  percent: 0,
  message: '',
  detail: null,
  startedAt: null,
  finishedAt: null,
  error: null,
}
