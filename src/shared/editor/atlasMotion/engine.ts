import type {
  AtlasMotionGenre,
  AtlasMotionKind,
  AtlasMotionModel,
  AtlasMotionModelOptions,
  AtlasMotionProperties,
  AtlasMotionRenderEnv,
  AtlasMotionRenderProps,
  AtlasMotionTextOptions,
  MotionCanvas2DContext,
  MotionCanvasLike,
} from './types'

export const MOTION_MODEL_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/

export function validateMotionModelId(id: unknown): id is string {
  return typeof id === 'string' && MOTION_MODEL_ID_PATTERN.test(id.trim())
}

export function inferMotionGenre(id: string, category: string): AtlasMotionGenre {
  if (/Gospel|Sacred/.test(category) || id === 'V720') return 'Gospel'
  if (/Country|Western/.test(category) || id === 'V721') return 'Country'
  if (/Rock/.test(category) || id === 'V719' || id === 'V722') return 'Rock'
  return 'Geral'
}

export type CanvasFactory = (width: number, height: number) => MotionCanvasLike

export function releaseCanvasMemory(canvas: { width: number; height: number } | null | undefined): void {
  if (!canvas) return
  try {
    canvas.width = 0
    canvas.height = 0
  } catch {
    /* ignore */
  }
}

export type AtlasMotionEngineInstance = {
  readonly version: string
  readonly W: 1920
  readonly H: 1080
  readonly defaults: AtlasMotionProperties
  readonly models: AtlasMotionModel[]
  hasModel: (id: string) => boolean
  getModel: (id: string) => AtlasMotionModel | undefined
  add: (
    id: string,
    name: string,
    category: string,
    kind: AtlasMotionKind,
    description: string,
    render: (env: AtlasMotionRenderEnv) => void,
    options?: AtlasMotionModelOptions,
  ) => AtlasMotionModel
  registerModel: (model: AtlasMotionModel) => AtlasMotionModel
  renderAt: (
    ctx: MotionCanvas2DContext,
    id: string,
    props?: AtlasMotionRenderProps,
    seconds?: number,
  ) => AtlasMotionProperties
  createCanvas: CanvasFactory
  setCanvasFactory: (factory: CanvasFactory) => void
  registerDisposer: (fn: () => void) => () => void
  clearMeasurementCache: () => void
  disposeResources: () => void
  utils: {
    clamp: (v: number, a?: number, b?: number) => number
    mix: (a: number, b: number, t: number) => number
    ease: (t: number) => number
    smooth: (t: number) => number
    phase: (t: number, a: number, b: number) => number
    text: (c: MotionCanvas2DContext, s: string, x: number, y: number, o?: AtlasMotionTextOptions) => void
    pieces: (
      c: MotionCanvas2DContext,
      s: string,
      x: number,
      y: number,
      o: AtlasMotionTextOptions,
      fn: (i: number, len: number, lineIndex: number, ch: string) => Partial<AtlasMotionTextOptions> | void,
    ) => void
    line: (
      c: MotionCanvas2DContext,
      x1: number,
      y1: number,
      x2: number,
      y2: number,
      color: string,
      alpha?: number,
      thick?: number,
    ) => void
    rect: (
      c: MotionCanvas2DContext,
      x: number,
      y: number,
      w: number,
      h: number,
      color: string,
      alpha?: number,
      stroke?: boolean,
      thick?: number,
    ) => void
    clip: (c: MotionCanvas2DContext, x: number, y: number, w: number, h: number, fn: () => void) => void
    arc: (
      c: MotionCanvas2DContext,
      x: number,
      y: number,
      r: number,
      start: number,
      end: number,
      color: string,
      a?: number,
      w?: number,
    ) => void
    serif: string
    sans: string
    condensed: string
    mono: string
    script: string
  }
}

