import { afterEach, beforeEach, describe, it } from 'vitest'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { NeuralProductionEngine, type NeuralProductionPorts } from './NeuralProductionEngine'
import { NeuralNoEffectError } from './families/types'
import { NeuralProductionJournal } from './NeuralProductionJournal'
import { parseNeuralProductionAction } from '../../../shared/neural/productionActions'

const scope={ownerUserId:'owner-a',projectId:'project-a'}
const action={kind:'generate_flow_reference',runId:'run-a',referenceId:'ref-a'} as const
let dir:string, path:string, journal:NeuralProductionJournal, engine:NeuralProductionEngine
let generation:string, fingerprint:string, calls:number, unknown:boolean, outcome:'pending'|'completed'|'failed'|'unknown', now:number
const ports:NeuralProductionPorts={
  grant:async()=>{if(!generation)throw Error('no grant');return generation},
  preview:async()=>({title:'Imagem',detail:['Somente uma referência.'],fingerprint}),
  dispatch:async(_s,_a,_f,_r,check)=>{await check();calls++;if(unknown)throw Error('lost receipt');return {kind:'submitted',evidenceId:'job-a'}},
  reconcile:async()=>outcome,
}
describe('produção Neural: typed operations and durable fence',()=>{
  beforeEach(()=>{
    dir=mkdtempSync(join(tmpdir(),'atlas-production-test-'));path=join(dir,'journal.sqlite')
    journal=new NeuralProductionJournal(path);engine=new NeuralProductionEngine(journal,ports,()=>now)
    generation='grant-a';fingerprint='a'.repeat(64);calls=0;unknown=false;outcome='pending';now=1_000_000
  })
  afterEach(()=>{ try{rmSync(dir,{recursive:true,force:true})}catch{/* Windows handle released at worker exit */} })
  it('rejects raw tools, unauthorized cost parameters and malformed dates',()=>{
    for(const x of [{kind:'runpod_start',podId:'p'},{...action,maxCredits:0},{...action,ownerUserId:'owner-b'},
      {kind:'schedule_video',scheduledDate:'2026-02-30',title:'Video',description:''},
      {kind:'save_publication_draft',title:'x',description:'',notes:'',tags:['x,y']}])assert.equal(parseNeuralProductionAction(x),null)
    assert.deepEqual(parseNeuralProductionAction(action),action)
  })
  it('canceled confirmation, wrong owner and forged hash never dispatch',async()=>{
    const rec=await engine.propose(scope,action)
    await assert.rejects(engine.confirm({...scope,ownerUserId:'owner-b'},rec.plan.id,rec.plan.hash,async()=>true))
    await assert.rejects(engine.confirm(scope,rec.plan.id,'b'.repeat(64),async()=>true))
    assert.equal((await engine.confirm(scope,rec.plan.id,rec.plan.hash,async()=>false)).state,'proposed')
    assert.equal(calls,0)
  })
  it('changed scope consent or state during review fails closed',async()=>{
    let rec=await engine.propose(scope,action)
    await assert.rejects(engine.confirm(scope,rec.plan.id,rec.plan.hash,async()=>{fingerprint='b'.repeat(64);return true}))
    rec=await engine.propose(scope,action)
    await assert.rejects(engine.confirm(scope,rec.plan.id,rec.plan.hash,async()=>{generation='grant-b';return true}))
    assert.equal(calls,0)
  })
  it('submitted evidence does not mean completed, duplicate dispatch is fenced and only verified terminal lifts it',async()=>{
    const rec=await engine.propose(scope,action)
    const done=await engine.confirm(scope,rec.plan.id,rec.plan.hash,async()=>true)
    assert.equal(done.state,'submitted');assert.equal(calls,1)
    await assert.rejects(engine.propose(scope,action))
    assert.equal((await engine.reconcile(scope,rec.plan.id)).state,'submitted')
    outcome='completed';assert.equal((await engine.reconcile(scope,rec.plan.id)).state,'completed')
    await engine.propose(scope,action);assert.equal(calls,1)
  })
  it('lost receipt remains uncertain across independent journal instance; no new dispatch',async()=>{
    const rec=await engine.propose(scope,action);unknown=true
    await assert.rejects(engine.confirm(scope,rec.plan.id,rec.plan.hash,async()=>true))
    const reopened=new NeuralProductionJournal(path);await reopened.initialize()
    assert.equal((await reopened.get(scope,rec.plan.id))?.state,'uncertain')
    await assert.rejects(new NeuralProductionEngine(reopened,ports,()=>now).propose(scope,action))
    assert.equal(calls,1)
  })
  it('two pending confirmations compete under SQLite unique scope fence, distinct scopes independent',async()=>{
    const a=await engine.propose(scope,action),b=await engine.propose(scope,action)
    const result=await Promise.allSettled([engine.confirm(scope,a.plan.id,a.plan.hash,async()=>true),engine.confirm(scope,b.plan.id,b.plan.hash,async()=>true)])
    assert.equal(result.filter(x=>x.status==='fulfilled').length,1);assert.equal(calls,1)
    const other={...scope,projectId:'project-b'}
    assert.equal((await engine.propose(other,action)).state,'proposed')
  })
  it('native journal retains started fence after interrupted dispatch and rejects expired proposals',async()=>{
    const rec=await engine.propose(scope,action)
    now+=300001
    await assert.rejects(engine.confirm(scope,rec.plan.id,rec.plan.hash,async()=>true))
    const second=await engine.propose(scope,action)
    await journal.transition(scope,second.plan.id,'proposed',{plan:second.plan,state:'started'})
    const reopened=new NeuralProductionJournal(path);await reopened.initialize()
    assert.equal((await reopened.get(scope,second.plan.id))?.state,'started')
    await assert.rejects(new NeuralProductionEngine(reopened,ports,()=>now).propose(scope,action));assert.equal(calls,0)
  })
  it('local publication observed is distinct from submitted and terminal provider outcome',async()=>{
    const local=new NeuralProductionEngine(journal,{...ports,dispatch:async(_s,_a,_f,_r,check)=>{await check();return {kind:'observed',evidenceId:'local-draft'}}},()=>now)
    const drafted=await local.propose(scope,{kind:'save_publication_draft',title:'Song',description:'',tags:[],notes:''})
    assert.equal((await local.confirm(scope,drafted.plan.id,drafted.plan.hash,async()=>true)).state,'observed')
    assert.equal((await local.reconcile(scope,drafted.plan.id)).state,'observed')
  })
  it('faixas independentes: controle não é bloqueado por geração pendente',async()=>{
    const rec=await engine.propose(scope,action);await engine.confirm(scope,rec.plan.id,rec.plan.hash,async()=>true)
    await assert.rejects(engine.propose(scope,action))
    assert.equal((await engine.propose(scope,{kind:'save_publication_draft',title:'Song',description:'',tags:[],notes:''})).state,'proposed')
  })
  it('ausência de efeito comprovada libera a faixa; nunca vira conclusão',async()=>{
    const none=new NeuralProductionEngine(journal,{...ports,dispatch:async()=>{throw new NeuralNoEffectError('cotação mudou')}},()=>now)
    const rec=await none.propose(scope,action)
    assert.equal((await none.confirm(scope,rec.plan.id,rec.plan.hash,async()=>true)).state,'rejected')
    assert.equal((await none.propose(scope,action)).state,'proposed')
  })
  it('recupera recibo perdido somente por evidência da mesma requisição, sem novo despacho',async()=>{
    const seen:string[]=[];let evidence:null|{kind:'submitted';evidenceId:string}=null
    const lost=new NeuralProductionEngine(journal,{...ports,recover:async(_s,_a,r)=>{seen.push(r);return evidence}},()=>now)
    const rec=await lost.propose(scope,action);unknown=true
    await assert.rejects(lost.confirm(scope,rec.plan.id,rec.plan.hash,async()=>true))
    assert.equal((await lost.reconcile(scope,rec.plan.id)).state,'uncertain')
    evidence={kind:'submitted',evidenceId:'job-a'}
    assert.equal((await lost.reconcile(scope,rec.plan.id)).state,'submitted')
    assert.deepEqual(new Set(seen),new Set(['neural-production-'+rec.plan.id]));assert.equal(calls,1)
  })
  it('início interrompido só é examinado depois do prazo de segurança',async()=>{
    const rec=await engine.propose(scope,action);let looked=0
    await journal.transition(scope,rec.plan.id,'proposed',{plan:rec.plan,state:'started'})
    const boot=new NeuralProductionEngine(journal,{...ports,recover:async()=>{looked++;return null}},()=>now)
    assert.equal((await boot.reconcile(scope,rec.plan.id)).state,'started');assert.equal(looked,0)
    await assert.rejects(boot.close(scope,rec.plan.id,async()=>true))
    now+=15*60_000+1
    assert.equal((await boot.reconcile(scope,rec.plan.id)).state,'started');assert.equal(looked,1)
  })
  it('encerramento supervisionado exige confirmação e ausência de trabalho verificável',async()=>{
    const rec=await engine.propose(scope,action);await engine.confirm(scope,rec.plan.id,rec.plan.hash,async()=>true)
    await assert.rejects(engine.close(scope,rec.plan.id,async()=>true))
    outcome='unknown'
    assert.equal((await engine.close(scope,rec.plan.id,async()=>false)).state,'submitted')
    assert.equal((await engine.close(scope,rec.plan.id,async()=>true)).state,'closed')
    assert.equal((await engine.propose(scope,action)).state,'proposed');assert.equal(calls,1)
  })
})
