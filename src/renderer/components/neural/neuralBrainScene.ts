import {
  ACESFilmicToneMapping, AdditiveBlending, AmbientLight, Box3, BufferAttribute, BufferGeometry,
  CanvasTexture, CatmullRomCurve3, Color, DirectionalLight, Float32BufferAttribute, Group,
  HemisphereLight, Line, LineBasicMaterial, LineSegments, Mesh, MeshPhysicalMaterial, PerspectiveCamera,
  Points, PointsMaterial, Raycaster, Scene, Sprite, SpriteMaterial, SRGBColorSpace, Vector2, Vector3, WebGLRenderer,
} from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js'
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js'
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js'
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { PMREMGenerator } from 'three'
import type { NeuralGraphSnapshot } from '../../../shared/neural/contracts'
import type { AnatomyPart } from './brainAnatomy'

const amber = new Color('#f5a13a')
const jade = new Color('#60d7a8')
const cream = new Color('#fff1c3')
const memoryColor = (kind: string) => kind === 'candidate' ? amber : jade
const vertex = (positions: Float32Array, index: number) => new Vector3().fromArray(positions, index * 3)
function hash(text: string) {
  let h = 2166136261
  for (const c of text) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619) }
  return h >>> 0
}

function glowTexture() {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 96
  const context = canvas.getContext('2d')
  if (!context) throw Error('Canvas indisponível')
  const gradient = context.createRadialGradient(48, 48, 0, 48, 48, 48)
  gradient.addColorStop(0, 'rgba(255,255,255,1)')
  gradient.addColorStop(.08, 'rgba(255,255,255,1)')
  gradient.addColorStop(.22, 'rgba(255,255,255,.48)')
  gradient.addColorStop(.47, 'rgba(255,255,255,.12)')
  gradient.addColorStop(1, 'rgba(255,255,255,0)')
  context.fillStyle = gradient; context.fillRect(0, 0, 96, 96)
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  return texture
}
function disposeGroup(group: Group) {
  group.traverse(object => {
    if (object instanceof Mesh || object instanceof Line || object instanceof Points) {
      object.geometry.dispose()
      const materials = Array.isArray(object.material) ? object.material : [object.material]
      materials.forEach(material => material.dispose())
    } else if (object instanceof Sprite) object.material.dispose()
  })
  group.clear()
}

export interface BrainEngine {
  setGraph: (graph: NeuralGraphSnapshot | null, selected: string) => void
  select: (selected: string) => void
  reset: () => void
  dispose: () => void
}

