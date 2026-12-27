import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowUpRight,
  Check,
  Clapperboard,
  Film,
  Layers,
  Loader2,
  Music,
  RefreshCw,
  Send,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react'
import { COMFY_DOWNLOAD_SUBDIR, isComfyBatchInProgress, planComfyScenes } from '@shared/comfy'
import type { LipSyncRef } from '@shared/lipSyncRefs'
import type {
  LiveDirectorAssembleEditorResult,
  LiveDirectorBackgroundTask,
  LiveDirectorProjectPlan,
  LiveDirectorWorkspaceSnapshot,
} from '@shared/liveDirector/contracts'
import { useComfyQueue } from '../../hooks/useComfyQueue'
import { LiveDirectorTakesPanel } from './LiveDirectorTakesPanel'
import { ComfyRunpodBar } from '../lipsync/ComfyRunpodBar'
import { AttentionLine } from '../aiStudio/studio/studioScoreParts'
import { getAtlasApi } from '../../lib/api'

const btnSecondary =
  'inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-lg bg-elevated px-3 text-body-sm font-medium text-text transition-colors hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 disabled:opacity-45'
const btnPrimary =
  'inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-xl bg-accent px-4 text-body-sm font-semibold text-on-accent transition-colors hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 disabled:opacity-45'

function cleanError(err: unknown, fallback: string): string {
  if (!(err instanceof Error) || !err.message) return fallback
  return err.message.replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/i, '').trim() || fallback
}

function fmtSec(sec: number): string {
  const safe = Math.max(0, Math.floor(sec))
  return `${Math.floor(safe / 60)}:${String(safe % 60).padStart(2, '0')}`
}

function stripPromptBoilerplate(prompt: string): string {
  return prompt
    .replace(/^###\s*Reference Sheet Description[\s\S]*?###\s*Target Description\s*/i, '')
    .replace(/^MULTICAM STATION \[[^\]]+\]:[^\n]*\n\n/i, '')
    .replace(/^LIVE CONCERT CONTINUITY LOCK:[\s\S]*?\n\n/i, '')
    .replace(/^Atlas\s+(?:physical|conditional)\s+stage\s+continuity:[\s\S]*?\n\n/i, '')
    .replace(/\bfrom the (?:bottom right|top right|bottom left|top left|left|right) of the reference sheet\b/gi, '')
    .replace(/\bfrom the (?:bottom right|top right|left)\b/gi, '')
    .replace(/\bthe audio is the song:[\s\S]*$/i, '')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\s+([,.;:])/g, '$1')
    .trim()
}

export interface LiveDirectorLipSyncStudioProps {
  projectId: string
  projectName: string
  projectFolderPath: string | null
  trackId: string
  plan: LiveDirectorProjectPlan
  activeTasks?: LiveDirectorBackgroundTask[]
  onWorkspaceChange: (ws: LiveDirectorWorkspaceSnapshot) => void
  onAnimateFlowBRolls?: () => Promise<void>
  onOpenFlowVideos: (batchId: string | null) => void
  onOpenEditor?: (editorProjectId: string) => void
}

/**
 * Etapa 5 — Vídeos e LipSync (layout em 2 pistas paralelas limpas, padrão Luz ambiente):
 * Esquerda: RunPod / ComfyUI LTX-2.3 (Camada A · Áudio 1 LipSync + Camada B · Áudio 2 No Beat + Fila ativa).
 * Direita: Atlas Flow Vídeo / Veo 3 (Camada B · B-Rolls Cinemáticos + atalho livre para aba Vídeos).
 */
