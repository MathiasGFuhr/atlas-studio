import { memo, useEffect, useState } from 'react'
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronUp,
  Download,
  Edit3,
  Eye,
  Film,
  Image as ImageIcon,
  Play,
  Paperclip,
  RefreshCw,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react'
import {
  resolveScopedReferences,
  type FlowProjectImageItem,
  type FlowProviderCapabilities,
  type FlowVideoBatch,
  type FlowVideoScene,
  type FlowVideoSceneMode,
} from '@shared/flowVideo'
import { cn } from '../../lib/utils'
import {
  atlasFlowMediaUrl,
  formatFlowSceneStatus,
  resolveFlowVideoSceneCardProgress,
  resolveMaxVariantsForModel,
} from './flowDesignHelpers'
import { StudioCardGenerationProgressOverlay } from '../aiStudio/studio/studioDesign'
import { ModelOptions } from './ModelOptions'
import type { FlowMediaViewerItem } from './MediaViewer'
import { FLOW_GENERATED_ASSET_DRAG_TYPE } from './flowReferenceInteractions'

function InlinePromptEditor({
  label,
  value,
  disabled,
  placeholder,
  onSave,
}: {
  label: string
  value: string
  disabled?: boolean
  placeholder: string
  onSave: (next: string) => void
}) {
  const [draft, setDraft] = useState(value)
  useEffect(() => setDraft(value), [value])

  return (
    <div>
      <label className="mb-1 block text-xs font-medium text-muted">{label}</label>
      <textarea
        value={draft}
        disabled={disabled}
        rows={2}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          if (draft !== value) onSave(draft)
        }}
        placeholder={placeholder}
        className="w-full resize-y rounded-lg border border-border-soft bg-input px-3 py-2 text-xs leading-relaxed text-text placeholder:text-muted-2 focus:border-accent/60 focus:outline-none disabled:opacity-50"
      />
    </div>
  )
}

