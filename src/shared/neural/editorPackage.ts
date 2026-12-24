import { applyTimelinePatchOperations } from '../aiStudio/timelinePatchOps'
import { buildParametricColorGradeCssFilter } from '../creativeEngine/hyperframesAndExport'
import type { EditorClip, EditorTimeline } from '../editor/types'
import { formatPackageTime } from './editorActionPresentation'
import { actionCanApplyToTimeline, parseNeuralEditorOperations, type NeuralEditorAction } from './editorActions'

/** Aparência de um trecho, pronta para a tela mostrar sem conhecer a timeline. */
export interface NeuralEditorPackagePiece {
  startSec: number
  endSec: number
  scale: number
  opacity: number
  fit: 'cover' | 'contain'
  /** Filtro CSS da cor, o mesmo do player do Editor. Vazio quando não há ajuste. */
  filter: string
}
export interface NeuralEditorPackageClip {
  clipId: string
  label: string
  section: string | null
  startSec: number
  endSec: number
  changes: Array<{ label: string; before: string; after: string }>
  before: NeuralEditorPackagePiece
  after: NeuralEditorPackagePiece[]
  /** Quadro do vídeo na tira de miniaturas, se ela já existir em disco. */
  frame?: { url: string; index: number; count: number; aspect: number }
}
export interface NeuralEditorPackagePreview {
  clips: NeuralEditorPackageClip[]
  cuts: number
}

/** Aplica em memória com o mesmo código que grava a timeline, conferindo cada passo sobre o resultado do anterior.
 * `rootOf` liga os trechos criados por um corte ao clipe de origem. */
export function simulateNeuralEditorOperations(
  requested: readonly NeuralEditorAction[], timeline: EditorTimeline,
): { timeline: EditorTimeline; rootOf: Map<string, string> } | null {
  const operations = parseNeuralEditorOperations(requested)
  if (!operations || !Array.isArray(timeline?.clips) || !Array.isArray(timeline.tracks)) return null
  const rootOf = new Map(timeline.clips.map(clip => [clip.id, clip.id]))
  let current: EditorTimeline = { ...timeline, watermarks: timeline.watermarks ?? [] }
  for (const operation of operations) {
    if (!actionCanApplyToTimeline(operation, current)) return null
    try {
      current = applyTimelinePatchOperations({ timeline: current, assetsById: new Map(), operations: [operation] }).timeline
    } catch { return null }
    for (const clip of current.clips) if (!rootOf.has(clip.id)) rootOf.set(clip.id, rootOf.get(operation.clipId)!)
  }
  return { timeline: current, rootOf }
}

const number = (value: number) => String(Math.round(value * 1000) / 1000).replace('.', ',')
const percent = (value: number) => number(Math.round(value * 1000) / 10) + '%'
const distinct = (values: string[]) => [...new Set(values)].join(' e ')

function piece(clip: EditorClip): NeuralEditorPackagePiece {
  return {
    startSec: clip.start, endSec: clip.start + clip.outPoint - clip.inPoint,
    scale: clip.scale, opacity: clip.opacity, fit: clip.fit === 'contain' ? 'contain' : 'cover',
    filter: buildParametricColorGradeCssFilter(clip.colorGrade),
  }
}

/** Compara a timeline antes e depois; o texto vem do resultado real, nunca do que a IA disse. */
export function buildNeuralEditorPackagePreview(
  operations: readonly NeuralEditorAction[], timeline: EditorTimeline,
  sections: ReadonlyArray<{ start: number; end: number; label: string }> = [],
): NeuralEditorPackagePreview | null {
  const result = simulateNeuralEditorOperations(operations, timeline)
  if (!result) return null
  const touched = new Set(operations.map(operation => operation.clipId))
  const clips = timeline.clips.flatMap((clip, index): NeuralEditorPackageClip[] => {
    if (!touched.has(clip.id)) return []
    const pieces = result.timeline.clips.filter(item => result.rootOf.get(item.id) === clip.id).sort((a, b) => a.start - b.start)
    const first = pieces[0], last = pieces[pieces.length - 1]
    if (!first || !last) return []
    const changes: NeuralEditorPackageClip['changes'] = []
    const compare = (label: string, read: (item: EditorClip) => string) => {
      const before = read(clip), after = distinct(pieces.map(read))
      if (before !== after) changes.push({ label, before, after })
    }
    if (pieces.length > 1) changes.push({
      label: 'Cortes', before: 'um plano só',
      after: `${pieces.length} trechos, cortes em ${pieces.slice(1).map(item => formatPackageTime(item.start)).join(', ')}`,
    })
    compare('Zoom', item => number(item.scale) + '×')
    compare('Opacidade', item => percent(item.opacity))
    compare('Encaixe', item => item.fit === 'contain' ? 'conter' : 'preencher')
    compare('Contraste', item => percent(item.colorGrade?.contrast ?? 1))
    compare('Saturação', item => percent(item.colorGrade?.saturation ?? 1))
    if (clip.fadeIn !== first.fadeIn || clip.fadeOut !== last.fadeOut) changes.push({
      label: 'Fades', before: `entrada ${number(clip.fadeIn)} s, saída ${number(clip.fadeOut)} s`,
      after: `entrada ${number(first.fadeIn)} s, saída ${number(last.fadeOut)} s`,
    })
    const before = piece(clip), after = pieces.map(piece)
    const range = (from: number, to: number) => `${formatPackageTime(from)} a ${formatPackageTime(to)}`
    const wasAt = range(before.startSec, before.endSec), isAt = range(after[0]!.startSec, after[after.length - 1]!.endSec)
    if (wasAt !== isAt) changes.push({ label: 'Posição', before: wasAt, after: isAt })
    if (clip.inPoint !== first.inPoint || clip.outPoint !== last.outPoint) changes.push({
      label: 'Trecho do vídeo', before: `${number(clip.inPoint)} a ${number(clip.outPoint)} s`, after: `${number(first.inPoint)} a ${number(last.outPoint)} s`,
    })
    compare('Trava', item => item.locked ? 'travado' : 'livre')
    const middle = (before.startSec + before.endSec) / 2
    return [{
      clipId: clip.id, label: `Clipe ${index + 1}`,
      section: sections.find(item => middle >= item.start && middle < item.end)?.label ?? null,
      startSec: before.startSec, endSec: before.endSec, changes, before, after,
    }]
  }).sort((a, b) => a.startSec - b.startSec)
  return { clips, cuts: result.timeline.clips.length - timeline.clips.length }
}

/** Cortes na batida com zoom alternado, do último para o primeiro: o corte mantém o ID no trecho da esquerda,
 * então cada trecho recebe o zoom antes de ser separado. O primeiro trecho fica com o zoom original. */
export function expandBeatCuts(clipId: string, cuts: readonly number[], base: { scale: number; opacity: number; fit: 'cover' | 'contain' }, zoom: number): NeuralEditorAction[] {
  const operations: NeuralEditorAction[] = []
  const tight = Math.min(4, Math.round(base.scale * zoom * 1000) / 1000)
  let scale = base.scale
  const setScale = (next: number) => {
    if (next === scale) return
    scale = next
    operations.push({ op: 'set_clip_visual', clipId, scale, opacity: base.opacity, fit: base.fit })
  }
  for (let index = cuts.length; index > 0; index -= 1) {
    setScale(index % 2 ? tight : base.scale)
    operations.push({ op: 'split_clip', clipId, atTimeSec: cuts[index - 1]! })
  }
  setScale(base.scale)
  return operations
}
