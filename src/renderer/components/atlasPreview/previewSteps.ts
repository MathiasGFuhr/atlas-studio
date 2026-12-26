import { automationRunning, displayImage, type PreviewProject, type PreviewScene } from '../../../shared/atlasPreview/contracts'
import type { inspectPreviewMontage, planShortGapRepairs, PreviewGap } from '../../../shared/atlasPreview/timeline'
import type { PreviewVideoProduction } from '../../../shared/atlasPreview/videoProduction'

export type PreviewStep = 'idea' | 'visual' | 'scenes' | 'videos'
export const PREVIEW_STEPS: readonly { id: PreviewStep; label: string }[] = [
  { id: 'idea', label: 'Ideia' },
  { id: 'visual', label: 'Visual' },
  { id: 'scenes', label: 'Cenas' },
  { id: 'videos', label: 'Vídeos' },
]

/** Limite do Flow para uma cena: um trecho vazio maior que isso é preenchido por partes. */
const MAX_FILL_SECONDS = 8
const FILL_PART_SECONDS = 5

/** Cenas escritas ou alteradas à mão: a produção automática não pode passar por cima delas. */
export function hasManualDirection(p: PreviewProject): boolean {
  return p.scenes.some((s) => s.locked || s.inputRevision !== 1 || s.images.length > 0 || s.generation || s.imagePrompt || s.videoPrompt || s.referenceIds.length > 0 || s.motion.length > 0 || !/^Corte \d+$/.test(s.title))
}

const isApproved = (p: PreviewProject): boolean => p.approvedRevision === p.revision

/** Etapa em que a montagem está, usada ao abrir. */
export function suggestedStep(p: PreviewProject): PreviewStep {
  if (isApproved(p)) return 'videos'
  if (!p.automation) return p.mode === 'manual' || hasManualDirection(p) ? 'scenes' : 'idea'
  return p.automation.status === 'review' || p.automation.phase === 'frames' ? 'scenes' : 'visual'
}

export function finishedSteps(p: PreviewProject, video: PreviewVideoProduction | null): ReadonlySet<PreviewStep> {
  const done = new Set<PreviewStep>()
  const a = p.automation
  if (a) done.add('idea')
  if (a && a.references.length > 0 && a.references.every((r) => r.status === 'ready')) done.add('visual')
  if (isApproved(p)) {
    done.add('scenes')
    if (video?.revision === p.revision && video.status === 'complete') done.add('videos')
  }
  return done
}

export type SceneFix =
  | { kind: 'images'; sceneIds: string[]; text: string }
  | { kind: 'close-gaps'; text: string }
  | { kind: 'fill-gap'; gap: PreviewGap; text: string }
  | { kind: 'review'; scene: PreviewScene; text: string }

const clock = (t: number): string => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`

export interface UncertainImage { label: string; detail?: string; scene?: PreviewScene }

/** Imagens enviadas que o Flow não confirmou: as outras cenas seguem, e a produção só termina depois de resolvê-las. */
export function uncertainImages(p: PreviewProject): UncertainImage[] {
  return [
    ...(p.automation?.references.filter((j) => j.status === 'uncertain').map((j) => ({ label: j.title, detail: j.error })) ?? []),
    ...p.scenes.filter((s) => s.generation?.status === 'uncertain').map((s) => ({ label: `${s.title} (${clock(s.start)})`, detail: s.generation?.error, scene: s })),
  ]
}

export function uncertainTitle(count: number): string {
  return count === 1 ? '1 imagem sem confirmação do Flow' : `${count} imagens sem confirmação do Flow`
}

/** Até três nomes, para a pessoa saber qual imagem travou. */
export function uncertainNames(items: readonly UncertainImage[]): string {
  return items.slice(0, 3).map((i) => i.label).join(', ') + (items.length > 3 ? ` e mais ${items.length - 3}` : '')
}

/** A criação parou por falta de confirmação e já pode seguir. Se ainda está criando, ela pega a cena liberada sozinha. Uma pausa pedida pela pessoa continua valendo. */
export function resumesAfterReconcile(p: PreviewProject): boolean {
  const status = p.automation?.status
  return !!status && !(automationRunning(p.automation) && !p.automation?.interrupted) && status !== 'review' && status !== 'paused' && uncertainImages(p).length === 0
}

/** Cenas com texto pronto e sem imagem atual. */
export function scenesToGenerate(p: PreviewProject): PreviewScene[] {
  return p.scenes.filter((s) => !s.locked && !['queued', 'running', 'uncertain'].includes(s.generation?.status ?? '') && s.imagePrompt.trim() !== '' && !s.images.some((i) => i.inputRevision === s.inputRevision))
}

/** O próximo problema da montagem, na ordem em que vale a pena resolver. */
export function nextSceneFix(p: PreviewProject, check: ReturnType<typeof inspectPreviewMontage>, repairs: ReturnType<typeof planShortGapRepairs>): SceneFix | null {
  const waiting = scenesToGenerate(p)
  if (waiting.length) return { kind: 'images', sceneIds: waiting.map((s) => s.id), text: waiting.length === 1 ? 'Próximo: criar 1 imagem que falta.' : `Próximo: criar ${waiting.length} imagens que faltam.` }
  if (repairs.length) return { kind: 'close-gaps', text: repairs.length === 1 ? 'Próximo: fechar 1 espaço curto entre cenas.' : `Próximo: fechar ${repairs.length} espaços curtos entre cenas.` }
  const gap = check.gaps[0]
  if (gap) return { kind: 'fill-gap', gap, text: `Próximo: criar uma cena no trecho vazio de ${clock(gap.start)} a ${clock(gap.end)}.` }
  const scene = check.missing[0]
  if (!scene) return null
  return { kind: 'review', scene, text: displayImage(scene) || scene.images.length ? `Próximo: atualizar a imagem de "${scene.title}".` : `Próximo: descrever a imagem de "${scene.title}".` }
}

export function gapFill(gap: PreviewGap): { start: number; end: number } {
  return { start: gap.start, end: gap.end - gap.start <= MAX_FILL_SECONDS ? gap.end : gap.start + FILL_PART_SECONDS }
}
