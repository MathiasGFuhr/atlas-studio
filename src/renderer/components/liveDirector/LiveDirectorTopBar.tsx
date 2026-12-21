import { useEffect, useRef, useState } from 'react'
import {
  ArrowLeft,
  BrainCircuit,
  Check,
  ChevronRight,
  FolderOpen,
  Plus,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react'
import type {
  LiveDirectorProjectPlan,
  LiveDirectorWorkspaceSnapshot,
} from '@shared/liveDirector/contracts'
import type { NeuralChatProvider } from '@shared/neural/contracts'
import type { MusicTrack } from '@shared/musicAnalysis'
import type { Channel, Project } from '@shared/types'
import { ProgressRail } from '../aiStudio/studio/studioScoreParts'

export type LiveDirectorStepId = 'music' | 'concept' | 'direction' | 'frames' | 'videos'

export interface LiveDirectorStepMeta {
  id: LiveDirectorStepId
  num: string
  label: string
  hint: string
  ready: boolean
}

export interface LiveDirectorTopBarProps {
  artistName: string
  projects: Project[]
  selectedProjectId: string
  selectedProject: Project | null
  channels: Channel[]
  tracks: MusicTrack[]
  selectedTrackId: string
  workspace: LiveDirectorWorkspaceSnapshot | null
  plan: LiveDirectorProjectPlan | null
  provider: NeuralChatProvider
  busy: string | null
  step: LiveDirectorStepId
  steps: LiveDirectorStepMeta[]
  onBackToArtists: () => void
  onBackToArtistShows: () => void
  onSelectProject: (id: string) => void
  onOpenCreateProject: () => void
  onChangeChannel: (channelId: string) => void
  onChangeSecondaryChannel: (channelId: string) => void
  onSelectProvider: (provider: NeuralChatProvider) => void
  onChooseProjectFolder: () => void
  onOpenNeuralDrawer: () => void
  onDeleteCurrentShow?: () => void
  onNavigateStep: (step: LiveDirectorStepId) => void
}

const compactSelectCls =
  'h-9 rounded-lg border border-border-soft bg-input px-2.5 text-body-sm text-text transition-colors hover:border-border-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 disabled:opacity-45'
const btnSubtleCls =
  'inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-lg border border-border-soft bg-elevated px-3 text-body-sm font-medium text-text transition-colors hover:border-border-strong hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 disabled:opacity-45'

function fmtDuration(sec: number): string {
  const safe = Math.max(0, Math.floor(sec))
  return `${Math.floor(safe / 60)}:${String(safe % 60).padStart(2, '0')}`
}

function shortFolderTail(fullPath: string | null | undefined): string {
  if (!fullPath) return 'Pasta da música'
  const parts = fullPath.split(/[\\/]/).filter(Boolean)
  if (parts.length <= 2) return fullPath
  return `…\\${parts.slice(-2).join('\\')}`
}

function formatShortStamp(iso: string | null | undefined): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const dd = String(d.getDate()).padStart(2, '0')
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const hh = String(d.getHours()).padStart(2, '0')
  const mi = String(d.getMinutes()).padStart(2, '0')
  return `${dd}/${mm} ${hh}:${mi}`
}

/**
 * Cabeçalho limpo do Live Director (padrão Luz ambiente):
 * concentra show ativo, cantor, música e ajustes técnicos em uma única faixa calma,
 * seguida pela trilha horizontal de 5 etapas com barra fina de progresso real.
 */
