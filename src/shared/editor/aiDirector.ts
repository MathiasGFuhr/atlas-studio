import type {
  EditingDirectorAutonomyMode,
  EditingDirectorProvider,
} from '../agents/claude'
import { EDITOR_ANIMATIONS, editorAnimationById, type EditorAnimationKind } from './animationsCatalog'
import { autoUpgradeImageClipsToVideos, countUpgradeableImageClips, type SceneUpgradeHint } from './autoVideoUpgrade'
import { editorEffectById } from './effectsCatalog'
import {
  addClipEffect,
  applyEffectToFullTimeline,
  clipDuration,
  clipEnd,
  deleteClips,
  findClip,
  insertTextClip,
  isEffectClip,
  isTextClip,
  removeClipEffect,
  setClipAnimationSlot,
  setClipTransition,
  updateClip,
  updateTextContent,
} from './timelineOps'
import { editorTransitionById } from './transitionsCatalog'
import type { EditorAsset, EditorClip, EditorTimeline } from './types'

export type EditorAiPresetId =
  | 'auto_polish'
  | 'cinematic_rhythm'
  | 'dynamic_music_video'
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
    description: 'Troca imagens por vídeos, harmoniza transições e aplica acabamento cinematográfico.',
    defaultInstruction:
      'Substitua todas as imagens provisórias pelos vídeos correspondentes, aplique um acabamento visual cinematográfico equilibrado e adicione transições suaves apenas nos cortes onde fizer sentido musical.',
  },
  {
    id: 'cinematic_rhythm',
    label: 'Ritmo cinematográfico',
    description: 'Transições sutis em B-roll, fades elegantes e contraste de cinema.',
    defaultInstruction:
      'Refine a montagem com estética cinematográfica: mantenha cortes limpos nas performances vocais, adicione fades suaves nos B-rolls e um visual cinemático discreto.',
  },
  {
    id: 'dynamic_music_video',
    label: 'Clipe dinâmico',
    description: 'Energia visual com animações leves de entrada e passagens ágeis.',
    defaultInstruction:
      'Dê mais energia de videoclipe profissional: use transições ágeis nas mudanças de seção e micro-animações sutis em entradas de B-roll, sem exagerar nem dessincronizar o vocal.',
  },
  {
    id: 'clean_minimal',
    label: 'Corte seco limpo',
    description: 'Troca imagens por vídeos e limpa excessos mantendo estética natural.',
    defaultInstruction:
      'Troque imagens provisórias pelos vídeos reais e priorize cortes secos limpos e naturais sem poluição visual.',
  },
  {
    id: 'custom',
    label: 'Personalizado',
    description: 'Descreva exatamente como a IA deve editar a timeline.',
    defaultInstruction: '',
  },
]

