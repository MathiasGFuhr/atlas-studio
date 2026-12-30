import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { AlertTriangle, Check, ExternalLink, Film, Loader2, Pause, Play, RefreshCw, Square } from 'lucide-react'
import {
  COMFY_BUILT_IN_PRESETS,
  COMFY_WORKFLOW_PRESET_LABELS,
  formatComfyDuration,
  isComfyBuiltInPreset,
  type ComfyConfig,
} from '../../../shared/comfy'
import { displayImage, resolvePreviewVideoEngine, type PreviewProject } from '../../../shared/atlasPreview/contracts'
import { FLOW_VIDEO_MAX_SECONDS } from '../../../shared/atlasPreview/timeline'
import { canRequeueComfyScene, lipsyncDoneText, previewVideoLabel, type PreviewVideoProduction } from '../../../shared/atlasPreview/videoProduction'
import { findAccountFlowVideoModel, formatFlowVideoModelMeta } from '../../../shared/flowVideo'
import { useComfyQueue } from '../../hooks/useComfyQueue'
import { ComfyRunpodBar } from '../lipsync/ComfyRunpodBar'
import { useConfirm } from '../../hooks/useConfirm'
import type { ConfirmDetail } from '../Modal'
import { useToast } from '../Toast'
import { Button, Field, thumbUrl } from './controls'
import { FlowVideoConfirmModal } from './FlowVideoConfirmModal'
import type { FlowVideoAccountState } from './flowVideoSelection'
import { StepAction } from './StepHeader'
import { SceneVideos } from './SceneVideos'
import type { ShowSongContext } from './useShow'
import { VIDEO_PROBLEMS } from '../../../shared/atlasPreview/show'
import { getAtlasApi } from '../../lib/api'

/** Erros do ComfyClient quando o endereço da placa não atende mais. */
const GPU_GONE=/^O ComfyUI respondeu (404|5\d\d)|^Não foi possível falar com o ComfyUI/

type Action='start'|'pause'|'cancel'|'retry'|'requeue'|'deliver'|'release'

function comfyPresetLabel(preset:string|undefined,customName?:string):string{
  if(!preset)return 'ComfyUI'
  if(preset==='custom')return customName?.trim()||'Personalizado'
  return isComfyBuiltInPreset(preset)?COMFY_WORKFLOW_PRESET_LABELS[preset]:preset
}

