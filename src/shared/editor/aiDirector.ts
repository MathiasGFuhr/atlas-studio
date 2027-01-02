import type {
  EditingDirectorAutonomyMode,
  EditingDirectorProvider,
} from '../agents/claude'
import { EDITOR_ANIMATIONS, editorAnimationById, type EditorAnimationKind } from './animationsCatalog'
import { isAtlasMotionTemplateId, motionCatalog, motionModelMetaById, type AtlasMotionGenre } from './atlasMotion'
import { autoUpgradeImageClipsToVideos, countUpgradeableImageClips, type SceneUpgradeHint } from './autoVideoUpgrade'
import { findForbiddenAtlasVideoBranding, NO_ATLAS_VIDEO_BRANDING_RULE } from './brandPolicy'
import { editorEffectById } from './effectsCatalog'
import { normalizeTextMotionId } from './textMotionsCatalog'
import { editorTextTemplateById } from './textTemplatesCatalog'
import {
  addClipEffect,
  applyEffectToFullTimeline,
  clipDuration,
  clipEnd,
  deleteClips,
  findClip,
  insertEffectClip,
  insertMotionTextClip,
  insertTextClip,
  isEffectClip,
  isTextClip,
  mediaTimelineDuration,
  patchClipAnimation,
  removeClipEffect,
  setClipAnimationSlot,
  setClipTransition,
  setEffectIntensity,
  splitClip,
  updateClip,
  updateTextContent,
} from './timelineOps'
import { editorTransitionById } from './transitionsCatalog'
import { TRANSITION_INTENTS, buildTransitionVocabularyLines, pickFromPool, pickTransitionPalette } from './transitionVocabulary'
import type { EditorAsset, EditorClip, EditorTextAlign, EditorTimeline } from './types'

export type EditorAiPresetId =
  | 'auto_polish'
  | 'cinematic_rhythm'
  | 'dynamic_music_video'
  | 'high_impact_show'
  | 'clean_minimal'
  | 'custom'

export interface EditorAiPresetDef {
  id: EditorAiPresetId
  label: string
  description: string
  defaultInstruction: string
}

export const EDITOR_AI_PRESETS: EditorAiPresetDef[] = [
  {
    id: 'auto_polish',
    label: 'Direção completa',
    description:
      'Edição completa de videoclipe profissional: arco de cor por seção, impactos na batida, cortes de câmera, animações, transições e títulos AtlasMotion.',
    defaultInstruction:
      'Crie uma edição de videoclipe altamente completa, profissional e cinematográfica do início ao fim: troque imagens provisórias por vídeos, construa um arco de cor e contraste evolutivo por seção musical (Intro, Verso, Pré-Refrão, Refrão, Ponte, Clímax e Encerramento) usando camadas globais + spans fotográficos temporizados, marque as viradas e explosões de refrão com cortes precisos e impactos rítmicos pontuais (white-flash, camera-shake, high-contrast), aplique cortes de câmera com punch-in em takes longos sem perder o lipsync, dê movimento natural aos B-rolls com animações in/combo limpas e transições de filme, e feche com embalagem tipográfica completa (abertura AtlasMotion, lower third do artista, destaques cinéticos no refrão e encerramento/créditos AtlasMotion). Priorize fotografia natural, montagem e ritmo — NÃO insira partículas artificiais, godrays, bloom, glow, névoa, flares ou efeitos de fantasia sem pedido artístico explícito.',
  },
  {
    id: 'cinematic_rhythm',
    label: 'Ritmo cinematográfico',
    description:
      'Estética cinema / Vevo: grade anamórfica, película, evolução luminosa por ato, dissolves orgânicos, punch-ins dramáticos e créditos de cinema.',
    defaultInstruction:
      'Dirija o clipe com acabamento de cinema de prestígio (padrão Vevo / A24): grade base cinematográfica limpa com vinheta sutil e grão orgânico de película, arcos de cor por seção musical (tom contido no verso, temperatura equilibrada e contraste expressivo nos refrões, sobriedade fotográfica na ponte, contraste dramático no clímax), transições de filme (film-dissolve, bokeh-dissolve, fade, film-burn) nos B-rolls e viradas de seção, movimento orgânico de câmera (combo-pulse, combo-float, in-blur, in-zoom-out), cortes com punch-in emocional nas cenas longas preservando 100% do lipsync, e títulos cinematográficos AtlasMotion na abertura, lower third do artista e créditos finais. Preserve atmosfera natural limpa sem reintroduzir partículas, godrays, glow, bloom excessivo ou névoa artificial.',
  },
  {
    id: 'dynamic_music_video',
    label: 'Clipe dinâmico',
    description:
      'Energia MTV / moderna: cortes ágeis com punch-in no beat, whip-pan/cross-zoom/flash-fade, câmera dinâmica e tipografia cinética nos refrões.',
    defaultInstruction:
      'Crie um videoclipe moderno e vibrante com energia profissional de alto nível: grade vívida/teal-orange/blockbuster com evolução intensa nos refrões, transições ágeis (whip-pan, cross-zoom, flash-fade, overexposure, glitch-displace, wipe-left) nas viradas de seção e B-rolls, spans curtos de impacto na batida (white-flash, camera-shake, zoom-blur, rgb-split) nos drops, múltiplos cortes split_and_punch_clip em cenas longas para dinamismo multicâmera sem dessincronizar o vocal, animações energéticas (in-zoom, in-flash-white, in-shake, combo-zoom-bounce, combo-shake) nos B-rolls, tipografia cinética impactante nas frases-chave do refrão e embalagem completa de abertura e encerramento AtlasMotion.',
  },
  {
    id: 'high_impact_show',
    label: 'Show / Explosivo',
    description:
      'Impacto máximo de palco e clímax épico: contrastes fortes, cortes multicâmera ágeis, impactos rítmicos nos drops e títulos marcantes preservando realismo fotográfico.',
    defaultInstruction:
      'Entregue uma edição vibrante e memorável de videoclipe de palco: visual cinematográfico de alto contraste com vignette-soft e grão orgânico, elevação de cor e contraste nos refrões e clímax (blockbuster, high-contrast, vivid), impactos rítmicos pontuais de drop (white-flash, camera-shake, zoom-blur) sincronizados às entradas de refrão e viradas musicais, cortes multicâmera ágeis via split_and_punch_clip em takes longos mantendo lipsync travado, transições cinematográficas limpas (flash-fade, cross-zoom, whip-pan, film-burn), animações pulsantes nos B-rolls, frases de impacto cinéticas nos refrões e abertura + encerramento AtlasMotion. Não adicione partículas artificiais, godrays, flares ou névoa sintética sem justificativa artística explícita.',
  },
  {
    id: 'clean_minimal',
    label: 'Corte seco limpo',
    description: 'Troca imagens por vídeos, limpa transições excessivas e aplica grade limpa com abertura e créditos elegantes.',
    defaultInstruction:
      'Troque imagens provisórias pelos vídeos reais, remova transições excessivas priorizando cortes secos precisos e naturais, aplique apenas uma grade cinematográfica limpa com vinheta sutil e títulos discretos de abertura e encerramento.',
  },
  {
    id: 'custom',
    label: 'Personalizado',
    description: 'Descreva exatamente como a IA deve editar a timeline.',
    defaultInstruction: '',
  },
]

export interface EditorAiDirectorSceneContext {
  sceneNumber?: number
  sceneId?: string
  sceneKind?: 'vocal' | 'instrumental' | 'broll'
  musicalSection?: string | null
  emotionalIntensity?: string | null
  framing?: string | null
  cameraMotion?: string | null
  lyricsExcerpt?: string | null
  editorialTransitionNote?: string | null
}

export interface EditorAiDirectorMusicContext {
  audiovisualSelection?: import('../creativeEngine/audiovisualFormat').AudiovisualFormatSelection
  musicName?: string | null
  artistName?: string | null
  genreOrStyle?: string | null
  estimatedBpm?: number | null
  conceptTitle?: string | null
  conceptSummary?: string | null
  visualPalette?: string | null
  sceneByKey?: Record<string, EditorAiDirectorSceneContext>
}

export type EditorAiDirectorOperation =
  | {
      type: 'upgrade_images_to_videos'
      reason: string
    }
  | {
      type: 'clear_ai_decorations'
      target: 'effects' | 'texts' | 'all'
      reason: string
    }
  | {
      type: 'set_transition'
      clipId: string
      transitionId: string | null
      duration?: number
      reason: string
    }
  | {
      type: 'set_fades'
      clipId: string
      fadeIn?: number
      fadeOut?: number
      reason: string
    }
  | {
      type: 'set_clip_animation'
      clipId: string
      kind: EditorAnimationKind
      animationId: string | null
      inDuration?: number
      outDuration?: number
      reason: string
    }
  | {
      type: 'set_clip_effect'
      clipId: string
      effectId: string
      intensity?: number
      remove?: boolean
      reason: string
    }
  | {
      type: 'set_global_effect'
      effectId: string
      intensity?: number
      remove?: boolean
      reason: string
    }
  | {
      type: 'add_effect_span'
      effectId: string
      start: number
      duration: number
      intensity?: number
      reason: string
    }
  | {
      type: 'set_clip_visual'
      clipId: string
      fit?: 'contain' | 'cover'
      scale?: number
      opacity?: number
      reason: string
    }
  | {
      type: 'split_and_punch_clip'
      clipId: string
      splitAtSec: number
      rightScale?: number
      rightAnimationInId?: string | null
      rightComboId?: string | null
      rightEffectId?: string | null
      leftTransitionId?: string | null
      transitionDuration?: number
      reason: string
    }
  | {
      type: 'add_motion_title'
      templateId: string
      title: string
      subtitle?: string
      start: number
      duration?: number
      reason: string
    }
  | {
      type: 'add_text_overlay'
      templateId: string
      title: string
      subtitle?: string
      start: number
      duration?: number
      motionId?: string | null
      align?: EditorTextAlign
      xPercent?: number
      yPercent?: number
      inId?: string | null
      outId?: string | null
      reason: string
    }
  | {
      type: 'update_text_clip'
      clipId: string
      title?: string
      subtitle?: string
      reason: string
    }
  | {
      type: 'add_opening_title'
      title: string
      subtitle?: string
      start?: number
      duration?: number
      templateId?: string
      reason: string
    }

