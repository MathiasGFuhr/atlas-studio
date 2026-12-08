/**
 * Composição do ato final da abertura, com o logotipo VERDADEIRO.
 *
 * Função pura de tempo: `render(ctx, u)` desenha o quadro do instante `u`. É renderizada quadro a quadro para o filme, e
 * a interface usa `endCardLayout` para pôr o logo exatamente onde o último quadro o deixou.
 *
 * O filme "Mergulho" (scripts/cinematic/abertura) entra aqui em u = 1,15 s, com a marca já formada pelas partículas.
 *
 * Linha do tempo (u em segundos):
 *   0,00–0,25  seis quadros de silêncio: a linha de luz do flare do projetor, imóvel
 *   0,25       1ª nota da assinatura: a linha começa a se curvar na órbita
 *   0,25–1,13  4 notas (7 quadros entre elas): o A emerge, a forma de onda acende nota a nota
 *   1,15–1,90  ATLAS assenta (tracking e foco)
 *   1,60–2,30  STUDIO
 *   2,30–3,10  tagline "Toda música merece um filme."
 *   3,10–4,50  respiração final (o app assume a partir daqui)
 */

export type EndCardAssets = {
  /** `logo-lockup_alpha.png`: símbolo + ATLAS + STUDIO extraídos do arquivo oficial, fundo transparente. */
  lockup: CanvasImageSource & { width: number; height: number }
  /** Plate de fundo (opcional). Sem ele, usa o fundo procedural na paleta da marca. */
  plate?: (CanvasImageSource & { width: number; height: number }) | null
}

export type EndCardOptions = {
  tagline?: string
  /** Família da tagline; precisa estar carregada antes do 1º quadro. */
  taglineFont?: string
  /** Desliga o pó em suspensão (movimento reduzido). */
  reducedMotion?: boolean
  /** Desenha só o ambiente (plate, pó, vinheta): é o fundo da Sala de Estreia, idêntico ao do último quadro. */
  ambientOnly?: boolean
}

export const END_CARD_DURATION = 4.5
export const SIGNATURE_START = 0.25
export const SIGNATURE_STEP = 7 / 24

/** Faixas do lockup oficial (568×369 px); arquivos ampliados mantêm a proporção e são reescalados por K(). */
const LOCKUP = { w: 568, h: 369, symbol: [0, 238], atlas: [238, 339], studio: [339, 369] } as const
/** Órbita do logo no espaço do lockup (ajustada à arte oficial). */
const ORBIT = { cx: 296, cy: 130, rx: 186, ry: 58, rot: (-14 * Math.PI) / 180 }
/** Centro da forma de onda dentro do A, no espaço do lockup. */
const WAVE = { x: 288, y: 146 }

const C = {
  night: '#050404',
  app: '#0f0d0d',
  glow: '255, 90, 54',
  glowHi: '255, 158, 130',
  ivory: '255, 240, 233',
  ember: '229, 67, 31',
}

const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v))
const ramp = (u: number, a: number, b: number) => clamp((u - a) / (b - a))
const ease = (x: number) => 1 - Math.pow(1 - x, 3)
const easeInOut = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2)

