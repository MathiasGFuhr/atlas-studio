import { useCallback, useEffect, useMemo, useState } from 'react'
import { Cpu, Mic } from 'lucide-react'
import type { AiStudioIpcWorkspaceSnapshot } from '@shared/aiStudio/ipcTypes'
import {
  MANUAL_FLOW_LIPSYNC_FOLDER,
  MANUAL_FLOW_ROOT_FOLDER,
  pad2,
  type ManualFlowKit,
  type ManualFlowKitScene,
} from '@shared/aiStudio/manualFlowKit'
import { getAtlasApi } from '../../../lib/api'
import { useConfirm } from '../../../hooks/useConfirm'
import type { ConfirmDetail } from '../../Modal'
import { LocalImageThumb } from '../AiStudioMediaPreview'
import { StudioButton, StudioPanel, StudioStatusBadge } from './studioDesign'
import { buildSceneViewModels, formatLtxPresetShortLabel, isComfyGenerationBusy } from './studioDomain'
import { useAiStudioComfyTarget } from './StudioComfyTargetPicker'
import { useCoalescedReload } from './useCoalescedReload'

/**
 * Produção de Mídia no modo manual: cada performance (vocal ou banda) com o prompt do ComfyUI já preenchido.
 * A imagem que o usuário salva em `00_Flow/Cenas` é importada sozinha e aparece aqui, pronta para o envio.
 */