export type EditorAiDirectorOperation =
  | {
      type: 'upgrade_images_to_videos'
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
      remove?: boolean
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

/** Curadoria de IDs reais e populares do catálogo para orientar a IA sem estourar contexto. */
const CURATED_EFFECT_IDS = [
  'cinematic',
  'vignette-soft',
  'teal-orange',
  'golden-hour',
  'warm',
  'cool',
  'vivid',
  'adjustment',
  'glow',
  'bloom',
  'anamorphic',
  'old-film',
  'noise-grain',
  'blockbuster',
  'film-noir',
  'high-contrast',
  'sharpen',
  'dream',
  'mist',
].filter((id) => Boolean(editorEffectById(id)))

const CURATED_TRANSITION_IDS = [
  'fade',
  'dissolve',
  'film-dissolve',
  'fade-color',
  'cross-zoom',
  'simple-zoom',
  'dreamy',
  'whip-pan',
  'slide-left',
  'wipe-left',
  'wipe-right',
  'flash-fade',
  'bloom-dissolve',
  'bokeh-dissolve',
].filter((id) => Boolean(editorTransitionById(id)))

const CURATED_ANIMATION_IN_IDS = EDITOR_ANIMATIONS.filter((a) => a.kind === 'in')
  .slice(0, 12)
  .map((a) => a.id)
const CURATED_ANIMATION_OUT_IDS = EDITOR_ANIMATIONS.filter((a) => a.kind === 'out')
  .slice(0, 8)
  .map((a) => a.id)

export const EDITOR_AI_DIRECTOR_PLAN_SCHEMA = {
  type: 'object',
  properties: {
    summary: { type: 'string', description: 'Resumo objetivo em português do Brasil do plano de edição.' },
    editorialNotes: {
      type: 'array',
      items: { type: 'string' },
      description: 'Notas curtas de direção audiovisual em português.',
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
              'set_transition',
              'set_fades',
              'set_clip_animation',
              'set_clip_effect',
              'set_global_effect',
              'set_clip_visual',
              'update_text_clip',
              'add_opening_title',
            ],
          },
          clipId: { type: 'string' },
          transitionId: { type: ['string', 'null'] },
          duration: { type: 'number' },
          fadeIn: { type: 'number' },
          fadeOut: { type: 'number' },
          kind: { type: 'string', enum: ['in', 'out', 'combo'] },
          animationId: { type: ['string', 'null'] },
          effectId: { type: 'string' },
          intensity: { type: 'number' },
          remove: { type: 'boolean' },
          fit: { type: 'string', enum: ['contain', 'cover'] },
          scale: { type: 'number' },
          opacity: { type: 'number' },
          title: { type: 'string' },
          subtitle: { type: 'string' },
          start: { type: 'number' },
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

/** Constrói o prompt estruturado enviado ao provedor de IA escolhido pelo usuário. */
export function buildEditorAiDirectorPrompt(input: {
  projectName: string
  timeline: EditorTimeline
  assets: EditorAsset[]
  preset: EditorAiPresetId
  instruction: string
  autonomyMode: EditingDirectorAutonomyMode
}): string {
  const assetById = new Map(input.assets.map((a) => [a.id, a]))
  const trackById = new Map(input.timeline.tracks.map((t) => [t.id, t]))
  const upgradeableCount = countUpgradeableImageClips(input.timeline, input.assets)

  const visualClips = input.timeline.clips
    .filter((c) => c.role === 'media' && trackById.get(c.trackId)?.kind === 'video')
    .slice()
    .sort((a, b) => a.start - b.start)
    .slice(0, 60)
    .map((clip) => {
      const asset = assetById.get(clip.assetId)
      const track = trackById.get(clip.trackId)
      const locked = Boolean(track?.locked || clip.locked || clip.aiSlot?.manuallyLockedVersion)
      const entry: Record<string, unknown> = {
        clipId: clip.id,
        track: track?.name ?? 'Vídeo',
        assetName: asset?.name ?? clip.aiSlot?.sceneId ?? clip.assetId,
        assetKind: asset?.kind ?? 'unknown',
        start: round2(clip.start),
        end: round2(clipEnd(clip)),
        duration: round2(clipDuration(clip)),
      }
      if (locked) entry.locked = true
      if (clip.aiSlot?.sceneId) entry.sceneId = clip.aiSlot.sceneId
      if (clip.fadeIn > 0) entry.fadeIn = clip.fadeIn
      if (clip.fadeOut > 0) entry.fadeOut = clip.fadeOut
      if (clip.transitionOut?.id) entry.transitionOut = clip.transitionOut.id
      if (clip.effects.length > 0) entry.effects = clip.effects.map((e) => e.id)
      return entry
    })

  const textClips = input.timeline.clips
    .filter((c) => isTextClip(c))
    .slice(0, 20)
    .map((clip) => ({
      clipId: clip.id,
      start: round2(clip.start),
      end: round2(clipEnd(clip)),
      title: clip.text?.title ?? '',
      subtitle: clip.text?.subtitle ?? '',
    }))

  const activeGlobalEffects = input.timeline.clips
    .filter((c) => isEffectClip(c) && c.effectId)
    .map((c) => c.effectId)

  const presetDef = EDITOR_AI_PRESETS.find((p) => p.id === input.preset)
  const userGoal =
    input.instruction.trim() ||
    presetDef?.defaultInstruction ||
    'Melhore o acabamento editorial desta timeline respeitando o ritmo da música.'

  // JSON compacto evita exceder limites de linha de comando (ENAMETOOLONG no Windows) em timelines longas (50+ clipes).
  const contextJson = JSON.stringify({
    projectName: input.projectName,
    aspect: input.timeline.aspect,
    fps: input.timeline.fps,
    autonomyMode: input.autonomyMode,
    preset: input.preset,
    upgradeableProvisionalImagesCount: upgradeableCount,
    activeGlobalEffects,
    visualClips,
    textClips,
    musicalCutsCount: input.timeline.musicalCuts?.length ?? 0,
  })

  return [
    'Você é o Diretor de Edição Audiovisual do Atlas Studio (editor nativo de videoclipes).',
    'Analise a timeline atual e devolva APENAS um objeto JSON válido (sem markdown, sem comentários fora do JSON) no formato exato solicitado.',
    '',
    'REGRAS INEGOCIÁVEIS:',
    '1. NUNCA remova clipes de mídia nem mexa no áudio master da música.',
    '2. NUNCA modifique clipes com `locked: true`.',
    '3. Se `upgradeableProvisionalImagesCount > 0`, inclua `{ "type": "upgrade_images_to_videos", "reason": "..." }` como primeira operação.',
    '4. Use SOMENTE `clipId`s que existem literalmente no JSON abaixo.',
    '5. Use SOMENTE IDs válidos do catálogo:',
    `   - effectId: ${CURATED_EFFECT_IDS.join(', ')}`,
    `   - transitionId: ${CURATED_TRANSITION_IDS.join(', ')} (ou null para corte seco)`,
    `   - animationId (kind="in"): ${CURATED_ANIMATION_IN_IDS.join(', ')}`,
    `   - animationId (kind="out"): ${CURATED_ANIMATION_OUT_IDS.join(', ')}`,
    '6. Seja cirúrgico e profissional: prefira 2 a 18 operações coerentes de alto impacto em vez de poluir todos os clipes.',
    '7. Responda `summary`, `editorialNotes` e cada `reason` em português do Brasil.',
    '',
    'FORMATO JSON OBRIGATÓRIO:',
    '{',
    '  "summary": "Resumo claro das melhorias propostas",',
    '  "editorialNotes": ["Nota 1", "Nota 2"],',
    '  "operations": [',
    '    { "type": "upgrade_images_to_videos", "reason": "..." },',
    '    { "type": "set_global_effect", "effectId": "cinematic", "reason": "..." },',
    '    { "type": "set_transition", "clipId": "<id>", "transitionId": "fade", "duration": 0.4, "reason": "..." },',
    '    { "type": "set_fades", "clipId": "<id>", "fadeIn": 0.25, "fadeOut": 0.25, "reason": "..." },',
    '    { "type": "set_clip_animation", "clipId": "<id>", "kind": "in", "animationId": "in-fade", "reason": "..." },',
    '    { "type": "set_clip_effect", "clipId": "<id>", "effectId": "vignette-soft", "intensity": 0.6, "reason": "..." },',
    '    { "type": "set_clip_visual", "clipId": "<id>", "fit": "cover", "scale": 1.04, "opacity": 1, "reason": "..." },',
    '    { "type": "update_text_clip", "clipId": "<id>", "title": "...", "subtitle": "...", "reason": "..." },',
    '    { "type": "add_opening_title", "title": "...", "subtitle": "...", "start": 0.4, "duration": 3.5, "reason": "..." }',
    '  ]',
    '}',
    '',
    `OBJETIVO DO USUÁRIO: ${userGoal}`,
    '',
    'ESTADO ATUAL DA TIMELINE:',
    contextJson,
  ].join('\n')
}

function extractFirstJsonObject(raw: string): Record<string, unknown> | null {
  const trimmed = String(raw ?? '').trim()
  if (!trimmed) return null

  // Remove cercas markdown ```json ... ```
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
    typeof o.reason === 'string' && o.reason.trim() ? o.reason.trim().slice(0, 220) : 'Ajuste sugerido pelo Diretor IA.'

  switch (type) {
    case 'upgrade_images_to_videos':
      return { type: 'upgrade_images_to_videos', reason }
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
          ? clamp(o.duration, 0.15, 1.5)
          : undefined
      return { type: 'set_transition', clipId, transitionId, duration, reason }
    }
    case 'set_fades': {
      const clipId = typeof o.clipId === 'string' ? o.clipId.trim() : ''
      if (!clipId) return null
      const fadeIn =
        typeof o.fadeIn === 'number' && Number.isFinite(o.fadeIn) ? clamp(o.fadeIn, 0, 2.5) : undefined
      const fadeOut =
        typeof o.fadeOut === 'number' && Number.isFinite(o.fadeOut) ? clamp(o.fadeOut, 0, 2.5) : undefined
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
      return { type: 'set_clip_animation', clipId, kind, animationId, reason }
    }
    case 'set_clip_effect': {
      const clipId = typeof o.clipId === 'string' ? o.clipId.trim() : ''
      const effectId = typeof o.effectId === 'string' ? o.effectId.trim() : ''
      if (!clipId || !effectId) return null
      const intensity =
        typeof o.intensity === 'number' && Number.isFinite(o.intensity)
          ? clamp(o.intensity, 0.05, 1)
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
      return { type: 'set_global_effect', effectId, remove: o.remove === true, reason }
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
        typeof o.start === 'number' && Number.isFinite(o.start) ? clamp(o.start, 0, 15) : 0.4
      const duration =
        typeof o.duration === 'number' && Number.isFinite(o.duration)
          ? clamp(o.duration, 1.5, 8)
          : 3.5
      return { type: 'add_opening_title', title, subtitle, start, duration, reason }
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
      ? obj.summary.trim().slice(0, 500)
      : 'Plano de edição preparado pelo Diretor IA.'

  const editorialNotes = Array.isArray(obj.editorialNotes)
    ? obj.editorialNotes
        .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
        .map((item) => item.trim().slice(0, 240))
        .slice(0, 8)
    : []

  const rawOps = Array.isArray(obj.operations) ? obj.operations : []
  const operations: EditorAiDirectorOperation[] = []
  for (const item of rawOps.slice(0, 40)) {
    const clean = sanitizeOperation(item)
    if (clean) operations.push(clean)
  }

  if (operations.length === 0 && !obj.summary) return null
  return { summary, editorialNotes, operations }
}

/** Plano determinístico 100% local (quando o usuário escolhe "Edição local (sem IA)"). */
export function buildLocalDeterministicAiPlan(input: {
  projectName: string
  timeline: EditorTimeline
  assets: EditorAsset[]
  preset: EditorAiPresetId
  instruction: string
}): EditorAiDirectorPlan {
  const operations: EditorAiDirectorOperation[] = []
  const notes: string[] = []
  const trackById = new Map(input.timeline.tracks.map((t) => [t.id, t]))
  const upgradeable = countUpgradeableImageClips(input.timeline, input.assets)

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
    return c.aiSlot?.sceneKind === 'broll' || /b-?roll|encena/i.test(tr?.name ?? '')
  })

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
    notes.push('Estética limpa aplicada localmente: imagens trocadas por vídeos e cortes secos preservados.')
  } else if (input.preset === 'cinematic_rhythm' || input.preset === 'auto_polish') {
    const hasCinematic = input.timeline.clips.some((c) => isEffectClip(c) && c.effectId === 'cinematic')
    if (!hasCinematic && videoClips.length > 0) {
      operations.push({
        type: 'set_global_effect',
        effectId: 'cinematic',
        reason: 'Aplicar acabamento cinematográfico equilibrado em toda a timeline.',
      })
    }
    for (const clip of brollClips.slice(0, 12)) {
      if (clip.fadeIn < 0.2 || clip.fadeOut < 0.2) {
        operations.push({
          type: 'set_fades',
          clipId: clip.id,
          fadeIn: 0.3,
          fadeOut: 0.3,
          reason: 'Entrada e saída suaves no B-roll para transição orgânica sobre a performance.',
        })
      }
    }
    notes.push('Ajuste local aplicado com grade cinematográfica e fades suaves em B-roll.')
  } else if (input.preset === 'dynamic_music_video') {
    for (const clip of brollClips.slice(0, 10)) {
      operations.push({
        type: 'set_clip_animation',
        clipId: clip.id,
        kind: 'in',
        animationId: 'in-zoom',
        reason: 'Entrada dinâmica sutil no B-roll para reforçar ritmo do videoclipe.',
      })
    }
    for (const clip of videoClips.slice(0, 8)) {
      if (clipDuration(clip) >= 2.0 && !clip.transitionOut) {
        operations.push({
          type: 'set_transition',
          clipId: clip.id,
          transitionId: 'fade',
          duration: 0.35,
          reason: 'Passagem ágil entre cenas no ritmo musical.',
        })
      }
    }
    notes.push('Ritmo dinâmico local aplicado em B-rolls e passagens selecionadas.')
  } else {
    notes.push(
      upgradeable > 0
        ? 'Execução local concluída com troca automática de imagens provisórias por vídeos.'
        : 'Nenhuma imagem pendente para troca; selecione Claude, Codex ou Antigravity para instruções criativas livres.',
    )
  }

  return {
    summary:
      operations.length > 0
        ? `Edição local preparada com ${operations.length} ação(ões) segura(s) (sem consumo de IA externa).`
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

/**
 * Aplica com segurança e determinismo um plano do Diretor IA à timeline.
 * Garante todas as proteções do Editor (faixas travadas, áudio master intacto, IDs válidos de catálogo).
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
        // Garante definição idempotente (não desliga se já estava ligada)
        const currentSlot =
          op.kind === 'in'
            ? clip.animation.inId
            : op.kind === 'out'
              ? clip.animation.outId
              : clip.animation.comboId
        if (currentSlot !== def.id) {
          next = setClipAnimationSlot(next, clip.id, op.kind, def.id)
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
          const intensity = clamp(op.intensity ?? 0.8, 0.05, 1)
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
        } else if (existing.length === 0) {
          const applied = applyEffectToFullTimeline(next, def.id)
          if (applied.clipId) {
            next = applied.timeline
            appliedOperationsCount += 1
            appliedOperations.push(op)
          } else {
            ignoredOperationsCount += 1
          }
        }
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

      case 'update_text_clip': {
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
        const inserted = insertTextClip(next, 'title-cinematic', {
          start: op.start ?? 0.4,
          exactStart: true,
        })
        if (!inserted.clipId) {
          ignoredOperationsCount += 1
          break
        }
        const added = findClip(inserted.timeline, inserted.clipId)
        if (added && added.text) {
          const targetDur = clamp(op.duration ?? 3.5, 1.5, 8)
          const withText = updateTextContent(inserted.timeline, inserted.clipId, {
            title: op.title,
            ...(op.subtitle !== undefined ? { subtitle: op.subtitle } : {}),
          })
          next = {
            ...withText,
            clips: withText.clips.map((c) =>
              c.id === inserted.clipId ? { ...c, inPoint: 0, outPoint: targetDur } : c,
            ),
          }
          appliedOperationsCount += 1
          appliedOperations.push(op)
        }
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
