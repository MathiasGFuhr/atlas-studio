import { useEffect, useRef, useState } from 'react'
import { Globe2 } from 'lucide-react'
import { NEURAL_WEB_TOPIC_LABELS, type NeuralWebTopic, type NeuralWebResearchSnapshot, type NeuralWebReference } from '../../../shared/neural/contracts'
import { getAtlasApi } from '../../lib/api'

const field='min-h-10 w-full rounded-lg border border-border bg-input px-3 py-2 text-body text-text focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent'
const button='min-h-10 rounded-lg border border-border px-3 py-2 text-body-sm font-medium text-text hover:bg-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50'
const primary='min-h-10 rounded-lg bg-accent px-3 py-2 text-body-sm font-semibold text-on-accent hover:bg-accent-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50'
const outcomes:Record<NeuralWebResearchSnapshot['result'],string>={
  idle:'',
  cached:'Referências reaproveitadas do cache local. Nenhuma nova consulta.',
  fetched:'Referências encontradas e salvas localmente.',
  no_results:'Não foram encontrados trechos válidos para este tema.',
  unavailable:'A fonte não respondeu com dados válidos. Não haverá nova tentativa automática.',
  throttled:'Limite de consultas atingido ou pausa temporária da fonte. Nenhuma tentativa adicional.'
}