export function LiveDirectorLipSyncStudio({
  projectId,
  projectName,
  projectFolderPath,
  trackId,
  plan,
  activeTasks = [],
  onWorkspaceChange,
  onAnimateFlowBRolls,
  onOpenFlowVideos,
  onOpenEditor,
}: LiveDirectorLipSyncStudioProps) {
  const api = getAtlasApi()
  const comfyQueue = useComfyQueue()

  const [refs, setRefs] = useState<LipSyncRef[]>([])
  const [loadingRefs, setLoadingRefs] = useState(false)
  const [localBusy, setLocalBusy] = useState<string | null>(null)
  const remoteBusyKey = useMemo(() => {
    const task = activeTasks.find(
      (t) =>
        t.status === 'running' &&
        (t.kind === 'lipsync_prepare' ||
          t.kind === 'export_audios' ||
          t.kind === 'assemble_editor' ||
          t.kind === 'flow_send'),
    )
    if (!task) return null
    return task.busyKey === 'flow_layerB_videos' ? 'flow_b_videos' : task.busyKey
  }, [activeTasks])
  const busy = localBusy ?? remoteBusyKey
  const setBusy = setLocalBusy
  const [activeLayerPrepared, setActiveLayerPrepared] = useState<'A' | 'B' | 'AB' | null>(null)
  const [outputDir, setOutputDir] = useState<string | null>(
    projectFolderPath ? `${projectFolderPath.replace(/[\\/]+$/, '')}\\${COMFY_DOWNLOAD_SUBDIR}` : null,
  )
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [assembledEditor, setAssembledEditor] = useState<LiveDirectorAssembleEditorResult | null>(null)

  const projectBatch = useMemo(
    () => comfyQueue.views.find((v) => v.batch.projectId === projectId) ?? null,
    [comfyQueue.views, projectId],
  )
  const projectLocked = Boolean(projectBatch && isComfyBatchInProgress(projectBatch.batch.status))

  const refreshSeqRef = useRef(0)

  const refreshRefs = useCallback(async () => {
    const seq = ++refreshSeqRef.current
    if (!projectId) {
      setRefs([])
      return
    }
    setLoadingRefs(true)
    try {
      const list = await api.lipSyncRefs.list({ projectId, status: 'active' })
      if (refreshSeqRef.current === seq) setRefs(list)
    } catch {
      /* preserva estado atual */
    } finally {
      if (refreshSeqRef.current === seq) setLoadingRefs(false)
    }
  }, [api, projectId])

  useEffect(() => {
    void refreshRefs()
  }, [refreshRefs])

  useEffect(() => {
    const subscribe = api.liveDirector.onTaskEvent
    if (typeof subscribe !== 'function') return
    return subscribe((task) => {
      if (task.projectId !== projectId) return
      if (task.kind === 'lipsync_prepare' && task.status === 'completed') {
        void refreshRefs()
      }
    })
  }, [api, projectId, refreshRefs])

  const layerAReadyCount = (plan.direction?.layerA ?? []).filter((s) => Boolean(s.frameImagePath)).length
  const layerATotalCount = plan.direction?.layerA.length ?? 0
  const layerBBeatScenes = (plan.direction?.layerB ?? []).filter((s) => s.engine === 'comfy_music_broll')
  const layerBBeatReadyCount = layerBBeatScenes.filter((s) => Boolean(s.frameImagePath)).length
  const layerBBeatTotalCount = layerBBeatScenes.length
  const combinedReadyCount = layerAReadyCount + layerBBeatReadyCount
  const canPrepareCombined =
    Boolean(plan.direction) &&
    Boolean(trackId) &&
    layerAReadyCount > 0 &&
    layerBBeatReadyCount > 0 &&
    plan.instrumentalAudio.status === 'ready'
  const layerBFlowScenes = (plan.direction?.layerB ?? []).filter((s) => s.engine === 'atlas_flow')
  const layerBFlowReadyCount = layerBFlowScenes.filter((s) => Boolean(s.frameImagePath)).length
  const layerBFlowTotalCount = layerBFlowScenes.length
  const layerBFlowVideosDone = layerBFlowScenes.filter((s) => Boolean(s.videoPath)).length

  // Infere qual modo está carregado em `refs` mesmo depois de reabrir o show.
  const detectedQueueMode = useMemo<'A' | 'B' | 'AB' | null>(() => {
    if (activeLayerPrepared) return activeLayerPrepared
    if (refs.length === 0) return null
    const hasA = refs.some((r) => /^A\d{2,}\s*·/i.test(r.label))
    const hasB = refs.some((r) => /^B\d{2,}\s*·/i.test(r.label))
    if (hasA && hasB) return 'AB'
    if (hasB) return 'B'
    if (hasA) return 'A'
    return null
  }, [activeLayerPrepared, refs])

  useEffect(() => {
    setOutputDir(
      projectFolderPath
        ? `${projectFolderPath.replace(/[\\/]+$/, '')}\\${detectedQueueMode === 'B' ? 'lipsync-broll' : COMFY_DOWNLOAD_SUBDIR}`
        : null,
    )
  }, [projectFolderPath, detectedQueueMode])

  async function prepareLayer(layer: 'A' | 'B' | 'AB') {
    if (!trackId || busy || projectLocked) return
    setBusy(`prep_${layer}`)
    setError('')
    setNotice('')
    try {
      const res = await api.liveDirector.prepareLipSyncQueue({ projectId, trackId, layer })
      onWorkspaceChange(res.workspace)
      setActiveLayerPrepared(layer)
      setOutputDir(res.outputDir)
      await refreshRefs()
      const missingMsg =
        res.missingFrameCount > 0
          ? ` (${res.missingFrameCount} cena(s) ainda sem frame aprovado na Etapa 4 foram ignoradas).`
          : '.'
      setNotice(
        layer === 'AB'
          ? `Lote unificado pronto com ${res.preparedCount} cena(s) (${res.layerACount ?? 0} Camada A · Áudio 1 + ${res.layerBCount ?? 0} Camada B · Áudio 2)${missingMsg} Clique em Gerar na barra RunPod acima.`
          : layer === 'A'
            ? `Camada A pronta com ${res.preparedCount} cena(s) usando Áudio 1 Original${missingMsg} Clique em Gerar na barra RunPod acima.`
            : `Camada B pronta com ${res.preparedCount} cena(s) usando Áudio 2 Sem Vocal${missingMsg} Clique em Gerar na barra RunPod acima.`,
      )
    } catch (err) {
      setError(cleanError(err, 'Não foi possível preparar a fila de LipSync/Vídeos.'))
    } finally {
      setBusy(null)
    }
  }

  async function sendLayerBVideosToFlow() {
    if (busy) return
    setBusy('flow_b_videos')
    setError('')
    setNotice('')
    try {
      if (onAnimateFlowBRolls) {
        await onAnimateFlowBRolls()
        return
      }
      await api.liveDirector.syncFlowApproved(projectId)
      const res = await api.liveDirector.sendToFlow({ projectId, target: 'layerB_videos', autoStart: true })
      onOpenFlowVideos(res.batchId)
      if (res.autoStartError) {
        setError(res.autoStartError)
      }
      if ((res.startedCount ?? 0) > 0) {
        setNotice(`Animação iniciada automaticamente no Estúdio Flow para ${res.startedCount} B-roll(s).`)
      } else {
        setNotice(`${res.sceneCount} B-roll(s) da Camada B sincronizados na aba Vídeos do Estúdio Flow.`)
      }
    } catch (err) {
      setError(cleanError(err, 'Não foi possível enviar os B-rolls para o Estúdio Flow Vídeos.'))
    } finally {
      setBusy(null)
    }
  }

  async function exportDualAudios() {
    if (!trackId || busy) return
    setBusy('export_wav')
    setError('')
    setNotice('')
    try {
      const res = await api.liveDirector.exportDualAudios({ projectId, trackId })
      setNotice(
        res.usedInstrumental
          ? `WAVs exportados: ${res.layerACount} cortes Áudio 1 + ${res.layerBCount} cortes Áudio 2 em ${res.exportDir}`
          : `Exportados ${res.layerACount} cortes do Áudio 1 em ${res.exportDir}.`,
      )
    } catch (err) {
      setError(cleanError(err, 'Não foi possível exportar os recortes WAV.'))
    } finally {
      setBusy(null)
    }
  }

  async function assembleInEditor() {
    if (busy) return
    setBusy('assemble_editor')
    setError('')
    setNotice('')
    try {
      const res = await api.liveDirector.assembleEditor(projectId)
      setAssembledEditor(res)
      const { singer, band, audience, broll } = res.placedCounts
      setNotice(
        res.totalPlaced > 0
          ? `Timeline montada no Editor em 4 faixas: ${singer} Cantor · ${band} Banda · ${audience} Plateia · ${broll} B-Roll.`
          : 'Projeto e 4 faixas preparados no Editor — assim que os vídeos terminarem de baixar, clique novamente para encaixar todos.',
      )
    } catch (err) {
      setError(cleanError(err, 'Não foi possível montar a timeline em 4 faixas no Editor.'))
    } finally {
      setBusy(null)
    }
  }

  function handleGenerateComfy() {
    if (projectLocked && projectBatch) {
      comfyQueue.expand(projectBatch.batch.id)
      return
    }
    const planned = planComfyScenes(refs, comfyQueue.config?.durationPadding ?? 1)
    comfyQueue.openComposer({
      projectId,
      projectName,
      sceneCount: planned.scenes.length,
      totalCount: refs.length,
      problems: planned.problems,
      outputDir,
    })
  }

  const refsMissingAudioCount = refs.filter((r) => !r.audioPath?.trim()).length
  const expectedQueueCount =
    detectedQueueMode === 'AB'
      ? combinedReadyCount
      : detectedQueueMode === 'B'
        ? layerBBeatReadyCount
        : layerAReadyCount
  const queueMismatchHint = useMemo(() => {
    if (refs.length === 0) return ''
    if (refsMissingAudioCount > 0) {
      return `Há ${refsMissingAudioCount} item(ns) na fila sem áudio vinculado. Clique em recarregar para limpar e carregar apenas as cenas sincronizadas.`
    }
    if (expectedQueueCount > 0 && refs.length < expectedQueueCount) {
      const layerLabel =
        detectedQueueMode === 'AB'
          ? 'A + B juntas'
          : detectedQueueMode === 'B'
            ? 'Camada B'
            : 'Camada A'
      return `A fila atual tem ${refs.length} de ${expectedQueueCount} cena(s) aprovada(s) (${layerLabel}). Recarregue para incluir todas as ${expectedQueueCount}.`
    }
    return ''
  }, [detectedQueueMode, expectedQueueCount, refs.length, refsMissingAudioCount])

  return (
    <div className="min-w-0 space-y-5">
      {/* Barra real RunPod / ComfyUI (LTX-2.3 HQ-A) */}
      <ComfyRunpodBar
        onGenerate={handleGenerateComfy}
        generateDisabled={refs.length === 0 || Boolean(busy)}
        isGenerating={projectLocked}
      />

      {error && (
        <AttentionLine tone="danger" action="Fechar" onAction={() => setError('')}>
          {error}
        </AttentionLine>
      )}
      {notice && (
        <div
          role="status"
          className="flex items-center justify-between gap-3 rounded-xl bg-card px-4 py-2.5 text-body-sm text-success shadow-card"
        >
          <div className="flex min-w-0 items-center gap-2.5">
            <Check className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="min-w-0 break-words">{notice}</span>
          </div>
          <button
            type="button"
            aria-label="Dispensar aviso"
            onClick={() => setNotice('')}
            className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-muted transition-colors hover:bg-hover hover:text-text"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Duas pistas limpas lado a lado: Esquerda = RunPod LTX-2.3 | Direita = Atlas Flow Vídeo (Veo 3) */}
      <div className="grid min-w-0 gap-5 xl:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
        {/* Pista 1: RunPod / ComfyUI LTX-2.3 (Áudio 1 + Áudio 2) */}
        <section className="min-w-0 rounded-2xl bg-card p-5 shadow-card space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border-soft pb-4">
            <div className="min-w-0 flex-1 basis-56">
              <h2 className="text-body-lg font-semibold text-text">RunPod / ComfyUI · LTX-2.3</h2>
              <p className="mt-0.5 text-xs text-muted">
                Gera os vídeos sincronizados ao áudio usando os prompts em 2 partes e os frames aprovados na Etapa 4.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {projectBatch && (
                <button
                  type="button"
                  className={btnSecondary}
                  onClick={() => comfyQueue.expand(projectBatch.batch.id)}
                >
                  <Film className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Fila ({projectBatch.batch.status})</span>
                </button>
              )}
              <button
                type="button"
                className={btnSecondary}
                disabled={Boolean(busy) || !plan.direction || !trackId}
                title="Exporta os recortes WAV das 2 camadas para a pasta do show"
                onClick={() => void exportDualAudios()}
              >
                {busy === 'export_wav' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Music className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>WAVs</span>
              </button>
              <button
                type="button"
                className={btnSecondary}
                disabled={loadingRefs}
                aria-label="Atualizar fila RunPod"
                onClick={() => void refreshRefs()}
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loadingRefs ? 'animate-spin' : ''}`} aria-hidden="true" />
              </button>
            </div>
          </div>

          {/* Linhas de preparo limpas (sem caixas aninhadas) */}
          <div className="divide-y divide-border-soft">
            {layerBBeatTotalCount > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-3 pb-4">
                <div className="min-w-0 flex-1 basis-52">
                  <p className="inline-flex items-center gap-1.5 text-body-sm font-semibold text-text">
                    <Layers className="h-4 w-4 text-accent" aria-hidden="true" />
                    <span>Camada A + Camada B juntas · 1 lote único</span>
                  </p>
                  <p className="mt-0.5 text-xs text-muted tabular-nums">
                    <strong className="text-text">{combinedReadyCount}</strong> cenas no mesmo lote (
                    {layerAReadyCount} Áudio 1 LipSync + {layerBBeatReadyCount} Áudio 2 No Beat)
                    {plan.instrumentalAudio.status !== 'ready'
                      ? ' · Remova o vocal na Etapa 1 para liberar'
                      : ' · Ideal com Desligar Pod ao terminar'}
                  </p>
                </div>
                <button
                  type="button"
                  className={btnPrimary}
                  disabled={Boolean(busy) || projectLocked || !canPrepareCombined}
                  onClick={() => void prepareLayer('AB')}
                >
                  {busy === 'prep_AB' ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <Layers className="h-4 w-4" aria-hidden="true" />
                  )}
                  <span>Preparar A + B juntas ({combinedReadyCount})</span>
                </button>
              </div>
            )}

            <div className={`flex flex-wrap items-center justify-between gap-3 ${layerBBeatTotalCount > 0 ? 'py-4' : 'pb-4'}`}>
              <div className="min-w-0 flex-1 basis-52">
                <p className="inline-flex items-center gap-1.5 text-body-sm font-semibold text-text">
                  <Volume2 className="h-4 w-4 text-track-video" aria-hidden="true" />
                  <span>Camada A · 100% LipSync (Áudio 1 Original)</span>
                </p>
                <p className="mt-0.5 text-xs text-muted tabular-nums">
                  <strong className="text-track-video">{layerAReadyCount}</strong> de {layerATotalCount} frames aprovados prontos
                </p>
              </div>
              <button
                type="button"
                className={canPrepareCombined ? btnSecondary : btnPrimary}
                disabled={Boolean(busy) || projectLocked || !plan.direction || !trackId}
                onClick={() => void prepareLayer('A')}
              >
                {busy === 'prep_A' ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Layers className="h-4 w-4" aria-hidden="true" />
                )}
                <span>{canPrepareCombined ? 'Só Camada A' : 'Preparar Camada A'}</span>
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-4">
              <div className="min-w-0 flex-1 basis-52">
                <p className="inline-flex items-center gap-1.5 text-body-sm font-semibold text-text">
                  <VolumeX className="h-4 w-4 text-track-audio" aria-hidden="true" />
                  <span>Camada B · No Beat (Áudio 2 Sem Vocal)</span>
                </p>
                <p className="mt-0.5 text-xs text-muted tabular-nums">
                  <strong className="text-track-audio">{layerBBeatReadyCount}</strong> de {layerBBeatTotalCount} frames aprovados prontos
                  {plan.instrumentalAudio.status !== 'ready' ? ' · Prepare o Áudio 2 na Etapa 1' : ''}
                </p>
              </div>
              <button
                type="button"
                className={btnSecondary}
                disabled={
                  Boolean(busy) ||
                  projectLocked ||
                  !plan.direction ||
                  !trackId ||
                  plan.instrumentalAudio.status !== 'ready' ||
                  layerBBeatTotalCount === 0
                }
                onClick={() => void prepareLayer('B')}
              >
                {busy === 'prep_B' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <VolumeX className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>{canPrepareCombined ? 'Só Camada B' : 'Preparar Camada B'}</span>
              </button>
            </div>
          </div>

          {/* Fila carregada para RunPod */}
          <div className="border-t border-border-soft pt-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-body-sm font-semibold text-text">
                Fila carregada no RunPod ({refs.length}
                {detectedQueueMode === 'AB'
                  ? ' · A + B juntas'
                  : detectedQueueMode
                    ? ` · Camada ${detectedQueueMode}`
                    : ''})
              </h3>
              {outputDir && (
                <span className="min-w-0 max-w-full truncate text-xs text-muted-2 sm:max-w-64" title={outputDir}>
                  Saída: {outputDir}
                </span>
              )}
            </div>

            {queueMismatchHint && (
              <AttentionLine
                tone="caution"
                action={
                  !busy && !projectLocked && plan.direction && trackId
                    ? detectedQueueMode === 'AB' && canPrepareCombined
                      ? 'Recarregar A + B'
                      : detectedQueueMode === 'B'
                        ? 'Recarregar Camada B'
                        : canPrepareCombined
                          ? 'Carregar A + B juntas'
                          : 'Recarregar Camada A'
                    : undefined
                }
                onAction={
                  !busy && !projectLocked && plan.direction && trackId
                    ? () =>
                        void prepareLayer(
                          detectedQueueMode === 'AB' && canPrepareCombined
                            ? 'AB'
                            : detectedQueueMode === 'B'
                              ? 'B'
                              : canPrepareCombined
                                ? 'AB'
                                : 'A',
                        )
                    : undefined
                }
              >
                {queueMismatchHint}
              </AttentionLine>
            )}

            {refs.length === 0 ? (
              <p className="rounded-xl bg-bg px-4 py-6 text-center text-xs text-muted">
                Aprove os frames na <strong>Etapa 4 (Imagens)</strong> e clique em <strong>Preparar Camada A</strong> ou <strong>Preparar Camada B</strong> acima.
              </p>
            ) : (
              <div className="grid max-h-[460px] min-w-0 grid-cols-[repeat(auto-fill,minmax(min(240px,100%),1fr))] gap-3 overflow-y-auto pr-1">
                {refs.map((item, idx) => (
                  <article key={item.id} className="min-w-0 overflow-hidden rounded-xl bg-bg p-3 space-y-2">
                    <div className="flex min-w-0 items-center justify-between gap-2">
                      <span className="min-w-0 flex-1 truncate text-xs font-semibold text-text" title={item.label}>
                        #{String(idx + 1).padStart(2, '0')} · {item.label}
                      </span>
                      <div className="flex shrink-0 items-center gap-1.5">
                        {typeof item.audioDuration === 'number' && item.audioDuration > 0 && (
                          <span className="font-mono text-2xs tabular-nums text-muted">
                            {item.audioDuration.toFixed(1)}s
                          </span>
                        )}
                        <span
                          className={`shrink-0 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${
                            !item.audioPath?.trim()
                              ? 'bg-danger/15 text-danger'
                              : item.subject === 'singer'
                                ? 'bg-track-video-surface text-track-video'
                                : 'bg-track-audio-surface text-track-audio'
                          }`}
                        >
                          {!item.audioPath?.trim()
                            ? 'Sem áudio'
                            : /^B\d{2}\s*·/.test(item.label)
                              ? 'Beat · B'
                              : item.subject === 'singer'
                                ? 'LipSync'
                                : 'Beat · A'}
                        </span>
                      </div>
                    </div>
                    {(item.imageThumbUrl || item.imageDataUrl) && (
                      <img
                        src={item.imageThumbUrl || item.imageDataUrl || undefined}
                        alt={item.label}
                        className="aspect-video w-full rounded-lg object-cover"
                      />
                    )}
                    {item.audioUrl && (
                      <audio controls preload="metadata" src={item.audioUrl} className="h-8 w-full min-w-0 max-w-full" />
                    )}
                    <p className="line-clamp-2 break-words text-xs text-muted">
                      {stripPromptBoilerplate(item.prompt || '') || 'Sem prompt de movimento.'}
                    </p>
                  </article>
                ))}
              </div>
            )}
          </div>
        </section>

        {/* Pista 2: Atlas Flow Vídeo / Veo 3 (B-Rolls Cinemáticos) */}
        <section className="flex min-w-0 flex-col rounded-2xl bg-card p-5 shadow-card space-y-4">
          <div className="space-y-1 border-b border-border-soft pb-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-body-lg font-semibold text-text">Atlas Flow Vídeo · Veo 3</h2>
              <span className="shrink-0 whitespace-nowrap text-xs font-semibold tabular-nums text-accent">
                {layerBFlowReadyCount}/{layerBFlowTotalCount} frames
                {layerBFlowVideosDone > 0 ? ` · ${layerBFlowVideosDone} vídeo(s)` : ''}
              </span>
            </div>
            <p className="text-xs text-muted">
              B-rolls cinematográficos da Camada B animados direto na aba <strong>Vídeos</strong> do Estúdio Flow (sem áudio).
            </p>
            <div className="flex flex-wrap gap-2 pt-2">
              <button
                type="button"
                className={btnPrimary}
                disabled={Boolean(busy) || !plan.direction || layerBFlowReadyCount === 0}
                onClick={() => void sendLayerBVideosToFlow()}
              >
                {busy === 'flow_b_videos' ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Send className="h-4 w-4" aria-hidden="true" />
                )}
                <span>Animar B-Rolls ({layerBFlowReadyCount})</span>
              </button>
              <button
                type="button"
                className={btnSecondary}
                disabled={Boolean(busy)}
                onClick={() => onOpenFlowVideos(plan.flowLinks.videosBatchId ?? null)}
              >
                <Film className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
                <span>Abrir aba Vídeos</span>
              </button>
            </div>
          </div>

          {layerBFlowScenes.length === 0 ? (
            <p className="rounded-xl bg-bg px-4 py-6 text-center text-xs text-muted">
              Nenhuma cena da Camada B está marcada para Flow Vídeo. Você pode alternar o motor na <strong>Etapa 3</strong> ou clicar em <strong>Abrir aba Vídeos</strong> para criar B-rolls livres.
            </p>
          ) : (
            <ul className="max-h-[460px] flex-1 divide-y divide-border-soft overflow-y-auto pr-1">
              {layerBFlowScenes.map((scene) => {
                const hasVideo = Boolean(scene.videoPath)
                const hasFrame = Boolean(scene.frameImagePath)
                const previewText = stripPromptBoilerplate(scene.videoPrompt || scene.imagePrompt)
                return (
                  <li key={scene.id} className="py-3 first:pt-0">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold tabular-nums text-text">
                        B#{String(scene.index).padStart(2, '0')} · {fmtSec(scene.startSec)}–{fmtSec(scene.endSec)}
                      </span>
                      <span
                        className={`shrink-0 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${
                          hasVideo
                            ? 'bg-success/15 text-success'
                            : hasFrame
                              ? 'bg-accent-subtle text-accent'
                              : 'bg-elevated text-muted'
                        }`}
                      >
                        {hasVideo ? 'Vídeo pronto' : hasFrame ? 'Frame pronto' : 'Aguardando frame'}
                      </span>
                    </div>
                    <p className="mt-1 line-clamp-2 break-words text-xs text-muted">{previewText}</p>
                  </li>
                )
              })}
            </ul>
          )}
        </section>
      </div>

      <LiveDirectorTakesPanel
        projectId={projectId}
        generating={projectLocked}
        refreshKey={`${projectBatch?.batch.id ?? ''}:${projectBatch?.counts.done ?? 0}`}
      />

      {/* Montagem automática em 4 faixas dedicadas no Editor (B-Roll > Plateia > Banda > LipSync Cantor + Música Master) */}
      <section className="min-w-0 rounded-2xl bg-card p-5 shadow-card space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 flex-1 basis-64 space-y-1">
            <div className="flex items-center gap-2">
              <Clapperboard className="h-4 w-4 text-accent" aria-hidden="true" />
              <h2 className="text-body-lg font-semibold text-text">Montagem automática no Editor · 4 Faixas</h2>
            </div>
            <p className="text-xs text-muted">
              Organiza automaticamente os vídeos do RunPod (Camada A + Camada B) e do Atlas Flow (Veo 3) no segundo exato da música, cada tipo em sua própria faixa mutada sobre a trilha master.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              className={btnPrimary}
              disabled={Boolean(busy) || !plan.direction}
              onClick={() => void assembleInEditor()}
            >
              {busy === 'assemble_editor' ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Layers className="h-4 w-4" aria-hidden="true" />
              )}
              <span>Montar no Editor (4 faixas)</span>
            </button>
            {assembledEditor && onOpenEditor && (
              <button
                type="button"
                className={btnSecondary}
                onClick={() => onOpenEditor(assembledEditor.editorProjectId)}
              >
                <span>Abrir no Editor</span>
                <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>

        <div className="grid min-w-0 gap-2 sm:grid-cols-2 xl:grid-cols-4">
          {[
            {
              label: 'LipSync · Cantor',
              hint: 'Base · vocais Camada A',
              dot: 'bg-sky-400',
              count: assembledEditor?.placedCounts.singer,
            },
            {
              label: 'Banda · Instrumentos',
              hint: 'Instrumentais A + solos/banda B',
              dot: 'bg-emerald-400',
              count: assembledEditor?.placedCounts.band,
            },
            {
              label: 'Plateia · Fãs',
              hint: 'Reações e público cantando',
              dot: 'bg-rose-400',
              count: assembledEditor?.placedCounts.audience,
            },
            {
              label: 'B-Roll · Palco e Luzes',
              hint: 'Topo · planos abertos e atmosfera',
              dot: 'bg-amber-400',
              count: assembledEditor?.placedCounts.broll,
            },
          ].map((trackItem) => (
            <div
              key={trackItem.label}
              className="flex min-w-0 items-center justify-between gap-2 rounded-xl border border-border-soft bg-bg px-3 py-2.5"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-text">
                  <span className={`h-2 w-2 shrink-0 rounded-full ${trackItem.dot}`} aria-hidden="true" />
                  <span className="truncate">{trackItem.label}</span>
                </div>
                <p className="mt-0.5 truncate text-2xs text-muted-2">{trackItem.hint}</p>
              </div>
              {typeof trackItem.count === 'number' && (
                <span className="shrink-0 rounded-full bg-elevated px-2 py-0.5 font-mono text-xs font-semibold tabular-nums text-text">
                  {trackItem.count}
                </span>
              )}
            </div>
          ))}
        </div>
      </section>
    </div>
  )
}
