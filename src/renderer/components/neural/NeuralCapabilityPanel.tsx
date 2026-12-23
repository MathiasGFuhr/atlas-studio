import { useEffect, useRef, useState } from 'react'
import { getAtlasApi, isElectronRuntime } from '../../lib/api'
import { NEURAL_COST_LABEL, NEURAL_COVERAGE_LABEL, type NeuralCapabilityCatalog, type NeuralCapabilityEntry, type NeuralCoverage } from '../../../shared/neural/capabilityCatalog'

const states: Array<{ id: NeuralCoverage; mark: string; hint: string }> = [
  { id: 'action', mark: '●', hint: 'Você revisa e confirma antes de executar.' },
  { id: 'read', mark: '○', hint: 'Mostra a situação do projeto, sem alterar nada.' },
  { id: 'blocked', mark: '×', hint: 'Não é executada pelo Neural; cada item diz por quê.' },
]
const sources: Record<NeuralCapabilityEntry['source'], string> = { neural_production: 'Atlas Neural', mcp: 'Ferramenta do estúdio', legacy_chat: 'Chat do Atlas' }
export function NeuralCapabilityPanel({ accountId }: { accountId: string }) {
  const api = getAtlasApi()
  const [catalog, setCatalog] = useState<NeuralCapabilityCatalog | null>(null)
  const [filter, setFilter] = useState('')
  const [state, setState] = useState<'all' | NeuralCoverage>('all')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const seq = useRef(0)
  useEffect(() => () => { seq.current++ }, [accountId])
  async function load() {
    const request = ++seq.current
    setBusy(true); setError(''); setCatalog(null)
    try {
      if (!isElectronRuntime()) throw new Error()
      const result = await api.neural.getCapabilityCatalog({ expectedAccountId: accountId })
      if (request === seq.current) setCatalog(result)
    } catch {
      if (request === seq.current) setError('Não foi possível consultar o catálogo nesta sessão.')
    } finally {
      if (request === seq.current) setBusy(false)
    }
  }
  const query = filter.trim().toLocaleLowerCase('pt-BR')
  const found = catalog?.entries.filter(entry => [entry.id, entry.reason, entry.preconditions, ...entry.servedBy].join(' ').toLocaleLowerCase('pt-BR').includes(query)) ?? []
  const entries = found.filter(entry => state === 'all' || entry.coverage === state)
  return <section aria-label="Catálogo de capacidades do Atlas Neural" className="mt-4 rounded-2xl bg-card p-5 sm:p-7">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0 flex-1">
        <h2 className="text-title font-semibold text-text">Capacidades do Neural</h2>
        <p className="mt-1 text-body-sm text-muted">Inventário das ferramentas registradas no Atlas. Aparecer aqui não autoriza a execução: projeto, custo e confirmação são verificados a cada ação.</p>
      </div>
      <button type="button" className="rounded-lg border border-border px-3 py-2 text-body-sm text-text disabled:opacity-50" disabled={busy} onClick={() => void load()}>{busy ? 'Consultando…' : 'Consultar catálogo'}</button>
    </div>
    {error && <p className="mt-3 text-body-sm text-danger" role="alert">{error}</p>}
    {catalog && <div className="mt-4 space-y-3">
      <p className="text-body-sm text-muted">{catalog.contextEnabled ? 'Contexto autorizado' : 'Contexto desativado'} · {catalog.brokerAvailable ? 'Edição da timeline disponível' : 'Edição da timeline indisponível agora'}</p>
      <div role="group" aria-label="Filtrar por estado" className="flex flex-wrap gap-2">
        {[{ id: 'all' as const, mark: '', label: 'Todas', total: found.length }, ...states.map(s => ({ id: s.id, mark: s.mark, label: NEURAL_COVERAGE_LABEL[s.id], total: found.filter(e => e.coverage === s.id).length }))].map(option =>
          <button key={option.id} type="button" aria-pressed={state === option.id} onClick={() => setState(option.id)}
            className={`min-h-9 rounded-full border px-4 py-1.5 text-body-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-text ${state === option.id ? 'border-text bg-text font-semibold text-bg' : 'border-border text-text hover:bg-hover'}`}>
            {option.mark && <span aria-hidden="true">{option.mark} </span>}{option.label} <span className="tabular-nums">{option.total}</span>
          </button>)}
      </div>
      {state !== 'all' && <p className="text-body-sm text-muted">{states.find(s => s.id === state)?.hint}</p>}
      <label className="block text-body-sm text-text">Filtrar ferramenta
        <input className="mt-1 w-full rounded-lg border border-border bg-card px-3 py-2 text-text" value={filter} onChange={e => setFilter(e.target.value)} placeholder="Nome, motivo ou condição" />
      </label>
      <p className="text-body-sm text-muted" role="status">{entries.length === 1 ? '1 ferramenta' : `${entries.length} ferramentas`}</p>
      <ul tabIndex={0} aria-label="Ferramentas" className="max-h-96 divide-y divide-border overflow-y-auto focus-visible:outline focus-visible:outline-2 focus-visible:outline-text">
        {entries.map(entry => <li key={entry.source + ':' + entry.id} className="py-3 pr-2">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <strong className="break-all text-body-sm text-text">{entry.id}</strong>
            <span className="text-body-sm text-text"><span aria-hidden="true">{states.find(s => s.id === entry.coverage)?.mark} </span>{NEURAL_COVERAGE_LABEL[entry.coverage]}</span>
          </div>
          <p className="mt-1 text-body-sm text-text">{entry.reason}</p>
          <p className="mt-1 break-words text-body-sm text-muted">{[
            sources[entry.source],
            entry.source !== 'neural_production' && entry.servedBy.length > 0 && 'Pela ação ' + entry.servedBy.join(', '),
            entry.coverageCost.map(cost => NEURAL_COST_LABEL[cost]).join(' ou '),
            entry.preconditions && 'Precisa de: ' + entry.preconditions,
          ].filter(Boolean).join(' · ')}</p>
        </li>)}
      </ul>
      {entries.length === 0 && <p className="text-body-sm text-muted">Nenhuma ferramenta corresponde ao filtro.</p>}
    </div>}
  </section>
}
