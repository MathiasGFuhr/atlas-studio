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
import { curateShortHashtags, detectGenericShortTitleReason } from '../../../shared/shortsMetadata'
import type { AudioFeatureAnalysis } from '../../../shared/shorts/audioFeatures'
import { audioEventsNear, summarizeAudioEvents } from '../../../shared/shorts/audioFeatures'
import type { AntigravityService } from '../antigravity/AntigravityService'
import type { NeuralChatRuntimeDeps } from '../neural/NeuralChatService'
import type { AtlasAiProviderId } from '../../../shared/ai/providers'
import type { ExtractedKeyframe } from './SceneAnalysisService'
import { generateShortsMetadataWithEngine, hasAnyReleaseAiProvider } from './shortMetadataEngine'

export class ShortMetadataService {
  constructor(
    private readonly antigravity: AntigravityService,
    private readonly aiDeps?: NeuralChatRuntimeDeps | null,
  ) {}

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
        audioSummary: events.length
          ? summarizeAudioEvents({ ...(input.audio as AudioFeatureAnalysis), events }, 8)
          : '',
        keyframePaths: frames.map((item) => item.path),
        clipMediaPath: input.clipMediaByIndex?.get(clip.index) ?? null,
        watchedClip: Boolean(input.watchedVideo && input.clipMediaByIndex?.get(clip.index)),
        ...(clip.directionIdea ? { directionIdea: clip.directionIdea } : {}),
        ...(clip.directionHook ? { directionHook: clip.directionHook } : {}),
        ...(clip.visualCta ? { visualCta: clip.visualCta } : {}),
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
    audioAnalysis?: AudioFeatureAnalysis | null
    model?: string | null
    addDirs?: string[]
    provider?: AtlasAiProviderId | null
    /** Ação editorial explícita: nunca simula sucesso com texto local. */
    requireAi?: boolean
  }): Promise<ShortsClip[]> {
    if (input.copyInputs.length === 0) return input.clips

    // Caminho principal: motor completo com contexto individual, pesquisa de Shorts no YouTube,
    // 5 estratégias de título, validação nos 6 critérios e regeneração automática.
    if (this.aiDeps && (input.provider || hasAnyReleaseAiProvider(this.aiDeps))) {
      try {
        return await generateShortsMetadataWithEngine({
          job: input.job,
          clips: input.clips,
          fields: input.fields,
          editorial: input.editorial,
          copyInputs: input.copyInputs,
          focus: input.focus,
          audioAnalysis: input.audioAnalysis,
          deps: this.aiDeps,
          provider: input.provider ?? null,
        })
      } catch (error) {
        if (input.requireAi) {
          const detail = error instanceof Error ? error.message : String(error)
          throw new Error(`Não foi possível gerar os textos com IA: ${detail}`)
        }
        return this.applyFallback(input)
      }
    }

    // Caminho legado/direto via AntigravityService: preserva a IA existente e aplica barreira antigenericidade + regeneração.
    try {
      const callAntigravity = async (clipsForCall: ShortsCopyClipInput[]) =>
        this.antigravity.generateShortsCopies({
          profile: input.job.profile as ShortsProfile,
          editorial: input.editorial,
          fileName: input.job.sourceName,
          videoDuration:
            input.job.probe?.duration ?? Math.max(...input.clips.map((clip) => clip.end), 0),
          fields: input.fields,
          clips: clipsForCall,
          model: input.model,
          addDirs: input.addDirs,
        })

      let rawCopies = await callAntigravity(input.copyInputs)
      if (input.fields !== 'description') {
        const genericRejections = rawCopies
          .map((copy) => {
            const problem = detectGenericShortTitleReason(copy.title, {
              songName: input.editorial.songTitle ?? '',
              artistName: input.editorial.artistName ?? '',
            })
            return problem ? { index: copy.index, title: copy.title, description: copy.description, problem } : null
          })
          .filter((item): item is { index: number; title: string; description: string; problem: string } => Boolean(item))

        if (genericRejections.length > 0) {
          const retryInputs = input.copyInputs
            .filter((item) => genericRejections.some((rej) => rej.index === item.index))
            .map((item) => {
              const rej = genericRejections.find((r) => r.index === item.index)!
              return {
                ...item,
                rejectedTitle: `${rej.title} (${rej.problem})`,
                rejectedDescription: rej.description,
              }
            })
          const retried = await callAntigravity(retryInputs).catch(() => [])
          const byRetryIndex = new Map(retried.map((item) => [item.index, item]))
          rawCopies = rawCopies.map((copy) => byRetryIndex.get(copy.index) ?? copy)
        }
      }

      const hasRequestedTexts = (copy: { title: string; description: string } | undefined) => {
        if (!copy) return false
        const titleOk =
          input.fields === 'description' ||
          (Boolean(copy.title.trim()) &&
            !detectGenericShortTitleReason(copy.title, {
              songName: input.editorial.songTitle ?? '',
              artistName: input.editorial.artistName ?? '',
            }))
        const descOk = input.fields === 'title' || Boolean(copy.description.trim())
        return titleOk && descOk
      }

      const validRawIndices = new Set(rawCopies.filter(hasRequestedTexts).map((copy) => copy.index))
      const copies = rawCopies.map((copy) => {
        const source = input.copyInputs.find((clip) => clip.index === copy.index)
        if (!source) return copy
        return groundShortsCopy(copy, {
          transcript: source.transcript,
          songTitle: input.editorial.songTitle,
          artistName: input.editorial.artistName,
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
          if (copy.hashtags.length) {
            next.hashtags = curateShortHashtags(copy.hashtags, {
              songName: input.editorial.songTitle,
              artistName: input.editorial.artistName,
              includeShortsTag: false,
            })
          }
        }
        if (
          !next.title.trim() ||
          !next.description.trim() ||
          (input.fields !== 'title' && !next.hashtags.length)
        ) {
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
      return this.applyFallback(input)
    }
  }

  private applyFallback(input: {
    job: ShortsJob
    clips: ShortsClip[]
    fields: ShortsCopyFields
    editorial: ShortsEditorialContext
    focus?: ShortsClip
  }): ShortsClip[] {
    return input.clips.map((clip) => {
      if (input.focus && clip.id !== input.focus.id) return clip
      if (clip.title.trim() && clip.description.trim() && input.fields === 'all') {
        return { ...clip, copySource: clip.copySource ?? 'fallback' }
      }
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
        description:
          input.fields === 'title' ? clip.description : clip.description.trim() || fallback.description,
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
