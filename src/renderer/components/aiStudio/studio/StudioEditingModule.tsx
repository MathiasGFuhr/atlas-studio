import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  Film,
  History,
  Layers,
  Music2,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Scissors,
  Sparkles,
  Upload,
  Wrench,
} from 'lucide-react'
import type { AiStudioIpcWorkspaceSnapshot } from '@shared/aiStudio/ipcTypes'
import type { AiStudioSceneAssetRecord } from '@shared/aiStudio/types'
import { getAtlasApi } from '../../../lib/api'
import { LocalImageThumb, toLocalAtlasMediaUrl } from '../AiStudioMediaPreview'
import {
  StudioButton,
  StudioCollapsible,
  StudioEmptyState,
  StudioMetricTile,
  StudioPanel,
  StudioStatusBadge,
} from './studioDesign'
import {
  buildSceneViewModels,
  findActiveOperation,
  formatTimecode,
  type StudioSceneViewModel,
} from './studioDomain'

export function StudioEditingModule({
  snapshot,
  onSnapshotChange,
  onNotify,
  onOpenExport,
}: {
  snapshot: AiStudioIpcWorkspaceSnapshot
  onSnapshotChange: (next: AiStudioIpcWorkspaceSnapshot) => void
  onNotify: (msg: string, tone?: 'ok' | 'error') => void
  onOpenExport: () => void
}) {
  const api = getAtlasApi()
  const navigate = useNavigate()

  const sceneVms = useMemo(() => buildSceneViewModels(snapshot), [snapshot])
  const [selectedSceneNum, setSelectedSceneNum] = useState<number | null>(
    () => sceneVms[0]?.sceneNumber ?? null,
  )
  const [assembling, setAssembling] = useState(false)
  const [restoringAiOriginal, setRestoringAiOriginal] = useState(false)
  const [confirmRestoreAi, setConfirmRestoreAi] = useState(false)
  const [sceneVideoVersions, setSceneVideoVersions] = useState<AiStudioSceneAssetRecord[]>([])
  const [activeVideoVersionId, setActiveVideoVersionId] = useState<string | null>(null)
  const [sceneFrameVersions, setSceneFrameVersions] = useState<AiStudioSceneAssetRecord[]>([])
  const [activeFrameVersionId, setActiveFrameVersionId] = useState<string | null>(null)
  const [sceneActionBusy, setSceneActionBusy] = useState(false)
  const activeEditOp = useMemo(() => findActiveOperation(snapshot, 'editing'), [snapshot])
  const isAssembling = assembling || Boolean(activeEditOp)
  const [revisionStart, setRevisionStart] = useState('0')
  const [revisionEnd, setRevisionEnd] = useState('30')
  const [revisionName, setRevisionName] = useState('')
  const [playingMaster, setPlayingMaster] = useState(false)
  const masterAudioRef = useRef<HTMLAudioElement | null>(null)

  const selectedVm: StudioSceneViewModel | null = useMemo(
    () => sceneVms.find((s) => s.sceneNumber === selectedSceneNum) ?? sceneVms[0] ?? null,
    [sceneVms, selectedSceneNum],
  )

  useEffect(() => {
    if (!selectedVm || typeof api.aiStudio?.listSceneAssetVersions !== 'function') {
      setSceneVideoVersions([])
      setSceneFrameVersions([])
      return
    }
    let cancelled = false
    const videoRole = selectedVm.scene.sceneKind === 'broll' ? 'broll_video' : 'lipsync_video'
    void Promise.all([
      api.aiStudio
        .listSceneAssetVersions({
          runId: snapshot.run.id,
          sceneNumber: selectedVm.sceneNumber,
          assetRole: videoRole,
        })
        .catch(() => null),
      api.aiStudio
        .listSceneAssetVersions({
          runId: snapshot.run.id,
          sceneNumber: selectedVm.sceneNumber,
          assetRole: 'frame_image',
        })
        .catch(() => null),
    ]).then(([vidRes, frameRes]) => {
      if (cancelled) return
      const vr = vidRes as { activeAssetId?: string | null; versions?: AiStudioSceneAssetRecord[] } | null
      const fr = frameRes as { activeAssetId?: string | null; versions?: AiStudioSceneAssetRecord[] } | null
      setSceneVideoVersions(vr?.versions ?? [])
      setActiveVideoVersionId(vr?.activeAssetId ?? null)
      setSceneFrameVersions(fr?.versions ?? [])
      setActiveFrameVersionId(fr?.activeAssetId ?? null)
    })
    return () => {
      cancelled = true
    }
  }, [api, snapshot.run.id, snapshot.sceneAssets.length, selectedVm?.sceneNumber, selectedVm?.scene.sceneKind])

  const masterDurationSec = useMemo(() => {
    if (snapshot.track?.duration && snapshot.track.duration > 0) return snapshot.track.duration
    return sceneVms.reduce((max, s) => Math.max(max, s.scene.editEndSec), 0)
  }, [snapshot.track?.duration, sceneVms])

  const realVideoCount = useMemo(
    () => sceneVms.filter((s) => Boolean(s.latestVideo)).length,
    [sceneVms],
  )
  const frameOnlyCount = useMemo(
    () => sceneVms.filter((s) => !s.latestVideo && Boolean(s.latestFrame)).length,
    [sceneVms],
  )
  const placeholderCount = Math.max(0, sceneVms.length - realVideoCount - frameOnlyCount)

  const latestPreviewExport = useMemo(
    () =>
      snapshot.sceneAssets
        .filter((a) => a.assetRole === 'preview_export')
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0] ?? null,
    [snapshot.sceneAssets],
  )

  const audioSrc = useMemo(() => {
    const p = snapshot.track?.previewPath || snapshot.track?.originalPath
    return p ? toLocalAtlasMediaUrl(p) : null
  }, [snapshot.track])

  async function handleAssembleTimeline(isolated = false) {
    if (isAssembling) return
    setAssembling(true)
    try {
      const res = await api.aiStudio.assembleNativeTimeline({
        runId: snapshot.run.id,
        ...(isolated
          ? {
              isolatedRevision: true,
              revisionName: revisionName.trim() || undefined,
              windowStartSec: Number(revisionStart) || 0,
              windowEndSec: Number(revisionEnd) || 30,
            }
          : {}),
      })
      onSnapshotChange(res.snapshot)
      onNotify(
        res.preservedManualEdits
          ? `Suas alterações manuais no Editor foram preservadas (timeline v${res.timelineVersion}). Use "Restaurar montagem da IA" caso queira voltar à montagem original.`
          : `Timeline v${res.timelineVersion} montada com ${res.realClipsCount} clipe(s) real(is) e ${res.placeholderClipsCount} marcador(es).`,
      )
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setAssembling(false)
    }
  }

  async function handleRestoreAiOriginal() {
    if (restoringAiOriginal) return
    setRestoringAiOriginal(true)
    try {
      const res = await api.aiStudio.restoreAiOriginalTimeline(snapshot.run.id)
      onSnapshotChange(res.snapshot)
      setConfirmRestoreAi(false)
      onNotify('Montagem original realizada pela IA restaurada no Editor (nenhuma mídia foi regenerada).')
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setRestoringAiOriginal(false)
    }
  }

  async function handleSelectSceneVersion(assetId: string) {
    if (sceneActionBusy) return
    setSceneActionBusy(true)
    try {
      const res = (await api.aiStudio.selectSceneAssetVersion({
        runId: snapshot.run.id,
        assetId,
        syncTimeline: true,
      })) as { selectedVersion?: number; snapshot?: AiStudioIpcWorkspaceSnapshot }
      if (res?.snapshot) onSnapshotChange(res.snapshot)
      onNotify(`Versão v${res?.selectedVersion ?? '?'} aplicada à cena e sincronizada na timeline.`)
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setSceneActionBusy(false)
    }
  }

  async function handleReplaceSceneMedia(role: 'frame_image' | 'lipsync_video' | 'broll_video') {
    if (!selectedVm || sceneActionBusy) return
    const picked =
      role === 'frame_image'
        ? await api.dialog.selectImage()
        : (await api.dialog.selectFiles())[0] ?? null
    if (!picked) return
    setSceneActionBusy(true)
    try {
      const next = await api.aiStudio.importManualSceneAsset({
        runId: snapshot.run.id,
        sceneNumber: selectedVm.sceneNumber,
        assetRole: role,
        sourceFilePath: picked,
      })
      onSnapshotChange(next)
      onNotify(`Mídia substituída na cena ${selectedVm.sceneId} (versão preservada no histórico).`)
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setSceneActionBusy(false)
    }
  }

  async function handleRegenerateSelectedScene(kind: 'scene_frame' | 'broll_video') {
    if (!selectedVm || sceneActionBusy) return
    setSceneActionBusy(true)
    try {
      const res = await api.aiStudio.enqueueGeneration({
        runId: snapshot.run.id,
        kind,
        sceneNumber: selectedVm.sceneNumber,
        sceneId: selectedVm.sceneId,
        priority: 'manual',
        requestNewVersion: true,
      })
      onNotify(
        res.message ||
          `Nova versão solicitada para a cena ${selectedVm.sceneId} (as versões anteriores permanecem preservadas).`,
      )
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setSceneActionBusy(false)
    }
  }

  function handlePlaySceneAudio(vm: StudioSceneViewModel) {
    const audio = masterAudioRef.current
    if (!audio) return
    if (playingMaster) {
      audio.pause()
      setPlayingMaster(false)
      return
    }
    audio.currentTime = Math.max(0, vm.scene.editStartSec)
    void audio.play().catch(() => {})
    setPlayingMaster(true)
  }

  if (sceneVms.length === 0) {
    return (
      <StudioEmptyState
        icon={<Film className="h-5 w-5 text-accent" />}
        title="Nenhuma cena disponível para edição"
        description="Planeje o storyboard e produza os frames/vídeos antes de montar a timeline audiovisual no editor nativo."
      />
    )
  }

  const editorProject = snapshot.editorProject

  return (
    <div className="flex flex-col gap-5">
      {/* Resumo e ações principais da Edição */}
      <section className="rounded-xl border border-border-soft bg-card p-4 shadow-card">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-semibold text-text">Montagem e Edição Nativa</h2>
              <StudioStatusBadge
                compact
                label={editorProject ? `Timeline v${editorProject.version}` : 'Não montada'}
                tone={editorProject ? 'success' : 'neutral'}
              />
              {editorProject?.hasManualEdits ? (
                <StudioStatusBadge
                  compact
                  label="Edições manuais protegidas"
                  tone="info"
                />
              ) : null}
              {editorProject?.hasAiOriginalSnapshot ? (
                <StudioStatusBadge
                  compact
                  label="Montagem original da IA preservada"
                  tone="neutral"
                />
              ) : null}
            </div>
            <p className="mt-1 text-xs text-muted">
              O Atlas monta automaticamente um projeto de edição completo, persistente e editável. Suas alterações manuais nunca são sobrescritas automaticamente pela IA.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {editorProject?.hasAiOriginalSnapshot ? (
              confirmRestoreAi ? (
                <div className="flex items-center gap-1.5 rounded-lg border border-warning/40 bg-warning-subtle/50 px-2.5 py-1 text-[11px]">
                  <span className="text-warning">Restaurar montagem da IA?</span>
                  <StudioButton
                    variant="primary"
                    size="xs"
                    loading={restoringAiOriginal}
                    testId="btn-confirm-restore-ai-timeline"
                    onClick={() => void handleRestoreAiOriginal()}
                  >
                    Confirmar
                  </StudioButton>
                  <StudioButton
                    variant="ghost"
                    size="xs"
                    disabled={restoringAiOriginal}
                    onClick={() => setConfirmRestoreAi(false)}
                  >
                    Cancelar
                  </StudioButton>
                </div>
              ) : (
                <StudioButton
                  variant="subtle"
                  size="sm"
                  testId="btn-restore-ai-timeline"
                  onClick={() => {
                    if (editorProject.hasManualEdits) {
                      setConfirmRestoreAi(true)
                    } else {
                      void handleRestoreAiOriginal()
                    }
                  }}
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Restaurar montagem da IA
                </StudioButton>
              )
            ) : null}
            <StudioButton
              variant="secondary"
              size="sm"
              loading={isAssembling}
              disabled={isAssembling}
              onClick={() => void handleAssembleTimeline(false)}
            >
              <Sparkles className="h-3.5 w-3.5" />
              {editorProject ? 'Atualizar timeline automática' : 'Montar timeline automática'}
            </StudioButton>
            {editorProject ? (
              <StudioButton
                variant="primary"
                size="sm"
                onClick={() => navigate(`/editor/${editorProject.id}`)}
              >
                Abrir no Editor nativo
                <ArrowUpRight className="h-3.5 w-3.5" />
              </StudioButton>
            ) : null}
          </div>
        </div>

        <div className="mt-3.5 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          <StudioMetricTile
            label="Vídeos sincronizados"
            value={`${realVideoCount} / ${sceneVms.length}`}
            tone={realVideoCount === sceneVms.length ? 'success' : 'active'}
          />
          <StudioMetricTile
            label="Apenas frame inicial"
            value={frameOnlyCount}
            hint="Aguardando animação"
          />
          <StudioMetricTile
            label="Marcadores pendentes"
            value={placeholderCount}
            hint="Sem mídia gerada"
          />
          <StudioMetricTile
            label="Projeto no Editor"
            value={editorProject ? `${editorProject.clipCount} clipes` : 'Pendente'}
            hint={editorProject ? `${editorProject.trackCount} trilhas` : 'Clique em Montar timeline'}
          />
        </div>
      </section>

      {/* Monitor de Preview + Detalhe do Clipe Selecionado */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="lg:col-span-7">
          <StudioPanel
            title={
              selectedVm
                ? `Monitor — Cena ${selectedVm.sceneId} (${formatTimecode(selectedVm.scene.editStartSec, true)} → ${formatTimecode(selectedVm.scene.editEndSec, true)})`
                : 'Monitor de preview'
            }
            actions={
              selectedVm && audioSrc ? (
                <StudioButton
                  variant="subtle"
                  size="xs"
                  onClick={() => handlePlaySceneAudio(selectedVm)}
                >
                  {playingMaster ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
                  {playingMaster ? 'Pausar áudio' : 'Ouvir trecho na timeline'}
                </StudioButton>
              ) : undefined
            }
          >
            {audioSrc ? (
              <audio
                ref={masterAudioRef}
                src={audioSrc}
                preload="metadata"
                onEnded={() => setPlayingMaster(false)}
                onTimeUpdate={(e) => {
                  if (selectedVm && e.currentTarget.currentTime >= selectedVm.scene.editEndSec) {
                    e.currentTarget.pause()
                    setPlayingMaster(false)
                  }
                }}
              />
            ) : null}

            <div className="overflow-hidden rounded-lg border border-border-soft bg-black">
              {selectedVm?.latestVideo?.localPath ? (
                <video
                  key={selectedVm.latestVideo.localPath}
                  src={toLocalAtlasMediaUrl(selectedVm.latestVideo.localPath)}
                  controls
                  className="aspect-[16/9] w-full object-contain"
                />
              ) : selectedVm?.latestFrame?.localPath ? (
                <LocalImageThumb
                  filePath={selectedVm.latestFrame.localPath}
                  alt={`Preview ${selectedVm.sceneId}`}
                  className="aspect-[16/9] w-full object-contain"
                />
              ) : latestPreviewExport?.localPath ? (
                <video
                  src={toLocalAtlasMediaUrl(latestPreviewExport.localPath)}
                  controls
                  className="aspect-[16/9] w-full object-contain"
                />
              ) : (
                <div className="flex aspect-[16/9] flex-col items-center justify-center gap-2 text-xs text-muted-2">
                  <Film className="h-7 w-7 opacity-40" />
                  <span>Cena {selectedVm?.sceneId} ainda sem frame ou vídeo gerado.</span>
                </div>
              )}
            </div>
          </StudioPanel>
        </div>

        <div className="lg:col-span-5">
          <StudioPanel
            title="Detalhes do corte selecionado"
            subtitle={selectedVm?.musicalSection}
            actions={
              editorProject ? (
                <StudioButton variant="ghost" size="xs" onClick={onOpenExport}>
                  Ir para Exportação
                </StudioButton>
              ) : undefined
            }
          >
            {selectedVm ? (
              <div className="space-y-3 text-xs">
                <dl className="grid grid-cols-2 gap-3">
                  <div>
                    <dt className="text-[11px] text-muted">Entrada / Saída</dt>
                    <dd className="mt-0.5 font-medium tabular-nums text-text">
                      {formatTimecode(selectedVm.scene.editStartSec, true)} →{' '}
                      {formatTimecode(selectedVm.scene.editEndSec, true)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[11px] text-muted">Duração do corte</dt>
                    <dd className="mt-0.5 font-medium tabular-nums text-text">
                      {selectedVm.editDurationSec.toFixed(2)}s
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[11px] text-muted">Offset de sincronia</dt>
                    <dd className="mt-0.5 font-medium tabular-nums text-text">
                      {selectedVm.scene.syncOffsetSec >= 0 ? '+' : ''}
                      {selectedVm.scene.syncOffsetSec.toFixed(2)}s
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[11px] text-muted">Mídia na timeline</dt>
                    <dd className="mt-0.5 font-medium text-text">
                      {selectedVm.latestVideo
                        ? 'Vídeo renderizado'
                        : selectedVm.latestFrame
                          ? 'Frame estático (provisório)'
                          : 'Marcador de posição'}
                    </dd>
                  </div>
                </dl>

                {selectedVm.lyricExcerpt ? (
                  <div className="rounded-lg border border-border-soft bg-elevated/45 p-3">
                    <div className="text-[11px] text-muted">Trecho da letra</div>
                    <p className="mt-0.5 text-text">&ldquo;{selectedVm.lyricExcerpt}&rdquo;</p>
                  </div>
                ) : null}

                {selectedVm.editorialTransitionNote ? (
                  <div className="rounded-lg border border-border-soft bg-elevated/45 p-3">
                    <div className="text-[11px] text-muted">Transição sugerida</div>
                    <p className="mt-0.5 text-text">{selectedVm.editorialTransitionNote}</p>
                  </div>
                ) : null}

                {/* Controle criativo da cena selecionada: versões, substituição e regeneração individual */}
                <div className="space-y-2.5 rounded-lg border border-border-soft bg-elevated/45 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-text">
                      <History className="h-3.5 w-3.5 text-accent" />
                      Versões e substituição desta cena
                    </span>
                    <span className="text-[10px] text-muted-2">
                      Preserva edições manuais da timeline
                    </span>
                  </div>

                  {sceneVideoVersions.length > 0 ? (
                    <div className="space-y-1">
                      <div className="text-[10px] text-muted">Versões de vídeo ({sceneVideoVersions.length}):</div>
                      <div className="flex flex-wrap gap-1.5">
                        {sceneVideoVersions.map((ver) => {
                          const active = ver.id === activeVideoVersionId
                          return (
                            <button
                              key={ver.id}
                              type="button"
                              disabled={sceneActionBusy || active}
                              onClick={() => void handleSelectSceneVersion(ver.id)}
                              className={`rounded-md border px-2 py-1 text-[10px] font-medium transition-colors ${
                                active
                                  ? 'border-accent bg-accent-subtle/60 text-accent'
                                  : 'border-border-soft bg-input text-muted hover:border-border hover:text-text'
                              }`}
                            >
                              v{ver.version} {active ? '· ativa' : '· usar'}
                            </button>
                          )
                        })}
                      </div>
                    </div>
                  ) : null}

                  {sceneFrameVersions.length > 1 ? (
                    <div className="space-y-1">
                      <div className="text-[10px] text-muted">Versões de frame ({sceneFrameVersions.length}):</div>
                      <div className="flex flex-wrap gap-1.5">
                        {sceneFrameVersions.map((ver) => {
                          const active = ver.id === activeFrameVersionId
                          return (
                            <button
                              key={ver.id}
                              type="button"
                              disabled={sceneActionBusy || active}
                              onClick={() => void handleSelectSceneVersion(ver.id)}
                              className={`rounded-md border px-2 py-1 text-[10px] font-medium transition-colors ${
                                active
                                  ? 'border-accent bg-accent-subtle/60 text-accent'
                                  : 'border-border-soft bg-input text-muted hover:border-border hover:text-text'
                              }`}
                            >
                              Frame v{ver.version} {active ? '· ativo' : '· usar'}
                            </button>
                          )
                        })}
                      </div>
                    </div>
                  ) : null}

                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    <StudioButton
                      variant="subtle"
                      size="xs"
                      disabled={sceneActionBusy}
                      onClick={() =>
                        void handleReplaceSceneMedia(
                          selectedVm.scene.sceneKind === 'broll' ? 'broll_video' : 'lipsync_video',
                        )
                      }
                    >
                      <Upload className="h-3 w-3" />
                      Substituir vídeo
                    </StudioButton>
                    <StudioButton
                      variant="subtle"
                      size="xs"
                      disabled={sceneActionBusy}
                      onClick={() => void handleReplaceSceneMedia('frame_image')}
                    >
                      <Upload className="h-3 w-3" />
                      Substituir imagem
                    </StudioButton>
                    <StudioButton
                      variant="subtle"
                      size="xs"
                      disabled={sceneActionBusy}
                      onClick={() =>
                        void handleRegenerateSelectedScene(
                          selectedVm.scene.sceneKind === 'broll' ? 'broll_video' : 'scene_frame',
                        )
                      }
                    >
                      <RefreshCw className="h-3 w-3" />
                      {selectedVm.scene.sceneKind === 'broll'
                        ? 'Regenerar B-roll'
                        : 'Regenerar frame'}
                    </StudioButton>
                  </div>
                </div>

                {editorProject?.validation && !editorProject.validation.valid ? (
                  <div className="rounded-lg border border-warning/35 bg-warning-subtle/55 p-3 text-[11px] text-warning">
                    <div className="flex items-center gap-1.5 font-semibold">
                      <AlertTriangle className="h-3.5 w-3.5" />
                      Avisos da timeline ({editorProject.validation.issues.length})
                    </div>
                    <ul className="mt-1 space-y-1">
                      {editorProject.validation.issues.slice(0, 3).map((iss, idx) => (
                        <li key={idx}>• {iss.message}</li>
                      ))}
                    </ul>
                  </div>
                ) : editorProject ? (
                  <div className="flex items-center gap-2 rounded-lg border border-success/30 bg-accent-subtle/40 px-3 py-2 text-[11px] text-success">
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                    Timeline validada e pronta para refinamento ou exportação.
                  </div>
                ) : null}
              </div>
            ) : null}
          </StudioPanel>
        </div>
      </div>

      {/* Timeline Audiovisual Multitrilha (Visual) */}
      <StudioPanel
        title={
          <span className="inline-flex items-center gap-2">
            <Layers className="h-4 w-4 text-accent" />
            Timeline audiovisual ({formatTimecode(masterDurationSec)})
          </span>
        }
        subtitle="Clique em qualquer clipe para visualizar no monitor acima."
      >
        <div className="overflow-x-auto pb-1">
          <div className="min-w-[960px] space-y-2">
            {/* Régua de tempo */}
            <div className="flex justify-between px-1 text-[10px] tabular-nums text-muted-2">
              {[0, 0.2, 0.4, 0.6, 0.8, 1].map((p) => (
                <span key={p}>{formatTimecode(masterDurationSec * p)}</span>
              ))}
            </div>

            {/* Trilha V1 — Vídeo */}
            <div className="flex items-center gap-2">
              <span className="flex w-16 shrink-0 items-center gap-1 text-[10px] font-semibold text-muted">
                <Scissors className="h-3 w-3 text-accent" />
                Vídeo
              </span>
              <div className="flex h-12 flex-1 gap-0.5 rounded-lg border border-border-soft bg-topbar p-1">
                {sceneVms.map((vm) => {
                  const pct =
                    masterDurationSec > 0
                      ? Math.max(1.2, (vm.editDurationSec / masterDurationSec) * 100)
                      : 100 / Math.max(1, sceneVms.length)
                  const selected = selectedVm?.sceneNumber === vm.sceneNumber
                  const bg = vm.latestVideo
                    ? 'bg-accent/85 border-accent text-on-accent'
                    : vm.latestFrame
                      ? 'bg-info/45 border-info/70 text-text'
                      : 'bg-elevated border-border-soft text-muted'

                  return (
                    <button
                      key={vm.scene.id}
                      type="button"
                      onClick={() => setSelectedSceneNum(vm.sceneNumber)}
                      style={{ width: `${pct}%` }}
                      title={`${vm.sceneId} (${formatTimecode(vm.scene.editStartSec, true)} → ${formatTimecode(vm.scene.editEndSec, true)})`}
                      className={`flex h-full items-center justify-center overflow-hidden rounded border px-1 text-[10px] font-semibold tabular-nums transition-all ${bg} ${
                        selected ? 'ring-2 ring-text' : 'opacity-90 hover:opacity-100'
                      }`}
                    >
                      <span className="truncate">{vm.sceneId}</span>
                    </button>
                  )
                })}
              </div>
            </div>

            {/* Trilha A1 — Áudio Master */}
            <div className="flex items-center gap-2">
              <span className="flex w-16 shrink-0 items-center gap-1 text-[10px] font-semibold text-muted">
                <Music2 className="h-3 w-3 text-info" />
                Áudio
              </span>
              <div className="flex h-8 flex-1 items-center rounded-lg border border-border-soft bg-info-subtle/40 px-3 text-[11px] text-info">
                <span className="truncate font-medium">
                  {snapshot.track?.name || snapshot.project.name} — Master ({formatTimecode(masterDurationSec)})
                </span>
              </div>
            </div>
          </div>
        </div>
      </StudioPanel>

      {/* Opção avançada: montagem de janela isolada */}
      <StudioCollapsible
        title="Montagem isolada de trecho (revisão parcial)"
        subtitle="Monte apenas um intervalo específico da música no editor sem alterar o corte principal."
      >
        <div className="flex flex-wrap items-end gap-3 text-xs">
          <label className="block">
            <span className="mb-1 block text-[11px] text-muted">Nome da revisão</span>
            <input
              type="text"
              value={revisionName}
              onChange={(e) => setRevisionName(e.target.value)}
              placeholder="Ex.: Refrão 1"
              className="h-8 w-44 rounded-lg border border-border-soft bg-input px-2.5 text-xs text-text"
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-[11px] text-muted">Início (s)</span>
            <input
              type="number"
              min="0"
              value={revisionStart}
              onChange={(e) => setRevisionStart(e.target.value)}
              className="h-8 w-24 rounded-lg border border-border-soft bg-input px-2.5 text-xs tabular-nums text-text"
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-[11px] text-muted">Fim (s)</span>
            <input
              type="number"
              min="1"
              value={revisionEnd}
              onChange={(e) => setRevisionEnd(e.target.value)}
              className="h-8 w-24 rounded-lg border border-border-soft bg-input px-2.5 text-xs tabular-nums text-text"
            />
          </label>
          <StudioButton
            variant="secondary"
            size="sm"
            loading={assembling}
            onClick={() => void handleAssembleTimeline(true)}
          >
            <Wrench className="h-3.5 w-3.5" />
            Montar trecho isolado
          </StudioButton>
        </div>
      </StudioCollapsible>
    </div>
  )
}