export interface EditorAiDirectorPlan {
  summary: string
  editorialNotes: string[]
  operations: EditorAiDirectorOperation[]
}

export interface EditorAiDirectorRequest {
  projectId: string
  timeline?: EditorTimeline
  provider: EditingDirectorProvider
  autonomyMode: EditingDirectorAutonomyMode
  preset: EditorAiPresetId
  instruction: string
  model?: string | null
  applyImmediately?: boolean
}

export interface EditorAiDirectorResult {
  ok: boolean
  providerRequested: EditingDirectorProvider
  providerUsed: EditingDirectorProvider | null
  modelUsed: string | null
  canonicalModel: string | null
  costNote: string | null
  silentSwitchBlocked: boolean
  summary: string
  editorialNotes: string[]
  upgradedImagesCount: number
  appliedOperationsCount: number
  ignoredOperationsCount: number
  operations: EditorAiDirectorOperation[]
  nextTimeline: EditorTimeline | null
  appliedToProject: boolean
  error: string | null
}

export interface EditorUpgradeFramesResult {
  upgradedCount: number
  upgraded: Array<{
    clipId: string
    sceneKey: string
    previousAssetName: string
    nextAssetName: string
  }>
  timeline: EditorTimeline
}

/** Curadoria ampla de IDs reais do catálogo de efeitos (cor, luz, filme, lente, impacto e overlays). */
const CURATED_EFFECT_IDS = [
  // Look / Cor & Filme
  'cinematic',
  'teal-orange',
  'golden-hour',
  'blockbuster',
  'warm',
  'cool',
  'vivid',
  'adjustment',
  'high-contrast',
  'bleach-bypass',
  'film-noir',
  'day-for-night',
  'old-film',
  'super8',
  'vhs',
  'noise-grain',
  'sharpen',
  'vignette-soft',
  'anamorphic',
  // Luz, Atmosfera & Overlays
  'glow',
  'bloom',
  'godray',
  'dream',
  'mist',
  'bits-aurora',
  'bits-particles',
  'bits-silk',
  'bits-plasma',
  'bits-liquid-ether',
  'bits-dark-veil',
  'party-lights',
  'cyberpunk',
  'club',
  // Impacto rítmico / Beat drops
  'white-flash',
  'camera-shake',
  'earthquake',
  'strobe',
  'glitch',
  'rgb-split',
  'zoom-blur',
  'pixi-motion-blur',
  'pixi-radial-blur',
].filter((id) => Boolean(editorEffectById(id)))

const CURATED_ANIMATION_IN_IDS = [
  'in-fade',
  'in-zoom',
  'in-zoom-out',
  'in-flash-white',
  'in-blur',
  'in-glitch',
  'in-shake',
  'in-rock-vertically',
  'in-rock-horizontally',
  'in-swing-top',
  'in-pop',
  'in-slide-left',
  'in-slide-right',
  'in-slide-up',
  'in-slide-down',
].filter((id) => editorAnimationById(id)?.kind === 'in')

const CURATED_ANIMATION_OUT_IDS = [
  'out-fade',
  'out-fade-blurred',
  'out-zoom',
  'out-pop',
  'out-slide-left',
  'out-slide-right',
  'out-slide-up',
  'out-slide-down',
  'out-glitch',
  'out-circle-close',
].filter((id) => editorAnimationById(id)?.kind === 'out')

const CURATED_ANIMATION_COMBO_IDS = EDITOR_ANIMATIONS.filter((a) => a.kind === 'combo').map((a) => a.id)

const CURATED_TEXT_TEMPLATE_IDS = [
  'title-cinematic',
  'title-split',
  'title-quote',
  'title-chapter',
  'title-neon',
  'title-outline',
  'lt-minimal-line',
  'lt-soft',
  'lt-accent',
  'lt-frame',
  'kin-glitch',
  'kin-bounce',
  'kin-wave',
  'kin-stamp',
  'outro-end',
  'outro-credits',
  'outro-thanks',
].filter((id) => Boolean(editorTextTemplateById(id)))

const CURATED_TEXT_MOTION_IDS = [
  'split-chars',
  'split-words',
  'elastic-chars',
  'blur-in',
  'typewriter',
  'glitch-in',
  'word-by-word',
  'stagger-up',
  'stagger-scale',
  'fade-lines',
]

export function detectMotionGenreFromContext(corpus: string): AtlasMotionGenre {
  const text = corpus.toLowerCase()
  if (/(?<![a-zà-ú])(?:gospel|worship|louvor|crist[aã]|igreja|deus(?![a-zà-ú])|jesus|aleluia|f[eé](?![a-zà-ú])|salmo|hino(?![a-zà-ú])|adora[cç])/.test(text)) {
    return 'Gospel'
  }
  if (/(?<![a-zà-ú])(?:country|sertanej|folk|americana|rodeo|viol[aã]o|estrada|cowboy|nashville)/.test(text)) {
    return 'Country'
  }
  if (/(?<![a-zà-ú])(?:rock|metal|punk|grunge|guitar|riff|banda(?![a-zà-ú])|heavy|indie rock|alt rock|hardcore)/.test(text)) {
    return 'Rock'
  }
  return 'Geral'
}

export function pickCuratedAtlasMotionIds(genreCorpus: string): {
  genre: AtlasMotionGenre
  openings: string[]
  endings: string[]
  credits: string[]
} {
  const genre = detectMotionGenreFromContext(genreCorpus)
  const genreOpenings = motionCatalog
    .filter({ genre, kind: 'Abertura' })
    .slice(0, 5)
    .map((m) => m.id)
  const fallbackOpenings = ['001', '012', '056', '067'].filter((id) => isAtlasMotionTemplateId(id))
  const openings = Array.from(new Set([...genreOpenings, ...fallbackOpenings])).slice(0, 6)

  const genreEndings = motionCatalog
    .filter({ genre, kind: 'Encerramento' })
    .slice(0, 3)
    .map((m) => m.id)
  const fallbackEndings = ['078', '100', '300'].filter((id) => isAtlasMotionTemplateId(id))
  const endings = Array.from(new Set([...genreEndings, ...fallbackEndings])).slice(0, 5)

  const credits = motionCatalog
    .filter({ kind: 'Créditos' })
    .slice(0, 4)
    .map((m) => m.id)

  return { genre, openings, endings, credits }
}

export const EDITOR_AI_DIRECTOR_PLAN_SCHEMA = {
  type: 'object',
  properties: {
    summary: { type: 'string', description: 'Resumo cinematográfico em português do Brasil do plano de edição.' },
    editorialNotes: {
      type: 'array',
      items: { type: 'string' },
      description: 'Notas de direção audiovisual em português explicando o arco visual, ritmo e embalagem.',
    },
    operations: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          type: {
            type: 'string',
            enum: [
              'upgrade_images_to_videos',
              'clear_ai_decorations',
              'set_transition',
              'set_fades',
              'set_clip_animation',
              'set_clip_effect',
              'set_global_effect',
              'add_effect_span',
              'set_clip_visual',
              'split_and_punch_clip',
              'add_motion_title',
              'add_text_overlay',
              'update_text_clip',
              'add_opening_title',
            ],
          },
          target: { type: 'string', enum: ['effects', 'texts', 'all'] },
          clipId: { type: 'string' },
          transitionId: { type: ['string', 'null'] },
          duration: { type: 'number' },
          fadeIn: { type: 'number' },
          fadeOut: { type: 'number' },
          kind: { type: 'string', enum: ['in', 'out', 'combo'] },
          animationId: { type: ['string', 'null'] },
          inDuration: { type: 'number' },
          outDuration: { type: 'number' },
          effectId: { type: 'string' },
          intensity: { type: 'number' },
          remove: { type: 'boolean' },
          fit: { type: 'string', enum: ['contain', 'cover'] },
          scale: { type: 'number' },
          opacity: { type: 'number' },
          splitAtSec: { type: 'number' },
          rightScale: { type: 'number' },
          rightAnimationInId: { type: ['string', 'null'] },
          rightComboId: { type: ['string', 'null'] },
          rightEffectId: { type: ['string', 'null'] },
          leftTransitionId: { type: ['string', 'null'] },
          transitionDuration: { type: 'number' },
          templateId: { type: 'string' },
          title: { type: 'string' },
          subtitle: { type: 'string' },
          start: { type: 'number' },
          motionId: { type: ['string', 'null'] },
          align: { type: 'string', enum: ['left', 'center', 'right'] },
          xPercent: { type: 'number' },
          yPercent: { type: 'number' },
          inId: { type: ['string', 'null'] },
          outId: { type: ['string', 'null'] },
          reason: { type: 'string' },
        },
        required: ['type', 'reason'],
      },
    },
  },
  required: ['summary', 'operations'],
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function round2(value: number): number {
  return Math.round(value * 100) / 100
}

function compactText(value: string | null | undefined, maxLen: number): string | undefined {
  const cleaned = String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
  if (!cleaned) return undefined
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen - 1)}…` : cleaned
}

function resolveSceneMetaForClip(
  clip: EditorClip,
  assetName: string,
  musicContext?: EditorAiDirectorMusicContext | null,
): EditorAiDirectorSceneContext | null {
  const map = musicContext?.sceneByKey
  if (!map) return null
  const candidates: string[] = []
  if (clip.aiSlot?.sceneId) candidates.push(clip.aiSlot.sceneId.toUpperCase())
  if (clip.aiSlot?.sceneNumber != null) {
    candidates.push(`#${String(clip.aiSlot.sceneNumber).padStart(2, '0')}`)
    candidates.push(`#${clip.aiSlot.sceneNumber}`)
  }
  const m = assetName.match(/\b([VBIC]\d{1,3}|S\d{1,3})\b/i)
  if (m) candidates.push(m[1]!.toUpperCase())
  for (const key of candidates) {
    if (map[key]) return map[key]!
  }
  return null
}

