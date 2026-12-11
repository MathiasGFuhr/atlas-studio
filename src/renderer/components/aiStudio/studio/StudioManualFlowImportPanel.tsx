import { useEffect, useMemo, useState } from 'react'
import { CheckCircle2, Cpu, FolderInput, FolderSearch, Mic, Video } from 'lucide-react'
import type {
  ManualFlowFolderScan,
  ManualFlowKit,
  ManualFlowKitScene,
} from '@shared/aiStudio/manualFlowKit'
import { pad2 } from '@shared/aiStudio/manualFlowKit'
import { getAtlasApi } from '../../../lib/api'
import { LocalImageThumb } from '../AiStudioMediaPreview'
import { StudioButton, StudioPanel, StudioStatusBadge } from './studioDesign'
import { formatLtxPresetShortLabel } from './studioDomain'

const FOLDER_STORAGE_PREFIX = 'atlas.aiStudio.manualFlowFolder.'

function loadRememberedFolder(runId: string): string | null {
  try {
    return window.localStorage.getItem(FOLDER_STORAGE_PREFIX + runId)
  } catch {
    return null
  }
}

function rememberFolder(runId: string, folder: string) {
  try {
    window.localStorage.setItem(FOLDER_STORAGE_PREFIX + runId, folder)
  } catch {
    /* ignora falha de armazenamento local */
  }
}

function fileName(p: string | null): string {
  return p ? (p.split(/[\\/]/).pop() ?? p) : ''
}

/**
 * Volta do Flow: o usuário escolhe a pasta, o Atlas casa os arquivos com as cenas pelo número e importa
 * (aprovados, pois foram escolhidos pelo usuário). As performances seguem para o ComfyUI com o prompt LTX já
 * preenchido em cada cena (editável aqui antes do envio).
 */