export function VideoProductionPanel({p,flowAccount,onRefreshFlowModels,onFlowModel,state,selected,busy,slot,onPrepare,onControl,onPick,onShowScene,onGoScenes,show}:{p:PreviewProject;/** Modelos reais descobertos na conta Google Flow conectada. */flowAccount:FlowVideoAccountState;onRefreshFlowModels:()=>Promise<unknown>|void;onFlowModel:(model:string|null)=>Promise<boolean>|void;state:PreviewVideoProduction|null;selected:string|null;busy:boolean;slot:HTMLElement|null;onPrepare:()=>void;onControl:(action:Action,sceneId?:string)=>void;onPick:(id:string|null)=>void;onShowScene:(id:string)=>void;onGoScenes:()=>void;/** Num show, quem gera e monta é o botão do show. */show?:ShowSongContext}){
  const comfyQueue=useComfyQueue()
  const {ask,dialog}=useConfirm()
  const refreshComfyQueue=comfyQueue.refresh
  const {push,pushError}=useToast()
  const [savingPreset,setSavingPreset]=useState(false)
  const [expanded,setExpanded]=useState(false)
  const [advanced,setAdvanced]=useState(false)
  const [now,setNow]=useState(()=>Date.now())
  const [flowAuth,setFlowAuth]=useState<{action:'start'|'retry';sceneId?:string;title:string;details:ConfirmDetail[];message:string;confirmLabel:string}|null>(null)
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
  const hasFlowScenes=
    p.scenes.some(s=>resolvePreviewVideoEngine(s)==='flow')||
    Boolean(current?.scenes.some(s=>s.engine==='flow'&&s.status!=='skipped'))
  // Antes da aprovação não há vídeo para gerar: configurar GPU ali só vira alerta sem motivo.
  const videoStep=approved||Boolean(current)||Boolean(state?.batch)
  const hasWaitingComfy=Boolean(current?.scenes.some(s=>s.engine==='comfy'&&['waiting','failed'].includes(s.status)))
  const comfyBatchActive=state?.batch?.engine==='comfy'
  // O modelo fica preso ao lote; a placa pode ser outra quando ele está pausado.
  const gpuLocked=comfyBatchActive&&(running||state?.status==='uncertain')
  const comfyBatchId=comfyBatchActive?state?.batch?.id:undefined
  const comfyProgress=current?.batch?.engine==='comfy'?current.comfyProgress:undefined
  const lipsyncDone=lipsyncDoneText(current)
  const gpuGone=Boolean(comfyProgress?.message&&!comfyProgress.managedRunpod&&GPU_GONE.test(comfyProgress.message))
  const comfyAutomatic=comfyProgress&&gpuLocked?comfyProgress.managedRunpod:Boolean(comfyConfig?.lipsyncRunpodAutomatic)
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
    !show&&current&&!running&&!current.batch&&approved&&ready>0&&
    comfyConfig?.workflowPreset&&current.comfyPreset&&comfyConfig.workflowPreset!==current.comfyPreset&&
    current.scenes.some(s=>s.engine==='comfy'&&s.status!=='skipped'),
  )

  const autoRefreshedFlow=useRef(false)
  useEffect(()=>{
    if(!videoStep||!hasFlowScenes||flowAccount.discoveredLive||flowAccount.loading||autoRefreshedFlow.current)return
    autoRefreshedFlow.current=true
    void onRefreshFlowModels()
  },[videoStep,hasFlowScenes,flowAccount.discoveredLive,flowAccount.loading,onRefreshFlowModels])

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
    if(!show&&current&&!running&&!current.batch&&approved&&current.status!=='uncertain'&&ready===0&&next.workflowPreset!==current.comfyPreset){
      onPrepare()
    }
  }

  const changePreset=async(preset:string)=>{
    if(!isComfyBuiltInPreset(preset))return
    setSavingPreset(true)
    try{
      const next=await getAtlasApi().comfy.saveConfig({workflowPreset:preset})
      comfyQueue.setConfig(next);handleComfyConfigChange(next)
      push(`LipSync com ${COMFY_WORKFLOW_PRESET_LABELS[preset]}.`,'success')
    }catch(e){pushError(e,'Não foi possível trocar o modelo do LipSync.')}
    finally{setSavingPreset(false)}
  }
  const pending=current?current.scenes.filter(s=>!['ready','skipped'].includes(s.status)).map(s=>s.engine):p.scenes.map(resolvePreviewVideoEngine)
  const accountFlowModels=flowAccount.models
  const matchedFlowModel=findAccountFlowVideoModel(p.videoModel,accountFlowModels)
  const flowModelUnavailable=Boolean(p.videoModel&&flowAccount.discoveredLive&&!matchedFlowModel)
  const flowModelLabel=matchedFlowModel?(matchedFlowModel.label||matchedFlowModel.id):p.videoModel?p.videoModel:current?.flowModel?current.flowModel:'escolher ao gerar'
  const modelsLocked=busy||running||Boolean(state?.batch)
  const modelsLockedTitle=running?'Pause a produção para trocar o modelo.':state?.batch?'Encerre a geração atual para trocar o modelo.':undefined

  const authorize=(action:'start'|'retry',sceneId?:string)=>{
    const retry=action==='retry'
    const targets=current?.scenes.filter(s=>sceneId?s.sceneId===sceneId:s.status===(retry?'failed':'waiting'))??[]
    const count=(engine:'comfy'|'flow')=>targets.filter(s=>s.engine===engine).length
    const comfy=count('comfy'),flow=count('flow')
    const usesComfy=targets.length?comfy>0:hasComfyScenes
    const details:ConfirmDetail[]=[]
    if(targets.length)details.push({label:retry?'Vídeos a regenerar':'Vídeos a gerar',value:[comfy?`${comfy} no ComfyUI`:null,flow?`${flow} no Flow`:null].filter(Boolean).join(' · ')})
    const slow=targets.filter(s=>s.engine==='flow'&&s.end-s.start>FLOW_VIDEO_MAX_SECONDS+1e-6).length
    if(slow)details.push({label:'Câmera lenta',value:`${slow} ${slow===1?'cena passa':'cenas passam'} dos ${FLOW_VIDEO_MAX_SECONDS} s do Flow`})
    if(usesComfy&&comfyConfig){
      if(!show&&comfy)details.push({label:'Modelo do LipSync',value:comfyPresetLabel(comfyConfig.workflowPreset,comfyConfig.workflowName)})
      details.push({label:'Execução do ComfyUI',value:comfyConfig.lipsyncRunpodAutomatic?'GPU automática (RunPod)':'URL manual'})
      if(comfyConfig.lipsyncRunpodAutomatic)details.push({label:'Preço máximo da GPU',value:`US$ ${comfyConfig.runpodMaxUsdPerHour.toFixed(2)} por hora`})
      else if(comfyConfig.baseUrl)details.push({label:'Servidor',value:comfyConfig.baseUrl.replace(/^https?:\/\//,'').replace(/\/+$/,'')})
      details.push({label:'Ao terminar',value:comfyConfig.lipsyncRunpodAutomatic||comfyConfig.runpodAutoStopManualPod!==false?'Desliga e apaga o Pod':'Mantém o Pod ligado'})
    }
    const title=retry?(sceneId?'Regenerar esta cena?':'Repetir os vídeos com falha?'):current?.status==='paused'?'Retomar a produção dos vídeos?':'Gerar os vídeos?'
    const message=`Pode consumir créditos do Flow ou cobrar GPU. ${retry?'Os vídeos anteriores serão preservados.':'São feitas até três gerações por vez.'}\n\nAo continuar, você confirma que tem direito de usar as imagens e a música.`
    const confirmLabel=retry?'Regenerar':current?.status==='paused'?'Retomar':'Gerar vídeos'
    const resumingExistingFlowBatch=state?.batch?.engine==='flow'
    if(flow>0&&!resumingExistingFlowBatch){
      setFlowAuth({action,sceneId,title,details,message,confirmLabel})
      return
    }
    if(flow>0&&resumingExistingFlowBatch){
      details.push({label:'Modelo no Flow',value:current?.flowModel||flowModelLabel})
    }
    ask({title,details,message,confirmLabel,onConfirm:()=>onControl(action,sceneId)})
  }

  const authorizeRequeue=(target:NonNullable<typeof current>['scenes'][number])=>{
    ask({
      title:'Gerar o LipSync desta cena de novo?',
      details:[{label:'Cena',value:target.title},{label:'Fila',value:'Vai para o final da fila atual do ComfyUI'}],
      message:'Só envia enquanto o ComfyUI estiver rodando, usando a GPU que já está ligada. O vídeo anterior continua guardado.',
      confirmLabel:'Enviar pro fim da fila',
      onConfirm:()=>onControl('requeue',target.sceneId),
    })
  }

  const comfyElapsedMs=comfyProgress?.createdAt?Math.max(0,now-Date.parse(comfyProgress.createdAt)):null
  const comfyInFlight=comfyProgress?comfyProgress.counts.uploading+comfyProgress.counts.queued+comfyProgress.counts.downloading:0
  const comfyTimingText=comfyProgress
    ?[
      comfyElapsedMs!=null&&Number.isFinite(comfyElapsedMs)?`${formatComfyDuration(comfyElapsedMs)} decorridos`:null,
      `${comfyProgress.counts.done} prontas`,
      comfyInFlight>0?`${comfyInFlight} no ComfyUI`:null,
      comfyProgress.counts.pending>0?`${comfyProgress.counts.pending} aguardando`:null,
      comfyProgress.counts.error>0?`${comfyProgress.counts.error} com erro`:null,
    ].filter(Boolean).join(' · ')
    :null

  const editorLink=!show&&state?.editorProjectId&&(state.delivered||state.editorSceneIds?.length)?'/editor/'+state.editorProjectId:null
  const waiting=current?.scenes.some(s=>s.status==='waiting')??false
  const uncertain=Boolean(state&&(state.status==='uncertain'||state.scenes.some(s=>s.status==='uncertain')))
  const idle=Boolean(current&&!running&&!current.batch)
  const canStart=Boolean(!show&&current&&!running&&['prepared','paused'].includes(current.status)&&(waiting||!failed))
  const canDeliver=Boolean(!show&&current&&!current.delivered&&toSend>0&&!running)
  const canRetry=idle&&failed>0&&(!show||show.view.show.proof?.status==='approved'&&show.view.show.videos.status!=='running')
  const deliverText=ready===total&&!inEditor?'Enviar ao Editor':`Enviar ${toSend} ${toSend===1?'cena pronta':'cenas prontas'} ao Editor`
  const start=()=>authorize('start'),retry=()=>authorize('retry')
  const primary=!approved&&!running?'approve':uncertain?null:!current&&!running?(show?null:'prepare'):canStart?'start':canRetry?'retry':canDeliver?'deliver':editorLink?'editor':null
  const title=running?`${ready} de ${total} vídeos prontos`
    :!approved?'Primeiro, aprove as cenas'
    :!current?'As cenas estão aprovadas'
    :total>0&&ready===total?'Todos os vídeos estão prontos'
    :current.status==='prepared'&&!ready?`${total} vídeos para gerar`
    :`${ready} de ${total} vídeos prontos`
  const text=running?`${comfyProgress?.timing?.remainingMs!=null?`Faltam cerca de ${formatComfyDuration(comfyProgress.timing.remainingMs)}.`:comfyProgress?'O tempo restante aparece depois do primeiro vídeo.':'Até três vídeos por vez.'} Pode sair desta tela${show?'.':': os prontos vão sozinhos para o Editor.'}`
    :!approved?(state?'As cenas mudaram depois dos últimos vídeos. Os vídeos antigos continuam guardados.':'Os vídeos são feitos a partir das imagens que você aprovar.')
    :show&&(!current||current.status==='prepared'&&!ready)?(show.view.show.proof?.status==='approved'?'Os vídeos desta música são gerados pelo botão do show, no alto da tela.':'O show começa por uma prova curta. Gere pelo botão no alto da tela.')
    :!current?'Prepare para conferir quantos vídeos serão feitos. Nada é gerado ainda.'
    :current.delivered?'O clipe montado já está no Editor.'
    :current.status==='paused'?'Pausado. O que já foi enviado pode terminar.'
    :current.status==='prepared'&&!ready?'Antes de gerar, o Atlas mostra o que pode ser cobrado e pede sua confirmação.'
    :failed?`${failed===1?'1 vídeo falhou':`${failed} vídeos falharam`}. Os prontos estão guardados.`
    :'Os vídeos prontos estão guardados.'
  const label=(s:NonNullable<typeof current>['scenes'][number])=>s.status==='ready'?'Pronto':s.status==='failed'?'Falhou':s.status==='waiting'?'Na espera':previewVideoLabel(s)

  return <section className="ap-videos" aria-label="Produção de vídeos">
    {dialog}
    <FlowVideoConfirmModal
      open={Boolean(flowAuth)}
      title={flowAuth?.title??''}
      details={flowAuth?.details??[]}
      message={flowAuth?.message??''}
      confirmLabel={flowAuth?.confirmLabel??'Gerar vídeos'}
      needsFlowModel
      savedModel={p.videoModel}
      account={flowAccount}
      onRefreshModels={onRefreshFlowModels}
      onClose={()=>setFlowAuth(null)}
      onConfirm={async chosenModel=>{
        const target=flowAuth
        if(!target)return
        if(chosenModel&&chosenModel!==p.videoModel){
          const ok=await onFlowModel(chosenModel)
          if(ok===false)return
        }
        setFlowAuth(null)
        onControl(target.action,target.sceneId)
      }}
    />
    <StepAction slot={slot}>
      {running&&<Button secondary disabled={busy} onClick={()=>onControl('pause')}><Pause size={15}/> Pausar</Button>}
      {primary==='approve'&&<Button onClick={onGoScenes}>Voltar para as cenas</Button>}
      {primary==='prepare'&&<Button disabled={busy||!!state?.batch} onClick={onPrepare}>Preparar vídeos</Button>}
      {primary==='start'&&<Button disabled={busy||!approved} onClick={start}><Play size={15}/> {current?.status==='paused'?'Continuar':'Gerar vídeos'}</Button>}
      {primary==='retry'&&<Button disabled={busy||!approved} onClick={retry}><RefreshCw size={15}/> Tentar de novo ({failed})</Button>}
      {primary==='deliver'&&<Button disabled={busy||!approved} onClick={()=>onControl('deliver')}>{deliverText}</Button>}
      {primary==='editor'&&editorLink&&<Link className="ap-button ap-editor-link" to={editorLink}><ExternalLink size={15}/> Abrir no Editor</Link>}
    </StepAction>
    <div className="ap-step-intro"><div><h2>{title}</h2><p role="status">{text}</p></div>
      <div className="ap-stage-toolbar ap-video-models">
        {videoStep&&hasFlowScenes&&<div title={modelsLockedTitle}><Field label="Modelo de vídeo (Flow)"><div className="ap-flow-model-row"><select value={matchedFlowModel?.id??p.videoModel??''} disabled={modelsLocked||accountFlowModels.length===0} onChange={e=>void onFlowModel(e.target.value||null)}>
          {accountFlowModels.length===0
            ? <option value="">{flowAccount.loading?'Consultando modelos da conta…':!flowAccount.connected||!flowAccount.authenticated?'Conecte o Google Flow':'Atualize para listar modelos'}</option>
            : <>
                {!p.videoModel&&<option value="">Escolher ao gerar…</option>}
                {flowModelUnavailable&&p.videoModel&&<option value={p.videoModel} disabled>{p.videoModel} (indisponível nesta conta)</option>}
                {accountFlowModels.map(m=>{const meta=formatFlowVideoModelMeta(m);return <option key={m.id} value={m.id}>{meta?`${m.label||m.id} · ${meta}`:(m.label||m.id)}</option>})}
              </>}
        </select><button type="button" className="ap-icon-button ap-flow-refresh-btn" title="Atualizar modelos disponíveis na sua conta Google Flow" aria-label="Atualizar modelos do Flow" disabled={flowAccount.loading||modelsLocked} onClick={()=>void onRefreshFlowModels()}><RefreshCw size={14} className={flowAccount.loading?'ap-spin':undefined}/></button></div></Field></div>}
        {videoStep&&!show&&comfyConfig&&pending.includes('comfy')&&<div title={modelsLockedTitle}><Field label="Modelo do LipSync"><select value={comfyConfig.workflowPreset} disabled={modelsLocked||savingPreset} onChange={e=>void changePreset(e.target.value)}>
          {comfyConfig.workflowPreset==='custom'&&<option value="custom">{comfyPresetLabel('custom',comfyConfig.workflowName)}</option>}
          {COMFY_BUILT_IN_PRESETS.map(preset=><option key={preset} value={preset}>{COMFY_WORKFLOW_PRESET_LABELS[preset]}</option>)}
        </select></Field></div>}
        {canRetry&&primary!=='retry'&&<Button secondary disabled={busy||!approved} onClick={retry}><RefreshCw size={14}/> Tentar de novo ({failed})</Button>}
        {canDeliver&&primary!=='deliver'&&<Button secondary disabled={busy||!approved} onClick={()=>onControl('deliver')}>{deliverText}</Button>}
        {editorLink&&primary!=='editor'&&<Link className="ap-button ap-secondary ap-editor-link" to={editorLink}><ExternalLink size={14}/> Abrir no Editor</Link>}
        {state?.batch&&<Button secondary disabled={busy} onClick={()=>ask({title:'Encerrar o lote de vídeos?',message:'Nenhum vídeo novo será enviado. Os que já estão em execução podem terminar e consumir créditos.',confirmLabel:'Encerrar lote',cancelLabel:'Continuar gerando',tone:'warning',onConfirm:()=>onControl('cancel')})}><Square size={14}/> Encerrar geração</Button>}
      </div>
    </div>
    {current&&<progress className="ap-video-progress" max={Math.max(1,total)} value={ready} aria-label="Vídeos prontos"/>}
    {uncertain&&<div className="ap-notice-line" role="region" aria-label="Vídeos sem confirmação">
      <p><strong>Um envio ficou sem confirmação.</strong> Confira no Google Flow ou no ComfyUI. Se o vídeo não estiver lá, libere para poder gerar de novo.</p>
      <Button secondary disabled={busy} onClick={()=>ask({title:'Liberar os vídeos sem confirmação?',message:'Libere somente se você já conferiu no provedor que estes vídeos não foram gerados. Se já existirem lá, gerar de novo cria duplicatas e pode cobrar outra vez. Nada é reenviado agora.',confirmLabel:'Já conferi, liberar',tone:'warning',onConfirm:()=>onControl('release')})}>Já conferi, liberar</Button>
    </div>}
    {videoStep&&comfyMissingSetup&&(comfyBatchActive?!gpuLocked:!current||hasWaitingComfy)&&<div role="status" className="ap-notice-line">
      <p><strong>Falta configurar a GPU.</strong> {comfyConfig?.lipsyncRunpodAutomatic?'Salve a chave do RunPod nas Configurações e escolha um modelo LTX oficial.':'Informe o endereço do ComfyUI ou use a GPU automática.'}</p>
      {comfyConfig?.lipsyncRunpodAutomatic&&!comfyConfig.hasRunpodApiKey?<Link className="ap-button ap-secondary ap-editor-link" to="/configuracoes#comfy">Abrir Configurações</Link>:<Button secondary onClick={()=>setAdvanced(true)}>Abrir modelo e GPU</Button>}
    </div>}
    {presetChangedAfterReady&&<div role="status" className="ap-notice-line"><p><strong>O modelo mudou para {comfyPresetLabel(comfyConfig?.workflowPreset,comfyConfig?.workflowName)}.</strong> Os próximos LipSyncs usam ele. Os prontos ficam como estão.</p></div>}
    {gpuGone&&<div role="status" className="ap-notice-line"><p><strong>A placa que estava gerando não responde.</strong> {running?(comfyConfig?.hasRunpodApiKey?'Se ela foi desligada, ligue outra na RunPod: em alguns minutos o Atlas continua nela sozinho.':'Se ela foi desligada, pause para escolher outra.'):'Ligue outra, clique em Atualizar e depois em Continuar. Só as cenas que faltam vão para ela.'}</p>{!running&&!advanced&&<Button secondary onClick={()=>setAdvanced(true)}>Trocar placa</Button>}</div>}
    {comfyProgress?.message&&!gpuGone&&!(comfyProgress.managedRunpod&&comfyProgress.batchStatus==='running')&&<div role="status" className="ap-notice-line"><p>{comfyProgress.message}</p></div>}
    {comfyProgress?.message&&comfyProgress.managedRunpod&&comfyProgress.batchStatus==='running'&&<p className="ap-hint" role="status"><Loader2 size={13} className="ap-spin"/> {comfyProgress.message} {comfyTimingText}</p>}
    {current?.error&&current.error!==comfyProgress?.message&&!(gpuGone&&GPU_GONE.test(current.error))&&<p role="alert" className="ap-error">{current.error}</p>}
    {current?.editorError&&<p role="alert" className="ap-error">A geração continua, mas o Editor não recebeu as cenas novas: {current.editorError}</p>}
    {show&&current&&show.song.flags.length>0&&<section className="ap-flags" aria-labelledby="videos-conferir">
      <h3 id="videos-conferir">{show.song.flags.length===1?'1 vídeo para conferir':`${show.song.flags.length} vídeos para conferir`}</h3>
      <p className="ap-hint">A IA assistiu aos vídeos prontos e apontou estes. Você decide se refaz.</p>
      <ul>{show.song.flags.map(flag=>{
        const scene=current.scenes.find(s=>s.sceneId===flag.sceneId)
        return scene?.video&&<li key={flag.sceneId}>
          <SceneVideos title={scene.title} videos={[{file:scene.video}]} masterUrl={p.masterUrl} start={scene.start} end={scene.end}/>
          <div><p><strong>{VIDEO_PROBLEMS[flag.problem]}.</strong> {flag.note}</p>
            <div className="ap-stage-toolbar"><Button secondary disabled={busy||show.busy} onClick={()=>void show.act(()=>getAtlasApi().atlasPreviewShows.acceptVideo(show.view.show.id,p.id,flag.sceneId))}><Check size={14}/> Está bom assim</Button>
              <Button secondary disabled={busy||!idle||!approved} title={idle?undefined:'Espere os vídeos desta música terminarem'} onClick={()=>authorize('retry',flag.sceneId)}><RefreshCw size={14}/> Fazer de novo</Button></div></div>
        </li>
      })}</ul>
    </section>}
    {show&&show.song.unchecked>0&&!running&&<p className="ap-hint" role="status">{show.song.unchecked===1?'1 vídeo pronto ainda não foi conferido pela IA.':`${show.song.unchecked} vídeos prontos ainda não foram conferidos pela IA.`}</p>}
    <footer className="ap-step-footer">
      <span>{videoStep&&lipsyncDone?lipsyncDone:videoStep&&hasComfyScenes&&comfyConfig?(comfyConfig.lipsyncRunpodAutomatic?`GPU automática, até US$ ${comfyConfig.runpodMaxUsdPerHour.toFixed(2)} por hora cada. Desliga ao terminar.`:'GPU ligada por você, no endereço informado.'):current?'Clique numa cena para ver os detalhes.':''}{skipped>0?` ${skipped} ${skipped===1?'cena coberta por outra não precisa':'cenas cobertas por outras não precisam'} de vídeo.`:''}</span>
      {comfyBatchId&&<Button secondary onClick={()=>comfyQueue.expand(comfyBatchId)}><Film size={14}/> Acompanhar fila</Button>}
    </footer>
    {videoStep&&<details className="ap-advanced" open={advanced} onToggle={e=>setAdvanced(e.currentTarget.open)}><summary>Opções avançadas: LipSync, GPU e plano</summary><div>
      {hasComfyScenes&&<ComfyRunpodBar embedded locked={comfyBatchActive||!!show} gpuLocked={gpuLocked} onConfigChange={handleComfyConfigChange}/>}
      {current&&<div className="ap-stage-toolbar">
        {current.scenes.some(s=>s.engine==='comfy'&&s.status!=='skipped')&&current.comfyPreset&&<span className="ap-tag">ComfyUI · {comfyPresetLabel(current.comfyPreset,comfyConfig?.workflowName)} · {comfyModeLabel}</span>}
        {running&&!comfyProgress?.managedRunpod&&comfyTimingText&&<span className="ap-hint">{comfyTimingText}</span>}
        {current.scenes.some(s=>s.engine==='flow'&&s.status!=='skipped')&&<span className="ap-tag">Flow · {flowModelLabel}</span>}
        {!show&&idle&&approved&&current.status!=='uncertain'&&<Button secondary disabled={busy} onClick={onPrepare}>Atualizar plano</Button>}
        <Button secondary onClick={()=>setExpanded(v=>!v)} aria-expanded={expanded}>{expanded?'Esconder o plano':'Ver o plano com os textos'}</Button>
      </div>}
      {current&&expanded&&<ul className="ap-video-plan">{current.scenes.map(s=><li key={s.sceneId}>
        <strong>{s.title}</strong><span>{s.start.toFixed(2)} a {s.end.toFixed(2)} s · {s.engine==='comfy'?'ComfyUI':'Flow'} · {previewVideoLabel(s)}</span>
        <details><summary>Texto do vídeo</summary><pre>{s.prompt}</pre>{s.error&&<p className="ap-error">{s.error}</p>}</details>
      </li>)}</ul>}
    </div></details>}
    {current&&<div className="ap-video-grid">{current.scenes.filter(s=>s.status!=='skipped').map(s=>{
      const source=p.scenes.find(x=>x.id===s.sceneId),image=source&&displayImage(source),open=s.sceneId===selected
      const tone=s.status==='ready'?'ok':s.status==='failed'?'bad':['queued','running'].includes(s.status)?'work':'wait'
      return <button type="button" key={s.sceneId} aria-pressed={open} className={'ap-video-card ap-video-'+tone} aria-label={`${s.title}, ${label(s)}`} onClick={()=>onPick(open?null:s.sceneId)}>
        {image&&<img src={thumbUrl(image.url)} alt="" loading="lazy" decoding="async"/>}
        <span className={'ap-strip-badge ap-tone-'+tone}>{tone==='work'?<Loader2 size={12} className="ap-spin"/>:tone==='ok'?<Check size={12}/>:tone==='bad'?<AlertTriangle size={12}/>:null}{label(s)}</span>
        {current.editorSceneIds?.includes(s.sceneId)&&<span className="ap-video-inedit">No Editor</span>}
      </button>
    })}</div>}
    {!current&&<div className="ap-video-grid">{p.scenes.map(s=>{
      const image=displayImage(s)
      return image&&<button type="button" key={s.id} className="ap-video-card" aria-label={`Ver ${s.title} nas cenas`} onClick={()=>onShowScene(s.id)}><img src={thumbUrl(image.url)} alt="" loading="lazy" decoding="async"/></button>
    })}</div>}
    {current&&selectedVideo&&<section className="ap-video-selected" aria-label="Vídeo escolhido">
      <div className="ap-panel-head"><div><h2>{selectedVideo.title}</h2><p>{selectedVideo.start.toFixed(2)} a {selectedVideo.end.toFixed(2)} s · {selectedVideo.engine==='comfy'?'ComfyUI':'Flow'} · {previewVideoLabel(selectedVideo)}</p></div><div className="ap-stage-toolbar">
        {canRequeueComfyScene(current,p.revision,selectedVideo.sceneId)&&<Button disabled={busy||!approved} onClick={()=>authorizeRequeue(selectedVideo)}><RefreshCw size={13}/> Gerar LipSync de novo (fim da fila)</Button>}
        {idle&&['ready','failed'].includes(selectedVideo.status)&&<Button secondary disabled={busy||!approved} onClick={()=>authorize('retry',selectedVideo.sceneId)}><RefreshCw size={13}/> Refazer só esta cena</Button>}
        <Button secondary onClick={()=>onShowScene(selectedVideo.sceneId)}>Ver nas cenas</Button></div></div>
      {selectedVideo.video&&<SceneVideos key={selectedVideo.video.path} title={selectedVideo.title} videos={[{file:selectedVideo.video}]} masterUrl={p.masterUrl} start={selectedVideo.start} end={selectedVideo.end}/>}
      {selectedVideo.error&&<p className="ap-error">{selectedVideo.error}</p>}
      <details><summary>Texto usado neste vídeo</summary><pre>{selectedVideo.prompt}</pre></details>
    </section>}
  </section>
}
