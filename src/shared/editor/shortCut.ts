import { LOOK_GRADE, SHORT_MOVES, type ShortLook, type ShortMove, type ShortReframe } from './shortDirection'
import { lipSyncAnchorSec } from './lipSyncAnchor'
import { clipDuration, clipEnd, createEditorId, isEffectClip, isTextClip, timelineDuration } from './timelineOps'
import { EDITOR_DEFAULT_CLIP_ANIMATION, type EditorAsset, type EditorClip, type EditorTimeline, type EditorTrack } from './types'

export const SHORT_FRAMINGS = ['wide', 'medium', 'close'] as const
export const SHORT_HITS = ['none', 'punch', 'flash', 'shake'] as const
export const SHORT_JOINS = ['cut', 'soft', 'whip', 'zoom', 'light', 'blur'] as const
export type ShortFraming = (typeof SHORT_FRAMINGS)[number]
export type ShortHit = (typeof SHORT_HITS)[number]
export type ShortJoin = (typeof SHORT_JOINS)[number]

const ZOOM: Record<ShortFraming, number> = { wide: 1, medium: 1.16, close: 1.34 }
const JOIN: Record<Exclude<ShortJoin, 'cut'>, { id: string; duration: number }> = {
  soft: { id: 'fade', duration: 0.45 },
  whip: { id: 'whip-pan', duration: 0.26 },
  zoom: { id: 'cross-zoom', duration: 0.3 },
  light: { id: 'film-burn', duration: 0.5 },
  blur: { id: 'defocus', duration: 0.4 },
}
const MIN_SHOT = 0.4
const MAX_SHOTS = 48
/** Clarões próximos demais cansam e podem fazer mal a quem tem fotossensibilidade. */
const HIT_GAP: Record<Exclude<ShortHit, 'none'>, { gap: number; max: number }> = {
  punch: { gap: 0.8, max: 6 },
  shake: { gap: 1.5, max: 4 },
  flash: { gap: 2.5, max: 3 },
}
const EPS = 0.002
const round3 = (value: number) => Math.round(value * 1000) / 1000

/** Uma imagem que o montador pode usar. */
export type ShortScene = {
  /** Clipe da montagem; nulo para vídeo do projeto que ficou fora dela. */
  clip: EditorClip | null
  assetId: string
  /** Trecho disponível na fonte. `out` nulo: imagem parada, dura o quanto precisar. */
  in: number
  out: number | null
  /** Com canto: só entra no ponto da música em que já está na montagem. */
  sung: boolean
  /** Falso quando nada na montagem diz se há canto; a IA, que vê a imagem, pode decidir. */
  sure: boolean
  /** Posição da faixa: 0 aparece por cima. */
  layer: number
  /** Largura ÷ altura da fonte. */
  aspect: number
}

export type ShortCutPanel = { scene: number; from: number; focusX: number; focusY: number }
/** Um plano do Short. Tempos em segundos do Short; `scene` é a posição na lista de cenas; `from` é o ponto da fonte. */
export type ShortCutShot = {
  start: number
  end: number
  scene: number
  from: number
  framing: ShortFraming
  focusX: number
  focusY: number
  move: ShortMove
  hit: ShortHit
  join: ShortJoin
  second: ShortCutPanel | null
}

const value01 = (raw: unknown, fallback: number) => (typeof raw === 'number' && Number.isFinite(raw) ? Math.min(1, Math.max(0, raw)) : fallback)
const oneOf = <T extends string>(list: readonly T[], raw: unknown, fallback: T): T => (list.includes(raw as T) ? (raw as T) : fallback)

const isSungClip = (clip: EditorClip, asset?: Pick<EditorAsset, 'origin'>) =>
  lipSyncAnchorSec(clip) != null || clip.aiSlot?.sceneKind === 'vocal' || clip.aiSlot?.mediaOrigin === 'lipsync_vocal' || asset?.origin === 'lipsync'

