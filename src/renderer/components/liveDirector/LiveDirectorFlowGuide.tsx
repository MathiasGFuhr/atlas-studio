import { useState } from 'react'
import {
  ArrowRight,
  Check,
  ChevronDown,
  Clapperboard,
  Film,
  Layers,
  Loader2,
  RefreshCw,
  Send,
  ShieldAlert,
  Sparkles,
} from 'lucide-react'
import {
  isLiveDirectorLipSyncTooFarScene,
  LIVE_DIRECTOR_ROLE_LABELS,
  type LiveDirectorProjectPlan,
  type LiveDirectorReferenceRole,
} from '@shared/liveDirector/contracts'
import { AttentionLine } from '../aiStudio/studio/studioScoreParts'

const BASE_ROLES = new Set<LiveDirectorReferenceRole>(['singer', 'band', 'microphone', 'venue', 'instrument'])

const btnSecondary =
  'inline-flex h-9 items-center justify-center gap-1.5 rounded-lg bg-elevated px-3 text-body-sm font-medium text-text transition-colors hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 disabled:opacity-45'
const btnPrimary =
  'inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-accent px-4 text-body-sm font-semibold text-on-accent transition-colors hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 disabled:opacity-45'

export type LiveDirectorFlowSendTarget =
  | 'references'
  | 'references_sheets'
  | 'references_stage'
  | 'layerA_frames'
  | 'layerB_frames'
  | 'all_frames'
  | 'layerB_videos'

export interface LiveDirectorFlowGuideProps {
  plan: LiveDirectorProjectPlan
  busy: string | null
  autoStartFlow: boolean
  onToggleAutoStartFlow: (next: boolean) => void
  onSendToFlow: (target: LiveDirectorFlowSendTarget) => void
  onSyncApproved: () => void
  onGoToStep: (step: 'concept' | 'direction' | 'videos') => void
  onOpenFlowTab?: (tab: 'images' | 'videos') => void
  onOpenNeuralErrorLog?: () => void
  onTightenLipSyncFrames?: () => void
}

/**
 * Guia linear de 3 fases no topo do Estúdio Flow embutido do Live Director.
 * Mostra exatamente em qual fase o show está e destaca UMA única próxima ação óbvia,
 * mantendo envios avançados avulsos recolhidos em "Mais ações".
 */
