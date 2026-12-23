import { afterAll, beforeAll, test } from 'vitest'
import { build } from 'esbuild'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'
import { mkdtempSync, existsSync, writeFileSync, rmSync, renameSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { DatabaseSync } from 'node:sqlite'
import { NeuralDurableActionJournal } from './NeuralDurableActionJournal'
import { NeuralActionPlanService, canonicalTimelinePayloadHash } from './NeuralActionPlan'
import type { NeuralActionPlan, NeuralActionRecord, NeuralActionScope, NeuralLocalActionHost } from './NeuralActionPlan'

const scope: NeuralActionScope = { ownerUserId: 'owner-1', projectId: 'music-1', editorProjectId: 'editor-1' }
const other: NeuralActionScope = { ...scope, ownerUserId: 'owner-2' }
async function fixture() {
  const directory = mkdtempSync(join(tmpdir(), 'atlas-neural-journal-'))
  const path = join(directory, 'action-admissions.sqlite')
  const journals: NeuralDurableActionJournal[] = []
  const open = () => {
    const journal = new NeuralDurableActionJournal(path)
    journals.push(journal)
    return journal
  }
  let calls = 0
  let time = 1000
  let lookupPlan: NeuralActionPlan | null = null
  const host: NeuralLocalActionHost = {
    async assertAllowed() { return 'opt-in-1' },
    classify: () => 'local_free',
    async inspectClip() { return { version: 7, locked: false, applicable: true } },
    async assertExplicitConsent(_scope, _hash, confirmationId) { assert.equal(confirmationId, 'human-confirmed') },
    async dispatch(_scope, input) {
      calls++
      return { status: 'ok', requestId: input.requestId, data: {
        editorProjectId: input.editorProjectId, previousVersion: input.expectedVersion,
        newVersion: input.expectedVersion + 1, snapshotId: 'snapshot-1',
        payloadHash: canonicalTimelinePayloadHash(input),
      } }
    },
    async lookupCanonical(_scope, input) {
      if (!lookupPlan || lookupPlan.input.requestId !== input.requestId) return null
      return { status: 'ok', requestId: input.requestId, data: {
        editorProjectId: input.editorProjectId, previousVersion: input.expectedVersion,
        newVersion: input.expectedVersion + 1, snapshotId: 'canonical-snapshot',
        payloadHash: canonicalTimelinePayloadHash(input),
      } }
    },
  }
  const journal = open()
  const service = (j = journal) => new NeuralActionPlanService(j, host, () => time++)
  const approved = async (s = scope): Promise<NeuralActionPlan> => {
    const agent = service()
    const plan = await agent.proposeLock(s, 'clip-1', 7)
    await agent.approve(s, plan.id, plan.hash, 'human-confirmed')
    return plan
  }
  const close = async () => {
    for (const j of journals) await j.close()
    rmSync(directory, { recursive: true, force: true })
  }
  return { directory, path, journal, open, service, approved, close, calls: () => calls, revealCanonical: (plan: NeuralActionPlan) => { lookupPlan = plan } }
}
function started(plan: NeuralActionPlan): NeuralActionRecord { return { plan, revision: 2, state: 'started' } }

// Child processes run plain Node, which cannot resolve extensionless TypeScript imports:
// they load a bundle of the real journal, not a copy or a mock.
let sourceUrl = ''
let bundleDirectory = ''
beforeAll(async () => {
  bundleDirectory = mkdtempSync(join(tmpdir(), 'atlas-neural-journal-bundle-'))
  const outfile = join(bundleDirectory, 'journal.mjs')
  await build({ entryPoints: [join(__dirname, 'NeuralDurableActionJournal.ts')], outfile, bundle: true, platform: 'node', format: 'esm', logLevel: 'silent' })
  sourceUrl = pathToFileURL(outfile).href
})
afterAll(() => { rmSync(bundleDirectory, { recursive: true, force: true }) })
function child(script: string, args: unknown[] = []) {
  const code = `const args=JSON.parse(process.argv[1]); ${script}`
  const proc = spawn(process.execPath, ['--input-type=module', '-e', code, JSON.stringify(args)],
    { stdio: ['ignore', 'pipe', 'pipe'] })
  let stdout = '', stderr = ''
  proc.stdout.on('data', data => stdout += data)
  proc.stderr.on('data', data => stderr += data)
  const ready = new Promise<void>((resolve, reject) => {
    proc.stdout.on('data', () => { if (stdout.includes('READY')) resolve() })
    proc.once('error', reject)
    proc.once('exit', code => { if (!stdout.includes('READY')) reject(new Error(`child exited: ${code} ${stderr}`)) })
  })
  // Some child modes exit quickly rather than hold for a READY marker.
  void ready.catch(() => {})
  const exit = once(proc, 'close').then(([code, signal]) => ({ code, signal, stdout, stderr }))
  return { proc, ready, exit }
}
function casChild(path: string, plan: NeuralActionPlan, hold = false) {
  return child(`
    const { NeuralDurableActionJournal } = await import(args[0]);
    const j = new NeuralDurableActionJournal(args[1]); await j.initialize();
    const result = await j.compareAndSwap(args[2].id, 1, { plan: args[2], revision: 2, state: 'started' });
    await j.close(); console.log(result?'WIN':'LOSE');
    if(args[3]) { console.log('READY'); setInterval(()=>{},1000); }
  `, [sourceUrl, path, plan, hold])
}

test('construction is lazy; explicit initialization validates a real sqlite journal and persists all transitions', async () => {
  const f = await fixture()
  try {
    assert.equal(existsSync(f.path), false)
    await f.journal.initialize()
    assert.equal(existsSync(f.path), true)
    const plan = await f.approved()
    const old = await f.journal.read(plan.id)
    assert.equal(old?.state, 'approved')
    await f.journal.close()
    const reopened = f.open()
    assert.deepEqual(await reopened.read(plan.id), old)
    const completed = await f.service(reopened).execute(scope, plan.id, plan.hash)
    assert.equal(completed.state, 'succeeded')
    assert.equal(f.calls(), 1)
    await reopened.close()
    assert.deepEqual(await f.open().read(plan.id), completed)
  } finally { await f.close() }
})

test('list is exact owner/project/editor scoped, ordered, capped; shape and immutable transition enforced', async () => {
  const f = await fixture()
  try {
    const a = await f.approved(), b = await f.approved(), c = await f.approved(other)
    assert.deepEqual((await f.journal.list(scope, 1)).map(r => r.plan.id), [b.id])
    assert.deepEqual((await f.journal.list(scope)).map(r => r.plan.id), [b.id, a.id])
    assert.deepEqual((await f.journal.list(other)).map(r => r.plan.id), [c.id])
    assert.deepEqual(await f.journal.list({ ...scope, editorProjectId: 'unrelated' }), [])
    assert.deepEqual(await f.journal.list({ ...scope, projectId: 'unrelated' }), [])
    await assert.rejects(f.journal.list(scope, 101), /invalid_list/)
    assert.equal(await f.journal.create({ plan: a, revision: 0, state: 'proposed' }), false)
    const wrong = structuredClone(a); wrong.input.operations[0].clipId = 'tampered'
    await assert.rejects(f.journal.compareAndSwap(a.id, 1, started(wrong)), /invalid_record/)
    const good = started(a)
    assert.equal(await f.journal.compareAndSwap(a.id, 1, good), true)
    assert.deepEqual((await f.journal.list(scope, 1)).map(r => r.plan.id), [a.id]) // pending is older but always visible
    assert.equal(await f.journal.compareAndSwap(a.id, 1, good), false)
    assert.equal(await f.journal.compareAndSwap(a.id, 2, { plan: a, revision: 3, state: 'approved' }), false)
    assert.deepEqual(await f.journal.read(a.id), good)
  } finally { await f.close() }
})

test('cross-process competing CAS for one plan has exactly one winner', async () => {
  const f = await fixture()
  try {
    const plan = await f.approved()
    const results = await Promise.all([casChild(f.path, plan).exit, casChild(f.path, plan).exit, casChild(f.path, plan).exit])
    for (const result of results) assert.equal(result.code, 0, result.stderr)
    assert.equal(results.filter(r => r.stdout.includes('WIN')).length, 1)
    assert.equal(results.filter(r => r.stdout.includes('LOSE')).length, 2)
    assert.equal((await f.journal.read(plan.id))?.state, 'started')
  } finally { await f.close() }
})

test('cross-process scope fence stops competing different IDs and blocks create until evidence; scopes independent', async () => {
  const f = await fixture()
  try {
    const a = await f.approved(), b = await f.approved(), c = await f.approved(other)
    const results = await Promise.all([casChild(f.path, a).exit, casChild(f.path, b).exit])
    for (const result of results) assert.equal(result.code, 0, result.stderr)
    assert.equal(results.filter(r => r.stdout.includes('WIN')).length, 1)
    const all = await f.journal.list(scope)
    const running = all.find(r => r.state === 'started')!
    const losing = all.find(r => r.state === 'approved')!
    assert.ok(running && losing)
    await assert.rejects(f.approved(), /plan_not_persisted/)
    assert.equal(await f.journal.compareAndSwap(running.plan.id, 2, { plan: running.plan, revision: 3, state: 'uncertain' }), true)
    assert.equal(await f.journal.compareAndSwap(losing.plan.id, 1, started(losing.plan)), false)
    assert.equal(await f.journal.compareAndSwap(c.id, 1, started(c)), true)
    f.revealCanonical(running.plan)
    const completed = await f.service().reconcile(scope, running.plan.id)
    assert.equal(completed.state, 'succeeded')
    assert.equal(completed.receipt?.source, 'canonical_idempotency')
    assert.equal(f.calls(), 0)
    await f.approved() // its scope fence is clear, without releasing the other owner's fence
    assert.equal(await f.journal.compareAndSwap(losing.plan.id, 1, started(losing.plan)), true)
  } finally { await f.close() }
})

test('killed process after committed started CAS: no redispatch after restart', async () => {
  const f = await fixture()
  let proc: ReturnType<typeof casChild> | undefined
  try {
    const plan = await f.approved()
    proc = casChild(f.path, plan, true)
    await proc.ready
    proc.proc.kill('SIGKILL')
    await proc.exit
    await f.journal.close()
    const restarted = f.open()
    assert.equal((await restarted.read(plan.id))?.state, 'started')
    assert.equal((await f.service(restarted).execute(scope, plan.id, plan.hash)).state, 'started')
    assert.equal((await f.service(restarted).reconcile(scope, plan.id)).state, 'uncertain')
    assert.equal(f.calls(), 0)
  } finally {
    if (proc) { proc.proc.kill('SIGKILL'); await proc.exit }
    await f.close()
  }
})

test('killed process before COMMIT recovers complete prior record; no torn revision/head', async () => {
  const f = await fixture()
  let proc: ReturnType<typeof child> | undefined
  try {
    const plan = await f.approved()
    proc = child(`
      const { DatabaseSync } = await import('node:sqlite');
      const { createHash } = await import('node:crypto');
      const d = new DatabaseSync(args[0]);
      d.exec('PRAGMA journal_mode=DELETE; PRAGMA synchronous=EXTRA; BEGIN IMMEDIATE');
      const h = d.prepare('SELECT * FROM neural_action_head WHERE plan_id=?').get(args[1].id);
      const json = JSON.stringify({ plan: args[1], revision: 2, state: 'started' });
      const digest = createHash('sha256').update(JSON.stringify(['atlas-neural-journal-v1',args[1].id,2,h.digest,json])).digest('hex');
      d.prepare('INSERT INTO neural_action_revision VALUES (?,?,?,?,?)').run(args[1].id,2,h.digest,digest,json);
      d.prepare('UPDATE neural_action_head SET revision=2,digest=? WHERE plan_id=?').run(digest,args[1].id);
      console.log('READY'); setInterval(()=>{},1000);
    `, [f.path, plan])
    await proc.ready
    proc.proc.kill('SIGKILL')
    await proc.exit
    await f.journal.close()
    const reopened = f.open()
    assert.equal((await reopened.read(plan.id))?.state, 'approved')
    assert.equal(await reopened.compareAndSwap(plan.id, 1, started(plan)), true)
  } finally {
    if (proc) { proc.proc.kill('SIGKILL'); await proc.exit }
    await f.close()
  }
})

test('native SQLite commit failure under a reader lock poisons the adapter instead of dispatch/retry', { timeout: 15_000 }, async () => {
  const f = await fixture()
  let reader: DatabaseSync | undefined
  try {
    const plan = await f.approved()
    reader = new DatabaseSync(f.path)
    reader.exec('BEGIN')
    reader.prepare('SELECT * FROM neural_action_head').all() // retains shared lock until rollback
    await assert.rejects(f.service().execute(scope, plan.id, plan.hash), /locked|busy/i)
    assert.equal(f.calls(), 0)
    await assert.rejects(f.journal.read(plan.id), /unavailable/)
    reader.exec('ROLLBACK'); reader.close(); reader = undefined
    const reopened = f.open()
    assert.equal((await reopened.read(plan.id))?.state, 'approved')
  } finally {
    if (reader) { try { reader.exec('ROLLBACK') } finally { reader.close() } }
    await f.close()
  }
})

test('altered revision bytes, missing anchored tail, and forged head scope are fail-closed on initialization', async () => {
  for (const tamper of [
    (db: DatabaseSync, id: string) => db.prepare("UPDATE neural_action_revision SET record_json=json_set(record_json,'$.state','approved') WHERE plan_id=? AND revision=2").run(id),
    (db: DatabaseSync, id: string) => { db.exec('PRAGMA foreign_keys=OFF'); db.prepare('DELETE FROM neural_action_revision WHERE plan_id=? AND revision=2').run(id) },
    (db: DatabaseSync, id: string) => db.prepare("UPDATE neural_action_head SET owner_user_id='other-owner' WHERE plan_id=?").run(id),
  ]) {
    const f = await fixture()
    try {
      const plan = await f.approved()
      assert.equal(await f.journal.compareAndSwap(plan.id, 1, started(plan)), true)
      await f.journal.close()
      const db = new DatabaseSync(f.path)
      try { tamper(db, plan.id) } finally { db.close() }
      const reopened = f.open()
      await assert.rejects(reopened.initialize(), /integrity_failed/)
      await assert.rejects(reopened.read(plan.id), /unavailable/)
    } finally { await f.close() }
  }
})

test('existing empty/corrupt file is not reset; a live file replacement poisons the existing adapter', async () => {
  const f = await fixture()
  try {
    writeFileSync(f.path, '')
    await assert.rejects(f.journal.initialize(), /integrity_failed/)
    assert.equal(existsSync(f.path), true)
  } finally { await f.close() }
  const g = await fixture()
  try {
    const plan = await g.approved()
    // Different durable file identity after replacement, regardless of contents.
    try {
      renameSync(g.path, g.path + '.original')
    } catch (error) {
      // On Windows, the native DB/VFS may prevent replacement of its open file.
      // That protection is also an acceptable outcome.
      if (process.platform !== 'win32' ||
          !['EPERM', 'EACCES', 'EBUSY'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error
      assert.equal((await g.journal.read(plan.id))?.state, 'approved')
      return
    }
    writeFileSync(g.path, '')
    await assert.rejects(g.journal.read(plan.id), /replaced/)
    await assert.rejects(g.journal.read(plan.id), /unavailable/)
  } finally { await g.close() }
})


test('expanded typed payload survives real SQLite reopen without relaxing immutable hashes or scope', async () => {
  const f = await fixture()
  try {
    const service = f.service()
    const old = await f.approved()
    const fresh = await service.proposeAction(scope,
      { op: 'set_clip_visual', clipId: 'clip-1', scale: 1.125, opacity: 0.85, fit: 'contain' }, 7)
    await service.approve(scope, fresh.id, fresh.hash, 'human-confirmed')
    await f.journal.close()
    const reopened = f.open()
    await reopened.initialize()
    assert.equal((await reopened.read(old.id))?.plan.input.reason, 'Atlas Neural: bloquear clipe')
    assert.deepEqual((await reopened.read(fresh.id))?.plan, fresh)
    const forged = structuredClone(fresh)
    if (forged.input.operations[0].op !== 'set_clip_visual') throw new Error('test setup')
    forged.input.operations[0].opacity = 0.5
    await assert.rejects(reopened.compareAndSwap(forged.id, 1, started(forged)), /invalid_record/)
    assert.equal((await f.service(reopened).execute(scope, fresh.id, fresh.hash)).state, 'succeeded')
    assert.equal(f.calls(), 1)
  } finally { await f.close() }
})
