import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { getUserDataPath } from '../../paths'
import type { AppDatabase } from '../../db/database'
import type { StagedEditJob } from '../../../shared/editor/stagedEdit'
let db: AppDatabase
vi.mock('../../db/database', () => ({ getDb: () => db, requestDatabasePersistSoon: () => true }))
const identity = vi.hoisted(() => vi.fn(async (): Promise<string | null> => 'a'))
vi.mock('./NeuralIdentity', () => ({ resolveNeuralOwner: identity }))
import { createIsolatedTestDb } from '../aiStudio/aiStudioTestDb'
import { trackEditorExecution } from '../editor/EditorExecutionFence'
import { observeNeuralBrokerGrant,observeNeuralBrokerAdmission,observeNeuralBrokerRevocation } from './NeuralBrokerEffectAudit'
import { StagedEditJobStore } from '../editor/StagedEditJobStore'
import { continuityConsentId, setNeuralEnabled, setNeuralContinuityEnabled } from './NeuralAccessPolicy'
import { createContinuityRecorder, neuralResumeBlockReason, listNeuralContinuity, prepareNeuralHandoff, recordNeuralContinuityCheckpoint } from './NeuralContinuityService'
const now = '2026-12-19T12:00:00.000Z'
const toggle = (enabled: boolean) => setNeuralContinuityEnabled('a', { expectedAccountId: 'a', enabled })
function seed(owner: string) {
  const c = 'channel-' + owner, p = 'song-' + owner, e = 'editor-' + owner
  db.prepare('INSERT INTO channels(id,name,created_at,updated_at) VALUES (?,?,?,?)').run(c,c,now,now)
  db.prepare('INSERT INTO artist_profiles(id,owner_user_id,channel_id,stage_name,created_at,updated_at) VALUES (?,?,?,?,?,?)').run(c+'-profile',owner,c,c,now,now)
  db.prepare('INSERT INTO projects(id,name,channel_id,created_at,updated_at) VALUES (?,?,?,?,?)').run(p,p,c,now,now)
  db.prepare('INSERT INTO editor_projects(id,name,music_project_id,channel_id,timeline_version,timeline_json,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)').run(e,e,p,c,3,'{"tracks":[]}',now,now)
  db.prepare('INSERT INTO ai_studio_runs(id,owner_user_id,project_id,channel_id,editor_project_id,created_at,updated_at) VALUES (?,?,?,?,?,?,?)').run(p+'-run',owner,p,c,e,now,now)
}
function makeJob(): StagedEditJob {
  const base = { kind:'segment' as const, objective:'segredo-objetivo', passes:1, toolCalls:1, hitToolLimit:false, summary:'segredo-resumo', error:null }
  return { schemaVersion:1, jobId:'job-a', projectId:'editor-a', lastTurnId:'turn-a', status:'paused',
    request:'segredo-pedido', notes:['segredo-nota'], direction:'country', durationSec:60, planSource:'model',
    stages:[
      {...base,index:0,title:'Introdução',startSec:0,endSec:30,status:'done',fromVersion:1,toVersion:2},
      {...base,index:1,title:'Refrão',startSec:30,endSec:60,status:'failed',fromVersion:2,toVersion:3},
    ], initialSnapshotId:null, createdAt:now, updatedAt:now }
}

