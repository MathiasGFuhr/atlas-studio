import { useEffect,useState } from 'react'
import { Telescope } from 'lucide-react'
import type { NeuralKnowledgeFormat,NeuralKnowledgeSnapshot } from '../../../shared/neural/contracts'
import { getAtlasApi } from '../../lib/api'
const formats:Record<NeuralKnowledgeFormat,string>={live:'Show ao vivo',album:'Álbum visual / DVD',studio:'Estúdio',acoustic:'Acústico',outdoor:'Externa',narrative:'Narrativo',cinematic:'Cinematográfico',performance:'Performance',documentary:'Documentário',hybrid:'Híbrido'}

export function NeuralKnowledgePanel({accountId}:{accountId:string}){
  const api=getAtlasApi()
  const [format,setFormat]=useState<NeuralKnowledgeFormat>('cinematic')
  const [data,setData]=useState<NeuralKnowledgeSnapshot|null>(null)
  const [error,setError]=useState('')
  const [open,setOpen]=useState(false)
  useEffect(()=>{
    if(!open)return
    let valid=true;setData(null);setError('')
    void api.neural.getKnowledge({expectedAccountId:accountId,format}).then(next=>{if(valid)setData(next)}).catch(()=>{if(valid)setError('Biblioteca técnica indisponível.')})
    return()=>{valid=false}
  },[accountId,api,format,open])
  return <section aria-labelledby="neural-knowledge-title" className="mt-5 max-w-4xl rounded-2xl bg-card p-5 sm:p-7">
    <h2 id="neural-knowledge-title" className="flex items-center gap-3 text-title font-semibold text-text"><Telescope className="h-5 w-5" aria-hidden="true"/>Biblioteca de técnicas</h2>
    <p className="mt-1 text-body-sm text-muted">Orientações de direção e revisão por formato, reaproveitando o conhecimento técnico já catalogado no Atlas. Consulta offline.</p>
    <button type="button" aria-expanded={open} className="mt-3 rounded-lg border border-border px-3 py-2 text-body-sm text-text hover:bg-hover" onClick={()=>setOpen(v=>!v)}>{open?'Recolher biblioteca':'Explorar técnicas'}</button>
    {open&&<>
      <label className="mt-4 block text-body-sm text-muted">Formato editorial
        <select className="mt-1 w-full rounded-lg border border-border bg-input px-3 py-2 text-body text-text" value={format} onChange={e=>setFormat(e.target.value as NeuralKnowledgeFormat)}>{Object.entries(formats).map(([id,label])=><option value={id} key={id}>{label}</option>)}</select>
      </label>
      {error&&<p role="alert" className="mt-3 text-body-sm text-danger">{error}</p>}
      {!data&&!error&&<p role="status" className="mt-3 text-body-sm text-muted">Consultando catálogo local…</p>}
      {data&&<div className="mt-4 space-y-4">
        <div className="rounded-lg border border-border p-3"><h3 className="text-body font-semibold text-text">{data.title} · Direção</h3>{data.direction.map((line,i)=><p className="mt-2 text-body-sm text-text" key={i}>{line}</p>)}</div>
        <div className="rounded-lg border border-border p-3"><h3 className="text-body font-semibold text-text">Revisão de qualidade</h3>{data.review.map((line,i)=><p className="mt-2 text-body-sm text-text" key={i}>{line}</p>)}</div>
        <div><h3 className="text-body font-semibold text-text">Fontes indicadas</h3><p className="text-body-sm text-muted">Catálogo curado; páginas e vídeos não consultados nesta sessão. Não são licenças de uso de mídia.</p>
          <ul className="mt-2 divide-y divide-border-soft">{data.sources.map(source=><li key={source.url} className="py-3"><p className="text-body-sm font-medium text-text">{source.title}</p><p className="break-all text-body-sm text-muted">{source.url}</p>{source.principles.map((principle,i)=><p key={i} className="mt-2 text-body-sm text-text">{principle}</p>)}</li>)}</ul>
        </div>
        <p className="rounded-lg bg-elevated p-3 text-body-sm text-muted">{data.onlineResearch.reason} Nenhuma nova pesquisa ou análise de mídia foi executada.</p>
      </div>}
    </>}
  </section>
}
