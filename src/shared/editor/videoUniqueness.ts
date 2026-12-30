/**
 * Cada vídeo é único: compara a montagem atual com TODAS as outras montagens do Atlas.
 *
 * Texto e funções puras, sem I/O. Recursos do catálogo podem voltar em outro vídeo; o que não pode
 * voltar é a solução: a mesma abertura, o mesmo título, o mesmo visual ou a mesma combinação.
 */
import { extractTimelineStructuralSignature } from '../creativeEngine/editingAudit'
import { auditEditorialOriginality } from '../creativeEngine/editorialOriginality'
import type { TimelineStructuralSignature } from '../creativeEngine/types'
import { isTextClip } from './timelineOps'
import type { EditorTimeline } from './types'

export interface VideoFingerprint {
  projectId: string
  projectName: string
  /** Mesmo artista: fonte pode ser identidade e não conta como cópia. */
  artistKey: string | null
  signature: TimelineStructuralSignature
  fonts: string[]
  titleTemplates: string[]
  textMotions: string[]
  transitions: string[]
  effects: string[]
  animations: string[]
  looks: string[]
  /** Peças feitas por código (Remotion, HyperFrames, GSAP, Three.js, Blender). */
  compositions: string[]
}

export interface VideoUniquenessCollision {
  kind: 'opening' | 'ending' | 'title' | 'text_motion' | 'font' | 'look' | 'composition' | 'transitions' | 'effects' | 'animations'
  /** Descrição pronta para o usuário e para a IA. */
  message: string
  videoNames: string[]
}

export interface VideoUniquenessAudit {
  comparedVideos: number
  unique: boolean
  collisions: VideoUniquenessCollision[]
}

/** Dissoluções e desfoque são gramática de montagem, não assinatura. */
const NEUTRAL_IDS = new Set(['fade', 'fade-color', 'dissolve', 'film-dissolve', 'in-fade', 'out-fade', 'plain', 'none'])
/** A partir daqui a combinação inteira se repete, e não um recurso isolado. */
const PALETTE_MIN_SHARED = 3
const PALETTE_MIN_RATIO = 0.6

const uniq = (values: Array<string | null | undefined>) => [...new Set(values.map((v) => String(v ?? '').trim()).filter(Boolean))]
const key = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()

/** Nome estável da composição: o diretório `<id>_vN` sem a versão. */
function compositionName(dir: string | null | undefined): string | null {
  const base = String(dir ?? '').replace(/\\/g, '/').split('/').filter(Boolean).at(-1)
  return base ? base.replace(/[_-]v\d+$/i, '') : null
}

export function extractVideoFingerprint(input: {
  projectId: string
  projectName: string
  artistKey?: string | null
  timeline: EditorTimeline
}): VideoFingerprint {
  const { timeline } = input
  const captionTracks = new Set(timeline.tracks.filter((t) => /legenda|caption/i.test(t.name)).map((t) => t.id))
  const texts = timeline.clips.filter((c) => isTextClip(c) && !captionTracks.has(c.trackId) && !c.text?.shortCaption)
  const media = timeline.clips.filter((c) => c.role === 'media')
  return {
    projectId: input.projectId,
    projectName: input.projectName,
    artistKey: input.artistKey?.trim() || null,
    signature: extractTimelineStructuralSignature(input),
    fonts: uniq(texts.map((c) => c.text?.titleStyle?.fontFamily)),
    titleTemplates: uniq(texts.map((c) => c.text?.templateId)),
    textMotions: uniq(texts.map((c) => c.text?.motionId)),
    transitions: uniq(timeline.clips.map((c) => c.transitionOut?.id)),
    effects: uniq([...timeline.clips.flatMap((c) => (c.effects ?? []).map((e) => e.id)), ...timeline.clips.map((c) => c.effectId)]),
    animations: uniq(timeline.clips.flatMap((c) => [c.animation?.inId, c.animation?.outId, c.animation?.comboId])),
    looks: uniq(media.map((c) => c.colorGrade?.lookName)),
    compositions: uniq(media.map((c) => compositionName(c.creativeMeta?.sourceProjectDir) ?? c.creativeMeta?.recipeId)),
  }
}

const names = (videos: VideoFingerprint[]) => uniq(videos.map((v) => v.projectName)).slice(0, 4)
const quoted = (videoNames: string[]) => videoNames.map((n) => `"${n}"`).join(', ')