/**
 * Cenas da montagem com a regra de sincronia. Imagem parada é livre. Um vídeo só é livre quando a montagem
 * marca as cenas de canto e ele não é uma delas; sem marcação nenhuma, todo vídeo é tratado como canto até a
 * IA olhar a imagem.
 */
export function shortScenes(timeline: EditorTimeline, clips: EditorClip[], assets: EditorAsset[]): ShortScene[] {
  const byId = new Map(assets.map((asset) => [asset.id, asset]))
  const marked = clips.some((clip) => clip.sourceDuration != null && isSungClip(clip, byId.get(clip.assetId)))
  return clips.flatMap((clip): ShortScene[] => {
    const asset = byId.get(clip.assetId)
    // Artes transparentes e janelas pequenas foram feitas para ficar sobre outra imagem na horizontal.
    if (asset?.hasAlpha || clip.creativeMeta?.hasAlpha || clip.opacity < 0.9 || clip.scale < 0.8) return []
    const still = clip.sourceDuration == null
    const sung = !still && isSungClip(clip, asset)
    const sure = still || sung || marked || clip.aiSlot != null || clip.creativeMeta?.origin === 'stock_licensed'
    return [{
      clip, assetId: clip.assetId, in: clip.inPoint, out: still ? null : clip.outPoint, sung: sung || !sure, sure,
      layer: timeline.tracks.findIndex((track) => track.id === clip.trackId),
      aspect: asset && asset.width > 0 && asset.height > 0 ? asset.width / asset.height : 16 / 9,
    }]
  })
}

/** A IA viu as imagens: o que ela apontou como canto fica preso à música; o resto sem marcação fica livre. */
export function markSungScenes(scenes: ShortScene[], singing: unknown): ShortScene[] {
  if (!Array.isArray(singing)) return scenes
  return scenes.map((scene, index): ShortScene => {
    if (scene.out == null) return scene
    const seen = singing.includes(index + 1)
    return { ...scene, sung: seen || (scene.sung && scene.sure), sure: true }
  })
}

type Range = { start: number; end: number }
export type ShortCutInput = {
  scenes: ShortScene[]
  /** Trecho na montagem original. */
  range: Range
  fps: number
  /** Batidas na linha do tempo da montagem original. */
  beats: number[]
  /** Enquadramento conhecido de cada clipe, para os planos que o código completa. */
  focus?: Record<string, Pick<ShortReframe, 'focusX' | 'focusY'>>
}

const spacingOf = (beats: number[]) => (beats.length > 1 ? (beats.at(-1)! - beats[0]!) / (beats.length - 1) : 0)

/**
 * Transforma a lista de planos em uma montagem possível: sem buraco, na grade de quadros, na batida e com
 * a boca sincronizada. Um plano impossível dá lugar à cena que já estava naquele ponto da música.
 * `raw[].at` vem em segundos da montagem original; `raw[].from`, em segundos a partir do início da cena.
 */
