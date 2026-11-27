import { describe, expect, it } from 'vitest'
import {
  AtlasMotion,
  ATLAS_MOTION_GENRES,
  createAtlasMotionEngine,
  createMotionCatalogRegistry,
  defaultPropertiesForModel,
  DuplicateMotionModelError,
  ensureAllMotionPacksLoaded,
  ensureMotionModelLoaded,
  InvalidMotionModelError,
  motionCatalog,
  motionModelMetaById,
  normalizeMotionProperties,
  parseMotionPresetJson,
  registerMotionPack,
  serializeMotionPresetJson,
  validateMotionModelId,
  type AtlasMotionModelMeta,
  type MotionCanvas2DContext,
  type MotionCanvasLike,
} from './index'

class MockPath2D {
  readonly d: string
  constructor(d = '') {
    this.d = d
  }
  rect() {}
  addPath() {}
}

if (typeof (globalThis as Record<string, unknown>).Path2D === 'undefined') {
  ;(globalThis as Record<string, unknown>).Path2D = MockPath2D
}

function createRecordingCanvas(width = 1920, height = 1080): {
  canvas: MotionCanvasLike
  ctx: MotionCanvas2DContext
  ops: string[]
  texts: string[]
} {
  const ops: string[] = []
  const texts: string[] = []
  const canvasObj: MotionCanvasLike = {
    width,
    height,
    getContext() {
      return ctx
    },
  }
  const gradient = {
    addColorStop(_offset: number, _color: string) {},
  }
  const stateStack: Array<{ alpha: number; font: string }> = []
  const ctx: MotionCanvas2DContext = {
    get canvas() {
      return canvasObj
    },
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    fillStyle: '#fff',
    strokeStyle: '#fff',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    font: '400 100px Georgia, serif',
    textAlign: 'left',
    textBaseline: 'middle',
    filter: 'none',
    save() {
      stateStack.push({ alpha: this.globalAlpha, font: this.font })
    },
    restore() {
      const prev = stateStack.pop()
      if (prev) {
        this.globalAlpha = prev.alpha
        this.font = prev.font
      }
    },
    setTransform() {},
    transform() {},
    scale() {},
    rotate() {},
    translate() {},
    clearRect(x, y, w, h) {
      ops.push(`clear:${x},${y},${w},${h}`)
    },
    fillRect(x, y, w, h) {
      ops.push(`fillRect:${Math.round(x)},${Math.round(y)},${Math.round(w)},${Math.round(h)}:${String(this.fillStyle)}:${this.globalAlpha.toFixed(3)}`)
    },
    strokeRect(x, y, w, h) {
      ops.push(`strokeRect:${Math.round(x)},${Math.round(y)},${Math.round(w)},${Math.round(h)}:${String(this.strokeStyle)}:${this.globalAlpha.toFixed(3)}`)
    },
    beginPath() {},
    closePath() {},
    moveTo() {},
    lineTo() {},
    arc() {},
    ellipse() {},
    rect() {},
    clip() {},
    fill() {
      ops.push(`fill:${String(this.fillStyle)}:${this.globalAlpha.toFixed(3)}`)
    },
    stroke() {
      ops.push(`stroke:${String(this.strokeStyle)}:${this.globalAlpha.toFixed(3)}`)
    },
    setLineDash() {},
    fillText(text, x, y) {
      texts.push(text)
      ops.push(`fillText:${text}@${Math.round(x)},${Math.round(y)}:${String(this.fillStyle)}:${this.globalAlpha.toFixed(3)}`)
    },
    strokeText(text, x, y) {
      texts.push(text)
      ops.push(`strokeText:${text}@${Math.round(x)},${Math.round(y)}:${String(this.strokeStyle)}:${this.globalAlpha.toFixed(3)}`)
    },
    measureText(text) {
      const match = /(\d+(?:\.\d+)?)px/.exec(this.font)
      const px = match ? Number(match[1]) : 32
      return { width: Array.from(text).length * px * 0.52 }
    },
    drawImage(_img, ...args) {
      ops.push(`drawImage:${args.map((n) => Math.round(n)).join(',')}:${this.globalAlpha.toFixed(3)}`)
    },
    getImageData(_sx, _sy, sw, sh) {
      const data = new Uint8ClampedArray(Math.max(1, sw) * Math.max(1, sh) * 4)
      // Fill deterministic alpha samples so particle sampler in premium.js produces samples
      for (let i = 3; i < data.length; i += 16) data[i] = 255
      return { data, width: sw, height: sh }
    },
    createLinearGradient() {
      return gradient
    },
    createRadialGradient() {
      return gradient
    },
  }
  return { canvas: canvasObj, ctx, ops, texts }
}

