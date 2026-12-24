import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { AlertTriangle, Check, Clapperboard, ExternalLink, Film, Loader2, Pause, Play, RefreshCw, Square } from 'lucide-react'
import {
  COMFY_WORKFLOW_PRESET_LABELS,
  formatComfyDuration,
  isComfyBuiltInPreset,
  type ComfyConfig,
} from '../../../shared/comfy'
import { resolvePreviewVideoEngine, type PreviewProject } from '../../../shared/atlasPreview/contracts'
import { previewVideoLabel, type PreviewVideoProduction } from '../../../shared/atlasPreview/videoProduction'
import { useComfyQueue } from '../../hooks/useComfyQueue'
import { ComfyRunpodBar } from '../lipsync/ComfyRunpodBar'
import { useConfirm } from '../../hooks/useConfirm'
import type { ConfirmDetail } from '../Modal'
import { Button } from './controls'

type Action='start'|'pause'|'cancel'|'retry'|'deliver'|'release'

function comfyPresetLabel(preset:string|undefined,customName?:string):string{
  if(!preset)return 'ComfyUI'
  if(preset==='custom')return customName?.trim()||'Personalizado'
  return isComfyBuiltInPreset(preset)?COMFY_WORKFLOW_PRESET_LABELS[preset]:preset
}

