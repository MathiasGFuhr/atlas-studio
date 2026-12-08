/**
 * Abertura do Atlas Studio: "Mergulho".
 *
 * Um único movimento de câmera, 13 s a 120 bpm (a batida cai a cada 0,5 s):
 *   0,0–2,0   uma faísca no escuro; cada batida levanta uma onda nas colunas de som
 *   2,0–4,0   mergulho rasante na cidade de colunas
 *   4,0–5,5   as colunas viram telas: túnel de clipes tocando
 *   5,5–8,0   a câmera entra numa tela, e na tela dentro dela, cada vez mais rápido
 *   8,0–8,5   tudo é sugado de volta para a faísca; silêncio
 *   8,5–10,5  explosão: cada partícula é um pixel da marca
 *   10,5–13   a marca trava na batida e entrega o último quadro para a interface
 *
 * Função pura do tempo: nenhum relógio real participa. Cada quadro soma vários instantes do obturador, e essa soma dá
 * desfoque de movimento, profundidade de campo, piso úmido e suavização de uma vez.
 */
'use strict'
;(() => {
  const DROP = 8.5
  const LOCK = 10.5
  const KICKS = [0.5, 1, 1.5, 2]

  const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x))
  const sm = (x, a, b) => {
    const k = clamp((x - a) / (b - a))
    return k * k * (3 - 2 * k)
  }
  const mix = (a, b, k) => a + (b - a) * k
  const rnd = (seed) => () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }

  // ---------- câmera ----------
  function mul(a, b) {
    const o = new Float32Array(16)
    for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k]
    return o
  }
  function persp(fov, asp, n, f, jx, jy) {
    const t = 1 / Math.tan(fov / 2)
    return new Float32Array([t / asp, 0, 0, 0, 0, t, 0, 0, jx, jy, (f + n) / (n - f), -1, 0, 0, (2 * f * n) / (n - f), 0])
  }
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
  const norm = (a) => {
    const l = Math.hypot(...a) || 1
    return a.map((v) => v / l)
  }
  function basis(eye, at, roll) {
    const f = norm(sub(at, eye))
    const r = norm(cross(f, [0, 1, 0]))
    const u = cross(r, f)
    const c = Math.cos(roll), s = Math.sin(roll)
    return { f, r: r.map((v, i) => v * c + u[i] * s), u: u.map((v, i) => v * c - r[i] * s) }
  }
  function viewM(eye, { f, r, u }) {
    return new Float32Array([r[0], u[0], -f[0], 0, r[1], u[1], -f[1], 0, r[2], u[2], -f[2], 0, -dot(r, eye), -dot(u, eye), dot(f, eye), 1])
  }
  const project = (vp, p) => {
    const c = [0, 1, 2, 3].map((i) => vp[i] * p[0] + vp[4 + i] * p[1] + vp[8 + i] * p[2] + vp[12 + i])
    return [c[0] / c[3], c[1] / c[3], c[3]]
  }
  /** Curva por pontos-chave com tangentes suaves (Hermite, tempos livres). */
  function track(keys) {
    const n = keys.length
    const d = (k) => (k <= 0 || k >= n - 1 ? 0 : (keys[k + 1][1] - keys[k - 1][1]) / (keys[k + 1][0] - keys[k - 1][0]))
    return (t) => {
      if (t <= keys[0][0]) return keys[0][1]
      if (t >= keys[n - 1][0]) return keys[n - 1][1]
      let i = 0
      while (t > keys[i + 1][0]) i++
      const [t0, a] = keys[i], [t1, b] = keys[i + 1]
      const h = t1 - t0, x = (t - t0) / h, x2 = x * x, x3 = x2 * x
      return (2 * x3 - 3 * x2 + 1) * a + (x3 - 2 * x2 + x) * h * d(i) + (-2 * x3 + 3 * x2) * b + (x3 - x2) * h * d(i + 1)
    }
  }
  const CAM = {
    x: track([[0, 0.5], [1.2, 1.1], [2, 0.4], [2.7, -1.0], [3.4, 0.9], [4, 0], [8, 0]]),
    y: track([[0, 0.42], [0.6, 0.85], [1.5, 1.7], [2.05, 2.5], [2.6, 0.85], [3.3, 0.95], [3.8, 1.9], [4.2, 2.6], [8, 2.6]]),
    z: track([[0, 1.9], [0.6, 3.1], [1.5, 5.0], [2.05, 6.2], [2.5, 1.0], [3, -14], [3.5, -32], [4, -51], [4.5, -67], [5, -81], [5.6, -95], [8, -104]]),
    ty: track([[0, 0.14], [1.5, 0.3], [2.05, 0.5], [2.6, 0.95], [3.4, 1.5], [4.1, 2.6], [8, 2.6]]),
    roll: track([[0, 0], [1.9, -0.04], [2.6, 0.3], [3.3, -0.34], [4, 0.12], [4.7, 0.75], [5.5, 1.35], [8, 1.5]]),
    fov: track([[0, 0.5], [1.9, 0.72], [2.6, 1.35], [4, 1.45], [4.4, 1.75], [5.5, 1.2], [8, 1.1]]),
  }
  const beatPulse = (t, d = 6) => Math.exp(-((t % 0.5) * d))
  const SHAKES = [[4, 0.05, 5], [DROP, 0.075, 3.2], [LOCK, 0.03, 6]]

  window.createFilm = function createFilm(canvas, media, opt) {
    const W = canvas.width, H = canvas.height, SUB = opt.sub, ASP = W / H
    const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, preserveDrawingBuffer: true, powerPreference: 'high-performance' })
    if (!gl.getExtension('EXT_color_buffer_float')) throw new Error('GPU sem alvo em ponto flutuante')
    const S = window.SHADERS

    const prog = (vs, fs) => {
      const p = gl.createProgram()
      for (const [type, name] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
        const s = gl.createShader(type)
        gl.shaderSource(s, S[name])
        gl.compileShader(s)
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(`${name}: ${gl.getShaderInfoLog(s)}`)
        gl.attachShader(p, s)
      }
      gl.linkProgram(p)
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(`${vs}/${fs}: ${gl.getProgramInfoLog(p)}`)
      const u = {}
      for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) {
        const a = gl.getActiveUniform(p, i)
        u[a.name.replace('[0]', '')] = { l: gl.getUniformLocation(p, a.name), t: a.type, n: a.size }
      }
      return { p, u }
    }
    const use = (pr, vals) => {
      gl.useProgram(pr.p)
      let unit = 0
      for (const [k, v] of Object.entries(vals)) {
        const u = pr.u[k]
        if (!u) continue
        if (u.t === gl.SAMPLER_2D || u.t === gl.SAMPLER_2D_ARRAY) {
          gl.activeTexture(gl.TEXTURE0 + unit)
          gl.bindTexture(u.t === gl.SAMPLER_2D ? gl.TEXTURE_2D : gl.TEXTURE_2D_ARRAY, v)
          gl.uniform1i(u.l, unit++)
        } else if (u.t === gl.FLOAT_MAT4) gl.uniformMatrix4fv(u.l, false, v)
        else if (u.t === gl.INT_VEC2) gl.uniform2i(u.l, ...v)
        else if (u.n > 1) gl.uniform1fv(u.l, v)
        else if (u.t === gl.FLOAT) gl.uniform1f(u.l, v)
        else gl[`uniform${v.length}f`](u.l, ...v)
      }
      gl.activeTexture(gl.TEXTURE0)
    }
    const P = {
      field: prog('FIELD_VS', 'FIELD_FS'), screen: prog('SCREEN_VS', 'SCREEN_FS'), streak: prog('STREAK_VS', 'STREAK_FS'), dust: prog('DUST_VS', 'DUST_FS'),
      spark: prog('QUAD_VS', 'SPARK_FS'), level: prog('LEVEL_VS', 'LEVEL_FS'), part: prog('PART_VS', 'PART_FS'), copy: prog('QUAD_VS', 'COPY_FS'),
      down: prog('QUAD_VS', 'DOWN_FS'), up: prog('QUAD_VS', 'UP_FS'), ana: prog('QUAD_VS', 'ANA_FS'), ray: prog('QUAD_VS', 'RAY_FS'), post: prog('QUAD_VS', 'POST_FS'),
    }
    const target = (w, h, depth) => {
      const tex = gl.createTexture()
      gl.bindTexture(gl.TEXTURE_2D, tex)
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA16F, w, h)
      for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v)
      const fb = gl.createFramebuffer()
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb)
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0)
      if (depth) {
        const rb = gl.createRenderbuffer()
        gl.bindRenderbuffer(gl.RENDERBUFFER, rb)
        gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h)
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, rb)
      }
      return { tex, fb, w, h }
    }
    const empty = gl.createVertexArray()
    const scene = target(W, H, true), acc = target(W, H, false)
    const pyr = Array.from({ length: 7 }, (_, i) => target(Math.max(2, W >> (i + 1)), Math.max(2, H >> (i + 1))))
    const pyrUp = pyr.slice(0, 6).map((t) => target(t.w, t.h))
    const anaA = target(W >> 2, H >> 2), anaB = target(W >> 2, H >> 2), ray = target(W >> 1, H >> 1)
    const full = (dst, pr, vals) => {
      gl.bindFramebuffer(gl.FRAMEBUFFER, dst ? dst.fb : null)
      gl.viewport(0, 0, dst ? dst.w : W, dst ? dst.h : H)
      gl.bindVertexArray(empty)
      use(pr, vals)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
    }

    // ---------- geometria ----------
    const attribs = (data, specs, divisor = 0) => {
      const b = gl.createBuffer()
      gl.bindBuffer(gl.ARRAY_BUFFER, b)
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW)
      const stride = specs.reduce((a, s) => a + s[1], 0) * 4
      let off = 0
      for (const [loc, size] of specs) {
        gl.enableVertexAttribArray(loc)
        gl.vertexAttribPointer(loc, size, gl.FLOAT, false, stride, off)
        gl.vertexAttribDivisor(loc, divisor)
        off += size * 4
      }
    }
    const vao = (fn) => {
      const v = gl.createVertexArray()
      gl.bindVertexArray(v)
      fn()
      return v
    }
    const cube = []
    for (const [n, u, v] of [[[0, 1, 0], [1, 0, 0], [0, 0, 1]], [[1, 0, 0], [0, 1, 0], [0, 0, 1]], [[-1, 0, 0], [0, 1, 0], [0, 0, 1]], [[0, 0, 1], [1, 0, 0], [0, 1, 0]], [[0, 0, -1], [1, 0, 0], [0, 1, 0]]]) {
      for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]]) {
        const p = [0, 1, 2].map((i) => (n[i] + u[i] * a + v[i] * b) / 2)
        cube.push(p[0], p[1] + 0.5, p[2], ...n)
      }
    }
    const boxVao = vao(() => attribs(cube, [[0, 3], [1, 3]]))
    const NX = 110, NZ = 230, NS = 300

    const R = rnd(20261207)
    const screens = []
    for (let i = 0; i < NS; i++) {
      const k = i / NS
      const a = i * 2.39996 + R() * 0.5
      const near = R()
      const rad = 3.6 + near * near * 7
      const z = -44 - k * 104 - R() * 1.2
      const size = 1.9 + R() * 1.7 + rad * 0.2
      const c = media.clips[Math.floor(R() * media.clips.length)]
      const yaw = -Math.cos(a) * (0.55 + R() * 0.35), pitch = Math.sin(a) * (0.5 + R() * 0.3)
      const rise = 2.9 + clamp((-44 - z) / 104) * 1.4 + R() * 0.2
      screens.push(Math.cos(a) * rad, 2.6 + Math.sin(a) * rad * 0.86, z, size, yaw, pitch, (R() - 0.5) * 0.3, R(), c.start, c.n, R(), rise)
    }
    const scrVao = vao(() => {
      attribs([-0.5, -0.5, 0.5, -0.5, -0.5, 0.5, 0.5, 0.5], [[0, 2]])
      attribs(screens, [[1, 4], [2, 4], [3, 4]], 1)
    })

    // ---------- texturas ----------
    const clipTex = gl.createTexture()
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, clipTex)
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 9, gl.SRGB8_ALPHA8, media.clipW, media.clipH, media.clipFrames.length)
    media.clipFrames.forEach((im, i) => gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, i, media.clipW, media.clipH, 1, gl.RGBA, gl.UNSIGNED_BYTE, im))
    gl.generateMipmap(gl.TEXTURE_2D_ARRAY)
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
    for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D_ARRAY, k, gl.CLAMP_TO_EDGE)
    const aniso = gl.getExtension('EXT_texture_filter_anisotropic')
    if (aniso) gl.texParameterf(gl.TEXTURE_2D_ARRAY, aniso.TEXTURE_MAX_ANISOTROPY_EXT, 8)

    const slot = () => {
      const t = gl.createTexture()
      gl.bindTexture(gl.TEXTURE_2D, t)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4))
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
      for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE)
      return { t, key: null }
    }
    const upload = (sl, key, im, srgb) => {
      sl.key = key
      gl.bindTexture(gl.TEXTURE_2D, sl.t)
      gl.texImage2D(gl.TEXTURE_2D, 0, srgb ? gl.SRGB8_ALPHA8 : gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, im)
      gl.generateMipmap(gl.TEXTURE_2D)
    }
    const levelTex = media.levels.map(slot), card = slot()

    // ---------- partículas: um ponto por pixel da marca ----------
    // Plano z=0 com altura 2 na distância D0, igual à tela: o alvo de cada ponto cai no pixel certo do cartão final.
    const FOV0 = 0.7, D0 = 1 / Math.tan(FOV0 / 2)
    const L = media.layout // { x, y, w, h } da marca, em frações do quadro
    const lk = media.lockup
    const pts = []
    const pr = rnd(99)
    for (let y = 0; y < lk.height; y++) {
      for (let x = 0; x < lk.width; x++) {
        const o = (y * lk.width + x) * 4
        const a = lk.data[o + 3] / 255
        if (a < 0.12 || pr() > 0.72) continue
        const fx = L.x + ((x + 0.5) / lk.width) * L.w, fy = L.y + ((y + 0.5) / lk.height) * L.h
        pts.push((fx * 2 - 1) * ASP, 1 - fy * 2, (lk.data[o] / 255) ** 2.2, (lk.data[o + 1] / 255) ** 2.2, (lk.data[o + 2] / 255) ** 2.2, a)
      }
    }
    const NP = pts.length / 6
    const partVao = vao(() => attribs(pts, [[0, 2], [1, 4]]))
    /** Centro do símbolo (o A com a órbita): origem da explosão. */
    const CEN = [0, 1 - (L.y + L.h * 0.33) * 2]

    // ---------- telas dentro de telas ----------
    const ZK = media.zoomKeys // [instante, nível]
    const last = media.levels.length - 1
    const zoomAt = (t) => {
      if (t <= ZK[0][0]) return -Math.pow((ZK[0][0] - t) / 0.75, 1.7) * 1.25
      for (let i = 0; i < ZK.length - 1; i++) {
        const [a, n] = ZK[i], [b, m] = ZK[i + 1]
        if (t < b) {
          const x = (t - a) / (b - a)
          // quase para na imagem e dispara para a próxima, chegando na batida
          return mix(n, m, x < 0.5 ? 0.16 * x : 0.08 + 0.92 * Math.pow((x - 0.5) / 0.5, 2.4))
        }
      }
      const [a, n] = ZK[ZK.length - 1]
      return n + 0.1 * (t - a) + 0.12 * Math.pow(clamp((t - a) / 0.5), 3)
    }
    const add = () => {
      gl.enable(gl.BLEND)
      gl.blendFunc(gl.ONE, gl.ONE)
    }
    function drawLevels(t, jx, jy, shake) {
      const Z = zoomAt(t)
      if (Z < -2.4) return
      const suck = Math.pow(clamp((t - 8) / 0.4), 2.2)
      if (suck >= 1) return
      const base = Math.min(last, Math.floor(Math.max(0, Z)))
      const f = Z - base
      const nx = media.levels[base].next
      // janela da câmera dentro do nível base: centro e meia-largura, em -1..1
      const w = Math.pow(nx.w, f)
      const g = Z < 0 ? 0 : (1 - w) / (1 - nx.w)
      let rx = (-nx.x * g) / w, ry = (-nx.y * g) / w, rs = (Z < 0 ? 1 : 1.07) / w
      const sc = 1 - suck
      const rollOf = (n) => (n >= last ? 0 : (n % 2 ? 1 : -1) * 0.035)
      const roll = (Z < 0 ? rollOf(0) - Z * 0.22 : mix(rollOf(base), rollOf(base + 1), clamp(f))) + suck * 2.4
      gl.disable(gl.DEPTH_TEST)
      gl.enable(gl.BLEND)
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
      gl.bindVertexArray(empty)
      for (let n = base; n <= Math.min(last, base + 3); n++) {
        const lv = media.levels[n]
        if (rs > 0.004) {
          use(P.level, {
            uRect: [(rx + shake[0]) * sc, (ry + shake[1]) * sc, rs * sc, rs * sc * (1 - suck * 0.3)], uRot: [Math.cos(roll), Math.sin(roll)], uAsp: ASP, uPad: 0.25, uJit: [jx, jy],
            uTex: levelTex[n].t, uGain: lv.gain * (1 + suck * 1.5), uFrame: Math.max(sm(rs, 1.02, 0.8), sm(t, 8, 8.1)), uProg: clamp(0.25 + (t - lv.t0) * 0.5),
          })
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
        }
        rx += lv.next.x * rs
        ry += lv.next.y * rs
        rs *= lv.next.w
      }
      gl.disable(gl.BLEND)
    }

    // ---------- um instante do obturador ----------
    function instant(t, q) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, scene.fb)
      gl.viewport(0, 0, W, H)
      gl.depthMask(true)
      gl.enable(gl.DEPTH_TEST)
      gl.disable(gl.BLEND)
      gl.clearColor(0, 0, 0, 1)
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
      const jx = ((q() - 0.5) * 2) / W, jy = ((q() - 0.5) * 2) / H
      let sh = 0
      for (const [at, amp, d] of SHAKES) if (t >= at) sh += amp * Math.exp(-(t - at) * d)
      if (t > 2 && t < 8) sh += 0.006 * beatPulse(t, 8)
      if (t > 7.5 && t < 8) sh += 0.03 * ((t - 7.5) / 0.5) ** 2
      const shake = [Math.sin(t * 61) * sh * 0.6 + Math.sin(t * 97 + 1) * sh * 0.4, Math.sin(t * 73 + 2) * sh * 0.7 + Math.sin(t * 113) * sh * 0.3]

      if (t < 8 && zoomAt(t) < 0.02) {
        const eye = [CAM.x(t) + shake[0], CAM.y(t) + shake[1], CAM.z(t)]
        const at = [mix(0, CAM.x(Math.min(t + 0.25, 5)) * 0.6, sm(t, 1.8, 2.6)), CAM.ty(t), mix(0, eye[2] - 9, sm(t, 1.7, 2.45))]
        const b = basis(eye, at, CAM.roll(t))
        // lente: abertura grande no começo, fechando no mergulho
        const focus = t < 2 ? Math.hypot(...sub(at, eye)) : mix(Math.hypot(...sub(at, eye)), 12, sm(t, 2, 2.4))
        const ap = mix(0.03, 0.012, sm(t, 1.2, 2.5)), an = q() * 6.283, ra = Math.sqrt(q()) * ap
        const ox = Math.cos(an) * ra, oy = Math.sin(an) * ra
        const e2 = eye.map((v, i) => v + b.r[i] * ox + b.u[i] * oy)
        const fov = CAM.fov(t) * (1 + 0.02 * beatPulse(t, 7) * sm(t, 2, 2.4))
        const tn = Math.tan(fov / 2)
        const vp = mul(persp(fov, ASP, 0.04, 260, jx - ox / (focus * tn * ASP), jy - oy / (focus * tn)), viewM(e2, b))
        if (t < 5) {
          gl.bindVertexArray(boxVao)
          const v = { uVP: vp, uEye: eye, uT: t, uKick: KICKS, uN: [NX, NZ], uGloss: Math.floor(q() * 997), uFade: sm(t, 0, 0.5) }
          for (const m of [-1, 1]) {
            use(P.field, { ...v, uMirror: m })
            gl.drawArraysInstanced(gl.TRIANGLES, 0, 30, NX * NZ)
          }
        }
        if (t > 2.8) {
          gl.bindVertexArray(scrVao)
          const v = { uVP: vp, uEye: eye, uT: t, uTex: clipTex, uFade: 1 }
          use(P.screen, { ...v, uPad: 0, uHalo: 0 })
          gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, NS)
          gl.depthMask(false)
          add()
          use(P.screen, { ...v, uPad: 0.14, uHalo: 1 })
          gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, NS)
          gl.bindVertexArray(boxVao)
          use(P.streak, { uVP: vp, uEye: eye, uT: t, uFade: sm(t, 3.2, 4.1) })
          gl.drawArraysInstanced(gl.TRIANGLES, 0, 30, 420)
        }
        gl.depthMask(false)
        add()
        gl.bindVertexArray(empty)
        use(P.dust, { uVP: vp, uEye: eye, uT: t, uPx: H / tn, uAmt: sm(t, 0.2, 1.2) * 0.9 })
        gl.drawArrays(gl.POINTS, 0, 2600)
        if (t < 2.7) {
          const pk = KICKS.reduce((a, k) => a + (t >= k ? Math.exp(-(t - k) * 5) : 0), 0)
          const s0 = project(vp, [0, 0.16 + 0.5 * sm(t, 0.4, 2), 0])
          if (s0[2] > 0.05) {
            gl.disable(gl.DEPTH_TEST)
            const size = ((0.1 + 0.16 * pk) * sm(t, 0.06, 0.4)) / Math.max(0.5, s0[2] * 0.62)
            use(P.spark, { uSpark: [s0[0], s0[1], Math.max(0.0005, size)], uRes: [W, H], uAmp: sm(t, 0.06, 0.35) * (0.7 + 1.3 * pk) * (1 - sm(t, 2.2, 2.7)), uLine: 0.12 + 0.9 * pk, uRing: 0, uRingA: 0 })
            gl.drawArrays(gl.TRIANGLES, 0, 3)
          }
        }
        gl.depthMask(true)
        gl.disable(gl.BLEND)
      }
      if (t > 4.2 && t < 8.45) drawLevels(t, jx, jy, t < 5.5 ? [0, 0] : shake)
      let core = [0, CEN[1]]
      if (t >= DROP && t < LOCK + 0.45) {
        const tau = t - DROP
        const k = sm(tau, 0.1, 1.9)
        const orbit = (1 - k) * 0.75
        const dist = D0 * mix(0.62, 1, sm(tau, 0, 1.9))
        const cy = mix(CEN[1], 0, k)
        const eye = [Math.sin(orbit) * dist + shake[0], cy + (1 - k) * 0.5 + shake[1], Math.cos(orbit) * dist]
        const b = basis(eye, [shake[0], cy + shake[1], 0], (1 - k) * -0.22)
        const an = q() * 6.283, ra = Math.sqrt(q()) * 0.012 * (1 - k), tn = Math.tan(FOV0 / 2)
        const ox = Math.cos(an) * ra, oy = Math.sin(an) * ra
        const e2 = eye.map((v, i) => v + b.r[i] * ox + b.u[i] * oy)
        const vp = mul(persp(FOV0, ASP, 0.02, 60, jx - ox / (dist * tn * ASP), jy - oy / (dist * tn)), viewM(e2, b))
        core = project(vp, [0, CEN[1], 0])
        add()
        gl.disable(gl.DEPTH_TEST)
        gl.bindVertexArray(partVao)
        use(P.part, { uVP: vp, uTau: tau, uPx: H / tn, uPush: media.push, uCen: CEN, uFade: 1 - sm(t, LOCK, LOCK + 0.4) })
        gl.drawArrays(gl.POINTS, 0, NP)
        gl.disable(gl.BLEND)
      }
      if (t >= 8 && t < DROP + 2.6) {
        // a faísca volta, agora no centro da marca
        const pre = t < DROP, tau = t - DROP
        const amp = pre ? sm(t, 8.15, 8.4) * (0.55 + 0.45 * Math.sin(t * 70)) : 1.7 * Math.exp(-tau * 3.4)
        const size = pre ? mix(0.22, 0.05, sm(t, 8.2, 8.48)) : 0.12 + 0.55 * Math.exp(-tau * 6)
                add()
        gl.disable(gl.DEPTH_TEST)
        gl.bindVertexArray(empty)
        use(P.spark, {
          uSpark: pre ? [shake[0] * 0.5, shake[1] * 0.5, size] : [core[0], core[1], size], uRes: [W, H], uAmp: amp, uLine: pre ? 0.05 : 0.3 + 2.4 * Math.exp(-tau * 1.6),
          uRing: pre ? 0 : 3.4 * (1 - Math.exp(-tau * 1.9)), uRingA: pre ? 0 : Math.exp(-tau * 2.3) * 1.5,
        })
        gl.drawArrays(gl.TRIANGLES, 0, 3)
        gl.disable(gl.BLEND)
      }
    }

    // ---------- um quadro ----------
    async function render(t) {
      const q = rnd(Math.round(t * 1e5) + 5)
      if (t > 4.1 && t < 8.5) {
        const base = Math.min(last, Math.max(0, Math.floor(zoomAt(t))))
        for (let n = base; n <= Math.min(last, base + 3); n++) {
          const lv = media.levels[n]
          const i = clamp(Math.floor((t - lv.t0) * 24 * lv.speed), 0, lv.count - 1)
          if (levelTex[n].key !== i) upload(levelTex[n], i, await lv.frame(i), true)
        }
      }
      const cardK = t >= LOCK ? 1 : 0
      if (cardK) {
        const i = Math.min(media.cardCount - 1, Math.round((t - LOCK) * opt.fps))
        if (card.key !== i) upload(card, i, await media.cardFrame(i), false)
      }
      const calm = t > LOCK + 0.5
      const n = calm ? 1 : SUB
      const shutter = (t > 2 && t < 5 ? 0.6 : 0.75) / opt.fps
      gl.bindFramebuffer(gl.FRAMEBUFFER, acc.fb)
      gl.clearColor(0, 0, 0, 1)
      gl.clear(gl.COLOR_BUFFER_BIT)
      for (let s = 0; s < n; s++) {
        instant(Math.max(0, t + ((s + q()) / n - 0.5) * shutter), q)
        gl.disable(gl.DEPTH_TEST)
        add()
        full(acc, P.copy, { uA: scene.tex, uK: 1 / n })
        gl.disable(gl.BLEND)
      }
      gl.disable(gl.DEPTH_TEST)
      let src = acc
      pyr.forEach((d, i) => {
        full(d, P.down, { uA: src.tex, uPxl: [1 / src.w, 1 / src.h], uFirst: i === 0 ? 1 : 0 })
        src = d
      })
      let up = pyr[6]
      for (let i = 5; i >= 0; i--) {
        full(pyrUp[i], P.up, { uA: up.tex, uB: pyr[i].tex, uPxl: [1 / up.w, 1 / up.h], uK: 0.92 })
        up = pyrUp[i]
      }
      full(anaA, P.ana, { uA: pyr[1].tex, uPx: 1.6 / anaA.w, uFirst: 1 })
      full(anaB, P.ana, { uA: anaA.tex, uPx: 5.5 / anaA.w, uFirst: 0 })
      full(anaA, P.ana, { uA: anaB.tex, uPx: 13 / anaA.w, uFirst: 0 })
      const tau = t - DROP
      const hit = (at, d) => (t >= at ? Math.exp(-(t - at) * d) : 0)
      const rayK = t < 8 ? 0.35 * sm(t, 2, 3) : tau < 0 ? 0.5 : 0.55 * Math.exp(-tau * 1.2) + 1.2 * (t >= LOCK ? hit(LOCK, 3) : sm(t, LOCK - 0.35, LOCK))
      const zoomCA = t > 5.5 && t < 8 ? 0.012 * beatPulse(t, 8) + 0.03 * clamp((t - 7.5) / 0.5) ** 2 : 0
      full(ray, P.ray, { uA: pyr[0].tex, uC: [0.5, t < 8 ? 0.5 : mix(0.5, CEN[1] * 0.5 + 0.5, sm(tau, 0.1, 1.9))], uLen: t < 8 ? 0.5 : 0.8, uSeed: q() })
      full(null, P.post, {
        uA: acc.tex, uBloom: up.tex, uAna: anaA.tex, uRay: ray.tex, uCard: card.t,
        uCA: calm ? 0 : 0.006 + 0.03 * hit(4, 5) + 0.05 * hit(DROP, 3) + zoomCA,
        uGrain: mix(0.022, 0, sm(t, LOCK, LOCK + 0.6)), uSeed: q(), uBloomK: 0.16, uAnaK: t < 8 ? 0.3 : 0.5, uRayK: rayK, uCardK: cardK,
        uLayer: 1 - sm(t, LOCK + 0.1, LOCK + 0.9), uFlashC: [0.5, t < LOCK ? 0.5 : CEN[1] * 0.5 + 0.5], uFlash: 1.6 * hit(DROP, 12) + (t < LOCK + 1.2 ? 1.15 * hit(LOCK, 13) : 0) + 0.05 * hit(4, 16), uIn: sm(t, 0, 0.35), uVig: t < LOCK ? 1 : 0,
      })
    }
    return { render, gl, W, H, particles: NP }
  }
})()
