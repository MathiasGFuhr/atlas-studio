import { parseNeuralEditorAction, neuralEditorActionReason } from '../../../shared/neural/editorActions'
import { createHash } from 'node:crypto'
import { lstatSync } from 'node:fs'
import { dirname, isAbsolute, resolve } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import type { NeuralActionJournal, NeuralActionRecord, NeuralActionScope } from './NeuralActionPlan'

// Only authorization metadata, not the canonical project DB, a tool executor,
// billing ledger, or production/job queue. Never receive a path from IPC or LLM.
const APPLICATION_ID = 0x4e414a31 // NAJ1
const SCHEMA_VERSION = 1
const MAX_RECORD_BYTES = 16 * 1024
const MAX_LIST = 100
const GENESIS = '0'.repeat(64)
const STATE_ORDER = ['proposed', 'approved', 'started', 'uncertain', 'succeeded'] as const

const REVISION_SQL = `CREATE TABLE neural_action_revision (
  plan_id TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK(revision BETWEEN 0 AND 4),
  previous_digest TEXT NOT NULL CHECK(length(previous_digest) = 64),
  digest TEXT NOT NULL CHECK(length(digest) = 64),
  record_json TEXT NOT NULL CHECK(length(record_json) BETWEEN 2 AND 16384 AND json_valid(record_json)),
  PRIMARY KEY(plan_id, revision)
) STRICT, WITHOUT ROWID`
const HEAD_SQL = `CREATE TABLE neural_action_head (
  plan_id TEXT PRIMARY KEY,
  owner_user_id TEXT NOT NULL,
  project_id TEXT NOT NULL,
  editor_project_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  revision INTEGER NOT NULL CHECK(revision BETWEEN 0 AND 4),
  digest TEXT NOT NULL CHECK(length(digest) = 64),
  FOREIGN KEY(plan_id, revision) REFERENCES neural_action_revision(plan_id, revision)
) STRICT, WITHOUT ROWID`
const SCOPE_INDEX_SQL = `CREATE INDEX neural_action_scope ON neural_action_head
  (owner_user_id, project_id, editor_project_id, created_at DESC, plan_id DESC)`
const EXPECTED_SCHEMA = new Map([
  ['neural_action_revision', REVISION_SQL],
  ['neural_action_head', HEAD_SQL],
  ['neural_action_scope', SCOPE_INDEX_SQL],
])

