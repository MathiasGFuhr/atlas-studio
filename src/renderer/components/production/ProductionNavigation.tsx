import { useEffect, useRef } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { AudioLines, CalendarDays, Clapperboard, FolderOpen, Image, Images, LayoutDashboard, Library, MessageSquare, Scissors, Smartphone } from 'lucide-react'
import { PRODUCTION_TABS, productionPath, productionOrigin, productionFlowPath, productionNavigationContext, type ProductionNavigationTab } from '@shared/productionCenter'
import { MUSIC_LIPSYNC_PATH, MUSIC_PROMPTS_PATH } from '@shared/workspaceCapabilities'
import { useOptionalActiveProject } from '../../hooks/useActiveProject'
import { getAtlasApi } from '../../lib/api'
import { useToast } from '../Toast'
import { cn } from '../../lib/utils'

const icons = { overview:LayoutDashboard, cuts:Scissors, lipsync:AudioLines, flow:Images, editor:Clapperboard, materials:Image, publication:CalendarDays, conversations:MessageSquare, files:FolderOpen, prompts:Library, shorts:Smartphone }
const items: {id:ProductionNavigationTab;label:string}[] = [
  ...PRODUCTION_TABS.slice(0,5),
  {id:'materials',label:'Artes e capas'},
  {id:'prompts',label:'Biblioteca de prompts'},
  {id:'publication',label:'Publicação'},
  {id:'shorts',label:'Shorts'},
  {id:'conversations',label:'Conversas IA'},
  {id:'files',label:'Arquivos'},
]

/** Projeto da rota; no LipSync sem origem explícita, usa a aba ativa, nunca o último projeto nas telas globais. */
export function ProductionNavigation({collapsed,compact}:{collapsed:boolean;compact:boolean}) {
  const loc=useLocation(),navigate=useNavigate(),api=getAtlasApi(),ctx=useOptionalActiveProject()
  const {pushError}=useToast()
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

  async function open(tab:ProductionNavigationTab) {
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
  return (
    <div role="group" aria-label={`Ferramentas de ${project.name}`} className={cn('mt-1 flex flex-col gap-0.5 border-t border-border-soft pt-2',collapsed?'':'ml-2')}>
      {!collapsed&&<p className="mb-1 truncate px-2.5 py-1 text-xs font-semibold text-text" title={project.name}>{project.name}</p>}
      {items.map(item=>{
        const Icon=icons[item.id],selected=context.tab===item.id
        return <button key={item.id} type="button" aria-label={item.label} aria-current={selected?'page':undefined}
          title={item.label} onClick={()=>void open(item.id)}
          className={cn('flex min-w-0 items-center rounded-md text-left text-xs font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent',
          compact?'h-8':'h-9',collapsed?'justify-center':'gap-2.5 px-2.5',
          selected?'bg-elevated text-text':'text-muted hover:bg-card hover:text-text')}>
          <Icon strokeWidth={selected?2:1.75} className={cn('h-4 w-4 shrink-0',selected?'text-accent':'text-muted')} aria-hidden/>
          {!collapsed&&<span className="truncate">{item.label}</span>}
        </button>
      })}
    </div>
  )
}
