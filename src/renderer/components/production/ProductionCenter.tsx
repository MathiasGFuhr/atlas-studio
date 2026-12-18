import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { type LucideIcon, ArrowRight, AudioLines, CalendarDays, Check, Clapperboard, Copy, ExternalLink, FolderOpen, Image, Images, Link2, Loader2, MessageSquare, Music2, Pencil, Plus, RefreshCw, Scissors, Star, Trash2, Upload } from 'lucide-react'
import type { Project } from '@shared/types'
import type { MusicTrack } from '@shared/musicAnalysis'
import { formatTimecode } from '@shared/musicAnalysis'
import { MUSIC_COVERS_PATH, MUSIC_LIPSYNC_PATH } from '@shared/workspaceCapabilities'
import { productionPath, productionOrigin, productionTab, productionFlowPath, type ProductionCenterSnapshot, type ProductionCenterAction, type ProductionArtworkKind, type ProductionPublicationDraft, type ProductionTab } from '@shared/productionCenter'
import { Button } from '../Button'
import { Card } from '../Card'
import { ProjectFolderPanel } from '../ProjectFolderPanel'
import { getAtlasApi } from '../../lib/api'
import { useToast } from '../Toast'
import { useOptionalActiveProject } from '../../hooks/useActiveProject'
import { openAtlasChat } from '../../lib/chatEvents'
import { notifyVideosChanged } from '../../lib/videoEvents'
import { cn } from '../../lib/utils'

const field = 'w-full min-w-0 rounded-lg border border-border-soft bg-bg px-3 py-2.5 text-sm text-text placeholder:text-muted-2 focus:border-accent focus:outline-none'
const sectionTitle = 'font-display text-lg font-semibold tracking-tight text-ivory'
const formatDate = (value: string) => { const date = new Date(value); return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString('pt-BR') }

type Props = { project: Project; tracks: MusicTrack[]; cuts: ReactNode; publication: ReactNode; onEdit: () => void; onDelete: () => void; onChange: (p: Project) => void }

