import { useState } from 'react'
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  Clapperboard,
  Film,
  Image as ImageIcon,
  Mic2,
  Pause,
  Play,
  RefreshCw,
  Save,
  ShieldCheck,
  Sparkles,
  Upload,
  XCircle,
} from 'lucide-react'
import type { AiStudioIpcWorkspaceSnapshot } from '@shared/aiStudio/ipcTypes'
import {
  FLOW_VIDEO_DOWNLOAD_QUALITY_META,
  type FlowVideoDownloadQuality,
} from '@shared/flowVideo'
import { getAtlasApi } from '../../lib/api'
import { LocalImageThumb, toLocalAtlasMediaUrl } from './AiStudioMediaPreview'

export function AiStudioScenesJobsTab({
  snapshot,
  onSnapshotChange,
  onNotify,
}: {
  snapshot: AiStudioIpcWorkspaceSnapshot
  onSnapshotChange: (next: AiStudioIpcWorkspaceSnapshot) => void
  onNotify: (msg: string, tone?: 'ok' | 'error') => void
}) {
  const api = getAtlasApi()
  const [filter, setFilter] = useState<'all' | 'vocal' | 'broll' | 'with_media'>('all')
  const [editingSceneNum, setEditingSceneNum] = useState<number | null>(null)
  const [promptDraft, setPromptDraft] = useState({ flowPrompt: '', ltxPrompt: '', veoPrompt: '' })
  const [validationResult, setValidationResult] = useState<{
    valid: boolean
    issues: Array<{ sceneNumber: number; severity: string; code: string; message: string }>
  } | null>(null)

  // Formulário de Autorização Financeira explícita
  const [authMaxCredits, setAuthMaxCredits] = useState('100')
  const [authMaxImages, setAuthMaxImages] = useState('12')
  const [authMaxVeo, setAuthMaxVeo] = useState('3')
  const [authMaxComfy, setAuthMaxComfy] = useState('4')
  const [authMaxUsd, setAuthMaxUsd] = useState('3.00')
  const [authNote, setAuthNote] = useState('Autorizo geração controlada dentro dos tetos informados.')
  const [busy, setBusy] = useState(false)

  // Qualidade econômica de download dos B-rolls Veo (padrão 720p original = 0 cr. de upscale)
  const [brollDownloadQuality, setBrollDownloadQuality] = useState<FlowVideoDownloadQuality>('original')
  const [authorizePaidUpscale, setAuthorizePaidUpscale] = useState(false)
  const [allowTempRunpodPod, setAllowTempRunpodPod] = useState(false)
  const [selectedBatchScenes, setSelectedBatchScenes] = useState<number[]>([])
  const selectedQualityMeta = FLOW_VIDEO_DOWNLOAD_QUALITY_META[brollDownloadQuality]
  const activeLipsyncLabel = snapshot.run.lipsyncWorkflowPreset?.toLowerCase().includes('2.3')
    ? 'LTX-2.3 (Histórico)'
    : 'LTX-2.5'

  const activeApproval = snapshot.approvals.find((a) => a.status === 'active') ?? null
  const canGenerateImages = Boolean(
    activeApproval &&
      (activeApproval.approval.maxGeneratedImages ?? 1) > 0 &&
      activeApproval.approval.allowedTools.includes('flow_generate_image'),
  )
  const canGenerateBroll = Boolean(
    activeApproval &&
      (activeApproval.approval.maxVeoVideos ?? 1) > 0 &&
      activeApproval.approval.allowedTools.includes('flow_generate_broll'),
  )
  const canGenerateLipsync = Boolean(
    activeApproval &&
      (activeApproval.approval.maxComfyJobs ?? 1) > 0 &&
      activeApproval.approval.allowedTools.includes('comfy_generate_lipsync'),
  )

  const filteredScenes = snapshot.storyboardScenes.filter((scene) => {
    if (filter === 'vocal') return scene.sceneKind === 'vocal_lipsync'
    if (filter === 'broll') return scene.sceneKind === 'broll'
    if (filter === 'with_media') {
      return snapshot.sceneAssets.some((a) => a.sceneNumber === scene.sceneNumber)
    }
    return true
  })

  async function handleAuthorize() {
    const parseNonNeg = (raw: string, fallback: number) => {
      const trimmed = raw.trim()
      if (!trimmed) return fallback
      const n = Number(trimmed)
      return Number.isFinite(n) && n >= 0 ? n : fallback
    }
    const maxCredits = parseNonNeg(authMaxCredits, 0)
    const maxImages = Math.floor(parseNonNeg(authMaxImages, 0))
    const maxVeo = Math.floor(parseNonNeg(authMaxVeo, 0))
    const maxComfy = Math.floor(parseNonNeg(authMaxComfy, 0))
    const maxUsd = parseNonNeg(authMaxUsd, 0)
    const allowedTools: string[] = []
    if (maxImages > 0) allowedTools.push('flow_generate_image')
    if (maxVeo > 0) allowedTools.push('flow_generate_broll')
    if (maxComfy > 0) {
      allowedTools.push('comfy_generate_lipsync', 'runpod_start')
    }
    if (allowedTools.length === 0) {
      onNotify('Defina ao menos um teto maior que zero (Imagens, Veo ou ComfyUI).', 'error')
      return
    }

    setBusy(true)
    try {
      const next = await api.aiStudio.authorizePaidStage({
        runId: snapshot.run.id,
        scope: 'paid_generation',
        maxReferences: maxImages > 0 ? 18 : 0,
        maxGeneratedImages: maxImages,
        maxFlowCredits: maxCredits,
        maxVeoVideos: maxVeo,
        maxComfyJobs: maxComfy,
        maxRunpodUsd: maxUsd,
        allowedTools,
        humanAuthorizationNote: authNote.trim(),
        supersedesApprovalId: activeApproval?.approval.id,
      })
      onSnapshotChange(next)
      onNotify('Autorização financeira registrada com tetos cumulativos ativos.')
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setBusy(false)
    }
  }

  async function handleRevoke(approvalId: string) {
    setBusy(true)
    try {
      const next = await api.aiStudio.revokeAuthorization({
        runId: snapshot.run.id,
        approvalId,
        reason: 'Revogada pelo usuário na interface Clipe com IA.',
      })
      onSnapshotChange(next)
      onNotify('Autorização revogada atomicamente. Novas gerações pagas bloqueadas.')
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setBusy(false)
    }
  }

  async function handleValidatePrompts() {
    try {
      const res = await api.aiStudio.validateRunPrompts(snapshot.run.id)
      setValidationResult(res)
      onNotify(
        res.valid
          ? 'Validação determinística dos prompts aprovada sem erros bloqueantes.'
          : `Validação encontrou ${res.issues.length} alerta(s)/erro(s).`,
        res.valid ? 'ok' : 'error',
      )
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    }
  }

  async function handleSavePrompt(sceneNumber: number) {
    try {
      const next = await api.aiStudio.updateScenePrompt({
        runId: snapshot.run.id,
        sceneNumber,
        ...promptDraft,
      })
      onSnapshotChange(next)
      setEditingSceneNum(null)
      onNotify(`Prompts da cena #${sceneNumber} salvos.`)
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    }
  }

  async function handleImportAsset(
    sceneNumber: number,
    assetRole: 'frame_image' | 'lipsync_video' | 'broll_video',
  ) {
    const file =
      assetRole === 'frame_image'
        ? await api.dialog.selectImage()
        : (await api.dialog.selectFiles())[0] ?? null
    if (!file) return
    try {
      const next = await api.aiStudio.importManualSceneAsset({
        runId: snapshot.run.id,
        sceneNumber,
        assetRole,
        sourceFilePath: file,
      })
      onSnapshotChange(next)
      onNotify(`Mídia manual (${assetRole}) importada para cena #${sceneNumber}.`)
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    }
  }

  async function handleEnqueue(
    sceneNumber: number,
    sceneId: string,
    kind: 'scene_frame' | 'broll_video' | 'lipsync_video',
    prompt: string,
    extra?: { initialFramePath?: string; imagePath?: string; audioPath?: string; audioDurationSec?: number },
  ) {
    if (!activeApproval) {
      onNotify('Autorize um orçamento antes de gerar mídias externas.', 'error')
      return
    }
    if (
      kind === 'broll_video' &&
      selectedQualityMeta.requiresExplicitUpscaleAuthorization &&
      !authorizePaidUpscale
    ) {
      onNotify(
        `Upscale ${selectedQualityMeta.shortLabel} tem custo extra de +${selectedQualityMeta.upscaleCreditsEstimate} cr. Marque a autorização de upscale ou selecione 720p Original.`,
        'error',
      )
      return
    }
    try {
      const queued = await api.aiStudio.enqueueGeneration({
        runId: snapshot.run.id,
        authorizationId: activeApproval.approval.id,
        kind,
        sceneNumber,
        sceneId,
        prompt,
        ...(kind === 'broll_video'
          ? {
              downloadQuality: brollDownloadQuality,
              authorizePaidUpscale: selectedQualityMeta.requiresExplicitUpscaleAuthorization
                ? authorizePaidUpscale
                : false,
            }
          : {}),
        ...(kind === 'lipsync_video' && allowTempRunpodPod
          ? {
              allowTemporaryPodCreation: true,
              temporaryPodGpuAllowlist: [
                'NVIDIA RTX PRO 4500 Blackwell',
                'NVIDIA RTX PRO 4500 Blackwell Server Edition',
                'NVIDIA RTX 6000 Ada Generation',
              ],
              terminateTemporaryPodOnFinish: true,
            }
          : {}),
        allowPilotQcDelegation: activeApproval.approval.allowPilotQcDelegation,
        ...extra,
      })
      onNotify(
        `Cena ${sceneId} (${kind}${kind === 'broll_video' ? ` · ${selectedQualityMeta.shortLabel}` : ''}) enfileirada na fila ${queued.queue}.`,
      )
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    }
  }

  async function handleEnqueueLipsyncBatch() {
    if (!activeApproval) {
      onNotify('Autorize um orçamento antes de gerar mídias externas.', 'error')
      return
    }
    if (selectedBatchScenes.length < 2) {
      onNotify('Selecione ao menos 2 cenas vocais com frame pronto para processar na mesma sessão GPU.', 'error')
      return
    }
    try {
      const queued = await api.aiStudio.enqueueLipsyncBatch({
        runId: snapshot.run.id,
        authorizationId: activeApproval.approval.id,
        sceneNumbers: [...selectedBatchScenes].sort((a, b) => a - b),
        ...(allowTempRunpodPod
          ? {
              allowTemporaryPodCreation: true,
              temporaryPodGpuAllowlist: [
                'NVIDIA RTX PRO 4500 Blackwell',
                'NVIDIA RTX PRO 4500 Blackwell Server Edition',
                'NVIDIA RTX 6000 Ada Generation',
              ],
              terminateTemporaryPodOnFinish: true,
            }
          : {}),
      })
      setSelectedBatchScenes([])
      onNotify(
        `Lote com ${queued.sceneCount} cenas enfileirado na mesma sessão GPU (${activeLipsyncLabel}) sem redownload entre cenas.`,
      )
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    }
  }

  async function handleReviewAsset(assetId: string, decision: 'approved' | 'rejected') {
    try {
      const next = await api.aiStudio.reviewSceneAsset({
        runId: snapshot.run.id,
        assetId,
        decision,
        lockedByHuman: decision === 'approved',
      })
      onSnapshotChange(next)
      onNotify(`Asset ${decision === 'approved' ? 'aprovado e travado' : 'rejeitado'}.`)
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    }
  }

  return (
    <div className="flex flex-col gap-6">
      {/* Painel de Autorizações Financeiras & Monitor de Jobs */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
        <section className="rounded-2xl border border-white/10 bg-[#0b1216] p-5">
          <div className="flex items-center justify-between">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-white">
              <ShieldCheck className="h-4 w-4 text-emerald-400" />
              Autorização Financeira & Tetos Cumulativos
            </h2>
            {activeApproval ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleRevoke(activeApproval.approval.id)}
                className="inline-flex items-center gap-1 rounded-lg border border-rose-500/40 bg-rose-500/15 px-3 py-1 text-xs font-semibold text-rose-200 hover:bg-rose-500/25"
              >
                <Ban className="h-3.5 w-3.5" />
                Revogar ativa
              </button>
            ) : null}
          </div>

          {activeApproval ? (
            <div className="mt-3 grid grid-cols-2 gap-2 rounded-xl border border-emerald-500/25 bg-emerald-500/[0.06] p-3 text-xs sm:grid-cols-5">
              <div>
                <div className="text-[10px] text-slate-400">Créditos Flow</div>
                <div className="font-semibold tabular-nums text-white">
                  {activeApproval.ledger.committedOrReservedCredits} / {activeApproval.approval.maxFlowCredits ?? '∞'}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-slate-400">Imagens</div>
                <div className="font-semibold tabular-nums text-white">
                  {activeApproval.ledger.totalGeneratedImagesCount} / {activeApproval.approval.maxGeneratedImages ?? '∞'}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-slate-400">Vídeos Veo</div>
                <div className="font-semibold tabular-nums text-white">
                  {activeApproval.ledger.totalGeneratedVideosCount} / {activeApproval.approval.maxVeoVideos ?? '∞'}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-slate-400">Jobs ComfyUI</div>
                <div className="font-semibold tabular-nums text-white">
                  {activeApproval.ledger.totalComfyJobsCount} / {activeApproval.approval.maxComfyJobs ?? '∞'}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-slate-400">RunPod USD</div>
                <div className="font-semibold tabular-nums text-white">
                  ${activeApproval.ledger.committedOrReservedUsd.toFixed(2)} / $
                  {(activeApproval.approval.maxRunpodUsd ?? 0).toFixed(2)}
                </div>
              </div>
            </div>
          ) : (
            <div className="mt-3 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">
              Nenhuma autorização financeira ativa. Toda geração paga externa está bloqueada por padrão.
            </div>
          )}

          <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-5">
            <label className="text-[10px] text-slate-400">
              Max Créditos
              <input
                value={authMaxCredits}
                onChange={(e) => setAuthMaxCredits(e.target.value)}
                className="mt-1 w-full rounded-lg border border-white/10 bg-black/40 px-2 py-1 text-xs text-white"
              />
            </label>
            <label className="text-[10px] text-slate-400">
              Max Imagens
              <input
                value={authMaxImages}
                onChange={(e) => setAuthMaxImages(e.target.value)}
                className="mt-1 w-full rounded-lg border border-white/10 bg-black/40 px-2 py-1 text-xs text-white"
              />
            </label>
            <label className="text-[10px] text-slate-400">
              Max Veo
              <input
                value={authMaxVeo}
                onChange={(e) => setAuthMaxVeo(e.target.value)}
                className="mt-1 w-full rounded-lg border border-white/10 bg-black/40 px-2 py-1 text-xs text-white"
              />
            </label>
            <label className="text-[10px] text-slate-400">
              Max ComfyUI
              <input
                value={authMaxComfy}
                onChange={(e) => setAuthMaxComfy(e.target.value)}
                className="mt-1 w-full rounded-lg border border-white/10 bg-black/40 px-2 py-1 text-xs text-white"
              />
            </label>
            <label className="text-[10px] text-slate-400">
              Max RunPod ($)
              <input
                value={authMaxUsd}
                onChange={(e) => setAuthMaxUsd(e.target.value)}
                className="mt-1 w-full rounded-lg border border-white/10 bg-black/40 px-2 py-1 text-xs text-white"
              />
            </label>
          </div>
          <div className="mt-2.5 flex gap-2">
            <input
              value={authNote}
              onChange={(e) => setAuthNote(e.target.value)}
              className="min-w-0 flex-1 rounded-lg border border-white/10 bg-black/40 px-2.5 py-1.5 text-xs text-white"
            />
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleAuthorize()}
              className="rounded-lg bg-emerald-500 px-3.5 py-1.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
            >
              {activeApproval ? 'Substituir teto' : 'Autorizar teto'}
            </button>
          </div>
        </section>

        <section className="rounded-2xl border border-white/10 bg-[#0b1216] p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-white">
              Filas & Jobs Assíncronos ({snapshot.asyncJobs.length})
            </h2>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={async () => onSnapshotChange(await api.aiStudio.pauseRun(snapshot.run.id))}
                className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] text-slate-200 hover:bg-white/10"
              >
                <Pause className="h-3 w-3" />
                Pausar
              </button>
              <button
                type="button"
                onClick={async () => onSnapshotChange(await api.aiStudio.resumeRun(snapshot.run.id))}
                className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] text-slate-200 hover:bg-white/10"
              >
                <Play className="h-3 w-3" />
                Retomar
              </button>
              <button
                type="button"
                onClick={async () => {
                  const res = await api.aiStudio.cancelPendingJobs(snapshot.run.id)
                  onSnapshotChange(res.snapshot)
                  onNotify(`${res.cancelledCount} tarefa(s) pendente(s) canceladas.`)
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1 text-[11px] text-rose-200 hover:bg-rose-500/20"
              >
                Cancelar fila
              </button>
            </div>
          </div>

          <div className="mt-3 grid grid-cols-3 gap-2 text-center text-[11px]">
            <div className="rounded-lg border border-white/5 bg-black/30 p-2">
              <div className="text-slate-400">Flow Imagem</div>
              <div className="font-semibold text-white">
                {snapshot.queueStatus.flow_image.queued} na fila ·{' '}
                {snapshot.queueStatus.flow_image.running ? 'ativa' : 'ociosa'}
              </div>
            </div>
            <div className="rounded-lg border border-white/5 bg-black/30 p-2">
              <div className="text-slate-400">Flow Vídeo Veo</div>
              <div className="font-semibold text-white">
                {snapshot.queueStatus.flow_video.queued} na fila ·{' '}
                {snapshot.queueStatus.flow_video.running ? 'ativa' : 'ociosa'}
              </div>
            </div>
            <div className="rounded-lg border border-white/5 bg-black/30 p-2">
              <div className="text-slate-400">ComfyUI LTX</div>
              <div className="font-semibold text-white">
                {snapshot.queueStatus.comfy_lipsync.queued} na fila ·{' '}
                {snapshot.queueStatus.comfy_lipsync.running ? 'ativa' : 'ociosa'}
              </div>
            </div>
          </div>

          <div className="mt-3 max-h-36 space-y-1.5 overflow-auto pr-1 text-xs">
            {snapshot.asyncJobs.slice(0, 12).map((j) => (
              <div
                key={j.jobId}
                className="flex items-center justify-between gap-2 rounded-lg border border-white/5 bg-black/30 px-2.5 py-1.5"
              >
                <div className="min-w-0">
                  <div className="truncate font-medium text-slate-200">
                    {j.toolName} · {j.targetRefId || `Cena #${j.sceneNumber ?? '-'}`}
                  </div>
                  <div className="truncate text-[11px] text-slate-400">{j.stageLabel}</div>
                </div>
                <span className="shrink-0 rounded bg-white/10 px-2 py-0.5 text-[10px] text-slate-200">
                  {j.status} ({j.progressPercent}%)
                </span>
              </div>
            ))}
            {snapshot.asyncJobs.length === 0 ? (
              <div className="py-3 text-center text-xs text-slate-500">Nenhum job disparado ainda.</div>
            ) : null}
          </div>

          {snapshot.watchdogLeases.length > 0 ? (
            <div className="mt-2.5 space-y-1 border-t border-white/10 pt-2.5 text-[11px]">
              <div className="font-semibold text-slate-300">Watchdog RunPod (Proteção financeira)</div>
              {snapshot.watchdogLeases.map((lease) => (
                <div
                  key={lease.podId}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/5 bg-black/30 px-2.5 py-1.5"
                >
                  <span className="text-slate-200">
                    Pod {lease.podName} ({lease.podId}) · est. ${lease.estimatedUsdAccrued.toFixed(2)} / $
                    {lease.maxUsd.toFixed(2)}
                  </span>
                  <span
                    className={
                      lease.stopVerified
                        ? 'text-emerald-300'
                        : lease.stoppedAtIso
                          ? 'text-amber-300'
                          : 'text-sky-300'
                    }
                  >
                    {lease.stopVerified
                      ? `Parada confirmada (${lease.stopReason ?? 'ok'})`
                      : lease.stoppedAtIso
                        ? `Parada solicitada (${lease.stopReason ?? 'verificando'})`
                        : 'Ativo sob supervisão'}
                  </span>
                </div>
              ))}
            </div>
          ) : null}
        </section>
      </div>

      {/* Storyboard & Cenas */}
      <section className="rounded-2xl border border-white/10 bg-[#0b1216] p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Clapperboard className="h-4 w-4 text-emerald-400" />
            <h2 className="text-base font-semibold text-white">
              Cenas & Storyboard ({filteredScenes.length} / {snapshot.storyboardScenes.length})
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {(
              [
                ['all', 'Todas'],
                ['vocal', 'Vocal / LipSync'],
                ['broll', 'B-roll'],
                ['with_media', 'Com mídia'],
              ] as const
            ).map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                onClick={() => setFilter(k)}
                className={`rounded-lg px-2.5 py-1 text-xs font-medium ${
                  filter === k
                    ? 'bg-emerald-500 text-slate-950'
                    : 'border border-white/10 bg-white/5 text-slate-300 hover:bg-white/10'
                }`}
              >
                {lbl}
              </button>
            ))}
            <button
              type="button"
              onClick={() => void handleValidatePrompts()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-sky-500/30 bg-sky-500/10 px-3 py-1 text-xs font-medium text-sky-300 hover:bg-sky-500/20"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Validar prompts
            </button>
          </div>
        </div>

        {validationResult ? (
          <div
            className={`mt-3 rounded-xl border p-3 text-xs ${
              validationResult.valid
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
                : 'border-amber-500/30 bg-amber-500/10 text-amber-200'
            }`}
          >
            {validationResult.valid
              ? 'Todos os prompts validados sem violações bloqueantes.'
              : `${validationResult.issues.length} apontamento(s): ${validationResult.issues
                  .slice(0, 4)
                  .map((i) => `Cena #${i.sceneNumber}: ${i.message}`)
                  .join(' | ')}`}
          </div>
        ) : null}

        {/* Barra de economia financeira para download Veo B-roll (720p padrão, upscale sob autorização) */}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-sky-500/20 bg-sky-500/[0.05] px-3.5 py-2.5 text-xs">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="font-semibold text-sky-200">Qualidade de download B-roll (Veo):</span>
            <select
              value={brollDownloadQuality}
              onChange={(e) => {
                const nextQ = e.target.value as FlowVideoDownloadQuality
                setBrollDownloadQuality(nextQ)
                setAuthorizePaidUpscale(false)
              }}
              className="rounded-lg border border-white/15 bg-black/50 px-2.5 py-1 text-xs text-white"
            >
              <option value="original">{FLOW_VIDEO_DOWNLOAD_QUALITY_META.original.label}</option>
              <option value="1080p">{FLOW_VIDEO_DOWNLOAD_QUALITY_META['1080p'].label}</option>
              <option value="4k">{FLOW_VIDEO_DOWNLOAD_QUALITY_META['4k'].label}</option>
            </select>
            <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-300">
              Lower Priority ativo ({snapshot.run.brollModel || 'Veo 3.1 - Lite [Lower Priority]'})
            </span>
          </div>
          {selectedQualityMeta.requiresExplicitUpscaleAuthorization ? (
            <label className="flex items-center gap-2 text-[11px] text-amber-200">
              <input
                type="checkbox"
                checked={authorizePaidUpscale}
                onChange={(e) => setAuthorizePaidUpscale(e.target.checked)}
                className="h-3.5 w-3.5 accent-amber-400"
              />
              <span>
                Autorizo explicitamente +{selectedQualityMeta.upscaleCreditsEstimate} cr. de upscale (
                {selectedQualityMeta.resolutionHint})
              </span>
            </label>
          ) : (
            <span className="text-[11px] text-emerald-300">
              Custo extra de upscale: <strong>0 créditos</strong> (modo econômico padrão).
            </span>
          )}
        </div>

        {/* Controle explícito de provisionamento temporário RunPod + lote multi-cena na mesma GPU (LTX-2.5) */}
        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-violet-500/20 bg-violet-500/[0.05] px-3.5 py-2 text-xs">
          <label className="flex items-center gap-2 text-[11px] text-violet-200">
            <input
              type="checkbox"
              data-testid="allow-temp-runpod-pod"
              checked={allowTempRunpodPod}
              onChange={(e) => setAllowTempRunpodPod(e.target.checked)}
              className="h-3.5 w-3.5 accent-violet-400"
            />
            <span>
              Permitir criar <strong>1 Pod temporário {activeLipsyncLabel}</strong> (ComfyUI 0.45.0 / CUDA 13.2 ·
              Blackwell 32 GB ou RTX 6000 Ada 48 GB) se os hosts existentes estiverem lotados —{' '}
              <em>exclui só o temporário ao concluir</em>
            </span>
          </label>
          <div className="flex flex-wrap items-center gap-2">
            {selectedBatchScenes.length > 0 ? (
              <button
                type="button"
                disabled={!canGenerateLipsync || selectedBatchScenes.length < 2}
                onClick={() => void handleEnqueueLipsyncBatch()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-violet-500 px-3 py-1 text-[11px] font-semibold text-white hover:bg-violet-400 disabled:opacity-40"
              >
                <Mic2 className="h-3 w-3" />
                Gerar {selectedBatchScenes.length} cenas na mesma GPU ({activeLipsyncLabel})
              </button>
            ) : null}
            <span className="text-[10px] text-slate-400">
              Modo isolado: Pods manuais 100% protegidos · Reutiliza AtlasStudio-LTX25 automaticamente · Nunca exclui Network Volume
            </span>
          </div>
        </div>

        <div className="mt-4 space-y-3">
          {filteredScenes.map((scene) => {
            const sceneId = String(scene.attributes?.sceneId || `S${String(scene.sceneNumber).padStart(2, '0')}`)
            const assets = snapshot.sceneAssets
              .filter((a) => a.sceneNumber === scene.sceneNumber)
              .sort((a, b) => b.version - a.version)
            const frameAsset = assets.find((a) => a.assetRole === 'frame_image')
            const videoAsset = assets.find(
              (a) => a.assetRole === 'lipsync_video' || a.assetRole === 'broll_video',
            )
            const isEditing = editingSceneNum === scene.sceneNumber

            return (
              <div
                key={scene.id}
                className="rounded-2xl border border-white/10 bg-black/30 p-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      {(scene.sceneKind === 'vocal_lipsync' || scene.requiresLipSync) && frameAsset ? (
                        <input
                          type="checkbox"
                          title="Selecionar cena para lote na mesma sessão GPU (LTX-2.5)"
                          checked={selectedBatchScenes.includes(scene.sceneNumber)}
                          onChange={(e) =>
                            setSelectedBatchScenes((prev) =>
                              e.target.checked
                                ? [...new Set([...prev, scene.sceneNumber])]
                                : prev.filter((n) => n !== scene.sceneNumber),
                            )
                          }
                          className="h-3.5 w-3.5 accent-violet-400"
                        />
                      ) : null}
                      <span className="rounded bg-white/10 px-2 py-0.5 font-mono text-xs font-semibold text-white">
                        {sceneId} (#{scene.sceneNumber})
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ${
                          scene.sceneKind === 'broll'
                            ? 'bg-sky-500/20 text-sky-300'
                            : 'bg-emerald-500/20 text-emerald-300'
                        }`}
                      >
                        {scene.sceneKind === 'broll' ? (
                          <Film className="h-3 w-3" />
                        ) : (
                          <Mic2 className="h-3 w-3" />
                        )}
                        {scene.sceneKind === 'broll' ? 'B-roll' : 'Vocal / LipSync'}
                      </span>
                      <span className="text-xs tabular-nums text-slate-400">
                        Edit: {scene.editStartSec.toFixed(2)}s → {scene.editEndSec.toFixed(2)}s (
                        {(scene.editEndSec - scene.editStartSec).toFixed(2)}s) · SyncOffset:{' '}
                        {scene.syncOffsetSec.toFixed(2)}s
                      </span>
                    </div>
                    {typeof scene.attributes?.songExcerpt === 'string' && scene.attributes.songExcerpt ? (
                      <p className="mt-1.5 text-xs italic text-slate-300">“{scene.attributes.songExcerpt}”</p>
                    ) : null}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      disabled={!canGenerateImages}
                      title={
                        canGenerateImages
                          ? 'Gerar frame inicial no Google Flow'
                          : 'Desabilitado pela autorização atual (0 imagens Flow autorizadas)'
                      }
                      onClick={() =>
                        void handleEnqueue(scene.sceneNumber, sceneId, 'scene_frame', scene.flowPrompt)
                      }
                      className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-medium text-emerald-300 hover:bg-emerald-500/20 disabled:opacity-40"
                    >
                      <ImageIcon className="h-3 w-3" />
                      Gerar frame
                    </button>
                    {scene.sceneKind === 'vocal_lipsync' || scene.requiresLipSync ? (
                      <button
                        type="button"
                        disabled={!canGenerateLipsync || !frameAsset}
                        title={
                          !canGenerateLipsync
                            ? 'Desabilitado pela autorização atual (0 jobs ComfyUI autorizados)'
                            : !frameAsset
                              ? 'Gere ou importe o frame inicial da cena antes do LipSync.'
                              : `Disparar LipSync ComfyUI (${snapshot.run.lipsyncWorkflowPreset || 'ltx-2.5'}) usando frame real + corte WAV`
                        }
                        onClick={() =>
                          void handleEnqueue(
                            scene.sceneNumber,
                            sceneId,
                            'lipsync_video',
                            scene.ltxPrompt || scene.flowPrompt,
                            {
                              imagePath: frameAsset?.localPath,
                              audioDurationSec: Number(
                                Math.max(1, scene.genEndSec - scene.genStartSec).toFixed(3),
                              ),
                            },
                          )
                        }
                        className="inline-flex items-center gap-1 rounded-lg border border-violet-500/40 bg-violet-500/15 px-2.5 py-1 text-[11px] font-medium text-violet-200 hover:bg-violet-500/25 disabled:opacity-40"
                      >
                        <Mic2 className="h-3 w-3" />
                        Gerar LipSync
                      </button>
                    ) : null}
                    {scene.sceneKind === 'broll' || !scene.requiresLipSync ? (
                      <button
                        type="button"
                        disabled={!canGenerateBroll}
                        title={
                          canGenerateBroll
                            ? `Gerar B-roll Veo (${selectedQualityMeta.shortLabel})`
                            : 'Desabilitado pela autorização atual (0 vídeos Veo autorizados)'
                        }
                        onClick={() =>
                          void handleEnqueue(
                            scene.sceneNumber,
                            sceneId,
                            'broll_video',
                            scene.veoPrompt || scene.flowPrompt,
                            { initialFramePath: frameAsset?.localPath },
                          )
                        }
                        className="inline-flex items-center gap-1 rounded-lg border border-sky-500/30 bg-sky-500/10 px-2.5 py-1 text-[11px] font-medium text-sky-300 hover:bg-sky-500/20 disabled:opacity-40"
                      >
                        <Sparkles className="h-3 w-3" />
                        Gerar Veo
                      </button>
                    ) : null}
                    <button
                      type="button"
                      onClick={() => void handleImportAsset(scene.sceneNumber, 'frame_image')}
                      className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] text-slate-300 hover:bg-white/10"
                    >
                      <Upload className="h-3 w-3" />
                      Img manual
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void handleImportAsset(
                          scene.sceneNumber,
                          scene.sceneKind === 'broll' ? 'broll_video' : 'lipsync_video',
                        )
                      }
                      className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] text-slate-300 hover:bg-white/10"
                    >
                      <Upload className="h-3 w-3" />
                      Vídeo manual
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (isEditing) {
                          setEditingSceneNum(null)
                        } else {
                          setEditingSceneNum(scene.sceneNumber)
                          setPromptDraft({
                            flowPrompt: scene.flowPrompt,
                            ltxPrompt: scene.ltxPrompt,
                            veoPrompt: scene.veoPrompt,
                          })
                        }
                      }}
                      className="rounded-lg border border-white/10 px-2.5 py-1 text-[11px] text-slate-300 hover:bg-white/10"
                    >
                      {isEditing ? 'Fechar prompts' : 'Editar prompts'}
                    </button>
                  </div>
                </div>

                {/* Preview de mídia gerada + QC humano individual */}
                {(frameAsset || videoAsset) ? (
                  <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2">
                    {frameAsset ? (
                      <div className="rounded-xl border border-white/10 bg-black/40 p-2.5">
                        <div className="mb-1.5 flex items-center justify-between text-[11px]">
                          <span className="font-medium text-slate-200">
                            Frame v{frameAsset.version} ({frameAsset.modelUsed || frameAsset.provider})
                          </span>
                          <span className="text-slate-400">{frameAsset.approvalStatus}</span>
                        </div>
                        <LocalImageThumb
                          filePath={frameAsset.localPath}
                          alt={`Frame ${sceneId}`}
                          className="h-40 w-full rounded-lg object-cover"
                        />
                        <div className="mt-2 flex items-center justify-between gap-2 text-[11px]">
                          <span className="text-slate-500">
                            {frameAsset.width ?? '?'}×{frameAsset.height ?? '?'} · {frameAsset.creditsUsed} créd
                          </span>
                          <div className="flex gap-1.5">
                            <button
                              type="button"
                              onClick={() => void handleReviewAsset(frameAsset.id, 'approved')}
                              className="inline-flex items-center gap-1 rounded bg-emerald-500/20 px-2 py-0.5 text-emerald-300 hover:bg-emerald-500/30"
                            >
                              <CheckCircle2 className="h-3 w-3" />
                              Aprovar
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleReviewAsset(frameAsset.id, 'rejected')}
                              className="inline-flex items-center gap-1 rounded bg-rose-500/20 px-2 py-0.5 text-rose-300 hover:bg-rose-500/30"
                            >
                              <XCircle className="h-3 w-3" />
                              Rejeitar
                            </button>
                          </div>
                        </div>
                      </div>
                    ) : null}

                    {videoAsset ? (
                      <div className="rounded-xl border border-white/10 bg-black/40 p-2.5">
                        <div className="mb-1.5 flex items-center justify-between text-[11px]">
                          <span className="font-medium text-slate-200">
                            Vídeo {videoAsset.assetRole} v{videoAsset.version} ({videoAsset.modelUsed || videoAsset.provider})
                          </span>
                          <span className="text-slate-400">{videoAsset.approvalStatus}</span>
                        </div>
                        <video
                          controls
                          src={toLocalAtlasMediaUrl(videoAsset.localPath)}
                          className="h-40 w-full rounded-lg bg-black object-contain"
                        />
                        <div className="mt-2 flex items-center justify-between gap-2 text-[11px]">
                          <span className="text-slate-500">
                            {videoAsset.durationSec?.toFixed(2) ?? '?'}s · {videoAsset.width ?? '?'}×
                            {videoAsset.height ?? '?'}
                          </span>
                          <div className="flex gap-1.5">
                            <button
                              type="button"
                              onClick={() => void handleReviewAsset(videoAsset.id, 'approved')}
                              className="inline-flex items-center gap-1 rounded bg-emerald-500/20 px-2 py-0.5 text-emerald-300 hover:bg-emerald-500/30"
                            >
                              <CheckCircle2 className="h-3 w-3" />
                              Aprovar
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleReviewAsset(videoAsset.id, 'rejected')}
                              className="inline-flex items-center gap-1 rounded bg-rose-500/20 px-2 py-0.5 text-rose-300 hover:bg-rose-500/30"
                            >
                              <XCircle className="h-3 w-3" />
                              Rejeitar
                            </button>
                          </div>
                        </div>
                      </div>
                    ) : null}
                  </div>
                ) : null}

                {isEditing ? (
                  <div className="mt-3 space-y-2 rounded-xl border border-emerald-500/25 bg-black/40 p-3">
                    <label className="block text-[11px] text-slate-300">
                      Prompt Flow (Imagem)
                      <textarea
                        rows={2}
                        value={promptDraft.flowPrompt}
                        onChange={(e) => setPromptDraft((p) => ({ ...p, flowPrompt: e.target.value }))}
                        className="mt-1 w-full rounded-lg border border-white/10 bg-black p-2 text-xs text-white"
                      />
                    </label>
                    <label className="block text-[11px] text-slate-300">
                      Prompt {activeLipsyncLabel} (Lipsync / Direção Cinematográfica em Inglês)
                      <textarea
                        rows={4}
                        value={promptDraft.ltxPrompt}
                        onChange={(e) => setPromptDraft((p) => ({ ...p, ltxPrompt: e.target.value }))}
                        className="mt-1 w-full rounded-lg border border-white/10 bg-black p-2 text-xs text-white"
                      />
                    </label>
                    <label className="block text-[11px] text-slate-300">
                      Prompt Veo (B-roll)
                      <textarea
                        rows={2}
                        value={promptDraft.veoPrompt}
                        onChange={(e) => setPromptDraft((p) => ({ ...p, veoPrompt: e.target.value }))}
                        className="mt-1 w-full rounded-lg border border-white/10 bg-black p-2 text-xs text-white"
                      />
                    </label>
                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={() => void handleSavePrompt(scene.sceneNumber)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-slate-950"
                      >
                        <Save className="h-3.5 w-3.5" />
                        Salvar prompts
                      </button>
                    </div>
                  </div>
                ) : null}
              </div>
            )
          })}

          {filteredScenes.length === 0 ? (
            <div className="flex items-center gap-2 rounded-xl border border-dashed border-white/10 p-6 text-xs text-slate-400">
              <AlertTriangle className="h-4 w-4 text-amber-400" />
              Nenhuma cena encontrada para o filtro selecionado.
            </div>
          ) : null}
        </div>
      </section>
    </div>
  )
}