/** Constrói o prompt estruturado enviado ao provedor de IA escolhido pelo usuário. */
export function buildEditorAiDirectorPrompt(input: {
  projectName: string
  timeline: EditorTimeline
  assets: EditorAsset[]
  preset: EditorAiPresetId
  instruction: string
  autonomyMode: EditingDirectorAutonomyMode
  musicContext?: EditorAiDirectorMusicContext | null
}): string {
  const assetById = new Map(input.assets.map((a) => [a.id, a]))
  const trackById = new Map(input.timeline.tracks.map((t) => [t.id, t]))
  const upgradeableCount = countUpgradeableImageClips(input.timeline, input.assets)
  const totalDuration = round2(mediaTimelineDuration(input.timeline))

  const visualClips = input.timeline.clips
    .filter((c) => c.role === 'media' && trackById.get(c.trackId)?.kind === 'video')
    .slice()
    .sort((a, b) => a.start - b.start)
    .slice(0, 60)
    .map((clip) => {
      const asset = assetById.get(clip.assetId)
      const track = trackById.get(clip.trackId)
      const locked = Boolean(track?.locked || clip.locked || clip.aiSlot?.manuallyLockedVersion)
      const assetName = asset?.name ?? clip.aiSlot?.sceneId ?? clip.assetId
      const sceneMeta = resolveSceneMetaForClip(clip, assetName, input.musicContext)
      const inferredKind =
        clip.aiSlot?.sceneKind ??
        sceneMeta?.sceneKind ??
        (/b-?roll|overlay|encena/i.test(track?.name ?? '') ? 'broll' : /vocal|lipsync|cantor/i.test(track?.name ?? '') ? 'vocal' : undefined)

      const entry: Record<string, unknown> = {
        clipId: clip.id,
        tr: compactText(track?.name ?? 'Vídeo', 18),
        name: compactText(assetName, 26),
        k: asset?.kind === 'image' ? 'img' : 'vid',
        s: round2(clip.start),
        e: round2(clipEnd(clip)),
        d: round2(clipDuration(clip)),
      }
      if (inferredKind) entry.sk = inferredKind
      if (locked) entry.locked = true
      if (clip.aiSlot?.sceneId) entry.sc = clip.aiSlot.sceneId
      if (sceneMeta?.musicalSection) entry.sec = compactText(sceneMeta.musicalSection, 18)
      if (sceneMeta?.emotionalIntensity) entry.int = compactText(sceneMeta.emotionalIntensity, 12)
      if (sceneMeta?.lyricsExcerpt) entry.lyr = compactText(sceneMeta.lyricsExcerpt, 38)
      if (clip.fadeIn > 0) entry.fi = clip.fadeIn
      if (clip.fadeOut > 0) entry.fo = clip.fadeOut
      if (clip.transitionOut?.id) entry.to = clip.transitionOut.id
      if (clip.scale !== 1) entry.scl = round2(clip.scale)
      if (clip.effects.length > 0) entry.fx = clip.effects.map((e) => e.id)
      if (clip.animation?.inId) entry.ai = clip.animation.inId
      if (clip.animation?.comboId) entry.ac = clip.animation.comboId
      return entry
    })

  const textClips = input.timeline.clips
    .filter((c) => isTextClip(c))
    .slice(0, 14)
    .map((clip) => ({
      clipId: clip.id,
      s: round2(clip.start),
      e: round2(clipEnd(clip)),
      tpl: clip.text?.templateId ?? '',
      t: compactText(clip.text?.title ?? '', 34),
      sub: compactText(clip.text?.subtitle ?? '', 26),
    }))

  const activeEffectSpans = input.timeline.clips
    .filter((c) => isEffectClip(c) && c.effectId)
    .slice(0, 16)
    .map((c) => ({
      fx: c.effectId,
      s: round2(c.start),
      e: round2(clipEnd(c)),
    }))

  // Seções e cortes musicais reais (compactos para caber confortavelmente no limite de CLI do Windows)
  const musicalCuts = (input.timeline.musicalCuts ?? [])
    .slice()
    .sort((a, b) => a.timeSec - b.timeSec)
    .slice(0, 28)
    .map((cut) => ({
      t: round2(cut.timeSec),
      l: compactText(cut.label, 20),
      k: cut.kind,
    }))

  const genreCorpus = [
    input.projectName,
    input.musicContext?.musicName ?? '',
    input.musicContext?.artistName ?? '',
    input.musicContext?.genreOrStyle ?? '',
    input.musicContext?.conceptTitle ?? '',
    input.musicContext?.conceptSummary ?? '',
  ].join(' ')
  const curatedMotion = pickCuratedAtlasMotionIds(genreCorpus)

  const presetDef = EDITOR_AI_PRESETS.find((p) => p.id === input.preset)
  const userGoal =
    input.instruction.trim() ||
    presetDef?.defaultInstruction ||
    'Crie uma edição profissional, completa, cinematográfica e musicalmente sincronizada para este videoclipe.'

  const isMinimal = input.preset === 'clean_minimal'
  const clipCount = visualClips.length

  const musicMeta: Record<string, unknown> = {}
  if (input.musicContext?.musicName) musicMeta.song = compactText(input.musicContext.musicName, 50)
  if (input.musicContext?.artistName) musicMeta.artist = compactText(input.musicContext.artistName, 40)
  if (input.musicContext?.genreOrStyle) musicMeta.style = compactText(input.musicContext.genreOrStyle, 60)
  if (input.musicContext?.estimatedBpm) musicMeta.bpm = Math.round(input.musicContext.estimatedBpm)
  if (input.musicContext?.conceptTitle) musicMeta.concept = compactText(input.musicContext.conceptTitle, 60)
  if (input.musicContext?.conceptSummary) musicMeta.mood = compactText(input.musicContext.conceptSummary, 140)
  if (input.musicContext?.visualPalette) musicMeta.palette = compactText(input.musicContext.visualPalette, 90)

  const contextObj: Record<string, unknown> = {
    project: compactText(input.projectName, 60),
    aspect: input.timeline.aspect,
    fps: input.timeline.fps,
    dur: totalDuration,
    preset: input.preset,
    upgradeableImgs: upgradeableCount,
    visualClips,
  }
  if (Object.keys(musicMeta).length > 0) contextObj.music = musicMeta
  if (musicalCuts.length > 0) contextObj.cuts = musicalCuts
  if (activeEffectSpans.length > 0) contextObj.activeFx = activeEffectSpans
  if (textClips.length > 0) contextObj.texts = textClips

  const contextJson = JSON.stringify(contextObj)

  // Open Editing Engine: as diretrizes criativas vieram do USUÁRIO e da produção — não há mais
  // receita prescritiva embutida (pisos de operações, pilares fixos e combinações predefinidas
  // foram removidos a pedido; o Atlas fornece ferramentas, a IA decide como utilizá-las).
  const userDirectives = isMinimal
    ? [
        'ESTILO MINIMALISTA LIMPO (preset escolhido pelo usuário): priorize a intenção do pedido; cortes secos e sobriedade são o tom, não uma obrigação quantitativa.',
      ]
    : [
        'DIREÇÃO CRIATIVA SOBERANA: o número e o tipo de operações são DECISÃO SUA, guiados pela música, pela produção, pela conversa anterior e pelo objetivo do usuário. NÃO há piso, teto ou sequência obrigatória de operações — uma edição pode ter 3 operações precisas ou 100; o que importa é a coerência artística com o pedido, não a quantidade.',
      ]

  return [
    'Você é o Diretor Sênior de Edição e Pós-Produção de Videoclipes do Atlas Studio.',
    'Analise a música, estrutura, cortes e clipes abaixo e devolva APENAS um objeto JSON válido (sem markdown, sem texto fora do JSON).',
    '',
    'REGRAS INEGOCIÁVEIS (proteções técnicas — NÃO são diretrizes criativas):',
    '1. NUNCA remova clipes de mídia nem altere o áudio master da música. NUNCA mexa em clipes com `locked:true`.',
    '2. Se `upgradeableImgs > 0` E o pedido do usuário justificar a substituição, inclua `{ "type": "upgrade_images_to_videos", "reason": "..." }` — a decisão é sua conforme a intenção expressa.',
    '3. Use SOMENTE `clipId`s presentes literalmente em `visualClips` ou `texts`. Em `split_and_punch_clip`, `splitAtSec` deve ficar pelo menos 0.9s após `s` e 0.9s antes de `e`.',
    '4. Em `sk:"vocal"` (LipSync), proteja a boca: use cortes secos, `split_and_punch_clip` (que mantém frame exato!) e cor/luz (`add_effect_span`/`set_clip_effect`), evitando dissolves longos no meio do canto.',
    '5. Use SOMENTE IDs válidos do catálogo:',
    `   - effectId: ${CURATED_EFFECT_IDS.join(',')}`,
    '   - transitionId: um id do vocabulário de transições abaixo, ou null para corte seco',
    `   - anim in: ${CURATED_ANIMATION_IN_IDS.join(',')}`,
    `   - anim out: ${CURATED_ANIMATION_OUT_IDS.join(',')}`,
    `   - anim combo: ${CURATED_ANIMATION_COMBO_IDS.join(',')}`,
    `   - AtlasMotion (sugestão de gênero: ${curatedMotion.genre}) abertura: ${curatedMotion.openings.join(',')} | encerramento: ${curatedMotion.endings.join(',')} | creditos: ${curatedMotion.credits.join(',')} — sugestões de ponto de partida, NÃO obrigatórias; escolha livre dentro do catálogo completo quando a direção exigir`,
    `   - textOverlay templateId: ${CURATED_TEXT_TEMPLATE_IDS.join(',')}`,
    `   - textOverlay motionId: ${CURATED_TEXT_MOTION_IDS.join(',')}`,
    ...userDirectives,
    'CRITÉRIO EDITORIAL: monte o clipe inteiro, da abertura ao encerramento. Mude de plano pela frase musical e pela intenção da cena (use `cuts`), não a cada batida. Versos costumam sustentar o plano; refrões, solos e clímax aceitam mais troca. B-roll entra com motivo, e o canto visível permanece em sincronia.',
    ...buildTransitionVocabularyLines(),
    '6. Escreva `summary`, `editorialNotes` (4 a 8 notas ricas de direção) e cada `reason` em português do Brasil.',
    `7. ${NO_ATLAS_VIDEO_BRANDING_RULE}`,
    '',
    'OPERAÇÕES JSON PERMITIDAS:',
    '{"summary":"...","editorialNotes":["..."],"operations":[',
    '  {"type":"upgrade_images_to_videos","reason":"..."},',
    '  {"type":"set_global_effect","effectId":"cinematic","intensity":0.85,"reason":"..."},',
    '  {"type":"add_effect_span","effectId":"high-contrast","start":32.5,"duration":18.0,"intensity":0.7,"reason":"..."},',
    '  {"type":"split_and_punch_clip","clipId":"<id>","splitAtSec":18.4,"rightScale":1.13,"rightComboId":"combo-pulse","reason":"..."},',
    '  {"type":"set_transition","clipId":"<id>","transitionId":"whip-pan","duration":0.45,"reason":"..."},',
    '  {"type":"set_fades","clipId":"<id>","fadeIn":0.6,"fadeOut":1.2,"reason":"..."},',
    '  {"type":"set_clip_animation","clipId":"<id>","kind":"combo","animationId":"combo-pulse","inDuration":0.45,"reason":"..."},',
    '  {"type":"set_clip_effect","clipId":"<id>","effectId":"warm","intensity":0.6,"reason":"..."},',
    '  {"type":"set_clip_visual","clipId":"<id>","fit":"cover","scale":1.08,"reason":"..."},',
    `  {"type":"add_motion_title","templateId":"${curatedMotion.openings[0] ?? '001'}","title":"...","subtitle":"...","start":0.4,"duration":4.2,"reason":"..."},`,
    '  {"type":"add_text_overlay","templateId":"lt-minimal-line","title":"...","subtitle":"...","start":8.0,"duration":3.5,"motionId":"split-words","reason":"..."},',
    '  {"type":"update_text_clip","clipId":"<id>","title":"...","subtitle":"...","reason":"..."}',
    ']}',
    '',
    `OBJETIVO DO USUÁRIO: ${userGoal}`,
    'CONTEXTO DA TIMELINE (s=start, e=end, d=duration, sk=sceneKind, sec=secao, int=intensidade, lyr=letra):',
    contextJson,
  ].join('\n')
}

