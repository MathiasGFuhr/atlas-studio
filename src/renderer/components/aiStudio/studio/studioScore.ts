import type { AiStudioIpcWorkspaceSnapshot } from '@shared/aiStudio/ipcTypes'
import type { StudioSceneViewModel } from './studioDomain'

/**
 * Partitura — leitura da produção no tempo da música.
 * Somente apresentação: organiza trechos, versos e cenas já existentes no snapshot, sem criar estado novo.
 */

export type ScoreSectionKind =
  | 'intro'
  | 'fala'
  | 'verso'
  | 'pre'
  | 'refrao'
  | 'ponte'
  | 'solo'
  | 'final'

export interface ScoreSection {
  id: string
  label: string
  kind: ScoreSectionKind
  startSec: number
  endSec: number
}

/**
 * O filme ganha corpo em três estágios: planejada (só contorno) → frame (imagem sem cor) → pronta (em cor).
 * `atencao` sinaliza reprovação ou erro e vence os demais.
 */
export type ScoreSceneState = 'planejada' | 'frame' | 'pronta' | 'gerando' | 'atencao'

export type ScoreLane = 'voz' | 'banda' | 'broll'

export interface ScoreScene {
  vm: StudioSceneViewModel
  id: string
  /** Código de produção visível (V01, I02, B07...). */
  code: string
  lane: ScoreLane
  state: ScoreSceneState
  startSec: number
  endSec: number
  imagePath: string | null
  section: ScoreSection | null
}

export interface StudioScore {
  durationSec: number
  sections: ScoreSection[]
  scenes: ScoreScene[]
  lines: Array<{ start: number; end: number; text: string }>
  ticks: number[]
  counts: Record<ScoreSceneState, number>
  /** Segundos da música já cobertos por cena em vídeo aprovado. */
  readySec: number
}

export const SCORE_SECTION_COLOR: Record<ScoreSectionKind, string> = {
  intro: 'var(--color-trecho-intro)',
  fala: 'var(--color-trecho-fala)',
  verso: 'var(--color-trecho-verso)',
  pre: 'var(--color-trecho-pre)',
  refrao: 'var(--color-trecho-refrao)',
  ponte: 'var(--color-trecho-ponte)',
  solo: 'var(--color-trecho-solo)',
  final: 'var(--color-trecho-final)',
}

export const SCORE_LANE_LABEL: Record<ScoreLane, string> = {
  voz: 'Voz',
  banda: 'Banda',
  broll: 'B-roll',
}

const SECTION_TYPE_KIND: Record<string, ScoreSectionKind> = {
  intro: 'intro',
  spoken_word: 'fala',
  verse: 'verso',
  pre_chorus: 'pre',
  chorus: 'refrao',
  final_chorus: 'refrao',
  instrumental_break: 'solo',
  solo: 'solo',
  bridge: 'ponte',
  outro: 'final',
  pause: 'intro',
  transition: 'intro',
}

function normalize(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim()
}

/** Reconhece o tipo de trecho pelo nome livre vindo da análise (VERSO 1, Refrão final, pre-chorus...). */
export function resolveSectionKind(label: string, sectionType?: string | null): ScoreSectionKind {
  const byType = sectionType ? SECTION_TYPE_KIND[sectionType] : undefined
  if (byType) return byType
  const n = normalize(label)
  if (/pre[\s_-]*(refrao|chorus)/.test(n)) return 'pre'
  if (/refrao|chorus|coro/.test(n)) return 'refrao'
  if (/verso|verse|estrofe/.test(n)) return 'verso'
  if (/ponte|bridge/.test(n)) return 'ponte'
  if (/fala|spoken|narra/.test(n)) return 'fala'
  if (/solo|interludio|instrumental|break/.test(n)) return 'solo'
  if (/outro|final|fim|encerr|coda/.test(n)) return 'final'
  return 'intro'
}

/** "REFRÃO 1" → "Refrão 1"; nomes já em caixa mista passam intactos. */
export function formatSectionLabel(raw: string): string {
  const text = raw.trim().replace(/_/g, ' ')
  if (!text) return 'Trecho'
  if (text !== text.toUpperCase() && text !== text.toLowerCase()) return text
  const lower = text.toLocaleLowerCase('pt-BR')
  return lower.charAt(0).toLocaleUpperCase('pt-BR') + lower.slice(1)
}

