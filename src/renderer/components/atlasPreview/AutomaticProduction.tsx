import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Check, History, Image, Loader2, Pause, Play, RefreshCw, Sparkles, Upload } from 'lucide-react'
import type { Channel } from '../../../shared/types'
import { automationRunning, dependentReferenceJobs, displayImage, type PreviewAutomaticConfig, type PreviewProject, type PreviewReference, type PreviewReferenceJob, type PreviewReferenceRegenerateInput } from '../../../shared/atlasPreview/contracts'
import { getAtlasApi } from '../../lib/api'
import { Modal } from '../Modal'
import { ApprovedConcept, ConceptPanel, conceptStageText } from './ConceptPanel'
import { Button, Field } from './controls'
import { conceptErrorText, usePreviewConcept } from './usePreviewConcept'

const labels={analyzing:'Analisando a música',references:'Criando as referências',frames:'Gerando frames na timeline',review:'Revisão manual',paused:'Produção pausada',failed:'Geração interrompida'}
const statuses={waiting:'Aguardando referências',queued:'Na fila',running:'Gerando imagem…',ready:'Pronta',failed:'Falhou',uncertain:'Verificar no Flow'}
function directionText(d:NonNullable<NonNullable<PreviewProject['automation']>['direction']>):string{
  if(d.writing)return `${d.written} de ${d.total} cenas escritas. Pode levar alguns minutos; as imagens só começam depois.`
  const rest=d.total-d.written,rules=d.memories?` com ${d.memories} ${d.memories===1?'regra':'regras'} do Atlas Neural`:''
  return `${d.provider??'A IA'} escreveu ${d.written} de ${d.total} cenas${rules}.${rest?` ${rest===1?'1 cena ficou':rest+' cenas ficaram'} com o texto de proteção do Atlas.`:''}`
}
function jobVersions(job:PreviewReferenceJob,references:PreviewReference[]):PreviewReference[]{
  const seen=new Set<string>()
  const ids=[...(job.historyReferenceIds??[]),...(job.referenceId?[job.referenceId]:[])]
  const out:PreviewReference[]=[]
  for(const id of ids){
    if(seen.has(id))continue
    seen.add(id)
    const found=references.find(r=>r.id===id)
    if(found)out.push(found)
  }
  return out
}
export function AutomaticProduction({p,busy,imageModelOptions,onChangeImageModel,onStart,onPause,onResume,onFinish,onReconcile,onTimeline,onRegenerateReference,onSelectReferenceVersion,onImportReference,onSecondSinger,stage,stageDirty}:{
  p:PreviewProject;busy:boolean
  /** Mapa do palco e câmeras, na mesma tela. */
  stage:ReactNode;stageDirty:boolean
  /** Põe ou tira o segundo cantor do mapa. */
  onSecondSinger:(channelId:string|null)=>void
  imageModelOptions:{id:string;label:string}[]
  onChangeImageModel:(model:string|null)=>void
  onStart:(c:PreviewAutomaticConfig)=>void;onPause:()=>void;onResume:()=>void;onFinish:()=>void
  onReconcile:(confirmResetUnverified:boolean)=>Promise<unknown>|void
  onTimeline:()=>void
  onRegenerateReference:(input:PreviewReferenceRegenerateInput)=>Promise<unknown>|void
  onSelectReferenceVersion:(key:string,referenceId:string)=>Promise<unknown>|void
  onImportReference:(key:string)=>Promise<PreviewProject|undefined>|void
}){
  const a=p.automation
  const layout=p.layouts.find(l=>l.id===p.layoutId)!
  const [initialConfig]=useState<PreviewAutomaticConfig>(()=>a?.config??{formation:layout.entities.filter(e=>e.kind==='singer').length>1?'duo':'solo',secondaryChannelId:null,withBand:layout.entities.some(e=>e.kind==='musician'),presentation:'show',audience:true,brief:'',engine:'flow'})
  const concept=usePreviewConcept(p.id,!a,initialConfig)
  const {config,changeConfig:change}=concept
  const [channels,setChannels]=useState<Channel[]>([])
  const [channelsError,setChannelsError]=useState('')
  const [modalKey,setModalKey]=useState<string|null>(null)
  const [previewRefId,setPreviewRefId]=useState<string|null>(null)
  const [regenMode,setRegenMode]=useState(false)
  // O texto fica guardado por referência: fechar a janela ou uma recusa do Flow não apaga o que foi escrito.
  const [regenTexts,setRegenTexts]=useState<Record<string,{adjustment:string;prompt:string|null}>>({})
  const [includeDependents,setIncludeDependents]=useState(true)
  useEffect(()=>{let alive=true;getAtlasApi().channels.list({channelType:'music'}).then(v=>{if(alive)setChannels(v)}).catch(e=>{if(alive)setChannelsError(String(e))});return()=>{alive=false}},[])
  const idea=concept.idea
  const singer=layout.entities.find(e=>e.kind==='singer')?.name??p.channelName??'cantor'
  const locked=busy||concept.loading||concept.stage!==null
  // O mapa acompanha a dupla escolhida, inclusive a que já estava salva ou veio da conversa.
  const duoChannel=!a&&config.formation==='duo'?config.secondaryChannelId??null:null
  const syncedDuo=useRef('')
  useEffect(()=>{
    if(!duoChannel||locked||stageDirty)return
    const key=duoChannel+'|'+p.layoutId
    if(syncedDuo.current===key)return
    syncedDuo.current=key
    onSecondSinger(duoChannel)
  },[duoChannel,locked,stageDirty,p.layoutId,onSecondSinger])
  const duoMissing=config.formation==='duo'&&!config.secondaryChannelId
  const ready=p.scenes.filter(s=>displayImage(s)?.inputRevision===s.inputRevision).length
  const editExists=p.scenes.some(s=>s.locked||s.inputRevision!==1||s.images.length||s.generation||s.imagePrompt||s.videoPrompt||s.referenceIds.length||s.motion.length||!/^Corte \d+$/.test(s.title))
  const cannotGenerate=locked||editExists||duoMissing||stageDirty
  const running=automationRunning(a)&&!a?.interrupted
  const scenesBusy=p.scenes.some(s=>['queued','running','uncertain'].includes(s.generation?.status??''))
  const uncertainItems=[
    ...(a?.references.filter(j=>j.status==='uncertain').map(j=>({label:j.title,detail:j.error}))??[]),
    ...p.scenes.filter(s=>s.generation?.status==='uncertain').map(s=>({label:s.title,detail:s.generation?.error})),
  ]
  const allRefsReady=Boolean(a&&a.references.every(r=>r.status==='ready'))
  const activeJob=modalKey&&a?a.references.find(j=>j.key===modalKey)??null:null
  const regenText=activeJob?regenTexts[activeJob.key]:undefined
  const adjustment=regenText?.adjustment??'',customPrompt=regenText?.prompt??activeJob?.prompt??''
  const setRegenText=(patch:Partial<{adjustment:string;prompt:string|null}>)=>{if(modalKey)setRegenTexts(all=>({...all,[modalKey]:{...(all[modalKey]??{adjustment:'',prompt:null}),...patch}}))}
  const activeVersions=activeJob?jobVersions(activeJob,p.references):[]
  const viewedRef=activeVersions.find(r=>r.id===previewRefId)??activeVersions.find(r=>r.id===activeJob?.referenceId)??activeVersions.at(-1)??null
  const affectedDependents=activeJob&&a?dependentReferenceJobs(a.references,activeJob.key).filter(d=>d.status!=='waiting'||d.referenceId||d.flowSceneId):[]
  const activeInFlight=Boolean(activeJob&&['queued','running','uncertain'].includes(activeJob.status))

  function openReferenceModal(job:PreviewReferenceJob,openRegenerate:boolean){
    const versions=jobVersions(job,p.references)
    setModalKey(job.key)
    setPreviewRefId(job.referenceId??versions.at(-1)?.id??null)
    setRegenMode(openRegenerate)
    setIncludeDependents(true)
  }

  async function handleImportFromPc(key:string,updateModal=false){
    const next=await onImportReference(key)
    if(updateModal&&next?.automation){
      const updatedJob=next.automation.references.find(j=>j.key===key)
      if(updatedJob?.referenceId)setPreviewRefId(updatedJob.referenceId)
    }
  }

  async function submitRegenerate(){
    if(!activeJob)return
    const promptChanged=customPrompt.trim()&&customPrompt.trim()!==activeJob.prompt.trim()
    const payload:PreviewReferenceRegenerateInput={
      key:activeJob.key,
      ...(promptChanged?{prompt:customPrompt.trim()}:adjustment.trim()?{adjustment:adjustment.trim()}:{}),
      includeDependents:affectedDependents.length>0?includeDependents:false,
      confirmedPaidRun:true,
      uploadConsent:true,
    }
    setModalKey(null)
    if(await onRegenerateReference(payload))setRegenTexts(all=>{const next={...all};delete next[payload.key];return next})
  }

  return <div className="ap-auto">
    {!a?<>
      <div className="ap-auto-bar">
        <div>
          <h2>{idea?'Revise a ideia e gere a prévia':'Primeiro, a ideia do clipe'}</h2>
          <p className="ap-caption" role="status">{concept.stage?conceptStageText[concept.stage]:editExists?'Este Preview já tem direção manual. Crie outro para usar a produção automática sem perder as cenas.':duoMissing?'Escolha o segundo cantor para continuar.':stageDirty?'Salve o mapa de cenário e câmeras antes de gerar.':idea?'Ao aprovar, a IA escreve cada cena e as imagens saem no Flow, três por vez. Nenhum vídeo é gerado agora.':'A IA ouve a música e mostra história, roupas, cenário e câmera. Nada é gerado antes da sua aprovação.'}</p>
        </div>
        <div className="ap-stage-toolbar">
          {idea?<Button disabled={cannotGenerate} onClick={()=>onStart({...config,concept:idea})}><Sparkles size={16}/>{busy?'Preparando…':'Aprovar ideia e gerar prévia'}</Button>:<>
            <Button secondary disabled={cannotGenerate} onClick={()=>onStart(config)}>Gerar sem ver a ideia</Button>
            <Button disabled={locked||editExists||duoMissing} onClick={()=>void concept.ask().catch(e=>concept.setError(conceptErrorText(e)))}>{concept.stage?<Loader2 size={16} className="ap-spin"/>:<Sparkles size={16}/>} Analisar música e mostrar a ideia</Button>
          </>}
        </div>
      </div>
      {concept.error&&<div role="alert" className="ap-error">{concept.error} <button onClick={()=>concept.setError('')}>Fechar</button></div>}
      <section className="ap-panel">
        <div className="ap-panel-head"><h2>Direção artística</h2></div>
      <div className="ap-auto-config">
        <Field label="Tipo de apresentação"><select value={config.presentation} onChange={e=>{const presentation=e.target.value as PreviewAutomaticConfig['presentation'];change({presentation,audience:presentation==='show'})}} disabled={locked}><option value="show">Show ao vivo</option><option value="studio">Estúdio</option><option value="acoustic">Acústico</option><option value="clip">Videoclipe</option></select></Field>
        <Field label="Formação"><select value={config.formation} disabled={locked||stageDirty} title={stageDirty?'Salve o mapa antes de mudar a formação':undefined} onChange={e=>{const formation=e.target.value as PreviewAutomaticConfig['formation'];change({formation,secondaryChannelId:null});if(formation==='solo')onSecondSinger(null)}}><option value="solo">Cantor solo</option><option value="duo">Dupla / participação</option></select></Field>
        {config.formation==='duo'&&<Field label="Segundo cantor"><select value={config.secondaryChannelId??''} disabled={locked||stageDirty} title={stageDirty?'Salve o mapa antes de trocar o cantor':undefined} onChange={e=>change({secondaryChannelId:e.target.value||null})}><option value="">Selecione o cantor</option>{channels.filter(c=>c.id!==p.sourceChannelId&&c.name!==p.channelName).map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select>{channelsError&&<small>{channelsError}</small>}</Field>}
        <Field label="Modelo de imagem (Flow)"><select value={p.imageModel??''} disabled={locked} onChange={e=>onChangeImageModel(e.target.value||null)}><option value="">Padrão do Flow</option>{imageModelOptions.map(m=><option key={m.id} value={m.id}>{m.label}</option>)}</select></Field>
      </div>
      <div className="ap-stage-toolbar"><label className="ap-check"><input type="checkbox" checked={config.withBand} disabled={locked} onChange={e=>change({withBand:e.target.checked})}/> Com banda</label><label className="ap-check"><input type="checkbox" checked={config.audience} disabled={locked} onChange={e=>change({audience:e.target.checked})}/> Com plateia</label></div>
        <p className="ap-caption">Vídeos: cantor, banda e plateia cantando no ComfyUI; plateia reagindo, B-roll e o resto no Flow.</p>
        <Field label="O que você já tem em mente (opcional)"><textarea rows={3} placeholder="Ex.: show country gospel ao ar livre, fim de tarde, figurino elegante e palco de madeira…" maxLength={2500} disabled={locked} value={config.brief} onChange={e=>change({brief:e.target.value})}/></Field>
      <div className="ap-auto-checklist">{['CharacterSheet de cada cantor',...(config.withBand?['BandSheet da banda']:[]),'Microfone e pedestal','Cenário vazio','Palco frontal, lateral e reverso',...(config.audience?['Plateia vista do palco']:[]),'Frames sincronizados com a música'].map(v=><span key={v}><Check size={14}/>{v}</span>)}</div>
      </section>
      <ConceptPanel concept={concept} singer={singer} disabled={busy}/>
      {stage}
    </>:<>
      <section className="ap-panel">
        <div className="ap-panel-head"><div><h2>{a.interrupted?'Produção interrompida · retome quando quiser':a.direction?.writing&&a.status==='analyzing'?'A IA está escrevendo cada cena':labels[a.status]}</h2><p>{a.references.filter(r=>r.status==='ready').length}/{a.references.length} referências · {ready}/{p.scenes.length} frames</p></div><div className="ap-stage-toolbar">
        {running?<Button secondary disabled={busy} onClick={onPause}><Pause size={15}/> Pausar novos envios</Button>:a.status!=='review'&&<><Button disabled={busy} onClick={onResume}><Play size={15}/> Retomar produção</Button><Button secondary disabled={busy} onClick={onFinish}>Encerrar e editar</Button></>}
        <Button secondary onClick={onTimeline}><Play size={15}/> Abrir timeline</Button></div></div>
        <div className="ap-auto-progress"><div><span>Referências</span><progress max={Math.max(1,a.references.length)} value={a.references.filter(r=>r.status==='ready').length}/></div><div><span>Frames</span><progress max={Math.max(1,p.scenes.length)} value={ready}/></div></div>
        {a.direction&&<p className="ap-caption" role="status">{directionText(a.direction)}</p>}
        {a.error&&<p className="ap-error">{a.error}</p>}
        {uncertainItems.length>0&&<div className="ap-reconcile-box" role="region" aria-label="Reconciliação no Flow">
          <div>
            <strong>{uncertainItems.length} geração(ões) sem confirmação no Flow</strong>
            <p>{uncertainItems.slice(0,4).map(i=>i.label).join(', ')}{uncertainItems.length>4?` (+${uncertainItems.length-4})`:''}{uncertainItems[0]?.detail?` · ${uncertainItems[0].detail}`:''}</p>
          </div>
          <div className="ap-stage-toolbar">
            <Button disabled={busy} onClick={()=>void onReconcile(false)}><RefreshCw size={14}/> Reconciliar no Flow</Button>
            <Button secondary disabled={busy} onClick={()=>void onReconcile(true)}>Já conferi no Flow — liberar para reenviar</Button>
          </div>
        </div>}
        <p className="ap-caption">{a.status==='review'?'Revise a montagem, altere prompts, regenere ou importe do PC qualquer referência ou cena necessária. Nenhum vídeo foi gerado.':a.status==='paused'&&allRefsReady&&ready<p.scenes.length?'Referências prontas para revisão. Regenere no Flow ou importe do PC qualquer imagem que não ficou como você quer; quando aprovar todas, clique em Retomar produção para gerar os frames.':'A geração continua mesmo ao abrir a timeline. Pausar impede novos envios; tarefas já enviadas podem terminar.'}</p>
      </section>
      <section className="ap-panel">
        <div className="ap-panel-head"><div><h2>Referências da produção</h2><p>{scenesBusy?'Pause os frames em andamento para regenerar ou importar uma referência.':'Clique na imagem para ampliar, em Regenerar para refazer no Flow ou em Importar para enviar uma foto do PC.'}</p></div></div>
        <div className="ap-auto-refs">{a.references.map(j=>{
          const versions=jobVersions(j,p.references)
          const ref=p.references.find(r=>r.id===j.referenceId)??versions.at(-1)
          const inFlight=['queued','running','uncertain'].includes(j.status)
          const regenerating=Boolean(ref&&(inFlight||j.pendingRegenerate||j.status==='waiting'&&!j.referenceId))
          const activeVerIdx=j.referenceId?versions.findIndex(v=>v.id===j.referenceId)+1:0
          const canRegenerate=!busy&&!inFlight&&!scenesBusy&&a.phase!=='analyzing'
          const disableReason=a.phase==='analyzing'?'Aguarde a análise da música terminar':inFlight?'Aguarde esta referência terminar no Flow':scenesBusy?'Pause e aguarde os frames em andamento terminarem':undefined
          const statusLabel=j.pendingRegenerate?'Regenerando ao concluir…':regenerating&&j.status==='waiting'?'Aguardando regeneração':statuses[j.status]
          return <article className="ap-auto-ref" key={j.key}>
            {ref?<button type="button" className={'ap-auto-ref-image'+(regenerating?' ap-auto-ref-regenerating':'')} onClick={()=>openReferenceModal(j,false)} aria-label={'Ampliar '+j.title}>
              <img src={ref.url} alt={j.title}/>
              {regenerating&&<span className="ap-auto-ref-busy" aria-hidden="true"><Loader2 size={22} className="ap-spin"/></span>}
            </button>:<div className="ap-auto-ref-image ap-auto-placeholder">{['queued','running'].includes(j.status)?<Loader2 size={24} className="ap-spin"/>:<Image size={25}/>}</div>}
            <div className="ap-auto-ref-body">
              <strong>{j.title}</strong>
              <div className="ap-auto-ref-meta"><span>{statusLabel}</span>{versions.length>1&&<span className="ap-auto-ref-ver">{activeVerIdx?`v${activeVerIdx}/${versions.length}`:`${versions.length} versões`}</span>}</div>
              {j.error&&<small className="ap-auto-ref-err">{j.error}</small>}
              <div className="ap-auto-ref-actions">
                <Button secondary className="ap-auto-ref-btn" disabled={!canRegenerate} title={disableReason??'Regenerar esta referência no Flow'} onClick={()=>openReferenceModal(j,true)}><RefreshCw size={13}/> Regenerar</Button>
                <Button secondary className="ap-auto-ref-btn" disabled={!canRegenerate} title={disableReason??'Importar imagem do computador para esta referência'} onClick={()=>void handleImportFromPc(j.key)}><Upload size={13}/> Importar</Button>
                {versions.length>1&&<Button secondary className="ap-auto-ref-btn" disabled={busy||inFlight||scenesBusy} title="Comparar e restaurar versões anteriores" onClick={()=>openReferenceModal(j,false)}><History size={13}/> v{versions.length}</Button>}
              </div>
            </div>
          </article>
        })}</div>
      </section>
      {a.config.concept&&<ApprovedConcept idea={a.config.concept} singer={singer} config={a.config}/>}
      {stage}
      {activeJob&&<Modal open size="xl" title={activeJob.title} onClose={()=>setModalKey(null)}>
        <div className="ap-shell ap-ref-dialog">
          <div className="ap-panel-head">
            <p>{activeJob.pendingRegenerate?'Regenerando ao concluir…':statuses[activeJob.status]}</p>
            <div className="ap-stage-toolbar">
              <Button secondary disabled={busy||activeInFlight||scenesBusy||a.phase==='analyzing'} onClick={()=>void handleImportFromPc(activeJob.key,true)}><Upload size={14}/> Importar do PC</Button>
              {!regenMode&&<Button secondary disabled={busy||activeInFlight||scenesBusy||a.phase==='analyzing'} onClick={()=>setRegenMode(true)}><RefreshCw size={14}/> Regenerar</Button>}
            </div>
          </div>
          {viewedRef&&<div className="ap-ref-dialog-stage"><img src={viewedRef.url} alt={activeJob.title}/></div>}
          {activeVersions.length>1&&<div className="ap-ref-versions">
            <div className="ap-ref-versions-list">{activeVersions.map((ver,idx)=>{
              const isCurrent=ver.id===activeJob.referenceId
              const isViewed=ver.id===viewedRef?.id
              return <button type="button" key={ver.id} className={'ap-ref-ver-thumb'+(isViewed?' active':'')+(isCurrent?' current':'')} onClick={()=>setPreviewRefId(ver.id)}>
                <img src={ver.url} alt={`${activeJob.title} versão ${idx+1}`}/>
                <span>v{idx+1}{isCurrent?' · em uso':''}</span>
              </button>
            })}</div>
            {viewedRef&&viewedRef.id!==activeJob.referenceId&&<Button secondary disabled={busy||activeInFlight||scenesBusy} onClick={()=>{const targetId=viewedRef.id;const targetKey=activeJob.key;setModalKey(null);void onSelectReferenceVersion(targetKey,targetId)}}><Check size={14}/> Usar versão v{activeVersions.findIndex(v=>v.id===viewedRef.id)+1}</Button>}
          </div>}
          {regenMode&&<div className="ap-ref-regen-form">
            <Field label="O que ajustar na nova imagem (opcional)">
              <textarea rows={2} maxLength={1500} disabled={busy} placeholder="Ex.: sem chapéu, jaqueta escura, iluminação mais quente, manter violão visível…" value={adjustment} onChange={e=>setRegenText({adjustment:e.target.value})}/>
            </Field>
            <details className="ap-ref-prompt-details">
              <summary>Editar prompt completo (avançado)</summary>
              <textarea rows={4} maxLength={8000} disabled={busy} value={customPrompt} aria-label="Prompt completo" onChange={e=>setRegenText({prompt:e.target.value})}/>
            </details>
            {affectedDependents.length>0&&<label className="ap-check">
              <input type="checkbox" checked={includeDependents} disabled={busy} onChange={e=>setIncludeDependents(e.target.checked)}/>
              Regenerar também {affectedDependents.length} referência(s) dependente(s): {affectedDependents.map(d=>d.title).join(', ')}
            </label>}
            <p className="ap-caption">{a.status==='review'?'Gera nova imagem no Flow (pode consumir créditos) confirmando o direito de uso das referências. Os frames já prontos não serão refeitos automaticamente; você escolhe depois na aba Montagem.':'Gera nova imagem no Flow (pode consumir créditos) confirmando o direito de uso das referências e pausa ao concluir as referências para você revisar antes dos frames.'}</p>
            <div className="ap-ref-regen-actions">
              <Button secondary disabled={busy} onClick={()=>setRegenMode(false)}>Cancelar</Button>
              <Button disabled={busy||activeInFlight||scenesBusy} onClick={()=>void submitRegenerate()}><RefreshCw size={14}/> Regenerar no Flow</Button>
            </div>
          </div>}
        </div>
      </Modal>}
    </>}
  </div>
}