function extractFirstJsonObject(raw: string): Record<string, unknown> | null {
  const trimmed = String(raw ?? '').trim()
  if (!trimmed) return null

  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i)
  const candidate = fenced ? fenced[1]!.trim() : trimmed

  try {
    const direct = JSON.parse(candidate)
    if (direct && typeof direct === 'object' && !Array.isArray(direct)) {
      return direct as Record<string, unknown>
    }
  } catch {
    /* tenta recorte por chaves */
  }

  const start = candidate.indexOf('{')
  const end = candidate.lastIndexOf('}')
  if (start >= 0 && end > start) {
    try {
      const sliced = JSON.parse(candidate.slice(start, end + 1))
      if (sliced && typeof sliced === 'object' && !Array.isArray(sliced)) {
        return sliced as Record<string, unknown>
      }
    } catch {
      return null
    }
  }
  return null
}

function sanitizeOperation(raw: unknown): EditorAiDirectorOperation | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const o = raw as Record<string, unknown>
  const type = typeof o.type === 'string' ? o.type.trim() : ''
  const reason =
    typeof o.reason === 'string' && o.reason.trim()
      ? o.reason.trim().slice(0, 240)
      : 'Ajuste aplicado pelo Diretor IA.'

  switch (type) {
    case 'upgrade_images_to_videos':
      return { type: 'upgrade_images_to_videos', reason }

    case 'clear_ai_decorations': {
      const target =
        o.target === 'effects' || o.target === 'texts' || o.target === 'all' ? o.target : 'all'
      return { type: 'clear_ai_decorations', target, reason }
    }

    case 'set_transition': {
      const clipId = typeof o.clipId === 'string' ? o.clipId.trim() : ''
      if (!clipId) return null
      const transitionId =
        o.transitionId === null
          ? null
          : typeof o.transitionId === 'string' && o.transitionId.trim()
            ? o.transitionId.trim()
            : null
      const duration =
        typeof o.duration === 'number' && Number.isFinite(o.duration)
          ? clamp(o.duration, 0.15, 1.8)
          : undefined
      return { type: 'set_transition', clipId, transitionId, duration, reason }
    }

    case 'set_fades': {
      const clipId = typeof o.clipId === 'string' ? o.clipId.trim() : ''
      if (!clipId) return null
      const fadeIn =
        typeof o.fadeIn === 'number' && Number.isFinite(o.fadeIn) ? clamp(o.fadeIn, 0, 3.0) : undefined
      const fadeOut =
        typeof o.fadeOut === 'number' && Number.isFinite(o.fadeOut) ? clamp(o.fadeOut, 0, 3.0) : undefined
      if (fadeIn === undefined && fadeOut === undefined) return null
      return { type: 'set_fades', clipId, fadeIn, fadeOut, reason }
    }

    case 'set_clip_animation': {
      const clipId = typeof o.clipId === 'string' ? o.clipId.trim() : ''
      const kind = o.kind === 'in' || o.kind === 'out' || o.kind === 'combo' ? o.kind : null
      if (!clipId || !kind) return null
      const animationId =
        o.animationId === null
          ? null
          : typeof o.animationId === 'string' && o.animationId.trim()
            ? o.animationId.trim()
            : null
      const inDuration =
        typeof o.inDuration === 'number' && Number.isFinite(o.inDuration)
          ? clamp(o.inDuration, 0.15, 2.5)
          : undefined
      const outDuration =
        typeof o.outDuration === 'number' && Number.isFinite(o.outDuration)
          ? clamp(o.outDuration, 0.15, 2.5)
          : undefined
      return { type: 'set_clip_animation', clipId, kind, animationId, inDuration, outDuration, reason }
    }

    case 'set_clip_effect': {
      const clipId = typeof o.clipId === 'string' ? o.clipId.trim() : ''
      const effectId = typeof o.effectId === 'string' ? o.effectId.trim() : ''
      if (!clipId || !effectId) return null
      const intensity =
        typeof o.intensity === 'number' && Number.isFinite(o.intensity)
          ? clamp(o.intensity, 0.1, 2.0)
          : undefined
      return {
        type: 'set_clip_effect',
        clipId,
        effectId,
        intensity,
        remove: o.remove === true,
        reason,
      }
    }

    case 'set_global_effect': {
      const effectId = typeof o.effectId === 'string' ? o.effectId.trim() : ''
      if (!effectId) return null
      const intensity =
        typeof o.intensity === 'number' && Number.isFinite(o.intensity)
          ? clamp(o.intensity, 0.1, 2.0)
          : undefined
      return { type: 'set_global_effect', effectId, intensity, remove: o.remove === true, reason }
    }

    case 'add_effect_span': {
      const effectId = typeof o.effectId === 'string' ? o.effectId.trim() : ''
      const start = typeof o.start === 'number' && Number.isFinite(o.start) ? Math.max(0, o.start) : null
      const duration =
        typeof o.duration === 'number' && Number.isFinite(o.duration) ? clamp(o.duration, 0.15, 180) : null
      if (!effectId || start === null || duration === null) return null
      const intensity =
        typeof o.intensity === 'number' && Number.isFinite(o.intensity)
          ? clamp(o.intensity, 0.1, 2.0)
          : undefined
      return { type: 'add_effect_span', effectId, start: round2(start), duration: round2(duration), intensity, reason }
    }

    case 'set_clip_visual': {
      const clipId = typeof o.clipId === 'string' ? o.clipId.trim() : ''
      if (!clipId) return null
      const fit = o.fit === 'contain' || o.fit === 'cover' ? o.fit : undefined
      const scale =
        typeof o.scale === 'number' && Number.isFinite(o.scale) ? clamp(o.scale, 0.5, 2) : undefined
      const opacity =
        typeof o.opacity === 'number' && Number.isFinite(o.opacity)
          ? clamp(o.opacity, 0.1, 1)
          : undefined
      if (!fit && scale === undefined && opacity === undefined) return null
      return { type: 'set_clip_visual', clipId, fit, scale, opacity, reason }
    }

    case 'split_and_punch_clip': {
      const clipId = typeof o.clipId === 'string' ? o.clipId.trim() : ''
      const splitAtSec =
        typeof o.splitAtSec === 'number' && Number.isFinite(o.splitAtSec) ? Math.max(0, o.splitAtSec) : null
      if (!clipId || splitAtSec === null) return null
      const rightScale =
        typeof o.rightScale === 'number' && Number.isFinite(o.rightScale)
          ? clamp(o.rightScale, 1.0, 1.45)
          : 1.12
      const rightAnimationInId =
        typeof o.rightAnimationInId === 'string' && o.rightAnimationInId.trim()
          ? o.rightAnimationInId.trim()
          : null
      const rightComboId =
        typeof o.rightComboId === 'string' && o.rightComboId.trim() ? o.rightComboId.trim() : null
      const rightEffectId =
        typeof o.rightEffectId === 'string' && o.rightEffectId.trim() ? o.rightEffectId.trim() : null
      const leftTransitionId =
        typeof o.leftTransitionId === 'string' && o.leftTransitionId.trim() ? o.leftTransitionId.trim() : null
      const transitionDuration =
        typeof o.transitionDuration === 'number' && Number.isFinite(o.transitionDuration)
          ? clamp(o.transitionDuration, 0.15, 1.2)
          : undefined
      return {
        type: 'split_and_punch_clip',
        clipId,
        splitAtSec: round2(splitAtSec),
        rightScale: round2(rightScale),
        rightAnimationInId,
        rightComboId,
        rightEffectId,
        leftTransitionId,
        transitionDuration,
        reason,
      }
    }

    case 'add_motion_title': {
      const templateId = typeof o.templateId === 'string' ? o.templateId.trim() : ''
      const title = typeof o.title === 'string' ? o.title.trim().slice(0, 100) : ''
      if (!title) return null
      const subtitle = typeof o.subtitle === 'string' ? o.subtitle.trim().slice(0, 100) : undefined
      const start = typeof o.start === 'number' && Number.isFinite(o.start) ? Math.max(0, o.start) : 0.4
      const duration =
        typeof o.duration === 'number' && Number.isFinite(o.duration) ? clamp(o.duration, 1.5, 10) : 4.2
      return {
        type: 'add_motion_title',
        templateId: templateId || '001',
        title,
        subtitle,
        start: round2(start),
        duration: round2(duration),
        reason,
      }
    }

    case 'add_text_overlay': {
      const templateId = typeof o.templateId === 'string' ? o.templateId.trim() : 'title-cinematic'
      const title = typeof o.title === 'string' ? o.title.trim().slice(0, 120) : ''
      if (!title) return null
      const subtitle = typeof o.subtitle === 'string' ? o.subtitle.trim().slice(0, 120) : undefined
      const start = typeof o.start === 'number' && Number.isFinite(o.start) ? Math.max(0, o.start) : 0.4
      const duration =
        typeof o.duration === 'number' && Number.isFinite(o.duration) ? clamp(o.duration, 1.0, 10) : 3.5
      const motionId = typeof o.motionId === 'string' && o.motionId.trim() ? o.motionId.trim() : null
      const align =
        o.align === 'left' || o.align === 'center' || o.align === 'right' ? o.align : undefined
      const xPercent =
        typeof o.xPercent === 'number' && Number.isFinite(o.xPercent) ? clamp(o.xPercent, 5, 95) : undefined
      const yPercent =
        typeof o.yPercent === 'number' && Number.isFinite(o.yPercent) ? clamp(o.yPercent, 8, 92) : undefined
      const inId = typeof o.inId === 'string' && o.inId.trim() ? o.inId.trim() : null
      const outId = typeof o.outId === 'string' && o.outId.trim() ? o.outId.trim() : null
      return {
        type: 'add_text_overlay',
        templateId,
        title,
        subtitle,
        start: round2(start),
        duration: round2(duration),
        motionId,
        align,
        xPercent,
        yPercent,
        inId,
        outId,
        reason,
      }
    }

    case 'update_text_clip': {
      const clipId = typeof o.clipId === 'string' ? o.clipId.trim() : ''
      if (!clipId) return null
      const title = typeof o.title === 'string' ? o.title.slice(0, 140) : undefined
      const subtitle = typeof o.subtitle === 'string' ? o.subtitle.slice(0, 140) : undefined
      if (title === undefined && subtitle === undefined) return null
      return { type: 'update_text_clip', clipId, title, subtitle, reason }
    }

    case 'add_opening_title': {
      const title = typeof o.title === 'string' ? o.title.trim().slice(0, 100) : ''
      if (!title) return null
      const subtitle = typeof o.subtitle === 'string' ? o.subtitle.trim().slice(0, 100) : undefined
      const start =
        typeof o.start === 'number' && Number.isFinite(o.start) ? clamp(o.start, 0, 20) : 0.4
      const duration =
        typeof o.duration === 'number' && Number.isFinite(o.duration)
          ? clamp(o.duration, 1.5, 9)
          : 4.0
      const templateId =
        typeof o.templateId === 'string' && o.templateId.trim() ? o.templateId.trim() : undefined
      return { type: 'add_opening_title', title, subtitle, start, duration, templateId, reason }
    }

    default:
      return null
  }
}

