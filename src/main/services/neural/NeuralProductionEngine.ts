import { randomUUID } from 'node:crypto'
import { parseNeuralProductionAction, type NeuralProductionAction, type NeuralProductionEvidence,
  type NeuralProductionPreview, type NeuralProductionScope } from '../../../shared/neural/productionActions'
import { NeuralNoEffectError } from './families/types'
import { hashProductionPlan, isProductionEvidence, isProductionPreview,
  type NeuralProductionJournal, type ProductionPlan, type ProductionRecord } from './NeuralProductionJournal'

export interface NeuralProductionPorts {
  grant(scope:NeuralProductionScope):Promise<string>
  preview(scope:NeuralProductionScope,action:NeuralProductionAction):Promise<NeuralProductionPreview>
  dispatch(scope:NeuralProductionScope,action:NeuralProductionAction,fingerprint:string,requestId:string,assertCurrent:()=>Promise<void>):Promise<NeuralProductionEvidence>
  reconcile(scope:NeuralProductionScope,action:NeuralProductionAction,evidenceId:string):Promise<'completed'|'failed'|'pending'|'unknown'>
  recover?(scope:NeuralProductionScope,action:NeuralProductionAction,requestId:string):Promise<NeuralProductionEvidence|null>
}
/** An interrupted 'started' record is only examined after any live dispatch had time to settle. */
const INTERRUPTED_AFTER_MS=15*60_000
export const productionRequestId=(planId:string)=>'neural-production-'+planId
export class NeuralProductionEngine {
  /** Plans being dispatched by this process, shared by every engine instance. */
  private static readonly inFlight=new Set<string>()
  constructor(private journal:NeuralProductionJournal,private ports:NeuralProductionPorts,private now:()=>number=Date.now){}
  private async revalidate(scope:NeuralProductionScope,generation:string):Promise<void>{
    if(await this.ports.grant(scope)!==generation)throw Error('Autorização de ações alterada.')
  }
  async propose(scope:NeuralProductionScope,rawAction:unknown):Promise<ProductionRecord>{
    const action=parseNeuralProductionAction(rawAction)
    if(!action)throw Error('Operação de produção não reconhecida.')
    const generation=await this.ports.grant(scope)
    const preview=await this.ports.preview(scope,action)
    if(!isProductionPreview(preview))throw Error('Prévia não verificável.')
    await this.revalidate(scope,generation)
    const createdAt=this.now()
    const plan:Omit<ProductionPlan,'hash'>={id:randomUUID(),scope:{...scope},generation,action,preview,createdAt,expiresAt:createdAt+300_000}
    const result:ProductionRecord={plan:{...plan,hash:hashProductionPlan(plan)},state:'proposed'}
    await this.journal.create(result)
    await this.revalidate(scope,generation)
    return result
  }
  private async exactPreview(plan:ProductionPlan):Promise<void>{
    const current=await this.ports.preview(plan.scope,plan.action)
    if(!isProductionPreview(current)||JSON.stringify(current)!==JSON.stringify(plan.preview))throw Error('Os dados de produção mudaram. Crie uma nova proposta.')
  }
  /** The only callback allowed to display native consent; never supplied by renderer or model. */
  async confirm(scope:NeuralProductionScope,id:string,hash:string,review:(plan:ProductionPlan)=>Promise<boolean>):Promise<ProductionRecord>{
    const generation=await this.ports.grant(scope)
    const record=await this.journal.get(scope,id)
    if(!record||record.state!=='proposed'||record.plan.hash!==hash||record.plan.generation!==generation||
        record.plan.expiresAt<=this.now())throw Error('Proposta não disponível ou expirada.')
    const plan=record.plan
    const assertCurrent=async()=>{
      await this.revalidate(scope,generation)
      if(plan.expiresAt<=this.now())throw Error('Proposta expirada.')
    }
    // Preview is regenerated both before and after the native confirmation.
    await this.exactPreview(plan);await assertCurrent()
    if(!await review(plan))return record
    await assertCurrent();await this.exactPreview(plan);await assertCurrent()
    const started:ProductionRecord={plan,state:'started'}
    // Journal must physically COMMIT before the dispatch. Competing writers are fenced.
    await this.journal.transition(scope,id,'proposed',started)
    NeuralProductionEngine.inFlight.add(id)
    try{
      await assertCurrent()
      const evidence=await this.ports.dispatch(scope,plan.action,plan.preview.fingerprint,productionRequestId(plan.id),assertCurrent)
      if(!isProductionEvidence(evidence))throw Error('Recibo não verificável.')
      const done:ProductionRecord={plan,state:evidence.kind,evidence}
      await this.journal.transition(scope,id,'started',done)
      return done
    }catch(error){
      if(error instanceof NeuralNoEffectError){
        // The family proved nothing was sent: release the lane instead of leaving a false uncertainty.
        const rejected:ProductionRecord={plan,state:'rejected'}
        await this.journal.transition(scope,id,'started',rejected)
        return rejected
      }
      // Started may include an external effect even when an exception reached us.
      // If durable transition itself fails, it remains started; never dispatch again.
      try{await this.journal.transition(scope,id,'started',{plan,state:'uncertain'})}catch{}
      throw Error('Resultado de produção não confirmado. Consulte o histórico; não repita a operação.')
    }finally{NeuralProductionEngine.inFlight.delete(id)}
  }
  async reconcile(scope:NeuralProductionScope,id:string):Promise<ProductionRecord>{
    const generation=await this.ports.grant(scope)
    const record=await this.journal.get(scope,id)
    if(!record)throw Error('Registro de produção indisponível.')
    if(record.state==='uncertain'||record.state==='started')return this.recoverRecord(scope,generation,record)
    if(record.state!=='submitted'||!record.evidence)return record
    const outcome=await this.ports.reconcile(scope,record.plan.action,record.evidence.evidenceId)
    await this.revalidate(scope,generation)
    if(outcome!=='completed'&&outcome!=='failed')return record
    const done:ProductionRecord={...record,state:outcome}
    await this.journal.transition(scope,id,'submitted',done)
    return done
  }
  private settled(record:ProductionRecord):boolean{
    return !NeuralProductionEngine.inFlight.has(record.plan.id)&&
      (record.state!=='started'||record.plan.createdAt+INTERRUPTED_AFTER_MS<=this.now())
  }
  /** Lost receipt or restart. Only canonical evidence of the exact request can move it forward. */
  private async recoverRecord(scope:NeuralProductionScope,generation:string,record:ProductionRecord):Promise<ProductionRecord>{
    if(!this.settled(record)||!this.ports.recover)return record
    const evidence=await this.ports.recover(scope,record.plan.action,productionRequestId(record.plan.id))
    await this.revalidate(scope,generation)
    if(!evidence)return record
    if(!isProductionEvidence(evidence))throw Error('Evidência não verificável.')
    const found:ProductionRecord={plan:record.plan,state:evidence.kind,evidence}
    await this.journal.transition(scope,record.plan.id,record.state,found)
    return found
  }
  /** Supervised closure: evidence is searched first and the owner confirms natively. Never claims success. */
  async close(scope:NeuralProductionScope,id:string,review:(plan:ProductionPlan)=>Promise<boolean>):Promise<ProductionRecord>{
    const record=await this.reconcile(scope,id)
    if(!['started','uncertain','submitted'].includes(record.state))return record
    if(!this.settled(record))throw Error('A operação ainda pode estar em andamento.')
    if(record.state==='submitted'&&record.evidence&&
      await this.ports.reconcile(scope,record.plan.action,record.evidence.evidenceId)!=='unknown')
      throw Error('O provedor ainda reporta trabalho verificável. Aguarde o resultado.')
    const generation=await this.ports.grant(scope)
    if(!await review(record.plan))return record
    await this.revalidate(scope,generation)
    const closed:ProductionRecord={...record,state:'closed'}
    await this.journal.transition(scope,id,record.state,closed)
    return closed
  }
}
