import type { NeuralActionField, NeuralActionRecord } from '../../../shared/neural/actions/common'
const field = 'mt-1 w-full rounded-lg border border-border bg-card px-3 py-2 text-body-sm text-text'

/** Renders the editable part of a typed action from its spec. IDs are never editable or shown. */
export function NeuralActionFields({ spec, action, disabled, onChange }: {
  spec: { fields: NeuralActionField[] }
  action: NeuralActionRecord
  disabled: boolean
  onChange: (next: NeuralActionRecord) => void
}) {
  if (spec.fields.length === 0) return <p className="text-body-sm text-text">Ação selecionada. O plano verificará vínculo, estado e custo antes de qualquer efeito.</p>
  return <div className="space-y-2">
    {spec.fields.map(f => {
      const value = action[f.name]
      const set = (next: unknown) => onChange({ ...action, [f.name]: next })
      const text = Array.isArray(value) ? value.join(',') : value === null || value === undefined ? '' : String(value)
      return <label key={f.name} className="block text-body-sm text-text">{f.label}
        {f.type === 'multiline'
          ? <textarea className={field} rows={3} maxLength={f.max} value={text} disabled={disabled} onChange={e => set(e.target.value)} />
          : f.type === 'choice'
            ? <select className={field} value={text} disabled={disabled} onChange={e => set(e.target.value)}>
                {f.choices?.map(c => <option key={c.value} value={c.value}>{c.label}</option>)}
              </select>
            : f.type === 'number'
              ? <input className={field} type="number" min={f.min} max={f.max} step={f.step ?? 1} value={text} disabled={disabled}
                  onChange={e => set(e.target.value === '' ? null : Number(e.target.value))} />
              : <input className={field} type={f.type === 'date' ? 'date' : f.type === 'datetime' ? 'datetime-local' : 'text'} value={text} disabled={disabled}
                  maxLength={f.type === 'text' || f.type === 'tags' ? f.max : undefined}
                  onChange={e => set(f.type === 'tags' ? (e.target.value ? e.target.value.split(',') : []) : e.target.value)} />}
      </label>
    })}
  </div>
}