/** Interpreta e valida o JSON retornado por Claude, Codex ou Antigravity. */
export function parseEditorAiDirectorPlan(raw: string | Record<string, unknown>): EditorAiDirectorPlan | null {
  const obj = typeof raw === 'string' ? extractFirstJsonObject(raw) : raw
  if (!obj || typeof obj !== 'object') return null

  const summary =
    typeof obj.summary === 'string' && obj.summary.trim()
      ? obj.summary.trim().slice(0, 800)
      : 'Plano completo de direção audiovisual preparado pelo Diretor IA.'

  const editorialNotes = Array.isArray(obj.editorialNotes)
    ? obj.editorialNotes
        .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
        .map((item) => item.trim().slice(0, 280))
        .slice(0, 12)
    : []

  const rawOps = Array.isArray(obj.operations) ? obj.operations : []
  const operations: EditorAiDirectorOperation[] = []
  for (const item of rawOps.slice(0, 180)) {
    const clean = sanitizeOperation(item)
    if (clean) operations.push(clean)
  }

  if (operations.length === 0 && !obj.summary) return null
  return { summary, editorialNotes, operations }
}

/** Plano determinístico completo 100% local (quando o usuário escolhe "Edição local (sem IA)"). */
/**
 * Onde o take longo muda de plano: na marcação musical mais próxima do meio.
 * Sem marcação por perto, o ponto varia de um take ao outro para não virar um padrão.
 */
function punchInPoint(clip: EditorClip, cuts: readonly { timeSec: number }[], index: number): number {
  const length = clipDuration(clip)
  const middle = clip.start + length / 2
  const phrase = cuts
    .map((cut) => cut.timeSec)
    .filter((time) => time >= clip.start + length * 0.35 && time <= clip.start + length * 0.65)
    .sort((a, b) => Math.abs(a - middle) - Math.abs(b - middle))[0]
  return round2(phrase ?? clip.start + length * [0.52, 0.4, 0.61][index % 3]!)
}