function fail(message: string): never { throw new Error(message) }
function corrupt(): never { return fail('neural_journal_integrity_failed') }
function object(x: unknown): x is Record<string, unknown> {
  return x !== null && typeof x === 'object' && !Array.isArray(x)
}
function exactKeys(x: Record<string, unknown>, keys: string[]): boolean {
  return Object.keys(x).length === keys.length && keys.every(k => Object.prototype.hasOwnProperty.call(x, k))
}
function validIdentifier(x: unknown): x is string {
  return typeof x === 'string' && x.length >= 1 && x.length <= 160 && x === x.trim()
    && !/[\x00-\x1f\x7f]/.test(x) && Buffer.from(x, 'utf8').toString('utf8') === x
}
function digest(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex')
}
function isDigest(x: unknown): x is string { return typeof x === 'string' && /^[0-9a-f]{64}$/.test(x) }
function validScope(scope: unknown): scope is NeuralActionScope {
  return object(scope) && exactKeys(scope, ['ownerUserId', 'projectId', 'editorProjectId'])
    && validIdentifier(scope.ownerUserId) && validIdentifier(scope.projectId) && validIdentifier(scope.editorProjectId)
}
function sameScope(a: NeuralActionScope, b: NeuralActionScope): boolean {
  return a.ownerUserId === b.ownerUserId && a.projectId === b.projectId && a.editorProjectId === b.editorProjectId
}
function validRecord(x: unknown): x is NeuralActionRecord {
  if (!object(x) || !object(x.plan)) return false
  const p = x.plan
  const input = p.input
  const revision = x.revision
  if (!Number.isSafeInteger(revision) || typeof revision !== 'number' || revision < 0 || revision > 4 ||
    typeof x.state !== 'string' || !STATE_ORDER.includes(x.state as typeof STATE_ORDER[number]) ||
    !validIdentifier(p.id) || !validScope(p.scope) ||
    p.operation !== 'timeline_apply_patch' || !validIdentifier(p.actionConsentId) ||
    !exactKeys(p, ['id','scope','operation','actionConsentId','input','createdAt','expiresAt','hash']) ||
    !Number.isSafeInteger(p.createdAt) || typeof p.createdAt !== 'number' ||
    p.expiresAt !== p.createdAt + 5 * 60_000 || !isDigest(p.hash) ||
    !object(input) || !exactKeys(input, ['projectId','editorProjectId','requestId','expectedVersion','reason','operations']) ||
    input.projectId !== p.scope.projectId || input.editorProjectId !== p.scope.editorProjectId ||
    input.requestId !== `neural-${p.id}` ||
    !Number.isSafeInteger(input.expectedVersion) || typeof input.expectedVersion !== 'number' || input.expectedVersion <= 0 ||
    !Array.isArray(input.operations) || input.operations.length !== 1 || !object(input.operations[0])) return false
  const op = parseNeuralEditorAction(input.operations[0])
  if (!op || !validIdentifier(op.clipId) || input.reason !== neuralEditorActionReason(op)) return false
  // The hash format is shared with NeuralActionPlan, including normalized key order;
  // the service independently revalidates the canonical hashes before admission.
  const { ownerUserId, projectId, editorProjectId } = p.scope
  const expectedHash = digest({
    schemaVersion: 1, id: p.id, scope: { ownerUserId, projectId, editorProjectId },
    operation: p.operation, actionConsentId: p.actionConsentId, requestId: input.requestId,
    payload: { projectId: input.projectId, editorProjectId: input.editorProjectId, expectedVersion: input.expectedVersion,
      operations: [op], reason: input.reason },
    createdAt: p.createdAt, expiresAt: p.expiresAt,
  })
  if (p.hash !== expectedHash) return false
  if (x.state !== 'succeeded') return exactKeys(x, ['revision','state','plan'])
  const r = x.receipt
  return exactKeys(x, ['revision','state','plan','receipt']) && object(r) &&
    exactKeys(r, ['planId','planHash','requestId','observedAt','source','previousVersion','newVersion','snapshotId','hash']) &&
    r.planId === p.id && r.planHash === p.hash && r.requestId === input.requestId &&
    Number.isSafeInteger(r.observedAt) && (r.source === 'broker_response' || r.source === 'canonical_idempotency') &&
    r.previousVersion === input.expectedVersion && r.newVersion === input.expectedVersion + 1 &&
    validIdentifier(r.snapshotId) && isDigest(r.hash) && r.hash === digest({
      schemaVersion: 1, planId: r.planId, planHash: r.planHash, requestId: r.requestId,
      observedAt: r.observedAt, source: r.source, previousVersion: r.previousVersion, newVersion: r.newVersion,
      snapshotId: r.snapshotId,
    })
}
function transitionAllowed(previous: NeuralActionRecord, next: NeuralActionRecord): boolean {
  if (previous.revision + 1 !== next.revision || JSON.stringify(previous.plan) !== JSON.stringify(next.plan)) return false
  switch (previous.state) {
    case 'proposed': return next.state === 'approved'
    case 'approved': return next.state === 'started'
    case 'started': return next.state === 'uncertain' || next.state === 'succeeded'
    case 'uncertain': return next.state === 'succeeded' && next.receipt?.source === 'canonical_idempotency'
    case 'succeeded': return false
  }
}
function rowDigest(planId: string, revision: number, previousDigest: string, json: string): string {
  return digest(['atlas-neural-journal-v1', planId, revision, previousDigest, json])
}
function serialize(record: NeuralActionRecord): string {
  if (!validRecord(record)) fail('neural_journal_invalid_record')
  const json = JSON.stringify(record)
  if (Buffer.byteLength(json, 'utf8') > MAX_RECORD_BYTES) fail('neural_journal_record_too_large')
  // Snapshot input before the async database open; no mutation while waiting.
  return json
}
function assertSafeExistingFile(file: string): boolean {
  try {
    const stat = lstatSync(file)
    if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1) fail('neural_journal_unsafe_path')
    return true
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
    throw error
  }
}
function normalizeSchema(x: string): string { return x.replace(/\s+/g, ' ').trim() }

export class NeuralDurableActionJournal implements NeuralActionJournal {
  private readonly databasePath: string
  private opening?: Promise<DatabaseSync>
  private fileIdentity?: { dev: bigint; ino: bigint }
  private broken = false
  private closed = false

  constructor(databasePath: string) {
    if (!isAbsolute(databasePath) || resolve(databasePath) !== databasePath) fail('neural_journal_unsafe_path')
    this.databasePath = databasePath
  }

