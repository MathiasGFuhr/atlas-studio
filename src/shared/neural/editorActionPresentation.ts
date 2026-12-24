import type { NeuralEditorAction } from './editorActions'
export interface NeuralEditorClipBefore {
  startSec?: number
  endSec?: number
  inPoint?: number
  outPoint?: number
  fadeIn?: number
  fadeOut?: number
  scale?: number
  opacity?: number
  fit?: 'cover' | 'contain'
  locked?: boolean
  contrast?: number
  saturation?: number
}
/** Exact human-readable projection, never authorization or model-provided labels. */
export function describeEditorActionChange(action: NeuralEditorAction, clip: NeuralEditorClipBefore): { title: string; before: string; after: string } {
  const n = (v: number | undefined) => typeof v === 'number' && Number.isFinite(v) ? String(v) : 'não informado'
  const fades = (a?: number, b?: number) => 'entrada '+n(a)+' s, saída '+n(b)+' s'
  const visual = (scale?: number, opacity?: number, fit?: 'cover' | 'contain') => 'escala '+n(scale)+'×, opacidade '+n(opacity)+', encaixe '+(fit === 'cover' ? 'preencher' : fit === 'contain' ? 'conter' : 'não informado')
  switch (action.op) {
    case 'set_clip_lock': return { title: 'Bloquear este clipe contra alterações automáticas', before: clip.locked ? 'bloqueado' : 'desbloqueado', after: 'bloqueado' }
    case 'set_fades': return { title: 'Ajustar entrada e saída do clipe', before: fades(clip.fadeIn, clip.fadeOut), after: fades(action.fadeIn, action.fadeOut) }
    case 'set_clip_visual': return { title: 'Alterar escala, opacidade e encaixe', before: visual(clip.scale, clip.opacity, clip.fit), after: visual(action.scale, action.opacity, action.fit) }
    case 'move_clip': return { title: 'Mover o clipe na mesma faixa', before: 'início em '+n(clip.startSec)+' s', after: 'início em '+n(action.start)+' s, mesma faixa' }
    case 'trim_clip': return { title: 'Alterar pontos de entrada e saída da mídia', before: n(clip.inPoint)+'–'+n(clip.outPoint)+' s', after: n(action.inPoint)+'–'+n(action.outPoint)+' s, posição na timeline preservada' }
    case 'split_clip': return { title: 'Cortar o clipe em dois trechos', before: 'um trecho', after: 'dois trechos, corte em '+n(action.atTimeSec)+' s' }
    case 'set_color_grade': return { title: 'Ajustar contraste e saturação', before: 'contraste '+n(clip.contrast ?? 1)+', saturação '+n(clip.saturation ?? 1), after: 'contraste '+n(action.colorGrade.contrast)+', saturação '+n(action.colorGrade.saturation) }
  }
}
/** Tempo da timeline em minutos, segundos e décimos: 1:04,5. */
export function formatPackageTime(sec: number): string {
  const tenths = Math.round(sec * 10)
  return `${Math.floor(tenths / 600)}:${String(Math.floor(tenths / 10) % 60).padStart(2, '0')},${tenths % 10}`
}
