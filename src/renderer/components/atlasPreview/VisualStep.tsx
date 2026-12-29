import { useState, type ReactNode } from 'react'
import { Check, Image, Loader2, Map as MapIcon, MessageSquare, Pause, Play, RefreshCw, Upload } from 'lucide-react'
import { automationRunning, dependentReferenceJobs, displayImage, type PreviewProject, type PreviewReference, type PreviewReferenceJob, type PreviewReferenceRegenerateInput } from '../../../shared/atlasPreview/contracts'
import { isReferenceDependentStale, staleDependentReferenceJobs } from '../../../shared/atlasPreview/referenceConsistency'
import type { PlaybackStore } from '../../lib/editor/playbackStore'
import { Modal } from '../Modal'
import { Button, Field, thumbUrl } from './controls'
import { getAtlasApi } from '../../lib/api'
import { applyVisualToAll } from './showView'
import type { ShowSongContext } from './useShow'
import { uncertainImages, uncertainNames, uncertainTitle, type PreviewStep } from './previewSteps'
import { StepAction } from './StepHeader'
import { PreviewAiChatPanel } from './PreviewAiChatPanel'
import type { PreviewAiChatSession } from './usePreviewAiChat'

const statuses={waiting:'Aguardando a vez',queued:'Na fila',running:'Criando…',ready:'Pronta',failed:'Falhou',uncertain:'Conferir no Flow'}
function directionText(d:NonNullable<NonNullable<PreviewProject['automation']>['direction']>):string{
  if(d.writing)return `${d.written} de ${d.total} cenas escritas`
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
export function visualTitle(p:PreviewProject):string{
  const a=p.automation
  if(!a)return 'O visual aparece aqui'
  if(a.interrupted||a.status==='failed')return 'A criação das imagens parou'
  if(a.status==='paused')return 'Criação pausada'
  if(a.status==='analyzing')return a.direction?.writing?'Criando o visual e escrevendo as cenas':'Analisando a música'
  if(a.status==='references')return `Criando o visual do ${p.showId?'show':'clipe'}`
  return `Este é o visual do ${p.showId?'show':'clipe'}`
}
/** Referências que a IA não conseguiu acertar, com o motivo. */
function reviewNotes(p:PreviewProject):{key:string;title:string;note:string}[]{
  return (p.automation?.references??[]).flatMap(j=>{
    const mark=p.automation?.imageReview?.references[j.key]
    return mark?.state==='person'&&mark.imageId===j.referenceId?[{key:j.key,title:j.title,note:mark.notes.join(' · ')}]:[]
  })
}
function visualText(p:PreviewProject,fixed=false):string{
  const look=fixed?'Clique numa imagem para ver grande.':'Clique numa imagem para ver grande, trocar ou pedir outra.'
  const a=p.automation!
  if(a.interrupted||a.status==='failed')return 'O que ficou pronto está guardado. Continue quando quiser.'
  if(a.status==='paused'&&reviewNotes(p).length)return 'A IA ainda vê defeito nas imagens apontadas abaixo. Troque ou crie outra; se estiverem boas para você, continue para criar as cenas.'
  if(a.status==='paused')return a.references.every(r=>r.status==='ready')?'Confira as imagens. Quando estiver do seu gosto, continue para criar as cenas.':'Nenhum pedido novo é enviado enquanto estiver pausado. O que já foi enviado pode terminar.'
  if(a.status==='analyzing')return a.direction?.writing?'As imagens são criadas enquanto a IA escreve cada cena. Pode sair desta tela.':'As imagens começam logo depois disso. Pode sair desta tela.'
  if(a.status==='references'&&a.imageReview?.checking)return 'A IA está comparando estas imagens com as fotos oficiais antes de criar as cenas. Pode sair desta tela.'
  if(a.status==='references')return 'As cenas começam sozinhas quando estas imagens ficarem prontas. Pode sair desta tela.'
  if(a.status==='frames')return 'As cenas já estão sendo criadas a partir dele. '+look
  return look
}
export function VisualStep({p,busy,slot,modelField,aiPicker,chat,store,selectedRefKey,onSelectRefKey,videoRunning,onFocusScene,onGenerateScenes,onRegenerateReferenceFromChat,onOpenStage,onPause,onResume,onFinish,onReconcile,onRegenerateReference,onSelectReferenceVersion,onImportReference,onStep,show,onVisualApplied}:{
  p:PreviewProject;busy:boolean;slot:HTMLElement|null;modelField:ReactNode;aiPicker?:ReactNode
  chat?:PreviewAiChatSession;store?:PlaybackStore;selectedRefKey?:string|null;onSelectRefKey?:(key:string|null)=>void;videoRunning?:boolean
  onFocusScene?:(sceneId:string|undefined,startSec:number|undefined)=>void;onGenerateScenes?:(sceneIds:string[])=>void;onRegenerateReferenceFromChat?:(key:string)=>void
  onOpenStage:()=>void;onPause:()=>void;onResume:()=>void;onFinish:()=>void
  onReconcile:(confirmResetUnverified:boolean)=>Promise<unknown>|void
  onRegenerateReference:(input:PreviewReferenceRegenerateInput)=>Promise<unknown>|void
  onSelectReferenceVersion:(key:string,referenceId:string)=>Promise<unknown>|void
  onImportReference:(key:string)=>Promise<PreviewProject|undefined>|void
  onStep:(step:PreviewStep)=>void
  /** Num show, o visual só muda na música que o criou. */
  show?:ShowSongContext;onVisualApplied?:(p:PreviewProject)=>void
}){
  const a=p.automation
  const [modalKey,setModalKey]=useState<string|null>(null)
  const [previewRefId,setPreviewRefId]=useState<string|null>(null)
  const [regenMode,setRegenMode]=useState(false)
  const [chatFocusSignal,setChatFocusSignal]=useState(0)
  // O texto fica guardado por referência: fechar a janela ou uma recusa do Flow não apaga o que foi escrito.
  const [regenTexts,setRegenTexts]=useState<Record<string,{adjustment:string;prompt:string|null}>>({})
  const [includeDependents,setIncludeDependents]=useState(true)
  const ready=p.scenes.filter(s=>displayImage(s)?.inputRevision===s.inputRevision).length
  const running=automationRunning(a)&&!a?.interrupted
  const scenesBusy=p.scenes.some(s=>['queued','running','uncertain'].includes(s.generation?.status??''))
  const uncertainItems=uncertainImages(p)
  const activeJob=modalKey&&a?a.references.find(j=>j.key===modalKey)??null:null
  const selectedReference=selectedRefKey&&a?a.references.find(j=>j.key===selectedRefKey):undefined
  const regenText=activeJob?regenTexts[activeJob.key]:undefined
  const adjustment=regenText?.adjustment??'',customPrompt=regenText?.prompt??activeJob?.prompt??''
  const setRegenText=(patch:Partial<{adjustment:string;prompt:string|null}>)=>{if(modalKey)setRegenTexts(all=>({...all,[modalKey]:{...(all[modalKey]??{adjustment:'',prompt:null}),...patch}}))}
  const activeVersions=activeJob?jobVersions(activeJob,p.references):[]
  const viewedRef=activeVersions.find(r=>r.id===previewRefId)??activeVersions.find(r=>r.id===activeJob?.referenceId)??activeVersions.at(-1)??null
  const affectedDependents=activeJob&&a?dependentReferenceJobs(a.references,activeJob.key).filter(d=>d.status!=='waiting'||d.referenceId||d.flowSceneId):[]

  const fixed=!!show&&!show.isLead
  const showChat=!fixed&&Boolean(chat&&store)
  const outdated=show?.isLead?show.view.songs.filter(s=>s.staleVisual):show?.song.staleVisual?[show.song]:[]
  const useVisual=()=>void show!.act(()=>applyVisualToAll(outdated,async id=>{const next=await getAtlasApi().atlasPreviewShows.applyVisual(show!.view.show.id,id);if(id===p.id)onVisualApplied?.(next)}))
  const lockReason=fixed?`Para trocar, abra "${show.leadName}"`:busy?'Aguarde a operação atual':a?.phase==='analyzing'?'Aguarde a análise da música':activeJob&&['queued','running','uncertain'].includes(activeJob.status)?'Aguarde esta imagem terminar':scenesBusy?'Para trocar, pause e espere as cenas em andamento':''

  function focusReferenceForChat(key:string){
    onSelectRefKey?.(key)
    setChatFocusSignal(n=>n+1)
  }

  function openReference(job:PreviewReferenceJob){
    const versions=jobVersions(job,p.references)
    setModalKey(job.key)
    setPreviewRefId(job.referenceId??versions.at(-1)?.id??null)
    setRegenMode(false)
    setIncludeDependents(true)
  }

  async function importFromPc(key:string){
    const next=await onImportReference(key)
    if(next?.automation){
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

  if(!a)return <>
    <StepAction slot={slot}><Button onClick={()=>onStep('idea')}>Ir para a ideia</Button></StepAction>
    <div className="ap-blank"><Image size={26}/><h2>{visualTitle(p)}</h2><p>{fixed?`Esta música usa o visual criado em "${show.leadName}".`:<>Quando você aprovar a ideia, o Atlas cria o cantor, a banda, o palco e a plateia. Eles servem de modelo para todas as cenas{show?' de todas as músicas':''}.</>}</p></div>
  </>

  const refsReady=a.references.filter(r=>r.status==='ready').length
  const staleDependents=staleDependentReferenceJobs(a.references)
  const staleKeys=new Set(staleDependents.map(j=>j.key))
  const firstStaleRoot=staleDependents.find(j=>!j.dependencies.some(k=>staleKeys.has(k)))??staleDependents[0]??null
  const people=a.references.filter(j=>!j.cameraId),angles=a.references.filter(j=>j.cameraId)
  const stopped=!running&&a.status!=='review'
  const card=(j:PreviewReferenceJob,index:number,big:boolean)=>{
    const versions=jobVersions(j,p.references),ref=p.references.find(r=>r.id===j.referenceId)??versions.at(-1)
    const working=['queued','running'].includes(j.status)
    const stale=staleKeys.has(j.key)
    // O Flow recusou a imagem: ela volta sozinha para a fila e a tela diz que é uma nova tentativa, sem parecer erro.
    const retrying=j.status==='waiting'&&Boolean(j.failedAttempts)
    const label=j.pendingRegenerate?'Será refeita ao concluir':stale?'Desatualizada':j.status==='ready'?'':retrying?'Nova tentativa':statuses[j.status]
    const focused=showChat&&selectedReference?.key===j.key
    return <div key={j.key} className={'ap-visual-card'+(big&&index===0?' ap-visual-main':'')+(ref&&(j.status!=='ready'||stale)?' ap-visual-redo':'')+(focused?' ap-visual-selected':'')}>
      <button type="button" className="ap-visual-open" aria-label={`Abrir ${j.title}${label?`, ${label}`:''}${j.error?`. Motivo: ${j.error}`:''}`} title={j.error||undefined} onClick={()=>openReference(j)}>
        {ref?<img src={thumbUrl(ref.url,big&&index===0?1080:360)} alt=""/>:<span className="ap-visual-blank">{working?<Loader2 size={24} className="ap-spin"/>:<Image size={24}/>}</span>}
        <span className="ap-visual-name">{j.title}{label&&<small className={j.status==='failed'||stale?'ap-bad':undefined}>{working&&ref&&<Loader2 size={12} className="ap-spin"/>} {label}</small>}</span>
      </button>
      {showChat&&<button type="button" className={'ap-visual-chat-btn'+(focused?' active':'')} aria-pressed={focused} aria-label={`Falar com a IA sobre ${j.title}`} title={`Falar com a IA sobre ${j.title}`} onClick={()=>focusReferenceForChat(j.key)}><MessageSquare size={14}/></button>}
    </div>
  }
  const visualReadOnlyReason=a.phase==='analyzing'?'Aguarde a análise da música terminar para alterar referências pelo chat.':videoRunning?'Os vídeos estão sendo gerados. A IA responde, mas só altera referências depois que terminarem.':scenesBusy?'Há cenas sendo geradas agora. Pause ou espere terminar para trocar uma referência.':undefined
  const refGenerateDisabled=busy||Boolean(videoRunning)||scenesBusy||a.phase==='analyzing'
  const introToolbar=fixed?(aiPicker||stopped):stopped
  const gallery=<>
    {people.length>0&&<div className="ap-visual-grid">{people.map((j,i)=>card(j,i,true))}</div>}
    {angles.length>0&&<><h3 className="ap-visual-heading">Ângulos do palco</h3><div className="ap-visual-angles">{angles.map((j,i)=>card(j,i,false))}</div></>}
  </>
  return <>
    <StepAction slot={slot}>{running&&<Button secondary disabled={busy} title="Impede novos envios; o que já foi enviado pode terminar" onClick={onPause}><Pause size={15}/> Pausar</Button>}{stopped?<Button disabled={busy} onClick={onResume}><Play size={15}/> Continuar</Button>:<Button onClick={()=>onStep('scenes')}>Ver as cenas</Button>}</StepAction>
    <div className="ap-step-intro"><div><h2>{visualTitle(p)}</h2><p>{visualText(p,fixed)}</p></div>{introToolbar&&<div className="ap-stage-toolbar">{fixed&&aiPicker}{stopped&&<Button secondary disabled={busy} onClick={onFinish}>Encerrar e editar à mão</Button>}</div>}</div>
    {a.status!=='review'&&<div className="ap-visual-progress"><div><span>Visual: {refsReady} de {a.references.length}</span><progress aria-label="Imagens do visual prontas" max={Math.max(1,a.references.length)} value={refsReady}/></div><div><span>Cenas: {ready} de {p.scenes.length}</span><progress aria-label="Cenas prontas" max={Math.max(1,p.scenes.length)} value={ready}/></div></div>}
    {fixed&&<div className="ap-tip"><p>O visual é o mesmo do show inteiro. Trocas são feitas em "{show.leadName}".</p><Button secondary onClick={show.openLead}>Abrir essa música</Button></div>}
    {outdated.length>0&&show&&<div className="ap-notice-line" role="status"><p><strong>{fixed?'O visual do show mudou.':outdated.length===1?`"${outdated[0].name}" ainda usa o visual anterior.`:`${outdated.length} músicas ainda usam o visual anterior.`}</strong> As cenas prontas e as travadas não são refeitas sozinhas.</p><Button secondary disabled={busy||show.busy} onClick={useVisual}>{fixed?'Usar o visual novo':'Usar este visual nas outras músicas'}</Button></div>}
    {a.error&&<p role="alert" className="ap-error">{a.error}</p>}
    {!fixed&&!running&&staleDependents.length>0&&<div className="ap-notice-line" role="status"><p><strong>Referências dependentes desatualizadas.</strong> {staleDependents.map(d=>d.title).join(', ')} ainda mostram a versão anterior e não são usadas nas novas cenas. Refaça para alinhar os ângulos do palco com a nova referência.</p>{firstStaleRoot&&<Button secondary disabled={busy||scenesBusy} onClick={()=>void onRegenerateReference({key:firstStaleRoot.key,includeDependents:true,confirmedPaidRun:true,uploadConsent:true})}><RefreshCw size={14}/> Refazer dependentes</Button>}</div>}
    {!running&&reviewNotes(p).map(n=><div key={n.key} className="ap-notice-line" role="status"><p><strong>{n.title}.</strong> {n.note}</p><Button secondary aria-label={`Ver ${n.title}`} onClick={()=>{const job=a.references.find(j=>j.key===n.key);if(job)openReference(job)}}>Ver imagem</Button></div>)}
    {a.imageReview?.skipped?.references&&<p className="ap-hint" role="status">O visual seguiu sem a conferência da IA: {a.imageReview.skipped.references}</p>}
    {uncertainItems.length>0&&<div className="ap-notice-line" role="region" aria-label="Imagens sem confirmação"><p><strong>{uncertainTitle(uncertainItems.length)}.</strong> {uncertainNames(uncertainItems)}{uncertainItems[0]?.detail?` · ${uncertainItems[0].detail}`:''}</p><div className="ap-stage-toolbar"><Button secondary disabled={busy} onClick={()=>void onReconcile(false)}><RefreshCw size={14}/> Conferir no Flow</Button><Button secondary disabled={busy} onClick={()=>void onReconcile(true)}>Já conferi, liberar</Button></div></div>}
    {showChat&&chat&&store
      ?<div className="ap-visual-layout">
        <div className="ap-visual-gallery">{gallery}</div>
        <aside className="ap-side ap-chat-panel ap-visual-chat" aria-label="Conversa com a IA sobre o visual">
          <div className="ap-side-head"><h2>Conversa com a IA</h2></div>
          <PreviewAiChatPanel
            chat={chat}
            project={p}
            store={store}
            surface="visual"
            selectedReference={selectedReference}
            focusSignal={chatFocusSignal}
            disabled={busy}
            generateDisabled={busy||Boolean(videoRunning)||a.status!=='review'&&a.phase!=='frames'}
            referenceGenerateDisabled={refGenerateDisabled}
            readOnlyReason={visualReadOnlyReason}
            onFocusScene={(sceneId,startSec)=>onFocusScene?.(sceneId,startSec)}
            onClearScene={()=>{}}
            onSelectReference={key=>onSelectRefKey?.(key)}
            onClearReference={()=>onSelectRefKey?.(null)}
            onGenerateScenes={ids=>onGenerateScenes?.(ids)}
            onRegenerateReference={onRegenerateReferenceFromChat}
          />
        </aside>
      </div>
      :gallery}
    <footer className="ap-step-footer"><span>{refsReady} de {a.references.length} imagens prontas{a.direction?` · ${directionText(a.direction)}`:''}</span>
      <Button secondary onClick={onOpenStage}><MapIcon size={15}/> Palco e câmeras</Button>
      <details className="ap-more"><summary>Opções avançadas</summary><div>{modelField}</div></details>
    </footer>
      {activeJob&&<Modal open size="xl" title={activeJob.title} onClose={()=>setModalKey(null)}>
        <div className="ap-shell ap-ref-dialog">
          <div className="ap-panel-head">
            <p>{activeJob.pendingRegenerate?'Será refeita ao concluir':isReferenceDependentStale(a.references,activeJob)?'Desatualizada — feita com versão anterior':statuses[activeJob.status]}{lockReason?` · ${lockReason}`:''}</p>
            <div className="ap-stage-toolbar">
              {showChat&&<Button secondary onClick={()=>{const key=activeJob.key;setModalKey(null);focusReferenceForChat(key)}}><MessageSquare size={14}/> Pedir mudança à IA</Button>}
              <Button secondary disabled={!!lockReason} onClick={()=>void importFromPc(activeJob.key)}><Upload size={14}/> Usar uma foto do computador</Button>
              {!regenMode&&<Button secondary disabled={!!lockReason} onClick={()=>setRegenMode(true)}><RefreshCw size={14}/> Criar outra</Button>}
            </div>
          </div>
          {activeJob.error&&<p className="ap-error">{activeJob.error}</p>}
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
            {viewedRef&&viewedRef.id!==activeJob.referenceId&&<Button secondary disabled={!!lockReason} onClick={()=>{const targetId=viewedRef.id;const targetKey=activeJob.key;setModalKey(null);void onSelectReferenceVersion(targetKey,targetId)}}><Check size={14}/> Usar versão v{activeVersions.findIndex(v=>v.id===viewedRef.id)+1}</Button>}
          </div>}
          {regenMode&&<div className="ap-ref-regen-form">
            <Field label="O que ajustar na nova imagem (opcional)">
              <textarea rows={2} maxLength={1500} disabled={busy} placeholder="Ex.: sem chapéu, jaqueta escura, iluminação mais quente, manter violão visível…" value={adjustment} onChange={e=>setRegenText({adjustment:e.target.value})}/>
            </Field>
            <details className="ap-ref-prompt-details">
              <summary>Editar o texto completo (avançado)</summary>
              <textarea rows={4} maxLength={8000} disabled={busy} value={customPrompt} aria-label="Texto completo da imagem" onChange={e=>setRegenText({prompt:e.target.value})}/>
            </details>
            {affectedDependents.length>0&&<label className="ap-check">
              <input type="checkbox" checked={includeDependents} disabled={busy} onChange={e=>setIncludeDependents(e.target.checked)}/>
              Refazer também o que depende desta: {affectedDependents.map(d=>d.title).join(', ')}
            </label>}
            <p className="ap-caption">{a.status==='review'?'Gera nova imagem no Flow. As cenas já prontas não serão refeitas automaticamente; você escolhe depois nas Cenas.':'Gera nova imagem no Flow e pausa ao concluir as referências para você conferir antes das cenas.'}</p>
            <div className="ap-ref-regen-actions">
              <Button secondary disabled={busy} onClick={()=>setRegenMode(false)}>Cancelar</Button>
              <Button disabled={!!lockReason} onClick={()=>void submitRegenerate()}><RefreshCw size={14}/> Criar no Flow</Button>
            </div>
          </div>}
        </div>
      </Modal>}
  </>
}