export function buildLocalDeterministicAiPlan(input: {
  projectName: string
  timeline: EditorTimeline
  assets: EditorAsset[]
  preset: EditorAiPresetId
  instruction: string
  musicContext?: EditorAiDirectorMusicContext | null
}): EditorAiDirectorPlan {
  const operations: EditorAiDirectorOperation[] = []
  const notes: string[] = []
  const trackById = new Map(input.timeline.tracks.map((t) => [t.id, t]))
  const upgradeable = countUpgradeableImageClips(input.timeline, input.assets)
  const totalDur = mediaTimelineDuration(input.timeline)

  if (upgradeable > 0) {
    operations.push({
      type: 'upgrade_images_to_videos',
      reason: `Substituir ${upgradeable} imagem(ns) provisória(s) pelos vídeos correspondentes da biblioteca.`,
    })
  }

  const videoClips = input.timeline.clips
    .filter((c) => {
      if (c.role !== 'media' || isEffectClip(c) || isTextClip(c)) return false
      const tr = trackById.get(c.trackId)
      return Boolean(tr && tr.kind === 'video' && !tr.locked && !c.locked && !c.aiSlot?.manuallyLockedVersion)
    })
    .sort((a, b) => a.start - b.start)

  const brollClips = videoClips.filter((c) => {
    const tr = trackById.get(c.trackId)
    return c.aiSlot?.sceneKind === 'broll' || /b-?roll|encena|overlay/i.test(tr?.name ?? '')
  })

  const vocalClips = videoClips.filter((c) => !brollClips.includes(c))

  const genreCorpus = [
    input.projectName,
    input.musicContext?.musicName ?? '',
    input.musicContext?.artistName ?? '',
    input.musicContext?.genreOrStyle ?? '',
    input.musicContext?.conceptTitle ?? '',
  ].join(' ')
  const curatedMotion = pickCuratedAtlasMotionIds(genreCorpus)
  const songTitle = input.musicContext?.musicName?.trim() || input.projectName
  // Sem artista conhecido o vídeo sai sem a linha do artista, nunca com um nome inventado.
  const artistName = input.musicContext?.artistName?.trim() || undefined

  const hasEffectGlobal = (id: string) =>
    input.timeline.clips.some((c) => isEffectClip(c) && c.effectId === id)
  const hasAnyTitle = input.timeline.clips.some(
    (c) => isTextClip(c) && !/legenda|caption/i.test(trackById.get(c.trackId)?.name ?? ''),
  )

  if (input.preset === 'clean_minimal') {
    for (const clip of videoClips) {
      if (clip.transitionOut) {
        operations.push({
          type: 'set_transition',
          clipId: clip.id,
          transitionId: null,
          reason: 'Corte seco limpo sem transição excessiva.',
        })
      }
    }
    if (!hasEffectGlobal('cinematic') && videoClips.length > 0) {
      operations.push({
        type: 'set_global_effect',
        effectId: 'cinematic',
        intensity: 0.75,
        reason: 'Grade cinematográfica limpa para coesão de cor.',
      })
    }
    if (!hasEffectGlobal('vignette-soft') && videoClips.length > 0) {
      operations.push({
        type: 'set_global_effect',
        effectId: 'vignette-soft',
        intensity: 0.65,
        reason: 'Vinheta discreta direcionando foco para o quadro.',
      })
    }
    if (!hasAnyTitle && totalDur >= 6) {
      operations.push({
        type: 'add_motion_title',
        templateId: curatedMotion.openings[0] ?? '001',
        title: songTitle,
        subtitle: artistName,
        start: 0.5,
        duration: Math.min(4.2, totalDur * 0.35),
        reason: 'Abertura limpa em AtlasMotion com título da música.',
      })
    }
    notes.push('Estética limpa aplicada localmente: cortes secos preservados com grade coesa e abertura elegante.')
  } else if (videoClips.length > 0) {
    const isShow = input.preset === 'high_impact_show'
    const isDynamic = input.preset === 'dynamic_music_video'
    const isCinematic = input.preset === 'cinematic_rhythm'

    const songSeed = videoClips.map((clip) => `${clip.assetId}@${clip.start}`).join('|')
    const pickLook = (pool: string[], moment: string) =>
      pickFromPool(pool.filter((id) => Boolean(editorEffectById(id))), `${songSeed}:${moment}`, 1)[0]!

    // 1. Look global multicamada (grade + vinheta + assinatura de lente/película)
    const primaryGrade = isShow
      ? 'blockbuster'
      : isDynamic
        ? 'teal-orange'
        : isCinematic
          ? 'cinematic'
          : 'cinematic'
    if (!hasEffectGlobal(primaryGrade)) {
      operations.push({
        type: 'set_global_effect',
        effectId: primaryGrade,
        intensity: isShow ? 1.0 : 0.85,
        reason: `Unidade visual base (${primaryGrade}) cobrindo toda a narrativa do clipe.`,
      })
    }
    if (!hasEffectGlobal('vignette-soft')) {
      operations.push({
        type: 'set_global_effect',
        effectId: 'vignette-soft',
        intensity: 0.75,
        reason: 'Vinheta cinematográfica de profundidade e foco central.',
      })
    }
    const textureFx = 'noise-grain'
    if (!hasEffectGlobal(textureFx)) {
      operations.push({
        type: 'set_global_effect',
        effectId: textureFx,
        intensity: isCinematic ? 0.65 : 0.45,
        reason: 'Textura orgânica sutil de película cinematográfica sem flares artificiais.',
      })
    }

    // 2. Arco fotográfico de cor/contraste por atos da música + impactos rítmicos limpos (sem partículas/godrays/bloom automáticos)
    if (totalDur >= 16) {
      const cuts = (input.timeline.musicalCuts ?? []).filter((c) => c.kind === 'section')
      const chorus1Start = cuts.find((c) => /refr[aã]o|chorus/i.test(c.label))?.timeSec ?? round2(totalDur * 0.28)
      const bridgeStart = cuts.find((c) => /ponte|bridge|solo/i.test(c.label))?.timeSec ?? round2(totalDur * 0.58)
      const climaxStart = cuts.find((c) => /cl[ií]max|final|refr[aã]o\s*2|refr[aã]o\s*3/i.test(c.label))?.timeSec ?? round2(totalDur * 0.74)

      operations.push({
        type: 'add_effect_span',
        effectId: isShow ? 'white-flash' : 'high-contrast',
        start: Math.max(0.2, chorus1Start),
        duration: isShow ? 0.35 : 0.55,
        intensity: isShow ? 0.85 : 0.65,
        reason: 'Acento fotográfico marcando a virada para o primeiro refrão.',
      })
      operations.push({
        type: 'add_effect_span',
        effectId: pickLook(isShow || isDynamic ? ['high-contrast', 'vivid', 'teal-orange', 'anamorphic'] : ['warm', 'teal-orange', 'vivid', 'anamorphic'], 'refrao'),
        start: chorus1Start,
        duration: Math.max(4, Math.min(22, totalDur * 0.18)),
        intensity: 0.7,
        reason: 'Elevação equilibrada de cor e presença durante o primeiro refrão.',
      })
      operations.push({
        type: 'add_effect_span',
        effectId: pickLook(isShow ? ['bleach-bypass', 'cool', 'film-noir', 'day-for-night'] : ['cool', 'day-for-night', 'old-film', 'bleach-bypass'], 'ponte'),
        start: bridgeStart,
        duration: Math.max(4, Math.min(16, totalDur * 0.14)),
        intensity: 0.65,
        reason: 'Contraste tonal limpo diferenciando a ponte/interlúdio musical.',
      })
      operations.push({
        type: 'add_effect_span',
        effectId: pickLook(isShow ? ['camera-shake', 'white-flash', 'zoom-blur'] : ['white-flash', 'zoom-blur'], 'climax'),
        start: climaxStart,
        duration: isShow ? 0.55 : 0.35,
        intensity: 0.85,
        reason: 'Impacto rítmico marcando a entrada do clímax final.',
      })
      operations.push({
        type: 'add_effect_span',
        effectId: isShow ? 'blockbuster' : 'high-contrast',
        start: climaxStart,
        duration: Math.max(4, Math.min(24, totalDur - climaxStart - 2)),
        intensity: 0.75,
        reason: 'Sustentação fotográfica de contraste no clímax até o desfecho sem efeitos artificiais.',
      })
    }

    // 3. Abertura e encerramento com fade visual real em clipes multi-cena (e respiro 0.3s nos B-rolls)
    if (videoClips.length >= 2) {
      // Abre e encerra o vídeo quem começa primeiro e quem termina por último, em qualquer faixa.
      const firstClip = videoClips.reduce((best, c) => (c.start < best.start ? c : best))
      const lastClip = videoClips.reduce((best, c) => (c.start + clipDuration(c) > best.start + clipDuration(best) ? c : best))
      operations.push({
        type: 'set_fades',
        clipId: firstClip.id,
        fadeIn: Math.min(0.85, clipDuration(firstClip) * 0.35),
        reason: 'Abertura cinematográfica saindo do preto.',
      })
      operations.push({
        type: 'set_fades',
        clipId: lastClip.id,
        fadeOut: Math.min(1.5, clipDuration(lastClip) * 0.4),
        reason: 'Encerramento suave em fade-out para o preto.',
      })
    } else if (brollClips.length > 0) {
      operations.push({
        type: 'set_fades',
        clipId: brollClips[0]!.id,
        fadeIn: 0.3,
        fadeOut: 0.3,
        reason: 'Entrada e saída suaves no B-roll para transição orgânica.',
      })
    }

    // 4. Transições limpas e vida de câmera nos B-rolls (in + combo sem efeitos atmosféricos/glow)
    // Cada música ganha a própria combinação, dentro do tom do preset.
    const [soft, impact, motion, chapter, organic, urban] = TRANSITION_INTENTS.map((group) => group.ids)
    const transitionPalette = pickTransitionPalette(
      isShow
        ? [...impact!, ...motion!, ...urban!.slice(0, 3), 'led-wall', 'film-burn']
        : isDynamic
          ? [...impact!, ...motion!, ...chapter!]
          : [...soft!, ...organic!, ...chapter!.slice(0, 5)],
      songSeed,
    )

    const inAnimPalette = isShow || isDynamic
      ? ['in-zoom', 'in-flash-white', 'in-zoom-out', 'in-shake', 'in-blur']
      : ['in-zoom-out', 'in-blur', 'in-fade', 'in-zoom']

    const comboPalette = isShow
      ? ['combo-zoom-bounce', 'combo-shake', 'combo-pulse']
      : isDynamic
        ? ['combo-zoom-bounce', 'combo-pulse', 'combo-pendulum-1']
        : ['combo-pulse', 'combo-float']

    brollClips.slice(0, 22).forEach((clip, idx) => {
      const dur = clipDuration(clip)
      operations.push({
        type: 'set_clip_visual',
        clipId: clip.id,
        fit: 'cover',
        scale: round2(1.03 + (idx % 3) * 0.03),
        reason: 'Preenchimento de quadro cinematográfico com variação sutil de plano.',
      })
      operations.push({
        type: 'set_clip_animation',
        clipId: clip.id,
        kind: 'in',
        animationId: inAnimPalette[idx % inAnimPalette.length]!,
        inDuration: isDynamic || isShow ? 0.38 : 0.55,
        reason: 'Entrada dinâmica dando impacto visual ao corte do B-roll.',
      })
      if (dur >= 2.2) {
        operations.push({
          type: 'set_clip_animation',
          clipId: clip.id,
          kind: 'combo',
          animationId: comboPalette[idx % comboPalette.length]!,
          reason: 'Movimento orgânico contínuo para manter a cena viva no ritmo da música.',
        })
      }
      if (dur >= 1.8) {
        operations.push({
          type: 'set_transition',
          clipId: clip.id,
          transitionId: transitionPalette[idx % transitionPalette.length]!,
          duration: isDynamic || isShow ? 0.42 : 0.6,
          reason: 'Transição cinematográfica conectando o B-roll à próxima cena.',
        })
      }
    })

    // 5. Cortes multicâmera com punch-in em takes longos (>= 5.2s), preservando 100% do LipSync
    const longClips = videoClips.filter((c) => clipDuration(c) >= 5.2).slice(0, 8)
    longClips.forEach((clip, idx) => {
      const splitAtSec = punchInPoint(clip, input.timeline.musicalCuts ?? [], idx)
      const isBroll = brollClips.includes(clip)
      operations.push({
        type: 'split_and_punch_clip',
        clipId: clip.id,
        splitAtSec,
        rightScale: round2(1.11 + (idx % 2) * 0.04),
        rightComboId: isBroll ? comboPalette[idx % comboPalette.length]! : null,
        rightEffectId: null,
        reason: 'Corte multicâmera com punch-in no meio do take longo preservando sincronia exata.',
      })
    })

    // 6. Embalagem tipográfica profissional (AtlasMotion abertura + lower third artista + encerramento)
    if (!hasAnyTitle && totalDur >= 6) {
      operations.push({
        type: 'add_motion_title',
        templateId: curatedMotion.openings[0] ?? '001',
        title: songTitle,
        subtitle: artistName,
        start: 0.4,
        duration: Math.min(4.5, totalDur * 0.3),
        reason: `Abertura cinematográfica AtlasMotion (${curatedMotion.genre}) apresentando a música.`,
      })
      if (artistName && totalDur >= 18) {
        const firstVocalStart = vocalClips[0]?.start ?? 7.5
        operations.push({
          type: 'add_text_overlay',
          templateId: 'lt-minimal-line',
          title: artistName,
          subtitle: songTitle,
          start: round2(Math.max(5.5, firstVocalStart + 0.6)),
          duration: 3.6,
          motionId: 'split-words',
          reason: 'Lower third elegante identificando o artista na primeira performance.',
        })
      }
      if (totalDur >= 24) {
        const outroDur = Math.min(5.0, Math.max(3.2, totalDur * 0.08))
        operations.push({
          type: 'add_motion_title',
          templateId: curatedMotion.endings[0] ?? curatedMotion.credits[0] ?? '078',
          title: songTitle,
          subtitle: artistName,
          start: round2(Math.max(6, totalDur - outroDur - 0.3)),
          duration: round2(outroDur),
          reason: 'Encerramento cinematográfico AtlasMotion fechando o videoclipe.',
        })
      }
    }

    notes.push(
      `Direção local completa (${input.preset}) com look multicamada, arco de luz por atos, punch-ins multicâmera preservando LipSync e títulos AtlasMotion (${curatedMotion.genre}).`,
    )
  }

  return {
    summary:
      operations.length > 0
        ? `Edição local completa preparada com ${operations.length} ação(ões) profissionais (0 créditos de IA externa).`
        : 'A timeline já está consistente e atualizada.',
    editorialNotes: notes,
    operations,
  }
}