export function LiveDirectorFlowGuide({
  plan,
  busy,
  autoStartFlow,
  onToggleAutoStartFlow,
  onSendToFlow,
  onSyncApproved,
  onGoToStep,
  onOpenFlowTab,
  onOpenNeuralErrorLog,
  onTightenLipSyncFrames,
}: LiveDirectorFlowGuideProps) {
  const [moreOpen, setMoreOpen] = useState(false)

  const baseRefs = plan.references.filter((r) => BASE_ROLES.has(r.role))
  const stageRefs = plan.references.filter((r) => !BASE_ROLES.has(r.role))

  const baseApproved = baseRefs.filter((r) => Boolean(r.filePath))
  const basePending = baseRefs.filter((r) => !r.filePath && r.prompt.trim())
  const stageApproved = stageRefs.filter((r) => Boolean(r.filePath))
  const stagePending = stageRefs.filter((r) => !r.filePath && r.prompt.trim())

  const hasDirection = Boolean(plan.direction)
  const hasStaleDirectionRefs = Boolean(
    plan.direction?.validation.warnings.some((w) => w.includes('ID inexistente')),
  )
  const cameraRigById = new Map((plan.direction?.cameraRig ?? []).map((c) => [c.id.toUpperCase(), c]))
  const lipSyncTooFarAll = (plan.direction?.layerA ?? []).filter((scene) => {
    const cam = scene.cameraId ? cameraRigById.get(scene.cameraId.toUpperCase()) ?? null : null
    return isLiveDirectorLipSyncTooFarScene(scene, cam)
  })
  const lipSyncTooFarUnapprovedCount = lipSyncTooFarAll.filter((s) => !s.approved).length
  const lipSyncTooFarCount = lipSyncTooFarUnapprovedCount > 0 ? lipSyncTooFarUnapprovedCount : lipSyncTooFarAll.length
  const layerATotal = plan.direction?.layerA.length ?? 0
  const layerAApproved = (plan.direction?.layerA ?? []).filter((s) => Boolean(s.frameImagePath) || s.approved).length
  const layerAPending = (plan.direction?.layerA ?? []).filter((s) => !s.approved && s.imagePrompt.trim()).length
  const layerBTotal = plan.direction?.layerB.length ?? 0
  const layerBApproved = (plan.direction?.layerB ?? []).filter((s) => Boolean(s.frameImagePath) || s.approved).length
  const layerBPending = (plan.direction?.layerB ?? []).filter((s) => !s.approved && s.imagePrompt.trim()).length
  const layerBFlowTotal = (plan.direction?.layerB ?? []).filter((s) => s.engine === 'atlas_flow').length
  const layerBFlowReady = (plan.direction?.layerB ?? []).filter(
    (s) => s.engine === 'atlas_flow' && Boolean(s.frameImagePath),
  ).length
  const framesTotal = layerATotal + layerBTotal
  const framesApproved = layerAApproved + layerBApproved

  const phase1Done = baseRefs.length > 0 && basePending.length === 0
  const phase2Done = stageRefs.length > 0 && stagePending.length === 0
  const phase3Done = hasDirection && framesTotal > 0 && framesApproved >= framesTotal

  // Define a fase ativa e UMA única ação principal clara.
  type ActivePhase = 1 | 2 | 3 | 4
  let activePhase: ActivePhase = 1
  if (!phase1Done) activePhase = 1
  else if (!phase2Done) activePhase = 2
  else if (!phase3Done) activePhase = 3
  else activePhase = 4

  let nextTitle = ''
  let nextHint = ''
  let primaryLabel = ''
  let primaryAction: () => void = () => {}
  let primaryDisabled = Boolean(busy)

  const actionVerb = autoStartFlow ? 'Gerar' : 'Enviar'

  if (plan.references.length === 0) {
    activePhase = 1
    nextTitle = 'Monte o kit de referências na Etapa 2'
    nextHint = 'Volte em Palco e Referências, escolha o conceito e clique em "Montar Kit Visual do Show".'
    primaryLabel = 'Ir para Palco e Referências'
    primaryAction = () => onGoToStep('concept')
  } else if (!phase1Done) {
    activePhase = 1
    const missingNames = basePending
      .map((r) => LIVE_DIRECTOR_ROLE_LABELS[r.role].split(' ')[0])
      .join(', ')
    nextTitle = `Passo 1: gerar e aprovar as pranchas base (${baseApproved.length}/${baseRefs.length})`
    nextHint = `Pendente: ${missingNames}. ${autoStartFlow ? 'Ao clicar, o Flow já começa a gerar automaticamente.' : 'Envie para a galeria abaixo e clique em Gerar.'}`
    primaryLabel = `${actionVerb} Pranchas Base (${basePending.length})`
    primaryAction = () => onSendToFlow('references_sheets')
    primaryDisabled = Boolean(busy) || basePending.length === 0
  } else if (!phase2Done) {
    activePhase = 2
    nextTitle = `Passo 2: gerar o Palco com Todos (${stageApproved.length}/${stageRefs.length})`
    nextHint = 'As pranchas base já estão prontas — agora o Flow vai juntar Cantor + Banda + Microfone + Cenário no plano geral.'
    primaryLabel = `${actionVerb} Palco com Todos (${stagePending.length})`
    primaryAction = () => onSendToFlow('references_stage')
    primaryDisabled = Boolean(busy) || stagePending.length === 0
  } else if (!hasDirection || hasStaleDirectionRefs) {
    activePhase = 3
    nextTitle = hasStaleDirectionRefs
      ? 'Regere a direção com o novo Palco com Todos antes de gerar frames'
      : 'Referências concluídas — agora gere o roteiro das cenas'
    nextHint = hasStaleDirectionRefs
      ? 'O Palco com Todos e as pranchas mudaram depois do roteiro anterior. Regere a Etapa 3 para todos os frames já virem com a banda oficial, figurino e mapa espacial do palco.'
      : 'Suas pranchas base e o Palco com Todos já estão prontos. Crie a direção das Camadas A + B na Etapa 3.'
    primaryLabel = hasStaleDirectionRefs ? 'Ir para Etapa 3 · Regerar direção' : 'Ir para Etapa 3 · Direção'
    primaryAction = () => onGoToStep('direction')
  } else if (layerAPending + layerBPending > 0) {
    activePhase = 3
    nextTitle = `Passo 3: gerar os frames do show (${framesApproved}/${framesTotal} aprovados)`
    nextHint = `Cada frame anexa automaticamente Palco com Todos + Cantor + Banda + Microfone (nunca palco vazio). Camada A: ${layerAApproved}/${layerATotal} · Camada B: ${layerBApproved}/${layerBTotal}.`
    primaryLabel = `${actionVerb} todos os frames (${layerAPending + layerBPending})`
    primaryAction = () => onSendToFlow('all_frames')
    primaryDisabled = Boolean(busy)
  } else {
    activePhase = 4
    nextTitle = 'Todos os frames do show estão aprovados'
    nextHint =
      layerBFlowReady > 0
        ? `Você tem ${layerBFlowReady} B-roll(s) prontos para animar na aba Vídeos do Flow (Veo 3) e a base LipSync + Beat pronta para a Etapa 5 (RunPod).`
        : 'Siga para a Etapa 5 para gerar os vídeos LipSync (Áudio 1), B-rolls no beat (Áudio 2 sem vocal) e B-rolls no Flow Vídeo.'
    primaryLabel = 'Avançar para LipSync e Vídeos'
    primaryAction = () => onGoToStep('videos')
  }

  const phases: Array<{
    num: 1 | 2 | 3
    label: string
    detail: string
    done: boolean
    active: boolean
  }> = [
    {
      num: 1,
      label: 'Pranchas base',
      detail: baseRefs.length > 0 ? `${baseApproved.length}/${baseRefs.length} prontas` : 'Sem kit ainda',
      done: phase1Done,
      active: activePhase === 1,
    },
    {
      num: 2,
      label: 'Palco com todos',
      detail: stageRefs.length > 0 ? `${stageApproved.length}/${stageRefs.length} pronta` : 'Sem palco',
      done: phase2Done,
      active: activePhase === 2,
    },
    {
      num: 3,
      label: 'Frames do show',
      detail: hasDirection ? `${framesApproved}/${framesTotal} aprovados` : 'Após Etapa 3',
      done: phase3Done,
      active: activePhase === 3 || activePhase === 4,
    },
  ]

  return (
    <div className="min-w-0 rounded-2xl bg-card p-4 shadow-card space-y-3.5">
      {lipSyncTooFarCount > 0 && onTightenLipSyncFrames && (
        <AttentionLine
          tone="caution"
          action={busy === 'tighten_lipsync' ? 'Atualizando…' : 'Aproximar e atualizar no Flow (0 tokens)'}
          onAction={busy ? undefined : onTightenLipSyncFrames}
        >
          <strong>{lipSyncTooFarCount} cena(s) LipSync</strong> estão enquadradas de longe (cintura/palco inteiro), o que deforma os olhos no LTX-2.3. Clique para aproximar para peito/ombros para cima e atualizar só essas cenas no Flow.
        </AttentionLine>
      )}
      {/* Trilha limpa de 3 fases em ordem fixa (sem caixas com bordas pesadas) */}
      <ol className="grid min-w-0 gap-2 sm:grid-cols-3" aria-label="Ordem de geração no Estúdio Flow">
        {phases.map((phase) => (
          <li
            key={phase.num}
            className={`flex min-w-0 items-center gap-3 rounded-xl px-3.5 py-2.5 transition-colors ${
              phase.active
                ? 'bg-elevated text-text ring-1 ring-accent/60'
                : phase.done
                  ? 'bg-bg/80 text-text'
                  : 'bg-bg/50 text-muted'
            }`}
          >
            <span
              className={`grid h-6 w-6 shrink-0 place-items-center rounded-full text-xs font-semibold tabular-nums ${
                phase.done
                  ? 'bg-success/15 text-success'
                  : phase.active
                    ? 'bg-accent text-on-accent'
                    : 'bg-surface text-muted'
              }`}
            >
              {phase.done ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : phase.num}
            </span>
            <div className="min-w-0">
              <p className="truncate text-body-sm font-semibold leading-tight">{phase.label}</p>
              <p className="truncate text-xs text-muted tabular-nums">{phase.detail}</p>
            </div>
          </li>
        ))}
      </ol>

      {/* Próxima ação única em destaque + sincronização */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border-soft pt-3">
        <div className="min-w-0 flex-1 basis-64">
          <p className="text-body-sm font-semibold text-text">{nextTitle}</p>
          <p className="mt-0.5 text-xs text-muted">{nextHint}</p>
        </div>

        <div className="relative flex flex-wrap items-center gap-2">
          <label className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-lg bg-bg px-3 text-xs font-medium text-text select-none">
            <input
              type="checkbox"
              className="h-3.5 w-3.5 accent-accent"
              checked={autoStartFlow}
              disabled={Boolean(busy)}
              onChange={(e) => onToggleAutoStartFlow(e.target.checked)}
            />
            <span>Gerar automático</span>
          </label>

          <button
            type="button"
            className={btnPrimary}
            disabled={primaryDisabled}
            onClick={primaryAction}
          >
            {busy?.startsWith('flow_') ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : activePhase === 4 ? (
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            ) : !hasDirection && phase1Done && phase2Done ? (
              <Clapperboard className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Send className="h-4 w-4" aria-hidden="true" />
            )}
            <span>{busy?.startsWith('flow_') ? 'Iniciando no Flow…' : primaryLabel}</span>
          </button>

          <button
            type="button"
            className={btnSecondary}
            disabled={Boolean(busy)}
            onClick={onSyncApproved}
            title="Puxa as imagens aprovadas no Estúdio Flow abaixo para atualizar o progresso do Live Director"
          >
            {busy === 'sync_flow' ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
            )}
            <span>Sincronizar aprovadas</span>
          </button>

          {onOpenNeuralErrorLog && (
            <button
              type="button"
              className={btnSecondary}
              disabled={Boolean(busy)}
              onClick={onOpenNeuralErrorLog}
              title="Alguma imagem saiu errada (ex.: cantor fora do palco)? Registre no Atlas Neural em 1 clique para não repetir."
            >
              <ShieldAlert className="h-3.5 w-3.5 text-caution" aria-hidden="true" />
              <span>Registrar erro</span>
            </button>
          )}

          <div className="relative">
            <button
              type="button"
              className={btnSecondary}
              aria-expanded={moreOpen}
              disabled={Boolean(busy)}
              onClick={() => setMoreOpen((v) => !v)}
            >
              <span>Envios avulsos</span>
              <ChevronDown className={`h-3.5 w-3.5 transition-transform ${moreOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
            </button>

            {moreOpen && (
              <div
                role="menu"
                className="absolute right-0 z-30 mt-1.5 w-64 max-w-[calc(100vw-2rem)] rounded-xl border border-border bg-elevated p-1.5 shadow-lg"
              >
                <button
                  type="button"
                  role="menuitem"
                  disabled={basePending.length === 0}
                  onClick={() => {
                    setMoreOpen(false)
                    onSendToFlow('references_sheets')
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-body-sm text-text hover:bg-hover disabled:opacity-45"
                >
                  <Sparkles className="h-4 w-4 text-muted" aria-hidden="true" />
                  <span>Só Pranchas Base ({basePending.length})</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  disabled={stagePending.length === 0}
                  onClick={() => {
                    setMoreOpen(false)
                    onSendToFlow('references_stage')
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-body-sm text-text hover:bg-hover disabled:opacity-45"
                >
                  <Layers className="h-4 w-4 text-muted" aria-hidden="true" />
                  <span>Só Palco com Todos ({stagePending.length})</span>
                </button>
                <div className="my-1 border-t border-border-soft" />
                <button
                  type="button"
                  role="menuitem"
                  disabled={!hasDirection || layerAPending === 0}
                  onClick={() => {
                    setMoreOpen(false)
                    onSendToFlow('layerA_frames')
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-body-sm text-text hover:bg-hover disabled:opacity-45"
                >
                  <Layers className="h-4 w-4 text-track-video" aria-hidden="true" />
                  <span>Só Frames Camada A ({layerAPending})</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  disabled={!hasDirection || layerBPending === 0}
                  onClick={() => {
                    setMoreOpen(false)
                    onSendToFlow('layerB_frames')
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-body-sm text-text hover:bg-hover disabled:opacity-45"
                >
                  <Film className="h-4 w-4 text-accent" aria-hidden="true" />
                  <span>Só Frames Camada B ({layerBPending})</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  disabled={!hasDirection || layerBFlowReady === 0}
                  onClick={() => {
                    setMoreOpen(false)
                    onSendToFlow('layerB_videos')
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-body-sm text-text hover:bg-hover disabled:opacity-45"
                >
                  <Send className="h-4 w-4 text-accent" aria-hidden="true" />
                  <span>
                    Animar B-Rolls no Flow Vídeo ({layerBFlowReady}/{layerBFlowTotal})
                  </span>
                </button>
                {onOpenFlowTab && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMoreOpen(false)
                      onOpenFlowTab('videos')
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-body-sm text-text hover:bg-hover"
                  >
                    <Film className="h-4 w-4 text-muted" aria-hidden="true" />
                    <span>Abrir aba Vídeos (B-roll livre)</span>
                  </button>
                )}
                <div className="my-1 border-t border-border-soft" />
                <button
                  type="button"
                  role="menuitem"
                  disabled={!hasDirection}
                  onClick={() => {
                    setMoreOpen(false)
                    onGoToStep('videos')
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-body-sm text-text hover:bg-hover disabled:opacity-45"
                >
                  <ArrowRight className="h-4 w-4 text-success" aria-hidden="true" />
                  <span>Ir para LipSync e Vídeos (Etapa 5)</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
