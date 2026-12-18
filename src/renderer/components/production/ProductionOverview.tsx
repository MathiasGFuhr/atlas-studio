import { useState } from 'react'
import { ArrowRight, ArrowUpRight, AudioLines, CalendarDays, CheckCircle2, Circle, Clapperboard, Clock3, FolderOpen, Image, Images, MessageSquare, Scissors, TriangleAlert } from 'lucide-react'
import type { Project } from '@shared/types'
import type { ProductionTab } from '@shared/productionCenter'
import { Button } from '../Button'
import type { buildProductionOverview, OverviewStage } from './productionOverviewModel'
import '../../styles/productionCenter.css'

const icons = { cuts: Scissors, flow: Images, lipsync: AudioLines, editor: Clapperboard, materials: Image, publication: CalendarDays }
const statusIcons = { ready: CheckCircle2, active: Clock3, attention: TriangleAlert, neutral: Circle }
type Model = ReturnType<typeof buildProductionOverview>

function ArtworkPreview({ src, square }: { src: string; square?: boolean }) {
  const [bad, setBad] = useState(false)
  if (bad) return null
  return <img src={src} alt="" onError={() => setBad(true)} className={'production-artwork-preview' + (square ? ' square' : '')} />
}

function StageCard({ stage, open, previews }: { stage: OverviewStage; open: () => void; previews?: Model }) {
  const Icon = icons[stage.tab as keyof typeof icons]
  const StatusIcon = statusIcons[stage.tone]
  return <button type="button" className="production-stage" onClick={open} aria-label={stage.title + ' — ' + stage.status}>
    <div className="production-stage-top">
      <span className="production-tool-icon"><Icon size={21} strokeWidth={1.75} aria-hidden /></span>
      {previews && (previews.thumbUrl || previews.coverUrl) && <div className="production-artwork-strip">
        {previews.thumbUrl && <ArtworkPreview key={previews.thumbUrl} src={previews.thumbUrl} />}
        {previews.coverUrl && <ArtworkPreview key={previews.coverUrl} src={previews.coverUrl} square />}
      </div>}
      <ArrowUpRight size={16} className="production-open-arrow" aria-hidden />
    </div>
    <div className="min-w-0">
      <h3 className="production-stage-title">{stage.title}</h3>
      <p className="production-stage-detail" title={stage.detail}>{stage.detail}</p>
    </div>
    <div className="production-stage-foot">
      <span className="production-stage-status" data-tone={stage.tone}><StatusIcon size={13} aria-hidden />{stage.status}</span>
    </div>
  </button>
}

/** Compact workspace, without a second copy of artwork, publication or folder settings. */
export function ProductionOverview({ model, project, open, go }: {
  model: Model
  project: Project
  open: (tab: ProductionTab) => void
  go: (tab: ProductionTab) => void
}) {
  const count = model.conversationCount
  const folderStatus = project.projectFolderPath ? project.folderExists === false ? 'Pasta não encontrada' : 'Pasta vinculada' : 'Vincular uma pasta'
  return <div className="production-overview">
    <div className="production-next-action">
      <div className="min-w-0">
        <p className="production-next-label">Próxima ação sugerida</p>
        <h2>{model.next.detail}</h2>
      </div>
      <Button onClick={() => open(model.next.tab)} className="production-continue-button">
        {model.next.label}<ArrowRight size={17} aria-hidden />
      </Button>
    </div>
    <section aria-labelledby="project-production-heading" className="production-section">
      <h2 id="project-production-heading">Produção</h2>
      <div className="production-stage-grid">
        {model.stages.map(stage => <StageCard key={stage.tab} stage={stage} open={() => open(stage.tab)} />)}
      </div>
    </section>
    <section aria-labelledby="project-finishing-heading" className="production-section">
      <h2 id="project-finishing-heading">Finalização</h2>
      <div className="production-stage-grid production-stage-grid-finishing">
        {model.finishing.map(stage => <StageCard key={stage.tab} stage={stage} open={() => open(stage.tab)} previews={stage.tab === 'materials' ? model : undefined} />)}
      </div>
    </section>
    <section aria-labelledby="project-resources-heading" className="production-section">
      <h2 id="project-resources-heading">Recursos do projeto</h2>
      <div className="production-resource-grid">
        <button type="button" className="production-resource" onClick={() => go('conversations')}>
          <MessageSquare size={19} aria-hidden /><span><strong>Conversas IA</strong><small>{count === 1 ? '1 conversa salva' : count + ' conversas salvas'}</small></span><ArrowRight size={16} aria-hidden />
        </button>
        <button type="button" className="production-resource" onClick={() => go('files')}>
          <FolderOpen size={19} aria-hidden /><span><strong>Arquivos do projeto</strong><small className={project.folderExists === false && project.projectFolderPath ? 'text-warning' : ''}>{folderStatus}</small></span><ArrowRight size={16} aria-hidden />
        </button>
      </div>
    </section>
  </div>
}
