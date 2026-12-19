import { describe,expect,it } from 'vitest'
import type { NeuralGraphSnapshot } from '../../../shared/neural/contracts'
import { GRAPH_HEIGHT,GRAPH_WIDTH,layoutNeuralGraph } from './neuralGraphLayout'
describe('layout do grafo Neural',()=>{
  it('posiciona todos os nós reais dentro da área e repete o layout sem aleatoriedade',()=>{
    const graph:NeuralGraphSnapshot={nodes:[{id:'root',kind:'root',label:'Atlas'},{id:'a',kind:'artist',label:'Artista'},
      ...Array.from({length:32},(_,i)=>({id:'m'+i,kind:'confirmed' as const,label:'Memória '+i}))],
      edges:[{from:'root',to:'a',kind:'ownership'},...Array.from({length:32},(_,i)=>({from:'a',to:'m'+i,kind:'scope' as const}))],targets:[],shownMemories:32,totalScopedMemories:32,hiddenScopes:0,receipts:[]}
    const points=layoutNeuralGraph(graph)
    expect(points.size).toBe(graph.nodes.length)
    expect([...points]).toEqual([...layoutNeuralGraph(graph)])
    expect([...points.values()].every(p=>p.x>=0&&p.x<=GRAPH_WIDTH&&p.y>=0&&p.y<=GRAPH_HEIGHT)).toBe(true)
  })
})
