import { useEffect, useRef, useState } from 'react'
import { BrainCircuit, X } from 'lucide-react'
import type { NeuralSnapshot } from '../../shared/neural/contracts'
import { getAtlasApi } from '../lib/api'
import { NeuralVisionPanel } from '../components/neural/NeuralVisionPanel'
import { NeuralWebResearchPanel } from '../components/neural/NeuralWebResearchPanel'
import { NeuralKnowledgePanel } from '../components/neural/NeuralKnowledgePanel'
import { NeuralGraphPanel } from '../components/neural/NeuralGraphPanel'
import { NeuralChatDrawer } from '../components/neural/NeuralChatDrawer'
import { NeuralContinuityPanel } from '../components/neural/NeuralContinuityPanel'
import { NeuralCapabilityPanel } from '../components/neural/NeuralCapabilityPanel'
import { NeuralMissionPanel } from '../components/neural/NeuralMissionPanel'
import { NeuralProductionPanel } from '../components/neural/NeuralProductionPanel'
import { NeuralActionPanel } from '../components/neural/NeuralActionPanel'
import { NeuralMemoryLibraryPanel } from '../components/neural/NeuralMemoryLibraryPanel'
import { NeuralCinematographyPanel } from '../components/neural/NeuralCinematographyPanel'

const SETTINGS_TABS = [
  { id: 'permissions', label: 'Permissões' },
  { id: 'memory', label: 'Memória' },
  { id: 'actions', label: 'Ações' },
  { id: 'diagnostics', label: 'Diagnóstico' },
] as const

