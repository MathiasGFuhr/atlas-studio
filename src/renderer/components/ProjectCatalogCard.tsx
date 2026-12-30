import { useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowUpRight, CalendarDays, Check, CircleDashed, FolderOpen, ImageOff, Loader2, Clock3, Music2, Pencil, Trash2 } from 'lucide-react'
import type { Project } from '@shared/types'
import type { ProjectCatalogCover, ProjectCatalogCoverKind } from '@shared/projectCatalogCover'
import { PROJECT_ACTIVITY_KINDS, PROJECT_ACTIVITY_LABELS, type ProjectCatalogActivity } from '@shared/projectCatalogActivity'
import { describePublicationPending, type ProjectPublicationReadiness } from '@shared/projectClipState'
import { CLIP_STAGES, describeClipStep, type ClipStep } from '@shared/projectClipStep'
import { productionPath } from '@shared/productionCenter'
import { parseDateKey } from '@shared/channelVideos'
import { projectPath } from '../lib/environments'
import { formatRelativeDate } from '../lib/utils'
import { Button } from './Button'
import { Card } from './Card'
import { formatPublicationDate } from './MusicPublicationCard'
import { StatusBadge } from './StatusBadge'
import '../styles/projectCatalog.css'

interface ProjectCatalogCardProps {
  project: Project
  onEdit?: (project: Project) => void
  onDelete?: (project: Project) => void
  onMarkPublished?: (project: Project) => void
  markingPublished?: boolean
  showChannel?: boolean
  cover?: ProjectCatalogCover | null
  activity?: ProjectCatalogActivity
  /** Vídeo pronto: exportado, publicado ou marcado como pronto. */
  done?: boolean
  /** Onde o clipe deste projeto está. */
  step?: ClipStep
  /** O cantor tem outro projeto com o mesmo nome. */
  sameName?: boolean
  /** Há show com conteúdo no Live Director. */
  liveShow?: boolean
  /** Itens de publicação já definidos (título e thumb), para avisar o que falta ao publicar. */
  publication?: ProjectPublicationReadiness
}

