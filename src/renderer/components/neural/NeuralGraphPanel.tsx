import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react'
import { ChevronDown, MessageSquare, RefreshCw, RotateCcw, Settings2, X } from 'lucide-react'
import type { NeuralGraphSnapshot, NeuralMemoryScope } from '../../../shared/neural/contracts'
import { getAtlasApi } from '../../lib/api'
import { NeuralGraph3DErrorBoundary } from './NeuralGraph3DErrorBoundary'
import { computeBrainFormationPercent } from './neuralBrainGrowth'
import './neuralWorkspace.css'
import brainPreview from './assets/brain-preview.webp?url&inline'

const NeuralBrain3D = lazy(() => import('./NeuralBrain3D'))
const labels = { root: 'Central', user: 'Memória pessoal', artist: 'Cantor', project: 'Projeto', confirmed: 'Confirmada', candidate: 'Candidata' } as const

export function NeuralGraphPanel({ accountId, refreshVersion, learningEnabled = false, onSettings, onChat, chatOpen = false, onActivate, status }: {
  accountId: string | null; refreshVersion: unknown; learningEnabled?: boolean
  onSettings?: () => void; onChat?: () => void; chatOpen?: boolean; onActivate?: () => void; status?: string
}) {
  const api = getAtlasApi()
  const [graph, setGraph] = useState<NeuralGraphSnapshot | null>(null)
  const [focus, setFocus] = useState('all')
  const [reload, setReload] = useState(0)
  const [selected, setSelected] = useState('root')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [ready, setReady] = useState(false)
  const [failed, setFailed] = useState(false)
  const [reset, setReset] = useState(0)
  const [inspect, setInspect] = useState(false)
  const [targets, setTargets] = useState<NeuralGraphSnapshot['targets']>([])
  const unavailable = useCallback(() => { setFailed(true); setReady(false) }, [])
  const onReady = useCallback(() => setReady(true), [])

  useEffect(() => {
    let valid = true, inFlight = false
    setGraph(null); setSelected('root'); setError('')
    if (!accountId) { setLoading(false); return }
    const load = async (initial = false) => {
      if (!valid || inFlight || (!initial && document.hidden)) return
      inFlight = true
      if (initial) setLoading(true)
      const sep = focus.indexOf(':')
      const query = focus === 'all' ? { expectedAccountId: accountId } :
        { expectedAccountId: accountId, focus: { scope: focus.slice(0, sep) as NeuralMemoryScope, targetId: focus.slice(sep + 1) || null } }
      try {
        const next = await api.neural.getGraph(query)
        if (valid) {
          setGraph(previous => JSON.stringify(previous) === JSON.stringify(next) ? previous : next); setTargets(next.targets); setError('')
          setSelected(previous => next.nodes.some(node => node.id === previous) ? previous : 'root')
        }
      } catch {
        if (valid) setError('Não foi possível consultar as memórias locais.')
      } finally { inFlight = false; if (valid) setLoading(false) }
    }
    // Background learning is persisted by the main process. Refresh only the local
    // projection while this workspace is visible, never call a provider.
    void load(true)
    const timer = window.setInterval(() => { void load() }, 20000)
    const visible = () => { if (!document.hidden) void load() }
    document.addEventListener('visibilitychange', visible)
    return () => { valid = false; clearInterval(timer); document.removeEventListener('visibilitychange', visible) }
  }, [accountId, api, focus, refreshVersion, reload])

  const node = useMemo(() => graph?.nodes.find(n => n.id === selected), [graph, selected])
  const visibleNodes = graph?.nodes.filter(n => n.kind !== 'root') ?? []
  const showDetail = selected !== 'root' && !!node
  const actualCount = graph?.totalScopedMemories ?? 0
  const formationPct = computeBrainFormationPercent(actualCount)
  return <section className="neural-workspace" aria-labelledby="neural-workspace-title">
    <div className="neural-workspace-stage">
      {!failed && <NeuralGraph3DErrorBoundary onUnavailable={unavailable}>
        <Suspense fallback={null}>
          <NeuralBrain3D graph={graph} selected={selected} resetVersion={reset} onSelect={id => { setSelected(id); setInspect(false) }} onUnavailable={unavailable} onReady={onReady}/>
        </Suspense>
      </NeuralGraph3DErrorBoundary>}
      {!ready && <div className="neural-brain-placeholder" role="status">
        <img className="neural-fallback-image" src={brainPreview} alt="" aria-hidden="true"/>
        <span className="neural-placeholder-text">{failed ? 'Visualização 3D indisponível neste dispositivo' : 'Carregando memória neural…'}</span>
        {failed && <button type="button" onClick={() => { setFailed(false); setReady(false) }}>Tentar novamente</button>}
      </div>}
    </div>
    <div className="neural-workspace-vignette" aria-hidden="true"/>
    <header className="neural-workspace-header">
      <div>
        <h1 id="neural-workspace-title">Memória neural</h1>
        <p className="neural-workspace-status"><span className={learningEnabled ? 'is-learning' : ''}/>{status || (learningEnabled ? 'Aprendizado local automático' : accountId ? 'Memória local conectada' : 'Memória local')}</p>
      </div>
      <div className="neural-workspace-tools">
        {onChat && (
          <button type="button" className={'neural-chat-trigger' + (chatOpen ? ' is-open' : '')} aria-label="Abrir chat neural" aria-pressed={chatOpen} onClick={onChat}>
            <MessageSquare size={15} aria-hidden="true"/>
            <span>Chat Neural</span>
          </button>
        )}
        <button type="button" className="neural-icon-button" aria-label="Centralizar cérebro" title="Centralizar cérebro" disabled={!ready} onClick={() => setReset(n => n + 1)}><RotateCcw size={18}/></button>
        {onSettings && <button type="button" className="neural-icon-button" aria-label="Configurações Neural" title="Configurações Neural" onClick={onSettings}><Settings2 size={19}/></button>}
      </div>
    </header>
    <footer className="neural-workspace-footer">
      <div className="neural-workspace-counts">
        {accountId ? <button type="button" aria-expanded={inspect} disabled={!graph} className="neural-count-button" onClick={() => { setInspect(v => !v); setSelected('root') }}>
          <span className="neural-memory-dot"/><span><strong>{loading && !graph ? '—' : actualCount}</strong> {actualCount === 1 ? 'memória' : 'memórias'}{graph && graph.shownMemories < actualCount ? ' neste foco' : ''}{actualCount > 0 ? ` · ${formationPct}% tecido` : ''}</span><ChevronDown size={15} aria-hidden="true"/>
        </button> : onActivate ? <button type="button" className="neural-activate-button" onClick={onActivate}>Ativar Neural automático</button> : null}
        {accountId && onActivate && !learningEnabled && <button className="neural-activate-button" type="button" onClick={onActivate}>Ativar aprendizado automático</button>}
        {graph && actualCount === 0 && <span className="neural-empty-caption">As linhas vão desenhando o cérebro conforme você salva memórias.</span>}
      </div>
      <div className="neural-workspace-footer-right">
        {error && <span role="alert">{error}</span>}
        <span>{ready ? 'Arraste para girar · Roda para aproximar' : 'Memória local'}</span>
        {accountId && <button type="button" title="Atualizar memória" aria-label="Atualizar memória" disabled={loading} className="neural-icon-button neural-refresh" onClick={() => setReload(n => n + 1)}><RefreshCw size={16} aria-hidden="true"/></button>}
      </div>
    </footer>
    {showDetail && <aside className="neural-detail" aria-label="Detalhes da memória">
      <button type="button" className="neural-icon-button neural-detail-close" aria-label="Fechar detalhes" onClick={() => setSelected('root')}><X size={17}/></button>
      <span className="neural-detail-kind">{labels[node.kind]}</span>
      <h2>{node.label}</h2>
      {!!node.detail && <p>{node.detail}</p>}
      {node.count !== undefined && <p>{node.count} memórias</p>}
    </aside>}
    {inspect && graph && <aside className="neural-detail neural-inspector" aria-label="Memórias no cérebro">
      <button type="button" className="neural-icon-button neural-detail-close" aria-label="Fechar lista de memórias" onClick={() => setInspect(false)}><X size={17}/></button>
      <h2>Memórias no cérebro</h2>
      <label>Foco<select value={focus} onChange={event => setFocus(event.target.value)}><option value="all">Visão geral</option>{targets.map(t => <option key={t.scope+':'+t.id} value={t.scope+':'+(t.id??'')}>{t.label}</option>)}</select></label>
      {visibleNodes.length > 0 ? <label>Nó selecionado<select value={selected} onChange={event => { setSelected(event.target.value); setInspect(false) }}><option value="root">Selecionar</option>{visibleNodes.map(n => <option key={n.id} value={n.id}>{labels[n.kind]} · {n.label}</option>)}</select></label> : <p>Nenhuma memória neste foco.</p>}
      {graph.hiddenScopes > 0 && <p>{graph.hiddenScopes} escopos fora da visão geral. Escolha um foco para consultar.</p>}
      {graph.receipts.length > 0 && <details><summary>Contextos recentes</summary><ul>{graph.receipts.map((r,i) => <li key={r.projectName+r.preparedAt+i}>{r.projectName} · {r.selections} memórias · {r.usage?.reportedTotalTokens ?? '—'} tokens informados</li>)}</ul></details>}
    </aside>}
  </section>
}
