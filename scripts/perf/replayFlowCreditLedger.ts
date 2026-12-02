/**
 * Reproduz os jobs reais do FlowPilot (%LOCALAPPDATA%\flowpilot\jobs) no razão de créditos e mostra quanto do
 * débito real seria atribuído por produção/modelo. Somente leitura.
 * Uso: npx vite-node scripts/perf/replayFlowCreditLedger.ts -- 2026-12-01T17:40:00Z
 */
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { FlowCreditLedger } from '../../src/shared/flowCreditLedger'

const since = Date.parse(process.argv.find((a) => /^\d{4}-\d\d-\d\dT/.test(a)) ?? '2026-12-01T00:00:00Z')
const dir = path.join(process.env.LOCALAPPDATA ?? '', 'flowpilot', 'jobs')
type Job = { id: string; status: string; createdAt: string; startedAt?: string; finishedAt?: string; balance?: number; request: { type: string; model?: string; outputs?: number; project?: string } }
const jobs: Job[] = readdirSync(dir)
  .filter((f) => f.endsWith('.json'))
  .map((f) => { try { return JSON.parse(readFileSync(path.join(dir, f), 'utf8')) as Job } catch { return null } })
  .filter((j): j is Job => !!j && Date.parse(j.createdAt) >= since && !!j.startedAt && j.request.type !== 'download')

type Ev = { at: number; kind: 'submit' | 'finish' | 'balance'; job: Job }
const ev: Ev[] = []
for (const j of jobs) {
  ev.push({ at: Date.parse(j.startedAt!), kind: 'submit', job: j })
  if (j.finishedAt) {
    ev.push({ at: Date.parse(j.finishedAt), kind: 'finish', job: j })
    if (typeof j.balance === 'number') ev.push({ at: Date.parse(j.finishedAt) + 1, kind: 'balance', job: j })
  }
}
ev.sort((a, b) => a.at - b.at)
const l = new FlowCreditLedger(undefined, { maxDebitDelayMs: 10 * 60_000 })
const runOf = (j: Job) => (j.request.project ?? 'sem-projeto').slice(0, 8)
const keyOf = (j: Job) => ({ model: j.request.model ?? '?', kind: (j.request.type === 'video' ? 'video' : 'image') as 'image' | 'video', outputs: j.request.outputs ?? 1, durationSec: j.request.type === 'video' ? 8 : undefined })
let first: number | null = null
let last: number | null = null
const perRun: Record<string, number> = {}
let unattributed = 0
for (const e of ev) {
  if (e.kind === 'submit') l.recordSubmit({ jobId: e.job.id, runId: runOf(e.job), costKey: keyOf(e.job), atMs: e.at })
  else if (e.kind === 'finish') l.recordFinish({ jobId: e.job.id, atMs: e.at, submittedToFlow: e.job.status === 'done' || /after|post_submit|timeout/i.test(JSON.stringify((e.job as unknown as { error?: unknown }).error ?? '')) })
  else {
    first ??= e.job.balance!
    last = e.job.balance!
    const r = l.recordBalance({ atMs: e.at, balance: e.job.balance! })
    for (const a of r.attributed) perRun[a.runId] = (perRun[a.runId] ?? 0) + a.amount
    unattributed += r.unattributed
  }
}
l.recordBalance({ atMs: Date.now(), balance: last ?? 0 })
const s = l.snapshot()
console.log(`jobs reproduzidos: ${jobs.length}; saldo ${first} → ${last} (queda ${(first ?? 0) - (last ?? 0)})`)
console.log('atribuído por projeto Flow:', perRun, '| total', Object.values(perRun).reduce((a, b) => a + b, 0))
console.log('não atribuído:', unattributed, s.unattributed.map((u) => `${new Date(u.atMs).toISOString().slice(11, 19)}=${u.amount}`).join(' '))
console.log('custo unitário aprendido:', s.unitCost)
console.log('jobs gratuitos comprovados:', s.jobs.filter((j) => j.settledFree).length, '| cobrados:', s.jobs.filter((j) => j.charged > 0).length)