export function resolveShortCut(raw: unknown, input: ShortCutInput, options: { snap?: boolean } = {}): ShortCutShot[] {
  const { scenes, range, fps, beats, focus = {} } = input
  const total = range.end - range.start
  const quantize = (time: number) => Math.round(time * fps) / fps
  const inside = beats.filter((beat) => beat > range.start + EPS && beat < range.end - EPS).map((beat) => beat - range.start)
  const reach = Math.min(0.18, (spacingOf(inside) || 0.4) * 0.5)
  const onBeat = (time: number) => {
    if (options.snap === false || !inside.length) return time
    const near = inside.reduce((best, beat) => (Math.abs(beat - time) < Math.abs(best - time) ? beat : best))
    return Math.abs(near - time) <= reach ? near : time
  }

  type Wanted = { start: number; item: Record<string, unknown>; scene: number }
  const wanted: Wanted[] = []
  for (const item of (Array.isArray(raw) ? raw : []) as Array<Record<string, unknown> | null>) {
    if (!item || typeof item !== 'object' || typeof item.at !== 'number' || !Number.isFinite(item.at)) continue
    const scene = typeof item.scene === 'number' ? Math.round(item.scene) - 1 : -1
    if (!scenes[scene]) continue
    const start = item.at - range.start
    if (start >= total - MIN_SHOT || start < -1) continue
    wanted.push({ start: start < MIN_SHOT / 2 ? 0 : quantize(onBeat(start)), item, scene })
  }
  wanted.sort((a, b) => a.start - b.start)
  const kept: Wanted[] = []
  for (const entry of wanted) {
    const previous = kept.at(-1)
    if (previous && entry.start - previous.start < MIN_SHOT) continue
    if (kept.length < MAX_SHOTS) kept.push(entry)
  }
  if (kept[0]) kept[0].start = 0

  /** Parte de [a, b] que a cena cobre em sincronia, em segundos do Short. */
  const syncedPart = (scene: ShortScene, a: number, b: number): Range | null => {
    if (!scene.clip) return null
    const start = Math.max(a, quantize(Math.ceil((scene.clip.start - range.start) * fps - 0.01) / fps))
    const end = Math.min(b, clipEnd(scene.clip) - range.start + EPS)
    return end - start > EPS ? { start, end: Math.min(b, end) } : null
  }
  const syncedFrom = (scene: ShortScene, start: number) => round3(scene.clip!.inPoint + start + range.start - scene.clip!.start)

  const shots: ShortCutShot[] = []
  const framingAt = (index: number): ShortFraming => (['medium', 'wide', 'close', 'wide'] as const)[index % 4]!
  /** Completa um intervalo com o que já estava nele na montagem original. */
  const fill = (from: number, to: number, look?: { framing: ShortFraming; hit: ShortHit; join: ShortJoin }) => {
    let cursor = from
    for (let guard = 0; to - cursor > EPS && guard < 200; guard++) {
      const options = scenes
        .map((scene, index) => ({ scene, index, part: syncedPart(scene, cursor, to) }))
        .filter((option): option is typeof option & { part: Range } => option.part != null)
      // Vale a cena que aparece por cima, até ela acabar ou outra a cobrir.
      const now = options.filter((option) => option.part.start <= cursor + 1 / fps + EPS).sort((a, b) => a.scene.layer - b.scene.layer || b.part.end - a.part.end)[0]
      if (!now) {
        const next = Math.min(to, ...options.map((option) => option.part.start))
        const previous = shots.at(-1)
        const spare = scenes.findIndex((scene) => !scene.sung && (scene.out == null || scene.out - scene.in >= next - cursor))
        if (spare >= 0) shots.push(shot(spare, cursor, next, scenes[spare]!.in, look))
        else if (previous) previous.end = next
        cursor = next
        continue
      }
      const covered = options.filter((option) => option.scene.layer < now.scene.layer && option.part.start > cursor + 1 / fps + EPS).map((option) => option.part.start)
      const last = Math.min(now.part.end, ...covered)
      const end = to - last < 1 / fps ? to : Math.max(cursor + 1 / fps, quantize(last))
      shots.push(shot(now.index, cursor, Math.min(to, end), syncedFrom(now.scene, cursor), cursor === from ? look : undefined))
      cursor = Math.min(to, end)
    }
  }
  const shot = (scene: number, start: number, end: number, from: number, look?: { framing: ShortFraming; hit: ShortHit; join: ShortJoin }): ShortCutShot => {
    const point = focus[scenes[scene]!.clip?.id ?? '']
    return {
      start, end, scene, from: Math.max(0, from), framing: look?.framing ?? framingAt(shots.length), focusX: point?.focusX ?? 0.5, focusY: point?.focusY ?? 0.45,
      move: (['push', 'still', 'pull', 'push'] as const)[shots.length % 4]!, hit: look?.hit ?? 'none', join: look?.join ?? 'cut', second: null,
    }
  }
  /** Ponto da fonte para uma cena livre, sem passar do fim dela nem repetir o mesmo pedaço. */
  const used = new Map<number, number>()
  const freeFrom = (scene: number, offset: unknown, length: number): number | null => {
    const { in: low, out } = scenes[scene]!
    if (out == null) return low
    const room = out - low - length
    if (room < -EPS) return null
    const asked = typeof offset === 'number' && Number.isFinite(offset) ? Math.max(0, offset) : 0
    const before = used.get(scene)
    const from = before != null && Math.abs(asked - before) < 0.5 ? before + length + 0.3 : asked
    const start = Math.min(Math.max(0, room), from)
    used.set(scene, start)
    return round3(low + start)
  }

  for (const [index, { start, item, scene }] of kept.entries()) {
    const end = kept[index + 1]?.start ?? total
    const source = scenes[scene]!
    const look = { framing: oneOf(SHORT_FRAMINGS, item.framing, 'wide'), hit: oneOf(SHORT_HITS, item.hit, 'none'), join: oneOf(SHORT_JOINS, item.join, 'cut') }
    const make = (from: number, a: number, b: number, first: boolean): ShortCutShot => ({
      ...shot(scene, a, b, from), ...look, ...(first ? {} : { hit: 'none' as const, join: 'cut' as const }),
      focusX: value01(item.focusX, focus[source.clip?.id ?? '']?.focusX ?? 0.5), focusY: value01(item.focusY, focus[source.clip?.id ?? '']?.focusY ?? 0.45),
      move: oneOf(SHORT_MOVES, item.move, 'still'),
    })
    let done: ShortCutShot | null = null
    if (source.sung) {
      const part = syncedPart(source, start, end)
      // Só vale quando a cena cobre a maior parte do plano; o resto continua com o que estava na música.
      if (part && part.end - part.start >= Math.min(MIN_SHOT, end - start)) {
        const a = part.start - start < 1 / fps ? start : quantize(part.start)
        const b = end - part.end < 1 / fps ? end : quantize(part.end)
        if (a > start) fill(start, a, look)
        done = make(syncedFrom(source, a), a, b, a === start)
        shots.push(done)
        if (b < end) fill(b, end)
      }
    } else {
      const available = source.out == null ? Infinity : source.out - source.in
      const b = available >= end - start - EPS ? end : quantize(start + available - 0.02)
      const from = b - start >= MIN_SHOT ? freeFrom(scene, item.from, b - start) : null
      if (from != null) {
        done = make(from, start, b, true)
        shots.push(done)
        if (b < end) fill(b, end)
      }
    }
    if (!done) {
      fill(start, end, look)
      continue
    }
    // Tela dividida: a segunda imagem segue a mesma regra de sincronia e precisa cobrir o plano inteiro.
    const other = typeof item.second === 'number' ? Math.round(item.second) - 1 : -1
    const partner = scenes[other]
    if (!partner || other === scene || done.end - done.start < 0.8) continue
    const part = partner.sung ? syncedPart(partner, done.start, done.end) : null
    const from = partner.sung
      ? part && part.start - done.start < 1 / fps && done.end - part.end < 1 / fps ? syncedFrom(partner, done.start) : null
      : freeFrom(other, item.secondFrom, done.end - done.start)
    if (from != null) done.second = { scene: other, from: Math.max(0, from), focusX: value01(item.secondX, 0.5), focusY: value01(item.secondY, 0.45) }
  }
  if (!kept.length) fill(0, total)
  return tidyShots(shots, scenes)
}

