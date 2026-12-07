import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { Check, Crop, Eye, EyeOff, Loader2, Scissors, X } from 'lucide-react'
import type {
  ArtistBandMember,
  CharacterSheetSemanticCategory,
  ExtractedSheetCropItem,
  NormalizedSheetCropBox,
} from '@shared/aiStudio/types'
import {
  CHARACTER_SHEET_SEMANTIC_CATALOG,
  getSemanticCategoryMeta,
} from '@shared/aiStudio/characterSheetSemanticAnalyzer'
import { Button } from '../Button'
import { Input } from '../Input'
import { Select } from '../Select'
import { toLocalAtlasMediaUrl } from './AiStudioMediaPreview'

type DragMode = 'draw' | 'move' | 'nw' | 'ne' | 'sw' | 'se' | null

interface ManualSheetCropModalProps {
  open: boolean
  sheetRole: 'character_sheet' | 'band_sheet'
  sourcePath: string | null
  sourceWidth?: number
  sourceHeight?: number
  existingCrops: ExtractedSheetCropItem[]
  bandMembers?: ArtistBandMember[]
  initialEditCrop?: ExtractedSheetCropItem | null
  saving?: boolean
  onSave: (payload: {
    cropBox: NormalizedSheetCropBox
    semanticCategory: CharacterSheetSemanticCategory
    label: string
    replaceCropId?: string | null
    memberId?: string | null
  }) => Promise<void>
  onClose: () => void
}

const DEFAULT_BOX: NormalizedSheetCropBox = { x: 0.1, y: 0.1, width: 0.25, height: 0.25 }

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v))
}

