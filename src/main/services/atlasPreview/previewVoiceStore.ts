import path from 'node:path'
import type { PreviewVoiceSnapshot } from '../../../shared/atlasPreview/voices'
import { tryReadJsonDurable, writeJsonDurable } from './durableJson'

const voiceFile = (dir: string) => path.join(dir, 'voices.json')

/** Sem arquivo (montagens antigas e solo), a lista nunca foi pedida: `idle`. */
export function readPreviewVoices(dir: string, previewId: string): PreviewVoiceSnapshot {
  const empty: PreviewVoiceSnapshot = { previewId, secondaryChannelId: null, status: 'idle', source: null, pitchChecked: false, turns: [], error: null }
  const stored = tryReadJsonDurable<Partial<PreviewVoiceSnapshot>>(voiceFile(dir))
  return stored ? { ...empty, ...stored, previewId } : empty
}

export function writePreviewVoices(dir: string, value: PreviewVoiceSnapshot): void {
  writeJsonDurable(voiceFile(dir), value)
}
