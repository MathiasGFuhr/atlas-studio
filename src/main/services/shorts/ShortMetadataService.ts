import type {
  ShortsClip,
  ShortsCopyFields,
  ShortsEditorialContext,
  ShortsJob,
  ShortsProfile,
} from '../../../shared/shorts'
import { cuesForClip } from '../../../shared/shortsExport'
import {
  fallbackShortsCopy,
  groundShortsCopy,
  type ShortsCopyClipInput,
} from '../../../shared/antigravity/shortsCopy'
import type { AudioFeatureAnalysis } from '../../../shared/shorts/audioFeatures'
import { audioEventsNear, summarizeAudioEvents } from '../../../shared/shorts/audioFeatures'
import type { AntigravityService } from '../antigravity/AntigravityService'
import type { ExtractedKeyframe } from './SceneAnalysisService'

export class ShortMetadataService {
  constructor(private readonly antigravity: AntigravityService) {}

  toCopyInputs(input: {
    clips: ShortsClip[]
    transcript: ShortsJob['transcript']
    focus?: ShortsClip
    audio?: AudioFeatureAnalysis | null
    frames?: ExtractedKeyframe[]
    clipMediaByIndex?: Map<number, string>
    watchedVideo?: boolean
    sceneFrames?: (start: number, end: number) => ExtractedKeyframe[]
  }): ShortsCopyClipInput[] {
    const targets = input.focus ? [input.focus] : input.clips
    return targets.map((clip) => {
      const events = input.audio ? audioEventsNear(input.audio, clip.start, clip.end) : []
      const frames = input.sceneFrames?.(clip.start, clip.end) ?? []
      return {
        index: clip.index,
        start: clip.start,
        end: clip.end,
        score: clip.score,
        reason: clip.reason,
        hook: clip.hook,
        transcript: input.transcript.filter(
          (cue) => cue.end > clip.start && cue.start < clip.end && cue.text.trim(),
        ),
        currentTitle: clip.title,
        currentDescription: clip.description,
        usedTitles: input.clips
          .filter((item) => item.id !== clip.id)
          .map((item) => item.title.trim())
          .filter(Boolean),
        audioSummary: events.length ? summarizeAudioEvents({ ...(input.audio as AudioFeatureAnalysis), events }, 8) : '',
        keyframePaths: frames.map((item) => item.path),
        clipMediaPath: input.clipMediaByIndex?.get(clip.index) ?? null,
        watchedClip: Boolean(input.watchedVideo && input.clipMediaByIndex?.get(clip.index)),
      }
    })
  }

  async generate(input: {
    job: ShortsJob
    clips: ShortsClip[]
    fields: ShortsCopyFields
    editorial: ShortsEditorialContext
    copyInputs: ShortsCopyClipInput[]
    focus?: ShortsClip
    model?: string | null
    addDirs?: string[]
    /** Ação editorial explícita: nunca simula sucesso com texto local. */
    requireAi?: boolean
  }): Promise<ShortsClip[]> {
    if (input.copyInputs.length === 0) return input.clips
    try {
      const rawCopies = (
        await this.antigravity.generateShortsCopies({
          profile: input.job.profile as ShortsProfile,
          editorial: input.editorial,
          fileName: input.job.sourceName,
          videoDuration: input.job.probe?.duration ?? Math.max(...input.clips.map((clip) => clip.end), 0),
          fields: input.fields,
          clips: input.copyInputs,
          model: input.model,
          addDirs: input.addDirs,
        })
      )
      const hasRequestedTexts = (copy: { title: string; description: string } | undefined) =>
        Boolean(copy && (input.fields === 'description' || copy.title.trim()) &&
          (input.fields === 'title' || copy.description.trim()))
      const validRawIndices = new Set(rawCopies.filter(hasRequestedTexts).map((copy) => copy.index))
      const copies = rawCopies.map((copy) => {
        const source = input.copyInputs.find((clip) => clip.index === copy.index)
        if (!source) return copy
        return groundShortsCopy(copy, {
          transcript: source.transcript,
          songTitle: input.editorial.songTitle,
        })
      })
      const byIndex = new Map(copies.map((item) => [item.index, item]))
      return input.clips.map((clip) => {
        const copy = byIndex.get(clip.index)
        if (input.focus && clip.id !== input.focus.id) return clip
        const valid = validRawIndices.has(clip.index) && hasRequestedTexts(copy)
        if (input.requireAi && !valid) throw new Error('A IA não retornou todos os textos solicitados.')
        if (!copy) return { ...clip, copySource: clip.copySource ?? 'fallback' }
        const next: ShortsClip = { ...clip }
        if (input.fields === 'all') next.copySource = valid ? 'ai' : 'fallback'
        if (input.fields === 'all') next.hook = copy.hook?.trim() ?? ''
        if (input.fields !== 'description') next.title = copy.title.trim()
        if (input.fields !== 'title') {
          next.description = copy.description.trim()
          if (copy.hashtags.length) next.hashtags = copy.hashtags
        }
        if (!next.title.trim() || !next.description.trim() || (input.fields !== 'title' && !next.hashtags.length)) {
          const fallback = fallbackShortsCopy({
            index: clip.index,
            hook: clip.hook,
            reason: clip.reason,
            transcript: cuesForClip(input.job.transcript, clip.start, clip.end),
            songTitle: input.editorial.songTitle,
            artistName: input.editorial.artistName,
          })
          if (!next.title.trim()) next.title = fallback.title
          if (!next.description.trim()) next.description = fallback.description
          if (input.fields !== 'title' && !next.hashtags.length && fallback.hashtags.length) {
            next.hashtags = fallback.hashtags
          }
        }
        return next
      })
    } catch (error) {
      if (input.requireAi) {
        const detail = error instanceof Error ? error.message : String(error)
        throw new Error(`Não foi possível gerar os textos com IA: ${detail}`)
      }
      return input.clips.map((clip) => {
        if (input.focus && clip.id !== input.focus.id) return clip
        if (clip.title.trim() && clip.description.trim() && input.fields === 'all') return { ...clip, copySource: clip.copySource ?? 'fallback' }
        const fallback = fallbackShortsCopy({
          index: clip.index,
          hook: clip.hook,
          reason: clip.reason,
          transcript: cuesForClip(input.job.transcript, clip.start, clip.end),
          songTitle: input.editorial.songTitle,
          artistName: input.editorial.artistName,
        })
        return {
          ...clip,
          copySource: clip.copySource ?? 'fallback',
          title: input.fields === 'description' ? clip.title : clip.title.trim() || fallback.title,
          description: input.fields === 'title' ? clip.description : clip.description.trim() || fallback.description,
          hashtags:
            input.fields === 'title' || clip.hashtags.length
              ? clip.hashtags
              : fallback.hashtags.length
                ? fallback.hashtags
                : clip.hashtags,
        }
      })
    }
  }
}
