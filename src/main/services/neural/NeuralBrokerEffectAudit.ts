/** Observação estritamente local do broker in-process durante um turno Neural.
 * Não é ledger de efeitos externos, nem autorização de replay. Um nome fora do
 * catálogo positivo é incerto mesmo se o handler disser "ok". Tokens e argumentos
 * ficam fora da projeção persistida. O módulo não toca no SQLite, rede ou mídia. */
export interface NeuralBrokerEffectEvidence {
  status: 'no_evidence' | 'uncertain' | 'local_broker_only'
  sessions: number
  openSessions: number
  admitted: number
  outstanding: number
  uncertain: number
}
interface Audit {
  owner:string
  turnId:string
  grants:Set<string>
  sessions:number
  admitted:number
  outstanding:number
  uncertain:number
}
const active=new Map<string,Audit>()
// Apenas operações cujo contrato foi identificado como leitura do banco/edição
// canônica síncrona. Não classificar render, stock, Flow, áudio ou qualquer
// extensão desconhecida como local só porque paidExternal=false.
const LOCAL=new Set(['get_timeline','timeline_list_snapshots','timeline_validate','timeline_apply_patch','timeline_rollback','get_editorial_reservations','get_full_lyrics_and_captions'])

export function beginNeuralBrokerAudit(projectId:string,owner:string,turnId:string): {snapshot:()=>NeuralBrokerEffectEvidence;close:()=>void}|null {
  const previous=active.get(projectId)
  if(previous){previous.uncertain++;return null}
  const audit:Audit={owner,turnId,grants:new Set(),sessions:0,admitted:0,outstanding:0,uncertain:0}
  active.set(projectId,audit)
  return {
    snapshot:()=>({
      status:audit.uncertain||audit.outstanding||audit.grants.size?'uncertain':audit.sessions&&audit.admitted?'local_broker_only':'no_evidence',
      sessions:audit.sessions,openSessions:audit.grants.size,admitted:audit.admitted,outstanding:audit.outstanding,uncertain:audit.uncertain,
    }),
    close:()=>{if(active.get(projectId)===audit)active.delete(projectId)},
  }
}

export function observeNeuralBrokerGrant(projectId:string,owner:string,token:string,turnId?:string):void {
  const audit=active.get(projectId)
  if(!audit)return
  if(owner!==audit.owner||turnId!==audit.turnId||audit.grants.has(token)){audit.uncertain++;return}
  audit.grants.add(token);audit.sessions++
}
export function observeNeuralBrokerRevocation(projectId:string,token:string):void {
  active.get(projectId)?.grants.delete(token)
}
export function observeNeuralBrokerAdmission(projectId:string,owner:string,token:string,toolName:string,paidExternal:boolean,turnId?:string): (success:boolean)=>void {
  const audit=active.get(projectId)
  if(!audit||!toolName)return ()=>undefined
  audit.admitted++;audit.outstanding++
  const uncertain = owner!==audit.owner||turnId!==audit.turnId||!audit.grants.has(token)||paidExternal||!LOCAL.has(toolName)
  if(uncertain)audit.uncertain++
  let settled=false
  return success=>{
    if(settled)return
    settled=true;audit.outstanding--
    if(!success&&!uncertain)audit.uncertain++
  }
}