export function ProductionCenter({project,tracks,cuts,publication,onEdit,onDelete,onChange}: Props) {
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
  const refresh = useCallback(async () => {
    if(busyRef.current) return
    const run=++seq.current
    try {
      const result=await api.projects.productionGet(project.id)
      if(mounted.current&&run===seq.current){setSnapshot(result);setError(false)}
    } catch { if(mounted.current&&run===seq.current)setError(true) }
  },[api,project.id])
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
  const thumb=data?.artworks.find(a=>a.id===data.primaryThumbnailId&&a.exists)
  const cover=data?.artworks.find(a=>a.id===data.primaryCoverId&&a.exists)
  const flow=snapshot?.flow
  const artworkCount=data?.artworks.length??0
  const conversationCount=(data?.conversationLinks.length??0)+(snapshot?.conversations.length??0)
  const editor=snapshot?.editors.find(e=>e.id===data?.editorProjectId) ?? (snapshot?.editors.length===1?snapshot.editors[0]:null)
  const next= !tracks.length ? {tab:'cuts' as const,label:'Importar a música'} : !cutCount ? {tab:'cuts' as const,label:'Preparar os cortes'} : !flow ? {tab:'flow' as const,label:'Vincular o Atlas Flow'} : !editor ? {tab:'editor' as const,label:'Preparar a montagem'} : !thumb || !cover ? {tab:'materials' as const,label:'Organizar as artes'} : {tab:'publication' as const,label:'Preparar a publicação'}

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
  async function createEditor(){
    if(!project.channelId){push('Vincule o cantor em Editar projeto.','error');return}
    const created=await run(()=>api.editor.create({name:project.name,aspect:'16:9',channelId:project.channelId!,musicProjectId:project.id,musicTrackId:tracks.length===1?tracks[0]!.id:null}))
    if(created&&mounted.current)goTo('/editor/'+encodeURIComponent(created.id))
  }
  const stageRows:{tab:ProductionTab;icon:LucideIcon;title:string;detail:string;status:string;ready:boolean;open:()=>void}[]=[
    {tab:'cuts',icon:Scissors,title:'Cortes',detail:tracks.length?tracks.length+' faixa(s) · '+cutCount+' cortes':'Importe o áudio e prepare os trechos',status:cutCount?'Preparados':'A preparar',ready:cutCount>0,open:()=>go('cuts')},
    {tab:'lipsync',icon:AudioLines,title:'LipSync',detail:comfy?.total?comfy.done+' de '+comfy.total+' tarefas':(snapshot?.lipsyncCount??0)+' referências registradas',status:comfy?.active?'Em produção':comfy?.hasError?'Revisar':comfy?.total&&comfy.done===comfy.total?'Concluído':'Abrir',ready:Boolean(comfy?.total&&comfy.done===comfy.total),open:()=>goTo(MUSIC_LIPSYNC_PATH)},
    {tab:'flow',icon:Images,title:'Atlas Flow',detail:flow?flow.completed+' concluídas · '+flow.total+' cenas':'Vincule imagens, vídeos e referências',status:flow?.paused?'Pausado':flow?.failed?'Revisar':flow?.active?'Em produção':flow?'Vinculado':'Vincular',ready:Boolean(flow?.total&&flow.completed===flow.total),open:()=>flow?goFlow():go('flow')},
    {tab:'editor',icon:Clapperboard,title:'Editor',detail:editor?editor.name:'Monte o videoclipe na timeline',status:editor?.exported?'Exportado':editor?'Em edição':'A preparar',ready:Boolean(editor?.exported),open:()=>editor?goTo('/editor/'+encodeURIComponent(editor.id)):go('editor')},
    {tab:'materials',icon:Image,title:'Materiais',detail:artworkCount+' artes · '+(thumb?'thumb ✓':'thumb pendente')+' · '+(cover?'capa ✓':'capa pendente'),status:thumb&&cover?'Prontos':'A preparar',ready:Boolean(thumb&&cover),open:()=>go('materials')},
    {tab:'publication',icon:CalendarDays,title:'Publicação',detail:project.scheduledDate?'Calendário · '+project.scheduledDate:'Título, descrição, capa e Shorts',status:project.scheduledVideoStatus==='publicado'?'Publicado':project.scheduledDate?'No calendário':'A preparar',ready:project.scheduledVideoStatus==='publicado',open:()=>go('publication')},
  ]
  return <div className="mx-auto max-w-[1440px] space-y-5">
    <header className="flex flex-wrap items-start justify-between gap-4">
      <div className="min-w-0">
        <p className="mb-1 flex items-center gap-2 text-xs font-medium text-muted"><Music2 className="h-3.5 w-3.5 text-accent"/> {project.channelName||'Sem cantor vinculado'} <span className="text-muted-2">/</span> Central de produção</p>
        <h1 className="break-words font-display text-3xl font-semibold tracking-[-0.045em] text-ivory sm:text-4xl">{project.name}</h1>
        {project.description&&<p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted">{project.description}</p>}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {project.folderExists&&<Button variant="secondary" icon={<FolderOpen className="h-4 w-4"/>} onClick={()=>void run(()=>api.projects.openFolder(project.id))}>Pasta</Button>}
        <Button variant="secondary" icon={<Pencil className="h-4 w-4"/>} onClick={onEdit}>Editar projeto</Button>
        <Button icon={<MessageSquare className="h-4 w-4"/>} onClick={()=>go('conversations')}>Conversas IA{conversationCount?' · '+conversationCount:''}</Button>
      </div>
    </header>
    {error&&<div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-warning/30 bg-card p-3 text-sm text-warning">Não foi possível atualizar os dados da central.<Button variant="secondary" onClick={()=>void refresh()} icon={<RefreshCw className="h-4 w-4"/>}>Tentar novamente</Button></div>}
    {busy&&<p role="status" className="flex items-center gap-2 text-xs text-muted"><Loader2 className="h-3.5 w-3.5 animate-spin text-accent"/> Salvando no projeto...</p>}
    {tab==='cuts' ? cuts : !snapshot ? <Card className="flex items-center gap-3 p-8 text-muted"><Loader2 className={cn('h-5 w-5',!error&&'animate-spin')}/>{error?'Dados indisponíveis.':'Carregando central...'}</Card> :
    tab==='overview' ? <div className="grid gap-5 xl:grid-cols-[minmax(0,1.65fr)_minmax(300px,1fr)]">
      <div className="min-w-0 space-y-5">
        <Card padding="sm" className="overflow-hidden">
          <div className="grid items-stretch gap-4 sm:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
            <div className="relative flex aspect-video items-center justify-center overflow-hidden rounded-xl border border-border-soft bg-bg">
              {thumb?.previewUrl||project.scheduledVideoThumbnailDataUrl?<img className="h-full w-full object-contain" alt="Thumbnail principal" src={thumb?.previewUrl||project.scheduledVideoThumbnailDataUrl||''}/>:<div className="flex flex-col items-center gap-2 text-muted-2"><Music2 className="h-10 w-10"/><span className="text-xs">Sem thumbnail principal</span></div>}
            </div>
            <div className="flex min-w-0 flex-col justify-center gap-3 p-2 sm:py-4 sm:pr-4">
              <span className="text-xs font-semibold uppercase tracking-wider text-accent">Próxima etapa sugerida</span>
              <h2 className="font-display text-xl font-semibold leading-snug text-ivory">{next.label}</h2>
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
                <span>{tracks.length} faixa(s)</span><span>{cutCount} cortes</span><span>{formatTimecode(tracks.reduce((n,t)=>n+t.duration,0))} de áudio</span>
              </div>
              <Button className="self-start" onClick={()=>go(next.tab)} icon={<ArrowRight className="h-4 w-4"/>}>Continuar produção</Button>
            </div>
          </div>
        </Card>
        <section className="space-y-3">
          <h2 className={sectionTitle}>Fluxo de produção</h2>
          <div className="overflow-hidden rounded-xl border border-border-soft bg-card">
            {stageRows.map(({tab,icon:Icon,title,detail,status,ready,open},i)=><button key={tab} type="button" onClick={open} className={cn('flex w-full items-center gap-3 px-4 py-4 text-left transition-colors hover:bg-hover focus-visible:outline focus-visible:outline-accent',i>0&&'border-t border-border-soft')}>
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-border-soft bg-elevated text-accent"><Icon className="h-5 w-5"/></span>
              <span className="min-w-0 flex-1"><span className="block text-sm font-semibold text-ivory">{title}</span><span className="block truncate text-xs text-muted">{detail}</span></span>
              <span className={cn('flex shrink-0 items-center gap-1 text-xs font-medium',ready?'text-success':'text-muted')}>{ready&&<Check className="h-3.5 w-3.5"/>}{status}</span>
              <ArrowRight className="h-4 w-4 shrink-0 text-muted-2"/>
            </button>)}
          </div>
        </section>
      </div>
      <aside className="space-y-4">
        <Card className="space-y-3">
          <div className="flex items-center justify-between"><h2 className={sectionTitle}>Artes principais</h2><button className="text-xs font-medium text-accent hover:underline" onClick={()=>go('materials')}>Gerenciar</button></div>
          <div className="grid grid-cols-[minmax(0,1.77fr)_minmax(0,1fr)] gap-3">
            {([{a:thumb,label:'YouTube'},{a:cover,label:'SomVibe'}]).map(({a,label})=><button key={label} onClick={()=>go('materials')} className="min-w-0 text-left"><div className={cn('flex items-center justify-center overflow-hidden rounded-lg border border-border-soft bg-bg',label==='YouTube'?'aspect-video':'aspect-square')}>{a?.previewUrl?<img src={a.previewUrl} alt={label} className="h-full w-full object-contain"/>:<Image className="h-6 w-6 text-muted-2"/>}</div><span className="mt-2 block text-xs font-medium text-text">{label}</span><span className="block text-xs text-muted">{a?'Selecionada':'Pendente'}</span></button>)}
          </div>
        </Card>
        <Card className="space-y-3">
          <div className="flex items-center justify-between gap-2"><h2 className={sectionTitle}>Conversas IA</h2><span className="text-xs text-muted">{conversationCount}</span></div>
          {data?.conversationLinks.slice(-3).reverse().map(c=><button key={c.id} onClick={()=>void openPath(c.url)} className="flex w-full min-w-0 items-center gap-2 rounded-lg border border-border-soft px-3 py-2.5 text-left hover:bg-hover"><Link2 className="h-4 w-4 shrink-0 text-accent"/><span className="min-w-0 flex-1 truncate text-sm text-text">{c.name}</span><ExternalLink className="h-3.5 w-3.5 text-muted"/></button>)}
          {!conversationCount&&<p className="text-sm text-muted">Guarde a conversa usada para criar a música, prompts e títulos.</p>}
          <Button variant="secondary" fullWidth onClick={()=>go('conversations')} icon={<Plus className="h-4 w-4"/>}>Gerenciar conversas</Button>
        </Card>
        {publication}
        <ProjectFolderPanel project={project} onChange={onChange}/>
        <Button variant="ghost" className="text-xs" icon={<Trash2 className="h-3.5 w-3.5"/>} onClick={onDelete}>Remover projeto</Button>
      </aside>
    </div> : tab==='lipsync' ? <Card className="space-y-5">
      <div className="flex items-start gap-3"><AudioLines className="h-7 w-7 shrink-0 text-accent"/><div><h2 className={sectionTitle}>LipSync de {project.name}</h2><p className="mt-1 text-sm text-muted">{cutCount} cortes · {snapshot.lipsyncCount} referências · {comfy?.total?comfy.done+' de '+comfy.total+' tarefas':'Nenhuma fila ativa'}</p></div></div>
      <Button onClick={()=>goTo(MUSIC_LIPSYNC_PATH)} icon={<ArrowRight className="h-4 w-4"/>}>Abrir LipSync</Button>
    </Card> : tab==='flow' ? <Card className="space-y-5">
      <div className="flex items-start gap-3"><Images className="h-7 w-7 shrink-0 text-accent"/><div><h2 className={sectionTitle}>Atlas Flow</h2><p className="mt-1 text-sm text-muted">{flow?flow.name:'Vincule a produção de imagens e vídeos desta música.'}</p></div></div>
      {flow?<><div className="grid grid-cols-2 gap-3 sm:grid-cols-4">{[['Cenas',flow.total],['Concluídas',flow.completed],['Na fila / gerando',flow.active],['Falhas',flow.failed]].map(([label,value])=><div key={label} className="rounded-xl border border-border-soft bg-bg p-4"><span className="block text-xs text-muted">{label}</span><span className="mt-1 block font-display text-2xl tabular-nums text-ivory">{value}</span></div>)}</div>{flow.paused&&<p className="text-sm text-warning">O projeto Flow está pausado.</p>}<div className="flex flex-wrap gap-2"><Button onClick={()=>goFlow('images')}>Imagens · {flow.images}</Button><Button variant="secondary" onClick={()=>goFlow('videos')}>Vídeos · {flow.videos}</Button><Button variant="secondary" onClick={()=>goFlow('references')}>Referências</Button></div></>:
      <div className="max-w-xl space-y-3"><label className="block text-sm font-medium text-text" htmlFor="production-flow-select">Projeto existente</label><select id="production-flow-select" className={field} value={flowId} onChange={e=>setFlowId(e.target.value)}><option value="">Selecionar projeto do Atlas Flow</option>{snapshot.flowCandidates.map(f=><option key={f.id} value={f.id} disabled={!f.compatible}>{f.name}{f.channelName?' · '+f.channelName:''}{f.folder?' · '+f.folder:''}{!f.compatible?' (já vinculado / outro cantor)':''}</option>)}</select><div className="flex flex-wrap gap-2"><Button disabled={!flowId||busy} onClick={()=>void mutate({kind:'link_flow',flowProjectId:flowId},'Atlas Flow vinculado.')}>Vincular projeto</Button><Button variant="secondary" disabled={busy} onClick={()=>void run(()=>api.projects.productionCreateFlow(project.id),'Projeto Atlas Flow criado.').then(s=>{if(s&&mounted.current)setSnapshot(s)})} icon={<Plus className="h-4 w-4"/>}>Criar projeto no Flow</Button></div><p className="text-xs text-muted">O vínculo preserva as cenas, referências e a fila existentes. Nenhuma geração é iniciada aqui.</p></div>}
    </Card> : tab==='editor' ? <Card className="space-y-4">
      <div className="flex items-center justify-between gap-3"><h2 className={sectionTitle}>Montagens do projeto</h2>{!snapshot.editors.length&&<Button disabled={busy} onClick={()=>void createEditor()} icon={<Plus className="h-4 w-4"/>}>Criar montagem</Button>}</div>
      {!snapshot.editors.length?<p className="text-sm text-muted">Crie uma montagem para esta música ou abra o Editor para vincular uma montagem existente.{!project.channelId?' Primeiro vincule o cantor em Editar projeto.':''}</p>:snapshot.editors.map(e=><div key={e.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-border-soft bg-bg p-4"><Clapperboard className="h-5 w-5 text-accent"/><div className="min-w-0 flex-1"><p className="truncate font-semibold text-text">{e.name}</p><p className="text-xs text-muted">Revisão {e.timelineVersion} · {e.exported?'Exportado':'Em edição'} · {formatDate(e.updatedAt)}</p></div><Button variant="ghost" disabled={busy||data?.editorProjectId===e.id} onClick={()=>void mutate({kind:'choose_editor',editorProjectId:e.id},'Montagem principal selecionada.')} icon={<Star className="h-4 w-4"/>}>{data?.editorProjectId===e.id?'Principal':'Definir principal'}</Button><Button onClick={()=>goTo('/editor/'+encodeURIComponent(e.id))}>Abrir editor</Button></div>)}
      <Button variant="secondary" onClick={()=>goTo('/editor')}>Todas as montagens</Button>
    </Card> : tab==='materials' ? <div className="space-y-5">
      {(['thumbnail','cover'] as const).map(kind=>{
        const items=snapshot.data.artworks.filter(a=>a.kind===kind), selected=kind==='thumbnail'?snapshot.data.primaryThumbnailId:snapshot.data.primaryCoverId
        return <Card key={kind} className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2"><div><h2 className={sectionTitle}>{kind==='thumbnail'?'Thumbnails YouTube':'Capa SomVibe'}</h2><p className="mt-1 text-xs text-muted">{items.length} artes · {kind==='thumbnail'?'16:9 recomendado':'1:1 recomendado'}</p></div><Button disabled={busy} icon={<Upload className="h-4 w-4"/>} onClick={()=>void importArtwork(kind)}>Importar imagens</Button></div>
          <div onDragOver={e=>{e.preventDefault();e.dataTransfer.dropEffect='copy'}} onDrop={e=>{e.preventDefault();if(!busy){const files=Array.from(e.dataTransfer.files).map(f=>api.editor.pathForFile(f)).filter(Boolean);if(files.length)void importArtwork(kind,files)}}} className="rounded-xl border border-dashed border-border-soft bg-bg/60 p-3">
            {items.length?<div className={cn('grid gap-3',kind==='thumbnail'?'sm:grid-cols-2 2xl:grid-cols-3':'grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5')}>{items.map(a=><div key={a.id} className={cn('min-w-0 overflow-hidden rounded-xl border bg-card',selected===a.id?'border-accent':'border-border-soft')}>
              <div className={cn('relative flex items-center justify-center bg-bg',kind==='thumbnail'?'aspect-video':'aspect-square')}>{a.previewUrl?<img src={a.previewUrl} loading="lazy" decoding="async" alt={a.name} className="h-full w-full object-contain"/>:<span className="text-xs text-warning">{a.exists?'Sem prévia':'Arquivo não encontrado'}</span>}{selected===a.id&&<span className="absolute left-2 top-2 flex items-center gap-1 rounded-md bg-accent px-2 py-1 text-xs font-semibold text-on-accent"><Check className="h-3 w-3"/> Principal</span>}</div>
              <div className="space-y-2 p-3"><p title={a.name} className="truncate text-xs font-semibold text-text">{a.name}</p><p className="text-xs text-muted">{a.width} × {a.height} px</p><div className="flex flex-wrap items-center gap-1"><Button className="h-8 px-2 text-xs" variant="secondary" disabled={busy||selected===a.id||!a.exists} onClick={()=>void mutate({kind:'select_artwork',id:a.id},'Arte principal atualizada.')}> {selected===a.id?'Principal':'Definir principal'}</Button><Button variant="ghost" className="h-8 px-2" title="Abrir arquivo" aria-label="Abrir arquivo" disabled={!a.exists} onClick={()=>void openPath(a.filePath)} icon={<ExternalLink className="h-4 w-4"/>}/><Button variant="ghost" className="h-8 px-2" title="Remover da biblioteca (não apaga o arquivo)" aria-label="Remover da biblioteca" disabled={busy} onClick={()=>void mutate({kind:'remove_artwork',id:a.id},'Arte retirada da biblioteca. O arquivo foi preservado.')} icon={<Trash2 className="h-4 w-4"/>}/></div>
              {kind==='thumbnail'&&project.scheduledVideoId&&selected===a.id&&a.exists&&<Button fullWidth variant="secondary" className="h-8 text-xs" disabled={busy} onClick={()=>void run(async()=>{const result=await api.videos.setThumbnail(project.scheduledVideoId!,a.filePath);if(!result)throw new Error('Publicação não encontrada.');notifyVideosChanged()},'Thumbnail aplicada ao cadastro da publicação.')}>Usar na publicação</Button>}</div>
            </div>)}</div>:<button className="flex w-full flex-col items-center justify-center gap-2 py-10 text-muted hover:text-text" disabled={busy} onClick={()=>void importArtwork(kind)}><Image className="h-8 w-8 text-muted-2"/><span className="text-sm font-medium">Arraste imagens aqui ou clique para importar</span><span className="text-xs">PNG, JPG ou WebP · até 30 por vez</span></button>}
          </div>
          {kind==='cover'&&<Button variant="secondary" onClick={()=>goTo(MUSIC_COVERS_PATH)}>Abrir ferramenta de capas</Button>}
        </Card>
      })}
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
    </div> : <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(300px,0.65fr)]">
      <PublicationDraft key={project.id} initial={snapshot.data.publication} project={project} busy={busy} onSave={d=>mutate({kind:'save_publication',publication:d},'Rascunho salvo.')} onCopy={copy} onApply={async d=>Boolean(await run(async()=>{await api.projects.productionMutate(project.id,{kind:'save_publication',publication:d});const video=await api.videos.update(project.scheduledVideoId!,{title:d.title,description:d.description});if(!video)throw new Error('Publicação não encontrada.');notifyVideosChanged();return true},'Cadastro da publicação atualizado.'))}/>
      <aside className="space-y-4">{publication}<Card className="space-y-3"><h2 className={sectionTitle}>Calendário e Shorts</h2><p className="text-sm text-muted">{project.channelName||'Vincule um cantor para acessar seu calendário.'}</p><Button fullWidth variant="secondary" disabled={!project.channelId} icon={<CalendarDays className="h-4 w-4"/>} onClick={()=>goTo('/canais/'+encodeURIComponent(project.channelId!))}>Abrir calendário do cantor</Button><Button fullWidth icon={<Clapperboard className="h-4 w-4"/>} onClick={()=>goTo('/shorts?projectId='+encodeURIComponent(project.id))}>Abrir Shorts Studio</Button><Button fullWidth variant="secondary" onClick={()=>go('materials')}>Thumbnails e capa SomVibe</Button></Card></aside>
    </div>}
  </div>
}

function PublicationDraft({initial,project,busy,onSave,onCopy,onApply}:{initial:ProductionPublicationDraft;project:Project;busy:boolean;onSave:(d:ProductionPublicationDraft)=>Promise<boolean>;onCopy:(value:string)=>Promise<void>;onApply:(d:ProductionPublicationDraft)=>Promise<boolean>}) {
  const [draft,setDraft]=useState(()=>({...initial,title:initial.title||project.scheduledVideoTitle||'',description:initial.description||project.scheduledVideoDescription||''}))
  const [dirty,setDirty]=useState(false)
  const current=useRef(draft);current.current=draft
  function change(key:keyof ProductionPublicationDraft,value:string){setDraft(d=>({...d,[key]:value}));setDirty(true)}
  return <Card className="space-y-4"><div className="flex items-center justify-between gap-2"><h2 className={sectionTitle}>Rascunho da publicação</h2><span className={cn('text-xs',dirty?'text-warning':'text-muted')}>{dirty?'Alterações não salvas':'Rascunho local'}</span></div>
    {([{key:'title',label:'Título do vídeo',rows:1,max:250},{key:'description',label:'Descrição e links',rows:9,max:30000},{key:'tags',label:'Tags',rows:3,max:5000},{key:'notes',label:'Notas da produção',rows:3,max:20000}] as const).map(f=><div key={f.key} className="space-y-1.5"><div className="flex items-center justify-between"><label className="text-sm font-medium text-text" htmlFor={'production-'+f.key}>{f.label}</label><Button variant="ghost" className="h-7 px-2 text-xs" disabled={!draft[f.key]} onClick={()=>void onCopy(draft[f.key])} icon={<Copy className="h-3.5 w-3.5"/>}>Copiar</Button></div><textarea id={'production-'+f.key} className={cn(field,'resize-y')} rows={f.rows} maxLength={f.max} value={draft[f.key]} onChange={e=>change(f.key,e.target.value)}/></div>)}
    <div className="flex flex-wrap gap-2"><Button disabled={busy} onClick={()=>{const saved=current.current;void onSave(saved).then(ok=>{if(ok&&current.current===saved)setDirty(false)})}}>Salvar rascunho</Button>{project.scheduledVideoId&&<Button variant="secondary" disabled={busy||!draft.title.trim()} onClick={()=>{const saved=current.current;void onApply(saved).then(ok=>{if(ok&&current.current===saved)setDirty(false)})}}>Aplicar título e descrição ao cadastro</Button>}</div>
    <p className="text-xs text-muted">Salvar aqui não publica o vídeo nem altera a data do calendário.</p>
  </Card>
}