export function StudioManualFlowComfyPanel({
  snapshot,
  onNotify,
}: {
  snapshot: AiStudioIpcWorkspaceSnapshot
  onNotify: (msg: string, tone?: 'ok' | 'error') => void
}) {
  const api = getAtlasApi()
  const { confirm, dialog } = useConfirm()
  const runId = snapshot.run.id
  const [kit, setKit] = useState<ManualFlowKit | null>(null)
  const [busy, setBusy] = useState(false)
  const [promptDrafts, setPromptDrafts] = useState<Record<number, string>>({})
  const [selection, setSelection] = useState<Set<number>>(new Set())
  const [seenReady, setSeenReady] = useState<Set<number>>(new Set())
  const { ownUrl } = useAiStudioComfyTarget()

  const signature = `${snapshot.storyboardScenes?.length ?? 0}:${snapshot.sceneAssets.length}:${snapshot.run.updatedAt}`
  const load = useCallback(async () => {
    try {
      setKit(await api.aiStudio.getManualFlowKit(runId))
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    }
  }, [api, runId, onNotify])
  // Recarrega quando chegam imagens novas, cenas ou mudanças na produção — agrupando as rajadas de um lote.
  useCoalescedReload(signature, load)

  const vmByScene = useMemo(() => new Map(buildSceneViewModels(snapshot).map((vm) => [vm.sceneNumber, vm])), [snapshot])
  const performances = useMemo(() => (kit?.scenes ?? []).filter((s) => !s.isBroll), [kit])
  const ready = useMemo(() => performances.filter((s) => s.status === 'ready_for_comfy'), [performances])

  // Imagens que acabaram de chegar entram marcadas; a escolha do usuário nas demais é preservada.
  const readyKey = ready.map((s) => s.sceneNumber).join(',')
  useEffect(() => {
    const fresh = ready.filter((s) => !seenReady.has(s.sceneNumber)).map((s) => s.sceneNumber)
    if (fresh.length === 0) return
    setSeenReady((prev) => new Set([...prev, ...fresh]))
    setSelection((prev) => new Set([...prev, ...fresh]))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readyKey])

  if (performances.length === 0) return null

  const selectedReady = ready.filter((s) => selection.has(s.sceneNumber))
  const generationBusy = isComfyGenerationBusy(snapshot)
  const waitingImage = performances.filter((s) => s.status === 'needs_image').length

  async function savePromptIfChanged(scene: ManualFlowKitScene) {
    const draft = promptDrafts[scene.sceneNumber]
    if (draft === undefined || draft.trim() === scene.lipsyncPrompt.trim() || !draft.trim()) return
    try {
      await api.aiStudio.updateScenePrompt({ runId, sceneNumber: scene.sceneNumber, ltxPrompt: draft.trim() })
      await load()
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    }
  }

  async function handleSend() {
    if (selectedReady.length === 0) return
    setBusy(true)
    try {
      for (const scene of selectedReady) await savePromptIfChanged(scene)
      // Prepara sem custo: cortes de áudio de cada cena, elegibilidade e cotação real da GPU.
      const plan = await api.aiStudio.preparePerformanceBatch(runId)
      const wanted = new Set(selectedReady.map((t) => t.sceneNumber))
      const planReady = plan.ready.filter((r) => wanted.has(r.sceneNumber))
      const blocked = plan.blocked.filter((b) => wanted.has(b.sceneNumber))
      if (planReady.length === 0) {
        onNotify(
          blocked.length > 0
            ? `Nenhuma cena pronta: ${blocked.map((b) => `${b.sceneId} (${b.reason})`).join('; ')}`
            : 'As cenas escolhidas já têm vídeo aprovado.',
          'error',
        )
        return
      }
      const minutes = plan.estimate.provisioningMinutes + planReady.length * 4
      const gpu = plan.estimate.gpu?.selected ?? null
      const presetLabel = formatLtxPresetShortLabel(snapshot.run.lipsyncWorkflowPreset)
      const details: ConfirmDetail[] = [
        { label: 'Performances', value: String(planReady.length) },
        { label: 'Modelo', value: presetLabel },
        ...(ownUrl
          ? [{ label: 'Servidor', value: ownUrl.replace(/^https?:\/\//, '').replace(/\/+$/, '') }]
          : [
              { label: 'GPU', value: gpu ? `${gpu.gpuId}, US$ ${gpu.costPerHr.toFixed(2)} por hora` : 'Cotação indisponível' },
              { label: 'Tempo estimado', value: `Cerca de ${minutes} min` },
              ...(gpu ? [{ label: 'Custo estimado', value: `Cerca de US$ ${((minutes / 60) * gpu.costPerHr).toFixed(2)}` }] : []),
            ]),
        ...(blocked.length > 0 ? [{ label: 'Ficam de fora', value: blocked.map((b) => b.sceneId).join(', ') }] : []),
      ]
      const quoteError = !ownUrl && !gpu && plan.estimate.gpu?.error ? `Cotação: ${plan.estimate.gpu.error}\n\n` : ''
      const confirmed = await confirm({
        title: 'Enviar performances ao ComfyUI?',
        details,
        message: ownUrl
          ? 'Usa o seu servidor. Nenhum Pod novo é criado na RunPod.'
          : `${quoteError}Este envio tem custo real na RunPod. O Pod temporário é encerrado ao final.`,
        confirmLabel: 'Enviar',
      })
      if (!confirmed) return
      const res = await api.aiStudio.enqueueAllPerformances({
        runId,
        confirmPaidGpuCost: true,
        useNetworkVolume: plan.estimate.gpu?.useNetworkVolume,
        networkVolumeId: plan.estimate.gpu?.networkVolume?.id,
        sceneNumbers: planReady.map((r) => r.sceneNumber),
        // Envio explícito do usuário (custo confirmado acima): no modo manual não há lote do Flow para fechar a barreira.
        allowBeforeImageBarrier: true,
      })
      onNotify(`${res.queued.sceneCount} performance(s) na fila do ComfyUI.`)
      await load()
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <StudioPanel
      testId="manual-flow-comfy-panel"
      title="Performances no ComfyUI"
      subtitle={`Salve as imagens em ${MANUAL_FLOW_ROOT_FOLDER}\\${MANUAL_FLOW_LIPSYNC_FOLDER} com o nome que o Flow der (o prompt já começa com o número da cena). Cada uma chega aqui sozinha, com o prompt do ComfyUI já preenchido. Revise e envie.`}
      actions={
        <StudioButton
          size="sm"
          variant="primary"
          disabled={selectedReady.length === 0 || busy || generationBusy}
          loading={busy}
          title={generationBusy ? 'As performances já estão sendo geradas. Aguarde terminar ou pause a produção.' : undefined}
          onClick={() => void handleSend()}
          testId="manual-flow-send-comfy"
        >
          <Mic className="h-3.5 w-3.5" />
          {generationBusy ? 'Gerando no ComfyUI…' : `Enviar ${selectedReady.length} ao ComfyUI`}
        </StudioButton>
      }
    >
      {dialog}
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <StudioStatusBadge compact tone={ready.length > 0 ? 'active' : 'neutral'} label={`${ready.length} pronta(s) para enviar`} />
        {waitingImage > 0 ? (
          <StudioStatusBadge compact tone="warning" label={`${waitingImage} aguardando imagem`} />
        ) : null}
        <StudioStatusBadge
          compact
          tone="success"
          label={`${performances.filter((s) => s.status === 'done').length} com vídeo`}
        />
      </div>
      <div className="space-y-2">
        {performances.map((scene) => {
          const vm = vmByScene.get(scene.sceneNumber)
          const isReady = scene.status === 'ready_for_comfy'
          const running = vm?.videoStatus === 'running' || Boolean(vm?.activeJob)
          const statusBadge =
            scene.status === 'done'
              ? { tone: 'success' as const, label: 'Vídeo pronto' }
              : running
                ? { tone: 'active' as const, label: 'No ComfyUI' }
                : isReady
                  ? { tone: 'info' as const, label: 'Imagem pronta' }
                  : { tone: 'warning' as const, label: 'Aguardando imagem' }
          const value = promptDrafts[scene.sceneNumber] ?? scene.lipsyncPrompt
          return (
            <div
              key={scene.sceneNumber}
              data-testid={`manual-flow-comfy-scene-${scene.sceneNumber}`}
              className={`flex gap-3 rounded-lg border border-border-soft bg-card p-2.5 ${isReady || running || scene.status === 'done' ? '' : 'opacity-80'}`}
            >
              <div className="relative aspect-video w-40 shrink-0 overflow-hidden rounded-md bg-[#090e13]">
                <LocalImageThumb
                  filePath={vm?.latestFrame?.localPath ?? null}
                  alt={`Cena ${scene.sceneCode}`}
                  thumbWidth={320}
                  className="h-full w-full object-cover"
                  emptyLabel="Sem imagem"
                />
                <span className="absolute left-1.5 top-1.5 rounded bg-black/65 px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-white">
                  {pad2(scene.sceneNumber)} · {scene.sceneCode}
                </span>
              </div>
              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  {isReady ? (
                    <label className="flex cursor-pointer items-center gap-1.5 text-[11px] font-semibold text-text">
                      <input
                        type="checkbox"
                        checked={selection.has(scene.sceneNumber)}
                        onChange={(e) =>
                          setSelection((prev) => {
                            const next = new Set(prev)
                            if (e.target.checked) next.add(scene.sceneNumber)
                            else next.delete(scene.sceneNumber)
                            return next
                          })
                        }
                        className="h-3.5 w-3.5 rounded accent-accent"
                      />
                      Enviar
                    </label>
                  ) : null}
                  <StudioStatusBadge compact tone={statusBadge.tone} label={statusBadge.label} />
                  <span className="flex items-center gap-1 text-[11px] text-muted">
                    <Cpu className="h-3 w-3" />
                    {scene.requiresLipSync ? 'Lipsync' : 'Banda'}
                    {scene.musicalSection ? ` · ${scene.musicalSection}` : ''}
                  </span>
                  {scene.status === 'needs_image' ? (
                    <span className="truncate text-[11px] text-muted" title={scene.saveAs}>
                      Salve a imagem em {MANUAL_FLOW_ROOT_FOLDER}\{scene.saveAs}
                    </span>
                  ) : null}
                </div>
                <textarea
                  value={value}
                  onChange={(e) => setPromptDrafts((d) => ({ ...d, [scene.sceneNumber]: e.target.value }))}
                  onBlur={() => void savePromptIfChanged(scene)}
                  rows={2}
                  className="min-h-[44px] w-full resize-y rounded-md border border-border-soft bg-input px-2 py-1.5 text-[11px] leading-relaxed text-text focus:border-accent"
                  aria-label={`Prompt do ComfyUI da cena ${scene.sceneCode}`}
                />
              </div>
            </div>
          )
        })}
      </div>
    </StudioPanel>
  )
}
