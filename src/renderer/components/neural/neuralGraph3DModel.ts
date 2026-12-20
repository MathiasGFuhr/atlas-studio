import type { NeuralGraphKind, NeuralGraphSnapshot } from '../../../shared/neural/contracts'

export const NEURAL_GRAPH_COLORS: Record<NeuralGraphKind, string> = {
  root: '#b8d0ff', user: '#a78bfa', artist: '#a78bfa', project: '#6c9df4',
  confirmed: '#57d8bc', candidate: '#f4bd67',
}
export type GraphCoords = { x: number; y: number; z: number }
export type BrainNode = GraphCoords & {
  id: string; kind: NeuralGraphKind; label: string; fx?: number; fy?: number; fz?: number
}
export type BrainLink = {
  source: string | BrainNode; target: string | BrainNode; kind: 'ownership' | 'scope'
}
const goldenAngle = Math.PI * (3 - Math.sqrt(5))
function sphere(index: number, total: number, radius: number): GraphCoords {
  const y = 1 - 2 * (index + 0.5) / Math.max(total, 1)
  const horizontal = Math.sqrt(Math.max(0, 1 - y * y))
  const angle = goldenAngle * index
  return { x: radius * horizontal * Math.cos(angle), y: radius * y, z: radius * horizontal * Math.sin(angle) }
}

// The renderer receives its own mutable copy: D3 resolves link IDs to objects
// and updates coordinates in place. Never mutate the authenticated snapshot.
export function createBrainGraph(graph: NeuralGraphSnapshot): { nodes: BrainNode[]; links: BrainLink[] } {
  const uniqueNodes = new Map(graph.nodes.map(node => [node.id, node]))
  const hubs = [...uniqueNodes.values()].filter(n => n.kind === 'user' || n.kind === 'artist' || n.kind === 'project')
  const positions = new Map<string, GraphCoords>([['root', { x: 0, y: 0, z: 0 }]])
  const links: BrainLink[] = []
  const seen = new Set<string>()
  for (const edge of graph.edges) {
    if (!uniqueNodes.has(edge.from) || !uniqueNodes.has(edge.to) || edge.from === edge.to) continue
    const key = JSON.stringify([edge.from, edge.to, edge.kind])
    if (seen.has(key)) continue
    seen.add(key)
    links.push({ source: edge.from, target: edge.to, kind: edge.kind })
  }
  hubs.forEach((hub, i) => {
    const center = sphere(i, hubs.length, 85)
    positions.set(hub.id, center)
    const children = links.filter(e => e.kind === 'scope' && e.source === hub.id)
    children.forEach((edge, j) => {
      const offset = sphere(j, children.length, 28 + Math.min(children.length, 24))
      positions.set(edge.target as string, { x: center.x + offset.x, y: center.y + offset.y, z: center.z + offset.z })
    })
  })
  const nodes = [...uniqueNodes.values()].map((node, i): BrainNode => ({
    id: node.id, kind: node.kind, label: node.label,
    ...(positions.get(node.id) ?? sphere(i, uniqueNodes.size, 115)),
    ...(node.kind === 'root' ? { fx: 0, fy: 0, fz: 0 } : {}),
  }))
  return { nodes, links }
}

export function graphEndpointId(endpoint: unknown): string | undefined {
  if (typeof endpoint === 'string') return endpoint
  if (endpoint && typeof endpoint === 'object' && 'id' in endpoint && typeof endpoint.id === 'string') return endpoint.id
  return undefined
}

// ForceGraph's string tooltip is interpreted as HTML, not React children.
export function escapeGraphLabel(label: string): string {
  return label.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!)
}

export function cameraForBrainNode(node: Partial<GraphCoords>): { position: GraphCoords; lookAt: GraphCoords } {
  const finite = (n: number | undefined) => typeof n === 'number' && Number.isFinite(n) ? n : 0
  const lookAt = { x: finite(node.x), y: finite(node.y), z: finite(node.z) }
  const length = Math.hypot(lookAt.x, lookAt.y, lookAt.z)
  const scale = length > 1 ? 80 / length : 0
  return {
    lookAt,
    position: scale ? { x: lookAt.x * (1 + scale), y: lookAt.y * (1 + scale), z: lookAt.z * (1 + scale) }
      : { ...lookAt, z: lookAt.z + 80 },
  }
}
