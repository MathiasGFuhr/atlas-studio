import { useState } from 'react'
import {
  AlertTriangle,
  ArrowRight,
  Check,
  ChevronDown,
  ImagePlus,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  Send,
  Sparkles,
  Trash2,
} from 'lucide-react'
import {
  LIVE_DIRECTOR_MIC_RIG_LABELS,
  LIVE_DIRECTOR_ROLE_LABELS,
  LIVE_DIRECTOR_SINGER_INSTRUMENT_LABELS,
  resolveLiveDirectorPerformanceRig,
  type LiveDirectorConceptProposal,
  type LiveDirectorMicRig,
  type LiveDirectorProjectPlan,
  type LiveDirectorReference,
  type LiveDirectorReferenceRole,
  type LiveDirectorSingerInstrument,
  type LiveDirectorWorkspaceSnapshot,
} from '@shared/liveDirector/contracts'
import type { Channel } from '@shared/types'
import { AttentionLine } from '../aiStudio/studio/studioScoreParts'

const BASE_ROLES = new Set<LiveDirectorReferenceRole>(['singer', 'co_singer', 'band', 'microphone', 'venue', 'instrument'])

const fieldCls =
  'min-h-9 w-full rounded-lg border border-border-soft bg-input px-3 py-2 text-body-sm text-text placeholder:text-muted-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 disabled:opacity-45'
const btnPrimaryCls =
  'inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-xl bg-accent px-4 text-body-sm font-semibold text-on-accent transition-colors hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 disabled:opacity-45'
const btnSecondaryCls =
  'inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-lg bg-elevated px-3 text-body-sm font-medium text-text transition-colors hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 disabled:opacity-45'

function describeArtistFormation(cast: LiveDirectorWorkspaceSnapshot['artistCast']): string {
  if (!cast) return ''
  if (cast.bandMembers.length > 0) return `${cast.bandMembers.length} integrante(s)`
  if (cast.formationType === 'band' || cast.bandSheetPath) {
    return cast.bandSheetPath ? 'Banda oficial (BandSheet)' : 'Formação em banda'
  }
  return 'Artista solo'
}

export interface LiveDirectorStageStepProps {
  workspace: LiveDirectorWorkspaceSnapshot | null
  plan: LiveDirectorProjectPlan
  channels: Channel[]
  previews: Record<string, string>
  userBrief: string
  hasMusicPlan: boolean
  providerReady: boolean
  mismatchedArtistName: string | null
  busy: string | null
  onChangeUserBrief: (val: string) => void
  onChangeSecondaryChannel: (channelId: string) => void
  onProposeConcepts: () => void
  onUploadReferences: () => void
  onApplyProposal: (proposal: LiveDirectorConceptProposal) => void
  onClearStaleConcept: (andPropose: boolean) => void
  onApplyStandardKit: () => void
  onSendToFlow: (target: 'references_sheets' | 'references_stage') => void
  onSyncFlow: () => void
  onUpdatePlanLocal: (next: LiveDirectorProjectPlan) => void
  onPersistPlan: (next: LiveDirectorProjectPlan, okMsg?: string) => void
  onGoToDirection: () => void
}

/**
 * Etapa 2 — Palco e Elenco (visual-first no padrão Luz ambiente):
 * Topo assimétrico: 16:9 do Palco com Todos em destaque à esquerda + Elenco, conceito e travas físicas à direita.
 * Propostas de conceito e formulários detalhados ficam recolhidos quando o show já tem conceito ativo.
 * Abaixo: Bíblia Visual em 2 passos claros (1º 4 Pranchas Base → 2º Palco com Todos) com 1 botão principal óbvio.
 */
