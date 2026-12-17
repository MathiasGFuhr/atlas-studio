import { Link } from 'react-router-dom'
import {
  AudioLines, ArrowUpRight, Clapperboard, Film, Images, MessageSquareText,
  MessagesSquare, Mic2, PanelsTopLeft, Scissors, Tv, KeyRound,
  type LucideIcon,
} from 'lucide-react'
import {
  AI_CLIP_LOCKED_MESSAGE,
  MUSIC_AI_STUDIO_PATH,
  MUSIC_COVERS_PATH,
  MUSIC_FLOW_PATH,
  MUSIC_FLOW_STUDIO_PATH,
  MUSIC_LIPSYNC_PATH,
  MUSIC_PROMPTS_PATH,
  MUSIC_TRACKS_PATH,
} from '@shared/workspaceCapabilities'

type Tool = { name: string; href: string; icon: LucideIcon; detail?: string }

function ToolLink({ tool, prominent = false }: { tool: Tool; prominent?: boolean }) {
  return (
    <Link
      to={tool.href}
      className={`group flex min-w-0 items-center gap-3 rounded-lg px-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${prominent ? 'min-h-[64px] border border-border-soft bg-card py-3 hover:border-border-strong' : 'min-h-11 hover:bg-hover'}`}
    >
      <tool.icon aria-hidden className={`h-5 w-5 shrink-0 ${prominent ? 'text-accent' : 'text-muted group-hover:text-text'}`} strokeWidth={1.7} />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-text">{tool.name}</p>
        {tool.detail ? <p className="mt-0.5 text-xs leading-snug text-muted">{tool.detail}</p> : null}
      </div>
      <ArrowUpRight aria-hidden className="h-4 w-4 shrink-0 text-muted group-hover:text-accent" />
    </Link>
  )
}

export function HomeStudioTools({ aiUnlocked, onlineCount }: { aiUnlocked: boolean; onlineCount: number }) {
  const tools: Tool[] = [
    { name: 'Cortes', href: MUSIC_TRACKS_PATH, icon: Scissors },
    { name: 'Lipsync', href: MUSIC_LIPSYNC_PATH, icon: Mic2 },
    { name: 'Prompts Flow', href: MUSIC_FLOW_PATH, icon: AudioLines },
    { name: 'Prompts', href: MUSIC_PROMPTS_PATH, icon: MessageSquareText },
    { name: 'Capas', href: MUSIC_COVERS_PATH, icon: PanelsTopLeft },
    { name: 'Shorts Studio', href: '/shorts', icon: Clapperboard },
    { name: 'Canais', href: '/canais', icon: Tv },
    { name: onlineCount > 0 ? `Chat equipe · ${onlineCount} online` : 'Chat equipe', href: '/equipe', icon: MessagesSquare },
  ]
  return (
    <section className="@container" aria-labelledby="home-tools-heading">
      <h2 id="home-tools-heading" className="mb-3 text-lg font-semibold tracking-[-0.02em]">Ferramentas do estúdio</h2>
      <div className="grid grid-cols-1 gap-2 @min-[440px]:grid-cols-3">
        <ToolLink prominent tool={{ name: 'Atlas Flow', href: MUSIC_FLOW_STUDIO_PATH, icon: Images, detail: 'Imagens e vídeos' }} />
        <ToolLink prominent tool={{ name: 'Editor', href: '/editor', icon: Film, detail: 'Montagem e edição' }} />
        <Link
          to={MUSIC_AI_STUDIO_PATH + '?nova=1'}
          data-testid="home-new-production"
          title={!aiUnlocked ? AI_CLIP_LOCKED_MESSAGE : undefined}
          className="group flex min-h-[64px] min-w-0 items-center gap-3 rounded-lg border border-border-soft bg-card px-3 py-3 hover:border-border-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          {aiUnlocked ? <Clapperboard aria-hidden className="h-5 w-5 shrink-0 text-accent" strokeWidth={1.7} /> : <KeyRound aria-hidden className="h-5 w-5 shrink-0 text-caution" strokeWidth={1.7} />}
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium">Clipe com IA</p>
            <p className="mt-0.5 text-xs text-muted">{aiUnlocked ? 'Nova produção' : 'Acesso protegido'}</p>
          </div>
          <ArrowUpRight aria-hidden className="h-4 w-4 shrink-0 text-muted group-hover:text-accent" />
        </Link>
      </div>
      <div className="mt-2 grid grid-cols-1 gap-x-2 @min-[360px]:grid-cols-2 @min-[650px]:grid-cols-3">
        {tools.map((tool) => <ToolLink key={tool.href} tool={tool} />)}
      </div>
    </section>
  )
}
