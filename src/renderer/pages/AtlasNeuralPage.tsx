import { useEffect, useRef, useState } from 'react'
import { BrainCircuit } from 'lucide-react'
import type { NeuralSnapshot } from '../../shared/neural/contracts'
import { PageHeader } from '../components/PageHeader'
import { PageShell } from '../components/PageShell'
import { getAtlasApi } from '../lib/api'
import { NeuralVisionPanel } from '../components/neural/NeuralVisionPanel'
import { NeuralWebResearchPanel } from '../components/neural/NeuralWebResearchPanel'
import { NeuralKnowledgePanel } from '../components/neural/NeuralKnowledgePanel'
import { NeuralGraphPanel } from '../components/neural/NeuralGraphPanel'
import { NeuralContinuityPanel } from '../components/neural/NeuralContinuityPanel'
import { NeuralMemoryLibraryPanel } from '../components/neural/NeuralMemoryLibraryPanel'

/** N01: a central apenas exibe a configuração e contagens pessoais reais do banco local. */
export function AtlasNeuralPage() {
  const api = getAtlasApi()
  const [webLibraryRevision,setWebLibraryRevision]=useState(0)
  const [snapshot, setSnapshot] = useState<NeuralSnapshot | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const revision = useRef(0)

  useEffect(() => {
    const refresh = () => {
      const request = ++revision.current
      setSnapshot(null)
      setLoading(true)
      setError('')
      void api.neural.getSnapshot().then((next) => {
        if (revision.current === request) setSnapshot(next)
      }).catch(() => {
        if (revision.current === request) setError('Não foi possível consultar a memória local.')
      }).finally(() => {
        if (revision.current === request) setLoading(false)
      })
    }
    const unsubscribe = api.account.onChanged(refresh)
    // O contador é um token de requisição, não um ref de elemento: invalidar o valor atual.
    const invalidate = () => { revision.current++ }
    refresh()
    return () => { invalidate(); unsubscribe() }
  }, [api])

  async function toggle() {
    if (!snapshot?.accountId || loading) return
    const request = ++revision.current
    // Oculta a projeção anterior até a confirmação do main process.
    setSnapshot(null)
    setError('')
    setLoading(true)
    try {
      const next = await api.neural.setEnabled({
        expectedAccountId: snapshot.accountId,
        enabled: !snapshot.enabled,
      })
      if (revision.current === request) setSnapshot(next)
    } catch {
      if (revision.current === request) {
        setError('Não foi possível alterar a configuração. Reabra a central para verificar a sessão.')
      }
    } finally {
      if (revision.current === request) setLoading(false)
    }
  }

  async function toggleFeature(feature: 'context' | 'learning' | 'vision' | 'web') {
    if (!snapshot?.accountId || !snapshot.enabled || loading) return
    const request = ++revision.current
    setLoading(true); setError('')
    try {
      const next = await api.neural.setFeature({ expectedAccountId:snapshot.accountId, feature, enabled:feature === 'context' ? !snapshot.contextEnabled : feature === 'learning' ? !snapshot.learningEnabled : feature==='vision' ? !snapshot.visionEnabled : !snapshot.webResearchEnabled })
      if (request === revision.current) setSnapshot(next)
    } catch { if (request === revision.current) setError('Não foi possível confirmar a configuração Neural.') }
    finally { if (request === revision.current) setLoading(false) }
  }

  const status = loading ? 'Consultando memória local…' : error ? 'Memória indisponível' :
    !snapshot?.accountId ? 'Memória ainda não conectada' : snapshot.enabled ? 'Memória pessoal conectada' : 'Memória desativada'

  return (
    <PageShell>
      <PageHeader
        breadcrumb="Inteligência do Atlas"
        title="Atlas Neural"
        subtitle="A central de memória e conhecimento do estúdio."
      />
      <section aria-labelledby="neural-status-title" className="max-w-4xl rounded-2xl bg-card p-5 sm:p-7">
        <div className="flex flex-wrap items-start gap-4">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-elevated text-muted">
            <BrainCircuit aria-hidden="true" className="h-6 w-6" strokeWidth={1.65} />
          </div>
          <div className="min-w-0 flex-1">
            <h2 id="neural-status-title" className="text-title font-semibold text-text" aria-live="polite">{status}</h2>
            <p className="mt-1 max-w-xl text-body text-muted">
              A ativação é individual e local. A biblioteca permite registrar e revisar conhecimentos locais.
              O uso de memórias confirmadas no Editor exige ativação separada.
            </p>
            {error && <p role="alert" className="mt-2 text-body-sm text-danger">{error}</p>}
            {!loading && !error && !snapshot?.accountId && (
              <p className="mt-2 text-body-sm text-muted">Entre na sua conta pelo aplicativo para ativar a memória.</p>
            )}
          </div>
          {snapshot?.accountId && (
            <button type="button" disabled={loading} onClick={() => void toggle()}
              className="min-h-10 rounded-lg bg-accent px-4 py-2 text-body-sm font-semibold text-on-accent hover:bg-accent-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50">
              {snapshot.enabled ? 'Desativar memória' : 'Ativar memória'}
            </button>
          )}
        </div>
        {snapshot?.enabled && snapshot.personalMemoryCounts && (
          <dl className="mt-7 grid grid-cols-2 gap-4 border-y border-border-soft py-4">
            <div>
              <dt className="text-body-sm text-muted">Confirmadas</dt>
              <dd className="mt-1 text-title font-semibold tabular-nums text-text">{snapshot.personalMemoryCounts.confirmed}</dd>
            </div>
            <div>
              <dt className="text-body-sm text-muted">Aguardando revisão</dt>
              <dd className="mt-1 text-title font-semibold tabular-nums text-text">{snapshot.personalMemoryCounts.candidate}</dd>
            </div>
          </dl>
        )}
        {snapshot?.enabled && <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border p-3">
          <div className="min-w-0 flex-1"><p className="text-body font-medium text-text">Contexto inteligente no Editor</p>
            <p className="text-body-sm text-muted">Seleciona memórias confirmadas relevantes e envia trechos ao provedor escolhido na edição. Não inicia novas chamadas de IA.</p>
          </div>
          <button type="button" disabled={loading} aria-pressed={!!snapshot.contextEnabled} className="rounded-lg border border-border px-3 py-2 text-body-sm text-text hover:bg-hover disabled:opacity-50" onClick={() => void toggleFeature('context')}>{snapshot.contextEnabled ? 'Desativar contexto' : 'Ativar contexto'}</button>
        </div>}
        {snapshot?.enabled && <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border p-3">
          <div className="min-w-0 flex-1"><p className="text-body font-medium text-text">Aprender com ajustes manuais</p>
            <p className="text-body-sm text-muted">Observa alterações isoladas de duração de planos e propõe memórias após recorrência. Nada é confirmado automaticamente.</p>
          </div>
          <button type="button" disabled={loading} aria-pressed={!!snapshot.learningEnabled} className="rounded-lg border border-border px-3 py-2 text-body-sm text-text hover:bg-hover disabled:opacity-50" onClick={() => void toggleFeature('learning')}>{snapshot.learningEnabled ? 'Desativar aprendizado' : 'Ativar aprendizado'}</button>
        </div>}
      </section>
      {snapshot?.enabled && snapshot.accountId && <NeuralGraphPanel key={snapshot.accountId+':graph'} accountId={snapshot.accountId} refreshVersion={snapshot} />}
      {snapshot?.enabled && snapshot.accountId && <NeuralMemoryLibraryPanel key={snapshot.accountId} accountId={snapshot.accountId} externalRevision={webLibraryRevision} onUpdated={() => {
        const request = revision.current
        void api.neural.getSnapshot().then(next => { if (request === revision.current && next.accountId === snapshot.accountId) setSnapshot(next) }).catch(() => undefined)
      }} />}
      {snapshot?.enabled && snapshot.accountId && <NeuralContinuityPanel key={snapshot.accountId} accountId={snapshot.accountId} />}
      {snapshot?.enabled && snapshot.accountId && <NeuralVisionPanel key={snapshot.accountId+':vision'} accountId={snapshot.accountId} enabled={!!snapshot.visionEnabled} busy={loading} toggle={()=>void toggleFeature('vision')} />}
      {snapshot?.enabled && snapshot.accountId && <NeuralWebResearchPanel key={snapshot.accountId+':web:'+!!snapshot.webResearchEnabled} accountId={snapshot.accountId} enabled={!!snapshot.webResearchEnabled} busy={loading} toggle={()=>void toggleFeature('web')} onUpdated={()=>{
        setWebLibraryRevision(v=>v+1)
        const request=revision.current
        void api.neural.getSnapshot().then(next=>{if(request===revision.current&&next.accountId===snapshot.accountId)setSnapshot(next)}).catch(()=>undefined)
      }} />}
      {snapshot?.enabled && snapshot.accountId && <NeuralKnowledgePanel key={snapshot.accountId+':knowledge'} accountId={snapshot.accountId} />}
    </PageShell>
  )
}