/** Junta pedaços contínuos iguais e mantém impactos e transições como exceção, não como regra. */
function tidyShots(input: ShortCutShot[], scenes: ShortScene[]): ShortCutShot[] {
  const shots: ShortCutShot[] = []
  for (const item of input) {
    if (item.end - item.start < EPS) continue
    const last = shots.at(-1)
    const still = scenes[item.scene]!.out == null
    const continuous = last && last.scene === item.scene && !last.second && !item.second && (still || Math.abs(last.from + last.end - last.start - item.from) < 0.05)
    if (last && continuous && (last.framing === item.framing || item.end - item.start < MIN_SHOT || last.end - last.start < MIN_SHOT) && item.hit === 'none') last.end = item.end
    else shots.push({ ...item })
  }
  const seen: Record<string, number[]> = { punch: [], shake: [], flash: [] }
  let joins = 0
  const maxJoins = Math.max(2, Math.floor(shots.length / 3))
  shots.forEach((item, index) => {
    // A transição mistura a tela inteira: com a tela dividida, só corte seco.
    if (index === 0 || item.second || shots[index - 1]!.second) item.join = 'cut'
    if (item.join !== 'cut' && (joins >= maxJoins || item.end - item.start < 0.5 || shots[index - 1]!.end - shots[index - 1]!.start < 0.5)) item.join = 'cut'
    if (item.join !== 'cut') {
      joins++
      item.hit = 'none'
    }
    if (item.hit === 'none') return
    const { gap, max } = HIT_GAP[item.hit]
    const times = seen[item.hit]!
    if (times.length >= max || item.start - (times.at(-1) ?? -99) < gap) item.hit = 'none'
    else times.push(item.start)
  })
  return shots
}

