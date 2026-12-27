import { useEffect, useRef, useState, type JSX } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { AudioLines, CalendarDays, CalendarRange, ChevronDown, Clapperboard, FolderOpen, Image, Images, LayoutDashboard, Library, MessageSquare, MonitorPlay, Scissors, Smartphone } from 'lucide-react'
import { PRODUCTION_TABS, productionPath, productionOrigin, productionFlowPath, productionNavigationContext, projectCalendarPath, type ProductionNavigationTab } from '@shared/productionCenter'
import { MUSIC_LIPSYNC_PATH, MUSIC_PROMPTS_PATH } from '@shared/workspaceCapabilities'
import { useOptionalActiveProject } from '../../hooks/useActiveProject'
import { getAtlasApi } from '../../lib/api'
import { useToast } from '../Toast'
import { cn } from '../../lib/utils'
import { notifyProjectsChanged } from '../../lib/projectEvents'
import type { Channel } from '@shared/types'
import { useOptionalOwnerStationAccess } from '../../hooks/useOwnerStationAccess'
import { ClipChoice } from '../ClipChoice'
import { liveClipPath, previewClipPath } from '../../lib/clipPaths'

const icons = { overview:LayoutDashboard, cuts:Scissors, lipsync:AudioLines, flow:Images, editor:Clapperboard, materials:Image, publication:CalendarDays, conversations:MessageSquare, files:FolderOpen, prompts:Library, shorts:Smartphone, calendar:CalendarRange, clip:MonitorPlay }
type ToolTab = Exclude<ProductionNavigationTab,'calendar'|'clip'>
const items: {id:ToolTab;label:string}[] = [
  ...PRODUCTION_TABS.slice(0,5),
  {id:'materials',label:'Artes e capas'},
  {id:'publication',label:'Publicação'},
]
// Calendário fica fora de `items`: sem cantor ele pergunta qual é, em vez de sumir.
const moreItems: typeof items = [
  {id:'prompts',label:'Biblioteca de prompts'},
  {id:'shorts',label:'Shorts'},
  {id:'conversations',label:'Conversas IA'},
  {id:'files',label:'Arquivos'},
]