export function createAtlasMotionEngine(options?: {
  strictDuplicates?: boolean
  createCanvas?: CanvasFactory
}): AtlasMotionEngineInstance {
  const ENGINE_VER = '10.0.0'
  const MEASURE_CAP = 4096
  const ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/
  const isValidId = (val: unknown): val is string =>
    typeof val === 'string' && ID_RE.test(val.trim())
  const detectGenre = (id: string, cat: string): AtlasMotionGenre => {
    if (/Gospel|Sacred/.test(cat) || id === 'V720') return 'Gospel'
    if (/Country|Western/.test(cat) || id === 'V721') return 'Country'
    if (/Rock/.test(cat) || id === 'V719' || id === 'V722') return 'Rock'
    return 'Geral'
  }
  const fallbackCanvas: CanvasFactory = (width, height) => {
    const w = Math.max(1, Math.ceil(width))
    const h = Math.max(1, Math.ceil(height))
    const g = globalThis as {
      document?: { createElement?: (tag: string) => MotionCanvasLike }
      OffscreenCanvas?: new (width: number, height: number) => MotionCanvasLike
    }
    if (g.document && typeof g.document.createElement === 'function') {
      const el = g.document.createElement('canvas')
      el.width = w
      el.height = h
      return el
    }
    if (typeof g.OffscreenCanvas === 'function') {
      return new g.OffscreenCanvas(w, h)
    }
    throw new Error('Ambiente sem suporte a Canvas 2D.')
  }
  const makeGfxProxy = (
    target: MotionCanvas2DContext,
    getFactor: () => number,
    inText: () => boolean,
  ): MotionCanvas2DContext =>
    new Proxy(target, {
      get(obj, prop, receiver) {
        if (prop === 'fill' || prop === 'stroke' || prop === 'fillRect' || prop === 'strokeRect') {
          return (...args: unknown[]) => {
            if (inText()) {
              return (Reflect.get(obj, prop, obj) as (...a: unknown[]) => unknown).apply(obj, args)
            }
            const factor = getFactor()
            if (factor <= 0.0005) return undefined
            const prev = obj.globalAlpha
            obj.globalAlpha = prev * factor
            try {
              return (Reflect.get(obj, prop, obj) as (...a: unknown[]) => unknown).apply(obj, args)
            } finally {
              obj.globalAlpha = prev
            }
          }
        }
        const value = Reflect.get(obj, prop, receiver)
        return typeof value === 'function' ? value.bind(obj) : value
      },
      set(obj, prop, value) {
        return Reflect.set(obj, prop, value, obj)
      },
    })

  const clampNum = (v: unknown, lo: number, hi: number, fb: number): number => {
    const n = typeof v === 'number' ? v : Number(v)
    return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fb
  }
  const normHex = (v: unknown, fb: string): string => {
    if (typeof v !== 'string') return fb
    const s = v.trim()
    if (/^#[0-9a-fA-F]{6}$/.test(s)) return s.toLowerCase()
    if (/^#[0-9a-fA-F]{3}$/.test(s)) {
      return `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`.toLowerCase()
    }
    return fb
  }
  const normTxt = (v: unknown, maxLen: number, fb: string): string =>
    typeof v === 'string' ? v.slice(0, maxLen) : fb

  const normProps = (raw: unknown, base: AtlasMotionProperties): AtlasMotionProperties => {
    const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
    return {
      title: normTxt(src.title, 160, base.title),
      artist: normTxt(src.artist, 120, base.artist),
      credit: normTxt(src.credit, 120, base.credit),
      detail: normTxt(src.detail, 12, base.detail),
      titleColor: normHex(src.titleColor, base.titleColor),
      artistColor: normHex(src.artistColor, base.artistColor),
      creditColor: normHex(src.creditColor, base.creditColor),
      accent: normHex(src.accent, base.accent),
      font: typeof src.font === 'string' ? src.font.trim().slice(0, 120) : base.font,
      scale: Math.round(clampNum(src.scale, 0.25, 2.5, base.scale) * 1000) / 1000,
      x: Math.round(clampNum(src.x, -960, 960, base.x)),
      y: Math.round(clampNum(src.y, -1600, 1600, base.y)),
      opacity: Math.round(clampNum(src.opacity, 0, 1, base.opacity) * 1000) / 1000,
      duration: Math.round(clampNum(src.duration, 0.2, 120, base.duration) * 1000) / 1000,
      showGraphics: typeof src.showGraphics === 'boolean' ? src.showGraphics : base.showGraphics,
      graphicsOpacity:
        Math.round(clampNum(src.graphicsOpacity, 0, 1, base.graphicsOpacity) * 1000) / 1000,
      useBackdropMedia:
        typeof src.useBackdropMedia === 'boolean' ? src.useBackdropMedia : base.useBackdropMedia,
    }
  }

  const strictDuplicates = options?.strictDuplicates ?? false
  let canvasFactory: CanvasFactory = options?.createCanvas ?? fallbackCanvas

  const W = 1920 as const
  const H = 1080 as const
  const clamp = (v: number, a = 0, b = 1) => Math.max(a, Math.min(b, v))
  const mix = (a: number, b: number, t: number) => a + (b - a) * t
  const ease = (t: number) => 1 - Math.pow(1 - clamp(t), 3)
  const smooth = (t: number) => {
    const c = clamp(t)
    return c * c * (3 - 2 * c)
  }
  const phase = (t: number, a: number, b: number) => ease((t - a) / (b - a))

  const serif = 'Georgia, serif'
  const sans = 'Arial, sans-serif'
  const condensed = 'Impact, Arial Narrow, sans-serif'
  const mono = 'Courier New, monospace'
  const script = 'Brush Script MT, Georgia, serif'

  const defaults: AtlasMotionProperties = {
    title: 'Depois do Último Amém',
    detail: '01',
    artist: 'DANIEL DE JESUS',
    credit: 'OFFICIAL MUSIC VIDEO',
    titleColor: '#f5e9d6',
    artistColor: '#ffffff',
    creditColor: '#ddd5c8',
    accent: '#bc986b',
    font: '',
    scale: 1,
    x: 0,
    y: 0,
    opacity: 1,
    duration: 7,
    showGraphics: true,
    graphicsOpacity: 1,
    useBackdropMedia: true,
  }
  const measureCache = new Map<string, number>()
  const disposers = new Set<() => void>()
  let activeGraphicsFactor = 1
  let textDrawDepth = 0

  const segmenter =
    typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function'
      ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
      : null

  function chars(s: string): string[] {
    return segmenter ? Array.from(segmenter.segment(s), (x) => x.segment) : Array.from(s)
  }

  function font(_c: MotionCanvas2DContext, o: AtlasMotionTextOptions): string {
    return `${o.italic ? 'italic ' : ''}${o.weight || 400} ${o.size ?? 100}px ${o.family || serif}`
  }

  function measureWidth(c: MotionCanvas2DContext, s: string): number {
    if (!s) return 0
    const key = `${c.font}\0${s}`
    const cached = measureCache.get(key)
    if (cached !== undefined) return cached
    const measured = c.measureText(s).width
    if (measureCache.size >= MEASURE_CAP) {
      const oldest = measureCache.keys().next().value
      if (oldest !== undefined) measureCache.delete(oldest)
    }
    measureCache.set(key, measured)
    return measured
  }

  function width(c: MotionCanvas2DContext, s: string, track = 0): number {
    return measureWidth(c, s) + Math.max(0, chars(s).length - 1) * track
  }

  function lines(c: MotionCanvas2DContext, s: string, max: number, track: number): string[] {
    const arr: string[] = []
    for (const p of String(s).split('\n')) {
      let l = ''
      for (const w of p.split(/\s+/)) {
        const n = l ? `${l} ${w}` : w
        if (l && width(c, n, track) > max) {
          arr.push(l)
          l = w
        } else {
          l = n
        }
      }
      arr.push(l)
    }
    return arr
  }

  function layout(c: MotionCanvas2DContext, s: string, o: AtlasMotionTextOptions) {
    let size = o.size ?? 100
    const track = o.track || 0
    const max = o.max || 1500
    let ls: string[] = []
    for (let i = 0; i < 24; i += 1) {
      c.font = font(c, { ...o, size })
      ls = lines(c, s, max, track)
      if (ls.length <= (o.maxLines || 3) && ls.every((l) => width(c, l, track) <= max)) break
      size *= 0.9
    }
    c.font = font(c, { ...o, size })
    return { size, ls, track, lh: size * (o.leading || 1.14) }
  }

  function raw(
    c: MotionCanvas2DContext,
    s: string,
    x: number,
    y: number,
    track: number,
    align: 'left' | 'center' | 'right' = 'center',
    stroke = false,
  ) {
    const w = width(c, s, track)
    const start = align === 'left' ? x : align === 'right' ? x - w : x - w / 2
    c.textAlign = 'left'
    if (!track) {
      if (stroke) c.strokeText(s, start, y)
      else c.fillText(s, start, y)
      return
    }
    let prefix = ''
    for (const ch of chars(s)) {
      const cx = start + measureWidth(c, prefix) + chars(prefix).length * track
      if (stroke) c.strokeText(ch, cx, y)
      else c.fillText(ch, cx, y)
      prefix += ch
    }
  }

  function text(c: MotionCanvas2DContext, s: string, x: number, y: number, o: AtlasMotionTextOptions = {}) {
    if (!s) return
    textDrawDepth += 1
    try {
      c.save()
      c.globalAlpha *= clamp(o.alpha ?? 1)
      c.translate(x, y)
      c.rotate(o.rot || 0)
      c.scale(o.sx ?? 1, o.sy ?? 1)
      c.filter = o.blur ? `blur(${o.blur}px)` : 'none'
      const l = layout(c, s, o)
      c.fillStyle = o.color || '#fff'
      c.strokeStyle = o.color || '#fff'
      c.lineWidth = o.strokeWidth || 2
      c.textBaseline = 'middle'
      for (let i = 0; i < l.ls.length; i += 1) {
        raw(c, l.ls[i], 0, (i - (l.ls.length - 1) / 2) * l.lh, l.track, o.align, o.stroke)
      }
      c.restore()
    } finally {
      textDrawDepth -= 1
    }
  }

  function pieces(
    c: MotionCanvas2DContext,
    s: string,
    x: number,
    y: number,
    o: AtlasMotionTextOptions,
    fn: (i: number, len: number, lineIndex: number, ch: string) => Partial<AtlasMotionTextOptions> | void,
  ) {
    if (!s) return
    textDrawDepth += 1
    try {
      c.save()
      const l = layout(c, s, o)
      c.textBaseline = 'middle'
      for (let j = 0; j < l.ls.length; j += 1) {
        const lineStr = l.ls[j]
        const a = chars(lineStr)
        const w = width(c, lineStr, l.track)
        const left = o.align === 'left' ? x : o.align === 'right' ? x - w : x - w / 2
        let prefix = ''
        for (let i = 0; i < a.length; i += 1) {
          const ch = a[i]
          const cw = measureWidth(c, ch)
          const xx = left + measureWidth(c, prefix) + i * l.track + cw / 2
          const v = fn(i, a.length, j, ch) || {}
          text(c, ch, xx + (v.dx || 0), y + (j - (l.ls.length - 1) / 2) * l.lh + (v.dy || 0), {
            ...o,
            size: l.size,
            track: 0,
            max: 500,
            align: 'center',
            ...v,
          })
          prefix += ch
        }
      }
      c.restore()
    } finally {
      textDrawDepth -= 1
    }
  }

  function line(
    c: MotionCanvas2DContext,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    color: string,
    alpha = 1,
    thick = 2,
  ) {
    if (activeGraphicsFactor <= 0.0005) return
    c.save()
    c.globalAlpha *= clamp(alpha) * activeGraphicsFactor
    c.strokeStyle = color
    c.lineWidth = thick
    c.beginPath()
    c.moveTo(x1, y1)
    c.lineTo(x2, y2)
    c.stroke()
    c.restore()
  }

  function rect(
    c: MotionCanvas2DContext,
    x: number,
    y: number,
    w: number,
    h: number,
    color: string,
    alpha = 1,
    stroke = false,
    thick = 2,
  ) {
    if (activeGraphicsFactor <= 0.0005) return
    c.save()
    c.globalAlpha *= clamp(alpha) * activeGraphicsFactor
    if (stroke) c.strokeStyle = color
    else c.fillStyle = color
    c.lineWidth = thick
    if (stroke) c.strokeRect(x, y, w, h)
    else c.fillRect(x, y, w, h)
    c.restore()
  }

  function clip(
    c: MotionCanvas2DContext,
    x: number,
    y: number,
    w: number,
    h: number,
    fn: () => void,
  ) {
    c.save()
    c.beginPath()
    c.rect(x, y, Math.max(0, w), Math.max(0, h))
    c.clip()
    fn()
    c.restore()
  }

  function arc(
    c: MotionCanvas2DContext,
    x: number,
    y: number,
    r: number,
    start: number,
    end: number,
    color: string,
    a = 1,
    w = 2,
  ) {
    if (activeGraphicsFactor <= 0.0005) return
    c.save()
    c.globalAlpha *= clamp(a) * activeGraphicsFactor
    c.strokeStyle = color
    c.lineWidth = w
    c.beginPath()
    c.arc(x, y, Math.max(0, r), start, end)
    c.stroke()
    c.restore()
  }

  const models: AtlasMotionModel[] = []
  const modelsById = new Map<string, AtlasMotionModel>()

  function registerModel(model: AtlasMotionModel): AtlasMotionModel {
    const cleanId = typeof model.id === 'string' ? model.id.trim() : ''
    if (!isValidId(cleanId)) {
      throw new Error(`Identificador de modelo AtlasMotion inválido: "${String(model.id)}".`)
    }
    const existing = modelsById.get(cleanId)
    if (existing) {
      if (strictDuplicates) {
        throw new Error(`Modelo AtlasMotion duplicado rejeitado: "${cleanId}".`)
      }
      return existing
    }
    const entry: AtlasMotionModel = {
      ...model,
      id: cleanId,
      genre: model.genre || detectGenre(cleanId, model.category),
      collection: model.collection || model.category,
      motionFamily: model.motionFamily || model.name,
      version: model.version || ENGINE_VER,
    }
    models.push(entry)
    modelsById.set(cleanId, entry)
    return entry
  }

  function add(
    id: string,
    name: string,
    category: string,
    kind: AtlasMotionKind,
    description: string,
    render: (env: AtlasMotionRenderEnv) => void,
    options: AtlasMotionModelOptions = {},
  ): AtlasMotionModel {
    return registerModel({
      id,
      name,
      genre: detectGenre(id, category),
      category,
      kind,
      description,
      collection: category,
      motionFamily: name,
      options,
      render,
    })
  }

  function renderAt(
    ctx: MotionCanvas2DContext,
    id: string,
    props: AtlasMotionRenderProps = {},
    seconds = 0,
  ): AtlasMotionProperties {
    const m = modelsById.get(id) || models[0]
    const base = normProps(m?.options ?? {}, defaults)
    const p = normProps(props, base)
    const envProps: AtlasMotionProperties & { media?: AtlasMotionRenderProps['media'] } = {
      ...p,
      media: p.useBackdropMedia === false ? null : (props.media ?? null),
    }
    const duration = Math.max(0.1, p.duration)
    const t = clamp(seconds / duration)
    const w = ctx.canvas.width
    const h = ctx.canvas.height
    if (!m || w < 1 || h < 1) return p

    const gfxFactor = p.showGraphics === false ? 0 : clamp(p.graphicsOpacity ?? 1)
    const prevGfxFactor = activeGraphicsFactor
    const drawCtx =
      gfxFactor < 0.999
        ? makeGfxProxy(ctx, () => activeGraphicsFactor, () => textDrawDepth > 0)
        : ctx

    ctx.save()
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, w, h)

    const aspectDiff = Math.abs(w / h - W / H)
    if (aspectDiff < 0.02) {
      ctx.scale(w / W, h / H)
      ctx.translate(960 + p.x, 540 + p.y)
    } else {
      const s = Math.min(w / W, h / H)
      ctx.translate(w / 2, h / 2)
      ctx.scale(s, s)
      ctx.translate(p.x, p.y)
    }

    ctx.scale(p.scale, p.scale)
    ctx.globalAlpha = clamp(p.opacity)

    const env: AtlasMotionRenderEnv = {
      c: drawCtx,
      p: envProps,
      t,
      T: (s, x, y, o = {}) =>
        text(drawCtx, s, x, y, { color: p.titleColor, family: p.font || serif, size: 100, ...o }),
      A: (x, y, o = {}) =>
        text(drawCtx, p.artist, x, y, { color: p.artistColor, family: sans, size: 30, track: 7, ...o }),
      C: (x, y, o = {}) =>
        text(drawCtx, p.credit, x, y, { color: p.creditColor, family: sans, size: 22, track: 4, ...o }),
      in: (a = 0, b = 0.23) => phase(t, a, b),
      out: (a = 0.77, b = 1) => 1 - smooth((t - a) / (b - a)),
    }

    activeGraphicsFactor = gfxFactor
    try {
      if (t > 0 && t < 1) {
        m.render(env)
      }
    } finally {
      activeGraphicsFactor = prevGfxFactor
      ctx.restore()
    }
    return p
  }

  return {
    version: ENGINE_VER,
    W,
    H,
    defaults,
    models,
    hasModel: (id: string) => modelsById.has(id),
    getModel: (id: string) => modelsById.get(id),
    add,
    registerModel,
    renderAt,
    createCanvas: (w, h) => canvasFactory(w, h),
    setCanvasFactory(factory) {
      canvasFactory = factory
    },
    registerDisposer(fn) {
      disposers.add(fn)
      return () => {
        disposers.delete(fn)
      }
    },
    clearMeasurementCache() {
      measureCache.clear()
    },
    disposeResources() {
      measureCache.clear()
      for (const dispose of disposers) {
        try {
          dispose()
        } catch {
          /* ignore */
        }
      }
    },
    utils: {
      clamp,
      mix,
      ease,
      smooth,
      phase,
      text,
      pieces,
      line,
      rect,
      clip,
      arc,
      serif,
      sans,
      condensed,
      mono,
      script,
    },
  }
}

export const AtlasMotion: AtlasMotionEngineInstance = createAtlasMotionEngine()

;(globalThis as Record<string, unknown>).AtlasMotion = AtlasMotion
