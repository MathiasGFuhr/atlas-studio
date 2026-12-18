import { memo, useEffect, useMemo, useState } from 'react'
import {
  ArrowDown,
  ArrowUp,
  Copy,
  FileUp,
  Layers,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Sparkles,
  Square,
  Trash2,
  X,
} from 'lucide-react'
import {
  parseVideoBatchPrompts,
  flowSurfaceScenes,
  flowSceneMatchesSurface,
  resolveVideoSceneReferences,
  type FlowProjectImageItem,
  type FlowProviderCapabilities,
  type FlowVideoBatch,
  type FlowVideoScene,
  type FlowVideoSceneMode,
} from '@shared/flowVideo'
import { Button } from '../Button'
import { ConfirmDialog } from '../Modal'
import { useToast } from '../Toast'
import { getAtlasApi } from '../../lib/api'
import { cn } from '../../lib/utils'
import {
  atlasFlowMediaUrl,
  formatFlowSceneStatus,
  resolveMaxVariantsForModel,
  resolveModelsForMode,
} from './flowDesignHelpers'
import { ModelOptions } from './ModelOptions'
import { getFlowBulkSceneIds } from './flowDirectGeneration'

const BatchSceneRow = memo(function BatchSceneRow({
  scene,
  batch,
  capabilities,
  projectImages,
  maxVariants,
  onUpdateScene,
  onMoveScene,
  onDuplicateScene,
  onTrashScene,
  onPickApprovedImage,
  onPickSceneRef,
}: {
  scene: FlowVideoScene
  batch: FlowVideoBatch
  capabilities: FlowProviderCapabilities | null
  projectImages: FlowProjectImageItem[]
  maxVariants: number
  onUpdateScene: (sceneId: string, patch: Record<string, unknown>) => Promise<void>
  onMoveScene: (sceneId: string, dir: -1 | 1) => Promise<void>
  onDuplicateScene: (sceneId: string) => Promise<void>
  onTrashScene: (sceneId: string) => Promise<void>
  onPickApprovedImage: (sceneId: string) => void
  onPickSceneRef: (sceneId: string) => void
}) {
  const [imgDraft, setImgDraft] = useState(scene.imagePrompt)
  const [motDraft, setMotDraft] = useState(scene.motionPrompt)
  const [vidDraft, setVidDraft] = useState(scene.videoPrompt)

  useEffect(() => setImgDraft(scene.imagePrompt), [scene.imagePrompt])
  useEffect(() => setMotDraft(scene.motionPrompt), [scene.motionPrompt])
  useEffect(() => setVidDraft(scene.videoPrompt), [scene.videoPrompt])

  const statusInfo = formatFlowSceneStatus(scene.status, scene.mode)
  const imagesById = new Map(projectImages.map((i) => [i.id, i]))
  const scoped = resolveVideoSceneReferences({
    projectImages,
    batchOverride: batch.batchRefOverrides,
      scene,
  })

  const firstImg =
    scene.assets.find((a) => a.id === scene.selectedImageAssetId) ??
    scene.assets.find((a) => a.kind === 'generated_image') ??
    null
  const approvedOrigin = scene.useApprovedImageId
    ? imagesById.get(scene.useApprovedImageId) ?? null
    : null
  const firstVid =
    scene.assets.find((a) => a.id === scene.selectedVideoAssetId) ??
    scene.assets.find((a) => a.kind !== 'generated_image') ??
    null

  const modeSelectValue =
    scene.mode === 'image_then_animate' && scene.useApprovedImageId
      ? 'approved_animate'
      : scene.mode

  return (
    <div className="rounded-xl border border-border-soft bg-card p-3">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-md border border-border-soft bg-elevated px-2 py-0.5 font-mono text-xs font-semibold tabular-nums text-ivory">
            #{String(scene.sceneNumber).padStart(2, '0')}
          </span>

          <select
            aria-label={`Modo da cena ${scene.sceneNumber}`}
            value={modeSelectValue}
            disabled={scene.mode === 'image_only'}
            onChange={(e) => {
              const val = e.target.value
              if (val === 'approved_animate') {
                void onUpdateScene(scene.id, { mode: 'image_then_animate' }).then(() =>
                  onPickApprovedImage(scene.id),
                )
              } else {
                void onUpdateScene(scene.id, {
                  mode: val as FlowVideoSceneMode,
                  useApprovedImageId: null,
                })
              }
            }}
            className="rounded-lg border border-border-soft bg-input px-2 py-1 text-xs text-text outline-none focus:border-accent"
          >
            {scene.mode === 'image_only' ? <option value="image_only">Somente imagem</option> : <>
              <option value="direct_video">Vídeo direto</option>
              <option value="image_then_animate">Imagem + animar</option>
              <option value="approved_animate">Animar imagem já aprovada</option>
            </>}
          </select>

          {(() => {
            const sceneModels = resolveModelsForMode(capabilities, scene.mode)
            const activeModel =
              scene.mode === 'image_only' ? scene.settings.imageModel : scene.settings.videoModel
            return (
              <select
                aria-label={`Modelo da cena ${scene.sceneNumber}`}
                value={activeModel ?? ''}
                onChange={(e) => {
                  const val = e.target.value || null
                  void onUpdateScene(scene.id, {
                    settings: {
                      ...scene.settings,
                      ...(scene.mode === 'image_only' ? { imageModel: val } : { videoModel: val }),
                    },
                  })
                }}
                className="rounded-lg border border-border-soft bg-input px-2 py-1 text-xs text-text outline-none focus:border-accent"
              >
                <option value="">Padrão do provedor</option>
                {activeModel && !sceneModels.some((m) => m.id === activeModel) && (
                  <option value={activeModel}>{activeModel}</option>
                )}
                {sceneModels.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
            )
          })()}

          {scene.mode !== 'direct_video' && !scene.useApprovedImageId && (
            <select
              aria-label={`Versões da cena ${scene.sceneNumber}`}
              value={Math.min(maxVariants, Math.max(1, scene.settings.imageVariants || 1))}
              disabled={maxVariants <= 1}
              onChange={(e) =>
                void onUpdateScene(scene.id, {
                  settings: {
                    ...scene.settings,
                    imageVariants: Number(e.target.value) || 1,
                  },
                })
              }
              className="rounded-lg border border-border-soft bg-input px-2 py-1 text-xs text-text outline-none disabled:opacity-50"
            >
              {Array.from({ length: maxVariants }, (_, i) => i + 1).map((v) => (
                <option key={v} value={v}>
                  {v}x
                </option>
              ))}
            </select>
          )}

          <button
            type="button"
            disabled={Boolean(scene.useApprovedImageId) || ['queued', 'generating_image', 'generating_video'].includes(scene.status)}
            aria-label={`Escolher referências da cena ${scene.sceneNumber}`}
            title={scoped.effective.length ? scoped.effective.map(ref => ref.item.name).join(', ') : 'Nenhuma referência'}
            onClick={() => onPickSceneRef(scene.id)}
            className="rounded-lg border border-border-soft bg-elevated px-2 py-1 text-xs text-muted hover:text-text disabled:opacity-40"
          >
            {scoped.effective.length === 0 ? 'Sem referências' : `Referências (${scoped.effective.length})`}
          </button>

          <span
            className={cn(
              'inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-medium',
              statusInfo.badgeClass,
            )}
          >
            <span className={cn('h-1.5 w-1.5 rounded-full', statusInfo.dotClass)} />
            {statusInfo.label}
          </span>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => void onMoveScene(scene.id, -1)}
            className="rounded p-1 text-muted hover:bg-hover hover:text-text"
            title="Subir cena"
          >
            <ArrowUp className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => void onMoveScene(scene.id, 1)}
            className="rounded p-1 text-muted hover:bg-hover hover:text-text"
            title="Descer cena"
          >
            <ArrowDown className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => void onDuplicateScene(scene.id)}
            className="rounded p-1 text-muted hover:bg-hover hover:text-text"
            title="Duplicar cena"
          >
            <Copy className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => void onTrashScene(scene.id)}
            className="rounded p-1 text-muted hover:bg-danger/12 hover:text-danger"
            title="Mover para lixeira"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-2.5 md:grid-cols-[minmax(0,1fr)_176px]">
        <div className="space-y-2">
          {scene.mode === 'direct_video' ? (
            <textarea
              value={vidDraft}
              onChange={(e) => setVidDraft(e.target.value)}
              onBlur={() => {
                if (vidDraft !== scene.videoPrompt) {
                  void onUpdateScene(scene.id, { videoPrompt: vidDraft })
                }
              }}
              rows={2}
              placeholder="Prompt de vídeo direto…"
              className="w-full resize-y rounded-lg border border-border-soft bg-input px-2.5 py-1.5 text-xs text-text placeholder:text-muted-2 focus:border-accent/60 focus:outline-none"
            />
          ) : scene.mode === 'image_only' ? (
            <textarea
              value={imgDraft}
              onChange={(e) => setImgDraft(e.target.value)}
              onBlur={() => {
                if (imgDraft !== scene.imagePrompt) {
                  void onUpdateScene(scene.id, { imagePrompt: imgDraft })
                }
              }}
              rows={2}
              placeholder="Prompt da imagem…"
              className="w-full resize-y rounded-lg border border-border-soft bg-input px-2.5 py-1.5 text-xs text-text placeholder:text-muted-2 focus:border-accent/60 focus:outline-none"
            />
          ) : (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <div>
                {scene.useApprovedImageId ? (
                  <div className="flex h-[54px] items-center justify-between gap-2 rounded-lg border border-accent/35 bg-accent/10 px-2.5 text-xs text-accent">
                    <span className="truncate">
                      <Sparkles className="mr-1 inline h-3 w-3" />
                      {approvedOrigin?.name || 'Imagem aprovada'}
                    </span>
                    <button
                      type="button"
                      onClick={() => onPickApprovedImage(scene.id)}
                      className="shrink-0 underline"
                    >
                      Trocar
                    </button>
                  </div>
                ) : (
                  <textarea
                    value={imgDraft}
                    onChange={(e) => setImgDraft(e.target.value)}
                    onBlur={() => {
                      if (imgDraft !== scene.imagePrompt) {
                        void onUpdateScene(scene.id, { imagePrompt: imgDraft })
                      }
                    }}
                    rows={2}
                    placeholder="1. Prompt da imagem…"
                    className="w-full resize-y rounded-lg border border-border-soft bg-input px-2.5 py-1.5 text-xs text-text placeholder:text-muted-2 focus:border-accent/60 focus:outline-none"
                  />
                )}
              </div>
              <textarea
                value={motDraft}
                onChange={(e) => setMotDraft(e.target.value)}
                onBlur={() => {
                  if (motDraft !== scene.motionPrompt) {
                    void onUpdateScene(scene.id, { motionPrompt: motDraft })
                  }
                }}
                rows={2}
                placeholder="2. Prompt de movimento…"
                className="w-full resize-y rounded-lg border border-border-soft bg-input px-2.5 py-1.5 text-xs text-text placeholder:text-muted-2 focus:border-accent/60 focus:outline-none"
              />
            </div>
          )}
        </div>

        {/* Mini previews */}
        <div className="grid grid-cols-2 gap-1.5">
          <div className="flex aspect-video items-center justify-center overflow-hidden rounded-lg border border-border-soft bg-cinema-stage">
            {approvedOrigin && atlasFlowMediaUrl(approvedOrigin.localPath, 360) ? (
              <img
                src={atlasFlowMediaUrl(approvedOrigin.localPath, 360)!}
                alt="Frame aprovado"
                loading="lazy"
                decoding="async"
                className="h-full w-full object-cover"
              />
            ) : firstImg && atlasFlowMediaUrl(firstImg.filePath, 360) ? (
              <img
                src={atlasFlowMediaUrl(firstImg.filePath, 360)!}
                alt={`Cena ${scene.sceneNumber}`}
                loading="lazy"
                decoding="async"
                className="h-full w-full object-cover"
              />
            ) : (
              <span className="text-xs text-muted-2">Img</span>
            )}
          </div>
          <div className="flex aspect-video items-center justify-center overflow-hidden rounded-lg border border-border-soft bg-cinema-stage">
            {firstVid ? (
              <span className="text-xs font-medium text-accent">v{firstVid.version}</span>
            ) : (
              <span className="text-xs text-muted-2">Víd</span>
            )}
          </div>
        </div>
      </div>
    </div>
  )
})

