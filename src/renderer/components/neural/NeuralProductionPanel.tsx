import { useEffect, useRef, useState } from 'react'
import { getAtlasApi, isElectronRuntime } from '../../lib/api'
import { NeuralActionFields } from './NeuralActionFields'
import { NEURAL_ACTION_SPECS, NEURAL_FENCED_STATES, neuralActionSpec, parseNeuralProductionAction, type NeuralProductionAction, type NeuralProductionPlanView, type NeuralProductionProject,
  type NeuralProductionStatusLine, type NeuralProductionWorkspace } from '../../../shared/neural/productionActions'
const button='rounded-lg border border-border px-3 py-2 text-body-sm text-text hover:bg-hover disabled:opacity-50'
const field='mt-1 w-full rounded-lg border border-border bg-card px-3 py-2 text-body-sm text-text'
const stateLabels:Record<NeuralProductionPlanView['state'],string>={
  proposed:'Proposta sem efeito',started:'Iniciada — resultado não comprovado',uncertain:'Resultado incerto — não repetir',
  submitted:'Submissão registrada — trabalho não concluído',observed:'Resultado canônico observado',
  completed:'Conclusão canônica verificada',failed:'Falha terminal registrada',
  rejected:'Recusada antes de qualquer efeito',closed:'Encerrada por você sem comprovação',
}
export function NeuralProductionPanel({accountId}:{accountId:string}){
  const api=getAtlasApi()
  const [projects,setProjects]=useState<NeuralProductionProject[]|null>(null)
  const [projectId,setProjectId]=useState('')
  const [workspace,setWorkspace]=useState<NeuralProductionWorkspace|null>(null)
  const [plan,setPlan]=useState<NeuralProductionPlanView|null>(null)
  const [action,setAction]=useState<Record<string,unknown>|null>(null)
  const [usd,setUsd]=useState('5'),[minutes,setMinutes]=useState('60')
  const [budget,setBudget]=useState<NeuralProductionStatusLine[]|null>(null)
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('')
  const mounted=useRef(true),sequence=useRef(0),pending=useRef(false)
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;sequence.current++}},[accountId])
  const query={expectedAccountId:accountId,projectId}
  const fencedLanes=new Set(workspace?.history.filter(r=>NEURAL_FENCED_STATES.includes(r.state)).map(r=>r.lane))
  const spec=neuralActionSpec(action?.kind)
  const fenced=!!spec&&fencedLanes.has(spec.lane)
  function run(fn:(current:()=>boolean)=>Promise<void>,message:string){
    if(pending.current||!mounted.current)return
    pending.current=true;setBusy(true);setError('');setNotice('')
    const token=++sequence.current
    const current=()=>mounted.current&&token===sequence.current
    void fn(current).catch(()=>{if(current())setError(message)}).finally(()=>{if(current()){pending.current=false;setBusy(false)}})
  }
  const refresh=()=>run(async current=>{
    setPlan(null);setAction(null);setWorkspace(null);setBudget(null)
    const result=await api.neural.getProductionWorkspace(query)
    if(current()){
      if(result.projectId!==projectId)throw Error()
      setWorkspace(result)
    }
  },'Não foi possível consultar o projeto autorizado.')
  function loadProjects(){
    run(async current=>{setProjects(null);setProjectId('');setWorkspace(null);setPlan(null);setAction(null);setBudget(null)
      if(!isElectronRuntime())throw Error()
      const result=await api.neural.listProductionProjects({expectedAccountId:accountId})
      if(current())setProjects(result)
    },'Não foi possível consultar os projetos de produção no aplicativo.')
  }
  function submitPlan(){
    const parsed=parseNeuralProductionAction(action)
    if(!parsed||!workspace?.historyAvailable||fenced||plan)return
    run(async current=>{
      const result=await api.neural.proposeProductionAction({...query,action:parsed})
      if(current()){
        if(result.projectId!==projectId||result.actionKind!==parsed.kind||result.state!=='proposed'||result.expiresAt<=Date.now())throw Error()
        setPlan(result)
      }
    },'Proposta não criada. Ative Ações nesta sessão, confira os campos e o vínculo do projeto.')
  }
  function confirm(){
    if(!plan||plan.expiresAt<=Date.now())return
    const reviewed=plan
    run(async current=>{
      setPlan(null);setAction(null);setWorkspace(null)
      const result=await api.neural.confirmProductionAction({...query,planId:reviewed.id,planHash:reviewed.hash})
      if(!current())return
      if(result.projectId!==projectId||result.id!==reviewed.id||result.hash!==reviewed.hash)throw Error()
      setNotice(result.state==='proposed'?'Confirmação cancelada; nenhum efeito iniciado.':stateLabels[result.state])
      const next=await api.neural.getProductionWorkspace(query)
      if(current()&&next.projectId===projectId)setWorkspace(next)
    },'Resultado não confirmado. Atualize o histórico antes de qualquer tentativa; não repita a operação.')
  }
  function reconcile(record:NeuralProductionPlanView){
    run(async current=>{
      const result=await api.neural.reconcileProductionAction({...query,planId:record.id})
      if(!current())return
      if(result.id!==record.id||result.hash!==record.hash||result.projectId!==projectId)throw Error()
      setNotice(stateLabels[result.state])
      const next=await api.neural.getProductionWorkspace(query)
      if(current()&&next.projectId===projectId)setWorkspace(next)
    },'Não foi possível provar o estado terminal. Não foi solicitada nova geração.')
  }
  function close(record:NeuralProductionPlanView){
    run(async current=>{
      const result=await api.neural.closeProductionAction({...query,planId:record.id})
      if(!current())return
      if(result.id!==record.id||result.projectId!==projectId)throw Error()
      setNotice(stateLabels[result.state])
      const next=await api.neural.getProductionWorkspace(query)
      if(current()&&next.projectId===projectId)setWorkspace(next)
    },'O registro não pôde ser encerrado: ainda há trabalho verificável ou em andamento.')
  }
  return <section className="mt-4 rounded-2xl bg-card p-5 sm:p-7" aria-label="Produção do Atlas Neural" aria-busy={busy}>
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0 flex-1"><h2 className="text-title font-semibold text-text">Produção e publicação</h2>
        <p className="mt-1 text-body-sm text-muted">Consulte dados registrados do projeto, planeje GPU e prepare ações de produção. Para executar propostas, ative Ações nesta sessão; uma confirmação nativa será exigida.</p></div>
      <button className={button} disabled={busy} type="button" onClick={loadProjects}>Consultar projetos</button>
    </div>
    {projects&&<div className="mt-3 space-y-2">
      <label className="block text-body-sm text-text">Projeto<select className={field} value={projectId} disabled={busy} onChange={e=>{
        setProjectId(e.target.value);setWorkspace(null);setPlan(null);setAction(null);setBudget(null);setError('');setNotice('')
      }}><option value="">Selecione</option>{projects.map(p=><option key={p.projectId} value={p.projectId}>{p.label}</option>)}</select></label>
      <button className={button} disabled={!projectId||busy} type="button" onClick={refresh}>Atualizar estado e histórico</button>
    </div>}
    {workspace&&<div className="mt-4 space-y-4">
      {workspace.sections.map(section=><div className="rounded-lg border border-border p-3" key={section.name}>
        <h3 className="font-medium text-text">{section.label}</h3>
        {section.lines.length===0?<p className="text-body-sm text-muted">Sem registros verificados nesta consulta.</p>:
        <dl className="mt-2 space-y-1 text-body-sm">{section.lines.map((line,index)=><div key={index} className="flex flex-wrap gap-x-2"><dt className="text-muted">{line.label}:</dt><dd className="min-w-0 break-words text-text">{line.value}</dd></div>)}</dl>}
        {section.name==='gpu'&&<div className="mt-3 border-t border-border pt-3">
          <p className="text-body-sm text-muted">Estimativa local; não consulta ou contrata GPU e não reserva orçamento.</p>
          <form className="mt-2 flex flex-wrap items-end gap-2" onSubmit={e=>{
            e.preventDefault()
            run(async current=>{setBudget(null);const result=await api.neural.planRunPodBudget({...query,maxUsd:Number(usd),maxMinutes:Number(minutes)});if(current())setBudget(result)},'Não há taxa horária local elegível para este planejamento.')
          }}><label className="text-body-sm text-text">Limite desejado (US$)<input className={field} type="number" min=".01" max="10000" step=".01" value={usd} onChange={e=>{setUsd(e.target.value);setBudget(null)}} required disabled={busy}/></label>
            <label className="text-body-sm text-text">Tempo máximo (min)<input className={field} type="number" min="1" max="1440" step="1" value={minutes} onChange={e=>{setMinutes(e.target.value);setBudget(null)}} required disabled={busy}/></label>
            <button type="submit" className={button} disabled={busy}>Calcular</button>
          </form>
          {budget&&<dl className="mt-2 text-body-sm">{budget.map((line,i)=><div key={i}><dt className="inline text-muted">{line.label}: </dt><dd className="inline text-text">{line.value}</dd></div>)}</dl>}
        </div>}
      </div>)}
      {!workspace.historyAvailable?<p className="text-body-sm text-danger">Registro durável indisponível; ações desativadas, somente consulta.</p>:
      <div className="space-y-3 rounded-lg border border-border p-3">
        <h3 className="font-medium text-text">Preparar proposta</h3>
        <p className="text-body-sm text-muted">Escolha uma ação disponível. Uma ação sem resultado comprovado bloqueia apenas outras do mesmo tipo; pausar filas continua possível.</p>
        <div className="flex flex-wrap gap-2">
          {NEURAL_ACTION_SPECS.map(s=>s.blank&&<button key={s.kind} type="button" className={button} disabled={busy||!!plan} onClick={()=>setAction(structuredClone(s.blank!.action))}>{s.blank.label}</button>)}
        </div>
        {workspace.options.length>0&&<ul className="max-h-64 space-y-2 overflow-auto">
          {workspace.options.map((opt,i)=><li key={i} className="rounded-lg border border-border p-2"><p className="break-words text-body-sm text-text">{opt.label}</p><p className="text-body-sm text-muted">{opt.detail}</p><button type="button" className={button+' mt-1'} disabled={busy||!!plan} onClick={()=>setAction(opt.action)}>Selecionar</button></li>)}
        </ul>}
        {action&&spec&&<NeuralActionFields spec={spec} action={action} disabled={busy||!!plan} onChange={setAction}/>}
        {fenced&&<p className="text-body-sm text-danger">Já existe uma ação deste tipo sem resultado comprovado. Verifique o resultado no histórico antes de iniciar outra.</p>}
        {action&&!plan&&<button className={button} type="button" disabled={busy||fenced||!parseNeuralProductionAction(action)} onClick={submitPlan}>Gerar plano para revisão</button>}
        {plan&&<div className="rounded-lg border border-border p-3">
          <h4 className="font-medium text-text">{plan.title}</h4>
          {plan.detail.map((line,i)=><p className="mt-1 whitespace-pre-wrap break-all text-body-sm text-text" key={i}>{line}</p>)}
          <p className="mt-2 text-body-sm text-muted">Expira às {new Date(plan.expiresAt).toLocaleTimeString('pt-BR')}</p>
          <div className="mt-2 flex flex-wrap gap-2"><button className={button} type="button" disabled={busy||Date.now()>=plan.expiresAt} onClick={confirm}>Revisar na janela do aplicativo</button><button className={button} type="button" disabled={busy} onClick={()=>{setPlan(null);setAction(null)}}>Descartar revisão</button></div>
        </div>}
      </div>}
      <div><h3 className="font-medium text-text">Histórico de produção</h3>
        <ul className="mt-2 space-y-2">{workspace.history.map(item=><li key={item.id} className="rounded-lg border border-border p-3"><p className="font-medium text-text">{item.title}</p><p className="text-body-sm text-muted">{stateLabels[item.state]} · {new Date(item.createdAt).toLocaleString('pt-BR')}</p>
          {NEURAL_FENCED_STATES.includes(item.state)&&<button type="button" className={button+' mt-1'} disabled={busy} onClick={()=>reconcile(item)}>Verificar resultado sem reenviar</button>}
          {NEURAL_FENCED_STATES.includes(item.state)&&<button type="button" className={button+' ml-2 mt-1'} disabled={busy} onClick={()=>close(item)}>Encerrar sem comprovação</button>}
        </li>)}</ul>{workspace.history.length===0&&<p className="text-body-sm text-muted">Nenhum registro apresentado.</p>}
      </div>
    </div>}
    {busy&&<p className="mt-3 text-body-sm text-muted" role="status">Verificando dados do projeto…</p>}
    {error&&<p className="mt-3 text-body-sm text-danger" role="alert">{error}</p>}
    {notice&&<p className="mt-3 text-body-sm text-text" role="status">{notice}</p>}
  </section>
}