describe('Neural Continuity — checkpoints canônicos, local-first', () => {
  let job: StagedEditJob
  let reader: {get: ReturnType<typeof vi.fn>}
  let root: string
  beforeEach(async () => {
    db = await createIsolatedTestDb()
    identity.mockReset(); identity.mockResolvedValue('a')
    seed('a'); seed('b')
    setNeuralEnabled('a', {expectedAccountId:'a',enabled:true})
    job = makeJob(); reader = { get: vi.fn(() => job) }
    root = fs.mkdtempSync(path.join(os.tmpdir(),'neural-continuity-'))
  })
  afterEach(() => { fs.rmSync(root,{recursive:true,force:true}) })
  const view = () => listNeuralContinuity('a','a',reader)
  const record = (boundary: 'working' | 'terminal' = 'terminal') => recordNeuralContinuityCheckpoint('a',job,'claude',boundary,reader)
  const handoff = (token: string) => prepareNeuralHandoff('a',{expectedAccountId:'a',editorProjectId:'editor-a',expectedToken:token},reader)
  it('não lê jobs sem opt-in separado nem adota legado; não lista projetos de outra conta', () => {
    expect(view()).toEqual({enabled:false,projects:[]})
    expect(record()).toBe(false)
    toggle(true)
    expect(view().projects.map(p => [p.editorProjectId,p.state])).toEqual([['editor-a','unavailable']])
    expect(reader.get).not.toHaveBeenCalled()
    expect(recordNeuralContinuityCheckpoint('a',{...job,projectId:'editor-b'},'claude','terminal',reader)).toBe(false)
    expect(reader.get).not.toHaveBeenCalled()
  })
  it('persiste hashes e metadados, projeta etapas reais e gera somente revisão sem prompts ou recibos', () => {
    toggle(true); expect(record()).toBe(true)
    const card = view().projects[0]!
    expect(card).toMatchObject({state:'review',timelineVersion:3,checkpointVersion:3,provider:'claude'})
    expect(card.stages.map(s=>s.status)).toEqual(['done','failed'])
    const saved = db.prepare("SELECT value FROM app_settings WHERE key LIKE 'atlas_neural:v1:checkpoint:%'").get()
    expect(String(saved?.value)).not.toContain('segredo')
    const before = JSON.stringify(job)
    const result = handoff(card.token!)
    expect(result.readOnly).toBe(true)
    expect(result.text).toContain('Refrão')
    expect(result.text).not.toContain('segredo')
    expect(JSON.stringify(job)).toBe(before)
    expect(db.prepare('SELECT timeline_version FROM editor_projects WHERE id=?').get('editor-a')?.timeline_version).toBe(3)
  })
  it('invalida tokens quando a timeline muda, inclusive sem incremento de revisão', () => {
    toggle(true); record()
    const old = view().projects[0]!.token!
    db.prepare('UPDATE editor_projects SET timeline_json=? WHERE id=?').run('{"tracks":[1]}','editor-a')
    expect(() => handoff(old)).toThrow()
    const fresh = view().projects[0]!
    expect(fresh.state).toBe('stale')
    expect(handoff(fresh.token!).readOnly).toBe(true)
    job = {...job,lastTurnId:'turn-new'}
    expect(view().projects[0]).toMatchObject({state:'stale',token:null})
    expect(() => handoff(fresh.token!)).toThrow()
  })
  it('invalida checkpoint quando inventário de mídia muda sem tocar timeline',()=>{
    toggle(true);record()
    const prior=view().projects[0]!
    expect(prior.assetCount).toBe(0)
    db.prepare('INSERT INTO editor_assets(id,project_id,kind,origin,name,source_path,created_at) VALUES (?,?,?,?,?,?,?)').run('asset-a','editor-a','video','file','take','local.mp4',now)
    const card=view().projects[0]!
    expect(card).toMatchObject({state:'stale',assetCount:1,checkpointAssetCount:0})
    expect(()=>handoff(prior.token!)).toThrow()
  })
  it('impede leitura e checkpoint tardio após revogação ou troca de ciclo de consentimento', () => {
    toggle(true); record()
    const previous = continuityConsentId('a')!
    const token = view().projects[0]!.token!
    toggle(false)
    expect(view().projects).toEqual([])
    expect(() => handoff(token)).toThrow()
    toggle(true)
    expect(continuityConsentId('a')).not.toBe(previous)
    expect(recordNeuralContinuityCheckpoint('a',job,'claude','terminal',reader,undefined,previous)).toBe(false)
    expect(view().projects[0]?.state).toBe('unavailable')
    setNeuralEnabled('a',{expectedAccountId:'a',enabled:false})
    expect(() => view()).toThrow()
    expect(record()).toBe(false)
  })
  it('rejeita fronteiras ultrapassadas e vínculos que se tornam ambíguos', () => {
    toggle(true); expect(record('working')).toBe(true)
    expect(view().projects[0]?.state).toBe('working')
    expect(record()).toBe(true)
    expect(record('working')).toBe(false)
    expect(recordNeuralContinuityCheckpoint('a',job,'claude','terminal',reader,{version:1,timelineHash:'old'})).toBe(false)
    const token = view().projects[0]!.token!
    db.prepare('INSERT INTO ai_studio_runs(id,owner_user_id,project_id,channel_id,editor_project_id,created_at,updated_at) VALUES (?,?,?,?,?,?,?)').run('conflict','b','song-a','channel-a','editor-a',now,now)
    expect(view().projects).toEqual([])
    expect(() => handoff(token)).toThrow()
    expect(record()).toBe(false)
  })
  it('observador real recusa legados, grava novo job e autoriza apenas retomada do mesmo checkpoint', async () => {
    toggle(true)
    expect(await createContinuityRecorder('editor-a','codex',job.jobId,reader)).toBeUndefined()
    const observer = await createContinuityRecorder('editor-a','claude',null,reader)
    expect(observer).toBeTypeOf('function')
    observer!(job,'terminal')
    await vi.waitFor(() => expect(view().projects[0]?.state).toBe('review'))
    expect(await createContinuityRecorder('editor-a','codex',job.jobId,reader)).toBeTypeOf('function')
    job = {...job,lastTurnId:'other-turn'}
    expect(await createContinuityRecorder('editor-a','codex',job.jobId,reader)).toBeUndefined()
  })
  it('descarta callback assíncrono após mudança de sessão ou nova autorização', async () => {
    toggle(true)
    const observer = await createContinuityRecorder('editor-a','claude',null,reader)
    identity.mockResolvedValueOnce('b')
    observer!(job,'terminal')
    await Promise.resolve()
    expect(view().projects[0]?.state).toBe('unavailable')
    identity.mockImplementationOnce(() => new Promise(resolve => {
      toggle(false); toggle(true); resolve('a')
    }))
    observer!(job,'terminal')
    await Promise.resolve()
    expect(view().projects[0]?.state).toBe('unavailable')
  })
  it('fronteira terminal não libera transferência executável enquanto há executor ou MCP local em voo',()=>{
    toggle(true); record()
    const prior=view().projects[0]!.token!
    const release=trackEditorExecution('editor-a','late-tool')
    try {
      const card=view().projects[0]!
      expect(card.state).toBe('working')
      expect(card.reason).toContain('MCP')
      expect(()=>handoff(prior)).toThrow()
      expect(handoff(card.token!).readOnly).toBe(true)
    } finally { release() }
    expect(view().projects[0]?.state).toBe('review')
  })
  it('projeta evidência do broker na fronteira real, sem token nem autorização de replay',async()=>{
    toggle(true)
    const observer=await createContinuityRecorder('editor-a','claude',null,reader,job.lastTurnId!)
    expect(observer).toBeDefined()
    try{
      observeNeuralBrokerGrant('editor-a','a','secret-grant',job.lastTurnId!)
      const settle=observeNeuralBrokerAdmission('editor-a','a','secret-grant','atlas_flow_create',true,job.lastTurnId!)
      settle(true)
      observeNeuralBrokerRevocation('editor-a','secret-grant')
      observer!(job,'terminal')
      await vi.waitFor(()=>expect(view().projects[0]?.brokerEvidence).toMatchObject({status:'uncertain',admitted:1,outstanding:0,uncertain:1}))
      const stored=db.prepare("SELECT value FROM app_settings WHERE key LIKE 'atlas_neural:v1:checkpoint:%'").get()
      expect(String(stored?.value)).not.toContain('secret-grant')
      expect(handoff(view().projects[0]!.token!).text).toContain('Não prova quiescência externa')
      expect(await neuralResumeBlockReason('editor-a',job,'next','claude',reader)).toContain('efeitos externos')
    }finally{observer?.dispose()}
  })
  it('gate de retomada OFF preserva legado e ON não passa quando observador está ausente',async()=>{
    const check=()=>neuralResumeBlockReason('editor-a',job,'turn-next','claude',reader)
    expect(await check()).toBeNull()
    expect(identity).not.toHaveBeenCalled()
    toggle(true)
    expect(await check()).toContain('ausente ou obsoleto')
    expect(record()).toBe(true)
    expect(await check()).toContain('efeitos externos')
    expect(await neuralResumeBlockReason('editor-a',job,'turn-next','codex',reader)).toContain('troca de provedor')
    const release=trackEditorExecution('editor-a','previous')
    try{expect(await check()).toContain('em voo')}finally{release()}
    db.prepare('UPDATE editor_projects SET timeline_version=4 WHERE id=?').run('editor-a')
    expect(await check()).toContain('obsoleto')
    expect(await neuralResumeBlockReason('editor-a',{...job,lastTurnId:'other'},'turn-next','claude',reader)).toContain('tarefa alterada')
    toggle(false)
    expect(await check()).toBeNull()
  })
  it('não aceita identidade indisponível, vínculo divergente ou fronteira em andamento',async()=>{
    toggle(true);record('working')
    const check=()=>neuralResumeBlockReason('editor-a',job,'turn-next','claude',reader)
    expect(await check()).toContain('não terminal')
    identity.mockResolvedValueOnce(null)
    expect(await check()).toContain('sessão')
    db.prepare('INSERT INTO ai_studio_runs(id,owner_user_id,project_id,channel_id,editor_project_id,created_at,updated_at) VALUES (?,?,?,?,?,?,?)').run('conflict','b','song-a','channel-a','editor-a',now,now)
    expect(await check()).toContain('vínculo')
  })
  it('captura somente nova fronteira com consentimento físico separado e detecta alteração sem mudar a timeline', async () => {
    toggle(true)
    const folder = path.join(getUserDataPath(), 'editor', 'editor-a')
    fs.mkdirSync(folder, { recursive: true })
    const file = path.join(folder, 'scene.mp4')
    fs.writeFileSync(file, 'take A')
    db.prepare('INSERT INTO editor_assets(id,project_id,kind,origin,name,source_path,created_at) VALUES (?,?,?,?,?,?,?)').run('asset-a','editor-a','video','file','take',file,now)
    const previous = await createContinuityRecorder('editor-a','claude',null,reader)
    previous!(job,'terminal')
    await vi.waitFor(() => expect(view().projects[0]?.state).toBe('review'))
    expect(view().projects[0]?.mediaEvidence).toBeUndefined()
    setNeuralContinuityEnabled('a',{expectedAccountId:'a',enabled:true,verifyManagedMedia:true})
    // Explicit opt-in cannot retroactively bless the previous terminal job.
    previous!(job,'terminal')
    await Promise.resolve()
    expect(view().projects[0]?.mediaEvidence).toBeUndefined()
    job = {...job,jobId:'new-job',lastTurnId:'new-turn'}
    const observer = await createContinuityRecorder('editor-a','claude',null,reader)
    observer!(job,'terminal')
    await vi.waitFor(() => expect(view().projects[0]?.mediaEvidence).toEqual({status:'captured',assetCount:1}))
    const stored = String(db.prepare("SELECT value FROM app_settings WHERE key LIKE 'atlas_neural:v1:checkpoint:%'").get()?.value)
    expect(stored).not.toContain(file)
    expect(stored).not.toContain('take A')
    expect(await neuralResumeBlockReason('editor-a',job,'next-turn','claude',reader)).toContain('efeitos externos')
    fs.writeFileSync(file, 'take B')
    expect(await neuralResumeBlockReason('editor-a',job,'next-turn','claude',reader)).toContain('arquivo físico alterado')
    // Duplicate terminal notification cannot replace historical evidence.
    observer!(job,'terminal')
    await Promise.resolve()
    expect(await neuralResumeBlockReason('editor-a',job,'next-turn','claude',reader)).toContain('arquivo físico alterado')
    setNeuralContinuityEnabled('a',{expectedAccountId:'a',enabled:true,verifyManagedMedia:false})
    expect(view().projects[0]?.mediaEvidence).toBeUndefined()
    setNeuralContinuityEnabled('a',{expectedAccountId:'a',enabled:true,verifyManagedMedia:true})
    expect(view().projects[0]?.mediaEvidence).toBeUndefined()
    fs.rmSync(folder,{recursive:true,force:true})
  })
  it('invalida checkpoint por alterações no ledger/job canônico e não lê registros de outro dono', async () => {
    toggle(true); expect(record()).toBe(true)
    const before = view().projects[0]!
    expect(before.externalEvidence).toEqual({status:'no_records',asyncCount:0,ledgerCount:0,pendingCount:0,uncertainCount:0,changedSinceCheckpoint:false})
    const addJob = (owner: string, status: string) => db.prepare(
      'INSERT INTO ai_studio_async_jobs(job_id,request_id,owner_user_id,project_id,run_id,tool_name,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)'
    ).run('job-'+owner,'request-'+owner,owner,'song-'+owner,'song-'+owner+'-run','flow_generate_image',status,now,now)
    addJob('b','running')
    expect(view().projects[0]?.token).toBe(before.token)
    addJob('a','awaiting_provider')
    const pending = view().projects[0]!
    expect(pending).toMatchObject({state:'stale',externalEvidence:{status:'pending',asyncCount:1,ledgerCount:0,pendingCount:1,changedSinceCheckpoint:true}})
    expect(() => handoff(before.token!)).toThrow()
    expect(await neuralResumeBlockReason('editor-a',job,'next','claude',reader)).toContain('pendentes/incertos')
    expect(handoff(pending.token!).text).not.toContain('request-a')
    db.prepare('UPDATE ai_studio_async_jobs SET status=? WHERE job_id=?').run('interrupted_recoverable','job-a')
    expect(view().projects[0]?.externalEvidence).toMatchObject({status:'uncertain',uncertainCount:1})
    db.prepare('UPDATE ai_studio_async_jobs SET status=? WHERE job_id=?').run('completed','job-a')
    expect(view().projects[0]?.externalEvidence).toMatchObject({status:'recorded_terminal',pendingCount:0,uncertainCount:0})
    expect(await neuralResumeBlockReason('editor-a',job,'next','claude',reader)).toContain('mudaram desde o checkpoint')
    db.prepare('UPDATE ai_studio_async_jobs SET owner_user_id=? WHERE job_id=?').run('b','job-a')
    expect(view().projects[0]?.externalEvidence).toMatchObject({status:'unavailable',asyncCount:null,ledgerCount:null})
    expect(await neuralResumeBlockReason('editor-a',job,'next','claude',reader)).toContain('não foi possível consultar')
  })
  it('detecta reservas e estados desconhecidos sem expor custo ou IDs', async () => {
    toggle(true)
    db.prepare('INSERT INTO ai_studio_approvals(id,run_id,project_id,scope,created_at,owner_user_id) VALUES (?,?,?,?,?,?)')
      .run('approval-a','song-a-run','song-a','generation',now,'a')
    db.prepare('INSERT INTO ai_studio_cost_ledger(id,owner_user_id,project_id,run_id,approval_id,request_id,tool_name,status,provider_job_id,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
      .run('ledger-a','a','song-a','song-a-run','approval-a','request-a','flow_generate_image','uncertain_needs_reconciliation','provider-id-private',now,now)
    expect(record()).toBe(true)
    const card=view().projects[0]!
    expect(card.externalEvidence).toMatchObject({status:'uncertain',ledgerCount:1,uncertainCount:1})
    expect(JSON.stringify(card)).not.toContain('provider-id-private')
    expect(String(db.prepare("SELECT value FROM app_settings WHERE key LIKE 'atlas_neural:v1:checkpoint:%'").get()?.value)).not.toContain('provider-id-private')
    expect(await neuralResumeBlockReason('editor-a',job,'next','claude',reader)).toContain('pendentes/incertos')
    db.prepare('UPDATE ai_studio_cost_ledger SET status=? WHERE id=?').run('new-unknown-state','ledger-a')
    expect(view().projects[0]?.externalEvidence?.status).toBe('uncertain')
  })
  it('recupera checkpoint de um novo leitor de jobs após fechar a instância', () => {
    toggle(true)
    const writer = new StagedEditJobStore(root)
    job = writer.save(job)
    expect(recordNeuralContinuityCheckpoint('a',job,'codex','terminal',writer)).toBe(true)
    const reopened = new StagedEditJobStore(root)
    const card = listNeuralContinuity('a','a',reopened).projects[0]!
    expect(card).toMatchObject({state:'review',provider:'codex'})
    expect(prepareNeuralHandoff('a',{expectedAccountId:'a',editorProjectId:'editor-a',expectedToken:card.token!},reopened).readOnly).toBe(true)
  })
})
