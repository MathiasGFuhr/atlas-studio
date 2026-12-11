import { isClosingSceneAttributes } from '@shared/aiStudio/closingScene'
import { useState } from 'react'
import { ArrowLeft, Check, ChevronRight, FolderOpen } from 'lucide-react'
import type { AiStudioIpcWorkspaceSnapshot } from '@shared/aiStudio/ipcTypes'
import { MANUAL_FLOW_BROLL_FOLDER, MANUAL_FLOW_ROOT_FOLDER } from '@shared/aiStudio/manualFlowKit'
import {
  normalizeBrollResolutionStrategy,
  type AiStudioBrollResolutionStrategy,
} from '@shared/aiStudio/productionDirectorConfig'
import { getAtlasApi } from '../../../lib/api'
import { StudioButton, StudioSegmentedControl } from './studioDesign'
import { buildSceneViewModels, computeProductionProgress } from './studioDomain'
import { StudioManualFlowKitModule } from './StudioManualFlowKitModule'
import { StudioReferencesModule } from './StudioReferencesModule'
import { StudioStoryboardModule } from './StudioStoryboardModule'
import type { ManualFlowStep } from './manualFlowStep'


/**
 * Aba única do modo manual: no lugar de Referências, Storyboard e Kit de Prompts, um caminho em dois passos.
 * 1) Referências: prompt em cada card, imagem salva em `00_Flow/Referencias` e aprovação.
 * 2) Cenas: o storyboard é planejado aqui e cada cena traz os prompts, a importação e o envio ao ComfyUI.
 */