function mulberry32(seed: number) {
  return () => {
    seed |= 0
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

type Dust = { x: number; y: number; r: number; a: number; vx: number; vy: number; tw: number }

/**
 * Geometria do lockup e da tagline no quadro (pura). O app usa a mesma função para posicionar o logo de interface
 * exatamente sobre o logo do último quadro do vídeo, e a troca vídeo → interface fica invisível.
 */
export function endCardLayout(w: number, h: number) {
  const portrait = h > w
  const lockH = portrait ? w * 0.52 : h * 0.4
  const s = lockH / LOCKUP.h
  const lockW = LOCKUP.w * s
  const tagSize = Math.max(14, portrait ? w * 0.062 : h * 0.042)
  const gap = tagSize * 1.35
  const blockH = lockH + gap + tagSize
  const top = h / 2 - blockH / 2 - (portrait ? 0 : h * 0.02)
  return { s, x: w / 2 - lockW / 2, y: top, lockW, lockH, tagSize, tagY: top + lockH + gap + tagSize * 0.8 }
}

export function createEndCard(assets: EndCardAssets, options: EndCardOptions = {}) {
  const tagline = options.tagline ?? 'Toda música merece um filme.'
  const taglineFont = options.taglineFont ?? '"Instrument Serif", "Times New Roman", serif'
  const rand = mulberry32(20261201)
  const dust: Dust[] = Array.from({ length: 90 }, () => ({
    x: rand(),
    y: rand(),
    r: 0.4 + rand() * 1.6,
    a: 0.08 + rand() * 0.35,
    vx: (rand() - 0.5) * 0.004,
    vy: -0.002 - rand() * 0.006,
    tw: rand() * Math.PI * 2,
  }))

  /** Escala do arquivo do lockup em relação ao oficial de 568 px (aceita a versão ampliada sem mudar a geometria). */
  const K = () => assets.lockup.width / LOCKUP.w

  let scratch: HTMLCanvasElement | OffscreenCanvas | null = null
  function scratchCtx(w: number, h: number) {
    if (!scratch || scratch.width !== w || scratch.height !== h) {
      scratch = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h })
    }
    const c = scratch.getContext('2d') as CanvasRenderingContext2D
    c.setTransform(1, 0, 0, 1, 0, 0)
    c.globalCompositeOperation = 'source-over'
    c.globalAlpha = 1
    c.filter = 'none'
    c.clearRect(0, 0, w, h)
    return c
  }

  const layout = endCardLayout

  function background(ctx: CanvasRenderingContext2D, w: number, h: number, u: number) {
    ctx.fillStyle = C.night
    ctx.fillRect(0, 0, w, h)
    if (assets.plate) {
      const p = assets.plate
      const sc = Math.max(w / p.width, h / p.height)
      ctx.drawImage(p, (w - p.width * sc) / 2, (h - p.height * sc) / 2, p.width * sc, p.height * sc)
    } else {
      const g = ctx.createRadialGradient(w / 2, h * 1.08, 0, w / 2, h * 1.08, h * 0.95)
      g.addColorStop(0, `rgba(${C.glow}, 0.22)`)
      g.addColorStop(0.45, `rgba(${C.glow}, 0.06)`)
      g.addColorStop(1, 'rgba(0,0,0,0)')
      ctx.fillStyle = g
      ctx.fillRect(0, 0, w, h)
      const e = ctx.createRadialGradient(w * 0.5, -h * 0.1, 0, w * 0.5, -h * 0.1, h * 0.8)
      e.addColorStop(0, `rgba(${C.ember}, 0.06)`)
      e.addColorStop(1, 'rgba(0,0,0,0)')
      ctx.fillStyle = e
      ctx.fillRect(0, 0, w, h)
    }
    // brilho de fundo que "respira" com a assinatura
    const bloom = ramp(u, 0.25, 1.4) * (1 - 0.25 * ramp(u, 2.2, 4.5))
    if (bloom > 0) {
      const L = layout(w, h)
      const g = ctx.createRadialGradient(w / 2, L.y + L.lockH * 0.42, 0, w / 2, L.y + L.lockH * 0.42, L.lockW * 0.9)
      g.addColorStop(0, `rgba(${C.glow}, ${0.13 * bloom})`)
      g.addColorStop(1, 'rgba(0,0,0,0)')
      ctx.fillStyle = g
      ctx.fillRect(0, 0, w, h)
    }
  }

  function drawDust(ctx: CanvasRenderingContext2D, w: number, h: number, u: number) {
    if (options.reducedMotion) return
    ctx.save()
    ctx.globalCompositeOperation = 'lighter'
    const t = 19.5 + u
    for (const d of dust) {
      const x = (((d.x + d.vx * t) % 1) + 1) % 1
      const y = (((d.y + d.vy * t) % 1) + 1) % 1
      const a = d.a * (0.6 + 0.4 * Math.sin(d.tw + t * 1.3))
      ctx.fillStyle = `rgba(${C.ivory}, ${a * 0.55})`
      ctx.beginPath()
      ctx.arc(x * w, y * h, d.r * (h / 1080), 0, Math.PI * 2)
      ctx.fill()
    }
    ctx.restore()
  }

  function vignette(ctx: CanvasRenderingContext2D, w: number, h: number) {
    const v = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.35, w / 2, h / 2, Math.max(w, h) * 0.75)
    v.addColorStop(0, 'rgba(5,4,4,0)')
    v.addColorStop(1, 'rgba(5,4,4,0.85)')
    ctx.fillStyle = v
    ctx.fillRect(0, 0, w, h)
  }

  /** Ponto da linha → órbita: k=0 linha horizontal, k=1 elipse do logo. */
  function orbitPoint(theta: number, k: number, L: ReturnType<typeof layout>, w: number) {
    const ex = ORBIT.rx * Math.cos(theta)
    const ey = ORBIT.ry * Math.sin(theta)
    const rx = ex * Math.cos(ORBIT.rot) - ey * Math.sin(ORBIT.rot)
    const ry = ex * Math.sin(ORBIT.rot) + ey * Math.cos(ORBIT.rot)
    const ox = L.x + (ORBIT.cx + rx) * L.s
    const oy = L.y + (ORBIT.cy + ry) * L.s
    // linha: atravessa o quadro na altura do centro da órbita
    const lx = w / 2 + (theta / Math.PI - 1) * -w * 0.62
    const ly = L.y + ORBIT.cy * L.s
    return [lx + (ox - lx) * k, ly + (oy - ly) * k] as const
  }

  function drawLightTrace(ctx: CanvasRenderingContext2D, w: number, h: number, u: number) {
    const L = layout(w, h)
    const morph = easeInOut(ramp(u, SIGNATURE_START, SIGNATURE_START + 0.85))
    const fade = 1 - ramp(u, 1.05, 1.6)
    if (fade <= 0) return
    const intensity = fade
    ctx.save()
    ctx.globalCompositeOperation = 'lighter'
    ctx.lineCap = 'round'
    const steps = 160
    for (const [width, alpha, col] of [
      [14, 0.06, C.glow],
      [6, 0.18, C.glowHi],
      [2.2, 0.7, C.ivory],
    ] as const) {
      ctx.beginPath()
      for (let i = 0; i <= steps; i++) {
        const theta = (i / steps) * Math.PI * 2
        const [x, y] = orbitPoint(theta, morph, L, w)
        if (i === 0) ctx.moveTo(x, y)
        else ctx.lineTo(x, y)
      }
      ctx.strokeStyle = `rgba(${col}, ${alpha * intensity})`
      ctx.lineWidth = width * (h / 1080) * (1 - 0.4 * morph)
      ctx.stroke()
    }
    ctx.restore()
  }

  function drawBand(
    ctx: CanvasRenderingContext2D,
    band: readonly [number, number],
    L: ReturnType<typeof layout>,
    alpha: number,
    opts: { scaleX?: number; blur?: number; dy?: number } = {},
  ) {
    if (alpha <= 0) return
    const [y0, y1] = band
    const sx = opts.scaleX ?? 1
    const dw = LOCKUP.w * L.s * sx
    const dh = (y1 - y0) * L.s
    const dx = L.x + (LOCKUP.w * L.s - dw) / 2
    const dy = L.y + y0 * L.s + (opts.dy ?? 0)
    ctx.save()
    ctx.globalAlpha = alpha
    if (opts.blur && opts.blur > 0.05) ctx.filter = `blur(${opts.blur}px)`
    ctx.drawImage(assets.lockup, 0, y0 * K(), LOCKUP.w * K(), (y1 - y0) * K(), dx, dy, dw, dh)
    ctx.restore()
  }

  function drawSymbol(ctx: CanvasRenderingContext2D, w: number, h: number, u: number) {
    const L = layout(w, h)
    const reveal = ease(ramp(u, SIGNATURE_START + 0.05, SIGNATURE_START + 1.05))
    if (reveal <= 0) return
    // revelação por varredura de luz da esquerda para a direita, acompanhando a órbita
    const sc = scratchCtx(w, h)
    const bx = L.x
    const bw = LOCKUP.w * L.s
    sc.drawImage(assets.lockup, 0, 0, LOCKUP.w * K(), LOCKUP.symbol[1] * K(), L.x, L.y, bw, LOCKUP.symbol[1] * L.s)
    sc.globalCompositeOperation = 'destination-in'
    const edge = bx - bw * 0.25 + reveal * bw * 1.5
    const g = sc.createLinearGradient(edge - bw * 0.35, 0, edge, 0)
    g.addColorStop(0, 'rgba(0,0,0,1)')
    g.addColorStop(1, 'rgba(0,0,0,0)')
    sc.fillStyle = g
    sc.fillRect(0, 0, w, h)
    ctx.save()
    ctx.globalAlpha = 0.35 + 0.65 * reveal
    ctx.drawImage(sc.canvas as CanvasImageSource, 0, 0)
    ctx.restore()

    // brilho na frente de revelação + flash suave da última nota
    const lastNote = SIGNATURE_START + 3 * SIGNATURE_STEP
    const flash = Math.exp(-Math.max(0, u - lastNote) * 3.2) * ramp(u, lastNote - 0.04, lastNote)
    if (flash > 0.01) {
      ctx.save()
      ctx.globalCompositeOperation = 'lighter'
      ctx.globalAlpha = 0.35 * flash
      ctx.filter = `blur(${10 * (h / 1080)}px)`
      ctx.drawImage(assets.lockup, 0, 0, LOCKUP.w * K(), LOCKUP.symbol[1] * K(), L.x, L.y, bw, LOCKUP.symbol[1] * L.s)
      ctx.restore()
    }

    // forma de onda: um pulso de luz por nota
    ctx.save()
    ctx.globalCompositeOperation = 'lighter'
    for (let i = 0; i < 4; i++) {
      const t0 = SIGNATURE_START + i * SIGNATURE_STEP
      const p = u >= t0 ? Math.exp(-(u - t0) * 4.2) : 0
      if (p < 0.01) continue
      const x = L.x + WAVE.x * L.s
      const y = L.y + WAVE.y * L.s
      const r = (28 + i * 6) * L.s
      const g2 = ctx.createRadialGradient(x, y, 0, x, y, r)
      g2.addColorStop(0, `rgba(${C.ivory}, ${0.55 * p})`)
      g2.addColorStop(0.35, `rgba(${C.glowHi}, ${0.25 * p})`)
      g2.addColorStop(1, 'rgba(0,0,0,0)')
      ctx.fillStyle = g2
      ctx.fillRect(x - r, y - r, r * 2, r * 2)
    }
    ctx.restore()
  }

  function drawSheen(ctx: CanvasRenderingContext2D, w: number, h: number, u: number) {
    const k = ramp(u, 1.55, 2.45)
    if (k <= 0 || k >= 1) return
    const L = layout(w, h)
    const sc = scratchCtx(w, h)
    sc.drawImage(assets.lockup, 0, LOCKUP.atlas[0] * K(), LOCKUP.w * K(), (LOCKUP.atlas[1] - LOCKUP.atlas[0]) * K(), L.x, L.y + LOCKUP.atlas[0] * L.s, L.lockW, (LOCKUP.atlas[1] - LOCKUP.atlas[0]) * L.s)
    sc.globalCompositeOperation = 'source-in'
    const cx = L.x - L.lockW * 0.2 + easeInOut(k) * L.lockW * 1.4
    const g = sc.createLinearGradient(cx - L.lockW * 0.12, L.y, cx + L.lockW * 0.12, L.y + L.lockH)
    g.addColorStop(0, 'rgba(255,240,233,0)')
    g.addColorStop(0.5, 'rgba(255,240,233,0.55)')
    g.addColorStop(1, 'rgba(255,240,233,0)')
    sc.fillStyle = g
    sc.fillRect(0, 0, w, h)
    ctx.save()
    ctx.globalCompositeOperation = 'lighter'
    ctx.drawImage(sc.canvas as CanvasImageSource, 0, 0)
    ctx.restore()
  }

  function drawTagline(ctx: CanvasRenderingContext2D, w: number, h: number, u: number) {
    const k = ease(ramp(u, 2.3, 3.1))
    if (k <= 0) return
    const L = layout(w, h)
    ctx.save()
    ctx.globalAlpha = k * 0.92
    ctx.fillStyle = `rgb(${C.ivory})`
    ctx.font = `italic ${L.tagSize}px ${taglineFont}`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'alphabetic'
    if ('letterSpacing' in ctx) (ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = `${(0.02 * L.tagSize).toFixed(2)}px`
    ctx.shadowColor = 'rgba(0,0,0,0.8)'
    ctx.shadowBlur = 18 * (h / 1080)
    ctx.fillText(tagline, w / 2, L.tagY + (1 - k) * 10 * (h / 1080))
    ctx.restore()
  }

  /** Pó de luz que espirala e converge para a órbita enquanto as notas soam (o som virando forma). */
  const motes = Array.from({ length: 160 }, () => ({
    theta: rand() * Math.PI * 2,
    a0: rand() * Math.PI * 2,
    r0: 0.35 + rand() * 0.55,
    delay: rand() * 0.35,
    size: 0.6 + rand() * 1.8,
    spin: (rand() < 0.5 ? -1 : 1) * (1.6 + rand() * 1.4),
  }))

  function drawConverge(ctx: CanvasRenderingContext2D, w: number, h: number, u: number) {
    if (options.reducedMotion) return
    const L = layout(w, h)
    ctx.save()
    ctx.globalCompositeOperation = 'lighter'
    for (const m of motes) {
      const p = ease(ramp(u, SIGNATURE_START - 0.1 + m.delay, SIGNATURE_START + 0.85 + m.delay * 0.4))
      if (p <= 0 || p >= 1) continue
      const [tx, ty] = orbitPoint(m.theta, 1, L, w)
      const ang = m.a0 + (1 - p) * m.spin
      const rad = (1 - p) * m.r0 * Math.min(w, h)
      const x = tx + Math.cos(ang) * rad
      const y = ty + Math.sin(ang) * rad * 0.55
      const a = Math.sin(Math.PI * p) * 0.75
      const r = m.size * (h / 1080) * (1 + (1 - p) * 0.8)
      const g = ctx.createRadialGradient(x, y, 0, x, y, r * 4)
      g.addColorStop(0, `rgba(${C.ivory}, ${a})`)
      g.addColorStop(0.3, `rgba(${C.glowHi}, ${a * 0.45})`)
      g.addColorStop(1, 'rgba(0,0,0,0)')
      ctx.fillStyle = g
      ctx.fillRect(x - r * 4, y - r * 4, r * 8, r * 8)
    }
    ctx.restore()
  }

  /** Flare anamórfico que nasce na ponta da órbita na última nota da assinatura. */
  function drawFlare(ctx: CanvasRenderingContext2D, w: number, h: number, u: number) {
    const lastNote = SIGNATURE_START + 3 * SIGNATURE_STEP
    const k = ramp(u, lastNote - 0.08, lastNote) * Math.exp(-Math.max(0, u - lastNote) * 1.1)
    if (k < 0.01) return
    const L = layout(w, h)
    const x = L.x + 470 * L.s
    const y = L.y + 84 * L.s
    ctx.save()
    ctx.globalCompositeOperation = 'lighter'
    const span = w * (0.35 + 0.35 * k)
    for (const [th, a, col] of [
      [28, 0.10, C.glow],
      [7, 0.28, C.glowHi],
      [1.6, 0.85, C.ivory],
    ] as const) {
      const g = ctx.createLinearGradient(x - span, 0, x + span, 0)
      g.addColorStop(0, 'rgba(0,0,0,0)')
      g.addColorStop(0.5, `rgba(${col}, ${a * k})`)
      g.addColorStop(1, 'rgba(0,0,0,0)')
      ctx.fillStyle = g
      const t = th * (h / 1080)
      ctx.fillRect(x - span, y - t / 2, span * 2, t)
    }
    const bloom = ctx.createRadialGradient(x, y, 0, x, y, 60 * (h / 1080))
    bloom.addColorStop(0, `rgba(${C.ivory}, ${0.7 * k})`)
    bloom.addColorStop(1, 'rgba(0,0,0,0)')
    ctx.fillStyle = bloom
    ctx.fillRect(x - 60 * (h / 1080), y - 60 * (h / 1080), 120 * (h / 1080), 120 * (h / 1080))
    ctx.restore()
  }

  function render(ctx: CanvasRenderingContext2D, u: number) {
    const w = ctx.canvas.width
    const h = ctx.canvas.height
    const L = layout(w, h)
    ctx.save()
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    background(ctx, w, h, u)
    drawDust(ctx, w, h, u)
    if (options.ambientOnly) {
      vignette(ctx, w, h)
      ctx.restore()
      return
    }
    // Aproximação de câmera que assenta na posição final exata (onde a interface assume o logo).
    const push = options.reducedMotion ? 1 : 1 + 0.06 * (1 - ease(ramp(u, 0, END_CARD_DURATION)))
    const cx = w / 2
    const cy = L.y + L.lockH / 2
    ctx.translate(cx, cy)
    ctx.scale(push, push)
    ctx.translate(-cx, -cy)
    drawConverge(ctx, w, h, u)
    drawSymbol(ctx, w, h, u)
    drawLightTrace(ctx, w, h, u)
    drawFlare(ctx, w, h, u)
    const atlasK = ease(ramp(u, 1.15, 1.9))
    drawBand(ctx, LOCKUP.atlas, L, atlasK, { scaleX: 1.045 - 0.045 * atlasK, blur: (1 - atlasK) * 6 * (h / 1080) })
    drawSheen(ctx, w, h, u)
    const studioK = ease(ramp(u, 1.6, 2.3))
    drawBand(ctx, LOCKUP.studio, L, studioK, { scaleX: 1.08 - 0.08 * studioK })
    drawTagline(ctx, w, h, u)
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    vignette(ctx, w, h)
    ctx.restore()
  }

  /** Retângulo final do símbolo + wordmark (para a transição compartilhada com a tela de boas-vindas). */
  function lockupRect(w: number, h: number) {
    const L = layout(w, h)
    return { x: L.x, y: L.y, width: L.lockW, height: L.lockH }
  }

  return { render, lockupRect, duration: END_CARD_DURATION }
}
