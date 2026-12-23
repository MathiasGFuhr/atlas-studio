import { useEffect, useState, useRef } from 'react'
import { BookOpen, Plus, Search } from 'lucide-react'
import type { NeuralLibraryPage, NeuralMemoryCard, NeuralMemoryScope, NeuralMemoryStatus, NeuralReviewMemoryInput, NeuralScopeTarget } from '../../../shared/neural/contracts'
import { NeuralMemoryTransferPanel } from './NeuralMemoryTransferPanel'
import { getAtlasApi } from '../../lib/api'
import { useConfirm } from '../../hooks/useConfirm'

const field = 'min-h-10 w-full rounded-lg border border-border bg-input px-3 py-2 text-body text-text focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent'
const button = 'min-h-9 rounded-lg border border-border px-3 py-2 text-body-sm font-medium text-text hover:bg-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50'
const primary = 'min-h-9 rounded-lg bg-accent px-3 py-2 text-body-sm font-semibold text-on-accent hover:bg-accent-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50'
function targetKey(scope: NeuralMemoryScope, id: string | null): string { return scope + ':' + (id ?? '') }
function toTarget(key: string): { scope: NeuralMemoryScope; targetId: string | null } {
  const idx = key.indexOf(':')
  return { scope: key.slice(0, idx) as NeuralMemoryScope, targetId: key.slice(idx + 1) || null }
}

