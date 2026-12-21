import {
  ACESFilmicToneMapping, AdditiveBlending, Box3, BufferAttribute, BufferGeometry,
  CanvasTexture, CatmullRomCurve3, Color, Float32BufferAttribute, Group,
  Line, LineBasicMaterial, LineSegments, Mesh, MeshBasicMaterial, PerspectiveCamera,
  Raycaster, Scene, Sprite, SpriteMaterial, SRGBColorSpace, Vector2, Vector3, WebGLRenderer,
} from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js'
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js'
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js'
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js'
import type { NeuralGraphSnapshot } from '../../../shared/neural/contracts'
import type { AnatomyPart } from './brainAnatomy'
import { computeBrainLineCoverage } from './neuralBrainGrowth'

const BG_COLOR = '#060a08'
const BLUEPRINT_TINT = new Color('#366958')
const JADE_CORE = new Color('#62f0ba')
const JADE_OUTER = new Color('#298a6b')
const AMBER_CORE = new Color('#f7b154')
const AMBER_OUTER = new Color('#965e24')
const CREAM = new Color('#fff5d6')

const memoryColor = (kind: string) => (kind === 'candidate' ? AMBER_CORE : JADE_CORE)
const vertex = (positions: Float32Array, index: number) => new Vector3().fromArray(positions, index * 3)

