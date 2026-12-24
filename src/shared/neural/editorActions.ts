/** A deliberately small subset of the existing timeline_apply_patch contract.
 * No unlock, delete, track change, provider action, script, or arbitrary patch.
 * One plan carries 1 to MAX_NEURAL_EDITOR_OPERATIONS of them, applied atomically.
 * Property order in the parser mirrors the canonical Zod patch schema for hashes. */
export type NeuralEditorAction =
  | { op: 'set_clip_lock'; clipId: string; locked: true }
  | { op: 'set_fades'; clipId: string; fadeIn: number; fadeOut: number }
  | { op: 'set_clip_visual'; clipId: string; scale: number; opacity: number; fit: 'cover' | 'contain' }
  | { op: 'move_clip'; clipId: string; start: number }
  | { op: 'trim_clip'; clipId: string; inPoint: number; outPoint: number }
  | { op: 'split_clip'; clipId: string; atTimeSec: number }
  | { op: 'set_color_grade'; clipId: string; colorGrade: { contrast: number; saturation: number } }

export const MAX_NEURAL_EDITOR_OPERATIONS = 48
/** Menor trecho que um corte do Neural pode deixar de cada lado. */
export const MIN_NEURAL_CUT_SEC = 0.25

type Rec = Record<string, unknown>
function object(value: unknown): Rec | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Rec : null
}
function exact(value: Rec, keys: string[]): boolean {
  return Object.keys(value).length === keys.length && keys.every(k => Object.prototype.hasOwnProperty.call(value, k))
}
function id(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 160 && value === value.trim() &&
    !/[\x00-\x1f\x7f]/.test(value)
}
function numeric(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max
}
function decimal(value: unknown, min: number, max: number): value is number {
  return numeric(value, min, max) && Math.round(value * 1000) / 1000 === value && !Object.is(value, -0)
}
const MAX_SECONDS = 86_400

/** Reject aliases, partial updates, unknown parameters and coercion. Normalize
 * accepted keys only after exact validation, retaining old lock hash order. */
export function parseNeuralEditorAction(value: unknown): NeuralEditorAction | null {
  const v = object(value)
  if (!v || !id(v.clipId)) return null
  const clipId = v.clipId
  switch (v.op) {
    case 'set_clip_lock':
      return exact(v, ['op', 'clipId', 'locked']) && v.locked === true ? { op: 'set_clip_lock', clipId, locked: true } : null
    case 'set_fades':
      return exact(v, ['op', 'clipId', 'fadeIn', 'fadeOut']) && decimal(v.fadeIn, 0, 4) && decimal(v.fadeOut, 0, 4)
        ? { op: 'set_fades', clipId, fadeIn: v.fadeIn, fadeOut: v.fadeOut } : null
    case 'set_clip_visual':
      return exact(v, ['op', 'clipId', 'scale', 'opacity', 'fit']) && decimal(v.scale, 0.1, 4) && decimal(v.opacity, 0, 1)
        && (v.fit === 'cover' || v.fit === 'contain')
        ? { op: 'set_clip_visual', clipId, scale: v.scale, opacity: v.opacity, fit: v.fit } : null
    case 'move_clip':
      return exact(v, ['op', 'clipId', 'start']) && decimal(v.start, 0, MAX_SECONDS)
        ? { op: 'move_clip', clipId, start: v.start } : null
    case 'trim_clip':
      return exact(v, ['op', 'clipId', 'inPoint', 'outPoint']) && decimal(v.inPoint, 0, MAX_SECONDS) &&
        decimal(v.outPoint, 0, MAX_SECONDS) && v.outPoint > v.inPoint + 0.05 &&
        Math.round(v.outPoint * 1000) - Math.round(v.inPoint * 1000) > 50
        ? { op: 'trim_clip', clipId, inPoint: v.inPoint, outPoint: v.outPoint } : null
    case 'split_clip':
      return exact(v, ['op', 'clipId', 'atTimeSec']) && decimal(v.atTimeSec, 0, MAX_SECONDS)
        ? { op: 'split_clip', clipId, atTimeSec: v.atTimeSec } : null
    case 'set_color_grade': {
      const grade = object(v.colorGrade)
      return exact(v, ['op', 'clipId', 'colorGrade']) && grade && exact(grade, ['contrast', 'saturation']) &&
        decimal(grade.contrast, 0.5, 1.8) && decimal(grade.saturation, 0, 2.2)
        ? { op: 'set_color_grade', clipId, colorGrade: { contrast: grade.contrast, saturation: grade.saturation } } : null
    }
    default: return null
  }
}

