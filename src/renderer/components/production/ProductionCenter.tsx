import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { ArrowLeft, ArrowRight, AudioLines, CalendarDays, Check, Clapperboard, Copy, ExternalLink, FolderOpen, Image, Images, Link2, Loader2, MessageSquare, Pencil, Plus, RefreshCw, Star, Trash2, Upload } from 'lucide-react'
import type { Project } from '@shared/types'
import type { MusicTrack } from '@shared/musicAnalysis'
import { formatTimecode } from '@shared/musicAnalysis'
import { channelCalendarPath, parseDateKey } from '@shared/channelVideos'
import { MUSIC_COVERS_PATH, MUSIC_LIPSYNC_PATH } from '@shared/workspaceCapabilities'
import { productionPath, productionOrigin, productionTab, productionFlowPath, PRODUCTION_TABS, type ProductionCenterSnapshot, type ProductionCenterAction, type ProductionArtworkKind, type ProductionPublicationDraft, type ProductionTab } from '@shared/productionCenter'
import { Button } from '../Button'
import { Card } from '../Card'
import { ProjectFolderPanel } from '../ProjectFolderPanel'
import { getAtlasApi } from '../../lib/api'
import { useToast } from '../Toast'
import { useOptionalActiveProject } from '../../hooks/useActiveProject'
import { openAtlasChat } from '../../lib/chatEvents'
import { notifyVideosChanged } from '../../lib/videoEvents'
import { notifyProjectsChanged } from '../../lib/projectEvents'
import { cn } from '../../lib/utils'
import { ProductionOverview } from './ProductionOverview'
import { PublicationDatePicker } from './PublicationDatePicker'
import { ReleasePackage, type ReleaseFill } from './ReleasePackage'
import { buildProductionOverview } from './productionOverviewModel'
import { saveProjectPublication } from './saveProjectPublication'
import { findThumbnailLibraryPrompt } from '@shared/libraryPromptLookup'

const field = 'w-full min-w-0 rounded-lg border border-border-soft bg-bg px-3 py-2.5 text-sm text-text placeholder:text-muted-2 focus:border-accent focus:outline-none'
const sectionTitle = 'font-display text-lg font-semibold tracking-tight text-ivory'
const formatDate = (value: string) => { const date = new Date(value); return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString('pt-BR') }

type Props = { project: Project; tracks: MusicTrack[]; cuts: ReactNode; onBack: () => void; onEdit: () => void; onDelete: () => void; onChange: (p: Project) => void }