function buildSections(snapshot: AiStudioIpcWorkspaceSnapshot, durationSec: number): ScoreSection[] {
  const interpreted = snapshot.track?.musicalInterpretation?.interpretation?.sections ?? []
  const raw =
    interpreted.length > 0
      ? interpreted.map((s) => ({
          label: s.name,
          type: s.sectionType as string | null,
          start: s.startSec,
          end: s.endSec,
        }))
      : (snapshot.track?.cuts ?? [])
          .filter((c) => Boolean(c.section?.trim()))
          .map((c) => ({ label: c.section!, type: null, start: c.start, end: c.end }))

  const merged: ScoreSection[] = []
  for (const item of [...raw].sort((a, b) => a.start - b.start)) {
    const startSec = Math.max(0, item.start)
    const endSec = Math.min(durationSec, item.end)
    if (!(endSec > startSec)) continue
    const label = formatSectionLabel(item.label)
    const previous = merged[merged.length - 1]
    if (previous && previous.label === label) {
      previous.endSec = Math.max(previous.endSec, endSec)
      continue
    }
    merged.push({
      id: `trecho-${merged.length + 1}`,
      label,
      kind: resolveSectionKind(label, item.type),
      startSec,
      endSec,
    })
  }
  return merged
}

export function resolveSceneState(
  vm: Pick<StudioSceneViewModel, 'frameStatus' | 'videoStatus' | 'latestFrame'>,
): ScoreSceneState {
  if (vm.videoStatus === 'running' || vm.frameStatus === 'running') return 'gerando'
  if (vm.videoStatus === 'approved') return 'pronta'
  if (
    vm.videoStatus === 'rejected' ||
    vm.videoStatus === 'error' ||
    vm.frameStatus === 'rejected' ||
    vm.frameStatus === 'error'
  ) {
    return 'atencao'
  }
  return vm.latestFrame ? 'frame' : 'planejada'
}

export function laneForCategory(category: StudioSceneViewModel['category']): ScoreLane {
  if (category === 'VOCAL_PERFORMANCE') return 'voz'
  if (category === 'INSTRUMENTAL_PERFORMANCE') return 'banda'
  return 'broll'
}

/** Intervalo redondo mais próximo de ~12 divisões, para a régua nunca amontoar números. */
export function buildScoreTicks(durationSec: number): number[] {
  if (!(durationSec > 0)) return []
  const steps = [1, 2, 5, 10, 15, 30, 60, 120, 300]
  const step = steps.find((s) => durationSec / s <= 12) ?? 600
  const ticks: number[] = []
  // Os 8% finais ficam para a duração total, escrita na ponta da régua.
  for (let t = 0; t <= durationSec * 0.92; t += step) ticks.push(t)
  return ticks
}

export function buildStudioScore(
  snapshot: AiStudioIpcWorkspaceSnapshot,
  sceneVms: StudioSceneViewModel[],
): StudioScore {
  const lastSceneEnd = sceneVms.reduce((max, vm) => Math.max(max, vm.scene.editEndSec), 0)
  const durationSec = Math.max(snapshot.track?.duration ?? 0, lastSceneEnd)
  const sections = buildSections(snapshot, durationSec)
  const counts: StudioScore['counts'] = { planejada: 0, frame: 0, pronta: 0, gerando: 0, atencao: 0 }
  let readySec = 0

  const scenes = sceneVms
    .filter((vm) => vm.scene.editEndSec > vm.scene.editStartSec)
    .map((vm): ScoreScene => {
      const { editStartSec: startSec, editEndSec: endSec } = vm.scene
      const state = resolveSceneState(vm)
      counts[state] += 1
      if (state === 'pronta') readySec += endSec - startSec
      const middle = (startSec + endSec) / 2
      return {
        vm,
        id: vm.scene.id,
        code: vm.sceneId,
        lane: laneForCategory(vm.category),
        state,
        startSec,
        endSec,
        imagePath: vm.latestFrame?.localPath ?? null,
        section: sections.find((s) => middle >= s.startSec && middle < s.endSec) ?? null,
      }
    })
    .sort((a, b) => a.startSec - b.startSec)

  return {
    durationSec,
    sections,
    scenes,
    lines: (snapshot.track?.captions ?? []).filter((c) => c.end > c.start && c.text.trim()),
    ticks: buildScoreTicks(durationSec),
    counts,
    readySec: Math.min(readySec, durationSec),
  }
}

/** Cena que a produção deve mostrar primeiro: a que pede alguém, a que está rodando, ou a próxima por fazer. */
export function pickInitialSceneId(score: StudioScore): string | null {
  const byState = (state: ScoreSceneState) => score.scenes.find((s) => s.state === state)
  return (
    byState('gerando') ??
    byState('atencao') ??
    byState('frame') ??
    byState('planejada') ??
    score.scenes[0] ??
    null
  )?.id ?? null
}

export function sceneAtTime(score: StudioScore, timeSec: number): ScoreScene | null {
  return score.scenes.find((s) => timeSec >= s.startSec && timeSec < s.endSec) ?? null
}