export function VideoProductionPanel({p,state,selected,busy,onPrepare,onControl,onPick}:{p:PreviewProject;state:PreviewVideoProduction|null;selected:string|null;busy:boolean;onPrepare:()=>void;onControl:(action:Action,sceneId?:string)=>void;onPick:(id:string)=>void}){
  const comfyQueue=useComfyQueue()
  const {ask,dialog}=useConfirm()
  const refreshComfyQueue=comfyQueue.refresh
  const [expanded,setExpanded]=useState(false)
  const [now,setNow]=useState(()=>Date.now())
  const current=state?.revision===p.revision?state:null
  const approved=p.approvedRevision===p.revision
  const ready=current?.scenes.filter(s=>s.status==='ready').length??0
  const skipped=current?.scenes.filter(s=>s.status==='skipped').length??0
  const total=(current?.scenes.length??0)-skipped
  const failed=current?.scenes.filter(s=>s.status==='failed').length??0
  const running=state?.status==='running'
  const inEditor=current?.editorSceneIds?.length??0
  const toSend=current?.scenes.filter(s=>s.status==='ready'&&!current.editorSceneIds?.includes(s.sceneId)).length??0
  const selectedVideo=current?.scenes.find(s=>s.sceneId===selected)
  const comfyConfig=comfyQueue.config
  const hasComfyScenes=
    p.scenes.some(s=>resolvePreviewVideoEngine(s)==='comfy')||
    Boolean(current?.scenes.some(s=>s.engine==='comfy'&&s.status!=='skipped'))
  // Antes da aprovação não há vídeo para gerar: configurar GPU ali só vira alerta sem motivo.
  const videoStep=approved||Boolean(current)||Boolean(state?.batch)
  const hasWaitingComfy=Boolean(current?.scenes.some(s=>s.engine==='comfy'&&['waiting','failed'].includes(s.status)))
  const comfyBatchActive=state?.batch?.engine==='comfy'
  const comfyBatchId=comfyBatchActive?state?.batch?.id:undefined
  const comfyProgress=current?.batch?.engine==='comfy'?current.comfyProgress:undefined
  const comfyAutomatic=comfyProgress?comfyProgress.managedRunpod:Boolean(comfyConfig?.lipsyncRunpodAutomatic)
  const comfyModeLabel=comfyAutomatic?'GPU automática':'URL manual'
  const comfyMissingSetup=Boolean(
    hasComfyScenes&&comfyConfig&&(
      !comfyConfig.workflowMapping||
      (comfyConfig.lipsyncRunpodAutomatic
        ?!comfyConfig.hasRunpodApiKey||comfyConfig.workflowPreset==='custom'
        :!comfyConfig.baseUrl.trim())
    ),
  )
  const presetChangedAfterReady=Boolean(
    current&&!running&&!current.batch&&approved&&ready>0&&
    comfyConfig?.workflowPreset&&current.comfyPreset&&comfyConfig.workflowPreset!==current.comfyPreset&&
    current.scenes.some(s=>s.engine==='comfy'&&s.status!=='skipped'),
  )

  useEffect(()=>{
    if(!comfyBatchId)return
    void refreshComfyQueue().catch(()=>{})
  },[comfyBatchId,refreshComfyQueue])

  useEffect(()=>{
    if(!running||!comfyProgress?.createdAt)return
    setNow(Date.now())
    const timer=setInterval(()=>setNow(Date.now()),1_000)
    return()=>clearInterval(timer)
  },[running,comfyProgress?.createdAt])

  const handleComfyConfigChange=(next:ComfyConfig)=>{
    if(current&&!running&&!current.batch&&approved&&current.status!=='uncertain'&&ready===0&&next.workflowPreset!==current.comfyPreset){
      onPrepare()
    }
  }

  const authorize=(action:'start'|'retry',sceneId?:string)=>{
    const retry=action==='retry'
    const targets=current?.scenes.filter(s=>sceneId?s.sceneId===sceneId:s.status===(retry?'failed':'waiting'))??[]
    const count=(engine:'comfy'|'flow')=>targets.filter(s=>s.engine===engine).length
    const comfy=count('comfy'),flow=count('flow')
    const usesComfy=targets.length?comfy>0:hasComfyScenes
    const details:ConfirmDetail[]=[]
    if(targets.length)details.push({label:retry?'Vídeos a regenerar':'Vídeos a gerar',value:[comfy?`${comfy} no ComfyUI`:null,flow?`${flow} no Flow`:null].filter(Boolean).join(' · ')})
    if(usesComfy&&comfyConfig){
      details.push({label:'Execução do ComfyUI',value:comfyConfig.lipsyncRunpodAutomatic?'GPU automática (RunPod)':'URL manual'})
      if(comfyConfig.lipsyncRunpodAutomatic)details.push({label:'Preço máximo da GPU',value:`US$ ${comfyConfig.runpodMaxUsdPerHour.toFixed(2)} por hora`})
      else if(comfyConfig.baseUrl)details.push({label:'Servidor',value:comfyConfig.baseUrl.replace(/^https?:\/\//,'').replace(/\/+$/,'')})
      details.push({label:'Ao terminar',value:comfyConfig.lipsyncRunpodAutomatic||comfyConfig.runpodAutoStopManualPod!==false?'Desliga e apaga o Pod':'Mantém o Pod ligado'})
    }
    ask({
      title:retry?(sceneId?'Regenerar esta cena?':'Repetir os vídeos com falha?'):current?.status==='paused'?'Retomar a produção dos vídeos?':'Gerar os vídeos?',
      details,
      message:`Pode consumir créditos do Flow ou cobrar GPU. ${retry?'Os vídeos anteriores serão preservados.':'São feitas até três gerações por vez.'}\n\nAo continuar, você confirma que tem direito de usar as imagens e a música.`,
      confirmLabel:retry?'Regenerar':current?.status==='paused'?'Retomar':'Gerar vídeos',
      onConfirm:()=>onControl(action,sceneId),
    })
  }

  const comfyElapsedMs=comfyProgress?.createdAt?Math.max(0,now-Date.parse(comfyProgress.createdAt)):null
  const comfyInFlight=comfyProgress?comfyProgress.counts.uploading+comfyProgress.counts.queued+comfyProgress.counts.downloading:0
  const comfyTimingText=comfyProgress
    ?[
      comfyElapsedMs!=null&&Number.isFinite(comfyElapsedMs)?`${formatComfyDuration(comfyElapsedMs)} decorridos`:null,
      comfyProgress.timing?.remainingMs!=null?`falta ~${formatComfyDuration(comfyProgress.timing.remainingMs)}`:comfyProgress.counts.done===0?'estimativa após a 1ª cena':null,
      `${comfyProgress.counts.done} prontas`,
      comfyInFlight>0?`${comfyInFlight} no ComfyUI`:null,
      comfyProgress.counts.pending>0?`${comfyProgress.counts.pending} aguardando`:null,
      comfyProgress.counts.error>0?`${comfyProgress.counts.error} com erro`:null,
    ].filter(Boolean).join(' · ')
    :null

  return <section className="ap-panel ap-video-production" aria-label="Produção de vídeos">
    {dialog}
    <div className="ap-panel-head">
      <div><h2><Clapperboard size={17}/> Produção de vídeos</h2><p className="ap-caption">{current?('Revisão '+current.revision+' · '+ready+'/'+total+' vídeos prontos'+(skipped?' · '+skipped+' cenas totalmente cobertas':'')):approved?'Montagem aprovada. Prepare os vídeos para conferir o plano antes de gerar.':'Liberada depois que você aprovar a montagem de imagens.'}</p></div>
      <div className="ap-stage-toolbar">
        {!current&&approved&&<Button disabled={busy||!!state?.batch||!!running} onClick={onPrepare}>Preparar vídeos</Button>}
        {current&&!running&&!current.batch&&approved&&current.status!=='uncertain'&&<Button secondary disabled={busy} onClick={onPrepare}>Atualizar plano</Button>}
        {current&&!running&&['prepared','paused'].includes(current.status)&&<Button disabled={busy||!approved||current.scenes.some(s=>s.status==='uncertain')} onClick={()=>authorize('start')}><Play size={15}/>{current.status==='paused'?'Retomar':'Gerar vídeos'}</Button>}
        {running&&<Button secondary disabled={busy} onClick={()=>onControl('pause')}><Pause size={15}/> Pausar</Button>}
        {state?.batch&&<Button secondary disabled={busy} onClick={()=>ask({title:'Encerrar o lote de vídeos?',message:'Nenhum vídeo novo será enviado. Os que já estão em execução podem terminar e consumir créditos.',confirmLabel:'Encerrar lote',cancelLabel:'Continuar gerando',tone:'warning',onConfirm:()=>onControl('cancel')})}><Square size={14}/> Encerrar lote</Button>}
        {current&&!current.batch&&!running&&failed>0&&<Button secondary disabled={busy||!approved} onClick={()=>authorize('retry')}><RefreshCw size={14}/> Repetir falhas ({failed})</Button>}
        {current&&!current.delivered&&toSend>0&&!running&&<Button secondary disabled={busy||!approved} onClick={()=>onControl('deliver')}>{ready===total&&!inEditor?'Enviar ao Editor':`Enviar ${toSend} ${toSend===1?'cena pronta':'cenas prontas'} ao Editor`}</Button>}
        {state?.editorProjectId&&(state.delivered||state.editorSceneIds?.length)&&<Link className="ap-button ap-secondary ap-editor-link" to={'/editor/'+state.editorProjectId}><ExternalLink size={14}/> Abrir no Editor</Link>}
      </div>
    </div>
    {videoStep&&hasComfyScenes&&<ComfyRunpodBar
      embedded
      locked={comfyBatchActive}
      onConfigChange={handleComfyConfigChange}
      trailingAction={comfyBatchId?<Button secondary onClick={()=>comfyQueue.expand(comfyBatchId)}><Film size={14}/> Acompanhar fila</Button>:undefined}
    />}
    {videoStep&&comfyMissingSetup&&!comfyBatchActive&&(!current||hasWaitingComfy)&&<div role="status" className="ap-video-comfy-warn">
      <AlertTriangle size={14}/>
      <span>{comfyConfig?.lipsyncRunpodAutomatic?'Configure a chave RunPod nas Configurações e selecione um preset LTX oficial para usar GPU automática.':'Informe ou puxe a URL do ComfyUI acima (ou troque para GPU automática) antes de gerar vídeos.'}</span>
      {comfyConfig?.lipsyncRunpodAutomatic&&!comfyConfig.hasRunpodApiKey&&<Link className="ap-video-settings-link" to="/configuracoes#comfy">Abrir Configurações</Link>}
    </div>}
    {presetChangedAfterReady&&<p role="status" className="ap-caption">O modelo LTX foi alterado para {comfyPresetLabel(comfyConfig?.workflowPreset,comfyConfig?.workflowName)}. Clique em <strong>Atualizar plano</strong> para aplicar antes de retomar.</p>}
    {state&&state.revision!==p.revision&&<p className="ap-caption">A montagem mudou. Aprove a nova revisão para preparar os vídeos; a produção anterior foi preservada.</p>}
    {state&&(state.status==='uncertain'||state.scenes.some(s=>s.status==='uncertain'))&&<div className="ap-reconcile-box" role="region" aria-label="Vídeos sem confirmação">
      <div><strong>Envio de vídeo sem confirmação</strong><p>O Atlas não conseguiu confirmar se o provedor recebeu o pedido. Confira no Google Flow ou no ComfyUI. Se o vídeo não estiver lá, libere para poder gerar de novo.</p></div>
      <Button secondary disabled={busy} onClick={()=>ask({title:'Liberar os vídeos sem confirmação?',message:'Libere somente se você já conferiu no provedor que estes vídeos não foram gerados. Se já existirem lá, gerar de novo cria duplicatas e pode cobrar outra vez. Nada é reenviado agora.',confirmLabel:'Já conferi, liberar',tone:'warning',onConfirm:()=>onControl('release')})}>Já conferi — liberar</Button>
    </div>}
    {current&&<><progress className="ap-video-progress" max={Math.max(1,total)} value={ready} aria-label="Vídeos prontos"/>
      <div className="ap-stage-toolbar ap-video-summary">
        {current.scenes.some(s=>s.engine==='comfy'&&s.status!=='skipped')&&current.comfyPreset&&<span className="ap-tag">ComfyUI · {comfyPresetLabel(current.comfyPreset,comfyConfig?.workflowName)} · {comfyModeLabel}</span>}
        {current.scenes.some(s=>s.engine==='flow'&&s.status!=='skipped')&&<span className="ap-tag">Flow · {current.flowModel??'modelo ativo'}</span>}
        {running&&<span className="ap-caption ap-video-timing"><Loader2 size={14} className="ap-spin"/> {comfyTimingText??'Gerando · até 3 por vez'}</span>}
        {current.status==='paused'&&<span className="ap-caption">Pausada · tarefas já enviadas podem terminar</span>}
        {current.delivered&&<span className="ap-video-ready"><Check size={14}/> Montagem sincronizada no Editor</span>}
        {!current.delivered&&inEditor>0&&<span className="ap-video-ready"><Check size={14}/> {inEditor} de {total} no Editor{running?' · as próximas entram sozinhas':''}</span>}
        <Button secondary onClick={()=>setExpanded(v=>!v)} aria-expanded={expanded}>{expanded?'Ocultar plano':'Conferir prompts e cenas'}</Button>
      </div>
      {comfyProgress?.message&&<div role="status" className={comfyProgress.managedRunpod&&comfyProgress.batchStatus==='running'?'ap-video-comfy-status':'ap-video-comfy-warn'}>
        {comfyProgress.managedRunpod&&comfyProgress.batchStatus==='running'?<Loader2 size={14} className="ap-spin"/>:<AlertTriangle size={14}/>}
        <span>{comfyProgress.message}</span>
      </div>}
      {current.error&&current.error!==comfyProgress?.message&&<p role="alert" className="ap-error">{current.error}</p>}
      {current.editorError&&<p role="alert" className="ap-error">A geração continua, mas o Editor não recebeu as cenas novas: {current.editorError}</p>}
      {selectedVideo&&<div className="ap-video-selected">
        <div className="ap-panel-head"><strong>{selectedVideo.title}</strong><div className="ap-stage-toolbar"><span className="ap-tag">{selectedVideo.engine==='comfy'?'ComfyUI':'Flow'} · {previewVideoLabel(selectedVideo)}</span>
          {!running&&!current.batch&&['ready','failed'].includes(selectedVideo.status)&&<Button secondary disabled={busy||!approved} onClick={()=>authorize('retry',selectedVideo.sceneId)}><RefreshCw size={13}/> Regenerar apenas esta cena</Button>}</div></div>
        <details><summary>Prompt de vídeo desta cena</summary><pre>{selectedVideo.prompt}</pre></details>
        {selectedVideo.error&&<p className="ap-error">{selectedVideo.error}</p>}
      </div>}
      {expanded&&<div className="ap-video-plan">{current.scenes.map(s=><div className="ap-video-row" key={s.sceneId}>
        <button type="button" className="ap-video-row-title" onClick={()=>onPick(s.sceneId)} title="Selecionar cena na timeline"><strong>{s.title}</strong><span>{s.start.toFixed(2)} – {s.end.toFixed(2)}s</span></button>
        <span className="ap-tag">{s.engine==='comfy'?'ComfyUI':'Flow'}</span><span className={s.status==='ready'?'ap-video-ready':'ap-caption'}>{previewVideoLabel(s)}</span>
        <details><summary>Prompt</summary><pre>{s.prompt}</pre>{s.error&&<p className="ap-error">{s.error}</p>}</details>
      </div>)}</div>}
    </>}
  </section>
}
