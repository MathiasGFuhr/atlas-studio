export type InternalProcessCategory =
  | 'antigravity'
  | 'codex'
  | 'claude'
  | 'flowpilot'
  | 'mcp'
  | 'ffmpeg'
  | 'ffprobe'
  | 'python'
  | 'whisper'
  | 'ocr'
  | 'powershell'
  | 'qc_agent'
  | 'automation'
  | 'system'

export type InternalProcessStatus =
  | 'running'
  | 'completed'
  | 'failed'
  | 'timed_out'
  | 'cancelled'
  | 'orphan_detected'

export interface InternalProcessRecord {
  id: string
  pid: number | null
  label: string
  agentOrService: string
  category: InternalProcessCategory
  command: string
  argsSummary: string
  status: InternalProcessStatus
  stageLabel: string
  progressPercent: number | null
  startedAt: string
  finishedAt: string | null
  elapsedMs: number
  exitCode: number | null
  errorMessage: string | null
  diagnosticHint: string | null
  stdoutTail: string
  stderrTail: string
  supervised: boolean
  detached: boolean
  windowsHidden: boolean
  interactiveAuth: boolean
  cancellable: boolean
}

export interface InternalProcessSnapshot {
  developerDiagnosticsMode: boolean
  activeCount: number
  orphanWarnings: string[]
  processes: InternalProcessRecord[]
  updatedAt: string
}

export const INTERNAL_PROCESS_CATEGORY_LABELS: Record<InternalProcessCategory, string> = {
  antigravity: 'Antigravity CLI',
  codex: 'Codex CLI',
  claude: 'Claude CLI',
  flowpilot: 'FlowPilot',
  mcp: 'Servidor MCP',
  ffmpeg: 'FFmpeg',
  ffprobe: 'FFprobe',
  python: 'Python',
  whisper: 'Faster Whisper',
  ocr: 'OCR Offline',
  powershell: 'Script Interno',
  qc_agent: 'QC Visual IA',
  automation: 'Automação',
  system: 'Sistema',
}

export function formatProcessElapsed(elapsedMs: number): string {
  const totalSec = Math.max(0, Math.floor(elapsedMs / 1000))
  const hours = Math.floor(totalSec / 3600)
  const mins = Math.floor((totalSec % 3600) / 60)
  const secs = totalSec % 60
  if (hours > 0) {
    return `${hours}h ${String(mins).padStart(2, '0')}m ${String(secs).padStart(2, '0')}s`
  }
  if (mins > 0) {
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
  }
  return `${secs}s`
}
