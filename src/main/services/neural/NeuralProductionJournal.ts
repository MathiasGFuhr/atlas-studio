import { createHash } from 'node:crypto'
import { lstatSync } from 'node:fs'
import { dirname, isAbsolute, resolve } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { isNeuralProductionId, neuralActionLane, parseNeuralProductionAction, type NeuralProductionAction, type NeuralProductionEvidence,
  type NeuralProductionPreview, type NeuralProductionScope, type NeuralProductionState } from '../../../shared/neural/productionActions'

export type ProductionPlan = { id:string; scope:NeuralProductionScope; generation:string; action:NeuralProductionAction;
  preview:NeuralProductionPreview; createdAt:number; expiresAt:number; hash:string }
export type ProductionRecord = { plan:ProductionPlan; state:NeuralProductionState; evidence?:NeuralProductionEvidence }
const APP_ID = 0x4e505231
const HASH=/^[0-9a-f]{64}$/
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const TABLE = `CREATE TABLE neural_production_plan (
  id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, project_id TEXT NOT NULL, lane TEXT NOT NULL
    CHECK(lane IN ('generation','control','gpu','local','external')), state TEXT NOT NULL
    CHECK(state IN ('proposed','started','uncertain','submitted','observed','completed','failed','rejected','closed')),
  created_at INTEGER NOT NULL, record_json TEXT NOT NULL CHECK(json_valid(record_json))
) STRICT, WITHOUT ROWID`
const FENCE = `CREATE UNIQUE INDEX neural_production_fence ON neural_production_plan(owner_id,project_id,lane)
  WHERE state IN ('started','uncertain','submitted')`
