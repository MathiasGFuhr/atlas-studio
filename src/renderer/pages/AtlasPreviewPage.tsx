import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { projectCatalogPath } from '../lib/projectCatalogGroups'
import { Check, Clapperboard, GripVertical, Loader2, Map as MapIcon, Maximize2, Minus, Pause, Play, Plus, RefreshCw, Rows3 } from 'lucide-react'
import { getAtlasApi } from '../lib/api'
import { useComfyQueue } from '../hooks/useComfyQueue'
import { useConfirm } from '../hooks/useConfirm'
import { useFlowVideoAccount } from '../hooks/useFlowVideoAccount'
import type { FlowVideoAccountState } from '../components/atlasPreview/flowVideoSelection'
import { notifyProjectsChanged, onProjectsChanged } from '../lib/projectEvents'
import { importPreviewSourceTrack,importSongAsSource, upsertPreviewSource } from '../lib/atlasPreviewSources'
import { useMusicInbox } from '../hooks/useMusicInbox'
import { groupPreviewCatalog, previewCatalogGroupKey } from '../lib/atlasPreviewCatalogGroups'
import type { Channel } from '../../shared/types'
import type { PreviewShowView } from '../../shared/atlasPreview/show'
import { ShowBar } from '../components/atlasPreview/ShowBar'
import { showWorking, type SetListSong } from '../components/atlasPreview/showCreator'
import { useShow, type ShowSongContext } from '../components/atlasPreview/useShow'
import { voiceLabel } from '../../shared/atlasPreview/voices'
import { PageShell } from '../components/PageShell'
import { PreviewPlayer } from '../components/editor/PreviewPlayer'
import { createPlaybackStore, type PlaybackStore } from '../lib/editor/playbackStore'
import { Button, Field, thumbUrl } from '../components/atlasPreview/controls'
import { AtlasPreviewCatalog } from '../components/atlasPreview/AtlasPreviewCatalog'
import { Modal } from '../components/Modal'
import { IdeaStep } from '../components/atlasPreview/IdeaStep'
import { VisualStep } from '../components/atlasPreview/VisualStep'
import { SceneInspector, SceneRequest } from '../components/atlasPreview/SceneInspector'
import { SceneStrip, sceneBadge, type SceneAsking } from '../components/atlasPreview/SceneStrip'
import { GapOverlay, PlayerBar } from '../components/atlasPreview/PlayerBar'
import { StepAction, StepHeader } from '../components/atlasPreview/StepHeader'
import { finishedSteps, gapFill, nextSceneFix, resumesAfterReconcile, suggestedStep, uncertainImages, uncertainNames, uncertainTitle, type PreviewStep } from '../components/atlasPreview/previewSteps'
import { usePreviewConcept } from '../components/atlasPreview/usePreviewConcept'
import { PreviewAiChatPanel } from '../components/atlasPreview/PreviewAiChatPanel'
import { usePreviewAiChat } from '../components/atlasPreview/usePreviewAiChat'
import { useSessionState } from '../components/atlasPreview/useSessionState'
import { draftWithEdits, dropSceneEdits, setSceneEdits, type SceneEdits } from '../components/atlasPreview/sceneEdits'
import { VideoProductionPanel } from '../components/atlasPreview/VideoProductionPanel'
import { ImageReviewPanel } from '../components/atlasPreview/ImageReviewPanel'
import { AiProviderSelect } from '../components/atlasPreview/AiProviderSelect'
import { HiddenLipSyncPanel, MontageReadinessPanel, formatApprovalTime } from '../components/atlasPreview/MontageReadinessPanel'
import { canRequeueComfyScene, isPreviewComfyRunning, previewVideoLabel, type PreviewVideoProduction } from '../../shared/atlasPreview/videoProduction'
import { StageStudio } from '../components/atlasPreview/StageLayoutEditor'
import { usePreviewTimelineNavigation } from '../components/atlasPreview/usePreviewTimelineNavigation'
import { PREVIEW_TIMELINE_HEADER } from '../components/atlasPreview/timelineNavigation'
import { canEditPreviewClip,usePreviewClipEditing,type ClipEditCommit } from '../components/atlasPreview/usePreviewClipEditing'
import { sceneWithClipTiming } from '../components/atlasPreview/timelineClipEditing'
import { adjacentPreviewLane,previewGapKey,previewLaneById,reconcileGapLanes,resolveGapLane,setGapLane,type GapLaneMap } from '../components/atlasPreview/timelineGapDrag'
import { usePreviewGapDragging } from '../components/atlasPreview/usePreviewGapDragging'
import { automaticFrameQueue, automationBlocksAiEdits, automationRunning, displayImage, formatPreviewError, PREVIEW_LANES, resolvePreviewVideoEngine, sceneLabel, sceneLane, toSceneDraft, type PreviewAiProvider, type PreviewAutomaticConfig, type PreviewCaption, type PreviewCatalog, type PreviewEdit, type PreviewLane, type PreviewProject, type PreviewScene, type SceneDraft, type StageLayout } from '../../shared/atlasPreview/contracts'
import { defaultReferencesForLane } from '../../shared/atlasPreview/sceneReferences'
import { captionAtTime } from '../../shared/atlasPreview/captions'
import { GOOGLE_FLOW_FALLBACK_IMAGE_MODELS, type FlowProviderModelOption } from '../../shared/flowVideo'
import type { EditorWaveform } from '../../shared/editor/types'
import { inspectPreviewMontage, montageReady, planGapClose, planHiddenTrims, planShortGapRepairs, previewMontageGaps, projectTimeline, type PreviewGap } from '../../shared/atlasPreview/timeline'
import './atlasPreview.css'

const api=()=>getAtlasApi().atlasPreview
const errorText=(e:unknown)=>formatPreviewError(e)
const clock=(t:number)=>`${Math.floor(t/60).toString().padStart(2,'0')}:${(t%60).toFixed(2).padStart(5,'0')}`
const timelineLabel=(p:PreviewProject,s:PreviewScene)=>!s.generation&&!displayImage(s)&&p.automation&&p.automation.status!=='review'
  ?p.automation.phase==='references'?'Preparando referências':p.automation.status==='paused'||p.automation.status==='failed'?'Aguardando retomada':'Aguardando geração'
  :sceneLabel(s)