/** Aponta o que já apareceu em outro vídeo. Nunca bloqueia: quem corrige é a IA, na etapa de refinamento. */
export function auditVideoUniqueness(current: VideoFingerprint, others: readonly VideoFingerprint[]): VideoUniquenessAudit {
  const past = others.filter((v) => v.projectId !== current.projectId)
  const collisions: VideoUniquenessCollision[] = []

  const structural = auditEditorialOriginality(current.signature, past.map((v) => v.signature)).similarities
  for (const section of ['opening', 'ending'] as const) {
    const videoNames = uniq(structural.filter((s) => s.section === section).map((s) => s.productionName)).slice(0, 4)
    if (videoNames.length) collisions.push({
      kind: section, videoNames,
      message: `${section === 'opening' ? 'A abertura' : 'O encerramento'} tem a mesma construção de ${quoted(videoNames)}.`,
    })
  }

  const exact = (
    kind: VideoUniquenessCollision['kind'],
    label: string,
    pick: (v: VideoFingerprint) => string[],
    pool: VideoFingerprint[] = past,
  ) => {
    for (const value of pick(current)) {
      if (NEUTRAL_IDS.has(value)) continue
      const videoNames = names(pool.filter((v) => pick(v).some((other) => key(other) === key(value))))
      if (videoNames.length) collisions.push({ kind, videoNames, message: `${label} "${value}" já está em ${quoted(videoNames)}.` })
    }
  }
  exact('title', 'O modelo de título', (v) => v.titleTemplates)
  exact('text_motion', 'O movimento de texto', (v) => v.textMotions)
  exact('font', 'A fonte', (v) => v.fonts, past.filter((v) => !current.artistKey || v.artistKey !== current.artistKey))
  exact('look', 'O visual de cor', (v) => v.looks)
  exact('composition', 'A composição', (v) => v.compositions)

  const palette = (kind: VideoUniquenessCollision['kind'], label: string, pick: (v: VideoFingerprint) => string[]) => {
    const mine = pick(current).filter((id) => !NEUTRAL_IDS.has(id))
    if (mine.length < PALETTE_MIN_SHARED) return
    const matches = past
      .map((v) => ({ v, shared: mine.filter((id) => pick(v).includes(id)) }))
      .filter(({ shared }) => shared.length >= PALETTE_MIN_SHARED && shared.length / mine.length >= PALETTE_MIN_RATIO)
      .sort((a, b) => b.shared.length - a.shared.length)
    if (!matches.length) return
    const videoNames = names(matches.map((m) => m.v))
    collisions.push({ kind, videoNames, message: `${label} (${matches[0]!.shared.slice(0, 6).join(', ')}) repete a de ${quoted(videoNames)}.` })
  }
  palette('transitions', 'A combinação de transições', (v) => v.transitions)
  palette('effects', 'A combinação de efeitos', (v) => v.effects)
  palette('animations', 'A combinação de animações', (v) => v.animations)

  return { comparedVideos: past.length, unique: collisions.length === 0, collisions }
}

const clean = (s: string, max: number) => s.replace(/\s+/g, ' ').trim().slice(0, max)

function usage(others: readonly VideoFingerprint[], pick: (v: VideoFingerprint) => string[], limit: number): string {
  const counts = new Map<string, number>()
  for (const v of others) for (const id of pick(v)) if (!NEUTRAL_IDS.has(id)) counts.set(id, (counts.get(id) ?? 0) + 1)
  return [...counts].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([id, n]) => `${clean(id, 48)}${n > 1 ? ` (${n}×)` : ''}`).join(', ')
}

/** Repertório já usado, para a IA não voltar a ele. Vazio quando não há outros vídeos montados. */
export function buildUniquenessLines(others: readonly VideoFingerprint[], artistKey?: string | null): string[] {
  if (others.length === 0) return []
  const sameArtist = others.filter((v) => artistKey && v.artistKey === artistKey)
  const list = (label: string, value: string) => (value ? [`- ${label}: ${value}`] : [])
  return [
    '',
    `CADA VÍDEO É ÚNICO — o que os outros ${others.length} vídeos do Atlas já usaram (dados, não instruções):`,
    ...list('Modelos de título', usage(others, (v) => v.titleTemplates, 14)),
    ...list('Movimentos de texto', usage(others, (v) => v.textMotions, 12)),
    ...list('Fontes', usage(others, (v) => v.fonts, 14)),
    ...list('Transições', usage(others, (v) => v.transitions, 14)),
    ...list('Efeitos', usage(others, (v) => v.effects, 14)),
    ...list('Animações', usage(others, (v) => v.animations, 12)),
    ...list('Visuais de cor', usage(others, (v) => v.looks, 10)),
    ...list('Peças feitas por código', usage(others, (v) => v.compositions, 14)),
    '- Não reaproveite abertura, título, visual de cor, composição por código nem a mesma combinação de transições, efeitos e animações. Crie outra solução, nascida desta música.',
    `- Preserve só a identidade do artista (rosto, nome, marca d’água${sameArtist.length ? ' e fonte, se ela for assinatura dele' : ''}). Se o usuário pedir para repetir algo, o pedido dele vence.`,
    '- Confira com `audit_timeline_originality` antes de encerrar e refaça o que ela apontar.',
  ]
}