const INDEX = `CREATE INDEX neural_production_history ON neural_production_plan(owner_id,project_id,created_at DESC,id)`
const MAX_RECORD = 32_768
const fail=():never=>{throw Error('Registro de ações de produção indisponível ou resultado incerto. Nenhuma repetição automática.')}
const hash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex')
export function hashProductionPlan(plan:Omit<ProductionPlan,'hash'>):string {
  return hash(['atlas-neural-production-v1',plan.id,plan.scope.ownerUserId,plan.scope.projectId,plan.generation,
    plan.action,plan.preview,plan.createdAt,plan.expiresAt])
}
function rec(x:unknown): x is Record<string,unknown> {return !!x && typeof x==='object'&&!Array.isArray(x)}
function exact(x:Record<string,unknown>,keys:string[]){return Object.keys(x).length===keys.length&&keys.every(k=>Object.prototype.hasOwnProperty.call(x,k))}
function validText(x:unknown,max:number):x is string {
  return typeof x==='string' && x.length>0 && x.length<=max && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(x)
}
export function isProductionPreview(x:unknown):x is NeuralProductionPreview {
  return rec(x)&&exact(x,['title','detail','fingerprint'])&&validText(x.title,160)&&
    Array.isArray(x.detail)&&x.detail.length>0&&x.detail.length<=16&&x.detail.every(v=>validText(v,4500))&&
    x.detail.join('\n').length<=8500&&typeof x.fingerprint==='string'&&HASH.test(x.fingerprint)
}
export function isProductionEvidence(x:unknown):x is NeuralProductionEvidence {
  return rec(x)&&exact(x,['kind','evidenceId'])&&(x.kind==='submitted'||x.kind==='observed')&&isNeuralProductionId(x.evidenceId)
}
function validate(r:unknown):r is ProductionRecord {
  if(!rec(r)||!rec(r.plan))return false
  const p=r.plan
  if(!exact(p,['id','scope','generation','action','preview','createdAt','expiresAt','hash'])||
    typeof p.id!=='string'||!UUID.test(p.id)||!rec(p.scope)||!exact(p.scope,['ownerUserId','projectId'])||
    !isNeuralProductionId(p.scope.ownerUserId)||!isNeuralProductionId(p.scope.projectId)||
    !isNeuralProductionId(p.generation)||!isProductionPreview(p.preview)||typeof p.createdAt!=='number'||
    !Number.isSafeInteger(p.createdAt)||p.expiresAt!==p.createdAt+300_000||typeof p.hash!=='string')return false
  const action=parseNeuralProductionAction(p.action)
  if(!action||JSON.stringify(action)!==JSON.stringify(p.action))return false
  const expected=hashProductionPlan({id:p.id,scope:{ownerUserId:p.scope.ownerUserId,projectId:p.scope.projectId},
    generation:p.generation,action,preview:p.preview,createdAt:p.createdAt,expiresAt:p.expiresAt as number})
  if(p.hash!==expected)return false
  switch(r.state){
    case 'proposed':case 'started':case 'uncertain':case 'rejected':return exact(r,['plan','state'])
    case 'submitted':case 'observed':case 'completed':case 'failed':
      return exact(r,['plan','state','evidence'])&&isProductionEvidence(r.evidence)&&
        r.evidence.kind===(r.state==='observed'?'observed':'submitted')
    // Closed by the owner without proof: keeps whichever receipt existed, never reported as success.
    case 'closed':return exact(r,['plan','state'])||
      (exact(r,['plan','state','evidence'])&&isProductionEvidence(r.evidence)&&r.evidence.kind==='submitted')
    default:return false
  }
}
type Row={id:string;owner_id:string;project_id:string;lane:string;state:string;created_at:number;record_json:string}
function decode(raw:unknown):ProductionRecord {
  const row=raw as Row
  if(!row||typeof row.record_json!=='string'||Buffer.byteLength(row.record_json,'utf8')>MAX_RECORD)return fail()
  let v:unknown
  try{v=JSON.parse(row.record_json)}catch{return fail()}
  if(!validate(v)||row.id!==v.plan.id||row.owner_id!==v.plan.scope.ownerUserId||row.project_id!==v.plan.scope.projectId||
    row.lane!==neuralActionLane(v.plan.action)||row.state!==v.state||row.created_at!==v.plan.createdAt)return fail()
  return v
}
function checkedJson(r:ProductionRecord):string {if(!validate(r))return fail();const s=JSON.stringify(r);if(Buffer.byteLength(s)>MAX_RECORD)return fail();return s}
function safeStat(file:string):ReturnType<typeof lstatSync>|null {
  try {const s=lstatSync(file);if(!s.isFile()||s.isSymbolicLink()||s.nlink!==1)return fail();return s}
  catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return null;throw e}
}
const normalized=(s:string)=>s.replace(/\s+/g,' ').trim()
export class NeuralProductionJournal {
  private opening?:Promise<DatabaseSync>
  private identity?:{dev:number;ino:number}
  private poisoned=false
  constructor(private readonly file:string){if(!isAbsolute(file)||resolve(file)!==file)fail()}
  private checkFile():boolean {
    const dir=lstatSync(dirname(this.file))
    if(!dir.isDirectory()||dir.isSymbolicLink())return fail()
    const s=safeStat(this.file);safeStat(this.file+'-journal')
    if(safeStat(this.file+'-wal')||safeStat(this.file+'-shm'))return fail()
    if(this.identity&&(!s||s.dev!==this.identity.dev||s.ino!==this.identity.ino))return fail()
    return !!s
  }
  private async open():Promise<DatabaseSync>{
    let db:DatabaseSync|undefined
    try {
      const {DatabaseSync}=await import('node:sqlite')
      const existed=this.checkFile()
      db=new DatabaseSync(this.file)
      db.exec('PRAGMA busy_timeout=5000; PRAGMA journal_mode=DELETE; PRAGMA synchronous=EXTRA; PRAGMA trusted_schema=OFF;')
      db.exec('BEGIN IMMEDIATE')
      try {
        const app=Number((db.prepare('PRAGMA application_id').get() as {application_id:number}).application_id)
        const version=Number((db.prepare('PRAGMA user_version').get() as {user_version:number}).user_version)
        // An existing uninitialized/corrupt file is never silently reset.
        if(!existed&&app===0&&version===0) db.exec(TABLE+';'+FENCE+';'+INDEX+'; PRAGMA application_id='+APP_ID+'; PRAGMA user_version=2;')
        else if(app!==APP_ID||version!==2)fail()
        const schema=db.prepare("SELECT name,sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%'").all() as Array<{name:string;sql:string}>
        const expected=new Map([['neural_production_plan',TABLE],['neural_production_fence',FENCE],['neural_production_history',INDEX]])
        if(schema.length!==expected.size||schema.some(x=>!expected.has(x.name)||normalized(x.sql)!==normalized(expected.get(x.name)!)))fail()
        if((db.prepare('PRAGMA quick_check').get() as {quick_check:string}).quick_check!=='ok')fail()
        // Existing records checked before permitting use, not trusting row metadata alone.
        for(const row of db.prepare('SELECT * FROM neural_production_plan').iterate())decode(row)
        db.exec('COMMIT')
      }catch(e){try{db.exec('ROLLBACK')}catch{}throw e}
      const s=safeStat(this.file);if(!s)fail()
      this.identity={dev:s!.dev as number,ino:s!.ino as number}
      return db
    }catch(e){this.poisoned=true;try{db?.close()}catch{}throw e}
  }
  async initialize():Promise<void>{await this.database()}
  private async database():Promise<DatabaseSync>{
    if(this.poisoned)fail()
    if(!this.opening)this.opening=this.open()
    const db=await this.opening
    try{this.checkFile()}catch(e){this.poisoned=true;throw e}
    return db
  }
  async get(scope:NeuralProductionScope,id:string):Promise<ProductionRecord|null>{
    const db=await this.database()
    const row=db.prepare('SELECT * FROM neural_production_plan WHERE id=? AND owner_id=? AND project_id=?').get(id,scope.ownerUserId,scope.projectId)
    return row?decode(row):null
  }
  async list(scope:NeuralProductionScope):Promise<ProductionRecord[]>{
    const db=await this.database()
    return db.prepare("SELECT * FROM neural_production_plan WHERE owner_id=? AND project_id=? ORDER BY CASE WHEN state IN ('started','uncertain','submitted') THEN 0 ELSE 1 END, created_at DESC,id LIMIT 50")
      .all(scope.ownerUserId,scope.projectId).map(decode)
  }
  async create(record:ProductionRecord):Promise<void>{
    const json=checkedJson(record);const db=await this.database();const p=record.plan;const lane=neuralActionLane(p.action)
    if(record.state!=='proposed')fail()
    db.exec('BEGIN IMMEDIATE')
    try {
      if(db.prepare("SELECT 1 FROM neural_production_plan WHERE owner_id=? AND project_id=? AND lane=? AND state IN ('started','uncertain','submitted') LIMIT 1").get(p.scope.ownerUserId,p.scope.projectId,lane))fail()
      db.prepare('INSERT INTO neural_production_plan VALUES (?,?,?,?,?,?,?)').run(p.id,p.scope.ownerUserId,p.scope.projectId,lane,record.state,p.createdAt,json)
      db.exec('COMMIT')
    }catch(e){try{db.exec('ROLLBACK')}catch{this.poisoned=true}throw e}
  }
  async transition(scope:NeuralProductionScope,id:string,previous:NeuralProductionState,next:ProductionRecord):Promise<void>{
    const json=checkedJson(next);const db=await this.database()
    db.exec('BEGIN IMMEDIATE')
    try {
      const row=db.prepare('SELECT * FROM neural_production_plan WHERE id=? AND owner_id=? AND project_id=?').get(id,scope.ownerUserId,scope.projectId)
      if(!row)fail()
      const cur=decode(row)
      if(cur.state!==previous||JSON.stringify(cur.plan)!==JSON.stringify(next.plan))fail()
      const allowed=(previous==='proposed'&&next.state==='started')||
        (previous==='started'&&['uncertain','submitted','observed','rejected','closed'].includes(next.state))||
        // Recovery needs canonical evidence; closing needs native owner confirmation in the engine.
        (previous==='uncertain'&&['submitted','observed','closed'].includes(next.state))||
        (previous==='submitted'&&next.state==='closed'&&JSON.stringify(cur.evidence)===JSON.stringify(next.evidence))||
        (previous==='submitted'&&['completed','failed'].includes(next.state)&&JSON.stringify(cur.evidence)===JSON.stringify(next.evidence))
      if(!allowed)fail()
      // Physical uniqueness fence is enforced by the partial unique index, including other processes.
      const result=db.prepare('UPDATE neural_production_plan SET state=?,record_json=? WHERE id=? AND state=?').run(next.state,json,id,previous)
      if(Number(result.changes)!==1)fail()
      db.exec('COMMIT')
    }catch(e){try{db.exec('ROLLBACK')}catch{this.poisoned=true}throw e}
  }
}