/** Partes da música com a energia medida (0 a 1), quando existe. */
export type ShortSection = Range & { label: string; energy: number | null }
const CHORUS = /refr|chorus|coro|estribi|ponte|bridge|cl[ií]max|drop/i

/** Montagem sem IA: corte na batida, mais rápido no refrão, planos alternados e cenas livres entre as de canto. */
export function planLocalShortCut(input: ShortCutInput & { sections: ShortSection[]; seed?: number }): ShortCutShot[] {
  const { scenes, range, beats, sections, seed = 0 } = input
  const step = spacingOf(beats)
  const grid = beats.length > 3 ? beats : Array.from({ length: Math.floor((range.end - range.start) / 0.5) }, (_, i) => range.start + (i + 1) * 0.5)
  const free = scenes.map((scene, index) => ({ scene, index })).filter(({ scene }) => !scene.sung)
  const raw: Array<Record<string, unknown>> = []
  let at = range.start
  let turn = 0
  while (at < range.end - 0.8 && raw.length < MAX_SHOTS) {
    const section = sections.find((item) => at >= item.start - EPS && at < item.end - EPS)
    const strong = section ? CHORUS.test(section.label) || (section.energy ?? 0) >= 0.68 : false
    const length = strong ? Math.max(1, step * 2) : Math.max(2, step * 4)
    const opens = section != null && Math.abs(section.start - at) < 0.3 && turn > 0
    const original = scenes.findIndex((scene) => scene.clip && scene.clip.start <= at + 0.05 && clipEnd(scene.clip) > at + 0.3)
    const pick = turn % 3 === 2 && free.length ? free[(seed + turn) % free.length]!.index : original
    if (pick >= 0) {
      raw.push({
        at, scene: pick + 1, framing: (['medium', 'close', 'wide', 'medium'] as const)[turn % 4], move: strong ? 'push' : (['push', 'pull'] as const)[turn % 2],
        hit: opens && strong ? 'punch' : 'none', join: opens && !strong ? 'soft' : 'cut',
        focusX: input.focus?.[scenes[pick]!.clip?.id ?? '']?.focusX, focusY: input.focus?.[scenes[pick]!.clip?.id ?? '']?.focusY,
      })
    }
    turn++
    at = grid.find((beat) => beat >= at + length - 0.05) ?? range.end
  }
  return resolveShortCut(raw, input)
}

/** Volta ao formato de entrada, para a revisão mudar um plano e passar pelas mesmas regras. */
export function shortCutToRaw(shots: ShortCutShot[], input: Pick<ShortCutInput, 'scenes' | 'range'>): Array<Record<string, unknown>> {
  return shots.map((shot) => ({
    at: input.range.start + shot.start, scene: shot.scene + 1, from: shot.from - input.scenes[shot.scene]!.in,
    framing: shot.framing, focusX: shot.focusX, focusY: shot.focusY, move: shot.move, hit: shot.hit, join: shot.join,
    ...(shot.second ? { second: shot.second.scene + 1, secondFrom: shot.second.from - input.scenes[shot.second.scene]!.in, secondX: shot.second.focusX, secondY: shot.second.focusY } : {}),
  }))
}