export function ProductionCenter({project,tracks,cuts,onBack,onEdit,onDelete,onChange}: Props) {
  const api = getAtlasApi(), navigate = useNavigate(), [params] = useSearchParams()
  const ctx = useOptionalActiveProject()
  const {push,pushError} = useToast()
  const tab = productionTab(params.get('aba'))
  const [snapshot,setSnapshot] = useState<ProductionCenterSnapshot|null>(null)
  const [error,setError] = useState(false)
  const [busy,setBusy] = useState(false)
  const busyRef = useRef(false), seq = useRef(0)
  const mounted = useRef(true)
  const [flowId,setFlowId] = useState('')
  const [linkName,setLinkName] = useState(''), [linkUrl,setLinkUrl] = useState('')
  const [fill,setFill] = useState<ReleaseFill|null>(null)
  const [draftTitle,setDraftTitle] = useState('')
  const [thumbPromptBusy,setThumbPromptBusy] = useState(false)
  const [thumbPromptCopied,setThumbPromptCopied] = useState(false)
  const thumbPromptTimerRef = useRef<number | null>(null)
  useEffect(() => () => {
    if (thumbPromptTimerRef.current !== null) window.clearTimeout(thumbPromptTimerRef.current)
  }, [])
  const shouldSyncArtworks = tab === 'publication' || tab === 'materials'
  const refresh = useCallback(async () => {
    if(busyRef.current) return
    const run=++seq.current
    try {
      const result=await api.projects.productionGet(project.id, shouldSyncArtworks)
      if(mounted.current&&run===seq.current){setSnapshot(result);setError(false)}
    } catch { if(mounted.current&&run===seq.current)setError(true) }
  },[api,project.id,project.projectFolderPath,shouldSyncArtworks])
  useEffect(()=>{
    mounted.current=true
    void refresh()
    const focus=()=>void refresh()
    window.addEventListener('focus',focus)
    const timer=window.setInterval(focus,8000)
    return ()=>{mounted.current=false;++seq.current;window.removeEventListener('focus',focus);window.clearInterval(timer)}
  },[refresh])
  async function run<T>(task:()=>Promise<T>,success?:string):Promise<T|undefined>{
    if(busyRef.current)return
    busyRef.current=true;++seq.current;setBusy(true)
    try {
      const result=await task()
      if(mounted.current&&success)push(success,'success')
      return result
    }catch(e){if(mounted.current)pushError(e,'Não foi possível concluir a ação.');return undefined}
    finally {busyRef.current=false;if(mounted.current){setBusy(false);void refresh()}}
  }
  async function mutate(action:ProductionCenterAction,success?:string) {
    const s=await run(()=>api.projects.productionMutate(project.id,action),success)
    if(s&&mounted.current)setSnapshot(s)
    return Boolean(s)
  }
  function goTo(path:string){ctx?.openLipsyncProject(project.id);navigate(productionOrigin(path,project.id))}
  function go(next:ProductionTab){navigate(productionPath(project.id,next))}
  function goFlow(kind:'images'|'videos'|'references'='images'){if(snapshot?.flow){ctx?.openLipsyncProject(project.id);navigate(productionFlowPath(project.id,snapshot.flow.id,kind))}else go('flow')}
  const comfy=ctx?.comfyStatusFor(project.id)
  const cutCount=tracks.reduce((n,t)=>n+t.cuts.length,0)
  const data=snapshot?.data
  const flow=snapshot?.flow
  const editor=snapshot?.editors.find(e=>e.id===data?.editorProjectId) ?? (snapshot?.editors.length===1?snapshot.editors[0]:null)
  const overview = snapshot ? buildProductionOverview(project, tracks, snapshot, comfy) : null
  const duration = tracks.reduce((n,t)=>n+t.duration,0)

  async function importArtwork(kind:ProductionArtworkKind,paths?:string[]){
    const result=await run(async()=>{
      const files=paths??await api.dialog.selectImages({projectId:project.id,title:kind==='thumbnail'?'Selecionar thumbnails':'Selecionar capas SomVibe'})
      if(!files.length)return null
      return api.projects.productionImportArt(project.id,kind,files)
    })
    if(result&&mounted.current){setSnapshot(result);push('Biblioteca de artes atualizada.','success')}
  }
  async function openPath(path:string){try{await api.system.openPath(path)}catch(e){pushError(e,'Não foi possível abrir.')} }
  async function copy(value:string){try{await navigator.clipboard.writeText(value);push('Copiado.','success')}catch(e){pushError(e,'Não foi possível copiar.')} }
  async function copyThumbPromptFromLibrary() {
    if (thumbPromptBusy) return
    const quickApi = api.quickPrompts
    if (!quickApi?.list || !quickApi?.listTabs) {
      push('Biblioteca de prompts indisponível neste ambiente.', 'error')
      return
    }
    setThumbPromptBusy(true)
    try {
      const [localPrompts, tabs] = await Promise.all([
        quickApi.list({ projectId: project.id }),
        quickApi.listTabs(),
      ])
      let resolved = findThumbnailLibraryPrompt(localPrompts, tabs)
      if (!resolved && quickApi.listShared) {
        const shared = await quickApi.listShared().catch(() => null)
        if (shared?.items?.length) {
          resolved = findThumbnailLibraryPrompt(localPrompts, tabs, shared.items)
        }
      }
      if (!resolved) {
        push('Nenhum prompt de thumb encontrado na biblioteca de Prompts (aba "prompt Thumb").', 'error')
        return
      }
      await navigator.clipboard.writeText(resolved.text)
      if (mounted.current) {
        setThumbPromptCopied(true)
        if (thumbPromptTimerRef.current !== null) window.clearTimeout(thumbPromptTimerRef.current)
        thumbPromptTimerRef.current = window.setTimeout(() => {
          if (mounted.current) setThumbPromptCopied(false)
        }, 2200)
        push('Prompt de thumb copiado da biblioteca.', 'success')
      }
    } catch (e) {
      if (mounted.current) pushError(e, 'Não foi possível copiar o prompt de thumb.')
    } finally {
      if (mounted.current) setThumbPromptBusy(false)
    }
  }
  async function createEditor(){
    if(!project.channelId){push('Vincule o cantor em Editar projeto.','error');return}
    const created=await run(()=>api.editor.create({name:project.name,aspect:'16:9',channelId:project.channelId!,musicProjectId:project.id,musicTrackId:tracks.length===1?tracks[0]!.id:null}))
    if(created&&mounted.current)goTo('/editor/'+encodeURIComponent(created.id))
  }
  function openStage(next:ProductionTab) {
    if(next==='lipsync'){goTo(MUSIC_LIPSYNC_PATH);return}
    if(next==='flow'&&flow){goFlow();return}
    if(next==='editor'&&editor){goTo('/editor/'+encodeURIComponent(editor.id));return}
    go(next)
  }
  function renderArtworks(s:ProductionCenterSnapshot,compact:boolean) {
    return <>{(['thumbnail','cover'] as const).map(kind=>{
        const selected=kind==='thumbnail'?s.data.primaryThumbnailId:s.data.primaryCoverId
        const items=s.data.artworks.filter(a=>a.kind===kind).sort((a,b)=>Number(b.id===selected)-Number(a.id===selected))
        return <Card key={kind} className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2"><div><h2 className={sectionTitle}>{kind==='thumbnail'?'Thumbnails YouTube':'Capa SomVibe'}</h2><p className="mt-1 text-xs text-muted">{items.length} artes · {kind==='thumbnail'?'16:9 recomendado':'1:1 recomendado'}</p></div><Button disabled={busy} icon={<Upload className="h-4 w-4"/>} onClick={()=>void importArtwork(kind)}>Importar imagens</Button></div>
          <div onDragOver={e=>{e.preventDefault();e.dataTransfer.dropEffect='copy'}} onDrop={e=>{e.preventDefault();if(!busy){const files=Array.from(e.dataTransfer.files).map(f=>api.editor.pathForFile(f)).filter(Boolean);if(files.length)void importArtwork(kind,files)}}} className="rounded-xl border border-dashed border-border-soft bg-bg/60 p-3">
            {items.length?<div className={cn('grid gap-3',compact?'grid-cols-1 sm:grid-cols-2':kind==='thumbnail'?'sm:grid-cols-2 2xl:grid-cols-3':'grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5')}>{items.map(a=><div key={a.id} className={cn('min-w-0 overflow-hidden rounded-xl border bg-card',selected===a.id?'border-accent':'border-border-soft',compact&&selected===a.id&&'sm:col-span-2',compact&&kind==='cover'&&selected===a.id&&'mx-auto w-full max-w-[240px]')}>
              <div className={cn('relative flex items-center justify-center bg-bg',kind==='thumbnail'?'aspect-video':'aspect-square')}>{a.previewUrl?<img src={a.previewUrl} loading="lazy" decoding="async" alt={a.name} className="h-full w-full object-contain"/>:<span className="text-xs text-warning">{a.exists?'Sem prévia':'Arquivo não encontrado'}</span>}{selected===a.id&&<span className="absolute left-2 top-2 flex items-center gap-1 rounded-md bg-accent px-2 py-1 text-xs font-semibold text-on-accent"><Check className="h-3 w-3"/> Principal</span>}</div>
              <div className="space-y-2 p-3"><p title={a.name} className="truncate text-xs font-semibold text-text">{a.name}</p><p className="text-xs text-muted">{a.width} × {a.height} px</p><div className="flex flex-wrap items-center gap-1"><Button className="h-8 px-2 text-xs" variant="secondary" disabled={busy||selected===a.id||!a.exists} onClick={()=>void mutate({kind:'select_artwork',id:a.id},'Arte principal atualizada.')}> {selected===a.id?'Principal':'Definir principal'}</Button><Button variant="ghost" className="h-8 px-2" title="Abrir arquivo" aria-label="Abrir arquivo" disabled={!a.exists} onClick={()=>void openPath(a.filePath)} icon={<ExternalLink className="h-4 w-4"/>}/><Button variant="ghost" className="h-8 px-2" title="Remover da biblioteca (não apaga o arquivo)" aria-label="Remover da biblioteca" disabled={busy} onClick={()=>void mutate({kind:'remove_artwork',id:a.id},'Arte retirada da biblioteca. O arquivo foi preservado.')} icon={<Trash2 className="h-4 w-4"/>}/></div>
              {!compact&&kind==='thumbnail'&&project.scheduledVideoId&&selected===a.id&&a.exists&&<Button fullWidth variant="secondary" className="h-8 text-xs" disabled={busy} onClick={()=>void run(async()=>{const result=await api.videos.setThumbnail(project.scheduledVideoId!,a.filePath);if(!result)throw new Error('Publicação não encontrada.');notifyVideosChanged()},'Thumbnail aplicada ao cadastro da publicação.')}>Usar na publicação</Button>}</div>
            </div>)}</div>:<button className="flex w-full flex-col items-center justify-center gap-2 py-6 text-muted hover:text-text" disabled={busy} onClick={()=>void importArtwork(kind)}><Image className="h-8 w-8 text-muted-2"/><span className="text-sm font-medium">Arraste ou selecione imagens</span><span className="text-xs">PNG, JPG ou WebP · até 30 por vez</span></button>}
          </div>
          {project.projectFolderPath&&<p className="text-xs text-muted">Importação automática: salve <strong className="font-medium text-text">{kind==='thumbnail'?'thumb':'somvibe'}</strong> (PNG, JPG ou WebP) na pasta do projeto.</p>}
          {compact&&kind==='thumbnail'&&selected&&<p className="text-xs text-muted">A thumbnail principal será aplicada ao cadastro ao salvar no calendário.</p>}
          {compact&&kind==='thumbnail'&&!selected&&project.scheduledVideoThumbnailDataUrl&&<div className="space-y-2"><p className="text-xs text-muted">Thumbnail atualmente no calendário</p><img className="aspect-video w-full rounded-lg object-contain" src={project.scheduledVideoThumbnailDataUrl} alt="Thumbnail atual da publicação"/></div>}
          {kind==='cover'&&<Button variant="secondary" onClick={()=>goTo(MUSIC_COVERS_PATH)}>Abrir ferramenta de capas</Button>}
        </Card>
      })}</>
  }
  return <div className={cn("production-workspace space-y-5",tab!=='overview'&&"production-workspace-detail")}>
    <header>
      <nav aria-label="Localização no projeto" className="flex flex-wrap items-center gap-2 text-xs">
        <button type="button" onClick={onBack} className="inline-flex items-center gap-2 text-muted hover:text-text"><ArrowLeft className="h-4 w-4" aria-hidden/>Projetos</button>
        {tab!=='overview'&&<><span aria-hidden className="text-muted-2">/</span><button type="button" onClick={()=>go('overview')} className="text-muted hover:text-text">Visão geral</button><span aria-hidden className="text-muted-2">/</span><span aria-current="page" className="font-medium text-text">{PRODUCTION_TABS.find(t=>t.id===tab)?.label}</span></>}
      </nav>
      <div className="production-header">
        <div className="min-w-0 flex-1">
          <h1>{project.name}</h1>
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted">
            <span className="font-medium text-text">{project.channelName||project.scheduledVideoChannelName||'Sem cantor vinculado'}</span>
            <span aria-hidden className="text-muted-2">·</span>
            <span>{tracks.length} {tracks.length===1?'faixa':'faixas'}</span>
            {duration>0&&<><span aria-hidden className="text-muted-2">·</span><span>{formatTimecode(duration).split('.')[0]} de áudio</span></>}
          </div>
          {project.description&&<p className="mt-2 max-w-2xl truncate text-xs text-muted" title={project.description}>{project.description}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {project.folderExists&&tab!=='files'&&<Button variant="ghost" icon={<FolderOpen className="h-4 w-4"/>} onClick={()=>void run(()=>api.projects.openFolder(project.id))}>Abrir pasta</Button>}
          <Button variant="secondary" icon={<Pencil className="h-4 w-4"/>} onClick={onEdit}>Editar projeto</Button>
        </div>
      </div>
    </header>
    {error&&<div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-warning/30 bg-card p-3 text-sm text-warning">Não foi possível atualizar os dados da central.<Button variant="secondary" onClick={()=>void refresh()} icon={<RefreshCw className="h-4 w-4"/>}>Tentar novamente</Button></div>}
    {busy&&<p role="status" className="flex items-center gap-2 text-xs text-muted"><Loader2 className="h-3.5 w-3.5 animate-spin text-accent"/> Salvando no projeto...</p>}
    {tab==='cuts' ? cuts : tab==='files' ? <div className="max-w-3xl space-y-5">
      <ProjectFolderPanel project={project} onChange={onChange}/>
      <Card className="flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0"><h2 className="text-sm font-semibold text-text">Remover projeto</h2><p className="mt-1 text-xs text-muted">Remove o cadastro do Atlas sem apagar os arquivos físicos.</p></div>
        <Button variant="danger" icon={<Trash2 className="h-4 w-4"/>} onClick={onDelete}>Remover projeto</Button>
      </Card>
    </div> : !snapshot ? <Card className="flex items-center gap-3 p-8 text-muted"><Loader2 className={cn('h-5 w-5',!error&&'animate-spin')}/>{error?'Dados indisponíveis.':'Carregando central...'}</Card> :
    tab==='overview'&&overview ? <ProductionOverview model={overview} project={project} open={openStage} go={go}/> : tab==='lipsync' ? <Card className="space-y-5">
      <div className="flex items-start gap-3"><AudioLines className="h-7 w-7 shrink-0 text-accent"/><div><h2 className={sectionTitle}>LipSync de {project.name}</h2><p className="mt-1 text-sm text-muted">{cutCount} cortes · {snapshot.lipsyncCount} referências · {comfy?.total?comfy.done+' de '+comfy.total+' tarefas':'Nenhuma fila ativa'}</p></div></div>
      <Button onClick={()=>goTo(MUSIC_LIPSYNC_PATH)} icon={<ArrowRight className="h-4 w-4"/>}>Abrir LipSync</Button>
    </Card> : tab==='flow' ? <Card className="space-y-5">
      <div className="flex items-start gap-3"><Images className="h-7 w-7 shrink-0 text-accent"/><div><h2 className={sectionTitle}>Atlas Flow</h2><p className="mt-1 text-sm text-muted">{flow?flow.name:'Vincule a produção de imagens e vídeos desta música.'}</p></div></div>
      {flow?<><div className="grid grid-cols-2 gap-3 sm:grid-cols-4">{[['Cenas',flow.total],['Concluídas',flow.completed],['Na fila / gerando',flow.active],['Falhas',flow.failed]].map(([label,value])=><div key={label} className="rounded-xl border border-border-soft bg-bg p-4"><span className="block text-xs text-muted">{label}</span><span className="mt-1 block font-display text-2xl tabular-nums text-ivory">{value}</span></div>)}</div>{flow.paused&&<p className="text-sm text-warning">O projeto Flow está pausado.</p>}<div className="flex flex-wrap gap-2"><Button onClick={()=>goFlow('images')}>Imagens · {flow.images}</Button><Button variant="secondary" onClick={()=>goFlow('videos')}>Vídeos · {flow.videos}</Button><Button variant="secondary" onClick={()=>goFlow('references')}>Referências</Button></div></>:
      <div className="max-w-xl space-y-3"><label className="block text-sm font-medium text-text" htmlFor="production-flow-select">Projeto existente</label><select id="production-flow-select" className={field} value={flowId} onChange={e=>setFlowId(e.target.value)}><option value="">Selecionar projeto do Atlas Flow</option>{snapshot.flowCandidates.map(f=><option key={f.id} value={f.id} disabled={!f.compatible}>{f.name}{f.channelName?' · '+f.channelName:''}{f.folder?' · '+f.folder:''}{!f.compatible?' (já vinculado / outro cantor)':''}</option>)}</select><div className="flex flex-wrap gap-2"><Button disabled={!flowId||busy} onClick={()=>void mutate({kind:'link_flow',flowProjectId:flowId},'Atlas Flow vinculado.')}>Vincular projeto</Button><Button variant="secondary" disabled={busy} onClick={()=>void run(()=>api.projects.productionCreateFlow(project.id),'Projeto Atlas Flow criado.').then(s=>{if(s&&mounted.current)setSnapshot(s)})} icon={<Plus className="h-4 w-4"/>}>Criar projeto no Flow</Button></div><p className="text-xs text-muted">O vínculo preserva as cenas, referências e a fila existentes. Nenhuma geração é iniciada aqui.</p></div>}
    </Card> : tab==='editor' ? <Card className="space-y-4">
      <div className="flex items-center justify-between gap-3"><h2 className={sectionTitle}>Montagens do projeto</h2>{!snapshot.editors.length&&<Button disabled={busy} onClick={()=>void createEditor()} icon={<Plus className="h-4 w-4"/>}>Criar montagem</Button>}</div>
      {!snapshot.editors.length?<p className="text-sm text-muted">Crie uma montagem para esta música ou abra o Editor para vincular uma montagem existente.{!project.channelId?' Primeiro vincule o cantor em Editar projeto.':''}</p>:snapshot.editors.map(e=><div key={e.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-border-soft bg-bg p-4"><Clapperboard className="h-5 w-5 text-accent"/><div className="min-w-0 flex-1"><p className="truncate font-semibold text-text">{e.name}</p><p className="text-xs text-muted">Revisão {e.timelineVersion} · {e.exported?'Exportado':'Em edição'} · {formatDate(e.updatedAt)}</p></div><Button variant="ghost" disabled={busy||data?.editorProjectId===e.id} onClick={()=>void mutate({kind:'choose_editor',editorProjectId:e.id},'Montagem principal selecionada.')} icon={<Star className="h-4 w-4"/>}>{data?.editorProjectId===e.id?'Principal':'Definir principal'}</Button><Button onClick={()=>goTo('/editor/'+encodeURIComponent(e.id))}>Abrir editor</Button></div>)}
      <Button variant="secondary" onClick={()=>navigate('/editor')}>Todas as montagens</Button>
    </Card> : tab==='materials' ? <div className="space-y-5">{renderArtworks(snapshot,false)}
    </div> : tab==='conversations' ? <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(300px,0.85fr)]">
      <Card className="space-y-4">
        <h2 className={sectionTitle}>Conversas externas</h2>
        <form className="space-y-3" onSubmit={e=>{e.preventDefault();void mutate({kind:'add_conversation',name:linkName,url:linkUrl,provider:''},'Conversa vinculada.').then(ok=>{if(ok){setLinkName('');setLinkUrl('')}})}}>
          <label className="block text-xs text-muted">Nome da conversa<input className={cn(field,'mt-1')} value={linkName} onChange={e=>setLinkName(e.target.value)} required placeholder="Ex.: Direção criativa e títulos" maxLength={180}/></label>
          <label className="block text-xs text-muted">Link da conversa<input className={cn(field,'mt-1')} value={linkUrl} onChange={e=>setLinkUrl(e.target.value)} required type="url" placeholder="https://chatgpt.com/c/..." maxLength={4096}/></label>
          <Button type="submit" disabled={busy||!linkName.trim()||!linkUrl.trim()} icon={<Link2 className="h-4 w-4"/>}>Vincular conversa</Button>
        </form>
        <p className="text-xs leading-relaxed text-muted">O Atlas guarda apenas o link. A conversa é aberta no seu navegador, na conta original.</p>
        {snapshot.data.conversationLinks.map(c=><div key={c.id} className="flex items-center gap-2 rounded-xl border border-border-soft bg-bg p-3"><Link2 className="h-5 w-5 shrink-0 text-accent"/><div className="min-w-0 flex-1"><button className="block max-w-full truncate text-left text-sm font-semibold text-text hover:text-accent" onClick={()=>void openPath(c.url)}>{c.name}</button><span className="text-xs text-muted">{c.provider} · {formatDate(c.createdAt)}</span></div><Button variant="ghost" className="px-2" title="Copiar link" aria-label="Copiar link" onClick={()=>void copy(c.url)} icon={<Copy className="h-4 w-4"/>}/><Button variant="ghost" className="px-2" title="Abrir conversa" aria-label="Abrir conversa" onClick={()=>void openPath(c.url)} icon={<ExternalLink className="h-4 w-4"/>}/><Button variant="ghost" className="px-2" title="Desvincular conversa" aria-label="Desvincular conversa" disabled={busy} onClick={()=>void mutate({kind:'remove_conversation',id:c.id},'Link removido.') } icon={<Trash2 className="h-4 w-4"/>}/></div>)}
      </Card>
      <Card className="space-y-3"><h2 className={sectionTitle}>IA do Atlas</h2><p className="text-sm text-muted">Conversas salvas com o contexto desta produção.</p><Button disabled={busy} icon={<Plus className="h-4 w-4"/>} onClick={()=>void run(()=>api.chat.createConversation({title:project.name+' · Produção',projectId:project.id,useProjectContext:true})).then(c=>{if(c&&mounted.current)openAtlasChat({projectId:project.id,conversationId:c.id})})}>Nova conversa</Button>{snapshot.conversations.map(c=><button type="button" key={c.id} className="flex w-full items-center gap-3 rounded-xl border border-border-soft bg-bg p-3 text-left hover:bg-hover" onClick={()=>openAtlasChat({projectId:project.id,conversationId:c.id})}><MessageSquare className="h-5 w-5 shrink-0 text-accent"/><span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold text-text">{c.title}</span><span className="text-xs text-muted">{formatDate(c.updatedAt)}</span></span><ArrowRight className="h-4 w-4 text-muted"/></button>)}</Card>
    </div> : <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(320px,0.65fr)]">
      <div className="min-w-0 space-y-5">
      <ReleasePackage key={'release-'+project.id} projectId={project.id} title={draftTitle} onSnapshot={s=>{++seq.current;setSnapshot(s)}} onUse={next=>{setFill({...next});push('Campos preenchidos. Confira e salve a publicação.','success')}}/>
      <PublicationDraft key={project.id} fill={fill} onTitle={setDraftTitle} initial={snapshot.data.publication} project={project} busy={busy} onOpenFolder={()=>void run(()=>api.projects.openFolder(project.id))} onManageFolder={()=>go('files')} onSave={d=>mutate({kind:'save_publication',publication:d},'Rascunho salvo.')} onCopy={copy} onApply={async (d,date)=>{
        const saved=await run(()=>saveProjectPublication(api,project.id,d,date,()=>{notifyVideosChanged();notifyProjectsChanged()}),'Publicação salva no calendário do Atlas.')
        if(saved&&mounted.current)setSnapshot(saved)
        return Boolean(saved)
      }}/>
      </div>
      <aside className="min-w-0 space-y-4">
        {renderArtworks(snapshot,true)}
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" disabled={!project.channelId&&!project.scheduledVideoChannelId} icon={<CalendarDays className="h-4 w-4"/>} onClick={()=>{
            const channelId=project.scheduledVideoChannelId||project.channelId
            if(channelId){
              const path=channelCalendarPath(channelId,project.scheduledVideoStatus==='publicado'?'publicados':undefined)
              goTo(path+(project.scheduledDate?(path.includes('?')?'&':'?')+'data='+encodeURIComponent(project.scheduledDate):''))
            }
          }}>Abrir calendário</Button>
          <Button variant="secondary" icon={<Clapperboard className="h-4 w-4"/>} onClick={()=>goTo('/shorts?projectId='+encodeURIComponent(project.id))}>Abrir Shorts Studio</Button>
          <Button
            variant="secondary"
            disabled={thumbPromptBusy}
            title="Copia o prompt de thumbnail direto da biblioteca de Prompts"
            icon={
              thumbPromptBusy ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden/>
              ) : thumbPromptCopied ? (
                <Check className="h-4 w-4 text-success" aria-hidden/>
              ) : (
                <Copy className="h-4 w-4" aria-hidden/>
              )
            }
            onClick={() => void copyThumbPromptFromLibrary()}
          >
            {thumbPromptCopied ? 'Prompt thumb copiado' : 'Copiar prompt thumb'}
          </Button>
        </div>
      </aside>
    </div>}
  </div>
}

function PublicationDraft({fill,onTitle,initial,project,busy,onOpenFolder,onManageFolder,onSave,onCopy,onApply}:{fill:ReleaseFill|null;onTitle:(title:string)=>void;initial:ProductionPublicationDraft;project:Project;busy:boolean;onOpenFolder:()=>void;onManageFolder:()=>void;onSave:(d:ProductionPublicationDraft)=>Promise<boolean>;onCopy:(value:string)=>Promise<void>;onApply:(d:ProductionPublicationDraft,date:string)=>Promise<boolean>}) {
  const syncedTitle=initial.title||project.scheduledVideoTitle||''
  const syncedDescription=initial.description||project.scheduledVideoDescription||''
  const [draft,setDraft]=useState(()=>({...initial,title:syncedTitle,description:syncedDescription}))
  const [dirty,setDirty]=useState(false)
  const storedDate=project.scheduledDate||''
  const [date,setDate]=useState(storedDate)
  const lastStoredDate=useRef(storedDate)
  useEffect(()=>{
    const previous=lastStoredDate.current
    lastStoredDate.current=storedDate
    setDate(value=>value===previous?storedDate:value)
  },[storedDate])
  useEffect(()=>{
    if(dirty)return
    setDraft(prev=>
      prev.title===syncedTitle&&prev.description===syncedDescription&&prev.tags===initial.tags&&prev.notes===initial.notes
        ? prev
        : {...initial,title:syncedTitle,description:syncedDescription},
    )
  },[dirty,initial,syncedDescription,syncedTitle])
  const dateDirty=date!==storedDate
  const canSchedule=Boolean(project.channelId||project.scheduledVideoId)
  const current=useRef(draft);current.current=draft
  useEffect(()=>onTitle(draft.title),[draft.title,onTitle])
  const lastFill=useRef(fill)
  useEffect(()=>{
    if(!fill||fill===lastFill.current)return
    lastFill.current=fill
    setDraft(d=>({...d,...fill}));setDirty(true)
  },[fill])
  function change(key:keyof ProductionPublicationDraft,value:string){setDraft(d=>({...d,[key]:value}));setDirty(true)}
  return <Card className="space-y-4"><div className="flex items-center justify-between gap-2"><h2 className={sectionTitle}>Dados da publicação</h2><span className={cn('text-xs',dirty||dateDirty?'text-warning':'text-muted')}>{dirty||dateDirty?'Alterações não salvas':project.scheduledVideoId?'No calendário':'Rascunho local'}</span></div>
    <div className="grid gap-3 border-b border-border-soft pb-4 sm:grid-cols-2">
      <PublicationDatePicker
        label="Data de publicação"
        value={date}
        onChange={setDate}
        channelId={project.scheduledVideoChannelId || project.channelId}
        channelName={project.scheduledVideoChannelName || project.channelName}
        currentVideoId={project.scheduledVideoId}
        currentProjectId={project.id}
        disabled={busy}
      />
      <div className="min-w-0"><p className="text-sm font-medium text-text">Canal</p><p className="mt-2 truncate text-sm text-muted">{project.scheduledVideoChannelName||project.channelName||'Sem cantor vinculado'}</p>{project.scheduledVideoStatus==='publicado'&&<p className="mt-1 text-xs text-success">Publicado</p>}</div>
      {!canSchedule&&<p className="text-xs text-warning sm:col-span-2">Vincule um cantor em Editar projeto para cadastrar a data no calendário.</p>}
    </div>
    <div className="space-y-1.5 border-b border-border-soft pb-4" aria-label="Pasta do projeto" role="group">
      <p className="text-sm font-medium text-text">Pasta do projeto</p>
      {project.projectFolderPath ? <>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" aria-label="Abrir pasta do projeto" title={project.projectFolderPath} disabled={busy||project.folderExists===false} onClick={onOpenFolder} className="flex min-w-0 flex-1 basis-48 items-start gap-2 rounded-lg border border-border-soft bg-bg px-3 py-2.5 text-left text-sm text-text hover:text-accent hover:underline disabled:cursor-not-allowed disabled:text-muted disabled:no-underline">
            <FolderOpen className="mt-0.5 h-4 w-4 shrink-0" aria-hidden/>
            <span className="min-w-0 break-all">{project.projectFolderPath}</span>
          </button>
          <Button variant="secondary" className="h-9 px-3 text-xs" icon={<Copy className="h-3.5 w-3.5" aria-hidden/>} onClick={()=>void onCopy(project.projectFolderPath!)}>Copiar caminho</Button>
        </div>
        {project.folderExists===false&&<div className="flex flex-wrap items-center gap-2"><p className="text-xs text-warning">A pasta vinculada não foi encontrada no disco.</p><Button variant="ghost" className="h-8 px-2 text-xs" onClick={onManageFolder}>Ver vínculo da pasta</Button></div>}
      </> : <div className="flex flex-wrap items-center gap-2"><p className="text-sm text-muted">Nenhuma pasta vinculada.</p><Button variant="secondary" className="h-9 px-3 text-xs" onClick={onManageFolder}>Vincular pasta</Button></div>}
    </div>
    {([{key:'title',label:'Título do vídeo',rows:1,max:250},{key:'description',label:'Descrição e links',rows:9,max:30000},{key:'tags',label:'Tags',rows:3,max:5000},{key:'notes',label:'Notas da produção',rows:3,max:20000}] as const).map(f=><div key={f.key} className="space-y-1.5"><div className="flex items-center justify-between"><label className="text-sm font-medium text-text" htmlFor={'production-'+f.key}>{f.label}</label><Button variant="ghost" className="h-7 px-2 text-xs" disabled={!draft[f.key]} onClick={()=>void onCopy(draft[f.key])} icon={<Copy className="h-3.5 w-3.5"/>}>Copiar</Button></div><textarea id={'production-'+f.key} className={cn(field,'resize-y')} rows={f.rows} maxLength={f.max} value={draft[f.key]} onChange={e=>change(f.key,e.target.value)}/></div>)}
    <div className="flex flex-wrap gap-2">
      <Button disabled={busy||!canSchedule||!parseDateKey(date)||!draft.title.trim()} icon={<CalendarDays className="h-4 w-4"/>} onClick={()=>{const saved=current.current;void onApply(saved,date).then(ok=>{if(ok&&current.current===saved)setDirty(false)})}}>Salvar publicação</Button>
      <Button variant="secondary" disabled={busy} onClick={()=>{const saved=current.current;void onSave(saved).then(ok=>{if(ok&&current.current===saved)setDirty(false)})}}>Salvar rascunho</Button>
    </div>
    <p className="text-xs text-muted">Salvar publicação atualiza a data, os textos e a thumbnail principal no calendário do Atlas. Não publica no YouTube. Salvar rascunho guarda apenas os textos.</p>
  </Card>
}
