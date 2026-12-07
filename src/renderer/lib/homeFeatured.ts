/**
 * Home: escolhe UMA produção para o Cinema Screening Stage.
 * Ordem: trabalho acontecendo agora → precisa de você → pausada → rascunho; empate = a mais recente.
 * Produções concluídas ou canceladas não disputam o destaque.
 */
import type { AiStudioIpcRunSummary, ArtistIdentitySummaryCard } from '@shared/aiStudio/ipcTypes'
import type { AiStudioProductionState } from '@shared/aiStudio/types'
import type { AtlasTone } from '../components/atlas/atlasState'

export type HomeFeaturedKind = 'active' | 'needs-you' | 'paused' | 'draft'

export interface HomeFeaturedProduction {
  runId: string
  name: string
  artist: string | null
  kind: HomeFeaturedKind
  headline: string
  statusLabel: string
  tone: AtlasTone
  percent: number | null
  thumbnailPath?: string | null
  scenesCount?: number
  stageDetail?: string | null
}

const KIND_BY_STATE: Partial<Record<AiStudioProductionState, HomeFeaturedKind>> = {
  analyzing: 'active',
  planning: 'active',
  generating: 'active',
  editing: 'active',
  concept_review: 'needs-you',
  reference_review: 'needs-you',
  quality_review: 'needs-you',
  ready_for_review: 'needs-you',
  failed: 'needs-you',
  paused: 'paused',
  draft: 'draft',
}

const KIND_RANK: Record<HomeFeaturedKind, number> = { active: 0, 'needs-you': 1, paused: 2, draft: 3 }

const STATUS_LABEL: Partial<Record<AiStudioProductionState, string>> = {
  analyzing: 'Analisando a música',
  planning: 'Planejando as cenas',
  generating: 'Produzindo as mídias',
  editing: 'Montando o clipe',
  concept_review: 'Escolha o conceito',
  reference_review: 'Revise as referências',
  quality_review: 'Revise o controle de qualidade',
  ready_for_review: 'Pronta para revisão final',
  failed: 'Precisa da sua atenção',
  paused: 'Pausada',
  draft: 'Rascunho',
}

const HEADLINE: Record<HomeFeaturedKind, string> = {
  active: 'Em produção agora',
  'needs-you': 'Aguardando aprovação',
  paused: 'Continue de onde parou',
  draft: 'Rascunho em aberto',
}

const TONE: Record<HomeFeaturedKind, AtlasTone> = {
  active: 'active',
  'needs-you': 'attention',
  paused: 'neutral',
  draft: 'neutral',
}

export function pickHomeFeatured(
  runs: AiStudioIpcRunSummary[] | null | undefined,
  artists?: ArtistIdentitySummaryCard[] | null,
): HomeFeaturedProduction | null {
  if (!runs?.length) return null
  const candidates = runs
    .map((summary) => {
      const state = (summary.run.productionState ?? 'draft') as AiStudioProductionState
      const kind = KIND_BY_STATE[state]
      return kind ? { summary, state, kind } : null
    })
    .filter((item): item is NonNullable<typeof item> => item !== null)
    .sort((a, b) => {
      const byKind = KIND_RANK[a.kind] - KIND_RANK[b.kind]
      if (byKind !== 0) return byKind
      return String(b.summary.run.updatedAt ?? '').localeCompare(String(a.summary.run.updatedAt ?? ''))
    })
  const top = candidates[0]
  if (!top) return null
  const percent = top.summary.progress?.overallPercent
  const artistCard = top.summary.run.channelId
    ? artists?.find((artist) => artist.channelId === top.summary.run.channelId) ?? null
    : null
  const thumbnailPath =
    artistCard?.primaryOfficialImagePath ?? artistCard?.permanentCharacterSheetPath ?? null
  return {
    runId: top.summary.run.id,
    name: top.summary.projectName,
    artist: top.summary.artistName,
    kind: top.kind,
    headline: HEADLINE[top.kind],
    statusLabel: STATUS_LABEL[top.state] ?? 'Em preparação',
    tone: top.state === 'failed' ? 'danger' : TONE[top.kind],
    percent:
      typeof percent === 'number' && Number.isFinite(percent)
        ? Math.max(0, Math.min(100, Math.round(percent)))
        : null,
    thumbnailPath,
    scenesCount: top.summary.scenesCount ?? 0,
    stageDetail: top.summary.progress?.stageSummary ?? null,
  }
}