export function NeuralWebResearchPanel({accountId,enabled,busy:parentBusy,toggle,onUpdated}:{accountId:string;enabled:boolean;busy:boolean;toggle:()=>void;onUpdated:()=>void}){
  const api=getAtlasApi()
  const [topic,setTopic]=useState<NeuralWebTopic>('lighting')
  const [data,setData]=useState<NeuralWebResearchSnapshot|null>(null)
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const [message,setMessage]=useState('')
  const [selected,setSelected]=useState<NeuralWebReference|null>(null)
  const [rule,setRule]=useState('')
  const mounted=useRef(true)
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false}},[])
  useEffect(()=>{
    if(!enabled)return
    let active=true
    setData(null);setSelected(null);setRule('');setError('');setMessage('')
    void api.neural.getWebResearch({expectedAccountId:accountId,topic})
      .then(next=>{if(active)setData(next)})
      .catch(()=>{if(active)setError('Não foi possível carregar a pesquisa local.')})
    return()=>{active=false}
  },[accountId,api,enabled,topic])
  async function search(){
    if(busy||!data?.enabled)return
    setBusy(true);setError('');setMessage('');setSelected(null)
    try{
      const result=await api.neural.runWebResearch({expectedAccountId:accountId,topic,confirmPublicSearch:true})
      if(mounted.current){setData(result);setMessage(outcomes[result.result])}
    }catch{if(mounted.current)setError('Pesquisa não autorizada ou indisponível. Confira sua configuração.')}
    finally{if(mounted.current)setBusy(false)}
  }
  async function refreshLimits(){
    if(busy)return
    setBusy(true);setError('')
    try{
      const next=await api.neural.getWebResearch({expectedAccountId:accountId,topic})
      if(mounted.current){setData(next);setSelected(null);setRule('')}
    }catch{if(mounted.current)setError('Não foi possível atualizar os limites.')}
    finally{if(mounted.current)setBusy(false)}
  }
  async function changeLimit(limit:number){
    if(busy)return
    setBusy(true);setError('')
    try{
      await api.neural.setWebBudget({expectedAccountId:accountId,dailyRequestLimit:limit})
      const next=await api.neural.getWebResearch({expectedAccountId:accountId,topic})
      if(mounted.current)setData(next)
    }catch{if(mounted.current)setError('Não foi possível alterar o limite.')}
    finally{if(mounted.current)setBusy(false)}
  }
  async function saveCandidate(){
    if(busy||!selected||!data?.cache||!rule.trim())return
    setBusy(true);setError('');setMessage('')
    try{
      const created=await api.neural.createWebCandidate({expectedAccountId:accountId,topic,receipt:data.cache.receipt,sourceId:selected.id,rule})
      if(mounted.current){
        setSelected(null);setRule('')
        setMessage(created.status==='confirmed'?'Esta regra já está confirmada na biblioteca.':'Regra candidata registrada. Revise e confirme na biblioteca de memórias.')
        onUpdated()
      }
    }catch{if(mounted.current)setError('Não foi possível registrar a regra. A referência pode ter expirado ou já existir uma regra diferente para ela.')}
    finally{if(mounted.current)setBusy(false)}
  }

  const remaining=data?Math.max(0,data.dailyRequestLimit-data.requestsUsed):0
  const cooldown=!!data?.cooldownUntil&&Date.parse(data.cooldownUntil)>Date.now()
  return <section aria-labelledby="neural-web-title" className="mt-5 max-w-4xl rounded-2xl bg-card p-5 sm:p-7">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0 flex-1">
        <h2 id="neural-web-title" className="flex items-center gap-3 text-title font-semibold text-text"><Globe2 aria-hidden="true" className="h-5 w-5"/>Aprendizado pela web</h2>
        <p className="mt-1 text-body-sm text-muted">Pesquisa pública na Wikipédia em inglês, por temas técnicos escolhidos aqui. Nenhum dado do projeto, mídia ou prompt é enviado. A pesquisa não usa Gemini nem outro modelo.</p>
      </div>
      <button type="button" className={button} aria-pressed={enabled} disabled={parentBusy} onClick={toggle}>{enabled?'Desativar pesquisa':'Ativar pesquisa'}</button>
    </div>
    {!enabled?<p className="mt-3 text-body-sm text-muted">Desligada: não haverá consultas externas. As memórias revisadas continuam na biblioteca.</p>:<>
      {error&&<p role="alert" className="mt-3 text-body-sm text-danger">{error}</p>}
      {!data&&!error&&<p role="status" className="mt-3 text-body-sm text-muted">Carregando preferências locais…</p>}
      {data&&<div className="mt-4 space-y-4">
        <div className="grid gap-3 border-y border-border py-3 sm:grid-cols-2">
          <div><p className="text-body-sm text-muted">Tokens de IA desta pesquisa</p><p className="text-title font-semibold text-text">{data.modelTokensUsed} / {data.modelTokenLimit}</p><p className="text-body-sm text-muted">Nenhuma chamada ao modelo.</p></div>
          <div>
            <p className="text-body-sm text-muted">Consultas nas últimas 24 horas</p>
            <p className="text-title font-semibold text-text">{data.requestsUsed} / {data.dailyRequestLimit}</p>
            <label className="mt-2 block text-body-sm text-muted">Limite diário
              <select className={field+' mt-1'} value={data.dailyRequestLimit} disabled={busy} onChange={e=>void changeLimit(Number(e.target.value))}>
                {[1,2,3,4,5,6].map(n=><option key={n} value={n}>{n} {n===1?'consulta':'consultas'}</option>)}
              </select>
            </label>
          </div>
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <label className="min-w-48 flex-1 text-body-sm text-muted">Tema de estudo
            <select className={field+' mt-1'} value={topic} disabled={busy} onChange={e=>setTopic(e.target.value as NeuralWebTopic)}>
              {Object.entries(NEURAL_WEB_TOPIC_LABELS).map(([id,label])=><option key={id} value={id}>{label}</option>)}
            </select>
          </label>
          <button type="button" className={primary} disabled={busy||(!data.cache&&(remaining===0||cooldown))} onClick={()=>void search()}>{busy?'Aguarde…':data.cache?'Reutilizar referências':'Pesquisar na web'}</button>
        </div>
        {cooldown&&<p className="text-body-sm text-muted">Nova consulta liberada após {new Date(data.cooldownUntil!).toLocaleString('pt-BR')}. Atualize os limites após esse horário.</p>}
        {(cooldown||remaining===0)&&<button type="button" className={button} disabled={busy} onClick={()=>void refreshLimits()}>Atualizar limites locais</button>}
        {message&&<p role="status" className="text-body-sm text-text">{message}</p>}
        {data.cache&&<div className="space-y-3">
          <p className="text-body-sm text-muted">Consulta de {new Date(data.cache.fetchedAt).toLocaleString('pt-BR')} · cache até {new Date(data.cache.expiresAt).toLocaleDateString('pt-BR')}. Trechos são dados externos não verificados; sugestões são heurísticas locais, não orientação comprovada.</p>
          {!data.cache.references.length&&<p className="text-body-sm text-muted">Nenhuma referência disponível neste cache.</p>}
          {data.cache.references.map(ref=><article className="rounded-lg border border-border p-3" key={ref.id}>
            <h3 className="text-body font-semibold text-text break-words">{ref.title}</h3>
            <p className="mt-1 break-all text-body-sm text-muted">{ref.url}</p>
            <p className="mt-2 break-words text-body-sm text-text">{ref.excerpt}</p>
            {ref.suggestions.length>0&&<ul className="mt-3 list-disc pl-5 text-body-sm text-muted">{ref.suggestions.map(s=><li key={s}>{s}</li>)}</ul>}
            <button type="button" className={button+' mt-3'} disabled={busy} onClick={()=>{setSelected(ref);setRule(ref.suggestions[0]??'');setMessage('')}}>Propor regra pessoal</button>
            {selected?.id===ref.id&&<div className="mt-3 space-y-2">
              <label className="block text-body-sm text-muted">Escreva ou revise a regra em suas palavras
                <textarea className={field+' mt-1'} rows={3} maxLength={420} disabled={busy} value={rule} onChange={e=>setRule(e.target.value)}/>
              </label>
              <div className="flex flex-wrap gap-2"><button className={primary} type="button" disabled={busy||!rule.trim()} onClick={()=>void saveCandidate()}>Salvar candidata</button><button className={button} type="button" disabled={busy} onClick={()=>{setSelected(null);setRule('')}}>Cancelar</button></div>
              <p className="text-body-sm text-muted">A regra só entra no contexto do Neural após confirmação na biblioteca e ativação do contexto inteligente.</p>
            </div>}
          </article>)}
        </div>}
      </div>}
    </>}
  </section>
}
