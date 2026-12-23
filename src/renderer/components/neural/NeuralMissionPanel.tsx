import { useEffect, useRef, useState } from 'react'
import { getAtlasApi, isElectronRuntime } from '../../lib/api'
import { NeuralActionFields } from './NeuralActionFields'
import type { NeuralActionRecord } from '../../../shared/neural/actions/common'
import { neuralActionSpec, parseNeuralProductionAction, type NeuralProductionPlanView, type NeuralProductionProject } from '../../../shared/neural/productionActions'
import { NEURAL_MISSION_STAGE_LABELS, type NeuralCheckAllResult, type NeuralMissionStage, type NeuralMissionStatus, type NeuralMissionTarget,
  type NeuralMissionView, type NeuralUnresolvedList } from '../../../shared/neural/missions'

const button = 'rounded-lg border border-border px-3 py-2 text-body-sm text-text hover:bg-hover disabled:opacity-50'
const primary = 'rounded-lg bg-accent px-3 py-2 text-body-sm font-semibold text-on-accent hover:bg-accent-hover disabled:opacity-50'
const field = 'mt-1 w-full rounded-lg border border-border bg-input px-3 py-2 text-body-sm text-text'
const TARGETS: Record<NeuralMissionTarget, string> = { export: 'Levar o clipe até a exportação final', publication: 'Levar o clipe até a agenda de publicação' }
const STATUS: Record<NeuralMissionStatus, string> = { completed: 'Concluída', actionable: 'Próximo passo disponível', manual: 'Depende de você', waiting: 'Aguardando resultado', stopped: 'Parada' }
const RESULT: Partial<Record<NeuralProductionPlanView['state'], string>> = { proposed: 'Confirmação cancelada. Nada foi iniciado.', observed: 'Efeito comprovado no Atlas.',
  submitted: 'Enviado. O resultado ainda precisa ser verificado.', rejected: 'Recusado antes de qualquer efeito.' }
const PENDING: Partial<Record<NeuralProductionPlanView['state'], string>> = { started: 'Iniciada, sem comprovação', uncertain: 'Resultado incerto', submitted: 'Aguardando resultado' }
function stageWord(s: NeuralMissionStage): { mark: string; word: string; tone: string } {
  if (s.state === 'done') return { mark: '✓', word: 'Pronta', tone: 'text-success' }
  if (s.state === 'ready') return { mark: '→', word: 'Liberada', tone: 'text-text' }
  return s.cause === 'in_progress' ? { mark: '…', word: 'Em andamento', tone: 'text-caution' }
    : s.cause === 'previous' ? { mark: '○', word: 'Aguarda etapa anterior', tone: 'text-muted' } : { mark: '!', word: 'Bloqueada', tone: 'text-caution' }
}

