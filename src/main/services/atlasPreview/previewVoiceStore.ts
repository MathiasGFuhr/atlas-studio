import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { PreviewVoiceSnapshot } from '../../../shared/atlasPreview/voices'

const voiceFile = (dir: string) => path.join(dir, 'voices.json')

/** Sem arquivo (montagens antigas e solo), a lista nunca foi pedida: `idle`. */
export function readPreviewVoices(dir: string, previewId: string): PreviewVoiceSnapshot {
  const empty: PreviewVoiceSnapshot = { previewId, secondaryChannelId: null, status: 'idle', source: null, pitchChecked: false, turns: [], error: null }
  try {
    return { ...empty, ...(JSON.parse(fs.readFileSync(voiceFile(dir), 'utf8')) as Partial<PreviewVoiceSnapshot>), previewId }
  } catch {
    return empty
  }
}

export function writePreviewVoices(dir: string, value: PreviewVoiceSnapshot): void {
  const target = voiceFile(dir), tmp = `${target}.${randomUUID()}.tmp`
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2))
  fs.renameSync(tmp, target)
}
