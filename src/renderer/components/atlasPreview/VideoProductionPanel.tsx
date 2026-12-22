import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Clapperboard, Play, Pause, RefreshCw, Check, Loader2, Square, ExternalLink } from 'lucide-react'
import type { PreviewProject } from '../../../shared/atlasPreview/contracts'
import { previewVideoLabel, type PreviewVideoProduction } from '../../../shared/atlasPreview/videoProduction'
import { Button } from './controls'

type Action='start'|'pause'|'cancel'|'retry'|'deliver'
export function VideoProductionPanel({p,state,selected,busy,onPrepare,onControl,onPick}:{p:PreviewProject;state:PreviewVideoProduction|null;selected:string|null;busy:boolean;onPrepare:()=>void;onControl:(action:Action,sceneId?:string)=>void;onPick:(id:string)=>void}){
  const [expanded,setExpanded]=useState(false)
  const current=state?.revision===p.revision?state:null
  const approved=p.approvedRevision===p.revision
  const ready=current?.scenes.filter(s=>s.status==='ready').length??0
  const skipped=current?.scenes.filter(s=>s.status==='skipped').length??0
  const total=(current?.scenes.length??0)-skipped
  const failed=current?.scenes.filter(s=>s.status==='failed').length??0
  const running=state?.status==='running'
  const selectedVideo=current?.scenes.find(s=>s.sceneId===selected)
  const authorize=(action:Action,sceneId?:string)=>{
    if(window.confirm(action==='retry'?'Regenerar os vídeos selecionados? A geração no Flow ou RunPod pode consumir créditos ou cobrar GPU. Os vídeos anteriores serão preservados. Confirme o direito de uso dos frames e da música.':'Iniciar ou retomar a produção dos vídeos? O Atlas usará as configurações existentes do Comfy/RunPod e Flow, com até três gerações por vez. Pode haver consumo de créditos e cobrança de GPU. Confirme também o direito de enviar imagens e áudio.'))onControl(action,sceneId)
  }
  return <section className="ap-panel ap-video-production" aria-label="Produção de vídeos">
    <div className="ap-panel-head">
      <div><h2><Clapperboard size={17}/> Produção de vídeos</h2><p className="ap-caption">{current?('Revisão '+current.revision+' · '+ready+'/'+total+' vídeos prontos'+(skipped?' · '+skipped+' cenas totalmente cobertas':'')):'Aprove a montagem de imagens, confira os prompts e gere os vídeos nos motores selecionados.'}</p></div>
      <div className="ap-stage-toolbar">
        {!current&&<Button disabled={busy||!approved||!!state?.batch||!!running} onClick={onPrepare}>Preparar vídeos</Button>}
        {current&&!running&&!current.batch&&approved&&current.status!=='uncertain'&&<Button secondary disabled={busy} onClick={onPrepare}>Atualizar plano</Button>}
        {current&&!running&&['prepared','paused'].includes(current.status)&&<Button disabled={busy||!approved||current.scenes.some(s=>s.status==='uncertain')} onClick={()=>authorize('start')}><Play size={15}/>{current.status==='paused'?'Retomar':'Gerar vídeos'}</Button>}
        {running&&<Button secondary disabled={busy} onClick={()=>onControl('pause')}><Pause size={15}/> Pausar</Button>}
        {state?.batch&&<Button secondary disabled={busy} onClick={()=>{if(window.confirm('Interromper o lote de vídeos? Tarefas já em execução podem terminar ou consumir créditos.'))onControl('cancel')}}><Square size={14}/> Encerrar lote</Button>}
        {current&&!current.batch&&!running&&failed>0&&<Button secondary disabled={busy||!approved} onClick={()=>authorize('retry')}><RefreshCw size={14}/> Repetir falhas ({failed})</Button>}
        {current&&!current.delivered&&ready===total&&total>0&&!running&&<Button secondary disabled={busy||!approved} onClick={()=>onControl('deliver')}>Enviar ao Editor</Button>}
        {state?.delivered&&state.editorProjectId&&<Link className="ap-button ap-secondary ap-editor-link" to={'/editor/'+state.editorProjectId}><ExternalLink size={14}/> Abrir no Editor</Link>}
      </div>
    </div>
    {state&&state.revision!==p.revision&&<p className="ap-caption">A montagem mudou. Aprove a nova revisão para preparar os vídeos; a produção anterior foi preservada.</p>}
    {current&&<><progress className="ap-video-progress" max={Math.max(1,total)} value={ready} aria-label="Vídeos prontos"/>
      <div className="ap-stage-toolbar ap-video-summary">
        {current.scenes.some(s=>s.engine==='comfy'&&s.status!=='skipped')&&current.comfyPreset&&<span className="ap-tag">Comfy · {current.comfyPreset}</span>}
        {current.scenes.some(s=>s.engine==='flow'&&s.status!=='skipped')&&<span className="ap-tag">Flow · {current.flowModel??'modelo ativo'}</span>}
        {running&&<span className="ap-caption"><Loader2 size={14} className="ap-spin"/> Gerando · até 3 por vez</span>}
        {current.status==='paused'&&<span className="ap-caption">Pausada · tarefas já enviadas podem terminar</span>}
        {current.status==='uncertain'&&<span className="ap-error">Tarefa sem confirmação. Verifique o provedor antes de repetir.</span>}
        {current.delivered&&<span className="ap-video-ready"><Check size={14}/> Montagem sincronizada no Editor</span>}
        <Button secondary onClick={()=>setExpanded(v=>!v)} aria-expanded={expanded}>{expanded?'Ocultar plano':'Conferir prompts e cenas'}</Button>
      </div>
      {current.error&&<p role="alert" className="ap-error">{current.error}</p>}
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