export function NeuralMemoryLibraryPanel({ accountId, onUpdated, externalRevision=0 }: { accountId: string; onUpdated: () => void; externalRevision?:number }) {
  const api = getAtlasApi()
  const { confirm, dialog } = useConfirm()
  const [target, setTarget] = useState('user:')
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState<NeuralMemoryStatus | 'all'>('all')
  const [offset, setOffset] = useState(0)
  const [reload, setReload] = useState(0)
  const [page, setPage] = useState<NeuralLibraryPage | null>(null)
  const [targets, setTargets] = useState<NeuralScopeTarget[]>([{ scope: 'user', id: null, label: 'Minha memória', channelId: null }])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [showCreate, setShowCreate] = useState(false)
  const [title, setTitle] = useState('')
  const [category, setCategory] = useState('Preferências')
  const [text, setText] = useState('')
  const [editing, setEditing] = useState<string | null>(null)
  const [editText, setEditText] = useState('')
  const alive = useRef(true)

  useEffect(() => {
    alive.current = true
    return () => { alive.current = false }
  }, [])
  useEffect(() => {
    let cancelled = false
    setError('')
    const timer = setTimeout(() => {
      void api.neural.listLibrary({ expectedAccountId: accountId, ...toTarget(target), search, status, offset })
        .then(result => { if (!cancelled) { setPage(result); setTargets(result.targets) } })
        .catch(() => { if (!cancelled) { setPage(null); setError('Não foi possível consultar este escopo. O vínculo precisa pertencer à sua conta.') } })
    }, 120)
    return () => { cancelled = true; clearTimeout(timer) }
  }, [api, accountId, target, search, status, offset, reload, externalRevision])

  const requestRefresh = () => { setPage(null); setReload(value => value + 1); onUpdated() }

  async function create() {
    if (busy || !title.trim() || !category.trim() || !text.trim()) return
    setBusy(true); setError('')
    try {
      await api.neural.createMemory({ expectedAccountId: accountId, ...toTarget(target), title, category, text })
      if (!alive.current) return
      setTitle(''); setText(''); setShowCreate(false); setOffset(0); requestRefresh()
    } catch (e) { if (alive.current) setError(e instanceof Error ? e.message : 'Não foi possível criar a memória.') }
    finally { if (alive.current) setBusy(false) }
  }

  async function review(item: NeuralMemoryCard, decision: NeuralReviewMemoryInput['decision'], replacement?: string) {
    if (busy) return
    if (decision === 'deleted' && !(await confirm({ title: 'Excluir esta memória?', details: [{ label: 'Memória', value: item.title }], message: 'O conteúdo será apagado.', confirmLabel: 'Excluir memória', tone: 'danger' }))) return
    setBusy(true); setError('')
    try {
      await api.neural.reviewMemory({ expectedAccountId: accountId, memoryId: item.id, expectedRevision: item.revision, decision, ...(replacement !== undefined ? { text: replacement } : {}) })
      if (!alive.current) return
      setEditing(null); setOffset(0); requestRefresh()
    } catch (e) { if (alive.current) setError(e instanceof Error ? e.message : 'Não foi possível revisar a memória.') }
    finally { if (alive.current) setBusy(false) }
  }
  function resetQuery() { setPage(null); setOffset(0); setEditing(null) }

  return (
    <section aria-labelledby="memory-library-title" className="mt-5 max-w-4xl rounded-2xl bg-card p-5 sm:p-7">
      {dialog}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="memory-library-title" className="flex items-center gap-3 text-title font-semibold text-text"><BookOpen className="h-5 w-5" aria-hidden="true" />Biblioteca de memórias</h2>
        <button type="button" disabled={busy || !page} onClick={() => setShowCreate(value => !value)} className={primary}><Plus className="mr-1 inline h-4 w-4" aria-hidden="true" />Nova memória</button>
      </div>
      <div className="mt-4 grid gap-3 sm:grid-cols-3">
        <label className="text-body-sm text-muted">Escopo
          <select className={field} value={target} disabled={busy} onChange={e => { resetQuery(); setTarget(e.target.value); setShowCreate(false) }}>
            {targets.map(t => <option key={targetKey(t.scope, t.id)} value={targetKey(t.scope, t.id)}>{t.scope === 'artist' ? 'Cantor · ' : t.scope === 'project' ? 'Projeto · ' : ''}{t.label}</option>)}
          </select>
        </label>
        <label className="text-body-sm text-muted">Estado
          <select className={field} value={status} disabled={busy} onChange={e => { resetQuery(); setStatus(e.target.value as typeof status) }}><option value="all">Todas</option><option value="candidate">Aguardando revisão</option><option value="confirmed">Confirmadas</option></select>
        </label>
        <label className="text-body-sm text-muted"><Search className="mr-1 inline h-4 w-4" aria-hidden="true" />Buscar
          <input className={field} maxLength={200} value={search} disabled={busy} onChange={e => { resetQuery(); setSearch(e.target.value) }} placeholder="Título, categoria ou conteúdo" />
        </label>
      </div>
      {showCreate && <form className="mt-4 space-y-3 border-y border-border-soft py-4" onSubmit={e => { e.preventDefault(); void create() }}>
        <p className="text-body-sm text-muted">A nova memória é uma candidata. Confirme seu conteúdo antes de utilizá-la no Neural.</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="text-body-sm text-muted">Título<input className={field} required maxLength={180} value={title} onChange={e => setTitle(e.target.value)} /></label>
          <label className="text-body-sm text-muted">Categoria<input className={field} required maxLength={80} value={category} onChange={e => setCategory(e.target.value)} /></label>
        </div>
        <label className="block text-body-sm text-muted">Conhecimento<textarea className={field} rows={4} required maxLength={4000} value={text} onChange={e => setText(e.target.value)} /></label>
        <button className={primary} disabled={busy} type="submit">Salvar candidata</button>
        <button type="button" className={button + ' ml-2'} onClick={() => setShowCreate(false)}>Cancelar</button>
      </form>}
      {error && <p role="alert" className="mt-3 text-body-sm text-danger">{error}</p>}
      {!page && !error && <p role="status" className="mt-4 text-body text-muted">Carregando memórias…</p>}
      {page && <div className="mt-3 divide-y divide-border-soft">
        {page.items.length === 0 && <p className="py-4 text-body text-muted">Nenhuma memória encontrada neste escopo.</p>}
        {page.items.map(item => <article key={item.id} className="py-4">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="break-words text-body-lg font-semibold text-text">{item.title}</h3>
            <span className={item.status === 'confirmed' ? 'text-body-sm text-success' : 'text-body-sm text-warning'}>{item.status === 'confirmed' ? 'Confirmada' : 'Candidata'}</span>
          </div>
          <p className="mt-1 text-body-sm text-muted">{item.category} · {item.origin === 'visual_reference_study' ? 'Estudo visual estruturado' : item.origin === 'imported_bundle' ? 'Importação local' : item.origin==='web_research'?'Pesquisa web revisável': item.sourceKind === 'explicit_feedback' ? 'Feedback explícito' : item.sourceKind === 'manual_edit' ? 'Edição manual' : item.sourceKind === 'approval_decision' ? 'Aprovação' : 'Rejeição'}</p>
          {item.cinematography && (
            <p className="mt-1 text-xs text-muted">
              Enquadramento: {item.cinematography.observed.framingLabel} · Motor: {item.cinematography.inferred.recommendedEngine === 'comfy_audio2' ? 'ComfyUI (Áudio 2)' : item.cinematography.inferred.recommendedEngine === 'atlas_flow' ? 'Atlas Flow' : 'Camada A (LipSync)'} · Duração: {item.cinematography.inferred.suggestedDurationSec.min}–{item.cinematography.inferred.suggestedDurationSec.max}s
            </p>
          )}
          {item.webSource&&<p className="mt-1 break-all text-body-sm text-muted">Fonte: {item.webSource.url} · consultada em {new Date(item.webSource.accessedAt).toLocaleDateString('pt-BR')}</p>}
          {editing === item.id ? <textarea aria-label="Conteúdo da memória" className={field + ' mt-2'} rows={4} maxLength={4000} value={editText} onChange={e => setEditText(e.target.value)} /> :
            <p className="mt-2 whitespace-pre-wrap break-words text-body text-text">{item.text || 'Conteúdo estruturado não exibido nesta central.'}</p>}
          {!item.reviewable && <p className="mt-1 text-body-sm text-muted">{item.evidenceStale ? 'Evidência alterada ou desfeita. Esta hipótese não pode ser confirmada; registre uma regra manual se ela ainda fizer sentido.' : 'A confirmação integral deste formato requer revisão no fluxo original.'}</p>}
          <div className="mt-3 flex flex-wrap gap-2">
            {editing === item.id ? <><button type="button" className={primary} disabled={busy || !editText.trim()} onClick={() => void review(item, 'confirmed', editText)}>Salvar e confirmar</button><button type="button" className={button} onClick={() => setEditing(null)}>Cancelar edição</button></> :
              <>
                {item.status === 'candidate' && item.reviewable && <button className={primary} type="button" disabled={busy} onClick={() => void review(item, 'confirmed')}>Confirmar</button>}
                {item.editable && <button className={button} type="button" disabled={busy} onClick={() => { setEditing(item.id); setEditText(item.text) }}>Editar</button>}
                {item.status === 'candidate' && <button className={button} type="button" disabled={busy} onClick={() => void review(item, 'dismissed')}>Rejeitar</button>}
                <button className={button + ' text-danger'} type="button" disabled={busy} onClick={() => void review(item, 'deleted')}>Excluir</button>
              </>}
          </div>
        </article>)}
        {page.total > 40 && <div className="flex items-center gap-3 pt-3 text-body-sm text-muted">
          <button type="button" className={button} disabled={busy || offset === 0} onClick={() => { setPage(null); setOffset(Math.max(0, offset - 40)) }}>Anterior</button>
          <span>{offset + 1}–{offset + page.items.length} de {page.total}</span>
          <button type="button" className={button} disabled={busy || page.nextOffset === null} onClick={() => { if (page.nextOffset !== null) { setPage(null); setOffset(page.nextOffset) } }}>Próxima</button>
        </div>}
      </div>}
      {targets.some(t=>targetKey(t.scope,t.id)===target) && <NeuralMemoryTransferPanel key={accountId+':'+target} accountId={accountId} {...toTarget(target)} label={targets.find(t=>targetKey(t.scope,t.id)===target)?.label??'Escopo atual'} onUpdated={()=>{setOffset(0);requestRefresh()}} />}
    </section>
  )
}