const pending=(s:PreviewScene)=>['queued','running','uncertain'].includes(s.generation?.status??'')
const sceneDraft=toSceneDraft
export function PreviewTimeline({p,store,selected,onPick,onCreate,editBusy,onRetime,videoProduction,focusRequest,unsaved,playButton=true,creating=false,asking,onFillGap,gapLanes={},activeGapKey=null,onMoveGap}:{asking?:ReadonlyMap<string,SceneAsking>;p:PreviewProject;store:PlaybackStore;selected:string|null;onPick:(s:PreviewScene)=>void;onCreate:(lane:PreviewLane,t:number)=>void;editBusy:boolean;onRetime:ClipEditCommit;videoProduction?:PreviewVideoProduction|null;focusRequest?:{time:number};unsaved?:SceneEdits;playButton?:boolean;creating?:boolean;onFillGap?:(gap:PreviewGap,lane:PreviewLane)=>void;gapLanes?:GapLaneMap;activeGapKey?:string|null;onMoveGap?:(gap:PreviewGap,lane:PreviewLane)=>void}){
  const {scrollerRef,zoom,limits,width:w,changeZoom,fit}=usePreviewTimelineNavigation(p.duration)
  const clipEdit=usePreviewClipEditing(scrollerRef,p,editBusy,()=>store.pause(),onRetime)
  const gaps=useMemo(()=>previewMontageGaps(p),[p])
  const gapDrag=usePreviewGapDragging(scrollerRef,gaps,editBusy||!onMoveGap,()=>store.pause(),(gap,lane,changed)=>{if(changed)onMoveGap?.(gap,lane)})
  const pendingGapFocus=useRef<string|null>(null)
  useEffect(()=>{const key=pendingGapFocus.current;if(!key)return;pendingGapFocus.current=null;scrollerRef.current?.querySelector<HTMLButtonElement>(`[data-preview-gap-key="${key}"]`)?.focus()},[gapLanes,scrollerRef])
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
  const freeTrack=PREVIEW_LANES.find(t=>t.id!=='audience-lipsync'&&t.id!=='stage-far'&&!p.scenes.some(s=>s.track===t.track&&s.start<=time+.05&&s.end>time))
  const cursor=(e:React.MouseEvent<HTMLElement>)=>Math.min(p.duration-.05,Math.max(0,(e.clientX-e.currentTarget.getBoundingClientRect().left)/w*p.duration))
  /** Clique em cima de uma cena ou legenda: a linha fica sob o mouse. Pelo teclado não há ponto clicado, então vai ao início. */
  const pointed=(e:React.MouseEvent<HTMLElement>,start:number)=>{const lane=e.detail?e.currentTarget.parentElement:null;return lane?Math.min(p.duration-.05,Math.max(0,(e.clientX-lane.getBoundingClientRect().left)/w*p.duration)):start}
  return <section className="ap-panel ap-timeline">
    <div className="ap-panel-head"><div className="ap-stage-toolbar">{playButton&&<Button secondary onClick={()=>store.toggle()}>{playing?<Pause size={16}/>:<Play size={16}/>} {playing?'Pausar':'Reproduzir'}</Button>}{(playButton||clipEdit||gapDrag)&&<span className="ap-time">{clipEdit?`${clock(clipEdit.timing.start)} – ${clock(clipEdit.timing.end)} · ${(clipEdit.timing.end-clipEdit.timing.start).toFixed(2)} s`:gapDrag?`Faixa: ${previewLaneById(gapDrag.laneId).name}`:`${clock(time)} / ${clock(p.duration)}`}</span>}<Button secondary disabled={editBusy||!freeTrack} title={freeTrack?'Criar uma cena na agulha':'Todas as faixas já têm cena na agulha'} onClick={()=>freeTrack&&onCreate(freeTrack,time)}><Plus size={15}/> Nova cena</Button></div><div className="ap-zoom"><Button secondary aria-label="Diminuir zoom" title="Diminuir zoom" disabled={zoom<=limits.min} onClick={()=>changeZoom(z=>z/1.25)}><Minus size={15}/></Button><label>Zoom <input aria-label="Zoom da timeline" type="range" min={limits.min} max={limits.max} step="any" value={zoom} onChange={e=>changeZoom(Number(e.target.value))}/></label><Button secondary aria-label="Aumentar zoom" title="Aumentar zoom" disabled={zoom>=limits.max} onClick={()=>changeZoom(z=>z*1.25)}><Plus size={15}/></Button><Button secondary title="Mostrar a música inteira" onClick={fit}><Maximize2 size={15}/> Ajustar</Button></div></div>
    <div className="ap-timeline-scroll" ref={scrollerRef}><div className="ap-timeline-grid" style={{gridTemplateColumns:`${PREVIEW_TIMELINE_HEADER}px ${w}px`}}>
      <div className="ap-track-label ap-ruler-label">Tempo</div><div className="ap-ruler" onClick={e=>store.seek(cursor(e))} title="Clique para navegar">{Array.from({length:Math.floor(p.duration/step)+1},(_,i)=><span key={i} style={{left:i*step/p.duration*100+'%'}}>{clock(i*step).slice(0,5)}</span>)}{gaps.map(g=><i aria-hidden="true" key={`${g.start}-${g.end}`} className="ap-gap-marker" title={`Lacuna ${formatApprovalTime(g.start)} – ${formatApprovalTime(g.end)}`} style={{left:g.start/p.duration*100+'%',width:Math.max(3,(g.end-g.start)/p.duration*w)}}/>)}</div>
      {PREVIEW_LANES.map(t=>{
        const isGapTarget=gapDrag?.laneId===t.id
        const laneGaps=onFillGap?gaps.filter(g=>{const key=previewGapKey(g);return (gapDrag?.gapKey===key?gapDrag.laneId:resolveGapLane(g,gapLanes).id)===t.id}):[]
        return <div key={t.id} className={'ap-track-row ap-track-row-'+(t.stageLights?'stage-far':t.track)+(isGapTarget?' ap-track-row-gap-target':'')}><div className="ap-track-label"><span>{t.name}<small>{t.hint}</small></span></div><div className={'ap-track ap-track-'+t.track} data-preview-lane-id={t.id} onClick={e=>store.seek(cursor(e))} onDoubleClick={e=>{if((e.target as Element).closest('[data-preview-clip-id], [data-preview-gap-key]'))return;onCreate(t,cursor(e))}} title={'Dê dois cliques num espaço vazio para criar uma cena em '+t.name}>
        {laneGaps.map(g=>{
          const gKey=previewGapKey(g),dragging=gapDrag?.gapKey===gKey,active=activeGapKey===gKey,movable=!editBusy&&!!onMoveGap
          const gapWidth=Math.max(6,(g.end-g.start)/p.duration*w)
          const when=`${clock(g.start).slice(0,5)} a ${clock(g.end).slice(0,5)}`
          return <button type="button" key={`vazio-${gKey}`} data-preview-gap-key={gKey} data-preview-gap-lane={t.id} aria-pressed={active||undefined} className={'ap-track-gap'+(movable?' ap-track-gap-movable':'')+(active?' ap-track-gap-active':'')+(dragging?' ap-track-gap-dragging':'')} disabled={editBusy} style={{left:g.start/p.duration*100+'%',width:gapWidth}} aria-label={`Trecho vazio de ${when} na faixa ${t.name}. Clique para remover ou preencher${movable?', ou arraste para cima e para baixo para trocar de faixa':''}`} title={`Trecho vazio em ${t.name}: clique para remover ou preencher${movable?', ou arraste para cima e para baixo para trocar de faixa':''}`} onKeyDown={e=>{if(!movable||(e.key!=='ArrowUp'&&e.key!=='ArrowDown'))return;const next=adjacentPreviewLane(t.id,e.key==='ArrowUp'?-1:1);if(!next)return;e.preventDefault();e.stopPropagation();pendingGapFocus.current=gKey;onMoveGap(g,next)}} onClick={e=>{e.stopPropagation();onFillGap?.(g,t)}}>{movable&&gapWidth>=78&&<GripVertical size={12} className="ap-track-gap-grip" aria-hidden="true"/>}<Plus size={14} aria-hidden="true"/>{gapWidth>=46&&<span>{dragging?t.name:'Vazio'}</span>}</button>
        })}
        {p.scenes.filter(s=>sceneLane(s).id===t.id).map(s=>{
          const image=displayImage(s),editing=clipEdit?.id===s.id,timing=editing?clipEdit.timing:s,editable=canEditPreviewClip(s,editBusy)
          const generated=videoProduction?.revision===p.revision?videoProduction.scenes.find(x=>x.sceneId===s.id):undefined
          const status=unsaved?.[s.id]?'Edição não salva':generated?previewVideoLabel(generated):timelineLabel(p,s)
          // Cena em ordem não leva etiqueta: só o que pede atenção aparece escrito.
          const ask=asking?.get(s.id),badge=sceneBadge(s,false,creating,ask)
          const note=unsaved?.[s.id]?'Não salva':ask&&badge?badge.text:generated?generated.status==='ready'||generated.status==='skipped'?null:previewVideoLabel(generated):badge?.text??null
          const roomy=(timing.end-timing.start)/p.duration*w>=45
          return <button type="button" key={s.id} aria-pressed={s.id===selected} data-preview-clip-id={s.id} className={'ap-clip '+(s.id===selected||editing?' ap-clip-selected':'')+(editable?' ap-clip-editable':'')+(roomy?' ap-clip-roomy':'')+(editing?' ap-clip-dragging ap-clip-gesture-'+clipEdit.kind:'')} style={{left:timing.start/p.duration*100+'%',width:(timing.end-timing.start)/p.duration*100+'%',backgroundImage:image?`linear-gradient(0deg,#0009,#0000 60%),url("${thumbUrl(image.url)}")`:undefined}} title={`${s.title} · ${status} · ${clock(timing.start)}–${clock(timing.end)}${editable?' · Arraste para mover; bordas para ajustar a duração':''}`} onClick={e=>{e.stopPropagation();store.seek(pointed(e,s.start));onPick(s)}}>
            {editable&&<span className="ap-clip-trim ap-clip-trim-start" data-clip-edge="start" aria-hidden="true" title="Ajustar início"/>}
            <span className="ap-clip-title">{s.title}</span>{(editing||note)&&<small className={!generated&&badge?.tone==='idle'?'ap-tone-idle':(!generated&&badge?.tone==='bad')||generated?.status==='failed'?'ap-tone-bad':undefined}>{((generated?['queued','running'].includes(generated.status):pending(s)&&s.generation?.status!=='uncertain')||ask==='running')&&<Loader2 size={11} className="ap-spin"/>}{editing?`${(timing.end-timing.start).toFixed(2)} s`:note}</small>}
            {editable&&<span className="ap-clip-trim ap-clip-trim-end" data-clip-edge="end" aria-hidden="true" title="Ajustar fim"/>}
          </button>
        })}
      </div></div>})}
      <div className="ap-track-row"><div className="ap-track-label ap-captions-label">Legenda</div><div className="ap-captions-track" onClick={e=>store.seek(cursor(e))} title="Legenda sincronizada da música — clique para ir ao tempo">
        {captions.length===0&&<span className="ap-captions-empty">Sem legenda sincronizada ainda — analise a música para exibir a letra na timeline</span>}
        {captions.map((c,i)=>{const active=c.start<=time&&time<=c.end;return <button type="button" key={`${c.start}-${i}`} className={'ap-caption-cue '+(active?'ap-caption-cue-active':'')} style={{left:c.start/p.duration*100+'%',width:Math.max((c.end-c.start)/p.duration*100,.4)+'%'}} title={`${clock(c.start).slice(0,5)} – ${clock(c.end).slice(0,5)} · ${c.text}`} onClick={e=>{e.stopPropagation();store.seek(pointed(e,c.start))}}>{c.text}</button>})}
      </div></div>
      <div className="ap-track-label">Música</div><div className="ap-master" onClick={e=>store.seek(cursor(e))}>{wavePath&&<svg className="ap-waveform" viewBox="0 0 1000 34" preserveAspectRatio="none" aria-hidden="true"><path d={wavePath} stroke="currentColor" strokeWidth=".5" fill="none"/></svg>}<span>{p.name}</span></div>
      <div className="ap-playhead" style={{left:PREVIEW_TIMELINE_HEADER+time/p.duration*w}}/>
    </div></div>
    <p className="ap-caption">Arraste a cena para mover, as bordas para ajustar a duração e o espaço vazio para escolher a faixa. Dois cliques criam uma cena. Ctrl + roda: zoom. Shift + roda: lados.</p>
  </section>
}