export function BatchEditor({
  open,
  surfaceTab,
  batch,
  projectImages,
  capabilities,
  onClose,
  onImportEntries,
  onAddEmptyScene,
  onUpdateScene,
  onChangeDefaultSettings,
  onApplySettingsToPending,
  onMoveScene,
  onDuplicateScene,
  onTrashScene,
  onStartBatch,
  onPauseBatch,
  onResumeBatch,
  onCancelPending,
  onRetryFailed,
  onPickApprovedImage,
  onPickSceneRef,
  onPickBatchRefs,
}: {
  open: boolean
  surfaceTab: 'images' | 'videos'
  batch: FlowVideoBatch | null
  projectImages: FlowProjectImageItem[]
  capabilities: FlowProviderCapabilities | null
  onClose: () => void
  onImportEntries: (
    entries: ReturnType<typeof parseVideoBatchPrompts>,
    replaceExisting: boolean,
  ) => Promise<void>
  onAddEmptyScene: (mode: FlowVideoSceneMode) => Promise<void>
  onUpdateScene: (sceneId: string, patch: Record<string, unknown>) => Promise<void>
  onChangeDefaultSettings?: (
    patch: Partial<import('@shared/flowVideo').FlowVideoGenerationSettings>,
  ) => Promise<void>
  onApplySettingsToPending?: (
    settings: import('@shared/flowVideo').FlowVideoGenerationSettings,
  ) => Promise<void>
  onMoveScene: (sceneId: string, dir: -1 | 1) => Promise<void>
  onDuplicateScene: (sceneId: string) => Promise<void>
  onTrashScene: (sceneId: string) => Promise<void>
  onStartBatch: () => void
  onPauseBatch: () => Promise<void>
  onResumeBatch: () => Promise<void>
  onCancelPending: () => Promise<void>
  onRetryFailed: () => void
  onPickApprovedImage: (sceneId: string) => void
  onPickSceneRef: (sceneId: string) => void
  onPickBatchRefs: () => void
}) {
  const api = getAtlasApi()
  const { push, pushError } = useToast()

  const [pasteText, setPasteText] = useState('')
  const [replaceExisting, setReplaceExisting] = useState(false)
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false)
  const [visibleSceneRows, setVisibleSceneRows] = useState(30)

  useEffect(() => {
    if (open) { setVisibleSceneRows(30); setReplaceExisting(false) }
  }, [open, batch?.id, surfaceTab])

  const defaultImportMode: FlowVideoSceneMode = useMemo(() => {
    if (surfaceTab === 'images') return 'image_only'
    if (batch?.mode === 'image_then_animate') return 'image_then_animate'
    return 'direct_video'
  }, [surfaceTab, batch?.mode])

  const parsedPreview = useMemo(
    () => parseVideoBatchPrompts(pasteText, defaultImportMode),
    [pasteText, defaultImportMode],
  )

  if (!open || !batch) return null

  const scenes = flowSurfaceScenes(batch.scenes, surfaceTab)
  const startIds = getFlowBulkSceneIds(batch, surfaceTab)
  const hasActive = scenes.some(s => ['queued', 'generating_image', 'generating_video'].includes(s.status))
  const hasPaused = scenes.some(s => s.status === 'paused' || (batch.status === 'paused' && s.status === 'queued'))
  const maxVariants = resolveMaxVariantsForModel(capabilities, batch.defaultSettings.imageModel)
  const failedCount = scenes.filter((s) => s.status === 'failed').length
  const hasCancellable = scenes.some(
    (s) =>
      s.status === 'queued' ||
      s.status === 'paused' ||
      (capabilities?.supportsCancelJob &&
        !capabilities?.supportsQueuedCancelOnly &&
        (s.status === 'generating_image' || s.status === 'generating_video')),
  )

  function attemptClose() {
    if (pasteText.trim()) {
      setConfirmDiscardOpen(true)
      return
    }
    onClose()
  }

  async function handleImportPaste() {
    if (parsedPreview.length === 0) {
      push('Nenhum prompt válido reconhecido no texto.', 'error')
      return
    }
    try {
      if (parsedPreview.some(entry => entry.mode && !flowSceneMatchesSurface(entry.mode, surfaceTab))) throw new Error('O texto contém cenas de outra aba. Importe somente cenas de ' + (surfaceTab === 'images' ? 'imagens.' : 'vídeo.'))
      await onImportEntries(parsedPreview, replaceExisting)
      setPasteText('')
    } catch (error) { pushError(error, 'Falha ao importar cenas.') }
  }

  async function handleImportFile() {
    try {
      const doc = await api.dialog.selectTextDocument({
        title: 'Importar prompts em lote (.txt, .md, .json)',
        projectId: batch?.projectId,
      })
      if (!doc) return
      const entries = parseVideoBatchPrompts(doc.text, defaultImportMode)
      if (entries.length === 0) {
        setPasteText(doc.text)
        push(`${doc.fileName}: nenhum bloco reconhecido automaticamente; revise no editor.`, 'error')
        return
      }
      if (entries.some(entry => entry.mode && !flowSceneMatchesSurface(entry.mode, surfaceTab))) throw new Error('O arquivo contém cenas de outra aba. Importe somente cenas de ' + (surfaceTab === 'images' ? 'imagens.' : 'vídeo.'))
      await onImportEntries(entries, replaceExisting)
    } catch (error) {
      pushError(error, 'Falha ao importar arquivo.')
    }
  }

  return (
    <div className="fixed inset-0 z-[95] flex justify-end bg-overlay/75">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Editor em lote"
        className="flex h-full w-full max-w-5xl flex-col border-l border-border bg-surface shadow-modal"
      >
        {/* Header */}
        <header className="flex shrink-0 items-center justify-between gap-3 border-b border-border-soft px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-accent/25 bg-accent/12 text-accent">
              <Layers className="h-4 w-4" />
            </div>
            <div>
              <h2 className="font-display text-lg leading-tight text-ivory">
                Modo lote · {surfaceTab === 'images' ? 'Imagens' : 'Vídeos / B-roll'} ({scenes.length} cenas)
              </h2>
              <p className="text-xs text-muted">
                Cole 30, 50 ou 100 cenas, ajuste modo individual, referências e acompanhe a fila.
              </p>
            </div>
          </div>

          <button
            type="button"
            aria-label="Fechar editor em lote"
            onClick={attemptClose}
            className="rounded-lg p-1.5 text-muted hover:bg-hover hover:text-text"
          >
            <X className="h-4 w-4" />
          </button>
        </header>

        {/* Body */}
        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-5">
          {/* Structured paste/import zone */}
          <section className="space-y-3 rounded-xl border border-border-soft bg-card p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-ivory">
                Importação rápida (linha em branco, lista numerada, roteiro CENA 01 ou JSON)
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  icon={<FileUp className="h-3.5 w-3.5" />}
                  onClick={() => void handleImportFile()}
                  className="h-8 px-3 text-xs"
                >
                  Arquivo TXT / JSON
                </Button>
                <label className="inline-flex items-center gap-1.5 text-xs text-muted">
                  <input
                    type="checkbox"
                    checked={replaceExisting}
                    onChange={(e) => setReplaceExisting(e.target.checked)}
                    className="accent-accent"
                  />
                  Substituir apenas {surfaceTab === 'images' ? 'imagens' : 'vídeos'} desta aba
                </label>
              </div>
            </div>

            <textarea
              value={pasteText}
              onChange={(e) => setPasteText(e.target.value)}
              rows={5}
              spellCheck={false}
              placeholder={
                '1- [cantor] cantando sob luz azul em [cenario]\n\n2- IMAGEM: [banda] no palco com [microfone]\nMOVIMENTO: Câmera aproxima lentamente\n\n(Suporta 30, 50, 100+ cenas de uma vez)'
              }
              className="w-full resize-y rounded-lg border border-border-soft bg-input px-3 py-2 font-mono text-xs leading-relaxed text-text placeholder:text-muted-2 focus:border-accent/60 focus:outline-none"
            />

            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs text-muted">
                {parsedPreview.length > 0
                  ? `${parsedPreview.length} cena(s) reconhecida(s) prontas para importar`
                  : 'Cole os prompts acima para converter em cenas estruturadas'}
              </span>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  icon={<Plus className="h-3.5 w-3.5" />}
                  onClick={() => void onAddEmptyScene(defaultImportMode)}
                  className="h-8 px-3 text-xs"
                >
                  + Cena vazia
                </Button>
                <Button
                  type="button"
                  variant="primary"
                  disabled={parsedPreview.length === 0}
                  onClick={() => void handleImportPaste()}
                  className="h-8 px-3.5 text-xs"
                >
                  Adicionar {parsedPreview.length > 0 ? `(${parsedPreview.length})` : ''}
                </Button>
              </div>
            </div>
          </section>

          {/* Batch Default Settings Bar */}
          {onChangeDefaultSettings && (
            <section className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border-soft bg-card px-4 py-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-semibold text-muted">Padrão do lote:</span>
                <ModelOptions
                  compact
                  mode={defaultImportMode}
                  capabilities={capabilities}
                  settings={batch.defaultSettings}
                  onChange={(patch) => void onChangeDefaultSettings(patch)}
                />
              </div>
              {onApplySettingsToPending &&
                scenes.some(
                  (s) => s.status === 'draft' || s.status === 'failed' || s.status === 'cancelled',
                ) && (
                  <button
                    type="button"
                    onClick={() => void onApplySettingsToPending(batch.defaultSettings)}
                    className="rounded-lg border border-accent/35 bg-accent/10 px-2.5 py-1 text-xs font-medium text-accent transition hover:bg-accent/20"
                  >
                    Aplicar às pendentes
                  </button>
                )}
            </section>
          )}

          {surfaceTab === 'videos' && (
            <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border-soft bg-card px-4 py-3">
              <div>
                <p className="text-sm font-semibold text-text">Referências para todos os vídeos</p>
                <p className="mt-1 text-xs text-muted">{batch.batchRefOverrides.includeIds.length ? `${batch.batchRefOverrides.includeIds.length} referência(s) do lote · ` : 'Sem referências comuns · '}Tags como [cantor] e [cenário] são adicionadas por cena automaticamente.</p>
              </div>
              <Button type="button" variant="secondary" onClick={onPickBatchRefs}>Selecionar referências do lote</Button>
            </section>
          )}

          {/* Structured scenes list */}
          <section className="space-y-2.5">
            {surfaceTab === 'videos' && scenes.length > 0 && (
              <p className="text-xs text-muted">Clique em Referências para substituir a seleção comum de uma cena. Para não usar referências, deixe a seleção vazia e não inclua tags no prompt.</p>
            )}
            {scenes.length === 0 ? (
              <div className="rounded-xl border border-dashed border-border bg-card/60 p-10 text-center text-xs text-muted">
                {surfaceTab === 'videos' ? 'Nenhum B-roll neste lote. Cole seus prompts de vídeo ou adicione uma cena vazia.' : 'Nenhuma imagem neste lote. Cole seus prompts ou adicione uma cena vazia.'}
              </div>
            ) : (
              <>
                {scenes.slice(0, visibleSceneRows).map((scene) => (
                  <BatchSceneRow
                    key={scene.id}
                    scene={scene}
                    batch={batch}
                    capabilities={capabilities}
                    projectImages={projectImages}
                    maxVariants={maxVariants}
                    onUpdateScene={onUpdateScene}
                    onMoveScene={onMoveScene}
                    onDuplicateScene={onDuplicateScene}
                    onTrashScene={onTrashScene}
                    onPickApprovedImage={onPickApprovedImage}
                    onPickSceneRef={onPickSceneRef}
                  />
                ))}
                {visibleSceneRows < scenes.length && (
                  <div className="flex justify-center pt-2">
                    <button
                      type="button"
                      onClick={() => setVisibleSceneRows((n) => Math.min(scenes.length, n + 40))}
                      className="rounded-lg border border-border-soft bg-card px-4 py-2 text-xs font-medium text-muted hover:border-border-strong hover:text-text"
                    >
                      Mostrar mais cenas ({scenes.length - visibleSceneRows} restantes)
                    </button>
                  </div>
                )}
              </>
            )}
          </section>
        </div>

        {/* Footer Queue Bar */}
        <footer className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-border-soft bg-topbar px-5 py-3.5">
          <div className="text-xs text-muted">
            Ordem padrão: <strong className="text-text">Cena 01 → Cena 02 → …</strong>
            {capabilities?.supportsQueuedCancelOnly && (
              <span className="ml-2 text-xs text-muted-2">
                · Cancelar fila remove apenas itens ainda não iniciados
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {failedCount > 0 && (
              <Button
                type="button"
                variant="secondary"
                icon={<RotateCcw className="h-3.5 w-3.5" />}
                onClick={onRetryFailed}
                className="h-9 px-3 text-xs"
              >
                Regenerar falhas ({failedCount})
              </Button>
            )}

            <Button
              type="button"
              variant="secondary"
              icon={<Square className="h-3.5 w-3.5" />}
              disabled={!hasCancellable}
              onClick={() => void onCancelPending()}
              className="h-9 px-3 text-xs"
              title={
                capabilities?.supportsQueuedCancelOnly
                  ? 'Cancela apenas cenas na fila/pausadas (job em execução no FlowPilot continua até concluir)'
                  : 'Cancelar fila'
              }
            >
              Cancelar fila
            </Button>

            {hasActive && batch.status !== 'paused' ? (
              <Button
                type="button"
                variant="secondary"
                icon={<Pause className="h-3.5 w-3.5" />}
                onClick={() => void onPauseBatch()}
                className="h-9 px-4 text-xs"
              >
                Pausar fila
              </Button>
            ) : hasPaused ? (
              <Button
                type="button"
                variant="primary"
                icon={<Play className="h-3.5 w-3.5" />}
                onClick={() => void onResumeBatch()}
                className="h-9 px-4 text-xs"
              >
                Retomar fila
              </Button>
            ) : (
              <Button
                type="button"
                variant="primary"
                icon={<Play className="h-3.5 w-3.5" />}
                disabled={startIds.length === 0}
                onClick={onStartBatch}
                className="h-9 px-4 text-xs font-semibold"
              >
                Iniciar {surfaceTab === 'images' ? 'imagens' : 'vídeos'} ({startIds.length})
              </Button>
            )}
          </div>
        </footer>
      </div>

      <ConfirmDialog
        open={confirmDiscardOpen}
        title="Texto não importado"
        message="Você colou prompts no campo de importação que ainda não foram adicionados às cenas. Deseja descartar e fechar o Modo Lote?"
        confirmLabel="Descartar e fechar"
        tone="warning"
        onConfirm={() => {
          setPasteText('')
          setConfirmDiscardOpen(false)
          onClose()
        }}
        onClose={() => setConfirmDiscardOpen(false)}
      />
    </div>
  )
}