describe('AtlasMotion catalog & lazy-loaded engine', () => {
  it('preserva integralmente os 338 modelos, gêneros e identificadores sem carregar todos no boot', () => {
    expect(motionCatalog.size()).toBe(338)
    const counts = motionCatalog.genreCounts()
    expect(counts).toEqual({
      Todos: 338,
      Gospel: 100,
      Country: 40,
      Rock: 41,
      Geral: 157,
    })
    for (const genre of ATLAS_MOTION_GENRES) {
      expect(motionCatalog.filter({ genre })).toHaveLength(counts[genre])
    }
    const kinds = motionCatalog.kindCounts()
    expect(kinds.Abertura + kinds.Encerramento + kinds.Créditos).toBe(338)
    expect(kinds.Abertura).toBeGreaterThan(250)
    expect(kinds.Encerramento).toBeGreaterThan(40)
    expect(kinds.Créditos).toBeGreaterThanOrEqual(7)

    // Lazy-loading: zero renderizadores carregados antes da demanda
    expect(AtlasMotion.models.length).toBe(0)
  })

  it('carrega pacotes sob demanda e depois valida todos os 338 renderizadores sem erro', async () => {
    const isolated = createAtlasMotionEngine({
      strictDuplicates: true,
      createCanvas: (w, h) => createRecordingCanvas(w, h).canvas,
    })
    expect(isolated.models.length).toBe(0)

    const loadedSingle = await ensureMotionModelLoaded('V10G01', isolated)
    expect(loadedSingle).toBe(true)
    expect(isolated.hasModel('V10G01')).toBe(true)
    // Carregou apenas o pacote Sacred Motion X (58 modelos), não os 338
    expect(isolated.models.length).toBe(58)

    await ensureAllMotionPacksLoaded(isolated)
    expect(isolated.models.length).toBe(338)

    // Cada modelo do catálogo deve bater com o motor carregado e renderizar sem exceção
    for (const meta of motionCatalog.list()) {
      const model = isolated.getModel(meta.id)
      expect(model, `Modelo ausente: ${meta.id}`).toBeDefined()
      expect(model!.genre).toBe(meta.genre)
      expect(model!.kind).toBe(meta.kind)

      const recStart = createRecordingCanvas(640, 360)
      isolated.renderAt(recStart.ctx, meta.id, meta.options, 0)
      // Em t=0 o quadro deve ser apenas clearRect (100% transparente)
      expect(recStart.ops).toEqual(['clear:0,0,640,360'])

      const recMid = createRecordingCanvas(640, 360)
      const dur = meta.options.duration ?? 7
      isolated.renderAt(recMid.ctx, meta.id, meta.options, dur * 0.55)
      expect(recMid.ops.length).toBeGreaterThan(1)

      const recEnd = createRecordingCanvas(640, 360)
      isolated.renderAt(recEnd.ctx, meta.id, meta.options, dur)
      expect(recEnd.ops).toEqual(['clear:0,0,640,360'])
    }

    isolated.disposeResources()
  })

  it('garante determinismo absoluto ao navegar manualmente sem depender de reprodução anterior', async () => {
    const engine = createAtlasMotionEngine({
      createCanvas: (w, h) => createRecordingCanvas(w, h).canvas,
    })
    await ensureMotionModelLoaded('G01', engine)
    await ensureMotionModelLoaded('V9N09', engine)

    const props = {
      title: 'Graça Soberana',
      artist: 'ARTISTA TESTE',
      credit: 'CLIPE OFICIAL',
      titleColor: '#ffeedd',
      accent: '#33ccaa',
      duration: 8,
    }

    // Render direto em t = 3.42s sem nunca ter renderizado quadros anteriores
    const direct = createRecordingCanvas(1920, 1080)
    engine.renderAt(direct.ctx, 'G01', props, 3.42)

    // Render após sequência arbitrária de seeks (7.1s -> 0.5s -> 5.9s -> 3.42s)
    const afterScrub = createRecordingCanvas(1920, 1080)
    engine.renderAt(afterScrub.ctx, 'G01', props, 7.1)
    engine.renderAt(afterScrub.ctx, 'G01', props, 0.5)
    engine.renderAt(afterScrub.ctx, 'G01', props, 5.9)
    afterScrub.ops.length = 0
    engine.renderAt(afterScrub.ctx, 'G01', props, 3.42)

    expect(afterScrub.ops).toEqual(direct.ops)

    // Controle de elementos gráficos preserva textos quando showGraphics=false
    const noGfx = createRecordingCanvas(1920, 1080)
    engine.renderAt(noGfx.ctx, 'G01', { ...props, showGraphics: false }, 3.42)
    expect(noGfx.texts.join(' ')).toContain('Graça Soberana')
    expect(noGfx.ops.some((op) => op.startsWith('stroke:'))).toBe(false)

    engine.disposeResources()
  })

  it('serializa e restaura presets JSON v5 e suporta expansão acima de 1.000 modelos com prevenção de duplicatas', () => {
    expect(validateMotionModelId('V10G58')).toBe(true)
    expect(validateMotionModelId('')).toBe(false)
    expect(validateMotionModelId('bad id spaces')).toBe(false)

    const meta = motionModelMetaById('XG01')!
    const defaults = defaultPropertiesForModel(meta.options)
    const custom = normalizeMotionProperties(
      { title: 'A Cruz Me Sustentou', accent: '#33bbff', scale: 1.25, x: -120, y: 40 },
      defaults,
    )
    const json = serializeMotionPresetJson({
      templateId: 'XG01',
      name: 'Meu Preset Gospel',
      properties: custom,
    })
    const parsed = parseMotionPresetJson(json, motionModelMetaById)
    expect(parsed.templateId).toBe('XG01')
    expect(parsed.name).toBe('Meu Preset Gospel')
    expect(parsed.properties).toMatchObject({
      title: 'A Cruz Me Sustentou',
      accent: '#33bbff',
      scale: 1.25,
      x: -120,
      y: 40,
    })

    // Registro escalável para > 1.000 modelos + prevenção de duplicatas
    const scalableRegistry = createMotionCatalogRegistry(motionCatalog.list())
    const syntheticModels: AtlasMotionModelMeta[] = Array.from({ length: 700 }, (_, idx) => ({
      id: `EXT_${String(idx + 1).padStart(4, '0')}`,
      name: `Modelo Expansão ${idx + 1}`,
      genre: ATLAS_MOTION_GENRES[idx % 4],
      category: 'Expansão Futura',
      kind: idx % 5 === 0 ? 'Encerramento' : 'Abertura',
      description: 'Modelo sintético para validação de escala acima de 1.000 itens.',
      collection: 'Pack 1000+',
      motionFamily: `ExtFamily ${idx + 1}`,
      options: { title: `Título ${idx + 1}`, duration: 6 },
    }))

    const res = scalableRegistry.registerMany(syntheticModels, { strictDuplicates: true })
    expect(res.added).toBe(700)
    expect(scalableRegistry.size()).toBe(1038)

    // Prevenção de duplicata em modo estrito e modo tolerante
    expect(() =>
      scalableRegistry.registerMany([syntheticModels[0]], { strictDuplicates: true }),
    ).toThrow(DuplicateMotionModelError)
    const nonStrict = scalableRegistry.registerMany([syntheticModels[0]], { strictDuplicates: false })
    expect(nonStrict).toEqual({ added: 0, skipped: ['EXT_0001'] })

    expect(() =>
      scalableRegistry.registerMany(
        [{ ...syntheticModels[0], id: 'invalido com espaco' }],
        { strictDuplicates: true },
      ),
    ).toThrow(InvalidMotionModelError)

    // registerMotionPack API pública sem alterar o núcleo
    const extPackRes = registerMotionPack(
      {
        packId: 'test-pack-empty',
        version: '1.0.0',
        label: 'Test Pack',
        modelIds: [],
        load: async () => undefined,
      },
      [],
    )
    expect(extPackRes.added).toBe(0)
  })
})