export function StudioManualFlowWorkspaceModule({
  snapshot,
  step,
  onStepChange,
  onSnapshotChange,
  onNotify,
  onOpenProduction,
}: {
  snapshot: AiStudioIpcWorkspaceSnapshot
  step: ManualFlowStep
  onStepChange: (next: ManualFlowStep) => void
  onSnapshotChange: (next: AiStudioIpcWorkspaceSnapshot) => void
  onNotify: (msg: string, tone?: 'ok' | 'error') => void
  onOpenProduction: () => void
}) {
  const api = getAtlasApi()
  const [showStoryboard, setShowStoryboard] = useState(false)
  const [savingBroll, setSavingBroll] = useState(false)
  const [replanning, setReplanning] = useState(false)
  const brollStrategy = normalizeBrollResolutionStrategy(snapshot.run.productionConfig?.brollResolutionStrategy)

  async function handleBrollStrategy(next: AiStudioBrollResolutionStrategy) {
    if (next === brollStrategy || savingBroll) return
    setSavingBroll(true)
    try {
      onSnapshotChange(await api.aiStudio.updateRunSettings({ runId: snapshot.run.id, brollResolutionStrategy: next }))
      onNotify(
        next === 'initial_batch'
          ? 'B-roll: você cria no Flow. Os B-rolls entram no storyboard e a pasta Broll aparece em 00_Flow.'
          : 'B-roll: a IA do editor cria no Google Flow durante a edição.',
      )
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setSavingBroll(false)
    }
  }
  const progress = computeProductionProgress(snapshot)
  const refsTotal = progress.totalGeneratableRefsCount
  const refsApproved = progress.approvedRefsCount
  const refsDone = refsTotal > 0 && refsApproved === refsTotal
  const scenesTotal = progress.totalScenesCount
  // Mesma regra do kit: falta a imagem, ou o vídeo do B-roll. O resto já está na Produção de Mídia.
  const scenesToGenerate = buildSceneViewModels(snapshot).filter(
    (vm) => !vm.latestFrame || (vm.category === 'NARRATIVE_BROLL' && !vm.latestVideo),
  ).length
  const scenesDone = scenesTotal > 0 && scenesToGenerate === 0
  const sceneVms = buildSceneViewModels(snapshot)
  // A cena final própria do clipe é sempre um B-roll seu e não conta nessa escolha.
  const brollScenesInStoryboard = sceneVms.filter(
    (vm) => vm.category === 'NARRATIVE_BROLL' && !isClosingSceneAttributes(vm.scene.attributes),
  ).length
  const anySceneImage = sceneVms.some((vm) => Boolean(vm.latestFrame))
  // O storyboard atual não bate com a escolha: sem B-rolls quando você quer criá-los, ou com B-rolls quando a IA cria.
  const storyboardMismatch =
    scenesTotal > 0 &&
    (brollStrategy === 'initial_batch' ? brollScenesInStoryboard === 0 : brollScenesInStoryboard > 0)

  async function handleReplanForBroll() {
    if (replanning || anySceneImage) return
    setReplanning(true)
    try {
      onSnapshotChange(await api.aiStudio.planStoryboard({ runId: snapshot.run.id, forceRegenerate: true }))
      onNotify(
        brollStrategy === 'initial_batch'
          ? 'Replanejando o storyboard com os B-rolls: cada um chega com os prompts de imagem e de vídeo.'
          : 'Replanejando o storyboard só com as performances: os B-rolls ficam com a IA do editor.',
      )
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setReplanning(false)
    }
  }
  const flowFolder = snapshot.project.projectFolderPath
    ? `${snapshot.project.projectFolderPath.replace(/[\\/]+$/, '')}\\${MANUAL_FLOW_ROOT_FOLDER}`
    : null

  const steps: Array<{ id: ManualFlowStep; n: number; label: string; detail: string; done: boolean }> = [
    {
      id: 'references',
      n: 1,
      label: 'Referências',
      detail: refsTotal > 0 ? `${refsApproved} de ${refsTotal} aprovadas` : 'Aguardando a direção criativa',
      done: refsDone,
    },
    {
      id: 'scenes',
      n: 2,
      label: 'Cenas',
      detail:
        scenesTotal > 0
          ? scenesDone
            ? 'Todas na Produção de Mídia'
            : `${scenesToGenerate} para gerar no Flow`
          : 'Planejar o storyboard',
      done: scenesDone,
    },
  ]

  function goTo(next: ManualFlowStep) {
    setShowStoryboard(false)
    onStepChange(next)
  }

  return (
    <div className="flex flex-col gap-5" data-testid="studio-manual-flow-workspace">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-stretch">
        <ol className="flex min-w-0 flex-1 items-stretch gap-2" aria-label="Passos no Google Flow">
          {steps.map((s, i) => {
            const active = step === s.id
            return (
              <li key={s.id} className="flex min-w-0 flex-1 items-center gap-2">
                <button
                  type="button"
                  data-testid={`manual-flow-step-${s.id}`}
                  aria-current={active ? 'step' : undefined}
                  onClick={() => goTo(s.id)}
                  className={`flex min-w-0 flex-1 items-center gap-3 rounded-xl border px-4 py-3 text-left transition-colors ${
                    active
                      ? 'border-accent/50 bg-elevated shadow-card'
                      : 'border-border-soft bg-card/60 hover:bg-card'
                  }`}
                >
                  <span
                    className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-semibold tabular-nums ${
                      s.done ? 'bg-success/15 text-success' : active ? 'bg-accent text-white' : 'bg-hover text-muted'
                    }`}
                  >
                    {s.done ? <Check className="h-4 w-4" /> : s.n}
                  </span>
                  <span className="min-w-0">
                    <span className={`block text-body-sm font-semibold ${active ? 'text-text' : 'text-muted'}`}>
                      {s.label}
                    </span>
                    <span className="block truncate text-xs tabular-nums text-muted">{s.detail}</span>
                  </span>
                </button>
                {i < steps.length - 1 ? <ChevronRight aria-hidden className="h-4 w-4 shrink-0 text-muted-2" /> : null}
              </li>
            )
          })}
        </ol>
        {flowFolder ? (
          <div className="flex shrink-0 items-center">
            <StudioButton
              variant="secondary"
              size="sm"
              title={flowFolder}
              testId="manual-flow-open-folder"
              onClick={() => void api.system.openPath(flowFolder)}
            >
              <FolderOpen className="h-3.5 w-3.5" />
              Abrir pasta {MANUAL_FLOW_ROOT_FOLDER}
            </StudioButton>
          </div>
        ) : null}
      </div>

      {step === 'scenes' ? (
        <div
          className="flex flex-col gap-2 rounded-xl border border-border-soft bg-card/60 px-4 py-3 lg:flex-row lg:items-center lg:justify-between"
          data-testid="manual-flow-broll-choice"
        >
          <div className="min-w-0">
            <div className="text-body-sm font-semibold text-text">Quem cria os B-rolls?</div>
            <p className="mt-0.5 text-xs text-muted">
              {brollStrategy === 'initial_batch'
                ? `Você: os B-rolls entram no storyboard e você gera no Flow, salvando em ${MANUAL_FLOW_ROOT_FOLDER}\\${MANUAL_FLOW_BROLL_FOLDER} com o nome que o Flow der (o prompt já começa com o número).`
                : 'A IA do editor: o storyboard traz as performances e a cena final, e a IA cria os demais B-rolls no Google Flow durante a edição.'}
            </p>
            {storyboardMismatch ? (
              <div className="mt-2 flex flex-wrap items-center gap-2 text-xs" data-testid="manual-flow-broll-replan">
                <span className="text-caution">
                  {brollStrategy === 'initial_batch'
                    ? 'O storyboard atual não tem B-rolls.'
                    : 'O storyboard atual tem B-rolls para você criar.'}
                  {anySceneImage
                    ? ' Como já há imagens importadas, replanejar mudaria a numeração das cenas; faça essa escolha antes de gerar as imagens.'
                    : ''}
                </span>
                {!anySceneImage ? (
                  <StudioButton size="xs" variant="primary" loading={replanning} onClick={() => void handleReplanForBroll()}>
                    {brollStrategy === 'initial_batch' ? 'Replanejar com os B-rolls' : 'Replanejar sem B-rolls'}
                  </StudioButton>
                ) : null}
              </div>
            ) : null}
          </div>
          <StudioSegmentedControl<AiStudioBrollResolutionStrategy>
            value={brollStrategy}
            onChange={(next) => void handleBrollStrategy(next)}
            size="xs"
            className="shrink-0"
            options={[
              { value: 'initial_batch', label: 'Eu crio no Flow' },
              { value: 'editor_ai', label: 'A IA do editor cria' },
            ]}
          />
        </div>
      ) : null}

      {step === 'references' ? (
        <StudioReferencesModule
          snapshot={snapshot}
          onSnapshotChange={onSnapshotChange}
          onNotify={onNotify}
          onOpenStoryboard={() => goTo('scenes')}
        />
      ) : scenesTotal === 0 || showStoryboard ? (
        <div className="flex flex-col gap-3">
          {showStoryboard ? (
            <div>
              <StudioButton variant="ghost" size="sm" onClick={() => setShowStoryboard(false)}>
                <ArrowLeft className="h-3.5 w-3.5" />
                Voltar para as cenas
              </StudioButton>
            </div>
          ) : null}
          <StudioStoryboardModule
            snapshot={snapshot}
            onSnapshotChange={onSnapshotChange}
            onNotify={onNotify}
            onOpenReferences={() => goTo('references')}
          />
        </div>
      ) : (
        <StudioManualFlowKitModule
          snapshot={snapshot}
          onNotify={onNotify}
          onOpenReferences={() => goTo('references')}
          embedded
          onOpenStoryboard={() => setShowStoryboard(true)}
          onOpenProduction={onOpenProduction}
        />
      )}
    </div>
  )
}