/** Todas as operações de um plano, ou nada: uma inválida invalida o pacote. */
export function parseNeuralEditorOperations(value: unknown): [NeuralEditorAction, ...NeuralEditorAction[]] | null {
  if (!Array.isArray(value) || value.length > MAX_NEURAL_EDITOR_OPERATIONS) return null
  const actions = value.map(parseNeuralEditorAction)
  return actions.length && actions.every(a => a !== null) ? actions as [NeuralEditorAction, ...NeuralEditorAction[]] : null
}

/** Do not include caller or model text. The original lock reason remains
 * byte-for-byte compatible with v1 journals and canonical receipts. */
export function neuralEditorActionReason(action: NeuralEditorAction): string {
  switch (action.op) {
    case 'set_clip_lock': return 'Atlas Neural: bloquear clipe'
    case 'set_fades': return 'Atlas Neural: ajustar fades'
    case 'set_clip_visual': return 'Atlas Neural: ajustar visual'
    case 'move_clip': return 'Atlas Neural: mover clipe'
    case 'trim_clip': return 'Atlas Neural: aparar clipe'
    case 'split_clip': return 'Atlas Neural: cortar clipe'
    case 'set_color_grade': return 'Atlas Neural: ajustar cor'
  }
}
/** Uma operação mantém o motivo de sempre, para os planos antigos continuarem válidos. */
export function neuralEditorOperationsReason(actions: readonly [NeuralEditorAction, ...NeuralEditorAction[]]): string {
  return actions.length === 1 ? neuralEditorActionReason(actions[0]) : `Atlas Neural: pacote de ${actions.length} ajustes`
}
export function describeNeuralEditorAction(action: NeuralEditorAction): string {
  switch (action.op) {
    case 'set_clip_lock': return 'Bloquear clipe (desbloqueio apenas manual)'
    case 'set_fades': return `Fade de entrada: ${action.fadeIn} s; saída: ${action.fadeOut} s`
    case 'set_clip_visual': return `Escala: ${action.scale}x; opacidade: ${Math.round(action.opacity * 1000) / 10}%; encaixe: ${action.fit === 'cover' ? 'preencher' : 'conter'}`
    case 'move_clip': return `Mover para ${action.start} s na mesma faixa`
    case 'trim_clip': return `Aparar fonte de ${action.inPoint} s a ${action.outPoint} s (posição mantida)`
    case 'split_clip': return `Cortar em ${action.atTimeSec} s`
    case 'set_color_grade': return `Contraste: ${action.colorGrade.contrast}; saturação: ${action.colorGrade.saturation}`
  }
}

function clipRange(c: Rec): { start: number; end: number; duration: number } | null {
  if (!numeric(c.start, 0, MAX_SECONDS) || !numeric(c.inPoint, 0, MAX_SECONDS) ||
      !numeric(c.outPoint, 0, MAX_SECONDS) || c.outPoint <= c.inPoint + 0.05) return null
  // Canonical source in/out defines the clip duration. Never estimate from
  // unvalidated metadata or silently round the existing timeline.
  const duration = c.outPoint - c.inPoint
  if (c.start + duration > MAX_SECONDS) return null
  return { start: c.start, end: c.start + duration, duration }
}
function fadeFits(c: Rec, duration: number): boolean {
  return numeric(c.fadeIn, 0, 4) && numeric(c.fadeOut, 0, 4) && c.fadeIn + c.fadeOut <= duration + 1e-8
}

/** Conservative read-only admission check. Run against a fresh, authoritative
 * timeline at proposal, execution and inside the broker serialized writer.
 * Canonical executor still enforces its independent guards. */
