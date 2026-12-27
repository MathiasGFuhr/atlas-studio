import {
  BoxGeometry, BufferGeometry, CanvasTexture, CatmullRomCurve3, Color, CylinderGeometry, ExtrudeGeometry, Group, LatheGeometry, Matrix4, Mesh, MeshBasicMaterial, MeshStandardMaterial,
  Quaternion, RepeatWrapping, Shape, SphereGeometry, SRGBColorSpace, TorusGeometry, TubeGeometry, Vector2, Vector3, type Material,
} from 'three'
import type { StageEntity } from '../../../../shared/atlasPreview/contracts'
import { instrumentOf, type InstrumentKind } from '../../../../shared/atlasPreview/instruments'

/** Modelos olham para +y, com z para cima, em metros. */
type P = [number, number, number]
const std = (color: string, roughness: number, metalness = 0) => new MeshStandardMaterial({ color, roughness, metalness })

export function createModels() {
  const materials: Material[] = [], textures: CanvasTexture[] = []
  const keep = <M extends Material>(m: M) => { materials.push(m); return m }
  const sphere = new SphereGeometry(1, 28, 20), box = new BoxGeometry(1, 1, 1)
  // Tronco e cabeça numa peça só: sem emendas, a luz desenha o corpo.
  const profile = [[0.001, 0.86], [0.12, 0.88], [0.165, 0.95], [0.152, 1.05], [0.158, 1.15], [0.18, 1.26], [0.192, 1.34], [0.182, 1.395], [0.135, 1.435], [0.075, 1.462], [0.056, 1.49], [0.001, 1.5]]
  const torso = new LatheGeometry(new CatmullRomCurve3(profile.map(([r, h]) => new Vector3(r, h, 0))).getPoints(44).map((p) => new Vector2(Math.max(0.001, p.x), p.y)), 40)
  const head = new SphereGeometry(1, 44, 32), shape = head.attributes.position
  for (let i = 0; i < shape.count; i++) {
    const x = shape.getX(i), y = -shape.getZ(i), h = shape.getY(i), chin = Math.max(0, -h)
    shape.setXYZ(i, x * (1 - 0.42 * chin ** 1.6), y * (1 - 0.3 * chin) + 0.14 * chin, h)
  }
  head.computeVertexNormals()
  const shared = new Set<BufferGeometry>([sphere, box, torso, head])
  const skins = ['#a9795c', '#8a5a40', '#c39878', '#6f4732'].map((c) => keep(std(c, 0.58)))
  const hairs = ['#17110e', '#2a1b13', '#0e0c0c'].map((c) => keep(std(c, 0.72)))
  const tops = ['#2b3038', '#3b2c26', '#26302b', '#38343c', '#4a4038'].map((c) => keep(std(c, 0.9)))
  const pants = ['#20242c', '#1a1a1c', '#2c3546'].map((c) => keep(std(c, 0.94)))
  const leather = keep(std('#2a1a12', 0.5)), black = keep(std('#141315', 0.55)), chrome = keep(std('#c9ccd0', 0.22, 1)), brass = keep(std('#c89b48', 0.28, 1))
  const wood = keep(std('#9a5a26', 0.38)), darkWood = keep(std('#3b2114', 0.5)), skinHead = keep(std('#e8e2d4', 0.6)), shell = keep(std('#5a1714', 0.28, 0.1))
  const sunburst = keep(std('#ffffff', 0.32))
  sunburst.map = paint(128, 128, (c) => {
    const g = c.createRadialGradient(64, 64, 8, 64, 64, 64)
    g.addColorStop(0, '#d8943f'); g.addColorStop(0.55, '#a4581f'); g.addColorStop(1, '#2b130a'); c.fillStyle = g; c.fillRect(0, 0, 128, 128)
  })
  const keyboard = keep(std('#ffffff', 0.4))
  keyboard.map = paint(512, 64, (c) => {
    c.fillStyle = '#efebe2'; c.fillRect(0, 0, 512, 64); c.fillStyle = '#8b867e'
    for (let i = 0; i < 36; i++) c.fillRect(i * 14.2, 0, 1.4, 64)
    c.fillStyle = '#121113'; for (let i = 0; i < 36; i++) if (![2, 6].includes(i % 7)) c.fillRect(i * 14.2 + 9.6, 0, 8, 38)
  })

  function paint(w: number, h: number, draw: (c: CanvasRenderingContext2D) => void) {
    const canvas = document.createElement('canvas'); canvas.width = w; canvas.height = h
    draw(canvas.getContext('2d')!)
    const t = new CanvasTexture(canvas); t.colorSpace = SRGBColorSpace; textures.push(t); return t
  }
  function put(g: Group, geometry: BufferGeometry, material: Material, at: P, scale: P = [1, 1, 1], rotate: P = [0, 0, 0]) {
    const m = new Mesh(geometry, material); m.position.set(...at); m.scale.set(...scale); m.rotation.set(...rotate)
    m.castShadow = m.receiveShadow = true; g.add(m); return m
  }
  const ball = (g: Group, m: Material, at: P, r: P) => put(g, sphere, m, at, r)
  /** Cilindro entre dois pontos. */
  function rod(g: Group, m: Material, a: P, b: P, ra: number, rb = ra) {
    const from = new Vector3(...a), way = new Vector3(...b).sub(from)
    const mesh = put(g, new CylinderGeometry(rb, ra, way.length(), 18), m, [0, 0, 0])
    mesh.position.copy(from).addScaledVector(way, 0.5)
    mesh.quaternion.copy(new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), way.normalize()))
    return mesh
  }
  function limb(g: Group, m: Material, a: P, b: P, c: P, r: P) {
    rod(g, m, a, b, r[0], r[1]); rod(g, m, b, c, r[1], r[2]); ball(g, m, a, [r[0], r[0], r[0]]); ball(g, m, b, [r[1], r[1], r[1]])
  }
  const drum = (g: Group, at: P, r: number, h: number, m: Material, rotate: P = [Math.PI / 2, 0, 0]) => {
    const d = new Group(); d.position.set(...at); d.rotation.set(...rotate)
    put(d, new CylinderGeometry(r, r, h, 36), m, [0, 0, 0]); for (const s of [1, -1]) { put(d, new CylinderGeometry(r * 0.97, r * 0.97, 0.01, 36), skinHead, [0, (s * h) / 2, 0]); put(d, new TorusGeometry(r, 0.011, 8, 36), chrome, [0, (s * h) / 2, 0], [1, 1, 1], [Math.PI / 2, 0, 0]) }
    g.add(d)
  }
  const cymbal = (g: Group, at: P, r: number, tilt = 0.15) => {
    rod(g, chrome, [at[0], at[1], 0.02], at, 0.012)
    put(g, new CylinderGeometry(0.03, r, 0.03, 40), brass, at, [1, 1, 1], [Math.PI / 2 + tilt, 0, 0])
  }

  function fretted(g: Group, electric: boolean) {
    const s = new Shape(), w = electric ? 0.8 : 1
    s.moveTo(0, -0.24); s.bezierCurveTo(0.27 * w, -0.25, 0.23 * w, -0.02, 0.13 * w, 0.02); s.bezierCurveTo(0.1 * w, 0.06, 0.2 * w, 0.2, 0.05, 0.23); s.lineTo(-0.05, 0.23)
    s.bezierCurveTo(-0.2 * w, 0.2, -0.1 * w, 0.06, -0.13 * w, 0.02); s.bezierCurveTo(-0.23 * w, -0.02, -0.27 * w, -0.25, 0, -0.24)
    const depth = electric ? 0.045 : 0.1
    const body = new ExtrudeGeometry(s, { depth, bevelEnabled: true, bevelSize: 0.008, bevelThickness: 0.008, bevelSegments: 3, curveSegments: 20 })
    const uv = body.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 1.9 + 0.5, uv.getY(i) * 1.9 + 0.5)
    const o = new Group()
    put(o, body, electric ? shell : sunburst, [0, 0, 0])
    if (!electric) put(o, new CylinderGeometry(0.048, 0.048, 0.004, 28), black, [0, 0.07, depth + 0.009], [1, 1, 1], [Math.PI / 2, 0, 0])
    put(o, box, darkWood, [0, 0.42, depth], [0.05, 0.6, 0.024]); put(o, box, darkWood, [0, 0.78, depth - 0.01], [0.08, 0.16, 0.02]); put(o, box, black, [0, -0.11, depth + 0.012], [0.12, 0.025, 0.012])
    for (const x of [-0.05, 0.05]) for (const y of [0.73, 0.78, 0.83]) ball(o, chrome, [x, y, depth - 0.01], [0.012, 0.012, 0.012])
    // Corpo à frente da barriga, braço para a mão esquerda de quem toca.
    const tilt = 0.3, up = new Vector3(-Math.cos(tilt), 0, Math.sin(tilt)), face = new Vector3(0, 1, 0)
    o.setRotationFromMatrix(new Matrix4().makeBasis(up.clone().cross(face), up, face)); o.position.set(0.1, 0.12, 1.02); g.add(o)
  }

  function person(seed: number, instrument: InstrumentKind, sings: boolean, crowd = false) {
    const g = new Group(), pick = <T,>(list: T[], salt: number) => list[(seed >>> salt) % list.length]
    const skin = pick(skins, 1), hair = pick(hairs, 3), top = pick(tops, 5), leg = pick(pants, 7)
    const seated = instrument === 'drums' || instrument === 'percussion', down = seated ? -0.34 : 0
    const z = (v: number) => v + down
    for (const s of [-1, 1]) {
      const knee: P = seated ? [s * 0.2, 0.4, 0.52] : [s * 0.115, 0.03, 0.5], foot: P = seated ? [s * 0.21, 0.42, 0.09] : [s * 0.125, 0, 0.09]
      limb(g, leg, [s * 0.095, 0, z(0.93)], knee, foot, [0.09, 0.066, 0.05])
      ball(g, leather, [foot[0], foot[1] + 0.055, 0.045], [0.05, 0.135, 0.05])
    }
    ball(g, leg, [0, 0, z(0.95)], [0.17, 0.12, 0.13])
    put(g, torso, top, [0, 0, z(0)], [1, 1, 0.64], [Math.PI / 2, 0, 0])
    rod(g, skin, [0, 0, z(1.44)], [0, 0.015, z(1.58)], 0.056, 0.052)
    // Cabeça de manequim: volume de rosto sem fingir uma identidade.
    put(g, head, skin, [0, 0.018, z(1.635)], [0.079, 0.119, 0.097], [Math.PI / 2, 0, 0])
    ball(g, skin, [0, 0.112, z(1.622)], [0.012, 0.017, 0.024]); for (const s of [-1, 1]) ball(g, skin, [s * 0.077, 0.012, z(1.635)], [0.012, 0.02, 0.03]);
    put(g, new SphereGeometry(1, 40, 24, 0, Math.PI * 2, 0, Math.PI * 0.54), hair, [0, 0.008, z(1.655)], [0.087, 0.106, 0.106], [Math.PI / 2 + 0.5, 0, 0])
    const arms: Record<string, [P, P, P, P]> = {
      rest: [[-0.26, -0.03, 1.12], [-0.24, 0.07, 0.88], [0.26, -0.03, 1.12], [0.24, 0.07, 0.88]],
      mic: [[-0.28, 0.02, 1.12], [-0.2, 0.2, 0.98], [0.27, 0.12, 1.15], [0.04, 0.33, 1.36]],
      strum: [[-0.29, 0.05, 1.1], [-0.38, 0.26, 1.15], [0.31, 0.04, 1.14], [0.12, 0.28, 1.05]],
      play: [[-0.27, 0.06, 1.1], [-0.2, 0.36, 1.03], [0.27, 0.06, 1.1], [0.2, 0.36, 1.03]],
      squeeze: [[-0.33, 0.06, 1.14], [-0.31, 0.27, 1.16], [0.33, 0.06, 1.14], [0.31, 0.27, 1.16]],
      bow: [[-0.27, 0.14, 1.28], [-0.27, 0.38, 1.46], [0.32, 0.12, 1.24], [0.1, 0.3, 1.42]],
      up: [[-0.29, 0.06, 1.42], [-0.22, 0.12, 1.76], [0.29, 0.06, 1.42], [0.22, 0.12, 1.76]],
    }
    const pose = arms[instrument === 'guitar' || instrument === 'electric' ? 'strum' : instrument === 'accordion' ? 'squeeze' : instrument === 'violin' ? 'bow' : instrument ? 'play' : sings ? 'mic' : crowd && seed % 3 === 0 ? 'up' : 'rest']
    for (const [s, elbow, wrist] of [[-1, pose[0], pose[1]], [1, pose[2], pose[3]]] as const) {
      const e: P = [elbow[0], elbow[1], z(elbow[2])], w: P = [wrist[0], wrist[1], z(wrist[2])]
      limb(g, top, [s * 0.168, 0, z(1.363)], e, w, [0.062, 0.05, 0.036]); ball(g, skin, w, [0.034, 0.045, 0.04])
    }
    if (instrument === 'guitar' || instrument === 'electric') fretted(g, instrument === 'electric')
    else if (instrument) gear(g, instrument)
    return g
  }

  function gear(g: Group, kind: Exclude<InstrumentKind, null>) {
    if (kind === 'guitar' || kind === 'electric') { fretted(g, kind === 'electric'); return }
    if (kind === 'accordion') {
      for (const s of [-1, 1]) put(g, box, shell, [s * 0.2, 0.22, 1.18], [0.11, 0.19, 0.4])
      put(g, box, black, [0, 0.22, 1.18], [0.3, 0.155, 0.34])
      for (let i = 0; i < 9; i++) put(g, box, i % 2 ? black : leather, [-0.13 + i * 0.0325, 0.22, 1.18], [0.026, i % 2 ? 0.16 : 0.185, i % 2 ? 0.35 : 0.385])
      put(g, box, keyboard, [0.262, 0.27, 1.18], [0.36, 0.09, 0.02], [0, Math.PI / 2, 0]); for (const s of [-1, 1]) rod(g, leather, [s * 0.14, 0.1, 1.36], [s * 0.13, -0.1, 1.4], 0.014)
    } else if (kind === 'keys') {
      put(g, box, black, [0, 0.5, 0.93], [1.3, 0.34, 0.1]); put(g, new BoxGeometry(1.2, 0.16, 0.012), keyboard, [0, 0.42, 0.985])
      for (const y of [0.38, 0.62]) for (const s of [-1, 1]) rod(g, black, [s * 0.42, y, 0.02], [-s * 0.42, y, 0.88], 0.018)
    } else if (kind === 'drums') {
      drum(g, [0, 0.85, 0.3], 0.28, 0.42, shell, [0, 0, 0]); drum(g, [-0.19, 0.72, 0.78], 0.15, 0.2, shell, [Math.PI / 2 - 0.3, 0, 0]); drum(g, [0.19, 0.72, 0.78], 0.165, 0.22, shell, [Math.PI / 2 - 0.3, 0, 0])
      drum(g, [0.52, 0.42, 0.42], 0.2, 0.4, shell); drum(g, [-0.34, 0.42, 0.62], 0.175, 0.13, chrome); rod(g, chrome, [-0.34, 0.42, 0], [-0.34, 0.42, 0.55], 0.014)
      for (const [x, y] of [[0.4, 0.3], [0.65, 0.35], [0.52, 0.6]]) rod(g, chrome, [x, y, 0], [x, y, 0.4], 0.01)
      cymbal(g, [-0.68, 0.5, 0.88], 0.18, 0); cymbal(g, [-0.62, 0.98, 1.22], 0.23); cymbal(g, [0.66, 0.9, 1.16], 0.25)
      put(g, new CylinderGeometry(0.17, 0.17, 0.09, 28), black, [0, 0, 0.47], [1, 1, 1], [Math.PI / 2, 0, 0]); rod(g, chrome, [0, 0, 0], [0, 0, 0.44], 0.022)
      for (const s of [-1, 1]) rod(g, wood, [s * 0.2, 0.36, 0.7], [s * 0.1, 0.66, 0.86], 0.008)
    } else if (kind === 'percussion') {
      for (const s of [-1, 1]) { rod(g, wood, [s * 0.19, 0.5, 0.02], [s * 0.19, 0.5, 0.42], 0.1, 0.165); rod(g, wood, [s * 0.19, 0.5, 0.42], [s * 0.19, 0.5, 0.74], 0.165, 0.14); put(g, new CylinderGeometry(0.142, 0.142, 0.02, 30), skinHead, [s * 0.19, 0.5, 0.75], [1, 1, 1], [Math.PI / 2, 0, 0]) }
      put(g, box, darkWood, [0, -0.02, 0.27], [0.34, 0.32, 0.54])
    } else if (kind === 'violin') {
      ball(g, wood, [-0.13, 0.17, 1.46], [0.09, 0.15, 0.028]); rod(g, darkWood, [-0.17, 0.28, 1.47], [-0.29, 0.52, 1.5], 0.013); rod(g, black, [0.16, 0.3, 1.42], [-0.42, 0.24, 1.53], 0.005)
    } else {
      const path = new CatmullRomCurve3(([[0, 0.12, 1.55], [0.02, 0.24, 1.46], [0.06, 0.25, 1.1], [0.09, 0.26, 0.9], [0.13, 0.38, 0.88], [0.14, 0.42, 1.06]] as P[]).map((p) => new Vector3(...p)))
      put(g, new TubeGeometry(path, 50, 0.026, 14), brass, [0, 0, 0]); put(g, new CylinderGeometry(0.08, 0.028, 0.14, 28, 1, true), brass, [0.14, 0.43, 1.12], [1, 1, 1], [Math.PI / 2, 0, 0])
    }
  }

  function prop(name: string, height: number) {
    const g = new Group(), n = name.toLowerCase()
    if (/micro|mic\b/.test(n)) {
      put(g, new CylinderGeometry(0.14, 0.15, 0.025, 36), black, [0, 0, 0.013], [1, 1, 1], [Math.PI / 2, 0, 0]); rod(g, chrome, [0, 0, 0.02], [0, 0, height - 0.12], 0.011)
      rod(g, black, [0, 0, height - 0.13], [0, 0.07, height - 0.02], 0.017, 0.022); ball(g, chrome, [0, 0.085, height], [0.033, 0.033, 0.033]); return g
    }
    if (/caixa|amplific|retorno|monitor|alto-falante|speaker/.test(n)) {
      put(g, box, black, [0, 0, height / 2], [height * 0.8, height * 0.5, height])
      put(g, new CylinderGeometry(height * 0.27, height * 0.27, 0.02, 32), leather, [0, height * 0.255, height * 0.42]); put(g, new TorusGeometry(height * 0.27, 0.012, 8, 40), chrome, [0, height * 0.262, height * 0.42], [1, 1, 1], [Math.PI / 2, 0, 0]); return g
    }
    if (/cadeira|banco|banqueta|sof[aá]|stool/.test(n)) {
      const top = Math.min(height, 0.75); put(g, new CylinderGeometry(0.19, 0.18, 0.05, 32), darkWood, [0, 0, top], [1, 1, 1], [Math.PI / 2, 0, 0])
      for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) rod(g, darkWood, [x * 0.2, y * 0.2, 0], [x * 0.12, y * 0.12, top], 0.018); return g
    }
    put(g, box, darkWood, [0, 0, height / 2], [height * 0.8, height * 0.55, height * 0.96]); for (const s of [-1, 1]) put(g, box, chrome, [s * height * 0.4, 0, height / 2], [0.02, height * 0.56, height]); return g
  }

  function build(entity: StageEntity): Group {
    let seed = 7; for (const c of entity.id + entity.name) seed = (Math.imul(seed, 31) + c.charCodeAt(0)) >>> 0
    const g = new Group(), tall = entity.height / 1.75
    if (entity.kind === 'prop') g.add(prop(entity.name, entity.height))
    else if (entity.kind === 'instrument') {
      const kind = instrumentOf(entity.name)
      if (kind) gear(g, kind); else g.add(prop('', entity.height))
    } else if (entity.kind === 'audience') {
      // Um item "Plateia" representa um grupo; quem ocupa o ponto exato é o do meio.
      for (let row = -1; row <= 1; row++) for (let col = -3; col <= 3; col++) {
        const s = (Math.imul(seed + row * 97 + col * 13, 2654435761) >>> 0), one = person(s, null, false, true)
        const nudge = row || col ? 0.16 : 0
        one.position.set(col * 0.62 + ((s % 100) / 100 - 0.5) * nudge, row * 0.75 + (((s >>> 8) % 100) / 100 - 0.5) * nudge, 0)
        one.scale.setScalar(tall * (0.95 + ((s >>> 16) % 10) / 100)); g.add(one)
      }
    } else { const one = person(seed, entity.kind === 'musician' ? instrumentOf(entity.name) : null, entity.kind === 'singer'); one.scale.setScalar(tall); g.add(one) }
    return g
  }

  const deck = keep(new MeshStandardMaterial({ color: '#ffffff', roughness: 0.46, metalness: 0.04 }))
  deck.map = paint(1024, 1024, (c) => {
    let s = 5; const r = () => ((s = (s * 16807) % 2147483647) / 2147483647)
    for (let i = 0; i < 8; i++) {
      const base = new Color('#5a3b27').offsetHSL(0, (r() - 0.5) * 0.06, (r() - 0.5) * 0.045)
      c.fillStyle = `#${base.getHexString()}`; c.fillRect(i * 128, 0, 128, 1024)
      for (let k = 0; k < 90; k++) { c.fillStyle = `rgba(${r() > 0.5 ? '20,10,5' : '150,105,70'},${r() * 0.1})`; c.fillRect(i * 128 + r() * 126, 0, 1 + r() * 2, 1024) }
      c.fillStyle = 'rgba(10,5,3,.75)'; c.fillRect(i * 128, 0, 2.5, 1024); c.fillRect(i * 128, r() * 1024, 128, 2.5)
    }
  })
  deck.map.wrapS = deck.map.wrapT = RepeatWrapping; deck.map.anisotropy = 8
  const drape = keep(new MeshStandardMaterial({ color: '#2b1614', roughness: 0.95 })), hall = keep(new MeshBasicMaterial({ color: '#0a0808' }))
  return {
    build, rod, black, chrome, deck, drape, hall,
    /** Só o que é do modelo; formas comuns e materiais são reaproveitados. */
    clear(g: Group) { g.traverse((o) => { if (o instanceof Mesh && !shared.has(o.geometry)) o.geometry.dispose() }); g.clear() },
    dispose() { shared.forEach((x) => x.dispose()); materials.forEach((m) => m.dispose()); textures.forEach((t) => t.dispose()) },
  }
}
