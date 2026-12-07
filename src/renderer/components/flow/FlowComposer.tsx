import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react'
import {
  ArrowUp,
  Image as ImageIcon,
  Layers,
  Paperclip,
  Plus,
  Sparkles,
  X,
} from 'lucide-react'
import type { FlowReferenceTag } from '@shared/flowStudio'
import type {
  FlowProjectImageItem,
  FlowProviderCapabilities,
  FlowVideoBatch,
  FlowVideoBatchMode,
  FlowVideoGenerationSettings,
  FlowVideoSceneMode,
} from '@shared/flowVideo'
import { cn } from '../../lib/utils'
import { ModelOptions } from './ModelOptions'
import { ReferencePicker } from './ReferencePicker'
import { atlasFlowMediaUrl } from './flowDesignHelpers'

const DEFAULT_SHORTCUTS = ['cantor', 'banda', 'cenario', 'microfone'] as const

export function FlowComposer({
  surfaceTab,
  batch,
  projectImages,
  tags,
  capabilities,
  disabled,
  onChangeBatchMode,
  onChangeDefaultSettings,
  onApplySettingsToPending,
  onToggleConsent,
  onSubmitPrompt,
  onOpenBatchEditor,
  onOpenReferencesTab,
  onDirtyChange,
}: {
  surfaceTab: 'images' | 'videos'
  batch: FlowVideoBatch | null
  projectImages: FlowProjectImageItem[]
  tags: FlowReferenceTag[]
  capabilities: FlowProviderCapabilities | null
  disabled?: boolean
  onChangeBatchMode: (mode: FlowVideoBatchMode) => Promise<void>
  onChangeDefaultSettings: (patch: Partial<FlowVideoGenerationSettings>) => Promise<void>
  onApplySettingsToPending?: (settings: FlowVideoGenerationSettings) => Promise<void>
  onToggleConsent: (item: FlowProjectImageItem) => Promise<void>
  onSubmitPrompt: (input: {
    mode: FlowVideoSceneMode
    imagePrompt: string
    motionPrompt: string
    videoPrompt: string
    useApprovedImageId: string | null
    attachedRefIds: string[]
    settings: FlowVideoGenerationSettings
    runImmediately: boolean
  }) => Promise<void>
  onOpenBatchEditor: () => void
  onOpenReferencesTab: () => void
  onDirtyChange?: (dirty: boolean) => void
}) {
  const [imagePrompt, setImagePrompt] = useState('')
  const [motionPrompt, setMotionPrompt] = useState('')
  const [videoPrompt, setVideoPrompt] = useState('')
  const [mixedSceneMode, setMixedSceneMode] = useState<FlowVideoSceneMode>('direct_video')
  const [attachedRefIds, setAttachedRefIds] = useState<string[]>([])
  const [approvedImageId, setApprovedImageId] = useState<string | null>(null)
  const [pickerOpen, setPickerOpen] = useState<'refs' | 'approved' | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [dragOver, setDragOver] = useState(false)

  const promptRef = useRef<HTMLTextAreaElement>(null)
  const videoPromptRef = useRef<HTMLTextAreaElement>(null)

  const batchMode: FlowVideoBatchMode = batch?.mode ?? 'direct_video'
  const effectiveSceneMode: FlowVideoSceneMode =
    surfaceTab === 'images'
      ? 'image_only'
      : batchMode === 'image_then_animate'
        ? 'image_then_animate'
        : batchMode === 'mixed'
          ? mixedSceneMode
          : 'direct_video'

  const baseSettings = useMemo<FlowVideoGenerationSettings>(
    () =>
      batch?.defaultSettings ?? {
        imageModel: null,
        videoModel: null,
        durationSec: null,
        aspectRatio: '16:9',
        resolution: null,
        imageVariants: 1,
        priority: 'normal',
        maxCreditsPerJob: null,
      },
    [batch?.defaultSettings],
  )

  const [draftSettings, setDraftSettings] = useState<FlowVideoGenerationSettings>(baseSettings)
  const lastLocalSettingsEditRef = useRef(0)
  const baseSettingsRef = useRef(baseSettings)
  baseSettingsRef.current = baseSettings
  useEffect(() => {
    lastLocalSettingsEditRef.current = 0
    setDraftSettings(baseSettingsRef.current)
  }, [batch?.id])
  useEffect(() => {
    if (Date.now() - lastLocalSettingsEditRef.current < 1500) return
    setDraftSettings(baseSettings)
  }, [baseSettings])
  const settings = draftSettings

  useEffect(() => {
    const dirty = Boolean(
      imagePrompt.trim() ||
        motionPrompt.trim() ||
        videoPrompt.trim() ||
        attachedRefIds.length > 0 ||
        approvedImageId,
    )
    onDirtyChange?.(dirty)
  }, [imagePrompt, motionPrompt, videoPrompt, attachedRefIds, approvedImageId, onDirtyChange])

  // Reset draft cleanly when active project/batch changes
  useEffect(() => {
    setImagePrompt('')
    setMotionPrompt('')
    setVideoPrompt('')
    setAttachedRefIds([])
    setApprovedImageId(null)
    setPickerOpen(null)
  }, [batch?.projectId])

  const imagesById = useMemo(() => new Map(projectImages.map((i) => [i.id, i])), [projectImages])
  const attachedRefs = useMemo(
    () =>
      attachedRefIds
        .map((id) => imagesById.get(id))
        .filter((x): x is FlowProjectImageItem => Boolean(x)),
    [attachedRefIds, imagesById],
  )
  const approvedStartImage = approvedImageId ? imagesById.get(approvedImageId) ?? null : null

  const shortcutChips = useMemo(() => {
    const names = new Set<string>(DEFAULT_SHORTCUTS)
    for (const tag of tags) {
      if (tag.normalizedName) names.add(tag.normalizedName)
    }
    return [...names].slice(0, 8)
  }, [tags])

  // Compatibility guard: FlowPilot forbids mixing startFrame with ingredients
  const refsDisabledReason = useMemo(() => {
    if (effectiveSceneMode === 'image_then_animate' && approvedImageId) {
      return 'Modo com frame inicial (startFrame) não aceita referências extras (ingredients) ao mesmo tempo.'
    }
    if (
      effectiveSceneMode === 'direct_video' &&
      capabilities &&
      !capabilities.directVideo.supportsReferenceImages
    ) {
      return 'O modelo/provedor atual de Vídeo Direto não suporta referências anexadas.'
    }
    if (
      effectiveSceneMode === 'image_only' &&
      capabilities &&
      !capabilities.image.supportsReferenceImages
    ) {
      return 'O provedor atual não aceita referências na geração de imagem.'
    }
    return null
  }, [effectiveSceneMode, approvedImageId, capabilities])

  function insertTag(tagKey: string) {
    const token = `[${tagKey}]`
    if (effectiveSceneMode === 'direct_video') {
      setVideoPrompt((prev) => (prev ? `${prev.trimEnd()} ${token}` : token))
      videoPromptRef.current?.focus()
    } else {
      setImagePrompt((prev) => (prev ? `${prev.trimEnd()} ${token}` : token))
      promptRef.current?.focus()
    }
  }

  function handleToggleRef(item: FlowProjectImageItem) {
    if (refsDisabledReason) return
    setAttachedRefIds((prev) => {
      if (prev.includes(item.id)) return prev.filter((id) => id !== item.id)
      const maxRefs = capabilities?.maxReferenceImages ?? 4
      if (maxRefs > 0 && prev.length >= maxRefs) {
        return [...prev.slice(0, maxRefs - 1), item.id]
      }
      return [...prev, item.id]
    })
  }

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault()
    setDragOver(false)
    const refId = e.dataTransfer.getData('application/x-atlas-ref-id')
    if (!refId || refsDisabledReason) return
    const item = imagesById.get(refId)
    if (item && !attachedRefIds.includes(item.id)) {
      handleToggleRef(item)
    }
  }

  const canSubmit = useMemo(() => {
    if (disabled || submitting || !batch) return false
    if (effectiveSceneMode === 'direct_video') return Boolean(videoPrompt.trim())
    if (effectiveSceneMode === 'image_only') return Boolean(imagePrompt.trim())
    return Boolean((approvedImageId || imagePrompt.trim()) && motionPrompt.trim())
  }, [disabled, submitting, batch, effectiveSceneMode, videoPrompt, imagePrompt, approvedImageId, motionPrompt])

  async function submit(runImmediately: boolean) {
    if (!canSubmit) return
    setSubmitting(true)
    try {
      await onSubmitPrompt({
        mode: effectiveSceneMode,
        imagePrompt: imagePrompt.trim(),
        motionPrompt: motionPrompt.trim(),
        videoPrompt: videoPrompt.trim(),
        useApprovedImageId: effectiveSceneMode === 'image_then_animate' ? approvedImageId : null,
        attachedRefIds: approvedImageId ? [] : attachedRefIds,
        settings,
        runImmediately,
      })
      setImagePrompt('')
      setMotionPrompt('')
      setVideoPrompt('')
      setAttachedRefIds([])
      setApprovedImageId(null)
      setPickerOpen(null)
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="pointer-events-none sticky bottom-0 z-20 mx-auto w-full max-w-4xl px-4 pb-4 pt-2">
      <div className="pointer-events-auto relative space-y-2">
        {/* Popover ReferencePicker above composer */}
        {pickerOpen && (
          <ReferencePicker
            images={projectImages}
            selectedIds={
              pickerOpen === 'approved'
                ? approvedImageId
                  ? [approvedImageId]
                  : []
                : attachedRefIds
            }
            onlyApproved={pickerOpen === 'approved'}
            requiresUploadConsent={Boolean(capabilities?.requiresUploadRightsConsent)}
            disabledReason={pickerOpen === 'refs' ? refsDisabledReason : null}
            onToggleSelect={(item) => {
              if (pickerOpen === 'approved') {
                setApprovedImageId((curr) => (curr === item.id ? null : item.id))
                setAttachedRefIds([])
                setPickerOpen(null)
              } else {
                handleToggleRef(item)
              }
            }}
            onToggleConsent={(item) => void onToggleConsent(item)}
            onOpenReferencesTab={onOpenReferencesTab}
            onClose={() => setPickerOpen(null)}
          />
        )}

        {/* Main floating workbench composer */}
        <div
          onDragOver={(e) => {
            if (e.dataTransfer.types.includes('application/x-atlas-ref-id')) {
              e.preventDefault()
              setDragOver(true)
            }
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={handleDrop}
          className={cn(
            'rounded-xl border bg-surface p-3.5 shadow-modal transition',
            dragOver ? 'border-accent' : 'border-border',
          )}
        >
          {/* Mode bar */}
          <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
            {surfaceTab === 'videos' ? (
              <div className="flex flex-wrap items-center gap-1.5">
                <div className="inline-flex rounded-lg border border-border-soft bg-topbar p-0.5">
                  {(
                    [
                      { id: 'direct_video', label: 'Vídeo direto' },
                      { id: 'image_then_animate', label: 'Criar imagem + animar' },
                      { id: 'mixed', label: 'Misto por cena' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => void onChangeBatchMode(opt.id)}
                      className={cn(
                        'rounded-md px-2.5 py-1 text-xs font-medium transition',
                        batchMode === opt.id
                          ? 'bg-accent text-on-accent'
                          : 'text-muted hover:text-text',
                      )}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                {batchMode === 'mixed' && (
                  <div className="inline-flex rounded-lg border border-border-soft bg-topbar p-0.5 text-xs">
                    <button
                      type="button"
                      onClick={() => setMixedSceneMode('direct_video')}
                      className={cn(
                        'rounded-md px-2 py-0.5 font-medium transition',
                        mixedSceneMode === 'direct_video'
                          ? 'bg-elevated text-ivory'
                          : 'text-muted hover:text-text',
                      )}
                    >
                      Esta cena: Direto
                    </button>
                    <button
                      type="button"
                      onClick={() => setMixedSceneMode('image_then_animate')}
                      className={cn(
                        'rounded-md px-2 py-0.5 font-medium transition',
                        mixedSceneMode === 'image_then_animate'
                          ? 'bg-elevated text-ivory'
                          : 'text-muted hover:text-text',
                      )}
                    >
                      Imagem + animar
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <div className="inline-flex items-center gap-1.5 rounded-lg border border-border-soft bg-topbar px-2.5 py-1 text-xs font-medium text-ivory">
                <ImageIcon className="h-3.5 w-3.5 text-accent" />
                <span>Criar imagem</span>
              </div>
            )}

            <button
              type="button"
              onClick={onOpenBatchEditor}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border-soft bg-elevated px-2.5 text-xs font-medium text-text transition hover:border-border-strong hover:bg-hover"
            >
              <Layers className="h-3.5 w-3.5 text-accent" />
              Modo lote
            </button>
          </div>

          {/* Attached references / startFrame strip */}
          {(attachedRefs.length > 0 || approvedStartImage) && (
            <div className="mb-2 flex flex-wrap items-center gap-1.5">
              {approvedStartImage && (
                <div className="inline-flex items-center gap-1.5 rounded-lg border border-accent/40 bg-accent/12 px-2 py-1 text-xs text-accent">
                  {atlasFlowMediaUrl(approvedStartImage.localPath, 360) && (
                    <img
                      src={atlasFlowMediaUrl(approvedStartImage.localPath, 360)!}
                      alt={approvedStartImage.name}
                      decoding="async"
                      className="h-5 w-5 rounded object-cover"
                    />
                  )}
                  <span className="max-w-[160px] truncate">
                    Frame inicial: {approvedStartImage.name}
                  </span>
                  <button
                    type="button"
                    aria-label="Remover imagem aprovada"
                    onClick={() => setApprovedImageId(null)}
                    className="rounded p-0.5 hover:bg-black/20"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              )}

              {attachedRefs.map((ref) => (
                <div
                  key={ref.id}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-border-soft bg-topbar px-2 py-1 text-xs text-text"
                >
                  {atlasFlowMediaUrl(ref.localPath, 360) && (
                    <img
                      src={atlasFlowMediaUrl(ref.localPath, 360)!}
                      alt={ref.name}
                      decoding="async"
                      className="h-5 w-5 rounded object-cover"
                    />
                  )}
                  <span className="max-w-[130px] truncate">{ref.name}</span>
                  <button
                    type="button"
                    aria-label={`Remover referência ${ref.name}`}
                    onClick={() => setAttachedRefIds((prev) => prev.filter((id) => id !== ref.id))}
                    className="rounded p-0.5 text-muted-2 hover:text-text"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* Prompt textarea(s) */}
          {effectiveSceneMode === 'direct_video' ? (
            <textarea
              ref={videoPromptRef}
              value={videoPrompt}
              onChange={(e) => setVideoPrompt(e.target.value)}
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && canSubmit) {
                  e.preventDefault()
                  void submit(true)
                }
              }}
              rows={2}
              placeholder="Descreva a cena de vídeo direto (ação, câmera, iluminação) ou use [cantor] [banda] [cenário]…"
              className="w-full resize-none bg-transparent text-sm leading-relaxed text-text placeholder:text-muted-2 focus:outline-none"
            />
          ) : effectiveSceneMode === 'image_only' ? (
            <textarea
              ref={promptRef}
              value={imagePrompt}
              onChange={(e) => setImagePrompt(e.target.value)}
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && canSubmit) {
                  e.preventDefault()
                  void submit(true)
                }
              }}
              rows={2}
              placeholder="Descreva a imagem para gerar (use [cantor], [banda], [cenario], [microfone])…"
              className="w-full resize-none bg-transparent text-sm leading-relaxed text-text placeholder:text-muted-2 focus:outline-none"
            />
          ) : (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <div className="rounded-xl border border-border-soft bg-topbar/80 px-3 py-2">
                <div className="mb-1 flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-muted">1. Imagem inicial</span>
                  <button
                    type="button"
                    onClick={() => setPickerOpen((curr) => (curr === 'approved' ? null : 'approved'))}
                    className="inline-flex items-center gap-1 text-xs font-medium text-accent hover:underline"
                  >
                    <Sparkles className="h-3 w-3" />
                    {approvedImageId ? 'Trocar aprovada' : 'Usar aprovada'}
                  </button>
                </div>
                <textarea
                  ref={promptRef}
                  value={imagePrompt}
                  disabled={Boolean(approvedImageId)}
                  onChange={(e) => setImagePrompt(e.target.value)}
                  rows={2}
                  placeholder={
                    approvedImageId
                      ? 'Imagem aprovada selecionada (Fase 1 pulada)'
                      : 'Prompt do frame inicial com [cantor] [cenario]…'
                  }
                  className="w-full resize-none bg-transparent text-xs leading-relaxed text-text placeholder:text-muted-2 focus:outline-none disabled:opacity-50"
                />
              </div>

              <div className="rounded-xl border border-border-soft bg-topbar/80 px-3 py-2">
                <span className="mb-1 block text-xs font-medium text-muted">
                  2. Prompt de movimento / animação
                </span>
                <textarea
                  value={motionPrompt}
                  onChange={(e) => setMotionPrompt(e.target.value)}
                  onKeyDown={(e) => {
                    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && canSubmit) {
                      e.preventDefault()
                      void submit(true)
                    }
                  }}
                  rows={2}
                  placeholder="Movimento de câmera, expressão, ritmo da cena…"
                  className="w-full resize-none bg-transparent text-xs leading-relaxed text-text placeholder:text-muted-2 focus:outline-none"
                />
              </div>
            </div>
          )}

          {/* Tag shortcut chips */}
          <div className="mt-2.5 flex flex-wrap items-center gap-1.5 border-t border-border-soft pt-2.5">
            <button
              type="button"
              disabled={Boolean(refsDisabledReason)}
              onClick={() => setPickerOpen((curr) => (curr === 'refs' ? null : 'refs'))}
              title={refsDisabledReason ?? 'Anexar referências visuais do projeto'}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border-soft bg-elevated px-2.5 text-xs font-medium text-text transition hover:border-border-strong hover:bg-hover disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Paperclip className="h-3.5 w-3.5 text-accent" />
              Referências
              {attachedRefIds.length > 0 && (
                <span className="rounded bg-accent/20 px-1.5 font-mono text-xs tabular-nums text-accent">
                  {attachedRefIds.length}
                </span>
              )}
            </button>

            <div className="flex flex-wrap items-center gap-1">
              {shortcutChips.map((chip) => (
                <button
                  key={chip}
                  type="button"
                  onClick={() => insertTag(chip)}
                  className="rounded-md border border-border-soft bg-topbar px-2 py-0.5 font-mono text-xs text-muted transition hover:border-accent/40 hover:bg-accent/10 hover:text-accent"
                  title={`Inserir [${chip}] no prompt`}
                >
                  [{chip}]
                </button>
              ))}
            </div>
          </div>

          {/* Bottom options + Submit */}
          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <ModelOptions
                mode={effectiveSceneMode}
                capabilities={capabilities}
                settings={settings}
                onChange={(patch) => {
                  lastLocalSettingsEditRef.current = Date.now()
                  const next = { ...draftSettings, ...patch }
                  setDraftSettings(next)
                  void onChangeDefaultSettings(patch)
                }}
              />
              {onApplySettingsToPending &&
                batch &&
                (() => {
                  const diffPendingCount = batch.scenes.filter(
                    (s) =>
                      (s.status === 'draft' || s.status === 'failed' || s.status === 'cancelled') &&
                      (s.settings.imageModel !== settings.imageModel ||
                        s.settings.videoModel !== settings.videoModel ||
                        s.settings.aspectRatio !== settings.aspectRatio ||
                        s.settings.durationSec !== settings.durationSec ||
                        s.settings.resolution !== settings.resolution ||
                        s.settings.imageVariants !== settings.imageVariants),
                  ).length
                  if (diffPendingCount === 0) return null
                  return (
                    <button
                      type="button"
                      onClick={() => void onApplySettingsToPending(settings)}
                      title="Aplicar modelo, proporção e versões às cenas pendentes ou com falha"
                      className="h-8 rounded-lg border border-accent/35 bg-accent/10 px-2.5 text-xs font-medium text-accent transition hover:bg-accent/20"
                    >
                      Aplicar às {diffPendingCount} pendente(s)
                    </button>
                  )
                })()}
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={!canSubmit}
                onClick={() => void submit(false)}
                title="Adicionar cena à fila sem iniciar geração"
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-border-soft bg-elevated px-3 text-xs font-medium text-text transition hover:border-border-strong hover:bg-hover disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Plus className="h-3.5 w-3.5" />
                Rascunho
              </button>

              <button
                type="button"
                disabled={!canSubmit}
                onClick={() => void submit(true)}
                title="Criar cena e iniciar geração (Ctrl+Enter)"
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-accent px-3.5 text-xs font-semibold text-on-accent transition hover:bg-accent-hover disabled:cursor-not-allowed disabled:bg-elevated disabled:text-disabled"
              >
                <span>Gerar</span>
                <ArrowUp className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
