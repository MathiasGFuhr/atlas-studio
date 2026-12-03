import { useMemo, useState } from 'react'
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  ExternalLink,
  Film,
  FolderOpen,
  Loader2,
  Play,
  RotateCcw,
  ShieldCheck,
  Sparkles,
} from 'lucide-react'
import type { AiStudioIpcWorkspaceSnapshot } from '@shared/aiStudio/ipcTypes'
import type { AiStudioFinalizationMode } from '@shared/aiStudio/types'
import { getAtlasApi } from '../../../lib/api'
import { toLocalAtlasMediaUrl } from '../AiStudioMediaPreview'
import {
  StudioButton,
  StudioPanel,
  StudioProgressBar,
  StudioStatusBadge,
} from './studioDesign'
import {
  buildSceneViewModels,
  fileBasename,
  findActiveOperation,
  formatTimecode,
} from './studioDomain'

function sanitizeExportBaseName(name: string): string {
  const clean = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
  return clean || 'clipe_atlas_studio'
}

export function StudioExportModule({
  snapshot,
  onNotify,
  onSync,
  onFinalizeProject,
  onReopenProject,
  finalizingProject = false,
}: {
  snapshot: AiStudioIpcWorkspaceSnapshot
  onNotify: (msg: string, tone?: 'ok' | 'error') => void
  onSync: () => void
  onFinalizeProject?: () => void
  onReopenProject?: () => void
  finalizingProject?: boolean
}) {
  const api = getAtlasApi()
  const isVertical = snapshot.run.aspectRatio === '9:16'

  const [fileName, setFileName] = useState(
    () => `${sanitizeExportBaseName(snapshot.project.name)}_final.mp4`,
  )
  const [resolutionPreset, setResolutionPreset] = useState<'1080p' | '720p'>('1080p')
  const [savingFinalization, setSavingFinalization] = useState(false)
  const [exportingKind, setExportingKind] = useState<'preview_experimental' | 'final_approved' | null>(
    null,
  )
  const currentFinalizationMode: AiStudioFinalizationMode =
    snapshot.finalizationMode ??
    snapshot.run.productionConfig?.finalizationMode ??
    (snapshot.run.autonomyLevel === 'autonomous_bounded' ? 'auto_export' : 'review_before_export')

  async function handleChangeFinalizationMode(nextMode: AiStudioFinalizationMode) {
    if (savingFinalization || nextMode === currentFinalizationMode) return
    setSavingFinalization(true)
    try {
      await api.aiStudio.updateRunSettings({
        runId: snapshot.run.id,
        finalizationMode: nextMode,
      })
      onNotify(
        nextMode === 'auto_export'
          ? 'Finalização atualizada para Exportação automática.'
          : 'Finalização atualizada para Revisar antes de exportar.',
      )
      onSync()
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setSavingFinalization(false)
    }
  }
  const activeExportOp = useMemo(() => findActiveOperation(snapshot, 'export'), [snapshot])
  const isExporting = exportingKind != null || Boolean(activeExportOp)
  const [lastExportResult, setLastExportResult] = useState<{
    exportKind: 'preview_experimental' | 'final_approved'
    outputPath: string
    relativePath: string
    fileSize: number
    previewTierLabel?: string
    previewDescription?: string
    staticFrameSubstitutedSceneIds?: string[]
    placeholderSceneIds?: string[]
    technicalPassed?: boolean
    artisticStatus?: string
    lipSyncNote?: string
    unassessedLimitations?: string[]
    reportRelativePath?: string
  } | null>(null)

  const sceneVms = useMemo(() => buildSceneViewModels(snapshot), [snapshot])
  const approvedVideos = useMemo(
    () => sceneVms.filter((s) => s.videoStatus === 'approved').length,
    [sceneVms],
  )
  const videosDone = approvedVideos

  const exportHistory = useMemo(
    () =>
      snapshot.sceneAssets
        .filter((a) => a.assetRole === 'preview_export')
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    [snapshot.sceneAssets],
  )

  const dimensions = useMemo(() => {
    if (resolutionPreset === '720p') {
      return isVertical ? { width: 720, height: 1280 } : { width: 1280, height: 720 }
    }
    return isVertical ? { width: 1080, height: 1920 } : { width: 1920, height: 1080 }
  }, [resolutionPreset, isVertical])

  const exportFolderPath = snapshot.run.workspaceFolderPath
    ? `${snapshot.run.workspaceFolderPath}\\09_Exportacao`
    : null

  const masterDurationSec = snapshot.track?.duration ?? 0
  const progressiveSummary = snapshot.editorProject?.progressiveSummary ?? null
  const readyForFinalExport =
    Boolean(snapshot.editorProject) &&
    sceneVms.length > 0 &&
    approvedVideos === sceneVms.length &&
    (progressiveSummary
      ? progressiveSummary.readyForFinalExport && (progressiveSummary.uncoveredGapCount ?? 0) === 0
      : true)

  async function handleExport(kind: 'preview_experimental' | 'final_approved') {
    if (isExporting) return
    setExportingKind(kind)
    try {
      const targetName =
        kind === 'preview_experimental' && fileName.endsWith('_final.mp4')
          ? fileName.replace(/_final\.mp4$/i, '_preview.mp4')
          : fileName
      const res = (await api.aiStudio.exportLocalPreview({
        runId: snapshot.run.id,
        exportKind: kind,
        outputFileName: targetName.trim() || undefined,
        width: dimensions.width,
        height: dimensions.height,
        useEditorTimeline: Boolean(snapshot.editorProject?.hasManualEdits),
      })) as {
        exportKind: 'preview_experimental' | 'final_approved'
        outputPath: string
        relativePath: string
        fileSize: number
        previewClassification?: {
          labelPt?: string
          descriptionPt?: string
          staticFrameSubstitutedSceneIds?: string[]
          placeholderSceneIds?: string[]
        }
        finalQcReport?: {
          technicalApproval?: { passed?: boolean }
          artisticApproval?: { status?: string }
          lipSyncEvaluation?: { note?: string }
          unassessedLimitations?: string[]
        }
        productionFinalReportRelativePath?: string
      }
      setLastExportResult({
        exportKind: res.exportKind,
        outputPath: res.outputPath,
        relativePath: res.relativePath,
        fileSize: res.fileSize,
        previewTierLabel: res.previewClassification?.labelPt,
        previewDescription: res.previewClassification?.descriptionPt,
        staticFrameSubstitutedSceneIds: res.previewClassification?.staticFrameSubstitutedSceneIds ?? [],
        placeholderSceneIds: res.previewClassification?.placeholderSceneIds ?? [],
        technicalPassed: res.finalQcReport?.technicalApproval?.passed,
        artisticStatus: res.finalQcReport?.artisticApproval?.status,
        lipSyncNote: res.finalQcReport?.lipSyncEvaluation?.note,
        unassessedLimitations: res.finalQcReport?.unassessedLimitations ?? [],
        reportRelativePath: res.productionFinalReportRelativePath,
      })
      onNotify(
        `Vídeo exportado (${res.previewClassification?.labelPt ?? res.exportKind}) em ${res.relativePath}.`,
      )
      onSync()
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setExportingKind(null)
    }
  }

  const activePreviewPath = lastExportResult?.outputPath ?? exportHistory[0]?.localPath ?? null

  return (
    <div className="flex flex-col gap-5">
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Configurações e ficha técnica da exportação */}
        <div className="lg:col-span-7">
          <StudioPanel
            title={
              <span className="inline-flex items-center gap-2">
                <Download className="h-4 w-4 text-accent" />
                Configurações de Exportação
              </span>
            }
            subtitle="Renderização local via FFmpeg nativo do Atlas Studio com áudio master sem recompressão desnecessária."
            actions={
              exportFolderPath ? (
                <StudioButton
                  variant="subtle"
                  size="xs"
                  onClick={() => void api.system.openPath(exportFolderPath)}
                >
                  <FolderOpen className="h-3.5 w-3.5" />
                  Abrir pasta 09_Exportacao
                </StudioButton>
              ) : undefined
            }
          >
            <div className="space-y-4 text-xs">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block font-medium text-text">Nome do arquivo</label>
                  <input
                    type="text"
                    value={fileName}
                    onChange={(e) => setFileName(e.target.value)}
                    className="h-9 w-full rounded-lg border border-border-soft bg-input px-3 text-xs text-text focus:border-accent"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block font-medium text-text">Resolução</label>
                  <select
                    value={resolutionPreset}
                    onChange={(e) => setResolutionPreset(e.target.value as '1080p' | '720p')}
                    className="h-9 w-full rounded-lg border border-border-soft bg-input px-3 text-xs text-text focus:border-accent"
                  >
                    <option value="1080p">
                      Full HD ({isVertical ? '1080×1920' : '1920×1080'}) — Recomendado
                    </option>
                    <option value="720p">
                      HD ({isVertical ? '720×1280' : '1280×720'}) — Prévia rápida
                    </option>
                  </select>
                </div>
              </div>

              {/* Ficha técnica */}
              <dl className="grid grid-cols-2 gap-3 rounded-xl border border-border-soft bg-elevated/40 p-3.5 sm:grid-cols-3">
                <div>
                  <dt className="text-[11px] text-muted">Proporção</dt>
                  <dd className="mt-0.5 font-semibold tabular-nums text-text">
                    {snapshot.run.aspectRatio}
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] text-muted">FPS</dt>
                  <dd className="mt-0.5 font-semibold tabular-nums text-text">30 fps</dd>
                </div>
                <div>
                  <dt className="text-[11px] text-muted">Codec</dt>
                  <dd className="mt-0.5 font-semibold text-text">H.264 (MP4) / AAC</dd>
                </div>
                <div>
                  <dt className="text-[11px] text-muted">Duração total</dt>
                  <dd className="mt-0.5 font-semibold tabular-nums text-text">
                    {formatTimecode(masterDurationSec)}
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] text-muted">Vídeos prontos</dt>
                  <dd className="mt-0.5 font-semibold tabular-nums text-text">
                    {videosDone} / {sceneVms.length} ({approvedVideos} aprovados)
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] text-muted">Pasta de destino</dt>
                  <dd className="mt-0.5 truncate font-medium text-text" title={exportFolderPath ?? ''}>
                    09_Exportacao
                  </dd>
                </div>
              </dl>

              {/* Preferência persistida de finalização */}
              <div className="rounded-xl border border-border-soft bg-elevated/40 p-3">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold text-text">
                    Como deseja finalizar seu videoclipe?
                  </span>
                  <span className="text-[10px] text-muted-2">Preferência salva nesta produção</span>
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <button
                    type="button"
                    disabled={savingFinalization}
                    onClick={() => void handleChangeFinalizationMode('auto_export')}
                    className={`rounded-lg border px-3 py-2 text-left text-[11px] transition-colors ${
                      currentFinalizationMode === 'auto_export'
                        ? 'border-accent bg-accent-subtle/45 text-text font-medium'
                        : 'border-border-soft bg-input/60 text-muted hover:text-text'
                    }`}
                  >
                    Exportação automática
                  </button>
                  <button
                    type="button"
                    disabled={savingFinalization}
                    onClick={() => void handleChangeFinalizationMode('review_before_export')}
                    className={`rounded-lg border px-3 py-2 text-left text-[11px] transition-colors ${
                      currentFinalizationMode === 'review_before_export'
                        ? 'border-accent bg-accent-subtle/45 text-text font-medium'
                        : 'border-border-soft bg-input/60 text-muted hover:text-text'
                    }`}
                  >
                    Revisar antes de exportar
                  </button>
                </div>
              </div>

              {snapshot.editorProject?.hasManualEdits ? (
                <div
                  data-testid="export-manual-edits-banner"
                  className="flex items-start gap-2 rounded-lg border border-accent/35 bg-accent-subtle/40 p-3 text-[11px] text-text"
                >
                  <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
                  <span>
                    <strong>Montagem editada no Editor ativa:</strong> a nova exportação utilizará diretamente suas alterações manuais da timeline (cortes, ordem, sincronia, transições, cores e legendas) sem regenerar nenhuma mídia existente.
                  </span>
                </div>
              ) : null}

              {!readyForFinalExport ? (
                <div className="flex items-start gap-2 rounded-lg border border-warning/35 bg-warning-subtle/55 p-3 text-[11px] text-warning">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>
                    A exportação final aprovada exige todas as cenas com vídeos finalizados e timeline montada. Enquanto houver cenas pendentes, você pode gerar uma <strong>prévia local</strong> para revisar ritmo e sincronia.
                  </span>
                </div>
              ) : (
                <div className="flex items-center gap-2 rounded-lg border border-success/30 bg-accent-subtle/40 p-3 text-[11px] text-success">
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  Todas as mídias e a timeline estão prontas para exportação final.
                </div>
              )}

              {lastExportResult?.previewTierLabel ? (
                <div className="space-y-1.5 rounded-xl border border-border-soft bg-elevated/50 p-3 text-[11px]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-text">
                      Classificação da prévia: {lastExportResult.previewTierLabel}
                    </span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {lastExportResult.technicalPassed !== undefined ? (
                        <StudioStatusBadge
                          label={lastExportResult.technicalPassed ? 'QC Técnico: Aprovado' : 'QC Técnico: Pendências'}
                          tone={lastExportResult.technicalPassed ? 'success' : 'warning'}
                        />
                      ) : null}
                      {lastExportResult.artisticStatus ? (
                        <StudioStatusBadge
                          label={`QC Artístico: ${lastExportResult.artisticStatus === 'approved' ? 'Aprovado' : 'Revisão humana'}`}
                          tone={lastExportResult.artisticStatus === 'approved' ? 'success' : 'neutral'}
                        />
                      ) : null}
                    </div>
                  </div>
                  {lastExportResult.previewDescription ? (
                    <p className="text-muted">{lastExportResult.previewDescription}</p>
                  ) : null}
                  {lastExportResult.lipSyncNote ? (
                    <p className="text-muted-2">LipSync: {lastExportResult.lipSyncNote}</p>
                  ) : null}
                  {lastExportResult.reportRelativePath ? (
                    <p className="text-muted-2">
                      Relatório final persistido: <code>{lastExportResult.reportRelativePath}</code>
                    </p>
                  ) : null}
                </div>
              ) : null}

              {isExporting ? (
                <div
                  data-testid="export-running-banner"
                  className="flex flex-col gap-2 rounded-xl border border-accent/35 bg-accent/8 p-3.5 text-xs"
                >
                  <div className="flex items-center gap-2 font-medium text-text">
                    <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-accent" />
                    <span>
                      {activeExportOp?.stageLabel ||
                        'Renderizando vídeo em segundo plano via FFmpeg...'}
                    </span>
                  </div>
                  <StudioProgressBar
                    percent={activeExportOp?.percent ?? null}
                    indeterminate={activeExportOp?.percent == null}
                    tone="active"
                    size="xs"
                  />
                  <span className="text-[11px] text-muted">
                    A exportação continua normalmente mesmo se você sair desta produção ou navegar pelo Atlas.
                  </span>
                </div>
              ) : null}

              <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-border-soft pt-3">
                {snapshot.run.productionState === 'exported' ? (
                  onReopenProject ? (
                    <StudioButton
                      variant="subtle"
                      size="md"
                      loading={finalizingProject}
                      onClick={onReopenProject}
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      Reabrir projeto
                    </StudioButton>
                  ) : (
                    <span />
                  )
                ) : onFinalizeProject ? (
                  <StudioButton
                    variant="secondary"
                    size="md"
                    testId="btn-export-mark-finalized"
                    loading={finalizingProject}
                    onClick={onFinalizeProject}
                    title="Marcar projeto como finalizado (100%) e mover para a aba Projetos finalizados"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5 text-accent" />
                    Marcar como finalizado (100%)
                  </StudioButton>
                ) : (
                  <span />
                )}
                <div className="flex flex-wrap items-center gap-2.5">
                  <StudioButton
                    variant="secondary"
                    size="md"
                    loading={exportingKind === 'preview_experimental' || (Boolean(activeExportOp) && !exportingKind)}
                    disabled={!snapshot.editorProject || isExporting}
                    onClick={() => void handleExport('preview_experimental')}
                  >
                    <Play className="h-3.5 w-3.5" />
                    Exportar prévia MP4
                  </StudioButton>
                  <StudioButton
                    variant="primary"
                    size="md"
                    loading={exportingKind === 'final_approved'}
                    disabled={!readyForFinalExport || isExporting}
                    onClick={() => void handleExport('final_approved')}
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    Exportar clipe final
                  </StudioButton>
                </div>
              </div>
            </div>
          </StudioPanel>
        </div>

        {/* Preview do último arquivo exportado */}
        <div className="lg:col-span-5">
          <StudioPanel
            title="Vídeo exportado"
            subtitle={activePreviewPath ? fileBasename(activePreviewPath) : 'Nenhuma exportação gerada ainda'}
            actions={
              activePreviewPath ? (
                <StudioButton
                  variant="secondary"
                  size="xs"
                  onClick={() => void api.system.openPath(activePreviewPath)}
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  Abrir arquivo
                </StudioButton>
              ) : undefined
            }
          >
            {activePreviewPath ? (
              <div className="space-y-3">
                <div className="overflow-hidden rounded-lg border border-border-soft bg-black">
                  <video
                    key={activePreviewPath}
                    src={toLocalAtlasMediaUrl(activePreviewPath)}
                    controls
                    className="aspect-[16/9] w-full object-contain"
                  />
                </div>
                <div className="truncate font-mono text-[10px] text-muted-2" title={activePreviewPath}>
                  {activePreviewPath}
                </div>
              </div>
            ) : (
              <div className="flex aspect-[16/9] flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-border bg-elevated/30 text-center text-xs text-muted">
                <Film className="h-6 w-6 opacity-45" />
                <span>O arquivo renderizado aparecerá aqui para reprodução imediata.</span>
              </div>
            )}
          </StudioPanel>
        </div>
      </div>

      {/* Histórico de exportações */}
      {exportHistory.length > 0 ? (
        <StudioPanel title={`Exportações anteriores (${exportHistory.length})`} flush>
          <div className="divide-y divide-border-soft">
            {exportHistory.map((item) => (
              <div
                key={item.id}
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="truncate font-medium text-text">
                      {fileBasename(item.localPath)}
                    </span>
                    <StudioStatusBadge
                      compact
                      label={item.approvalStatus === 'approved' ? 'Final' : 'Prévia'}
                      tone={item.approvalStatus === 'approved' ? 'success' : 'info'}
                    />
                  </div>
                  <div className="mt-0.5 text-[11px] text-muted-2">
                    {(item.fileSize / (1024 * 1024)).toFixed(1)} MB ·{' '}
                    {new Date(item.createdAt).toLocaleString('pt-BR')}
                  </div>
                </div>
                <StudioButton
                  variant="subtle"
                  size="xs"
                  onClick={() => void api.system.openPath(item.localPath)}
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  Abrir
                </StudioButton>
              </div>
            ))}
          </div>
        </StudioPanel>
      ) : null}
    </div>
  )
}