  /** Explicit opt-in can call initialize() to prove availability before exposing action routes.
   * No import of node:sqlite or disk access happens at module load or construction. */
  async initialize(): Promise<void> { await this.database() }

  private checkPaths(): boolean {
    const directory = lstatSync(dirname(this.databasePath))
    if (!directory.isDirectory() || directory.isSymbolicLink()) fail('neural_journal_unsafe_path')
    const existed = assertSafeExistingFile(this.databasePath)
    assertSafeExistingFile(`${this.databasePath}-journal`)
    // No WAL or SHM companions in this format. Their presence means unexpected mode.
    if (assertSafeExistingFile(`${this.databasePath}-wal`) || assertSafeExistingFile(`${this.databasePath}-shm`)) {
      fail('neural_journal_unexpected_sidecar')
    }
    return existed
  }
  private checkIdentity(): void {
    const stat = lstatSync(this.databasePath, { bigint: true })
    if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1n) fail('neural_journal_unsafe_path')
    const identity = { dev: stat.dev, ino: stat.ino }
    if (this.fileIdentity && (identity.dev !== this.fileIdentity.dev || identity.ino !== this.fileIdentity.ino)) {
      fail('neural_journal_replaced')
    }
    this.fileIdentity = identity
  }
  private async open(): Promise<DatabaseSync> {
    let db: DatabaseSync | undefined
    try {
      // Electron/Node that lacks the native module fails closed; no sql.js/JSON fallback.
      const { DatabaseSync } = await import('node:sqlite')
      const existed = this.checkPaths()
      db = new DatabaseSync(this.databasePath)
      this.checkIdentity()
      db.exec('PRAGMA busy_timeout=5000; PRAGMA trusted_schema=OFF; PRAGMA foreign_keys=ON')
      // Do not convert a journal with unexpected schema or mode, and do not delete
      // a prior hot rollback journal; SQLite itself recovers it on open.
      const mode = db.prepare('PRAGMA journal_mode').get()?.journal_mode
      if (mode !== 'delete') fail('neural_journal_unexpected_mode')
      // EXTRA is FULL + rollback-journal directory sync in DELETE mode.
      db.exec('PRAGMA synchronous=EXTRA; PRAGMA fullfsync=ON')
      if (db.prepare('PRAGMA synchronous').get()?.synchronous !== 3 ||
          db.prepare('PRAGMA foreign_keys').get()?.foreign_keys !== 1 ||
          db.prepare('PRAGMA trusted_schema').get()?.trusted_schema !== 0) fail('neural_journal_unsafe_configuration')

      db.exec('BEGIN IMMEDIATE')
      const application = db.prepare('PRAGMA application_id').get()?.application_id
      const version = db.prepare('PRAGMA user_version').get()?.user_version
      const tables = db.prepare("SELECT name FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%'").all()
      if (!existed && application === 0 && version === 0 && tables.length === 0) {
        db.exec(`${REVISION_SQL}; ${HEAD_SQL}; ${SCOPE_INDEX_SQL}; PRAGMA application_id=${APPLICATION_ID}; PRAGMA user_version=${SCHEMA_VERSION}`)
      } else if (application !== APPLICATION_ID || version !== SCHEMA_VERSION) {
        // A zero-byte/existing unknown file, old schema or corruption is not
        // silently reset/recreated/migrated.
        corrupt()
      }
      this.assertSchema(db)
      const integrity = db.prepare('PRAGMA integrity_check(1)').all()
      if (integrity.length !== 1 || integrity[0].integrity_check !== 'ok' ||
          db.prepare('PRAGMA foreign_key_check').all().length !== 0) corrupt()
      this.assertAnchors(db)
      // Validate every stored chain on explicit initialization, not only opened IDs.
      for (const row of db.prepare('SELECT plan_id FROM neural_action_head').all()) {
        if (!validIdentifier(row.plan_id) || !this.load(db, row.plan_id)) corrupt()
      }
      db.exec('COMMIT')
      this.checkIdentity()
      return db
    } catch (error) {
      this.broken = true
      if (db) {
        try { db.exec('ROLLBACK') } catch { /* no rollback or uncertain commit */ }
        try { db.close() } catch { /* still poisoned */ }
      }
      throw error
    }
  }

  private assertSchema(db: DatabaseSync): void {
    const rows = db.prepare("SELECT name, sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%'").all()
    if (rows.length !== EXPECTED_SCHEMA.size) corrupt()
    for (const row of rows) {
      if (typeof row.name !== 'string' || typeof row.sql !== 'string') corrupt()
      const expected = EXPECTED_SCHEMA.get(row.name)
      if (!expected || normalizeSchema(row.sql) !== normalizeSchema(expected)) corrupt()
    }
  }
  private assertAnchors(db: DatabaseSync): void {
    // Verify anchors before every operation: no orphan history, missing/torn
    // head, out-of-scope head or silently hidden tail due to damaged metadata.
    const orphan = db.prepare(`SELECT 1 FROM neural_action_revision r LEFT JOIN neural_action_head h ON r.plan_id=h.plan_id
      WHERE h.plan_id IS NULL OR r.revision>h.revision LIMIT 1`).get()
    const damaged = db.prepare(`SELECT 1 FROM neural_action_head h
      LEFT JOIN neural_action_revision r ON r.plan_id=h.plan_id AND r.revision=h.revision
      WHERE r.plan_id IS NULL OR h.digest<>r.digest
        OR json_extract(r.record_json,'$.plan.id') IS NOT h.plan_id
        OR json_extract(r.record_json,'$.plan.scope.ownerUserId') IS NOT h.owner_user_id
        OR json_extract(r.record_json,'$.plan.scope.projectId') IS NOT h.project_id
        OR json_extract(r.record_json,'$.plan.scope.editorProjectId') IS NOT h.editor_project_id
        OR json_extract(r.record_json,'$.plan.createdAt') IS NOT h.created_at LIMIT 1`).get()
    if (orphan || damaged) corrupt()
  }

  private async database(): Promise<DatabaseSync> {
    if (this.closed || this.broken) fail('neural_journal_unavailable')
    this.opening ??= this.open()
    const db = await this.opening
    if (this.closed || this.broken) fail('neural_journal_unavailable')
    return db
  }

  private async transaction<T>(write: boolean, body: (db: DatabaseSync) => T): Promise<T> {
    const db = await this.database()
    try {
      if (!this.checkPaths()) corrupt()
      this.checkIdentity()
      db.exec(write ? 'BEGIN IMMEDIATE' : 'BEGIN')
      this.assertSchema(db)
      this.assertAnchors(db)
      const result = body(db)
      // No success to caller until SQLite reports the synchronous commit.
      db.exec('COMMIT')
      this.checkIdentity()
      return result
    } catch (error) {
      // An I/O/commit error has an uncertain outcome. Never replay the write,
      // assume absence, or let this instance make another admission.
      this.broken = true
      try { db.exec('ROLLBACK') } catch { /* uncertain result */ }
      try { db.close() } catch { /* retain poisoned state */ }
      throw error
    }
  }

  private load(db: DatabaseSync, id: string): { record: NeuralActionRecord; digest: string } | null {
    const head = db.prepare('SELECT * FROM neural_action_head WHERE plan_id=?').get(id)
    const rows = db.prepare('SELECT * FROM neural_action_revision WHERE plan_id=? ORDER BY revision').all(id)
    if (!head) {
      if (rows.length) corrupt()
      return null
    }
    if (!Number.isSafeInteger(head.revision) || typeof head.revision !== 'number' ||
        head.revision < 0 || head.revision > 4 || rows.length !== head.revision + 1) corrupt()
    let previous: NeuralActionRecord | undefined
    let previousDigest = GENESIS
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i]
      if (row.plan_id !== id || row.revision !== i || row.previous_digest !== previousDigest ||
          typeof row.record_json !== 'string' || Buffer.byteLength(row.record_json, 'utf8') > MAX_RECORD_BYTES ||
          row.digest !== rowDigest(id, i, previousDigest, row.record_json)) corrupt()
      const value: unknown = JSON.parse(row.record_json)
      if (!validRecord(value) || value.revision !== i || value.plan.id !== id ||
          (!previous && (i !== 0 || value.state !== 'proposed')) ||
          (previous && !transitionAllowed(previous, value))) corrupt()
      const scope = value.plan.scope
      if (scope.ownerUserId !== head.owner_user_id || scope.projectId !== head.project_id ||
          scope.editorProjectId !== head.editor_project_id || value.plan.createdAt !== head.created_at) corrupt()
      previous = value
      previousDigest = row.digest as string
    }
    if (!previous || previousDigest !== head.digest) corrupt()
    return { record: previous, digest: previousDigest }
  }

  private scopeRecords(db: DatabaseSync, scope: NeuralActionScope): NeuralActionRecord[] {
    const rows = db.prepare(`SELECT plan_id FROM neural_action_head
      WHERE owner_user_id=? AND project_id=? AND editor_project_id=? ORDER BY created_at DESC,plan_id DESC`)
      .all(scope.ownerUserId, scope.projectId, scope.editorProjectId)
    return rows.map(row => {
      if (!validIdentifier(row.plan_id)) return corrupt()
      const found = this.load(db, row.plan_id)
      if (!found || !sameScope(found.record.plan.scope, scope)) return corrupt()
      return found.record
    })
  }
  private unresolved(db: DatabaseSync, scope: NeuralActionScope, except?: string): boolean {
    // Called under the writer transaction; protects both concurrent windows
    // and concurrent application processes, including different plan IDs.
    return this.scopeRecords(db, scope).some(record => record.plan.id !== except &&
      (record.state === 'started' || record.state === 'uncertain'))
  }

  async create(record: NeuralActionRecord): Promise<boolean> {
    const json = serialize(record)
    const snapshot = JSON.parse(json) as NeuralActionRecord
    if (snapshot.revision !== 0 || snapshot.state !== 'proposed') fail('neural_journal_invalid_create')
    return this.transaction(true, db => {
      if (this.load(db, snapshot.plan.id) || this.unresolved(db, snapshot.plan.scope)) return false
      const { id, scope, createdAt } = snapshot.plan
      const sum = rowDigest(id, 0, GENESIS, json)
      db.prepare('INSERT INTO neural_action_revision VALUES (?,0,?,?,?)').run(id, GENESIS, sum, json)
      db.prepare('INSERT INTO neural_action_head VALUES (?,?,?,?,?,0,?)')
        .run(id, scope.ownerUserId, scope.projectId, scope.editorProjectId, createdAt, sum)
      return true
    })
  }

  async read(id: string): Promise<NeuralActionRecord | null> {
    if (!validIdentifier(id)) fail('neural_journal_invalid_id')
    return this.transaction(false, db => this.load(db, id)?.record ?? null)
  }

  async list(scope: NeuralActionScope, limit = 50): Promise<NeuralActionRecord[]> {
    if (!validScope(scope) || !Number.isSafeInteger(limit) || limit < 1 || limit > MAX_LIST) fail('neural_journal_invalid_list')
    const snapshot = { ...scope }
    return this.transaction(false, db => {
      const records = this.scopeRecords(db, snapshot)
      const pending = records.filter(r => r.state === 'started' || r.state === 'uncertain')
      if (pending.length > 1) corrupt() // scope fence invariant
      // A pending action can be older than the whole recent-history window.
      // Always surface it first so a blocked scope remains reconcilable.
      return [...pending, ...records.filter(r => r.state !== 'started' && r.state !== 'uncertain')].slice(0, limit)
    })
  }

  async compareAndSwap(id: string, expectedRevision: number, next: NeuralActionRecord): Promise<boolean> {
    const json = serialize(next)
    const snapshot = JSON.parse(json) as NeuralActionRecord
    if (!validIdentifier(id) || id !== snapshot.plan.id || !Number.isSafeInteger(expectedRevision) ||
        expectedRevision < 0 || snapshot.revision !== expectedRevision + 1) fail('neural_journal_invalid_cas')
    return this.transaction(true, db => {
      const current = this.load(db, id)
      if (!current || current.record.revision !== expectedRevision || !transitionAllowed(current.record, snapshot)) return false
      if (snapshot.state === 'started' && this.unresolved(db, snapshot.plan.scope, id)) return false
      const sum = rowDigest(id, snapshot.revision, current.digest, json)
      db.prepare('INSERT INTO neural_action_revision VALUES (?,?,?,?,?)')
        .run(id, snapshot.revision, current.digest, sum, json)
      const update = db.prepare('UPDATE neural_action_head SET revision=?,digest=? WHERE plan_id=? AND revision=? AND digest=?')
        .run(snapshot.revision, sum, id, expectedRevision, current.digest)
      if (update.changes !== 1) corrupt()
      return true
    })
  }

  async close(): Promise<void> {
    if (this.closed) return
    this.closed = true
    if (!this.opening) return
    let db: DatabaseSync
    try { db = await this.opening } catch { return }
    if (!this.broken) db.close()
  }
}
