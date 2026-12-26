import {
  ACESFilmicToneMapping, AdditiveBlending, Color, ConeGeometry, DoubleSide, Fog, Group, HemisphereLight, Mesh, MeshBasicMaterial, PCFShadowMap, PerspectiveCamera,
  PlaneGeometry, PMREMGenerator, Scene, ShaderMaterial, SphereGeometry, SpotLight, Vector3, WebGLRenderer,
} from 'three'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import type { StageCamera, StageLayout } from '../../../../shared/atlasPreview/contracts'
import { createModels } from './stageModels'

export interface StageScene {
  setLayout: (layout: StageLayout) => void
  /** Desenha o que a câmera enxerga no canvas indicado, na resolução dele. */
  render: (camera: StageCamera, canvas: HTMLCanvasElement) => void
  dispose: () => void
}
const RIG = 5.4

/**
 * Palco 3D nas mesmas coordenadas e com a mesma projeção do guia enviado ao Flow. Um só renderizador serve
 * o visor e todas as miniaturas, e só desenha quando algo muda: nada roda em segundo plano.
 */
export function createStageScene(onLost: () => void): StageScene {
  const renderer = new WebGLRenderer({ antialias: true, powerPreference: 'high-performance' })
  renderer.toneMapping = ACESFilmicToneMapping; renderer.toneMappingExposure = 1.15
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = PCFShadowMap; renderer.shadowMap.autoUpdate = false
  const lost = (e: Event) => { e.preventDefault(); onLost() }
  renderer.domElement.addEventListener('webglcontextlost', lost)
  const scene = new Scene(); scene.background = new Color('#070606'); scene.fog = new Fog('#070606', 16, 46)
  const pmrem = new PMREMGenerator(renderer), room = new RoomEnvironment(), env = pmrem.fromScene(room, 0.04)
  scene.environment = env.texture; scene.environmentIntensity = 0.32; room.dispose(); pmrem.dispose()
  scene.add(new HemisphereLight('#b9c4d6', '#2a1a12', 0.35))
  const models = createModels(), lens = new PerspectiveCamera(48, 16 / 9, 0.05, 220); lens.up.set(0, 0, 1)

  const spots = [
    { color: '#ffe2bd', power: 420, angle: 0.62, shadow: true }, { color: '#ffd0a0', power: 150, angle: 0.7, shadow: false },
    { color: '#ff9a55', power: 210, angle: 0.5, shadow: false }, { color: '#7fa6ff', power: 230, angle: 0.5, shadow: false },
  ].map(({ color, power, angle, shadow }) => {
    const light = new SpotLight(color, power, 0, angle, 0.65, 2)
    if (shadow) { light.castShadow = true; light.shadow.mapSize.set(2048, 2048); light.shadow.bias = -0.0004; light.shadow.normalBias = 0.035; light.shadow.radius = 4; light.shadow.camera.near = 1 }
    scene.add(light, light.target); return light
  })
  const beam = new ShaderMaterial({
    transparent: true, depthWrite: false, blending: AdditiveBlending, side: DoubleSide, uniforms: { tint: { value: new Color('#ffb070') } },
    vertexShader: 'varying float h;varying vec3 n;varying vec3 v;void main(){h=uv.y;vec4 p=modelViewMatrix*vec4(position,1.);n=normalize(normalMatrix*normal);v=normalize(-p.xyz);gl_Position=projectionMatrix*p;}',
    fragmentShader: 'uniform vec3 tint;varying float h;varying vec3 n;varying vec3 v;void main(){float edge=pow(abs(dot(normalize(n),normalize(v))),2.2);gl_FragColor=vec4(tint,edge*pow(h,1.7)*.16);}',
  })
  const coolBeam = beam.clone(); coolBeam.uniforms.tint.value = new Color('#7fa0ff')
  const bulb = new MeshBasicMaterial({ color: '#fff0d8' }), bulbShape = new SphereGeometry(0.075, 16, 12)

  const room3d = new Group(), cast = new Group(); scene.add(room3d, cast)
  const bodies = new Map<string, { key: string; group: Group }>()
  let size = ''

  function buildRoom({ width, depth }: StageLayout) {
    models.clear(room3d)
    const add = (geometry: PlaneGeometry | ConeGeometry | SphereGeometry, material: Mesh['material'], x: number, y: number, z: number) => { const m = new Mesh(geometry, material); m.position.set(x, y, z); room3d.add(m); return m }
    const deck = new PlaneGeometry(width, depth), uv = deck.attributes.uv
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * width / 1.4, uv.getY(i) * depth / 1.4)
    add(deck, models.deck, 0, 0, 0).receiveShadow = true
    add(new PlaneGeometry(200, 200), models.hall, 0, 0, -0.02)
    // Cortina com pregas. Uma face só: de trás do palco ela não tapa a visão.
    const drape = (length: number, x: number, y: number, turn: number) => {
      const g = new PlaneGeometry(length, 6.4, Math.ceil(length * 14), 1), p = g.attributes.position
      for (let i = 0; i < p.count; i++) p.setZ(i, Math.sin(p.getX(i) * 11) * 0.07 + Math.sin(p.getX(i) * 4.3) * 0.05)
      g.rotateX(Math.PI / 2); g.rotateZ(turn); g.computeVertexNormals()
      add(g, models.drape, x, y, 3.2).receiveShadow = true
    }
    const back = depth / 2
    drape(width + 0.6, 0, back, 0)
    for (const s of [-1, 1]) drape(depth * 0.4, s * (width / 2 + 0.25), back - depth * 0.2, s === 1 ? -Math.PI / 2 : Math.PI / 2)
    const truss = (y: number) => {
      const half = width / 2 + 0.2, r = 0.16
      for (const [dy, dz] of [[-r, -r], [r, -r], [r, r], [-r, r]]) models.rod(room3d, models.chrome, [-half, y + dy, RIG + dz], [half, y + dy, RIG + dz], 0.022)
      for (let x = -half, k = 0; x < half - 0.3; x += 0.45, k++) for (const dy of [-r, r]) models.rod(room3d, models.chrome, [x, y + dy, RIG + (k % 2 ? r : -r)], [Math.min(half, x + 0.45), y + dy, RIG + (k % 2 ? -r : r)], 0.011)
    }
    const rear = back - 0.9, front = Math.max(-back + 0.5, -4.5); truss(rear); truss(front)
    // A estrutura fica fora da sombra do refletor principal: sem listras no chão.
    room3d.traverse((o) => { o.castShadow = false })
    const lamps = Math.max(4, Math.min(12, Math.round(width / 1.7)))
    for (let i = 0; i < lamps; i++) {
      const x = -width / 2 + 0.6 + (i * (width - 1.2)) / (lamps - 1), from = new Vector3(x, rear, RIG - 0.42), to = new Vector3(x * 0.45, rear - 4.2, 0)
      const way = to.clone().sub(from), nose = from.clone().addScaledVector(way.clone().normalize(), 0.16)
      models.rod(room3d, models.black, [from.x, from.y, from.z], [nose.x, nose.y, nose.z], 0.09, 0.12)
      models.rod(room3d, models.black, [x, rear, RIG - 0.16], [x, rear, RIG - 0.4], 0.018)
      add(bulbShape, bulb, nose.x, nose.y, nose.z)
      const cone = add(new ConeGeometry(0.75, way.length(), 40, 1, true), i % 2 ? coolBeam : beam, 0, 0, 0)
      cone.position.copy(nose).addScaledVector(way, 0.5); cone.quaternion.setFromUnitVectors(new Vector3(0, 1, 0), way.clone().normalize().negate())
    }
    const aim = (i: number, from: [number, number, number], to: [number, number, number]) => { spots[i].position.set(...from); spots[i].target.position.set(...to) }
    aim(0, [-2.2, front - 1.5, RIG + 1.4], [0, 1, 0.9]); aim(1, [4.5, front, RIG], [0, 1.5, 1]); aim(2, [-width * 0.36, rear, RIG], [0.6, 0, 1]); aim(3, [width * 0.36, rear, RIG], [-0.6, 0, 1])
  }

  return {
    setLayout(layout) {
      const nextSize = `${layout.width}x${layout.depth}`
      if (nextSize !== size) { size = nextSize; buildRoom(layout) }
      const seen = new Set<string>()
      for (const e of layout.entities) {
        seen.add(e.id)
        const key = `${e.kind}|${e.name}|${e.height}`
        let body = bodies.get(e.id)
        if (body?.key !== key) {
          if (body) { models.clear(body.group); cast.remove(body.group) }
          body = { key, group: models.build(e) }; bodies.set(e.id, body); cast.add(body.group)
        }
        body.group.position.set(e.position.x, e.position.y, e.position.z); body.group.rotation.z = (-e.rotation * Math.PI) / 180
      }
      for (const [id, body] of bodies) if (!seen.has(id)) { models.clear(body.group); cast.remove(body.group); bodies.delete(id) }
      renderer.shadowMap.needsUpdate = true
    },
    render(camera, canvas) {
      const { width, height } = canvas, context = canvas.getContext('2d')
      if (!width || !height || !context) return
      const target = renderer.domElement
      // Crescer o quadro interno é caro; diminuir não é preciso.
      if (target.width < width || target.height < height) renderer.setSize(Math.max(target.width, width), Math.max(target.height, height), false)
      renderer.setViewport(0, 0, width, height); renderer.setScissor(0, 0, width, height); renderer.setScissorTest(true)
      lens.fov = camera.fov; lens.aspect = width / height
      lens.position.set(camera.position.x, camera.position.y, camera.position.z)
      lens.lookAt(camera.target.x, camera.target.y, camera.target.z); lens.updateProjectionMatrix()
      renderer.render(scene, lens)
      context.drawImage(target, 0, target.height - height, width, height, 0, 0, width, height)
    },
    dispose() {
      renderer.domElement.removeEventListener('webglcontextlost', lost)
      for (const { group } of bodies.values()) models.clear(group)
      models.clear(room3d); models.dispose(); [beam, coolBeam, bulb].forEach((m) => m.dispose()); bulbShape.dispose(); env.dispose()
      spots.forEach((s) => s.dispose()); renderer.dispose(); renderer.forceContextLoss()
    },
  }
}