export interface ApplyEditorAiPlanResult {
  timeline: EditorTimeline
  upgradedImagesCount: number
  appliedOperationsCount: number
  ignoredOperationsCount: number
  appliedOperations: EditorAiDirectorOperation[]
}

export interface EditorAiOperationBreakdown {
  total: number
  effects: number
  transitions: number
  animations: number
  cameraCuts: number
  titles: number
  fadesAndVisual: number
}

export function summarizeAppliedAiOperations(
  operations: readonly EditorAiDirectorOperation[],
): EditorAiOperationBreakdown {
  const counts: EditorAiOperationBreakdown = {
    total: operations.length,
    effects: 0,
    transitions: 0,
    animations: 0,
    cameraCuts: 0,
    titles: 0,
    fadesAndVisual: 0,
  }
  for (const op of operations) {
    switch (op.type) {
      case 'set_global_effect':
      case 'add_effect_span':
      case 'set_clip_effect':
        counts.effects += 1
        break
      case 'set_transition':
        counts.transitions += 1
        break
      case 'set_clip_animation':
        counts.animations += 1
        break
      case 'split_and_punch_clip':
        counts.cameraCuts += 1
        break
      case 'add_motion_title':
      case 'add_text_overlay':
      case 'add_opening_title':
      case 'update_text_clip':
        counts.titles += 1
        break
      case 'set_fades':
      case 'set_clip_visual':
        counts.fadesAndVisual += 1
        break
      default:
        break
    }
  }
  return counts
}

/**
 * Aplica com segurança e determinismo um plano do Diretor IA à timeline.
 * Garante todas as proteções do Editor (faixas travadas, áudio master intacto, legendas preservadas, IDs válidos de catálogo).
 */
