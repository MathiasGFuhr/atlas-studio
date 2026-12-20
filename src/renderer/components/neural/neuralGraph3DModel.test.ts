import { describe, expect, it } from 'vitest'
import type { NeuralGraphSnapshot } from '../../../shared/neural/contracts'
import { cameraForBrainNode, createBrainGraph, escapeGraphLabel, graphEndpointId } from './neuralGraph3DModel'

const snapshot = (): NeuralGraphSnapshot => ({
  nodes: [
    { id: 'root', kind: 'root', label: 'Neural' },
    { id: 'artist:a', kind: 'artist', label: 'Mara' },
    { id: 'project:b', kind: 'project', label: 'Show' },
    { id: 'memory:1', kind: 'confirmed', label: 'Luz', detail: 'Private detail' },
    { id: 'memory:2', kind: 'candidate', label: 'Corte' },
  ],
  edges: [
    { from: 'root', to: 'artist:a', kind: 'ownership' },
    { from: 'root', to: 'project:b', kind: 'ownership' },
    { from: 'artist:a', to: 'memory:1', kind: 'scope' },
    { from: 'project:b', to: 'memory:2', kind: 'scope' },
  ],
  targets: [], receipts: [], shownMemories: 2, totalScopedMemories: 2, hiddenScopes: 0,
})
describe('Neural graph 3D projection', () => {
  it('conserves exact scoped nodes and links, without receipts or private details', () => {
    const graph = snapshot()
    const before = JSON.stringify(graph)
    const data = createBrainGraph(graph)
    expect(data.nodes.map(n => n.id)).toEqual(graph.nodes.map(n => n.id))
    expect(data.links).toEqual(graph.edges.map(e => ({ source: e.from, target: e.to, kind: e.kind })))
    expect(data.nodes[3]).not.toHaveProperty('detail')
    data.nodes[3].x = 999
    data.links[0].source = data.nodes[0]
    expect(JSON.stringify(graph)).toBe(before)
  })
  it('handles duplicates and invalid endpoints without inventing relationships', () => {
    const graph = snapshot()
    graph.nodes.push(graph.nodes[0])
    graph.edges.push(graph.edges[0], { from: 'unknown', to: 'root', kind: 'ownership' }, { from: 'root', to: 'root', kind: 'scope' })
    const data = createBrainGraph(graph)
    expect(data.nodes).toHaveLength(5)
    expect(data.links).toHaveLength(4)
  })
  it('starts with deterministic finite spatial coordinates including nonzero depth', () => {
    const data = createBrainGraph(snapshot())
    expect(data).toEqual(createBrainGraph(snapshot()))
    expect(data.nodes[0]).toMatchObject({ x: 0, y: 0, z: 0, fx: 0, fy: 0, fz: 0 })
    expect(data.nodes.some(n => n.z !== 0)).toBe(true)
    expect(data.nodes.every(n => [n.x,n.y,n.z].every(Number.isFinite))).toBe(true)
    expect(createBrainGraph({ ...snapshot(), nodes: [], edges: [] })).toEqual({ nodes: [], links: [] })
  })
  it('resolves source IDs before and after D3 mutation', () => {
    expect(graphEndpointId('root')).toBe('root')
    expect(graphEndpointId({ id: 'root' })).toBe('root')
    expect(graphEndpointId({ id: 42 })).toBeUndefined()
    expect(graphEndpointId(null)).toBeUndefined()
  })
  it('renders label markup as text and never as executable HTML', () => {
    expect(escapeGraphLabel('<img src=x onerror="alert(1)"> A&B\'')).toBe('&lt;img src=x onerror=&quot;alert(1)&quot;&gt; A&amp;B&#39;')
  })
  it('always positions the camera at a safe distance from the selected node', () => {
    for (const node of [{ x: 0, y: 0, z: 0 }, { x: 40, y: -20, z: 5 }, { x: NaN, y: Infinity }, {}]) {
      const { position, lookAt } = cameraForBrainNode(node)
      expect([position.x,position.y,position.z,lookAt.x,lookAt.y,lookAt.z].every(Number.isFinite)).toBe(true)
      expect(Math.hypot(position.x - lookAt.x, position.y - lookAt.y, position.z - lookAt.z)).toBeCloseTo(80)
    }
  })
})
