import { useEffect, useRef, useState } from 'react'
import { LockKeyhole } from 'lucide-react'
import type { NeuralActionAccess, NeuralActionClips, NeuralActionProject, NeuralLockActionView } from '../../../shared/neural/contracts'
import { parseNeuralEditorAction, type NeuralEditorAction } from '../../../shared/neural/editorActions'
import { describeEditorActionChange } from '../../../shared/neural/editorActionPresentation'
import { getAtlasApi, isElectronRuntime } from '../../lib/api'
import {
  actionMatchesProject, actionMatchesProposal, canConfirmLockAction, canProposeLockAction,
  describeLockAction, hasUnresolvedAction, hasVerifiedActionReceipt, neuralActionScopeKey,
} from './neuralActionView'

const controlClass = 'rounded-lg border border-border px-3 py-2 min-h-10 text-body-sm text-text hover:bg-hover disabled:opacity-50'
const fieldClass = 'w-full min-w-0 rounded-lg border border-border bg-card px-3 py-2 text-body-sm text-text disabled:opacity-50'
const formatDate = (value: number) => new Date(value).toLocaleString('pt-BR')
const formatSec = (value: number) => value.toLocaleString('pt-BR', { maximumFractionDigits: 2 })

/** This panel is outside model/chat dispatch. Every native confirmation comes from the main process. */
export function NeuralActionPanel({ accountId }: { accountId: string }) {
  const api = getAtlasApi()
  const [access, setAccess] = useState<NeuralActionAccess | null>(null)
  const [projects, setProjects] = useState<NeuralActionProject[] | null>(null)
  const [projectKey, setProjectKey] = useState('')
  const [clips, setClips] = useState<NeuralActionClips | null>(null)
  const [clipId, setClipId] = useState('')
  const [operation, setOperation] = useState<NeuralEditorAction['op']>('set_clip_lock')
  const [values, setValues] = useState<Record<string, string>>({})
  function chooseClip(id: string) {
    setClipId(id); setProposal(null); setOperation('set_clip_lock')
    const c = clips?.clips.find(item => item.clipId === id)
    setValues({ fadeIn: String(c?.fadeIn ?? ''), fadeOut: String(c?.fadeOut ?? ''),
      scale: String(c?.scale ?? ''), opacity: String(c?.opacity ?? ''), fit: c?.fit ?? 'contain',
      start: String(c?.startSec ?? ''), inPoint: String(c?.inPoint ?? ''), outPoint: String(c?.outPoint ?? '') })
  }
  const [history, setHistory] = useState<NeuralLockActionView[] | null>(null)
  const [proposal, setProposal] = useState<NeuralLockActionView | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [now, setNow] = useState(Date.now)
  const revision = useRef(0)
  const pending = useRef(false)
  const mounted = useRef(false)

  const project = projects?.find(item => neuralActionScopeKey(item) === projectKey)
  const clip = clips?.clips.find(item => item.clipId === clipId)
  const enabled = access?.available === true && access.enabled === true
  const valueOf = (key: string) => values[key]?.trim() ? Number(values[key]) : NaN
  const requestedAction = !clip ? null : parseNeuralEditorAction(operation === 'set_clip_lock'
    ? { op: operation, clipId: clip.clipId, locked: true }
    : operation === 'set_fades' ? { op: operation, clipId: clip.clipId, fadeIn: valueOf('fadeIn'), fadeOut: valueOf('fadeOut') }
    : operation === 'set_clip_visual' ? { op: operation, clipId: clip.clipId, scale: valueOf('scale'), opacity: valueOf('opacity'), fit: values.fit }
    : operation === 'move_clip' ? { op: operation, clipId: clip.clipId, start: valueOf('start') }
    : { op: operation, clipId: clip.clipId, inPoint: valueOf('inPoint'), outPoint: valueOf('outPoint') })
  const reviewedChange = proposal?.action && clip ? describeEditorActionChange(proposal.action, clip) : null
  function numericField(key: string, label: string, min: number, max?: number, step = 0.01) {
    return <label className="block text-body-sm text-text">{label}
      <input type="number" className={'mt-1 ' + fieldClass} min={min} max={max} step={step}
        value={values[key] ?? ''} disabled={busy || !!proposal} onChange={event => setValues(v => ({ ...v, [key]: event.target.value }))}/>
    </label>
  }

  function resetSelection() {
    setProjects(null); setProjectKey('')
    setClips(null); setClipId('')
    setHistory(null); setProposal(null)
  }

  useEffect(() => {
    mounted.current = true
    // The parent keys this component by account; unmount discards any response from a prior account.
    const request = ++revision.current
    pending.current = true
    setBusy(true); setAccess(null); setError('')
    void Promise.resolve().then(() => {
      // Browser preview and old preload must remain non-operational; don't claim a working integration.
      if (!isElectronRuntime()) return { enabled: false, available: false, reason: 'Disponível somente no aplicativo desktop.' }
      return api.neural.getActionAccess({ expectedAccountId: accountId })
    }).then(result => {
      if (mounted.current && revision.current === request) setAccess(result)
    }).catch(() => {
      if (mounted.current && revision.current === request) setError('Não foi possível verificar a permissão de ações.')
    }).finally(() => {
      if (mounted.current && revision.current === request) {
        pending.current = false; setBusy(false)
      }
    })
    return () => { mounted.current = false; revision.current++; pending.current = false }
  }, [accountId, api])

  useEffect(() => {
    if (!proposal) return
    const timer = setInterval(() => setNow(Date.now()), 1_000)
    return () => clearInterval(timer)
  }, [proposal])

  function run(
    task: (isCurrent: () => boolean) => Promise<void>, failure: string,
  ) {
    if (pending.current || !mounted.current) return
    const request = ++revision.current
    pending.current = true
    setBusy(true); setError(''); setNotice('')
    const isCurrent = () => mounted.current && request === revision.current
    void task(isCurrent).catch(() => {
      if (isCurrent()) setError(failure)
    }).finally(() => {
      if (isCurrent()) { pending.current = false; setBusy(false) }
    })
  }

  function refreshAccess() {
    run(async isCurrent => {
      // A stale snapshot must not continue to enable local controls during a failed refresh.
      setAccess(null); resetSelection()
      const result = await api.neural.getActionAccess({ expectedAccountId: accountId })
      if (isCurrent()) setAccess(result)
    }, 'Não foi possível verificar a permissão de ações.')
  }

  function toggleAccess(nextEnabled: boolean) {
    if (!access || (nextEnabled && !access.available)) return
    run(async isCurrent => {
      setAccess(null); resetSelection()
      const result = await api.neural.setActionAccess({ expectedAccountId: accountId, enabled: nextEnabled })
      if (isCurrent()) setAccess(result)
    }, 'Permissão não confirmada. Consulte o estado novamente antes de qualquer ação.')
  }

  function loadProjects() {
    if (!enabled || !isElectronRuntime()) return
    run(async isCurrent => {
      resetSelection()
      const result = await api.neural.listActionProjects({ expectedAccountId: accountId })
      if (isCurrent()) setProjects(result)
    }, 'Não foi possível consultar os projetos autorizados nesta sessão.')
  }

  function selectProject(key: string) {
    if (pending.current) return
    setProjectKey(key); setClipId(''); setClips(null); setProposal(null); setHistory(null)
    setNotice(''); setError('')
  }

  function reloadSelection() {
    if (!enabled || !project) return
    const query = { expectedAccountId: accountId, projectId: project.projectId, editorProjectId: project.editorProjectId }
    run(async isCurrent => {
      // Invalidate stale clips and proposals before any read. History is never an execution source.
      setClips(null); setClipId(''); setHistory(null); setProposal(null)
      const items = await api.neural.listLockActions(query)
      if (!isCurrent()) return
      if (!items.every(item => actionMatchesProject(item, project))) throw Error('wrong_scope')
      setHistory(items)
      if (enabled && !hasUnresolvedAction(items)) {
        const current = await api.neural.listActionClips(query)
        if (isCurrent()) setClips(current)
      }
    }, 'Consulta incompleta. Atualize o projeto e o histórico antes de propor alterações.')
  }

  function propose() {
    if (!project || !clips || !clip || !requestedAction || proposal || !canProposeLockAction(access, history)) return
    const query = {
      expectedAccountId: accountId, projectId: project.projectId, editorProjectId: project.editorProjectId,
      action: requestedAction, expectedVersion: clips.version,
    }
    run(async isCurrent => {
      const result = await api.neural.proposeEditorAction(query)
      if (!isCurrent()) return
      const timestamp = Date.now()
      if (!actionMatchesProposal(result, project, query.action.clipId, query.expectedVersion, timestamp) ||
        JSON.stringify(parseNeuralEditorAction(result.action)) !== JSON.stringify(query.action)) {
        setHistory(null); setClips(null); setClipId('')
        throw Error('stale_or_invalid_proposal')
      }
      setNow(timestamp); setProposal(result)
    }, 'Não foi possível criar a proposta exata. Atualize os dados do projeto.')
  }

  function confirm() {
    if (!project || !clips || !clip || !proposal ||
      !canConfirmLockAction(access, history, proposal, project, clip.clipId, clips.version, Date.now())) return
    const reviewed = proposal
    const query = {
      expectedAccountId: accountId, projectId: project.projectId, editorProjectId: project.editorProjectId,
      planId: reviewed.planId, planHash: reviewed.planHash,
    }
    run(async isCurrent => {
      // Clear the only executable UI affordance before dispatch; failure cannot become an automatic retry.
      setProposal(null); setClips(null); setClipId(''); setHistory(null)
      const result = await api.neural.confirmLockAction(query)
      if (!isCurrent()) return
      if (!actionMatchesProject(result, project) || result.planId !== reviewed.planId ||
        result.planHash !== reviewed.planHash || result.clipId !== reviewed.clipId ||
        result.expectedVersion !== reviewed.expectedVersion ||
        JSON.stringify(parseNeuralEditorAction(result.action)) !== JSON.stringify(parseNeuralEditorAction(reviewed.action))) throw Error('invalid_plan_result')
      const items = await api.neural.listLockActions({ expectedAccountId: accountId, projectId: query.projectId, editorProjectId: query.editorProjectId })
      if (!isCurrent()) return
      if (!items.every(item => actionMatchesProject(item, project))) throw Error('wrong_scope')
      // Use canonical history, not guesses from the renderer's previous view.
      const matching = items.find(item => item.planId === result.planId && item.planHash === result.planHash)
      if (!matching) throw Error('missing_plan_history')
      setHistory(items); setNotice(describeLockAction(matching))
    }, 'Resultado não confirmado. Consulte o histórico; não reenvie a ação.')
  }

  function reconcile(item: NeuralLockActionView) {
    if (!enabled || !project || (item.state !== 'started' && item.state !== 'uncertain') || !actionMatchesProject(item, project)) return
    const query = {
      expectedAccountId: accountId, projectId: project.projectId, editorProjectId: project.editorProjectId,
      planId: item.planId,
    }
    run(async isCurrent => {
      setProposal(null); setClips(null); setClipId(''); setHistory(null)
      const result = await api.neural.reconcileLockAction(query)
      if (!isCurrent()) return
      if (!actionMatchesProject(result, project) || result.planId !== item.planId || result.planHash !== item.planHash) throw Error('wrong_result')
      const items = await api.neural.listLockActions({ expectedAccountId: accountId, projectId: query.projectId, editorProjectId: query.editorProjectId })
      if (!isCurrent()) return
      if (!items.every(plan => actionMatchesProject(plan, project))) throw Error('wrong_scope')
      const matching = items.find(plan => plan.planId === item.planId && plan.planHash === item.planHash)
      if (!matching) throw Error('missing_plan_history')
      setHistory(items); setNotice(describeLockAction(matching))
    }, 'Não foi possível provar o resultado. Nenhuma nova execução foi solicitada.')
  }

  function undo(item: NeuralLockActionView) {
    if (!enabled || !project || item.undo !== 'available' || !actionMatchesProject(item, project)) return
    const query = { expectedAccountId: accountId, projectId: project.projectId, editorProjectId: project.editorProjectId }
    run(async isCurrent => {
      setProposal(null); setClips(null); setClipId('')
      const result = await api.neural.undoEditorAction({ ...query, planId: item.planId })
      if (!isCurrent()) return
      if (!actionMatchesProject(result, project) || result.planId !== item.planId) throw Error('wrong_result')
      const items = await api.neural.listLockActions(query)
      if (!isCurrent()) return
      if (!items.every(plan => actionMatchesProject(plan, project))) throw Error('wrong_scope')
      setHistory(items)
      setNotice(result.undo === 'done' ? 'Alteração desfeita. A timeline voltou como estava.'
        : 'Nada foi desfeito: a timeline foi editada depois, e voltar apagaria essas edições.')
    }, 'Não foi possível desfazer. Atualize o histórico e confira se a IA não está usando este editor.')
  }

  return (
    <section aria-label="Ações locais do Atlas Neural" className="mt-4 rounded-2xl bg-card p-5 sm:p-7" aria-busy={busy}>
      <div className="flex flex-wrap items-start gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-elevated text-muted">
          <LockKeyhole aria-hidden="true" className="h-5 w-5" />
        </div>
        <div className="min-w-0 flex-1">
          <h2 className="text-title font-semibold text-text">Ações locais</h2>
          <p className="mt-1 text-body-sm text-muted">Esta autorização temporária vale para ações do Editor e propostas de produção. No Editor, bloqueio, fades, visual, movimento e trim são locais, sem geração ou cobrança. Cada ação de produção exige revisão e confirmação própria.</p>
        </div>
        {!access ? (
          <button type="button" className={controlClass} disabled={busy} onClick={refreshAccess}>Verificar permissão</button>
        ) : (
          <button type="button" className={controlClass}
            aria-pressed={access.enabled} disabled={busy || (!access.available && !access.enabled)}
            onClick={() => toggleAccess(!access.enabled)}>
            {access.enabled ? 'Desativar ações' : 'Ativar nesta sessão'}
          </button>
        )}
      </div>
      <p className="mt-3 text-body-sm text-muted" aria-live="polite">
        {access === null ? (busy ? 'Verificando…' : 'Permissão não verificada') : access.enabled
          ? (access.available ? 'Ativas nesta sessão — expiram em até 30 minutos ou na troca de sessão. Confirmação obrigatória por operação, inclusive produção.' : 'Execução indisponível — desative a permissão.')
          : 'Desativadas. Reative para consultar o histórico após reiniciar; a permissão não é mantida entre sessões.'}
        {access?.reason && <span className="block">{access.reason}</span>}
      </p>
      {access && <button type="button" className={controlClass + ' mt-2'} disabled={busy || !isElectronRuntime()} onClick={refreshAccess}>Verificar estado da permissão</button>}
      {enabled && (
        <div className="mt-4 border-t border-border-soft pt-4">
          <button type="button" className={controlClass} disabled={busy || !isElectronRuntime()} onClick={loadProjects}>Consultar projetos autorizados</button>
          {projects !== null && (
            <label className="mt-3 block text-body-sm text-text">
              Projeto do Editor
              <select aria-label="Projeto do Editor" className={'mt-1 ' + fieldClass} value={projectKey} disabled={busy} onChange={event => selectProject(event.target.value)}>
                <option value="">Selecione um projeto</option>
                {projects.map(item => <option key={neuralActionScopeKey(item)} value={neuralActionScopeKey(item)}>{item.label}</option>)}
              </select>
            </label>
          )}
          {projects?.length === 0 && <p className="mt-2 text-body-sm text-muted">Nenhum projeto elegível encontrado.</p>}
          {project && <div className="mt-3">
            <button type="button" className={controlClass} disabled={busy} onClick={reloadSelection}>
              Consultar clipes e histórico
            </button>
            {history && hasUnresolvedAction(history) && <p role="status" className="mt-2 text-body-sm text-text">
              Existe uma ação sem resultado comprovado neste projeto. Consulte a evidência ou reconcilie quando disponível antes de propor outra.
            </p>}
          </div>}
          {enabled && clips && history && !hasUnresolvedAction(history) && (
            <div className="mt-4">
              <p className="text-body-sm text-muted">Versão consultada da timeline: {clips.version}</p>
              <label className="mt-2 block text-body-sm text-text">
                Clipe desbloqueado
                <select aria-label="Clipe desbloqueado" className={'mt-1 ' + fieldClass} disabled={busy || !!proposal} value={clipId}
                  onChange={event => chooseClip(event.target.value)}>
                  <option value="">Selecione um clipe</option>
                  {clips.clips.map(item => (
                    <option key={item.clipId} value={item.clipId}>{item.label}
                      {typeof item.startSec === 'number' && typeof item.endSec === 'number' ? ' · ' + formatSec(item.startSec) + '–' + formatSec(item.endSec) + ' s' : ''}
                      {' · ' + item.clipId}
                    </option>
                  ))}
                </select>
              </label>
              {clips.clips.length === 0 && <p className="mt-2 text-body-sm text-muted">Nenhum clipe desbloqueado elegível nesta consulta.</p>}
              {clip && <div className="mt-3 space-y-3">
                <label className="block text-body-sm text-text">Ação
                  <select className={'mt-1 '+fieldClass} value={operation} disabled={busy || !!proposal}
                    onChange={e => setOperation(e.target.value as NeuralEditorAction['op'])}>
                    <option value="set_clip_lock">Bloquear clipe</option>
                    <option value="set_fades">Ajustar fades</option>
                    <option value="set_clip_visual">Ajustar visual</option>
                    <option value="move_clip">Mover na mesma faixa</option>
                    <option value="trim_clip">Ajustar entrada/saída</option>
                  </select>
                </label>
                {operation === 'set_fades' && <div className="grid grid-cols-2 gap-2">{numericField('fadeIn','Fade in (s)',0,4)}{numericField('fadeOut','Fade out (s)',0,4)}</div>}
                {operation === 'set_clip_visual' && <div className="space-y-2">
                  <div className="grid grid-cols-2 gap-2">{numericField('scale','Escala (×)',0.1,4)}{numericField('opacity','Opacidade (0 a 1)',0,1)}</div>
                  <label className="block text-body-sm text-text">Encaixe<select className={'mt-1 '+fieldClass} value={values.fit} onChange={e=>setValues(v=>({...v,fit:e.target.value}))} disabled={busy||!!proposal}><option value="cover">Preencher</option><option value="contain">Conter</option></select></label>
                </div>}
                {operation === 'move_clip' && numericField('start','Novo início na timeline (s)',0)}
                {operation === 'trim_clip' && <div className="grid grid-cols-2 gap-2">{numericField('inPoint','Entrada na mídia (s)',0)}{numericField('outPoint','Saída na mídia (s)',0.01)}</div>}
              </div>}
              {!proposal && <button type="button" className={controlClass + ' mt-3'} disabled={busy || !clip || !requestedAction || !canProposeLockAction(access, history)} onClick={propose}>
                Propor alteração
              </button>}
            </div>
          )}
          {enabled && project && clips && clip && proposal && (
            <div className="mt-4 rounded-xl border border-border p-4">
              <h3 className="font-medium text-text">Revisar alteração</h3>
              <dl className="mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-body-sm">
                <dt className="text-muted">Projeto</dt><dd className="break-all text-text">{project.label} ({proposal.projectId})</dd>
                <dt className="text-muted">Editor</dt><dd className="break-all text-text">{proposal.editorProjectId}</dd>
                <dt className="text-muted">Clipe</dt><dd className="break-all text-text">{clip.label} ({proposal.clipId})</dd>
                <dt className="text-muted">Versão esperada</dt><dd className="text-text">{proposal.expectedVersion}</dd>
                <dt className="text-muted">Operação</dt><dd className="text-text">{reviewedChange?.title ?? 'Bloquear clipe'}</dd>
                <dt className="text-muted">Antes</dt><dd className="text-text">{reviewedChange?.before ?? 'Desbloqueado'}</dd>
                <dt className="text-muted">Depois</dt><dd className="text-text">{reviewedChange?.after ?? 'Bloqueado'}</dd>
                <dt className="text-muted">Expira</dt><dd className="text-text">{formatDate(proposal.expiresAt)}</dd>
                <dt className="text-muted">Plano</dt><dd className="break-all font-mono text-text">{proposal.planId}</dd>
                <dt className="text-muted">Hash</dt><dd className="break-all font-mono text-text">{proposal.planHash}</dd>
              </dl>
              {now >= proposal.expiresAt && <p className="mt-2 text-body-sm text-danger" role="status">Proposta expirada. Atualize a consulta.</p>}
              <div className="mt-4 flex flex-wrap gap-2">
                <button type="button" className="min-h-10 rounded-lg bg-accent px-4 py-2 text-body-sm font-semibold text-on-accent hover:bg-accent-hover disabled:opacity-50"
                  disabled={busy || !canConfirmLockAction(access, history, proposal, project, clip.clipId, clips.version, now)} onClick={confirm}>Revisar e confirmar na janela do aplicativo</button>
                <button type="button" className={controlClass} disabled={busy} onClick={() => { setProposal(null); setClips(null); setClipId(''); setHistory(null) }}>Descartar revisão</button>
              </div>
            </div>
          )}
          {project && history !== null && (
            <div className="mt-5 border-t border-border-soft pt-4">
              <h3 className="font-medium text-text">Histórico de ações locais</h3>
              {history.length === 0 ? <p className="mt-2 text-body-sm text-muted">Nenhuma ação registrada nesta consulta.</p> : (
                <ul className="mt-3 space-y-2">
                  {history.map(item => (
                    <li key={item.planId} className="rounded-lg border border-border p-3">
                      <p className="font-medium text-text">{describeLockAction(item)}</p>
                      <p className="mt-1 break-all text-body-sm text-muted">{(item.actions?.length ?? 0) > 1 ? `Pacote de ${item.actions!.length} ajustes` : <>{item.action ? describeEditorActionChange(item.action, {}).title + ' · ' : ''}Clipe {item.clipId}</>} · versão {item.expectedVersion} · {formatDate(item.createdAt)}</p>
                      <p className="break-all text-body-sm text-muted">Plano {item.planId}</p>
                      {hasVerifiedActionReceipt(item) && item.receipt && (
                        <dl className="mt-2 space-y-1 text-body-sm text-text">
                          <div><dt className="inline text-muted">Versão: </dt><dd className="inline">{item.receipt.previousVersion} → {item.receipt.newVersion}</dd></div>
                          <div><dt className="inline text-muted">Evidência: </dt><dd className="inline">{item.receipt.source === 'broker_response' ? 'Resultado do broker' : 'Reconciliação local'}</dd></div>
                          <div className="break-all"><dt className="inline text-muted">Snapshot: </dt><dd className="inline">{item.receipt.snapshotId}</dd></div>
                          <div><dt className="inline text-muted">Verificado em: </dt><dd className="inline">{formatDate(item.receipt.observedAt)}</dd></div>
                        </dl>
                      )}
                      {hasVerifiedActionReceipt(item) && <p className="mt-2 text-body-sm text-muted">A evidência confirma o resultado observado, não a persistência do projeto; confira a timeline no Editor após reiniciar.</p>}
                      {item.undo === 'available' && <button type="button" className={controlClass + ' mt-2'} disabled={busy || !enabled} onClick={() => undo(item)}>Desfazer</button>}
                      {item.undo === 'done' && <p className="mt-2 text-body-sm text-text">Desfeita. A timeline voltou para a versão anterior a esta ação.</p>}
                      {(item.state === 'started' || item.state === 'uncertain') && (
                        <button type="button" className={controlClass + ' mt-2'} disabled={busy || !enabled} onClick={() => reconcile(item)}>Reconciliar evidência (não executar)</button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      )}
      {busy && <p className="mt-3 text-body-sm text-muted" role="status">Consultando operação local…</p>}
      {notice && <p className="mt-3 text-body-sm text-text" role="status">{notice}</p>}
      {error && <p className="mt-3 text-body-sm text-danger" role="alert">{error}</p>}
    </section>
  )
}
