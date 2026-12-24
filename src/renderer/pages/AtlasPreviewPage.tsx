import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { ArrowLeft, Captions, Check, Clapperboard, Loader2, Minus, Maximize2, Pause, Play, Plus, RefreshCw, Trash2, Sparkles } from 'lucide-react'
import { getAtlasApi } from '../lib/api'
import { useComfyQueue } from '../hooks/useComfyQueue'
import { useConfirm } from '../hooks/useConfirm'
import { notifyProjectsChanged, onProjectsChanged } from '../lib/projectEvents'
import { createPreviewSource, importPreviewSourceTrack, upsertPreviewSource } from '../lib/atlasPreviewSources'
import { groupPreviewCatalog, previewCatalogGroupKey } from '../lib/atlasPreviewCatalogGroups'
import type { Channel } from '../../shared/types'
import { PageShell } from '../components/PageShell'
import { PreviewPlayer } from '../components/editor/PreviewPlayer'
import { createPlaybackStore, type PlaybackStore } from '../lib/editor/playbackStore'
import { Button, Field, NumberInput, ReferencePicker } from '../components/atlasPreview/controls'
import { AtlasPreviewCatalog } from '../components/atlasPreview/AtlasPreviewCatalog'
import { AutomaticProduction } from '../components/atlasPreview/AutomaticProduction'
import { PreviewAiChatPanel } from '../components/atlasPreview/PreviewAiChatPanel'
import { usePreviewAiChat } from '../components/atlasPreview/usePreviewAiChat'
import { useSessionState } from '../components/atlasPreview/useSessionState'
import { draftWithEdits, dropSceneEdits, setSceneEdits, type SceneEdits } from '../components/atlasPreview/sceneEdits'
import { VideoProductionPanel } from '../components/atlasPreview/VideoProductionPanel'
import { MontageReadinessPanel, formatApprovalTime } from '../components/atlasPreview/MontageReadinessPanel'
import { previewVideoLabel, type PreviewVideoProduction } from '../../shared/atlasPreview/videoProduction'
import { StageLayoutEditor } from '../components/atlasPreview/StageLayoutEditor'
import { usePreviewTimelineNavigation } from '../components/atlasPreview/usePreviewTimelineNavigation'
import { PREVIEW_TIMELINE_HEADER } from '../components/atlasPreview/timelineNavigation'
import { canEditPreviewClip,usePreviewClipEditing,type ClipEditCommit } from '../components/atlasPreview/usePreviewClipEditing'
import { sceneWithClipTiming } from '../components/atlasPreview/timelineClipEditing'
import { automationRunning, displayImage, formatPreviewError, PREVIEW_TRACKS, sceneLabel, trackLabel, toSceneDraft, crowdSinging, resolvePreviewVideoEngine, type PreviewAutomaticConfig, type PreviewCaption, type PreviewCatalog, type PreviewEdit, type PreviewProject, type PreviewScene, type PreviewTrack, type SceneDraft, type StageLayout } from '../../shared/atlasPreview/contracts'
import { captionAtTime, captionsInRange } from '../../shared/atlasPreview/captions'
import { GOOGLE_FLOW_FALLBACK_IMAGE_MODELS, type FlowProviderModelOption } from '../../shared/flowVideo'
import type { EditorWaveform } from '../../shared/editor/types'
import { inspectPreviewMontage, planShortGapRepairs, previewMontageGaps, projectTimeline } from '../../shared/atlasPreview/timeline'
import './atlasPreview.css'

const api=()=>getAtlasApi().atlasPreview
const errorText=(e:unknown)=>formatPreviewError(e)
const clock=(t:number)=>`${Math.floor(t/60).toString().padStart(2,'0')}:${(t%60).toFixed(2).padStart(5,'0')}`
const timelineLabel=(p:PreviewProject,s:PreviewScene)=>!s.generation&&!displayImage(s)&&p.automation&&p.automation.status!=='review'
  ?p.automation.phase==='references'?'Preparando referências':p.automation.status==='paused'||p.automation.status==='failed'?'Aguardando retomada':'Aguardando geração'
  :sceneLabel(s)