function hash(text: string) {
  let h = 2166136261
  for (const c of text) {
    h ^= c.charCodeAt(0)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

function glowTexture() {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 96
  const context = canvas.getContext('2d')
  if (!context) throw Error('Canvas indisponível')
  const gradient = context.createRadialGradient(48, 48, 0, 48, 48, 48)
  gradient.addColorStop(0, 'rgba(255,255,255,1)')
  gradient.addColorStop(0.12, 'rgba(255,255,255,0.95)')
  gradient.addColorStop(0.28, 'rgba(255,255,255,0.36)')
  gradient.addColorStop(0.56, 'rgba(255,255,255,0.07)')
  gradient.addColorStop(1, 'rgba(255,255,255,0)')
  context.fillStyle = gradient
  context.fillRect(0, 0, 96, 96)
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  return texture
}

function disposeGroup(group: Group) {
  group.traverse((object) => {
    if (object instanceof Mesh || object instanceof Line || object instanceof LineSegments) {
      object.geometry.dispose()
      const materials = Array.isArray(object.material) ? object.material : [object.material]
      materials.forEach((material) => material.dispose())
    } else if (object instanceof Sprite) {
      object.material.dispose()
    }
  })
  group.clear()
}

/** Cadeia contínua de segmentos (sulco/filamento inteiro sem quebrar em pontinhos). */
interface FilamentChain {
  startSeg: number
  segCount: number
  cx: number
  cy: number
  cz: number
  channel: number
  jitter: number
  isBlueprint: boolean
}

interface FilamentPool {
  endpoints: Float32Array
  chains: FilamentChain[]
  totalSegments: number
}

function buildFilamentPool(parts: AnatomyPart[]): {
  pool: FilamentPool
  blueprintPositions: Float32Array
} {
  let totalSegments = 0
  for (const part of parts) totalSegments += Math.floor(part.filaments.length / 3)

  const endpoints = new Float32Array(totalSegments * 6)
  const chains: FilamentChain[] = []
  const blueprint: number[] = []

  let segCursor = 0
  const normalVec = new Vector3()
  const pA = new Vector3()
  const pB = new Vector3()

  for (const part of parts) {
    const tmpGeo = new BufferGeometry()
    tmpGeo.setAttribute('position', new BufferAttribute(part.positions, 3))
    tmpGeo.setIndex(new BufferAttribute(part.indices, 1))
    tmpGeo.computeVertexNormals()
    const normals = tmpGeo.getAttribute('normal')

    let chainStart = segCursor
    let chainCount = 0
    let sumX = 0
    let sumY = 0
    let sumZ = 0
    let prevEndIdx = -1
    let chainChannel = 1
    let partChainOrdinal = 0

    const flushChain = () => {
      if (chainCount <= 0) return
      // Seleciona ~28% das cadeias INTEIRAS para formar um contorno contínuo e limpo (zero tracejado picotado!).
      const keepBlueprint = partChainOrdinal % 4 === 0
      chains.push({
        startSeg: chainStart,
        segCount: chainCount,
        cx: sumX / chainCount,
        cy: sumY / chainCount,
        cz: sumZ / chainCount,
        channel: chainChannel,
        jitter: (hash(`${part.name}:chain:${partChainOrdinal}`) % 1000) / 1000,
        isBlueprint: keepBlueprint,
      })
      if (keepBlueprint) {
        const startOff = chainStart * 6
        const endOff = (chainStart + chainCount) * 6
        for (let k = startOff; k < endOff; k++) blueprint.push(endpoints[k])
      }
      partChainOrdinal += 1
      chainStart = segCursor
      chainCount = 0
      sumX = 0
      sumY = 0
      sumZ = 0
    }

    for (let i = 0; i < part.filaments.length; i += 3) {
      const idxA = part.filaments[i]
      const idxB = part.filaments[i + 1]
      const chan = part.filaments[i + 2]

      // Quebra a cadeia quando o próximo segmento não continua do vértice anterior (ou passa de 28 segmentos).
      if (chainCount > 0 && (idxA !== prevEndIdx || chainCount >= 28)) {
        flushChain()
      }

      pA.fromArray(part.positions, idxA * 3)
      normalVec.fromBufferAttribute(normals, idxA)
      pA.addScaledVector(normalVec, 0.014)

      pB.fromArray(part.positions, idxB * 3)
      normalVec.fromBufferAttribute(normals, idxB)
      pB.addScaledVector(normalVec, 0.014)

      const eOff = segCursor * 6
      endpoints[eOff] = pA.x
      endpoints[eOff + 1] = pA.y
      endpoints[eOff + 2] = pA.z
      endpoints[eOff + 3] = pB.x
      endpoints[eOff + 4] = pB.y
      endpoints[eOff + 5] = pB.z

      if (chainCount === 0) chainChannel = chan
      sumX += (pA.x + pB.x) * 0.5
      sumY += (pA.y + pB.y) * 0.5
      sumZ += (pA.z + pB.z) * 0.5
      chainCount += 1
      prevEndIdx = idxB
      segCursor += 1
    }
    flushChain()
    tmpGeo.dispose()
  }

  return {
    pool: { endpoints, chains, totalSegments: segCursor },
    blueprintPositions: Float32Array.from(blueprint),
  }
}

export interface BrainEngine {
  setGraph: (graph: NeuralGraphSnapshot | null, selected: string) => void
  select: (selected: string) => void
  reset: () => void
  dispose: () => void
}

/**
 * Cérebro 3D minimalista desenhado progressivamente pelas linhas neurais:
 * sem casca plástica pesada e sem nós decorativos falsos. Cadeias contínuas de
 * filamentos anatômicos vão tecendo o cérebro ao redor das memórias reais salvas.
 */
export function createNeuralBrainScene(
  element: HTMLElement,
  parts: AnatomyPart[],
  onSelect: (id: string) => void,
  onLost: () => void,
): BrainEngine {
  const cortex = parts.find((p) => p.name === 'cortex')!
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches

  const renderer = new WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'low-power' })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5))
  renderer.outputColorSpace = SRGBColorSpace
  renderer.toneMapping = ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.04
  renderer.domElement.setAttribute('aria-hidden', 'true')
  element.appendChild(renderer.domElement)

  const scene = new Scene()
  scene.background = new Color(BG_COLOR)

  const camera = new PerspectiveCamera(33, 1, 0.05, 40)
  const controls = new OrbitControls(camera, renderer.domElement)
  controls.enableDamping = !reducedMotion
  controls.dampingFactor = 0.12
  controls.enablePan = false
  controls.minDistance = 2.4
  controls.maxDistance = 11
  controls.rotateSpeed = 0.5
  controls.zoomSpeed = 0.65

  const anatomy = new Group()
  const learned = new Group()
  scene.add(anatomy, learned)
  const texture = glowTexture()

  // 1. Núcleo de profundidade invisível com polygonOffset: atenua suavemente o hemisfério
  // de trás para leitura 3D volumétrica SEM jamais engolir as linhas frontais nem criar casca plástica.
  for (const part of parts) {
    const geo = new BufferGeometry()
    geo.setAttribute('position', new BufferAttribute(part.positions, 3))
    geo.setIndex(new BufferAttribute(part.indices, 1))
    geo.computeBoundingSphere()
    const mat = new MeshBasicMaterial({
      color: BG_COLOR,
      transparent: true,
      opacity: 0.68,
      depthWrite: true,
      polygonOffset: true,
      polygonOffsetFactor: 3,
      polygonOffsetUnits: 3,
    })
    const core = new Mesh(geo, mat)
    core.scale.setScalar(0.968)
    core.renderOrder = -1
    anatomy.add(core)
  }

  // 2. Contorno fantasma contínuo e sereno: desenha o esboço anatômico mínimo mesmo em 0 memórias.
  const { pool, blueprintPositions } = buildFilamentPool(parts)
  const blueprintGeo = new BufferGeometry()
  blueprintGeo.setAttribute('position', new Float32BufferAttribute(blueprintPositions, 3))
  const blueprintLines = new LineSegments(
    blueprintGeo,
    new LineBasicMaterial({
      color: BLUEPRINT_TINT,
      transparent: true,
      opacity: 0.24,
      depthTest: true,
      depthWrite: false,
    }),
  )
  blueprintLines.renderOrder = 0
  anatomy.add(blueprintLines)

  const composer = new EffectComposer(renderer)
  composer.addPass(new RenderPass(scene, camera))
  const bloom = new UnrealBloomPass(new Vector2(512, 512), 0.3, 0.36, 0.78)
  composer.addPass(bloom)
  const output = new OutputPass()
  composer.addPass(output)

  const bounds = new Box3().setFromObject(anatomy)
  const size = new Vector3()
  bounds.getSize(size)
  const center = new Vector3()
  bounds.getCenter(center)
  controls.target.copy(center)

  // Animação suave de desenho progressivo das linhas
  let activeWovenGeo: BufferGeometry | null = null
  let revealTargetVertices = 0
  let revealFromVertices = 0
  let revealStartMs = 0
  const REVEAL_DURATION_MS = 1350
  let animatingReveal = false

  let disposed = false
  let frame = 0
  let visible = true
  let ready = false

  function stepReveal(nowMs: number): boolean {
    if (!animatingReveal || !activeWovenGeo) return false
    if (reducedMotion || revealTargetVertices <= revealFromVertices) {
      activeWovenGeo.setDrawRange(0, revealTargetVertices)
      animatingReveal = false
      return false
    }
    const t = Math.min(1, (nowMs - revealStartMs) / REVEAL_DURATION_MS)
    const eased = 1 - Math.pow(1 - t, 3)
    const count = Math.floor(revealFromVertices + (revealTargetVertices - revealFromVertices) * eased)
    activeWovenGeo.setDrawRange(0, count - (count % 2))
    if (t >= 1) {
      activeWovenGeo.setDrawRange(0, revealTargetVertices)
      animatingReveal = false
      return false
    }
    return true
  }

  function invalidate() {
    if (disposed || frame || !ready || !visible || document.hidden) return
    frame = requestAnimationFrame((nowMs) => {
      frame = 0
      if (disposed || !visible || document.hidden) return
      const keepAnimating = stepReveal(nowMs)
      controls.update()
      try {
        composer.render()
      } catch {
        onLost()
        return
      }
      if (keepAnimating) invalidate()
    })
  }

  function reset() {
    const vfit = Math.max(size.y, size.x * 0.75) / (2 * Math.tan((camera.fov * Math.PI) / 360))
    const hfit = size.z / (2 * Math.tan((camera.fov * Math.PI) / 360) * Math.max(0.35, camera.aspect))
    const distance = Math.max(vfit, hfit) * 1.2
    camera.position.copy(center).add(new Vector3(1, -0.035, 0.23).normalize().multiplyScalar(distance))
    controls.maxDistance = Math.max(11, distance * 1.6)
    controls.target.copy(center)
    camera.lookAt(center)
    controls.update()
    invalidate()
  }

  function resize() {
    const { width, height } = element.getBoundingClientRect()
    if (width < 1 || height < 1) return
    camera.aspect = width / height
    camera.updateProjectionMatrix()
    renderer.setSize(width, height, false)
    composer.setSize(width, height)
    const first = !ready
    ready = true
    if (first) reset()
    else invalidate()
  }

  const resizeObserver = new ResizeObserver(resize)
  resizeObserver.observe(element)
  const observer = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting
    if (visible) invalidate()
  })
  observer.observe(element)
  document.addEventListener('visibilitychange', invalidate)
  controls.addEventListener('change', invalidate)
  const lost = (event: Event) => {
    event.preventDefault()
    onLost()
  }
  renderer.domElement.addEventListener('webglcontextlost', lost)

  let points = new Map<string, Sprite>()

  function surfacePosition(id: string) {
    const h = hash(id)
    const count = cortex.positions.length / 3
    let idx = h % count
    for (let i = 0; i < 80; i++, idx = (idx + 661) % count) {
      const p = vertex(cortex.positions, idx)
      if (Math.abs(p.x) > 0.44 && p.y > -0.78) return p.addScaledVector(p.clone().normalize(), 0.028)
    }
    return vertex(cortex.positions, idx)
  }

  function select(id: string) {
    for (const [nodeId, sprite] of points) {
      const active = nodeId === id && nodeId !== 'root'
      const isMem = sprite.userData.kind === 'confirmed' || sprite.userData.kind === 'candidate'
      sprite.scale.setScalar(active ? 0.12 : nodeId === 'root' ? 0.042 : isMem ? 0.062 : 0.068)
      sprite.material.color
        .copy(active ? CREAM : memoryColor(sprite.userData.kind))
        .multiplyScalar(active ? 2.6 : nodeId === 'root' ? 0.9 : 1.65)
    }
    invalidate()
  }

  function buildWovenFilaments(
    seedNodes: Array<{ pos: Vector3; kind: string }>,
    memoryCount: number,
  ): BufferGeometry | null {
    const coverage = computeBrainLineCoverage(memoryCount)
    if (coverage <= 0 || seedNodes.length === 0 || pool.chains.length === 0) return null

    const chainCount = pool.chains.length
    const scores = new Float32Array(chainCount)
    const nearestKind = new Uint8Array(chainCount)

    for (let c = 0; c < chainCount; c++) {
      const ch = pool.chains[c]
      let bestDistSq = Infinity
      let bestKind = 0
      for (let k = 0; k < seedNodes.length; k++) {
        const seed = seedNodes[k]
        const dx = ch.cx - seed.pos.x
        const dy = ch.cy - seed.pos.y
        const dz = ch.cz - seed.pos.z
        const d2 = dx * dx + dy * dy + dz * dz
        if (d2 < bestDistSq) {
          bestDistSq = d2
          bestKind = seed.kind === 'candidate' ? 1 : 0
        }
      }
      scores[c] = bestDistSq * (0.74 + ch.jitter * 0.52)
      nearestKind[c] = bestKind
    }

    const order = new Uint32Array(chainCount)
    for (let c = 0; c < chainCount; c++) order[c] = c
    order.sort((a, b) => scores[a] - scores[b])

    const targetSegments = Math.max(240, Math.min(pool.totalSegments, Math.round(pool.totalSegments * coverage)))
    const selectedChains: number[] = []
    let accSegments = 0
    for (let i = 0; i < chainCount; i++) {
      const chIdx = order[i]
      selectedChains.push(chIdx)
      accSegments += pool.chains[chIdx].segCount
      if (accSegments >= targetSegments) break
    }

    const posOut = new Float32Array(accSegments * 6)
    const colOut = new Float32Array(accSegments * 6)
    const colorTmp = new Color()
    const maxScore = Math.max(scores[selectedChains[selectedChains.length - 1]] || 0.001, 0.001)

    let writeSeg = 0
    for (const chIdx of selectedChains) {
      const ch = pool.chains[chIdx]
      const normalizedDist = Math.min(1, Math.sqrt(scores[chIdx] / maxScore))
      const isWarm = nearestKind[chIdx] === 1 || ch.channel === 0
      if (isWarm) {
        colorTmp.copy(AMBER_CORE).lerp(AMBER_OUTER, normalizedDist * 0.65)
      } else {
        colorTmp.copy(JADE_CORE).lerp(JADE_OUTER, normalizedDist * 0.6)
      }
      const intensity = 1.48 - normalizedDist * 0.48
      colorTmp.multiplyScalar(intensity)

      for (let s = 0; s < ch.segCount; s++) {
        const srcOff = (ch.startSeg + s) * 6
        const dstOff = writeSeg * 6
        posOut[dstOff] = pool.endpoints[srcOff]
        posOut[dstOff + 1] = pool.endpoints[srcOff + 1]
        posOut[dstOff + 2] = pool.endpoints[srcOff + 2]
        posOut[dstOff + 3] = pool.endpoints[srcOff + 3]
        posOut[dstOff + 4] = pool.endpoints[srcOff + 4]
        posOut[dstOff + 5] = pool.endpoints[srcOff + 5]

        colOut[dstOff] = colorTmp.r
        colOut[dstOff + 1] = colorTmp.g
        colOut[dstOff + 2] = colorTmp.b
        colOut[dstOff + 3] = colorTmp.r
        colOut[dstOff + 4] = colorTmp.g
        colOut[dstOff + 5] = colorTmp.b
        writeSeg += 1
      }
    }

    const geo = new BufferGeometry()
    geo.setAttribute('position', new Float32BufferAttribute(posOut, 3))
    geo.setAttribute('color', new Float32BufferAttribute(colOut, 3))
    return geo
  }

  let previousVertexTarget = 0

  function setGraph(graph: NeuralGraphSnapshot | null, selection: string) {
    disposeGroup(learned)
    points = new Map()
    activeWovenGeo = null
    animatingReveal = false

    const totalMemories = Math.max(graph?.shownMemories ?? 0, graph?.totalScopedMemories ?? 0)
    if (graph && graph.shownMemories > 0) {
      const memoryNodes = graph.nodes.filter((n) => n.kind === 'confirmed' || n.kind === 'candidate')
      const active = new Set(memoryNodes.map((n) => n.id))
      for (let pass = 0; pass < 3; pass++) {
        for (const e of graph.edges) if (active.has(e.to)) active.add(e.from)
      }

      const mapped = new Map<string, Vector3>()
      const seeds: Array<{ id: string; pos: Vector3; kind: string }> = []

      for (const node of graph.nodes) {
        if (!active.has(node.id)) continue
        const position = surfacePosition(node.id)
        mapped.set(node.id, position)
        if (node.kind === 'confirmed' || node.kind === 'candidate') {
          seeds.push({ id: node.id, pos: position, kind: node.kind })
        }
        const sprite = new Sprite(
          new SpriteMaterial({
            map: texture,
            color: memoryColor(node.kind),
            transparent: true,
            depthWrite: false,
            depthTest: false,
            blending: AdditiveBlending,
          }),
        )
        sprite.position.copy(position)
        sprite.userData = { id: node.id, kind: node.kind }
        sprite.renderOrder = 3
        learned.add(sprite)
        points.set(node.id, sprite)
      }

      // 1. Filamentos anatômicos contínuos que vão tecendo o cérebro ao redor das memórias reais
      const wovenGeo = buildWovenFilaments(seeds, totalMemories)
      if (wovenGeo) {
        const totalVerts = wovenGeo.getAttribute('position').count
        const wovenMesh = new LineSegments(
          wovenGeo,
          new LineBasicMaterial({
            vertexColors: true,
            transparent: true,
            opacity: 0.9,
            blending: AdditiveBlending,
            depthTest: true,
            depthWrite: false,
          }),
        )
        wovenMesh.renderOrder = 1
        learned.add(wovenMesh)
        activeWovenGeo = wovenGeo
        revealTargetVertices = totalVerts
        revealFromVertices =
          previousVertexTarget > 0 && previousVertexTarget < totalVerts
            ? previousVertexTarget
            : 0
        previousVertexTarget = totalVerts
        revealStartMs = performance.now()
        animatingReveal = !reducedMotion
        if (reducedMotion) {
          wovenGeo.setDrawRange(0, totalVerts)
        } else {
          wovenGeo.setDrawRange(0, revealFromVertices)
        }
      }

      // 2. Pontes sinápticas orgânicas entre memórias vizinhas (sem raios retos artificiais saindo de 1 ponto)
      const linkedPairs = new Set<string>()
      for (let i = 0; i < seeds.length; i++) {
        const a = seeds[i]
        // Liga cada memória às 2 vizinhas mais próximas no córtex
        const neighbors = seeds
          .map((b, j) => ({ b, j, d2: i === j ? Infinity : a.pos.distanceToSquared(b.pos) }))
          .sort((u, v) => u.d2 - v.d2)
          .slice(0, 2)
        for (const { b, j, d2 } of neighbors) {
          if (!Number.isFinite(d2) || d2 > 2.2) continue
          const pairKey = i < j ? `${i}:${j}` : `${j}:${i}`
          if (linkedPairs.has(pairKey)) continue
          linkedPairs.add(pairKey)
          const middle = a.pos.clone().lerp(b.pos, 0.5).multiplyScalar(0.92)
          const curve = new CatmullRomCurve3([a.pos, a.pos.clone().lerp(middle, 0.6), middle, b.pos.clone().lerp(middle, 0.6), b.pos])
          const geometry = new BufferGeometry().setFromPoints(curve.getPoints(20))
          const isWarm = a.kind === 'candidate' || b.kind === 'candidate'
          const bridge = new Line(
            geometry,
            new LineBasicMaterial({
              color: (isWarm ? AMBER_CORE : JADE_CORE).clone().multiplyScalar(1.05),
              opacity: 0.28,
              transparent: true,
              depthTest: true,
              depthWrite: false,
              blending: AdditiveBlending,
            }),
          )
          bridge.renderOrder = 2
          learned.add(bridge)
        }
      }
    } else {
      previousVertexTarget = 0
    }

    select(selection)
  }

  const ray = new Raycaster()
  const cursor = new Vector2()
  const down = new Vector2()
  const pointerDown = (e: PointerEvent) => down.set(e.clientX, e.clientY)
  const click = (e: PointerEvent) => {
    if (down.distanceTo(new Vector2(e.clientX, e.clientY)) > 5) return
    const rect = renderer.domElement.getBoundingClientRect()
    cursor.set(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1,
    )
    ray.setFromCamera(cursor, camera)
    const hit = ray.intersectObjects([...points.values()])[0]?.object
    if (hit?.userData.id) {
      select(hit.userData.id)
      onSelect(hit.userData.id)
    }
  }
  renderer.domElement.addEventListener('pointerdown', pointerDown)
  renderer.domElement.addEventListener('pointerup', click)
  resize()

  return {
    setGraph,
    select,
    reset,
    dispose() {
      if (disposed) return
      disposed = true
      if (frame) cancelAnimationFrame(frame)
      controls.removeEventListener('change', invalidate)
      controls.dispose()
      observer.disconnect()
      resizeObserver.disconnect()
      document.removeEventListener('visibilitychange', invalidate)
      renderer.domElement.removeEventListener('webglcontextlost', lost)
      renderer.domElement.removeEventListener('pointerdown', pointerDown)
      renderer.domElement.removeEventListener('pointerup', click)
      disposeGroup(learned)
      disposeGroup(anatomy)
      texture.dispose()
      bloom.dispose()
      output.dispose()
      composer.dispose()
      renderer.dispose()
      renderer.domElement.remove()
    },
  }
}