export function StudioManualFlowImportPanel({
  kit,
  runId,
  ltxPreset,
  onImported,
  onNotify,
}: {
  kit: ManualFlowKit
  runId: string
  /** Preset LTX da produção, só para o texto da confirmação de custo. */
  ltxPreset?: string | null
  onImported: () => void | Promise<void>
  onNotify: (msg: string, tone?: 'ok' | 'error') => void
}) {
  const api = getAtlasApi()
  const [folder, setFolder] = useState<string | null>(() => {
    // Pastas lembradas do kit antigo (`05_Prompts/Flow_Manual`) dão lugar à `00_Flow`.
    const remembered = loadRememberedFolder(runId)
    return remembered && !/[\\/]05_Prompts[\\/]Flow_Manual$/i.test(remembered) ? remembered : kit.defaultExportFolder
  })
  const [scan, setScan] = useState<ManualFlowFolderScan | null>(null)
  const [busy, setBusy] = useState<'scan' | 'import' | 'comfy' | null>(null)
  const [promptDrafts, setPromptDrafts] = useState<Record<number, string>>({})
  const [comfySelection, setComfySelection] = useState<Set<number>>(new Set())

  const sceneByNumber = useMemo(() => new Map(kit.scenes.map((s) => [s.sceneNumber, s])), [kit.scenes])

  // Performances com imagem já importada e ainda sem vídeo do ComfyUI.
  const comfyReady = useMemo(() => kit.scenes.filter((s) => s.status === 'ready_for_comfy'), [kit.scenes])

  // Novas cenas prontas entram marcadas; a escolha do usuário nas demais é preservada entre recarregamentos.
  const comfyReadyKey = comfyReady.map((s) => s.sceneNumber).join(',')
  const [seenReady, setSeenReady] = useState<Set<number>>(new Set())
  useEffect(() => {
    const fresh = comfyReady.filter((s) => !seenReady.has(s.sceneNumber)).map((s) => s.sceneNumber)
    if (fresh.length === 0) return
    setSeenReady((prev) => new Set([...prev, ...fresh]))
    setComfySelection((prev) => new Set([...prev, ...fresh]))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [comfyReadyKey])

  const pendingImports = useMemo(
    () =>
      (scan?.matches ?? []).filter(
        (m) => (m.imagePath && !m.imageAlreadyImported) || (m.videoPath && !m.videoAlreadyImported),
      ),
    [scan],
  )

  async function runScan(target: string) {
    setBusy('scan')
    try {
      const result = await api.aiStudio.scanManualFlowFolder({ runId, folderPath: target })
      setScan(result)
      if (result.matches.length === 0) {
        onNotify('Nenhum arquivo numerado de cena encontrado nesta pasta.', 'error')
      }
    } catch (err) {
      setScan(null)
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setBusy(null)
    }
  }

  async function handlePickFolder() {
    const picked = await api.dialog.selectFolder({
      title: 'Pasta com as imagens e vídeos gerados no Flow',
      defaultPath: folder ?? kit.defaultExportFolder ?? undefined,
    })
    if (!picked) return
    setFolder(picked)
    rememberFolder(runId, picked)
    await runScan(picked)
  }

  async function handleImport() {
    if (!folder || pendingImports.length === 0) return
    setBusy('import')
    try {
      const result = await api.aiStudio.importManualFlowFolder({
        runId,
        folderPath: folder,
        sceneNumbers: pendingImports.map((m) => m.sceneNumber),
      })
      setScan(result.scan)
      const parts = [
        result.importedFrames ? `${result.importedFrames} imagem(ns)` : '',
        result.importedVideos ? `${result.importedVideos} vídeo(s) de B-roll` : '',
      ].filter(Boolean)
      onNotify(
        result.errors.length > 0
          ? `Importado: ${parts.join(' e ') || 'nada'}. Falhas: ${result.errors.map((e) => `cena ${pad2(e.sceneNumber)} (${e.message})`).join('; ')}`
          : `Importado e aprovado: ${parts.join(' e ') || 'nada novo'}.`,
        result.errors.length > 0 ? 'error' : undefined,
      )
      await onImported()
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setBusy(null)
    }
  }

  async function savePromptIfChanged(scene: ManualFlowKitScene) {
    const draft = promptDrafts[scene.sceneNumber]
    if (draft === undefined || draft.trim() === scene.lipsyncPrompt.trim()) return
    try {
      await api.aiStudio.updateScenePrompt({ runId, sceneNumber: scene.sceneNumber, ltxPrompt: draft.trim() })
      await onImported()
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    }
  }

  async function handleSendToComfy() {
    const targets = comfyReady.filter((s) => comfySelection.has(s.sceneNumber))
    if (targets.length === 0) return
    setBusy('comfy')
    try {
      for (const scene of targets) await savePromptIfChanged(scene)
      // Prepara sem custo: cortes de áudio de cada cena, elegibilidade e cotação real da GPU.
      const plan = await api.aiStudio.preparePerformanceBatch(runId)
      const wanted = new Set(targets.map((t) => t.sceneNumber))
      const ready = plan.ready.filter((r) => wanted.has(r.sceneNumber))
      const blocked = plan.blocked.filter((b) => wanted.has(b.sceneNumber))
      if (ready.length === 0) {
        onNotify(
          blocked.length > 0
            ? `Nenhuma cena pronta: ${blocked.map((b) => `${b.sceneId} (${b.reason})`).join('; ')}`
            : 'As cenas escolhidas já têm vídeo aprovado.',
          'error',
        )
        return
      }
      const minutes = plan.estimate.provisioningMinutes + ready.length * 4
      const gpu = plan.estimate.gpu?.selected ?? null
      const costLabel = gpu
        ? `GPU ${gpu.gpuId} a US$ ${gpu.costPerHr.toFixed(2)}/h → ~US$ ${((minutes / 60) * gpu.costPerHr).toFixed(2)}`
        : `Cotação de GPU indisponível${plan.estimate.gpu?.error ? `: ${plan.estimate.gpu.error}` : ''}`
      const confirmed = window.confirm(
        [
          `Enviar ${ready.length} performance(s) ao ComfyUI ${formatLtxPresetShortLabel(ltxPreset)} com o prompt de cada cena, numa única sessão de GPU RunPod.`,
          blocked.length > 0 ? `${blocked.length} cena(s) bloqueada(s) ficam de fora: ${blocked.map((b) => b.sceneId).join(', ')}.` : '',
          `Tempo estimado: ~${minutes} min. ${costLabel}.`,
          'Este passo tem CUSTO REAL na RunPod. O Pod temporário é encerrado ao final. Confirmar?',
        ]
          .filter(Boolean)
          .join('\n\n'),
      )
      if (!confirmed) return
      const res = await api.aiStudio.enqueueAllPerformances({
        runId,
        confirmPaidGpuCost: true,
        useNetworkVolume: plan.estimate.gpu?.useNetworkVolume,
        networkVolumeId: plan.estimate.gpu?.networkVolume?.id,
        sceneNumbers: ready.map((r) => r.sceneNumber),
        // Envio explícito do usuário (custo confirmado acima): no modo manual não há lote do Flow para fechar a barreira.
        allowBeforeImageBarrier: true,
      })
      onNotify(`${res.queued.sceneCount} performance(s) na fila do ComfyUI. Acompanhe em Produção de Mídia.`)
      await onImported()
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setBusy(null)
    }
  }

  return (
    <StudioPanel
      testId="kit-import-panel"
      title="Volta do Flow"
      subtitle="O Atlas importa sozinho o que você salvar em 00_Flow\Cenas. Aqui você confere o que foi encontrado, lê outra pasta e leva as performances ao ComfyUI."
      actions={
        <>
          {folder ? (
            <StudioButton size="xs" variant="subtle" loading={busy === 'scan'} onClick={() => void runScan(folder)}>
              <FolderSearch className="h-3 w-3" />
              Ler de novo
            </StudioButton>
          ) : null}
          <StudioButton size="xs" variant="secondary" disabled={busy !== null} onClick={() => void handlePickFolder()} testId="kit-pick-folder">
            <FolderInput className="h-3 w-3" />
            Selecionar pasta
          </StudioButton>
        </>
      }
    >
      <div className="truncate text-[11px] text-muted" title={folder ?? ''}>
        {folder ? `Pasta: ${folder}` : 'Nenhuma pasta escolhida.'}
      </div>

      {scan ? (
        <div className="mt-3 space-y-3">
          <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted">
            <StudioStatusBadge compact tone="info" label={`${scan.matches.length} cena(s) encontrada(s)`} />
            <StudioStatusBadge
              compact
              tone={pendingImports.length > 0 ? 'active' : 'neutral'}
              label={`${pendingImports.length} com arquivo novo`}
            />
            {scan.missingSceneNumbers.length > 0 ? (
              <StudioStatusBadge
                compact
                tone="warning"
                label={`Sem arquivo: ${scan.missingSceneNumbers.map(pad2).join(', ')}`}
              />
            ) : null}
            {scan.unknownEntries.length > 0 ? (
              <span title={scan.unknownEntries.join('\n')}>
                {scan.unknownEntries.length} item(ns) com número fora do storyboard ignorado(s)
              </span>
            ) : null}
          </div>

          {scan.matches.length > 0 ? (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5" data-testid="kit-scan-grid">
              {scan.matches.map((m) => {
                const isNew = (m.imagePath && !m.imageAlreadyImported) || (m.videoPath && !m.videoAlreadyImported)
                return (
                  <div key={m.sceneNumber} className="overflow-hidden rounded-lg border border-border-soft bg-elevated/40">
                    <div className="relative aspect-video bg-[#090e13]">
                      <LocalImageThumb
                        filePath={m.imagePath}
                        alt={`Cena ${m.sceneNumber}`}
                        thumbWidth={320}
                        className="h-full w-full object-cover"
                        emptyLabel="Sem imagem"
                      />
                      <span className="absolute left-1.5 top-1.5 rounded bg-black/65 px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-white">
                        {pad2(m.sceneNumber)} · {m.sceneCode}
                      </span>
                    </div>
                    <div className="space-y-1 px-2 py-1.5 text-[10px]">
                      {m.isBroll ? (
                        <div className={`flex items-center gap-1 ${m.videoPath ? 'text-muted' : 'text-warning'}`}>
                          <Video className="h-3 w-3 shrink-0" />
                          <span className="truncate">{m.videoPath ? fileName(m.videoPath) : 'Falta o vídeo'}</span>
                        </div>
                      ) : null}
                      <StudioStatusBadge compact tone={isNew ? 'active' : 'success'} label={isNew ? 'Novo' : 'Já importado'} />
                    </div>
                  </div>
                )
              })}
            </div>
          ) : null}

          <div className="flex justify-end">
            <StudioButton
              size="sm"
              variant="primary"
              disabled={pendingImports.length === 0 || busy !== null}
              loading={busy === 'import'}
              onClick={() => void handleImport()}
              testId="kit-import"
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              Importar e aprovar {pendingImports.length > 0 ? `(${pendingImports.length})` : ''}
            </StudioButton>
          </div>
        </div>
      ) : null}

      {comfyReady.length > 0 ? (
        <div className="mt-4 border-t border-border-soft pt-4" data-testid="kit-comfy-ready">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-text">
              <Cpu className="h-4 w-4 text-accent" />
              Prontas para o ComfyUI
              <span className="font-normal text-muted">· prompt de cada cena já preenchido</span>
            </div>
            <StudioButton
              size="sm"
              variant="primary"
              disabled={comfySelection.size === 0 || busy !== null}
              loading={busy === 'comfy'}
              onClick={() => void handleSendToComfy()}
              testId="kit-send-comfy"
            >
              <Mic className="h-3.5 w-3.5" />
              Enviar {comfySelection.size} ao ComfyUI
            </StudioButton>
          </div>
          <div className="space-y-2">
            {comfyReady.map((scene) => {
              const checked = comfySelection.has(scene.sceneNumber)
              const value = promptDrafts[scene.sceneNumber] ?? scene.lipsyncPrompt
              return (
                <div key={scene.sceneNumber} className="flex gap-3 rounded-lg border border-border-soft bg-card p-2.5">
                  <label className="flex shrink-0 cursor-pointer items-start gap-2 pt-1">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) =>
                        setComfySelection((prev) => {
                          const next = new Set(prev)
                          if (e.target.checked) next.add(scene.sceneNumber)
                          else next.delete(scene.sceneNumber)
                          return next
                        })
                      }
                      className="h-3.5 w-3.5 rounded accent-accent"
                    />
                    <span className="text-[11px] font-semibold tabular-nums text-text">
                      {pad2(scene.sceneNumber)} · {sceneByNumber.get(scene.sceneNumber)?.sceneCode}
                    </span>
                  </label>
                  <textarea
                    value={value}
                    onChange={(e) => setPromptDrafts((d) => ({ ...d, [scene.sceneNumber]: e.target.value }))}
                    onBlur={() => void savePromptIfChanged(scene)}
                    rows={2}
                    className="min-h-[44px] w-full resize-y rounded-md border border-border-soft bg-input px-2 py-1.5 text-[11px] leading-relaxed text-text focus:border-accent"
                    aria-label={`Prompt do ComfyUI da cena ${scene.sceneNumber}`}
                  />
                </div>
              )
            })}
          </div>
        </div>
      ) : null}
    </StudioPanel>
  )
}