export function actionCanApplyToTimeline(value: NeuralEditorAction, rawTimeline: unknown): boolean {
  const action = parseNeuralEditorAction(value)
  const timeline = object(rawTimeline)
  if (!action || action.clipId.includes('::') || !timeline || !Array.isArray(timeline.clips) || !Array.isArray(timeline.tracks)) return false
  const clips = timeline.clips.map(object)
  const tracks = timeline.tracks.map(object)
  if (clips.some(c => !c) || tracks.some(t => !t)) return false
  const target = clips.filter(c => c?.id === action.clipId)
  if (target.length !== 1 || !target[0]) return false
  const clip = target[0]
  if (!id(clip.trackId) || clip.locked === true || (clip.locked != null && clip.locked !== false)) return false
  const matchingTracks = tracks.filter(t => t?.id === clip.trackId)
  if (matchingTracks.length !== 1 || !matchingTracks[0]) return false
  const track = matchingTracks[0]
  if (track.kind !== 'video' || track.locked === true || (track.locked != null && track.locked !== false)) return false
  // Only ordinary visual media, no text/effects or audio master. A legacy
  // absent role is treated as media by the editor; non-media roles are denied.
  if (clip.role != null && clip.role !== 'media') return false
  if (action.op === 'set_clip_lock') return true
  const range = clipRange(clip)
  if (!range) return false
  if (action.op === 'set_fades') {
    return action.fadeIn + action.fadeOut <= range.duration + 1e-8 &&
      (clip.fadeIn !== action.fadeIn || clip.fadeOut !== action.fadeOut)
  }
  if (action.op === 'set_clip_visual') {
    return clip.scale !== action.scale || clip.opacity !== action.opacity || clip.fit !== action.fit
  }
  if (action.op === 'set_color_grade') {
    const grade = object(clip.colorGrade)
    return (grade?.contrast ?? 1) !== action.colorGrade.contrast || (grade?.saturation ?? 1) !== action.colorGrade.saturation
  }
  if (action.op === 'split_clip') {
    // Dividir não muda o que toca em cada instante, então o LipSync fica no lugar. Um espaço
    // ainda sem vídeo não pode ser dividido: ele precisa receber a mídia inteira da cena.
    const slot = object(clip.aiSlot)
    const animation = object(clip.animation)
    if (slot?.mediaOrigin === 'placeholder' || slot?.mediaOrigin === 'frame_provisional' ||
        (typeof clip.assetId === 'string' && clip.assetId.startsWith('placeholder:'))) return false
    if (animation && (animation.inId != null || animation.outId != null || animation.comboId != null)) return false
    const left = action.atTimeSec - range.start
    const right = range.end - action.atTimeSec
    return left >= MIN_NEURAL_CUT_SEC && right >= MIN_NEURAL_CUT_SEC &&
      numeric(clip.fadeIn, 0, 4) && numeric(clip.fadeOut, 0, 4) && clip.fadeIn <= left && clip.fadeOut <= right
  }
  // Structural edits cannot alter AI-managed scenes (including vocal/lipsync
  // anchors), active transitions, or unsupported/malformed fade metadata.
  if (clip.aiSlot != null || clip.transitionOut != null) return false
  let start = range.start
  let duration = range.duration
  if (action.op === 'move_clip') {
    if (action.start === start) return false
    start = action.start
  } else {
    if (!numeric(clip.sourceDuration, 0.051, MAX_SECONDS) || action.outPoint > clip.sourceDuration ||
        (clip.inPoint === action.inPoint && clip.outPoint === action.outPoint)) return false
    duration = action.outPoint - action.inPoint
    if (!fadeFits(clip, duration)) return false
  }
  const end = start + duration
  if (end > MAX_SECONDS) return false
  // Require exact no-overlap in the destination track (no new ripple/track).
  for (const other of clips) {
    if (!other || other === clip || other.trackId !== clip.trackId) continue
    if (other.transitionOut != null) return false
    const otherRange = clipRange(other)
    if (!otherRange || (start < otherRange.end - 1e-8 && end > otherRange.start + 1e-8)) return false
  }
  return true
}