/** Abas do projeto no topo do conteúdo; o menu lateral não muda. Projeto da rota; no LipSync sem origem explícita, usa a aba ativa, nunca o último projeto nas telas globais. */
export function ProductionNavigation() {
  const loc=useLocation(),navigate=useNavigate(),api=getAtlasApi(),ctx=useOptionalActiveProject()
  const {pushError}=useToast()
  const [more,setMore]=useState(false)
  const [singers,setSingers]=useState<Channel[]|null>(null)
  const [choosing,setChoosing]=useState(false)
  const {allowed:canMakeClip}=useOptionalOwnerStationAccess()
  const root=useRef<HTMLElement>(null)
  const close=()=>{setMore(false);setSingers(null);setChoosing(false)}
  useEffect(close,[loc.pathname,loc.search])
  useEffect(()=>{
    if(!more&&!singers&&!choosing)return
    const onKey=(event:KeyboardEvent)=>{if(event.key==='Escape')close()}
    const onDown=(event:MouseEvent)=>{if(!root.current?.contains(event.target as Node))close()}
    document.addEventListener('keydown',onKey)
    document.addEventListener('mousedown',onDown)
    return ()=>{document.removeEventListener('keydown',onKey);document.removeEventListener('mousedown',onDown)}
  },[more,singers,choosing])
  const routeContext=productionNavigationContext(loc.pathname,loc.search)
  const context=productionNavigationContext(loc.pathname,loc.search,ctx?.activeProjectId)
  const project=ctx?.projects.find(p=>p.id===context?.projectId)
  const current=project?.id??null
  const explicitProjectId=routeContext?.projectId===current ? current : null
  const activate=ctx?.openLipsyncProject
  // Apenas uma rota explícita ativa o projeto; uma aba automática da fila não é fixada pela sidebar.
  useEffect(()=>{if(explicitProjectId)activate?.(explicitProjectId,{syncRoute:false})},[explicitProjectId,activate])
  const stamp=useRef(0),latest=useRef({current,path:loc.pathname+loc.search})
  latest.current={current,path:loc.pathname+loc.search}
  if (!project || !context) return null

  async function open(tab:ToolTab) {
    const id=project!.id,sequence=++stamp.current,source=latest.current
    const same=()=>sequence===stamp.current&&latest.current.current===source.current&&latest.current.path===source.path
    const go=(target:string)=>{if(same()){activate?.(id,{syncRoute:false});navigate(target)}}
    if(tab==='prompts'){go(productionOrigin(MUSIC_PROMPTS_PATH,id));return}
    if(tab==='shorts'){go(productionOrigin('/shorts?projectId='+encodeURIComponent(id),id));return}
    if(tab==='lipsync'){go(productionOrigin(MUSIC_LIPSYNC_PATH,id));return}
    if(tab==='flow'||tab==='editor'||tab==='cuts'){
      try {
        if(tab==='cuts'){
          const tracks=await api.music.list({projectId:id})
          go(tracks.length===1?productionOrigin('/musica/faixas/'+encodeURIComponent(tracks[0]!.id),id):productionPath(id,'cuts'));return
        }
        const snapshot=await api.projects.productionGet(id)
        if(tab==='flow'&&snapshot.flow){go(productionFlowPath(id,snapshot.flow.id));return}
        if(tab==='editor'){
          const eid=snapshot.data.editorProjectId??(snapshot.editors.length===1?snapshot.editors[0]!.id:null)
          if(eid){go(productionOrigin('/editor/'+encodeURIComponent(eid),id));return}
        }
      } catch(error){if(same())pushError(error,'Não foi possível carregar o vínculo do projeto.')}
    }
    go(productionPath(id,tab))
  }
  const calendarPath=projectCalendarPath(project)

  async function openCalendar() {
    if (calendarPath) { activate?.(project!.id,{syncRoute:false}); navigate(calendarPath); return }
    try { setSingers(await api.channels.list({channelType:'music'})) }
    catch(error){pushError(error,'Não foi possível carregar os cantores.')}
  }
  async function chooseSinger(channelId:string) {
    const id=project!.id
    try {
      const updated=await api.projects.update(id,{channelId})
      if(!updated)throw new Error('Projeto não encontrado.')
      setSingers(null)
      notifyProjectsChanged()
      activate?.(id,{syncRoute:false})
      navigate(projectCalendarPath({id,channelId})!)
    } catch(error){pushError(error,'Não foi possível vincular o cantor.')}
  }

  /** Abre o que já existe; sem nada ainda, pergunta como fazer o clipe. */
  async function openClip() {
    const target=project!,sequence=++stamp.current
    try {
      const state=(await api.projects.clipStates?.())?.[target.id]
      if(sequence!==stamp.current)return
      if(state?.previewId){navigate(previewClipPath(target,state.previewId));return}
      if(state?.liveShow){navigate(liveClipPath(target));return}
      setChoosing(true)
    } catch(error){pushError(error,'Não foi possível abrir o clipe.')}
  }

  // Com o Clipe na barra, o passo a passo manual fica em "Mais".
  const manual:ToolTab[]=canMakeClip?['cuts','lipsync','flow']:[]
  const shown=items.filter(item=>!manual.includes(item.id))
  const extra=[...items.filter(item=>manual.includes(item.id)),...moreItems]
  const selectedMore=extra.find(item=>item.id===context.tab)
  const tabClass=(selected:boolean)=>cn('flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3 text-xs font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent',
    selected?'bg-text text-bg':'text-muted hover:bg-card hover:text-text')
  const tabButton=(item:{id:ProductionNavigationTab;label:string},onClick:()=>void)=>{
    const Icon=icons[item.id],selected=context.tab===item.id
    return <button key={item.id} type="button" aria-current={selected?'page':undefined} onClick={onClick} className={tabClass(selected)}>
      <Icon strokeWidth={selected?2:1.75} className="h-4 w-4 shrink-0" aria-hidden/>{item.label}
    </button>
  }
  const menuRow=(key:string,label:string,onClick:()=>void,icon?:JSX.Element,selected=false)=>
    <button key={key} type="button" aria-current={selected?'page':undefined} onClick={onClick}
      className={cn('flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent',selected?'bg-elevated text-text':'text-muted hover:bg-hover hover:text-text')}>
      {icon}<span className="truncate">{label}</span>
    </button>
  const popover='absolute top-full z-40 mt-1 max-h-80 w-56 overflow-y-auto rounded-xl border border-border bg-card p-1.5 shadow-lg'
  return (
    <nav ref={root} aria-label={`Ferramentas de ${project.name}`} className="flex shrink-0 flex-wrap items-center gap-1 border-b border-border-soft px-4 py-2">
      <span className="mr-2 max-w-[16rem] truncate text-xs font-semibold text-text" title={project.name}>{project.name}</span>
      {shown.slice(0,1).map(item=>tabButton(item,()=>{close();void open(item.id)}))}
      {canMakeClip && <div className="relative">
        {tabButton({id:'clip',label:'Clipe'},()=>{const opened=choosing;close();if(!opened)void openClip()})}
        {choosing && <div role="group" aria-label="Como fazer o clipe?" className={cn(popover,'left-0 w-max')}>
          <p className="px-1 pb-2 pt-1 text-xs font-semibold text-text">Como fazer o clipe?</p>
          <ClipChoice project={project} onChoose={close}/>
        </div>}
      </div>}
      {shown.slice(1).map(item=>tabButton(item,()=>{close();void open(item.id)}))}
      <div className="relative">
        {tabButton({id:'calendar',label:'Calendário'},()=>{setMore(false);setChoosing(false);if(singers){setSingers(null)}else{void openCalendar()}})}
        {singers && <div role="group" aria-label="Qual é o cantor?" className={cn(popover,'left-0')}>
          <p className="px-2.5 py-1.5 text-xs font-semibold text-text">Qual é o cantor?</p>
          {singers.length?singers.map(singer=>menuRow(singer.id,singer.name,()=>void chooseSinger(singer.id)))
            :menuRow('novo','Cadastrar cantor',()=>{close();navigate('/canais')})}
        </div>}
      </div>
      <div className="relative">
        <button type="button" aria-expanded={more} aria-current={selectedMore?'page':undefined} onClick={()=>{setSingers(null);setChoosing(false);setMore(!more)}} className={tabClass(Boolean(selectedMore))}>
          {selectedMore?.label??'Mais'}
          <ChevronDown className={cn('h-4 w-4 shrink-0 transition-transform',more&&'rotate-180')} aria-hidden/>
        </button>
        {more && <div role="group" aria-label="Mais ferramentas do projeto" className={cn(popover,'right-0')}>
          {extra.map(item=>{const Icon=icons[item.id];return menuRow(item.id,item.label,()=>{close();void open(item.id)},<Icon strokeWidth={1.75} className="h-4 w-4 shrink-0" aria-hidden/>,context.tab===item.id)})}
        </div>}
      </div>
    </nav>
  )
}
