import { useEffect, useRef, useState } from 'react'
import { History } from 'lucide-react'
import { Link } from 'react-router-dom'
import type { NeuralContinuityHandoff, NeuralContinuityProject, NeuralContinuitySnapshot } from '../../../shared/neural/contracts'
import { getAtlasApi } from '../../lib/api'

const button = 'min-h-9 rounded-lg border border-border px-3 py-2 text-body-sm font-medium text-text hover:bg-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50'
const states = { unavailable: 'Sem checkpoint', working: 'Em andamento ou interrompido', stale: 'Requer reconciliação', review: 'Pausado para revisão', completed: 'Job concluído' } as const
const stageStatus = { pending: 'Pendente', running: 'Em andamento', done: 'Registrada como concluída', failed: 'Falhou' } as const

export function NeuralContinuityPanel({ accountId, onUpdated }: { accountId: string; onUpdated?: () => void }) {
  const api = getAtlasApi()
  const [snapshot, setSnapshot] = useState<NeuralContinuitySnapshot | null>(null)
  const [handoff, setHandoff] = useState<NeuralContinuityHandoff | null>(null)
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')
  const [copied, setCopied] = useState(false)
  const revision = useRef(0)

  useEffect(() => {
    const request = ++revision.current
    void api.neural.getContinuity({ expectedAccountId: accountId }).then(next => {
      if (request === revision.current) setSnapshot(next)
    }).catch(() => {
      if (request === revision.current) setError('Não foi possível consultar o Continuity.')
    }).finally(() => {
      if (request === revision.current) setBusy(false)
    })
    const invalidate = () => { revision.current++ }
    return invalidate
  }, [api, accountId])

  async function refresh(enabled?: boolean, verifyManagedMedia?: boolean) {
    if (busy) return
    const request = ++revision.current
    setBusy(true); setError(''); setHandoff(null); setCopied(false)
    try {
      const next = enabled === undefined ? await api.neural.getContinuity({ expectedAccountId: accountId }) :
        await api.neural.setContinuityEnabled({ expectedAccountId: accountId, enabled, ...(verifyManagedMedia !== undefined ? {verifyManagedMedia} : {}) })
      if (request === revision.current) { setSnapshot(next); if (enabled !== undefined) onUpdated?.() }
    } catch {
      if (request === revision.current) { setSnapshot(null); setError('Não foi possível confirmar o estado local. Atualize a central.') }
    } finally { if (request === revision.current) setBusy(false) }
  }

  async function prepare(project: NeuralContinuityProject) {
    if (busy || !project.token) return
    const request = ++revision.current
    setBusy(true); setError(''); setHandoff(null); setCopied(false)
    try {
      const next = await api.neural.prepareHandoff({ expectedAccountId: accountId, editorProjectId: project.editorProjectId, expectedToken: project.token })
      if (request === revision.current) setHandoff(next)
    } catch {
      if (request === revision.current) setError('Checkpoint alterado ou indisponível. Atualize a lista.')
    } finally { if (request === revision.current) setBusy(false) }
  }

  async function copy() {
    if (!handoff) return
    const request = revision.current
    try {
      await navigator.clipboard.writeText(handoff.text)
      if (request === revision.current) setCopied(true)
    } catch { if (request === revision.current) setError('Não foi possível copiar. Selecione o texto manualmente.') }
  }

  return <section aria-labelledby="neural-continuity-title" className="mt-5 max-w-4xl rounded-2xl bg-card p-5 sm:p-7">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0 flex-1">
        <h2 id="neural-continuity-title" className="flex items-center gap-3 text-title font-semibold text-text"><History className="h-5 w-5" aria-hidden="true" />Neural Continuity</h2>
        <p className="mt-2 text-body-sm text-muted">Registra checkpoints locais de novas edições em etapas. Consulta e transferência manual de contexto, sem iniciar outro provedor ou alterar a timeline.</p>
      </div>
      {snapshot && <button className={button} type="button" disabled={busy} onClick={() => void refresh(!snapshot.enabled)}>{snapshot.enabled ? 'Desativar Continuity' : 'Ativar Continuity'}</button>}
      <button className={button} type="button" disabled={busy} onClick={() => void refresh()}>Atualizar</button>
    </div>
    {error && <p role="alert" className="mt-3 text-body-sm text-danger">{error}</p>}
    {busy && <p role="status" className="mt-3 text-body-sm text-muted">Consultando checkpoints…</p>}
    {snapshot && !snapshot.enabled && <p className="mt-4 text-body-sm text-muted">Desativado. A ativação inicia um novo ciclo de consentimento; checkpoints de ciclos anteriores não são recuperados automaticamente.</p>}
    {snapshot?.enabled && <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border p-3">
      <div className="min-w-0 flex-1">
        <p className="text-body font-medium text-text">Integridade de mídias gerenciadas</p>
        <p className="text-body-sm text-muted">Opcional: calcula hashes locais dos arquivos na nova fronteira concluída (até 64 MiB por arquivo e 256 MiB por inventário). Não envia mídia, não libera retomada e não adota arquivos externos.</p>
      </div>
      <button className={button} type="button" disabled={busy} aria-pressed={!!snapshot.verifyManagedMedia} onClick={() => void refresh(true, !snapshot.verifyManagedMedia)}>{snapshot.verifyManagedMedia ? 'Desativar verificação' : 'Ativar verificação'}</button>
    </div>}
    {snapshot?.enabled && <div className="mt-4 divide-y divide-border-soft">
      {snapshot.projects.length === 0 && <p className="py-3 text-body-sm text-muted">Nenhum projeto com vínculo de edição comprovado para esta conta.</p>}
      {snapshot.projects.map(project => <article className="py-4" key={project.editorProjectId}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="break-words text-body-lg font-semibold text-text">{project.name}</h3>
          <span className={project.state === 'stale' || project.state === 'working' ? 'text-body-sm text-warning' : 'text-body-sm text-muted'}>{states[project.state]}</span>
        </div>
        <p className="mt-1 text-body-sm text-muted">{project.reason}</p>
        {project.checkpointVersion !== null && <p className="mt-2 text-body-sm text-muted">Revisão atual: {project.timelineVersion} · Checkpoint: {project.checkpointVersion} · Origem: {project.provider}</p>}
        {project.assetCount !== undefined && <p className="mt-1 text-body-sm text-muted">Inventário registrado: {project.assetCount} mídias · Checkpoint: {project.checkpointAssetCount ?? 'desconhecido'}. Estado físico atual não comprovado.</p>}
        {project.externalEvidence && <p className="mt-1 text-body-sm text-muted">
          Registros locais AI Studio: {project.externalEvidence.asyncCount ?? 'indisponível'} jobs, {project.externalEvidence.ledgerCount ?? 'indisponível'} reservas.
          {' '}{project.externalEvidence.pendingCount ?? '—'} pendentes, {project.externalEvidence.uncertainCount ?? '—'} incertos.
          {project.externalEvidence.changedSinceCheckpoint === true ? ' Alterados desde o checkpoint.' : ''} Não confirmam o estado remoto.
        </p>}
        {project.mediaEvidence && <p className="mt-1 text-body-sm text-muted">Evidência local da fronteira: {project.mediaEvidence.status === 'captured' ? 'hashes capturados' : project.mediaEvidence.status === 'empty' ? 'sem mídias registradas' : 'captura indisponível'} ({project.mediaEvidence.assetCount} mídias). Não comprova efeitos externos.</p>}
        {project.stages.length > 0 && <details className="mt-3">
          <summary className="cursor-pointer text-body-sm font-medium text-text">{project.stages.filter(s => s.status === 'done').length}/{project.stages.length} etapas registradas como concluídas</summary>
          <ul className="mt-2 max-h-64 space-y-2 overflow-auto">
            {project.stages.map(stage => <li key={stage.index} className="rounded-lg bg-elevated p-2 text-body-sm text-text">
              <span>{stage.title}</span><span className="block text-muted">{stage.startSec.toFixed(1)}–{stage.endSec.toFixed(1)} s · {stageStatus[stage.status]}</span>
            </li>)}
          </ul>
        </details>}
        <div className="mt-3 flex flex-wrap gap-2">
          {project.token && <button type="button" disabled={busy} className={button} onClick={() => void prepare(project)}>Preparar contexto de revisão</button>}
          <Link className={button} to={'/editor/' + encodeURIComponent(project.editorProjectId)}>Abrir Editor</Link>
        </div>
        {handoff?.editorProjectId === project.editorProjectId && <div className="mt-3 rounded-lg border border-border p-3">
          <label className="block text-body-sm font-medium text-text">Contexto operacional — somente leitura
            <textarea readOnly value={handoff.text} rows={9} className="mt-2 w-full rounded-lg border border-border bg-input p-3 text-body-sm text-text" />
          </label>
          <p className="mt-2 text-body-sm text-muted">Revise o texto antes de copiar. Escolha manualmente o provedor no Editor e não autorize a execução enquanto houver efeitos pendentes.</p>
          <button type="button" className={button + ' mt-2'} onClick={() => void copy()}>{copied ? 'Copiado' : 'Copiar contexto'}</button>
        </div>}
      </article>)}
    </div>}
  </section>
}