export function createNeuralBrainScene(element: HTMLElement, parts: AnatomyPart[], onSelect: (id: string) => void, onLost: () => void): BrainEngine {
  const cortex = parts.find(p => p.name === 'cortex')!
  const renderer = new WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'low-power' })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.25))
  renderer.outputColorSpace = SRGBColorSpace
  renderer.toneMapping = ACESFilmicToneMapping
  renderer.toneMappingExposure = .88
  renderer.domElement.setAttribute('aria-hidden', 'true')
  element.appendChild(renderer.domElement)
  const scene = new Scene()
  scene.background = new Color('#080e0b')
  const camera = new PerspectiveCamera(33, 1, .05, 40)
  const controls = new OrbitControls(camera, renderer.domElement)
  controls.enableDamping = !matchMedia('(prefers-reduced-motion: reduce)').matches
  controls.dampingFactor = .12
  controls.enablePan = false
  controls.minDistance = 2.4; controls.maxDistance = 11
  controls.rotateSpeed = .5; controls.zoomSpeed = .65
  const environmentGenerator = new PMREMGenerator(renderer)
  const room = new RoomEnvironment()
  const environment = environmentGenerator.fromScene(room, .045)
  scene.environment = environment.texture
  scene.environmentIntensity = .25
  room.dispose(); environmentGenerator.dispose()
  scene.add(new AmbientLight('#6b9e8d', .28))
  scene.add(new HemisphereLight('#c8e4d7', '#553622', .46))
  const key = new DirectionalLight('#ffe5b3', 1.6); key.position.set(3.4, 4.8, 2.5); scene.add(key)
  const rim = new DirectionalLight('#6cddad', 1.35); rim.position.set(-1.8, 2.1, -3.4); scene.add(rim)
  const fill = new DirectionalLight('#b87540', .6); fill.position.set(1.7, -.8, -3); scene.add(fill)

  const anatomy = new Group(); const learned = new Group(); scene.add(anatomy, learned)
  const texture = glowTexture()
  const pointPositions: number[] = [], pointColors: number[] = []
  for (const part of parts) {
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new BufferAttribute(part.positions, 3))
    geometry.setIndex(new BufferAttribute(part.indices, 1))
    geometry.computeVertexNormals(); geometry.computeBoundingSphere()
    const shell = new MeshPhysicalMaterial({
      color: part.name === 'cerebellum' ? '#1a2118' : '#101e17',
      metalness: .58, roughness: .29, clearcoat: .72, clearcoatRoughness: .17,
      envMapIntensity: .42, emissive: '#06120d', emissiveIntensity: .25,
    })
    anatomy.add(new Mesh(geometry, shell))
    const normals = geometry.getAttribute('normal')
    const linePositions: number[] = [], lineColors: number[] = []
    for (let i = 0; i < part.filaments.length; i += 3) {
      const color = (part.filaments[i + 2] === 0 ? amber : jade).clone()
      const variation = .68 + (hash(part.name + i) % 100) / 145
      color.multiplyScalar(variation * (part.name === 'cortex' ? 1.5 : 1.2))
      for (const idx of [part.filaments[i], part.filaments[i + 1]]) {
        const point = vertex(part.positions, idx).addScaledVector(new Vector3().fromBufferAttribute(normals, idx), .006)
        linePositions.push(...point.toArray()); lineColors.push(color.r, color.g, color.b)
        if (i % 903 === 0) { pointPositions.push(...point.toArray()); pointColors.push(color.r * 1.1, color.g * 1.1, color.b * 1.1) }
      }
    }
    const lines = new BufferGeometry()
    lines.setAttribute('position', new Float32BufferAttribute(linePositions, 3))
    lines.setAttribute('color', new Float32BufferAttribute(lineColors, 3))
    anatomy.add(new LineSegments(lines, new LineBasicMaterial({ vertexColors: true, transparent: true, opacity: .65, blending: AdditiveBlending, depthWrite: false })))
  }
  // Artistic scaffold: fine, inward-curving fibers give the solid anatomy the
  // appearance of dark translucent glass. They never represent stored memories.
  for (let index = 0; index < 38; index++) {
    const n = cortex.positions.length / 3
    const a = vertex(cortex.positions, hash('scaffold-root:' + index) % n)
    if (Math.abs(a.x) < .38) continue
    const tint = (index % 3 === 0 ? jade : amber).clone().multiplyScalar(2.2)
    const hub = new Sprite(new SpriteMaterial({map: texture, color:tint, transparent:true, opacity:.83, depthWrite:false, blending:AdditiveBlending}))
    hub.position.copy(a).addScaledVector(a.clone().normalize(), .035)
    hub.scale.setScalar(index % 4 === 0 ? .135 : .072)
    anatomy.add(hub)
    pointPositions.push(...a.toArray()); pointColors.push(tint.r, tint.g, tint.b)
    for (let branch = 0; branch < 6; branch++) {
      let b: Vector3 | undefined
      for (let probe = 0; probe < 90; probe++) {
        const candidate = vertex(cortex.positions, hash(index + ':' + branch + ':' + probe) % n)
        const d = a.distanceTo(candidate)
        if (d > .23 && d < .67 && candidate.x * a.x > 0) { b = candidate; break }
      }
      if (!b) continue
      const middle = a.clone().lerp(b, .55).multiplyScalar(.93)
      const curve = new CatmullRomCurve3([a, a.clone().lerp(middle, .7), middle, b.clone().lerp(middle, .55), b])
      const geometry = new BufferGeometry().setFromPoints(curve.getPoints(22))
      anatomy.add(new Line(geometry, new LineBasicMaterial({
        color: tint, transparent: true, opacity: .16, depthWrite: false, depthTest: true, blending: AdditiveBlending,
      })))
    }
  }
  const glints = new BufferGeometry()
  glints.setAttribute('position', new Float32BufferAttribute(pointPositions, 3))
  glints.setAttribute('color', new Float32BufferAttribute(pointColors, 3))
  anatomy.add(new Points(glints, new PointsMaterial({ map: texture, vertexColors: true, size: .04, transparent: true, opacity: .58, depthWrite: false, blending: AdditiveBlending })))

  const composer = new EffectComposer(renderer)
  composer.addPass(new RenderPass(scene, camera))
  const bloom = new UnrealBloomPass(new Vector2(512, 512), .29, .30, 1.05)
  composer.addPass(bloom)
  const output = new OutputPass(); composer.addPass(output)
  const bounds = new Box3().setFromObject(anatomy)
  const size = new Vector3(); bounds.getSize(size)
  const center = new Vector3(); bounds.getCenter(center)
  controls.target.copy(center)
  let disposed = false, frame = 0, visible = true, ready = false
  function invalidate() {
    if (disposed || frame || !ready || !visible || document.hidden) return
    frame = requestAnimationFrame(() => {
      frame = 0
      if (disposed || !visible || document.hidden) return
      controls.update()
      try { composer.render() } catch { onLost() }
    })
  }
  function reset() {
    // Face a cortical lateral profile. Fit the entire brain, including stem,
    // at all aspect ratios; camera controls never change the memory graph.
    const vfit = Math.max(size.y, size.x * .75) / (2 * Math.tan(camera.fov * Math.PI / 360))
    const hfit = size.z / (2 * Math.tan(camera.fov * Math.PI / 360) * Math.max(.35, camera.aspect))
    const distance = Math.max(vfit, hfit) * 1.21
    camera.position.copy(center).add(new Vector3(1, -.035, .23).normalize().multiplyScalar(distance))
    controls.maxDistance = Math.max(11, distance * 1.6)
    controls.target.copy(center)
    camera.lookAt(center); controls.update(); invalidate()
  }
  function resize() {
    const { width, height } = element.getBoundingClientRect()
    if (width < 1 || height < 1) return
    camera.aspect = width / height; camera.updateProjectionMatrix()
    renderer.setSize(width, height, false); composer.setSize(width, height)
    const first = !ready; ready = true
    if (first) reset(); else invalidate()
  }
  const resizeObserver = new ResizeObserver(resize); resizeObserver.observe(element)
  const observer = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; if (visible) invalidate() })
  observer.observe(element)
  document.addEventListener('visibilitychange', invalidate)
  controls.addEventListener('change', invalidate)
  const lost = (event: Event) => { event.preventDefault(); onLost() }
  renderer.domElement.addEventListener('webglcontextlost', lost)
  let points = new Map<string, Sprite>()
  function surfacePosition(id: string) {
    // Deterministic visual positions, not scientific localization or fabricated memories.
    const h = hash(id), count = cortex.positions.length / 3
    let idx = h % count
    for (let i = 0; i < 80; i++, idx = (idx + 661) % count) {
      const p = vertex(cortex.positions, idx)
      if (Math.abs(p.x) > .52 && p.y > -.75) return p.addScaledVector(p.clone().normalize(), .025)
    }
    return vertex(cortex.positions, idx)
  }
  function select(id: string) {
    for (const [nodeId, sprite] of points) {
      const active = nodeId === id
      sprite.scale.setScalar(active ? .16 : sprite.userData.kind === 'confirmed' || sprite.userData.kind === 'candidate' ? .085 : .104)
      sprite.material.color.copy(active ? cream : memoryColor(sprite.userData.kind)).multiplyScalar(active ? 3 : 1.8)
    }
    invalidate()
  }
  function setGraph(graph: NeuralGraphSnapshot | null, selection: string) {
    disposeGroup(learned); points = new Map()
    if (graph?.shownMemories) {
      const memoryIds = new Set(graph.nodes.filter(n => n.kind === 'confirmed' || n.kind === 'candidate').map(n => n.id))
      const active = new Set(memoryIds)
      // Only scopes with actual memories, and their actual ancestor ownership links.
      for (let pass = 0; pass < 3; pass++) for (const e of graph.edges) if (active.has(e.to)) active.add(e.from)
      const mapped = new Map<string, Vector3>()
      for (const node of graph.nodes) {
        if (!active.has(node.id)) continue
        const position = surfacePosition(node.id)
        mapped.set(node.id, position)
        const sprite = new Sprite(new SpriteMaterial({ map: texture, color: memoryColor(node.kind), transparent: true, depthWrite: false, depthTest: false, blending: AdditiveBlending }))
        sprite.position.copy(position); sprite.userData = { id: node.id, kind: node.kind }
        learned.add(sprite); points.set(node.id, sprite)
      }
      for (const e of graph.edges) {
        const a = mapped.get(e.from), b = mapped.get(e.to)
        if (!a || !b) continue
        const middle = a.clone().lerp(b, .5).multiplyScalar(.87)
        const curve = new CatmullRomCurve3([a, a.clone().lerp(middle, .6), middle, b.clone().lerp(middle, .55), b])
        const geometry = new BufferGeometry().setFromPoints(curve.getPoints(28))
        learned.add(new Line(geometry, new LineBasicMaterial({ color: (e.kind === 'scope' ? jade : amber).clone().multiplyScalar(1.6), opacity: .76, transparent: true, depthTest: false, depthWrite: false, blending: AdditiveBlending })))
      }
    }
    select(selection)
  }
  const ray = new Raycaster(); const cursor = new Vector2(); const down = new Vector2()
  const pointerDown = (e: PointerEvent) => down.set(e.clientX, e.clientY)
  const click = (e: PointerEvent) => {
    if (down.distanceTo(new Vector2(e.clientX, e.clientY)) > 5) return
    const rect = renderer.domElement.getBoundingClientRect()
    cursor.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1)
    ray.setFromCamera(cursor, camera)
    const hit = ray.intersectObjects([...points.values()])[0]?.object
    if (hit?.userData.id) { select(hit.userData.id); onSelect(hit.userData.id) }
  }
  renderer.domElement.addEventListener('pointerdown', pointerDown)
  renderer.domElement.addEventListener('pointerup', click)
  resize()
  return {
    setGraph, select, reset,
    dispose() {
      if (disposed) return
      disposed = true; if (frame) cancelAnimationFrame(frame)
      controls.removeEventListener('change', invalidate); controls.dispose()
      observer.disconnect(); resizeObserver.disconnect()
      document.removeEventListener('visibilitychange', invalidate)
      renderer.domElement.removeEventListener('webglcontextlost', lost)
      renderer.domElement.removeEventListener('pointerdown', pointerDown)
      renderer.domElement.removeEventListener('pointerup', click)
      disposeGroup(learned); disposeGroup(anatomy)
      texture.dispose(); environment.dispose(); bloom.dispose(); output.dispose(); composer.dispose()
      renderer.dispose(); renderer.domElement.remove()
    },
  }
}
