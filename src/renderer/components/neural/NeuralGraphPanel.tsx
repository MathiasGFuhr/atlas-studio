import { lazy,Suspense,useCallback,useEffect,useMemo,useRef,useState } from 'react'
import { BrainCircuit,RefreshCw } from 'lucide-react'
import type { NeuralGraphSnapshot,NeuralMemoryScope } from '../../../shared/neural/contracts'
import { getAtlasApi } from '../../lib/api'
import { GRAPH_HEIGHT,GRAPH_WIDTH,layoutNeuralGraph } from './neuralGraphLayout'
import { NEURAL_GRAPH_COLORS as colors } from './neuralGraph3DModel'
import { NeuralGraph3DErrorBoundary } from './NeuralGraph3DErrorBoundary'
const NeuralBrain3D=lazy(()=>import('./NeuralBrain3D'))
const kindLabel={root:'Central',user:'Memória pessoal',artist:'Cantor',project:'Projeto',confirmed:'Confirmada',candidate:'Candidata'} as const
const btn='rounded-lg border border-border px-3 py-2 text-body-sm text-text hover:bg-hover disabled:opacity-50'
export function NeuralGraphPanel({accountId,refreshVersion}:{accountId:string;refreshVersion:unknown}) {
  const api=getAtlasApi()
  const [graph,setGraph]=useState<NeuralGraphSnapshot|null>(null)
  const [focus,setFocus]=useState('all')
  const [reload,setReload]=useState(0)
  const [selected,setSelected]=useState('root')
  const [error,setError]=useState('')
  const [loading,setLoading]=useState(true)
  const [mode,setMode]=useState<'2d'|'3d'>('2d')
  const [fallback,setFallback]=useState(false)
  const onUnavailable=useCallback(()=>{setMode('2d');setFallback(true)},[])
  const canvas=useRef<HTMLCanvasElement|null>(null)
  const [targets,setTargets]=useState<NeuralGraphSnapshot['targets']>([])
  const positions=useMemo(()=>graph?layoutNeuralGraph(graph):new Map(),[graph])
  useEffect(()=>{
    let valid=true
    setLoading(true);setError('');setGraph(null);setSelected('root')
    const sep=focus.indexOf(':')
    const query=focus==='all'?{expectedAccountId:accountId}:{expectedAccountId:accountId,focus:{scope:focus.slice(0,sep) as NeuralMemoryScope,targetId:focus.slice(sep+1)||null}}
    void api.neural.getGraph(query).then(next=>{if(valid){setGraph(next);setTargets(next.targets)}}).catch(()=>{if(valid)setError('Não foi possível consultar os vínculos da memória.')}).finally(()=>{if(valid)setLoading(false)})
    return ()=>{valid=false}
  },[api,accountId,focus,reload,refreshVersion])
  useEffect(()=>{
    const el=canvas.current
    if(!el||!graph||mode!=='2d')return
    const ctx=el.getContext('2d')
    if(!ctx)return
    ctx.clearRect(0,0,GRAPH_WIDTH,GRAPH_HEIGHT)
    ctx.fillStyle='#101a29';ctx.fillRect(0,0,GRAPH_WIDTH,GRAPH_HEIGHT)
    for(const edge of graph.edges){
      const a=positions.get(edge.from),b=positions.get(edge.to)
      if(!a||!b)continue
      ctx.strokeStyle=edge.from===selected||edge.to===selected?'#7ee2d5':edge.kind==='ownership'?'#536c9b':'#2a5661'
      ctx.lineWidth=edge.from===selected||edge.to===selected?2:1
      ctx.beginPath();ctx.moveTo(a.x,a.y);ctx.lineTo(b.x,b.y);ctx.stroke()
    }
    for(const node of graph.nodes){
      const p=positions.get(node.id);if(!p)continue
      ctx.shadowColor=colors[node.kind];ctx.shadowBlur=node.id===selected?16:node.kind==='root'?20:7
      ctx.fillStyle=colors[node.kind];ctx.beginPath();ctx.arc(p.x,p.y,p.r,0,Math.PI*2);ctx.fill();ctx.shadowBlur=0
      if(node.id===selected){ctx.strokeStyle='#ffffff';ctx.lineWidth=2;ctx.beginPath();ctx.arc(p.x,p.y,p.r+4,0,Math.PI*2);ctx.stroke()}
      if(!['confirmed','candidate'].includes(node.kind)||node.id===selected){
        ctx.font=node.kind==='root'?'600 17px sans-serif':'500 13px sans-serif';ctx.textAlign='center'
        ctx.fillStyle='#e2e8f0';ctx.fillText(node.label.slice(0,28),p.x,Math.min(GRAPH_HEIGHT-4,p.y+p.r+20))
      }
    }
  },[graph,positions,selected,mode])
  const node=graph?.nodes.find(n=>n.id===selected)
  return <section aria-labelledby="neural-graph-title" className="mt-5 max-w-4xl rounded-2xl bg-card p-5 sm:p-7">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><h2 id="neural-graph-title" className="flex items-center gap-3 text-title font-semibold text-text"><BrainCircuit className="h-5 w-5" aria-hidden="true"/>Cérebro Neural</h2>
        <p className="mt-1 text-body-sm text-muted">Conexões reais entre memórias, artistas e projetos. Selecione um nó para inspecionar.</p></div>
      <button className={btn} onClick={()=>setReload(n=>n+1)} type="button" disabled={loading}><RefreshCw className="mr-1 inline h-4 w-4" aria-hidden="true"/>Atualizar</button>
    </div>
    <label className="mt-4 block text-body-sm text-muted">Foco
      <select className="mt-1 w-full rounded-lg border border-border bg-input px-3 py-2 text-body text-text" value={focus} onChange={e=>setFocus(e.target.value)}>
        <option value="all">Visão geral</option>
        {targets.map(t=><option key={t.scope+':'+t.id} value={t.scope+':'+(t.id??'')}>{t.scope==='artist'?'Cantor · ':t.scope==='project'?'Projeto · ':''}{t.label}</option>)}
      </select>
    </label>
    {error&&<p role="alert" className="mt-3 text-body-sm text-danger">{error}</p>}
    {loading&&<p role="status" className="mt-3 text-body-sm text-muted">Consultando conexões…</p>}
    {graph&&<>
      <div className="mt-4 flex flex-wrap gap-3 text-body-sm text-muted"><span>{graph.shownMemories} memórias no grafo</span><span>· {graph.totalScopedMemories} memórias nos escopos exibidos</span>{graph.hiddenScopes>0&&<span>· {graph.hiddenScopes} escopos fora da visão geral</span>}</div>
      <div className="mt-3 flex flex-wrap items-center gap-2" role="group" aria-label="Visualização do cérebro">
        {(['2d','3d'] as const).map(value=><button key={value} type="button" aria-pressed={mode===value}
          className={btn+(mode===value?' border-accent bg-hover font-semibold':'')} onClick={()=>{setFallback(false);setMode(value)}}>{value.toUpperCase()}</button>)}
        {fallback&&<p role="status" className="text-body-sm text-muted">3D indisponível neste dispositivo. Voltamos ao 2D.</p>}
      </div>
      <div className="mt-3 overflow-hidden rounded-xl border border-border bg-[#101a29]">
        {mode==='3d'?<NeuralGraph3DErrorBoundary onUnavailable={onUnavailable}>
          <Suspense fallback={<p role="status" className="p-5 text-body-sm text-slate-200">Carregando visualização 3D…</p>}>
            <NeuralBrain3D graph={graph} selected={selected} onSelect={setSelected} onUnavailable={onUnavailable}/>
          </Suspense>
        </NeuralGraph3DErrorBoundary>:<canvas ref={canvas} width={GRAPH_WIDTH} height={GRAPH_HEIGHT} className="block h-auto w-full cursor-pointer" aria-label="Grafo de conexões. Use também a lista de nós abaixo." onClick={e=>{
          const rect=e.currentTarget.getBoundingClientRect(),x=(e.clientX-rect.left)*GRAPH_WIDTH/rect.width,y=(e.clientY-rect.top)*GRAPH_HEIGHT/rect.height
          const nearest=[...positions.entries()].map(([id,p])=>({id,d:Math.hypot(x-p.x,y-p.y),r:p.r})).filter(p=>p.d<=p.r+10).sort((a,b)=>a.d-b.d)[0]
          if(nearest)setSelected(nearest.id)
        }}/> }
      </div>
      <div className="mt-3 flex flex-wrap gap-4 text-body-sm text-muted">
        {(['artist','project','confirmed','candidate'] as const).map(kind=><span key={kind} className="flex items-center gap-2"><span className="h-2.5 w-2.5 rounded-full" style={{backgroundColor:colors[kind]}}/>{kindLabel[kind]}</span>)}
      </div>
      {graph.shownMemories===0&&<p className="mt-3 text-body-sm text-muted">A biblioteca ainda não tem memórias neste foco. Novas memórias aparecerão aqui conforme forem registradas.</p>}
      <div className="mt-4 grid gap-3 sm:grid-cols-[1fr_1.2fr]">
        <label className="text-body-sm text-muted">Nó selecionado<select className="mt-1 w-full rounded-lg border border-border bg-input px-3 py-2 text-body text-text" value={selected} onChange={e=>setSelected(e.target.value)}>{graph.nodes.map(n=><option key={n.id} value={n.id}>{kindLabel[n.kind]} · {n.label}</option>)}</select></label>
        {node&&<div className="min-w-0 rounded-lg border border-border p-3"><p className="break-words text-body font-semibold text-text">{node.label}</p><p className="mt-1 text-body-sm text-muted">{kindLabel[node.kind]}{node.count!==undefined?' · '+node.count+' memórias':''}</p>{node.detail&&<p className="mt-2 whitespace-pre-wrap break-words text-body-sm text-text">{node.detail}</p>}</div>}
      </div>
      {graph.receipts.length>0&&<div className="mt-4 border-t border-border pt-3"><h3 className="text-body font-medium text-text">Contextos preparados</h3><p className="text-body-sm text-muted">Últimos recibos locais e telemetria quando o provedor informa tokens. Não equivalem a economia medida, cobrança ou prova de obediência da IA.</p>
        <ul className="mt-2 space-y-2">{graph.receipts.map((r,i)=><li key={r.projectName+r.preparedAt+i} className="text-body-sm text-text">{r.projectName} · {r.selections} memórias · {r.characters} caracteres de memória{r.usage&&<span className="block text-muted">{r.usage.provider} · prompt de {r.usage.promptCharacters.toLocaleString('pt-BR')} caracteres · {r.usage.reportedTotalTokens===null?'tokens totais não informados':r.usage.reportedTotalTokens.toLocaleString('pt-BR')+' tokens totais reportados'}{r.usage.reportedCachedInputTokens!==null?' · '+r.usage.reportedCachedInputTokens.toLocaleString('pt-BR')+' tokens de entrada em cache':''}</span>}</li>)}</ul>
      </div>}
    </>}
  </section>
}