export function applyEditorAiDirectorPlan(
  timeline: EditorTimeline,
  assets: EditorAsset[],
  plan: EditorAiDirectorPlan,
  opts: { sceneHints?: Map<string, SceneUpgradeHint> } = {},
): ApplyEditorAiPlanResult {
  let next = timeline
  let upgradedImagesCount = 0
  let appliedOperationsCount = 0
  let ignoredOperationsCount = 0
  const appliedOperations: EditorAiDirectorOperation[] = []

  const isMutableVisualClip = (current: EditorTimeline, clipId: string): EditorClip | null => {
    const clip = findClip(current, clipId)
    if (!clip || clip.role !== 'media' || isEffectClip(clip) || isTextClip(clip)) return null
    const track = current.tracks.find((t) => t.id === clip.trackId)
    if (!track || track.kind !== 'video' || track.locked) return null
    if (clip.locked || clip.aiSlot?.manuallyLockedVersion) return null
    return clip
  }

  const isMutableTextClip = (current: EditorTimeline, clipId: string): EditorClip | null => {
    const clip = findClip(current, clipId)
    if (!clip || !isTextClip(clip)) return null
    const track = current.tracks.find((t) => t.id === clip.trackId)
    if (!track || track.locked || clip.locked) return null
    return clip
  }

  const isVocalLipSyncClip = (current: EditorTimeline, clip: EditorClip): boolean => {
    if (clip.aiSlot?.sceneKind === 'vocal') return true
    const track = current.tracks.find((t) => t.id === clip.trackId)
    return Boolean(track && /vocal|lipsync|cantor/i.test(track.name) && !/b-?roll/i.test(track.name))
  }

  for (const op of plan.operations) {
    switch (op.type) {
      case 'upgrade_images_to_videos': {
        const res = autoUpgradeImageClipsToVideos(next, assets, { sceneHints: opts.sceneHints })
        if (res.upgradedCount > 0) {
          next = res.timeline
          upgradedImagesCount += res.upgradedCount
          appliedOperationsCount += 1
          appliedOperations.push(op)
        }
        break
      }

      case 'clear_ai_decorations': {
        const removableIds: string[] = []
        for (const clip of next.clips) {
          const track = next.tracks.find((t) => t.id === clip.trackId)
          if (!track || track.locked || clip.locked) continue
          if ((op.target === 'effects' || op.target === 'all') && isEffectClip(clip)) {
            removableIds.push(clip.id)
          } else if (
            (op.target === 'texts' || op.target === 'all') &&
            isTextClip(clip) &&
            !/legenda|caption/i.test(track.name)
          ) {
            removableIds.push(clip.id)
          }
        }
        if (removableIds.length > 0) {
          next = deleteClips(next, removableIds, false)
          appliedOperationsCount += 1
          appliedOperations.push(op)
        }
        break
      }

      case 'set_transition': {
        const clip = isMutableVisualClip(next, op.clipId)
        if (!clip) {
          ignoredOperationsCount += 1
          break
        }
        if (op.transitionId === null) {
          next = setClipTransition(next, clip.id, null)
          appliedOperationsCount += 1
          appliedOperations.push(op)
          break
        }
        const def = editorTransitionById(op.transitionId)
        if (!def) {
          ignoredOperationsCount += 1
          break
        }
        const maxDur = Math.max(0.15, Math.min(1.5, clipDuration(clip) * 0.45))
        const duration = clamp(op.duration ?? def.defaultDuration, 0.15, maxDur)
        next = setClipTransition(next, clip.id, { id: def.id, duration })
        appliedOperationsCount += 1
        appliedOperations.push({ ...op, duration })
        break
      }

      case 'set_fades': {
        const clip = isMutableVisualClip(next, op.clipId)
        if (!clip) {
          ignoredOperationsCount += 1
          break
        }
        const halfDur = Math.max(0, clipDuration(clip) * 0.45)
        const patch: Partial<EditorClip> = {}
        if (op.fadeIn !== undefined) patch.fadeIn = round2(clamp(op.fadeIn, 0, halfDur))
        if (op.fadeOut !== undefined) patch.fadeOut = round2(clamp(op.fadeOut, 0, halfDur))
        next = updateClip(next, clip.id, patch)
        appliedOperationsCount += 1
        appliedOperations.push(op)
        break
      }

      case 'set_clip_animation': {
        const clip = isMutableVisualClip(next, op.clipId) ?? isMutableTextClip(next, op.clipId)
        if (!clip) {
          ignoredOperationsCount += 1
          break
        }
        if (op.animationId === null) {
          const anim = { ...clip.animation }
          if (op.kind === 'in') anim.inId = null
          if (op.kind === 'out') anim.outId = null
          if (op.kind === 'combo') anim.comboId = null
          next = updateClip(next, clip.id, { animation: anim })
          appliedOperationsCount += 1
          appliedOperations.push(op)
          break
        }
        const def = editorAnimationById(op.animationId)
        if (!def || def.kind !== op.kind) {
          ignoredOperationsCount += 1
          break
        }
        const currentSlot =
          op.kind === 'in'
            ? clip.animation.inId
            : op.kind === 'out'
              ? clip.animation.outId
              : clip.animation.comboId
        if (currentSlot !== def.id) {
          next = setClipAnimationSlot(next, clip.id, op.kind, def.id)
        }
        if (op.inDuration !== undefined || op.outDuration !== undefined) {
          next = patchClipAnimation(next, clip.id, {
            ...(op.inDuration !== undefined ? { inDuration: op.inDuration } : {}),
            ...(op.outDuration !== undefined ? { outDuration: op.outDuration } : {}),
          })
        }
        appliedOperationsCount += 1
        appliedOperations.push(op)
        break
      }

      case 'set_clip_effect': {
        const clip = isMutableVisualClip(next, op.clipId)
        const def = editorEffectById(op.effectId)
        if (!clip || !def) {
          ignoredOperationsCount += 1
          break
        }
        if (op.remove) {
          next = removeClipEffect(next, clip.id, def.id)
        } else {
          const intensity = clamp(op.intensity ?? 0.85, 0.1, 2.0)
          next = addClipEffect(next, clip.id, def.id)
          const updatedClip = findClip(next, clip.id)
          if (updatedClip) {
            next = updateClip(next, clip.id, {
              effects: updatedClip.effects.map((eff) =>
                eff.id === def.id ? { ...eff, intensity } : eff,
              ),
            })
          }
        }
        appliedOperationsCount += 1
        appliedOperations.push(op)
        break
      }

      case 'set_global_effect': {
        const def = editorEffectById(op.effectId)
        if (!def) {
          ignoredOperationsCount += 1
          break
        }
        const existing = next.clips.filter((c) => isEffectClip(c) && c.effectId === def.id)
        if (op.remove) {
          if (existing.length > 0) {
            next = deleteClips(
              next,
              existing.map((c) => c.id),
              false,
            )
            appliedOperationsCount += 1
            appliedOperations.push(op)
          }
        } else {
          const applied = applyEffectToFullTimeline(next, def.id)
          if (applied.clipId) {
            next = applied.timeline
            if (op.intensity !== undefined) {
              next = setEffectIntensity(next, applied.clipId, clamp(op.intensity, 0.1, 2.0))
            }
            appliedOperationsCount += 1
            appliedOperations.push(op)
          } else {
            ignoredOperationsCount += 1
          }
        }
        break
      }

      case 'add_effect_span': {
        const def = editorEffectById(op.effectId)
        const maxDur = mediaTimelineDuration(next)
        if (!def || maxDur <= 0.2) {
          ignoredOperationsCount += 1
          break
        }
        const start = clamp(op.start, 0, Math.max(0, maxDur - 0.15))
        const duration = clamp(op.duration, 0.15, Math.max(0.15, maxDur - start))
        const inserted = insertEffectClip(next, def.id, {
          start,
          duration,
          exactStart: true,
        })
        if (!inserted.clipId) {
          ignoredOperationsCount += 1
          break
        }
        next = inserted.timeline
        if (op.intensity !== undefined) {
          next = setEffectIntensity(next, inserted.clipId, clamp(op.intensity, 0.1, 2.0))
        }
        appliedOperationsCount += 1
        appliedOperations.push({ ...op, start: round2(start), duration: round2(duration) })
        break
      }

      case 'set_clip_visual': {
        const clip = isMutableVisualClip(next, op.clipId)
        if (!clip) {
          ignoredOperationsCount += 1
          break
        }
        const patch: Partial<EditorClip> = {}
        if (op.fit) patch.fit = op.fit
        if (op.scale !== undefined) patch.scale = round2(clamp(op.scale, 0.5, 2))
        if (op.opacity !== undefined) patch.opacity = round2(clamp(op.opacity, 0.1, 1))
        next = updateClip(next, clip.id, patch)
        appliedOperationsCount += 1
        appliedOperations.push(op)
        break
      }

      case 'split_and_punch_clip': {
        const clip = isMutableVisualClip(next, op.clipId)
        if (!clip) {
          ignoredOperationsCount += 1
          break
        }
        const dur = clipDuration(clip)
        if (dur < 2.0) {
          ignoredOperationsCount += 1
          break
        }
        const minSplit = clip.start + 0.8
        const maxSplit = clipEnd(clip) - 0.8
        if (minSplit >= maxSplit) {
          ignoredOperationsCount += 1
          break
        }
        const splitTime = round2(clamp(op.splitAtSec, minSplit, maxSplit))
        const splitRes = splitClip(next, clip.id, splitTime)
        if (!splitRes.rightId) {
          ignoredOperationsCount += 1
          break
        }
        next = splitRes.timeline
        const rightId = splitRes.rightId
        const isVocal = isVocalLipSyncClip(next, clip)
        const rightScale = round2(clamp(op.rightScale ?? 1.12, 1.0, 1.45))

        next = updateClip(next, rightId, { scale: rightScale, fit: 'cover' })

        if (!isVocal && op.rightAnimationInId) {
          const animIn = editorAnimationById(op.rightAnimationInId)
          if (animIn && animIn.kind === 'in') {
            next = setClipAnimationSlot(next, rightId, 'in', animIn.id)
          }
        }
        if (!isVocal && op.rightComboId) {
          const animCombo = editorAnimationById(op.rightComboId)
          if (animCombo && animCombo.kind === 'combo') {
            next = setClipAnimationSlot(next, rightId, 'combo', animCombo.id)
          }
        }
        if (op.rightEffectId && editorEffectById(op.rightEffectId)) {
          next = addClipEffect(next, rightId, op.rightEffectId)
        }
        if (!isVocal && op.leftTransitionId) {
          const transDef = editorTransitionById(op.leftTransitionId)
          if (transDef) {
            const transDur = clamp(op.transitionDuration ?? transDef.defaultDuration, 0.15, 0.9)
            next = setClipTransition(next, clip.id, { id: transDef.id, duration: transDur })
          }
        }

        appliedOperationsCount += 1
        appliedOperations.push({ ...op, splitAtSec: splitTime, rightScale })
        break
      }

      case 'add_motion_title': {
        if (findForbiddenAtlasVideoBranding(op.title) || findForbiddenAtlasVideoBranding(op.subtitle)) {
          ignoredOperationsCount += 1
          break
        }
        const resolvedId = motionModelMetaById(op.templateId)
          ? op.templateId
          : isAtlasMotionTemplateId('001')
            ? '001'
            : ''
        if (!resolvedId) {
          ignoredOperationsCount += 1
          break
        }
        const inserted = insertMotionTextClip(next, resolvedId, {
          start: op.start,
          duration: op.duration ?? 4.2,
          exactStart: true,
          title: op.title,
          subtitle: op.subtitle,
        })
        if (!inserted.clipId) {
          ignoredOperationsCount += 1
          break
        }
        next = inserted.timeline
        appliedOperationsCount += 1
        appliedOperations.push({ ...op, templateId: resolvedId })
        break
      }

      case 'add_text_overlay': {
        if (findForbiddenAtlasVideoBranding(op.title) || findForbiddenAtlasVideoBranding(op.subtitle)) {
          ignoredOperationsCount += 1
          break
        }
        // Evita sobreposição duplicada de títulos de abertura já existentes na faixa de Títulos
        if (op.start < 8) {
          const opEnd = op.start + (op.duration ?? 3.5)
          const overlappingOpeningIds = next.clips
            .filter((c) => {
              if (!isTextClip(c) || c.locked) return false
              const tr = next.tracks.find((t) => t.id === c.trackId)
              if (!tr || tr.locked || /legenda|caption/i.test(tr.name)) return false
              return c.start < opEnd && clipEnd(c) > op.start
            })
            .map((c) => c.id)
          if (overlappingOpeningIds.length > 0) {
            next = deleteClips(next, overlappingOpeningIds, false)
          }
        }
        if (isAtlasMotionTemplateId(op.templateId)) {
          const inserted = insertMotionTextClip(next, op.templateId, {
            start: op.start,
            duration: op.duration ?? 4.0,
            exactStart: true,
            title: op.title,
            subtitle: op.subtitle,
          })
          if (!inserted.clipId) {
            ignoredOperationsCount += 1
            break
          }
          next = inserted.timeline
          appliedOperationsCount += 1
          appliedOperations.push(op)
          break
        }

        const resolvedTemplateId = editorTextTemplateById(op.templateId) ? op.templateId : 'title-cinematic'
        const inserted = insertTextClip(next, resolvedTemplateId, {
          start: op.start,
          duration: op.duration ?? 3.5,
          exactStart: true,
          title: op.title,
          subtitle: op.subtitle,
        })
        if (!inserted.clipId) {
          ignoredOperationsCount += 1
          break
        }
        next = inserted.timeline

        const textPatch: Record<string, unknown> = {}
        if (op.motionId !== undefined) {
          const normMotion = normalizeTextMotionId(op.motionId ?? 'none')
          textPatch.motionId = normMotion === 'none' ? null : normMotion
        }
        if (op.align) textPatch.align = op.align
        if (op.xPercent !== undefined) textPatch.xPercent = op.xPercent
        if (op.yPercent !== undefined) textPatch.yPercent = op.yPercent
        if (Object.keys(textPatch).length > 0) {
          next = updateTextContent(next, inserted.clipId, textPatch)
        }
        if (op.inId && editorAnimationById(op.inId)?.kind === 'in') {
          next = patchClipAnimation(next, inserted.clipId, { inId: op.inId })
        }
        if (op.outId && editorAnimationById(op.outId)?.kind === 'out') {
          next = patchClipAnimation(next, inserted.clipId, { outId: op.outId })
        }

        appliedOperationsCount += 1
        appliedOperations.push({ ...op, templateId: resolvedTemplateId })
        break
      }

      case 'update_text_clip': {
        if (findForbiddenAtlasVideoBranding(op.title) || findForbiddenAtlasVideoBranding(op.subtitle)) {
          ignoredOperationsCount += 1
          break
        }
        const clip = isMutableTextClip(next, op.clipId)
        if (!clip || !clip.text) {
          ignoredOperationsCount += 1
          break
        }
        next = updateTextContent(next, clip.id, {
          ...(op.title !== undefined ? { title: op.title } : {}),
          ...(op.subtitle !== undefined ? { subtitle: op.subtitle } : {}),
          ...(clip.text.motion
            ? {
                motion: {
                  ...clip.text.motion,
                  ...(op.title !== undefined ? { title: op.title } : {}),
                  ...(op.subtitle !== undefined ? { artist: op.subtitle } : {}),
                },
              }
            : {}),
        })
        appliedOperationsCount += 1
        appliedOperations.push(op)
        break
      }

      case 'add_opening_title': {
        if (findForbiddenAtlasVideoBranding(op.title) || findForbiddenAtlasVideoBranding(op.subtitle)) {
          ignoredOperationsCount += 1
          break
        }
        const startAt = op.start ?? 0.4
        const targetDur = clamp(op.duration ?? 4.0, 1.5, 9)
        const overlappingOpeningIds = next.clips
          .filter((c) => {
            if (!isTextClip(c) || c.locked) return false
            const tr = next.tracks.find((t) => t.id === c.trackId)
            if (!tr || tr.locked || /legenda|caption/i.test(tr.name)) return false
            return c.start < startAt + targetDur && clipEnd(c) > startAt
          })
          .map((c) => c.id)
        if (overlappingOpeningIds.length > 0) {
          next = deleteClips(next, overlappingOpeningIds, false)
        }
        const templateId =
          op.templateId && (isAtlasMotionTemplateId(op.templateId) || Boolean(editorTextTemplateById(op.templateId)))
            ? op.templateId
            : 'title-cinematic'
        const inserted = insertTextClip(next, templateId, {
          start: startAt,
          duration: targetDur,
          exactStart: true,
          title: op.title,
          subtitle: op.subtitle,
        })
        if (!inserted.clipId) {
          ignoredOperationsCount += 1
          break
        }
        next = inserted.timeline
        if (!isAtlasMotionTemplateId(templateId)) {
          next = {
            ...next,
            clips: next.clips.map((c) =>
              c.id === inserted.clipId ? { ...c, inPoint: 0, outPoint: targetDur } : c,
            ),
          }
        }
        appliedOperationsCount += 1
        appliedOperations.push(op)
        break
      }
    }
  }

  return {
    timeline: next,
    upgradedImagesCount,
    appliedOperationsCount,
    ignoredOperationsCount,
    appliedOperations,
  }
}