/** N01: a central apenas exibe a configuração e contagens pessoais reais do banco local. */
export function AtlasNeuralPage() {
  const api = getAtlasApi()
  const [webLibraryRevision,setWebLibraryRevision]=useState(0)
  const [snapshot, setSnapshot] = useState<NeuralSnapshot | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [chatOpen, setChatOpen] = useState(false)
  const [settingsTab, setSettingsTab] = useState<(typeof SETTINGS_TABS)[number]['id']>('permissions')
  const settingsClose = useRef<HTMLButtonElement>(null)
  const revision = useRef(0)

  useEffect(() => {
    const refresh = () => {
      const request = ++revision.current
      setSnapshot(null)
      setSettingsOpen(false)
      setChatOpen(false)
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

  useEffect(() => {
    if (!settingsOpen) return
    const previous = document.activeElement as HTMLElement | null
    settingsClose.current?.focus()
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setSettingsOpen(false) }
    document.addEventListener('keydown', escape)
    return () => { document.removeEventListener('keydown', escape); previous?.focus() }
  }, [settingsOpen])

  async function toggle(automaticLocal = false) {
    if (!snapshot?.accountId || loading) return
    const request = ++revision.current
    // Oculta a projeção anterior até a confirmação do main process.
    setSnapshot(null)
    setError('')
    setLoading(true)
    try {
      const next = await api.neural.setEnabled({
        expectedAccountId: snapshot.accountId,
        enabled: automaticLocal || !snapshot.enabled,
        ...(automaticLocal ? { automaticLocal: true } : {}),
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
    <main className="neural-workspace-shell">
      <NeuralGraphPanel key={snapshot?.accountId ?? 'anonymous'} accountId={snapshot?.enabled ? snapshot.accountId : null}
        refreshVersion={snapshot ? `${snapshot.accountId}:${snapshot.enabled}:${snapshot.personalMemoryCounts?.confirmed ?? 0}:${snapshot.personalMemoryCounts?.candidate ?? 0}:${webLibraryRevision}` : 'off'}
        learningEnabled={!!snapshot?.learningEnabled && !!snapshot?.continuityEnabled}
        status={loading ? 'Consultando memória local…' : error ? error : !snapshot?.accountId ? 'Entre na sua conta para acessar a memória' : snapshot.enabled ? undefined : 'Memória local desativada'}
        chatOpen={chatOpen}
        onChat={snapshot?.enabled && snapshot.accountId ? () => { setSettingsOpen(false); setChatOpen(v => !v) } : undefined}
        onSettings={() => { setChatOpen(false); setSettingsOpen(true) }}
        onActivate={snapshot?.accountId && !loading && (!snapshot.enabled || !snapshot.learningEnabled || !snapshot.continuityEnabled) ? () => void toggle(true) : undefined}/>
      {chatOpen && snapshot?.enabled && snapshot.accountId && (
        <NeuralChatDrawer
          key={snapshot.accountId + ':chat'}
          accountId={snapshot.accountId}
          contextEnabled={!!snapshot.contextEnabled}
          onClose={() => setChatOpen(false)}
          onMemoryChanged={() => {
            setWebLibraryRevision(v => v + 1)
            const request = revision.current
            void api.neural.getSnapshot().then(next => {
              if (request === revision.current && next.accountId === snapshot.accountId) setSnapshot(next)
            }).catch(() => undefined)
          }}
        />
      )}
      {settingsOpen && <div className="neural-settings-layer" onClick={event => { if (event.target === event.currentTarget) setSettingsOpen(false) }}>
        <aside className="neural-settings-drawer" role="dialog" aria-label="Configurações e biblioteca Neural">
          <div className="neural-settings-title"><h2>Configurações Neural</h2><button ref={settingsClose} type="button" className="neural-icon-button" aria-label="Fechar configurações" onClick={() => setSettingsOpen(false)}><X size={21}/></button></div>
          {snapshot?.enabled && snapshot.accountId && <div role="group" aria-label="Seções das configurações" className="mb-4 flex flex-wrap gap-1">
            {SETTINGS_TABS.map(tab => <button key={tab.id} type="button" aria-pressed={settingsTab === tab.id} onClick={() => setSettingsTab(tab.id)}
              className={`min-h-10 rounded-lg px-3 text-body-sm font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent ${settingsTab === tab.id ? 'bg-elevated text-text' : 'text-muted hover:bg-hover hover:text-text'}`}>{tab.label}</button>)}
          </div>}
      <section hidden={!!snapshot?.enabled && settingsTab !== 'permissions'} aria-labelledby="neural-status-title" className="max-w-4xl rounded-2xl bg-card p-5 sm:p-7">
        <div className="flex flex-wrap items-start gap-4">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-elevated text-muted">
            <BrainCircuit aria-hidden="true" className="h-6 w-6" strokeWidth={1.65} />
          </div>
          <div className="min-w-0 flex-1">
            <h2 id="neural-status-title" className="text-title font-semibold text-text" aria-live="polite">{status}</h2>
            <p className="mt-1 max-w-xl text-body text-muted">
              Aprende com o seu trabalho sem iniciar chamadas de IA. Cada permissão abaixo é independente.
            </p>
            {error && <p role="alert" className="mt-2 text-body-sm text-danger">{error}</p>}
            {!loading && !error && !snapshot?.accountId && (
              <p className="mt-2 text-body-sm text-muted">Entre na sua conta pelo aplicativo para ativar a memória.</p>
            )}
          </div>
          {snapshot?.accountId && (
            <button type="button" disabled={loading} onClick={() => void toggle(!snapshot.enabled)}
              className={`min-h-10 rounded-lg px-4 py-2 text-body-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50 ${snapshot.enabled ? 'border border-border text-text hover:bg-hover' : 'bg-accent text-on-accent hover:bg-accent-hover'}`}>
              {snapshot.enabled ? 'Desativar memória' : 'Ativar modo automático'}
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
          <div className="min-w-0 flex-1"><p className="text-body font-medium text-text">Contexto inteligente no Editor e chat</p>
            <p className="text-body-sm text-muted">Usa memórias confirmadas na edição. No chat, só consulta o projeto quando você autoriza no envio.</p>
          </div>
          <button type="button" disabled={loading} aria-pressed={!!snapshot.contextEnabled} className="rounded-lg border border-border px-3 py-2 text-body-sm text-text hover:bg-hover disabled:opacity-50" onClick={() => void toggleFeature('context')}>{snapshot.contextEnabled ? 'Desativar contexto' : 'Ativar contexto'}</button>
        </div>}
        {snapshot?.enabled && <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border p-3">
          <div className="min-w-0 flex-1"><p className="text-body font-medium text-text">Aprender com ajustes manuais</p>
            <p className="text-body-sm text-muted">Propõe memórias quando você repete um ajuste de duração. Nada é confirmado sozinho.</p>
          </div>
          <button type="button" disabled={loading} aria-pressed={!!snapshot.learningEnabled} className="rounded-lg border border-border px-3 py-2 text-body-sm text-text hover:bg-hover disabled:opacity-50" onClick={() => void toggleFeature('learning')}>{snapshot.learningEnabled ? 'Desativar aprendizado' : 'Ativar aprendizado'}</button>
        </div>}
      </section>
      {/* `hidden` preserva o que está sendo preenchido ao trocar de seção. */}
      <div hidden={settingsTab !== 'permissions'}>
      {snapshot?.enabled && snapshot.accountId && <NeuralVisionPanel key={snapshot.accountId+':vision'} accountId={snapshot.accountId} enabled={!!snapshot.visionEnabled} busy={loading} toggle={()=>void toggleFeature('vision')} />}
      {snapshot?.enabled && snapshot.accountId && <NeuralWebResearchPanel key={snapshot.accountId+':web:'+!!snapshot.webResearchEnabled} accountId={snapshot.accountId} enabled={!!snapshot.webResearchEnabled} busy={loading} toggle={()=>void toggleFeature('web')} onUpdated={()=>{
        setWebLibraryRevision(v=>v+1)
        const request=revision.current
        void api.neural.getSnapshot().then(next=>{if(request===revision.current&&next.accountId===snapshot.accountId)setSnapshot(next)}).catch(()=>undefined)
      }} />}
      </div>
      <div hidden={settingsTab !== 'memory'}>
      {snapshot?.enabled && snapshot.accountId && <NeuralMemoryLibraryPanel key={snapshot.accountId} accountId={snapshot.accountId} externalRevision={webLibraryRevision} onUpdated={() => {
        const request = revision.current
        void api.neural.getSnapshot().then(next => { if (request === revision.current && next.accountId === snapshot.accountId) setSnapshot(next) }).catch(() => undefined)
      }} />}
      {snapshot?.enabled && snapshot.accountId && <NeuralContinuityPanel key={snapshot.accountId} accountId={snapshot.accountId} onUpdated={() => {
        const request = revision.current
        void api.neural.getSnapshot().then(next => { if (request === revision.current && next.accountId === snapshot.accountId) setSnapshot(next) }).catch(() => undefined)
      }} />}
      {snapshot?.enabled && snapshot.accountId && <NeuralCinematographyPanel key={snapshot.accountId + ':cinema'} accountId={snapshot.accountId} externalRevision={webLibraryRevision} onUpdated={() => {
        setWebLibraryRevision(v => v + 1)
        const request = revision.current
        void api.neural.getSnapshot().then(next => { if (request === revision.current && next.accountId === snapshot.accountId) setSnapshot(next) }).catch(() => undefined)
      }} />}
      {snapshot?.enabled && snapshot.accountId && <NeuralKnowledgePanel key={snapshot.accountId+':knowledge'} accountId={snapshot.accountId} />}
      </div>
      <div hidden={settingsTab !== 'actions'}>
      {snapshot?.enabled && snapshot.accountId && <NeuralActionPanel key={snapshot.accountId + ':actions'} accountId={snapshot.accountId} />}
      {snapshot?.enabled && snapshot.accountId && <NeuralMissionPanel key={snapshot.accountId + ':missions'} accountId={snapshot.accountId} />}
      {snapshot?.enabled && snapshot.accountId && <NeuralProductionPanel key={snapshot.accountId + ':production'} accountId={snapshot.accountId} />}
      </div>
      <div hidden={settingsTab !== 'diagnostics'}>
      {snapshot?.enabled && snapshot.accountId && <NeuralCapabilityPanel key={snapshot.accountId + ':capabilities'} accountId={snapshot.accountId} />}
      </div>
        </aside>
      </div>}
    </main>
  )
}