export function ManualSheetCropModal({
  open,
  sheetRole,
  sourcePath,
  sourceWidth,
  sourceHeight,
  existingCrops,
  bandMembers = [],
  initialEditCrop = null,
  saving = false,
  onSave,
  onClose,
}: ManualSheetCropModalProps) {
  const categoryOptions = CHARACTER_SHEET_SEMANTIC_CATALOG.filter((item) =>
    sheetRole === 'band_sheet' ? item.group === 'band' : item.group !== 'band',
  )

  const defaultCat: CharacterSheetSemanticCategory =
    sheetRole === 'band_sheet' ? 'musician_face' : 'face_front'

  const [box, setBox] = useState<NormalizedSheetCropBox>(initialEditCrop?.cropBox ?? DEFAULT_BOX)
  const [category, setCategory] = useState<CharacterSheetSemanticCategory>(
    initialEditCrop?.semanticCategory ?? defaultCat,
  )
  const [label, setLabel] = useState<string>(
    initialEditCrop?.label ?? getSemanticCategoryMeta(defaultCat).label,
  )
  const [labelTouched, setLabelTouched] = useState<boolean>(Boolean(initialEditCrop))
  const [memberId, setMemberId] = useState<string>(initialEditCrop?.memberId ?? '')
  const [replaceCropId, setReplaceCropId] = useState<string | null>(initialEditCrop?.id ?? null)
  const [showExistingOverlay, setShowExistingOverlay] = useState(true)
  const [naturalSize, setNaturalSize] = useState<{ w: number; h: number }>({
    w: sourceWidth || 1920,
    h: sourceHeight || 1080,
  })

  const containerRef = useRef<HTMLDivElement | null>(null)
  const dragStateRef = useRef<{
    mode: DragMode
    startX: number
    startY: number
    origBox: NormalizedSheetCropBox
  } | null>(null)

  useEffect(() => {
    if (!open) return
    const nextCat = initialEditCrop?.semanticCategory ?? defaultCat
    setBox(initialEditCrop?.cropBox ?? DEFAULT_BOX)
    setCategory(nextCat)
    setLabel(initialEditCrop?.label ?? getSemanticCategoryMeta(nextCat).label)
    setLabelTouched(Boolean(initialEditCrop))
    setMemberId(initialEditCrop?.memberId ?? '')
    setReplaceCropId(initialEditCrop?.id ?? null)
    if (sourceWidth && sourceHeight) {
      setNaturalSize({ w: sourceWidth, h: sourceHeight })
    }
  }, [open, initialEditCrop, defaultCat, sourceWidth, sourceHeight])

  if (!open || !sourcePath) return null

  const origW = sourceWidth || naturalSize.w
  const origH = sourceHeight || naturalSize.h
  const pxX = Math.round(box.x * origW)
  const pxY = Math.round(box.y * origH)
  const pxW = Math.max(1, Math.round(box.width * origW))
  const pxH = Math.max(1, Math.round(box.height * origH))

  function getRelativeCoords(clientX: number, clientY: number): { nx: number; ny: number } {
    const el = containerRef.current
    if (!el) return { nx: 0, ny: 0 }
    const rect = el.getBoundingClientRect()
    return {
      nx: clamp01((clientX - rect.left) / Math.max(1, rect.width)),
      ny: clamp01((clientY - rect.top) / Math.max(1, rect.height)),
    }
  }

  function startDrag(e: ReactPointerEvent, mode: DragMode) {
    e.preventDefault()
    e.stopPropagation()
    const { nx, ny } = getRelativeCoords(e.clientX, e.clientY)
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    dragStateRef.current = {
      mode,
      startX: nx,
      startY: ny,
      origBox: mode === 'draw' ? { x: nx, y: ny, width: 0.01, height: 0.01 } : { ...box },
    }
    if (mode === 'draw') {
      setBox({ x: nx, y: ny, width: 0.01, height: 0.01 })
    }
  }

  function onPointerMove(e: ReactPointerEvent) {
    const drag = dragStateRef.current
    if (!drag) return
    const { nx, ny } = getRelativeCoords(e.clientX, e.clientY)
    const minSize = 0.018

    if (drag.mode === 'draw') {
      const x0 = Math.min(drag.startX, nx)
      const y0 = Math.min(drag.startY, ny)
      const x1 = Math.max(drag.startX, nx)
      const y1 = Math.max(drag.startY, ny)
      setBox({
        x: clamp01(x0),
        y: clamp01(y0),
        width: Math.max(minSize, clamp01(x1 - x0)),
        height: Math.max(minSize, clamp01(y1 - y0)),
      })
      return
    }

    const dx = nx - drag.startX
    const dy = ny - drag.startY
    const o = drag.origBox

    if (drag.mode === 'move') {
      const nextX = Math.max(0, Math.min(1 - o.width, o.x + dx))
      const nextY = Math.max(0, Math.min(1 - o.height, o.y + dy))
      setBox({ ...o, x: nextX, y: nextY })
      return
    }

    let left = o.x
    let top = o.y
    let right = o.x + o.width
    let bottom = o.y + o.height

    if (drag.mode === 'nw' || drag.mode === 'sw') left = Math.max(0, Math.min(right - minSize, o.x + dx))
    if (drag.mode === 'ne' || drag.mode === 'se') right = Math.min(1, Math.max(left + minSize, right + dx))
    if (drag.mode === 'nw' || drag.mode === 'ne') top = Math.max(0, Math.min(bottom - minSize, o.y + dy))
    if (drag.mode === 'sw' || drag.mode === 'se') bottom = Math.min(1, Math.max(top + minSize, bottom + dy))

    setBox({
      x: left,
      y: top,
      width: Math.max(minSize, right - left),
      height: Math.max(minSize, bottom - top),
    })
  }

  function endDrag() {
    dragStateRef.current = null
  }

  function handleCategoryChange(nextCat: CharacterSheetSemanticCategory) {
    setCategory(nextCat)
    if (!labelTouched) {
      setLabel(getSemanticCategoryMeta(nextCat).label)
    }
  }

  function loadExistingForEdit(crop: ExtractedSheetCropItem) {
    setReplaceCropId(crop.id)
    setBox(crop.cropBox)
    const nextCat = crop.semanticCategory ?? defaultCat
    setCategory(nextCat)
    setLabel(crop.label)
    setLabelTouched(true)
    setMemberId(crop.memberId ?? '')
  }

  async function handleConfirm() {
    await onSave({
      cropBox: {
        x: Number(box.x.toFixed(5)),
        y: Number(box.y.toFixed(5)),
        width: Number(box.width.toFixed(5)),
        height: Number(box.height.toFixed(5)),
      },
      semanticCategory: category,
      label: label.trim() || getSemanticCategoryMeta(category).label,
      replaceCropId,
      memberId: memberId || null,
    })
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-overlay/90 p-4">
      <div className="flex max-h-[94vh] w-full max-w-[1440px] flex-col overflow-hidden rounded-xl border border-border-strong bg-surface shadow-modal">
        {/* Cabeçalho */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border-soft bg-topbar/80 px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-accent/30 bg-accent/12 text-accent">
              <Crop className="h-4 w-4" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-ivory">
                Seleção e Recorte Manual —{' '}
                {sheetRole === 'character_sheet' ? 'CharacterSheet' : 'BandSheet'}
              </h3>
              <p className="text-xs text-muted">
                Clique e arraste sobre a prancha para selecionar apenas o elemento desejado (sem legendas nem quadros vizinhos). A prancha original permanece 100% intocada.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              className="h-8 px-2.5 text-xs"
              icon={showExistingOverlay ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
              onClick={() => setShowExistingOverlay((v) => !v)}
            >
              {showExistingOverlay ? 'Ocultar recortes existentes' : 'Mostrar recortes existentes'}
            </Button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-muted transition-colors hover:bg-hover hover:text-text"
              title="Fechar"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Corpo */}
        <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-12">
          {/* Área interativa da imagem */}
          <div className="flex items-center justify-center overflow-auto bg-cinema-stage p-4 lg:col-span-8">
            <div
              ref={containerRef}
              className="relative inline-block max-h-[76vh] cursor-crosshair select-none overflow-hidden rounded-lg border border-border-soft"
              onPointerDown={(e) => startDrag(e, 'draw')}
              onPointerMove={onPointerMove}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
            >
              <img
                src={toLocalAtlasMediaUrl(sourcePath, 1080)}
                alt="Prancha oficial para recorte manual"
                draggable={false}
                className="block max-h-[76vh] w-auto max-w-full select-none"
                onLoad={(e) => {
                  const img = e.currentTarget
                  if (!sourceWidth && img.naturalWidth > 0) {
                    setNaturalSize({ w: img.naturalWidth, h: img.naturalHeight })
                  }
                }}
              />

              {/* Overlay dos recortes existentes (clicáveis para ajuste rápido!) */}
              {showExistingOverlay
                ? existingCrops.map((crop) => {
                    const isEditingThis = replaceCropId === crop.id
                    return (
                      <div
                        key={crop.id}
                        title={`Clique para ajustar: ${crop.label}`}
                        onPointerDown={(e) => {
                          e.stopPropagation()
                          loadExistingForEdit(crop)
                        }}
                        style={{
                          left: `${crop.cropBox.x * 100}%`,
                          top: `${crop.cropBox.y * 100}%`,
                          width: `${crop.cropBox.width * 100}%`,
                          height: `${crop.cropBox.height * 100}%`,
                        }}
                        className={`absolute cursor-pointer border border-dashed transition ${
                          isEditingThis
                            ? 'border-gold bg-gold/12'
                            : 'border-info/60 bg-info/8 hover:border-info hover:bg-info/15'
                        }`}
                      >
                        <span className="pointer-events-none absolute left-1 top-1 max-w-full truncate rounded bg-bg/85 px-1.5 py-0.5 text-xs font-medium text-ivory">
                          {crop.label}
                        </span>
                      </div>
                    )
                  })
                : null}

              {/* Caixa de seleção ativa */}
              <div
                style={{
                  left: `${box.x * 100}%`,
                  top: `${box.y * 100}%`,
                  width: `${box.width * 100}%`,
                  height: `${box.height * 100}%`,
                  boxShadow: '0 0 0 9999px rgba(0, 0, 0, 0.56)',
                }}
                onPointerDown={(e) => startDrag(e, 'move')}
                className="absolute cursor-move border-2 border-accent bg-accent/10"
              >
                {/* Etiqueta de dimensões em tempo real */}
                <div className="pointer-events-none absolute -top-7 left-0 whitespace-nowrap rounded bg-accent px-2 py-0.5 text-xs font-semibold tabular-nums text-on-accent shadow-sm">
                  {pxW}×{pxH}px ({pxX}, {pxY})
                </div>

                {/* Alças de redimensionamento nos 4 cantos */}
                {(
                  [
                    { mode: 'nw' as const, cls: '-left-1.5 -top-1.5 cursor-nwse-resize' },
                    { mode: 'ne' as const, cls: '-right-1.5 -top-1.5 cursor-nesw-resize' },
                    { mode: 'sw' as const, cls: '-bottom-1.5 -left-1.5 cursor-nesw-resize' },
                    { mode: 'se' as const, cls: '-bottom-1.5 -right-1.5 cursor-nwse-resize' },
                  ] as const
                ).map((h) => (
                  <div
                    key={h.mode}
                    onPointerDown={(e) => startDrag(e, h.mode)}
                    className={`absolute h-3 w-3 rounded-sm border border-bg bg-accent ${h.cls}`}
                  />
                ))}
              </div>
            </div>
          </div>

          {/* Painel lateral de metadados semânticos e confirmação */}
          <div className="flex flex-col gap-4 overflow-y-auto border-t border-border-soft bg-card p-5 lg:col-span-4 lg:border-l lg:border-t-0">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-[0.08em] text-muted">
                {replaceCropId ? 'Ajustando recorte existente' : 'Novo recorte manual'}
              </span>
              {replaceCropId ? (
                <button
                  type="button"
                  onClick={() => {
                    setReplaceCropId(null)
                    setLabelTouched(false)
                    setLabel(getSemanticCategoryMeta(category).label)
                  }}
                  className="text-xs font-medium text-accent hover:underline"
                >
                  Criar como novo recorte
                </button>
              ) : null}
            </div>

            <Select
              label="Categoria semântica da região"
              value={category}
              onChange={(e) =>
                handleCategoryChange(e.target.value as CharacterSheetSemanticCategory)
              }
              options={categoryOptions.map((c) => ({
                value: c.category,
                label: c.label,
              }))}
            />

            <Input
              label="Rótulo do recorte"
              value={label}
              onChange={(e) => {
                setLabelTouched(true)
                setLabel(e.target.value)
              }}
              placeholder="Ex.: Rosto Frontal, Tatuagem Braço Direito..."
            />

            {sheetRole === 'band_sheet' && bandMembers.length > 0 ? (
              <Select
                label="Vincular ao integrante (opcional)"
                value={memberId}
                onChange={(e) => setMemberId(e.target.value)}
                options={[
                  { value: '', label: 'Nenhum integrante específico' },
                  ...bandMembers.map((m) => ({
                    value: m.id,
                    label: `${m.name} (${m.musicalRole || m.instrument})`,
                  })),
                ]}
              />
            ) : null}

            {/* Coordenadas numéricas para ajuste fino */}
            <div className="space-y-2 rounded-lg border border-border-soft bg-elevated p-3.5">
              <div className="flex items-center justify-between text-xs font-medium text-muted">
                <span>Dimensão real extraída (sem perda)</span>
                <span className="font-mono tabular-nums text-text">
                  {pxW} × {pxH} px
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2 text-xs">
                <label className="space-y-1 text-muted">
                  <span>X (%)</span>
                  <input
                    type="number"
                    min={0}
                    max={98}
                    step={0.5}
                    value={Number((box.x * 100).toFixed(1))}
                    onChange={(e) => {
                      const v = clamp01(Number(e.target.value) / 100)
                      setBox((prev) => ({
                        ...prev,
                        x: v,
                        width: Math.min(prev.width, Math.max(0.02, 1 - v)),
                      }))
                    }}
                    className="h-8 w-full rounded-lg border border-border bg-surface px-2 text-xs text-text"
                  />
                </label>
                <label className="space-y-1 text-muted">
                  <span>Y (%)</span>
                  <input
                    type="number"
                    min={0}
                    max={98}
                    step={0.5}
                    value={Number((box.y * 100).toFixed(1))}
                    onChange={(e) => {
                      const v = clamp01(Number(e.target.value) / 100)
                      setBox((prev) => ({
                        ...prev,
                        y: v,
                        height: Math.min(prev.height, Math.max(0.02, 1 - v)),
                      }))
                    }}
                    className="h-8 w-full rounded-lg border border-border bg-surface px-2 text-xs text-text"
                  />
                </label>
                <label className="space-y-1 text-muted">
                  <span>Largura (%)</span>
                  <input
                    type="number"
                    min={2}
                    max={100}
                    step={0.5}
                    value={Number((box.width * 100).toFixed(1))}
                    onChange={(e) => {
                      const v = Math.max(0.02, Math.min(1 - box.x, Number(e.target.value) / 100))
                      setBox((prev) => ({ ...prev, width: v }))
                    }}
                    className="h-8 w-full rounded-lg border border-border bg-surface px-2 text-xs text-text"
                  />
                </label>
                <label className="space-y-1 text-muted">
                  <span>Altura (%)</span>
                  <input
                    type="number"
                    min={2}
                    max={100}
                    step={0.5}
                    value={Number((box.height * 100).toFixed(1))}
                    onChange={(e) => {
                      const v = Math.max(0.02, Math.min(1 - box.y, Number(e.target.value) / 100))
                      setBox((prev) => ({ ...prev, height: v }))
                    }}
                    className="h-8 w-full rounded-lg border border-border bg-surface px-2 text-xs text-text"
                  />
                </label>
              </div>
            </div>

            <div className="rounded-lg border border-success/25 bg-success/10 p-3 text-xs leading-relaxed text-success">
              <strong className="font-semibold">Original protegido:</strong> este recorte será salvo como PNG sem perda em armazenamento derivado, sem jamais alterar a prancha oficial original.
            </div>

            <div className="mt-auto flex flex-col gap-2 pt-2">
              <Button
                disabled={saving}
                icon={
                  saving ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : replaceCropId ? (
                    <Check className="h-4 w-4" />
                  ) : (
                    <Scissors className="h-4 w-4" />
                  )
                }
                onClick={() => void handleConfirm()}
              >
                {saving
                  ? 'Extraindo recorte...'
                  : replaceCropId
                    ? 'Atualizar recorte selecionado'
                    : 'Salvar recorte manual'}
              </Button>
              <Button variant="ghost" onClick={onClose} disabled={saving}>
                Cancelar
              </Button>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