export function LiveDirectorTopBar({
  artistName,
  projects,
  selectedProjectId,
  selectedProject,
  channels,
  tracks,
  selectedTrackId,
  workspace,
  plan,
  provider,
  busy,
  step,
  steps,
  onBackToArtists,
  onBackToArtistShows,
  onSelectProject,
  onOpenCreateProject,
  onChangeChannel,
  onChangeSecondaryChannel,
  onSelectProvider,
  onChooseProjectFolder,
  onOpenNeuralDrawer,
  onDeleteCurrentShow,
  onNavigateStep,
}: LiveDirectorTopBarProps) {
  const [settingsOpen, setSettingsOpen] = useState(false)
  const settingsRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!settingsOpen) return
    const onDown = (ev: MouseEvent) => {
      if (settingsRef.current && !settingsRef.current.contains(ev.target as Node)) {
        setSettingsOpen(false)
      }
    }
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setSettingsOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [settingsOpen])

  const activeProvider = workspace?.providers.find((p) => p.id === provider) ?? null
  const activeTrack = tracks.find((t) => t.id === selectedTrackId) ?? null
  const completedSteps = steps.filter((s) => s.ready).length
  const navBlocked = busy === 'create_project' || busy === 'change_channel'

  const nameCounts = new Map<string, number>()
  for (const p of projects) {
    const key = p.name.trim().toLowerCase()
    nameCounts.set(key, (nameCounts.get(key) ?? 0) + 1)
  }

  return (
    <header className="min-w-0 space-y-4">
      {/* Navegação de volta para a galeria de cantores / shows do cantor */}
      <nav aria-label="Navegação do Live Director" className="flex flex-wrap items-center gap-1.5 text-body-sm text-muted">
        <button
          type="button"
          onClick={onBackToArtistShows}
          className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 -ml-2 font-medium text-muted transition-colors hover:bg-hover hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{artistName}</span>
        </button>
        <ChevronRight className="h-3.5 w-3.5 text-muted-2" aria-hidden="true" />
        <button
          type="button"
          onClick={onBackToArtists}
          className="rounded-lg px-2 py-1 text-xs text-muted-2 transition-colors hover:bg-hover hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
        >
          Todos os cantores
        </button>
      </nav>

      {/* Linha principal do show: título + seletores essenciais sem caixas aninhadas */}
      <div className="flex flex-wrap items-end justify-between gap-3 sm:gap-4">
        <div className="min-w-0 flex-1 basis-64">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="break-words font-display text-headline font-bold tracking-tight text-text">
              {selectedProject?.name ?? 'Live Director'}
            </h1>
            {plan?.concept?.title && (
              <span className="max-w-full truncate rounded-full bg-elevated px-2.5 py-0.5 text-xs font-medium text-muted">
                {plan.concept.title}
              </span>
            )}
          </div>
          <p className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-body-sm text-muted">
            <span>
              {workspace?.secondaryArtistCast
                ? `${workspace.artistCast?.stageName ?? 'Cantor 1'} & ${workspace.secondaryArtistCast.stageName}`
                : workspace?.artistCast?.stageName ?? 'Escolha um cantor ou banda'}
            </span>
            {workspace?.secondaryArtistCast && (
              <span className="rounded-full bg-track-video-surface px-2 py-0.5 text-xs font-medium text-track-video">
                Dueto
              </span>
            )}
            {activeTrack && (
              <>
                <span aria-hidden="true" className="text-border-strong">·</span>
                <span className="tabular-nums">
                  {fmtDuration(activeTrack.duration)}
                  {plan?.bpm ? ` · ${Math.round(plan.bpm)} BPM` : ''}
                </span>
              </>
            )}
            <span aria-hidden="true" className="text-border-strong">·</span>
            <button
              type="button"
              onClick={onChooseProjectFolder}
              disabled={Boolean(busy) || !selectedProjectId}
              title={selectedProject?.projectFolderPath ?? 'Vincular pasta do show'}
              className="inline-flex min-w-0 max-w-full items-center gap-1 text-muted transition-colors hover:text-text disabled:opacity-45"
            >
              <FolderOpen className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="max-w-[min(14rem,60vw)] truncate">{shortFolderTail(selectedProject?.projectFolderPath)}</span>
            </button>
          </p>
        </div>

        {/* Controles operacionais compactos */}
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <select
            aria-label="Projeto musical"
            className={`${compactSelectCls} min-w-0 max-w-[11.5rem] sm:max-w-48`}
            value={selectedProjectId}
            disabled={navBlocked}
            onChange={(e) => onSelectProject(e.target.value)}
          >
            {projects.length === 0 && <option value="">Sem projeto</option>}
            {projects.map((p) => {
              const dup = (nameCounts.get(p.name.trim().toLowerCase()) ?? 0) > 1
              const stamp = dup ? formatShortStamp(p.createdAt) : ''
              return (
                <option key={p.id} value={p.id}>
                  {stamp ? `${p.name} · ${stamp}` : p.name}
                </option>
              )
            })}
          </select>

          <select
            aria-label="Cantor ou banda oficial"
            className={`${compactSelectCls} min-w-0 max-w-[10.5rem] sm:max-w-44`}
            value={plan?.channelId ?? ''}
            disabled={Boolean(busy) || !selectedProjectId}
            onChange={(e) => onChangeChannel(e.target.value)}
          >
            <option value="">Cantor / Banda…</option>
            {channels.map((ch) => (
              <option key={ch.id} value={ch.id}>
                {ch.name}
              </option>
            ))}
          </select>

          {channels.length > 1 && (
            <select
              aria-label="2º Cantor (Dueto / Participação)"
              title="Escolher 2º cantor para gravar este show em dueto"
              className={`${compactSelectCls} min-w-0 max-w-[11rem] sm:max-w-44 ${
                plan?.secondaryChannelId
                  ? 'border-track-video/55 bg-track-video-surface font-medium text-text'
                  : ''
              }`}
              value={plan?.secondaryChannelId ?? ''}
              disabled={Boolean(busy) || !selectedProjectId}
              onChange={(e) => onChangeSecondaryChannel(e.target.value)}
            >
              <option value="">+ 2º cantor (Dueto)</option>
              {channels
                .filter((ch) => ch.id !== (plan?.channelId ?? ''))
                .map((ch) => (
                  <option key={ch.id} value={ch.id}>
                    Feat: {ch.name}
                  </option>
                ))}
            </select>
          )}

          <button
            type="button"
            className={btnSubtleCls}
            disabled={navBlocked}
            onClick={onOpenCreateProject}
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Novo show</span>
          </button>

          {/* Atalho direto do Atlas Neural com contador de regras ativas e aprendizados pendentes */}
          <button
            type="button"
            className={btnSubtleCls}
            disabled={!selectedProjectId}
            onClick={onOpenNeuralDrawer}
            title="Abrir painel do Atlas Neural: regras ativas, erros evitados e aprendizados deste show"
          >
            <BrainCircuit
              className={`h-3.5 w-3.5 ${workspace?.neuralContextAvailable ? 'text-success' : 'text-muted'}`}
              aria-hidden="true"
            />
            <span>Neural</span>
            {workspace?.neuralContextAvailable && (
              <span className="rounded-full bg-card px-1.5 py-0.5 text-xs font-semibold tabular-nums text-text">
                {workspace.neuralConfirmedCount}
              </span>
            )}
            {(workspace?.neuralCandidateCount ?? 0) > 0 && (
              <span
                className="rounded-full bg-accent px-1.5 py-0.5 text-xs font-semibold tabular-nums text-on-accent"
                title={`${workspace!.neuralCandidateCount} aprendizado(s) aguardando confirmação`}
              >
                +{workspace!.neuralCandidateCount}
              </span>
            )}
          </button>

          {/* Popover discreto de IA e pasta */}
          <div className="relative" ref={settingsRef}>
            <button
              type="button"
              className={btnSubtleCls}
              aria-expanded={settingsOpen}
              aria-label="Configurações de IA e estúdio"
              onClick={() => setSettingsOpen((v) => !v)}
            >
              <span
                className={`h-2 w-2 rounded-full ${activeProvider?.ready ? 'bg-success' : 'bg-caution'}`}
                aria-hidden="true"
              />
              <span>{activeProvider?.label ?? 'IA'}</span>
              <SlidersHorizontal className="h-3.5 w-3.5 text-muted" aria-hidden="true" />
            </button>

            {settingsOpen && (
              <div className="absolute right-0 z-40 mt-2 w-80 max-w-[calc(100vw-2rem)] rounded-2xl border border-border bg-elevated p-4 shadow-popover space-y-4">
                <div className="flex items-center justify-between">
                  <span className="text-body-sm font-semibold text-text">Diretor IA e Estúdio</span>
                  <button
                    type="button"
                    aria-label="Fechar ajustes"
                    onClick={() => setSettingsOpen(false)}
                    className="rounded-lg p-1 text-muted hover:bg-hover hover:text-text"
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>

                <div>
                  <span className="block text-xs text-muted">Provedor do Diretor IA</span>
                  <div className="mt-1.5 grid grid-cols-3 gap-1.5">
                    {(workspace?.providers ?? []).map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        aria-pressed={provider === item.id}
                        title={item.message}
                        onClick={() => onSelectProvider(item.id)}
                        className={`inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border px-2 text-xs font-medium transition-colors ${
                          provider === item.id
                            ? 'border-accent bg-accent-subtle text-text'
                            : 'border-border-soft bg-input text-muted hover:bg-hover hover:text-text'
                        }`}
                      >
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${item.ready ? 'bg-success' : 'bg-disabled'}`}
                          aria-hidden="true"
                        />
                        <span className="truncate">{item.label}</span>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-2 border-t border-border-soft pt-3 text-xs text-muted">
                  <label className="block text-xs text-muted">
                    2º Cantor · Dueto / Participação
                    <select
                      aria-label="Segundo cantor (Dueto)"
                      className={`${compactSelectCls} mt-1 w-full`}
                      value={plan?.secondaryChannelId ?? ''}
                      disabled={Boolean(busy) || !selectedProjectId}
                      onChange={(e) => {
                        setSettingsOpen(false)
                        onChangeSecondaryChannel(e.target.value)
                      }}
                    >
                      <option value="">Show solo (sem 2º cantor)</option>
                      {channels
                        .filter((ch) => ch.id !== (plan?.channelId ?? ''))
                        .map((ch) => (
                          <option key={ch.id} value={ch.id}>
                            {ch.name}
                          </option>
                        ))}
                    </select>
                  </label>
                  <div className="flex items-start gap-2 pt-1">
                    <BrainCircuit className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" aria-hidden="true" />
                    <span>
                      {workspace?.neuralContextAvailable
                        ? `Atlas Neural ativo · ${workspace.neuralConfirmedCount} memória(s) pronta(s)`
                        : 'Atlas Neural desativado (opcional)'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate" title={selectedProject?.projectFolderPath ?? ''}>
                      Pasta: {shortFolderTail(selectedProject?.projectFolderPath)}
                    </span>
                    <button
                      type="button"
                      disabled={Boolean(busy) || !selectedProjectId}
                      onClick={() => {
                        setSettingsOpen(false)
                        onChooseProjectFolder()
                      }}
                      className="shrink-0 font-semibold text-text underline decoration-border-strong underline-offset-4 hover:decoration-text"
                    >
                      Trocar
                    </button>
                  </div>
                  {workspace && workspace.artistHistoryCount > 0 && (
                    <p className="text-muted-2">
                      Anti-repetição ativa ({workspace.artistHistoryCount} show(s) anterior(es)).
                    </p>
                  )}
                  {onDeleteCurrentShow && selectedProject && (
                    <div className="border-t border-border-soft pt-2.5">
                      <button
                        type="button"
                        disabled={Boolean(busy)}
                        onClick={() => {
                          setSettingsOpen(false)
                          onDeleteCurrentShow()
                        }}
                        className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-xs font-medium text-danger transition-colors hover:bg-danger/18 disabled:opacity-45"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Excluir este show…</span>
                      </button>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Faixa limpa de 5 etapas (tabs limpas com indicador inferior vermelhão, sem 5 caixas pesadas) */}
      <div className="space-y-2">
        <nav
          aria-label="Etapas do Live Director"
          className="flex flex-wrap items-center gap-1 border-b border-border-soft"
        >
          {steps.map((item) => {
            const active = step === item.id
            return (
              <button
                key={item.id}
                type="button"
                aria-current={active ? 'step' : undefined}
                onClick={() => onNavigateStep(item.id)}
                className={`group relative flex items-center gap-2 px-2.5 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 xl:gap-2.5 xl:px-3.5 xl:py-2.5 ${
                  active ? 'text-text' : 'text-muted hover:text-text'
                }`}
              >
                <span
                  className={`grid h-5 w-5 shrink-0 place-items-center rounded-full text-xs font-semibold tabular-nums transition-colors ${
                    item.ready
                      ? 'bg-success/15 text-success'
                      : active
                        ? 'bg-accent text-on-accent'
                        : 'bg-elevated text-muted'
                  }`}
                >
                  {item.ready ? <Check className="h-3 w-3" aria-hidden="true" /> : item.num}
                </span>
                <span className="flex flex-col leading-tight">
                  <span className={`text-body-sm ${active ? 'font-semibold text-text' : 'font-medium'}`}>
                    {item.label}
                  </span>
                  <span className="text-xs text-muted-2 tabular-nums">{item.hint}</span>
                </span>
                {active && (
                  <span
                    aria-hidden="true"
                    className="absolute inset-x-2 bottom-0 h-0.5 rounded-full bg-accent"
                  />
                )}
              </button>
            )
          })}
        </nav>
        <ProgressRail
          done={completedSteps}
          total={steps.length}
          label={`Progresso do show: ${completedSteps} de ${steps.length} etapas prontas`}
        />
      </div>
    </header>
  )
}