/** A compact catalogue entry; the complete publication remains in the project detail. */
export function ProjectCatalogCard({ project, onEdit, onDelete, onMarkPublished, markingPublished = false, showChannel = true, cover, activity, done = false, step, sameName = false, liveShow = false, publication }: ProjectCatalogCardProps) {
  const linked = Boolean(project.scheduledVideoId)
  // Publication images remain visible during the asynchronous initial lookup.
  const thumbnail = cover === undefined && linked ? project.scheduledVideoThumbnailDataUrl : cover?.url
  const coverKind: ProjectCatalogCoverKind = cover?.kind ?? 'thumbnail'
  const [failedThumbnail, setFailedThumbnail] = useState<string | null>(null)
  const coverLabels: Record<ProjectCatalogCoverKind,string> = {
    thumbnail: 'Thumbnail do projeto', scene: 'Cena do clipe', scenario: 'Cenário do projeto',
    outfit: 'Figurino do projeto', singer: 'Referência do cantor neste projeto',
  }
  const publishedTitle = linked ? project.scheduledVideoTitle?.trim() : ''
  const description = (linked ? project.scheduledVideoDescription : project.description)?.trim()
  const summary = publishedTitle && publishedTitle !== project.name ? publishedTitle : description
  const channel = (linked ? project.scheduledVideoChannelName : null) || project.channelName
  const trackCount = project.trackCount ?? 0
  const folder = project.projectFolderPath
  const published = linked && project.scheduledVideoStatus === 'publicado'
  const scheduled = linked && project.scheduledVideoStatus === 'agendando'
  const canMarkPublished = Boolean(onMarkPublished && !published && (done || scheduled) && (linked || project.channelId))
  const progress = done || published || (scheduled && !step && !liveShow) ? null
    : !step && liveShow ? { text: 'Show começado no Live Director', alert: false }
    : describeClipStep(step)
  const publicationPending = describePublicationPending(project, publication, {
    done,
    coverKind: thumbnail && failedThumbnail !== thumbnail ? coverKind : undefined,
  })
  const stageIndex = step ? CLIP_STAGES.findIndex(stage => stage.id === step.stage) : -1
  const publicationDate = linked && project.scheduledDate ? formatPublicationDate(project.scheduledDate) : null
  const shortPublicationDate = project.scheduledDate
    ? parseDateKey(project.scheduledDate)?.toLocaleDateString('pt-BR') || project.scheduledDate
    : null
  const dateLabel = project.scheduledVideoStatus === 'publicado' ? 'Publicado em' : 'Agendado para'

  const activities = PROJECT_ACTIVITY_KINDS.flatMap(kind => {
    const counts = activity?.[kind]
    if (!counts || counts.running + counts.queued <= 0) return []
    const running = counts.running > 0
    return [{ kind, running, count: running ? counts.running : counts.queued, title: `${counts.running} em andamento · ${counts.queued} na fila`, label: PROJECT_ACTIVITY_LABELS[kind][running ? 'running' : 'queued'] }]
  })

  return (
    <Card padding="none" className={`project-catalog-card flex min-w-0 flex-col transition-colors hover:border-border-strong${activities.length ? ' project-catalog-card-active' : ''}`}>
      <Link
        to={projectPath(project.projectType, project.id)}
        aria-label={`Abrir projeto ${project.name}`}
        className="project-catalog-link flex min-w-0 flex-1 flex-col rounded-t-xl p-4 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
      >
        <div className="project-catalog-heading">
          {thumbnail || linked ? (
            <div
              className="project-catalog-cover overflow-hidden rounded-lg border border-border-soft bg-cinema-stage"
              data-cover-kind={thumbnail ? coverKind : undefined}
              title={thumbnail ? coverLabels[coverKind] : 'Imagem indisponível'}
            >
              {thumbnail && failedThumbnail !== thumbnail ? (
                <img
                  src={thumbnail}
                  alt=""
                  loading="lazy"
                  decoding="async"
                  className="h-full w-full object-contain"
                  onError={() => setFailedThumbnail(thumbnail)}
                />
              ) : (
                <div className="flex h-full w-full items-center justify-center text-muted-2">
                  <ImageOff className="h-5 w-5" aria-hidden="true" />
                </div>
              )}
            </div>
          ) : (
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-accent/25 bg-accent-subtle text-accent">
              <Music2 className="h-5 w-5" aria-hidden="true" />
            </div>
          )}
          <div className="min-w-0 flex-1">
            <h3 title={project.name} className="project-catalog-title line-clamp-2 break-words font-display text-base leading-tight font-semibold text-ivory">
              {project.name}
            </h3>
            {showChannel && <p title={channel || 'Sem canal vinculado'} className="mt-1 truncate text-xs leading-relaxed text-muted">
              {channel || 'Sem canal vinculado'}
            </p>}
            {summary ? (
              <p
                title={summary}
                className="mt-1 truncate text-xs leading-relaxed text-muted-2"
              >
                {summary}
              </p>
            ) : null}
          </div>
          <ArrowUpRight className="project-catalog-arrow h-4 w-4 shrink-0 text-muted-2" aria-hidden="true" />
        </div>

        {activities.length > 0 && (
          <div className="project-catalog-activity" aria-label="Atividade de geração" aria-live="polite">
            {activities.map(({ kind, running, count, title, label }) => {
              const Icon = running ? Loader2 : Clock3
              return (
                <span key={kind} data-activity-kind={kind} data-activity-state={running ? 'running' : 'queued'} title={title} className={`project-catalog-activity-badge ${running ? 'is-running' : 'is-queued'}`}>
                  <Icon className={`h-3 w-3 shrink-0 ${running ? 'motion-safe:animate-spin' : ''}`} aria-hidden="true" />
                  <span>{label}{count > 1 ? ` · ${count}` : ''}</span>
                </span>
              )
            })}
          </div>
        )}
        {progress && (
          <div className="project-catalog-step" data-alert={progress.alert}>
            <p className="project-catalog-step-text" title={step?.error}>{progress.text}</p>
            {step?.total ? (
              <div
                className="project-catalog-step-bar"
                role="progressbar"
                aria-label={progress.text}
                aria-valuemin={0}
                aria-valuemax={step.total}
                aria-valuenow={step.done ?? 0}
              >
                <span style={{ width: `${((step.done ?? 0) / step.total) * 100}%` }} />
              </div>
            ) : null}
            {step ? (
              <ol className="project-catalog-stages" aria-label="Etapas do clipe">
                {CLIP_STAGES.map((stage, index) => (
                  <li key={stage.id} data-state={index < stageIndex ? 'done' : index === stageIndex ? 'current' : 'next'} aria-current={index === stageIndex ? 'step' : undefined}>
                    {index < stageIndex && <Check className="h-3 w-3 shrink-0" aria-hidden="true" />}
                    {stage.label}
                  </li>
                ))}
              </ol>
            ) : sameName && !liveShow ? (
              <p className="text-xs text-muted-2">Criado em {new Date(project.createdAt).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })} · há outro projeto com este nome</p>
            ) : null}
          </div>
        )}
        {publicationPending && (
          <div className="project-catalog-release">
            <p className="project-catalog-release-text">{publicationPending.text}</p>
            <ul className="project-catalog-release-items" aria-label="Checklist de publicação">
              {publicationPending.items.map((item) => (
                <li key={item.id} data-done={item.done}>
                  {item.done ? (
                    <Check className="h-3 w-3 shrink-0" aria-hidden="true" />
                  ) : (
                    <CircleDashed className="h-3 w-3 shrink-0" aria-hidden="true" />
                  )}
                  {item.label}
                </li>
              ))}
            </ul>
          </div>
        )}
        <div className="project-catalog-meta text-xs text-muted">
          {linked && project.scheduledVideoStatus ? (
            <StatusBadge status={project.scheduledVideoStatus} />
          ) : done ? (
            <StatusBadge status="publicado" label="Pronto" />
          ) : null}
          {scheduled && done ? <StatusBadge status="pronto" /> : null}
          <span className="inline-flex shrink-0 items-center gap-1.5">
            <Music2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            {trackCount} {trackCount === 1 ? 'faixa' : 'faixas'}
          </span>
          {publicationDate ? (
            <span title={`${dateLabel} ${publicationDate}`} className="inline-flex min-w-0 items-center gap-1.5">
              <CalendarDays className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">{shortPublicationDate}</span>
            </span>
          ) : null}
        </div>

        {folder && <div className="mt-2.5 flex min-w-0 items-center gap-1.5 text-xs text-muted-2">
          <FolderOpen className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span title={folder} className="min-w-0 truncate">{folder}</span>
        </div>}
      </Link>

      <div className="project-catalog-footer border-t border-border-soft px-4 py-2">
        <time dateTime={project.updatedAt} title={`Atualizado em ${new Date(project.updatedAt).toLocaleString('pt-BR')}`} className="min-w-0 text-xs text-muted-2">
          {formatRelativeDate(project.updatedAt)}
        </time>
        {(canMarkPublished || publicationPending || onEdit || onDelete) && <div className="ml-auto flex shrink-0 flex-wrap items-center justify-end gap-1.5">
          {canMarkPublished && (
            <button
              type="button"
              disabled={markingPublished}
              title="Marcar como publicado"
              aria-label={`Marcar ${project.name} como publicado`}
              className="project-catalog-publish-btn"
              onClick={() => onMarkPublished!(project)}
            >
              {markingPublished ? (
                <Loader2 className="h-3.5 w-3.5 shrink-0 motion-safe:animate-spin" aria-hidden="true" />
              ) : (
                <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              )}
              <span>{markingPublished ? 'Marcando...' : 'Publicado'}</span>
            </button>
          )}
          {publicationPending && (
            <Link
              to={productionPath(project.id, 'publication')}
              aria-label={`Abrir publicação de ${project.name}`}
              className="project-catalog-publication-link"
            >
              <span>Publicação</span>
              <ArrowUpRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            </Link>
          )}
          {onDelete && <Button
            variant="ghost"
            className="project-catalog-delete -my-1.5 h-7 w-7 hover:text-danger"
            icon={<Trash2 className="h-4 w-4 shrink-0" />}
            title="Excluir projeto"
            aria-label={`Excluir projeto ${project.name}`}
            onClick={() => onDelete(project)}
          />}
          {onEdit && <Button
            variant="secondary"
            className="h-9 px-3 py-0 text-xs"
            icon={<Pencil className="h-3.5 w-3.5" />}
            aria-label={`Editar projeto ${project.name}`}
            onClick={() => onEdit(project)}
          >
            Editar
          </Button>}
        </div>}
      </div>
    </Card>
  )
}