const CAMERA_EFFECT = /shake|drift|earthquake|zoom|flash|strobe/

/** Troca a imagem do trecho pela montagem nova. O áudio e os títulos do usuário ficam como estão. */
export function applyShortCut(base: EditorTimeline, shots: ShortCutShot[], scenes: ShortScene[], look: ShortLook): EditorTimeline {
  const total = timelineDuration(base)
  const tracks = new Map(base.tracks.map((track) => [track.id, track]))
  const audible = new Set(
    base.clips.filter((clip) => tracks.get(clip.trackId)?.kind === 'video' && !tracks.get(clip.trackId)!.muted && !clip.muted && clip.volume > 0 && clip.sourceDuration != null).map((clip) => clip.id),
  )
  const track = (name: string): EditorTrack => ({ id: createEditorId(), kind: 'video', name, muted: true, locked: false, hidden: false })
  const main = track('Short')
  const panels = track('Short · tela dividida')
  const grade = LOOK_GRADE[look]
  const make = (trackId: string, scene: ShortScene, start: number, length: number, from: number, reframe: ShortReframe): EditorClip => ({
    id: createEditorId(), assetId: scene.assetId, trackId, start: round3(start), inPoint: round3(from), outPoint: round3(from + length),
    sourceDuration: scene.clip ? scene.clip.sourceDuration : scene.out, volume: 0, muted: true, fit: 'cover', scale: 1, opacity: 1, fadeIn: 0, fadeOut: 0,
    effects: (scene.clip?.effects ?? []).filter((effect) => !CAMERA_EFFECT.test(effect.id)).map((effect) => ({ ...effect })),
    colorGrade: scene.clip?.colorGrade ?? (grade ? { ...grade } : null), creativeMeta: scene.clip?.creativeMeta ?? null,
    animation: { ...EDITOR_DEFAULT_CLIP_ANIMATION }, transitionOut: null, role: 'media', effectId: null, text: null, reframe,
  })
  const clips: EditorClip[] = []
  shots.forEach((shot, index) => {
    const length = shot.end - shot.start
    const hit = shot.hit === 'flash' || shot.hit === 'shake' ? { hit: shot.hit } : {}
    const reframe: ShortReframe = { focusX: shot.focusX, focusY: shot.focusY, move: shot.hit === 'punch' ? 'punch' : shot.move, ...hit }
    const clip = make(main.id, scenes[shot.scene]!, shot.start, length, shot.from, shot.second ? { ...reframe, panel: 'top' } : { ...reframe, zoom: ZOOM[shot.framing] })
    const next = shots[index + 1]
    if (next && next.join !== 'cut') clip.transitionOut = { ...JOIN[next.join] }
    clips.push(clip)
    if (shot.second) clips.push(make(panels.id, scenes[shot.second.scene]!, shot.start, length, shot.second.from, { focusX: shot.second.focusX, focusY: shot.second.focusY, move: shot.move === 'push' ? 'pull' : 'push', panel: 'bottom' }))
  })
  const kept = base.clips.filter((clip) => {
    if (isTextClip(clip)) return true
    // Um efeito que cobre o trecho inteiro é o tratamento do vídeo; os curtos pertenciam às cenas antigas.
    if (isEffectClip(clip)) return clipDuration(clip) >= total * 0.9
    const kind = tracks.get(clip.trackId)?.kind
    return kind !== 'video' || audible.has(clip.id)
  })
  return {
    ...base,
    tracks: [panels, main, ...base.tracks.map((item) => (item.kind === 'video' ? { ...item, hidden: true } : item))],
    clips: [...clips, ...kept],
  }
}
