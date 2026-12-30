import { useMemo } from 'react'
import type { PreviewLane, PreviewProject } from '../../../shared/atlasPreview/contracts'
import {
  defaultReferencesForLane,
  listSelectableReferences,
  normalizeSelectedReferences,
  sameReferenceSelection,
} from '../../../shared/atlasPreview/sceneReferences'
import { thumbUrl } from './controls'

interface SceneReferencesPickerProps {
  project: PreviewProject
  lane: PreviewLane
  selectedIds: readonly string[]
  disabled: boolean
  onChange: (nextIds: string[]) => void
}

/** Checklist de referências visuais criadas no projeto para a IA usar nesta cena. */
export function SceneReferencesPicker({ project, lane, selectedIds, disabled, onChange }: SceneReferencesPickerProps) {
  const items = useMemo(() => listSelectableReferences(project), [project])
  const normalized = useMemo(() => normalizeSelectedReferences(project, selectedIds), [project, selectedIds])
  const defaults = useMemo(() => defaultReferencesForLane(project, lane), [project, lane])

  if (!items.length) return null

  const usable = items.filter((item) => !item.stale)
  const selectedSet = new Set(normalized)
  const checkedCount = usable.filter((item) => selectedSet.has(item.id)).length
  const allChecked = usable.length > 0 && checkedCount === usable.length
  const isDefault = sameReferenceSelection(normalized, defaults)

  const toggle = (refId: string) => {
    if (disabled) return
    const next = new Set(normalized)
    if (next.has(refId)) next.delete(refId)
    else next.add(refId)
    // Mantém a ordem do catálogo Visual para diffs limpos e previsíveis.
    const ordered = items.filter((item) => next.has(item.id) && !item.stale).map((item) => item.id)
    onChange(ordered.slice(0, 20))
  }

  const selectAll = () => {
    if (disabled) return
    onChange(allChecked ? [] : usable.map((item) => item.id).slice(0, 20))
  }

  const resetDefaults = () => {
    if (disabled) return
    onChange(defaults)
  }

  return (
    <fieldset className="ap-ref-checklist" disabled={disabled}>
      <div className="ap-ref-checklist-head">
        <legend>
          Referências para a IA <span className="ap-ref-count">({checkedCount}/{usable.length})</span>
        </legend>
        {!disabled && (
          <div className="ap-ref-checklist-actions">
            {!isDefault && defaults.length > 0 && (
              <button type="button" className="ap-link" onClick={resetDefaults}>
                Padrão
              </button>
            )}
            {usable.length > 0 && (
              <button type="button" className="ap-link" onClick={selectAll}>
                {allChecked ? 'Limpar' : 'Marcar todas'}
              </button>
            )}
          </div>
        )}
      </div>
      <div className="ap-ref-checklist-grid" role="group" aria-label="Referências visuais usadas nesta cena">
        {items.map((ref) => {
          const checked = !ref.stale && selectedSet.has(ref.id)
          return (
            <label
              key={ref.id}
              className={'ap-ref-item' + (checked ? ' ap-ref-item-on' : '') + (ref.stale ? ' ap-ref-item-stale' : '')}
              title={ref.stale ? `${ref.name} — desatualizada: regere na etapa Visual antes de usar` : `${ref.name} (${ref.kindLabel})`}
            >
              <input
                type="checkbox"
                checked={checked}
                disabled={disabled || ref.stale}
                onChange={() => toggle(ref.id)}
              />
              <img src={thumbUrl(ref.url, 180)} alt="" loading="lazy" decoding="async" />
              <span className="ap-ref-item-meta">
                <strong>{ref.name}</strong>
                <small>{ref.stale ? 'Desatualizada' : ref.kindLabel}</small>
              </span>
            </label>
          )
        })}
      </div>
      {checkedCount === 0 && usable.length > 0 && (
        <p className="ap-hint">Nenhuma marcada — marque as referências acima (ex.: Banda, Palco) para travar o visual.</p>
      )}
    </fieldset>
  )
}