function PreviewCaptionOverlay({captions,store,enabled}:{captions:PreviewCaption[];store:PlaybackStore;enabled:boolean}){
  const time=useSyncExternalStore(store.subscribe,store.getTime,store.getTime)
  if(!enabled||!captions.length)return null
  const cue=captionAtTime(captions,time)
  if(!cue)return null
  return <div className="ap-player-subtitle" aria-live="polite"><span>{cue.text}</span></div>
}

/** "Música · Música" vira "Música"; o nome completo continua gravado. */
const shortName=(name:string)=>{const parts=name.split(' · ');return parts.length===2&&parts[0].trim().toLowerCase()===parts[1].trim().toLowerCase()?parts[1]:name}
const minutes=(t:number)=>`${Math.floor(t/60)}:${String(Math.floor(t%60)).padStart(2,'0')}`

/** Dupla com a lista confirmada: nome de quem canta na cena. */
function sceneSinger(p:PreviewProject,draft:SceneDraft):string|undefined{
  if(draft.track!=='singer'||!draft.voice)return undefined
  const [first,second]=(p.layouts.find(l=>l.id===draft.layoutId)??p.layouts[0]).entities.filter(e=>e.kind==='singer').map(e=>e.name)
  return voiceLabel(draft.voice,{primary:first??'Cantor',secondary:second??'Segundo cantor'})
}
/** `goTo` muda de etapa a pedido do show, uma vez: depois de atendido, `onWent` apaga o pedido. */
function Workspace({initial,onBack,backLabel,show,goTo,onWent,liveImageModels,flowAccount,onRefreshFlowModels}:{initial:PreviewProject;onBack:()=>void;backLabel?:string;show?:ShowSongContext;goTo?:{step:PreviewStep}|null;onWent?:()=>void;liveImageModels:FlowProviderModelOption[];flowAccount:FlowVideoAccountState;onRefreshFlowModels:()=>Promise<unknown>|void}){
  const comfyQueue=useComfyQueue()
  const {ask,dialog}=useConfirm()
  const [p,setP]=useState(initial)
  const stored='atlas.preview.'+initial.id+'.'
  const [step,setStoredStep]=useSessionState<PreviewStep>(stored+'step',suggestedStep(initial))
  const [slot,setSlot]=useState<HTMLElement|null>(null)
  const [timelineOpen,setTimelineOpen]=useSessionState(stored+'timelineShown',true)
  const [listOpen,setListOpen]=useState(false),[stageOpen,setStageOpen]=useState(false)
  const [initialConfig]=useState<PreviewAutomaticConfig>(()=>{const entities=initial.layouts.find(l=>l.id===initial.layoutId)!.entities;return initial.automation?.config??{formation:entities.filter(e=>e.kind==='singer').length>1?'duo':'solo',secondaryChannelId:initial.secondaryChannelId??null,withBand:true,presentation:'show',audience:true,brief:'',engine:'flow'}})
  const pendingAiSave=useRef<Promise<unknown>>(Promise.resolve())
  const flushAiProvider=useCallback(async()=>{await pendingAiSave.current.catch(()=>undefined)},[])
  const concept=usePreviewConcept(p.id,!p.automation,initialConfig,flushAiProvider)
  // Rascunhos por cena: trocar de cena, de painel ou de aba não descarta o que foi digitado.
  const [edits,setEdits]=useSessionState<SceneEdits>(stored+'edits',{}),[newDraft,setNewDraft]=useSessionState<SceneDraft|null>(stored+'new',null)
  const [storedGapLanes,setStoredGapLanes]=useSessionState<GapLaneMap>(stored+'gapLanes',{})
  const [selected,setSelected]=useSessionState<string|null>(stored+'scene',null)
  const [selectedRefKey,setSelectedRefKey]=useSessionState<string|null>(stored+'ref',null)
  const [storedStage,setStoredStage]=useSessionState<{layoutId:string;draft:StageLayout}|null>(stored+'stage',null)
  const stageDraft=storedStage?.layoutId===p.layoutId?storedStage.draft:null,stageDirty=stageDraft!==null
  const keepStageDraft=useCallback((draft:StageLayout|null)=>setStoredStage(draft?{layoutId:p.layoutId,draft}:null),[p.layoutId,setStoredStage])
  const [sideMode,setSideMode]=useSessionState<'inspector'|'chat'>(stored+'side','inspector')
  const [showCaptions,setShowCaptions]=useState(true)
  const [focusRequest,setFocusRequest]=useState<{time:number}>()
  const [busy,setBusy]=useState(false),[error,setError]=useState('')
  const [videoProduction,setVideoProduction]=useState<PreviewVideoProduction|null>(null),[videoBusy,setVideoBusy]=useState(false)
  const videoAction=useRef(false)
  const active=useRef(false);const snapshot=useRef(p);snapshot.current=p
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
  // Com a abertura ainda vazia, começar na primeira imagem evita abrir numa tela preta.
  useEffect(()=>{store.setDuration(initial.duration);const first=previewMontageGaps(initial)[0];if(first?.start===0&&first.end<initial.duration)store.seek(first.end);return()=>store.pause()},[initial,store])
  function setStep(next:PreviewStep){store.pause();setStoredStep(next);slot?.closest('.ap-shell')?.scrollTo({top:0})}
  useEffect(()=>{if(goTo){setStoredStep(goTo.step);onWent?.()}},[goTo,onWent,setStoredStep])
  const data=useMemo(()=>projectTimeline(p,new Map((videoProduction?.revision===p.revision?videoProduction.scenes:[]).flatMap(s=>s.video?[[s.sceneId,s.video] as const]:[]))),[p,videoProduction])
  useEffect(()=>{let alive=true;let fetching=false;const refresh=()=>{if(videoAction.current||fetching)return;fetching=true;api().videoGet(initial.id).then(v=>{if(alive&&!videoAction.current)setVideoProduction(previous=>JSON.stringify(previous)===JSON.stringify(v)?previous:v)}).catch(()=>{/* Status retried on the next poll. */}).finally(()=>{fetching=false})};refresh();const interval=setInterval(refresh,2000);return()=>{alive=false;clearInterval(interval)}},[initial.id])
  // A música do show começa sem ninguém clicar aqui: a tela relê quando a situação dela muda.
  const showState=show&&`${show.song.state}:${show.song.started}`
  useEffect(()=>{
    if(!showState||active.current)return
    let alive=true
    const revision=snapshot.current.revision
    api().get(initial.id).then(next=>{if(alive&&!active.current&&snapshot.current.revision===revision)setP(next)}).catch(()=>{/* a próxima mudança relê */})
    return()=>{alive=false}
  },[showState,initial.id])
  async function runVideo(action:()=>Promise<PreviewVideoProduction>){if(videoAction.current)return;videoAction.current=true;setVideoBusy(true);setError('');try{setVideoProduction(await action())}catch(e){setError(errorText(e))}finally{videoAction.current=false;setVideoBusy(false)}}
  useEffect(()=>{let alive=true;const timer=setInterval(()=>{if(!active.current&&(snapshot.current.scenes.some(pending)||snapshot.current.automation&&snapshot.current.automation.status!=='review')){const current=snapshot.current;api().get(current.id).then(next=>{if(alive&&!active.current&&snapshot.current.revision===current.revision)setP(next)}).catch(e=>{if(alive)setError(errorText(e))})}},2000);return()=>{alive=false;clearInterval(timer)}},[])
  async function run(action:()=>Promise<PreviewProject|null>){if(active.current)return;active.current=true;setBusy(true);setError('');try{const next=await action();if(next)setP(next);return next??undefined}catch(e){setError(errorText(e));try{setP(await api().get(p.id))}catch{/* preserve snapshot */}}finally{setBusy(false);active.current=false}}
  const montageCheck=useMemo(()=>inspectPreviewMontage(p),[p])
  const gaps=useMemo(()=>previewMontageGaps(p),[p])
  const gapLanes=useMemo(()=>reconcileGapLanes(gaps,storedGapLanes),[gaps,storedGapLanes])
  useEffect(()=>{if(gapLanes!==storedGapLanes)setStoredGapLanes(gapLanes)},[gapLanes,storedGapLanes,setStoredGapLanes])
  const gapRepairs=useMemo(()=>planShortGapRepairs(p),[p])
  const hiddenTrims=useMemo(()=>planHiddenTrims(p,new Set((videoProduction?.scenes??[]).filter(s=>s.video).map(s=>s.sceneId))),[p,videoProduction])
  const productionLocked=!!p.automation&&p.automation.status!=='review'
  const videoRunning=videoProduction?.status==='running'||!!videoProduction?.batch
  const comfyRunning=isPreviewComfyRunning(videoProduction,p.revision)
  const editBusy=busy||productionLocked||videoBusy||videoRunning
  const aiLocked=automationBlocksAiEdits(p.automation)
  const generateBusy=busy||aiLocked||videoBusy||videoRunning
  const scene=p.scenes.find(s=>s.id===selected)
  const selectedVideoScene=scene&&videoProduction?.revision===p.revision?videoProduction.scenes.find(x=>x.sceneId===scene.id):undefined
  const canRequeueSelected=canRequeueComfyScene(videoProduction,p.revision,scene?.id)
  const askRequeueLipSync=(target:PreviewScene)=>{
    if(!canRequeueComfyScene(videoProduction,p.revision,target.id))return
    ask({
      title:'Gerar o LipSync desta cena de novo?',
      details:[{label:'Cena',value:target.title},{label:'Fila',value:'Vai para o final da fila atual do ComfyUI'}],
      message:'Só envia enquanto o ComfyUI estiver rodando, usando a GPU que já está ligada. O vídeo anterior continua guardado.',
      confirmLabel:'Enviar pro fim da fila',
      onConfirm:()=>void runVideo(()=>api().videoControl(p.id,videoProduction?.revision??p.revision,'requeue',true,target.id)),
    })
  }
  const draft=scene?draftWithEdits(scene,edits[scene.id]):newDraft
  const unsavedScenes=p.scenes.filter(s=>edits[s.id]).length
  const patch=(edit:PreviewEdit)=>run(()=>api().patch(p.id,p.revision,edit))
  const selectAiProvider=useCallback((provider:PreviewAiProvider)=>{
    const task=pendingAiSave.current.catch(()=>undefined).then(()=>
      api().patch(snapshot.current.id,snapshot.current.revision,{kind:'aiProvider',provider})
        .then(updated=>{setP(cur=>cur.id===updated.id?{...cur,aiProvider:updated.aiProvider}:cur)})
        .catch(e=>{setError(errorText(e))}),
    )
    pendingAiSave.current=task
  },[])
  const chat=usePreviewAiChat({project:p,store,selectedSceneId:scene?.id??null,selectedReferenceKey:step==='visual'?selectedRefKey:null,surface:step==='visual'?'visual':'scenes',disabled:busy,onSelectProvider:selectAiProvider,
    onProjectUpdate:(next,focusSceneId,seekSec)=>{setP(next);if(focusSceneId&&next.scenes.some(s=>s.id===focusSceneId))setSelected(focusSceneId);if(typeof seekSec==='number')store.seek(seekSec)},
    onExternalSync:flags=>{if(flags.videoProductionUpdated)void api().videoGet(p.id).then(v=>setVideoProduction(v)).catch(()=>{});if(flags.comfyConfigUpdated)void comfyQueue.refresh().catch(()=>{})}})
  // Com vários pedidos na mesma cena, aparece o mais adiantado; a falha só quando nada mais está a caminho.
  const asking=useMemo(()=>{const order=['failed','waiting','running'];const map=new Map<string,SceneAsking>();for(const j of chat.jobs)if(j.sceneId&&order.indexOf(j.status)>order.indexOf(map.get(j.sceneId)??''))map.set(j.sceneId,j.status);return map},[chat.jobs])
  function pick(s:PreviewScene){setSelected(s.id)}
  function changeDraft(next:SceneDraft){
    if(scene){setEdits(all=>setSceneEdits(all,scene,next));return}
    setNewDraft(next)
    if(draftGap){
      const nextLane=sceneLane(next)
      if(nextLane.id!==resolveGapLane(draftGap,gapLanes).id){
        setStoredGapLanes(all=>setGapLane(reconcileGapLanes(gaps,all),draftGap,nextLane.id))
      }
    }
  }
  function fillGap(gap:PreviewGap,lane?:PreviewLane){
    if(editBusy)return
    const targetLane=lane??resolveGapLane(gap,gapLanes)
    const {start,end}=gapFill(gap)
    openNewScene(targetLane,start,end);focusTime(start)
  }
  function moveGap(gap:PreviewGap,lane:PreviewLane){
    if(editBusy)return
    setStoredGapLanes(all=>setGapLane(reconcileGapLanes(gaps,all),gap,lane.id))
    const {start,end}=gapFill(gap)
    openNewScene(lane,start,end)
    store.pause();store.seek(start)
  }
  function closeScene(){setSelected(null);setNewDraft(null)}
  function focusTime(time:number){store.pause();store.seek(time);setFocusRequest({time})}
  function askRepairGaps(){
    if(editBusy||!gapRepairs.length)return
    ask({title:gapRepairs.length===1?'Ajustar 1 lacuna?':`Ajustar ${gapRepairs.length} lacunas?`,message:'As cenas vizinhas serão estendidas para cobrir espaços de até 250 ms. Os frames aprovados, a música e os demais cortes não mudam. Nada será gerado.',confirmLabel:'Ajustar',onConfirm:()=>void repairGaps()})
  }
  // Cena nova aberta em cima de um trecho vazio: ele também pode sair sem criar nada.
  const draftGap=!scene&&newDraft?gaps.find(g=>g.start<=newDraft.start+.001&&g.end>=newDraft.end-.001):undefined
  const gapClose=draftGap?planGapClose(p,draftGap):null
  function askCloseGap(gap:PreviewGap,plan:NonNullable<ReturnType<typeof planGapClose>>){
    if(editBusy)return
    const names=plan.map(r=>`"${r.draft.title}"`).join(' e ')
    const redo=plan.some(r=>videoProduction?.scenes.some(s=>s.sceneId===r.sceneId&&s.video))
    ask({title:'Remover o espaço vazio?',message:`${names} ${plan.length===1?'fica mais longa':'ficam mais longas'} para cobrir ${(gap.end-gap.start).toFixed(1)} s. As imagens e a música não mudam, e nada é gerado agora.${redo?' Já existe vídeo pronto nesse ponto: ele terá que ser refeito com a nova duração.':''}`,confirmLabel:'Remover espaço',onConfirm:()=>void patch({kind:'closeGap',start:gap.start,end:gap.end}).then(next=>{if(!next)return;setNewDraft(null);setEdits(all=>plan.reduce((left,r)=>dropSceneEdits(left,r.sceneId,['start','end','motion']),all))})})
  }
  async function repairGaps(){
    await patch({kind:'repairShortGaps'})
  }
  function askTrimHidden(){
    if(editBusy||!hiddenTrims.length)return
    ask({title:'Tirar o LipSync escondido?',message:'As cenas do cantor e da banda passam a ocupar só o trecho que aparece na tela. As imagens aprovadas, a música e o resultado visível não mudam. Nada será gerado, e a montagem pede uma nova aprovação.',confirmLabel:'Tirar o escondido',onConfirm:()=>void patch({kind:'trimHidden'}).then(next=>{if(next)setEdits(all=>hiddenTrims.reduce((left,t)=>dropSceneEdits(left,t.sceneId,['start','end','motion']),all))})})
  }
  function create(lane:PreviewLane,t:number){
    if(editBusy)return
    const {track}=lane
    const start=Math.floor(t*100)/100
    if(p.scenes.some(s=>s.track===track&&s.start<=start&&s.end>start))return
    const end=Math.min(p.duration,start+5,...p.scenes.filter(s=>s.track===track&&s.start>start).map(s=>s.start))
    if(end-start<.05)return
    openNewScene(lane,start,end)
  }
  function openNewScene(lane:PreviewLane,start:number,end:number){
    const {track,singing,stageLights}=lane
    const layout=p.layouts.find(l=>l.id===p.layoutId)!
    const defaultRefs=defaultReferencesForLane(p,lane)
    setSelected(null);setNewDraft({title:start===0?'Abertura · '+lane.name:lane.name,track,...(singing===undefined?{}:{singing}),...(stageLights?{stageLights}:{}),start,end,imagePrompt:newDraft?.imagePrompt??'',videoPrompt:newDraft?.videoPrompt??'',engine:resolvePreviewVideoEngine({track,singing,stageLights}),layoutId:layout.id,cameraId:layout.cameras[track==='audience'?Math.min(3,layout.cameras.length-1):0].id,referenceIds:defaultRefs,motion:[],locked:false});setSideMode('inspector')
  }
  async function saveSceneRefsBeforeAsk(){
    if(!scene||!edits[scene.id]?.referenceIds)return true
    if(editBusy||active.current)return false
    active.current=true
    try{
      const nextDraft={...toSceneDraft(scene),referenceIds:edits[scene.id]!.referenceIds!}
      const updated=await api().patch(snapshot.current.id,snapshot.current.revision,{kind:'updateScene',sceneId:scene.id,scene:nextDraft})
      setP(updated)
      setEdits(all=>dropSceneEdits(all,scene.id,['referenceIds']))
      return true
    }catch(e){
      setError(errorText(e))
      return false
    }finally{
      active.current=false
    }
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
  /** Imagens não têm custo: a geração começa no clique. `prepare` salva o texto editado antes e devolve o projeto já atualizado. */
  async function generate(ids:string[],prepare?:()=>Promise<PreviewProject|undefined>){
    if(!ids.length||active.current)return
    const base=prepare?await prepare():p
    if(base)sendFrames(ids,base)
  }
  function sendFrames(ids:string[],old:PreviewProject){
    // Show the operation directly in the timeline while the isolated batch is being reserved.
    setP({...old,scenes:old.scenes.map(s=>ids.includes(s.id)?{...s,generation:{id:'request',flowSceneId:'request',inputRevision:s.inputRevision,status:'queued'}}:s)})
    void run(()=>api().generate(old.id,old.revision,ids,true,true))
  }
  const startAuto=(c:PreviewAutomaticConfig)=>{
    const autoModel=c.imageModel!==undefined?c.imageModel:p.imageModel
    closeScene();setEdits({});setStep('visual')
    if(show){
      const id=snapshot.current.id
      void run(async()=>{await flushAiProvider();const started=await getAtlasApi().atlasPreviewShows.start(show.view.show.id,snapshot.current.revision,{...c,imageModel:autoModel??null},true,true);void show.act(async()=>started);return api().get(id)})
      return
    }
    void run(async()=>{await flushAiProvider();return api().startAutomatic(snapshot.current.id,snapshot.current.revision,{...c,imageModel:autoModel??null},true,true)})
  }
  const resumeAuto=()=>void run(async()=>{await flushAiProvider();return api().resumeAutomatic(snapshot.current.id,snapshot.current.revision,true,true)})
  /** Confere no Flow e, sem mais nada em dúvida, segue com a criação que parou por isso. */
  async function reconcileFlow(confirmResetUnverified:boolean){
    const next=await run(()=>api().reconcileFlow(p.id,p.revision,confirmResetUnverified))
    if(!next)return
    if(resumesAfterReconcile(next))await run(()=>api().resumeAutomatic(next.id,next.revision,true,true))
    else if(uncertainImages(next).length)setError('O Flow ainda não confirmou. Veja no Google Flow se a imagem foi criada. Se não foi, use "Já conferi, liberar".')
  }
  const askRelease=()=>ask({title:'Liberar para reenviar?',message:'Libere somente se você já conferiu no Google Flow que estas imagens não foram geradas. Se já existirem lá, reenviar cria duplicatas.'+(productionLocked&&p.automation?.status!=='paused'?'\n\nA criação das imagens continua em seguida.':''),confirmLabel:'Já conferi, liberar',tone:'warning',onConfirm:()=>void reconcileFlow(true)})
  /** Um clique confirma as imagens exibidas e a montagem; cada aprovação continua gravada em separado. */
  const approveScenes=()=>{
    const images=montageCheck.unapproved.length
    if(!images&&!unsavedScenes)return void patch({kind:'approve'})
    ask({title:unsavedScenes?'Aprovar sem os textos não usados?':'Aprovar as cenas?',
      message:[images?`${images===1?'1 imagem exibida será aprovada':`${images} imagens exibidas serão aprovadas`}, e a montagem fica liberada para virar vídeo.`:'',unsavedScenes?`${unsavedScenes===1?'1 cena tem mudanças que você ainda não usou':`${unsavedScenes} cenas têm mudanças que você ainda não usou`}. A aprovação vale só para o que está salvo.`:'','Nenhum vídeo é gerado agora.'].filter(Boolean).join('\n\n'),
      confirmLabel:unsavedScenes?'Aprovar assim mesmo':'Aprovar as cenas',cancelLabel:'Voltar e revisar',tone:unsavedScenes?'warning':'default',
      onConfirm:async()=>{const base=images?await patch({kind:'approveDisplayed'}):p;if(base&&montageReady(base))await run(()=>api().patch(base.id,base.revision,{kind:'approve'}))}})
  }
  const askFinish=()=>ask({title:'Encerrar a produção automática?',message:'As imagens prontas ficam no projeto para você editar manualmente.',confirmLabel:'Encerrar e editar',onConfirm:()=>void run(()=>api().finishAutomatic(p.id,p.revision))})
  const askResetIdea=()=>{
    if(!p.automation||busy)return
    const readyRefs=p.automation.references.filter(r=>r.status==='ready').length
    const scenesCount=p.scenes.length
    const cleared=[
      readyRefs?`${readyRefs} ${readyRefs===1?'imagem do Visual':'imagens do Visual'}`:'',
      scenesCount?`${scenesCount} ${scenesCount===1?'cena':'cenas'}`:'',
    ].filter(Boolean).join(' e ')
    ask({
      title:show?'Refazer a ideia do show?':'Refazer a ideia do clipe?',
      message:[
        cleared?`As ${cleared} desta tentativa serão limpas para você voltar à etapa Ideia, ajustar o que quiser ou pedir outra ideia do zero.`:'A tentativa atual será limpa para você voltar à etapa Ideia e criar outra direção.',
        p.approvedRevision!==null?'A aprovação da montagem também será limpa.':'',
        'A música, a análise, o palco e quem canta continuam salvos.',
      ].filter(Boolean).join('\n\n'),
      confirmLabel:'Refazer a ideia',
      tone:'warning',
      onConfirm:()=>void run(async()=>{
        const next=await api().resetIdea(snapshot.current.id,snapshot.current.revision)
        closeScene()
        setEdits({})
        setStoredGapLanes({})
        setSelectedRefKey(null)
        if(show)void show.act(async()=>getAtlasApi().atlasPreviewShows.get(show.view.show.id))
        return next
      }),
    })
  }
  const pauseAuto=()=>void run(()=>api().pauseAutomatic(p.id,p.revision))
  const setSecondSinger=(channelId:string|null)=>void patch({kind:'secondSinger',channelId})
  const askRegenerateReference=(key:string)=>{const job=p.automation?.references.find(r=>r.key===key);if(!job)return;ask({title:'Regenerar referência no Flow?',details:[{label:'Referência',value:job.title},modelDetail(p.imageModel)],message:'As referências que dependem desta também serão refeitas.',confirmLabel:'Regenerar',onConfirm:()=>void run(()=>api().regenerateReference(p.id,p.revision,{key,includeDependents:true,confirmedPaidRun:true,uploadConsent:true}))})}
  const askApproveFrames=()=>ask({title:'Aprovar as imagens exibidas?',message:'Todas as imagens que estão na montagem agora serão aprovadas. Nenhum vídeo será gerado.',confirmLabel:'Aprovar imagens',onConfirm:()=>void patch({kind:'approveDisplayed'})})
  const fix=nextSceneFix(p,montageCheck,gapRepairs)
  const missingCount=montageCheck.gaps.length+montageCheck.missing.length
  const resolveNext=()=>{
    if(!fix)return
    if(fix.kind==='images')generate(fix.sceneIds)
    else if(fix.kind==='close-gaps')askRepairGaps()
    else if(fix.kind==='fill-gap')fillGap(fix.gap)
    else{pick(fix.scene);setSideMode('inspector');focusTime(fix.scene.start)}
  }
  const uncertain=uncertainImages(p),uncertainScene=uncertain.find(i=>i.scene)?.scene
  const failedScenes=p.scenes.filter(s=>['failed','cancelled'].includes(s.generation?.status??'')&&!displayImage(s))
  const approved=p.approvedRevision===p.revision
  const autoRunning=automationRunning(p.automation)&&!p.automation?.interrupted
  const readyScenes=p.scenes.filter(s=>displayImage(s)?.inputRevision===s.inputRevision).length
  const working=montageCheck.processing.length
  const checkingScenes=p.automation?.imageReview?.checking?.kind==='scenes'?p.automation.imageReview.checking:null
  const redoingScenes=p.scenes.filter(s=>['redo','sent'].includes(p.automation?.imageReview?.scenes[s.id]?.state??'')).length
  const failedNotice=failedScenes.length===1?`1 cena falhou ("${failedScenes[0]!.title}") e ficou marcada para você ver depois.`:`${failedScenes.length} cenas falharam e ficaram marcadas para você ver depois.`
  // Uma linha diz como está a montagem; o botão do cabeçalho faz o próximo passo dela.
  const status:{tone:'work'|'wait'|'ok';title:string;text:string}|null=!p.scenes.length&&!productionLocked?null
    :productionLocked?autoRunning?{tone:'work',title:checkingScenes?`A IA está conferindo as cenas: ${checkingScenes.done} de ${checkingScenes.total}`:redoingScenes?`Refazendo ${redoingScenes===1?'1 cena':`${redoingScenes} cenas`} com defeito`:p.automation?.phase==='frames'?`Criando as cenas: ${readyScenes} de ${p.scenes.length}`:'As cenas ainda não começaram',text:uncertain.length?`${uncertainTitle(uncertain.length)}: ${uncertainNames(uncertain)}. As outras continuam.`:failedScenes.length&&p.automation?.phase==='frames'?`${failedNotice} As outras continuam.`:p.automation?.phase==='frames'?'Elas aparecem aqui sozinhas. Pode sair desta tela.':'Primeiro o Atlas termina o visual do clipe.'}:uncertain.length?{tone:'wait',title:uncertainTitle(uncertain.length),text:`${uncertainNames(uncertain)}. ${automaticFrameQueue(p).length?'As outras cenas podem continuar enquanto isso.':p.automation?.status==='paused'?'Confira antes de continuar.':'A criação continua sozinha depois que você resolver.'}`}:{tone:'wait',title:'A criação das cenas está parada',text:p.automation?.error??'O que ficou pronto está guardado.'}
    :uncertain.length?{tone:'wait',title:uncertainTitle(uncertain.length),text:`${uncertainNames(uncertain)}. Confira no Flow para recuperar o que ficou pronto.`}
    :working?{tone:'work',title:working===1?'Criando 1 imagem':`Criando ${working} imagens`,text:'Pode continuar vendo o clipe.'}
    :videoRunning?{tone:'work',title:'Os vídeos estão sendo gerados',text:comfyRunning?'Clique em uma cena de LipSync pronta para assistir ou mandar de novo pro final da fila.':'As cenas ficam travadas até terminar.'}
    :missingCount?{tone:'wait',title:failedScenes.length&&failedScenes.length===missingCount?(failedScenes.length===1?'1 cena falhou no Flow':`${failedScenes.length} cenas falharam no Flow`):missingCount===1?'Falta 1 item':`Faltam ${missingCount} itens`,text:[failedScenes.length?`${failedScenes.length===1?`"${failedScenes[0]!.title}" falhou.`:`${failedScenes.length} cenas falharam.`}`:'',fix?.text??''].filter(Boolean).join(' ')}
    :approved?{tone:'ok',title:'Cenas aprovadas',text:'Se mudar alguma, será preciso aprovar de novo.'}
    :{tone:'ok',title:'Tudo tem imagem',text:'Assista ao clipe e aprove quando gostar.'}
  const modelField=<Field label="Modelo de imagem (Flow)"><select value={p.imageModel??''} disabled={busy} onChange={e=>void patch({kind:'imageModel',imageModel:e.target.value||null})}><option value="">Padrão do Flow</option>{imageModelOptions.map(m=><option key={m.id} value={m.id}>{m.label}</option>)}</select></Field>
  const aiPicker=<AiProviderSelect providers={chat.providers} value={chat.effectiveProvider} loading={chat.loading} onChange={chat.setProvider}/>
  const hasAnyImage=p.scenes.some(s=>displayImage(s))
  const readOnlyReason=aiLocked?'O Atlas ainda está preparando o visual do clipe. A IA responde, mas só muda cenas quando elas começarem a aparecer.':videoRunning?'Os vídeos estão sendo gerados. A IA responde, mas só altera cenas depois que terminarem ou forem encerrados.':undefined
  const openChat=()=>setSideMode('chat')
  const openStage=()=>setStageOpen(true)
  const focusChatScene=(sceneId:string|undefined,startSec:number|undefined)=>{
    if(sceneId){const target=p.scenes.find(s=>s.id===sceneId);if(target){if(step!=='scenes')setStep('scenes');pick(target);store.seek(target.start);return}}
    if(typeof startSec==='number'){if(step!=='scenes')setStep('scenes');store.seek(startSec)}
  }
  return <div className="ap-workspace">{dialog}
    <StepHeader backLabel={backLabel} title={shortName(p.name)} subtitle={`${p.scenes.length?`${p.scenes.length} ${p.scenes.length===1?'cena':'cenas'} · `:''}${minutes(p.duration)}`} step={step} done={finishedSteps(p,videoProduction)} backDisabled={busy} onBack={onBack} onStep={setStep} actionRef={setSlot}/>
    {error&&<div role="alert" className="ap-error ap-error-sticky">{error} <button type="button" onClick={()=>setError('')}>Fechar</button></div>}
    {step==='idea'&&<IdeaStep p={p} busy={busy} concept={concept} slot={slot} modelField={modelField} aiPicker={aiPicker} stageDirty={stageDirty} videoRunning={videoRunning} onOpenStage={openStage} onSecondSinger={setSecondSinger} onStart={startAuto} onPause={pauseAuto} onResetIdea={askResetIdea} onStep={setStep} {...(show?{show}:{})}/>}
    {step==='visual'&&<VisualStep p={p} busy={busy} slot={slot} modelField={modelField} aiPicker={aiPicker} chat={chat} store={store} selectedRefKey={selectedRefKey} onSelectRefKey={setSelectedRefKey} videoRunning={videoRunning} onFocusScene={focusChatScene} onGenerateScenes={generate} onRegenerateReferenceFromChat={show&&!show.isLead?undefined:askRegenerateReference} onOpenStage={openStage} onPause={pauseAuto} onResume={resumeAuto} onFinish={askFinish} onReconcile={release=>release?askRelease():void reconcileFlow(false)} onRegenerateReference={input=>run(()=>api().regenerateReference(p.id,p.revision,input))} onSelectReferenceVersion={(key,refId)=>run(()=>api().selectReferenceVersion(p.id,p.revision,key,refId))} onImportReference={key=>run(()=>api().importAutomaticReference(p.id,p.revision,key))} onStep={setStep} {...(show?{show,onVisualApplied:setP}:{})}/>}
    {step==='videos'&&<VideoProductionPanel p={p} flowAccount={flowAccount} onRefreshFlowModels={onRefreshFlowModels} onFlowModel={async videoModel=>Boolean(await patch({kind:'videoModel',videoModel}))} state={videoProduction} selected={selected} busy={busy||videoBusy||productionLocked} slot={slot} onPrepare={()=>void runVideo(()=>api().videoPrepare(p.id,p.revision))} onControl={(action,sceneId)=>void runVideo(()=>api().videoControl(p.id,videoProduction?.revision??p.revision,action,action==='start'||action==='retry'||action==='requeue'||action==='release',sceneId))} onPick={setSelected} onShowScene={id=>{const target=p.scenes.find(s=>s.id===id);if(!target)return;setStep('scenes');pick(target);setSideMode('inspector');focusTime(target.start)}} onGoScenes={()=>setStep('scenes')} {...(show?{show}:{})}/>}
    {step==='scenes'&&<>
      <StepAction slot={slot}>
        {productionLocked?autoRunning?<><Button secondary disabled={busy} title="Impede novos envios; o que já foi enviado pode terminar" onClick={pauseAuto}><Pause size={15}/> Pausar</Button><Button disabled><Loader2 size={15} className="ap-spin"/> {checkingScenes?'Conferindo as cenas…':redoingScenes?'Refazendo cenas…':p.automation?.phase==='frames'?'Criando as cenas…':'Preparando visual…'}</Button></>:uncertain.length?<Button disabled={busy} onClick={()=>void reconcileFlow(false)}><RefreshCw size={15}/> Conferir no Flow</Button>:<Button disabled={busy} onClick={resumeAuto}><Play size={15}/> Continuar</Button>
          :!p.scenes.length?<Button onClick={()=>setStep('idea')}>Ir para a ideia</Button>
          :uncertain.length?<Button disabled={busy} onClick={()=>void reconcileFlow(false)}><RefreshCw size={15}/> Conferir no Flow</Button>
          :working?<Button disabled><Loader2 size={15} className="ap-spin"/> Criando imagens…</Button>
          :missingCount&&!videoRunning?<Button disabled={editBusy||!fix} onClick={resolveNext}>Resolver o que falta ({missingCount})</Button>
          :approved||videoRunning?<Button onClick={()=>setStep('videos')}>Ir para os vídeos</Button>
          :<Button disabled={editBusy} onClick={approveScenes}><Check size={15}/> Aprovar as cenas</Button>}
      </StepAction>
      {status&&<div className={'ap-status ap-status-'+status.tone} role="status"><p><strong>{status.title}</strong> {status.text}</p><div className="ap-stage-toolbar">
        {productionLocked&&aiPicker}
        {uncertainScene&&<button type="button" className="ap-link" onClick={()=>{pick(uncertainScene);setSideMode('inspector');focusTime(uncertainScene.start)}}>Ver a cena</button>}
        {failedScenes.length>0&&!uncertainScene&&<button type="button" className="ap-link" onClick={()=>{const target=failedScenes[0]!;pick(target);setSideMode('inspector');focusTime(target.start)}}>{failedScenes.length===1?'Ver a que falhou':`Ver falhas (${failedScenes.length})`}</button>}
        {autoRunning&&uncertain.length>0&&<Button secondary disabled={busy} onClick={()=>void reconcileFlow(false)}><RefreshCw size={15}/> Conferir no Flow</Button>}
        {productionLocked&&!autoRunning&&uncertain.length>0&&automaticFrameQueue(p).length>0&&<Button secondary disabled={busy} onClick={resumeAuto}>Continuar com as outras</Button>}
        {uncertain.length>0&&<Button secondary disabled={busy} onClick={askRelease}>Já conferi, liberar</Button>}
        {productionLocked&&!autoRunning&&!uncertain.length&&<Button secondary disabled={busy} onClick={askFinish}>Encerrar e editar à mão</Button>}
        {!productionLocked&&(missingCount>0||montageCheck.unapproved.length>0)&&<button type="button" className="ap-link" aria-expanded={listOpen} onClick={()=>setListOpen(v=>!v)}>{listOpen?'Esconder a lista':'Ver a lista'}</button>}
      </div></div>}
      {listOpen&&!productionLocked&&(missingCount>0||montageCheck.unapproved.length>0)&&<MontageReadinessPanel total={p.scenes.length} busy={editBusy} check={montageCheck} repairs={gapRepairs} onApproveFrames={askApproveFrames} onRepair={askRepairGaps} onFocusScene={s=>{pick(s);setSideMode('inspector');focusTime(s.start)}} onFocusGap={g=>{const neighbor=p.scenes.find(s=>Math.abs(s.end-g.start)<1e-8)??p.scenes.find(s=>Math.abs(s.start-g.end)<1e-8);if(neighbor){pick(neighbor);setSideMode('inspector')}focusTime((g.start+g.end)/2)}}/>}
      {!productionLocked&&<ImageReviewPanel key={p.id} project={p} aiPicker={aiPicker} beforeAiReview={flushAiProvider} onFocusScene={s=>{pick(s);setSideMode('inspector');focusTime(s.start)}}/>}
      {!p.scenes.length&&show&&!show.song.started&&<div className="ap-blank"><Clapperboard size={26}/><h2>Ainda não há cenas</h2><p>O show cria as cenas desta música quando chegar a vez dela.</p></div>}
      {!p.scenes.length&&!productionLocked&&!(show&&!show.song.started)&&<div className="ap-blank"><Clapperboard size={26}/><h2>Ainda não há cenas</h2><p>O jeito mais fácil é aprovar uma ideia: o Atlas cria todas as cenas. Se preferir montar à mão, comece pelos cortes da música.</p><div className="ap-stage-toolbar"><Button secondary disabled={editBusy} onClick={()=>void run(()=>api().seedCuts(p.id,p.revision,true))}>Analisar a música e criar cortes</Button><Button secondary disabled={editBusy} onClick={()=>void run(()=>api().seedCuts(p.id,p.revision,false))}>Usar os cortes já salvos</Button></div></div>}
      <div className={'ap-edit-grid'+(timelineOpen&&p.scenes.length?' ap-edit-compact':'')}><section className="ap-monitor" aria-label="Clipe"><div className="ap-player"><PreviewPlayer timeline={data.timeline} assets={data.assets} store={store}/><GapOverlay scenes={p.scenes} store={store}/><PreviewCaptionOverlay captions={p.captions??[]} store={store} enabled={showCaptions}/></div><PlayerBar store={store} duration={p.duration} captions={p.captions?.length?showCaptions:null} onCaptions={()=>setShowCaptions(v=>!v)}/></section>
      <div className="ap-side-stack">
        {sideMode==='chat'?<aside className="ap-side ap-chat-panel" aria-label="Conversa com a IA"><div className="ap-side-head"><h2>Conversa com a IA</h2><button type="button" className="ap-link" onClick={()=>setSideMode('inspector')}>{draft?'Voltar para a cena':'Fechar'}</button></div><PreviewAiChatPanel chat={chat} project={p} store={store} selectedScene={scene} disabled={busy} generateDisabled={generateBusy} referenceGenerateDisabled={busy||videoBusy||videoRunning||p.automation?.phase==='analyzing'||p.scenes.some(s=>['queued','running','uncertain'].includes(s.generation?.status??''))} unsavedScene={!!scene&&!!edits[scene.id]} readOnlyReason={readOnlyReason} onFocusScene={focusChatScene} onClearScene={closeScene} onGenerateScenes={generate} onRegenerateReference={show&&!show.isLead?undefined:askRegenerateReference}/></aside>
          :draft?<SceneInspector key={selected??'new'} project={p} singing={sceneSinger(p,draft)} draft={draft} scene={scene} busy={editBusy} generateBusy={generateBusy||(!!scene&&autoRunning&&!scene.images.length&&!!p.automation?.sceneReferences[scene.id])} chat={chat} chatDisabled={busy} blocked={videoRunning?'Os vídeos estão sendo gerados. Espere terminar ou clique em Encerrar geração, na etapa Vídeos. Os que já ficaram prontos continuam guardados.':undefined} onOpenChat={openChat} onBeforeChatSubmit={saveSceneRefsBeforeAsk} onChange={changeDraft} onSave={()=>void saveScene()} onDiscard={()=>scene?setEdits(all=>dropSceneEdits(all,scene.id)):setNewDraft(null)} onCancel={closeScene} onGenerate={()=>selected&&generate([selected],edits[selected]?saveScene:undefined)} onChoose={imageId=>selected&&void patch({kind:'selectImage',sceneId:selected,imageId})} onUnlock={()=>scene&&void patch({kind:'updateScene',sceneId:scene.id,scene:{...sceneDraft(scene),locked:false}})} onReconcile={()=>void reconcileFlow(false)} onRelease={askRelease} reconcileBusy={busy} gap={draftGap&&{possible:!!gapClose,onClose:()=>gapClose&&askCloseGap(draftGap,gapClose)}} videoScene={selectedVideoScene} comfyRunning={comfyRunning} canRequeueLipSync={canRequeueSelected} requeueBusy={videoBusy} onRequeueLipSync={scene?()=>askRequeueLipSync(scene):undefined}/>
          :<aside className="ap-side" aria-label="Clipe inteiro"><div className="ap-side-head"><div><h2>Clipe inteiro</h2><p>Clique numa cena para mudar só ela.</p></div></div><SceneRequest chat={chat} disabled={busy} label="O que mudar no clipe?" onOpenChat={openChat}/></aside>}
      </div></div>
      {timelineOpen&&p.scenes.length>0?<PreviewTimeline playButton={false} asking={asking} creating={productionLocked} gapLanes={gapLanes} activeGapKey={draftGap?previewGapKey(draftGap):null} onFillGap={fillGap} onMoveGap={moveGap} p={p} unsaved={edits} videoProduction={videoProduction} focusRequest={focusRequest} store={store} selected={selected} editBusy={editBusy} onRetime={retime} onPick={s=>{pick(s);if(sideMode!=='chat')setSideMode('inspector')}} onCreate={create}/>
        :p.scenes.length>0&&<SceneStrip asking={asking} p={p} gaps={gaps} store={store} selected={selected} unsaved={edits} gapDisabled={editBusy} creating={productionLocked} onPick={s=>{store.seek(s.start);pick(s)}} onFillGap={fillGap}/>}
      {!productionLocked&&<HiddenLipSyncPanel trims={hiddenTrims} busy={editBusy} onTrim={askTrimHidden}/>}
      <footer className="ap-step-footer"><span>{!timelineOpen&&p.scenes.length?'Clique numa cena para ver e mudar.':''}</span>{!productionLocked&&!hasAnyImage&&aiPicker}{p.scenes.length>0&&<Button secondary onClick={()=>setTimelineOpen(v=>!v)}><Rows3 size={15}/> {timelineOpen?'Ver só as cenas em sequência':'Ver a linha do tempo'}</Button>}<Button secondary onClick={openStage}><MapIcon size={15}/> Palco e câmeras</Button><details className="ap-more"><summary>Opções avançadas</summary><div>{modelField}</div></details></footer>
    </>}
    <Modal open={stageOpen} size="2xl" title="Palco e câmeras" onClose={()=>setStageOpen(false)}><div className="ap-shell">{error&&<div role="alert" className="ap-error">{error}</div>}<StageStudio aiAllowed={!!p.aiCameras} chat={chat} onAiAllowed={allowed=>void patch({kind:'aiCameras',allowed})} onRestore={async layoutId=>{await patch({kind:'restoreStage',layoutId})}} layout={p.layouts.find(l=>l.id===p.layoutId)!} references={p.references} busy={editBusy} unsaved={stageDraft} onDraft={keepStageDraft} onSave={async(layout,applyToUnlocked)=>{await patch({kind:'layout',layout,applyToUnlocked})}} onImport={role=>void run(()=>api().importReference(p.id,p.revision,role))}/></div></Modal>
  </div>
}
function OpenedPreviewView({p,showState,view,song,lead,goTo,onWent,backLabel,onBack,onOpenSong}:{p:PreviewProject;showState:ReturnType<typeof useShow>;view:PreviewShowView|null;song:PreviewShowView['songs'][number]|undefined;lead:PreviewShowView['songs'][number]|undefined;goTo:{id:string;step:PreviewStep}|null;onWent:()=>void;backLabel?:string;onBack:()=>void;onOpenSong:(id:string,step?:PreviewStep)=>void}){
  const flow=useFlowVideoAccount()
  const refreshFlow=useCallback(()=>flow.refresh(true),[flow.refresh])
  return <PageShell className="ap-shell">
    {view&&<ShowBar state={showState} view={view} currentId={p.id} flowAccount={flow.account} onRefreshFlowModels={refreshFlow} onOpenSong={id=>onOpenSong(id)} onEditSong={onOpenSong}/>}
    <Workspace key={p.id} initial={p} goTo={goTo?.id===p.id?goTo:null} onWent={onWent} liveImageModels={flow.imageModels} flowAccount={flow.account} onRefreshFlowModels={refreshFlow} {...(view&&song?{show:{view,song,isLead:song.previewId===view.show.leadId,leadName:lead?.name??'primeira música',busy:showState.busy,openLead:()=>onOpenSong(view.show.leadId),act:showState.act}}:{})} backLabel={backLabel} onBack={onBack}/>
  </PageShell>
}

export function AtlasPreviewPage(){
  const navigate=useNavigate()
  const [searchParams,setSearchParams]=useSearchParams()
  const selectedGroupKey=searchParams.get('cantor'),previewId=searchParams.get('preview')
  const [catalog,setCatalog]=useState<PreviewCatalog|null>(null),[shows,setShows]=useState<PreviewShowView[]>([]),[channels,setChannels]=useState<Channel[]>([]),[loading,setLoading]=useState(true)
  const [p,setP]=useState<PreviewProject|null>(null),[error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false)
  const {ask,dialog}=useConfirm()
  const [loadFailed,setLoadFailed]=useState('')
  const [creatorOpen,setCreatorOpen]=useState(false)
  const [source,setSource]=useState(''),[track,setTrack]=useState(''),[mode,setMode]=useState<PreviewProject['mode']>('automatic'),[importLive,setImportLive]=useState(false)
  const [singer,setSinger]=useState(''),[second,setSecond]=useState<string|null>(null),[existing,setExisting]=useState(false)
  const showState=useShow(p?.showId)
  const [goTo,setGoTo]=useState<{id:string;step:PreviewStep}|null>(null)
  const clearGoTo=useCallback(()=>setGoTo(null),[])
  const active=useRef(false)
  const loadSeq=useRef(0)
  const {snapshot:inbox}=useMusicInbox()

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
      const [nextCatalog,nextChannels,nextShows]=await Promise.all([
        api().catalog(),
        getAtlasApi().channels.list({channelType:'music'}),
        // Sem a lista, as músicas do show aparecem separadas; o catálogo abre do mesmo jeito.
        getAtlasApi().atlasPreviewShows.list().catch(()=>[]),
      ])
      if(seq!==loadSeq.current)return
      setCatalog(nextCatalog)
      setShows(nextShows)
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
  // Com algo sendo gerado, o catálogo se atualiza sozinho até o aviso sumir.
  const generating=!p&&!!catalog?.previews.some(item=>item.videoRun||item.automationRunning)||!p&&shows.some(showWorking)
  useEffect(()=>{
    if(!generating)return
    const timer=setInterval(()=>void load(),5000)
    return()=>clearInterval(timer)
  },[generating,load])

  async function run(action:()=>Promise<void>){
    if(active.current)return
    active.current=true;setBusy(true);setError('');setNotice('')
    try{await action()}catch(e){setError(errorText(e))}finally{active.current=false;setBusy(false)}
  }
  const open=(action:()=>Promise<PreviewProject>)=>run(async()=>{
    const loaded=await action()
    setCreatorOpen(false)
    setP(loaded)
    setSearchParams(old=>{const next=new URLSearchParams(old);next.set('preview',loaded.id);return next})
  })
  function askDelete(preview:{id:string;name:string}){
    ask({title:'Excluir montagem?',message:`"${preview.name}" sai do Atlas Preview com as cenas, imagens, vídeos e conversa dela. Os arquivos vão para a Lixeira do Windows. O projeto fica só com a música.`,confirmLabel:'Excluir montagem',tone:'danger',onConfirm:()=>void run(async()=>{
      await api().remove(preview.id)
      await load()
      setNotice('Montagem excluída. A música continua no projeto.')
    })})
  }
  function askDeleteShow(view:PreviewShowView){
    ask({title:'Excluir o show?',message:`"${view.show.name}" sai do Atlas Preview com as cenas, imagens, vídeos e conversas das ${view.songs.length} músicas. Os arquivos vão para a Lixeira do Windows. As músicas continuam nos projetos.${view.show.editorProjectId?' Como o show já foi montado, exclua antes o projeto dele no Editor, que usa estes vídeos.':''}`,confirmLabel:'Excluir show',tone:'danger',onConfirm:()=>void run(async()=>{
      await getAtlasApi().atlasPreviewShows.remove(view.show.id)
      await load()
      setNotice('Show excluído. As músicas continuam nos projetos.')
    })})
  }
  /** Abre na música que pede atenção; sem nenhuma, na que definiu o visual. */
  const showEntry=(view:PreviewShowView)=>(!view.show.directedOrder?undefined:view.songs.find(s=>['problem','needs-voices','review','paused'].includes(s.state)))?.previewId??view.show.leadId
  const openSong=(id:string,step?:PreviewStep)=>{
    setGoTo(step?{id,step}:null)
    if(id!==p?.id)void open(()=>api().get(id))
  }
  async function importShowSong(channelId:string):Promise<SetListSong|null>{
    const channel=channels.find(c=>c.id===channelId)
    let song:SetListSong|null=null
    if(channel)await run(async()=>{
      const result=await importSongAsSource(getAtlasApi().music,channel)
      const added=result?.source.tracks.find(t=>t.id===result.trackId)
      if(!result||!added)return
      setCatalog(c=>c?upsertPreviewSource(c,result.source):c)
      song={projectId:result.source.id,trackId:added.id,name:added.name,duration:added.duration}
      notifyProjectsChanged()
    })
    return song
  }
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
  // "Criar clipe" em Projetos a fazer chega aqui com a música já escolhida.
  const requestedSong=searchParams.get('musica')
  useEffect(()=>{
    if(!requestedSong||!catalog)return
    const chosen=catalog.sources.find(s=>s.id===requestedSong)
    if(chosen){
      setExisting(false);setImportLive(false);setMode('automatic');setSecond(null)
      setSource(chosen.id);setTrack(chosen.tracks[0]?.id??'');setSinger(chosen.channelId??'')
      setCreatorOpen(true)
    }
    setSearchParams(old=>{const next=new URLSearchParams(old);next.delete('musica');return next},{replace:true})
  },[requestedSong,catalog,setSearchParams])
  function resetCreatorState(){
    setCreatorOpen(false);setSource('');setTrack('');setImportLive(false);setMode('automatic');setSinger('');setSecond(null);setExisting(false)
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
    if(creatorOpen){setCreatorOpen(false);return}
    resetCreatorState()
    setSinger(selectedGroup?.channelId??'')
    setCreatorOpen(true)
  }
  function changeExisting(next:boolean){
    setExisting(next);setSource('');setTrack('');setImportLive(false);setMode('automatic')
    if(next&&availableSources.length===1)chooseSource(availableSources[0].id)
  }
  function chooseSinger(id:string){
    setSinger(id)
    if(second===id)setSecond('')
  }
  function chooseSource(id:string){
    const chosen=availableSources.find(s=>s.id===id)??catalog?.sources.find(s=>s.id===id)
    // Música escolhida em Projetos a fazer já diz quem canta.
    if(!existing&&chosen?.channelId)setSinger(chosen.channelId)
    setSource(id)
    setTrack(chosen?.tracks[0]?.id??'')
    setImportLive(false)
    if(second&&second===chosen?.channelId)setSecond('')
  }
  function importMusic(){
    const channel=channels.find(c=>c.id===singer)
    if(existing?!currentSource:!channel)return
    void run(async()=>{
      const music=getAtlasApi().music
      const result=existing?await importPreviewSourceTrack(music,currentSource!):await importSongAsSource(music,channel!)
      if(!result)return
      setCatalog(c=>c?upsertPreviewSource(c,result.source):c)
      setSource(result.source.id);setTrack(result.trackId);setImportLive(false)
      notifyProjectsChanged()
    })
  }
  function submitCreatePreview(){
    if(!currentSource?.tracks.some(t=>t.id===track)||second==='')return
    void run(async()=>{
      const created=await api().create({projectId:source,trackId:track,mode,importLive,secondaryChannelId:second})
      const targetKey=previewCatalogGroupKey(created.sourceChannelId??currentSource.channelId??null)
      resetCreatorState()
      setP(created)
      const producao=searchParams.get('producao')
      setSearchParams({cantor:targetKey,preview:created.id,...(producao?{producao}:{})})
    })
  }

  if(p){
    const view=p.showId&&showState.view?.show.id===p.showId?showState.view:null,song=view?.songs.find(s=>s.previewId===p.id)
    const lead=view?.songs.find(s=>s.previewId===view.show.leadId)
    // As etapas da música dependem do papel dela no show: sem isso, ela pareceria um clipe comum.
    if(p.showId&&(!view||!song))return <PageShell className="ap-shell">
      {showState.error?<div role="alert" className="ap-error">{showState.error} <button type="button" onClick={()=>{setP(null);setSearchParams({})}}>Voltar</button></div>:<p role="status" className="ap-hint"><Loader2 size={14} className="ap-spin"/> Abrindo o show…</p>}
    </PageShell>
    return <OpenedPreviewView p={p} showState={showState} view={view} song={song} lead={lead} goTo={goTo} onWent={clearGoTo} backLabel={searchParams.get('producao')?'Voltar aos projetos':undefined} onOpenSong={openSong} onBack={()=>{if(searchParams.get('producao')){navigate(projectCatalogPath(searchParams.get('cantor')??undefined));return}setP(null);setSearchParams(old=>{const next=new URLSearchParams(old);next.delete('preview');return next});void load()}}/>
  }

  return <PageShell key={selectedGroupKey||'artists'}>
    <AtlasPreviewCatalog
      groups={groups}
      shows={shows}
      selectedGroupKey={selectedGroupKey}
      loading={loading||!!previewId}
      loadFailed={catalog?'':loadFailed}
      onRetry={()=>{setLoading(true);void load()}}
      busy={busy}
      error={error}
      notice={notice}
      creator={{
        open:creatorOpen,
        sources:currentSource&&!availableSources.includes(currentSource)?[currentSource,...availableSources]:availableSources,
        channels,
        singerId:singer,
        secondId:second,
        sourceId:source,
        trackId:track,
        mode,
        importLive,
        existing,
        inbox:inbox.items,
        busy,
        show:{sources:catalog?.sources??[],channels,initialSingerId:selectedGroup?.channelId??singer,busy,onImport:importShowSong,onCreate:input=>void run(async()=>{
          const created=await getAtlasApi().atlasPreviewShows.create(input)
          const first=await api().get(created.show.leadId)
          resetCreatorState()
          setP(first)
          setSearchParams({cantor:previewCatalogGroupKey(created.show.channelId),preview:first.id})
        })},
        onClose:()=>setCreatorOpen(false),
        onChangeSinger:chooseSinger,
        onChangeSecond:setSecond,
        onChangeExisting:changeExisting,
        onChangeSource:chooseSource,
        onChangeTrack:id=>{setTrack(id);setImportLive(false)},
        onChangeMode:setMode,
        onChangeImportLive:setImportLive,
        onImportMusic:importMusic,
        onCreatePreview:submitCreatePreview,
      }}
      onSelectArtist={selectArtist}
      onBackToArtists={backToArtists}
      onOpenPreview={(preview,groupKey)=>{
        if(selectedGroupKey!==groupKey)setSearchParams({cantor:groupKey})
        void open(()=>api().get(preview.id))
      }}
      onDeletePreview={askDelete}
      onOpenShow={(view,groupKey)=>{
        if(selectedGroupKey!==groupKey)setSearchParams({cantor:groupKey})
        void open(()=>api().get(showEntry(view)))
      }}
      onDeleteShow={askDeleteShow}
      onOpenCreator={openCreator}
      onGoToChannels={()=>navigate('/canais')}
    />
    {dialog}
  </PageShell>
}