const pending=(s:PreviewScene)=>['queued','running','uncertain'].includes(s.generation?.status??'')
const sceneDraft=toSceneDraft
export function PreviewTimeline({p,store,selected,onPick,onCreate,editBusy,onRetime,videoProduction,focusRequest,unsaved}:{p:PreviewProject;store:PlaybackStore;selected:string|null;onPick:(s:PreviewScene)=>void;onCreate:(track:PreviewTrack,t:number)=>void;editBusy:boolean;onRetime:ClipEditCommit;videoProduction?:PreviewVideoProduction|null;focusRequest?:{time:number};unsaved?:SceneEdits}){
  const {scrollerRef,zoom,limits,width:w,changeZoom,fit}=usePreviewTimelineNavigation(p.duration)
  const clipEdit=usePreviewClipEditing(scrollerRef,p,editBusy,()=>store.pause(),onRetime)
  const gaps=useMemo(()=>previewMontageGaps(p),[p])
  const lastFocus=useRef<typeof focusRequest>(undefined)
  useEffect(()=>{if(!focusRequest||lastFocus.current===focusRequest||!scrollerRef.current)return;lastFocus.current=focusRequest;const scroller=scrollerRef.current;scroller.scrollLeft=Math.max(0,focusRequest.time/p.duration*w-(scroller.clientWidth-PREVIEW_TIMELINE_HEADER)/2);const panel=scroller.closest('section');(panel?.parentElement?.querySelector('.ap-edit-grid')??panel)?.scrollIntoView({block:'start'})},[focusRequest,scrollerRef,w,p.duration])
  const [waveform,setWaveform]=useState<EditorWaveform|null>(null)
  useEffect(()=>{let current=true;api().waveform(p.id).then(w=>{if(current)setWaveform(w)}).catch(()=>{/* Audio playback remains independent of waveform cache. */});return()=>{current=false}},[p.id])
  const wavePath=useMemo(()=>{
    if(!waveform?.peaks.length)return ''
    const n=Math.min(1800,waveform.peaks.length)
    return Array.from({length:n},(_,i)=>{
      const a=Math.floor(i*waveform.peaks.length/n),b=Math.max(a+1,Math.floor((i+1)*waveform.peaks.length/n))
      let peak=0
      for(let j=a;j<b;j++)peak=Math.max(peak,waveform.peaks[j]??0)
      const x=i/n*1000;return `M${x.toFixed(2)},${(17-peak*14).toFixed(2)}v${(peak*28).toFixed(2)}`
    }).join(' ')
  },[waveform])

  const time=useSyncExternalStore(store.subscribe,store.getTime,store.getTime)
  const playing=useSyncExternalStore(store.subscribe,store.isPlaying,store.isPlaying)
  const captions=p.captions??[]
  const step=[1,2,5,10,15,30,60,120,300,600,1800,3600].find(s=>s*zoom>=82)??3600
  const freeTrack=PREVIEW_TRACKS.find(t=>!p.scenes.some(s=>s.track===t.id&&s.start<=time+.05&&s.end>time))
  const cursor=(e:React.MouseEvent<HTMLElement>)=>Math.min(p.duration-.05,Math.max(0,(e.clientX-e.currentTarget.getBoundingClientRect().left)/w*p.duration))
  return <section className="ap-panel ap-timeline">
    <div className="ap-panel-head"><div className="ap-stage-toolbar"><Button secondary onClick={()=>store.toggle()}>{playing?<Pause size={16}/>:<Play size={16}/>} {playing?'Pausar':'Reproduzir'}</Button><span className="ap-time">{clipEdit?`${clock(clipEdit.timing.start)} – ${clock(clipEdit.timing.end)} · ${(clipEdit.timing.end-clipEdit.timing.start).toFixed(2)} s`:`${clock(time)} / ${clock(p.duration)}`}</span><Button secondary disabled={editBusy||!freeTrack} title={freeTrack?'Criar uma cena na agulha':'Todas as faixas já têm cena na agulha'} onClick={()=>freeTrack&&onCreate(freeTrack.id,time)}><Plus size={15}/> Nova cena</Button></div><div className="ap-zoom"><Button secondary aria-label="Diminuir zoom" title="Diminuir zoom" disabled={zoom<=limits.min} onClick={()=>changeZoom(z=>z/1.25)}><Minus size={15}/></Button><label>Zoom <input aria-label="Zoom da timeline" type="range" min={limits.min} max={limits.max} step="any" value={zoom} onChange={e=>changeZoom(Number(e.target.value))}/></label><Button secondary aria-label="Aumentar zoom" title="Aumentar zoom" disabled={zoom>=limits.max} onClick={()=>changeZoom(z=>z*1.25)}><Plus size={15}/></Button><Button secondary title="Mostrar a música inteira" onClick={fit}><Maximize2 size={15}/> Ajustar</Button></div></div>
    <div className="ap-timeline-scroll" ref={scrollerRef}><div className="ap-timeline-grid" style={{gridTemplateColumns:`${PREVIEW_TIMELINE_HEADER}px ${w}px`}}>
      <div className="ap-track-label ap-ruler-label">Tempo</div><div className="ap-ruler" onClick={e=>store.seek(cursor(e))} title="Clique para navegar">{Array.from({length:Math.floor(p.duration/step)+1},(_,i)=><span key={i} style={{left:i*step/p.duration*100+'%'}}>{clock(i*step).slice(0,5)}</span>)}{gaps.map(g=><i aria-hidden="true" key={`${g.start}-${g.end}`} className="ap-gap-marker" title={`Lacuna ${formatApprovalTime(g.start)} – ${formatApprovalTime(g.end)}`} style={{left:g.start/p.duration*100+'%',width:Math.max(3,(g.end-g.start)/p.duration*w)}}/>)}</div>
      {PREVIEW_TRACKS.map(t=><div key={t.id} className="ap-track-row"><div className="ap-track-label">{t.name}</div><div className={'ap-track ap-track-'+t.id} onClick={e=>store.seek(cursor(e))} onDoubleClick={e=>{if((e.target as Element).closest('[data-preview-clip-id]'))return;onCreate(t.id,cursor(e))}} title={'Dê dois cliques num espaço vazio para criar uma cena em '+t.name}>
        {p.scenes.filter(s=>s.track===t.id).map(s=>{
          const image=displayImage(s),editing=clipEdit?.id===s.id,timing=editing?clipEdit.timing:s,editable=canEditPreviewClip(s,editBusy)
          const generated=videoProduction?.revision===p.revision?videoProduction.scenes.find(x=>x.sceneId===s.id):undefined
          const status=unsaved?.[s.id]?'Edição não salva':generated?previewVideoLabel(generated):timelineLabel(p,s)
          const roomy=(timing.end-timing.start)/p.duration*w>=45
          return <button type="button" key={s.id} aria-pressed={s.id===selected} data-preview-clip-id={s.id} className={'ap-clip '+(s.id===selected||editing?' ap-clip-selected':'')+(editable?' ap-clip-editable':'')+(roomy?' ap-clip-roomy':'')+(editing?' ap-clip-dragging ap-clip-gesture-'+clipEdit.kind:'')} style={{left:timing.start/p.duration*100+'%',width:(timing.end-timing.start)/p.duration*100+'%',backgroundImage:image?`linear-gradient(0deg,#111a,#1113),url("${image.url}")`:undefined}} title={`${s.title} · ${status} · ${clock(timing.start)}–${clock(timing.end)}${editable?' · Arraste para mover; bordas para ajustar a duração':''}`} onClick={e=>{e.stopPropagation();store.seek(s.start);onPick(s)}}>
            {editable&&<span className="ap-clip-trim ap-clip-trim-start" data-clip-edge="start" aria-hidden="true" title="Ajustar início"/>}
            <span className="ap-clip-title">{s.title}</span><small>{(generated?['queued','running'].includes(generated.status):pending(s)&&s.generation?.status!=='uncertain')&&<Loader2 size={11} className="ap-spin"/>}{editing?`${(timing.end-timing.start).toFixed(2)} s`:status}</small>
            {editable&&<span className="ap-clip-trim ap-clip-trim-end" data-clip-edge="end" aria-hidden="true" title="Ajustar fim"/>}
          </button>
        })}
      </div></div>)}
      <div className="ap-track-row"><div className="ap-track-label ap-captions-label">Legenda</div><div className="ap-captions-track" onClick={e=>store.seek(cursor(e))} title="Legenda sincronizada da música — clique para ir ao tempo">
        {captions.length===0&&<span className="ap-captions-empty">Sem legenda sincronizada ainda — analise a música para exibir a letra na timeline</span>}
        {captions.map((c,i)=>{const active=c.start<=time&&time<=c.end;return <button type="button" key={`${c.start}-${i}`} className={'ap-caption-cue '+(active?'ap-caption-cue-active':'')} style={{left:c.start/p.duration*100+'%',width:Math.max((c.end-c.start)/p.duration*100,.4)+'%'}} title={`${clock(c.start).slice(0,5)} – ${clock(c.end).slice(0,5)} · ${c.text}`} onClick={e=>{e.stopPropagation();store.seek(c.start)}}>{c.text}</button>})}
      </div></div>
      <div className="ap-track-label">Música</div><div className="ap-master" onClick={e=>store.seek(cursor(e))}>{wavePath&&<svg className="ap-waveform" viewBox="0 0 1000 34" preserveAspectRatio="none" aria-hidden="true"><path d={wavePath} stroke="currentColor" strokeWidth=".5" fill="none"/></svg>}<span>{p.name}</span></div>
      <div className="ap-playhead" style={{left:PREVIEW_TIMELINE_HEADER+time/p.duration*w}}/>
    </div></div>
    <p className="ap-caption">Arraste a cena para mover e as bordas para ajustar a duração. Dois cliques num espaço vazio criam uma cena. Ctrl + roda: zoom. Shift + roda: lados.</p>
  </section>
}

