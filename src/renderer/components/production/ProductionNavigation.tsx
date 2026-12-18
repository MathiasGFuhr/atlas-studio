import { useRef } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { AudioLines, CalendarDays, Clapperboard, Image, Images, LayoutDashboard, MessageSquare, Scissors } from 'lucide-react'
import { PRODUCTION_TABS, productionPath, productionTab, productionOrigin, productionFlowPath, type ProductionTab } from '@shared/productionCenter'
import { MUSIC_LIPSYNC_PATH, MUSIC_COVERS_PATH, MUSIC_FLOW_STUDIO_PATH } from '@shared/workspaceCapabilities'
import { useActiveProject } from '../../hooks/useActiveProject'
import { getAtlasApi } from '../../lib/api'
import { useToast } from '../Toast'
import { cn } from '../../lib/utils'

const icons = { overview:LayoutDashboard, cuts:Scissors, lipsync:AudioLines, flow:Images, editor:Clapperboard, materials:Image, publication:CalendarDays, conversations:MessageSquare }

/** One consistent navigation strip above the original workspaces. Never renders another instance of a tool. */
export function ProductionNavigation() {
  const loc = useLocation(), navigate = useNavigate(), api = getAtlasApi()
  const { pushError } = useToast()
  const ctx = useActiveProject()
  const params = new URLSearchParams(loc.search)
  const hubId = /^\/musica\/projetos\/([^/]+)$/.exec(loc.pathname)?.[1]
  const originId = params.get('producao')
  const contextId = hubId ? decodeURIComponent(hubId) : originId || (loc.pathname===MUSIC_LIPSYNC_PATH || loc.pathname===MUSIC_COVERS_PATH ? ctx.activeProjectId : null)
  const project = ctx.projects.find(p=>p.id===contextId)
  let selected:ProductionTab = 'overview'
  if (hubId) selected = productionTab(params.get('aba'))
  else if (loc.pathname.startsWith('/musica/faixas')) selected='cuts'
  else if (loc.pathname===MUSIC_LIPSYNC_PATH) selected='lipsync'
  else if (loc.pathname===MUSIC_FLOW_STUDIO_PATH || loc.pathname==='/musica/flow') selected='flow'
  else if (loc.pathname.startsWith('/editor')) selected='editor'
  else if (loc.pathname===MUSIC_COVERS_PATH) selected='materials'
  else if (loc.pathname.startsWith('/shorts') || loc.pathname.startsWith('/canais')) selected='publication'
  const stamp=useRef(0), latest=useRef({contextId,path:loc.pathname+loc.search,active:ctx.activeProjectId})
  latest.current={contextId,path:loc.pathname+loc.search,active:ctx.activeProjectId}
  if(!project) return null
  const current=project.id
  async function open(tab:ProductionTab) {
    const seq=++stamp.current, source=latest.current
    const same=()=>seq===stamp.current && latest.current.contextId===source.contextId && latest.current.path===source.path && latest.current.active===source.active
    const go=(target:string)=>{if(same()){ctx.openLipsyncProject(current);navigate(target)}}
    if(tab==='lipsync'){go(productionOrigin(MUSIC_LIPSYNC_PATH,current));return}
    if(tab==='flow'||tab==='editor'||tab==='cuts'){
      try {
        if(tab==='cuts'){
          const tracks=await api.music.list({projectId:current})
          go(tracks.length===1?productionOrigin('/musica/faixas/'+encodeURIComponent(tracks[0]!.id),current):productionPath(current,'cuts'));return
        }
        const s=await api.projects.productionGet(current)
        if(tab==='flow'&&s.flow){go(productionFlowPath(current,s.flow.id));return}
        if(tab==='editor'){
          const eid=s.data.editorProjectId??(s.editors.length===1?s.editors[0]!.id:null)
          if(eid){go(productionOrigin('/editor/'+encodeURIComponent(eid),current));return}
        }
      }catch(error){if(same())pushError(error,'Não foi possível carregar o vínculo do projeto.')}
    }
    go(productionPath(current,tab))
  }
  return (
    <nav aria-label={`Etapas do projeto ${project.name}`} className="shrink-0 flex items-center gap-1 overflow-x-auto border-b border-border-soft bg-topbar px-4 lg:px-7 min-h-11 [scrollbar-width:thin]">
      {PRODUCTION_TABS.map(tab=>{
        const Icon=icons[tab.id]
        return <button key={tab.id} type="button" aria-current={selected===tab.id?'page':undefined}
          onClick={()=>void open(tab.id)} className={cn('flex shrink-0 items-center gap-2 border-b-2 px-3 py-3 text-xs font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent rounded-t-sm',
          selected===tab.id?'border-accent text-ivory':'border-transparent text-muted hover:bg-hover/60 hover:text-text')}>
          <Icon className={cn('h-4 w-4', selected===tab.id?'text-accent':'text-muted-2')} aria-hidden/> {tab.label}
        </button>
      })}
    </nav>
  )
}