export function NeuralMissionPanel({ accountId }: { accountId: string }) {
  const api = getAtlasApi()
  const [projects, setProjects] = useState<NeuralProductionProject[]>([])
  const [projectId, setProjectId] = useState('')
  const [view, setView] = useState<NeuralMissionView | null>(null)
  const [unresolved, setUnresolved] = useState<NeuralUnresolvedList | null>(null)
  const [target, setTarget] = useState<NeuralMissionTarget>('export')
  const [note, setNote] = useState(''), [runId, setRunId] = useState('')
  const [draft, setDraft] = useState<NeuralActionRecord | null>(null)
  const [plan, setPlan] = useState<NeuralProductionPlanView | null>(null)
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('')
  const alive = useRef(true), running = useRef(false)
  const query = { expectedAccountId: accountId, projectId }

  function run(work: () => Promise<void>, message: string) {
    if (running.current) return
    running.current = true
    setBusy(true); setError(''); setNotice('')
    void work().catch(() => { if (alive.current) setError(message) }).finally(() => { running.current = false; if (alive.current) setBusy(false) })
  }
  function show(next: NeuralMissionView) {
    if (!alive.current) return
    setView(next); setPlan(null); setDraft(next.plan?.next.option ? { ...next.plan.next.option.action } : null)
  }
  const refresh = async (id = projectId) => show(await api.neural.getMission({ expectedAccountId: accountId, projectId: id }))
  const loadUnresolved = async () => { const next = await api.neural.listUnresolvedActions({ expectedAccountId: accountId }); if (alive.current) setUnresolved(next) }
  useEffect(() => {
    alive.current = true
    if (isElectronRuntime()) run(async () => {
      const list = await api.neural.listProductionProjects({ expectedAccountId: accountId })
      if (alive.current) setProjects(list)
      await loadUnresolved()
    }, 'Não foi possível consultar os projetos.')
    return () => { alive.current = false }
    // The parent remounts this panel when the account changes.
  }, [accountId])

  function choose(id: string) {
    setProjectId(id); setView(null); setPlan(null); setDraft(null); setRunId(''); setNote('')
    if (id) run(() => refresh(id), 'Não foi possível consultar a missão deste projeto.')
  }
  function prepare() {
    const action = parseNeuralProductionAction(draft)
    if (!action) return
    run(async () => { const next = await api.neural.proposeProductionAction({ ...query, action }); if (alive.current) setPlan(next) },
      'O plano não foi criado. Ative Ações nesta sessão e atualize a missão.')
  }
  function confirm() {
    if (!plan) return
    const reviewed = plan
    setPlan(null)
    run(async () => {
      const result = await api.neural.confirmProductionAction({ ...query, planId: reviewed.id, planHash: reviewed.hash })
      await refresh(); await loadUnresolved()
      if (alive.current) setNotice(RESULT[result.state] ?? 'Resultado registrado no histórico.')
    }, 'O resultado não foi confirmado. Verifique os pendentes antes de tentar de novo.')
  }
  function checkAll() {
    run(async () => {
      const result: NeuralCheckAllResult = await api.neural.checkAllUnresolvedActions({ expectedAccountId: accountId })
      if (!alive.current) return
      setUnresolved(result)
      setNotice(`${result.checked} verificada(s), ${result.resolved} com resultado comprovado.${result.notVerified ? ` ${result.notVerified} não puderam ser consultadas.` : ''} Nada foi reenviado.`)
      if (projectId) await refresh()
    }, 'A verificação não foi concluída. Ative Ações nesta sessão e tente de novo.')
  }

  const mission = view?.mission, steps = view?.plan, option = steps?.next.option ?? null
  const spec = neuralActionSpec(draft?.kind)
  const blocked = steps?.stages.filter(s => s.state === 'blocked' && s.cause !== 'previous').length ?? 0
  return <section className="mt-4 rounded-2xl bg-card p-5 sm:p-7" aria-label="Missões do Atlas Neural" aria-busy={busy}>
    <h2 className="text-title font-semibold text-text">Missões</h2>
    <p className="mt-1 max-w-prose text-body-sm text-muted">Escolha até onde levar o clipe. O Atlas confere o que já está pronto e indica o próximo passo. Cada ação ainda pede sua confirmação.</p>

    <label className="mt-5 block max-w-md text-body-sm text-text">Projeto
      <select className={field} value={projectId} disabled={busy} onChange={e => choose(e.target.value)}>
        <option value="">Selecione</option>{projects.map(p => <option key={p.projectId} value={p.projectId}>{p.label}</option>)}
      </select></label>

    {view && !mission && (view.runs.length === 0 ? <p className="mt-4 text-body-sm text-muted">Este projeto ainda não tem uma produção. Crie uma em Clipe com IA para começar uma missão.</p>
      : <form className="mt-5 max-w-md space-y-3" onSubmit={e => { e.preventDefault(); run(async () => show(await api.neural.startMission({ ...query, target, note, runId: runId || null })), 'A missão não foi criada. Confira a produção escolhida.') }}>
        <label className="block text-body-sm text-text">Objetivo
          <select className={field} value={target} disabled={busy} onChange={e => setTarget(e.target.value as NeuralMissionTarget)}>
            {(Object.keys(TARGETS) as NeuralMissionTarget[]).map(t => <option key={t} value={t}>{TARGETS[t]}</option>)}</select></label>
        {view.runs.length > 1 && <label className="block text-body-sm text-text">Produção
          <select className={field} value={runId} required disabled={busy} onChange={e => setRunId(e.target.value)}>
            <option value="">Selecione</option>{view.runs.map(r => <option key={r.runId} value={r.runId}>{r.label}</option>)}</select></label>}
        <label className="block text-body-sm text-text">Observação (opcional)
          <textarea className={field} rows={2} maxLength={300} value={note} disabled={busy} onChange={e => setNote(e.target.value)} /></label>
        <button type="submit" className={primary} disabled={busy}>Criar missão</button>
      </form>)}

    {mission && steps && <div className="mt-6 space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0"><h3 className="font-semibold text-text">{TARGETS[mission.target]}</h3>
          <p className="text-body-sm text-muted">{STATUS[steps.status]}{blocked ? ` · ${blocked} etapa(s) com impedimento` : ''}</p>
          {mission.note && <p className="mt-1 break-words text-body-sm text-text">{mission.note}</p>}</div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={button} disabled={busy} onClick={() => run(() => refresh(), 'Não foi possível atualizar a missão.')}>Atualizar</button>
          <button type="button" className={button} disabled={busy} onClick={() => run(async () => { show(await api.neural.endMission({ ...query, missionId: mission.id })); if (alive.current) setNotice('Missão encerrada. A produção não foi alterada.') }, 'A missão não foi encerrada.')}>Encerrar missão</button>
        </div>
      </div>

      <div><h4 className="font-semibold text-text">Próximo passo</h4>
        <p className="mt-1 max-w-prose text-body-sm text-text">{steps.next.message}</p>
        {option && !plan && <div className="mt-3 max-w-xl space-y-3">
          <p className="break-words text-body-sm text-text">{option.label}<span className="block text-muted">{option.detail}</span></p>
          {spec && draft && spec.fields.length > 0 && <NeuralActionFields spec={spec} action={draft} disabled={busy} onChange={setDraft} />}
          <button type="button" className={primary} disabled={busy || !parseNeuralProductionAction(draft)} onClick={prepare}>Gerar plano para revisão</button>
        </div>}
        {plan && <div className="mt-3 max-w-xl space-y-2">
          <p className="font-semibold text-text">{plan.title}</p>
          {plan.detail.map((line, i) => <p key={i} className="whitespace-pre-wrap break-words text-body-sm text-text">{line}</p>)}
          <p className="text-body-sm text-muted">Válido até {new Date(plan.expiresAt).toLocaleTimeString('pt-BR')}</p>
          <div className="flex flex-wrap gap-2"><button type="button" className={primary} disabled={busy} onClick={confirm}>Revisar e confirmar</button>
            <button type="button" className={button} disabled={busy} onClick={() => setPlan(null)}>Descartar</button></div>
        </div>}
      </div>

      {steps.stages.length > 0 && <div><h4 className="font-semibold text-text">Etapas</h4>
        <ol className="mt-2 divide-y divide-border">{steps.stages.map(s => { const w = stageWord(s); return <li key={s.id} className="flex gap-3 py-2.5" aria-current={s.id === steps.next.stage ? 'step' : undefined}>
          <span aria-hidden="true" className={'w-4 shrink-0 text-center ' + w.tone}>{w.mark}</span>
          <div className="min-w-0"><p className="text-body-sm text-text">{NEURAL_MISSION_STAGE_LABELS[s.id]} <span className={w.tone}>· {w.word}</span></p>
            <p className="break-words text-body-sm text-muted">{s.reason}</p></div></li> })}</ol></div>}
    </div>}

    {unresolved && (unresolved.items.length > 0 || unresolved.unreadableProjects > 0) && <div className="mt-6 border-t border-border pt-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0"><h3 className="font-semibold text-text">Resultados a verificar</h3>
          <p className="max-w-prose text-body-sm text-muted">Ações de todos os seus projetos que ainda não têm resultado comprovado. Verificar só consulta; nada é reenviado.</p></div>
        <button type="button" className={button} disabled={busy || unresolved.items.length === 0} onClick={checkAll}>Verificar todos</button>
      </div>
      <ul className="mt-2 divide-y divide-border">{unresolved.items.map(({ plan: p, projectLabel }) => <li key={p.id} className="py-2.5">
        <p className="break-words text-body-sm text-text">{p.title}</p>
        <p className="text-body-sm text-muted">{projectLabel} · {PENDING[p.state]} · {new Date(p.createdAt).toLocaleString('pt-BR')}</p></li>)}</ul>
      {unresolved.unreadableProjects > 0 && <p className="mt-2 text-body-sm text-caution">O histórico de {unresolved.unreadableProjects} projeto(s) não pôde ser lido.</p>}
    </div>}
    {busy && <p className="mt-3 text-body-sm text-muted" role="status">Consultando o Atlas…</p>}
    {error && <p className="mt-3 text-body-sm text-danger" role="alert">{error}</p>}
    {notice && <p className="mt-3 text-body-sm text-text" role="status">{notice}</p>}
  </section>
}