export const SceneCard = memo(function SceneCard({
  scene,
  compact = false,
  onUseGeneratedReference,
  batch,
  projectImages,
  capabilities,
  onUpdateScene,
  onApproveImage,
  onRejectImage,
  onSelectVideoVersion,
  onRegenerate,
  onExportAsset,
  onTrashScene,
  onTrashAsset,
  onConfirmReconciliation,
  onPreviewMedia,
  onPickApprovedImage,
  onPickSceneRef,
}: {
  scene: FlowVideoScene
  compact?: boolean
  onUseGeneratedReference: (assetId: string) => void
  batch: FlowVideoBatch
  projectImages: FlowProjectImageItem[]
  capabilities: FlowProviderCapabilities | null
  onUpdateScene: (sceneId: string, patch: Record<string, unknown>) => Promise<void>
  onApproveImage: (sceneId: string, assetId: string) => Promise<void>
  onRejectImage: (sceneId: string, assetId: string) => Promise<void>
  onSelectVideoVersion: (sceneId: string, assetId: string) => Promise<void>
  onRegenerate: (sceneId: string, target: 'auto' | 'image' | 'video') => Promise<void>
  onExportAsset: (assetId: string) => Promise<void>
  onTrashScene: (sceneId: string) => Promise<void>
  onTrashAsset: (assetId: string) => Promise<void>
  onConfirmReconciliation: (sceneId: string) => Promise<void>
  onPreviewMedia: (item: FlowMediaViewerItem) => void
  onPickApprovedImage: (sceneId: string) => void
  onPickSceneRef: (sceneId: string) => void
}) {
  const [expanded, setExpanded] = useState(false)

  const imagesById = new Map(projectImages.map((i) => [i.id, i]))
  const statusInfo = formatFlowSceneStatus(scene.status, scene.mode, scene.pipelineStage)
  const imageCardProgress = resolveFlowVideoSceneCardProgress(scene, 'image')
  const videoCardProgress = resolveFlowVideoSceneCardProgress(scene, 'video')
  const generatedImages = scene.assets.filter((a) => a.kind === 'generated_image')
  const generatedVideos = scene.assets.filter((a) => a.kind !== 'generated_image')
  const selectedImg =
    generatedImages.find((a) => a.id === scene.selectedImageAssetId) ?? generatedImages[0] ?? null
  const selectedVid =
    generatedVideos.find((a) => a.id === scene.selectedVideoAssetId) ?? generatedVideos[0] ?? null
  const approvedOrigin = scene.useApprovedImageId
    ? imagesById.get(scene.useApprovedImageId) ?? null
    : null
  const hasReconciliation = scene.jobs.some((j) => j.reconciliationRequired)

  const scoped = resolveScopedReferences({
    projectImages,
    batchOverride: batch.batchRefOverrides,
    sceneOverride: scene.refOverrides,
    promptTexts: [scene.imagePrompt, scene.motionPrompt, scene.videoPrompt],
  })

  const promptSummary =
    scene.mode === 'direct_video'
      ? scene.videoPrompt
      : scene.mode === 'image_only'
        ? scene.imagePrompt
        : [scene.imagePrompt, scene.motionPrompt].filter(Boolean).join(' → ')

  const modeLabel =
    scene.mode === 'image_only'
      ? 'Imagem'
      : scene.mode === 'direct_video'
        ? 'Vídeo direto'
        : 'Imagem → Animação'

  return (
    <article className="overflow-hidden rounded-xl border border-border-soft bg-card transition hover:border-border">
      {/* Compact Scene Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
          <span className="rounded-md border border-border-soft bg-elevated px-2.5 py-0.5 font-mono text-xs font-semibold tabular-nums text-ivory">
            Cena {String(scene.sceneNumber).padStart(2, '0')}
          </span>

          {batch.mode === 'mixed' && scene.mode !== 'image_only' ? (
            <select
              aria-label={`Modo da Cena ${scene.sceneNumber}`}
              value={scene.mode}
              onChange={(e) =>
                void onUpdateScene(scene.id, { mode: e.target.value as FlowVideoSceneMode })
              }
              className="rounded-lg border border-border-soft bg-input px-2 py-0.5 text-xs text-muted outline-none focus:border-accent"
            >
              <option value="direct_video">Vídeo direto</option>
              <option value="image_then_animate">Imagem → Animação</option>
            </select>
          ) : (
            <span className="text-xs font-medium text-muted">{modeLabel}</span>
          )}

          <span
            className={cn(
              'inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-xs font-medium',
              statusInfo.badgeClass,
            )}
          >
            <span className={cn('h-1.5 w-1.5 rounded-full', statusInfo.dotClass)} />
            {statusInfo.label}
          </span>

          {(selectedImg?.isMock || selectedVid?.isMock) && (
            <span className="rounded-md border border-caution/30 bg-caution/15 px-2 py-0.5 text-xs font-semibold text-caution">
              SIMULADO
            </span>
          )}

          {scene.settings.aspectRatio && (
            <span className="font-mono text-xs text-muted">{scene.settings.aspectRatio}</span>
          )}
          {scene.mode !== 'direct_video' && !scene.useApprovedImageId && (
            <select
              aria-label={`Versões da Cena ${scene.sceneNumber}`}
              value={Math.min(
                resolveMaxVariantsForModel(capabilities, scene.settings.imageModel),
                Math.max(1, scene.settings.imageVariants || 1),
              )}
              onChange={(e) =>
                void onUpdateScene(scene.id, {
                  settings: {
                    ...scene.settings,
                    imageVariants: Number(e.target.value) || 1,
                  },
                })
              }
              title="Alterar quantidade de versões desta cena"
              className="rounded-md border border-border-soft bg-input px-1.5 py-0.5 text-xs text-text outline-none hover:border-border-strong focus:border-accent"
            >
              {Array.from(
                { length: resolveMaxVariantsForModel(capabilities, scene.settings.imageModel) },
                (_, i) => i + 1,
              ).map((v) => (
                <option key={v} value={v}>
                  {v} {v === 1 ? 'versão' : 'versões'}
                </option>
              ))}
            </select>
          )}
          {scene.mode !== 'image_only' && scene.settings.durationSec && (
            <span className="font-mono text-xs tabular-nums text-muted">{scene.settings.durationSec}s</span>
          )}
          {scene.mode !== 'image_only' && scene.settings.resolution && (
            <span className="font-mono text-xs text-muted">{scene.settings.resolution}</span>
          )}
          {(scene.mode === 'image_only' ? scene.settings.imageModel : scene.settings.videoModel) && (
            <span className="max-w-[140px] truncate rounded border border-border-soft bg-topbar px-1.5 py-0.5 text-xs text-muted">
              {scene.mode === 'image_only' ? scene.settings.imageModel : scene.settings.videoModel}
            </span>
          )}
          {scoped.effective.length > 0 && (
            <span className="text-xs text-muted">
              · {scoped.effective.length} ref(s)
            </span>
          )}
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="inline-flex h-8 items-center gap-1 rounded-lg px-2 text-xs text-muted transition hover:bg-hover hover:text-text"
            title="Editar prompts e referências desta cena"
          >
            <Edit3 className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Editar</span>
            {expanded ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
          </button>

          <button
            type="button"
            onClick={() => void onRegenerate(scene.id, 'auto')}
            className="inline-flex h-8 items-center gap-1 rounded-lg px-2 text-xs text-muted transition hover:bg-hover hover:text-text"
            title="Gerar ou regenerar apenas esta cena"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Gerar</span>
          </button>

          <button
            type="button"
            onClick={() => void onTrashScene(scene.id)}
            className="rounded-lg p-1.5 text-muted transition hover:bg-danger/12 hover:text-danger"
            title="Mover cena para lixeira"
            aria-label={`Mover Cena ${scene.sceneNumber} para lixeira`}
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Prompt summary line (clean, subtle, non-form) */}
      {promptSummary && !expanded && (
        <p className="px-4 pb-3 text-xs leading-relaxed text-muted line-clamp-2">
          {promptSummary}
        </p>
      )}

      {/* Media-first content */}
      <div className="px-4 pb-4">
        {scene.mode === 'image_only' ? (
          /* IMAGES GALLERY GRID (1-4 variants) */
          generatedImages.length > 0 ? (
            <div
              className={cn(
                'grid gap-2.5',
                generatedImages.length === 1
                  ? compact ? 'grid-cols-1' : 'grid-cols-1 max-w-md'
                  : generatedImages.length === 2
                    ? compact ? 'grid-cols-2' : 'grid-cols-2 max-w-2xl'
                    : compact ? 'grid-cols-2' : 'grid-cols-2 lg:grid-cols-4',
              )}
            >
              {generatedImages.map((imgAsset) => {
                const url = atlasFlowMediaUrl(imgAsset.filePath, 360)
                return (
                  <div
                    key={imgAsset.id}
                    className={cn(
                      'group relative overflow-hidden rounded-xl border bg-topbar transition',
                      imgAsset.approvalStatus === 'approved'
                        ? 'border-accent/60'
                        : imgAsset.approvalStatus === 'rejected'
                          ? 'border-danger/40 opacity-60'
                          : 'border-border-soft hover:border-border-strong',
                    )}
                  >
                    <button
                      type="button"
                      draggable
                      title="Arraste esta imagem ao campo de criação para usar como referência"
                      onDragStart={(e) => {
                        e.dataTransfer.setData(FLOW_GENERATED_ASSET_DRAG_TYPE, imgAsset.id)
                        e.dataTransfer.effectAllowed = 'copy'
                      }}
                      onClick={() =>
                        onPreviewMedia({
                          kind: 'image',
                          title: `Cena ${String(scene.sceneNumber).padStart(2, '0')} · Versão ${imgAsset.version}`,
                          filePath: imgAsset.filePath,
                          isMock: imgAsset.isMock,
                          asset: imgAsset,
                          sceneId: scene.id,
                          subtitle: scene.imagePrompt,
                        })
                      }
                      className="relative aspect-video w-full cursor-grab overflow-hidden bg-cinema-stage active:cursor-grabbing"
                    >
                      {url && (
                        <img
                          src={url}
                          draggable={false}
                          alt={`Cena ${scene.sceneNumber} v${imgAsset.version}`}
                          loading="lazy"
                          decoding="async"
                          className="h-full w-full object-cover transition duration-300 group-hover:scale-[1.03]"
                        />
                      )}
                      <span className="absolute left-2 top-2 rounded bg-topbar/90 px-1.5 py-0.5 font-mono text-xs font-medium text-ivory">
                        v{imgAsset.version}
                      </span>
                      {imgAsset.approvalStatus === 'approved' && (
                        <span className="absolute right-2 top-2 inline-flex items-center gap-0.5 rounded bg-accent px-1.5 py-0.5 text-xs font-semibold text-on-accent">
                          <Check className="h-3 w-3" /> Aprovada
                        </span>
                      )}
                    </button>

                    <div className="flex flex-wrap items-center justify-between gap-1 px-2 py-1.5 text-xs">
                      <div className="flex flex-wrap items-center gap-1">
                        {imgAsset.approvalStatus !== 'approved' && (
                          <button
                            type="button"
                            onClick={() => void onApproveImage(scene.id, imgAsset.id)}
                            className="rounded bg-accent/15 px-2 py-0.5 font-medium text-accent hover:bg-accent/25"
                          >
                            Aprovar
                          </button>
                        )}
                        {imgAsset.approvalStatus !== 'rejected' && (
                          <button
                            type="button"
                            onClick={() => void onRejectImage(scene.id, imgAsset.id)}
                            className="rounded px-1.5 py-0.5 text-muted hover:bg-danger/12 hover:text-danger"
                          >
                            Rejeitar
                          </button>
                        )}
                      </div>
                      <div className="flex items-center gap-0.5">
                        <button type="button" onClick={() => onUseGeneratedReference(imgAsset.id)}
                          title="Anexar esta versão como referência ao próximo prompt"
                          aria-label={`Usar Cena ${scene.sceneNumber} v${imgAsset.version} como referência`}
                          className="inline-flex items-center gap-1 rounded px-1.5 py-1 font-medium text-accent hover:bg-accent/12">
                          <Paperclip className="h-3.5 w-3.5" /> Usar ref
                        </button>
                        <button
                          type="button"
                          onClick={() => void onExportAsset(imgAsset.id)}
                          className="rounded p-1 text-muted hover:bg-hover hover:text-text"
                          title="Baixar imagem"
                        >
                          <Download className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void onTrashAsset(imgAsset.id)}
                          className="rounded p-1 text-muted hover:bg-danger/12 hover:text-danger"
                          title="Mover versão para lixeira"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>
          ) : (
            <div className="relative flex h-36 items-center justify-center overflow-hidden rounded-xl border border-dashed border-border bg-cinema-stage text-xs text-muted">
              {imageCardProgress ? (
                <StudioCardGenerationProgressOverlay
                  label={imageCardProgress.label}
                  sublabel={imageCardProgress.sublabel}
                  percent={imageCardProgress.percent}
                  tone={imageCardProgress.tone}
                  hasMediaBehind={false}
                />
              ) : (
                <span className="inline-flex items-center gap-2 text-muted-2">
                  <ImageIcon className="h-4 w-4" />
                  Aguardando geração da imagem
                </span>
              )}
            </div>
          )
        ) : (
          /* VIDEO OR IMAGE -> ANIMATE SHOWCASE */
          <div
            className={cn(
              'grid gap-3',
              scene.mode === 'image_then_animate'
                ? 'grid-cols-1 md:grid-cols-2'
                : 'grid-cols-1 max-w-2xl',
            )}
          >
            {scene.mode === 'image_then_animate' && (
              <div className="flex flex-col gap-2 rounded-xl border border-border-soft bg-topbar/80 p-2.5">
                <div className="flex items-center justify-between text-xs text-muted">
                  <span className="font-medium">Imagem de origem</span>
                  {generatedImages.length > 1 && (
                    <span>{generatedImages.length} versões</span>
                  )}
                </div>

                <div className="relative flex aspect-video items-center justify-center overflow-hidden rounded-lg bg-cinema-stage">
                  {approvedOrigin ? (
                    <button
                      type="button"
                      onClick={() =>
                        onPreviewMedia({
                          kind: 'image',
                          title: `Cena ${String(scene.sceneNumber).padStart(2, '0')} · Frame aprovado`,
                          filePath: approvedOrigin.localPath,
                          subtitle: approvedOrigin.name,
                        })
                      }
                      className="group relative h-full w-full"
                    >
                      <img
                        src={atlasFlowMediaUrl(approvedOrigin.localPath, 360) ?? undefined}
                        alt={approvedOrigin.name}
                        loading="lazy"
                        decoding="async"
                        className="h-full w-full object-cover"
                      />
                      <span className="absolute left-2 top-2 rounded bg-topbar/90 px-2 py-0.5 text-xs font-medium text-accent">
                        Imagem aprovada
                      </span>
                    </button>
                  ) : selectedImg ? (
                    <button
                      type="button"
                      draggable
                      title="Arraste esta imagem ao campo de criação para usar como referência"
                      onDragStart={(e) => {
                        e.dataTransfer.setData(FLOW_GENERATED_ASSET_DRAG_TYPE, selectedImg.id)
                        e.dataTransfer.effectAllowed = 'copy'
                      }}
                      onClick={() =>
                        onPreviewMedia({
                          kind: 'image',
                          title: `Cena ${String(scene.sceneNumber).padStart(2, '0')} · Imagem v${selectedImg.version}`,
                          filePath: selectedImg.filePath,
                          isMock: selectedImg.isMock,
                          asset: selectedImg,
                          sceneId: scene.id,
                          subtitle: scene.imagePrompt,
                        })
                      }
                      className="group relative h-full w-full cursor-grab active:cursor-grabbing"
                    >
                      <img
                        draggable={false}
                        src={atlasFlowMediaUrl(selectedImg.filePath, 360) ?? undefined}
                        alt={`Cena ${scene.sceneNumber}`}
                        loading="lazy"
                        decoding="async"
                        className="h-full w-full object-cover"
                      />
                      <span className="absolute bottom-2 right-2 rounded-lg bg-black/70 p-1.5 text-white opacity-0 transition group-hover:opacity-100">
                        <Eye className="h-3.5 w-3.5" />
                      </span>
                    </button>
                  ) : imageCardProgress ? (
                    <StudioCardGenerationProgressOverlay
                      label={imageCardProgress.label}
                      sublabel={imageCardProgress.sublabel}
                      percent={imageCardProgress.percent}
                      tone={imageCardProgress.tone}
                      hasMediaBehind={false}
                    />
                  ) : (
                    <span className="text-xs text-muted-2">Aguardando imagem</span>
                  )}
                </div>

                {selectedImg && !approvedOrigin && (
                  <button type="button" onClick={() => onUseGeneratedReference(selectedImg.id)}
                    className="self-start inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium text-accent hover:bg-accent/12">
                    <Paperclip className="h-3.5 w-3.5" /> Usar como referência
                  </button>
                )}

                {generatedImages.length > 0 && !approvedOrigin && (
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <div className="flex flex-wrap gap-1">
                      {generatedImages.map((imgAsset) => (
                        <button
                          key={imgAsset.id}
                          type="button"
                          onClick={() =>
                            void onUpdateScene(scene.id, { selectedImageAssetId: imgAsset.id })
                          }
                          className={cn(
                            'rounded-md px-2 py-0.5 text-xs font-medium transition',
                            selectedImg?.id === imgAsset.id
                              ? 'bg-accent text-on-accent'
                              : imgAsset.approvalStatus === 'rejected'
                                ? 'bg-danger/15 text-danger line-through'
                                : 'bg-elevated text-muted hover:text-text',
                          )}
                        >
                          v{imgAsset.version}
                          {imgAsset.approvalStatus === 'approved' ? ' ✓' : ''}
                        </button>
                      ))}
                    </div>

                    {selectedImg && (
                      <div className="flex items-center gap-1">
                        {selectedImg.approvalStatus !== 'approved' && (
                          <button
                            type="button"
                            onClick={() => void onApproveImage(scene.id, selectedImg.id)}
                            className="inline-flex items-center gap-1 rounded-md bg-accent px-2 py-0.5 text-xs font-semibold text-on-accent hover:bg-accent-hover"
                          >
                            <Check className="h-3 w-3" /> Aprovar e animar
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void onRejectImage(scene.id, selectedImg.id)}
                          className="rounded-md bg-elevated px-2 py-0.5 text-xs text-muted hover:bg-danger/15 hover:text-danger"
                        >
                          Rejeitar
                        </button>
                        <button
                          type="button"
                          onClick={() => void onRegenerate(scene.id, 'image')}
                          className="rounded-md p-1 text-muted hover:bg-hover hover:text-text"
                          title="Regenerar apenas a imagem"
                        >
                          <RefreshCw className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Final Video Preview */}
            <div className="flex flex-col gap-2 rounded-xl border border-border-soft bg-topbar/80 p-2.5">
              <div className="flex items-center justify-between text-xs text-muted">
                <span className="font-medium">
                  {scene.mode === 'direct_video' ? 'Vídeo direto' : 'Vídeo animado'}
                </span>
                {generatedVideos.length > 1 && (
                  <span>{generatedVideos.length} versões</span>
                )}
              </div>

              <div className="relative flex aspect-video items-center justify-center overflow-hidden rounded-lg bg-cinema-stage">
                {selectedVid ? (
                  <button
                    type="button"
                    onClick={() =>
                      onPreviewMedia({
                        kind: 'video',
                        title: `Cena ${String(scene.sceneNumber).padStart(2, '0')} · Vídeo v${selectedVid.version}`,
                        filePath: selectedVid.filePath,
                        isMock: selectedVid.isMock,
                        asset: selectedVid,
                        sceneId: scene.id,
                        subtitle:
                          scene.mode === 'direct_video' ? scene.videoPrompt : scene.motionPrompt,
                      })
                    }
                    className="group relative h-full w-full bg-cinema-stage"
                  >
                    {selectedVid.isMock && !atlasFlowMediaUrl(selectedVid.filePath) ? (
                      <div className="flex h-full w-full items-center justify-center bg-cinema-stage text-xs text-muted">
                        Vídeo simulado pronto
                      </div>
                    ) : (selectedImg ?? approvedOrigin) ? (
                      <img
                        src={
                          atlasFlowMediaUrl(
                            selectedImg ? selectedImg.filePath : approvedOrigin!.localPath,
                            360,
                          ) ?? undefined
                        }
                        alt={`Prévia vídeo Cena ${scene.sceneNumber}`}
                        loading="lazy"
                        decoding="async"
                        className="h-full w-full object-cover opacity-80 transition group-hover:scale-[1.02]"
                      />
                    ) : (
                      <div className="flex h-full w-full flex-col items-center justify-center gap-1.5 bg-cinema-stage text-xs text-muted">
                        <Film className="h-5 w-5 text-muted/80" />
                        <span>Vídeo v{selectedVid.version} · Clique para reproduzir</span>
                      </div>
                    )}
                    <span className="absolute inset-0 flex items-center justify-center bg-black/30 text-ivory transition group-hover:bg-black/45">
                      <span className="flex h-11 w-11 items-center justify-center rounded-full border border-border bg-topbar/90">
                        <Play className="ml-0.5 h-5 w-5 fill-current" />
                      </span>
                    </span>
                  </button>
                ) : videoCardProgress ? (
                  <StudioCardGenerationProgressOverlay
                    label={videoCardProgress.label}
                    sublabel={videoCardProgress.sublabel}
                    percent={videoCardProgress.percent}
                    tone={videoCardProgress.tone}
                    hasMediaBehind={false}
                  />
                ) : (
                  <div className="flex flex-col items-center gap-1 text-xs text-muted-2">
                    <Film className="h-5 w-5 opacity-60" />
                    <span>Aguardando vídeo</span>
                  </div>
                )}
              </div>

              {generatedVideos.length > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <div className="flex flex-wrap gap-1">
                    {generatedVideos.map((vid) => (
                      <button
                        key={vid.id}
                        type="button"
                        onClick={() => void onSelectVideoVersion(scene.id, vid.id)}
                        className={cn(
                          'rounded-md px-2 py-0.5 text-xs font-medium transition',
                          selectedVid?.id === vid.id
                            ? 'bg-accent text-on-accent'
                            : 'bg-elevated text-muted hover:text-text',
                        )}
                      >
                        v{vid.version}
                      </button>
                    ))}
                  </div>

                  {selectedVid && (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => void onRegenerate(scene.id, 'video')}
                        className="rounded-md p-1 text-muted hover:bg-hover hover:text-text"
                        title="Regenerar apenas o vídeo"
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void onExportAsset(selectedVid.id)}
                        className="inline-flex items-center gap-1 rounded-md border border-border-soft bg-elevated px-2 py-0.5 text-xs font-medium text-text hover:bg-hover"
                      >
                        <Download className="h-3 w-3" /> Baixar
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Reconciliation or Error alert */}
        {hasReconciliation && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-caution/30 bg-caution/10 px-3 py-2 text-xs text-caution">
            <span className="inline-flex items-center gap-1.5">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              Tarefa interrompida ao fechar o Atlas. Confirme antes de reenviar.
            </span>
            <button
              type="button"
              onClick={() => void onConfirmReconciliation(scene.id)}
              className="rounded-lg border border-caution/35 bg-caution/15 px-2.5 py-1 text-xs font-semibold text-caution hover:bg-caution/25"
            >
              Confirmar e reenviar
            </button>
          </div>
        )}

        {scene.errorMessage && (
          <p className="mt-2.5 rounded-xl border border-danger/25 bg-danger/10 px-3 py-2 text-xs text-danger">
            {scene.errorMessage}
          </p>
        )}

        {/* Collapsible Prompt & Refs Editor */}
        {expanded && (
          <div className="mt-3 space-y-3 border-t border-border-soft pt-3">
            {scene.mode === 'direct_video' ? (
              <InlinePromptEditor
                label="Prompt de Vídeo Direto"
                value={scene.videoPrompt}
                placeholder="Descreva a cena de vídeo…"
                onSave={(val) => void onUpdateScene(scene.id, { videoPrompt: val })}
              />
            ) : scene.mode === 'image_only' ? (
              <InlinePromptEditor
                label="Prompt da Imagem"
                value={scene.imagePrompt}
                placeholder="Descreva a imagem…"
                onSave={(val) => void onUpdateScene(scene.id, { imagePrompt: val })}
              />
            ) : (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <InlinePromptEditor
                    label="1. Prompt da Imagem"
                    value={scene.imagePrompt}
                    disabled={Boolean(scene.useApprovedImageId)}
                    placeholder="Frame inicial…"
                    onSave={(val) => void onUpdateScene(scene.id, { imagePrompt: val })}
                  />
                  <div className="mt-1.5 flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onPickApprovedImage(scene.id)}
                      className="inline-flex items-center gap-1 text-xs font-medium text-accent hover:underline"
                    >
                      <Sparkles className="h-3 w-3" />
                      {scene.useApprovedImageId ? 'Trocar aprovada' : 'Usar imagem aprovada'}
                    </button>
                    {scene.useApprovedImageId && (
                      <button
                        type="button"
                        onClick={() => void onUpdateScene(scene.id, { useApprovedImageId: null })}
                        className="text-xs text-muted hover:text-text"
                      >
                        (voltar a gerar)
                      </button>
                    )}
                  </div>
                </div>

                <InlinePromptEditor
                  label="2. Prompt de Movimento"
                  value={scene.motionPrompt}
                  placeholder="Movimento de câmera / ação…"
                  onSave={(val) => void onUpdateScene(scene.id, { motionPrompt: val })}
                />
              </div>
            )}

            {/* Per-scene Model, Ratio, Duration, Resolution, Variants */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border-soft bg-topbar/75 px-3 py-2">
              <span className="text-xs font-medium text-muted">Modelo e opções da cena:</span>
              <ModelOptions
                compact
                mode={scene.mode}
                capabilities={capabilities}
                settings={scene.settings}
                onChange={(patch) =>
                  void onUpdateScene(scene.id, {
                    settings: {
                      ...scene.settings,
                      ...patch,
                    },
                  })
                }
              />
            </div>

            {/* Scoped References */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border-soft bg-topbar/75 px-3 py-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs font-medium text-muted">Refs:</span>
                {scoped.effective.length === 0 ? (
                  <span className="text-xs text-muted-2">Nenhuma</span>
                ) : (
                  scoped.effective.map(({ item, sourceScope }) => (
                    <span
                      key={item.id}
                      className="inline-flex items-center gap-1 rounded-md border border-border-soft bg-elevated px-2 py-0.5 text-xs text-text"
                    >
                      <span className="max-w-[110px] truncate">{item.name}</span>
                      <span className="text-xs text-muted-2">({sourceScope})</span>
                      {capabilities?.requiresUploadRightsConsent &&
                        !item.uploadRightsConsented && (
                          <span className="text-xs font-semibold text-caution" title="Autorize upload em Referências">
                            !
                          </span>
                        )}
                      <button
                        type="button"
                        onClick={() => {
                          const nextInclude = scene.refOverrides.includeIds.filter((id) => id !== item.id)
                          const nextExclude =
                            sourceScope !== 'scene'
                              ? [...new Set([...scene.refOverrides.excludeIds, item.id])]
                              : scene.refOverrides.excludeIds
                          void onUpdateScene(scene.id, {
                            refOverrides: {
                              ...scene.refOverrides,
                              includeIds: nextInclude,
                              excludeIds: nextExclude,
                            },
                          })
                        }}
                        className="text-muted-2 hover:text-text"
                        title="Remover desta cena"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  ))
                )}
              </div>

              <button
                type="button"
                disabled={Boolean(scene.useApprovedImageId)}
                onClick={() => onPickSceneRef(scene.id)}
                className="text-xs font-medium text-accent hover:underline disabled:opacity-40"
              >
                + Anexar ref
              </button>
            </div>
          </div>
        )}
      </div>
    </article>
  )
})