export function LiveDirectorStageStep({
  workspace,
  plan,
  channels,
  previews,
  userBrief,
  hasMusicPlan,
  providerReady,
  mismatchedArtistName,
  busy,
  onChangeUserBrief,
  onChangeSecondaryChannel,
  onProposeConcepts,
  onUploadReferences,
  onApplyProposal,
  onClearStaleConcept,
  onApplyStandardKit,
  onSendToFlow,
  onSyncFlow,
  onUpdatePlanLocal,
  onPersistPlan,
  onGoToDirection,
}: LiveDirectorStageStepProps) {
  const [showProposals, setShowProposals] = useState(!plan.concept)
  const [editingPromptIds, setEditingPromptIds] = useState<Record<string, boolean>>({})

  const cast = workspace?.artistCast ?? null
  const secondaryCast = workspace?.secondaryArtistCast ?? null
  const isDuet = Boolean(secondaryCast)
  const singerCastPath = cast?.characterSheetPath || cast?.primaryPhotoPath || null
  const coSingerCastPath = secondaryCast?.characterSheetPath || secondaryCast?.primaryPhotoPath || null
  const bandCastPath = cast?.bandSheetPath || null
  const secondaryChannelOptions = channels.filter((ch) => ch.id !== (plan.channelId ?? ''))

  const baseRefs = plan.references.filter((r) => BASE_ROLES.has(r.role))
  const stageRefs = plan.references.filter((r) => !BASE_ROLES.has(r.role))
  const baseApproved = baseRefs.filter((r) => Boolean(r.filePath))
  const basePending = baseRefs.filter((r) => !r.filePath && r.prompt.trim())
  const stageApproved = stageRefs.filter((r) => Boolean(r.filePath))
  const stagePending = stageRefs.filter((r) => !r.filePath && r.prompt.trim())

  const stageHeroRef = stageRefs.find((r) => r.role === 'stage' && r.filePath) ?? stageRefs[0] ?? null
  const heroPreviewUrl =
    (stageHeroRef?.filePath ? previews[stageHeroRef.filePath] : null) ??
    (singerCastPath ? previews[singerCastPath] : null) ??
    null

  const hasBandCast = Boolean(
    cast?.formationType === 'band' || cast?.bandSheetPath || (cast?.bandMembers.length ?? 0) > 0,
  )
  const expectedBaseRoles: LiveDirectorReferenceRole[] = [
    'singer',
    ...(isDuet ? (['co_singer'] as const) : []),
    ...(hasBandCast ? (['band'] as const) : []),
    'microphone',
    'venue',
  ]
  const presentRoles = new Set(plan.references.map((r) => r.role))
  const missingStandardKit =
    expectedBaseRoles.some((role) => !presentRoles.has(role)) || !presentRoles.has('stage')

  const step1Done = baseRefs.length > 0 && basePending.length === 0
  const step2Done = stageRefs.length > 0 && stagePending.length === 0

  let primaryLabel = ''
  let primaryHint = ''
  let primaryAction = () => {}
  let primaryBusy = false
  let primaryDisabled = false

  if (plan.references.length === 0) {
    primaryLabel = 'Montar Kit Visual do Show'
    primaryHint = isDuet
      ? 'Cria as Pranchas Base dos dois cantores + Microfone + Cenário e o Palco com Todos em dueto.'
      : 'Cria os 4 prompts das Pranchas Base + o Palco com Todos para gerar no Flow.'
    primaryAction = onApplyStandardKit
    primaryBusy = busy === 'kit_refs'
  } else if (!step1Done) {
    primaryLabel = `1º · Gerar Pranchas Base (${basePending.length})`
    primaryHint = isDuet
      ? 'Gere primeiro Cantor 1, Cantor 2, Banda, Microfone (fundo branco) e Cenário no Estúdio Flow.'
      : 'Gere primeiro Cantor, Banda, Microfone (fundo branco) e Cenário no Estúdio Flow.'
    primaryAction = () => onSendToFlow('references_sheets')
    primaryBusy = busy === 'flow_references_sheets'
    primaryDisabled = basePending.length === 0
  } else if (!step2Done) {
    primaryLabel = `2º · Gerar Palco com Todos (${stagePending.length})`
    primaryHint =
      stagePending.length > 0
        ? isDuet
          ? 'Pranchas dos dois cantores aprovadas — agora o Flow junta ambos no palco mestre do dueto.'
          : 'Pranchas base aprovadas — agora o Flow junta todos no palco mestre do show.'
        : 'Adicione ou complete o kit visual para incluir o Palco com Todos.'
    primaryAction = () => onSendToFlow('references_stage')
    primaryBusy = busy === 'flow_references_stage'
    primaryDisabled = stagePending.length === 0
  } else {
    primaryLabel = 'Avançar para Direção'
    primaryHint = 'Palco com Todos e pranchas aprovados — hora de criar o roteiro em 2 camadas.'
    primaryAction = onGoToDirection
  }

  const stagePromptText = stageRefs.find((r) => r.role === 'stage')?.prompt ?? ''
  const resolvedRig = plan.concept ? resolveLiveDirectorPerformanceRig(plan.concept, stagePromptText) : null

  const togglePromptEdit = (id: string) =>
    setEditingPromptIds((prev) => ({ ...prev, [id]: !prev[id] }))

  const renderRefTile = (ref: LiveDirectorReference, wide = false) => {
    const ready = Boolean(ref.filePath)
    const imgUrl = ref.filePath ? previews[ref.filePath] : null
    const showPrompt = !ready || Boolean(editingPromptIds[ref.id])

    return (
      <article
        key={ref.id}
        className="flex min-w-0 flex-col overflow-hidden rounded-xl bg-bg transition-colors"
      >
        {/* Imagem 16:9 protagonista quando pronta */}
        {imgUrl ? (
          <div className={`relative w-full overflow-hidden bg-night ${wide ? 'aspect-[21/9]' : 'aspect-video'}`}>
            <img
              src={imgUrl}
              alt={ref.label}
              className="h-full w-full object-cover"
            />
            <span className="absolute left-2.5 top-2.5 inline-flex items-center gap-1 rounded-full bg-night/80 px-2.5 py-0.5 text-xs font-semibold text-success backdrop-blur-xs">
              <Check className="h-3 w-3" aria-hidden="true" />
              Aprovada
            </span>
          </div>
        ) : (
          <div className={`flex items-center justify-center bg-surface px-4 text-center ${wide ? 'h-28' : 'h-24'}`}>
            <span className="text-xs text-muted">
              Aguardando geração no Estúdio Flow
            </span>
          </div>
        )}

        <div className="flex flex-1 flex-col gap-2 p-3">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="text-xs font-semibold text-accent">
                {LIVE_DIRECTOR_ROLE_LABELS[ref.role]}
              </p>
              <p className="truncate text-body-sm font-medium text-text" title={ref.label}>
                {ref.label}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              {ready && (
                <button
                  type="button"
                  className="rounded-lg p-1.5 text-muted transition-colors hover:bg-hover hover:text-text"
                  aria-label="Ver ou editar prompt"
                  title="Ver ou editar prompt"
                  onClick={() => togglePromptEdit(ref.id)}
                >
                  <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}
              <button
                type="button"
                className="rounded-lg p-1.5 text-muted transition-colors hover:bg-hover hover:text-danger"
                aria-label="Remover referência"
                title="Remover referência"
                onClick={() =>
                  onPersistPlan({
                    ...plan,
                    references: plan.references.filter((r) => r.id !== ref.id),
                  })
                }
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>

          {showPrompt && (
            <div className="space-y-2">
              <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                <select
                  aria-label={`Papel de ${ref.label}`}
                  className={`${fieldCls} h-8 min-w-0 text-xs`}
                  value={ref.role}
                  disabled={Boolean(busy)}
                  onChange={(e) => {
                    const nextRole = e.target.value as LiveDirectorReferenceRole
                    const nextRefs = plan.references.map((r) =>
                      r.id === ref.id ? { ...r, role: nextRole } : r,
                    )
                    onPersistPlan({ ...plan, references: nextRefs })
                  }}
                >
                  {Object.entries(LIVE_DIRECTOR_ROLE_LABELS).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  aria-label={`Nome de ${ref.label}`}
                  className={`${fieldCls} h-8 text-xs`}
                  value={ref.label}
                  disabled={Boolean(busy)}
                  placeholder="Nome da referência"
                  onChange={(e) => {
                    const nextRefs = plan.references.map((r) =>
                      r.id === ref.id ? { ...r, label: e.target.value } : r,
                    )
                    onUpdatePlanLocal({ ...plan, references: nextRefs })
                  }}
                  onBlur={() => onPersistPlan(plan)}
                />
              </div>
              <textarea
                rows={3}
                aria-label={`Prompt de ${ref.label}`}
                className={`${fieldCls} text-xs`}
                placeholder="Prompt em inglês para gerar esta referência no Atlas Flow…"
                value={ref.prompt}
                onChange={(e) => {
                  const next = plan.references.map((r) =>
                    r.id === ref.id ? { ...r, prompt: e.target.value } : r,
                  )
                  onUpdatePlanLocal({ ...plan, references: next })
                }}
                onBlur={() => onPersistPlan(plan)}
              />
            </div>
          )}
        </div>
      </article>
    )
  }

  return (
    <section className="min-w-0 space-y-5">
      {mismatchedArtistName && cast && (
        <AttentionLine
          tone="caution"
          action={`Limpar e propor para ${cast.stageName}`}
          onAction={() => onClearStaleConcept(true)}
        >
          O conceito salvo cita <strong>“{mismatchedArtistName}”</strong>, mas o cantor ativo é{' '}
          <strong>{cast.stageName}</strong>.
        </AttentionLine>
      )}

      {/* Bloco 1: Palco em Destaque (16:9) + Controle de Conceito e Travas Físicas */}
      <div className="grid min-w-0 gap-5 xl:grid-cols-[minmax(0,1.22fr)_minmax(0,1fr)]">
        {/* Hero visual 16:9 (Luz ambiente: o clipe/palco vem primeiro!) */}
        <div className="relative min-w-0 overflow-hidden rounded-2xl bg-card shadow-card">
          {heroPreviewUrl ? (
            <div className="relative aspect-video w-full bg-night">
              <img
                src={heroPreviewUrl}
                alt={plan.concept?.title || 'Palco do show'}
                className="h-full w-full object-cover"
              />
              <div className="pointer-events-none absolute inset-x-0 bottom-0 h-28 bg-gradient-to-t from-night/90 via-night/45 to-transparent" />
              <div className="absolute inset-x-4 bottom-3.5 flex flex-wrap items-end justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-display text-title font-bold text-text">
                    {plan.concept?.title ?? 'Palco do show'}
                  </p>
                  <p className="mt-0.5 line-clamp-1 text-xs text-muted">
                    {plan.concept?.venue || 'Defina o conceito ao lado para gerar o Palco com Todos'}
                  </p>
                </div>
                <span className="rounded-full bg-night/75 px-2.5 py-1 text-xs font-semibold tabular-nums text-text backdrop-blur-xs">
                  {baseApproved.length + stageApproved.length}/{plan.references.length} refs prontas
                </span>
              </div>
            </div>
          ) : (
            <div className="flex aspect-video w-full flex-col items-center justify-center bg-night/60 p-6 text-center">
              <Sparkles className="h-7 w-7 text-accent" aria-hidden="true" />
              <p className="mt-3 font-display text-title font-semibold text-text">
                {plan.concept?.title ?? 'Onde vai acontecer este show?'}
              </p>
              <p className="mt-1 max-w-md text-body-sm text-muted">
                Descreva a ideia ao lado para a IA propor 3 conceitos completos (Cantor + Banda + Microfone + Cenário + Palco com Todos) ou suba suas imagens prontas.
              </p>
            </div>
          )}

          {/* Mini-faixa discreta do elenco oficial carregado do perfil do artista (solo ou dueto) */}
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-t border-border-soft">
            <div className="flex items-center gap-3 min-w-0 flex-1 basis-52">
              <div className="flex -space-x-2 shrink-0">
                {singerCastPath && previews[singerCastPath] && (
                  <img
                    src={previews[singerCastPath]}
                    alt={cast?.stageName ?? 'Cantor 1'}
                    className="h-9 w-9 rounded-full border-2 border-card object-cover"
                  />
                )}
                {coSingerCastPath && previews[coSingerCastPath] && (
                  <img
                    src={previews[coSingerCastPath]}
                    alt={secondaryCast?.stageName ?? 'Cantor 2'}
                    className="h-9 w-9 rounded-full border-2 border-card object-cover"
                  />
                )}
                {bandCastPath && previews[bandCastPath] && (
                  <img
                    src={previews[bandCastPath]}
                    alt="Banda oficial"
                    className="h-9 w-9 rounded-full border-2 border-card object-cover"
                  />
                )}
              </div>
              <div className="min-w-0">
                <p className="truncate text-body-sm font-semibold text-text">
                  {secondaryCast
                    ? `${cast?.stageName ?? 'Cantor 1'} & ${secondaryCast.stageName}`
                    : cast?.stageName ?? 'Nenhum cantor selecionado'}
                </p>
                <p className="truncate text-xs text-muted">
                  {secondaryCast
                    ? `Dueto oficial · ${describeArtistFormation(cast)} · 2 CharacterSheets vinculadas`
                    : cast?.hasProfile
                      ? `${describeArtistFormation(cast)} · Anexo automático no Flow ativo`
                      : 'Selecione um cantor no topo para anexar CharacterSheet e BandSheet'}
                </p>
              </div>
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-2">
              {secondaryChannelOptions.length > 0 && (
                <select
                  aria-label="2º Cantor (Dueto / Participação)"
                  title="Adicionar ou trocar 2º cantor para criar um show em dueto"
                  className="h-8 max-w-44 rounded-lg border border-border-soft bg-input px-2.5 text-xs text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 disabled:opacity-45"
                  value={plan.secondaryChannelId ?? ''}
                  disabled={Boolean(busy)}
                  onChange={(e) => onChangeSecondaryChannel(e.target.value)}
                >
                  <option value="">+ 2º cantor (Dueto)…</option>
                  {secondaryChannelOptions.map((ch) => (
                    <option key={ch.id} value={ch.id}>
                      Feat: {ch.name}
                    </option>
                  ))}
                </select>
              )}
              {(cast?.distinctiveMarks || secondaryCast?.distinctiveMarks) && (
                <span
                  className="max-w-44 truncate rounded-full bg-elevated px-2.5 py-1 text-xs text-muted"
                  title={[cast?.distinctiveMarks, secondaryCast?.distinctiveMarks].filter(Boolean).join(' | ')}
                >
                  Tatuagens preservadas
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Painel direito: Conceito + Travas Físicas do Show */}
        <div className="flex min-w-0 flex-col justify-between gap-4 rounded-2xl bg-card p-5 shadow-card">
          <div className="space-y-3">
            <div>
              <h2 className="text-body-lg font-semibold text-text">Conceito do palco</h2>
              <p className="mt-0.5 text-xs text-muted">
                Diga o cenário desejado para propor 3 shows distintos ou suba suas próprias fotos de referência.
              </p>
            </div>

            <input
              type="text"
              className={fieldCls}
              value={userBrief}
              disabled={Boolean(busy)}
              onChange={(e) => onChangeUserBrief(e.target.value)}
              placeholder="Ex.: gramado verde ao pôr do sol com passarela de madeira…"
            />

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className={plan.concept ? btnSecondaryCls : btnPrimaryCls}
                disabled={Boolean(busy) || !hasMusicPlan || !providerReady}
                onClick={() => {
                  setShowProposals(true)
                  onProposeConcepts()
                }}
              >
                {busy === 'concepts' ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Sparkles className="h-4 w-4" aria-hidden="true" />
                )}
                <span>Propor 3 conceitos</span>
              </button>
              <button
                type="button"
                className={btnSecondaryCls}
                disabled={Boolean(busy)}
                onClick={onUploadReferences}
              >
                <ImagePlus className="h-4 w-4" aria-hidden="true" />
                <span>Subir fotos</span>
              </button>
              {plan.conceptProposals.length > 0 && plan.concept && (
                <button
                  type="button"
                  className={btnSecondaryCls}
                  onClick={() => setShowProposals((v) => !v)}
                >
                  <span>Trocar conceito ({plan.conceptProposals.length})</span>
                  <ChevronDown
                    className={`h-3.5 w-3.5 transition-transform ${showProposals ? 'rotate-180' : ''}`}
                    aria-hidden="true"
                  />
                </button>
              )}
            </div>

            <p className="text-xs text-muted-2">
              IA recebe via visão:{' '}
              <strong className="text-text">
                {[
                  singerCastPath ? (isDuet ? `CharacterSheet (${cast?.stageName})` : 'CharacterSheet') : null,
                  coSingerCastPath ? `CharacterSheet (${secondaryCast?.stageName})` : null,
                  bandCastPath ? 'BandSheet' : null,
                  plan.references.some((r) => Boolean(r.filePath))
                    ? `${plan.references.filter((r) => Boolean(r.filePath)).length} foto(s) do show`
                    : null,
                ]
                  .filter(Boolean)
                  .join(' + ') || 'ficha textual'}
              </strong>{' '}
              · letra completa e cortes · anti-invenção ativa.
            </p>
          </div>

          {/* Travas físicas do show (microfone + instrumento) sempre visíveis e fáceis */}
          {plan.concept && resolvedRig && (
            <div className="space-y-3 border-t border-border-soft pt-4">
              <p className="text-xs font-semibold text-text">
                Travas físicas de continuidade (valem em 100% das cenas)
              </p>
              <div className="grid min-w-0 gap-2.5">
                <label className="min-w-0 text-xs text-muted">
                  Microfone do cantor
                  <select
                    aria-label="Trava de microfone do show"
                    className={`${fieldCls} mt-1`}
                    value={resolvedRig.micRig}
                    disabled={Boolean(busy) || resolvedRig.singerInstrument !== 'none'}
                    onChange={(e) => {
                      const nextRig = e.target.value as LiveDirectorMicRig
                      onPersistPlan(
                        {
                          ...plan,
                          concept: {
                            ...plan.concept!,
                            micRig: nextRig,
                            singerInstrument: resolvedRig.singerInstrument,
                          },
                        },
                        `Microfone travado: ${LIVE_DIRECTOR_MIC_RIG_LABELS[nextRig]}`,
                      )
                    }}
                  >
                    {Object.entries(LIVE_DIRECTOR_MIC_RIG_LABELS).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="min-w-0 text-xs text-muted">
                  Instrumento do cantor
                  <select
                    aria-label="Instrumento do cantor no show"
                    className={`${fieldCls} mt-1`}
                    value={resolvedRig.singerInstrument}
                    disabled={Boolean(busy)}
                    onChange={(e) => {
                      const nextInst = e.target.value as LiveDirectorSingerInstrument
                      const nextRig: LiveDirectorMicRig =
                        nextInst !== 'none' ? 'stand_fixed' : resolvedRig.micRig
                      onPersistPlan(
                        {
                          ...plan,
                          concept: {
                            ...plan.concept!,
                            singerInstrument: nextInst,
                            micRig: nextRig,
                          },
                        },
                        `Instrumento travado: ${LIVE_DIRECTOR_SINGER_INSTRUMENT_LABELS[nextInst]}`,
                      )
                    }}
                  >
                    {Object.entries(LIVE_DIRECTOR_SINGER_INSTRUMENT_LABELS).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              {/* Detalhes editáveis do conceito recolhidos por padrão */}
              <details className="pt-1">
                <summary className="cursor-pointer select-none text-xs font-medium text-muted hover:text-text">
                  Editar texto do conceito (local, luz, figurino e banda)
                </summary>
                <div className="mt-3 space-y-2.5">
                  <label className="block text-xs text-muted">
                    Título
                    <input
                      className={`${fieldCls} mt-1`}
                      value={plan.concept.title}
                      onChange={(e) =>
                        onUpdatePlanLocal({
                          ...plan,
                          concept: { ...plan.concept!, title: e.target.value },
                        })
                      }
                      onBlur={() => onPersistPlan(plan)}
                    />
                  </label>
                  <label className="block text-xs text-muted">
                    Local / Palco
                    <textarea
                      rows={2}
                      className={`${fieldCls} mt-1`}
                      value={plan.concept.venue}
                      onChange={(e) =>
                        onUpdatePlanLocal({
                          ...plan,
                          concept: { ...plan.concept!, venue: e.target.value },
                        })
                      }
                      onBlur={() => onPersistPlan(plan)}
                    />
                  </label>
                  <label className="block text-xs text-muted">
                    Paleta de iluminação
                    <input
                      className={`${fieldCls} mt-1`}
                      value={plan.concept.lightingPalette}
                      onChange={(e) =>
                        onUpdatePlanLocal({
                          ...plan,
                          concept: { ...plan.concept!, lightingPalette: e.target.value },
                        })
                      }
                      onBlur={() => onPersistPlan(plan)}
                    />
                  </label>
                  <div className="flex justify-end gap-2 pt-1">
                    <button
                      type="button"
                      className={btnSecondaryCls}
                      disabled={Boolean(busy)}
                      onClick={() => onClearStaleConcept(false)}
                    >
                      Limpar conceito
                    </button>
                  </div>
                </div>
              </details>
            </div>
          )}
        </div>
      </div>

      {/* Propostas de 3 conceitos (visível apenas quando não há conceito ativo ou quando usuário abre para trocar) */}
      {plan.conceptProposals.length > 0 && (showProposals || !plan.concept) && (
        <div className="rounded-2xl bg-card p-5 shadow-card space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-body-lg font-semibold text-text">Propostas de direção para o show</h3>
            {plan.concept && (
              <button
                type="button"
                className="text-xs font-medium text-muted hover:text-text"
                onClick={() => setShowProposals(false)}
              >
                Ocultar propostas
              </button>
            )}
          </div>
          <div className="grid min-w-0 gap-3 lg:grid-cols-3">
            {plan.conceptProposals.map((prop) => {
              const chosen = plan.concept?.id === prop.id
              return (
                <article
                  key={prop.id}
                  className={`flex min-w-0 flex-col justify-between rounded-xl p-4 transition-colors ${
                    chosen ? 'bg-elevated ring-1 ring-accent' : 'bg-bg hover:bg-surface'
                  }`}
                >
                  <div className="space-y-1.5">
                    <h4 className="text-body-lg font-semibold text-text">{prop.title}</h4>
                    <p className="text-xs text-muted line-clamp-3">{prop.venue}</p>
                    <p className="text-xs text-muted-2 line-clamp-2">
                      <strong className="text-muted">Luz:</strong> {prop.lightingPalette}
                    </p>
                  </div>
                  <button
                    type="button"
                    className={`${chosen ? btnSecondaryCls : btnPrimaryCls} mt-4 w-full`}
                    disabled={Boolean(busy)}
                    onClick={() => {
                      setShowProposals(false)
                      onApplyProposal(prop)
                    }}
                  >
                    {chosen ? 'Conceito ativo' : 'Usar este conceito'}
                  </button>
                </article>
              )
            })}
          </div>
        </div>
      )}

      {/* Bloco 2: Bíblia Visual em 2 passos claros (1º 4 Pranchas Base → 2º Palco com Todos) */}
      <div className="min-w-0 rounded-2xl bg-card p-5 shadow-card space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-border-soft pb-4">
          <div className="min-w-0 flex-1 basis-60">
            <h2 className="text-body-lg font-semibold text-text">
              Bíblia Visual do show ({baseApproved.length + stageApproved.length}/{plan.references.length})
            </h2>
            <p className="mt-0.5 text-body-sm text-muted">{primaryHint}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              className={btnPrimaryCls}
              disabled={Boolean(busy) || primaryDisabled}
              onClick={primaryAction}
            >
              {primaryBusy ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : step1Done && step2Done ? (
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Send className="h-4 w-4" aria-hidden="true" />
              )}
              <span>{primaryLabel}</span>
            </button>
            {missingStandardKit && plan.references.length > 0 && (
              <button
                type="button"
                className={btnSecondaryCls}
                disabled={Boolean(busy)}
                onClick={onApplyStandardKit}
              >
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Completar kit</span>
              </button>
            )}
            {plan.flowLinks.referencesBatchId && (
              <button
                type="button"
                className={btnSecondaryCls}
                disabled={Boolean(busy)}
                onClick={onSyncFlow}
              >
                {busy === 'sync_flow' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>Sincronizar</span>
              </button>
            )}
            <button
              type="button"
              className={btnSecondaryCls}
              disabled={Boolean(busy)}
              onClick={() => {
                const added: LiveDirectorReference = {
                  id: `ref-m-${Date.now().toString(36)}`,
                  role: 'venue',
                  label: 'Nova referência',
                  prompt: '',
                  filePath: null,
                  source: 'flow_planned',
                  approved: false,
                }
                onPersistPlan({ ...plan, references: [...plan.references, added] })
              }}
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Referência</span>
            </button>
          </div>
        </div>

        {plan.references.length > 0 ? (
          <div className="space-y-5">
            {/* Passo 1: 4 Pranchas Base em grade horizontal limpa */}
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span
                    className={`grid h-5 w-5 place-items-center rounded-full text-xs font-semibold tabular-nums ${
                      step1Done ? 'bg-success/15 text-success' : 'bg-accent text-on-accent'
                    }`}
                  >
                    {step1Done ? <Check className="h-3 w-3" aria-hidden="true" /> : '1'}
                  </span>
                  <h3 className="text-body-sm font-semibold text-text">
                    Pranchas base ({baseApproved.length}/{baseRefs.length})
                  </h3>
                </div>
                <span className="text-xs text-muted">
                  {isDuet
                    ? 'Cantor 1 (Look) · Cantor 2 (Look) · Banda (Look) · Microfone · Cenário vazio'
                    : 'Cantor (Look) · Banda (Look) · Microfone · Cenário vazio'}
                </span>
              </div>
              <div className="grid min-w-0 gap-3 sm:grid-cols-2 xl:grid-cols-4">
                {baseRefs.map((ref) => renderRefTile(ref))}
              </div>
            </div>

            {/* Passo 2: Palco com Todos (referência mestre espacial) */}
            {stageRefs.length > 0 && (
              <div className="space-y-3 border-t border-border-soft pt-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span
                      className={`grid h-5 w-5 place-items-center rounded-full text-xs font-semibold tabular-nums ${
                        step2Done
                          ? 'bg-success/15 text-success'
                          : step1Done
                            ? 'bg-accent text-on-accent'
                            : 'bg-elevated text-muted'
                      }`}
                    >
                      {step2Done ? <Check className="h-3 w-3" aria-hidden="true" /> : '2'}
                    </span>
                    <h3 className="text-body-sm font-semibold text-text">
                      Palco com Todos — mapa espacial mestre ({stageApproved.length}/{stageRefs.length})
                    </h3>
                  </div>
                  <span className="text-xs text-muted">
                    Junta as 4 pranchas aprovadas e trava as posições de todos nos frames do show
                  </span>
                </div>
                <div className="grid min-w-0 gap-3 md:grid-cols-2">
                  {stageRefs.map((ref) => renderRefTile(ref, stageRefs.length === 1))}
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="py-10 text-center">
            <AlertTriangle className="mx-auto h-6 w-6 text-muted-2" aria-hidden="true" />
            <p className="mt-2 text-body-sm text-muted">
              Escolha um conceito acima ou clique em <strong className="text-text">Montar Kit Visual do Show</strong> para criar as referências base.
            </p>
          </div>
        )}
      </div>
    </section>
  )
}
