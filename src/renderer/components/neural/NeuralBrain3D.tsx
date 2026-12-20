import { useEffect, useRef } from 'react'
import type { NeuralGraphSnapshot } from '../../../shared/neural/contracts'
import { loadBrainAnatomy } from './brainAnatomy'
import { createNeuralBrainScene, type BrainEngine } from './neuralBrainScene'

export default function NeuralBrain3D({ graph, selected, resetVersion, onSelect, onUnavailable, onReady }: {
  graph: NeuralGraphSnapshot | null; selected: string; resetVersion: number
  onSelect: (id: string) => void; onUnavailable: () => void; onReady: () => void
}) {
  const viewport = useRef<HTMLDivElement>(null)
  const engine = useRef<BrainEngine | null>(null)
  const current = useRef({ graph, selected, onSelect, onUnavailable, onReady })
  current.current = { graph, selected, onSelect, onUnavailable, onReady }
  useEffect(() => {
    let live = true
    void loadBrainAnatomy().then(parts => {
      if (!live || !viewport.current) return
      const scene = createNeuralBrainScene(viewport.current, parts, id => current.current.onSelect(id), () => current.current.onUnavailable())
      if (!live) { scene.dispose(); return }
      engine.current = scene
      scene.setGraph(current.current.graph, current.current.selected)
      current.current.onReady()
    }).catch(() => { if (live) current.current.onUnavailable() })
    return () => { live = false; engine.current?.dispose(); engine.current = null }
  }, [])
  useEffect(() => { engine.current?.setGraph(graph, current.current.selected) }, [graph]) // selection changes do not rebuild learned geometry
  useEffect(() => { engine.current?.select(selected) }, [selected])
  useEffect(() => { engine.current?.reset() }, [resetVersion])
  return <div ref={viewport} className="neural-brain-canvas" role="img"
    aria-label="Cérebro tridimensional anatômico com filamentos luminosos. Arraste para girar e use a roda para aproximar." />
}