function PreviewCaptionOverlay({captions,store,enabled}:{captions:PreviewCaption[];store:PlaybackStore;enabled:boolean}){
  const time=useSyncExternalStore(store.subscribe,store.getTime,store.getTime)
  if(!enabled||!captions.length)return null
  const cue=captionAtTime(captions,time)
  if(!cue)return null
  return <div className="ap-player-subtitle" aria-live="polite"><span>{cue.text}</span></div>
}

function SceneInspector({p,draft,scene,busy,onChange,onSave,onDiscard,onCancel,onGenerate,onChoose,onDelete,onPlay}:{p:PreviewProject;draft:SceneDraft;scene:PreviewScene|undefined;busy:boolean;onChange:(d:SceneDraft)=>void;onSave:()=>Promise<PreviewProject|undefined>;onDiscard:()=>void;onCancel:()=>void;onGenerate:()=>void;onChoose:(id:string)=>void;onDelete:()=>void;onPlay:()=>void}){
  const layout=p.layouts.find(l=>l.id===draft.layoutId)??p.layouts[0]
  const upd=(patch:Partial<SceneDraft>)=>{const next={...draft,...patch};onChange({...next,engine:resolvePreviewVideoEngine(next)})}
  const dirty=scene?JSON.stringify(sceneDraft(scene))!==JSON.stringify(draft):true
  const sceneCaptions=captionsInRange(p.captions,draft.start,draft.end)
  const hasCaptionsCatalog=Boolean(p.captions?.length)
  return <aside className="ap-panel ap-inspector">
    <div className="ap-panel-head"><h2>{scene?'Direção da cena':'Nova cena'}</h2><Button secondary onClick={onCancel}>Fechar</Button></div>
    <div className="ap-stage-toolbar"><span className="ap-tag">{trackLabel(draft.track)}</span>{scene&&<span className="ap-caption">{timelineLabel(p,scene)}</span>}</div>
    {hasCaptionsCatalog&&<div className="ap-scene-lyric">
      <span className="ap-scene-lyric-label">{sceneCaptions.length?'Legenda neste trecho':'Sem canto na legenda (instrumental)'}</span>
      {sceneCaptions.length?<p>{sceneCaptions.map(c=>c.text).join(' ')}</p>:draft.track==='singer'?<p className="ap-scene-lyric-warn">Não há voz cantada na legenda neste intervalo. Prefira Banda, Plateia ou B-roll em vez de LipSync.</p>:null}
    </div>}
    {scene?.generation?.error&&<p className="ap-error">{scene.generation.error}</p>}
    <label className="ap-check"><input type="checkbox" checked={draft.locked} disabled={busy} onChange={e=>upd({locked:e.target.checked})}/> Travar cena</label>
    <fieldset disabled={draft.locked||!!scene?.locked||busy} className="ap-fieldset">
      <Field label="Título"><input maxLength={160} value={draft.title} onChange={e=>upd({title:e.target.value})}/></Field>
      <div className="ap-coordinates"><Field label="Início (s)"><NumberInput min="0" step=".01" value={draft.start} onCommit={n=>upd({start:n})}/></Field><Field label="Fim (s)"><NumberInput max={p.duration} step=".01" value={draft.end} onCommit={n=>upd({end:n})}/></Field></div>
      <Field label="Faixa"><select value={draft.track} onChange={e=>upd({track:e.target.value as PreviewTrack})}>{PREVIEW_TRACKS.map(t=><option key={t.id} value={t.id}>{t.name}</option>)}</select></Field>
      <Field label="Mapa espacial"><select value={layout.id} onChange={e=>{const l=p.layouts.find(l=>l.id===e.target.value)!;upd({layoutId:l.id,cameraId:l.cameras.find(c=>c.id===draft.cameraId)?.id??l.cameras[0].id})}}>{p.layouts.map((l,i)=><option key={l.id} value={l.id}>{l.name} · rev. {i+1}</option>)}</select></Field>
      <Field label="Câmera"><select value={draft.cameraId} onChange={e=>upd({cameraId:e.target.value})}>{layout.cameras.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
      <Field label="Prompt da imagem (Flow)"><textarea rows={4} maxLength={8000} placeholder="Baterista em plano lateral, luz quente…" value={draft.imagePrompt} onChange={e=>upd({imagePrompt:e.target.value})}/></Field>
      {draft.track==='audience'&&<label className="ap-check"><input type="checkbox" checked={crowdSinging(draft)} onChange={e=>upd({singing:e.target.checked})}/> Plateia cantando junto</label>}<p className="ap-caption">Vídeo no {resolvePreviewVideoEngine(draft)==='comfy'?'ComfyUI, com o áudio da música':'Flow'}</p>
      <Field label="Direção do movimento / vídeo"><textarea rows={3} maxLength={8000} value={draft.videoPrompt} onChange={e=>upd({videoPrompt:e.target.value})} placeholder="Dolly in, mão toca cordas, corte no refrão…"/></Field>
      <div className="ap-panel-head"><h3>Movimentos por segundos</h3><Button secondary onClick={()=>{const start=draft.motion.at(-1)?.end??0,end=Math.min(draft.end-draft.start,start+2);if(end>start)upd({motion:[...draft.motion,{start,end,camera:'',action:''}]})}} aria-label="Adicionar movimento" title="Adicionar movimento"><Plus size={13}/></Button></div>
      {draft.motion.map((m,i)=><div className="ap-motion" key={i}><div className="ap-coordinates"><Field label="De (s)"><NumberInput min="0" step=".1" value={m.start} onCommit={n=>upd({motion:draft.motion.map((a,j)=>j===i?{...a,start:n}:a)})}/></Field><Field label="Até (s)"><NumberInput step=".1" value={m.end} onCommit={n=>upd({motion:draft.motion.map((a,j)=>j===i?{...a,end:n}:a)})}/></Field><Button secondary aria-label="Excluir movimento" onClick={()=>upd({motion:draft.motion.filter((_,j)=>j!==i)})}><Trash2 size={14}/></Button></div><Field label="Câmera / movimento"><input maxLength={200} value={m.camera} onChange={e=>upd({motion:draft.motion.map((a,j)=>j===i?{...a,camera:e.target.value}:a)})}/></Field><Field label="Ação"><textarea rows={2} maxLength={1000} value={m.action} onChange={e=>upd({motion:draft.motion.map((a,j)=>j===i?{...a,action:e.target.value}:a)})}/></Field></div>)}
      <ReferencePicker references={p.references} selected={draft.referenceIds} onChange={referenceIds=>upd({referenceIds})}/>
    </fieldset>
    <div className="ap-stage-toolbar ap-inspector-actions"><Button disabled={busy||!dirty} onClick={()=>void onSave()}>{scene?'Salvar cena':'Adicionar cena'}</Button>{dirty&&<Button secondary disabled={busy} onClick={onDiscard}>Descartar</Button>}<Button secondary disabled={busy} onClick={onPlay}><Play size={14}/> Testar trecho</Button></div>
    {scene&&<><div className="ap-panel-head"><h3>Frames</h3><Button secondary disabled={busy||dirty||scene.locked||pending(scene)||!scene.imagePrompt.trim()} onClick={onGenerate}><RefreshCw size={13}/>{scene.images.length?'Regenerar':'Gerar imagem'}</Button></div>
    <div className="ap-variants">{[...scene.images].reverse().map(i=><div key={i.id} className={'ap-variant '+(i.id===scene.chosenImageId?'ap-chosen':'')}><img src={i.url} alt={scene.title}/><div className="ap-stage-toolbar"><span className="ap-caption">{i.id===scene.chosenImageId?'Em uso':i.inputRevision===scene.inputRevision?'Nova opção':'Versão anterior'}</span><Button secondary disabled={busy||dirty||scene.locked||i.inputRevision!==scene.inputRevision||i.id===scene.chosenImageId} onClick={()=>onChoose(i.id)}><Check size={13}/> Aprovar</Button></div></div>)}</div>
    <Button secondary disabled={busy||scene.locked||pending(scene)} onClick={onDelete}><Trash2 size={14}/> Excluir cena</Button></>}
  </aside>
}
function Workspace({initial,onBack}:{initial:PreviewProject;onBack:()=>void}){
  const comfyQueue=useComfyQueue()
  const {ask,dialog}=useConfirm()
  const [p,setP]=useState(initial)
  const stored='atlas.preview.'+initial.id+'.'
  const [tab,setTab]=useSessionState<'production'|'edit'>(stored+'tab','production')
  // Rascunhos por cena: trocar de cena, de painel ou de aba não descarta o que foi digitado.
  const [edits,setEdits]=useSessionState<SceneEdits>(stored+'edits',{}),[newDraft,setNewDraft]=useSessionState<SceneDraft|null>(stored+'new',null)
  const [selected,setSelected]=useSessionState<string|null>(stored+'scene',null)
  const [storedStage,setStoredStage]=useSessionState<{layoutId:string;draft:StageLayout}|null>(stored+'stage',null)
  const stageDraft=storedStage?.layoutId===p.layoutId?storedStage.draft:null,stageDirty=stageDraft!==null
  const keepStageDraft=useCallback((draft:StageLayout|null)=>setStoredStage(draft?{layoutId:p.layoutId,draft}:null),[p.layoutId,setStoredStage])
  const [sideMode,setSideMode]=useSessionState<'inspector'|'chat'>(stored+'side','inspector')
  const videoPanel=useRef<HTMLDivElement>(null)
  const [showCaptions,setShowCaptions]=useState(true)
  const [focusRequest,setFocusRequest]=useState<{time:number}>()
  const [busy,setBusy]=useState(false),[error,setError]=useState('')
  const [videoProduction,setVideoProduction]=useState<PreviewVideoProduction|null>(null),[videoBusy,setVideoBusy]=useState(false)
  const [liveImageModels,setLiveImageModels]=useState<FlowProviderModelOption[]>([])
  const videoAction=useRef(false)
  const active=useRef(false);const snapshot=useRef(p);snapshot.current=p
  useEffect(()=>{let alive=true;getAtlasApi().flowVideo?.getCapabilities?.().then(caps=>{if(alive&&Array.isArray(caps?.image?.models))setLiveImageModels(caps.image.models)}).catch(()=>{/* fallback para modelos conhecidos */});return()=>{alive=false}},[])
  const imageModelOptions=useMemo(()=>{
    const seen=new Set<string>(),out:{id:string;label:string}[]=[]
    for(const m of [...liveImageModels,...GOOGLE_FLOW_FALLBACK_IMAGE_MODELS]){
      if(!m.id||seen.has(m.id))continue
      seen.add(m.id);out.push({id:m.id,label:m.label||m.id})
    }
    if(p.imageModel&&!seen.has(p.imageModel))out.unshift({id:p.imageModel,label:p.imageModel})
    return out
  },[liveImageModels,p.imageModel])
  const store=useMemo(createPlaybackStore,[])
  useEffect(()=>{store.setDuration(initial.duration);return()=>store.pause()},[initial.duration,store])
  const data=useMemo(()=>projectTimeline(p,new Map((videoProduction?.revision===p.revision?videoProduction.scenes:[]).flatMap(s=>s.video?[[s.sceneId,s.video] as const]:[]))),[p,videoProduction])
  useEffect(()=>{let alive=true;let fetching=false;const refresh=()=>{if(videoAction.current||fetching)return;fetching=true;api().videoGet(initial.id).then(v=>{if(alive&&!videoAction.current)setVideoProduction(previous=>JSON.stringify(previous)===JSON.stringify(v)?previous:v)}).catch(()=>{/* Status retried on the next poll. */}).finally(()=>{fetching=false})};refresh();const interval=setInterval(refresh,2000);return()=>{alive=false;clearInterval(interval)}},[initial.id])
  async function runVideo(action:()=>Promise<PreviewVideoProduction>){if(videoAction.current)return;videoAction.current=true;setVideoBusy(true);setError('');try{setVideoProduction(await action())}catch(e){setError(errorText(e))}finally{videoAction.current=false;setVideoBusy(false)}}
  useEffect(()=>{let alive=true;const timer=setInterval(()=>{if(!active.current&&(snapshot.current.scenes.some(pending)||snapshot.current.automation&&snapshot.current.automation.status!=='review')){const current=snapshot.current;api().get(current.id).then(next=>{if(alive&&!active.current&&snapshot.current.revision===current.revision)setP(next)}).catch(e=>{if(alive)setError(errorText(e))})}},2000);return()=>{alive=false;clearInterval(timer)}},[])
  async function run(action:()=>Promise<PreviewProject|null>){if(active.current)return;active.current=true;setBusy(true);setError('');try{const next=await action();if(next)setP(next);return next??undefined}catch(e){setError(errorText(e));try{setP(await api().get(p.id))}catch{/* preserve snapshot */}}finally{setBusy(false);active.current=false}}
  const montageCheck=useMemo(()=>inspectPreviewMontage(p),[p])
  const gapRepairs=useMemo(()=>planShortGapRepairs(p),[p])
  const productionLocked=!!p.automation&&p.automation.status!=='review'
  const videoRunning=videoProduction?.status==='running'||!!videoProduction?.batch
  const editBusy=busy||productionLocked||videoBusy||videoRunning
  const scene=p.scenes.find(s=>s.id===selected)
  const draft=scene?draftWithEdits(scene,edits[scene.id]):newDraft
  const unsavedScenes=p.scenes.filter(s=>edits[s.id]).length
  const patch=(edit:PreviewEdit)=>run(()=>api().patch(p.id,p.revision,edit))
  const chat=usePreviewAiChat({project:p,store,selectedSceneId:scene?.id??null,disabled:busy,
    onProjectUpdate:(next,focusSceneId,seekSec)=>{setP(next);if(focusSceneId&&next.scenes.some(s=>s.id===focusSceneId))setSelected(focusSceneId);if(typeof seekSec==='number')store.seek(seekSec)},
    onExternalSync:flags=>{if(flags.videoProductionUpdated)void api().videoGet(p.id).then(v=>setVideoProduction(v)).catch(()=>{});if(flags.comfyConfigUpdated)void comfyQueue.refresh().catch(()=>{})}})
  function pick(s:PreviewScene){setSelected(s.id)}
  function changeDraft(next:SceneDraft){if(scene)setEdits(all=>setSceneEdits(all,scene,next));else setNewDraft(next)}
  function closeScene(){setSelected(null);setNewDraft(null)}
  function focusTime(time:number){store.pause();store.seek(time);setFocusRequest({time})}
  function askRepairGaps(){
    if(editBusy||!gapRepairs.length)return
    ask({title:gapRepairs.length===1?'Ajustar 1 lacuna?':`Ajustar ${gapRepairs.length} lacunas?`,message:'As cenas vizinhas serão estendidas para cobrir espaços de até 250 ms. Os frames aprovados, a música e os demais cortes não mudam. Nada será gerado.',confirmLabel:'Ajustar',onConfirm:()=>void repairGaps()})
  }
  async function repairGaps(){
    await patch({kind:'repairShortGaps'})
  }
  function create(track:PreviewTrack,t:number){
    if(editBusy)return
    const start=Math.floor(t*100)/100,layout=p.layouts.find(l=>l.id===p.layoutId)!
    if(p.scenes.some(s=>s.track===track&&s.start<=start&&s.end>start))return
    const end=Math.min(p.duration,start+5,...p.scenes.filter(s=>s.track===track&&s.start>start).map(s=>s.start))
    if(end-start<.05)return
    setSelected(null);setNewDraft({title:start===0?'Abertura · '+trackLabel(track):trackLabel(track),track,start,end,imagePrompt:newDraft?.imagePrompt??'',videoPrompt:newDraft?.videoPrompt??'',engine:'comfy',layoutId:layout.id,cameraId:layout.cameras[track==='audience'?Math.min(3,layout.cameras.length-1):0].id,referenceIds:[],motion:[],locked:false});setSideMode('inspector')
  }
  async function saveScene(){
    if(!draft)return
    const oldIds=new Set(p.scenes.map(s=>s.id));const next=await patch(scene?{kind:'updateScene',sceneId:scene.id,scene:draft}:{kind:'addScene',scene:draft})
    const s=next?.scenes.find(s=>scene?s.id===scene.id:!oldIds.has(s.id))
    if(s){setEdits(all=>dropSceneEdits(all,s.id));if(!scene)setNewDraft(null);pick(s)}
    return next
  }
  const retime:ClipEditCommit=async(id,timing,revision,kind)=>{
    if(editBusy||active.current||p.revision!==revision)return false
    const target=p.scenes.find(s=>s.id===id)
    if(!target||!canEditPreviewClip(target,editBusy))return false
    const next=await patch({kind:'updateScene',sceneId:id,scene:sceneWithClipTiming(target,timing)})
    const saved=next?.scenes.find(s=>s.id===id)
    if(!saved)return false
    setEdits(all=>dropSceneEdits(all,id,['start','end','motion']))
    pick(saved)
    store.seek(kind==='trim-end'?Math.max(saved.start,saved.end-.01):saved.start)
    return true
  }
  const modelDetail=(model:string|null|undefined)=>({label:'Modelo',value:model||'Modelo ativo no Flow'})
  function generate(ids:string[]){
    if(!ids.length)return
    ask({title:ids.length===1?'Gerar 1 imagem no Flow?':`Gerar ${ids.length} imagens no Flow?`,details:[modelDetail(p.imageModel)],message:'Pode consumir créditos do Flow. Nenhum vídeo será gerado.\n\nAo continuar, você confirma que tem direito de usar as imagens de referência.',confirmLabel:ids.length===1?'Gerar imagem':'Gerar imagens',onConfirm:()=>sendFrames(ids)})
  }
  function sendFrames(ids:string[]){
    // Show the operation directly in the timeline while the isolated batch is being reserved.
    const old=p
    setP({...p,scenes:p.scenes.map(s=>ids.includes(s.id)?{...s,generation:{id:'request',flowSceneId:'request',inputRevision:s.inputRevision,status:'queued'}}:s)})
    void run(()=>api().generate(old.id,old.revision,ids,true,true))
  }
  const candidates=p.scenes.filter(s=>!s.locked&&!pending(s)&&s.imagePrompt.trim()&&!s.images.some(i=>i.inputRevision===s.inputRevision))
  const startAuto=(c:PreviewAutomaticConfig)=>{
    const autoModel=c.imageModel!==undefined?c.imageModel:p.imageModel
    ask({title:'Gerar referências e frames no Flow?',details:[modelDetail(autoModel)],message:'A quantidade de imagens depende da duração da música e pode consumir créditos do Flow. Nenhum vídeo será gerado.\n\nAo continuar, você confirma que tem direito de usar as imagens de referência.',confirmLabel:'Gerar imagens',
      onConfirm:()=>{closeScene();setEdits({});void run(()=>api().startAutomatic(p.id,p.revision,{...c,imageModel:autoModel??null},true,true))}})
  }
  const resumeAuto=()=>ask({title:'Retomar a geração de imagens?',details:[modelDetail(p.imageModel)],message:'Pode consumir créditos do Flow. As imagens prontas são mantidas.\n\nAo continuar, você confirma que tem direito de usar as imagens de referência.',confirmLabel:'Retomar',onConfirm:()=>void run(()=>api().resumeAutomatic(p.id,p.revision,true,true))})
  const reconcileFlow=(confirmResetUnverified:boolean)=>run(()=>api().reconcileFlow(p.id,p.revision,confirmResetUnverified))
  const askRelease=()=>ask({title:'Liberar para reenviar?',message:'Libere somente se você já conferiu no Google Flow que estas imagens não foram geradas. Se já existirem lá, reenviar cria duplicatas e pode consumir créditos de novo.',confirmLabel:'Já conferi, liberar',tone:'warning',onConfirm:()=>void reconcileFlow(true)})
  const approveMontage=()=>{
    if(!unsavedScenes)return void patch({kind:'approve'})
    ask({title:'Aprovar sem as edições não salvas?',message:`${unsavedScenes===1?'1 cena tem mudanças que você ainda não salvou':`${unsavedScenes} cenas têm mudanças que você ainda não salvou`}. A aprovação vale só para o que está salvo.`,confirmLabel:'Aprovar assim mesmo',cancelLabel:'Voltar e revisar',tone:'warning',onConfirm:()=>void patch({kind:'approve'})})
  }
  const uncertainSceneCount=p.scenes.filter(s=>s.generation?.status==='uncertain').length
  return <div className="ap-workspace">{dialog}
    <div className="ap-header"><div className="ap-stage-toolbar"><Button secondary onClick={()=>{if(!busy)onBack()}}><ArrowLeft size={16}/> Projetos</Button><div><h1>{p.name}</h1><p>Atlas Preview · {p.scenes.length} cenas · {clock(p.duration)}</p></div></div><div className="ap-stage-toolbar"><Field label="Modelo de imagem (Flow)"><select aria-label="Modelo de imagem do Flow" value={p.imageModel??''} disabled={busy} title="Modelo usado nas próximas gerações de referências e frames no Flow" onChange={e=>void patch({kind:'imageModel',imageModel:e.target.value||null})}><option value="">Padrão do Flow</option>{imageModelOptions.map(m=><option key={m.id} value={m.id}>{m.label}</option>)}</select></Field>{p.approvedRevision===p.revision?<Button onClick={()=>{setTab('edit');requestAnimationFrame(()=>videoPanel.current?.scrollIntoView({block:'start'}))}}><Clapperboard size={15}/> Produzir vídeos</Button>:<Button disabled={editBusy||!montageCheck.ready} title={editBusy?'Aguarde ou encerre a produção ativa':!montageCheck.ready?'Confira as pendências da montagem':undefined} onClick={approveMontage}><Check size={15}/>Aprovar montagem</Button>}</div></div>
    <div className="ap-tabs" role="tablist" aria-label="Etapas do Preview"><button type="button" role="tab" aria-selected={tab==='production'} className={tab==='production'?'active':''} onClick={()=>{store.pause();setTab('production')}}><Sparkles size={17}/> Produção automática</button><button type="button" role="tab" aria-selected={tab==='edit'} className={tab==='edit'?'active':''} onClick={()=>setTab('edit')}><Clapperboard size={17}/> Montagem</button></div>
    {error&&<div role="alert" className="ap-error ap-error-sticky">{error} <button type="button" onClick={()=>setError('')}>Fechar</button></div>}
    {tab==='production'?<AutomaticProduction p={p} busy={busy} imageModelOptions={imageModelOptions} onChangeImageModel={model=>void patch({kind:'imageModel',imageModel:model})} onSecondSinger={channelId=>void patch({kind:'secondSinger',channelId})} onStart={startAuto} onPause={()=>void run(()=>api().pauseAutomatic(p.id,p.revision))} onResume={resumeAuto} onFinish={()=>ask({title:'Encerrar a produção automática?',message:'As imagens prontas ficam no projeto para você editar manualmente.',confirmLabel:'Encerrar e editar',onConfirm:()=>void run(()=>api().finishAutomatic(p.id,p.revision))})} onReconcile={release=>release?askRelease():void reconcileFlow(false)} onTimeline={()=>setTab('edit')} onRegenerateReference={input=>run(()=>api().regenerateReference(p.id,p.revision,input))} onSelectReferenceVersion={(key,refId)=>run(()=>api().selectReferenceVersion(p.id,p.revision,key,refId))} onImportReference={key=>run(()=>api().importAutomaticReference(p.id,p.revision,key))} stageDirty={stageDirty} stage={<StageLayoutEditor key={p.layoutId} layout={p.layouts.find(l=>l.id===p.layoutId)!} references={p.references} busy={editBusy} unsaved={stageDraft} onDraft={keepStageDraft} onSave={async(layout,applyToUnlocked)=>{await patch({kind:'layout',layout,applyToUnlocked})}} onImport={role=>void run(()=>api().importReference(p.id,p.revision,role))}/>}/>:<>
      {uncertainSceneCount>0&&<div className="ap-reconcile-box" role="region" aria-label="Reconciliação no Flow"><div><strong>{uncertainSceneCount} cena(s) sem confirmação no Flow</strong><p>Verifique no Flow para recuperar imagens concluídas ou libere para reenviar com o modelo escolhido.</p></div><div className="ap-stage-toolbar"><Button disabled={busy} onClick={()=>void reconcileFlow(false)}><RefreshCw size={14}/> Reconciliar no Flow</Button><Button secondary disabled={busy} onClick={askRelease}>Já conferi no Flow — liberar</Button></div></div>}
      <div className="ap-edit-grid"><section className="ap-panel ap-monitor"><div className="ap-panel-head"><h2>Pré-visualização</h2><div className="ap-stage-toolbar">{(p.captions?.length??0)>0&&<Button secondary aria-pressed={showCaptions} title="Mostrar ou ocultar legenda da música sobre o vídeo" onClick={()=>setShowCaptions(v=>!v)}><Captions size={14}/> {showCaptions?'Legenda ativa':'Legenda oculta'}</Button>}<span className="ap-tag">{videoProduction?.revision===p.revision&&videoProduction.scenes.some(s=>s.video)?'Montagem de vídeos · 16:9':'Montagem de imagens · 16:9'}</span></div></div><div className="ap-player"><PreviewPlayer timeline={data.timeline} assets={data.assets} store={store}/><PreviewCaptionOverlay captions={p.captions??[]} store={store} enabled={showCaptions}/></div><div className="ap-stage-toolbar">{p.scenes.length===0&&<><Button secondary disabled={editBusy} onClick={()=>void run(()=>api().seedCuts(p.id,p.revision,false))}>Importar cortes musicais</Button><Button secondary disabled={editBusy} onClick={()=>void run(()=>api().seedCuts(p.id,p.revision,true))}>Analisar música e criar cortes</Button></>}{candidates.length>0&&<Button disabled={editBusy} onClick={()=>generate(candidates.map(s=>s.id))}><RefreshCw size={14}/> Gerar frames pendentes ({candidates.length})</Button>}</div>{productionLocked&&<p className="ap-caption">{automationRunning(p.automation)?'Produção automática em andamento. Os frames serão incorporados à timeline.':'Produção pausada ou interrompida. Retome ou encerre pela aba Produção automática.'}</p>}</section>
      <div className="ap-side-stack">
        <div className="ap-side-tabs" role="tablist" aria-label="Painel lateral da montagem">
          <button type="button" role="tab" aria-selected={sideMode==='inspector'} className={sideMode==='inspector'?'active':''} onClick={()=>setSideMode('inspector')}><Clapperboard size={14}/> Direção da cena</button>
          <button type="button" role="tab" aria-selected={sideMode==='chat'} className={sideMode==='chat'?'active':''} onClick={()=>setSideMode('chat')}><Sparkles size={14}/> Chat IA</button>
        </div>
        {sideMode==='chat'?<aside className="ap-panel ap-chat-panel"><PreviewAiChatPanel chat={chat} project={p} store={store} selectedScene={scene} disabled={busy} generateDisabled={editBusy} unsavedScene={!!scene&&!!edits[scene.id]} readOnlyReason={productionLocked?'A produção automática ainda está aberta. A IA responde, mas só altera cenas depois de você encerrá-la na aba Produção automática.':videoRunning?'Os vídeos estão sendo gerados. A IA responde, mas só altera cenas depois que o lote terminar ou for encerrado.':undefined} onFocusScene={(sceneId,startSec)=>{if(sceneId){const target=p.scenes.find(s=>s.id===sceneId);if(target){pick(target);store.seek(target.start);return}};if(typeof startSec==='number')store.seek(startSec)}} onClearScene={closeScene} onGenerateScenes={generate} onRegenerateReference={key=>{const job=p.automation?.references.find(r=>r.key===key);if(!job)return;ask({title:'Regenerar referência no Flow?',details:[{label:'Referência',value:job.title},modelDetail(p.imageModel)],message:'As referências que dependem desta também serão refeitas. Pode consumir créditos do Flow.\n\nAo continuar, você confirma que tem direito de usar as imagens de referência.',confirmLabel:'Regenerar',onConfirm:()=>void run(()=>api().regenerateReference(p.id,p.revision,{key,includeDependents:true,confirmedPaidRun:true,uploadConsent:true}))})}}/></aside>:draft?<SceneInspector key={selected??'new'} p={p} draft={draft} scene={scene} busy={editBusy} onChange={changeDraft} onSave={saveScene} onDiscard={()=>scene?setEdits(all=>dropSceneEdits(all,scene.id)):setNewDraft(null)} onCancel={closeScene} onGenerate={()=>selected&&generate([selected])} onChoose={imageId=>selected&&void patch({kind:'selectImage',sceneId:selected,imageId})} onDelete={()=>{if(selected)ask({title:'Excluir esta cena?',details:scene?[{label:'Cena',value:scene.title}]:undefined,message:'A cena sai da montagem.',confirmLabel:'Excluir cena',tone:'danger',onConfirm:()=>void patch({kind:'deleteScene',sceneId:selected}).then(next=>{if(next){setEdits(all=>dropSceneEdits(all,selected));closeScene()}})})}} onPlay={()=>store.playRange(draft.start,draft.end)}/>:<aside className="ap-panel ap-empty"><Clapperboard size={28}/><h2>Direção da cena</h2><p>Clique numa cena da timeline para editar, use Nova cena para criar, ou peça mudanças no Chat IA.</p></aside>}
      </div></div>
      <PreviewTimeline p={p} unsaved={edits} videoProduction={videoProduction} focusRequest={focusRequest} store={store} selected={selected} editBusy={editBusy} onRetime={retime} onPick={pick} onCreate={create}/>
      <MontageReadinessPanel p={p} busy={editBusy} check={montageCheck} repairs={gapRepairs} onApproveFrames={()=>ask({title:'Aprovar os frames exibidos?',message:'Todos os frames que estão na montagem agora serão aprovados. Nenhum vídeo será gerado.',confirmLabel:'Aprovar frames',onConfirm:()=>void patch({kind:'approveDisplayed'})})} onRepair={askRepairGaps} onFocusScene={s=>{pick(s);setSideMode('inspector');focusTime(s.start)}} onFocusGap={g=>{const neighbor=p.scenes.find(s=>Math.abs(s.end-g.start)<1e-8)??p.scenes.find(s=>Math.abs(s.start-g.end)<1e-8);if(neighbor){pick(neighbor);setSideMode('inspector')}focusTime((g.start+g.end)/2)}}/>
      <div ref={videoPanel} className="ap-video-anchor">
        <VideoProductionPanel p={p} state={videoProduction} selected={selected} busy={busy||videoBusy||productionLocked} onPrepare={()=>void runVideo(()=>api().videoPrepare(p.id,p.revision))} onControl={(action,sceneId)=>void runVideo(()=>api().videoControl(p.id,videoProduction?.revision??p.revision,action,action==='start'||action==='retry'||action==='release',sceneId))} onPick={id=>{const target=p.scenes.find(s=>s.id===id);if(target){pick(target);focusTime(target.start)}}}/>
      </div>
    </>}
  </div>
}
export function AtlasPreviewPage(){
  const navigate=useNavigate()
  const [searchParams,setSearchParams]=useSearchParams()
  const selectedGroupKey=searchParams.get('cantor'),previewId=searchParams.get('preview')
  const [catalog,setCatalog]=useState<PreviewCatalog|null>(null),[channels,setChannels]=useState<Channel[]>([]),[loading,setLoading]=useState(true)
  const [p,setP]=useState<PreviewProject|null>(null),[error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false)
  const [loadFailed,setLoadFailed]=useState('')
  const [creatorOpen,setCreatorOpen]=useState(false)
  const [source,setSource]=useState(''),[track,setTrack]=useState(''),[mode,setMode]=useState<PreviewProject['mode']>('automatic'),[importLive,setImportLive]=useState(false)
  const [creating,setCreating]=useState(false),[newName,setNewName]=useState(''),[newChannel,setNewChannel]=useState('')
  const active=useRef(false)
  const loadSeq=useRef(0)

  const groups=useMemo(()=>groupPreviewCatalog(catalog,channels),[catalog,channels])
  const selectedGroup=useMemo(
    ()=>selectedGroupKey!==null?groups.find(g=>g.key===selectedGroupKey)??null:null,
    [groups,selectedGroupKey],
  )
  const availableSources=selectedGroup?selectedGroup.sources:(catalog?.sources??[])
  const currentSource=availableSources.find(s=>s.id===source)??catalog?.sources.find(s=>s.id===source)

  const load=useCallback(async()=>{
    const seq=++loadSeq.current
    try{
      const [nextCatalog,nextChannels]=await Promise.all([
        api().catalog(),
        getAtlasApi().channels.list({channelType:'music'}),
      ])
      if(seq!==loadSeq.current)return
      setCatalog(nextCatalog)
      setChannels(nextChannels)
      setLoadFailed('')
    }catch(e){
      if(seq!==loadSeq.current)return
      setLoadFailed(errorText(e))
    }finally{
      if(seq===loadSeq.current)setLoading(false)
    }
  },[])

  useEffect(()=>{
    void load()
    const stopProjects=onProjectsChanged(()=>void load())
    return()=>{++loadSeq.current;stopProjects()}
  },[load])

  async function run(action:()=>Promise<void>){
    if(active.current)return
    active.current=true;setBusy(true);setError('');setNotice('')
    try{await action()}catch(e){setError(errorText(e))}finally{active.current=false;setBusy(false)}
  }
  const open=(action:()=>Promise<PreviewProject>)=>run(async()=>{
    const loaded=await action()
    setCreatorOpen(false)
    setCreating(false)
    setP(loaded)
    setSearchParams(old=>{const next=new URLSearchParams(old);next.set('preview',loaded.id);return next})
  })
  const openRef=useRef(p);openRef.current=p
  // O projeto aberto fica no endereço: ir ao Editor ou às Configurações e voltar reabre a mesma montagem.
  useEffect(()=>{
    if(!previewId){if(openRef.current)setP(null);return}
    if(openRef.current?.id===previewId)return
    let current=true
    api().get(previewId).then(loaded=>{if(current)setP(loaded)}).catch(e=>{
      if(!current)return
      setError(errorText(e))
      setSearchParams(old=>{const next=new URLSearchParams(old);next.delete('preview');return next},{replace:true})
    })
    return()=>{current=false}
  },[previewId,setSearchParams])
  function resetCreatorState(){
    setCreatorOpen(false);setCreating(false);setSource('');setTrack('');setImportLive(false);setNewName('');setNewChannel('')
  }
  function selectArtist(groupKey:string){
    resetCreatorState();setError('');setNotice('')
    setSearchParams({cantor:groupKey})
  }
  function backToArtists(){
    resetCreatorState();setError('');setNotice('')
    setSearchParams({})
  }
  function openCreator(){
    if(creatorOpen){setCreatorOpen(false);setCreating(false);return}
    const scopedSources=selectedGroup?selectedGroup.sources:(catalog?.sources??[])
    const singleSource=scopedSources.length===1?scopedSources[0]:undefined
    setSource(singleSource?.id??'')
    setTrack(singleSource?.tracks[0]?.id??'')
    setImportLive(false)
    setCreating(false)
    setNewName('')
    setNewChannel(selectedGroup?.channelId??'')
    setCreatorOpen(true)
  }
  function chooseSource(id:string){
    setSource(id)
    setTrack((availableSources.find(s=>s.id===id)??catalog?.sources.find(s=>s.id===id))?.tracks[0]?.id??'')
    setImportLive(false)
  }
  function toggleCreatingProject(){
    if(creating){setCreating(false);return}
    setNewName('')
    setNewChannel(selectedGroup?.channelId??'')
    setCreating(true)
  }
  function createProject(){
    if(!catalog||!newName.trim())return
    void run(async()=>{
      const created=await createPreviewSource(getAtlasApi().projects,newName,newChannel)
      const enriched=created.channelId!==undefined?created:{...created,channelId:newChannel||null}
      setCatalog(c=>c?upsertPreviewSource(c,enriched):c)
      const targetGroupKey=previewCatalogGroupKey(enriched.channelId??null)
      if(selectedGroup&&targetGroupKey!==selectedGroup.key){
        setSearchParams({cantor:targetGroupKey})
      }
      setSource(enriched.id);setTrack('');setImportLive(false);setCreating(false)
      setNewName('');setNewChannel(selectedGroup?.channelId??'')
      notifyProjectsChanged()
      setNotice('Projeto criado. Importe a música para começar.')
    })
  }
  function importMusic(){
    if(!currentSource)return
    void run(async()=>{
      const result=await importPreviewSourceTrack(getAtlasApi().music,currentSource)
      if(!result)return
      setCatalog(c=>c?upsertPreviewSource(c,result.source):c)
      setTrack(result.trackId);setImportLive(false)
      notifyProjectsChanged()
      setNotice('Música importada. Você já pode criar o Preview.')
    })
  }
  function submitCreatePreview(){
    if(!currentSource?.tracks.some(t=>t.id===track))return
    void run(async()=>{
      const created=await api().create({projectId:source,trackId:track,mode,importLive})
      const targetKey=previewCatalogGroupKey(created.sourceChannelId??currentSource.channelId??null)
      resetCreatorState()
      setP(created)
      setSearchParams({cantor:targetKey,preview:created.id})
    })
  }

  if(p){
    return <PageShell className="ap-shell">
      <Workspace key={p.id} initial={p} onBack={()=>{setP(null);setSearchParams(old=>{const next=new URLSearchParams(old);next.delete('preview');return next});void load()}}/>
    </PageShell>
  }

  return <PageShell key={selectedGroupKey||'artists'}>
    <AtlasPreviewCatalog
      groups={groups}
      selectedGroupKey={selectedGroupKey}
      loading={loading||!!previewId}
      loadFailed={catalog?'':loadFailed}
      onRetry={()=>{setLoading(true);void load()}}
      busy={busy}
      error={error}
      notice={notice}
      creator={{
        open:creatorOpen,
        selectedGroup,
        sources:availableSources,
        channels,
        sourceId:source,
        trackId:track,
        mode,
        importLive,
        busy,
        creatingProject:creating,
        newProjectName:newName,
        newProjectChannelId:newChannel,
        onClose:()=>{setCreatorOpen(false);setCreating(false)},
        onChangeSource:chooseSource,
        onChangeTrack:id=>{setTrack(id);setImportLive(false)},
        onChangeMode:setMode,
        onChangeImportLive:setImportLive,
        onImportMusic:importMusic,
        onCreatePreview:submitCreatePreview,
        onToggleCreatingProject:toggleCreatingProject,
        onChangeNewProjectName:setNewName,
        onChangeNewProjectChannel:setNewChannel,
        onSubmitNewProject:createProject,
      }}
      onSelectArtist={selectArtist}
      onBackToArtists={backToArtists}
      onOpenPreview={(preview,groupKey)=>{
        if(selectedGroupKey!==groupKey)setSearchParams({cantor:groupKey})
        void open(()=>api().get(preview.id))
      }}
      onOpenCreator={openCreator}
      onGoToChannels={()=>navigate('/canais')}
    />
  </PageShell>
}
